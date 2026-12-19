# 📊 Orçamento e BI

Missão M17. O módulo fica no botão **📊 Orçamento e BI** da barra lateral, que só aparece para quem tem permissão do Orçamento ou dos Relatórios. Código: `src/orcamento.js` (migração `055_orcamento_bi`). Tela: `public/orcamento.js`. Testes: `test/orcamento-bi.test.js`.

A janela tem quatro abas: **📋 Orçamento** (versões), **⚖️ Orçado × realizado**, **🏷️ Centros de custo** e **📈 Relatórios**.

A frente **SAL BI** acrescentou três abas — **🎯 Indicadores** (comparativo período × período), **🏁 Metas** e **🧩 Relatórios salvos** (construtor e envio agendado por e-mail/WhatsApp) — e os relatórios "Indicadores da locadora" (`kpi_*`) no hub: ver **docs/BI.md**.

**O Lion (IA) não vê, não monta e não aprova nada** do orçamento nem dos relatórios. A aprovação é sempre de uma pessoa.

## Regras que não mudam

- **Nada é apagado.** Centro de custo que não serve mais é desativado; rascunho de orçamento que não serve é descartado (fica guardado, com motivo); a versão aprovada que foi revista fica como "substituída".
- **Versão aprovada fica travada.** Não se altera linha, nome, nem se descarta. Para mudar, usa-se **Revisar**, que cria uma nova versão (rascunho) com as mesmas linhas.
- **Valores em centavos, sempre positivos.** Se a linha é receita ou despesa, quem diz é o tipo da categoria gerencial (`fin_categories`, 💰 Contas e caixa › Categorias).
- **Nada é inventado.** O realizado e os relatórios só leem o que já está no sistema.
- Tudo é auditado (`audit_log`, ações `orcamento.*` e `relatorios.exportado`).

## Permissões

| Permissão | O que libera | Coluna em Ajustes › Usuários |
|---|---|---|
| `orcamento.ver` | Ver as versões, o orçado × realizado (valores somados), os centros de custo e exportar orçamento e comparativo | **Orçamento (ver)** |
| `orcamento.editar` | Criar versões (em branco, do realizado do ano anterior ± % ou copiando outra), alterar linhas de rascunho, importar planilha, revisar versão aprovada, descartar rascunho, cadastrar e alterar centros de custo | **Orçamento (editar)** |
| `orcamento.aprovar` | Aprovar uma versão em rascunho | **Aprova orçamento** |
| `relatorios.ver` | Abrir o hub de Relatórios e exportar. Cada relatório exige **também** a permissão do próprio módulo (tabela abaixo) | **Relatórios** |

- As quatro são **só de pessoas** (`HUMAN_ONLY`). O administrador tem todas; o atendente comum, nenhuma.
- **Lista das movimentações (drill-down)**: na base caixa exige também `financeiro.ver`; na base competência, `contabil.ver`. A própria base competência exige `contabil.ver`.
- Quem cria a versão pode aprová-la se também tiver `orcamento.aprovar` (não há regra de "quatro olhos"; ver *Decisões para o dono*).

## Centros de custo

- Cadastro por empresa do sistema: **código** (único, não muda depois de criado), **nome**, **centro-mãe** (hierarquia livre, sem ciclo), **unidade/filial** opcional (`units`, Ajustes › 🏢 Empresas e unidades), observação e situação (ativo/desativado). Só se desativa um centro depois de desativar os de baixo.
- **Ligação com o caixa:** a movimentação de caixa (M08) já tinha o campo de texto **"Centro de custo"**. O orçado × realizado liga esse texto ao centro cadastrado pelo **código** ou pelo **nome**, sem diferença de maiúsculas e acentos (`frota-cgb`, `FROTA-CGB` e `Frota Cuiabá` dão no mesmo centro). Texto que não corresponde a nenhum centro conta como "sem centro de custo" (e aparece no drill-down).
- **Nenhuma coluna nova** foi criada nas tabelas do Financeiro (`fin_movements`, `fin_entries`): os fluxos existentes não mudaram. Cobrança/pagamento do Financeiro (`fin_entries`) não tem categoria nem centro de custo; o realizado vem das movimentações de caixa (a baixa com conta cria a movimentação, com a placa no campo de centro de custo quando não se informa outro).

## Orçamento anual (versões)

- **Escopo:** ano + CNPJ do grupo (opcional; em branco = grupo todo). Cada escopo tem versões numeradas (v1, v2...).
- **Situações:** `rascunho` → `aprovado`; `aprovado` → `substituído` (quando uma revisão é aprovada); `rascunho` → `descartado`.
- **Linhas:** mês (1 a 12) × categoria gerencial × centro de custo opcional. Na tela, uma linha por categoria/centro com os 12 meses; "valor anual" divide por 12 (o resto vai para dezembro).
- **Como nasce uma versão:**
  - **em branco**;
  - **do realizado do ano anterior (caixa) ± %**: soma as movimentações das contas (sem transferências) por categoria e mês do ano anterior e aplica o ajuste. Opcionalmente separa por centro de custo. Realizado líquido negativo (estornos/devoluções) não vira linha. Movimentação sem categoria não entra;
  - **copiando outra versão ± %**.
- **Aprovação:** só quem tem `orcamento.aprovar`. A tela mostra receitas, despesas e resultado e envia o **total visto**; se o orçamento mudou depois de aberto, a aprovação é recusada (`TOTAL_DIVERGENTE`). Orçamento vazio não se aprova. Ao aprovar, a aprovada anterior do mesmo ano/CNPJ vira **substituída**. Registra quem, quando e o total.
- **Revisar:** a partir de uma versão aprovada (ou substituída), cria uma nova versão em rascunho com as mesmas linhas. A aprovada continua valendo até a revisão ser aprovada.
- **Planilha:** exporta em **XLSX** ou **CSV** e importa (XLSX ou CSV) no mesmo layout:

  `categoria_id; categoria; tipo; centro_custo; jan; fev; mar; abr; mai; jun; jul; ago; set; out; nov; dez; total`

  Na importação, a categoria é procurada pelo **id** ou pelo **nome** ("Manutenção › Peças" ou "Peças"), o centro de custo pelo **código**; valores em reais (`1.234,56` ou `1234.56`). Primeiro a tela **confere** (nada é gravado); com qualquer erro nada é gravado. Só as linhas presentes na planilha mudam; as outras ficam como estão. Só em rascunho.

## Orçado × realizado

- **Base (selecionável):**
  - **Caixa** (padrão): movimentações das contas no ano da versão (`fin_movements`). Transferências entre contas não entram; o **estorno** entra com o sinal inverso e anula o original. Se a versão tem CNPJ, só contam as contas desse CNPJ. Receita = valor que entrou; despesa = valor que saiu (devolução numa categoria de despesa reduz a despesa).
  - **Competência:** partidas **lançadas** da Contabilidade (M15) nas contas de resultado (receita, custo, despesa), ligadas às categorias pelo **de-para** "categoria → conta" (📒 Contabilidade › Gerar do Financeiro). Conta usada por mais de uma categoria vai para a categoria orçada (ou a de menor número) e a tela avisa. Conta de resultado sem categoria aparece como "sem categoria no de-para". A contabilidade não tem centro de custo: na competência tudo fica sem centro.
- **Rateio (103, docs/FIN-GESTAO.md):** movimentação rateada entre centros de custo entra pelas **partes** (cada uma no seu centro e categoria), nunca também pelo valor inteiro; o estorno anula parte por parte. Despesas da equipe e faturas do cartão já chegam rateadas pelos gastos; a parte "a devolver" de um adiantamento e a devolução não contam.
- **Atribuição:** cada valor realizado vai para a **linha orçada mais próxima** — a própria categoria ou a categoria-mãe (ex.: "Peças" conta em "Manutenção" se só "Manutenção" foi orçada); o mesmo vale para o centro de custo (um centro filho conta no centro-mãe orçado). O que não tem linha aparece como **"não orçado"**. Movimentação sem categoria aparece como "Sem categoria (entradas/saídas)".
- **Variação** = realizado − orçado, em R$ e em % sobre o orçado (sem orçado, o % fica em branco). No **mês de referência** e no **acumulado do ano** (janeiro até o mês de referência), mais o orçado do ano inteiro.
- **Estouro (destacado em vermelho):** despesa acima do orçado ou receita abaixo do orçado.
- **Filtros:** versão, base, mês de referência, tipo (receitas/despesas) e centro de custo (inclui os centros abaixo dele).
- **Gráfico SVG** (sem biblioteca externa): barras orçado × realizado por mês (despesas, ou receitas no filtro "só receitas"); realizado acima do orçado em laranja.
- **Drill-down:** clicar no realizado lista as movimentações (ou partidas contábeis) que o formam.
- **Exportação** do comparativo em XLSX/CSV.

## Relatórios (hub de BI)

Aparecem só os relatórios dos módulos que a pessoa pode ver (além de `relatorios.ver`). Todos têm período (de/até; padrão: 1º de janeiro até hoje), tela com até 300 linhas, gráfico de barras SVG simples e exportação **CSV** (separador `;`, valores `1.234,56`) e **XLSX** (valores numéricos em reais; % como número).

| Relatório | Módulo / permissão exigida | Fonte |
|---|---|---|
| Faturamento por período (faturas emitidas) | `faturamento.ver` | `invoices` por data de emissão; canceladas com total zero |
| Faturamento por CNPJ e mês (emitido × recebido) | `faturamento.ver` | `invoices` |
| Contas a receber em aberto | `financeiro.ver` | `fin_entries` (cliente, em aberto, vencimento até o fim do período) |
| Contas a pagar em aberto | `financeiro.ver` | `fin_entries` (fornecedor, em aberto, vencimento até o fim do período) |
| Fluxo de caixa realizado por mês | `financeiro.ver` | `fin_movements` sem transferências |
| Movimentações de caixa do período | `financeiro.ver` | `fin_movements` (com categoria e centro de custo) |
| Rentabilidade por carro | `painel.ver` ou `financeiro.ver` (igual à tela da Frota) | `profitability()` de `src/frota/rentabilidade.js` |
| Ocupação da frota | `frota.ver` | `profitability()` (dias locados ÷ dias ativos, a partir de `fleet_uses`) |
| OS de manutenção abertas no período | `manutencao.ver` | `fleet_work_orders` |
| Compras do período | `compras.solicitar`, `compras.gerenciar`, `compras.aprovar` ou `estoque.ver` | `purchases` |
| Sinistros ocorridos no período | `sinistros.ver` | `fleet_claims` |
| Multas de trânsito | `frota.ver` | `fleet_fines` (sem CPF/CNH do condutor) |
| Combustível e pedágio por carro | `frota.ver` | `fleet_fuelings`, `fleet_tolls` (ativos) |
| RH: headcount por setor, unidade e vínculo | `rh.ver` ou `rh.gerenciar` | `hr_employees` (só contagens: ativos no fim do período, admissões e desligamentos) |
| Prazos jurídicos no período | `juridico.ver` | `legal_deadlines` |
| DRE gerencial | `contabil.ver` | `dreData()` de `src/contabilidade.js` |
| Orçado × realizado (versão aprovada) | `orcamento.ver` | versão **aprovada** do ano do início do período, base caixa, acumulado até o mês do fim |

O filtro **Empresa (CNPJ)** vale para faturamento, caixa (fluxo e movimentações), DRE e orçado × realizado; os outros relatórios ignoram.

## Painel do gestor

Cartão **"Orçamento M/AAAA: despesas × orçado"**: variação % das despesas do mês corrente (regime de caixa) contra a versão **aprovada** do ano (a do grupo todo, se houver; senão a do primeiro CNPJ cadastrado), com gasto × orçado, receitas × orçado e número de categorias acima do orçado. Só aparece quando há orçamento aprovado no ano corrente.

## API (prefixo `/api/orcamento`, login obrigatório)

| Método e caminho | O quê |
|---|---|
| `GET /meta` | categorias, centros, unidades, CNPJs e o que a pessoa pode fazer |
| `GET /resumo` | o mesmo resumo do Painel |
| `GET/POST /centros`, `PUT /centros/:id` | centros de custo (`?all=1` inclui desativados) |
| `GET/POST /versoes` | listar (`?year=`) e criar (`year`, `entity_id`, `name`, `origem` vazio/realizado/copia, `pct`, `base_id`, `por_centro`) |
| `GET/PUT /versoes/:id` | detalhe (linhas com 12 meses) e nome/observação |
| `PUT /versoes/:id/linhas` | `{ rows: [{ category_id, cost_center_id, values: [12 valores] }] }` |
| `POST /versoes/:id/aprovar` | `{ confirm_total_cents }` |
| `POST /versoes/:id/revisar`, `POST /versoes/:id/descartar` | revisão (nova versão) e descarte (`reason`) |
| `POST /versoes/:id/importar` | multipart `file` (XLSX/CSV) ou `csv`; `dry=1` só confere |
| `GET /versoes/:id/exportar.xlsx` / `.csv` | planilha da versão |
| `GET /versoes/:id/comparativo` (`.xlsx`/`.csv`) | orçado × realizado (`basis`, `month`, `kind`, `cost_center_id`) |
| `GET /versoes/:id/detalhe` | drill-down (`basis`, `category_id`, `cost_center_id`, `month` 1–12 ou `ytd` + `ate`) |
| `GET /relatorios`, `GET /relatorios/:key`, `GET /relatorios/:key/exportar.xlsx` / `.csv` | hub (`from`, `to`, `entity_id`) |

## Limites conhecidos

- Cobranças/pagamentos do Financeiro (`fin_entries`) não têm categoria nem centro de custo: a base caixa usa as movimentações das contas. Baixa **sem conta** não gera movimentação e não aparece no realizado de caixa (aparece na competência, se for contabilizada).
- A base competência depende do de-para da Contabilidade e de lançamentos lançados; sem isso, aparece tudo como "sem categoria" ou vazio (a tela avisa).
- O campo de centro de custo do caixa continua texto livre; não há lista de escolha na tela do caixa.
- Não há aprovação em alçadas (dois aprovadores) nem bloqueio de gasto acima do orçado: o orçamento só compara.
