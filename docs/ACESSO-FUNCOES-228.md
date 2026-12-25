# Acesso — as 55 funções que deixavam o pedido passar, uma a uma (frente 228, P-227a)

## Do que se trata

O teste `test/210-d-lion-automacoes.test.js` chama todas as funções do servidor que recebem "quem está pedindo" (o
autor) fingindo ser o Lion (a IA) e as rotinas automáticas. As que recusam por dentro ficam de fora; as que **não
recusam** — porque quem confere é a rota, que exige uma pessoa com sessão — ficam numa lista fechada:
`test/210-lion-funcoes.json`.

Essa lista tinha **172 funções** depois da frente 227. Em 117 delas a chamada do teste para num erro de validação
("validou": registro não encontrado, campo faltando). Nas outras **55** a chamada **passa**:

- 48 marcadas "passou" (a função devolveu algo sem recusar);
- 5 marcadas "condicional" (a função consultou uma permissão só de pessoa e seguiu sem recusar);
- 2 marcadas "grava" (a função gravou algo).

Esta frente abriu o código das 55, uma a uma. Para cada uma: o que devolve ou grava, se o dado é restrito e a conclusão.

## Resumo

| Conclusão | Quantas | O que quer dizer |
|---|---|---|
| **A** — auxiliar sem dado | 32 | Responde "sim/não", devolve um filtro, um rótulo ou um número de configuração. Não entrega dado de cliente, dinheiro nem arquivo. Fica como está. |
| **A2** — já confere por dentro | 7 | Não recusa com erro, mas devolve vazio (ou não faz nada) para quem não é pessoa com a permissão. Fica como está. |
| **A3** — gancho interno que grava | 1 | Só roda depois que outra função já gravou a operação principal. Fica como está, com ressalva (abaixo). |
| **B** — leitura que o Lion tem por decisão registrada | 6 | O Lion pode consultar; a decisão está escrita no código e na documentação do módulo. Rotina, gateway e os demais são recusados. Fica como está. |
| **C** — passou a conferir por dentro nesta frente | 9 | Devolvia dado restrito ou gravava sem conferir o autor. Agora confere. |
| **Total** | **55** | |

Das 9 da conclusão C, **6 saíram da lista fechada** (agora recusam o Lion por dentro): a lista caiu de 172 para **166**.
As outras 3 continuam na lista pelo motivo explicado em cada linha.

**Para quem já podia nada mudou:** a pessoa com a permissão recebe exatamente o mesmo; a chamada interna sem autor
continua igual. Prova: `test/228-a-acesso.test.js`.

## As 9 que passaram a conferir por dentro (conclusão C)

| # | Função (arquivo:linha) | O que devolve ou grava | Por que é restrito | O que mudou |
|---|---|---|---|---|
| 1 | `listOccurrences` (`src/locavia-186.js`:240; a consulta é `occQuery`, linha 217) | Relatório de ocorrências: nome do cliente, observações, motivo, quem registrou. | Dado de cliente. O Lion passava porque tem "ver reservas" (para cotar). | Só **pessoa** com "ver reservas". Saiu da lista. |
| 2 | `peopleReport` (`src/locavia-186.js`:368) | Relatório de pessoas: até 20.000 clientes (CPF/CNPJ, telefone, e-mail), condutores (CPF, CNH) ou fornecedores. | Dado pessoal em lista. O Lion passava (clientes e condutores) porque tem "ver clientes". | Só **pessoa** com a permissão que já era exigida. Saiu da lista. |
| 3 | `closingsWithPayment` (`src/locavia-187.js`:354) | Fechamentos de locação: cliente, valor líquido, forma de pagamento. | Dinheiro e cliente. O Lion passava por ter "ver reservas". | Só **pessoa** com "ver reservas". Saiu da lista. |
| 4 | `validateCoupon` (`src/marketing.js`:383) | Confere um cupom: percentual ou valor, usos, limite, código do pedido. | Regra comercial. A decisão registrada diz que o Lion só consulta os **contadores** do Marketing (`src/marketing.js`:29; `docs/MARKETING.md`, "O Lion só consulta"); mesmo assim ele passava aqui. | Só **pessoa** com "Marketing: ver". Saiu da lista. |
| 5 | `listCategories` (`src/patrimonio.js`:356) | Categorias do Patrimônio com taxas e contas contábeis. | Configuração contábil. A decisão registrada dá ao Lion a lista resumida de bens e os contadores (`docs/PATRIMONIO.md`, linha do Lion), não as categorias. | Só **pessoa** com "Patrimônio: ver". Saiu da lista. |
| 6 | `discardOrigin` (`src/frota/p170-base.js`:309) | **Grava**: marca como descartados os rascunhos financeiros de uma origem (compra, nota, alienação, venda de carro) e registra na auditoria. | Mexe em rascunho financeiro. Não conferia o autor (as seis operações que chamam conferem antes). | Com autor: só **pessoa**. A permissão é a da operação que chama (estorno da compra, da nota, reabertura da alienação, devolução da venda) e continua conferida lá. Sem autor: como antes. Saiu da lista. |
| 7 | `desfazerSituacao` (`src/frota/situacao-patrimonial.js`:36) | **Grava**: devolve o carro ao status anterior (sai de "À venda", "Roubado", "Perda total") e registra na auditoria. | Muda a situação do carro. Não conferia o autor (as duas operações que chamam — cancelar e reabrir a desmobilização — exigem pessoa com "Frota: editar"). | Com autor: só **pessoa** com "Frota: editar". Sem autor: como antes. **Continua na lista**: o autor vai dentro de um objeto de opções e a varredura do teste 210-d não chega a entregá-lo; a recusa está provada em `test/228-a-acesso.test.js`. |
| 8 | `customerForChat` (`src/crm/customers.js`:238) | **Grava**: acha ou cria o cadastro do cliente de uma conversa; devolve o cadastro. | Cria cadastro e devolve dado de cliente. Aceitava qualquer autor que não fosse pessoa. | Vale para a pessoa com "editar clientes" (já era), para a rotina do sistema (robô e atendimento da LGPD) e para o Lion pelo pedido de reserva — os três registrados em `test/210-d-lion-automacoes.test.js`, item 3 (linhas 146–149). **Gateway, cliente do link, portal, automação, fluxo e autor vazio passam a ser recusados.** Continua na lista como "grava" por causa do Lion e da rotina, que são decisão registrada. |
| 9 | `linkReservation` (`src/crm/customers.js`:551) | **Grava**: liga o pedido de reserva ao cadastro do cliente (cria o cadastro se não existir). | Idem. | A mesma conferência, antes de ler o pedido. Continua na lista: o Lion liga o pedido que ele mesmo abre (`src/lion/agent.js`:427; teste 210-d, item 3). |

## As 6 leituras que o Lion tem por decisão registrada (conclusão B)

Nas seis, rotina, gateway, cliente do link, portal e automação **são recusados** por dentro; só o Lion passa.

| # | Função (arquivo:linha) | O que o Lion recebe | Onde está a decisão |
|---|---|---|---|
| 10 | `summary` (`src/licenciamento.js`:704) | Contadores do licenciamento, só da matriz (sem dado pessoal). | `src/licenciamento.js`:28 e :684; `docs/LICENCIAMENTO.md` ("O Lion consulta só os contadores da matriz"); `test/licenciamento.test.js`:92. |
| 11 | `summary` (`src/marketing.js`:932) | Contadores do Marketing. | `src/marketing.js`:29 e :931; `docs/MARKETING.md` ("O Lion só consulta os contadores"); `test/marketing.test.js`:261. |
| 12 | `listAssets` (`src/patrimonio.js`:544) | Lista **resumida** de bens (código, descrição, categoria, unidade, situação, valores) — sem responsável, CNPJ, fornecedor nem anexos. | `src/patrimonio.js`:25; `docs/PATRIMONIO.md` (linha "Lion (IA)" da tabela de acesso); `test/patrimonio.test.js`:202. |
| 13 | `summary` (`src/patrimonio.js`:1090) | Contadores do Patrimônio. | `src/patrimonio.js`:25 e :1089; `test/patrimonio.test.js`:206. |
| 14 | `listMaterials` (`src/qualidade.js`:412) | Lista de materiais ativos, sem gabarito. | `src/qualidade.js`:23; `docs/QUALIDADE.md` (linha "Lion (IA)"); `test/qualidade.test.js`:155. |
| 15 | `summary` (`src/qualidade.js`:1088) | Indicadores (contadores) da Qualidade. | `src/qualidade.js`:23 e :1087; `test/qualidade.test.js`:158. |

Observação: nenhuma dessas seis é chamada hoje pelo código do Lion (ele só cota, abre o pedido de reserva e liga o
pedido ao cadastro — teste 210-d, item 3). A decisão registrada **permite** a consulta; se o dono preferir fechar
também estas, é decisão dele (ver "O que ficou para decidir").

## As 7 que já conferem por dentro (conclusão A2)

Não recusam com erro: devolvem vazio, nulo ou não fazem nada para quem não pode. Por isso aparecem como "passou".

| # | Função (arquivo:linha) | O que faz | Como confere |
|---|---|---|---|
| 16 | `registrarReprovacao` (`src/alcadas.js`:381) | Grava a reprovação no histórico das alçadas. | Só para pessoa: quem não é pessoa recebe `null` e nada é gravado (linha 382). A permissão é a do módulo que reprova (as 7 funções que chamam conferem antes). |
| 17 | `testarRestauracao` (`src/backup-ensaio.js`:88) — "grava" | Testa a restauração da cópia e guarda o resultado. | Pelo botão: só administrador, conferido por dentro (linha 90). Como rotina (depois do backup diário) roda sem autor, por desenho; grava só o resultado do teste. A varredura cai no caminho da rotina. |
| 18 | `customerEmailEvents` (`src/email.js`:717) | Títulos e datas dos e-mails do cliente para a ficha 360º. | Só pessoa com "E-mail: usar"; os demais recebem lista vazia (linha 718). |
| 19 | `eticaResumo` (`src/etica.js`:253) — "condicional" | Contadores do canal de ética (sem conteúdo). | Só pessoa que trata os relatos; os demais recebem `{}` (linha 254). |
| 20 | `eticaResumo` (`src/governanca.js`:959) — "condicional" | A mesma função, reexportada. | Idem. |
| 21 | `vehiclePolicyPayments` (`src/frota/apolice-pagamentos.js`:165) — "condicional" | Parcelas do seguro na ficha do carro. | Só quem vê o Financeiro; os demais recebem `null` (linha 166). O Lion não tem essa permissão. |
| 22 | `onTireMounted` (`src/ligacoes.js`:418) | Na montagem do pneu, dá saída do estoque. | Só com "Estoque: movimentar"; os demais: não faz nada (linha 421). Quem não é pessoa nunca tem essa permissão. |

## O gancho interno que grava (conclusão A3)

| # | Função (arquivo:linha) | O que faz | Por que ficou |
|---|---|---|---|
| 23 | `afterUse` (`src/frota/cadastro-locavia.js`:256) | Depois da saída ou da devolução do carro, grava hora, combustível, autorização e a linha de movimentação. | Só é chamada por `startUse` e `endUse` (`src/frota/store.js`:439 e :467) **depois** que a saída ou a devolução já foi gravada. Recusar aqui deixaria a operação pela metade. A conferência cabe a `startUse`/`endUse`, que estão entre as 117 "validou" da lista (fora deste exame — ver "O que ficou para decidir"). Aparece como "passou" porque o uso de teste não existe e a função sai sem fazer nada. |

## As 32 auxiliares sem dado (conclusão A)

| # | Função (arquivo:linha) | O que devolve | Dado restrito? |
|---|---|---|---|
| 24 | `inLevel` (`src/alcadas.js`:147) | Sim/não: a pessoa pertence ao nível de alçada. Quem não é pessoa: não. | Não. |
| 25 | `podeLiberar` (`src/core/empresa-ativa.js`:138) | Sim/não: pode liberar acesso a outra empresa. Quem não é pessoa: não. | Não. |
| 26 | `clausulaP55` (`src/core/escopo-p55.js`:17) | Um trecho de filtro por unidade. | Não. |
| 27 | `escopoP55` (`src/core/escopo-p55.js`:15) | A lista de unidades da pessoa (ou "sem filtro"). | Não. |
| 28 | `vePelaUnidadeP55` (`src/core/escopo-p55.js`:19) | Sim/não: o registro é de uma unidade da pessoa. | Não. |
| 29 | `scopeOf` (`src/core/escopo.js`:95) | A lista de unidades da pessoa; para quem não é pessoa, "sem filtro". | Não (ver a nota 1). |
| 30 | `selectableUnits` (`src/core/escopo.js`:235) | Número, nome e código das unidades ativas que o autor pode escolher. | Não é dado de pessoa nem de dinheiro: é a lista das unidades da empresa. |
| 31 | `acessoCarteira` (`src/crm/carteira-196.js`:48) | A resposta da regra da carteira: pode/não pode, e o número interno do responsável pelo cliente. | Não (só o número interno do responsável). |
| 32 | `conferirCarteira` (`src/crm/carteira-196.js`:60) | Nada; recusa a pessoa restrita que tenta alterar cliente de outra carteira (e registra a recusa). | Não. |
| 33 | `restrito` (`src/crm/carteira-196.js`:28) | Sim/não: a pessoa está restrita à própria carteira. Quem não é pessoa: não. | Não. |
| 34 | `carteiraDe` (`src/crm/carteira-197.js`:50) | O número da pessoa restrita, ou nulo. | Não. |
| 35 | `conferirPedidoNovo` (`src/crm/carteira-197.js`:142) | Nada; recusa o pedido novo para cliente de outra carteira. | Não. |
| 36 | `conferirTrocaDeCliente` (`src/crm/carteira-197.js`:165) | Nada; recusa a troca do cliente da reserva para um de outra carteira. | Não. |
| 37 | `exigirVer` (`src/crm/carteira-197.js`:79) | Nada; responde "não encontrado" à pessoa restrita. | Não. |
| 38 | `filtrarPorCliente` (`src/crm/carteira-197.js`:87) | As mesmas linhas que recebeu, sem as de cliente de outra carteira. | Não entrega nada que quem chamou já não tinha. |
| 39 | `recusarOutraCarteira` (`src/crm/carteira-197.js`:121) | Nada; recusa dizendo de quem é a carteira (e registra a recusa). | Não. |
| 40 | `restrito` (`src/crm/carteira-197.js`:36) | Sim/não (a mesma regra da linha 33). | Não. |
| 41 | `veCliente` (`src/crm/carteira-197.js`:72) | Sim/não: a pessoa vê o cliente. | Não. |
| 42 | `assertDesconto` (`src/desconto-alcada.js`:67) | A resposta da conferência de desconto. Recusa o Lion por dentro (linha 70); na varredura passa porque o desconto de teste é zero. | Não (ver a nota 2). |
| 43 | `limiteDescontoPct` (`src/desconto-alcada.js`:51) | Um percentual: o limite de desconto de quem age (para quem não é pessoa, o desconto-base da empresa). | Número de configuração. |
| 44 | `entryScope` (`src/financeiro.js`:176) | A lista de unidades da pessoa (o mesmo que a linha 29). | Não. |
| 45 | `vehicleExtras` (`src/frota/cadastro-locavia.js`:189) | Os campos do formulário do carro já validados (não lê nem grava registro). | Não. |
| 46 | `uid` (`src/frota/p170-base.js`:83) | O número da pessoa, ou nulo. | Não. |
| 47 | `who` (`src/frota/p170-base.js`:82) | O "quem fez" para a auditoria. | Não. |
| 48 | `canSeeDoc` (`src/ged/store.js`:186) | Sim/não: a pessoa pode ver o documento. Quem não é pessoa: não. | Não. |
| 49 | `meta` (`src/locavia-186.js`:732) — "condicional" | O que o autor pode fazer (sim/não por permissão) e listas fixas de opções da tela. | Não. |
| 50 | `isAdmin` (`src/locavia-187.js`:70) | Sim/não: é administrador. | Não. |
| 51 | `meta` (`src/locavia-187.js`:369) — "condicional" | O que o autor pode fazer, listas fixas de opções e as opções ligadas/desligadas da empresa. | Não. |
| 52 | `unitLabel` (`src/orcamento.js`:721) | O nome de uma unidade, "Minhas unidades" ou "Todas" (título de relatório). | Não. |
| 53 | `assetScope` (`src/patrimonio.js`:235) | A lista de unidades da pessoa (o mesmo que a linha 29). | Não. |
| 54 | `selectableUnits` (`src/rent/config.js`:148) | A mesma função da linha 30, reexportada. | Idem. |
| 55 | `discountLimit` (`src/rent/rac-locavia.js`:108) | A mesma resposta da linha 43. | Idem. |

**Nota 1 — "sem filtro" para quem não é pessoa.** `scopeOf` (e as que a repetem: `escopoP55`, `entryScope`,
`assetScope`) responde "sem filtro de unidade" quando o autor não é pessoa. Sozinha não entrega nada; por isso toda
função que lista dados precisa conferir a permissão **antes** de usar o filtro. As cinco leituras da conclusão C
usavam o filtro depois de uma permissão que o Lion tem — foi o que se corrigiu.

**Nota 2 — desconto.** `assertDesconto` recusa o Lion e, acima do desconto-base, não deixa passar quem não é pessoa
(teste 210-d, item 4). Até o desconto-base ela responde "ok" para uma rotina; isso não concede nada sozinho: quem aplica o
desconto são funções que exigem pessoa. Não foi alterado (seria mudar a regra do desconto).

## O que ficou para decidir ou examinar

1. **As 117 "validou" não foram examinadas nesta frente.** Entre elas há funções que gravam e dependem só da rota
   (por exemplo `startUse` e `endUse`, a saída e a devolução do carro em `src/frota/store.js`). O exame uma a uma fica
   como pendência.
2. **Leituras do Lion por decisão (conclusão B).** Estão registradas e testadas, mas o código do Lion não usa
   nenhuma hoje. Manter ou fechar é decisão do dono.
3. **`marcarSituacao`** (`src/frota/situacao-patrimonial.js`:25), a irmã de `desfazerSituacao`, não está entre as 55
   (cai em "validou") e não foi alterada.

## Como conferir

```
node --test test/228-a-acesso.test.js                  # as 9 da conclusão C: recusas sem gravar; quem já podia recebe o mesmo
node --test test/210-d-lion-automacoes.test.js         # a varredura e a lista fechada (166 funções)
```

A lista fechada só perdeu linhas (seis); nenhuma foi acrescentada nem mudou de situação.
