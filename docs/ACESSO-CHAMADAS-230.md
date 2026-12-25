# Frente 230 — Quem chama as 75 funções que a frente 229 fechou, e com que autor

A frente 229 (`docs/ACESSO-FUNCOES-229.md`) fez 75 funções conferirem **por dentro** que quem pede é uma pessoa da
equipe (ou uma rotina registrada). O risco de uma mudança assim é uma operação legítima — portal, robô, Lion criando
pedido, rotina do Financeiro, gateway de pagamento, importação — passar a receber "Só uma pessoa da equipe…". Este
documento é o mapa: para cada uma das 75 funções, **todos os pontos do código que a chamam**, de que operação vêm, que
autor entregam e o resultado hoje.

## 1. Resposta

**Não foi encontrada nenhuma operação legítima recusada pela conferência da frente 229.** O que sustenta a frase:

1. **Leitura do código (este mapa).** **156 pontos** do código chamam as 75 funções. Seguindo cada ponto até a origem,
   são 186 caminhos: 179 começam numa rota que exige a sessão de uma pessoa e entregam a pessoa da sessão
   (`{ type: 'user', user: req.user }`); 5 são rotina do sistema e 1 é o Lion, todos nos dois únicos lugares em que a
   regra da 229 registra a exceção (seção 3); 1 é repasse do mesmo autor (`customerForWebChat`).
2. **Registro em execução.** Com um registro temporário nos quatro ajudantes de `src/core/autor-229.js` (retirado antes
   do commit), foram rodados os ensaios de `scripts/` e a suíte inteira:
   - ensaios (mês + virada, migração, corridas, carga e desastre): 209 passagens pelas conferências — 208 de pessoa e 1
     da rotina do sistema (cobrança recorrente) — **nenhuma recusa**;
   - suíte inteira: 3.247 passagens, 1.310 recusas — **todas** de testes que chamam a função direto, de propósito, como
     máquina ou como pessoa sem permissão (`test/210-d`: 642, `test/229-a`: 644, `test/230-c`: 20, `test/230-b`: 3,
     `test/182-decisoes-delegadas`: 1). Nenhuma recusa passou por um ponto de `src/` deste mapa;
   - dos 156 pontos, 145 usam os ajudantes (os outros 11 têm conferência própria: `createCustomer`, `marcarSituacao` e
     `closingPayment`). Desses 145, **137 foram executados** com resultado "passa"; os 8 que nenhum teste nem ensaio
     executa estão na seção 5.
3. **Operações de ponta a ponta** (`test/230-b-operacoes.test.js`, seção 4), pelo servidor HTTP em 127.0.0.1 e pelas
   rotinas de verdade, com dados fictícios e sem internet.

## 2. Como ler as tabelas

- **Quem chama**: arquivo e linha do ponto que chama a função.
- **De onde vem**: a operação que chega a esse ponto (a rota e o que ela exige, ou a rotina). "exige sessão de pessoa
  (a permissão é conferida dentro da função chamada)" quer dizer que a rota só pede login e a função que ela chama
  confere a permissão antes de chegar aqui.
- **Autor**: o que é entregue como autor. "pessoa da sessão" = `{ type: 'user', user: req.user }`.
- **Resultado hoje**: o que a conferência da 229 faz com esse autor.

O teste `test/230-c-mapa.test.js` refaz a busca dos pontos no código e falha se aparecer ponto que não está aqui, ou
ponto que monte o autor ali mesmo em vez de repassar o que recebeu.

## 3. Onde o autor não é pessoa

| Operação | Caminho | Autor | Regra |
|---|---|---|---|
| Cobrança mensal automática (modelo recorrente com "gerar sozinho") | `startRecurring` (de hora em hora) → `runRecurring` (`src/fin-rotinas.js`:258) → `generateOne` → `createEntry` | rotina do sistema | `createEntry` aceita pessoa, rotina do sistema e gateway |
| Robô: agendamento de manutenção abre a ficha de quem escreveu | `src/bot.js`:111 → `customerForChat` → `createCustomer` | rotina do sistema | `createCustomer` aceita pessoa, Lion (pedido de reserva) e rotina do sistema |
| LGPD: ligar solicitações antigas de manutenção a uma ficha | `ligarSolicitacoesManutencao` (`src/crm/lgpd.js`:359) → `customerForChat` → `createCustomer` | rotina do sistema | idem |
| Lion cria o pedido e liga ao CRM | `src/lion/agent.js`:427 → `linkReservation` → `customerForChat` → `createCustomer` | Lion | idem |

O que **não** chega às 75 funções (confere-se pela ausência nas tabelas):

- **Gateway de pagamento** (webhook): `registrarPagamentoGateway` (`src/faturamento.js`), a reserva paga on-line
  (`src/fin-reserva-online.js`), a conta do gateway no Caixa (`src/fin-gateway-conta.js`) e a caução no cartão
  (`src/frota/caucao.js`) gravam direto no banco e só entregam o autor `gateway` à auditoria. O gancho `onPaid` do
  faturamento completo só chama `updateEntry` quando o autor é pessoa (`src/faturamento-completo.js`:694). A regra de
  `createEntry`/`updateEntry` aceita `gateway`, mas nenhum ponto do código o entrega.
- **Portal do cliente, do fornecedor e do motorista**: as rotas públicas usam funções próprias (`createRequest`,
  `customerReply`, `createDriverInspection`, pedido de acesso em `src/portal/acesso.js`), que não estão entre as 75.
- **Acordo quitado sozinho**: acontece quando o acordo é lido com todas as parcelas pagas (`refreshStatus`,
  `src/cobranca.js`:342) — grava direto no banco e audita com autor `system`; não chama nenhuma das 75.
- **Lion**: das 75, só alcança `createCustomer`. Continua recusado em todo o resto (teste `210-d`; e `230-b` confere
  que não aprova pedido, não cria nem baixa lançamento e não altera cliente).

## 4. Operações exercitadas de ponta a ponta

| Operação | Como | Onde |
|---|---|---|
| Cliente abre solicitação pelo site, responde pela chave e responde logado (código por WhatsApp simulado) | HTTP | `test/230-b` |
| Equipe responde e muda a situação (`staffMessage` → `updateRequest`), assume, liga ao cadastro (`linkCustomer` → `createCustomer`), gera chave nova, abre solicitação em nome do cliente | HTTP | `test/230-b` |
| Alterar cliente marcando autorização de marketing (`updateCustomer` → `addNote`) | função, como pessoa | `test/230-b` |
| Fornecedor envia e reenvia o cadastro (atualiza); equipe anota; administrador aprova | HTTP | `test/230-b` |
| Importação da listagem de clientes pela rota (administrador); pedido de acesso ao portal confirmado pelo código e liberado pelo administrador | HTTP | `test/230-b` |
| Cobrança mensal automática: a rotina cria o lançamento e não duplica | rotina `runRecurring` | `test/230-b`; ensaio do mês |
| Baixa de lançamento com autor gateway | função | `test/230-b` |
| Ficha aberta pelo robô e pela rotina da LGPD (rotina do sistema) | funções `customerForChat` e `ligarSolicitacoesManutencao` | `test/230-b` |
| Lion cota, cria o pedido e liga ao CRM; e continua sem aprovar pedido nem mexer em lançamento ou cliente | agente do Lion com a leitura da mensagem simulada | `test/230-b` |
| Acordo: proposto e aprovado por pessoas, parcelas baixadas, acordo quitado sozinho (auditoria com autor "system") | HTTP | `test/230-b` |
| Importação do PNCP pela rota (portal do governo simulado) | HTTP | `test/230-b` |
| OS concluída por quem tem a permissão da Manutenção e não tem "Frota: editar": registra a manutenção no carro (`addService`) | funções, como pessoa | `test/230-b` |
| Pagamento on-line pelo webhook simulado (reserva e fatura), estorno, tarifa, caução no cartão | servidor HTTP do ensaio + gateway simulado local | ensaio do mês, conferências ON-1 a ON-17 |
| Multa: conta a pagar ao órgão (rascunho → confirmação → Financeiro) e repasse ao cliente | servidor HTTP do ensaio | ensaio do mês, RO-4 e RO-4b |
| Fechamento de locação gerando cobrança; saída e devolução do carro pela reserva/contrato; OS preventiva e corretiva gerando conta a pagar; caução em dinheiro; Contrato Master (saída, troca de carro, fatura do mês) | servidor HTTP do ensaio | ensaio do mês (5, 8d, 12d, RO-5) |
| Motorista: checklist de retirada pelo celular e ocorrência (vira solicitação) | HTTP em processo | `test/frota-cuidados.test.js` (checklist) e `test/portais.test.js` (ocorrência) — já existiam; não chamam nenhuma das 75 |

## 5. O que não foi exercitado em execução

Pontos do mapa que nenhum teste nem ensaio executa (a prova é só a leitura: rota com sessão de pessoa, que entrega a
pessoa da sessão):

| Função | Ponto | Operação |
|---|---|---|
| `storeExtraction` | `src/crm/routes.js`:198 | guardar a leitura de um documento do cliente |
| `markUsedInBroadcast` | `src/server.js`:934 e 945 | marcar o segmento como usado num disparo |
| `sendToCustomer` | `src/frota/routes.js`:149 | enviar a vistoria ao cliente |
| `addFile` | `src/frota/p170-routes.js`:212 | anexar arquivo (rota genérica de anexos) |
| `staffCreateRequest` | `src/frota/routes.js`:180 | "avisar o cliente" da multa (abre solicitação) |
| `staffMessage` | `src/frota/assistencia.js`:807 | responder pela solicitação a partir do chamado de assistência |
| `staffEnsureFolder` | `src/portal/accounts.js`:743 | pasta de documentos: da solicitação para o fornecedor |

Também **não** foram exercitados de ponta a ponta por HTTP nesta frente: venda de veículo e alienação gerando rascunhos
(`createDrafts` a partir de `approveSale`, `generatePayments` e `payoff`) — os pontos foram executados por testes já
existentes, que chamam as funções como pessoa, não pela rota; e o robô de manutenção pela conversa inteira (foi chamada
a mesma função que o robô chama, com o mesmo autor).

> **Frente 231:** as sete operações da tabela acima, a venda de veículo e a alienação gerando rascunhos e a aprovação
> dos rascunhos foram exercitadas pela rota, com o efeito conferido (`test/231-a-operacoes.test.js`;
> `docs/ACESSO-OPERACOES-231.md`, seção 1). Continua sem execução: o robô de manutenção pela conversa inteira.

## 6. Autor de pessoa sem a ficha

Há dois formatos de autor de pessoa no código: `{ type: 'user', user }` (com a ficha — o que as rotas entregam) e
`{ type: 'user', id }` (só o número — usado para a auditoria). As conferências das frentes 225 a 229 olham a ficha
(`actor.user?.id`): o segundo formato **não** passa como pessoa. Lugares que montam o segundo formato: 59 ajudantes
`who(...)` e parecidos, mais 5 linhas avulsas — todos entregam o autor só à auditoria ou a função interna que só audita
(lista fechada em `test/230-c-mapa.test.js`). O único que chegava a uma função conferida era a rota de importação da
listagem (`POST /api/portal/import`), que a 229 tratou aceitando o número; a frente 230 passou a entregar a ficha
(seção 7).

## 7. As catorze funções que só exigem "pessoa" (P-229a)

A regra: onde a função é chamada por UMA operação com UMA permissão, exigir essa permissão por dentro.

| Função | Pontos | Operações | Decisão |
|---|---|---|---|
| `importXlsx`, `importRows` | 1 cada | só a rota `POST /api/portal/import` (administrador ou superadministrador) | **Passaram a exigir administrador (ou superadministrador) por dentro**; a rota entrega a ficha. Quem já podia consegue o mesmo (teste `230-c`) |
| `createEntry` | 25 | Financeiro, Faturamento, Caixa, Frota, Compras, Jurídico, Locações, Licitações, rotina recorrente | fica: cada operação tem a sua permissão |
| `updateEntry` | 20 | idem | fica |
| `createDrafts` | 7 | OS, compras, nota de entrada, alienação, venda, sinistro | fica |
| `endUse` | 4 | devolução pela Frota e pelo Contrato Master | fica |
| `markUsedInBroadcast`, `addFile`, `marcarSituacao`, `staffMessage` | 3 cada | mais de uma operação | fica |
| `addService`, `startUse`, `staffCreateRequest` | 2 cada | mais de uma operação (ex.: manutenção pela Frota e pela OS, com permissões diferentes) | fica |
| `updateRequest` | 2 | rota `PUT /requests/:id` e, por dentro de `staffMessage`, a resposta com mudança de situação (as duas com "atender solicitações", mas `staffMessage` também é chamada pela Assistência 24h) | fica |

> **Frente 231:** das doze que ficaram, dez passaram a exigir por dentro **uma das permissões das operações que
> chamam** (`test/231-b-doze.test.js`); `createEntry` e `updateEntry` continuam como estão. A tabela e os motivos estão
> em `docs/ACESSO-OPERACOES-231.md`, seção 3.

## 8. Os ensaios de `scripts/`, rodados de novo

Rodados em 25/12/2026 na árvore da frente 230 e, onde o número diverge do documento, também na árvore **anterior à
229** (commit `9295abc`) para saber de quem é a diferença.

| Ensaio | Registrado no documento | Hoje | Na árvore anterior à 229 |
|---|---|---|---|
| Mês + virada (`ensaio-mes.mjs --parte2`, frentes 207/208) | 120 conferências, 0 que não fecham | 120 conferências, **1 que não fecha**, 0 achados, 1.565 chamadas | igual a hoje, linha a linha |
| Migração (`ensaio-migracao.mjs`, 209) | 1 conferência que não fecha (P-209c) | 95 de 96 fecham; a que não fecha é a da P-209c | igual a hoje |
| Corridas (`ensaio-carga.mjs --corridas`, 212) | 51 cenários, 1.246 repetições, nenhum defeito | 51 cenários, 1.246 repetições, 0 com defeito | — |
| Carga (`ensaio-carga.mjs --carga --minutos=5`, 212) | 947 endereços: 689 × 200, 32 × 400, 30 × 401, 196 × 404, nenhum 5xx | os mesmos 947: 689 × 200, 32 × 400, 30 × 401, 196 × 404, 0 erro 5xx; 30 pessoas por 5 min: 3.716 pedidos, 0 erro | — |
| Desastre (`ensaio-desastre.mjs --grande=400`, 213) | 33 conferências, todas fecham | 33 conferências, **1 que não fecha** (T-1), 0 achados | igual a hoje (a mesma T-1) |

Nenhuma resposta 403 ou 500 nova apareceu. As duas diferenças contra os documentos **não vêm da frente 229** (a árvore
anterior dá o mesmo resultado):

- **Mês, item 13 (integridade no fim do mês).** Além do alerta esperado ("Contrato ativo de um pedido cancelado…: 2"),
  aparece "Multa cobrada do cliente sem a conta a pagar ao órgão lançada: 2". Esse alerta foi criado na frente 211
  (commit `430375a`), depois do documento da 208; o roteiro do ensaio não foi atualizado para esperá-lo.
- **Desastre, T-1 (retenção das 14 cópias).** A conferência espera que a cópia mais nova seja a "de hoje" pelo relógio
  de verdade (25/12/2026), mas a pasta já tem as cópias que o próprio ensaio fez com o relógio simulado em 03 e
  04/02/2027; a mais nova fica sendo a de 04/02/2027. As 14 cópias ficam, e as anotações órfãs são apagadas.

> **Frente 231:** os dois roteiros foram corrigidos e rodados de novo — o alerta das multas está certo e passou a ser
> esperado no item 13 (e conferido zerando em janeiro, RO-4c); a T-1 deixou de depender da data. Números em
> `docs/ENSAIO-GERAL-208.md` e `docs/ENSAIO-DESASTRE-213.md`, seções "Frente 231".

## 9. O mapa

### 1. `proposeAgreement` (`src/cobranca.js`)

Exige por dentro: só pessoa com "financeiro.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/cobranca-routes.js`:55 | rota POST /acordos (`src/cobranca-routes.js`:55) — exige não restrito a unidades + "financeiro.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 2. `approveAgreement` (`src/cobranca.js`)

Exige por dentro: só pessoa com "financeiro.negociar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/cobranca-routes.js`:57 | rota POST /acordos/:id/aprovar (`src/cobranca-routes.js`:57) — exige não restrito a unidades + "financeiro.negociar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 3. `cancelAgreement` (`src/cobranca.js`)

Exige por dentro: só pessoa com "financeiro.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/cobranca-routes.js`:62 | rota POST /acordos/:id/cancelar (`src/cobranca-routes.js`:58) — exige não restrito a unidades + "financeiro.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 4. `breakAgreement` (`src/cobranca.js`)

Exige por dentro: só pessoa com "financeiro.negociar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/cobranca-routes.js`:67 | rota POST /acordos/:id/quebrar (`src/cobranca-routes.js`:67) — exige não restrito a unidades + "financeiro.negociar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 5. `createStep` (`src/cobranca.js`)

Exige por dentro: só pessoa com "financeiro.negociar". Pontos que chamam: 2.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/cobranca-routes.js`:72 | rota POST /regua/etapas (`src/cobranca-routes.js`:72) — exige não restrito a unidades + "financeiro.negociar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/cobranca.js`:581 | `createSuggested` ← rota POST /regua/sugerida (`src/cobranca-routes.js`:73) — exige não restrito a unidades + "financeiro.negociar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 6. `updateStep` (`src/cobranca.js`)

Exige por dentro: só pessoa com "financeiro.negociar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/cobranca-routes.js`:74 | rota PUT /regua/etapas/:id (`src/cobranca-routes.js`:74) — exige não restrito a unidades + "financeiro.negociar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 7. `setPaused` (`src/cobranca.js`)

Exige por dentro: só pessoa com "financeiro.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/cobranca-routes.js`:77 | rota PUT /lancamentos/:id/pausa (`src/cobranca-routes.js`:77) — exige não restrito a unidades + "financeiro.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 8. `setNegotiator` (`src/cobranca.js`)

Exige por dentro: só administrador. Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/cobranca-routes.js`:81 | rota PUT /negociadores/:id (`src/cobranca-routes.js`:81) — exige administrador | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 9. `createEntry` (`src/financeiro.js`)

Exige por dentro: pessoa, rotina do sistema ou gateway de pagamento. Pontos que chamam: 25.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/cobranca.js`:400 | `approveAgreement` ← rota POST /acordos/:id/aprovar (`src/cobranca-routes.js`:57) — exige não restrito a unidades + "financeiro.negociar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/cobranca.js`:472 | `breakAgreement` ← rota POST /acordos/:id/quebrar (`src/cobranca-routes.js`:67) — exige não restrito a unidades + "financeiro.negociar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/compras.js`:1213 | `receive` ← rota POST /pedidos/:id/receber (`src/compras.js`:1563) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento-completo.js`:603 | gancho `prepare` do faturamento completo (a função `after` que ele devolve, chamada em `src/faturamento.js`:589) ← `issueInvoice` (emitir fatura parcelada: as mesmas rotas das linhas de `src/faturamento.js`:582) — a função exige pessoa que emite fatura | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento-completo.js`:1037 | `confirmFinePayable` ← rota POST /contas-pagar-multas/:id/confirmar (`src/faturamento-completo.js`:1829) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento.js`:582 | `issueInvoice` ← rota POST /faturas/:id/substituir (`src/faturamento-174.js`:264) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento.js`:582 | `issueInvoice` ← rota POST /faturas/:id/alterar-empresa (`src/faturamento-174.js`:265) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento.js`:582 | `issueInvoice` ← rota POST /lote (`src/faturamento-completo.js`:1785) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento.js`:582 | `issueInvoice` ← rota POST /rascunhos/:id/emitir (`src/faturamento-completo.js`:1794) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento.js`:582 | `issueInvoice` ← rota POST /faturas (`src/faturamento.js`:1380) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento.js`:582 | `issueInvoice` ← rota POST /faturas/:id/aprovar (`src/fleet-master/routes.js`:92) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento.js`:582 | `issueInvoice` ← rota POST /licitacoes/notas/:id/faturar (`src/ligacoes.js`:567) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/fin-despesas.js`:759 | `closeInvoice` ← rota POST /faturas/:id/fechar (`src/fin-gestao-routes.js`:96) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/fin-rotinas.js`:106 | `partialPay` ← rota POST /lancamentos/:id/parcial (`src/financeiro-routes.js`:83) — exige "financeiro.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/fin-rotinas.js`:219 | `generateOne` ← rota POST /recorrentes/gerar (`src/financeiro-routes.js`:86) — exige "financeiro.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/fin-rotinas.js`:219 | `generateOne` ← `runRecurring` (`src/fin-rotinas.js`:258) | rotina do sistema | passa (regra registrada) |
| `src/fin-rotinas.js`:219 | `generateOne` ← rotina agendada de hora em hora (`src/fin-rotinas.js`:269) | rotina do sistema | passa (regra registrada) |
| `src/fin-rotinas.js`:219 | `generateOne` ← rota GET /api/system/health (`src/server.js`:1046) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/fin-rotinas.js`:219 | `generateOne` ← rota PUT /api/me/presence (`src/server.js`:1926) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/fin-rotinas.js`:219 | `generateOne` ← rotina agendada de hora em hora (`src/fin-rotinas.js`:271) | rotina do sistema | passa (regra registrada) |
| `src/financeiro-routes.js`:74 | rota POST /lancamentos (`src/financeiro-routes.js`:71) — exige "financeiro.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/financeiro.js`:407 | `importEntries` ← rota POST /importar (`src/financeiro-routes.js`:104) — exige "financeiro.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/fleet-master/store.js`:1688 | `approveDraft` ← rota POST /faturas/:id/aprovar (`src/fleet-master/routes.js`:92) — exige sessão de pessoa (a função confere a permissão de aprovar do Contrato Master) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/cadastro-locavia.js`:541 | `generatePayables` ← rota POST /taxas/valores/gerar-pagamento (`src/frota/cadastro-locavia.js`:649) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/combustivel.js`:467 | `chargeTolls` ← rota POST /pedagios/repassar (`src/frota/combustivel.js`:745) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/custo-carro.js`:221 | `createDocPayable` ← rota POST /documentos/:id/conta-pagar (`src/frota/custo-carro.js`:250) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/desmobilizacao.js`:496 | `createPurchasePayable` ← rota POST /veiculos/:id/conta-compra (`src/frota/desmobilizacao.js`:566) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/ordens.js`:483 | `finish` ← rota POST /os/:id/concluir (`src/frota/ordens.js`:618) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/p170-base.js`:349 | `approveDrafts` ← rota POST /rascunhos/aprovar (`src/frota/p170-routes.js`:75) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/sinistros.js`:403 | `premiumPayable` ← rota POST /apolices/:id/conta-pagar (`src/frota/sinistros.js`:941) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/sinistros.js`:759 | `chargeCustomer` ← rota POST /sinistros/:id/cobrar (`src/frota/sinistros.js`:951) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/juridico.js`:927 | `addCost` ← rota POST /processos/:id/custos (`src/juridico.js`:1246) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/ligacoes.js`:469 | `createSaleReceivable` ← rota POST /desmobilizacao/:id/conta-receber (`src/ligacoes.js`:575) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/rent/fechamento.js`:272 | `confirmClosing` ← rota POST /reservas/:id/fechamento (`src/rent/routes.js`:89) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/rent/locacoes.js`:459 | `decideExtension` ← rota POST /prorrogacoes/:id/decidir (`src/rent/routes.js`:78) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/rent/troca.js`:222 | `decideChange` ← rota POST /trocas/:id/decidir (`src/rent/routes.js`:60) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 10. `updateEntry` (`src/financeiro.js`)

Exige por dentro: pessoa, rotina do sistema ou gateway de pagamento. Pontos que chamam: 20.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/caixa.js`:479 | `reverseMovement` ← rota POST /movimentacoes/:id/estornar (`src/caixa.js`:934) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/caixa.js`:479 | `reverseMovement` ← rota POST /faturas/:id/estornar-baixa (`src/faturamento.js`:1385) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/caixa.js`:507 | `payEntry` ← rota POST /extrato/:id/conciliar (`src/caixa.js`:945) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/caixa.js`:507 | `payEntry` ← rota POST /regras/aplicar/:lineId (`src/fin-gestao-routes.js`:57) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/caixa.js`:507 | `payEntry` ← rota POST /regras/aplicar-lote (`src/fin-gestao-routes.js`:58) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/caixa.js`:507 | `payEntry` ← rota POST /baixar/:entryId (`src/caixa.js`:936) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/caixa.js`:507 | `payEntry` ← rota POST /lancamentos/:id/parcial (`src/financeiro-routes.js`:83) — exige "financeiro.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/caixa.js`:507 | `payEntry` ← rota PUT /lancamentos/:id (`src/financeiro-routes.js`:76) — exige "financeiro.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/cobranca.js`:410 | `approveAgreement` ← rota POST /acordos/:id/aprovar (`src/cobranca-routes.js`:57) — exige não restrito a unidades + "financeiro.negociar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/cobranca.js`:442 | `cancelAgreement` ← rota POST /acordos/:id/cancelar (`src/cobranca-routes.js`:58) — exige não restrito a unidades + "financeiro.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/cobranca.js`:444 | `cancelAgreement` ← a mesma rota da linha acima (reabre cada cobrança original) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/cobranca.js`:470 | `breakAgreement` ← rota POST /acordos/:id/quebrar (`src/cobranca-routes.js`:67) — exige não restrito a unidades + "financeiro.negociar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento-completo.js`:618 | gancho `prepare` do faturamento completo (a função `after` que ele devolve, chamada em `src/faturamento.js`:589) ← `issueInvoice` (emitir fatura: as mesmas rotas das linhas de `src/faturamento.js`:582 em `createEntry`) — a função exige pessoa que emite fatura | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento-completo.js`:673 | gancho `onCancel` ← `cancelInvoice` (`src/faturamento.js`:698) ← rotas POST /faturas/:id/cancelar, /substituir e /alterar-empresa | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento-completo.js`:694 | gancho `onPaid` ← `markPaid` (`src/faturamento.js`:757) ← rota POST /faturas/:id/pagar. Quando quem paga é o gateway (`registrarPagamentoGateway`, `src/faturamento.js`:791), esta linha NÃO é executada (`if (actor?.type === 'user')`): a parcela é baixada por gravação direta | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento-completo.js`:719 | gancho `onReverse` ← `reverseBaixa` (`src/faturamento.js`:881) ← rota POST /faturas/:id/estornar-baixa | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento.js`:703 | `cancelInvoice` ← rota POST /faturas/:id/substituir (`src/faturamento-174.js`:264) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento.js`:703 | `cancelInvoice` ← rota POST /faturas/:id/alterar-empresa (`src/faturamento-174.js`:265) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento.js`:703 | `cancelInvoice` ← rota POST /faturas/:id/cancelar (`src/faturamento.js`:1383) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento.js`:755 | `markPaid` ← rota POST /faturas/:id/pagar (`src/faturamento.js`:1384) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/faturamento.js`:878 | `reverseBaixa` ← rota POST /faturas/:id/estornar-baixa (`src/faturamento.js`:1385) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/fin-despesas.js`:784 | `reopenInvoice` ← rota POST /faturas/:id/reabrir (`src/fin-gestao-routes.js`:97) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/fin-rotinas.js`:117 | `partialPay` ← rota POST /lancamentos/:id/parcial (`src/financeiro-routes.js`:83) — exige "financeiro.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/financeiro-routes.js`:80 | rota PUT /lancamentos/:id (`src/financeiro-routes.js`:76) — exige "financeiro.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/financeiro.js`:402 | `importEntries` ← rota POST /importar (`src/financeiro-routes.js`:104) — exige "financeiro.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/financeiro.js`:412 | `importEntries` ← a mesma rota da linha acima (POST /importar) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/alienacao.js`:431 | `undoPayoff` ← rota POST /alienacao/:id/desfazer-quitacao (`src/frota/p170-routes.js`:93) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/cadastro-locavia.js`:566 | `reversePayable` ← rota POST /taxas/valores/:id/estornar (`src/frota/cadastro-locavia.js`:651) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 11. `importEntries` (`src/financeiro.js`)

Exige por dentro: só pessoa com "financeiro.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/financeiro-routes.js`:107 | rota POST /importar (`src/financeiro-routes.js`:104) — exige "financeiro.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 12. `notifyEntry` (`src/financeiro.js`)

Exige por dentro: só pessoa com "financeiro.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/financeiro-routes.js`:96 | rota POST /lancamentos/:id/avisar (`src/financeiro-routes.js`:96) — exige "financeiro.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 13. `createCustomer` (`src/crm/customers.js`)

Exige por dentro: pessoa, Lion (pedido de reserva) ou rotina do sistema. Pontos que chamam: 6.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/crm/customers.js`:260 | `customerForChat` ← rota POST /import-chats (`src/crm/routes.js`:152) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/crm/customers.js`:260 | `customerForChat` ← `createLion` (`src/lion/agent.js`:427) | Lion | passa (regra registrada: pedido de reserva) |
| `src/crm/customers.js`:260 | `customerForChat` ← rota POST /reservations (`src/lion/routes.js`:111) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/crm/customers.js`:260 | `customerForChat` ← `ligarSolicitacoesManutencao` (`src/crm/lgpd.js`:359) | rotina do sistema | passa (regra registrada) |
| `src/crm/customers.js`:260 | `customerForChat` ← rota POST /from-chat (`src/crm/routes.js`:145) — exige "crm.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/crm/customers.js`:260 | `customerForChat` ← robô de atendimento, agendamento de manutenção (`src/bot.js`:111) | rotina do sistema | passa (regra registrada) |
| `src/crm/customers.js`:279 | `customerForWebChat` ← `customerForChat` (`src/crm/customers.js`:247): as mesmas origens das linhas de `src/crm/customers.js`:260 | o mesmo de `customerForChat` (pessoa, Lion ou rotina do sistema) | passa (pessoa com a permissão; Lion e rotina pela regra registrada) |
| `src/crm/pessoas-locavia.js`:555 | `generateCustomerFromDriver` ← rota POST /pessoas/condutores/:id/gerar-cliente (`src/crm/pessoas-locavia.js`:682) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/crm/routes.js`:80 | rota POST /customers (`src/crm/routes.js`:78) — exige "crm.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/locavia-186.js`:354 | `supplierToCustomer` ← rota POST /fornecedores/:id/gerar-cliente (`src/locavia-186.js`:779) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/portal/store.js`:859 | `linkCustomer` ← rota POST /requests/:id/link-customer (`src/portal/routes.js`:364) — exige "solicitacoes.atender" + "crm.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 14. `updateCustomer` (`src/crm/customers.js`)

Exige por dentro: só pessoa com "crm.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/crm/routes.js`:120 | rota PUT /customers/:id (`src/crm/routes.js`:117) — exige "crm.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 15. `mergeCustomers` (`src/crm/customers.js`)

Exige por dentro: só pessoa com "crm.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/crm/routes.js`:123 | rota POST /customers/:id/merge (`src/crm/routes.js`:123) — exige "crm.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 16. `addNote` (`src/crm/customers.js`)

Exige por dentro: só pessoa com "crm.editar". Pontos que chamam: 5.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/crm/customers.js`:211 | `updateCustomer` ← rota PUT /customers/:id (`src/crm/routes.js`:117) — exige "crm.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/crm/customers.js`:335 | `mergeCustomers` ← rota POST /customers/:id/merge (`src/crm/routes.js`:123) — exige "crm.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/crm/customers.js`:442 | `saveOpportunity` ← rota POST /opportunities (`src/crm/routes.js`:158) — exige "crm.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/crm/customers.js`:442 | `saveOpportunity` ← rota PUT /opportunities/:id (`src/crm/routes.js`:159) — exige "crm.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/crm/customers.js`:454 | `saveOpportunity` ← as mesmas rotas da linha acima | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/crm/routes.js`:140 | rota POST /customers/:id/notes (`src/crm/routes.js`:140) — exige "crm.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 17. `saveOpportunity` (`src/crm/customers.js`)

Exige por dentro: só pessoa com "crm.editar". Pontos que chamam: 2.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/crm/routes.js`:158 | rota POST /opportunities (`src/crm/routes.js`:158) — exige "crm.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/crm/routes.js`:162 | rota PUT /opportunities/:id (`src/crm/routes.js`:159) — exige "crm.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 18. `addReminder` (`src/crm/customers.js`)

Exige por dentro: só pessoa com "crm.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/crm/routes.js`:169 | rota POST /reminders (`src/crm/routes.js`:169) — exige "crm.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 19. `storeExtraction` (`src/crm/documents.js`)

Exige por dentro: só pessoa com "docs.ver". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/crm/routes.js`:198 | rota POST /documents/:id/extract (`src/crm/routes.js`:192) — exige "docs.ver" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 20. `markUsedInBroadcast` (`src/crm/segmentos.js`)

Exige por dentro: com autor: só pessoa (a permissão é a de quem chama). Pontos que chamam: 3.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/marketing-crescimento.js`:411 | `createSend` ← rota POST /envios (`src/marketing-crescimento.js`:991) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/server.js`:934 | rota POST /api/broadcasts (`src/server.js`:926) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/server.js`:945 | rota PUT /api/broadcasts/:id (`src/server.js`:938) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 21. `saveDraft` (`src/flow/store.js`)

Exige por dentro: só administrador. Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/flow/routes.js`:23 | rota PUT /:channel/draft (`src/flow/routes.js`:23) — exige administrador | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 22. `publish` (`src/flow/store.js`)

Exige por dentro: só administrador. Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/flow/routes.js`:24 | rota POST /:channel/publish (`src/flow/routes.js`:24) — exige administrador | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 23. `unpublish` (`src/flow/store.js`)

Exige por dentro: só administrador. Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/flow/routes.js`:25 | rota POST /:channel/unpublish (`src/flow/routes.js`:25) — exige administrador | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 24. `restoreVersion` (`src/flow/store.js`)

Exige por dentro: só administrador. Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/flow/routes.js`:27 | rota POST /:channel/versions/:id/restore (`src/flow/routes.js`:27) — exige administrador | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 25. `createVehicle` (`src/frota/store.js`)

Exige por dentro: só pessoa com "frota.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/frota/routes.js`:89 | rota POST /veiculos (`src/frota/routes.js`:89) — exige "frota.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 26. `updateVehicle` (`src/frota/store.js`)

Exige por dentro: só pessoa com "frota.editar". Pontos que chamam: 2.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/frota/reservado-203.js`:55 | `setReservedCustomer` ← rota PUT /veiculos/:id/cliente-reservado (`src/frota/reservado-203.js`:69) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/routes.js`:91 | rota PUT /veiculos/:id (`src/frota/routes.js`:91) — exige "frota.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 27. `importVehicles` (`src/frota/store.js`)

Exige por dentro: só pessoa com "frota.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/frota/routes.js`:128 | rota POST /importar (`src/frota/routes.js`:124) — exige "frota.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 28. `addService` (`src/frota/store.js`)

Exige por dentro: com autor: só pessoa (a permissão é a de quem chama). Pontos que chamam: 2.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/frota/ordens.js`:474 | `finish` ← rota POST /os/:id/concluir (`src/frota/ordens.js`:618) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/routes.js`:92 | rota POST /veiculos/:id/servicos (`src/frota/routes.js`:92) — exige "frota.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 29. `updateService` (`src/frota/store.js`)

Exige por dentro: só pessoa com "frota.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/frota/routes.js`:93 | rota PUT /servicos/:id (`src/frota/routes.js`:93) — exige "frota.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 30. `startUse` (`src/frota/store.js`)

Exige por dentro: com autor: só pessoa (a permissão é a de quem chama). Pontos que chamam: 2.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/fleet-master/store.js`:1019 | `moveOut` ← rota POST /masters/:id/gerar-contratos (`src/fleet-master/routes.js`:48) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/fleet-master/store.js`:1019 | `moveOut` ← rota POST /contratos/:id/movimentar (`src/fleet-master/routes.js`:74) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/fleet-master/store.js`:1019 | `moveOut` ← rota POST /contratos/:id/substituir (`src/fleet-master/routes.js`:76) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/checkout.js`:169 | `startLinkedUse` ← rota POST /veiculos/:id/saida (`src/frota/routes.js`:94) — exige "frota.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 31. `endUse` (`src/frota/store.js`)

Exige por dentro: com autor: só pessoa (a permissão é a de quem chama). Pontos que chamam: 4.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/fleet-master/store.js`:1044 | `moveVehicle` ← rota POST /contratos/:id/movimentar (`src/fleet-master/routes.js`:74) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/fleet-master/store.js`:1113 | `substituteVehicle` ← rota POST /contratos/:id/substituir (`src/fleet-master/routes.js`:76) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/fleet-master/store.js`:1340 | `closeContract` ← rota POST /contratos/:id/encerrar (`src/fleet-master/routes.js`:79) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/routes.js`:107 | rota POST /usos/:id/devolucao (`src/frota/routes.js`:107) — exige "frota.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 32. `createFine` (`src/frota/multas.js`)

Exige por dentro: só pessoa com "frota.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/frota/routes.js`:176 | rota POST /multas (`src/frota/routes.js`:174) — exige "frota.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 33. `updateFine` (`src/frota/multas.js`)

Exige por dentro: só pessoa com "frota.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/frota/routes.js`:179 | rota PUT /multas/:id (`src/frota/routes.js`:179) — exige "frota.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 34. `askCustomer` (`src/frota/multas.js`)

Exige por dentro: só pessoa com "frota.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/frota/routes.js`:180 | rota POST /multas/:id/avisar (`src/frota/routes.js`:180) — exige "frota.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 35. `createInspection` (`src/frota/vistoria.js`)

Exige por dentro: só pessoa com "frota.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/frota/routes.js`:144 | rota POST /veiculos/:id/vistorias (`src/frota/routes.js`:144) — exige "frota.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 36. `addPhotos` (`src/frota/vistoria.js`)

Exige por dentro: só pessoa com "frota.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/frota/routes.js`:146 | rota POST /vistorias/:id/fotos (`src/frota/routes.js`:146) — exige "frota.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 37. `sendToCustomer` (`src/frota/vistoria.js`)

Exige por dentro: só pessoa com "frota.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/frota/routes.js`:149 | rota POST /vistorias/:id/enviar (`src/frota/routes.js`:147) — exige "frota.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 38. `createDrafts` (`src/frota/p170-base.js`)

Exige por dentro: com autor: só pessoa (a permissão é a de quem chama). Pontos que chamam: 7.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/compras-170.js`:194 | `generatePoPayables` ← rota POST /compras/:id/gerar-pagamentos (`src/frota/p170-routes.js`:190) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/compras-170.js`:194 | `generatePoPayables` ← rota POST /ordens-compra/lote (`src/locavia-187-compras.js`:306) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/compras-170.js`:451 | `generateNfPayables` ← rota POST /nf-entrada/:id/gerar-pagamentos (`src/frota/p170-routes.js`:204) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/alienacao.js`:366 | `generatePayments` ← rota POST /alienacao/:id/gerar-pagamentos (`src/frota/p170-routes.js`:90) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/alienacao.js`:399 | `payoff` ← rota POST /alienacao/:id/quitar (`src/frota/p170-routes.js`:92) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/desmob-170.js`:462 | `approveSale` ← rota POST /vendas/:id/aprovar (`src/frota/p170-routes.js`:166) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/os-170.js`:336 | `generatePayables` ← rota POST /os/:id/gerar-pagamentos (`src/frota/p170-routes.js`:129) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/sinistros-170.js`:213 | `addBilling` ← rota POST /sinistros/:id/faturamento (`src/frota/p170-routes.js`:179) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 39. `addFile` (`src/frota/p170-base.js`)

Exige por dentro: com autor: só pessoa (a permissão é a de quem chama). Pontos que chamam: 3.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/compras-170.js`:537 | `importXml` ← rota POST /nf-entrada/xml (`src/frota/p170-routes.js`:200) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/p170-routes.js`:212 | rota POST /anexos/:kind/:id (`src/frota/p170-routes.js`:209) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/locavia-187.js`:127 | `addFineFile` ← rota POST /multas/:id/anexos (`src/locavia-187.js`:403) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 40. `marcarSituacao` (`src/frota/situacao-patrimonial.js`)

Exige por dentro: com autor (vai dentro das opções): só pessoa (a permissão é a de quem chama). Pontos que chamam: 3.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/frota/desmob-170.js`:290 | `releaseForSale` ← rota POST /desmobilizacao/:id/liberar-venda (`src/frota/p170-routes.js`:160) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/desmobilizacao.js`:331 | `createDisposal` ← rota POST /desmobilizacao (`src/frota/desmobilizacao.js`:573) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/sinistros-170.js`:138 | `updateExtra` ← rota PUT /sinistros/:id (`src/frota/p170-routes.js`:176) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 41. `importOne` (`src/licitacoes/pncp.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:96 | rota POST /pncp/importar (`src/licitacoes/routes.js`:96) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 42. `createBid` (`src/licitacoes/store.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 2.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/pncp.js`:100 | `importOne` ← rota POST /pncp/importar (`src/licitacoes/routes.js`:96) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/licitacoes/routes.js`:40 | rota POST /licitacoes (`src/licitacoes/routes.js`:40) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 43. `updateBid` (`src/licitacoes/store.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:42 | rota PUT /licitacoes/:id (`src/licitacoes/routes.js`:42) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 44. `createContract` (`src/licitacoes/store.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:45 | rota POST /contratos (`src/licitacoes/routes.js`:45) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 45. `updateContract` (`src/licitacoes/store.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:47 | rota PUT /contratos/:id (`src/licitacoes/routes.js`:47) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 46. `addEvent` (`src/licitacoes/store.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:51 | rota POST /contratos/:id/eventos (`src/licitacoes/routes.js`:51) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 47. `addInvoice` (`src/licitacoes/store.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:52 | rota POST /contratos/:id/notas (`src/licitacoes/routes.js`:52) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 48. `updateInvoice` (`src/licitacoes/store.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:53 | rota PUT /notas/:id (`src/licitacoes/routes.js`:53) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 49. `saveCertificate` (`src/licitacoes/store.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 2.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:56 | rota POST /certidoes (`src/licitacoes/routes.js`:56) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/licitacoes/routes.js`:57 | rota PUT /certidoes/:id (`src/licitacoes/routes.js`:57) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 50. `addRequirement` (`src/licitacoes/tender.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:77 | rota POST /licitacoes/:id/habilitacao (`src/licitacoes/routes.js`:77) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 51. `updateRequirement` (`src/licitacoes/tender.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:79 | rota PUT /habilitacao/:id (`src/licitacoes/routes.js`:79) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 52. `removeRequirement` (`src/licitacoes/tender.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:80 | rota DELETE /habilitacao/:id (`src/licitacoes/routes.js`:80) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 53. `addDefaultChecklist` (`src/licitacoes/tender.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:78 | rota POST /licitacoes/:id/habilitacao/padrao (`src/licitacoes/routes.js`:78) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 54. `addCost` (`src/licitacoes/tender.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:83 | rota POST /licitacoes/:id/composicao (`src/licitacoes/routes.js`:83) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 55. `updateCost` (`src/licitacoes/tender.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:85 | rota PUT /composicao/:id (`src/licitacoes/routes.js`:85) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 56. `removeCost` (`src/licitacoes/tender.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:86 | rota DELETE /composicao/:id (`src/licitacoes/routes.js`:86) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 57. `applyComposition` (`src/licitacoes/tender.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:84 | rota POST /licitacoes/:id/composicao/aplicar (`src/licitacoes/routes.js`:84) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 58. `addCommitment` (`src/licitacoes/tender.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:88 | rota POST /contratos/:id/empenhos (`src/licitacoes/routes.js`:88) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 59. `updateCommitment` (`src/licitacoes/tender.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:89 | rota PUT /empenhos/:id (`src/licitacoes/routes.js`:89) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 60. `addMeasurement` (`src/licitacoes/tender.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:90 | rota POST /contratos/:id/medicoes (`src/licitacoes/routes.js`:90) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 61. `updateMeasurement` (`src/licitacoes/tender.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:91 | rota PUT /medicoes/:id (`src/licitacoes/routes.js`:91) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 62. `invoiceFromMeasurement` (`src/licitacoes/tender.js`)

Exige por dentro: só pessoa com "licitacoes.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/licitacoes/routes.js`:92 | rota POST /medicoes/:id/nota (`src/licitacoes/routes.js`:92) — exige "licitacoes.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 63. `staffCreateRequest` (`src/portal/store.js`)

Exige por dentro: com autor: só pessoa (a permissão é a de quem chama). Pontos que chamam: 2.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/frota/routes.js`:180 | rota POST /multas/:id/avisar (`src/frota/routes.js`:180) — exige "frota.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/portal/routes.js`:359 | rota POST /requests (`src/portal/routes.js`:359) — exige "solicitacoes.atender" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 64. `staffMessage` (`src/portal/store.js`)

Exige por dentro: com autor: só pessoa (a permissão é a de quem chama). Pontos que chamam: 3.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/frota/assistencia.js`:491 | `openFromPortal` ← rota POST /solicitacao/:id (`src/frota/assistencia.js`:891) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/frota/assistencia.js`:807 | `recordMessage` ← rota POST /chamados/:id/mensagem (`src/frota/assistencia.js`:908) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/portal/routes.js`:363 | rota POST /requests/:id/messages (`src/portal/routes.js`:363) — exige "solicitacoes.atender" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 65. `updateRequest` (`src/portal/store.js`)

Exige por dentro: com autor: só pessoa (a permissão é a de quem chama). Pontos que chamam: 2.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/portal/routes.js`:362 | rota PUT /requests/:id (`src/portal/routes.js`:362) — exige "solicitacoes.atender" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/portal/store.js`:821 | `staffMessage` ← rota POST /solicitacao/:id (`src/frota/assistencia.js`:891) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/portal/store.js`:821 | `staffMessage` ← rota POST /chamados/:id/mensagem (`src/frota/assistencia.js`:908) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/portal/store.js`:821 | `staffMessage` ← rota POST /requests/:id/messages (`src/portal/routes.js`:363) — exige "solicitacoes.atender" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 66. `regenerateKey` (`src/portal/store.js`)

Exige por dentro: só pessoa com "solicitacoes.atender". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/portal/routes.js`:365 | rota POST /requests/:id/new-key (`src/portal/routes.js`:365) — exige "solicitacoes.atender" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 67. `linkCustomer` (`src/portal/store.js`)

Exige por dentro: só pessoa com "solicitacoes.atender" + "crm.editar". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/portal/routes.js`:364 | rota POST /requests/:id/link-customer (`src/portal/routes.js`:364) — exige "solicitacoes.atender" + "crm.editar" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 68. `updateSupplier` (`src/portal/store.js`)

Exige por dentro: só pessoa com "solicitacoes.atender". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/portal/routes.js`:419 | rota PUT /suppliers/:id (`src/portal/routes.js`:419) — exige "solicitacoes.atender" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 69. `staffSetAccountActive` (`src/portal/accounts.js`)

Exige por dentro: só pessoa com "solicitacoes.atender". Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/portal/routes.js`:377 | rota PUT /accounts/:id (`src/portal/routes.js`:377) — exige "solicitacoes.atender" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 70. `staffEnsureFolder` (`src/portal/accounts.js`)

Exige por dentro: só pessoa com "solicitacoes.atender". Pontos que chamam: 3.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/portal/accounts.js`:743 | `staffEnsureFolder` chama a si mesma (da solicitação para o fornecedor) ← rota POST /requests/:id/folder (`src/portal/routes.js`:361) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/portal/routes.js`:361 | rota POST /requests/:id/folder (`src/portal/routes.js`:361) — exige "solicitacoes.atender" | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/portal/routes.js`:376 | rota POST /suppliers/:id/folder (`src/portal/routes.js`:376) — exige "solicitacoes.atender" | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 71. `approveAccess` (`src/portal/acesso.js`)

Exige por dentro: só administrador (ou superadministrador). Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/portal/routes.js`:343 | rota POST /access/:id/approve (`src/portal/routes.js`:343) — exige administrador (ou superadministrador) | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 72. `rejectAccess` (`src/portal/acesso.js`)

Exige por dentro: só administrador (ou superadministrador). Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/portal/routes.js`:344 | rota POST /access/:id/reject (`src/portal/routes.js`:344) — exige administrador (ou superadministrador) | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 73. `importRows` (`src/portal/importar.js`)

Exige por dentro: só administrador (ou superadministrador) — desde a frente 230; antes, só pessoa. Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/portal/importar.js`:228 | `importXlsx` ← rota POST /import (`src/portal/routes.js`:414) — exige administrador (ou superadministrador) | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 74. `importXlsx` (`src/portal/importar.js`)

Exige por dentro: só administrador (ou superadministrador) — desde a frente 230; antes, só pessoa. Pontos que chamam: 1.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/portal/routes.js`:417 | rota POST /import (`src/portal/routes.js`:414) — exige administrador (ou superadministrador) | pessoa da sessão | passa (pessoa com a permissão da operação) |

### 75. `closingPayment` (`src/locavia-187.js`)

Exige por dentro: só pessoa com "reservas.ver". Pontos que chamam: 2.

| Quem chama | De onde vem (operação) | Autor | Resultado hoje |
|---|---|---|---|
| `src/locavia-187.js`:353 | `setClosingPayment` ← rota PUT /fechamentos/:id/pagamento (`src/locavia-187.js`:425) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
| `src/locavia-187.js`:424 | rota GET /fechamentos/:id/pagamento (`src/locavia-187.js`:424) — exige sessão de pessoa (a permissão é conferida dentro da função chamada) | pessoa da sessão | passa (pessoa com a permissão da operação) |
