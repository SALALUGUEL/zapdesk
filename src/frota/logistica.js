// ---------------------------------------------------------------------------
// Logística: agenda de entregas e retiradas de veículos (Missão M12).
//  - Tarefa de entrega (levar o carro ao cliente) ou retirada (buscar o carro com o cliente), com data/hora,
//    local, veículo, cliente, reserva/contrato e motorista (colaborador do 👥 RH, usuário do sistema ou nome).
//  - Fluxo: agendada → em rota → concluída; agendada/em rota → cancelada (com motivo). Nada é apagado.
//  - Ao concluir: km (sobe o km do carro se for maior) e nível de combustível (oitavos, como a vistoria),
//    opcionais; liga à vistoria do carro feita no dia (saída para entrega, devolução para retirada), se houver.
//  - Sugestões: reservas aprovadas/confirmadas (início = entrega, fim = retirada) e saídas da Frota com
//    devolução prevista que ainda não têm tarefa. Com o local do pedido (Missão 074): "no endereço" traz
//    endereço, referência, link do mapa, horário combinado e unidade; "na loja/unidade" não sugere nada.
//    A saída ligada ao pedido sugere a retirada no endereço do pedido. A tarefa aceita fica ligada ao pedido.
//  - Tarefa (📋 Tarefas) opcional para o motorista que é usuário do sistema.
//  - Permissões: logistica.ver (ver a agenda) e logistica.gerenciar (agendar, atribuir, mudar situação),
//    ambas só de pessoas (o Lion nunca). O motorista com logistica.ver pode iniciar/concluir a SUA tarefa.
// Documentação: docs/COMBUSTIVEL-LOGISTICA.md
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { audit, companyOf } from '../core/tenancy.js';
import { isoDate } from '../core/validate.js';
import { requirePerm, can, PermissionError } from '../core/permissions.js';
import { normPlate, today, bumpKm } from './store.js';
import './combustivel.js'; // migração 054 (fleet_logistics)
import { createTask } from '../tarefas.js';
import { scopeOf, scopeGuard, keepInScope, visibleVehicleIds, vehicleInScope, outOfScope } from '../core/escopo.js'; // M07: restrito às suas unidades

export const KINDS = { entrega: 'Entrega ao cliente', retirada: 'Retirada com o cliente' };
export const STATUS = { agendada: 'Agendada', em_rota: 'Em rota', concluida: 'Concluída', cancelada: 'Cancelada' };
export const DRIVER = { colaborador: 'Colaborador (RH)', usuario: 'Usuário do sistema', outro: 'Outro (nome)' };
export const FUEL = ['Vazio', '1/8', '1/4', '3/8', '1/2', '5/8', '3/4', '7/8', 'Cheio'];
const OPEN = ['agendada', 'em_rota'];
const RESV_OK = ['aprovada', 'aguardando_pagamento', 'confirmada'];

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const br = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const timeOf = (v) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(v ?? '').trim()); return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1].padStart(2, '0')}:${m[2]}` : null; };
/** Data e hora (Cuiabá) de um instante em segundos. */
const localOf = (ts) => { const d = new Date((ts - 4 * 3600) * 1000).toISOString(); return { date: d.slice(0, 10), time: d.slice(11, 16) }; };
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const who = (actor) => ({ type: 'user', id: actor?.user?.id });

const viewer = (actor) => { requirePerm(actor, 'logistica.ver'); return actor.user; };
const manager = (actor) => { requirePerm(actor, 'logistica.gerenciar'); return actor.user; };

function rowOf(cid, id) {
  const r = db.prepare('SELECT * FROM fleet_logistics WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw fail('NAO_ENCONTRADA', 'Entrega/retirada não encontrada', 404);
  return r;
}
const decorate = (r, day = today()) => {
  let history = [];
  try { history = JSON.parse(r.history || '[]'); } catch { history = []; }
  return {
    ...r, history, kind_label: KINDS[r.kind] || r.kind, status_label: STATUS[r.status] || r.status, driver_label: DRIVER[r.driver_kind] || null,
    fuel_label: r.fuel != null ? FUEL[r.fuel] : null, late: OPEN.includes(r.status) && r.date < day,
  };
};
const pushHistory = (r, userId, text) => {
  let h = [];
  try { h = JSON.parse(r.history || '[]'); } catch { h = []; }
  const u = userId ? db.prepare('SELECT name FROM users WHERE id = ?').get(userId)?.name : null;
  h.push({ at: now(), by: userId || null, by_name: u || null, text });
  return JSON.stringify(h.slice(-100));
};

export function getTask(cid, actor, id) {
  viewer(actor);
  const r = rowOf(cid, id);
  const inspection = r.inspection_id && has('fleet_inspections') ? db.prepare('SELECT id, kind, km, fuel, created_at FROM fleet_inspections WHERE id = ? AND company_id = ?').get(r.inspection_id, cid) : null;
  return { ...decorate(r), inspection };
}

function driverOf(cid, b) {
  const kind = DRIVER[b.driver_kind] ? b.driver_kind : (txt(b.driver_name, 160) ? 'outro' : null);
  const out = { driver_kind: kind, driver_employee_id: null, driver_user_id: null, driver_name: txt(b.driver_name, 160) };
  if (kind === 'colaborador') {
    const e = has('hr_employees') ? db.prepare("SELECT id, name, user_id FROM hr_employees WHERE id = ? AND company_id = ? AND status = 'ativo'").get(Number(b.driver_employee_id), cid) : null;
    if (!e) throw fail('MOTORISTA_INVALIDO', 'Escolha o colaborador (👥 RH)');
    Object.assign(out, { driver_employee_id: e.id, driver_name: e.name, driver_user_id: e.user_id || null });
  } else if (kind === 'usuario') {
    const u = db.prepare('SELECT id, name FROM users WHERE id = ? AND company_id = ? AND active = 1').get(Number(b.driver_user_id), cid);
    if (!u) throw fail('MOTORISTA_INVALIDO', 'Escolha o usuário');
    Object.assign(out, { driver_user_id: u.id, driver_name: u.name });
  } else if (kind === 'outro' && !out.driver_name) throw fail('MOTORISTA_INVALIDO', 'Diga o nome do motorista');
  return out;
}

function taskData(cid, b, cur = {}) {
  const out = {};
  if (b.kind !== undefined || !cur.kind) { if (!KINDS[b.kind]) throw fail('TIPO_INVALIDO', 'Escolha entrega ou retirada'); out.kind = b.kind; }
  if (b.date !== undefined || !cur.date) { const d = isoDate(b.date); if (!d) throw fail('DATA_INVALIDA', 'Informe a data'); out.date = d; }
  if (b.time !== undefined) out.time = timeOf(b.time);
  for (const [k, max] of [['place', 300], ['customer_name', 160], ['notes', 1000], ['contract_number', 40], ['reservation_code', 40]]) if (b[k] !== undefined) out[k] = txt(b[k], max);
  if (b.customer_phone !== undefined) out.customer_phone = String(b.customer_phone || '').replace(/\D/g, '').slice(0, 15) || null;
  if (b.vehicle_id !== undefined || b.plate !== undefined) {
    const v = b.vehicle_id ? db.prepare('SELECT id, plate FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(b.vehicle_id), cid)
      : b.plate ? db.prepare('SELECT id, plate FROM fleet_vehicles WHERE plate = ? AND company_id = ?').get(normPlate(b.plate), cid) : null;
    if ((b.vehicle_id || b.plate) && !v) throw fail('VEICULO_NAO_ENCONTRADO', 'Veículo não encontrado na Frota', 404);
    out.vehicle_id = v?.id || null; out.plate = v?.plate || null;
  }
  if (b.reservation_id !== undefined) {
    const r = b.reservation_id ? db.prepare('SELECT id, code FROM reservation_requests WHERE id = ? AND company_id = ?').get(Number(b.reservation_id), cid) : null;
    if (b.reservation_id && !r) throw fail('RESERVA_NAO_ENCONTRADA', 'Reserva não encontrada', 404);
    out.reservation_id = r?.id || null; if (r) out.reservation_code = r.code;
    const c = r && has('contracts') ? db.prepare("SELECT id, number FROM contracts WHERE reservation_id = ? AND company_id = ? AND status <> 'cancelado' ORDER BY id DESC LIMIT 1").get(r.id, cid) : null;
    if (c) { out.contract_id = c.id; out.contract_number = c.number; }
  }
  if (b.driver_kind !== undefined || b.driver_name !== undefined) Object.assign(out, driverOf(cid, b));
  return out;
}

/** Agenda uma entrega/retirada (manual ou a partir de uma sugestão). b.create_task = criar tarefa para o motorista-usuário. */
/** M07: funcionário restrito só agenda com carro das suas unidades (sem carro, a tarefa sumiria da agenda dele). */
const needScopedVehicle = (cid, actor, vehicleId) => {
  const sc = scopeOf(actor, cid);
  if (sc && !vehicleInScope(cid, sc, vehicleId)) throw outOfScope('Escolha um carro das suas unidades');
};

export function createLogTask(cid, actor, b = {}) {
  const u = manager(actor);
  const data = taskData(cid, b);
  needScopedVehicle(cid, actor, data.vehicle_id);
  if (data.reservation_id && db.prepare("SELECT 1 FROM fleet_logistics WHERE company_id = ? AND reservation_id = ? AND kind = ? AND status <> 'cancelada'").get(cid, data.reservation_id, data.kind)) {
    throw fail('JA_AGENDADA', `Já existe ${data.kind === 'entrega' ? 'entrega' : 'retirada'} agendada para esta reserva`, 409);
  }
  const t = now();
  const row = { ...data, status: 'agendada', history: pushHistory({}, u.id, `Agendada para ${br(data.date)}${data.time ? ` ${data.time}` : ''}${data.driver_name ? ` · motorista ${data.driver_name}` : ''}`) };
  const cols = Object.keys(row);
  const id = Number(db.prepare(`INSERT INTO fleet_logistics (company_id, ${cols.join(', ')}, created_by, created_at, updated_at) VALUES (?, ${cols.map(() => '?').join(', ')}, ?, ?, ?)`)
    .run(cid, ...cols.map((k) => row[k]), u.id, t, t).lastInsertRowid);
  audit(cid, who(actor), 'logistica.agendada', 'fleet_logistics', id, { kind: data.kind, date: data.date, reservation: data.reservation_id || null });
  if (b.create_task === true || b.create_task === '1') driverTask(cid, actor, id);
  return getTask(cid, actor, id);
}

/** Tarefa em 📋 Tarefas para o motorista (precisa ser usuário do sistema). */
export function driverTask(cid, actor, id) {
  const u = manager(actor);
  const r = rowOf(cid, id);
  if (!r.driver_user_id) throw fail('MOTORISTA_SEM_USUARIO', 'O motorista precisa ser usuário do sistema (ou colaborador ligado a um usuário) para receber a tarefa');
  if (r.task_id) throw fail('JA_TEM_TAREFA', 'Esta entrega/retirada já tem tarefa', 409);
  const task = createTask(cid, actor, {
    title: `🚚 ${KINDS[r.kind]}${r.plate ? ` · ${r.plate}` : ''}${r.customer_name ? ` · ${r.customer_name}` : ''}`.slice(0, 200),
    description: [`${KINDS[r.kind]} em ${br(r.date)}${r.time ? ` às ${r.time}` : ''}.`, r.place ? `Local: ${r.place}` : null, r.customer_phone ? `Contato: ${r.customer_phone}` : null, r.contract_number ? `Contrato: ${r.contract_number}` : null, r.notes].filter(Boolean).join('\n'),
    assignee_id: r.driver_user_id, due_date: r.date, priority: 'normal',
    ...(r.plate ? { link_type: 'placa', link_ref: r.plate } : r.contract_number ? { link_type: 'contrato', link_ref: r.contract_number } : {}),
  });
  db.prepare('UPDATE fleet_logistics SET task_id = ?, history = ?, updated_at = ? WHERE id = ?').run(task.id, pushHistory(r, u.id, `📋 Tarefa criada para ${r.driver_name}`), now(), r.id);
  return getTask(cid, actor, r.id);
}

export function updateLogTask(cid, actor, id, b = {}) {
  const u = manager(actor);
  const r = rowOf(cid, id);
  if (!OPEN.includes(r.status)) throw fail('SITUACAO_INVALIDA', 'Entrega/retirada já encerrada', 409);
  const data = taskData(cid, { ...b, kind: b.kind ?? r.kind }, r);
  if ('vehicle_id' in data) needScopedVehicle(cid, actor, data.vehicle_id);
  delete data.reservation_id;
  if (!Object.keys(data).length) return getTask(cid, actor, r.id);
  const changes = [data.date && data.date !== r.date ? `nova data ${br(data.date)}` : null, data.driver_name !== undefined && data.driver_name !== r.driver_name ? `motorista ${data.driver_name || '—'}` : null].filter(Boolean);
  data.history = pushHistory(r, u.id, `Editada${changes.length ? `: ${changes.join(', ')}` : ''}`);
  db.prepare(`UPDATE fleet_logistics SET ${Object.keys(data).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(data), now(), r.id);
  audit(cid, who(actor), 'logistica.editada', 'fleet_logistics', r.id, { campos: Object.keys(data) });
  return getTask(cid, actor, r.id);
}

/** Quem pode mudar a situação: logistica.gerenciar, ou o próprio motorista (usuário) com logistica.ver. */
function mover(actor, r) {
  if (can(actor, 'logistica.gerenciar')) return actor.user;
  if (can(actor, 'logistica.ver') && r.driver_user_id && r.driver_user_id === actor.user?.id) return actor.user;
  throw new PermissionError('Sem permissão: só quem gerencia a logística ou o motorista desta entrega/retirada');
}

export function moveLogTask(cid, actor, id, b = {}) {
  viewer(actor);
  const r = rowOf(cid, id);
  const u = mover(actor, r);
  const to = b.status;
  const t = now();
  if (to === 'em_rota') {
    if (r.status !== 'agendada') throw fail('SITUACAO_INVALIDA', 'Só sai em rota o que está agendado', 409);
    db.prepare("UPDATE fleet_logistics SET status = 'em_rota', started_at = ?, started_by = ?, history = ?, updated_at = ? WHERE id = ?").run(t, u.id, pushHistory(r, u.id, '🚚 Saiu em rota'), t, r.id);
  } else if (to === 'concluida') {
    if (!OPEN.includes(r.status)) throw fail('SITUACAO_INVALIDA', 'Esta entrega/retirada já foi encerrada', 409);
    const km = b.km === undefined || b.km === '' || b.km == null ? null : Math.round(Number(String(b.km).replace(/\./g, '').replace(',', '.')));
    if (km != null && !(Number.isFinite(km) && km >= 0 && km <= 9_999_999)) throw fail('KM_INVALIDO', 'Quilometragem inválida');
    const fuel = b.fuel === undefined || b.fuel === '' || b.fuel == null ? null : Number(b.fuel);
    if (fuel != null && !(Number.isInteger(fuel) && fuel >= 0 && fuel <= 8)) throw fail('COMBUSTIVEL_INVALIDO', 'Nível de combustível inválido');
    const v = r.vehicle_id ? db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(r.vehicle_id, cid) : null;
    if (v && km != null) bumpKm(v, km); // km do carro só sobe
    // vistoria do carro no dia (saída na entrega, devolução na retirada), se a equipe fez
    let insp = Number(b.inspection_id) || null;
    if (insp && !(has('fleet_inspections') && db.prepare('SELECT 1 FROM fleet_inspections WHERE id = ? AND company_id = ?').get(insp, cid))) throw fail('VISTORIA_INVALIDA', 'Vistoria não encontrada');
    if (!insp && v && has('fleet_inspections')) {
      const day = today();
      const cand = db.prepare('SELECT id, created_at FROM fleet_inspections WHERE vehicle_id = ? AND company_id = ? AND kind = ? ORDER BY id DESC LIMIT 5').all(v.id, cid, r.kind === 'entrega' ? 'saida' : 'devolucao');
      insp = cand.find((c) => localOf(c.created_at).date === day)?.id || null;
    }
    const note = txt(b.notes, 500);
    db.prepare(`UPDATE fleet_logistics SET status = 'concluida', done_at = ?, done_by = ?, km = COALESCE(?, km), fuel = COALESCE(?, fuel), inspection_id = COALESCE(?, inspection_id),
      notes = CASE WHEN ? IS NULL THEN notes ELSE trim(COALESCE(notes, '') || char(10) || ?) END, history = ?, updated_at = ? WHERE id = ?`)
      .run(t, u.id, km, fuel, insp, note, note, pushHistory(r, u.id, `✅ Concluída${km != null ? ` · ${km.toLocaleString('pt-BR')} km` : ''}${fuel != null ? ` · combustível ${FUEL[fuel]}` : ''}`), t, r.id);
  } else if (to === 'cancelada') {
    if (!OPEN.includes(r.status)) throw fail('SITUACAO_INVALIDA', 'Esta entrega/retirada já foi encerrada', 409);
    if (!can(actor, 'logistica.gerenciar')) throw new PermissionError('Só quem gerencia a logística pode cancelar');
    const reason = txt(b.reason, 300);
    if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo do cancelamento');
    db.prepare("UPDATE fleet_logistics SET status = 'cancelada', cancel_reason = ?, canceled_by = ?, canceled_at = ?, history = ?, updated_at = ? WHERE id = ?").run(reason, u.id, t, pushHistory(r, u.id, `Cancelada: ${reason}`), t, r.id);
  } else throw fail('SITUACAO_INVALIDA', 'Situação inválida');
  audit(cid, who(actor), `logistica.${to}`, 'fleet_logistics', r.id, null);
  return getTask(cid, actor, r.id);
}

/** M07: o restrito vê as tarefas de carros das suas unidades e as em que ele é o motorista. */
const visibleTo = (cid, actor) => {
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  return vis ? (r) => vis.has(r.vehicle_id) || (!!r.driver_user_id && r.driver_user_id === actor.user?.id) : () => true;
};

/** Agenda por dia: tarefas no período (padrão: hoje + 6 dias) e atrasadas em aberto. */
export function listLog(cid, actor, { from = '', days = 7, status = '', driver = '' } = {}) {
  viewer(actor);
  const a = isoDate(from) || today();
  const z = addDays(a, Math.min(60, Math.max(1, Number(days) || 7)) - 1);
  const day = today();
  const rows = db.prepare(`SELECT * FROM fleet_logistics WHERE company_id = ?
      AND ((date BETWEEN ? AND ?) OR (status IN ('agendada','em_rota') AND date < ?))
      AND (? = '' OR status = ? OR (? = 'abertas' AND status IN ('agendada','em_rota')))
      AND (? = '' OR driver_user_id = ?)
    ORDER BY date, COALESCE(time, '99:99'), id`).all(cid, a, z, day, status, status, status, String(driver), Number(driver) || 0)
    .filter(visibleTo(cid, actor)).map((r) => decorate(r, day));
  const byDay = {};
  for (const r of rows) (byDay[r.late && r.date < a ? 'atrasadas' : r.date] ||= []).push(r);
  return { from: a, to: z, list: rows, by_day: byDay };
}

/**
 * Local do pedido de reserva para a sugestão (Missão 074, colunas da migração 074 em src/lion/reservations.js).
 * Devolve null quando o pedido diz "na loja/unidade" (o cliente vem até a loja: não há entrega nem retirada);
 * {} quando o local ainda não foi informado (sugere sem local, como antes).
 */
function resvLeg(cid, r, leg) {
  const mode = r[`${leg}_mode`];
  if (mode === 'loja') return null;
  if (mode !== 'endereco') return {};
  const unit = r[`${leg}_unit_id`] && has('units') ? db.prepare('SELECT name FROM units WHERE id = ? AND company_id = ?').pluck().get(r[`${leg}_unit_id`], cid) : null;
  const place = [r[`${leg}_address`], r[`${leg}_reference`] ? `ref.: ${r[`${leg}_reference`]}` : null].filter(Boolean).join(' — ') || null;
  const fee = leg === 'pickup' && r.delivery_fee_cents != null ? `Taxa de entrega informada: R$ ${(r.delivery_fee_cents / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}` : null;
  const notes = [r[`${leg}_map_url`] ? `Mapa: ${r[`${leg}_map_url`]}` : null, unit ? `Unidade: ${unit}` : null, r[`${leg}_time`] ? `Horário combinado: ${r[`${leg}_time`]}` : null, fee, r.local_notes].filter(Boolean).join(' · ') || null;
  return { place, notes, map_url: r[`${leg}_map_url`] || null, unit_id: r[`${leg}_unit_id`] || null, unit_name: unit || null, agreed_time: r[`${leg}_time`] || null, local_mode: 'endereco' };
}
const RESV_LOCAL_COLS = ['pickup_mode', 'pickup_unit_id', 'pickup_address', 'pickup_reference', 'pickup_map_url', 'pickup_time',
  'return_mode', 'return_unit_id', 'return_address', 'return_reference', 'return_map_url', 'return_time', 'delivery_fee_cents', 'local_notes'];

/**
 * Sugestões ainda sem tarefa: reservas aprovadas/confirmadas com início (entrega) ou fim (retirada) no
 * período e saídas da Frota com devolução prevista no período. Nada é agendado sozinho: a equipe aceita.
 * Com o local do pedido (074): "entrega/retirada no endereço" traz endereço, horário combinado e unidade;
 * "na loja/unidade" não gera sugestão. A saída ligada ao pedido (070) sugere a retirada no endereço do pedido.
 */
export function suggestions(cid, actor, { from = '', days = 7 } = {}) {
  viewer(actor);
  const a = isoDate(from) || today();
  const z = addDays(a, Math.min(60, Math.max(1, Number(days) || 7)) - 1);
  const out = [];
  const hasResv = has('reservation_requests');
  const localCols = hasResv && db.prepare('PRAGMA table_info(reservation_requests)').all().some((c) => c.name === 'pickup_mode') ? RESV_LOCAL_COLS : [];
  const resvById = (id) => (hasResv ? db.prepare(`SELECT id, code, status${localCols.map((c) => `, ${c}`).join('')} FROM reservation_requests WHERE id = ? AND company_id = ?`).get(id, cid) : null);
  const takenResv = db.prepare("SELECT 1 FROM fleet_logistics WHERE company_id = ? AND reservation_id = ? AND kind = ? AND status <> 'cancelada'");
  const contractOf = (rid) => (has('contracts') ? db.prepare("SELECT number FROM contracts WHERE reservation_id = ? AND company_id = ? AND status <> 'cancelado' ORDER BY id DESC LIMIT 1").pluck().get(rid, cid) : null);
  const hasUseLink = db.prepare('PRAGMA table_info(fleet_uses)').all().some((c) => c.name === 'reservation_id');
  if (hasResv) {
    const fromTs = Date.parse(`${a}T04:00:00Z`) / 1000; const toTs = Date.parse(`${addDays(z, 1)}T04:00:00Z`) / 1000;
    const resv = db.prepare(`SELECT id, code, status, customer_name, customer_phone, start_at, end_at${localCols.map((c) => `, ${c}`).join('')} FROM reservation_requests WHERE company_id = ? AND status IN (${RESV_OK.map(() => '?').join(',')})
      AND ((start_at >= ? AND start_at < ?) OR (end_at >= ? AND end_at < ?)) ORDER BY start_at LIMIT 200`).all(cid, ...RESV_OK, fromTs, toTs, fromTs, toTs);
    // pedido com carro na rua: a retirada sai da saída ligada (com placa e devolução prevista da saída)
    const openUse = hasUseLink ? db.prepare("SELECT 1 FROM fleet_uses WHERE company_id = ? AND reservation_id = ? AND returned_at IS NULL AND kind IN ('locacao','substituto') LIMIT 1") : null;
    // carro já saiu para o pedido: não há mais entrega a sugerir
    const anyUse = hasUseLink ? db.prepare("SELECT 1 FROM fleet_uses WHERE company_id = ? AND reservation_id = ? AND kind = 'locacao' LIMIT 1") : null;
    for (const r of resv) {
      const c = contractOf(r.id);
      for (const [kind, ts, leg] of [['entrega', r.start_at, 'pickup'], ['retirada', r.end_at, 'return']]) {
        if (!ts || ts < fromTs || ts >= toTs || takenResv.get(cid, r.id, kind)) continue;
        if (kind === 'retirada' && openUse?.get(cid, r.id)) continue;
        if (kind === 'entrega' && anyUse?.get(cid, r.id)) continue;
        const loc = resvLeg(cid, r, leg);
        if (!loc) continue; // na loja/unidade: sem entrega/retirada
        const l = localOf(ts);
        out.push({ source: 'reserva', kind, kind_label: KINDS[kind], date: l.date, time: loc.agreed_time || l.time, reservation_id: r.id, reservation_code: r.code, contract_number: c || null,
          customer_name: r.customer_name, customer_phone: r.customer_phone, place: null, ...loc });
      }
    }
  }
  // saídas da Frota com devolução prevista no período (retirada) — a entrega da saída já aconteceu
  const uses = db.prepare(`SELECT u.id, u.end_date, u.customer_name, u.phone, u.contract_ref, ${hasUseLink ? 'u.reservation_id' : 'NULL AS reservation_id'}, v.id AS vehicle_id, v.plate FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id
    WHERE u.company_id = ? AND u.returned_at IS NULL AND u.kind IN ('locacao','substituto') AND u.end_date BETWEEN ? AND ? ORDER BY u.end_date LIMIT 200`).all(cid, a, z);
  const takenUse = db.prepare("SELECT 1 FROM fleet_logistics WHERE company_id = ? AND vehicle_id = ? AND kind = 'retirada' AND date = ? AND status <> 'cancelada'");
  const seenResv = new Set();
  for (const u of uses) {
    if (takenUse.get(cid, u.vehicle_id, u.end_date)) continue;
    const r = u.reservation_id ? resvById(u.reservation_id) : null;
    let link = {};
    if (r) {
      if (takenResv.get(cid, r.id, 'retirada') || seenResv.has(r.id)) continue; // já agendada para o pedido (ou já sugerida)
      const loc = resvLeg(cid, r, 'return');
      if (!loc) continue; // devolução na loja/unidade
      seenResv.add(r.id);
      link = { reservation_id: r.id, reservation_code: r.code, ...loc, time: loc.agreed_time || null };
    }
    out.push({ source: 'frota', kind: 'retirada', kind_label: KINDS.retirada, date: u.end_date, time: null, vehicle_id: u.vehicle_id, plate: u.plate, customer_name: u.customer_name, customer_phone: u.phone,
      contract_number: u.contract_ref || (r ? contractOf(r.id) : null), place: null, ...link });
  }
  // M07: restrito vê só as sugestões com carro das suas unidades (reserva ainda não tem carro)
  const sc = scopeOf(actor, cid);
  const list = sc ? keepInScope(cid, sc, out.filter((x) => x.vehicle_id)) : out;
  return { from: a, to: z, list: list.sort((x, y) => (x.date + (x.time || '')).localeCompare(y.date + (y.time || ''))) };
}

/**
 * Números do dia para o painel e para a aba (sem checar permissão).
 * scope/userId (M07): para o funcionário restrito, conta só o que ele vê na lista — carros das suas unidades
 * OU as tarefas em que ele é o motorista (mesma regra de visibleTo). Escopo null: exatamente como antes.
 */
export function companySummary(cid, scope = null, userId = null) {
  const day = today();
  let where = '';
  const extra = [];
  if (scope) {
    const ids = scope.map(Number).filter((x) => Number.isInteger(x) && x > 0);
    const byCar = ids.length ? `vehicle_id IN (SELECT sv.id FROM fleet_vehicles sv WHERE sv.company_id = ? AND sv.unit_id IN (${ids.join(',')}))` : '0';
    if (ids.length) extra.push(cid);
    const uid = Number(userId) || 0;
    where = ` AND (${byCar} OR (driver_user_id IS NOT NULL AND driver_user_id = ?))`;
    extra.push(uid);
  }
  const n = (sql, ...args) => db.prepare(sql + where).pluck().get(cid, ...args, ...extra) || 0;
  return {
    entregas_hoje: n("SELECT COUNT(*) FROM fleet_logistics WHERE company_id = ? AND kind = 'entrega' AND date = ? AND status <> 'cancelada'", day),
    retiradas_hoje: n("SELECT COUNT(*) FROM fleet_logistics WHERE company_id = ? AND kind = 'retirada' AND date = ? AND status <> 'cancelada'", day),
    concluidas_hoje: n("SELECT COUNT(*) FROM fleet_logistics WHERE company_id = ? AND date = ? AND status = 'concluida'", day),
    em_rota: n("SELECT COUNT(*) FROM fleet_logistics WHERE company_id = ? AND status = 'em_rota'"),
    atrasadas: n("SELECT COUNT(*) FROM fleet_logistics WHERE company_id = ? AND status IN ('agendada','em_rota') AND date < ?", day),
  };
}
export const hasData = (cid) => !!db.prepare('SELECT 1 FROM fleet_logistics WHERE company_id = ? LIMIT 1').get(cid);

export function meta(cid, actor) {
  viewer(actor);
  return {
    kinds: KINDS, status: STATUS, driver: DRIVER, fuel: FUEL, today: today(),
    can_manage: can(actor, 'logistica.gerenciar'), me: actor.user?.id || null,
    vehicles: keepInScope(cid, scopeOf(actor, cid), db.prepare("SELECT id, plate, brand, model, year FROM fleet_vehicles WHERE company_id = ? AND status NOT IN ('vendido','inativo') ORDER BY plate").all(cid), (v) => v.id),
    employees: has('hr_employees') ? db.prepare("SELECT id, name, user_id FROM hr_employees WHERE company_id = ? AND status = 'ativo' ORDER BY name").all(cid) : [],
    users: db.prepare('SELECT id, name FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(cid),
  };
}

export function logisticaRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Logística:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  // M07: restrito às suas unidades — carro das suas unidades, ou ele é o motorista
  r.use('/tarefas/:id', scopeGuard(auth, (c, id, req) => {
    const x = db.prepare('SELECT vehicle_id, driver_user_id FROM fleet_logistics WHERE id = ? AND company_id = ?').get(id, c);
    if (!x) return undefined;
    return x.driver_user_id && x.driver_user_id === req.user?.id ? true : (x.vehicle_id ?? []);
  }));
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => { viewer(actor(req)); return companySummary(cid(req), scopeOf(actor(req), cid(req)), req.user?.id); }));
  r.get('/agenda', auth, wrap((req) => listLog(cid(req), actor(req), { from: req.query.from, days: req.query.days, status: String(req.query.status || ''), driver: String(req.query.driver || '') })));
  r.get('/sugestoes', auth, wrap((req) => suggestions(cid(req), actor(req), { from: req.query.from, days: req.query.days })));
  r.post('/tarefas', auth, wrap((req) => createLogTask(cid(req), actor(req), b(req))));
  r.get('/tarefas/:id', auth, wrap((req) => getTask(cid(req), actor(req), req.params.id)));
  r.put('/tarefas/:id', auth, wrap((req) => updateLogTask(cid(req), actor(req), req.params.id, b(req))));
  r.post('/tarefas/:id/situacao', auth, wrap((req) => moveLogTask(cid(req), actor(req), req.params.id, b(req))));
  r.post('/tarefas/:id/tarefa', auth, wrap((req) => driverTask(cid(req), actor(req), req.params.id)));
  return r;
}
