# Gateway de pagamento da SAL — comparação e escolha (P-05)

Decisão do dono (17/12/2026): "usar o que for melhor e mais barato para uso". Este documento compara as opções com
**preços oficiais publicados** (consultados em **17/12/2026**) e recomenda um gateway. Onde não achei preço oficial,
está escrito **"não encontrado"** — nada foi estimado por fora. Tarifas podem mudar e podem ser negociadas: confira na
conta antes de assinar.

## 1. Tabela comparativa (pessoa jurídica)

| Gateway | Pix recebido (QR dinâmico) | Boleto (com Pix no boleto) | Cartão de crédito à vista | Prazo do cartão | Pré-autorização (caução) | Mensalidade | API + sandbox + webhook |
|---|---|---|---|---|---|---|---|
| **Asaas** | R$ 1,59 por Pix recebido (a página mostra também R$ 0,79, que é o valor promocional) [1] | R$ 1,59 por boleto pago (promocional R$ 0,79); emissão, alteração e cancelamento grátis [1] | 2,99% + R$ 0,49 (padrão); 1,99% + R$ 0,49 nos 3 primeiros meses [2][3] | D+32 dias corridos; antecipação a partir de 1,25% a.m. [2] | **Sim**, `authorizeOnly`; padrão 3 dias, **até 25 dias para locadora (MCC 7512)** [4][5] | Zero [1] | Sim: sandbox separado, webhook com token no cabeçalho `asaas-access-token`, evento com `id` único [6][7] |
| **Efí (Gerencianet)** | **1,19% do valor** [8] | R$ 3,45 por boleto/Bolix pago; emissão e não pagos grátis [8] | 3,49% [8] | até 31 dias [8] | não encontrado | Zero [8] | Sim (Pix Cob/CobV via API) [8] |
| **Mercado Pago** | não encontrado (página oficial de custos bloqueou a consulta, HTTP 403) | não encontrado | não encontrado | não encontrado | Sim, `capture=false`; 5 dias (API Orders no Brasil) [9] | não encontrado | Sim [9] |
| **Pagar.me** | não encontrado — "taxas sob consulta" [10] | não encontrado | não encontrado | não encontrado | não encontrado | não encontrado | Sim |
| **Banco Inter Empresas (API de cobrança)** | não encontrado (tarifa de Pix cobrança via API) | **Liquidação grátis e ilimitada para PME desde 19/05/2026** (aderir ao termo de gestão de cobranças) [11] | não oferece gateway de cartão | — | não oferece | não encontrado | Sim, mas exige certificado mTLS + OAuth [12] |
| **Cora** | Pix via API: 1% do valor, **máximo R$ 0,50** por cobrança paga [13] | Boleto via API: R$ 1,70 (campanha R$ 1,00 de 11/11/2026 a 11/11/2027) [14] | não oferece | — | não oferece | API exige plano **Cora Pro** (preço não encontrado) [14] | Sim |
| **Stripe Brasil** | 1,19% por Pix pago [15] | R$ 3,45 por boleto pago [15] | 3,99% + R$ 0,39 [15] | não encontrado | Sim (padrão Stripe), prazo não informado na página BR | Zero | Sim |

Recursos que também pesam (Asaas): link de pagamento/fatura com Pix, boleto e cartão na mesma página, assinatura
(cobrança recorrente para a locação mensal), parcelamento em até 21x [2], split (divisão) de pagamentos [7].
Taxas de cartão **parcelado** do Asaas: não encontradas na página oficial (só o à vista).

## 2. Simulação de custo mensal

**Premissa** (do pedido, não da SAL real): 150 cobranças/mês, ticket médio R$ 1.500 (R$ 225.000/mês):
60% Pix (90), 25% boleto (38), 15% cartão à vista (22). Tarifa padrão, sem promoção, sem antecipação.

| Gateway | Pix (90) | Boleto (38) | Cartão (22) | **Total/mês** | % do faturado |
|---|---|---|---|---|---|
| **Asaas** | 90 × 1,59 = R$ 143,10 | 38 × 1,59 = R$ 60,42 | 22 × (44,85 + 0,49) = R$ 997,48 | **R$ 1.201,00** | 0,53% |
| Efí | 90 × 17,85 = R$ 1.606,50 | 38 × 3,45 = R$ 131,10 | 22 × 52,35 = R$ 1.151,70 | R$ 2.889,30 | 1,28% |
| Stripe | 90 × 17,85 = R$ 1.606,50 | 38 × 3,45 = R$ 131,10 | 22 × 60,24 = R$ 1.325,28 | R$ 3.062,88 | 1,36% |
| Cora (só Pix + boleto) | 90 × 0,50 = R$ 45,00 | 38 × 1,70 = R$ 64,60 | não tem | R$ 109,60 + Cora Pro (não encontrado) + outro gateway para cartão | — |
| Inter (só boleto) | não encontrado | R$ 0,00 | não tem | incompleto | — |
| Mercado Pago / Pagar.me | não encontrado | não encontrado | não encontrado | — | — |

Leitura: com tíquete alto (R$ 1.500), **tarifa fixa por Pix vale muito mais a pena que tarifa percentual** (1,19% =
R$ 17,85 por Pix). O cartão é o que mais pesa em qualquer gateway. Nos 3 primeiros meses do Asaas (promocional),
o mesmo volume ficaria em torno de R$ 101,12 (Pix + boleto a R$ 0,79) + R$ 667,48 (cartão a 1,99% + 0,49) = R$ 768,60.

## 3. Recomendação

**Principal: Asaas.**
1. Mais barato no conjunto (cerca de R$ 1.201/mês na simulação, menos da metade de Efí e Stripe), sem mensalidade.
2. Um só fornecedor para Pix, boleto com Pix, cartão, link de pagamento e assinatura (locação mensal).
3. **Caução no cartão (pré-autorização) até 25 dias para locadora (MCC 7512)** — os outros que informam prazo dão
   5 dias (Mercado Pago) ou não informam. Isso resolve a caução sem um segundo gateway.
4. API documentada com sandbox, webhook autenticado por token e evento com identificador único (idempotência).

**Complementar (opcional, não agora):** se o volume de **boleto** crescer muito, a conta PJ do **Inter** liquida boleto
de graça desde 05/2026 — mas exige certificado mTLS e não tem cartão. Com o volume simulado a economia seria só
uns R$ 60/mês; não compensa a segunda integração agora. Não há necessidade de gateway complementar para caução.

**Atenção na contratação:** pedir ao Asaas o enquadramento da conta como **locação de veículos (MCC 7512)** e a
ativação do **prazo estendido de pré-autorização**; confirmar na conta as tarifas efetivas (podem diferir da tabela) e
as taxas do cartão parcelado (não publicadas).

## 4. O que já foi construído

Integração com o Asaas em `src/pagamentos/` (migração `077_pagamentos_gateway`): cobrança Pix/boleto/link a partir da
fatura, webhook com baixa automática, sandbox ou produção. Passo a passo para o dono: `docs/PAGAMENTOS.md`.
A pré-autorização (caução) ainda **não** foi ligada à tela — fica para a etapa de checkout/contrato.

## Fontes (consultadas em 17/12/2026)

1. Asaas — Preços e taxas: https://www.asaas.com/precos-e-taxas
2. Asaas — Cobrança por cartão: https://www.asaas.com/cobranca-cartao
3. Busca de 2026 confirmando a tabela padrão do Asaas (2,99% + R$ 0,49 cartão; promoção de 3 meses): https://blog.asaas.com/taxas-asaas/
4. Asaas — Pré-autorização (prazo padrão 3 dias, captura): https://docs.asaas.com/reference/capturar-cobranca-com-pre-autorizacao
5. Asaas — Prazo estendido de pré-autorização (até 25 dias; MCC 7512): https://docs.asaas.com/changelog/configuração-de-prazo-estendido-para-pré-autorização
6. Asaas — Sandbox (URLs): https://docs.asaas.com/docs/sandbox
7. Asaas — Webhooks (token, id do evento, eventos de cobrança): https://docs.asaas.com/docs/receba-eventos-do-asaas-no-seu-endpoint-de-webhook e https://docs.asaas.com/docs/webhook-para-cobrancas
8. Efí — Tarifas: https://sejaefi.com.br/tarifas
9. Mercado Pago — Reservar, capturar e cancelar: https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/payment-management/reserve-capture-cancel
10. Pagar.me — taxas sob consulta (artigo nfe.io): https://nfe.io/blog/pagamentos/pagar-me-taxas
11. Inter — Isenção de boletos para PME (19/05/2026): https://blog.inter.co/inter-zera-tarifas-de-boletos-para-pme/
12. Inter — catálogo de APIs (mTLS + OAuth): https://apis.io/providers/banco-inter/
13. Cora — tabela de tarifas de API (via busca): https://www.cora.com.br/tarifas-cora/
14. Cora — campanha boleto via API: https://www.cora.com.br/termos-e-condicoes-da-campanha-boleto-via-api-com-tarifa-reduzida/
15. Stripe — Preços no Brasil: https://stripe.com/br/payments/pricing
