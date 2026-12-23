// ---------------------------------------------------------------------------
// Planejamento, orçamento e BI (Missão M17).
//  CENTROS DE CUSTO (cost_centers): hierárquicos (centro-mãe), por empresa do sistema, com código único e
//    unidade/filial opcional (units, M01). Nada é apagado: centro que não serve mais é desativado. A
//    movimentação de caixa (fin_movements, M08) já tinha o campo de texto "centro de custo": o realizado liga
//    o texto ao centro cadastrado pelo CÓDIGO ou pelo NOME (sem diferença de maiúsculas/acentos). Nenhuma
//    coluna nova foi criada nas tabelas do Financeiro (os fluxos existentes não mudam).
//  ORÇAMENTO ANUAL (budgets + budget_lines): por ano e, opcionalmente, por CNPJ do grupo. Versões numeradas:
//    rascunho → aprovado (só uma PESSOA com orcamento.aprovar, conferindo o total visto). Versão aprovada fica
//    TRAVADA; para mudar, "revisar" cria uma nova versão (rascunho) copiando as linhas; quando a revisão é
//    aprovada, a anterior vira "substituída" (fica guardada). Rascunho que não serve é "descartado" (fica).
//    Linhas: mês × categoria gerencial (fin_categories) × centro de custo opcional, em centavos (sempre
//    positivos; receita ou despesa vem do tipo da categoria). Pode nascer vazio, copiando outra versão ou do
//    REALIZADO do ano anterior (caixa) ± %. Importa/exporta XLSX (e exporta CSV) no mesmo layout.
//  ORÇADO × REALIZADO: base CAIXA (movimentações das contas, sem transferências; estornos se anulam) ou base
//    COMPETÊNCIA (lançamentos contábeis LANÇADOS, M15, ligados às categorias pelo de-para "categoria → conta").
//    Cada valor realizado vai para a linha orçada mais próxima (a própria categoria ou a categoria-mãe; o
//    mesmo para o centro de custo); o que não tem linha aparece como "não orçado". Variação em R$ e %, no mês
//    e no acumulado do ano (YTD), por categoria e centro de custo; estouro destacado; lista das movimentações
//    (drill-down) só para quem vê o Financeiro (caixa) ou a Contabilidade (competência).
//  RELATÓRIOS (hub de BI): relatórios exportáveis (CSV/XLSX) de todos os módulos; cada um exige a permissão
//    do próprio módulo além de relatorios.ver. Nada é inventado: só lê o que já está no sistema.
//  PERMISSÕES orcamento.ver, orcamento.editar, orcamento.aprovar e relatorios.ver só de pessoas (HUMAN_ONLY).
// Documentação: docs/ORCAMENTO-BI.md
// ---------------------------------------------------------------------------
import express from 'express';
import multer from 'multer';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { isoDate, fmtDoc, ValidationError } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { readXlsx, writeXlsx } from './core/xlsx.js';
import { parseCents, ensureCategories } from './caixa.js';          // fin_categories, fin_movements, fin_accounts (046)
import { dreData, DRE_GROUPS } from './contabilidade.js';                      // acc_* (052)
import { profitability } from './frota/rentabilidade.js';          // 037
import { STATUS as OS_STATUS, KINDS as OS_KINDS, osNumber } from './frota/ordens.js';
import { STATUS as SIN_STATUS, KINDS as SIN_KINDS, sinNumber } from './frota/sinistros.js';
import { STATUS as COMPRA_STATUS, rqNumber, pcNumber } from './compras.js';
import { FINE_STATUS, CHARGE as FINE_CHARGE } from './frota/multas.js';
import { BONDS } from './rh.js';
import { DEADLINE_STATUS, code as jurCode } from './juridico.js';
import { INVOICE_STATUS, INVOICE_UNIT_SQL } from './faturamento.js';
import { ENTRY_UNIT_SQL } from './financeiro.js';                      // 195 (P-193a): unidade do lançamento (a dele ou a do carro da placa)
import './frota/combustivel.js';                                   // fleet_fuelings, fleet_tolls (054)
import './empresas.js';                                            // legal_entities, units (042)
import { scopeOf, visibleVehicleIds } from './core/escopo.js';
import { separadorCsv } from './core/csv-separador.js'; // 214 (P-209e): separador pelo arquivo, não só pela primeira linha
import { regionalDaConsulta, comRegional193, AVISO_SEM_UNIDADE } from './regional-193.js'; // 193 (P-183a): regional nos relatórios com unidade                          // filtro de unidade dos relatórios (108)
import { checkAlcada } from './alcadas.js';                          // 067: alçadas de aprovação (sem regra = como antes)
import { splitsByMovement, expandMovement, splitLabel } from './fin-gestao.js'; // 103: rateio entre centros de custo
import { buildTablePdf } from './bi-pdf.js';                         // 139: PDF do relatório (sem biblioteca nova)
import { marcaPdf } from './core/marca.js';                       // 163: logo oficial SAL no PDF do relatório
import { escopoP55 } from './core/escopo-p55.js'; // 172 (P-55)

migration('055_orcamento_bi', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS cost_centers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    code TEXT NOT NULL,                         -- código curto (é o que se digita no campo "centro de custo" do caixa)
    name TEXT NOT NULL,
    parent_id INTEGER REFERENCES cost_centers(id),
    unit_id INTEGER,                            -- unidade/filial (units), opcional
    active INTEGER NOT NULL DEFAULT 1,          -- desativado (nunca apagado)
    notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, code)
  );
  CREATE TABLE IF NOT EXISTS budgets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    year INTEGER NOT NULL,
    entity_id INTEGER,                          -- CNPJ do grupo (legal_entities); vazio = grupo todo
    version INTEGER NOT NULL,                   -- 1, 2, 3... por (empresa, ano, CNPJ)
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'rascunho',    -- rascunho | aprovado | substituido | descartado
    origin TEXT NOT NULL DEFAULT 'vazio',       -- vazio | realizado | copia | revisao | importado
    based_on INTEGER,                           -- versão de origem (cópia/revisão)
    origin_pct REAL,                            -- % aplicado sobre o realizado do ano anterior
    notes TEXT,
    approved_by INTEGER, approved_at INTEGER, approved_total_cents INTEGER,
    superseded_at INTEGER, superseded_by INTEGER,
    discarded_at INTEGER, discarded_by INTEGER, discard_reason TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_budgets_version ON budgets(company_id, year, IFNULL(entity_id, 0), version);
  CREATE INDEX IF NOT EXISTS idx_budgets_status ON budgets(company_id, year, status);
  CREATE TABLE IF NOT EXISTS budget_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    budget_id INTEGER NOT NULL REFERENCES budgets(id),
    category_id INTEGER NOT NULL,               -- fin_categories
    cost_center_id INTEGER,                     -- cost_centers (opcional)
    month INTEGER NOT NULL,                     -- 1..12
    amount_cents INTEGER NOT NULL DEFAULT 0,    -- sempre ≥ 0 (receita/despesa vem da categoria)
    updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_budget_lines_key ON budget_lines(budget_id, category_id, IFNULL(cost_center_id, 0), month);`);
});

// ========================================================================== CONSTANTES E UTILITÁRIOS
export const BUDGET_STATUS = { rascunho: 'Rascunho', aprovado: 'Aprovado', substituido: 'Substituído por revisão', descartado: 'Descartado' };
export const ORIGINS = { vazio: 'Em branco', realizado: 'Realizado do ano anterior', copia: 'Cópia de outra versão', revisao: 'Revisão da versão aprovada', importado: 'Planilha' };
export const BASES = { caixa: 'Regime de caixa (movimentações das contas)', competencia: 'Competência (lançamentos contábeis)' };
export const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const BUDGET_COLUMNS = ['categoria_id', 'categoria', 'tipo', 'centro_custo', ...MONTHS, 'total'];

const now = () => Math.floor(Date.now() / 1000);
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const notFound = (msg) => fail('NAO_ENCONTRADO', msg, 404);
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const norm = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '');
const dec = (c) => (Number(c || 0) / 100).toFixed(2).replace('.', ',');
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const sum = (l, f = (x) => x) => l.reduce((s, x) => s + f(x), 0);
const zeros = () => Array(12).fill(0);
/** Variação: realizado − orçado; % sobre o orçado em módulo (null sem orçado), com 1 casa. */
export function variance(orcado, realizado) {
  const v = realizado - orcado;
  return { orcado_cents: orcado, realizado_cents: realizado, variacao_cents: v, variacao_pct: orcado ? Math.round((v / Math.abs(orcado)) * 1000) / 10 : null };
}
/** Desfavorável: despesa acima do orçado ou receita abaixo. */
const unfavorable = (kind, v) => (kind === 'receita' ? v.variacao_cents < 0 : v.variacao_cents > 0);

// ========================================================================== QUEM PODE
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários acessam o orçamento e os relatórios. O Lion não vê nem altera.');
  return actor.user;
}
function viewer(actor) {
  const u = human(actor);
  if (!['orcamento.ver', 'orcamento.editar', 'orcamento.aprovar'].some((p) => can(actor, p))) throw new PermissionError('Sem permissão: ver o orçamento (precisa de "Orçamento: ver")');
  return u;
}
function editor(actor) {
  const u = human(actor);
  requirePerm(actor, 'orcamento.editar', 'Sem permissão: montar e alterar orçamentos e centros de custo (precisa de "Orçamento: editar")');
  return u;
}
function approver(actor) {
  const u = human(actor);
  requirePerm(actor, 'orcamento.aprovar', 'Sem permissão: aprovar orçamentos (precisa de "Orçamento: aprovar")');
  return u;
}
function reportsViewer(actor) {
  const u = human(actor);
  requirePerm(actor, 'relatorios.ver', 'Sem permissão: ver o hub de relatórios (precisa de "Relatórios: ver")');
  return u;
}
const who = (u) => ({ type: 'user', id: u.id });

// ========================================================================== EMPRESAS (CNPJ) E UNIDADES
function entityRow(cid, id) {
  if (id === '' || id == null) return null;
  const e = db.prepare('SELECT * FROM legal_entities WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!e) throw fail('EMPRESA_INVALIDA', 'Empresa do grupo não encontrada');
  return e;
}
const entityName = (e) => (e ? `${e.fantasia || e.razao} · ${fmtDoc(e.cnpj)}` : 'Grupo todo');

// ========================================================================== CENTROS DE CUSTO
function ccRow(cid, id) {
  const c = db.prepare('SELECT * FROM cost_centers WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw notFound('Centro de custo não encontrado');
  return c;
}
const ccLabel = (c) => (c ? `${c.code} — ${c.name}` : '');
function ccAll(cid) { return db.prepare('SELECT * FROM cost_centers WHERE company_id = ? ORDER BY code').all(cid); }
/** Lista em árvore (mãe antes das filhas), com nível e caminho. */
export function listCostCenters(cid, actor, { all = '' } = {}) {
  viewer(actor);
  const s55 = escopoP55(actor, cid); // 172 (P-55): restrito vê só os centros das suas unidades (sem unidade = só gestor)
  const list0 = ccAll(cid).filter((c) => !s55 || (c.unit_id != null && s55.includes(Number(c.unit_id))));
  const ids55 = new Set(list0.map((c) => c.id));
  const list = s55 ? list0.map((c) => (c.parent_id && !ids55.has(c.parent_id) ? { ...c, parent_id: null } : c)) : list0;
  const byId = new Map(list.map((c) => [c.id, c]));
  const units = new Map(db.prepare('SELECT id, name FROM units WHERE company_id = ?').all(cid).map((u) => [u.id, u.name]));
  const used = new Set(db.prepare('SELECT DISTINCT cost_center_id FROM budget_lines WHERE company_id = ? AND cost_center_id IS NOT NULL').pluck().all(cid));
  const out = [];
  const walk = (parentId, level) => {
    for (const c of list.filter((x) => (x.parent_id || null) === parentId)) {
      if (truthy(all) || c.active) {
        const path = []; let p = c; while (p) { path.unshift(p.name); p = p.parent_id ? byId.get(p.parent_id) : null; }
        out.push({ ...c, level, label: ccLabel(c), path: path.join(' › '), unit_name: c.unit_id ? units.get(c.unit_id) || null : null, used: used.has(c.id) });
      }
      walk(c.id, level + 1);
    }
  };
  walk(null, 1);
  // órfãos (mãe de outra empresa não acontece; por segurança)
  for (const c of list) if (!out.some((o) => o.id === c.id) && (truthy(all) || c.active) && c.parent_id && !byId.has(c.parent_id)) out.push({ ...c, level: 1, label: ccLabel(c), path: c.name, used: used.has(c.id) });
  return out;
}
function cleanCc(cid, b, cur = null) {
  const out = {};
  if (!cur) {
    const code = txt(b.code, 30);
    if (!code) throw fail('SEM_CODIGO', 'Informe o código do centro de custo (ex.: ADM, FROTA-CGB)');
    if (!/^[\p{L}\p{N}][\p{L}\p{N} ._\-/]*$/u.test(code)) throw fail('CODIGO_INVALIDO', 'Código: use letras, números, ponto, hífen ou barra');
    if (db.prepare('SELECT 1 FROM cost_centers WHERE company_id = ? AND lower(code) = lower(?)').get(cid, code)) throw fail('CODIGO_REPETIDO', 'Já existe um centro de custo com esse código');
    out.code = code;
  }
  if (b.name !== undefined || !cur) { out.name = txt(b.name, 120); if (!out.name) throw fail('SEM_NOME', 'Dê um nome ao centro de custo'); }
  if (b.parent_id !== undefined) {
    if (b.parent_id === '' || b.parent_id == null) out.parent_id = null;
    else {
      const p = ccRow(cid, b.parent_id);
      if (cur) { let x = p; while (x) { if (x.id === cur.id) throw fail('CENTRO_MAE', 'O centro-mãe não pode ser ele mesmo nem um centro abaixo dele'); x = x.parent_id ? ccRow(cid, x.parent_id) : null; } }
      out.parent_id = p.id;
    }
  }
  if (b.unit_id !== undefined) {
    if (b.unit_id === '' || b.unit_id == null) out.unit_id = null;
    else {
      const u = db.prepare('SELECT id FROM units WHERE id = ? AND company_id = ?').get(Number(b.unit_id), cid);
      if (!u) throw fail('UNIDADE_INVALIDA', 'Unidade não encontrada');
      out.unit_id = u.id;
    }
  }
  if (b.notes !== undefined) out.notes = txt(b.notes, 500);
  if (b.active !== undefined && cur) out.active = truthy(b.active) ? 1 : 0;
  return out;
}
export function createCostCenter(cid, actor, b = {}) {
  const u = editor(actor);
  const v = cleanCc(cid, b);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO cost_centers (company_id, code, name, parent_id, unit_id, notes, active, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`).run(cid, v.code, v.name, v.parent_id ?? null, v.unit_id ?? null, v.notes ?? null, u.id, t, t).lastInsertRowid);
  audit(cid, who(u), 'orcamento.centro_criado', 'cost_center', id, { code: v.code, name: v.name });
  return ccRow(cid, id);
}
export function updateCostCenter(cid, actor, id, b = {}) {
  const u = editor(actor);
  const cur = ccRow(cid, id);
  const v = cleanCc(cid, b, cur);
  if (v.active === 0 && db.prepare('SELECT 1 FROM cost_centers WHERE company_id = ? AND parent_id = ? AND active = 1').get(cid, cur.id)) throw fail('TEM_FILHOS', 'Desative antes os centros de custo abaixo deste');
  if (!Object.keys(v).length) return cur;
  const keys = Object.keys(v);
  db.prepare(`UPDATE cost_centers SET ${keys.map((k) => `${k} = @${k}`).join(', ')}, updated_at = @t WHERE id = @id`).run({ ...v, t: now(), id: cur.id });
  audit(cid, who(u), 'orcamento.centro_alterado', 'cost_center', cur.id, v);
  return ccRow(cid, cur.id);
}
/** Liga o texto livre do campo "centro de custo" da movimentação ao centro cadastrado (código ou nome). */
function ccMatcher(cid) {
  const m = new Map();
  for (const c of ccAll(cid)) { m.set(norm(c.code), c.id); if (!m.has(norm(c.name))) m.set(norm(c.name), c.id); }
  return (text) => (text ? m.get(norm(text)) || null : null);
}

// ========================================================================== CATEGORIAS
function categories(cid) {
  ensureCategories(cid);
  const list = db.prepare('SELECT * FROM fin_categories WHERE company_id = ?').all(cid);
  const byId = new Map(list.map((c) => [c.id, c]));
  for (const c of list) c.label = c.parent_id && byId.get(c.parent_id) ? `${byId.get(c.parent_id).name} › ${c.name}` : c.name;
  return { list, byId };
}

// ========================================================================== VERSÕES DO ORÇAMENTO
function budgetRow(cid, id) {
  const b = db.prepare('SELECT * FROM budgets WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!b) throw notFound('Orçamento não encontrado');
  return b;
}
function totalsOf(budgetId) {
  const r = db.prepare(`SELECT COALESCE(SUM(CASE WHEN c.kind = 'receita' THEN l.amount_cents END), 0) AS rec, COALESCE(SUM(CASE WHEN c.kind = 'despesa' THEN l.amount_cents END), 0) AS des
    FROM budget_lines l JOIN fin_categories c ON c.id = l.category_id WHERE l.budget_id = ?`).get(budgetId);
  return { receitas_cents: r.rec, despesas_cents: r.des, resultado_cents: r.rec - r.des, total_cents: r.rec + r.des };
}
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || null : null);
function shapeBudget(cid, b) {
  const e = b.entity_id ? db.prepare('SELECT * FROM legal_entities WHERE id = ?').get(b.entity_id) : null;
  return {
    ...b, status_label: BUDGET_STATUS[b.status] || b.status, origin_label: ORIGINS[b.origin] || b.origin, entity_name: entityName(e),
    title: `Orçamento ${b.year} · v${b.version}${b.name ? ` · ${b.name}` : ''}`, locked: b.status !== 'rascunho',
    approved_by_name: userName(b.approved_by), created_by_name: userName(b.created_by), ...totalsOf(b.id),
  };
}
export function listBudgets(cid, actor, { year = '' } = {}) {
  viewer(actor);
  const y = Number(year);
  return db.prepare(`SELECT * FROM budgets WHERE company_id = ? ${y ? 'AND year = ?' : ''} ORDER BY year DESC, IFNULL(entity_id, 0), version DESC`).all(cid, ...(y ? [y] : [])).map((b) => shapeBudget(cid, b));
}
/** Linhas agrupadas: uma por categoria × centro de custo, com os 12 meses. */
function rowsOf(cid, budgetId) {
  const { byId } = categories(cid);
  const ccs = new Map(ccAll(cid).map((c) => [c.id, c]));
  const map = new Map();
  for (const l of db.prepare('SELECT * FROM budget_lines WHERE budget_id = ? ORDER BY category_id, cost_center_id, month').all(budgetId)) {
    const k = `${l.category_id}|${l.cost_center_id || 0}`;
    if (!map.has(k)) {
      const c = byId.get(l.category_id); const cc = l.cost_center_id ? ccs.get(l.cost_center_id) : null;
      map.set(k, { category_id: l.category_id, category: c?.label || `#${l.category_id}`, kind: c?.kind || 'despesa', cost_center_id: l.cost_center_id || null, cost_center: cc ? ccLabel(cc) : '', cost_center_code: cc?.code || '', values: zeros() });
    }
    map.get(k).values[l.month - 1] += l.amount_cents;
  }
  return [...map.values()].map((r) => ({ ...r, total_cents: sum(r.values) }))
    .sort((a, b) => (a.kind === b.kind ? a.category.localeCompare(b.category, 'pt-BR') || a.cost_center.localeCompare(b.cost_center, 'pt-BR') : a.kind === 'receita' ? -1 : 1));
}
export function budgetDetail(cid, actor, id) {
  viewer(actor);
  const b = budgetRow(cid, id);
  const s55 = escopoP55(actor, cid); // 172 (P-55): restrito vê só as linhas de centros de custo das suas unidades
  const ccUnit = s55 ? new Map(ccAll(cid).map((c) => [c.id, c.unit_id])) : null;
  const rows = rowsOf(cid, b.id).filter((r) => !s55 || (r.cost_center_id && s55.includes(Number(ccUnit.get(r.cost_center_id)))));
  return { ...shapeBudget(cid, b), rows, ...(s55 ? { filtro_unidade: true } : {}) };
}
function nextVersion(cid, year, entityId) {
  return (db.prepare('SELECT MAX(version) FROM budgets WHERE company_id = ? AND year = ? AND IFNULL(entity_id, 0) = ?').pluck().get(cid, year, entityId || 0) || 0) + 1;
}
const upsertLine = () => db.prepare(`INSERT INTO budget_lines (company_id, budget_id, category_id, cost_center_id, month, amount_cents, updated_by, updated_at)
  VALUES (@cid, @bid, @cat, @cc, @m, @v, @u, @t)
  ON CONFLICT (budget_id, category_id, IFNULL(cost_center_id, 0), month) DO UPDATE SET amount_cents = excluded.amount_cents, updated_by = excluded.updated_by, updated_at = excluded.updated_at`);
function copyLines(cid, fromId, toId, uid, factor = 1) {
  const ins = upsertLine(); const t = now();
  for (const l of db.prepare('SELECT * FROM budget_lines WHERE budget_id = ?').all(fromId)) {
    ins.run({ cid, bid: toId, cat: l.category_id, cc: l.cost_center_id, m: l.month, v: Math.round(l.amount_cents * factor), u: uid, t });
  }
}
function validYear(v) {
  const y = Number(v);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) throw fail('ANO_INVALIDO', 'Ano inválido');
  return y;
}
function pctOf(v) {
  if (v === '' || v == null) return 0;
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < -100 || n > 1000) throw fail('PERCENTUAL_INVALIDO', 'Percentual inválido (de −100% a 1000%)');
  return n;
}
/**
 * Nova versão (rascunho). origem: vazio | realizado (realizado do ano anterior, caixa, ± pct) | copia (de base_id, ± pct).
 * por_centro: no "realizado", separa por centro de custo (senão soma tudo na categoria).
 */
export function createBudget(cid, actor, b = {}) {
  const u = editor(actor);
  const year = validYear(b.year);
  const ent = entityRow(cid, b.entity_id);
  const origin = b.origem || b.origin || 'vazio';
  if (!['vazio', 'realizado', 'copia'].includes(origin)) throw fail('ORIGEM_INVALIDA', 'Origem inválida');
  const pct = pctOf(b.pct);
  let base = null;
  if (origin === 'copia') {
    base = budgetRow(cid, b.base_id);
    if (base.status === 'descartado') throw fail('BASE_INVALIDA', 'Não dá para copiar uma versão descartada');
  }
  const t = now();
  return db.transaction(() => {
    const version = nextVersion(cid, year, ent?.id);
    const id = Number(db.prepare(`INSERT INTO budgets (company_id, year, entity_id, version, name, status, origin, based_on, origin_pct, notes, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'rascunho', ?, ?, ?, ?, ?, ?, ?)`).run(cid, year, ent?.id || null, version, txt(b.name, 80) || (origin === 'realizado' ? `Base ${year - 1}${pct ? ` ${pct > 0 ? '+' : ''}${pct}%` : ''}` : 'Orçamento'),
      origin, base?.id || null, origin === 'vazio' ? null : pct, txt(b.notes, 1000), u.id, t, t).lastInsertRowid);
    if (origin === 'copia') copyLines(cid, base.id, id, u.id, 1 + pct / 100);
    if (origin === 'realizado') {
      const ins = upsertLine();
      const items = caixaItems(cid, `${year - 1}-01-01`, `${year - 1}-12-31`, ent?.id || null);
      const acc = new Map();
      for (const it of items) {
        if (!it.category_id) continue;
        const cc = truthy(b.por_centro) ? it.cc_id : null;
        const k = `${it.category_id}|${cc || 0}|${it.month}`;
        acc.set(k, (acc.get(k) || 0) + it.value);
      }
      for (const [k, v] of acc) {
        const val = Math.round(v * (1 + pct / 100));
        if (val <= 0) continue; // realizado líquido negativo (estornos/devoluções) não vira orçamento
        const [cat, cc, m] = k.split('|').map(Number);
        ins.run({ cid, bid: id, cat, cc: cc || null, m, v: val, u: u.id, t });
      }
    }
    audit(cid, who(u), 'orcamento.versao_criada', 'budget', id, { ano: year, versao: version, origem: origin, pct, base: base?.id || null, entity_id: ent?.id || null });
    return budgetDetail(cid, actor, id);
  })();
}
function assertDraft(b) {
  if (b.status !== 'rascunho') throw fail('VERSAO_TRAVADA', `Esta versão está "${BUDGET_STATUS[b.status]}" e não pode ser alterada. Para mudar um orçamento aprovado, use "Revisar" (cria uma nova versão).`, 409);
}
export function updateBudget(cid, actor, id, b = {}) {
  const u = editor(actor);
  const cur = budgetRow(cid, id); assertDraft(cur);
  const v = {};
  if (b.name !== undefined) { v.name = txt(b.name, 80); if (!v.name) throw fail('SEM_NOME', 'Dê um nome à versão'); }
  if (b.notes !== undefined) v.notes = txt(b.notes, 1000);
  if (Object.keys(v).length) db.prepare(`UPDATE budgets SET ${Object.keys(v).map((k) => `${k} = @${k}`).join(', ')}, updated_at = @t WHERE id = @id`).run({ ...v, t: now(), id: cur.id });
  audit(cid, who(u), 'orcamento.versao_alterada', 'budget', cur.id, v);
  return budgetDetail(cid, actor, cur.id);
}
/** Normaliza uma linha {category_id, cost_center_id, values[12]} (valores em reais "1.234,56" ou número; ou *_cents). */
function cleanRow(cid, r, cats, label = 'Linha') {
  const c = cats.byId.get(Number(r.category_id));
  if (!c) throw fail('CATEGORIA_INVALIDA', `${label}: categoria não encontrada`);
  let cc = null;
  if (r.cost_center_id !== '' && r.cost_center_id != null && Number(r.cost_center_id)) cc = ccRow(cid, r.cost_center_id);
  const raw = Array.isArray(r.values_cents) ? r.values_cents : Array.isArray(r.values) ? r.values : null;
  if (!raw || raw.length !== 12) throw fail('MESES_INVALIDOS', `${label}: informe os 12 meses`);
  const values = raw.map((v, i) => {
    if (Array.isArray(r.values_cents)) { const n = Number(v || 0); if (!Number.isInteger(n) || n < 0) throw fail('VALOR_INVALIDO', `${label}: valor de ${MONTHS[i]} inválido`); return n; }
    try { return parseCents(v, { label: `${label}: ${MONTHS[i]}` }) || 0; } catch (err) { throw fail('VALOR_INVALIDO', err.message); }
  });
  return { category_id: c.id, cost_center_id: cc?.id || null, values };
}
/** Grava as linhas de um RASCUNHO (só as linhas enviadas; zerar = mandar zeros). */
export function setRows(cid, actor, id, b = {}) {
  const u = editor(actor);
  const cur = budgetRow(cid, id); assertDraft(cur);
  const list = Array.isArray(b.rows) ? b.rows : [];
  if (!list.length) throw fail('SEM_LINHAS', 'Nenhuma linha para salvar');
  if (list.length > 2000) throw fail('MUITAS_LINHAS', 'Linhas demais de uma vez (máximo 2000)');
  const cats = categories(cid);
  const rows = list.map((r, i) => cleanRow(cid, r, cats, `Linha ${i + 1}`));
  const ins = upsertLine(); const t = now();
  db.transaction(() => {
    for (const r of rows) r.values.forEach((v, i) => ins.run({ cid, bid: cur.id, cat: r.category_id, cc: r.cost_center_id, m: i + 1, v, u: u.id, t }));
    db.prepare('UPDATE budgets SET updated_at = ? WHERE id = ?').run(t, cur.id);
  })();
  audit(cid, who(u), 'orcamento.linhas_salvas', 'budget', cur.id, { linhas: rows.length });
  return budgetDetail(cid, actor, cur.id);
}
/** APROVAÇÃO: só uma pessoa com orcamento.aprovar, conferindo o total que viu. A aprovada anterior do mesmo ano/CNPJ vira "substituída". */
export function approveBudget(cid, actor, id, b = {}) {
  const u = approver(actor);
  const cur = budgetRow(cid, id); assertDraft(cur);
  const tot = totalsOf(cur.id);
  if (!tot.total_cents) throw fail('ORCAMENTO_VAZIO', 'O orçamento está vazio: lance os valores antes de aprovar');
  if (b.confirm_total_cents === undefined || b.confirm_total_cents === '' || Number(b.confirm_total_cents) !== tot.total_cents) {
    throw fail('TOTAL_DIVERGENTE', 'O orçamento mudou desde que você abriu: confira os valores e aprove de novo', 409);
  }
  // Governança (067): alçada de aprovação. Sem regra cadastrada, passa direto (como antes).
  const alc = checkAlcada(cid, 'orcamento', tot.total_cents, actor, { requesterId: cur.created_by, refId: cur.id, comentario: b.note });
  if (!alc.concluida) return { ...budgetDetail(cid, actor, cur.id), alcada: alc };
  const t = now();
  db.transaction(() => {
    const prev = db.prepare("SELECT id FROM budgets WHERE company_id = ? AND year = ? AND IFNULL(entity_id, 0) = ? AND status = 'aprovado' AND id != ?").pluck().all(cid, cur.year, cur.entity_id || 0, cur.id);
    for (const p of prev) {
      db.prepare("UPDATE budgets SET status = 'substituido', superseded_at = ?, superseded_by = ?, updated_at = ? WHERE id = ?").run(t, cur.id, t, p);
      audit(cid, who(u), 'orcamento.versao_substituida', 'budget', p, { por: cur.id });
    }
    db.prepare("UPDATE budgets SET status = 'aprovado', approved_by = ?, approved_at = ?, approved_total_cents = ?, updated_at = ? WHERE id = ?").run(u.id, t, tot.total_cents, t, cur.id);
  })();
  audit(cid, who(u), 'orcamento.aprovado', 'budget', cur.id, { ano: cur.year, versao: cur.version, ...tot });
  return alc.regra ? { ...budgetDetail(cid, actor, cur.id), alcada: alc } : budgetDetail(cid, actor, cur.id);
}
/** REVISÃO: nova versão (rascunho) copiando a aprovada (ou a substituída). A aprovada continua valendo até a revisão ser aprovada. */
export function reviseBudget(cid, actor, id, b = {}) {
  const u = editor(actor);
  const cur = budgetRow(cid, id);
  if (!['aprovado', 'substituido'].includes(cur.status)) throw fail('SO_APROVADO', 'Só se revisa uma versão aprovada (o rascunho pode ser alterado direto)');
  const t = now();
  return db.transaction(() => {
    const version = nextVersion(cid, cur.year, cur.entity_id);
    const nid = Number(db.prepare(`INSERT INTO budgets (company_id, year, entity_id, version, name, status, origin, based_on, notes, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'rascunho', 'revisao', ?, ?, ?, ?, ?)`).run(cid, cur.year, cur.entity_id, version, txt(b.name, 80) || `Revisão da v${cur.version}`, cur.id, txt(b.notes, 1000), u.id, t, t).lastInsertRowid);
    copyLines(cid, cur.id, nid, u.id);
    audit(cid, who(u), 'orcamento.revisao_criada', 'budget', nid, { de: cur.id, versao: version });
    return budgetDetail(cid, actor, nid);
  })();
}
export function discardBudget(cid, actor, id, b = {}) {
  const u = editor(actor);
  const cur = budgetRow(cid, id); assertDraft(cur);
  const reason = txt(b.reason, 300);
  if (!reason) throw fail('SEM_MOTIVO', 'Informe o motivo');
  db.prepare("UPDATE budgets SET status = 'descartado', discarded_at = ?, discarded_by = ?, discard_reason = ?, updated_at = ? WHERE id = ?").run(now(), u.id, reason, now(), cur.id);
  audit(cid, who(u), 'orcamento.descartado', 'budget', cur.id, { motivo: reason });
  return budgetDetail(cid, actor, cur.id);
}

// ---------- planilha (CSV/XLSX) ----------
const SEP = ';';
const csvCell = (v) => { const s = String(v ?? ''); return /[;"\r\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s; };
export const toCsv = (rows) => `﻿${rows.map((r) => r.map(csvCell).join(SEP)).join('\r\n')}\r\n`;
function parseCsv(text) {
  const s = String(text || '').replace(/^﻿/, '');
  const sep = separadorCsv(s, [';', ',']); // 214 (P-209e)
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true; else if (ch === sep) { row.push(cell); cell = ''; } else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim()));
}
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
function fileOut(base, fmt, data, sheet) {
  if (fmt === 'xlsx') return { mime: XLSX_MIME, name: `${base}.xlsx`, body: writeXlsx(data, sheet) };
  if (fmt === 'csv') return { mime: 'text/csv; charset=utf-8', name: `${base}.csv`, body: toCsv(data.map((r) => r.map((c) => (typeof c === 'number' && !Number.isInteger(c) ? String(c).replace('.', ',') : c)))) };
  throw fail('FORMATO_INVALIDO', 'Formato inválido (use csv ou xlsx)');
}
export function exportBudget(cid, actor, id, fmt = 'xlsx') {
  const u = viewer(actor);
  const b = budgetDetail(cid, actor, id);
  const n = (c) => Number((c / 100).toFixed(2));
  const data = [BUDGET_COLUMNS, ...b.rows.map((r) => [r.category_id, r.category, r.kind, r.cost_center_code, ...r.values.map(n), n(r.total_cents)])];
  audit(cid, who(u), 'orcamento.exportado', 'budget', b.id, { formato: fmt });
  return fileOut(`orcamento_${b.year}_v${b.version}`, fmt, data, `Orcamento ${b.year} v${b.version}`);
}
/** Importa a planilha no layout da exportação para um RASCUNHO (categoria por id ou pelo nome; centro pelo código). */
export function importBudget(cid, actor, id, { buffer = null, csv = null, fileName = '', dry = false } = {}) {
  const u = editor(actor);
  const cur = budgetRow(cid, id); assertDraft(cur);
  let table;
  if (buffer?.length && (/\.xlsx$/i.test(fileName) || buffer.slice(0, 2).toString() === 'PK')) table = readXlsx(buffer);
  else table = parseCsv(csv ?? buffer?.toString('utf8') ?? '');
  if (table.length < 2) throw fail('PLANILHA_VAZIA', 'A planilha não tem linhas');
  const head = table[0].map((h) => norm(h).replace(/ /g, '_'));
  const col = (name) => head.indexOf(name);
  const mi = MONTHS.map((m) => col(m));
  if (mi.some((i) => i < 0) || (col('categoria_id') < 0 && col('categoria') < 0)) throw fail('LAYOUT_INVALIDO', `Cabeçalho esperado: ${BUDGET_COLUMNS.join(', ')} (exporte um orçamento para ver o modelo)`);
  const cats = categories(cid);
  const byLabel = new Map(cats.list.flatMap((c) => [[norm(c.label), c], [norm(c.name), c]]));
  const ccByCode = new Map(ccAll(cid).map((c) => [norm(c.code), c]));
  const rows = []; const errors = [];
  table.slice(1).forEach((r, i) => {
    const line = i + 2;
    try {
      const idv = col('categoria_id') >= 0 ? Number(r[col('categoria_id')]) : 0;
      const c = (idv && cats.byId.get(idv)) || byLabel.get(norm(r[col('categoria')]));
      if (!c) throw new Error('categoria não encontrada');
      const ccText = col('centro_custo') >= 0 ? String(r[col('centro_custo')] || '').trim() : '';
      const cc = ccText ? ccByCode.get(norm(ccText)) : null;
      if (ccText && !cc) throw new Error(`centro de custo "${ccText}" não cadastrado`);
      rows.push(cleanRow(cid, { category_id: c.id, cost_center_id: cc?.id || null, values: mi.map((j) => (String(r[j] ?? '').trim() === '' ? '0' : r[j])) }, cats, `Linha ${line}`));
    } catch (err) { errors.push({ line, error: err.message }); }
  });
  if (dry || errors.length) return { dry: true, rows: rows.length, errors, total_cents: sum(rows, (r) => sum(r.values)) };
  const ins = upsertLine(); const t = now();
  db.transaction(() => {
    for (const r of rows) r.values.forEach((v, i) => ins.run({ cid, bid: cur.id, cat: r.category_id, cc: r.cost_center_id, m: i + 1, v, u: u.id, t }));
    db.prepare('UPDATE budgets SET updated_at = ? WHERE id = ?').run(t, cur.id);
  })();
  audit(cid, who(u), 'orcamento.importado', 'budget', cur.id, { linhas: rows.length, arquivo: fileName || null });
  return { dry: false, rows: rows.length, errors: [], budget: budgetDetail(cid, actor, cur.id) };
}

// ========================================================================== REALIZADO
/**
 * Itens do realizado em regime de CAIXA: movimentações das contas no período (sem transferências entre contas;
 * estorno entra com o sinal inverso e anula o original). Valor positivo = receita entrou / despesa saiu.
 */
const unitInCaixa = (units) => (!units ? '' : (units.map(Number).filter((n) => Number.isInteger(n) && n > 0).length ? ` AND a.unit_id IN (${units.map(Number).filter((n) => Number.isInteger(n) && n > 0).join(',')})` : ' AND 0'));
function caixaItems(cid, from, to, entityId = null, units = null) { // 195: units = unidades da conta (null = todas)
  if (!has('fin_movements')) return [];
  const { byId } = categories(cid);
  const match = ccMatcher(cid);
  const splits = splitsByMovement(cid); // 103: rateio entre centros de custo (as partes substituem a movimentação inteira)
  return db.prepare(`SELECT m.id, m.date, m.amount_cents, m.description, m.category_id, m.cost_center, m.kind, m.reversal_of, m.reversed_at, a.name AS account_name,
      (SELECT o.amount_cents FROM fin_movements o WHERE o.id = m.reversal_of) AS orig_amount, (SELECT o.kind FROM fin_movements o WHERE o.id = m.reversal_of) AS orig_kind
    FROM fin_movements m JOIN fin_accounts a ON a.id = m.account_id
    WHERE m.company_id = ? AND m.date BETWEEN ? AND ? AND m.transfer_group IS NULL ${entityId ? 'AND a.entity_id = ?' : ''}${unitInCaixa(units)}
    ORDER BY m.date, m.id`).all(cid, from, to, ...(entityId ? [entityId] : [])).flatMap((m) => {
    const item = (amount, categoryId, ccText, splitId = null) => {
      const c = categoryId ? byId.get(categoryId) : null;
      const kind = c ? c.kind : ((m.orig_amount ?? m.amount_cents) >= 0 ? 'receita' : 'despesa');
      return {
        ref: { type: 'caixa', id: m.id, date: m.date, description: m.description, account: m.account_name, amount_cents: amount, cost_center_text: ccText || '', kind: m.kind, reversed: !!m.reversed_at, reversal_of: m.reversal_of, ...(splitId ? { split_id: splitId, movement_amount_cents: m.amount_cents } : {}) },
        month: Number(m.date.slice(5, 7)), category_id: c ? c.id : null, kind, cc_id: match(ccText), value: kind === 'receita' ? amount : -amount,
      };
    };
    const parts = expandMovement(m, splits);
    return parts ? parts.map((p) => item(p.amount_cents, p.category_id, p.cost_center, p.split_id)) : [item(m.amount_cents, m.category_id, m.cost_center)];
  });
}
/**
 * Itens do realizado por COMPETÊNCIA: partidas LANÇADAS (Contabilidade, M15) das contas de resultado, ligadas às
 * categorias pelo de-para "categoria → conta". Conta usada por mais de uma categoria vai para a orçada (ou a de menor id).
 * Conta de resultado sem categoria aparece como "sem categoria". Não há centro de custo na contabilidade.
 */
function competenciaItems(cid, from, to, entityId = null, budgetedCats = new Set()) {
  if (!has('acc_lines')) return { items: [], notes: ['A Contabilidade não está em uso.'] };
  const { byId } = categories(cid);
  const maps = db.prepare("SELECT key, account_id FROM acc_mappings WHERE company_id = ? AND key LIKE 'cat:%' AND account_id IS NOT NULL").all(cid);
  const accCats = new Map();
  for (const m of maps) { const catId = Number(m.key.slice(4)); if (!byId.has(catId)) continue; if (!accCats.has(m.account_id)) accCats.set(m.account_id, []); accCats.get(m.account_id).push(catId); }
  const notes = [];
  const pick = new Map();
  for (const [acc, list] of accCats) {
    list.sort((a, b) => a - b);
    const chosen = list.find((c) => budgetedCats.has(c)) || list[0];
    pick.set(acc, chosen);
    if (list.length > 1) notes.push(`A conta contábil #${acc} está ligada a ${list.length} categorias (${list.map((c) => byId.get(c).label).join(', ')}): o valor foi para "${byId.get(chosen).label}".`);
  }
  if (!maps.length) notes.push('Nenhuma categoria está ligada a conta contábil no de-para da Contabilidade: tudo aparece como "sem categoria".');
  const rows = db.prepare(`SELECT l.id, l.debit_cents, l.credit_cents, l.memo, e.id AS entry_id, e.number, e.date, e.history, a.id AS account_id, a.code, a.name AS account_name, a.type
    FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id JOIN acc_accounts a ON a.id = l.account_id
    WHERE e.company_id = ? AND e.status = 'lancado' AND l.removed_at IS NULL AND a.type IN ('receita','custo','despesa') AND e.date BETWEEN ? AND ? ${entityId ? 'AND e.entity_id = ?' : ''}
    ORDER BY e.date, e.number, l.position`).all(cid, from, to, ...(entityId ? [entityId] : []));
  const items = rows.map((r) => {
    const catId = pick.get(r.account_id) || null;
    const c = catId ? byId.get(catId) : null;
    const kind = c ? c.kind : (r.type === 'receita' ? 'receita' : 'despesa');
    const raw = r.type === 'receita' ? r.credit_cents - r.debit_cents : r.debit_cents - r.credit_cents;
    // categoria de despesa ligada a conta de receita (ou o contrário) inverte o sinal
    const value = c && ((c.kind === 'receita') !== (r.type === 'receita')) ? -raw : raw;
    return {
      ref: { type: 'contabil', id: r.id, entry_id: r.entry_id, code: `LC-${String(r.number).padStart(6, '0')}`, date: r.date, description: r.history, account: `${r.code} ${r.account_name}`, debit_cents: r.debit_cents, credit_cents: r.credit_cents },
      month: Number(r.date.slice(5, 7)), category_id: catId, kind, cc_id: null, value, account_label: c ? null : `${r.code} ${r.account_name}`,
    };
  });
  return { items, notes };
}

// ========================================================================== ORÇADO × REALIZADO
const currentMonthFor = (year) => { const t = today(); const y = Number(t.slice(0, 4)); return y === year ? Number(t.slice(5, 7)) : 12; };
function ccDescendants(cid, id) {
  const all = ccAll(cid); const out = new Set([Number(id)]);
  let grew = true; while (grew) { grew = false; for (const c of all) if (c.parent_id && out.has(c.parent_id) && !out.has(c.id)) { out.add(c.id); grew = true; } }
  return out;
}
/** Monta as linhas (orçado + realizado por mês), atribuindo o realizado à linha orçada mais próxima. */
function build(cid, budget, basis) {
  const cats = categories(cid);
  const ccs = new Map(ccAll(cid).map((c) => [c.id, c]));
  const lines = db.prepare('SELECT * FROM budget_lines WHERE budget_id = ?').all(budget.id);
  const budgetedCats = new Set(lines.map((l) => l.category_id));
  const ccsByCat = new Map();
  for (const l of lines) { if (!ccsByCat.has(l.category_id)) ccsByCat.set(l.category_id, new Set()); if (l.cost_center_id) ccsByCat.get(l.category_id).add(l.cost_center_id); }
  const from = `${budget.year}-01-01`; const to = `${budget.year}-12-31`;
  let items; let notes = [];
  if (basis === 'competencia') ({ items, notes } = competenciaItems(cid, from, to, budget.entity_id, budgetedCats));
  else items = caixaItems(cid, from, to, budget.entity_id);
  const rows = new Map();
  const keyOf = (cat, cc, kind, extra = '') => `${cat || `x${kind}${extra}`}|${cc || 0}`;
  const get = (cat, cc, kind, extraLabel = null) => {
    const k = keyOf(cat, cc, kind, extraLabel ? `:${extraLabel}` : '');
    if (!rows.has(k)) {
      const c = cat ? cats.byId.get(cat) : null; const ccr = cc ? ccs.get(cc) : null;
      rows.set(k, { key: k, category_id: cat || null, category: c ? c.label : (extraLabel ? `${extraLabel} (sem categoria no de-para)` : `Sem categoria (${kind === 'receita' ? 'entradas' : 'saídas'})`), kind: c ? c.kind : kind,
        cost_center_id: cc || null, cost_center: ccr ? ccLabel(ccr) : '', orcado: zeros(), realizado: zeros(), budgeted: false });
    }
    return rows.get(k);
  };
  for (const l of lines) { const r = get(l.category_id, l.cost_center_id, null); r.orcado[l.month - 1] += l.amount_cents; r.budgeted = true; }
  const attribute = (it) => {
    let cat = it.category_id;
    if (cat) { let c = cats.byId.get(cat); while (c && !budgetedCats.has(c.id)) c = c.parent_id ? cats.byId.get(c.parent_id) : null; if (c) cat = c.id; }
    let cc = null;
    const allowed = cat ? ccsByCat.get(cat) : null;
    if (it.cc_id && allowed?.size) { let x = ccs.get(it.cc_id); while (x && !allowed.has(x.id)) x = x.parent_id ? ccs.get(x.parent_id) : null; cc = x ? x.id : null; }
    else if (it.cc_id && cat && !budgetedCats.has(cat)) cc = it.cc_id; // não orçado: mostra o centro de custo informado
    return { cat, cc };
  };
  for (const it of items) {
    const { cat, cc } = attribute(it);
    it.cat = cat; it.cc = cc;
    get(cat, cc, it.kind, cat ? null : it.account_label).realizado[it.month - 1] += it.value;
  }
  return { rows: [...rows.values()], items, notes, cats, ccs };
}
/**
 * ORÇADO × REALIZADO de uma versão. f: { basis: caixa|competencia, month: 1..12 (mês de referência; YTD = jan até ele),
 * kind: receita|despesa, cost_center_id (inclui os centros abaixo dele) }.
 */
export function compare(cid, actor, id, f = {}) {
  viewer(actor);
  // 195 (P-193a): o realizado do comparativo é o caixa/contabilidade da empresa toda (o orçamento não tem unidade):
  // quem é restrito às suas unidades não recebe o consolidado — vale na tela, no CSV/Excel e no detalhe das movimentações.
  { const sc = scopeOf(actor, cid); if (sc) throw relatorioDaEmpresaToda(cid, sc, 'O comparativo orçado × realizado'); }
  const budget = budgetRow(cid, id);
  const basis = f.basis === 'competencia' ? 'competencia' : 'caixa';
  if (basis === 'competencia') requirePerm(actor, 'contabil.ver', 'A base COMPETÊNCIA usa a Contabilidade: precisa também de "Contabilidade: ver"');
  const month = Number(f.month) >= 1 && Number(f.month) <= 12 ? Number(f.month) : currentMonthFor(budget.year);
  const { rows, notes } = build(cid, budget, basis);
  const ccFilter = f.cost_center_id ? ccDescendants(cid, ccRow(cid, f.cost_center_id).id) : null;
  const list = rows.filter((r) => (!f.kind || r.kind === f.kind) && (!ccFilter || (r.cost_center_id && ccFilter.has(r.cost_center_id))))
    .filter((r) => r.orcado.some(Boolean) || r.realizado.some(Boolean))
    .map((r) => {
      const ytdO = sum(r.orcado.slice(0, month)); const ytdR = sum(r.realizado.slice(0, month));
      const mes = variance(r.orcado[month - 1], r.realizado[month - 1]); const ytd = variance(ytdO, ytdR);
      return {
        ...r, mes, ytd, ano_orcado_cents: sum(r.orcado), ano_realizado_cents: sum(r.realizado),
        estouro_mes: unfavorable(r.kind, mes) && mes.variacao_cents !== 0, estouro_ytd: unfavorable(r.kind, ytd) && ytd.variacao_cents !== 0,
        nao_orcado: !r.budgeted,
      };
    })
    .sort((a, b) => (a.kind === b.kind ? a.category.localeCompare(b.category, 'pt-BR') || a.cost_center.localeCompare(b.cost_center, 'pt-BR') : a.kind === 'receita' ? -1 : 1));
  const tot = (kind) => {
    const l = list.filter((r) => r.kind === kind);
    const o = zeros(); const re = zeros();
    for (const r of l) for (let i = 0; i < 12; i++) { o[i] += r.orcado[i]; re[i] += r.realizado[i]; }
    return { orcado: o, realizado: re, mes: variance(o[month - 1], re[month - 1]), ytd: variance(sum(o.slice(0, month)), sum(re.slice(0, month))), ano_orcado_cents: sum(o), ano_realizado_cents: sum(re) };
  };
  const receitas = tot('receita'); const despesas = tot('despesa');
  const res = (k) => variance(receitas[k].orcado_cents - despesas[k].orcado_cents, receitas[k].realizado_cents - despesas[k].realizado_cents);
  return {
    budget: shapeBudget(cid, budget), basis, basis_label: BASES[basis], month, month_label: MONTHS[month - 1], rows: list,
    totals: { receitas, despesas, resultado: { mes: res('mes'), ytd: res('ytd') } },
    estouros: list.filter((r) => r.estouro_ytd).length, notes,
    can_drill: basis === 'caixa' ? can(actor, 'financeiro.ver') : can(actor, 'contabil.ver'),
  };
}
/** DRILL-DOWN: movimentações (caixa) ou partidas (competência) que formam o realizado de uma linha. month: 1..12 ou 'ytd' (com ate). */
export function drill(cid, actor, id, f = {}) {
  viewer(actor);
  { const sc = scopeOf(actor, cid); if (sc) throw relatorioDaEmpresaToda(cid, sc, 'O detalhe do orçado × realizado'); } // 195 (P-193a)
  const budget = budgetRow(cid, id);
  const basis = f.basis === 'competencia' ? 'competencia' : 'caixa';
  if (basis === 'competencia') requirePerm(actor, 'contabil.ver', 'Para ver as partidas contábeis precisa de "Contabilidade: ver"');
  else requirePerm(actor, 'financeiro.ver', 'Para ver as movimentações precisa de "Financeiro: ver"');
  const { items, cats } = build(cid, budget, basis);
  const ate = Number(f.ate) >= 1 && Number(f.ate) <= 12 ? Number(f.ate) : currentMonthFor(budget.year);
  const months = f.month === 'ytd' ? new Set(Array.from({ length: ate }, (_, i) => i + 1)) : new Set([Number(f.month) || ate]);
  const catId = f.category_id ? Number(f.category_id) : null;
  const ccId = f.cost_center_id ? Number(f.cost_center_id) : null;
  const kind = f.kind || null;
  const list = items.filter((it) => months.has(it.month) && (it.cat || null) === catId && (it.cc || null) === ccId && (catId || !kind || it.kind === kind)).map((it) => ({ ...it.ref, valor_cents: it.value }));
  return { basis, category: catId ? cats.byId.get(catId)?.label || null : null, list, total_cents: sum(list, (x) => x.valor_cents) };
}
/** Cabeçalho padrão de critérios na exportação (frente 131, opcional: ?cabecalho=1). Mesmo texto do dsRelatorioHead. */
const nowBr = () => new Date().toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', dateStyle: 'short', timeStyle: 'short' });
export function headerRows(f, linhas, u) {
  if (!truthy(f.cabecalho)) return [];
  return [...linhas.filter(([, v]) => v != null && v !== ''), ['Gerado em', `${nowBr()} (Cuiabá)`], ['Gerado por', u?.name || ''], []];
}
export const entityLabel = (cid, id) => (id ? entityName(entityRow(cid, id)) : 'Todas');
export const unitLabel = (cid, actor, unitId) => {
  if (unitId) return db.prepare('SELECT name FROM units WHERE id = ? AND company_id = ?').pluck().get(Number(unitId), cid) || '—';
  return scopeOf(actor, cid) ? 'Minhas unidades' : 'Todas';
};
export function compareFile(cid, actor, id, fmt, f = {}) {
  const u = viewer(actor);
  const r = compare(cid, actor, id, f);
  const ccSel = f.cost_center_id ? ccAll(cid).find((c) => c.id === Number(f.cost_center_id)) : null;
  const head = headerRows(f, [['Relatório', 'Orçado × realizado'], ['Período', `${r.month_label}/${r.budget.year} e acumulado do ano`], ['Empresa', r.budget.entity_name], ['Unidade', 'Todas'],
    ['Versão', `${r.budget.year} · v${r.budget.version} · ${r.budget.name} (${r.budget.status_label})`], ['Base', r.basis_label], ['Tipo', f.kind === 'despesa' ? 'Só despesas' : f.kind === 'receita' ? 'Só receitas' : 'Receitas e despesas'],
    ['Centro de custo', ccSel ? ccLabel(ccSel) : 'Todos']], u);
  const n = (c) => Number((c / 100).toFixed(2));
  const p = (x) => (x == null ? '' : x);
  const data = [...head, ['Tipo', 'Categoria', 'Centro de custo', `Orçado ${r.month_label}`, `Realizado ${r.month_label}`, 'Variação R$', 'Variação %', 'Orçado acumulado', 'Realizado acumulado', 'Variação acum. R$', 'Variação acum. %', 'Orçado no ano', 'Situação'],
    ...r.rows.map((x) => [x.kind === 'receita' ? 'Receita' : 'Despesa', x.category, x.cost_center, n(x.mes.orcado_cents), n(x.mes.realizado_cents), n(x.mes.variacao_cents), p(x.mes.variacao_pct),
      n(x.ytd.orcado_cents), n(x.ytd.realizado_cents), n(x.ytd.variacao_cents), p(x.ytd.variacao_pct), n(x.ano_orcado_cents), x.nao_orcado ? 'Não orçado' : x.estouro_ytd ? (x.kind === 'receita' ? 'Abaixo do orçado' : 'Estouro') : 'Dentro']),
    ...[['Total receitas', r.totals.receitas], ['Total despesas', r.totals.despesas]].map(([l, t]) => ['', l, '', n(t.mes.orcado_cents), n(t.mes.realizado_cents), n(t.mes.variacao_cents), p(t.mes.variacao_pct), n(t.ytd.orcado_cents), n(t.ytd.realizado_cents), n(t.ytd.variacao_cents), p(t.ytd.variacao_pct), n(t.ano_orcado_cents), '']),
    ['', 'Resultado', '', n(r.totals.resultado.mes.orcado_cents), n(r.totals.resultado.mes.realizado_cents), n(r.totals.resultado.mes.variacao_cents), p(r.totals.resultado.mes.variacao_pct), n(r.totals.resultado.ytd.orcado_cents), n(r.totals.resultado.ytd.realizado_cents), n(r.totals.resultado.ytd.variacao_cents), p(r.totals.resultado.ytd.variacao_pct), '', '']];
  audit(cid, who(u), 'orcamento.comparativo_exportado', 'budget', r.budget.id, { base: r.basis, mes: r.month, formato: fmt });
  return fileOut(`orcado_realizado_${r.budget.year}_v${r.budget.version}_${r.basis}_${String(r.month).padStart(2, '0')}`, fmt, data, 'Orcado x realizado');
}

// ========================================================================== RELATÓRIOS (HUB DE BI)
// Coluna: [rótulo, tipo] — tipo money (centavos), int, pct (0..1), date (ISO), text.
const any = (actor, list) => list.some((p) => can(actor, p));
function periodArgs(f = {}) {
  const t = today();
  const from = f.from ? isoDate(f.from) : `${t.slice(0, 4)}-01-01`;
  const to = f.to ? isoDate(f.to) : t;
  if (!from || !to) throw fail('DATA_INVALIDA', 'Período: data inválida');
  if (to < from) throw fail('PERIODO_INVALIDO', 'O fim do período é antes do início');
  return { from, to };
}
const monthsBetween = (from, to) => { const out = []; let [y, m] = from.slice(0, 7).split('-').map(Number); const [ty, tm] = to.slice(0, 7).split('-').map(Number); while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } } return out; };
const chartBy = (rows, labelIdx, valueIdx, top = 15) => {
  const m = new Map();
  for (const r of rows) m.set(r[labelIdx] || '—', (m.get(r[labelIdx] || '—') || 0) + (Number(r[valueIdx]) || 0));
  return [...m.entries()].map(([label, value]) => ({ label: String(label), value })).sort((a, b) => b.value - a.value).slice(0, top);
};

// ---------------------------------------------------------------------------
// 195 (P-193a, SEGURANÇA) — ESCOPO DE UNIDADE NOS RELATÓRIOS DO HUB.
// Antes, os relatórios básicos (faturamento, contas, caixa, frota, OS, compras, sinistros, multas, combustível, RH, DRE)
// liam a empresa toda mesmo para o funcionário "restrito às suas unidades" (src/core/escopo.js). Agora todo relatório
// lê `p.units` (unidadesDoRelatorio): null = sem filtro (administrador e não restritos, exatamente como antes);
// lista = só essas unidades (as do restrito, ∩ a unidade escolhida, ∩ a regional). Registro SEM unidade não aparece
// para o restrito. A unidade de cada registro segue a MESMA regra do módulo de origem:
//   fatura: a dela ou a do carro da placa (043/072) · conta a receber/pagar: a dela ou a do carro da placa (072) ·
//   movimentação de caixa: a da conta (072) · carro, OS, sinistro, multa, combustível, pedágio: a do carro (059) ·
//   compra: a dela ou a do local de entrega (072) · colaborador: a dele (050) · DRE: a do lançamento contábil (108).
// Relatório que NÃO tem unidade (semUnidade: true — prazos jurídicos, orçado × realizado, precificação) é dado só da
// empresa: o restrito não recebe o consolidado; recebe a mensagem de relatorioDaEmpresaToda (403 FORA_DA_UNIDADE).
// Vale igual na tela, no CSV/Excel/PDF, no favorito, no relatório salvo e no envio agendado (todos passam por runReport).
// ---------------------------------------------------------------------------
/** Trecho SQL "a unidade (expr) está na lista" — ids inteiros vindos do banco. Lista null = trecho vazio. */
const unitIn = (expr, units) => {
  if (!units) return '';
  const ids = units.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  return ids.length ? ` AND ${expr} IN (${ids.join(',')})` : ' AND 0';
};
/** Trecho SQL "o carro do registro (vehicle_id ou, sem ele, o da placa) é de uma das unidades". `t` = alias/tabela. */
const carIn = (t, units) => unitIn(`(SELECT sv.unit_id FROM fleet_vehicles sv WHERE sv.company_id = ${t}.company_id AND (sv.id = ${t}.vehicle_id OR (${t}.vehicle_id IS NULL AND sv.plate = ${t}.plate)))`, units);
/** Unidades do relatório: escopo de quem pede (∩ regional, se aberta) ∩ unidade escolhida. null = sem filtro. */
export function unidadesDoRelatorio(cid, actor, unitId) {
  const scope = scopeOf(actor, cid);
  if (unitId) {
    const u = db.prepare('SELECT id FROM units WHERE id = ? AND company_id = ?').get(Number(unitId), cid);
    if (!u) throw notFound('Unidade não encontrada');
    if (scope && !scope.includes(u.id)) throw notFound('Unidade não encontrada (ou fora das suas unidades)');
    return [u.id];
  }
  return scope ? [...scope] : null;
}
/** Nomes das unidades do escopo, para a mensagem ("Centro, Aeroporto" ou "nenhuma unidade"). */
export function nomesDasUnidades(cid, scope) {
  if (!scope || !scope.length) return 'nenhuma unidade (peça ao gestor para incluir você em uma)';
  const names = new Map(db.prepare('SELECT id, name FROM units WHERE company_id = ?').all(cid).map((u) => [u.id, u.name]));
  return scope.map((id) => names.get(Number(id)) || `unidade ${id}`).join(', ');
}
/** Erro (403) do relatório que só existe para a empresa toda, pedido por quem é restrito às suas unidades. */
export function relatorioDaEmpresaToda(cid, scope, oQue = 'Este relatório') {
  return Object.assign(new Error(`${oQue} é da empresa toda; seu acesso é restrito à(s) unidade(s): ${nomesDasUnidades(cid, scope)}.`), { code: 'FORA_DA_UNIDADE', status: 403 });
}
/** DRE do período: grupo todo (units null) ou a soma das unidades da lista (lista vazia = zero) — mesma regra do dre_mensal. */
function dreDasUnidades(cid, from, to, entityId, units) {
  if (!units) return dreData(cid, { from, to, entity_id: entityId || '' });
  const parts = units.map((u) => dreData(cid, { from, to, entity_id: entityId || '', unit_id: u }));
  const groups = DRE_GROUPS.map((g) => {
    const m = new Map();
    for (const p of parts) for (const c of p.groups.find((x) => x.key === g.key)?.contas || []) { const cur = m.get(c.id) || { ...c, valor_cents: 0 }; cur.valor_cents += c.valor_cents; m.set(c.id, cur); }
    const contas = [...m.values()].filter((c) => c.valor_cents);
    return { key: g.key, label: g.label, total_cents: contas.reduce((x, c) => x + c.valor_cents, 0), contas };
  });
  const [rec, cus, des] = groups.map((g) => g.total_cents);
  return { groups, resultado_bruto_cents: rec - cus, resultado_cents: rec - cus - des };
}
const NOTA_UNIDADE = 'Filtro por unidade: só os registros das unidades escolhidas (registro sem unidade não entra).';

export const REPORTS = [
  {
    key: 'faturamento', module: 'Faturamento', title: 'Faturamento por período (faturas emitidas)', perms: ['faturamento.ver'], needs: 'invoices',
    columns: [['Fatura', 'text'], ['CNPJ emissor', 'text'], ['Cliente', 'text'], ['CPF/CNPJ do cliente', 'text'], ['Competência', 'text'], ['Emissão', 'date'], ['Vencimento', 'date'], ['Situação', 'text'], ['Total', 'money']],
    run(cid, { from, to, entity_id, units }) {
      const rows = db.prepare(`SELECT i.*, le.fantasia, le.razao, le.cnpj FROM invoices i JOIN legal_entities le ON le.id = i.entity_id
        WHERE i.company_id = ? AND i.issue_date BETWEEN ? AND ? ${entity_id ? 'AND i.entity_id = ?' : ''}${unitIn(INVOICE_UNIT_SQL('i'), units)} ORDER BY i.issue_date, i.number`).all(cid, from, to, ...(entity_id ? [Number(entity_id)] : []))
        .map((i) => [String(i.number), `${i.fantasia || i.razao} · ${fmtDoc(i.cnpj)}`, i.customer_name, fmtDoc(i.customer_doc), i.competence || '', i.issue_date, i.due_date, INVOICE_STATUS[i.status] || i.status, i.status === 'cancelada' ? 0 : i.total_cents]);
      return { rows, chart: chartBy(rows, 1, 8), note: 'Faturas canceladas aparecem com total zero.' };
    },
  },
  {
    key: 'faturamento_cnpj', module: 'Faturamento', title: 'Faturamento por CNPJ e mês (emitido × recebido)', perms: ['faturamento.ver'], needs: 'invoices',
    columns: [['Mês', 'text'], ['CNPJ emissor', 'text'], ['Faturas emitidas', 'int'], ['Emitido', 'money'], ['Recebido (pagas)', 'money'], ['Canceladas', 'int']],
    run(cid, { from, to, entity_id, units }) {
      const rows = db.prepare(`SELECT substr(i.issue_date, 1, 7) AS mes, le.fantasia, le.razao, le.cnpj, COUNT(*) AS n,
          SUM(CASE WHEN i.status != 'cancelada' THEN i.total_cents ELSE 0 END) AS emitido, SUM(CASE WHEN i.status = 'paga' THEN i.total_cents ELSE 0 END) AS pago, SUM(i.status = 'cancelada') AS canc
        FROM invoices i JOIN legal_entities le ON le.id = i.entity_id WHERE i.company_id = ? AND i.issue_date BETWEEN ? AND ? ${entity_id ? 'AND i.entity_id = ?' : ''}${unitIn(INVOICE_UNIT_SQL('i'), units)}
        GROUP BY mes, i.entity_id ORDER BY mes, le.razao`).all(cid, from, to, ...(entity_id ? [Number(entity_id)] : []))
        .map((r) => [r.mes, `${r.fantasia || r.razao} · ${fmtDoc(r.cnpj)}`, r.n, r.emitido, r.pago, r.canc]);
      return { rows, chart: chartBy(rows, 0, 3, 24).sort((a, b) => a.label.localeCompare(b.label)) };
    },
  },
  ...['cliente', 'fornecedor'].map((aud) => ({
    key: aud === 'cliente' ? 'contas_receber' : 'contas_pagar', module: 'Financeiro', title: aud === 'cliente' ? 'Contas a receber em aberto (vencimento até o fim do período)' : 'Contas a pagar em aberto (vencimento até o fim do período)',
    perms: ['financeiro.ver'], needs: 'fin_entries',
    columns: [['Vencimento', 'date'], [aud === 'cliente' ? 'Cliente' : 'Fornecedor', 'text'], ['CPF/CNPJ', 'text'], ['Descrição', 'text'], ['Origem', 'text'], ['Valor', 'money'], ['Dias em atraso', 'int']],
    run(cid, { to, units }) {
      const t = today();
      const rows = db.prepare(`SELECT * FROM fin_entries WHERE company_id = ? AND audience = ? AND status = 'aberto' AND (due_date IS NULL OR due_date <= ?)${unitIn(ENTRY_UNIT_SQL('fin_entries'), units)} ORDER BY due_date IS NULL, due_date, id`).all(cid, aud, to)
        .map((e) => [e.due_date || '', e.name || '', fmtDoc(e.doc), e.description, e.source || 'manual', e.amount_cents, e.due_date && e.due_date < t ? Math.round((Date.parse(`${t}T12:00:00Z`) - Date.parse(`${e.due_date}T12:00:00Z`)) / 86400000) : 0]);
      return { rows, chart: chartBy(rows, 1, 5), note: 'Sem filtro de início: mostra tudo que está em aberto com vencimento até a data final.' };
    },
  })),
  {
    key: 'fluxo_caixa', module: 'Financeiro', title: 'Fluxo de caixa realizado por mês (entradas, saídas e resultado)', perms: ['financeiro.ver'], needs: 'fin_movements',
    columns: [['Mês', 'text'], ['Entradas', 'money'], ['Saídas', 'money'], ['Resultado do mês', 'money'], ['Movimentações', 'int']],
    run(cid, { from, to, entity_id, units }) {
      const data = new Map(db.prepare(`SELECT substr(m.date, 1, 7) AS mes, SUM(CASE WHEN m.amount_cents > 0 THEN m.amount_cents ELSE 0 END) AS ent, SUM(CASE WHEN m.amount_cents < 0 THEN -m.amount_cents ELSE 0 END) AS sai, COUNT(*) AS n
        FROM fin_movements m JOIN fin_accounts a ON a.id = m.account_id WHERE m.company_id = ? AND m.transfer_group IS NULL AND m.date BETWEEN ? AND ? ${entity_id ? 'AND a.entity_id = ?' : ''}${unitIn('a.unit_id', units)} GROUP BY mes`)
        .all(cid, from, to, ...(entity_id ? [Number(entity_id)] : [])).map((r) => [r.mes, r]));
      const rows = monthsBetween(from, to).map((mes) => { const r = data.get(mes) || { ent: 0, sai: 0, n: 0 }; return [mes, r.ent, r.sai, r.ent - r.sai, r.n]; });
      return { rows, chart: rows.map((r) => ({ label: r[0], value: r[3] })), note: 'Transferências entre contas não entram; estornos entram com o sinal inverso. Projeção futura: 💰 Contas e caixa › Fluxo.' };
    },
  },
  {
    key: 'movimentacoes', module: 'Financeiro', title: 'Movimentações de caixa do período (com categoria e centro de custo)', perms: ['financeiro.ver'], needs: 'fin_movements',
    columns: [['Data', 'date'], ['Conta', 'text'], ['Descrição', 'text'], ['Categoria', 'text'], ['Centro de custo', 'text'], ['Entrada', 'money'], ['Saída', 'money']],
    run(cid, { from, to, entity_id, units }) {
      const { byId } = categories(cid);
      const sp = splitsByMovement(cid); // 103: rateio aparece no centro de custo (o valor da movimentação não se repete)
      const rows = db.prepare(`SELECT m.*, a.name AS account_name FROM fin_movements m JOIN fin_accounts a ON a.id = m.account_id WHERE m.company_id = ? AND m.date BETWEEN ? AND ? ${entity_id ? 'AND a.entity_id = ?' : ''}${unitIn('a.unit_id', units)} ORDER BY m.date, m.id`)
        .all(cid, from, to, ...(entity_id ? [Number(entity_id)] : [])).map((m) => [m.date, m.account_name, m.description, m.category_id ? byId.get(m.category_id)?.label || '' : '', sp.has(m.id) ? `Rateio: ${splitLabel(sp.get(m.id), m.amount_cents)}` : m.cost_center || '', m.amount_cents > 0 ? m.amount_cents : 0, m.amount_cents < 0 ? -m.amount_cents : 0]);
      return { rows, chart: chartBy(rows, 3, 6) };
    },
  },
  {
    key: 'centros_custo', module: 'Financeiro', title: 'Realizado por centro de custo (caixa, com rateio)', perms: ['financeiro.ver'], needs: 'fin_movements',
    columns: [['Centro de custo', 'text'], ['Tipo', 'text'], ['Categoria', 'text'], ['Valor', 'money'], ['Lançamentos', 'int']],
    run(cid, { from, to, entity_id, units }) { // 103: cada parte do rateio conta no seu centro; movimentação rateada não conta inteira
      const { byId } = categories(cid);
      const ccs = new Map(ccAll(cid).map((c) => [c.id, c]));
      const agg = new Map();
      for (const it of caixaItems(cid, from, to, entity_id ? Number(entity_id) : null, units)) {
        const cc = it.cc_id ? ccs.get(it.cc_id) : null;
        const k = `${cc ? cc.id : 0}|${it.kind}|${it.category_id || 0}`;
        const g = agg.get(k) || { cc: cc ? ccLabel(cc) : (it.ref.cost_center_text ? `${it.ref.cost_center_text} (não cadastrado)` : 'Sem centro de custo'), kind: it.kind === 'receita' ? 'Receita' : 'Despesa', cat: it.category_id ? byId.get(it.category_id)?.label || '' : 'Sem categoria', v: 0, n: 0 };
        g.v += it.value; g.n += 1; agg.set(k, g);
      }
      const rows = [...agg.values()].sort((a, b) => a.cc.localeCompare(b.cc, 'pt-BR') || a.kind.localeCompare(b.kind) || a.cat.localeCompare(b.cat, 'pt-BR')).map((g) => [g.cc, g.kind, g.cat, g.v, g.n]);
      return { rows, chart: chartBy(rows, 0, 3), note: 'Base caixa, sem transferências; estornos anulam. Movimentação rateada entra pelas partes (uma vez só).' };
    },
  },
  {
    key: 'rentabilidade', module: 'Frota', title: 'Rentabilidade por carro', perms: ['painel.ver', 'financeiro.ver'], needs: 'fleet_vehicles',
    columns: [['Placa', 'text'], ['Modelo', 'text'], ['Receita', 'money'], ['Manutenção', 'money'], ['Combustível', 'money'], ['Outros custos', 'money'], ['Custos', 'money'], ['Resultado', 'money'], ['Margem', 'pct'], ['Ocupação', 'pct']],
    run(cid, { from, to, units }) {
      const r = profitability(cid, { from, to, ...(units ? { only: visibleVehicleIds(cid, units), units } : {}) });
      const list = Array.isArray(r) ? r : r.list || r.vehicles || [];
      const rows = list.map((v) => [v.plate, v.model || '', v.revenue_cents, v.maintenance_cents, v.fuel_cents, v.costs_cents - v.maintenance_cents - v.fuel_cents, v.costs_cents, v.result_cents, v.margin, v.occupancy]);
      return { rows, chart: chartBy(rows, 0, 7), note: 'Mesmo cálculo de 🚗 Frota › Rentabilidade (inclui o custo fixo mensal informado em cada carro — parcela, rastreador e outros — e o seguro e o IPVA/licenciamento dos documentos do carro, rateados pela vigência, mais a parte de cada carro nas apólices, dividida automaticamente).' };
    },
  },
  {
    key: 'ocupacao', module: 'Frota', title: 'Ocupação da frota (dias locados ÷ dias ativos)', perms: ['frota.ver'], needs: 'fleet_vehicles',
    columns: [['Placa', 'text'], ['Modelo', 'text'], ['Categoria', 'text'], ['Situação', 'text'], ['Dias ativos', 'int'], ['Dias locados', 'int'], ['Ocupação', 'pct'], ['Locações', 'int'], ['Km rodados', 'int']],
    run(cid, { from, to, units }) {
      const r = profitability(cid, { from, to, ...(units ? { only: visibleVehicleIds(cid, units), units } : {}) });
      const list = Array.isArray(r) ? r : r.list || r.vehicles || [];
      const rows = list.map((v) => [v.plate, v.model || '', v.category || '', v.status, v.active_days, v.rented_days, v.occupancy, v.rentals, v.km]);
      return { rows, chart: rows.map((x) => ({ label: x[0], value: Math.round((x[6] || 0) * 1000) / 10 })).sort((a, b) => b.value - a.value).slice(0, 15), chart_unit: '%', note: 'Conta as saídas de locação e carro substituto (Frota › com quem está o carro). Dias distintos: reserva + substituto não contam dobrado.' };
    },
  },
  {
    key: 'os_manutencao', module: 'Manutenção', title: 'Ordens de serviço de manutenção abertas no período', perms: ['manutencao.ver'], needs: 'fleet_work_orders',
    columns: [['OS', 'text'], ['Placa', 'text'], ['Tipo', 'text'], ['Situação', 'text'], ['Aberta em', 'date'], ['Concluída em', 'date'], ['Oficina', 'text'], ['Orçamento', 'money'], ['Custo final', 'money']],
    run(cid, { from, to, units }) {
      const rows = db.prepare(`SELECT * FROM fleet_work_orders WHERE company_id = ? AND opened_date BETWEEN ? AND ?${carIn('fleet_work_orders', units)} ORDER BY opened_date, number`).all(cid, from, to)
        .map((w) => [osNumber(w.number), w.plate, OS_KINDS[w.kind] || w.kind, OS_STATUS[w.status] || w.status, w.opened_date, w.finished_date || '', w.supplier_name || '', w.total_cents, w.final_cost_cents ?? 0]);
      return { rows, chart: chartBy(rows, 1, 8) };
    },
  },
  {
    key: 'compras', module: 'Compras', title: 'Compras (requisições e pedidos) do período', perms: ['compras.solicitar', 'compras.gerenciar', 'compras.aprovar', 'estoque.ver'], needs: 'purchases',
    columns: [['Requisição', 'text'], ['Pedido', 'text'], ['Criada em', 'date'], ['O que é', 'text'], ['Fornecedor', 'text'], ['Situação', 'text'], ['Total', 'money'], ['Total aprovado', 'money']],
    run(cid, { from, to, units }) {
      const rows = db.prepare(`SELECT * FROM purchases WHERE company_id = ? AND date(created_at, 'unixepoch', '-4 hours') BETWEEN ? AND ?${unitIn('COALESCE(purchases.unit_id, (SELECT l.unit_id FROM stock_locations l WHERE l.id = purchases.location_id))', units)} ORDER BY number`).all(cid, from, to)
        .map((p) => [rqNumber(p.number), pcNumber(p.po_number) || '', new Date((p.created_at - 4 * 3600) * 1000).toISOString().slice(0, 10), p.title, p.supplier_name || '', COMPRA_STATUS[p.status] || p.status, p.total_cents, p.approved_total_cents ?? 0]);
      return { rows, chart: chartBy(rows, 4, 6) };
    },
  },
  {
    key: 'sinistros', module: 'Sinistros', title: 'Sinistros ocorridos no período', perms: ['sinistros.ver'], needs: 'fleet_claims',
    columns: [['Sinistro', 'text'], ['Placa', 'text'], ['Tipo', 'text'], ['Situação', 'text'], ['Data', 'date'], ['Estimativa', 'money'], ['Indenização', 'money'], ['Cobrado do cliente', 'money']],
    run(cid, { from, to, units }) {
      const rows = db.prepare(`SELECT * FROM fleet_claims WHERE company_id = ? AND occurred_date BETWEEN ? AND ?${carIn('fleet_claims', units)} ORDER BY occurred_date, number`).all(cid, from, to)
        .map((c) => [sinNumber(c.number), c.plate, SIN_KINDS[c.kind] || c.kind, SIN_STATUS[c.status] || c.status, c.occurred_date, c.estimated_cents ?? 0, c.indemnity_cents ?? 0, c.charged_cents ?? 0]);
      return { rows, chart: chartBy(rows, 2, 5) };
    },
  },
  {
    key: 'multas', module: 'Frota', title: 'Multas de trânsito (infração no período)', perms: ['frota.ver'], needs: 'fleet_fines',
    columns: [['Placa', 'text'], ['AIT', 'text'], ['Órgão', 'text'], ['Data da infração', 'date'], ['Descrição', 'text'], ['Valor', 'money'], ['Situação', 'text'], ['Cobrança', 'text'], ['Cliente', 'text']],
    run(cid, { from, to, units }) {
      const rows = db.prepare(`SELECT * FROM fleet_fines WHERE company_id = ? AND infraction_date BETWEEN ? AND ?${carIn('fleet_fines', units)} ORDER BY infraction_date`).all(cid, from, to)
        .map((f) => [f.plate, f.ait || '', f.organ || '', f.infraction_date, f.description || '', f.amount_cents ?? 0, FINE_STATUS[f.status] || f.status, FINE_CHARGE[f.charge] || f.charge, f.customer_name || '']);
      return { rows, chart: chartBy(rows, 0, 5), note: 'Sem dados do condutor (CPF/CNH): veja em 🚗 Frota › Multas.' };
    },
  },
  {
    key: 'combustivel', module: 'Frota', title: 'Combustível e pedágio por carro', perms: ['frota.ver'], needs: 'fleet_fuelings',
    columns: [['Placa', 'text'], ['Abastecimentos', 'int'], ['Litros', 'int'], ['Combustível (empresa)', 'money'], ['Combustível (cliente)', 'money'], ['Pedágios', 'money'], ['Total da empresa', 'money']],
    run(cid, { from, to, units }) {
      const fuel = db.prepare(`SELECT plate, COUNT(*) AS n, SUM(liters_milli) AS l, SUM(CASE WHEN paid_by = 'empresa' THEN amount_cents ELSE 0 END) AS emp, SUM(CASE WHEN paid_by != 'empresa' THEN amount_cents ELSE 0 END) AS cli
        FROM fleet_fuelings WHERE company_id = ? AND status = 'ativo' AND date BETWEEN ? AND ?${carIn('fleet_fuelings', units)} GROUP BY plate`).all(cid, from, to);
      const tolls = new Map(db.prepare(`SELECT plate, SUM(amount_cents) AS v FROM fleet_tolls WHERE company_id = ? AND status = 'ativo' AND date BETWEEN ? AND ?${carIn('fleet_tolls', units)} GROUP BY plate`).all(cid, from, to).map((t) => [t.plate, t.v]));
      const plates = [...new Set([...fuel.map((f) => f.plate), ...tolls.keys()])].sort();
      const rows = plates.map((p) => { const f = fuel.find((x) => x.plate === p) || { n: 0, l: 0, emp: 0, cli: 0 }; const t = tolls.get(p) || 0; return [p, f.n, Math.round((f.l || 0) / 1000), f.emp, f.cli, t, f.emp + t]; });
      return { rows, chart: chartBy(rows, 0, 6) };
    },
  },
  {
    key: 'rh_headcount', module: 'RH', title: 'RH: quadro de colaboradores (headcount) por setor, unidade e vínculo', perms: ['rh.ver', 'rh.gerenciar'], needs: 'hr_employees',
    columns: [['Setor', 'text'], ['Unidade', 'text'], ['Vínculo', 'text'], ['Ativos no fim do período', 'int'], ['Admissões no período', 'int'], ['Desligamentos no período', 'int']],
    run(cid, { from, to, units }) {
      const list = db.prepare(`SELECT e.admission_date, e.termination_date, e.bond, d.name AS dept, u.name AS unit FROM hr_employees e
        LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN units u ON u.id = e.unit_id WHERE e.company_id = ?${unitIn('e.unit_id', units)}`).all(cid);
      const m = new Map();
      for (const e of list) {
        const k = `${e.dept || '—'}|${e.unit || '—'}|${BONDS[e.bond] || e.bond}`;
        if (!m.has(k)) m.set(k, [e.dept || '—', e.unit || '—', BONDS[e.bond] || e.bond, 0, 0, 0]);
        const r = m.get(k);
        if (e.admission_date <= to && (!e.termination_date || e.termination_date > to)) r[3] += 1;
        if (e.admission_date >= from && e.admission_date <= to) r[4] += 1;
        if (e.termination_date && e.termination_date >= from && e.termination_date <= to) r[5] += 1;
      }
      const rows = [...m.values()].filter((r) => r[3] || r[4] || r[5]).sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'));
      return { rows, chart: chartBy(rows, 0, 3), chart_unit: 'pessoas', note: 'Só contagens: sem nome, CPF, salário ou dados bancários.' };
    },
  },
  {
    key: 'prazos_juridicos', module: 'Jurídico', title: 'Prazos jurídicos com vencimento no período', perms: ['juridico.ver'], needs: 'legal_deadlines', semUnidade: true, // 195: o processo não tem unidade
    columns: [['Vencimento', 'date'], ['Processo', 'text'], ['Nº CNJ', 'text'], ['Prazo', 'text'], ['Situação', 'text'], ['Responsável', 'text']],
    run(cid, { from, to }) {
      const rows = db.prepare(`SELECT d.*, c.number AS case_number, c.cnj_number, u.name AS resp FROM legal_deadlines d JOIN legal_cases c ON c.id = d.case_id LEFT JOIN users u ON u.id = d.responsible_id
        WHERE d.company_id = ? AND d.due_date BETWEEN ? AND ? ORDER BY d.due_date`).all(cid, from, to)
        .map((d) => [d.due_date, jurCode(d.case_number), d.cnj_number || '', d.title, DEADLINE_STATUS[d.status] || d.status, d.resp || '']);
      return { rows, chart: chartBy(rows.map((r) => [...r, 1]), 4, 6), chart_unit: 'prazos' };
    },
  },
  {
    key: 'dre', module: 'Contabilidade', title: 'DRE gerencial do período (lançamentos contábeis)', perms: ['contabil.ver'], needs: 'acc_accounts',
    columns: [['Código', 'text'], ['Descrição', 'text'], ['Valor', 'money']],
    run(cid, { from, to, entity_id, units }) {
      const r = dreDasUnidades(cid, from, to, entity_id, units);
      const rows = [];
      r.groups.forEach((g, i) => { rows.push(['', g.label, g.total_cents]); for (const c of g.contas) rows.push([c.code, `  ${c.name}`, c.valor_cents]); if (i === 1) rows.push(['', '= Resultado bruto', r.resultado_bruto_cents]); });
      rows.push(['', '= Resultado do período', r.resultado_cents]);
      return { rows, chart: r.groups.map((g) => ({ label: g.label, value: g.total_cents })), note: 'Contabilidade gerencial: não substitui a escrituração do contador.' };
    },
  },
  {
    key: 'orcado_realizado', module: 'Orçamento', title: 'Orçado × realizado (versão aprovada do ano do início do período, regime de caixa)', perms: ['orcamento.ver', 'orcamento.editar', 'orcamento.aprovar'], needs: 'budgets', semUnidade: true, // 195: o orçamento é do grupo/CNPJ
    columns: [['Tipo', 'text'], ['Categoria', 'text'], ['Centro de custo', 'text'], ['Orçado acumulado', 'money'], ['Realizado acumulado', 'money'], ['Variação R$', 'money'], ['Variação %', 'text'], ['Orçado no ano', 'money']],
    run(cid, { from, to, entity_id }, actor) {
      const year = Number(from.slice(0, 4));
      const b = db.prepare("SELECT id FROM budgets WHERE company_id = ? AND year = ? AND status = 'aprovado' AND IFNULL(entity_id, 0) = ?").get(cid, year, Number(entity_id) || 0);
      if (!b) return { rows: [], note: `Não há orçamento APROVADO para ${year}${entity_id ? ' neste CNPJ' : ' (grupo todo)'}.` };
      const month = to.slice(0, 4) === String(year) ? Number(to.slice(5, 7)) : 12;
      const r = compare(cid, actor, b.id, { basis: 'caixa', month });
      const rows = r.rows.map((x) => [x.kind === 'receita' ? 'Receita' : 'Despesa', x.category, x.cost_center, x.ytd.orcado_cents, x.ytd.realizado_cents, x.ytd.variacao_cents, x.ytd.variacao_pct == null ? '' : `${String(x.ytd.variacao_pct).replace('.', ',')}%`, x.ano_orcado_cents]);
      return { rows, chart: chartBy(rows, 1, 5), note: `Acumulado de janeiro a ${MONTHS[month - 1]}/${year}.` };
    },
  },
];

const reportByKey = (k) => REPORTS.find((r) => r.key === k);
/** Relatórios que a pessoa pode ver (relatorios.ver + a permissão do módulo de cada um). */
export function listReports(cid, actor) {
  reportsViewer(actor);
  const scope = scopeOf(actor, cid); // 195 (P-193a): o restrito vê na lista quais relatórios são só da empresa toda (não abrem para ele)
  return REPORTS.filter((r) => any(actor, r.perms) && (r.requires || []).every((p) => can(actor, p))).map((r) => ({ key: r.key, module: r.module, title: r.title, columns: r.columns.map(([l, t]) => ({ label: l, type: t })), available: has(r.needs),
    ...(r.semUnidade ? { empresa_toda: true, ...(scope ? { bloqueado: relatorioDaEmpresaToda(cid, scope).message } : {}) } : {}) }));
}
export function runReport(cid, actor, key, f = {}) {
  const u = reportsViewer(actor);
  const def = reportByKey(key);
  if (!def) throw notFound('Relatório não encontrado');
  if (!any(actor, def.perms)) throw new PermissionError(`Sem permissão para o relatório "${def.title}" (é do módulo ${def.module})`);
  for (const p of def.requires || []) if (!can(actor, p)) throw new PermissionError(`Sem permissão para o relatório "${def.title}" (precisa também de "${p}")`); // 139
  // 195 (P-193a): relatório sem unidade é dado só da empresa — quem é restrito às suas unidades não recebe o consolidado
  const escopo = scopeOf(actor, cid); // fora do filtro de regional: a regional sozinha não bloqueia ninguém
  if (def.semUnidade && escopo) throw relatorioDaEmpresaToda(cid, escopo, `O relatório "${def.title}"`);
  const p = periodArgs(f);
  if (f.entity_id) entityRow(cid, f.entity_id);
  // 193 (P-183a): ?regional=<id> só nos relatórios que têm unidade (RELATORIOS_COM_UNIDADE): dentro deles o escopo da pessoa
  // vira "as unidades dela ∩ as da regional" (nunca amplia). Nos demais nada é filtrado e a resposta avisa.
  const reg = regionalDaConsulta(cid, f.regional);
  const regAplica = !!reg && !def.semUnidade; // 195: todo relatório que tem unidade lê o escopo (RELATORIOS_COM_UNIDADE ficou só como registro dos da 193)
  // 195: `units` = escopo de quem pede ∩ unidade escolhida (∩ regional, quando aberta) — null = sem filtro, tudo como antes
  const run = () => { const units = def.semUnidade ? null : unidadesDoRelatorio(cid, actor, f.unit_id || null); const o = def.run(cid, { ...p, entity_id: f.entity_id || '', unit_id: f.unit_id || '', units }, actor); o.units_filtradas = !!units; return o; };
  const out = has(def.needs) ? (regAplica ? comRegional193(reg, run) : run()) : { rows: [], note: 'Módulo ainda sem dados.' };
  if (out.units_filtradas && !/unidade/i.test(out.note || '')) out.note = [out.note, NOTA_UNIDADE].filter(Boolean).join(' ');
  if (reg) { out.criterios = [...(out.criterios || []), ['Regional', regAplica ? reg.nome : `${reg.nome} — não aplicada (relatório sem unidade: empresa toda)`]]; if (!regAplica) out.note = [AVISO_SEM_UNIDADE, out.note].filter(Boolean).join(' '); }
  // 139: o relatório pode trazer colunas próprias (ex.: um mês por coluna), indicadores, gráfico com várias séries e critérios extras
  const cols = out.columns || def.columns.map(([l, t]) => ({ label: l, type: t }));
  return { key: def.key, module: def.module, title: def.title, ...p, columns: cols, rows: out.rows, chart: out.chart || [], chart_unit: out.chart_unit || 'R$', note: out.note || null, user: u.name || null,
    ...(out.kpis ? { kpis: out.kpis } : {}), ...(out.chart_series ? { chart_series: out.chart_series } : {}), ...(out.criterios ? { criterios: out.criterios } : {}),
    ...(reg ? { regional: { id: reg.id, nome: reg.nome, aplicada: regAplica } } : {}) };
}
export function reportFile(cid, actor, key, fmt, f = {}) {
  const r = runReport(cid, actor, key, f);
  const numeric = fmt === 'xlsx';
  const cell = (v, t) => {
    if (t === 'money') return v == null ? '' : numeric ? Number(((Number(v) || 0) / 100).toFixed(2)) : dec(v); // 139: sem valor (ex.: depreciação não informada) fica vazio, não zero
    if (t === 'pct') return v == null ? '' : (numeric ? Math.round(v * 10000) / 100 : `${(Math.round(v * 1000) / 10).toString().replace('.', ',')}%`);
    if (t === 'date') return brDate(v);
    if (t === 'int') return v == null && !numeric ? '' : numeric ? Number(v) || 0 : String(v ?? 0);
    return v ?? '';
  };
  const crit = [['Relatório', r.title], ['Período', `${brDate(r.from)} a ${brDate(r.to)}`], ['Empresa', entityLabel(cid, f.entity_id)], ['Unidade', unitLabel(cid, actor, f.unit_id)], ...(r.criterios || [])];
  if (fmt === 'pdf') return reportPdf(cid, actor, key, r, crit, f); // 139: PDF com o cabeçalho de critérios (sempre)
  const head = headerRows(f, crit, actor.user);
  const data = [...head, r.columns.map((c) => (c.type === 'pct' && numeric ? `${c.label} (%)` : c.label)), ...r.rows.map((row) => row.map((v, i) => cell(v, r.columns[i].type)))];
  audit(cid, who(actor.user), 'relatorios.exportado', 'report', null, { relatorio: key, formato: fmt, de: r.from, ate: r.to, linhas: r.rows.length });
  return fileOut(`${key}_${r.from}_${r.to}`, fmt, data, r.title.slice(0, 31));
}

/** 139: PDF do relatório da tela (A4 deitado, cabeçalho de critérios sempre, gerador sem biblioteca nova: src/bi-pdf.js). */
function reportPdf(cid, actor, key, r, crit, f) {
  const fmtV = (v, t) => {
    if (t === 'money') return v == null ? '—' : (Number(v) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (t === 'pct') return v == null ? '—' : `${(Math.round(v * 1000) / 10).toString().replace('.', ',')}%`;
    if (t === 'date') return brDate(v);
    if (t === 'int') return v == null ? '—' : Number(v).toLocaleString('pt-BR');
    return String(v ?? '');
  };
  const MES = /^(\d{4})-(\d{2})$/;
  const rows = r.rows.map((row) => {
    const x = row.map((v, i) => (r.columns[i].type === 'text' && /^m[eê]s$/i.test(r.columns[i].label) && MES.test(String(v)) ? `${MONTHS[Number(String(v).slice(5, 7)) - 1].slice(0, 3).toLowerCase()}/${String(v).slice(2, 4)}` : fmtV(v, r.columns[i].type)));
    x.bold = row[0] === 'Total' || /^=/.test(String(row[1] ?? '')) || /^=/.test(String(row[0] ?? ''));
    return x;
  });
  const u = actor.user;
  // relatório muito largo pode escolher as colunas do PDF (pdf_columns); as demais ficam no Excel/CSV e o PDF avisa
  const pick = reportByKey(key)?.pdf_columns;
  const keep = pick ? r.columns.map((c, i) => (pick.includes(c.label) ? i : -1)).filter((i) => i >= 0) : r.columns.map((_, i) => i);
  const pdf = buildTablePdf({
    title: r.title, criterios: [...crit.slice(1), ['Gerado em', `${nowBr()} (Cuiabá)`], ['Gerado por', u?.name || '']], note: r.note,
    columns: keep.map((i) => r.columns[i]).map((c) => ({ label: c.type === 'money' ? `${c.label} (R$)` : c.label, type: c.type })),
    rows: rows.map((x) => { const y = keep.map((i) => x[i]); y.bold = x.bold; return y; }), footer: `SAL · ${r.title}`, ...marcaPdf(cid), // 163: logo SAL
    omitted: r.columns.filter((_, i) => !keep.includes(i)).map((c) => c.label),
  });
  audit(cid, who(u), 'relatorios.exportado', 'report', null, { relatorio: key, formato: 'pdf', de: r.from, ate: r.to, linhas: r.rows.length, unidade: f.unit_id || null, cnpj: f.entity_id || null });
  return { mime: 'application/pdf', name: `${key}_${r.from}_${r.to}.pdf`, body: pdf.buffer, inline: true };
}

// ========================================================================== PAINEL, META E ROTAS
export const hasData = (cid) => has('budgets') && !!db.prepare("SELECT 1 FROM budgets WHERE company_id = ? AND status = 'aprovado' LIMIT 1").get(cid);
/** Para o Painel (sem checar permissão: uso interno): variação do mês corrente contra o orçamento APROVADO do ano (regime de caixa). */
export function companySummary(cid) {
  const t = today(); const year = Number(t.slice(0, 4)); const month = Number(t.slice(5, 7));
  const b = db.prepare("SELECT * FROM budgets WHERE company_id = ? AND year = ? AND status = 'aprovado' ORDER BY entity_id IS NOT NULL, entity_id LIMIT 1").get(cid, year);
  if (!b) return { ano: year, mes: month, tem_aprovado: false, rascunhos: db.prepare("SELECT COUNT(*) FROM budgets WHERE company_id = ? AND status = 'rascunho'").pluck().get(cid) };
  const { rows } = build(cid, b, 'caixa');
  const tot = (kind) => { const l = rows.filter((r) => r.kind === kind); return variance(sum(l, (r) => r.orcado[month - 1]), sum(l, (r) => r.realizado[month - 1])); };
  const despesas = tot('despesa'); const receitas = tot('receita');
  const estouros = rows.filter((r) => r.budgeted && r.kind === 'despesa' && r.realizado[month - 1] > r.orcado[month - 1]).length;
  return {
    ano: year, mes: month, tem_aprovado: true, versao: b.version, entity_name: b.entity_id ? entityName(db.prepare('SELECT * FROM legal_entities WHERE id = ?').get(b.entity_id)) : 'Grupo todo',
    despesas, receitas, categorias_estouradas: estouros, rascunhos: db.prepare("SELECT COUNT(*) FROM budgets WHERE company_id = ? AND status = 'rascunho'").pluck().get(cid),
  };
}
export function summary(cid, actor) { viewer(actor); return companySummary(cid); }

export function meta(cid, actor) {
  const u = human(actor);
  const canSee = ['orcamento.ver', 'orcamento.editar', 'orcamento.aprovar'].some((p) => can(actor, p));
  const canReports = can(actor, 'relatorios.ver');
  if (!canSee && !canReports) throw new PermissionError('Sem permissão: orçamento e relatórios');
  const cats = canSee ? categories(cid).list.filter((c) => c.active).map((c) => ({ id: c.id, label: c.label, kind: c.kind, parent_id: c.parent_id })).sort((a, b) => (a.kind === b.kind ? a.label.localeCompare(b.label, 'pt-BR') : a.kind === 'receita' ? -1 : 1)) : [];
  return {
    today: today(), months: MONTHS, status: BUDGET_STATUS, origins: ORIGINS, bases: BASES, columns: BUDGET_COLUMNS,
    can_view: canSee, can_edit: can(actor, 'orcamento.editar'), can_approve: can(actor, 'orcamento.aprovar'), can_reports: canReports,
    can_fin: can(actor, 'financeiro.ver'), can_contabil: can(actor, 'contabil.ver'), user_id: u.id,
    categories: cats,
    cost_centers: canSee ? ccAll(cid).filter((c) => c.active).map((c) => ({ id: c.id, code: c.code, name: c.name, label: ccLabel(c), parent_id: c.parent_id })) : [],
    units: canSee ? db.prepare('SELECT id, name FROM units WHERE company_id = ? AND active = 1 ORDER BY name').all(cid) : [],
    // filtro "Unidade" do hub de relatórios (funil e contratos por unidade, 108): o restrito só vê as suas
    report_restricted: canReports ? !!scopeOf(actor, cid) : false, // 195: a tela diz "Minhas unidades" no lugar de "Todas"
    report_units: canReports ? (() => { const sc = scopeOf(actor, cid); return db.prepare('SELECT id, name FROM units WHERE company_id = ? AND active = 1 ORDER BY name').all(cid).filter((x) => !sc || sc.includes(x.id)); })() : [],
    entities: db.prepare('SELECT id, razao, fantasia, cnpj FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(cid).map((e) => ({ id: e.id, label: entityName(e) })),
  };
}

export function orcamentoRouter({ auth }) {
  const r = express.Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Orçamento:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  const file = (fn) => (req, res) => {
    try {
      const f = fn(req);
      res.set({ 'Content-Type': f.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `${f.inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name)}"` }); // 139: PDF abre no navegador
      res.send(f.body);
    } catch (err) { res.status(err.status || 400).type('text').send(err.message); }
  };
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  r.get('/centros', auth, wrap((req) => ({ list: listCostCenters(cid(req), actor(req), qs(req)) })));
  r.post('/centros', auth, wrap((req) => createCostCenter(cid(req), actor(req), b(req))));
  r.put('/centros/:id', auth, wrap((req) => updateCostCenter(cid(req), actor(req), req.params.id, b(req))));
  r.get('/versoes', auth, wrap((req) => ({ list: listBudgets(cid(req), actor(req), qs(req)) })));
  r.post('/versoes', auth, wrap((req) => createBudget(cid(req), actor(req), b(req))));
  r.get('/versoes/:id', auth, wrap((req) => budgetDetail(cid(req), actor(req), req.params.id)));
  r.put('/versoes/:id', auth, wrap((req) => updateBudget(cid(req), actor(req), req.params.id, b(req))));
  r.put('/versoes/:id/linhas', auth, wrap((req) => setRows(cid(req), actor(req), req.params.id, b(req))));
  r.post('/versoes/:id/aprovar', auth, wrap((req) => approveBudget(cid(req), actor(req), req.params.id, b(req))));
  r.post('/versoes/:id/revisar', auth, wrap((req) => reviseBudget(cid(req), actor(req), req.params.id, b(req))));
  r.post('/versoes/:id/descartar', auth, wrap((req) => discardBudget(cid(req), actor(req), req.params.id, b(req))));
  r.post('/versoes/:id/importar', auth, upload.single('file'), wrap((req) => importBudget(cid(req), actor(req), req.params.id, { buffer: req.file?.buffer || null, fileName: req.file?.originalname || '', csv: b(req).csv ?? null, dry: truthy(b(req).dry) })));
  r.get('/versoes/:id/exportar.:fmt', auth, file((req) => exportBudget(cid(req), actor(req), req.params.id, req.params.fmt)));
  r.get('/versoes/:id/comparativo', auth, wrap((req) => compare(cid(req), actor(req), req.params.id, qs(req))));
  r.get('/versoes/:id/comparativo.:fmt', auth, file((req) => compareFile(cid(req), actor(req), req.params.id, req.params.fmt, qs(req))));
  r.get('/versoes/:id/detalhe', auth, wrap((req) => drill(cid(req), actor(req), req.params.id, qs(req))));
  r.get('/relatorios', auth, wrap((req) => ({ list: listReports(cid(req), actor(req)) })));
  r.get('/relatorios/:key', auth, wrap((req) => runReport(cid(req), actor(req), req.params.key, qs(req))));
  r.get('/relatorios/:key/exportar.:fmt', auth, file((req) => reportFile(cid(req), actor(req), req.params.key, req.params.fmt, qs(req))));
  return r;
}
