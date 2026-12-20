// ---------------------------------------------------------------------------
// SAL CLIENT — "Minhas locações" na Minha conta do site (migração 092 do CRM; mesmo login do portal).
//
//  GET  /portal/api/me/locacoes                       contratos do cliente logado: período, carro, valor, situação,
//                                                     se pode ver a 2ª via, pedir prorrogação e avaliar; nível de fidelidade
//  GET  /portal/api/me/locacoes/:id/contrato          2ª via do contrato (HTML para imprimir/salvar PDF), igual ao emitido
//  POST /portal/api/me/locacoes/:id/prorrogacao       { action, new_date, details } → solicitação "Prorrogar ou antecipar
//                                                     devolução" para a equipe (a equipe decide, recalcula e emite o aditivo)
//  POST /portal/api/me/locacoes/:id/avaliar           { score 0–10, comment } → NPS pós-locação (uma vez por contrato)
//
// Posse: um contrato é do cliente quando está ligado ao cadastro do CRM com o MESMO CPF/CNPJ da conta, ou quando a
// reserva do contrato foi feita com esse CPF/CNPJ. Nada aqui aceita customer_id do navegador. Contrato de outra
// pessoa = 404 (não revela que existe). Contratos cancelados não têm 2ª via. Notas internas, histórico da equipe e
// dados de quem emitiu não saem. Documentação: docs/PORTAIS.md
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { botaoImprimir } from '../core/csp.js'; // 147: botão Imprimir sem handler inline (CSP rígida)
import { CONTRACT_STATUS, contractPage, escHtml } from '../contracts/store.js';
import * as store from './store.js';
import { customerOfAccount } from './portais.js';
import { recordNps, loyaltyOf } from '../crm/relacionamento.js';

const { COMPANY } = store;
const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const json = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };
const docOf = (a) => String(a?.doc || '').replace(/\D/g, '');

const STATUS_CLIENTE = { emitido: 'Aguardando o seu aceite', aceito: 'Aceito', assinado: 'Assinado', cancelado: 'Cancelado' };

function ctx(a) {
  const doc = docOf(a);
  if (a?.audience !== 'cliente' || (doc.length !== 11 && doc.length !== 14)) throw fail('SEM_PERFIL', 'Disponível só para clientes com CPF/CNPJ.', 403);
  return { doc, customer: customerOfAccount(a) };
}

function ownContracts({ doc, customer }, id = null) {
  return db.prepare(`SELECT k.*, r.code AS reservation_code, r.start_at, r.end_at, r.quote_json, r.customer_doc FROM contracts k
      JOIN reservation_requests r ON r.id = k.reservation_id AND r.company_id = k.company_id
    WHERE k.company_id = @co AND (@id IS NULL OR k.id = @id)
      AND ((@cid IS NOT NULL AND k.customer_id = @cid) OR r.customer_doc = @doc)
    ORDER BY k.created_at DESC LIMIT 100`).all({ co: COMPANY, id: id == null ? null : Number(id), cid: customer?.id ?? null, doc });
}
function ownContract(c, id) {
  if (!/^\d+$/.test(String(id))) throw fail('NAO_ENCONTRADO', 'Contrato não encontrado', 404);
  const k = ownContracts(c, id)[0];
  if (!k) throw fail('NAO_ENCONTRADO', 'Contrato não encontrado', 404);
  return k;
}
const ended = (k) => !!k.end_at && k.end_at <= now();
const active = (k) => ['aceito', 'assinado'].includes(k.status);

export function myRentals(a) {
  const c = ctx(a);
  const rated = new Map(db.prepare("SELECT contract_id, score FROM crm_nps WHERE company_id = ? AND contract_id IS NOT NULL").all(COMPANY).map((r) => [r.contract_id, r.score]));
  const list = ownContracts(c).map((k) => {
    const q = json(k.quote_json);
    const vehicle = q.vehicle ? `${q.vehicle.category || ''}${q.vehicle.model ? ` (${q.vehicle.brand || ''} ${q.vehicle.model} ou similar)` : ''}`.trim() : null;
    return {
      id: k.id, number: k.number, reservation_code: k.reservation_code, status: k.status, status_label: STATUS_CLIENTE[k.status] || CONTRACT_STATUS[k.status] || k.status,
      start_at: k.start_at, end_at: k.end_at, vehicle, total_cents: k.total_cents,
      can_print: k.status !== 'cancelado',
      can_extend: active(k) && !ended(k),
      can_rate: active(k) && ended(k) && !rated.has(k.id),
      rated: rated.has(k.id) ? rated.get(k.id) : null,
    };
  });
  return { list, loyalty: c.customer ? loyaltyOf(COMPANY, c.customer) : null };
}

/** 2ª via: o mesmo texto congelado na emissão, com o código de verificação. */
export function myContractPage(a, id) {
  const k = ownContract(ctx(a), id);
  if (k.status === 'cancelado') throw fail('NAO_ENCONTRADO', 'Contrato cancelado: não há 2ª via. Fale com a SAL.', 404);
  const banner = `<div class="ct-bar">${botaoImprimir()}<span>2ª via · ${escHtml(STATUS_CLIENTE[k.status] || k.status)}</span></div>`;
  return contractPage(k, { title: `Contrato ${k.number} — 2ª via`, banner });
}

/** Pedido de prorrogação/antecipação: vira solicitação para a equipe (nada muda no contrato aqui). */
export async function requestExtension(a, id, b = {}, meta = {}) {
  const c = ctx(a);
  const k = ownContract(c, id);
  if (!active(k) || ended(k)) throw fail('NAO_PERMITIDO', 'Esta locação não está em andamento. Para uma nova locação, faça uma reserva.', 400);
  const plate = db.prepare("SELECT v.plate FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id WHERE u.company_id = ? AND u.contract_ref = ? AND u.returned_at IS NULL ORDER BY u.id DESC LIMIT 1")
    .pluck().get(COMPANY, k.number) || '';
  const body = {
    type: 'prorrogacao', name: a.name || c.customer?.name || '', phone: String(a.phone || c.customer?.phone || '').replace(/^55/, ''), email: a.email || c.customer?.email || '', doc: c.doc,
    contract: k.number, plate, action: b.action || 'Prorrogar (ficar mais tempo)', new_date: b.new_date, details: b.details || '', consent: '1',
  };
  const r = await store.createRequest(body, [], { ...meta, account: a });
  return { protocol: r.protocol, status: r.status, label: r.label };
}

/** NPS pós-locação: só contrato aceito/assinado, já devolvido, uma vez. */
export function rateRental(a, id, b = {}) {
  const c = ctx(a);
  const k = ownContract(c, id);
  if (!active(k) || !ended(k)) throw fail('NAO_PERMITIDO', 'A avaliação abre depois da devolução do carro.', 400);
  const r = recordNps(COMPANY, { customerId: k.customer_id || c.customer?.id || null, contractId: k.id, score: b.score, comment: b.comment, channel: 'portal', accountId: a.id });
  return { ok: true, score: r.score };
}
