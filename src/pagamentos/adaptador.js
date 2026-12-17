// ---------------------------------------------------------------------------
// Pagamentos (077) — interface genérica de um gateway.
// Cada gateway é um objeto com:
//   name, label, ambientes { sandbox, producao } (URL base da API)
//   async criarCobranca(cfg, pedido) → Cobranca
//   async consultar(cfg, ref)        → Situacao
//   async cancelar(cfg, ref)         → { ok: true }
//   autenticarWebhook(cfg, headers)  → boolean (token/assinatura conferidos)
//   lerWebhook(body)                 → Evento normalizado
// cfg = { apiKey, webhookToken, ambiente: 'sandbox'|'producao', fetch, userAgent }
// pedido = { tipo: 'pix'|'boleto'|'link', valorCents, vencimento: 'AAAA-MM-DD', descricao, referencia,
//            cliente: { nome, doc, email, telefone } }
// Cobranca = { ref, clienteRef, situacao, linkUrl, boletoUrl, boletoLinha, pixCopiaCola, pixImagem, pixExpira }
// Situacao = { ref, situacao: 'pendente'|'paga'|'cancelada'|'estornada'|'vencida'|'outra', valorCents, liquidoCents,
//              pagoEm, forma }
// Evento   = { eventoId, tipo (nome do evento no gateway), acao: 'paga'|'cancelada'|'estornada'|'vencida'|null,
//              ref, referencia, valorCents, liquidoCents, pagoEm, forma }
// Nada de dados de cartão passa por este sistema: o cartão é digitado na página do próprio gateway (link).
// ---------------------------------------------------------------------------
import { asaas } from './asaas.js';
import { GatewayError } from './erros.js';

export { GatewayError };

export const GATEWAYS = { asaas };
export const TIPOS = { pix: 'Pix (QR Code e copia e cola)', boleto: 'Boleto (com Pix no boleto)', link: 'Link de pagamento (o cliente escolhe Pix, boleto ou cartão)' };
export const AMBIENTES = { sandbox: 'Sandbox (testes: não cobra de verdade)', producao: 'Produção (cobra de verdade)' };

export const gatewayNamed = (name) => (Object.hasOwn(GATEWAYS, name) ? GATEWAYS[name] : null);
