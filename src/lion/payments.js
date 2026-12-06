import crypto from 'node:crypto';
import { db } from '../db.js';
import { companySetting, audit } from '../core/tenancy.js';
import { requirePerm, userPermissions } from '../core/permissions.js';
import { getRequest, assertCheckoutAllowed, checkRoom, sweepExpired, ReservationError } from './reservations.js';
import { brl } from './pricing.js';

// ---------------------------------------------------------------------------
// LION CHECKOUT — arquitetura de adaptadores de pagamento.
//
// Nenhum gateway real vem ligado. Provedores:
//  - "desativado" (padrão): não gera cobrança.
//  - "demo": SOMENTE para desenvolvimento/testes (PAYMENTS_DEMO=1). Não cobra
//    ninguém; serve para testar o fluxo de ponta a ponta.
// Mercado Pago, Asaas e Pagar.me entram aqui como novos adaptadores quando a
// empresa contratar e informar as credenciais (ver docs/APROVACAO-E-PAGAMENTOS.md).
//
// Regras:
//  - Cobrança só para pedido APROVADO por um funcionário (assertCheckoutAllowed)
//    e com vaga da categoria no período.
//  - Valor da cobrança = total da versão aprovada (nunca vindo do navegador).
//  - Só UM link de cobrança em aberto por pedido (índice único no banco).
//  - Confirmação só por webhook com assinatura válida, idempotente e com
//    valor e referência conferidos. Comprovante do cliente não confirma nada.
//  - Dinheiro que chega para um pedido que NÃO está aguardando pagamento
//    (cancelado, expirado, proposta mudou) vai para CONCILIAÇÃO e avisa o financeiro.
//  - Estorno de pedido confirmado cancela o pedido e libera a vaga.
//  - Nada de dados de cartão neste sistema (o gateway cuida disso).
// ---------------------------------------------------------------------------

const now = () => Math.floor(Date.now() / 1000);
/** Prefixo da referência provisória enquanto o gateway ainda não respondeu. */
const PREPARING = 'preparando_';

/** Quem recebe os avisos de pagamento: função (ids, payload). Ligada no servidor ao push. */
let alertSender = () => {};
export function setPaymentAlerts(fn) { alertSender = typeof fn === 'function' ? fn : () => {}; }
function alertFinance(companyId, title, body) {
  const ids = db.prepare('SELECT * FROM users WHERE company_id = ? AND active = 1').all(companyId)
    .filter((u) => userPermissions(u).has('pagamentos.liberar')).map((u) => u.id);
  if (!ids.length) return;
  try { Promise.resolve(alertSender(ids, { title, body })).catch((err) => console.error('Aviso de pagamento:', err.message)); } catch (err) { console.error('Aviso de pagamento:', err.message); }
}

/** Interface de um adaptador. */
const demoAdapter = {
  name: 'demo',
  label: 'Demonstração (não cobra de verdade)',
  enabled: () => process.env.PAYMENTS_DEMO === '1',
  secret: () => process.env.PAYMENT_WEBHOOK_SECRET_DEMO || '',
  async createCharge() {
    const ref = `demo_${crypto.randomBytes(8).toString('hex')}`;
    return { providerRef: ref, checkoutUrl: `/checkout-demo/${ref}` };
  },
  /** Assinatura: HMAC-SHA256 do corpo bruto, em hexadecimal, no cabeçalho X-Signature. */
  verify(rawBody, headers) {
    const secret = this.secret();
    if (!secret || !rawBody) return false;
    const got = String(headers['x-signature'] || '');
    const exp = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    return got.length === exp.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(exp));
  },
  /** Normaliza o evento: { eventId, providerRef, status: 'pago'|'falhou'|'reembolsado', amountCents } */
  parse(body) {
    const map = { paid: 'pago', approved: 'pago', failed: 'falhou', refunded: 'reembolsado' };
    return { eventId: String(body.event_id || ''), providerRef: String(body.ref || ''), status: map[body.status] || null, amountCents: Number(body.amount_cents) };
  },
};

export const ADAPTERS = { demo: demoAdapter };

/** Nome vindo de fora (configuração ou URL): só vale se for um adaptador de verdade (nada de 'constructor' etc.). */
const adapterNamed = (name) => (Object.hasOwn(ADAPTERS, name) ? ADAPTERS[name] : null);

export function providerFor(companyId) {
  const a = adapterNamed(companySetting(companyId, 'payment_provider', 'desativado'));
  return a && a.enabled() ? a : null;
}
export function paymentStatus(companyId) {
  const name = companySetting(companyId, 'payment_provider', 'desativado');
  const a = providerFor(companyId);
  return {
    provider: a ? a.name : 'desativado', label: a ? a.label : 'Nenhum gateway configurado — checkout desativado', configured: name, demo: !!a && a.name === 'demo',
    available: Object.values(ADAPTERS).filter((x) => x.enabled()).map((x) => ({ name: x.name, label: x.label })),
  };
}

/** Libera o checkout de um pedido APROVADO. */
export async function createCheckout(companyId, actor, requestId) {
  if (actor?.type !== 'user') throw new ReservationError('SOMENTE_HUMANO', 'Somente um funcionário pode liberar o pagamento.', 403);
  requirePerm(actor, 'pagamentos.liberar', 'Você não tem permissão para liberar pagamentos.');
  sweepExpired();
  const r = getRequest(companyId, requestId);
  assertCheckoutAllowed(r);
  const adapter = providerFor(companyId);
  if (!adapter) throw new ReservationError('SEM_GATEWAY', 'Nenhum gateway de pagamento configurado. O checkout está desativado.', 409);
  checkRoom(companyId, r); // o carro precisa continuar reservado para este pedido
  const open = db.prepare("SELECT * FROM payments WHERE request_id = ? AND version = ? AND status = 'pendente'").get(r.id, r.approved_version);
  if (open && !open.provider_ref.startsWith(PREPARING)) return open;
  if (open) throw new ReservationError('CHECKOUT_EM_ANDAMENTO', 'O link de pagamento ainda está sendo preparado. Tente de novo em instantes.', 409);

  // 1) Reserva a cobrança ANTES de falar com o gateway. Não há await entre a checagem acima e esta gravação.
  const pid = Number(db.prepare(`INSERT INTO payments (company_id, request_id, version, provider, provider_ref, amount_cents, checkout_url, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`).run(companyId, r.id, r.approved_version, adapter.name, `${PREPARING}${crypto.randomBytes(8).toString('hex')}`,
    r.approved_total_cents, actor.user.id, now()).lastInsertRowid);

  // 2) Cria a cobrança no gateway
  let charge;
  try {
    charge = await adapter.createCharge({ payment: { amount: r.approved_total_cents, code: r.code, customer: r.customer_name } });
  } catch (err) {
    db.prepare("UPDATE payments SET status = 'falhou' WHERE id = ?").run(pid);
    console.error('Checkout: gateway não respondeu:', err.message);
    throw new ReservationError('GATEWAY_FALHOU', 'O gateway de pagamento não respondeu. Tente liberar o pagamento de novo.', 502);
  }
  // 3) Guarda a referência mesmo se o pedido tiver mudado: se o cliente pagar, a equipe concilia
  db.prepare('UPDATE payments SET provider_ref = ?, checkout_url = ? WHERE id = ?').run(charge.providerRef, charge.checkoutUrl, pid);
  const atual = getRequest(companyId, r.id);
  if (!OPEN_APPROVAL.includes(atual.status) || atual.approved_version !== r.approved_version) {
    db.prepare("UPDATE payments SET status = 'cancelado' WHERE id = ?").run(pid);
    throw new ReservationError('CHECKOUT_BLOQUEADO', 'O pedido mudou enquanto o link de pagamento era criado. Libere o pagamento de novo.', 409);
  }
  db.transaction(() => {
    db.prepare("UPDATE reservation_requests SET status = 'aguardando_pagamento', updated_at = ? WHERE id = ?").run(now(), r.id);
    db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_id, actor_name, action, from_status, to_status, version, at)
      VALUES (?, ?, 'user', ?, ?, 'checkout_liberado', ?, 'aguardando_pagamento', ?, ?)`).run(r.id, companyId, String(actor.user.id), actor.user.name, atual.status, r.version, now());
  })();
  audit(companyId, { type: 'user', id: actor.user.id }, 'pagamento.checkout_liberado', 'payment', pid, { code: r.code, amount: r.approved_total_cents, provider: adapter.name });
  return db.prepare('SELECT * FROM payments WHERE id = ?').get(pid);
}
const OPEN_APPROVAL = ['aprovada', 'aguardando_pagamento'];

/**
 * Webhook do gateway. Retorna { status, body } para a resposta HTTP.
 * Confirma só se: assinatura OK, evento novo, pagamento existe, valor confere,
 * a versão paga é a aprovada, o pedido está aguardando pagamento e a validade não venceu.
 */
export function handleWebhook(providerName, rawBody, headers, body) {
  const adapter = adapterNamed(providerName);
  if (!adapter || !adapter.enabled()) return { status: 404, body: { error: 'provedor desconhecido' } };
  if (!adapter.verify(rawBody, headers)) return { status: 401, body: { error: 'assinatura inválida' } };
  const ev = adapter.parse(body || {});
  if (!ev.eventId || !ev.providerRef) return { status: 400, body: { error: 'evento incompleto' } };
  // Idempotência: o mesmo evento nunca é processado duas vezes
  const seen = db.prepare('SELECT result FROM payment_events WHERE provider = ? AND event_id = ?').get(adapter.name, ev.eventId);
  if (seen) return { status: 200, body: { ok: true, duplicate: true, result: seen.result } };
  const record = (paymentId, result) => db.prepare('INSERT INTO payment_events (provider, event_id, payment_id, result, received_at) VALUES (?, ?, ?, ?, ?)').run(adapter.name, ev.eventId, paymentId, result, now());

  sweepExpired(); // validade vencida vale antes de decidir: pagamento que chega depois vai para conciliação
  const p = db.prepare('SELECT * FROM payments WHERE provider = ? AND provider_ref = ?').get(adapter.name, ev.providerRef);
  if (!p) { record(null, 'pagamento_desconhecido'); return { status: 200, body: { ok: false, result: 'pagamento_desconhecido' } }; }
  let result = 'ignorado';
  let aviso = null;
  db.transaction(() => {
    const r = db.prepare('SELECT * FROM reservation_requests WHERE id = ?').get(p.request_id);
    if (ev.status === 'pago') {
      if (p.status !== 'pendente' && p.status !== 'cancelado' && p.status !== 'falhou') {
        result = `pagamento_${p.status}`; // já pago, já reembolsado ou já em conciliação
      } else if (p.status === 'pendente' && ev.amountCents !== p.amount_cents) {
        result = 'valor_divergente';
        aviso = { title: 'Pagamento com valor diferente', body: `${r.code}: chegou ${brl(ev.amountCents)}, mas a cobrança era de ${brl(p.amount_cents)}. Confira com o financeiro.` };
      } else if (p.status === 'pendente' && r.status === 'aguardando_pagamento' && r.approved_version === p.version) {
        db.prepare("UPDATE payments SET status = 'pago', paid_at = ? WHERE id = ?").run(now(), p.id);
        db.prepare("UPDATE reservation_requests SET status = 'confirmada', updated_at = ? WHERE id = ?").run(now(), r.id);
        db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_name, action, from_status, to_status, version, at)
          VALUES (?, ?, 'gateway', ?, 'pagamento_confirmado', 'aguardando_pagamento', 'confirmada', ?, ?)`).run(r.id, r.company_id, adapter.name, p.version, now());
        result = 'confirmado';
      } else {
        // Dinheiro chegou, mas o pedido não está mais aguardando pagamento: a equipe concilia (ver resolverConciliacao)
        db.prepare("UPDATE payments SET status = 'pago_a_conciliar', paid_at = ? WHERE id = ?").run(now(), p.id);
        db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_name, action, from_status, to_status, version, justification, at)
          VALUES (?, ?, 'gateway', ?, 'pagamento_a_conciliar', ?, ?, ?, ?, ?)`).run(r.id, r.company_id, adapter.name, r.status, r.status, r.version, `Valor ${brl(ev.amountCents)} chegou sem pedido ativo`, now());
        result = 'pago_a_conciliar';
        aviso = { title: 'Pagamento sem pedido ativo', body: `${r.code}: chegou ${brl(ev.amountCents)} para um pedido que não está aguardando pagamento (${r.status}). Confira com o financeiro.` };
      }
    } else if (ev.status === 'falhou' && p.status === 'pendente') {
      db.prepare("UPDATE payments SET status = 'falhou' WHERE id = ?").run(p.id);
      result = 'falhou';
    } else if (ev.status === 'reembolsado' && (p.status === 'pago' || p.status === 'pago_a_conciliar' || p.status === 'conciliado')) {
      db.prepare("UPDATE payments SET status = 'reembolsado' WHERE id = ?").run(p.id);
      // Só o pagamento que confirmou a reserva a cancela (e libera a vaga).
      // Devolver dinheiro que estava em conciliação só fecha essa pendência.
      if (p.status === 'pago' && r.status === 'confirmada') {
        db.prepare("UPDATE reservation_requests SET status = 'cancelada', updated_at = ? WHERE id = ?").run(now(), r.id);
        db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_name, action, from_status, to_status, version, justification, at)
          VALUES (?, ?, 'gateway', ?, 'reembolsado', 'confirmada', 'cancelada', ?, 'Estorno recebido do gateway', ?)`).run(r.id, r.company_id, adapter.name, p.version, now());
      }
      result = 'reembolsado';
    }
    record(p.id, result);
    audit(p.company_id, { type: 'gateway', id: adapter.name }, `pagamento.webhook_${result}`, 'payment', p.id, { event: ev.eventId });
    if (aviso) setImmediate(() => alertFinance(p.company_id, aviso.title, aviso.body));
  })();
  return { status: 200, body: { ok: ['confirmado', 'falhou', 'reembolsado', 'pago_a_conciliar', 'valor_divergente'].includes(result), result } };
}

/** Cobranças que chegaram sem pedido ativo e ainda não foram conciliadas (lista da tela). */
export function conciliacaoPendente(companyId) {
  return db.prepare(`SELECT p.id, p.request_id, p.amount_cents, p.paid_at, r.code, r.customer_name, r.status AS request_status
    FROM payments p JOIN reservation_requests r ON r.id = p.request_id
    WHERE p.company_id = ? AND p.status = 'pago_a_conciliar'
    ORDER BY p.paid_at DESC, p.id DESC`).all(companyId);
}

const NOTA_CONCILIACAO_MIN = 10;
/**
 * Fecha uma cobrança em conciliação com uma nota do que foi feito com o dinheiro
 * (devolvido por fora, mantido pela empresa etc.). Não confirma nem reativa pedido:
 * a reserva continua como está. Só funcionário com pagamentos.liberar.
 */
export function resolverConciliacao(companyId, actor, paymentId, justificativa) {
  if (actor?.type !== 'user') throw new ReservationError('SOMENTE_HUMANO', 'Somente um funcionário pode conciliar um pagamento.', 403);
  requirePerm(actor, 'pagamentos.liberar', 'Você não tem permissão para conciliar pagamentos.');
  const nota = String(justificativa || '').trim();
  if (nota.length < NOTA_CONCILIACAO_MIN) throw new ReservationError('JUSTIFICATIVA_OBRIGATORIA', `Descreva o que foi feito com o dinheiro (mínimo ${NOTA_CONCILIACAO_MIN} caracteres).`);
  const p = db.prepare('SELECT * FROM payments WHERE id = ? AND company_id = ?').get(Number(paymentId) || 0, companyId);
  if (!p) throw new ReservationError('NAO_ENCONTRADO', 'Pagamento não encontrado', 404);
  if (p.status !== 'pago_a_conciliar') throw new ReservationError('PAGAMENTO_NAO_CONCILIAVEL', 'Este pagamento não está pendente de conciliação.', 409);
  const r = db.prepare('SELECT * FROM reservation_requests WHERE id = ?').get(p.request_id);
  db.transaction(() => {
    const upd = db.prepare("UPDATE payments SET status = 'conciliado' WHERE id = ? AND status = 'pago_a_conciliar'").run(p.id);
    if (upd.changes !== 1) throw new ReservationError('PAGAMENTO_NAO_CONCILIAVEL', 'Este pagamento não está pendente de conciliação.', 409);
    db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_id, actor_name, action, from_status, to_status, version, justification, at)
      VALUES (?, ?, 'user', ?, ?, 'pagamento_conciliado', ?, ?, ?, ?, ?)`).run(r.id, companyId, String(actor.user.id), actor.user.name, r.status, r.status, r.version, nota, now());
  })();
  audit(companyId, { type: 'user', id: actor.user.id }, 'pagamento.conciliado', 'payment', p.id, { code: r.code, amount: p.amount_cents, nota });
  return db.prepare('SELECT * FROM payments WHERE id = ?').get(p.id);
}
