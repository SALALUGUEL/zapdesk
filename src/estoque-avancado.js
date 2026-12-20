// ---------------------------------------------------------------------------
// SAL STOCK rodada 2 (migração 110_estoque_avancado) — extensões de 📦 Compras e estoque (src/compras.js,
// src/suprimentos.js). Aba "🏷️ Estoque avançado" (public/estoque-avancado.js). API montada também em /api/compras.
//  1. INVENTÁRIO CÍCLICO COM CURVA ABC: classifica os itens pelo VALOR DE CONSUMO (saídas − devoluções, pelo custo
//     da movimentação) numa janela de N dias; A = itens que somam até X% do valor (padrão 80%), B até Y% (padrão
//     95%), C o resto e os sem consumo (os percentuais e a janela são da empresa). A FREQUÊNCIA de contagem de cada
//     classe (em dias) é configurada pela empresa — sem frequência, a classe não entra na agenda. A AGENDA mostra,
//     por local, os itens cuja última contagem APROVADA naquele local é mais antiga que a frequência (ou nunca
//     contados). "Abrir inventário" é ação de uma pessoa e cria o inventário da 094 (src/suprimentos.js createCount)
//     só com esses itens; NADA é ajustado sozinho: o ajuste continua só na aprovação humana do inventário.
//  2. LOTE, VALIDADE e NÚMERO DE SÉRIE opcionais por item (núcleo em src/estoque-rastreio.js): saldo por lote (o que
//     vence antes aparece primeiro), ALERTA DE VALIDADE (vencidos e a vencer em N dias, configurável) e RASTREIO DA
//     SÉRIE até o carro/OS. ETIQUETAS para impressão com código de barras Code128 (gerado aqui, sem biblioteca) ou QR
//     (biblioteca "qrcode", já instalada), com código, descrição e, se quiser, lote e validade.
//  3. CUSTO MÉDIO POR LOCAL: opção da empresa, DESLIGADA por padrão (desligada = nada muda). Ligar/desligar só quem
//     tem "Ajusta estoque", com auditoria. Ao ligar, cada local começa com o custo médio atual do item.
// Permissões: estoque.ver (ver), estoque.movimentar (abrir inventário cíclico), estoque.ajustar (configuração da curva
// ABC e opção de custo por local) — todas HUMAN_ONLY: o Lion não vê nem mexe.
// Documentação: docs/COMPRAS-ESTOQUE.md (seções 🔁 Inventário cíclico, 🏷️ Lote/validade/série, 💲 Custo por local).
// ---------------------------------------------------------------------------
import express from 'express';
import { botaoImprimir } from './core/csp.js'; // 147: botão Imprimir sem handler inline (CSP rígida)
import QRCode from 'qrcode';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf, setCompanySetting } from './core/tenancy.js';
import { can } from './core/permissions.js';
import { unitClause, unitInScope } from './core/escopo.js';
import { _interno as K, CATEGORIES } from './compras.js';
import { createCount, invCode } from './suprimentos.js';
import { LOC_COST_KEY, locCostOn, tracking } from './estoque-rastreio.js';

migration('110_estoque_avancado', (d) => {
  const has = (t, c) => d.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
  for (const [c, def] of [['track_lot', 'INTEGER NOT NULL DEFAULT 0'], ['track_expiry', 'INTEGER NOT NULL DEFAULT 0'], ['track_serial', 'INTEGER NOT NULL DEFAULT 0'], ['barcode', 'TEXT']]) {
    if (!has('stock_items', c)) d.exec(`ALTER TABLE stock_items ADD COLUMN ${c} ${def}`);
  }
  if (!has('stock_movements', 'lot')) d.exec('ALTER TABLE stock_movements ADD COLUMN lot TEXT');          // lote (item com track_lot)
  if (!has('stock_movements', 'expiry')) d.exec('ALTER TABLE stock_movements ADD COLUMN expiry TEXT');    // validade do lote
  if (!has('stock_counts', 'cycle_class')) d.exec('ALTER TABLE stock_counts ADD COLUMN cycle_class TEXT'); // inventário cíclico: A | B | C | -
  d.exec(`
  CREATE INDEX IF NOT EXISTS idx_stock_mov_lot ON stock_movements(item_id, location_id, lot);
  CREATE TABLE IF NOT EXISTS stock_serials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    item_id INTEGER NOT NULL REFERENCES stock_items(id),
    serial TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'em_estoque',  -- em_estoque | usado (saiu para carro/OS/consumo) | baixado (ajuste)
    location_id INTEGER,                        -- onde está (em_estoque) ou de onde saiu
    entry_movement_id INTEGER, exit_movement_id INTEGER,
    vehicle_id INTEGER, plate TEXT, work_order_id INTEGER, -- rastreio até o carro/OS
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, item_id, serial)
  );
  CREATE INDEX IF NOT EXISTS idx_stock_serials ON stock_serials(company_id, serial);
  CREATE TABLE IF NOT EXISTS stock_serial_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL, item_id INTEGER NOT NULL, serial TEXT NOT NULL,
    movement_id INTEGER NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_stock_serial_ev ON stock_serial_events(company_id, item_id, serial);
  CREATE TABLE IF NOT EXISTS stock_loc_costs (
    item_id INTEGER NOT NULL REFERENCES stock_items(id),
    location_id INTEGER NOT NULL REFERENCES stock_locations(id),
    avg_cost_cents INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (item_id, location_id)
  );
  CREATE TABLE IF NOT EXISTS stock_abc_settings (
    company_id INTEGER PRIMARY KEY,
    window_days INTEGER NOT NULL DEFAULT 180,   -- janela do consumo
    pct_a INTEGER NOT NULL DEFAULT 80,          -- A: até 80% do valor de consumo acumulado
    pct_b INTEGER NOT NULL DEFAULT 95,          -- B: até 95%; C: o resto
    freq_a_days INTEGER, freq_b_days INTEGER, freq_c_days INTEGER, -- frequência de contagem (sem valor = fora da agenda)
    expiry_alert_days INTEGER NOT NULL DEFAULT 30, -- alerta de validade: lotes que vencem em até N dias
    updated_by INTEGER, updated_at INTEGER
  );`);
});

const { need, human, itemOf, locationOf, sc, fail, txt, truthy, lineTotal, brDate, today, now, who } = K;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const viewer = (a) => need(a, 'estoque.ver', 'Sem permissão: ver o estoque');
const mover = (a) => need(a, 'estoque.movimentar', 'Sem permissão: abrir inventário (precisa de "Estoque")');
const adjuster = (a) => need(a, 'estoque.ajustar', 'Sem permissão: só quem tem "Ajusta estoque" muda esta configuração');
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
export const ABC_LABELS = { A: 'A — maior valor de consumo', B: 'B — valor intermediário', C: 'C — menor valor / sem consumo' };

// ========================================================================== 1. CURVA ABC E INVENTÁRIO CÍCLICO
export function abcSettings(cid) {
  const r = db.prepare('SELECT * FROM stock_abc_settings WHERE company_id = ?').get(cid);
  return { window_days: 180, pct_a: 80, pct_b: 95, freq_a_days: null, freq_b_days: null, freq_c_days: null, expiry_alert_days: 30, ...(r || {}), configured: !!r };
}
const intIn = (v, label, min, max, { nullable = false } = {}) => {
  if (v === '' || v == null) { if (nullable) return null; throw fail('VALOR_INVALIDO', `${label}: informe um número`); }
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isInteger(n) || n < min || n > max) throw fail('VALOR_INVALIDO', `${label}: use um número inteiro de ${min} a ${max}`);
  return n;
};
export function saveAbcSettings(cid, actor, b = {}) {
  const u = adjuster(actor);
  const cur = abcSettings(cid);
  const v = {
    window_days: b.window_days === undefined ? cur.window_days : intIn(b.window_days, 'Janela do consumo (dias)', 30, 730),
    pct_a: b.pct_a === undefined ? cur.pct_a : intIn(b.pct_a, 'Limite da classe A (%)', 1, 99),
    pct_b: b.pct_b === undefined ? cur.pct_b : intIn(b.pct_b, 'Limite da classe B (%)', 2, 100),
    freq_a_days: b.freq_a_days === undefined ? cur.freq_a_days : intIn(b.freq_a_days, 'Frequência da classe A (dias)', 1, 730, { nullable: true }),
    freq_b_days: b.freq_b_days === undefined ? cur.freq_b_days : intIn(b.freq_b_days, 'Frequência da classe B (dias)', 1, 730, { nullable: true }),
    freq_c_days: b.freq_c_days === undefined ? cur.freq_c_days : intIn(b.freq_c_days, 'Frequência da classe C (dias)', 1, 730, { nullable: true }),
    expiry_alert_days: b.expiry_alert_days === undefined ? cur.expiry_alert_days : intIn(b.expiry_alert_days, 'Alerta de validade (dias)', 0, 365),
  };
  if (v.pct_b <= v.pct_a) throw fail('VALOR_INVALIDO', 'O limite da classe B precisa ser maior que o da classe A');
  db.prepare(`INSERT INTO stock_abc_settings (company_id, window_days, pct_a, pct_b, freq_a_days, freq_b_days, freq_c_days, expiry_alert_days, updated_by, updated_at)
    VALUES (@cid, @window_days, @pct_a, @pct_b, @freq_a_days, @freq_b_days, @freq_c_days, @expiry_alert_days, @u, @t)
    ON CONFLICT(company_id) DO UPDATE SET window_days = excluded.window_days, pct_a = excluded.pct_a, pct_b = excluded.pct_b, freq_a_days = excluded.freq_a_days,
      freq_b_days = excluded.freq_b_days, freq_c_days = excluded.freq_c_days, expiry_alert_days = excluded.expiry_alert_days, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run({ ...v, cid, u: u.id, t: now() });
  audit(cid, who(u), 'estoque.abc_config', 'stock_abc_settings', cid, { antes: { ...cur, configured: undefined }, depois: v });
  return abcSettings(cid);
}

/**
 * Cálculo puro da curva ABC: rows [{id, value_cents}] → Map(id → {class, share_pct, cum_pct}). Ordena pelo valor
 * (maior primeiro); o item entra em A se o acumulado ANTES dele ainda está abaixo de pct_a; em B se abaixo de pct_b;
 * senão C. Valor zero (ou total zero) = C.
 */
export function classifyAbc(rows, { pct_a = 80, pct_b = 95 } = {}) {
  const sorted = [...rows].sort((x, y) => y.value_cents - x.value_cents || x.id - y.id);
  const total = sorted.reduce((s, r) => s + Math.max(0, r.value_cents), 0);
  const out = new Map();
  let cum = 0;
  for (const r of sorted) {
    const v = Math.max(0, r.value_cents);
    const before = total ? (cum / total) * 100 : 100;
    cum += v;
    const klass = !v || !total ? 'C' : before < pct_a ? 'A' : before < pct_b ? 'B' : 'C';
    out.set(r.id, { class: klass, share_pct: total ? Math.round((v / total) * 10000) / 100 : 0, cum_pct: total ? Math.round((cum / total) * 10000) / 100 : 0 });
  }
  return out;
}

function abcRows(cid, st) {
  const since = addDays(today(), -st.window_days);
  return db.prepare(`SELECT i.id, i.code, i.description, i.unit, i.category, i.avg_cost_cents,
      COALESCE((SELECT -SUM(m.total_cents) FROM stock_movements m WHERE m.item_id = i.id AND m.kind IN ('saida','devolucao') AND m.date > ?), 0) AS value_cents,
      COALESCE((SELECT -SUM(m.qty_milli) FROM stock_movements m WHERE m.item_id = i.id AND m.kind IN ('saida','devolucao') AND m.date > ?), 0) AS qty_milli
    FROM stock_items i WHERE i.company_id = ? AND i.archived_at IS NULL ORDER BY i.description`).all(since, since, cid);
}
const freqOf = (st, k) => st[`freq_${k.toLowerCase()}_days`] ?? null;

/** Curva ABC (tela): itens com classe, valor e participação; resumo por classe. */
export function abcCurve(cid, actor) {
  viewer(actor);
  const st = abcSettings(cid);
  const rows = abcRows(cid, st);
  const cls = classifyAbc(rows, st);
  const list = rows.map((r) => ({ ...r, ...cls.get(r.id), qty: r.qty_milli / 1000, category_label: CATEGORIES[r.category] || r.category }))
    .sort((a, b) => b.value_cents - a.value_cents || a.description.localeCompare(b.description));
  const resumo = Object.fromEntries(['A', 'B', 'C'].map((k) => {
    const l = list.filter((x) => x.class === k);
    return [k, { itens: l.length, valor_cents: l.reduce((s, x) => s + Math.max(0, x.value_cents), 0), frequencia_dias: freqOf(st, k) }];
  }));
  return { settings: st, desde: addDays(today(), -st.window_days), list, resumo, labels: ABC_LABELS };
}

/**
 * Agenda de contagens: por local visível, os itens (ativos, com saldo no local ou com ele como padrão) cuja última
 * contagem APROVADA naquele local é mais antiga que a frequência da classe (ou que nunca foram contados ali).
 */
export function abcAgenda(cid, actor, { location_id = '' } = {}) {
  viewer(actor);
  const st = abcSettings(cid);
  const cls = classifyAbc(abcRows(cid, st), st);
  const scope = sc(actor, cid);
  const uc = unitClause(scope, 'l.unit_id');
  const locs = db.prepare(`SELECT l.id, l.name, l.unit_id FROM stock_locations l WHERE l.company_id = ? AND l.archived_at IS NULL${uc.sql}${location_id ? ' AND l.id = ?' : ''} ORDER BY l.name`)
    .all(cid, ...uc.args, ...(location_id ? [Number(location_id)] : []));
  const t = today();
  const lastCount = db.prepare(`SELECT MAX(c.approved_at) FROM stock_count_lines x JOIN stock_counts c ON c.id = x.count_id
    WHERE x.item_id = ? AND c.location_id = ? AND c.company_id = ? AND c.status = 'aprovado'`).pluck();
  const openCount = db.prepare("SELECT number FROM stock_counts WHERE company_id = ? AND location_id = ? AND status IN ('contando','aguardando_aprovacao')").pluck();
  const out = locs.map((l) => {
    const items = db.prepare(`SELECT i.id, i.code, i.description, i.unit, COALESCE((SELECT qty_milli FROM stock_balances b WHERE b.item_id = i.id AND b.location_id = ?), 0) AS qty_milli
      FROM stock_items i WHERE i.company_id = ? AND i.archived_at IS NULL AND (i.location_id = ? OR EXISTS (SELECT 1 FROM stock_balances b WHERE b.item_id = i.id AND b.location_id = ? AND b.qty_milli <> 0))
      ORDER BY i.description`).all(l.id, cid, l.id, l.id);
    const due = [];
    for (const i of items) {
      const k = cls.get(i.id)?.class || 'C';
      const freq = freqOf(st, k);
      if (!freq) continue;
      const lastTs = lastCount.get(i.id, l.id, cid);
      const last = lastTs ? today(lastTs) : null;
      const nextDue = last ? addDays(last, freq) : null;
      if (!last || nextDue <= t) due.push({ ...i, qty: i.qty_milli / 1000, class: k, last_count: last, next_due: nextDue, overdue_days: nextDue ? daysBetween(nextDue, t) : null, frequency_days: freq });
    }
    due.sort((a, b) => a.class.localeCompare(b.class) || (a.last_count || '').localeCompare(b.last_count || '') || a.description.localeCompare(b.description));
    const open = openCount.get(cid, l.id);
    return { location_id: l.id, location_name: l.name, items: due, por_classe: Object.fromEntries(['A', 'B', 'C'].map((k) => [k, due.filter((x) => x.class === k).length])), open_count: open ? invCode(open) : null };
  });
  const missing = ['A', 'B', 'C'].filter((k) => !freqOf(st, k));
  return {
    settings: st, hoje: t, locations: out, total: out.reduce((s, x) => s + x.items.length, 0),
    aviso: missing.length ? `Sem frequência configurada para a(s) classe(s) ${missing.join(', ')}: esses itens não entram na agenda (configure em Curva ABC).` : null,
    can_open: can(actor, 'estoque.movimentar'), can_config: can(actor, 'estoque.ajustar'),
  };
}

/** Abre o inventário (094) do local só com os itens da agenda (todos ou só uma classe, ou os escolhidos). Não ajusta nada. */
export function openCycleCount(cid, actor, b = {}) {
  mover(actor);
  const loc = locationOf(cid, b.location_id || (() => { throw fail('LOCAL_INVALIDO', 'Escolha o local'); })(), { scope: sc(actor, cid) });
  const klass = b.abc_class && ['A', 'B', 'C'].includes(String(b.abc_class)) ? String(b.abc_class) : null;
  const ag = abcAgenda(cid, actor, { location_id: loc.id }).locations[0];
  let due = (ag?.items || []).filter((x) => !klass || x.class === klass);
  if (Array.isArray(b.item_ids) && b.item_ids.length) { const want = new Set(b.item_ids.map(Number)); due = due.filter((x) => want.has(x.id)); }
  if (!due.length) throw fail('NADA_A_CONTAR', 'Nenhum item da agenda para contar neste local agora');
  return createCount(cid, actor, { location_id: loc.id, item_ids: due.map((x) => x.id), abc_class: klass || '-', blind: b.blind, notes: txt(b.notes, 900) || `Inventário cíclico (curva ABC${klass ? `, classe ${klass}` : ''}) — ${due.length} item(ns) da agenda` });
}

// ========================================================================== 2. LOTES, VALIDADE, SÉRIES
const lotSelect = (scope) => {
  const uc = unitClause(scope, 'l.unit_id');
  return { sql: `SELECT m.item_id, m.location_id, m.lot, MAX(m.expiry) AS expiry, SUM(m.qty_milli) AS qty_milli, i.code, i.description, i.unit, i.avg_cost_cents, l.name AS location_name
    FROM stock_movements m JOIN stock_items i ON i.id = m.item_id JOIN stock_locations l ON l.id = m.location_id
    WHERE m.company_id = ? AND m.lot IS NOT NULL${uc.sql}`, args: uc.args };
};
const lotShape = (r, t) => ({ ...r, qty: r.qty_milli / 1000, value_cents: lineTotal(r.qty_milli, r.avg_cost_cents), expired: !!r.expiry && r.expiry < t, days_left: r.expiry ? daysBetween(t, r.expiry) : null });

/** Lotes com saldo de um item (por local; o que vence antes primeiro — sugestão de saída) e o saldo sem lote. */
export function itemLots(cid, actor, itemId) {
  viewer(actor);
  const item = itemOf(cid, itemId);
  const scope = sc(actor, cid);
  const q = lotSelect(scope);
  const t = today();
  const lots = db.prepare(`${q.sql} AND m.item_id = ? GROUP BY m.location_id, m.lot HAVING SUM(m.qty_milli) > 0 ORDER BY m.expiry IS NULL, MAX(m.expiry), m.lot`).all(cid, ...q.args, item.id).map((r) => lotShape(r, t));
  const ub = unitClause(scope, 'l.unit_id');
  const balances = db.prepare(`SELECT b.location_id, b.qty_milli, l.name AS location_name FROM stock_balances b JOIN stock_locations l ON l.id = b.location_id WHERE b.item_id = ? AND b.qty_milli <> 0${ub.sql}`).all(item.id, ...ub.args);
  const serials = db.prepare(`SELECT s.serial, s.location_id, l.name AS location_name FROM stock_serials s LEFT JOIN stock_locations l ON l.id = s.location_id WHERE s.company_id = ? AND s.item_id = ? AND s.status = 'em_estoque'${ub.sql} ORDER BY s.serial`).all(cid, item.id, ...ub.args);
  const semLote = balances.map((b) => ({ location_id: b.location_id, location_name: b.location_name, qty: (b.qty_milli - lots.filter((x) => x.location_id === b.location_id).reduce((s, x) => s + x.qty_milli, 0)) / 1000 })).filter((x) => x.qty);
  const semSerie = balances.map((b) => ({ location_id: b.location_id, location_name: b.location_name, qty: (b.qty_milli - serials.filter((x) => x.location_id === b.location_id).length * 1000) / 1000 })).filter((x) => x.qty);
  return { item_id: item.id, code: item.code, tracking: tracking(item), lots, sem_lote: tracking(item).lot ? semLote : [], serials, sem_serie: tracking(item).serial ? semSerie : [], hoje: t };
}

/** Alerta de validade: lotes com saldo vencidos ou que vencem em até N dias (padrão: configuração da empresa). */
export function expiryAlerts(cid, actor, { dias = '' } = {}) {
  viewer(actor);
  const st = abcSettings(cid);
  const n = dias === '' || dias == null ? st.expiry_alert_days : Math.min(365, Math.max(0, Number(dias) || 0));
  return { dias: n, ...expiringData(cid, sc(actor, cid), n) };
}
export function expiringData(cid, scope, n) {
  const t = today();
  const q = lotSelect(scope);
  const list = db.prepare(`${q.sql} GROUP BY m.item_id, m.location_id, m.lot HAVING SUM(m.qty_milli) > 0 AND MAX(m.expiry) IS NOT NULL AND MAX(m.expiry) <= ? ORDER BY MAX(m.expiry), i.description`)
    .all(cid, ...q.args, addDays(t, n)).map((r) => lotShape(r, t));
  return { hoje: t, list, vencidos: list.filter((x) => x.expired).length, a_vencer: list.filter((x) => !x.expired).length, valor_cents: list.reduce((s, x) => s + x.value_cents, 0) };
}

/** Rastreio da série: onde está, de onde veio e para qual carro/OS foi. */
export function serialTrace(cid, actor, { q = '', item_id = '' } = {}) {
  viewer(actor);
  const s = String(q || '').replace(/\s+/g, '').toUpperCase().slice(0, 60);
  if (!s && !item_id) throw fail('SEM_BUSCA', 'Informe o número de série (ou parte dele) ou o item');
  const scope = sc(actor, cid);
  const rows = db.prepare(`SELECT s.*, i.code, i.description, l.name AS location_name, l.unit_id, w.number AS wo_number FROM stock_serials s JOIN stock_items i ON i.id = s.item_id
    LEFT JOIN stock_locations l ON l.id = s.location_id LEFT JOIN fleet_work_orders w ON w.id = s.work_order_id
    WHERE s.company_id = ?${s ? ' AND s.serial LIKE ?' : ''}${item_id ? ' AND s.item_id = ?' : ''} ORDER BY s.serial LIMIT 200`)
    .all(cid, ...(s ? [`%${s}%`] : []), ...(item_id ? [Number(item_id)] : [])).filter((r) => unitInScope(scope, r.unit_id));
  const ev = db.prepare(`SELECT e.at, m.id AS movement_id, m.kind, m.date, m.qty_milli, m.plate, m.work_order_id, m.reason, m.lot, l.name AS location_name, u.name AS user_name, w.number AS wo_number
    FROM stock_serial_events e JOIN stock_movements m ON m.id = e.movement_id JOIN stock_locations l ON l.id = m.location_id LEFT JOIN users u ON u.id = m.user_id
    LEFT JOIN fleet_work_orders w ON w.id = m.work_order_id WHERE e.company_id = ? AND e.item_id = ? AND e.serial = ? ORDER BY e.id`);
  const ST = { em_estoque: 'No estoque', usado: 'Saiu (carro/OS/consumo)', baixado: 'Baixado em ajuste' };
  return {
    list: rows.map((r) => ({
      serial: r.serial, item_id: r.item_id, code: r.code, description: r.description, status: r.status, status_label: ST[r.status] || r.status, location_name: r.location_name,
      plate: r.plate, vehicle_id: r.vehicle_id, work_order_id: r.work_order_id, wo_code: r.wo_number ? `OS-${String(r.wo_number).padStart(5, '0')}` : null,
      history: ev.all(cid, r.item_id, r.serial).map((h) => ({ ...h, qty: h.qty_milli / 1000, wo_code: h.wo_number ? `OS-${String(h.wo_number).padStart(5, '0')}` : null })),
    })),
  };
}

// ---------- código de barras Code128 (B) em SVG, sem biblioteca ----------
// Tabela padrão do Code 128 (larguras barra/espaço de cada símbolo 0..105; 106 = parada).
const C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 '
  + '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 '
  + '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 '
  + '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 '
  + '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 '
  + '114131 311141 411131 211412 211214 211232 2331112').split(' ');
export const CODE128_TABLE = C128;
/** Valores do Code128 B (início B, dados, verificador, parada) para um texto ASCII imprimível. */
export function code128Values(text) {
  const s = String(text ?? '');
  if (!s || s.length > 48) throw fail('CODIGO_BARRAS_INVALIDO', 'Código de barras: de 1 a 48 caracteres');
  const data = [...s].map((ch) => { const c = ch.charCodeAt(0); if (c < 32 || c > 126) throw fail('CODIGO_BARRAS_INVALIDO', `Caractere não aceito no código de barras: "${ch}"`); return c - 32; });
  const check = (104 + data.reduce((sum, v, i) => sum + v * (i + 1), 0)) % 103;
  return [104, ...data, check, 106];
}
/** SVG do código de barras (módulo de `mod` px, altura `h`, texto embaixo). */
export function code128Svg(text, { mod = 2, h = 60, label = true } = {}) {
  const vals = code128Values(text);
  const quiet = 10;
  let x = quiet * mod; const bars = [];
  for (const v of vals) {
    [...C128[v]].forEach((w, i) => { const wd = Number(w) * mod; if (i % 2 === 0) bars.push(`<rect x="${x}" y="0" width="${wd}" height="${h}"/>`); x += wd; });
  }
  const width = x + quiet * mod;
  const th = label ? 16 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h + th}" viewBox="0 0 ${width} ${h + th}" role="img" aria-label="${esc(text)}"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${bars.join('')}</g>${label ? `<text x="${width / 2}" y="${h + 13}" font-family="monospace" font-size="13" text-anchor="middle">${esc(text)}</text>` : ''}</svg>`;
}
export const qrSvg = (text) => QRCode.toString(String(text), { type: 'svg', margin: 1, errorCorrectionLevel: 'M', width: 120 });

/** Etiquetas para impressão (HTML): itens escolhidos, N cópias, Code128 ou QR, com lote/validade opcionais. */
export async function labelsHtml(cid, actor, { ids = '', copias = '1', tipo = 'barras', lote = '', validade = '' } = {}) {
  viewer(actor);
  const list = String(ids).split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 100);
  if (!list.length) throw fail('SEM_ITENS', 'Escolha os itens das etiquetas');
  const n = Math.min(100, Math.max(1, Number(copias) || 1));
  const qr = tipo === 'qr';
  const lot = txt(lote, 40); const val = validade && /^\d{4}-\d{2}-\d{2}$/.test(String(validade)) ? String(validade) : null;
  const cells = [];
  for (const id of list) {
    const it = itemOf(cid, id);
    const content = it.barcode || it.code;
    const graphic = qr ? await qrSvg(content) : code128Svg(content);
    const cell = `<div class="lb"><b>${esc(it.code)}</b><div class="d">${esc(it.description)}</div><div class="g">${graphic}</div>${qr ? `<div class="c">${esc(content)}</div>` : ''}${lot ? `<div class="d">Lote ${esc(lot)}${val ? ` · val. ${brDate(val)}` : ''}</div>` : val ? `<div class="d">Validade ${brDate(val)}</div>` : ''}</div>`;
    for (let k = 0; k < n; k++) cells.push(cell);
  }
  audit(cid, who(human(actor)), 'estoque.etiquetas', 'stock_item', list[0], { itens: list.length, copias: n, tipo: qr ? 'qr' : 'code128' });
  const body = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Etiquetas de estoque</title><style>
    body{font-family:Arial,sans-serif;margin:8px}.bar{margin-bottom:8px}.grid{display:flex;flex-wrap:wrap;gap:6px}
    .lb{border:1px dashed #999;padding:6px;width:62mm;min-height:30mm;box-sizing:border-box;text-align:center;page-break-inside:avoid}
    .lb .d{font-size:11px}.lb .c{font-family:monospace;font-size:11px}.lb svg{max-width:100%;height:auto}@media print{.bar{display:none}.lb{border-color:#ddd}}</style></head>
    <body><div class="bar">${botaoImprimir('🖨️ Imprimir')} <small>${cells.length} etiqueta(s) · ${qr ? 'QR' : 'Code128'}</small></div><div class="grid">${cells.join('')}</div></body></html>`;
  return { mime: 'text/html; charset=utf-8', body };
}

// ========================================================================== 3. CUSTO MÉDIO POR LOCAL (opção)
export function stockOptions(cid, actor) {
  viewer(actor);
  return { custo_por_local: locCostOn(cid), can_change: can(actor, 'estoque.ajustar') };
}
/** Liga/desliga o custo médio por local. Ao ligar, cada local começa com o custo médio atual do item (fotografia). */
export function setLocCostOption(cid, actor, b = {}) {
  const u = adjuster(actor);
  const on = truthy(b.on);
  const before = locCostOn(cid);
  if (on === before) return stockOptions(cid, actor);
  const t = now();
  db.transaction(() => {
    if (on) {
      const rows = db.prepare(`SELECT b.item_id, b.location_id, i.avg_cost_cents FROM stock_balances b JOIN stock_items i ON i.id = b.item_id WHERE i.company_id = ?`).all(cid);
      const up = db.prepare(`INSERT INTO stock_loc_costs (item_id, location_id, avg_cost_cents, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(item_id, location_id) DO UPDATE SET avg_cost_cents = excluded.avg_cost_cents, updated_at = excluded.updated_at`);
      for (const r of rows) up.run(r.item_id, r.location_id, r.avg_cost_cents, t);
    }
    setCompanySetting(cid, LOC_COST_KEY, on ? '1' : '0');
  })();
  audit(cid, who(u), 'estoque.custo_por_local', 'company_setting', null, { de: before, para: on });
  return stockOptions(cid, actor);
}
/** Custo médio de cada local de um item (só com a opção ligada). */
export function itemLocCosts(cid, actor, itemId) {
  viewer(actor);
  const item = itemOf(cid, itemId);
  if (!locCostOn(cid)) return { on: false, list: [], avg_cost_cents: item.avg_cost_cents };
  const ub = unitClause(sc(actor, cid), 'l.unit_id');
  const list = db.prepare(`SELECT l.id AS location_id, l.name AS location_name, COALESCE(b.qty_milli, 0) AS qty_milli, COALESCE(c.avg_cost_cents, ?) AS avg_cost_cents
    FROM stock_locations l LEFT JOIN stock_balances b ON b.location_id = l.id AND b.item_id = ? LEFT JOIN stock_loc_costs c ON c.location_id = l.id AND c.item_id = ?
    WHERE l.company_id = ? AND (b.qty_milli <> 0 OR c.item_id IS NOT NULL)${ub.sql} ORDER BY l.name`).all(item.avg_cost_cents, item.id, item.id, cid, ...ub.args)
    .map((r) => ({ ...r, qty: r.qty_milli / 1000, value_cents: lineTotal(Math.max(0, r.qty_milli), r.avg_cost_cents) }));
  return { on: true, list, avg_cost_cents: item.avg_cost_cents };
}

// ========================================================================== meta / resumo
export function advMeta(cid, actor) {
  viewer(actor);
  const st = abcSettings(cid);
  const exp = expiringData(cid, sc(actor, cid), st.expiry_alert_days);
  return {
    settings: st, labels: ABC_LABELS, options: stockOptions(cid, actor), validade: { dias: st.expiry_alert_days, vencidos: exp.vencidos, a_vencer: exp.a_vencer },
    can_move: can(actor, 'estoque.movimentar'), can_adjust: can(actor, 'estoque.ajustar'), hoje: today(),
  };
}

// ========================================================================== API (/api/compras, equipe logada)
export function estoqueAvancadoRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Estoque avançado:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const doc = (fn) => async (req, res) => {
    try {
      const d = await fn(req);
      res.set({ 'Content-Type': d.mime, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; script-src-attr 'none'; img-src data:", 'X-Content-Type-Options': 'nosniff' });
      res.send(d.body);
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  };
  const b = (req) => req.body || {};
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  r.get('/estoque-avancado/meta', auth, wrap((req) => advMeta(cid(req), actor(req))));
  r.get('/abc', auth, wrap((req) => abcCurve(cid(req), actor(req))));
  r.put('/abc/config', auth, wrap((req) => saveAbcSettings(cid(req), actor(req), b(req))));
  r.get('/abc/agenda', auth, wrap((req) => abcAgenda(cid(req), actor(req), qs(req))));
  r.post('/abc/agenda/inventario', auth, wrap((req) => openCycleCount(cid(req), actor(req), b(req))));
  r.get('/itens/:id/lotes', auth, wrap((req) => itemLots(cid(req), actor(req), req.params.id)));
  r.get('/itens/:id/custos-locais', auth, wrap((req) => itemLocCosts(cid(req), actor(req), req.params.id)));
  r.get('/validade', auth, wrap((req) => expiryAlerts(cid(req), actor(req), qs(req))));
  r.get('/series', auth, wrap((req) => serialTrace(cid(req), actor(req), qs(req))));
  r.get('/etiquetas', auth, doc((req) => labelsHtml(cid(req), actor(req), qs(req))));
  r.get('/opcoes-estoque', auth, wrap((req) => stockOptions(cid(req), actor(req))));
  r.put('/opcoes-estoque/custo-por-local', auth, wrap((req) => setLocCostOption(cid(req), actor(req), b(req))));
  return r;
}
