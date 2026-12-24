import express from 'express';
import { comLista, tetoDe } from '../core/lista-teto.js'; // 221 (P-219a)
import { db } from '../db.js';
import { companyOf } from '../core/tenancy.js';
import { requirePerm } from '../core/permissions.js';
import multer from 'multer';
import * as crm from './customers.js';
import { conferirCarteira } from './carteira-196.js'; // 196: restrição por carteira (desligada por padrão)
import { carteiraDe, exigirVer, veCliente, visivelPara, recusarOutraCarteira } from './carteira-197.js'; // 197: quem é restrito à própria carteira não VÊ cliente de outra
import * as docs from './documents.js';
import { aiEnabled, extractDocument } from '../ai.js';
import { audit } from '../core/tenancy.js';
import * as lgpd from './lgpd.js';
import { registrarAcesso } from '../core/acesso-dados.js'; // 138: registro de acesso a dados pessoais (LGPD art. 37)
import { customer360 } from './c360.js';
import * as seg from './segmentos.js';
import * as rel from './relacionamento.js';
import { setConsent } from '../marketing-crescimento.js'; // 143: consentimento do formulário com histórico e evidência
import { exportarClientes } from './exportar-214.js'; // 214 (P-209e): exportação completa da lista de clientes
import { fichaVersionada } from '../core/trava-otimista.js'; // 212: aviso de "alterado por outra pessoa"

const memUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: docs.MAX_BYTES, files: 1 } });

// ---------------------------------------------------------------------------
// API do CRM. Todas as rotas exigem login e usam a empresa do usuário logado.
// Documentação: docs/API.md
// ---------------------------------------------------------------------------

export function crmRouter({ auth, sendText, recordOutgoing }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.code === 'NAO_ENCONTRADO' ? 404 : (err.status || 400); // e2e (120): cadastro de outra empresa = 404, como nos outros módulos
      if (status >= 500 || !err.code) console.error('CRM:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const perm = (p) => (req, res, next) => { try { requirePerm(actor(req), p); next(); } catch (err) { res.status(403).json({ error: err.message, code: err.code }); } };
  const ver = perm('crm.ver'); const editar = perm('crm.editar');

  // 197 — restrição por carteira (leitura): para quem é restrito, TUDO que fica debaixo de /customers/:id (ficha, 360º,
  // relacionamento, notas, condutores, documentos, NPS, pedido de restrição, unir) responde 404 quando o cliente é de
  // outra carteira, igual a cliente que não existe. Opção desligada ou pessoa não restrita: não faz nada.
  r.use('/customers/:id', auth, (req, res, next) => {
    try { exigirVer(cid(req), actor(req), req.params.id); next(); } catch (err) { res.status(404).json({ error: err.message, code: err.code }); }
  });
  /** Documento (LION DOCS) de cliente de outra carteira = 404. */
  const docVisivel = (req) => { const d = db.prepare('SELECT customer_id FROM customer_documents WHERE id = ? AND company_id = ?').get(Number(req.params.id), cid(req)); if (d) exigirVer(cid(req), actor(req), d.customer_id); };

  r.get('/meta', auth, ver, wrap(() => ({ stages: crm.STAGES, opp_stages: crm.OPP_STAGES })));
  // 214 (P-209e): `offset` traz a página seguinte ("Carregar mais 200"); o total continua o do filtro inteiro
  r.get('/customers', auth, ver, wrap((req) => { const f = { q: String(req.query.q || ''), stage: String(req.query.stage || ''), type: String(req.query.type || ''), carteira: carteiraDe(cid(req), actor(req)) }; const offset = Math.max(0, Math.floor(Number(req.query.offset)) || 0); return { list: crm.listCustomers(cid(req), { ...f, offset }), total: crm.countCustomers(cid(req), f), offset, por_pagina: 200 }; }));
  // 214 (P-209e): exportação COMPLETA dos clientes do filtro (CSV ou Excel), não só os 200 da tela. Mesma regra da exportação
  // de segmento: "CRM: ver" + "Relatórios: ver"; só pessoa; respeita a carteira; registra na auditoria (sem dado pessoal).
  r.get('/clientes-exportar', auth, ver, (req, res) => {
    try {
      const f = { q: String(req.query.q || ''), stage: String(req.query.stage || ''), type: String(req.query.type || ''), carteira: carteiraDe(cid(req), actor(req)) };
      const x = exportarClientes(cid(req), actor(req), f, String(req.query.formato || 'csv'));
      res.set({ 'Content-Type': x.mime, 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${x.filename}"` }).send(x.content);
    } catch (err) { res.status(err.name === 'PermissionError' ? 403 : (err.status || 400)).json({ error: err.message, code: err.code || null }); }
  });
  // 143: o consentimento de marketing marcado/desmarcado no formulário passa pela MESMA função da aba Consentimento do
  // Marketing (setConsent: histórico em mkt_consents com a evidência, nota LGPD e auditoria). Conceder exige evidência.
  const sim = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
  const consentimentoDoForm = (req, antes) => {
    const b = req.body || {};
    if (b.consent_marketing === undefined) return null;
    const granted = sim(b.consent_marketing);
    delete b.consent_marketing;
    if (granted === !!antes) return null;
    const evidence = String(b.consent_evidence ?? '').trim();
    if (granted && evidence.length < 8) throw Object.assign(new Error('Escreva como o cliente autorizou (ex.: "pediu pelo WhatsApp em 10/12 para receber promoções"). Sem evidência não dá para registrar o consentimento.'), { code: 'EVIDENCIA_OBRIGATORIA', status: 400 });
    return { granted, evidence, source: b.consent_source === 'titular' ? 'titular' : 'equipe' };
  };
  const gravarConsentimento = (req, id, c) => { if (c) setConsent(cid(req), actor(req), { customer_id: id, granted: c.granted, evidence: c.evidence, source: c.source }); return crm.getCustomer(cid(req), id); };
  r.post('/customers', auth, editar, wrap((req) => {
    const c = consentimentoDoForm(req, false);
    const novo = crm.createCustomer(cid(req), actor(req), req.body || {});
    return gravarConsentimento(req, novo.id, c);
  }));
  // 212: duas pessoas na mesma ficha — quem salva por último é avisado em vez de apagar em silêncio o que a outra gravou
  r.use('/customers/:id', fichaVersionada(auth, { tabela: 'customers', rotulo: 'a ficha deste cliente', entidades: ['customer'], perms: ['crm.editar'],
    ignorar: ['auto_debt', 'debt_days', 'default_risk', 'debt_auto_set', 'situation_before'], confere: (req, c) => crm.customerDetail(c, req.params.id, { carteira: carteiraDe(c, actor(req)) }) }));
  r.get('/customers/:id', auth, ver, wrap((req) => { const d = crm.customerDetail(cid(req), req.params.id, { carteira: carteiraDe(cid(req), actor(req)) }); registrarAcesso(cid(req), req.user, 'customer', d.id, 'ficha do cliente'); return d; }));
  // ----- Ficha 360º (cada bloco conforme a permissão de quem pede) — docs/CRM.md
  r.get('/customers/:id/360', auth, ver, wrap((req) => { const d = customer360(cid(req), actor(req), req.params.id); registrarAcesso(cid(req), req.user, 'customer', Number(req.params.id), 'cliente 360'); return d; }));
  // ----- Segmentos (filtros salvos) — docs/CRM.md
  r.get('/segmentos/meta', auth, ver, wrap((req) => seg.meta(cid(req), actor(req))));
  r.get('/segmentos', auth, ver, wrap((req) => ({ list: seg.listSegments(cid(req), actor(req), { all: req.query.all ? '1' : '' }) })));
  r.post('/segmentos/previa', auth, ver, wrap((req) => seg.preview(cid(req), actor(req), req.body || {})));
  r.post('/segmentos', auth, editar, wrap((req) => seg.createSegment(cid(req), actor(req), req.body || {})));
  r.put('/segmentos/:id', auth, editar, wrap((req) => seg.updateSegment(cid(req), actor(req), req.params.id, req.body || {})));
  r.get('/segmentos/:id/clientes', auth, ver, wrap((req) => seg.segmentCustomers(cid(req), actor(req), req.params.id)));
  r.get('/segmentos/:id/clientes.csv', auth, ver, (req, res) => {
    try {
      const { filename, csv } = seg.segmentCsv(cid(req), actor(req), req.params.id);
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${filename}"` }).send(csv);
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
  // ----- Relacionamento (092): classificação, restrições, NPS, fidelidade, duplicados e mesclagens — docs/CRM.md
  // (cada função confere a permissão e que quem pede é uma pessoa; o Lion não propõe nem decide restrições)
  r.get('/relacionamento/meta', auth, wrap((req) => rel.meta(cid(req), actor(req))));
  r.put('/relacionamento/classificacao', auth, wrap((req) => rel.saveScoreConfig(cid(req), actor(req), req.body || {})));
  r.put('/relacionamento/fidelidade', auth, wrap((req) => rel.saveLoyaltyConfig(cid(req), actor(req), req.body || {})));
  r.get('/relacionamento/restricoes', auth, wrap((req) => comLista(rel.listRestrictions(cid(req), actor(req), { status: String(req.query.status || '') }))));
  r.post('/relacionamento/restricoes/:id/decidir', auth, wrap((req) => rel.decideRestriction(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/relacionamento/restricoes/:id/encerrar', auth, wrap((req) => rel.liftRestriction(cid(req), actor(req), req.params.id, req.body?.reason)));
  r.get('/relacionamento/nps', auth, wrap((req) => rel.npsReport(cid(req), actor(req), { de: req.query.de, ate: req.query.ate })));
  r.get('/relacionamento/duplicados', auth, wrap((req) => rel.duplicateGroups(cid(req), actor(req))));
  r.get('/relacionamento/mesclagens', auth, wrap((req) => comLista(rel.listMerges(cid(req), actor(req)))));
  r.get('/customers/:id/relacionamento', auth, wrap((req) => rel.customerPanel(cid(req), actor(req), req.params.id)));
  r.get('/customers/:id/classificacao', auth, wrap((req) => rel.customerScore(cid(req), actor(req), req.params.id)));
  r.post('/customers/:id/restricoes', auth, wrap((req) => rel.proposeRestriction(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/customers/:id/nps', auth, wrap((req) => rel.staffRecordNps(cid(req), actor(req), req.params.id, req.body || {})));
  r.put('/customers/:id', auth, editar, wrap((req) => {
    const antes = crm.getCustomer(cid(req), req.params.id);
    const c = antes.anonymized_at ? null : consentimentoDoForm(req, antes.consent_marketing);
    const salvo = crm.updateCustomer(cid(req), actor(req), req.params.id, req.body || {});
    return gravarConsentimento(req, salvo.id, c);
  }));
  r.post('/customers/:id/merge', auth, editar, wrap((req) => { exigirVer(cid(req), actor(req), req.body?.from_id); for (const x of [req.params.id, req.body?.from_id]) conferirCarteira(cid(req), actor(req), x, 'o cadastro (unir cadastros)'); return crm.mergeCustomers(cid(req), actor(req), req.params.id, req.body?.from_id); })); // 196: carteira
  r.post('/customers/:id/anonymize', auth, wrap((req) => crm.anonymizeCustomer(cid(req), actor(req), req.params.id, req.body?.reason)));
  // ----- LGPD (administrador) -----
  r.get('/customers/:id/lgpd-report', auth, (req, res) => {
    try {
      const rep = lgpd.subjectReport(cid(req), actor(req), req.params.id);
      if (req.query.format === 'json') {
        res.set({ 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="dados-titular-${rep.titular.id}.json"` });
        return res.json(rep);
      }
      res.set('Cache-Control', 'no-store').type('html').send(lgpd.subjectReportHtml(rep));
    } catch (err) { res.status(err.status || (err.code === 'SEM_PERMISSAO' ? 403 : 400)).type('text').send(err.message); }
  });
  r.get('/lgpd/retention', auth, wrap((req) => { if (req.user.role !== 'admin') throw Object.assign(new Error('Apenas administradores'), { status: 403 }); return { ...lgpd.retentionSettings(cid(req)), log: lgpd.lgpdLog(cid(req), actor(req)) }; }));
  r.put('/lgpd/retention', auth, wrap((req) => lgpd.saveRetentionSettings(cid(req), actor(req), req.body || {})));
  r.post('/lgpd/retention/preview', auth, wrap((req) => lgpd.retentionPreview(cid(req), actor(req), req.body?.months)));

  r.post('/customers/:id/notes', auth, editar, wrap((req) => { crm.getCustomer(cid(req), req.params.id); crm.addNote(cid(req), actor(req), Number(req.params.id), req.body?.text); return { ok: true }; }));
  r.post('/customers/:id/drivers', auth, editar, wrap((req) => ({ id: (conferirCarteira(cid(req), actor(req), req.params.id, 'os condutores do cliente'), crm.saveDriver(cid(req), Number(req.params.id), null, req.body || {})) }))); // 196: carteira
  r.put('/customers/:id/drivers/:did', auth, editar, wrap((req) => ({ id: (conferirCarteira(cid(req), actor(req), req.params.id, 'os condutores do cliente'), crm.saveDriver(cid(req), Number(req.params.id), req.params.did, req.body || {})) }))); // 196: carteira

  // Cliente da conversa (acha ou cria, sem duplicar)
  r.post('/from-chat', auth, editar, wrap((req) => {
    const chat = cid(req) === 1 ? db.prepare('SELECT * FROM chats WHERE id = ?').get(String(req.body?.chat_id || '')) : null; // 111: conversas só na empresa principal
    if (!chat) throw Object.assign(new Error('Conversa não encontrada'), { code: 'NAO_ENCONTRADO' });
    const c = crm.customerForChat(cid(req), actor(req), chat);
    recusarOutraCarteira(cid(req), actor(req), c, 'abrir a ficha nem guardar documento deste contato'); // 197: a conversa a pessoa já vê; a ficha, não
    return c;
  }));
  r.post('/import-chats', auth, wrap((req) => {
    if (req.user.role !== 'admin') throw Object.assign(new Error('Apenas administradores'), { status: 403 });
    return { created: crm.importFromChats(cid(req), actor(req)) };
  }));

  r.get('/pipeline', auth, ver, wrap((req) => ({ list: crm.pipeline(cid(req), { owner: req.query.mine ? req.user.id : null, carteira: carteiraDe(cid(req), actor(req)) }), stages: crm.OPP_STAGES })));
  r.post('/opportunities', auth, editar, wrap((req) => { exigirVer(cid(req), actor(req), req.body?.customer_id); return { id: crm.saveOpportunity(cid(req), actor(req), null, req.body || {}) }; })); // 197
  r.put('/opportunities/:id', auth, editar, wrap((req) => {
    const o = db.prepare('SELECT customer_id FROM opportunities WHERE id = ? AND company_id = ?').get(Number(req.params.id), cid(req)); // 197: oportunidade de cliente de outra carteira = não existe
    if (o && !veCliente(cid(req), actor(req), o.customer_id)) throw Object.assign(new Error('Oportunidade não encontrada'), { code: 'NAO_ENCONTRADO' });
    return { id: crm.saveOpportunity(cid(req), actor(req), req.params.id, req.body || {}) };
  }));

  r.get('/reminders', auth, ver, wrap((req) => {
    const uid = carteiraDe(cid(req), actor(req)); // 197: o lembrete é da pessoa e continua; o cliente de outra carteira some dele
    return { list: crm.myReminders(cid(req), req.user.id).map((x) => (x.customer_id && !visivelPara(uid, cid(req), x.customer_id) ? { ...x, customer_id: null, customer_name: null } : x)) };
  }));
  r.post('/reminders', auth, editar, wrap((req) => { exigirVer(cid(req), actor(req), req.body?.customer_id); return { id: crm.addReminder(cid(req), actor(req), req.body || {}) }; })); // 197
  r.post('/reminders/:id/done', auth, ver, wrap((req) => { crm.doneReminder(cid(req), req.user.id, req.params.id); return { ok: true }; }));

  // ----- LION DOCS -----
  r.get('/doc-meta', auth, wrap(() => ({ types: docs.DOC_TYPES, statuses: docs.DOC_STATUS, required: docs.REQUIRED, ai: aiEnabled() })));
  r.get('/customers/:id/documents', auth, perm('docs.ver'), wrap((req) => docs.listDocuments(cid(req), req.params.id)));
  r.post('/customers/:id/documents', auth, editar, (req, res, next) => memUpload.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Arquivo maior que 15 MB' : 'Falha no envio do arquivo', code: 'UPLOAD' });
    next();
  }), wrap((req) => docs.saveDocument(cid(req), actor(req), req.params.id, {
    type: req.body?.type, buffer: req.file?.buffer, originalName: req.file?.originalname, expires_at: req.body?.expires_at,
  })));
  r.post('/customers/:id/documents/from-message', auth, editar, wrap((req) => docs.saveFromMessage(cid(req), actor(req), req.params.id, req.body?.message_id, req.body?.type, req.body?.expires_at)));
  r.get('/documents/:id/file', auth, (req, res) => {
    try {
      docVisivel(req); // 197
      const f = docs.readDocumentFile(cid(req), actor(req), req.params.id);
      res.set({ 'Content-Type': f.mime, 'Cache-Control': 'no-store', 'Content-Disposition': `${req.query.dl === '1' ? 'attachment' : 'inline'}; filename="${f.name}"` });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 400).type('text').send(err.message); }
  });
  r.post('/documents/:id/review', auth, wrap((req) => (docVisivel(req), docs.reviewDocument(cid(req), actor(req), req.params.id, req.body || {}))));
  r.post('/documents/:id/delete-file', auth, wrap((req) => (docVisivel(req), docs.deleteDocumentFile(cid(req), actor(req), req.params.id, req.body?.reason))));
  r.post('/documents/:id/extract', auth, perm('docs.ver'), wrap(async (req) => {
    if (!aiEnabled()) throw Object.assign(new Error('IA não configurada (Ajustes › IA)'), { code: 'IA_DESATIVADA' });
    docVisivel(req); // 197
    const d = docs.getDocument(cid(req), req.params.id);
    const f = docs.readDocumentFile(cid(req), actor(req), d.id);
    const data = await extractDocument(f.buffer, f.mime, docs.DOC_TYPES[d.type]);
    return docs.storeExtraction(cid(req), actor(req), d.id, data);
  }));
  // Pede pelo WhatsApp os documentos que faltam
  r.post('/customers/:id/request-docs', auth, editar, wrap(async (req) => {
    const c = crm.customerDetail(cid(req), req.params.id);
    const { missing } = docs.listDocuments(cid(req), c.id);
    if (!missing.length) throw Object.assign(new Error('Nenhum documento obrigatório faltando'), { code: 'NADA_FALTANDO' });
    const chatId = req.body?.chat_id || c.chats[0]?.id;
    if (!chatId || !c.chats.some((ch) => ch.id === chatId)) throw Object.assign(new Error('Este cliente não tem conversa no WhatsApp'), { code: 'SEM_CONVERSA' });
    const text = docs.missingDocsMessage(c, missing);
    const sent = await sendText(chatId, text);
    recordOutgoing(chatId, sent, text, req.user);
    audit(cid(req), actor(req), 'docs.pedido_enviado', 'customer', c.id, { missing });
    return { ok: true, missing };
  }));
  return r;
}

// Rotina diária: vencimentos e prazo de guarda dos arquivos
setTimeout(() => { try { docs.docsMaintenance(); } catch (err) { console.error('LION DOCS rotina:', err.message); } }, 30000).unref();
setInterval(() => { try { docs.docsMaintenance(); } catch (err) { console.error('LION DOCS rotina:', err.message); } }, 6 * 3600 * 1000).unref();

// Rotina LGPD: liga as solicitações de manutenção antigas ao cliente e aplica o prazo de guarda (só nas empresas que ligaram).
// Roda 2 min depois de iniciar e a cada 12 h.
const lgpdTick = () => {
  try { const ligadas = lgpd.ligarSolicitacoesManutencao(); if (ligadas) console.log(`LGPD: ${ligadas} solicitação(ões) de manutenção ligada(s) ao cliente`); } catch (err) { console.error('LGPD ligação das solicitações:', err.message); }
  try { const n = lgpd.runRetention(); if (n) console.log(`LGPD: ${n} cliente(s) anonimizado(s) pelo prazo de guarda`); } catch (err) { console.error('LGPD rotina:', err.message); }
};
setTimeout(lgpdTick, 120000).unref();
setInterval(lgpdTick, 12 * 3600 * 1000).unref();
