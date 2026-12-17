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
- **↻ Atualizar** na cobrança consulta o Asaas (útil se o webhook falhar); se estiver paga, segue o mesmo caminho da baixa.
- Sem a chave, nada é gerado nem simulado: a Central mostra **Bloqueada — aguardando P-05** e a fatura explica o que falta.
- Cartão: a SAL nunca vê dados de cartão (o cliente digita na página do Asaas). A **caução no cartão
  (pré-autorização)** ainda não está ligada à tela.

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
- `POST /webhooks/pagamentos/asaas/:empresa` — público, autenticado pelo cabeçalho `asaas-access-token`
  (comparado com o token do cofre daquela empresa). Token errado/ausente → 401.

## Tabelas

- `gateway_charges`: uma linha por cobrança (fatura, tipo, valor, situação, Pix/boleto/link, pagamento, motivo).
- `gateway_events`: cada evento recebido, com índice único (empresa, gateway, id do evento) — garante a idempotência.
