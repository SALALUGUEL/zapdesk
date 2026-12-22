// ---------------------------------------------------------------------------
// 146: Licitações › Contratos públicos → "Gerar reserva".
// A partir de um contrato público VIGENTE cujo órgão está ligado a um cliente PJ do CRM (frente 143), cria um
// PEDIDO DE RESERVA no Comercial, que nasce "Aguardando análise" (o rascunho do Comercial: ninguém aprova, cobra
// nem libera carro aqui). Nunca cria locação nem contrato definitivo.
//  - Cliente do pedido = o órgão ligado (customers.id, nome e CNPJ do cadastro); sem cliente ligado, pede para ligar.
//  - Referência ao contrato público: reservation_requests.gov_contract_id (migração 146_reserva_contrato_publico).
//  - Período (dentro da vigência do contrato) e categoria/modelo informados pela pessoa; a cotação é a da Tabela de
//    preços (createRequest do Lion Sales) — o preço contratado com o órgão é conferido pelo Comercial na análise.
//  - Só pessoas: licitacoes.editar (HUMAN_ONLY) + reservas.criar. O Lion não usa (não há ferramenta nem rota para ele).
//  - Escopo de unidade: restrito escolhe uma das suas unidades (obrigatório); quem vê tudo pode deixar sem unidade.
//  - Auditoria: contrato_publico.reserva_gerada (além do reserva.criado do próprio pedido).
// Documentação: docs/LICITACOES.md › "Gerar reserva a partir do contrato (146)".
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit, companySetting } from '../core/tenancy.js';
import { quoteRateHooks } from '../lion/catalog.js'; // 172 (P-61)
import { isoDate } from '../core/validate.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { scopeOf, selectableUnits, assertUnitInScope, unitClause } from '../core/escopo.js';
import { createRequest, STATUS as RESV_STATUS } from '../lion/reservations.js';
import { KM_PACKAGES } from '../lion/pricing.js';
import '../crm/customers.js'; // reservation_requests.customer_id
import '../rent/config.js';   // reservation_requests.unit_id
import { recusarOutraCarteira } from '../crm/carteira-197.js'; // 197: restrição por carteira (pedido novo)

migration('146_reserva_contrato_publico', (d) => {
  if (!hasColumn('reservation_requests', 'gov_contract_id')) d.exec('ALTER TABLE reservation_requests ADD COLUMN gov_contract_id INTEGER');
  d.exec('CREATE INDEX IF NOT EXISTS idx_resv_gov_contract ON reservation_requests(company_id, gov_contract_id) WHERE gov_contract_id IS NOT NULL');
});

// 172 (decisão delegada de 21/12/2026, P-61): o pedido de reserva de contrato público usa o VALOR CONTRATADO, não a Tabela
// de preços. Opção da empresa company_settings 'licitacoes_reserva_valor' = 'contratado' (padrão gravado pela migração
// 172_decisoes_padrao) | 'tabela' (como antes). O valor é a diária contratada por veículo (gov_contracts.daily_cents,
// coluna da 172, informada no contrato). Sem diária informada, a cotação segue pela Tabela (com aviso nas observações).
// Na cotação entra como "acordo" (gancho quoteRateHooks): sem desconto progressivo, temporada ou tarifa de período.
export const reservaPeloContratado = (cid) => companySetting(cid, 'licitacoes_reserva_valor', 'tabela') === 'contratado';
quoteRateHooks.push((companyId, { input }) => {
  if (!input?.gov_contract_id || !reservaPeloContratado(companyId)) return null;
  let c = null;
  try { c = db.prepare('SELECT id, organ, number, daily_cents FROM gov_contracts WHERE id = ? AND company_id = ?').get(Number(input.gov_contract_id), companyId); } catch { return null; }
  if (!c || !(c.daily_cents > 0)) return null;
  return { dailyCents: c.daily_cents, maxDiscountPct: 0, agreement: { gov_contract_id: c.id, identifier: `Contrato público ${c.organ}${c.number ? ` nº ${c.number}` : ''}`, mode: 'valor_contratado', daily_cents: c.daily_cents } };
});

const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const br = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const ts = (date, time) => Date.parse(`${date}T${time}:00-04:00`) / 1000; // horário de Cuiabá (UTC−4)
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas geram pedido de reserva a partir de contrato público. O Lion não usa esta função.');
  requirePerm(actor, 'licitacoes.editar', 'Sem permissão: alterar licitações e contratos públicos');
  requirePerm(actor, 'reservas.criar', 'Sem permissão: criar pedidos de reserva no Comercial');
  return actor.user;
}
function contractOf(cid, id) {
  const c = db.prepare('SELECT * FROM gov_contracts WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw fail('NAO_ENCONTRADO', 'Contrato não encontrado', 404);
  return c;
}
function customerOf(cid, c) {
  if (!c.customer_id) return null;
  const x = db.prepare('SELECT id, name, trade_name, doc, phone, email, type, anonymized_at FROM customers WHERE id = ? AND company_id = ?').get(c.customer_id, cid);
  return x && !x.anonymized_at && x.type === 'pj' ? x : null;
}
const contractLabel = (c) => `${c.organ}${c.number ? ` · contrato ${c.number}` : ''}`;

/** Pedidos de reserva já gerados a partir do contrato (para mostrar no contrato). Restrito: só os das suas unidades. */
export function reservationsOf(cid, contractId, scope = null) {
  const u = unitClause(scope, 'COALESCE(unit_id, pickup_unit_id)');
  return db.prepare(`SELECT id, code, status, start_at, end_at, created_at FROM reservation_requests WHERE company_id = ? AND gov_contract_id = ?${u.sql} ORDER BY id DESC LIMIT 30`)
    .all(cid, Number(contractId), ...u.args).map((r) => ({ ...r, status_label: RESV_STATUS[r.status] || r.status }));
}

/** O que a tela precisa para o formulário: cliente ligado, modelos ativos por categoria, pacotes de km, unidades. */
export function reservationOptions(cid, actor, contractId) {
  human(actor);
  const c = contractOf(cid, contractId);
  const cust = customerOf(cid, c);
  const models = db.prepare(`SELECT m.id, m.brand, m.model, m.year, m.version, c.id AS category_id, c.name AS category FROM vehicle_models m
      JOIN vehicle_categories c ON c.id = m.category_id WHERE m.company_id = ? AND m.active = 1 AND c.active = 1 ORDER BY c.position, c.name, m.brand, m.model`).all(cid)
    .map((m) => ({ id: m.id, category_id: m.category_id, category: m.category, label: [m.brand, m.model, m.version, m.year].filter(Boolean).join(' ') }));
  const scope = scopeOf(actor, cid);
  return {
    contract: { id: c.id, organ: c.organ, number: c.number, status: c.status, start_date: c.start_date, end_date: c.end_date, vehicles: c.vehicles },
    customer: cust ? { id: cust.id, name: cust.name, trade_name: cust.trade_name, doc: cust.doc } : null,
    can_generate: c.status === 'vigente' && !!cust,
    blocker: c.status !== 'vigente' ? 'Só contrato vigente gera pedido de reserva.' : !cust ? 'Ligue o órgão a um cliente PJ do CRM (Editar contrato › Órgão) antes de gerar a reserva.' : null,
    models, km_packages: Object.entries(KM_PACKAGES).map(([k, v]) => ({ value: k, label: v.label })),
    units: selectableUnits(cid, actor), unit_required: !!scope,
    reservations: reservationsOf(cid, c.id, scope),
  };
}

/** Cria o pedido de reserva (Aguardando análise) com cliente = órgão ligado e referência ao contrato público. */
export function generateReservation(cid, actor, contractId, b = {}) {
  const u = human(actor);
  const c = contractOf(cid, contractId);
  if (c.status !== 'vigente') throw fail('CONTRATO_NAO_VIGENTE', 'Só contrato vigente gera pedido de reserva', 409);
  const cust = customerOf(cid, c);
  if (!cust) throw fail('SEM_CLIENTE', 'Ligue o órgão a um cliente PJ do CRM (Editar contrato › Órgão) antes de gerar a reserva', 409);
  recusarOutraCarteira(cid, actor, cust.id, 'gerar reserva nova para este órgão'); // 197: restrito à própria carteira
  const start = isoDate(b.start_date); const end = isoDate(b.end_date);
  if (!start || !end) throw fail('PERIODO_OBRIGATORIO', 'Informe a data de retirada e a de devolução');
  const hs = String(b.start_time || ''); const he = String(b.end_time || '');
  if (!HORA.test(hs) || !HORA.test(he)) throw fail('HORA_INVALIDA', 'Informe a hora de retirada e a de devolução (HH:MM)');
  const startAt = ts(start, hs); const endAt = ts(end, he);
  if (!(endAt > startAt)) throw fail('PERIODO_INVALIDO', 'A devolução precisa ser depois da retirada');
  if (c.start_date && start < c.start_date) throw fail('FORA_DA_VIGENCIA', `A retirada é antes do início da vigência do contrato (${br(c.start_date)})`);
  if (c.end_date && end > c.end_date) throw fail('FORA_DA_VIGENCIA', `A devolução passa do fim da vigência do contrato (${br(c.end_date)})`);
  const model = db.prepare('SELECT m.id, m.category_id FROM vehicle_models m JOIN vehicle_categories k ON k.id = m.category_id WHERE m.id = ? AND m.company_id = ? AND m.active = 1 AND k.active = 1').get(Number(b.model_id), cid);
  if (!model) throw fail('MODELO_INVALIDO', 'Escolha a categoria e o modelo da Tabela de preços');
  if (b.category_id != null && b.category_id !== '' && Number(b.category_id) !== model.category_id) throw fail('MODELO_INVALIDO', 'O modelo escolhido não é da categoria informada');
  if (!KM_PACKAGES[String(b.km_package ?? '')]) throw fail('PACOTE_KM_INVALIDO', 'Escolha o pacote de quilometragem');
  const scope = scopeOf(actor, cid);
  let unitId = b.unit_id === '' || b.unit_id == null ? null : Number(b.unit_id);
  if (unitId != null) {
    if (!Number.isInteger(unitId) || !db.prepare('SELECT 1 FROM units WHERE id = ? AND company_id = ? AND active = 1').get(unitId, cid)) throw fail('UNIDADE_INVALIDA', 'Unidade não encontrada', 404);
    if (scope) assertUnitInScope(scope, unitId);
  } else if (scope) throw fail('UNIDADE_OBRIGATORIA', 'Escolha a unidade do pedido (uma das suas unidades)');
  const extra = String(b.notes || '').trim().slice(0, 1500);
  const pelaTabela = !reservaPeloContratado(cid) || !(c.daily_cents > 0);
  const notes = `Gerado do contrato público ${contractLabel(c)} (146). ${pelaTabela ? `Cotação pela Tabela de preços${reservaPeloContratado(cid) ? ' (o contrato não tem o valor contratado da diária: informe em Editar contrato)' : ''}: conferir o preço contratado com o órgão na análise.` : `Cotação pelo VALOR CONTRATADO (diária de ${(c.daily_cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} por veículo, decisão do dono).`}${extra ? `\n${extra}` : ''}`;
  const r = db.transaction(() => {
    const req = createRequest(cid, actor, {
      model_id: model.id, km_package: String(b.km_package), start_at: startAt, end_at: endAt,
      ...(reservaPeloContratado(cid) ? { gov_contract_id: c.id } : {}), // 172 (P-61): cotação pelo valor contratado
      customer_name: cust.name, customer_doc: cust.doc, customer_phone: cust.phone, customer_email: cust.email, notes,
    });
    db.prepare('UPDATE reservation_requests SET customer_id = ?, gov_contract_id = ?, unit_id = ? WHERE id = ?').run(cust.id, c.id, unitId, req.id);
    audit(cid, { type: 'user', id: u.id }, 'contrato_publico.reserva_gerada', 'gov_contract', c.id, { reserva: req.id, codigo: req.code, cliente: cust.id, modelo: model.id, retirada: start, devolucao: end, unidade: unitId });
    return req;
  })();
  return { ok: true, reservation: { id: r.id, code: r.code, status: r.status, status_label: RESV_STATUS[r.status] || r.status, total_cents: r.total_cents }, reservations: reservationsOf(cid, c.id, scope) };
}
