# Frente 231 — o que a 230 deixou sem exercitar, os dois ensaios e as doze funções (P-230a)

Data: 25/12/2026. Continuação de `docs/ACESSO-CHAMADAS-230.md` (seções 5, 7 e 8). Dados 100% fictícios; nenhuma
chamada sai para a internet. Nenhuma regra de negócio mudou; nenhuma migração; nenhuma permissão de perfil alterada.

## 1. Operações exercitadas de ponta a ponta (`test/231-a-operacoes.test.js`)

Servidor HTTP de verdade (o mesmo `src/server.js`, com a rede para fora bloqueada — `test/210-servidor-sem-rede.js`),
rota real, sessão de pessoa com a permissão certa. Em cada operação o teste confere **o efeito gravado** (linha no
banco, auditoria, arquivo, mensagem entregue ao simulado), e que a pessoa **sem** a permissão recebe 403 com texto
legível.

Simulados locais (`test/231-servidor.mjs`): WhatsApp pelo provedor oficial apontado para um servidor em `127.0.0.1`
(`WA_META_BASE_URL`, como em `test/wa-meta.test.js`); leitura de documento por IA apontada para o mesmo servidor
(`ANTHROPIC_BASE_URL`); Dropbox em memória (`_setDropbox`, como os testes do portal).

| Operação (função) | Rota | Quem faz no teste | Efeito conferido | Quem é recusado (403) |
|---|---|---|---|---|
| Guardar a leitura de um documento do cliente (`storeExtraction`) | `POST /api/crm/documents/:id/extract` | pessoa com "Ver documentos dos clientes" | o que a IA simulada leu fica gravado no documento, com a validade e a divergência de nome; auditoria | pessoa sem "ver documentos" |
| Marcar o segmento como usado num disparo (`markUsedInBroadcast`, 2 pontos) | `POST /api/broadcasts` e `PUT /api/broadcasts/:id` | administrador | 2 linhas de auditoria `crm.segmento_usado_disparo` (uma por ponto) | quem não é administrador |
| Enviar a vistoria ao cliente (`sendToCustomer`) | `POST /api/frota/vistorias/:id/enviar` | pessoa com "Frota: editar" | texto, documento e foto entregues ao WhatsApp simulado; vistoria marcada como enviada; auditoria | pessoa sem "Frota: editar" |
| Anexar arquivo (`addFile`) | `POST /api/frota-patrimonio/anexos/venda/:id` | pessoa com "Frota: editar" | arquivo gravado e auditado; o download devolve o mesmo conteúdo; tipo de arquivo não aceito → 400 sem gravar | pessoa sem "Frota: editar" |
| Avisar o cliente da multa (`staffCreateRequest`) | `POST /api/frota/multas/:id/avisar` | pessoa com "Frota: editar" | solicitação do tipo multa aberta e ligada à multa; aviso com o protocolo no WhatsApp simulado; pedir de novo → 409 | pessoa sem "Frota: editar" |
| Mensagem pela solicitação a partir do chamado de assistência (`staffMessage`) | `POST /api/assistencia/chamados/:id/mensagem` | pessoa com "Assistência 24h: atender" **e** "atender solicitações" | mensagem na solicitação e no chamado; auditoria; o cliente vê pela chave (`/portal/api/track`) | pessoa sem "atender solicitações"; pessoa sem a Assistência 24h |
| Pasta de documentos (`staffEnsureFolder`) | `POST /api/portal/requests/:id/folder` (cliente da solicitação; e, na solicitação do fornecedor, a pasta do fornecedor) e `POST /api/portal/suppliers/:id/folder` | pessoa com "atender solicitações" | pasta e subpastas criadas no Dropbox simulado; caminho gravado no acesso do cliente e no fornecedor; 2 auditorias; pedir de novo não cria outra | pessoa sem "atender solicitações" |
| Venda de veículo gerando rascunhos (`createDrafts` em `approveSale`) | `POST /api/frota/desmobilizacao` → `PUT /api/frota-patrimonio/desmobilizacao/:id` → `…/liberar-venda` → `POST /api/frota-patrimonio/vendas` → `…/vendas/:id/aprovar` | pessoa com "Frota: editar" e "Frota: vender" | 3 rascunhos de origem venda de veículo; nada no Financeiro antes da aprovação do rascunho; auditoria | pessoa sem "Frota: editar" (desmobilizar, criar a venda) e sem "Frota: vender" (aprovar) |
| Alienação fiduciária gerando rascunhos (`createDrafts` em `generatePayments` e `payoff`) | `POST /api/frota-patrimonio/alienacao` → `…/:id/gerar-pagamentos` → `…/:id/anexos` → `…/:id/quitar` | pessoa com "Frota: alienação" | 7 rascunhos (entrada + 6 parcelas); depois da quitação fica 1 rascunho pendente, o da quitação | pessoa sem "Frota: alienação" (tipo, contrato, gerar, quitar) |
| Aprovar rascunhos (`approveDrafts` → `createEntry`) | `POST /api/frota-patrimonio/rascunhos/aprovar` | pessoa com "Financeiro: aprovar rascunhos" e **sem** "Financeiro: editar" | 2 lançamentos criados no Financeiro com a origem da venda e da alienação; aprovar de novo → 409 | quem aprovou a venda, Financeiro sem "aprovar rascunhos", atendente; o Lion e a rotina são recusados pela função |

**Defeitos achados nesta parte: nenhum** — nenhuma resposta 500, nenhum 403 indevido, nenhum efeito sem gravar, nenhum
texto técnico na tela; o teste também confere que o servidor não escreveu linha de erro.

O que continua **não** exercitado: o envio por **e-mail** nessas operações (só o WhatsApp simulado), o Dropbox de
verdade e o robô de manutenção pela conversa inteira (item da seção 5 da 230).

## 2. Os dois ensaios

### 2.1 Mês + virada (207/208), item 13

O alerta "Multa cobrada do cliente sem a conta a pagar ao órgão lançada: 2" **está certo**. No fim de dezembro do
ensaio as duas multas (AIT-ENSAIO-001 e 002) já foram cobradas do cliente e nenhuma tem a conta a pagar ao órgão
confirmada: a da primeira ficou em rascunho (a confirmação exige o CNPJ do órgão) e a da segunda ainda não existe. Em
janeiro, a rotina RO-4 do próprio ensaio confirma as duas. Por isso o roteiro passou a:

- **esperar o alerta no item 13**, com o total igual ao número de multas cobradas em dezembro sem a conta ao órgão
  confirmada (contado pelo próprio roteiro), ao lado do alerta que já era esperado ("Contrato ativo de um pedido
  cancelado…: 2");
- conferir, na **RO-4c** (nova), que o alerta **zera** depois de as contas ao órgão serem confirmadas em janeiro
  (antes: 2; depois: 0).

Resultado (25/12/2026, `node scripts/ensaio-mes.mjs --parte2`, duas execuções iguais, a segunda com `--manter`): **121 conferências, 0 que não
fecham, 0 achados; 1.567 chamadas à API.** (Antes: 120 conferências, 1 que não fecha, 1.565 chamadas.)

### 2.2 Desastre (213), T-1

A conferência dependia da data em que o ensaio roda: as 20 cópias fictícias tinham datas fixas (novembro/2026) e a
cópia "de hoje" era a do relógio do processo, enquanto a pasta já trazia as cópias feitas pelo próprio ensaio com o
relógio simulado (03 e 04/02/2027). Agora:

- as 20 cópias fictícias são os 20 dias seguidos **anteriores à cópia mais antiga da pasta** (ou a hoje, o que for mais
  antigo) — sempre as mais velhas, em qualquer data;
- a conferência compara as 14 que ficaram com as **14 de nome mais novo** entre as que existiam, as fictícias e a que o
  backup acabou de fazer (lista calculada antes da rotação), exige que a cópia recém-feita esteja entre elas e que as
  anotações das que saíram tenham sido apagadas.

Resultado (`node scripts/ensaio-desastre.mjs --base=<pasta> --grande=400`): **33 conferências, 0 que não fecham, 0
achados** (antes: 1 que não fecha, a T-1). `test/231-c-rotacao.test.js` roda a mesma etapa com o relógio em cinco datas
e situações da pasta — fecha em todas. Detalhe em `docs/ENSAIO-DESASTRE-213.md`, seção "Frente 231".

## 3. As doze funções que só exigiam "pessoa" (seção 7 da 230)

Regra aplicada: exigir, por dentro, **uma das permissões das operações que chamam** — conjunto fechado tirado do mapa.
Quem chega pela rota de hoje já passou por uma delas, então ninguém perde nada; a pessoa sem nenhuma (que só chegaria
chamando a função direto) passa a ser recusada. O Lion e as rotinas continuam recusados; sem autor, como antes.
Ajudante novo: `pessoaComAlguma229` (`src/core/autor-229.js`).

| Função | Passou a exigir por dentro | Operações que chamam (e a permissão de cada uma) |
|---|---|---|
| `markUsedInBroadcast` | administrador | criar e alterar disparo (rotas de administrador) e envio de campanha — as três passam antes por `broadcastAudience`, que só aceita administrador |
| `addFile` | "Frota: editar" **ou** "Compras: nota de entrada" **ou** "Compras: gerenciar" | rota de anexos (venda, desmobilização: Frota; nota de entrada; ordem de compra), XML importado da nota, anexo da multa |
| `marcarSituacao` (com autor) | "Frota: editar" **ou** "Sinistros: editar" | desmobilização e liberação para venda; sinistro de roubo |
| `staffMessage` | "atender solicitações" **ou** "Assistência 24h: atender" | resposta pela rota das solicitações; nota interna da Assistência ao abrir o chamado |
| `staffCreateRequest` | "atender solicitações" **ou** "Frota: editar" | rota das solicitações; aviso de multa ao cliente |
| `updateRequest` | "atender solicitações" | rota `PUT /requests/:id`; resposta com mudança de situação (a Assistência nunca muda a situação por aqui) |
| `addService` | "Frota: editar" **ou** "Manutenção: editar" | rota da Frota; conclusão da OS |
| `startUse` | "Frota: editar" **ou** "Contrato Master: editar" | saída pela Frota; contratinho com movimentação, movimentar e substituir |
| `endUse` | "Frota: editar" **ou** "Contrato Master: editar" **ou** "Contrato Master: encerrar" | devolução pela Frota; movimentar, substituir e encerrar contratinho |
| `createDrafts` | "Compras: gerenciar", "Compras: nota de entrada", "Frota: alienação", "Frota: vender", "Manutenção: editar" **ou** "Sinistros: decidir" | ordem de compra, nota de entrada, alienação (parcelas e quitação), venda de veículo, OS, faturamento do sinistro |

Prova (`test/231-b-doze.test.js`): cada operação da terceira coluna é executada por uma pessoa que tem **só** a
permissão dela (as outras do conjunto negadas) e continua funcionando; a pessoa sem nenhuma, o Lion e a rotina são
recusados ao chamar a função direto, sem nada gravado; e a lista de arquivos que chamam cada função é fechada — chamada
nova em outro arquivo faz o teste falhar até a permissão dela entrar no conjunto.

**Não mudaram — `createEntry` e `updateEntry`** (26 e 20 pontos). O conjunto não é inequívoco:

- as operações que chamam usam mais de catorze permissões de nove módulos (Financeiro: editar, negociar e aprovar
  rascunhos; Faturamento; Compras; despesas; Contrato Master; taxas da Frota; custo do carro; Sinistros; Jurídico;
  Locações; Reservas; Manutenção);
- várias conferem por **ajudante** e não por uma permissão única (ex.: gerente de despesas por empresa), e uma por
  **papel** (desfazer quitação: administrador);
- há chamadas **indiretas** pelos ganchos do Faturamento (emitir, cancelar, receber, estornar), em que a permissão é a
  de quem faturou, não a do Financeiro;
- autores que não são pessoa são aceitos de propósito (rotina recorrente, gateway).

Exigir "uma de" tantas permissões não fecharia nada de útil e arriscaria recusar quem hoje trabalha (o teste `231-a`
mostra uma: quem aprova rascunho com "Financeiro: aprovar rascunhos" e sem "Financeiro: editar" cria o lançamento).
