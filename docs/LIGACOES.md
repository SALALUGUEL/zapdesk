# Ligações entre módulos — rodada 2 (migração 107)

Código: `src/ligacoes.js` (rotas em `/api/ligacoes`) e `public/ligacoes.js` (caixas dentro das telas dos outros módulos).
Testes: `test/ligacoes-modulos.test.js`. Tudo é aditivo: cada ligação roda em try/catch e nenhuma tela antiga depende dela.
Nenhuma ação desta página é feita pelo Lion: todas exigem permissões de pessoa (Lion só tem `reservas.*` e `crm.ver`).

## 1) Licitações → Frota (carros do contrato público)
- Tabela `gov_contract_vehicles`: carro, papel (titular/reserva), início, fim, motivo, substituição (`replaces_id`/`replaced_by_id`).
- Um carro só fica em um contrato ativo por vez (índice único parcial; erro `CARRO_EM_CONTRATO`).
- Encerrar e substituir pedem motivo. Aviso quando titulares ≠ quantidade do contrato.
- Aparece na **linha do tempo do carro** (Frota › carro › 🏛️ Contrato público) e em `GET /api/ligacoes/frota/veiculos/:id/contratos-publicos`.
- Permissões: ver = `licitacoes.ver`; alterar = `licitacoes.editar`. Respeita o escopo de unidade do usuário.

Passo a passo: Licitações › Contratos › abrir o contrato › caixa "🚗 Carros do contrato" › escolher o carro, o papel e a data › **Alocar**. Para trocar, **Substituir** na linha do carro; para tirar, **Encerrar** (motivo obrigatório).

## 2) Licitações → Faturamento/Financeiro (nota da medição → fatura)
- Na caixa "🧾 Notas → Faturamento" do contrato, **Gerar fatura** chama o `issueInvoice` do Faturamento (opção de criar a cobrança no Financeiro).
- Uma fatura viva por nota (`gov_invoices.billing_invoice_id`; erro `JA_FATURADA`). Se a fatura for cancelada, pode gerar de novo.
- Nota já recebida não cria cobrança no Financeiro (`NOTA_RECEBIDA`). Vencimento padrão = emissão + prazo de pagamento do contrato.
- O CNPJ do órgão fica guardado no contrato (`gov_contracts.organ_doc`).
- A fatura mostra a origem ("Contrato público …") no detalhe do Faturamento.
- Permissões: `licitacoes.editar` + `faturamento.emitir`.

## 3) Compras ↔ OS, pneus e custo
- **Requisição da OS**: Manutenção › OS aberta › "🛒 Requisições de compra desta OS" › peça (item do estoque ou descrição) › **Abrir requisição**. Liga a requisição à OS e ao carro (`purchases.work_order_id`, `vehicle_id`) e registra nos dois históricos. Mesma peça numa requisição em andamento da mesma OS → `JA_REQUISITADO`. Permissões: `compras.solicitar` + `manutencao.ver`.
- **Pneus pelo Compras** (opcional): no pedido recebido, linha de item do estoque da categoria `pneu` › **Cadastrar pneus** (um nº de fogo por unidade, nunca além do recebido). O pneu vai para a aba 🛞 com o custo da compra e a ligação ao item/local do estoque. Quando ele é montado num carro por quem tem `estoque.movimentar`, sai do estoque com o carro (uma vez só). O cadastro manual na aba Pneus continua igual.
- **Rentabilidade/TCO**: pneus manuais contam pela aba Pneus; pneus do estoque contam só pela saída do estoque — nunca nos dois. Recapagem e conserto contam pela aba Pneus. OS em garantia aceita aparece só como informação (`warranty_os_cents`).

## 4) Frota → Financeiro (conta a receber da venda)
- Desmobilização concluída com valor › caixa "💰 Conta a receber da venda" › confirmar o valor › **Lançar no Financeiro**.
- Uma por venda (`fleet_disposals.fin_entry_id` + `source='frota_venda'`, `source_ref='desmobilizacao:<id>'`; erro `JA_LANCADA`).
- Sem placa no lançamento: não vira receita de locação na Rentabilidade; a Contabilidade não propõe receita para ela (a baixa do carro já lança a venda).
- Permissão: `financeiro.editar` (pessoa).

## 5) Jurídico (defesa/recurso da multa)
- Frota › multa › "⚖️ Defesa / recurso" › etapa (defesa prévia, JARI, CETRAN, outro) + modelo › **Montar com o modelo**.
- Só lista modelos do Jurídico que usam campos `{{multa.*}}`; sem eles, mostra o aviso para cadastrar. **O sistema não tem texto jurídico pronto.**
- Reaproveita o processo do Jurídico ligado à multa ou abre um (tipo trânsito) e grava o documento gerado (`fleet_fine_legal_docs`). Nada é enviado ao órgão.
- Campos novos do modelo: `multa.hora`, `multa.local`, `multa.descricao`, `multa.codigo`, `multa.valor`, `multa.pontos`, `multa.notificacao`, `multa.condutor`, `multa.veiculo`, `multa.renavam`, `multa.chassi`.
- Permissão: `juridico.gerenciar`.

## Rotas
| Método | Rota |
|---|---|
| GET/POST | `/api/ligacoes/licitacoes/contratos/:id/veiculos` |
| POST | `/api/ligacoes/licitacoes/alocacoes/:id/encerrar`, `/substituir` |
| GET | `/api/ligacoes/licitacoes/veiculos` |
| GET | `/api/ligacoes/frota/veiculos/:id/contratos-publicos` |
| GET | `/api/ligacoes/licitacoes/contratos/:id/faturas` |
| POST | `/api/ligacoes/licitacoes/notas/:id/faturar` |
| GET/POST | `/api/ligacoes/os/:id/requisicoes`, `/os/:id/requisicao` |
| GET | `/api/ligacoes/compras/pedidos/:id` |
| POST | `/api/ligacoes/compras/recebimentos/linhas/:id/pneus` |
| GET/POST | `/api/ligacoes/desmobilizacao/:id/conta-receber` |
| GET/POST | `/api/ligacoes/multas/:id/juridico`, `/multas/:id/defesa` |
