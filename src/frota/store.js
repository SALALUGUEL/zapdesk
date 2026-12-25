// ---------------------------------------------------------------------------
// Frota: veículos por placa, manutenções (revisões preventivas e corretivas),
// com quem está cada carro (saída/devolução), vencimentos (IPVA, licenciamento,
// seguro) e pendências. Documentação: docs/FROTA.md
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { isoDate, normPhone, digits } from '../core/validate.js';
import { readXlsx } from '../core/xlsx.js';
import { scopeOf, assertVehicleInScope, vehicleUnitFor } from '../core/escopo.js'; // M07: unidade do carro e funcionário restrito
import { publicar, contatoDe } from '../core/eventos.js'; // 106: webhooks de saída (nunca atrasa nem quebra)
import { pessoaCom229, pessoaComAlguma229 } from '../core/autor-229.js'; // 229 (P-228a); 231 (P-230a)

migration('030_frota', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS fleet_vehicles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    plate TEXT NOT NULL,
    brand TEXT, model TEXT, version TEXT, year INTEGER, color TEXT,
    renavam TEXT, chassis TEXT, category TEXT, unit TEXT,
    km INTEGER, km_at INTEGER,
    status TEXT NOT NULL DEFAULT 'disponivel',   -- disponivel | locado | reservado | manutencao | sinistrado (M10) | uso_interno | inativo | vendido
    rev_every_km INTEGER, rev_every_months INTEGER,
    last_rev_km INTEGER, last_rev_date TEXT,
    ipva_due TEXT, licensing_due TEXT, insurance_due TEXT,
    notes TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, plate)
  );
  CREATE TABLE IF NOT EXISTS fleet_services (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL REFERENCES fleet_vehicles(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                  -- revisao | preventiva | corretiva | pneus | funilaria | sinistro (M09) | outro
    status TEXT NOT NULL DEFAULT 'feita',-- agendada | feita | cancelada
    date TEXT NOT NULL, km INTEGER,
    description TEXT, cost_cents INTEGER,
    supplier_id INTEGER, supplier_name TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fleet_serv_vehicle ON fleet_services(vehicle_id, date);
  CREATE TABLE IF NOT EXISTS fleet_uses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL REFERENCES fleet_vehicles(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'locacao',-- locacao | reserva | uso_interno | substituto
    customer_id INTEGER, customer_name TEXT, doc TEXT, phone TEXT,
    start_date TEXT NOT NULL, end_date TEXT,
    returned_at TEXT, km_out INTEGER, km_in INTEGER,
    contract_ref TEXT, notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fleet_use_vehicle ON fleet_uses(vehicle_id, start_date);
  CREATE INDEX IF NOT EXISTS idx_fleet_use_open ON fleet_uses(company_id, returned_at);`);
});

export const STATUS = { disponivel: 'Disponível', locado: 'Locado', reservado: 'Reservado', manutencao: 'Em manutenção', sinistrado: 'Sinistrado', uso_interno: 'Uso interno', inativo: 'Inativo', vendido: 'Vendido' };
export const SERVICE_KINDS = { revisao: 'Revisão (preventiva do fabricante)', preventiva: 'Outra preventiva (óleo, filtros…)', corretiva: 'Corretiva (conserto)', pneus: 'Pneus / alinhamento', funilaria: 'Funilaria / pintura', sinistro: 'Sinistro (acidente)', outro: 'Outro' };
export const SERVICE_STATUS = { agendada: 'Agendada', feita: 'Feita', cancelada: 'Cancelada' };
export const USE_KINDS = { locacao: 'Locação', reserva: 'Reserva (ainda não saiu)', uso_interno: 'Uso interno', substituto: 'Carro reserva / substituto' };
/** Padrão de revisão quando o veículo não tem o seu. */
export const DEFAULT_REV = { km: 10000, months: 12 };
/** Antecedência dos avisos. */
export const WARN = { rev_km: 1000, rev_days: 15, doc_days: 30 };

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
export const normPlate = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const isPlate = (v) => /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(normPlate(v));
/** Número escrito do jeito brasileiro (12.345 / 12.345,6) ou como a planilha guarda (12345.6). */
const num = (v) => { const s = String(v).replace(/\s|km/gi, ''); if (s.includes(',')) return Number(s.replace(/\./g, '').replace(',', '.')); if (/^\d{1,3}(\.\d{3})+$/.test(s)) return Number(s.replace(/\./g, '')); return Number(s); };
const int = (v, max = 9_999_999) => { if (v === '' || v == null) return null; const n = Math.round(num(v)); return Number.isFinite(n) && n >= 0 && n <= max ? n : undefined; };
/** Valor em reais (1.234,56 / 1234,56 / 1234.56 / 1.234) → centavos; undefined se inválido. */
const cents = (v) => {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : undefined;
  const s = String(v).replace(/[R$\s]/g, '');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s);
  return Number.isFinite(n) && n >= 0 && n < 1e9 ? Math.round(n * 100) : undefined;
};
/** Data de hoje (AAAA-MM-DD) no horário de Cuiabá. */
export const today = (t = now()) => new Date((t - 4 * 3600) * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const addMonths = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const dateOrNull = (v, label) => { if (v === '' || v == null) return null; const d = isoDate(v); if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`); return d; };

const getVehicleRaw = (companyId, id) => {
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  return v;
};
// ---------------------------------------------------------------- pendências em lote (141)
// As pendências são calculadas carro a carro (alertsOf + extraAlerts). Nas listas (Frota, Manutenção, painel Comercial)
// isso virava dezenas de consultas por carro. Dentro de inAlertBatch(ids, fn), cada consulta "por carro" passa a ser
// UMA consulta para todos os carros da lista (batchRows/batchMemo) e o resultado é o mesmo, na mesma ordem
// (test/frente141-frota-pendencias-lote.test.js compara com e sem lote). Fora do lote (ficha de um carro, portais,
// avisos), tudo continua como antes: as funções devolvem null e cada módulo faz a consulta de sempre.
let alertBatch = null;
let batchingOn = true;
/** Liga/desliga o cálculo em lote (só para testes e medição). */
export const setAlertBatching = (on) => { batchingOn = !!on; };
export function inAlertBatch(ids, fn) {
  if (!batchingOn) return fn();
  const prev = alertBatch;
  const list = [...new Set(ids.map(Number))];
  alertBatch = { ids: new Set(list), json: JSON.stringify(list), cache: new Map(), t: now() };
  try { return fn(); } finally { alertBatch = prev; }
}
/** Lote ativo (ou null). t = instante único do lote. */
export const currentAlertBatch = () => alertBatch;
/** SQL dos ids do lote (um parâmetro só: o JSON da lista). */
export const BATCH_IDS = '(SELECT value FROM json_each(?))';
/** Map(chave → linhas) de uma consulta feita uma vez para o lote inteiro; null fora do lote. load(jsonIds, lote) → linhas. */
export function batchMap(key, load, by = 'vehicle_id') {
  const b = alertBatch; if (!b) return null;
  let m = b.cache.get(key);
  if (!m) {
    m = new Map();
    for (const r of load(b.json, b)) { const k = r[by]; const a = m.get(k); if (a) a.push(r); else m.set(k, [r]); }
    b.cache.set(key, m);
  }
  return m;
}
/** Linhas do carro (na ordem da consulta) ou null fora do lote / carro fora do lote. */
export function batchRows(key, vehicleId, load, by = 'vehicle_id') {
  if (!alertBatch?.ids.has(vehicleId)) return null;
  return batchMap(key, load, by).get(vehicleId) || [];
}
/** Valor calculado uma vez por lote (fora do lote, calcula sempre). */
export function batchMemo(key, fn) {
  const b = alertBatch; if (!b) return fn();
  if (!b.cache.has(key)) b.cache.set(key, fn());
  return b.cache.get(key);
}

const OPEN_USE_SQL = 'SELECT * FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL ORDER BY start_date DESC, id DESC LIMIT 1';
const openUse = (vehicleId) => {
  const rows = batchRows('open_use', vehicleId, (j) => db.prepare(`SELECT * FROM fleet_uses WHERE vehicle_id IN ${BATCH_IDS} AND returned_at IS NULL ORDER BY start_date DESC, id DESC`).all(j));
  return rows ? rows[0] : db.prepare(OPEN_USE_SQL).get(vehicleId);
};

// ---------------------------------------------------------------- pendências

/** 087 (src/frota/gestao.js): outras pendências do carro (preventiva por plano, documentos, chaves). fn(v, day, out) → lista de alertas. */
export const extraAlerts = [];

let depositTable = false;
const hasDepositTable = () => depositTable || (depositTable = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fleet_deposits'").get());

/** Próxima revisão e o que está vencendo neste veículo. */
export function alertsOf(v, day = today()) {
  const out = [];
  const everyKm = v.rev_every_km || DEFAULT_REV.km;
  const everyM = v.rev_every_months || DEFAULT_REV.months;
  let next = null;
  if (v.last_rev_km != null || v.last_rev_date) {
    next = {
      km: v.last_rev_km != null ? v.last_rev_km + everyKm : null,
      date: v.last_rev_date ? addMonths(v.last_rev_date, everyM) : null,
    };
    const kmLeft = next.km != null && v.km != null ? next.km - v.km : null;
    const daysLeft = next.date ? daysBetween(day, next.date) : null;
    if ((kmLeft != null && kmLeft <= WARN.rev_km) || (daysLeft != null && daysLeft <= WARN.rev_days)) {
      const late = (kmLeft != null && kmLeft < 0) || (daysLeft != null && daysLeft < 0);
      const parts = [kmLeft != null ? (kmLeft < 0 ? `passou ${(-kmLeft).toLocaleString('pt-BR')} km` : `faltam ${kmLeft.toLocaleString('pt-BR')} km`) : null,
        daysLeft != null ? (daysLeft < 0 ? `venceu há ${-daysLeft} dia(s)` : `em ${daysLeft} dia(s)`) : null].filter(Boolean);
      out.push({ kind: 'revisao', level: late ? 'vencido' : 'proximo', text: `Revisão ${late ? 'vencida' : 'chegando'} (${parts.join(', ')})` });
    }
  } else if (!['vendido', 'inativo'].includes(v.status)) {
    out.push({ kind: 'revisao', level: 'info', text: 'Sem revisão registrada: lance a última para o sistema calcular a próxima' });
  }
  for (const [k, label] of [['ipva_due', 'IPVA'], ['licensing_due', 'Licenciamento'], ['insurance_due', 'Seguro']]) {
    if (!v[k] || ['vendido', 'inativo'].includes(v.status)) continue;
    const left = daysBetween(day, v[k]);
    if (left <= WARN.doc_days) out.push({ kind: k, level: left < 0 ? 'vencido' : 'proximo', text: `${label} ${left < 0 ? `venceu há ${-left} dia(s)` : left === 0 ? 'vence hoje' : `vence em ${left} dia(s)`}` });
  }
  const use = v._use === undefined ? openUse(v.id) : v._use;
  if (use?.end_date && use.end_date < day && use.start_date <= day) {
    out.push({ kind: 'devolucao', level: 'vencido', text: `Devolução atrasada ${daysBetween(use.end_date, day)} dia(s) (${use.customer_name || 'sem nome'})` });
  }
  // caução no cartão (085, src/frota/caucao.js): autorização perto de expirar (48 h) ou expirada com o carro fora
  if (use?.id && hasDepositTable()) {
    const t = alertBatch ? alertBatch.t : Math.floor(Date.now() / 1000);
    const DEP_WHERE = "method = 'cartao' AND (status = 'expirada' OR (status = 'autorizada' AND expires_at IS NOT NULL AND expires_at <= ?))";
    const dm = alertBatch?.ids.has(v.id) ? batchMap('deposits', (j, b) => db.prepare(`SELECT use_id, status, expires_at FROM fleet_deposits WHERE use_id IN (SELECT id FROM fleet_uses WHERE vehicle_id IN ${BATCH_IDS}) AND ${DEP_WHERE} ORDER BY id DESC`).all(j, b.t + 48 * 3600), 'use_id') : null;
    const d = dm ? dm.get(use.id)?.[0] : db.prepare(`SELECT status, expires_at FROM fleet_deposits WHERE use_id = ? AND ${DEP_WHERE} ORDER BY id DESC LIMIT 1`).get(use.id, t + 48 * 3600);
    if (d) out.push({ kind: 'caucao', level: d.status === 'expirada' || d.expires_at < t ? 'vencido' : 'proximo', text: d.status === 'expirada' || d.expires_at < t ? 'Caução no cartão expirou com o carro fora' : 'Caução no cartão expira em menos de 48 h com o carro fora' });
  }
  for (const fn of extraAlerts) { try { out.push(...(fn(v, day, out) || [])); } catch (err) { console.error('Frota: alerta extra', err.message); } }
  return { next_revision: next, alerts: out };
}

// ---------------------------------------------------------------- veículos

const unitName = (id) => batchMemo(`unit:${id}`, () => db.prepare('SELECT name FROM units WHERE id = ?').pluck().get(id) || null);

function vehicleRow(v, day = today()) {
  const use = openUse(v.id);
  const a = alertsOf({ ...v, _use: use || null }, day);
  return {
    id: v.id, plate: v.plate, brand: v.brand, model: v.model, version: v.version, year: v.year, color: v.color, category: v.category, unit: v.unit,
    unit_id: v.unit_id ?? null, unit_name: v.unit_id ? unitName(v.unit_id) : null,
    km: v.km, km_at: v.km_at, status: v.status, status_label: STATUS[v.status] || v.status,
    with: use ? { id: use.id, kind: use.kind, customer_name: use.customer_name, start_date: use.start_date, end_date: use.end_date } : null,
    next_revision: a.next_revision, alerts: a.alerts,
    ipva_due: v.ipva_due, licensing_due: v.licensing_due, insurance_due: v.insurance_due,
  };
}

/** scope (M07): null = todos; lista de unit_ids = só carros dessas unidades (src/core/escopo.js). */
export function listVehicles(companyId, { q = '', status = '', alert = '', scope = null } = {}) {
  const like = `%${String(q).trim().toUpperCase()}%`;
  const plateQ = `%${normPlate(q)}%`;
  const rows = db.prepare(`SELECT * FROM fleet_vehicles WHERE company_id = ?
      AND (? = '' OR status = ?)
      AND (? = '%%' OR plate LIKE ? OR upper(COALESCE(brand,'') || ' ' || COALESCE(model,'') || ' ' || COALESCE(version,'')) LIKE ? OR upper(COALESCE(unit,'')) LIKE ? OR renavam LIKE ?)
    ORDER BY plate`).all(companyId, status, status, like, plateQ, like, like, like);
  const mine = scope ? rows.filter((v) => scope.includes(v.unit_id)) : rows;
  let list = inAlertBatch(mine.map((v) => v.id), () => mine.map((v) => vehicleRow(v))); // 141: pendências em lote
  if (alert === 'sim') list = list.filter((v) => v.alerts.some((a) => a.level !== 'info'));
  return list;
}

/** Contagem para o painel e para o selo do menu. */
export function fleetSummary(companyId, scope = null) {
  const list = listVehicles(companyId, { scope });
  const plates = new Set(list.map((v) => v.plate));
  const by = (s) => list.filter((v) => v.status === s).length;
  const flat = list.flatMap((v) => v.alerts.filter((a) => a.level !== 'info'));
  const finesSql = "FROM fleet_fines WHERE company_id = ? AND status IN ('recebida','aguardando_condutor','condutor_informado') AND indication_due IS NOT NULL AND indication_due <= ?";
  const finesArgs = [companyId, (() => { const d = new Date(`${today()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 7); return d.toISOString().slice(0, 10); })()];
  const fines = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fleet_fines'").get() ? 0
    : scope ? db.prepare(`SELECT plate ${finesSql}`).pluck().all(...finesArgs).filter((p) => plates.has(p)).length
      : db.prepare(`SELECT COUNT(*) ${finesSql}`).pluck().get(...finesArgs);
  return {
    multas_prazo: fines,
    total: list.filter((v) => !['vendido', 'inativo'].includes(v.status)).length,
    disponivel: by('disponivel'), locado: by('locado'), manutencao: by('manutencao'), reservado: by('reservado'), sinistrado: by('sinistrado'),
    pendencias: flat.length,
    revisoes: flat.filter((a) => a.kind === 'revisao').length,
    documentos: flat.filter((a) => ['ipva_due', 'licensing_due', 'insurance_due', 'documento'].includes(a.kind)).length,
    preventivas: flat.filter((a) => a.kind === 'preventiva').length, // 087: itens do plano de manutenção preventiva
    chaves: flat.filter((a) => a.kind === 'chave').length, // 087: chave retirada além do previsto
    devolucoes_atrasadas: flat.filter((a) => a.kind === 'devolucao').length,
  };
}

const VEHICLE_FIELDS = ['brand', 'model', 'version', 'color', 'renavam', 'chassis', 'category', 'unit', 'notes'];
/** 169 (src/frota/cadastro-locavia.js): campos extras do cadastro (CRLV, compra, venda). fn(b, cur) → { coluna: valor }. */
export const vehicleDataHooks = [];
/** 169: dados extras da saída/devolução (hora, combustível, autorização). fn(companyId, actor, useId, b, 'saida'|'devolucao', { statusBefore }). */
export const useHooks = [];
/** 169: conferência antes da saída/devolução (ex.: carro com restrição). fn(companyId, vehicleId, b, 'saida'|'devolucao') pode lançar erro. */
export const useGuards = [];

function vehicleData(b, cur = {}, actor = null) { // 199: actor vai para os ganchos (restrição por carteira no cliente reservado)
  const out = {};
  for (const k of VEHICLE_FIELDS) if (b[k] !== undefined) out[k] = txt(b[k], k === 'notes' ? 2000 : 120);
  if (b.year !== undefined) { const y = int(b.year, 2100); if (y === undefined || (y != null && y < 1950)) throw fail('ANO_INVALIDO', 'Ano inválido'); out.year = y; }
  if (b.km !== undefined) { const k = int(b.km); if (k === undefined) throw fail('KM_INVALIDO', 'Quilometragem inválida'); if (k !== cur.km) { out.km = k; out.km_at = now(); } }
  for (const k of ['rev_every_km', 'last_rev_km']) if (b[k] !== undefined) { const n = int(b[k]); if (n === undefined) throw fail('KM_INVALIDO', 'Quilometragem inválida'); out[k] = n; }
  if (b.rev_every_months !== undefined) { const n = int(b.rev_every_months, 120); if (n === undefined) throw fail('MESES_INVALIDO', 'Meses inválido'); out.rev_every_months = n; }
  for (const [k, label] of [['last_rev_date', 'Data da última revisão'], ['ipva_due', 'Vencimento do IPVA'], ['licensing_due', 'Vencimento do licenciamento'], ['insurance_due', 'Vencimento do seguro']]) {
    if (b[k] !== undefined) out[k] = dateOrNull(b[k], label);
  }
  if (b.status !== undefined) { if (!STATUS[b.status]) throw fail('STATUS_INVALIDO', 'Situação inválida'); out.status = b.status; }
  // rentabilidade (037): valor de compra, data de compra e custo fixo mensal (149: parcela, rastreador e outros — seguro e IPVA vêm dos documentos do carro)
  for (const [k, src, label] of [['purchase_cents', 'purchase', 'Valor de compra'], ['fixed_monthly_cents', 'fixed_monthly', 'Custo fixo mensal']]) {
    if (b[src] !== undefined) { const c = cents(b[src]); if (c === undefined) throw fail('VALOR_INVALIDO', `${label} inválido`); out[k] = c; }
  }
  if (b.purchase_date !== undefined) out.purchase_date = dateOrNull(b.purchase_date, 'Data de compra');
  // M12 (054): capacidade do tanque em litros (opcional; alerta de abastecimento acima do tanque)
  if (b.tank_liters !== undefined) { const n = int(b.tank_liters, 500); if (n === undefined || n === 0) throw fail('TANQUE_INVALIDO', 'Capacidade do tanque inválida (litros)'); out.tank_liters = n; }
  for (const fn of vehicleDataHooks) Object.assign(out, fn(b, cur, actor) || {}); // 169
  return out;
}

export function createVehicle(companyId, actor, b = {}) {
  pessoaCom229(actor, 'frota.editar', 'cadastra veículo'); // 229 (P-228a): antes só a rota conferia
  const plate = normPlate(b.plate);
  if (!isPlate(plate)) throw fail('PLACA_INVALIDA', 'Placa inválida (ex.: ABC1D23)');
  if (db.prepare('SELECT 1 FROM fleet_vehicles WHERE company_id = ? AND plate = ?').get(companyId, plate)) throw fail('PLACA_EXISTE', `A placa ${plate} já está cadastrada`, 409);
  const data = { status: 'disponivel', ...vehicleData(b, { company_id: companyId }, actor) };
  const unitId = vehicleUnitFor(companyId, actor, b.unit_id, { creating: true });
  if (unitId !== undefined) data.unit_id = unitId;
  const t = now();
  const cols = Object.keys(data);
  const id = Number(db.prepare(`INSERT INTO fleet_vehicles (company_id, plate, ${cols.join(', ')}, created_at, updated_at) VALUES (?, ?, ${cols.map(() => '?').join(', ')}, ?, ?)`)
    .run(companyId, plate, ...cols.map((k) => data[k]), t, t).lastInsertRowid);
  audit(companyId, { type: 'user', id: actor?.user?.id }, 'frota.veiculo_criado', 'fleet_vehicle', id, { plate, unit_id: data.unit_id ?? null });
  return vehicleDetail(companyId, id);
}

export function updateVehicle(companyId, actor, id, b = {}) {
  pessoaCom229(actor, 'frota.editar', 'altera veículo'); // 229 (P-228a): antes só a rota conferia
  const cur = getVehicleRaw(companyId, id);
  assertVehicleInScope(companyId, scopeOf(actor, companyId), cur.id);
  const data = vehicleData(b, cur, actor);
  const unitId = vehicleUnitFor(companyId, actor, b.unit_id);
  if (unitId !== undefined && unitId !== cur.unit_id) data.unit_id = unitId;
  if (b.plate !== undefined) {
    const p = normPlate(b.plate);
    if (!isPlate(p)) throw fail('PLACA_INVALIDA', 'Placa inválida (ex.: ABC1D23)');
    if (p !== cur.plate && db.prepare('SELECT 1 FROM fleet_vehicles WHERE company_id = ? AND plate = ?').get(companyId, p)) throw fail('PLACA_EXISTE', `A placa ${p} já está cadastrada`, 409);
    data.plate = p;
  }
  if (Object.keys(data).length) {
    db.prepare(`UPDATE fleet_vehicles SET ${Object.keys(data).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(data), now(), cur.id);
    audit(companyId, { type: 'user', id: actor?.user?.id }, 'frota.veiculo_editado', 'fleet_vehicle', cur.id, { campos: Object.keys(data), ...('unit_id' in data ? { unidade_antes: cur.unit_id ?? null, unidade: data.unit_id } : {}) });
  }
  return vehicleDetail(companyId, cur.id);
}

export function vehicleDetail(companyId, id) {
  const v = getVehicleRaw(companyId, id);
  const services = db.prepare(`SELECT s.*, u.name AS created_by_name FROM fleet_services s LEFT JOIN users u ON u.id = s.created_by
    WHERE s.vehicle_id = ? ORDER BY s.date DESC, s.id DESC LIMIT 200`).all(v.id);
  const uses = db.prepare(`SELECT f.*, u.name AS created_by_name, rr.code AS reservation_code, ct.number AS contract_number FROM fleet_uses f LEFT JOIN users u ON u.id = f.created_by
    LEFT JOIN reservation_requests rr ON rr.id = f.reservation_id LEFT JOIN contracts ct ON ct.id = f.contract_id
    WHERE f.vehicle_id = ? ORDER BY f.start_date DESC, f.id DESC LIMIT 100`).all(v.id);
  // o que chegou por outros caminhos com esta placa: solicitações do site e agendamentos do robô
  const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  const requests = has('portal_requests') ? db.prepare(`SELECT id, protocol, type, status, summary, created_at FROM portal_requests
    WHERE company_id = ? AND upper(replace(replace(COALESCE(plate,''),'-',''),' ','')) = ? ORDER BY created_at DESC LIMIT 30`).all(companyId, v.plate) : [];
  const maint = has('maintenance_requests') && companyId === 1 ? db.prepare(`SELECT id, protocol, category, problem, km, created_at FROM maintenance_requests
    WHERE upper(replace(replace(COALESCE(plate,''),'-',''),' ','')) = ? ORDER BY created_at DESC LIMIT 30`).all(v.plate) : [];
  const total = db.prepare("SELECT COALESCE(SUM(cost_cents), 0) FROM fleet_services WHERE vehicle_id = ? AND status = 'feita'").pluck().get(v.id);
  return {
    ...v, ...vehicleRow(v), notes: v.notes, renavam: v.renavam, chassis: v.chassis,
    rev_every_km: v.rev_every_km, rev_every_months: v.rev_every_months, last_rev_km: v.last_rev_km, last_rev_date: v.last_rev_date,
    services: services.map((s) => ({ ...s, kind_label: SERVICE_KINDS[s.kind] || s.kind, status_label: SERVICE_STATUS[s.status] || s.status })),
    uses: uses.map((u) => ({ ...u, kind_label: USE_KINDS[u.kind] || u.kind })),
    requests, maintenance_requests: maint, cost_total_cents: total,
    fines: has('fleet_fines') ? db.prepare('SELECT id, ait, infraction_date, description, amount_cents, status FROM fleet_fines WHERE company_id = ? AND plate = ? ORDER BY infraction_date DESC LIMIT 50').all(companyId, v.plate) : [],
  };
}

/** Atualiza o km do veículo só se o novo for maior (lançamentos antigos não voltam o hodômetro). */
export function bumpKm(v, km) {
  if (km == null || (v.km != null && km <= v.km)) return;
  db.prepare('UPDATE fleet_vehicles SET km = ?, km_at = ?, updated_at = ? WHERE id = ?').run(km, now(), now(), v.id);
}

// ---------------------------------------------------------------- manutenções

function serviceData(b, cur = {}) {
  const out = {};
  if (b.kind !== undefined || !cur.kind) { const k = b.kind || cur.kind; if (!SERVICE_KINDS[k]) throw fail('TIPO_INVALIDO', 'Escolha o tipo de manutenção'); out.kind = k; }
  if (b.status !== undefined || !cur.status) { const s = b.status || cur.status || 'feita'; if (!SERVICE_STATUS[s]) throw fail('STATUS_INVALIDO', 'Situação inválida'); out.status = s; }
  if (b.date !== undefined || !cur.date) { const d = isoDate(b.date ?? cur.date); if (!d) throw fail('DATA_INVALIDA', 'Informe a data'); out.date = d; }
  if (b.km !== undefined) { const k = int(b.km); if (k === undefined) throw fail('KM_INVALIDO', 'Quilometragem inválida'); out.km = k; }
  if (b.cost !== undefined) { const c = cents(b.cost); if (c === undefined) throw fail('VALOR_INVALIDO', 'Valor inválido'); out.cost_cents = c; }
  if (b.description !== undefined) out.description = txt(b.description, 2000);
  if (b.supplier_name !== undefined) out.supplier_name = txt(b.supplier_name, 160);
  if (b.supplier_id !== undefined) out.supplier_id = Number(b.supplier_id) || null;
  return out;
}

/** Revisão feita = passa a ser a "última revisão" do veículo (se for mais nova que a registrada). */
export function applyRevision(v, s) {
  if (s.kind !== 'revisao' || s.status !== 'feita') return;
  if (v.last_rev_date && s.date < v.last_rev_date) return;
  db.prepare('UPDATE fleet_vehicles SET last_rev_date = ?, last_rev_km = COALESCE(?, last_rev_km), updated_at = ? WHERE id = ?').run(s.date, s.km, now(), v.id);
}

export function addService(companyId, actor, vehicleId, b = {}) {
  pessoaComAlguma229(actor, ['frota.editar', 'manutencao.editar'], 'registra manutenção'); // 229 (P-228a): antes só a rota conferia. 231 (P-230a): a rota da Frota (frota.editar) ou a conclusão da OS (manutencao.editar)
  const v = getVehicleRaw(companyId, vehicleId);
  const data = serviceData(b);
  const t = now();
  const cols = Object.keys(data);
  const id = Number(db.prepare(`INSERT INTO fleet_services (company_id, vehicle_id, ${cols.join(', ')}, created_by, created_at, updated_at) VALUES (?, ?, ${cols.map(() => '?').join(', ')}, ?, ?, ?)`)
    .run(companyId, v.id, ...cols.map((k) => data[k]), actor?.user?.id || null, t, t).lastInsertRowid);
  const s = db.prepare('SELECT * FROM fleet_services WHERE id = ?').get(id);
  if (s.status === 'feita') { bumpKm(v, s.km); applyRevision(getVehicleRaw(companyId, v.id), s); }
  if (b.set_status && STATUS[b.set_status]) db.prepare('UPDATE fleet_vehicles SET status = ?, updated_at = ? WHERE id = ?').run(b.set_status, t, v.id);
  audit(companyId, { type: 'user', id: actor?.user?.id }, 'frota.manutencao', 'fleet_vehicle', v.id, { kind: s.kind, status: s.status });
  return vehicleDetail(companyId, v.id);
}

export function updateService(companyId, actor, serviceId, b = {}) {
  pessoaCom229(actor, 'frota.editar', 'altera manutenção'); // 229 (P-228a): antes só a rota conferia
  const s = db.prepare('SELECT * FROM fleet_services WHERE id = ? AND company_id = ?').get(Number(serviceId), companyId);
  if (!s) throw fail('NAO_ENCONTRADO', 'Manutenção não encontrada', 404);
  const data = serviceData(b, s);
  db.prepare(`UPDATE fleet_services SET ${Object.keys(data).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(data), now(), s.id);
  const fresh = db.prepare('SELECT * FROM fleet_services WHERE id = ?').get(s.id);
  const v = getVehicleRaw(companyId, s.vehicle_id);
  if (fresh.status === 'feita') { bumpKm(v, fresh.km); applyRevision(getVehicleRaw(companyId, v.id), fresh); }
  audit(companyId, { type: 'user', id: actor?.user?.id }, 'frota.manutencao_editada', 'fleet_vehicle', v.id, { service: s.id, status: fresh.status });
  return vehicleDetail(companyId, v.id);
}

// ---------------------------------------------------------------- saída e devolução

/** Registra com quem o carro está (saída). A rota usa checkout.js (vínculo com reserva/contrato, migração 070), que chama esta. */
/** 109: evento veiculo.retirado de uma saída (não vale para a "reserva de carro"). Nunca lança. */
export function publicarRetirada(companyId, useId) {
  publicar(companyId, 'veiculo.retirado', () => {
    const u = db.prepare('SELECT * FROM fleet_uses WHERE id = ? AND company_id = ?').get(Number(useId), companyId);
    if (!u || u.kind === 'reserva') return null;
    const v = db.prepare('SELECT id, plate FROM fleet_vehicles WHERE id = ?').get(u.vehicle_id);
    return {
      dados: { veiculo_id: u.vehicle_id, placa: v?.plate || null, saida_id: u.id, tipo: u.kind, saida_em: u.start_date, devolucao_prevista: u.end_date || null, km_saida: u.km_out ?? null,
        reserva_id: u.reservation_id ?? null, contrato_id: u.contract_id ?? null },
      contato: u.kind === 'uso_interno' ? null : contatoDe(u.customer_name, u.phone),
    };
  });
}

/** Saída do carro. opts.semEvento: quem chama publica o veiculo.retirado depois (ex.: saída ligada à reserva). */
export function startUse(companyId, actor, vehicleId, b = {}, opts = {}) {
  pessoaComAlguma229(actor, ['frota.editar', 'fleet.editar'], 'registra a saída do carro'); // 229 (P-228a): antes só a rota conferia. 231 (P-230a): a saída pela Frota (frota.editar) ou pelo Contrato Master (fleet.editar)
  const v = getVehicleRaw(companyId, vehicleId);
  for (const fn of useGuards) fn(companyId, v.id, b, 'saida'); // 169: restrição do carro, hora e autorização válidas
  const kind = USE_KINDS[b.kind] ? b.kind : 'locacao';
  const start = isoDate(b.start_date) || today();
  const end = b.end_date ? dateOrNull(b.end_date, 'Devolução prevista') : null;
  if (end && end < start) throw fail('DATA_INVALIDA', 'A devolução prevista é antes da saída');
  const name = txt(b.customer_name, 160);
  if (!name && kind !== 'uso_interno') throw fail('NOME_OBRIGATORIO', 'Informe com quem o carro está (cliente ou responsável)');
  const cur = openUse(v.id);
  if (cur && kind !== 'reserva' && cur.kind !== 'reserva') throw fail('JA_EM_USO', `Este carro já está com ${cur.customer_name || 'alguém'} desde ${cur.start_date.split('-').reverse().join('/')}. Registre a devolução antes.`, 409);
  const kmOut = b.km_out !== undefined && b.km_out !== '' ? int(b.km_out) : v.km;
  if (kmOut === undefined) throw fail('KM_INVALIDO', 'Quilometragem inválida');
  const amount = cents(b.amount);
  if (amount === undefined) throw fail('VALOR_INVALIDO', 'Valor da locação inválido');
  const doc = digits(b.doc).slice(0, 14) || null;
  const customerId = Number(b.customer_id) || (doc ? db.prepare('SELECT id FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL').pluck().get(companyId, doc) : null) || null;
  const t = now();
  const id = Number(db.prepare(`INSERT INTO fleet_uses (company_id, vehicle_id, kind, customer_id, customer_name, doc, phone, start_date, end_date, km_out, contract_ref, notes, amount_cents, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(companyId, v.id, kind, customerId, name, doc, normPhone(b.phone) || null, start, end, kmOut, txt(b.contract_ref, 60), txt(b.notes, 1000), amount, actor?.user?.id || null, t, t).lastInsertRowid);
  bumpKm(v, kmOut);
  if (kind !== 'reserva') {
    // a reserva que existia para este carro vira esta saída
    db.prepare("UPDATE fleet_uses SET returned_at = ?, notes = trim(COALESCE(notes, '') || char(10) || 'Reserva convertida em saída.'), updated_at = ? WHERE vehicle_id = ? AND kind = 'reserva' AND returned_at IS NULL AND id <> ?").run(start, t, v.id, id);
  }
  const st = { locacao: 'locado', substituto: 'locado', uso_interno: 'uso_interno', reserva: 'reservado' }[kind];
  const fresh = getVehicleRaw(companyId, v.id);
  const nextStatus = kind === 'reserva' || start > today() ? (fresh.status === 'disponivel' ? 'reservado' : fresh.status) : st;
  db.prepare('UPDATE fleet_vehicles SET status = ?, updated_at = ? WHERE id = ?').run(nextStatus, t, v.id);
  for (const fn of useHooks) fn(companyId, actor, id, b, 'saida', { statusBefore: v.status }); // 169: hora, combustível e autorização da saída
  audit(companyId, { type: 'user', id: actor?.user?.id }, 'frota.saida', 'fleet_vehicle', v.id, { use: id, kind });
  if (!opts.semEvento) publicarRetirada(companyId, id); // 109: webhooks de saída
  return vehicleDetail(companyId, v.id);
}

/** Devolução: fecha o uso em aberto, anota o km e libera o carro. */
export function endUse(companyId, actor, useId, b = {}) {
  pessoaComAlguma229(actor, ['frota.editar', 'fleet.editar', 'fleet.encerrar'], 'registra a devolução do carro'); // 229 (P-228a): antes só a rota conferia. 231 (P-230a): a devolução pela Frota (frota.editar) ou pelo Contrato Master: movimentar/substituir (fleet.editar) e encerrar (fleet.encerrar)
  const u = db.prepare('SELECT * FROM fleet_uses WHERE id = ? AND company_id = ?').get(Number(useId), companyId);
  if (!u) throw fail('NAO_ENCONTRADO', 'Registro não encontrado', 404);
  if (u.returned_at) throw fail('JA_DEVOLVIDO', 'Este carro já foi devolvido');
  const v = getVehicleRaw(companyId, u.vehicle_id);
  for (const fn of useGuards) fn(companyId, v.id, b, 'devolucao'); // 169: hora e combustível válidos
  const day = isoDate(b.returned_at) || today();
  if (day < u.start_date) throw fail('DATA_INVALIDA', 'A devolução é antes da saída');
  const kmIn = b.km_in !== undefined && b.km_in !== '' ? int(b.km_in) : null;
  if (kmIn === undefined) throw fail('KM_INVALIDO', 'Quilometragem inválida');
  if (kmIn != null && u.km_out != null && kmIn < u.km_out) throw fail('KM_INVALIDO', `O km da devolução (${kmIn}) é menor que o da saída (${u.km_out})`);
  const t = now();
  const notes = txt(b.notes, 1000);
  const amount = cents(b.amount);
  if (amount === undefined) throw fail('VALOR_INVALIDO', 'Valor da locação inválido');
  if (amount != null) db.prepare('UPDATE fleet_uses SET amount_cents = ? WHERE id = ?').run(amount, u.id);
  db.prepare('UPDATE fleet_uses SET returned_at = ?, km_in = ?, notes = CASE WHEN ? IS NULL THEN notes ELSE trim(COALESCE(notes, \'\') || char(10) || ?) END, updated_at = ? WHERE id = ?')
    .run(day, kmIn, notes, `Devolução: ${notes}`, t, u.id);
  bumpKm(v, kmIn);
  const next = ['manutencao', 'disponivel'].includes(b.set_status) ? b.set_status : 'disponivel';
  db.prepare('UPDATE fleet_vehicles SET status = ?, updated_at = ? WHERE id = ?').run(next, t, v.id);
  for (const fn of useHooks) fn(companyId, actor, u.id, b, 'devolucao', { statusBefore: v.status }); // 169: hora e combustível da devolução
  audit(companyId, { type: 'user', id: actor?.user?.id }, 'frota.devolucao', 'fleet_vehicle', v.id, { use: u.id });
  publicar(companyId, 'veiculo.devolvido', () => ({
    dados: { veiculo_id: v.id, placa: v.plate, saida_id: u.id, tipo: u.kind, saida_em: u.start_date, devolvido_em: day, km_saida: u.km_out ?? null, km_devolucao: kmIn ?? null,
      reserva_id: u.reservation_id ?? null, contrato_id: u.contract_id ?? null, situacao_carro: next },
    contato: u.kind === 'uso_interno' ? null : contatoDe(u.customer_name, u.phone),
  }));
  return vehicleDetail(companyId, v.id);
}

// ---------------------------------------------------------------- agenda

/** Saídas, devoluções previstas e manutenções agendadas entre duas datas. */
export function agenda(companyId, { from, days = 30 } = {}) {
  const a = isoDate(from) || today();
  const b = addDays(a, Math.min(120, Math.max(1, Number(days) || 30)));
  const p = { cid: companyId, a, b, day: today() };
  const items = [
    ...db.prepare(`SELECT 'saida' AS kind, u.start_date AS date, u.id, u.kind AS use_kind, u.customer_name AS who, v.id AS vehicle_id, v.plate, v.brand, v.model
      FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id WHERE u.company_id = @cid AND u.start_date >= @a AND u.start_date < @b`).all(p),
    ...db.prepare(`SELECT 'devolucao' AS kind, u.end_date AS date, u.id, u.kind AS use_kind, u.customer_name AS who, v.id AS vehicle_id, v.plate, v.brand, v.model
      FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id WHERE u.company_id = @cid AND u.returned_at IS NULL AND u.end_date IS NOT NULL
      AND ((u.end_date >= @a AND u.end_date < @b) OR u.end_date < @day)`).all(p),
    ...db.prepare(`SELECT 'manutencao' AS kind, s.date, s.id, s.kind AS service_kind, COALESCE(s.supplier_name, s.description) AS who, v.id AS vehicle_id, v.plate, v.brand, v.model
      FROM fleet_services s JOIN fleet_vehicles v ON v.id = s.vehicle_id WHERE s.company_id = @cid AND s.status = 'agendada'
      AND ((s.date >= @a AND s.date < @b) OR s.date < @day)`).all(p),
  ].map((x) => ({ ...x, late: x.date < p.day && x.kind !== 'saida', label: x.kind === 'manutencao' ? SERVICE_KINDS[x.service_kind] : USE_KINDS[x.use_kind] }))
    .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.plate < y.plate ? -1 : 1));
  return { from: a, to: b, items };
}

// ---------------------------------------------------------------- importar planilha

const norm = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const COLUMNS = {
  plate: ['placa', 'placa veiculo', 'placa do veiculo'],
  brand: ['marca', 'fabricante', 'montadora'],
  model: ['modelo', 'veiculo', 'descricao', 'modelo veiculo'],
  version: ['versao'],
  year: ['ano modelo', 'ano mod', 'ano', 'ano fabricacao', 'ano fab', 'ano fab mod'],
  color: ['cor'],
  renavam: ['renavam'],
  chassis: ['chassi', 'chassis'],
  km: ['km', 'km atual', 'quilometragem', 'hodometro', 'odometro', 'km rodado'],
  category: ['categoria', 'grupo', 'classe'],
  unit: ['filial', 'unidade', 'loja', 'local', 'patio'],
  status: ['situacao', 'status'],
  ipva_due: ['vencimento ipva', 'venc ipva', 'ipva'],
  licensing_due: ['vencimento licenciamento', 'licenciamento', 'venc licenciamento', 'crlv'],
};
const STATUS_WORDS = [[/vend/, 'vendido'], [/sinistr/, 'sinistrado'], [/inativ|baixad/, 'inativo'], [/manut|oficina/, 'manutencao'], [/locad|alugad|em uso|contrato/, 'locado'], [/reserv/, 'reservado'], [/dispon|livre|patio/, 'disponivel']];

function excelDate(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (Number.isFinite(n) && n > 20000 && n < 80000) return new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10);
  return isoDate(String(v).slice(0, 10));
}

/** Lê a planilha de veículos exportada do sistema (colunas pelo título) e cadastra/completa por placa. */
// 127: limite = limiteDoPlano(empresa, 'vehicles') de src/licenciamento-regras.js (null = sem limite: nada muda). Conta cada carro
// que passa a operar (novo, ou vendido/inativo que volta) para não passar do limite no meio da planilha.
export function importVehicles(companyId, actor, buf, { dryRun = false, limite = null } = {}) {
  pessoaCom229(actor, 'frota.editar', 'importa a planilha da frota'); // 229 (P-228a): antes só a rota conferia
  const rows = readXlsx(buf);
  let start = -1, map = {};
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const h = (rows[i] || []).map(norm);
    const m = {};
    for (const [k, names] of Object.entries(COLUMNS)) { const idx = h.findIndex((x) => names.includes(x)); if (idx >= 0 && !Object.values(m).includes(idx)) m[k] = idx; }
    if (m.plate !== undefined) { start = i + 1; map = m; break; }
  }
  if (start < 0) throw fail('PLANILHA_SEM_PLACA', 'Não achei a coluna "Placa" na planilha. Exporte a listagem de veículos em Excel (.xlsx) com o título das colunas na primeira linha.');
  const res = { lidas: 0, novos: 0, atualizados: 0, sem_placa: 0, ignorados: [], colunas: Object.keys(map) };
  const lim = { livres: limite ? limite.livres : Infinity, acima: 0, recusados: 0 }; // 127
  const conta = (status) => !['vendido', 'inativo'].includes(status); // mesma regra de usage() do licenciamento
  const cabe = () => { if (lim.livres > 0) { lim.livres -= 1; return true; } if (limite?.mode === 'bloquear') { lim.recusados += 1; return false; } lim.acima += 1; return true; };
  const t = now();
  const run = db.transaction(() => {
    for (const r of rows.slice(start)) {
      const cell = (k) => (map[k] === undefined ? null : r[map[k]]);
      if (!r || r.every((c) => c == null || String(c).trim() === '')) continue;
      res.lidas += 1;
      const plate = normPlate(cell('plate'));
      if (!isPlate(plate)) { res.sem_placa += 1; if (res.ignorados.length < 20) res.ignorados.push(String(cell('plate') || '(vazia)')); continue; }
      const st = norm(cell('status'));
      const data = {
        brand: txt(cell('brand'), 60), model: txt(cell('model'), 120), version: txt(cell('version'), 120), color: txt(cell('color'), 40),
        renavam: txt(digits(cell('renavam')), 20), chassis: txt(String(cell('chassis') || '').toUpperCase(), 30), category: txt(cell('category'), 60), unit: txt(cell('unit'), 80),
        year: (() => { const m = /(19|20)\d{2}(?!.*(19|20)\d{2})/.exec(String(cell('year') || '')); return m ? Number(m[0]) : null; })(),
        km: int(cell('km')) ?? null,
        ipva_due: excelDate(cell('ipva_due')), licensing_due: excelDate(cell('licensing_due')),
        status: st ? (STATUS_WORDS.find(([re]) => re.test(st))?.[1] || null) : null,
      };
      const cur = db.prepare('SELECT * FROM fleet_vehicles WHERE company_id = ? AND plate = ?').get(companyId, plate);
      if (!cur) {
        if (limite && conta(data.status || 'disponivel') && !cabe()) { if (res.ignorados.length < 20) res.ignorados.push(`${plate} (limite do plano)`); continue; } // 127
        res.novos += 1;
        if (dryRun) continue;
        db.prepare(`INSERT INTO fleet_vehicles (company_id, plate, brand, model, version, year, color, renavam, chassis, category, unit, km, km_at, status, ipva_due, licensing_due, notes, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(companyId, plate, data.brand, data.model, data.version, data.year, data.color, data.renavam, data.chassis,
          data.category, data.unit, data.km, data.km != null ? t : null, data.status || 'disponivel', data.ipva_due, data.licensing_due, `Importado da planilha em ${today().split('-').reverse().join('/')}.`, t, t);
      } else {
        // completa o que está vazio; km só sobe; situação vem da planilha (é o sistema de locação que sabe quem está com o carro)
        const set = {};
        for (const k of ['brand', 'model', 'version', 'year', 'color', 'renavam', 'chassis', 'category', 'unit', 'ipva_due', 'licensing_due']) if (data[k] != null && (cur[k] == null || cur[k] === '')) set[k] = data[k];
        if (data.km != null && (cur.km == null || data.km > cur.km)) { set.km = data.km; set.km_at = t; }
        if (data.status && data.status !== cur.status && !(cur.status === 'manutencao' && data.status === 'disponivel')) set.status = data.status;
        if (limite && set.status && !conta(cur.status) && conta(set.status) && !cabe()) delete set.status; // 127: carro que voltaria a operar acima do limite fica como estava
        if (!Object.keys(set).length) continue;
        res.atualizados += 1;
        if (dryRun) continue;
        db.prepare(`UPDATE fleet_vehicles SET ${Object.keys(set).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(set), t, cur.id);
      }
    }
  });
  run();
  if (limite && (lim.acima || lim.recusados)) Object.assign(res, { limite_acima: lim.acima, limite_recusados: lim.recusados }); // 127 (a rota monta o aviso)
  if (!dryRun) audit(companyId, { type: 'user', id: actor?.user?.id }, 'frota.importacao', 'fleet_vehicle', null, { novos: res.novos, atualizados: res.atualizados });
  return res;
}
