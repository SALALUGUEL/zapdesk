// ---------------------------------------------------------------------------
// Financeiro: cobranças para clientes e pagamentos para fornecedores, por CPF/CNPJ.
// A equipe lança (ou importa de planilha) e anexa o boleto, a nota ou o recibo; o cliente ou
// fornecedor vê tudo na "Minha conta" do site, com código Pix e link de pagamento.
// Também aparecem lá, sem lançar nada: multas a cobrar (Frota › Multas) e reservas aguardando
// pagamento (com o link do checkout). Documentação: docs/FINANCEIRO.md
// UNIDADE (072): o lançamento pode ter unidade (fin_entries.unit_id); sem ela, vale a unidade do carro da
// placa. Funcionário "restrito às suas unidades" só vê e altera os lançamentos das suas unidades (lançamento
// sem unidade e sem carro com unidade não aparece para ele) e não importa planilhas. Regra em src/core/escopo.js.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR, getSetting } from './db.js';
import { migration } from './core/migrate.js';
import { audit } from './core/tenancy.js';
import { isoDate, isCpf, isCnpj } from './core/validate.js';
import { readXlsx } from './core/xlsx.js';
import { encrypt, decrypt, sniffMime } from './crm/documents.js';
import { scopeOf, unitInScope, unitClause, unitOfPlate, recordUnitFor } from './core/escopo.js';
import { publicar, contatoDe } from './core/eventos.js'; // 106: webhooks de saída (nunca atrasa nem quebra)
import { exigirWhatsappDaEmpresa } from './core/canal-empresa.js'; // 172 (P-49)
import { enderecoDoSite } from './core/dados-empresa-214.js'; // 214 (P-211c)
import { pessoaCom229, pessoaOuRotina229 } from './core/autor-229.js'; // 229 (P-228a)

migration('035_financeiro', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS fin_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    audience TEXT NOT NULL,          -- cliente (ele paga a SAL) | fornecedor (a SAL paga a ele)
    doc TEXT NOT NULL, name TEXT,
    customer_id INTEGER, supplier_id INTEGER,
    description TEXT NOT NULL, ref TEXT,
    amount_cents INTEGER NOT NULL,
    due_date TEXT,
    status TEXT NOT NULL DEFAULT 'aberto',   -- aberto | pago | cancelado
    paid_at TEXT, paid_cents INTEGER,
    method TEXT, pix_code TEXT, pay_link TEXT,
    file TEXT, file_name TEXT, file_mime TEXT,
    visible INTEGER NOT NULL DEFAULT 1,      -- aparece na Minha conta
    notes TEXT,                              -- interno, nunca vai para o site
    source TEXT NOT NULL DEFAULT 'manual', source_ref TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fin_doc ON fin_entries(company_id, audience, doc);
  CREATE INDEX IF NOT EXISTS idx_fin_status ON fin_entries(company_id, status, due_date);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_fin_source ON fin_entries(company_id, source, source_ref) WHERE source_ref IS NOT NULL;`);
});

// 122: recibo parcial de FATURA (Faturamento) reflete na cobrança ligada: received_cents = soma dos recibos ativos da
// fatura enquanto a cobrança está em aberto. O valor da cobrança (amount_cents) não muda (nenhuma receita nova na
// Contabilidade); o saldo em aberto (resumo, aging, projeção, sugestões do extrato) passa a ser amount − received.
migration('122_fin_recebido_fatura', (d) => {
  if (!d.prepare('PRAGMA table_info(fin_entries)').all().some((c) => c.name === 'received_cents')) d.exec('ALTER TABLE fin_entries ADD COLUMN received_cents INTEGER');
});
/** 122: saldo em aberto da cobrança (valor − recebido por recibo parcial da fatura). */
export const openCents = (e) => Math.max(0, Number(e?.amount_cents || 0) - Number(e?.received_cents || 0));
/** 122: mesma conta em SQL (coluna com alias opcional da tabela). */
export const OPEN_SQL = (a = '') => `MAX(0, ${a}amount_cents - COALESCE(${a}received_cents, 0))`;

export const AUDIENCES = { cliente: 'Cliente (a receber)', fornecedor: 'Fornecedor (a pagar)' };
export const STATUS = { aberto: 'Em aberto', pago: 'Pago', cancelado: 'Cancelado' };
export const METHODS = { pix: 'Pix', boleto: 'Boleto', cartao: 'Cartão', transferencia: 'Transferência', dinheiro: 'Dinheiro', desconto: 'Desconto em caução/repasse', outro: 'Outro' };
const MAX_FILE = 10 * 1024 * 1024;
const FILE_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

const DIR = path.join(DATA_DIR, 'financeiro');
const now = () => Math.floor(Date.now() / 1000);
export const today = (t = now()) => new Date((t - 4 * 3600) * 1000).toISOString().slice(0, 10);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const by = (actor) => actor?.user?.id || null;
const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const norm = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const onlyDigits = (v) => String(v ?? '').replace(/\D/g, '');

export function cents(v, label = 'Valor') {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') { if (!Number.isFinite(v) || v < 0) throw fail('VALOR_INVALIDO', `${label} inválido`); return Math.round(v * 100); }
  const s = String(v).replace(/[R$\s]/g, '');
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  if (!Number.isFinite(n) || n < 0) throw fail('VALOR_INVALIDO', `${label} inválido`);
  return Math.round(n * 100);
}
function excelDate(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (Number.isFinite(n) && n > 20000 && n < 80000) return new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10);
  return isoDate(String(v).trim().slice(0, 10));
}
const date = (v, label) => { if (v === '' || v == null) return null; const d = excelDate(v); if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`); return d; };

/** CPF/CNPJ só com dígitos, validado. */
export function docOf(v) {
  const d = onlyDigits(v);
  if (d.length === 11 && isCpf(d)) return d;
  if (d.length === 14 && isCnpj(d)) return d;
  return null;
}

/** Quem é o dono desse documento no cadastro (cliente do CRM ou fornecedor). */
export function whoIs(companyId, audience, doc) {
  if (audience === 'fornecedor') {
    const s = db.prepare('SELECT id, name FROM suppliers WHERE company_id = ? AND cnpj = ? ORDER BY updated_at DESC LIMIT 1').get(companyId, doc);
    return s ? { name: s.name, supplier_id: s.id, customer_id: null } : null;
  }
  const c = db.prepare('SELECT id, name FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL LIMIT 1').get(companyId, doc);
  if (c) return { name: c.name, customer_id: c.id, supplier_id: null };
  const r = db.prepare("SELECT name, customer_id FROM portal_requests WHERE company_id = ? AND audience = 'cliente' AND doc = ? ORDER BY created_at DESC LIMIT 1").get(companyId, doc);
  return r ? { name: r.name, customer_id: r.customer_id || null, supplier_id: null } : null;
}

function alertOf(e, t = today()) {
  if (e.status !== 'aberto' || !e.due_date) return null;
  const d = daysBetween(t, e.due_date);
  if (d < 0) return { level: 'vencido', days: -d, text: `Vencido há ${-d} dia(s)` };
  if (d === 0) return { level: 'proximo', days: 0, text: 'Vence hoje' };
  if (d <= 5) return { level: 'proximo', days: d, text: `Vence em ${d} dia(s)` };
  return null;
}
const row = (e) => ({
  ...e, file: undefined, has_file: !!e.file,
  audience_label: AUDIENCES[e.audience] || e.audience, status_label: STATUS[e.status] || e.status, method_label: e.method ? (METHODS[e.method] || e.method) : null,
  alert: alertOf(e),
  saldo_cents: e.status === 'aberto' ? openCents(e) : 0, // 122: recibo parcial da fatura abate o saldo
});

// ---------------------------------------------------------------- arquivos

function saveFile(file) {
  if (!file?.buffer?.length) return {};
  if (file.buffer.length > MAX_FILE) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 10 MB');
  const mime = sniffMime(file.buffer);
  if (!FILE_MIMES.includes(mime)) throw fail('ARQUIVO_INVALIDO', 'Envie o boleto, a nota ou o recibo em PDF ou imagem (JPG/PNG)');
  fs.mkdirSync(DIR, { recursive: true });
  const name = `${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `financeiro:${name}`));
  return { file: name, file_name: txt(file.originalname, 120) || (mime === 'application/pdf' ? 'documento.pdf' : 'documento.jpg'), file_mime: mime };
}
function readFile(e) {
  if (!e?.file) throw fail('SEM_ARQUIVO', 'Este lançamento não tem arquivo', 404);
  const full = path.join(DIR, path.basename(e.file));
  if (!fs.existsSync(full)) throw fail('SEM_ARQUIVO', 'Arquivo não encontrado', 404);
  return { buffer: decrypt(fs.readFileSync(full), `financeiro:${e.file}`), name: e.file_name || 'documento', mime: e.file_mime || 'application/octet-stream' };
}

// ---------------------------------------------------------------- lançamentos (equipe)

const RULES = {
  description: (v) => txt(v, 200), ref: (v) => txt(v, 80), name: (v) => txt(v, 160),
  plate: (v) => { const p = String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''); if (p && !/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(p)) throw fail('PLACA_INVALIDA', 'Placa inválida (ex.: ABC1D23)'); return p || null; },
  amount_cents: (v) => cents(v), due_date: (v) => date(v, 'Vencimento'),
  method: (v) => { const s = txt(v, 20); if (s && !METHODS[s]) throw fail('FORMA_INVALIDA', 'Forma de pagamento inválida'); return s; },
  pix_code: (v) => txt(v, 600),
  pay_link: (v) => { const s = txt(v, 500); if (s && !/^https:\/\//i.test(s)) throw fail('LINK_INVALIDO', 'O link de pagamento deve começar com https://'); return s; },
  visible: (v) => (v === true || v === 1 || v === '1' || v === 'on' || v === 'true' ? 1 : 0),
  notes: (v) => { const s = String(v ?? '').trim(); return s ? s.slice(0, 2000) : null; },
};
function clean(b) {
  const out = {};
  for (const [k, fn] of Object.entries(RULES)) {
    const src = k === 'amount_cents' ? b.amount : b[k];
    if (src !== undefined) out[k] = fn(src);
  }
  return out;
}

// ---------------------------------------------------------------- unidade (072)
/** Expressão SQL da unidade do lançamento: a própria ou a do carro da placa. Só usada para o restrito (com a 059/072 aplicadas). */
export const ENTRY_UNIT_SQL = (t = 'fin_entries') => `COALESCE(${t}.unit_id, (SELECT v.unit_id FROM fleet_vehicles v WHERE v.company_id = ${t}.company_id AND v.plate = ${t}.plate))`;
/** Unidade do lançamento (a dele ou a do carro da placa), ou null. */
export const entryUnitId = (companyId, e) => e?.unit_id ?? (e?.plate ? unitOfPlate(companyId, e.plate) : null);
/** O lançamento está no escopo? (escopo null = sim) */
export const entryInScope = (companyId, scope, e) => !scope || unitInScope(scope, entryUnitId(companyId, e));
/** Escopo do usuário (rotas): null = vê tudo. */
export const entryScope = (actor, companyId) => scopeOf(actor, companyId);

/** 212: quantos lançamentos a tela mostra de uma vez. O que passar disso é AVISADO (total) e sai inteiro na exportação. */
export const LISTA_MAX = 1000;
/**
 * Lançamentos do filtro: { list (até `limit`), total (todos os do filtro), amount_cents (soma de todos) }.
 * 212: a procura por nome/descrição/documento vale para TODOS os lançamentos do filtro — antes ela olhava só os 1.000
 * primeiros, e um lançamento antigo "não existia" para quem procurava pelo nome. limit = 0 → todos (exportação).
 */
export function entriesPage(companyId, { status = 'aberto', audience = '', q = '', doc = '' } = {}, { scope = null, limit = LISTA_MAX } = {}) {
  const d = onlyDigits(doc);
  const uc = unitClause(scope, ENTRY_UNIT_SQL());
  const st = db.prepare(`SELECT * FROM fin_entries WHERE company_id = ?
      AND (? = '' OR (? = 'vencido' AND status = 'aberto' AND due_date < ?) OR status = ?)
      AND (? = '' OR audience = ?) AND (? = '' OR doc = ?)${uc.sql}
    ORDER BY CASE status WHEN 'aberto' THEN 0 ELSE 1 END, COALESCE(due_date, '9999') ASC, id DESC`);
  const nq = norm(q), dq = onlyDigits(q);
  const list = []; let total = 0, amount = 0;
  for (const e of st.iterate(companyId, status, status, today(), status, audience, audience, d, d, ...uc.args)) {
    if (q && !(norm(`${e.name} ${e.description} ${e.ref}`).includes(nq) || (dq.length >= 3 && e.doc.includes(dq)))) continue;
    total++; amount += e.amount_cents || 0;
    if (!limit || list.length < limit) list.push(row(e));
  }
  return { list, total, amount_cents: amount };
}
export function listEntries(companyId, f = {}, { scope = null } = {}) { return entriesPage(companyId, f, { scope }).list; }

/** 212: exportação COMPLETA (CSV) dos lançamentos do filtro — sem o limite da tela. */
export function entriesCsv(companyId, f = {}, { scope = null } = {}) {
  const cel = (v) => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`; return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const reais = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  const linhas = [['Tipo', 'Nome', 'CPF/CNPJ', 'Descrição', 'Referência', 'Placa', 'Valor', 'Vencimento', 'Situação', 'Pago em', 'Valor pago', 'Forma']];
  for (const e of entriesPage(companyId, f, { scope, limit: 0 }).list) linhas.push([e.audience_label, e.name, e.doc, e.description, e.ref, e.plate, reais(e.amount_cents), e.due_date, e.status_label, e.paid_at, reais(e.paid_cents), e.method_label]);
  return `\uFEFF${linhas.map((l) => l.map(cel).join(';')).join('\r\n')}\r\n`;
}

// 214 (P-209e): a tela mostra no máximo 1.000 lançamentos. Estas duas funções dizem QUANTOS o filtro acha no total (para a
// tela avisar que cortou) e entregam TODOS para a exportação. A busca por texto olha o filtro inteiro, não só os 1.000
// primeiros (antes, um título além do milésimo não era achado pela busca). Mesma ordem e mesmos filtros de listEntries.
function* lancamentosDoFiltro(companyId, { status = 'aberto', audience = '', q = '', doc = '' } = {}, scope = null) {
  const d = onlyDigits(doc);
  const uc = unitClause(scope, ENTRY_UNIT_SQL());
  const nq = norm(q), dq = onlyDigits(q);
  for (const e of db.prepare(`SELECT * FROM fin_entries WHERE company_id = ?
      AND (? = '' OR (? = 'vencido' AND status = 'aberto' AND due_date < ?) OR status = ?)
      AND (? = '' OR audience = ?) AND (? = '' OR doc = ?)${uc.sql}
    ORDER BY CASE status WHEN 'aberto' THEN 0 ELSE 1 END, COALESCE(due_date, '9999') ASC, id DESC`)
    .iterate(companyId, status, status, today(), status, audience, audience, d, d, ...uc.args)) {
    if (!q || norm(`${e.name} ${e.description} ${e.ref}`).includes(nq) || (dq.length >= 3 && e.doc.includes(dq))) yield e;
  }
}
/** Lista da tela com o total do filtro: { list (até 1.000), total, cortada, limite }. */
export function listEntriesInfo(companyId, filtros = {}, { scope = null } = {}) {
  const list = []; let total = 0;
  for (const e of lancamentosDoFiltro(companyId, filtros, scope)) { total += 1; if (list.length < LISTA_MAX) list.push(row(e)); }
  return { list, total, cortada: total > list.length, limite: LISTA_MAX };
}
/** Todos os lançamentos do filtro (exportação completa). */
export function allEntries(companyId, filtros = {}, { scope = null } = {}) {
  return [...lancamentosDoFiltro(companyId, filtros, scope)].map(row);
}

export function getEntry(companyId, id) {
  const e = db.prepare('SELECT * FROM fin_entries WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!e) throw fail('NAO_ENCONTRADO', 'Lançamento não encontrado', 404);
  return e;
}

export function createEntry(companyId, actor, b = {}, file = null) {
  pessoaOuRotina229(actor, ['system', 'gateway'], 'criam lançamento financeiro'); // 229 (P-228a): antes só a rota conferia
  const audience = b.audience === 'fornecedor' ? 'fornecedor' : 'cliente';
  const doc = docOf(b.doc);
  if (!doc) throw fail('DOC_INVALIDO', 'Informe um CPF ou CNPJ válido');
  if (audience === 'fornecedor' && doc.length !== 14 && !whoIs(companyId, 'fornecedor', doc)) throw fail('DOC_INVALIDO', 'Fornecedor: informe o CNPJ');
  const data = clean(b);
  if (!data.description) throw fail('SEM_DESCRICAO', 'Descreva o lançamento (ex.: "Locação de março", "Franquia de avaria")');
  if (data.amount_cents == null || data.amount_cents <= 0) throw fail('VALOR_INVALIDO', 'Informe o valor');
  // unidade (072): a informada (validada pelo escopo). Sem ela (lançamentos gerados por outros módulos), o
  // restrito herda a do carro da placa, se for dele, ou a única unidade dele; senão fica sem unidade (sem erro).
  const sc = scopeOf(actor, companyId);
  let unit;
  if (b.unit_id !== undefined) unit = recordUnitFor(companyId, actor, b.unit_id, { creating: true, label: 'o lançamento' });
  else if (sc) { const pu = data.plate ? unitOfPlate(companyId, data.plate) : null; unit = pu != null && sc.includes(pu) ? pu : sc.length === 1 ? sc[0] : null; }
  const who = whoIs(companyId, audience, doc);
  const t = now();
  const vals = {
    company_id: companyId, audience, doc, name: data.name || who?.name || null, customer_id: who?.customer_id || null, supplier_id: who?.supplier_id || null,
    description: data.description, ref: data.ref ?? null, plate: data.plate ?? null, amount_cents: data.amount_cents, due_date: data.due_date ?? null,
    method: data.method ?? null, pix_code: data.pix_code ?? null, pay_link: data.pay_link ?? null,
    visible: data.visible ?? 1, notes: data.notes ?? null, source: txt(b.source, 20) || 'manual', source_ref: txt(b.source_ref, 80),
    created_by: by(actor), created_at: t, updated_at: t, ...(unit != null ? { unit_id: unit } : {}), ...saveFile(file),
  };
  const cols = Object.keys(vals);
  const id = Number(db.prepare(`INSERT INTO fin_entries (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...Object.values(vals)).lastInsertRowid);
  audit(companyId, { type: 'user', id: by(actor) }, 'financeiro.lancamento', 'fin_entry', id, { audience, amount_cents: vals.amount_cents, due_date: vals.due_date });
  return row(getEntry(companyId, id));
}

// 114: ganchos de outros módulos na alteração de um lançamento (src/marketing-beneficios.js: benefício na cobrança
// avulsa). before(companyId, actor, atual, mudanças) pode lançar para recusar; after(...) roda na mesma transação do UPDATE.
const entryHooks = [];
export function addEntryHook(h) { if (h && (typeof h.before === 'function' || typeof h.after === 'function')) entryHooks.push(h); }

export function updateEntry(companyId, actor, id, b = {}, file = null) {
  pessoaOuRotina229(actor, ['system', 'gateway'], 'alteram lançamento financeiro'); // 229 (P-228a): antes só a rota conferia
  const cur = getEntry(companyId, id);
  const set = clean(b);
  if (b.unit_id !== undefined) { const unit = recordUnitFor(companyId, actor, b.unit_id, { label: 'o lançamento' }); if (unit !== undefined && unit !== (cur.unit_id ?? null)) set.unit_id = unit; }
  if (set.description === null) throw fail('SEM_DESCRICAO', 'Descreva o lançamento');
  if ('amount_cents' in set && !(set.amount_cents > 0)) throw fail('VALOR_INVALIDO', 'Informe o valor');
  if (b.status !== undefined) {
    if (!STATUS[b.status]) throw fail('SITUACAO_INVALIDA', 'Situação inválida');
    set.status = b.status;
    if (b.status === 'pago') {
      set.paid_at = date(b.paid_at, 'Data do pagamento') || cur.paid_at || today();
      // 122: cobrança de fatura com recibo parcial: o valor informado é o que chegou agora; o pago total soma o já recebido
      const informed = cents(b.paid);
      const rec = cur.status !== 'pago' ? Number(cur.received_cents || 0) : 0;
      set.paid_cents = informed != null ? informed + rec : (cur.paid_cents ?? cur.amount_cents);
    } else { set.paid_at = null; set.paid_cents = null; }
  }
  const f = saveFile(file);
  if (f.file && cur.file) { try { fs.rmSync(path.join(DIR, path.basename(cur.file)), { force: true }); } catch { /* segue */ } }
  Object.assign(set, f);
  for (const h of entryHooks) h.before?.(companyId, actor, cur, set); // 114: pode recusar (ex.: valor com benefício lançado)
  const keys = Object.keys(set);
  db.transaction(() => {
    if (keys.length) db.prepare(`UPDATE fin_entries SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(set), now(), cur.id);
    for (const h of entryHooks) h.after?.(companyId, actor, cur, set); // 114: ex.: cancelou → libera o benefício
  })();
  audit(companyId, { type: 'user', id: by(actor) }, 'financeiro.alterado', 'fin_entry', cur.id, { fields: keys.filter((k) => !k.startsWith('file')), status: set.status });
  if (set.status === 'pago' && cur.status !== 'pago') publicarCobrancaPaga(companyId, cur.id);
  return row(getEntry(companyId, cur.id));
}

/** 106: evento cobranca.paga — só cobranças a receber (cliente). Sem CPF/CNPJ; nome e telefone só em `contato`. */
export function publicarCobrancaPaga(companyId, id) {
  return publicar(companyId, 'cobranca.paga', () => {
    const e = db.prepare('SELECT * FROM fin_entries WHERE id = ? AND company_id = ?').get(Number(id), companyId);
    if (!e || e.audience !== 'cliente' || e.status !== 'pago') return null;
    return {
      dados: { cobranca_id: e.id, descricao: e.description, referencia: e.ref || null, valor_centavos: e.amount_cents, pago_centavos: e.paid_cents ?? e.amount_cents,
        pago_em: e.paid_at, forma: e.method || null, origem: e.source || 'manual' },
      contato: contatoDe(e.name, phoneOf(e)),
    };
  });
}

export function entryFile(companyId, id) { return readFile(getEntry(companyId, id)); }

export function summary(companyId, { scope = null } = {}) {
  const t = today();
  const uc = unitClause(scope, ENTRY_UNIT_SQL());
  const open = db.prepare(`SELECT audience, ${OPEN_SQL()} AS amount_cents, due_date FROM fin_entries WHERE company_id = ? AND status = 'aberto'${uc.sql}`).all(companyId, ...uc.args); // 122: saldo
  const sum = (l) => l.reduce((s, e) => s + e.amount_cents, 0);
  const rec = open.filter((e) => e.audience === 'cliente');
  const pay = open.filter((e) => e.audience === 'fornecedor');
  const late = (l) => l.filter((e) => e.due_date && e.due_date < t);
  const month = t.slice(0, 7);
  const paidMonth = db.prepare(`SELECT audience, COALESCE(paid_cents, amount_cents) AS v FROM fin_entries WHERE company_id = ? AND status = 'pago' AND substr(paid_at, 1, 7) = ?${uc.sql}`).all(companyId, month, ...uc.args);
  return {
    a_receber: rec.length, a_receber_cents: sum(rec), receber_vencido: late(rec).length, receber_vencido_cents: sum(late(rec)),
    a_pagar: pay.length, a_pagar_cents: sum(pay), pagar_vencido: late(pay).length, pagar_vencido_cents: sum(late(pay)),
    recebido_mes_cents: paidMonth.filter((e) => e.audience === 'cliente').reduce((s, e) => s + e.v, 0),
    pago_mes_cents: paidMonth.filter((e) => e.audience === 'fornecedor').reduce((s, e) => s + e.v, 0),
    total: db.prepare(`SELECT COUNT(*) n FROM fin_entries WHERE company_id = ?${uc.sql}`).get(companyId, ...uc.args).n,
  };
}

/** Busca o nome pelo CPF/CNPJ (formulário da equipe). */
export function lookup(companyId, audience, v) {
  const doc = docOf(v);
  if (!doc) return { doc: null, found: false };
  const who = whoIs(companyId, audience === 'fornecedor' ? 'fornecedor' : 'cliente', doc);
  return { doc, found: !!who, name: who?.name || null };
}

// ---------------------------------------------------------------- importação de planilha

const COLUMNS = {
  doc: ['cpf cnpj', 'cpf', 'cnpj', 'documento', 'cpf/cnpj', 'doc'],
  name: ['nome', 'cliente', 'fornecedor', 'razao social', 'sacado', 'favorecido'],
  description: ['descricao', 'historico', 'referente', 'servico', 'produto'],
  ref: ['documento numero', 'numero', 'nota', 'nf', 'n documento', 'no documento', 'numero do documento', 'no nota', 'n nota', 'nota fiscal', 'titulo', 'fatura', 'contrato'],
  amount: ['valor', 'valor r', 'valor total', 'valor do titulo', 'total'],
  due_date: ['vencimento', 'data de vencimento', 'venc', 'data vencimento'],
  status: ['situacao', 'status'],
  paid_at: ['pagamento', 'data de pagamento', 'data pagamento', 'pago em', 'recebimento', 'data recebimento'],
  pay_link: ['link', 'link de pagamento', 'url'],
  pix_code: ['pix', 'pix copia e cola', 'copia e cola'],
};

/** Lê a planilha de contas a receber/pagar (colunas pelo título) e lança. Linha repetida (mesmo doc, valor, vencimento e número) não duplica. */
export function importEntries(companyId, actor, buf, { audience = 'cliente', dryRun = false } = {}) {
  pessoaCom229(actor, 'financeiro.editar', 'importa lançamentos'); // 229 (P-228a): antes só a rota conferia
  const aud = audience === 'fornecedor' ? 'fornecedor' : 'cliente';
  const rows = readXlsx(buf);
  let start = -1, map = {};
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const h = (rows[i] || []).map(norm);
    const m = {};
    for (const [k, names] of Object.entries(COLUMNS)) { const idx = h.findIndex((x) => names.map(norm).includes(x)); if (idx >= 0 && !Object.values(m).includes(idx)) m[k] = idx; }
    if (m.doc !== undefined && m.amount !== undefined) { start = i + 1; map = m; break; }
  }
  if (start < 0) throw fail('PLANILHA_INVALIDA', 'Não achei as colunas "CPF/CNPJ" e "Valor" na planilha. Use a primeira linha para o título das colunas: CPF/CNPJ, Nome, Descrição, Valor, Vencimento, Situação, Pagamento.');
  const res = { lidas: 0, novos: 0, atualizados: 0, ignorados: [], colunas: Object.keys(map) };
  const run = db.transaction(() => {
    rows.slice(start).forEach((r, i) => {
      const cell = (k) => (map[k] === undefined ? null : r?.[map[k]]);
      if (!r || r.every((c) => c == null || String(c).trim() === '')) return;
      res.lidas += 1;
      const line = start + i + 1;
      const doc = docOf(cell('doc'));
      let amount, due, paidAt;
      try { amount = cents(cell('amount')); due = date(cell('due_date'), 'Vencimento'); paidAt = date(cell('paid_at'), 'Pagamento'); } catch (e) { if (res.ignorados.length < 30) res.ignorados.push(`linha ${line}: ${e.message}`); return; }
      if (!doc) { if (res.ignorados.length < 30) res.ignorados.push(`linha ${line}: CPF/CNPJ inválido`); return; }
      if (!amount) { if (res.ignorados.length < 30) res.ignorados.push(`linha ${line}: sem valor`); return; }
      const st = norm(cell('status'));
      const status = /cancel|estorn/.test(st) ? 'cancelado' : (paidAt || /pag|receb|quit|liquid|baixad/.test(st)) && !/nao|aberto|pendente|a pagar|a receber/.test(st) ? 'pago' : 'aberto';
      const ref = txt(cell('ref'), 80);
      const key = crypto.createHash('sha256').update([aud, doc, amount, due || '', ref || txt(cell('description'), 80) || ''].join('|')).digest('hex').slice(0, 32);
      const cur = db.prepare("SELECT * FROM fin_entries WHERE company_id = ? AND source = 'planilha' AND source_ref = ?").get(companyId, key);
      if (cur) {
        if (cur.status === status) return;
        res.atualizados += 1;
        if (!dryRun) updateEntry(companyId, actor, cur.id, { status, paid_at: paidAt || undefined });
        return;
      }
      res.novos += 1;
      if (dryRun) return;
      const e = createEntry(companyId, actor, {
        audience: aud, doc, name: txt(cell('name'), 160), description: txt(cell('description'), 200) || (aud === 'cliente' ? 'Cobrança' : 'Pagamento'), ref,
        amount: amount / 100, due_date: due, pay_link: /^https:\/\//i.test(String(cell('pay_link') || '')) ? cell('pay_link') : undefined, pix_code: txt(cell('pix_code'), 600) || undefined,
        source: 'planilha', source_ref: key,
      });
      if (status !== 'aberto') updateEntry(companyId, actor, e.id, { status, paid_at: paidAt || undefined });
    });
  });
  run();
  return res;
}

// ---------------------------------------------------------------- "Minha conta" (site)

const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const docsOfAccount = (a, sup) => [...new Set([a.doc, sup?.cnpj].map(onlyDigits).filter(Boolean))];

/** O que essa conta deve (cliente) ou tem a receber (fornecedor), visto pelo site. Nunca mostra observações internas. */
export function myFinance(companyId, a, supplier = null) {
  const docs = docsOfAccount(a, supplier);
  if (!docs.length) return { items: [], totals: { aberto_cents: 0, vencido_cents: 0 } };
  const ph = docs.map(() => '?').join(',');
  const items = db.prepare(`SELECT * FROM fin_entries WHERE company_id = ? AND audience = ? AND visible = 1 AND status != 'cancelado' AND doc IN (${ph})
    ORDER BY CASE status WHEN 'aberto' THEN 0 ELSE 1 END, COALESCE(due_date, '9999') ASC, id DESC LIMIT 300`).all(companyId, a.audience, ...docs).map((e) => {
    const r = row(e);
    return {
      id: `l${e.id}`, kind: 'lancamento', description: e.description, ref: e.ref, amount_cents: e.amount_cents, due_date: e.due_date,
      status: e.status, status_label: STATUS[e.status], paid_at: e.paid_at, method_label: r.method_label, pix_code: e.status === 'aberto' ? e.pix_code : null,
      pay_link: e.status === 'aberto' ? e.pay_link : null, has_file: !!e.file, file_name: e.file ? e.file_name : null, alert: r.alert,
      ...(e.status === 'aberto' && e.received_cents ? { saldo_cents: openCents(e) } : {}), // 122: recibo parcial da fatura
    };
  });
  if (a.audience === 'cliente') {
    const linked = new Set(db.prepare("SELECT source_ref FROM fin_entries WHERE company_id = ? AND source = 'multa'").all(companyId).map((x) => x.source_ref));
    if (hasTable('fleet_fines')) {
      for (const f of db.prepare(`SELECT * FROM fleet_fines WHERE company_id = ? AND charge IN ('cobrar','cobrada','recebida') AND doc IN (${ph}) ORDER BY id DESC LIMIT 100`).all(companyId, ...docs)) {
        if (linked.has(String(f.id))) continue;
        const v = f.charged_cents ?? f.amount_cents;
        if (!v) continue;
        const paid = f.charge === 'recebida';
        items.push({
          id: `m${f.id}`, kind: 'multa', description: `Multa de trânsito${f.plate ? ` · ${f.plate}` : ''}${f.infraction_date ? ` · ${f.infraction_date.split('-').reverse().join('/')}` : ''}`,
          ref: f.ait || null, amount_cents: v, due_date: null, status: paid ? 'pago' : 'aberto', status_label: paid ? 'Pago' : 'Em aberto', paid_at: null,
          method_label: null, pix_code: null, pay_link: null, has_file: false, file_name: null, alert: null,
        });
      }
    }
    if (hasTable('reservation_requests')) {
      for (const r of db.prepare(`SELECT r.*, (SELECT checkout_url FROM payments p WHERE p.request_id = r.id AND p.status = 'pendente' ORDER BY p.id DESC LIMIT 1) AS link,
          (SELECT pix_payload FROM payments p WHERE p.request_id = r.id AND p.status = 'pendente' ORDER BY p.id DESC LIMIT 1) AS pix,
          (SELECT paid_at FROM payments p WHERE p.request_id = r.id AND p.status IN ('pago','conciliado') ORDER BY p.id DESC LIMIT 1) AS paid
        FROM reservation_requests r WHERE r.company_id = ? AND r.customer_doc IN (${ph}) AND r.status IN ('aguardando_pagamento','confirmada') ORDER BY r.id DESC LIMIT 50`).all(companyId, ...docs)) {
        const open = r.status === 'aguardando_pagamento';
        items.push({
          id: `r${r.id}`, kind: 'reserva', description: `Reserva ${r.code}`, ref: r.code, amount_cents: r.approved_total_cents ?? r.total_cents, due_date: null,
          status: open ? 'aberto' : 'pago', status_label: open ? 'Aguardando pagamento' : 'Pago', paid_at: r.paid ? today(r.paid) : null,
          method_label: null, pix_code: open ? r.pix || null : null, pay_link: open && /^https:\/\//i.test(r.link || '') ? r.link : null, has_file: false, file_name: null, alert: null,
        });
      }
    }
  }
  const open = items.filter((i) => i.status === 'aberto');
  return {
    audience: a.audience,
    items,
    totals: {
      aberto_cents: open.reduce((s, i) => s + (i.saldo_cents ?? i.amount_cents), 0),
      vencido_cents: open.filter((i) => i.alert?.level === 'vencido').reduce((s, i) => s + (i.saldo_cents ?? i.amount_cents), 0),
      pago_cents: items.filter((i) => i.status === 'pago').reduce((s, i) => s + i.amount_cents, 0),
    },
  };
}

/** Tem algo para mostrar na aba Financeiro? (decide se a aba aparece) */
export function hasFinance(companyId, a, supplier = null) {
  try { return myFinance(companyId, a, supplier).items.length > 0; } catch { return false; }
}

/** Arquivo de um lançamento, só se for do dono da conta e visível. */
export function myFile(companyId, a, supplier, id) {
  const m = /^l?(\d+)$/.exec(String(id || ''));
  const e = m ? db.prepare("SELECT * FROM fin_entries WHERE id = ? AND company_id = ? AND audience = ? AND visible = 1 AND status != 'cancelado'").get(Number(m[1]), companyId, a.audience) : null;
  if (!e || !docsOfAccount(a, supplier).includes(e.doc)) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado', 404);
  return readFile(e);
}

/** Texto curto para o WhatsApp (botão "Avisar o cliente"). */
export function entryText(e, siteUrl) {
  const venc = e.due_date ? ` com vencimento em ${e.due_date.split('-').reverse().join('/')}` : '';
  return [
    e.audience === 'cliente' ? `Olá! Segue a cobrança *${e.description}*${e.ref ? ` (${e.ref})` : ''}: *${brl(e.amount_cents)}*${venc}.` : `Olá! Registramos o pagamento *${e.description}*${e.ref ? ` (${e.ref})` : ''}: *${brl(e.amount_cents)}*${venc}.`,
    e.audience === 'cliente' && e.pix_code ? `\nPix copia e cola:\n${e.pix_code}` : null,
    e.audience === 'cliente' && e.pay_link ? `\nPagar pelo link: ${e.pay_link}` : null,
    siteUrl ? `\nVocê também acompanha tudo em ${siteUrl} (Minha conta › Financeiro).` : null,
  ].filter(Boolean).join('\n');
}

export const META = () => ({ audiences: AUDIENCES, status: STATUS, methods: METHODS });

/** Endereço da Minha conta, derivado do link de acompanhamento configurado no portal. */
function siteUrl() {
  try {
    const v = getSetting('portal_track_url') || enderecoDoSite(1, '/acompanhar');
    return v.replace(/\/acompanhar(\.html)?\/?$/, '/minha-conta');
  } catch { return enderecoDoSite(1, '/minha-conta'); }
}

/** Manda a cobrança (texto + boleto/nota, se houver) no WhatsApp do cliente ou fornecedor. */
export async function notifyEntry(companyId, actor, id, sender, b = {}) {
  pessoaCom229(actor, 'financeiro.editar', 'avisa o cliente de uma cobrança'); // 229 (P-228a): antes só a rota conferia
  const e = getEntry(companyId, id);
  exigirWhatsappDaEmpresa(companyId); // 172 (P-49): cobrança de outra empresa não sai pelo WhatsApp da SAL
  if (!sender?.connected?.()) throw fail('WHATSAPP_DESCONECTADO', 'O WhatsApp não está conectado', 503);
  const phone = String(b.phone || phoneOf(e) || '').replace(/\D/g, '');
  if (!phone) throw fail('SEM_WHATSAPP', 'Não achei o WhatsApp no cadastro. Informe o número.');
  const jid = await sender.check(phone);
  if (!jid) throw fail('SEM_WHATSAPP', 'Esse número não tem WhatsApp');
  await sender.sendText(jid, entryText(e, e.visible ? siteUrl() : null));
  let file = false;
  if (e.file) { const f = readFile(e); await sender.sendFile(jid, f.buffer, f.mime, f.name); file = true; }
  audit(companyId, { type: 'user', id: by(actor) }, 'financeiro.avisado', 'fin_entry', e.id, { file });
  return { ok: true, file };
}

/** Telefone para cobrar: cadastro do cliente, depois a conta do site. */
export function phoneOf(e) {
  let p = e.customer_id ? db.prepare('SELECT phone FROM customers WHERE id = ?').get(e.customer_id)?.phone : null;
  if (!p && e.supplier_id) p = db.prepare('SELECT phone FROM suppliers WHERE id = ?').get(e.supplier_id)?.phone;
  if (!p) p = db.prepare('SELECT phone FROM portal_accounts WHERE company_id = ? AND audience = ? AND doc = ? AND phone IS NOT NULL LIMIT 1').get(e.company_id, e.audience, e.doc)?.phone;
  return p || null;
}

/**
 * Cobranças de clientes para o lembrete automático (avisos.js): em aberto, visíveis no site, com vencimento
 * exatamente em `dueDate`. Cada uma com o texto pronto para o WhatsApp.
 */
export function billingDue(dueDate) {
  const url = siteUrl();
  return db.prepare("SELECT * FROM fin_entries WHERE company_id = 1 AND audience = 'cliente' AND status = 'aberto' AND visible = 1 AND due_date = ?").all(dueDate)
    .map((e) => ({
      id: e.id, due_date: e.due_date, name: e.name, phone: phoneOf(e), has_file: !!e.file,
      vars: {
        descricao: e.description + (e.ref ? ` (${e.ref})` : ''), valor: brl(e.amount_cents), data: e.due_date.split('-').reverse().join('/'),
        pix: e.pix_code ? `\n\nPix copia e cola:\n${e.pix_code}` : '', link: e.pay_link ? `\n\nPagar pelo link: ${e.pay_link}` : '',
        minhaconta: url ? `\n\nVocê também vê e baixa o boleto em ${url} (Minha conta › Financeiro).` : '',
      },
    }));
}

/** Arquivo do lançamento (para anexar no lembrete automático). */
export function entryFileById(id) {
  const e = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(Number(id));
  return readFile(e);
}

