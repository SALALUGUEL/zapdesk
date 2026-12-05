import crypto from 'node:crypto';
import { db } from '../db.js';
import { companySetting, audit } from '../core/tenancy.js';
import { requirePerm } from '../core/permissions.js';
import { getRequest, assertCheckoutAllowed, ReservationError } from './reservations.js';

// ---------------------------------------------------------------------------
// LION CHECKOUT — arquitetura de adaptadores de pagamento.
//
// Nenhum gateway real vem ligado. Provedores:
//  - "desativado" (padrão): não gera cobrança.
//  - "demo": SOMENTE para desenvolvimento/testes (PAYMENTS_DEMO=1). Não cobra
//    ninguém; serve para testar o fluxo de ponta a ponta.
// Mercado Pago, Asaas e Pagar.me entram aqui como novos adaptadores quando a
// empresa contratar e informar as credenciais (ver docs/PAGAMENTOS.md).
//
// Regras:
//  - Cobrança só para pedido APROVADO por um funcionário (assertCheckoutAllowed).
//  - Valor da cobrança = total da versão aprovada (nunca vindo do navegador).
//  - Confirmação só por webhook com assinatura válida, idempotente e com
//    valor e referência conferidos. Comprovante do cliente não confirma nada.
//  - Nada de dados de cartão neste sistema (o gateway cuida disso).
// ---------------------------------------------------------------------------

const now = () => Math.floor(Date.now() / 1000);

/** Interface de um adaptador. */
const demoAdapter = {
  name: 'demo',
  label: 'Demonstração (não cobra de verdade)',
  enabled: () => process.env.PAYMENTS_DEMO === '1',
  secret: () => process.env.PAYMENT_WEBHOOK_SECRET_DEMO || '',
  async createCharge({ payment }) {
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

export function providerFor(companyId) {
  const name = companySetting(companyId, 'payment_provider', 'desativado');
  const a = ADAPTERS[name];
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
  const r = getRequest(companyId, requestId);
  assertCheckoutAllowed(r);
  const adapter = providerFor(companyId);
  if (!adapter) throw new ReservationError('SEM_GATEWAY', 'Nenhum gateway de pagamento configurado. O checkout está desativado.', 409);
  const open = db.prepare("SELECT * FROM payments WHERE request_id = ? AND version = ? AND status = 'pendente'").get(r.id, r.approved_version);
  if (open) return open;
  const amount = r.approved_total_cents;
  const { providerRef, checkoutUrl } = await adapter.createCharge({ payment: { amount, code: r.code, customer: r.customer_name } });
  const id = db.transaction(() => {
    const pid = Number(db.prepare(`INSERT INTO payments (company_id, request_id, version, provider, provider_ref, amount_cents, checkout_url, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(companyId, r.id, r.approved_version, adapter.name, providerRef, amount, checkoutUrl, actor.user.id, now()).lastInsertRowid);
    db.prepare("UPDATE reservation_requests SET status = 'aguardando_pagamento', updated_at = ? WHERE id = ?").run(now(), r.id);
    db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_id, actor_name, action, from_status, to_status, version, at)
      VALUES (?, ?, 'user', ?, ?, 'checkout_liberado', ?, 'aguardando_pagamento', ?, ?)`).run(r.id, companyId, String(actor.user.id), actor.user.name, r.status, r.version, now());
    return pid;
  })();
  audit(companyId, { type: 'user', id: actor.user.id }, 'pagamento.checkout_liberado', 'payment', id, { code: r.code, amount, provider: adapter.name });
  return db.prepare('SELECT * FROM payments WHERE id = ?').get(id);
}

/**
 * Webhook do gateway. Retorna { status, body } para a resposta HTTP.
 * Só confirma se: assinatura OK, evento novo, pagamento existe, valor confere,
 * a versão paga é a versão aprovada e o pedido está aguardando pagamento.
 */
export function handleWebhook(providerName, rawBody, headers, body) {
  const adapter = ADAPTERS[providerName];
  if (!adapter || !adapter.enabled()) return { status: 404, body: { error: 'provedor desconhecido' } };
  if (!adapter.verify(rawBody, headers)) return { status: 401, body: { error: 'assinatura inválida' } };
  const ev = adapter.parse(body || {});
  if (!ev.eventId || !ev.providerRef) return { status: 400, body: { error: 'evento incompleto' } };
  // Idempotência: o mesmo evento nunca é processado duas vezes
  const seen = db.prepare('SELECT result FROM payment_events WHERE provider = ? AND event_id = ?').get(adapter.name, ev.eventId);
  if (seen) return { status: 200, body: { ok: true, duplicate: true, result: seen.result } };
  const record = (paymentId, result) => db.prepare('INSERT INTO payment_events (provider, event_id, payment_id, result, received_at) VALUES (?, ?, ?, ?, ?)').run(adapter.name, ev.eventId, paymentId, result, now());

  const p = db.prepare('SELECT * FROM payments WHERE provider = ? AND provider_ref = ?').get(adapter.name, ev.providerRef);
  if (!p) { record(null, 'pagamento_desconhecido'); return { status: 200, body: { ok: false, result: 'pagamento_desconhecido' } }; }
  let result = 'ignorado';
  db.transaction(() => {
    const r = db.prepare('SELECT * FROM reservation_requests WHERE id = ?').get(p.request_id);
    if (ev.status === 'pago') {
      if (p.status !== 'pendente') result = `pagamento_${p.status}`;
      else if (ev.amountCents !== p.amount_cents) result = 'valor_divergente';
      else if (r.approved_version !== p.version || r.status !== 'aguardando_pagamento') result = 'pedido_mudou_depois_da_cobranca';
      else {
        db.prepare("UPDATE payments SET status = 'pago', paid_at = ? WHERE id = ?").run(now(), p.id);
        db.prepare("UPDATE reservation_requests SET status = 'confirmada', updated_at = ? WHERE id = ?").run(now(), r.id);
        db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_name, action, from_status, to_status, version, at)
          VALUES (?, ?, 'gateway', ?, 'pagamento_confirmado', 'aguardando_pagamento', 'confirmada', ?, ?)`).run(r.id, r.company_id, adapter.name, p.version, now());
        result = 'confirmado';
      }
    } else if (ev.status === 'falhou' && p.status === 'pendente') {
      db.prepare("UPDATE payments SET status = 'falhou' WHERE id = ?").run(p.id);
      result = 'falhou';
    } else if (ev.status === 'reembolsado' && p.status === 'pago') {
      db.prepare("UPDATE payments SET status = 'reembolsado' WHERE id = ?").run(p.id);
      result = 'reembolsado';
    }
    record(p.id, result);
    audit(p.company_id, { type: 'gateway', id: adapter.name }, `pagamento.webhook_${result}`, 'payment', p.id, { event: ev.eventId });
  })();
  return { status: 200, body: { ok: result === 'confirmado' || result === 'falhou' || result === 'reembolsado', result } };
}
