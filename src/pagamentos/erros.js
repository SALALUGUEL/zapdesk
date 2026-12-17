/** Erro do gateway de pagamento (077): mensagem curta para a tela, sem segredo. */
export class GatewayError extends Error {
  constructor(msg, status = 502, code = 'GATEWAY_ERRO') { super(msg); this.status = status; this.code = code; }
}
