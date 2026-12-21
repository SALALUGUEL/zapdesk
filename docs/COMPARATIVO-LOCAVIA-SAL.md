# Comparativo LOCAVIA × SAL, tela por tela

Data: 21/12/2026. Fonte: os 25 manuais com prints da pasta do Dropbox "manuais do locavia 2026" (383 páginas). Os PDFs não foram copiados para o repositório, e nenhum dado de cliente dos prints foi transcrito.

Regra: só está marcado como **Coberto** o que tem evidência concreta no código da SAL (tela, rota ou tabela, com arquivo:linha). **Não confirmado** quer dizer que não deu para provar nem que existe nem que falta.

## Após as frentes 167–171 (21/12/2026)

As frentes 167 (contrato master Fleet/CaaS), 168 (faturamento completo), 169 (cadastros, crédito e RAC), 170
(patrimônio, OS e compras) e 171 (migração sem perda e amarrações) atacaram as lacunas abaixo. A coluna "Antes" é a
contagem original deste documento (C/P/F/NC). "Depois" diz o que o código tem agora, **com evidência** (arquivo e teste
automático). Continua valendo a regra: o que depende de terceiro ou de decisão do dono não conta como coberto.
O detalhe tela a tela das partes A, B e C abaixo é o levantamento ORIGINAL (antes destas frentes) e não foi
reclassificado linha a linha; use esta tabela como a situação atual.

| Manual | Antes (C/P/F/NC) | Depois | Evidência | Ainda falta / depende |
|---|---|---|---|---|
| 01 Encerramento Fleet | 1/5/1/0 | Coberto | Calcular → Fechar → Faturar (rascunho) → aprovar → novo ciclo; encerramento com pró-rata, avaria e taxa (`src/fleet-master/store.js`; `test/frente167-*.test.js`) | P-167a/b/c (regras do dono) |
| 02 Ordem de compra | 2/11/2/1 | Parcial+ | NF de entrada com itens/impostos/parcelas e OS → compra (`src/compras-170.js`, `src/frota/os-170.js`; `test/170-patrimonio.test.js`) | regras fiscais com o contador (P-170-01/02) |
| 03 Requisição de compra | 3/8/1/0 | Parcial+ | idem 02 | idem |
| 04 Cadastro de taxas | 1/8/3/0 | Coberto | Taxas do veículo e gerenciador gerando conta a pagar (`src/frota/cadastro-locavia.js`; `test/frente169-locavia.test.js`); importação (`taxas_veiculo`, `test/171-migracao-locavia.test.js`) | — |
| 05 Movimentação | 2/4/0/0 | Coberto | Entrada/saída com data, hora, combustível e autorização de saída (169) | — |
| 06 Cadastro de veículos | 3/14/1/0 | Coberto | Todos os campos do LOCAVIA (169) + situações À venda/Roubado/Perda total ligadas à desmobilização e ao sinistro (171: `src/frota/situacao-patrimonial.js`; `test/171-amarracoes.test.js`); importação completa (171) | — |
| 07 Reservas | 4/10/2/1 | Parcial+ | Balcão e pessoas do contrato (169); reservas futuras importadas (121) | não confirmado: telas de reserva por grupo |
| 08 Multas | 2/7/0/1 | Parcial+ | Faturamento de multa com taxa administrativa e conta a pagar ao órgão (168); importação (118/171) | Info Multas (terceiro), envio por e-mail (P-10) |
| 09 Cadastro de pessoas | 2/7/3/0 | Coberto | Cadastro completo, condutores, endereços, contatos, situação/em débito/bloqueio e análise de crédito (169); **um conceito só de inadimplente** com tolerância única (171: `src/core/inadimplencia.js`); importação de todas as tabelas (171) | — |
| 10 Faturamento | 5/14/9/0 | Coberto (sem NFS-e) | Parcelas com dia útil, lote, agrupar, nota de débito, medição privada, desconto pela alçada (168 + 171: `src/desconto-alcada.js`); `test/168-faturamento-completo.test.js` | NFS-e (P-11), boleto/Pix (P-05) |
| 11 Faturar contrato RAC | 2/6/2/1 | Coberto | Encerramento RAC sem cobrança em dobro do adiantamento (168) | P-05/P-11 |
| 12 Tarifas RAC | 1/5/3/0 | Coberto | Tabela de preços + Tarifas Acordo + desconto máximo por grupo (169); importação `tarifas_rac`/`tarifas_acordo` (171) | — |
| 13 Faturar contrato master | 1/4/4/0 | Coberto | Rascunho do master → aprovar aqui ou **enviar ao Faturamento** (171: `POST /api/fleet-master/faturas/:id/enviar-faturamento`; emitir lá fecha e renova o ciclo) | P-167d (contador) |
| 14 NF de entrada | 2/5/3/1 | Coberto (sem SEFAZ) | XML, chave, CFOP (formato), impostos por item, parcelas (170); importação `compras_nf` (171) | CFOP/regras fiscais (P-170-01/02/07) |
| 15 Desmobilização | 1/9/4/0 | Coberto | Desmobilização, venda com conta a receber (170); status do carro À venda/Perda total/Roubado automático (171) | NF-e de venda/Detran fora do sistema (P-170-06) |
| 16 Sinistros | 2/7/3/0 | Coberto | Tipos de sinistro, roubo/perda total, terceiros (170); carro vira Roubado/Perda total (171) | — |
| 17 Locação RAC | 5/8/3/0 | Coberto | Balcão, pessoas/papéis, taxa administrativa 20% (169); **bloqueio do inadimplente** igual em RAC, faturamento e Fleet (171) | — |
| 18 Ordem de serviço | 3/12/7/3 | Coberto | Campos LOCAVIA, catálogo, plano, itens reembolsáveis, compra (170); OS reembolsável aparece no "a faturar" (171) | — |
| 19 Locação Fleet | 1/6/8/2 | Coberto | Contrato master, contratinhos por placa e ciclo, medição, inadimplente bloqueado (167 + 171) | P-07 assinatura, P-05, P-11 |
| 20 Sistema e cadastros | 5/7/3/0 | Parcial+ | Tabelas auxiliares do CRM, empresas, unidades, perfis | não confirmado: parâmetros gerais restantes |
| 21 Plano de manutenção | 2/6/3/0 | Coberto | Plano 170 (`src/frota/plano-170.js`) | — |
| 22 Implementos | 0/4/4/0 | Coberto | `src/frota/implementos.js` (170) | — |
| 23 Encerrando RAC | 3/3/0/1 | Coberto | idem 11 | — |
| 24 Tarifa CaaS | 1/4/3/0 | Coberto | Tarifas CaaS com CSV (167); importação `tarifas_caas` (171) | — |
| 25 Alienação | 0/7/4/0 | Coberto | Price/SAC, residual, balão, parcelas em rascunho (170); importação de contratos e parcelas restantes (171) | — |

**Migração (171):** o importador (📥 Migração, `src/migracao.js` + `src/migracao-locavia.js`, `docs/MIGRACAO.md`) cobre
todas as entidades acima, guarda a linha inteira de cada planilha (nenhum campo perdido, consultável na ficha), exige
simulação com relatório de conferência, é idempotente pela chave de origem, continua a numeração, não gera cobrança
nem mensagem e liga anexos por ZIP. **O formato real da exportação continua não confirmado** (InfoSistemas, P-23/P-04).

**Lacunas graves (situação nova):** 1 Contrato master — coberto (167/171). 2 Contratos em andamento no corte —
coberto pela importação de contratinhos abertos (operacionais, ciclo atual) e contratos RAC abertos (uso aberto na
Frota), falta só o arquivo real. 3 Faturamento — coberto, menos NFS-e/boleto (terceiros). 4 Crédito e preço por
cliente — coberto (169/171). 5 Frota patrimonial — coberto (169/170/171). 6 Compras e fiscal — parcial (regras
fiscais com o contador).

---

## Totais (277 telas e etapas)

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

## Lacunas mais graves (risco alto na migração)

1. **Contrato Master Fleet/CaaS com ciclos mensais.** Apareceu nas três partes. Falta o contrato-mãe com contratos por placa e por ciclo: calcular, fechar, faturar e renovar o ciclo; pró-rata; franquia mensal de km; fatura antecipada; nota de débito. Hoje a medição e o pró-rata só existem para órgão público. Contratos Fleet/CaaS em andamento não têm onde continuar.
2. **Contratos em andamento no dia da troca.** O importador traz contratos, faturas e recibos só como histórico. Não existe contrato de balcão: hoje o contrato só nasce de reserva aprovada. Precisa de um plano de corte próprio.
3. **Faturamento.** A fatura tem um vencimento só: sem parcelas, sem lote, sem agrupar. Não há medição para clientes privados, nem faturamento de multas (com taxa administrativa) ou de OS reembolsável. Não confirmado: se o adiantamento é abatido no encerramento do RAC (risco de cobrar duas vezes).
4. **Crédito e preço por cliente.** A restrição do cliente só avisa e não bloqueia o contrato; não há "em débito" automático nem análise de crédito. Não existe "Tarifas Acordo" (preço combinado por cliente). Também faltam avalista, fiador e responsável financeiro.
5. **Frota patrimonial.** Faltam no cadastro do veículo: combustível, CRV, município de emplacamento e alienação/gravame. As movimentações não guardam a hora. A venda do veículo não gera conta a receber. Não há gestão de alienação (Price/SAC, residual, balão, parcelas automáticas). Faltam implementos, como carretas.
6. **Compras e fiscal.** A NF de entrada não tem impostos por item, CFOP, chave de acesso nem parcelas. A OS não gera ordem de compra e não há catálogo de serviços.

## Depende do dono ou de terceiros

- Decidir se a SAL vai operar Fleet, CaaS e implementos já na virada, ou só RAC no começo. Isso muda a prioridade das lacunas 1 e 5.
- NFS-e e certificado digital (P-11, contador); boleto e Pix em produção (P-05, Asaas).
- Integração Info Multas: terceiro, exige contrato e credencial.
- Regras comerciais: taxa administrativa de multas, tarifas por cliente, política de bloqueio por inadimplência. É decisão do dono; a IA não define.
- Exportação completa do LOCAVIA (InfoSistemas), incluindo anexos (CNH, contratos assinados, fotos), que hoje não são importados.

## Risco na migração (resumo)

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
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Listagem do Histórico de Contratos Fleet (p.3) | Lista os "contratinhos" de cada contrato master (nº master, nº contrato, cliente, placa, empresa, início/término, status, pendências); ações: editar, deletar, consultar, cancelar, movimentar veículo, substituir, encerrar, reabrir, imprimir, e-mail, atualizar preço combustível, renovar, checklist | Parcial | Série do contrato `GET /api/contracts/:id/series` (`src/contracts/routes.js:100`); renovação gera novo pedido (`src/contracts/renovacao.js:1-13`, `POST /api/contracts/:id/renovar` routes.js:138); troca de carro (`src/rent/troca.js`, `/api/rent/reservas/:id/trocas` rent/routes.js:53-58). Não há "contrato master" nem ciclo mensal automático | Dono: definir como os contratos Fleet/CaaS vão funcionar na SAL | Alto — modelo de contrato diferente; contratos Fleet abertos não têm onde "continuar ciclando" |
| 1º passo — Movimentar veículo / entrada (p.3) | Data/hora da devolução, hodômetro, nível de combustível, tipo Entrada, dados da autorização de saída | Parcial | Devolução `POST /api/frota/usos/:id/devolucao` (`src/frota/routes.js:100`; `endUse` em `src/frota/store.js:437-467`): grava data e km; combustível na vistoria de devolução (`src/frota/vistoria.js:24`) | Não | Médio — sem hora na movimentação (afeta cálculo de horas extras e conferência com o LOCAVIA) |
| 2º/3º passo — Encerrar contrato: resumo e confirmação (p.4-5) | Resumo: diárias, km excedente (valor por km rodado, franquia km), proteções, adicionais; abas Adicionais, Descontos, Formas de Pagamento, Observações; motivo de encerramento; confirmação | Parcial | Fechamento da locação: simular `POST /api/rent/reservas/:id/fechamento/simular` e confirmar `POST /api/rent/reservas/:id/fechamento` (`src/rent/routes.js:81-82`; regras em `src/rent/fechamento.js:1-19`, tabela `rent_closings` :36-55): diárias extras, km excedente, combustível, avarias, extras e créditos, justificativa, gera conta a receber. É por reserva RAC (pacotes de km por dia), sem tarifa mensal com franquia km/mês, sem aba de formas de pagamento e sem "motivo de encerramento" tabelado | Não | Alto — cálculo de encerramento Fleet (franquia mensal) não reproduzido |
| 4º passo — Status "Fechado" e ações pós-encerramento (p.6) | Consultar, Reabrir (só se não faturado), Imprimir contrato, Enviar e-mail, Inspeção/checklist | Parcial | Consultar `GET /api/rent/fechamentos/:id`; desfazer `POST /api/rent/fechamentos/:id/cancelar` (rent/routes.js:79-80); imprimir `GET /api/contracts/:id/print` (contracts/routes.js:103); enviar `POST /api/contracts/:id/send` (:119); vistorias `/api/frota/veiculos/:id/vistorias` (frota/routes.js:134-138). Regra "reabrir só se não faturado": não confirmada | Não | Médio |
| 5º passo — Contrato Master (CaaS/Fleet): Alterar Situação (p.6) | Situações: Cancelado, Em Assinatura, Em Vigência, Encerrado, Liquidado com/sem opção de compra; ações do master: gerar contratos, assinatura digital, primeira cobrança antecipada | Falta | `contracts.status` só tem emitido/aceito/assinado/cancelado (`src/contracts/store.js:31`); não há tabela de contrato master. (`gov_contracts` em licitações é para contrato público, não CaaS) | Dono: regras de CaaS/Fleet (opção de compra, liquidação) | Alto — carteira de contratos de assinatura/terceirização sem destino na SAL |

Lacunas principais: não existe o conceito de contrato master Fleet/CaaS nem ciclos mensais com franquia de km; encerramento
é só o RAC. Dados a migrar: contratos master e contratinhos (abertos e encerrados), tarifa mensal, franquia e valor do km,
datas/horas de início e término, situação do master, pendências de faturamento — hoje só cabem como histórico (`migr_legacy_docs`).

---

### 02 — Ordem de Compra (17 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Contratos com Fornecedor (p.4-5) | Cabeçalho do contrato + aba Itens (material, valor unitário, quantidade); editar/excluir/consultar | Parcial | Contratos com terceiros `legal_third_contracts` (`src/juridico-gestao.js:45-66`: contraparte, objeto, vigência, valor, reajuste, aviso prévio). Sem lista de itens/preço unitário ligada a materiais | Não | Médio — preços contratados por item se perdem |
| Solicitação de Cotação (p.6-7) | Data, solicitado por, tipo de compra, motivo/observações; itens (produto/serviço, quantidade, grupo de despesa) | Parcial | Requisição RQ: tabela `purchases` (`src/compras.js:117-139`), `POST /api/compras/pedidos` (:1527), itens `PUT /api/compras/pedidos/:id/itens` (:1530). "Grupo de despesa" por item e "tipo de compra": não encontrados | Não | Baixo |
| Mapa de Cotação — itens, importar de solicitações, fornecedores (p.8-9) | Responsável; itens; importar itens de várias solicitações; pesquisar/adicionar/remover fornecedores | Parcial | Cotações por requisição `purchase_quotes` (`src/compras.js:154-163`), `POST /pedidos/:id/cotacoes`, retirar e escolher (:1531-1533); mapa comparativo `GET /pedidos/:id/mapa` e `mapa.html` (`src/suprimentos.js:581-582`). Juntar itens de várias solicitações num mapa: não confirmado | Não | Baixo |
| Mapa de Cotação — aba Cotação (p.10) | Fornecedor, contato, telefone, formas de pagamento, valor à vista, valor a prazo, prazo de entrega, valor do frete, frete | Parcial | `purchase_quotes`: preços por item, total, `delivery_days`, `payment_terms`, `valid_until`, notas (`src/compras.js:154-163`). Frete e à vista × a prazo: não existem | Não | Baixo |
| Ordem de Compra — cadastro e itens (p.11-12) | Fornecedor, nº documento, data do pedido, itens | Coberto | Emissão do pedido PC-00001 `POST /api/compras/pedidos/:id/emitir` (`src/compras.js:1537`; colunas `po_number`, `po_date`, `expected_date` :120-134). Obs.: o PC nasce da requisição aprovada | Não | Baixo |
| Ordem de Compra — forma de pagamento/parcelas e anexos (p.13) | Tipo de documento, forma de pagamento, valor, parcelas; anexos | Parcial | Anexos `POST /api/compras/pedidos/:id/anexos` (`src/compras.js:1546`, tabela `purchase_files` :184). Forma de pagamento/parcelas no pedido: não encontrado (só texto `payment_terms` da cotação) | Não | Médio — parcelas de OCs em aberto precisam ir para o financeiro à mão |
| Gerar Pagamento (p.14) | Gera contas a pagar a partir da OC | Parcial | Conta a pagar opcional no recebimento (`purchase_receipts.fin_entry_id`, `src/compras.js:165-174`; `createEntry` :1192), uma por recebimento, sempre em aberto; sem parcelamento e só ao receber | Não | Médio |
| Ações da OC (p.15) | Editar, deletar, consultar, cancelar, replicar, imprimir OC, enviar e-mail, estornar pagamento | Parcial | Editar `PUT /pedidos/:id` (:1529), cancelar (:1545), imprimir `GET /api/compras/pedidos/:id/impressao` (`src/suprimentos.js:583`). Replicar, e-mail e estorno: não encontrados | Não | Baixo |
| Gerenciador de OC (p.16) | Seleção múltipla: gerar PDF, Excel, gerar pagamento, estorno | Parcial | Relatório "Compras (requisições e pedidos) do período" no hub de relatórios com CSV/XLSX/PDF (`src/orcamento.js:729+`, PDF :981). Pagamento/estorno em lote: não encontrado | Não | Baixo |

Lacunas principais: forma de pagamento/parcelas na OC, frete na cotação, replicar/e-mail/estorno, itens nos contratos com
fornecedor. Dados a migrar: OCs em aberto (itens, fornecedor, parcelas), contratos com fornecedor e seus preços, cadastro de
materiais/serviços (a importação genérica não tem entidade "compras" nem "itens de estoque" — docs/MIGRACAO.md, tabela de entidades).

---

### 03 — Requisição de Compra (12 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Estrutura Hierárquica e Centro de Custo (p.3) | Quem aprova, faixas de valor e momentos de aprovação; centros de custo | Coberto | Alçadas: níveis e regras por faixa de valor, 1 ou 2 etapas (`alc_levels`/`alc_rules`, `src/alcadas.js:40-62`; rotas `/niveis`, `/regras` :550-555); centros de custo `cost_centers` (`src/orcamento.js:54`) | Dono: cadastrar níveis, valores e aprovadores | Baixo |
| Nível "Fornecedor" para lançamento pelo portal do fornecedor (p.3) | Fornecedor lança a requisição sem poder aprovar | Não confirmado | Existe portal do fornecedor (`src/portal/*`), mas não achei lançamento de requisição de compra pelo fornecedor | — | Baixo |
| Etapas no Atendimento ao Fornecedor (p.4-5) | Requisição só abre com "orçamento solicitado" e "orçamento recebido" preenchidos | Parcial | Requisição aberta a partir da OS de manutenção `POST /os/:id/requisicao` (`src/ligacoes.js:334-360`, rota :558); não há essas etapas travando a abertura | Não | Baixo |
| Abertura — Gerar Requisição de Compra (p.6) | Gera a requisição ligada ao atendimento/item | Coberto | `requestFromOrder` (`src/ligacoes.js:334`) liga requisição à OS e ao carro | Não | Baixo |
| Ações da requisição (p.7) | Editar, deletar, consultar, imprimir, enviar e-mail, cancelar itens | Parcial | Editar e itens (`src/compras.js:1529-1530`), item retirado sem apagar (`purchase_items.removed_at` :141-152), cancelar (:1545). Impressão/e-mail da requisição: não encontrados (só o PC é impresso) | Não | Baixo |
| Incluir itens e iniciar fluxo de aprovação (p.8) | Adicionar material/serviço; pergunta se inicia aprovação conforme limite do usuário | Coberto | `PUT /pedidos/:id/itens`, `POST /pedidos/:id/enviar` (`src/compras.js:1530,1534`), aprovação com alçada `checkAlcada` (:1098-1108) | Não | Baixo |
| Ações do item (p.9) | Editar, alterar categoria de cobrança, informações adicionais, cancelar item | Parcial | Editar/retirar item (acima). "Categoria de cobrança" do item: não encontrada | Não | Baixo |
| Aprovada — justificativa; gera OS e OC automaticamente (p.10) | Justificativa de alteração; situação Aprovada; cria Ordem de Serviço e Ordem de Compra | Parcial | Aprovação com comentário (`POST /pedidos/:id/aprovar` :1535; `alc_decisions` com comentário, `src/alcadas.js:64`); o PC é emitido por ação manual (`/emitir` :1537). Geração automática de OS + OC na aprovação: não existe | Não | Médio — muda o fluxo da equipe |
| Aba Fluxo de Aprovação (p.11) | Efetuado em, situação, ação, efetuado por, nível, comentário | Coberto | `alc_decisions` (quem, nível, quando, decisão, comentário — `src/alcadas.js:12,64`) e histórico `purchase_events` (`src/compras.js:193`); fila "Aguardando minha aprovação" `GET /api/alcadas/fila` (:556) | Não | Baixo |

Lacunas principais: geração automática de OS/OC na aprovação, impressão/e-mail da requisição, "categoria de cobrança" por item.
Dados a migrar: requisições em andamento com histórico de aprovação (sem entidade na ferramenta de migração; recomenda-se
encerrar no LOCAVIA ou relançar à mão), estrutura de aprovadores e centros de custo (cadastro manual).

---

### 04 — Cadastro de Taxas (12 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Tipos de Taxas (p.3) | Descrição, padrão do nº documento para pagamentos, natureza do gasto | Parcial | Tipos fixos de documento do carro `DOC_KINDS` (CRLV, IPVA, seguro, alienação, nota fiscal…) em `src/frota/gestao.js:97-101`; não há cadastro de tipos pela empresa nem natureza de gasto ligada ao tipo | Não | Médio |
| Taxas — principal e aba Valores (p.4-5) | Placa, data de emissão, exercício; valores: tipo, natureza, fornecedor, valor, vencimento | Parcial | Documentos do carro `fleet_vehicle_docs` (kind, número, emissão, vencimento, valor, arquivo — `src/frota/gestao.js:58-69`; `POST /api/frota/veiculos/:id/documentos` :785); vencimentos sincronizados (`DOC_SYNC` ipva/licenciamento/seguro). Sem "exercício" nem vários valores/fornecedor por taxa | Não | Médio — histórico de IPVA/licenciamento por exercício não tem campo próprio |
| Ações (p.6) | Editar, deletar, consultar, replicar, estornar | Parcial | Cancelar/substituir documento (`POST /api/frota/documentos/:id/cancelar`, gestao.js:786; status ativo/substituído/cancelado). Replicar: não encontrado | Não | Baixo |
| Taxas Detalhes por UF (p.7) | Valores de taxa padrão por estado | Falta | Não encontrado | Não | Baixo (só se a frota tiver placas de várias UFs) |
| Gerenciador de Taxas — gerar pagamento (p.8) | Filtros; seleção de várias taxas; gera contas a pagar com forma de pagamento e tipo de documento | Parcial | Painel de vencimentos `GET /api/frota/documentos` (gestao.js:783); conta a pagar por documento `POST /api/frota/documentos/:id/conta-pagar` (`src/frota/custo-carro.js:250`). Em lote: não encontrado | Não | Médio |
| Contas a Pagar — baixa (p.9) | Pagamento fica pendente para baixa | Coberto | Lançamentos `GET/POST/PUT /api/financeiro/lancamentos`, pagamento parcial (`src/financeiro-routes.js:47-62`) | Não | Baixo |
| Estornar pagamento (p.10) | Filtra taxas com pagamento gerado e estorna | Parcial | Desligar lançamento do documento `POST /api/frota/documentos/:id/lancamentos/:entryId/desligar` (custo-carro.js:252). Estorno do pagamento em si: não confirmado | Não | Baixo |
| Relatório Pagamentos Abertos por Fornecedor (p.11) | Filtros; PDF ou Excel | Não confirmado | Há listagem de lançamentos com filtros (`/api/financeiro/lancamentos`), mas não achei relatório específico "abertos por fornecedor" no hub (`src/orcamento.js` lista de relatórios) | Não | Baixo |

Lacunas principais: tipos de taxa configuráveis com natureza de gasto, exercício, taxas por UF, geração de pagamentos em lote.
Dados a migrar: IPVA/licenciamento/seguro por placa e exercício (valor, vencimento, pago ou não) — a ferramenta de migração
não tem entidade "taxas/documentos do carro"; os saldos a pagar entram como contas a pagar.

---

### 05 — Movimentação de Veículos (6 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Autorização de Saída (p.3) | Veículo, autorizado por, motivo (venda, abastecimento, manutenção, translado, uso interno…), fornecedor/local, condutor | Parcial | Saída tipo "uso interno" (`fleet_uses.kind`, `src/frota/store.js:42-52`; `startUse` :403-435) com responsável e observação; logística/translado (`fleet_logistics`, `src/frota/combustivel.js:97`). Sem campos "autorizado por", motivo tabelado e local/fornecedor | Não | Médio |
| Autorização gerada automaticamente ao registrar contrato (p.3) | Contrato cria a autorização de saída | Parcial | Saída ligada à reserva/contrato (`fleet_uses.reservation_id/contract_id`, `src/frota/checkout.js:33-35`; `POST /api/frota/veiculos/:id/saida` routes.js:87) — feita pelo operador, não automática | Não | Baixo |
| Entradas e Saídas — registrar saída (p.4) | Placa, data/hora, hodômetro, nível de combustível; dados da autorização | Parcial | Saída com data e km (`startUse`); combustível pela vistoria de saída (`src/frota/vistoria.js:24`). Sem hora | Não | Médio — sem hora |
| Veículo autuado durante a saída = "em serviço" (p.4) | Indica quem estava com o carro na data da multa | Coberto | `whoHadIt` (`src/frota/multas.js:67-72`) busca a saída (inclusive uso interno) na data; `GET /api/frota/multas/quem` (routes.js:156) | Não | Baixo |
| Busca por placa: status e motivo da saída (p.5) | Status atual e motivo | Coberto | `GET /api/frota/veiculos?q=` (routes.js:81), situações em `STATUS` (store.js:55), detalhe com saída em aberto (`vehicleDetail` :307) | Não | Baixo |
| Controle de saída/retorno do carro alugado (p.5) | Saída na abertura do contrato e entrada na devolução | Coberto | Saída `POST /veiculos/:id/saida` e devolução `POST /usos/:id/devolucao` (routes.js:87,100) | Não | Baixo |

Lacunas principais: hora da movimentação, motivo/autorizador/local da autorização de saída. Dados a migrar: carros que
estão fora no dia do corte (com quem, km de saída) — a migração de veículos não cria a saída em aberto; precisa ser lançada à mão.

---

### 06 — Cadastro de Veículos (18 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Grupos de Veículos (p.4) | Descrição, letra (sigla), sub-descrição | Parcial | `vehicle_categories` code/name/passageiros/diária (`src/lion/catalog.js:25-34`). Sub-descrição não existe; no carro a categoria é texto livre (`fleet_vehicles.category`, `src/frota/store.js:20`) | Não | Médio — casar grupo do LOCAVIA com categoria da SAL |
| Modelos de Veículos (p.5) | Código FIPE, capacidade do tanque, imagem do modelo | Parcial | `vehicle_models` marca/modelo/ano/versão/foto/valor de mercado (`src/lion/catalog.js:35-48`; foto `src/lion/modelo-foto.js:24`). FIPE: não; tanque fica no carro (`tank_liters`, `src/frota/combustivel.js:36`) | Não | Baixo |
| Modelo — Planos de Manutenção e Equipamentos (p.6) | Plano preventivo do modelo; itens de série e acessórios | Parcial | Planos preventivos por marca/modelo/categoria (`fleet_pm_plans`/`fleet_pm_items`, `src/frota/gestao.js:36-56`; rotas `/api/frota/preventiva/*` :774-781). Equipamentos/acessórios: não encontrados | Não | Baixo |
| Modelo — Acessórios/Materiais e aba Veículos (p.7) | Liga material do estoque ao equipamento; quantos carros por modelo | Falta | Não encontrado vínculo material ↔ equipamento do modelo | Não | Baixo |
| Vida Útil de Material (p.8) | Cadastro de material com vida útil para sugerir trocas | Falta | Não encontrado (há sugestão de reposição por consumo, `src/suprimentos.js:578`, que é outra coisa) | Não | Baixo |
| Veículo — aba Principal (p.9) | MVA, placa, cor, Renavam, classificação, chassi, ano fab./modelo, tipo de combustível, nº CRV, modelo, portas, passageiros, empresa de posse, município de emplacamento, pátio, hodômetro, nível de combustível, status, localização, restrição, cliente | Parcial | `fleet_vehicles` (`src/frota/store.js:15-29`): placa, marca, modelo, versão, ano, cor, Renavam, chassi, categoria, unidade, km, status; `unit_id` (`src/unidades.js:13`); foto (`src/frota/ficha-lote.js:27-31`). Faltam: tipo de combustível, CRV, ano modelo separado, município, empresa de posse (CNPJ dono), MVA | Não | Alto — campos do CRLV sem destino viram observação na importação |
| Veículo — aba Compra (p.10) | Empresa de compra, data, nº NF, valor, imobilizado, ordem de investimento; Situação do Proprietário (pendente de alienação, gravame, liberado, sublocado, garantia, alienado, próprio) | Parcial | `purchase_cents`/`purchase_date` (`src/frota/rentabilidade.js:29-30`); documentos "alienação/financiamento" e "nota fiscal de compra" (`DOC_KINDS`, gestao.js:97-101); carros de parceiro com repasse (`src/portal/proprietario-repasse.js`). "Situação do proprietário" como campo: não existe | Dono: informar situação de alienação/gravame de cada carro | Alto — dado jurídico/financeiro (alienação, gravame) |
| Veículo — Equipamentos e aba Venda (p.11) | Itens do carro; data e valor previstos de venda | Parcial | Desmobilização planejada, valor de mercado com fonte (`fleet_disposals`, `src/frota/desmobilizacao.js:20-40`; rotas :566-576). Equipamentos: não | Não | Baixo |
| Veículo — abas de histórico (p.12) | Movimentações, multas, documentação, atendimentos | Coberto | Linha do tempo `GET /api/frota/veiculos/:id/linha-do-tempo` (`src/frota/gestao.js:800`); multas no detalhe (`src/frota/store.js:327`); documentos (`/veiculos/:id/documentos` gestao.js:784) | Não | Baixo |
| Salvar → "gerar pagamento do veículo?" (p.13) | Lança conta a pagar da compra | Coberto | `POST /api/frota/veiculos/:id/conta-compra` (`src/frota/desmobilizacao.js:563`; `createEntry` :493) | Não | Baixo |
| Movimentação de entrada inicial (Em preparação → Disponível) (p.14) | Data de compra, hodômetro, combustível | Parcial | Carro nasce "disponível" (`status DEFAULT 'disponivel'`, store.js:22); não existe status "em preparação" | Não | Baixo |
| Relatórios de Ativos (p.15) | Vários modelos de relatório da frota | Parcial | Hub: rentabilidade por carro, ocupação, OS, combustível/pedágio (`src/orcamento.js:729+`). "Ampla variedade" do LOCAVIA: não confirmada | Não | Baixo |
| Restringir veículo / Gerenciador de Restrições (p.16) | Restrição com motivo (uso interno, preparação p/ venda, oficina), em lote, remover | Parcial | Mudança de situação em lote com motivo `POST /api/frota/veiculos-lote` (`src/frota/ficha-lote.js:117-127`, só disponível/manutenção/inativo); bloqueio por categoria e período (`rent_blocks`, `src/rent/locacoes.js:43-54`; `/api/rent/bloqueios` rent/routes.js:67-69). Restrição por placa com motivo tabelado: não | Não | Médio |
| Histórico de km / Atualizar km em lote (p.17) | Histórico (placa, operação, data, km anterior/novo); atualizar km dos disponíveis | Parcial | Km sobe só se maior, em saída/devolução/manutenção (`bumpKm`, `src/frota/store.js:332-335`). Tela de histórico de km e atualização em lote: não encontradas | Não | Baixo |

Lacunas principais: campos de CRLV (combustível, CRV, município, empresa de posse), situação do proprietário/alienação,
equipamentos/acessórios, histórico de km. Dados a migrar: cadastro completo de veículos (a migração de veículos já existe
— `fleet_vehicles`, duplicado pela placa), grupos e modelos (cadastro manual), compra (valor/data/NF), alienação/gravame,
documentos digitalizados (anexos não importados).

---

### 07 — Reservas de Veículo (19 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Requisitos (p.3) | Veículos disponíveis, clientes cadastrados, tarifas configuradas | Coberto | Catálogo/tabela de preços (`src/lion/catalog.js`), CRM (`src/crm/customers.js:26`), frota (`src/frota/store.js:15`) | Dono: tabela de preços | Baixo |
| Nova reserva — origem, tipo (por veículo/por grupo), cliente (p.4) | Origem (balcão, central, redes, loja…), status, empresa, voucher, tipo de reserva, cliente cadastrado ou manual | Parcial | `reservation_requests` (`src/lion/reservations.js:53-77`): origem atendente/lion/site, cliente com ou sem cadastro, por modelo/categoria (`model_id`, `category_id`). Origens comerciais detalhadas, voucher e reserva por placa: não (placa só na saída/checkout) | Não | Médio |
| Retirada / Devolução e seleção do veículo (p.5) | Datas, local de retirada e devolução, selecionar veículo disponível | Coberto | `start_at`/`end_at` e local de retirada/devolução (unidade, endereço, hora, taxa de entrega — `src/lion/reservations.js:114-131`); disponibilidade `GET /api/rent/disponibilidade` (`src/rent/routes.js:39`) | Não | Baixo |
| Resumo da locação (p.6) | Cálculo da tarifa | Coberto | Cotação no servidor `POST /api/lion/quote` (`src/lion/routes.js:96`), `quote_json`/`quote_hash` | Não | Baixo |
| Condutores / Serviços adicionais (p.7) | Um ou mais condutores, condutor principal; adicionais cobrados | Parcial | Adicionais (`fee_types`, `src/lion/catalog.js:67`); condutores do cadastro do cliente (`customer_drivers`, `src/crm/customers.js:57`) entram no contrato (`src/contracts/store.js:609-617`). Condutor principal por reserva: não | Não | Baixo |
| Formas de pagamento / garantia (p.8) | Pagamento ou garantia vinculados à reserva | Parcial | Link de pagamento `POST /api/lion/reservations/:id/checkout` (`src/lion/routes.js:112`; tabela `payments` reservations.js:94); caução (`src/frota/caucao.js`) | Terceiro: gateway de pagamento | Médio |
| Observações/Cancelamento, Faturas, Anexos (p.9) | Observações, motivo de cancelamento, faturas da reserva, anexos | Parcial | Observações (`notes`), cancelamento com motivo (`src/lion/reservations.js:393`), eventos (`reservation_events` :83); fatura com `reservation_id` (`src/faturamento.js:59`). Anexos na reserva: não encontrados | Não | Baixo |
| Ações da reserva (p.10) | Editar, excluir, consultar, cancelar com motivo, imprimir, e-mail, gerar fatura antecipada | Parcial | Editar `PUT /api/lion/reservations/:id` (:107), cancelar (:111), enviar ao cliente (:119). Excluir (só cancela), imprimir reserva e e-mail: não encontrados | Não | Baixo |
| Adiantamento de reserva (parâmetro + fatura antecipada) (p.11-12) | Natureza da receita; gerar fatura antecipada com forma de pagamento | Parcial | Pagamento antecipado pelo gateway (`src/lion/payments.js`); fatura pode ser ligada à reserva (`src/faturamento.js:499-502`). Ação "fatura antecipada" com parâmetro: não confirmada | Não | Médio |
| Exibir Reservas (p.13) | Filtrar; gerar contrato, cancelar, PDF, Excel, confirmar, e-mail | Parcial | Lista `GET /api/lion/reservations` (:100); decisão/aprovar (:108); emitir contrato `POST /api/contracts` (`src/contracts/routes.js:91`). Exportação PDF/Excel da lista: não confirmada | Não | Baixo |
| Configuração "criar reserva já confirmada" (p.14) | Dispensa confirmação manual | Falta | Fluxo exige aprovação humana e pagamento (`src/lion/reservations.js:29-48`) — escolha de projeto | Dono: decisão | Baixo |
| Exibir disponibilidade de veículos (p.15) | Disponibilidade por período com filtros | Coberto | `GET /api/rent/disponibilidade` (`src/rent/config.js:107`), calendário por carro e categoria `GET /api/frota/calendario` (`src/frota/routes.js:110`) | Não | Baixo |
| Ocorrências negativas (p.15) | Registro de cancelamentos/desistências com motivo | Parcial | Motivo do cancelamento em `reservation_events.justification`; lista de espera `rent_waitlist` (`src/rent/locacoes.js:73`). Cadastro/relatório de motivos: não confirmado | Não | Baixo |
| Feriados (p.15) | Feriados com aviso ao operador | Parcial | `legal_holidays` (`src/juridico.js:181`), temporadas de preço (`price_seasons`, precificação). Aviso na reserva: não confirmado | Não | Baixo |
| Mapa de Reservas (p.16) | Todas as reservas no período, filtros empresa/grupo/modelo/veículo | Parcial | Mapa por categoria/unidade (`src/rent/config.js:107`) e calendário por carro (`src/frota/calendario.js`). Filtros por modelo/veículo: não confirmados | Não | Baixo |
| Kanban de Reservas (p.17) | Colunas: confirmadas, entregas pendentes/concluídas/canceladas; devoluções previstas/aguardando fechamento/concluídas | Parcial | Agenda de saídas e devoluções previstas `GET /api/frota/agenda` (`src/frota/routes.js:113`; `agenda` store.js:469). Quadro kanban de reservas: não (kanban só no funil do CRM, `public/app.js:4376`) | Não | Baixo |
| Relatórios (p.18) | Relatórios com filtros, PDF/Excel | Parcial | Indicadores de ocupação e funil (`src/bi.js:1-30`) no hub com CSV/XLSX/PDF. Relatório de reservas específico: não confirmado | Não | Baixo |

Lacunas principais: reserva por placa, origens comerciais, impressão/e-mail da reserva, kanban de entregas/devoluções, fatura
antecipada como ação. Dados a migrar: reservas futuras (já suportado: entram como pedido "Aguardando análise", com o valor
antigo nas observações — docs/MIGRACAO.md "Reservas futuras (121)"); pagamentos antecipados já recebidos precisam ser conferidos à mão.

---

### 08 — Multas e Infrações (20 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Parâmetros de multas na Empresa (p.3) | Natureza de gasto/receita de multas, tipo de documento, "gerar pagamento", categoria de órgão autuador, taxas e descontos | Falta | Não há parâmetros financeiros de multa; `fleet_fines` não gera lançamento (`src/frota/multas.js:147-188`) | Dono: definir se a locadora paga e repassa | Médio |
| Fornecedor com categoria Órgão Autuador (p.4) | Órgão autuador como fornecedor | Parcial | Órgão é texto na multa (`fleet_fines.organ`, `src/frota/multas.js:20`); fornecedor tem categorias livres (`suppliers.categories`, `src/portal/store.js:37`) | Não | Baixo |
| Cliente — taxa/valor e desconto padrão na cobrança de multas (p.5) | Taxa administrativa e % de desconto por cliente | Falta | Valor a cobrar é manual por multa (`charged_cents`, multas.js:32) | Dono: política de taxa administrativa | Médio |
| Cadastro da multa — placa, data/hora, Pesquisar Infrator (p.6) | Localiza contrato e carrega contrato/condutor | Coberto | `POST /api/frota/multas`, `GET /api/frota/multas/quem` (`src/frota/routes.js:151-167`; `whoHadIt` multas.js:67) | Não | Baixo |
| AIT, órgão autuador, infração, município (p.7) | Dados do auto; tabela de infrações | Parcial | `ait`, `organ`, `code`, `description`, `place`, `points`, `amount_cents`, prazos (`src/frota/multas.js:15-40`). Tabela de infrações (código → valor/pontos) e município cadastrado: não | Não | Baixo |
| Aba Financeiro (p.8) | Pago pelo cliente, % desconto, taxa administrativa, gera contas a pagar | Parcial | Repasse `charge` (a definir/cobrar/cobrada/cliente pagou/não cobrar), `charged_cents`, `paid_at` (multas.js:31-34, 51). Sem conta a pagar automática nem taxa administrativa | Não | Médio |
| Recurso/Cancelamento (p.9) | Data de entrada, prazo, data limite, situação (em julgamento/deferido/indeferido) | Parcial | Situação "Em recurso" (`FINE_STATUS`, multas.js:42-50); defesa com modelo do Jurídico `POST /multas/:id/defesa` (`src/ligacoes.js:566`, `fleet_fine_legal_docs` :76-84). Datas e resultado do recurso: não | Não | Baixo |
| Histórico Financeiro (p.10) | Pagamento, recebimento e faturamento da multa | Parcial | Multa a cobrar aparece na conta do cliente (`src/financeiro.js:385-397`, `source = 'multa'`). Sem vínculo estruturado com contas a pagar/fatura | Não | Médio |
| Anexos (p.11) | Documentos da multa | Parcial | Cliente envia CNH do condutor pela solicitação do portal (`POST /multas/:id/avisar`, routes.js:167; docs/MULTAS.md). Anexo do auto na própria multa: não encontrado | Não | Baixo |
| Ações (p.12) | Editar, deletar, consultar, cancelar, imprimir, alterar status | Coberto | `PUT /api/frota/multas/:id` (routes.js:166), situações incl. cancelada/encerrada (multas.js:42-50), texto da multa (`fineText` :190). Não apaga (decisão de projeto) | Não | Baixo |
| Posição Geral (p.13) | Prazos de identificação em 7 dias, pagamentos em 5 dias, multas a faturar | Parcial | Prazo de indicação em até 7 dias no painel e aviso automático (`WARN_DAYS`, multas.js:54; `src/avisos.js:170`); cartão "A cobrar". Pagamentos em 5 dias e "a faturar": não | Não | Baixo |
| Aba Multas no cadastro do veículo (p.14) | Multas da placa | Coberto | `src/frota/store.js:327` (detalhe do veículo) | Não | Baixo |
| Faturar Multas / Medição (p.15) | Fatura multas, gera/aprova/cancela medição | Falta | `src/faturamento.js` não referencia multas | Não | Alto — repasse de multas a clientes PJ por medição não existe |
| Modelos de e-mail e impressão de cartas (p.16) | Modelos de e-mail e carta de multa | Parcial | Modelo de defesa do Jurídico (`src/ligacoes.js:22-24`); mensagem WhatsApp ao cliente (`askCustomer`). Modelos de e-mail/carta de multa: não | Não | Baixo |
| Gerenciador de Multas (p.17) | Colunas visíveis, Info Multas, Excel, vincular órgão ao fornecedor, alterar status | Parcial | Lista com filtros `GET /api/frota/multas?q=&status=&alert=` (routes.js:151); relatório no hub com XLSX. Integração "Info Multas": não | Terceiro: serviço Info Multas (consulta automática de autuações) | Médio — se hoje as multas entram pela integração, passarão a ser lançadas à mão |
| Enviar Carta de Multa (p.18) | Envio por e-mail ao cliente | Parcial | Aviso por WhatsApp + solicitação no portal `POST /api/frota/multas/:id/avisar` (routes.js:167). E-mail: não | Não | Baixo |
| Relatórios (p.19) | Listagem de multas com filtros, PDF/Excel | Coberto | Relatório "Multas de trânsito (infração no período)" no hub, CSV/XLSX/PDF (`src/orcamento.js:729+`, :981) | Não | Baixo |

Lacunas principais: faturamento de multas/medição, contas a pagar automáticas, parâmetros e taxa administrativa, integração
Info Multas, dados do recurso. Dados a migrar: multas (já suportado — `fleet_fines`, duplicado por placa + AIT), situação de
repasse/pagamento, recursos em andamento e anexos (autos digitalizados não são importados).

---

### 09 — Cadastro de Pessoas (15 páginas)
| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Cliente — aba Principal e situação (p.4) | Tipo pessoa, nome, estrangeiro, CPF, RG/órgão, nascimento, sexo, estado civil, IE, telefone, e-mail, nacionalidade, grupo econômico, risco de inadimplência; situação Em curso/Aprovado/Em débito/Bloqueado (bloqueia contrato); "Em débito" automático por atraso; abas endereços, contatos, análise de crédito, configurações fiscais, fatura | Parcial | `customers` (`src/crm/customers.js:26-46`): PF/PJ, nome, doc, e-mail, telefone, nascimento, CNH, representante legal, endereço, estágio; documentos com aprovação (`customer_documents`); restrição interna com motivo e aprovação (`crm_restrictions`, `src/crm/relacionamento.js:41-53`) — mas **só avisa** na emissão do contrato (`src/contracts/store.js:576`). RG, IE, estado civil, grupo econômico, análise de crédito e "em débito" automático: não encontrados | Não | Alto — bloqueio de inadimplentes não trava contrato; campos sem destino viram observação |
| Motivo de bloqueio (p.5) | Cadastro de motivos | Parcial | `crm_restrictions.category` e `reason` (texto), `POST /api/crm/customers/:id/restricoes` (`src/crm/routes.js:88`) | Não | Baixo |
| Categorias do cliente (p.6) | A, B, C, avalista, fiador, locatário… | Parcial | Segmentos (`src/crm/segmentos.js`; rotas `src/crm/routes.js:63-69`) e classificação interna/score (`src/crm/relacionamento.js:1-10`). Categoria fixa no cadastro: não | Não | Baixo |
| Tarifas Acordo (p.7) | Tarifa personalizada por cliente (RAC) | Falta | Preço só por categoria/modelo/temporada/cupom (`price_rules` por `category_id`, `src/precificacao.js:42-54`; cupons `src/marketing.js:20`) | Dono: tabela de acordos | Alto — clientes corporativos com preço combinado |
| Gerar Fornecedor / Gerar Condutor a partir do cliente (p.8) | Cria fornecedor/condutor com os dados do cliente | Parcial | Condutores do cliente `POST /api/crm/customers/:id/drivers` (`src/crm/routes.js:114`). Gerar fornecedor a partir do cliente: não | Não | Baixo |
| Condutores — documentação/CNH (p.9) | Dados da CNH obrigatórios | Coberto | `customer_drivers` (nome, CPF, CNH, categoria, validade — `src/crm/customers.js:57-63`); alerta de CNH vencendo no contrato (`src/contracts/store.js:572`) | Não | Baixo |
| Condutor avulso, ações e Gerar Cliente (p.10) | Condutor sem ser cliente; editar, deletar, consultar, gerar cliente | Parcial | Condutor é sempre ligado a um cliente (`customer_drivers.customer_id`); editar `PUT /customers/:id/drivers/:did` (routes.js:115). Condutor avulso e "gerar cliente": não | Não | Baixo |
| Vendedores (p.11) | Canal de venda, clientes, carteira de contratos e de seminovos | Parcial | Responsável do cliente/oportunidade (`customers.owner_id`, `opportunities.owner_id`, customers.js:39,79) e metas/funil por vendedor (`src/bi.js:5,12`). Canal de venda e carteira de seminovos: não | Não | Baixo |
| Fornecedores (p.12) | PF/PJ, configurações fiscais, editar/deletar/consultar/gerar cliente | Parcial | `suppliers` (CNPJ, nome, contato, categorias, status — `src/portal/store.js:32-45`); entra pelo portal/importação (`src/portal/importar.js:165`), edição `PUT /api/portal/suppliers/:id` (`src/portal/routes.js:404`). Botão "Novo" da equipe, configuração fiscal e fornecedor PF: não confirmados | Não | Médio |
| Tabelas auxiliares (p.13) | Cadastros auxiliares de pessoas | Não confirmado | Sem tela equivalente única identificada | Não | Baixo |
| Relatórios de pessoas (p.14) | Filtros; PDF ou Excel | Parcial | CSV de clientes do segmento `GET /api/crm/segmentos/:id/clientes.csv` (routes.js:69); indicadores de clientes no BI (`src/bi.js:7`). Relatório de pessoas em PDF: não confirmado | Não | Baixo |

Lacunas principais: bloqueio efetivo por inadimplência/situação, tarifas por cliente, campos cadastrais (RG, IE, grupo
econômico, crédito), fornecedores cadastrados pela equipe com dados fiscais. Dados a migrar: clientes PF/PJ (já suportado,
duplicado por CPF/CNPJ), condutores com CNH (não há entidade "condutores" na migração — cabe na observação), fornecedores
(não há entidade "fornecedores" no importador genérico; existe importação própria do portal), situações de bloqueio/débito,
tarifas acordadas, documentos digitalizados.

---

## Totais (manuais 01 a 09)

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

## As 5 lacunas mais graves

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

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Documentos financeiros (p.3) | Tipos: medição, fatura, recibo, nota de débito, duplicatas, promissórias, recibo avulso | Parcial | Fatura, recibo e NF registrada: src/faturamento.js:1311-1338 (GET/POST /faturas, /faturas/:id/recibos, /faturas/:id/notas). Medição, nota de débito, duplicata e promissória: não achadas | Não | Médio: documentos sem equivalente (ND, duplicata) precisam de um destino definido |
| Considerações / cadastro do cliente, aba Fatura (p.4-5, 15) | Tipo de fatura (diversos, combustível, multa), fatura de despesa, "Gerar Medição" sim/não, aprovação prévia de OS | Falta | grep "medição" só acha contratos públicos (src/licitacoes/tender.js:542) | Não | Médio: essa configuração por cliente se perde |
| Faturar Contrato RAC (p.6-7) | Filtrar contratos encerrados, faturar, status "Faturado" | Coberto | Fechamento da locação gera a conta a receber (src/rent/fechamento.js:253; POST /api/rent/reservas/:id/fechamento, src/rent/routes.js:82), e a fatura é emitida sobre essa cobrança (src/faturamento.js:513-516, 616-623) | Não | Baixo |
| Faturar Contrato Master: Calcular / Fechar / Faturar / Histórico Fleet (p.8-12) | Itens pendentes por período, fechar, faturar, renovar o contratinho | Falta | Não há contrato master nem faturamento periódico por placa. Renovação só como pedido novo (src/contracts/renovacao.js:7-12) | Não | Alto: é a receita recorrente de Fleet/terceirização |
| Confirmar Faturamento (modal, p.11) | Data de emissão, vencimento base, forma de pagamento, parcelas, intervalo, regra de fim de semana (antecipar/postergar/manter) | Parcial | Emissão e um único vencimento (src/faturamento.js:489-491). Parcelas, intervalo e regra de fim de semana: não achados | Não | Alto: faturas parceladas não têm como ser representadas |
| Opções do faturamento (p.11) | Agrupar por cliente, gerar boleto, imprimir faturas/demonstrativo, empresa de faturamento, identificar NFS-e | Parcial | Empresa (CNPJ) emissora: src/faturamento.js:468. Imprimir: GET /faturas/:id/imprimir (l.1314). Boleto/Pix: POST /api/pagamentos/faturas/:id/cobrancas (src/pagamentos/index.js:451). Agrupar por cliente: não achado. NFS-e: bloqueada | Sim: P-05 (conta no gateway) e P-11 (certificado/prefeitura) | Alto: sem NFS-e e sem boleto em produção |
| Desconto antes e durante o faturamento (p.13-14) | Desconto por item (combustível, km excedente, proteção, serviços, taxas, período), reautenticação, "Origem do Desconto", utilizar crédito | Parcial | Um desconto por fatura (src/faturamento.js:481-488). Mudar valor sugerido no fechamento exige justificativa (src/rent/fechamento.js:16-17). Sem reautenticação, sem desconto por item e sem crédito | Não | Médio: a trilha de auditoria do desconto muda |
| Medição do contrato master: gerar, imprimir, exportar, aprovar/reprovar, e-mail (p.15-18) | Documento prévio para o cliente aprovar antes da fatura | Falta | Medição só em contratos públicos (gov_measurements, src/licitacoes/tender.js:542-592) | Não | Alto: clientes que exigem medição ficam sem fluxo |
| Faturar Multas + medição de multas (p.19-23) | Filtrar multas a cobrar, faturar, histórico financeiro/recebimento | Parcial | Controle de repasse da multa (charge: cobrar/cobrada/recebida), src/frota/multas.js:32, 52. Não gera fatura nem medição | Não | Médio: o histórico de multas faturadas precisa ser importado (o importador tem "multas", src/migracao.js:353) |
| Faturar Ordens de Serviço, itens reembolsáveis (p.24-28) | Item reembolsável da OS → "Liberar para Faturamento" → fatura, aba Faturas da OS | Falta | grep "reembols/repasse/cobrar" em src/frota/ordens.js: nada. A OS gera só conta a pagar (src/frota/ordens.js:62) | Não | Médio: perde-se receita de reembolso |
| Faturar Sinistro + medição (p.29-33) | Faturar o sinistro para cliente ou terceiro | Parcial | "Cobrar cliente" cria conta a receber: POST /api/sinistros/sinistros/:id/cobrar (src/frota/sinistros.js:931). Sem terceiro e sem medição | Não | Médio |
| Gerenciador de Faturas (p.34-37) | PDF, Excel, e-mail, boleto, cancelar, consolidar/desconsolidar, filtros enviado/consolidado/usuário | Parcial | Imprimir, cancelar, pagar, estornar baixa, enviar (WhatsApp/e-mail), revogar link: src/faturamento.js:1314-1321. Consolidar e Excel da lista: não achados | Não | Baixo |
| Listagem das Faturas: ações extras (p.4 do manual 11) | Integrar na API Vindi, alterar empresa, substituir, multa rescisória | Falta | grep "vindi" e "multa rescis": nada | Sim (Vindi, se for usada) | Médio: se houver cobranças recorrentes na Vindi, o vínculo se perde |
| Relatórios financeiros (p.37) | Faturas emitidas por período, comparativo por cliente, cancelamento de medição, relatório de medição | Parcial | Relatórios "Faturamento por período" e "por CNPJ e mês": src/orcamento.js:749, 759 (CSV/XLSX). Comparativo por cliente e medição: não achados | Não | Baixo |

Principais lacunas: falta o contrato master/Fleet com medição e ciclo de faturamento periódico. A fatura também não tem parcelas, regra de dia útil nem faturamento em lote. Boleto e NFS-e dependem de P-05 e P-11. Dados a migrar: faturas e recibos (o importador tem "faturas" e "recibos", src/migracao.js:288, 304), o último número por CNPJ (P-04), as faturas em aberto com vencimento e os históricos de multas e sinistros faturados.

### 11-Faturar_Contrato_Rac (13 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Faturamento antecipado: Faturas > Novo > vincular contrato RAC (p.4) | Fatura avulsa ou antecipada; abas Principal, Valores, Impostos, Formas de Pagamento, Corpo, Recebimentos, Contratos | Parcial | POST /api/faturamento/faturas com nº do contrato (src/faturamento.js:453-459, 497, 526-529). Sem aba de impostos e sem "Corpo da fatura" separado | Não | Médio |
| Formas de pagamento = valores (p.5) | Forma, administradora do cartão, nº, código de pré-autorização, parcelas, intervalo; só salva se a soma bater | Parcial | Forma registrada na baixa/recibo (POST /faturas/:id/pagar, src/faturamento.js:1316). Pré-autorização de cartão só na caução (src/frota/caucao.js:1-12). Sem parcelas na fatura | Sim: P-05 para cartão/gateway | Médio |
| Incluir desconto, "Tipo Valor Fatura" (p.6) | Linha de desconto que abate o total | Coberto | Campo de desconto validado contra o subtotal (src/faturamento.js:481-488) | Não | Baixo |
| Adiantamento deduzido automaticamente do contrato (p.7) | O resumo da locação mostra o adiantamento e o total líquido | Não confirmado | O fechamento (src/rent/fechamento.js) monta cobranças e créditos, mas não achei leitura de fatura antecipada para abater | Não | Alto: há risco de cobrar duas vezes contratos com adiantamento em aberto no corte |
| Aba Faturas do contrato, meio "Antecipada" (p.8) | Lista as faturas do contrato | Não confirmado | A fatura guarda contract_id/contract_number (src/faturamento.js:526-529); não confirmei uma aba no contrato que as liste | Não | Baixo |
| Devolução do veículo: Entradas e Saídas (p.9) | Status anterior/novo, data e hora, hodômetro, combustível | Coberto | POST /api/frota/usos/:id/devolucao (src/frota/routes.js:100); status do carro em src/frota/store.js:57 | Não | Baixo |
| Encerrar contrato (p.10) | Encerramento com adicionais, descontos e pagamento | Coberto | Fechamento: diárias extras, km excedente, combustível, avarias, lavagem, taxa de entrega e crédito de devolução antecipada (src/rent/fechamento.js:108-185); simular e confirmar em src/rent/routes.js:81-82 | Não | Baixo |
| Faturar Contrato RAC e aba Faturas (p.11-12) | Gera a fatura do contrato encerrado | Coberto | A fatura liga-se à cobrança do fechamento sem duplicar (src/faturamento.js:513-516) | Não | Baixo |

Principais lacunas: não está comprovado que o adiantamento já faturado é abatido no encerramento, e a fatura não tem parcelas. Dados a migrar: contratos RAC abertos (o importador tem "contratos", src/migracao.js:274), faturas antecipadas em aberto e saldos de caução.

### 12-Tarifas_Rac (10 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Tarifa, aba Principal (p.3) | Descrição, identificador, km livre, ativa (várias tarifas nomeadas) | Parcial | Uma tabela de preços por categoria (vehicle_categories, src/lion/catalog.js:25-33). Não há várias tarifas nomeadas por canal/cliente | Não | Médio: tarifas especiais por cliente não têm onde ficar |
| Grupos / Valores (p.4, 7) | Empresa, grupo, faixa de dias, tipo de cobrança (diária/período/extra), valor, hora extra, franquia km, valor do km rodado | Parcial | Diária e km excedente por categoria (catalog.js:31-32). Pacotes de km (src/lion/pricing.js:17-23). Desconto progressivo (pricing.js:33-36). Tarifa semanal/mensal opcional (pricing.js:143). Rota PUT /api/lion/categories/:id (src/lion/routes.js:48). Hora extra: não há (o atraso vira diária extra, src/rent/fechamento.js:108) | Não | Médio: a regra de hora extra muda o valor cobrado |
| Adicionais (p.5) | Serviço, quantidade, valor, percentual, ajustável | Parcial | fee_types (src/lion/catalog.js:67); PUT /api/lion/fees/:code (src/lion/routes.js:58). "Ajustável" e percentual por tarifa: não confirmados | Não | Baixo |
| Períodos com condições especiais (p.6) | Datas, ocorrência, acréscimo/desconto em %, incidir na hora extra | Parcial | price_seasons (src/precificacao.js:62-73); rotas /api/precificacao/temporadas (l.695-697). A aplicação na cotação é opção desligada por padrão (src/lion/catalog.js:120) | Não | Baixo |
| Ações e Gerenciador de Tarifas, "Alterar Tarifa Base" (p.8-9) | Reajuste em lote por % ou valor, desconto ou acréscimo | Parcial | Precificação sugere e uma pessoa aprova, com histórico (src/precificacao.js:1-6, price_history l.92). Reajuste em lote por %: não achado | Não | Baixo |

Principais lacunas: falta tarifa nomeada por cliente/canal, hora extra e faixa de dias com preço próprio. O importador não tem entidade de tarifas (src/migracao.js:227-387). Dados a migrar: as tabelas de tarifa e os adicionais, cadastrados à mão e conferidos contra o LOCAVIA.

### 13-Faturar_Contrato_Master (14 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Ações do Faturar Contrato Master (p.3) | Faturar antecipado, calcular, fechar, reabrir, faturar, medição, exportar Excel, conceder desconto | Falta | Não há entidade "contrato master" (grep "master" só acha sqlite_master) | Não | Alto |
| Faturar antecipado sem renovar (p.4-6) | Fatura antecipada do contratinho; adiantamento no resumo | Falta | Só existe fatura avulsa com nº de contrato (src/faturamento.js:453-459), sem vínculo a contratinho/placa | Não | Alto |
| Renovação do período, contratinho (p.7-8) | Calcular → Fechar → Faturar; período faturado e novo período aberto | Falta | A renovação existe só como pedido novo com aprovação (src/contracts/renovacao.js:7-12; POST /api/contracts/:id/renovar, src/contracts/routes.js:138). Não há ciclo mensal automático | Não | Alto: as mensalidades da frota terceirizada não seriam geradas |
| Devolução da placa: Movimentar → Encerrar → Faturar → Encerrado (p.9-12) | Devolução de uma placa do master, com adicionais/descontos, e encerramento | Parcial | Devolução (src/frota/routes.js:100) e fechamento por reserva (src/rent/routes.js:82) existem, sem um master que agrupe placas | Não | Alto |
| Configuração, aba Faturamento do master (p.13) | Parâmetros de faturamento do contrato | Falta | Não achado | Não | Médio |

Principais lacunas: todo o modelo de Contrato Master com contratinhos por placa, faturamento periódico e medição. Dados a migrar: os contratos master ativos, as placas vinculadas, o período corrente de cada contratinho e os adiantamentos. O importador não tem essa entidade.

### 14-Nota_Fiscal_de_Entrada (16 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Cabeçalho da NF de entrada (p.6) | Empresa; datas de entrada, emissão, escrituração e vencimento; nº, série, fornecedor, modelo/espécie, chave de acesso, produto/serviço, frete CIF/FOB, cancelada | Parcial | O recebimento do pedido guarda o nº da NF (src/compras.js:1162-1174). A leitura do XML NF-e traz nº, série, data, emitente, total e itens (src/compras.js:1271-1289; POST /api/compras/nfe-xml l.1554). Escrituração, chave, frete e modelo: não achados | Sim: P-11 (consulta SEFAZ exige certificado) | Médio |
| Itens: avulso ou da Ordem de Compra, com quantidade; Registrar NF pelo Gerenciador (p.7-8, 14) | Importa os itens do pedido de compra | Coberto | Recebimento total/parcial do pedido: POST /api/compras/pedidos/:id/receber (src/compras.js:1538); dá entrada no estoque | Não | Baixo |
| Impostos da nota (p.9) | ICMS, PIS, IPI, CSLL, COFINS, IR, ISS: base, valor, retido | Parcial | Retenções em notas de serviços tomados (IRRF, PIS/COFINS/CSLL, INSS, ISS): src/fiscal-retencoes.js:1-20, /api/fiscal/retencoes. ICMS/IPI de produto: não achados | Sim: alíquotas e regras vêm do contador (P-11) | Médio |
| Impostos por item, natureza da operação/CFOP (p.10) | Incidência/retenção, alíquota, base e CFOP por item | Falta | grep "cfop" e "natureza da opera": nada | Sim: contador | Médio: o dado fiscal histórico não teria onde ficar |
| Formas de pagamento / Gerar pagamento (p.11, 13) | Contas a pagar com parcelas, intervalo, fixar dia | Parcial | Uma conta a pagar em aberto no recebimento (src/compras.js:1190-1197). Sem parcelas | Não | Médio |
| Anexos (p.11) | Anexar a NF/XML | Coberto | POST /api/compras/pedidos/:id/anexos, tipos nota/xml (src/compras.js:134, 1546) | Não | Baixo |
| Relatório de NF de entrada: PDF, Excel, Excel Contábil (p.15) | Listagem das notas | Parcial | Relatório "Compras do período" CSV/XLSX (src/orcamento.js:850). Relatório de NF e layout contábil: não achados | Sim: layout do contador | Baixo |

Principais lacunas: falta uma NF de entrada como documento próprio, com impostos por item, CFOP/natureza e parcelas no contas a pagar, e não há integração com a SEFAZ (P-11). O importador tem "contas_pagar" (src/migracao.js:336), mas não tem NF de entrada. Dados a migrar: contas a pagar em aberto e, se o contador exigir, o histórico de NFs, como anexo ou planilha.

### 15-Desmobilizacao (20 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Configuração: "Tipo Documento Venda Veículo" (p.3) | Documento usado na venda | Falta | A SAL declara que não emite NF nem lançamento na venda (src/frota/desmobilizacao.js:16-17) | Sim: contador (NF de venda de ativo) | Médio |
| Valor previsto de venda (p.4) | Valor previsto na aba Venda do veículo | Coberto | asking_cents (src/frota/desmobilizacao.js:44); valor de mercado com fonte: PUT /api/frota/veiculos/:id/valor-mercado (l.566) | Não | Baixo |
| Autorização de saída, motivo "Preparação Venda" / status (p.5, 14) | Muda o status do veículo para venda | Falta | Os status da frota não têm "à venda/preparação" (src/frota/store.js:57) | Não | Baixo |
| Cadastro da desmobilização (p.6) | Nº, situação, tipo de venda, desconto técnico, loja destino, aprovação seminovos | Parcial | fleet_disposals com status e motivo (src/frota/desmobilizacao.js:35-44); rotas GET/POST /api/frota/desmobilizacao (l.569-571). Loja destino e aprovação: não achados | Não | Médio |
| Desconto técnico (p.6) | Abatimento técnico no valor | Falta | Não achado | Não | Baixo |
| Equipamentos / itens de checagem (p.7) | Conferência de equipamentos, pendência de multas, remoção de equipamentos, restrição de vendas | Parcial | Só impede concluir com OS em execução (src/frota/desmobilizacao.js:420-421). Checklist e pendência de multas: não achados | Não | Médio |
| Requisições/OS, sinistros, histórico de manutenções (p.8) | Custos de preparação vinculados | Parcial | TCO com custos de operação: GET /api/frota/veiculos/:id/tco (src/frota/desmobilizacao.js:561). Vincular OS à desmobilização: não achado | Não | Baixo |
| Histórico / observações / anexos (p.8) | Registro e arquivos | Parcial | fleet_disposal_log (src/frota/desmobilizacao.js:63). Anexos: não confirmados | Não | Baixo |
| Ações: concluir, deletar, consultar, reabrir (p.9) | Concluir passa o status a "Venda" | Parcial | Concluir e cancelar: l.575-576. Reabrir: não achado | Não | Baixo |
| Ficha de venda (Seminovos) e Aprovar (p.10-11, 15-16) | Veículos, pessoas, formas de pagamento, natureza da receita, mídia; aprovar → "Vendido" | Parcial | Propostas, aceite e conclusão gravam comprador, valor e data, e deixam o carro "Vendido" (src/frota/desmobilizacao.js:573-575, 426-434). Formas de pagamento, natureza e mídia: não achadas | Não | Médio |
| Recebimento automático em Contas a Receber (p.12, 17) | Lança a venda no financeiro | Falta | "Nenhum lançamento financeiro... é feito pelo sistema" (src/frota/desmobilizacao.js:16) | Não | Alto: vendas a prazo em aberto sem cobrança |
| Relatórios de seminovos e Posição da Frota (p.18-19) | Comissão de vendas, disponíveis para venda, vendidos, mídia; posição por status | Parcial | Lista de desmobilizações por status (l.569) e relatórios de frota (src/orcamento.js:821, 831). Comissão e mídia: não achados | Não | Baixo |

Principais lacunas: a venda não gera conta a receber nem documento fiscal, e faltam checklist de pré-venda, desconto técnico e status "à venda". O importador não tem entidade de desmobilização/venda; tem "veiculos" (src/migracao.js:252). Dados a migrar: veículos em processo de venda, vendas a receber, data e valor de venda dos já vendidos (sale_date/sale_cents).

### 16-Sinistros (18 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Tipos de sinistro (p.3) | Cadastro com marcas Roubo / Sinistro / Perda Total, que movimentam o veículo | Parcial | Tipos fixos no código (src/frota/sinistros.js:120); roubo/furto imobiliza o carro (l.16). Sem cadastro de tipos nem marca de perda total | Não | Baixo |
| Sinistro, aba Principal (p.4) | Empresa, usuário interno, cliente, data/hora, nº do BO, situação, seguradora, tipo, placa | Coberto | fleet_claims (src/frota/sinistros.js:69-97); POST/PUT /api/sinistros/sinistros (l.926-928) | Não | Baixo |
| Dados do sinistro (p.5) | Local estruturado, descrição, houve vítima, vítima fatal, declaração de culpa; condutor (CNH, órgão, validade, endereço) | Parcial | place (texto), description, driver_name, driver_doc (l.78-83). Vítima, culpa e CNH: não achados | Não | Médio: campos jurídicos relevantes se perdem |
| Terceiros (p.6) | Seguro e apólice do terceiro, placa, modelo, tipo de pessoa, documentos | Parcial | third_parties [{name, doc, phone, plate, vehicle, insurer, notes}] (l.86). Apólice e RG: não achados | Não | Baixo |
| Testemunhas (p.7) | Nome e contato das testemunhas | Falta | grep "testemunh": nada | Não | Médio |
| Faturamento do sinistro (p.8, 13-15) | Faturar em nome do cliente ou de terceiro; valor; faturado | Parcial | Cobrar cliente → conta a receber (POST .../sinistros/:id/cobrar, l.931; charge_fin_entry_id l.89). Terceiro: não | Não | Médio |
| Acompanhamento do processo / anexos (p.9) | Histórico de negociações e arquivos | Coberto | fleet_insurance_events (l.109); situação e decisão (l.929-930); anexos cifrados (l.936-937) | Não | Baixo |
| Movimentações do veículo / OS (p.10) | Status do carro e ordens de serviço ligadas | Coberto | Imobilizar/liberar carro (l.933-934); abrir OS de sinistro (l.935) | Não | Baixo |
| Ações: editar, deletar, consultar, fechar, reabrir, cancelar, gerar OS, imprimir (p.11) | Ciclo do sinistro | Parcial | Encerrar e cancelar (FLOW l.128-135; l.932). Reabrir após encerrado: não há. Imprimir: não confirmado | Não | Baixo |
| Relatório "Listagem de Sinistros" PDF/Excel (p.12) | Exportação | Coberto | Relatório "Sinistros ocorridos no período", CSV/XLSX (src/orcamento.js:859; cabeçalho l.21) | Não | Baixo |
| Recuperar veículo roubado/sinistrado (p.16-17) | Pede fornecedor e muda o status para Manutenção | Parcial | "Liberar carro" volta ao status anterior (l.934); OS manual (l.935). Não pede fornecedor nem põe em manutenção automaticamente | Não | Baixo |

Principais lacunas: testemunhas, vítima/culpa, faturamento para terceiro, tipos configuráveis e reabertura. O importador não tem entidade de sinistros (src/migracao.js:227-387). Dados a migrar: sinistros abertos com BO, terceiros, valores, anexos e status do carro. Sem isso, os processos em andamento com a seguradora perdem o histórico.

---

## Totais (65 telas/etapas)

| Situação | Qtde |
|---|---|
| Coberto | 13 |
| Parcial | 36 |
| Falta | 14 |
| Não confirmado | 2 |

Por manual (C/P/F/NC): 10-Faturamento 1/10/4/0 · 11-RAC 4/2/0/2 · 12-Tarifas 0/5/0/0 · 13-Master 0/1/4/0 · 14-NF Entrada 2/4/1/0 · 15-Desmobilização 1/7/4/0 · 16-Sinistros 5/5/1/0.

## As 5 lacunas mais graves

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

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Pré-requisitos (p.3) | Cliente, veículo disponível, itens adicionais e tarifas cadastrados | Coberto | CRM `src/crm/customers.js`; frota `src/frota/store.js:15`; catálogo/taxas `src/lion/catalog.js:25-75` | Dono (preços) | Médio — cadastros precisam ser importados/conferidos |
| Listagem dos contratos / Novo / "Com reserva" (p.4) | Contrato de balcão com ou sem reserva; empresa, situação, categoria, "RAC renovação", cliente | Parcial | Contrato só nasce de reserva **aprovada** (`src/contracts/store.js:3-7`, `POST /api/contracts` em `src/contracts/routes.js:91`); não há contrato direto "sem reserva" | — | Alto — fluxo de balcão muda (exige pedido + aprovação humana); contratos abertos migram só como histórico |
| Retirada / Devolução (p.5) | Data/hora início e fim, local e complemento de retirada/devolução, previsão de diárias | Coberto | `reservation_requests.start_at/end_at` (`src/lion/reservations.js:110-113`); local/endereço/horário (`:118-125`, migração 074) | — | Baixo |
| Selecionar veículo por grupo/modelo/placa (p.5) | Busca do carro; mostra hodômetro e nível de combustível | Parcial | Reserva é por **categoria**, sem placa (`src/lion/reservations.js:19-22`); a placa entra na saída da Frota (`POST /api/frota/veiculos/:id/saida`, `src/frota/routes.js:87`; `src/frota/checkout.js`) | — | Médio — equipe precisa aprender a ligar a placa na saída |
| "Criar saída do veículo automaticamente ao gravar" (p.6) | Movimentação automática com data/hora do contrato | Parcial | Saída é ato separado e manual, ligada a reserva/contrato (`src/frota/checkout.js:1-20`); combustível em oitavos na vistoria (`src/frota/vistoria.js:24`) | — | Baixo |
| Tarifa (p.6) | Identificador, descrição, tipo de cobrança, valor, desconto R$/%, km rodado, franquia, origem do desconto | Parcial | Diária por categoria/modelo, pacotes de km e km livre (`src/lion/catalog.js:25-56`, `src/lion/pricing.js:17-23`); desconto progressivo automático (`src/lion/pricing.js:33`); **desconto manual com origem: não encontrado** | Dono (tabela de preços, P-31) | Médio — tarifas nomeadas por faixa de dias não têm par direto |
| Resumo da locação (p.7) | Cálculo de diárias, média, total | Coberto | Cotação no servidor `POST /api/lion/quote` (`src/lion/routes.js:96`); `quote_json` (`src/lion/reservations.js:62`) | — | Baixo |
| Pessoas e Papéis (p.8) | 1º/2º condutor, avalista, fiador, assegurado | Falta | Busca por "avalista"/"fiador" sem resultado em `src/` | Dono/jurídico | Alto — garantias pessoais dos contratos não têm onde ficar |
| Condutores (p.8) | Vários condutores, marcar o principal | Parcial | `customer_drivers` (`src/crm/customers.js:57`) entram no contrato (`src/contracts/store.js:609-617`); "condutor principal": não confirmado | — | Médio — condutores ficam no cliente, não no contrato |
| Serviços adicionais (p.9) | Serviço, quantidade, valor unitário, cálculo por diária, incluído na tarifa, flexível | Parcial | `fee_types` com valor e "por dia" (`src/lion/catalog.js:67-72`); "incluído na tarifa"/"flexível": falta | Dono (valores) | Baixo |
| Formas de pagamento (p.10) | Cartão (administradora, nº, validade, parcelas, pré-autorização), Pix; tipo Pagamento/Adiantamento/Garantia; várias formas | Parcial | Link de pagamento `POST /api/lion/reservations/:id/checkout` (`src/lion/routes.js:112`); caução/pré-autorização Asaas (`src/frota/caucao.js:2-14`); SAL não guarda dados de cartão (por desenho) | Terceiro (gateway, P-05) | Médio — dados de cartão do LOCAVIA não devem/podem ser migrados |
| Faturas do contrato (p.11) | Lista faturas ligadas ao contrato | Parcial | `invoices.contract_id` (`src/faturamento.js:59`); aba no contrato: não confirmada | — | Médio — faturas antigas só como histórico |
| Observações / Cancelamento (p.11) | Texto livre e motivo de cancelamento | Parcial | Cancelar com motivo `POST /api/contracts/:id/cancel` (`src/contracts/routes.js:137`); observação livre no contrato: não confirmada | — | Baixo |
| Anexos (p.11) | Documentos do contrato | Parcial | Upload do contrato assinado `POST /api/contracts/:id/signed` (`src/contracts/routes.js:129`); documentos no CRM/GED (`/api/ged`, `src/server.js:1079`) | — | Médio — anexos dependem de exportação em lote do LOCAVIA |
| Ações Editar / Deletar / Consultar (p.12) | Alterar ou excluir contrato aberto | Parcial | Texto congelado com SHA-256, não se edita nem apaga (`src/contracts/store.js:7-10`); altera-se por aditivo (`src/contracts/aditivos.js:30-36`) ou cancela e emite outro | — | Baixo (mudança de hábito) |
| Movimentar veículo (p.12) | Registrar saída/entrada | Coberto | `POST /api/frota/veiculos/:id/saida` e `POST /api/frota/usos/:id/devolucao` (`src/frota/routes.js:87,100`) | — | Baixo |
| Substituir placa (p.12) | Trocar o carro do contrato | Coberto | Aditivo "Troca de veículo" (`src/contracts/aditivos.js:31`); uso "substituto" (`src/frota/store.js`, `USE_KINDS`); troca de categoria `/api/rent/reservas/:id/trocas` (`src/rent/routes.js:55-58`) | — | Baixo |
| Imprimir contrato (p.13) | Visualizar/baixar/imprimir | Coberto | `GET /api/contracts/:id/print` (`src/contracts/routes.js:103`) | — | Baixo |
| Enviar e-mail (p.12) | Contrato por e-mail ao cliente | Parcial | Envio por WhatsApp/link de aceite (`src/contracts/routes.js:115-127`); envio por e-mail: não encontrado nas rotas de contrato | Terceiro (SMTP, P-10) | Baixo |
| Atualizar preço do combustível (p.12) | Preço usado no km/combustível | Parcial | Valor por 1/8 de tanque nas Regras de devolução (`/api/rent/regras`, `src/rent/routes.js:64-65`; docs/LOCACOES.md "Regras") | Dono (P-24) | Baixo |
| Inspeção (checklist) (p.12) | Checklist completo do veículo | Coberto | Vistorias com fotos `POST /api/frota/veiculos/:id/vistorias`, checklist (`src/frota/routes.js:128-138`) | — | Médio — fotos antigas só com exportação em lote |
| Integrações (assinatura digital, rastreador, links de parcelamento e de pagamento) (p.4/12) | Ações extras da listagem | Parcial | Aceite eletrônico próprio por link (`src/contracts/store.js:11-14`); gateway Asaas (`src/pagamentos/asaas.js`) | Terceiro (Clicksign P-07, rastreador P-06, gateway P-05) | Médio — integrações atuais do LOCAVIA não migram |
| Renovar / "RAC renovação" (p.4) | Novo período do mesmo contrato | Coberto | `POST /api/contracts/:id/renovar` (`src/contracts/routes.js:138`; `src/contracts/renovacao.js:1-12`), numeração 3218/1 → /2 | Dono (último nº por CNPJ, P-04) | Médio — continuidade da numeração depende do inventário |
| Gerenciador de Tarifas RAC (p.14) | Filtros (empresa, grupo, intervalo, tipo cobrança, condição especial) e "Alterar tarifa base" em lote (desconto/acréscimo, % ou valor) | Parcial | Edição por categoria/modelo (`src/lion/routes.js:48-59`); sugestões de preço com aprovação (`src/precificacao.js:1-6`); reajuste em lote por %/valor: não encontrado | Dono | Médio — faixas de dias/condições especiais não têm par |
| Painel de Contratos RAC (p.15) | Entregas e devoluções de hoje e dos próximos 7 dias, status realizado/pendente/atrasado | Parcial | KPIs retiradas/devoluções hoje (`src/painel-exec.js:83,198-215`); agenda da Frota com devoluções atrasadas (`src/frota/store.js:469-478`); logística (`src/frota/logistica.js:2-10`) | — | Baixo |

Lacunas principais: contrato de balcão sem reserva, Pessoas e Papéis (avalista/fiador), desconto manual com origem, gerenciador de tarifas em lote e integrações (assinatura/links). Dados a migrar: clientes e condutores, frota com hodômetro/combustível atual, tabela de tarifas e serviços adicionais, contratos abertos (hoje só entram como histórico), último número de contrato por CNPJ, anexos e vistorias.

---

### 18 — Ordem de Serviço (25 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Parametrização em Empresas (p.3) | Natureza de receita da OS, tipo de documento OS e OC | Falta | Sem parametrização equivalente em `src/empresas.js` / `src/frota/ordens.js` | Contador (P-18) | Baixo |
| Cadastro de Serviços (p.4-5) | Descrição, grupo de despesas, classificação (consumo, manutenção, imobilizado) | Falta | Itens da OS são texto livre "peça/serviço" (`src/frota/ordens.js:69-78`) | — | Médio — catálogo de serviços do LOCAVIA não tem destino |
| Cadastro de Materiais (p.6) | Descrição, unidade de medida (fracionável), grupo de despesas, estoque mín./máx., vida útil | Parcial | Itens de estoque com unidade, categoria, mínimo e custo médio (`src/compras.js:3-12`, `GET/POST /api/compras/itens` `:1510-1511`); quantidade fracionada (`qty_milli`, `src/frota/ordens.js:73`); máximo e vida útil: não encontrados | — | Médio |
| OS — Principal (p.7) | Nº, data, placa, km abertura/atual, empresa, nº sinistro, tipo Interna/Externa, fornecedor, nº documento, situação, aprovação do cliente, responsável | Parcial | `fleet_work_orders` (`src/frota/ordens.js:39-66`): veículo, km, tipo preventiva/corretiva/sinistro/revisão, oficina, situação; **Interna/Externa, CNPJ emissor e aprovação do cliente: falta** | — | Médio |
| Itens da OS (p.8) | Corretiva/preventiva, material/serviço, grupo de despesa, qtde, valor unitário, desconto, **reembolsável** e valor do reembolso | Parcial | Itens peça/serviço com qtde e valor (`src/frota/ordens.js:69-78`, `PUT /api/manutencao/os/:id/itens` `:593`); desconto e reembolsável: falta | — | Alto — cobrança de avaria ao cliente pela OS some |
| Adicionar item de manutenção preventiva (p.8) | Puxa preventivas do veículo para a OS | Parcial | Ligação inversa: o item do plano é dado como feito com a OS (`src/frota/gestao.js:377-390`) | — | Baixo |
| Financeiro da OS (p.9) | Data de referência/vencimento, forma de pagamento, valor, parcelas, intervalo | Parcial | Conta a pagar opcional na conclusão (`src/frota/ordens.js:12-14`); parcelas: não confirmado | — | Baixo |
| Observações / Anexos / Histórico de contratos / Integrações (p.10) | Notas, fotos/orçamento, vínculo com contrato | Parcial | Anexos cifrados (`src/frota/ordens.js:81-87`, `:601`); histórico (`fleet_work_order_events` `:89`); vínculo OS↔contrato: falta | — | Médio — anexos dependem de exportação |
| Ações da listagem (p.11) | Editar, excluir, consultar, cancelar, fechar, replicar, imprimir, e-mail | Parcial | Cancelar/concluir (`src/frota/ordens.js:599-600`); nada é apagado; replicar, imprimir e e-mail: não encontrados | — | Baixo |
| Imprimir OS e OC gerada automaticamente (p.12) | Toda OS cria uma Ordem de Compra | Falta | OS e pedido de compra são fluxos separados (`src/compras.js:14-20`) | — | Médio |
| Fechar OS (p.13) | Situação "Fechada", nº do documento fiscal, data de referência | Parcial | `POST /api/manutencao/os/:id/concluir` com custo final e nota (`src/frota/ordens.js:59-60,599`); nº do documento fiscal: campo livre | — | Baixo |
| Liberar para faturamento (p.14) | Libera OS com itens reembolsáveis | Falta | Não encontrado | — | Alto — reembolsos de clientes passam a ser manuais |
| Faturar ordens de serviço (p.15) | Gera contas a receber da OS | Falta | Não encontrado (só fatura avulsa em `src/faturamento.js`) | — | Alto |
| Gerenciador de OS (p.16-17) | Cancelar, desfazer cancelamento, fechar, reabrir, liberar, PDF, Excel, dashboard | Parcial | Lista por situação e resumo (`GET /api/manutencao/os`, `/resumo`, `src/frota/ordens.js:587-589`); desfazer/reabrir/exportar: não encontrados | — | Baixo |
| Gerar pagamento da OC (p.18) | Contas a pagar com intervalo entre parcelas | Parcial | Conta a pagar opcional na OS e no recebimento da compra (`src/compras.js:18-20`) | — | Baixo |
| Gerenciador de Ordem de Compra (p.19) | PDF, Excel, gerar pagamento, estorno, registrar NF de entrada | Parcial | Pedidos de compra (`src/compras.js:1526-1538`); estorno de baixa (`src/faturamento.js:15`, `reverseMovement`); NF de entrada eletrônica | Terceiro (certificado, P-11) | Médio |
| Veículo › aba Manutenções (p.20) | Histórico de manutenções da placa | Coberto | `GET /api/frota/veiculos/:id/linha-do-tempo` (`src/frota/gestao.js:4,799`); `fleet_services` (`src/frota/store.js:30`) | — | Médio — histórico migra pela entidade "Manutenções" |
| Posição Geral (p.21) | OS abertas e disponíveis para faturar | Parcial | `GET /api/manutencao/resumo` (`src/frota/ordens.js:587`) | — | Baixo |
| Autorização de saída do veículo (p.22) | Veículo, autorizado por, motivo, fornecedor | Falta | Não encontrado; o carro fica "Em manutenção" ao iniciar a OS (`src/frota/ordens.js:9-10,598`) | — | Baixo |
| Movimentação de saída para manutenção (p.23) | Data/hora, hodômetro, combustível; status "Manutenção" | Parcial | Iniciar execução muda a situação (`src/frota/ordens.js:598`); km/combustível na saída para oficina: não confirmado | — | Baixo |
| Relatórios (p.24) | Relatórios com filtros, PDF e Excel | Não confirmado | Indicador de dias de oficina no BI (`src/bi.js:212`); exportação de OS: não encontrada | — | Baixo |

Lacunas principais: item reembolsável → liberar/faturar OS para o cliente, OS interna × externa, catálogo de serviços, OS gerando OC, autorização de saída. Dados a migrar: OS abertas (o importador só traz "Manutenções" feitas, `src/migracao.js`), cadastro de materiais/estoque e saldos, fornecedores/oficinas, anexos (orçamentos, fotos).

---

### 19 — Locação Terceirização de Frota (Fleet) (23 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Cadastros iniciais (p.3) | Cliente, veículo, adicionais | Coberto | Mesmas evidências do manual 17 | — | Médio |
| Contrato Master — Principal (p.4) | Nº master, empresa, situação, descrição, categoria, proposta, datas, período atual, tipo de vigência (entrega ou assinatura), segmentação | Falta | Não há contrato-mãe B2B; contrato SAL = 1 reserva (`src/contracts/store.js:47-60`). Só existe algo parecido para **órgão público** (`gov_contracts`, `src/licitacoes/store.js:31-45`) | Dono (regras comerciais) | Alto — contratos de frota corporativa não têm onde rodar |
| Rescisão / Reajuste / Dados de renovação / Vendedor (p.5) | Multa rescisória, índice e período de reajuste, renovação Mês cheio / Mensal (pró-rata) / Específico | Parcial | Reajuste por índice em recorrentes (opção desligada, `src/fin-reajuste.js:1-14`); data-base em `gov_contracts` (`src/licitacoes/store.js:38`); regras mês cheio/pró-rata/específico: falta | Dono | Alto — cálculo de ciclos muda |
| Pessoas e Papéis (p.6) | Avalista, fiador, responsável financeiro, 1º condutor | Falta | Não encontrado | Dono/jurídico | Alto |
| Faturamento — Parâmetros (p.7) | Gerar medição, cobrar combustível, km excedente, acumular franquia, km no encerramento, diferença de diária, faturamento antecipado, diária na retirada, faturamento automático | Falta | Medição só em Licitações (`gov_measurements`, `src/licitacoes/store.js:117-127`); km excedente/combustível só no fechamento RAC (`src/rent/routes.js:81-82`) | Dono | Alto |
| Dados do faturamento (p.8) | Tipo pró-rata, tipo de fatura (fatura/recibo/nota de débito), fatura de despesa separada, fatura por veículo, discriminar períodos, dia fixo, nº de dias, 1º vencimento | Parcial | Fatura e recibo por CNPJ (`src/faturamento.js:22-31`); placa na fatura (`:60`); recorrentes com dia de vencimento (`src/fin-rotinas.js:13-17`); **nota de débito: não encontrada** | Contador | Alto |
| Grupo de faturamento (p.9) | Faturar em nome de outro cliente/CNPJ | Não confirmado | Não encontrado vínculo de "pagador" diferente do cliente | — | Médio |
| Itens (p.10-11) | Vários modelos, quantidade, valor período, km, franquia, hora extra, local de retirada, equipamentos; aba Veículos com placas e condutor | Falta | Pedido tem um só `model_id/category_id` (`src/lion/reservations.js:61`) | — | Alto |
| Serviço adicional "flexível" por ciclo (p.12) | Cobrar N vezes ao longo das renovações | Falta | Não encontrado | — | Médio |
| Operações (p.13) | Regras de lavagem, prazo e taxa de reembolso de avarias/indenizações | Falta | Avarias só no fechamento RAC, valor informado à mão (docs/LOCACOES.md, P-30) | Dono/jurídico | Médio |
| Impostos (p.13) | Imposto do contrato, reter imposto | Não confirmado | Retenções só em serviços **tomados** (`src/fiscal-retencoes.js:2-8`) | Contador (P-40) | Médio |
| Formas de pagamento (p.14) | Pagamento ou garantia (caução) | Parcial | Caução manual/cartão (`src/frota/caucao.js:2-14`) | Terceiro (P-05) | Médio |
| Contratos por placas / ativos / observações / histórico / anexos (p.14-15) | Histórico por placa e por contrato | Parcial | Série do contrato `GET /api/contracts/:id/series` (`src/contracts/routes.js:100`); linha do tempo do carro (`src/frota/gestao.js:799`) | — | Médio |
| Ações do master (p.17) | Alterar situação, gerar contratos, imprimir master, e-mail, assinatura digital, 1ª cobrança antecipada | Falta | Não encontrado | Terceiro (assinatura P-07) | Alto |
| Gerar contratos (p.18-20) | Datas do 1º contrato, alongar 1º período, vigência, gerar movimentação, disponibilização/entrega, escolha das placas | Falta | Analogia parcial só na renovação RAC (novo pedido copiado, `src/contracts/renovacao.js:5-12`) | — | Alto |
| Histórico de contratos Fleet e ações (p.21-22) | Contratinhos ligados ao master; cancelar, movimentar, substituir, encerrar, imprimir, e-mail, combustível, checklist | Parcial | Ações equivalentes existem para contrato RAC (contratos, frota, vistoria, fechamento), sem vínculo a um master | — | Alto |

Lacunas principais: todo o modelo Contrato Master → contratinhos por placa/ciclo, parâmetros de faturamento (medição, pró-rata, antecipado, automático), multi-veículo por contrato, nota de débito, pessoas e papéis. Dados a migrar: contratos master ativos com itens/placas/condutores, ciclos vigentes e próximas datas de faturamento, regras de reajuste e índices, garantias/cauções.

---

### 20 — Sistema e Cadastros (15 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Login (p.3) | ID da organização (CNPJ), login, senha, "lembre-se de mim", "esqueci minha senha" | Parcial | Login + verificação em duas etapas (`src/core/twofa.js`); recuperação pelo próprio usuário: não há, o administrador troca (docs/SEGURANCA.md:20) | Terceiro (SMTP, P-10) | Baixo |
| Posição Geral configurável por grupo (p.4) | Visão inicial por grupo de usuário | Coberto | Painel principal por permissão `/api/painel` (`src/server.js:1093`; `src/painel-exec.js:28,83`) | — | Baixo |
| Menu e barra de pesquisa inteligente (p.5) | Navegar por palavra-chave | Coberto | Busca global `/api/busca` (`src/server.js:1094`; `src/busca-global.js`); `public/menu-modulos.js` | — | Baixo |
| Atalho de suporte via WhatsApp (p.5) | Suporte do fornecedor LOCAVIA | Parcial | Ajuda interna `public/ajuda.html`; suporte do fornecedor não se aplica | — | Baixo |
| Alterar senha / Editar perfil / Sair (p.6) | Ações do usuário logado | Coberto | Troca da própria senha com senha atual, encerra outras sessões (docs/SEGURANCA.md:17-22; `PATCH /api/users/:id`); "minhas sessões" (`src/seguranca.js:873-874`) | — | Baixo |
| Organizações (p.7) | Empresa titular do sistema | Coberto | Separação por `companies` (`src/core/tenancy.js`) | — | Baixo |
| Empresas multi-CNPJ (p.8) | Razão, fantasia, CNPJ, IE, IM, logo, endereços, contatos, configurações (e-mail SMTP, horários), integrações, parâmetros | Parcial | Empresas do grupo e unidades (`src/empresas.js:604-630`; docs/EMPRESAS.md); horários (`/api/horas-uteis`, `src/server.js:1096`); **logo por CNPJ: falta** (marca única `src/core/marca.js:2`); SMTP único do sistema (`src/core/mailer.js`) | Dono (P-16) | Médio — dados de cada CNPJ precisam ser recadastrados |
| Grupos de usuários (p.9-10) | Permissões por módulo (consultar/básico/completo), % máximo de desconto, usuários do grupo, copiar grupo | Parcial | Perfis, aplicar perfil e matriz de acesso (`src/seguranca.js:893-899`); % máximo de desconto **por grupo: falta** (só global, `src/lion/catalog.js:102`) | Dono (P-26) | Médio — permissões precisam ser remapeadas |
| Regionais (p.11) | Áreas de atendimento agrupando cidades | Parcial | Unidades/filiais com funcionários e escopo restrito (`src/empresas.js:620-623`; `src/core/escopo.js`) | Dono | Baixo |
| Usuários (p.12-13) | Dados, login, ativo, acesso simultâneo a empresas, e-mail próprio para envio | Coberto | Empresa ativa (`/api/empresa-ativa`, `src/server.js:1106`); e-mail de cada pessoa (`src/email.js:1-12`) | — | Baixo — usuários são recriados (senhas não migram) |
| Parâmetros de configuração de senhas (p.14) | Mín./máx. caracteres, especiais, números, maiúsculas/minúsculas, expiração, alerta, não repetir anteriores | Parcial | Só tamanho mínimo, bloqueio por tentativas e inatividade (`PUT /api/seguranca/politica`, `src/seguranca.js:883`; docs/SEGURANCA.md:32-45); sem expiração por decisão | Dono | Baixo |
| Relatórios do sistema (p.7) | Relatórios de segurança/acesso | Parcial | Exportar auditoria e matriz (`src/seguranca.js:899-908`) | — | Baixo |

Lacunas principais: logo e SMTP por CNPJ, % de desconto por grupo, regras de senha mais detalhadas, recuperação de senha pelo próprio usuário. Dados a migrar: CNPJs com IE/IM/endereços, usuários e seus grupos (senhas não migram), unidades/regionais.

---

### 21 — Plano de Manutenção (13 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Cadastro do plano (p.4) | Descrição, ativo, km previsto, periodicidade, tolerâncias km/período, itens (produto/serviço, qtde, grupo de despesa, tipo Troca/Inspeção, valor médio) | Parcial | `fleet_pm_plans` / `fleet_pm_items` com intervalo km/meses e antecedência do aviso (`src/frota/gestao.js:36-56`); rotas `/api/frota/preventiva/planos` (`:774-776`); tipo Troca/Inspeção, valor médio e grupo de despesa: falta | Gestor da frota (P-32) | Médio |
| Vincular plano a modelos (p.5) | Aba Modelos de Veículos | Coberto | Plano por marca/modelo/categoria (`src/frota/gestao.js:40`) ou escolhido no carro (`:94`, `PUT /veiculos/:id/preventiva/plano` `:779`) | — | Baixo |
| Vínculo pela tela Modelos de Veículo (p.6) | Adicionar plano dentro do modelo | Parcial | Vínculo feito no plano ou no carro, não na tela do modelo | — | Baixo |
| Veículo › aba Plano (p.7) | Base = data da compra; km previsto, data prevista, situação por item; vários planos somados | Parcial | `GET /api/frota/veiculos/:id/preventiva` (`src/frota/gestao.js:778`); base = último feito/revisão, sem registro fica "sem base" (`:291-300`); data da compra não é usada como base | — | Médio — sem histórico importado a agenda começa "sem base" |
| Situações (p.7) | Realizado, Desprezado, Pendente, Atrasado | Parcial | Níveis Em dia / Chegando / Vencido / Sem registro (`src/frota/gestao.js:99`); "Desprezado": falta | — | Baixo |
| Posição Geral — vencendo em 7 dias (p.8) | Placa, situação, hodômetro atual/previsto, data prevista | Coberto | `GET /api/frota/preventiva/agenda?days=` (`src/frota/gestao.js:777`) | — | Baixo |
| Gerenciador de planos (p.9) | Gerar OS, desprezar, exportar PDF/Excel | Parcial | "Agendar" e "Registrar feito" (`src/frota/gestao.js:780-781`); gerar OS direto, desprezar e exportar: não encontrados | — | Baixo |
| OS vinculada à preventiva (p.10) | Abrir OS com a preventiva | Parcial | Item dado como feito ligado à OS concluída (`src/frota/gestao.js:389`) | — | Baixo |
| Atualização automática após a OS (p.11) | Marca realizado e gera nova previsão | Coberto | Próximo vencimento recalculado a partir do último feito (`src/frota/gestao.js:291-300`) | — | Baixo |
| Relatório de manutenção preventiva (p.12) | Listagem com filtros, PDF/Excel | Não confirmado | Exportação não encontrada | — | Baixo |
| Notificações (p.13) | Ir para o registro, confirmar leitura | Não confirmado | Pendências do carro existem (`src/frota/gestao.js:638`); módulo com "confirmar leitura": não encontrado | — | Baixo |

Lacunas principais: "desprezar" preventiva, gerar OS a partir do plano, tipo troca/inspeção, base pela data da compra, exportação. Dados a migrar: planos e itens com intervalos, vínculo plano×modelo, último realizado por item/carro (sem isso tudo fica "sem base"), data de compra.

---

### 22 — Cadastros de Ativos: Implementos (8 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Classificação de veículos "Implemento" (p.3) | Tabela de classificações | Falta | Busca por implemento/acoplado/carreta sem resultado no cadastro da frota | — | Baixo/Médio — só pesa se a SAL tiver carretas |
| Veículo › classificação e Histórico do implemento (p.4) | Datas de engate e desengate | Falta | `fleet_vehicles` sem classificação/vínculo (`src/frota/store.js:15-29`) | — | Baixo/Médio |
| Aba Implementos no veículo trator (p.5) | Vincular implementos | Falta | Não encontrado | — | Baixo/Médio |
| Movimentação conjunta automática (p.4/7) | Movimentar o trator movimenta o implemento | Falta | Não encontrado | — | Baixo/Médio |
| Placas dos implementos na fatura/contrato (p.6) | Parâmetro do Contrato Master | Falta | Não encontrado | — | Baixo/Médio |
| Multa atribuída ao implemento (p.3) | Multa na placa do implemento | Parcial | Multas por placa (`src/frota/multas.js`; `/api/frota/multas`, `src/frota/routes.js:151-167`), se o implemento for cadastrado como veículo à parte | — | Baixo |

Lacunas principais: todo o conceito de implemento acoplado. Se a operação atual não usa carretas, o impacto é baixo — **não confirmado** se a SAL tem implementos. Dados a migrar: implementos como veículos, histórico de engates (sem destino).

---

### 23 — Encerrando Contrato RAC (7 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| 1º passo — Movimentação de entrada (p.3) | Data/hora, hodômetro, nível de combustível | Coberto | `POST /api/frota/usos/:id/devolucao` (`src/frota/routes.js:100`); combustível em oitavos na vistoria (`src/frota/vistoria.js:24`) | — | Baixo |
| 2º/3º passo — Encerrar com resumo das cobranças (p.4-5) | Diárias, km excedente, proteções, adicionais, combustível | Coberto | Fechamento `POST /api/rent/reservas/:id/fechamento[/simular]` (`src/rent/routes.js:81-82`; `src/rent/fechamento.js`; docs/LOCACOES.md "Fechamento") | Dono (regras de devolução, P-24) | Médio — sem regras cadastradas as linhas ficam "a informar" |
| Taxa administrativa percentual (p.5) | % sobre adicionais, km, proteções, combustível, hora extra | Falta | `fee_types` só com valor fixo/por dia (`src/lion/catalog.js:67-72`) | Dono | Médio — muda o valor final cobrado |
| Adicionais, descontos, formas de pagamento e observações no encerramento (p.5) | Ajustes antes de confirmar | Parcial | Itens avulsos (cobrança/crédito) e mudança de valor com justificativa (docs/LOCACOES.md:79-83); forma de pagamento no ato: não — gera conta a receber em aberto | — | Baixo |
| Confirmação e status "Fechado" (p.5-6) | Confirma e encerra | Coberto | Linhas congeladas com SHA-256 em `rent_closings` (docs/LOCACOES.md:84-90) | — | Baixo |
| Reabrir (se não faturado) (p.6) | Desfaz o encerramento | Coberto | `POST /api/rent/fechamentos/:id/cancelar` — recusa se a cobrança já foi paga (`src/rent/routes.js:80`; docs/LOCACOES.md:92) | — | Baixo |
| Imprimir / enviar contrato com o fechamento (p.6) | Contrato com dados do encerramento | Não confirmado | Detalhe do fechamento `GET /api/rent/fechamentos/:id` (`src/rent/routes.js:79`); impressão/envio do fechamento: não encontrado | — | Baixo |
| Inspeção pós-devolução (p.6) | Checklist de devolução | Coberto | Vistoria de devolução (`src/frota/routes.js:134-138`) | — | Baixo |
| Pronto para faturar (p.6) | Contrato segue para faturamento | Coberto | Conta a receber em aberto `source = rent_fechamento` (docs/LOCACOES.md:88-89) | — | Médio — contratos encerrados e não faturados no corte precisam de conferência |

Lacunas principais: taxa administrativa em %, forma de pagamento no ato do encerramento, impressão do contrato fechado. Dados a migrar: contratos encerrados ainda não faturados e seus valores apurados.

---

### 24 — Tarifa CaaS (Carro por Assinatura) (8 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Cadastro da tarifa CaaS (p.3) | Modelo, prazo em meses, descrições, ativa | Parcial | Preço semanal/mensal por modelo (`vehicle_models.weekly_cents/monthly_cents`, `src/lion/catalog.js:43`), opção `rent_tarifa_periodo` desligada (docs/LOCACOES.md "Opções"); prazo em meses/assinatura: falta | Dono (P-31) | Alto se houver assinantes ativos — **não confirmado** |
| Aba Valores (p.4) | Tipo de cobrança diária/período/extra, valor período, desconto, hora extra, franquia, valor km rodado, km livre, período específico (dias), portal de assinatura | Parcial | Pacotes de km e km livre (`src/lion/pricing.js:17-23`), km excedente (`src/lion/catalog.js:31`); hora extra, período específico e portal externo: falta | Terceiro (portal de assinatura) | Médio |
| Abas Cores / Equipamentos / Empresas / Adicionais (p.5) | Cor, equipamentos e CNPJ por tarifa | Falta | Cor só no veículo (`src/frota/store.js:19`); equipamentos e CNPJ por tarifa: não encontrados | — | Baixo |
| Listagem e ações (p.6) | Descrição, modelo, prazo, valor período, km rodado, franquia, ativa; editar/deletar/consultar | Parcial | Tabela de preços editável (`src/lion/routes.js:47-59`) | — | Baixo |
| Gerenciador de tarifas CaaS — exportar/importar planilha (p.7) | Edição em massa por planilha | Falta | Importação/exportação da tabela de preços não encontrada | — | Baixo |

Lacunas principais: produto "assinatura" com prazo em meses, hora extra, período específico e integração com portal de assinatura. Dados a migrar: tarifas CaaS ativas e contratos de assinatura (se existirem — não confirmado).

---

### 25 — Contrato de Alienação (13 páginas)

| Tela / etapa do LOCAVIA (pág.) | O que faz / campos principais | SAL: Coberto / Parcial / Falta / Não confirmado | Evidência na SAL (arquivo:linha, rota ou tela) | Depende de dono/terceiros? | Risco na migração (Alto/Médio/Baixo + motivo) |
|---|---|---|---|---|---|
| Configuração no veículo (p.3) | Situação do proprietário "Pendente de alienação", valor da compra | Parcial | Valor e data da compra (`src/frota/rentabilidade.js:29-30`); situação do proprietário: falta | — | Médio |
| Tipo de alienação (p.4) | Descrição (CDC, leasing, empréstimo), natureza de gastos principal e juros, antecipar vencimento de fim de semana, não exigir placa | Falta | Não encontrado (só contas contábeis de financiamento em `src/contabilidade.js:310,327`) | Contador | Médio |
| Contrato de alienação — principal e entrada (p.5) | Empresa, tipo, nº, situação, amortização Price/SAC, entrada (fornecedor, tipo de documento, valor) | Falta | Não encontrado | — | Alto — dívidas da frota sem controle próprio |
| Residual, parcela balão, parcelas e totalizadores (p.6) | Fornecedor, nº de parcelas, início/término, 1º vencimento, forma de pagamento, valor; IOF, juros, financiado bruto/líquido, taxa mensal | Falta | Não encontrado | — | Alto |
| Objetos do contrato (p.7) | Um ou vários veículos (em lote), naturezas principal/juros/IOF/outras | Falta | Não encontrado | — | Médio |
| Simulação de financiamento (p.8) | Tabela de parcelas com juros, amortização, saldo, residual | Falta | Não encontrado | — | Médio |
| Observações / Anexos (p.8) | Contrato original | Parcial | Documento do carro tipo "Alienação / financiamento", arquivo cifrado (`src/frota/gestao.js:102`, `POST /api/frota/veiculos/:id/documentos` `:784`) | — | Baixo |
| Gerar pagamentos / reabrir (p.9) | Gera contas a pagar das parcelas; reabrir apaga lançamentos | Parcial | Lançamento recorrente a pagar cadastrado à mão (`src/fin-rotinas.js:13-17`); custo fixo mensal "parcela do financiamento" no carro (`public/app.js:5441`; `src/frota/rentabilidade.js:31`) | — | Alto — parcelas em aberto precisam ser lançadas uma a uma |
| Listagem de pagamentos (p.10) | Contas a pagar geradas | Coberto | `fin_entries` com `audience = fornecedor` (`src/financeiro.js:24-41`); importação "Contas a pagar" (`src/migracao.js`) | — | Médio |
| Relatórios de contas a pagar (p.11) | Gestão dos pagamentos | Parcial | Financeiro/caixa e aging (`src/caixa.js`, `src/cobranca.js`); relatório específico de endividamento: falta | — | Baixo |
| Veículo › aba Alienação (p.12) | Dados do contrato vinculado | Parcial | Só o documento anexado ao carro (`src/frota/gestao.js:102`) | — | Médio |

Lacunas principais: todo o módulo de Gestão de Endividamento (tipos, contratos Price/SAC, entrada, residual, balão, simulação, geração automática das parcelas). Dados a migrar: contratos de financiamento ativos, cronograma de parcelas em aberto (podem entrar como "Contas a pagar"), credor por veículo, situação de alienação de cada placa.

---

## Totais (116 telas/etapas conferidas)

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

## As 5 lacunas mais graves

1. **Contrato Master Fleet (terceirização B2B)** — não existe contrato-mãe com vários veículos, ciclos/contratinhos por placa, renovação mês cheio/mensal/específico, pró-rata, medição, faturamento antecipado/automático e nota de débito. Medição e pró-rata só existem para órgão público (Licitações). Risco Alto.
2. **Contratos abertos e o contrato de balcão** — contrato SAL só nasce de reserva aprovada (sem contrato "sem reserva") e o importador traz contratos/faturas do LOCAVIA **só como histórico**; contratos em andamento no dia do corte precisam de um plano próprio. Risco Alto.
3. **Cobrança ao cliente pela OS** — falta item "reembolsável", "liberar para faturamento" e "faturar OS"; também faltam OS interna/externa, catálogo de serviços e OS gerando ordem de compra. Risco Alto (receita de avarias passa a depender de lançamento manual).
4. **Gestão de endividamento / alienação** — sem tipos de alienação, contratos Price/SAC, entrada, residual, parcela balão, simulação e geração automática de parcelas; hoje só dá para anexar o documento e lançar recorrentes à mão. Risco Alto.
5. **Pessoas e Papéis (avalista, fiador, responsável financeiro)** — ausente tanto no RAC quanto no Fleet; garantias pessoais e o responsável financeiro dos contratos não têm onde ficar. Risco Alto.

Também relevantes: taxa administrativa percentual no encerramento, desconto por grupo de usuário, tarifas CaaS por prazo e implementos (impacto depende de a SAL usar assinatura/carretas — não confirmado).
