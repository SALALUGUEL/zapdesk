// ---------------------------------------------------------------------------
// Frota › 🛞 Pneus (frente SAL FLEET, migração 101_frota_pneus).
//  - Cadastro do pneu pela identificação (número de fogo / marcação da empresa), marca, modelo, medida, DOT,
//    compra (data, valor, fornecedor), sulco novo e vida útil esperada em km (informada pela empresa, opcional).
//  - Montagem por POSIÇÃO no carro (dianteiro/traseiro esquerdo/direito, internos do rodado duplo e estepe);
//    desmontagem para o estoque, para a recapagem ou para o descarte; RODÍZIO entre as posições do mesmo carro.
//  - Km do pneu = km acumulado nas montagens anteriores + km do carro desde a montagem atual.
//  - Medição de SULCO (mm) com o km do carro; desgaste por 1.000 km e km que ainda resta até o limite.
//  - Recapagem: envio e retorno (custo, novo sulco); cada recapagem abre uma "vida" nova do pneu.
//  - Custo por km do pneu = (compra + recapagens + consertos) ÷ km rodados; comparativo por marca/modelo.
//  - Pendência do carro (aba ⚠️): pneu montado com sulco no limite ou a menos de 1 mm dele, ou que passou da vida útil.
//    LIMITE LEGAL: 1,6 mm — Resolução CONTRAN nº 913/2022, art. 4º ("Fica proibida a circulação de veículo automotor
//    equipado com pneu cujo desgaste da banda de rodagem tenha atingido os indicadores, ou cuja profundidade
//    remanescente da banda de rodagem seja inferior a 1,6 mm"). Fonte oficial:
//    https://www.gov.br/transportes/pt-br/assuntos/transito/conteudo-contran/resolucoes/resolucao-contran-no-913-de-28-de-marco-de-2022
//    A empresa pode usar um limite de troca MAIOR por pneu (nunca menor que o legal).
// Permissões: frota.ver (ver) e frota.editar (alterar). Só pessoas alteram (o Lion não). Escopo de unidade (M07).
// Nada é apagado: pneu descartado continua no histórico. Documentação: docs/FROTA.md › "Pneus".
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { comTeto, levarTeto, tetoDe } from '../core/lista-teto.js'; // 221 (P-219a): a lista informa o total do filtro
import { migration } from '../core/migrate.js';
import { audit, companyOf } from '../core/tenancy.js';
import { isoDate } from '../core/validate.js';
import { can, requirePerm, PermissionError } from '../core/permissions.js';
import { scopeOf, assertVehicleInScope, visibleVehicleIds, scopeGuard } from '../core/escopo.js';
import * as f from './store.js';

migration('101_frota_pneus', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS fleet_tires (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    code TEXT NOT NULL,                       -- número de fogo / identificação da empresa
    brand TEXT, model TEXT, size TEXT, dot TEXT,
    purchase_date TEXT, purchase_cents INTEGER, supplier_name TEXT,
    tread_new_um INTEGER,                     -- sulco do pneu novo, em micrômetros (8,0 mm = 8000)
    tread_min_um INTEGER NOT NULL DEFAULT 1600, -- limite de troca (nunca abaixo do legal de 1,6 mm)
    expected_km INTEGER,                      -- vida útil esperada informada pela empresa (opcional)
    status TEXT NOT NULL DEFAULT 'estoque',   -- estoque | montado | recapagem | descartado
    vehicle_id INTEGER, position TEXT, mounted_km INTEGER, mounted_date TEXT,
    km_before INTEGER NOT NULL DEFAULT 0,     -- km rodados nas montagens anteriores
    life INTEGER NOT NULL DEFAULT 0,          -- 0 = original; cada recapagem soma 1
    last_tread_um INTEGER, last_tread_km INTEGER, last_tread_date TEXT,
    notes TEXT, discard_reason TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tires_company ON fleet_tires(company_id, status);
  CREATE INDEX IF NOT EXISTS idx_tires_vehicle ON fleet_tires(vehicle_id, status);
  CREATE TABLE IF NOT EXISTS fleet_tire_moves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    tire_id INTEGER NOT NULL REFERENCES fleet_tires(id),
    action TEXT NOT NULL,                     -- cadastro | montagem | desmontagem | rodizio | medicao | recapagem_envio | recapagem_retorno | conserto | descarte
    date TEXT NOT NULL,
    vehicle_id INTEGER, position TEXT, from_position TEXT,
    vehicle_km INTEGER, tire_km INTEGER,      -- km do carro e km acumulado do pneu no momento
    tread_um INTEGER, cost_cents INTEGER, supplier_name TEXT, life INTEGER,
    note TEXT, user_id INTEGER, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tire_moves ON fleet_tire_moves(tire_id, at);
  CREATE INDEX IF NOT EXISTS idx_tire_moves_vehicle ON fleet_tire_moves(vehicle_id, at);`);
});

export const LEGAL_MIN_UM = 1600; // Resolução CONTRAN nº 913/2022, art. 4º (ver cabeçalho)
export const WARN_UM = 1000;      // aviso quando faltar menos de 1 mm para o limite de troca
export const POSITIONS = {
  de: 'Dianteiro esquerdo', dd: 'Dianteiro direito', te: 'Traseiro esquerdo', td: 'Traseiro direito',
  tei: 'Traseiro esquerdo interno (rodado duplo)', tdi: 'Traseiro direito interno (rodado duplo)', estepe: 'Estepe',
};
export const TIRE_STATUS = { estoque: 'No estoque', montado: 'Montado', recapagem: 'Na recapagem', descartado: 'Descartado' };
export const MOVE_ACTIONS = {
  cadastro: 'Cadastrado', montagem: 'Montado', desmontagem: 'Desmontado', rodizio: 'Rodízio', medicao: 'Sulco medido',
  recapagem_envio: 'Enviado para recapagem', recapagem_retorno: 'Voltou da recapagem', conserto: 'Conserto', descarte: 'Descartado',
};

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const int = (v, max = 9_999_999) => {
  if (v === '' || v == null) return null;
  const s = String(v).replace(/\s|km/gi, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Math.round(Number(s));
  return Number.isFinite(n) && n >= 0 && n <= max ? n : undefined;
};
/** "7,5" / "7.5" / 7.5 (mm) → micrômetros. */
export const mmToUm = (v) => {
  if (v === '' || v == null) return null;
  const n = Number(String(v).replace(/\s|mm/gi, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 && n <= 40 ? Math.round(n * 1000) : undefined;
};
const cents = (v) => {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : undefined;
  const s = String(v).replace(/[R$\s]/g, '');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s);
  return Number.isFinite(n) && n >= 0 && n < 1e9 ? Math.round(n * 100) : undefined;
};
const dateOr = (v, label, fb = null) => { if (v === '' || v == null) return fb; const d = isoDate(v); if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`); return d; };
const mm = (um) => (um == null ? null : um / 1000);

function editor(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe alteram os pneus (o Lion apenas consulta)');
  requirePerm(actor, 'frota.editar');
  return actor.user;
}
function viewer(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe veem os pneus');
  requirePerm(actor, 'frota.ver');
  return actor.user;
}
function vehicleOf(cid, actor, id) {
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), v.id);
  return v;
}
function tireOf(cid, actor, id) {
  const t = db.prepare('SELECT * FROM fleet_tires WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!t) throw fail('NAO_ENCONTRADO', 'Pneu não encontrado', 404);
  if (t.vehicle_id) assertVehicleInScope(cid, scopeOf(actor, cid), t.vehicle_id);
  return t;
}
const who = (u) => ({ type: 'user', id: u.id });

/** Km rodados pelo pneu até agora (ou até o km do carro informado). */
export function tireKm(t, vehicleKm = null) {
  if (t.status !== 'montado' || t.mounted_km == null) return t.km_before;
  const vk = vehicleKm ?? db.prepare('SELECT km FROM fleet_vehicles WHERE id = ?').pluck().get(t.vehicle_id);
  return t.km_before + Math.max(0, (vk ?? t.mounted_km) - t.mounted_km);
}
const totalCost = (t) => (t.purchase_cents || 0) + (db.prepare("SELECT COALESCE(SUM(cost_cents), 0) FROM fleet_tire_moves WHERE tire_id = ? AND action IN ('recapagem_retorno', 'conserto')").pluck().get(t.id) || 0);

/** Situação calculada do pneu: km, custo por km, desgaste e quanto ainda roda. */
export function tireView(t) {
  const km = tireKm(t);
  const cost = totalCost(t);
  // desgaste: do sulco de referência (novo, ou o primeiro medido nesta vida) até a última medição
  const ref = db.prepare("SELECT tread_um, tire_km FROM fleet_tire_moves WHERE tire_id = ? AND tread_um IS NOT NULL AND life = ? ORDER BY at, id LIMIT 1").get(t.id, t.life);
  const startUm = t.life === 0 && t.tread_new_um ? t.tread_new_um : ref?.tread_um ?? null;
  const startKm = t.life === 0 && t.tread_new_um ? 0 : ref?.tire_km ?? null;
  let wearPer1000 = null; let kmLeft = null;
  if (startUm != null && t.last_tread_um != null && t.last_tread_km != null && startKm != null && t.last_tread_km > startKm && startUm > t.last_tread_um) {
    wearPer1000 = Math.round(((startUm - t.last_tread_um) / (t.last_tread_km - startKm)) * 1000);
    if (wearPer1000 > 0) kmLeft = Math.max(0, Math.round(((t.last_tread_um - t.tread_min_um) / wearPer1000) * 1000) - (km - t.last_tread_km));
  }
  let level = 'ok';
  if (t.status === 'montado') {
    if (t.last_tread_um != null && t.last_tread_um <= t.tread_min_um) level = 'vencido';
    else if (t.last_tread_um != null && t.last_tread_um < t.tread_min_um + WARN_UM) level = 'proximo';
    else if (t.expected_km && km >= t.expected_km) level = 'proximo';
  }
  return {
    ...t, status_label: TIRE_STATUS[t.status] || t.status, position_label: t.position ? POSITIONS[t.position] || t.position : null,
    tread_new_mm: mm(t.tread_new_um), tread_min_mm: mm(t.tread_min_um), last_tread_mm: mm(t.last_tread_um),
    km, total_cost_cents: cost, cost_per_km_cents: km > 0 && cost > 0 ? Math.round((cost / km) * 10000) / 10000 : null,
    wear_um_per_1000km: wearPer1000, km_left: kmLeft, level,
  };
}
const move = (cid, t, action, u, x = {}) => db.prepare(`INSERT INTO fleet_tire_moves (company_id, tire_id, action, date, vehicle_id, position, from_position, vehicle_km, tire_km, tread_um, cost_cents, supplier_name, life, note, user_id, at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, t.id, action, x.date || f.today(), x.vehicle_id ?? null, x.position ?? null, x.from_position ?? null, x.vehicle_km ?? null, x.tire_km ?? null,
  x.tread_um ?? null, x.cost_cents ?? null, x.supplier_name ?? null, x.life ?? t.life, x.note ?? null, u?.id ?? null, now());

// ---------------------------------------------------------------- cadastro

function tireData(b, cur = {}) {
  const code = txt(b.code ?? cur.code, 40);
  if (!code) throw fail('CODIGO_OBRIGATORIO', 'Informe a identificação do pneu (número de fogo ou marcação da empresa)');
  const treadNew = b.tread_new_mm !== undefined ? mmToUm(b.tread_new_mm) : cur.tread_new_um ?? null;
  const treadMin = b.tread_min_mm !== undefined && b.tread_min_mm !== '' ? mmToUm(b.tread_min_mm) : cur.tread_min_um ?? LEGAL_MIN_UM;
  if (treadNew === undefined || treadMin === undefined) throw fail('SULCO_INVALIDO', 'Sulco inválido (use milímetros, ex.: 7,5)');
  if (treadMin < LEGAL_MIN_UM) throw fail('LIMITE_ABAIXO_DO_LEGAL', 'O limite de troca não pode ser menor que 1,6 mm (Resolução CONTRAN nº 913/2022, art. 4º)');
  if (treadNew != null && treadNew <= treadMin) throw fail('SULCO_INVALIDO', 'O sulco do pneu novo precisa ser maior que o limite de troca');
  const expected = b.expected_km !== undefined ? int(b.expected_km) : cur.expected_km ?? null;
  const price = b.purchase !== undefined ? cents(b.purchase) : cur.purchase_cents ?? null;
  if (expected === undefined) throw fail('KM_INVALIDO', 'Vida útil esperada inválida');
  if (price === undefined) throw fail('VALOR_INVALIDO', 'Valor de compra inválido');
  const pick = (k, max) => (b[k] !== undefined ? txt(b[k], max) : cur[k] ?? null);
  return {
    code, brand: pick('brand', 60), model: pick('model', 80), size: pick('size', 40), dot: pick('dot', 20), supplier_name: pick('supplier_name', 160), notes: pick('notes', 1000),
    purchase_date: b.purchase_date !== undefined ? dateOr(b.purchase_date, 'Data da compra') : cur.purchase_date ?? null,
    purchase_cents: price, tread_new_um: treadNew, tread_min_um: treadMin, expected_km: expected || null,
  };
}
const codeTaken = (cid, code, exceptId = 0) => db.prepare("SELECT 1 FROM fleet_tires WHERE company_id = ? AND upper(code) = upper(?) AND status <> 'descartado' AND id <> ?").get(cid, code, exceptId);

export function createTire(cid, actor, b = {}) {
  const u = editor(actor);
  const x = tireData(b);
  if (codeTaken(cid, x.code)) throw fail('CODIGO_REPETIDO', `Já existe um pneu ativo com a identificação ${x.code}`);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO fleet_tires (company_id, code, brand, model, size, dot, purchase_date, purchase_cents, supplier_name, tread_new_um, tread_min_um, expected_km, notes, last_tread_um, last_tread_km, last_tread_date, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, x.code, x.brand, x.model, x.size, x.dot, x.purchase_date, x.purchase_cents, x.supplier_name, x.tread_new_um, x.tread_min_um, x.expected_km, x.notes,
    x.tread_new_um, x.tread_new_um != null ? 0 : null, x.tread_new_um != null ? x.purchase_date || f.today() : null, u.id, t, t).lastInsertRowid);
  const row = db.prepare('SELECT * FROM fleet_tires WHERE id = ?').get(id);
  move(cid, row, 'cadastro', u, { date: x.purchase_date || f.today(), tread_um: x.tread_new_um, tire_km: 0, supplier_name: x.supplier_name });
  audit(cid, who(u), 'frota.pneu_cadastrado', 'fleet_tire', id, { code: x.code });
  if (b.vehicle_id && b.position) return mountTire(cid, actor, id, { vehicle_id: b.vehicle_id, position: b.position, km: b.km, date: b.date });
  return tireDetail(cid, actor, id);
}

export function updateTire(cid, actor, id, b = {}) {
  const u = editor(actor);
  const cur = tireOf(cid, actor, id);
  if (cur.status === 'descartado') throw fail('DESCARTADO', 'Pneu descartado não se edita');
  const x = tireData(b, cur);
  if (codeTaken(cid, x.code, cur.id)) throw fail('CODIGO_REPETIDO', `Já existe um pneu ativo com a identificação ${x.code}`);
  db.prepare(`UPDATE fleet_tires SET code = ?, brand = ?, model = ?, size = ?, dot = ?, purchase_date = ?, purchase_cents = ?, supplier_name = ?, tread_new_um = ?, tread_min_um = ?, expected_km = ?, notes = ?, updated_at = ? WHERE id = ?`)
    .run(x.code, x.brand, x.model, x.size, x.dot, x.purchase_date, x.purchase_cents, x.supplier_name, x.tread_new_um, x.tread_min_um, x.expected_km, x.notes, now(), cur.id);
  audit(cid, who(u), 'frota.pneu_editado', 'fleet_tire', cur.id, {});
  return tireDetail(cid, actor, cur.id);
}

// ---------------------------------------------------------------- montagem, desmontagem e rodízio

function vehicleKmAt(v, b) {
  const km = int(b.km);
  if (km === undefined) throw fail('KM_INVALIDO', 'Km do carro inválido');
  const val = km ?? v.km;
  if (val == null) throw fail('KM_OBRIGATORIO', 'Informe o km do carro (o carro ainda não tem km registrado)');
  return val;
}

/** 107: funções chamadas depois de montar (cada uma em try/catch; nunca impedem a montagem). */
export const mountHooks = [];

export function mountTire(cid, actor, id, b = {}) {
  const u = editor(actor);
  const t = tireOf(cid, actor, id);
  if (t.status !== 'estoque') throw fail('SITUACAO_INVALIDA', `O pneu está ${TIRE_STATUS[t.status].toLowerCase()}: só pneu do estoque é montado`, 409);
  const v = vehicleOf(cid, actor, b.vehicle_id);
  if (['vendido', 'inativo'].includes(v.status)) throw fail('VEICULO_INVALIDO', 'Este carro não está ativo na frota');
  const pos = POSITIONS[b.position] ? b.position : null;
  if (!pos) throw fail('POSICAO_INVALIDA', 'Escolha a posição do pneu no carro');
  const busy = db.prepare("SELECT code FROM fleet_tires WHERE vehicle_id = ? AND position = ? AND status = 'montado'").pluck().get(v.id, pos);
  if (busy) throw fail('POSICAO_OCUPADA', `A posição ${POSITIONS[pos].toLowerCase()} já tem o pneu ${busy}: desmonte-o antes (ou faça o rodízio)`, 409);
  const km = vehicleKmAt(v, b);
  const date = dateOr(b.date, 'Data', f.today());
  db.transaction(() => {
    db.prepare("UPDATE fleet_tires SET status = 'montado', vehicle_id = ?, position = ?, mounted_km = ?, mounted_date = ?, updated_at = ? WHERE id = ?").run(v.id, pos, km, date, now(), t.id);
    move(cid, t, 'montagem', u, { date, vehicle_id: v.id, position: pos, vehicle_km: km, tire_km: t.km_before, note: txt(b.note, 300) });
    f.bumpKm(v, km);
  })();
  audit(cid, who(u), 'frota.pneu_montado', 'fleet_tire', t.id, { vehicle_id: v.id, position: pos });
  for (const h of mountHooks) { try { h(cid, actor, t.id, v, date); } catch (err) { console.error('Pneus: gancho da montagem:', err.message); } } // 107: saída do estoque do pneu que veio do Compras (src/ligacoes.js)
  return tireDetail(cid, actor, t.id);
}

/** Desmonta: destino estoque | recapagem | descarte (descarte pede o motivo). */
export function removeTire(cid, actor, id, b = {}) {
  const u = editor(actor);
  const t = tireOf(cid, actor, id);
  if (t.status !== 'montado') throw fail('SITUACAO_INVALIDA', 'O pneu não está montado', 409);
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ?').get(t.vehicle_id);
  const dest = ['estoque', 'recapagem', 'descarte'].includes(b.dest) ? b.dest : 'estoque';
  const km = vehicleKmAt(v, b);
  if (km < t.mounted_km) throw fail('KM_INVALIDO', `O km informado (${km.toLocaleString('pt-BR')}) é menor que o da montagem (${t.mounted_km.toLocaleString('pt-BR')})`);
  const date = dateOr(b.date, 'Data', f.today());
  const reason = txt(b.reason, 300);
  if (dest === 'descarte' && !reason) throw fail('MOTIVO_OBRIGATORIO', 'Diga o motivo do descarte (desgaste, corte, bolha…)');
  const tread = b.tread_mm !== undefined && b.tread_mm !== '' ? mmToUm(b.tread_mm) : null;
  if (tread === undefined) throw fail('SULCO_INVALIDO', 'Sulco inválido');
  const tkm = t.km_before + (km - t.mounted_km);
  db.transaction(() => {
    const status = dest === 'recapagem' ? 'recapagem' : dest === 'descarte' ? 'descartado' : 'estoque';
    db.prepare(`UPDATE fleet_tires SET status = ?, vehicle_id = NULL, position = NULL, mounted_km = NULL, mounted_date = NULL, km_before = ?,
      last_tread_um = COALESCE(?, last_tread_um), last_tread_km = CASE WHEN ? IS NULL THEN last_tread_km ELSE ? END, last_tread_date = CASE WHEN ? IS NULL THEN last_tread_date ELSE ? END,
      discard_reason = CASE WHEN ? = 'descartado' THEN ? ELSE discard_reason END, updated_at = ? WHERE id = ?`)
      .run(status, tkm, tread, tread, tkm, tread, date, status, reason, now(), t.id);
    move(cid, t, 'desmontagem', u, { date, vehicle_id: v.id, from_position: t.position, vehicle_km: km, tire_km: tkm, tread_um: tread, note: reason });
    if (dest === 'recapagem') move(cid, t, 'recapagem_envio', u, { date, tire_km: tkm, supplier_name: txt(b.supplier_name, 160), note: reason });
    if (dest === 'descarte') move(cid, t, 'descarte', u, { date, tire_km: tkm, note: reason });
    f.bumpKm(v, km);
  })();
  audit(cid, who(u), 'frota.pneu_desmontado', 'fleet_tire', t.id, { vehicle_id: v.id, destino: dest });
  return tireDetail(cid, actor, t.id);
}

/** Rodízio no mesmo carro: moves = [{ tire_id, position }] com as posições finais (sem repetir). */
export function rotate(cid, actor, vehicleId, b = {}) {
  const u = editor(actor);
  const v = vehicleOf(cid, actor, vehicleId);
  const moves = Array.isArray(b.moves) ? b.moves : [];
  if (!moves.length) throw fail('SEM_TROCA', 'Diga a nova posição de cada pneu');
  const mounted = new Map(db.prepare("SELECT * FROM fleet_tires WHERE vehicle_id = ? AND status = 'montado' AND company_id = ?").all(v.id, cid).map((t) => [t.id, t]));
  const final = new Map([...mounted.values()].map((t) => [t.id, t.position]));
  for (const m of moves) {
    const t = mounted.get(Number(m.tire_id));
    if (!t) throw fail('PNEU_INVALIDO', 'Só os pneus montados neste carro entram no rodízio');
    if (!POSITIONS[m.position]) throw fail('POSICAO_INVALIDA', 'Posição inválida');
    final.set(t.id, m.position);
  }
  const used = [...final.values()];
  if (new Set(used).size !== used.length) throw fail('POSICAO_REPETIDA', 'Dois pneus não podem ficar na mesma posição');
  const km = vehicleKmAt(v, b);
  const date = dateOr(b.date, 'Data', f.today());
  let changed = 0;
  db.transaction(() => {
    for (const [tid, pos] of final) {
      const t = mounted.get(tid);
      if (t.position === pos) continue;
      db.prepare('UPDATE fleet_tires SET position = ?, updated_at = ? WHERE id = ?').run(pos, now(), tid);
      move(cid, t, 'rodizio', u, { date, vehicle_id: v.id, position: pos, from_position: t.position, vehicle_km: km, tire_km: tireKm(t, km) });
      changed += 1;
    }
    f.bumpKm(v, km);
  })();
  if (!changed) throw fail('SEM_TROCA', 'Nenhum pneu mudou de posição');
  audit(cid, who(u), 'frota.pneu_rodizio', 'fleet_vehicle', v.id, { pneus: changed });
  return vehicleTires(cid, actor, v.id);
}

// ---------------------------------------------------------------- sulco, recapagem, conserto, descarte

export function measure(cid, actor, id, b = {}) {
  const u = editor(actor);
  const t = tireOf(cid, actor, id);
  if (t.status === 'descartado') throw fail('DESCARTADO', 'Pneu descartado');
  const tread = mmToUm(b.tread_mm);
  if (tread == null || tread === undefined) throw fail('SULCO_INVALIDO', 'Informe o sulco medido em mm (ex.: 4,5)');
  let vkm = null;
  if (t.status === 'montado') { const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ?').get(t.vehicle_id); vkm = vehicleKmAt(v, b); if (vkm < t.mounted_km) throw fail('KM_INVALIDO', 'O km é menor que o da montagem'); f.bumpKm(v, vkm); }
  const tkm = t.status === 'montado' ? t.km_before + (vkm - t.mounted_km) : t.km_before;
  const date = dateOr(b.date, 'Data', f.today());
  db.prepare('UPDATE fleet_tires SET last_tread_um = ?, last_tread_km = ?, last_tread_date = ?, updated_at = ? WHERE id = ?').run(tread, tkm, date, now(), t.id);
  move(cid, t, 'medicao', u, { date, vehicle_id: t.vehicle_id, position: t.position, vehicle_km: vkm, tire_km: tkm, tread_um: tread, note: txt(b.note, 300) });
  audit(cid, who(u), 'frota.pneu_medido', 'fleet_tire', t.id, { sulco_um: tread });
  return tireDetail(cid, actor, t.id);
}

/** Pneu do estoque vai para a recapagem (o desmontado já vai direto pelo removeTire). */
export function sendRecap(cid, actor, id, b = {}) {
  const u = editor(actor);
  const t = tireOf(cid, actor, id);
  if (t.status !== 'estoque') throw fail('SITUACAO_INVALIDA', 'Só pneu do estoque vai para a recapagem (desmonte antes)', 409);
  db.prepare("UPDATE fleet_tires SET status = 'recapagem', updated_at = ? WHERE id = ?").run(now(), t.id);
  move(cid, t, 'recapagem_envio', u, { date: dateOr(b.date, 'Data', f.today()), tire_km: t.km_before, supplier_name: txt(b.supplier_name, 160), note: txt(b.note, 300) });
  audit(cid, who(u), 'frota.pneu_recapagem', 'fleet_tire', t.id, {});
  return tireDetail(cid, actor, t.id);
}

/** Volta da recapagem: custo, novo sulco; abre uma vida nova do pneu e volta ao estoque. */
export function returnRecap(cid, actor, id, b = {}) {
  const u = editor(actor);
  const t = tireOf(cid, actor, id);
  if (t.status !== 'recapagem') throw fail('SITUACAO_INVALIDA', 'O pneu não está na recapagem', 409);
  const cost = cents(b.cost);
  if (cost === undefined || cost == null) throw fail('VALOR_OBRIGATORIO', 'Informe o custo da recapagem (0 se foi garantia)');
  const tread = mmToUm(b.tread_mm);
  if (tread == null || tread === undefined) throw fail('SULCO_INVALIDO', 'Informe o sulco depois da recapagem (mm)');
  if (tread <= t.tread_min_um) throw fail('SULCO_INVALIDO', 'O sulco depois da recapagem precisa passar do limite de troca');
  const date = dateOr(b.date, 'Data', f.today());
  const life = t.life + 1;
  db.transaction(() => {
    db.prepare("UPDATE fleet_tires SET status = 'estoque', life = ?, last_tread_um = ?, last_tread_km = ?, last_tread_date = ?, updated_at = ? WHERE id = ?").run(life, tread, t.km_before, date, now(), t.id);
    move(cid, t, 'recapagem_retorno', u, { date, tire_km: t.km_before, tread_um: tread, cost_cents: cost, supplier_name: txt(b.supplier_name, 160), life, note: txt(b.note, 300) });
  })();
  audit(cid, who(u), 'frota.pneu_recapado', 'fleet_tire', t.id, { custo_cents: cost, vida: life });
  return tireDetail(cid, actor, t.id);
}

export function repair(cid, actor, id, b = {}) {
  const u = editor(actor);
  const t = tireOf(cid, actor, id);
  if (t.status === 'descartado') throw fail('DESCARTADO', 'Pneu descartado');
  const cost = cents(b.cost);
  if (cost === undefined || cost == null) throw fail('VALOR_OBRIGATORIO', 'Informe o custo do conserto');
  const note = txt(b.note, 300);
  if (!note) throw fail('DESCRICAO_OBRIGATORIA', 'Descreva o conserto (ex.: furo, manchão)');
  move(cid, t, 'conserto', u, { date: dateOr(b.date, 'Data', f.today()), vehicle_id: t.vehicle_id, position: t.position, tire_km: tireKm(t), cost_cents: cost, supplier_name: txt(b.supplier_name, 160), note });
  audit(cid, who(u), 'frota.pneu_conserto', 'fleet_tire', t.id, { custo_cents: cost });
  return tireDetail(cid, actor, t.id);
}

export function discard(cid, actor, id, b = {}) {
  const u = editor(actor);
  const t = tireOf(cid, actor, id);
  if (t.status === 'montado') throw fail('SITUACAO_INVALIDA', 'Desmonte o pneu antes (escolha "descarte" como destino)', 409);
  if (t.status === 'descartado') throw fail('DESCARTADO', 'Pneu já descartado', 409);
  const reason = txt(b.reason, 300);
  if (!reason) throw fail('MOTIVO_OBRIGATORIO', 'Diga o motivo do descarte');
  db.prepare("UPDATE fleet_tires SET status = 'descartado', discard_reason = ?, updated_at = ? WHERE id = ?").run(reason, now(), t.id);
  move(cid, t, 'descarte', u, { date: dateOr(b.date, 'Data', f.today()), tire_km: t.km_before, note: reason });
  audit(cid, who(u), 'frota.pneu_descartado', 'fleet_tire', t.id, { motivo: reason });
  return tireDetail(cid, actor, t.id);
}

// ---------------------------------------------------------------- leitura

const SEL = 'SELECT t.*, v.plate FROM fleet_tires t LEFT JOIN fleet_vehicles v ON v.id = t.vehicle_id';

export function tireDetail(cid, actor, id) {
  viewer(actor);
  const t = tireOf(cid, actor, id);
  const row = db.prepare(`${SEL} WHERE t.id = ?`).get(t.id);
  const moves = db.prepare(`SELECT m.*, v.plate, u.name AS user_name FROM fleet_tire_moves m LEFT JOIN fleet_vehicles v ON v.id = m.vehicle_id LEFT JOIN users u ON u.id = m.user_id
    WHERE m.tire_id = ? ORDER BY m.at DESC, m.id DESC`).all(t.id)
    .map((m) => ({ ...m, action_label: MOVE_ACTIONS[m.action] || m.action, position_label: m.position ? POSITIONS[m.position] : null, from_position_label: m.from_position ? POSITIONS[m.from_position] : null, tread_mm: mm(m.tread_um) }));
  return { ...tireView(row), moves, can_edit: can(actor, 'frota.editar') };
}

export function listTires(cid, actor, { status = '', q = '' } = {}) {
  viewer(actor);
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  const s = txt(q, 60);
  // 221 (P-219a): o escopo de unidade vai NA CONSULTA (pneu sem carro continua visível), para o corte e o total serem só do que a pessoa enxerga
  const sc = scopeOf(actor, cid);
  const ids = sc ? sc.map(Number).filter((n) => Number.isInteger(n) && n > 0) : null;
  const escopo = !sc ? '' : ` AND (t.vehicle_id IS NULL${ids.length ? ` OR t.vehicle_id IN (SELECT sv.id FROM fleet_vehicles sv WHERE sv.company_id = t.company_id AND sv.unit_id IN (${ids.join(',')}))` : ''})`;
  const brutas = comTeto(`${SEL} WHERE t.company_id = ? AND (? = '' OR t.status = ?) AND (? IS NULL OR upper(t.code || ' ' || COALESCE(t.brand,'') || ' ' || COALESCE(t.model,'') || ' ' || COALESCE(t.size,'') || ' ' || COALESCE(v.plate,'')) LIKE upper(?))${escopo}
    ORDER BY t.status = 'descartado', t.status <> 'montado', v.plate, t.position, t.code`, [cid, status, status, s, s ? `%${s}%` : null], 1000);
  const rows = brutas.filter((t) => !vis || !t.vehicle_id || vis.has(t.vehicle_id)).map(tireView);
  return {
    list: rows, ...tetoDe(levarTeto(brutas, rows)),
    summary: {
      montados: rows.filter((t) => t.status === 'montado').length, estoque: rows.filter((t) => t.status === 'estoque').length,
      recapagem: rows.filter((t) => t.status === 'recapagem').length, no_limite: rows.filter((t) => t.level === 'vencido').length, chegando: rows.filter((t) => t.level === 'proximo').length,
    },
  };
}

/** Pneus do carro por posição (com as posições vazias) e o histórico de movimentos do carro. */
export function vehicleTires(cid, actor, vehicleId) {
  viewer(actor);
  const v = vehicleOf(cid, actor, vehicleId);
  const mounted = db.prepare(`${SEL} WHERE t.vehicle_id = ? AND t.status = 'montado' AND t.company_id = ?`).all(v.id, cid).map(tireView);
  const slots = Object.entries(POSITIONS).map(([k, label]) => ({ position: k, label, tire: mounted.find((t) => t.position === k) || null }));
  const history = db.prepare(`SELECT m.*, t.code FROM fleet_tire_moves m JOIN fleet_tires t ON t.id = m.tire_id WHERE m.vehicle_id = ? AND m.company_id = ? ORDER BY m.at DESC, m.id DESC LIMIT 60`).all(v.id, cid)
    .map((m) => ({ ...m, action_label: MOVE_ACTIONS[m.action] || m.action, position_label: m.position ? POSITIONS[m.position] : null, from_position_label: m.from_position ? POSITIONS[m.from_position] : null, tread_mm: mm(m.tread_um) }));
  return { vehicle: { id: v.id, plate: v.plate, km: v.km }, slots, history, can_edit: can(actor, 'frota.editar') };
}

/** Custo por km por marca/modelo/medida (só pneus com km rodado e custo). */
export function costReport(cid, actor) {
  viewer(actor);
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  const rows = db.prepare(`${SEL} WHERE t.company_id = ?`).all(cid).filter((t) => !vis || !t.vehicle_id || vis.has(t.vehicle_id)).map(tireView);
  const groups = new Map();
  for (const t of rows) {
    if (!(t.km > 0) || !(t.total_cost_cents > 0)) continue;
    const key = [t.brand || '—', t.model || '', t.size || ''].join(' · ');
    const g = groups.get(key) || { key, brand: t.brand, model: t.model, size: t.size, tires: 0, km: 0, cost_cents: 0, discarded: 0, recaps: 0 };
    g.tires += 1; g.km += t.km; g.cost_cents += t.total_cost_cents; g.discarded += t.status === 'descartado' ? 1 : 0; g.recaps += t.life;
    groups.set(key, g);
  }
  const list = [...groups.values()].map((g) => ({ ...g, cost_per_km_cents: Math.round((g.cost_cents / g.km) * 10000) / 10000, avg_km: Math.round(g.km / g.tires) })).sort((a, b) => a.cost_per_km_cents - b.cost_per_km_cents);
  return { list };
}

// pendência do carro (aba ⚠️ e selo): sulco no limite / chegando, vida útil atingida
f.extraAlerts.push((v) => {
  if (!v.company_id || ['vendido', 'inativo'].includes(v.status)) return [];
  const out = [];
  const SQL = "SELECT * FROM fleet_tires WHERE vehicle_id IN %IDS% AND status = 'montado' ORDER BY id";
  const rows = f.batchRows('tires', v.id, (j) => db.prepare(SQL.replace('%IDS%', f.BATCH_IDS)).all(j)) ?? db.prepare(SQL.replace('%IDS%', '(?)')).all(v.id); // 141: em lote nas listas
  for (const t of rows.map((x) => tireView({ ...x }))) {
    const where = `${t.position_label || 'pneu'} (${t.code})`;
    if (t.level === 'vencido') out.push({ kind: 'pneu', level: 'vencido', text: `Pneu ${where} com sulco de ${String(t.last_tread_mm).replace('.', ',')} mm: no limite de troca` });
    else if (t.level === 'proximo') out.push({ kind: 'pneu', level: 'proximo', text: t.last_tread_um != null && t.last_tread_um < t.tread_min_um + WARN_UM ? `Pneu ${where} perto do limite (${String(t.last_tread_mm).replace('.', ',')} mm)` : `Pneu ${where} passou da vida útil esperada (${t.km.toLocaleString('pt-BR')} km)` });
  }
  return out;
});

// ---------------------------------------------------------------- rotas (montadas em /api/frota)

export function pneusRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Frota/pneus:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.use('/pneus/:id', scopeGuard(auth, (c, id) => { const t = db.prepare('SELECT vehicle_id FROM fleet_tires WHERE id = ? AND company_id = ?').get(id, c); return t ? (t.vehicle_id ?? true) : undefined; })); // pneu fora de carro (estoque/recapagem) é da empresa toda
  r.get('/pneus-meta', auth, wrap((req) => { viewer(actor(req)); return { positions: POSITIONS, status: TIRE_STATUS, actions: MOVE_ACTIONS, legal_min_mm: LEGAL_MIN_UM / 1000, can_edit: can(actor(req), 'frota.editar') }; }));
  r.get('/pneus', auth, wrap((req) => listTires(cid(req), actor(req), { status: String(req.query.status || ''), q: String(req.query.q || '') })));
  r.get('/pneus-custo', auth, wrap((req) => costReport(cid(req), actor(req))));
  r.post('/pneus', auth, wrap((req) => createTire(cid(req), actor(req), req.body || {})));
  r.get('/pneus/:id', auth, wrap((req) => tireDetail(cid(req), actor(req), req.params.id)));
  r.put('/pneus/:id', auth, wrap((req) => updateTire(cid(req), actor(req), req.params.id, req.body || {})));
  const acts = { montar: mountTire, desmontar: removeTire, medir: measure, recapagem: sendRecap, 'recapagem-retorno': returnRecap, conserto: repair, descartar: discard };
  r.post('/pneus/:id/:acao', auth, wrap((req) => {
    const fn = acts[req.params.acao];
    if (!fn) throw fail('ACAO_INVALIDA', 'Ação inválida', 404);
    return fn(cid(req), actor(req), req.params.id, req.body || {});
  }));
  r.get('/veiculos/:id/pneus', auth, wrap((req) => vehicleTires(cid(req), actor(req), req.params.id)));
  r.post('/veiculos/:id/pneus/rodizio', auth, wrap((req) => rotate(cid(req), actor(req), req.params.id, req.body || {})));
  return r;
}
