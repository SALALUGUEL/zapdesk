// ---------------------------------------------------------------------------
// Frente 174 — Reservas como no LOCAVIA (manual 07, Locação > Reservas): o que ainda faltava na SAL.
//
//  1. TIPO DA RESERVA e ESCOLHA DO VEÍCULO: o pedido continua sendo cotado e aprovado pela categoria/modelo da
//     Tabela de preços (src/lion/reservations.js). Aqui a equipe diz se a reserva é "por grupo" (qualquer carro da
//     categoria), "por modelo" (o modelo cotado) ou "por veículo" (uma placa) e, quando quiser, já separa o carro:
//     pesquisa os carros da Frota da categoria (filtros por modelo e placa), com os conflitos do período (outra
//     reserva com o mesmo carro, saída aberta, manutenção agendada). Fica FORA da proposta travada (não muda versão,
//     hash nem aprovação), como o local de entrega (074). Só funcionário com reservas.criar; o Lion não.
//  2. MAPA DE RESERVAS: todas as reservas do período em linhas por carro (o separado aqui ou o da saída na Frota) e,
//     sem carro, por categoria; filtros empresa (CNPJ da unidade), grupo (categoria), modelo e veículo.
//  3. KANBAN DE RESERVAS: filtro "Entregas" (confirmadas a entregar, aguardando confirmação, entregas pendentes,
//     concluídas e canceladas) e "Devoluções" (previstas, aguardando fechamento e concluídas). As colunas saem do
//     que já está gravado: situação do pedido, saída/devolução na Frota (fleet_uses.reservation_id) e fechamento do
//     Rent (rent_closings). Nada é mudado por arrastar: o quadro só mostra (as ações continuam nas telas de sempre).
//  4. EXPORTAÇÃO da lista filtrada em CSV (abre no Excel) e PDF (src/ged/pdf.js, com a marca SAL).
// Escopo de unidade (src/core/escopo.js): restrito vê os pedidos das suas unidades e os sem unidade.
// Documentação: docs/LOCACOES.md › "Mapa, kanban, veículo da reserva e exportação (174)".
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { requirePerm, can, PermissionError } from './core/permissions.js';
import { isoDate } from './core/validate.js';
import { scopeOf, keepReservationsInScope, reservationVisible, visibleVehicleIds, reservationScopeSql } from './core/escopo.js';
import { comTeto, levarTeto, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): o mapa e a lista dizem quando o período tem mais reservas que o teto
import { fleetMatches, getRules } from './precificacao.js';
import { buildPdf } from './ged/pdf.js';
import { marcaPdf } from './core/marca.js';
import './lion/reservations.js'; // 003/013/074 antes da 174
import './frota/checkout.js'; // 070: fleet_uses.reservation_id
import './rent/config.js'; // 102: reservation_requests.unit_id

export const KINDS = { grupo: 'Por grupo (qualquer carro da categoria)', modelo: 'Por modelo (o modelo cotado)', veiculo: 'Por veículo (placa definida)' };

migration('174_a_reservas_veiculo', (d) => {
  const cols = [['reservation_kind', 'TEXT'], ['vehicle_id', 'INTEGER'], ['vehicle_set_by', 'INTEGER'], ['vehicle_set_at', 'INTEGER']];
  for (const [c, t] of cols) if (!hasColumn('reservation_requests', c)) d.exec(`ALTER TABLE reservation_requests ADD COLUMN ${c} ${t}`);
  d.exec('CREATE INDEX IF NOT EXISTS idx_resv_vehicle_174 ON reservation_requests(company_id, vehicle_id, start_at, end_at)');
});

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const dayStart = (iso) => Date.parse(`${iso}T00:00:00-04:00`) / 1000; // Cuiabá (UTC−4)
const isoCuiaba = (ts) => new Date((ts - 4 * 3600) * 1000).toISOString().slice(0, 10);
const todayIso = () => isoCuiaba(now());
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const brDT = (ts) => { if (!ts) return ''; const s = new Date((ts - 4 * 3600) * 1000).toISOString(); return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}`; };
const brDia = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : ''); // 199: AAAA-MM-DD → dd/mm/aaaa nos avisos de conflito
const brl = (c) => `R$ ${((Number(c) || 0) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
const posInt = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

const STATUS_LABEL = {
  solicitada: 'Aguardando análise', em_analise: 'Em análise', docs_pendentes: 'Documentos pendentes', correcao: 'Correção solicitada',
  aprovada: 'Aprovada', aguardando_pagamento: 'Aguardando pagamento', confirmada: 'Confirmada', rejeitada: 'Rejeitada', cancelada: 'Cancelada', expirada: 'Expirada',
};
const ANALISE = ['solicitada', 'em_analise', 'docs_pendentes', 'correcao'];
const CANCELADAS = ['cancelada', 'rejeitada', 'expirada'];
/** Pedido que ocupa vaga (a mesma regra de src/lion/reservations.js): confirmado, ou aprovado dentro da validade. */
const OCCUPYING = "(r.status = 'confirmada' OR (r.status IN ('aprovada','aguardando_pagamento') AND (r.approval_expires_at IS NULL OR r.approval_expires_at >= @t)))";

export const KANBAN = {
  entregas: {
    aguardando: 'Aguardando confirmação (aprovada / aguardando pagamento)',
    confirmadas: 'Confirmadas (a entregar)',
    pendentes: 'Entregas pendentes (hoje ou atrasadas)',
    concluidas: 'Entregas concluídas',
    canceladas: 'Canceladas',
  },
  devolucoes: {
    previstas: 'Devoluções previstas (carro com o cliente)',
    aguardando_fechamento: 'Aguardando fechamento',
    concluidas: 'Devoluções concluídas (fechadas)',
  },
};

function viewer(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe veem o mapa e o quadro de reservas.');
  requirePerm(actor, 'reservas.ver');
  return actor.user;
}

// ------------------------------------------------------------------ consulta comum
/**
 * Pedidos com as colunas calculadas (carro, unidade, empresa, saída/devolução, fechamento). f: {
 *   from, to (AAAA-MM-DD; período que toca a reserva), entity_id, category_id, model_id, vehicle_id, unit_id, status, q, campo }
 * campo: 'periodo' (padrão: reservas que tocam o período), 'retirada' (retirada no período) ou 'devolucao'.
 */
/** 221: `teto` = máximo de reservas devolvidas (0 = todas, para a exportação); a resposta leva { total, limite, cortada }. */
export function queryReservations(cid, actor, f = {}, { teto = 3000 } = {}) {
  viewer(actor);
  const from = isoDate(f.from) || todayIso();
  const to = isoDate(f.to) || addDays(from, 30);
  if (to < from) throw fail('PERIODO', 'A data final não pode ser antes da inicial');
  if ((Date.parse(to) - Date.parse(from)) / 86400000 > 400) throw fail('PERIODO', 'Período de no máximo 400 dias');
  const a = dayStart(from); const b = dayStart(addDays(to, 1));
  const usos = has('fleet_uses') && hasColumn('fleet_uses', 'reservation_id');
  const fech = has('rent_closings');
  const p = { cid, a, b, t: now() };
  const useVeh = usos ? "(SELECT fu.vehicle_id FROM fleet_uses fu WHERE fu.company_id = r.company_id AND fu.reservation_id = r.id AND fu.kind IN ('locacao','substituto') ORDER BY fu.id DESC LIMIT 1)" : 'NULL';
  const saiu = usos ? "EXISTS (SELECT 1 FROM fleet_uses fu WHERE fu.company_id = r.company_id AND fu.reservation_id = r.id AND fu.kind IN ('locacao','substituto'))" : '0';
  const aberto = usos ? "EXISTS (SELECT 1 FROM fleet_uses fu WHERE fu.company_id = r.company_id AND fu.reservation_id = r.id AND fu.kind IN ('locacao','substituto') AND fu.returned_at IS NULL)" : '0';
  const devolvido = usos ? "(SELECT MAX(fu.returned_at) FROM fleet_uses fu WHERE fu.company_id = r.company_id AND fu.reservation_id = r.id AND fu.kind IN ('locacao','substituto'))" : 'NULL';
  const fechado = fech ? "EXISTS (SELECT 1 FROM rent_closings c WHERE c.company_id = r.company_id AND c.reservation_id = r.id AND c.status = 'fechado')" : '0';
  const where = ['r.company_id = @cid'];
  const campo = ['retirada', 'devolucao'].includes(f.campo) ? f.campo : 'periodo';
  if (campo === 'retirada') where.push('r.start_at >= @a AND r.start_at < @b');
  else if (campo === 'devolucao') where.push('r.end_at >= @a AND r.end_at < @b');
  else where.push('r.start_at < @b AND r.end_at > @a');
  if (posInt(f.category_id)) { where.push('r.category_id = @cat'); p.cat = posInt(f.category_id); }
  if (posInt(f.model_id)) { where.push('r.model_id = @model'); p.model = posInt(f.model_id); }
  if (f.status && Object.hasOwn(STATUS_LABEL, String(f.status))) { where.push('r.status = @st'); p.st = String(f.status); }
  const q = String(f.q || '').trim().slice(0, 80);
  if (q) { where.push('(r.code LIKE @q OR r.customer_name LIKE @q OR r.customer_phone LIKE @q)'); p.q = `%${q}%`; }
  // 221 (P-219a): unidade da pessoa, carro, empresa e unidade escolhidos vão NA CONSULTA (antes eram tirados depois do
  // corte de 3.000: num período cheio a pessoa restrita ou o filtro por carro recebiam menos do que existe, sem aviso).
  const scope = scopeOf(actor, cid);
  const vid = posInt(f.vehicle_id); const ent = posInt(f.entity_id); const unit = posInt(f.unit_id);
  if (scope) where.push(`1${reservationScopeSql(scope, 'r')}`);
  const fora = [];
  if (vid) { fora.push('(x.use_vehicle_id = @vid OR x.chosen_vehicle_id = @vid)'); p.vid = vid; }
  if (ent) { fora.push('COALESCE(u.entity_id, vu.entity_id) = @ent'); p.ent = ent; }
  if (unit) { fora.push('x.unit_id = @unit'); p.unit = unit; }
  const rows = comTeto(`SELECT x.*, v.plate, v.brand AS v_brand, v.model AS v_model, v.category AS v_category, v.unit_id AS v_unit,
        c.name AS category_name, m.brand AS m_brand, m.model AS m_model,
        u.name AS unit_name, COALESCE(u.entity_id, vu.entity_id) AS entity_id, e.razao AS entity_razao, e.fantasia AS entity_fantasia, e.cnpj AS entity_cnpj
      FROM (SELECT r.id, r.code, r.status, r.origin, r.customer_name, r.customer_phone, r.start_at, r.end_at, r.category_id, r.model_id, r.total_cents,
          r.approval_expires_at, r.reservation_kind, r.vehicle_id AS chosen_vehicle_id, COALESCE(r.unit_id, r.pickup_unit_id) AS unit_id,
          ${useVeh} AS use_vehicle_id, ${saiu} AS saiu, ${aberto} AS aberto, ${devolvido} AS devolvido_em, ${fechado} AS fechado,
          CASE WHEN ${OCCUPYING} THEN 1 ELSE 0 END AS ocupa
        FROM reservation_requests r WHERE ${where.join(' AND ')}) x
      LEFT JOIN fleet_vehicles v ON v.id = COALESCE(x.use_vehicle_id, x.chosen_vehicle_id) AND v.company_id = @cid
      LEFT JOIN vehicle_categories c ON c.id = x.category_id
      LEFT JOIN vehicle_models m ON m.id = x.model_id
      LEFT JOIN units u ON u.id = x.unit_id AND u.company_id = @cid
      LEFT JOIN units vu ON vu.id = v.unit_id AND vu.company_id = @cid
      LEFT JOIN legal_entities e ON e.id = COALESCE(u.entity_id, vu.entity_id) AND e.company_id = @cid
      ${fora.length ? `WHERE ${fora.join(' AND ')}` : ''}
      ORDER BY x.start_at, x.id`, [p], teto);
  const vis = visibleVehicleIds(cid, scope);
  const list = rows.filter((x) => (!vid || x.use_vehicle_id === vid || x.chosen_vehicle_id === vid)
    && (!ent || x.entity_id === ent) && (!unit || x.unit_id === unit))
    .map(decorate);
  // restrito: pedidos das suas unidades (e os sem unidade); a placa de carro de outra unidade não aparece
  const visiveis = keepReservationsInScope(cid, scope, list, (x) => x.id);
  return { from, to, campo, list: visiveis.map((x) => (vis && x.vehicle_id && !vis.has(x.vehicle_id) ? { ...x, plate: null, vehicle_id: null, vehicle_label: null } : x)), ...tetoDe(levarTeto(rows, visiveis)) };
}

function stageOf(x, t = now()) {
  const late = (ts) => ts && ts < t;
  const hojeFim = dayStart(addDays(isoCuiaba(t), 1));
  let entrega = null;
  if (CANCELADAS.includes(x.status)) entrega = 'canceladas';
  else if (x.saiu) entrega = 'concluidas';
  else if (x.ocupa && x.start_at < hojeFim) entrega = 'pendentes';
  else if (x.ocupa && x.status === 'confirmada') entrega = 'confirmadas';
  else if (x.ocupa) entrega = 'aguardando';
  let devolucao = null;
  if (x.saiu && x.aberto) devolucao = 'previstas';
  else if (x.saiu && !x.fechado && !CANCELADAS.includes(x.status)) devolucao = 'aguardando_fechamento';
  else if (x.saiu && x.fechado) devolucao = 'concluidas';
  return { entrega, devolucao, atrasada_entrega: entrega === 'pendentes' && late(x.start_at), atrasada_devolucao: devolucao === 'previstas' && late(x.end_at) };
}

function decorate(x) {
  const vehicleId = x.use_vehicle_id || x.chosen_vehicle_id || null;
  const s = stageOf(x);
  return {
    id: x.id, code: x.code, status: x.status, status_label: STATUS_LABEL[x.status] || x.status, em_analise: ANALISE.includes(x.status),
    origin: x.origin, customer_name: x.customer_name, customer_phone: x.customer_phone, start_at: x.start_at, end_at: x.end_at,
    total_cents: x.total_cents, category_id: x.category_id, category_name: x.category_name || null, model_id: x.model_id,
    model_label: x.m_model ? `${x.m_brand || ''} ${x.m_model}`.trim() : null,
    kind: x.reservation_kind && Object.hasOwn(KINDS, x.reservation_kind) ? x.reservation_kind : (x.chosen_vehicle_id ? 'veiculo' : 'grupo'),
    vehicle_id: vehicleId, vehicle_source: x.use_vehicle_id ? 'saida' : x.chosen_vehicle_id ? 'separado' : null, plate: x.plate || null,
    vehicle_label: x.plate ? `${x.plate}${x.v_model ? ` · ${`${x.v_brand || ''} ${x.v_model}`.trim()}` : ''}` : null,
    unit_id: x.unit_id || null, unit_name: x.unit_name || null, entity_id: x.entity_id || null,
    entity_label: x.entity_id ? `${x.entity_fantasia || x.entity_razao || ''}${x.entity_cnpj ? ` (${x.entity_cnpj})` : ''}` : null,
    saiu: !!x.saiu, com_cliente: !!x.aberto, devolvido_em: x.devolvido_em || null, fechado: !!x.fechado, ocupa: !!x.ocupa,
    stage_entrega: s.entrega, stage_devolucao: s.devolucao, atrasada_entrega: s.atrasada_entrega, atrasada_devolucao: s.atrasada_devolucao,
  };
}

// ------------------------------------------------------------------ mapa
/** Mapa de reservas: linhas por carro (separado ou da saída) e, sem carro, por categoria. Dias de 1 a 62. */
export function reservationMap(cid, actor, f = {}) {
  const days = Math.min(62, Math.max(1, Number(f.days) || 14));
  const from = isoDate(f.from) || todayIso();
  const to = addDays(from, days - 1);
  const r = queryReservations(cid, actor, { ...f, from, to, campo: 'periodo' });
  const items = r.list.filter((x) => (f.incluir_analise === '1' || f.incluir_analise === true) || !x.em_analise);
  const a = dayStart(from); const b = dayStart(addDays(to, 1));
  const dates = Array.from({ length: days }, (_, i) => addDays(from, i));
  const lanes = new Map();
  for (const x of items) {
    const key = x.vehicle_id ? `v:${x.vehicle_id}` : `c:${x.category_id || 0}`;
    if (!lanes.has(key)) lanes.set(key, { key, kind: x.vehicle_id ? 'veiculo' : 'categoria', label: x.vehicle_id ? x.vehicle_label : `${x.category_name || 'Sem categoria'} — sem carro definido`, category_name: x.category_name, items: [] });
    // índices do primeiro e do último dia que a reserva ocupa dentro do mapa
    const s = Math.max(x.start_at, a); const e = Math.min(x.end_at, b) - 1;
    const i0 = Math.max(0, dates.indexOf(isoCuiaba(s))); const i1 = Math.max(i0, dates.indexOf(isoCuiaba(e)) === -1 ? days - 1 : dates.indexOf(isoCuiaba(e)));
    lanes.get(key).items.push({ ...x, col_start: i0, col_end: i1, starts_before: x.start_at < a, ends_after: x.end_at > b });
  }
  const list = [...lanes.values()].sort((p, q) => (p.kind === q.kind ? String(p.label).localeCompare(String(q.label)) : p.kind === 'veiculo' ? -1 : 1));
  // conflito: duas reservas no mesmo carro ao mesmo tempo
  for (const l of list) {
    if (l.kind !== 'veiculo') continue;
    const its = [...l.items].sort((p, q) => p.start_at - q.start_at);
    for (let i = 1; i < its.length; i++) if (its[i].start_at < its[i - 1].end_at && !CANCELADAS.includes(its[i].status) && !CANCELADAS.includes(its[i - 1].status)) { its[i].conflito = true; its[i - 1].conflito = true; }
  }
  return { from, to, days, dates, lanes: list, total: items.length, ...(r.cortada ? { lista_cortada: true, lista_total: r.total, lista_limite: r.limite } : {}) }; // 221: `total` já era a quantidade desenhada
}

// ------------------------------------------------------------------ kanban
export function reservationKanban(cid, actor, f = {}) {
  const filtro = f.filtro === 'devolucoes' ? 'devolucoes' : 'entregas';
  const from = isoDate(f.from) || todayIso();
  const to = isoDate(f.to) || addDays(from, 6);
  const r = queryReservations(cid, actor, { ...f, from, to, campo: filtro === 'entregas' ? 'retirada' : 'devolucao' });
  const cols = Object.entries(KANBAN[filtro]).map(([key, label]) => ({ key, label, items: [] }));
  const byKey = Object.fromEntries(cols.map((c) => [c.key, c]));
  const stage = filtro === 'entregas' ? 'stage_entrega' : 'stage_devolucao';
  const seen = new Set();
  for (const x of r.list) { const k = x[stage]; if (k && byKey[k]) { byKey[k].items.push(x); seen.add(x.id); } }
  // devoluções: carro com o cliente e já atrasado aparece mesmo com a devolução prevista antes do período
  if (filtro === 'devolucoes' && from <= todayIso()) {
    const late = queryReservations(cid, actor, { ...f, from: addDays(from, -180), to: addDays(from, -1), campo: 'devolucao' });
    for (const x of late.list) if (x.stage_devolucao === 'previstas' && !seen.has(x.id)) byKey.previstas.items.unshift(x);
  }
  return { filtro, from, to, columns: cols, filtros: { entregas: KANBAN.entregas, devolucoes: KANBAN.devolucoes }, ...(r.cortada ? { lista_cortada: true, lista_total: r.total, lista_limite: r.limite } : {}) };
}

// ------------------------------------------------------------------ exportação
const COLS = [
  ['code', 'Código'], ['status_label', 'Situação'], ['customer_name', 'Cliente'], ['start', 'Retirada'], ['end', 'Devolução'],
  ['category_name', 'Grupo'], ['model_label', 'Modelo'], ['plate', 'Placa'], ['unit_name', 'Unidade'], ['entity_label', 'Empresa'],
  ['etapa', 'Etapa'], ['total', 'Total'],
];
function exportRows(cid, actor, f) {
  const r = queryReservations(cid, actor, f, { teto: 0 }); // 221: a planilha e o PDF levam todas as reservas do filtro
  const stageLabel = (x) => [x.stage_entrega ? KANBAN.entregas[x.stage_entrega] : null, x.stage_devolucao ? KANBAN.devolucoes[x.stage_devolucao] : null].filter(Boolean).join(' / ');
  return { ...r, rows: r.list.map((x) => ({ ...x, start: brDT(x.start_at), end: brDT(x.end_at), etapa: x.em_analise ? 'Em análise' : stageLabel(x), total: brl(x.total_cents) })) };
}
/** Célula do CSV: separador ";" (Excel em português), aspas, e fórmula neutralizada (=, +, -, @). */
const csvCell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function exportCsv(cid, actor, f = {}) {
  const r = exportRows(cid, actor, f);
  const lines = [COLS.map(([, l]) => l).join(';'), ...r.rows.map((x) => COLS.map(([k]) => csvCell(x[k])).join(';'))];
  audit(cid, { type: 'user', id: actor.user.id }, 'reservas.exportadas', 'reservation', null, { formato: 'csv', linhas: r.rows.length, de: r.from, ate: r.to });
  return { filename: `reservas-${r.from}-a-${r.to}.csv`, content: `\uFEFF${lines.join('\r\n')}\r\n` };
}
export function exportPdf(cid, actor, f = {}) {
  const r = exportRows(cid, actor, f);
  const br = (iso) => iso.split('-').reverse().join('/');
  const blocks = [{ kind: 'title', text: 'Reservas' }, { kind: 'small', text: `Período: ${br(r.from)} a ${br(r.to)} · ${r.rows.length} reserva(s)` }];
  for (const x of r.rows.slice(0, 1000)) blocks.push({ kind: 'small', text: COLS.map(([k, l]) => (x[k] ? `${l}: ${x[k]}` : null)).filter(Boolean).join(' · ') });
  if (r.rows.length > 1000) blocks.push({ kind: 'small', text: `… mais ${r.rows.length - 1000} reserva(s): use o CSV.` });
  audit(cid, { type: 'user', id: actor.user.id }, 'reservas.exportadas', 'reservation', null, { formato: 'pdf', linhas: r.rows.length, de: r.from, ate: r.to });
  return { filename: `reservas-${r.from}-a-${r.to}.pdf`, content: buildPdf(blocks, { footer: `Reservas · ${br(r.from)} a ${br(r.to)}`, ...marcaPdf(cid) }) };
}

// ------------------------------------------------------------------ veículo da reserva
function requestOf(cid, actor, id) {
  const r = db.prepare('SELECT * FROM reservation_requests WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r || !reservationVisible(cid, scopeOf(actor, cid), r.id)) throw fail('NAO_ENCONTRADO', 'Pedido não encontrado', 404);
  return r;
}
const BLOCKED_STATUS = new Set(['vendido', 'inativo', 'sinistrado', 'roubado', 'perda_total', 'a_venda']);

/** Conflitos do carro no período [startAt, endAt) — outra reserva com o carro, saída aberta/no período, manutenção agendada. */
export function vehicleConflicts(cid, vehicleId, startAt, endAt, excludeReservation = 0) {
  const out = [];
  const t = now();
  for (const o of db.prepare(`SELECT r.code, r.start_at, r.end_at FROM reservation_requests r WHERE r.company_id = @cid AND r.vehicle_id = @v AND r.id != @x
      AND ${OCCUPYING} AND r.start_at < @b AND r.end_at > @a`).all({ cid, v: vehicleId, x: Number(excludeReservation) || 0, a: startAt, b: endAt, t })) {
    out.push({ tipo: 'reserva', texto: `Separado para a reserva ${o.code} (${brDT(o.start_at)} a ${brDT(o.end_at)})` });
  }
  if (has('fleet_uses')) {
    const fromIso = isoCuiaba(startAt); const toIso = isoCuiaba(endAt - 1);
    const linkCol = hasColumn('fleet_uses', 'reservation_id');
    for (const u of db.prepare(`SELECT kind, customer_name, start_date, end_date, returned_at${linkCol ? ', reservation_id' : ''} FROM fleet_uses WHERE company_id = ? AND vehicle_id = ?
        AND start_date <= ? AND ((returned_at IS NULL AND (end_date IS NULL OR end_date >= ? OR end_date < ?)) OR (returned_at IS NOT NULL AND returned_at >= ?))`).all(cid, vehicleId, toIso, fromIso, todayIso(), fromIso)) {
      if (linkCol && u.reservation_id && Number(u.reservation_id) === Number(excludeReservation)) continue;
      out.push({ tipo: 'uso', texto: `${u.kind === 'reserva' ? 'Reserva na Frota' : 'Com cliente/uso'}: ${u.customer_name || 'sem nome'} (${brDia(u.start_date)} a ${brDia(u.returned_at || u.end_date) || 'sem data'})` });
    }
  }
  if (has('fleet_services')) {
    for (const s of db.prepare("SELECT date, description FROM fleet_services WHERE company_id = ? AND vehicle_id = ? AND status = 'agendada' AND date >= ? AND date <= ?").all(cid, vehicleId, isoCuiaba(startAt), isoCuiaba(endAt - 1))) {
      out.push({ tipo: 'manutencao', texto: `Manutenção agendada em ${brDia(s.date)}${s.description ? ` (${s.description})` : ''}` });
    }
  }
  return out;
}

function categoryMatch(cid, categoryId, fleetCategory) {
  if (!categoryId) return null;
  const cat = db.prepare('SELECT id, code, name FROM vehicle_categories WHERE id = ? AND company_id = ?').get(categoryId, cid);
  if (!cat) return null;
  if (!String(fleetCategory || '').trim()) return null; // carro sem categoria: não dá para conferir (aviso)
  return fleetMatches(cat, getRules(cid, cat.id), fleetCategory);
}

/** Carros da Frota para a reserva (ou para um período/categoria): livres primeiro, com os conflitos. */
export function availableVehicles(cid, actor, f = {}) {
  viewer(actor);
  let startAt = Number(f.start_at) || null; let endAt = Number(f.end_at) || null; let categoryId = posInt(f.category_id); let exclude = 0;
  if (f.reservation_id) {
    const r = requestOf(cid, actor, f.reservation_id);
    startAt = r.start_at; endAt = r.end_at; categoryId = categoryId || r.category_id; exclude = r.id;
  }
  if (!startAt || !endAt || endAt <= startAt) throw fail('PERIODO', 'Informe o período (retirada e devolução)');
  const plate = String(f.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const model = String(f.model || '').trim().toLowerCase();
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  const cars = db.prepare('SELECT id, plate, brand, model, version, year, color, category, unit_id, status FROM fleet_vehicles WHERE company_id = ? ORDER BY plate').all(cid)
    .filter((v) => !BLOCKED_STATUS.has(v.status) && (!vis || vis.has(v.id)) && (!plate || v.plate.includes(plate))
      && (!model || `${v.brand || ''} ${v.model || ''} ${v.version || ''}`.toLowerCase().includes(model)));
  const out = [];
  for (const v of cars) {
    const match = categoryMatch(cid, categoryId, v.category);
    if (categoryId && match === false && !plate) continue; // pesquisa pela categoria; pela placa mostra mesmo de outra (com o aviso)
    const conflicts = vehicleConflicts(cid, v.id, startAt, endAt, exclude);
    out.push({ ...v, label: `${v.plate} · ${`${v.brand || ''} ${v.model || ''}`.trim()}${v.year ? ` ${v.year}` : ''}`, categoria_confere: match, conflicts, livre: !conflicts.length && match !== false });
  }
  out.sort((p, q) => Number(q.livre) - Number(p.livre) || p.plate.localeCompare(q.plate));
  return { start_at: startAt, end_at: endAt, category_id: categoryId, list: out.slice(0, 300) };
}

function logResvEvent(r, actor, action, justification) {
  db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_id, actor_name, action, from_status, to_status, version, justification, at)
    VALUES (?, ?, 'user', ?, ?, ?, ?, ?, ?, ?, ?)`).run(r.id, r.company_id, String(actor.user.id), actor.user.name || null, action, r.status, r.status, r.version, justification, now());
}

/**
 * Define o tipo da reserva e (opcional) o carro separado. body: { kind: grupo|modelo|veiculo, vehicle_id|null }.
 * "veiculo" exige a placa. Não mexe na proposta (versão, hash, aprovação). Só funcionário com reservas.criar.
 */
export function setReservationVehicle(cid, actor, id, b = {}) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente um funcionário define o veículo da reserva. O Lion não.');
  requirePerm(actor, 'reservas.criar');
  const r = requestOf(cid, actor, id);
  if (CANCELADAS.includes(r.status)) throw fail('PEDIDO_FECHADO', `Este pedido está "${STATUS_LABEL[r.status]}": não se separa carro`);
  if (has('fleet_uses') && hasColumn('fleet_uses', 'reservation_id')
    && db.prepare("SELECT 1 FROM fleet_uses WHERE company_id = ? AND reservation_id = ? AND kind IN ('locacao','substituto')").get(cid, r.id)) {
    throw fail('JA_SAIU', 'O carro desta reserva já saiu (Frota): a troca de carro é pela troca/substituição do contrato', 409);
  }
  const kind = b.kind === undefined ? (r.reservation_kind || 'grupo') : String(b.kind);
  if (!Object.hasOwn(KINDS, kind)) throw fail('TIPO', 'Tipo da reserva inválido (por grupo, por modelo ou por veículo)'); // 181: "constructor"/"toString" não são tipos
  let vehicleId = b.vehicle_id === undefined ? r.vehicle_id : (b.vehicle_id === null || b.vehicle_id === '' ? null : posInt(b.vehicle_id));
  if (b.vehicle_id !== undefined && b.vehicle_id !== null && b.vehicle_id !== '' && !vehicleId) throw fail('VEICULO', 'Veículo inválido');
  if (kind === 'veiculo' && !vehicleId) throw fail('PLACA_OBRIGATORIA', 'Reserva "por veículo": escolha a placa');
  const avisos = [];
  let v = null;
  if (vehicleId) {
    v = db.prepare('SELECT id, plate, brand, model, category, status FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(vehicleId, cid);
    const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
    if (!v || (vis && !vis.has(v.id))) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
    if (BLOCKED_STATUS.has(v.status)) throw fail('VEICULO_INDISPONIVEL', `O carro ${v.plate} está fora de operação (${v.status})`, 409);
    if (!r.start_at || !r.end_at) throw fail('PERIODO', 'O pedido não tem período definido');
    const match = categoryMatch(cid, r.category_id, v.category);
    if (match === false) throw fail('OUTRA_CATEGORIA', `O carro ${v.plate} é de outra categoria (${v.category}). Para mudar a categoria do pedido use a 🔁 troca de categoria`, 409);
    if (match === null && r.category_id) avisos.push(`O carro ${v.plate} não tem categoria na Frota que confira com a do pedido: confira antes de entregar`);
    const conf = vehicleConflicts(cid, v.id, r.start_at, r.end_at, r.id);
    if (conf.length) throw Object.assign(fail('VEICULO_OCUPADO', `O carro ${v.plate} não está livre no período: ${conf.map((c) => c.texto).join('; ')}`, 409), { conflicts: conf });
    if (v.status === 'manutencao') avisos.push(`O carro ${v.plate} está em manutenção agora`);
    if (kind === 'modelo' && r.model_id) {
      const m = db.prepare('SELECT model FROM vehicle_models WHERE id = ?').get(r.model_id);
      if (m && !String(v.model || '').toLowerCase().includes(String(m.model).toLowerCase())) avisos.push(`O modelo do carro (${v.model || 'sem modelo'}) não é o cotado (${m.model})`);
    }
  }
  const changed = kind !== (r.reservation_kind || null) || (vehicleId || null) !== (r.vehicle_id || null);
  if (!changed) return { ...reservationVehicleInfo(cid, r.id), avisos };
  db.transaction(() => {
    const t = now();
    db.prepare('UPDATE reservation_requests SET reservation_kind = ?, vehicle_id = ?, vehicle_set_by = ?, vehicle_set_at = ?, updated_at = ? WHERE id = ? AND company_id = ?')
      .run(kind, vehicleId, actor.user.id, t, t, r.id, cid);
    const txt = `${KINDS[kind]}${v ? ` · carro ${v.plate}` : vehicleId === null && r.vehicle_id ? ' · carro retirado da reserva' : ''}`;
    logResvEvent(r, actor, vehicleId ? 'veiculo_definido' : 'tipo_reserva', txt.slice(0, 500));
    audit(cid, { type: 'user', id: actor.user.id }, 'reserva.veiculo', 'reservation', r.id, { code: r.code, tipo: kind, veiculo: vehicleId, placa: v?.plate || null, antes: r.vehicle_id || null });
  })();
  return { ...reservationVehicleInfo(cid, r.id), avisos };
}

export function reservationVehicleInfo(cid, id) {
  const r = db.prepare('SELECT id, reservation_kind, vehicle_id, vehicle_set_by, vehicle_set_at, category_id, model_id, start_at, end_at FROM reservation_requests WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw fail('NAO_ENCONTRADO', 'Pedido não encontrado', 404);
  const v = r.vehicle_id ? db.prepare('SELECT id, plate, brand, model, category FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(r.vehicle_id, cid) : null;
  const who = r.vehicle_set_by ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(r.vehicle_set_by) : null;
  return { id: r.id, kind: r.reservation_kind || (r.vehicle_id ? 'veiculo' : 'grupo'), kinds: KINDS, vehicle: v, set_by: who || null, set_at: r.vehicle_set_at || null };
}

// ------------------------------------------------------------------ opções dos filtros
export function mapMeta(cid, actor) {
  viewer(actor);
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  return {
    entities: has('legal_entities') ? db.prepare('SELECT id, razao, fantasia, cnpj FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(cid) : [],
    categories: db.prepare('SELECT id, name FROM vehicle_categories WHERE company_id = ? AND active = 1 ORDER BY name').all(cid),
    models: db.prepare('SELECT id, category_id, brand, model, year FROM vehicle_models WHERE company_id = ? AND active = 1 ORDER BY brand, model').all(cid),
    vehicles: db.prepare("SELECT id, plate, brand, model FROM fleet_vehicles WHERE company_id = ? AND status NOT IN ('vendido','inativo') ORDER BY plate").all(cid).filter((v) => !vis || vis.has(v.id)),
    units: has('units') ? db.prepare('SELECT id, name, entity_id FROM units WHERE company_id = ? AND active = 1 ORDER BY name').all(cid) : [],
    kinds: KINDS, kanban: KANBAN, status: STATUS_LABEL,
    perms: { criar: can(actor, 'reservas.criar') },
  };
}

// ------------------------------------------------------------------ rotas (/api/reservas-174)
export function reservas174Router({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || (err.name === 'PermissionError' ? 403 : 400);
      if (status >= 500) console.error('Reservas 174:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null, conflicts: err.conflicts });
    }
  };
  const file = (fn) => async (req, res) => {
    try {
      const out = await fn(req);
      res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
      res.type(out.filename.endsWith('.pdf') ? 'application/pdf' : 'text/csv; charset=utf-8').send(out.content);
    } catch (err) { res.status(err.status || (err.name === 'PermissionError' ? 403 : 400)).json({ error: err.message, code: err.code || null }); }
  };
  r.get('/meta', auth, wrap((req) => mapMeta(cid(req), actor(req))));
  r.get('/mapa', auth, wrap((req) => reservationMap(cid(req), actor(req), req.query || {})));
  r.get('/kanban', auth, wrap((req) => reservationKanban(cid(req), actor(req), req.query || {})));
  r.get('/lista', auth, wrap((req) => queryReservations(cid(req), actor(req), req.query || {})));
  r.get('/lista.csv', auth, file((req) => exportCsv(cid(req), actor(req), req.query || {})));
  r.get('/lista.pdf', auth, file((req) => exportPdf(cid(req), actor(req), req.query || {})));
  r.get('/veiculos-disponiveis', auth, wrap((req) => availableVehicles(cid(req), actor(req), req.query || {})));
  r.get('/reservas/:id/veiculo', auth, wrap((req) => { viewer(actor(req)); requestOf(cid(req), actor(req), req.params.id); return reservationVehicleInfo(cid(req), req.params.id); }));
  r.put('/reservas/:id/veiculo', auth, wrap((req) => setReservationVehicle(cid(req), actor(req), req.params.id, req.body || {})));
  return r;
}
