import express from 'express';
import { botaoImprimir, SCRIPT_ACEITE } from '../core/csp.js'; // 147: botão Imprimir sem handler inline (CSP rígida)
import multer from 'multer';
import { db } from '../db.js';
import { companyOf, audit } from '../core/tenancy.js';
import { requirePerm } from '../core/permissions.js';
import { saveDocument, MAX_BYTES } from '../crm/documents.js';
import * as k from './store.js';
import * as rn from './renovacao.js';
import * as ad from './aditivos.js';
import { unitScope, keepContractsInScope, reservationGuard } from '../core/escopo.js'; // 138: contratos por unidade (restrito)
import { marcaHtml, MARCA_CSS, AREA_MM, SAL_VERMELHO } from '../core/marca.js'; // 163: logo oficial SAL nas páginas públicas
import { comTotal, soTotal, levarTeto, tetoDe } from '../core/lista-teto.js'; // 215 (P-212c): total do filtro nas listas com teto

const memUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } });

// ---------------------------------------------------------------------------
// API de contratos (/api/contracts) + página pública de aceite (/contrato/:token).
// Documentação: docs/CONTRATOS.md e docs/API.md
// ---------------------------------------------------------------------------

/** Endereço público do painel (para montar o link do cliente). */
function baseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  return `${proto}://${req.headers.host}`;
}
const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';

// Dados de exemplo para a pré-visualização do modelo
const SAMPLE = () => ({
  contrato: { numero: 'CT-EXEMPLO', emitido_em: Math.floor(Date.now() / 1000) },
  empresa: { razao: 'LOCADORA EXEMPLO LTDA', cnpj: '11222333000181', endereco: 'Av. Exemplo, 100 — Cuiabá/MT', foro: 'Cuiabá/MT', telefone: '(65) 0000-0000' },
  cliente: { type: 'pf', name: 'CLIENTE DE EXEMPLO', doc: '52998224725', phone: '65999990000', email: 'cliente@exemplo.com', cnh_number: '01234567890', cnh_category: 'B', cnh_expires: '2030-01-31', street: 'Rua Exemplo', number: '10', district: 'Centro', city: 'Cuiabá', state: 'MT', cep: '78000-000' },
  condutores: [],
  reserva: { code: 'RES-EXEMPLO' },
  quote: {
    days: 3, rental: { dailyCents: 15000, cents: 45000 }, km: { label: '100 km/dia', cents: 0, franchiseKm: 300, extraKmCents: 120 }, discount: { pct: 0, cents: 0 },
    protection: { code: 'prata', name: 'Prata', cents: 9000 }, fees: [], totalCents: 54000,
    vehicle: { brand: 'Marca', model: 'Modelo', year: 2025, category: 'Econômico' },
    period: { start_at: Math.floor(Date.now() / 1000) + 86400, end_at: Math.floor(Date.now() / 1000) + 4 * 86400 },
  },
});

export function contractsRouter({ auth, sendText, recordOutgoing }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.code === 'NAO_ENCONTRADO' ? 404 : (err.status || 400); // e2e (120): contrato de outra empresa = 404
      if (status >= 500 || !err.code) console.error('Contratos:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null, pending: err.pending || undefined });
    }
  };
  const perm = (p) => (req, res, next) => { try { requirePerm(actor(req), p); next(); } catch (err) { res.status(403).json({ error: err.message, code: err.code }); } };
  const ver = perm('contratos.ver');

  r.get('/meta', auth, ver, wrap((req) => ({
    status: k.CONTRACT_STATUS, fields: k.FIELDS, company: k.contractCompany(cid(req)), template: k.getTemplate(cid(req)),
    versions: k.listTemplateVersions(cid(req)), default_template: k.DEFAULT_TEMPLATE,
    rules: k.contractRules(cid(req)), rule_defs: k.RULES, numbering: k.numberingConfig(cid(req)),
  })));
  r.put('/numbering', auth, wrap((req) => k.saveNumbering(cid(req), actor(req), req.body || {})));
  // 138: restrito às suas unidades — pedido/contrato de outra unidade = 404 (antes de todas as rotas com :id)
  r.use('/renewals/:reservationId', reservationGuard(auth, 'reserva', 'reservationId'));
  r.use('/precheck/:reservationId', reservationGuard(auth, 'reserva', 'reservationId'));
  r.use('/:id', reservationGuard(auth, 'contrato'));
  r.get('/renewals/:reservationId', auth, ver, wrap((req) => ({ list: k.renewalCandidates(cid(req), req.params.reservationId) })));
  r.put('/rules', auth, wrap((req) => k.saveContractRules(cid(req), actor(req), req.body || {})));
  r.put('/company', auth, wrap((req) => k.saveContractCompany(cid(req), actor(req), req.body || {})));
  r.put('/template', auth, wrap((req) => k.saveTemplate(cid(req), actor(req), req.body?.body, req.body?.note)));
  r.get('/template/:version', auth, ver, wrap((req) => k.templateVersion(cid(req), req.params.version)));
  r.post('/template/preview', auth, ver, wrap((req) => {
    const body = String(req.body?.body || '');
    const data = SAMPLE();
    const company = k.contractCompany(cid(req));
    if (company.razao) data.empresa = company; // usa os dados reais da empresa, se já preenchidos
    data.regras = k.contractRules(cid(req));
    return { html: k.renderTemplate(body, data), errors: k.checkTemplate(body) };
  }));
  r.get('/precheck/:reservationId', auth, ver, wrap((req) => {
    const { blockers, pending, issuer_warning, avisos_cliente } = k.precheck(cid(req), req.params.reservationId, { entity_id: Number(req.query.entity_id) || null });
    return { blockers, pending, issuer_warning, avisos_cliente }; // avisos_cliente (102): só aviso, não impede
  }));
  // Multiempresa: empresas do grupo que podem emitir o contrato (sem escolha = dados de Ajustes do contrato, como sempre)
  r.get('/emissores', auth, ver, wrap((req) => k.contractEntities(cid(req))));
  r.get('/', auth, ver, wrap((req) => {
    const sc = unitScope(req.user, cid(req));
    const info = k.listContractsInfo(cid(req), { reservation_id: req.query.reservation_id ? Number(req.query.reservation_id) : null, status: String(req.query.status || ''), q: String(req.query.q || ''), scope: sc });
    const list = keepContractsInScope(cid(req), sc, info.list);
    // 215 (P-212c): total do filtro para a tela avisar "Mostrando X de Y". 219 (P-215b): o filtro de unidade já vai na
    // consulta (corte e total só do que a pessoa enxerga); o filtro em JavaScript fica como segunda conferência.
    return { list, ...soTotal(comTotal({ brutas: info.brutas, visiveis: list, teto: info.limite, contar: info.contar })) };
  }));
  // renews_contract_id omitido: usa o contrato indicado no pedido de renovação; null/0: contrato novo
  r.post('/', auth, wrap((req) => k.issueContract(cid(req), actor(req), req.body?.reservation_id, {
    override_reason: req.body?.override_reason,
    entity_id: Number(req.body?.entity_id) || null,
    renews_contract_id: req.body && Object.hasOwn(req.body, 'renews_contract_id') ? (Number(req.body.renews_contract_id) || null) : undefined,
  })));
  // M05: contratos a vencer (?dias=7|15|30|60) e renovação (novo pedido de reserva, com aprovação humana normal)
  // 222 (P-221a): o escopo de unidade entra na consulta (antes do corte de 500) e a resposta leva total/limite/cortada
  r.get('/vencendo', auth, ver, wrap((req) => { const sc = unitScope(req.user, cid(req)); const rows = rn.expiringContracts(cid(req), { dias: req.query.dias, scope: sc }); const list = levarTeto(rows, keepContractsInScope(cid(req), sc, rows));
    return { dias: Math.max(1, Math.min(365, Number(req.query.dias) || 15)), vencidos_dias: rn.VENCIDOS_DIAS, filtros: rn.FILTROS_DIAS, list, ...tetoDe(list) }; }));
  r.get('/aditivos/meta', auth, ver, wrap(() => ({ types: ad.AMENDMENT_TYPES, status: ad.AMENDMENT_STATUS })));
  r.get('/:id', auth, ver, wrap((req) => k.contractDetail(cid(req), req.params.id)));
  r.get('/:id/series', auth, ver, wrap((req) => ({ list: k.contractSeries(cid(req), req.params.id) })));

  // Página para ler/imprimir (Imprimir → Salvar como PDF)
  r.get('/:id/print', auth, ver, (req, res) => {
    try {
      const row = k.contractRowForPage(cid(req), req.params.id);
      audit(cid(req), { type: 'user', id: req.user.id }, 'contrato.visualizado', 'contract', row.id, { number: row.number });
      const detail = k.contractDetail(cid(req), row.id);
      const warn = row.status === 'cancelado' ? `CANCELADO — ${k.escHtml(row.cancel_reason || '')}` : detail.outdated ? 'DESATUALIZADO — a reserva mudou depois da emissão' : '';
      res.setHeader('Cache-Control', 'no-store');
      res.type('html').send(k.contractPage(row, {
        banner: `<div class="ct-bar">${botaoImprimir()}<span>${k.escHtml(k.CONTRACT_STATUS[row.status])}</span>${warn ? `<span class="ct-warn">${warn}</span>` : ''}</div>`,
      }));
    } catch (err) { res.status(err.status || 404).type('text').send(err.message); }
  });
  r.post('/:id/link', auth, wrap((req) => {
    const { token, expires_at } = k.createAcceptLink(cid(req), actor(req), req.params.id);
    return { url: `${baseUrl(req)}/contrato/${token}`, expires_at };
  }));
  r.post('/:id/send', auth, wrap(async (req) => {
    const c = k.contractDetail(cid(req), req.params.id);
    const resv = db.prepare('SELECT chat_id FROM reservation_requests WHERE id = ? AND company_id = ?').get(c.reservation_id, cid(req));
    if (!resv?.chat_id) throw Object.assign(new Error('Esta reserva não tem conversa no WhatsApp. Use "Copiar link".'), { code: 'SEM_CONVERSA' });
    const { token } = k.createAcceptLink(cid(req), actor(req), c.id);
    const text = k.linkMessage(c, `${baseUrl(req)}/contrato/${token}`);
    const sent = await sendText(resv.chat_id, text);
    recordOutgoing(resv.chat_id, sent, text, req.user);
    return { ok: true };
  }));
  r.post('/:id/signed', auth, memUpload.single('file'), wrap((req) => {
    const c = k.contractDetail(cid(req), req.params.id);
    if (c.status !== 'emitido') throw Object.assign(new Error(`Contrato ${c.status_label.toLowerCase()}`), { code: 'STATUS_INVALIDO' });
    requirePerm(actor(req), 'contratos.emitir', 'Você não tem permissão para registrar contratos.');
    if (!req.file) throw Object.assign(new Error('Anexe a foto ou o PDF do contrato assinado'), { code: 'ARQUIVO_OBRIGATORIO' });
    const doc = saveDocument(cid(req), actor(req), c.customer_id, { type: 'contrato_assinado', buffer: req.file.buffer, originalName: `${c.number} assinado` });
    return k.markSigned(cid(req), actor(req), c.id, doc.id);
  }));
  r.post('/:id/cancel', auth, wrap((req) => k.cancelContract(cid(req), actor(req), req.params.id, req.body?.reason)));
  r.post('/:id/renovar', auth, wrap((req) => rn.renewContract(cid(req), actor(req), req.params.id, { start_at: req.body?.start_at, end_at: req.body?.end_at })));

  // ---------- aditivos (documento próprio que altera o contrato vigente; não é renovação) ----------
  r.get('/:id/aditivos', auth, ver, wrap((req) => ({ list: ad.listAmendments(cid(req), req.params.id), types: ad.AMENDMENT_TYPES })));
  r.post('/:id/aditivos', auth, wrap((req) => ad.issueAmendment(cid(req), actor(req), req.params.id, req.body || {})));
  r.get('/:id/aditivos/:aid', auth, ver, wrap((req) => ad.amendmentDetail(cid(req), req.params.id, req.params.aid)));
  r.get('/:id/aditivos/:aid/print', auth, ver, (req, res) => {
    try {
      const row = ad.amendmentRowForPage(cid(req), req.params.id, req.params.aid);
      audit(cid(req), { type: 'user', id: req.user.id }, 'contrato.aditivo_visualizado', 'contract_amendment', row.id, { number: row.number });
      const warn = row.status === 'cancelado' ? `CANCELADO — ${k.escHtml(row.cancel_reason || '')}` : '';
      res.setHeader('Cache-Control', 'no-store');
      res.type('html').send(ad.amendmentPage(row, {
        banner: `<div class="ct-bar">${botaoImprimir()}<span>${k.escHtml(ad.AMENDMENT_STATUS[row.status])}</span>${warn ? `<span class="ct-warn">${warn}</span>` : ''}</div>`,
      }));
    } catch (err) { res.status(err.status || 404).type('text').send(err.message); }
  });
  r.post('/:id/aditivos/:aid/link', auth, wrap((req) => {
    const { token, expires_at } = ad.createAmendmentLink(cid(req), actor(req), req.params.id, req.params.aid);
    return { url: `${baseUrl(req)}/aditivo/${token}`, expires_at };
  }));
  r.post('/:id/aditivos/:aid/send', auth, wrap(async (req) => {
    const a = ad.amendmentDetail(cid(req), req.params.id, req.params.aid);
    const c = k.contractDetail(cid(req), a.contract_id);
    const resv = db.prepare('SELECT chat_id FROM reservation_requests WHERE id = ? AND company_id = ?').get(c.reservation_id, cid(req));
    if (!resv?.chat_id) throw Object.assign(new Error('Esta reserva não tem conversa no WhatsApp. Use "Copiar link".'), { code: 'SEM_CONVERSA' });
    const { token } = ad.createAmendmentLink(cid(req), actor(req), c.id, a.id);
    const text = ad.amendmentLinkMessage(a, `${baseUrl(req)}/aditivo/${token}`);
    const sent = await sendText(resv.chat_id, text);
    recordOutgoing(resv.chat_id, sent, text, req.user);
    return { ok: true };
  }));
  r.post('/:id/aditivos/:aid/signed', auth, memUpload.single('file'), wrap((req) => {
    const { amendment: a, contract: c } = ad.assertCanSign(cid(req), actor(req), req.params.id, req.params.aid);
    if (!req.file) throw Object.assign(new Error('Anexe a foto ou o PDF do aditivo assinado'), { code: 'ARQUIVO_OBRIGATORIO' });
    const doc = saveDocument(cid(req), actor(req), c.customer_id, { type: 'contrato_assinado', buffer: req.file.buffer, originalName: `${a.number} assinado` });
    return ad.markAmendmentSigned(cid(req), actor(req), c.id, a.id, doc.id);
  }));
  r.post('/:id/aditivos/:aid/cancel', auth, wrap((req) => ad.cancelAmendment(cid(req), actor(req), req.params.id, req.params.aid, req.body?.reason)));
  return r;
}

/** Página pública do link de aceite e o envio do aceite. Sem login: o token é a chave. */
export function mountPublicContracts(app, { note }) {
  const page = (res, html, status = 200) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex');
    res.status(status).type('html').send(html);
  };
  // 163: aviso do link com o logo oficial SAL. 179 (P-176a): `v` = o documento do link, quando existe — documento de
  // outra marca sai com o logo PRÓPRIO da empresa (se tiver) ou sem logo; a marca SAL só aparece em documento da SAL
  // (e no link inválido, em que não há documento nenhum).
  const simple = (title, msg, v = null) => {
    const sal = !v || v.marca_sal !== false;
    const proprio = !sal && typeof v.marca_html === 'string' ? v.marca_html : '';
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${k.escHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;background:#f3f3f3;color:#111;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:16px;box-sizing:border-box}.box{background:#fff;padding:28px;border-radius:12px;max-width:440px;box-shadow:0 1px 4px rgba(0,0,0,.12)}${sal ? `.box{border-top:4px solid ${SAL_VERMELHO}}` : ''}${sal || proprio ? `${MARCA_CSS}.box .sal-marca{margin:-10px 0 6px -${AREA_MM}mm}` : ''}</style></head>
<body><div class="box">${sal ? marcaHtml() : proprio}<h2>${k.escHtml(title)}</h2><p>${k.escHtml(msg)}</p></div></body></html>`;
  };

  const acceptForm = (v, { what = 'contrato', from = '/contrato/', to = '/api/public/contracts/' } = {}) => `<form id="acc" class="no-print" data-de="${from}" data-para="${to}" style="margin-top:28px;padding:16px;border:2px solid #111;border-radius:10px;font-family:system-ui,sans-serif">
  <h2 style="margin-top:0">Aceite do ${what}</h2>
  <label style="display:block;margin-bottom:10px">Seu ${v.doc_kind}<br><input name="doc" inputmode="numeric" autocomplete="off" required style="font-size:17px;padding:8px;width:100%;max-width:260px;box-sizing:border-box"></label>
  <label style="display:flex;gap:8px;align-items:flex-start;margin-bottom:14px"><input type="checkbox" name="agree" required style="width:20px;height:20px"> <span>Li todo o ${what} acima e <b>aceito</b> as condições.</span></label>
  <button style="font-size:17px;padding:10px 18px;border-radius:8px;border:0;background:${v.marca_sal === false ? '#111' : SAL_VERMELHO};color:#fff;cursor:pointer">Aceitar ${what}</button>
  <p id="msg" role="status" style="margin:12px 0 0"></p>
  <p style="font-size:12px;color:#555">Ao aceitar, registramos data, hora, endereço IP, navegador e o código do texto, como prova do aceite.</p>
</form>
${SCRIPT_ACEITE}`;

  app.get('/contrato/:token', (req, res) => {
    const v = k.publicView(req.params.token);
    if (v.state === 'invalido') return page(res, simple('Link inválido', 'Confira se o link foi copiado inteiro ou peça um novo à locadora.'), 404);
    if (v.state === 'expirado') return page(res, simple('Link vencido', `O link do contrato ${v.number} venceu. Peça um novo à locadora.`, v), 410);
    if (v.state === 'bloqueado') return page(res, simple('Link bloqueado', 'Houve tentativas com documento diferente do contrato. Fale com a locadora.', v), 423);
    if (v.state === 'indisponivel') return page(res, simple('Contrato indisponível', `O contrato ${v.number} não está mais disponível para aceite. Fale com a locadora.`, v), 410);
    const row = { number: v.number, html: v.html, sha256: v.sha256, status: 'emitido', marca_sal: v.marca_sal, marca_html: v.marca_html }; // 179: marca_html = logo do documento (SAL ou próprio)
    const form = acceptForm(v);
    if (v.state === 'aceito') {
      return page(res, k.contractPage({ ...row, status: 'aceito_publico' }, {
        banner: `<div class="ct-bar"><b>✅ Contrato aceito.</b> Obrigado! ${botaoImprimir('Salvar/Imprimir')}</div>`, signatures: false,
        extra: `<p class="ct-foot">Aceito em ${k.escHtml(k.fmtDateTime(v.accepted_at))} (horário de Cuiabá).</p>`,
      }));
    }
    return page(res, k.contractPage(row, { title: `Contrato ${v.number} — ${v.company}`, extra: form, signatures: false }));
  });

  // M05: aditivo contratual — mesma página e mesmas regras do aceite do contrato
  app.get('/aditivo/:token', (req, res) => {
    const v = ad.publicAmendmentView(req.params.token);
    if (v.state === 'invalido') return page(res, simple('Link inválido', 'Confira se o link foi copiado inteiro ou peça um novo à locadora.'), 404);
    if (v.state === 'expirado') return page(res, simple('Link vencido', `O link do ${v.number} venceu. Peça um novo à locadora.`, v), 410);
    if (v.state === 'bloqueado') return page(res, simple('Link bloqueado', 'Houve tentativas com documento diferente do contrato. Fale com a locadora.', v), 423);
    if (v.state === 'indisponivel') return page(res, simple('Aditivo indisponível', `O ${v.number} não está mais disponível para aceite. Fale com a locadora.`, v), 410);
    const row = { number: v.number, html: v.html, sha256: v.sha256, status: 'emitido', marca_sal: v.marca_sal, marca_html: v.marca_html }; // 179: marca_html = logo do documento (SAL ou próprio)
    if (v.state === 'aceito') {
      return page(res, ad.amendmentPage(row, {
        banner: `<div class="ct-bar"><b>✅ Aditivo aceito.</b> Obrigado! ${botaoImprimir('Salvar/Imprimir')}</div>`, signatures: false,
        extra: `<p class="ct-foot">Aceito em ${k.escHtml(k.fmtDateTime(v.accepted_at))} (horário de Cuiabá).</p>`,
      }));
    }
    return page(res, ad.amendmentPage(row, { title: `${v.number} — ${v.company}`, extra: acceptForm(v, { what: 'aditivo', from: '/aditivo/', to: '/api/public/aditivos/' }), signatures: false }));
  });
  app.post('/api/public/aditivos/:token/accept', (req, res) => {
    try {
      const out = ad.acceptAmendmentByToken(req.params.token, { doc: req.body?.doc, agree: req.body?.agree === true, ip: clientIp(req), ua: req.headers['user-agent'] });
      if (out.chat_id) { try { note(out.chat_id, `📄 ${out.number} aceito pelo cliente pelo link (${k.fmtDateTime(out.accepted_at)}).`); } catch { /* conversa apagada */ } }
      res.json({ ok: true });
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });

  app.post('/api/public/contracts/:token/accept', (req, res) => {
    try {
      const out = k.acceptByToken(req.params.token, { doc: req.body?.doc, agree: req.body?.agree === true, ip: clientIp(req), ua: req.headers['user-agent'] });
      if (out.chat_id) { try { note(out.chat_id, `📄 Contrato ${out.number} aceito pelo cliente pelo link (${k.fmtDateTime(out.accepted_at)}).`); } catch { /* conversa apagada */ } }
      res.json({ ok: true });
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
}
