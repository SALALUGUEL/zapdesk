// ---------------------------------------------------------------------------
// Frota › 📢 Recall (frente SAL FLEET, migração 101_frota_recall).
//  - Cadastro MANUAL da campanha de recall (a empresa copia do aviso do fabricante / Procon / Senacon):
//    fabricante (marca), modelo (parte do nome), ano de/até, lista de chassis ou faixas (prefixos), código da
//    campanha, defeito, risco, solução, fonte (link do aviso oficial) e data de início.
//  - Ao salvar, os carros da frota que se encaixam entram na campanha como "pendente". Quando há lista de chassis,
//    só entram os carros cujo chassi está na lista (ou começa por um prefixo dela); sem lista, vale marca + modelo + ano.
//    "Procurar carros de novo" acrescenta os novos que se encaixam (nunca tira). Dá para incluir um carro à mão.
//  - Situação por carro: pendente → agendado → feito (data, km, concessionária, protocolo) ou "não se aplica" (motivo).
//  - Pendência do carro (aba ⚠️): recall pendente ou agendado em campanha ativa.
//  - Nenhuma consulta automática a fabricante ou governo (não há integração contratada): o cadastro é manual.
// Permissões: frota.ver (ver) e frota.editar (alterar). Só pessoas alteram. Escopo de unidade (M07).
// Documentação: docs/FROTA.md › "Recall".
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit, companyOf } from '../core/tenancy.js';
import { isoDate } from '../core/validate.js';
import { can, requirePerm, PermissionError } from '../core/permissions.js';
import { scopeOf, assertVehicleInScope, visibleVehicleIds, scopeGuard } from '../core/escopo.js';
import * as f from './store.js';

migration('101_frota_recall', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS fleet_recalls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    campaign_code TEXT,
    brand TEXT NOT NULL, model TEXT, year_from INTEGER, year_to INTEGER,
    chassis_list TEXT,                         -- chassis completos ou prefixos, um por linha (vazio = marca/modelo/ano)
    defect TEXT, risk TEXT, remedy TEXT, source TEXT,
    start_date TEXT,
    status TEXT NOT NULL DEFAULT 'ativa',      -- ativa | encerrada
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_recalls_company ON fleet_recalls(company_id, status);
  CREATE TABLE IF NOT EXISTS fleet_recall_vehicles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    recall_id INTEGER NOT NULL REFERENCES fleet_recalls(id),
    vehicle_id INTEGER NOT NULL REFERENCES fleet_vehicles(id),
    status TEXT NOT NULL DEFAULT 'pendente',   -- pendente | agendado | feito | nao_aplica
    matched_by TEXT NOT NULL DEFAULT 'auto',   -- auto | manual
    scheduled_date TEXT, done_date TEXT, done_km INTEGER, dealer TEXT, protocol TEXT, note TEXT,
    updated_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (recall_id, vehicle_id)
  );
  CREATE INDEX IF NOT EXISTS idx_recall_veh ON fleet_recall_vehicles(vehicle_id, status);`);
});

export const RECALL_STATUS = { ativa: 'Ativa', encerrada: 'Encerrada' };
export const CAR_STATUS = { pendente: 'Pendente', agendado: 'Agendado', feito: 'Feito', nao_aplica: 'Não se aplica' };

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 3000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const norm = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const year = (v, label) => { if (v === '' || v == null) return null; const n = Number(v); if (!Number.isInteger(n) || n < 1950 || n > 2100) throw fail('ANO_INVALIDO', `${label}: ano inválido`); return n; };
const dateOr = (v, label, fb = null) => { if (v === '' || v == null) return fb; const d = isoDate(v); if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`); return d; };
const chassisNorm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function editor(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe alteram os recalls (o Lion apenas consulta)');
  requirePerm(actor, 'frota.editar');
  return actor.user;
}
function viewer(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe veem os recalls');
  requirePerm(actor, 'frota.ver');
  return actor.user;
}
const who = (u) => ({ type: 'user', id: u.id });
function recallOf(cid, id) {
  const r = db.prepare('SELECT * FROM fleet_recalls WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw fail('NAO_ENCONTRADO', 'Campanha de recall não encontrada', 404);
  return r;
}

/** Lista de chassis/prefixos (um por linha, vírgula ou espaço). */
export const chassisOf = (r) => String(r.chassis_list || '').split(/[\s,;]+/).map(chassisNorm).filter((x) => x.length >= 3);

/** O carro se encaixa na campanha? */
export function matches(r, v) {
  const list = chassisOf(r);
  if (list.length) {
    const c = chassisNorm(v.chassis);
    return !!c && list.some((p) => c === p || c.startsWith(p));
  }
  if (!r.brand || !norm(v.brand).includes(norm(r.brand))) return false;
  if (r.model && !norm([v.model, v.version].filter(Boolean).join(' ')).includes(norm(r.model))) return false;
  if ((r.year_from || r.year_to) && !v.year) return false;
  if (r.year_from && v.year < r.year_from) return false;
  if (r.year_to && v.year > r.year_to) return false;
  return true;
}

/** Acrescenta os carros que se encaixam (nunca tira os que já estão). Devolve quantos entraram. */
function syncVehicles(cid, r, userId) {
  if (r.status !== 'ativa') return 0;
  const have = new Set(db.prepare('SELECT vehicle_id FROM fleet_recall_vehicles WHERE recall_id = ?').pluck().all(r.id));
  const t = now(); let added = 0;
  for (const v of db.prepare("SELECT * FROM fleet_vehicles WHERE company_id = ? AND status NOT IN ('vendido', 'inativo')").all(cid)) {
    if (have.has(v.id) || !matches(r, v)) continue;
    db.prepare("INSERT INTO fleet_recall_vehicles (company_id, recall_id, vehicle_id, status, matched_by, updated_by, created_at, updated_at) VALUES (?, ?, ?, 'pendente', 'auto', ?, ?, ?)").run(cid, r.id, v.id, userId, t, t);
    added += 1;
  }
  return added;
}

function recallData(b, cur = {}) {
  const pick = (k, max) => (b[k] !== undefined ? txt(b[k], max) : cur[k] ?? null);
  const title = pick('title', 200);
  if (!title) throw fail('TITULO_OBRIGATORIO', 'Dê um título à campanha (ex.: Recall airbag do passageiro)');
  const brand = pick('brand', 60);
  if (!brand) throw fail('MARCA_OBRIGATORIA', 'Informe o fabricante (marca) da campanha');
  const yf = b.year_from !== undefined ? year(b.year_from, 'Ano inicial') : cur.year_from ?? null;
  const yt = b.year_to !== undefined ? year(b.year_to, 'Ano final') : cur.year_to ?? null;
  if (yf && yt && yt < yf) throw fail('ANO_INVALIDO', 'O ano final é antes do inicial');
  const lt = (k) => (b[k] !== undefined ? longTxt(b[k], k === 'chassis_list' ? 20000 : 3000) : cur[k] ?? null);
  const source = pick('source', 500);
  if (source && !/^https?:\/\//i.test(source) && source.length < 4) throw fail('FONTE_INVALIDA', 'Fonte inválida');
  return {
    title, brand, model: pick('model', 80), campaign_code: pick('campaign_code', 80), year_from: yf, year_to: yt,
    chassis_list: lt('chassis_list'), defect: lt('defect'), risk: lt('risk'), remedy: lt('remedy'), source,
    start_date: b.start_date !== undefined ? dateOr(b.start_date, 'Início da campanha') : cur.start_date ?? null,
  };
}

export function saveRecall(cid, actor, id, b = {}) {
  const u = editor(actor);
  const t = now();
  let rid = Number(id) || null;
  if (rid) {
    const cur = recallOf(cid, rid);
    const x = recallData(b, cur);
    const status = b.status && RECALL_STATUS[b.status] ? b.status : cur.status;
    db.prepare(`UPDATE fleet_recalls SET title = ?, brand = ?, model = ?, campaign_code = ?, year_from = ?, year_to = ?, chassis_list = ?, defect = ?, risk = ?, remedy = ?, source = ?, start_date = ?, status = ?, updated_at = ? WHERE id = ?`)
      .run(x.title, x.brand, x.model, x.campaign_code, x.year_from, x.year_to, x.chassis_list, x.defect, x.risk, x.remedy, x.source, x.start_date, status, t, rid);
    audit(cid, who(u), 'frota.recall_editado', 'fleet_recall', rid, { status });
  } else {
    const x = recallData(b);
    rid = Number(db.prepare(`INSERT INTO fleet_recalls (company_id, title, brand, model, campaign_code, year_from, year_to, chassis_list, defect, risk, remedy, source, start_date, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, x.title, x.brand, x.model, x.campaign_code, x.year_from, x.year_to, x.chassis_list, x.defect, x.risk, x.remedy, x.source, x.start_date, u.id, t, t).lastInsertRowid);
    audit(cid, who(u), 'frota.recall_cadastrado', 'fleet_recall', rid, { brand: x.brand, model: x.model });
  }
  const added = syncVehicles(cid, recallOf(cid, rid), u.id);
  return { ...recallDetail(cid, actor, rid), added };
}

export function resync(cid, actor, id) {
  const u = editor(actor);
  const r = recallOf(cid, id);
  if (r.status !== 'ativa') throw fail('ENCERRADA', 'Campanha encerrada', 409);
  const added = syncVehicles(cid, r, u.id);
  if (added) audit(cid, who(u), 'frota.recall_sincronizado', 'fleet_recall', r.id, { added });
  return { ...recallDetail(cid, actor, r.id), added };
}

export function addVehicle(cid, actor, id, vehicleId) {
  const u = editor(actor);
  const r = recallOf(cid, id);
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(vehicleId), cid);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), v.id);
  if (db.prepare('SELECT 1 FROM fleet_recall_vehicles WHERE recall_id = ? AND vehicle_id = ?').get(r.id, v.id)) throw fail('JA_INCLUIDO', `${v.plate} já está nesta campanha`, 409);
  const t = now();
  db.prepare("INSERT INTO fleet_recall_vehicles (company_id, recall_id, vehicle_id, status, matched_by, updated_by, created_at, updated_at) VALUES (?, ?, ?, 'pendente', 'manual', ?, ?, ?)").run(cid, r.id, v.id, u.id, t, t);
  audit(cid, who(u), 'frota.recall_carro_incluido', 'fleet_recall', r.id, { vehicle_id: v.id });
  return recallDetail(cid, actor, r.id);
}

/** Situação do carro na campanha. feito: data obrigatória; nao_aplica: motivo obrigatório. */
export function setCarStatus(cid, actor, rvId, b = {}) {
  const u = editor(actor);
  const rv = db.prepare('SELECT * FROM fleet_recall_vehicles WHERE id = ? AND company_id = ?').get(Number(rvId), cid);
  if (!rv) throw fail('NAO_ENCONTRADO', 'Carro da campanha não encontrado', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), rv.vehicle_id);
  const status = CAR_STATUS[b.status] ? b.status : null;
  if (!status) throw fail('SITUACAO_INVALIDA', 'Escolha a situação');
  const scheduled = dateOr(b.scheduled_date, 'Data agendada', status === 'agendado' ? null : rv.scheduled_date);
  if (status === 'agendado' && !scheduled) throw fail('DATA_OBRIGATORIA', 'Informe a data agendada na concessionária');
  const done = status === 'feito' ? dateOr(b.done_date, 'Data do reparo') : null;
  if (status === 'feito' && !done) throw fail('DATA_OBRIGATORIA', 'Informe a data em que o recall foi feito');
  const km = b.done_km === '' || b.done_km == null ? null : Math.round(Number(String(b.done_km).replace(/\./g, '')));
  if (km != null && !(Number.isFinite(km) && km >= 0 && km < 10_000_000)) throw fail('KM_INVALIDO', 'Km inválido');
  const note = txt(b.note, 1000);
  if (status === 'nao_aplica' && !note) throw fail('MOTIVO_OBRIGATORIO', 'Diga por que não se aplica (ex.: chassi fora da faixa, já feito pelo dono anterior)');
  db.prepare('UPDATE fleet_recall_vehicles SET status = ?, scheduled_date = ?, done_date = ?, done_km = ?, dealer = ?, protocol = ?, note = ?, updated_by = ?, updated_at = ? WHERE id = ?')
    .run(status, scheduled, done, status === 'feito' ? km : null, txt(b.dealer, 160) ?? rv.dealer, txt(b.protocol, 80) ?? rv.protocol, note ?? rv.note, u.id, now(), rv.id);
  if (status === 'feito' && km != null) f.bumpKm(db.prepare('SELECT * FROM fleet_vehicles WHERE id = ?').get(rv.vehicle_id), km);
  audit(cid, who(u), 'frota.recall_situacao', 'fleet_recall', rv.recall_id, { vehicle_id: rv.vehicle_id, status });
  return recallDetail(cid, actor, rv.recall_id);
}

// ---------------------------------------------------------------- leitura

const carRows = (cid, actor, where, ...args) => {
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  return db.prepare(`SELECT rv.*, v.plate, v.brand, v.model, v.year, v.chassis FROM fleet_recall_vehicles rv JOIN fleet_vehicles v ON v.id = rv.vehicle_id WHERE ${where} ORDER BY rv.status = 'feito', rv.status = 'nao_aplica', v.plate`).all(...args)
    .filter((x) => !vis || vis.has(x.vehicle_id)).map((x) => ({ ...x, status_label: CAR_STATUS[x.status] || x.status }));
};

export function recallDetail(cid, actor, id) {
  viewer(actor);
  const r = recallOf(cid, id);
  const cars = carRows(cid, actor, 'rv.recall_id = ? AND rv.company_id = ?', r.id, cid);
  return { ...r, status_label: RECALL_STATUS[r.status], chassis_count: chassisOf(r).length, cars, counts: Object.fromEntries(Object.keys(CAR_STATUS).map((k) => [k, cars.filter((c) => c.status === k).length])), can_edit: can(actor, 'frota.editar') };
}

export function listRecalls(cid, actor, { status = '' } = {}) {
  viewer(actor);
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  const list = db.prepare("SELECT * FROM fleet_recalls WHERE company_id = ? AND (? = '' OR status = ?) ORDER BY status = 'encerrada', COALESCE(start_date, '') DESC, id DESC").all(cid, status, status).map((r) => {
    const cars = db.prepare('SELECT vehicle_id, status FROM fleet_recall_vehicles WHERE recall_id = ?').all(r.id).filter((x) => !vis || vis.has(x.vehicle_id));
    return { ...r, status_label: RECALL_STATUS[r.status], total: cars.length, pendentes: cars.filter((c) => ['pendente', 'agendado'].includes(c.status)).length, feitos: cars.filter((c) => c.status === 'feito').length };
  });
  const pend = carRows(cid, actor, "rv.company_id = ? AND rv.status IN ('pendente', 'agendado') AND EXISTS (SELECT 1 FROM fleet_recalls r WHERE r.id = rv.recall_id AND r.status = 'ativa')", cid);
  return { list, pending: pend.map((x) => ({ ...x, title: db.prepare('SELECT title FROM fleet_recalls WHERE id = ?').pluck().get(x.recall_id) })), summary: { ativas: list.filter((r) => r.status === 'ativa').length, carros_pendentes: pend.length } };
}

export function vehicleRecalls(cid, actor, vehicleId) {
  viewer(actor);
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(vehicleId), cid);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), v.id);
  return {
    list: db.prepare(`SELECT rv.*, r.title, r.campaign_code, r.status AS recall_status, r.remedy FROM fleet_recall_vehicles rv JOIN fleet_recalls r ON r.id = rv.recall_id WHERE rv.vehicle_id = ? AND rv.company_id = ? ORDER BY rv.status = 'feito', rv.id DESC`).all(v.id, cid)
      .map((x) => ({ ...x, status_label: CAR_STATUS[x.status] })),
  };
}

// pendência do carro: recall pendente ou agendado em campanha ativa
f.extraAlerts.push((v) => {
  if (!v.company_id || ['vendido', 'inativo'].includes(v.status)) return [];
  const SQL = "SELECT rv.vehicle_id, r.title, rv.status, rv.scheduled_date FROM fleet_recall_vehicles rv JOIN fleet_recalls r ON r.id = rv.recall_id WHERE rv.vehicle_id IN %IDS% AND r.status = 'ativa' AND rv.status IN ('pendente', 'agendado') ORDER BY rv.id";
  return (f.batchRows('recalls', v.id, (j) => db.prepare(SQL.replace('%IDS%', f.BATCH_IDS)).all(j)) ?? db.prepare(SQL.replace('%IDS%', '(?)')).all(v.id)) // 141: em lote nas listas
    .map((x) => ({ kind: 'recall', level: x.status === 'pendente' ? 'vencido' : 'proximo', text: x.status === 'pendente' ? `Recall pendente: ${x.title}` : `Recall agendado para ${x.scheduled_date.split('-').reverse().join('/')}: ${x.title}` }));
});

// ---------------------------------------------------------------- rotas (montadas em /api/frota)

export function recallRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Frota/recall:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.use('/recall-carros/:id', scopeGuard(auth, (c, id) => db.prepare('SELECT vehicle_id FROM fleet_recall_vehicles WHERE id = ? AND company_id = ?').pluck().get(id, c) ?? undefined));
  r.get('/recalls', auth, wrap((req) => ({ ...listRecalls(cid(req), actor(req), { status: String(req.query.status || '') }), car_status: CAR_STATUS, recall_status: RECALL_STATUS, can_edit: can(actor(req), 'frota.editar') })));
  r.post('/recalls', auth, wrap((req) => saveRecall(cid(req), actor(req), null, req.body || {})));
  r.get('/recalls/:rid', auth, wrap((req) => recallDetail(cid(req), actor(req), req.params.rid)));
  r.put('/recalls/:rid', auth, wrap((req) => saveRecall(cid(req), actor(req), req.params.rid, req.body || {})));
  r.post('/recalls/:rid/procurar', auth, wrap((req) => resync(cid(req), actor(req), req.params.rid)));
  r.post('/recalls/:rid/carros', auth, wrap((req) => addVehicle(cid(req), actor(req), req.params.rid, req.body?.vehicle_id)));
  r.put('/recall-carros/:id', auth, wrap((req) => setCarStatus(cid(req), actor(req), req.params.id, req.body || {})));
  r.get('/veiculos/:id/recalls', auth, wrap((req) => vehicleRecalls(cid(req), actor(req), req.params.id)));
  return r;
}
