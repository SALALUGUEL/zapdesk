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

## Frente 222 — as contagens das listas com teto, medidas na base grande (P-221b)

As frentes 219, 221 e 222 fizeram as listas com teto contarem quantos registros existem quando a lista corta
(`comTeto`). Esta seção mede o custo dessa contagem.

**Como foi medido.** Base montada com o gerador do ensaio 212 (`scripts/ensaio-migracao.mjs` + `scripts/ensaio-carga-base.mjs`):
20.002 pedidos de reserva, 20.001 contratos, 19.841 fechamentos, 6.001 ordens de serviço, 4.221 multas, 26.882
lançamentos, 6.000 conversas — 657 MB, sem `ANALYZE`. A base do ensaio não tem documentos nem chamados da Assistência;
para medir essas duas listas foram acrescentados, só na cópia de medição, 30.000 documentos fictícios e 6.000 chamados
fictícios. Servidor de verdade em `127.0.0.1`, relógio em 28/12/2026, administrador (sem restrição de unidade). Cada rota
chamada 4 vezes; fica o menor tempo. "Antes" = código do commit `a1f4f16` numa cópia da base; "depois" = código desta
frente noutra cópia igual. As respostas das duas rodadas foram gravadas e comparadas.

| Lista | Vieram / existem | Antes | Depois | Resposta |
|---|---|---|---|---|
| Conversas › Todas (as abertas) | 300 / 400 | 20 ms | 17 ms | idêntica |
| Conversas › Fechadas | 300 / 5.600 | 19 ms | 20 ms | idêntica |
| Conversas, procura por nome ("silva") | 5 / 5 | 8 ms | 8 ms | idêntica |
| Conversas, procura sem acento ("joao") | antes 0, depois 14 | 9 ms | 12 ms | muda de propósito (P-221c) |
| Conversas, procura sem acento ("conceicao") | antes 0, depois 46 | 7 ms | 13 ms | muda de propósito (P-221c) |
| Conversas, procura por telefone ("65988") | 0 / 0 | 7 ms | 10 ms | idêntica |
| Conversas, procura sem resultado | 0 / 0 | 7 ms | 8 ms | idêntica |
| Reservas › Lista, 400 dias | 3.000 / 11.185 | 140 ms | 127 ms | idêntica |
| Reservas › Lista, 400 dias, procura "silva" | 185 / 185 | 34 ms | 27 ms | idêntica |
| Reservas › Mapa, 60 dias | 1.751 reservas | 64 ms | 58 ms | idêntica |
| Reservas › Mapa, 120 dias | 1.853 reservas | 82 ms | 62 ms | idêntica |
| Reservas › Kanban, 400 dias | — | 139 ms | 125 ms | idêntica |
| Documentos › Repositório | 1.000 / 27.000 | 52 ms | 50 ms | idêntica |
| Documentos, vencidos | 1.000 / 12.660 | 36 ms | 26 ms | idêntica |
| Documentos, em dia | 1.000 / 10.836 | 43 ms | 49 ms | idêntica |
| Documentos, sem validade | 1.000 / 3.000 | 25 ms | 22 ms | idêntica |
| Documentos, todas as situações | 1.000 / 30.000 | 42 ms | 45 ms | idêntica |
| Documentos, procura | 1.000 / 27.000 | 55 ms | 75 ms | idêntica |
| Faturamento › A faturar | 300 / 19.840 | 293 ms | 349 ms | idêntica |
| A faturar, só multas / só cobranças | 0 / 0 | 3 ms | 3 ms | idêntica |
| Assistência › chamados em aberto | 500 / 3.000 | 25 ms | 33 ms | idêntica |
| Assistência › todos os chamados | 500 / 6.000 | 24 ms | 26 ms | idêntica |
| Fechamentos com forma de pagamento (222) | 200 / 19.841 | 8 ms | 41 ms | a lista é idêntica; a resposta ganhou `total`, `limite`, `cortada` |
| OS encerradas (222) | 300 / 5.958 | 29 ms | 29 ms | a lista é idêntica; a resposta ganhou os três campos |
| OS em andamento, etapas (222) | 43 / 43 | 3 ms | 4 ms | a lista é idêntica |
| Jurídico › clientes com conta vencida (222) | 864 / 864 | 50 ms | 48 ms | a lista é idêntica |

**Resultado.** Nenhuma passou de 0,5 s; a mais lenta é A faturar (0,35 s, igual à de antes: a contagem não é o que pesa
ali). **Nenhum índice novo foi criado.** A procura sem acento das Conversas custa de 3 a 6 ms a mais numa base de 6.000
conversas (a comparação sem acento olha nome, empresa, última mensagem e etiqueta de cada conversa; o telefone continua
no caminho de antes).

**O que esta medição não cobre.** A base do ensaio não tem contratos a vencer, medições, ocorrências negativas, origens
de marketing, condutores, colaboradores, fornecedores, reajustes nem disparos: essas listas da frente 222 responderam
vazias (2 a 50 ms) e o custo da contagem delas com volume **não foi medido**. Usuário restrito a uma unidade: não medido.
Servidor de produção: não medido.

**Defeito de volume achado ao preparar as telas (corrigido na frente 224 — ver abaixo).** Com 1.003 garantias ativas e 606 ordens de serviço no
mesmo carro, todas com palavras em comum, os avisos da tela inicial (`/api/lion/assistente/alertas`) cruzaram cada ordem
com cada garantia e o servidor passou de 7 GB de memória até ser encerrado pelo sistema. Com textos diferentes nas
garantias e nas ordens, a mesma rota respondeu em 2,8 s. O cruzamento é a pendência "defeito com garantia voltou" que
`src/frota/garantia.js` (`hitsForOrder`) acrescenta a cada carro da lista de veículos, lida pelos avisos. É um volume que uma
locadora não tem num carro só, mas o cruzamento não tem teto.

## Frente 224 — cruzamento de garantias com teto (P-222a) e as listas da frente 222 medidas com volume (P-222b)

### Garantias × ordens de serviço (P-222a)

**Causa medida.** A memória que estourava não era a dos dados: era a de **consultas preparadas**. Para cada par
"ordem de serviço em aberto × garantia do carro", `hitsForOrder` preparava de novo quatro consultas (itens da ordem,
decisão já tomada, ficha completa da garantia) — 453.237 consultas preparadas numa chamada com 300 garantias e 250
ordens. Cada uma reserva memória fora da área do JavaScript, que só é devolvida quando o coletor passa; num laço
síncrono ele não passa. O cruzamento era refeito três vezes: na lista de veículos (uma vez por carro), nos avisos do
Lion (que leem a lista de veículos) e na aba Garantias.

**Correção** (`src/frota/garantia.js`): as consultas são preparadas uma vez; as garantias ativas do carro e os itens
da ordem são lidos uma vez por carro/ordem; as decisões já tomadas vêm numa consulta por ordem; o cruzamento conta
tudo, mas só monta até 50 garantias por ordem (`TETO_HITS`), confere até 200 ordens em aberto por carro na pendência
da frota (`TETO_OS_CARRO`) e devolve até 500 linhas no quadro "Defeito que voltou" (`TETO_ALERTAS`), sempre com o
total e o aviso de corte. Abaixo dos tetos a resposta é idêntica à anterior (teste `test/224-a`, que compara com o
cálculo antigo copiado).

Medido no próprio processo (uma empresa, um carro com N garantias ativas e M ordens em aberto, todas com palavras em
comum; menor tempo; "memória" = memória residente do processo depois da chamada):

| Garantias × ordens no carro | Antes: lista de veículos / quadro de alertas / aba Garantias | Memória antes | Depois | Memória depois |
|---|---|---|---|---|
| 100 × 60 | 412 / 335 / 360 ms | 148 → 561 MB | 6 / 17 / 20 ms | 149–150 MB |
| 200 × 120 | cerca de 1,5 s cada | até 1.829 MB | — | — |
| 400 × 240 | cerca de 5,7 s cada (resposta de 71 MB) | até 6.711 MB | 20 / 31 / 37 ms | — |
| 1.003 × 606 | não coube (o servidor de ensaio da frente 222 passou de 7 GB) | — | 34 / 84 / 118 ms (resposta de até 1 MB) | 157–160 MB |

No servidor, pela rede local, com a cópia de medição abaixo (687 MB) mais as 1.003 garantias e 606 ordens em aberto
num carro: avisos do Lion (`/api/lion/assistente/alertas`) 146 ms; lista de veículos 44 ms (363 KB); aba Garantias
117 ms (998 KB, 500 linhas no quadro de 607.818 pares, com o aviso de corte). Memória residente do servidor: 216 MB
antes das chamadas, 263 MB depois, pico de 266 MB.

**Outros cruzamentos em JavaScript examinados.** Corrigidos: sugestão de pagamento de apólice e pagamentos em
duplicidade (`src/frota/apolice-pagamentos.js`), que filtravam todos os períodos de cobertura a cada lançamento —
agora há um índice por carro (`intervalsOfVehicle`, em `src/frota/apolice-divisao.js`). Examinados e deixados como
estão, por serem lineares por carro ou já terem limite: as pendências de gestão, recall, pneus, vistoria e cadastro
LOCAVIA; itens do plano de manutenção × serviços; grupos de cadastro duplicado do CRM (para em 100); conciliação
pendente do Lion (feita no banco); carros × categorias do aluguel; candidatos do checkout (200).

### Listas da frente 222, com volume e como pessoa restrita a uma unidade (P-222b)

Cópia de medição: a base do ensaio de migração (20.002 pedidos, 20.001 contratos, 6.000 OS) mais o que faltava para
estas listas — 6.000 contratos a vencer em 15 dias, 30.000 medições, 30.000 ocorrências negativas, 30.000 origens,
23.000 condutores, 20.001 fornecedores, 5.400 reajustes, 3.000 disparos (um com 60.000 destinatários), 3.000
colaboradores, 8.000 devedores e 6.000 infrações — 687 MB. Uma segunda unidade recebeu 10% dos pedidos, recorrentes e
colaboradores novos, e uma pessoa com todas as permissões ficou restrita a ela. Relógio em 28/12/2026; servidor em
127.0.0.1; menor de 4 chamadas. "X de Y" = linhas que vieram e total que a lista informa.

| Lista | Administrador | Restrita a uma unidade | Resposta |
|---|---|---|---|
| Contratos a vencer (15 dias) | 500 de 6.000 · 60 ms | 500 de 600 · 131 ms | 189 KB |
| Relatório de medições (25 dias) | 2.000 de 30.000 · 323 ms | 2.000 de 30.000 · 424 ms | 649 KB |
| Medições, só aprovadas | 2.000 de 10.000 · 397 ms | 2.000 de 10.000 · 438 ms | 653 KB |
| Medições de um cliente | 34 de 34 · 15 ms | 34 de 34 · 14 ms | 11 KB |
| Ocorrências negativas (25 dias) | 5.000 de 30.000 · 57 ms | 5.000 de 18.000 · 143 ms | 1.554 KB |
| Origem dos leads (400 dias) | 1.000 de 30.000 · 135 ms (antes 711 ms) | 1.000 de 30.000 · 145 ms (antes 782 ms) | 563 KB |
| Condutores | 600 de 23.000 · 16 ms | 600 de 23.000 · 15 ms | 122 KB |
| Condutores, procura | 2 de 2 · 7 ms | 2 de 2 · 6 ms | 0 KB |
| Avaliação de fornecedores | 3.000 de 20.001 · 14 ms | 3.000 de 20.001 · 15 ms | 464 KB |
| Fornecedores, procura sem acento | 1 de 1 · 14 ms | 1 de 1 · 12 ms | 0 KB |
| Reajustes (propostas + histórico) | 300 de 5.000 · 34 ms | 300 de 500 · 16 ms | 356 KB |
| Disparos | 100 de 3.000 · 29 ms | recusada (403) | 55 KB |
| Destinatários de um disparo | 2.000 de 60.000 · 16 ms | recusada (403) | 318 KB |
| Destinatários, só os que falharam | 2.000 de 6.666 · 15 ms | recusada (403) | 316 KB |
| Grade da escala (colaboradores) | 500 de 3.000 · 23 ms | 300 de 300 · 13 ms | 59 KB |
| Candidatos a notificação (Jurídico) | 1.000 de 8.864 · 70 ms | recusada (403) | 230 KB |
| Tabela de infrações | 2.000 de 6.000 · 9 ms | 2.000 de 6.000 · 10 ms | 253 KB |

- **Origem dos leads passava de 0,5 s (711 ms; 782 ms para a pessoa restrita).** Não era falta de índice: para cada
  origem registrada o código perguntava de novo ao banco se a tabela de identidades de cliente existe (30.003
  consultas ao catálogo, 304 ms). A resposta passou a ser guardada (`hasTable`, em `src/marketing.js`); a lista foi a
  135 ms. Nenhum índice novo foi criado nesta frente.
- **Relatório de medições** ficou entre 323 e 438 ms nesta rodada (533 ms numa chamada da rodada anterior, para a
  pessoa restrita, com filtro de situação). O tempo é da montagem das 2.000 linhas (cada medição abre a sua ficha:
  cerca de 4 consultas por linha), não da contagem (5 ms) nem da consulta da lista (10 ms). Não mexido.
- **Recusadas (403) para a pessoa restrita:** disparos e destinatários são só do administrador; os candidatos a
  notificação do Jurídico foram recusados para a pessoa de teste (motivo não investigado).
- Como pessoa restrita, o total acompanha o que ela pode ver onde o filtro é do banco (contratos a vencer 600 de
  6.000; reajustes 500 de 5.000; escala 300 de 3.000; ocorrências 18.000 de 30.000 — as 15.000 sem pedido mais as 3.000 de
  pedidos da unidade dela). Medições, origens, condutores, fornecedores e infrações vieram iguais para as duas pessoas
  (os dados gerados não têm unidade).

Servidor de produção: não medido. Navegador: as telas Garantias (1.006 garantias) e Carteira de vendedores (2.003
clientes) foram abertas com a lista cortada em 1366 e em 390 de largura; o aviso "Lista cortada" aparece com os dois
números e a página não estoura a largura.

## Frente 225 — as listas que faltavam (P-224a, P-219e), a Contabilidade em volume (P-216a) e o acesso (P-224b, P-210d)

### Como foi medido

Base fictícia do ensaio de migração da 212 (20.002 pedidos, 20.001 contratos, 19.841 faturas, 26.882 lançamentos do
Financeiro, 6.001 OS, 6.000 atendimentos; 657 MB) mais o que faltava para as listas ainda não medidas, gerado por
roteiro com semente fixa: 3.000 colaboradores, 20.000 férias e afastamentos, 2.000 férias coletivas, 2.000 ciclos de
avaliação, 4.000 fechamentos de RH, 60.000 linhas de escala, 60.000 marcações de ponto; 10.000 processos, 20.000 prazos,
10.000 audiências, 5.000 feriados, 5.000 contratos com terceiros, 10.000 notificações; 20.000 bens, 30.000
movimentações de patrimônio; 20.000 fornecedores, 10.000 compras com 30.000 itens, 5.000 itens de estoque, 30.000
movimentos de estoque, 10.000 avaliações; 20.000 recibos; 6.000 contratos de alienação; 3.000 pedidos de assistência;
5.000 contratos de fornecedor; 30.000 atendimentos (para o Relatório de atendimento); 30.000 medições; 23.003 origens
de marketing. A Contabilidade foi gerada pela própria regra do sistema ("Gerar do Financeiro" mês a mês, 24 meses, e
"lançar em lote"): 69.318 lançamentos com 138.636 partidas. Uma segunda unidade recebeu 10% dos carros e dos registros
com unidade, e uma pessoa com todas as permissões ficou restrita a ela.

Relógio em 28/12/2026; servidor em 127.0.0.1, sem rede; menor de 4 chamadas de cada endereço, como administrador e como
a pessoa restrita. Foram chamados 213 endereços de leitura de RH, Jurídico, Patrimônio, Compras, Contabilidade,
Assistência, Alienação, Recibos e Faturas, Relatório de atendimento, medições, contratos de fornecedor e Marketing
(426 respostas). "Antes" = o código da frente 224 (commit ea2f1d9) sobre uma cópia da base; "depois" = o código desta
frente sobre outra cópia igual.

**Prova de resposta idêntica.** As 348 respostas com sucesso foram gravadas nas duas rodadas e comparadas byte a byte:
329 idênticas; 18 diferem só no carimbo de hora (o relógio do ensaio anda com o tempo real: "Emitido em …", `created_at`
dos lançamentos gerados na hora, início e fim do período "últimos N dias"); 1 difere de propósito (a abertura da gestão
do Jurídico ganhou o nome da permissão do Financeiro, ver P-224b). As demais 78 respostas são recusas e erros iguais
nas duas rodadas (36 recusas 403, 31 "não encontrado" e 11 "parâmetro obrigatório" — ver "O que não foi medido").

### O que passava de 0,5 s e a causa de cada um

Respostas com sucesso acima de 0,5 s: **45 antes, 2 depois** (as duas são o arquivo de medições, abaixo). Memória do
servidor ao fim da rodada: 2.888 MB antes, 744 MB depois (as consultas preparadas de novo a cada linha seguravam
memória do SQLite, fora da memória que o Node vigia — o mesmo que a 224 achou nas garantias).

| Lista | Antes (adm · restrita) | Depois (adm · restrita) | Causa e correção |
|---|---|---|---|
| Compras › Reposição (5.000 itens) | 31,9 s · 35,2 s | 0,07 s · 0,07 s | "tem compra em aberto?" lia os 30.000 itens de compra para cada item: índice `idx225_purchase_items_item` |
| Compras › abertura (meta), resumo e alertas | 2,05 s · 2,01 s · 1,64 s | 0,07 s · 0,05 s · 0,04 s | mesma consulta, preparada de novo a cada item (1.093 vezes): índice + preparada uma vez |
| Compras › Movimentações (500 de 30.000) | 0,46 s · 0,41 s | 0,07 s · 0,06 s | "quanto já foi devolvido" lia todas as movimentações para cada saída: índice `idx225_stock_mov_reverses` |
| Jurídico › Processos (2.000 de 10.000) | 2,70 s · recusado | 0,10 s · recusado | próximo prazo e próxima audiência sem índice pelo processo (20.000 prazos lidos por processo) e 6.000 consultas preparadas: índices `idx225_ld_case` e `idx225_lh_case` + preparadas uma vez |
| Jurídico › Notificações › clientes com conta vencida (949) | 1,01 s · recusado | 0,03 s · recusado | 1.899 consultas preparadas e a última notificação de cada CPF/CNPJ ordenada na hora: índice `idx225_ln_doc` + preparadas uma vez |
| Patrimônio › Depreciação do mês (20.000 bens, 6,9 MB) e a planilha | 2,06 s · 0,41 s e 2,19 s · 0,33 s | 0,11 s · 0,02 s e 0,13 s · 0,02 s | três consultas por bem (categoria, empresa, lançamento do mês — 59.035 preparadas): os lançamentos do mês numa consulta só, categoria e empresa uma vez cada |
| Patrimônio › resumo | 0,65 s · 0,08 s | 0,07 s · 0,01 s | um lançamento do mês consultado por bem ativo: uma consulta só |
| Alienação (500 de 6.000) | 0,49 s · 1,35 s | 0,02 s · 0,05 s | veículos de cada contrato sem índice pelo contrato (a regra do restrito lê os de todos): índice `idx225_alien_v_contract` + preparada uma vez |
| Contratos de fornecedor (500 de 5.000) | 0,90 s · 0,96 s | 0,01 s · 0,01 s | a contagem de itens de cada contrato não usava o índice (começa pela empresa): índice `idx225_sci_contract` |
| Marketing › relatório por origem, 2 anos | 9,48 s · 9,07 s | 0,36 s · 0,36 s | 39.858 consultas preparadas, e o contrato de cada pedido procurado pelo índice de situação (lia os 20.001 contratos): preparadas uma vez e `+company_id` para entrar pelo índice do pedido |
| Marketing › relatório por origem, período padrão | 0,66 s · 0,69 s | 0,11 s · 0,10 s | idem |
| Relatório de atendimento › planilha, 2 anos (30.000) | 3,67 s | 0,32 s | `toLocaleString` montava um formatador novo para cada data (60.000): um formatador só, mesmo texto |
| Relatório de atendimento › planilha, 365 e 730 dias | 2,01 s · 2,18 s | 0,20 s · 0,20 s | idem |
| Faturas › planilha completa (19.841) | 0,83 s | 0,38 s | três consultas preparadas por fatura (tipo, recebido, parcelas pagas): preparadas uma vez |
| Relatório de medições (2.000 de 30.000) e só aprovadas | 0,32 s · 0,45 s e 0,51 s · 0,53 s | 0,12 s · 0,10 s e 0,11 s · 0,09 s | cada medição abre a sua ficha (4 a 6 consultas, preparadas de novo a cada linha — 8.668) e, para o restrito, 4 consultas de alcance por linha: tudo preparado uma vez |
| Medições › arquivo com todas (30.000, 3,7 MB) | 5,50 s · 5,30 s | **2,07 s · 1,11 s** | idem (130.001 consultas preparadas antes). Continua acima de 0,5 s: são 180 mil leituras para montar 30.000 fichas num arquivo |
| RH › resumo do ponto do mês (3.000) | 0,80 s · 0,08 s | 0,39 s · 0,05 s | duas consultas preparadas por colaborador (6.005): preparadas uma vez |
| RH › eventos para a contabilidade (tela e planilha, administrador) | 0,65 s e 0,70 s | 0,42 s e 0,41 s | idem |
| RH › Férias (4.126) | 0,58 s · 0,10 s | 0,38 s · 0,08 s | os avisos de férias vencendo preparavam duas consultas por colaborador: preparadas uma vez |
| RH › resumo | 0,48 s · 0,06 s | 0,34 s · 0,03 s | idem |

Ficaram como estavam, abaixo de 0,5 s: a planilha de lançamentos contábeis do ano (15 MB: 0,45 s · 0,47 s), as listas da
Contabilidade com 69.318 lançamentos (lançamentos, balancete, DRE, razão por conta: de 0,01 a 0,20 s), Recibos, Assistência,
ordens encerradas, feriados, férias coletivas, ciclos de avaliação e fechamentos de RH (todas abaixo de 0,1 s).

`attribution()` (src/marketing.js) refaz o mapa de origens por cliente a cada chamada: 78 a 83 ms com 23.003 origens,
uma chamada por tela (ficha do cliente, pedido). Não passa de 0,5 s e não foi mexido.

### Contabilidade em volume (P-216a)

Medido no processo do servidor, sobre a mesma base, mês a mês de janeiro de 2025 a dezembro de 2026 (de 2.062 a 3.662
lançamentos gerados por mês):

| Operação | Antes | Depois |
|---|---|---|
| "Gerar do Financeiro" de um mês cheio (≈2.900 lançamentos) | 51 a 57 s por mês (3 meses medidos; os 24 meses levaram 20 minutos) | 0,25 a 0,98 s por mês (cresce com o que já está contabilizado) |
| "Lançar em lote" de 1.000 rascunhos (o máximo por chamada) | 0,54 s | 0,15 a 0,22 s |

Causa do "Gerar": a consulta dos **recibos parciais** (frente 207) procura a data da última baixa de cada cobrança; o
banco escolhia o índice (empresa, data) das movimentações do Caixa e o percorria inteiro para cada recibo — 48 s com
os 20.000 recibos gerados para este ensaio (a base da 212 não tinha recibos; por isso a 216 mediu 1 s). Correção: um
`+` em `m.company_id` na subconsulta, que só muda o caminho (passa a entrar pelo índice da cobrança): 48 s → 0,1 s, com
as mesmas condições. Além disso, as consultas repetidas por lançamento ("já contabilizado?", "mês fechado?", conta,
partidas, a gravação da unidade e do lançado) passaram a ser preparadas uma vez.

**Prova de que nenhum lançamento mudou.** As duas rodadas (antes e depois) geraram e lançaram os 24 meses sobre cópias
iguais da base; as tabelas foram comparadas linha a linha, todas as colunas menos as de hora: `acc_entries` (69.318
linhas: empresa, número, data, histórico, documento, origem, chave da origem, situação, total, unidade, quem lançou),
`acc_lines` (138.636 linhas: lançamento, posição, conta, débito, crédito, memorando) e o registro de auditoria da
Contabilidade (69.343 linhas) — os três arquivos idênticos. Nenhuma regra, conta, valor ou ordem foi alterada.

Continua acima de 0,5 s: o "Gerar" quando já há dezenas de milhares de lançamentos (0,98 s com 69 mil). O que sobra é
a **conferência de divergências**, que a cada geração confere a origem de todos os lançamentos já contabilizados da
empresa (0,75 s com 69 mil). Não foi mexida: reduzir exige mudar o que se confere (por exemplo, só o período), e isso é
regra, não custo.

### Índices criados (migração `225_indices`, só `CREATE INDEX IF NOT EXISTS`)

`idx225_purchase_items_item` purchase_items(item_id) · `idx225_ld_case` legal_deadlines(case_id, status, due_date) ·
`idx225_lh_case` legal_hearings(case_id, status, date, time) · `idx225_ln_doc` legal_notices(company_id, doc, id) ·
`idx225_sci_contract` lv186_supplier_contract_items(contract_id, active) · `idx225_alien_v_contract`
p170_alien_vehicles(contract_id) · `idx225_stock_mov_reverses` stock_movements(reverses_id).

"Preparada uma vez" é `src/core/preparada.js`: devolve a mesma consulta preparada para o mesmo texto; não guarda
resultado nenhum (cada chamada lê o banco de novo).

### Acesso

- **Jurídico recusado a quem é restrito a unidades (P-224b).** Não é engano: é a decisão P-55 do dono
  (docs/DECISOES-2026-12-21.md; `guardaJuridicoP55` em src/decisoes-172.js, ligada em src/server.js; opção da empresa
  `escopo_unidade_p55`). O Jurídico não tem unidade, então o restrito não vê nada dele, mesmo com a permissão. O que
  faltava era dizer isso: a tela escondia o botão do Jurídico sem explicar. Agora a recusa diz o motivo com o nome da
  permissão e quem libera, e a tela mostra o botão a quem tem a permissão e abre o aviso. Na rodada, as 28 leituras do
  Jurídico foram recusadas à pessoa restrita por essa regra.
- **Leituras que dependiam da rota para conferir o autor (P-210d).** Das 186 funções da lista fechada
  (test/210-lion-funcoes.json), 73 são só de leitura: 36 são auxiliares de alcance e permissão (não devolvem dado do
  negócio), 27 já conferem a pessoa por dentro e 10 devolviam dado sem conferir. Sete dessas dez passaram a conferir
  por dentro (pessoa + permissão): DRE mês a mês, TCO por carro e aging de contas a pagar (src/bi-gerencial.js), ficha
  do rascunho de fatura, pessoas do pedido de reserva (nome, CPF, telefone), licitações de um cliente e procura de
  órgãos. Ficam três, de baixo risco: mapa de disponibilidade por grupo, configuração do balcão (limites de desconto e
  nomes de perfil) e a sugestão de cliente na assistência (já filtrada pela carteira). As outras 113 gravam.

### O que não foi medido

- Servidor de produção e navegador: nada. Tudo aqui é 127.0.0.1 com dados fictícios.
- 19 endereços responderam "não encontrado" ou "falta parâmetro" nas duas rodadas e ficaram sem tempo: inventários de
  estoque e de patrimônio (nenhum foi gerado), avaliações de fornecedor por critério, razão sem conta, lotes contábeis,
  prévia de retenções, séries de compras, busca do Jurídico sem termo, um chamado de assistência, arquivo de bem, PDF de
  envio de notificação e três endereços do roteiro que não existem.
- Como pessoa restrita: o Jurídico inteiro (regra P-55), o Relatório de atendimento antigo (`/api/reports`, só do
  administrador), o relatório de dívida da alienação e as importações de ponto do RH (por regra já existente, quem é
  restrito a unidades não abre esses dois: são dados da empresa toda).
- Telas de gravação (fora "Gerar do Financeiro" e "lançar em lote") e o fechamento do mês contábil.

## Frente 227 — arquivo de medições (P-225b a), inventários, avaliações e lotes com volume (P-225b b) e o resto do acesso (P-210d)

### Como foi medido

- Base grande do ensaio da frente 212 (gerador do ensaio, dados fictícios): 656,6 MB; 20.002 pedidos, 20.001 contratos,
  19.841 faturas, 26.882 lançamentos financeiros, 6.001 ordens de serviço.
- **Cópia de medição** dessa base, engordada com semente fixa (227) e relógio parado em 28/12/2026: 30.000 medições
  (90.713 itens); 5.000 itens de estoque em 6 locais e 600 inventários de estoque (70.137 linhas; dois com os 5.000
  itens); 20.000 bens e 400 inventários de patrimônio (277.745 itens; 4 gerais com os 20.000 bens); 20.000 fornecedores,
  10.000 compras e 30.000 avaliações por critério (um fornecedor com mais de 2.000); 51.181 lançamentos contábeis
  (102.362 partidas), gerados pela regra do sistema ("Gerar do Financeiro" de 24 meses e lançar em lote); 480 lotes
  contábeis (24 gerados pela regra do sistema, cada um repetido em 20 versões; o arquivo de cada lote tem de 4 a 7 MB,
  2.128 MB ao todo). Segunda unidade com 10% dos carros e uma pessoa com todas as permissões, restrita a ela. A base de
  medição ficou com cerca de 3 GB.
- 30 endereços, cada um como administrador e como pessoa restrita; menor tempo de 4 chamadas, no servidor de verdade
  em 127.0.0.1, sem rede. "Antes" é o commit 151335a; "depois" é a árvore desta frente; as duas rodadas partem de
  cópias iguais da base.
- **Resposta idêntica:** as 60 respostas de cada rodada foram gravadas em arquivo e comparadas byte a byte (`cmp`):
  **60 de 60 idênticas**, inclusive o arquivo com todas as medições (3,98 MB).

### Tempos (ms) — administrador · pessoa restrita

| Endereço | Antes | Depois |
|---|---|---|
| Medições: arquivo com todas (30.000) | 2.320 · 1.262 | 328 · 187 |
| Medições: arquivo só das aprovadas (10.000) | 832 · 414 | 131 · 85 |
| Medições: arquivo sem validade | 264 · 159 | 45 · 31 |
| Medições: arquivo de um dia | 214 · 149 | 42 · 33 |
| Medições: tela (2.000 de 30.000) | 131 · 109 | 46 · 38 |
| Medições: tela, só aprovadas | 132 · 101 | 42 · 33 |
| Lotes contábeis: lista (200 de 480) | 7.606 · 6.925 | 10 · 11 |
| Lotes contábeis: do ano (200 de 240) | 3.599 · 3.385 | 9 · 9 |
| Lotes contábeis: de um mês (20) | 214 · 188 | 3 · 3 |
| Lotes contábeis: conferir o mês | 352 · 386 | 308 · 291 (não mexido) |
| Inventário de patrimônio geral (20.000 bens, 7,6 MB) | 354 | 307 (não mexido) |

Sem mudança e abaixo de 0,5 s nas duas rodadas: inventários de estoque (lista 15 ms; inventário com 5.000 itens 26 ms,
1,5 MB; folha de contagem 15 ms), inventários de patrimônio (lista 37 ms; da matriz 15 ms; de filial 14 ms),
fornecedores com a média por critério (47 ms, 4.882 linhas; procura 50 ms), avaliações de um fornecedor (3 a 8 ms),
abertura de um lote (3 ms) e baixar o arquivo de um lote (17 ms, 6,5 MB). A pessoa restrita recebeu "não encontrado"
nos inventários de estoque e de patrimônio de outra unidade, igual antes e depois (regra de unidade). Memória do
servidor ao fim da rodada: 620 MB antes, 547 MB depois.

### O que passava de 0,5 s e a causa de cada um

- **Arquivo com todas as medições (2,3 s).** Três causas: (1) o relatório abria a FICHA COMPLETA de cada medição (seis
  leituras por medição: cabeçalho, itens, fatura, contrato, eventos, anexos) para usar só o total e a fatura; (2) cada
  valor em dinheiro criava um formatador novo (`toLocaleString` com opções) — 0,69 s de 1,07 s do tempo de montagem;
  (3) a busca dos rascunhos entrava pelo índice da empresa. Correção: `draftsParaMedicoes` (src/faturamento-completo.js)
  lê as medições em blocos de 500 com três consultas preparadas uma vez (rascunhos, itens, faturas), com a mesma regra
  de quem vê (permissão, unidade pela placa); `brl` (src/locavia-187.js) usa um formatador só; a busca força a chave.
  Quem não é pessoa com a permissão de ver o faturamento é recusado dentro da leitura em blocos (como na ficha) e o
  relatório sai vazio, como antes.
- **Lista de lotes contábeis (7,6 s).** A lista lia `SELECT *` e, com ele, o arquivo zip de cada lote (mais de 1 GB lido
  do disco para devolver 300 KB); depois de tirar o zip ainda ficava em 0,5 s, porque as colunas gravadas DEPOIS do zip
  obrigam o banco a percorrer o arquivo inteiro para chegar nelas. Correção: a lista lê da tabela só as colunas antes do
  zip e busca as de depois num índice que as cobre (src/contabil-lotes.js). Sem o índice (base antiga antes da
  migração), a lista continua certa, só mais lenta.

### Índice criado (migração `227_indices`, só `CREATE INDEX IF NOT EXISTS`)

`idx227_acc_batches_resto` em `acc_export_batches(id, entries, lines, debit_cents, credit_cents, reason, created_by,
created_at, sent_at, sent_by, sent_date, sent_via, sent_note, replaced_by_id, replaced_at)` — src/core/indices-227.js,
registrado em src/lion/index.js logo depois do `indices-225` (a migração roda depois da que cria a tabela; por isso o
nome do índice está escrito em src/contabil-lotes.js, sem importar o arquivo da migração).

### O que o teste automático prova (`test/227-b-desempenho.test.js`)

Medições em blocos × ficha medição a medição (administrador e restrita, 1.300 medições); quem não é pessoa recebe lista
vazia; relatório novo × laço antigo em 6 filtros e 3 tetos, e o arquivo; `brl` × `toLocaleString`; lista de lotes com e
sem o índice, texto a texto, e o plano da consulta usando o índice; a migração só cria índice.

### Acesso (resto da P-210d)

As três leituras que tinham ficado (mapa de disponibilidade por grupo, configuração do balcão, sugestão de cliente da
assistência) e as quatro funções que leem arquivo e gravam auditoria (arquivo de despesa do cartão, exportação da
Diretoria, anexo da migração, CNH de motorista do cliente) passaram a conferir a pessoa e a permissão por dentro, no
padrão da frente 225: com autor, só pessoa com a permissão; chamada interna sem autor continua igual; quem já podia
recebe o mesmo. O Lion, o sistema, o gateway, o site, o portal, a automação, o fluxo, o autor vazio e a pessoa sem a
permissão são recusados sem nada gravado (`test/227-a-acesso.test.js`).

**Mudança de alcance, além do pedido:** a CNH de motorista do cliente (`/api/portal/perfis/motoristas/:id/cnh`) não
passava pela regra de carteira da frente 197 (a guarda da rota só cobria `/perfis/clientes/:id`). Agora quem é restrito
à própria carteira recebe "motorista não encontrado" para motorista de cliente de outra carteira. Na tela nada muda: o
link da CNH só aparece dentro da ficha do cliente, que já respeitava a carteira.

A lista fechada (test/210-lion-funcoes.json) foi de 179 para **172** entradas, só com remoções. As 172 que ficam: 117
validam o pedido antes de olhar o autor ("validou"), 48 "passaram" quando chamadas como Lion, 5 dependem de condição e
2 gravam. As 48 que passam são, pelo que foi visto por amostra e não uma a uma: auxiliares de alcance, permissão e
carteira (não devolvem dado do negócio), leituras que conferem uma permissão que o Lion tem por decisão (ver CRM, ver
reservas), resumos que têm ramo declarado para o Lion e funções que devolvem vazio a quem não é pessoa.

### O que não foi medido nem mexido

- Servidor de produção e navegador: nada. Tudo em 127.0.0.1 com dados fictícios.
- "Conferir o mês" dos lotes (0,3 s) e o inventário de patrimônio geral com 20.000 bens (0,31 a 0,35 s; busca o nome
  da unidade item a item): abaixo de 0,5 s, não mexidos.
- PDF das medições e as telas de gravação (abrir, contar e fechar inventário; gerar lote): não medidos.
- As 172 funções que ficaram na lista fechada não foram examinadas uma a uma.
