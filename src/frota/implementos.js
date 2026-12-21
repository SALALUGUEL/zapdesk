// ---------------------------------------------------------------------------
// FRENTE 170 — ATIVOS: IMPLEMENTOS (carretas, reboques…) e classificação de veículos. Paridade com o manual LOCAVIA
// "22 - Cadastros de Ativos: Implementos":
//  - Classificação de veículos (tabela da empresa): descrição, ativo, placa virtual, implemento, linha amarela/verde.
//  - Classificação de cada carro (p170_vehicle_class — tabela própria, sem mexer no cadastro de veículos da frente 169).
//  - Vínculo implemento ↔ veículo trator (engate/desengate com data e quem fez) e histórico do implemento.
//    Um implemento só fica engatado em um trator por vez; o trator não pode ser implemento.
//  - Movimentação conjunta: ao engatar e ao chamar "sincronizar", a situação do implemento acompanha a do trator
//    (locado, disponível, manutenção…). Placas engatadas expostas para contrato/fatura (frente 168 imprime).
//  - Multa na placa do implemento: o implemento é um veículo da frota com placa própria (as multas já são por placa).
// Permissões: frota.ver (ver) e frota.editar (cadastrar, engatar, desengatar). Documentação: docs/PATRIMONIO-FROTA-170.md
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { requirePerm } from '../core/permissions.js';
import { scopeOf, vehicleInScope } from '../core/escopo.js';
import './store.js';
import * as B from './p170-base.js';

const { fail, txt, flag, now, uid, who, date } = B;

migration('170_implementos', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS p170_vehicle_classes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    virtual_plate INTEGER NOT NULL DEFAULT 0,  -- placa virtual
    implement INTEGER NOT NULL DEFAULT 0,      -- é implemento
    yellow_green INTEGER NOT NULL DEFAULT 0,   -- linha amarela/verde (máquinas)
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_p170_vclass ON p170_vehicle_classes(company_id, name);
  CREATE TABLE IF NOT EXISTS p170_vehicle_class (
    vehicle_id INTEGER PRIMARY KEY REFERENCES fleet_vehicles(id),
    company_id INTEGER NOT NULL,
    class_id INTEGER NOT NULL REFERENCES p170_vehicle_classes(id),
    updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS p170_implement_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    tractor_id INTEGER NOT NULL REFERENCES fleet_vehicles(id),
    implement_id INTEGER NOT NULL REFERENCES fleet_vehicles(id),
    coupled_date TEXT NOT NULL, coupled_by INTEGER, coupled_at INTEGER NOT NULL,
    uncoupled_date TEXT, uncoupled_by INTEGER, uncoupled_at INTEGER,
    note TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_p170_impl_tr ON p170_implement_links(tractor_id, uncoupled_at);
  CREATE INDEX IF NOT EXISTS idx_p170_impl_im ON p170_implement_links(implement_id, uncoupled_at);`);
});

const viewer = (a) => requirePerm(a, 'frota.ver');
const editor = (a) => requirePerm(a, 'frota.editar');
const vehicle = (cid, actor, id) => {
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!v || !vehicleInScope(cid, scopeOf(actor, cid), v.id)) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  return v;
};
const classOfVehicle = (vid) => db.prepare('SELECT c.* FROM p170_vehicle_class vc JOIN p170_vehicle_classes c ON c.id = vc.class_id WHERE vc.vehicle_id = ?').get(vid) || null;
export const isImplement = (vid) => !!classOfVehicle(vid)?.implement;

export function listClasses(cid, actor) { viewer(actor); return db.prepare('SELECT * FROM p170_vehicle_classes WHERE company_id = ? ORDER BY active DESC, name').all(cid); }
export function saveClass(cid, actor, id, b = {}) {
  editor(actor);
  const name = txt(b.name, 80); if (!name) throw fail('SEM_DESCRICAO', 'Informe a descrição');
  const vals = { name, active: b.active === undefined ? 1 : flag(b.active), virtual_plate: flag(b.virtual_plate), implement: flag(b.implement), yellow_green: flag(b.yellow_green) };
  const t = now();
  try {
    if (id) {
      const cur = db.prepare('SELECT id FROM p170_vehicle_classes WHERE id = ? AND company_id = ?').get(Number(id), cid);
      if (!cur) throw fail('NAO_ENCONTRADO', 'Classificação não encontrada', 404);
      db.prepare(`UPDATE p170_vehicle_classes SET ${Object.keys(vals).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(vals), t, cur.id);
      audit(cid, who(actor), 'frota.classificacao_editada', 'p170_vehicle_classes', cur.id, vals);
      return db.prepare('SELECT * FROM p170_vehicle_classes WHERE id = ?').get(cur.id);
    }
    const nid = Number(db.prepare('INSERT INTO p170_vehicle_classes (company_id, name, active, virtual_plate, implement, yellow_green, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, vals.name, vals.active, vals.virtual_plate, vals.implement, vals.yellow_green, t, t).lastInsertRowid);
    audit(cid, who(actor), 'frota.classificacao_criada', 'p170_vehicle_classes', nid, vals);
    return db.prepare('SELECT * FROM p170_vehicle_classes WHERE id = ?').get(nid);
  } catch (e) { if (/UNIQUE/.test(e.message)) throw fail('DUPLICADO', 'Já existe essa classificação', 409); throw e; }
}
/** Classificação do carro (vazio = "não definido"). Não deixa desclassificar implemento engatado. */
export function setVehicleClass(cid, actor, vehicleId, classId) {
  editor(actor);
  const v = vehicle(cid, actor, vehicleId);
  if (!classId) {
    if (activeLinkOf(v.id)) throw fail('ENGATADO', 'Desengate o implemento antes de mudar a classificação', 409);
    db.prepare('DELETE FROM p170_vehicle_class WHERE vehicle_id = ?').run(v.id); // classificação é um apontamento (o histórico fica na auditoria)
    audit(cid, who(actor), 'frota.classificacao_veiculo', 'fleet_vehicle', v.id, { class_id: null });
    return { vehicle_id: v.id, class: null };
  }
  const c = db.prepare('SELECT * FROM p170_vehicle_classes WHERE id = ? AND company_id = ? AND active = 1').get(Number(classId), cid);
  if (!c) throw fail('OPCAO_INVALIDA', 'Classificação inválida');
  const prev = classOfVehicle(v.id);
  if (prev?.implement && !c.implement && activeLinkOf(v.id)) throw fail('ENGATADO', 'Desengate o implemento antes de mudar a classificação', 409);
  if (!prev?.implement && c.implement && db.prepare('SELECT 1 FROM p170_implement_links WHERE tractor_id = ? AND uncoupled_at IS NULL').get(v.id)) throw fail('TEM_IMPLEMENTO', 'Este veículo puxa implementos: desengate-os antes de classificá-lo como implemento', 409);
  db.prepare('INSERT INTO p170_vehicle_class (vehicle_id, company_id, class_id, updated_by, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(vehicle_id) DO UPDATE SET class_id = excluded.class_id, updated_by = excluded.updated_by, updated_at = excluded.updated_at')
    .run(v.id, cid, c.id, uid(actor), now());
  audit(cid, who(actor), 'frota.classificacao_veiculo', 'fleet_vehicle', v.id, { class_id: c.id, de: prev?.id ?? null });
  return { vehicle_id: v.id, class: c };
}
const activeLinkOf = (implId) => db.prepare('SELECT * FROM p170_implement_links WHERE implement_id = ? AND uncoupled_at IS NULL').get(implId);

/** Aba do veículo: classificação, implementos engatados (trator) ou histórico de engates (implemento), e os disponíveis. */
export function vehicleImplements(cid, actor, vehicleId) {
  viewer(actor);
  const v = vehicle(cid, actor, vehicleId);
  const cls = classOfVehicle(v.id);
  const scope = scopeOf(actor, cid);
  const q = `SELECT l.*, t.plate AS tractor_plate, i.plate AS implement_plate, i.brand AS implement_brand, i.model AS implement_model, i.status AS implement_status
    FROM p170_implement_links l JOIN fleet_vehicles t ON t.id = l.tractor_id JOIN fleet_vehicles i ON i.id = l.implement_id`;
  const out = { vehicle_id: v.id, plate: v.plate, class: cls, is_implement: !!cls?.implement };
  if (cls?.implement) out.history = db.prepare(`${q} WHERE l.implement_id = ? ORDER BY l.id DESC`).all(v.id);
  else {
    out.implements = db.prepare(`${q} WHERE l.tractor_id = ? AND l.uncoupled_at IS NULL ORDER BY l.id`).all(v.id);
    out.history = db.prepare(`${q} WHERE l.tractor_id = ? ORDER BY l.id DESC LIMIT 200`).all(v.id);
    out.available = db.prepare(`SELECT v.id, v.plate, v.brand, v.model, v.status FROM fleet_vehicles v JOIN p170_vehicle_class vc ON vc.vehicle_id = v.id JOIN p170_vehicle_classes c ON c.id = vc.class_id
      WHERE v.company_id = ? AND c.implement = 1 AND v.status NOT IN ('vendido','inativo') AND NOT EXISTS (SELECT 1 FROM p170_implement_links l WHERE l.implement_id = v.id AND l.uncoupled_at IS NULL) ORDER BY v.plate`).all(cid)
      .filter((x) => vehicleInScope(cid, scope, x.id));
  }
  return out;
}
/** Placas que vão junto no contrato/fatura (trator + implementos engatados). Uso interno (frente 168). */
export function coupledPlates(cid, vehicleId) {
  return db.prepare(`SELECT i.plate FROM p170_implement_links l JOIN fleet_vehicles i ON i.id = l.implement_id WHERE l.company_id = ? AND l.tractor_id = ? AND l.uncoupled_at IS NULL ORDER BY l.id`).pluck().all(cid, Number(vehicleId));
}
const SYNC = ['disponivel', 'locado', 'reservado', 'manutencao', 'uso_interno', 'sinistrado', 'inativo'];
function syncOne(cid, actor, tractor, implId) {
  const i = db.prepare('SELECT id, plate, status FROM fleet_vehicles WHERE id = ?').get(implId);
  if (!i || i.status === tractor.status || !SYNC.includes(tractor.status) || i.status === 'vendido') return null;
  db.prepare('UPDATE fleet_vehicles SET status = ?, updated_at = ? WHERE id = ?').run(tractor.status, now(), i.id);
  audit(cid, who(actor), 'frota.implemento_movimentado', 'fleet_vehicle', i.id, { de: i.status, para: tractor.status, trator: tractor.plate });
  return { plate: i.plate, de: i.status, para: tractor.status };
}
export function couple(cid, actor, tractorId, b = {}) {
  editor(actor);
  const t = vehicle(cid, actor, tractorId);
  if (isImplement(t.id)) throw fail('TRATOR_INVALIDO', 'Implemento não puxa implemento: escolha o veículo trator');
  const ids = (Array.isArray(b.implement_ids) ? b.implement_ids : [b.implement_id]).filter(Boolean).slice(0, 10);
  if (!ids.length) throw fail('SEM_IMPLEMENTO', 'Escolha o(s) implemento(s)');
  const day = date(b.date, 'Data do engate') || B.today();
  const moved = [];
  db.transaction(() => {
    for (const id of ids) {
      const i = vehicle(cid, actor, id);
      if (!isImplement(i.id)) throw fail('NAO_IMPLEMENTO', `${i.plate}: não está classificado como implemento`);
      if (i.status === 'vendido') throw fail('VEICULO_INVALIDO', `${i.plate}: vendido`);
      const cur = activeLinkOf(i.id);
      if (cur) throw fail('JA_ENGATADO', `${i.plate}: já está engatado em outro veículo (desengate antes)`, 409);
      db.prepare('INSERT INTO p170_implement_links (company_id, tractor_id, implement_id, coupled_date, coupled_by, coupled_at, note) VALUES (?, ?, ?, ?, ?, ?, ?)').run(cid, t.id, i.id, day, uid(actor), now(), txt(b.note, 300));
      audit(cid, who(actor), 'frota.implemento_engatado', 'fleet_vehicle', i.id, { trator: t.plate, data: day });
      const m = syncOne(cid, actor, t, i.id); if (m) moved.push(m);
    }
  })();
  return { ...vehicleImplements(cid, actor, t.id), moved };
}
export function uncouple(cid, actor, linkId, b = {}) {
  editor(actor);
  const l = db.prepare('SELECT * FROM p170_implement_links WHERE id = ? AND company_id = ? AND uncoupled_at IS NULL').get(Number(linkId), cid);
  if (!l) throw fail('NAO_ENCONTRADO', 'Engate não encontrado', 404);
  vehicle(cid, actor, l.tractor_id);
  const day = date(b.date, 'Data do desengate') || B.today();
  if (day < l.coupled_date) throw fail('DATA_INVALIDA', 'O desengate é antes do engate');
  db.prepare('UPDATE p170_implement_links SET uncoupled_date = ?, uncoupled_by = ?, uncoupled_at = ?, note = COALESCE(?, note) WHERE id = ?').run(day, uid(actor), now(), txt(b.note, 300), l.id);
  audit(cid, who(actor), 'frota.implemento_desengatado', 'fleet_vehicle', l.implement_id, { trator_id: l.tractor_id, data: day });
  return vehicleImplements(cid, actor, l.tractor_id);
}
/** Movimentação conjunta: leva a situação do trator para os implementos engatados. */
export function syncFromTractor(cid, actor, tractorId) {
  editor(actor);
  const t = vehicle(cid, actor, tractorId);
  const moved = db.prepare('SELECT implement_id FROM p170_implement_links WHERE tractor_id = ? AND uncoupled_at IS NULL').pluck().all(t.id).map((id) => syncOne(cid, actor, t, id)).filter(Boolean);
  return { tractor: t.plate, status: t.status, moved };
}
