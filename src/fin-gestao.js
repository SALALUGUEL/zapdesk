// ---------------------------------------------------------------------------
// SAL FINANCE — rodada 2 (migração 103_fin_gestao). Documentação: docs/FIN-GESTAO.md
//
// 1) FLUXO DE CAIXA COM CENÁRIOS (base / otimista / pessimista) sobre a projeção do Caixa (src/caixa.js):
//    mesmas contas, cobranças/pagamentos em aberto e movimentações futuras, com premissas CONFIGURÁVEIS por
//    empresa: % de inadimplência dos recebíveis, atraso médio (dias) dos recebimentos, % dos vencidos que se
//    espera recuperar e ajuste % dos pagamentos. Horizonte 13 semanas (semanal) ou 12 meses (mensal).
//    Nenhum percentual padrão é inventado: tudo começa em zero; a "sugestão pelo histórico" só calcula o que
//    as próprias cobranças da empresa mostram (atraso médio pago e % ainda em aberto há mais de 90 dias) e a
//    pessoa decide se grava.
// 2) CONCILIAÇÃO POR REGRAS: "o texto do extrato contém X" (opcional: sentido, conta, faixa de valor) →
//    categoria, centro de custo, contraparte (CPF/CNPJ ou nome) e descrição; tolerância de valor (só contra
//    cobranças/pagamentos em aberto da contraparte: a baixa registra o valor do extrato) e de data. SEMPRE
//    SUGESTÃO: a pessoa confirma linha a linha (ou marca as linhas e confirma o lote). A conciliação em si é a
//    do Caixa (reconcileLine), auditada como sempre.
// 3) RATEIO de uma movimentação de caixa entre vários centros de custo (percentual ou valor; a soma é
//    conferida: 100,00% ou o valor exato). O Orçado × realizado e o hub de BI (src/orcamento.js) leem as partes
//    no lugar da movimentação inteira — nunca as duas coisas —, e o estorno de uma movimentação rateada anula
//    parte por parte. Trocar o rateio guarda o anterior (removed_at), nada é apagado.
// Permissões: financeiro.ver (ver), financeiro.editar (premissas, regras, confirmar, ratear). Todas HUMAN_ONLY:
// o Lion nunca concilia, nunca rateia e nunca grava premissa.
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit } from './core/tenancy.js';
import { ValidationError } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { scopeOf } from './core/escopo.js';
import * as cx from './caixa.js';
import { entryInScope, today as finToday } from './financeiro.js';

migration('103_fin_gestao', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS fin_scenarios (
    company_id INTEGER NOT NULL,
    key TEXT NOT NULL,                          -- base | otimista | pessimista
    inad_bp INTEGER NOT NULL DEFAULT 0,         -- inadimplência dos recebíveis a vencer (centésimos de %: 500 = 5,00%)
    atraso_dias INTEGER NOT NULL DEFAULT 0,     -- atraso médio do recebimento
    recup_bp INTEGER NOT NULL DEFAULT 0,        -- % dos recebíveis JÁ vencidos que se espera receber no horizonte
    ajuste_pagar_bp INTEGER NOT NULL DEFAULT 0, -- ajuste dos pagamentos (+ = paga mais que o lançado)
    fonte TEXT, updated_by INTEGER, updated_at INTEGER,
    PRIMARY KEY (company_id, key)
  );
  CREATE TABLE IF NOT EXISTS fin_recon_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    pattern TEXT NOT NULL,                      -- texto que a descrição do extrato contém (sem acento/caixa)
    direction TEXT NOT NULL DEFAULT 'ambos',    -- entrada | saida | ambos
    account_id INTEGER,                         -- só esta conta (opcional)
    min_cents INTEGER, max_cents INTEGER,       -- faixa de valor absoluto (opcional)
    category_id INTEGER, cost_center TEXT,
    counterparty_doc TEXT, counterparty_name TEXT,
    description TEXT,                           -- descrição do lançamento (vazio = a do extrato)
    valor_tol_cents INTEGER NOT NULL DEFAULT 0, -- tolerância de valor contra cobrança/pagamento em aberto
    dias_tol INTEGER NOT NULL DEFAULT 0,        -- tolerância de data (dias, para mais ou para menos)
    priority INTEGER NOT NULL DEFAULT 100,
    active INTEGER NOT NULL DEFAULT 1,
    hits INTEGER NOT NULL DEFAULT 0, last_hit_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fin_recon_rules ON fin_recon_rules(company_id, active, priority);
  CREATE TABLE IF NOT EXISTS fin_movement_splits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    movement_id INTEGER NOT NULL,
    n INTEGER NOT NULL,
    category_id INTEGER,                        -- vazio = a categoria da movimentação
    cost_center TEXT,                           -- código do centro de custo (cost_centers.code)
    amount_cents INTEGER NOT NULL,              -- com sinal, como a movimentação; a soma das partes = valor da movimentação
    pct_bp INTEGER,                             -- rateio por percentual: a parte em centésimos de % (2500 = 25,00%)
    mode TEXT NOT NULL DEFAULT 'valor',         -- valor | pct
    transit INTEGER NOT NULL DEFAULT 0,         -- 1 = saldo de adiantamento a devolver (não é despesa)
    source TEXT NOT NULL DEFAULT 'manual',      -- manual | cartao | despesa
    note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL,
    removed_at INTEGER, removed_by INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_fin_splits ON fin_movement_splits(movement_id, removed_at);
  CREATE INDEX IF NOT EXISTS idx_fin_splits_co ON fin_movement_splits(company_id, removed_at);`);
});

export const SCENARIOS = { base: 'Base', otimista: 'Otimista', pessimista: 'Pessimista' };
export const HORIZONTES = { '13s': '13 semanas (semanal)', '12m': '12 meses (mensal)' };
export const DIRECTIONS = { ambos: 'Entrada ou saída', entrada: 'Só entradas', saida: 'Só saídas' };

const now = () => Math.floor(Date.now() / 1000);
const today = () => finToday();
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const notFound = (msg) => fail('NAO_ENCONTRADO', msg, 404);
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
export const norm = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'on' || v === 'true';
const sum = (l, f = (x) => x) => l.reduce((s, x) => s + f(x), 0);
const digits = (v) => String(v || '').replace(/\D+/g, '');
const tableExists = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);

function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários: o Lion (IA) não concilia, não rateia e não altera premissas do financeiro.');
  return actor.user;
}
function viewer(actor) { const u = human(actor); requirePerm(actor, 'financeiro.ver', 'Sem permissão: ver o financeiro'); return u; }
function editor(actor) { const u = human(actor); requirePerm(actor, 'financeiro.editar', 'Sem permissão: alterar o financeiro (premissas, regras, conciliação e rateio)'); return u; }
const who = (u) => ({ type: 'user', id: u.id });

/** "5" / "5,5" / 5.5 → 550 (centésimos de ponto percentual). */
export function pctBp(v, label, { min = 0, max = 100 } = {}) {
  if (v === '' || v == null) return 0;
  const n = typeof v === 'number' ? v : Number(String(v).replace('%', '').trim().replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) throw fail('PERCENTUAL_INVALIDO', `${label}: percentual entre ${min} e ${max}`);
  return Math.round(n * 100);
}
function intIn(v, label, lo, hi) {
  if (v === '' || v == null) return 0;
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw fail('NUMERO_INVALIDO', `${label}: número inteiro entre ${lo} e ${hi}`);
  return n;
}

// ======================================================================= 1) cenários

/** Premissas (tela): exige financeiro.ver. */
export function scenariosFor(cid, actor) { viewer(actor); return getScenarios(cid); }

export function getScenarios(cid) {
  const rows = new Map(db.prepare('SELECT * FROM fin_scenarios WHERE company_id = ?').all(cid).map((r) => [r.key, r]));
  return Object.entries(SCENARIOS).map(([key, label]) => {
    const r = rows.get(key) || {};
    return { key, label, inad_pct: (r.inad_bp || 0) / 100, atraso_dias: r.atraso_dias || 0, recup_pct: (r.recup_bp || 0) / 100, ajuste_pagar_pct: (r.ajuste_pagar_bp || 0) / 100, fonte: r.fonte || null, updated_at: r.updated_at || null, configurado: !!r.updated_at };
  });
}

export function saveScenarios(cid, actor, b = {}) {
  const u = editor(actor);
  const list = Array.isArray(b.cenarios) ? b.cenarios : [];
  const up = db.prepare(`INSERT INTO fin_scenarios (company_id, key, inad_bp, atraso_dias, recup_bp, ajuste_pagar_bp, fonte, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (company_id, key) DO UPDATE SET inad_bp = excluded.inad_bp, atraso_dias = excluded.atraso_dias, recup_bp = excluded.recup_bp, ajuste_pagar_bp = excluded.ajuste_pagar_bp,
      fonte = excluded.fonte, updated_by = excluded.updated_by, updated_at = excluded.updated_at`);
  const clean = list.map((c) => {
    if (!SCENARIOS[c.key]) throw fail('CENARIO_INVALIDO', 'Cenário inválido (base, otimista ou pessimista)');
    const L = SCENARIOS[c.key];
    return { key: c.key, inad: pctBp(c.inad_pct, `${L}: inadimplência`), atraso: intIn(c.atraso_dias, `${L}: atraso médio (dias)`, 0, 365),
      recup: pctBp(c.recup_pct, `${L}: recuperação dos vencidos`), ajuste: pctBp(c.ajuste_pagar_pct, `${L}: ajuste dos pagamentos`, { min: -50, max: 100 }), fonte: txt(c.fonte, 300) };
  });
  if (!clean.length) throw fail('SEM_CENARIOS', 'Envie as premissas dos cenários');
  db.transaction(() => { for (const c of clean) up.run(cid, c.key, c.inad, c.atraso, c.recup, c.ajuste, c.fonte, u.id, now()); })();
  audit(cid, who(u), 'financeiro.cenarios_premissas', 'fin_scenarios', cid, { cenarios: clean });
  return getScenarios(cid);
}

/**
 * Sugestão a partir do HISTÓRICO da própria empresa (não grava): cobranças de clientes com vencimento entre 365 e
 * 90 dias atrás. Inadimplência = valor ainda em aberto há mais de 90 dias ÷ valor vencido no período (sem as
 * canceladas). Atraso médio = média dos dias entre vencimento e pagamento das pagas (ponderada pelo valor; pagamento
 * adiantado conta zero).
 */
export function suggestFromHistory(cid, actor, t = today()) {
  viewer(actor);
  const from = cx.addDays(t, -365); const to = cx.addDays(t, -90);
  const rows = db.prepare("SELECT amount_cents, status, due_date, paid_at FROM fin_entries WHERE company_id = ? AND audience = 'cliente' AND status <> 'cancelado' AND due_date BETWEEN ? AND ?").all(cid, from, to);
  const total = sum(rows, (r) => r.amount_cents);
  const aberto = sum(rows.filter((r) => r.status === 'aberto'), (r) => r.amount_cents);
  const pagos = rows.filter((r) => r.status === 'pago' && r.paid_at);
  const pesos = sum(pagos, (r) => r.amount_cents);
  const atraso = pesos ? Math.round(sum(pagos, (r) => Math.max(0, cx.daysBetween(r.due_date, r.paid_at)) * r.amount_cents) / pesos) : null;
  const suficiente = rows.length >= 10;
  return {
    periodo: { de: from, ate: to }, cobrancas: rows.length, valor_cents: total, em_aberto_cents: aberto, pagas: pagos.length,
    inad_pct: total ? Math.round(aberto / total * 10000) / 100 : null, atraso_dias: atraso, suficiente,
    nota: suficiente ? 'Calculado só com as cobranças lançadas no sistema. Confira antes de usar como cenário base.' : 'Histórico insuficiente (menos de 10 cobranças vencidas no período): informe as premissas manualmente.',
  };
}

const addMonthsFirst = (iso, n) => { const [y, m] = iso.split('-').map(Number); const mm = m - 1 + n; return `${y + Math.floor(mm / 12)}-${String((mm % 12) + 1).padStart(2, '0')}-01`; };
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const brDay = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Fluxo de cada cenário. f: { horizonte: '13s'|'12m', account_id, entity_id, today, cenarios (premissas para simular sem gravar) }. */
export function scenarioFlow(cid, actor, f = {}) {
  viewer(actor);
  const scope = scopeOf(actor, cid);
  const t = f.today || today();
  const hz = HORIZONTES[f.horizonte] ? f.horizonte : '13s';
  const gran = hz === '12m' ? 'mes' : 'semana';
  const end = hz === '12m' ? cx.addDays(addMonthsFirst(t, 12), -1) : cx.addDays(t, 13 * 7 - 1);
  const sf = { account_id: f.account_id || null, entity_id: f.entity_id || null, sem_cnpj: f.sem_cnpj !== '0', ...(scope ? { scope } : {}) };
  const accounts = cx.scopeAccounts(cid, sf);
  const ids = accounts.map((a) => a.id);
  const saldoAtual = sum(accounts, (a) => cx.balanceOf(a.id, t));
  const entries = cx.scopeEntries(cid, sf);
  const future = ids.length ? db.prepare(`SELECT date, amount_cents FROM fin_movements WHERE account_id IN (${ids.map(() => '?').join(',')}) AND date > ? AND date <= ?`).all(...ids, t, end) : [];
  const buckets = cx.bucketsFor(t, end, gran);
  const premissas = Array.isArray(f.cenarios) && f.cenarios.length
    ? getScenarios(cid).map((s) => ({ ...s, ...(f.cenarios.find((x) => x.key === s.key) || {}) }))
    : getScenarios(cid);

  const cenarios = premissas.map((s) => {
    const inad = pctBp(s.inad_pct, 'Inadimplência') / 10000; const recup = pctBp(s.recup_pct, 'Recuperação') / 10000;
    const ajuste = pctBp(s.ajuste_pagar_pct, 'Ajuste', { min: -50, max: 100 }) / 10000; const atraso = intIn(s.atraso_dias, 'Atraso', 0, 365);
    const daily = new Map();
    const add = (d, v) => { const x = daily.get(d) || { in: 0, out: 0 }; if (v >= 0) x.in += v; else x.out += -v; daily.set(d, x); };
    let fora = 0; let perda = 0; let naoRecuperado = 0;
    for (const e of entries) {
      if (e.audience === 'cliente') {
        const vencida = !e.due_date || e.due_date < t;
        const v = Math.round(e.amount_cents * (vencida ? recup : 1 - inad));
        if (vencida) naoRecuperado += e.amount_cents - v; else perda += e.amount_cents - v;
        const d = cx.addDays(vencida ? t : e.due_date, atraso);
        if (d > end) fora += v; else if (v) add(d, v);
      } else {
        const d = e.due_date && e.due_date >= t ? e.due_date : t; // pagamento vencido: considerado hoje (prudente)
        if (d > end) continue;
        add(d, -Math.round(e.amount_cents * (1 + ajuste)));
      }
    }
    for (const m of future) add(m.date, m.amount_cents);
    let run = saldoAtual; let min = null; let neg = null;
    for (let d = t; d <= end; d = cx.addDays(d, 1)) {
      const x = daily.get(d); if (x) run += x.in - x.out;
      if (!min || run < min.saldo_cents) min = { saldo_cents: run, data: d };
      if (run < 0 && !neg) neg = { data: d, saldo_cents: run };
    }
    let bal = saldoAtual;
    const series = buckets.map((b) => {
      let i = 0, o = 0;
      for (let d = b.start; d <= b.end; d = cx.addDays(d, 1)) { const x = daily.get(d); if (x) { i += x.in; o += x.out; } }
      bal += i - o;
      return { ...b, label: gran === 'mes' ? `${MESES[Number(b.start.slice(5, 7)) - 1]}/${b.start.slice(2, 4)}` : `${brDay(b.start)}–${brDay(b.end)}`, entradas_cents: i, saidas_cents: o, saldo_final_cents: bal };
    });
    return {
      key: s.key, label: s.label, premissas: { inad_pct: inad * 100, atraso_dias: atraso, recup_pct: recup * 100, ajuste_pagar_pct: ajuste * 100, fonte: s.fonte || null, configurado: !!s.configurado },
      resumo: { entradas_cents: sum(series, (x) => x.entradas_cents), saidas_cents: sum(series, (x) => x.saidas_cents), saldo_final_cents: bal, menor_saldo_cents: min.saldo_cents, menor_saldo_data: min.data,
        negativo: neg, fora_do_horizonte_cents: fora, perda_inadimplencia_cents: perda, vencidos_nao_recuperados_cents: naoRecuperado },
      series,
    };
  });
  return {
    hoje: t, ate: end, horizonte: hz, horizonte_label: HORIZONTES[hz], granularidade: gran, saldo_atual_cents: saldoAtual,
    contas: accounts.map((a) => ({ id: a.id, name: a.name })), cenarios,
    notas: ['Pagamentos vencidos entram no primeiro dia (prudente). Recebíveis vencidos entram só pela % de recuperação, com o atraso médio contado a partir de hoje.',
      'Inadimplência e atraso valem para as cobranças a vencer; o que cair depois do fim do horizonte aparece em "fora do horizonte".'],
  };
}

// ======================================================================= 2) regras de conciliação

function ruleRow(cid, id) {
  const r = db.prepare('SELECT * FROM fin_recon_rules WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw notFound('Regra não encontrada');
  return r;
}
function categoryOk(cid, id) {
  if (id === '' || id == null) return null;
  const c = db.prepare('SELECT id FROM fin_categories WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw notFound('Categoria não encontrada');
  return c.id;
}
/** Centro de custo pelo código (ou nome) entre os cadastrados no Orçamento; vazio → null. Devolve o código. */
export function costCenterCode(cid, v, { required = false } = {}) {
  const s = txt(v, 80);
  if (!s) { if (required) throw fail('SEM_CENTRO', 'Escolha o centro de custo'); return null; }
  if (!tableExists('cost_centers')) return s;
  const all = db.prepare('SELECT id, code, name, active FROM cost_centers WHERE company_id = ?').all(cid);
  const c = all.find((x) => norm(x.code) === norm(s)) || all.find((x) => norm(x.name) === norm(s));
  if (!c) throw fail('CENTRO_INVALIDO', `Centro de custo "${s}" não está cadastrado (📊 Orçamento e BI › Centros de custo)`);
  if (!c.active) throw fail('CENTRO_INATIVO', `O centro de custo "${c.code}" está desativado`);
  return c.code;
}
function cleanRule(cid, b, cur = null) {
  const out = {};
  const pick = (k) => b[k] !== undefined || !cur;
  if (pick('name')) { out.name = txt(b.name, 80) || txt(b.pattern, 80); if (!out.name) throw fail('SEM_NOME', 'Dê um nome à regra'); }
  if (pick('pattern')) { out.pattern = txt(b.pattern, 120); if (!out.pattern || norm(out.pattern).length < 3) throw fail('SEM_TEXTO', 'Informe o texto que a descrição do extrato contém (pelo menos 3 letras ou números)'); }
  if (pick('direction')) { out.direction = b.direction || 'ambos'; if (!DIRECTIONS[out.direction]) throw fail('SENTIDO_INVALIDO', 'Sentido inválido'); }
  if (pick('account_id')) out.account_id = b.account_id ? cx.accountRow(cid, b.account_id).id : null;
  for (const k of ['min', 'max']) if (pick(`${k}_cents`) || b[k] !== undefined) out[`${k}_cents`] = b[k] !== undefined ? cx.parseCents(b[k], { label: k === 'min' ? 'Valor mínimo' : 'Valor máximo' }) : (b[`${k}_cents`] ?? null);
  if (pick('category_id')) out.category_id = categoryOk(cid, b.category_id);
  if (pick('cost_center')) out.cost_center = costCenterCode(cid, b.cost_center);
  if (pick('counterparty_doc')) { const d = digits(b.counterparty_doc); if (d && d.length !== 11 && d.length !== 14) throw fail('DOC_INVALIDO', 'Contraparte: CPF (11) ou CNPJ (14 dígitos)'); out.counterparty_doc = d || null; }
  if (pick('counterparty_name')) out.counterparty_name = txt(b.counterparty_name, 120);
  if (pick('description')) out.description = txt(b.description, 200);
  if (pick('valor_tol') || b.valor_tol_cents !== undefined) out.valor_tol_cents = b.valor_tol !== undefined ? (cx.parseCents(b.valor_tol, { label: 'Tolerância de valor' }) ?? 0) : Number(b.valor_tol_cents || 0);
  if (out.valor_tol_cents > 100000) throw fail('TOLERANCIA', 'Tolerância de valor acima de R$ 1.000,00: confira');
  if (pick('dias_tol')) out.dias_tol = intIn(b.dias_tol, 'Tolerância de data (dias)', 0, 30);
  if (pick('priority')) out.priority = b.priority === '' || b.priority == null ? 100 : intIn(b.priority, 'Prioridade', 1, 999);
  if (b.active !== undefined) out.active = truthy(b.active) ? 1 : 0;
  const min = out.min_cents !== undefined ? out.min_cents : cur?.min_cents; const max = out.max_cents !== undefined ? out.max_cents : cur?.max_cents;
  if (min != null && max != null && min > max) throw fail('FAIXA_INVALIDA', 'O valor mínimo é maior que o máximo');
  const merged = { ...(cur || {}), ...out };
  if (!merged.category_id && !merged.cost_center && !merged.counterparty_doc && !merged.counterparty_name && !merged.description) throw fail('SEM_ACAO', 'Diga o que a regra sugere: categoria, centro de custo, contraparte ou descrição');
  return out;
}
const ruleView = (cid) => {
  const cats = new Map(db.prepare('SELECT f.id, f.name, p.name AS parent FROM fin_categories f LEFT JOIN fin_categories p ON p.id = f.parent_id WHERE f.company_id = ?').all(cid).map((c) => [c.id, c.parent ? `${c.parent} › ${c.name}` : c.name]));
  const accs = new Map(db.prepare('SELECT id, name FROM fin_accounts WHERE company_id = ?').all(cid).map((a) => [a.id, a.name]));
  return (r) => ({ ...r, direction_label: DIRECTIONS[r.direction], category_label: r.category_id ? cats.get(r.category_id) || null : null, account_name: r.account_id ? accs.get(r.account_id) || null : null });
};
export function listRules(cid, actor, { all = false } = {}) {
  viewer(actor);
  return db.prepare(`SELECT * FROM fin_recon_rules WHERE company_id = ? ${all ? '' : 'AND active = 1'} ORDER BY active DESC, priority, id`).all(cid).map(ruleView(cid));
}
export function createRule(cid, actor, b = {}) {
  const u = editor(actor);
  const v = cleanRule(cid, b);
  const t = now();
  const vals = { company_id: cid, ...v, active: 1, created_by: u.id, created_at: t, updated_at: t };
  const cols = Object.keys(vals);
  const id = Number(db.prepare(`INSERT INTO fin_recon_rules (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...Object.values(vals)).lastInsertRowid);
  audit(cid, who(u), 'financeiro.regra_conciliacao_criada', 'fin_recon_rule', id, v);
  return ruleView(cid)(ruleRow(cid, id));
}
export function updateRule(cid, actor, id, b = {}) {
  const u = editor(actor);
  const cur = ruleRow(cid, id);
  const v = cleanRule(cid, b, cur);
  const keys = Object.keys(v);
  if (keys.length) db.prepare(`UPDATE fin_recon_rules SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(v), now(), cur.id);
  audit(cid, who(u), 'financeiro.regra_conciliacao_alterada', 'fin_recon_rule', cur.id, { campos: keys, ...v });
  return ruleView(cid)(ruleRow(cid, cur.id));
}

/** A regra vale para a linha? (texto, sentido, conta e faixa de valor) */
export function ruleMatches(r, l) {
  if (!r.active) return false;
  if (r.account_id && r.account_id !== l.account_id) return false;
  if (r.direction === 'entrada' && l.amount_cents <= 0) return false;
  if (r.direction === 'saida' && l.amount_cents >= 0) return false;
  const a = Math.abs(l.amount_cents);
  if (r.min_cents != null && a < r.min_cents) return false;
  if (r.max_cents != null && a > r.max_cents) return false;
  return ` ${norm(l.description)} `.includes(` ${norm(r.pattern)} `) || norm(l.description).includes(norm(r.pattern));
}

/** Sugestões das regras para uma linha pendente (nada é gravado). */
function ruleSuggestions(cid, l, rules, scope) {
  const out = [];
  for (const r of rules.filter((x) => ruleMatches(x, l))) {
    // contra cobrança/pagamento em aberto da contraparte, com tolerância de valor e de data
    if (r.counterparty_doc || r.counterparty_name) {
      const audience = l.amount_cents > 0 ? 'cliente' : 'fornecedor';
      const a = Math.abs(l.amount_cents);
      const from = cx.addDays(l.date, -Math.max(r.dias_tol, cx.MATCH_DAYS)); const to = cx.addDays(l.date, Math.max(r.dias_tol, cx.MATCH_DAYS));
      const cands = db.prepare(`SELECT * FROM fin_entries WHERE company_id = ? AND status = 'aberto' AND audience = ? AND amount_cents BETWEEN ? AND ? AND due_date BETWEEN ? AND ?`)
        .all(cid, audience, a - r.valor_tol_cents, a + r.valor_tol_cents, from, to)
        .filter((e) => (r.counterparty_doc ? e.doc === r.counterparty_doc : norm(e.name).includes(norm(r.counterparty_name))) && entryInScope(cid, scope, e));
      for (const e of cands.slice(0, 3)) {
        out.push({ type: 'lancamento', rule_id: r.id, rule_name: r.name, id: e.id, date: e.due_date, amount_cents: audience === 'cliente' ? e.amount_cents : -e.amount_cents,
          diferenca_cents: a - e.amount_cents, days: Math.abs(cx.daysBetween(l.date, e.due_date)), description: `${e.description}${e.name ? ` · ${e.name}` : ''}`, category_id: r.category_id });
      }
    }
    // movimentação já lançada: valor exato, data dentro da tolerância da regra
    if (r.dias_tol > cx.MATCH_DAYS) {
      const movs = db.prepare(`SELECT * FROM fin_movements WHERE company_id = ? AND account_id = ? AND amount_cents = ? AND reconciled = 0 AND reversed_at IS NULL AND kind <> 'estorno' AND date BETWEEN ? AND ?`)
        .all(cid, l.account_id, l.amount_cents, cx.addDays(l.date, -r.dias_tol), cx.addDays(l.date, r.dias_tol));
      for (const m of movs.slice(0, 3)) out.push({ type: 'movimento', rule_id: r.id, rule_name: r.name, id: m.id, date: m.date, amount_cents: m.amount_cents, days: Math.abs(cx.daysBetween(l.date, m.date)), description: m.description });
    }
    // lançar a partir da própria linha com a classificação da regra
    out.push({ type: 'regra', rule_id: r.id, rule_name: r.name, description: r.description || l.description || 'Lançamento do extrato', category_id: r.category_id, cost_center: r.cost_center, counterparty: r.counterparty_name || r.counterparty_doc || null });
  }
  return out;
}

/** Linhas pendentes do extrato (no escopo da pessoa) com as sugestões das regras além das do Caixa. */
export function ruleSuggestionList(cid, actor, f = {}) {
  viewer(actor);
  const scope = scopeOf(actor, cid);
  const { list } = cx.listStatement(cid, actor, { account_id: f.account_id || '', status: 'pendente' });
  const rules = db.prepare('SELECT * FROM fin_recon_rules WHERE company_id = ? AND active = 1 ORDER BY priority, id').all(cid);
  const cats = new Map(db.prepare('SELECT f.id, f.name, p.name AS parent FROM fin_categories f LEFT JOIN fin_categories p ON p.id = f.parent_id WHERE f.company_id = ?').all(cid).map((c) => [c.id, c.parent ? `${c.parent} › ${c.name}` : c.name]));
  const lines = list.map((l) => ({ ...l, regras: ruleSuggestions(cid, l, rules, scope).map((s) => ({ ...s, category_label: s.category_id ? cats.get(s.category_id) || null : null })) }));
  return { list: lines, com_sugestao: lines.filter((l) => l.regras.length).length, regras_ativas: rules.length };
}

/**
 * CONFIRMAÇÃO HUMANA de uma sugestão de regra: { rule_id, type: regra|lancamento|movimento, id }.
 * Refaz a conferência (a regra ainda vale, o candidato ainda serve) e chama a conciliação do Caixa.
 */
export function applySuggestion(cid, actor, lineId, b = {}) {
  const u = editor(actor);
  const scope = scopeOf(actor, cid);
  const r = ruleRow(cid, b.rule_id);
  const { list } = cx.listStatement(cid, actor, { status: 'pendente' });
  const l = list.find((x) => x.id === Number(lineId));
  if (!l) throw notFound('Linha do extrato não encontrada ou já tratada');
  if (!ruleMatches(r, l)) throw fail('REGRA_NAO_VALE', 'A regra não vale mais para esta linha (texto, sentido, conta ou valor mudaram)');
  const type = b.type || 'regra';
  const sug = ruleSuggestions(cid, l, [r], scope).find((s) => s.type === type && (type === 'regra' || s.id === Number(b.id)));
  if (!sug) throw fail('SUGESTAO_INVALIDA', 'Esta sugestão não serve mais para a linha (valor/data fora da tolerância ou já baixado)');
  let res;
  if (type === 'lancamento') res = cx.reconcileLine(cid, actor, l.id, { fin_entry_id: sug.id, category_id: r.category_id || undefined });
  else if (type === 'movimento') res = cx.reconcileLine(cid, actor, l.id, { movement_id: sug.id });
  else res = cx.reconcileLine(cid, actor, l.id, { create: { description: sug.description, category_id: r.category_id || '', cost_center: r.cost_center || '' } });
  db.prepare('UPDATE fin_recon_rules SET hits = hits + 1, last_hit_at = ? WHERE id = ?').run(now(), r.id);
  audit(cid, who(u), 'financeiro.conciliacao_por_regra', 'fin_statement_line', l.id, { regra: r.id, tipo: type, alvo: sug.id || null, diferenca_cents: sug.diferenca_cents || 0 });
  return res;
}

/** Lote: as linhas que a PESSOA marcou, cada uma com a regra escolhida (só o tipo "regra"). Erro numa linha não desfaz as outras. */
export function applyBatch(cid, actor, b = {}) {
  editor(actor);
  const items = Array.isArray(b.items) ? b.items.slice(0, 200) : [];
  if (!items.length) throw fail('SEM_LINHAS', 'Marque as linhas que quer confirmar');
  const out = [];
  for (const it of items) {
    try { applySuggestion(cid, actor, it.line_id, { rule_id: it.rule_id, type: 'regra' }); out.push({ line_id: Number(it.line_id), ok: true }); } catch (err) { out.push({ line_id: Number(it.line_id), ok: false, error: err.message }); }
  }
  return { results: out, ok: out.filter((x) => x.ok).length, falhas: out.filter((x) => !x.ok).length };
}

// ======================================================================= 3) rateio entre centros de custo

/** Partes ativas por movimentação: Map(movement_id → [partes]). Usado pelo Orçado × realizado e pelo BI. */
export function splitsByMovement(cid, ids = null) {
  if (!tableExists('fin_movement_splits')) return new Map();
  const rows = ids
    ? (ids.length ? db.prepare(`SELECT * FROM fin_movement_splits WHERE company_id = ? AND removed_at IS NULL AND movement_id IN (${ids.map(() => '?').join(',')}) ORDER BY movement_id, n`).all(cid, ...ids) : [])
    : db.prepare('SELECT * FROM fin_movement_splits WHERE company_id = ? AND removed_at IS NULL ORDER BY movement_id, n').all(cid);
  const m = new Map();
  for (const r of rows) { if (!m.has(r.movement_id)) m.set(r.movement_id, []); m.get(r.movement_id).push(r); }
  return m;
}
/** Texto curto do rateio (BI): "ADM 60% · OPER 40%". */
export function splitLabel(parts, total) {
  return parts.filter((p) => !p.transit).map((p) => `${p.cost_center || 'sem centro'} ${p.pct_bp != null ? `${(p.pct_bp / 100).toLocaleString('pt-BR')}%` : total ? `${Math.round(p.amount_cents / total * 1000) / 10}%`.replace('.', ',') : ''}`).join(' · ')
    + (parts.some((p) => p.transit) ? ' · saldo a devolver' : '');
}

/** Divide `total` (com sinal) pelos pesos (inteiros ≥ 0), maiores restos: a soma bate exatamente. */
export function allocate(total, weights) {
  const W = sum(weights);
  if (!W) return weights.map(() => 0);
  const sign = total < 0 ? -1 : 1; const abs = Math.abs(total);
  const raw = weights.map((w) => abs * w / W);
  const base = raw.map(Math.floor);
  let rest = abs - sum(base);
  const order = raw.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) { if (rest <= 0) break; base[i] += 1; rest -= 1; }
  return base.map((v) => v * sign);
}

function movementFor(cid, actor, id) {
  const scope = scopeOf(actor, cid);
  const m = db.prepare('SELECT * FROM fin_movements WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!m) throw notFound('Movimentação não encontrada');
  cx.accountRow(cid, m.account_id, scope); // fora das unidades da pessoa → 404
  return m;
}
function assertSplittable(m) {
  if (m.transfer_group) throw fail('NAO_RATEIA', 'Transferência entre contas não se rateia (não é receita nem despesa)');
  if (m.kind === 'estorno') throw fail('NAO_RATEIA', 'Estorno segue o rateio da movimentação original');
  if (m.reversed_at) throw fail('NAO_RATEIA', 'Movimentação estornada não se rateia');
}

export function getSplits(cid, actor, id) {
  viewer(actor);
  const m = movementFor(cid, actor, id);
  const parts = splitsByMovement(cid, [m.id]).get(m.id) || [];
  const hist = db.prepare('SELECT COUNT(*) FROM fin_movement_splits WHERE movement_id = ? AND removed_at IS NOT NULL').pluck().get(m.id);
  return { movement: m, parts, label: parts.length ? splitLabel(parts, m.amount_cents) : null, versoes_anteriores: hist, editavel: !m.transfer_group && m.kind !== 'estorno' && !m.reversed_at && !parts.some((p) => p.source !== 'manual') };
}

/** Grava as partes (chamar já com permissão conferida). parts: [{ category_id, cost_center, amount_cents (com sinal), pct_bp, mode, transit, note }]. */
export function writeSplits(cid, userId, m, parts, source = 'manual') {
  if (sum(parts, (p) => p.amount_cents) !== m.amount_cents) throw fail('SOMA_DIFERENTE', 'A soma das partes não bate com o valor da movimentação');
  const t = now();
  db.prepare('UPDATE fin_movement_splits SET removed_at = ?, removed_by = ? WHERE movement_id = ? AND removed_at IS NULL').run(t, userId, m.id);
  const ins = db.prepare(`INSERT INTO fin_movement_splits (company_id, movement_id, n, category_id, cost_center, amount_cents, pct_bp, mode, transit, source, note, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  parts.forEach((p, i) => ins.run(cid, m.id, i + 1, p.category_id ?? null, p.cost_center ?? null, p.amount_cents, p.pct_bp ?? null, p.mode || 'valor', p.transit ? 1 : 0, source, p.note ?? null, userId, t));
}

/**
 * Rateio manual: { mode: 'pct'|'valor', parts: [{ cost_center, category_id?, pct | amount, note? }] } (2 a 20 partes).
 * Percentual: a soma tem de dar 100,00% e os centavos são distribuídos pelos maiores restos. Valor: a soma tem de dar
 * o valor exato da movimentação.
 */
export function setSplits(cid, actor, id, b = {}) {
  const u = editor(actor);
  const m = movementFor(cid, actor, id);
  assertSplittable(m);
  const cur = splitsByMovement(cid, [m.id]).get(m.id) || [];
  if (cur.some((p) => p.source !== 'manual')) throw fail('RATEIO_AUTOMATICO', 'Este rateio veio da fatura do cartão ou da prestação de contas: corrija na origem');
  const mode = b.mode === 'pct' ? 'pct' : 'valor';
  const raw = Array.isArray(b.parts) ? b.parts : [];
  if (raw.length < 2 || raw.length > 20) throw fail('PARTES', 'Rateie entre 2 e 20 partes');
  const abs = Math.abs(m.amount_cents); const sign = m.amount_cents < 0 ? -1 : 1;
  const clean = raw.map((p, i) => ({ cost_center: costCenterCode(cid, p.cost_center, { required: true }), category_id: categoryOk(cid, p.category_id), note: txt(p.note, 120),
    w: mode === 'pct' ? pctBp(p.pct, `Parte ${i + 1}`) : cx.parseCents(p.amount, { label: `Parte ${i + 1}` }) }));
  if (clean.some((p) => !p.w)) throw fail('PARTE_ZERO', 'Toda parte precisa de percentual/valor maior que zero');
  const keys = clean.map((p) => `${p.cost_center}|${p.category_id || 0}`);
  if (new Set(keys).size !== keys.length) throw fail('PARTE_REPETIDA', 'Centro de custo (e categoria) repetido: junte as partes');
  let parts;
  if (mode === 'pct') {
    const tot = sum(clean, (p) => p.w);
    if (tot !== 10000) throw fail('SOMA_DIFERENTE', `Os percentuais somam ${(tot / 100).toLocaleString('pt-BR')}%: precisam somar 100%`);
    const amounts = allocate(m.amount_cents, clean.map((p) => p.w));
    parts = clean.map((p, i) => ({ ...p, amount_cents: amounts[i], pct_bp: p.w, mode }));
  } else {
    const tot = sum(clean, (p) => p.w);
    if (tot !== abs) throw fail('SOMA_DIFERENTE', `As partes somam ${(tot / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}; a movimentação é de ${(abs / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`);
    parts = clean.map((p) => ({ ...p, amount_cents: p.w * sign, pct_bp: null, mode }));
  }
  db.transaction(() => writeSplits(cid, u.id, m, parts, 'manual'))();
  audit(cid, who(u), 'financeiro.rateio', 'fin_movement', m.id, { modo: mode, partes: parts.map((p) => ({ centro: p.cost_center, categoria: p.category_id, valor_cents: p.amount_cents, pct_bp: p.pct_bp })), substituiu: cur.length });
  return getSplits(cid, actor, m.id);
}

export function clearSplits(cid, actor, id, b = {}) {
  const u = editor(actor);
  const m = movementFor(cid, actor, id);
  const cur = splitsByMovement(cid, [m.id]).get(m.id) || [];
  if (!cur.length) throw fail('SEM_RATEIO', 'Esta movimentação não tem rateio');
  if (cur.some((p) => p.source !== 'manual')) throw fail('RATEIO_AUTOMATICO', 'Este rateio veio da fatura do cartão ou da prestação de contas: corrija na origem');
  db.prepare('UPDATE fin_movement_splits SET removed_at = ?, removed_by = ? WHERE movement_id = ? AND removed_at IS NULL').run(now(), u.id, m.id);
  audit(cid, who(u), 'financeiro.rateio_removido', 'fin_movement', m.id, { partes: cur.length, motivo: txt(b.reason, 200) });
  return getSplits(cid, actor, m.id);
}

/** Movimentações do período com a situação do rateio (aba ✂️ Rateio). */
export function listForSplit(cid, actor, f = {}) {
  viewer(actor);
  const t = today();
  const from = /^\d{4}-\d{2}-\d{2}$/.test(f.from || '') ? f.from : cx.addDays(t, -60);
  const to = /^\d{4}-\d{2}-\d{2}$/.test(f.to || '') ? f.to : t;
  // 215 (P-212c): "só as rateáveis" e a situação (rateadas / sem rateio) passaram a ser filtradas NO BANCO. Antes o banco
  // entregava as 1.000 movimentações mais recentes do período e o filtro era aplicado depois: num período com mais de 1.000,
  // "Rateadas" mostrava só as que estavam entre as 1.000 mais recentes (as antigas "não existiam") e nada avisava.
  const extra = [{ sql: "COALESCE(m.transfer_group, '') = '' AND COALESCE(m.kind, '') <> 'estorno'" }];
  const temRateio = tableExists('fin_movement_splits') ? 'EXISTS (SELECT 1 FROM fin_movement_splits s WHERE s.movement_id = m.id AND s.company_id = m.company_id AND s.removed_at IS NULL)' : '0';
  if (f.situacao === 'rateadas') extra.push({ sql: temRateio });
  else if (f.situacao === 'sem') extra.push({ sql: `NOT ${temRateio}` });
  const { list, total, limite, cortada } = cx.listMovements(cid, actor, { from, to, account_id: f.account_id || '', q: f.q || '' }, { extra });
  const sp = splitsByMovement(cid, list.map((m) => m.id));
  const out = list.map((m) => { const p = sp.get(m.id) || []; return { ...m, rateado: p.length > 0, rateio: p.length ? splitLabel(p, m.amount_cents) : null, rateio_origem: p[0]?.source || null }; });
  return { from, to, list: out, total, limite, cortada };
}

/** Itens de realizado (caixa) de uma movimentação: as partes do rateio, ou a movimentação inteira. Estorno usa as partes da original com sinal inverso. */
export function expandMovement(m, splits) {
  if (m.kind === 'devolucao_adiantamento' || m.orig_kind === 'devolucao_adiantamento') return []; // devolução do saldo do adiantamento (e o estorno dela): anula a parte "a devolver"
  const own = splits.get(m.id);
  const orig = !own && m.reversal_of ? splits.get(m.reversal_of) : null;
  const parts = own || orig;
  if (!parts) return null;
  const f = orig ? -1 : 1;
  return parts.filter((p) => !p.transit).map((p) => ({ amount_cents: p.amount_cents * f, category_id: p.category_id ?? m.category_id, cost_center: p.cost_center, split_id: p.id }));
}

export const meta = (cid, actor) => {
  viewer(actor);
  return { scenarios: SCENARIOS, horizontes: HORIZONTES, directions: DIRECTIONS, can_edit: can(actor, 'financeiro.editar'), restricted: !!scopeOf(actor, cid),
    cost_centers: tableExists('cost_centers') ? db.prepare('SELECT code, name FROM cost_centers WHERE company_id = ? AND active = 1 ORDER BY code').all(cid) : [] };
};
