# Ensaio geral — um mês de locadora simulado (frente 207)

Um mês inteiro (dezembro/2026) de uma locadora fictícia, feito só pelas rotas do sistema, com cada passo dado pela
pessoa que o faria (atendente, gerente comercial, frota, balcão, financeiro e administrador) e, no fim, a conferência:
**os números fecham entre os módulos?** Todos os dados são fictícios (CPF/CNPJ de teste com dígito válido).

## Como rodar

```
TMPDIR=/algum/lugar node scripts/ensaio-mes.mjs [--manter] [--ate=AAAA-MM-DD] [--relatorio=arquivo.md]
```

- Leva alguns minutos: o relógio do servidor é fixo, então o roteiro reinicia o servidor a cada dia simulado (17h de
  Cuiabá) sobre o mesmo banco. `--manter` deixa o banco no lugar; `--relatorio` grava a tabela dos invariantes.
- Termina com código 0 se tudo fecha, 2 se algum invariante não fecha, 1 se o roteiro parou.
- Fica fora do `npm test` e da imagem. A versão enxuta que roda no `npm test` é `test/207-ensaio.test.js`; os defeitos
  achados têm teste em `test/207-a-defeitos.test.js`.

Arquivos: `scripts/ensaio-mes.mjs` (entrada), `ensaio-mes-apoio.mjs` (servidor, pessoas, agenda dos dias, caderno),
`ensaio-mes-cenario.mjs` (empresa, 2 unidades, 12 carros, 15 clientes, 5 pessoas), `ensaio-mes-locacoes.mjs` (26 locações),
`ensaio-mes-operacao.mjs` (Fleet, multas, oficina, compras/estoque, abastecimento, sinistro, régua) e
`ensaio-mes-conferencia.mjs` (fechamento do mês e invariantes).

## O que o mês tem

- 26 locações diárias: caso-base, fim de semana (15%), feriado (25%), Natal (50%), atraso dentro e fora da tolerância,
  km excedente, combustível e lavagem, devolução antecipada, prorrogação, troca de categoria com troca de carro, carro
  substituto por pane, avaria na vistoria, caução em dinheiro, Tarifa Acordo, cancelamento, no-show, cliente
  inadimplente bloqueado e desbloqueado pelo administrador, contrato de balcão, locação aberta na virada do mês,
  fatura cancelada e refeita, fatura substituída, recibo parcial, baixa com juros, reserva feita com 18 dias de antecedência.
- 2 contratos master de Fleet (3 carros) com medição e fatura mensal; 3 multas (RAC, Fleet e carro no pátio); OS
  preventiva (com peças do estoque) e corretiva (orçamento em duas etapas); compra completa (requisição → 2 cotações →
  pedido → recebimento → conta a pagar → pagamento); 3 abastecimentos; 1 sinistro com cobrança de franquia; régua de cobrança.
- Fechamento: Contabilidade gerada e lançada (DRE, balancete), rentabilidade por carro, indicadores do BI, painel da
  Diretoria, conferência de integridade, exportações.

## Invariantes conferidos (resultado da última execução)

| Invariante | Conta | Fecha? | Observação |
|---|---|---|---|
| 1. Total do contrato = soma das linhas da composição do preço | 26 de 26 locações: diárias + acréscimo de calendário + pacote de km − desconto progressivo + proteção + taxas = total aprovado. Ex. locação 2: R$ 495,00 + R$ 49,50 (sáb. e dom. a 15%) + R$ 120,00 − R$ 26,58 + R$ 338,10 + R$ 0,00 = R$ 976,02 | sim |  |
| 1b. Acréscimo de calendário por dia (15% fim de semana · 25% feriado · 50% Natal; vale o maior) | loc. 2 (sex-sáb-dom) [0,1500,1500] · loc. 3 (07, 08 feriado, 09) [0,2500,0] · loc. 16 (sáb. 19, 20 e 21 Natal) [1500,5000,5000] (em centésimos de %) | sim |  |
| 1c. Tarifa Acordo aplicada (diária combinada R$ 414,00 no lugar da tabela) | diária da cotação R$ 414,00; total R$ 4.022,50 | sim |  |
| 2. Fatura de encerramento = contrato + prorrogação + troca + fechamento | 23 de 23 faturas do RAC. Ex. loc. 4: R$ 1.244,86 + fechamento R$ 168,00 (combustível R$ 80,00 + lavagem R$ 60,00 + taxa adm. 20% R$ 28,00) = R$ 1.412,86 | sim |  |
| 2b. Fleet A: fatura mensal = mensalidades + km excedente | 2 × R$ 4.200,00 + km excedente (400 + 0 km × R$ 1,20) = R$ 8.880,00 = fatura R$ 8.880,00 | sim |  |
| 2b. Fleet B: fatura mensal = mensalidades + km excedente | 1 × R$ 4.500,00 + km excedente (0 km × R$ 1,50) = R$ 4.500,00 = fatura R$ 4.500,00 | sim |  |
| 3. A receber + recebido = faturado | a receber R$ 16.296,59 (6 cobranças) + recebido R$ 37.431,27 (21) = R$ 53.727,86; faturado R$ 53.727,86 (27 faturas ativas; 2 cancelada) | sim | no caixa entrou R$ 37.446,27 = recebido + juros de R$ 15,00 da locação 17 |
| 3b. O mesmo, cliente a cliente | 15 de 15 clientes com faturado = cobranças ativas no Financeiro | sim |  |
| 3c. Centavos: parcelas da fatura somam o total | 0 faturas com parcelas gravadas; todas com soma das parcelas = total | sim |  |
| 3d. Centavos: itens da fatura somam o total | 29 faturas: soma dos itens − desconto/créditos = total | sim |  |
| 4. Receita da frota no BI = receita da rentabilidade por carro | BI (Receita da frota) R$ 35.536,42 = rentabilidade (soma dos carros) R$ 35.536,42 | sim |  |
| 4b. Painel da Diretoria (frota) = rentabilidade | Diretoria R$ 35.536,42 = rentabilidade R$ 35.536,42 | sim |  |
| 4c. Faturado no BI = faturado na Diretoria = faturas ativas emitidas no mês | BI R$ 53.727,86 = faturas R$ 53.727,86 | sim | Diretoria R$ 53.727,86 |
| 4d. Ponte: faturado (emissão) → receita por carro (vencimento, com placa) | faturado R$ 53.727,86 − faturas sem placa R$ 13.380,00 (2: as mensais do Fleet) − com vencimento fora de dezembro R$ 4.811,44 (3) + outras cobranças com placa R$ 0,00 (0) = R$ 35.536,42; rentabilidade R$ 35.536,42 | sim | diferença explicada, mas é regra a decidir: a receita do Fleet (fatura mensal sem placa) não entra na rentabilidade por carro, e o critério é o VENCIMENTO, não a emissão nem o período de uso |
| 4e. Receita da Contabilidade (DRE, competência = emissão) = faturado + franquia do sinistro + juros recebidos | faturado R$ 53.727,86 + franquia de sinistro lançada direto no Financeiro R$ 2.000,00 + juros da baixa da loc. 17 R$ 15,00 = R$ 55.742,86; DRE receitas R$ 55.742,86 (3.1.01 Locação de veículos R$ 53.727,86 · 3.1.02 Franquias, avarias e taxas R$ 2.000,00 · 3.3.01 Receitas financeiras R$ 15,00) | sim | a DRE reconhece na EMISSÃO da fatura tudo o que foi faturado — inclusive o repasse de multa (com a taxa) e a mensalidade do Fleet; a rentabilidade por carro usa o VENCIMENTO e só o que tem placa (ver 4d) |
| 4f. Balancete: débitos = créditos | débitos R$ 101.224,13 = créditos R$ 101.224,13 | sim |  |
| 4g. Conta "Clientes" do balancete = a receber no Financeiro | balancete 1.1.2.01 R$ 18.296,59 = a receber das faturas R$ 16.296,59 + franquia do sinistro R$ 2.000,00 = R$ 18.296,59 | sim |  |
| 4h. Adiantamento de reserva paga online | adiantamentos no mês R$ 0,00 (0 reservas) | sim | não simulado: o pagamento online (gateway) fica desligado no ensaio — a regra "reserva paga online fica como adiantamento até a retirada" não foi exercitada |
| 5. Km e combustível do fechamento = vistoria de devolução | 23 de 23 fechamentos: km rodado = km da vistoria de volta − km de saída (somando os dois carros nas trocas); combustível cobrado = oitavos que faltaram × R$ 40,00. Ex. loc. 4: voltou com 6/8 → 2 × R$ 40,00 = R$ 80,00 | sim |  |
| 5b. Km excedente = (rodado − franquia) × preço do km | loc. 2: (1100 − 900) km × R$ 1,20 = R$ 240,00 = cobrado R$ 240,00 | sim |  |
| 5c. Franquia de km proporcional aos dias cobrados (atraso de 1 diária) | loc. 18: contratou 3 diárias (franquia 900 km), cobrou 4 → franquia 1200 km; rodou 1350 → excedente 150 km | sim |  |
| 6. Dias locados do BI/rentabilidade = contratos (roteiro) | roteiro: 212 carro-dias (RAC 119 + Fleet 93); rentabilidade 212; Diretoria 212; ocupação BI 56.99% = 212 ÷ (12 carros × 31 dias = 372) | sim | o dia da retirada e o da devolução contam como locados (dia de calendário com o carro na rua): o RAC cobrou 95 diárias em dezembro e ocupou 119 carro-dias |
| 6b. O mesmo, carro a carro | 12 de 12 carros com os dias locados do roteiro | sim |  |
| 6c. Km rodado na rentabilidade = km das devoluções | roteiro (RAC devolvido) 18790 km; rentabilidade 18790 km | sim | os carros do Fleet (contrato aberto, medição pelo hodômetro informado) aparecem com 0 km na rentabilidade: a medição do Fleet não atualiza o km do carro |
| 7. Um carro nunca em dois contratos no mesmo período | 29 saídas de carro no mês; 0 sobreposições (a mesma placa com dois usos no mesmo dia, fora o dia da troca) | sim | [] |
| 7b. A Frota recusa segunda saída de um carro que está na rua | carro do Fleet (ENS3C01): 409 JA_EM_USO; carro do RAC ainda com o cliente (ENS1A04): 409 JA_EM_USO | sim |  |
| 8. Estoque de peças = entradas − saídas | Filtro de óleo: 10 − 1 = 9 (saldo 9) · Óleo 5W30 (litro): 40 − 4 = 36 (saldo 36) · Jogo de pastilhas dianteiras: 4 − 1 = 3 (saldo 3) | sim |  |
| 8b. Compra: pedido = recebimento = conta a pagar | 10 × R$ 52,00 + 40 × R$ 43,50 + 4 × R$ 175,00 = R$ 2.960,00 = conta a pagar ao fornecedor R$ 2.960,00 | sim | pedido R$ 2.960,00 |
| 8c. Peças baixadas na OS = custo de peças do carro na rentabilidade | 1 filtro R$ 52,00 + 4 L óleo R$ 174,00 + 1 jogo de pastilhas R$ 175,00 = R$ 401,00 = rentabilidade (ENS1A05) R$ 401,00 | sim |  |
| 8d. OS preventiva: orçamento aprovado = custo final = conta a pagar | orçamento R$ 280,00 = conta a pagar R$ 280,00 | sim |  |
| 8d. OS corretiva: orçamento aprovado = custo final = conta a pagar | orçamento R$ 1.850,00 = conta a pagar R$ 1.850,00 | sim | 1ª versão do orçamento (R$ 2.050,00) devolvida; vale a 2ª (R$ 1.850,00) |
| 8e. Abastecimentos lançados = combustível na rentabilidade | R$ 291,00 + R$ 195,20 + R$ 335,50 = R$ 821,70 = rentabilidade R$ 821,70 | sim |  |
| 9. Multa AIT-ENSAIO-001 (RAC (locação 2)) repassada ao cliente certo | quem estava com o carro: Cliente Ensaio 02; fatura para Cliente Ensaio 02; cobrança no Financeiro em nome de Cliente Ensaio 02: R$ 195,23 + taxa adm. 20% R$ 39,05 = R$ 234,28 | sim |  |
| 9. Multa AIT-ENSAIO-002 (Fleet A) repassada ao cliente certo | quem estava com o carro: Empresa Ensaio 2 Ltda; fatura para Empresa Ensaio 2 Ltda; cobrança no Financeiro em nome de Empresa Ensaio 2 Ltda: R$ 130,16 + taxa adm. 20% R$ 26,03 = R$ 156,19 | sim |  |
| 9b. Multa com o carro no pátio não vai para cliente nenhum | multa AIT-ENSAIO-003 (infração em 30/11, carro parado): cliente = nenhum | sim |  |
| 10. Receita da frota: matriz + filial = empresa (BI) | cba R$ 15.255,03 + vgd R$ 20.281,39 = R$ 35.536,42; empresa R$ 35.536,42 | sim |  |
| 10. Faturado: matriz + filial = empresa (BI) | cba R$ 28.946,47 + vgd R$ 24.781,39 = R$ 53.727,86; empresa R$ 53.727,86 | sim |  |
| 10. Recebido: matriz + filial = empresa (BI) | cba R$ 17.149,88 + vgd R$ 20.281,39 = R$ 37.431,27; empresa R$ 37.431,27 | sim |  |
| 10. Pedidos: matriz + filial = empresa (BI) | cba 15 + vgd 10 + 1 sem unidade = 26; empresa 26 | sim | 1 pedido com entrega no endereço ficou SEM unidade (ninguém informou a "unidade responsável"): não aparece em nenhuma unidade — regra a decidir |
| 10. Contratos: matriz + filial = empresa (BI) | cba 15 + vgd 9 + 1 sem unidade = 25; empresa 25 | sim | 1 contrato com entrega no endereço ficou SEM unidade (ninguém informou a "unidade responsável"): não aparece em nenhuma unidade — regra a decidir |
| 11. Exportações (CSV/Excel) mostram os mesmos números da tela | BI indicadores.csv (9 valores em R$) · BI indicadores.xlsx (faturado, receita, recebido) · Faturamento exportar.csv (29 linhas) · DRE .csv e .xlsx (receitas e resultado) · Painel da Diretoria .csv (faturado) · PDF da fatura 2: não conferido (404) | sim | o PDF só foi conferido quanto a ser gerado: o texto do PDF não é lido pelo roteiro |
| 12. Fatura cancelada e emitida de novo (loc. 24): nada some nem duplica | faturas da locação: nº 18 cancelada R$ 3.899,60 (cobrança cancelado) → nº 19 paga R$ 3.899,60 (cobrança pago); cobranças ativas do cliente: R$ 3.899,60 | sim |  |
| 12. Fatura substituída (loc. 25): nada some nem duplica | faturas da locação: nº 26 cancelada R$ 1.262,10 (cobrança cancelado) → nº 27 emitida R$ 1.262,10 (cobrança aberto); cobranças ativas do cliente: R$ 1.262,10, R$ 4.500,00 | sim |  |
| 12b. Recibo parcial + baixa do saldo = total da fatura | loc. 21: recibo parcial R$ 1.121,25 + baixa R$ 1.121,25 = R$ 2.242,50; cobrança pago, recebido R$ 2.242,50 | sim |  |
| 12c. Conciliação do caixa: saldo da conta = saldo inicial + recebimentos − pagamentos | R$ 50.000,00 + recebido R$ 37.446,27 − recibo parcial sem conta R$ 1.121,25 − pago a fornecedor R$ 2.960,00 = R$ 83.365,02; saldo da conta R$ 83.365,02 | sim | o recibo parcial (R$ 1.121,25) é registrado no Faturamento sem escolher conta: o dinheiro consta como recebido, mas não entra em conta nenhuma do Caixa |
| 12d. Caução em dinheiro | R$ 1.000,00 registrada na saída (retida) e devolvida na devolução (ver auditoria caucao.devolvida); movimentos no Caixa: 0 | sim | a caução manual é só registro: os R$ 1.000,00 em dinheiro não entram nem saem do Caixa do sistema (o caixa físico da loja fica diferente do sistema enquanto a caução está retida) |
| 13. Conferência de integridade do sistema no fim do mês | Contrato ativo de um pedido cancelado, recusado ou expirado: 2 | sim | contratos que ficaram ATIVOS de pedidos vencidos (no-show da loc. 13 e reserva antecipada da loc. 26): o sistema não cancela o contrato sozinho quando a aprovação vence — a tela pede o cancelamento manual |
| 13b. Auditoria registra a ação sensível com o usuário certo | faturamento.inadimplente_desbloqueado: admin×1 · faturamento.fatura_cancelada: admin×1, diego.financeiro×1 · faturamento.fatura_substituida: admin×1 · contrato.emitido: bruno.gerente×27 · caucao.devolvida: diego.financeiro×1 · caucao.manual: carla.frota×1 · caixa.baixa_com_conta: diego.financeiro×22 · faturamento.recibo_emitido: diego.financeiro×1 · compras.aprovada: admin×1 · fleet.master_criado: admin×2 · reserva.aprovado_ciente_aviso: bruno.gerente×1 · reserva.decisao_aprovar: bruno.gerente×27 · locacao.fechamento: beto.balcao×23 · rac.acordo_criado: admin×1 · locacao.prorrogacao_aprovada: bruno.gerente×1 · locacao.prorrogacao_pedida: ana.atendente×1 | sim |  |
| 14. Atendente padrão NÃO vê relatório financeiro | DRE (Contabilidade): 403 · indicadores do BI: 403 · painel da Diretoria: 403 · lançamentos do Financeiro: 403 · rentabilidade por carro: 403 · faturas: 403 · contas do Caixa: 403 | sim |  |
| 14b. Atendente padrão NÃO desbloqueia inadimplente, NÃO cancela fatura | desbloquear: atendente 403, gerente 403, financeiro 403 (só o administrador conseguiu); cancelar fatura pela atendente: 403; aprovar reserva de cliente bloqueado: 409 CLIENTE_BLOQUEADO | sim |  |
| 14c. Desconto acima da alçada é recusado | fechamento da loc. 18 zerando o km excedente (32,07% de desconto): balcão 403 DESCONTO_ACIMA_DO_LIMITE; gerente comercial (15%) 403 SEM_PERMISSAO; cortesia de R$ 30,00 (dentro de 10%) aceita. Atendente: aprovar reserva 403, fechar locação 403, gravar Tarifa Acordo de 50% 403, registrar saída de carro 403; Tarifa Acordo pelo gerente 403 | sim |  |


## Defeitos corrigidos por causa do ensaio

1. **207-01** Locação com o carro na rua virava "expirada" quando passava a validade da aprovação (48 h): não fechava
   mais e a vaga voltava para a prateleira. (`src/lion/reservations.js`, `src/frota/checkout.js`)
2. **207-02** O desbloqueio do inadimplente dado pelo administrador no Faturamento não valia para aprovar a reserva nem
   emitir o contrato do RAC. (`src/crm/pessoas-locavia.js`)
3. **207-03** Taxa administrativa cobrada duas vezes (20% + 20%) sobre combustível e avaria na fatura de encerramento.
   (`src/faturamento-completo.js`)
4. **207-04** A conferência de integridade acusava toda locação faturada com cobrança no fechamento como "sem conta a
   receber" e mandava refazer o fechamento. (`src/core/integridade.js`)
5. **207-05** Recibo parcial de fatura não entrava na Contabilidade quando o saldo era baixado no Caixa: "Clientes"
   ficava com o resto para sempre. (`src/contabilidade.js`)
6. **207-06** Fatura mensal do Fleet saía sem unidade: matriz + filial não somava o total da empresa.
   (`src/fleet-master/store.js`)

## Regras a decidir (nada foi mudado)

Estão descritas, com os números do ensaio, no relatório da frente 207 e propostas como pendências P-207a…P-207k.
