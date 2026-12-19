// ---------------------------------------------------------------------------
// Pagamentos — PRÉ-AUTORIZAÇÃO no cartão (caução da locação) no ASAAS. Usada por src/frota/caucao.js (085).
// Conferido na documentação oficial (docs.asaas.com, páginas atualizadas em 11/12/2026):
//   - Criar: POST /v3/payments com billingType CREDIT_CARD e authorizeOnly: true ("Realizar apenas a
//     Pré-Autorização da cobrança"). Sem dados de cartão na criação, o Asaas devolve a invoiceUrl e o PAGADOR
//     digita o cartão na página do Asaas (nenhum dado de cartão passa pela SAL). Autorizada, a cobrança fica com
//     status AUTHORIZED e o webhook manda PAYMENT_AUTHORIZED.
//     >> A CONFIRMAR no sandbox (P-05): a documentação descreve authorizeOnly junto do processamento direto do
//        cartão e não diz com todas as letras que a página da fatura (invoiceUrl) respeita o authorizeOnly; o
//        esquema também marca remoteIp (IP do aparelho do pagador) como obrigatório, e a SAL não conhece esse IP
//        quando o cliente paga pela página do Asaas. Se o Asaas recusar, a mensagem dele aparece na tela.
//   - Prazo da reserva: padrão 3 dias; configurável de 3 a 7 dias e, para contas MCC 7512 (locadora), de 3 a 25 dias:
//     POST /v3/creditCard/preAuthorization/config { daysToExpire } (vale só para as pré-autorizações criadas depois).
//     Passado o prazo, "a reserva é revertida automaticamente" (o Asaas não documenta evento próprio de expiração).
//   - Capturar: POST /v3/payments/{id}/captureAuthorizedPayment (corpo vazio; status precisa ser AUTHORIZED e dentro
//     do prazo). A API NÃO documenta captura de valor parcial: captura o valor autorizado inteiro.
//   - Captura PARCIAL = capturar e, em seguida, estornar a diferença: POST /v3/payments/{id}/refund { value,
//     description } ("Estorna total ou parcialmente uma cobrança paga por cartão de crédito ou Pix"; cartão pode ser
//     estornado quando confirmado ou recebido; pode levar até 10 dias úteis para aparecer na fatura do cliente).
//   - Liberar sem capturar: a documentação NÃO tem endpoint específico de cancelamento de pré-autorização. Usamos
//     DELETE /v3/payments/{id} ("Remove uma cobrança... quando não deve mais permanecer ativa"; evento PAYMENT_DELETED).
//     >> A CONFIRMAR no sandbox (P-05) que a remoção desfaz a reserva no cartão; se o Asaas recusar, a reserva cai
//        sozinha no fim do prazo.
//   - Consultar: GET /v3/payments/{id} (status AUTHORIZED, CONFIRMED, RECEIVED, REFUNDED…; deleted: true).
// Nunca registra a chave em log ou erro (call() do adaptador cuida disso).
// ---------------------------------------------------------------------------
import { asaas, call } from './asaas.js';
import { GatewayError } from './erros.js';

const reais = (cents) => Number((Number(cents) / 100).toFixed(2));
const toCents = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100));

export const PRAZO = { padrao: 3, min: 3, max_comum: 7, max_locadora: 25 };

/** Cria a pré-autorização (cliente digita o cartão na página do Asaas). → { ref, clienteRef, linkUrl, status } */
export async function criarPreAutorizacao(cfg, p) {
  const customer = await asaas.cliente(cfg, p.cliente || {});
  const pay = await call(cfg, 'POST', '/payments', {
    customer, billingType: 'CREDIT_CARD', value: reais(p.valorCents), dueDate: p.vencimento, authorizeOnly: true,
    description: String(p.descricao || '').slice(0, 500), externalReference: String(p.referencia || '').slice(0, 100),
  });
  if (!pay?.id) throw new GatewayError('O Asaas não devolveu a pré-autorização criada.');
  return { ref: pay.id, clienteRef: customer, linkUrl: pay.invoiceUrl || null, status: pay.status || null };
}

/** Captura o valor autorizado (inteiro). → { status, valorCents } */
export async function capturar(cfg, ref) {
  const r = await call(cfg, 'POST', `/payments/${encodeURIComponent(ref)}/captureAuthorizedPayment`, {});
  return { status: r.status || null, valorCents: toCents(r.value) };
}

/** Estorna parte do valor já capturado (usado para "capturar só uma parte"). */
export async function estornar(cfg, ref, valorCents, descricao) {
  const r = await call(cfg, 'POST', `/payments/${encodeURIComponent(ref)}/refund`, { value: reais(valorCents), description: String(descricao || '').slice(0, 300) });
  return { status: r.status || null };
}

/** Remove a cobrança (pré-autorização não capturada / link ainda não pago). */
export async function remover(cfg, ref) {
  const r = await call(cfg, 'DELETE', `/payments/${encodeURIComponent(ref)}`);
  if (r?.deleted !== true) throw new GatewayError('O Asaas não confirmou a remoção da pré-autorização.');
  return { ok: true };
}

/** Situação no Asaas. → { status, deleted, valorCents } */
export async function consultar(cfg, ref) {
  const p = await call(cfg, 'GET', `/payments/${encodeURIComponent(ref)}`);
  return { status: p.status || null, deleted: p.deleted === true, valorCents: toCents(p.value) };
}

/** Grava no Asaas o prazo das próximas pré-autorizações (3 a 7 dias; até 25 para MCC 7512). */
export async function configurarPrazo(cfg, dias) {
  const r = await call(cfg, 'POST', '/creditCard/preAuthorization/config', { daysToExpire: Number(dias) });
  return { dias: Number(r.daysToExpire ?? dias) };
}
