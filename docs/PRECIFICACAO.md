# 💡 Precificação inteligente

Missão M18. Fica na aba **💡 Precificação** do **🦁 Comercial**, ao lado de ⚙️ Tabela de preços. A aba só aparece para quem tem permissão da Precificação. Código: `src/precificacao.js` (migração `056_precificacao`). Tela: `public/precificacao.js`. Testes: `test/precificacao.test.js`.

A aba fica no Comercial porque a sugestão mexe na mesma Tabela de preços (`vehicle_categories.daily_cents`). Um botão novo na barra lateral só duplicaria o caminho.

## Regras que não mudam

- **O sistema só sugere.** Nenhum preço publicado muda sozinho: não há rotina agendada, e salvar regras ou gerar sugestões não altera a Tabela de preços.
- **O aceite é de uma pessoa** com `precos.aprovar`. Ao aceitar, a diária da categoria é gravada pela **mesma função** da Tabela de preços (`saveCategory`, em `src/lion/catalog.js`). Não existe outra tabela de preços.
- **Histórico:** cada mudança grava antes → depois, quem, quando, o motivo e a origem (`price_history`). Mudança feita à mão em ⚙️ Tabela de preços também entra, com origem "manual".
- **Cotações e pedidos já feitos não mudam.** O pedido de reserva guarda a própria cotação (`quote_json`, `total_cents`).
- **Nada é apagado.** Sugestão rejeitada, ignorada ou substituída continua guardada. Temporada que não vale mais é desativada.
- **Nada é inventado.** Não há preço de concorrente nem dado de mercado. O custo vem da Frota/rentabilidade ou do que a empresa informou. Comparar com o mercado precisaria de uma fonte externa (⛔ pendência).
- O **Lion (IA)** não vê, não sugere e não aprova nada aqui.
- Tudo fica na auditoria (`audit_log`, ações `precificacao.*`).

## Permissões

| Permissão | O que libera | Coluna em Ajustes › Usuários |
|---|---|---|
| `precos.ver` | Ver a aba: custo, equilíbrio, ocupação, sugestões, simulador e histórico; **gerar** sugestões (gerar não muda preço) | **Precificação (ver)** |
| `precos.aprovar` | Alterar as regras e as temporadas; **aceitar**, rejeitar ou ignorar sugestões (o aceite grava a diária na Tabela de preços) | **Aprova preços** |

- As duas são **só de pessoas** (`HUMAN_ONLY`). O administrador tem as duas; o atendente comum, nenhuma.
- Editar a Tabela de preços à mão continua exigindo `precos.gerenciar`, como antes.

## Como o preço é calculado

**1. Custo mensal por carro da categoria**

- O carro da 🚗 Frota entra na categoria comercial pelo campo **categoria** do carro. Vale o código, o nome ou os **apelidos** das regras, sem diferença de maiúsculas e acentos. Exemplo: "Popular", "popular" e "Hatch" (se "Hatch" estiver nos apelidos).
- Os custos vêm da 🚗 **Rentabilidade** (`profitability`) na janela escolhida (90, 180 ou 365 dias; padrão 180):
  - manutenção e peças do estoque;
  - combustível pago pela empresa;
  - pedágios;
  - multas não cobradas;
  - pagamentos a fornecedores com a placa;
  - **custo fixo mensal** do carro (parcela, rastreador e outros);
  - **seguro** e **IPVA/licenciamento** dos documentos do carro, rateados pela vigência (149; mesma função da Rentabilidade, do TCO e do BI: `src/frota/custos-documentos.js`). Aparecem como partes próprias do custo. **150 (P-64):** o seguro inclui a parte de cada carro nas apólices de 🛡️ Sinistros e seguros (prêmio dividido automaticamente entre os carros cobertos), com o mesmo valor da Rentabilidade; documento de seguro ligado à apólice não soma.
  - **pneus** (compra, recapagem e conserto, aba 🛞 da Frota) — incluídos por decisão do dono em 20/12/2026 (P-63), com o mesmo valor da Rentabilidade; parte própria "Pneus".
- A soma é dividida pelos dias dos carros na frota e multiplicada por 30.
- Soma-se a **depreciação mensal por carro**, que a empresa informa nas regras. A Frota não tem campo de depreciação.
- Sem nenhum carro da Frota na categoria, o sistema usa o **custo mensal** dos veículos da Tabela de preços (média pelas unidades).

**2. Ponto de equilíbrio (diária)** = custo mensal por carro ÷ (30 × ocupação esperada).

A ocupação esperada é a das regras. Se ficar vazia, vale a ocupação real dos últimos 90 dias. Sem custo ou sem ocupação, não há sugestão, e a tela diz o que falta.

**3. Piso** = equilíbrio × (1 + margem mínima).

A sugestão **nunca** fica abaixo do piso. Isso vale também para o valor por dia das tarifas semanal e mensal.

**4. Sugerida** = equilíbrio × (1 + margem alvo) × (1 + ajustes). Os ajustes se somam:

- **Ocupação:** faixas configuráveis, por exemplo ≥ 85% → +10% e < 50% → −10%. O "de" conta, o "até" não. A ocupação usada nas faixas pode ser a dos últimos 30 dias, a dos últimos 90 dias ou a futura.
- **Sazonalidade:** temporadas, feriados e datas cadastradas, com percentual. Podem repetir todo ano (a virada de ano funciona, como 20/12 → 10/01) ou ter data fixa. Valem para todas as categorias ou para uma só.
- **Antecedência:** faixas de dias entre o pedido e a retirada. Aparecem **só no simulador** e na linha "por antecedência", porque a Tabela de preços tem uma diária só.

O resultado é limitado ao **teto**, mas o piso vence o teto (a tela avisa quando o teto está abaixo do piso). Arredonda para cima em R$ 1.

**5. Duração**

- Semanal = diária × 7 com o desconto semanal.
- Mensal = diária × 30 com o desconto mensal.
- O simulador usa a mensal a partir de 30 diárias e a semanal a partir de 7.
- A cotação oficial continua sendo a da Tabela de preços: diária × dias com o desconto progressivo de sempre (docs/REGRAS-DE-PRECIFICACAO.md).

**6. Ocupação mostrada**

- Últimos 30 e 90 dias.
- Mês a mês nos últimos 12 meses (gráfico), com o mesmo mês do ano passado quando houver dados.
- **Futura** (próximos 30 dias): diárias dos pedidos confirmados e dos aprovados ainda válidos ÷ (carros da categoria × 30).

**7. Impacto estimado** = dias locados por mês na ocupação atual × (sugerida − atual).

É uma **estimativa**: supõe que a ocupação não muda com o preço novo.

## Fluxo

1. Quem tem "Aprova preços" preenche as **Regras** da categoria: margem alvo, margem mínima, teto, ocupação esperada, depreciação, janela do custo, faixas, antecedência, descontos semanal e mensal e apelidos na Frota.
2. **🔄 Gerar sugestões** (para todas as categorias ou só uma) grava sugestões **pendentes**:
   - a mesma sugestão já pendente não se repete;
   - uma diferente substitui a anterior, que fica como "substituída";
   - categoria cuja diária já é a sugerida não ganha sugestão.
3. **Aceitar:**
   - mostra antes → depois e pede o motivo (opcional);
   - pergunta se grava também as tarifas semanal e mensal **de referência** nos veículos ativos da categoria;
   - recusa se a diária da categoria mudou depois da sugestão (`PRECO_MUDOU`) ou se o valor conferido na tela não é o da sugestão (`VALOR_DIVERGENTE`).
4. **Rejeitar** (motivo obrigatório) ou **Ignorar**: nenhum preço muda e a sugestão fica guardada.

Veículos com **diária própria** na Tabela de preços não mudam com a diária da categoria. A tela mostra quantos são.

## Painel e relatório

- **Painel do Comercial:** cartão "Precificação: sugestões de preço pendentes", com as categorias cuja diária publicada está abaixo do piso. Aparece só para empresas que já salvaram alguma regra.
- **📈 Relatórios** (📊 Orçamento e BI): "Precificação por categoria", com custo, equilíbrio, piso, sugerida, atual, diferença, ocupação e impacto. Exige `relatorios.ver` mais `precos.ver` ou `precos.aprovar`. É um retrato de hoje: o período não se aplica.

## API (`/api/precificacao`, com login)

| Rota | Permissão |
|---|---|
| `GET /visao?date=` — todas as categorias, temporadas e totais | ver |
| `GET /categorias/:id?date=&lead_days=` — análise, histórico e sugestões da categoria | ver |
| `PUT /regras/:categoryId` | aprovar |
| `GET/POST /temporadas`, `PUT /temporadas/:id` (desativar = `active: false`) | ver / aprovar |
| `POST /simular` `{ category_id, date, lead_days, days }` — não grava nada | ver |
| `GET /sugestoes?status=&category_id=`, `GET /sugestoes/:id` | ver |
| `POST /sugestoes/gerar` `{ category_id?, date? }` | ver |
| `POST /sugestoes/:id/aceitar` `{ reason, expected_cents, apply_models }` | aprovar |
| `POST /sugestoes/:id/rejeitar` `{ reason }` ou `{ ignore: true }` | aprovar |
| `GET /historico?category_id=` | ver |

## Tabelas (migração 056)

- `price_rules`: regras por categoria.
- `price_seasons`: temporadas, feriados e eventos.
- `price_suggestions`: sugestões, com a explicação em `breakdown_json`.
- `price_history`: mudanças de preço.

Nenhuma coluna nova nas tabelas existentes.


## Temporadas na cotação (opção `rent_temporada_cotacao`, migração 110) — DESLIGADA por padrão
- Fica em Locações › 🔧 Opções. Quem liga é `precos.aprovar`, e a mudança vai para a auditoria. O Lion nunca liga.
- **Desligada:** a cotação, o total e o hash ficam **idênticos** aos de antes (há teste).
- **Ligada:** para cada diária, soma os percentuais das temporadas ativas que valem naquele dia (dia de Cuiabá; da categoria ou de todas). O ajuste da locação é `diárias × média dos percentuais`, arredondado em centavos, e nunca deixa a locação negativa. A cotação mostra a locação base e a linha "Temporada/feriado", e o contrato também mostra essa linha. Entra na mesma conta da tarifa semanal/mensal (`rent_tarifa_periodo`), sobre a locação já calculada.
- **Prorrogação, devolução antecipada e troca de categoria (frente 115):** com a opção **ligada**, o cálculo pelo preço congelado (`frozenTotal` em `src/rent/locacoes.js`) também aplica a temporada:
  - as diárias que **já estavam na proposta** usam o percentual **congelado** nela. Se a proposta não teve temporada, o percentual é 0. Mudar a temporada depois não muda essas diárias;
  - as diárias **a mais** da prorrogação usam as temporadas cadastradas **agora**, pela data (retirada + n dias, dia de Cuiabá) e pela categoria do pedido;
  - na troca de categoria, o veículo novo usa a cotação do momento, já com a temporada;
  - o detalhe mostra `season_old_cents`/`season_new_cents` (prorrogação) ou `old_season_cents`/`new_season_cents` (troca).
  Com a opção **desligada**, valores, detalhe gravado e hash da proposta ficam **idênticos** aos de antes (teste `test/sobras3-temporada.test.js`). As diárias extras por **atraso** no fechamento continuam pela diária da proposta, sem temporada.
- Código: `seasonAdjustment`/`seasonDayPcts` em `src/lion/pricing.js`, `seasonFor`/`seasonDaysFor` em `src/lion/catalog.js`, `frozenTotal` em `src/rent/locacoes.js`.

## Tarifa por calendário (frente 183, migrações `183_tarifa_calendario` e `183_b_tarifa_calendario_padrao`)

Decisão do dono de 22/12/2026 (seção 10 de `docs/DECISOES-2026-12-21.md`): a diária da locação varia sozinha por **regra de calendário** — acréscimo percentual em fins de semana, feriados e datas comemorativas. "Randomiza" foi entendido como variação automática por regra (não há sorteio de preço).

- **Onde fica:** 🦁 Comercial › 💡 Precificação › aba **📅 Tarifa por calendário**. Só aparece para quem tem a permissão `precos.calendario` (só pessoa; o administrador tem). O Lion só lê o preço calculado, nunca altera a regra.
- **Regra por empresa:** ligada/desligada; percentual do fim de semana e quais dias da semana contam; lista de datas (feriado ou data comemorativa; data única ou intervalo; nome; percentual próprio; repetir todo ano; ou **móvel**, contada em dias a partir do domingo de Páscoa — Carnaval, Semana Santa, Corpus Christi — sem cadastrar ano a ano).
- **Padrão do dono** (percentuais e períodos informados e confirmados por ele em 22/12/2026): fim de semana (sábado e domingo) **15%**; feriados nacionais de data fixa (01/01, 21/04, 01/05, 07/09, 12/10, 02/11, 15/11, 20/11, 25/12) **25%**; Natal e final de ano (20/12 a 05/01), Carnaval (sábado à quarta-feira de cinzas) e Semana Santa (quinta-feira ao domingo de Páscoa) **50%**. Nasce **ligado** em toda empresa que ainda não tem cadastro próprio (as existentes pela migração `183_b`; empresa criada depois, na primeira leitura). Empresa que já mexeu na regra nunca é sobrescrita. Tudo é editável na tela.
- **Cálculo (função única `calendarSurcharge` em `src/lion/pricing.js`):** cada diária recebe **o maior** percentual aplicável ao seu dia (um não soma sobre o outro); acréscimo da diária = diária × % ÷ 100, em centavos, arredondado meio para cima por diária; o acréscimo da locação é a soma. Diária *i* = data (horário de Cuiabá) da retirada + *i* dias. O acréscimo faz parte da locação (entra na base do desconto progressivo, como a diária) e aparece discriminado como **"Acréscimo de calendário"** na cotação do painel, no texto enviado ao cliente, na proposta/contrato e em `quote.rental.calendar` (dia a dia).
- **Mesmo cálculo em todos os canais:** site, Lion e painel cotam por `quoteFromCatalog` → `calendarioDaCotacao`; a prévia da tela usa a mesma função.
- **Desligada:** o preço é exatamente o de tabela (a cotação não ganha nenhuma chave nova). A prévia continua mostrando o que valeria.
- **Não se aplica:** Tarifa Acordo com cliente (preço negociado); contrato master Fleet (cálculo próprio); locação cobrada pela tarifa semanal/mensal (o preço é o do período); cotação sem data de retirada. **Não altera** contratos, reservas aprovadas nem propostas já emitidas: o cálculo congelado (`frozenTotal`) usa os percentuais guardados na proposta; só as diárias **a mais** de uma prorrogação seguem a regra do dia em que são vendidas; a troca de categoria usa os mesmos percentuais congelados dos dois lados.
- **Temporadas da Precificação (opção `rent_temporada_cotacao`, 110):** é outra regra. Com as duas ligadas, os dois ajustes entram na cotação; a tela avisa para não cobrar o mesmo feriado duas vezes.
- **Auditoria:** `tarifa_calendario.padrao_dono`, `.ligada`, `.desligada`, `.config`, `.data_criada`, `.data_alterada`, `.data_excluida` (com antes/depois).
- **API (`/api/tarifa-calendario`, com login e a permissão):** `GET /` · `PUT /config` · `GET /previa?retirada=&devolucao=&diaria=` · `POST /datas` · `PUT /datas/:id` · `DELETE /datas/:id` · `GET /posso`.
- **Código e testes:** `src/tarifa-calendario-183.js`, `public/frente183.js`, `public/css/183.css`; `test/183-tarifa-calendario.test.js`.


### Transparência do acréscimo para o cliente e para o atendente (frente 193, P-183h)

Nada do valor calculado mudou: só a exibição. A composição é lida da cotação já calculada (`composicaoDaCotacao`, `calendarFaixas193` e `calendarAviso193` em `src/lion/pricing.js`) e a soma das linhas é **exatamente** o total, em centavos.

- **API da cotação** (`POST /api/lion/quote`): a resposta traz `composicao` = `{ dias, diaria_base_cents, locacao_base_cents, locacao_cents, calendario: { cents, faixas: [{ nome, tipo, pct, diarias, datas, cents }], diarias: [{ dia, data, base_cents, pct, motivo, acrescimo_cents, diaria_cents }], aviso } | null, linhas: [{ chave, rotulo, cents }], total_cents, confere }`. A composição **não** entra na proposta gravada (`quote_json`) nem no hash da proposta.
- **Pedido de reserva** (`GET /api/lion/reservations/:id`): mesma `composicao`, ao lado de `quote`.
- **Painel** (cotação e pedido): linha "Locação (diária base R$ … × n)" e uma linha "Acréscimo de calendário" por faixa (motivo, percentual, datas e valor) — `calendarioLinhas193` em `public/frente183.js`.
- **PDF e e-mail da reserva** (`src/reservas-175.js`): a linha "Locação" abre em diária base + acréscimo por faixa.
- **Proposta pelo WhatsApp e cotação do Lion** (`proposalText` em `src/lion/routes.js`, `quoteText` em `src/lion/agent.js`): diária base, linha do acréscimo e a frase fixa "O período inclui acréscimo de calendário sobre a diária base: …". Na lista de opções do Lion, uma frase fixa avisa que os valores já incluem o acréscimo. Texto fixo, sem IA.
- **Site** (Minha conta › Minhas reservas, `GET /portal/api/me/reservas`): cada reserva com acréscimo traz `calendario: { diaria_base_cents, dias, cents, faixas }` e a página escreve a explicação embaixo do valor (`site-aluguenasal/html/assets/js/portal.js`, versão `?v=20261222b`). O site é publicado à parte.
- A página pública de reserva do site (`reservar.html`) não mostra preço (a equipe confirma os valores), por isso não mudou.
- Testes: `test/193-composicao-calendario.test.js`.

## Reajuste da tarifa base em lote, como proposta (frente 226, migração `226_tarifa_lote`)

Equivale ao "Alterar Tarifa Base" do Gerenciador de Tarifas do LOCAVIA (manuais 12 e 17), com uma diferença de
desenho: **o lote nunca muda preço**. Ele cria uma sugestão pendente por categoria, na mesma fila da aba Sugestões, e
cada uma só vira preço quando uma pessoa com "Aprova preços" aceita (função de sempre, `acceptSuggestion`: confere se a
diária mudou depois da proposta, passa pela alçada de preço, grava a Tabela de preços, o histórico e a auditoria).

- **Onde:** 🦁 Comercial › 💡 Precificação › Sugestões › **📦 Reajuste em lote** (`public/precificacao.js`, `lote226`).
- **Regra do lote:** acréscimo ou desconto; em percentual ou em valor (R$); arredondamento opcional (real, R$ 5,00 ou
  R$ 10,00 mais próximos); motivo obrigatório; categorias escolhidas (padrão: todas as ativas).
- **Prévia** (`POST /api/precificacao/lote/previa`): diária atual, diária proposta e diferença de cada categoria; quantos
  veículos têm diária própria (não mudam); qual sugestão pendente seria substituída; o que fica de fora e por quê
  (categoria inativa, sem diária publicada, diária nova zerada ou negativa, diária que não muda). Nada é gravado.
- **Criar propostas** (`POST /api/precificacao/lote/propor`): grava o lote (`price_batches`: quem, quando, regra, motivo)
  e uma linha em `price_suggestions` por categoria, com `batch_id`. A tela manda de volta o que a pessoa viu na prévia;
  se algum preço mudou no meio do caminho, a resposta é 409 `PREVIA_DESATUALIZADA`.
- **Lotes propostos** (`GET /api/precificacao/lote`): cada lote com quantas propostas estão pendentes, aceitas, rejeitadas.
- **Quem:** propor exige "Editar tabela de preços" (`precos.gerenciar`) ou "Aprova preços" (`precos.aprovar`); ver os
  lotes, qualquer permissão da Precificação; aceitar, só `precos.aprovar`. Só pessoas: o Lion, as rotinas e as
  integrações recebem 403. Auditoria: `precificacao.lote_proposto`.
- **O que o lote não faz:** não mexe em veículo com diária própria nem em tarifa semanal/mensal (o aceite de proposta de
  lote ignora "gravar também nos veículos"); não cria faixa de dias nem hora extra; não altera Tarifa Acordo.
- **Travas contra erro de digitação** (não são regra comercial): desconto abaixo de 100%; acréscimo em percentual de até
  100%; a diária nova precisa ser maior que zero.
- Testes: `test/226-a-tarifa-lote.test.js`.

## Pendências e decisões para o dono

- ⛔ **Preço de mercado/concorrentes:** depende de uma fonte externa de dados. Nada é inventado.
- **Depreciação:** informada por categoria (valor mensal por carro). Calcular pela compra e pela FIPE ficaria para depois.
- **Semanal e mensal:** a categoria comercial só tem a diária. As tarifas semanal e mensal sugeridas ficam como **referência** nos veículos, se a pessoa escolher no aceite. A cotação oficial continua com o desconto progressivo.
- **Quem gera sugestões:** quem tem `precos.ver` pode gerar, porque gerar não muda preço. Aceitar exige `precos.aprovar`.
- Sem "quatro olhos": quem gera pode aceitar se também tiver `precos.aprovar`.
- As faixas, temporadas e percentuais começam **vazios**. A empresa cadastra tudo.
- **Temporadas na cotação:** prontas, mas desligadas. Ligar é decisão do dono (Locações › Opções).
