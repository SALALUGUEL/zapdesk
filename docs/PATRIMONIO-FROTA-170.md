# Patrimônio da frota, OS e compras (frente 170)

Paridade com as telas do LOCAVIA dos manuais 25-Contrato de Alienação, 15-Desmobilização, 22-Cadastros de Ativos/Implementos,
18-Ordem de Serviço, 21-Plano de Manutenção, 02-Ordem de Compra, 03-Requisição de Compra, 14-Nota Fiscal de Entrada e 16-Sinistros.

Rotas: `/api/frota-patrimonio/*` (src/frota/p170-routes.js). Tela: botão "Patrimônio" no rail e em Operação (public/patrimonio-170.js).

## Regra de ouro: rascunho + aprovação humana
Nada que gere dinheiro vai direto para o financeiro. Parcelas de alienação, entrada, residual, pagamentos de OS, de OC e de NF de entrada,
venda de veículo (conta a receber) e cobranças de sinistro viram **rascunhos** (`p170_fin_drafts`). Uma pessoa com
`financeiro.aprovar_rascunhos` aprova (cria o lançamento em `fin_entries`, origem `p170_*`) ou descarta. Lion nunca aprova
(`frota.alienacao`, `financeiro.aprovar_rascunhos` e `compras.nf_entrada` estão em HUMAN_ONLY).

## Módulos
| Arquivo | Migração | O que faz |
|---|---|---|
| src/frota/p170-base.js | 170_patrimonio_base | rascunhos financeiros, grupos de despesa, tipos de documento, anexos criptografados, datas/parcelas, Price/SAC, chave NF-e |
| src/frota/alienacao.js | 170_alienacao | tipos e contratos de alienação/financiamento, veículos financiados/garantia, entrada, residual, balões, simulação, geração de parcelas (rascunho), quitação, cancelamento, relatório de dívida |
| src/frota/implementos.js | 170_implementos | classificação do veículo (cavalo, carreta, implemento...), engate/desengate com histórico |
| src/frota/os-170.js | 170_os | OS interna/externa: catálogo de serviços, unidades, itens completos, reembolsáveis (só marca; faturamento é da frente 168), pagamentos, OS → requisição de compra, autorização de saída, replicar, CSV |
| src/frota/plano-170.js | 170_plano | plano de manutenção com km/meses, tolerâncias, itens com quantidade/grupo/tipo/custo médio, modelos de veículo, desprezar preventiva, gerar OS preventiva, agenda CSV |
| src/frota/desmob-170.js | 170_desmobilizacao | desmobilização: tipo de venda, checklist de pré-venda (modelos), descontos técnicos, equipamentos, aprovações, liberação "à venda", reabertura; venda de veículos (itens, pessoas, pagamentos), documento de venda, devolução |
| src/frota/sinistros-170.js | 170_sinistros | tipos de sinistro, local, vítima, condutor, terceiros e testemunhas, BO, seguradora, cobranças (rascunho), reabertura, recuperação de veículo, impressão |
| src/compras-170.js | 170_compras | requisição/OC: tipo, grupo de despesa, contato/condições da cotação, pagamentos da OC, replicar, impressão; naturezas de operação; NF de entrada com itens, impostos por item (ICMS, IPI, PIS, COFINS, CSLL, IR, ISS) e retenções, CFOP, chave de acesso com DV, parcelas (rascunho), importação de XML NF-e local |

## OS achada pelo número ou pela placa (frente 195)
Na aba **🔧 OS · Sinistro · Plano · Compra**, a ordem de serviço é procurada pelo **número da OS** (`OS-00012`, `os 12`
ou `12`) ou pela **placa** do carro (com ou sem traço; pelo menos 3 letras/números). Antes a tela pedia o número interno
do registro. Uma OS encontrada abre direto; várias (a mesma placa) viram uma lista, das mais novas para as mais antigas.
Rota: `GET /api/frota-patrimonio/os-busca?q=` (`searchOs` em `src/frota/os-170.js`; permissão `manutencao.ver`; devolve
só OS de carros da unidade de quem procura; no máximo 20). A dica que mandava "usar a API" saiu da tela: formas de
pagamento e itens completos são lançados na tela da OS, em 🔧 Manutenção. Teste: `test/195-relatorios-escopo.test.js`.

## Alienação: desfazer quitação (frente 182)

Decisão delegada de 22/12/2026 (`docs/DECISOES-2026-12-21.md` § 9, item 5). **Desfazer quitação**
(`POST /api/frota-patrimonio/alienacao/:id/desfazer-quitacao`, botão no contrato quitado): só o administrador, com
motivo, e só enquanto a conta gerada pela quitação não estiver paga. O rascunho da quitação é descartado (ou a conta em
aberto é cancelada no Financeiro), as parcelas que a quitação tinha descartado voltam a rascunho e o contrato volta a
"pagamento gerado" (ou "aberto", se não tem parcelas). Quitação sem valor é recusada (digite 0 se nada foi pago). O
relatório de endividamento mostra também o contrato quitado que ainda tem parcela aberta no Financeiro.

## Relatórios de seminovos e posição da frota (frente 226)

Cinco relatórios no hub do 📊 Orçamento e BI › 📈 Relatórios, grupo Frota (`src/relatorios-226.js`); tela, CSV, Excel e
PDF vêm do próprio hub. Precisam de "Relatórios: ver" e "Frota: ver"; respeitam a empresa e a unidade de quem pede.

| Relatório | O que mostra |
|---|---|
| Seminovos: carros disponíveis para venda | Carros com a desmobilização liberada para venda e ainda não vendidos: dias à venda, preço pedido, descontos técnicos e preço líquido. Retrato de hoje. |
| Seminovos: vendas de veículos do período | Todas as vendas com data no período, em qualquer situação, com vendedor e tipo de mídia. |
| Seminovos: vendas aprovadas por vendedor (base para comissão) | Vendas, carros e valor vendido por vendedor (só aprovadas). |
| Seminovos: vendas aprovadas por tipo de mídia | Vendas, carros e valor vendido por tipo de mídia (só aprovadas). |
| Posição da frota: carros por situação e unidade (hoje) | Quantos carros em cada situação, por unidade, com as placas. |

**Comissão de vendas não é calculada:** não há regra cadastrada (percentual, base, quem recebe) — decisão do dono
(P-186e). Venda que tem carro de outra unidade não entra para quem é restrito às suas unidades.
Testes: `test/226-b-relatorios-faturas.test.js`.

## Limites conhecidos
- CFOP: só formato (4 dígitos). Tabela oficial e regras fiscais: com o contador (P-170-01/02).
- DV da chave NF-e segue o MOC; conferir no portal oficial (P-170-07).
- Situação "à venda" é derivada da desmobilização liberada; desde a frente 171 o status do carro também muda: À venda
  (liberado para venda), Perda total e Roubado (desmobilização por esse motivo ou sinistro de roubo/perda total), e volta
  ao anterior se for cancelado/reaberto (`src/frota/situacao-patrimonial.js`). Carro vendido não é tocado.
- NF-e de venda do ativo e transferência no Detran: fora do sistema (P-170-06).
- Valores absurdos gravados (ex.: milhões de parcelas) são limitados a 360 nos cálculos.
