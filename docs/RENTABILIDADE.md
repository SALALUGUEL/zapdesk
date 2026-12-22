# 📈 Rentabilidade por carro

Frota › aba **📈 Rentabilidade**. Aparece para administradores e para quem tem o painel executivo ("Aprova reservas") ou o **Financeiro** em Ajustes › Usuários. Código: `src/frota/rentabilidade.js`.

## Como cada número é calculado (no período escolhido)
- **Receita** = valor da locação lançado na saída/devolução do carro (rateado pelos dias que caem no período) + cobranças de clientes do 💰 Financeiro com a **placa** preenchida.
- **Custos** = manutenções **feitas** + peças do estoque usadas no carro + pagamentos a fornecedores do Financeiro com a placa + multas marcadas "não cobrar" + **custo fixo mensal** do carro (rateado pelos dias; parcela, rastreador e outros) + **seguro e IPVA/licenciamento** dos documentos do carro, rateados pela vigência (149) + **combustível** pago pela empresa + **pedágios** (M12).
  - OS de manutenção concluída (docs/MANUTENCAO.md) entra como manutenção feita, na data da conclusão. A conta a pagar que a OS gera no Financeiro (`source = manutencao`) **não** entra de novo em "fornecedores".
  - Peça do 📦 estoque (docs/COMPRAS-ESTOQUE.md) entra pela **saída do estoque** com o veículo (direto ou numa OS), pelo custo médio, menos as devoluções (campo `stock_parts_cents`, somado em manutenção). A conta a pagar da compra (`source = compras`) **não** entra.
  - A conta a pagar da **compra do carro** (`source = frota_compra`, 122, docs/FROTA.md) **não** entra: a depreciação do TCO já é esse custo. Lançamento antigo com a placa conta até ser reclassificado no quadro do TCO.
  - **Seguro e IPVA/licenciamento (149)**: entram pelos **documentos do carro** (seguro, IPVA e CRLV com valor, não cancelados), rateados pela vigência — apólice anual ÷ 12 por mês, IPVA/licenciamento nos 12 meses do exercício; sem vigência, o valor inteiro no mês da data do documento (sinalizado). Campos `insurance_cents`, `vehicle_taxes_cents`, `docs_cents`. Função única: `src/frota/custos-documentos.js` (detalhes em docs/FROTA.md › "Seguro e IPVA no custo do carro").
  - Conta a pagar **ligada a um documento do carro** (`vehicle_doc_id`) ou gerada por ele (`source = frota_doc`) **não** entra em "fornecedores": é o pagamento do documento.
  - **Apólice dividida entre os carros (150, P-64)**: o prêmio de cada apólice de 🛡️ Sinistros e seguros é **dividido automaticamente** entre os carros cobertos, dia a dia, e a parte de cada carro entra no **seguro** dele (`insurance_cents`; a parte das apólices também em `insurance_policy_cents`). Documento de seguro **ligado à apólice** não soma (a divisão substitui); documento sobreposto ainda não ligado soma junto e mostra aviso para ligar. Regras em docs/FROTA.md › "Apólice coletiva dividida entre os carros".
  - A **conta a pagar do prêmio** lançada pela apólice (docs/SINISTROS.md, `fin_entry_id` da apólice, `source = seguro` / `source_ref = apolice:N`) **não** entra em nada, mesmo que alguém ponha a placa nela: é o pagamento da apólice. Desde a 156, a **parcela do prêmio lançada à mão** no Financeiro com a placa e **ligada à apólice** por uma pessoa (`fin_entries.insurance_policy_id`) também não entra; não ligada, conta em "fornecedores" e aparece como possível parcela para ligar. Cobrança de franquia/avaria de sinistro ao cliente (com a placa) entra como receita.
  - **Combustível e pedágio** (docs/COMBUSTIVEL-LOGISTICA.md, M12): entram direto dos lançamentos da aba ⛽, que são o **único caminho** desses custos.
    - Combustível: abastecimentos ativos pagos pela empresa (`fuel_cents`). "Pago pelo cliente" e cancelados não entram.
    - Pedágios: todos os ativos, porque a tag é da empresa (`tolls_cents`). Os "a repassar" aparecem à parte em `tolls_pending_cents` e não descontam.
    - Conta a pagar com `source` `combustivel`/`pedagio` **não** entra em "fornecedores".
    - A conta a **receber** do repasse de pedágio (`source = pedagio`, com a placa) entra como **receita** só quando é lançada.
    - Não lance a fatura do cartão de combustível com a placa como conta a pagar manual: ela contaria duas vezes. Lance sem placa.
- **Resultado** = receita − custos; **por mês** = resultado ÷ meses na frota no período; **margem** = resultado ÷ receita.
- **Ocupação** = dias locado (locação ou carro substituto) ÷ dias na frota (a partir da data de compra ou do cadastro).
- Também: receita por dia locado, custo de manutenção por km e km rodados.
- Multas ainda a cobrar aparecem à parte e não descontam.

Alertas: ocupação abaixo de 50%, prejuízo no período e manutenção acima de 40% da receita. Avisa quando um carro ficou locado sem valor lançado e quando falta o custo fixo. A ficha do carro avisa "Revise o custo fixo mensal" quando o carro tem custo fixo e documento de seguro/IPVA com valor (até alguém confirmar "Já revisei").

## Reserva paga online (frente 183, P-54 — decisão do dono de 22/12/2026)

- O pagamento online de uma reserva (lançamento `reserva_online` do Financeiro) entra como **receita do carro utilizado na reserva**: o carro da primeira saída (`locacao`) ligada ao pedido.
- Enquanto a reserva **não tem carro retirado**, o valor aparece como **"Adiantamento de clientes"** — cartão e aviso próprios na tela, `totals.adiantamento_clientes_cents` e a lista `adiantamentos` na API — e **não conta como receita de nenhum carro**.
- **Sem contar em dobro:** do valor pago sai o que já entra por outro caminho da mesma reserva — o valor da locação lançado nas saídas do pedido e as faturas do pedido/contrato cuja cobrança tem placa. Só a diferença (nunca negativa) entra pelo pagamento. A placa copiada para o lançamento pela decisão anterior (gatilhos da 172) não soma de novo: o lançamento `reserva_online` é tratado só por esta regra.
- **Estorno** do pagamento no gateway cancela o lançamento e ele sai da receita e do adiantamento.
- Funcionário restrito (ou filtro de regional): vê os adiantamentos das suas unidades (unidade do lançamento).
- **Só leitura:** nenhum lançamento financeiro ou contábil é criado ou alterado. A classificação contábil do adiantamento (passivo até a retirada) é do contador — pendência.
- Código: `reservaOnline()` em `src/frota/rentabilidade.js`. Testes: `test/183-reserva-online-rentabilidade.test.js`.

## O que preencher
- Veículo › Editar dados › **Custos**: valor e data de compra e **custo fixo mensal** (parcela + rastreador + outros; **sem** seguro e IPVA, que vêm dos documentos do carro desde a 149).
- Detalhe do carro › 📄 Documentos: **seguro** com valor e vigência; **IPVA** (e licenciamento com valor) com valor e exercício.
- Na saída (ou na devolução): **Valor da locação** — ou lance a cobrança no Financeiro com a placa. Use um dos dois para não contar em dobro.
- Manutenções com o valor.

API: `GET /api/frota/rentabilidade?periodo=30|90|180|365|mes|ano` ou `?de=AAAA-MM-DD&ate=AAAA-MM-DD`.

## Ligações entre módulos (107)

Ver [LIGACOES.md](LIGACOES.md): carros do contrato público, nota → fatura, requisição da OS, pneus pelo Compras, conta a receber da venda do carro e defesa/recurso de multa com modelo do Jurídico.
