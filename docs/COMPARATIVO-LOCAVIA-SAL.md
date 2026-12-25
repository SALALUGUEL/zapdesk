# Comparativo LOCAVIA × SAL, tela por tela

Data: 25/12/2026 (levantamento original de 21/12/2026; reauditoria linha a linha na frente 186, em 22/12; reconferência das linhas não cobertas na frente 226, em 25/12). Fonte: os 25 manuais com prints da pasta do Dropbox "manuais do locavia 2026" (383 páginas). Os PDFs não foram copiados para o repositório, e nenhum dado de cliente dos prints foi transcrito.

Regra: só está marcado como **Coberto** o que tem evidência concreta no código da SAL (tela, rota ou tabela, com arquivo:linha). **Não confirmado** quer dizer que não deu para provar nem que existe nem que falta.

## Situação atual — reauditoria linha a linha (frente 186, 22/12/2026; reconferida na frente 226, 25/12/2026)

> **Frente 187 (22/12/2026):** as 16 lacunas internas que não dependiam de terceiros foram construídas (`docs/LOCAVIA-187.md`). As 17 linhas correspondentes abaixo foram atualizadas: 15 passaram a **Coberto** e 2 a **Depende de terceiro/dono** (impressão da requisição e modelos de carta de multa estão prontos; só o envio por e-mail depende do SMTP).

Cada linha das partes A, B e C abaixo foi conferida de novo **no código atual** (depois das frentes 167 a 186) e
reclassificada na própria tabela, com arquivo:linha e teste quando existe. Regras: **Coberto** só com evidência no
código; **Parcial** diz exatamente o que falta; **Falta** = procurado e não achado; **Não confirmado** = o manual do
LOCAVIA não deixa claro o que a tela faz, ou não foi possível provar no código; **Depende de terceiro/dono** = a parte
interna está pronta e o resto depende de fornecedor externo (NFS-e, SEFAZ, Info Multas, assinatura digital, gateway,
SMTP), do contador/jurídico ou de decisão do dono — não conta como coberto.

| Situação | Antes (21/12) | Agora (25/12, frente 226) |
|---|---|---|
| Coberto | 57 | 221 (81%) |
| Parcial | 154 | 13 |
| Falta | 52 | 0 |
| Não confirmado | 11 | 4 |
| Depende de terceiro/dono | — | 36 |
| **Total de telas e etapas** | **274** | **274** |

> **Recontagem (frente 191, P-187e):** o quadro acima e o quadro por manual abaixo foram recontados contra as linhas reais das tabelas de detalhe (partes A, B e C) e **conferem**: 216 Coberto, 17 Parcial, 0 Falta, 7 Não confirmado, 34 Depende de terceiro/dono = 274; os 25 manuais batem um a um. A diferença de 2 linhas apontada antes vinha de contar também os cabeçalhos dos dois quadros antigos "Totais … (desatualizado)", que têm uma coluna chamada "Coberto". O teste `test/191-comparativo-locavia.test.js` refaz a conta a cada `npm test`: quem mudar a situação de uma linha atualiza os dois quadros.

> **Reconferência (frente 226, 25/12/2026):** as 17 linhas "Parcial" e as 7 "Não confirmado" do quadro de 22/12 (216/17/0/7/34) foram conferidas de novo contra o código. Mudaram 8 linhas: 5 passaram a **Coberto** (reajuste da tarifa base em lote nos manuais 12 e 17, como proposta que uma pessoa aprova; Tarifa do manual 17, pela origem do desconto que já era gravada; aba Faturas do contrato nos manuais 11 e 17, construída), 2 passaram a **Depende de terceiro/dono** (relatórios de seminovos: construídos, falta a regra de comissão; contrato por e-mail: construído na frente 203, falta o envio real em produção) e 1 "Não confirmado" passou a **Parcial** (plano de manutenção: confirmado no código que a data da compra não é usada como base). Quadro novo: 221 Coberto, 13 Parcial, 0 Falta, 4 Não confirmado, 36 Depende de terceiro/dono = 274. As 13 parciais que ficam dependem de decisão do dono ou do contador, cada uma com o número da pendência na própria linha.

| Manual | Telas | Antes C/P/F/NC | Agora C/P/F/NC/Dep | Ainda falta (interno) | Depende de terceiro/dono | Não confirmado |
|---|---|---|---|---|---|---|
| 01 Encerramento de Contrato Fleet | 5 | 0/4/1/0 | 4/0/0/0/1 | — | 5º passo — Contrato Master (CaaS/Fleet): Alterar Situação | — |
| 02 Ordem de Compra | 9 | 1/8/0/0 | 9/0/0/0/0 | — | — | — |
| 03 Requisição de Compra | 9 | 4/4/0/1 | 7/1/0/0/1 | Aprovada — justificativa; gera OS e OC automaticamente | Ações da requisição (envio por e-mail) | — |
| 04 Cadastro de Taxas | 8 | 1/5/1/1 | 8/0/0/0/0 | — | — | — |
| 05 Movimentação de Veículos | 6 | 3/3/0/0 | 5/1/0/0/0 | Autorização gerada automaticamente ao registrar contrato | — | — |
| 06 Cadastro de Veículos | 14 | 2/10/2/0 | 12/0/0/1/1 | — | Modelos de Veículos | Relatórios de Ativos |
| 07 Reservas de Veículo | 17 | 4/12/1/0 | 14/0/0/0/3 | — | Formas de pagamento / garantia; Ações da reserva; Configuração "criar reserva já confirmada" | — |
| 08 Multas e Infrações | 17 | 4/10/3/0 | 14/0/0/0/3 | — | Gerenciador de Multas; Enviar Carta de Multa; Modelos de e-mail e impressão de cartas (envio do e-mail) | — |
| 09 Cadastro de Pessoas | 11 | 1/8/1/1 | 11/0/0/0/0 | — | — | — |
| 10 Faturamento | 14 | 1/8/5/0 | 8/2/0/0/4 | Documentos financeiros; Desconto antes e durante o faturamento | Opções do faturamento; Medição do contrato master: gerar, imprimir, exportar, aprovar/reprovar, e-mail; Gerenciador de Faturas; Listagem das Faturas: ações extras | — |
| 11 Faturar Contrato Rac | 8 | 4/2/0/2 | 6/1/0/0/1 | Faturamento antecipado: Faturas > Novo > vincular contrato RAC | Formas de pagamento = valores | — |
| 12 Tarifas Rac | 5 | 0/5/0/0 | 3/2/0/0/0 | Grupos / Valores; Adicionais | — | — |
| 13 Faturar Contrato Master | 5 | 0/1/4/0 | 4/0/0/0/1 | — | Configuração, aba Faturamento do master | — |
| 14 Nota Fiscal de Entrada | 7 | 2/4/1/0 | 3/0/0/0/4 | — | Cabeçalho da NF de entrada; Impostos da nota; Impostos por item, natureza da operação/CFOP; Relatório de NF de entrada: PDF, Excel, Excel Contábil | — |
| 15 Desmobilizacao | 12 | 1/7/4/0 | 10/0/0/0/2 | — | Configuração: "Tipo Documento Venda Veículo"; Relatórios de seminovos e Posição da Frota (regra de comissão) | — |
| 16 Sinistros | 11 | 4/6/1/0 | 11/0/0/0/0 | — | — | — |
| 17 Locação Aluguel Diário | 25 | 8/16/1/0 | 19/2/0/0/4 | "Criar saída do veículo automaticamente ao gravar"; Serviços adicionais | Formas de pagamento; Atualizar preço do combustível; Integrações (assinatura digital, rastreador, links de parcelamento e de pagamento); Enviar e-mail | — |
| 18 Ordem de Serviço | 21 | 1/13/6/1 | 18/1/0/0/2 | Imprimir OS e OC gerada automaticamente | Ações da listagem; Gerenciador de Ordem de Compra | — |
| 19 Locação Terceirização de Frota | 16 | 1/5/8/2 | 10/0/0/0/6 | — | Rescisão / Reajuste / Dados de renovação / Vendedor; Dados do faturamento; Operações; Impostos; Formas de pagamento; Ações do master | — |
| 20 Sistema e Cadastros | 12 | 5/7/0/0 | 8/2/0/2/0 | Login; Empresas multi-CNPJ | — | Atalho de suporte via WhatsApp; Relatórios do sistema |
| 21 Plano de Manutenção | 11 | 3/6/0/2 | 9/1/0/1/0 | Veículo › aba Plano | — | Notificações |
| 22 Cadastros de Ativos: Implementos | 6 | 0/1/5/0 | 6/0/0/0/0 | — | — | — |
| 23 Encerrando Contrato RAC | 9 | 6/1/1/1 | 8/0/0/0/1 | — | Imprimir / enviar contrato com o fechamento | — |
| 24 Tarifa CaaS | 5 | 0/3/2/0 | 4/0/0/0/1 | — | Aba Valores | — |
| 25 Contrato de Alienação | 11 | 1/5/5/0 | 10/0/0/0/1 | — | Tipo de alienação | — |

**Migração:** o importador (`src/migracao.js` + `src/migracao-locavia.js`, `docs/MIGRACAO.md`) cobre as entidades das
frentes 167–179 e guarda a linha inteira de cada planilha. **O formato real da exportação do LOCAVIA continua não
confirmado** (depende de amostra da InfoSistemas, P-23/P-04/P-171a).

---

## Totais (277 telas e etapas) — levantamento original de 21/12/2026 (desatualizado; vale o quadro do topo)

| Situação | Telas | % |
|---|---|---|
| Coberto | 58 | 21% |
| Parcial (existe algo parecido, faltam campos ou ações) | 157 | 57% |
| Falta | 51 | 18% |
| Não confirmado | 11 | 4% |

| Parte | Manuais | C | P | F | NC |
|---|---|---|---|---|---|
| A | 01–09 (encerramento Fleet, compras, taxas, movimentação, veículos, reservas, multas, pessoas) | 20 | 64 | 9 | 3 |
| B | 10–16 (faturamento, faturar RAC/master, tarifas RAC, NF de entrada, desmobilização, sinistros) | 13 | 36 | 14 | 2 |
| C | 17–25 (locação RAC, OS, Fleet, sistema/cadastros, plano de manutenção, implementos, encerramento RAC, tarifa CaaS, alienação) | 25 | 57 | 28 | 6 |

## Lacunas mais graves (risco alto na migração) — levantamento original de 21/12/2026 (desatualizado; vale o quadro do topo)

1. **Contrato Master Fleet/CaaS com ciclos mensais.** Apareceu nas três partes. Falta o contrato-mãe com contratos por placa e por ciclo: calcular, fechar, faturar e renovar o ciclo; pró-rata; franquia mensal de km; fatura antecipada; nota de débito. Hoje a medição e o pró-rata só existem para órgão público. Contratos Fleet/CaaS em andamento não têm onde continuar.
2. **Contratos em andamento no dia da troca.** O importador traz contratos, faturas e recibos só como histórico. Não existe contrato de balcão: hoje o contrato só nasce de reserva aprovada. Precisa de um plano de corte próprio.
3. **Faturamento.** A fatura tem um vencimento só: sem parcelas, sem lote, sem agrupar. Não há medição para clientes privados, nem faturamento de multas (com taxa administrativa) ou de OS reembolsável. Não confirmado: se o adiantamento é abatido no encerramento do RAC (risco de cobrar duas vezes).
4. **Crédito e preço por cliente.** A restrição do cliente só avisa e não bloqueia o contrato; não há "em débito" automático nem análise de crédito. Não existe "Tarifas Acordo" (preço combinado por cliente). Também faltam avalista, fiador e responsável financeiro.
5. **Frota patrimonial.** Faltam no cadastro do veículo: combustível, CRV, município de emplacamento e alienação/gravame. As movimentações não guardam a hora. A venda do veículo não gera conta a receber. Não há gestão de alienação (Price/SAC, residual, balão, parcelas automáticas). Faltam implementos, como carretas.
6. **Compras e fiscal.** A NF de entrada não tem impostos por item, CFOP, chave de acesso nem parcelas. A OS não gera ordem de compra e não há catálogo de serviços.

## Depende do dono ou de terceiros — levantamento original de 21/12/2026 (desatualizado; vale o quadro do topo)

- Decidir se a SAL vai operar Fleet, CaaS e implementos já na virada, ou só RAC no começo. Isso muda a prioridade das lacunas 1 e 5.
- NFS-e e certificado digital (P-11, contador); boleto e Pix em produção (P-05, Asaas).
- Integração Info Multas: terceiro, exige contrato e credencial.
- Regras comerciais: taxa administrativa de multas, tarifas por cliente, política de bloqueio por inadimplência. É decisão do dono; a IA não define.
- Exportação completa do LOCAVIA (InfoSistemas), incluindo anexos (CNH, contratos assinados, fotos), que hoje não são importados.

## Risco na migração (resumo) — levantamento original de 21/12/2026 (desatualizado; vale o quadro do topo)

- **Alto:** contratos master e Fleet/CaaS abertos; contratos e faturas em andamento; parcelas de alienação; cobranças de multas e avarias que hoje saem do LOCAVIA.
- **Médio:** campos de veículo que hoje vão para "observação"; tarifas e taxas não importadas; anexos.
- **Baixo:** cadastros simples (pessoas, categorias, usuários), já cobertos pelo importador.

Recomendação: manter o LOCAVIA em paralelo (como já previsto) até que pelo menos as lacunas 1 a 3 estejam feitas, testadas e homologadas pelo dono.

---


## Detalhe, parte A


Método: texto de cada manual por `pdftotext -layout` + leitura dos prints (páginas renderizadas). Para cada tela/etapa,
busca no repositório da SAL (rotas em `src/**/routes.js` e routers dos módulos, tabelas `CREATE TABLE` / `ALTER TABLE`
nas migrações, telas em `public/*.js`). Regra usada: **Coberto** só com evidência concreta no código; **Parcial** = existe
algo equivalente, mas faltam campos/ações vistos no print; **Falta** = procurado e não encontrado; **Não confirmado** =
não deu para confirmar nem negar pelo código. Nenhum dado de cliente dos prints foi copiado (só nomes de campos e funções).

Observações gerais que valem para vários quadros:
- A SAL é orientada a **locação diária (RAC) com pedido de reserva → aprovação humana → contrato**. Não há no código
  entidade de **contrato master Fleet/CaaS com ciclos mensais ("contratinhos")**; o mais próximo é a série base/renovação
  (3218/1 → 3218/2) de `src/contracts/renovacao.js:1-13`.
- `fee_types` (`src/lion/catalog.js:67`) são **adicionais da locação** (cadeirinha, motorista…), **não** taxas de IPVA/licenciamento.
- Movimentações da frota (`fleet_uses`, `src/frota/store.js:42-52`) guardam **só a data** (sem hora) e o km; o nível de
  combustível fica na vistoria (`fleet_inspections.fuel`, `src/frota/vistoria.js:24`).
- A ferramenta de migração (`src/migracao.js`, docs/MIGRACAO.md) importa clientes, veículos, multas, manutenções, contas e
  reservas futuras; **contratos, faturas e recibos entram só como histórico** (`migr_legacy_docs`), e **anexos não são importados**.

---

### 01 — Encerramento de Contrato Fleet (7 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Listagem do Histórico de Contratos Fleet (p.3) | Lista os "contratinhos" de cada contrato master (nº master, nº contrato, cliente, placa, empresa, início/término, status, pendências); ações: editar, deletar, consultar, cancelar, movimentar veículo, substituir, encerrar, reabrir, imprimir, e-mail, atualizar preço combustível, renovar, checklist | Coberto | Contratinhos do master com todas as ações: lista e CSV (`src/fleet-master/routes.js:67-68`), editar/imprimir/e-mail/movimentar/combustível/substituir/cancelar/encerrar/reabrir/renovar (`:70-80`); teste `test/frente167-fleet-master.test.js`. O e-mail sai quando o SMTP de produção estiver ligado (P-10) | Não | Alto — modelo de contrato diferente; contratos Fleet abertos não têm onde "continuar ciclando" |
| 1º passo — Movimentar veículo / entrada (p.3) | Data/hora da devolução, hodômetro, nível de combustível, tipo Entrada, dados da autorização de saída | Coberto | Movimentação com data/hora, km e combustível: `POST /api/fleet-master/contratos/:id/movimentar` (`src/fleet-master/routes.js:73`; `fm_contracts.moved_out_at/start_km/fuel_out`, `src/fleet-master/store.js:132`); lista Entradas e Saídas `fleet_movements` (`src/frota/cadastro-locavia.js:61`, `GET /api/frota/movimentacoes` `:634`); teste `test/frente169-locavia.test.js` | Não | Médio — sem hora na movimentação (afeta cálculo de horas extras e conferência com o LOCAVIA) |
| 2º/3º passo — Encerrar contrato: resumo e confirmação (p.4-5) | Resumo: diárias, km excedente (valor por km rodado, franquia km), proteções, adicionais; abas Adicionais, Descontos, Formas de Pagamento, Observações; motivo de encerramento; confirmação | Coberto | Encerramento Fleet com simulação e confirmação (`src/fleet-master/routes.js:77-78`): pró-rata, km excedente com franquia, avarias, repasses e taxa administrativa (`src/fleet-master/calc.js`), motivo de encerramento obrigatório (`src/fleet-master/store.js:1227`); testes `test/frente167-calc.test.js`, `test/frente167-fleet-master.test.js` | Dono: P-167a/b/c (valores das regras) | Alto — cálculo de encerramento Fleet (franquia mensal) não reproduzido |
| 4º passo — Status "Fechado" e ações pós-encerramento (p.6) | Consultar, Reabrir (só se não faturado), Imprimir contrato, Enviar e-mail, Inspeção/checklist | Coberto | Consultar, reabrir só se não faturado (`src/fleet-master/store.js:1274`), imprimir e e-mail (`src/fleet-master/routes.js:71-72,79`); vistoria/checklist do carro (`src/frota/vistoria.js`) | Não | Médio |
| 5º passo — Contrato Master (CaaS/Fleet): Alterar Situação (p.6) | Situações: Cancelado, Em Assinatura, Em Vigência, Encerrado, Liquidado com/sem opção de compra; ações do master: gerar contratos, assinatura digital, primeira cobrança antecipada | Depende de terceiro/dono | Situações do master, incluindo Liquidado com/sem opção de compra (`MASTER_STATUS`, `src/fleet-master/store.js:219-221`; `POST /masters/:id/situacao` `routes.js:46`); gerar contratos (`:47`) e primeira cobrança antecipada (`:48`). Assinatura digital: não há | Terceiro: assinatura digital (P-07) | Alto — carteira de contratos de assinatura/terceirização sem destino na SAL |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: não existe o conceito de contrato master Fleet/CaaS nem ciclos mensais com franquia de km; encerramento
é só o RAC. Dados a migrar: contratos master e contratinhos (abertos e encerrados), tarifa mensal, franquia e valor do km,
datas/horas de início e término, situação do master, pendências de faturamento — hoje só cabem como histórico (`migr_legacy_docs`).

---

### 02 — Ordem de Compra (17 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Contratos com Fornecedor (p.4-5) | Cabeçalho do contrato + aba Itens (material, valor unitário, quantidade); editar/excluir/consultar | Coberto | Contratos com terceiros (`src/juridico-gestao.js:45-66`) + itens do contrato com material/serviço, unidade, quantidade e valor unitário (`saveContractItem`, `src/locavia-186.js:553`; tela 🗂️ Cadastros LOCAVIA › Compras); teste `test/186-locavia-complementos.test.js` | Não | Médio — preços contratados por item se perdem |
| Solicitação de Cotação (p.6-7) | Data, solicitado por, tipo de compra, motivo/observações; itens (produto/serviço, quantidade, grupo de despesa) | Coberto | Requisição com tipo de compra (`PURCHASE_TYPES`, `src/compras-170.js:30,40`) e grupo de despesa por item (`purchase_items.expense_group_id`, `:41`); `PUT /api/frota-patrimonio/compras/:id` (`src/frota/p170-routes.js:185`); teste `test/170-patrimonio.test.js` | Não | Baixo |
| Mapa de Cotação — itens, importar de solicitações, fornecedores (p.8-9) | Responsável; itens; importar itens de várias solicitações; pesquisar/adicionar/remover fornecedores | Coberto | Mapa de cotação que importa os itens de várias requisições abertas, compara fornecedores e leva as cotações para cada requisição (`src/locavia-187-compras.js:94,203`; teste `test/187-c-compras.test.js`). O mapa não escolhe, não aprova e não emite pedido | Sim | Baixo |
| Mapa de Cotação — aba Cotação (p.10) | Fornecedor, contato, telefone, formas de pagamento, valor à vista, valor a prazo, prazo de entrega, valor do frete, frete | Coberto | Cotação com contato, telefone, formas de pagamento, valor à vista, a prazo e frete (valor e modalidade): `src/compras-170.js:42`, `PUT /compras/:id/cotacoes/:qid` (`src/frota/p170-routes.js:186`) | Não | Baixo |
| Ordem de Compra — cadastro e itens (p.11-12) | Fornecedor, nº documento, data do pedido, itens | Coberto | Emissão do pedido PC-00001 `POST /api/compras/pedidos/:id/emitir` (`src/compras.js:1537`; colunas `po_number`, `po_date`, `expected_date` :120-134). Obs.: o PC nasce da requisição aprovada | Não | Baixo |
| Ordem de Compra — forma de pagamento/parcelas e anexos (p.13) | Tipo de documento, forma de pagamento, valor, parcelas; anexos | Coberto | Formas de pagamento/parcelas da OC (`PUT /compras/:id/pagamentos`, `src/frota/p170-routes.js:187`) e anexos (`src/compras.js:1546`) | Não | Médio — parcelas de OCs em aberto precisam ir para o financeiro à mão |
| Gerar Pagamento (p.14) | Gera contas a pagar a partir da OC | Coberto | Contas a pagar em rascunho a partir das parcelas da OC, aprovadas por pessoa (`POST /compras/:id/gerar-pagamentos`, `src/frota/p170-routes.js:188`; `src/frota/p170-base.js` approveDrafts); teste `test/170-patrimonio.test.js`, `test/180-patrimonio.test.js` | Não | Médio |
| Ações da OC (p.15) | Editar, deletar, consultar, cancelar, replicar, imprimir OC, enviar e-mail, estornar pagamento | Coberto | Editar, cancelar, replicar (`src/frota/p170-routes.js:190`), imprimir (`:191`), estornar pagamentos (`:189`); envio do pedido ao fornecedor por e-mail como "Compras — SAL" (`src/decisoes-172.js:86`). Não apaga (regra do sistema) | Terceiro: SMTP de produção (P-10) | Baixo |
| Gerenciador de OC (p.16) | Seleção múltipla: gerar PDF, Excel, gerar pagamento, estorno | Coberto | Seleção de várias ordens de compra com geração dos pagamentos ou estorno de uma vez, sempre em rascunho e com o resultado ordem a ordem (`src/locavia-187-compras.js:261`; teste `test/187-c-compras.test.js`) | Sim | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: forma de pagamento/parcelas na OC, frete na cotação, replicar/e-mail/estorno, itens nos contratos com
fornecedor. Dados a migrar: OCs em aberto (itens, fornecedor, parcelas), contratos com fornecedor e seus preços, cadastro de
materiais/serviços (a importação genérica não tem entidade "compras" nem "itens de estoque" — docs/MIGRACAO.md, tabela de entidades).

---

### 03 — Requisição de Compra (12 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Estrutura Hierárquica e Centro de Custo (p.3) | Quem aprova, faixas de valor e momentos de aprovação; centros de custo | Coberto | Alçadas: níveis e regras por faixa de valor, 1 ou 2 etapas (`alc_levels`/`alc_rules`, `src/alcadas.js:40-62`; rotas `/niveis`, `/regras` :550-555); centros de custo `cost_centers` (`src/orcamento.js:54`) | Dono: cadastrar níveis, valores e aprovadores | Baixo |
| Nível "Fornecedor" para lançamento pelo portal do fornecedor (p.3) | Fornecedor lança a requisição sem poder aprovar | Coberto | Fornecedor com cadastro aprovado lança a requisição na Área do fornecedor; entra como solicitação e só uma pessoa de Compras aceita (vira requisição aberta) ou recusa (`src/locavia-187-portal.js:67,116`; teste `test/187-f-portal-fornecedor.test.js`) | Sim | Baixo |
| Etapas no Atendimento ao Fornecedor (p.4-5) | Requisição só abre com "orçamento solicitado" e "orçamento recebido" preenchidos | Coberto | Etapas "orçamento solicitado" e "orçamento recebido" na OS travam o "Gerar compra" (opção da empresa, ligada por padrão) (`src/locavia-187-frota.js:196,226`; teste `test/187-b-frota-manutencao.test.js`) | Sim | Baixo |
| Abertura — Gerar Requisição de Compra (p.6) | Gera a requisição ligada ao atendimento/item | Coberto | `requestFromOrder` (`src/ligacoes.js:334`) liga requisição à OS e ao carro | Não | Baixo |
| Ações da requisição (p.7) | Editar, deletar, consultar, imprimir, enviar e-mail, cancelar itens | Depende de terceiro/dono | Impressão (PDF) da requisição antes de virar pedido (`src/locavia-187.js:193`; teste `test/187-a-registros.test.js`). O envio por e-mail depende do servidor de e-mail (SMTP) da empresa | Sim | Baixo |
| Incluir itens e iniciar fluxo de aprovação (p.8) | Adicionar material/serviço; pergunta se inicia aprovação conforme limite do usuário | Coberto | `PUT /pedidos/:id/itens`, `POST /pedidos/:id/enviar` (`src/compras.js:1530,1534`), aprovação com alçada `checkAlcada` (:1098-1108) | Não | Baixo |
| Ações do item (p.9) | Editar, alterar categoria de cobrança, informações adicionais, cancelar item | Coberto | Categoria de cobrança e grupo de despesa por item (`purchase_items.charge_category`, `src/compras-170.js:41`; `PUT /compras/:id` `src/frota/p170-routes.js:185`) | Não | Baixo |
| Aprovada — justificativa; gera OS e OC automaticamente (p.10) | Justificativa de alteração; situação Aprovada; cria Ordem de Serviço e Ordem de Compra | Parcial | Aprovação com comentário e alçada (`src/compras.js:1535`); OS gera a requisição (`src/frota/p170-routes.js:128`). **Falta:** criar a OS e a OC sozinhas na aprovação (o pedido é emitido por ação de pessoa — desenho da SAL) | Dono: manter a emissão manual ou automatizar (P-186a) | Médio — muda o fluxo da equipe |
| Aba Fluxo de Aprovação (p.11) | Efetuado em, situação, ação, efetuado por, nível, comentário | Coberto | `alc_decisions` (quem, nível, quando, decisão, comentário — `src/alcadas.js:12,64`) e histórico `purchase_events` (`src/compras.js:193`); fila "Aguardando minha aprovação" `GET /api/alcadas/fila` (:556) | Não | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: geração automática de OS/OC na aprovação, impressão/e-mail da requisição, "categoria de cobrança" por item.
Dados a migrar: requisições em andamento com histórico de aprovação (sem entidade na ferramenta de migração; recomenda-se
encerrar no LOCAVIA ou relançar à mão), estrutura de aprovadores e centros de custo (cadastro manual).

---

### 04 — Cadastro de Taxas (12 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Tipos de Taxas (p.3) | Descrição, padrão do nº documento para pagamentos, natureza do gasto | Coberto | Tipos de taxa cadastrados pela empresa, com natureza (`GET/POST/PUT /api/frota/taxas/tipos`, `src/frota/cadastro-locavia.js:638-640`); teste `test/frente169-locavia.test.js` | Não | Médio |
| Taxas — principal e aba Valores (p.4-5) | Placa, data de emissão, exercício; valores: tipo, natureza, fornecedor, valor, vencimento | Coberto | Taxa por placa e exercício com vários valores (tipo, fornecedor, valor, vencimento): `fleet_taxes.exercise_year` (`src/frota/cadastro-locavia.js:103`), `POST /taxas`, `/taxas/:id/valores` (`:644,649`) | Não | Médio — histórico de IPVA/licenciamento por exercício não tem campo próprio |
| Ações (p.6) | Editar, deletar, consultar, replicar, estornar | Coberto | Replicar a taxa para outro exercício e/ou outras placas, com os vencimentos deslocados e sem criar conta a pagar (`src/locavia-187.js:160`; teste `test/187-a-registros.test.js`) | Sim | Baixo |
| Taxas Detalhes por UF (p.7) | Valores de taxa padrão por estado | Coberto | Padrão de taxa por UF (`GET/PUT /api/frota/taxas/uf`, `src/frota/cadastro-locavia.js:641-642`) | Não | Baixo (só se a frota tiver placas de várias UFs) |
| Gerenciador de Taxas — gerar pagamento (p.8) | Filtros; seleção de várias taxas; gera contas a pagar com forma de pagamento e tipo de documento | Coberto | Gerar conta a pagar de várias taxas de uma vez, só por pessoa (`POST /taxas/valores/gerar-pagamento`, `src/frota/cadastro-locavia.js:645`; permissão `frota.taxas.pagar` HUMAN_ONLY) | Não | Médio |
| Contas a Pagar — baixa (p.9) | Pagamento fica pendente para baixa | Coberto | Lançamentos `GET/POST/PUT /api/financeiro/lancamentos`, pagamento parcial (`src/financeiro-routes.js:47-62`) | Não | Baixo |
| Estornar pagamento (p.10) | Filtra taxas com pagamento gerado e estorna | Coberto | Estorno do pagamento gerado (`POST /taxas/valores/:id/estornar`, `src/frota/cadastro-locavia.js:647`) | Não | Baixo |
| Relatório Pagamentos Abertos por Fornecedor (p.11) | Filtros; PDF ou Excel | Coberto | Relatório "pagamentos abertos por fornecedor" com total por fornecedor, CSV e PDF (`openPayables`, `src/locavia-186.js:579`; `GET /api/locavia-186/pagamentos-abertos[.csv | .pdf]`); teste `test/186-locavia-complementos.test.js`| | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: tipos de taxa configuráveis com natureza de gasto, exercício, taxas por UF, geração de pagamentos em lote.
Dados a migrar: IPVA/licenciamento/seguro por placa e exercício (valor, vencimento, pago ou não) — a ferramenta de migração
não tem entidade "taxas/documentos do carro"; os saldos a pagar entram como contas a pagar.

---

### 05 — Movimentação de Veículos (6 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Autorização de Saída (p.3) | Veículo, autorizado por, motivo (venda, abastecimento, manutenção, translado, uso interno…), fornecedor/local, condutor | Coberto | Autorização de saída com motivo tabelado (`EXIT_REASONS`, `src/frota/cadastro-locavia.js:137`), autorizado por, local/fornecedor e condutor (`POST /api/frota/autorizacoes-saida` `:636`); carro com restrição só sai com ela (`:238`); teste `test/frente169-locavia.test.js` | Não | Médio |
| Autorização gerada automaticamente ao registrar contrato (p.3) | Contrato cria a autorização de saída | Parcial | A saída fica ligada à reserva/contrato (`src/frota/checkout.js:33-35`). **Falta:** a autorização nascer sozinha ao gravar o contrato (hoje a saída é um ato do operador) | Dono: manter a saída como ato separado (desenho atual) ou automatizar (P-186b) | Baixo |
| Entradas e Saídas — registrar saída (p.4) | Placa, data/hora, hodômetro, nível de combustível; dados da autorização | Coberto | Saída com data, hora, km e combustível (`fleet_uses.start_time`, `fleet_movements`, `src/frota/cadastro-locavia.js:61-74,227`) | Não | Médio — sem hora |
| Veículo autuado durante a saída = "em serviço" (p.4) | Indica quem estava com o carro na data da multa | Coberto | `whoHadIt` (`src/frota/multas.js:67-72`) busca a saída (inclusive uso interno) na data; `GET /api/frota/multas/quem` (routes.js:156) | Não | Baixo |
| Busca por placa: status e motivo da saída (p.5) | Status atual e motivo | Coberto | `GET /api/frota/veiculos?q=` (routes.js:81), situações em `STATUS` (store.js:55), detalhe com saída em aberto (`vehicleDetail` :307) | Não | Baixo |
| Controle de saída/retorno do carro alugado (p.5) | Saída na abertura do contrato e entrada na devolução | Coberto | Saída `POST /veiculos/:id/saida` e devolução `POST /usos/:id/devolucao` (routes.js:87,100) | Não | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: hora da movimentação, motivo/autorizador/local da autorização de saída. Dados a migrar: carros que
estão fora no dia do corte (com quem, km de saída) — a migração de veículos não cria a saída em aberto; precisa ser lançada à mão.

---

### 06 — Cadastro de Veículos (18 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Grupos de Veículos (p.4) | Descrição, letra (sigla), sub-descrição | Coberto | Sub-descrição do grupo (`PUT /api/frota/cadastro/grupos/:id`, `src/frota/cadastro-locavia.js:380,631`) | Não | Médio — casar grupo do LOCAVIA com categoria da SAL |
| Modelos de Veículos (p.5) | Código FIPE, capacidade do tanque, imagem do modelo | Depende de terceiro/dono | Código FIPE e capacidade do tanque no modelo (`src/frota/cadastro-locavia.js:388-393,632`). Consulta automática da tabela FIPE: não há | Terceiro: serviço FIPE | Baixo |
| Modelo — Planos de Manutenção e Equipamentos (p.6) | Plano preventivo do modelo; itens de série e acessórios | Coberto | Planos preventivos por modelo (`src/frota/p170-routes.js:137`) e lista de equipamentos de série e acessórios do modelo (`src/locavia-187-frota.js:274`; teste `test/187-b-frota-manutencao.test.js`) | Sim | Baixo |
| Modelo — Acessórios/Materiais e aba Veículos (p.7) | Liga material do estoque ao equipamento; quantos carros por modelo | Coberto | Equipamento do modelo ligado ao material do estoque, com a quantidade de carros do modelo (`src/locavia-187-frota.js:259,274`; teste `test/187-b-frota-manutencao.test.js`) | Sim | Baixo |
| Vida Útil de Material (p.8) | Cadastro de material com vida útil para sugerir trocas | Coberto | Vida útil do material em km e meses e estoque máximo (`stock_items.life_km/life_months/max_milli`, `src/frota/os-170.js:44,155`; `PUT /materiais/:id` `src/frota/p170-routes.js:117`) | Não | Baixo |
| Veículo — aba Principal (p.9) | MVA, placa, cor, Renavam, classificação, chassi, ano fab./modelo, tipo de combustível, nº CRV, modelo, portas, passageiros, empresa de posse, município de emplacamento, pátio, hodômetro, nível de combustível, status, localização, restrição, cliente | Coberto | Todos os campos da aba Principal (MVA, classificação, CRV, combustível, ano modelo, posse, emplacamento, pátio, localização, restrição, cliente): `src/frota/cadastro-locavia.js:41-44,190-201`; teste "campos do veículo" em `test/frente169-locavia.test.js` | Não | Alto — campos do CRLV sem destino viram observação na importação |
| Veículo — aba Compra (p.10) | Empresa de compra, data, nº NF, valor, imobilizado, ordem de investimento; Situação do Proprietário (pendente de alienação, gravame, liberado, sublocado, garantia, alienado, próprio) | Coberto | Aba Compra e situação do proprietário (`OWNER_SITUATIONS`, `owner_situation`, `lien_holder`: `src/frota/cadastro-locavia.js:44,132,200`); contrato de alienação (`src/frota/alienacao.js`) | Não | Alto — dado jurídico/financeiro (alienação, gravame) |
| Veículo — Equipamentos e aba Venda (p.11) | Itens do carro; data e valor previstos de venda | Coberto | Itens de série e acessórios do carro (`fleet_vehicles.serial_items/accessories`, `src/frota/cadastro-locavia.js:47,192`); venda prevista (`sale_forecast_*`) e desmobilização (`src/frota/desmob-170.js`) | Não | Baixo |
| Veículo — abas de histórico (p.12) | Movimentações, multas, documentação, atendimentos | Coberto | Linha do tempo `GET /api/frota/veiculos/:id/linha-do-tempo` (`src/frota/gestao.js:800`); multas no detalhe (`src/frota/store.js:327`); documentos (`/veiculos/:id/documentos` gestao.js:784) | Não | Baixo |
| Salvar → "gerar pagamento do veículo?" (p.13) | Lança conta a pagar da compra | Coberto | `POST /api/frota/veiculos/:id/conta-compra` (`src/frota/desmobilizacao.js:563`; `createEntry` :493) | Não | Baixo |
| Movimentação de entrada inicial (Em preparação → Disponível) (p.14) | Data de compra, hodômetro, combustível | Coberto | Status "Em preparação" e entrada inicial com data, km e combustível (`POST /api/frota/veiculos/:id/entrada-inicial`, `src/frota/cadastro-locavia.js:143,296,633`) | Não | Baixo |
| Relatórios de Ativos (p.15) | Vários modelos de relatório da frota | Não confirmado | O manual só diz que há "ampla variedade" de relatórios de ativos, sem listar. A SAL tem rentabilidade, ocupação, OS, combustível, TCO e, desde a frente 226, posição da frota por situação e unidade e os relatórios de seminovos (`src/orcamento.js`, `src/relatorios-226.js`). Reconferido na frente 226: nada no código nem em docs/ diz quais relatórios o LOCAVIA tem (P-186j) | Não | Baixo |
| Restringir veículo / Gerenciador de Restrições (p.16) | Restrição com motivo (uso interno, preparação p/ venda, oficina), em lote, remover | Coberto | Restrição por placa com motivo tabelado (`src/frota/cadastro-locavia.js:136,201`) e aplicar/remover em vários carros de uma vez (`restrictBatch`, `src/locavia-186.js:518`); teste `test/186-locavia-complementos.test.js` | Não | Médio |
| Histórico de km / Atualizar km em lote (p.17) | Histórico (placa, operação, data, km anterior/novo); atualizar km dos disponíveis | Coberto | Histórico de km por carro e atualização de km em lote, só carros disponíveis e sem deixar o km descer (`kmHistory`/`kmBatch`, `src/locavia-186.js:473,487`); teste `test/186-locavia-complementos.test.js` | Não | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: campos de CRLV (combustível, CRV, município, empresa de posse), situação do proprietário/alienação,
equipamentos/acessórios, histórico de km. Dados a migrar: cadastro completo de veículos (a migração de veículos já existe
— `fleet_vehicles`, duplicado pela placa), grupos e modelos (cadastro manual), compra (valor/data/NF), alienação/gravame,
documentos digitalizados (anexos não importados).

---

### 07 — Reservas de Veículo (19 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Requisitos (p.3) | Veículos disponíveis, clientes cadastrados, tarifas configuradas | Coberto | Catálogo/tabela de preços (`src/lion/catalog.js`), CRM (`src/crm/customers.js:26`), frota (`src/frota/store.js:15`) | Dono: tabela de preços | Baixo |
| Nova reserva — origem, tipo (por veículo/por grupo), cliente (p.4) | Origem (balcão, central, redes, loja…), status, empresa, voucher, tipo de reserva, cliente cadastrado ou manual | Coberto | Reserva por grupo, modelo ou placa (`src/reservas-174.js:422`); origem comercial tabelada e voucher por reserva (`saveReservationExtra`, `src/locavia-186.js:197`; aparece dentro do pedido); teste `test/186-locavia-complementos.test.js` | Não | Médio |
| Retirada / Devolução e seleção do veículo (p.5) | Datas, local de retirada e devolução, selecionar veículo disponível | Coberto | `start_at`/`end_at` e local de retirada/devolução (unidade, endereço, hora, taxa de entrega — `src/lion/reservations.js:114-131`); disponibilidade `GET /api/rent/disponibilidade` (`src/rent/routes.js:39`) | Não | Baixo |
| Resumo da locação (p.6) | Cálculo da tarifa | Coberto | Cotação no servidor `POST /api/lion/quote` (`src/lion/routes.js:96`), `quote_json`/`quote_hash` | Não | Baixo |
| Condutores / Serviços adicionais (p.7) | Um ou mais condutores, condutor principal; adicionais cobrados | Coberto | Adicionais (`fee_types`), condutores/papéis da reserva (`src/rent/rac-locavia.js:39`) e condutor principal do cliente (`setMainDriver`, `src/locavia-186.js:255`); teste `test/186-locavia-complementos.test.js` | Não | Baixo |
| Formas de pagamento / garantia (p.8) | Pagamento ou garantia vinculados à reserva | Depende de terceiro/dono | Link de pagamento e caução (`src/lion/routes.js:112`, `src/frota/caucao.js`) | Terceiro: gateway (P-05) | Médio |
| Observações/Cancelamento, Faturas, Anexos (p.9) | Observações, motivo de cancelamento, faturas da reserva, anexos | Coberto | Observações, cancelamento com motivo, faturas ligadas e anexos cifrados da reserva (`src/reservas-175.js:342-348`; teste `test/175-reserva-docs.test.js`) | Não | Baixo |
| Ações da reserva (p.10) | Editar, excluir, consultar, cancelar com motivo, imprimir, e-mail, gerar fatura antecipada | Depende de terceiro/dono | Editar, cancelar, imprimir em PDF (`src/reservas-175.js:357`), e-mail (`:365`), PDF pelo WhatsApp (`src/reservas-176.js:172`), fatura antecipada (linha abaixo). Excluir: por regra a reserva é cancelada, nunca apagada | Terceiro: SMTP (P-10) | Baixo |
| Adiantamento de reserva (parâmetro + fatura antecipada) (p.11-12) | Natureza da receita; gerar fatura antecipada com forma de pagamento | Coberto | Fatura antecipada (meio "Antecipada", `src/faturamento-completo.js:84,198,556`), abatida no encerramento sem cobrar em dobro (`racComposition`, `:830`); teste `test/168-faturamento-completo.test.js` | Não | Médio |
| Exibir Reservas (p.13) | Filtrar; gerar contrato, cancelar, PDF, Excel, confirmar, e-mail | Coberto | Lista com filtros, CSV e PDF (`src/reservas-174.js:417-419`) | Não | Baixo |
| Configuração "criar reserva já confirmada" (p.14) | Dispensa confirmação manual | Depende de terceiro/dono | A SAL exige aprovação de pessoa (`src/lion/reservations.js:29-48`) | Dono: decisão de projeto | Baixo |
| Exibir disponibilidade de veículos (p.15) | Disponibilidade por período com filtros | Coberto | `GET /api/rent/disponibilidade` (`src/rent/config.js:107`), calendário por carro e categoria `GET /api/frota/calendario` (`src/frota/routes.js:110`) | Não | Baixo |
| Ocorrências negativas (p.15) | Registro de cancelamentos/desistências com motivo | Coberto | Ocorrências negativas: motivos cadastrados, registro por tipo e relatório por motivo em CSV/PDF (`createOccurrence`, `src/locavia-186.js:228`); teste `test/186-locavia-complementos.test.js` | Não | Baixo |
| Feriados (p.15) | Feriados com aviso ao operador | Coberto | Feriados cadastrados (Horas úteis/Jurídico) e aviso ao operador quando a retirada ou a devolução cai em feriado, dentro do pedido (`holidayWarnings`, `src/locavia-186.js:180`; `public/locavia-186.js`); teste `test/186-locavia-complementos.test.js` | Não | Baixo |
| Mapa de Reservas (p.16) | Todas as reservas no período, filtros empresa/grupo/modelo/veículo | Coberto | Mapa com filtros empresa/grupo/modelo/veículo (`GET /api/reservas-174/mapa`, `src/reservas-174.js:415`) | Não | Baixo |
| Kanban de Reservas (p.17) | Colunas: confirmadas, entregas pendentes/concluídas/canceladas; devoluções previstas/aguardando fechamento/concluídas | Coberto | Kanban de entregas e devoluções (`GET /api/reservas-174/kanban`, `src/reservas-174.js:416`) | Não | Baixo |
| Relatórios (p.18) | Relatórios com filtros, PDF/Excel | Coberto | Relatório de reservas em PDF e CSV (`src/reservas-174.js:418-419`; teste `test/174-reservas.test.js`) | Não | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: reserva por placa, origens comerciais, impressão/e-mail da reserva, kanban de entregas/devoluções, fatura
antecipada como ação. Dados a migrar: reservas futuras (já suportado: entram como pedido "Aguardando análise", com o valor
antigo nas observações — docs/MIGRACAO.md "Reservas futuras (121)"); pagamentos antecipados já recebidos precisam ser conferidos à mão.

---

### 08 — Multas e Infrações (20 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Parâmetros de multas na Empresa (p.3) | Natureza de gasto/receita de multas, tipo de documento, "gerar pagamento", categoria de órgão autuador, taxas e descontos | Coberto | Parâmetros de multa por empresa: natureza de gasto/receita, tipo de documento, gerar pagamento, categoria de órgão, taxa e descontos (`billing_company_params.fine_*`, `src/faturamento-completo.js:42-52`; `PUT /api/faturamento/parametros/empresa` `:1697`) | Não | Médio |
| Fornecedor com categoria Órgão Autuador (p.4) | Órgão autuador como fornecedor | Coberto | Órgão autuador da multa ligado ao cadastro do fornecedor (`setFineOrgan`, `src/locavia-186.js:433`; `fleet_fines.organ_supplier_id`); categoria de órgão nos parâmetros (`src/faturamento-completo.js:50`); teste `test/186-locavia-complementos.test.js` | Não | Baixo |
| Cliente — taxa/valor e desconto padrão na cobrança de multas (p.5) | Taxa administrativa e % de desconto por cliente | Coberto | Taxa administrativa e desconto por cliente (`billing_customer_params.admin_fee_*`/`receive_discount_*`, `src/faturamento-completo.js:74-75`; `PUT /parametros/clientes` `:1700`) | Não | Médio |
| Cadastro da multa — placa, data/hora, Pesquisar Infrator (p.6) | Localiza contrato e carrega contrato/condutor | Coberto | `POST /api/frota/multas`, `GET /api/frota/multas/quem` (`src/frota/routes.js:151-167`; `whoHadIt` multas.js:67) | Não | Baixo |
| AIT, órgão autuador, infração, município (p.7) | Dados do auto; tabela de infrações | Coberto | Dados do auto (`src/frota/multas.js:15-40`) e tabela de infrações da empresa: código → descrição, gravidade, pontos, valor (`saveInfraction`, `src/locavia-186.js:392`); teste `test/186-locavia-complementos.test.js`. Os valores são digitados pela empresa (o sistema não traz a tabela do CTB) | Não | Baixo |
| Aba Financeiro (p.8) | Pago pelo cliente, % desconto, taxa administrativa, gera contas a pagar | Coberto | Taxa administrativa (20% padrão), desconto e conta a pagar ao órgão em rascunho (`src/faturamento-completo.js:1714-1724`); teste "multa" em `test/168-faturamento-completo.test.js` | Não | Médio |
| Recurso/Cancelamento (p.9) | Data de entrada, prazo, data limite, situação (em julgamento/deferido/indeferido) | Coberto | Recurso da multa com instância, data de entrada, data limite, protocolo e resultado em julgamento/deferido/indeferido (`saveAppeal`, `src/locavia-186.js:442`); defesa com modelo do Jurídico (`src/ligacoes.js:566`); teste `test/186-locavia-complementos.test.js` | Não | Baixo |
| Histórico Financeiro (p.10) | Pagamento, recebimento e faturamento da multa | Coberto | Histórico financeiro da multa: faturamento, recebimento e conta a pagar (`fine_billing`, `fine_payable_drafts`, `src/faturamento-completo.js:164-180,1714`) | Não | Médio |
| Anexos (p.11) | Documentos da multa | Coberto | Auto, notificação, boleto e comprovante anexados na própria multa, no cofre cifrado dos anexos da frota (`src/locavia-187.js:116`; teste `test/187-a-registros.test.js`) | Sim | Baixo |
| Ações (p.12) | Editar, deletar, consultar, cancelar, imprimir, alterar status | Coberto | `PUT /api/frota/multas/:id` (routes.js:166), situações incl. cancelada/encerrada (multas.js:42-50), texto da multa (`fineText` :190). Não apaga (decisão de projeto) | Não | Baixo |
| Posição Geral (p.13) | Prazos de identificação em 7 dias, pagamentos em 5 dias, multas a faturar | Coberto | Indicação em 7 dias e "a cobrar" no painel (`src/frota/multas.js:54`); cartão "pagamentos nos próximos 5 dias" com as multas não pagas a vencer (`finesDueSoon`, `src/locavia-186.js:689`; 🗂️ Cadastros LOCAVIA › Multas); teste `test/186-locavia-complementos.test.js` | Não | Baixo |
| Aba Multas no cadastro do veículo (p.14) | Multas da placa | Coberto | `src/frota/store.js:327` (detalhe do veículo) | Não | Baixo |
| Faturar Multas / Medição (p.15) | Fatura multas, gera/aprova/cancela medição | Coberto | Faturar multas com medição quando o cliente exige (`POST /rascunhos/origem/:origem/:id`, `/rascunhos/:id/medicao`, `src/faturamento-completo.js:1683,1690-1693`); teste `test/168-faturamento-completo.test.js` | Não | Alto — repasse de multas a clientes PJ por medição não existe |
| Modelos de e-mail e impressão de cartas (p.16) | Modelos de e-mail e carta de multa | Depende de terceiro/dono | Modelos editáveis de carta e de e-mail de multa, com campos; gera a carta em PDF e o texto pronto (`src/locavia-187-docs.js:69,107`; teste `test/187-d-documentos.test.js`). O envio do e-mail depende do servidor de e-mail (SMTP) da empresa | Sim | Baixo |
| Gerenciador de Multas (p.17) | Colunas visíveis, Info Multas, Excel, vincular órgão ao fornecedor, alterar status | Depende de terceiro/dono | Lista com filtros e relatório em XLSX (`src/orcamento.js:875`). Info Multas: não há | Terceiro: Info Multas (contrato e credencial) | Médio — se hoje as multas entram pela integração, passarão a ser lançadas à mão |
| Enviar Carta de Multa (p.18) | Envio por e-mail ao cliente | Depende de terceiro/dono | Aviso por WhatsApp e solicitação no portal (`src/frota/routes.js:167`). E-mail da carta: não há | Terceiro: SMTP (P-10) | Baixo |
| Relatórios (p.19) | Listagem de multas com filtros, PDF/Excel | Coberto | Relatório "Multas de trânsito (infração no período)" no hub, CSV/XLSX/PDF (`src/orcamento.js:729+`, :981) | Não | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: faturamento de multas/medição, contas a pagar automáticas, parâmetros e taxa administrativa, integração
Info Multas, dados do recurso. Dados a migrar: multas (já suportado — `fleet_fines`, duplicado por placa + AIT), situação de
repasse/pagamento, recursos em andamento e anexos (autos digitalizados não são importados).

---

### 09 — Cadastro de Pessoas (15 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Cliente — aba Principal e situação (p.4) | Tipo pessoa, nome, estrangeiro, CPF, RG/órgão, nascimento, sexo, estado civil, IE, telefone, e-mail, nacionalidade, grupo econômico, risco de inadimplência; situação Em curso/Aprovado/Em débito/Bloqueado (bloqueia contrato); "Em débito" automático por atraso; abas endereços, contatos, análise de crédito, configurações fiscais, fatura | Coberto | Cadastro completo PF/PJ (RG, IE, IM, estado civil, grupo econômico, endereços, contatos), situação com bloqueio efetivo, "em débito" automático e análise de crédito (`src/crm/pessoas-locavia.js:639-648`; `src/core/inadimplencia.js`); testes `test/frente169-locavia.test.js`, `test/171-amarracoes.test.js` | Terceiro só para consulta a birô (Serasa/SPC) | Alto — bloqueio de inadimplentes não trava contrato; campos sem destino viram observação |
| Motivo de bloqueio (p.5) | Cadastro de motivos | Coberto | Motivos de bloqueio cadastráveis (`AUX_KINDS.motivo_bloqueio`, `src/crm/pessoas-locavia.js:44,633-635`) | Não | Baixo |
| Categorias do cliente (p.6) | A, B, C, avalista, fiador, locatário… | Coberto | Categorias do cliente (`categoria_cliente`, `PUT /pessoas/clientes/:id/categorias`, `src/crm/pessoas-locavia.js:44,642`) | Não | Baixo |
| Tarifas Acordo (p.7) | Tarifa personalizada por cliente (RAC) | Coberto | Tarifas Acordo com prioridade sobre a de balcão (`rac_tariff_agreements`, `src/rent/rac-locavia.js:44,398-401`); testes `test/frente169-locavia.test.js`, `test/182-decisoes-delegadas.test.js` | Não | Alto — clientes corporativos com preço combinado |
| Gerar Fornecedor / Gerar Condutor a partir do cliente (p.8) | Cria fornecedor/condutor com os dados do cliente | Coberto | Gerar condutor e gerar fornecedor a partir do cliente (`src/crm/pessoas-locavia.js:643-644`) | Não | Baixo |
| Condutores — documentação/CNH (p.9) | Dados da CNH obrigatórios | Coberto | `customer_drivers` (nome, CPF, CNH, categoria, validade — `src/crm/customers.js:57-63`); alerta de CNH vencendo no contrato (`src/contracts/store.js:572`) | Não | Baixo |
| Condutor avulso, ações e Gerar Cliente (p.10) | Condutor sem ser cliente; editar, deletar, consultar, gerar cliente | Coberto | Condutor avulso com CNH completa e "gerar cliente" (`src/crm/pessoas-locavia.js:649-653`); anexos do condutor (`src/crm/carteira-174.js:267-272`) | Não | Baixo |
| Vendedores (p.11) | Canal de venda, clientes, carteira de contratos e de seminovos | Coberto | Canal de venda do vendedor, clientes da carteira, contratos e seminovos vendidos por ele (`src/locavia-187.js:217,242`; teste `test/187-a-registros.test.js`) | Sim | Baixo |
| Fornecedores (p.12) | PF/PJ, configurações fiscais, editar/deletar/consultar/gerar cliente | Coberto | Fornecedor novo pela equipe, PF ou PJ, com documento conferido, dados fiscais de registro e "gerar cliente" (`createSupplier`/`supplierToCustomer`, `src/locavia-186.js:297,331`); teste `test/186-locavia-complementos.test.js` | Contador: os dados fiscais são só registro | Médio |
| Tabelas auxiliares (p.13) | Cadastros auxiliares de pessoas | Coberto | Tabelas auxiliares de pessoas (`GET/POST/PUT /api/crm/pessoas/tabelas`, `src/crm/pessoas-locavia.js:633-635`) | Não | Baixo |
| Relatórios de pessoas (p.14) | Filtros; PDF ou Excel | Coberto | Relatório de pessoas (clientes, condutores, fornecedores) com filtros, CSV e PDF (`peopleReport`, `src/locavia-186.js:352`); teste `test/186-locavia-complementos.test.js` | Não | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: bloqueio efetivo por inadimplência/situação, tarifas por cliente, campos cadastrais (RG, IE, grupo
econômico, crédito), fornecedores cadastrados pela equipe com dados fiscais. Dados a migrar: clientes PF/PJ (já suportado,
duplicado por CPF/CNPJ), condutores com CNH (não há entidade "condutores" na migração — cabe na observação), fornecedores
(não há entidade "fornecedores" no importador genérico; existe importação própria do portal), situações de bloqueio/débito,
tarifas acordadas, documentos digitalizados.

---

## Totais (manuais 01 a 09) — levantamento original de 21/12/2026 (desatualizado; vale o quadro do topo)

| Manual | Telas | Coberto | Parcial | Falta | Não confirmado |
|---|---|---|---|---|---|
| 01 Encerramento Fleet | 5 | 0 | 4 | 1 | 0 |
| 02 Ordem de Compra | 9 | 1 | 8 | 0 | 0 |
| 03 Requisição de Compra | 9 | 4 | 4 | 0 | 1 |
| 04 Cadastro de Taxas | 8 | 1 | 5 | 1 | 1 |
| 05 Movimentação de Veículos | 6 | 3 | 3 | 0 | 0 |
| 06 Cadastro de Veículos | 14 | 2 | 10 | 2 | 0 |
| 07 Reservas de Veículo | 17 | 4 | 12 | 1 | 0 |
| 08 Multas e Infrações | 17 | 4 | 10 | 3 | 0 |
| 09 Cadastro de Pessoas | 11 | 1 | 8 | 1 | 1 |
| **Total** | **96** | **20** | **64** | **9** | **3** |

## As 5 lacunas mais graves — levantamento original de 21/12/2026 (desatualizado; vale o quadro do topo)

1. **Contrato master Fleet/CaaS com ciclos mensais** (manual 01): não existe na SAL (só RAC + renovação base/renovação). Contratos
   de terceirização/assinatura abertos não têm onde continuar; o encerramento com franquia mensal de km também não existe.
2. **Faturamento e repasse de multas** (manual 08): sem fatura/medição de multas, sem conta a pagar automática, sem parâmetros
   nem taxa administrativa; a integração Info Multas (terceiro) também não existe.
3. **Bloqueio de cliente inadimplente / situação do cliente** (manual 09): a restrição interna só avisa e não impede o contrato;
   não há "Em débito" automático por atraso nem análise de crédito.
4. **Tarifas acordadas por cliente** (manual 09): preço só por categoria/temporada/cupom; clientes corporativos com preço combinado
   no LOCAVIA ficam sem equivalente.
5. **Cadastro do veículo incompleto para o CRLV e a situação do proprietário** (manual 06): faltam tipo de combustível, CRV,
   município, empresa de posse e alienação/gravame — dados que, na importação, vão parar só na observação. Junto com isso, a
   movimentação de veículos não grava a **hora** (manuais 01 e 05).

## Detalhe, parte B


Critério: "Coberto" só quando há rota, tela ou tabela no código. "Falta" significa que procurei no código (grep em src/ e public/) e não achei nada equivalente. "Não confirmado" significa que há indício, mas não deu para comprovar. As rotas são relativas ao prefixo montado em src/server.js: /api/faturamento (l.1032), /api/rent (l.1041), /api/compras (l.1042), /api/precificacao (l.1070), /api/pagamentos (l.1077), /api/frota (l.1138), /api/sinistros (l.1037), /api/lion (l.940) e /api/contracts (l.952). Nenhum dado de cliente dos prints foi copiado.

### 10-Faturamento (38 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Documentos financeiros (p.3) | Tipos: medição, fatura, recibo, nota de débito, duplicatas, promissórias, recibo avulso | Parcial | Fatura, recibo, nota de débito e medição (`doc_type`, `src/faturamento-completo.js`; teste `test/168-faturamento-completo.test.js`); parcelas no lugar das duplicatas (`invoice_installments` `:94`). **Falta:** duplicata e nota promissória como documentos impressos | Contador/jurídico: modelo legal da duplicata e da promissória (P-186g) | Médio: documentos sem equivalente (ND, duplicata) precisam de um destino definido |
| Considerações / cadastro do cliente, aba Fatura (p.4-5, 15) | Tipo de fatura (diversos, combustível, multa), fatura de despesa, "Gerar Medição" sim/não, aprovação prévia de OS | Coberto | Aba Fatura do cliente: tipo de fatura (diversos, combustível, multa), fatura de despesa, gerar medição, aprovação prévia de OS (`billing_customer_params`, `src/faturamento-completo.js:66-79,1698-1700`) | Não | Médio: essa configuração por cliente se perde |
| Faturar Contrato RAC (p.6-7) | Filtrar contratos encerrados, faturar, status "Faturado" | Coberto | Fechamento da locação gera a conta a receber (src/rent/fechamento.js:253; POST /api/rent/reservas/:id/fechamento, src/rent/routes.js:82), e a fatura é emitida sobre essa cobrança (src/faturamento.js:513-516, 616-623) | Não | Baixo |
| Faturar Contrato Master: Calcular / Fechar / Faturar / Histórico Fleet (p.8-12) | Itens pendentes por período, fechar, faturar, renovar o contratinho | Coberto | Calcular → Fechar → Faturar → novo ciclo (`src/fleet-master/routes.js:83-86`); testes `test/frente167-*.test.js` | Não | Alto: é a receita recorrente de Fleet/terceirização |
| Confirmar Faturamento (modal, p.11) | Data de emissão, vencimento base, forma de pagamento, parcelas, intervalo, regra de fim de semana (antecipar/postergar/manter) | Coberto | Emissão, vencimento base, forma, parcelas, intervalo e regra de fim de semana/feriado (`installmentPlan`, `src/faturamento-completo.js`; `GET /dia-util` `:1708`); teste "parcelas" | Não | Alto: faturas parceladas não têm como ser representadas |
| Opções do faturamento (p.11) | Agrupar por cliente, gerar boleto, imprimir faturas/demonstrativo, empresa de faturamento, identificar NFS-e | Depende de terceiro/dono | Agrupar por cliente e lote (`POST /lote`, `src/faturamento-completo.js:1680`), empresa emissora, imprimir, campos fiscais (`PUT /faturas/:id/fiscal` `:1730`) | Terceiro: boleto/Pix (P-05) e NFS-e (P-11) | Alto: sem NFS-e e sem boleto em produção |
| Desconto antes e durante o faturamento (p.13-14) | Desconto por item (combustível, km excedente, proteção, serviços, taxas, período), reautenticação, "Origem do Desconto", utilizar crédito | Parcial | Desconto por categoria de item (`DISCOUNT_CATEGORIES`, `src/faturamento-completo.js:208`; `POST /rascunhos/:id/desconto` `:1686`), alçada acima do limite (`src/desconto-alcada.js`), marca "utilizar crédito" (`use_credit` `:130`). **Falta:** pedir a senha de novo (reautenticação) ao conceder o desconto | Dono: exigir ou não a senha de novo (P-186d) | Médio: a trilha de auditoria do desconto muda |
| Medição do contrato master: gerar, imprimir, exportar, aprovar/reprovar, e-mail (p.15-18) | Documento prévio para o cliente aprovar antes da fatura | Depende de terceiro/dono | Medição: gerar, imprimir, aprovar/reprovar, enviar (`src/fleet-master/routes.js:97-110`; `src/faturamento-completo.js:1690-1693`) | Terceiro: SMTP para o envio (P-10) | Alto: clientes que exigem medição ficam sem fluxo |
| Faturar Multas + medição de multas (p.19-23) | Filtrar multas a cobrar, faturar, histórico financeiro/recebimento | Coberto | Ver manual 08, "Faturar Multas / Medição" | Não | Médio: o histórico de multas faturadas precisa ser importado (o importador tem "multas", src/migracao.js:353) |
| Faturar Ordens de Serviço, itens reembolsáveis (p.24-28) | Item reembolsável da OS → "Liberar para Faturamento" → fatura, aba Faturas da OS | Coberto | Item reembolsável → liberar → faturar (`src/faturamento-completo.js:1709-1713`; `POST /os/:id/liberar-faturamento`, `src/frota/p170-routes.js:129`); testes `test/168-faturamento-completo.test.js`, `test/171-amarracoes.test.js` | Não | Médio: perde-se receita de reembolso |
| Faturar Sinistro + medição (p.29-33) | Faturar o sinistro para cliente ou terceiro | Coberto | Faturar sinistro para o cliente ou para terceiro (`POST /sinistros/:id/faturamento`, `src/frota/p170-routes.js:177`); um caminho só de cobrança (teste `test/181-patrimonio.test.js`) | Não | Médio |
| Gerenciador de Faturas (p.34-37) | PDF, Excel, e-mail, boleto, cancelar, consolidar/desconsolidar, filtros enviado/consolidado/usuário | Depende de terceiro/dono | Imprimir, cancelar, estornar, enviar, consolidar/desconsolidar (`src/faturamento-completo.js:1728-1729`), CSV da lista (`:1731`) | Terceiro: boleto (P-05) | Baixo |
| Listagem das Faturas: ações extras (p.4 do manual 11) | Integrar na API Vindi, alterar empresa, substituir, multa rescisória | Depende de terceiro/dono | Alterar empresa e substituir fatura (`src/faturamento-174.js:262-266`; teste `test/174-faturamento.test.js`); multa rescisória como item (`src/faturamento-completo.js:203`). Vindi: não há | Terceiro: Vindi (só se a SAL usar) | Médio: se houver cobranças recorrentes na Vindi, o vínculo se perde |
| Relatórios financeiros (p.37) | Faturas emitidas por período, comparativo por cliente, cancelamento de medição, relatório de medição | Coberto | Comparativo de faturamento por cliente em dois períodos e relatório de medições, com CSV e PDF (`src/locavia-187-docs.js:140,167`; teste `test/187-d-documentos.test.js`) | Sim | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Principais lacunas: falta o contrato master/Fleet com medição e ciclo de faturamento periódico. A fatura também não tem parcelas, regra de dia útil nem faturamento em lote. Boleto e NFS-e dependem de P-05 e P-11. Dados a migrar: faturas e recibos (o importador tem "faturas" e "recibos", src/migracao.js:288, 304), o último número por CNPJ (P-04), as faturas em aberto com vencimento e os históricos de multas e sinistros faturados.

### 11-Faturar_Contrato_Rac (13 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Faturamento antecipado: Faturas > Novo > vincular contrato RAC (p.4) | Fatura avulsa ou antecipada; abas Principal, Valores, Impostos, Formas de Pagamento, Corpo, Recebimentos, Contratos | Parcial | Fatura avulsa/antecipada ligada ao contrato, com valores, formas de pagamento e campos fiscais (`src/faturamento-completo.js:1682-1689`). Os impostos são só registro (`invoice_fiscal` `:106`) | Contador: regra dos impostos (P-11) | Médio |
| Formas de pagamento = valores (p.5) | Forma, administradora do cartão, nº, código de pré-autorização, parcelas, intervalo; só salva se a soma bater | Depende de terceiro/dono | Formas de pagamento com bandeira, 4 últimos dígitos, pré-autorização, parcelas e intervalo (`invoice_payment_forms`, `src/faturamento-completo.js:101-105`). A SAL não guarda o número inteiro do cartão (por segurança) | Terceiro: gateway (P-05) | Médio |
| Incluir desconto, "Tipo Valor Fatura" (p.6) | Linha de desconto que abate o total | Coberto | Campo de desconto validado contra o subtotal (src/faturamento.js:481-488) | Não | Baixo |
| Adiantamento deduzido automaticamente do contrato (p.7) | O resumo da locação mostra o adiantamento e o total líquido | Coberto | Adiantamento, caução e faturas anteriores abatidos no encerramento (`racComposition`, `src/faturamento-completo.js:830`); teste "RAC encerrado sem cobrança em dobro" em `test/168-faturamento-completo.test.js` | Não | Alto: há risco de cobrar duas vezes contratos com adiantamento em aberto no corte |
| Aba Faturas do contrato, meio "Antecipada" (p.8) | Lista as faturas do contrato | Coberto | **Frente 226:** quadro "🧾 Faturas deste contrato" no cartão do contrato do pedido, com o meio "Antecipada" quando é o caso (`faturasDoContrato`, `src/locavia-226.js:28`; `GET /api/locavia-226/contratos/:id/faturas` `:53`; tela `public/contratos-extra.js:336`; teste `test/226-b-relatorios-faturas.test.js`). Só leitura; precisa de "ver contratos" e "ver faturas" | Não | Baixo |
| Devolução do veículo: Entradas e Saídas (p.9) | Status anterior/novo, data e hora, hodômetro, combustível | Coberto | POST /api/frota/usos/:id/devolucao (src/frota/routes.js:100); status do carro em src/frota/store.js:57 | Não | Baixo |
| Encerrar contrato (p.10) | Encerramento com adicionais, descontos e pagamento | Coberto | Fechamento: diárias extras, km excedente, combustível, avarias, lavagem, taxa de entrega e crédito de devolução antecipada (src/rent/fechamento.js:108-185); simular e confirmar em src/rent/routes.js:81-82 | Não | Baixo |
| Faturar Contrato RAC e aba Faturas (p.11-12) | Gera a fatura do contrato encerrado | Coberto | A fatura liga-se à cobrança do fechamento sem duplicar (src/faturamento.js:513-516) | Não | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Principais lacunas: não está comprovado que o adiantamento já faturado é abatido no encerramento, e a fatura não tem parcelas. Dados a migrar: contratos RAC abertos (o importador tem "contratos", src/migracao.js:274), faturas antecipadas em aberto e saldos de caução.

### 12-Tarifas_Rac (10 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Tarifa, aba Principal (p.3) | Descrição, identificador, km livre, ativa (várias tarifas nomeadas) | Coberto | Várias tarifas de balcão nomeadas, por canal de venda, com km livre incluído, vigência e ativa/inativa; a tabela de preços segue como tarifa padrão e a Tarifa Acordo mantém a precedência (`src/locavia-187-tarifas.js:69,151`, `src/lion/catalog.js:180`; teste `test/187-e-tarifas-balcao.test.js`) | Sim | Médio: tarifas especiais por cliente não têm onde ficar |
| Grupos / Valores (p.4, 7) | Empresa, grupo, faixa de dias, tipo de cobrança (diária/período/extra), valor, hora extra, franquia km, valor do km rodado | Parcial | Diária, km excedente, pacotes de km, desconto progressivo, tarifa semanal/mensal (`src/lion/pricing.js`). **Falta:** faixa de dias com preço próprio e hora extra (na SAL o atraso vira diária extra). Reconferido na frente 226: continua assim | Dono: regra da hora extra e da faixa de dias (P-186c, P-207b) | Médio: a regra de hora extra muda o valor cobrado |
| Adicionais (p.5) | Serviço, quantidade, valor, percentual, ajustável | Parcial | Adicionais com valor fixo ou por dia (`fee_types`, `src/lion/catalog.js:67-72`; cálculo em `src/lion/pricing.js:121-126`). **Falta:** adicional em percentual e marcado como "ajustável". Reconferido na frente 226 e não construído: o percentual precisa de uma base definida (sobre as diárias? sobre o total?) e o "ajustável" deixaria o valor ser digitado na hora, fora da regra de que a cotação só usa valor cadastrado e fora da alçada de desconto (decisão D4) | Dono: base do percentual e limite do "ajustável" (P-186c) | Baixo |
| Períodos com condições especiais (p.6) | Datas, ocorrência, acréscimo/desconto em %, incidir na hora extra | Coberto | Temporadas/feriados com acréscimo ou desconto em % (`price_seasons`, `src/precificacao.js:62-73`), aplicadas na cotação (`seasonAdjustment`, `src/lion/pricing.js:161`), ligadas pelo dono em 22/12 | Não | Baixo |
| Ações e Gerenciador de Tarifas, "Alterar Tarifa Base" (p.8-9) | Reajuste em lote por % ou valor, desconto ou acréscimo | Coberto | **Frente 226:** "📦 Reajuste em lote" em Comercial › Precificação › Sugestões: acréscimo ou desconto, em % ou em R$, com arredondamento, prévia por categoria e motivo (`previaLote`, `proporLote`, `src/tarifa-lote-226.js:130,138`; tela `public/precificacao.js:234`; teste `test/226-a-tarifa-lote.test.js`). Na SAL o lote **só cria propostas**: cada categoria ganha uma sugestão pendente e a diária só muda com o aceite de quem tem "Aprova preços" (`acceptSuggestion`, `src/precificacao.js`), com alçada, histórico e auditoria | Não | Baixo: o lote mexe só na diária da categoria (veículo com diária própria e tarifa semanal/mensal ficam como estão) |

Levantamento original (21/12/2026), antes das frentes 167–186: Principais lacunas: falta tarifa nomeada por cliente/canal, hora extra e faixa de dias com preço próprio. O importador não tem entidade de tarifas (src/migracao.js:227-387). Dados a migrar: as tabelas de tarifa e os adicionais, cadastrados à mão e conferidos contra o LOCAVIA.

### 13-Faturar_Contrato_Master (14 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Ações do Faturar Contrato Master (p.3) | Faturar antecipado, calcular, fechar, reabrir, faturar, medição, exportar Excel, conceder desconto | Coberto | Faturar antecipado, calcular, fechar, reabrir, faturar, medição, CSV e desconto pela alçada (`src/fleet-master/routes.js:68,83-99`) | Não | Alto |
| Faturar antecipado sem renovar (p.4-6) | Fatura antecipada do contratinho; adiantamento no resumo | Coberto | `POST /api/fleet-master/faturar-antecipado` (`src/fleet-master/routes.js:87`) | Não | Alto |
| Renovação do período, contratinho (p.7-8) | Calcular → Fechar → Faturar; período faturado e novo período aberto | Coberto | Calcular → Fechar → Faturar e novo período (`src/fleet-master/routes.js:80,83-86`; `src/fleet-master/calc.js`); teste `test/frente167-calc.test.js` | Não | Alto: as mensalidades da frota terceirizada não seriam geradas |
| Devolução da placa: Movimentar → Encerrar → Faturar → Encerrado (p.9-12) | Devolução de uma placa do master, com adicionais/descontos, e encerramento | Coberto | Movimentar → Encerrar → Faturar a placa do master (`src/fleet-master/routes.js:73,77-78,86`) | Não | Alto |
| Configuração, aba Faturamento do master (p.13) | Parâmetros de faturamento do contrato | Depende de terceiro/dono | Parâmetros e dados de faturamento do master (`fm_masters`, `src/fleet-master/store.js:64-70`) | Contador: qual documento usar em cada caso (P-167d) | Médio |

Levantamento original (21/12/2026), antes das frentes 167–186: Principais lacunas: todo o modelo de Contrato Master com contratinhos por placa, faturamento periódico e medição. Dados a migrar: os contratos master ativos, as placas vinculadas, o período corrente de cada contratinho e os adiantamentos. O importador não tem essa entidade.

### 14-Nota_Fiscal_de_Entrada (16 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Cabeçalho da NF de entrada (p.6) | Empresa; datas de entrada, emissão, escrituração e vencimento; nº, série, fornecedor, modelo/espécie, chave de acesso, produto/serviço, frete CIF/FOB, cancelada | Depende de terceiro/dono | NF de entrada como documento próprio: empresa, datas de entrada/emissão/escrituração/vencimento, nº, série, chave com dígito conferido, tipo, frete, cancelada (`src/compras-170.js:56-64,322`; `src/frota/p170-routes.js:195-203`); teste `test/170-patrimonio.test.js` | Terceiro: consulta à SEFAZ (certificado, P-11) | Médio |
| Itens: avulso ou da Ordem de Compra, com quantidade; Registrar NF pelo Gerenciador (p.7-8, 14) | Importa os itens do pedido de compra | Coberto | Recebimento total/parcial do pedido: POST /api/compras/pedidos/:id/receber (src/compras.js:1538); dá entrada no estoque | Não | Baixo |
| Impostos da nota (p.9) | ICMS, PIS, IPI, CSLL, COFINS, IR, ISS: base, valor, retido | Depende de terceiro/dono | Impostos da nota e retenções como registro (`src/compras-170.js:60-73`) | Contador: regras e alíquotas (P-170-01/02) | Médio |
| Impostos por item, natureza da operação/CFOP (p.10) | Incidência/retenção, alíquota, base e CFOP por item | Depende de terceiro/dono | Impostos por item, natureza da operação e CFOP (formato conferido) (`src/compras-170.js:70-73`; `GET/POST /naturezas` `src/frota/p170-routes.js:192-194`) | Contador: CFOP × operação (P-170-07) | Médio: o dado fiscal histórico não teria onde ficar |
| Formas de pagamento / Gerar pagamento (p.11, 13) | Contas a pagar com parcelas, intervalo, fixar dia | Coberto | Parcelas em rascunho com aprovação de pessoa (`POST /nf-entrada/:id/gerar-pagamentos`, `src/frota/p170-routes.js:201`) | Não | Médio |
| Anexos (p.11) | Anexar a NF/XML | Coberto | POST /api/compras/pedidos/:id/anexos, tipos nota/xml (src/compras.js:134, 1546) | Não | Baixo |
| Relatório de NF de entrada: PDF, Excel, Excel Contábil (p.15) | Listagem das notas | Depende de terceiro/dono | Lista de NFs de entrada (`src/frota/p170-routes.js:195`) exportada em CSV e PDF (`nfFile`, `src/locavia-186.js:657`; teste `test/186-locavia-complementos.test.js`). O "Excel Contábil" não foi feito: o layout é do contador | Contador: layout do Excel Contábil | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Principais lacunas: falta uma NF de entrada como documento próprio, com impostos por item, CFOP/natureza e parcelas no contas a pagar, e não há integração com a SEFAZ (P-11). O importador tem "contas_pagar" (src/migracao.js:336), mas não tem NF de entrada. Dados a migrar: contas a pagar em aberto e, se o contador exigir, o histórico de NFs, como anexo ou planilha.

### 15-Desmobilizacao (20 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Configuração: "Tipo Documento Venda Veículo" (p.3) | Documento usado na venda | Depende de terceiro/dono | Tipos de venda e documento de venda (`GET/POST /tipos-venda`, `/vendas/:id/imprimir`, `src/frota/p170-routes.js:145-147,167`) | Contador: NF-e de venda do ativo (P-170-06) | Médio |
| Valor previsto de venda (p.4) | Valor previsto na aba Venda do veículo | Coberto | asking_cents (src/frota/desmobilizacao.js:44); valor de mercado com fonte: PUT /api/frota/veiculos/:id/valor-mercado (l.566) | Não | Baixo |
| Autorização de saída, motivo "Preparação Venda" / status (p.5, 14) | Muda o status do veículo para venda | Coberto | Status À venda automático pela desmobilização (`src/frota/situacao-patrimonial.js`; teste `test/171-amarracoes.test.js`) e restrição "Preparação para venda" (`src/frota/cadastro-locavia.js:136-137`) | Não | Baixo |
| Cadastro da desmobilização (p.6) | Nº, situação, tipo de venda, desconto técnico, loja destino, aprovação seminovos | Coberto | Desmobilização com tipo de venda, loja de destino e aprovação de seminovos (`src/frota/desmob-170.js:5,185`; `src/frota/p170-routes.js:152-156`) | Não | Médio |
| Desconto técnico (p.6) | Abatimento técnico no valor | Coberto | Descontos técnicos (`PUT /desmobilizacao/:id/descontos`, `src/frota/p170-routes.js:154`) | Não | Baixo |
| Equipamentos / itens de checagem (p.7) | Conferência de equipamentos, pendência de multas, remoção de equipamentos, restrição de vendas | Coberto | Checklist de pré-venda e equipamentos (`CHECKS`, `src/frota/desmob-170.js:36,59`; `PUT /desmobilizacao/:id/checklist` `src/frota/p170-routes.js:155`) | Não | Médio |
| Requisições/OS, sinistros, histórico de manutenções (p.8) | Custos de preparação vinculados | Coberto | OS ligadas à desmobilização (`POST /desmobilizacao/:id/ordens`, `src/frota/p170-routes.js:157`) e custo total do carro (`src/frota/desmobilizacao.js:561`) | Não | Baixo |
| Histórico / observações / anexos (p.8) | Registro e arquivos | Coberto | Histórico (`fleet_disposal_log`) e anexos (`POST /api/frota-patrimonio/anexos/:kind/:id`, `src/frota/p170-routes.js:206`) | Não | Baixo |
| Ações: concluir, deletar, consultar, reabrir (p.9) | Concluir passa o status a "Venda" | Coberto | Concluir, cancelar e reabrir (`POST /desmobilizacao/:id/reabrir`, `src/frota/p170-routes.js:159`). Não apaga | Não | Baixo |
| Ficha de venda (Seminovos) e Aprovar (p.10-11, 15-16) | Veículos, pessoas, formas de pagamento, natureza da receita, mídia; aprovar → "Vendido" | Coberto | Ficha de venda com pessoas, formas de pagamento, mídia e aprovação (`src/frota/desmob-170.js:38-39,79`; `src/frota/p170-routes.js:160-166`) | Não | Médio |
| Recebimento automático em Contas a Receber (p.12, 17) | Lança a venda no financeiro | Coberto | Venda aprovada gera conta a receber em rascunho, confirmada por pessoa (`src/frota/desmob-170.js`; teste `test/170-patrimonio.test.js`, `test/180-patrimonio.test.js`) | Não | Alto: vendas a prazo em aberto sem cobrança |
| Relatórios de seminovos e Posição da Frota (p.18-19) | Comissão de vendas, disponíveis para venda, vendidos, mídia; posição por status | Depende de terceiro/dono | **Frente 226:** cinco relatórios no hub do BI (tela, CSV, Excel e PDF): carros disponíveis para venda, vendas do período, vendas aprovadas por vendedor, por tipo de mídia e posição da frota por situação e unidade (`src/relatorios-226.js:49,66,74,82,90`; teste `test/226-b-relatorios-faturas.test.js`). O relatório por vendedor mostra o valor vendido (base da comissão); o **valor da comissão não é calculado** | Dono: regra de comissão de vendas (P-186e) | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Principais lacunas: a venda não gera conta a receber nem documento fiscal, e faltam checklist de pré-venda, desconto técnico e status "à venda". O importador não tem entidade de desmobilização/venda; tem "veiculos" (src/migracao.js:252). Dados a migrar: veículos em processo de venda, vendas a receber, data e valor de venda dos já vendidos (sale_date/sale_cents).

### 16-Sinistros (18 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Tipos de sinistro (p.3) | Cadastro com marcas Roubo / Sinistro / Perda Total, que movimentam o veículo | Coberto | Tipos de sinistro cadastráveis com marcas roubo/perda total (`src/frota/p170-routes.js:170-172`); carro vira Roubado/Perda total (`src/frota/situacao-patrimonial.js`) | Não | Baixo |
| Sinistro, aba Principal (p.4) | Empresa, usuário interno, cliente, data/hora, nº do BO, situação, seguradora, tipo, placa | Coberto | fleet_claims (src/frota/sinistros.js:69-97); POST/PUT /api/sinistros/sinistros (l.926-928) | Não | Baixo |
| Dados do sinistro (p.5) | Local estruturado, descrição, houve vítima, vítima fatal, declaração de culpa; condutor (CNH, órgão, validade, endereço) | Coberto | Local estruturado, vítima, vítima fatal, declaração de culpa e condutor (`src/frota/sinistros-170.js:6,32-34`) | Não | Médio: campos jurídicos relevantes se perdem |
| Terceiros (p.6) | Seguro e apólice do terceiro, placa, modelo, tipo de pessoa, documentos | Coberto | Terceiros com seguro, apólice e documentos (`PUT /sinistros/:id/terceiros`, `src/frota/p170-routes.js:175`) | Não | Baixo |
| Testemunhas (p.7) | Nome e contato das testemunhas | Coberto | Testemunhas (`PUT /sinistros/:id/testemunhas`, `src/frota/p170-routes.js:176`) | Não | Médio |
| Faturamento do sinistro (p.8, 13-15) | Faturar em nome do cliente ou de terceiro; valor; faturado | Coberto | Faturar para o cliente ou para terceiro (`src/frota/p170-routes.js:177-178`) | Não | Médio |
| Acompanhamento do processo / anexos (p.9) | Histórico de negociações e arquivos | Coberto | fleet_insurance_events (l.109); situação e decisão (l.929-930); anexos cifrados (l.936-937) | Não | Baixo |
| Movimentações do veículo / OS (p.10) | Status do carro e ordens de serviço ligadas | Coberto | Imobilizar/liberar carro (l.933-934); abrir OS de sinistro (l.935) | Não | Baixo |
| Ações: editar, deletar, consultar, fechar, reabrir, cancelar, gerar OS, imprimir (p.11) | Ciclo do sinistro | Coberto | Reabrir (`:179`) e imprimir (`:181`) em `src/frota/p170-routes.js`; teste `test/170-patrimonio.test.js` | Não | Baixo |
| Relatório "Listagem de Sinistros" PDF/Excel (p.12) | Exportação | Coberto | Relatório "Sinistros ocorridos no período", CSV/XLSX (src/orcamento.js:859; cabeçalho l.21) | Não | Baixo |
| Recuperar veículo roubado/sinistrado (p.16-17) | Pede fornecedor e muda o status para Manutenção | Coberto | Recuperar veículo (`POST /sinistros/:id/recuperar`, `src/frota/p170-routes.js:180`) | Não | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Principais lacunas: testemunhas, vítima/culpa, faturamento para terceiro, tipos configuráveis e reabertura. O importador não tem entidade de sinistros (src/migracao.js:227-387). Dados a migrar: sinistros abertos com BO, terceiros, valores, anexos e status do carro. Sem isso, os processos em andamento com a seguradora perdem o histórico.

---

## Totais (65 telas/etapas) — levantamento original de 21/12/2026 (desatualizado; vale o quadro do topo)

| Situação | Qtde |
|---|---|
| Coberto | 13 |
| Parcial | 36 |
| Falta | 14 |
| Não confirmado | 2 |

Por manual (C/P/F/NC): 10-Faturamento 1/10/4/0 · 11-RAC 4/2/0/2 · 12-Tarifas 0/5/0/0 · 13-Master 0/1/4/0 · 14-NF Entrada 2/4/1/0 · 15-Desmobilização 1/7/4/0 · 16-Sinistros 5/5/1/0.

## As 5 lacunas mais graves — levantamento original de 21/12/2026 (desatualizado; vale o quadro do topo)

1. **Não existe Contrato Master/Fleet** (manuais 10 e 13): falta o ciclo Calcular → Fechar → Faturar → renovar contratinho por placa e o faturamento antecipado do master. Risco alto, porque é a receita recorrente de terceirização/CaaS.
2. **Não existe medição para clientes privados** (gerar, imprimir, aprovar/reprovar, enviar), nem para contrato, multas, OS ou sinistros. Só há medição em contratos públicos (src/licitacoes/tender.js:542).
3. **A fatura é simples:** um vencimento só, sem parcelas/duplicatas, sem regra de dia útil, sem faturamento em lote/agrupado e sem faturar OS reembolsável. NFS-e (P-11) e boleto em produção (P-05) dependem do dono. Também não está confirmado que o adiantamento é abatido no encerramento RAC, o que traz risco de cobrança dupla.
4. **A venda do veículo não gera conta a receber nem documento** (src/frota/desmobilizacao.js:16). Faltam também checklist de pré-venda, desconto técnico e status "à venda".
5. **A NF de entrada não existe como documento fiscal:** sem impostos por item, CFOP/natureza, chave de acesso nem parcelas no contas a pagar. Depende do contador e do certificado (P-11). O importador também não cobre tarifas, sinistros, NF de entrada, desmobilizações e contratos master (src/migracao.js:227-387).

## Detalhe, parte C


Método: texto dos PDFs (`pdftotext -layout`) + leitura das páginas com prints; para cada tela, busca no repositório `/home/user/zapdesk` (rotas, tabelas de migração, telas). "Coberto" só com evidência no código. Sem dados de clientes (nomes, documentos, placas e valores dos prints foram omitidos).
Legenda de dependência: **Dono** = decisão/cadastro do dono; **Terceiro** = fornecedor/credencial externa (com nº da pendência em `sal/PENDENCIAS.md` quando existe).

Observação geral que vale para todos os módulos: o importador de migração (`src/migracao.js:226` em diante) traz **Clientes, Veículos, Contas a receber/pagar, Multas, Manutenções e Reservas futuras** como registros vivos, mas **Contratos, Faturas e Recibos só como histórico** (`migr_legacy_docs`). Contrato LOCAVIA aberto no dia do corte não vira contrato SAL ativo.

---

### 17 — Locação Aluguel Diário (RAC) (16 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Pré-requisitos (p.3) | Cliente, veículo disponível, itens adicionais e tarifas cadastrados | Coberto | CRM `src/crm/customers.js`; frota `src/frota/store.js:15`; catálogo/taxas `src/lion/catalog.js:25-75` | Dono (preços) | Médio — cadastros precisam ser importados/conferidos |
| Listagem dos contratos / Novo / "Com reserva" (p.4) | Contrato de balcão com ou sem reserva; empresa, situação, categoria, "RAC renovação", cliente | Coberto | Contrato de balcão sem reserva prévia (`POST /api/rent/rac/balcao`, `src/rent/rac-locavia.js:405`); teste de rollback em `test/frente169-locavia.test.js` | Não | Alto — fluxo de balcão muda (exige pedido + aprovação humana); contratos abertos migram só como histórico |
| Retirada / Devolução (p.5) | Data/hora início e fim, local e complemento de retirada/devolução, previsão de diárias | Coberto | `reservation_requests.start_at/end_at` (`src/lion/reservations.js:110-113`); local/endereço/horário (`:118-125`, migração 074) | — | Baixo |
| Selecionar veículo por grupo/modelo/placa (p.5) | Busca do carro; mostra hodômetro e nível de combustível | Coberto | Escolha por grupo, modelo ou placa com conflitos (`src/reservas-174.js:420-422`) | Não | Médio — equipe precisa aprender a ligar a placa na saída |
| "Criar saída do veículo automaticamente ao gravar" (p.6) | Movimentação automática com data/hora do contrato | Parcial | Saída é ato separado, ligada ao contrato (`src/frota/checkout.js`). **Falta:** criar a saída sozinha ao gravar | Dono: manter separado (desenho atual) ou automatizar (P-186b) | Baixo |
| Tarifa (p.6) | Identificador, descrição, tipo de cobrança, valor, desconto R$/%, km rodado, franquia, origem do desconto | Coberto | Diária por grupo/modelo, pacotes de km, Tarifa Acordo e desconto dentro do limite do perfil (`rac_discount_limits`, `src/rent/rac-locavia.js:70,394,397`; `src/desconto-alcada.js`). Origem do desconto (reconferido na frente 226): todo desconto da fatura da locação guarda a origem — a informada pela pessoa no desconto concedido (`discount_origin`, `src/faturamento-completo.js:1499`; campo "Origem do desconto", `public/faturamento-completo.js:304`), "fechamento" (`:880`) ou "troca de categoria" (`:873`); teste `test/226-b-relatorios-faturas.test.js` | Dono (tabela de preços, P-31) | Médio — tarifas nomeadas por faixa de dias não têm par direto (ver manual 12, Grupos / Valores) |
| Resumo da locação (p.7) | Cálculo de diárias, média, total | Coberto | Cotação no servidor `POST /api/lion/quote` (`src/lion/routes.js:96`); `quote_json` (`src/lion/reservations.js:62`) | — | Baixo |
| Pessoas e Papéis (p.8) | 1º/2º condutor, avalista, fiador, assegurado | Coberto | Avalista, fiador, responsável financeiro, assegurado e condutores (`rac_parties`, `src/rent/rac-locavia.js:39,58,402-404`); aparecem no contrato antes do hash (teste `test/frente169-locavia.test.js`) | Não | Alto — garantias pessoais dos contratos não têm onde ficar |
| Condutores (p.8) | Vários condutores, marcar o principal | Coberto | 1º e 2º condutor por contrato (`src/rent/rac-locavia.js:39`) e condutor principal entre os condutores do cliente (`setMainDriver`, `src/locavia-186.js:255`); teste `test/186-locavia-complementos.test.js` | Não | Médio — condutores ficam no cliente, não no contrato |
| Serviços adicionais (p.9) | Serviço, quantidade, valor unitário, cálculo por diária, incluído na tarifa, flexível | Parcial | Adicionais com valor e "por dia" (`src/lion/catalog.js:67-72`). **Falta:** "incluído na tarifa" e "flexível/ajustável". Reconferido na frente 226 e não construído: "flexível" deixaria o valor ser digitado na hora (hoje a cotação só usa valor cadastrado) e precisa de limite ligado à alçada de desconto; "incluído na tarifa" hoje se faz com adicional de valor zero, sem a marca | Dono: limite do "flexível" e se quer a marca "incluído" (P-186c) | Baixo |
| Formas de pagamento (p.10) | Cartão (administradora, nº, validade, parcelas, pré-autorização), Pix; tipo Pagamento/Adiantamento/Garantia; várias formas | Depende de terceiro/dono | Link de pagamento e caução; a SAL não guarda dados de cartão | Terceiro: gateway (P-05) | Médio — dados de cartão do LOCAVIA não devem/podem ser migrados |
| Faturas do contrato (p.11) | Lista faturas ligadas ao contrato | Coberto | **Frente 226:** quadro "🧾 Faturas deste contrato" no cartão do contrato do pedido: número, documento, emissão, vencimento, situação e total; acha a fatura pelo contrato, pelo número do contrato ou pelo pedido de reserva (`src/locavia-226.js:28,53`; `public/contratos-extra.js:336`; teste `test/226-b-relatorios-faturas.test.js`) | — | Médio — faturas antigas só como histórico |
| Observações / Cancelamento (p.11) | Texto livre e motivo de cancelamento | Coberto | Observação livre no contrato já emitido, com autor e data, sem mexer em cláusulas nem valores (`src/locavia-187.js:274`; teste `test/187-a-registros.test.js`) | Sim | Baixo |
| Anexos (p.11) | Documentos do contrato | Coberto | Contrato assinado (`src/contracts/routes.js:129`) e anexos da reserva (`src/reservas-175.js:343-348`) | Não | Médio — anexos dependem de exportação em lote do LOCAVIA |
| Ações Editar / Deletar / Consultar (p.12) | Alterar ou excluir contrato aberto | Coberto | Por desenho o contrato emitido não se edita nem apaga: altera-se por aditivo (`src/contracts/aditivos.js`) ou cancela e emite outro | Não | Baixo (mudança de hábito) |
| Movimentar veículo (p.12) | Registrar saída/entrada | Coberto | `POST /api/frota/veiculos/:id/saida` e `POST /api/frota/usos/:id/devolucao` (`src/frota/routes.js:87,100`) | — | Baixo |
| Substituir placa (p.12) | Trocar o carro do contrato | Coberto | Aditivo "Troca de veículo" (`src/contracts/aditivos.js:31`); uso "substituto" (`src/frota/store.js`, `USE_KINDS`); troca de categoria `/api/rent/reservas/:id/trocas` (`src/rent/routes.js:55-58`) | — | Baixo |
| Imprimir contrato (p.13) | Visualizar/baixar/imprimir | Coberto | `GET /api/contracts/:id/print` (`src/contracts/routes.js:103`) | — | Baixo |
| Enviar e-mail (p.12) | Contrato por e-mail ao cliente | Depende de terceiro/dono | Envio por WhatsApp e link de aceite (`src/contracts/routes.js:115-127`). Reconferido na frente 226: o envio do contrato por e-mail, com o PDF anexado, foi construído na frente 203 (`src/docs-email-203.js:77,108`; teste `test/203-a-docs-email.test.js`). Sem o e-mail de envio configurado nada sai e a tela explica o que falta | Dono/operação: e-mail de envio configurado em produção e um envio real de conferência (P-203e) | Baixo |
| Atualizar preço do combustível (p.12) | Preço usado no km/combustível | Depende de terceiro/dono | Valor do combustível nas Regras de devolução (`src/rent/routes.js:64-65`) | Dono: cadastrar o valor (P-24) | Baixo |
| Inspeção (checklist) (p.12) | Checklist completo do veículo | Coberto | Vistorias com fotos `POST /api/frota/veiculos/:id/vistorias`, checklist (`src/frota/routes.js:128-138`) | — | Médio — fotos antigas só com exportação em lote |
| Integrações (assinatura digital, rastreador, links de parcelamento e de pagamento) (p.4/12) | Ações extras da listagem | Depende de terceiro/dono | Aceite eletrônico próprio e gateway Asaas | Terceiros: Clicksign (P-07), rastreador (P-06), gateway (P-05) | Médio — integrações atuais do LOCAVIA não migram |
| Renovar / "RAC renovação" (p.4) | Novo período do mesmo contrato | Coberto | `POST /api/contracts/:id/renovar` (`src/contracts/routes.js:138`; `src/contracts/renovacao.js:1-12`), numeração 3218/1 → /2 | Dono (último nº por CNPJ, P-04) | Médio — continuidade da numeração depende do inventário |
| Gerenciador de Tarifas RAC (p.14) | Filtros (empresa, grupo, intervalo, tipo cobrança, condição especial) e "Alterar tarifa base" em lote (desconto/acréscimo, % ou valor) | Coberto | Edição por grupo/modelo e sugestões aprovadas por pessoa. **Frente 226:** reajuste em lote por % ou valor, desconto ou acréscimo, escolhendo as categorias, com prévia; cria propostas que uma pessoa com "Aprova preços" aceita (`src/tarifa-lote-226.js:130,138`; `public/precificacao.js:234`; teste `test/226-a-tarifa-lote.test.js`) | Dono | Médio — faixas de dias/condições especiais não têm par (ver manual 12, Grupos / Valores) |
| Painel de Contratos RAC (p.15) | Entregas e devoluções de hoje e dos próximos 7 dias, status realizado/pendente/atrasado | Coberto | Kanban de entregas e devoluções (`src/reservas-174.js:416`) e KPIs do painel (`src/painel-exec.js:83`) | Não | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: contrato de balcão sem reserva, Pessoas e Papéis (avalista/fiador), desconto manual com origem, gerenciador de tarifas em lote e integrações (assinatura/links). Dados a migrar: clientes e condutores, frota com hodômetro/combustível atual, tabela de tarifas e serviços adicionais, contratos abertos (hoje só entram como histórico), último número de contrato por CNPJ, anexos e vistorias.

---

### 18 — Ordem de Serviço (25 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Parametrização em Empresas (p.3) | Natureza de receita da OS, tipo de documento OS e OC | Coberto | Natureza de receita e tipos de documento da OS e da OC (`billing_company_params.os_*`, `src/faturamento-completo.js:53`; tipos de documento `src/frota/p170-base.js:248`) | Contador: quais naturezas usar (P-18) | Baixo |
| Cadastro de Serviços (p.4-5) | Descrição, grupo de despesas, classificação (consumo, manutenção, imobilizado) | Coberto | Catálogo de serviços com grupo de despesa e classificação (`GET/POST/PUT /servicos`, `src/frota/p170-routes.js:110-112`) | Não | Médio — catálogo de serviços do LOCAVIA não tem destino |
| Cadastro de Materiais (p.6) | Descrição, unidade de medida (fracionável), grupo de despesas, estoque mín./máx., vida útil | Coberto | Materiais com unidade, grupo, mínimo, máximo e vida útil (`src/frota/os-170.js:44,155`; `src/frota/p170-routes.js:113-117`) | Não | Médio |
| OS — Principal (p.7) | Nº, data, placa, km abertura/atual, empresa, nº sinistro, tipo Interna/Externa, fornecedor, nº documento, situação, aprovação do cliente, responsável | Coberto | OS interna/externa, empresa, contrato ligado, km, nº do documento (`src/frota/os-170.js:39-40`; `PUT /os/:id` `src/frota/p170-routes.js:123`); teste `test/170-patrimonio.test.js` | Não | Médio |
| Itens da OS (p.8) | Corretiva/preventiva, material/serviço, grupo de despesa, qtde, valor unitário, desconto, **reembolsável** e valor do reembolso | Coberto | Itens com grupo de despesa, desconto, reembolsável e valor do reembolso (`PUT /os/:id/itens`, `src/frota/p170-routes.js:124`) | Não | Alto — cobrança de avaria ao cliente pela OS some |
| Adicionar item de manutenção preventiva (p.8) | Puxa preventivas do veículo para a OS | Coberto | Puxar preventivas para a OS (`POST /os/:id/itens-preventiva`, `src/frota/p170-routes.js:125`) | Não | Baixo |
| Financeiro da OS (p.9) | Data de referência/vencimento, forma de pagamento, valor, parcelas, intervalo | Coberto | Data de referência, 1º vencimento, forma e parcelas, em rascunho (`PUT /os/:id/pagamentos`, `POST /os/:id/gerar-pagamentos`, `src/frota/p170-routes.js:126-127`) | Não | Baixo |
| Observações / Anexos / Histórico de contratos / Integrações (p.10) | Notas, fotos/orçamento, vínculo com contrato | Coberto | Anexos, histórico e vínculo com contrato (`contract_ref`/`contract_id`, `src/frota/os-170.js:39`) | Não | Médio — anexos dependem de exportação |
| Ações da listagem (p.11) | Editar, excluir, consultar, cancelar, fechar, replicar, imprimir, e-mail | Depende de terceiro/dono | Cancelar, concluir, replicar (`src/frota/p170-routes.js:130`) e imprimir a OS em PDF (`orderPdf`, `src/locavia-186.js:629`; teste `test/186-locavia-complementos.test.js`). Envio da OS por e-mail: não há | Terceiro: SMTP (P-10) | Baixo |
| Imprimir OS e OC gerada automaticamente (p.12) | Toda OS cria uma Ordem de Compra | Parcial | Impressão da OS em PDF (`orderPdf`, `src/locavia-186.js:629`; teste `test/186-locavia-complementos.test.js`); a OS gera a compra por ação de pessoa (`POST /os/:id/gerar-compra`, `src/frota/p170-routes.js:128`). **Falta:** a OC nascer sozinha (na SAL é um ato de pessoa) | Dono: manter a compra como ato de pessoa ou automatizar (P-186a) | Médio |
| Fechar OS (p.13) | Situação "Fechada", nº do documento fiscal, data de referência | Coberto | Fechar com nº do documento fiscal e data de referência (`fiscal_doc_number`, `reference_date`, `src/frota/os-170.js:40`) | Não | Baixo |
| Liberar para faturamento (p.14) | Libera OS com itens reembolsáveis | Coberto | `POST /os/:id/liberar-faturamento` (`src/frota/p170-routes.js:129`); `POST /api/faturamento/os/:id/liberar` (`src/faturamento-completo.js:1712`) | Não | Alto — reembolsos de clientes passam a ser manuais |
| Faturar ordens de serviço (p.15) | Gera contas a receber da OS | Coberto | OS reembolsável no "a faturar" (`src/faturamento-completo.js:1673`; teste `test/171-amarracoes.test.js`) | Não | Alto |
| Gerenciador de OS (p.16-17) | Cancelar, desfazer cancelamento, fechar, reabrir, liberar, PDF, Excel, dashboard | Coberto | Reabrir OS concluída (bloqueado com conta paga ou em aberto) e desfazer cancelamento (`src/locavia-187-frota.js:132,167`; teste `test/187-b-frota-manutencao.test.js`) | Sim | Baixo |
| Gerar pagamento da OC (p.18) | Contas a pagar com intervalo entre parcelas | Coberto | Ver manual 02, "Gerar Pagamento" | Não | Baixo |
| Gerenciador de Ordem de Compra (p.19) | PDF, Excel, gerar pagamento, estorno, registrar NF de entrada | Depende de terceiro/dono | PDF/CSV, gerar pagamento, estorno e registrar NF de entrada (`src/frota/p170-routes.js:188-200`) | Terceiro: NF eletrônica pela SEFAZ (P-11) | Médio |
| Veículo › aba Manutenções (p.20) | Histórico de manutenções da placa | Coberto | `GET /api/frota/veiculos/:id/linha-do-tempo` (`src/frota/gestao.js:4,799`); `fleet_services` (`src/frota/store.js:30`) | — | Médio — histórico migra pela entidade "Manutenções" |
| Posição Geral (p.21) | OS abertas e disponíveis para faturar | Coberto | Resumo de OS (`src/frota/ordens.js:587`) e OS disponíveis para faturar (`GET /os-reembolsaveis`, `src/frota/p170-routes.js:118`) | Não | Baixo |
| Autorização de saída do veículo (p.22) | Veículo, autorizado por, motivo, fornecedor | Coberto | Autorização de saída para a oficina (`GET/POST /autorizacoes-saida`, `src/frota/p170-routes.js:120-121`) | Não | Baixo |
| Movimentação de saída para manutenção (p.23) | Data/hora, hodômetro, combustível; status "Manutenção" | Coberto | Saída para manutenção com data, hora, km e combustível (`src/frota/os-170.js:77`) | Não | Baixo |
| Relatórios (p.24) | Relatórios com filtros, PDF e Excel | Coberto | CSV das OS (`src/frota/p170-routes.js:119`), relatório do hub (`src/orcamento.js:848`) e listagem de OS em PDF/CSV com os filtros (`ordersFile`, `src/locavia-186.js:649`); teste `test/186-locavia-complementos.test.js` | Não | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: item reembolsável → liberar/faturar OS para o cliente, OS interna × externa, catálogo de serviços, OS gerando OC, autorização de saída. Dados a migrar: OS abertas (o importador só traz "Manutenções" feitas, `src/migracao.js`), cadastro de materiais/estoque e saldos, fornecedores/oficinas, anexos (orçamentos, fotos).

---

### 19 — Locação Terceirização de Frota (Fleet) (23 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Cadastros iniciais (p.3) | Cliente, veículo, adicionais | Coberto | Mesmas evidências do manual 17 | — | Médio |
| Contrato Master — Principal (p.4) | Nº master, empresa, situação, descrição, categoria, proposta, datas, período atual, tipo de vigência (entrega ou assinatura), segmentação | Coberto | Contrato master completo (`fm_masters`, `src/fleet-master/store.js:52-75`; `src/fleet-master/routes.js:41-46`); teste `test/frente167-fleet-master.test.js` | Não | Alto — contratos de frota corporativa não têm onde rodar |
| Rescisão / Reajuste / Dados de renovação / Vendedor (p.5) | Multa rescisória, índice e período de reajuste, renovação Mês cheio / Mensal (pró-rata) / Específico | Depende de terceiro/dono | Renovação mês cheio/mensal pró-rata/específico (`src/fleet-master/calc.js`); rescisão e reajuste como registro (`src/fleet-master/store.js:63`); vendedor (`:62`) | Dono/jurídico: regra da multa rescisória e do reajuste | Alto — cálculo de ciclos muda |
| Pessoas e Papéis (p.6) | Avalista, fiador, responsável financeiro, 1º condutor | Coberto | Pessoas e papéis do master (`fm_people`, `src/fleet-master/store.js:82`) | Não | Alto |
| Faturamento — Parâmetros (p.7) | Gerar medição, cobrar combustível, km excedente, acumular franquia, km no encerramento, diferença de diária, faturamento antecipado, diária na retirada, faturamento automático | Coberto | Parâmetros: medição, combustível, km excedente, acumular franquia, antecipado (`src/fleet-master/store.js:64-70`) | Dono: P-167a/b/c | Alto |
| Dados do faturamento (p.8) | Tipo pró-rata, tipo de fatura (fatura/recibo/nota de débito), fatura de despesa separada, fatura por veículo, discriminar períodos, dia fixo, nº de dias, 1º vencimento | Depende de terceiro/dono | Tipo pró-rata, tipo de documento, fatura de despesa separada, por veículo, dia fixo, 1º vencimento (`src/fleet-master/store.js:66-70`; teste `test/180-fleet-master.test.js`); nota de débito (`test/168-*`) | Contador: P-167d | Alto |
| Grupo de faturamento (p.9) | Faturar em nome de outro cliente/CNPJ | Coberto | Grupo de faturamento: faturar em nome de outro CNPJ (`fm_billing_group`, `src/fleet-master/store.js:87,301,1382`) | Não | Médio |
| Itens (p.10-11) | Vários modelos, quantidade, valor período, km, franquia, hora extra, local de retirada, equipamentos; aba Veículos com placas e condutor | Coberto | Itens por modelo com quantidade, valores, franquia, hora extra, local, equipamentos e placas (`src/fleet-master/store.js:104-108`) | Não | Alto |
| Serviço adicional "flexível" por ciclo (p.12) | Cobrar N vezes ao longo das renovações | Coberto | Serviço flexível cobrado N vezes (`flexible`, `times_total`, `src/fleet-master/store.js:114`; `serviceCharge` em `calc.js`) | Não | Médio |
| Operações (p.13) | Regras de lavagem, prazo e taxa de reembolso de avarias/indenizações | Depende de terceiro/dono | Operações: utilização, lavagem, avarias (`src/fleet-master/store.js:73,284-285`) | Dono/jurídico: prazo e taxa de reembolso | Médio |
| Impostos (p.13) | Imposto do contrato, reter imposto | Depende de terceiro/dono | Impostos do contrato como registro (`fm_taxes`, `src/fleet-master/store.js:304-306`) | Contador: retenção (P-40) | Médio |
| Formas de pagamento (p.14) | Pagamento ou garantia (caução) | Depende de terceiro/dono | Formas de pagamento/garantia do master (`fm_payments`, `src/fleet-master/store.js:95,308`) | Terceiro: gateway (P-05) | Médio |
| Contratos por placas / ativos / observações / histórico / anexos (p.14-15) | Histórico por placa e por contrato | Coberto | Contratos por placa, histórico e anexos (`src/fleet-master/routes.js:49,67`) | Não | Médio |
| Ações do master (p.17) | Alterar situação, gerar contratos, imprimir master, e-mail, assinatura digital, 1ª cobrança antecipada | Depende de terceiro/dono | Alterar situação, gerar contratos, imprimir, e-mail, primeira cobrança (`src/fleet-master/routes.js:46-51`) | Terceiros: assinatura digital (P-07), SMTP (P-10) | Alto |
| Gerar contratos (p.18-20) | Datas do 1º contrato, alongar 1º período, vigência, gerar movimentação, disponibilização/entrega, escolha das placas | Coberto | Gerar contratos com alongar 1º período e escolha de placas (`POST /masters/:id/gerar-contratos`, `src/fleet-master/routes.js:47`); teste `test/frente167-calc.test.js` | Não | Alto |
| Histórico de contratos Fleet e ações (p.21-22) | Contratinhos ligados ao master; cancelar, movimentar, substituir, encerrar, imprimir, e-mail, combustível, checklist | Coberto | Ver manual 01, "Listagem do Histórico de Contratos Fleet" | Não | Alto |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: todo o modelo Contrato Master → contratinhos por placa/ciclo, parâmetros de faturamento (medição, pró-rata, antecipado, automático), multi-veículo por contrato, nota de débito, pessoas e papéis. Dados a migrar: contratos master ativos com itens/placas/condutores, ciclos vigentes e próximas datas de faturamento, regras de reajuste e índices, garantias/cauções.

---

### 20 — Sistema e Cadastros (15 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Login (p.3) | ID da organização (CNPJ), login, senha, "lembre-se de mim", "esqueci minha senha" | Parcial | Login com verificação em duas etapas (`src/core/twofa.js`). **Falta:** "esqueci minha senha" pelo próprio usuário (hoje o administrador troca) | Dono: decidir se a equipe recupera a senha sozinha e por qual canal, WhatsApp ou e-mail (P-203a). Não construído na frente 226 por ser decisão de segurança em aberto | Baixo |
| Posição Geral configurável por grupo (p.4) | Visão inicial por grupo de usuário | Coberto | Painel principal por permissão `/api/painel` (`src/server.js:1093`; `src/painel-exec.js:28,83`) | — | Baixo |
| Menu e barra de pesquisa inteligente (p.5) | Navegar por palavra-chave | Coberto | Busca global `/api/busca` (`src/server.js:1094`; `src/busca-global.js`); `public/menu-modulos.js` | — | Baixo |
| Atalho de suporte via WhatsApp (p.5) | Suporte do fornecedor LOCAVIA | Não confirmado | Atalho do suporte do fabricante do LOCAVIA: não se aplica à SAL (há Ajuda e Manual internos). Reconferido na frente 226: sem mudança | — | Baixo |
| Alterar senha / Editar perfil / Sair (p.6) | Ações do usuário logado | Coberto | Troca da própria senha com senha atual, encerra outras sessões (docs/SEGURANCA.md:17-22; `PATCH /api/users/:id`); "minhas sessões" (`src/seguranca.js:873-874`) | — | Baixo |
| Organizações (p.7) | Empresa titular do sistema | Coberto | Separação por `companies` (`src/core/tenancy.js`) | — | Baixo |
| Empresas multi-CNPJ (p.8) | Razão, fantasia, CNPJ, IE, IM, logo, endereços, contatos, configurações (e-mail SMTP, horários), integrações, parâmetros | Parcial | Empresas, unidades, horários, logo por CNPJ (`src/sistema-176.js:616-619`; teste `test/179-logo-proprio.test.js`). **Falta:** SMTP por CNPJ (hoje um envio para o sistema todo) | Dono: decidir se cada CNPJ precisa de e-mail de envio próprio (P-196d) | Médio — dados de cada CNPJ precisam ser recadastrados |
| Grupos de usuários (p.9-10) | Permissões por módulo (consultar/básico/completo), % máximo de desconto, usuários do grupo, copiar grupo | Coberto | Perfis e matriz de acesso (`src/seguranca.js:893-899`); desconto máximo por perfil (`rac_discount_limits`, `src/rent/rac-locavia.js:70`; `src/decisoes-178.js`) | Não | Médio — permissões precisam ser remapeadas |
| Regionais (p.11) | Áreas de atendimento agrupando cidades | Coberto | Regionais com cidades e unidades (`src/sistema-176.js:609-611`; teste `test/176-sistema.test.js`) | Dono: onde filtrar por regional (P-176b) | Baixo |
| Usuários (p.12-13) | Dados, login, ativo, acesso simultâneo a empresas, e-mail próprio para envio | Coberto | Empresa ativa (`/api/empresa-ativa`, `src/server.js:1106`); e-mail de cada pessoa (`src/email.js:1-12`) | — | Baixo — usuários são recriados (senhas não migram) |
| Parâmetros de configuração de senhas (p.14) | Mín./máx. caracteres, especiais, números, maiúsculas/minúsculas, expiração, alerta, não repetir anteriores | Coberto | Regras de senha configuráveis (`GET/PUT /api/sistema-176/senha`, `src/sistema-176.js:606-607`; testes `test/176-sistema.test.js`, `test/176-e2e-senha.test.js`) | Não | Baixo |
| Relatórios do sistema (p.7) | Relatórios de segurança/acesso | Não confirmado | O manual só cita "relatórios do sistema" sem dizer quais. A SAL exporta auditoria e matriz de acesso (`src/seguranca.js:899-908`). Reconferido na frente 226: sem mudança (P-186j) | — | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: logo e SMTP por CNPJ, % de desconto por grupo, regras de senha mais detalhadas, recuperação de senha pelo próprio usuário. Dados a migrar: CNPJs com IE/IM/endereços, usuários e seus grupos (senhas não migram), unidades/regionais.

---

### 21 — Plano de Manutenção (13 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Cadastro do plano (p.4) | Descrição, ativo, km previsto, periodicidade, tolerâncias km/período, itens (produto/serviço, qtde, grupo de despesa, tipo Troca/Inspeção, valor médio) | Coberto | Plano com km/meses, tolerâncias e itens com grupo de despesa, tipo Troca/Inspeção e valor médio (`src/frota/plano-170.js:29,46,77`; `src/frota/p170-routes.js:133-136`) | Não | Médio |
| Vincular plano a modelos (p.5) | Aba Modelos de Veículos | Coberto | Plano por marca/modelo/categoria (`src/frota/gestao.js:40`) ou escolhido no carro (`:94`, `PUT /veiculos/:id/preventiva/plano` `:779`) | — | Baixo |
| Vínculo pela tela Modelos de Veículo (p.6) | Adicionar plano dentro do modelo | Coberto | Vínculo plano × modelos (`PUT /planos/:id/modelos`, `src/frota/p170-routes.js:137`). É feito na tela do plano, não na do modelo | Não | Baixo |
| Veículo › aba Plano (p.7) | Base = data da compra; km previsto, data prevista, situação por item; vários planos somados | Parcial | Plano por carro com previsão por item (`src/frota/gestao.js:778`; `POST /planos/:id/aplicar` `src/frota/p170-routes.js:138`). Reconferido na frente 226: a base de cada item é a última execução dele ou, na revisão, a última revisão do cadastro do carro (`pmItemsOf`, `src/frota/gestao.js:294-295`); sem isso o item fica "Sem registro anterior" (`:299`; teste `test/frota-gestao.test.js`, "sem base até registrar"). **Falta:** usar a data da compra como base quando não há histórico | Dono: confirmar a regra (P-186j) — carro comprado usado não tem o km da compra no cadastro | Médio — sem histórico importado a agenda começa "sem base" |
| Situações (p.7) | Realizado, Desprezado, Pendente, Atrasado | Coberto | Em dia / Chegando / Vencido / Sem registro e "Desprezado" (`POST /veiculos/:id/preventiva/desprezar`, `src/frota/p170-routes.js:140-141`) | Não | Baixo |
| Posição Geral — vencendo em 7 dias (p.8) | Placa, situação, hodômetro atual/previsto, data prevista | Coberto | `GET /api/frota/preventiva/agenda?days=` (`src/frota/gestao.js:777`) | — | Baixo |
| Gerenciador de planos (p.9) | Gerar OS, desprezar, exportar PDF/Excel | Coberto | Gerar OS, desprezar e CSV da agenda (`src/frota/p170-routes.js:139-142`); planos de manutenção em PDF (`pmPlansPdf`, `src/locavia-186.js:674`); teste `test/186-locavia-complementos.test.js` | Não | Baixo |
| OS vinculada à preventiva (p.10) | Abrir OS com a preventiva | Coberto | OS gerada da preventiva (`POST /veiculos/:id/preventiva/gerar-os`, `src/frota/p170-routes.js:142`) | Não | Baixo |
| Atualização automática após a OS (p.11) | Marca realizado e gera nova previsão | Coberto | Próximo vencimento recalculado a partir do último feito (`src/frota/gestao.js:291-300`) | — | Baixo |
| Relatório de manutenção preventiva (p.12) | Listagem com filtros, PDF/Excel | Coberto | Agenda preventiva em CSV (`src/frota/plano-170.js:158`) e em PDF (`pmAgendaPdf`, `src/locavia-186.js:666`); teste `test/186-locavia-complementos.test.js` | Não | Baixo |
| Notificações (p.13) | Ir para o registro, confirmar leitura | Não confirmado | O manual mostra notificações com "confirmar leitura"; a SAL tem avisos e pendências (`src/avisos.js`), mas não confirmei a função "confirmar leitura". Reconferido na frente 226: procurado no código e não achado (o que existe de parecido é "desprezar" um item vencido do plano, com motivo, `src/frota/plano-170.js:127`); continua sem dar para saber o que a função do LOCAVIA faz (P-186j) | — | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: "desprezar" preventiva, gerar OS a partir do plano, tipo troca/inspeção, base pela data da compra, exportação. Dados a migrar: planos e itens com intervalos, vínculo plano×modelo, último realizado por item/carro (sem isso tudo fica "sem base"), data de compra.

---

### 22 — Cadastros de Ativos: Implementos (8 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Classificação de veículos "Implemento" (p.3) | Tabela de classificações | Coberto | Classificações de veículo, incluindo implemento (`src/frota/p170-routes.js:100-103`; `src/frota/implementos.js`); teste `test/170-patrimonio.test.js` | Não | Baixo/Médio — só pesa se a SAL tiver carretas |
| Veículo › classificação e Histórico do implemento (p.4) | Datas de engate e desengate | Coberto | Histórico de engate e desengate (`src/frota/p170-routes.js:104-107`) | Não | Baixo/Médio |
| Aba Implementos no veículo trator (p.5) | Vincular implementos | Coberto | Implementos do veículo trator (`GET/POST /veiculos/:id/implementos`, `src/frota/p170-routes.js:104-105`) | Não | Baixo/Médio |
| Movimentação conjunta automática (p.4/7) | Movimentar o trator movimenta o implemento | Coberto | O implemento engatado acompanha sozinho a situação do trator (gatilho no banco, com histórico; opção da empresa ligada por padrão) (`src/locavia-187-frota.js:55`; teste `test/187-b-frota-manutencao.test.js`) | Sim | Baixo/Médio |
| Placas dos implementos na fatura/contrato (p.6) | Parâmetro do Contrato Master | Coberto | "Incluir placas dos implementos no corpo das faturas" (`implement_plates`, `src/fleet-master/store.js:67,267`) | Não | Baixo/Médio |
| Multa atribuída ao implemento (p.3) | Multa na placa do implemento | Coberto | Implemento é um veículo com placa: recebe multa normalmente (`src/frota/multas.js`) | Não | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: todo o conceito de implemento acoplado. Se a operação atual não usa carretas, o impacto é baixo — **não confirmado** se a SAL tem implementos. Dados a migrar: implementos como veículos, histórico de engates (sem destino).

---

### 23 — Encerrando Contrato RAC (7 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| 1º passo — Movimentação de entrada (p.3) | Data/hora, hodômetro, nível de combustível | Coberto | `POST /api/frota/usos/:id/devolucao` (`src/frota/routes.js:100`); combustível em oitavos na vistoria (`src/frota/vistoria.js:24`) | — | Baixo |
| 2º/3º passo — Encerrar com resumo das cobranças (p.4-5) | Diárias, km excedente, proteções, adicionais, combustível | Coberto | Fechamento `POST /api/rent/reservas/:id/fechamento[/simular]` (`src/rent/routes.js:81-82`; `src/rent/fechamento.js`; docs/LOCACOES.md "Fechamento") | Dono (regras de devolução, P-24) | Médio — sem regras cadastradas as linhas ficam "a informar" |
| Taxa administrativa percentual (p.5) | % sobre adicionais, km, proteções, combustível, hora extra | Coberto | Taxa administrativa em % no fechamento (20% padrão, por empresa e por cliente: `src/rent/rac-locavia.js:393-396`; `closingLineHooks`); teste `test/frente169-locavia.test.js` | Não | Médio — muda o valor final cobrado |
| Adicionais, descontos, formas de pagamento e observações no encerramento (p.5) | Ajustes antes de confirmar | Coberto | Forma de pagamento registrada no encerramento da locação (só registro: não cobra nem baixa) (`src/locavia-187.js:327`; teste `test/187-a-registros.test.js`) | Sim | Baixo |
| Confirmação e status "Fechado" (p.5-6) | Confirma e encerra | Coberto | Linhas congeladas com SHA-256 em `rent_closings` (docs/LOCACOES.md:84-90) | — | Baixo |
| Reabrir (se não faturado) (p.6) | Desfaz o encerramento | Coberto | `POST /api/rent/fechamentos/:id/cancelar` — recusa se a cobrança já foi paga (`src/rent/routes.js:80`; docs/LOCACOES.md:92) | — | Baixo |
| Imprimir / enviar contrato com o fechamento (p.6) | Contrato com dados do encerramento | Depende de terceiro/dono | Resumo do fechamento em PDF para imprimir e entregar (`closingPdf`, `src/locavia-186.js:610`; teste `test/186-locavia-complementos.test.js`). Envio por e-mail: não há | Terceiro: SMTP (P-10) | Baixo |
| Inspeção pós-devolução (p.6) | Checklist de devolução | Coberto | Vistoria de devolução (`src/frota/routes.js:134-138`) | — | Baixo |
| Pronto para faturar (p.6) | Contrato segue para faturamento | Coberto | Conta a receber em aberto `source = rent_fechamento` (docs/LOCACOES.md:88-89) | — | Médio — contratos encerrados e não faturados no corte precisam de conferência |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: taxa administrativa em %, forma de pagamento no ato do encerramento, impressão do contrato fechado. Dados a migrar: contratos encerrados ainda não faturados e seus valores apurados.

---

### 24 — Tarifa CaaS (Carro por Assinatura) (8 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Cadastro da tarifa CaaS (p.3) | Modelo, prazo em meses, descrições, ativa | Coberto | Tarifa CaaS por modelo e prazo em meses (`fm_tariffs`, `src/fleet-master/store.js:186-195`; `src/fleet-master/routes.js:113-118`) | Não | Alto se houver assinantes ativos — **não confirmado** |
| Aba Valores (p.4) | Tipo de cobrança diária/período/extra, valor período, desconto, hora extra, franquia, valor km rodado, km livre, período específico (dias), portal de assinatura | Depende de terceiro/dono | Tipo de cobrança, valor do período, desconto, hora extra, franquia, km, km livre, período específico (`src/fleet-master/store.js:190-192`). Portal de assinatura: só a marcação | Terceiro: portal de assinatura | Médio |
| Abas Cores / Equipamentos / Empresas / Adicionais (p.5) | Cor, equipamentos e CNPJ por tarifa | Coberto | Cores, equipamentos, empresas e adicionais por tarifa (`src/fleet-master/store.js:193`) | Não | Baixo |
| Listagem e ações (p.6) | Descrição, modelo, prazo, valor período, km rodado, franquia, ativa; editar/deletar/consultar | Coberto | Listagem e ações (`src/fleet-master/routes.js:113,116-118`) | Não | Baixo |
| Gerenciador de tarifas CaaS — exportar/importar planilha (p.7) | Edição em massa por planilha | Coberto | Exportar e importar planilha CSV (`src/fleet-master/routes.js:114-115`); teste `test/frente167-fleet-master.test.js` | Não | Baixo |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: produto "assinatura" com prazo em meses, hora extra, período específico e integração com portal de assinatura. Dados a migrar: tarifas CaaS ativas e contratos de assinatura (se existirem — não confirmado).

---

### 25 — Contrato de Alienação (13 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | Situação em 22/12/2026 (reauditoria 186) | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Configuração no veículo (p.3) | Situação do proprietário "Pendente de alienação", valor da compra | Coberto | Situação do proprietário e valor de compra (`src/frota/cadastro-locavia.js:44,132`) | Não | Médio |
| Tipo de alienação (p.4) | Descrição (CDC, leasing, empréstimo), natureza de gastos principal e juros, antecipar vencimento de fim de semana, não exigir placa | Depende de terceiro/dono | Tipos de alienação (`src/frota/p170-routes.js:78-80`) | Contador: naturezas de gasto | Médio |
| Contrato de alienação — principal e entrada (p.5) | Empresa, tipo, nº, situação, amortização Price/SAC, entrada (fornecedor, tipo de documento, valor) | Coberto | Contrato Price/SAC com entrada (`src/frota/alienacao.js`; `src/frota/p170-routes.js:82-85`); teste `test/170-patrimonio.test.js` | Não | Alto — dívidas da frota sem controle próprio |
| Residual, parcela balão, parcelas e totalizadores (p.6) | Fornecedor, nº de parcelas, início/término, 1º vencimento, forma de pagamento, valor; IOF, juros, financiado bruto/líquido, taxa mensal | Coberto | Residual, balões, parcelas e totalizadores (`PUT /alienacao/:id/baloes`, `src/frota/p170-routes.js:86`) | Não | Alto |
| Objetos do contrato (p.7) | Um ou vários veículos (em lote), naturezas principal/juros/IOF/outras | Coberto | Um ou vários veículos por contrato (`src/frota/p170-routes.js:87-88`) | Não | Médio |
| Simulação de financiamento (p.8) | Tabela de parcelas com juros, amortização, saldo, residual | Coberto | Simulação de financiamento (`src/frota/alienacao.js`; teste `test/170-patrimonio.test.js`) | Não | Médio |
| Observações / Anexos (p.8) | Contrato original | Coberto | Anexos do contrato (`src/frota/p170-routes.js:95-96`) | Não | Baixo |
| Gerar pagamentos / reabrir (p.9) | Gera contas a pagar das parcelas; reabrir apaga lançamentos | Coberto | Gerar pagamentos em rascunho, reabrir, quitar e desfazer quitação (`src/frota/p170-routes.js:89-92`; teste `test/182-decisoes-delegadas.test.js`) | Não | Alto — parcelas em aberto precisam ser lançadas uma a uma |
| Listagem de pagamentos (p.10) | Contas a pagar geradas | Coberto | `fin_entries` com `audience = fornecedor` (`src/financeiro.js:24-41`); importação "Contas a pagar" (`src/migracao.js`) | — | Médio |
| Relatórios de contas a pagar (p.11) | Gestão dos pagamentos | Coberto | Relatório de dívida (`GET /alienacao/relatorio`, `src/frota/p170-routes.js:81`) | Não | Baixo |
| Veículo › aba Alienação (p.12) | Dados do contrato vinculado | Coberto | Alienação do veículo (`GET /veiculos/:id/alienacao`, `src/frota/p170-routes.js:97`) | Não | Médio |

Levantamento original (21/12/2026), antes das frentes 167–186: Lacunas principais: todo o módulo de Gestão de Endividamento (tipos, contratos Price/SAC, entrada, residual, balão, simulação, geração automática das parcelas). Dados a migrar: contratos de financiamento ativos, cronograma de parcelas em aberto (podem entrar como "Contas a pagar"), credor por veículo, situação de alienação de cada placa.

---

## Totais (116 telas/etapas conferidas) — levantamento original de 21/12/2026 (desatualizado; vale o quadro do topo)

| Manual | Telas | Coberto | Parcial | Falta | Não confirmado |
|---|---|---|---|---|---|
| 17 RAC | 25 | 8 | 16 | 1 | 0 |
| 18 Ordem de Serviço | 21 | 1 | 13 | 6 | 1 |
| 19 Fleet | 16 | 1 | 5 | 8 | 2 |
| 20 Sistema e Cadastros | 12 | 5 | 7 | 0 | 0 |
| 21 Plano de Manutenção | 11 | 3 | 6 | 0 | 2 |
| 22 Implementos | 6 | 0 | 1 | 5 | 0 |
| 23 Encerramento RAC | 9 | 6 | 1 | 1 | 1 |
| 24 Tarifa CaaS | 5 | 0 | 3 | 2 | 0 |
| 25 Alienação | 11 | 1 | 5 | 5 | 0 |
| **Total** | **116** | **25** | **57** | **28** | **6** |

## As 5 lacunas mais graves — levantamento original de 21/12/2026 (desatualizado; vale o quadro do topo)

1. **Contrato Master Fleet (terceirização B2B)** — não existe contrato-mãe com vários veículos, ciclos/contratinhos por placa, renovação mês cheio/mensal/específico, pró-rata, medição, faturamento antecipado/automático e nota de débito. Medição e pró-rata só existem para órgão público (Licitações). Risco Alto.
2. **Contratos abertos e o contrato de balcão** — contrato SAL só nasce de reserva aprovada (sem contrato "sem reserva") e o importador traz contratos/faturas do LOCAVIA **só como histórico**; contratos em andamento no dia do corte precisam de um plano próprio. Risco Alto.
3. **Cobrança ao cliente pela OS** — falta item "reembolsável", "liberar para faturamento" e "faturar OS"; também faltam OS interna/externa, catálogo de serviços e OS gerando ordem de compra. Risco Alto (receita de avarias passa a depender de lançamento manual).
4. **Gestão de endividamento / alienação** — sem tipos de alienação, contratos Price/SAC, entrada, residual, parcela balão, simulação e geração automática de parcelas; hoje só dá para anexar o documento e lançar recorrentes à mão. Risco Alto.
5. **Pessoas e Papéis (avalista, fiador, responsável financeiro)** — ausente tanto no RAC quanto no Fleet; garantias pessoais e o responsável financeiro dos contratos não têm onde ficar. Risco Alto.

Também relevantes: taxa administrativa percentual no encerramento, desconto por grupo de usuário, tarifas CaaS por prazo e implementos (impacto depende de a SAL usar assinatura/carretas — não confirmado).
