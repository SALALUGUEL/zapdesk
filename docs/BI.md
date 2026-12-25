# 🎯 SAL BI — indicadores de locadora, metas, relatórios salvos e envio agendado

Frente **SAL BI**. Fica dentro da janela **📊 Orçamento e BI** (mesmo botão da barra lateral), em três abas novas: **🎯 Indicadores**, **🏁 Metas** e **🧩 Relatórios salvos**. Os relatórios de indicadores também aparecem no hub **📈 Relatórios** (grupo "Indicadores da locadora"), com tela, gráfico e exportação CSV/XLSX.

- Código: `src/bi.js` (migração `091_bi`, API `/api/bi`). Tela: `public/bi.js`. Testes: `test/bi-indicadores.test.js`.
- **Nada é estimado nem inventado**: todos os números saem do que já está no sistema (frota, saídas e devoluções, OS, pedidos, pagamentos, contratos e faturas). Sem dado, o número aparece vazio (—) ou zero.
- **O Lion (IA) não vê, não monta, não agenda e não altera nada daqui.** As permissões são só de pessoas.
- Nada é apagado: meta, relatório salvo e agendamento são **desativados**.

## Permissões

| Permissão | O que libera |
|---|---|
| `relatorios.ver` (já existia) | Abas Indicadores e Relatórios salvos, relatórios "Indicadores da locadora" no hub. Cada bloco/relatório exige **também** a permissão do módulo de origem (tabela abaixo) |
| `metas.gerenciar` (nova) | Cadastrar, alterar, copiar e desativar metas. Só cadastra meta de indicador que a pessoa pode ver |
| `relatorios.agendar` (nova) | Agendar, alterar, desligar e "enviar agora" os envios de relatórios salvos |

As duas novas são `HUMAN_ONLY`. O administrador tem todas. Para dar a outra pessoa: aba **🧩 Relatórios salvos › 👥 Quem pode** (só o administrador vê), que grava pelo mesmo cadastro de permissões de Ajustes › Usuários.

**Funcionário restrito às suas unidades** (M07): vê só a frota, o comercial (108) e o faturamento/clientes/inadimplência (113) das unidades dele, além das metas de unidade. Registro sem unidade não aparece para ele. Unidade fora do escopo responde 404.

## Indicadores da locadora (hub 📈 Relatórios)

| Relatório (chave) | O que mostra | Permissão do módulo |
|---|---|---|
| `kpi_ocupacao_categoria` | Por categoria do carro: carros, carro-dias na frota, dias locados, dias em oficina, **ocupação**, **ocupação sem oficina**, receita, **diária média**, **RevPAC**, km, custo operacional, **custo por km**, resultado; linha Total | Painel executivo ou Financeiro: ver |
| `kpi_ocupacao_unidade` | O mesmo por unidade (a do cadastro do carro) | Painel executivo ou Financeiro: ver |
| `kpi_ocupacao_mensal` | O mesmo mês a mês (até 36 meses) | Painel executivo ou Financeiro: ver |
| `kpi_tempo_parado` | Por carro (sem vendidos/inativos): última devolução, **parado há N dias**, dias locados, em oficina, **ociosos** e % de ociosidade | Frota: ver |
| `kpi_funil` | **Funil comercial** por canal/vendedor: pedidos (cotações registradas) → aprovados → confirmados (pagos) → contratos emitidos → aceitos/assinados, perdidos, conversões e valores | Painel executivo: ver |
| `kpi_clientes_mensal` | Por mês: clientes faturados, **novos × recorrentes**, % de recorrência, faturado, ticket por cliente | Faturamento: ver |
| `kpi_clientes` | Por cliente (CPF/CNPJ das faturas): primeira/última fatura, faturado no período, faturas e meses com fatura na história, **faturado na história (LTV realizado)**, ticket médio | Faturamento: ver |
| `kpi_inadimplencia` | Por mês de vencimento: faturas vencidas, valor vencido, pago, em aberto, **% de inadimplência** | Faturamento: ver |

Como cada número é calculado:

- **Ocupação** = dias locados ÷ carro-dias na frota no período. Locação e carro substituto (🚗 Frota › com quem está o carro), dias distintos — a mesma base de 🚗 Frota › Rentabilidade (`src/frota/rentabilidade.js`). Carro entra na frota pela data de compra (ou do cadastro).
- **Ocupação sem oficina** = dias locados ÷ (carro-dias − dias em oficina). Dias em oficina = OS de manutenção não canceladas, do início da execução (ou abertura) até a conclusão (ou hoje).
- **Diária média** = receita ÷ dias locados. **RevPAC** (receita por carro disponível) = receita ÷ carro-dias na frota. Receita = valor da locação lançado na saída (rateado pelos dias do período) + contas a receber com a placa.
- **Custo operacional** = manutenção feita + peças do estoque + combustível pago pela empresa + pedágios + pagamentos a fornecedores com a placa. **Custo por km** = custo operacional ÷ km rodados nas devoluções do período.
- **Parado há** = dias desde a última devolução (ou desde a compra/cadastro) para carro disponível ou reservado sem saída em aberto. **Ociosos** = carro-dias − locados − em oficina.
- **Funil**: pedidos criados no período, com a situação de hoje. Vendedor = quem criou o pedido; Site e Lion aparecem como canais. Perdidos = rejeitados, cancelados ou expirados.
- **Clientes**: chave = CPF/CNPJ das faturas não canceladas. Novo = primeira fatura de toda a história caiu no período; recorrente = já tinha fatura antes.
- **Inadimplência** = valor em aberto ÷ valor das faturas (não canceladas) com vencimento no período e até ontem. Fatura paga depois do vencimento conta como paga.

## 🎯 Indicadores (comparativo período × período)

Filtros: datas (padrão: do dia 1º até hoje), unidade (frota, comercial e — desde a 113 — faturamento) e empresa/CNPJ (só faturamento). Compara com:

- **Período anterior**: se o período começa no dia 1º e fica dentro de um mês, o mês anterior até o mesmo dia (1 a 18/12 × 1 a 18/11); senão, o mesmo número de dias logo antes.
- **Mesmo período do ano anterior** (29/02 vira 28/02).

Blocos: **Frota** (frota média, ocupação, ocupação sem oficina, carro-dias em oficina e ociosos; com Painel ou Financeiro também receita, diária média, RevPAC e custo por km), **Comercial** (pedidos, confirmados, conversões, contratos, valor confirmado) e **Faturamento e clientes** (faturado, recebido, ticket por fatura, clientes, novos, recorrência, faturado por cliente, inadimplência). Variação em %; verde = melhor, vermelho = pior (para oficina, ociosidade, custo por km e inadimplência, menor é melhor). Exporta **⬇️ Excel / CSV** (auditado: `bi.indicadores_exportados`).

## 🏁 Metas

- Por **mês**, **indicador** e **escopo**:

| Indicador | Unidade | Escopos | Realizado (fonte) | Permissão para ver |
|---|---|---|---|---|
| Faturamento emitido | R$ | empresa, CNPJ, unidade (113) | faturas não canceladas pela data de emissão; unidade = a da fatura ou a do carro da placa | Faturamento: ver |
| Receita das reservas | R$ | empresa, vendedor | pagamentos `pago`/`conciliado` pela data do pagamento; vendedor = quem criou o pedido | Painel executivo |
| Reservas confirmadas | quantidade | empresa, vendedor | pedidos com pagamento confirmado no mês | Painel executivo |
| Contratos emitidos | quantidade | empresa, CNPJ, vendedor | contratos não cancelados pela data de emissão; vendedor = quem emitiu | Painel executivo ou Contratos: ver |
| Ocupação da frota | % | empresa, unidade | igual ao relatório de ocupação | Frota: ver |
| Receita da frota | R$ | empresa, unidade | igual ao relatório de ocupação | Painel executivo ou Financeiro |

- Mostra meta, realizado, **% atingido** (com barra), **ritmo** (projeção do mês corrente mantendo a média diária até hoje; não vale para ocupação) e a situação: Atingida, No ritmo, Abaixo do ritmo, Não atingida ou Ainda não começou.
- Uma meta ativa por mês × indicador × escopo (`META_REPETIDA`). **📋 Copiar do mês anterior** copia as ativas que ainda não existem no mês escolhido.
- **Quem é vendedor vê as próprias metas** (escopo vendedor = ele mesmo), mesmo sem permissão de relatórios. Os demais veem as metas dos indicadores que podem ver.
- Auditado: `bi.meta_criada`, `bi.meta_alterada`, `bi.meta_desativada`, `bi.metas_copiadas`.

## 🧩 Relatórios salvos (construtor)

- **➕ Montar relatório**: escolhe um relatório do hub (qualquer um que a pessoa pode ver), as **colunas**, até **5 filtros** (texto: contém/igual/diferente; número, R$, % e data: igual, diferente, maior, menor, maior ou igual, menor ou igual — dinheiro em reais, % de 0 a 100), a **ordenação**, o **limite de linhas**, o **período** (mês atual, mês anterior, últimos 7/30/90 dias, ano atual, ano anterior ou datas fixas) e a empresa. **👁️ Prévia** antes de salvar.
- **Compartilhar**: outras pessoas que podem ver o relatório do hub também veem o salvo. Só o dono (ou o administrador) altera.
- Ao abrir ou exportar, as **permissões são conferidas de novo** (relatorios.ver + a do módulo). Exportação CSV/XLSX auditada (`relatorios.exportado`).

## ⏰ Envio agendado (e-mail / WhatsApp)

- Sobre um relatório salvo: **diário**, **semanal** (dia da semana) ou **mensal** (dia 1 a 28), na hora escolhida (6h às 22h, Cuiabá); canais **e-mail** e/ou **WhatsApp**; destinatários = pessoas da empresa.
- **Só pessoas autorizadas**: ao salvar, cada destinatário precisa poder ver o relatório (relatorios.ver + permissão do módulo); senão é recusado. **Na hora do envio** o relatório é gerado **com as permissões de cada destinatário**; quem perdeu a permissão não recebe (fica `sem_permissao`).
- **Canais existentes**: e-mail = SMTP de Ajustes › Portal do site (`src/core/mailer.js`); WhatsApp = o mesmo remetente dos avisos automáticos (`src/avisos.js`), respeitando quem pediu para não receber. Contato: WhatsApp do cadastro do usuário (Ajustes › Usuários) ou, se vazio, o do RH com aviso ligado; e-mail do cadastro no RH.
- **Conteúdo**: nome, período, número de linhas e totais; nos relatórios só com números agregados (frota, funil, mensais, DRE, orçado × realizado...) também as 5 primeiras linhas. Relatórios com CPF/CNPJ de cliente levam **só os totais**. O detalhe fica no sistema.
- **Sem canal, nada é enviado** e o registro fica `sem_canal` (nunca "enviado"). Cada pessoa × canal × dia é gravado antes de enviar: **não envia duas vezes**. Se o servidor estava fora na hora, envia mais tarde no mesmo dia. Ritmo no WhatsApp: 3 s entre mensagens, até 30 por rodada.
- **Anexo no WhatsApp (.xlsx ou .pdf)** (opção do agendamento, desligada por padrão; desde a 113): depois do texto, o WhatsApp leva também um arquivo com as **linhas que aquela pessoa pode ver** (gerado com as permissões dela). Excel = a mesma planilha do e-mail; PDF = texto simples (título, período e uma linha por registro, até 500; gerador sem biblioteca nova `src/ged/pdf.js`). Envio pelo `sendFile` do mesmo remetente dos avisos automáticos (o que já manda o anexo da cobrança). Se o arquivo não puder ser gerado, passar de 10 MB, o remetente não enviar arquivo ou o envio do arquivo falhar, **o texto vai do mesmo jeito** e o registro fica `enviado` com a nota (ex.: "anexo não enviado: …"), para não repetir o texto. Sem a opção, o envio é exatamente o de antes. Atenção: relatórios com CPF/CNPJ de cliente também vão no arquivo (como no Excel do e-mail) — escolha os destinatários com cuidado. Desde a 116, o texto e o arquivo do relatório **não entram no histórico de conversas** do atendimento (como o código da 2FA): quem atende o número da pessoa não tem, necessariamente, permissão para ver o relatório.
- **Anexar Excel (.xlsx) no e-mail** (opção do agendamento, desligada por padrão; desde a 106): o e-mail leva também a planilha do relatório salvo com as **linhas que aquela pessoa pode ver** (gerada com as permissões dela, como o texto). Nome do arquivo: `<relatório>_<de>_<até>.xlsx`. Esta opção vale só para o e-mail (o WhatsApp tem a sua: "Anexo no WhatsApp", 113). Se a planilha não puder ser gerada, o texto vai do mesmo jeito. O e-mail aceita até 5 anexos e 10 MB no total (`src/core/mailer.js`, campo `attachments` opcional: quem não o usa manda o mesmo e-mail de antes).
- O servidor confere a cada 5 minutos. **Enviar agora** manda a rodada fora do horário (quem agenda). Histórico dos últimos envios na tabela.
- Auditado: `bi.envio_agendado`, `bi.envio_alterado`, `bi.envio_desligado`, `bi.envio_manual`.

## 🏬 BI por unidade (rodada 2, 108)

- Funil comercial, indicadores comerciais e contratos filtram pela **unidade efetiva**: do pedido =
  `COALESCE(unit_id, pickup_unit_id)` (`RESV_UNIT_SQL`) e do contrato = `COALESCE(k.unit_id, r.unit_id, r.pickup_unit_id)`
  (`CONTRACT_UNIT_SQL`), ambos de `src/rent/config.js`. No funil por unidade, o contrato só conta se a unidade do
  **contrato** também estiver no filtro.
- Sem unidade escolhida e sem funcionário restrito, as consultas ficam **exatamente como antes**.
- Funcionário restrito às suas unidades passa a ver o bloco Comercial **só das suas unidades** (antes ficava oculto);
  pedido/contrato sem unidade não aparece para ele. Faturamento e clientes continuam do grupo todo (ocultos para ele).
- Relatórios novos no hub: `kpi_funil_unidade` (funil por unidade do pedido) e `kpi_contratos_unidade` (contratos
  emitidos, aceitos, cancelados, valor e ticket por unidade). O hub ganhou o filtro **Unidade** (o restrito só vê as dele).
- Metas por unidade também para `contratos`, `reservas_confirmadas` e `receita_reservas`.
- Testes: `test/core-bi-unidade.test.js`.

## 🏬 Faturamento e clientes por unidade (rodada 3, 113)

- **Unidade da fatura** = `invoices.unit_id` (072) ou, sem ela, a unidade do carro da placa — a mesma regra do
  Faturamento (`src/faturamento.js`). Expressão `INVOICE_UNIT_SQL` em `src/bi.js`. Sem tabela nova.
- Filtram pela unidade: bloco **Faturamento e clientes** do comparativo, `kpi_clientes_mensal`, `kpi_clientes`,
  `kpi_inadimplencia` e a meta **Faturamento emitido** com escopo unidade.
- Com o filtro, "cliente novo", "história" e "LTV" contam **só as faturas dessas unidades** (o cliente que já comprou em
  Cuiabá é novo em Várzea Grande).
- **Sem unidade escolhida e sem funcionário restrito, as respostas são idênticas às de antes.**
- Funcionário restrito: o bloco Faturamento volta a aparecer, só com as faturas das suas unidades (fatura sem unidade e
  sem carro com unidade não aparece para ele).
- Relatório novo no hub: `kpi_faturamento_unidade` (Faturamento: ver) — por unidade: faturas emitidas, faturado, ticket,
  clientes faturados, novos, recebido (pagas no período), vencido no período, em aberto e % de inadimplência; linhas
  "Sem unidade" e Total (no Total cada cliente conta uma vez).
- Testes: `test/bi-accounting-r3.test.js`.

## API (prefixo `/api/bi`, login obrigatório)

| Método e caminho | O quê |
|---|---|
| `GET /meta` | indicadores de meta que a pessoa vê, escopos, períodos, unidades (do escopo), CNPJs, pessoas (permissões só para o administrador) |
| `GET /indicadores` (`.xlsx`/`.csv`) | comparativo (`from`, `to`, `unit_id`, `entity_id`) |
| `GET/POST /metas`, `PUT /metas/:id`, `POST /metas/copiar` | metas (`month=AAAA-MM`, `all=1` inclui desativadas) |
| `GET/POST /salvos`, `PUT /salvos/:id`, `GET /salvos/:id`, `POST /salvos/previa`, `GET /salvos/:id/exportar.xlsx` / `.csv` | relatórios salvos |
| `GET/POST /agendamentos`, `PUT /agendamentos/:id`, `POST /agendamentos/:id/enviar` | envio agendado |

Os relatórios `kpi_*` usam as rotas do hub: `GET /api/orcamento/relatorios/kpi_funil?from=&to=` etc.

## Limites conhecidos

- Fatura sem unidade e sem placa de carro com unidade só aparece sem o filtro de unidade (e não aparece para o restrito).
- "Cotação" = pedido de reserva registrado; cotação feita só na conversa, sem pedido, não entra no funil.
- Custo por km depende dos km lançados na saída e na devolução; a receita da frota depende do valor da locação lançado na saída ou da conta a receber com a placa.
- O PDF do WhatsApp agendado é texto simples (sem tabela gráfica) e mostra até 500 linhas; o Excel leva todas. Testes dos anexos: `test/docs-bi-rodada2.test.js` (e-mail) e `test/bi-accounting-r3.test.js` (WhatsApp).

## 📐 Padrão de relatório e gráficos SVG (frente 131)

Toda tela de relatório segue o mesmo desenho: **cabeçalho padrão** (título, período, empresa, unidade e critérios sempre
visíveis) → filtros numa linha `.ds-toolbar` → indicadores `.ds-kpis` → gráfico → tabela `.ds-table` com detalhe →
exportação com o **mesmo cabeçalho de critérios**.

- **`public/ds-chart.js`** (sem biblioteca externa): `dsChart(el, { tipo: 'barras'|'linha'|'rosca', rotulos, series: [{ nome, valores, cor?, tipo?: 'linha' }], formato: 'brl'|'reais'|'pct'|'fracao'|'int'|'num', horizontal, empilhado, marcador, esmaecer, destaque, aoClicar })`.
  Barras verticais/horizontais (agrupadas ou empilhadas, com linha sobreposta no **mesmo eixo** — nunca dois eixos),
  linhas multi-série e rosca. Eixo com passos "redondos" e valores pt-BR (R$ 1,2 mil, 12,5%), tooltip ao passar o mouse,
  tocar ou focar pelo teclado (todas as séries do ponto), legenda, **"Ver os números do gráfico"** (tabela acessível),
  modo escuro e redesenho ao mudar a largura. `dsChartSlot(cfg)` devolve um contêiner para templates de texto.
- **Cores**: paleta categórica SAL (vermelho SAL, azul, verde-água, amarelo, violeta, verde, rosa), validada para
  daltonismo (ΔE ≥ 8 entre vizinhas) e contraste no modo escuro; cor fixa por significado (entradas/receitas azul,
  saídas/despesas vermelho SAL, resultado/saldo verde-água). Estilos em `public/css/relatorios.css`.
- **`dsRelatorioHead(el, { titulo, periodo, empresa, unidade, criterios })`** e `dsRelatorioCriterios(cfg)` (as mesmas
  linhas para exportar). **`dsCsv(nome, { cabecalho, colunas, linhas })`** baixa CSV (;) com o cabeçalho, com BOM e
  proteção contra fórmula (como o servidor).
- **Exportação com cabeçalho no servidor**: `?cabecalho=1` nas exportações do hub (`/api/orcamento/relatorios/:key/exportar.csv|xlsx`),
  do orçado × realizado (`/api/orcamento/versoes/:id/comparativo.csv|xlsx`), dos indicadores (`/api/bi/indicadores.csv|xlsx`)
  e do painel da diretoria (`/api/diretoria/exportar.csv|xlsx`) põe antes da tabela: Relatório, Período, Empresa,
  Unidade, critérios da tela, Gerado em (Cuiabá) e Gerado por. **Sem o parâmetro o arquivo é idêntico ao de antes**
  (integrações e planilhas existentes não mudam). As telas já pedem com o cabeçalho. Nenhuma rota nova; as permissões
  são as mesmas.
- **Telas padronizadas**: hub 📈 Relatórios (indicadores da linha "Total" quando o relatório tem uma; nos relatórios de
  lançamentos/meses, soma das colunas em R$; relatório mensal com R$ vira barras agrupadas + linha do resultado; toque
  na linha abre o detalhe com todas as colunas), ⚖️ Orçado × realizado (barras orçado × realizado com destaque do mês
  acima/abaixo do orçado; o valor realizado continua abrindo as movimentações), 🎯 Indicadores, 💰 Fluxo de caixa
  (barras de entradas/saídas + linha do saldo, "hoje" marcado, realizado esmaecido; toque numa barra lista os
  vencimentos daquele período; CSV com cabeçalho), 🎯 Cenários (linhas por cenário) e 🏛️ Painel da diretoria
  (indicadores `.ds-kpi`, rosca do faturado por CNPJ, aging e ocupação por unidade em barras).
- **Barras horizontais em tela estreita (frente 228).** O eixo de valores mostra só as marcas que cabem lado a lado
  (`marcasQueCabem`, sempre a partir do zero): no celular os rótulos encostavam ("R$ 20 mil R$ 40 mil"). A escala e os
  números não mudam. Com valor negativo numa série só, o gráfico reserva lugar à esquerda para o valor escrito na ponta
  da barra (antes ele caía em cima do nome da categoria). Teste: `test/228-b-grafico.test.js`.
- Testes: `test/bi-ds-chart.test.js` (funções puras do gráfico em node, sem DOM) e `test/bi-relatorio-cabecalho.test.js`.

## 📑 SAL BI r2 — DRE mês a mês, TCO, aging a pagar, PDF e favoritos (frente 139)

Três relatórios novos no hub **📈 Relatórios** (mesmo padrão da 131: cabeçalho de critérios, indicadores, gráfico SVG,
tabela com detalhe ao tocar na linha, exportação CSV/Excel com `?cabecalho=1`). Código: `src/bi-gerencial.js`
(migração `139_bi_favoritos`), PDF em `src/bi-pdf.js`. Testes: `test/bi-r2-139.test.js`.

| Relatório (chave) | O que mostra | Permissão |
|---|---|---|
| `dre_mensal` | **DRE gerencial comparativo mês a mês**: uma coluna por mês (até 24), **Total** e **% da receita**; grupos Receitas, (−) Custos, (−) Despesas com as contas analíticas, = Resultado bruto e = Resultado do período. Indicadores: receitas, custos + despesas, resultado, margem. Gráfico: receitas × custos + despesas por mês, resultado em linha | Contabilidade: ver |
| `tco_frota` | **TCO por carro na vida toda** (da compra ou do cadastro até hoje ou a venda): compra, valor residual, depreciação, manutenção e pneus, multas não cobradas, combustível e pedágios, fornecedores com a placa, custo fixo mensal, custos de operação, **TCO**, receita, resultado, TCO por km, "falta informar"; linha Total | Painel executivo ou Financeiro: ver **e** Frota: ver |
| `aging_pagar` | **Aging de contas a pagar** em aberto por faixa: a vencer, 1–30, 31–60, 61–90, mais de 90 dias, **por fornecedor e unidade**; total em aberto, vencido, lançamentos, maior atraso; linha Total. Gráfico por faixa | Financeiro: ver |

Regras (nada inventado, nada reclassificado):

- **DRE mês a mês** = o DRE do módulo Contabilidade (`dreData`) mês a mês: só lançamentos **lançados**, sem o
  encerramento, classificação do plano de contas (tipo receita/custo/despesa). Mais de 24 meses → erro claro.
  "Empresa" filtra pelo CNPJ do lançamento; "Unidade" pela unidade do lançamento (lançamento sem unidade só entra sem o filtro).
- **TCO** = exatamente o quadro 💰 Custo total de propriedade da ficha do carro (`tco()` de `src/frota/desmobilizacao.js`):
  depreciação (compra − venda, ou − valor de mercado **informado com a fonte**) + custos de operação da Rentabilidade.
  Carro sem valor de compra ou de mercado fica com TCO vazio (—) e a coluna "Falta informar" diz o quê.
  **Seguro e IPVA/licenciamento (149, P-57)** vêm dos documentos do carro (`fleet_vehicle_docs`: seguro, IPVA e CRLV com
  valor, não cancelados), rateados pela vigência (apólice anual ÷ 12 por mês; IPVA/licenciamento nos 12 meses do
  exercício; sem vigência, no mês da data do documento) e **já estão nos custos de operação** — as colunas "Seguro
  (documentos do carro)" e "IPVA e licenciamento (documentos do carro)" mostram essa parte (não são mais informativas).
  **150 (P-64):** a coluna "Seguro (documentos do carro)" inclui também a **parte do carro nas apólices** de 🛡️ Sinistros e
  seguros (prêmio dividido automaticamente entre os carros cobertos, dia a dia — docs/FROTA.md › "Apólice coletiva dividida
  entre os carros"); documento de seguro ligado à apólice não soma e a conta a pagar do prêmio nunca é custo do carro.
  O "custo fixo mensal" é parcela, rastreador e outros; conta a pagar ligada ao documento não soma de novo. "Multas pagas pela empresa" = multas marcadas "não cobrar" (custo real da
  empresa; a multa repassada ao cliente não é custo). O período escolhido não se aplica (vida toda); Empresa não se aplica.
- **Aging a pagar**: saldo em aberto (`amount − received`), situação de hoje, atraso contado até a data final (ou hoje,
  se a data final for futura). Sem vencimento = "A vencer". Unidade = a do lançamento ou a do carro da placa (072).
  Empresa (CNPJ) não se aplica (a conta a pagar não guarda o CNPJ pagador). O aging com encargos continua em 💰 Financeiro › Cobrança.
- **Funcionário restrito às suas unidades**: DRE só com lançamentos das suas unidades, TCO só dos carros das suas
  unidades, aging só dos lançamentos das suas unidades (sem unidade não aparece). Unidade fora do escopo → 404.
- Sem dado o valor fica vazio (—): na exportação, dinheiro sem valor sai vazio (antes saía 0,00).

### 🖨️ PDF do relatório da tela

Botão **🖨️ PDF** em qualquer relatório do hub: `GET /api/orcamento/relatorios/:key/exportar.pdf` (mesmos filtros).
Gerado no servidor **sem biblioteca nova** (o projeto já tinha o gerador mínimo `src/ged/pdf.js`; o de tabela é
`src/bi-pdf.js`, que usa as mesmas larguras da Helvetica/WinAnsi): A4 deitado, **cabeçalho de critérios sempre**
(relatório, período, empresa, unidade, critérios do relatório, gerado em/por), observação do relatório, tabela com
cabeçalho repetido em cada página (rótulo em até 2 linhas), números à direita, linha Total e linhas "=" em negrito,
rodapé "página N de T". Abre no navegador (`inline`). Se não couber a 6 pt, as últimas colunas saem do PDF e ele
avisa quais (estão no Excel e no CSV); o TCO escolhe as colunas principais (`pdf_columns`). Mesmas permissões do
relatório; auditado (`relatorios.exportado`, formato `pdf`). Emoji e símbolos fora da WinAnsi são trocados (− → -, › → >).

### ⭐ Favoritos do hub (reaproveitam os Relatórios salvos)

- **☆ Favoritar** (no relatório aberto) guarda o relatório **com os filtros da tela** (empresa, unidade e período) como um
  **Relatório salvo** da pessoa marcado com estrela (`bi_saved_reports.favorite`, migração 139). Se as datas forem um
  período pronto (mês atual, ano atual, últimos 30 dias…), o favorito acompanha o calendário; senão guarda as datas.
- Os favoritos aparecem no topo do hub (**⭐ Favoritos**); tocar abre o relatório com os filtros. **✕** tira a estrela
  (o relatório continua em 🧩 Relatórios salvos). O mesmo relatório com os mesmos filtros não duplica.
- Favorito é pessoal (só o dono vê e tira). Só aparece se a pessoa ainda pode ver o relatório. O Lion não usa.
- Relatórios salvos passam a guardar a **unidade** (opcional; fora do escopo do restrito → 404) e o envio agendado roda com ela.
- Auditado: `bi.relatorio_favoritado`, `bi.relatorio_desfavoritado`.
- API (`/api/relatorios`, login): `GET /favoritos`, `POST /favoritos` (`report_key`, `name?`, `from`, `to`, `entity_id?`, `unit_id?`), `POST /favoritos/:id/remover`.

## 🔒 Escopo de unidade em todos os relatórios do hub (frente 195, P-193a e P-193b)

Antes da 195, os relatórios **básicos** do hub (faturamento, contas a receber/pagar, caixa, frota, OS, compras,
sinistros, multas, combustível, RH e DRE) liam a empresa toda mesmo para o funcionário **restrito às suas unidades**
(`src/core/escopo.js`). Agora `runReport` (`src/orcamento.js`) entrega a cada relatório `p.units`
(`unidadesDoRelatorio`): `null` = sem filtro (administrador e não restritos, **exatamente como antes**); lista = só
essas unidades (as do restrito ∩ a unidade escolhida ∩ a regional). Registro **sem unidade não aparece** para o
restrito. Vale igual na tela, no CSV, no Excel, no PDF, no favorito, no relatório salvo e no envio agendado (todos
passam por `runReport`).

| Relatório | Unidade do registro (mesma regra do módulo de origem) |
|---|---|
| `faturamento`, `faturamento_cnpj` | a da fatura ou, sem ela, a do carro da placa (`INVOICE_UNIT_SQL`, 072) |
| `contas_receber`, `contas_pagar` | a do lançamento ou, sem ela, a do carro da placa (`ENTRY_UNIT_SQL`, 072) |
| `fluxo_caixa`, `movimentacoes`, `centros_custo` | a da conta bancária/caixa da movimentação (072) |
| `rentabilidade`, `ocupacao` | a do carro (`profitability` com `only` e `units`, como em 🚗 Frota › Rentabilidade) |
| `os_manutencao`, `sinistros`, `multas`, `combustivel` | a do carro (`vehicle_id` ou, sem ele, o carro da placa) |
| `compras` | a da compra ou, sem ela, a do local de entrega (072) |
| `rh_headcount` | a do colaborador (050) |
| `dre` | a do lançamento contábil (108) — soma das unidades, como no `dre_mensal` |
| `kpi_*`, `dre_mensal`, `tco_frota`, `aging_pagar` | já filtravam (108, 113, 139) |
| `prazos_juridicos`, `orcado_realizado`, `precificacao` | **sem unidade** (`semUnidade: true`): dado só da empresa |

**Relatório sem unidade:** o restrito não recebe o consolidado. A resposta é `403 FORA_DA_UNIDADE` com a mensagem
`O relatório "…" é da empresa toda; seu acesso é restrito à(s) unidade(s): X.` Na lista (`GET /api/orcamento/relatorios`)
esses relatórios vêm com `empresa_toda: true` e, para o restrito, `bloqueado: "<mensagem>"`. O **comparativo orçado ×
realizado** do módulo Orçamento (`/versoes/:id/comparativo`, `.csv/.xlsx` e `/detalhe`) segue a mesma regra.

**Filtros Unidade e Regional:** passam a valer em todos os relatórios que têm unidade (antes só nos `kpi_*`, DRE mês a
mês, TCO e aging). Unidade fora do escopo do restrito → 404.

**Favorito e relatório salvo guardam a regional (P-193b):** `config.regional` (id). `POST /api/bi/salvos`,
`PUT /api/bi/salvos/:id` e `POST /api/relatorios/favoritos` aceitam `regional` (inválida → 400; inexistente, inativa ou de
outra empresa → 404; vazio tira). Ao rodar, a regional só **estreita** o escopo de quem roda. Regional desativada depois:
o relatório salvo responde 404 "Regional não encontrada" (nunca "todas" por engano).

**Envio agendado:** roda com o escopo de unidade (o de hoje) de **quem agendou** (`bi_schedules.created_by`), cruzado
com o de cada destinatário (`comLimiteDeUnidades` em `src/core/escopo.js`): ninguém recebe unidade que o agendador não
vê, nem unidade que ele próprio não vê. Relatório sem unidade não vai para destinatário restrito nem por agendamento
de quem é restrito (`sem_permissao`, com o motivo gravado em `bi_schedule_runs.error`).

Testes: `test/195-relatorios-escopo.test.js` (servidor real, relatório por relatório, exportações, salvo, favorito) e
`test/195-bi-agendado-escopo.test.js` (envio agendado).

## Rentabilidade com a unidade de quem pede (frente 203)

`fleetList` recebe as unidades de quem pede e devolve `adiantamento_clientes_cents`; com carros filtrados e sem unidades, o adiantamento não entra (nunca o total da empresa). Detalhes: `docs/FRENTE-203.md`, seção 4.

## Inadimplência com títulos migrados (frente 214, P-209i)

O indicador **Inadimplência** do painel de indicadores (e o relatório `kpi_inadimplencia`) passou a somar, às faturas
emitidas na plataforma, os **títulos migrados**: contas a receber de clientes que vieram do sistema anterior e ficam no
Financeiro sem fatura aqui (`fin_entries` com origem de migração — `ORIGENS_MIGRADAS` em `src/bi.js`).

- Conta (a mesma de antes, com mais títulos): **em aberto ÷ valor que venceu no período, até ontem**. Título pago depois
  do vencimento conta como pago.
- `overdueStats` devolve o total e as duas partes (`so_faturas`, `migrados`); `overdueExplain` escreve a conta com os
  valores, e a tela mostra essa frase embaixo do indicador (`nota`).
- O relatório ganhou três colunas no fim (migrados vencidos, migrados em aberto, quantidade); as sete primeiras não mudaram.
- Com o filtro de **empresa (CNPJ)** os migrados ficam de fora — o título migrado não guarda o CNPJ emissor — e a frase
  diz isso. O escopo de unidade vale para as duas partes.

**Diferença que continua para a Diretoria** (não foi unificada: qual conta vale é decisão do dono, P-207j):

| | Indicadores (BI) | Diretoria |
|---|---|---|
| Pergunta | Do que venceu no período, quanto continua em aberto? | Do que está em aberto hoje, quanto já venceu? |
| Conta | em aberto ÷ vencido no período (inclui o que já foi pago) | vencido ÷ (vencido + a vencer em 180 dias) |
| Títulos | faturas emitidas + títulos migrados | todas as cobranças em aberto do Financeiro |
| Momento | período escolhido, até ontem | situação de hoje |

No conjunto de dados do teste (`test/214-d-inadimplencia-migrados.test.js`) o BI dá 75,6% e a Diretoria 100% para os
mesmos títulos: o BI conta no divisor o que venceu e foi pago; a Diretoria só olha o que ainda está em aberto.
