# Desempenho com dois anos de dados (frente 216 — P-212e)

O ensaio de carga da frente 212 (`docs/ENSAIO-CARGA-212.md`) deixou sete consultas entre 0,3 s e 1,9 s e não ensaiou a
Contabilidade nem o Portal do cliente com volume. Esta frente mediu cada uma, achou a causa, corrigiu e mediu de novo.

**Regra seguida:** a resposta tem de ser a mesma de antes, campo a campo. Nenhuma correção guarda resultado em memória
(nada de "cache" que possa mostrar número velho); o que mudou foi o caminho da consulta (índices) e o número de idas ao
banco. A prova está em `test/216-a-desempenho-identico.test.js` (base pequena fictícia) e na comparação das respostas
inteiras na base grande (abaixo).

**Os tempos são da máquina de desenvolvimento, não do servidor.** Servem para comparar antes e depois; o tempo absoluto
no servidor não foi medido.

## Como foi medido
- Base fictícia do ensaio de carga (`scripts/ensaio-carga*.mjs`): 3.000 clientes, 150 carros, 20.001 contratos, 19.841
  faturas, 26.882 lançamentos do Financeiro, 362.450 registros de auditoria, 300.000 mensagens — banco de 639 MB,
  **sem `ANALYZE`** (como na produção).
- Servidor de verdade em `127.0.0.1`, relógio em 28/12/2026, rede bloqueada. Cada rota chamada 4 vezes; fica o menor tempo.
- "Antes" = código do commit `f0f7208` numa cópia da base; "depois" = código desta frente noutra cópia igual. As respostas
  das duas rodadas foram gravadas e comparadas byte a byte.
- Causa procurada com `EXPLAIN QUERY PLAN`, contagem das instruções SQL de cada pedido e perfil de CPU.

## Consulta por consulta

| Rota | Antes | Causa | Correção | Depois | Resposta igual? |
|---|---|---|---|---|---|
| `/api/fiscal/reforma` | 624 ms | Para cada um dos 12 meses (e para os 12 anteriores de cada um), lia **todas** as faturas do CNPJ: o filtro por competência não tinha índice e o banco entrava pelo índice único (CNPJ, número) "porque já vem em ordem" | índices `idx216_invoices_competencia` e `idx216_invoices_pago_mes`; `ORDER BY +i.number` (ordena igual; só impede o caminho ruim) | 70 ms | sim (bytes iguais) |
| `/api/faturamento/inadimplentes` | 590 ms | Para cada um dos 500 clientes da lista, uma consulta que percorria todas as cobranças vencidas da empresa; e 15 mil idas ao banco para preparar instruções e perguntar se tabela/coluna existem | a consulta parte das cobranças do próprio cliente (pelo CPF/CNPJ e pelo cadastro); `idx216_fin_customer`; instruções preparadas uma vez | 69 ms | sim (bytes iguais) |
| `/api/bi/indicadores` · `.csv` | 526 · 524 ms | O funil lia todos os contratos três vezes; faturas vencidas e pagas sem índice de data; a lista de todas as faturas era lida três vezes (um por período comparado) | `idx216_contracts_status`, `idx216_invoices_venc`, `idx216_invoices_pago`; a lista é lida uma vez **dentro da mesma montagem** (não fica guardada) | 140 · 149 ms | sim (bytes iguais) |
| `/api/lion/dashboard` | 472 ms | "Última vez" de cada ação na auditoria (362 mil linhas); somas de contratos lendo a linha inteira (com o texto do contrato); vistorias pendentes, pagos no mês e aprovados sem índice | `idx216_audit_action_at`, `idx216_contracts_datas`, `idx216_contracts_status`, `idx216_insp_pendente`, `idx216_invoices_pago_mes`, `idx216_resv_aprovado` | 170 ms | sim, fora `gerado_em` (hora da consulta) |
| `/api/frota/veiculos/:id/tco` | 273 ms | A rentabilidade era calculada ~22 vezes (mês a mês) lendo as saídas de **toda** a frota para usar as de um carro | busca só as saídas dos carros pedidos; `idx216_fines_data`, `idx216_fwo_concluida` | 97 ms | sim (bytes iguais) |
| `/api/precificacao/visao` | 315 ms | 16 cálculos de rentabilidade; ~40 % do tempo montando o texto de cada dia alugado só para contar dias | contagem de dias por número; índices de data acima | 215 ms | sim, fora a ocupação futura (contada em segundos a partir da hora da consulta) |
| `/api/seguranca/auditoria/exportar` | 1.728 ms | ~80 % do tempo criando um formatador de data novo a cada uma das 10.000 linhas; a lista era pedida em 20 páginas e cada página contava de novo todos os registros | formatadores criados uma vez (mesmo texto); conta uma vez e lê as mesmas 10.000 linhas numa consulta | 95 ms | sim (2.529.103 bytes iguais) |

Na primeira subida depois da atualização, a criação dos 12 índices nessa base levou cerca de 1,4 s (uma vez só).

## Contabilidade com volume
A base grande não tinha lançamentos contábeis. Foram gerados pela própria tela ("Gerar do Financeiro", mês a mês, 24
meses) e lançados em lote: **51.215 lançamentos, 102.430 partidas**.

| O quê | Tempo |
|---|---|
| Balancete (mês, ano, dois anos) | até 36 ms |
| DRE (mês, ano, dois anos; tela e CSV) | 39–40 ms |
| Razão de uma conta no ano (7,4 MB de resposta) | 127 ms |
| Lista de lançamentos (com e sem filtro) | 49–74 ms |
| Exportar os lançamentos do ano (11 MB) | 294 ms |

Nenhuma das 31 consultas ensaiadas passou de 0,3 s — nada a corrigir nelas. O que apareceu foi na **gravação**:

| O quê | Antes | Causa | Correção | Depois | Igual? |
|---|---|---|---|---|---|
| Gerar do Financeiro, um mês (~2.100 lançamentos) | 332 ms no 1º mês, subindo a 1.062 ms no 24º (crescia com o acumulado) | a conferência de divergências e a gravação preparavam as mesmas instruções SQL de novo a cada título | instruções preparadas uma vez por chamada (`divergences`) e uma vez por processo (`insertEntry`) | 308–740 ms, sem crescer com o acumulado (5 dos 24 meses ainda acima de 0,5 s; dois meses dessa rodada já estavam gerados e não contam) | prévia de novembro/2026 comparada entre o código antigo e o novo: igual; os 51.215 lançamentos e 102.430 partidas gerados somam o mesmo número nas duas rodadas |
| Lançar em lote 1.000 lançamentos | 0,09–0,67 s | não investigado | — | 0,06–0,52 s numa rodada e até 0,89 s noutra (varia de rodada para rodada) | — |

Gerar e lançar um mês inteiro continuam podendo passar de 0,5 s com esse volume: são gravações de milhares de
lançamentos numa operação que o contador faz uma vez por mês. Ficou registrado como pendência, sem correção adicional.

## Portal do cliente com volume
Conta e sessão do cliente criadas direto no banco fictício (em produção nascem do login por código); perfis de frota e
de proprietário liberados pela tela da equipe. Dois clientes: um **típico** (18 faturas, 3 carros) e um **extremo** (o
cliente com 20.001 reservas na base de ensaio, 30 carros). 22 rotas de `/portal/api/me/*` cada.

| Rota | Antes (típico · extremo) | Causa | Correção | Depois | Igual? |
|---|---|---|---|---|---|
| `/portal/api/me/proprietario` (90 dias) | 104 · 743 ms | a rentabilidade da frota inteira era calculada uma vez para validar o período e mais uma vez **para cada carro** do proprietário | período validado pela mesma função da Rentabilidade; os carros com o mesmo início de parceria são calculados juntos, só eles | 8 · 14 ms | sim (bytes iguais) |
| `…/proprietario?periodo=365` | 345 · 2.625 ms | idem | idem | 18 · 28 ms | sim |
| `…/proprietario/extrato.csv`, `…/repasse`, `…/documentos` | 45 · 336 ms | chamam a mesma função | idem | 5–8 ms | sim |
| demais 17 rotas (dados, financeiro, reservas, locações, contrato, frota do cliente, multas, pedágios, agenda…) | até 36 ms | — | — | até 36 ms | sim |

As 44 respostas (22 rotas × 2 clientes) do código antigo e do novo são iguais byte a byte.

## Índices criados
Migração `216_indices` (`src/core/indices-216.js`), só `CREATE INDEX IF NOT EXISTS` — não muda tabela, coluna nem dado, e
pode ser desfeita com `DROP INDEX`:

| Índice | Para quê |
|---|---|
| `idx216_invoices_competencia (company_id, entity_id, COALESCE(competence, substr(issue_date, 1, 7)))` | Fiscal: faturas do CNPJ por competência |
| `idx216_invoices_pago_mes (company_id, status, substr(paid_at, 1, 7), entity_id)` | Fiscal em regime de caixa; "recebido no mês" do painel |
| `idx216_invoices_venc (company_id, due_date)` | inadimplência dos indicadores (faturas vencidas no período) |
| `idx216_invoices_pago (company_id, status, paid_at)` | faturas pagas no período |
| `idx216_contracts_datas (company_id, created_at, accepted_at, signed_at, cancelled_at)` | somas de contratos do painel sem ler o texto do contrato |
| `idx216_contracts_status (company_id, status, reservation_id, accepted_at, signed_at)` | funil comercial e contratos por situação |
| `idx216_audit_action_at (company_id, action, at)` | "última vez" de uma ação na auditoria |
| `idx216_insp_pendente (vehicle_id, review_status, source)` | vistorias do portal aguardando conferência |
| `idx216_resv_aprovado (company_id, approved_at)` | reservas aprovadas no período |
| `idx216_fin_customer (company_id, customer_id)` | cobranças de um cliente pelo cadastro |
| `idx216_fines_data (company_id, infraction_date)` | multas do período (rentabilidade) |
| `idx216_fwo_concluida (company_id, status, finished_date)` | ordens de serviço concluídas no período |

Os dois primeiros são índices sobre uma conta (expressão): o banco só os usa quando a consulta escreve a mesma
expressão — por isso o teste confere o caminho escolhido (`EXPLAIN QUERY PLAN`).

## O que o teste automático prova (`test/216-a-desempenho-identico.test.js`)
1. Cada relatório mexido dá o mesmo resultado **com e sem** os 12 índices (o teste apaga os índices, compara e recria).
2. Cada consulta reescrita dá o mesmo que a de antes, reescrita no teste como referência: cobranças vencidas do cliente
   (1.500 combinações de CPF/CNPJ × cadastro × empresa × tolerância), ordem das faturas da reforma, rentabilidade de
   alguns carros × da frota inteira, dias alugados contados por número × data por data, exportação da auditoria × leitura
   por páginas com a data montada do jeito antigo, extrato do proprietário × um cálculo da frota por carro.
3. Nada fica guardado: cobrança, fatura e registro de auditoria novos aparecem na leitura seguinte.

## O que não foi feito
- Tempo no servidor de produção: não medido.
- Gerar/lançar um mês contábil inteiro ainda pode passar de 0,5 s (acima).
- Folha/RH, Orçamento com dados próprios, webhooks em volume e o site público sob carga continuam sem ensaio.
- Portal do fornecedor e perfil de motorista com volume: não ensaiados (a base de ensaio não tem esses dados).
- As 30 pessoas navegando por 5 minutos (ensaio da 212) não foram repetidas depois destas correções.
