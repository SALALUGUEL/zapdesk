// ---------------------------------------------------------------------------
// FRENTE 170 — PLANO DE MANUTENÇÃO: campos do LOCAVIA (manual "21 - Plano de Manutenção") sobre o plano preventivo da
// SAL (src/frota/gestao.js, que continua calculando a agenda).
//  - Plano: descrição, ativo, KM previsto, periodicidade (meses), tolerância km mínima/máxima e de período
//    mínima/máxima. Itens: produto/serviço (catálogo de serviços ou material do estoque), quantidade, grupo de
//    despesa, tipo Troca/Inspeção, valor médio, ativo. Item sem intervalo próprio herda o do plano.
//    A tolerância mínima vira a antecedência do aviso do item (km e dias) na agenda da SAL.
//  - Modelos de veículos (vários por plano): os carros desses modelos que ainda não têm plano escolhido passam a usar
//    este plano automaticamente (ao salvar o vínculo e em "aplicar aos carros").
//  - Desprezar uma preventiva do carro (situação "Desprezado", com motivo): registra a ocorrência como dispensada e a
//    próxima previsão recomeça dali. Gerar OS a partir dos itens do plano do carro. Relatório CSV da agenda.
// Permissões: frota.ver / frota.editar; gerar OS: manutencao.editar. Documentação: docs/PATRIMONIO-FROTA-170.md
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { requirePerm } from '../core/permissions.js';
import { scopeOf, vehicleInScope } from '../core/escopo.js';
import * as G from './gestao.js';
import * as OS from './ordens.js';
import * as B from './p170-base.js';
import * as O170 from './os-170.js';

const { fail, txt, flag, now, uid, who, cents, enumOf, milli } = B;

migration('170_plano', (d) => {
  const add = (t, c, type) => { if (!hasColumn(t, c)) d.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${type}`); };
  for (const [c, t] of [['km_every', 'INTEGER'], ['months_every', 'INTEGER'], ['tol_km_min', 'INTEGER'], ['tol_km_max', 'INTEGER'], ['tol_months_min', 'INTEGER'], ['tol_months_max', 'INTEGER']]) add('fleet_pm_plans', c, t);
  for (const [c, t] of [['qty_milli', 'INTEGER'], ['expense_group_id', 'INTEGER'], ['item_type', "TEXT NOT NULL DEFAULT 'troca'"], ['avg_cents', 'INTEGER'], ['catalog_id', 'INTEGER'], ['stock_item_id', 'INTEGER']]) add('fleet_pm_items', c, t);
  d.exec(`CREATE TABLE IF NOT EXISTS p170_pm_plan_models (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    plan_id INTEGER NOT NULL REFERENCES fleet_pm_plans(id),
    company_id INTEGER NOT NULL,
    brand TEXT, model TEXT NOT NULL,
    added_by INTEGER, added_at INTEGER NOT NULL, removed_at INTEGER, removed_by INTEGER
  );
  CREATE TABLE IF NOT EXISTS p170_pm_dismissals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL, pm_item_id INTEGER NOT NULL,
    due_km INTEGER, due_date TEXT, reason TEXT NOT NULL,
    service_id INTEGER, user_id INTEGER, at INTEGER NOT NULL
  );`);
});

export const ITEM_TYPES = { troca: 'Troca', inspecao: 'Inspeção' };
const editor = (a) => requirePerm(a, 'frota.editar');
const viewer = (a) => requirePerm(a, 'frota.ver');
const int = (v, label, max = 9_999_999) => { if (v === '' || v == null) return null; const n = Math.round(Number(String(v).replace(/[.\s]|km/gi, '').replace(',', '.'))); if (!Number.isFinite(n) || n < 0 || n > max) throw fail('VALOR_INVALIDO', `${label}: inválido`); return n; };
const norm = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function planFull(cid, actor, id) {
  viewer(actor);
  const p = db.prepare('SELECT * FROM fleet_pm_plans WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!p) throw fail('NAO_ENCONTRADO', 'Plano não encontrado', 404);
  const items = db.prepare(`SELECT i.*, s.name AS catalog_name, st.code AS stock_code, g.name AS expense_group_name FROM fleet_pm_items i LEFT JOIN p170_services s ON s.id = i.catalog_id
    LEFT JOIN stock_items st ON st.id = i.stock_item_id LEFT JOIN p170_expense_groups g ON g.id = i.expense_group_id WHERE i.plan_id = ? ORDER BY i.active DESC, i.id`).all(p.id)
    .map((i) => ({ ...i, qty: i.qty_milli == null ? null : i.qty_milli / 1000, item_type_label: ITEM_TYPES[i.item_type] }));
  return { ...p, items, models: db.prepare('SELECT * FROM p170_pm_plan_models WHERE plan_id = ? AND removed_at IS NULL ORDER BY brand, model').all(p.id) };
}

/** Salva o plano com os campos LOCAVIA (usa gestao.savePlan e completa os campos novos). */
export function savePlanFull(cid, actor, id, b = {}) {
  editor(actor);
  const km = int(b.km_every, 'KM previsto'); const months = int(b.months_every, 'Periodicidade (meses)', 240);
  const tol = { tol_km_min: int(b.tol_km_min, 'Tolerância km mínima'), tol_km_max: int(b.tol_km_max, 'Tolerância km máxima'), tol_months_min: int(b.tol_months_min, 'Tolerância período mínima', 240), tol_months_max: int(b.tol_months_max, 'Tolerância período máxima', 240) };
  const items = Array.isArray(b.items) ? b.items : [];
  const extras = items.map((it, i) => {
    let name = txt(it.name, 120);
    const catalog = B.auxId('p170_services', cid, it.catalog_id, `Item ${i + 1}: serviço`);
    const stock = it.stock_item_id ? (db.prepare('SELECT id FROM stock_items WHERE id = ? AND company_id = ?').pluck().get(Number(it.stock_item_id), cid) ?? (() => { throw fail('ITEM_INVALIDO', `Item ${i + 1}: material não encontrado`); })()) : null;
    if (!name && catalog) name = B.auxName('p170_services', cid, catalog);
    if (!name && stock) name = db.prepare('SELECT description FROM stock_items WHERE id = ?').pluck().get(stock);
    const eg = B.auxId('p170_expense_groups', cid, it.expense_group_id, `Item ${i + 1}: grupo de despesa`);
    return {
      base: { id: it.id, name, kind: it.kind || 'preventiva', every_km: it.every_km || km || '', every_months: it.every_months || months || '', warn_km: it.warn_km ?? tol.tol_km_min ?? '', warn_days: it.warn_days ?? (tol.tol_months_min != null ? tol.tol_months_min * 30 : '') },
      extra: { qty_milli: milli(it.qty, `Item ${i + 1}: quantidade`), expense_group_id: eg, item_type: enumOf(ITEM_TYPES, it.item_type, `Item ${i + 1}: tipo`, 'troca'), avg_cents: cents(it.avg_value, `Item ${i + 1}: valor médio`), catalog_id: catalog, stock_item_id: stock },
      active: it.active === undefined ? 1 : flag(it.active),
    };
  });
  const saved = G.savePlan(cid, actor, id, { name: b.name, brand: b.brand, model: b.model, category: b.category, notes: b.notes, active: b.active, items: extras.map((x) => x.base) });
  const rows = db.prepare('SELECT id, name FROM fleet_pm_items WHERE plan_id = ? AND active = 1 ORDER BY id').all(saved.id);
  db.transaction(() => {
    db.prepare(`UPDATE fleet_pm_plans SET km_every = ?, months_every = ?, tol_km_min = ?, tol_km_max = ?, tol_months_min = ?, tol_months_max = ? WHERE id = ?`).run(km, months, tol.tol_km_min, tol.tol_km_max, tol.tol_months_min, tol.tol_months_max, saved.id);
    for (const x of extras) {
      const row = x.base.id ? rows.find((r) => r.id === Number(x.base.id)) : rows.find((r) => r.name === x.base.name);
      if (!row) continue;
      db.prepare('UPDATE fleet_pm_items SET qty_milli = ?, expense_group_id = ?, item_type = ?, avg_cents = ?, catalog_id = ?, stock_item_id = ?, active = ? WHERE id = ?')
        .run(x.extra.qty_milli, x.extra.expense_group_id, x.extra.item_type, x.extra.avg_cents, x.extra.catalog_id, x.extra.stock_item_id, x.active, row.id);
    }
  })();
  if (Array.isArray(b.models)) setModels(cid, actor, saved.id, b.models);
  audit(cid, who(actor), 'frota.plano_locavia', 'fleet_pm_plan', saved.id, { km, months, ...tol });
  return planFull(cid, actor, saved.id);
}
/** Modelos de veículos do plano. Aplica: carros desses modelos sem plano escolhido passam a usar este plano. */
export function setModels(cid, actor, planId, models = []) {
  editor(actor);
  const p = db.prepare('SELECT id FROM fleet_pm_plans WHERE id = ? AND company_id = ?').get(Number(planId), cid);
  if (!p) throw fail('NAO_ENCONTRADO', 'Plano não encontrado', 404);
  const list = models.slice(0, 100).map((m, i) => { const model = txt(m.model ?? m, 120); if (!model) throw fail('SEM_MODELO', `Modelo ${i + 1}: informe o modelo`); return { brand: txt(m.brand, 60), model }; });
  const t = now();
  db.transaction(() => {
    db.prepare('UPDATE p170_pm_plan_models SET removed_at = ?, removed_by = ? WHERE plan_id = ? AND removed_at IS NULL').run(t, uid(actor), p.id);
    for (const m of list) db.prepare('INSERT INTO p170_pm_plan_models (plan_id, company_id, brand, model, added_by, added_at) VALUES (?, ?, ?, ?, ?, ?)').run(p.id, cid, m.brand, m.model, uid(actor), t);
  })();
  const applied = applyModels(cid, actor, p.id);
  audit(cid, who(actor), 'frota.plano_modelos', 'fleet_pm_plan', p.id, { modelos: list.length, aplicados: applied.length });
  return { models: list, applied };
}
export function applyModels(cid, actor, planId) {
  editor(actor);
  const models = db.prepare('SELECT brand, model FROM p170_pm_plan_models WHERE plan_id = ? AND removed_at IS NULL').all(Number(planId));
  const scope = scopeOf(actor, cid);
  const out = [];
  for (const v of db.prepare("SELECT id, plate, brand, model, version FROM fleet_vehicles WHERE company_id = ? AND pm_plan_id IS NULL AND status NOT IN ('vendido','inativo')").all(cid)) {
    if (!vehicleInScope(cid, scope, v.id)) continue;
    const vm = ` ${norm([v.model, v.version].filter(Boolean).join(' '))} `;
    if (models.some((m) => (!m.brand || norm(m.brand) === norm(v.brand)) && vm.includes(` ${norm(m.model)} `))) {
      db.prepare('UPDATE fleet_vehicles SET pm_plan_id = ?, updated_at = ? WHERE id = ?').run(Number(planId), now(), v.id);
      out.push(v.plate);
    }
  }
  return out;
}
/** Desprezar a preventiva: fica registrada (motivo, quem, quando) e a próxima previsão recomeça desta data/km. */
export function dismiss(cid, actor, vehicleId, b = {}) {
  editor(actor);
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(vehicleId), cid);
  if (!v || !vehicleInScope(cid, scopeOf(actor, cid), v.id)) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  const it = db.prepare('SELECT i.* FROM fleet_pm_items i JOIN fleet_pm_plans p ON p.id = i.plan_id WHERE i.id = ? AND p.company_id = ?').get(Number(b.item_id), cid);
  if (!it) throw fail('NAO_ENCONTRADO', 'Item do plano não encontrado', 404);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Diga por que a preventiva foi desprezada');
  const cur = G.vehiclePm(cid, actor, v.id).items.find((x) => x.item_id === it.id);
  const t = now(); const day = B.today();
  const sid = db.transaction(() => {
    const s = Number(db.prepare(`INSERT INTO fleet_services (company_id, vehicle_id, kind, status, date, km, description, cost_cents, created_by, created_at, updated_at, pm_item_id)
      VALUES (?, ?, ?, 'feita', ?, ?, ?, NULL, ?, ?, ?, ?)`).run(cid, v.id, it.kind === 'revisao' ? 'revisao' : 'preventiva', day, v.km ?? null, `Preventiva DESPREZADA: ${it.name} — ${reason}`, uid(actor), t, t, it.id).lastInsertRowid);
    db.prepare('INSERT INTO p170_pm_dismissals (company_id, vehicle_id, pm_item_id, due_km, due_date, reason, service_id, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(cid, v.id, it.id, cur?.due_km ?? null, cur?.due_date ?? null, reason, s, uid(actor), t);
    return s;
  })();
  audit(cid, who(actor), 'frota.preventiva_desprezada', 'fleet_vehicle', v.id, { item: it.id, motivo: reason, service_id: sid });
  return { ...G.vehiclePm(cid, actor, v.id), dismissals: dismissalsOf(cid, v.id) };
}
export const dismissalsOf = (cid, vid) => db.prepare('SELECT d.*, i.name AS item_name FROM p170_pm_dismissals d JOIN fleet_pm_items i ON i.id = d.pm_item_id WHERE d.company_id = ? AND d.vehicle_id = ? ORDER BY d.id DESC').all(cid, Number(vid));
/** Gerar OS (preventiva) com os itens do plano do carro escolhidos. */
export function generateOrder(cid, actor, vehicleId, b = {}) {
  requirePerm(actor, 'manutencao.editar', 'Sem permissão para abrir ordem de serviço');
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(vehicleId), cid);
  if (!v || !vehicleInScope(cid, scopeOf(actor, cid), v.id)) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  const ids = (Array.isArray(b.item_ids) ? b.item_ids : []).map(Number).filter(Boolean);
  if (!ids.length) throw fail('SEM_SELECAO', 'Escolha os itens do plano');
  const names = ids.map((i) => db.prepare('SELECT i.name FROM fleet_pm_items i JOIN fleet_pm_plans p ON p.id = i.plan_id WHERE i.id = ? AND p.company_id = ?').pluck().get(i, cid) || (() => { throw fail('ITEM_INVALIDO', 'Item do plano não encontrado'); })());
  const w = OS.createOrder(cid, actor, { vehicle_id: v.id, kind: 'preventiva', km: v.km ?? '', problem: `Preventiva: ${names.join(', ')}`.slice(0, 2000), supplier_id: b.supplier_id, supplier_name: b.supplier_name, supplier_doc: b.supplier_doc });
  return O170.addPmItems(cid, actor, w.id, ids);
}
const csvCell = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = `'${s}`; /* 180: sem fórmula no Excel */ return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function agendaCsv(cid, actor, { days = 60 } = {}) {
  const a = G.pmAgenda(cid, actor, { days });
  const head = ['Placa', 'Marca', 'Modelo', 'Plano', 'Item', 'Situação', 'Hodômetro atual', 'Hodômetro previsto', 'Data prevista', 'Último feito'];
  const lines = a.list.map((x) => [x.plate, x.brand, x.model, x.plan, x.name, x.level_label, x.km, x.due_km, B.brDate(x.predicted_date || x.due_date), B.brDate(x.last?.date)].map(csvCell).join(';'));
  return `\ufeff${head.join(';')}\n${lines.join('\n')}\n`;
}
