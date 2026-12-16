# 📈 Rentabilidade por carro

Frota › aba **📈 Rentabilidade**. Aparece para administradores e para quem tem o painel executivo ("Aprova reservas") ou o **Financeiro** em Ajustes › Usuários. Código: `src/frota/rentabilidade.js`.

## Como cada número é calculado (no período escolhido)
- **Receita** = valor da locação lançado na saída/devolução do carro (rateado pelos dias que caem no período) + cobranças de clientes do 💰 Financeiro com a **placa** preenchida.
- **Custos** = manutenções **feitas** + peças do estoque usadas no carro + pagamentos a fornecedores do Financeiro com a placa + multas marcadas "não cobrar" + **custo fixo mensal** do carro (rateado pelos dias).
  - OS de manutenção concluída (docs/MANUTENCAO.md) entra como manutenção feita, na data da conclusão. A conta a pagar que a OS gera no Financeiro (`source = manutencao`) **não** entra de novo em "fornecedores".
  - Peça do 📦 estoque (docs/COMPRAS-ESTOQUE.md) entra pela **saída do estoque** com o veículo (direto ou numa OS), pelo custo médio, menos as devoluções (campo `stock_parts_cents`, somado em manutenção). A conta a pagar da compra (`source = compras`) **não** entra.
  - Prêmio de seguro lançado pela apólice (docs/SINISTROS.md, `source = seguro`) **não** entra: o seguro já está no custo fixo mensal. Cobrança de franquia/avaria de sinistro ao cliente (com a placa) entra como receita.
- **Resultado** = receita − custos; **por mês** = resultado ÷ meses na frota no período; **margem** = resultado ÷ receita.
- **Ocupação** = dias locado (locação ou carro substituto) ÷ dias na frota (a partir da data de compra ou do cadastro).
- Também: receita por dia locado, custo de manutenção por km e km rodados.
- Multas ainda a cobrar aparecem à parte e não descontam.

Alertas: ocupação abaixo de 50%, prejuízo no período e manutenção acima de 40% da receita. Avisa quando um carro ficou locado sem valor lançado e quando falta o custo fixo.

## O que preencher
- Veículo › Editar dados › **Custos**: valor e data de compra e **custo fixo mensal** (parcela + seguro + IPVA/licenciamento ÷ 12 + rastreador).
- Na saída (ou na devolução): **Valor da locação** — ou lance a cobrança no Financeiro com a placa. Use um dos dois para não contar em dobro.
- Manutenções com o valor.

API: `GET /api/frota/rentabilidade?periodo=30|90|180|365|mes|ano` ou `?de=AAAA-MM-DD&ate=AAAA-MM-DD`.
