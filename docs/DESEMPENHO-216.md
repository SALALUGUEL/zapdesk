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
