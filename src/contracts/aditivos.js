// ---------------------------------------------------------------------------
// ADITIVOS CONTRATUAIS (Missão M05)
//
//  Aditivo ≠ renovação. A renovação é um contrato novo (novo período, nova
//  reserva, mesmo número-base: 3218/1 → 3218/2). O aditivo é um documento
//  próprio que ALTERA o contrato vigente: troca de veículo, inclusão ou
//  exclusão de condutor, alteração de valor ou de prazo, ou outro assunto.
//
//  - Numeração por contrato: "3218/2 — Aditivo nº 1", "… nº 2"… (cancelado
//    mantém o número; nada é apagado).
//  - Só sai de contrato aceito ou assinado (não cancelado).
//  - Texto congelado (HTML + SHA-256), todo valor escapado.
//  - Aceite igual ao do contrato: link pessoal (hash no banco, 7 dias, 5
//    tentativas com CPF/CNPJ), ou registro do papel assinado (arquivo vai para
//    os documentos do cliente, criptografado).
//  - Só uma PESSOA com "contratos.emitir" emite, envia, registra ou cancela.
//    O Lion nunca.
// ---------------------------------------------------------------------------
import crypto from 'node:crypto';
import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { ValidationError, NotFoundError, fmtDoc, digits } from '../core/validate.js';
import { anonymizeHooks } from '../crm/customers.js';
import { brl } from '../lion/pricing.js';
import { escHtml as esc, fmtDate, fmtDateTime, maskDoc, evidenceHtml, PAGE_CSS, marcaSalDe, marcaHtmlDe } from './store.js';
import { marcaHtml } from '../core/marca.js'; // 163: logo oficial SAL (docs/MARCA-SAL.md)

export const AMENDMENT_TYPES = {
  troca_veiculo: 'Troca de veículo',
  inclusao_condutor: 'Inclusão de condutor',
  exclusao_condutor: 'Exclusão de condutor',
  alteracao_valor: 'Alteração de valor',
  alteracao_prazo: 'Alteração de prazo',
  outro: 'Outro assunto',
};
export const AMENDMENT_STATUS = { emitido: 'Emitido — aguardando aceite/assinatura', aceito: 'Aceito eletronicamente', assinado: 'Assinado (papel)', cancelado: 'Cancelado' };
const LINK_DAYS = 7;
const MAX_ACCEPT_TRIES = 5;

migration('045_contratos_aditivos', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS contract_amendments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    contract_id INTEGER NOT NULL REFERENCES contracts(id),
    seq INTEGER NOT NULL,                    -- nº do aditivo dentro do contrato (1, 2, 3…)
    number TEXT NOT NULL,                    -- "3218/2 — Aditivo nº 1"
    type TEXT NOT NULL,
    description TEXT NOT NULL,               -- texto da cláusula
    effective_date TEXT NOT NULL,            -- AAAA-MM-DD
    value_delta_cents INTEGER,               -- diferença de valor (pode ser negativa)
    status TEXT NOT NULL DEFAULT 'emitido',
    data_json TEXT NOT NULL,                 -- dados congelados (partes, documento para o aceite)
    html TEXT NOT NULL, sha256 TEXT NOT NULL,
    link_hash TEXT, link_expires_at INTEGER, link_tries INTEGER NOT NULL DEFAULT 0,
    accepted_at INTEGER, accepted_ip TEXT, accepted_ua TEXT, accepted_doc TEXT, accepted_evidence TEXT,
    signed_document_id INTEGER, signed_at INTEGER, signed_by INTEGER,
    cancel_reason TEXT, cancelled_by INTEGER, cancelled_at INTEGER,
    created_by INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (contract_id, seq)
  );
  CREATE INDEX IF NOT EXISTS idx_amend_company ON contract_amendments(company_id, contract_id);
  CREATE UNIQUE INDEX IF NOT EXISTS ux_amend_link ON contract_amendments(link_hash) WHERE link_hash IS NOT NULL;`);
});

const now = () => Math.floor(Date.now() / 1000);
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const txt = (v, max = 2000) => String(v ?? '').trim().slice(0, max);
const parseJson = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };

function humanOnly(actor) {
  if (actor?.type !== 'user') throw new PermissionError('Somente um funcionário pode emitir, enviar ou cancelar aditivos.');
  requirePerm(actor, 'contratos.emitir', 'Você não tem permissão para emitir aditivos.');
}
const actorName = (actor) => (actor.type === 'user' ? actor.user.name : actor.type === 'public' ? 'Cliente (link)' : actor.type);
/** Registra no histórico do CONTRATO (o aditivo faz parte dele) e na auditoria. */
function logEvent(a, actor, action, detail = null) {
  const aid = actor.type === 'user' ? String(actor.user.id) : null;
  db.prepare('INSERT INTO contract_events (contract_id, actor_type, actor_id, actor_name, action, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(a.contract_id, actor.type, aid, actorName(actor), `aditivo_${action}`, `${a.number}${detail ? ` — ${String(detail).slice(0, 400)}` : ''}`, now());
  audit(a.company_id, { type: actor.type, id: aid }, `contrato.aditivo_${action}`, 'contract_amendment', a.id, { number: a.number });
}

function contractRow(companyId, contractId) {
  const k = db.prepare('SELECT * FROM contracts WHERE id = ? AND company_id = ?').get(Number(contractId), companyId);
  if (!k) throw new NotFoundError('NAO_ENCONTRADO', 'Contrato não encontrado');
  return k;
}
function getRow(companyId, contractId, id) {
  const a = db.prepare('SELECT * FROM contract_amendments WHERE id = ? AND company_id = ? AND contract_id = ?').get(Number(id), companyId, Number(contractId));
  if (!a) throw new NotFoundError('NAO_ENCONTRADO', 'Aditivo não encontrado');
  return a;
}
const pub = (a) => {
  const { html, data_json, link_hash, accepted_evidence, ...rest } = a;
  return { ...rest, type_label: AMENDMENT_TYPES[a.type] || a.type, status_label: AMENDMENT_STATUS[a.status], intact: sha(html) === a.sha256,
    link_active: !!link_hash && a.link_expires_at > now() && a.status === 'emitido' };
};

/** Texto do aditivo (HTML seguro: todo valor escapado). */
function renderAmendment(data) {
  const { aditivo: ad, contrato: k, empresa: e = {}, cliente: c = {} } = data;
  const paras = String(ad.descricao).replace(/\r/g, '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
    .map((p) => `<p>${p.split('\n').map((l) => esc(l)).join('<br>')}</p>`).join('\n');
  const delta = ad.valor_cents == null ? '' : `<p><strong>Alteração de valor:</strong> ${ad.valor_cents >= 0 ? 'acréscimo' : 'redução'} de ${esc(brl(Math.abs(ad.valor_cents)))}${k.total_cents != null ? ` em relação ao valor do contrato (${esc(brl(k.total_cents))})` : ''}.</p>`;
  const docKind = digits(c.doc).length === 14 ? 'CNPJ' : 'CPF';
  return [
    `<h1>TERMO ADITIVO Nº ${esc(ad.seq)} AO CONTRATO DE LOCAÇÃO DE VEÍCULO Nº ${esc(k.numero)}</h1>`,
    `<p><strong>LOCADORA:</strong> ${esc(e.razao || '')}, CNPJ ${esc(fmtDoc(e.cnpj || ''))}${e.endereco ? `, com sede em ${esc(e.endereco)}` : ''}.</p>`,
    `<p><strong>LOCATÁRIO(A):</strong> ${esc(c.name || '')}, ${docKind} ${esc(fmtDoc(c.doc || ''))}.</p>`,
    `<p>As partes acima, que celebraram o contrato de locação nº ${esc(k.numero)}${k.emitido_em ? `, emitido em ${esc(fmtDate(k.emitido_em))}` : ''}, ajustam este termo aditivo, que passa a fazer parte do contrato.</p>`,
    `<h2>1. Objeto do aditivo — ${esc(AMENDMENT_TYPES[ad.tipo] || ad.tipo)}</h2>`,
    paras,
    delta,
    `<h2>2. Vigência</h2><p>Este aditivo vale a partir de ${esc(ad.vigencia.split('-').reverse().join('/'))}.</p>`,
    '<h2>3. Demais cláusulas</h2><p>Permanecem inalteradas todas as demais cláusulas e condições do contrato, que as partes ratificam.</p>',
    `<p>O aceite deste aditivo pelo link enviado pela LOCADORA, com confirmação do CPF/CNPJ, tem o mesmo valor da assinatura em papel (assinatura eletrônica — Lei 14.063/2020).${e.foro ? ` Foro: ${esc(e.foro)}.` : ''}</p>`,
    `<p>Emitido em ${esc(fmtDate(ad.emitido_em))}.</p>`,
  ].filter(Boolean).join('\n');
}

const validDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s;

/** Emite um aditivo (pessoa com contratos.emitir), só para contrato aceito ou assinado. */
export function issueAmendment(companyId, actor, contractId, b = {}) {
  humanOnly(actor);
  const k = contractRow(companyId, contractId);
  if (!['aceito', 'assinado'].includes(k.status)) throw new ValidationError('CONTRATO_NAO_VIGENTE', k.status === 'cancelado' ? 'Contrato cancelado: não aceita aditivo' : 'O aditivo só pode ser feito depois que o contrato for aceito ou assinado');
  const type = String(b.type || '');
  if (!Object.hasOwn(AMENDMENT_TYPES, type)) throw new ValidationError('TIPO_INVALIDO', 'Escolha o tipo do aditivo');
  const description = txt(b.description, 20000);
  if (description.length < 10) throw new ValidationError('TEXTO_OBRIGATORIO', 'Escreva o texto do aditivo (o que muda no contrato)');
  const eff = String(b.effective_date || '').trim();
  if (!validDate(eff)) throw new ValidationError('DATA_INVALIDA', 'Informe a data em que o aditivo passa a valer');
  let delta = null;
  if (b.value_delta_cents !== undefined && b.value_delta_cents !== null && b.value_delta_cents !== '') {
    delta = Number(b.value_delta_cents);
    if (!Number.isInteger(delta) || Math.abs(delta) > 1000000000) throw new ValidationError('VALOR_INVALIDO', 'Diferença de valor inválida');
    if (delta === 0) delta = null;
  }
  if (type === 'alteracao_valor' && delta == null) throw new ValidationError('VALOR_OBRIGATORIO', 'Informe a diferença de valor (positiva para acréscimo, negativa para redução)');
  const kd = parseJson(k.data_json);
  const t = now();
  const id = db.transaction(() => {
    const seq = (db.prepare('SELECT MAX(seq) AS m FROM contract_amendments WHERE contract_id = ?').get(k.id).m || 0) + 1;
    const number = `${k.number} — Aditivo nº ${seq}`;
    const data = {
      aditivo: { seq, numero: number, tipo: type, descricao: description, vigencia: eff, valor_cents: delta, emitido_em: t },
      contrato: { id: k.id, numero: k.number, emitido_em: k.created_at, total_cents: k.total_cents },
      empresa: kd.empresa || {},
      cliente: { name: kd.cliente?.name || '', doc: kd.cliente?.doc || '', type: kd.cliente?.type || '' },
    };
    const html = renderAmendment(data);
    const aid = Number(db.prepare(`INSERT INTO contract_amendments (company_id, contract_id, seq, number, type, description, effective_date, value_delta_cents, status, data_json, html, sha256, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'emitido', ?, ?, ?, ?, ?, ?)`).run(companyId, k.id, seq, number, type, description, eff, delta, JSON.stringify(data), html, sha(html), actor.user.id, t, t).lastInsertRowid);
    logEvent(getRow(companyId, k.id, aid), actor, 'emitido', AMENDMENT_TYPES[type]);
    return aid;
  })();
  return amendmentDetail(companyId, k.id, id);
}

export function listAmendments(companyId, contractId) {
  const k = contractRow(companyId, contractId);
  return db.prepare('SELECT * FROM contract_amendments WHERE company_id = ? AND contract_id = ? ORDER BY seq').all(companyId, k.id).map(pub);
}
export function amendmentDetail(companyId, contractId, id) {
  const a = getRow(companyId, contractId, id);
  const users = (uid) => (uid ? db.prepare('SELECT name FROM users WHERE id = ?').get(uid)?.name : null);
  return { ...pub(a), created_by_name: users(a.created_by), signed_by_name: users(a.signed_by), cancelled_by_name: users(a.cancelled_by) };
}
export const amendmentRowForPage = (companyId, contractId, id) => getRow(companyId, contractId, id);

/** Link de aceite (o token só existe na resposta; o banco guarda o hash). */
export function createAmendmentLink(companyId, actor, contractId, id) {
  humanOnly(actor);
  const a = getRow(companyId, contractId, id);
  if (a.status !== 'emitido') throw new ValidationError('STATUS_INVALIDO', `Aditivo ${AMENDMENT_STATUS[a.status].toLowerCase()}: não precisa de link de aceite`);
  const k = contractRow(companyId, a.contract_id);
  if (k.status === 'cancelado') throw new ValidationError('CONTRATO_NAO_VIGENTE', 'O contrato foi cancelado');
  const token = crypto.randomBytes(32).toString('base64url');
  const exp = now() + LINK_DAYS * 86400;
  db.prepare('UPDATE contract_amendments SET link_hash = ?, link_expires_at = ?, link_tries = 0, updated_at = ? WHERE id = ?').run(sha(token), exp, now(), a.id);
  logEvent(a, actor, 'link_gerado', `Válido por ${LINK_DAYS} dias`);
  return { token, expires_at: exp };
}
export function amendmentLinkMessage(a, url) {
  return `Olá! Segue o *${a.number}* (termo aditivo ao seu contrato de locação) para leitura e aceite:\n\n${url}\n\nPara aceitar, confirme o seu CPF/CNPJ na página. O link vale por ${LINK_DAYS} dias.`;
}

function byToken(token) {
  if (!/^[A-Za-z0-9_-]{30,60}$/.test(String(token || ''))) return null;
  return db.prepare('SELECT * FROM contract_amendments WHERE link_hash = ?').get(sha(token)) || null;
}
/** Situação do link público do aditivo. */
export function publicAmendmentView(token) {
  const a = byToken(token);
  if (!a) return { state: 'invalido' };
  const d = parseJson(a.data_json);
  const marca = { marca_sal: marcaSalDe(a), marca_html: marcaHtmlDe(a) }; // 179 (P-176a): a marca do documento em todos os estados
  const base = { number: a.number, html: a.html, sha256: a.sha256, company: d.empresa?.razao || '', ...marca };
  if (a.link_expires_at < now()) return { state: 'expirado', number: a.number, ...marca };
  if (a.status === 'aceito') return { ...base, state: 'aceito', accepted_at: a.accepted_at };
  if (a.status !== 'emitido') return { state: 'indisponivel', number: a.number, ...marca };
  const k = db.prepare('SELECT status FROM contracts WHERE id = ?').get(a.contract_id);
  if (!k || k.status === 'cancelado') return { state: 'indisponivel', number: a.number, ...marca };
  if (a.link_tries >= MAX_ACCEPT_TRIES) return { state: 'bloqueado', number: a.number, ...marca };
  return { ...base, state: 'pendente', doc_kind: digits(d.cliente?.doc).length === 14 ? 'CNPJ' : 'CPF', expires_at: a.link_expires_at };
}

/** Aceite do aditivo pelo cliente (link público): confere o CPF/CNPJ, registra a prova. */
export function acceptAmendmentByToken(token, { doc, agree, ip, ua }) {
  const a = byToken(token);
  const view = publicAmendmentView(token);
  if (!a || view.state !== 'pendente') throw new ValidationError('LINK_INDISPONIVEL', view.state === 'aceito' ? 'Este aditivo já foi aceito' : 'Este link não está mais disponível. Fale com a locadora.');
  if (agree !== true) throw new ValidationError('ACEITE_OBRIGATORIO', 'Marque que leu e aceita o aditivo');
  const expected = digits(parseJson(a.data_json).cliente?.doc);
  if (!expected || digits(doc) !== expected) {
    db.prepare('UPDATE contract_amendments SET link_tries = link_tries + 1 WHERE id = ?').run(a.id);
    const left = MAX_ACCEPT_TRIES - (a.link_tries + 1);
    logEvent(a, { type: 'public' }, 'aceite_documento_errado', `Tentativa com documento diferente (restam ${Math.max(0, left)})`);
    throw new ValidationError('DOC_NAO_CONFERE', left > 0 ? `O documento não confere com o contrato. Restam ${left} tentativa(s).` : 'Link bloqueado por tentativas erradas. Fale com a locadora.');
  }
  const t = now();
  const cleanIp = txt(ip, 64); const cleanUa = txt(ua, 300);
  const evidence = sha(JSON.stringify({ amendment: a.number, sha256: a.sha256, at: t, ip: cleanIp, ua: cleanUa, doc: maskDoc(expected) }));
  db.prepare(`UPDATE contract_amendments SET status = 'aceito', accepted_at = ?, accepted_ip = ?, accepted_ua = ?, accepted_doc = ?, accepted_evidence = ?, updated_at = ? WHERE id = ? AND status = 'emitido'`)
    .run(t, cleanIp, cleanUa, maskDoc(expected), evidence, t, a.id);
  logEvent(a, { type: 'public' }, 'aceito', `IP ${cleanIp}`);
  const k = db.prepare('SELECT reservation_id FROM contracts WHERE id = ?').get(a.contract_id);
  return { ok: true, number: a.number, accepted_at: t, chat_id: db.prepare('SELECT chat_id FROM reservation_requests WHERE id = ?').get(k?.reservation_id)?.chat_id || null, company_id: a.company_id };
}

/** Papel assinado: o arquivo já foi salvo nos documentos do cliente. */
export function markAmendmentSigned(companyId, actor, contractId, id, documentId) {
  humanOnly(actor);
  const a = getRow(companyId, contractId, id);
  if (a.status !== 'emitido') throw new ValidationError('STATUS_INVALIDO', `Aditivo ${AMENDMENT_STATUS[a.status].toLowerCase()}`);
  const k = contractRow(companyId, a.contract_id);
  const d = db.prepare('SELECT id FROM customer_documents WHERE id = ? AND company_id = ? AND customer_id = ?').get(Number(documentId), companyId, k.customer_id);
  if (!d) throw new ValidationError('ARQUIVO_OBRIGATORIO', 'Anexe a foto ou o PDF do aditivo assinado');
  db.prepare("UPDATE contract_amendments SET status = 'assinado', signed_document_id = ?, signed_at = ?, signed_by = ?, link_hash = NULL, updated_at = ? WHERE id = ?").run(d.id, now(), actor.user.id, now(), a.id);
  logEvent(a, actor, 'assinado_papel', `Documento #${d.id}`);
  return amendmentDetail(companyId, a.contract_id, a.id);
}
/** Confere, antes de salvar o arquivo, se o aditivo pode receber o papel assinado. */
export function assertCanSign(companyId, actor, contractId, id) {
  humanOnly(actor);
  const a = getRow(companyId, contractId, id);
  if (a.status !== 'emitido') throw new ValidationError('STATUS_INVALIDO', `Aditivo ${AMENDMENT_STATUS[a.status].toLowerCase()}`);
  return { amendment: a, contract: contractRow(companyId, a.contract_id) };
}

/** Cancela com motivo. O registro (número, texto e prova) fica guardado. */
export function cancelAmendment(companyId, actor, contractId, id, reason) {
  humanOnly(actor);
  const a = getRow(companyId, contractId, id);
  if (a.status === 'cancelado') throw new ValidationError('STATUS_INVALIDO', 'Aditivo já cancelado');
  const why = txt(reason, 500);
  if (why.length < 5) throw new ValidationError('MOTIVO_OBRIGATORIO', 'Escreva o motivo do cancelamento');
  db.prepare("UPDATE contract_amendments SET status = 'cancelado', cancel_reason = ?, cancelled_by = ?, cancelled_at = ?, link_hash = NULL, updated_at = ? WHERE id = ?").run(why, actor.user.id, now(), now(), a.id);
  logEvent(a, actor, 'cancelado', why);
  return amendmentDetail(companyId, a.contract_id, a.id);
}

/** Página do aditivo (impressão e link do cliente). */
export function amendmentPage(a, { title, banner = '', extra = '', signatures = true } = {}) {
  const intact = sha(a.html) === a.sha256;
  const marca = marcaHtmlDe(a); // 176
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title || a.number)}</title><style>${PAGE_CSS}</style></head><body>
${banner}
<main class="ct-page">${marca}${a.html}
${signatures && !a.accepted_at ? '<div class="ct-sign"><div>LOCADORA</div><div>LOCATÁRIO(A)</div></div>' : ''}
${evidenceHtml(a)}
<p class="ct-foot">${esc(a.number)} · Código de verificação do texto (SHA-256): ${esc(a.sha256)}${intact ? '' : ' · <span class="ct-warn">ATENÇÃO: o texto não confere com o código</span>'}</p>
${extra}</main></body></html>`;
}
export { fmtDateTime };

// LGPD: aditivos não aceitos/assinados têm o texto apagado na anonimização (mesma regra dos contratos).
anonymizeHooks.push((companyId, customerId) => {
  const rows = db.prepare(`SELECT a.id FROM contract_amendments a JOIN contracts k ON k.id = a.contract_id
    WHERE a.company_id = ? AND k.customer_id = ? AND a.status IN ('emitido','cancelado')`).all(companyId, customerId);
  for (const r of rows) {
    db.prepare("UPDATE contract_amendments SET status = 'cancelado', html = '', sha256 = ?, data_json = '{}', description = '', link_hash = NULL, cancel_reason = COALESCE(cancel_reason, 'Anonimização (LGPD)'), updated_at = ? WHERE id = ?")
      .run(sha(''), now(), r.id);
  }
});
