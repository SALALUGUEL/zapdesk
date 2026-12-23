// ---------------------------------------------------------------------------
// Retirada (check-out) e devolução (check-in) ligadas à reserva e ao contrato.
// Documentação: docs/FROTA.md (seção "Saída ligada à reserva") e docs/CONTRATOS.md.
//
//  - Na saída do carro (fleet_uses) dá para escolher o pedido de reserva aprovado/
//    confirmado e/ou o contrato. O sistema sugere os pedidos em aberto (a categoria do
//    carro primeiro) e completa cliente, CPF/CNPJ, WhatsApp, devolução prevista e nº do
//    contrato a partir deles.
//  - O pedido de reserva NÃO ganha estados novos (o fluxo comercial termina em
//    "confirmada" e as vagas por categoria dependem disso). A situação da locação é
//    calculada a partir das saídas ligadas: aguardando retirada → em andamento (carro
//    com o cliente) → concluída (carro devolvido).
//  - Da reserva e do contrato dá para ver a saída, a devolução, o km e as vistorias.
//  - Obrigatoriedade configurável por empresa (padrão: NÃO obrigatório). Quando
//    obrigatório, a saída de LOCAÇÃO sem reserva/contrato exige justificativa (fica
//    gravada e na auditoria). Uso interno, carro substituto e reserva de carro não exigem.
//  - Só funcionário registra saída. O Lion nunca.
//
// Migração 070 (só acrescenta colunas, nada é preenchido em registros antigos):
//   contracts.entity_id (CNPJ emissor do contrato, ver contracts/store.js) e
//   fleet_uses.reservation_id, fleet_uses.contract_id, fleet_uses.link_justification.
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit, companySetting, setCompanySetting } from '../core/tenancy.js';
import { PermissionError } from '../core/permissions.js';
import '../contracts/store.js';   // 009 (contracts) precisa estar registrada antes da 070
import * as f from './store.js';  // 030 (fleet_uses)
import { KINDS as INSP_KINDS, FUEL } from './vistoria.js'; // 033 (fleet_inspections)

migration('070_contrato_emissor_checkout', (d) => {
  if (!hasColumn('contracts', 'entity_id')) d.exec('ALTER TABLE contracts ADD COLUMN entity_id INTEGER');
  if (!hasColumn('fleet_uses', 'reservation_id')) d.exec('ALTER TABLE fleet_uses ADD COLUMN reservation_id INTEGER');
  if (!hasColumn('fleet_uses', 'contract_id')) d.exec('ALTER TABLE fleet_uses ADD COLUMN contract_id INTEGER');
  if (!hasColumn('fleet_uses', 'link_justification')) d.exec('ALTER TABLE fleet_uses ADD COLUMN link_justification TEXT');
  d.exec(`CREATE INDEX IF NOT EXISTS idx_fleet_use_resv ON fleet_uses(reservation_id) WHERE reservation_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_fleet_use_contract ON fleet_uses(contract_id) WHERE contract_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_contracts_entity ON contracts(entity_id) WHERE entity_id IS NOT NULL;`);
});

const SETTING = 'frota_saida_exige_reserva';
const RESV_OK = ['aprovada', 'aguardando_pagamento', 'confirmada'];
export const SITUACAO = { aguardando: 'Aguardando retirada', em_andamento: 'Em andamento (carro com o cliente)', concluida: 'Concluída (carro devolvido)' };
const MIN_JUST = 10;
const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 500) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const isoOf = (ts) => (ts ? new Date((Number(ts) - 4 * 3600) * 1000).toISOString().slice(0, 10) : null); // Cuiabá
const parse = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };

// ---------------------------------------------------------------- configuração
export function checkoutConfig(companyId) {
  return { exige_reserva: companySetting(companyId, SETTING, '0') === '1', min_justificativa: MIN_JUST };
}
export function saveCheckoutConfig(companyId, actor, b = {}) {
  if (actor?.type !== 'user' || actor.user?.role !== 'admin') throw new PermissionError('Apenas administradores');
  const on = b.exige_reserva === true || b.exige_reserva === 1 || b.exige_reserva === '1' || b.exige_reserva === 'true';
  setCompanySetting(companyId, SETTING, on ? '1' : '0');
  audit(companyId, { type: 'user', id: actor.user.id }, 'frota.saida_exige_reserva', 'company', companyId, { exige_reserva: on });
  return checkoutConfig(companyId);
}

// ---------------------------------------------------------------- vínculo
function activeContract(companyId, reservationId) {
  return db.prepare("SELECT id, number, status, reservation_id, customer_id FROM contracts WHERE company_id = ? AND reservation_id = ? AND status != 'cancelado' ORDER BY id DESC LIMIT 1").get(companyId, reservationId) || null;
}
const openLinkedUse = (reservationId, exceptVehicle = 0) => db.prepare(`SELECT u.id, v.plate FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id
  WHERE u.reservation_id = ? AND u.returned_at IS NULL AND u.kind = 'locacao' AND u.vehicle_id <> ? LIMIT 1`).get(reservationId, exceptVehicle);

/** Pedidos aprovados/confirmados que ainda não tiveram saída de locação, para escolher na saída (categoria do carro primeiro). */
export function candidates(companyId, { vehicleId = null } = {}) {
  const t = now();
  const rows = db.prepare(`SELECT r.id, r.code, r.status, r.customer_id, r.customer_name, r.customer_phone, r.customer_doc, r.start_at, r.end_at, r.quote_json
      FROM reservation_requests r
      WHERE r.company_id = ? AND r.status IN ('aprovada','aguardando_pagamento','confirmada') AND (r.end_at IS NULL OR r.end_at >= ?)
        AND NOT EXISTS (SELECT 1 FROM fleet_uses u WHERE u.reservation_id = r.id AND u.kind = 'locacao')
      ORDER BY r.start_at LIMIT 200`).all(companyId, t - 3 * 86400);
  return candidateRows(companyId, vehicleId, rows, t);
}
function candidateRows(companyId, vehicleId, rows, t) {
  const v = vehicleId ? db.prepare('SELECT id, category FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(vehicleId), companyId) : null;
  const cat = String(v?.category || '').trim().toLowerCase();
  return rows.map((r) => {
    const q = parse(r.quote_json);
    const k = activeContract(companyId, r.id);
    const c = r.customer_id ? db.prepare('SELECT name, doc, phone FROM customers WHERE id = ? AND company_id = ? AND anonymized_at IS NULL').get(r.customer_id, companyId) : null;
    const vcat = String(q.vehicle?.category || '').trim().toLowerCase();
    return {
      id: r.id, code: r.code, status: r.status, customer_name: c?.name || r.customer_name, doc: c?.doc || r.customer_doc || '', phone: c?.phone || r.customer_phone || '',
      start_date: isoOf(r.start_at), end_date: isoOf(r.end_at), start_at: r.start_at, end_at: r.end_at,
      vehicle: [q.vehicle?.brand, q.vehicle?.model].filter(Boolean).join(' '), category: q.vehicle?.category || '',
      contract: k ? { id: k.id, number: k.number, status: k.status } : null,
      same_category: !!cat && cat === vcat,
    };
  }).sort((a, b) => (b.same_category - a.same_category) || (Math.abs((a.start_at || t) - t) - Math.abs((b.start_at || t) - t))).slice(0, 50);
}

/**
 * 192: pedidos que JÁ tiveram saída e ainda não foram fechados — para a troca de carro (devolução de um e saída de
 * outro) e para o carro reserva/substituto, que a regra de `resolveLink` já aceita. Ficam fora de `candidates` (nunca
 * são sugeridos sozinhos); a tela os mostra num grupo à parte. `na_rua` = placa do carro que ainda está com o cliente.
 */
export function swapCandidates(companyId, { vehicleId = null } = {}) {
  const t = now();
  const semFechamento = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'rent_closings'").get()
    ? "AND NOT EXISTS (SELECT 1 FROM rent_closings k WHERE k.reservation_id = r.id AND k.company_id = r.company_id AND k.status = 'fechado')" : '';
  const rows = db.prepare(`SELECT r.id, r.code, r.status, r.customer_id, r.customer_name, r.customer_phone, r.customer_doc, r.start_at, r.end_at, r.quote_json
      FROM reservation_requests r
      WHERE r.company_id = ? AND r.status IN ('aprovada','aguardando_pagamento','confirmada') AND (r.end_at IS NULL OR r.end_at >= ?)
        AND EXISTS (SELECT 1 FROM fleet_uses u WHERE u.reservation_id = r.id AND u.kind IN ('locacao','substituto'))
        ${semFechamento}
      ORDER BY r.start_at LIMIT 200`).all(companyId, t - 3 * 86400);
  return candidateRows(companyId, vehicleId, rows, t).map((c) => ({ ...c, ja_saiu: true, na_rua: openLinkedUse(c.id, Number(vehicleId) || 0)?.plate || null }));
}

/** Confere e completa o vínculo pedido/contrato informado na saída. */
export function resolveLink(companyId, b = {}, vehicleId = 0) {
  let reservation = null; let contract = null;
  const rid = Number(b.reservation_id) || null; const kid = Number(b.contract_id) || null;
  if (kid) {
    contract = db.prepare('SELECT id, number, status, reservation_id, customer_id FROM contracts WHERE id = ? AND company_id = ?').get(kid, companyId);
    if (!contract) throw fail('NAO_ENCONTRADO', 'Contrato não encontrado', 404);
    if (contract.status === 'cancelado') throw fail('CONTRATO_CANCELADO', `O contrato ${contract.number} está cancelado`);
  }
  if (rid || contract) {
    const id = rid || contract.reservation_id;
    reservation = db.prepare('SELECT * FROM reservation_requests WHERE id = ? AND company_id = ?').get(id, companyId);
    if (!reservation) throw fail('NAO_ENCONTRADO', 'Pedido de reserva não encontrado', 404);
    if (contract && contract.reservation_id !== reservation.id) throw fail('VINCULO_INVALIDO', `O contrato ${contract.number} é de outro pedido de reserva`);
    if (!RESV_OK.includes(reservation.status)) throw fail('RESERVA_NAO_APROVADA', `O pedido ${reservation.code} está "${reservation.status}": só sai carro de pedido aprovado ou confirmado`);
    if (!contract) contract = activeContract(companyId, reservation.id);
  }
  if (reservation && b.kind !== 'substituto' && b.kind !== 'reserva') {
    const other = openLinkedUse(reservation.id, vehicleId);
    if (other) throw fail('RESERVA_JA_RETIRADA', `O pedido ${reservation.code} já tem um carro na rua (${other.plate}). Registre a devolução dele antes (ou use "Carro reserva / substituto").`, 409);
  }
  return { reservation, contract };
}

/** Saída do carro com o vínculo à reserva/contrato (substitui POST /veiculos/:id/saida). */
export function startLinkedUse(companyId, actor, vehicleId, b = {}) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('A saída do carro é registrada por um funcionário (o Lion não registra saída).');
  const v = db.prepare('SELECT id FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(vehicleId), companyId);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  const kind = f.USE_KINDS[b.kind] ? b.kind : 'locacao';
  let { reservation, contract } = resolveLink(companyId, { ...b, kind }, v.id);
  // a "reserva de carro" (fleet_uses kind=reserva) ligada a um pedido passa o vínculo para a saída
  if (!reservation && kind !== 'reserva') {
    const pre = db.prepare("SELECT reservation_id, contract_id FROM fleet_uses WHERE vehicle_id = ? AND kind = 'reserva' AND returned_at IS NULL AND reservation_id IS NOT NULL ORDER BY id DESC LIMIT 1").get(v.id);
    if (pre) ({ reservation, contract } = resolveLink(companyId, { reservation_id: pre.reservation_id, contract_id: pre.contract_id, kind }, v.id));
  }
  const cfg = checkoutConfig(companyId);
  const just = txt(b.link_justification, 500);
  if (cfg.exige_reserva && kind === 'locacao' && !reservation && just.length < MIN_JUST) {
    throw fail('JUSTIFICATIVA_OBRIGATORIA', `Escolha o pedido de reserva ou o contrato desta saída. Sem eles, escreva a justificativa (mínimo ${MIN_JUST} letras).`);
  }
  const body = { ...b, kind };
  if (reservation) {
    const c = reservation.customer_id ? db.prepare('SELECT id, name, doc, phone FROM customers WHERE id = ? AND company_id = ? AND anonymized_at IS NULL').get(reservation.customer_id, companyId) : null;
    if (!txt(body.customer_name)) body.customer_name = c?.name || reservation.customer_name;
    if (!txt(body.doc)) body.doc = c?.doc || reservation.customer_doc || '';
    if (!txt(body.phone)) body.phone = c?.phone || reservation.customer_phone || '';
    if (!body.customer_id && c) body.customer_id = c.id;
    if (!body.end_date && reservation.end_at) body.end_date = isoOf(reservation.end_at);
    if (!txt(body.contract_ref)) body.contract_ref = contract?.number || reservation.code;
  }
  let useId = null;
  const result = db.transaction(() => {
    f.startUse(companyId, actor, v.id, body, { semEvento: true }); // 109: o evento sai abaixo, já com a reserva/contrato
    useId = db.prepare('SELECT MAX(id) FROM fleet_uses WHERE vehicle_id = ? AND company_id = ?').pluck().get(v.id, companyId);
    const justSaved = !reservation && just ? just : null;
    db.prepare('UPDATE fleet_uses SET reservation_id = ?, contract_id = ?, link_justification = ? WHERE id = ?').run(reservation?.id || null, contract?.id || null, justSaved, useId);
    // 207: o carro saiu — a aprovação deixa de ter validade (48 h para o cliente confirmar). Sem isto a locação em
    // andamento parava de ocupar a vaga depois de 2 dias e virava "expirada" na primeira varredura (não fechava mais).
    if (reservation && kind !== 'reserva') {
      const mudou = db.prepare("UPDATE reservation_requests SET approval_expires_at = NULL, updated_at = ? WHERE id = ? AND company_id = ? AND status IN ('aprovada','aguardando_pagamento') AND approval_expires_at IS NOT NULL").run(now(), reservation.id, companyId).changes;
      if (mudou) db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_id, actor_name, action, from_status, to_status, version, justification, at)
        VALUES (?, ?, 'user', ?, ?, 'retirada_registrada', ?, ?, ?, ?, ?)`).run(reservation.id, companyId, String(actor.user.id), actor.user.name || null, reservation.status, reservation.status, reservation.version ?? null, 'Carro retirado: a aprovação deixa de ter prazo de validade', now());
    }
    if (reservation || justSaved) {
      audit(companyId, { type: 'user', id: actor.user.id }, reservation ? 'frota.saida_reserva' : 'frota.saida_sem_reserva', 'fleet_use', useId,
        reservation ? { reserva: reservation.code, contrato: contract?.number || null } : { justificativa: justSaved });
    }
    return f.vehicleDetail(companyId, v.id);
  })();
  if (useId) f.publicarRetirada(companyId, useId); // 109: webhooks de saída (nunca atrasa nem quebra)
  return result;
}

// ---------------------------------------------------------------- da reserva / do contrato
function usesWhere(companyId, where, args) {
  const uses = db.prepare(`SELECT u.id, u.vehicle_id, u.kind, u.customer_name, u.start_date, u.end_date, u.returned_at, u.km_out, u.km_in, u.contract_ref,
      u.reservation_id, u.contract_id, u.link_justification, v.plate, v.brand, v.model
    FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id WHERE u.company_id = ? AND (${where}) ORDER BY u.start_date, u.id`).all(companyId, ...args);
  return uses.map((u) => ({
    ...u, kind_label: f.USE_KINDS[u.kind] || u.kind,
    km_rodados: u.km_in != null && u.km_out != null ? u.km_in - u.km_out : null,
    inspections: db.prepare('SELECT i.id, i.kind, i.km, i.fuel, i.created_at, i.sent_at, (SELECT COUNT(*) FROM fleet_inspection_photos p WHERE p.inspection_id = i.id) AS photos FROM fleet_inspections i WHERE i.use_id = ? ORDER BY i.created_at, i.id').all(u.id)
      .map((i) => ({ ...i, kind_label: INSP_KINDS[i.kind] || i.kind, fuel_label: i.fuel == null ? null : FUEL[i.fuel] })),
  }));
}
function situacao(uses) {
  const real = uses.filter((u) => u.kind !== 'reserva');
  const s = real.some((u) => !u.returned_at) ? 'em_andamento' : real.length ? 'concluida' : 'aguardando';
  return { situacao: s, situacao_label: SITUACAO[s] };
}
/** Saídas, devoluções, km e vistorias de um pedido de reserva (inclusive as ligadas só pelo contrato). */
export function reservationCheckouts(companyId, reservationId) {
  const r = db.prepare('SELECT id, code, status FROM reservation_requests WHERE id = ? AND company_id = ?').get(Number(reservationId), companyId);
  if (!r) throw fail('NAO_ENCONTRADO', 'Pedido de reserva não encontrado', 404);
  const uses = usesWhere(companyId, 'u.reservation_id = ? OR u.contract_id IN (SELECT id FROM contracts WHERE reservation_id = ? AND company_id = ?)', [r.id, r.id, companyId]);
  return { reservation: r, ...situacao(uses), uses };
}
/** Saídas, devoluções, km e vistorias de um contrato (e do pedido de reserva dele). */
export function contractCheckouts(companyId, contractId) {
  const k = db.prepare('SELECT id, number, reservation_id FROM contracts WHERE id = ? AND company_id = ?').get(Number(contractId), companyId);
  if (!k) throw fail('NAO_ENCONTRADO', 'Contrato não encontrado', 404);
  const uses = usesWhere(companyId, 'u.contract_id = ? OR (u.contract_id IS NULL AND u.reservation_id = ?)', [k.id, k.reservation_id]);
  return { contract: { id: k.id, number: k.number }, ...situacao(uses), uses };
}
