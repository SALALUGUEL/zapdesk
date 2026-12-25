# Acesso — as 117 funções que paravam na validação antes de olhar o autor, uma a uma (frente 229, P-228a)

## Do que se trata

O teste `test/210-d-lion-automacoes.test.js` chama todas as funções do servidor que recebem "quem está pedindo" (o
autor) fingindo ser o Lion (a IA) e as rotinas automáticas. As que recusam por dentro ficam de fora; as que **não
recusam** ficam numa lista fechada: `test/210-lion-funcoes.json`.

A frente 228 examinou as 55 em que a chamada do teste **passava** (`docs/ACESSO-FUNCOES-228.md`). Faltavam as **117**
marcadas "validou": nelas a chamada do teste parava num erro de validação ("registro não encontrado", "campo faltando")
**antes** de a função olhar o autor. Ou seja: o teste não dizia se, com dados válidos, a função conferia quem pede — ou se
gravava para qualquer um e só a rota (que exige uma pessoa com sessão) barrava.

Esta frente abriu o código das 117, uma a uma. Para cada uma: o que grava ou devolve com dados válidos, se confere o
autor, e a conclusão.

## Resumo

| Conclusão | Quantas | O que quer dizer |
|---|---|---|
| **A** — já conferia por dentro, depois da validação | 23 | A função acha o registro e, logo em seguida, exige pessoa com a permissão. Fica na lista só porque a chamada do teste para antes (o registro de teste não existe). Fica como está. |
| **B** — auxiliar ou gancho interno sem autor | 12 | Não é uma operação: valida uma unidade, devolve um número, monta rotas ou registra a auditoria. Fica como está. |
| **C** — Lion autorizado por regra registrada | 7 | A função exige uma permissão na primeira linha, e o Lion a tem por decisão registrada. Rotina, gateway, portal e os demais são recusados. Fica como está. |
| **D** — gravava ou devolvia dado restrito sem conferir o autor | 75 | Só a rota conferia. **Passou a conferir por dentro nesta frente.** |
| **Total** | **117** | |

Das 75 da conclusão D, **73 saíram da lista fechada** (agora recusam o Lion por dentro): a lista caiu de 166 para
**93**. As outras 2 (`createCustomer` e `marcarSituacao`) continuam na lista pelo motivo dito na linha de cada uma.

**Para quem já podia nada mudou:** a pessoa com a permissão consegue exatamente o mesmo; a chamada interna sem autor
continua igual; as rotinas que já chamavam (cobrança mensal, conta a pagar da multa, baixa pelo pagamento on-line, o
pedido de reserva do Lion) continuam passando. Prova: `test/229-a-acesso.test.js`.

## Gravidade: o que se achou e o que isso significa

**Nenhuma das 75 tinha caminho real de uso indevido.** Em todas, a rota já barrava: toda rota exige sessão de pessoa
(teste 210-a) e a permissão dita na coluna "A rota exigia". E o código que age como Lion, rotina, gateway ou portal só
chama uma lista fechada de funções (teste 210-d, item 3) — nenhuma destas 75, fora as rotinas citadas acima.

O que faltava era a segunda tranca: se um dia alguém escrevesse código chamando uma dessas funções como Lion ou como
rotina, ela gravaria. A gravidade abaixo é a do que **aconteceria nesse caso**:

| Gravidade | Quantas | O que a função faz |
|---|---|---|
| **ALTA** | 21 | Aprova, cancela, paga, baixa, fatura, altera valor ou concede acesso: acordo de cobrança, lançamento financeiro, contrato público (valor, aditivo, nota, empenho, medição), rascunhos financeiros, permissão de negociar, acesso ao portal, tirar o robô do ar. É a classe que a regra "o Lion nunca aprova operação financeira, contratual, fiscal, contábil ou jurídica" cobre. |
| Média | 30 | Altera cadastro, carro, solicitação, ou manda mensagem ao cliente. |
| Baixa | 24 | Nota, lembrete, anexo, item de lista. |

As de gravidade alta estão em **negrito** na coluna "O que grava ou devolve".

## D — as 75 que passaram a conferir por dentro

"Com autor: só pessoa" quer dizer: Lion, rotina, gateway, cliente do link, portal, automação, fluxo e autor vazio são
recusados (erro 403) antes de qualquer gravação. Onde a função só é chamada pela própria rota, a pessoa também precisa
da permissão que a rota exige. Onde a função é chamada por várias operações (cada uma com a sua permissão), a função
exige só que seja pessoa, e a permissão continua conferida por quem chama — exigir uma permissão a mais ali mudaria
quem consegue trabalhar hoje.

| # | Função (arquivo:linha) | O que grava ou devolve | A rota exigia | O que a função exige agora | Gravidade | Observação |
|---|---|---|---|---|---|---|
| 1 | `proposeAgreement` (`src/cobranca.js`:362) | Grava uma proposta de acordo (parcelas, descontos) sobre cobranças em aberto. | "Financeiro: editar" | Só pessoa com "Financeiro: editar". | Média |  |
| 2 | `approveAgreement` (`src/cobranca.js`:382) | **Aprova o acordo**: cancela as cobranças originais, cria as parcelas no Financeiro e pode cancelar a fatura ligada. | "negociar acordos" | Só pessoa com "negociar acordos". | ALTA |  |
| 3 | `cancelAgreement` (`src/cobranca.js`:431) | **Cancela o acordo**: cancela as parcelas e reabre as cobranças originais. | "Financeiro: editar" + (quem negocia, ou quem propôs enquanto proposta) | A mesma regra da rota, agora por dentro. | ALTA |  |
| 4 | `breakAgreement` (`src/cobranca.js`:460) | **Quebra o acordo**: cancela as parcelas em aberto e cria a cobrança do saldo. | "negociar acordos" | Só pessoa com "negociar acordos". | ALTA |  |
| 5 | `createStep` (`src/cobranca.js`:547) | Cria etapa da régua de cobrança (mensagem automática ao cliente). | "negociar acordos" | Só pessoa com "negociar acordos". | Média |  |
| 6 | `updateStep` (`src/cobranca.js`:559) | Altera etapa da régua (pode desligar a régua). | "negociar acordos" | Só pessoa com "negociar acordos". | Média |  |
| 7 | `setPaused` (`src/cobranca.js`:587) | Pausa ou retoma a régua de uma cobrança. | "Financeiro: editar" | Só pessoa com "Financeiro: editar". | Baixa |  |
| 8 | `setNegotiator` (`src/cobranca.js`:741) | **Dá (ou tira) de uma pessoa a permissão de negociar acordos** — altera as permissões do usuário. | administrador | Só administrador. | ALTA |  |
| 9 | `createEntry` (`src/financeiro.js`:245) | **Cria lançamento financeiro** (conta a receber ou a pagar). | "Financeiro: editar" | Pessoa (a permissão é a do módulo que chama: Financeiro, Faturamento, Compras, Frota…), rotina do sistema e gateway de pagamento — os três já chamam hoje (cobrança mensal automática, conta a pagar da multa, baixa pelo pagamento on-line). **Lion, cliente do link, portal, automação, fluxo e autor vazio: recusados.** | ALTA | É chamada em 26 pontos de 21 arquivos de outros módulos, cada um com a própria permissão; por isso a função não exige "Financeiro: editar" da pessoa (mudaria quem consegue fechar locação, concluir OS etc.). |
| 10 | `updateEntry` (`src/financeiro.js`:280) | **Altera lançamento**: valor, vencimento, **baixa (pago)**, cancelamento, reabertura. | "Financeiro: editar" | Pessoa (a permissão é a do módulo que chama: Financeiro, Faturamento, Compras, Frota…), rotina do sistema e gateway de pagamento — os três já chamam hoje (cobrança mensal automática, conta a pagar da multa, baixa pelo pagamento on-line). **Lion, cliente do link, portal, automação, fluxo e autor vazio: recusados.** | ALTA | Idem. |
| 11 | `importEntries` (`src/financeiro.js`:370) | Importa planilha de lançamentos (cria e dá baixa em lote). | "Financeiro: editar" | Só pessoa com "Financeiro: editar". | ALTA |  |
| 12 | `notifyEntry` (`src/financeiro.js`:515) | Manda a cobrança (texto e boleto) ao cliente pelo WhatsApp. | "Financeiro: editar" | Só pessoa com "Financeiro: editar". | Média |  |
| 13 | `createCustomer` (`src/crm/customers.js`:178) | Cria cadastro de cliente. | "editar clientes" | Pessoa (a permissão é a de quem chama: Clientes, Solicitações, cadastro de fornecedor), o Lion (pelo pedido de reserva) e a rotina do sistema (robô e atendimento da LGPD) — a mesma regra de `customerForChat` (frente 228). **Gateway, cliente do link, portal, automação, fluxo e autor vazio: recusados.** | Média | **Continua na lista**: o Lion e a rotina passam por regra registrada (teste 210-d, item 3). |
| 14 | `updateCustomer` (`src/crm/customers.js`:198) | Altera cadastro de cliente (dados pessoais, autorização de marketing). | "editar clientes" | Só pessoa com "editar clientes". | Média |  |
| 15 | `mergeCustomers` (`src/crm/customers.js`:304) | Une dois cadastros (move tudo de um para o outro). | "editar clientes" | Só pessoa com "editar clientes". | Média |  |
| 16 | `addNote` (`src/crm/customers.js`:390) | Grava nota no cadastro do cliente. | "editar clientes" | Só pessoa com "editar clientes". | Baixa |  |
| 17 | `saveOpportunity` (`src/crm/customers.js`:426) | Cria ou altera oportunidade do funil. | "editar clientes" | Só pessoa com "editar clientes". | Baixa |  |
| 18 | `addReminder` (`src/crm/customers.js`:467) | Cria lembrete. | "editar clientes" | Só pessoa com "editar clientes". | Baixa |  |
| 19 | `storeExtraction` (`src/crm/documents.js`:204) | Guarda no documento do cliente os dados lidos pela IA e muda a situação para "em validação". | "ver documentos" | Só pessoa com "ver documentos". | Baixa |  |
| 20 | `markUsedInBroadcast` (`src/crm/segmentos.js`:364) | Marca o segmento como usado num disparo. | a do disparo (rota de disparos) | Com autor: só pessoa. A permissão é a do disparo, conferida por quem chama. | Baixa | Antes, com autor que não era pessoa, gravava a data e quebrava em seguida. |
| 21 | `saveDraft` (`src/flow/store.js`:155) | Salva o rascunho do robô de atendimento. | administrador | Só administrador. | Baixa | Antes, quem não era pessoa quebrava antes de gravar o rascunho (mas a função criava a linha do robô do canal). |
| 22 | `publish` (`src/flow/store.js`:163) | **Publica o robô** (passa a atender os clientes). | administrador | Só administrador. | Média | Idem. |
| 23 | `unpublish` (`src/flow/store.js`:178) | **Tira o robô do ar** e zera o ponto em que cada conversa estava. | administrador | Só administrador. | ALTA | Era a única das quatro que gravava com qualquer autor. |
| 24 | `restoreVersion` (`src/flow/store.js`:194) | Volta o rascunho para uma versão antiga. | administrador | Só administrador. | Baixa |  |
| 25 | `createVehicle` (`src/frota/store.js`:281) | Cadastra veículo. | "Frota: editar" | Só pessoa com "Frota: editar". | Média |  |
| 26 | `updateVehicle` (`src/frota/store.js`:297) | Altera veículo (situação, unidade, placa, cliente reservado). | "Frota: editar" | Só pessoa com "Frota: editar" (as duas operações que chamam já exigiam). | Média |  |
| 27 | `importVehicles` (`src/frota/store.js`:536) | Importa a planilha da frota (cria e altera carros em lote). | "Frota: editar" | Só pessoa com "Frota: editar". | Média |  |
| 28 | `addService` (`src/frota/store.js`:369) | Registra manutenção no carro (pode mudar a situação do carro). | "Frota: editar" | Com autor: só pessoa. A permissão é a de quem chama (a rota da Frota ou a conclusão da OS, que exige a permissão da Manutenção). | Baixa |  |
| 29 | `updateService` (`src/frota/store.js`:384) | Altera manutenção. | "Frota: editar" | Só pessoa com "Frota: editar". | Baixa |  |
| 30 | `startUse` (`src/frota/store.js`:415) | **Registra a saída do carro** (com quem está, km, valor) e muda a situação para "locado". | a da operação que chama (saída pela Frota, contrato master) | Com autor: só pessoa. A permissão é a de quem chama (Frota ou Fleet). | Média | Não tem rota própria: é chamada pela saída com reserva (`src/frota/checkout.js`) e pelo contrato master. |
| 31 | `endUse` (`src/frota/store.js`:452) | **Registra a devolução do carro** (km, valor da locação) e devolve o carro a "disponível". | "Frota: editar" | Com autor: só pessoa. A permissão é a de quem chama (a rota da Frota ou o contrato master, que exige a do Fleet). | Média |  |
| 32 | `createFine` (`src/frota/multas.js`:167) | Registra multa (liga ao cliente que estava com o carro). | "Frota: editar" | Só pessoa com "Frota: editar". | Baixa |  |
| 33 | `updateFine` (`src/frota/multas.js`:199) | Altera multa (valor, situação, condutor). | "Frota: editar" | Só pessoa com "Frota: editar". | Baixa |  |
| 34 | `askCustomer` (`src/frota/multas.js`:231) | Abre solicitação e avisa o cliente da multa pelo WhatsApp. | "Frota: editar" | Só pessoa com "Frota: editar". | Média |  |
| 35 | `createInspection` (`src/frota/vistoria.js`:242) | Registra vistoria (checklist e fotos). | "Frota: editar" | Só pessoa com "Frota: editar". | Baixa |  |
| 36 | `addPhotos` (`src/frota/vistoria.js`:271) | Acrescenta fotos à vistoria. | "Frota: editar" | Só pessoa com "Frota: editar". | Baixa |  |
| 37 | `sendToCustomer` (`src/frota/vistoria.js`:393) | Manda a vistoria e as fotos ao cliente pelo WhatsApp. | "Frota: editar" | Só pessoa com "Frota: editar". | Média |  |
| 38 | `createDrafts` (`src/frota/p170-base.js`:289) | **Gera rascunhos financeiros** (contas a pagar/receber a conferir) de compra, nota, OS, sinistro, alienação ou venda de carro. | a da operação que chama | Com autor: só pessoa (igual a `discardOrigin`, frente 228). A permissão é a da operação que chama. | ALTA |  |
| 39 | `addFile` (`src/frota/p170-base.js`:375) | Anexa arquivo a nota de entrada, multa, alienação etc. | a da operação que chama | Com autor: só pessoa. A permissão é a da operação que chama. | Baixa |  |
| 40 | `marcarSituacao` (`src/frota/situacao-patrimonial.js`:26) | Põe o carro em "À venda", "Roubado" ou "Perda total". | a da operação que chama (sinistro, desmobilização) | Com autor: só pessoa. A permissão é a da operação que chama. | Média | **Continua na lista**: o autor vai dentro de um objeto de opções e a varredura do teste 210-d não o entrega (igual a `desfazerSituacao`, frente 228). |
| 41 | `importOne` (`src/licitacoes/pncp.js`:88) | Importa uma licitação do PNCP (cria a licitação). | "Licitações: editar" | Só pessoa com "Licitações: editar". | Baixa |  |
| 42 | `createBid` (`src/licitacoes/store.js`:307) | Cria licitação. | "Licitações: editar" | Só pessoa com "Licitações: editar". | Baixa |  |
| 43 | `updateBid` (`src/licitacoes/store.js`:318) | Altera licitação (situação, nosso preço). | "Licitações: editar" | Só pessoa com "Licitações: editar". | Média |  |
| 44 | `createContract` (`src/licitacoes/store.js`:402) | **Cria contrato público** (valor, vigência). | "Licitações: editar" | Só pessoa com "Licitações: editar". | ALTA |  |
| 45 | `updateContract` (`src/licitacoes/store.js`:421) | **Altera contrato público** (valor mensal, vigência, situação). | "Licitações: editar" | Só pessoa com "Licitações: editar". | ALTA |  |
| 46 | `addEvent` (`src/licitacoes/store.js`:435) | **Registra aditivo ou reajuste** do contrato (muda vigência e valor). | "Licitações: editar" | Só pessoa com "Licitações: editar". | ALTA |  |
| 47 | `addInvoice` (`src/licitacoes/store.js`:461) | **Lança nota** do contrato. | "Licitações: editar" | Só pessoa com "Licitações: editar". | ALTA |  |
| 48 | `updateInvoice` (`src/licitacoes/store.js`:471) | **Altera a nota** — inclusive marcar como **paga**. | "Licitações: editar" | Só pessoa com "Licitações: editar". | ALTA |  |
| 49 | `saveCertificate` (`src/licitacoes/store.js`:509) | Cadastra ou altera certidão (com arquivo). | "Licitações: editar" | Só pessoa com "Licitações: editar". | Baixa |  |
| 50 | `addRequirement` (`src/licitacoes/tender.js`:267) | Acrescenta item à lista de habilitação. | "Licitações: editar" | Só pessoa com "Licitações: editar". | Baixa |  |
| 51 | `updateRequirement` (`src/licitacoes/tender.js`:281) | Altera item de habilitação. | "Licitações: editar" | Só pessoa com "Licitações: editar". | Baixa |  |
| 52 | `removeRequirement` (`src/licitacoes/tender.js`:293) | Apaga item de habilitação. | "Licitações: editar" | Só pessoa com "Licitações: editar". | Baixa |  |
| 53 | `addDefaultChecklist` (`src/licitacoes/tender.js`:301) | Acrescenta a lista padrão de habilitação. | "Licitações: editar" | Só pessoa com "Licitações: editar". | Baixa |  |
| 54 | `addCost` (`src/licitacoes/tender.js`:390) | Acrescenta custo à composição de preço. | "Licitações: editar" | Só pessoa com "Licitações: editar". | Média |  |
| 55 | `updateCost` (`src/licitacoes/tender.js`:404) | Altera custo da composição. | "Licitações: editar" | Só pessoa com "Licitações: editar". | Média |  |
| 56 | `removeCost` (`src/licitacoes/tender.js`:419) | Apaga custo da composição. | "Licitações: editar" | Só pessoa com "Licitações: editar". | Média |  |
| 57 | `applyComposition` (`src/licitacoes/tender.js`:427) | **Aplica o preço calculado** como o nosso preço na licitação. | "Licitações: editar" | Só pessoa com "Licitações: editar". | ALTA |  |
| 58 | `addCommitment` (`src/licitacoes/tender.js`:505) | **Lança empenho** do contrato. | "Licitações: editar" | Só pessoa com "Licitações: editar". | ALTA |  |
| 59 | `updateCommitment` (`src/licitacoes/tender.js`:518) | **Altera empenho** (valor, anulação). | "Licitações: editar" | Só pessoa com "Licitações: editar". | ALTA |  |
| 60 | `addMeasurement` (`src/licitacoes/tender.js`:541) | **Lança medição** do contrato (valor bruto). | "Licitações: editar" | Só pessoa com "Licitações: editar". | ALTA |  |
| 61 | `updateMeasurement` (`src/licitacoes/tender.js`:562) | **Altera medição** (valor, glosa, situação: enviada, atestada). | "Licitações: editar" | Só pessoa com "Licitações: editar". | ALTA |  |
| 62 | `invoiceFromMeasurement` (`src/licitacoes/tender.js`:593) | **Gera a nota** a partir da medição atestada. | "Licitações: editar" | Só pessoa com "Licitações: editar". | ALTA |  |
| 63 | `staffCreateRequest` (`src/portal/store.js`:568) | Abre solicitação em nome do cliente ou fornecedor (pode avisar pelo WhatsApp). | "Solicitações: atender" | Com autor: só pessoa. A permissão é a de quem chama (Solicitações, ou a Frota ao avisar da multa). | Média |  |
| 64 | `staffMessage` (`src/portal/store.js`:806) | Responde a solicitação (mensagem ao cliente ou nota interna, com anexos). | "Solicitações: atender" | Com autor: só pessoa. A permissão é a de quem chama (Solicitações, ou a Assistência 24h ao anotar o chamado). | Média | Antes, quem não era pessoa quebrava antes de gravar. |
| 65 | `updateRequest` (`src/portal/store.js`:759) | Altera a solicitação (situação, responsável). | "Solicitações: atender" | Com autor: só pessoa. A permissão é a de quem chama. | Baixa | Idem. |
| 66 | `regenerateKey` (`src/portal/store.js`:839) | Gera nova chave de acompanhamento (a anterior deixa de valer) e manda ao cliente. | "Solicitações: atender" | Só pessoa com "Solicitações: atender". | Média | Antes, quem não era pessoa trocava a chave e quebrava em seguida. |
| 67 | `linkCustomer` (`src/portal/store.js`:851) | Liga a solicitação ao cadastro do cliente (cria o cadastro se não existir). | "Solicitações: atender" + "editar clientes" | Só pessoa com as duas permissões. | Média |  |
| 68 | `updateSupplier` (`src/portal/store.js`:895) | Altera o cadastro do fornecedor (aprovar ou bloquear continua exigindo "aprovar fornecedores", conferido pela rota). | "Solicitações: atender" | Só pessoa com "Solicitações: atender". | Média |  |
| 69 | `staffSetAccountActive` (`src/portal/accounts.js`:760) | **Bloqueia ou libera a conta** de um cliente/fornecedor no portal (derruba as sessões). | "Solicitações: atender" | Só pessoa com "Solicitações: atender". | Média | Antes, quem não era pessoa gravava e quebrava em seguida. |
| 70 | `staffEnsureFolder` (`src/portal/accounts.js`:732) | Cria a pasta de documentos do cliente/fornecedor no Dropbox. | "Solicitações: atender" | Só pessoa com "Solicitações: atender". | Baixa |  |
| 71 | `approveAccess` (`src/portal/acesso.js`:346) | **Libera pedido de acesso ao portal**: troca o WhatsApp/e-mail do cadastro pelo informado e avisa a pessoa. | administrador | Só administrador (ou superadministrador), como a rota. | ALTA |  |
| 72 | `rejectAccess` (`src/portal/acesso.js`:365) | Recusa pedido de acesso ao portal e avisa a pessoa. | administrador | Só administrador (ou superadministrador). | Média |  |
| 73 | `importRows` (`src/portal/importar.js`:213) | Importa a listagem de clientes ou fornecedores (cria e atualiza cadastros em lote). | administrador | Com autor: só pessoa. A rota entrega só o número da pessoa (sem a ficha), por isso "administrador" continua conferido na rota. | Média | Frente 230: a rota passou a entregar a ficha e a função exige administrador (ou superadministrador) por dentro — `docs/ACESSO-CHAMADAS-230.md`. |
| 74 | `importXlsx` (`src/portal/importar.js`:224) | O mesmo, a partir do arquivo da planilha. | administrador | Idem, antes de abrir a planilha. | Média | Frente 230: a rota passou a entregar a ficha e a função exige administrador (ou superadministrador) por dentro — `docs/ACESSO-CHAMADAS-230.md`. |
| 75 | `closingPayment` (`src/locavia-187.js`:320) | **Devolve** cliente, valor líquido e formas de pagamento de um fechamento de locação. | sessão de pessoa (a função já exigia "ver reservas") | Só **pessoa** com "ver reservas" (o Lion passava por ter essa permissão para cotar) — a mesma regra de `closingsWithPayment` (frente 228). | Média |  |

## A — as 23 que já conferiam por dentro, depois da validação

| # | Função (arquivo:linha) | O que grava ou devolve | Onde confere o autor |
|---|---|---|---|
| 76 | `cleanConfig` (`src/bi.js`:879) | Confere e devolve a configuração de um relatório salvo (não lê nem grava dado). | Linha 880. Depois de achar o relatório, exige uma das permissões do módulo dele (`visibleDef`, que recusa quem não tem). |
| 77 | `runConfig` (`src/bi.js`:919) | Roda um relatório salvo e devolve as linhas. | Linha 921. Chama `runReport` (`src/orcamento.js`), que exige pessoa com "Relatórios: ver" e a permissão do módulo do relatório. |
| 78 | `addFile` (`src/compras.js`:1253) | Anexa arquivo à requisição de compra. | Linha 1255. Logo depois de achar a requisição: só pessoa (o comprador, ou quem abriu a requisição enquanto aberta). |
| 79 | `cancel` (`src/compras.js`:1230) | Cancela ou encerra a requisição de compra. | Linha 1232. Logo depois de achar a requisição: só pessoa (o comprador, ou quem abriu a requisição enquanto aberta). |
| 80 | `setLines` (`src/compras.js`:949) | Troca os itens da requisição. | Linha 951. Logo depois de achar a requisição: só pessoa (o comprador, ou quem abriu a requisição enquanto aberta). |
| 81 | `submit` (`src/compras.js`:1077) | Envia a requisição para aprovação. | Linha 1079. Logo depois de achar a requisição: só pessoa (o comprador, ou quem abriu a requisição enquanto aberta). |
| 82 | `updatePurchase` (`src/compras.js`:927) | Altera a requisição (título, unidade, fornecedor). | Linha 929. Logo depois de achar a requisição: só pessoa (o comprador, ou quem abriu a requisição enquanto aberta). |
| 83 | `saveFromMessage` (`src/crm/documents.js`:112) | Guarda como documento do cliente um arquivo recebido numa conversa. | Linha 118. Depois de achar o arquivo, chama `saveDocument`, que exige "editar clientes" (o Lion não tem). |
| 84 | `saveAux` (`src/crm/pessoas-locavia.js`:249) | Cria ou altera um item das tabelas auxiliares do cadastro (origem, ramo, motivo de bloqueio). | Linha 254. Depois de saber qual é a tabela: exige "editar clientes" (ou "analisar crédito", para motivo de bloqueio). |
| 85 | `addExpense` (`src/fin-despesas.js`:621) | Lança despesa no cartão da empresa. | Linha 623. Depois de achar o cartão: só pessoa — o financeiro ou o portador do cartão. |
| 86 | `updateExpense` (`src/fin-despesas.js`:644) | Altera despesa do cartão. | Linha 647. Idem. |
| 87 | `invoiceDetail` (`src/fin-despesas.js`:598) | Devolve a fatura do cartão com as despesas. | Linha 600. Depois de achar a fatura: só pessoa — o portador ou quem vê o Financeiro. |
| 88 | `addChild` (`src/fleet-master/store.js`:816) | Inclui item, pessoa, placa ou pagamento no contrato master. | Linha 819. Depois de conferir o tipo do item: só pessoa com "Fleet: editar". |
| 89 | `updateChild` (`src/fleet-master/store.js`:839) | Altera um desses itens. | Linha 842. Depois de conferir o tipo do item: só pessoa com "Fleet: editar". |
| 90 | `removeChild` (`src/fleet-master/store.js`:862) | Remove um desses itens. | Linha 865. Depois de conferir o tipo do item: só pessoa com "Fleet: editar". |
| 91 | `setMasterStatus` (`src/fleet-master/store.js`:752) | Muda a situação do contrato master (inclusive cancelar e liquidar). | Linha 756. Depois de conferir a situação pedida: só pessoa com "Fleet: encerrar" (situação final) ou "Fleet: editar". |
| 92 | `decideOffer` (`src/frota/desmobilizacao.js`:376) | Aceita, recusa ou retira uma proposta de compra do carro. | Linha 385. Depois de achar a proposta: aceitar exige pessoa com "Frota: vender/baixar"; recusar ou retirar, pessoa com "Frota: editar" (linhas seguintes). |
| 93 | `concludeAction` (`src/governanca.js`:756) | Conclui uma ação do plano de ação. | Linha 758. Depois de achar a ação: só pessoa — o responsável ou quem gerencia a governança. |
| 94 | `followAction` (`src/governanca.js`:745) | Registra acompanhamento de uma ação. | Linha 747. Idem. |
| 95 | `originOf` (`src/migracao-locavia.js`:878) | Devolve os dados de origem (sistema antigo) de um registro. | Linha 882. Depois de achar o registro: `canSeeTarget` exige pessoa com a permissão do módulo do registro (ou "Migração: ver"). |
| 96 | `cancelCollective` (`src/rh-gestao.js`:859) | Cancela férias coletivas. | Linha 861. Depois de achar o registro: pessoa que aprova férias (se já confirmadas) ou que gerencia o RH. |
| 97 | `getReview` (`src/rh-gestao.js`:355) | Devolve uma avaliação de desempenho. | Linha 355. Depois de achar a avaliação: só pessoa com papel nela (avaliado, avaliador, RH). |
| 98 | `cancelLeave` (`src/rh.js`:1032) | Cancela férias ou afastamento. | Linha 1035. Depois de achar o registro: pessoa que aprova férias (se já aprovadas) ou que gerencia o RH. |

Prova com dados válidos: `test/229-a-acesso.test.js` chama 14 destas (Compras, Fleet, tabelas auxiliares, origem da
migração, plano de ação, relatório salvo) como Lion, rotina, gateway, portal e autor vazio, com o registro existindo:
todas recusam sem gravar. As outras 9 (despesas do cartão, proposta de compra do carro, RH, documento a partir da
conversa, configuração de relatório) foram conferidas pela leitura do código, nas linhas citadas.

## B — os 12 auxiliares e ganchos internos

| # | Função (arquivo:linha) | O que faz | Por que fica como está |
|---|---|---|---|
| 99 | `commercialUnits` (`src/bi.js`:195) | A lista de unidades que o relatório pode usar (ou "todas"). | Auxiliar de filtro: não devolve dado. A permissão é conferida por quem monta o relatório. |
| 100 | `recordUnitFor` (`src/core/escopo.js`:248) | O número da unidade a gravar num registro, conferido contra as unidades da pessoa. | Auxiliar: só valida a unidade; não lê nem grava registro. |
| 101 | `vehicleUnitFor` (`src/core/escopo.js`:178) | O mesmo, para a unidade do carro. | Idem. |
| 102 | `audit` (`src/core/tenancy.js`:53) | Grava uma linha na trilha de auditoria ("quem fez o quê"). | É o próprio registro de quem fez: precisa aceitar Lion, rotina, gateway e portal para a trilha dizer a verdade (teste 210-d, item 3: "audit: registro"). |
| 103 | `eticaRoutes` (`src/etica.js`:265) | Monta as rotas do canal de ética. | Não é função de negócio: o parâmetro chamado `actor` é a função que lê a pessoa da sessão. Cada rota confere por dentro. |
| 104 | `govAvisosRoutes` (`src/governanca-avisos.js`:199) | Monta as rotas dos avisos da governança. | Idem. |
| 105 | `pauseAI` (`src/lion/estado.js`:39) | Pausa a IA numa conversa. | O parâmetro `actor` aqui é só o NOME de quem pausou (texto para a nota da conversa), não um autor. Quem chama é a rota da conversa (pessoa com sessão) e o conector MCP. |
| 106 | `resumeAI` (`src/lion/estado.js`:52) | Retoma a IA numa conversa. | Idem. |
| 107 | `uid` (`src/locavia-187.js`:68) | O número da pessoa. | Auxiliar: não lê nem grava. |
| 108 | `who` (`src/locavia-187.js`:69) | O "quem fez" para a auditoria. | Idem. |
| 109 | `unidadesDoRelatorio` (`src/orcamento.js`:784) | A lista de unidades que o relatório pode usar. | Auxiliar de filtro (o mesmo de `commercialUnits`). |
| 110 | `resvEvent` (`src/rent/locacoes.js`:399) | Grava no histórico do pedido uma linha do que acabou de ser feito (fechamento, troca). | Gancho interno: só é chamado por operações que já exigiram pessoa com a permissão (fechar locação, troca de categoria). Com autor que não é pessoa ele quebra antes de gravar (precisa do número da pessoa). |

## C — as 7 em que o Lion passa por regra registrada

| # | Função (arquivo:linha) | O que o Lion recebe ou faz | Onde está a regra |
|---|---|---|---|
| 111 | `quote` (`src/lion/reservations.js`:205) | Calcula a cotação (não grava). | Exige "criar pedido de reserva" na primeira linha. `LION_ALLOWED` em `src/core/permissions.js` (o Lion só tem "ver reservas", "criar pedido de reserva" e "ver clientes"); teste 210-d, item 1 e item 3 ("resv.quote: cotação"). |
| 112 | `createRequest` (`src/lion/reservations.js`:277) | Abre o pedido de reserva — que uma pessoa aprova depois. | Exige "criar pedido de reserva" na primeira linha. `LION_ALLOWED` em `src/core/permissions.js` (o Lion só tem "ver reservas", "criar pedido de reserva" e "ver clientes"); teste 210-d, item 1 e item 3 ("resv.createRequest: abre o pedido de reserva (que uma pessoa aprova)"). |
| 113 | `updateProposal` (`src/lion/reservations.js`:319) | Altera a proposta de um pedido ainda não aprovado. | Exige "criar pedido de reserva" na primeira linha; o Lion é recusado se a proposta já foi aprovada (a própria função diz). `LION_ALLOWED` em `src/core/permissions.js` (o Lion só tem "ver reservas", "criar pedido de reserva" e "ver clientes"); teste 210-d, item 1. O código do Lion não chama esta função hoje. |
| 114 | `listDrivers` (`src/locavia-186.js`:281) | Condutores de UM cliente (nome, CPF, CNH, telefone). | Exige "ver clientes" na primeira linha. `LION_ALLOWED` em `src/core/permissions.js` (o Lion só tem "ver reservas", "criar pedido de reserva" e "ver clientes"); teste 210-d, item 1. É a consulta de um cadastro, não a lista inteira (essa — `peopleReport` — a frente 228 fechou). O código do Lion não chama esta função hoje. **Fica para o dono decidir** (abaixo). |
| 115 | `listLookups` (`src/locavia-186.js`:147) | Nomes de uma tabela de apoio das reservas (origens, motivos). | Exige "ver reservas" na primeira linha. `LION_ALLOWED` em `src/core/permissions.js` (o Lion só tem "ver reservas", "criar pedido de reserva" e "ver clientes"); teste 210-d, item 1. Não tem dado de cliente nem de dinheiro. |
| 116 | `reservationExtra` (`src/locavia-186.js`:197) | Origem, voucher e avisos de feriado de UM pedido de reserva. | Exige "ver reservas" na primeira linha. `LION_ALLOWED` em `src/core/permissions.js` (o Lion só tem "ver reservas", "criar pedido de reserva" e "ver clientes"); teste 210-d, item 1. Não tem dado de cliente nem valor. |
| 117 | `staffCustomerPortal` (`src/portal/portais.js`:651) | Situação do acesso de UM cliente ao portal (conta ativa, último acesso, perfis, placas ligadas). | Exige "ver clientes" na primeira linha. `LION_ALLOWED` em `src/core/permissions.js` (o Lion só tem "ver reservas", "criar pedido de reserva" e "ver clientes"); teste 210-d, item 1. O código do Lion não chama esta função hoje. **Fica para o dono decidir** (abaixo). |

Nas sete, rotina, gateway, cliente do link, portal, automação, fluxo e autor vazio **são recusados** na primeira linha.

## O que NÃO foi mudado, e por quê

1. **`createEntry` e `updateEntry` (lançamento financeiro) não exigem "Financeiro: editar" da pessoa.** Outros
   módulos criam lançamentos em 26 pontos do código (fechar locação, concluir OS, receber compra, faturar),
   cada operação com a sua permissão. Exigir a do Financeiro ali impediria quem hoje fecha uma locação sem ser do
   Financeiro. A função passou a recusar quem não é pessoa nem rotina registrada; a permissão da pessoa continua na
   rota e na operação que chama.
2. **As funções chamadas por mais de uma operação** (`startUse`, `endUse`, `addService`, `createDrafts`, `addFile`,
   `marcarSituacao`, `staffCreateRequest`, `staffMessage`, `updateRequest`,
   `markUsedInBroadcast`, `importRows`, `importXlsx`) exigem só que o autor seja pessoa, pelo mesmo motivo.
3. **`listDrivers` e `staffCustomerPortal` (conclusão C)** devolvem dado de um cliente (CPF e CNH dos condutores; situação
   do acesso ao portal) e o Lion passa por ter "ver clientes". É permissão registrada do Lion, e a consulta é de um
   cadastro só; o código do Lion não chama nenhuma das duas. Fechar também estas é decisão do dono (como as seis
   leituras da conclusão B da frente 228).
4. **`pauseAI` e `resumeAI`** não recebem autor (recebem o nome de quem pausou); quem confere é a rota da conversa.
5. **Três arquivos de teste antigos** usavam um autor abreviado (sem dizer que era administrador) para publicar o robô e
   para liberar pedido de acesso ao portal — coisas que a rota só deixa o administrador fazer. O autor desses testes
   passou a dizer "administrador" (`test/manutencao.test.js`, `test/robot.test.js`, `test/portal-empresa.test.js`).
   Nenhuma asserção foi mudada.
6. **O que a rota confere além da permissão continua só na rota**: funcionário restrito às suas unidades não usa acordos,
   régua nem importações da empresa toda; a carteira de clientes de cada vendedor; o limite de carros do plano na
   importação da frota. Nada disso foi copiado para dentro das funções.

## Como conferir

```
node --test test/229-a-acesso.test.js                  # as 75 da conclusão D com dados válidos: recusas sem gravar; quem já podia consegue o mesmo
node --test test/210-d-lion-automacoes.test.js         # a varredura e a lista fechada (93 funções)
```

A lista fechada só perdeu linhas (73); nenhuma foi acrescentada nem mudou de situação. As conferências novas usam
`src/core/autor-229.js`.
