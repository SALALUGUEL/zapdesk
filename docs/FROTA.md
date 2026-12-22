# 🚗 Frota e manutenção

Menu lateral **🚗 Frota**. Mostra cada veículo da locadora: com quem está, quando faz a próxima revisão, o que foi gasto com ele e o que está vencendo (IPVA, licenciamento, seguro).

## Quem pode o quê

| Permissão | Quem tem | O que libera |
|---|---|---|
| `frota.ver` | todo atendente | ver veículos, pendências, agenda e detalhes |
| `frota.editar` | administrador, ou quem tiver **Edita frota** ligado em Ajustes › Usuários | cadastrar e editar veículos, lançar manutenções, registrar saídas e devoluções, importar a planilha, planos preventivos, documentos, chaves, valor de mercado, iniciar venda/baixa, anúncio e propostas |
| `frota.vender` | administrador, ou quem for ligado em 🏷️ Renovação e venda › "Quem pode vender/baixar carro" | **só pessoas** (o Lion nunca): aceitar proposta de compra, concluir a venda ou outra baixa, cancelar com proposta aceita e mudar a política de renovação |
| `frota.lote` | administrador, ou quem for ligado em Ajustes › Usuários | **só pessoas** (o Lion nunca): mudar a unidade ou a situação de vários carros de uma vez (141) |

## Abas

- **Veículos**: lista com situação (Disponível, Locado, Reservado, Em manutenção, Sinistrado, Uso interno, Inativo, Vendido), com quem está, km, próxima revisão e pendências. Clique num cartão do alto para filtrar.
- **📊 Disponibilidade** (134): quadro da frota agora — indicadores (disponíveis e % da frota ativa, locados e % de ocupação no momento, reservados, em manutenção, sinistrados, voltam hoje e devoluções atrasadas), tabela **por unidade** com barra de distribuição e colunas por situação com o cartão de cada carro (placa, modelo, unidade, com quem está e quando volta). Filtra por unidade e categoria; clicar num carro abre a ficha. Usa a mesma lista da aba Veículos (respeita o escopo de unidade do funcionário); vendidos e inativos ficam fora do quadro. Só leitura.
- **Pendências**: o que precisa de ação, com os vencidos primeiro:
  - revisão chegando (faltando 1.000 km ou 15 dias) ou já vencida;
  - IPVA, licenciamento ou seguro vencendo em até 30 dias, ou já vencidos;
  - devolução atrasada (a data prevista já passou e o carro não voltou).
- **Agenda**: saídas, devoluções previstas e manutenções agendadas dos próximos dias. Devoluções e manutenções atrasadas também aparecem.
- **🔧 Ordens de serviço** (só quem tem a permissão): OS de manutenção com oficina, orçamento, aprovação, execução e custo. Veja [MANUTENCAO.md](MANUTENCAO.md). O detalhe de cada veículo mostra as OS dele e o botão **➕ Abrir OS**.
- **🛡️ Sinistros e seguros** (só quem tem a permissão): apólices com alerta de vencimento e sinistros com andamento, decisões humanas e carro "Sinistrado". Veja [SINISTROS.md](SINISTROS.md). O detalhe de cada veículo mostra as apólices e os sinistros dele. O vencimento do seguro do carro acompanha a apólice ativa mais longa.
- **🗓️ Preventiva**: agenda automática dos itens do plano de manutenção preventiva de cada modelo e os planos. Veja abaixo.
- **📄 Documentos e chaves**: documentos vencendo/vencidos da frota inteira, carros sem data de IPVA/CRLV/seguro e chaves fora do quadro.
- **🏷️ Renovação e venda**: desmobilizações em andamento (venda ou baixa), candidatos à renovação e a política de renovação.
- **Importar planilha**: veja abaixo.

**Ficha do veículo** (134): no topo, a foto (a lateral/frente da vistoria mais recente com fotos; sem vistoria, um ícone), a placa, a situação, modelo, unidade, pendências e os atalhos (✏️ Editar dados, 📋 Criar tarefa, 📸 Fazer vistoria), com quatro indicadores (km atual, próxima revisão, com quem está e gasto com manutenção). O resto fica em abas: **📋 Dados**, **🔑 Locação e uso** (com quem está, devolução, caução, saída/reserva e histórico de uso), **📸 Vistorias**, **🔧 Manutenção** (OS, manutenções lançadas, pneus, recall e garantias), **📄 Documentos e custos** (preventiva, documentos, chaves, TCO, combustível, sinistros e proprietário) e **🗂️ Histórico** (multas e pedidos com a placa). A aba escolhida continua aberta depois de salvar. No celular a lista de veículos vira cartões. Confirmações e motivos usam as janelas do padrão SAL (docs/UX-PADRAO.md) em vez das do navegador.

O selo vermelho no botão 🚗 do menu conta as pendências. Elas também aparecem no **📊 Painel** (Comercial), no grupo "Agora".

## Revisão

- Cada veículo tem "revisão a cada X km ou Y meses". Se o campo ficar vazio, vale **10.000 km ou 12 meses**.
- A próxima revisão é a última revisão mais esse intervalo, pelo que vencer primeiro: km ou data.
- Lançar uma manutenção do tipo **Revisão** como **Feita** atualiza a "última revisão" sozinho.
- Os outros tipos (preventiva, corretiva, pneus, funilaria) entram no histórico e no custo, mas não contam como revisão.

## Km

O km do veículo é atualizado na saída, na devolução, ao lançar uma manutenção e na importação da planilha. **O km só sobe**: um lançamento antigo com km menor não volta o hodômetro.

## Saída e devolução

- **Saída**: registra com quem o carro está. Os tipos são locação, carro reserva ou substituto, e uso interno. O carro passa a **Locado** ou **Uso interno**.
  - Não dá para registrar uma segunda saída antes da devolução.
- **Reserva**: com data futura, o carro fica **Reservado**. Quando ele sair de fato, registre a saída e a reserva é fechada sozinha.
- **Devolução**: informe o km (não pode ser menor que o da saída) e se o carro volta **Disponível** ou vai para **Manutenção**.
- Se informar o CPF/CNPJ de um cliente que já está no CRM, o registro fica ligado ao cadastro dele.

### Saída ligada à reserva (check-out / check-in)

- No formulário **🔑 Registrar saída** há o campo **Pedido de reserva / contrato**, com os pedidos **aprovados, aguardando pagamento ou confirmados** que ainda não tiveram saída de locação. ★ marca os da mesma categoria do carro; se houver um só da categoria começando hoje, ele já vem escolhido.
- Escolhido o pedido, o sistema preenche cliente, CPF/CNPJ, WhatsApp, devolução prevista e o nº do contrato (ou o código do pedido), e liga a saída ao pedido e ao contrato ativo dele. Dá também para ligar só pelo contrato (a API aceita `contract_id`; o pedido vem do contrato).
- Um pedido não sai em dois carros de **locação** ao mesmo tempo (registre a devolução antes); **carro reserva / substituto** pode ser ligado ao mesmo pedido.
- Uma **reserva de carro** (tipo "Reserva") ligada ao pedido passa o vínculo para a saída quando o carro sair.
- **Situação da locação:** o pedido de reserva **não** ganha estados novos (o fluxo comercial termina em "confirmada" e as vagas por categoria dependem disso). A situação é calculada pelas saídas ligadas: **aguardando retirada** → **em andamento** (carro com o cliente) → **concluída** (carro devolvido). Aparece no cartão do pedido, com km e vistorias (as vistorias se ligam à saída como sempre).
- **Obrigatório?** Por empresa, o administrador marca no próprio formulário "Exigir pedido de reserva ou contrato na saída de locação". **Padrão: não obrigatório** (a operação atual não trava). Ligado, a saída de **locação** sem pedido exige **justificativa** (mínimo 10 letras), que fica gravada na saída, aparece no histórico de uso e vai para a auditoria (`frota.saida_sem_reserva`). Uso interno, carro substituto e reserva de carro não exigem.
- Só funcionário registra saída; o Lion não.

### Caução (pré-autorização no cartão ou manual)

No detalhe do carro, com o carro fora, aparece **🔒 Caução**: **Cartão** (gera o link de pré-autorização do Asaas para o
cliente; precisa de CPF/CNPJ na saída) ou **dinheiro / Pix / depósito** recebido no balcão (só registro). Depois da
devolução, o cartão continua mostrando a caução da última locação para o financeiro **capturar** (total ou parte, com
motivo) ou **liberar/devolver**. Capturar e liberar são decisões de pessoa com **Financeiro: editar** (o Lion nunca).
Autorização a 48 h ou menos de expirar (ou expirada) com o carro fora vira pendência do carro. Sem a chave do Asaas, o
cartão aparece "aguardando P-05". Detalhes: docs/PAGAMENTOS.md › "Caução no cartão".

## Importar a planilha do sistema de locação

1. No sistema de locação, exporte a listagem de veículos em **Excel (.xlsx)**.
2. Em 🚗 Frota › 📤 Importar planilha, escolha o arquivo.
3. Clique em **🔍 Conferir antes**. O sistema mostra quantos veículos seriam cadastrados ou completados, sem gravar nada.
4. Se estiver certo, clique em **📤 Importar**.

As colunas são reconhecidas pelo título, em qualquer ordem: **Placa** (obrigatória), Marca, Modelo, Versão, Ano (de "2022/2023" fica 2023), Cor, Renavam, Chassi, KM / Hodômetro, Categoria / Grupo, Situação / Status, Filial / Unidade, Vencimento IPVA, Licenciamento. A coluna Filial / Unidade vai para o campo de texto "Filial"; a **Unidade** do cadastro (usada para restringir funcionários às suas unidades, docs/EMPRESAS.md) é escolhida no formulário do carro.

O que acontece com cada placa:

- **Placa nova**: o veículo é cadastrado.
- **Placa que já existe**: só os campos vazios são preenchidos. Nada é apagado.
  - O km só é trocado se o da planilha for maior.
  - A situação segue a planilha, porque é o sistema de locação que sabe quem está com o carro. A exceção é um carro **Em manutenção** aqui, que não volta para Disponível pela planilha.
- **Linha sem placa válida**: é ignorada e listada no resultado.

## Combustível, pedágio e entregas (M12)

- **Aba ⛽ Combustível e pedágio**: abastecimentos com consumo (km/l entre tanques cheios) e alertas; pedágios ligados a quem estava com o carro, com "repassar ao cliente"; importação CSV/XLSX do arquivo da operadora, sem duplicar.
- **Aba 🚚 Entregas e retiradas**: agenda por dia, com motorista e situação (agendada → em rota → concluída / cancelada). Exige `logistica.ver`.
- **Km do carro**: abastecimentos e entregas/retiradas concluídas também sobem o km, só se for maior.
- **Capacidade do tanque**: campo opcional "Tanque (litros)" em Editar dados (`fleet_vehicles.tank_liters`, migração 054).
- **Detalhe do veículo**: bloco com consumo médio, último consumo, custo do mês e últimos abastecimentos.

Veja [COMBUSTIVEL-LOGISTICA.md](COMBUSTIVEL-LOGISTICA.md).

## Preventiva, documentos, chaves e linha do tempo (migração 087)

Código: `src/frota/gestao.js`, tela: `public/frota-gestao.js`, testes: `test/frota-gestao.test.js`.

### Plano de manutenção preventiva por modelo

- Em **🗓️ Preventiva › ➕ Novo plano**: nome, **marca**, **modelo** (parte do nome, ex.: "argo") e, se quiser, **categoria**; e os itens do **manual do fabricante** (troca de óleo e filtro, correia, velas, fluido de freio, rodízio de pneus…), cada um com intervalo **em km e/ou meses** (vence pelo que chegar primeiro). O sistema **não traz intervalos prontos**: quem cadastra é a empresa.
- O plano vale para os carros daquele modelo (o mais específico vence: modelo conta mais que marca/categoria). No detalhe do carro dá para **escolher outro plano** (ex.: "uso severo"); um plano sem marca/modelo só vale quando escolhido no carro.
- Para cada item: último feito (data e km), vencimento, **data prevista** (pelo km médio do carro nos últimos 180 dias, a partir dos km de saídas, devoluções, manutenções e abastecimentos) e situação **em dia / chegando / vencido / sem registro anterior**. "Chegando" usa a antecedência da Frota (1.000 km ou 15 dias).
- Item sem registro anterior não é calculado: **registre o último feito** (mesmo antigo, sem valor) para começar a contar. O item do tipo "revisão" usa a última revisão do carro enquanto não houver registro.
- **Agendar** cria a manutenção "agendada" (aparece na 📅 Agenda). **Registrar feito** (marque os itens na tabela do carro) lança a manutenção feita ligada ao item (`fleet_services.pm_item_id`), fecha o agendamento e sobe o km; com vários itens, o **valor vai só no primeiro** (sem contar duas vezes na rentabilidade). Pela API dá para só **ligar** um lançamento já feito (`service_id`) ou a manutenção de uma OS concluída (`work_order_id`).
- Itens vencidos/chegando viram **pendência do carro** (aba ⚠️, selo do menu, `fleetSummary.preventivas`). O item "revisão" do plano não repete o aviso de revisão que a Frota já mostra.
- Carro vendido ou inativo sai da agenda.

### Documentos do veículo

- No detalhe do carro, **📄 Documentos do carro › ➕ Lançar documento**: tipo (CRLV, IPVA, seguro, tacógrafo, GNV, vistoria/laudo, alienação, nota fiscal de compra, garantia, rastreador, outro), número, emissão, vencimento, valor e arquivo (PDF/JPG/PNG/WEBP até 10 MB), gravado **cifrado** em `DATA_DIR/frota-documentos` e incluído no backup dos arquivos.
- O documento novo **substitui** o válido do mesmo tipo (o antigo fica "substituído", no histórico). Cancelar pede motivo; nada é apagado.
- **CRLV, IPVA e seguro** atualizam os vencimentos do carro (licenciamento, IPVA, seguro), **só para frente**. Os demais tipos com vencimento em até 30 dias viram pendência do carro.
- O sistema **não consulta Detran nem Sefaz**: as datas são as do documento.
- **149: seguro, IPVA e licenciamento são custo do carro** (veja abaixo): seguro pede **valor** e **início e fim da vigência**; IPVA pede **valor** e **exercício** (ano) ou vigência; CRLV com valor pede o exercício. O veículo é sempre o do detalhe (obrigatório).

### Seguro e IPVA no custo do carro (149, decisão P-57 do dono)

Regra: **seguro e IPVA/licenciamento entram no custo do carro a partir dos documentos do próprio veículo**, rateados pela vigência. É a mesma função (`src/frota/custos-documentos.js`) na 📈 Rentabilidade, no 💰 Custo total de propriedade da ficha, no TCO por carro do BI e na Precificação.

- **Rateio mês a mês pela vigência**: cada mês inteiro recebe a mesma parte; mês parcial, a fração dos dias dele. Apólice anual de R$ 3.600 = **R$ 300 por mês**. IPVA do exercício 2026 = valor ÷ 12 em cada mês de 2026. Só a parte já transcorrida entra no período (o futuro entra quando chegar).
- **Vigência usada**: início/fim informados → exercício (01/01 a 31/12) → documento antigo de seguro sem vigência: emissão até vencimento (**sinalizado**) → sem vigência nem exercício: o valor inteiro entra **no mês da data do documento** (emissão, vencimento ou dia do lançamento) e fica **sinalizado** para completar.
- Entram seguro, IPVA e CRLV **com valor**, não cancelados. Substituídos contam (são os períodos anteriores, também pagos). Outros tipos (tacógrafo, GNV…) não viram custo.
- **Sem contar em dobro**:
  - O **custo fixo mensal** do carro passa a ser **parcela, rastreador e outros** — sem seguro e IPVA. Os valores já gravados **não mudam**. Carro com custo fixo > 0 **e** documento de seguro/IPVA/licenciamento com valor mostra o aviso **"Revise o custo fixo mensal: seguro e IPVA agora vêm dos documentos do carro"** na ficha e na lista de 📄 Documentos e chaves, até alguém com **Frota: editar** corrigir o valor (Editar dados do veículo) e clicar **✅ Já revisei** (auditoria `frota.custo_fixo_revisado`, com o custo fixo na hora). O aviso não volta sozinho.
  - **Conta a pagar ligada ao documento** (`fin_entries.vehicle_doc_id`) ou **gerada por ele** (`source = frota_doc`) é o **pagamento** do documento: o custo do carro é o do documento (rateado) e o lançamento **não soma** em "fornecedores". Conta a pagar com a placa **não ligada**, cuja descrição fala de seguro/apólice/IPVA/licenciamento, aparece como **"possível pagamento do documento"** para a pessoa ligar — o sistema não liga nem tira do custo sozinho.
  - O prêmio lançado pela apólice de 🛡️ Sinistros e seguros (`source = seguro`, sem placa) é o **pagamento** da apólice e continua fora; desde a 150 o custo da apólice entra pela **divisão automática do prêmio entre os carros** (veja "Apólice coletiva dividida entre os carros").
- **Conta a pagar do documento**: ao lançar o documento (opção "Gerar a conta a pagar já ligada ao documento e à placa") ou depois, no quadro **💰 Seguro e IPVA no custo do carro › ➕ Conta a pagar** (CNPJ de quem recebe, nome, valor — vazio = valor do documento — e vencimento; parcelas: uma conta por parcela). Nasce **em aberto**, com a placa, invisível ao cliente; dar baixa só no Financeiro depois de pagar. Exige **Frota: editar** e **Financeiro: editar** (operação humana, HUMAN_ONLY: o Lion nunca cria). Auditoria `frota.documento_conta_pagar` + `financeiro.lancamento`. Avisa se as contas ligadas passam do valor do documento.
- **Ligar/desligar lançamento existente**: "ligar ao documento" nos possíveis pagamentos (só a pagar, mesma placa ou sem placa — recebe a do carro —, sem origem própria como manutenção/compras/combustível/apólice). Desligar pede motivo; a conta gerada pelo documento não se desliga (cancele no Financeiro). Auditoria `frota.documento_pagamento_ligado` / `frota.documento_pagamento_desligado`.
- Permissões: ver o quadro = **Frota: ver** (lançamentos ligados e possíveis pagamentos só com **Financeiro: ver**); "Já revisei" = **Frota: editar**; ligar/desligar/gerar conta = **Frota: editar + Financeiro: editar**. Funcionário restrito só vê os carros das suas unidades (fora = 404); outra empresa = 404.
- API: `GET /api/frota/veiculos/:id/custo-documentos`, `GET /api/frota/custo-fixo/revisar`, `POST /api/frota/veiculos/:id/custo-fixo/revisado`, `POST /api/frota/documentos/:id/conta-pagar`, `POST /api/frota/documentos/:id/lancamentos` (`{ entry_id }`), `POST /api/frota/documentos/:id/lancamentos/:entryId/desligar` (`{ reason }`). Documento: `POST /api/frota/veiculos/:id/documentos` aceita `valid_from`, `valid_to`, `exercise_year`.
- Migração `149_frota_custo_documentos` (só adiciona): `fleet_vehicle_docs.valid_from/valid_to/exercise_year`, `fin_entries.vehicle_doc_id`, `fleet_vehicles.fixed_cost_reviewed_at/by`.

### Apólice coletiva dividida entre os carros (150, decisão P-64 do dono)

Regra: **o prêmio de cada apólice de 🛡️ Sinistros e seguros é dividido automaticamente entre os carros cobertos** e a parte de cada carro entra no **seguro** dele — a mesma função (`src/frota/custos-documentos.js`, cálculo em `src/frota/apolice-divisao.js`) da 📈 Rentabilidade, do 💰 TCO da ficha, do TCO por carro do BI e da Precificação.

- **Valor do dia**: o prêmio é rateado pela vigência **mês a mês**, como os documentos (149): cada mês inteiro recebe a mesma parte; o dia vale a parte do mês ÷ dias daquele mês. Apólice anual de R$ 12.000 = R$ 1.000 por mês.
- **Em cada dia, o valor do dia é dividido igualmente entre os carros cobertos naquele dia**:
  - carros da lista da apólice: coberto do dia em que entrou na lista (os cadastrados junto com a apólice contam desde o início da vigência) até a **véspera** do dia em que foi retirado. Carro que entra ou sai no meio da vigência leva só os dias dele;
  - apólice com **um carro só** (ex.: "por veículo"): o prêmio todo é desse carro, pela vigência inteira;
  - apólice **de frota sem nenhum carro na lista**: divide entre os **carros ativos da frota da empresa** em cada dia (desde a compra ou o cadastro, até a véspera da venda/baixa; vendido/inativo sem data de venda sai na data da última alteração) — **sinalizado**, porque o sistema deduziu: cadastre a lista na apólice;
  - dia sem nenhum carro na lista: essa parte fica "sem carro coberto" (não entra em carro nenhum) e a apólice fica sinalizada.
- **Apólice cancelada**: conta até a data do cancelamento (inclusive), com o valor por dia da vigência original. Reembolso da seguradora, se houver, é lançado à mão.
- **Arredondamento**: em cada período, as partes exatas são arredondadas pelo maior resto — **a soma das partes fecha com o valor da apólice no período**; o centavo de diferença vai para o carro com maior fração (empate: o de menor id). Na vigência inteira, a soma = prêmio.
- Apólice sem prêmio informado não divide nada. Só apólices e carros da mesma empresa.
- **Sem contar em dobro**:
  - a **conta a pagar do prêmio** (lançada pela apólice, `fin_entry_id`) é o **pagamento** da apólice: nunca entra em "fornecedores com a placa" nem em outro custo do carro (mesmo que alguém ponha a placa nela) e não se liga a documento;
  - **documento de seguro do carro que é a mesma cobertura da apólice** (antes a equipe repartia à mão): o sistema mostra o aviso **"Este documento parece ser a parte deste carro na apólice coletiva X — ligue para não contar em dobro"** quando o número do documento é o da apólice ou quando a vigência do documento se sobrepõe à cobertura do carro na apólice (com a seguradora citada ou não). O botão **🔗 Ligar à apólice** (pessoa confirma) grava o vínculo (`fleet_vehicle_docs.insurance_policy_id`) — **nada é apagado nem alterado**; o documento ligado **não entra no custo** (a divisão automática substitui). **Documento sobreposto ainda não ligado: conta os dois e mostra o aviso** — o sistema não pode supor que é a mesma cobertura. Desligar pede motivo.
- **Telas**: na apólice (🛡️ Sinistros e seguros), quadro **🧮 Divisão do prêmio por carro** (carro, período coberto, dias cobertos, valor no período, valor mensal, total) com **⬇️ Exportar CSV**, os documentos que parecem duplicados (com o botão para ligar) e os já ligados. Na ficha do carro, no quadro **💰 Seguro e IPVA no custo do carro**, a linha **"Parte da apólice coletiva Nº X"** (ou "Apólice Nº X (só este carro)") e o aviso de duplicado; o documento ligado aparece com o selo "Ligado à apólice". O "por mês agora" soma a parte das apólices que cobrem o carro hoje.
- **Permissões**: ver a divisão = **Sinistros: ver**; ligar/desligar documento = **Frota: editar** (só pessoas; o Lion nunca; não mexe no Financeiro). Funcionário restrito vê só os carros das suas unidades (a divisão continua entre todos os carros da apólice; apólice sem carro dele = 404; documento de carro fora das suas unidades = 404). Outra empresa = 404. Auditoria `frota.documento_apolice_ligado` / `frota.documento_apolice_desligado`.
- API: `GET /api/frota/apolices/:id/divisao` (`?de=&ate=` recorta), `GET /api/frota/apolices/:id/divisao.csv`, `POST /api/frota/documentos/:id/apolice` (`{ policy_id }`), `POST /api/frota/documentos/:id/apolice/desligar` (`{ reason }`). `GET /api/frota/veiculos/:id/custo-documentos` traz `policies` e `policy_duplicates`.
- Migração `150_a_frota_apolice_coletiva` (só adiciona): `fleet_vehicle_docs.insurance_policy_id/policy_linked_at/policy_linked_by`.
- Parcela do prêmio lançada **à mão** no Financeiro com a placa do carro: desde a 156 é reconhecida como pagamento da apólice (veja abaixo).

### Parcela do prêmio lançada no Financeiro (156)

A apólice gera só **uma** conta a pagar do prêmio; as demais parcelas são lançadas à mão no 💰 Financeiro. Se a pessoa põe a **placa** nessa parcela, ela contava em "fornecedores com a placa" **além** da parte do carro na divisão automática (dupla contagem). Agora:

- **Sugestão (o sistema só aponta)**: conta a pagar (fornecedor) com placa, não cancelada, sem ligação (nem a documento do carro nem a apólice), que não é a conta gerada pela apólice e não tem origem própria (manutenção, compra, combustível, pedágio, compra/venda do carro, documento), e que **fala de seguro** (seguro, apólice, prêmio na descrição, no nome ou na referência), **é do CNPJ da seguradora** ou **cita o número da apólice** — quando o carro da placa está coberto por uma apólice com prêmio na data do lançamento (vencimento; sem vencimento, o dia em que foi lançado) ou o número da apólice está citado. Motivo mostrado: "cita o número da apólice", "pago ao CNPJ da seguradora", "cita a seguradora" ou "fala de seguro e o carro está coberto pela apólice na data". Se mais de uma apólice cobre o carro, a mais provável vem primeiro e as outras aparecem como opção.
- **Confirmação humana**: botão **🔗 Ligar à apólice** (ficha do carro, apólice em 🛡️ Sinistros e seguros e lista geral em 📄 Documentos e chaves). Grava `fin_entries.insurance_policy_id` — **nenhum valor muda**, a placa fica no lançamento. Ligada, a parcela é **pagamento da apólice**: sai de "fornecedores" na 📈 Rentabilidade, TCO, BI e Precificação (o custo do carro já é a parte dele na apólice). **Enquanto não ligada, conta** (o sistema não supõe). Desligar pede motivo.
- Sem dupla contagem também entre os vínculos: parcela ligada à apólice não se liga a documento do carro (149) nem aparece como "possível pagamento do documento"; lançamento ligado a documento não é sugerido nem ligado à apólice.
- Na apólice, quadro **💰 Pagamentos do prêmio no Financeiro**: a conta gerada pela apólice, as parcelas ligadas (com **Desligar**), o total × prêmio — total acima do prêmio só **sinaliza** ("confira: juros do parcelamento, parcela lançada duas vezes?"), não bloqueia — e as possíveis parcelas para ligar. No 💰 Financeiro, a parcela ligada mostra o selo **🛡️ parcela da apólice**.
- **Permissões**: ver = **Financeiro: ver** (+ Frota: ver na lista geral e na ficha; Sinistros: ver na apólice); ligar/desligar = **Financeiro: editar** + **Frota: editar** (HUMAN_ONLY; o Lion nunca). Restrito: só carros das suas unidades (lançamento de carro de outra unidade = 404). Outra empresa = 404. Auditoria `frota.apolice_pagamento_ligado` (com aviso `fora_da_vigencia`) / `frota.apolice_pagamento_desligado`.
- API: `GET /api/frota/apolices/pagamentos-sugeridos`, `POST /api/frota/lancamentos/:id/apolice` (`{ policy_id }`), `POST /api/frota/lancamentos/:id/apolice/desligar` (`{ reason }`). `GET /api/frota/apolices/:id/divisao` traz `payments` e `payment_suggestions`; `GET /api/frota/veiculos/:id/custo-documentos` traz `policy_payments` (null sem Financeiro: ver).
- Migração `156_frota_apolice_pagamento` (só adiciona): `fin_entries.insurance_policy_id/policy_linked_at/policy_linked_by`. Código: `src/frota/apolice-pagamentos.js`.

### Lista geral de duplicados com apólice (156)

Em 🚗 Frota › 📄 **Documentos e chaves**, o bloco **🛡️ Seguro: documentos duplicados com apólice** lista, de **todos os carros** da empresa (só os das unidades de quem é restrito), os documentos de seguro que parecem a parte do carro numa apólice — a **mesma detecção** da ficha e da apólice (150: mesmo número, ou vigência sobreposta, com ou sem a seguradora citada): carro, documento (número, valor, vigência), apólice, motivo e **🔗 Ligar à apólice** (Frota: editar; rota da 150). Logo abaixo, para quem vê o Financeiro, **💰 Parcelas do prêmio lançadas no Financeiro com a placa** (as sugestões acima, de todos os carros). Ver a lista de duplicados = **Frota: ver**. API: `GET /api/frota/apolices/duplicados`.

### Revisão em lote (173 — pendências P-65, P-69, P-72)

Em 🚗 Frota › ✅ **Revisão em lote** (aba ao lado de 📄 Documentos e chaves; o número na aba é o tamanho da fila), uma **fila só** com o que antes ficava em três avisos: carros com **custo fixo a revisar** (149: custo fixo mensal e documento de seguro/IPVA com valor, sem "Já revisei"), **documentos de seguro com apólice** com prêmio (150/156) e **parcelas do prêmio sugeridas** (156; só para quem tem Financeiro: ver). Cada linha mostra carro, tipo (com a pendência), o que é, a apólice (lista para escolher quando há mais de uma provável) e **o que muda se confirmar**. A pessoa marca as linhas (ou "marcar todos" do filtro), clica **✅ Já revisei** ou **🔗 Ligar à apólice** e confere no diálogo (`dsConfirm`) o resumo de cada linha antes de confirmar.
- **Nada automático**: listar não altera nada; o lote só roda com a confirmação da pessoa. O servidor chama, **item por item, as mesmas funções dos botões individuais** (`confirmReview`, `linkDocToPolicy`, `linkPaymentToPolicy`) — mesmas validações, escopo de unidade e **auditoria por item** (`frota.custo_fixo_revisado`, `frota.documento_apolice_ligado`, `frota.apolice_pagamento_ligado`), mais um registro de resumo `frota.revisao_lote` (feitos/falhas e os itens). Se um item falhar (já revisado, de outra unidade, apólice que não cobre o carro…), os outros seguem e o erro volta por item.
- **Permissões** (as mesmas dos botões): ver = Frota: ver; "Já revisei" e ligar documento = **Frota: editar**; ligar parcela = **Frota: editar + Financeiro: editar**. Lote com algum tipo sem permissão = 403 e nada é feito. O Lion não lê a fila nem aplica. Restrito: só carros das suas unidades; outra empresa: "não encontrado".
- API: `GET /api/frota/revisao-lote` (fila `{ items: [{ key, kind, id, plate, title, change, options, policy_id }], counts, can, fin_visible }`), `POST /api/frota/revisao-lote/aplicar` (`{ items: [{ kind: 'custo_fixo'|'documento_apolice'|'parcela_apolice', id, policy_id? }] }`, até 200) → `{ ok, failed, results }`. Código: `src/frota/revisao-lote.js`, `public/frota-revisao-lote.js`, `public/css/frente173.css`. Testes: `test/frente173-revisao-lote.test.js`. Sem migração.

### Controle de chaves

- No detalhe do carro, **🗝️ Chaves**: cadastre cada chave (Principal, Reserva, cartão…) com gancho e local. **Retirar** (com quem fica e devolução prevista), **devolver**, **extraviada** e **inativar** (estes dois pedem motivo). Tudo fica nas movimentações.
- Chave retirada além da data prevista ou extraviada vira pendência do carro. Na venda/baixa, as chaves ficam inativas.

### Linha do tempo

Botão **🕓 Ver tudo o que aconteceu com o carro**: cadastro, compra, saídas e devoluções, manutenções, OS (só para quem vê OS), vistorias, abastecimentos, multas, sinistros (só para quem vê sinistros), chamados de assistência, documentos, chaves, venda e edições do cadastro, do mais novo para o mais antigo, com filtro por tipo. Só leitura.

## TCO, renovação e venda do carro (migração 087)

Código: `src/frota/desmobilizacao.js`.

- **💰 Custo total de propriedade** (detalhe do carro, para quem vê a 📈 Rentabilidade): da data de compra (ou do cadastro) até hoje ou a venda. **TCO = depreciação + custos de operação**. A depreciação é *valor de compra − valor de venda* (carro vendido) ou *− valor de mercado* **informado** pela empresa com a **fonte e a data** ("✏️ Informar valor de mercado"; ex.: Tabela FIPE consultada em tal dia). Sem esse valor, a depreciação fica "não informada": o sistema não estima nem consulta nada fora. Os custos de operação são os mesmos da rentabilidade (manutenção, peças, fornecedores, multas não cobradas, custo fixo mensal, **seguro e IPVA/licenciamento dos documentos do carro (149)**, combustível e pedágios, sem contar duas vezes). Mostra por mês, por km rodado em locação, a receita e o resultado da vida do carro.
- **🧾 Conta a pagar da compra do carro** (122, dentro do quadro do TCO): com o valor de compra no cadastro, quem tem **Frota: editar** e **Financeiro: editar** lança a conta a pagar a quem vendeu o carro (CNPJ/CPF, nome, nº da nota, vencimento; o valor é o do cadastro e precisa ser confirmado). Ela nasce em aberto, com **origem própria** (`fin_entries.source = 'frota_compra'`, `source_ref = 'veiculo:<id>'`, não aparece no site) e **não entra nos custos de operação** da Rentabilidade nem do TCO: a depreciação já representa esse custo. Uma por carro. Na Contabilidade vai para o imobilizado pela regra de de-para `fin:fornecedor:frota_compra` (plano sugerido: 1.2.2.01 Veículos da frota); sem regra fica pendente, nunca cai na despesa padrão.
  - **Lançamentos antigos** a pagar com a placa (lançados à mão ou por planilha antes da 122) **ficam como estão** e continuam contando como operação. Quem tem **Financeiro: editar** vê a lista e pode marcar "é a compra do carro", um por um, **com motivo**: a origem passa a `frota_compra` (valor e situação não mudam; a origem anterior fica nas observações) e entra na auditoria (`frota.conta_compra_reclassificada`). Lançamentos de origem própria (manutenção, seguro, compras, combustível, pedágio, venda) não se reclassificam. **Desfazer (124)**: no quadro "Conta a pagar da compra", o lançamento reclassificado mostra "desfazer reclassificação" (só **Financeiro: editar**, motivo obrigatório): a origem e a referência anteriores, guardadas na auditoria da reclassificação mais recente, são restauradas, ele volta a contar como operação e a ação fica em `frota.conta_compra_reclassificacao_desfeita`. Sem a origem anterior na auditoria, recusa (corrija no Financeiro). A conta lançada pela própria Frota não se desfaz por aqui (cancele no Financeiro).
  - API: `GET|POST /api/frota/veiculos/:id/conta-compra` (`doc`, `name`, `ref`, `due_date`, `confirm_cents`), `POST /api/frota/veiculos/:id/conta-compra/reclassificar/:entryId` (`reason`). `POST /api/frota/veiculos/:id/conta-compra/desfazer-reclassificacao/:entryId` (`reason`, 124). Só pessoas (o Lion nunca); carro de outra empresa ou fora das unidades = 404.
- **Ponto de renovação**: série mensal do custo de operação (até 72 meses). Como o sistema não tem a curva de revenda, a depreciação é tratada como linear; nesse caso o menor custo médio por mês acontece quando o custo do mês passa a média acumulada. A tela mostra o **mês de vida com menor custo médio** (a partir do 6º mês) e se os **últimos 3 meses** já estão acima da média.
- **♻️ Renovação da frota** (aba 🏷️): carros ativos com idade, km, custo de operação por mês (vida × últimos 90 dias), resultado dos últimos 6 meses e motivos. A **política de renovação** (idade máxima, km máximo, % do custo recente acima da média) é **opcional e vazia**; "deu prejuízo nos últimos 6 meses" sempre aparece.
- **Desmobilização**: *planejada → anunciada → proposta aceita → concluída* (ou *cancelada*). Tipos: venda, perda total, furto/roubo, devolução (leasing) e sucata.
  - **Anúncio**: preço pedido, onde foi anunciado (texto) e texto montado dos dados do carro (editável). O sistema **não publica** em portais.
  - **Propostas** de compradores (nome, CPF/CNPJ, telefone, valor, validade, condições). **Aceitar** exige `frota.vender` e a **confirmação do valor**; recusar/retirada: `frota.editar`.
  - **Concluir** (`frota.vender`, confirmando o valor): recusa se o carro está com cliente ou com OS em execução; grava **data e valor** no carro (`fleet_vehicles.sale_date`/`sale_cents`), deixa o carro **Vendido** (outras baixas: **Inativo**), inativa as chaves, cancela os agendamentos e recusa as propostas abertas. **Nenhum lançamento financeiro, nota fiscal ou comunicação de venda ao Detran** é feito pelo sistema (pendências da frente).
  - Tudo no histórico da desmobilização, na linha do tempo do carro e na auditoria (`frota.desmobilizacao_*`).

## Pneus (migração 101)

Código: `src/frota/pneus.js`, tela `public/frota-cuidados.js` (aba **🛞 Pneus** e bloco no detalhe do carro).

- **Cadastro** pela identificação (número de fogo ou marcação da empresa; não repete entre pneus ativos), marca, modelo, medida, DOT, compra (data, valor, fornecedor), **sulco novo** e **vida útil esperada em km** (informada pela empresa, opcional).
- **Posições**: dianteiro esquerdo/direito, traseiro esquerdo/direito, traseiros internos (rodado duplo) e estepe. Uma posição só tem um pneu montado.
- **Montar** (só pneu do estoque, com o km do carro), **desmontar** para o estoque, a **recapagem** ou o **descarte** (com motivo), **rodízio** entre as posições do mesmo carro (detalhe do carro › 🔄 Rodízio), **medir sulco**, **conserto** (custo e descrição), **voltar da recapagem** (custo e sulco novo; abre uma "vida" nova) e **descartar**. Nada é apagado: tudo fica no histórico do pneu e na 🕓 linha do tempo do carro.
- **Km do pneu** = km rodados nas montagens anteriores + km do carro desde a montagem atual. **Desgaste** = mm por 1.000 km desde o sulco novo (ou a primeira medição da vida atual); **km restante** até o limite pela última medição.
- **Custo por km** = (compra + recapagens + consertos) ÷ km rodados; quadro por marca · modelo · medida (o mais barato por km primeiro).
- **Limite de troca**: 1,6 mm por padrão — **Resolução CONTRAN nº 913/2022, art. 4º** (proíbe circular com pneu de profundidade remanescente inferior a 1,6 mm; fonte: gov.br/transportes, resolução nº 913 de 28/03/2022). A empresa pode usar um limite **maior** por pneu; menor é recusado.
- **Pendências do carro** (⚠️): pneu montado com sulco no limite (vencido), a menos de 1 mm do limite ou além da vida útil esperada (chegando).
- Permissões: `frota.ver` vê, `frota.editar` altera; o Lion não altera. Funcionário restrito só mexe em pneus dos carros das suas unidades (pneu fora de carro é da empresa toda).

## Recall (migração 101)

Código: `src/frota/recall.js`, aba **📢 Recall**.

- **Cadastro manual** da campanha (copiado do aviso oficial do fabricante): título, código, fabricante (marca), modelo (parte do nome), ano de/até, **lista de chassis ou começo deles**, defeito, risco, solução, fonte (link) e início. Nenhuma consulta automática a fabricante ou governo é feita.
- Ao salvar, entram como **pendente** os carros ativos que se encaixam: com lista de chassis, só os da lista (igual ou começando pelo prefixo); sem lista, marca + modelo + ano. **🔎 Procurar carros de novo** acrescenta os novos (nunca tira); dá para **incluir um carro à mão**.
- Situação por carro: **pendente → agendado** (data, concessionária) **→ feito** (data obrigatória, km, protocolo) ou **não se aplica** (motivo obrigatório). Campanha **encerrada** para de gerar pendência.
- **Pendências do carro**: recall pendente (vencido) ou agendado (chegando) em campanha ativa. Aparece também no detalhe e na linha do tempo do carro.

## Garantia de peças e serviços (migração 101)

Veja docs/MANUTENCAO.md › "Garantia de peças e serviços por OS". A aba **🔰 Garantias** da Frota aparece para quem vê as ordens de serviço.

## Ligação com o resto do ZapDesk

O detalhe do veículo lista as solicitações do site (📥) e os pedidos de manutenção do robô do WhatsApp com a mesma placa.

## API

`/api/frota`, com login:

| Método | Caminho | Permissão |
|---|---|---|
| GET | `/meta`, `/resumo`, `/veiculos?q=&status=&alert=sim`, `/veiculos/:id`, `/agenda?from=&days=` | `frota.ver` |
| POST | `/veiculos` | `frota.editar` |
| PUT | `/veiculos/:id` | `frota.editar` |
| POST | `/veiculos/:id/servicos` | `frota.editar` |
| PUT | `/servicos/:id` | `frota.editar` |
| POST | `/veiculos/:id/saida` | `frota.editar` |
| POST | `/usos/:id/devolucao` | `frota.editar` |
| GET | `/checkout/config` | `frota.ver` |
| PUT | `/checkout/config` `{exige_reserva}` | administrador |
| GET | `/checkout/candidatos?vehicle_id=` (pedidos para escolher na saída) | `frota.editar` |
| GET | `/checkout/reserva/:id`, `/checkout/contrato/:id` (saídas, devoluções, km e vistorias) | `frota.ver`, `reservas.ver` ou `contratos.ver` |
| POST | `/importar` (multipart `file`, `dry_run=1` só confere) | `frota.editar` |
| GET | `/gestao/meta`, `/preventiva/planos`, `/preventiva/agenda?days=&level=`, `/veiculos/:id/preventiva` | `frota.ver` |
| POST/PUT | `/preventiva/planos`, `/preventiva/planos/:pid`, `/veiculos/:id/preventiva/plano`, `/veiculos/:id/preventiva/agendar`, `/veiculos/:id/preventiva/feito` | `frota.editar` |
| GET | `/documentos?days=`, `/veiculos/:id/documentos`, `/documentos/:id/arquivo`, `/chaves?status=`, `/veiculos/:id/chaves`, `/veiculos/:id/linha-do-tempo?kinds=&limit=` | `frota.ver` |
| POST | `/veiculos/:id/documentos` (multipart `file` opcional), `/documentos/:id/cancelar`, `/veiculos/:id/chaves`, `/chaves/:id/retirada\|devolucao\|extravio\|inativada` | `frota.editar` |
| GET | `/veiculos/:id/tco`, `/renovacao` | `frota.ver` + `painel.ver` ou `financeiro.ver` |
| PUT | `/veiculos/:id/valor-mercado` | `frota.editar` |
| PUT | `/renovacao/politica` | `frota.vender` |
| GET | `/venda/meta`, `/desmobilizacao?status=`, `/desmobilizacao/:id` | `frota.ver` |
| POST/PUT | `/desmobilizacao`, `/desmobilizacao/:id/anuncio`, `/desmobilizacao/:id/propostas`, `/desmobilizacao/:id/propostas/:oid/recusar\|retirada`, `/desmobilizacao/:id/cancelar` | `frota.editar` (cancelar com proposta aceita: `frota.vender`) |
| POST | `/desmobilizacao/:id/propostas/:oid/aceitar`, `/desmobilizacao/:id/concluir` (`confirm_cents`) | `frota.vender` |
| GET | `/pneus-meta`, `/pneus?status=&q=`, `/pneus/:id`, `/pneus-custo`, `/veiculos/:id/pneus` (101) | `frota.ver` |
| POST/PUT | `/pneus`, `/pneus/:id`, `/pneus/:id/montar\|desmontar\|medir\|recapagem\|recapagem-retorno\|conserto\|descartar`, `/veiculos/:id/pneus/rodizio` `{moves:[{tire_id, position}], km}` (101) | `frota.editar` |
| GET | `/recalls?status=`, `/recalls/:rid`, `/veiculos/:id/recalls` (101) | `frota.ver` |
| POST/PUT | `/recalls`, `/recalls/:rid`, `/recalls/:rid/procurar`, `/recalls/:rid/carros` `{vehicle_id}`, `/recall-carros/:id` `{status, scheduled_date, done_date, done_km, dealer, protocol, note}` (101) | `frota.editar` |
| GET | `/checklist`, `/checklist/pendentes` (101) | `frota.ver` |
| PUT | `/checklist` `{items:[{k?, label, active, required, for_driver}]}` (101) | `frota.checklist` |
| POST | `/vistorias/:id/conferir` `{result: conferida\|divergente, note}` (101) | `frota.editar` |
| GET | `/calendario?from=&days=&unit_id=&category=&q=` (141; `days` 1–62, padrão 14) | `frota.ver` (lista de pedidos por categoria só com `reservas.ver`) |
| GET | `/veiculos/:id/foto` (141) | `frota.ver` |
| POST/DELETE | `/veiculos/:id/foto` (multipart `file`, JPG/PNG/WebP até 5 MB) (141) | `frota.editar`, só pessoas |
| POST | `/veiculos-lote` `{ids, unit_id?, status?, reason}` (141) | `frota.lote`, só pessoas |
| GET/POST | `/garantias?status=&vehicle_id=`, `/garantias-os/:os`, `/garantias`, `/garantias/:id/cancelar`, `/garantias/:id/acionamento`, `/garantias-acionamentos/:id/resposta` (101) | `manutencao.ver` / `manutencao.editar` |

As tabelas são `fleet_vehicles`, `fleet_services` e `fleet_uses` (migração `030_frota`); preventiva, documentos e chaves em `fleet_pm_plans`, `fleet_pm_items`, `fleet_vehicle_docs`, `fleet_keys`, `fleet_key_moves` (migração `087_frota_gestao`); venda em `fleet_disposals`, `fleet_disposal_offers`, `fleet_disposal_log`, `fleet_renewal_policy` e as colunas `sale_date`, `sale_cents`, `market_cents`, `market_date`, `market_source` de `fleet_vehicles` (migração `087_frota_venda`). A saída ligada à reserva usa `POST /veiculos/:id/saida` com `reservation_id`, `contract_id` e `link_justification` (colunas de `fleet_uses` da migração `070_contrato_emissor_checkout`, em `src/frota/checkout.js`).

## Foto, calendário, exportação e ações em lote (141)

Código em `src/frota/ficha-lote.js` (migração **141_frota_foto**), `src/frota/calendario.js`, `public/frota-r2.js` e `public/css/frota-r2.css`.

- **Foto própria do carro**: no cadastro (campo "Foto do veículo") ou na ficha (📷 Foto / Trocar / Remover). JPG, PNG ou WebP (tipo conferido pelo conteúdo, não pela extensão) até 5 MB. Fica cifrada em `DATA_DIR/frota-fotos/` (entra no backup de arquivos) e nas colunas `photo_file`, `photo_mime`, `photo_size`, `photo_at`, `photo_by` de `fleet_vehicles`. Trocar não apaga o arquivo antigo. A ficha usa a foto própria; sem ela, a da última vistoria. Auditoria `frota.foto_veiculo` / `frota.foto_veiculo_removida`.
- **🗓️ Calendário** (aba da Frota): disponibilidade futura de 1 a 62 dias. *Por carro* — Gantt com reservas e locações (atrasadas e sem data de fim destacadas), manutenções agendadas, OS em execução e carros parados (manutenção/sinistro), conflito marcado no dia; clicar na barra mostra o detalhe e abre a ficha; clicar no dia abre o modo dia. *Por categoria* — por dia, total, em uso, reservado, em manutenção e livre, descontando os pedidos de reserva ainda sem carro (ligados às categorias da tabela de preços) e os bloqueios de venda; falta de carro em vermelho. *Dia* — padrão no celular: lista de cartões com ◀ ▶. Filtros: unidade (respeita o escopo), categoria e busca.
- **Exportar CSV**: botão ⬇️ Exportar CSV na lista exporta os carros filtrados, com cabeçalho dos critérios (empresa, unidade, busca, situação, só com pendência, data).
- **Imprimir ficha**: 🖨️ na ficha gera página A4 com foto, identificação, km e revisão, vencimentos, pendências, manutenções, usos, multas e observações.
- **Ações em lote**: quem tem `frota.lote` vê caixas de seleção na lista e a barra "mudar unidade / mudar situação" (disponível, em manutenção, inativo). Confirmação, motivo obrigatório (5+ letras), até 500 carros. Carros de outra empresa ou fora da unidade do funcionário recusam o lote inteiro (404); vendidos, sinistrados, inativos que voltariam a operar e carros com saída em aberto são ignorados e avisados. Auditoria `frota.lote` por carro (placa, motivo, antes, depois) e `frota.lote_resumo`.
- **Pendências em lote**: a lista, o resumo e os painéis de Manutenção e Comercial calculam `alertsOf` + `extraAlerts` de todos os carros com consultas em lote (resultado idêntico ao carro a carro, conferido em teste). Ver `docs/ARQUITETURA.md`, "Índices e desempenho".

## Previsão da OS e remarcar manutenção no calendário (146)

Código em `src/frota/calendario.js` (`fleetCalendar`, `rescheduleService`), `public/frota-r2.js` e `public/css/frota-r3.css`. Sem tabela nova.

- **OS em execução até a previsão de término**: o calendário usa a **previsão de retorno** da OS (`fleet_work_orders.expected_return`, campo que já existia, opcional). A barra vai do início da execução até a previsão; **sem previsão**, vai até hoje e o rótulo diz "sem previsão"; com a **previsão vencida** (carro ainda na oficina), vai até hoje marcada como atrasada (⏰). Clicar na barra da OS mostra a previsão e, para quem tem `manutencao.editar`, a opção **⏱️ Alterar previsão de término…** (mesma rota `PUT /api/manutencao/os/:id`; auditoria `manutencao.os_editada` agora com `previsao: { de, para }`). A categoria conta o carro em manutenção até a previsão.
- **Remarcar manutenção agendada**: só a barra de **manutenção agendada** (⠿) é arrastável — locações e reservas com cliente continuam só abrindo o detalhe/ficha. Arrastar para outro dia do **mesmo carro** abre `dsConfirm` com *De* e *Para*; sem mouse: clicar na barra → **📅 Remarcar…** (campo de data) ou, no modo *Por dia* (celular), o bloco "Manutenções agendadas neste dia" com o botão **Remarcar…**. O servidor (`PUT /api/frota/servicos/:id/remarcar`, corpo `{ date, from, forcar? }`) confere: permissão `frota.editar` (a mesma de editar manutenção na ficha; só pessoas), escopo de unidade (restrito fora da unidade = 404), outra empresa (404), situação "agendada" (409), data não passada, e `from` igual à data atual (se outra pessoa remarcou antes, 409 `MUDOU`). **Conflito**: se no novo dia o carro já tem locação, reserva, OS em execução (até a previsão) ou outra manutenção, responde 409 `CONFLITO` com a lista; a tela pergunta de novo ("Remarcar mesmo assim?") e só então manda `forcar: true`. Auditoria `frota.manutencao_remarcada` (serviço, placa, de, para e, quando forçado, `forcado` + `conflitos`). O calendário devolve `can_move` e `can_os_edit` para a tela.

## Remarcar OS aprovada no calendário (148)

Código em `src/frota/calendario.js` (`rescheduleOrder`), `src/frota/ordens.js` (campo e rota) e `public/frota-r2.js`. Migração `148_os_entrada_prevista` (coluna `fleet_work_orders.planned_date`, opcional).

- **Entrada prevista na oficina**: a OS (aberta, em orçamento ou aprovada) ganhou o campo *Entrada prevista na oficina* em "✏️ Editar dados da OS" (auditoria `manutencao.os_editada` com `entrada_prevista: { de, para }`; em execução não muda mais).
- **No calendário**: a OS **aprovada e ainda não iniciada** com entrada prevista aparece como barra de manutenção (⠿) da entrada prevista até a previsão de término (sem previsão, só o dia da entrada; entrada vencida aparece hoje, atrasada). Arrastar para outro dia do mesmo carro, ou clicar → **📅 Remarcar…**, ou no *Por dia* o bloco "Manutenções agendadas e OS aprovadas neste dia".
- **Servidor** (`PUT /api/manutencao/os/:id/remarcar`, corpo `{ date, from, forcar? }`): mesmo padrão da 146 — permissão `manutencao.editar` (só pessoas; o Lion não), escopo de unidade (restrito fora = 404), outra empresa 404, situação "aprovada" (em execução/orçamento = 409), data não passada nem antes da abertura, `from` igual à entrada prevista atual (senão 409 `MUDOU`). A **previsão de término anda junto** (mesma duração). **Conflito** no novo período (locação, reserva, outra manutenção/OS) → 409 `CONFLITO` com a lista; a tela pergunta de novo e manda `forcar: true`. Histórico da OS e auditoria `manutencao.os_remarcada` (OS, placa, de, para, previsão de/para e, se forçado, `forcado` + `conflitos`). O calendário devolve `can_os_move`.

## Ligações entre módulos (107)

Ver [LIGACOES.md](LIGACOES.md): carros do contrato público, nota → fatura, requisição da OS, pneus pelo Compras, conta a receber da venda do carro e defesa/recurso de multa com modelo do Jurídico.

## Formulário no padrão visual (frente 144)
O formulário de cadastro desta tela usa `.ds-form`/`.ds-field` (`window.fc`, `public/form-campos.js`): campos agrupados em seções, obrigatórios com *, e o erro aparece embaixo do campo (inclusive o que vem do servidor, quando a mensagem cita o campo). Só apresentação: as regras e as validações continuam no servidor. Ver docs/UX-PADRAO.md.

## Cadastro completo, movimentação com hora e taxas do veículo (169)

Paridade de campos com o LOCAVIA (manuais 05, 06, 04 e 20). Código: `src/frota/cadastro-locavia.js`, migração `169_frota_cadastro` (só acrescenta colunas e tabelas). Tela: bloco "Dados completos (LOCAVIA)" no formulário do veículo, cartão na ficha e botão "🧾 Taxas e movimentações" na lista (`public/cadastros-169.js`, `public/css/cadastros-169.css`).

**Decidido pelo dono em 21/12/2026:** a SAL opera Fleet/CaaS e locação diária desde o começo; o cadastro do veículo serve aos dois.

- **Veículo:** MVA, classificação, ano modelo, combustível, nº do CRV, data de fabricação, portas, passageiros, empresa de posse (CNPJ do grupo), município e UF de emplacamento, pátio, localização, nível de combustível, restrição (com motivo), cliente reservado, saída autorizada, situação do proprietário e alienação, dados da compra (empresa compradora, nota, patrimônio, ordem de investimento, integração SAP só como marcação), implantação, estoque comercial, pedido e segmentos, itens de série e acessórios, previsão e anúncio de venda, depreciação (mensal, diária, com ou sem acessórios). Cor, RENAVAM, chassi, versão, tanque e datas de IPVA, licenciamento e seguro já existiam. Grupo: `vehicle_categories.sub_description`. Modelo: `vehicle_models.fipe_code` e `tank_liters`.
- **Movimentação com data e hora:** saída e devolução gravam `start_time`/`return_time`, combustível de saída e de entrada (`fuel_out`/`fuel_in`) e a autorização de saída usada. Cada saída, devolução e entrada inicial vira uma linha em `fleet_movements`, com quem fez e quando.
- **Autorização de saída** (`fleet_exit_auths`): obrigatória para veículo com restrição. Tem motivo, validade e cancelamento. Sem ela, a saída é recusada.
- **Taxas do veículo** (IPVA, licenciamento, seguro obrigatório e outras), separadas dos tipos de cobrança ao cliente: `fleet_tax_types`, `fleet_taxes`, `fleet_tax_values` (parcelas) e `fleet_tax_uf` (padrão por UF). "Gerar pagamento" cria a conta a pagar no Financeiro e "estornar" a desfaz. Só pessoas fazem isso (`frota.taxas.pagar`, HUMAN_ONLY); o Lion nunca gera pagamento.
- **Avisos:** taxa vencida ou perto de vencer e restrição ativa aparecem nos avisos da Frota.

API (`/api/frota`): `GET /cadastro/meta`, `PUT /cadastro/grupos/:id`, `PUT /cadastro/modelos/:id`, `POST /veiculos/:id/entrada-inicial`, `GET /movimentacoes`, `GET|POST /autorizacoes-saida`, `POST /autorizacoes-saida/:id/cancelar`, `GET|POST /taxas/tipos`, `PUT /taxas/tipos/:id`, `GET|PUT /taxas/uf`, `GET|POST /taxas`, `GET /taxas/:id`, `POST /taxas/:id/valores`, `PUT /taxas/valores/:id`, `POST /taxas/valores/gerar-pagamento`, `POST /taxas/valores/:id/estornar`. Tudo isolado por empresa e unidade, com registro na auditoria.

## Carro reservado para cliente (frente 203)

A ficha do carro tem o quadro **🔖 Carro reservado para cliente**, com busca de cliente; respeita unidade e carteira. É só marcação: não bloqueia a disponibilidade. Detalhes: `docs/FRENTE-203.md`, seção 6.
