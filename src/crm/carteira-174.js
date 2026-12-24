// ---------------------------------------------------------------------------
// Frente 174 — CRM: carteira de vendedores e anexos do condutor.
//
//  CARTEIRA: os clientes de cada responsável (customers.owner_id, o mesmo campo "Responsável" do cadastro), com
//   totais por vendedor e a lista "sem responsável". TRANSFERIR CARTEIRA: passa todos (ou os escolhidos) clientes de um
//   responsável para outro, com motivo; cada cliente transferido fica registrado (crm_owner_transfers) e na auditoria.
//   Opcional: levar junto as oportunidades em aberto do funil. Só pessoa com crm.carteira (HUMAN_ONLY); ver com crm.ver.
//  ANEXOS DO CONDUTOR (CNH, RG/CPF, comprovante, outro): arquivos CIFRADOS com a mesma chave e o mesmo formato dos
//   documentos do CRM (src/crm/documents.js, AES-256-GCM, pasta data/docs, que entra no backup), para o condutor do
//   cliente (customer_drivers) e o condutor avulso (crm_condutores, 169). Enviar: crm.editar; ver/baixar: docs.ver
//   (cada visualização vai para a auditoria); retirar: crm.editar com motivo (o registro fica; o arquivo é apagado
//   só pelo administrador, como nos documentos do cliente). Anonimizar o cliente (LGPD) apaga os arquivos dos condutores dele.
// Documentação: docs/CRM.md › "Carteira de vendedores e anexos do condutor (174)".
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { comTeto, tetoDe } from '../core/lista-teto.js'; // 221 (P-219a)
import multer from 'multer';
import { db, DATA_DIR } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit, companyOf } from '../core/tenancy.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { carteiraDe, sqlCarteira, sqlCarteiraPorId, veCliente } from './carteira-197.js'; // 197: restrito à própria carteira não vê cliente de outra
import { isoDate } from '../core/validate.js';
import { docsKey, encrypt, decrypt, sniffMime, MAX_BYTES } from './documents.js';
import { anonymizeHooks, CUSTOMER_REFS } from './customers.js';
import './pessoas-locavia.js'; // 169: crm_condutores antes da 174

export const DRIVER_DOC_TYPES = { cnh: 'CNH', cpf_rg: 'RG / CPF', comprovante_endereco: 'Comprovante de endereço', outro: 'Outro' };
const OWNER_KINDS = { driver: 'customer_drivers', condutor: 'crm_condutores' };
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

migration('174_c_crm_carteira_anexos', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS crm_owner_transfers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    batch TEXT NOT NULL,                     -- uma transferência = um lote (vários clientes)
    customer_id INTEGER NOT NULL,
    from_owner_id INTEGER, to_owner_id INTEGER,
    opportunities_moved INTEGER NOT NULL DEFAULT 0,
    reason TEXT NOT NULL,
    user_id INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_crm_owner_transfers ON crm_owner_transfers(company_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_crm_owner_transfers_c ON crm_owner_transfers(company_id, customer_id);
  CREATE TABLE IF NOT EXISTS crm_driver_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    owner_kind TEXT NOT NULL,                -- driver (customer_drivers) | condutor (crm_condutores)
    owner_id INTEGER NOT NULL,
    customer_id INTEGER,                     -- cliente do condutor (driver) — para LGPD e união de cadastros
    type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ativo',    -- ativo | retirado
    file TEXT, mime TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, key_id TEXT NOT NULL,
    original_name TEXT, expires_at TEXT, notes TEXT,
    uploaded_by INTEGER, created_at INTEGER NOT NULL,
    removed_by INTEGER, removed_at INTEGER, remove_reason TEXT, file_deleted_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_crm_driver_docs ON crm_driver_documents(company_id, owner_kind, owner_id);`);
});

// Unir cadastros (mergeCustomers) leva junto os anexos dos condutores e o histórico da carteira.
CUSTOMER_REFS.push(['crm_driver_documents', 'customer_id'], ['crm_owner_transfers', 'customer_id']);

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const DOCS_DIR = path.join(DATA_DIR, 'docs');
const human = (actor) => { if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários.'); return actor.user; };

// ------------------------------------------------------------------ carteira
function companyUsers(cid) {
  const extra = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_companies'").get()
    ? 'OR id IN (SELECT user_id FROM user_companies WHERE company_id = @cid AND revoked_at IS NULL)' : '';
  return db.prepare(`SELECT id, name, active FROM users WHERE company_id = @cid ${extra} ORDER BY active DESC, name`).all({ cid });
}

/** Totais por responsável + a lista dos clientes de um responsável (owner = id, 'sem' ou vazio = só os totais). */
export function portfolio(cid, actor, q = {}) {
  human(actor);
  requirePerm(actor, 'crm.ver');
  const users = companyUsers(cid);
  const uid197 = carteiraDe(cid, actor); // 197: quem é restrito vê só a própria linha e a dos clientes sem responsável
  const byOwner = db.prepare(`SELECT owner_id, COUNT(*) AS clientes, SUM(CASE WHEN stage = 'cliente' THEN 1 ELSE 0 END) AS ativos,
      MAX(updated_at) AS ultimo FROM customers WHERE company_id = ? AND anonymized_at IS NULL${sqlCarteira(uid197)} GROUP BY owner_id`).all(cid);
  const opps = db.prepare("SELECT owner_id, COUNT(*) AS n, COALESCE(SUM(value_cents), 0) AS v FROM opportunities WHERE company_id = ? AND stage NOT IN ('ganho','perdido')" + sqlCarteiraPorId(uid197) + ' GROUP BY owner_id').all(cid);
  const name = new Map(users.map((u) => [u.id, u]));
  const oppOf = new Map(opps.map((o) => [o.owner_id ?? 0, o]));
  const resumo = byOwner.map((r) => ({
    owner_id: r.owner_id ?? null, owner_name: r.owner_id ? (name.get(r.owner_id)?.name || `Usuário #${r.owner_id} (fora da empresa)`) : 'Sem responsável',
    owner_active: r.owner_id ? !!name.get(r.owner_id)?.active : null, clientes: r.clientes, ativos: r.ativos || 0, ultimo: r.ultimo,
    oportunidades: oppOf.get(r.owner_id ?? 0)?.n || 0, oportunidades_cents: oppOf.get(r.owner_id ?? 0)?.v || 0,
  })).sort((a, b) => (a.owner_id == null) - (b.owner_id == null) || b.clientes - a.clientes);
  let clientes = null; let clientesTeto = null; // 221 (P-219a): a lista de clientes do responsável diz quando passou do teto
  if (q.owner !== undefined && q.owner !== '') {
    const sem = q.owner === 'sem' || q.owner === '0';
    const ownerId = sem ? null : Number(q.owner);
    if (!sem && !(Number.isInteger(ownerId) && ownerId > 0)) throw fail('RESPONSAVEL', 'Responsável inválido');
    const term = txt(q.q, 80);
    clientes = comTeto(`SELECT id, name, trade_name, doc, phone, email, city, stage, owner_id, updated_at FROM customers
      WHERE company_id = ? AND anonymized_at IS NULL AND ${sem ? 'owner_id IS NULL' : 'owner_id = ?'} ${term ? 'AND (name LIKE ? OR doc LIKE ? OR phone LIKE ?)' : ''}${sqlCarteira(uid197)}
      ORDER BY name`, [cid, ...(sem ? [] : [ownerId]), ...(term ? [`%${term}%`, `%${term.replace(/\D/g, '') || term}%`, `%${term}%`] : [])], 2000);
    clientesTeto = tetoDe(clientes);
  }
  return { resumo, clientes, ...(clientesTeto ? { clientes_teto: clientesTeto } : {}), usuarios: users.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name })), total: resumo.reduce((s, r) => s + r.clientes, 0) };
}

/**
 * Transfere a carteira. b: { from_owner_id (id ou 'sem'), to_owner_id, customer_ids? (vazio = todos do responsável),
 * motivo, levar_oportunidades? }. Cada cliente transferido fica em crm_owner_transfers.
 */
export function transferPortfolio(cid, actor, b = {}) {
  const u = human(actor);
  requirePerm(actor, 'crm.carteira', 'Sem permissão: transferir a carteira de clientes entre vendedores');
  const sem = b.from_owner_id === 'sem' || b.from_owner_id === null || b.from_owner_id === 0 || b.from_owner_id === '0';
  const from = sem ? null : Number(b.from_owner_id);
  if (!sem && !(Number.isInteger(from) && from > 0)) throw fail('ORIGEM', 'Escolha de quem é a carteira');
  const to = Number(b.to_owner_id);
  if (!(Number.isInteger(to) && to > 0)) throw fail('DESTINO', 'Escolha para quem vai a carteira');
  if (to === from) throw fail('MESMO', 'Origem e destino são a mesma pessoa');
  const target = companyUsers(cid).find((x) => x.id === to);
  if (!target) throw fail('DESTINO', 'Usuário de destino não encontrado nesta empresa', 404);
  if (!target.active) throw fail('DESTINO_INATIVO', 'O usuário de destino está inativo');
  const why = txt(b.motivo ?? b.reason, 500);
  if (why.length < 5) throw fail('MOTIVO', 'Escreva o motivo da transferência (pelo menos 5 letras)');
  const ids = Array.isArray(b.customer_ids) ? [...new Set(b.customer_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
  if (Array.isArray(b.customer_ids) && b.customer_ids.length && !ids.length) throw fail('CLIENTES', 'Lista de clientes inválida');
  const ownerSql = sem ? 'owner_id IS NULL' : 'owner_id = ?';
  const list = ids.length
    ? db.prepare(`SELECT id, owner_id FROM customers WHERE company_id = ? AND anonymized_at IS NULL AND ${ownerSql} AND id IN (SELECT value FROM json_each(?))`).all(cid, ...(sem ? [] : [from]), JSON.stringify(ids))
    : db.prepare(`SELECT id, owner_id FROM customers WHERE company_id = ? AND anonymized_at IS NULL AND ${ownerSql}`).all(cid, ...(sem ? [] : [from]));
  if (ids.length && list.length !== ids.length) throw fail('CLIENTES', 'Algum cliente escolhido não é desta carteira (ou não existe nesta empresa)', 409);
  if (!list.length) throw fail('VAZIA', 'Não há clientes nessa carteira para transferir');
  const opps = b.levar_oportunidades === true || b.levar_oportunidades === '1' || b.levar_oportunidades === 1;
  const batch = crypto.randomBytes(6).toString('hex');
  const res = db.transaction(() => {
    const t = now();
    let moved = 0;
    for (const c of list) {
      db.prepare('UPDATE customers SET owner_id = ?, updated_at = ? WHERE id = ? AND company_id = ?').run(to, t, c.id, cid);
      let n = 0;
      if (opps) n = db.prepare(`UPDATE opportunities SET owner_id = ?, updated_at = ? WHERE company_id = ? AND customer_id = ? AND stage NOT IN ('ganho','perdido') AND ${sem ? 'owner_id IS NULL' : 'owner_id = ?'}`).run(to, t, cid, c.id, ...(sem ? [] : [from])).changes;
      moved += n;
      db.prepare('INSERT INTO crm_owner_transfers (company_id, batch, customer_id, from_owner_id, to_owner_id, opportunities_moved, reason, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(cid, batch, c.id, c.owner_id ?? null, to, n, why, u.id, t);
    }
    audit(cid, { type: 'user', id: u.id }, 'crm.carteira_transferida', 'customer', null, { lote: batch, de: from, para: to, clientes: list.length, oportunidades: moved, motivo: why, escolhidos: ids.length ? 'sim' : 'todos' });
    return { lote: batch, clientes: list.length, oportunidades: moved };
  })();
  return { ...res, para: { id: target.id, name: target.name } };
}

export function transferHistory(cid, actor, q = {}) {
  human(actor);
  requirePerm(actor, 'crm.ver');
  const cust = Number(q.customer_id) || null;
  return db.prepare(`SELECT t.batch, MIN(t.created_at) AS at, COUNT(*) AS clientes, SUM(t.opportunities_moved) AS oportunidades, t.from_owner_id, t.to_owner_id, t.reason,
      uf.name AS from_name, ut.name AS to_name, u.name AS user_name
    FROM crm_owner_transfers t LEFT JOIN users uf ON uf.id = t.from_owner_id LEFT JOIN users ut ON ut.id = t.to_owner_id LEFT JOIN users u ON u.id = t.user_id
    WHERE t.company_id = ? ${cust ? 'AND t.customer_id = ?' : ''}${sqlCarteiraPorId(carteiraDe(cid, actor), 't.customer_id')} GROUP BY t.batch, t.from_owner_id, t.to_owner_id ORDER BY at DESC LIMIT 200`).all(cid, ...(cust ? [cust] : []));
}

// ------------------------------------------------------------------ anexos do condutor
function ownerRow(cid, kind, id, actor = null) {
  const table = OWNER_KINDS[kind];
  if (!table) throw fail('TIPO', 'Condutor inválido');
  const r = db.prepare(`SELECT id, name, customer_id FROM ${table} WHERE id = ? AND company_id = ?`).get(Number(id), cid);
  if (!r || !veCliente(cid, actor, r.customer_id)) throw fail('NAO_ENCONTRADO', 'Condutor não encontrado', 404); // 197: condutor de cliente de outra carteira
  return r;
}
const pub = (d) => { const { file, sha256, key_id, ...p } = d; return { ...p, has_file: !!file, type_label: DRIVER_DOC_TYPES[d.type] || d.type }; };

export function listDriverDocs(cid, actor, kind, id) {
  human(actor);
  requirePerm(actor, 'docs.ver');
  const o = ownerRow(cid, kind, id, actor);
  const rows = db.prepare(`SELECT d.*, u.name AS uploader_name, r.name AS remover_name FROM crm_driver_documents d LEFT JOIN users u ON u.id = d.uploaded_by LEFT JOIN users r ON r.id = d.removed_by
    WHERE d.company_id = ? AND d.owner_kind = ? AND d.owner_id = ? ORDER BY d.status, d.created_at DESC`).all(cid, kind, o.id);
  return { condutor: { kind, id: o.id, name: o.name }, tipos: DRIVER_DOC_TYPES, list: rows.map(pub) };
}

export function saveDriverDoc(cid, actor, kind, id, { type, buffer, originalName, expires_at, notes } = {}) {
  const u = human(actor);
  requirePerm(actor, 'crm.editar');
  const o = ownerRow(cid, kind, id, actor);
  if (!DRIVER_DOC_TYPES[type]) throw fail('TIPO_INVALIDO', 'Escolha o tipo do documento');
  if (!buffer?.length) throw fail('ARQUIVO_VAZIO', 'Envie o arquivo');
  if (buffer.length > MAX_BYTES) throw fail('ARQUIVO_GRANDE', 'Arquivo maior que 15 MB');
  const mime = sniffMime(buffer);
  if (!EXT[mime]) throw fail('FORMATO_INVALIDO', 'Envie foto (JPG, PNG, WEBP) ou PDF');
  const exp = expires_at ? isoDate(expires_at) : null;
  if (expires_at && !exp) throw fail('DATA_INVALIDA', 'Validade inválida (AAAA-MM-DD)');
  const sha = crypto.createHash('sha256').update(buffer).digest('hex');
  if (db.prepare("SELECT 1 FROM crm_driver_documents WHERE company_id = ? AND owner_kind = ? AND owner_id = ? AND sha256 = ? AND status = 'ativo' AND file IS NOT NULL").get(cid, kind, o.id, sha)) {
    throw fail('DOC_REPETIDO', 'Este mesmo arquivo já está anexado a este condutor');
  }
  fs.mkdirSync(DOCS_DIR, { recursive: true, mode: 0o700 });
  const file = `${crypto.randomBytes(16).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DOCS_DIR, file), encrypt(buffer, file), { mode: 0o600 });
  const did = Number(db.prepare(`INSERT INTO crm_driver_documents (company_id, owner_kind, owner_id, customer_id, type, status, file, mime, size, sha256, key_id, original_name, expires_at, notes, uploaded_by, created_at)
    VALUES (?, ?, ?, ?, ?, 'ativo', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, kind, o.id, o.customer_id || null, type, file, mime, buffer.length, sha, docsKey().id,
    txt(originalName, 120) || null, exp, txt(notes, 300) || null, u.id, now()).lastInsertRowid);
  audit(cid, { type: 'user', id: u.id }, 'crm.condutor_anexo', 'crm_driver_document', did, { condutor: `${kind}:${o.id}`, tipo: type });
  return pub(db.prepare('SELECT * FROM crm_driver_documents WHERE id = ?').get(did));
}

function docRow(cid, docId, actor = null) {
  const d = db.prepare('SELECT * FROM crm_driver_documents WHERE id = ? AND company_id = ?').get(Number(docId), cid);
  if (!d || !veCliente(cid, actor, d.customer_id)) throw fail('NAO_ENCONTRADO', 'Anexo não encontrado', 404); // 197
  return d;
}
export function readDriverDoc(cid, actor, docId) {
  const u = human(actor);
  requirePerm(actor, 'docs.ver');
  const d = docRow(cid, docId, actor);
  if (!d.file) throw fail('ARQUIVO_APAGADO', 'O arquivo deste anexo já foi apagado (LGPD ou administrador)');
  if (d.key_id !== docsKey().id) throw fail('CHAVE_DIFERENTE', 'O anexo foi guardado com outra chave de criptografia', 500);
  const buffer = decrypt(fs.readFileSync(path.join(DOCS_DIR, d.file)), d.file);
  audit(cid, { type: 'user', id: u.id }, 'crm.condutor_anexo_visualizado', 'crm_driver_document', d.id, { condutor: `${d.owner_kind}:${d.owner_id}` });
  return { buffer, mime: d.mime, name: `${DRIVER_DOC_TYPES[d.type] || 'documento'}-condutor-${d.id}.${EXT[d.mime] || 'bin'}` };
}
/** Retira o anexo da lista (fica o registro e o arquivo; apagar o arquivo é só do administrador). */
export function removeDriverDoc(cid, actor, docId, b = {}) {
  const u = human(actor);
  requirePerm(actor, 'crm.editar');
  const d = docRow(cid, docId, actor);
  const why = txt(b.motivo ?? b.reason, 300);
  if (why.length < 3) throw fail('MOTIVO', 'Escreva o motivo');
  const apagar = b.apagar_arquivo === true || b.apagar_arquivo === '1';
  if (apagar && u.role !== 'admin' && !u.is_superadmin) throw new PermissionError('Só o administrador apaga o arquivo do anexo.');
  if (d.status === 'retirado' && !apagar) throw fail('JA_RETIRADO', 'Este anexo já foi retirado');
  db.transaction(() => {
    const t = now();
    if (d.status !== 'retirado') db.prepare("UPDATE crm_driver_documents SET status = 'retirado', removed_by = ?, removed_at = ?, remove_reason = ? WHERE id = ?").run(u.id, t, why, d.id);
    if (apagar) purge(d);
    audit(cid, { type: 'user', id: u.id }, apagar ? 'crm.condutor_anexo_apagado' : 'crm.condutor_anexo_retirado', 'crm_driver_document', d.id, { motivo: why });
  })();
  return pub(docRow(cid, d.id));
}
function purge(d) {
  if (d.file) { try { fs.unlinkSync(path.join(DOCS_DIR, d.file)); } catch { /* já não existe */ } }
  db.prepare('UPDATE crm_driver_documents SET file = NULL, original_name = NULL, file_deleted_at = ? WHERE id = ?').run(now(), d.id);
}
// LGPD: anonimizar o cliente apaga os arquivos dos condutores dele (condutor do cliente e condutor avulso que virou cliente)
anonymizeHooks.push((companyId, customerId) => {
  for (const d of db.prepare(`SELECT * FROM crm_driver_documents WHERE company_id = ? AND file IS NOT NULL AND (customer_id = ?
      OR (owner_kind = 'condutor' AND owner_id IN (SELECT id FROM crm_condutores WHERE company_id = ? AND customer_id = ?)))`).all(companyId, customerId, companyId, customerId)) purge(d);
});

// ------------------------------------------------------------------ rotas (/api/crm-174)
export function crm174Router({ auth }) {
  const r = express.Router();
  const multerUp = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES + 1024 } });
  // 180: erro do envio (arquivo grande demais) responde 400 em português, não 500
  const upload = { single: (field) => (req, res, next) => multerUp.single(field)(req, res, (err) => (err ? res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `Arquivo maior que ${Math.round(MAX_BYTES / 1024 / 1024)} MB` : 'Falha no envio do arquivo', code: 'UPLOAD' }) : next())) };
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || (err.name === 'PermissionError' ? 403 : 400);
      if (status >= 500) console.error('CRM 174:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/carteira', auth, wrap((req) => portfolio(cid(req), actor(req), req.query || {})));
  r.post('/carteira/transferir', auth, wrap((req) => transferPortfolio(cid(req), actor(req), req.body || {})));
  r.get('/carteira/historico', auth, wrap((req) => ({ list: transferHistory(cid(req), actor(req), req.query || {}) })));
  r.get('/condutores/:kind/:id/anexos', auth, wrap((req) => listDriverDocs(cid(req), actor(req), req.params.kind, req.params.id)));
  r.post('/condutores/:kind/:id/anexos', auth, upload.single('file'), wrap((req) => saveDriverDoc(cid(req), actor(req), req.params.kind, req.params.id, {
    type: req.body?.type, buffer: req.file?.buffer, originalName: req.file?.originalname, expires_at: req.body?.expires_at, notes: req.body?.notes,
  })));
  r.post('/anexos/:docId/retirar', auth, wrap((req) => removeDriverDoc(cid(req), actor(req), req.params.docId, req.body || {})));
  r.get('/anexos/:docId/arquivo', auth, (req, res) => {
    try {
      const f = readDriverDoc(cid(req), actor(req), req.params.docId);
      res.setHeader('Content-Disposition', `inline; filename="${f.name}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.type(f.mime).send(f.buffer);
    } catch (err) { res.status(err.status || (err.name === 'PermissionError' ? 403 : 400)).json({ error: err.message, code: err.code || null }); }
  });
  return r;
}
