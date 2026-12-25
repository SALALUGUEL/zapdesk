import express from 'express';
import { botaoImprimir } from './core/csp.js'; // 147: botão Imprimir sem handler inline (CSP rígida)
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from './db.js';
import { preparada as pq } from './core/preparada.js'; // 225: consulta preparada uma vez
import { semAcento } from './core/sem-acento.js'; // 219 (P-215c): procura sem acento (função crm_norm)
import { encrypt, decrypt, sniffMime } from './crm/documents.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { ValidationError, NotFoundError, isoDate, isEmail } from './core/validate.js';
import { PermissionError, requirePerm, can, nomeDaPermissao } from './core/permissions.js';
import { entityById, listEntities, defaultEntity } from './empresas.js';
import { createEntry, updateEntry, docOf, whoIs, cents, METHODS, publicarCobrancaPaga, addEntryHook } from './financeiro.js';
import { reverseMovement } from './caixa.js';               // estorno de baixa com conta (046)
import { mailConfigured, sendMail } from './core/mailer.js';
import { hasColumn } from './core/migrate.js';
import { scopeOf, unitInScope, unitClause, recordUnitFor, unitOfPlate, selectableUnits } from './core/escopo.js'; // 072: restrito às suas unidades
import { publicar, contatoDe } from './core/eventos.js'; // 106: webhooks de saída (nunca atrasa nem quebra)
import { ehMarcaSal, marcaHtml, MARCA_CSS, marcaOuLogo } from './core/marca.js'; // 163: logo oficial SAL (docs/MARCA-SAL.md)
import { exigirWhatsappDaEmpresa } from './core/canal-empresa.js'; // 172 (P-49)
import { comTotal } from './core/lista-teto.js'; // 215 (P-212c): total do filtro nas listas com teto
import { comTeto, levarTeto, tetoDe } from './core/lista-teto.js'; // 219 (P-215a): recibos

// ---------------------------------------------------------------------------
// Faturamento (Missão M06).
// Três documentos diferentes, que não se confundem:
//  - FATURA: documento interno de cobrança, numerado em sequência PRÓPRIA DE CADA CNPJ
//    (empresa do grupo). Pode continuar a sequência que vinha do sistema antigo (LOCAVIA):
//    o administrador informa o próximo número. Número nunca é reaproveitado; fatura
//    cancelada continua com o seu número.
//  - RECIBO: comprovante de pagamento, com numeração própria (também por CNPJ), avulso
//    ou ligado a uma fatura (nunca acima do saldo da fatura).
//  - NOTA FISCAL: a emissão eletrônica (NFS-e) depende do certificado digital e da prefeitura
//    (pendência P-11) e NÃO é simulada aqui. Só se REGISTRA a nota já emitida fora do sistema
//    (número, série, data, código de verificação, valor e o PDF/XML), ligada à fatura.
// Ao emitir a fatura, o sistema pode criar a cobrança no Financeiro (aparece na Minha conta
// do site); cancelar ou dar baixa na fatura acompanha a cobrança.
// Só pessoas com faturamento.ver / faturamento.emitir. O Lion (IA) nunca emite nem cancela.
// ESTORNO DE BAIXA (063): desfaz o "paga" com motivo. Nada é apagado: o recibo da baixa fica "estornado"
// (o número continua dele), a fatura volta a "a receber", a cobrança do Financeiro volta a ficar em aberto e,
// se a baixa tinha entrado numa conta do Caixa, a movimentação recebe o estorno (contrapartida) pelo próprio
// Caixa. Lançamento contábil já feito aparece como divergência na Contabilidade (estorno por uma pessoa).
// ENVIO AO CLIENTE (063): ação humana, por WhatsApp (o mesmo envio dos avisos) ou e-mail (SMTP do sistema),
// com um link próprio e com validade para a página da fatura. Sem WhatsApp/e-mail configurado, nada é
// enviado (e nada é registrado como enviado). Boleto/Pix continua fora (P-05).
// UNIDADE (072): fatura e recibo podem ter unidade (invoices.unit_id, receipts.unit_id). Fatura sem unidade
// vale pela unidade do carro da placa; recibo sem unidade, pela fatura. Funcionário "restrito às suas unidades"
// só vê e mexe nas faturas e recibos das suas unidades (sem unidade = não aparece para ele). Regra em src/core/escopo.js.
// Documentação: docs/FATURAMENTO.md
// ---------------------------------------------------------------------------

migration('043_faturamento', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER NOT NULL REFERENCES legal_entities(id),
    number INTEGER NOT NULL,
    customer_id INTEGER, customer_name TEXT NOT NULL, customer_doc TEXT NOT NULL,
    customer_email TEXT, customer_phone TEXT,
    contract_id INTEGER, contract_number TEXT, reservation_id INTEGER,
    plate TEXT, competence TEXT,
    issue_date TEXT NOT NULL, due_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'emitida',      -- emitida | paga | cancelada
    subtotal_cents INTEGER NOT NULL, discount_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL,
    notes TEXT,                                  -- sai na fatura impressa
    internal_notes TEXT,                         -- só para a equipe: nunca impresso, nunca vai ao cliente
    fin_entry_id INTEGER,
    paid_at TEXT, paid_method TEXT, paid_by INTEGER,
    cancel_reason TEXT, cancelled_by INTEGER, cancelled_at INTEGER,
    data_json TEXT NOT NULL, html TEXT NOT NULL, sha256 TEXT NOT NULL,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (entity_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_invoices_company ON invoices(company_id, status, due_date);
  CREATE INDEX IF NOT EXISTS idx_invoices_doc ON invoices(company_id, customer_doc);
  CREATE TABLE IF NOT EXISTS invoice_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    description TEXT NOT NULL,
    qty_milli INTEGER NOT NULL,                  -- quantidade × 1000 (aceita 1,5 diária, 0,25 etc.)
    unit_cents INTEGER NOT NULL,
    total_cents INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_invoice_items ON invoice_items(invoice_id, position);
  CREATE TABLE IF NOT EXISTS receipts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER NOT NULL REFERENCES legal_entities(id),
    number INTEGER NOT NULL,
    invoice_id INTEGER REFERENCES invoices(id),
    payer_name TEXT NOT NULL, payer_doc TEXT,
    amount_cents INTEGER NOT NULL,
    paid_at TEXT NOT NULL, method TEXT, description TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'emitido',      -- emitido | cancelado
    cancel_reason TEXT, cancelled_by INTEGER, cancelled_at INTEGER,
    html TEXT NOT NULL, sha256 TEXT NOT NULL,
    created_by INTEGER, created_at INTEGER NOT NULL,
    UNIQUE (entity_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_receipts_company ON receipts(company_id, paid_at);
  CREATE INDEX IF NOT EXISTS idx_receipts_invoice ON receipts(invoice_id);
  CREATE TABLE IF NOT EXISTS invoice_nfs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER NOT NULL,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id),
    number TEXT NOT NULL, serie TEXT NOT NULL DEFAULT '',
    issued_at TEXT NOT NULL, verification_code TEXT,
    amount_cents INTEGER NOT NULL,
    file TEXT, file_name TEXT, mime TEXT, size INTEGER,
    voided_at INTEGER, voided_by INTEGER, void_reason TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_invoice_nfs ON invoice_nfs(invoice_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_invoice_nfs_number ON invoice_nfs(entity_id, number, serie) WHERE voided_at IS NULL;
  CREATE TABLE IF NOT EXISTS entity_numbering (
    entity_id INTEGER PRIMARY KEY REFERENCES legal_entities(id),
    company_id INTEGER NOT NULL,
    next_invoice INTEGER NOT NULL DEFAULT 1,
    next_receipt INTEGER NOT NULL DEFAULT 1,
    updated_by INTEGER, updated_at INTEGER NOT NULL
  );`);
});

// Estorno de baixa e envio ao cliente (as tabelas antigas não mudam de forma; só ganham colunas).
migration('063_faturamento_estorno_envio', (d) => {
  if (!hasColumn('invoices', 'paid_receipt_id')) d.exec('ALTER TABLE invoices ADD COLUMN paid_receipt_id INTEGER');
  if (!hasColumn('receipts', 'reversal_id')) d.exec('ALTER TABLE receipts ADD COLUMN reversal_id INTEGER');
  d.exec(`
  CREATE TABLE IF NOT EXISTS invoice_reversals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id),
    paid_at TEXT, paid_method TEXT, paid_by INTEGER,   -- a baixa que foi desfeita
    reason TEXT NOT NULL,
    receipts_json TEXT,                                -- ids dos recibos estornados
    fin_entry_id INTEGER, fin_action TEXT,             -- reaberta | ja_aberta | sem_cobranca
    movements_json TEXT,                               -- estornos criados no Caixa ([{original, estorno}])
    user_id INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_invoice_reversals ON invoice_reversals(invoice_id);
  CREATE TABLE IF NOT EXISTS invoice_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id),
    kind TEXT NOT NULL,                                -- envio | estorno | acordo (125)
    channel TEXT,                                      -- whatsapp | email
    destination TEXT,                                  -- telefone ou e-mail usado (só a equipe vê)
    ok INTEGER NOT NULL DEFAULT 1,
    detail TEXT,
    user_id INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_invoice_events ON invoice_events(invoice_id, created_at);
  CREATE TABLE IF NOT EXISTS invoice_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id),
    token_hash TEXT NOT NULL UNIQUE,                   -- SHA-256 do token (o token em si não fica no banco)
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    views INTEGER NOT NULL DEFAULT 0, last_view_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_invoice_links ON invoice_links(invoice_id);`);
});

export const INVOICE_STATUS = { emitida: 'Emitida (a receber)', paga: 'Paga', cancelada: 'Cancelada' };
export const RECEIPT_STATUS = { emitido: 'Emitido', cancelado: 'Cancelado', estornado: 'Estornado (baixa desfeita)' };
export const LINK_DAYS = 90;                // validade do link da fatura enviado ao cliente
const DIR = path.join(DATA_DIR, 'faturamento');
const MAX_FILE = 5 * 1024 * 1024;
const MAX_ITEMS = 100;
const MAX_NUMBER = 999999999;

const now = () => Math.floor(Date.now() / 1000);
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const txt = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const opt = (v, max) => txt(v, max) || null;
const longTxt = (v, max) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on';
const onlyDigits = (v) => String(v ?? '').replace(/\D/g, '');
/** Data de hoje em Cuiabá (UTC−4), AAAA-MM-DD. */
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '');
export const brl = (c) => `R$ ${(Number(c || 0) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
const fmtDoc = (v) => { const d = onlyDigits(v); if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5'); if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4'); return String(v ?? ''); };
const fmtQty = (milli) => { const n = milli / 1000; return Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, '').replace('.', ','); };

// ---------- valor por extenso (recibo) ----------
const UN = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const DZ = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const CT = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
function ate999(n) {
  if (n === 100) return 'cem';
  const c = Math.floor(n / 100), r = n % 100, parts = [];
  if (c) parts.push(CT[c]);
  if (r) parts.push(r < 20 ? UN[r] : DZ[Math.floor(r / 10)] + (r % 10 ? ` e ${UN[r % 10]}` : ''));
  return parts.join(' e ');
}
function inteiroExtenso(n) {
  if (n === 0) return 'zero';
  const NOMES = [['', ''], ['mil', 'mil'], ['milhão', 'milhões'], ['bilhão', 'bilhões']];
  const blocos = [];
  for (let r = n; r > 0; r = Math.floor(r / 1000)) blocos.push(r % 1000);
  const partes = [];
  for (let i = blocos.length - 1; i >= 0; i--) {
    const b = blocos[i];
    if (!b) continue;
    const t = i === 0 ? ate999(b) : i === 1 ? (b === 1 ? 'mil' : `${ate999(b)} mil`) : `${ate999(b)} ${NOMES[i][b === 1 ? 0 : 1]}`;
    partes.push({ t, b, i });
  }
  return partes.map((p, k) => (k === 0 ? p.t : `${k === partes.length - 1 && (p.b < 100 || p.b % 100 === 0) ? ' e ' : ' '}${p.t}`)).join('');
}
/** Valor em reais por extenso: 123456 → "mil, duzentos e trinta e quatro reais e cinquenta e seis centavos". */
export function extenso(c) {
  const reais = Math.floor(c / 100), cent = c % 100;
  const r = reais ? `${inteiroExtenso(reais)}${reais % 1000000 === 0 && reais >= 1000000 ? ' de' : ''} ${reais === 1 ? 'real' : 'reais'}` : '';
  const ce = cent ? `${inteiroExtenso(cent)} ${cent === 1 ? 'centavo' : 'centavos'}` : '';
  return [r, ce].filter(Boolean).join(' e ') || 'zero real';
}

// ---------- permissões ----------
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários acessam o faturamento. O Lion não emite nem cancela documentos financeiros.');
  return actor.user;
}
function viewer(actor) {
  const u = human(actor);
  requirePerm(actor, 'faturamento.ver', 'Sem permissão: ver faturas, recibos e notas fiscais registradas');
  return u;
}
function issuer(actor) {
  const u = human(actor);
  requirePerm(actor, 'faturamento.emitir', 'Sem permissão: emitir e cancelar faturas e recibos, registrar notas fiscais, dar baixa');
  return u;
}
const isAdmin = (u) => u?.role === 'admin' || !!u?.is_superadmin;
function adminOnly(actor) {
  const u = human(actor);
  if (!isAdmin(u)) throw new PermissionError('Somente o administrador altera a numeração das faturas e recibos.');
  return u;
}
const who = (u) => ({ type: 'user', id: u.id });
const notFound = (msg) => Object.assign(new NotFoundError('NAO_ENCONTRADO', msg), { status: 404 });

function dateField(v, code, label, required = false) {
  if (v === undefined || v === null || v === '') {
    if (required) throw new ValidationError(code, `Informe a ${label.toLowerCase()}`);
    return null;
  }
  const d = isoDate(v);
  if (!d) throw new ValidationError(code, `${label} inválida (use AAAA-MM-DD)`);
  return d;
}
const money = (v, label) => { try { return cents(v, label); } catch (err) { throw new ValidationError('VALOR', err.message); } };
function plateOf(v) {
  const p = String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (p && !/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(p)) throw new ValidationError('PLACA', 'Placa inválida (ex.: ABC1D23)');
  return p || null;
}
function qtyMilli(v) {
  if (v === undefined || v === null || v === '') return 1000;
  const s = typeof v === 'number' ? String(v) : String(v).trim().replace(/\s/g, '');
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  if (!Number.isFinite(n) || n <= 0 || n > 1000000) throw new ValidationError('QUANTIDADE', 'Quantidade inválida');
  const m = Math.round(n * 1000);
  if (m <= 0) throw new ValidationError('QUANTIDADE', 'Quantidade inválida');
  return m;
}

// ---------- empresa emissora ----------
function issuingEntity(cid, entityId) {
  const e = entityId ? entityById(cid, entityId) : defaultEntity(cid);
  if (!e) throw new ValidationError('SEM_EMPRESA', 'Cadastre a empresa do grupo (CNPJ) em Ajustes › Empresas e unidades antes de faturar');
  if (!e.active) throw new ValidationError('EMPRESA_INATIVA', 'Esta empresa do grupo está inativa');
  return e;
}
const entitySnap = (e) => ({ id: e.id, razao: e.razao, fantasia: e.fantasia || null, cnpj: e.cnpj, ie: e.ie || null, im: e.im || null, endereco: e.endereco || null, cidade: e.cidade || null, uf: e.uf || null, cep: e.cep || null, telefone: e.telefone || null, email: e.email || null });

// ---------- numeração por CNPJ ----------
const KIND = { invoice: { col: 'next_invoice', table: 'invoices' }, receipt: { col: 'next_receipt', table: 'receipts' } };
const hasLegacyDocs = () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'migr_legacy_docs'").get();
// 177: o maior número já usado conta também o HISTÓRICO IMPORTADO do sistema antigo neste CNPJ (fatura/recibo do LOCAVIA).
// Antes, se a aba Numeração fosse esquecida no dia do corte, a SAL emitia a fatura nº 1 num CNPJ que já tinha a nº 7002.
const LEGACY_KIND = { invoice: 'fatura', receipt: 'recibo' };
const legacyUsed = (kind, entityId) => (hasLegacyDocs()
  ? db.prepare("SELECT COALESCE(MAX(d.base_number), 0) AS n FROM migr_legacy_docs d JOIN migr_batches b ON b.id = d.migr_batch_id WHERE d.kind = ? AND d.entity_id = ? AND b.status = 'importado'").get(LEGACY_KIND[kind], entityId).n : 0);
const maxUsed = (kind, entityId) => Math.max(db.prepare(`SELECT COALESCE(MAX(number), 0) AS n FROM ${KIND[kind].table} WHERE entity_id = ?`).get(entityId).n, legacyUsed(kind, entityId));
function numberingRow(cid, entityId) {
  db.prepare('INSERT OR IGNORE INTO entity_numbering (entity_id, company_id, next_invoice, next_receipt, updated_at) VALUES (?, ?, 1, 1, ?)').run(entityId, cid, now());
  return db.prepare('SELECT * FROM entity_numbering WHERE entity_id = ?').get(entityId);
}
/** Próximo número que SERÁ usado (sem consumir). */
function peekNumber(cid, kind, entityId) {
  const r = db.prepare('SELECT * FROM entity_numbering WHERE entity_id = ?').get(entityId);
  return Math.max(r ? r[KIND[kind].col] : 1, maxUsed(kind, entityId) + 1);
}
/** Consome o próximo número (chamar dentro de uma transação). Nunca repete um número já usado. */
function takeNumber(cid, kind, entityId) {
  const r = numberingRow(cid, entityId);
  const n = Math.max(r[KIND[kind].col], maxUsed(kind, entityId) + 1);
  if (n > MAX_NUMBER) throw new ValidationError('NUMERACAO', 'A numeração chegou ao limite');
  db.prepare(`UPDATE entity_numbering SET ${KIND[kind].col} = ?, updated_at = ? WHERE entity_id = ?`).run(n + 1, now(), entityId);
  return n;
}

export function numbering(cid, actor) {
  const u = viewer(actor);
  return {
    can_edit: isAdmin(u),
    list: listEntities(cid, { all: true }).map((e) => ({
      entity_id: e.id, razao: e.razao, fantasia: e.fantasia, cnpj: e.cnpj, active: e.active, is_default: e.is_default,
      next_invoice: peekNumber(cid, 'invoice', e.id), last_invoice: maxUsed('invoice', e.id) || null,
      next_receipt: peekNumber(cid, 'receipt', e.id), last_receipt: maxUsed('receipt', e.id) || null,
    })),
  };
}

/**
 * Define o próximo número de fatura e/ou recibo de um CNPJ (ex.: continuar a sequência do LOCAVIA).
 * Recusa número menor ou igual ao maior já usado (nunca reaproveita).
 */
export function setNumbering(cid, actor, entityId, b = {}) {
  const u = adminOnly(actor);
  const e = entityById(cid, entityId);
  const changes = {};
  for (const [kind, key, label] of [['invoice', 'next_invoice', 'fatura'], ['receipt', 'next_receipt', 'recibo']]) {
    if (b[key] === undefined || b[key] === null || b[key] === '') continue;
    const n = Number(String(b[key]).trim());
    if (!Number.isInteger(n) || n < 1 || n > MAX_NUMBER) throw new ValidationError('NUMERO', `Próximo número de ${label} inválido`);
    const used = maxUsed(kind, e.id);
    if (n <= used) throw new ValidationError('NUMERO_USADO', `O próximo número de ${label} precisa ser maior que ${used}, o último já usado neste CNPJ (número não se reaproveita)`);
    changes[key] = n;
  }
  if (!Object.keys(changes).length) throw new ValidationError('NUMERO', 'Informe o próximo número de fatura ou de recibo');
  const before = numberingRow(cid, e.id);
  db.prepare(`UPDATE entity_numbering SET ${Object.keys(changes).map((k) => `${k} = ?`).join(', ')}, updated_by = ?, updated_at = ? WHERE entity_id = ?`)
    .run(...Object.values(changes), u.id, now(), e.id);
  audit(cid, who(u), 'faturamento.numeracao', 'legal_entity', e.id, Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, { de: before[k], para: v }])));
  return numbering(cid, actor);
}

// ---------- HTML congelado ----------
const PAGE_CSS = `body{font-family:Georgia,'Times New Roman',serif;color:#111;background:#f3f3f3;margin:0}
.ft-bar{position:sticky;top:0;background:#1f2937;color:#fff;padding:10px 16px;display:flex;gap:14px;align-items:center;font-family:system-ui,sans-serif;flex-wrap:wrap}
.ft-bar button{font-size:15px;padding:6px 14px;cursor:pointer}
.ft-warn{color:#b91c1c;font-weight:bold}.ft-bar .ft-warn{color:#fecaca}
.ft-page{max-width:820px;margin:18px auto;background:#fff;padding:36px 44px;box-shadow:0 1px 6px rgba(0,0,0,.12)}
.ft-head{display:flex;justify-content:space-between;gap:18px;border-bottom:2px solid #111;padding-bottom:12px}
.ft-head h1{font-size:22px;margin:0 0 4px}.ft-head p{margin:2px 0;font-size:13px}
.ft-doc{text-align:right}.ft-doc h2{margin:0;font-size:20px;letter-spacing:1px}.ft-doc p{margin:3px 0;font-size:13px}
.ft-box{border:1px solid #999;border-radius:6px;padding:10px 12px;margin:14px 0;font-size:14px}.ft-box b{display:inline-block;min-width:90px}
table.ft-items{width:100%;border-collapse:collapse;margin:14px 0;font-size:14px}
.ft-items th,.ft-items td{border:1px solid #bbb;padding:6px 8px;text-align:left}.ft-items .n{text-align:right;white-space:nowrap}
.ft-tot td{border:none;padding:3px 8px}.ft-tot .big{font-size:17px;font-weight:bold}
.ft-note{font-size:13px;white-space:pre-wrap;border-left:3px solid #999;padding-left:10px;margin:12px 0}
.ft-legal{font-size:12px;color:#444;margin-top:14px}
.ft-sign{margin-top:56px;text-align:center}.ft-sign div{border-top:1px solid #111;width:60%;margin:0 auto;padding-top:4px;font-size:13px}
.ft-foot{margin-top:22px;font-size:11px;color:#555;word-break:break-all;border-top:1px solid #ddd;padding-top:8px}
.ft-receipt p{font-size:15px;line-height:1.6}
@media print{body{background:#fff}.ft-bar{display:none}.ft-page{box-shadow:none;margin:0;padding:10mm}}
${MARCA_CSS}`;

function entityHeader(e) {
  const addr = [e.endereco, [e.cidade, e.uf].filter(Boolean).join('/'), e.cep ? `CEP ${e.cep}` : ''].filter(Boolean).join(' · ');
  return `<h1>${esc(e.razao)}</h1>${e.fantasia ? `<p>${esc(e.fantasia)}</p>` : ''}
  <p>CNPJ ${esc(fmtDoc(e.cnpj))}${e.ie ? ` · IE ${esc(e.ie)}` : ''}${e.im ? ` · IM ${esc(e.im)}` : ''}</p>
  ${addr ? `<p>${esc(addr)}</p>` : ''}${e.telefone || e.email ? `<p>${esc([e.telefone, e.email].filter(Boolean).join(' · '))}</p>` : ''}`;
}

function invoiceHtml(data) {
  const e = data.empresa, c = data.cliente, f = data.fatura;
  const refs = [f.contrato ? `<b>Contrato:</b> ${esc(f.contrato)}` : '', f.placa ? `<b>Placa:</b> ${esc(f.placa)}` : '', f.competencia ? `<b>Competência:</b> ${esc(f.competencia.split('-').reverse().join('/'))}` : ''].filter(Boolean).join(' &nbsp; ');
  // 168: nota de débito, contrato master, endereço do cliente, abatimentos, parcelas e formas de pagamento (só se vierem)
  const refs2 = [f.contrato_master ? `<b>Contrato master:</b> ${esc(f.contrato_master)}` : '', f.reserva ? `<b>Reserva:</b> ${esc(f.reserva)}` : '', f.tipo_fatura ? `<b>Tipo:</b> ${esc(f.tipo_fatura)}` : '', f.referencia ? `<b>Referência:</b> ${esc(f.referencia)}` : ''].filter(Boolean).join(' &nbsp; ');
  const ce = c.endereco || null;
  const end = ce ? [ce.logradouro, ce.numero, ce.complemento, ce.bairro, [ce.cidade, ce.uf].filter(Boolean).join('/'), ce.cep ? `CEP ${ce.cep}` : ''].filter(Boolean).join(', ') : '';
  const ded = Array.isArray(data.abatimentos) && data.abatimentos.length ? `<table class="ft-items"><tr><th>Descontos e abatimentos</th><th class="n">Valor</th></tr>${data.abatimentos.map((a) => `<tr><td>${esc(a.descricao)}</td><td class="n">− ${esc(brl(a.valor_cents))}</td></tr>`).join('')}</table>` : '';
  const parc = Array.isArray(data.parcelas) && data.parcelas.length > 1 ? `<table class="ft-items"><tr><th>Parcela</th><th>Vencimento</th><th class="n">Valor</th></tr>${data.parcelas.map((p) => `<tr><td>${esc(p.numero)}/${esc(data.parcelas.length)}</td><td>${esc(brDate(p.vencimento))}</td><td class="n">${esc(brl(p.valor_cents))}</td></tr>`).join('')}</table>` : '';
  const formas = Array.isArray(data.formas) && data.formas.length ? `<p class="ft-legal"><b>Forma de pagamento:</b> ${data.formas.map((p) => `${esc(p.forma)}${p.parcelas > 1 ? ` em ${esc(p.parcelas)}x` : ''}${p.cartao_final ? ` (cartão final ${esc(p.cartao_final)})` : ''}: ${esc(brl(p.valor_cents))}`).join(' · ')}</p>` : '';
  return `<div class="ft-head"><div>${entityHeader(e)}</div>
  <div class="ft-doc"><h2>${esc(data.titulo || 'FATURA')}</h2><p>Nº <b>${esc(f.numero)}</b></p><p>Emissão: ${esc(brDate(f.emissao))}</p><p>Vencimento: <b>${esc(brDate(f.vencimento))}</b></p></div></div>
<div class="ft-box"><b>Cliente:</b> ${esc(c.nome)}<br><b>${onlyDigits(c.doc).length === 14 ? 'CNPJ' : 'CPF'}:</b> ${esc(fmtDoc(c.doc))}${c.email ? `<br><b>E-mail:</b> ${esc(c.email)}` : ''}${c.telefone ? `<br><b>Telefone:</b> ${esc(c.telefone)}` : ''}${end ? `<br><b>Endereço:</b> ${esc(end)}` : ''}${refs ? `<br>${refs}` : ''}${refs2 ? `<br>${refs2}` : ''}</div>
<table class="ft-items"><tr><th>#</th><th>Descrição</th><th class="n">Qtd.</th><th class="n">Valor unit.</th><th class="n">Total</th></tr>
${data.itens.map((it, i) => `<tr><td>${i + 1}</td><td>${esc(it.descricao)}</td><td class="n">${esc(fmtQty(it.qty_milli))}</td><td class="n">${esc(brl(it.unit_cents))}</td><td class="n">${esc(brl(it.total_cents))}</td></tr>`).join('')}
</table>
<table class="ft-items ft-tot"><tr><td class="n">Subtotal</td><td class="n" style="width:140px">${esc(brl(f.subtotal_cents))}</td></tr>
${f.desconto_cents ? `<tr><td class="n">Desconto</td><td class="n">− ${esc(brl(f.desconto_cents))}</td></tr>` : ''}
<tr><td class="n big">Total a pagar</td><td class="n big">${esc(brl(f.total_cents))}</td></tr></table>
${ded}${parc}${formas}
${f.observacoes ? `<div class="ft-note">${esc(f.observacoes)}</div>` : ''}
<p class="ft-legal">${data.titulo === 'NOTA DE DÉBITO' ? 'Nota de débito: documento interno de cobrança de valores sem nota fiscal de serviço (ex.: multa, franquia, reembolso). Não é recibo de pagamento.' : 'Documento interno de cobrança. Esta fatura não é nota fiscal nem recibo de pagamento.'}</p>`;
}

function receiptHtml(data) {
  const e = data.empresa, r = data.recibo;
  return `<div class="ft-head"><div>${entityHeader(e)}</div>
  <div class="ft-doc"><h2>RECIBO</h2><p>Nº <b>${esc(r.numero)}</b></p><p>Valor: <b>${esc(brl(r.valor_cents))}</b></p></div></div>
<div class="ft-receipt"><p>Recebemos de <b>${esc(r.pagador)}</b>${r.pagador_doc ? `, ${onlyDigits(r.pagador_doc).length === 14 ? 'CNPJ' : 'CPF'} ${esc(fmtDoc(r.pagador_doc))}` : ''}, a importância de <b>${esc(brl(r.valor_cents))}</b> (${esc(extenso(r.valor_cents))}),
referente a ${esc(r.descricao)}${r.fatura ? ` (Fatura nº ${esc(r.fatura)})` : ''}.</p>
<p>Pagamento em ${esc(brDate(r.data))}${r.forma ? `, por ${esc(r.forma)}` : ''}. Damos plena quitação do valor acima.</p>
<p>${esc([e.cidade, e.uf].filter(Boolean).join('/') || '')}${e.cidade ? ', ' : ''}${esc(brDate(r.data))}.</p></div>
<div class="ft-sign"><div>${esc(e.razao)} — CNPJ ${esc(fmtDoc(e.cnpj))}</div></div>
<p class="ft-legal">Recibo de pagamento. Não substitui a nota fiscal.</p>`;
}

function page(kind, row, { banner = '' } = {}) {
  const intact = sha(row.html) === row.sha256;
  const label = kind === 'fatura' ? (ext?.title ? ext.title(row) || 'Fatura' : 'Fatura') : 'Recibo'; // 168: nota de débito
  const e = row.entity_cnpj ? ` · CNPJ emissor ${esc(fmtDoc(row.entity_cnpj))}` : '';
  // 163: logo oficial SAL acima do documento congelado (o HTML com SHA-256 não muda); outra marca (Pantanal) fica sem
  const marca = marcaOuLogo(row.company_id, [row.entity_razao, row.entity_fantasia], { faixa: true }); // 176: logo próprio de empresa que não é a marca SAL
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${label} nº ${esc(row.number)}</title><style>${PAGE_CSS}</style></head><body>
${banner}
<main class="ft-page">${marca}${row.html}
<p class="ft-foot">${label} nº ${esc(row.number)}${e} · Código de verificação (SHA-256): ${esc(row.sha256)}${intact ? '' : ' · <span class="ft-warn">ATENÇÃO: o documento não confere com o código</span>'}</p>
</main></body></html>`;
}

// ---------- unidade (072) ----------
/** Expressões SQL da unidade (só usadas para o restrito, com a 059/072 aplicadas). */
const CAR_UNIT = (t) => `(SELECT v.unit_id FROM fleet_vehicles v WHERE v.company_id = ${t}.company_id AND v.plate = ${t}.plate)`;
export const INVOICE_UNIT_SQL = (t = 'i') => `COALESCE(${t}.unit_id, ${CAR_UNIT(t)})`;
const RECEIPT_UNIT_SQL = (t = 'r') => `COALESCE(${t}.unit_id, (SELECT ${INVOICE_UNIT_SQL('iu')} FROM invoices iu WHERE iu.id = ${t}.invoice_id))`;
/** Unidade da fatura: a dela ou a do carro da placa. */
export const invoiceUnitId = (cid, x) => x?.unit_id ?? (x?.plate ? unitOfPlate(cid, x.plate) : null);
const receiptUnitId = (cid, r) => {
  if (r?.unit_id != null) return r.unit_id;
  if (!r?.invoice_id) return null;
  const x = db.prepare('SELECT unit_id, plate FROM invoices WHERE id = ?').get(r.invoice_id);
  return invoiceUnitId(cid, x);
};
const setUnit = (table, id, unit) => { if (unit != null) db.prepare(`UPDATE ${table} SET unit_id = ? WHERE id = ?`).run(unit, id); };

// ---------- faturas ----------
function invoiceRow(cid, id, scope = null) {
  const x = db.prepare('SELECT i.*, e.razao AS entity_razao, e.fantasia AS entity_fantasia, e.cnpj AS entity_cnpj FROM invoices i JOIN legal_entities e ON e.id = i.entity_id WHERE i.id = ? AND i.company_id = ?').get(Number(id), cid);
  if (!x || (scope && !unitInScope(scope, invoiceUnitId(cid, x)))) throw notFound('Fatura não encontrada');
  return x;
}
const receivedOf = (invoiceId) => pq("SELECT COALESCE(SUM(amount_cents), 0) AS s FROM receipts WHERE invoice_id = ? AND status = 'emitido'").get(invoiceId).s; // 225 (P-219e): preparada uma vez (a planilha de faturas chama por fatura)
let temParcelas = null;
function parcelasPagasOf(invoiceId) {
  temParcelas ??= !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'invoice_installments'").get();
  return temParcelas ? pq("SELECT COALESCE(SUM(amount_cents), 0) AS s FROM invoice_installments WHERE invoice_id = ? AND status = 'paga'").get(invoiceId).s : 0; // 225
}
function decorate(x, t = today()) {
  // 208: fatura PAGA pela baixa no Caixa/Financeiro (o caminho de todo dia) não tem recibo; o "recebido" vinha só dos
  // recibos e a tela/exportação mostravam a fatura paga com "recebido R$ 0,00 · saldo = total". Paga = recebida inteira.
  // Fatura PARCELADA: a parcela baixada no Caixa também é dinheiro recebido (o saldo é o que falta, não o total).
  const recibos = receivedOf(x.id);
  const parcelas = x.status === 'emitida' ? parcelasPagasOf(x.id) : 0;
  const received = x.status === 'paga' ? Math.max(recibos, x.total_cents) : Math.min(x.total_cents, Math.max(recibos, parcelas));
  const overdue = x.status === 'emitida' && x.due_date < t;
  return {
    ...x, html: undefined, data_json: undefined,
    status_label: overdue ? 'Vencida' : INVOICE_STATUS[x.status], overdue,
    received_cents: received, balance_cents: x.status === 'cancelada' ? 0 : Math.max(0, x.total_cents - received),
  };
}

function cleanItems(list) {
  if (!Array.isArray(list) || !list.length) throw new ValidationError('ITENS', 'Inclua pelo menos um item na fatura');
  if (list.length > MAX_ITEMS) throw new ValidationError('ITENS', `No máximo ${MAX_ITEMS} itens por fatura`);
  return list.map((it, i) => {
    const description = txt(it?.description, 300);
    if (!description) throw new ValidationError('ITEM_DESCRICAO', `Descreva o item ${i + 1}`);
    const qty = qtyMilli(it.qty);
    const unit = money(it.unit, `Valor do item ${i + 1}`);
    if (unit == null) throw new ValidationError('ITEM_VALOR', `Informe o valor do item ${i + 1}`);
    // total do item calculado aqui (o que vier do navegador é ignorado)
    return { position: i + 1, description, qty_milli: qty, unit_cents: unit, total_cents: Math.round((qty * unit) / 1000) };
  });
}

function contractOf(cid, number) {
  const n = txt(number, 40);
  if (!n) return null;
  const k = db.prepare('SELECT id, number, reservation_id FROM contracts WHERE company_id = ? AND number = ?').get(cid, n);
  if (k) return k;
  // 177: contrato que veio da migração (LOCAVIA) não está na tabela de contratos da SAL — fica no histórico importado.
  // Antes a fatura do RAC importado era recusada ("Contrato 9001/1 não encontrado"); agora sai com o número do contrato.
  if (hasLegacyDocs() && db.prepare("SELECT 1 FROM migr_legacy_docs d JOIN migr_batches b ON b.id = d.migr_batch_id WHERE d.company_id = ? AND d.kind = 'contrato' AND d.number = ? AND b.status = 'importado'").get(cid, n)) return { id: null, number: n, reservation_id: null };
  throw new ValidationError('CONTRATO', `Contrato ${n} não encontrado`);
}

// 109: benefício aprovado (cupom ou indicação, Marketing) lançado como desconto na emissão, por escolha de quem emite.
// src/marketing-beneficios.js se registra aqui (prepare/link/release); sem ele, a fatura recusa "beneficio".
let benefitHook = null;
export function setBenefitHook(h) { benefitHook = h && typeof h.prepare === 'function' ? h : null; }
// 168 (faturamento completo, src/faturamento-completo.js): parcelas, nota de débito, rascunho/medição, origens (RAC,
// multa, OS, sinistro), abatimentos e campos fiscais. Ganchos opcionais; sem a extensão a fatura funciona como antes.
// EXT_KEY: dados do rascunho passados por código (nunca vêm do JSON do navegador).
export const EXT_KEY = Symbol('faturamento-completo');
let ext = null;
export function setInvoiceExtension(h) { ext = h && typeof h === 'object' ? h : null; }

/** Emite a fatura: numera no CNPJ, calcula os totais, congela o documento e (opcional) cria a cobrança no Financeiro. */
export function issueInvoice(cid, actor, b = {}) {
  const u = issuer(actor);
  const e = issuingEntity(cid, b.entity_id);
  const doc = docOf(b.customer_doc);
  if (!doc) throw new ValidationError('DOCUMENTO', 'Informe um CPF ou CNPJ válido do cliente');
  const found = whoIs(cid, 'cliente', doc);
  const customerName = txt(b.customer_name, 160) || found?.name;
  if (!customerName) throw new ValidationError('CLIENTE', 'Informe o nome do cliente');
  const email = opt(b.customer_email, 200);
  if (email && !isEmail(email)) throw new ValidationError('EMAIL', 'E-mail inválido');
  const phone = opt(b.customer_phone, 40);
  const items = cleanItems(b.items);
  const subtotal = items.reduce((s, it) => s + it.total_cents, 0);
  const manualDiscount = money(b.discount, 'Desconto') || 0;
  if (manualDiscount > subtotal) throw new ValidationError('DESCONTO', 'O desconto não pode passar do subtotal');
  let benefit = null; // 109: benefício aprovado escolhido por quem emite (soma ao desconto)
  if (b.beneficio) {
    if (!benefitHook) throw new ValidationError('BENEFICIO', 'Lançamento de benefício indisponível');
    benefit = benefitHook.prepare(cid, actor, { ref: String(b.beneficio), customerId: found?.customer_id || null, doc, subtotal, discount: manualDiscount });
  }
  const discount = manualDiscount + (benefit?.discount_cents || 0);
  if (discount > subtotal) throw new ValidationError('DESCONTO', 'O desconto não pode passar do subtotal');
  const total = subtotal - discount;
  if (total <= 0) throw new ValidationError('VALOR', 'O total da fatura precisa ser maior que zero');
  const issue = dateField(b.issue_date, 'DATA', 'Data de emissão') || today();
  const due = dateField(b.due_date, 'VENCIMENTO', 'Data de vencimento') || issue;
  if (due < issue) throw new ValidationError('VENCIMENTO', 'O vencimento não pode ser antes da emissão');
  const competence = opt(b.competence, 7);
  if (competence && !/^\d{4}-(0[1-9]|1[0-2])$/.test(competence)) throw new ValidationError('COMPETENCIA', 'Competência inválida (use AAAA-MM)');
  const plate = plateOf(b.plate);
  const k = contractOf(cid, b.contract_number);
  let reservationId = k?.reservation_id || null;
  if (!reservationId && b.reservation_id) {
    const r = db.prepare('SELECT id FROM reservation_requests WHERE id = ? AND company_id = ?').get(Number(b.reservation_id), cid);
    if (!r) throw new ValidationError('RESERVA', 'Reserva não encontrada');
    reservationId = r.id;
  }
  const notes = longTxt(b.notes, 2000);
  const internal = longTxt([longTxt(b.internal_notes, 1800), benefit ? `Benefício lançado: ${benefit.label}` : null].filter(Boolean).join('\n'), 2000);
  const withFin = b.create_fin === undefined ? true : truthy(b.create_fin);
  // 120 (teste ponta a ponta): faturar uma conta a receber que JÁ existe (ex.: a do fechamento da locação ou da
  // prorrogação) liga a fatura a ela em vez de criar outra — senão o cliente era cobrado duas vezes e a receita
  // entrava em dobro na Contabilidade. Mesma empresa, cliente (CPF/CNPJ), em aberto, mesmo valor e ainda sem fatura.
  const linkFin = b.fin_entry_id ? existingReceivable(cid, b.fin_entry_id, doc, total) : null;
  // unidade (072): a escolhida; sem ela, a do carro da placa. Restrito: só as suas (com uma só, ela é usada).
  const unit = recordUnitFor(cid, actor, b.unit_id, { creating: true, inherit: plate ? unitOfPlate(cid, plate) : null, label: 'a fatura' });
  const t = now();
  // 168: parcelas, tipo de documento, fiscal etc. (pode recusar; pode trocar o vencimento pela regra de dia útil)
  const xc = ext?.prepare ? ext.prepare(cid, actor, b, { total, subtotal, discount, manualDiscount, issue, due, doc, entity: e, customerName, linkFin: !!linkFin, withFin }) || null : null;
  const dueFinal = xc?.due || due;

  const id = db.transaction(() => {
    const number = takeNumber(cid, 'invoice', e.id);
    const data = {
      empresa: entitySnap(e),
      cliente: { nome: customerName, doc, email, telefone: phone },
      fatura: { numero: number, emissao: issue, vencimento: dueFinal, competencia: competence, placa: plate, contrato: k?.number || null, subtotal_cents: subtotal, desconto_cents: discount, total_cents: total, observacoes: notes },
      itens: items.map((it) => ({ descricao: it.description, qty_milli: it.qty_milli, unit_cents: it.unit_cents, total_cents: it.total_cents })),
      ...(xc?.data || {}), // 168: título (FATURA/NOTA DE DÉBITO), parcelas, abatimentos, formas de pagamento
    };
    if (xc?.fatura_extra) Object.assign(data.fatura, xc.fatura_extra);
    if (xc?.cliente_extra) Object.assign(data.cliente, xc.cliente_extra);
    const html = invoiceHtml(data);
    const nid = Number(db.prepare(`INSERT INTO invoices (company_id, entity_id, number, customer_id, customer_name, customer_doc, customer_email, customer_phone,
        contract_id, contract_number, reservation_id, plate, competence, issue_date, due_date, status, subtotal_cents, discount_cents, total_cents,
        notes, internal_notes, data_json, html, sha256, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'emitida', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(cid, e.id, number, found?.customer_id || null, customerName, doc, email, phone, k?.id || null, k?.number || null, reservationId, plate, competence, issue, dueFinal,
        subtotal, discount, total, notes, internal, JSON.stringify(data), html, sha(html), u.id, t, t).lastInsertRowid);
    const ins = db.prepare('INSERT INTO invoice_items (invoice_id, position, description, qty_milli, unit_cents, total_cents) VALUES (?, ?, ?, ?, ?, ?)');
    for (const it of items) ins.run(nid, it.position, it.description, it.qty_milli, it.unit_cents, it.total_cents);
    setUnit('invoices', nid, unit);
    if (benefit) benefitHook.link(cid, actor, benefit, nid, number); // 109: vincula (sem duplicar: falhou, desfaz a emissão)
    if (linkFin) {
      db.prepare('UPDATE invoices SET fin_entry_id = ? WHERE id = ?').run(linkFin.id, nid);
    } else if (withFin && !xc?.skipFin) {
      const fin = createEntry(cid, actor, {
        audience: 'cliente', doc, name: customerName, description: `${xc?.label || 'Fatura'} nº ${number} — ${e.fantasia || e.razao}`, ref: `${xc?.label || 'Fatura'} ${number}`,
        amount: (total / 100).toFixed(2), due_date: dueFinal, plate: plate || '', visible: 1, source: 'faturamento', source_ref: `fatura:${nid}`,
        ...(unit != null ? { unit_id: unit } : {}),
      });
      db.prepare('UPDATE invoices SET fin_entry_id = ? WHERE id = ?').run(fin.id, nid);
    }
    if (xc?.after) xc.after(nid, number, { unit, withFin, plate, due: dueFinal }); // 168: parcelas, origens travadas, cobranças substituídas
    audit(cid, who(u), 'faturamento.fatura_emitida', 'invoice', nid, { entity_id: e.id, numero: number, total_cents: total, cobranca: linkFin ? `existente:${linkFin.id}` : withFin, ...(unit != null ? { unidade: unit } : {}), ...(benefit ? { beneficio: benefit.ref, beneficio_cents: benefit.discount_cents } : {}) });
    return nid;
  })();
  publicar(cid, 'fatura.emitida', () => {
    const f = db.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
    return {
      dados: { fatura_id: f.id, numero: f.number, emissor_id: f.entity_id, emissao: f.issue_date, vencimento: f.due_date, competencia: f.competence || null,
        total_centavos: f.total_cents, contrato: f.contract_number || null, placa: f.plate || null },
      contato: contatoDe(f.customer_name, f.customer_phone),
    };
  });
  return invoiceDetail(cid, actor, id);
}

/** 107: origem da fatura quando veio da nota de um contrato público (gov_invoices.billing_invoice_id). Nunca quebra o detalhe. */
function originOf(cid, invoiceId) {
  try {
    if (!hasColumn('gov_invoices', 'billing_invoice_id')) return null;
    const r = db.prepare(`SELECT g.id, g.period, g.number, g.measurement_id, c.id AS contract_id, c.organ, c.number AS contract_number FROM gov_invoices g
      JOIN gov_contracts c ON c.id = g.contract_id WHERE g.billing_invoice_id = ? AND c.company_id = ?`).get(invoiceId, cid);
    return r ? { kind: 'contrato_publico', ...r } : null;
  } catch { return null; }
}
export function invoiceDetail(cid, actor, id) {
  viewer(actor);
  const x = invoiceRow(cid, id, scopeOf(actor, cid));
  const fin = x.fin_entry_id ? db.prepare('SELECT id, status, paid_at, amount_cents, due_date FROM fin_entries WHERE id = ? AND company_id = ?').get(x.fin_entry_id, cid) : null;
  return {
    ...decorate(x),
    unit_id: x.unit_id ?? null, unit_effective_id: invoiceUnitId(cid, x),
    unit_name: (() => { const id2 = invoiceUnitId(cid, x); return id2 ? db.prepare('SELECT name FROM units WHERE id = ?').pluck().get(id2) ?? null : null; })(),
    items: db.prepare('SELECT position, description, qty_milli, unit_cents, total_cents FROM invoice_items WHERE invoice_id = ? ORDER BY position').all(x.id),
    receipts: db.prepare('SELECT id, number, amount_cents, paid_at, method, status, cancel_reason, reversal_id FROM receipts WHERE invoice_id = ? ORDER BY number').all(x.id),
    reversals: db.prepare('SELECT r.id, r.paid_at, r.paid_method, r.reason, r.receipts_json, r.fin_entry_id, r.fin_action, r.movements_json, r.created_at, u.name AS user_name FROM invoice_reversals r LEFT JOIN users u ON u.id = r.user_id WHERE r.invoice_id = ? ORDER BY r.id').all(x.id)
      .map((r) => ({ ...r, receipts: JSON.parse(r.receipts_json || '[]'), movements: JSON.parse(r.movements_json || '[]'), receipts_json: undefined, movements_json: undefined })),
    history: invoiceHistory(cid, x.id),
    links: db.prepare('SELECT id, expires_at, revoked_at, views, last_view_at, created_at FROM invoice_links WHERE invoice_id = ? ORDER BY id DESC LIMIT 20').all(x.id),
    nfs: db.prepare('SELECT id, number, serie, issued_at, verification_code, amount_cents, file_name, mime, size, (file IS NOT NULL) AS has_file, voided_at, void_reason, created_at FROM invoice_nfs WHERE invoice_id = ? ORDER BY id').all(x.id),
    fin_entry: fin,
    origin: originOf(cid, x.id), // 107: fatura gerada de um contrato público (src/ligacoes.js)
    intact: sha(x.html) === x.sha256,
    ...(ext?.detail ? ext.detail(cid, x) || {} : {}), // 168: parcelas, tipo, fiscal, abatimentos, origens
  };
}

// 215 (P-212c): a tela recebe até 500 faturas; `listInvoicesInfo` diz também quantas o filtro tem ({ list, total, limite,
// cortada }) e `limite: 0` entrega todas (exportação). A procura e os filtros são feitos no banco: olham todas as faturas.
export const FATURAS_MAX = 500;
export const listInvoices = (cid, actor, f = {}, opts = {}) => listInvoicesInfo(cid, actor, f, opts).list;
export function listInvoicesInfo(cid, actor, f = {}, { limite = FATURAS_MAX } = {}) {
  viewer(actor);
  const t = today();
  const where = ['i.company_id = ?'];
  const args = [cid];
  const uc = unitClause(scopeOf(actor, cid), INVOICE_UNIT_SQL('i'));
  if (uc.sql) { where.push(uc.sql.replace(/^ AND /, '')); args.push(...uc.args); }
  if (f.entity_id) { where.push('i.entity_id = ?'); args.push(Number(f.entity_id)); }
  if (f.status === 'vencida') { where.push("i.status = 'emitida' AND i.due_date < ?"); args.push(t); } else if (INVOICE_STATUS[f.status]) { where.push('i.status = ?'); args.push(f.status); }
  if (f.from) { const d = isoDate(f.from); if (d) { where.push('i.issue_date >= ?'); args.push(d); } }
  if (f.to) { const d = isoDate(f.to); if (d) { where.push('i.issue_date <= ?'); args.push(d); } }
  const dq = onlyDigits(f.doc);
  if (dq) { where.push('i.customer_doc = ?'); args.push(dq); }
  if (ext?.listFilter) ext.listFilter(f, where, args); // 168: tipo de documento, meio, consolidada, tipo de fatura
  const q = txt(f.q, 80);
  if (q) {
    const d = onlyDigits(q);
    // 219 (P-215c): o nome do cliente é procurado sem acento e sem diferença de maiúsculas; CPF/CNPJ, número, placa e contrato como antes
    where.push(`(i.customer_name LIKE ? OR instr(crm_norm(i.customer_name), ?) > 0 ${d.length >= 3 ? 'OR i.customer_doc LIKE ?' : ''} ${/^\d+$/.test(q) ? 'OR i.number = ?' : ''} OR i.plate LIKE ? OR i.contract_number LIKE ?)`);
    args.push(`%${q}%`, semAcento(q));
    if (d.length >= 3) args.push(`%${d}%`);
    if (/^\d+$/.test(q)) args.push(Number(q));
    args.push(`%${q.toUpperCase().replace(/[^A-Z0-9]/g, '')}%`, `%${q}%`);
  }
  const teto = Number(limite) > 0 ? Math.floor(Number(limite)) : -1; // -1 = sem teto (SQLite)
  const brutas = db.prepare(`SELECT i.*, e.razao AS entity_razao, e.fantasia AS entity_fantasia, e.cnpj AS entity_cnpj FROM invoices i JOIN legal_entities e ON e.id = i.entity_id
    WHERE ${where.join(' AND ')} ORDER BY i.issue_date DESC, i.id DESC LIMIT ?`).all(...args, teto).map((x) => decorate(x, t));
  if (teto < 0) return { list: brutas, total: brutas.length, limite: null, cortada: false };
  return comTotal({ brutas, teto, contar: () => db.prepare(`SELECT COUNT(*) FROM invoices i JOIN legal_entities e ON e.id = i.entity_id WHERE ${where.join(' AND ')}`).pluck().get(...args) });
}

/** 120: conta a receber já existente que a fatura vai usar (conferida; nada é alterado aqui). */
function existingReceivable(cid, finEntryId, doc, total) {
  const f = db.prepare('SELECT id, audience, status, source, doc, amount_cents FROM fin_entries WHERE id = ? AND company_id = ?').get(Number(finEntryId), cid);
  if (!f) throw Object.assign(new NotFoundError('NAO_ENCONTRADO', 'Cobrança do Financeiro não encontrada'), { status: 404 });
  if (f.audience !== 'cliente' || f.source === 'faturamento') throw new ValidationError('COBRANCA', 'Só uma cobrança de cliente que não veio de fatura pode ser faturada');
  if (f.status !== 'aberto') throw new ValidationError('COBRANCA', 'A cobrança não está em aberto');
  if (String(f.doc || '') !== String(doc)) throw new ValidationError('COBRANCA', 'A cobrança é de outro CPF/CNPJ');
  if (f.amount_cents !== total) throw new ValidationError('VALOR', `O total da fatura precisa ser o valor da cobrança (${brl(f.amount_cents)})`);
  if (db.prepare("SELECT 1 FROM invoices WHERE company_id = ? AND fin_entry_id = ? AND status <> 'cancelada'").get(cid, f.id)) throw new ValidationError('COBRANCA', 'Esta cobrança já tem fatura');
  return f;
}

/** 182 (decisão delegada de 22/12/2026, P-180b): ganchos do cancelamento MANUAL da fatura, dentro da transação —
 *  fn(cid, actor, fatura, motivo). Ex.: o contrato master reabre o ciclo. Não rodam na substituição (a nova herda o vínculo). */
export const invoiceCancelHooks = [];
/** Cancela: o número continua da fatura (não volta para a fila). A cobrança ainda aberta no Financeiro é cancelada junto. */
export function cancelInvoice(cid, actor, id, reason, opts = {}) {
  const u = issuer(actor);
  const x = invoiceRow(cid, id, scopeOf(actor, cid));
  const why = txt(reason, 500);
  if (why.length < 5) throw new ValidationError('MOTIVO', 'Informe o motivo do cancelamento (pelo menos 5 letras)');
  if (x.status === 'cancelada') throw new ValidationError('JA_CANCELADA', 'Esta fatura já está cancelada');
  if (receivedOf(x.id) > 0) throw new ValidationError('TEM_RECIBO', 'Cancele antes os recibos desta fatura');
  if (x.status === 'paga') throw new ValidationError('PAGA', 'Fatura paga não pode ser cancelada');
  if (ext?.beforeCancel) ext.beforeCancel(cid, actor, x); // 168: parcela já paga recusa
  db.transaction(() => {
    db.prepare("UPDATE invoices SET status = 'cancelada', cancel_reason = ?, cancelled_by = ?, cancelled_at = ?, updated_at = ? WHERE id = ?").run(why, u.id, now(), now(), x.id);
    if (benefitHook) benefitHook.release(cid, actor, x.id, why); // 109: o benefício lançado volta a ficar disponível
    if (ext?.onCancel) ext.onCancel(cid, actor, x, why); // 168: parcelas canceladas, origens liberadas, cobranças substituídas reabertas
    if (!opts.substituicao) for (const h of invoiceCancelHooks) h(cid, actor, x, why); // 182: ciclo do contrato master volta para "a faturar"
    if (x.fin_entry_id) {
      const fin = db.prepare('SELECT status, source FROM fin_entries WHERE id = ? AND company_id = ?').get(x.fin_entry_id, cid);
      // 120: a cobrança que já existia (fechamento, prorrogação…) continua: só a criada pela fatura é cancelada junto
      if (fin?.status === 'aberto' && fin.source === 'faturamento') updateEntry(cid, actor, x.fin_entry_id, { status: 'cancelado' });
    }
    audit(cid, who(u), 'faturamento.fatura_cancelada', 'invoice', x.id, { numero: x.number, entity_id: x.entity_id, motivo: why });
  })();
  return invoiceDetail(cid, actor, x.id);
}

/**
 * 125 (P-53): cancela a fatura EMITIDA cuja cobrança entrou num acordo de dívida aprovado (modo "cancelar fatura" da
 * Cobrança, src/cobranca.js). Chamado DENTRO da transação da aprovação; a cobrança é cancelada pelo próprio acordo.
 * Nada é apagado: a fatura fica "cancelada" com o motivo, quem e quando; o número não volta para a fila.
 * Fatura com recibo ativo não é cancelada (409): cancele os recibos antes, como no cancelamento manual.
 */
export function cancelInvoiceByAgreement(cid, actor, invoiceId, agreementNumber) {
  const uid = actor?.type === 'user' ? actor.user?.id ?? null : null;
  if (!uid) throw new PermissionError('Só uma pessoa aprova acordo que cancela fatura. O Lion não.');
  const x = db.prepare('SELECT * FROM invoices WHERE id = ? AND company_id = ?').get(Number(invoiceId), cid);
  if (!x || x.status !== 'emitida') return null;
  if (receivedOf(x.id) > 0) throw Object.assign(new ValidationError('FATURA_COM_RECIBO', `A Fatura nº ${x.number} tem recibo emitido: cancele os recibos dela no 🧾 Faturamento antes de aprovar o acordo (ou mude a opção do acordo com fatura para "avisar")`), { status: 409 });
  const why = `Cobrança renegociada no acordo ${agreementNumber}`;
  db.prepare("UPDATE invoices SET status = 'cancelada', cancel_reason = ?, cancelled_by = ?, cancelled_at = ?, updated_at = ? WHERE id = ? AND status = 'emitida'").run(why, uid, now(), now(), x.id);
  if (benefitHook) benefitHook.release(cid, actor, x.id, why); // 109: o benefício lançado volta a ficar disponível
  audit(cid, { type: 'user', id: uid }, 'faturamento.fatura_cancelada', 'invoice', x.id, { numero: x.number, entity_id: x.entity_id, motivo: why, origem: 'acordo', acordo: agreementNumber });
  return { id: x.id, number: x.number };
}
/** 125: anota um fato na linha do tempo da fatura (invoice_events kind 'acordo'). */
export function invoiceNote(cid, invoiceId, text, userId = null) {
  db.prepare("INSERT INTO invoice_events (company_id, invoice_id, kind, channel, destination, ok, detail, user_id, created_at) VALUES (?, ?, 'acordo', NULL, NULL, 1, ?, ?, ?)")
    .run(cid, Number(invoiceId), String(text).slice(0, 600), userId, now());
}

/** Dá baixa (paga). Opcionalmente emite o recibo do saldo. A cobrança ligada no Financeiro também fica paga. */
export function markPaid(cid, actor, id, b = {}) {
  const u = issuer(actor);
  const x = invoiceRow(cid, id, scopeOf(actor, cid));
  if (x.status !== 'emitida') throw new ValidationError('SITUACAO', x.status === 'paga' ? 'Esta fatura já está paga' : 'Fatura cancelada não recebe baixa');
  const paidAt = dateField(b.paid_at, 'DATA', 'Data do pagamento') || today();
  const method = opt(b.method, 20);
  if (method && !METHODS[method]) throw new ValidationError('FORMA', 'Forma de pagamento inválida');
  const balance = Math.max(0, x.total_cents - receivedOf(x.id));
  let receiptId = null;
  db.transaction(() => {
    if (truthy(b.receipt) && balance > 0) {
      receiptId = insertReceipt(cid, u, {
        entity: entityById(cid, x.entity_id), invoice: x, payer_name: x.customer_name, payer_doc: x.customer_doc, amount: balance, paid_at: paidAt, method,
        description: `pagamento da Fatura nº ${x.number}`, unit: x.unit_id ?? null,
      });
    }
    db.prepare("UPDATE invoices SET status = 'paga', paid_at = ?, paid_method = ?, paid_by = ?, paid_receipt_id = ?, updated_at = ? WHERE id = ?").run(paidAt, method, u.id, receiptId, now(), x.id);
    if (x.fin_entry_id) {
      const fin = db.prepare('SELECT status, received_cents FROM fin_entries WHERE id = ? AND company_id = ?').get(x.fin_entry_id, cid);
      // 122: o recibo parcial já está em received_cents; o "pago agora" é o resto (o pago total fica = total da fatura)
      if (fin?.status === 'aberto') updateEntry(cid, actor, x.fin_entry_id, { status: 'pago', paid_at: paidAt, paid: (Math.max(0, x.total_cents - Number(fin.received_cents || 0)) / 100).toFixed(2), method: method || undefined });
    }
    if (ext?.onPaid) ext.onPaid(cid, actor, x, { paidAt, method }); // 168: parcelas em aberto ficam pagas
    audit(cid, who(u), 'faturamento.fatura_paga', 'invoice', x.id, { numero: x.number, pago_em: paidAt, forma: method, recibo: receiptId });
  })();
  publicarFaturaPaga(cid, x.id, 'manual');
  return { ...invoiceDetail(cid, actor, x.id), receipt_id: receiptId };
}

/**
 * BAIXA AUTOMÁTICA PELO GATEWAY (077, src/pagamentos): registro de um fato bancário (o webhook autenticado do
 * gateway avisou que o dinheiro chegou), não uma aprovação. Faz o mesmo que a baixa manual: emite o recibo do saldo
 * (numeração normal do CNPJ), marca a fatura paga e a cobrança do Financeiro como paga. Quem chama já está numa
 * transação e já conferiu o token do webhook. Só baixa se a fatura ainda estiver "emitida" e o valor pago for o saldo;
 * senão devolve { ok: false, motivo } e nada muda (o módulo de pagamentos manda para conciliação humana).
 * gw = { provider: 'asaas', charge_id }.
 */
export function registrarPagamentoGateway(cid, invoiceId, { paidAt, method, amountCents, gw }) {
  const x = db.prepare('SELECT * FROM invoices WHERE id = ? AND company_id = ?').get(Number(invoiceId), cid);
  if (!x) return { ok: false, motivo: 'fatura_nao_encontrada' };
  if (x.status !== 'emitida') return { ok: false, motivo: x.status === 'paga' ? 'fatura_ja_paga' : 'fatura_cancelada' };
  const balance = Math.max(0, x.total_cents - receivedOf(x.id));
  if (Number(amountCents) !== balance) return { ok: false, motivo: 'valor_diferente_do_saldo', saldo_cents: balance };
  const actor = { type: 'gateway', id: String(gw?.provider || 'gateway').slice(0, 30) };
  const paid = isoDate(paidAt) || today();
  const m = METHODS[method] ? method : null;
  const receiptId = balance > 0 ? insertReceipt(cid, actor, {
    entity: entityById(cid, x.entity_id), invoice: x, payer_name: x.customer_name, payer_doc: x.customer_doc, amount: balance, paid_at: paid, method: m,
    description: `pagamento da Fatura nº ${x.number}`, unit: x.unit_id ?? null,
  }) : null;
  db.prepare("UPDATE invoices SET status = 'paga', paid_at = ?, paid_method = ?, paid_by = NULL, paid_receipt_id = ?, updated_at = ? WHERE id = ?").run(paid, m, receiptId, now(), x.id);
  if (x.fin_entry_id) {
    const r = db.prepare("UPDATE fin_entries SET status = 'pago', paid_at = ?, paid_cents = ?, method = COALESCE(?, method), updated_at = ? WHERE id = ? AND company_id = ? AND status = 'aberto'")
      .run(paid, x.total_cents, m, now(), x.fin_entry_id, cid);
    if (r.changes) audit(cid, actor, 'financeiro.alterado', 'fin_entry', x.fin_entry_id, { fields: ['status', 'paid_at', 'paid_cents'], status: 'pago', origem: 'gateway' });
  }
  if (ext?.onPaid) ext.onPaid(cid, actor, x, { paidAt: paid, method: m }); // 168: parcelas
  audit(cid, actor, 'faturamento.fatura_paga', 'invoice', x.id, { numero: x.number, pago_em: paid, forma: m, recibo: receiptId, gateway: actor.id, cobranca: gw?.charge_id ?? null });
  // 106: quem chama está numa transação; se ela for desfeita, os eventos (enfileirados no mesmo banco) também são
  publicarFaturaPaga(cid, x.id, 'gateway');
  if (x.fin_entry_id) publicarCobrancaPaga(cid, x.fin_entry_id);
  return { ok: true, receipt_id: receiptId };
}

/** 106: evento fatura.paga (sem dado pessoal nos dados; contato só para destinos com "incluir contato"). */
function publicarFaturaPaga(cid, invoiceId, origem) {
  publicar(cid, 'fatura.paga', () => {
    const f = db.prepare('SELECT * FROM invoices WHERE id = ? AND company_id = ?').get(invoiceId, cid);
    if (!f) return null;
    return {
      dados: { fatura_id: f.id, numero: f.number, emissor_id: f.entity_id, total_centavos: f.total_cents, pago_em: f.paid_at, forma: f.paid_method || null, origem },
      contato: contatoDe(f.customer_name, f.customer_phone),
    };
  });
}

// ---------- estorno de baixa ----------
const tableExists = (name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
/** Recibo emitido junto com a baixa (coluna nova; para baixas antigas, o registro de auditoria da baixa). */
function baixaReceiptId(cid, x) {
  if (x.paid_receipt_id) return x.paid_receipt_id;
  const a = db.prepare("SELECT detail FROM audit_log WHERE company_id = ? AND action = 'faturamento.fatura_paga' AND entity = 'invoice' AND entity_id = ? ORDER BY id DESC LIMIT 1").get(cid, String(x.id));
  try { return Number(JSON.parse(a?.detail || '{}').recibo) || null; } catch { return null; }
}
/** Movimentações do Caixa (não estornadas) que deram baixa na cobrança ligada à fatura. */
function baixaMovements(cid, finId) {
  if (!finId || !tableExists('fin_movements')) return [];
  return db.prepare("SELECT id, account_id, amount_cents, date FROM fin_movements WHERE company_id = ? AND fin_entry_id = ? AND kind <> 'estorno' AND reversed_at IS NULL ORDER BY id").all(cid, finId);
}
/** Lançamentos contábeis (não estornados) da baixa da cobrança: a Contabilidade mostra como divergência. */
function contabilPendente(cid, finId, movementIds = []) {
  if (!finId || !tableExists('acc_entries')) return [];
  const keys = [`fin_baixa:${finId}`, ...movementIds.map((m) => `caixa_mov:${m}`)];
  return db.prepare(`SELECT id, number, status FROM acc_entries WHERE company_id = ? AND source_key IN (${keys.map(() => '?').join(',')}) AND status IN ('rascunho','lancado') AND reversed_at IS NULL`).all(cid, ...keys)
    .map((e) => ({ id: e.id, code: `LC-${String(e.number).padStart(6, '0')}`, status: e.status, action: e.status === 'rascunho' ? 'Descarte o rascunho na Contabilidade' : 'Estorne o lançamento na Contabilidade' }));
}

/**
 * ESTORNO DA BAIXA: desfaz o "paga" de uma fatura, com motivo. Nada é apagado nem editado para trás:
 *  - o recibo emitido na baixa fica "estornado" (o número continua dele e não volta para a fila); com
 *    b.todos_recibos, os recibos parciais ativos também;
 *  - a fatura volta a "emitida" (a receber); a baixa desfeita fica guardada em invoice_reversals;
 *  - a cobrança do Financeiro volta a ficar em aberto. Se a baixa tinha entrado numa conta do Caixa, cada
 *    movimentação recebe o ESTORNO (movimentação inversa) pelo próprio Caixa (reverseMovement), o que exige
 *    também financeiro.editar;
 *  - lançamento contábil já gerado da baixa aparece na Contabilidade como divergência (estorno humano).
 */
export function reverseBaixa(cid, actor, id, b = {}) {
  const u = issuer(actor);
  const x = invoiceRow(cid, id, scopeOf(actor, cid));
  const why = txt(b.reason, 500);
  if (why.length < 5) throw new ValidationError('MOTIVO', 'Informe o motivo do estorno (pelo menos 5 letras)');
  if (x.status !== 'paga') throw new ValidationError('SITUACAO', x.status === 'cancelada' ? 'Fatura cancelada não tem baixa para estornar' : 'Só se estorna a baixa de uma fatura paga');
  const fin = x.fin_entry_id ? db.prepare('SELECT id, status FROM fin_entries WHERE id = ? AND company_id = ?').get(x.fin_entry_id, cid) : null;
  const movs = baixaMovements(cid, fin?.id);
  if (ext?.beforeReverse) ext.beforeReverse(cid, actor, x); // 168: parcela baixada com conta do Caixa: estorno pelo Financeiro
  if (movs.length && !can(actor, 'financeiro.editar')) {
    throw new PermissionError('A baixa desta fatura entrou numa conta do Caixa: o estorno também lança a contrapartida no Caixa e precisa da permissão "' + nomeDaPermissao('financeiro.editar') + '". Peça a quem cuida do financeiro.');
  }
  const recIds = new Set();
  const baixaRec = baixaReceiptId(cid, x);
  if (baixaRec) recIds.add(baixaRec);
  if (truthy(b.todos_recibos)) for (const r of db.prepare("SELECT id FROM receipts WHERE invoice_id = ? AND status = 'emitido'").all(x.id)) recIds.add(r.id);
  const receipts = [...recIds].map((rid) => db.prepare("SELECT id, number, status FROM receipts WHERE id = ? AND invoice_id = ? AND company_id = ?").get(rid, x.id, cid)).filter((r) => r && r.status === 'emitido');
  const t = now();
  let revId;
  const created = [];
  let finAction = fin ? 'ja_aberta' : 'sem_cobranca';
  db.transaction(() => {
    revId = Number(db.prepare(`INSERT INTO invoice_reversals (company_id, invoice_id, paid_at, paid_method, paid_by, reason, receipts_json, fin_entry_id, fin_action, movements_json, user_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`).run(cid, x.id, x.paid_at, x.paid_method, x.paid_by, why, JSON.stringify(receipts.map((r) => r.id)), fin?.id ?? null, u.id, t).lastInsertRowid);
    for (const r of receipts) {
      db.prepare("UPDATE receipts SET status = 'estornado', cancel_reason = ?, cancelled_by = ?, cancelled_at = ?, reversal_id = ? WHERE id = ?")
        .run(`Estorno da baixa da Fatura nº ${x.number}: ${why}`.slice(0, 500), u.id, t, revId, r.id);
      audit(cid, who(u), 'faturamento.recibo_estornado', 'receipt', r.id, { numero: r.number, entity_id: x.entity_id, fatura: x.id, estorno: revId });
    }
    db.prepare("UPDATE invoices SET status = 'emitida', paid_at = NULL, paid_method = NULL, paid_by = NULL, paid_receipt_id = NULL, updated_at = ? WHERE id = ?").run(t, x.id);
    if (fin) {
      for (const m of movs) {
        const res = reverseMovement(cid, actor, m.id, { reason: `Estorno da baixa da Fatura nº ${x.number}: ${why}`.slice(0, 300) });
        created.push({ original: m.id, estorno: res.reversals[0]?.id ?? null, valor_cents: m.amount_cents });
      }
      const now2 = db.prepare('SELECT status FROM fin_entries WHERE id = ?').get(fin.id);
      if (now2?.status === 'pago') updateEntry(cid, actor, fin.id, { status: 'aberto' });
      if (fin.status === 'pago') finAction = 'reaberta';
    }
    if (ext?.onReverse) { const fa = ext.onReverse(cid, actor, x, why); if (fa) finAction = fa; } // 168: parcelas reabertas
    db.prepare('UPDATE invoice_reversals SET fin_action = ?, movements_json = ? WHERE id = ?').run(finAction, JSON.stringify(created), revId);
    syncFinReceived(cid, x, u); // 122: recibos parciais que continuam ativos voltam a abater o saldo da cobrança
    db.prepare("INSERT INTO invoice_events (company_id, invoice_id, kind, channel, destination, ok, detail, user_id, created_at) VALUES (?, ?, 'estorno', NULL, NULL, 1, ?, ?, ?)")
      .run(cid, x.id, `Baixa de ${brDate(x.paid_at)} estornada: ${why}`.slice(0, 600), u.id, t);
    audit(cid, who(u), 'faturamento.baixa_estornada', 'invoice', x.id, {
      numero: x.number, entity_id: x.entity_id, motivo: why, baixa_de: x.paid_at, recibos: receipts.map((r) => r.number), cobranca: fin?.id ?? null, cobranca_situacao: finAction, caixa_estornos: created.map((c) => c.estorno),
    });
  })();
  return {
    ...invoiceDetail(cid, actor, x.id),
    reversal_id: revId, receipts_reversed: receipts.map((r) => r.number), fin_action: finAction, caixa_reversals: created,
    contabil_pendente: contabilPendente(cid, fin?.id, movs.map((m) => m.id)),
  };
}

// ---------- 122: baixa / estorno feitos no Financeiro, na conciliação do extrato ou no Caixa refletem na fatura ----------
/** Recibos ativos da fatura → received_cents da cobrança ligada (só enquanto ela está em aberto). */
function syncFinReceived(cid, x, u = null) {
  if (!x?.fin_entry_id) return;
  const fin = db.prepare('SELECT id, status, amount_cents, received_cents FROM fin_entries WHERE id = ? AND company_id = ?').get(x.fin_entry_id, cid);
  if (!fin || fin.status !== 'aberto') return;
  const rec = Math.min(receivedOf(x.id), fin.amount_cents) || null;
  if ((fin.received_cents || null) === rec) return;
  db.prepare('UPDATE fin_entries SET received_cents = ?, updated_at = ? WHERE id = ?').run(rec, now(), fin.id);
  audit(cid, u ? who(u) : { type: 'system', id: 'faturamento' }, 'financeiro.alterado', 'fin_entry', fin.id, { fields: ['received_cents'], recebido_cents: rec ?? 0, origem: 'faturamento', fatura: x.id });
}
const actorOf = (actor) => { const uid = actor?.type === 'user' ? actor.user?.id ?? null : null; return { uid, who: uid ? { type: 'user', id: uid } : { type: 'system', id: 'financeiro' } }; };
addEntryHook({
  // a cobrança de fatura só se baixa INTEIRA fora do faturamento; parte do valor = recibo parcial na fatura
  before(cid, actor, cur, set) {
    if (set.status !== 'pago' || cur.status === 'pago') return;
    const x = db.prepare("SELECT id, number, total_cents FROM invoices WHERE company_id = ? AND fin_entry_id = ? AND status = 'emitida'").get(cid, cur.id);
    if (x && Number(set.paid_cents || 0) < x.total_cents) {
      throw Object.assign(new Error(`Esta cobrança é da Fatura nº ${x.number}: para receber só uma parte, emita o recibo parcial no 🧾 Faturamento (saldo ${brl(x.total_cents - Number(cur.received_cents || 0))})`), { code: 'E_DE_FATURA', status: 409 });
    }
  },
  after(cid, actor, cur, set) {
    if (set.status === 'pago' && cur.status !== 'pago') {
      const x = db.prepare("SELECT * FROM invoices WHERE company_id = ? AND fin_entry_id = ? AND status = 'emitida'").get(cid, cur.id);
      if (!x) return; // sem fatura, ou a própria baixa da fatura (já "paga") chamou o Financeiro: nada a fazer (uma vez só)
      const paidAt = set.paid_at || today();
      const m = METHODS[set.method] ? set.method : METHODS[cur.method] ? cur.method : null;
      const a = actorOf(actor);
      const r = db.prepare("UPDATE invoices SET status = 'paga', paid_at = ?, paid_method = ?, paid_by = ?, paid_receipt_id = NULL, updated_at = ? WHERE id = ? AND status = 'emitida'").run(paidAt, m, a.uid, now(), x.id);
      if (!r.changes) return;
      audit(cid, a.who, 'faturamento.fatura_paga', 'invoice', x.id, { numero: x.number, pago_em: paidAt, forma: m, recibo: null, origem: 'financeiro', cobranca: cur.id });
      publicarFaturaPaga(cid, x.id, 'financeiro');
      return;
    }
    if (cur.status === 'pago' && set.status === 'aberto') {
      const x = db.prepare("SELECT * FROM invoices WHERE company_id = ? AND fin_entry_id = ? AND status = 'paga'").get(cid, cur.id);
      if (!x) return; // o estorno da baixa pelo Faturamento já devolveu a fatura a "emitida"
      const a = actorOf(actor);
      const t = now();
      const why = 'Baixa da cobrança desfeita no Financeiro/Caixa';
      const recId = baixaReceiptId(cid, x);
      const rec = recId ? db.prepare("SELECT id, number FROM receipts WHERE id = ? AND invoice_id = ? AND company_id = ? AND status = 'emitido'").get(recId, x.id, cid) : null;
      const revId = Number(db.prepare(`INSERT INTO invoice_reversals (company_id, invoice_id, paid_at, paid_method, paid_by, reason, receipts_json, fin_entry_id, fin_action, movements_json, user_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'reaberta', '[]', ?, ?)`).run(cid, x.id, x.paid_at, x.paid_method, x.paid_by, why, JSON.stringify(rec ? [rec.id] : []), cur.id, a.uid, t).lastInsertRowid);
      if (rec) {
        db.prepare("UPDATE receipts SET status = 'estornado', cancel_reason = ?, cancelled_by = ?, cancelled_at = ?, reversal_id = ? WHERE id = ?").run(`${why} (Fatura nº ${x.number})`.slice(0, 500), a.uid, t, revId, rec.id);
        audit(cid, a.who, 'faturamento.recibo_estornado', 'receipt', rec.id, { numero: rec.number, entity_id: x.entity_id, fatura: x.id, estorno: revId });
      }
      db.prepare("UPDATE invoices SET status = 'emitida', paid_at = NULL, paid_method = NULL, paid_by = NULL, paid_receipt_id = NULL, updated_at = ? WHERE id = ?").run(t, x.id);
      db.prepare("INSERT INTO invoice_events (company_id, invoice_id, kind, channel, destination, ok, detail, user_id, created_at) VALUES (?, ?, 'estorno', NULL, NULL, 1, ?, ?, ?)")
        .run(cid, x.id, `Baixa de ${brDate(x.paid_at)} estornada: ${why}`.slice(0, 600), a.uid, t);
      audit(cid, a.who, 'faturamento.baixa_estornada', 'invoice', x.id, { numero: x.number, entity_id: x.entity_id, motivo: why, baixa_de: x.paid_at, recibos: rec ? [rec.number] : [], cobranca: cur.id, cobranca_situacao: 'reaberta', origem: 'financeiro' });
      // a cobrança já está "aberto" neste ponto (mesma transação): recibos parciais ativos voltam a abater o saldo
      db.prepare('UPDATE fin_entries SET received_cents = ? WHERE id = ?').run(Math.min(receivedOf(x.id), cur.amount_cents) || null, cur.id);
    }
  },
});

// ---------- recibos ----------
function insertReceipt(cid, u, { entity, invoice = null, payer_name, payer_doc, amount, paid_at, method, description, unit = null }) {
  const number = takeNumber(cid, 'receipt', entity.id);
  const data = {
    empresa: entitySnap(entity),
    recibo: { numero: number, pagador: payer_name, pagador_doc: payer_doc || null, valor_cents: amount, data: paid_at, forma: method ? METHODS[method] : null, descricao: description, fatura: invoice?.number || null },
  };
  const html = receiptHtml(data);
  const id = Number(db.prepare(`INSERT INTO receipts (company_id, entity_id, number, invoice_id, payer_name, payer_doc, amount_cents, paid_at, method, description, status, html, sha256, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'emitido', ?, ?, ?, ?)`)
    .run(cid, entity.id, number, invoice?.id || null, payer_name, payer_doc || null, amount, paid_at, method || null, description, html, sha(html), u.type === 'gateway' ? null : u.id, now()).lastInsertRowid);
  setUnit('receipts', id, unit);
  // 077: na baixa automática pelo gateway (src/pagamentos) quem "emite" é o gateway, não uma pessoa
  audit(cid, u.type === 'gateway' ? u : who(u), 'faturamento.recibo_emitido', 'receipt', id, { entity_id: entity.id, numero: number, valor_cents: amount, fatura: invoice?.id || null });
  return id;
}

/** Recibo avulso (b.invoice_id vazio) ou de uma fatura (valor até o saldo). */
export function issueReceipt(cid, actor, b = {}) {
  const u = issuer(actor);
  const paidAt = dateField(b.paid_at, 'DATA', 'Data do pagamento') || today();
  const method = opt(b.method, 20);
  if (method && !METHODS[method]) throw new ValidationError('FORMA', 'Forma de pagamento inválida');
  const amount = money(b.amount, 'Valor');
  if (!amount || amount <= 0) throw new ValidationError('VALOR', 'Informe o valor recebido');
  let id;
  const sc = scopeOf(actor, cid);
  if (b.invoice_id) {
    const x = invoiceRow(cid, b.invoice_id, sc);
    if (x.status === 'cancelada') throw new ValidationError('SITUACAO', 'Fatura cancelada não recebe recibo');
    const balance = Math.max(0, x.total_cents - receivedOf(x.id));
    if (amount > balance) throw new ValidationError('VALOR_ACIMA', `O valor passa do saldo da fatura (${brl(balance)})`);
    const description = txt(b.description, 300) || `pagamento ${amount < balance ? 'parcial ' : ''}da Fatura nº ${x.number}`;
    id = db.transaction(() => {
      const rid = insertReceipt(cid, u, { entity: entityById(cid, x.entity_id), invoice: x, payer_name: txt(b.payer_name, 160) || x.customer_name, payer_doc: x.customer_doc, amount, paid_at: paidAt, method, description, unit: x.unit_id ?? null });
      syncFinReceived(cid, x, u); // 122: o recibo parcial abate o saldo da cobrança ligada no Financeiro
      return rid;
    })();
  } else {
    const e = issuingEntity(cid, b.entity_id);
    const payer = txt(b.payer_name, 160);
    if (!payer) throw new ValidationError('PAGADOR', 'Informe quem pagou');
    let doc = null;
    if (onlyDigits(b.payer_doc)) { doc = docOf(b.payer_doc); if (!doc) throw new ValidationError('DOCUMENTO', 'CPF ou CNPJ do pagador inválido'); }
    const description = txt(b.description, 300);
    if (!description) throw new ValidationError('DESCRICAO', 'Informe a que se refere o pagamento');
    const unit = recordUnitFor(cid, actor, b.unit_id, { creating: true, label: 'o recibo' }); // 072
    id = db.transaction(() => insertReceipt(cid, u, { entity: e, payer_name: payer, payer_doc: doc, amount, paid_at: paidAt, method, description, unit }))();
  }
  return receiptDetail(cid, actor, id);
}

function receiptRow(cid, id, scope = null) {
  const r = db.prepare('SELECT r.*, e.razao AS entity_razao, e.fantasia AS entity_fantasia, e.cnpj AS entity_cnpj, i.number AS invoice_number FROM receipts r JOIN legal_entities e ON e.id = r.entity_id LEFT JOIN invoices i ON i.id = r.invoice_id WHERE r.id = ? AND r.company_id = ?').get(Number(id), cid);
  if (!r || (scope && !unitInScope(scope, receiptUnitId(cid, r)))) throw notFound('Recibo não encontrado');
  return r;
}
const receiptOut = (r) => ({ ...r, html: undefined, status_label: RECEIPT_STATUS[r.status], method_label: r.method ? METHODS[r.method] || r.method : null });
export function receiptDetail(cid, actor, id) {
  viewer(actor);
  const r = receiptRow(cid, id, scopeOf(actor, cid));
  return { ...receiptOut(r), intact: sha(r.html) === r.sha256 };
}

export function listReceipts(cid, actor, f = {}) {
  viewer(actor);
  const where = ['r.company_id = ?'];
  const args = [cid];
  const uc = unitClause(scopeOf(actor, cid), RECEIPT_UNIT_SQL('r'));
  if (uc.sql) { where.push(uc.sql.replace(/^ AND /, '')); args.push(...uc.args); }
  if (f.entity_id) { where.push('r.entity_id = ?'); args.push(Number(f.entity_id)); }
  if (RECEIPT_STATUS[f.status]) { where.push('r.status = ?'); args.push(f.status); }
  if (f.from) { const d = isoDate(f.from); if (d) { where.push('r.paid_at >= ?'); args.push(d); } }
  if (f.to) { const d = isoDate(f.to); if (d) { where.push('r.paid_at <= ?'); args.push(d); } }
  const q = txt(f.q, 80);
  if (q) {
    where.push(`(r.payer_name LIKE ? OR r.description LIKE ? OR instr(crm_norm(r.payer_name), ?) > 0 ${/^\d+$/.test(q) ? 'OR r.number = ? OR r.payer_doc LIKE ?' : ''})`); // 219: nome sem acento
    args.push(`%${q}%`, `%${q}%`, semAcento(q));
    if (/^\d+$/.test(q)) args.push(Number(q), `%${q}%`);
  }
  const rows = comTeto(`SELECT r.*, e.razao AS entity_razao, e.fantasia AS entity_fantasia, e.cnpj AS entity_cnpj, i.number AS invoice_number FROM receipts r JOIN legal_entities e ON e.id = r.entity_id LEFT JOIN invoices i ON i.id = r.invoice_id
    WHERE ${where.join(' AND ')} ORDER BY r.paid_at DESC, r.id DESC`, args, 500); // 219 (P-215a): a rota informa total/limite/cortada
  return levarTeto(rows, rows.map(receiptOut));
}

/** Cancela o recibo (o número continua dele). Não muda a situação da fatura: se ela já tinha baixa, confira a fatura. */
export function cancelReceipt(cid, actor, id, reason) {
  const u = issuer(actor);
  const r = receiptRow(cid, id, scopeOf(actor, cid));
  const why = txt(reason, 500);
  if (why.length < 5) throw new ValidationError('MOTIVO', 'Informe o motivo do cancelamento (pelo menos 5 letras)');
  if (r.status === 'cancelado') throw new ValidationError('JA_CANCELADO', 'Este recibo já está cancelado');
  if (r.status === 'estornado') throw new ValidationError('JA_ESTORNADO', 'Este recibo foi estornado junto com a baixa da fatura');
  db.transaction(() => {
    db.prepare("UPDATE receipts SET status = 'cancelado', cancel_reason = ?, cancelled_by = ?, cancelled_at = ? WHERE id = ?").run(why, u.id, now(), r.id);
    if (r.invoice_id) syncFinReceived(cid, db.prepare('SELECT * FROM invoices WHERE id = ? AND company_id = ?').get(r.invoice_id, cid), u); // 122
  })();
  audit(cid, who(u), 'faturamento.recibo_cancelado', 'receipt', r.id, { numero: r.number, entity_id: r.entity_id, motivo: why });
  return receiptDetail(cid, actor, r.id);
}

// ---------- notas fiscais (registro da nota já emitida fora do sistema) ----------
function sniffNfFile(buf) {
  const pdf = sniffMime(buf);
  if (pdf === 'application/pdf') return 'application/pdf';
  let s = buf.subarray(0, 64).toString('utf8');
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  s = s.trimStart();
  if (s.startsWith('<?xml') || s.startsWith('<')) return 'application/xml';
  return null;
}
function storeNfFile(file) {
  if (!file?.buffer?.length) return null;
  if (file.buffer.length > MAX_FILE) throw new ValidationError('ARQUIVO_GRANDE', 'O arquivo passa de 5 MB');
  const mime = sniffNfFile(file.buffer);
  if (!mime) throw new ValidationError('ARQUIVO_INVALIDO', 'Envie a nota em PDF ou XML');
  fs.mkdirSync(DIR, { recursive: true });
  const name = `${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `faturamento:${name}`));
  return { file: name, file_name: txt(file.originalname, 120) || (mime === 'application/pdf' ? 'nota-fiscal.pdf' : 'nota-fiscal.xml'), mime, size: file.buffer.length };
}

export function registerNf(cid, actor, invoiceId, b = {}, file = null) {
  const u = issuer(actor);
  const x = invoiceRow(cid, invoiceId, scopeOf(actor, cid));
  if (x.status === 'cancelada') throw new ValidationError('SITUACAO', 'Fatura cancelada não recebe nota fiscal');
  const number = txt(b.number, 30);
  if (!number) throw new ValidationError('NUMERO', 'Informe o número da nota fiscal');
  const serie = txt(b.serie, 10);
  const issued = dateField(b.issued_at, 'DATA', 'Data de emissão da nota', true);
  const code = opt(b.verification_code, 120);
  const amount = b.amount === undefined || b.amount === '' ? x.total_cents : money(b.amount, 'Valor da nota');
  if (!amount || amount <= 0) throw new ValidationError('VALOR', 'Informe o valor da nota');
  if (db.prepare('SELECT 1 FROM invoice_nfs WHERE entity_id = ? AND number = ? AND serie = ? AND voided_at IS NULL').get(x.entity_id, number, serie)) {
    throw new ValidationError('NF_REPETIDA', 'Esta nota fiscal já está registrada neste CNPJ');
  }
  const f = storeNfFile(file);
  const id = Number(db.prepare(`INSERT INTO invoice_nfs (company_id, entity_id, invoice_id, number, serie, issued_at, verification_code, amount_cents, file, file_name, mime, size, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(cid, x.entity_id, x.id, number, serie, issued, code, amount, f?.file ?? null, f?.file_name ?? null, f?.mime ?? null, f?.size ?? null, u.id, now()).lastInsertRowid);
  audit(cid, who(u), 'faturamento.nf_registrada', 'invoice_nf', id, { fatura: x.id, numero: number, serie, valor_cents: amount, arquivo: !!f });
  return invoiceDetail(cid, actor, x.id);
}

function nfRow(cid, nfId, scope = null) {
  const n = db.prepare('SELECT * FROM invoice_nfs WHERE id = ? AND company_id = ?').get(Number(nfId), cid);
  if (!n) throw notFound('Nota fiscal não encontrada');
  if (scope) { try { invoiceRow(cid, n.invoice_id, scope); } catch { throw notFound('Nota fiscal não encontrada'); } }
  return n;
}
/** Anula um registro feito por engano (não apaga; a nota em si é cancelada na prefeitura). */
export function voidNf(cid, actor, nfId, reason) {
  const u = issuer(actor);
  const n = nfRow(cid, nfId, scopeOf(actor, cid));
  const why = txt(reason, 500);
  if (why.length < 5) throw new ValidationError('MOTIVO', 'Informe o motivo (pelo menos 5 letras)');
  if (n.voided_at) throw new ValidationError('JA_ANULADA', 'Este registro já foi anulado');
  db.prepare('UPDATE invoice_nfs SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?').run(now(), u.id, why, n.id);
  audit(cid, who(u), 'faturamento.nf_anulada', 'invoice_nf', n.id, { fatura: n.invoice_id, numero: n.number, motivo: why });
  return invoiceDetail(cid, actor, n.invoice_id);
}
export function readNfFile(cid, actor, nfId) {
  const u = viewer(actor);
  const n = nfRow(cid, nfId, scopeOf(actor, cid));
  if (!n.file) throw notFound('Este registro não tem arquivo');
  const full = path.join(DIR, path.basename(n.file));
  if (!fs.existsSync(full)) throw notFound('Arquivo não encontrado');
  audit(cid, who(u), 'faturamento.nf_baixada', 'invoice_nf', n.id, null);
  return { buffer: decrypt(fs.readFileSync(full), `faturamento:${n.file}`), name: n.file_name, mime: n.mime };
}

// ---------- páginas para imprimir ----------
export function invoicePrintPage(cid, actor, id) {
  const u = viewer(actor);
  const x = invoiceRow(cid, id, scopeOf(actor, cid));
  const d = decorate(x);
  audit(cid, who(u), 'faturamento.fatura_impressa', 'invoice', x.id, { numero: x.number });
  if (ext?.onPrint) ext.onPrint(cid, x, u); // 168: marca "impressa"
  const warn = x.status === 'cancelada' ? `CANCELADA — ${esc(x.cancel_reason || '')}` : x.status === 'paga' ? `PAGA em ${esc(brDate(x.paid_at))}` : d.overdue ? 'VENCIDA' : 'A RECEBER';
  return page('fatura', x, { banner: `<div class="ft-bar">${botaoImprimir()}<span>Fatura nº ${esc(x.number)}</span><span class="${x.status === 'cancelada' ? 'ft-warn' : ''}">${warn}</span></div>` });
}
export function receiptPrintPage(cid, actor, id) {
  const u = viewer(actor);
  const r = receiptRow(cid, id, scopeOf(actor, cid));
  audit(cid, who(u), 'faturamento.recibo_impresso', 'receipt', r.id, { numero: r.number });
  const warn = r.status === 'cancelado' ? `<span class="ft-warn">CANCELADO — ${esc(r.cancel_reason || '')}</span>` : '';
  return page('recibo', r, { banner: `<div class="ft-bar">${botaoImprimir()}<span>Recibo nº ${esc(r.number)}</span>${warn}</div>` });
}

/** Página da fatura/recibo para o cliente na Minha conta (M19). Quem chama já conferiu que o documento é do cliente e está visível. */
export function publicPrintPage(cid, kind, id) {
  if (kind === 'fatura') {
    const x = invoiceRow(cid, id);
    return page('fatura', x, { banner: `<div class="ft-bar">${botaoImprimir()}<span>Fatura nº ${esc(x.number)}</span></div>` });
  }
  const r = receiptRow(cid, id);
  return page('recibo', r, { banner: `<div class="ft-bar">${botaoImprimir()}<span>Recibo nº ${esc(r.number)}</span></div>` });
}

// ---------- histórico da fatura ----------
const HISTORY_ACTIONS = {
  'faturamento.fatura_emitida': () => 'Fatura emitida',
  'faturamento.fatura_paga': (d) => `Baixa: paga em ${brDate(d.pago_em)}${d.forma ? ` (${METHODS[d.forma] || d.forma})` : ''}${d.recibo ? ' · recibo emitido' : ''}${d.origem === 'financeiro' ? ' · pela baixa da cobrança no Financeiro/Caixa' : ''}`,
  'faturamento.fatura_cancelada': (d) => `Fatura cancelada: ${d.motivo || ''}`,
  'faturamento.fatura_vista_link': () => 'O cliente abriu o link da fatura',
};
/** Linha do tempo: emissão, baixa e cancelamento (registro de auditoria) + envios e estornos (invoice_events). */
export function invoiceHistory(cid, invoiceId) {
  const fromAudit = db.prepare(`SELECT a.action, a.detail, a.at, a.actor_type, u.name AS user_name FROM audit_log a LEFT JOIN users u ON a.actor_type = 'user' AND u.id = CAST(a.actor_id AS INTEGER)
    WHERE a.company_id = ? AND a.entity = 'invoice' AND a.entity_id = ? AND a.action IN (${Object.keys(HISTORY_ACTIONS).map(() => '?').join(',')}) ORDER BY a.id`).all(cid, String(invoiceId), ...Object.keys(HISTORY_ACTIONS))
    .map((a) => { let d = {}; try { d = JSON.parse(a.detail || '{}'); } catch { /* segue */ } return { at: a.at, kind: a.action.replace('faturamento.', ''), text: HISTORY_ACTIONS[a.action](d), user_name: a.user_name || (a.actor_type === 'user' ? null : a.actor_type === 'gateway' ? 'baixa automática (gateway)' : 'cliente'), ok: 1 }; });
  const evs = db.prepare('SELECT e.*, u.name AS user_name FROM invoice_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.invoice_id = ? AND e.company_id = ? ORDER BY e.id').all(invoiceId, cid)
    .map((e) => ({ at: e.created_at, kind: e.kind === 'envio' ? `envio_${e.channel}` : e.kind, text: e.kind === 'envio' ? `${e.ok ? 'Enviada' : 'Envio FALHOU'} por ${e.channel === 'email' ? 'e-mail' : 'WhatsApp'} para ${e.destination}${e.detail ? ` — ${e.detail}` : ''}` : e.detail, user_name: e.user_name, ok: e.ok, channel: e.channel }));
  return [...fromAudit, ...evs].sort((p, q) => p.at - q.at);
}

// ---------- envio da fatura ao cliente (WhatsApp / e-mail) ----------
const hashToken = (t) => sha(`fatura-link:${t}`);
/** Cria o link próprio da fatura para o cliente (o token só existe na mensagem; no banco fica o hash). */
function createLink(cid, u, invoiceId, days = LINK_DAYS) {
  const token = crypto.randomBytes(24).toString('base64url');
  const t = now();
  const id = Number(db.prepare('INSERT INTO invoice_links (company_id, invoice_id, token_hash, expires_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(cid, invoiceId, hashToken(token), t + days * 86400, u.id, t).lastInsertRowid);
  return { id, token, expires_at: t + days * 86400 };
}
const brDay = (ts) => today(ts * 1000).split('-').reverse().join('/');
/** Texto da mensagem (WhatsApp e e-mail). Sem Pix nem boleto (P-05). */
export function invoiceMessage(x, url, expiresAt) {
  const emp = x.entity_fantasia || x.entity_razao;
  const situacao = x.status === 'paga' ? `Situação: *paga* em ${brDate(x.paid_at)}.` : `Valor: *${brl(x.total_cents)}* · vencimento *${brDate(x.due_date)}*.`;
  return [
    `Olá, ${x.customer_name}! Segue a *Fatura nº ${x.number}* da ${emp}.`,
    situacao,
    `Para ver, imprimir ou salvar em PDF: ${url}`,
    `(Link válido até ${brDay(expiresAt)}.)`,
    'Esta fatura é um documento de cobrança: não é nota fiscal nem recibo. Dúvidas? É só responder esta mensagem.',
  ].join('\n');
}
const maskPhone = (p) => { const d = onlyDigits(p); return d.length > 4 ? `…${d.slice(-4)}` : '…'; };
const maskEmail = (e) => { const [a, dom] = String(e).split('@'); return `${a.slice(0, 1)}…@${dom || ''}`; };
function customerPhone(cid, x) {
  if (x.customer_phone) return x.customer_phone;
  if (x.customer_id) return db.prepare('SELECT phone FROM customers WHERE id = ? AND company_id = ?').get(x.customer_id, cid)?.phone || null;
  return null;
}
/** Sem envio configurado: erro claro, nada registrado como enviado. */
const notConfigured = (code, msg) => Object.assign(new ValidationError(code, msg), { status: 503 });

/**
 * ENVIO DA FATURA AO CLIENTE (ação humana, faturamento.emitir). channel: 'whatsapp' | 'email'.
 * Manda o link da página da fatura (a mesma página para imprimir, com validade). Usa o WhatsApp do sistema
 * (o mesmo envio dos avisos automáticos) ou o e-mail de saída (SMTP de Ajustes). Se o canal não estiver
 * configurado/conectado, devolve o erro e NÃO registra envio. Falha do provedor fica registrada como falha.
 * opts.sender: { connected(), check(phone), sendText|send(jid, text) }; opts.baseUrl: endereço público do painel.
 */
export async function sendInvoice(cid, actor, id, b = {}, opts = {}) {
  const u = issuer(actor);
  const x = invoiceRow(cid, id, scopeOf(actor, cid));
  if (x.status === 'cancelada') throw new ValidationError('SITUACAO', 'Fatura cancelada não é enviada ao cliente');
  const channel = b.channel === 'email' ? 'email' : b.channel === 'whatsapp' ? 'whatsapp' : null;
  if (!channel) throw new ValidationError('CANAL', 'Escolha WhatsApp ou e-mail');
  const base = String(opts.baseUrl || process.env.PUBLIC_URL || '').replace(/\/+$/, '');
  if (!base) throw new ValidationError('SEM_ENDERECO', 'Endereço público do sistema desconhecido');
  let dest, send;
  if (channel === 'whatsapp') {
    exigirWhatsappDaEmpresa(cid); // 172 (P-49): fatura de outra empresa não sai pelo WhatsApp da SAL
    const sender = opts.sender;
    if (!sender || !sender.connected?.()) throw notConfigured('WHATSAPP_DESCONECTADO', 'O WhatsApp do sistema não está conectado. A fatura NÃO foi enviada.');
    const phone = onlyDigits(b.to || customerPhone(cid, x));
    if (!phone || phone.length < 10) throw new ValidationError('SEM_WHATSAPP', 'Não achei o WhatsApp do cliente na fatura nem no cadastro. Informe o número.');
    const jid = await sender.check(phone);
    if (!jid) throw new ValidationError('SEM_WHATSAPP', 'Esse número não tem WhatsApp. A fatura NÃO foi enviada.');
    dest = phone;
    send = (text) => (sender.sendText || sender.send).call(sender, jid, text);
  } else {
    if (!mailConfigured()) throw notConfigured('EMAIL_DESLIGADO', 'O envio de e-mail não está configurado (Ajustes › Portal do site › E-mail). A fatura NÃO foi enviada.');
    const to = String(b.to || x.customer_email || '').trim().toLowerCase();
    if (!to) throw new ValidationError('SEM_EMAIL', 'A fatura não tem e-mail do cliente. Informe o e-mail.');
    if (!isEmail(to)) throw new ValidationError('EMAIL', 'E-mail inválido');
    dest = to;
    send = (text) => sendMail({ companyId: cid, emissor: [x.entity_razao, x.entity_fantasia], to, subject: `Fatura nº ${x.number} — ${x.entity_fantasia || x.entity_razao}`, text: text.replace(/\*/g, '') });
  }
  const link = createLink(cid, u, x.id);
  const url = `${base}/api/faturamento/publica/${link.token}`;
  const text = invoiceMessage(x, url, link.expires_at);
  const t = now();
  try {
    await send(text);
  } catch (err) {
    db.prepare('UPDATE invoice_links SET revoked_at = ? WHERE id = ?').run(now(), link.id);
    const msg = String(err?.message || err).slice(0, 300);
    db.prepare("INSERT INTO invoice_events (company_id, invoice_id, kind, channel, destination, ok, detail, user_id, created_at) VALUES (?, ?, 'envio', ?, ?, 0, ?, ?, ?)").run(cid, x.id, channel, dest, msg, u.id, t);
    audit(cid, who(u), 'faturamento.fatura_envio_falhou', 'invoice', x.id, { numero: x.number, canal: channel, destino: channel === 'email' ? maskEmail(dest) : maskPhone(dest) });
    throw Object.assign(new ValidationError(channel === 'email' ? 'EMAIL_FALHOU' : 'WHATSAPP_FALHOU', `A fatura NÃO foi enviada: ${msg}`), { status: 502 });
  }
  db.prepare("INSERT INTO invoice_events (company_id, invoice_id, kind, channel, destination, ok, detail, user_id, created_at) VALUES (?, ?, 'envio', ?, ?, 1, ?, ?, ?)")
    .run(cid, x.id, channel, dest, `link válido até ${brDay(link.expires_at)}`, u.id, t);
  audit(cid, who(u), 'faturamento.fatura_enviada', 'invoice', x.id, { numero: x.number, canal: channel, destino: channel === 'email' ? maskEmail(dest) : maskPhone(dest), link: link.id });
  return { ok: true, channel, to: dest, expires_at: link.expires_at, invoice: invoiceDetail(cid, actor, x.id) };
}

/** Revoga os links ativos da fatura (ex.: mandou para o número errado). */
export function revokeLinks(cid, actor, id) {
  const u = issuer(actor);
  const x = invoiceRow(cid, id, scopeOf(actor, cid));
  const n = db.prepare('UPDATE invoice_links SET revoked_at = ? WHERE invoice_id = ? AND company_id = ? AND revoked_at IS NULL AND expires_at > ?').run(now(), x.id, cid, now()).changes;
  audit(cid, who(u), 'faturamento.links_revogados', 'invoice', x.id, { numero: x.number, links: n });
  return { revoked: n, invoice: invoiceDetail(cid, actor, x.id) };
}

/** Página pública do link enviado ao cliente: a mesma página para imprimir. Link vencido, revogado ou fatura cancelada → aviso. */
export function linkPage(token) {
  const tk = String(token || '');
  const l = /^[A-Za-z0-9_-]{20,64}$/.test(tk) ? db.prepare('SELECT * FROM invoice_links WHERE token_hash = ?').get(hashToken(tk)) : null;
  const msgPage = (m) => Object.assign(new Error(m), { status: 404, page: `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Fatura</title><style>${PAGE_CSS}</style></head><body><main class="ft-page">${marcaHtml({ faixa: true })}<p>${esc(m)}</p></main></body></html>` });
  if (!l || l.revoked_at || l.expires_at < now()) throw msgPage('Este link de fatura não é válido ou venceu. Peça um novo link à empresa.');
  const x = invoiceRow(l.company_id, l.invoice_id);
  if (x.status === 'cancelada') throw msgPage(`A Fatura nº ${x.number} foi cancelada. Em caso de dúvida, fale com a empresa.`);
  const first = !l.views;
  db.prepare('UPDATE invoice_links SET views = views + 1, last_view_at = ? WHERE id = ?').run(now(), l.id);
  if (first) audit(l.company_id, { type: 'cliente_link', id: l.id }, 'faturamento.fatura_vista_link', 'invoice', x.id, { numero: x.number, link: l.id });
  const st = x.status === 'paga' ? `PAGA em ${esc(brDate(x.paid_at))}` : decorate(x).overdue ? 'VENCIDA' : 'A RECEBER';
  let pay = '';
  if (x.status === 'emitida') { try { pay = paymentBlock(l.company_id, x.id) || ''; } catch { pay = ''; } }
  return page('fatura', x, { banner: `<div class="ft-bar">${botaoImprimir()}<span>Fatura nº ${esc(x.number)}</span><span>${st}</span></div>${pay}` });
}
/** 077: o módulo de pagamentos (src/pagamentos) informa o bloco "Pague com Pix/boleto" da página pública da fatura. */
let paymentBlock = () => '';
export function setPaymentBlock(fn) { paymentBlock = typeof fn === 'function' ? fn : () => ''; }

// ---------- resumo ----------
function totals(cid, entityId = null, scope = null) {
  const t = today();
  const month = t.slice(0, 7);
  const ui = unitClause(scope, INVOICE_UNIT_SQL('i'));
  const ur = unitClause(scope, RECEIPT_UNIT_SQL('r'));
  const ent = `${entityId ? ' AND i.entity_id = ?' : ''}${ui.sql}`;
  const a = [...(entityId ? [entityId] : []), ...ui.args];
  const open = db.prepare(`SELECT i.total_cents - COALESCE((SELECT SUM(r.amount_cents) FROM receipts r WHERE r.invoice_id = i.id AND r.status = 'emitido'), 0) AS saldo, i.due_date
    FROM invoices i WHERE i.company_id = ? AND i.status = 'emitida'${ent}`).all(cid, ...a);
  const late = open.filter((x) => x.due_date < t);
  const sum = (l) => l.reduce((s, x) => s + Math.max(0, x.saldo), 0);
  const issued = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS s FROM invoices i WHERE i.company_id = ? AND i.status <> 'cancelada' AND substr(i.issue_date, 1, 7) = ?${ent}`).get(cid, month, ...a);
  const rec = db.prepare(`SELECT COALESCE(SUM(r.amount_cents), 0) AS s FROM receipts r WHERE r.company_id = ? AND r.status = 'emitido' AND substr(r.paid_at, 1, 7) = ?${entityId ? ' AND r.entity_id = ?' : ''}${ur.sql}`).get(cid, month, ...(entityId ? [entityId] : []), ...ur.args).s;
  // fatura com baixa no mês sem recibo cobrindo tudo: conta a parte sem recibo
  const paidNoReceipt = db.prepare(`SELECT COALESCE(SUM(MAX(0, i.total_cents - COALESCE((SELECT SUM(r.amount_cents) FROM receipts r WHERE r.invoice_id = i.id AND r.status = 'emitido'), 0))), 0) AS s
    FROM invoices i WHERE i.company_id = ? AND i.status = 'paga' AND substr(i.paid_at, 1, 7) = ?${ent}`).get(cid, month, ...a).s;
  return {
    emitido_mes: issued.n, emitido_mes_cents: issued.s,
    a_receber: open.length, a_receber_cents: sum(open),
    vencidas: late.length, vencidas_cents: sum(late),
    recebido_mes_cents: rec + paidNoReceipt,
  };
}
export function summary(cid, actor) {
  viewer(actor);
  const sc = scopeOf(actor, cid); // restrito: só as faturas e recibos das suas unidades (072)
  return { ...totals(cid, null, sc), por_empresa: listEntities(cid, { all: true }).map((e) => ({ entity_id: e.id, razao: e.razao, fantasia: e.fantasia, cnpj: e.cnpj, ...totals(cid, e.id, sc) })) };
}
/** Resumo para o Painel do gestor (sem checagem de ator: quem chama já checou o painel).
 *  scope = unidades do restrito (null = todas, consultas iguais): só as faturas e recibos das unidades dele (072). */
export function companySummary(cid, scope = null) {
  const s = totals(cid, null, scope);
  const ui = unitClause(scope, INVOICE_UNIT_SQL('i'));
  return { ...s, faturas: db.prepare(`SELECT COUNT(*) AS n FROM invoices i WHERE i.company_id = ?${ui.sql}`).get(cid, ...ui.args).n };
}

/** Nome, e-mail e telefone do cliente pelo CPF/CNPJ (formulário da fatura). */
export function lookupCustomer(cid, actor, v) {
  viewer(actor);
  const doc = docOf(v);
  if (!doc) return { doc: null, found: false };
  const w = whoIs(cid, 'cliente', doc);
  const c = w?.customer_id ? db.prepare('SELECT email, phone FROM customers WHERE id = ? AND company_id = ?').get(w.customer_id, cid) : null;
  return { doc, found: !!w, name: w?.name || null, email: c?.email || null, phone: c?.phone || null };
}

export function meta(cid, actor) {
  const u = viewer(actor);
  return {
    statuses: INVOICE_STATUS, receipt_statuses: RECEIPT_STATUS, methods: METHODS,
    entities: listEntities(cid).map((e) => ({ id: e.id, razao: e.razao, fantasia: e.fantasia, cnpj: e.cnpj, is_default: e.is_default })),
    can_emit: can(actor, 'faturamento.emitir'), is_admin: isAdmin(u), today: today(),
    can_fin: can(actor, 'financeiro.editar'), email_ok: mailConfigured(), link_days: LINK_DAYS,
    units: selectableUnits(cid, actor), restricted: !!scopeOf(actor, cid),
  };
}

// ---------- rotas ----------
/** Endereço público do painel (para o link do cliente): PUBLIC_URL ou o endereço do pedido. */
function baseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  return `${proto}://${req.headers.host}`;
}

/** sender (opcional): envio de WhatsApp; sem ele, usa o mesmo envio dos avisos automáticos (src/avisos.js). */
export function faturamentoRouter({ auth, sender = null }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Faturamento:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const html = (fn) => (req, res) => {
    try {
      res.setHeader('Cache-Control', 'private, no-store');
      res.type('html').send(fn(req));
    } catch (err) { res.status(err.status || 404).type('text').send(err.message); }
  };
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 1 } });
  const q = (req) => req.query || {};

  const waSender = async () => sender || (await import('./avisos.js')).getSender();
  r.get('/meta', auth, wrap(async (req) => { const m = meta(cid(req), actor(req)); const wa = await waSender(); return { ...m, whatsapp_ok: !!wa?.connected?.() }; }));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  r.get('/busca', auth, wrap((req) => lookupCustomer(cid(req), actor(req), String(q(req).doc || ''))));
  r.get('/numeracao', auth, wrap((req) => numbering(cid(req), actor(req))));
  r.put('/numeracao/:entityId', auth, wrap((req) => setNumbering(cid(req), actor(req), req.params.entityId, req.body || {})));
  r.get('/faturas', auth, wrap((req) => listInvoicesInfo(cid(req), actor(req), q(req)))); // 215: { list, total, limite, cortada }
  r.post('/faturas', auth, wrap((req) => issueInvoice(cid(req), actor(req), req.body || {})));
  r.get('/faturas/:id', auth, wrap((req) => invoiceDetail(cid(req), actor(req), req.params.id)));
  r.get('/faturas/:id/imprimir', auth, html((req) => invoicePrintPage(cid(req), actor(req), req.params.id)));
  r.post('/faturas/:id/cancelar', auth, wrap((req) => cancelInvoice(cid(req), actor(req), req.params.id, req.body?.reason)));
  r.post('/faturas/:id/pagar', auth, wrap((req) => markPaid(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/faturas/:id/estornar-baixa', auth, wrap((req) => reverseBaixa(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/faturas/:id/enviar', auth, wrap(async (req) => {
    return sendInvoice(cid(req), actor(req), req.params.id, req.body || {}, { sender: await waSender(), baseUrl: baseUrl(req) });
  }));
  r.post('/faturas/:id/links/revogar', auth, wrap((req) => revokeLinks(cid(req), actor(req), req.params.id)));
  // Link enviado ao cliente: público (sem login), protegido pelo token aleatório com validade.
  r.get('/publica/:token', (req, res) => {
    res.set({ 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; script-src-attr 'none'; img-src 'self' data:" });
    try { res.type('html').send(linkPage(req.params.token)); } catch (err) { res.status(err.status || 404).type('html').send(err.page || 'Link inválido'); }
  });
  r.post('/faturas/:id/recibos', auth, wrap((req) => issueReceipt(cid(req), actor(req), { ...(req.body || {}), invoice_id: req.params.id })));
  r.post('/faturas/:id/notas', auth, upload.single('file'), wrap((req) => registerNf(cid(req), actor(req), req.params.id, req.body || {}, req.file)));
  r.post('/notas/:nfId/anular', auth, wrap((req) => voidNf(cid(req), actor(req), req.params.nfId, req.body?.reason)));
  r.get('/notas/:nfId/arquivo', auth, (req, res) => {
    try {
      const f = readNfFile(cid(req), actor(req), req.params.nfId);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.view === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 404).json({ error: err.message, code: err.code || null }); }
  });
  r.get('/recibos', auth, wrap((req) => { const list = listReceipts(cid(req), actor(req), q(req)); return { list, ...tetoDe(list) }; })); // 219: "Mostrando X de Y"
  r.post('/recibos', auth, wrap((req) => { const b = { ...(req.body || {}) }; delete b.invoice_id; return issueReceipt(cid(req), actor(req), b); }));
  r.get('/recibos/:id', auth, wrap((req) => receiptDetail(cid(req), actor(req), req.params.id)));
  r.get('/recibos/:id/imprimir', auth, html((req) => receiptPrintPage(cid(req), actor(req), req.params.id)));
  r.post('/recibos/:id/cancelar', auth, wrap((req) => cancelReceipt(cid(req), actor(req), req.params.id, req.body?.reason)));
  return r;
}
