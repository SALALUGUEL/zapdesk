// ---------------------------------------------------------------------------
// CONTRATOS A VENCER E RENOVAÇÃO (Missão M05)
//
//  - "A vencer": contratos ATIVOS (aceitos ou assinados, últimos da série, não
//    cancelados) cuja locação termina nos próximos N dias, ou que já terminaram
//    (até 30 dias atrás) sem renovação.
//  - "Renovar": cria um PEDIDO DE RESERVA NOVO, copiado do anterior (cliente,
//    modelo, pacote de km, proteção e adicionais), começando no fim do período
//    anterior e com a mesma duração. O preço é calculado de novo no servidor e
//    o pedido passa pela aprovação humana normal. O pedido guarda o contrato que
//    renova (reservation_requests.renews_contract_id): ao emitir o contrato dessa
//    reserva, a renovação já vem escolhida (3218/1 → 3218/2).
//  - Renovação NÃO é aditivo: aditivo altera o contrato vigente (ver aditivos.js).
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { ValidationError, NotFoundError } from '../core/validate.js';
import { createRequest, STATUS as RESV_STATUS } from '../lion/reservations.js';
import { contractScopeSql } from '../core/escopo.js'; // 222 (P-221a): escopo de unidade na consulta (antes do corte)
import { comTeto, levarTeto } from '../core/lista-teto.js'; // 222 (P-221a): a lista informa o total do filtro

migration('044_contratos_renovacao', (d) => {
  if (!hasColumn('reservation_requests', 'renews_contract_id')) d.exec('ALTER TABLE reservation_requests ADD COLUMN renews_contract_id INTEGER');
  d.exec('CREATE INDEX IF NOT EXISTS idx_resv_renews ON reservation_requests(company_id, renews_contract_id)');
});

const now = () => Math.floor(Date.now() / 1000);
const DAY = 86400;
/** Quantos dias para trás um contrato vencido sem renovação continua na lista. */
export const VENCIDOS_DIAS = 30;
export const FILTROS_DIAS = [7, 15, 30, 60];
// Pedidos que ainda podem virar a renovação (os encerrados sem sucesso não contam)
const RENOV_ATIVA = "('rejeitada','cancelada','expirada')";

const parseJson = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };

/** Pedido de renovação em andamento (ou já confirmado) para o contrato. */
function renewalReservation(companyId, contractId) {
  if (!hasColumn('reservation_requests', 'renews_contract_id')) return null;
  return db.prepare(`SELECT id, code, status, start_at, end_at FROM reservation_requests
    WHERE company_id = ? AND renews_contract_id = ? AND status NOT IN ${RENOV_ATIVA} ORDER BY id DESC LIMIT 1`).get(companyId, contractId) || null;
}

/**
 * Contratos a vencer: ativos (aceito/assinado), últimos da série e com o fim da locação
 * em até `dias` dias — ou já vencidos há até 30 dias, sem renovação emitida.
 * O fim vem do texto congelado do contrato (quote.period.end_at).
 */
export function expiringContracts(companyId, { dias = 15, t = now(), scope = null } = {}) { // 222: scope = unidades de quem consulta (null = todas)
  const n = Math.max(1, Math.min(365, Math.round(Number(dias) || 15)));
  const rows = comTeto(`SELECT k.id, k.number, k.base_number, k.renewal_seq, k.status, k.customer_id, k.reservation_id, k.total_cents,
      CAST(json_extract(k.data_json, '$.quote.period.end_at') AS INTEGER) AS end_at,
      CAST(json_extract(k.data_json, '$.quote.period.start_at') AS INTEGER) AS start_at,
      json_extract(k.data_json, '$.quote.vehicle') AS vehicle_json,
      rr.code AS reservation_code, rr.customer_name, rr.customer_phone, rr.chat_id, c.name AS crm_name, c.phone AS crm_phone
    FROM contracts k JOIN reservation_requests rr ON rr.id = k.reservation_id LEFT JOIN customers c ON c.id = k.customer_id AND c.company_id = k.company_id
    WHERE k.company_id = ? AND k.status IN ('aceito','assinado')
      AND NOT EXISTS (SELECT 1 FROM contracts x WHERE x.company_id = k.company_id AND x.base_number = k.base_number AND x.status != 'cancelado' AND x.renewal_seq > k.renewal_seq)
      AND CAST(json_extract(k.data_json, '$.quote.period.end_at') AS INTEGER) BETWEEN ? AND ?${contractScopeSql(scope, 'k', 'rr')}
    ORDER BY end_at, k.id`, [companyId, t - VENCIDOS_DIAS * DAY, t + n * DAY], 500);
  return levarTeto(rows, rows.map((r) => {
    const v = parseJson(r.vehicle_json);
    const ren = renewalReservation(companyId, r.id);
    return {
      id: r.id, number: r.number, status: r.status, base_number: r.base_number, renewal_seq: r.renewal_seq,
      customer_id: r.customer_id, customer_name: r.crm_name || r.customer_name, phone: r.crm_phone || r.customer_phone || null,
      reservation_id: r.reservation_id, reservation_code: r.reservation_code, chat_id: r.chat_id || null,
      vehicle: [v.brand, v.model, v.year].filter(Boolean).join(' '), category: v.category || '',
      start_at: r.start_at, end_at: r.end_at, total_cents: r.total_cents,
      days_left: Math.ceil((r.end_at - t) / DAY), vencido: r.end_at < t,
      renovacao: ren ? { reservation_id: ren.id, code: ren.code, status: ren.status, status_label: RESV_STATUS[ren.status] || ren.status } : null,
    };
  }));
}

/** Números para o Painel: a vencer em 15 dias e vencidos sem renovação (sem pedido de renovação). */
export function expiringSummary(companyId, t = now()) {
  const list = expiringContracts(companyId, { dias: 15, t });
  return {
    a_vencer: list.filter((x) => !x.vencido).length,
    vencidos_sem_renovacao: list.filter((x) => x.vencido && !x.renovacao).length,
    sem_pedido_renovacao: list.filter((x) => !x.renovacao).length,
  };
}

/**
 * Renovar: cria um pedido de reserva NOVO a partir do contrato (mesmo cliente, modelo, km, proteção, adicionais),
 * do fim do período anterior pelo mesmo número de dias. Passa pela aprovação humana normal.
 * `ajuste`: { start_at, end_at } opcionais para a equipe mudar o período já na criação.
 */
export function renewContract(companyId, actor, contractId, ajuste = {}) {
  if (actor?.type !== 'user') throw new PermissionError('Somente um funcionário pode preparar a renovação de um contrato.');
  requirePerm(actor, 'reservas.criar');
  const k = db.prepare('SELECT * FROM contracts WHERE id = ? AND company_id = ?').get(Number(contractId), companyId);
  if (!k) throw new NotFoundError('NAO_ENCONTRADO', 'Contrato não encontrado');
  if (!['aceito', 'assinado'].includes(k.status)) throw new ValidationError('NAO_RENOVAVEL', 'Só dá para renovar contrato aceito ou assinado');
  const later = db.prepare("SELECT number FROM contracts WHERE company_id = ? AND base_number = ? AND status != 'cancelado' AND renewal_seq > ? ORDER BY renewal_seq DESC LIMIT 1")
    .get(companyId, k.base_number || k.number, k.renewal_seq || 1);
  if (later) throw new ValidationError('NAO_RENOVAVEL', `Este contrato já foi renovado pelo contrato ${later.number}. Renove o último da série.`);
  const ja = renewalReservation(companyId, k.id);
  if (ja) throw Object.assign(new ValidationError('RENOVACAO_EXISTE', `Já existe o pedido de renovação ${ja.code} para este contrato.`), { reservation_id: ja.id });
  const prev = db.prepare('SELECT * FROM reservation_requests WHERE id = ? AND company_id = ?').get(k.reservation_id, companyId);
  if (!prev) throw new NotFoundError('NAO_ENCONTRADO', 'Reserva do contrato não encontrada');
  // o que foi pedido na versão que virou contrato
  const ver = db.prepare('SELECT input_json FROM reservation_versions WHERE request_id = ? AND version = ?').get(prev.id, k.reservation_version);
  const input = parseJson(ver?.input_json || prev.input_json);
  const data = parseJson(k.data_json);
  const q = data.quote || {};
  const oldStart = Number(q.period?.start_at || prev.start_at);
  const oldEnd = Number(q.period?.end_at || prev.end_at);
  if (!oldStart || !oldEnd || oldEnd <= oldStart) throw new ValidationError('PERIODO_INVALIDO', 'O contrato anterior não tem o período registrado');
  const start = Number(ajuste.start_at) || oldEnd;
  const end = Number(ajuste.end_at) || start + (oldEnd - oldStart);
  if (end <= start) throw new ValidationError('PERIODO_INVALIDO', 'A devolução precisa ser depois da retirada');
  const customer = k.customer_id ? db.prepare('SELECT id, name, phone, doc, email, anonymized_at FROM customers WHERE id = ? AND company_id = ?').get(k.customer_id, companyId) : null;
  if (customer?.anonymized_at) throw new ValidationError('ANONIMIZADO', 'O cadastro deste cliente foi anonimizado (LGPD)');
  const r = db.transaction(() => {
    const novo = createRequest(companyId, actor, {
      customer_name: customer?.name || prev.customer_name, customer_phone: customer?.phone || prev.customer_phone,
      customer_doc: customer?.doc || prev.customer_doc, customer_email: customer?.email || prev.customer_email, chat_id: prev.chat_id,
      model_id: input.model_id || prev.model_id, km_package: input.km_package, protection: input.protection, fees: input.fees || [],
      start_at: start, end_at: end,
      notes: `Renovação do contrato ${k.number} (reserva anterior ${prev.code}). Confira o período e os valores antes de aprovar.`,
    });
    db.prepare('UPDATE reservation_requests SET renews_contract_id = ?, customer_id = ? WHERE id = ?').run(k.id, k.customer_id || prev.customer_id || null, novo.id);
    db.prepare('INSERT INTO contract_events (contract_id, actor_type, actor_id, actor_name, action, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(k.id, 'user', String(actor.user.id), actor.user.name || null, 'renovacao_preparada', `Pedido ${novo.code}`, now());
    audit(companyId, { type: 'user', id: actor.user.id }, 'contrato.renovacao_preparada', 'contract', k.id, { number: k.number, reservation: novo.code });
    return db.prepare('SELECT * FROM reservation_requests WHERE id = ?').get(novo.id);
  })();
  return { id: r.id, code: r.code, status: r.status, start_at: r.start_at, end_at: r.end_at, total_cents: r.total_cents, renews_contract_id: r.renews_contract_id };
}

/** Para o aviso automático "contrato vencendo" (empresa 1): contratos terminando entre hoje e `ate` (ts), sem renovação. */
export function expiringForNotice(companyId, fromTs, toTs) {
  return expiringContracts(companyId, { dias: 365, t: fromTs }).filter((x) => !x.vencido && x.end_at <= toTs && !x.renovacao && x.phone);
}
