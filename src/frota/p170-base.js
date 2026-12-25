// ---------------------------------------------------------------------------
// FRENTE 170 — PATRIMÔNIO DA FROTA, OS E COMPRAS (paridade LOCAVIA → SAL). Base comum:
//  - RASCUNHOS FINANCEIROS (p170_fin_drafts): tudo o que esta frente gera de obrigação (parcelas de alienação, parcelas
//    da NF de entrada, da ordem de compra, da OS externa, venda de veículo, faturamento de sinistro) nasce como RASCUNHO.
//    Só uma PESSOA com financeiro.aprovar_rascunhos (HUMAN_ONLY) transforma o rascunho em conta a pagar/receber no
//    💰 Financeiro (createEntry, sempre "em aberto", nunca paga sozinha). O Lion nunca aprova. Nada se apaga: rascunho
//    descartado fica marcado.
//  - Cálculos de financiamento (Price e SAC, com entrada, residual e parcelas balão), datas de parcelas (fim de semana:
//    antecipar / postergar / manter) e validação da chave de acesso da NF-e (44 dígitos, dígito verificador módulo 11).
// Documentação: docs/PATRIMONIO-FROTA-170.md
// ---------------------------------------------------------------------------
import { db, DATA_DIR } from '../db.js';
import { comTeto, levarTeto, comLista, tetoDe } from '../core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { can, requirePerm, PermissionError } from '../core/permissions.js';
import { createEntry, docOf } from '../financeiro.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { encrypt, decrypt, sniffMime } from '../crm/documents.js';
import { pessoaComAlguma229 } from '../core/autor-229.js'; // 229 (P-228a); 231 (P-230a)

migration('170_patrimonio_base', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS p170_fin_drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    origin TEXT NOT NULL,                 -- alienacao | nf_entrada | ordem_compra | os | venda_veiculo | sinistro
    origin_id INTEGER NOT NULL,
    seq INTEGER NOT NULL DEFAULT 1,       -- nº da parcela dentro da origem
    label TEXT,                           -- "Parcela 3/48", "Entrada", "Residual"...
    audience TEXT NOT NULL,               -- fornecedor (a pagar) | cliente (a receber)
    doc TEXT NOT NULL, name TEXT,
    description TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    due_date TEXT NOT NULL,
    method TEXT, plate TEXT,
    status TEXT NOT NULL DEFAULT 'rascunho', -- rascunho | aprovado | descartado
    fin_entry_id INTEGER,
    note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL,
    decided_by INTEGER, decided_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_p170_drafts ON p170_fin_drafts(company_id, status, due_date);
  CREATE INDEX IF NOT EXISTS idx_p170_drafts_origin ON p170_fin_drafts(company_id, origin, origin_id);
  CREATE TABLE IF NOT EXISTS p170_expense_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL, code TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_p170_expgroups ON p170_expense_groups(company_id, name);
  CREATE TABLE IF NOT EXISTS p170_doc_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,                   -- Boleto bancário, Fatura, Nota fiscal, Contrato...
    number_pattern TEXT,                  -- padrão do nº do documento nos pagamentos (texto livre, ex.: "AL-{contrato}/{parcela}")
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_p170_doctypes ON p170_doc_types(company_id, name);
  CREATE TABLE IF NOT EXISTS p170_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    kind TEXT NOT NULL, ref_id INTEGER NOT NULL,   -- desmobilizacao | venda | sinistro | nf_entrada | ordem_compra
    file TEXT NOT NULL, name TEXT, mime TEXT, size INTEGER,
    user_id INTEGER, at INTEGER NOT NULL, removed_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_p170_files ON p170_files(company_id, kind, ref_id);`);
});

export const ORIGINS = { alienacao: 'Contrato de alienação', nf_entrada: 'NF de entrada', ordem_compra: 'Ordem de compra', os: 'Ordem de serviço', venda_veiculo: 'Venda de veículo', sinistro: 'Faturamento de sinistro' };
export const DRAFT_STATUS = { rascunho: 'Rascunho (aguarda aprovação)', aprovado: 'Aprovado (lançado no Financeiro)', descartado: 'Descartado' };
export const WEEKEND = { manter: 'Manter a data', antecipar: 'Antecipar para sexta-feira', postergar: 'Postergar para segunda-feira' };
export const METHODS = { boleto: 'Boleto', pix: 'Pix', transferencia: 'Transferência', cartao: 'Cartão', dinheiro: 'Dinheiro', debito_automatico: 'Débito automático', cheque: 'Cheque', a_definir: 'A definir', outro: 'Outro' };

export const now = () => Math.floor(Date.now() / 1000);
export const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
export const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
export const longTxt = (v, max = 4000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
export const flag = (v) => (v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim' ? 1 : 0);
export const who = (actor) => ({ type: actor?.type === 'user' ? 'user' : (actor?.type || 'system'), id: actor?.user?.id ?? null });
export const uid = (actor) => actor?.user?.id ?? null;
export const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);

/** Valor em reais (número, "1.234,56", "1234.56", "R$ 10") → centavos; vazio → null. */
export function cents(v, label = 'Valor', { allowZero = true } = {}) {
  if (v === '' || v == null) return null;
  let n;
  if (typeof v === 'number') n = v;
  else {
    const s = String(v).replace(/[R$\s]/g, '');
    // 181: "80.000" (ponto de milhar, sem centavos) é oitenta mil — antes virava R$ 80,00. "1234.56" continua decimal.
    n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s);
  }
  if (!Number.isFinite(n) || n < 0 || (!allowZero && n === 0)) throw fail('VALOR_INVALIDO', `${label}: valor inválido`);
  return Math.round(n * 100);
}
/** Quantidade (aceita fração "1,5") → milésimos. */
export function milli(v, label = 'Quantidade', def = 1000) {
  if (v === '' || v == null) return def;
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0 || n > 1e6) throw fail('QTD_INVALIDA', `${label}: quantidade inválida`);
  return Math.round(n * 1000);
}
/** Percentual ("1,25" = 1,25%) → pontos-base ×100 (1,25% = 12500, seis casas como no LOCAVIA "% 0,000000"). */
export function ratePpm(v, label = 'Taxa') {
  if (v === '' || v == null) return null;
  const n = Number(String(v).replace('%', '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 100) throw fail('TAXA_INVALIDA', `${label}: percentual inválido`);
  return Math.round(n * 10000);
}
export const pct = (ppm) => (ppm == null ? null : ppm / 10000);
export function date(v, label = 'Data', { required = false } = {}) {
  if (v === '' || v == null) { if (required) throw fail('DATA_OBRIGATORIA', `${label}: informe a data`); return null; }
  const s = String(v).trim();
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const iso = br ? `${br[3]}-${br[2]}-${br[1]}` : s.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || Number.isNaN(Date.parse(`${iso}T12:00:00Z`))) throw fail('DATA_INVALIDA', `${label}: data inválida`);
  return iso;
}
export function enumOf(map, v, label, def = null) {
  if (v === '' || v == null) return def;
  if (!Object.prototype.hasOwnProperty.call(map, v)) throw fail('OPCAO_INVALIDA', `${label}: opção inválida`);
  return v;
}
export const onlyDigits = (v) => String(v ?? '').replace(/\D/g, '');

// ---------- datas ----------
const D = (iso) => new Date(`${iso}T12:00:00Z`);
const ISO = (d) => d.toISOString().slice(0, 10);
const okIso = (iso) => typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(D(iso).getTime());
/** Limite de parcelas aceito em qualquer cálculo (30 anos mensais): protege contra valores absurdos gravados. */
export const MAX_N = 360;
export function addDays(iso, n) { if (!okIso(iso)) return null; const d = D(iso); d.setUTCDate(d.getUTCDate() + n); return ISO(d); }
/** Soma meses mantendo o dia (31/01 + 1 mês = 28 ou 29/02). */
export function addMonths(iso, n) {
  if (!okIso(iso)) return null;
  const d = D(iso); const day = d.getUTCDate();
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1, 12));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0, 12)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return ISO(t);
}
/** Vencimento no sábado/domingo: antecipar (sexta), postergar (segunda) ou manter. Feriados não são considerados. */
export function weekend(iso, mode = 'manter') {
  if (!okIso(iso)) return null;
  const wd = D(iso).getUTCDay();
  if (mode === 'antecipar') return wd === 6 ? addDays(iso, -1) : wd === 0 ? addDays(iso, -2) : iso;
  if (mode === 'postergar') return wd === 6 ? addDays(iso, 2) : wd === 0 ? addDays(iso, 1) : iso;
  return iso;
}
/** Divide um total em n parcelas (diferença de centavos na 1ª). */
export function split(total, n) {
  const base = Math.floor(total / n); const rest = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i === 0 ? rest : 0));
}
/**
 * Parcelas de uma forma de pagamento: n parcelas a partir do 1º vencimento, a cada `interval` dias (0 ou vazio = mensal).
 * Devolve [{ seq, due_date, amount_cents }].
 */
export function installments({ total, n = 1, first_due, interval_days = 0, weekend: wk = 'manter' }) {
  const k = Math.max(1, Math.min(MAX_N, Math.round(Number(n) || 1)));
  const parts = split(total, k);
  return parts.map((c, i) => {
    const raw = Number(interval_days) > 0 ? addDays(first_due, i * Number(interval_days)) : addMonths(first_due, i);
    return { seq: i + 1, due_date: weekend(raw, wk), amount_cents: c };
  });
}

// ---------- financiamento ----------
/**
 * Tabela do financiamento. `principal` = valor financiado (centavos); `rate` = taxa mensal em fração (0,0199 = 1,99%);
 * n parcelas mensais; balões [{ n: nº da parcela, cents }]; residual pago junto com a última parcela (ou depois).
 * Price: parcela fixa (parcela = (principal − VP(balões) − VP(residual)) × i / (1 − (1+i)^−n)).
 * SAC: amortização constante de (principal − balões − residual) / n; juros sobre o saldo.
 * Linhas: { parcela, juros, amortizacao, balao, saldo } em centavos.
 */
export function schedule({ principal, rate, n, system = 'price', balloons = [], residual = 0 }) {
  const i = Number(rate) || 0;
  const N = Math.max(1, Math.min(MAX_N, Math.round(Number(n) || 1)));
  const bal = new Map(); for (const b of balloons) bal.set(Number(b.n), (bal.get(Number(b.n)) || 0) + Number(b.cents || 0));
  const pv = (c, k) => (i ? c / (1 + i) ** k : c);
  let pmt = 0; let amortConst = 0;
  const sumBal = [...bal.values()].reduce((a, b) => a + b, 0);
  if (system === 'sac') amortConst = (principal - sumBal - residual) / N;
  else {
    const base = principal - [...bal.entries()].reduce((a, [k, c]) => a + pv(c, k), 0) - pv(residual, N);
    pmt = i ? base * i / (1 - (1 + i) ** -N) : base / N;
  }
  let saldo = principal;
  const rows = [];
  // tudo em centavos inteiros: a última parcela absorve os centavos de arredondamento (o saldo fecha em zero)
  const P = Math.round(pmt); const A = Math.round(amortConst);
  for (let k = 1; k <= N; k += 1) {
    const juros = Math.round(saldo * i);
    const balao = Math.round(bal.get(k) || 0);
    let amort = system === 'sac' ? A : P - juros;
    if (k === N) amort = saldo - balao - Math.round(residual);
    const parcela = amort + juros;
    saldo = saldo - amort - balao;
    rows.push({ n: k, parcela, juros, amortizacao: amort, balao, saldo: Math.max(0, saldo - (k === N ? Math.round(residual) : 0)) });
  }
  return rows;
}
/** Taxa mensal implícita quando se conhece a parcela (Price) — bisseção, 1e-10. */
export function impliedRate({ principal, n, pmt, balloons = [], residual = 0 }) {
  const N = Math.max(1, Math.min(MAX_N, Math.round(Number(n) || 1)));
  const f = (i) => { let v = 0; for (let k = 1; k <= N; k += 1) v += pmt / (1 + i) ** k; for (const b of balloons) v += b.cents / (1 + i) ** b.n; v += residual / (1 + i) ** N; return v - principal; };
  if (f(0) <= 0) return 0;
  let lo = 0; let hi = 1;
  for (let it = 0; it < 200; it += 1) { const mid = (lo + hi) / 2; if (f(mid) > 0) lo = mid; else hi = mid; if (hi - lo < 1e-12) break; }
  return (lo + hi) / 2;
}

// ---------- NF-e ----------
/**
 * Chave de acesso da NF-e/NFC-e: 44 dígitos = cUF(2) AAMM(4) CNPJ/CPF do emitente(14) modelo(2) série(3) número(9)
 * forma de emissão(1) código numérico(8) DV(1). DV: módulo 11 com pesos 2 a 9 da direita para a esquerda sobre os 43
 * primeiros dígitos; resto 0 ou 1 → DV 0; senão DV = 11 − resto.
 * Fonte: Manual de Orientação do Contribuinte da NF-e (MOC 7.0), "Visão Geral", item 2.2.6.2 "Cálculo do Dígito
 * Verificador da Chave de Acesso da NF-e" — portal oficial
 * https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=ndIjl+iEFdE=
 * Conferido no portal oficial em 23/12/2026 (frente 211, P-170-07): a regra é esta, e o exemplo do próprio manual
 * (soma das ponderações 644, resto 6, DV 5) está em test/211-h-chave-nfe.test.js.
 */
export function nfeKeyDv(first43) {
  let sum = 0; let w = 2;
  for (let k = first43.length - 1; k >= 0; k -= 1) { sum += Number(first43[k]) * w; w = w === 9 ? 2 : w + 1; }
  const r = sum % 11;
  return r < 2 ? 0 : 11 - r;
}
export function parseNfeKey(v) {
  const k = onlyDigits(v);
  if (!k) return null;
  if (k.length !== 44) throw fail('CHAVE_INVALIDA', 'Chave de acesso: são 44 dígitos');
  if (nfeKeyDv(k.slice(0, 43)) !== Number(k[43])) throw fail('CHAVE_INVALIDA', 'Chave de acesso: o dígito verificador não confere (confira a digitação)');
  return { chave: k, uf: k.slice(0, 2), aamm: k.slice(2, 6), emitente: k.slice(6, 20), modelo: k.slice(20, 22), serie: String(Number(k.slice(22, 25))), numero: String(Number(k.slice(25, 34))) };
}
/** CFOP: só o formato (4 dígitos). O código certo de cada operação é do contador (P-170-04). */
export function cfop(v) {
  const s = onlyDigits(v);
  if (!s) return null;
  if (s.length !== 4) throw fail('CFOP_INVALIDO', 'CFOP: são 4 dígitos');
  return s;
}

// ---------- tabelas auxiliares (grupo de despesas, tipo de documento) ----------
const auxPerm = (actor) => { if (!['manutencao.editar', 'compras.gerenciar', 'estoque.movimentar', 'frota.editar', 'financeiro.editar'].some((p) => can(actor, p))) throw new PermissionError('Sem permissão para cadastrar tabelas auxiliares'); };
const AUX = { grupos: 'p170_expense_groups', 'tipos-documento': 'p170_doc_types' };
export function listAux(cid, kind) {
  const t = AUX[kind]; if (!t) throw fail('NAO_ENCONTRADO', 'Tabela desconhecida', 404);
  return db.prepare(`SELECT * FROM ${t} WHERE company_id = ? ORDER BY active DESC, name`).all(cid);
}
export function saveAux(cid, actor, kind, id, b = {}) {
  auxPerm(actor);
  const t = AUX[kind]; if (!t) throw fail('NAO_ENCONTRADO', 'Tabela desconhecida', 404);
  const name = txt(b.name, 120); if (!name) throw fail('SEM_DESCRICAO', 'Informe a descrição');
  const extra = kind === 'grupos' ? { code: txt(b.code, 40) } : { number_pattern: txt(b.number_pattern, 80) };
  const active = b.active === undefined ? 1 : flag(b.active);
  const t0 = now();
  try {
    if (id) {
      const cur = db.prepare(`SELECT id FROM ${t} WHERE id = ? AND company_id = ?`).get(Number(id), cid);
      if (!cur) throw fail('NAO_ENCONTRADO', 'Registro não encontrado', 404);
      const cols = { name, ...extra, active };
      db.prepare(`UPDATE ${t} SET ${Object.keys(cols).map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(cols), t0, cur.id);
      audit(cid, who(actor), `p170.${kind}_editado`, t, cur.id, { name });
      return db.prepare(`SELECT * FROM ${t} WHERE id = ?`).get(cur.id);
    }
    const cols = { company_id: cid, name, ...extra, active, created_at: t0, updated_at: t0 };
    const nid = Number(db.prepare(`INSERT INTO ${t} (${Object.keys(cols).join(', ')}) VALUES (${Object.keys(cols).map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
    audit(cid, who(actor), `p170.${kind}_criado`, t, nid, { name });
    return db.prepare(`SELECT * FROM ${t} WHERE id = ?`).get(nid);
  } catch (e) { if (/UNIQUE/.test(e.message)) throw fail('DUPLICADO', 'Já existe um registro com essa descrição', 409); throw e; }
}
export function auxName(table, cid, id) { return id ? db.prepare(`SELECT name FROM ${table} WHERE id = ? AND company_id = ?`).pluck().get(Number(id), cid) ?? null : null; }
export function auxId(table, cid, v, label) {
  if (v === '' || v == null) return null;
  const r = db.prepare(`SELECT id FROM ${table} WHERE id = ? AND company_id = ?`).pluck().get(Number(v), cid);
  if (!r) throw fail('OPCAO_INVALIDA', `${label}: escolha um registro da lista`);
  return r;
}

// ---------- rascunhos financeiros ----------
// 231 (P-230a): conjunto FECHADO das permissões das operações que chamam createDrafts — OC (compras.gerenciar), NF de
// entrada (compras.nf_entrada), alienação: parcelas e quitação (frota.alienacao), venda de veículo (frota.vender), OS
// (manutencao.editar) e faturamento do sinistro (sinistros.decidir). E das que chamam addFile — anexo de desmobilização,
// venda e multa (frota.editar), NF de entrada e XML importado (compras.nf_entrada), ordem de compra (compras.gerenciar).
// Operação nova que chame uma das duas com outra permissão tem de entrar aqui (test/231-b-doze.test.js).
export const PERMS_RASCUNHO_231 = ['compras.gerenciar', 'compras.nf_entrada', 'frota.alienacao', 'frota.vender', 'manutencao.editar', 'sinistros.decidir'];
export const PERMS_ANEXO_231 = ['frota.editar', 'compras.nf_entrada', 'compras.gerenciar'];
/** Grava rascunhos (não mexe no Financeiro). list: [{ seq, label, audience, doc, name, description, amount_cents, due_date, method, plate }]. */
export function createDrafts(cid, actor, origin, originId, list) {
  pessoaComAlguma229(actor, PERMS_RASCUNHO_231, 'gera rascunhos financeiros'); // 229 (P-228a): antes só a rota conferia. 231 (P-230a): uma das permissões das operações que geram rascunho
  if (!ORIGINS[origin]) throw fail('ORIGEM_INVALIDA', 'Origem inválida');
  if (!list.length) throw fail('SEM_PARCELAS', 'Nada a gerar: não há parcelas');
  const t = now();
  const ins = db.prepare(`INSERT INTO p170_fin_drafts (company_id, origin, origin_id, seq, label, audience, doc, name, description, amount_cents, due_date, method, plate, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const ids = [];
  for (const [k, x] of list.entries()) {
    const doc = docOf(x.doc);
    if (!doc) throw fail('DOC_INVALIDO', `${x.label || `Parcela ${k + 1}`}: informe um CPF/CNPJ válido de quem ${x.audience === 'cliente' ? 'paga' : 'recebe'}`);
    if (!(x.amount_cents > 0)) throw fail('VALOR_INVALIDO', `${x.label || `Parcela ${k + 1}`}: valor deve ser maior que zero`);
    if (!x.due_date) throw fail('DATA_OBRIGATORIA', `${x.label || `Parcela ${k + 1}`}: informe o vencimento`);
    ids.push(Number(ins.run(cid, origin, Number(originId), x.seq ?? k + 1, txt(x.label, 80), x.audience === 'cliente' ? 'cliente' : 'fornecedor', doc, txt(x.name, 160),
      txt(x.description, 200), x.amount_cents, x.due_date, txt(x.method, 30), txt(x.plate, 10), uid(actor), t).lastInsertRowid));
  }
  audit(cid, who(actor), 'p170.rascunhos_gerados', 'p170_fin_drafts', Number(originId), { origin, qtd: ids.length, total_cents: list.reduce((a, x) => a + x.amount_cents, 0) });
  return ids;
}
export const draftsOf = (cid, origin, originId) => db.prepare('SELECT * FROM p170_fin_drafts WHERE company_id = ? AND origin = ? AND origin_id = ? ORDER BY status = \'descartado\', seq, id').all(cid, origin, Number(originId));
export const liveDrafts = (cid, origin, originId) => db.prepare("SELECT * FROM p170_fin_drafts WHERE company_id = ? AND origin = ? AND origin_id = ? AND status != 'descartado' ORDER BY seq").all(cid, origin, Number(originId));
/** Descarta os rascunhos pendentes de uma origem. Se algum já foi aprovado, recusa (cancele antes no Financeiro). */
export function discardOrigin(cid, actor, origin, originId, reason, { allowApproved = false } = {}) {
  // 228 (P-227a): com autor, só PESSOA descarta rascunho financeiro (o Lion e as rotinas não). A permissão é a do módulo que
  // chama (estorno da compra, da nota, da alienação, devolução da venda) e já foi conferida lá. Sem autor: como antes.
  if (actor && (actor.type !== 'user' || !actor.user?.id)) throw new PermissionError('Só uma pessoa da equipe descarta rascunhos financeiros (o Lion e as automações não).');
  const approved = db.prepare(`SELECT d.id, d.label, d.fin_entry_id, e.status AS fin_status FROM p170_fin_drafts d LEFT JOIN fin_entries e ON e.id = d.fin_entry_id
    WHERE d.company_id = ? AND d.origin = ? AND d.origin_id = ? AND d.status = 'aprovado'`).all(cid, origin, Number(originId));
  const alive = approved.filter((a) => a.fin_status !== 'cancelado');
  if (alive.length && !allowApproved) {
    throw Object.assign(fail('JA_APROVADO', `Há ${alive.length} parcela(s) já lançada(s) no Financeiro (${alive.slice(0, 5).map((a) => `lançamento #${a.fin_entry_id}`).join(', ')}). Cancele-as no Financeiro antes de reabrir.`, 409), { entries: alive });
  }
  const r = db.prepare("UPDATE p170_fin_drafts SET status = 'descartado', note = ?, decided_by = ?, decided_at = ? WHERE company_id = ? AND origin = ? AND origin_id = ? AND status = 'rascunho'")
    .run(txt(reason, 300), uid(actor), now(), cid, origin, Number(originId));
  if (r.changes) audit(cid, who(actor), 'p170.rascunhos_descartados', 'p170_fin_drafts', Number(originId), { origin, qtd: r.changes });
  return { discarded: r.changes, approved_alive: alive };
}

export function listDrafts(cid, actor, { status = 'rascunho', origin = '' } = {}) {
  if (!can(actor, 'financeiro.ver') && !can(actor, 'financeiro.aprovar_rascunhos')) throw new PermissionError('Sem permissão para ver os rascunhos financeiros');
  const where = ['company_id = ?']; const args = [cid];
  if (status && DRAFT_STATUS[status]) { where.push('status = ?'); args.push(status); }
  if (origin && ORIGINS[origin]) { where.push('origin = ?'); args.push(origin); }
  const list = ((brutas) => levarTeto(brutas, brutas
    .map((d) => ({ ...d, origin_label: ORIGINS[d.origin], status_label: DRAFT_STATUS[d.status] }))))(comTeto(`SELECT * FROM p170_fin_drafts WHERE ${where.join(' AND ')} ORDER BY due_date, id`, args, 1000));
  return { list, ...tetoDe(list), total_cents: list.reduce((a, d) => a + d.amount_cents, 0) };
}
/** Aprovação humana: cada rascunho vira um lançamento em aberto no Financeiro (fonte p170_<origem>). */
/** Ganchos por origem, chamados na mesma transação depois que um rascunho vira lançamento (ex.: venda liga a desmobilização). */
export const ON_APPROVED = {};
export function approveDrafts(cid, actor, ids = [], note = '') {
  requirePerm(actor, 'financeiro.aprovar_rascunhos', 'Só quem aprova rascunhos financeiros (pessoa) lança no Financeiro');
  const list = (Array.isArray(ids) ? ids : [ids]).map(Number).filter((x) => x > 0).slice(0, 500);
  if (!list.length) throw fail('SEM_SELECAO', 'Escolha os rascunhos a aprovar');
  const out = [];
  db.transaction(() => {
    for (const id of list) {
      const d = db.prepare('SELECT * FROM p170_fin_drafts WHERE id = ? AND company_id = ?').get(id, cid);
      if (!d) throw fail('NAO_ENCONTRADO', `Rascunho #${id} não encontrado`, 404);
      if (d.status !== 'rascunho') throw fail('SITUACAO_INVALIDA', `Rascunho #${id} já está ${DRAFT_STATUS[d.status].toLowerCase()}`, 409);
      const e = createEntry(cid, actor, { audience: d.audience, doc: d.doc, name: d.name, description: d.description, amount: d.amount_cents / 100, due_date: d.due_date,
        method: ['pix', 'boleto', 'cartao', 'transferencia', 'dinheiro'].includes(d.method) ? d.method : undefined, plate: d.plate || undefined, visible: d.audience === 'cliente' ? 1 : 0,
        notes: `Gerado por ${ORIGINS[d.origin]} #${d.origin_id}${d.label ? ` — ${d.label}` : ''} (rascunho #${d.id}, aprovado por pessoa)`, source: `p170_${d.origin}`.slice(0, 20), source_ref: `p170:${d.id}` });
      db.prepare("UPDATE p170_fin_drafts SET status = 'aprovado', fin_entry_id = ?, decided_by = ?, decided_at = ?, note = COALESCE(?, note) WHERE id = ?").run(e.id, uid(actor), now(), txt(note, 300), d.id);
      ON_APPROVED[d.origin]?.(cid, d, e);
      out.push({ draft_id: d.id, fin_entry_id: e.id });
    }
  })();
  audit(cid, who(actor), 'p170.rascunhos_aprovados', 'p170_fin_drafts', list[0], { ids: list, qtd: out.length });
  return { approved: out };
}
export function discardDrafts(cid, actor, ids = [], reason = '') {
  requirePerm(actor, 'financeiro.aprovar_rascunhos', 'Só quem aprova rascunhos financeiros descarta rascunhos');
  const list = (Array.isArray(ids) ? ids : [ids]).map(Number).filter((x) => x > 0).slice(0, 500);
  if (!list.length) throw fail('SEM_SELECAO', 'Escolha os rascunhos');
  if (!txt(reason)) throw fail('SEM_MOTIVO', 'Diga o motivo do descarte');
  let n = 0;
  for (const id of list) n += db.prepare("UPDATE p170_fin_drafts SET status = 'descartado', note = ?, decided_by = ?, decided_at = ? WHERE id = ? AND company_id = ? AND status = 'rascunho'").run(txt(reason, 300), uid(actor), now(), id, cid).changes;
  audit(cid, who(actor), 'p170.rascunhos_descartados', 'p170_fin_drafts', list[0], { ids: list, qtd: n, motivo: txt(reason, 300) });
  return { discarded: n };
}

// ---------- anexos (cifrados em DATA_DIR/patrimonio-170) ----------
const FILES_DIR = () => path.join(DATA_DIR, 'patrimonio-170');
export const FILE_KINDS = { desmobilizacao: 'Desmobilização', venda: 'Venda de veículo', sinistro: 'Sinistro', nf_entrada: 'NF de entrada', ordem_compra: 'Ordem de compra' };
const FILE_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'application/xml', 'text/xml'];
export function addFile(cid, actor, kind, refId, file) {
  pessoaComAlguma229(actor, PERMS_ANEXO_231, 'anexa arquivo'); // 229 (P-228a): antes só a rota conferia. 231 (P-230a): uma das permissões das operações que anexam
  if (!FILE_KINDS[kind]) throw fail('TIPO_INVALIDO', 'Tipo de anexo inválido');
  if (!file?.buffer?.length) throw fail('SEM_ARQUIVO', 'Escolha o arquivo');
  if (file.buffer.length > 10 * 1024 * 1024) throw fail('ARQUIVO_GRANDE', 'Arquivo acima de 10 MB');
  let mime = sniffMime(file.buffer);
  if (!mime && /^\uFEFF?\s*<(\?xml|nfeProc|NFe)/.test(file.buffer.subarray(0, 200).toString('utf8'))) mime = 'application/xml';
  if (!FILE_MIMES.includes(mime)) throw fail('TIPO_ARQUIVO', 'Envie PDF, imagem (JPG, PNG, WEBP) ou XML');
  fs.mkdirSync(FILES_DIR(), { recursive: true });
  const name = `${cid}-${kind}-${crypto.randomBytes(8).toString('hex')}`;
  fs.writeFileSync(path.join(FILES_DIR(), name), encrypt(file.buffer, `p170:${name}`));
  const id = Number(db.prepare('INSERT INTO p170_files (company_id, kind, ref_id, file, name, mime, size, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, kind, Number(refId), name, txt(file.originalname, 160) || 'anexo', mime, file.buffer.length, uid(actor), now()).lastInsertRowid);
  audit(cid, who(actor), 'p170.anexo', kind, Number(refId), { file_id: id });
  return { id };
}
export const filesOf = (cid, kind, refId) => db.prepare('SELECT id, name, mime, size, user_id, at FROM p170_files WHERE company_id = ? AND kind = ? AND ref_id = ? AND removed_at IS NULL ORDER BY id').all(cid, kind, Number(refId));
export function readFile(cid, kind, refId, fileId) {
  const f = db.prepare('SELECT * FROM p170_files WHERE id = ? AND company_id = ? AND kind = ? AND ref_id = ? AND removed_at IS NULL').get(Number(fileId), cid, kind, Number(refId));
  if (!f) throw fail('NAO_ENCONTRADO', 'Anexo não encontrado', 404);
  return { buffer: decrypt(fs.readFileSync(path.join(FILES_DIR(), path.basename(f.file))), `p170:${f.file}`), name: f.name, mime: f.mime };
}
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
