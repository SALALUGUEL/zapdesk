# SAL FINANCE — cenários, regras de conciliação, rateio, despesas da equipe e cartões (migração 103)

Código: `src/fin-gestao.js` (cenários, regras, rateio), `src/fin-despesas.js` (adiantamentos/reembolsos e cartões),
`src/fin-gestao-routes.js` (API `/api/financas`). Telas: abas **🎯 Cenários**, **🤖 Regras de conciliação**, **✂️ Rateio** e
**💳 Cartões corporativos** dentro do 💰 Financeiro (`public/fin-gestao.js`) e o botão **🧾 Despesas** no menu
(`public/despesas.js`), que aparece para todo funcionário logado. Testes: `test/finance-gestao.test.js`,
`test/finance-despesas.test.js`.

**Decisões com dinheiro são sempre de pessoas.** Tudo exige ator "funcionário": o Lion (IA) não concilia, não rateia,
não grava premissa, não pede, não aprova, não paga, não confere e não fecha fatura. Permissão nova:
`financeiro.aprovar_despesas` (HUMAN_ONLY).

## 🎯 Fluxo de caixa com cenários

- Mesma base do 📈 Fluxo de caixa (`src/caixa.js`): saldo das contas ativas, cobranças e pagamentos em aberto e
  movimentações com data futura; respeita conta, CNPJ e as unidades de quem é restrito.
- Três cenários (**base, otimista, pessimista**) com premissas por empresa: % de **inadimplência** das cobranças a
  vencer, **atraso médio** (dias) do recebimento, % de **recuperação dos vencidos** e **ajuste** % dos pagamentos.
- **Nenhum percentual padrão**: tudo começa em zero. **📊 Sugerir pelo histórico** calcula, só com as cobranças da
  própria empresa vencidas entre 365 e 90 dias atrás, a inadimplência observada (valor ainda em aberto há mais de
  90 dias ÷ valor vencido, sem canceladas) e o atraso médio das pagas (ponderado pelo valor). Exige 10 cobranças; não
  grava — a pessoa decide.
- Horizonte **13 semanas** (semanal) ou **12 meses** (mensal). Pagamentos vencidos entram no primeiro dia (prudente);
  recebíveis vencidos entram só pela % de recuperação, com o atraso contado de hoje. O que cai depois do fim do
  horizonte aparece em "fora do horizonte". **Simular sem gravar** usa as premissas digitadas.
- Gravar premissas: `financeiro.editar` (não restrito). Ver: `financeiro.ver`.

## 🤖 Conciliação por regras (sempre sugestão)

- Regra: "o texto do extrato **contém** X" (sem acento/caixa) + opcionais sentido (entrada/saída), conta e faixa de
  valor → **categoria, centro de custo, contraparte** (CPF/CNPJ ou nome) e **descrição**. Prioridade, ativar/pausar,
  contador de usos. Nada é apagado.
- Sugestões para cada linha pendente do extrato: (1) **lançar a partir da linha** com a classificação da regra;
  (2) **baixar a cobrança/pagamento em aberto da contraparte** com **tolerância de valor** (a baixa registra o valor do
  extrato; a diferença aparece) e de data; (3) **conciliar com movimentação já lançada** (valor exato) quando a
  tolerância de data da regra passa dos 3 dias do Caixa.
- **A pessoa confirma** cada linha, ou marca as linhas e confirma o lote (erro numa linha não desfaz as outras). A
  confirmação refaz a conferência e usa a conciliação do Caixa (`reconcileLine`), com auditoria
  `financeiro.conciliacao_por_regra`. Listar sugestões não grava nada.
- Criar/alterar regra: `financeiro.editar` (não restrito). Confirmar: `financeiro.editar` (restrito: só linhas das
  contas das suas unidades).

## ✂️ Rateio entre centros de custo

- Uma movimentação de caixa (entrada ou saída) dividida entre **2 a 20 partes**, cada uma com **centro de custo
  cadastrado** (📊 Orçamento e BI › Centros de custo) e, se quiser, outra categoria. Por **percentual** (soma 100,00%;
  centavos pelos maiores restos) ou por **valor** (soma = valor exato). Centro repetido é recusado.
- Transferência, estorno e movimentação estornada não se rateiam. Trocar ou remover o rateio guarda o anterior
  (`removed_at`).
- **Orçado × realizado** (base caixa), **drill-down** e o hub de **Relatórios** leem as **partes no lugar da
  movimentação inteira** — nunca as duas. O estorno de uma movimentação rateada anula parte por parte. Relatório novo
  **"Realizado por centro de custo (caixa, com rateio)"** (`centros_custo`); em "Movimentações" a coluna centro de custo
  mostra `Rateio: ADM 60% · OPER 40%`.
- Rateios automáticos (fatura do cartão, despesa da equipe) só se corrigem na origem.
- A base **competência** (Contabilidade) continua sem centro de custo.

## 🧾 Adiantamentos e reembolsos da equipe

Fluxo (`DP-AAAA-NNNN` por empresa):

| Tipo | Passos |
|---|---|
| Reembolso | rascunho (gastos com **comprovante obrigatório**) → enviar → **aprovação** → **pagamento** (encerrado) |
| Adiantamento | pedido (valor e finalidade) → **aprovação** → **pagamento** → prestação de contas (gastos com comprovante) → **aprovação** → saldo **a devolver** (devolução = entrada no Caixa) ou **a complementar** (pagamento) → encerrado |

- Qualquer funcionário pede **para si**; vê só as próprias. Quem tem `financeiro.ver` ou `financeiro.aprovar_despesas`
  (não restrito às unidades) vê todas.
- Comprovantes (PDF/JPG/PNG/WEBP até 10 MB) **cifrados** em `DATA_DIR/despesas` (AES-GCM de `src/crm/documents.js`;
  entram no backup de arquivos); abrir fica auditado.
- **Aprovação** (`financeiro.aprovar_despesas`) pela **alçada** `despesa_equipe` (`src/alcadas.js`, tipo novo):
  sem regra, quem pediu não aprova o próprio (administrador pode, marcado "autoaprovada" para a Diretoria conferir);
  com regra, 1 ou 2 etapas pela faixa de valor. Mudar itens gera nova versão (aprovações antigas não contam). O pedido e a
  prestação de contas passam pela alçada (valor pedido / total gasto). Reprovar exige motivo; a prestação reprovada
  volta para a pessoa corrigir.
- **Pagamento** (`financeiro.editar`, nunca quem pediu, salvo administrador): conta e data escolhidas → movimentação no
  Caixa (`reembolso` com a categoria/centro dos itens, rateada se houver mais de um; `adiantamento` sem categoria).
- **Prestação aprovada**: o adiantamento pago fica rateado pelos gastos (categoria/centro). Gasto menor: a parte "a
  devolver" e a devolução **não contam como despesa** no Orçado × realizado. Gasto maior: o adiantamento e o complemento
  se dividem pelos gastos e a soma por categoria fica exata.
- Pagamento estornado no Caixa aparece na solicitação ("pagamento estornado"); a prestação não é aceita.

## 💳 Cartões corporativos

- Cadastro (`financeiro.editar`, não restrito): nome, bandeira, **só os 4 últimos dígitos** (o número inteiro é
  recusado), portador (usuário), limite, dia de fechamento e de vencimento, **CNPJ do emissor**, categoria e centro
  padrão. Desativar, nunca apagar.
- Faturas por mês de referência: compra depois do dia de fechamento vai para a fatura seguinte; vencimento antes do
  fechamento cai no mês seguinte.
- **Despesas**: lançadas pelo financeiro ou pelo **portador** (botão 🧾 Despesas › Meus cartões), com comprovante
  cifrado; valor negativo = estorno/crédito; **importação OFX/CSV/XLSX** sem duplicar (compras negativas no OFX são
  invertidas). Uso acima do limite gera aviso (não bloqueia: quem limita é o banco).
- **Conferência** por outra pessoa (`financeiro.editar`; o portador não confere o próprio cartão, salvo administrador):
  conferida (exige categoria; sem comprovante, exige explicação), contestada com o emissor (exige motivo) ou volta a
  "a conferir". Tirar uma despesa exige motivo (fica registrada).
- **Fechamento** (nada "a conferir"): gera a **conta a pagar** no 📒 Lançamentos (fornecedor = CNPJ do emissor,
  `source='cartao_fatura'`, não aparece no site), com o total e o vencimento. Total zero/negativo fecha sem conta.
  **Reabrir** só enquanto a conta não foi paga (a conta em aberto é cancelada, fica no histórico).
- **Baixa da conta a pagar com conta bancária** (Lançamentos, Conciliação): a movimentação já sai **rateada por
  categoria/centro** das despesas da fatura (`afterPayHooks` em `src/caixa.js`). Pagamento parcial: sem rateio
  automático (auditado; rateie manualmente).

## API (`/api/financas`)

`GET /meta` · `GET|PUT /cenarios` · `GET /cenarios/historico` · `GET /cenarios/fluxo?horizonte=13s|12m` ·
`POST /cenarios/simular` · `GET|POST /regras` · `PUT /regras/:id` · `GET /regras/sugestoes` ·
`POST /regras/aplicar/:lineId` · `POST /regras/aplicar-lote` · `GET /rateio` · `GET|PUT /rateio/:id` ·
`POST /rateio/:id/remover` · `GET /despesas/meta|resumo|aprovar` · `GET|POST /despesas` · `GET|PUT /despesas/:id` ·
`POST /despesas/:id/itens` (multipart) · `POST /despesas/:id/itens/:item/remover` ·
`GET /despesas/:id/itens/:item/comprovante` · `POST /despesas/:id/enviar|cancelar|aprovar|reprovar|pagar|devolucao` ·
`GET|POST /cartoes` · `PUT /cartoes/:id` · `GET /cartoes/:id/faturas` · `POST /cartoes/:id/despesas` (multipart) ·
`POST /cartoes/:id/importar` · `GET /faturas/:id` · `POST /faturas/:id/fechar|reabrir` · `PUT /cartoes/despesas/:id` ·
`POST /cartoes/despesas/:id/conferir|remover` · `GET /cartoes/despesas/:id/comprovante`.

## Auditoria

`financeiro.cenarios_premissas`, `financeiro.regra_conciliacao_criada|alterada`, `financeiro.conciliacao_por_regra`
(e `caixa.conciliado`), `financeiro.rateio`, `financeiro.rateio_removido`, `despesas.solicitacao_criada|alterada`,
`despesas.item_incluido|removido`, `despesas.comprovante_aberto`, `despesas.enviada|cancelada|aprovada|reprovada|
etapa_aprovada|paga|prestacao_enviada|prestacao_aprovada|prestacao_devolvida|devolucao`, `cartoes.criado|alterado`,
`cartoes.despesa|despesa_alterada|despesa_removida|conferencia|comprovante_aberto|fatura_importada|fatura_fechada|
fatura_reaberta|pagamento_parcial`; alçadas: `alcadas.*`.

## Tabelas (103)

`fin_scenarios`, `fin_recon_rules`, `fin_movement_splits` (103_fin_gestao); `fin_expense_requests`,
`fin_expense_items`, `fin_cards`, `fin_card_invoices`, `fin_card_expenses` (103_fin_despesas). Só acréscimos.

## Fora do escopo (dependem de terceiros)

Extrato e fatura do cartão buscados automaticamente no banco (Open Finance/API), emissão de cartões virtuais,
integração com plataformas de despesas (ex.: app de cartão pré-pago) e leitura automática (OCR) dos comprovantes.

> Telas no padrão visual SAL (cabeçalho, indicadores, tabelas, estados vazio/erro e diálogos do padrão): ver docs/FINANCEIRO.md, seção "Telas no padrão visual SAL (frente 133)".
