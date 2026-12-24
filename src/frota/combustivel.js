// ---------------------------------------------------------------------------
// Combustível e pedágio (Missão M12).
//  - Abastecimentos por veículo: data/hora, km (sobe o km do carro se for maior), litros, valor, combustível,
//    posto, forma de pagamento/cartão, quem abasteceu (colaborador do RH, usuário, cliente ou texto livre)
//    e "tanque cheio". O consumo (km/l) é calculado entre dois abastecimentos de TANQUE CHEIO: distância
//    entre eles ÷ litros colocados depois do primeiro até o segundo (inclusive os parciais no meio).
//  - Alertas: consumo fora da média do carro, km regressivo e litros acima da capacidade do tanque
//    (fleet_vehicles.tank_liters, opcional).
//  - Pedágios por veículo: data/hora, praça, valor, tag/operadora. O sistema acha quem estava com o carro
//    (saídas da Frota, mesma regra das multas) e, se era locação de cliente, marca "repassar ao cliente".
//    A conta a receber é OPCIONAL, criada por pessoa (frota.editar + financeiro.editar), fica EM ABERTO e
//    oculta na Minha conta (source='pedagio'). Nada é cobrado sozinho.
//  - Importação CSV/XLSX (arquivo exportado do cartão de combustível ou da operadora da tag): colunas pelo
//    título (apelidos), conferência antes, sem duplicar (placa + data/hora + valor) e relatório das linhas
//    com erro. NÃO há integração com operadoras (Sem Parar, ConectCar, Veloe, Ticket Log...): só arquivo.
//  - Nada é apagado: lançamento errado é CANCELADO (status, motivo, quem e quando).
//  - Rentabilidade (src/frota/rentabilidade.js) lê estas tabelas: é o ÚNICO caminho do custo de combustível
//    e pedágio por carro. Documentação: docs/COMBUSTIVEL-LOGISTICA.md
// ---------------------------------------------------------------------------
import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit, companyOf } from '../core/tenancy.js';
import { isoDate, digits } from '../core/validate.js';
import { requirePerm, can } from '../core/permissions.js';
import { readXlsx } from '../core/xlsx.js';
import { normPlate, isPlate, today, bumpKm } from './store.js';
import { whoHadIt } from './multas.js';
import { createEntry, docOf } from '../financeiro.js';
import { separadorCsv } from '../core/csv-separador.js'; // 214 (P-209e): separador pelo arquivo, não só pela primeira linha
import './rentabilidade.js'; // fin_entries.plate (037)
import { scopeOf, scopeGuard, denyRestricted, keepInScope, vehicleInScope, outOfScope, unitScope, vehicleScopeSql } from '../core/escopo.js'; // M07: restrito às suas unidades
import { vehicleRecordScopeSql } from '../core/escopo.js'; // 219 (P-215b): filtro de unidade na consulta
import { comTeto, levarTeto, tetoDe } from '../core/lista-teto.js'; // 219 (P-215a)
import { semAcento } from '../core/sem-acento.js'; // 219 (P-215c)

migration('054_combustivel_logistica', (d) => {
  if (!hasColumn('fleet_vehicles', 'tank_liters')) d.exec('ALTER TABLE fleet_vehicles ADD COLUMN tank_liters INTEGER'); // capacidade do tanque (opcional)
  d.exec(`
  CREATE TABLE IF NOT EXISTS fleet_cost_imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                       -- combustivel | pedagio
    file_name TEXT, file_hash TEXT NOT NULL,
    rows_read INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL DEFAULT 0,
    duplicates INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0,
    errors_json TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fleet_fuelings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL REFERENCES fleet_vehicles(id),
    plate TEXT NOT NULL,
    date TEXT NOT NULL, time TEXT,
    km INTEGER,
    liters_milli INTEGER NOT NULL,             -- litros × 1000
    amount_cents INTEGER NOT NULL,
    fuel TEXT NOT NULL DEFAULT 'gasolina',
    station TEXT,
    payment TEXT, card TEXT,                  -- forma de pagamento; cartão (final/nome)
    paid_by TEXT NOT NULL DEFAULT 'empresa',  -- empresa (custo do carro) | cliente (pagou do bolso: só consumo)
    who_kind TEXT, who_employee_id INTEGER, who_user_id INTEGER, who_name TEXT,
    full_tank INTEGER NOT NULL DEFAULT 0,
    use_id INTEGER, customer_name TEXT,       -- com quem o carro estava (saídas da Frota)
    source TEXT NOT NULL DEFAULT 'manual',    -- manual | importacao
    import_id INTEGER,
    dedupe_key TEXT,
    status TEXT NOT NULL DEFAULT 'ativo',     -- ativo | cancelado (nunca se apaga)
    cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fuel_vehicle ON fleet_fuelings(vehicle_id, date);
  CREATE INDEX IF NOT EXISTS idx_fuel_company ON fleet_fuelings(company_id, status, date);
  CREATE UNIQUE INDEX IF NOT EXISTS ux_fuel_dedupe ON fleet_fuelings(company_id, dedupe_key) WHERE dedupe_key IS NOT NULL AND status = 'ativo';
  CREATE TABLE IF NOT EXISTS fleet_tolls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL REFERENCES fleet_vehicles(id),
    plate TEXT NOT NULL,
    date TEXT NOT NULL, time TEXT,
    plaza TEXT,                               -- praça / rodovia
    amount_cents INTEGER NOT NULL,
    provider TEXT, tag TEXT,                  -- operadora da tag (texto) e nº da tag
    use_id INTEGER, customer_id INTEGER, customer_name TEXT, doc TEXT,
    charge TEXT NOT NULL DEFAULT 'empresa',   -- empresa (custo da SAL) | repassar (cobrar do cliente) | repassado (conta a receber criada)
    fin_entry_id INTEGER,
    source TEXT NOT NULL DEFAULT 'manual', import_id INTEGER,
    dedupe_key TEXT,
    status TEXT NOT NULL DEFAULT 'ativo',
    cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_toll_vehicle ON fleet_tolls(vehicle_id, date);
  CREATE INDEX IF NOT EXISTS idx_toll_company ON fleet_tolls(company_id, status, charge, date);
  CREATE UNIQUE INDEX IF NOT EXISTS ux_toll_dedupe ON fleet_tolls(company_id, dedupe_key) WHERE dedupe_key IS NOT NULL AND status = 'ativo';
  CREATE TABLE IF NOT EXISTS fleet_logistics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                       -- entrega | retirada
    status TEXT NOT NULL DEFAULT 'agendada',  -- agendada | em_rota | concluida | cancelada
    date TEXT NOT NULL, time TEXT,
    place TEXT,                               -- endereço / local
    vehicle_id INTEGER, plate TEXT,
    customer_name TEXT, customer_phone TEXT,
    reservation_id INTEGER, reservation_code TEXT, contract_id INTEGER, contract_number TEXT,
    driver_kind TEXT, driver_employee_id INTEGER, driver_user_id INTEGER, driver_name TEXT,
    km INTEGER, fuel INTEGER,                 -- na entrega/retirada (combustível em oitavos, como a vistoria)
    inspection_id INTEGER, task_id INTEGER,
    notes TEXT, history TEXT,                 -- histórico (JSON) das mudanças de situação
    started_at INTEGER, started_by INTEGER,
    done_at INTEGER, done_by INTEGER,
    cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_log_company ON fleet_logistics(company_id, date, status);
  CREATE UNIQUE INDEX IF NOT EXISTS ux_log_resv ON fleet_logistics(company_id, reservation_id, kind) WHERE reservation_id IS NOT NULL AND status <> 'cancelada';`);
});

export const FUELS = { gasolina: 'Gasolina', etanol: 'Etanol', diesel: 'Diesel', gnv: 'GNV', outro: 'Outro' };
export const PAYMENTS = { cartao_frota: 'Cartão de frota/combustível', cartao: 'Cartão da empresa', pix: 'Pix', dinheiro: 'Dinheiro', reembolso: 'Reembolso (pago por colaborador)', cliente: 'Pago pelo cliente (só consumo)', outro: 'Outro' };
export const WHO = { colaborador: 'Colaborador', usuario: 'Usuário do sistema', cliente: 'Cliente', outro: 'Outro (texto)' };
export const CHARGE = { empresa: 'Custo da empresa', repassar: 'Repassar ao cliente', repassado: 'Repassado (conta a receber criada)' };
/** Consumo fora da média: diferença maior que esta fração (com pelo menos MIN_SEGMENTS medições). */
export const CONSUMPTION_TOLERANCE = 0.25;
export const MIN_SEGMENTS = 3;
const MAX_IMPORT = 5 * 1024 * 1024;

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const br = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** Número do jeito brasileiro (1.234,56) ou da planilha (1234.56). */
export function num(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace(/[R$\sL]/gi, '').replace(/km/gi, '');
  if (!s) return NaN;
  if (s.includes(',')) return Number(s.replace(/\./g, '').replace(',', '.'));
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) return Number(s.replace(/\./g, ''));
  return Number(s);
}
const centsOf = (v) => { const n = num(v); return Number.isFinite(n) && n > 0 && n < 1e7 ? Math.round(n * 100) : null; };
const milliOf = (v) => { const n = num(v); return Number.isFinite(n) && n > 0 && n < 100000 ? Math.round(n * 1000) : null; };
const kmOf = (v) => { if (v === '' || v == null) return null; const n = Math.round(num(v)); return Number.isFinite(n) && n >= 0 && n <= 9_999_999 ? n : undefined; };
const timeOf = (v) => { const m = /^(\d{1,2})[:hH](\d{2})/.exec(String(v ?? '').trim()); return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1].padStart(2, '0')}:${m[2]}` : null; };
const yes = (v) => /^(1|s|sim|x|true|verdadeiro|cheio|completo|y|yes)$/i.test(String(v ?? '').trim());
export const fmtLiters = (milli) => (milli / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });

const who = (actor) => ({ type: 'user', id: actor?.user?.id });
const viewer = (actor) => { requirePerm(actor, 'frota.ver'); return actor.user; };
const editor = (actor) => { requirePerm(actor, 'frota.editar'); return actor.user; };
const vehicleOf = (cid, { vehicle_id, plate }) => {
  const v = vehicle_id ? db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(vehicle_id), cid)
    : db.prepare('SELECT * FROM fleet_vehicles WHERE plate = ? AND company_id = ?').get(normPlate(plate), cid);
  if (!v) throw fail('VEICULO_NAO_ENCONTRADO', plate ? `A placa ${normPlate(plate)} não está cadastrada na Frota` : 'Veículo não encontrado', 404);
  return v;
};
const dedupeKey = (plate, date, time, cents) => `${plate}|${date}|${time || ''}|${cents}`;

// ======================================================================== consumo e alertas

/**
 * Consumo (km/l) entre abastecimentos de tanque cheio e alertas do carro. Função pura sobre a lista de
 * abastecimentos ATIVOS do carro (qualquer ordem). tankLiters = capacidade do tanque (ou null).
 * Retorna { fills: [{ id, kml, segment_km, segment_liters_milli, alerts: [] }], avg_kml, last_kml, segments }.
 */
export function consumption(fills, tankLiters = null) {
  const list = [...fills].sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')) || ((a.km ?? 0) - (b.km ?? 0)) || a.id - b.id);
  const out = new Map(list.map((f) => [f.id, { id: f.id, kml: null, segment_km: null, segment_liters_milli: null, alerts: [] }]));
  let lastFull = null; let litersSince = 0; let lastKm = null;
  const segs = [];
  for (const f of list) {
    const o = out.get(f.id);
    if (f.km != null && lastKm != null && f.km < lastKm.km) o.alerts.push({ kind: 'km_regressivo', level: 'vencido', text: `Km regressivo: ${f.km.toLocaleString('pt-BR')} é menor que o do abastecimento de ${br(lastKm.date)} (${lastKm.km.toLocaleString('pt-BR')})` });
    if (tankLiters && f.liters_milli > tankLiters * 1000 * 1.05) o.alerts.push({ kind: 'acima_tanque', level: 'vencido', text: `${fmtLiters(f.liters_milli)} L é mais do que o tanque (${tankLiters} L)` });
    if (f.km != null && (lastKm == null || f.km >= lastKm.km)) lastKm = { km: f.km, date: f.date };
    litersSince += f.liters_milli;
    if (f.full_tank && f.km != null) {
      if (lastFull && f.km > lastFull.km) {
        const distance = f.km - lastFull.km;
        const liters = litersSince; // depois do último cheio até este (inclusive)
        o.kml = Math.round((distance / (liters / 1000)) * 100) / 100;
        o.segment_km = distance; o.segment_liters_milli = liters;
        segs.push({ id: f.id, distance, liters });
      }
      if (!lastFull || f.km > lastFull.km) lastFull = { km: f.km };
      litersSince = 0;
    }
  }
  const totalKm = segs.reduce((s, x) => s + x.distance, 0);
  const totalL = segs.reduce((s, x) => s + x.liters, 0);
  const avg = totalL ? Math.round((totalKm / (totalL / 1000)) * 100) / 100 : null;
  if (segs.length >= MIN_SEGMENTS) {
    for (const s of segs) {
      // compara com a média dos OUTROS trechos (um trecho fora não puxa a própria média)
      const oKm = totalKm - s.distance; const oL = totalL - s.liters;
      const ref = oL ? oKm / (oL / 1000) : null;
      const kml = out.get(s.id).kml;
      if (ref && Math.abs(kml - ref) / ref > CONSUMPTION_TOLERANCE) {
        out.get(s.id).alerts.push({ kind: 'consumo', level: 'proximo', text: `Consumo fora da média: ${kml.toLocaleString('pt-BR')} km/l (média dos outros trechos ${(Math.round(ref * 100) / 100).toLocaleString('pt-BR')} km/l)` });
      }
    }
  }
  return { fills: [...out.values()], avg_kml: avg, last_kml: segs.length ? out.get(segs.at(-1).id).kml : null, segments: segs.length };
}

const activeFills = (vehicleId) => db.prepare("SELECT * FROM fleet_fuelings WHERE vehicle_id = ? AND status = 'ativo'").all(vehicleId);

/** Abastecimentos de um carro com consumo e alertas. */
export function vehicleFuel(cid, actor, vehicleId, { limit = 200 } = {}) {
  viewer(actor);
  const v = vehicleOf(cid, { vehicle_id: vehicleId });
  const c = consumption(activeFills(v.id), v.tank_liters);
  const byId = new Map(c.fills.map((x) => [x.id, x]));
  const rows = db.prepare(`SELECT f.*, u.name AS created_by_name FROM fleet_fuelings f LEFT JOIN users u ON u.id = f.created_by
    WHERE f.vehicle_id = ? ORDER BY f.date DESC, COALESCE(f.time, '') DESC, f.id DESC LIMIT ?`).all(v.id, Math.min(500, Number(limit) || 200));
  const tolls = db.prepare("SELECT * FROM fleet_tolls WHERE vehicle_id = ? ORDER BY date DESC, COALESCE(time, '') DESC, id DESC LIMIT 50").all(v.id).map(tollRow);
  const month = today().slice(0, 7);
  const mFills = rows.filter((r) => r.status === 'ativo' && r.date.startsWith(month));
  return {
    vehicle: { id: v.id, plate: v.plate, km: v.km, tank_liters: v.tank_liters },
    avg_kml: c.avg_kml, last_kml: c.last_kml, segments: c.segments,
    month: { fills: mFills.length, liters_milli: mFills.reduce((s, r) => s + r.liters_milli, 0), cost_cents: mFills.filter((r) => r.paid_by === 'empresa').reduce((s, r) => s + r.amount_cents, 0) },
    alerts: c.fills.reduce((s, x) => s + x.alerts.length, 0),
    list: rows.map((r) => fuelRow(r, byId.get(r.id))),
    tolls,
    tolls_to_charge: tolls.filter((t) => t.status === 'ativo' && t.charge === 'repassar').length,
  };
}

const fuelRow = (r, c = null) => ({
  ...r, liters: r.liters_milli / 1000, fuel_label: FUELS[r.fuel] || r.fuel, payment_label: PAYMENTS[r.payment] || r.payment || null,
  who_label: WHO[r.who_kind] || null, unit_price_cents: r.liters_milli ? Math.round(r.amount_cents / (r.liters_milli / 1000)) : null,
  kml: c?.kml ?? null, segment_km: c?.segment_km ?? null, alerts: r.status === 'ativo' ? (c?.alerts || []) : [],
});
const tollRow = (t) => ({ ...t, charge_label: CHARGE[t.charge] || t.charge });

// ======================================================================== abastecimentos

function whoOf(cid, b) {
  const kind = WHO[b.who_kind] ? b.who_kind : (txt(b.who_name, 160) ? 'outro' : null);
  const out = { who_kind: kind, who_employee_id: null, who_user_id: null, who_name: txt(b.who_name, 160) };
  if (kind === 'colaborador') {
    const e = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'hr_employees'").get()
      ? db.prepare('SELECT id, name FROM hr_employees WHERE id = ? AND company_id = ?').get(Number(b.who_employee_id), cid) : null;
    if (!e) throw fail('COLABORADOR_INVALIDO', 'Escolha o colaborador (👥 RH)');
    Object.assign(out, { who_employee_id: e.id, who_name: e.name });
  } else if (kind === 'usuario') {
    const u = db.prepare('SELECT id, name FROM users WHERE id = ? AND company_id = ?').get(Number(b.who_user_id), cid);
    if (!u) throw fail('USUARIO_INVALIDO', 'Escolha o usuário');
    Object.assign(out, { who_user_id: u.id, who_name: u.name });
  } else if ((kind === 'cliente' || kind === 'outro') && !out.who_name) {
    throw fail('QUEM_OBRIGATORIO', 'Diga o nome de quem abasteceu');
  }
  return out;
}

/** Valida e normaliza um abastecimento (manual ou linha da planilha). */
function fuelData(cid, b) {
  const date = isoDate(b.date);
  if (!date) throw fail('DATA_INVALIDA', 'Informe a data do abastecimento');
  if (date > today()) throw fail('DATA_INVALIDA', 'A data do abastecimento está no futuro');
  const liters = milliOf(b.liters);
  if (!liters) throw fail('LITROS_INVALIDO', 'Informe os litros (ex.: 42,5)');
  const amount = centsOf(b.amount);
  if (!amount) throw fail('VALOR_INVALIDO', 'Informe o valor (R$)');
  const km = kmOf(b.km);
  if (km === undefined) throw fail('KM_INVALIDO', 'Quilometragem inválida');
  const fuel = FUELS[b.fuel] ? b.fuel : 'gasolina';
  const payment = PAYMENTS[b.payment] ? b.payment : null;
  return {
    date, time: timeOf(b.time), km, liters_milli: liters, amount_cents: amount, fuel, station: txt(b.station, 160),
    payment, card: txt(b.card, 40), paid_by: payment === 'cliente' ? 'cliente' : 'empresa',
    full_tank: b.full_tank === true || yes(b.full_tank) ? 1 : 0, notes: txt(b.notes, 1000), ...whoOf(cid, b),
  };
}

function insertFuel(cid, actor, v, data, { source = 'manual', importId = null, allowDuplicate = false } = {}) {
  const key = allowDuplicate ? null : dedupeKey(v.plate, data.date, data.time, data.amount_cents);
  if (key && db.prepare("SELECT 1 FROM fleet_fuelings WHERE company_id = ? AND dedupe_key = ? AND status = 'ativo'").get(cid, key)) {
    throw fail('DUPLICADO', `Já existe um abastecimento de ${v.plate} em ${br(data.date)}${data.time ? ` ${data.time}` : ''} de ${brl(data.amount_cents)}`, 409);
  }
  const use = whoHadIt(cid, v.plate, data.date);
  const t = now();
  const row = { ...data, use_id: use?.id || null, customer_name: use && use.kind !== 'uso_interno' ? use.customer_name : null };
  if (row.who_kind === 'cliente' && !row.who_name && row.customer_name) row.who_name = row.customer_name;
  const cols = Object.keys(row);
  const id = Number(db.prepare(`INSERT INTO fleet_fuelings (company_id, vehicle_id, plate, ${cols.join(', ')}, source, import_id, dedupe_key, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ${cols.map(() => '?').join(', ')}, ?, ?, ?, ?, ?, ?)`).run(cid, v.id, v.plate, ...cols.map((k) => row[k]), source, importId, key, actor?.user?.id || null, t, t).lastInsertRowid);
  bumpKm(v, data.km); // km do carro só sobe
  return id;
}

/** M07: lançar só em carro das suas unidades (funcionário restrito). */
const inScopeOrFail = (cid, actor, v) => { if (!vehicleInScope(cid, scopeOf(actor, cid), v.id)) throw outOfScope(); return v; };

export function createFuel(cid, actor, b = {}) {
  editor(actor);
  const v = inScopeOrFail(cid, actor, vehicleOf(cid, b));
  const data = fuelData(cid, b);
  const id = insertFuel(cid, actor, v, data, { allowDuplicate: b.allow_duplicate === true || b.allow_duplicate === '1' });
  audit(cid, who(actor), 'frota.abastecimento', 'fleet_fueling', id, { plate: v.plate, amount_cents: data.amount_cents, liters_milli: data.liters_milli });
  return vehicleFuel(cid, actor, v.id);
}

export function cancelFuel(cid, actor, id, b = {}) {
  const u = editor(actor);
  const f = db.prepare('SELECT * FROM fleet_fuelings WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!f) throw fail('NAO_ENCONTRADO', 'Abastecimento não encontrado', 404);
  if (f.status !== 'ativo') throw fail('JA_CANCELADO', 'Este abastecimento já foi cancelado', 409);
  const reason = txt(b.reason, 300);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo do cancelamento');
  db.prepare("UPDATE fleet_fuelings SET status = 'cancelado', cancel_reason = ?, canceled_by = ?, canceled_at = ?, updated_at = ? WHERE id = ?").run(reason, u.id, now(), now(), f.id);
  audit(cid, who(actor), 'frota.abastecimento_cancelado', 'fleet_fueling', f.id, { reason });
  return vehicleFuel(cid, actor, f.vehicle_id);
}

export const FUEL_MAX = 1000; // 219: teto das listas de abastecimentos e de pedágios (o mesmo de sempre, agora com aviso)
/** Lista geral (aba ⛽): filtros por período, placa e "só com alerta". */
export function listFuel(cid, actor, { from = '', to = '', q = '', alert = '' } = {}) {
  viewer(actor);
  const a = isoDate(from) || `${today().slice(0, 8)}01`; const z = isoDate(to) || today();
  const pq = normPlate(q);
  // 219 (P-215a/P-215b): o filtro de unidade vai na consulta (antes: cortava 1.000 da empresa e só depois tirava os de
  // outra unidade) e a lista informa total/limite/cortada; posto e motorista procurados sem acento (P-215c).
  const sc219 = scopeOf(actor, cid);
  const sql220 = `SELECT f.* FROM fleet_fuelings f WHERE f.company_id = ? AND f.date BETWEEN ? AND ?
      AND (? = '' OR f.plate LIKE ? OR upper(COALESCE(f.station,'') || ' ' || COALESCE(f.who_name,'')) LIKE ? OR instr(crm_norm(COALESCE(f.station,'') || ' ' || COALESCE(f.who_name,'')), ?) > 0)${vehicleRecordScopeSql(sc219, 'f')}
    ORDER BY f.date DESC, COALESCE(f.time, '') DESC, f.id DESC`;
  const args220 = [cid, a, z, String(q).trim(), `%${pq || '#'}%`, `%${String(q).trim().toUpperCase()}%`, semAcento(String(q).trim())];
  const brutas = comTeto(sql220, args220, FUEL_MAX);
  const rows = keepInScope(cid, sc219, brutas); // M07: restrito vê só carros das suas unidades (segunda conferência)
  // consumo/alertas calculados com o histórico inteiro de cada carro envolvido
  const calc = new Map();
  for (const vid of new Set(rows.map((r) => r.vehicle_id))) {
    const v = db.prepare('SELECT tank_liters FROM fleet_vehicles WHERE id = ?').get(vid);
    for (const c of consumption(activeFills(vid), v?.tank_liters).fills) calc.set(c.id, c);
  }
  let list = rows.map((r) => fuelRow(r, calc.get(r.id)));
  if (alert === 'sim') list = list.filter((r) => r.alerts.length);
  const act = list.filter((r) => r.status === 'ativo');
  let totals = { fills: act.length, liters_milli: act.reduce((s, r) => s + r.liters_milli, 0), cost_cents: act.filter((r) => r.paid_by === 'empresa').reduce((s, r) => s + r.amount_cents, 0), alerts: list.reduce((s, r) => s + r.alerts.length, 0) };
  // 220 (P-219c): lista cortada — os totais do alto somavam só as 1.000 linhas da tela. Agora vêm do banco, pela MESMA
  // consulta (mesmo período, procura e escopo de unidade). Os alertas dependem do consumo calculado carro a carro: são
  // contados em todos os abastecimentos ativos do filtro; com "só com alerta", os totais são os dos que têm alerta.
  if (tetoDe(brutas).cortada) {
    const ativos = db.prepare(`SELECT id, vehicle_id, liters_milli, amount_cents, paid_by FROM (${sql220}) WHERE status = 'ativo'`).all(...args220);
    for (const vid of new Set(ativos.map((r) => r.vehicle_id))) {
      if (rows.some((r) => r.vehicle_id === vid)) continue; // já calculado acima
      const v = db.prepare('SELECT tank_liters FROM fleet_vehicles WHERE id = ?').get(vid);
      for (const c of consumption(activeFills(vid), v?.tank_liters).fills) calc.set(c.id, c);
    }
    const nAlertas = (r) => (calc.get(r.id)?.alerts || []).length;
    const base = alert === 'sim' ? ativos.filter((r) => nAlertas(r) > 0) : null; // filtro calculado: soma em cima das linhas leves
    const soma = base
      ? { n: base.length, litros: base.reduce((s, r) => s + r.liters_milli, 0), custo: base.filter((r) => r.paid_by === 'empresa').reduce((s, r) => s + r.amount_cents, 0) }
      : db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(liters_milli), 0) AS litros, COALESCE(SUM(CASE WHEN paid_by = 'empresa' THEN amount_cents ELSE 0 END), 0) AS custo FROM (${sql220}) WHERE status = 'ativo'`).get(...args220);
    totals = { fills: soma.n, liters_milli: soma.litros, cost_cents: soma.custo, alerts: ativos.reduce((s, r) => s + nAlertas(r), 0) };
  }
  return {
    from: a, to: z, list, ...tetoDe(levarTeto(brutas, list)), // 219: "só com alerta" é filtrado depois do banco — cortada sem total
    totals,
  };
}

// ======================================================================== pedágios

function tollData(b) {
  const date = isoDate(b.date);
  if (!date) throw fail('DATA_INVALIDA', 'Informe a data da passagem');
  if (date > today()) throw fail('DATA_INVALIDA', 'A data da passagem está no futuro');
  const amount = centsOf(b.amount);
  if (!amount) throw fail('VALOR_INVALIDO', 'Informe o valor (R$)');
  return { date, time: timeOf(b.time), plaza: txt(b.plaza, 160), amount_cents: amount, provider: txt(b.provider, 60), tag: txt(b.tag, 40), notes: txt(b.notes, 1000) };
}

function insertToll(cid, actor, v, data, { source = 'manual', importId = null, allowDuplicate = false } = {}) {
  const key = allowDuplicate ? null : dedupeKey(v.plate, data.date, data.time, data.amount_cents);
  if (key && db.prepare("SELECT 1 FROM fleet_tolls WHERE company_id = ? AND dedupe_key = ? AND status = 'ativo'").get(cid, key)) {
    throw fail('DUPLICADO', `Já existe um pedágio de ${v.plate} em ${br(data.date)}${data.time ? ` ${data.time}` : ''} de ${brl(data.amount_cents)}`, 409);
  }
  // quem estava com o carro (mesma regra das multas): locação de cliente → "repassar ao cliente"
  const use = whoHadIt(cid, v.plate, data.date);
  const customerUse = use && ['locacao', 'substituto'].includes(use.kind) ? use : null;
  const t = now();
  const id = Number(db.prepare(`INSERT INTO fleet_tolls (company_id, vehicle_id, plate, date, time, plaza, amount_cents, provider, tag, notes, use_id, customer_id, customer_name, doc, charge, source, import_id, dedupe_key, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, v.id, v.plate, data.date, data.time, data.plaza, data.amount_cents, data.provider, data.tag, data.notes,
    use?.id || null, customerUse?.customer_id || null, customerUse?.customer_name || null, customerUse?.doc || null, customerUse ? 'repassar' : 'empresa', source, importId, key, actor?.user?.id || null, t, t).lastInsertRowid);
  return id;
}

export function getToll(cid, actor, id) {
  viewer(actor);
  const t = db.prepare('SELECT * FROM fleet_tolls WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!t) throw fail('NAO_ENCONTRADO', 'Pedágio não encontrado', 404);
  const fin = t.fin_entry_id ? db.prepare('SELECT id, status, amount_cents, due_date FROM fin_entries WHERE id = ? AND company_id = ?').get(t.fin_entry_id, cid) : null;
  return { ...tollRow(t), fin_entry: fin };
}

export function createToll(cid, actor, b = {}) {
  editor(actor);
  const v = inScopeOrFail(cid, actor, vehicleOf(cid, b));
  const data = tollData(b);
  const id = insertToll(cid, actor, v, data, { allowDuplicate: b.allow_duplicate === true || b.allow_duplicate === '1' });
  audit(cid, who(actor), 'frota.pedagio', 'fleet_toll', id, { plate: v.plate, amount_cents: data.amount_cents });
  return getToll(cid, actor, id);
}

/** Muda o destino do pedágio: custo da empresa ⇄ repassar ao cliente (não muda o que já virou conta a receber). */
export function setTollCharge(cid, actor, id, b = {}) {
  editor(actor);
  const t = getToll(cid, actor, id);
  if (t.status !== 'ativo') throw fail('CANCELADO', 'Pedágio cancelado', 409);
  if (t.charge === 'repassado') throw fail('JA_REPASSADO', 'Já existe conta a receber deste pedágio; cancele-a no Financeiro antes', 409);
  if (!['empresa', 'repassar'].includes(b.charge)) throw fail('COBRANCA_INVALIDA', 'Escolha "Custo da empresa" ou "Repassar ao cliente"');
  const set = { charge: b.charge };
  if (b.customer_name !== undefined) set.customer_name = txt(b.customer_name, 160);
  if (b.doc !== undefined) set.doc = digits(b.doc).slice(0, 14) || null;
  db.prepare(`UPDATE fleet_tolls SET ${Object.keys(set).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(set), now(), t.id);
  audit(cid, who(actor), 'frota.pedagio_destino', 'fleet_toll', t.id, set);
  return getToll(cid, actor, t.id);
}

export function cancelToll(cid, actor, id, b = {}) {
  const u = editor(actor);
  const t = getToll(cid, actor, id);
  if (t.status !== 'ativo') throw fail('JA_CANCELADO', 'Este pedágio já foi cancelado', 409);
  if (t.charge === 'repassado' && t.fin_entry && t.fin_entry.status !== 'cancelado') throw fail('JA_REPASSADO', 'Cancele antes a conta a receber no 💰 Financeiro', 409);
  const reason = txt(b.reason, 300);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo do cancelamento');
  db.prepare("UPDATE fleet_tolls SET status = 'cancelado', cancel_reason = ?, canceled_by = ?, canceled_at = ?, updated_at = ? WHERE id = ?").run(reason, u.id, now(), now(), t.id);
  audit(cid, who(actor), 'frota.pedagio_cancelado', 'fleet_toll', t.id, { reason });
  return getToll(cid, actor, t.id);
}

/**
 * Conta a receber do repasse: um ou vários pedágios "repassar" do MESMO cliente e da MESMA placa viram UMA conta no
 * 💰 Financeiro, em aberto e oculta na Minha conta (source='pedagio'). Só pessoa com frota.editar e
 * financeiro.editar. Nunca cobra nem dá baixa sozinho.
 */
export function chargeTolls(cid, actor, b = {}) {
  editor(actor);
  requirePerm(actor, 'financeiro.editar', 'Para lançar a conta a receber é preciso a permissão do 💰 Financeiro (lançar)');
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : [b.ids]).map(Number).filter(Boolean))];
  if (!ids.length) throw fail('SEM_PEDAGIO', 'Escolha os pedágios a repassar');
  const tolls = ids.map((id) => getToll(cid, actor, id));
  if (keepInScope(cid, scopeOf(actor, cid), tolls).length !== tolls.length) throw outOfScope('Só pedágios de carros das suas unidades');
  for (const t of tolls) {
    if (t.status !== 'ativo') throw fail('CANCELADO', `O pedágio de ${br(t.date)} está cancelado`, 409);
    if (t.charge !== 'repassar') throw fail('NAO_REPASSAR', `O pedágio de ${br(t.date)} (${t.plate}) não está marcado para repassar`, 409);
  }
  const doc = docOf(b.doc ?? tolls[0].doc);
  if (!doc) throw fail('DOC_INVALIDO', 'Informe o CPF/CNPJ do cliente (a saída da Frota não tinha)');
  const docs = new Set(tolls.map((t) => t.doc).filter(Boolean));
  if (docs.size > 1 || (docs.size === 1 && !docs.has(doc))) throw fail('CLIENTES_DIFERENTES', 'Junte numa conta só pedágios do mesmo cliente');
  const plates = [...new Set(tolls.map((t) => t.plate))];
  // uma conta por placa: a receita do repasse cai no carro certo na rentabilidade
  if (plates.length > 1) throw fail('PLACAS_DIFERENTES', 'Junte numa conta só pedágios da mesma placa (uma conta por carro)');
  const total = tolls.reduce((s, t) => s + t.amount_cents, 0);
  let e;
  db.transaction(() => {
    e = createEntry(cid, actor, {
      audience: 'cliente', doc, name: txt(b.customer_name, 160) || tolls[0].customer_name || '',
      description: `Pedágios repassados — ${plates.join(', ')} (${tolls.length} passagem(ns))`.slice(0, 200), ref: `PED-${tolls[0].id}`,
      amount: (total / 100).toFixed(2), due_date: isoDate(b.due_date) || '', plate: plates[0], visible: 0, source: 'pedagio',
      source_ref: `pedagio:${tolls.map((t) => t.id).join(',')}`.slice(0, 80),
      notes: `Gerada a partir de ${tolls.length} pedágio(s) da Frota. Fica oculta na Minha conta até alguém decidir mostrar; dar baixa só quando receber.`,
    });
    const st = db.prepare("UPDATE fleet_tolls SET charge = 'repassado', fin_entry_id = ?, doc = COALESCE(doc, ?), updated_at = ? WHERE id = ?");
    for (const t of tolls) st.run(e.id, doc, now(), t.id);
  })();
  audit(cid, who(actor), 'frota.pedagio_repasse', 'fin_entry', e.id, { tolls: ids, amount_cents: total });
  return { fin_entry: { id: e.id, amount_cents: e.amount_cents, status: e.status }, tolls: ids.map((id) => getToll(cid, actor, id)) };
}

export function listTolls(cid, actor, { from = '', to = '', q = '', charge = '' } = {}) {
  viewer(actor);
  const a = isoDate(from) || `${today().slice(0, 8)}01`; const z = isoDate(to) || today();
  const pq = normPlate(q);
  // "repassar" mostra todos os pendentes, de qualquer data
  // 219 (P-215a/P-215b/P-215c): filtro de unidade na consulta, total/limite/cortada e praça/cliente procurados sem acento
  const sc219 = scopeOf(actor, cid);
  const sql220 = `SELECT * FROM fleet_tolls WHERE company_id = ?
      AND ((? = 'repassar' AND charge = 'repassar' AND status = 'ativo') OR (? <> 'repassar' AND date BETWEEN ? AND ? AND (? = '' OR charge = ?)))
      AND (? = '' OR plate LIKE ? OR upper(COALESCE(plaza,'') || ' ' || COALESCE(customer_name,'')) LIKE ? OR instr(crm_norm(COALESCE(plaza,'') || ' ' || COALESCE(customer_name,'')), ?) > 0)${vehicleRecordScopeSql(sc219, 'fleet_tolls')}
    ORDER BY date DESC, COALESCE(time, '') DESC, id DESC`;
  const args220 = [cid, charge, charge, a, z, charge, charge, String(q).trim(), `%${pq || '#'}%`, `%${String(q).trim().toUpperCase()}%`, semAcento(String(q).trim())];
  const brutas = comTeto(sql220, args220, FUEL_MAX);
  const visiveis = keepInScope(cid, sc219, brutas);
  const rows = visiveis.map(tollRow);
  const act = rows.filter((t) => t.status === 'ativo');
  let totals = { tolls: act.length, cost_cents: act.reduce((s, t) => s + t.amount_cents, 0), to_charge: act.filter((t) => t.charge === 'repassar').length, to_charge_cents: act.filter((t) => t.charge === 'repassar').reduce((s, t) => s + t.amount_cents, 0) };
  // 220 (P-219c): lista cortada — os totais vêm do banco, pela mesma consulta (período, destino, procura e escopo de unidade)
  if (tetoDe(brutas).cortada) {
    const s = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS custo, COALESCE(SUM(CASE WHEN charge = 'repassar' THEN 1 ELSE 0 END), 0) AS nr,
      COALESCE(SUM(CASE WHEN charge = 'repassar' THEN amount_cents ELSE 0 END), 0) AS vr FROM (${sql220}) WHERE status = 'ativo'`).get(...args220);
    totals = { tolls: s.n, cost_cents: s.custo, to_charge: s.nr, to_charge_cents: s.vr };
  }
  return {
    from: a, to: z, list: rows, ...tetoDe(levarTeto(brutas, visiveis)),
    totals,
  };
}

// ======================================================================== importação

const norm = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function decodeText(buf) {
  let s = buf.toString('utf8');
  if (s.includes('�')) s = buf.toString('latin1');
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}
export function parseCsv(text) {
  const sep = separadorCsv(text); // 214 (P-209e)
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
/** Data (e hora, se vier junto) de uma célula: AAAA-MM-DD, DD/MM/AAAA[ HH:MM], DD/MM/AA ou série do Excel. */
export function sheetDateTime(v) {
  const s = String(v ?? '').trim();
  if (!s) return { date: null, time: null };
  if (/^\d{4,5}([.,]\d+)?$/.test(s)) {
    const n = Number(s.replace(',', '.'));
    if (n > 20000 && n < 80000) {
      const day = Math.floor(n); const mins = Math.round((n - day) * 1440);
      return { date: new Date(Date.UTC(1899, 11, 30) + day * 86400000).toISOString().slice(0, 10), time: mins > 0 && mins < 1440 ? `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}` : null };
    }
  }
  const t = /(\d{1,2})[:hH](\d{2})/.exec(s.replace(/^\S+/, '')) ; const time = t ? timeOf(`${t[1]}:${t[2]}`) : null;
  const shortD = /^(\d{1,2})\/(\d{1,2})\/(\d{2})(?!\d)/.exec(s);
  if (shortD) return { date: isoDate(`${shortD[1].padStart(2, '0')}/${shortD[2].padStart(2, '0')}/20${shortD[3]}`), time };
  const brD = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(s);
  if (brD) return { date: isoDate(`${brD[1].padStart(2, '0')}/${brD[2].padStart(2, '0')}/${brD[3]}`), time };
  return { date: isoDate(s.slice(0, 10)), time: /^\d{4}-\d{2}-\d{2}[T ]/.test(s) ? timeOf(s.slice(11, 16)) : time };
}
/** Hora isolada (texto ou fração do dia do Excel). */
const sheetTime = (v) => { const s = String(v ?? '').trim(); if (/^0?[.,]\d+$/.test(s)) { const m = Math.round(Number(s.replace(',', '.')) * 1440); return m >= 0 && m < 1440 ? `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` : null; } return timeOf(s); };

export const FUEL_COLUMNS = {
  plate: ['placa', 'placa veiculo', 'placa do veiculo', 'veiculo placa'],
  date: ['data', 'data hora', 'data transacao', 'data da transacao', 'data abastecimento', 'data do abastecimento', 'dt transacao', 'data emissao'],
  time: ['hora', 'horario', 'hora transacao', 'hora da transacao'],
  km: ['km', 'hodometro', 'odometro', 'quilometragem', 'km atual', 'km informado', 'hodometro informado'],
  liters: ['litros', 'litragem', 'quantidade', 'qtd', 'qtde', 'quantidade litros', 'qtd litros', 'volume', 'litros abastecidos'],
  amount: ['valor', 'valor total', 'total', 'valor transacao', 'valor da transacao', 'valor r', 'valor emissao', 'valor pago'],
  fuel: ['combustivel', 'produto', 'tipo combustivel', 'tipo de combustivel', 'servico', 'mercadoria'],
  station: ['posto', 'estabelecimento', 'nome estabelecimento', 'nome do estabelecimento', 'nome fantasia', 'razao social', 'local'],
  card: ['cartao', 'numero cartao', 'n cartao', 'final cartao', 'numero do cartao'],
  driver: ['motorista', 'condutor', 'nome motorista', 'portador', 'nome do motorista', 'usuario'],
  full_tank: ['tanque cheio', 'completou', 'completo', 'cheio'],
};
export const TOLL_COLUMNS = {
  plate: ['placa', 'placa veiculo', 'placa do veiculo', 'veiculo placa'],
  date: ['data', 'data hora', 'data passagem', 'data da passagem', 'data transacao', 'data da transacao', 'data utilizacao'],
  time: ['hora', 'horario', 'hora passagem', 'hora da passagem'],
  plaza: ['praca', 'praca de pedagio', 'praca pedagio', 'local', 'estabelecimento', 'descricao', 'rodovia', 'local de passagem'],
  amount: ['valor', 'valor total', 'tarifa', 'valor tarifa', 'valor da tarifa', 'valor r', 'valor cobrado', 'total'],
  provider: ['operadora', 'empresa', 'concessionaria', 'administradora'],
  tag: ['tag', 'numero tag', 'n tag', 'numero da tag', 'dispositivo', 'obu', 'adesivo'],
};
const FUEL_WORDS = [[/etanol|alcool/, 'etanol'], [/diesel|s10|s500/, 'diesel'], [/gnv|gas natural/, 'gnv'], [/gasolina/, 'gasolina']];

/** Acha a linha de títulos e o mapa coluna → índice. */
export function mapColumns(rows, columns, required = ['plate', 'date', 'amount']) {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const h = (rows[i] || []).map(norm);
    const m = {};
    for (const [k, names] of Object.entries(columns)) {
      const idx = h.findIndex((x, j) => names.includes(x) && !Object.values(m).includes(j));
      if (idx >= 0) m[k] = idx;
    }
    if (required.every((k) => m[k] !== undefined)) return { start: i + 1, map: m };
  }
  return null;
}

function readRows(buffer, fileName) {
  if (!buffer?.length) throw fail('SEM_ARQUIVO', 'Envie o arquivo (CSV ou XLSX)');
  if (buffer.length > MAX_IMPORT) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 5 MB');
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b;
  try { return isZip || String(fileName).toLowerCase().endsWith('.xlsx') ? readXlsx(buffer) : parseCsv(decodeText(buffer)); } catch (err) { throw fail('ARQUIVO_INVALIDO', `Não consegui ler o arquivo: ${err.message}`); }
}

/**
 * Importa abastecimentos ou pedágios de um arquivo exportado (CSV/XLSX). kind = 'combustivel' | 'pedagio'.
 * dryRun = conferir antes (nada é gravado). Linhas repetidas (placa + data/hora + valor, no arquivo ou já
 * lançadas) são puladas; linhas com erro vão para o relatório com o número da linha e o motivo.
 * opts.full_tank_default = considerar "tanque cheio" quando o arquivo não tem a coluna.
 */
export function importFile(cid, actor, kind, buffer, fileName = '', { dryRun = false, full_tank_default = false } = {}) {
  editor(actor);
  if (!['combustivel', 'pedagio'].includes(kind)) throw fail('TIPO_INVALIDO', 'Escolha combustível ou pedágio');
  const rows = readRows(buffer, fileName);
  const cols = kind === 'combustivel' ? FUEL_COLUMNS : TOLL_COLUMNS;
  const required = kind === 'combustivel' ? ['plate', 'date', 'amount', 'liters'] : ['plate', 'date', 'amount'];
  const found = mapColumns(rows, cols, required);
  if (!found) throw fail('COLUNAS', `Não achei as colunas obrigatórias (${kind === 'combustivel' ? '"Placa", "Data", "Litros" e "Valor"' : '"Placa", "Data" e "Valor"'}) na primeira linha do arquivo.`);
  const { start, map } = found;
  const res = { kind, lidas: 0, validas: 0, novas: 0, duplicadas: 0, erros: [], previa: [], colunas: Object.keys(map), dry_run: !!dryRun, import_id: null };
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const seen = new Set();
  const parsed = [];
  rows.slice(start).forEach((r, i) => {
    if (!r || r.every((c) => String(c ?? '').trim() === '')) return;
    const line = start + i + 1;
    res.lidas += 1;
    const cell = (k) => (map[k] === undefined ? '' : r[map[k]]);
    const err = (msg) => { res.erros.push({ linha: line, erro: msg, placa: String(cell('plate') || '') }); };
    const plate = normPlate(cell('plate'));
    if (!isPlate(plate)) return err('placa inválida');
    const v = db.prepare('SELECT * FROM fleet_vehicles WHERE plate = ? AND company_id = ?').get(plate, cid);
    if (!v) return err(`placa ${plate} não cadastrada na Frota`);
    const dt = sheetDateTime(cell('date'));
    const time = (map.time !== undefined ? sheetTime(cell('time')) : null) || dt.time;
    try {
      let data;
      if (kind === 'combustivel') {
        const fuelTxt = norm(cell('fuel'));
        const driver = txt(cell('driver'), 160);
        data = fuelData(cid, {
          date: dt.date || '', time, km: cell('km'), liters: cell('liters'), amount: cell('amount'),
          fuel: FUEL_WORDS.find(([re]) => re.test(fuelTxt))?.[1] || (fuelTxt ? 'outro' : 'gasolina'), station: cell('station'), card: cell('card'),
          payment: 'cartao_frota', who_kind: driver ? 'outro' : '', who_name: driver || '',
          full_tank: map.full_tank !== undefined ? yes(cell('full_tank')) : !!full_tank_default,
        });
      } else {
        data = tollData({ date: dt.date || '', time, plaza: cell('plaza'), amount: cell('amount'), provider: cell('provider'), tag: cell('tag') });
      }
      const key = dedupeKey(plate, data.date, data.time, data.amount_cents);
      const table = kind === 'combustivel' ? 'fleet_fuelings' : 'fleet_tolls';
      res.validas += 1;
      if (seen.has(key) || db.prepare(`SELECT 1 FROM ${table} WHERE company_id = ? AND dedupe_key = ? AND status = 'ativo'`).get(cid, key)) { res.duplicadas += 1; return; }
      seen.add(key);
      res.novas += 1;
      parsed.push({ v, data, line });
      if (res.previa.length < 50) res.previa.push({ linha: line, placa: plate, date: data.date, time: data.time, amount_cents: data.amount_cents, liters_milli: data.liters_milli ?? null, km: data.km ?? null, station: data.station ?? null, plaza: data.plaza ?? null, full_tank: data.full_tank ?? null });
    } catch (e) { err(e.message); }
  });
  if (res.erros.length > 200) res.erros = res.erros.slice(0, 200);
  if (dryRun) return res;
  const t = now();
  db.transaction(() => {
    res.import_id = Number(db.prepare('INSERT INTO fleet_cost_imports (company_id, kind, file_name, file_hash, rows_read, created, duplicates, errors, errors_json, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, kind, txt(fileName, 160), hash, res.lidas, res.novas, res.duplicadas, res.erros.length, JSON.stringify(res.erros), actor?.user?.id || null, t).lastInsertRowid);
    // abastecimentos em ordem cronológica: o km do carro sobe certo
    parsed.sort((a, b) => (a.data.date + (a.data.time || '')).localeCompare(b.data.date + (b.data.time || '')));
    for (const p of parsed) {
      const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ?').get(p.v.id);
      if (kind === 'combustivel') insertFuel(cid, actor, v, p.data, { source: 'importacao', importId: res.import_id });
      else insertToll(cid, actor, v, p.data, { source: 'importacao', importId: res.import_id });
    }
  })();
  audit(cid, who(actor), `frota.importacao_${kind}`, 'fleet_cost_import', res.import_id, { novas: res.novas, duplicadas: res.duplicadas, erros: res.erros.length });
  return res;
}

export function listImports(cid, actor) {
  viewer(actor);
  return db.prepare(`SELECT i.id, i.kind, i.file_name, i.rows_read, i.created, i.duplicates, i.errors, i.created_at, u.name AS created_by_name
    FROM fleet_cost_imports i LEFT JOIN users u ON u.id = i.created_by WHERE i.company_id = ? ORDER BY i.id DESC LIMIT 30`).all(cid);
}

// ======================================================================== resumo, meta e rotas

/** Números do mês para o painel e a aba (sem checar permissão: o painel já filtra). scope = unidades do restrito (null = todas, consulta igual). */
export function companySummary(cid, scope = null) {
  const month = today().slice(0, 7);
  const vs = vehicleScopeSql(scope);
  const f = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(liters_milli), 0) AS l, COALESCE(SUM(CASE WHEN paid_by = 'empresa' THEN amount_cents ELSE 0 END), 0) AS c FROM fleet_fuelings WHERE company_id = ? AND status = 'ativo' AND substr(date, 1, 7) = ?${vs}`).get(cid, month);
  const tm = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS c FROM fleet_tolls WHERE company_id = ? AND status = 'ativo' AND substr(date, 1, 7) = ?${vs}`).get(cid, month);
  const tr = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS c FROM fleet_tolls WHERE company_id = ? AND status = 'ativo' AND charge = 'repassar'${vs}`).get(cid);
  // alertas de consumo/km/tanque dos abastecimentos do mês
  let anomalias = 0;
  const vids = db.prepare(`SELECT DISTINCT vehicle_id FROM fleet_fuelings WHERE company_id = ? AND status = 'ativo' AND substr(date, 1, 7) = ?${vs}`).pluck().all(cid, month);
  for (const vid of vids) {
    const v = db.prepare('SELECT tank_liters FROM fleet_vehicles WHERE id = ?').get(vid);
    const fills = activeFills(vid);
    const inMonth = new Set(fills.filter((x) => x.date.startsWith(month)).map((x) => x.id));
    anomalias += consumption(fills, v?.tank_liters).fills.filter((x) => inMonth.has(x.id) && x.alerts.length).length;
  }
  return {
    combustivel_mes_cents: f.c, litros_mes_milli: f.l, abastecimentos_mes: f.n,
    pedagios_mes: tm.n, pedagios_mes_cents: tm.c,
    pedagios_repassar: tr.n, pedagios_repassar_cents: tr.c,
    anomalias,
  };
}
export const hasData = (cid) => !!(db.prepare('SELECT 1 FROM fleet_fuelings WHERE company_id = ? LIMIT 1').get(cid) || db.prepare('SELECT 1 FROM fleet_tolls WHERE company_id = ? LIMIT 1').get(cid));

export function meta(cid, actor) {
  viewer(actor);
  const hasHr = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'hr_employees'").get();
  return {
    fuels: FUELS, payments: PAYMENTS, who: WHO, charge: CHARGE, today: today(),
    can_edit: can(actor, 'frota.editar'), can_charge: can(actor, 'frota.editar') && can(actor, 'financeiro.editar'),
    tolerance: CONSUMPTION_TOLERANCE, min_segments: MIN_SEGMENTS,
    vehicles: keepInScope(cid, scopeOf(actor, cid), db.prepare("SELECT id, plate, brand, model, year, km, tank_liters FROM fleet_vehicles WHERE company_id = ? AND status NOT IN ('vendido','inativo') ORDER BY plate").all(cid), (v) => v.id),
    employees: hasHr ? db.prepare("SELECT id, name FROM hr_employees WHERE company_id = ? AND status = 'ativo' ORDER BY name").all(cid) : [],
    users: db.prepare('SELECT id, name FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(cid),
    fuel_columns: Object.fromEntries(Object.entries(FUEL_COLUMNS).map(([k, v]) => [k, v[0]])),
    toll_columns: Object.fromEntries(Object.entries(TOLL_COLUMNS).map(([k, v]) => [k, v[0]])),
  };
}

export function combustivelRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Combustível e pedágio:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMPORT, files: 1 } });
  // M07: funcionário restrito às suas unidades
  const one = (sql) => (c, id) => db.prepare(sql).pluck().get(id, c) ?? undefined;
  r.use('/abastecimentos/:id', scopeGuard(auth, one('SELECT vehicle_id FROM fleet_fuelings WHERE id = ? AND company_id = ?')));
  r.use('/pedagios/:id', scopeGuard(auth, one('SELECT vehicle_id FROM fleet_tolls WHERE id = ? AND company_id = ?')));
  r.use('/veiculos/:id', scopeGuard(auth, one('SELECT id FROM fleet_vehicles WHERE id = ? AND company_id = ?')));
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => { viewer(actor(req)); return companySummary(cid(req), scopeOf(actor(req), cid(req))); }));
  r.get('/abastecimentos', auth, wrap((req) => listFuel(cid(req), actor(req), { from: req.query.de, to: req.query.ate, q: String(req.query.q || ''), alert: String(req.query.alert || '') })));
  r.post('/abastecimentos', auth, wrap((req) => createFuel(cid(req), actor(req), b(req))));
  r.post('/abastecimentos/:id/cancelar', auth, wrap((req) => cancelFuel(cid(req), actor(req), req.params.id, b(req))));
  r.get('/veiculos/:id', auth, wrap((req) => vehicleFuel(cid(req), actor(req), req.params.id)));
  r.get('/pedagios', auth, wrap((req) => listTolls(cid(req), actor(req), { from: req.query.de, to: req.query.ate, q: String(req.query.q || ''), charge: String(req.query.charge || '') })));
  r.post('/pedagios', auth, wrap((req) => createToll(cid(req), actor(req), b(req))));
  r.get('/pedagios/:id', auth, wrap((req) => getToll(cid(req), actor(req), req.params.id)));
  r.put('/pedagios/:id/destino', auth, wrap((req) => setTollCharge(cid(req), actor(req), req.params.id, b(req))));
  r.post('/pedagios/:id/cancelar', auth, wrap((req) => cancelToll(cid(req), actor(req), req.params.id, b(req))));
  r.post('/pedagios/repassar', auth, wrap((req) => chargeTolls(cid(req), actor(req), b(req))));
  r.get('/importacoes', auth, wrap((req) => ({ list: unitScope(req.user, cid(req)) ? [] : listImports(cid(req), actor(req)) })));
  // a planilha do cartão/tag mistura carros de todas as unidades: restrito não importa
  r.post('/importar', auth, denyRestricted(auth, 'Funcionário restrito às suas unidades não importa planilhas (elas trazem carros de todas as unidades)'), upload.single('file'), wrap((req) => {
    if (!req.file) throw fail('SEM_ARQUIVO', 'Envie o arquivo (CSV ou XLSX)');
    return importFile(cid(req), actor(req), String(req.body?.kind || ''), req.file.buffer, req.file.originalname || '', { dryRun: req.body?.dry_run === '1', full_tank_default: req.body?.full_tank_default === '1' });
  }));
  return r;
}
