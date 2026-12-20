// ---------------------------------------------------------------------------
// Frota › 🗓️ Calendário de disponibilidade futura (frente 141, só leitura, sem tabela nova).
// Para um período (1 a 62 dias, horário de Cuiabá), por CARRO e por CATEGORIA:
//  - por carro: barras de locação/uso (saídas da Frota, com a devolução prevista; atrasada vai até hoje), reservas
//    de carro (saída tipo "Reserva"), manutenções agendadas (fleet_services agendada) e OS em execução (até hoje);
//    dias com duas coisas ao mesmo tempo aparecem como conflito.
//  - por categoria (o texto "Categoria" do carro): por dia, quantos carros estão em uso, reservados, em manutenção,
//    e, quando a categoria casa com uma categoria da Tabela de preços (código, nome ou apelidos da Precificação),
//    os pedidos de reserva aprovados/confirmados ainda sem carro e os bloqueios do Rent. Livres negativos = falta carro.
// Escopo de unidade: funcionário restrito só vê os carros das suas unidades; pedidos e bloqueios só das unidades dele.
// Código e cliente dos pedidos só para quem tem reservas.ver (os demais veem só a contagem).
// Documentação: docs/FROTA.md › "Foto, calendário, exportação e ações em lote (141)".
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { isoDate } from '../core/validate.js';
import { can, requirePerm, PermissionError } from '../core/permissions.js';
import { scopeOf, assertUnitInScope } from '../core/escopo.js';
import { STATUS, USE_KINDS, SERVICE_KINDS, today } from './store.js';
import { fleetMatches, getRules } from '../precificacao.js';
import { audit } from '../core/tenancy.js'; // 146: remarcar manutenção agendada

const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const dayStart = (iso) => Date.parse(`${iso}T00:00:00-04:00`) / 1000; // Cuiabá (UTC−4)
const max = (a, b) => (a > b ? a : b);
const min = (a, b) => (a < b ? a : b);
const OPEN_OS = ['em_execucao'];
const hasPlanned = () => has('fleet_work_orders') && db.prepare('PRAGMA table_info(fleet_work_orders)').all().some((c) => c.name === 'planned_date'); // 148
/** 148: fim da barra da OS aprovada: a previsão de término, se for depois da entrada; senão, só o dia da entrada. */
const osEnd = (w, start) => (w.expected_return && w.expected_return > start ? w.expected_return : start);
const diffDays = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const OCCUPYING = "(r.status = 'confirmada' OR (r.status IN ('aprovada','aguardando_pagamento') AND (r.approval_expires_at IS NULL OR r.approval_expires_at >= ?)))";
export const CAL_KINDS = { uso: 'Locação / uso', reserva: 'Reserva de carro', manutencao: 'Manutenção', parado: 'Parado (situação atual)' };

/** Calendário da frota. q: { from, days, unit_id, category, q }. */
export function fleetCalendar(cid, actor, q = {}) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe veem o calendário da frota');
  requirePerm(actor, 'frota.ver');
  const t0 = today();
  const n = Math.min(62, Math.max(1, Number(q.days) || 14));
  const from = q.from ? isoDate(q.from) : t0;
  if (!from) throw fail('DATA_INVALIDA', 'Data inicial inválida');
  const last = addDays(from, n - 1);
  const dates = Array.from({ length: n }, (_, i) => addDays(from, i));
  const scope = scopeOf(actor, cid);
  const unitId = q.unit_id === '' || q.unit_id == null ? null : Number(q.unit_id);
  if (unitId != null) {
    if (!Number.isInteger(unitId) || !db.prepare('SELECT 1 FROM units WHERE id = ? AND company_id = ?').get(unitId, cid)) throw fail('UNIDADE_INVALIDA', 'Unidade não encontrada', 404);
    if (scope) assertUnitInScope(scope, unitId);
  }
  const cat = String(q.category || '').trim().toLowerCase();
  const term = String(q.q || '').trim().toUpperCase();
  const units = new Map(db.prepare('SELECT id, name FROM units WHERE company_id = ?').all(cid).map((u) => [u.id, u.name]));
  const cars = db.prepare("SELECT id, plate, brand, model, version, year, category, unit_id, unit, status FROM fleet_vehicles WHERE company_id = ? AND status NOT IN ('vendido', 'inativo') ORDER BY plate").all(cid)
    .filter((v) => (!scope || scope.includes(v.unit_id)) && (unitId == null || v.unit_id === unitId)
      && (!cat || String(v.category || '').trim().toLowerCase() === cat)
      && (!term || v.plate.includes(term.replace(/[^A-Z0-9]/g, '')) || `${v.brand || ''} ${v.model || ''}`.toUpperCase().includes(term)));
  const ids = JSON.stringify(cars.map((v) => v.id));
  const byCar = new Map(cars.map((v) => [v.id, []]));
  const push = (vid, ev) => { if (ev.end < from || ev.start > last) return; byCar.get(vid)?.push({ ...ev, start: max(ev.start, from), end: min(ev.end, last), starts_before: ev.start < from, ends_after: ev.end > last }); };

  // saídas e reservas de carro
  for (const u of db.prepare(`SELECT id, vehicle_id, kind, customer_name, start_date, end_date, returned_at, contract_ref, reservation_id FROM fleet_uses
      WHERE vehicle_id IN (SELECT value FROM json_each(?)) AND start_date <= ? AND (returned_at IS NULL OR returned_at >= ?) ORDER BY start_date, id`).all(ids, last, from)) {
    const isResv = u.kind === 'reserva';
    let end; let late = false; let open = false;
    if (u.returned_at) end = u.returned_at;
    else if (isResv) end = u.end_date || u.start_date;
    else if (!u.end_date) { end = last; open = true; }
    else if (u.end_date < t0 && u.start_date <= t0) { end = t0; late = true; }
    else end = u.end_date;
    if (end < u.start_date) end = u.start_date;
    push(u.vehicle_id, {
      kind: isResv ? 'reserva' : 'uso', start: u.start_date, end, late, open_end: open,
      label: `${USE_KINDS[u.kind] || u.kind}: ${u.customer_name || 'sem nome'}`, sub: u.kind,
      detail: { use_id: u.id, customer_name: u.customer_name, start_date: u.start_date, end_date: u.end_date, returned_at: u.returned_at, contract_ref: u.contract_ref, reservation_id: u.reservation_id },
    });
  }
  // manutenções agendadas (atrasadas aparecem hoje)
  for (const s of db.prepare(`SELECT id, vehicle_id, kind, date, description, supplier_name FROM fleet_services WHERE vehicle_id IN (SELECT value FROM json_each(?)) AND status = 'agendada' AND date <= ? ORDER BY date, id`).all(ids, last)) {
    const late = s.date < t0;
    const d = late ? t0 : s.date;
    push(s.vehicle_id, { kind: 'manutencao', start: d, end: d, late, label: `Manutenção agendada: ${SERVICE_KINDS[s.kind] || s.kind}${late ? ` (era ${s.date.split('-').reverse().join('/')})` : ''}`, movable: true, detail: { service_id: s.id, date: s.date, kind: s.kind, description: s.description, supplier_name: s.supplier_name } });
  }
  // OS em execução: carro na oficina desde o início até a PREVISÃO DE TÉRMINO da OS (146; campo "Previsão de retorno",
  // fleet_work_orders.expected_return). Sem previsão, ocupa até hoje (comportamento da 141) e mostra "sem previsão";
  // previsão vencida (carro ainda na oficina) também vai até hoje, marcada como atrasada.
  if (has('fleet_work_orders')) {
    for (const w of db.prepare(`SELECT id, vehicle_id, number, status, opened_date, started_date, expected_return, supplier_name FROM fleet_work_orders WHERE vehicle_id IN (SELECT value FROM json_each(?)) AND status IN (${OPEN_OS.map(() => '?').join(',')}) ORDER BY id`).all(ids, ...OPEN_OS)) {
      const start = w.started_date || w.opened_date;
      const prev = w.expected_return || null;
      const late = !!prev && prev < t0;
      let end = prev && !late ? prev : t0;
      if (end < start) end = start;
      const code = String(w.number ?? w.id).padStart(5, '0');
      const quando = !prev ? ' · sem previsão' : late ? ` · previsão era ${brDate(prev)}` : ` · previsão ${brDate(prev)}`;
      push(w.vehicle_id, { kind: 'manutencao', start, end, late, no_forecast: !prev, label: `OS ${code} em execução${quando}${w.supplier_name ? ` · ${w.supplier_name}` : ''}`,
        detail: { work_order_id: w.id, code: `OS-${code}`, os_status: w.status, expected_return: prev, started_date: w.started_date, supplier_name: w.supplier_name } });
    }
    // 148: OS APROVADA e ainda não iniciada, com ENTRADA PREVISTA na oficina (fleet_work_orders.planned_date): ocupa da
    // entrada prevista até a previsão de término (sem previsão, só o dia da entrada). Entrada prevista vencida aparece
    // hoje, atrasada. Pode ser remarcada (arrastar ou "Remarcar…", quem tem manutenção.editar) — rescheduleOrder abaixo.
    if (hasPlanned()) {
      for (const w of db.prepare(`SELECT id, vehicle_id, number, planned_date, expected_return, supplier_name FROM fleet_work_orders WHERE vehicle_id IN (SELECT value FROM json_each(?)) AND status = 'aprovada' AND planned_date IS NOT NULL AND planned_date <= ? ORDER BY planned_date, id`).all(ids, last)) {
        const late = w.planned_date < t0;
        const start = late ? t0 : w.planned_date;
        const end = osEnd(w, start);
        const code = String(w.number ?? w.id).padStart(5, '0');
        push(w.vehicle_id, { kind: 'manutencao', start, end, late, movable: true, label: `OS ${code} aprovada · entrada prevista ${brDate(w.planned_date)}${late ? ' (atrasada)' : ''}${w.supplier_name ? ` · ${w.supplier_name}` : ''}`,
          detail: { work_order_id: w.id, code: `OS-${code}`, os_status: 'aprovada', date: w.planned_date, planned_date: w.planned_date, expected_return: w.expected_return || null, supplier_name: w.supplier_name } });
      }
    }
  }
  // carro parado hoje (manutenção/sinistro) sem nada lançado que explique
  for (const v of cars) {
    const evs = byCar.get(v.id);
    if (['manutencao', 'sinistrado'].includes(v.status) && t0 >= from && t0 <= last && !evs.some((e) => e.start <= t0 && e.end >= t0 && e.kind === 'manutencao')) {
      evs.push({ kind: 'parado', start: t0, end: t0, label: `${STATUS[v.status]} (situação atual)`, starts_before: false, ends_after: false });
    }
    evs.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  }
  const busyOn = (evs, d) => evs.filter((e) => e.start <= d && e.end >= d);

  const vehicles = cars.map((v) => {
    const evs = byCar.get(v.id);
    const conflicts = dates.filter((d) => { const k = busyOn(evs, d).map((e) => e.kind); return k.length > 1 && !(k.length === 2 && k.includes('parado')); });
    return { id: v.id, plate: v.plate, car: [v.brand, v.model, v.version].filter(Boolean).join(' '), year: v.year, category: v.category || null, unit_id: v.unit_id, unit_name: units.get(v.unit_id) || v.unit || null,
      status: v.status, status_label: STATUS[v.status], events: evs, conflicts };
  });

  // ---- por categoria
  const state = (evs, d) => { const k = new Set(busyOn(evs, d).map((e) => e.kind)); return k.has('manutencao') || k.has('parado') ? 'manutencao' : k.has('uso') ? 'uso' : k.has('reserva') ? 'reserva' : 'livre'; };
  const groups = new Map();
  for (const v of vehicles) {
    const key = String(v.category || '').trim() || 'Sem categoria';
    const g = groups.get(key) || { name: key, vehicles: [], cells: dates.map((d) => ({ date: d, total: 0, uso: 0, reserva: 0, manutencao: 0, livre: 0, pedidos: 0, bloqueados: 0 })) };
    g.vehicles.push(v.id);
    dates.forEach((d, i) => { const c = g.cells[i]; c.total += 1; c[state(v.events, d)] += 1; });
    groups.set(key, g);
  }
  const canResv = can(actor, 'reservas.ver');
  const rent = { linked: false };
  if (has('reservation_requests') && has('vehicle_categories') && groups.size) {
    const cats = db.prepare('SELECT id, code, name FROM vehicle_categories WHERE company_id = ? AND active = 1').all(cid);
    const rules = (id) => { try { return getRules(cid, id); } catch { return null; } };
    const link = new Map(); // nome do grupo → categoria da tabela
    for (const key of groups.keys()) { const c = cats.find((x) => fleetMatches(x, rules(x.id), key)); if (c) link.set(key, c); }
    if (link.size) {
      rent.linked = true;
      const a = dayStart(from); const b = dayStart(addDays(last, 1));
      const unitSql = unitId != null ? 'AND COALESCE(r.unit_id, r.pickup_unit_id) = ?' : scope ? `AND COALESCE(r.unit_id, r.pickup_unit_id) IN (${scope.map(() => '?').join(',') || 'NULL'})` : '';
      const unitArgs = unitId != null ? [unitId] : scope ? scope : [];
      const hasUnitCols = (() => { try { db.prepare('SELECT unit_id, pickup_unit_id FROM reservation_requests LIMIT 0').all(); return true; } catch { return false; } })();
      const resv = db.prepare(`SELECT r.id, r.code, r.category_id, r.start_at, r.end_at, r.status, r.customer_name FROM reservation_requests r
          WHERE r.company_id = ? AND r.start_at < ? AND r.end_at > ? AND ${OCCUPYING} ${hasUnitCols ? unitSql : ''}
          AND NOT EXISTS (SELECT 1 FROM fleet_uses fu WHERE fu.reservation_id = r.id AND fu.kind <> 'reserva')
          ORDER BY r.start_at`).all(cid, b, a, Math.floor(Date.now() / 1000), ...(hasUnitCols ? unitArgs : []));
      const blocks = has('rent_blocks') ? db.prepare(`SELECT category_id, unit_id, start_at, end_at, qty, reason FROM rent_blocks WHERE company_id = ? AND status = 'ativo' AND start_at < ? AND end_at > ?
          ${unitId != null ? 'AND unit_id = ?' : scope ? `AND unit_id IN (${scope.map(() => '?').join(',') || 'NULL'})` : ''}`).all(cid, b, a, ...unitArgs) : [];
      for (const [key, c] of link) {
        const g = groups.get(key);
        g.table_category = { id: c.id, name: c.name };
        g.cells.forEach((cell) => {
          const da = dayStart(cell.date); const db_ = da + 86400;
          const over = (x) => x.category_id === c.id && x.start_at < db_ && x.end_at > da;
          const rs = resv.filter(over);
          cell.pedidos = rs.length;
          cell.bloqueados = blocks.filter(over).reduce((s, x) => s + x.qty, 0);
          if (canResv && rs.length) cell.pedidos_lista = rs.map((x) => ({ id: x.id, code: x.code, customer_name: x.customer_name, status: x.status }));
        });
      }
    }
  }
  const categories = [...groups.values()].sort((x, y) => x.name.localeCompare(y.name, 'pt-BR')).map((g) => ({
    ...g, cells: g.cells.map((c) => ({ ...c, livre: c.livre - c.pedidos - c.bloqueados })),
  }));
  const shortages = categories.flatMap((g) => g.cells.filter((c) => c.livre < 0).map((c) => ({ category: g.name, date: c.date, falta: -c.livre })));
  return {
    from, last, days: n, today: t0, dates, vehicles, categories, shortages, kinds: CAL_KINDS,
    filters: { unit_id: unitId, category: q.category || '', q: q.q || '' },
    units: [...units].filter(([id]) => !scope || scope.includes(id)).map(([id, name]) => ({ id, name })).sort((x, y) => x.name.localeCompare(y.name, 'pt-BR')),
    category_options: [...new Set(db.prepare("SELECT DISTINCT TRIM(category) FROM fleet_vehicles WHERE company_id = ? AND status NOT IN ('vendido','inativo') AND category IS NOT NULL AND TRIM(category) <> ''").pluck().all(cid))].sort((x, y) => x.localeCompare(y, 'pt-BR')),
    can_resv: canResv, rent_linked: rent.linked,
    can_move: can(actor, 'frota.editar'), // 146: remarcar manutenção agendada (arrastar ou "Remarcar…")
    can_os_edit: can(actor, 'manutencao.editar'), // 146: previsão de término da OS
    can_os_move: can(actor, 'manutencao.editar'), // 148: remarcar a entrada prevista da OS aprovada
    note: 'Locações sem devolução prevista ocupam até o fim do período; atrasadas, até hoje. OS em execução ocupam até a previsão de término (sem previsão ou com a previsão vencida, até hoje). Pedidos de reserva contam na categoria enquanto o carro não sai.',
  };
}

// ---------------------------------------------------------------------------
// 146: remarcar uma MANUTENÇÃO AGENDADA pelo calendário (arrastar a barra ou botão "Remarcar…").
// Só manutenção agendada (fleet_services status 'agendada'); locações e reservas com cliente não se movem por aqui.
// Permissão: a mesma de editar manutenção na ficha (frota.editar, só pessoas); escopo de unidade pela rota (/servicos/:id).
// Confere no servidor: a data de origem ainda é a mesma (ninguém mexeu antes), a nova data não é passada e, no carro,
// o que já ocupa o novo dia (locação, reserva, OS em execução até a previsão, outra manutenção). Com conflito, só
// remarca se a pessoa confirmar de novo (forcar: true) — fica na auditoria com a lista do conflito.
// ---------------------------------------------------------------------------
export const MAX_REMARCAR_DIAS = 730;
export function rescheduleService(cid, actor, serviceId, b = {}) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe remarcam manutenção. O Lion não mexe na agenda da frota.');
  requirePerm(actor, 'frota.editar', 'Sem permissão: editar as manutenções da frota');
  const s = db.prepare('SELECT s.*, v.plate, v.unit_id FROM fleet_services s JOIN fleet_vehicles v ON v.id = s.vehicle_id WHERE s.id = ? AND s.company_id = ?').get(Number(serviceId), cid);
  if (!s) throw fail('NAO_ENCONTRADO', 'Manutenção não encontrada', 404);
  const scope = scopeOf(actor, cid);
  if (scope && !scope.includes(s.unit_id)) throw fail('NAO_ENCONTRADO', 'Manutenção não encontrada', 404);
  if (s.status !== 'agendada') throw fail('SITUACAO_INVALIDA', 'Só manutenção agendada pode ser remarcada', 409);
  const para = isoDate(b.date);
  if (!para) throw fail('DATA_INVALIDA', 'Informe a nova data');
  const t0 = today();
  if (para < t0) throw fail('DATA_PASSADA', 'A nova data não pode ser no passado');
  if (para > addDays(t0, MAX_REMARCAR_DIAS)) throw fail('DATA_INVALIDA', 'Nova data longe demais (até 2 anos)');
  if (b.from != null && b.from !== '' && isoDate(b.from) !== s.date) throw fail('MUDOU', `Esta manutenção já foi remarcada para ${brDate(s.date)} por outra pessoa. Atualize o calendário.`, 409);
  if (para === s.date) return { ok: true, unchanged: true, service_id: s.id, date: s.date };
  // conflito: o que ocupa o carro no novo dia (mesma regra do calendário), sem contar esta manutenção nem "parado agora"
  const cal = fleetCalendar(cid, actor, { from: para, days: 1, q: s.plate });
  const v = cal.vehicles.find((x) => x.id === s.vehicle_id);
  const conflitos = (v?.events || []).filter((e) => e.kind !== 'parado' && e.detail?.service_id !== s.id).map((e) => e.label);
  const forcar = b.forcar === true || b.forcar === 1 || b.forcar === '1' || b.forcar === 'true';
  if (conflitos.length && !forcar) {
    throw Object.assign(fail('CONFLITO', `Conflito em ${brDate(para)} no ${s.plate}: ${conflitos.join(' · ')}`, 409), { conflitos });
  }
  db.prepare('UPDATE fleet_services SET date = ?, updated_at = ? WHERE id = ?').run(para, Math.floor(Date.now() / 1000), s.id);
  audit(cid, actor, 'frota.manutencao_remarcada', 'fleet_vehicle', s.vehicle_id, { service: s.id, plate: s.plate, de: s.date, para, ...(conflitos.length ? { forcado: true, conflitos } : {}) });
  return { ok: true, service_id: s.id, vehicle_id: s.vehicle_id, de: s.date, date: para, conflitos };
}

// ---------------------------------------------------------------------------
// 148: remarcar a ENTRADA PREVISTA de uma OS APROVADA e ainda não iniciada (mesmo padrão da 146).
// PUT /api/manutencao/os/:id/remarcar { date, from, forcar? } — permissão manutencao.editar (só pessoas; o Lion não),
// escopo de unidade pela guarda de /os/:id e de novo aqui, outra empresa = 404. Confere: situação "aprovada" (409),
// data não passada, não antes da abertura, até 2 anos, e from igual à entrada prevista atual (409 MUDOU se outra
// pessoa remarcou antes). A previsão de término anda junto (mesma duração). Conflito no novo período (locação,
// reserva, outra manutenção/OS) → 409 CONFLITO com a lista; com forcar: true remarca e registra na auditoria.
// ---------------------------------------------------------------------------
export function rescheduleOrder(cid, actor, orderId, b = {}) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe remarcam OS. O Lion não mexe na agenda da frota.');
  requirePerm(actor, 'manutencao.editar', 'Sem permissão: abrir e editar ordens de serviço de manutenção');
  const w = db.prepare('SELECT w.*, v.plate AS vplate, v.unit_id FROM fleet_work_orders w JOIN fleet_vehicles v ON v.id = w.vehicle_id WHERE w.id = ? AND w.company_id = ?').get(Number(orderId), cid);
  if (!w) throw fail('NAO_ENCONTRADO', 'Ordem de serviço não encontrada', 404);
  const scope = scopeOf(actor, cid);
  if (scope && !scope.includes(w.unit_id)) throw fail('NAO_ENCONTRADO', 'Ordem de serviço não encontrada', 404);
  const code = `OS-${String(w.number ?? w.id).padStart(5, '0')}`;
  if (w.status !== 'aprovada') throw fail('SITUACAO_INVALIDA', w.status === 'em_execucao' ? `A ${code} já está em execução: a entrada na oficina já aconteceu` : 'Só OS aprovada e ainda não iniciada pode ser remarcada', 409);
  const para = isoDate(b.date);
  if (!para) throw fail('DATA_INVALIDA', 'Informe a nova data de entrada na oficina');
  const t0 = today();
  if (para < t0) throw fail('DATA_PASSADA', 'A nova data não pode ser no passado');
  if (para > addDays(t0, MAX_REMARCAR_DIAS)) throw fail('DATA_INVALIDA', 'Nova data longe demais (até 2 anos)');
  if (para < w.opened_date) throw fail('DATA_INVALIDA', 'A nova data é antes da abertura da OS');
  const de = w.planned_date || null;
  if (b.from !== undefined && (isoDate(b.from) || null) !== de) throw fail('MUDOU', de ? `Esta OS já foi remarcada para ${brDate(de)} por outra pessoa. Atualize o calendário.` : 'Esta OS mudou depois que você abriu. Atualize o calendário.', 409);
  if (para === de) return { ok: true, unchanged: true, work_order_id: w.id, date: de };
  // previsão de término anda junto, mantendo a duração (sem previsão ou previsão antes da entrada: fica como está)
  const prevNova = !w.expected_return ? null : de && w.expected_return >= de ? addDays(w.expected_return, diffDays(de, para)) : w.expected_return;
  if (prevNova && prevNova < para) throw fail('DATA_INVALIDA', `A previsão de retorno (${brDate(prevNova)}) ficaria antes da nova entrada: ajuste a previsão na OS primeiro`);
  const fim = prevNova && prevNova > para ? prevNova : para;
  const cal = fleetCalendar(cid, actor, { from: para, days: Math.min(62, diffDays(para, fim) + 1), q: w.vplate });
  const v = cal.vehicles.find((x) => x.id === w.vehicle_id);
  const conflitos = [...new Set((v?.events || []).filter((e) => e.kind !== 'parado' && e.detail?.work_order_id !== w.id).map((e) => e.label))];
  const forcar = b.forcar === true || b.forcar === 1 || b.forcar === '1' || b.forcar === 'true';
  if (conflitos.length && !forcar) {
    throw Object.assign(fail('CONFLITO', `Conflito de ${brDate(para)}${fim !== para ? ` a ${brDate(fim)}` : ''} no ${w.vplate}: ${conflitos.join(' · ')}`, 409), { conflitos });
  }
  const t = Math.floor(Date.now() / 1000);
  db.prepare('UPDATE fleet_work_orders SET planned_date = ?, expected_return = ?, updated_at = ? WHERE id = ?').run(para, prevNova, t, w.id);
  db.prepare('INSERT INTO fleet_work_order_events (work_order_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(w.id, actor.user.id,
    `📅 Entrada prevista na oficina remarcada${de ? ` de ${brDate(de)}` : ''} para ${brDate(para)} (calendário da Frota)${(w.expected_return || null) !== prevNova ? ` · previsão de retorno ${prevNova ? brDate(prevNova) : 'sem previsão'}` : ''}${conflitos.length ? ' · remarcada com conflito' : ''}`, t);
  audit(cid, actor, 'manutencao.os_remarcada', 'fleet_work_order', w.id, { os: code, plate: w.vplate, vehicle_id: w.vehicle_id, de, para,
    ...((w.expected_return || null) !== prevNova ? { previsao: { de: w.expected_return || null, para: prevNova } } : {}), ...(conflitos.length ? { forcado: true, conflitos } : {}) });
  return { ok: true, work_order_id: w.id, vehicle_id: w.vehicle_id, de, date: para, expected_return: prevNova, conflitos };
}
