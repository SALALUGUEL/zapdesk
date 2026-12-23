// ---------------------------------------------------------------------------
// Pagamentos (077) — adaptador do ASAAS (gateway escolhido em sal/GATEWAY-PAGAMENTO.md).
// API oficial v3 (https://docs.asaas.com): autenticação pelo cabeçalho `access_token` com a chave da conta;
// sandbox e produção são contas e chaves SEPARADAS. Fluxo de uma cobrança:
//   1) cliente: GET /customers?cpfCnpj=… (reaproveita) ou POST /customers;
//   2) POST /payments { customer, billingType PIX | BOLETO | UNDEFINED (link: o cliente escolhe), value, dueDate,
//      description, externalReference } → id, invoiceUrl (página de pagamento), bankSlipUrl;
//   3) Pix (também no boleto): GET /payments/{id}/pixQrCode → payload (copia e cola) e encodedImage (PNG base64);
//      boleto: GET /payments/{id}/identificationField → linha digitável.
// Consultar: GET /payments/{id}. Cancelar (só cobrança em aberto): DELETE /payments/{id}.
// Webhook: o Asaas manda o token escolhido no painel no cabeçalho `asaas-access-token`; cada evento tem `id` único
// (entrega "pelo menos uma vez": a idempotência é nossa). Eventos usados: PAYMENT_RECEIVED / PAYMENT_CONFIRMED (pago),
// PAYMENT_DELETED (removida), PAYMENT_REFUNDED (estornada), PAYMENT_OVERDUE (vencida).
// Nunca registra a chave nem o token em log ou erro.
// ---------------------------------------------------------------------------
import crypto from 'node:crypto';
import { GatewayError } from './erros.js';

const BILLING = { pix: 'PIX', boleto: 'BOLETO', link: 'UNDEFINED' };
const FORMA = { PIX: 'pix', BOLETO: 'boleto', CREDIT_CARD: 'cartao', DEBIT_CARD: 'cartao', TRANSFER: 'transferencia', DEPOSIT: 'transferencia', RECEIVED_IN_CASH: 'dinheiro' };
const ACAO = {
  PAYMENT_RECEIVED: 'paga', PAYMENT_CONFIRMED: 'paga',
  PAYMENT_DELETED: 'cancelada', PAYMENT_REFUNDED: 'estornada', PAYMENT_OVERDUE: 'vencida',
};
const SITUACAO = {
  PENDING: 'pendente', AWAITING_RISK_ANALYSIS: 'pendente', AUTHORIZED: 'pendente',
  RECEIVED: 'paga', CONFIRMED: 'paga', RECEIVED_IN_CASH: 'paga',
  OVERDUE: 'vencida', REFUNDED: 'estornada', REFUND_REQUESTED: 'estornada', REFUND_IN_PROGRESS: 'estornada',
};
const toCents = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100));
const digits = (v) => String(v ?? '').replace(/\D/g, '');
const dateOnly = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : null);

/**
 * 208 — SÓ PARA TESTE/ENSAIO LOCAL: ZAPDESK_TESTE_ASAAS_URL aponta as chamadas do Asaas para um servidor FALSO na
 * própria máquina (test/apoio-asaas-falso.js), para ensaiar pagamento online sem sair para a internet. Travas:
 * só vale endereço http://127.0.0.1:porta ou http://localhost:porta (qualquer outro é ignorado) e só no ambiente
 * SANDBOX da empresa (em "produção" a variável não tem efeito). Ausente — como no servidor de verdade — nada muda.
 */
export function baseDeTeste(ambiente, env = process.env) {
  const u = String(env.ZAPDESK_TESTE_ASAAS_URL || '');
  if (!u || ambiente === 'producao') return null;
  return /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}(\/[\w\-./]*)?$/.test(u) ? u.replace(/\/+$/, '') : null;
}

/** Uma chamada à API do Asaas. Erro → GatewayError com a mensagem do Asaas (sem a chave). */
export async function call(cfg, method, path, body) { // exportada: pré-autorização (src/pagamentos/preautorizacao.js)
  const base = baseDeTeste(cfg.ambiente) || asaas.ambientes[cfg.ambiente] || asaas.ambientes.sandbox;
  const f = cfg.fetch || globalThis.fetch;
  let res;
  try {
    res = await f(`${base}${path}`, {
      method,
      headers: { access_token: cfg.apiKey, 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': cfg.userAgent || 'SAL-Plataforma' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    throw new GatewayError(`O Asaas não respondeu (${String(err?.name === 'TimeoutError' ? 'tempo esgotado' : err?.message || err).slice(0, 80)}).`);
  }
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) {
    if (res.status === 401) throw new GatewayError('O Asaas recusou a chave de API (401). Confira se a chave é do ambiente escolhido (sandbox × produção) e se não foi revogada.', 502, 'GATEWAY_CHAVE');
    const msg = Array.isArray(data?.errors) && data.errors.length ? data.errors.map((e) => e.description || e.code).join('; ') : `HTTP ${res.status}`;
    throw new GatewayError(`Asaas: ${String(msg).slice(0, 240)}`, res.status >= 500 ? 502 : 422);
  }
  return data || {};
}

export const asaas = {
  name: 'asaas',
  label: 'Asaas',
  ambientes: { sandbox: 'https://api-sandbox.asaas.com/v3', producao: 'https://api.asaas.com/v3' },

  /** Cliente no Asaas pelo CPF/CNPJ (reaproveita o que já existir). */
  async cliente(cfg, c) {
    const doc = digits(c.doc);
    if (doc.length !== 11 && doc.length !== 14) throw new GatewayError('CPF/CNPJ do cliente inválido para gerar a cobrança.', 400, 'DOCUMENTO');
    const found = await call(cfg, 'GET', `/customers?cpfCnpj=${doc}&limit=1`);
    if (found?.data?.[0]?.id) return found.data[0].id;
    const phone = digits(c.telefone).replace(/^55(?=\d{10,11}$)/, '');
    const novo = await call(cfg, 'POST', '/customers', {
      name: String(c.nome || '').slice(0, 100), cpfCnpj: doc,
      ...(c.email ? { email: String(c.email).slice(0, 100) } : {}),
      ...(phone.length >= 10 ? { mobilePhone: phone } : {}),
      notificationDisabled: true, // os avisos ao cliente saem pela SAL (WhatsApp/e-mail), não pelo Asaas
    });
    if (!novo?.id) throw new GatewayError('O Asaas não devolveu o cliente criado.');
    return novo.id;
  },

  async criarCobranca(cfg, p) {
    const billingType = BILLING[p.tipo];
    if (!billingType) throw new GatewayError('Tipo de cobrança inválido.', 400, 'TIPO');
    const customer = await this.cliente(cfg, p.cliente || {});
    const pay = await call(cfg, 'POST', '/payments', {
      customer, billingType, value: Number((p.valorCents / 100).toFixed(2)), dueDate: p.vencimento,
      description: String(p.descricao || '').slice(0, 500), externalReference: String(p.referencia || '').slice(0, 100),
    });
    if (!pay?.id) throw new GatewayError('O Asaas não devolveu a cobrança criada.');
    const out = { ref: pay.id, clienteRef: customer, situacao: SITUACAO[pay.status] || 'pendente', linkUrl: pay.invoiceUrl || null, boletoUrl: pay.bankSlipUrl || null, boletoLinha: null, pixCopiaCola: null, pixImagem: null, pixExpira: null };
    // Pix e linha digitável: se falhar, a cobrança existe e a página do Asaas (invoiceUrl) continua valendo.
    // comPix: no link (o cliente escolhe Pix ou cartão na página) também tenta trazer o Pix copia e cola (reserva do site).
    if (p.tipo === 'pix' || p.tipo === 'boleto' || (p.tipo === 'link' && p.comPix)) {
      try {
        const q = await call(cfg, 'GET', `/payments/${encodeURIComponent(pay.id)}/pixQrCode`);
        out.pixCopiaCola = q.payload || null;
        out.pixImagem = q.encodedImage && /^[A-Za-z0-9+/=]+$/.test(q.encodedImage) && q.encodedImage.length < 200000 ? q.encodedImage : null;
        out.pixExpira = q.expirationDate || null;
      } catch { /* segue com o link */ }
    }
    if (p.tipo === 'boleto') {
      try { out.boletoLinha = (await call(cfg, 'GET', `/payments/${encodeURIComponent(pay.id)}/identificationField`)).identificationField || null; } catch { /* segue */ }
    }
    return out;
  },

  /** Confere se a chave funciona (lista 1 cliente; não cria nada). */
  async testar(cfg) {
    await call(cfg, 'GET', '/customers?limit=1');
    return { ok: true };
  },

  async consultar(cfg, ref) {
    const p = await call(cfg, 'GET', `/payments/${encodeURIComponent(ref)}`);
    return {
      ref: p.id, situacao: p.deleted ? 'cancelada' : SITUACAO[p.status] || 'outra', status_gateway: p.status || null,
      valorCents: toCents(p.value), liquidoCents: toCents(p.netValue),
      pagoEm: dateOnly(p.clientPaymentDate || p.paymentDate || p.confirmedDate), forma: FORMA[p.billingType] || null,
    };
  },

  async cancelar(cfg, ref) {
    const r = await call(cfg, 'DELETE', `/payments/${encodeURIComponent(ref)}`);
    if (r?.deleted !== true) throw new GatewayError('O Asaas não confirmou o cancelamento da cobrança.');
    return { ok: true };
  },

  /** Confere o token do cabeçalho `asaas-access-token` com o token guardado no cofre (tempo constante). */
  autenticarWebhook(cfg, headers = {}) {
    const esperado = String(cfg.webhookToken || '');
    const veio = String(headers['asaas-access-token'] || '');
    if (!esperado || !veio) return false;
    const a = crypto.createHash('sha256').update(veio).digest();
    const b = crypto.createHash('sha256').update(esperado).digest();
    return crypto.timingSafeEqual(a, b);
  },

  lerWebhook(body = {}) {
    const p = body.payment || {};
    return {
      eventoId: String(body.id || '').slice(0, 120), tipo: String(body.event || '').slice(0, 60), acao: ACAO[body.event] || null,
      ref: String(p.id || '').slice(0, 80), referencia: String(p.externalReference || '').slice(0, 100),
      valorCents: toCents(p.value), liquidoCents: toCents(p.netValue),
      pagoEm: dateOnly(p.clientPaymentDate || p.paymentDate || p.confirmedDate), forma: FORMA[p.billingType] || null,
    };
  },
};
