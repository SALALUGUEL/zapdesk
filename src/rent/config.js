// ---------------------------------------------------------------------------
// SAL RENT — rodada 2 (migração 102): opções da empresa, aviso de restrição do cliente,
// capacidade pela Frota (com mapa por unidade) e unidade do pedido/contrato.
// Documentação: docs/LOCACOES.md (seções "Opções", "Aviso de restrição", "Mapa pela Frota e por unidade").
//
//  - OPÇÕES (company_settings), TODAS DESLIGADAS POR PADRÃO — desligadas, nada muda:
//      rent_tarifa_periodo  → a cotação usa a tarifa semanal/mensal do veículo (src/lion/pricing.js periodTier);
//      rent_capacidade_frota → o mapa de disponibilidade conta os carros da Frota (com unidade) em vez das
//                              unidades da Tabela de preços, e permite filtrar por unidade.
//    A decisão de ligar é do dono. A APROVAÇÃO de pedidos continua usando a Tabela de preços (como sempre).
//  - Aviso de restrição: registra restrictionAlert() do CRM (src/crm/relacionamento.js) como fornecedor de
//    avisos (src/core/avisos-cliente.js), lido na aprovação do pedido e na emissão do contrato. Só avisa.
//  - Unidade do pedido/contrato: colunas novas reservation_requests.unit_id e contracts.unit_id (opcionais).
//    Unidade efetiva = a informada; sem ela, a unidade de retirada do pedido (pickup_unit_id). Para o BI:
//    RESV_UNIT_SQL / CONTRACT_UNIT_SQL.
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit, companySetting, setCompanySetting } from '../core/tenancy.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { unitScope, assertUnitInScope, selectableUnits } from '../core/escopo.js';
import { registerCustomerAlert } from '../core/avisos-cliente.js';
import { restrictionAlert } from '../crm/relacionamento.js';
import { fleetMatches, getRules } from '../precificacao.js';
import * as resv from '../lion/reservations.js';
import { fail, now, activeContract, resvEvent, availabilityMap } from './locacoes.js';

migration('102_rent_unidade', (d) => {
  const exists = (t) => !!d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  if (exists('reservation_requests') && !hasColumn('reservation_requests', 'unit_id')) d.exec('ALTER TABLE reservation_requests ADD COLUMN unit_id INTEGER');
  if (exists('contracts') && !hasColumn('contracts', 'unit_id')) d.exec('ALTER TABLE contracts ADD COLUMN unit_id INTEGER');
  if (exists('reservation_requests')) d.exec('CREATE INDEX IF NOT EXISTS idx_resv_unit ON reservation_requests(company_id, unit_id)');
  if (exists('contracts')) d.exec('CREATE INDEX IF NOT EXISTS idx_contracts_unit ON contracts(company_id, unit_id)');
});

// ======================================================================= aviso de restrição
registerCustomerAlert('crm_restricao', (companyId, { customerId, doc }) => restrictionAlert(companyId, { customerId, doc })
  .map((x) => ({ id: x.id, category: x.category, category_label: x.category_label, since: x.since, message: `Restrição interna ativa no CRM: ${x.category_label}` })));

// ======================================================================= opções
export const OPTIONS = {
  rent_tarifa_periodo: { label: 'Usar a tarifa semanal/mensal do veículo na cotação (7+ diárias: semanal ÷ 7; 30+: mensal ÷ 30; a locação sai do desconto progressivo)', perm: 'precos.gerenciar' },
  rent_capacidade_frota: { label: 'Mapa de disponibilidade pela Frota (carros ativos com unidade) e filtro por unidade', perm: 'locacoes.gerenciar' },
  // 110: temporadas/feriados da Precificação aplicados na cotação (src/lion/pricing.js seasonAdjustment; src/lion/catalog.js)
  rent_temporada_cotacao: { label: 'Aplicar as temporadas/feriados da Precificação na cotação (cada diária que cai numa temporada recebe o ajuste % cadastrado; a locação muda pela média)', perm: 'precos.aprovar' },
};
const on = (companyId, key) => companySetting(companyId, key, '0') === '1';
export const tarifaPeriodoOn = (companyId) => on(companyId, 'rent_tarifa_periodo');
export const capacidadeFrotaOn = (companyId) => on(companyId, 'rent_capacidade_frota');
export const temporadaCotacaoOn = (companyId) => on(companyId, 'rent_temporada_cotacao'); // 110

export function getOptions(companyId) {
  return Object.fromEntries(Object.entries(OPTIONS).map(([k, o]) => [k, { on: on(companyId, k), label: o.label, perm: o.perm }]));
}
/** Liga/desliga uma opção (pessoa com a permissão da opção; o Lion nunca). */
export function setOption(companyId, actor, key, value) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente um funcionário muda as opções de Locações (o Lion não).');
  const o = Object.hasOwn(OPTIONS, key) ? OPTIONS[key] : null;
  if (!o) throw fail('OPCAO_INVALIDA', 'Opção inválida');
  requirePerm(actor, o.perm, 'Você não tem permissão para mudar esta opção.');
  const v = value === true || value === 'true' || value === 1 || value === '1';
  const before = on(companyId, key);
  setCompanySetting(companyId, key, v ? '1' : '0');
  if (before !== v) audit(companyId, { type: 'user', id: actor.user.id }, 'locacao.opcao', 'company_setting', null, { opcao: key, de: before, para: v });
  return getOptions(companyId);
}

// ======================================================================= capacidade pela Frota
const OUT_OF_FLEET = ['inativo', 'vendido', 'sinistrado', 'a_venda', 'roubado', 'perda_total']; // 171: situações patrimoniais (src/frota/situacao-patrimonial.js)
/**
 * Carros da Frota de cada categoria (pelo código, nome ou apelidos da categoria — os mesmos da Precificação),
 * fora inativos, vendidos e sinistrados; opcionalmente só de uma unidade. Devolve Map(categoryId → { total, manutencao }).
 */
export function fleetCapacities(companyId, { unitId = null } = {}) {
  const cats = db.prepare('SELECT id, code, name FROM vehicle_categories WHERE company_id = ? AND active = 1').all(companyId);
  const cars = db.prepare(`SELECT id, category, status, unit_id FROM fleet_vehicles WHERE company_id = ? AND status NOT IN (${OUT_OF_FLEET.map(() => '?').join(',')})
      AND (? IS NULL OR unit_id = ?)`).all(companyId, ...OUT_OF_FLEET, unitId, unitId);
  const out = new Map();
  for (const c of cats) {
    const rules = getRules(companyId, c.id);
    const mine = cars.filter((v) => fleetMatches(c, rules, v.category));
    out.set(c.id, { total: mine.length, manutencao: mine.filter((v) => v.status === 'manutencao').length });
  }
  return out;
}
/** Carros da Frota que não casam com nenhuma categoria (para a equipe acertar o cadastro ou os apelidos). */
export function unmatchedFleet(companyId) {
  const cats = db.prepare('SELECT id, code, name FROM vehicle_categories WHERE company_id = ? AND active = 1').all(companyId).map((c) => ({ c, rules: getRules(companyId, c.id) }));
  return db.prepare(`SELECT plate, category FROM fleet_vehicles WHERE company_id = ? AND status NOT IN (${OUT_OF_FLEET.map(() => '?').join(',')}) ORDER BY plate`)
    .all(companyId, ...OUT_OF_FLEET).filter((v) => !cats.some(({ c, rules }) => fleetMatches(c, rules, v.category)));
}

/**
 * Mapa de disponibilidade para a tela. Opção desligada (padrão): exatamente o mapa de sempre (Tabela de preços).
 * Ligada: frota contada pela Frota e filtro opcional por unidade (restrito: só as suas unidades).
 */
export function mapFor(companyId, actor, { from, days, unit_id } = {}) {
  // 227 (P-210d): com autor, confere por dentro — só pessoa com a permissão de ver reservas (a rota já exigia). O Lion tem
  // "reservas.ver" para cotar, mas não lê o mapa da tela (frota por unidade e carros sem grupo). Sem autor: como antes.
  if (actor) { if (actor.type !== 'user' || !actor.user?.id) throw new PermissionError('O mapa de disponibilidade da tela é só para funcionário com permissão (o Lion e as automações não leem).'); requirePerm(actor, 'reservas.ver'); }
  const unitId = unit_id === '' || unit_id == null ? null : Number(unit_id);
  if (!capacidadeFrotaOn(companyId)) {
    if (unitId) throw fail('OPCAO_DESLIGADA', 'O mapa por unidade usa os carros da Frota: ligue a opção "Mapa pela Frota" em Locações › Opções');
    return { ...availabilityMap(companyId, { from, days }), capacity_source: 'tabela' };
  }
  if (unitId !== null) {
    if (!Number.isInteger(unitId) || !db.prepare('SELECT 1 FROM units WHERE id = ? AND company_id = ?').get(unitId, companyId)) throw fail('UNIDADE_INVALIDA', 'Unidade não encontrada', 404);
    assertUnitInScope(unitScope(actor.user, companyId), unitId);
  }
  const map = availabilityMap(companyId, { from, days, capacities: fleetCapacities(companyId, { unitId }), unitId });
  return { ...map, capacity_source: 'frota', unit_id: unitId, units: selectableUnits(companyId, actor), unmatched: unmatchedFleet(companyId).slice(0, 50) };
}

// ======================================================================= unidade do pedido/contrato
/** Expressões SQL da unidade efetiva (r = reservation_requests, k = contracts). Para o BI e listagens. */
export const RESV_UNIT_SQL = 'COALESCE(r.unit_id, r.pickup_unit_id)';
export const CONTRACT_UNIT_SQL = 'COALESCE(k.unit_id, r.unit_id, r.pickup_unit_id)';

export function reservationUnit(companyId, reservationId) {
  const r = resv.getRequest(companyId, reservationId);
  const id = r.unit_id ?? r.pickup_unit_id ?? null;
  const u = id ? db.prepare('SELECT id, name FROM units WHERE id = ? AND company_id = ?').get(id, companyId) : null;
  return { unit_id: u?.id ?? null, unit_name: u?.name ?? null, informed: r.unit_id != null, from_pickup: r.unit_id == null && !!u };
}

/** Informa a unidade do pedido (e do contrato ativo). Funcionário com reservas.criar; restrito só nas suas unidades. */
export function setReservationUnit(companyId, actor, reservationId, rawUnit) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente um funcionário informa a unidade do pedido.');
  requirePerm(actor, 'reservas.criar');
  const r = resv.getRequest(companyId, reservationId);
  const scope = unitScope(actor.user, companyId);
  const unitId = rawUnit === '' || rawUnit == null ? null : Number(rawUnit);
  if (unitId !== null) {
    if (!Number.isInteger(unitId) || !db.prepare('SELECT 1 FROM units WHERE id = ? AND company_id = ? AND active = 1').get(unitId, companyId)) throw fail('UNIDADE_INVALIDA', 'Unidade não encontrada');
    assertUnitInScope(scope, unitId);
  } else if (scope) throw fail('UNIDADE_OBRIGATORIA', 'Escolha uma das suas unidades');
  if (scope && r.unit_id != null) assertUnitInScope(scope, r.unit_id);
  const k = activeContract(companyId, r.id);
  db.transaction(() => {
    db.prepare('UPDATE reservation_requests SET unit_id = ? WHERE id = ? AND company_id = ?').run(unitId, r.id, companyId);
    if (k) db.prepare('UPDATE contracts SET unit_id = ? WHERE id = ? AND company_id = ?').run(unitId, k.id, companyId);
    const name = unitId ? db.prepare('SELECT name FROM units WHERE id = ?').pluck().get(unitId) : 'sem unidade (vale a de retirada)';
    resvEvent(r, actor, 'unidade_informada', `Unidade do pedido: ${name}${k ? ` (contrato ${k.number} também)` : ''}`);
  })();
  return { ...reservationUnit(companyId, r.id), contract_id: k?.id || null };
}

export { selectableUnits, now };
