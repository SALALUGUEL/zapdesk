// ---------------------------------------------------------------------------
// SAL STOCK rodada 2 (migração 110, em src/estoque-avancado.js) — núcleo do RASTREIO usado pelas movimentações de
// src/compras.js. Fica num arquivo sem dependência de compras.js (compras.js importa daqui; a migração e a API ficam
// em src/estoque-avancado.js, que é carregado depois na ordem das migrações).
//  1. LOTE, VALIDADE e NÚMERO DE SÉRIE — opcionais POR ITEM (stock_items.track_lot / track_expiry / track_serial,
//     todos desligados por padrão: item sem rastreio se movimenta exatamente como antes).
//     - Entrada avulsa de item rastreado EXIGE o lote (e a validade, se o item controla validade) e as séries
//       (uma por unidade). No recebimento de compra e no ajuste, informar é opcional: o que entra sem lote/série
//       fica no saldo "sem lote"/"sem série" do local, que aparece na tela para acertar.
//     - Saída e transferência: escolhe-se o lote (o sistema mostra primeiro o que vence antes) e/ou as séries; sem
//       informar, só sai do saldo "sem lote"/"sem série". Lote VENCIDO só sai com autorização de quem tem
//       "Ajusta estoque" (allow_expired), registrada na auditoria.
//     - A série fica ligada à saída: carro (placa) e OS — rastreio da série até o carro/OS. Devolução da saída
//       devolve a série ao estoque.
//     Saldo do lote = soma das movimentações do item no local com aquele lote (stock_movements.lot).
//  2. CUSTO MÉDIO POR LOCAL — OPÇÃO da empresa (company_settings.estoque_custo_por_local), DESLIGADA por padrão.
//     Desligada: nada muda (custo médio único do item, como sempre). Ligada: cada local tem o seu custo médio
//     (stock_loc_costs); entradas recalculam o do local; saídas, ajustes e transferências saem pelo custo do local;
//     a transferência leva o custo da origem para o destino (média ponderada no destino). O custo médio geral do
//     item continua sendo calculado igual (valor do estoque e relatórios de sempre).
// Documentação: docs/COMPRAS-ESTOQUE.md › "🏷️ Lote, validade e série" e "💲 Custo médio por local".
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { companySetting } from './core/tenancy.js';
import { isoDate, ValidationError } from './core/validate.js';

export const LOC_COST_KEY = 'estoque_custo_por_local';
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const tableOk = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const qtyTxt = (m) => String(m / 1000).replace('.', ',');
const todayIso = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const DISCRETE = new Set(['un', 'par', 'jogo', 'cx', 'pct']);

// ========================================================================== custo médio por local
export const locCostOn = (cid) => companySetting(cid, LOC_COST_KEY, '0') === '1' && tableOk('stock_loc_costs');
export function locAvg(itemId, locId, fallback) {
  const v = db.prepare('SELECT avg_cost_cents FROM stock_loc_costs WHERE item_id = ? AND location_id = ?').pluck().get(itemId, locId);
  return v ?? fallback;
}
export function setLocAvg(itemId, locId, avg, t) {
  db.prepare(`INSERT INTO stock_loc_costs (item_id, location_id, avg_cost_cents, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(item_id, location_id) DO UPDATE SET avg_cost_cents = excluded.avg_cost_cents, updated_at = excluded.updated_at`).run(itemId, locId, avg, t);
}
/** Custo unitário a usar num local (opção ligada: o do local; senão o médio do item). Sem checar permissão. */
export function costAt(cid, itemId, locId) {
  const avg = db.prepare('SELECT avg_cost_cents FROM stock_items WHERE id = ?').pluck().get(itemId) ?? 0;
  return locCostOn(cid) ? locAvg(itemId, locId, avg) : avg;
}

// ========================================================================== lote / validade / série
export const tracking = (item) => ({ lot: !!item?.track_lot, expiry: !!item?.track_expiry, serial: !!item?.track_serial });
export const isTracked = (item) => { const t = tracking(item); return t.lot || t.expiry || t.serial; };
const cleanLot = (v) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim().toUpperCase(); return s ? s.slice(0, 40) : null; };
export function parseSerials(v) {
  const list = (Array.isArray(v) ? v : String(v ?? '').split(/[\n,;]+/)).map((s) => String(s).replace(/\s+/g, '').toUpperCase().slice(0, 60)).filter(Boolean);
  const seen = new Set();
  for (const s of list) { if (seen.has(s)) throw fail('SERIE_REPETIDA', `Série repetida na lista: ${s}`); seen.add(s); }
  return list;
}
export const lotBalance = (itemId, locId, lot) => db.prepare('SELECT COALESCE(SUM(qty_milli), 0) FROM stock_movements WHERE item_id = ? AND location_id = ? AND lot = ?').pluck().get(itemId, locId, lot);
/** Saldo dos lotes do local (só os positivos somam no "com lote"). */
const lotsSum = (itemId, locId) => db.prepare(`SELECT COALESCE(SUM(q), 0) FROM (SELECT SUM(qty_milli) AS q FROM stock_movements WHERE item_id = ? AND location_id = ? AND lot IS NOT NULL GROUP BY lot) WHERE q > 0`).pluck().get(itemId, locId);
const balanceAt = (itemId, locId) => db.prepare('SELECT qty_milli FROM stock_balances WHERE item_id = ? AND location_id = ?').pluck().get(itemId, locId) ?? 0;
const serialsAt = (itemId, locId) => (tableOk('stock_serials') ? db.prepare("SELECT COUNT(*) FROM stock_serials WHERE item_id = ? AND location_id = ? AND status = 'em_estoque'").pluck().get(itemId, locId) : 0);
const expiryOfLot = (itemId, lot) => db.prepare("SELECT expiry FROM stock_movements WHERE item_id = ? AND lot = ? AND expiry IS NOT NULL ORDER BY id DESC LIMIT 1").pluck().get(itemId, lot) ?? null;

function serialCountCheck(item, qty, serials) {
  if (!DISCRETE.has(item.unit) || qty % 1000) throw fail('SERIE_QTD', 'Item com número de série: a quantidade precisa ser inteira (uma série por unidade)');
  if (serials.length !== qty / 1000) throw fail('SERIE_QTD', `Informe ${qtyTxt(qty)} número(s) de série (um por unidade); veio(ram) ${serials.length}`);
}

/**
 * Entrada de item rastreado (entrada avulsa, devolução, transferência que chega, recebimento, ajuste positivo).
 * required=true: exige lote/validade/séries conforme o item. Devolve { extra: {lot, expiry}, serials }.
 */
export function prepareIn(cid, item, qty, b = {}, { required = false } = {}) {
  const t = tracking(item);
  if (!t.lot && !t.expiry && !t.serial) return { extra: {}, serials: [] };
  const lot = t.lot ? cleanLot(b.lot) : null;
  let expiry = null;
  if (t.expiry && b.expiry !== undefined && b.expiry !== '' && b.expiry != null) {
    expiry = isoDate(b.expiry);
    if (!expiry) throw fail('VALIDADE_INVALIDA', 'Validade: data inválida');
  }
  if (t.expiry && !expiry && lot) expiry = expiryOfLot(item.id, lot);
  const serials = t.serial ? parseSerials(b.serials) : [];
  if (required) {
    if (t.lot && !lot) throw fail('SEM_LOTE', `${item.code} controla lote: informe o lote`);
    if (t.expiry && !expiry) throw fail('SEM_VALIDADE', `${item.code} controla validade: informe a validade`);
    if (t.serial && !serials.length) throw fail('SEM_SERIE', `${item.code} controla número de série: informe as séries (uma por unidade)`);
  }
  if (serials.length) {
    serialCountCheck(item, qty, serials);
    for (const s of serials) {
      const cur = db.prepare('SELECT status FROM stock_serials WHERE company_id = ? AND item_id = ? AND serial = ?').get(cid, item.id, s);
      if (cur && cur.status === 'em_estoque') throw fail('SERIE_EM_ESTOQUE', `A série ${s} já está no estoque`, 409);
      if (cur && cur.status === 'usado') throw fail('SERIE_USADA', `A série ${s} saiu para um carro/OS: devolva aquela saída em vez de dar nova entrada`, 409);
    }
  }
  return { extra: { ...(lot ? { lot } : {}), ...(expiry ? { expiry } : {}) }, serials };
}

/**
 * Saída de item rastreado (saída, transferência que sai, ajuste negativo). Sem lote informado só sai do saldo "sem
 * lote" do local; sem séries, do saldo "sem série". Lote vencido: só com allowExpired (quem tem "Ajusta estoque").
 */
export function prepareOut(cid, item, loc, qty, b = {}, { allowExpired = false } = {}) {
  const t = tracking(item);
  if (!t.lot && !t.expiry && !t.serial) return { extra: {}, serials: [], expired: false };
  const out = qty < 0 ? -qty : qty;
  const lot = t.lot ? cleanLot(b.lot) : null;
  let expiry = null; let expired = false;
  if (t.lot) {
    if (lot) {
      const have = lotBalance(item.id, loc.id, lot);
      if (have < out) throw fail('SALDO_LOTE', `Lote ${lot} de ${item.code} em ${loc.name}: há ${qtyTxt(Math.max(0, have))}, saída de ${qtyTxt(out)}`, 409);
      expiry = expiryOfLot(item.id, lot);
      if (expiry && expiry < todayIso()) {
        if (!allowExpired) throw fail('LOTE_VENCIDO', `O lote ${lot} venceu em ${expiry.split('-').reverse().join('/')}: só sai com autorização de quem tem "Ajusta estoque" (marque "autorizar lote vencido")`, 409);
        expired = true;
      }
    } else {
      const free = balanceAt(item.id, loc.id) - lotsSum(item.id, loc.id);
      if (free < out) throw fail('ESCOLHA_LOTE', `${item.code} controla lote: escolha o lote (saldo sem lote em ${loc.name}: ${qtyTxt(Math.max(0, free))})`);
    }
  }
  const serials = t.serial ? parseSerials(b.serials) : [];
  if (t.serial) {
    if (serials.length) {
      serialCountCheck(item, out, serials);
      for (const s of serials) {
        const cur = db.prepare('SELECT status, location_id FROM stock_serials WHERE company_id = ? AND item_id = ? AND serial = ?').get(cid, item.id, s);
        if (!cur || cur.status !== 'em_estoque' || cur.location_id !== loc.id) throw fail('SERIE_INVALIDA', `A série ${s} não está no estoque de ${loc.name}`, 409);
      }
    } else {
      const free = balanceAt(item.id, loc.id) - serialsAt(item.id, loc.id) * 1000;
      if (free < out) throw fail('ESCOLHA_SERIE', `${item.code} controla número de série: informe as séries que saem (saldo sem série em ${loc.name}: ${qtyTxt(Math.max(0, free))})`);
    }
  }
  return { extra: { ...(lot ? { lot } : {}), ...(expiry ? { expiry } : {}) }, serials, expired };
}

/** Grava as séries que entraram (nova ou de volta ao estoque). */
export function serialsIn(cid, item, locId, serials, movementId, t) {
  for (const s of serials) {
    db.prepare(`INSERT INTO stock_serials (company_id, item_id, serial, status, location_id, entry_movement_id, created_at, updated_at) VALUES (?, ?, ?, 'em_estoque', ?, ?, ?, ?)
      ON CONFLICT(company_id, item_id, serial) DO UPDATE SET status = 'em_estoque', location_id = excluded.location_id, exit_movement_id = NULL, vehicle_id = NULL, plate = NULL, work_order_id = NULL, updated_at = excluded.updated_at`)
      .run(cid, item.id, s, locId, movementId, t, t);
    db.prepare('INSERT INTO stock_serial_events (company_id, item_id, serial, movement_id, at) VALUES (?, ?, ?, ?, ?)').run(cid, item.id, s, movementId, t);
  }
}
/** Séries que saíram: para um carro/OS (status usado) ou para outro local (transferência). */
export function serialsOut(cid, item, serials, movementId, t, { toLocationId = null, vehicle_id = null, plate = null, work_order_id = null, status = 'usado' } = {}) {
  for (const s of serials) {
    if (toLocationId) db.prepare('UPDATE stock_serials SET location_id = ?, updated_at = ? WHERE company_id = ? AND item_id = ? AND serial = ?').run(toLocationId, t, cid, item.id, s);
    else db.prepare('UPDATE stock_serials SET status = ?, exit_movement_id = ?, vehicle_id = ?, plate = ?, work_order_id = ?, updated_at = ? WHERE company_id = ? AND item_id = ? AND serial = ?')
      .run(status, movementId, vehicle_id, plate, work_order_id, t, cid, item.id, s);
    db.prepare('INSERT INTO stock_serial_events (company_id, item_id, serial, movement_id, at) VALUES (?, ?, ?, ?, ?)').run(cid, item.id, s, movementId, t);
  }
}
/** Devolução de uma saída: as séries devolvidas precisam ter saído naquela saída. */
export function prepareGiveBack(cid, item, orig, qty, b = {}) {
  const t = tracking(item);
  if (!t.lot && !t.expiry && !t.serial) return { extra: {}, serials: [] };
  const extra = { ...(orig.lot ? { lot: orig.lot } : {}), ...(orig.expiry ? { expiry: orig.expiry } : {}) };
  const serials = t.serial ? parseSerials(b.serials) : [];
  if (serials.length) {
    serialCountCheck(item, qty, serials);
    for (const s of serials) {
      const cur = db.prepare('SELECT status, exit_movement_id FROM stock_serials WHERE company_id = ? AND item_id = ? AND serial = ?').get(cid, item.id, s);
      if (!cur || cur.status !== 'usado' || cur.exit_movement_id !== orig.id) throw fail('SERIE_INVALIDA', `A série ${s} não saiu nesta saída`, 409);
    }
  } else if (t.serial && tableOk('stock_serials') && db.prepare("SELECT 1 FROM stock_serials WHERE company_id = ? AND exit_movement_id = ? AND status = 'usado'").get(cid, orig.id)) {
    throw fail('SEM_SERIE', 'Esta saída levou números de série: informe quais séries voltam');
  }
  return { extra, serials };
}
