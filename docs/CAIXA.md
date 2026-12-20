# 🏦 Contas, caixa e fluxo projetado (Financeiro)

Missão M08. Fica dentro do botão **💰 Financeiro**, nas abas **🏦 Contas e caixa**, **🔄 Conciliação**, **📈 Fluxo de caixa** e **🏷️ Categorias** (esta só para quem edita). Código: `src/caixa.js` (migração 046), tela: `public/caixa.js`, testes: `test/caixa.test.js`.

## Permissões

As mesmas do Financeiro: **`financeiro.ver`** (ver contas, movimentações, extrato e fluxo) e **`financeiro.editar`** (cadastrar contas, lançar, transferir, estornar, importar extrato, conciliar e editar categorias). As duas são só de pessoas: o **Lion (IA) nunca** vê, movimenta ou concilia dinheiro. Tudo é registrado na auditoria (`caixa.*`).

## Contas

Conta corrente, poupança, caixa (dinheiro da loja), aplicação ou cartão. Campos: nome, tipo, **CNPJ do grupo** dono da conta (opcional, de Ajustes › Empresas e unidades), banco, agência e número (texto livre, não são senhas), **saldo inicial** e a data dele, observações e ativa/inativa.

**Saldo = saldo inicial + soma das movimentações.** "Saldo hoje" conta as movimentações até hoje; se houver movimentação com data futura, a tela mostra também o saldo "com futuras". Conta inativa não recebe movimentação nova.

## Movimentações

- **Entrada/saída manual:** conta, valor, data, descrição, **categoria** e **centro de custo** (texto livre: placa, unidade, setor).
- **Transferência entre contas:** cria duas movimentações ligadas (saída na origem, entrada no destino). O total das contas não muda.
- **Nada é apagado.** **↩️ Estornar** pede o motivo, lança a movimentação inversa e marca a original como estornada; as duas ficam visíveis. Estornar uma perna de transferência estorna as duas. Se a movimentação era a baixa de uma cobrança/pagamento, a cobrança **volta a ficar em aberto**. Se estava conciliada com o extrato, a linha do extrato volta a pendente.
- Só descrição, categoria e centro de custo podem ser corrigidos. Valor, data e conta: estorne e lance de novo.

## Baixa com conta (📒 Lançamentos)

Ao clicar **✅ Recebido/Pago** em um lançamento, a janela pede a data e, se houver contas, **a conta** e a categoria. Com conta, a baixa e a movimentação (entrada para cliente, saída para fornecedor) são gravadas **na mesma transação**: ou as duas acontecem, ou nenhuma. "Só dar baixa, sem conta" funciona como antes. A API antiga (`PUT /api/financeiro/lancamentos/:id` com `status: pago`) continua igual; com `account_id` ela faz a baixa com conta.

## Extrato e conciliação

1. Baixe o extrato no internet banking em **OFX** (recomendado) ou planilha **CSV/XLSX** com o título das colunas na primeira linha: **Data**, **Descrição/Histórico** e **Valor** (ou **Crédito** e **Débito**). Linhas de saldo ("Saldo anterior", "Saldo do dia") são ignoradas.
2. Em 🔄 Conciliação escolha a conta, o arquivo e clique **🔎 Conferir** (não grava) ou **📥 Importar extrato**.
3. **Importar de novo não duplica:** no OFX vale o FITID de cada transação (único por conta); na planilha, um código feito de data, valor, descrição e ordem da repetição no arquivo.
4. Para cada linha pendente o sistema **sugere** (valor exato e data a até **3 dias**):
   - uma **movimentação** da mesma conta ainda não conciliada; ou
   - uma **cobrança de cliente** (entrada) ou **pagamento a fornecedor** (saída) em aberto, pelo vencimento. Confirmar dá a baixa com a data do extrato e lança a movimentação na conta.
5. Sem sugestão, **➕ Lançar** cria a movimentação a partir da linha (ex.: tarifa bancária) com a categoria escolhida, ou **🚫 Ignorar**. **↩️ Desfazer** volta a linha para pendente (a movimentação criada continua; estorne se for o caso).

Nada é conciliado sozinho: sempre uma pessoa confirma.

**Não existe integração direta com o banco** (buscar o extrato sozinho, Pix/boleto com baixa automática). Depende da escolha do banco/gateway e das credenciais (pendência **P-05**) e não é simulada.

## Fluxo de caixa projetado

Filtros: próximos **30, 60, 90 ou 180 dias**; agrupamento diário, semanal ou mensal (automático pelo horizonte); todas as contas ativas, uma conta ou as contas de um CNPJ; mostrar o **realizado** dos últimos 30 ou 90 dias; e "contar os vencidos como se entrassem/saíssem hoje".

- Ponto de partida: **saldo de hoje** das contas do filtro.
- Soma as **cobranças de clientes** (+) e subtrai os **pagamentos a fornecedores** (−) em aberto no 📒 Lançamentos, **pelo vencimento**, e as movimentações já lançadas com data futura.
- **Vencidos** (e lançamentos sem vencimento) ficam numa lista à parte, fora da projeção, a menos que se marque a opção de somá-los hoje.
- Cartões: saldo atual, a receber, a pagar, saldo projetado no fim, **menor saldo projetado e a data**, vencidos. Se o saldo ficar negativo, aparece o **alerta com a primeira data negativa**.
- Gráfico em SVG (sem bibliotecas): barras de entradas e saídas por período e a linha do saldo no fim de cada período, com os valores principais rotulados, dica ao passar o mouse e a tabela completa em "Ver a tabela do gráfico".
- Cobranças e pagamentos ainda não têm conta própria: com uma conta escolhida, todos entram; com um CNPJ, entram os de faturas daquele CNPJ e os sem fatura.
- Movimentações de hoje já estão no saldo atual; no período de hoje, as barras mostram só o que vence a partir de hoje.

O **Painel do gestor** mostra "Caixa: saldo das contas" com o menor saldo projetado em 30 dias (e o alerta se ficar negativo), só para quem já cadastrou contas.

## Categorias

Plano gerencial de **receitas** e **despesas**, com categoria-mãe e subcategorias. Começa com o padrão de locadora: Locação (diárias e mensalidades, franquia e avarias, taxas), Multas repassadas, Venda de veículos, Rendimentos, Manutenção (peças, mão de obra, pneus, lavagem), Combustível, Seguro, IPVA/Licenciamento, Multas de trânsito, Folha (salários, encargos, benefícios), Impostos, Aluguel, Marketing, Tarifas bancárias, Juros, Compra e financiamento de veículos e Outras. Quem edita pode criar, renomear e desativar (não se apaga: o histórico continua).

## Unidade (funcionário restrito às suas unidades)
- Cada conta pode ter uma **Unidade** (➕ Nova conta / ✏️ › Unidade; para quem não é restrito o campo é opcional). Quem não é restrito vê tudo, como antes.
- O funcionário marcado em Empresas como **"só as suas unidades"** vê só as contas das unidades dele (conta sem unidade não aparece) e, com elas, as movimentações, o extrato, a conciliação e o fluxo de caixa (que soma só as contas e as cobranças do Financeiro das unidades dele). Transferência e estorno exigem as duas contas no escopo. Abrir algo de fora responde 404; criar conta em unidade que não é dele, 403 `FORA_DA_UNIDADE`; com uma unidade só, ela vem marcada. As categorias continuam da empresa toda. Detalhes em [EMPRESAS.md](EMPRESAS.md).

## Conta do gateway (121)

- Em **Contas**, cadastre uma conta do tipo **Gateway de pagamento (Asaas)** (precisa de `financeiro.editar`; o Lion nunca cadastra). Ela representa o saldo que fica no Asaas.
- Havendo uma conta assim **ativa** (a de menor número, se houver mais de uma), cada pagamento confirmado pelo gateway vira **uma** movimentação de entrada nela, ligada ao lançamento do Financeiro:
  - baixa automática de **fatura** pela cobrança Pix/boleto/link (`docs/PAGAMENTOS.md`);
  - pagamento online de **pedido de reserva** (lançamento recebido da 119, `docs/FINANCEIRO.md`).
- O valor é o **bruto** recebido, na data informada pelo gateway. Quando o gateway informa o líquido, ele fica anotado na descrição; a **tarifa não é lançada sozinha** (lance ou concilie com o extrato do Asaas).
- **Uma vez só**: evento repetido ou reenviado não duplica (coluna `fin_movements.gateway_ref`, índice único).
- **Estorno no gateway**: entra a movimentação inversa (uma vez só) e a original fica marcada como estornada. A fatura continua paga até a pessoa estornar a baixa no Faturamento, e esse estorno não estorna de novo a movimentação. Estorno humano da baixa sem estorno no gateway devolve a entrada pela regra de sempre do Caixa.
- **Sem conta do gateway** (ou com ela inativa), tudo funciona como antes: nenhuma movimentação é criada.
- Código: `src/fin-gateway-conta.js`. Teste: `test/sobras5-gateway-conta.test.js`.

## API (`/api/caixa`)

`GET /meta` · `GET|POST /contas` · `GET|PUT /contas/:id` · `GET|POST /movimentacoes` · `PUT /movimentacoes/:id` · `POST /movimentacoes/:id/estornar` · `POST /transferencias` · `POST /baixar/:entryId` · `GET|POST /categorias` · `PUT /categorias/:id` · `POST /contas/:id/extrato` (arquivo `file`, `dry_run=1` para conferir) · `GET /extrato?account_id&status` · `POST /extrato/:id/conciliar` (`movement_id`, `fin_entry_id` ou `create: {category_id, description}`) · `POST /extrato/:id/ignorar` · `POST /extrato/:id/desfazer` · `GET /fluxo?dias&granularidade&account_id&entity_id&incluir_vencidos&passado`.

Tabelas: `fin_accounts`, `fin_movements`, `fin_categories`, `fin_statement_imports`, `fin_statement_lines`.

## Rodada 2 (103)

Cenários do fluxo (13 semanas/12 meses), regras de conciliação (sempre sugestão), rateio de movimentação entre centros de custo, adiantamentos/reembolsos da equipe e cartões corporativos: **docs/FIN-GESTAO.md**. No Caixa: `MOVEMENT_KINDS` ganhou `adiantamento`, `reembolso` e `devolucao_adiantamento`; `payEntry` chama `afterPayHooks` (rateio automático da fatura do cartão).

> Telas no padrão visual SAL (cabeçalho, indicadores, tabelas, estados vazio/erro e diálogos do padrão): ver docs/FINANCEIRO.md, seção "Telas no padrão visual SAL (frente 133)".
