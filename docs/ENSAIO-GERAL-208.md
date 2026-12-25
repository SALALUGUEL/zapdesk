# Ensaio geral — 2ª parte: janeiro/2027 em cima de dezembro (frente 208)

Data: 23/12/2026. Continuação de `docs/ENSAIO-GERAL-207.md`. A 1ª parte simulou dezembro/2026 e deixou de fora o que
não dava para simular sem gateway, sem virar o mês e sem abrir os documentos. Esta 2ª parte roda **janeiro/2027 em cima
do banco de dezembro** e cobre exatamente isso. Dados 100% fictícios; **nenhuma chamada sai para a internet**.

Nenhuma regra de negócio aprovada mudou (`docs/DECISOES-2026-12-21.md`), nenhuma dependência nova, nenhuma migração,
nenhuma permissão de perfil alterada.

## Como rodar

```
# dezembro + janeiro (uns 3 minutos)
TMPDIR=/algum/lugar node scripts/ensaio-mes.mjs --parte2 [--relatorio=arquivo.md] [--pdfs=pasta]

# só janeiro, sobre um banco de dezembro guardado antes com --manter (1 a 2 minutos)
TMPDIR=/algum/lugar node scripts/ensaio-mes.mjs --manter            # anota a pasta "Banco mantido em ..."
TMPDIR=/algum/lugar node scripts/ensaio-mes.mjs --base=<pasta> [--so=online,virada,rotinas,perfis]
```

- O roteiro continua sendo ferramenta de quem desenvolve: fica fora do `npm test` e da imagem. O `npm test` roda a
  versão enxuta, `test/208-ensaio.test.js` (servidor de verdade, 7 testes).
- Arquivos: `scripts/ensaio-mes-parte2.mjs` (orquestra), `ensaio-mes-p2-online*.mjs` (pagamento online),
  `ensaio-mes-p2-virada.mjs` (virada do ano), `ensaio-mes-p2-rotinas.mjs` (parcelamento, multa, Fleet, descontos,
  documentos), `ensaio-mes-p2-perfis.mjs` (matriz de perfis), `ensaio-mes-p2-apoio.mjs` (passos e leitura de PDF).

### Gateway de pagamento simulado (local)

`test/apoio-asaas-falso.js` sobe um servidor HTTP em `127.0.0.1` que imita a API v3 do Asaas usada por `src/pagamentos/`
(cliente, cobrança Pix/boleto/link/cartão, consulta, QR Code, linha digitável, cancelar, estorno, pré-autorização e
captura). Os "pagamentos" são feitos pelo roteiro e chegam à plataforma pelo **webhook de verdade**
(`POST /webhooks/pagamentos/asaas/:empresa`, com o token configurado). As tarifas do servidor falso são inventadas.

Para a plataforma falar com ele existe **uma variável só de teste**, `ZAPDESK_TESTE_ASAAS_URL` (`src/pagamentos/asaas.js`):

- só aceita `http://127.0.0.1:<porta>` ou `http://localhost:<porta>` (qualquer outro endereço é ignorado);
- **nunca vale com o gateway em produção** (só no ambiente de testes/sandbox);
- sem a variável nada muda: a plataforma usa os endereços oficiais, como sempre.

## O que foi simulado

1. **Pagamento online** (20 conferências): reserva paga por Pix (adiantamento até a retirada → receita do carro usado),
   pagamento parcial, pagamento em duplicidade, webhook repetido, token errado, estorno de reserva paga, pagamento
   depois de a aprovação vencer, fatura paga por Pix/boleto/cartão com baixa automática, boleto vencido pago com juros,
   estorno de fatura paga, cobrança cancelada, tarifa do gateway, caução no cartão (pré-autorização, captura parcial,
   liberação), conta do gateway no Caixa.
2. **Virada de mês e de ano** (19): locação aberta que atravessa a virada, 2º mês do Fleet, recorrentes e reajuste anual
   por índice, numeração dos documentos, relatórios "mês anterior"/"ano anterior", tarifa por calendário (fim do período
   de 50% em 05/01, feriados de 2027, Natal/Ano-novo de 2027/2028), fechamento contábil de dezembro e abertura de
   janeiro, saldo inicial do Caixa.
3. **Perfis prontos** (5 + a matriz): os 10 perfis-modelo de Segurança e o administrador em 52 tarefas do dia a dia.
4. **Rotinas** (15): fatura parcelada, campos fiscais, carta de multa com modelo, conta a pagar da multa ao órgão,
   carro substituto no Fleet, avaria pela vistoria em locação sem pedido, alçada de desconto, baixa com valor diferente,
   régua de cobrança (prévia).
5. **Documentos impressos** (10): contrato, PDF da reserva, fatura, recibo, fechamento, laudo de vistoria, medição do
   Fleet, carta de multa, requisição de compra, relatório do BI e DRE — o texto é extraído (`pdftotext` nos PDFs; texto
   da página nas páginas de impressão) e os números são comparados com a tela/API.

Resultado da última rodada (dezembro + janeiro): **120 conferências, 0 que não fecham** (51 da 1ª parte + 69 da 2ª),
1.565 chamadas à API, 53 chamadas ao gateway — todas em `127.0.0.1`.

## Invariantes da 2ª parte (invariante → conta → fecha? → causa/correção)

| Invariante | Conta | Fecha? | Causa / correção / observação |
|---|---|---|---|
| ON-1. Webhook com token errado (ou sem token) é recusado e nada muda | reserva R1: token errado → 401, sem token → 401, pedido continuou "aguardando_pagamento"; com o token da empresa → 200 reserva_confirmado. Fatura F1: token errado → 401 | sim |  |
| ON-2. Webhook repetido não baixa duas vezes (reserva) | o mesmo evento de novo → duplicate true; outro evento do mesmo pagamento → reserva_pagamento_pago; lançamentos no Financeiro 1 de R$ 952,26; entradas na conta do gateway 1 | sim |  |
| ON-2b. Webhook repetido não baixa duas vezes (fatura) | fatura nº 4 de R$ 1.264,02: 1º aviso → baixa_registrada; repetido → duplicate true; outro evento → ja_registrada; recibos 1 (R$ 1.264,02); recebido no lançamento R$ 1.264,02; entradas na conta do gateway 1 | sim |  |
| ON-3. Reserva paga online ANTES da retirada = adiantamento de cliente (não é receita de carro nenhum) | 04/01: pago R$ 952,26 por Pix; rentabilidade: adiantamento de clientes R$ 952,26 (1 reserva), receita de reserva online nos carros R$ 0,00 | sim |  |
| ON-4. Na retirada o adiantamento vira receita do carro usado | 07/01, carro ENS1A01 saiu: receita de reserva online do carro R$ 952,26; adiantamento da R1 R$ 0,00 | sim |  |
| ON-5. Fatura de encerramento abate o que foi pago online | contrato R$ 952,26 + fechamento R$ 288,00 (km excedente + taxa adm.) − pago online R$ 952,26 = R$ 288,00; fatura nº 32 R$ 288,00 | sim |  |
| ON-6. Receita do carro = pago online + fatura do fechamento (nada some nem dobra) | ENS1A01 em janeiro: reserva online R$ 952,26 + cobranças com a placa R$ 1.550,10 (a fatura do fechamento de R$ 288,00 está aí) = R$ 2.502,36; rentabilidade do carro R$ 2.502,36 | sim | defeito 208-01 corrigido: a fatura do fechamento (que já abate o pagamento online) era descontada de novo do pagamento e o carro perdia a receita do fechamento |
| ON-7. Baixa automática da fatura paga por Pix gerado pela plataforma | fatura nº 32 de R$ 288,00: webhook → baixa_registrada; fatura "paga", recebido R$ 288,00; entrou na conta do gateway R$ 288,00 | sim |  |
| ON-8. Pagamento parcial da reserva: nada é confirmado nem baixado | cobrança de R$ 627,20, chegou R$ 313,60 → reserva_valor_divergente; pedido "aguardando_pagamento", cobrança "pendente", lançamento no Financeiro: nenhum, entrada no Caixa: 0 | sim | os R$ 313,60 que chegaram ao gateway não aparecem em lugar nenhum do Financeiro/Caixa (só no aviso ao financeiro e na auditoria) e não entram na fila de conciliação (0 itens) — regra a decidir |
| ON-9. Reserva paga não é cancelada pela equipe; o estorno no gateway cancela tudo | cancelar pela atendente → 400 PEDIDO_FECHADO; depois: pedido "confirmada", lançamento "pago". Estorno no gateway → reserva_reembolsado: pedido "cancelada", cobrança "reembolsado", lançamento "cancelado"; conta do gateway: R$ 1.157,10 e R$ -1.157,10 = R$ 0,00 | sim | não existe botão de devolver o pagamento dentro da plataforma: o estorno é feito no painel do gateway |
| ON-9b. Estorno repetido não desfaz duas vezes | R4 (R$ 801,80): 1º estorno → reserva_reembolsado; outro aviso de estorno → reserva_ignorado; conta do gateway R$ 801,80 e R$ -801,80 | sim |  |
| ON-10. Pagamento que chega depois de a aprovação vencer vai para a conciliação | pedido "expirada" (48 h vencidas); chegou R$ 627,20 → reserva_pago_a_conciliar; pedido continua "expirada"; fila de conciliação 1; atendente concilia → 403; financeiro concilia → "conciliado" | sim | depois de conciliado ("dinheiro devolvido ao cliente por fora") o lançamento continua "pago" de R$ 627,20, a conta do gateway continua com a entrada e a rentabilidade continua mostrando R$ 627,20 como adiantamento de cliente — regra a decidir |
| ON-11. Tarifa do gateway | F1: pago R$ 1.264,02, líquido informado R$ 1.262,03 → tarifa R$ 1,99; a conta do gateway recebeu o BRUTO R$ 1.264,02 com a anotação "tarifa R$ 1,99 a lançar"; despesas de tarifa lançadas sozinhas: 0 | sim | a tarifa não é lançada sozinha (fica anotada na movimentação para a pessoa lançar): o saldo da conta do gateway no Caixa fica maior que o saldo real do gateway pela soma das tarifas — é o comportamento documentado |
| ON-12. Boleto vencido: continua cobrável, entra na régua e pagamento com juros não baixa sozinho | fatura nº 28 R$ 8.880,00: boleto com linha digitável sim e Pix sim; aviso de vencido → vencida_registrada, cobrança "pendente"; na régua de 12/01: 1 mensagem; pago R$ 8.924,40 (com R$ 44,40 de juros) → valor_divergente, cobrança "divergente", lançamento "aberto", entrada automática no Caixa 0; baixa à mão com os juros → 200, fatura "paga" | sim | pagar boleto vencido com juros é o caso comum: a baixa fica sempre para a pessoa (valor diferente do da cobrança) |
| ON-13. Estorno no gateway de fatura paga: Caixa devolvido uma vez; a baixa da fatura é desfeita por uma pessoa | fatura nº 29 R$ 4.500,00 paga no cartão (→ baixa_registrada); estorno → estornada: cobrança "estornada", fatura ainda "paga"; conta do gateway R$ 4.500,00 e R$ -4.500,00; "Estornar baixa" pelo financeiro → 200: fatura "emitida", lançamento "aberto"; movimentos na conta do gateway depois: 2 (soma R$ 0,00) | sim | entre o estorno e a pessoa desfazer a baixa, a fatura fica "paga" sem o dinheiro (o aviso fica no histórico da fatura e no log de integrações) |
| ON-14. Pagamento em duplicidade (baixa à mão + Pix): a fatura é baixada uma vez só | fatura nº 27 R$ 1.262,10: baixa à mão em 07/01 (o Pix continuou "pendente"); o cliente pagou o Pix em 08/01 → paga_a_conciliar; recebido na fatura R$ 1.262,10; lançamento "pago" R$ 1.262,10; entrada automática no Caixa pelo 2º pagamento: 0 | sim | a baixa à mão não cancela o Pix em aberto (o cliente ainda consegue pagar de novo); os R$ 1.262,10 do 2º pagamento ficam no gateway sem lançamento no Financeiro/Caixa até alguém devolver — regra a decidir |
| ON-14b. Cobrança cancelada some do gateway | boleto de R$ 234,28: cancelar sem motivo → 400; com motivo → cobrança "cancelada", removida no gateway: true; fatura continua "emitida" | sim |  |
| ON-15. Conta do gateway no Caixa = entradas automáticas − estornos + baixas à mão | entradas e estornos automáticos R$ 3.131,48 (10 movimentos) + baixa à mão do boleto com juros R$ 8.924,40 = R$ 12.055,88; saldo da conta R$ 12.055,88 | sim | no gateway (falso) ficaram R$ 13.865,86 recebidos (líquido R$ 13.849,94): a diferença para o Caixa é R$ 1.809,98 = pagamentos que a plataforma não baixou (R$ 1.809,98: parcial da R2, duplicado da F4 e boleto cancelado pago da F5); e as tarifas (R$ 15,92) não são lançadas |
| ON-16. Caução no cartão: pré-autorização, captura parcial e liberação | R1: R$ 1.000,00 pré-autorizados (capturar antes de o cliente autorizar → 409); webhook de autorização → caucao_autorizada; captura pela frota → 403; acima do valor → 400; financeiro captura R$ 100,00 → "capturada_parcial", capturado R$ 100,00; no gateway: CONFIRMED, estornado R$ 900,00. R6: R$ 800,00, segunda caução na mesma saída → 409; liberar pela frota → 403; financeiro libera → "liberada", removida no gateway: true; capturar depois de liberar → 409 | sim | a captura (R$ 100,00 "km excedente") não gera lançamento no Financeiro (0) nem movimento no Caixa (0) e NÃO abate a fatura de encerramento: a fatura nº 32 cobrou os R$ 288,00 inteiros do fechamento — o cliente pagou o km excedente na fatura e teve R$ 100,00 capturados no cartão; regra a decidir |
| ON-17. Quem libera pagamento, gera cobrança e guarda a chave do gateway | liberar o pagamento da reserva: atendente 403, gerente comercial 403, financeiro 200; gerar Pix da fatura: atendente 403, financeiro 200 (segunda cobrança em aberto → 409); guardar a chave do gateway: financeiro 403, administrador 200; sem a chave a integração estava "bloqueada" | sim | o Gerente comercial aprova a reserva mas não libera o pagamento (permissão "pagamentos.liberar" está só no perfil do financeiro) — ver a matriz de perfis |
| VI-1. Locação aberta na virada do ano: fecha e fatura em janeiro pelo preço contratado em dezembro | saiu 28/12, voltou 03/01: contrato R$ 2.228,70 + fechamento R$ 0,00 = R$ 2.228,70; fatura nº 30 (emitida 03/01) R$ 2.228,70; km rodado 1500 (franquia 1800); diárias cobradas 6 de 6 | sim | acréscimo das 6 diárias (28/12 a 02/01): 50%, 50%, 50%, 50%, 50%, 50% |
| VI-1b. Os dias da locação que atravessa a virada são repartidos entre os meses | ENS1A04: 28 a 31/12 = 4 dias em dezembro (dias locados de dezembro: 12); 01 a 03/01 = 3 dias em janeiro vindos desta locação | sim | a receita inteira (R$ 2.228,70) entra em JANEIRO na rentabilidade (critério do vencimento, 08/01) e em JANEIRO na Contabilidade (emissão, 03/01), embora 4 das 6 diárias sejam de dezembro — é a regra já registrada na P-207 (receita pelo vencimento) |
| VI-2. Tarifa por calendário na virada do ano (fim de semana 15% · feriado 25% · Natal/Ano-novo, Carnaval e Semana Santa 50%; vale o maior) | 04 a 07/01: [50,50,0,0] (o período de fim de ano acaba em 05/01) · 08 a 10/01: [0,15,15] · Carnaval 05 a 10/02/2027: [0,50,50,50,50,50] · Semana Santa 24 a 28/03/2027: [0,50,50,50,50] · Tiradentes 20 e 21/04: [0,25] · 18 a 20/12/2027: [15,15,50] · 31/12/2027 a 02/01/2028: [50,50,50] (1º de janeiro é feriado dentro do período de 50%: não soma) | sim |  |
| VI-2b. O acréscimo do período é a soma dos acréscimos de cada diária | 04 a 07/01, diária de tabela R$ 165,00: 2 diárias × 50% = R$ 165,00; acréscimo cotado R$ 165,00 | sim |  |
| VI-2c. A locação de 03 a 05/01 paga 50% nas duas diárias; a mesma locação em 20/01 sai pelo preço de tabela | 2 diárias em 03/01: cotação R$ 788,90 (acréscimo R$ 165,00 = 2 × 50% de R$ 165,00); contrato R$ 788,90; fatura nº 31 R$ 788,90; 2 diárias em 20/01: cotação R$ 627,20 (acréscimo R$ 0,00); diferença R$ 161,70 = acréscimo R$ 165,00 menos o desconto progressivo de 2% que também incide sobre ele (R$ 3,30) | sim |  |
| VI-3. Fleet A: fatura do 2º mês = mensalidades + km excedente de JANEIRO | 2 × R$ 4.200,00 + km excedente (0 + 600 km × R$ 1,20) = R$ 9.120,00; fatura nº 36 R$ 9.120,00 (dezembro foi R$ 8.880,00) | sim | ciclo novo 2027-01-01 a 2027-02-01, hodômetro inicial 44400 · 2027-01-01 a 2027-02-01, hodômetro inicial 40300; faturar de novo o ciclo de dezembro → 409 SITUACAO |
| VI-3. Fleet B: fatura do 2º mês = mensalidades + km excedente de JANEIRO | 1 × R$ 4.500,00 + km excedente (0 km × R$ 1,50) = R$ 4.500,00; fatura nº 37 R$ 4.500,00 (dezembro foi R$ 4.500,00) | sim | ciclo novo 2027-01-01 a 2027-02-01, hodômetro inicial 15000; faturar de novo o ciclo de dezembro → 409 SITUACAO |
| VI-3b. Hodômetro do Fleet: o ciclo de janeiro começa onde dezembro terminou e o km do carro na Frota acompanha a medição | ENS3C01: dezembro fechou em 44400 km, janeiro começou em 44400 km · ENS3C02: dezembro fechou em 40300 km, janeiro começou em 40300 km | sim | defeito 208-04 corrigido: a medição fechada não levava o hodômetro para o cadastro do carro na Frota (ENS3C01: 47200 km na Frota, 47200 km na medição; ENS3C02: 43900 km na Frota, 43900 km na medição) |
| VI-4. Recorrente do Financeiro: um lançamento por mês, sem duplicar | "Aluguel do pátio" R$ 3.500,00, dia 10: gerar janeiro → 1 lançamento; gerar janeiro de novo → 0; atendente gerar → 403; lançamentos: 2027-01-10 R$ 3.500,00 · 2027-02-10 R$ 3.657,50 | sim |  |
| VI-4b. Reajuste anual por índice: percentual informado por pessoa, aplicado só com aprovação, vale para os meses ainda não gerados | ligar a opção: financeiro 403, administrador 200; proposta de 4,50% (percentual fictício) → 200; aprovar: financeiro 403, administrador 200; R$ 3.500,00 × 1,045 = R$ 3.657,50; recorrente depois R$ 3.657,50; janeiro (já gerado) R$ 3.500,00; fevereiro R$ 3.657,50 | sim | o reajuste aprovado em janeiro (data-base janeiro) não muda a cobrança de janeiro que já tinha sido gerada: a resposta da aprovação lista as em aberto para a equipe conferir |
| VI-5. Numeração de documentos na virada do ano | pedido de reserva: último de 2026 RES-2026-00027, primeiro de 2027 RES-2027-00001 (recomeça por ano); contrato: primeiro de 2027 CT-2027-00001 (recomeça por ano); fatura: a última de dezembro foi a nº 29, as de janeiro vão da nº 30 à nº 37 (8 faturas, 8 números diferentes — sequência única do CNPJ, não recomeça); próximo número 38 | sim |  |
| VI-6. Relatório salvo com período relativo, rodado em 02/01/2027 | "mês anterior" → 2026-12-01 a 2026-12-31 (29 faturas); "ano anterior" → 2026-01-01 a 2026-12-31 (29 faturas); "mês atual" → 2027-01-01 a 2027-01-02 (0); "ano atual" → 2027-01-01 a 2027-01-02; faturas com emissão em dezembro no banco: 29 | sim |  |
| VI-6b. Dezembro visto de janeiro: BI (período de dezembro) e painel da Diretoria (mês 2026-12 e ano 2026) = faturas de dezembro | faturas ativas emitidas em dezembro R$ 53.727,86; BI de dezembro R$ 53.727,86; Diretoria mês 12/2026 R$ 53.727,86; Diretoria ano 2026 R$ 53.727,86 (a empresa só tem dezembro); rótulo do ano: "2026", comparação do painel de janeiro: "dez/2026 (até dia 2)" | sim |  |
| VI-7. Fechamento contábil de dezembro: só o administrador fecha; mês fechado não recebe lançamento | fechar dezembro: financeiro 403, administrador "fechado"; fechar de novo → JA_FECHADO; fechar fevereiro (futuro) → PERIODO_FUTURO; lançamento com data 30/12 depois do fechamento → 400 PERIODO_FECHADO | sim |  |
| VI-7b. Saldo inicial de janeiro = saldo final de dezembro, conta a conta (Contabilidade) | 8 contas com movimento: 8 com o saldo anterior de janeiro igual ao saldo final de dezembro. Ex.: 1.1.2.01 Clientes fechou dezembro com R$ 18.296,59 e abre janeiro com R$ 18.296,59; 1.1.1.02 Bancos R$ 34.486,27 → R$ 34.486,27 | sim |  |
| VI-7c. Dezembro fechado não muda com o que aconteceu em janeiro; janeiro: débitos = créditos | balancete de dezembro em 02/01: débitos R$ 101.224,13; em 31/01: R$ 101.224,13; janeiro: débitos R$ 57.205,43 = créditos R$ 57.205,43 (29 lançamentos gerados: fatura 7, fin_lancamento 6, caixa_mov 16) | sim |  |
| VI-7d. Receita de janeiro na Contabilidade (DRE) = faturado em janeiro + reservas pagas online + juros recebidos | faturas emitidas em janeiro R$ 18.668,60 + reservas pagas online (lançamentos ativos) R$ 1.579,46 + juros recebidos R$ 54,40 = R$ 20.302,46; DRE de janeiro: receitas R$ 20.302,46; DRE de dezembro continua R$ 55.742,86 (era R$ 55.742,86) | sim | a reserva paga online entra como RECEITA na data do pagamento (e a fatura de encerramento só com o que faltou); a conta "Adiantamentos de clientes" (2.1.5.02) do plano sugerido não é usada — classificação a confirmar com o contador (pendência já registrada na P-54) |
| VI-8. Caixa: saldo inicial de janeiro = saldo final de dezembro | conta bancária: abertura R$ 50.000,00 + entradas de dezembro R$ 36.325,02 − saídas R$ 2.960,00 = R$ 83.365,02 = saldo em 02/01 R$ 83.365,02; + entradas de janeiro R$ 4.500,80 − saídas R$ 0,00 = R$ 87.865,82; saldo em 31/01 R$ 87.865,82 | sim |  |
| RO-1. Fatura parcelada: a soma das parcelas é o total, centavo a centavo | fatura nº 33 R$ 1.000,00 em 3×: R$ 333,34 + R$ 333,33 + R$ 333,33 = R$ 1.000,00 (vencimentos 2027-01-20, 2027-01-25, 2027-01-30); fatura nº 34 R$ 100,00 em 7×: 14,32 + 14,28 + 14,28 + 14,28 + 14,28 + 14,28 + 14,28 = R$ 100,00 | sim | a sobra da divisão vai toda para a 1ª parcela (R$ 100,00 ÷ 7 = 14,28 e sobram 4 centavos → 14,32) |
| RO-1b. Baixa de uma parcela: a fatura mostra o recebido e o saldo; com parcela paga ela não é cancelada | 1ª parcela (R$ 333,34) baixada em 12/01: fatura "emitida", recebido R$ 333,34, saldo R$ 666,66; cancelar → 400 PARCELA_PAGA; depois da 2ª: recebido R$ 666,67, saldo R$ 333,33; depois da 3ª: fatura "paga", recebido R$ 1.000,00, saldo R$ 0,00 | sim | defeito 208-03 corrigido: a fatura parcelada mostrava "recebido R$ 0,00 · saldo R$ 1.000,00" com parcela já paga (e o Pix/boleto do saldo sairia pelo total) |
| RO-1c. Cancelar fatura parcelada sem parcela paga: as cobranças das parcelas saem todas | fatura nº 34 (7 parcelas) cancelada → 200; cobranças depois: cancelado, cancelado, cancelado, cancelado, cancelado, cancelado, cancelado | sim |  |
| RO-8. Baixa com valor diferente: a menos é recusada, a mais entra como juros | 2ª parcela R$ 333,33: receber R$ 323,33 (R$ 10,00 a menos) → 409 E_DE_FATURA; informando "desconto de R$ 10,00" → 409 E_DE_FATURA; receber R$ 343,33 em 28/01, três dias depois do vencimento (R$ 10,00 a mais) → 200, lançamento "pago" com R$ 343,33 recebidos | sim | regra a decidir (não é defeito): não existe "desconto na liquidação" (abatimento ao receber); a parte de fatura só entra por recibo parcial e o resto continua em aberto |
| RO-2. Nota fiscal: os campos fiscais ficam guardados na fatura; nada é transmitido | gravar código de serviço 3.01, CNAE 7711000, município 5103403 → 200; situação da NFS-e: "nao_emitida" | sim | a emissão da NFS-e (numeração da prefeitura, cancelamento e substituição da nota) não existe no sistema: depende de certificado digital e da prefeitura (P-11). Cancelar/substituir a FATURA foi conferido na 1ª parte |
| RO-3. Carta de multa com modelo cadastrado: os campos são preenchidos com os dados da multa | modelo criado pela Frota → 200 (atendente → 403); texto: "Prezado(a) Cliente Ensaio 02, CPF/CNPJ 11122432674. O veículo Chevrolet Onix, placa ENS1A02, foi autuado em 05/12/2026 (Velocidade até 20% acima da máxima), auto AIT-ENSAIO-001, órgão DETRAN-MT. Valor da multa: R$ 195,23. LOCADORA"; campos sem valor: nenhum | sim |  |
| PD-7. PDF da carta de multa = texto da tela | PDF 200, 372 letras: placa sim, auto sim, cliente sim, valor 195,23 sim | sim |  |
| RO-4. Conta a pagar da multa ao órgão (CNPJ fictício): rascunho → confirmação → conta a pagar no Financeiro | rascunho de dezembro sem CNPJ: confirmar → 400 CNPJ; com CNPJ → "confirmada"; multa 2 (SEMOB Cuiabá, R$ 130,16): "confirmada"; gerar de novo → 409 JA_EXISTE; pela Frota → 403; contas a pagar: DETRAN-MT R$ 195,23 venc. 2027-01-15 placa ENS1A02 · SEMOB Cuiabá R$ 130,16 venc. 2027-01-25 placa ENS3C01 | sim |  |
| RO-4b. Multa repassada ao cliente: a receita do repasse e o custo (conta a pagar ao órgão) entram no mesmo carro | ENS3C01: repasse faturado R$ 156,19 (multa R$ 130,16 + 20% de taxa administrativa); conta a pagar ao órgão R$ 130,16 (venc. 25/01); rentabilidade de 01/12 a 31/01: "contas de fornecedor" do carro R$ 130,16 | sim | explica a observação da 1ª parte ("multa repassada entra como receita sem o custo"): o custo só aparece depois que o financeiro lança a conta a pagar ao órgão, e ela exige o CNPJ do órgão — em dezembro o rascunho ficou parado por falta dele. Não é defeito; fica a pendência de avisar a multa repassada que ainda não tem conta a pagar |
| RO-5. Carro substituto no Fleet: o contrato troca de placa sem perder o km já rodado | contrato B: ENS3C03 (saiu com 29000 km, devolvido com 29900 km = 900 km rodados) → ENS3C04 (entrou com 15900 km); hodômetro de partida ajustado: 15900 − 900 = 15000; contrato ficou com 15000; uso do titular encerrado em 2027-01-12 com 29900 km; titular "disponivel" com 29900 km; substituto "locado"; atendente → 403; sem motivo → MOTIVO | sim |  |
| RO-5b. A fatura do mês do contrato com substituição cobra uma mensalidade só e o km dos dois carros somados | mensalidade R$ 4.500,00; km do mês: 900 (titular) + 1500 (substituto) = 2400 km, franquia 2500; fatura nº 37 R$ 4.500,00 | sim |  |
| RO-6. Avaria achada na vistoria de locação sem pedido (Fleet): rascunho → financeiro confirma o valor → cobrança no Faturamento | vistoria nº 60 (ENS3C04): rascunho pela Frota → 200 (financeiro → 403; de novo → JA_EXISTE); 1 item (Lataria (amassados, riscos)); confirmar pela Frota → 403; sem valor → VALOR_EM_BRANCO; financeiro confirma R$ 350,00 → 200; cobranças avulsas a faturar: Empresa Ensaio 4 Ltda R$ 350,00 | sim |  |
| PD-5. PDF do laudo de vistoria = vistoria gravada | PDF 200, 1233 letras: placa sim, km 16600 sim, avaria anotada sim | sim |  |
| RO-7. Desconto comercial na fatura respeita a alçada de quem concede (≤10% todos · até 15% gerentes · até 20% Diretoria · acima só o administrador) | limites gravados: Gerente comercial 15%, Gerente financeiro 15%, Diretoria 20%; rascunho de R$ 1.000,00 — Financeiro: 12% → 403 ALCADA, 10% → 200, mais 1% (somaria 11%) → 403 ALCADA, total R$ 900,00; Gerente financeiro: 17% → 403 ALCADA, 15% → 200, total R$ 850,00; Diretoria 18% → 403 (o perfil não emite fatura); Administrador 25% → 200, total R$ 750,00 | sim |  |
| RO-7b. Desconto no contrato de frota (Fleet): só entra por quem pode mexer no Fleet | contrato master com 12% de desconto: Gerente comercial → 403 SEM_PERMISSAO; Administrador → 200 | sim | a faixa de 15 a 20% da Diretoria não tem onde ser usada: o perfil Diretoria é só leitura (não emite fatura, não fecha locação, não mexe no Fleet) — vai para a proposta dos perfis. No fechamento da locação a alçada foi conferida na 1ª parte (balcão acima de 10% recusado) |
| RO-9. Régua de cobrança em 25/01: a prévia traz as cobranças em aberto que caem numa etapa, nenhuma paga | 5 etapas ativas (D-3 (3 dia(s) antes), D0 (no vencimento), D+3 (3 dia(s) depois), D+10 (10 dia(s) depois), D+30 (30 dia(s) depois)); prévia: 3 mensagens (Fatura nº 34 D+3 · Fatura nº 35 D+3 · Fatura nº 33 D+0); mensagens já enviadas (histórico): 0 | sim | o DISPARO não foi simulado no servidor: a régua roda sozinha a cada 10 minutos de relógio real, não tem botão "enviar agora" e exige o WhatsApp conectado (não há modo simulado) e SMTP com certificado válido; o envio com canais simulados é coberto por test/finance-cobranca.test.js |
| PD-1. Contrato impresso = pedido aprovado | contrato CT-2027-00001 (página de impressão, 7517 letras): cliente sim, total 788,90 sim, número sim | sim |  |
| PD-1b. PDF da reserva = pedido aprovado | PDF 200 (1059 letras): código sim, cliente sim, total 788,90 sim | sim |  |
| PD-2. Fatura impressa = fatura da tela | fatura nº 31 (página de impressão, 806 letras): cliente sim, total 788,90 sim, vencimento 10/01/2027 sim | sim |  |
| PD-4. PDF do fechamento da locação = fechamento gravado | fechamento nº 25 (PDF 200, 526 letras): cliente sim, pedido sim, km rodado 300 sim, valor do fechamento 0,00 sim | sim |  |
| PD-3. Recibo impresso = recibo emitido | recibo nº 1 (página de impressão, 767 letras): cliente sim, valor 1.121,25 sim | sim |  |
| PD-6. PDF da medição do Fleet = fatura do mês | medição nº 1 (PDF 200, 1270 letras): placas ENS3C01 sim, ENS3C02 sim; total 9.120,00 sim; mensalidade 4.200,00 sim | sim |  |
| PD-8. PDF da requisição de compra = pedido de compra | requisição RQ-00001 / pedido PC-00001 (PDF 200, 728 letras): número sim; itens Filtro de óleo sim, Óleo 5W30 (litro) sim, Jogo de pastilhas di sim; total 2.960,00 sim | sim |  |
| PD-9. Relatório do BI exportado (Faturamento por período, "mês anterior") = tela = faturas de dezembro | arquivo 200 (3579 letras), período 2026-12-01 a 2026-12-31: 29 faturas na tela, 29 com o valor no arquivo; soma das faturas ativas na tela R$ 53.727,86; faturado em dezembro R$ 53.727,86 | sim | o relatório do BI em PDF só existe como anexo do envio agendado por e-mail (não há botão para baixar o PDF); sem e-mail de saída no ensaio, foi conferido o arquivo exportado (CSV) |
| PD-10. DRE impressa = DRE da tela | página de impressão 200 (595 letras): receitas 55.742,86 sim; custos 2.130,00 sim; resultado 53.612,86 sim | sim | observação de forma: a DRE impressa escreve o número sem ponto de milhar (55742,86 em vez de 55.742,86); o valor é o mesmo |
| PF-1. Todos os perfis prontos de Segurança foram testados | perfis prontos na tela de Segurança: 10 (atendente, comercial, financeiro, frota, gerente_financeiro, gerente_comercial, balcao, diretoria, crm_somente_ver, gestor); testados: 10, mais o administrador; 52 tarefas do dia a dia | sim |  |
| PF-2. O administrador consegue todas as tarefas | 52 de 52 | sim |  |
| PF-3. Tarefas que nenhum perfil pronto consegue (só o administrador) | 9: Aprovar o reajuste anual de uma conta fixa; Criar um contrato de frota; Calcular a medição do mês; Fechar o mês do contrato; Gerar o rascunho da fatura mensal; Aprovar o rascunho (emite a fatura); Fechar o mês na Contabilidade; Ver os alertas de integridade; Ver quem tem acesso a quê (Segurança) | sim | informativo: vai para a proposta de ajuste dos perfis (P-207k); nada foi mudado |
| PF-4. Diretoria é só leitura: não grava nada além do que todo funcionário grava | gravações que a Diretoria consegue: Abrir um pedido de reserva; Cadastrar ou corrigir um cliente; as de todo atendente: Abrir um pedido de reserva; Cadastrar ou corrigir um cliente | sim |  |
| PF-5. A matriz confirma o que o mês mostrou na prática | Balcão fecha a locação (sim) mas não registra a saída do carro (não); Frota registra a saída (sim) mas não fecha a locação (não); Gerente comercial aprova o pedido (sim) mas não gera o link de pagamento (não); Financeiro gera o link (sim) mas não aprova o pedido (não) | sim |  |
| P2-0. Nenhuma chamada saiu para a internet | 53 chamadas ao gateway, todas em http://127.0.0.1:43477/v3 (servidor falso local); 0 com chave errada | sim |  |

## Defeitos encontrados e corrigidos (cada um com teste que falha antes)

1. **208-01** Reserva paga online com cobrança no fechamento: a rentabilidade do carro contava só o pagamento online e
   **perdia a fatura de encerramento** (no ensaio: R$ 952,26 em vez de R$ 1.240,26). A fatura de encerramento já abate
   o pagamento online; o sistema a descontava de novo. (`src/frota/rentabilidade.js`)
2. **208-02** Fatura paga pela **baixa no Caixa** (o caminho de todo dia) aparecia paga com "recebido R$ 0,00 · saldo =
   total" na tela e na exportação. (`src/faturamento.js`)
3. **208-03** Fatura **parcelada** com parcela já paga mostrava "recebido R$ 0,00" e saldo igual ao total — e o
   Pix/boleto "do saldo" sairia pelo total, cobrando de novo a parcela paga. (`src/faturamento.js`)
4. **208-04** A **medição do Fleet** fechada não levava o hodômetro para o cadastro do carro: o carro alugado para
   empresa ficava meses com o km da entrega (revisão por km sem aviso). Agora o km do cadastro acompanha a medição
   fechada, só para cima. (`src/fleet-master/store.js`)
5. **208-05** **Carro substituto no Fleet**: ao trocar o carro, o km já rodado pelo carro que saiu **sumia** da medição
   do mês (o km de partida do contrato era regravado com o hodômetro do carro novo) — km excedente cobrado a menos. No
   teste: 800 km do titular + 700 km do substituto = 1.500 km; o sistema contava só 700. (`src/fleet-master/store.js`)

Ajuste de texto (regra igual): cancelar reserva **confirmada** respondia "Este pedido já está encerrado"; agora explica
que a reserva paga é cancelada pelo estorno no gateway. (`src/lion/reservations.js`)

Teste: `test/208-ensaio.test.js`. `npm test` inteiro: 2.104 testes, 0 falhas. Sem as correções, falham os testes 4 (208-01), 6 (208-02, e 208-03 no mesmo teste) e
7 (208-05, e 208-04 no mesmo teste) — conferido desfazendo as correções e rodando o arquivo.

## Regras a decidir (nada foi mudado) — com o número do ensaio

1. **Pagamento parcial de reserva.** Cobrança de R$ 627,20; chegaram R$ 313,60. A reserva não é confirmada (certo), mas
   os R$ 313,60 não aparecem no Financeiro, no Caixa nem na fila de conciliação. Onde esse dinheiro deve aparecer?
2. **Cancelar reserva já paga.** Não há botão de devolver dentro da plataforma: o financeiro estorna no painel do
   gateway e só então a reserva é cancelada (R$ 1.157,10 entraram e saíram da conta do gateway). Quer um botão
   "devolver o pagamento" na plataforma (para quem tem alçada)?
3. **Pagamento que chega depois de a aprovação vencer** (R$ 627,20). Vai para a conciliação; depois de "conciliado"
   (dinheiro devolvido por fora) o lançamento continua "pago", a conta do gateway continua com a entrada e a
   rentabilidade continua mostrando R$ 627,20 como adiantamento. Conciliar deve cancelar o lançamento e a entrada?
4. **Tarifa do gateway.** A conta do gateway no Caixa recebe o valor bruto (R$ 1.264,02) e a tarifa (R$ 1,99) fica só
   anotada "a lançar". No mês: R$ 15,92 de tarifas sem lançamento. Lançar a despesa da tarifa sozinha?
5. **Boleto pago com juros** (R$ 8.880,00 + R$ 44,40). Como o valor é diferente, a baixa nunca é automática. Aceitar
   automaticamente quando o valor pago for MAIOR e lançar a diferença como juros?
6. **Estorno de fatura paga** (R$ 4.500,00 no cartão). O Caixa é devolvido na hora, mas a fatura continua "paga" até
   uma pessoa clicar em "Estornar baixa". Reabrir a fatura sozinha?
7. **Pagamento em duplicidade** (baixa à mão + Pix de R$ 1.262,10). A baixa à mão não cancela o Pix em aberto; se o
   cliente pagar de novo, o segundo pagamento fica no gateway sem registro. Cancelar o Pix/boleto em aberto ao dar a
   baixa à mão? E o pagamento em dobro, aonde vai? No mês ficaram R$ 1.809,98 no gateway sem registro (313,60 +
   1.262,10 + 234,28 de um boleto cancelado que o cliente pagou depois).
8. **Caução capturada no cartão** (R$ 100,00 de "km excedente"). A captura não gera lançamento no Financeiro/Caixa e não
   abate a fatura de encerramento: a fatura cobrou os R$ 288,00 inteiros e o cliente ainda teve R$ 100,00 capturados.
   A captura deve virar recebimento e abater a fatura?
9. **Desconto ao receber.** Receber R$ 323,33 de uma parcela de R$ 333,33 é recusado; receber R$ 343,33 é aceito (juros).
   Não existe "desconto na liquidação". Criar, com a mesma alçada de desconto?
10. **Multa repassada sem conta a pagar.** O repasse (R$ 156,19) entra como receita do carro; o custo (R$ 130,16) só
    entra quando o financeiro lança a conta a pagar ao órgão, que exige o CNPJ do órgão. Avisar na integridade a multa
    cobrada do cliente que ainda não tem conta a pagar?
11. **Receita da locação que atravessa o mês.** Locação de 28/12 a 03/01 (R$ 2.228,70): a receita inteira entra em
    janeiro (emissão/vencimento), embora 4 das 6 diárias sejam de dezembro (já registrado na P-207d).
12. **Sobra de centavos do parcelamento.** R$ 100,00 em 7 vezes = 14,32 + 6 × 14,28: a sobra vai toda na 1ª parcela.
    Está bom assim?
13. **Faixa de desconto da Diretoria (15 a 20%)** não tem onde ser usada: o perfil Diretoria é só leitura (ver abaixo).
14. **Classificação contábil do pagamento online**: entra como receita na data do pagamento; a conta "Adiantamentos de
    clientes" do plano sugerido não é usada (pendência já registrada na P-54, para o contador).
15. **Reajuste anual aprovado depois de o mês ser gerado**: a conta de janeiro (R$ 3.500,00) já gerada não muda; só
    fevereiro sai com R$ 3.657,50. A equipe precisa lembrar de corrigir janeiro à mão.

Observações de forma (sem pendência): a DRE impressa escreve os valores sem ponto de milhar (55742,86); o relatório do
BI em PDF só existe como anexo do envio agendado por e-mail (não há botão para baixar).

> Frente 211: as duas foram resolvidas — os relatórios impressos (DRE, balancete e os demais) escrevem os valores com
> ponto de milhar, e o relatório salvo do BI ganhou o botão **⬇️ PDF** (`GET /api/bi/salvos/:id/exportar.pdf`).
> Teste: `test/211-b-impressos-bi-regua.test.js`.

## Perfis prontos (P-207k): matriz "tarefa do dia a dia → quem consegue"

As leituras foram feitas de verdade. As gravações foram tentadas com um pedido que não grava nada (número inexistente
ou dados em branco): quem não tem a permissão recebe "Sem permissão"; quem tem passa da porta. ✔ consegue · — não
consegue. **Nenhuma permissão foi alterada.**

| Tarefa do dia a dia | Atendente | CRM: somente ver | Balcão | Comercial | Gerente comercial | Financeiro | Gerente financeiro | Frota | Gestor | Diretoria | Administrador |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| **Atendimento e vendas** |  |  |  |  |  |  |  |  |  |  |  |
| Ver os pedidos de reserva | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| Fazer uma cotação | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| Abrir um pedido de reserva | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| Aprovar um pedido de reserva | — | — | — | ✔ | ✔ | — | — | — | ✔ | — | ✔ |
| Gerar o link de pagamento da reserva (Pix/cartão) | — | — | — | — | — | ✔ | ✔ | — | — | — | ✔ |
| Cancelar um pedido de reserva aberto por outra pessoa | — | — | — | ✔ | ✔ | — | — | — | ✔ | — | ✔ |
| Ver o cadastro de clientes | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| Cadastrar ou corrigir um cliente | ✔ | — | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| Ver os contratos | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| Emitir o contrato da locação | — | — | ✔ | ✔ | ✔ | — | — | — | — | — | ✔ |
| **Balcão e pátio** |  |  |  |  |  |  |  |  |  |  |  |
| Ver a frota (onde está cada carro) | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| Registrar a saída do carro (entrega ao cliente) | — | — | — | — | — | — | — | ✔ | — | — | ✔ |
| Registrar a devolução do carro | — | — | — | — | — | — | — | ✔ | — | — | ✔ |
| Fazer a vistoria (saída ou devolução) | — | — | — | — | — | — | — | ✔ | — | — | ✔ |
| Ver a prévia do fechamento da locação | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| Fechar a locação (km, combustível, avarias) | — | — | ✔ | — | — | — | — | — | — | — | ✔ |
| Segurar a caução no cartão na retirada | — | — | — | — | — | ✔ | ✔ | ✔ | — | — | ✔ |
| Cobrar (capturar) parte da caução | — | — | — | — | — | ✔ | ✔ | — | — | — | ✔ |
| **Frota** |  |  |  |  |  |  |  |  |  |  |  |
| Cadastrar um carro | — | — | — | — | — | — | — | ✔ | — | — | ✔ |
| Abrir uma ordem de serviço na oficina | — | — | — | — | — | — | — | ✔ | — | — | ✔ |
| Lançar uma multa de trânsito | — | — | — | — | — | — | — | ✔ | — | — | ✔ |
| Aprovar o orçamento de uma ordem de serviço | — | — | — | — | — | — | — | — | ✔ | — | ✔ |
| Pedir uma compra (peça, material) | — | — | — | — | — | ✔ | ✔ | ✔ | — | — | ✔ |
| Aprovar um pedido de compra | — | — | — | — | — | — | — | — | ✔ | — | ✔ |
| Ver os sinistros | — | — | — | — | — | — | — | ✔ | ✔ | ✔ | ✔ |
| Ver o lucro por carro (rentabilidade) | — | — | — | — | — | ✔ | ✔ | — | ✔ | ✔ | ✔ |
| **Financeiro** |  |  |  |  |  |  |  |  |  |  |  |
| Ver as contas a receber e a pagar | — | — | — | — | — | ✔ | ✔ | — | ✔ | ✔ | ✔ |
| Dar baixa em um recebimento | — | — | — | — | — | ✔ | ✔ | — | — | — | ✔ |
| Ver as faturas | — | — | — | — | — | ✔ | ✔ | — | ✔ | ✔ | ✔ |
| Emitir fatura | — | — | — | — | — | ✔ | ✔ | — | — | — | ✔ |
| Gerar Pix/boleto de uma fatura | — | — | — | — | — | ✔ | ✔ | — | — | — | ✔ |
| Cancelar uma fatura | — | — | — | — | — | ✔ | ✔ | — | — | — | ✔ |
| Estornar a baixa de uma fatura | — | — | — | — | — | ✔ | ✔ | — | — | — | ✔ |
| Lançar a conta a pagar da multa ao órgão | — | — | — | — | — | ✔ | ✔ | — | — | — | ✔ |
| Ver os saldos das contas e do caixa | — | — | — | — | — | ✔ | ✔ | — | ✔ | ✔ | ✔ |
| Ver a fila de pagamentos online a conciliar | — | — | — | — | — | ✔ | ✔ | — | — | — | ✔ |
| Ver a régua de cobrança | — | — | — | — | — | ✔ | ✔ | — | ✔ | ✔ | ✔ |
| Fazer um acordo com cliente em atraso | — | — | — | — | — | ✔ | ✔ | — | — | — | ✔ |
| Gerar as contas fixas do mês (recorrentes) | — | — | — | — | — | ✔ | ✔ | — | — | — | ✔ |
| Aprovar o reajuste anual de uma conta fixa | — | — | — | — | — | — | — | — | — | — | ✔ |
| **Fleet (frota para empresas)** |  |  |  |  |  |  |  |  |  |  |  |
| Ver os contratos de frota | — | — | — | — | — | — | — | — | ✔ | ✔ | ✔ |
| Criar um contrato de frota | — | — | — | — | — | — | — | — | — | — | ✔ |
| Calcular a medição do mês | — | — | — | — | — | — | — | — | — | — | ✔ |
| Fechar o mês do contrato | — | — | — | — | — | — | — | — | — | — | ✔ |
| Gerar o rascunho da fatura mensal | — | — | — | — | — | — | — | — | — | — | ✔ |
| Aprovar o rascunho (emite a fatura) | — | — | — | — | — | — | — | — | — | — | ✔ |
| **Gestão** |  |  |  |  |  |  |  |  |  |  |  |
| Ver os indicadores (BI) | — | — | — | — | — | ✔ | ✔ | — | ✔ | ✔ | ✔ |
| Ver o painel da Diretoria | — | — | — | — | — | — | — | — | ✔ | ✔ | ✔ |
| Ver a Contabilidade (balancete, DRE) | — | — | — | — | — | ✔ | ✔ | — | ✔ | ✔ | ✔ |
| Fechar o mês na Contabilidade | — | — | — | — | — | — | — | — | — | — | ✔ |
| Ver os alertas de integridade | — | — | — | — | — | — | — | — | — | — | ✔ |
| Ver quem tem acesso a quê (Segurança) | — | — | — | — | — | — | — | — | — | — | ✔ |

Tarefas por perfil: Atendente 8/52 · CRM: somente ver 7/52 · Balcão 10/52 · Comercial 11/52 · Gerente comercial 11/52 · Financeiro 28/52 · Gerente financeiro 28/52 · Frota 17/52 · Gestor 22/52 · Diretoria 18/52 · Administrador 52/52.

### O que a matriz mostra, em linguagem simples

- **Entregar o carro exige duas pessoas.** O Balcão emite o contrato e fecha a locação, mas não registra a saída, a
  devolução nem a vistoria (só a Frota). A Frota registra tudo isso, mas não fecha a locação.
- **Vender e receber exige duas pessoas.** Quem aprova a reserva (Comercial, Gerente comercial, Gestor) não gera o link
  de pagamento; quem gera o link (Financeiro) não aprova a reserva.
- **Fleet (frota para empresas) não tem dono.** Nenhum perfil pronto cria contrato, calcula a medição, fecha o mês ou
  emite a fatura mensal: só o administrador. Gestor e Diretoria só veem.
- **Gerente financeiro = Financeiro** e **Gerente comercial = Comercial** nas 52 tarefas: o que muda entre eles está
  fora destas tarefas e na faixa de desconto (o gerente autoriza até 15%).
- **Só o administrador**: aprovar o reajuste anual, fechar o mês na Contabilidade, ver os alertas de integridade, ver
  Segurança, e tudo do Fleet.
- **Diretoria** é só leitura (e abre pedido/cadastra cliente como todo funcionário): a faixa de desconto de 20% dela não
  é usada em lugar nenhum.
- **Frota** não vê o lucro por carro (rentabilidade) — só Financeiro, Gestor e Diretoria veem.
- **Aprovar orçamento de oficina e pedido de compra**: só Gestor e administrador.

### Proposta objetiva de ajuste (para o dono decidir; nada aplicado)

1. **Balcão**: acrescentar registrar saída, devolução e vistoria do carro ("Frota: editar"), para uma pessoa só fazer a
   entrega e a devolução completas.
2. **Gerente comercial**: acrescentar fechar a locação e gerar o link de pagamento da reserva.
3. **Criar o perfil "Fleet"** (ou incluir no Gerente comercial e no Financeiro): o comercial cria/altera o contrato de
   frota e troca o carro; o financeiro calcula a medição, fecha o mês, gera o rascunho e aprova a fatura.
4. **Gerente financeiro**: acrescentar aprovar o reajuste anual e fechar o mês na Contabilidade (hoje só o
   administrador).
5. **Gestor e Gerente financeiro**: acrescentar ver os alertas de integridade.
6. **Frota**: acrescentar ver a rentabilidade por carro (decidir se o pessoal da frota deve ver valores).
7. **Diretoria**: decidir se continua só leitura; se sim, a faixa de desconto de 15 a 20% precisa ser dada a alguém
   que opere (ou a Diretoria ganha "aprovar desconto" sem operar).

## O que não foi possível simular

- **Disparo da régua de cobrança pelo servidor**: a régua roda sozinha a cada 10 minutos de relógio real, não tem botão
  "enviar agora", exige WhatsApp conectado (não há modo simulado no servidor) e SMTP com certificado válido (um
  receptor local não passa). Conferida a prévia (quem receberia o quê); o envio com canais simulados é coberto por
  `test/finance-cobranca.test.js`.
- **Nota fiscal (NFS-e)**: a plataforma não emite (depende de certificado e prefeitura, P-11). Conferidos os campos
  fiscais guardados na fatura; numeração/cancelamento/substituição de NOTA não existem. Cancelar/substituir FATURA foi
  conferido na 1ª parte.
- **Relatório do BI em PDF**: só sai como anexo de e-mail agendado; conferido o arquivo exportado (CSV).
- **Desconto com alçada** na Tarifa Acordo e nos cupons de marketing: não exercitados nesta parte (a Tarifa Acordo e o
  fechamento da locação foram conferidos na 1ª parte; fatura e Fleet nesta).
- **Cartão de crédito de verdade, antifraude, prazo de compensação e repasse do gateway**: o gateway é simulado.
- **Encerramento anual do resultado** (lançamento de apuração de 2026): não executado — falta escolher a conta de
  apuração (decisão do contador). O fechamento do mês de dezembro e a abertura de janeiro foram conferidos.
- **Coerência do pagamento online no painel da Diretoria e no BI por indicador**: conferidos Rentabilidade, Financeiro,
  Caixa e Contabilidade (DRE); os painéis não foram comparados indicador a indicador em janeiro.

## Frente 231 — item 13 e o alerta das multas (25/12/2026)

Desde a frente 211 a conferência de integridade tem o alerta "Multa cobrada do cliente sem a conta a pagar ao órgão
lançada", e o item 13 (fim de dezembro) deixou de fechar porque o roteiro não o esperava. O alerta **está certo**: no
fim de dezembro as duas multas do ensaio (AIT-ENSAIO-001 e 002) já foram cobradas do cliente e nenhuma tem a conta a
pagar ao órgão confirmada — a da primeira ficou em rascunho (confirmar exige o CNPJ do órgão) e a da segunda só é
lançada em janeiro (RO-4). A plataforma não mudou; o roteiro mudou:

| Conferência | Conta | Fecha? |
|---|---|---|
| 13. Conferência de integridade do sistema no fim do mês | "Contrato ativo de um pedido cancelado, recusado ou expirado: 2" **e** "Multa cobrada do cliente sem a conta a pagar ao órgão lançada: 2" — o total esperado das multas é contado pelo roteiro (multas cobradas em dezembro sem a conta ao órgão confirmada) | sim |
| RO-4c (nova). O alerta das multas some quando as contas ao órgão são confirmadas | antes de confirmar: 2; depois de confirmar as duas: 0 | sim |

Resultado de `node scripts/ensaio-mes.mjs --parte2` (duas execuções, iguais; a segunda com `--manter`): **121 conferências, 0 que não fecham,
0 achados; 1.567 chamadas à API** (antes: 120 conferências, 1 que não fecha, 1.565 chamadas).
