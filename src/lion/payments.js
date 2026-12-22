import crypto from 'node:crypto';
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { companySetting, audit } from '../core/tenancy.js';
import { requirePerm, userPermissions } from '../core/permissions.js';
import { getRequest, assertCheckoutAllowed, checkRoom, sweepExpired, ReservationError } from './reservations.js';
import { brl, composicaoDaCotacao } from './pricing.js';
import { estado as gatewayEstado, cobrancaReserva, setReservaHandler } from '../pagamentos/index.js';
import { GatewayError } from '../pagamentos/erros.js';
import { publicar, isoS, contatoDe } from '../core/eventos.js';

// ---------------------------------------------------------------------------
// LION CHECKOUT — arquitetura de adaptadores de pagamento.
//
// Provedores:
//  - "asaas" (083, padrão quando a empresa não escolheu outro): usa o gateway de src/pagamentos (mesma chave
//    no cofre da Central de integrações, mesmo ambiente sandbox/produção e MESMO webhook
//    /webhooks/pagamentos/asaas/:empresa). Sem a chave do Asaas fica desligado ("pagamento online aguardando
//    P-05") e nada muda para o cliente. Cobrança tipo link (Pix ou cartão na página do Asaas) + Pix copia e cola.
//  - "desativado": não gera cobrança.
//  - "demo": SOMENTE para desenvolvimento/testes (PAYMENTS_DEMO=1). Não cobra
//    ninguém; serve para testar o fluxo de ponta a ponta.
// Ver docs/APROVACAO-E-PAGAMENTOS.md e docs/PAGAMENTOS.md (seção Reservas).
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

// 083: dados públicos da cobrança do gateway no pedido (Pix copia e cola para a Minha conta, ambiente sandbox/produção)
migration('083_reserva_pagamento_online', (d) => {
  for (const [c, t] of [['pix_payload', 'TEXT'], ['environment', 'TEXT'], ['note', 'TEXT']]) if (!hasColumn('payments', c)) d.exec(`ALTER TABLE payments ADD COLUMN ${c} ${t}`);
  d.exec('CREATE INDEX IF NOT EXISTS idx_payments_ref_empresa ON payments(company_id, provider, provider_ref)');
});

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

/** Data AAAA-MM-DD no horário de Cuiabá (UTC-4). */
const diaCuiaba = (ts) => new Date((ts - 4 * 3600) * 1000).toISOString().slice(0, 10);

/**
 * Asaas (083): a cobrança sai pelo gateway de src/pagamentos. Não tem verify/parse aqui: o webhook do Asaas é o
 * de src/pagamentos (token do cofre), que entrega o evento a confirmarPeloGateway() abaixo.
 */
const asaasAdapter = {
  name: 'asaas',
  label: 'Asaas (Pix ou cartão pelo link)',
  enabled: (companyId) => !!companyId && gatewayEstado(companyId).pronto,
  async createCharge({ companyId, request: r, paymentId }) {
    const doc = String(r.customer_doc || '').replace(/\D/g, '');
    if (doc.length !== 11 && doc.length !== 14) throw new ReservationError('CPF_OBRIGATORIO', 'Para cobrar pelo Asaas, informe o CPF ou CNPJ do cliente no pedido (Alterar dados do cliente).', 400);
    const c = await cobrancaReserva(companyId, {
      valorCents: r.approved_total_cents, vencimento: diaCuiaba(r.approval_expires_at || now()),
      descricao: `Reserva ${r.code} — ${r.customer_name}`, referencia: `sal:${companyId}:reserva:${r.id}:pagamento:${paymentId}`,
      cliente: { nome: r.customer_name, doc, email: r.customer_email, telefone: r.customer_phone },
    });
    return { providerRef: c.ref, checkoutUrl: c.linkUrl, pixPayload: c.pixCopiaCola, environment: c.ambiente };
  },
};

export const ADAPTERS = { demo: demoAdapter, asaas: asaasAdapter };

/** Nome vindo de fora (configuração ou URL): só vale se for um adaptador de verdade (nada de 'constructor' etc.). */
const adapterNamed = (name) => (Object.hasOwn(ADAPTERS, name) ? ADAPTERS[name] : null);

/** Provedor escolhido pela empresa; sem escolha, o Asaas (que só liga com a chave no cofre). */
const configuredName = (companyId) => String(companySetting(companyId, 'payment_provider', 'asaas') ?? 'asaas');
export function providerFor(companyId) {
  const a = adapterNamed(configuredName(companyId));
  return a && a.enabled(companyId) ? a : null;
}
export const AVISO_P05 = 'Pagamento online aguardando a integração de pagamento: falta a chave de API do Asaas na Central de integrações (docs/PAGAMENTOS.md). Até lá, o pagamento segue como hoje (combinado com a equipe).';
export function paymentStatus(companyId) {
  const name = configuredName(companyId);
  const a = providerFor(companyId);
  const asaasPronto = asaasAdapter.enabled(companyId);
  return {
    provider: a ? a.name : 'desativado', label: a ? a.label : name === 'asaas' && !asaasPronto ? 'Pagamento online aguardando a chave do Asaas' : 'Nenhum gateway configurado — checkout desativado',
    configured: name, demo: !!a && a.name === 'demo',
    aviso: a ? (a.name === 'asaas' && gatewayEstado(companyId).ambiente === 'sandbox' ? 'Asaas em ambiente de TESTES (sandbox): as cobranças não valem de verdade.' : null)
      : !asaasPronto ? AVISO_P05 : null,
    available: Object.values(ADAPTERS).filter((x) => x.enabled(companyId)).map((x) => ({ name: x.name, label: x.label })),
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
    charge = await adapter.createCharge({ payment: { amount: r.approved_total_cents, code: r.code, customer: r.customer_name }, companyId, request: r, paymentId: pid });
  } catch (err) {
    db.prepare("UPDATE payments SET status = 'falhou', note = ? WHERE id = ?").run(String(err?.message || err).slice(0, 300), pid);
    if (err instanceof ReservationError) throw err; // ex.: falta CPF/CNPJ no pedido
    if (err instanceof GatewayError && err.status < 500) throw new ReservationError('GATEWAY_RECUSOU', String(err.message).slice(0, 300), 422);
    console.error('Checkout: gateway não respondeu:', err.message);
    throw new ReservationError('GATEWAY_FALHOU', 'O gateway de pagamento não respondeu. Tente liberar o pagamento de novo.', 502);
  }
  // 3) Guarda a referência mesmo se o pedido tiver mudado: se o cliente pagar, a equipe concilia
  db.prepare('UPDATE payments SET provider_ref = ?, checkout_url = ?, pix_payload = ?, environment = ? WHERE id = ?')
    .run(charge.providerRef, charge.checkoutUrl || null, charge.pixPayload || null, charge.environment || null, pid);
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
  // O Asaas não usa esta rota: o webhook dele é /webhooks/pagamentos/asaas/:empresa (src/pagamentos)
  if (!adapter || typeof adapter.verify !== 'function' || !adapter.enabled()) return { status: 404, body: { error: 'provedor desconhecido' } };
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
  db.transaction(() => {
    result = applyPaymentEvent(adapter.name, p, ev);
    record(p.id, result);
  })();
  return { status: 200, body: { ok: ['confirmado', 'falhou', 'reembolsado', 'pago_a_conciliar', 'valor_divergente'].includes(result), result } };
}

/**
 * Núcleo comum (demo e Asaas): aplica um evento do gateway a UMA cobrança de pedido. Chamar dentro de transação.
 * ev = { eventId, status: 'pago'|'falhou'|'cancelado'|'reembolsado', amountCents }. Devolve o resultado (texto).
 * Confirma só se: valor confere, a versão paga é a aprovada e o pedido está aguardando pagamento.
 */
function applyPaymentEvent(providerName, p, ev) {
  let result = 'ignorado';
  let aviso = null;
  const r = db.prepare('SELECT * FROM reservation_requests WHERE id = ? AND company_id = ?').get(p.request_id, p.company_id);
  if (!r) return 'pedido_desconhecido';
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
        VALUES (?, ?, 'gateway', ?, 'pagamento_confirmado', 'aguardando_pagamento', 'confirmada', ?, ?)`).run(r.id, r.company_id, providerName, p.version, now());
      result = 'confirmado';
    } else {
      // Dinheiro chegou, mas o pedido não está mais aguardando pagamento: a equipe concilia (ver resolverConciliacao)
      db.prepare("UPDATE payments SET status = 'pago_a_conciliar', paid_at = ? WHERE id = ?").run(now(), p.id);
      db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_name, action, from_status, to_status, version, justification, at)
        VALUES (?, ?, 'gateway', ?, 'pagamento_a_conciliar', ?, ?, ?, ?, ?)`).run(r.id, r.company_id, providerName, r.status, r.status, r.version, `Valor ${brl(ev.amountCents)} chegou sem pedido ativo`, now());
      result = 'pago_a_conciliar';
      aviso = { title: 'Pagamento sem pedido ativo', body: `${r.code}: chegou ${brl(ev.amountCents)} para um pedido que não está aguardando pagamento (${r.status}). Confira com o financeiro.` };
    }
  } else if (ev.status === 'falhou' && p.status === 'pendente') {
    db.prepare("UPDATE payments SET status = 'falhou' WHERE id = ?").run(p.id);
    result = 'falhou';
  } else if (ev.status === 'cancelado' && p.status === 'pendente') {
    // cobrança removida no painel do gateway: o pedido continua aprovado e a equipe pode liberar outro link
    db.prepare("UPDATE payments SET status = 'cancelado', note = 'Removida no painel do gateway' WHERE id = ?").run(p.id);
    result = 'cancelado';
  } else if (ev.status === 'reembolsado' && (p.status === 'pago' || p.status === 'pago_a_conciliar' || p.status === 'conciliado')) {
    db.prepare("UPDATE payments SET status = 'reembolsado' WHERE id = ?").run(p.id);
    // Só o pagamento que confirmou a reserva a cancela (e libera a vaga).
    // Devolver dinheiro que estava em conciliação só fecha essa pendência.
    if (p.status === 'pago' && r.status === 'confirmada') {
      // 114: só quem muda de "confirmada" para "cancelada" publica (reserva já cancelada por outra via não repete o evento)
      const mudou = db.prepare("UPDATE reservation_requests SET status = 'cancelada', updated_at = ? WHERE id = ? AND status = 'confirmada'").run(now(), r.id).changes === 1;
      if (mudou) {
        db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_name, action, from_status, to_status, version, justification, at)
          VALUES (?, ?, 'gateway', ?, 'reembolsado', 'confirmada', 'cancelada', ?, 'Estorno recebido do gateway', ?)`).run(r.id, r.company_id, providerName, p.version, now());
        publicarCancelamentoPorEstorno(r);
      }
    }
    result = 'reembolsado';
  }
  audit(p.company_id, { type: 'gateway', id: providerName }, `pagamento.webhook_${result}`, 'payment', p.id, { event: String(ev.eventId || '').slice(0, 80) });
  if (financeiroHook && FIN_RESULTADOS.includes(result)) financeiroHook({ providerName, payment: p, request: r, result, ev }); // 119: lançamento no Financeiro
  if (aviso) setImmediate(() => alertFinance(p.company_id, aviso.title, aviso.body));
  return result;
}

/**
 * 119: lançamento do pagamento online no Financeiro (src/fin-reserva-online.js). Chamado DENTRO da transação do
 * webhook, só quando o evento mudou a cobrança (confirmado, pago a conciliar ou reembolsado). O gancho nunca lança.
 */
const FIN_RESULTADOS = ['confirmado', 'pago_a_conciliar', 'reembolsado'];
let financeiroHook = null;
export function setFinanceiroHook(fn) { financeiroHook = typeof fn === 'function' ? fn : null; }

/**
 * 114: webhooks de saída — `reserva.cancelada` também quando o ESTORNO do gateway cancela a reserva confirmada.
 * Roda dentro da transação do webhook (se ela for desfeita, a entrega enfileirada some junto; publicar() nunca lança).
 * Mesmos campos do cancelamento pela equipe (src/lion/reservations.js) + origem 'estorno_gateway'. Sem dado pessoal.
 */
function publicarCancelamentoPorEstorno(r) {
  publicar(r.company_id, 'reserva.cancelada', () => {
    const c = db.prepare('SELECT * FROM reservation_requests WHERE id = ?').get(r.id);
    return {
      dados: { reserva_id: c.id, codigo: c.code, situacao_anterior: 'confirmada', total_centavos: c.total_cents,
        retirada_em: isoS(c.start_at), devolucao_em: isoS(c.end_at), cancelada_em: isoS(c.updated_at), origem: 'estorno_gateway' },
      contato: contatoDe(c.customer_name, c.customer_phone),
    };
  });
}

/**
 * Evento do webhook do Asaas (src/pagamentos já conferiu o token DESTA empresa e gravou o evento com índice único,
 * então cada evento chega aqui uma vez só). Procura a cobrança de reserva SÓ dentro da empresa da URL.
 * Devolve 'reserva_<resultado>' ou null (não é cobrança de reserva: segue o fluxo das faturas).
 */
export function confirmarPeloGateway(companyId, provider, ev) {
  const p = db.prepare('SELECT * FROM payments WHERE company_id = ? AND provider = ? AND provider_ref = ?').get(companyId, provider, ev.ref);
  if (!p) return null;
  const status = { paga: 'pago', estornada: 'reembolsado', cancelada: 'cancelado' }[ev.acao] || null;
  if (!status) return `reserva_${ev.acao || 'ignorado'}`; // vencida: Pix/cartão ainda podem ser pagos; nada muda
  sweepExpired(); // validade vencida vale antes de decidir: pagamento que chega depois vai para conciliação
  const atual = db.prepare('SELECT * FROM payments WHERE id = ?').get(p.id);
  return `reserva_${applyPaymentEvent(provider, atual, { eventId: ev.eventoId, status, amountCents: ev.valorCents, forma: ev.forma || null, pagoEm: ev.pagoEm || null })}`;
}
setReservaHandler(confirmarPeloGateway);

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

// ---------- Minha conta do site: os pedidos de reserva do cliente logado (GET /portal/api/me/reservas) ----------
// O cliente entra com código pelo WhatsApp (ou senha); a lista vem pelo CPF/CNPJ da CONTA, nunca por algo enviado
// pelo navegador. Só dados do próprio pedido: nada de notas internas, histórico da equipe ou custos.
const STATUS_CLIENTE = {
  solicitada: 'Recebido — em análise pela equipe', em_analise: 'Em análise pela equipe', docs_pendentes: 'Documentos pendentes — fale com a equipe',
  correcao: 'Em ajuste com a equipe', aprovada: 'Aprovado — o pagamento será liberado pela equipe', aguardando_pagamento: 'Aguardando pagamento',
  confirmada: 'Reserva confirmada (pagamento recebido)', rejeitada: 'Não aprovado', cancelada: 'Cancelado', expirada: 'Prazo para pagamento vencido',
};
export function minhasReservas(companyId, account) {
  const doc = String(account?.doc || '').replace(/\D/g, '');
  if (account?.audience !== 'cliente' || (doc.length !== 11 && doc.length !== 14)) return { list: [], online: false };
  sweepExpired();
  const rows = db.prepare(`SELECT * FROM reservation_requests WHERE company_id = ? AND customer_doc = ? AND created_at >= ? ORDER BY id DESC LIMIT 30`)
    .all(companyId, doc, now() - 400 * 86400);
  const list = rows.map((r) => {
    const q = JSON.parse(r.quote_json || '{}');
    const pend = r.status === 'aguardando_pagamento'
      ? db.prepare("SELECT checkout_url, pix_payload, environment, amount_cents FROM payments WHERE request_id = ? AND company_id = ? AND status = 'pendente' ORDER BY id DESC LIMIT 1").get(r.id, companyId) : null;
    const link = pend && /^https:\/\//i.test(pend.checkout_url || '') ? pend.checkout_url : null;
    return {
      code: r.code, status: r.status, status_label: STATUS_CLIENTE[r.status] || r.status,
      vehicle: q.vehicle ? `${q.vehicle.category || ''}${q.vehicle.model ? ` (${q.vehicle.brand || ''} ${q.vehicle.model} ou similar)` : ''}`.trim() : null,
      start_at: r.start_at, end_at: r.end_at, days: q.days || null,
      total_cents: r.approved_total_cents ?? r.total_cents, approved: r.approved_total_cents != null,
      // 193 (P-183h): composição do valor mostrado, só quando a proposta guardada é a do valor exibido (mesmo total)
      ...(() => { const total = r.approved_total_cents ?? r.total_cents; const c = q.totalCents === total ? composicaoDaCotacao(q) : null;
        return c?.confere && c.calendario ? { calendario: { diaria_base_cents: c.diaria_base_cents, dias: c.dias, cents: c.calendario.cents, faixas: c.calendario.faixas.map((f) => ({ nome: f.nome, pct: f.pct, diarias: f.diarias, datas: f.datas, cents: f.cents })) } } : {}; })(),
      pay: pend && (link || pend.pix_payload) ? { link, pix: pend.pix_payload || null, amount_cents: pend.amount_cents, sandbox: pend.environment === 'sandbox' } : null,
    };
  });
  return { list, online: !!providerFor(companyId) };
}
