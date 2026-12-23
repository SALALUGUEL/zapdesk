# Migração de dados (M25) — importador genérico de planilhas

Migração **118_migracao** · código `src/migracao.js` · tela `public/migracao.js` (botão **📥 Migração**, grupo Gestão)
· rotas `/api/migracao/*` · testes `test/migracao-importador.test.js`.

Ferramenta para trazer os dados de outro sistema (ex.: LOCAVIA) para a SAL **sem conhecer de antemão o layout**
da exportação. Recebe qualquer planilha **XLSX** ou **CSV** (separador `;`, `,` ou tab; UTF-8 ou Latin-1).
Planilha `.xls` (Excel antigo) é recusada com a orientação de salvar como `.xlsx`/`.csv`.

> **Faça primeiro numa BASE DE TESTE (cópia do banco), nunca direto em produção.** Só depois de conferir a
> simulação, a importação e a conferência na cópia, repita em produção na data do corte (fase 6), com
> autorização do dono. O sistema antigo continua funcionando até lá.

## Quem pode

| Permissão | O que libera |
|---|---|
| `migracao.ver` | ver lotes, relatório por linha (tela e CSV), histórico importado, numeração e conferência |
| `migracao.importar` | carregar planilha, mapear, simular, **importar**, **desfazer** e informar a numeração |

As duas são **HUMAN_ONLY** (o Lion/IA nunca importa nada; não há ferramenta do Lion aqui). Funcionário restrito
às suas unidades recebe 403 (a migração vale para a empresa inteira). A **numeração** exige também ser
**administrador** (reaproveita as regras do Contratos e do Faturamento). Tudo isolado por empresa (`company_id`).

## Passo a passo

1. **Carregar** — escolha o que o arquivo contém e envie. Um arquivo por entidade. O sistema acha a linha de
   títulos (primeira linha com 2+ colunas nas 15 primeiras), guarda as linhas no lote e sugere o mapeamento:
   primeiro um **mapeamento salvo** com os mesmos títulos; senão, pelos nomes comuns (Nome, CPF, Placa…).
   Limite: 25 MB e 20.000 linhas por lote. Se o mesmo arquivo já foi importado, aparece um aviso.
2. **Mapear** — para cada coluna, escolha o campo da SAL (`*` = obrigatório). Coluna **sem par** vai para a
   **observação** do registro criado ("Colunas sem campo na SAL — Coluna: valor | …"): nada é descartado em
   silêncio. Dá para **salvar o mapeamento** com um nome e reaproveitar nos próximos lotes.
3. **Simular (obrigatório)** — roda a importação de verdade dentro de uma transação e **desfaz tudo no fim**:
   nada é gravado, só o relatório. Cada linha sai como:
   - **importaria** (com aviso, quando há colunas sem par ou contato já ligado a outro cadastro);
   - **recusada** e por quê: CPF/CNPJ inválido, placa inválida, data inválida, valor inválido, campo obrigatório
     vazio, cliente/carro inexistente na SAL, CNPJ do emitente não cadastrado, situação não reconhecida, título
     pago sem data, linha **repetida no próprio arquivo**…;
   - **duplicada** de registro que já existe na SAL.
   O relatório completo baixa em CSV (abre no Excel).
4. **Importar** — botão "Importar de verdade", digitando **IMPORTAR**. Grava só as linhas "importaria", tudo numa
   transação, com o **id do lote** em cada registro (`migr_batch_id`). Se a base mudou desde a simulação (o
   resultado não bate), **nada é gravado** e o sistema pede nova simulação. Mudar o mapeamento também exige
   simular de novo.
5. **Desfazer** — apaga **só o que o lote criou**, em transação, com motivo, **enquanto nada foi alterado depois**:
   bloqueia se algum registro do lote foi editado (data de alteração diferente da importação), se outro registro
   aponta para ele (ex.: contrato de outro lote ou reserva para o cliente; multa ou serviço no carro; baixa no
   caixa da conta) ou se já foi apagado/unido. A tela mostra o motivo do bloqueio.

**Ordem recomendada:** clientes → veículos → contratos → faturas → recibos → contas a receber/pagar → multas →
manutenções (contratos, faturas, contas a receber e multas procuram o cliente e o carro já importados, pelo CPF/CNPJ
e pela placa).

## Para onde vai cada entidade

| Entidade | Destino na SAL | Duplicado quando | Observações |
|---|---|---|---|
| Clientes (PF/PJ) | CRM (`customers`, estágio "cliente", origem `migracao`) | mesmo CPF/CNPJ | tipo pelo campo ou pelo tamanho do documento; telefone/e-mail já ligado a outro cadastro: importa e avisa para "Unir cadastros" |
| Veículos | Frota (`fleet_vehicles`) | mesma placa | chassi repetido em outra placa = recusada; unidade ligada pelo nome, se existir |
| Contratos (abertos/encerrados) | **histórico** (`migr_legacy_docs`, tipo contrato) | mesmo número (ou contrato da SAL com esse número) | cliente obrigatório e existente; carro, se informado, existente |
| Faturas | **histórico** (tipo fatura, por CNPJ) | mesmo número no mesmo CNPJ | situação aberta/paga/cancelada; paga exige data |
| Recibos | **histórico** (tipo recibo, por CNPJ) | mesmo número no mesmo CNPJ | pagador = cliente importado ou nome |
| Contas a receber | Financeiro (`fin_entries`, cliente) | mesmo cliente, valor, vencimento e referência (ou descrição) | cliente obrigatório e existente; **não aparece na Minha conta** (visible = 0) até a equipe liberar |
| Contas a pagar | Financeiro (`fin_entries`, fornecedor) | mesmo fornecedor, valor, vencimento e referência (ou descrição) | liga ao fornecedor do cadastro pelo CNPJ, se existir |
| Multas | Frota › Multas (`fleet_fines`) | mesma placa + AIT (ou data/hora/código) | carro obrigatório e existente; situação não reconhecida vai para a observação |
| Manutenções | Frota (`fleet_services`) | mesmo carro, data, tipo, km e custo | tipo pelo texto (revisão, óleo → preventiva, pneu…) |
| Reservas futuras (121) | Comercial: **pedido de reserva "Aguardando análise"** (`reservation_requests`, status `solicitada`) | mesmo cliente com pedido ativo no mesmo período | ver abaixo |

**Por que contratos, faturas e recibos viram histórico:** documento da SAL tem texto congelado, hash, reserva e
numeração própria; reemitir um documento de outro sistema seria inventar dados. O histórico fica consultável
(aba **Histórico importado**), entra na **conferência** e trava a **numeração** (não deixa voltar a número que
já existe no histórico). Os saldos em aberto entram pelas **contas a receber**.

Títulos pagos importados não geram movimentação no Caixa (são histórico); a conciliação bancária de períodos
antigos não é refeita.

**Reservas futuras (121):** cada linha vira um pedido de reserva pelo mesmo caminho do atendente (`createRequest`), com
a **cotação da tabela atual da SAL**. O pedido fica **Aguardando análise**: nunca é aprovado, confirmado nem cobrado
sozinho, e a vaga não é conferida na importação (a equipe confere ao analisar). Regras:
- cliente pelo CPF/CNPJ, já importado no CRM (obrigatório);
- data e **hora** de retirada e devolução (a hora pode vir junto da data ou numa coluna separada; sem hora, a linha é
  recusada), horário de Cuiabá; retirada que já passou é recusada (não é reserva futura);
- carro pelo **modelo** como cadastrado na Tabela de preços ("marca modelo" ou "modelo") ou pela **categoria**, só se ela
  tiver um único modelo ativo;
- **pacote de km** obrigatório (1, 100, 300, 1000 ou livre);
- o **valor combinado** e o **código** do sistema antigo vão para as observações do pedido, com o aviso "IMPORTADO DO
  SISTEMA ANTIGO — conferir vaga, preço e condições antes de aprovar". O histórico do pedido ganha o evento
  `importado_migracao` com o lote e a linha. A conferência compara a quantidade de pedidos (o valor antigo não é somado);
- precisa também da permissão `reservas.criar` (padrão de todo atendente);
- desfazer o lote apaga o pedido, as versões e o histórico dele, só enquanto ninguém mexeu no pedido nem ligou nada a
  ele (pagamento, contrato…).

## Continuação da numeração (aba Numeração)

- **Contratos** (padrão da SAL base/renovação: 3218/1, renovação 3218/2): informe o **último** número do sistema
  antigo; o próximo contrato novo será último + 1 (`3219/1`) e o modo passa a "número-base". Usa
  `saveNumbering` de `src/contracts/store.js` (que já recusa número usado na SAL) e recusa número menor que o
  maior do histórico importado. A numeração de contratos é **por empresa** (como no módulo Contratos).
- **Faturas e recibos por CNPJ**: informe a última fatura e o último recibo de cada CNPJ; próximo = último + 1.
  Usa `setNumbering` de `src/faturamento.js` (que recusa número já usado na SAL) e recusa número menor que o
  maior do histórico daquele CNPJ.
- Auditoria: `migracao.numeracao_contrato` / `migracao.numeracao_cnpj` (além das auditorias originais
  `contrato.numeracao` / `faturamento.numeracao`).

## Conferência lado a lado (aba Conferência — fase 5)

Por **entidade** e por **CNPJ** (contratos, faturas, recibos e contas com CNPJ do emitente): linhas do arquivo,
linhas válidas, recusadas, duplicadas e **soma dos valores** do arquivo × **registros que existem hoje na SAL**
com o id do lote e a soma deles, com a diferença. Registro apagado depois aparece como diferença. Também mostra
totais atuais da SAL (clientes, veículos, contratos abertos do histórico, a receber e a pagar em aberto) para
comparar com os totais do sistema antigo.

## Rotas

`GET /api/migracao/meta` · `GET|POST /lotes` (multipart: `entity`, `file`, `notes`) · `GET /lotes/:id` ·
`GET /lotes/:id/linhas?resultado=&limite=&inicio=` · `GET /lotes/:id/relatorio.csv` ·
`PUT /lotes/:id/mapeamento` (`{ mapping: [campo por coluna], save_as }`) · `POST /lotes/:id/mapeamento/:mid` ·
`POST /lotes/:id/simular` · `POST /lotes/:id/importar` (`{ confirmacao: 'IMPORTAR' }`) ·
`GET|POST /lotes/:id/desfazer` (`{ motivo }`) · `GET /mapeamentos` · `GET /numeracao` ·
`PUT /numeracao/contrato` (`{ ultimo }`) · `PUT /numeracao/cnpj/:entityId` (`{ ultima_fatura, ultimo_recibo }`) ·
`GET /conferencia` · `GET /historico?tipo=&q=`.

## Banco (118_migracao — só adiciona)

`migr_batches` (lote: entidade, arquivo, hash, títulos, mapeamento, situação, resumo, quem/quando simulou,
importou e desfez), `migr_rows` (cada linha da planilha, resultado, motivo e o registro criado),
`migr_mappings` (mapeamentos salvos por entidade), `migr_legacy_docs` (histórico de contratos/faturas/recibos) e a
coluna `migr_batch_id` em `customers`, `fleet_vehicles`, `fin_entries`, `fleet_fines`, `fleet_services` e (121_migracao_reservas) `reservation_requests`.

Auditoria: `migracao.lote_carregado`, `migracao.mapeamento`, `migracao.mapeamento_salvo`, `migracao.simulacao`,
`migracao.importacao`, `migracao.desfeito`, `migracao.numeracao_contrato`, `migracao.numeracao_cnpj`.

## Dados pessoais

As linhas das planilhas ficam no banco da empresa (`migr_rows`) para o relatório e a conferência; **nunca vão para
o repositório**. Os testes usam só dados fictícios (CPFs gerados, placas TST…).

## O que ainda depende de terceiros

- Formato real da exportação do sistema antigo (aguardando o suporte): quando chegar, basta mapear as colunas
  (e salvar o mapeamento). Se vier banco de dados ou API em vez de planilha, converter para planilha primeiro.
- Anexos (CNH, contratos assinados, fotos de vistoria) — dependem de download em lote pelo sistema antigo; a
  ferramenta para ligar os arquivos pela chave de origem está pronta (frente 171, aba 📎 Anexos).
- Últimos números de contrato e de fatura/recibo por CNPJ — informados pelo dono/suporte.

## Frente 171 — LOCAVIA completo, sem perda (src/migracao-locavia.js)

**Formato real ainda não confirmado** (depende da exportação da InfoSistemas — P-23/P-04). O layout abaixo é o
**provável**: um arquivo CSV/XLSX por entidade, primeira linha com os títulos. O nome da coluna não precisa bater:
o mapeamento coluna → campo é feito (e salvo) na tela. Os testes (`test/171-*.test.js`) usam CSV fictício nesse layout.

**Regras (valem para todas as entidades):**
1. **Nenhum campo perdido:** a linha inteira da planilha (todas as colunas, inclusive as sem par) fica em `migr_raw`
   ligada ao registro criado. Aparece no botão **🗂️ Dados de origem (LOCAVIA)** da ficha do carro e do cliente e na aba
   **🔎 Dados de origem** (busca). Quem vê a ficha vê os dados de origem dela; `migracao.ver` vê tudo.
2. **Simulação obrigatória com relatório de conferência:** contagens, soma, **em aberto por cliente**, divergências
   agrupadas, **colunas sem par** e campos obrigatórios. Aba **🧮 Conferência LOCAVIA**: o mesmo por entidade, abertos
   por cliente (lado SAL), a pagar importado e a **numeração** (último importado × próximo da SAL).
3. **Idempotente pela chave de origem:** coluna `chave_origem` (código do LOCAVIA) ou a chave natural de cada
   entidade (tabela abaixo). Chave já importada em lote não desfeito = **duplicada**; repetida no arquivo = recusada.
4. **Numeração continua:** master, OS e sinistro usam o maior número + 1 (importar com o número do LOCAVIA já
   continua); contrato RAC pela aba Numeração; fatura/recibo por CNPJ continuam sozinhos depois do maior número do
   histórico importado (177) e a aba Numeração serve para informar um número maior.
5. **Importação real só por pessoa** com `migracao.importar` (HUMAN_ONLY), depois da simulação e digitando IMPORTAR.
6. **Nada automático:** conta a receber importada entra com **régua de cobrança pausada** (`dunning_paused = 1`) e
   invisível no portal; master entra com **faturamento automático desligado** (fica anotado se estava ligado);
   taxa paga entra "gerado" (sem conta a pagar nova); alienação entra "pagamento gerado" (as parcelas vêm do lote de
   parcelas); NF de entrada entra "lançada" sem rascunho de conta a pagar; o **status do carro** vem só do arquivo de
   veículos (sinistro/OS/contrato importados não mudam o carro). Nenhuma mensagem é enviada.
7. **Anexos:** aba **📎 Anexos** — pacote ZIP (ou arquivos soltos) com o nome `CHAVE__arquivo.pdf` ou a pasta
   `CHAVE/arquivo.pdf`; liga ao registro já importado com aquela chave de origem; simulação antes; gravar pede
   IMPORTAR; arquivo cifrado em `DATA_DIR/migracao-anexos` (mesma chave dos documentos do CRM); o mesmo conteúdo não
   entra duas vezes. Desfazer o lote tira a ligação (o arquivo cifrado fica).

**Ordem recomendada:** clientes → condutores/endereços/contatos/crédito → veículos → tarifas RAC, Acordo, CaaS e
taxas → contratos master → **itens do master → serviços adicionais do item** → contratinhos → contratos RAC abertos →
faturas em aberto → contas a receber/pagar →
alienações → parcelas de alienação → OS → itens de OS → sinistros → desmobilizações → NF de entrada → multas →
histórico (contratos/faturas/recibos encerrados) → anexos.

**Cliente e veículo completos (169):** além das colunas do 118, o lote de clientes aceita `rg`, `rg_orgao`,
`rg_emissao`, `rg_validade`, `estrangeiro`, `passaporte`, `sexo`, `estado_civil`, `nacionalidade`,
`inscricao_estadual`, `inscricao_municipal`, `tipo_assinatura`, `situacao` (em curso/aprovado/em débito/bloqueado),
`motivo_bloqueio`, `risco`, `limite_credito`, `validade_credito`, `grupo_economico`, `area_atuacao`,
`dias_tolerancia`, `debito_automatico`, `taxa_adm`; o de veículos aceita todos os campos do cadastro LOCAVIA
(MVA, classificação, ano modelo, combustível, CRV, portas, passageiros, CNPJ do proprietário e da compra, placa
município/UF, pátio, combustível atual, localização, restrição e motivo, cliente reservado, contrato master,
NF de compra, patrimônio, ordem de investimento, situação do proprietário, credor, implantação, estoque
comercial, pedido, segmentações, itens de série, acessórios, venda prevista, anúncio, depreciação, tanque,
seguro, custo fixo, revisão, venda e valor de mercado) e as situações À venda, Roubado, Perda total e Em preparação.
Valor de lista não reconhecido (ex.: combustível "querosene") **não recusa a linha**: vira aviso e o texto fica nos
dados de origem.

| Entidade | Destino | Chave natural | Colunas obrigatórias | Demais colunas |
|---|---|---|---|---|
| Condutores (com ou sem cadastro de cliente) (`condutores`) | `crm_condutores` | CPF (ou cliente:nome) | `nome` | `cpf`, `cpf_cnpj_cliente`, `cnh`, `cnh_categoria`, `cnh_validade`, `cnh_registro`, `cnh_seguranca`, `cnh_uf`, `cnh_primeira`, `cnh_emissao`, `telefone`, `email`, `nascimento`, `rg`, `rg_orgao`, `mae`, `pai`, `sexo`, `estado_civil`, `interno`, `perfil`, `ativo`, `observacoes` |
| Endereços (de clientes e condutores) (`enderecos`) | `crm_addresses` | doc:tipo:CEP:número | `logradouro` | `cpf_cnpj_cliente`, `cpf_condutor`, `tipo`, `cep`, `numero`, `complemento`, `bairro`, `cidade`, `uf`, `pais`, `principal`, `observacoes` |
| Contatos (de clientes e condutores) (`contatos`) | `crm_contacts` | doc:nome:telefone:e-mail | `nome` | `cpf_cnpj_cliente`, `cpf_condutor`, `cargo`, `telefone`, `email`, `forma_contato`, `principal`, `observacoes` |
| Análises de crédito (histórico) (`analises_credito`) | `crm_credit_analyses` | doc:data | `cpf_cnpj_cliente`, `data`, `resultado` | `limite`, `validade`, `fonte`, `analista`, `observacoes` |
| Tarifas Acordo (preço combinado por cliente) (`tarifas_acordo`) | `rac_tariff_agreements` | doc:identificador | `cpf_cnpj_cliente`, `identificador`, `tipo`, `inicio` | `descricao`, `categoria`, `modelo`, `diaria`, `percentual`, `soma_progressivo`, `fim`, `ativo`, `observacoes` |
| Tarifas RAC (balcão) por modelo — cria o modelo na Tabela de preços (`tarifas_rac`) | `vehicle_models` | categoria:marca:modelo | `categoria`, `marca`, `modelo`, `diaria` | `versao`, `ano`, `semanal`, `mensal`, `passageiros`, `valor_mercado`, `ativo` |
| Tarifas CaaS / Fleet (modelo × prazo em meses) (`tarifas_caas`) | `fm_tariffs` | modelo:prazo:descrição | `modelo`, `prazo_meses`, `descricao`, `valor_periodo` | `descricao_periodo`, `descricao_caas`, `desconto`, `hora_extra`, `franquia_km`, `valor_km`, `km_livre`, `dias_periodo`, `cores`, `equipamentos`, `ativo` |
| Taxas do veículo (IPVA, licenciamento… — um valor por linha; nenhuma conta a pagar é gerada) (`taxas_veiculo`) | `fleet_tax_values` | placa:exercício:tipo:vencimento | `placa`, `exercicio`, `tipo_taxa`, `valor`, `vencimento` | `emissao`, `fornecedor_doc`, `fornecedor`, `codigo_barras`, `natureza`, `situacao`, `observacoes` |
| Contratos master (Fleet/CaaS) — faturamento automático entra DESLIGADO (`contratos_master`) | `fm_masters` | nº do master | `numero`, `m_customer_doc` | `situacao`, `cliente_nome`, `m_entity_id`, `m_kind`, `m_description`, `m_category`, `m_proposal_ref`, `m_start_date`, `m_term_value`, `m_term_unit`, `m_end_date`, `m_validity_basis`, `m_segment_business`, `m_segment_product`, `m_unit_id`, `m_customer_name`, `m_customer_phone`, `m_customer_email`, `m_termination_fine`, `m_return_allowed`, `m_renewal_type`, `m_renewal_days`, `m_seller_name`, `m_adjust_index`, `m_adjust_period`, `m_last_adjust_date`, `m_gen_measurement`, `m_charge_fuel`, `m_charge_km_excess`, `m_accumulate_km`, `m_km_on_close`, `m_charge_daily_diff`, `m_advance_billing`, `m_charge_daily_on_pickup`, `m_auto_billing`, `m_implement_plates`, `m_discount_pct_e2`, `m_measurement_lead_days`, `m_billing_day`, `m_prorata_base`, `m_invoice_type`, `m_expense_invoice`, `m_misc_invoice_type`, `m_fuel_invoice_type`, `m_invoice_per_vehicle`, `m_detail_periods`, `m_fixed_due`, `m_fixed_due_day`, `m_due_days`, `m_first_due_date`, `m_invoice_notes`, `m_usage`, `m_wash_freq`, `m_wash_simple_qty`, `m_wash_full_qty`, `m_damage_auth_days`, `m_damage_fee_kind`, `m_damage_fee_value`, `m_notes`, `m_cancel_notes` |
| Contratinhos do master (um por placa; ABERTOS entram operacionais com o ciclo atual) (`contratinhos`) | `fm_contracts` | master/seq (ou placa) | `numero_master`, `placa`, `inicio`, `fim`, `valor_periodo` | `seq`, `modelo`, `item` (179: nº do item do master), `situacao`, `valor_km`, `franquia_km`, `hora_extra`, `desconto`, `desconto_valor`, `condutor`, `cpf_condutor`, `entrega`, `km_saida`, `combustivel_saida`, `km_acumulado`, `adiantamento`, `observacoes` |
| Itens do contrato master (179) (`master_itens`) | `fm_items` (+ placas em `fm_item_vehicles`) | master/nº do item (sem nº: master/modelo:valor) | `numero_master`, `modelo`, `valor_periodo` | `item`, `quantidade`, `valor_km`, `franquia_km`, `hora_extra`, `periodo_total`, `cor`, `tonalidade`, `final_placa`, `cor_placa`, `entrada`, `valor_liquido`, `local_retirada`, `local_reparo`, `equipamentos`, `observacoes` |
| Serviços adicionais do item do master (179) (`master_servicos`) | `fm_item_services` | master/item:serviço | `numero_master`, `descricao` | `item` (ou `modelo`), `valor_unitario`, `quantidade`, `percentual`, `por_diaria`, `incluido`, `flexivel`, `vezes_cobrar` |
| Contratos RAC (diária) ABERTOS — carro na rua: uso aberto na Frota + histórico (`rac_abertos`) | `fleet_uses` | nº do contrato | `numero`, `cpf_cnpj_cliente`, `placa`, `retirada` | `hora_retirada`, `devolucao_prevista`, `hora_devolucao`, `km_saida`, `combustivel_saida`, `valor_previsto`, `condutor`, `cnpj_empresa`, `observacoes` |
| Faturas em aberto com parcelas (uma linha por parcela → conta a receber, régua pausada) (`faturas_abertas`) | `fin_entries` | CNPJ empresa:nº:parcela | `numero`, `cpf_cnpj_cliente`, `vencimento`, `valor` | `cnpj_empresa`, `emissao`, `parcela`, `total_parcelas`, `valor_recebido`, `valor_fatura`, `numero_contrato`, `placa`, `descricao`, `forma`, `observacoes` |
| Contratos de alienação / financiamento (sem gerar pagamentos) (`alienacoes`) | `p170_alien_contracts` | nº do contrato | `numero`, `tipo`, `instituicao_doc`, `instituicao` | `cnpj_empresa`, `situacao`, `amortizacao`, `n_parcelas`, `inicio`, `termino`, `primeiro_vencimento`, `valor_parcela`, `taxa_mensal`, `iof`, `outras`, `garantia`, `entrada`, `residual`, `residual_vencimento`, `forma`, `placas`, `observacoes` |
| Parcelas restantes de alienação (conta a pagar por parcela) (`alienacao_parcelas`) | `fin_entries` | contrato:parcela | `numero_contrato`, `parcela`, `vencimento`, `valor` | `rotulo`, `observacoes` |
| Ordens de serviço (abertas e históricas) — número continua (`os_abertas`) | `fleet_work_orders` | nº da OS | `numero`, `placa`, `problema`, `abertura` | `tipo`, `situacao`, `previsao`, `conclusao`, `oficina`, `oficina_doc`, `km`, `total`, `custo_final`, `interna`, `documento`, `documento_fiscal`, `contrato`, `cnpj_empresa`, `observacoes` |
| Itens das OS (material/serviço, reembolsável) (`os_itens`) | `fleet_work_order_items` | OS:item | `numero_os`, `descricao`, `unitario` | `item`, `tipo`, `quantidade`, `desconto_unitario`, `preventiva`, `reembolsavel`, `valor_reembolso`, `observacoes` |
| Sinistros (o status do carro não é mudado pela importação) (`sinistros`) | `fleet_claims` | nº do sinistro | `numero`, `placa`, `data`, `descricao` | `tipo`, `tipo_locavia`, `situacao`, `hora`, `local`, `bo`, `numero_seguradora`, `condutor`, `condutor_doc`, `cpf_cnpj_cliente`, `franquia`, `estimado`, `aprovado_seguradora`, `indenizacao`, `data_indenizacao`, `observacoes` |
| Desmobilizações / vendas de veículos (`desmobilizacoes`) | `fleet_disposals` | placa:data/situação | `placa` | `motivo`, `situacao`, `preco_pedido`, `descricao`, `comprador`, `comprador_doc`, `data_venda`, `valor_venda`, `km`, `data_prevista`, `observacoes` |
| NF de entrada (compras) — entra lançada, sem gerar contas a pagar (`compras_nf`) | `p170_nf_entries` | CNPJ fornecedor:nº:série | `numero`, `fornecedor_doc`, `fornecedor`, `emissao`, `valor` | `serie`, `entrada`, `escrituracao`, `vencimento`, `impostos`, `desconto`, `frete`, `chave`, `modelo`, `especie`, `natureza`, `situacao`, `cnpj_empresa`, `observacoes` |

### Itens do contrato master e serviços adicionais (frente 179, P-177c)

> **Layout NÃO CONFIRMADO.** Não se sabe como o LOCAVIA exporta os itens do contrato master, nem se exporta. As duas
> entidades usam o layout **provável** (um arquivo com uma linha por item, outro com uma linha por serviço adicional) e
> **só os campos que já existem** na aba Itens / Serviços adicionais do contrato master da SAL. Nenhuma coluna foi
> inventada: o que vier a mais fica nos dados de origem (`migr_raw`) e na observação do item. Se a exportação real
> trouxer os itens dentro do arquivo do master ou dos contratinhos, é preciso novo ensaio com a amostra.

- **Item** (`master_itens`): modelo, quantidade, valor do período, valor do km, franquia, hora extra, cor, local de
  retirada, equipamentos… Duplicado: mesmo nº do item no master; sem nº, mesmo modelo, valor e cor. O modelo liga à
  Tabela de preços quando existe lá.
- **Serviço adicional** (`master_servicos`): valor unitário × quantidade, **ou** percentual sobre o valor do período,
  ou "incluído na tarifa" (registrado, nunca cobrado); "por diária", "flexível" e "vezes a cobrar" como na tela. O item
  é achado pelo **nº do item** ou, sem ele, pelo **modelo** (só se o master tiver um item com aquele modelo). Item não
  identificado = linha recusada.
- **Contratinho → item.** O lote de contratinhos ganhou a coluna opcional `item` (nº do item do master). A ligação é
  feita "quando dá para identificar":
  1. pelo **nº do item**, quando os dois arquivos trazem;
  2. senão pelo **modelo**, se o master tem **um só** item com aquele modelo (com mais de um, o **valor do período**
     desempata);
  3. sem certeza, o contratinho entra **sem item**, com aviso na simulação — funciona como antes (renova e fatura; só
     não cobra serviço adicional). Nunca se liga por aproximação: item errado cobraria serviço errado.
- **Ordem livre.** Itens antes dos contratinhos: cada contratinho liga ao entrar. Itens depois: o lote de itens liga os
  contratinhos do master que estavam sem item (inclusive os já renovados na SAL). A ligação não conta como alteração
  do contratinho.
- **Placa do item.** Cada placa ligada vira um veículo do item (aba Veículos do master), respeitando a **quantidade**
  do item: se já está cheia, o contratinho fica sem item e a simulação avisa para conferir a quantidade.
- **Cadeia de km por placa (177) e franquia efetiva (178) intactas.** Todos os ciclos da mesma placa vão para o mesmo
  veículo do item; os valores do contratinho (período, km, franquia) continuam os da linha **dele** — o item não os
  sobrescreve.
- **Nada é cobrado nem enviado na importação.** O serviço adicional só entra na conta quando uma pessoa com
  `fleet.faturar` calcula o ciclo (Faturar contrato master). Depois da importação dá para **gerar contratinho novo** a
  partir do item (incluir a placa na aba Veículos → Gerar contratos), sem cadastrar o item à mão.
- **Desfazer.** Lote de itens: solta os contratinhos que ele ligou e remove itens e placas. É recusado, com o motivo,
  se há serviço adicional de outro lote no item, contratinho ligado por outro lote ou gerado/renovado na SAL, ou
  cálculo já feito com serviço do item. Lote de serviços: recusado se o serviço já entrou em cálculo ou fatura. A
  linha de histórico que a importação escreve no master passou a levar o id do lote e sai junto — antes ela impedia
  desfazer o lote de contratinhos.
- **Faturas em aberto (179):** lote com título já recebido ou cancelado na SAL não se desfaz, mesmo que a baixa tenha
  sido no mesmo segundo da importação (a trava geral, por data de alteração, tem precisão de 1 segundo).
- Banco (só adiciona): `179_a_migracao_itens_master` — `migr_batch_id` em `fm_items`, `fm_item_services`,
  `fm_item_vehicles` e `fm_history`; `migr_item_ref` em `fm_items` e `fm_contracts`; `migr_item_batch_id` em
  `fm_contracts`. Testes: `test/177-ensaio-migracao.test.js` (testes "179 itens do master").

**Rotas novas** (em `/api/migracao`): `GET /conferencia-locavia` · `GET /lotes/:id/conferencia` ·
`GET /origem?tabela=&id=` · `GET /origem/busca?q=&entidade=` · `POST /anexos/simular` e `POST /anexos/importar`
(multipart `entity`, `files`, `confirmacao`) · `GET /anexos/:id`.

**Banco (só adiciona):** `171_migracao_raw` (`migr_raw`, `migr_attachments`) e `171_migracao_locavia`
(`migr_batch_id` nas tabelas de destino novas). Auditoria nova: `migracao.anexos_importados`, `migracao.anexo_baixado`.

## Aparência e avisos (frente 136)
- Tela no padrão visual da SAL (docs/UX-PADRAO.md e public/css/pessoas.css): indicadores em cartões, filtros em
  linha, tabelas com cabeçalho e linhas alternadas (rolam dentro da própria caixa no celular), etiquetas de situação
  com as cores do padrão (legíveis no modo escuro) e alvos de toque de pelo menos 40 px no celular.
- Confirmações, motivos e justificativas usam a janela padrão do sistema (dsConfirm/dsPrompt) e os avisos aparecem
  no canto da tela (dsToast); mensagens longas que precisam ser lidas abrem numa janela com "Entendi".
  Cancelar a janela não faz nada. As regras e o que cada botão faz continuam os mesmos.

## Ensaio geral (frente 177)

Ensaio de ponta a ponta com conjunto fictício, defeitos corrigidos, o que não está confirmado e o **roteiro do dia do
corte**: [ENSAIO-MIGRACAO-177.md](ENSAIO-MIGRACAO-177.md). Anexo de contrato com barra no número: `9001-1__arquivo.pdf`
ou `9001/1__arquivo.pdf` ligam ao contrato `9001/1`.

## Ensaio com base grande (frente 209)

Ensaio com 3.000 clientes, 150 veículos e 10.293 linhas fictícias: o que o módulo importa e o que não importa, a conta
de cada invariante, tempos, defeitos corrigidos, operação em cima da base migrada, o **roteiro do dia da migração** e
a lista do que confirmar quando o arquivo real chegar: [ENSAIO-MIGRACAO-209.md](ENSAIO-MIGRACAO-209.md).
Mudanças de comportamento: ao terminar, a importação recua em 1 segundo o horário e o carimbo do que gravou no último
segundo, para a trava do desfazer enxergar alteração feita logo em seguida (P-179c); o separador do CSV sai das 20 primeiras linhas; contrato aberto de carro que não está "Locado" gera aviso; o
total em aberto da Conferência LOCAVIA soma todos os clientes (`abertos_clientes`, `abertos_titulos`,
`abertos_listados`).

## Dias de débito e débito automático do cliente (frente 203)

Na importação de clientes, os campos "dias de tolerância" e "em débito automático" só são gravados por quem tem `crm.desbloquear`, com o motivo "migração lote N" na auditoria do cliente. Sem a permissão a linha entra e o lote registra o que deixou de aplicar. Detalhes: `docs/FRENTE-203.md`, seção 3.
