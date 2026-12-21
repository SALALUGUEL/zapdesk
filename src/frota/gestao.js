// ---------------------------------------------------------------------------
// Frota › gestão do ciclo de vida do carro (frente SAL FLEET + SAL SERVICE, migração 087).
//  1. PLANO DE MANUTENÇÃO PREVENTIVA por modelo: itens com intervalo em km e/ou meses (óleo, filtros, correia,
//     pneus...). O plano vale para o carro escolhido nele ou, sem escolha, pelo modelo (marca + modelo/categoria;
//     o mais específico vence). Para cada item: último feito, próximo vencimento (km/data), situação e DATA PREVISTA
//     pelo km médio do carro (agenda automática). "Agendar" cria a manutenção agendada (aparece na 📅 Agenda) e
//     "Registrar feito" lança a manutenção feita ligada ao item (fleet_services.pm_item_id), ou liga uma já lançada /
//     a OS concluída. Os intervalos são os que a empresa cadastra (manual do fabricante): o sistema não inventa.
//  2. DOCUMENTOS DO VEÍCULO com vencimento (CRLV, IPVA, seguro, tacógrafo, GNV...), arquivo CIFRADO em
//     DATA_DIR/frota-documentos (backup dos arquivos), substituição sem apagar, cancelamento com motivo. CRLV, IPVA e
//     seguro atualizam os vencimentos do carro (alertas que a Frota já tinha); os demais viram pendência do carro.
//  3. CONTROLE DE CHAVES: chaves por carro (principal, reserva...), gancho/local, retirada com responsável e
//     devolução prevista, devolução, extravio; histórico. Retirada além do previsto vira pendência do carro.
//  4. LINHA DO TEMPO do carro: tudo o que aconteceu com ele em ordem (compra, saídas, devoluções, manutenções, OS,
//     vistorias, abastecimentos, multas, sinistros, assistência, documentos, chaves, venda e edições), só leitura.
// Permissões: frota.ver (ver) e frota.editar (alterar). O Lion não faz nada disto (só pessoas da equipe alteram).
// Escopo de unidade (M07): funcionário restrito só vê e mexe nos carros das suas unidades.
// Documentação: docs/FROTA.md › "Preventiva, documentos, chaves e linha do tempo".
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { db, DATA_DIR } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit, companyOf } from '../core/tenancy.js';
import { isoDate } from '../core/validate.js';
import { can, requirePerm, PermissionError } from '../core/permissions.js';
import { encrypt, decrypt, sniffMime } from '../crm/documents.js';
import { scopeOf, assertVehicleInScope, visibleVehicleIds, scopeGuard } from '../core/escopo.js';
import * as f from './store.js';
import { DOC_COST_KINDS, docPeriod, docMonthly, BASIS_LABELS } from './custos-documentos.js'; // 149: seguro e IPVA no custo do carro

migration('087_frota_gestao', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS fleet_pm_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    brand TEXT, model TEXT, category TEXT,      -- modelo a que o plano se aplica (vazio = qualquer)
    notes TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fpm_plans ON fleet_pm_plans(company_id, active);
  CREATE TABLE IF NOT EXISTS fleet_pm_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    plan_id INTEGER NOT NULL REFERENCES fleet_pm_plans(id),
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'preventiva',     -- tipo da manutenção lançada (revisao | preventiva | pneus | outro)
    every_km INTEGER, every_months INTEGER,      -- pelo menos um
    warn_km INTEGER, warn_days INTEGER,          -- antecedência do aviso (vazio = padrão da Frota)
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fpm_items ON fleet_pm_items(plan_id);
  CREATE TABLE IF NOT EXISTS fleet_vehicle_docs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL REFERENCES fleet_vehicles(id),
    kind TEXT NOT NULL,
    number TEXT, issued_date TEXT, due_date TEXT, amount_cents INTEGER, notes TEXT,
    file TEXT, file_name TEXT, file_mime TEXT, file_size INTEGER,
    status TEXT NOT NULL DEFAULT 'ativo',        -- ativo | substituido | cancelado
    replaced_by INTEGER, cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fvd_vehicle ON fleet_vehicle_docs(vehicle_id, status);
  CREATE INDEX IF NOT EXISTS idx_fvd_due ON fleet_vehicle_docs(company_id, status, due_date);
  CREATE TABLE IF NOT EXISTS fleet_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL REFERENCES fleet_vehicles(id),
    label TEXT NOT NULL,                         -- Principal, Reserva, Cartão, Controle do alarme...
    hook TEXT,                                   -- número do gancho / claviculário
    location TEXT,                               -- onde fica (unidade, cofre...)
    status TEXT NOT NULL DEFAULT 'no_quadro',    -- no_quadro | retirada | extraviada | inativa
    holder_name TEXT, holder_user_id INTEGER, taken_at INTEGER, expected_back TEXT,
    notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fkeys_vehicle ON fleet_keys(vehicle_id);
  CREATE TABLE IF NOT EXISTS fleet_key_moves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    key_id INTEGER NOT NULL REFERENCES fleet_keys(id),
    action TEXT NOT NULL,                        -- cadastro | retirada | devolucao | extravio | inativada | edicao
    holder_name TEXT, note TEXT,
    user_id INTEGER, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fkey_moves ON fleet_key_moves(key_id, at);`);
  if (!hasColumn('fleet_services', 'pm_item_id')) d.exec('ALTER TABLE fleet_services ADD COLUMN pm_item_id INTEGER');
  if (!hasColumn('fleet_vehicles', 'pm_plan_id')) d.exec('ALTER TABLE fleet_vehicles ADD COLUMN pm_plan_id INTEGER');
  d.exec('CREATE INDEX IF NOT EXISTS idx_fleet_serv_pm ON fleet_services(vehicle_id, pm_item_id, status)');
});

export const PM_KINDS = { revisao: 'Revisão (fabricante)', preventiva: 'Preventiva (óleo, filtros, correia…)', pneus: 'Pneus / alinhamento / rodízio', outro: 'Outro' };
export const PM_LEVELS = { ok: 'Em dia', proximo: 'Chegando', vencido: 'Vencido', sem_base: 'Sem registro anterior' };
export const DOC_KINDS = {
  crlv: 'CRLV (licenciamento)', ipva: 'IPVA', seguro: 'Seguro / apólice', tacografo: 'Aferição do tacógrafo', gnv: 'Laudo / selo GNV',
  vistoria: 'Vistoria / laudo técnico', alienacao: 'Alienação / financiamento', nota_fiscal: 'Nota fiscal de compra', garantia: 'Manual / garantia',
  rastreador: 'Rastreador / contrato', outro: 'Outro',
};
/** Documentos que alimentam os vencimentos que o cadastro do carro já tinha (e os alertas da Frota). */
export const DOC_SYNC = { crlv: 'licensing_due', ipva: 'ipva_due', seguro: 'insurance_due' };
export const DOC_STATUS = { ativo: 'Válido', substituido: 'Substituído', cancelado: 'Cancelado' };
export const KEY_STATUS = { no_quadro: 'No quadro', retirada: 'Retirada', extraviada: 'Extraviada', inativa: 'Inativa' };
export const KEY_ACTIONS = { cadastro: 'Cadastrada', retirada: 'Retirada', devolucao: 'Devolvida', extravio: 'Extraviada', inativada: 'Inativada', edicao: 'Editada' };
export const MAX_DOC_BYTES = 10 * 1024 * 1024;
const DOC_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const DOC_DIR = path.join(DATA_DIR, 'frota-documentos');

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const int = (v, max = 9_999_999) => {
  if (v === '' || v == null) return null;
  const s = String(v).replace(/\s|km/gi, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Math.round(Number(s));
  return Number.isFinite(n) && n >= 0 && n <= max ? n : undefined;
};
const cents = (v) => {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : undefined;
  const s = String(v).replace(/[R$\s]/g, '');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s);
  return Number.isFinite(n) && n >= 0 && n < 1e10 ? Math.round(n * 100) : undefined;
};
const dateOrNull = (v, label) => { if (v === '' || v == null) return null; const d = isoDate(v); if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`); return d; };
const addMonths = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const norm = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const fmtKm = (n) => `${Number(n).toLocaleString('pt-BR')} km`;
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);

/** Só pessoas da equipe com frota.editar alteram (o Lion e automações nunca). */
function editor(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe alteram a frota (o Lion apenas consulta)');
  requirePerm(actor, 'frota.editar');
  return actor.user;
}
function viewer(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe veem estes dados da frota');
  requirePerm(actor, 'frota.ver');
  return actor.user;
}
function vehicleOf(cid, actor, id) {
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), v.id);
  return v;
}
const who = (u) => ({ type: 'user', id: u?.id });
const vehiclesInScope = (cid, actor) => {
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  return db.prepare('SELECT * FROM fleet_vehicles WHERE company_id = ? ORDER BY plate').all(cid).filter((v) => !vis || vis.has(v.id));
};
const ACTIVE = (v) => !['vendido', 'inativo'].includes(v.status);

// =========================================================================== 1. plano de manutenção preventiva

function planRow(p) {
  const items = db.prepare('SELECT * FROM fleet_pm_items WHERE plan_id = ? ORDER BY active DESC, COALESCE(every_km, 0), COALESCE(every_months, 0), id').all(p.id);
  return { ...p, items: items.map((i) => ({ ...i, kind_label: PM_KINDS[i.kind] || i.kind })) };
}
export function listPlans(cid, actor) {
  viewer(actor);
  const plans = db.prepare('SELECT * FROM fleet_pm_plans WHERE company_id = ? ORDER BY active DESC, name').all(cid).map(planRow);
  const vehicles = vehiclesInScope(cid, actor).filter(ACTIVE);
  const active = loadPlans(cid);
  return {
    list: plans.map((p) => ({ ...p, vehicles: vehicles.filter((v) => planFor(v, active)?.id === p.id).map((v) => ({ id: v.id, plate: v.plate, explicit: v.pm_plan_id === p.id })) })),
    sem_plano: vehicles.filter((v) => !planFor(v, active)).map((v) => ({ id: v.id, plate: v.plate, brand: v.brand, model: v.model, category: v.category })),
  };
}

function itemData(b) {
  const name = txt(b.name, 120);
  if (!name) throw fail('NOME_OBRIGATORIO', 'Dê um nome a cada item do plano (ex.: Troca de óleo e filtro)');
  const kind = PM_KINDS[b.kind] ? b.kind : 'preventiva';
  const everyKm = int(b.every_km); const everyM = int(b.every_months, 240);
  if (everyKm === undefined || everyM === undefined) throw fail('INTERVALO_INVALIDO', `${name}: intervalo inválido`);
  if (!everyKm && !everyM) throw fail('INTERVALO_OBRIGATORIO', `${name}: informe o intervalo em km, em meses ou os dois`);
  const warnKm = int(b.warn_km); const warnDays = int(b.warn_days, 365);
  if (warnKm === undefined || warnDays === undefined) throw fail('AVISO_INVALIDO', `${name}: antecedência inválida`);
  return { name, kind, every_km: everyKm || null, every_months: everyM || null, warn_km: warnKm, warn_days: warnDays };
}

/** Cria ou altera um plano com os itens. Itens retirados ficam inativos (nada é apagado; o histórico continua ligado). */
export function savePlan(cid, actor, id, b = {}) {
  const u = editor(actor);
  const name = txt(b.name, 120);
  if (!name) throw fail('NOME_OBRIGATORIO', 'Dê um nome ao plano (ex.: Fiat Argo 1.0)');
  const items = Array.isArray(b.items) ? b.items : [];
  if (!items.length) throw fail('SEM_ITENS', 'O plano precisa de pelo menos um item');
  if (items.length > 60) throw fail('MUITOS_ITENS', 'No máximo 60 itens por plano');
  const data = items.map((i) => ({ id: Number(i.id) || null, ...itemData(i) }));
  const t = now();
  let pid = Number(id) || null;
  db.transaction(() => {
    const fields = { name, brand: txt(b.brand, 60), model: txt(b.model, 120), category: txt(b.category, 60), notes: txt(b.notes, 1000), active: b.active === false || b.active === 0 || b.active === '0' ? 0 : 1 };
    if (pid) {
      if (!db.prepare('SELECT 1 FROM fleet_pm_plans WHERE id = ? AND company_id = ?').get(pid, cid)) throw fail('NAO_ENCONTRADO', 'Plano não encontrado', 404);
      db.prepare(`UPDATE fleet_pm_plans SET ${Object.keys(fields).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(fields), t, pid);
    } else {
      pid = Number(db.prepare(`INSERT INTO fleet_pm_plans (company_id, ${Object.keys(fields).join(', ')}, created_by, created_at, updated_at) VALUES (?, ${Object.keys(fields).map(() => '?').join(', ')}, ?, ?, ?)`)
        .run(cid, ...Object.values(fields), u.id, t, t).lastInsertRowid);
    }
    const keep = new Set();
    for (const i of data) {
      const cur = i.id ? db.prepare('SELECT id FROM fleet_pm_items WHERE id = ? AND plan_id = ?').get(i.id, pid) : null;
      if (cur) {
        db.prepare('UPDATE fleet_pm_items SET name = ?, kind = ?, every_km = ?, every_months = ?, warn_km = ?, warn_days = ?, active = 1, updated_at = ? WHERE id = ?')
          .run(i.name, i.kind, i.every_km, i.every_months, i.warn_km, i.warn_days, t, cur.id);
        keep.add(cur.id);
      } else {
        keep.add(Number(db.prepare('INSERT INTO fleet_pm_items (company_id, plan_id, name, kind, every_km, every_months, warn_km, warn_days, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(cid, pid, i.name, i.kind, i.every_km, i.every_months, i.warn_km, i.warn_days, t, t).lastInsertRowid));
      }
    }
    for (const r of db.prepare('SELECT id FROM fleet_pm_items WHERE plan_id = ? AND active = 1').all(pid)) {
      if (!keep.has(r.id)) db.prepare('UPDATE fleet_pm_items SET active = 0, updated_at = ? WHERE id = ?').run(t, r.id);
    }
  })();
  audit(cid, who(u), id ? 'frota.plano_preventiva_editado' : 'frota.plano_preventiva_criado', 'fleet_pm_plan', pid, { name, itens: data.length });
  return planRow(db.prepare('SELECT * FROM fleet_pm_plans WHERE id = ?').get(pid));
}

/** Escolhe o plano de um carro à mão (null = volta a valer o plano pelo modelo). */
export function setVehiclePlan(cid, actor, vehicleId, planId) {
  const u = editor(actor);
  const v = vehicleOf(cid, actor, vehicleId);
  const pid = planId === '' || planId == null ? null : Number(planId);
  if (pid && !db.prepare('SELECT 1 FROM fleet_pm_plans WHERE id = ? AND company_id = ? AND active = 1').get(pid, cid)) throw fail('NAO_ENCONTRADO', 'Plano não encontrado', 404);
  db.prepare('UPDATE fleet_vehicles SET pm_plan_id = ?, updated_at = ? WHERE id = ?').run(pid, now(), v.id);
  audit(cid, who(u), 'frota.plano_preventiva_carro', 'fleet_vehicle', v.id, { plano: pid });
  return vehiclePm(cid, actor, v.id);
}

const loadPlans = (cid) => db.prepare('SELECT * FROM fleet_pm_plans WHERE company_id = ? AND active = 1').all(cid).map((p) => ({
  ...p, _brand: norm(p.brand), _model: norm(p.model), _cat: norm(p.category),
  items: db.prepare('SELECT * FROM fleet_pm_items WHERE plan_id = ? AND active = 1 ORDER BY COALESCE(every_km, 0), COALESCE(every_months, 0), id').all(p.id),
}));

/** Plano do carro: o escolhido nele; senão o do modelo (marca, modelo contido no do carro, categoria) — o mais específico vence. */
export function planFor(v, plans) {
  if (v.pm_plan_id) { const p = plans.find((x) => x.id === v.pm_plan_id); if (p) return p; }
  const vb = norm(v.brand); const vm = norm([v.model, v.version].filter(Boolean).join(' ')); const vc = norm(v.category);
  let best = null; let score = -1;
  for (const p of plans) {
    if (!p._brand && !p._model && !p._cat) continue; // plano sem modelo só vale quando escolhido no carro
    if (p._brand && p._brand !== vb) continue;
    if (p._model && !` ${vm} `.includes(` ${p._model} `)) continue;
    if (p._cat && p._cat !== vc) continue;
    const s = (p._brand ? 1 : 0) + (p._model ? 2 : 0) + (p._cat ? 1 : 0);
    if (s > score || (s === score && p.id < best.id)) { best = p; score = s; }
  }
  return best;
}

/** Km médio por dia do carro (últimos 180 dias, pelos km registrados em saídas, devoluções, manutenções e abastecimentos). */
export function kmPerDay(v, day = f.today()) {
  if (v.km == null) return null;
  const from = addDays(day, -180);
  // 141: em lote (listas da frota) as quatro consultas são feitas uma vez para todos os carros
  const KM_SQL = [
    ['uses_out', 'SELECT vehicle_id, start_date AS d, km_out AS km FROM fleet_uses WHERE vehicle_id IN %IDS% AND km_out IS NOT NULL AND start_date >= ?'],
    ['uses_in', 'SELECT vehicle_id, returned_at AS d, km_in AS km FROM fleet_uses WHERE vehicle_id IN %IDS% AND km_in IS NOT NULL AND returned_at >= ?'],
    ['serv', "SELECT vehicle_id, date AS d, km FROM fleet_services WHERE vehicle_id IN %IDS% AND status = 'feita' AND km IS NOT NULL AND date >= ?"],
    ...(f.batchMemo('has:fleet_fuelings', () => has('fleet_fuelings')) ? [['fuel', "SELECT vehicle_id, date AS d, km FROM fleet_fuelings WHERE vehicle_id IN %IDS% AND status = 'ativo' AND km IS NOT NULL AND date >= ?"]] : []),
  ];
  const pts = KM_SQL.flatMap(([k, sql]) => f.batchRows(`kmday:${k}:${from}`, v.id, (j) => db.prepare(sql.replace('%IDS%', f.BATCH_IDS)).all(j, from))
    ?? db.prepare(sql.replace('%IDS%', '(?)')).all(v.id, from))
    .filter((p) => p.d && p.km != null && p.km <= v.km).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.km - b.km)); // 141: mesmo dia → menor km (ordem fixa)
  const first = pts[0];
  const kmDay = v.km_at ? f.today(v.km_at) : day;
  if (!first) return null;
  const days = daysBetween(first.d, kmDay);
  if (days < 14 || v.km - first.km <= 0) return null;
  return (v.km - first.km) / days;
}

/** Situação de cada item do plano no carro. */
export function pmItemsOf(v, plans, day = f.today()) {
  const plan = planFor(v, plans);
  if (!plan) return { plan: null, items: [] };
  const perDay = kmPerDay(v, day);
  const items = plan.items.map((it) => {
    const doneRows = f.batchRows('pm_done', v.id, (j) => db.prepare(`SELECT vehicle_id, pm_item_id, id, date, km FROM fleet_services WHERE vehicle_id IN ${f.BATCH_IDS} AND pm_item_id IS NOT NULL AND status = 'feita' ORDER BY date DESC, id DESC`).all(j)); // 141
    const hit = doneRows?.find((x) => x.pm_item_id === it.id);
    let last = (doneRows ? hit && { id: hit.id, date: hit.date, km: hit.km } : db.prepare("SELECT id, date, km FROM fleet_services WHERE vehicle_id = ? AND pm_item_id = ? AND status = 'feita' ORDER BY date DESC, id DESC LIMIT 1").get(v.id, it.id)) || null;
    let baseline = last ? 'ultimo' : null;
    if (!last && it.kind === 'revisao' && (v.last_rev_date || v.last_rev_km != null)) { last = { id: null, date: v.last_rev_date, km: v.last_rev_km }; baseline = 'revisao'; }
    const schRows = f.batchRows('pm_sched', v.id, (j) => db.prepare(`SELECT vehicle_id, pm_item_id, id, date FROM fleet_services WHERE vehicle_id IN ${f.BATCH_IDS} AND pm_item_id IS NOT NULL AND status = 'agendada' ORDER BY date, id`).all(j)); // 141
    const sch = schRows?.find((x) => x.pm_item_id === it.id);
    const scheduled = (schRows ? sch && { id: sch.id, date: sch.date } : db.prepare("SELECT id, date FROM fleet_services WHERE vehicle_id = ? AND pm_item_id = ? AND status = 'agendada' ORDER BY date, id LIMIT 1").get(v.id, it.id)) || null;
    const out = { item_id: it.id, name: it.name, kind: it.kind, every_km: it.every_km, every_months: it.every_months, last, baseline, scheduled, due_km: null, due_date: null, km_left: null, days_left: null, predicted_date: null, level: 'sem_base' };
    if (!last) return out;
    out.due_km = it.every_km && last.km != null ? last.km + it.every_km : null;
    out.due_date = it.every_months && last.date ? addMonths(last.date, it.every_months) : null;
    out.km_left = out.due_km != null && v.km != null ? out.due_km - v.km : null;
    out.days_left = out.due_date ? daysBetween(day, out.due_date) : null;
    if (out.due_km == null && out.due_date == null) return out; // ex.: só intervalo em km e o último feito não tem km
    const byKm = out.km_left != null && perDay ? addDays(day, Math.max(0, Math.ceil(out.km_left / perDay))) : null;
    out.predicted_date = [byKm, out.due_date].filter(Boolean).sort()[0] || null;
    const warnKm = it.warn_km ?? f.WARN.rev_km; const warnDays = it.warn_days ?? f.WARN.rev_days;
    const late = (out.km_left != null && out.km_left < 0) || (out.days_left != null && out.days_left < 0);
    const soon = (out.km_left != null && out.km_left <= warnKm) || (out.days_left != null && out.days_left <= warnDays);
    out.level = late ? 'vencido' : soon ? 'proximo' : 'ok';
    return out;
  });
  return { plan: { id: plan.id, name: plan.name, explicit: v.pm_plan_id === plan.id }, km_per_day: perDay, items };
}

const pmText = (i) => {
  const parts = [i.km_left != null ? (i.km_left < 0 ? `passou ${fmtKm(-i.km_left)}` : `faltam ${fmtKm(i.km_left)}`) : null,
    i.days_left != null ? (i.days_left < 0 ? `venceu há ${-i.days_left} dia(s)` : `em ${i.days_left} dia(s)`) : null].filter(Boolean);
  return `Preventiva: ${i.name} ${i.level === 'vencido' ? 'vencida' : 'chegando'} (${parts.join(', ')})`;
};

export function vehiclePm(cid, actor, vehicleId) {
  viewer(actor);
  const v = vehicleOf(cid, actor, vehicleId);
  const plans = loadPlans(cid);
  return { ...pmItemsOf(v, plans), plans: plans.map((p) => ({ id: p.id, name: p.name })), km: v.km };
}

/** Agenda automática da frota: itens vencidos, chegando ou previstos nos próximos `days` dias. */
export function pmAgenda(cid, actor, { days = 60, level = '' } = {}) {
  viewer(actor);
  const day = f.today();
  const until = addDays(day, Math.min(365, Math.max(1, Number(days) || 60)));
  const plans = loadPlans(cid);
  const list = [];
  let semPlano = 0; let semBase = 0;
  for (const v of vehiclesInScope(cid, actor).filter(ACTIVE)) {
    const r = pmItemsOf(v, plans, day);
    if (!r.plan) { semPlano += 1; continue; }
    for (const i of r.items) {
      if (i.level === 'sem_base') { semBase += 1; }
      const show = i.level === 'vencido' || i.level === 'proximo' || i.level === 'sem_base' || (i.predicted_date && i.predicted_date <= until);
      if (!show || (level && i.level !== level)) continue;
      list.push({ vehicle_id: v.id, plate: v.plate, brand: v.brand, model: v.model, km: v.km, status: v.status, plan: r.plan.name, km_per_day: r.km_per_day, ...i, level_label: PM_LEVELS[i.level] });
    }
  }
  const rank = { vencido: 0, proximo: 1, ok: 2, sem_base: 3 };
  list.sort((a, b) => rank[a.level] - rank[b.level] || String(a.predicted_date || '9').localeCompare(String(b.predicted_date || '9')) || a.plate.localeCompare(b.plate));
  return {
    today: day, until, list,
    summary: { vencidos: list.filter((x) => x.level === 'vencido').length, chegando: list.filter((x) => x.level === 'proximo').length, previstos: list.filter((x) => x.level === 'ok').length, sem_base: semBase, sem_plano: semPlano },
  };
}

function itemOf(cid, v, itemId) {
  const it = db.prepare('SELECT i.* FROM fleet_pm_items i JOIN fleet_pm_plans p ON p.id = i.plan_id WHERE i.id = ? AND p.company_id = ?').get(Number(itemId), cid);
  if (!it) throw fail('NAO_ENCONTRADO', 'Item do plano não encontrado', 404);
  return it;
}

/** Agenda o item: cria a manutenção "agendada" ligada a ele (aparece na 📅 Agenda da Frota). */
export function scheduleItem(cid, actor, vehicleId, b = {}) {
  const u = editor(actor);
  const v = vehicleOf(cid, actor, vehicleId);
  const it = itemOf(cid, v, b.item_id);
  const date = dateOrNull(b.date, 'Data') || f.today();
  if (db.prepare("SELECT 1 FROM fleet_services WHERE vehicle_id = ? AND pm_item_id = ? AND status = 'agendada'").get(v.id, it.id)) throw fail('JA_AGENDADO', `${it.name} já está agendado para este carro`, 409);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO fleet_services (company_id, vehicle_id, kind, status, date, description, supplier_name, pm_item_id, created_by, created_at, updated_at)
    VALUES (?, ?, ?, 'agendada', ?, ?, ?, ?, ?, ?, ?)`).run(cid, v.id, it.kind, date, `Plano preventivo: ${it.name}`, txt(b.supplier_name, 160), it.id, u.id, t, t).lastInsertRowid);
  audit(cid, who(u), 'frota.preventiva_agendada', 'fleet_vehicle', v.id, { item: it.id, service: id, date });
  return vehiclePm(cid, actor, v.id);
}

/**
 * Registra item(ns) feito(s). Sem service_id/work_order_id: lança a manutenção feita (o custo vai no primeiro item, para
 * não contar duas vezes) e fecha o agendamento do item, se houver. Com service_id (manutenção já lançada) ou
 * work_order_id (OS concluída): só liga o lançamento ao item.
 */
export function registerDone(cid, actor, vehicleId, b = {}) {
  const u = editor(actor);
  const v = vehicleOf(cid, actor, vehicleId);
  const ids = [...new Set((Array.isArray(b.item_ids) ? b.item_ids : [b.item_id]).map(Number).filter(Boolean))];
  if (!ids.length) throw fail('SEM_ITENS', 'Escolha o(s) item(ns) do plano');
  const items = ids.map((id) => itemOf(cid, v, id));
  const t = now();
  let linkTo = null;
  if (b.work_order_id) {
    const w = has('fleet_work_orders') ? db.prepare('SELECT * FROM fleet_work_orders WHERE id = ? AND company_id = ? AND vehicle_id = ?').get(Number(b.work_order_id), cid, v.id) : null;
    if (!w) throw fail('NAO_ENCONTRADO', 'OS não encontrada para este carro', 404);
    if (w.status !== 'concluida' || !w.service_id) throw fail('OS_NAO_CONCLUIDA', 'Ligue o item só depois de concluir a OS');
    linkTo = db.prepare('SELECT * FROM fleet_services WHERE id = ?').get(w.service_id);
  } else if (b.service_id) {
    linkTo = db.prepare("SELECT * FROM fleet_services WHERE id = ? AND company_id = ? AND vehicle_id = ? AND status = 'feita'").get(Number(b.service_id), cid, v.id);
    if (!linkTo) throw fail('NAO_ENCONTRADO', 'Manutenção feita não encontrada para este carro', 404);
  }
  const created = [];
  db.transaction(() => {
    if (linkTo) {
      // um lançamento só guarda um item: o primeiro usa o próprio lançamento; os demais ganham um lançamento sem custo ligado a ele
      items.forEach((it, n) => {
        if (n === 0 && !linkTo.pm_item_id) { db.prepare('UPDATE fleet_services SET pm_item_id = ?, updated_at = ? WHERE id = ?').run(it.id, t, linkTo.id); created.push(linkTo.id); return; }
        created.push(Number(db.prepare(`INSERT INTO fleet_services (company_id, vehicle_id, kind, status, date, km, description, supplier_name, pm_item_id, work_order_id, created_by, created_at, updated_at)
          VALUES (?, ?, ?, 'feita', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, v.id, it.kind, linkTo.date, linkTo.km, `Plano preventivo: ${it.name} (junto com o lançamento #${linkTo.id}; custo lá)`, linkTo.supplier_name, it.id, null, u.id, t, t).lastInsertRowid));
      });
    } else {
      const date = dateOrNull(b.date, 'Data') || f.today();
      if (date > f.today()) throw fail('DATA_INVALIDA', 'Feito no futuro? Para o futuro use "Agendar"');
      const km = int(b.km);
      if (km === undefined) throw fail('KM_INVALIDO', 'Quilometragem inválida');
      const cost = cents(b.cost);
      if (cost === undefined) throw fail('VALOR_INVALIDO', 'Valor inválido');
      items.forEach((it, n) => {
        const sched = db.prepare("SELECT id FROM fleet_services WHERE vehicle_id = ? AND pm_item_id = ? AND status = 'agendada' ORDER BY date LIMIT 1").get(v.id, it.id);
        const desc = `Plano preventivo: ${it.name}${txt(b.description, 1000) ? ` — ${txt(b.description, 1000)}` : ''}${n > 0 && cost ? ' (custo no primeiro item)' : ''}`;
        if (sched) {
          db.prepare("UPDATE fleet_services SET status = 'feita', date = ?, km = ?, cost_cents = ?, description = ?, supplier_name = COALESCE(?, supplier_name), updated_at = ? WHERE id = ?")
            .run(date, km, n === 0 ? cost : null, desc, txt(b.supplier_name, 160), t, sched.id);
          created.push(sched.id);
        } else {
          created.push(Number(db.prepare(`INSERT INTO fleet_services (company_id, vehicle_id, kind, status, date, km, description, cost_cents, supplier_name, pm_item_id, created_by, created_at, updated_at)
            VALUES (?, ?, ?, 'feita', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, v.id, it.kind, date, km, desc, n === 0 ? cost : null, txt(b.supplier_name, 160), it.id, u.id, t, t).lastInsertRowid));
        }
      });
      f.bumpKm(v, km);
    }
    for (const sid of created) { const s = db.prepare('SELECT * FROM fleet_services WHERE id = ?').get(sid); f.applyRevision(db.prepare('SELECT * FROM fleet_vehicles WHERE id = ?').get(v.id), s); }
  })();
  audit(cid, who(u), 'frota.preventiva_feita', 'fleet_vehicle', v.id, { itens: ids, lancamentos: created, ligado: linkTo?.id ?? null });
  return vehiclePm(cid, actor, v.id);
}

// =========================================================================== 2. documentos do veículo

const docRow = (d) => ({
  id: d.id, vehicle_id: d.vehicle_id, kind: d.kind, kind_label: DOC_KINDS[d.kind] || d.kind, number: d.number, issued_date: d.issued_date, due_date: d.due_date,
  amount_cents: d.amount_cents, notes: d.notes, status: d.status, status_label: DOC_STATUS[d.status] || d.status, has_file: !!d.file, file_name: d.file_name,
  file_mime: d.file_mime, file_size: d.file_size, cancel_reason: d.cancel_reason, created_at: d.created_at, created_by_name: d.created_by_name ?? null,
  days_left: d.due_date ? daysBetween(f.today(), d.due_date) : null,
  // 149: vigência e custo por mês (seguro, IPVA e CRLV com valor entram no custo do carro rateados pela vigência)
  valid_from: d.valid_from ?? null, valid_to: d.valid_to ?? null, exercise_year: d.exercise_year ?? null,
  ...(DOC_COST_KINDS[d.kind] ? (() => { const p = docPeriod(d); return { cost_kind: DOC_COST_KINDS[d.kind], cost_from: p.from, cost_to: p.to, cost_basis: p.basis, cost_basis_label: BASIS_LABELS[p.basis], cost_flag: d.amount_cents > 0 ? p.flag : null, monthly_cents: d.status !== 'cancelado' ? docMonthly(d) : null }; })() : {}),
});

export function vehicleDocs(cid, actor, vehicleId) {
  viewer(actor);
  const v = vehicleOf(cid, actor, vehicleId);
  return { list: db.prepare('SELECT d.*, u.name AS created_by_name FROM fleet_vehicle_docs d LEFT JOIN users u ON u.id = d.created_by WHERE d.vehicle_id = ? ORDER BY d.status = \'ativo\' DESC, d.due_date DESC, d.id DESC').all(v.id).map(docRow) };
}

/** Grava um documento (arquivo opcional, cifrado). Substitui o válido do mesmo tipo (fica "substituído", não some). */
export function addDoc(cid, actor, vehicleId, b = {}, file = null) {
  const u = editor(actor);
  const v = vehicleOf(cid, actor, vehicleId);
  const kind = DOC_KINDS[b.kind] ? b.kind : null;
  if (!kind) throw fail('TIPO_INVALIDO', 'Escolha o tipo do documento');
  const due = dateOrNull(b.due_date, 'Vencimento');
  const issued = dateOrNull(b.issued_date, 'Emissão');
  if (due && issued && due < issued) throw fail('DATA_INVALIDA', 'O vencimento é antes da emissão');
  const amount = cents(b.amount);
  if (amount === undefined) throw fail('VALOR_INVALIDO', 'Valor inválido');
  if (!due && !file?.buffer?.length && !txt(b.number, 60)) throw fail('VAZIO', 'Informe o vencimento, o número ou anexe o arquivo');
  // 149: seguro e IPVA são custo do carro — valor e vigência obrigatórios (o veículo já é obrigatório pela rota)
  const vig = costValidity(kind, b, amount);
  let stored = null;
  if (file?.buffer?.length) {
    if (file.buffer.length > MAX_DOC_BYTES) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 10 MB');
    const mime = sniffMime(file.buffer);
    if (!DOC_MIMES.includes(mime)) throw fail('ARQUIVO_INVALIDO', 'Envie PDF ou imagem (JPG, PNG ou WEBP)');
    fs.mkdirSync(DOC_DIR, { recursive: true });
    const name = `${crypto.randomBytes(12).toString('hex')}.bin`;
    fs.writeFileSync(path.join(DOC_DIR, name), encrypt(file.buffer, `frota-doc:${name}`));
    stored = { file: name, file_name: txt(file.originalname, 120) || (mime === 'application/pdf' ? 'documento.pdf' : 'imagem'), file_mime: mime, file_size: file.buffer.length };
  }
  const t = now();
  const replace = kind !== 'outro' && !(b.replace === false || b.replace === '0' || b.replace === 0);
  let id;
  db.transaction(() => {
    id = Number(db.prepare(`INSERT INTO fleet_vehicle_docs (company_id, vehicle_id, kind, number, issued_date, due_date, amount_cents, notes, file, file_name, file_mime, file_size, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, v.id, kind, txt(b.number, 60), issued, due, amount, txt(b.notes, 1000),
      stored?.file ?? null, stored?.file_name ?? null, stored?.file_mime ?? null, stored?.file_size ?? null, u.id, t, t).lastInsertRowid);
    if (hasColumn('fleet_vehicle_docs', 'valid_from')) db.prepare('UPDATE fleet_vehicle_docs SET valid_from = ?, valid_to = ?, exercise_year = ? WHERE id = ?').run(vig.valid_from, vig.valid_to, vig.exercise_year, id); // 149
    if (replace) db.prepare("UPDATE fleet_vehicle_docs SET status = 'substituido', replaced_by = ?, updated_at = ? WHERE vehicle_id = ? AND kind = ? AND status = 'ativo' AND id <> ?").run(id, t, v.id, kind, id);
    // CRLV, IPVA e seguro: o vencimento do carro passa a ser o do documento novo (só avança; nunca volta para trás)
    const col = DOC_SYNC[kind];
    if (col && due && (!v[col] || due > v[col])) db.prepare(`UPDATE fleet_vehicles SET ${col} = ?, updated_at = ? WHERE id = ?`).run(due, t, v.id);
  })();
  audit(cid, who(u), 'frota.documento', 'fleet_vehicle', v.id, { doc: id, kind, due, arquivo: !!stored, valor_cents: amount, vigencia: vig.valid_from ? `${vig.valid_from}..${vig.valid_to}` : null, exercicio: vig.exercise_year });
  return { ...vehicleDocs(cid, actor, v.id), created_id: id };
}

/**
 * 149: vigência do documento de custo. Seguro: valor + início e fim da vigência. IPVA: valor + exercício (ano) ou
 * vigência. CRLV: exercício/vigência obrigatórios só quando tem valor (a taxa de licenciamento vira custo do carro).
 */
export function costValidity(kind, b = {}, amount = null) {
  const out = { valid_from: null, valid_to: null, exercise_year: null };
  if (!DOC_COST_KINDS[kind]) return out;
  out.valid_from = dateOrNull(b.valid_from, 'Início da vigência');
  out.valid_to = dateOrNull(b.valid_to, 'Fim da vigência');
  if (b.exercise_year !== undefined && b.exercise_year !== '' && b.exercise_year !== null) {
    const y = Number(b.exercise_year);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) throw fail('EXERCICIO_INVALIDO', 'Exercício inválido (ano com 4 dígitos)');
    out.exercise_year = y;
  }
  if ((out.valid_from && !out.valid_to) || (!out.valid_from && out.valid_to)) throw fail('VIGENCIA_INCOMPLETA', 'Informe o início e o fim da vigência');
  if (out.valid_from && out.valid_to < out.valid_from) throw fail('VIGENCIA_INVALIDA', 'O fim da vigência é antes do início');
  if (out.valid_from && daysBetween(out.valid_from, out.valid_to) > 1100) throw fail('VIGENCIA_INVALIDA', 'Vigência de mais de 3 anos: confira as datas');
  if (out.exercise_year && !out.valid_from) { out.valid_from = `${out.exercise_year}-01-01`; out.valid_to = `${out.exercise_year}-12-31`; }
  const needsAmount = kind === 'seguro' || kind === 'ipva';
  if (needsAmount && !(amount > 0)) throw fail('VALOR_OBRIGATORIO', `${kind === 'seguro' ? 'Seguro' : 'IPVA'}: informe o valor (é custo do carro)`);
  if (kind === 'seguro' && !out.valid_from) throw fail('VIGENCIA_OBRIGATORIA', 'Seguro: informe o início e o fim da vigência da apólice');
  if (kind !== 'seguro' && amount > 0 && !out.valid_from) throw fail('VIGENCIA_OBRIGATORIA', `${kind === 'ipva' ? 'IPVA' : 'Licenciamento'}: informe o exercício (ano) ou a vigência`);
  return out;
}

export function cancelDoc(cid, actor, docId, b = {}) {
  const u = editor(actor);
  const d = db.prepare('SELECT * FROM fleet_vehicle_docs WHERE id = ? AND company_id = ?').get(Number(docId), cid);
  if (!d) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  vehicleOf(cid, actor, d.vehicle_id);
  if (d.status === 'cancelado') throw fail('JA_CANCELADO', 'Documento já cancelado');
  const reason = txt(b.reason, 300);
  if (!reason || reason.length < 5) throw fail('MOTIVO_OBRIGATORIO', 'Informe o motivo do cancelamento');
  db.prepare("UPDATE fleet_vehicle_docs SET status = 'cancelado', cancel_reason = ?, canceled_by = ?, canceled_at = ?, updated_at = ? WHERE id = ?").run(reason, u.id, now(), now(), d.id);
  audit(cid, who(u), 'frota.documento_cancelado', 'fleet_vehicle', d.vehicle_id, { doc: d.id, reason });
  return vehicleDocs(cid, actor, d.vehicle_id);
}

export function readDocFile(cid, actor, docId) {
  viewer(actor);
  const d = db.prepare('SELECT * FROM fleet_vehicle_docs WHERE id = ? AND company_id = ?').get(Number(docId), cid);
  if (!d || !d.file) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado', 404);
  vehicleOf(cid, actor, d.vehicle_id);
  const full = path.join(DOC_DIR, path.basename(d.file));
  if (!fs.existsSync(full)) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado', 404);
  return { buffer: decrypt(fs.readFileSync(full), `frota-doc:${d.file}`), name: d.file_name, mime: d.file_mime };
}

/** Documentos vencendo/vencidos da frota (todos os tipos) e carros sem data de IPVA, licenciamento ou seguro. */
export function docsOverview(cid, actor, { days = 60 } = {}) {
  viewer(actor);
  const day = f.today();
  const until = addDays(day, Math.min(365, Math.max(1, Number(days) || 60)));
  const vehicles = vehiclesInScope(cid, actor).filter(ACTIVE);
  const byId = new Map(vehicles.map((v) => [v.id, v]));
  const docs = db.prepare("SELECT * FROM fleet_vehicle_docs WHERE company_id = ? AND status = 'ativo' AND due_date IS NOT NULL AND due_date <= ? ORDER BY due_date").all(cid, until)
    .filter((d) => byId.has(d.vehicle_id)).map((d) => ({ ...docRow(d), plate: byId.get(d.vehicle_id).plate }));
  // vencimentos do cadastro do carro sem documento correspondente (ex.: datas vindas da planilha)
  const fromVehicle = [];
  for (const v of vehicles) {
    for (const [kind, col] of Object.entries(DOC_SYNC)) {
      if (!v[col] || v[col] > until) continue;
      if (docs.some((d) => d.vehicle_id === v.id && d.kind === kind)) continue;
      fromVehicle.push({ vehicle_id: v.id, plate: v.plate, kind, kind_label: DOC_KINDS[kind], due_date: v[col], days_left: daysBetween(day, v[col]), source: 'cadastro' });
    }
  }
  const missing = vehicles.map((v) => ({ vehicle_id: v.id, plate: v.plate, faltando: Object.entries(DOC_SYNC).filter(([, col]) => !v[col]).map(([k]) => DOC_KINDS[k]) })).filter((x) => x.faltando.length);
  const list = [...docs, ...fromVehicle].sort((a, b) => (a.due_date < b.due_date ? -1 : 1));
  return { today: day, until, list, missing, summary: { vencidos: list.filter((x) => x.days_left < 0).length, vencendo: list.filter((x) => x.days_left >= 0).length, sem_data: missing.length } };
}

// =========================================================================== 3. chaves

const keyRow = (k) => ({ ...k, status_label: KEY_STATUS[k.status] || k.status, late: k.status === 'retirada' && !!k.expected_back && k.expected_back < f.today() });
const keyMove = (cid, keyId, action, u, extra = {}) => db.prepare('INSERT INTO fleet_key_moves (company_id, key_id, action, holder_name, note, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
  .run(cid, keyId, action, extra.holder_name ?? null, extra.note ?? null, u?.id ?? null, now());

export function vehicleKeys(cid, actor, vehicleId) {
  viewer(actor);
  const v = vehicleOf(cid, actor, vehicleId);
  const keys = db.prepare("SELECT * FROM fleet_keys WHERE vehicle_id = ? ORDER BY status = 'inativa', label").all(v.id).map(keyRow);
  const moves = db.prepare(`SELECT m.*, k.label, u.name AS user_name FROM fleet_key_moves m JOIN fleet_keys k ON k.id = m.key_id LEFT JOIN users u ON u.id = m.user_id
    WHERE k.vehicle_id = ? ORDER BY m.at DESC, m.id DESC LIMIT 50`).all(v.id).map((m) => ({ ...m, action_label: KEY_ACTIONS[m.action] || m.action }));
  return { list: keys, moves };
}

export function addKey(cid, actor, vehicleId, b = {}) {
  const u = editor(actor);
  const v = vehicleOf(cid, actor, vehicleId);
  const label = txt(b.label, 60);
  if (!label) throw fail('NOME_OBRIGATORIO', 'Diga qual é a chave (ex.: Principal, Reserva)');
  if (db.prepare("SELECT 1 FROM fleet_keys WHERE vehicle_id = ? AND lower(label) = lower(?) AND status <> 'inativa'").get(v.id, label)) throw fail('CHAVE_EXISTE', `Já existe a chave "${label}" neste carro`, 409);
  const t = now();
  const id = Number(db.prepare('INSERT INTO fleet_keys (company_id, vehicle_id, label, hook, location, notes, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, v.id, label, txt(b.hook, 30), txt(b.location, 120), txt(b.notes, 500), u.id, t, t).lastInsertRowid);
  keyMove(cid, id, 'cadastro', u, { note: txt(b.location, 120) });
  audit(cid, who(u), 'frota.chave_cadastrada', 'fleet_vehicle', v.id, { key: id, label });
  return vehicleKeys(cid, actor, v.id);
}

/** Retirada / devolução / extravio / inativar. */
export function moveKey(cid, actor, keyId, action, b = {}) {
  const u = editor(actor);
  const k = db.prepare('SELECT * FROM fleet_keys WHERE id = ? AND company_id = ?').get(Number(keyId), cid);
  if (!k) throw fail('NAO_ENCONTRADO', 'Chave não encontrada', 404);
  vehicleOf(cid, actor, k.vehicle_id);
  const t = now();
  const note = txt(b.note, 300);
  if (k.status === 'inativa') throw fail('CHAVE_INATIVA', 'Chave inativa');
  if (action === 'retirada') {
    if (k.status !== 'no_quadro') throw fail('CHAVE_FORA', `A chave não está no quadro (${KEY_STATUS[k.status]}${k.holder_name ? `: ${k.holder_name}` : ''})`, 409);
    const holder = txt(b.holder_name, 120) || u.name || null;
    if (!holder) throw fail('RESPONSAVEL_OBRIGATORIO', 'Com quem a chave vai ficar?');
    const back = dateOrNull(b.expected_back, 'Devolução prevista');
    if (back && back < f.today()) throw fail('DATA_INVALIDA', 'A devolução prevista já passou');
    db.prepare("UPDATE fleet_keys SET status = 'retirada', holder_name = ?, holder_user_id = ?, taken_at = ?, expected_back = ?, updated_at = ? WHERE id = ?").run(holder, Number(b.holder_user_id) || null, t, back, t, k.id);
    keyMove(cid, k.id, 'retirada', u, { holder_name: holder, note });
  } else if (action === 'devolucao') {
    if (!['retirada', 'extraviada'].includes(k.status)) throw fail('CHAVE_NO_QUADRO', 'A chave já está no quadro');
    db.prepare("UPDATE fleet_keys SET status = 'no_quadro', holder_name = NULL, holder_user_id = NULL, taken_at = NULL, expected_back = NULL, location = COALESCE(?, location), updated_at = ? WHERE id = ?").run(txt(b.location, 120), t, k.id);
    keyMove(cid, k.id, 'devolucao', u, { holder_name: k.holder_name, note });
  } else if (action === 'extravio' || action === 'inativada') {
    if (!note || note.length < 5) throw fail('MOTIVO_OBRIGATORIO', 'Conte o que aconteceu (mínimo 5 letras)');
    db.prepare('UPDATE fleet_keys SET status = ?, updated_at = ? WHERE id = ?').run(action === 'extravio' ? 'extraviada' : 'inativa', t, k.id);
    keyMove(cid, k.id, action, u, { holder_name: k.holder_name, note });
  } else throw fail('ACAO_INVALIDA', 'Ação inválida');
  audit(cid, who(u), `frota.chave_${action}`, 'fleet_vehicle', k.vehicle_id, { key: k.id, note });
  return vehicleKeys(cid, actor, k.vehicle_id);
}

/** Quadro de chaves da frota (filtro por situação). */
export function keysBoard(cid, actor, { status = '' } = {}) {
  viewer(actor);
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  const list = db.prepare(`SELECT k.*, v.plate, v.brand, v.model FROM fleet_keys k JOIN fleet_vehicles v ON v.id = k.vehicle_id
    WHERE k.company_id = ? AND (? = '' OR k.status = ?) AND k.status <> 'inativa' ORDER BY k.status = 'no_quadro', v.plate, k.label`).all(cid, status, status)
    .filter((k) => !vis || vis.has(k.vehicle_id)).map(keyRow);
  return { list, summary: { retiradas: list.filter((k) => k.status === 'retirada').length, atrasadas: list.filter((k) => k.late).length, extraviadas: list.filter((k) => k.status === 'extraviada').length } };
}

// =========================================================================== pendências do carro (aba ⚠️ e selo)

f.extraAlerts.push((v, day, out) => {
  if (!ACTIVE(v) || !v.company_id) return [];
  const res = [];
  // preventiva pelo plano (o item "revisão" não repete o aviso de revisão que a Frota já mostra)
  const plans = f.batchMemo(`pm_plans:${v.company_id}`, () => loadPlans(v.company_id)); // 141: uma vez por lote
  if (plans.length) {
    const hasRev = out.some((a) => a.kind === 'revisao' && a.level !== 'info');
    for (const i of pmItemsOf(v, plans, day).items) {
      if (!['vencido', 'proximo'].includes(i.level) || (i.kind === 'revisao' && hasRev)) continue;
      res.push({ kind: 'preventiva', level: i.level, text: pmText(i) });
    }
  }
  // documentos com vencimento que não são CRLV/IPVA/seguro (estes já avisam pelo cadastro do carro)
  const until = addDays(day, f.WARN.doc_days);
  const DOCS = "SELECT vehicle_id, kind, due_date FROM fleet_vehicle_docs WHERE vehicle_id IN %IDS% AND status = 'ativo' AND due_date IS NOT NULL AND due_date <= ? ORDER BY due_date, id";
  for (const d of f.batchRows(`docs:${until}`, v.id, (j) => db.prepare(DOCS.replace('%IDS%', f.BATCH_IDS)).all(j, until)) ?? db.prepare(DOCS.replace('%IDS%', '(?)')).all(v.id, until)) {
    if (DOC_SYNC[d.kind]) continue;
    const left = daysBetween(day, d.due_date);
    res.push({ kind: 'documento', level: left < 0 ? 'vencido' : 'proximo', text: `${DOC_KINDS[d.kind] || d.kind} ${left < 0 ? `venceu há ${-left} dia(s)` : left === 0 ? 'vence hoje' : `vence em ${left} dia(s)`}` });
  }
  const KEYS = "SELECT vehicle_id, label, holder_name, expected_back, status FROM fleet_keys WHERE vehicle_id IN %IDS% AND ((status = 'retirada' AND expected_back IS NOT NULL AND expected_back < ?) OR status = 'extraviada') ORDER BY id";
  for (const k of f.batchRows(`keys:${day}`, v.id, (j) => db.prepare(KEYS.replace('%IDS%', f.BATCH_IDS)).all(j, day)) ?? db.prepare(KEYS.replace('%IDS%', '(?)')).all(v.id, day)) {
    res.push({ kind: 'chave', level: 'vencido', text: k.status === 'extraviada' ? `Chave ${k.label} extraviada` : `Chave ${k.label} com ${k.holder_name || 'alguém'} além do previsto (${k.expected_back.split('-').reverse().join('/')})` });
  }
  return res;
});

// =========================================================================== 4. linha do tempo

export const TIMELINE_KINDS = {
  cadastro: '🆕 Cadastro', compra: '🛒 Compra', saida: '🔑 Saída', devolucao: '↩️ Devolução', manutencao: '🔧 Manutenção', os: '🧰 Ordem de serviço',
  vistoria: '📸 Vistoria', abastecimento: '⛽ Abastecimento', multa: '🧾 Multa', sinistro: '🛡️ Sinistro', assistencia: '🆘 Assistência', documento: '📄 Documento',
  chave: '🗝️ Chave', venda: '🏷️ Venda', edicao: '✏️ Dados editados',
  pneu: '🛞 Pneu', recall: '📢 Recall', // 101
  licitacao: '🏛️ Contrato público', // 107 (src/ligacoes.js)
};
const dOf = (unix) => f.today(unix);

/** Tudo o que aconteceu com o carro, do mais novo para o mais antigo. OS e sinistros só para quem tem a permissão do módulo. */
export function timeline(cid, actor, vehicleId, { kinds = '', limit = 300 } = {}) {
  viewer(actor);
  const v = vehicleOf(cid, actor, vehicleId);
  const ev = [];
  const push = (date, kind, title, detail = null, ref = null, at = null) => { if (date) ev.push({ date, at, kind, kind_label: TIMELINE_KINDS[kind], title, detail, ref }); };
  push(dOf(v.created_at), 'cadastro', 'Cadastrado na frota', null, null, v.created_at);
  if (v.purchase_date) push(v.purchase_date, 'compra', 'Comprado', v.purchase_cents != null ? { valor_cents: v.purchase_cents } : null);
  for (const u of db.prepare('SELECT * FROM fleet_uses WHERE vehicle_id = ? ORDER BY start_date').all(v.id)) {
    const label = f.USE_KINDS[u.kind] || u.kind;
    push(u.start_date, 'saida', `${label}: ${u.customer_name || '—'}`, { km: u.km_out, previsto: u.end_date, contrato: u.contract_ref }, { type: 'uso', id: u.id }, u.created_at);
    if (u.returned_at && u.kind !== 'reserva') push(u.returned_at, 'devolucao', `Devolvido por ${u.customer_name || '—'}`, { km: u.km_in, rodou: u.km_in != null && u.km_out != null ? u.km_in - u.km_out : null, valor_cents: u.amount_cents }, { type: 'uso', id: u.id });
  }
  for (const s of db.prepare("SELECT * FROM fleet_services WHERE vehicle_id = ? AND status <> 'cancelada'").all(v.id)) {
    push(s.date, 'manutencao', `${f.SERVICE_KINDS[s.kind] || s.kind}${s.status === 'agendada' ? ' (agendada)' : ''}`, { descricao: s.description, km: s.km, valor_cents: s.cost_cents, oficina: s.supplier_name }, { type: 'servico', id: s.id }, s.created_at);
  }
  if (has('fleet_work_orders') && can(actor, 'manutencao.ver')) {
    for (const w of db.prepare('SELECT * FROM fleet_work_orders WHERE vehicle_id = ? AND company_id = ?').all(v.id, cid)) {
      const code = `OS-${String(w.number).padStart(5, '0')}`;
      push(w.opened_date, 'os', `${code} aberta`, { problema: w.problem, oficina: w.supplier_name }, { type: 'os', id: w.id }, w.created_at);
      if (w.finished_date) push(w.finished_date, 'os', `${code} concluída`, { custo_cents: w.final_cost_cents }, { type: 'os', id: w.id });
      if (w.status === 'cancelada' && w.canceled_at) push(dOf(w.canceled_at), 'os', `${code} cancelada`, { motivo: w.cancel_reason }, { type: 'os', id: w.id }, w.canceled_at);
    }
  }
  if (has('fleet_inspections')) {
    for (const i of db.prepare('SELECT id, kind, km, created_at FROM fleet_inspections WHERE vehicle_id = ? AND company_id = ?').all(v.id, cid)) push(dOf(i.created_at), 'vistoria', `Vistoria de ${i.kind === 'saida' ? 'saída' : i.kind === 'devolucao' ? 'devolução' : 'rotina'}`, { km: i.km }, { type: 'vistoria', id: i.id }, i.created_at);
  }
  if (has('fleet_fuelings')) {
    for (const x of db.prepare("SELECT id, date, km, liters_milli, amount_cents, station FROM fleet_fuelings WHERE vehicle_id = ? AND company_id = ? AND status = 'ativo'").all(v.id, cid)) {
      push(x.date, 'abastecimento', `Abastecimento ${(x.liters_milli / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} L`, { km: x.km, valor_cents: x.amount_cents, posto: x.station }, { type: 'abastecimento', id: x.id });
    }
  }
  if (has('fleet_fines')) {
    for (const x of db.prepare('SELECT id, infraction_date, description, ait, amount_cents, status FROM fleet_fines WHERE company_id = ? AND (vehicle_id = ? OR plate = ?)').all(cid, v.id, v.plate)) push(x.infraction_date, 'multa', x.description || x.ait || 'Multa', { valor_cents: x.amount_cents, situacao: x.status }, { type: 'multa', id: x.id });
  }
  if (has('fleet_claims') && can(actor, 'sinistros.ver')) {
    for (const x of db.prepare('SELECT id, number, kind, status, occurred_date, description FROM fleet_claims WHERE vehicle_id = ? AND company_id = ?').all(v.id, cid)) push(x.occurred_date, 'sinistro', `SIN-${String(x.number).padStart(5, '0')} (${x.kind})`, { descricao: x.description, situacao: x.status }, { type: 'sinistro', id: x.id });
  }
  if (has('ass_calls') && (can(actor, 'assistencia.ver') || can(actor, 'assistencia.atender'))) {
    for (const x of db.prepare('SELECT id, number, kind, status, created_at FROM ass_calls WHERE vehicle_id = ? AND company_id = ?').all(v.id, cid)) push(dOf(x.created_at), 'assistencia', `ASS-${String(x.number).padStart(5, '0')} (${x.kind})`, { situacao: x.status }, { type: 'assistencia', id: x.id }, x.created_at);
  }
  for (const d of db.prepare('SELECT * FROM fleet_vehicle_docs WHERE vehicle_id = ?').all(v.id)) push(dOf(d.created_at), 'documento', `${DOC_KINDS[d.kind] || d.kind}${d.status === 'cancelado' ? ' (cancelado)' : ''}`, { vencimento: d.due_date, numero: d.number }, { type: 'documento', id: d.id }, d.created_at);
  for (const m of db.prepare('SELECT m.*, k.label FROM fleet_key_moves m JOIN fleet_keys k ON k.id = m.key_id WHERE k.vehicle_id = ?').all(v.id)) push(dOf(m.at), 'chave', `Chave ${m.label}: ${KEY_ACTIONS[m.action] || m.action}`, { com: m.holder_name, obs: m.note }, null, m.at);
  if (has('fleet_tire_moves')) { // 101: pneus montados, desmontados, rodízio e medições neste carro
    const ACT = { montagem: 'montado', desmontagem: 'desmontado', rodizio: 'rodízio', medicao: 'sulco medido', conserto: 'conserto' };
    for (const m of db.prepare('SELECT m.*, t.code FROM fleet_tire_moves m JOIN fleet_tires t ON t.id = m.tire_id WHERE m.vehicle_id = ? AND m.company_id = ?').all(v.id, cid)) {
      push(m.date, 'pneu', `Pneu ${m.code}: ${ACT[m.action] || m.action}`, { km: m.vehicle_km, sulco_mm: m.tread_um != null ? m.tread_um / 1000 : null, custo_cents: m.cost_cents, obs: m.note }, null, m.at);
    }
  }
  if (has('fleet_recall_vehicles')) {
    for (const x of db.prepare('SELECT rv.*, r.title FROM fleet_recall_vehicles rv JOIN fleet_recalls r ON r.id = rv.recall_id WHERE rv.vehicle_id = ? AND rv.company_id = ?').all(v.id, cid)) {
      push(dOf(x.created_at), 'recall', `Recall: ${x.title}`, null, { type: 'recall', id: x.recall_id }, x.created_at);
      if (x.done_date) push(x.done_date, 'recall', `Recall feito: ${x.title}`, { km: x.done_km, protocolo: x.protocol }, { type: 'recall', id: x.recall_id });
    }
  }
  if (has('gov_contract_vehicles')) { // 107: carro alocado/substituído/retirado de contrato público (src/ligacoes.js)
    for (const a of db.prepare('SELECT a.*, c.organ, c.number FROM gov_contract_vehicles a JOIN gov_contracts c ON c.id = a.contract_id WHERE a.vehicle_id = ? AND a.company_id = ?').all(v.id, cid)) {
      const label = `${a.number ? `contrato ${a.number}` : `contrato #${a.contract_id}`} — ${a.organ}`;
      push(a.start_date, 'licitacao', `${a.replaces_id ? 'Entrou como substituto' : 'Alocado'} no ${label} (${a.role === 'reserva' ? 'reserva' : 'titular'})`, a.notes ? { obs: a.notes } : null, { type: 'contrato_publico', id: a.contract_id }, a.created_at);
      if (a.end_date) push(a.end_date, 'licitacao', `Saiu do ${label}`, { motivo: a.end_reason }, { type: 'contrato_publico', id: a.contract_id }, a.ended_at);
    }
  }
  if (has('fleet_disposal_log')) {
    for (const x of db.prepare('SELECT l.*, d.id AS disposal_id FROM fleet_disposal_log l JOIN fleet_disposals d ON d.id = l.disposal_id WHERE d.vehicle_id = ?').all(v.id)) push(dOf(x.at), 'venda', x.text, null, { type: 'venda', id: x.disposal_id }, x.at);
  }
  for (const a of db.prepare("SELECT action, detail, at FROM audit_log WHERE company_id = ? AND entity = 'fleet_vehicle' AND entity_id = ? AND action = 'frota.veiculo_editado'").all(cid, String(v.id))) {
    let det = null; try { det = JSON.parse(a.detail || 'null'); } catch { det = null; }
    push(dOf(a.at), 'edicao', 'Dados do carro editados', det?.campos ? { campos: det.campos.join(', ') } : null, null, a.at);
  }
  const want = String(kinds || '').split(',').filter((k) => TIMELINE_KINDS[k]);
  const list = (want.length ? ev.filter((e) => want.includes(e.kind)) : ev)
    .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : (b.at || 0) - (a.at || 0)));
  const counts = {};
  for (const e of ev) counts[e.kind] = (counts[e.kind] || 0) + 1;
  return { vehicle: { id: v.id, plate: v.plate, brand: v.brand, model: v.model, year: v.year }, total: list.length, list: list.slice(0, Math.min(2000, Math.max(1, Number(limit) || 300))), counts, kinds: TIMELINE_KINDS };
}

// =========================================================================== rotas (montadas dentro de /api/frota)

const docUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOC_BYTES, files: 1 } });

export function gestaoRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Frota/gestão:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const one = (sql) => (c, id) => db.prepare(sql).pluck().get(id, c) ?? undefined;
  r.use('/documentos/:id', scopeGuard(auth, one('SELECT vehicle_id FROM fleet_vehicle_docs WHERE id = ? AND company_id = ?')));
  r.use('/chaves/:id', scopeGuard(auth, one('SELECT vehicle_id FROM fleet_keys WHERE id = ? AND company_id = ?')));

  r.get('/gestao/meta', auth, wrap((req) => {
    viewer(actor(req));
    return { doc_cost_kinds: DOC_COST_KINDS, pm_kinds: PM_KINDS, pm_levels: PM_LEVELS, doc_kinds: DOC_KINDS, doc_sync: DOC_SYNC, doc_status: DOC_STATUS, key_status: KEY_STATUS, timeline_kinds: TIMELINE_KINDS, warn: f.WARN, can_edit: can(actor(req), 'frota.editar'), today: f.today() };
  }));
  // preventiva
  r.get('/preventiva/planos', auth, wrap((req) => listPlans(cid(req), actor(req))));
  r.post('/preventiva/planos', auth, wrap((req) => savePlan(cid(req), actor(req), null, req.body || {})));
  r.put('/preventiva/planos/:pid', auth, wrap((req) => savePlan(cid(req), actor(req), req.params.pid, req.body || {})));
  r.get('/preventiva/agenda', auth, wrap((req) => pmAgenda(cid(req), actor(req), { days: req.query.days, level: String(req.query.level || '') })));
  r.get('/veiculos/:id/preventiva', auth, wrap((req) => vehiclePm(cid(req), actor(req), req.params.id)));
  r.put('/veiculos/:id/preventiva/plano', auth, wrap((req) => setVehiclePlan(cid(req), actor(req), req.params.id, req.body?.plan_id)));
  r.post('/veiculos/:id/preventiva/agendar', auth, wrap((req) => scheduleItem(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/veiculos/:id/preventiva/feito', auth, wrap((req) => registerDone(cid(req), actor(req), req.params.id, req.body || {})));
  // documentos
  r.get('/documentos', auth, wrap((req) => docsOverview(cid(req), actor(req), { days: req.query.days })));
  r.get('/veiculos/:id/documentos', auth, wrap((req) => vehicleDocs(cid(req), actor(req), req.params.id)));
  r.post('/veiculos/:id/documentos', auth, docUpload.single('file'), wrap((req) => addDoc(cid(req), actor(req), req.params.id, req.body || {}, req.file || null)));
  r.post('/documentos/:id/cancelar', auth, wrap((req) => cancelDoc(cid(req), actor(req), req.params.id, req.body || {})));
  r.get('/documentos/:id/arquivo', auth, (req, res) => {
    try {
      const x = readDocFile(cid(req), actor(req), req.params.id);
      res.set({ 'Content-Type': x.mime, 'Content-Disposition': `${req.query.view === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(x.name)}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" });
      res.send(x.buffer);
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
  // chaves
  r.get('/chaves', auth, wrap((req) => keysBoard(cid(req), actor(req), { status: String(req.query.status || '') })));
  r.get('/veiculos/:id/chaves', auth, wrap((req) => vehicleKeys(cid(req), actor(req), req.params.id)));
  r.post('/veiculos/:id/chaves', auth, wrap((req) => addKey(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/chaves/:id/:acao', auth, wrap((req) => moveKey(cid(req), actor(req), req.params.id, req.params.acao, req.body || {})));
  // linha do tempo
  r.get('/veiculos/:id/linha-do-tempo', auth, wrap((req) => timeline(cid(req), actor(req), req.params.id, { kinds: req.query.kinds, limit: req.query.limit })));
  return r;
}
