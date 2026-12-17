# Combustível, pedágio e logística (Missão M12)

Duas abas novas na 🚗 Frota:

- **⛽ Combustível e pedágio**: abastecimentos e pedágios por placa, consumo (km/l), alertas e importação de arquivo.
- **🚚 Entregas e retiradas**: agenda de entregas e retiradas de veículos, com motorista e situação.

O detalhe de cada veículo também ganhou o bloco **⛽ Combustível e pedágio**, com o consumo médio, o último consumo, os litros e o custo do mês e os últimos abastecimentos.

Não há integração com operadoras de cartão de combustível nem de tag de pedágio. Entram nessa lista Sem Parar, ConectCar, Veloe, Ticket Log e outras: nenhuma API está disponível. Tudo entra **à mão** ou pela **importação do arquivo exportado** pela operadora (CSV ou XLSX).

Código: `src/frota/combustivel.js` (abastecimentos, pedágios e importação) e `src/frota/logistica.js` (agenda), com a tela em `public/combustivel.js`. A migração é a `054_combustivel_logistica` e os testes ficam em `test/combustivel-logistica.test.js`.

## Abastecimentos

Campos de cada abastecimento:
- data e hora;
- km do painel;
- litros e valor;
- combustível;
- posto;
- forma de pagamento e cartão (final ou nome);
- quem abasteceu: colaborador do 👥 RH, usuário do sistema, cliente ou um nome livre;
- **tanque cheio**.

- **Km do carro**: se o km informado for maior que o do carro, ele sobe. Lançamento antigo nunca volta o hodômetro, a mesma regra da Frota.
- **Consumo (km/l)**: é calculado só entre dois abastecimentos de **tanque cheio** com km. Fórmula: distância entre os dois ÷ litros colocados depois do primeiro cheio até o segundo, inclusive. Os parciais do meio entram nessa soma de litros.
  Exemplo: cheio aos 10.000 km, parcial de 10 L aos 10.200 km, cheio de 30 L aos 10.500 km. O consumo é 500 km ÷ 40 L = 12,5 km/l.
- **Média do carro**: soma das distâncias ÷ soma dos litros dos trechos medidos.
- **Alertas**:
  - **Consumo fora da média**: o trecho difere mais de 25% da média dos **outros** trechos do mesmo carro. Só é acusado com pelo menos 3 trechos medidos.
  - **Km regressivo**: o km é menor que o de um abastecimento anterior.
  - **Acima do tanque**: os litros passam de 105% da capacidade do tanque. A capacidade fica em "Tanque (litros)", em Frota › Editar dados, e é opcional.
- **Pago pelo cliente** (forma de pagamento "Pago pelo cliente"): entra só no consumo, **não** é custo do carro.
- **Repetido**: o sistema avisa quando já existe um abastecimento com a mesma placa, data/hora e valor. A pessoa pode confirmar e lançar mesmo assim.
- **Cancelar**: o lançamento errado não é apagado. Ele fica "cancelado", com o motivo, quem cancelou e quando, e sai das contas.

## Pedágios

Campos de cada pedágio: data e hora, praça, valor, operadora da tag (texto) e número da tag.

- O sistema procura **quem estava com o carro** na data, pelas saídas da Frota. É a mesma regra das multas: a saída mais recente que cobre a data, sem contar reservas.
- Se era **locação** (ou carro substituto) de cliente, o pedágio fica **"Repassar ao cliente"**, com o nome e o CPF/CNPJ da saída. Se o carro estava na locadora ou em uso interno, fica **"Custo da empresa"**. A equipe pode trocar entre os dois.
- A ligação é feita **por data**, não por hora. No dia em que um carro é devolvido e sai de novo, vale a saída mais recente. Confira esses casos.
- **Conta a receber do repasse**: uma pessoa marca os pedágios "repassar" do mesmo cliente e da mesma placa e clica em "🧾 Conta a receber dos marcados".
  - Para isso, precisa de **Edita frota** e do **Financeiro (lançar)**.
  - O sistema cria **uma** conta a receber no 💰 Financeiro, **em aberto** e **oculta** na Minha conta (`source='pedagio'`, com a placa).
  - Os pedágios passam a "Repassado".
  - **Nada é cobrado sozinho**. A baixa só acontece quando alguém registrar o recebimento no Financeiro.
- Um pedágio repassado não pode voltar a "custo" nem ser cancelado enquanto a conta a receber existir. A conta deve ser cancelada no Financeiro antes.

## Importação de arquivo (CSV/XLSX)

Aba ⛽ › 📤 Importar arquivo. Funciona com o arquivo exportado do portal da operadora.

- As colunas são reconhecidas **pelo título**, com apelidos e sem diferença entre acentos e maiúsculas:
  - **Combustível**: Placa, Data (pode vir com a hora: "15/12/2026 08:15"), Litros/Quantidade e Valor/Valor total são obrigatórias. Também lê Hora, Km/Hodômetro, Combustível/Produto, Posto/Estabelecimento, Cartão, Motorista e Tanque cheio.
  - **Pedágio**: Placa, Data e Valor/Tarifa são obrigatórias. Também lê Hora, Praça/Local, Operadora/Concessionária e Tag.
- Separador `;`, `,` ou tabulação; números brasileiros (1.234,56) ou da planilha; datas DD/MM/AAAA, AAAA-MM-DD ou número de série do Excel.
- **🔍 Conferir antes**: mostra a prévia (até 50 linhas), quantas seriam lançadas, quantas são repetidas e quais linhas têm erro, sem gravar nada.
- **Sem duplicar**: a mesma placa + data/hora + valor é pulada, tanto dentro do arquivo quanto em relação ao que já foi lançado. Importar o mesmo arquivo de novo não duplica nada.
- **Relatório de erros**: número da linha, placa e motivo. Exemplos: placa inválida, placa não cadastrada na Frota, data inválida, litros ou valor faltando. Placa que não está na Frota **não** é cadastrada sozinha.
- **Tanque cheio**: a maioria dos arquivos de cartão não traz essa coluna. A opção "Considerar tanque cheio quando o arquivo não diz" marca todas as linhas como tanque cheio. Sem ela, nenhuma é marcada e o consumo só aparece quando houver tanques cheios lançados.
- Cada importação fica registrada em "Últimas importações", com arquivo, linhas, lançadas, repetidas, erros e quem importou. Na importação de combustível, a forma de pagamento é "Cartão de frota" e o motorista do arquivo vira "quem abasteceu" em texto livre.

## Rentabilidade por carro (um caminho só)

A 📈 Rentabilidade (`src/frota/rentabilidade.js`) lê os custos **direto destas tabelas**. Elas são o único caminho do custo de combustível e pedágio:

- **Combustível**: soma dos abastecimentos **ativos** pagos pela **empresa** no período. "Pago pelo cliente" e cancelados não entram.
- **Pedágios**: soma de **todos** os pedágios ativos do período, porque a tag é da empresa e quem paga a operadora é a SAL. Os que estão "a repassar" aparecem à parte, como informação, e não descontam.
- **Repasse ao cliente**: vira **receita** só quando a conta a receber existe. Ela entra pelo caminho normal das cobranças do Financeiro com a placa. Sem conta a receber, não há receita.
- **Sem contar duas vezes**:
  - Uma conta a **pagar** com `source` `combustivel` ou `pedagio` é ignorada pela rentabilidade.
  - Uma conta a pagar **manual** com a placa a um posto ou à operadora **seria contada de novo**. Exemplo: a fatura do cartão lançada com a placa. Lance a fatura do cartão **sem placa**: o custo por carro vem da aba ⛽.
  - O caixa (M08), com a categoria "Combustível", não entra na rentabilidade por carro.

## Entregas e retiradas (logística)

- Cada tarefa é uma **entrega** (levar o carro ao cliente) ou uma **retirada** (buscar o carro com o cliente). Campos:
  - data e hora;
  - local/endereço;
  - veículo;
  - cliente e telefone;
  - contrato ou reserva;
  - **motorista**: colaborador do 👥 RH, usuário do sistema ou um nome.
- **Situação**: agendada → em rota → concluída; agendada ou em rota → cancelada, com motivo. Encerrada não volta. Nada é apagado e cada mudança fica no histórico da tarefa.
- **Ao concluir**: km e nível de combustível (em oitavos, como na vistoria), ambos opcionais. O km do carro sobe se for maior.
  - Se o carro teve uma **vistoria** no dia, ela fica ligada à tarefa: a de saída para entrega, a de devolução para retirada. A agenda mostra o link "📸 vistoria".
- **Agenda por dia**: hoje e os próximos dias (1, 7, 14 ou 30), com as **atrasadas** no topo. Atrasada é o que ficou agendado ou em rota com data passada. O filtro "Só as minhas" mostra as do motorista logado.
- **Sugestões sem agendamento** (nada é agendado sozinho):
  - reservas **aprovadas, aguardando pagamento ou confirmadas**: o início vira entrega e o fim vira retirada, no horário de Cuiabá;
  - saídas da Frota com devolução prevista no período viram retirada.
  "Agendar" abre o formulário preenchido; a pessoa confere e agenda (aceitar a sugestão). Uma reserva tem no máximo uma entrega e uma retirada ativas.
- **Local do pedido de reserva** (Missão 074, ver `docs/APROVACAO-E-PAGAMENTOS.md`, seção "Local de entrega e retirada"):
  - retirada "**entrega no endereço**" → a sugestão de entrega vem com o endereço e o ponto de referência no local, o **horário combinado** no lugar da hora da reserva, e na observação o link do mapa, a unidade, o horário combinado, a taxa de entrega informada e a observação do local;
  - devolução "**retirada no endereço**" → o mesmo para a retirada;
  - "**na loja/unidade**" → **não há sugestão** daquela ponta (o cliente vai até a loja);
  - local ainda não informado → sugere como antes, sem local, e a pessoa preenche;
  - a tarefa agendada a partir da sugestão fica **ligada ao pedido** (`reservation_id`) e aparece no cartão "📍 Local de entrega e retirada" do pedido;
  - **saída ligada ao pedido** (migração 070): a retirada passa a vir da saída (com a placa e a devolução prevista da saída) e, se o pedido diz "retirada no endereço", com o endereço do pedido; se diz "na loja", não há sugestão. Enquanto o carro do pedido está na rua, a retirada não é sugerida duas vezes, e depois que o carro saiu não se sugere mais a entrega;
  - nada é criado sozinho. Tarefa já agendada não muda quando o local do pedido muda.
- **Tarefa para o motorista**: opcional, em 📋 Tarefas, com prazo no dia e vínculo com a placa. Só é criada quando o motorista é usuário do sistema, ou colaborador do RH ligado a um usuário.

## Permissões

| Permissão | O que libera | Quem tem |
|---|---|---|
| `frota.ver` (já existia) | Ver abastecimentos, pedágios, consumo e importações | Todo atendente |
| `frota.editar` (já existia, "Edita frota") | Lançar e cancelar abastecimentos e pedágios, mudar o destino do pedágio, importar arquivos, capacidade do tanque | Admin e quem for marcado |
| `frota.editar` + `financeiro.editar` | Lançar a conta a receber do repasse de pedágios | Admin e quem tiver as duas |
| `logistica.ver` (nova) | Ver a agenda de entregas e retiradas; **o motorista** (usuário) inicia e conclui a **sua** tarefa | Admin e quem for marcado (só pessoas) |
| `logistica.gerenciar` (nova) | Agendar, editar, escolher o motorista, mudar a situação de qualquer tarefa, cancelar e criar a tarefa do motorista | Admin e quem for marcado (só pessoas) |

Por que combustível e pedágio reaproveitam a permissão da Frota: são lançamentos do dia a dia do carro, como manutenções e multas, e quem edita a frota já lança km, saídas e devoluções. A logística ganhou permissão própria para que motoristas vejam só a agenda, sem editar a frota.

As duas permissões de logística são **só de pessoas** (`HUMAN_ONLY`). O Lion não vê combustível, pedágio nem logística, porque `frota.ver` não está entre as permissões dele. Ele também nunca cobra pedágio.

## Painel

O cartão **"Combustível, pedágio e entregas"** mostra:
- o custo de combustível no mês (pago pela empresa);
- os pedágios a repassar (quantidade e valor);
- as entregas e retiradas de hoje;
- as atrasadas;
- os alertas de consumo do mês.

Ele aparece para quem já lançou algo.

## Dados (migração 054)

- `fleet_vehicles.tank_liters`: capacidade do tanque, opcional.
- `fleet_fuelings`: abastecimentos. Litros em mililitros (`liters_milli`), valor em centavos, `paid_by` (empresa/cliente), `dedupe_key` (placa|data|hora|centavos) com índice único entre os ativos, e `status` ativo/cancelado.
- `fleet_tolls`: pedágios. `charge` vale empresa, repassar ou repassado, com `fin_entry_id`, `use_id`, cliente e `dedupe_key`.
- `fleet_cost_imports`: registro de cada importação, com os erros em JSON.
- `fleet_logistics`: entregas e retiradas, com motorista, km, combustível, vistoria, tarefa e histórico em JSON. Índice único de reserva + tipo entre as não canceladas.

## API (resumo)

`/api/combustivel`:
- `GET /meta`, `GET /resumo`
- `GET|POST /abastecimentos`, `POST /abastecimentos/:id/cancelar`
- `GET /veiculos/:id`
- `GET|POST /pedagios`, `GET /pedagios/:id`, `PUT /pedagios/:id/destino`, `POST /pedagios/:id/cancelar`, `POST /pedagios/repassar`
- `GET /importacoes`, `POST /importar` (multipart: `file`, `kind`=combustivel|pedagio, `dry_run`, `full_tank_default`)

`/api/logistica`:
- `GET /meta`, `GET /resumo`
- `GET /agenda`, `GET /sugestoes`
- `POST /tarefas`, `GET|PUT /tarefas/:id`
- `POST /tarefas/:id/situacao` (`status`=em_rota|concluida|cancelada)
- `POST /tarefas/:id/tarefa`

## Fora do escopo / pendente

- ⛔ Integração com as operadoras de cartão de combustível e de tag (Sem Parar, ConectCar, Veloe, Ticket Log etc.): não há API disponível. Só arquivo exportado.
- Local de entrega/retirada na reserva do site/Lion: a reserva não tem esse campo e o local é digitado na agenda.
- Ligação por **hora** do pedágio com a saída do carro: a Frota registra saída e devolução só por data.
- Roteirização ou mapa das entregas: não feito.
