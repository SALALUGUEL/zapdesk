# Reservas, aprovação humana e pagamentos

Código: `src/lion/reservations.js`, `src/lion/payments.js`. Testes: `test/reservations.test.js`.

## Fluxo obrigatório

```
SOLICITAÇÃO ─► ANÁLISE HUMANA ─► APROVAÇÃO ─► LIBERAÇÃO DO CHECKOUT ─► PAGAMENTO ─► CONFIRMAÇÃO DO GATEWAY ─► RESERVA CONFIRMADA
 (Lion/atendente)  (funcionário)    (congela)     (funcionário)           (gateway)     (webhook assinado)
```

## Situações do pedido

| Situação | Quem leva até ela |
|---|---|
| `solicitada` | Lion, atendente ou site ao criar; também quando a proposta muda depois de aprovada |
| `em_analise` | funcionário ("devolver para revisão") |
| `docs_pendentes` | funcionário ("pedir documentos") |
| `correcao` | funcionário ("pedir correção") |
| `aprovada` | **somente** funcionário com `reservas.aprovar` |
| `aguardando_pagamento` | funcionário com `pagamentos.liberar` (checkout liberado) |
| `confirmada` | **somente** o webhook do gateway, validado |
| `rejeitada` / `cancelada` | funcionário |

## Regras garantidas no código (e testadas)

1. **O Lion não decide.** `decide()` exige ator do tipo `user` com a permissão `reservas.aprovar`. A permissão está em `HUMAN_ONLY` e nunca é concedida ao Lion.
2. **Justificativa obrigatória** em toda decisão. Fica gravada com usuário, data e hora, versão e situação anterior e nova (`reservation_events` e `audit_log`).
3. **Congelamento:** ao aprovar, ficam gravados `approved_version`, `approved_hash` (SHA-256 da proposta) e `approved_total_cents`.
4. **Alteração depois da aprovação:** gera uma nova versão, derruba a aprovação, cancela links de pagamento abertos e volta para `solicitada`. O Lion não pode alterar uma proposta aprovada.
5. **Checkout bloqueado** se o pedido não estiver aprovado, se a versão ou o hash mudaram, ou se a validade da aprovação (padrão 48h) venceu.
6. **Valor cobrado = total aprovado**, nunca um valor vindo do navegador.
7. **Comprovante do cliente não confirma nada.** Não existe rota que confirme pagamento manualmente.

## Webhook de pagamento

`POST /api/payments/webhook/:provider` (sem login)

Validações, nesta ordem:
1. Provedor existe e está habilitado.
2. **Assinatura** HMAC-SHA256 do corpo bruto, comparada em tempo constante.
3. **Idempotência:** `(provider, event_id)` único em `payment_events`. Evento repetido não é reprocessado.
4. A cobrança (`provider_ref`) existe.
5. O **valor** é igual ao da cobrança.
6. A cobrança é da **versão aprovada** e o pedido está `aguardando_pagamento`.

Só então: pagamento `pago` → pedido `confirmada` (evento do ator `gateway`).

## Provedores

| Provedor | Situação |
|---|---|
| `desativado` | padrão. Checkout desligado |
| `demo` | **apenas testes**. Exige `PAYMENTS_DEMO=1` e `PAYMENT_WEBHOOK_SECRET_DEMO`. Não cobra ninguém |
| Mercado Pago, Asaas, Pagar.me | **não implementados**. Entram como adaptadores quando a empresa contratar e enviar as credenciais |

### Como criar um adaptador real
Crie um objeto com `name`, `label`, `enabled()`, `createCharge({payment})` → `{providerRef, checkoutUrl}`, `verify(rawBody, headers)` e `parse(body)` → `{eventId, providerRef, status, amountCents}`. Registre-o em `ADAPTERS` (`src/lion/payments.js`) e escreva testes com os eventos de exemplo da documentação oficial do gateway antes de habilitar em produção. Credenciais vão em variáveis de ambiente, nunca no código nem nos logs.

## Quem pode o quê

| Ação | Atendente | Atendente com "Aprova reservas" | Administrador | Lion (IA) |
|---|---|---|---|---|
| Cotar / criar pedido | ✅ | ✅ | ✅ | ✅ (API pronta) |
| Alterar proposta não aprovada | ✅ | ✅ | ✅ | ✅ |
| Alterar proposta aprovada | ✅ (exige nova aprovação) | ✅ | ✅ | ❌ |
| Aprovar / rejeitar / pedir docs | ❌ | ✅ | ✅ | ❌ |
| Liberar pagamento | ❌ | ✅ | ✅ | ❌ |
| Tabela de preços | ❌ | ❌ | ✅ | ❌ |
