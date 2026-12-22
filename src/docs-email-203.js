// ---------------------------------------------------------------------------
// Frente 203 (P-186h + P-187a) — ENVIAR POR E-MAIL, direto do sistema, os documentos que só geravam PDF e texto:
//   os          ordem de serviço            → oficina / fornecedor da OS
//   fechamento  fechamento da locação       → cliente da reserva
//   contrato    contrato de locação         → cliente da reserva
//   multa       carta de multa (modelo)     → cliente / condutor da multa
//   requisicao  requisição ou pedido de compra → fornecedor da requisição
//
// Um padrão só, reutilizável: GET /api/docs-email/:tipo/:id devolve o que a janela precisa (destinatário do cadastro,
// assunto e mensagem padrão, nome do PDF, envios anteriores e se o e-mail do sistema está configurado);
// POST /api/docs-email/:tipo/:id envia, com o PDF anexado. O PDF é o MESMO do botão de imprimir (mesma função,
// mesma permissão, mesma unidade): quem não pode ver o documento não chega a enviá-lo. NENHUMA permissão nova.
//
// Regras: só PESSOA envia, clicando no botão (o Lion, as rotinas e as integrações não); nada é enviado sozinho;
// destinatário validado; anexo de no máximo 10 MB; segundo clique no mesmo envio é recusado (envio em andamento
// ou mesmo documento + mesmo destinatário há menos de 2 minutos, salvo confirmação expressa de reenvio);
// sem SMTP configurado nada sai e a resposta explica o que falta; todo envio (e toda falha) fica em `doc_emails`,
// na auditoria (quem, para quem, qual documento) e no histórico do próprio registro quando ele tem histórico.
// Documentação: docs/DOCS-EMAIL-203.md
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { requirePerm, PermissionError } from './core/permissions.js';
import { isEmail } from './core/validate.js';
import { scopeOf, vehicleInScope, reservationVisible, contractVisible, notFound } from './core/escopo.js';
import { veCliente } from './crm/carteira-197.js';
import * as mailerMod from './core/mailer.js';
import { buildPdf } from './ged/pdf.js';
import { marcaPdf } from './core/marca.js';
import { orderDetail } from './frota/ordens.js';
import { closingDetail } from './rent/fechamento.js';
import { purchaseDetail } from './compras.js';
import { contractRowForPage, CONTRACT_STATUS, fmtDateTime } from './contracts/store.js';
import { orderPdf, closingPdf } from './locavia-186.js';
import { requisitionPdf } from './locavia-187.js';
import { fineLetter, fineVisible } from './locavia-187-docs.js';
import { nomeDaEmpresa, comEmpresa } from './core/email-empresa-203.js';

migration('203_docs_email', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS doc_emails (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                 -- os | fechamento | contrato | multa | requisicao
    ref_id INTEGER NOT NULL, ref_code TEXT,
    to_email TEXT NOT NULL, subject TEXT NOT NULL, filename TEXT, bytes INTEGER,
    ok INTEGER NOT NULL DEFAULT 0, error TEXT,
    user_id INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_doc_emails_ref ON doc_emails(company_id, kind, ref_id, id);
  `);
});

export const MAX_PDF_BYTES = 10 * 1024 * 1024; // o mesmo teto dos anexos do mailer (src/core/mailer.js)
export const REENVIO_SEGUNDOS = 120;           // mesmo documento + mesmo destinatário dentro deste prazo = pedir confirmação
const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/\r\n/g, '\n').trim().slice(0, max);
const linha = (v, max) => txt(v, max).replace(/\s+/g, ' ');
function pessoa(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só uma pessoa envia documento por e-mail, clicando no botão. O Lion e as rotinas não enviam.');
  return actor.user;
}
const empresaNome = (cid) => nomeDaEmpresa(cid); // 204: nunca o nome técnico "Empresa principal"
const emailOk = (v) => { const s = String(v || '').trim().toLowerCase(); return s && isEmail(s) ? s : ''; };
const fornecedor = (cid, id) => (id ? db.prepare('SELECT id, name, email FROM suppliers WHERE id = ? AND company_id = ?').get(Number(id), cid) || null : null);
/** E-mail do cadastro do cliente — só para quem vê esse cliente (restrição por carteira, frente 197). */
function emailDoCliente(cid, actor, customerId) {
  if (!customerId) return '';
  const c = db.prepare('SELECT id, owner_id, email FROM customers WHERE id = ? AND company_id = ? AND anonymized_at IS NULL').get(Number(customerId), cid);
  return c && veCliente(cid, actor, c) ? emailOk(c.email) : '';
}
const assinatura = (cid, u) => `Atenciosamente,\n${u.name || 'Equipe'}\n${empresaNome(cid)}`;
const corpo = (saudacao, texto, cid, u) => [saudacao, '', texto, '', assinatura(cid, u)].join('\n');

// ---------------------------------------------------------------- contrato: PDF do texto congelado
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };
const semTags = (h) => String(h).replace(/<br\s*\/?>/gi, '\n').replace(/<\/(td|th)>/gi, '  ').replace(/<\/(tr|li|div)>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, k) => ENT[k]).replace(/[ \t]+/g, ' ');
/** HTML do contrato (h1, h2, p, tabela de valores) → blocos do gerador de PDF, na mesma ordem. Nada é reescrito. */
export function contratoBlocos(html) {
  const out = [];
  const re = /<(h1|h2|p|table|div)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const kind = m[1].toLowerCase() === 'h1' ? 'title' : m[1].toLowerCase() === 'h2' ? 'subtitle' : 'p';
    for (const l of semTags(m[2]).split('\n').map((s) => s.trim()).filter(Boolean)) out.push({ kind, text: l, ...(kind === 'p' ? { align: 'left' } : {}) });
  }
  return out;
}
function contratoPdf(cid, k) {
  let emp = {}; try { emp = JSON.parse(k.data_json || '{}').empresa || {}; } catch { emp = {}; }
  const blocos = contratoBlocos(k.html);
  if (!blocos.length) throw fail('CONTRATO_SEM_TEXTO', 'Este contrato não tem texto para enviar', 409);
  if (k.accepted_at) blocos.push({ kind: 'small', text: `Aceite eletrônico: aceito pelo titular do documento ${k.accepted_doc || '—'} em ${fmtDateTime(k.accepted_at)} (horário de Cuiabá). Código da prova: ${k.accepted_evidence || '—'}` });
  else if (k.signed_at) blocos.push({ kind: 'small', text: `Assinado em papel — registrado em ${fmtDateTime(k.signed_at)}.` });
  blocos.push({ kind: 'small', text: `Contrato ${k.number} · Código de verificação do texto (SHA-256): ${k.sha256}` });
  return { filename: `contrato-${String(k.number).replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`, content: buildPdf(blocos, { footer: `Contrato ${k.number}`, ...marcaPdf(cid, [emp.razao, emp.fantasia]) }), emissor: [emp.razao, emp.fantasia] };
}

// ---------------------------------------------------------------- os cinco documentos
// Cada tipo: ver(cid, actor, id, extra) confere a permissão e a unidade (as mesmas da tela) e devolve os dados do
// envio — { ref_id, code, rotulo, to, to_nome, subject, text, emissor?, pdf(), historico(texto) }.
export const TIPOS = {
  os: { rotulo: 'Ordem de serviço', enviado: 'enviada', para: 'oficina / fornecedor', permissao: 'manutencao.ver' },
  fechamento: { rotulo: 'Fechamento da locação', enviado: 'enviado', para: 'cliente', permissao: 'reservas.ver' },
  contrato: { rotulo: 'Contrato de locação', enviado: 'enviado', para: 'cliente', permissao: 'contratos.ver' },
  multa: { rotulo: 'Carta de multa', enviado: 'enviada', para: 'cliente / condutor', permissao: 'frota.ver' },
  requisicao: { rotulo: 'Requisição / pedido de compra', enviado: 'enviado', para: 'fornecedor', permissao: 'compras.solicitar, compras.gerenciar ou compras.aprovar (a mesma de ver a requisição)' },
};
const evento = (tabela, coluna) => (id, u, texto) => db.prepare(`INSERT INTO ${tabela} (${coluna}, user_id, body, at) VALUES (?, ?, ?, ?)`).run(id, u.id, String(texto).slice(0, 500), now());
const VER = {
  os(cid, actor, id) {
    const u = pessoa(actor);
    const o = orderDetail(cid, actor, id); // exige ver manutenção
    const scope = scopeOf(actor, cid);
    if (scope && !vehicleInScope(cid, scope, o.vehicle_id)) throw notFound();
    const f = fornecedor(cid, o.supplier_id);
    return { ref_id: o.id, code: o.code, to: emailOk(f?.email), to_nome: f?.name || o.supplier_name || '',
      subject: `Ordem de serviço ${o.code} — ${o.plate} — ${empresaNome(cid)}`,
      text: corpo(`Olá${o.supplier_name ? `, ${o.supplier_name}` : ''}.`, `Segue em anexo a ordem de serviço ${o.code} do veículo ${o.plate}${o.vehicle_label ? ` (${o.vehicle_label})` : ''}.\nPor favor, confirme o recebimento respondendo este e-mail.`, cid, u),
      pdf: () => orderPdf(cid, actor, o.id), historico: (t) => evento('fleet_work_order_events', 'work_order_id')(o.id, u, t) };
  },
  fechamento(cid, actor, id) {
    const u = pessoa(actor); requirePerm(actor, 'reservas.ver');
    const c = closingDetail(cid, id);
    if (!reservationVisible(cid, scopeOf(actor, cid), c.reservation_id)) throw notFound();
    const r = db.prepare('SELECT id, company_id, code, status, version, customer_id, customer_name, customer_email FROM reservation_requests WHERE id = ? AND company_id = ?').get(c.reservation_id, cid);
    return { ref_id: c.id, code: r.code, to: emailOk(r.customer_email) || emailDoCliente(cid, actor, r.customer_id), to_nome: r.customer_name || '',
      subject: `Fechamento da locação — reserva ${r.code} — ${empresaNome(cid)}`,
      text: corpo(`Olá${r.customer_name ? `, ${r.customer_name}` : ''}.`, `Segue em anexo o resumo do fechamento da sua locação (reserva ${r.code}).\nEste resumo não é nota fiscal nem recibo de pagamento.`, cid, u),
      pdf: () => closingPdf(cid, actor, c.id),
      historico: (t) => db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_id, actor_name, action, from_status, to_status, version, justification, at)
        VALUES (?, ?, 'user', ?, ?, 'email_fechamento', ?, ?, ?, ?, ?)`).run(r.id, cid, String(u.id), u.name || null, r.status, r.status, r.version, String(t).slice(0, 500), now()) };
  },
  contrato(cid, actor, id) {
    const u = pessoa(actor); requirePerm(actor, 'contratos.ver');
    const k = contractRowForPage(cid, id);
    if (!contractVisible(cid, scopeOf(actor, cid), k.id)) throw notFound();
    if (k.status === 'cancelado') throw fail('CONTRATO_CANCELADO', 'Este contrato está cancelado: não é enviado ao cliente.', 409);
    const r = db.prepare('SELECT code, customer_id, customer_name, customer_email FROM reservation_requests WHERE id = ? AND company_id = ?').get(k.reservation_id, cid) || {};
    let doc = null;
    const pdf = () => (doc ||= contratoPdf(cid, k));
    let emp = {}; try { emp = JSON.parse(k.data_json || '{}').empresa || {}; } catch { emp = {}; }
    return { ref_id: k.id, code: k.number, to: emailOk(r.customer_email) || emailDoCliente(cid, actor, k.customer_id || r.customer_id), to_nome: r.customer_name || '',
      subject: `Contrato de locação ${k.number}${emp.fantasia || emp.razao ? ` — ${emp.fantasia || emp.razao}` : ''}`, emissor: [emp.razao, emp.fantasia],
      text: corpo(`Olá${r.customer_name ? `, ${r.customer_name}` : ''}.`, `Segue em anexo o contrato de locação ${k.number} (${CONTRACT_STATUS[k.status]?.toLowerCase() || k.status}).\nO aceite eletrônico é feito pelo link pessoal enviado pela locadora; este e-mail traz o texto do contrato para leitura e arquivo.`, cid, u),
      pdf, historico: (t) => db.prepare('INSERT INTO contract_events (contract_id, actor_type, actor_id, actor_name, action, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(k.id, 'user', String(u.id), u.name || null, 'email_enviado', String(t).slice(0, 500), now()) };
  },
  multa(cid, actor, id, extra = {}) {
    const u = pessoa(actor);
    const modelo = String(extra.modelo ?? '').trim();
    if (!modelo) throw fail('MODELO_OBRIGATORIO', 'Escolha o modelo da carta');
    const l = fineLetter(cid, actor, id, modelo); // exige ver a frota; multa de carro de outra unidade = 404
    const f = db.prepare('SELECT id, plate, ait, customer_id, customer_name, driver_name FROM fleet_fines WHERE id = ? AND company_id = ?').get(Number(id), cid);
    const nome = f.customer_name || f.driver_name || '';
    return { ref_id: f.id, code: f.ait || `multa ${f.id}`, to: emailDoCliente(cid, actor, f.customer_id), to_nome: nome,
      subject: l.subject || `${l.name} — placa ${f.plate}`,
      text: l.kind === 'email' ? l.body : corpo(`Olá${nome ? `, ${nome}` : ''}.`, `Segue em anexo a carta sobre a multa de trânsito do veículo de placa ${f.plate}${f.ait ? ` (auto ${f.ait})` : ''}.`, cid, u),
      modelo: l.name, faltando: l.missing, pdf: () => fineLetter(cid, actor, f.id, modelo, { pdf: true }), historico: null };
  },
  requisicao(cid, actor, id) {
    const u = pessoa(actor);
    const p = purchaseDetail(cid, actor, id); // mesma permissão e unidade da tela de Compras
    const f = fornecedor(cid, p.supplier_id);
    const code = p.po_code || p.code;
    return { ref_id: p.id, code, to: emailOk(f?.email), to_nome: f?.name || p.supplier_name || '', rotulo: p.po_code ? 'Pedido de compra' : 'Requisição de compra', enviado: p.po_code ? 'enviado' : 'enviada',
      subject: `${p.po_code ? 'Pedido de compra' : 'Requisição de compra'} ${code} — ${empresaNome(cid)}`,
      text: corpo(`Olá${p.supplier_name ? `, ${p.supplier_name}` : ''}.`, p.po_code
        ? `Segue em anexo o pedido de compra ${code}.\nPor favor, confirme o recebimento e o prazo de entrega respondendo este e-mail.`
        : `Segue em anexo a requisição de compra ${code}, para cotação.\nEste documento ainda não é pedido de compra e não autoriza a entrega.`, cid, u),
      pdf: () => requisitionPdf(cid, actor, p.id, { paraFornecedor: true }), /* 204: sem as cotações dos concorrentes */ historico: (t) => evento('purchase_events', 'purchase_id')(p.id, u, t) };
  },
};
function dados(cid, actor, kind, id, extra) {
  pessoa(actor);
  if (!Object.hasOwn(VER, kind)) throw fail('NAO_ENCONTRADO', 'Documento não disponível para envio', 404);
  if (!/^\d{1,12}$/.test(String(id))) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  return VER[kind](cid, actor, Number(id), extra || {});
}

/** O e-mail do sistema está pronto? Devolve { ok, falta } — `falta` em português, para a tela explicar. */
export function situacaoDoEmail(mail = mailerMod) {
  let ok = false;
  try { ok = !!mail.mailConfigured(); } catch { ok = false; }
  if (ok) return { ok: true, falta: null };
  let s = {}; try { s = mail.mailSettings ? mail.mailSettings() : {}; } catch { s = {}; }
  const itens = [!s.host && 'o servidor de envio (SMTP)', !s.from && 'o e-mail do remetente', s.user && !s.has_password && 'a senha do e-mail'].filter(Boolean);
  return { ok: false, falta: `O e-mail do sistema ainda não está configurado${itens.length ? ` — falta ${itens.join(', ')}` : ''}. Um administrador preenche em Ajustes › Portal do site › "E-mail para os códigos de acesso" (ou em Central de integrações › E-mail). Enquanto isso, baixe o PDF e envie pelo seu e-mail.` };
}

const envios = (cid, kind, refId) => db.prepare(`SELECT e.id, e.to_email, e.subject, e.filename, e.ok, e.error, e.created_at, u.name AS user_name FROM doc_emails e LEFT JOIN users u ON u.id = e.user_id
  WHERE e.company_id = ? AND e.kind = ? AND e.ref_id = ? ORDER BY e.id DESC LIMIT 30`).all(cid, kind, refId);

/** O que a janela "Enviar por e-mail" mostra antes do envio. Não envia nem gera o PDF. */
export function emailPreview(cid, actor, kind, id, extra = {}, { mailer = null } = {}) {
  const d = dados(cid, actor, kind, id, extra);
  const s = situacaoDoEmail(mailer || mailerMod);
  return { kind, kind_label: TIPOS[kind].rotulo, para: TIPOS[kind].para, id: d.ref_id, code: d.code, to: d.to, to_nome: d.to_nome, subject: d.subject, message: d.text,
    modelo: d.modelo || null, faltando: d.faltando || [], email_configurado: s.ok, falta: s.falta, limite_mb: MAX_PDF_BYTES / 1024 / 1024, envios: envios(cid, kind, d.ref_id) };
}

/**
 * Frente 204 (P-203b): envios por e-mail já feitos de um documento, para a ficha do próprio registro. Só leitura; a
 * mesma conferência de quem vê o documento. A multa não tem tabela de histórico: a ficha dela mostra esta lista.
 */
export function enviosDoDocumento(cid, actor, kind, id) {
  pessoa(actor);
  if (!Object.hasOwn(VER, kind) || !/^\d{1,12}$/.test(String(id))) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  const refId = kind === 'multa' ? fineVisible(cid, actor, Number(id)).id : dados(cid, actor, kind, id, {}).ref_id;
  return { kind, id: refId, envios: envios(cid, kind, refId) };
}

const emAndamento = new Set(); // envios em curso neste processo (duplo clique)
/**
 * Envia o documento com o PDF anexado. b: { to, subject?, message?, modelo? (multa), confirmar_reenvio? }.
 * `mailer` injetável nos testes (padrão: src/core/mailer.js).
 */
export async function sendDocEmail(cid, actor, kind, id, b = {}, { mailer = null } = {}) {
  const u = pessoa(actor);
  const d = dados(cid, actor, kind, id, b);
  const to = linha(b.to, 200).toLowerCase() || d.to;
  if (!to) throw fail('EMAIL_OBRIGATORIO', `Informe o e-mail de destino (${TIPOS[kind].para}): o cadastro não tem e-mail.`);
  if (!isEmail(to)) throw fail('EMAIL_INVALIDO', 'E-mail de destino inválido');
  const subject = linha(b.subject, 200) || d.subject;
  const text = txt(b.message, 6000) || d.text;
  if (text.length < 10) throw fail('MENSAGEM_CURTA', 'Escreva a mensagem do e-mail');
  const mail = mailer || mailerMod;
  const s = situacaoDoEmail(mail);
  if (!s.ok) throw fail('SMTP_NAO_CONFIGURADO', `${s.falta} Nada foi enviado.`, 409);
  const chave = `${cid}:${kind}:${d.ref_id}:${to}`;
  if (emAndamento.has(chave)) throw fail('ENVIO_EM_ANDAMENTO', 'Este e-mail já está sendo enviado. Aguarde a resposta.', 409);
  const recente = db.prepare('SELECT created_at FROM doc_emails WHERE company_id = ? AND kind = ? AND ref_id = ? AND to_email = ? AND ok = 1 AND created_at >= ? ORDER BY id DESC LIMIT 1').get(cid, kind, d.ref_id, to, now() - REENVIO_SEGUNDOS);
  if (recente && b.confirmar_reenvio !== true) throw fail('ENVIO_REPETIDO', `Este documento acabou de ser enviado para ${to}. Para enviar de novo, confirme o reenvio.`, 409);
  emAndamento.add(chave);
  try {
    const pdf = d.pdf();
    if (!Buffer.isBuffer(pdf.content) || !pdf.content.length) throw fail('PDF_VAZIO', 'Não foi possível gerar o PDF deste documento', 500);
    if (pdf.content.length > MAX_PDF_BYTES) throw fail('ANEXO_GRANDE', `O PDF tem mais de ${MAX_PDF_BYTES / 1024 / 1024} MB e não cabe no e-mail. Baixe o PDF e envie por outro meio.`, 413);
    const grava = (ok, erro) => db.prepare('INSERT INTO doc_emails (company_id, kind, ref_id, ref_code, to_email, subject, filename, bytes, ok, error, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, kind, d.ref_id, String(d.code || '').slice(0, 80), to, subject, pdf.filename, pdf.content.length, ok ? 1 : 0, erro ? String(erro).slice(0, 300) : null, u.id, now());
    const det = { documento: TIPOS[kind].rotulo, codigo: d.code, para: to, arquivo: pdf.filename };
    try {
      // 204: documento de empresa que não é a principal sai com o NOME dela como remetente (o endereço SMTP é um só)
      await mail.sendMail(comEmpresa(cid, { companyId: cid, emissor: d.emissor || pdf.emissor || [], to, subject, text, attachments: [{ filename: pdf.filename, content: pdf.content, contentType: 'application/pdf' }] }));
    } catch (err) {
      grava(false, err.message);
      audit(cid, { type: 'user', id: u.id }, 'documento.email_falhou', `doc_${kind}`, d.ref_id, { ...det, erro: String(err.message).slice(0, 200) });
      throw fail(err.code || 'EMAIL_FALHOU', `O e-mail não foi enviado: ${err.message}`, err.status && err.status < 500 ? err.status : 502);
    }
    db.transaction(() => {
      grava(true, null);
      if (d.historico) d.historico(`✉️ ${d.rotulo || TIPOS[kind].rotulo} ${d.enviado || TIPOS[kind].enviado} por e-mail para ${to} (${pdf.filename})`);
      audit(cid, { type: 'user', id: u.id }, 'documento.email_enviado', `doc_${kind}`, d.ref_id, det);
    })();
    return { ok: true, to, arquivo: pdf.filename, envios: envios(cid, kind, d.ref_id) };
  } finally { emAndamento.delete(chave); }
}

// ---------------------------------------------------------------- rotas (/api/docs-email)
export function docsEmail203Router({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const status = (err) => err.status || (err.name === 'PermissionError' ? 403 : err.code === 'NAO_ENCONTRADO' ? 404 : 400);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req)); } catch (err) {
      if (status(err) >= 500 && status(err) !== 502) console.error('Frente 203 (e-mail de documento):', err);
      res.status(status(err)).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/situacao', auth, wrap(() => ({ ...situacaoDoEmail(), tipos: TIPOS })));
  r.get('/:kind/:id/envios', auth, wrap((req) => enviosDoDocumento(cid(req), actor(req), req.params.kind, req.params.id))); // 204
  r.get('/:kind/:id', auth, wrap((req) => emailPreview(cid(req), actor(req), req.params.kind, req.params.id, req.query || {})));
  r.post('/:kind/:id', auth, wrap((req) => sendDocEmail(cid(req), actor(req), req.params.kind, req.params.id, req.body || {})));
  return r;
}
