# Pagamentos — gateway Asaas (Pix, boleto e link com baixa automática)

Migração `077_pagamentos_gateway`. Código: `src/pagamentos/` (adaptador genérico em `adaptador.js`, Asaas em
`asaas.js`, regras e rotas em `index.js`). Por que o Asaas: `sal/GATEWAY-PAGAMENTO.md` (comparação de preços).

## Como funciona

- Na **fatura** (🧾 Faturamento › abrir a fatura), quem tem **Faturamento: emitir** vê o bloco **💳 Cobrança pelo
  gateway** e escolhe **Pix**, **Boleto** (com Pix no boleto) ou **Link** (o cliente escolhe Pix, boleto ou cartão na
  página do Asaas). A cobrança é do **saldo** da fatura. Uma cobrança aberta por fatura.
- O Pix (QR Code e copia e cola), a linha digitável e o link aparecem na **página pública da fatura** (o link enviado
  por WhatsApp/e-mail) e na **Minha conta** do site.
- Quando o cliente paga, o Asaas chama o **webhook** e o sistema faz a **baixa automática**: recibo do saldo (com a
  numeração normal do CNPJ), fatura paga e cobrança do Financeiro paga. Isso é o registro de um fato bancário, não uma
  aprovação. Eventos repetidos não duplicam nada.
- **Não baixa sozinho** (fica no histórico da fatura e no log da Central como erro, para uma pessoa resolver): valor
  pago diferente da cobrança; pagamento de cobrança já cancelada ou de fatura que já estava paga/cancelada
  ("a conciliar"); estorno feito no Asaas (a baixa se estorna no Faturamento, ↩️ Estornar baixa).
- **Cancelar** uma cobrança em aberto: pessoa com Faturamento: emitir, com motivo. Estorno de dinheiro já recebido é
  feito no painel do Asaas. O Lion (IA) nunca gera, cancela nem estorna.
- **Conta do gateway no Caixa (121)**: se a empresa cadastrou no Caixa uma conta do tipo "Gateway de pagamento (Asaas)", a baixa automática (de fatura e de reserva) também lança a entrada nessa conta, uma vez só; estorno no gateway lança a inversa. Sem essa conta, nada muda. Ver `docs/CAIXA.md`.
- **↻ Atualizar** na cobrança consulta o Asaas (útil se o webhook falhar); se estiver paga, segue o mesmo caminho da baixa.
- Sem a chave, nada é gerado nem simulado: a Central mostra **Bloqueada — aguardando P-05** e a fatura explica o que falta.
- Cartão: a SAL nunca vê dados de cartão (o cliente digita na página do Asaas). A **caução no cartão
  (pré-autorização)** ainda não está ligada à tela.

## Reservas do site (pedido de reserva aprovado → Pix ou cartão)

Migração `083_reserva_pagamento_online`. Código: provedor `asaas` em `src/lion/payments.js` (regras do pedido) usando
`cobrancaReserva()` e o webhook de `src/pagamentos/index.js`. Regras completas: `docs/APROVACAO-E-PAGAMENTOS.md`.

- **Nada a configurar a mais**: a mesma chave e o mesmo webhook dos passos abaixo valem para as reservas. Sem a chave,
  nada muda para o cliente e o pedido mostra **"Pagamento online aguardando P-05"**.
- Fluxo: o cliente manda o pedido pelo site (vai para o WhatsApp, como hoje) → a equipe cria o pedido no 🦁 Comercial →
  uma pessoa com **Aprova reservas** aprova → uma pessoa com **Libera pagamentos** clica em **💳 Liberar pagamento** →
  o sistema cria no Asaas uma cobrança **link** (o cliente escolhe Pix ou cartão) do **valor aprovado**, com o
  **Pix copia e cola** quando o Asaas devolve → o cliente vê **Pagar** na **Minha conta** do site (entra com o código
  no WhatsApp e o mesmo CPF/CNPJ do pedido) → paga → o webhook confirma o pedido (**Confirmada**). Uma vez só; valor
  diferente ou pedido que já não está aguardando pagamento vão para conferência/conciliação, nunca confirmam sozinhos.
- O pedido precisa ter **CPF ou CNPJ** do cliente (o Asaas exige). O Lion (IA) nunca aprova nem libera pagamento.
- Teste no sandbox: aprove um pedido de teste com o seu CPF, libere o pagamento, abra a Minha conta e use
  **"Confirmar pagamento"** na cobrança dentro do painel do sandbox do Asaas: o pedido deve virar **Confirmada**.
- Pagamento confirmado vira **lançamento recebido no Financeiro** (uma vez só; estorno cancela o lançamento): ver docs/FINANCEIRO.md, seção "Pagamento online de reserva (119)".
- Caução no cartão (pré-autorização): ver a seção **Caução no cartão** logo abaixo.

## Caução no cartão (pré-autorização ligada à saída do carro)

Migração `085_caucao_cartao`. Código: `src/frota/caucao.js` (regras, telas e rotas) e `src/pagamentos/preautorizacao.js`
(chamadas ao Asaas). Tela: **Frota › carro › 🔒 Caução** (aparece com o carro fora e, depois da devolução, na última
locação, para decidir). O cartão do pedido de reserva mostra a situação (só leitura).

**Mesma chave, mesmo cofre, mesmo ambiente e mesmo webhook das faturas.** Sem a chave do Asaas, a opção "Cartão" aparece
**"aguardando P-05"**, nada é gerado nem simulado, e a **caução manual** (dinheiro, Pix ou depósito recebido no balcão)
continua — ela só registra o que aconteceu; o sistema não movimenta dinheiro.

**Fluxo**
1. Carro saiu (locação ou carro substituto) → **🔒 Registrar caução** → valor (padrão = regra **"Caução (pré-autorização
   no cartão)"** em Comercial › Contratos › Dados da empresa; não existe valor por categoria hoje) → **Cartão**.
2. A SAL cria no Asaas uma cobrança de cartão **só de pré-autorização** e mostra o **link** (página do Asaas). Copie e
   mande ao cliente: ele digita o cartão na página do Asaas (nenhum dado de cartão passa pela SAL).
   Situação: **Aguardando o cliente autorizar**.
3. O cliente autorizou → webhook `PAYMENT_AUTHORIZED` (ou o botão **🔄 Atualizar**, que consulta o Asaas) →
   **Autorizada**, com a **expiração prevista** (autorizada em + prazo em dias da empresa).
4. Na devolução, **uma pessoa do financeiro** decide:
   - **✅ Liberar caução** — remove a pré-autorização no Asaas (o limite volta conforme a administradora do cartão);
     se o link ainda não foi autorizado, vira **Link cancelado**;
   - **💳 Capturar** o total ou **uma parte**, com motivo (avaria, multa, combustível, km excedente, limpeza, atraso,
     chave/documento, outro) e descrição. **Parcial**: o Asaas captura o valor inteiro e a SAL estorna a diferença na
     mesma hora (a API do Asaas não documenta captura de valor parcial). Se o Asaas recusar o estorno da diferença, a
     caução fica **Capturada (total)** com o aviso **"estorne no painel do Asaas"** — nada é escondido.
   O que passar do valor da caução se cobra por fatura.
5. Passou a expiração sem decisão → **Expirada** (o Asaas desfaz a reserva sozinho). Faltando **48 h ou menos** com o carro
   ainda fora, aparece **alerta** no cartão do carro, nas pendências da Frota e em `GET /api/frota/caucao/alertas`.

**Quem pode**: gerar o link ou registrar caução manual — Frota: editar ou Financeiro: editar. **Capturar, liberar,
devolver e reter — só pessoa com Financeiro: editar** (permissão HUMAN_ONLY: o Lion nunca). Prazo da pré-autorização —
administrador ou Integrações: gerenciar. Ver — Frota: ver ou Financeiro: ver, sempre dentro das unidades do funcionário.
Tudo vai para a auditoria (`caucao.*`) e para o histórico da caução; chamadas ao Asaas no log da Central de integrações.

**Prazo da pré-autorização**: padrão do Asaas **3 dias**; até **7 dias** para qualquer conta; até **25 dias** só para conta
enquadrada como **locadora (MCC 7512)** — peça ao Asaas o enquadramento. O administrador escolhe os dias no cartão da
caução e clica **"Gravar este prazo no Asaas"** (vale para as pré-autorizações criadas depois).

**Endpoints do Asaas usados** (conferidos em docs.asaas.com em 19/12/2026):
- criar: `POST /v3/payments` com `billingType: CREDIT_CARD` e `authorizeOnly: true` (status `AUTHORIZED` depois que o
  cliente autoriza; evento `PAYMENT_AUTHORIZED`);
- capturar: `POST /v3/payments/{id}/captureAuthorizedPayment` (corpo vazio; precisa estar `AUTHORIZED` e no prazo);
- estornar a diferença: `POST /v3/payments/{id}/refund` com `value` e `description`;
- liberar: `DELETE /v3/payments/{id}`; consultar: `GET /v3/payments/{id}`;
- prazo: `POST /v3/creditCard/preAuthorization/config` com `daysToExpire`.
- Eventos tratados: `PAYMENT_AUTHORIZED`, `PAYMENT_CONFIRMED`/`PAYMENT_RECEIVED` (depois da nossa captura: nada muda;
  captura feita no painel do Asaas: registra "capturada fora da SAL" para conferir), `PAYMENT_CREDIT_CARD_CAPTURE_REFUSED`,
  `PAYMENT_DELETED`, `PAYMENT_REFUNDED`, `PAYMENT_PARTIALLY_REFUNDED`, `PAYMENT_REFUND_DENIED`,
  `PAYMENT_REPROVED_BY_RISK_ANALYSIS`. Idempotente pelo id do evento (`gateway_events`).

**A conferir no sandbox (P-05)** — a documentação do Asaas não diz com todas as letras:
- se a **página da fatura** (link) respeita o `authorizeOnly` (a documentação descreve a pré-autorização junto do
  processamento direto do cartão) e se o Asaas exige `remoteIp` nesse caso (a SAL não conhece o IP do cliente);
- se a **remoção** (`DELETE`) de uma cobrança `AUTHORIZED` desfaz a reserva no cartão (não há endpoint próprio de
  "cancelar pré-autorização"; sem ele, a reserva cai sozinha no fim do prazo);
- o Asaas não documenta evento de expiração: a data de expiração na tela é uma **previsão** (autorizada em + prazo).
Teste: com a chave do sandbox, gere uma caução para uma saída de teste, abra o link, use um cartão de teste do Asaas,
clique **Atualizar** (ou espere o webhook) e teste **Capturar parcial** e **Liberar** em cauções diferentes.

## Passo a passo do dono

### 1. Abrir a conta no Asaas (comece pelo sandbox)
1. Acesse **https://sandbox.asaas.com** e crie a conta de testes (é separada da conta real e não cobra ninguém).
2. Depois dos testes, crie a conta real em **https://www.asaas.com** com o **CNPJ** da empresa que vai receber, e envie
   os documentos que o Asaas pedir para aprovar a conta.
3. Na conta real, peça ao suporte do Asaas: (a) enquadrar a conta como **locação de veículos (MCC 7512)**; (b) ativar o
   **prazo estendido de pré-autorização** (até 25 dias), para a caução no cartão no futuro; (c) confirmar as tarifas
   do seu contrato (Pix, boleto, cartão à vista e parcelado).

### 2. Gerar a chave de API
1. No Asaas, menu do usuário (canto superior direito) › **Integrações** › **Chaves de API**.
2. Clique em **Gerar chave de API**, dê um nome (ex.: "Plataforma SAL") e **copie a chave** (começa com `$aact_`).
   Ela aparece uma vez só.
3. **Não mande a chave por WhatsApp nem pelo chat.** Ela vai direto para a tela do passo 3.

### 3. Colar a chave na plataforma
1. Entre na plataforma como administrador e clique em **🔌 Integrações** (barra lateral).
2. Clique na linha **Gateway de pagamento — Asaas**.
3. Em **Ambiente**, deixe **Sandbox** (testes) enquanto estiver usando a chave do sandbox. Só mude para **Produção**
   quando colar a chave da conta real (a chave de um ambiente não vale no outro).
4. No campo **Chave de API do Asaas**, cole a chave e clique em **💾 Guardar**. A chave fica cifrada e nunca mais
   aparece na tela (só "configurada em DD/MM por Fulano").
5. Clique em **Testar a chave**: deve aparecer "Chave conferida".

### 4. Configurar o webhook (baixa automática)
1. Ainda na Central de integrações, na linha do Asaas, clique em **🔑 Gerar token do webhook** e **copie o token**
   (aparece uma vez só). Copie também o **Endereço do webhook**, que é:
   `https://atendimento.aluguenasal.com.br/webhooks/pagamentos/asaas/<número da empresa>` (a tela mostra o endereço
   certo, já com o número).
2. No Asaas: menu do usuário › **Integrações** › **Webhooks** › **Adicionar webhook** (ou "Webhook para cobranças").
3. Preencha: **Nome**: Plataforma SAL; **URL**: o endereço copiado; **E-mail**: o seu (para avisos de falha);
   **Versão da API**: v3; **Token de autenticação**: cole o token; **Fila de sincronização**: ativada;
   **Tipo de envio**: sequencial; **Eventos**: marque os de **Cobranças** (no mínimo: cobrança recebida, cobrança
   confirmada, cobrança removida, cobrança estornada e cobrança vencida).
4. Salve. Na plataforma, a integração passa a **Ativa**.
5. Teste no sandbox: abra uma fatura, gere uma cobrança **Pix**, e no painel do sandbox do Asaas use
   **"Confirmar pagamento"/"Simular pagamento"** na cobrança. A fatura deve ficar **paga** sozinha, com recibo.

### 5. Passar para produção
1. Gere a chave na **conta real** (passo 2), cole no cofre (rotaciona a de testes) e mude o **Ambiente** para
   **Produção**.
2. Gere um **token novo** do webhook e cadastre o webhook também na **conta real** do Asaas (passo 4).
3. Cobranças geradas no sandbox continuam marcadas "(sandbox)" na fatura; cancele as que ainda estiverem abertas.

## Rotas

- `GET/PUT /api/pagamentos/config`, `POST /api/pagamentos/config/token-webhook`, `POST /api/pagamentos/config/testar`
  — só quem gerencia integrações. Nunca devolvem a chave.
- `GET/POST /api/pagamentos/faturas/:id/cobrancas`, `POST /api/pagamentos/cobrancas/:id/atualizar`,
  `POST /api/pagamentos/cobrancas/:id/cancelar` — ver: Faturamento: ver; gerar/atualizar/cancelar: Faturamento: emitir.
- `POST /api/lion/reservations/:id/checkout` — liberar o pagamento de um pedido aprovado (só funcionário com
  "Libera pagamentos"; com a chave do Asaas, gera Pix + link). `GET /portal/api/me/reservas` — Minha conta do site:
  pedidos de reserva do cliente logado (pelo CPF/CNPJ da conta) com Pix/link quando liberado.
- Caução (085), em `/api/frota/caucao`: `GET/PUT /config`, `POST /config/aplicar-asaas`, `GET /alertas`,
  `GET /saida/:useId`, `POST /saida/:useId/cartao`, `POST /saida/:useId/manual`, `POST /:id/atualizar`,
  `POST /:id/capturar` (`valor`, `motivo_tipo`, `motivo`), `POST /:id/liberar`, `GET /reserva/:id`, `GET /contrato/:id`.
- `POST /webhooks/pagamentos/asaas/:empresa` — público, autenticado pelo cabeçalho `asaas-access-token`
  (comparado com o token do cofre daquela empresa). Token errado/ausente → 401.

## Tabelas

- `gateway_charges`: uma linha por cobrança (fatura, tipo, valor, situação, Pix/boleto/link, pagamento, motivo).
- `payments` (do Comercial): cobrança do pedido de reserva; a 083 acrescenta `pix_payload`, `environment` e `note`.
- `fleet_deposits` (085): uma linha por caução (saída do carro, forma, valor, situação, link, autorização/expiração,
  capturado, motivo, quem decidiu); `fleet_deposit_events`: histórico de cada caução.
- `gateway_events`: cada evento recebido, com índice único (empresa, gateway, id do evento) — garante a idempotência.

## Gateway simulado para testes (frente 208)

Para ensaiar pagamento online sem internet existe uma variável **só de teste**, `ZAPDESK_TESTE_ASAAS_URL`
(`src/pagamentos/asaas.js`): aponta o cliente do Asaas para um servidor local que imita a API
(`test/apoio-asaas-falso.js`). Só aceita `http://127.0.0.1:<porta>` ou `http://localhost:<porta>`, **nunca vale com o
gateway em produção** e, ausente, não muda nada. Não configurar em servidor de cliente. Ver `docs/ENSAIO-GERAL-208.md`.
