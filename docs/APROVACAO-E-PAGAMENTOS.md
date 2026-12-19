# Reservas, aprovação humana e pagamentos

Código: `src/lion/reservations.js`, `src/lion/payments.js`. Testes: `test/reservations.test.js`, `test/lion-correcoes.test.js`,
`test/reserva-pagamento.test.js` (pagamento online pelo Asaas, migração `083_reserva_pagamento_online`).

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
| `aprovada` | **somente** funcionário com `reservas.aprovar`. Ocupa uma vaga da categoria no período |
| `aguardando_pagamento` | funcionário com `pagamentos.liberar` (checkout liberado). Continua ocupando a vaga |
| `confirmada` | **somente** o webhook do gateway, validado. Ocupa a vaga |
| `rejeitada` | funcionário com `reservas.aprovar` |
| `cancelada` | quem criou o pedido ou quem tem `reservas.aprovar`. Também pelo webhook, quando um pagamento confirmado é estornado |
| `expirada` | **automático**: a validade da aprovação venceu (regra 8) |

## Regras garantidas no código (e testadas)

1. **O Lion não decide.** `decide()` exige ator do tipo `user` com a permissão `reservas.aprovar`. A permissão está em `HUMAN_ONLY` e nunca é concedida ao Lion. O Lion também não cancela pedidos.
2. **Justificativa obrigatória** (mínimo 3 caracteres) em toda decisão e em todo cancelamento. Fica gravada com usuário, data e hora, versão e situação anterior e nova (`reservation_events` e `audit_log`).
3. **Congelamento:** ao aprovar, ficam gravados `approved_version`, `approved_hash` (SHA-256 da proposta), `approved_total_cents` e `approval_expires_at`.
4. **Alteração depois da aprovação:** gera uma nova versão, derruba a aprovação, cancela links de pagamento abertos e volta para `solicitada`. O Lion não pode alterar uma proposta aprovada.
5. **Disponibilidade por categoria, sem placa.** O pedido não tem placa nem carro específico: qualquer carro ativo da categoria serve. A capacidade da categoria é a soma de `units` dos modelos ativos. Ao aprovar, o sistema soma as vagas ocupadas no período: pedidos `aprovada` e `aguardando_pagamento` dentro da validade, e `confirmada`. Se não houver vaga livre, a aprovação dá `SEM_DISPONIBILIDADE`. Período que termina no mesmo instante em que outro começa não conflita. Pedido só aguardando análise não ocupa vaga. O checkout confere a vaga de novo.
6. **Checkout só abre** para a versão aprovada, dentro da validade e com vaga livre. Há no máximo **um link de cobrança aberto por pedido** (índice único no banco). Clique duplicado enquanto o link ainda está sendo criado recebe `CHECKOUT_EM_ANDAMENTO`. Depois de criado, a chamada devolve o mesmo link.
7. **Valor cobrado = total aprovado**, nunca um valor vindo do navegador.
8. **Validade.** A aprovação vale pela validade da proposta (`validity_hours` da cotação, padrão 48 h). Vencida, o pedido vira `expirada` e as cobranças abertas são canceladas. Isso roda a cada 5 minutos e também antes de decisões, cancelamentos, checkouts, webhooks e listagens. Depois disso, o checkout dá `APROVACAO_EXPIRADA`. Pedido `confirmada` não expira.
9. **Dinheiro sem pedido ativo vai para conciliação.** Pagamento que chega para pedido que não está aguardando pagamento não confirma nada (ver "Conciliação").
10. **Comprovante do cliente não confirma nada.** Não existe rota que confirme pagamento manualmente.
11. **Local de entrega/retirada fica fora da proposta** (Missão 074). Ver a seção abaixo.

## Local de entrega e retirada (Missão 074)

No detalhe do pedido (🦁 Comercial › Pedidos), o cartão **📍 Local de entrega e retirada** guarda:

| Campo | Valores |
|---|---|
| Retirada do carro | **na loja/unidade** ou **entrega no endereço do cliente** |
| Devolução do carro | **na loja/unidade** ou **retirada no endereço do cliente** |
| Unidade | uma das unidades ativas cadastradas em 🏢 Empresas › Unidades (M07); vale para a loja e, no endereço, como unidade responsável |
| Endereço, ponto de referência, link do mapa | só quando o modo é "no endereço" (precisa do endereço **ou** do link do mapa; o link precisa começar com `http://` ou `https://`) |
| Horário combinado | HH:MM, de cada ponta |
| Taxa de entrega informada | valor que a equipe combinou com o cliente. **Nada é calculado**, e a taxa **não entra** no total da proposta nem na cobrança |
| Observação do local | texto livre |

Regras:

- Os campos ficam em colunas próprias (migração `074_reserva_local_entrega`, só acrescenta colunas; pedidos antigos ficam sem local). **Não entram** no `input_json` nem no hash: salvar o local não cria versão, não derruba a aprovação e não muda o link de pagamento. Vale também para pedido aprovado, aguardando pagamento ou confirmado.
- Cada alteração vai para o histórico do pedido (`local_alterado`, com nome de quem alterou e o resumo; em pedido aprovado, a nota "Fora da proposta aprovada") e para o `audit_log`.
- Pedido rejeitado, cancelado ou expirado não aceita mais alteração (`PEDIDO_FECHADO`).
- Só funcionário com `reservas.criar` altera (`PUT /api/lion/reservations/:id/local`); o atendente também pode mandar os campos ao criar o pedido. **O Lion não registra local:** ele não tem ferramenta de edição de pedido (o fluxo da conversa só cria o pedido), e campos de local enviados por ele são ignorados.
- O formulário de reserva do site não envia local (manda a mensagem para o WhatsApp); a equipe preenche no pedido.
- A logística usa estes dados para **sugerir** a entrega e a retirada (ver `docs/COMBUSTIVEL-LOGISTICA.md`). O cartão mostra as entregas/retiradas ligadas ao pedido. Tarefa já agendada **não muda sozinha** quando o local do pedido muda: edite a tarefa na agenda.

Erros: `MODO_INVALIDO`, `UNIDADE_INVALIDA` (inexistente, inativa ou de outra empresa), `ENDERECO_OBRIGATORIO`, `MAPA_INVALIDO`, `HORARIO_INVALIDO`, `TAXA_INVALIDA` (todos 400).

## Pagamento online pelo Asaas (083)

O provedor `asaas` usa o gateway já integrado em `src/pagamentos` (mesma chave no cofre da Central de integrações,
mesmo ambiente sandbox/produção, mesmo webhook). Passo a passo do dono: `docs/PAGAMENTOS.md` (seção Reservas).

- **Padrão**: se a empresa não escolheu outro provedor, vale o Asaas, que **só liga com a chave** guardada. Sem a chave,
  nada muda para o cliente (o pagamento segue combinado com a equipe, como hoje) e o detalhe do pedido mostra
  **"Pagamento online aguardando P-05"** no lugar do botão. Escolher `desativado` em Ajustes desliga de vez.
- **💳 Liberar pagamento** (só funcionário com `pagamentos.liberar`, pedido **aprovado**, dentro da validade e com vaga):
  cria no Asaas uma cobrança **tipo link** (o cliente escolhe **Pix ou cartão** na página do Asaas) com o
  **valor aprovado** e vencimento no último dia da validade da aprovação; quando o Asaas devolve, guarda também o
  **Pix copia e cola** (`payments.pix_payload`). Precisa do **CPF/CNPJ** no pedido (`CPF_OBRIGATORIO`). Caução no
  cartão não entra aqui.
- O cliente vê o botão **Pagar (Pix ou cartão)** e **Copiar Pix** na **Minha conta** do site (aba Meus pedidos ›
  Minhas reservas, e no Financeiro), entrando com o código no WhatsApp e o **mesmo CPF/CNPJ do pedido**
  (`GET /portal/api/me/reservas`). A equipe também vê o link e o Pix no pedido para mandar pelo WhatsApp.
- **Confirmação**: o Asaas chama `POST /webhooks/pagamentos/asaas/:empresa` (token do cofre daquela empresa). O evento é
  gravado em `gateway_events` com índice único (empresa + id do evento): repetido não reprocessa. A cobrança é
  procurada **só dentro da empresa da URL** e o evento entra no mesmo núcleo do provedor demo (tabela abaixo); o
  resultado volta com prefixo `reserva_` (`reserva_confirmado`, `reserva_valor_divergente`, `reserva_pago_a_conciliar`,
  `reserva_reembolsado`, `reserva_cancelado`). Cobrança removida no painel do Asaas vira `cancelado` (o pedido continua
  aprovado e a equipe pode liberar outro link). "Vencida" não muda nada.
- Cada evento fica em `audit_log` (`pagamento.webhook_<resultado>`, ator `gateway`) e no histórico do pedido.

### Por que o site não cria o pedido sozinho
O formulário de `reservar.html` pede **categoria** (texto livre), não o modelo do catálogo, então a cotação não pode ser
calculada no servidor sem a equipe; e uma rota pública que cria pedidos abriria espaço para pedidos falsos em massa.
Escolha (a mais segura): o formulário **continua indo para o WhatsApp**, a equipe cria e aprova o pedido como hoje, e o
**pagamento aparece só na Minha conta** (área logada) para pedidos já aprovados com pagamento liberado.

## Webhook de pagamento (provedor demo)

`POST /api/payments/webhook/:provider` (sem login). A assinatura vai no cabeçalho `X-Signature`. O Asaas **não** usa
esta rota (ver acima).

Validações, nesta ordem:
1. Provedor existe e está habilitado (senão `404`).
2. **Assinatura** HMAC-SHA256 do corpo bruto, comparada em tempo constante (senão `401`).
3. Evento com identificador e referência da cobrança (senão `400`).
4. **Idempotência:** `(provider, event_id)` é único em `payment_events`. Evento repetido devolve o resultado anterior e não é reprocessado.
5. A cobrança (`provider_ref`) existe (senão `pagamento_desconhecido`).

Depois, o resultado depende do evento e da situação atual da cobrança e do pedido. A resposta é `200` com `{ok, result}`.

| Evento | Situação da cobrança | Situação do pedido | Resultado | O que acontece |
|---|---|---|---|---|
| pago | pendente, valor igual, versão aprovada | aguardando pagamento | `confirmado` | cobrança `pago`; pedido `confirmada` |
| pago | pendente, valor diferente | qualquer | `valor_divergente` | nada muda; cobrança continua aberta; aviso ao financeiro |
| pago | pendente, falhou ou cancelado | não aguardando pagamento, ou versão mudou | `pago_a_conciliar` | cobrança `pago_a_conciliar`; **pedido não é confirmado**; aviso ao financeiro |
| pago | já pago, reembolsado, em conciliação ou conciliado | qualquer | `pagamento_<situação>` | nada muda |
| falhou | pendente | qualquer | `falhou` | cobrança `falhou` |
| cancelado (só Asaas: removida no painel) | pendente | qualquer | `cancelado` | cobrança `cancelado`; pedido não muda |
| reembolsado | pago | confirmada | `reembolsado` | cobrança `reembolsado`; pedido vira `cancelada` e a vaga volta; publica `reserva.cancelada` (origem `estorno_gateway`) nos webhooks de saída — uma vez só (114, docs/WEBHOOKS.md) |
| reembolsado | pago | outra | `reembolsado` | só a cobrança muda |
| reembolsado | pago_a_conciliar ou conciliado | qualquer | `reembolsado` | fecha a pendência ou a conciliação; pedido não muda |
| outro | qualquer | qualquer | `ignorado` | nada muda |

## Conciliação (dinheiro sem pedido ativo)

Quando o dinheiro chega para um pedido que não está aguardando pagamento (cancelado, expirado ou com proposta alterada), a cobrança vira `pago_a_conciliar` e:
- quem tem `pagamentos.liberar` recebe um aviso com o código do pedido;
- o painel mostra o número em **Agora → Pagamentos a conciliar**;
- a lista de pedidos do Comercial mostra uma faixa no topo com essas cobranças.

A reserva **não é confirmada** por isso. Para fechar a pendência, quem tem `pagamentos.liberar` clica em **Marcar como conciliado** (na faixa do Comercial ou no detalhe do pedido) e escreve uma nota de no mínimo 10 caracteres com o que foi feito com o dinheiro. A nota vai para o histórico do pedido e para a auditoria. Conciliar:
- muda a cobrança para `conciliado`;
- **não confirma nem reativa o pedido**: ele continua como estava (cancelado ou expirado);
- não é confirmação de pagamento: a reserva só vira `confirmada` pelo webhook do gateway.
- entra na receita do painel como dinheiro recebido, mas não conta como pedido pago.

Caminhos:
- **devolver pelo gateway**: o estorno chega pelo webhook, a cobrança vira `reembolsado` e a pendência é fechada sozinha;
- **devolver por fora** (PIX, por exemplo) ou **manter o dinheiro**: registre na nota e marque como conciliado. Pedido cancelado ou expirado não volta sozinho: para atender o cliente, é preciso criar um novo pedido e aprovar.

## Códigos de erro

Toda resposta de erro tem `{ "error": "mensagem", "code": "CODIGO" }`.

| Código | HTTP | Quando |
|---|---|---|
| `SEM_DISPONIBILIDADE` | 409 | aprovar ou liberar pagamento sem carro livre da categoria no período (ou categoria sem carro ativo) |
| `APROVACAO_EXPIRADA` | 409 | checkout depois da validade da aprovação |
| `CHECKOUT_BLOQUEADO` | 409 | pedido não aprovado, ou proposta mudou depois da aprovação |
| `CHECKOUT_EM_ANDAMENTO` | 409 | o link desta cobrança ainda está sendo criado |
| `SEM_GATEWAY` | 409 | nenhum gateway configurado (checkout desativado) |
| `PAGAMENTO_NAO_CONCILIAVEL` | 409 | conciliar cobrança que não está em `pago_a_conciliar` (já conciliada ou reembolsada, por exemplo) |
| `GATEWAY_FALHOU` | 502 | o gateway não respondeu. A tentativa fica `falhou` e pode ser repetida |
| `GATEWAY_RECUSOU` | 422 | o Asaas recusou a cobrança (a mensagem dele aparece). A tentativa fica `falhou` |
| `CPF_OBRIGATORIO` | 400 | liberar pagamento pelo Asaas em pedido sem CPF/CNPJ válido |
| `PERIODO_OBRIGATORIO` | 400 | pedido ou alteração sem retirada e devolução |
| `PEDIDO_FECHADO` | 400 | pedido já encerrado (confirmada, rejeitada, cancelada ou expirada) |
| `STATUS_INVALIDO` | 400 | decisão que não vale para a situação atual |
| `DECISAO_INVALIDA`, `CLIENTE_OBRIGATORIO` | 400 | decisão desconhecida; nome do cliente em branco |
| `JUSTIFICATIVA_OBRIGATORIA` | 400 | decisão ou cancelamento sem motivo (mínimo 3 caracteres); conciliação sem nota (mínimo 10) |
| `SOMENTE_HUMANO` | 403 | ação que só um funcionário pode fazer (o Lion não pode) |
| `SEM_PERMISSAO` | 403 | o usuário não tem a permissão necessária |
| `NAO_ENCONTRADO` | 404 | pedido inexistente ou de outra empresa |
| `ERRO_INTERNO` | 500 | falha não prevista. A mensagem não mostra detalhes; o erro vai para o log |

## Provedores

| Provedor | Situação |
|---|---|
| `asaas` | **padrão** (083). Liga sozinho quando a chave do Asaas está no cofre; sem ela, "aguardando P-05" e checkout desligado |
| `desativado` | checkout desligado (escolha explícita em Ajustes) |
| `demo` | **apenas testes**. Exige `PAYMENTS_DEMO=1` e `PAYMENT_WEBHOOK_SECRET_DEMO`. Não cobra ninguém |
| Mercado Pago, Pagar.me | **não implementados** |

### Como criar um adaptador real
Crie um objeto com `name`, `label`, `enabled(companyId)`, `createCharge({payment, companyId, request, paymentId})` → `{providerRef, checkoutUrl, pixPayload?, environment?}`, `verify(rawBody, headers)` e `parse(body)` → `{eventId, providerRef, status, amountCents}`. Registre-o em `ADAPTERS` (`src/lion/payments.js`) e escreva testes com os eventos de exemplo da documentação oficial do gateway antes de habilitar em produção. Credenciais vão em variáveis de ambiente, nunca no código nem nos logs.

## Quem pode o quê

| Ação | Atendente | Atendente com "Aprova reservas" | Administrador | Lion (IA) |
|---|---|---|---|---|
| Cotar / criar pedido | ✅ | ✅ | ✅ | ✅ (API pronta) |
| Alterar proposta não aprovada | ✅ | ✅ | ✅ | ✅ |
| Alterar proposta aprovada | ✅ (exige nova aprovação) | ✅ | ✅ | ❌ |
| Cancelar pedido | ✅ só os que criou | ✅ | ✅ | ❌ |
| Aprovar / rejeitar / pedir docs | ❌ | ✅ | ✅ | ❌ |
| Liberar pagamento | ❌ | ✅ | ✅ | ❌ |
| Conciliar pagamento sem pedido ativo (com nota) | ❌ | ✅ | ✅ | ❌ |
| Tabela de preços | ❌ | ❌ | ✅ | ❌ |

## Bloqueios de calendário (migração 086)
- A vaga da categoria agora desconta os **bloqueios ativos** do período (Comercial › 🗓️ Locações › ⛔ Bloqueios): capacidade − bloqueados − ocupados.
- Isso vale para a aprovação humana, para a conferência do Lion e para a prorrogação.
- A mensagem de "sem disponibilidade" informa quantos carros estão bloqueados. Ver `docs/LOCACOES.md`.
