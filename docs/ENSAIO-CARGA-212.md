# Ensaio de uso simultâneo e de carga (frente 212)

Tudo **local**, com **dados fictícios**, no **servidor de verdade** (só HTTP com cookie, como a tela), com a rede externa
bloqueada e o gateway de pagamento falso de `test/apoio-asaas-falso.js`. Nada de produção foi tocado.

- Roteiro pesado (fora do `npm test` e da imagem): `node scripts/ensaio-carga.mjs --corridas [--reps=30]` e
  `node scripts/ensaio-carga.mjs --carga [--minutos=5]` (partes em `scripts/ensaio-carga-*.mjs`).
- Testes rápidos dos defeitos achados (dentro do `npm test`, ~6 s): `test/212-simultaneo.test.js` e `test/212-listas.test.js`.

## 1. Por que quase nada "corre"

O servidor é **um processo só** e o banco (SQLite) é síncrono: uma rota que **confere e grava sem esperar nada de fora**
termina antes de a próxima começar. Por isso o duplo clique em baixa, fatura, contrato, recibo, estorno, fechamento… já era
recusado pela conferência de situação. Corrida de verdade só existe onde a rota **espera um serviço de fora no meio**
(o gateway de pagamento) — e foi exatamente ali que o ensaio achou defeito — e onde a "corrida" dura minutos: duas pessoas
com a **mesma ficha aberta**.

## 2. Corridas (dois pedidos no mesmo instante)

Cada cenário é preparado em série e as ações são disparadas **juntas**; nas repetições pares pela mesma pessoa (duplo
clique), nas ímpares por pessoas diferentes. Depois confere-se o banco. Rodada final: **51 cenários, 1.246 repetições,
nenhum defeito**. "Respostas" = os códigos HTTP dos pedidos disputados (200 = aceito; 400/403/409 = recusado).

| Cenário | Repetições | Respostas | Resultado |
|---|---|---|---|
| Duas pessoas aprovam o MESMO pedido de reserva | 30 | 200 + 400 ×30 | ✔ |
| Duas atendentes aprovam, juntas, dois pedidos para o ÚLTIMO carro da categoria no mesmo período | 30 | 200 + 409 ×30 | ✔ |
| Duas saídas do MESMO carro (duas locações diferentes) | 30 | 200 + 409 ×30 | ✔ |
| Duplo clique na saída do carro (mesma locação) | 30 | 200 + 409 ×30 | ✔ |
| Duplo envio de "emitir contrato" | 30 | 200 + 400 ×30 | ✔ |
| Duplo envio da devolução do carro | 30 | 200 + 400 ×30 | ✔ |
| Duplo envio de "fechar a locação" | 30 | 200 + 409 ×30 | ✔ |
| Duplo envio de "gerar fatura" da locação (Faturamento em lote) | 30 | 200 + 200 ×30 | ✔ |
| Duplo envio de "emitir" o rascunho da fatura | 30 | 200 + 400 ×30 | ✔ |
| Duplo envio de "emitir" fatura PARCELADA (3 parcelas) | 30 | 200 + 400 ×30 | ✔ |
| Duplo envio do desconto de 10% no rascunho (limite do financeiro: 10%) | 30 | 200 + 403 ×30 | ✔ |
| Duplo envio de "cancelar fatura" | 30 | 200 + 400 ×30 | ✔ |
| Duplo envio da baixa (recebimento) da mesma cobrança | 30 | 200 + 400 ×30 | ✔ |
| Duplo envio de "marcar fatura como paga" | 30 | 200 + 400 ×30 | ✔ |
| Duplo envio do estorno de uma baixa | 30 | 200 + 400 ×30 | ✔ |
| Duplo envio de recibo pelo valor TOTAL da fatura | 30 | 200 + 400 ×30 | ✔ |
| Duplo envio da baixa PARCIAL de uma cobrança avulsa (o saldo vira cobrança nova) | 30 | 200 + 409 ×30 | ✔ |
| Duas pessoas salvam JUNTAS a ficha do mesmo cliente (cada uma mudou um campo) | 30 | 200 + 409 ×30 | ✔ |
| Duas pessoas salvam JUNTAS a ficha do mesmo carro | 30 | 200 + 409 ×30 | ✔ |
| Duplo envio de "gerar link/Pix de pagamento" da fatura | 30 | 200 + 409 ×30 | ✔ |
| Duplo envio de "gerar link de pagamento" da reserva aprovada | 30 | 200 + 409 ×30 | ✔ |
| O MESMO aviso de pagamento do gateway chega duas vezes juntas | 30 | 200 + 200 ×30 | ✔ |
| Dois avisos DIFERENTES do mesmo pagamento (recebido + confirmado) chegam juntos | 30 | 200 + 200 ×30 | ✔ |
| Aviso de pagamento do gateway chega JUNTO com a baixa manual da mesma cobrança | 30 | 200 + 400 ×30 | ✔ |
| Duplo envio da caução em dinheiro na saída | 30 | 200 + 409 ×30 | ✔ |
| Duplo envio de "liberar a caução" | 30 | 200 + 409 ×30 | ✔ |
| Duplo envio da caução no cartão (pré-autorização no gateway) | 30 | 200 + 409 ×30 | ✔ |
| Duplo envio de "capturar a caução" (cobrança no cartão do cliente) | 30 | 200 + 409 ×30 | ✔ |
| Duplo envio de "liberar a caução" do cartão (remove a pré-autorização no gateway) | 30 | 200 + 409 ×30 | ✔ |
| Uma pessoa CAPTURA e outra LIBERA a mesma caução no mesmo instante | 30 | 200 + 409 ×30 | ✔ |
| Duplo envio de "cancelar a cobrança" (Pix/boleto) no gateway | 30 | 200 + 409 ×30 | ✔ |
| Duplo envio de "lançar multa" (mesmo auto de infração) | 30 | 200 + 409 ×30 | ✔ |
| Duplo envio do repasse da multa ao cliente (fatura da multa) | 30 | 200 + 200 ×30 | ✔ |
| Duplo envio de "gerar conta a pagar" da multa (rascunho) e da confirmação | 30 | 200 + 409 ×30 | ✔ |
| Duplo envio de "emitir pedido de compra" (requisição → pedido) | 30 | 200 + 409 ×30 | ✔ |
| Duplo envio do recebimento da mercadoria (entrada no estoque + conta a pagar) | 30 | 200 + 409 ×15, 200 + 403 ×15 | ✔ |
| Duas baixas de estoque, juntas, da ÚLTIMA peça (duas OS) | 20 | 200 + 409 ×20 | ✔ |
| Duplo envio de "aprovar orçamento da OS" | 30 | 200 + 409 ×15, 200 + 403 ×15 | ✔ |
| Duplo envio de "concluir a OS" (gera a conta a pagar da oficina) | 30 | 200 + 409 ×30 | ✔ |
| Fleet: duplo envio de "gerar contratos" do contrato master | 12 | 200 + 409 ×12 | ✔ |
| Fleet: duplo envio de "calcular a medição" | 12 | 200 + 200 ×6, 200 + 403 ×6 | ✔ |
| Fleet: duplo envio de "fechar a medição" | 12 | 200 + 200 ×6, 200 + 403 ×6 | ✔ |
| Fleet: duplo envio de "gerar a fatura da medição" (rascunho) | 12 | 200 + 409 ×6, 200 + 403 ×6 | ✔ |
| Fleet: duplo envio de "aprovar o rascunho" (emite a fatura do mês) | 12 | 200 + 409 ×6, 200 + 403 ×6 | ✔ |
| Numeração: 10 contratos emitidos no mesmo instante por 2 pessoas | 3 | 200 + 200 + 200 + 200 + 200 + 200 + 200 + 200 + 200 + 200 ×3 | ✔ |
| Numeração: 10 faturas emitidas no mesmo instante por 2 pessoas | 3 | 200 + 200 + 200 + 200 + 200 + 200 + 200 + 200 + 200 + 200 ×3 | ✔ |
| Numeração: 10 recibos emitidos no mesmo instante por 2 pessoas | 3 | 200 + 200 + 200 + 200 + 200 + 200 + 200 + 200 + 200 + 200 ×3 | ✔ |
| Numeração: 10 OS abertas no mesmo instante por 2 pessoas | 3 | 200 + 200 + 200 + 200 + 200 + 200 + 200 + 200 + 200 + 200 ×3 | ✔ |
| Numeração: 10 pedidos de reserva abertos no mesmo instante por 2 pessoas | 3 | 200 + 200 + 200 + 200 + 200 + 200 + 200 + 200 + 200 + 200 ×3 | ✔ |
| Rotina de contas recorrentes disparada duas vezes juntas | 10 | 200 + 200 ×10 | ✔ |
| Depois de todas as corridas: saldo de cada conta = abertura + movimentações; cobrança paga tem UMA entrada no caixa pelo valor pago; nenhum saldo de estoque negativo | 1 | — | ✔ |

### Defeitos achados nas corridas e corrigidos

| Cenário | Antes | Causa | Correção | Depois |
|---|---|---|---|---|
| "Capturar a caução" do cartão em dobro | 4 de 4: o gateway recebia **2 capturas** (a 2ª voltava erro 422 para a tela) | A rota confere a situação, **chama o gateway** e só depois grava: o 2º pedido passava pela conferência enquanto o 1º esperava | `src/core/exclusivo.js`: uma operação por vez sobre a mesma caução; o 2º pedido recebe 409 "Esta operação já está em andamento" | 30 de 30: 1 captura |
| "Liberar a caução" do cartão em dobro | 4 de 4: **2 remoções** da pré-autorização no gateway | idem | idem | 30 de 30: 1 remoção |
| Uma pessoa **captura** e outra **libera** a mesma caução | 4 de 4: o gateway recebia **uma captura e uma remoção** da mesma caução (o resultado dependia de quem chegasse primeiro) | idem | captura e liberação usam a mesma trava | 30 de 30: uma ordem só |
| "Cancelar a cobrança" Pix/boleto em dobro | 4 de 4: **2 cancelamentos** no gateway | idem (`src/pagamentos/index.js`) | mesma trava, por cobrança | 30 de 30: 1 cancelamento |
| Duas pessoas salvam a **mesma ficha** (cliente, carro, reserva, OS) | A última gravação **apagava em silêncio** o que a outra pessoa tinha gravado (o formulário inteiro é regravado). Só a pauta da Governança e o calendário da Frota avisavam | Nenhuma conferência de versão | `src/core/trava-otimista.js`: a ficha devolve uma **versão** (resumo da linha no banco) e a tela a manda de volta ao salvar; se mudou, 409 "**alterada por outra pessoa**" com quem mexeu e quando, e nada é gravado. Sem migração (a versão é calculada), e quem não manda a versão (API, MCP) grava como sempre | 30 de 30 (cliente e carro, salvando juntas): 1 gravação + 1 aviso |

O que **já estava certo** e ficou provado com 30 repetições: mesmo carro aprovado/saindo duas vezes, último carro da
categoria, contrato/fechamento/fatura/recibo/estorno/baixa em dobro, parcelas, desconto com alçada, link e Pix em dobro,
aviso do gateway repetido ou junto com a baixa manual, multa (lançar, repassar, conta a pagar), requisição → pedido,
recebimento no estoque, **estoque nunca negativo**, OS (aprovar/concluir), medição e fatura do Fleet, e a **numeração**
de contrato, fatura, recibo, OS e reserva (10 emissões no mesmo instante, 3 vezes: sem número repetido nem pulado).
No fim, **o caixa fecha**: saldo de cada conta = abertura + movimentações, e cada cobrança paga tem uma entrada só.

## 3. Rotinas automáticas rodando duas vezes

As rotinas disparam por relógio (régua a cada 10 min; recorrentes, validade da aprovação e avisos de hora em hora); **na
subida o servidor não grava nada sozinho** (reiniciado duas vezes sobre a base grande: nenhuma tabela mudou). Para provar
que rodar de novo não duplica, cada rotina foi chamada direto sobre a base grande, **um processo por passada** (como o
servidor que reinicia), com WhatsApp/e-mail de mentira que só contam os envios:

| Rotina | 1ª passada | 2ª passada (reinício, mesmo dia) |
|---|---|---|
| Régua de cobrança (régua sugerida ligada) | 57 mensagens de 63 previstas (6 sem contato) | **0** |
| Bloqueio automático do inadimplente ("em débito") | 596 clientes marcados | **0** (nenhum aviso em dobro) |
| Validade da aprovação da reserva (48 h) | 40 reservas expiradas | **0** |
| Contas recorrentes ("gerar sozinho") | 2 contas lançadas | **0** |
| Régua em **dois processos ao mesmo tempo**, no dia seguinte | 28 mensagens no total | **0 repetidas** (o segundo processo não achou nada a enviar) |

Nas corridas, "gerar recorrentes agora" por duas pessoas juntas (10 vezes) também não duplicou.

## 4. Carga

### A base

Base migrada do ensaio 209 (`scripts/ensaio-migracao.mjs`, 3.000 clientes e 150 carros) mais **dois anos de movimento**
(02/01/2025 a 27/12/2026) multiplicado a partir de operações feitas pela API: 20.002 reservas, 20.001 contratos, 20.049
saídas, 39.837 vistorias, 19.836 fechamentos e faturas, 26.883 lançamentos do Financeiro, 18.905 movimentações de caixa,
6.001 OS, 4.221 multas, 12.001 abastecimentos, 6.000 conversas com 300.000 mensagens, 6.000 chamados, 12.000 anotações,
30.004 acessos, 361.790 registros de auditoria e 32 usuários. Sem `ANALYZE` (a produção não roda `ANALYZE`: o plano das
consultas tem de ser bom sem estatísticas).

| Medida | Valor |
|---|---|
| Tamanho do banco | 639 MB (+4 MB de WAL) |
| Subida do servidor sobre a base grande | 1,7 s (1,2 s na 1ª vez, criando os índices novos) — base vazia: ~3,2 s (cria as tabelas) |
| Memória do servidor | 199 MB ao subir · ~660 MB depois de abrir as 947 consultas (inclui exportações de 2–4 MB) · pico de 757 MB com 30 pessoas |
| Cópia de segurança (botão "Fazer backup agora", cópia local conferida) | 1,6 s para 639 MB |

### Cada rota de consulta

947 endereços (todas as rotas GET do inventário da auditoria 210 que não são públicas nem falam com serviço de fora, mais
variações com filtro e procura), como administrador, duas passadas (vale a mais rápida). Respostas: 689 × 200, 32 × 400
(faltou parâmetro), 30 × 401 (rotas do Portal, que pedem a sessão do cliente), 196 × 404 (registro de exemplo que não
existe na base); **nenhum erro 5xx**. Tempo: 891 abaixo de 50 ms, 24 de 50 a 100 ms, 23 de 100 a 300 ms, 8 de 300 ms
a 1 s e **1 acima de 1 s** (a exportação da auditoria, 2,5 MB).

| Rota | Antes (ms) | Depois (ms) | Resposta |
|---|---|---|---|
| `/api/faturamento/a-faturar` (Faturamento › A faturar) | **7.490** | **171** | 106 KB |
| `/api/faturamento/a-faturar?origem=rac` | **6.801** | **153** | 106 KB |
| `/api/reservas-174/lista` (Locações › Lista) | 601 ¹ | 34 | 134 KB |
| `/api/reservas-174/mapa` (Mapa de reservas) | 609 ¹ | 26 | 157 KB |
| `/api/reservas-174/lista.csv` · `lista.pdf` | 572 · 658 ¹ | 32 · 79 | — |
| `/api/contracts` (Contratos emitidos) | 242 | 24 | 335 KB |
| `/api/busca?q=silva` (busca da tela inicial) | 228 | 31 | 4 KB |
| `/api/seguranca/auditoria/exportar` | 1.779 | 1.926 | 2,5 MB (10.000 linhas: é o tempo de montar a planilha) |
| `/api/fiscal/reforma` | 548 | 798 | 1 KB |
| `/api/faturamento/inadimplentes` | 623 | 722 | 155 KB |
| `/api/bi/indicadores` · `.csv` | 349 · 375 | 560 · 571 | 7 KB |
| `/api/lion/dashboard` | 349 | 496 | 5 KB |
| `/api/frota/veiculos/:id/tco` | 458 | 464 | 9 KB |
| `/api/precificacao/visao` | 413 | 416 | 19 KB |

¹ medido sem estatísticas do banco (como na produção); com `ANALYZE` a mesma rota dava 5–12 ms — o índice novo deixa o
resultado estável nos dois casos. As rotas de 300 ms a 1 s que sobraram somam o ano inteiro em vários cortes (painéis e
relatórios) e variam ±30 % de uma rodada para outra; ficaram como estão (pendência registrada).

**Índices criados** (migração aditiva `212_indices`, `src/core/indices-212.js`, só `CREATE INDEX IF NOT EXISTS`):

| Índice | Para quê |
|---|---|
| `idx212_invoices_resv (reservation_id)`, `idx212_invoices_contract (contract_id)`, `idx212_invoices_contract_number (contract_number)` | "A faturar" e "gerar fatura" do RAC: faturas anteriores da mesma locação. A consulta de `racComposition` foi reescrita para partir dessas faturas (antes varria as 20 mil faturas da empresa **para cada** uma das 300 locações da lista) |
| `idx212_invoices_fin (fin_entry_id)` | fatura de uma cobrança do Financeiro (composição do RAC, integridade, visão 360º) |
| `idx212_invoices_issue (company_id, issue_date, id)` | lista e exportação de faturas, painéis por data de emissão |
| `idx212_contracts_created (company_id, created_at)` | lista de contratos sem ordenar a tabela inteira |
| `idx212_contracts_customer (company_id, customer_id)` | contratos de um cliente (360º, LGPD, relacionamento) |
| `idx212_fleet_use_resv_ret (company_id, reservation_id, returned_at)` | Locações › Lista/Mapa/Kanban: a última devolução de cada reserva sem percorrer todas as saídas |

### Listas que cortavam sem avisar

| Tela | O que acontecia | Como ficou |
|---|---|---|
| Financeiro › Lançamentos | Mostrava 1.000 de 26.883 sem dizer; **a procura olhava só esses 1.000** (um lançamento antigo "não existia") | A procura olha todos; o pé da lista diz "Mostrando 1.000 de N" com o link **baixe a lista completa (CSV)** (`GET /api/financeiro/lancamentos.csv`, mesma permissão da lista; 26.883 linhas em 0,2 s) |
| Caixa › Extrato | Mostrava 1.000 e **somava entradas/saídas só dessas 1.000** | Os totais somam todas as movimentações do filtro; aviso ao lado dos totais quando a lista não mostra todas |
| Segurança › Auditoria › Exportar | Exportava 10.000 de 361.790 sem dizer | A última linha da planilha avisa que foi limitada e manda filtrar por período |
| Clientes | Já avisava (frente 209): "Mostrando os 200 mais recentes de 3.000" | sem mudança |

### Listas com teto que ainda não avisavam (frente 215, P-212c)

A resposta de cada lista passou a trazer `total`, `limite` e `cortada` ao lado de `list` (acréscimo: quem já lia `list`
continua igual) e a tela mostra o aviso **Lista cortada — Mostrando X de Y** só quando cortou. Ajudantes: `comTotal` em
`src/core/lista-teto.js` (servidor) e `avisoTeto` / `avisoTetoHtml` em `public/app.js` (tela). Teste: `test/215-a-listas-teto.test.js`.

| Lista (rota) | Teto | A procura olhava todos? | O que mudou |
|---|---|---|---|
| Faturas (`/api/faturamento/faturas`) | 500 | Sim (no banco) | Total e aviso. **A exportação CSV parava em 500 sem avisar**: agora leva todas as faturas do filtro |
| Pedidos de reserva (`/api/lion/reservations`) | 500 | Sim (no banco) | Total e aviso |
| Multas (`/api/frota/multas`) | 500 | Sim, mas **nome com acento não era achado** ("joão" não achava "João") | Total e aviso; procura pelo nome também com o texto como digitado; o filtro "prazo em alerta" passou a ser feito no banco |
| Ordens de serviço (`/api/manutencao/os`) | 500 | Sim (no banco) | Total e aviso |
| Inadimplentes (`/api/faturamento/inadimplentes`) | 500 | Não tem procura | Total e aviso |
| Contratos (`/api/contracts`) | 300 | Sim (no banco) | Total e aviso |
| Relatório de atendimento (`/api/reports`) | 2.000 | **Não**: a tela procurava só nos 2.000 recebidos | `lista_total` / `lista_cortada`; com a lista cortada a procura vai ao servidor (`q`) e olha todos; **a planilha parava em 2.000**: agora leva todos |
| Rateio (`/api/financas/rateio`) | 1.000 | Procura sim; **os filtros "Rateadas" / "Sem rateio" não**: eram aplicados depois do corte das 1.000 mais recentes | Filtros no banco; total e aviso |

Quem é **restrito às suas unidades** (Pedidos, Contratos, Multas, OS — o filtro de unidade é feito depois do banco) recebe
`total: null`: a tela diz só que a lista foi cortada, sem o número, porque o total do banco contaria outras unidades.
Para essa pessoa o corte continua sendo feito **antes** do filtro de unidade (pode ver menos de 500 mesmo havendo mais nas
unidades dela) — não corrigido aqui; pendência.

> **Atualização (frente 219, P-215b):** corrigido — o filtro de unidade passou para a consulta e a pessoa restrita recebe o
> total dela. Ver "Frente 219" abaixo.

A varredura de `LIMIT` fixo em `src/` acha cerca de 225 consultas; as oito acima eram as da pendência. As demais listas de
tela com teto (recibos 500, lançamentos contábeis 500, abastecimentos e pedágios 1.000, conversas 300, fechamentos, compras,
governança, qualidade, RH, jurídico, patrimônio…) **continuam sem aviso** — pendência; o ajudante já serve para elas.

> **Atualização (frente 219, P-215a):** as listas abaixo passaram a avisar. Ver "Frente 219".

### Frente 219 — fecha P-215a, P-215b, P-215c e P-215d

Testes: `test/219-a-escopo-e-acento.test.js` e `test/219-b-demais-listas-teto.test.js` (os dois falham no código anterior).

**P-215b — corte antes do filtro de unidade (defeito de resultado).** Para a pessoa restrita às suas unidades, Pedidos de
reserva, Contratos, Multas e Ordens de serviço pediam ao banco os 300/500 primeiros registros **da empresa** e só depois
tiravam os de outra unidade. Com 600 registros recentes de outra unidade e 40 da unidade da pessoa, ela recebia **0 de 40**,
com `total: null`. O filtro de unidade foi para a consulta (`reservationScopeSql`, `contractScopeSql` e
`vehicleRecordScopeSql` em `src/core/escopo.js`, a mesma regra das funções em JavaScript, que continuam rodando depois como
segunda conferência): o corte e o total passam a ser só do que a pessoa enxerga. O mesmo defeito existia em
**Abastecimentos** e **Pedágios** (teto 1.000) e foi corrigido do mesmo jeito. O escopo não mudou: registro de outra unidade
não aparece, não é contado, não é achado pela procura, e o detalhe continua 404 (conferido no teste).

**P-215c — procura sem acento e sem diferença de maiúsculas.** A função `crm_norm` da frente 209 (Clientes) passou para
`src/core/sem-acento.js` e é usada na procura pelo **nome** em Pedidos, Contratos, Faturas, Recibos e Multas (cliente e
condutor), pelo **problema e oficina** nas Ordens de serviço, pelo **posto e motorista** nos Abastecimentos e pela **praça
e cliente** nos Pedágios. "joao" acha "João", "JOÃO" acha "joão", "conceicao" acha "Conceição". Placa, número, código,
CPF/CNPJ e telefone continuam sendo procurados como antes.

**P-215a — as demais listas de tela com teto.** Passaram a responder `{ list, total, limite, cortada }` (acréscimo: nenhuma
rota mudou de formato; todas já devolviam objeto) e a tela mostra **Lista cortada — Mostrando X de Y**. Ajudantes novos em
`src/core/lista-teto.js`: `comTeto` (roda a consulta com o teto e só conta quando bateu nele), `levarTeto`, `tetoDe` e
`comLista`. Quando a função ainda filtra em JavaScript depois do banco ("só com alerta"), a lista cortada vem com
`total: null` e a tela diz "existem mais".

| Lista (rota) | Teto | A procura olha todos? | O que mudou |
|---|---|---|---|
| Recibos (`/api/faturamento/recibos`) | 500 | Sim (no banco) | Total e aviso; pagador procurado sem acento |
| Lançamentos contábeis (`/api/contabil/lancamentos`) | 500 | Sim (no banco) | Total e aviso |
| Abastecimentos (`/api/combustivel/abastecimentos`) | 1.000 | Sim (no banco) | Total e aviso; **filtro de unidade antes do corte**; posto/motorista sem acento. Com "só com alerta" (filtrado depois do banco) a lista cortada não informa o total. Frente 220: com a lista cortada, os totais do topo vêm do banco (mesma consulta, mesmo escopo de unidade) |
| Pedágios (`/api/combustivel/pedagios`) | 1.000 | Sim (no banco) | Idem |
| Fleet › Contratos master (`/api/fleet-master/masters`) | 500 | Sim (no banco) | Total e aviso |
| Fleet › Faturar contrato master (`/api/fleet-master/contratos`) | 1.000 | Não tem procura livre; os filtros são no banco | Total e aviso. **A exportação parava nos 1.000 da tela sem avisar**: agora leva todos os contratos do filtro |
| Fleet › Rascunhos de fatura (`/api/fleet-master/faturas`) | 500 | Frente 220: procura (`q`) e vencimento (`de`, `ate`), no banco | Total e aviso |
| Fleet › Medições (`/api/fleet-master/medicoes`) | 500 | Frente 220: situação, procura (`q`) e período (`de`, `ate`), no banco | Total e aviso |
| Governança › Plano de ação (`/api/governanca/acoes`) | 1.000 | Não tem procura (situação) | Total e aviso |
| Governança › Reuniões (`/api/governanca/reunioes`) | 500 | Frente 220: procura (`q`) e período (`de`, `ate`), no banco | Total e aviso; quem só vê as reuniões de que participa (filtro depois do banco) recebe a lista cortada sem total |
| Governança › Obrigações (`/api/governanca/obrigacoes`) | 1.000 | Não tem procura (situação) | Total e aviso das obrigações cadastradas |
| Qualidade › Não conformidades (`/api/qualidade/ncs`) | 1.000 | Não tem procura (filtros no banco) | Total e aviso |
| Qualidade › Registros (`/api/qualidade/registros`) | 1.000 no servidor, **300 na tela** | Não tem procura (filtros no banco) | Total e aviso. A tela cortava em 300 sem dizer nada: agora avisa "Mostrando 300 de N" |
| Qualidade › Treinamentos externos (`/api/qualidade/externos`) | 1.000 | Sim (no banco) | Total e aviso (com o filtro de validade, feito depois do banco, cortada sem total) |
| RH › Colaboradores (`/api/rh/colaboradores`) | 2.000 | Sim (no banco) | Total e aviso |
| RH › Férias e afastamentos (`/api/rh/ferias`) | 1.000 | Não tem procura (filtros no banco) | Total e aviso |
| RH › Solicitações (`/api/rh/solicitacoes`) | 500 | Não tem procura (situação) | Total e aviso |
| Jurídico › Processos (`/api/juridico/processos`) | 2.000 | Sim (no banco) | Total e aviso |
| Jurídico › Custos (`/api/juridico/custos`) | 2.000 | Não tem procura (situação) | Total e aviso. Frente 220: com a lista cortada, os totais do topo vêm do banco |
| Jurídico › Contratos com terceiros (`/api/juridico/contratos-terceiros`) | 2.000 | Sim (no banco) | Total e aviso (com "só com alerta", cortada sem total) |
| Jurídico › Notificações (`/api/juridico/notificacoes`) | 1.000 | Não tem procura (situação) | Total e aviso |
| Patrimônio › Bens (`/api/patrimonio/bens`) | 1.000 | Sim (no banco) | Total e aviso |
| Patrimônio › Movimentações (`/api/patrimonio/movimentacoes`) | 500 | Sim (no banco) | Total e aviso |
| Compras › Estoque (`/api/compras/itens`) | 2.000 | Sim (no banco) | Total e aviso (com "abaixo do mínimo", cortada sem total) |
| Compras › Movimentações (`/api/compras/movimentos`) | 500 | Não tem procura (filtros no banco) | Total e aviso |
| Compras › Requisições (`/api/compras/pedidos`) | 500 | Sim (no banco) | Total e aviso |

Nas listas desta tabela a procura **não** foi trocada para "sem acento" (só as da P-215c e recibos, abastecimentos e
pedágios): continua o `LIKE` do banco, que ignora maiúsculas só de letras sem acento.

**Frente 220 (P-219d):** a procura sem acento (`contemSemAcento`, em `src/core/sem-acento.js`) entrou também em RH ›
Colaboradores, Jurídico (processos e contratos com terceiros), Patrimônio (bens e movimentações), Compras (itens,
requisições e notas de entrada), Fleet (contratos master, contratos e tarifas), lançamentos contábeis e Qualidade
(treinamentos externos e materiais). Número, placa e CPF/CNPJ continuam como eram. Teste: `test/220-b-listas.test.js`.

**Varredura de `LIMIT` em `src/`.** As 26 listas acima passaram a usar `comTeto` e não aparecem mais na varredura; as da
frente 215 aparecem na primeira coluna (o teto delas está numa constante). Sobram 324 consultas com `LIMIT` diferente de
1, em 124 arquivos: 9 de listas que avisam, 117 de listas de tela ainda sem aviso, 120 de painel/detalhe/histórico e 78
internas. A classificação abaixo foi
feita pelo nome e pelo uso da função que contém a consulta — **não** houve conferência tela a tela das que ficaram na
terceira coluna ("ainda sem aviso"): são as que continuam pendentes. "variável" = o teto vem de parâmetro.

| Arquivo (`src/`) | Lista de tela que avisa | Lista de tela ainda sem aviso | Painel, detalhe, histórico ou "últimos N" (por desenho) | Consulta interna (rotina, exportação, IA, combo) |
|---|---|---|---|---|
| `ai.js` | — | — | — | transcript variável; evaluateTicket 300 |
| `alcadas.js` | — | alcadaStatus 500 ×3; alcadaStatus 200 ×3; history 500 | listAutoaprovacoes variável | — |
| `atendimento-avancado.js` | — | — | relatorio 200 | distribuirPendentes 50 |
| `avatars.js` | — | — | — | refreshAvatar 5 |
| `avisos.js` | — | — | recentNotices variável | — |
| `bi.js` | — | — | shapeSchedule 20 | — |
| `busca-global.js` | — | — | clientes LIMITE_GRUPO+1; fornecedores LIMITE_GRUPO+1; veiculos LIMITE_GRUPO+1; contratos scope?60:LIMITE_GRUPO+1; faturas LIMITE_GRUPO+1; conversas LIMITE_GRUPO+1 | — |
| `caixa.js` | listMovements MOVIMENTACOES_MAX | listStatement 500 | — | — |
| `cobranca.js` | — | listAgreements 500 | history variável | — |
| `compliance.js` | — | — | — | sources variável ×13 |
| `compras-170.js` | — | listNf 1000 | — | — |
| `compras.js` | — | listSupplierRatings 3000 | — | meta 3000; meta 2000; meta 500; supplierRatings 500 |
| `contabil-lotes.js` | — | listBatches 200 | — | — |
| `contabilidade.js` | — | — | listPeriods 100; closingOverview 60 | — |
| `contracts/renovacao.js` | — | expiringContracts 500 | — | — |
| `contracts/store.js` | listContractsInfo CONTRATOS_MAX | — | listTemplateVersions 50; renewalCandidates 20 | — |
| `crm/c360.js` | — | — | customer360 20; customer360 10; customer360 100 ×4; customer360 50 | — |
| `crm/carteira-174.js` | — | portfolio 2000 | transferHistory 200 | — |
| `crm/customers.js` | listCustomers variável | — | myReminders 200; customerDetail 200 | — |
| `crm/lgpd.js` | — | — | lgpdLog variável | — |
| `crm/pessoas-locavia.js` | — | listCondutores 300 ×2 | personDetail 50 | — |
| `crm/relacionamento.js` | — | listRestrictions 300; listMerges 200 | customerNps 50; customerPanel 50 | — |
| `crm/segmentos.js` | — | — | — | meta 200 |
| `docs-email-203.js` | — | — | envios 30 | — |
| `email.js` | — | listThreads limit+1 | customerEmails 100 | — |
| `encaminhamento.js` | — | — | painel 100 | executarCaixa 200 |
| `estoque-avancado.js` | — | — | serialTrace 200 | — |
| `etica.js` | — | listCases 500 | — | — |
| `faturamento-completo.js` | listDelinquentsInfo INADIMPLENTES_MAX | listCustomerParams 1000; listFinePayables 500; listFinesWithoutPayable 500; listOsToPrepare 300; listCharges 500; pendingToBill 300; pendingToBill 500 ×4; listDrafts 300 | — | — |
| `faturamento.js` | listInvoicesInfo variável | — | invoiceDetail 20 | — |
| `fin-despesas.js` | — | listRequests 500 | listInvoices 36 | — |
| `fin-reajuste.js` | — | overview 300 | — | — |
| `fin-rotinas.js` | — | — | recView 6 | — |
| `financeiro.js` | — | — | myFinance 300; myFinance 100; myFinance 50 | — |
| `fiscal-retencoes.js` | — | listNotes 500 | — | — |
| `fiscal.js` | — | listAssessments 300; listPayments 500; listDone 200 | — | — |
| `fleet-master/store.js` | — | — | blockView 50; masterDetail 300 | — |
| `flow/store.js` | — | — | listVersions 50 | — |
| `frota/alienacao.js` | — | listContracts 500 | contractDetail 100 | — |
| `frota/apolice-pagamentos.js` | — | — | — | paymentSuggestions 2000 |
| `frota/assistencia.js` | — | listCalls 500; pendingRequests 100; pendingRequests 50 | — | providers 1000 |
| `frota/cadastro-locavia.js` | — | listMovements 500; listExitAuths 300; listTaxes 1000 | — | meta 500 |
| `frota/calendario.js` | — | — | — | fleetCalendar 0 |
| `frota/checkout.js` | — | — | — | candidates 200; swapCandidates 200 |
| `frota/combustivel.js` | — | — | vehicleFuel variável; vehicleFuel 50; listImports 30 | — |
| `frota/custo-carro.js` | — | — | vehicleCost 50 | — |
| `frota/desmob-170.js` | — | — | detail 200 | — |
| `frota/desmobilizacao.js` | — | — | — | purchasePayable 100 |
| `frota/garantia.js` | — | listWarranties 1000 | — | — |
| `frota/gestao.js` | — | — | vehicleKeys 50 | — |
| `frota/implementos.js` | — | — | vehicleImplements 200 | — |
| `frota/logistica.js` | — | — | — | moveLogTask 5; suggestions 200 ×2 |
| `frota/multas.js` | listFinesInfo MULTAS_MAX | — | finesOfPlate 50 | — |
| `frota/ordens.js` | listOrdersInfo OS_MAX | — | — | meta 2000 |
| `frota/os-170.js` | — | listExitAuths 500 | — | searchOs 200 |
| `frota/p170-base.js` | — | listDrafts 1000 | — | — |
| `frota/pneus.js` | — | listTires 1000 | vehicleTires 60 | — |
| `frota/sinistros.js` | — | listPolicies 500; listClaims 500 | suggest 10; suggest 20 | — |
| `frota/store.js` | — | — | vehicleDetail 200; vehicleDetail 100; vehicleDetail 30 ×2; vehicleDetail 50 | — |
| `frota/vistoria-184.js` | — | listChargeDrafts 300 | extras 20 | — |
| `frota/vistoria.js` | — | listInspections 100 | — | — |
| `ged/avisos.js` | — | — | — | runNotices 500 |
| `ged/indice.js` | — | — | searchAll LIMIT | expiringAll 500 |
| `ged/store.js` | — | listDocuments 1000 | documentDetail 200 | — |
| `governanca-avisos.js` | — | — | configView 100 | dueItems 500 ×2 |
| `governanca.js` | — | reqs 500 ×7; reqs 200 ×2 | listObligations 500 ×2 | — |
| `horas-uteis.js` | — | listCompanyHolidays 1000 | — | — |
| `integracoes.js` | — | — | listLogsRaw limit | — |
| `juridico-gestao.js` | — | noticeCandidates 1000 | alertLog 100 | — |
| `juridico.js` | — | listHolidays 1000 | lookup 20 ×5 | — |
| `licenciamento-regras.js` | — | listExceptions 500 | — | — |
| `licenciamento.js` | — | — | licShape 100 | — |
| `licitacoes/reserva.js` | — | — | reservationsOf 30 | — |
| `licitacoes/store.js` | — | listBids 500; listContracts 500 | byCustomer 50 ×2; searchOrgaos 10 | — |
| `ligacoes.js` | — | — | — | orderPurchases 2000 |
| `lion/agent.js` | — | — | — | transcript 60 |
| `lion/assistente.js` | — | — | historico variável ×2 | — |
| `lion/dashboard.js` | — | — | dashboard 5; operation 6 | — |
| `lion/gestao.js` | — | — | auditoriaFaq 100; indicadores 10; indicadores 5 | — |
| `lion/payments.js` | — | — | minhasReservas 30 | — |
| `lion/reservations.js` | listRequestsInfo PEDIDOS_MAX | — | — | — |
| `lion/setores.js` | — | — | listarEncaminhamentos variável | — |
| `locavia-186.js` | — | occQuery 5000; listInfractions 2000; listThirdContracts 500 | — | peopleReport 20000 ×3; fleetForBatch 3000; openPayables 20000; finesDueSoon 300 |
| `locavia-187-compras.js` | — | listMaps 200 | — | — |
| `locavia-187-docs.js` | — | measurements 2000 | — | — |
| `locavia-187-frota.js` | — | closedOrders 300; closedOrders 100; openOrdersSteps 300 | implementMoves 100 | modelEquipment 1000 |
| `locavia-187-portal.js` | — | supplierRequests 200 | myRequests 100 | — |
| `locavia-187.js` | — | closingsWithPayment 200 | — | — |
| `marketing-beneficios.js` | — | benefitLaunches 300 | — | — |
| `marketing-crescimento.js` | — | listSends 100 ×2; listReferrals 500 ×2; listReferrals 20; listNpsInvites 300 | — | decideReferral 500; npsCandidates 50; captureNpsReply 3 |
| `marketing.js` | — | listUses 500 ×2; listOrigins 1000; listOrigins 300 | searchSubjects 10 ×4; couponUsesOf 50 | useApproval 500; syncAutomatic 2000 ×3 |
| `mcp/server.js` | — | — | — | lim variável ×4; listApprovals 50 |
| `migracao-locavia.js` | — | — | — | avisoCarroNaRua 20; searchOrigin variável; locaviaConference 500 |
| `migracao.js` | — | listBatches 300 | — | getBatch 5; batchLines variável; undoBlockers 20; listLegacy variável |
| `painel-exec.js` | — | — | — | agendaDoDia LIM+1 |
| `patrimonio.js` | — | listInventories 200 | — | reportCsv 5000; meta 200 |
| `portal/accounts.js` | — | — | recordsFor 20; myRequests 200 | — |
| `portal/acesso.js` | — | listAccess 200 | — | — |
| `portal/cliente.js` | — | — | ownContracts 100 | — |
| `portal/portais.js` | — | — | fleetContracts 200; fleetInvoiceRows 300; fleetFinesRows 300; fleetTolls 500; fleetIncidents 100; driverView 10 | — |
| `portal/store.js` | — | listRequests 300; listSuppliers 500 | requestDetail 20; supplierDetail 50 | — |
| `precificacao.js` | — | listSuggestions 200 | history 300 | — |
| `push.js` | — | — | — | queueUsers 10 |
| `qualidade.js` | — | — | myOverview 100; noticeAdmin 100; myNotices variável | — |
| `rent/fechamento.js` | — | listClosings 300; toClose 300 | — | — |
| `rent/locacoes.js` | — | listBlocks 500; listExtensions 300; listWaitlist 500 | — | — |
| `rent/troca.js` | — | listChanges 300 | — | — |
| `reservas-174.js` | — | queryReservations 3000 | — | — |
| `reservas-175.js` | — | — | reservationDocs 50 | — |
| `reservas-176.js` | — | — | reservaWhatsappInfo 30 | — |
| `rh-fechamento.js` | — | listClosings 200 | — | — |
| `rh-gestao.js` | — | listCycles 100; scheduleView 500; listCollective 100 | myReviews 50; myReviews 200 | — |
| `rh-pessoal.js` | — | — | myArea 100; listExports 50 | — |
| `rh.js` | — | — | listImports 50; recentNotices variável | — |
| `scheduler.js` | — | — | — | tick 20 |
| `seguranca.js` | auditPage variável | lgpdList 500 | — | — |
| `server.js` | — | `/api/chats` 300 (caixa de entrada: as 300 conversas de movimento mais recente; a procura é no servidor e olha todas); disparos 100; destinatários de um disparo 2000 | mensagens da conversa 500; não lidas 50; contatos (sugestão) 80; últimos acessos 150 | — |
| `sistema-176.js` | — | — | — | (rota) HIST_MAX; regraDaSenhaNova variável |
| `supervisor.js` | — | — | recentTickets 100 | history variável; evaluate 10; dailySummary 5 |
| `suprimentos.js` | — | listCounts 300; listDivergences 500 | — | — |
| `tarefas.js` | — | listTasks 500 | — | — |
| `team.js` | — | messages 300 | — | — |
| `webchat.js` | — | — | visitorMessages 200 | — |
| `webhooks-saida.js` | — | listDeliveries 200 | — | processQueue variável |

Fora desta frente, por decisão: **Conversas** (`/api/chats`, 300 — caixa de entrada; mexer nela exigiria mudar a tela
principal do atendimento) e as listas da terceira coluna. As de crescimento mais rápido entre elas: fila de decisões da
Governança e das Alçadas (500 por origem), A faturar (300/500 por origem), Fechamentos de locação (300), Mapa de reservas
(3.000), Carteira de clientes (2.000), Tarefas (500), GED (1.000), Sinistros e Apólices (500), Pneus e Garantias (1.000).

**P-215d — tempos na base grande.** Base do ensaio 212 gerada de novo nesta frente (656 MB: 20.002 pedidos, 20.001
contratos, 19.841 faturas, 26.882 lançamentos do Financeiro, 18.911 movimentações de caixa, 6.001 OS, 4.221 multas, 12.001
abastecimentos, 6.000 conversas com 6.000 atendimentos e 300.000 mensagens), metade da frota e dos pedidos em cada uma de
duas unidades, uma pessoa restrita a uma delas. Menor de 3 medidas por rota, servidor local, **nesta máquina de
desenvolvimento** (não é o servidor de produção); rotas sem dados na base (pedágios, recibos, lançamentos contábeis, RH,
jurídico, patrimônio, compras) responderam em 1 ms e não entram na tabela.

| O que | Rota | Linhas devolvidas | Tempo |
|---|---|---|---|
| Relatório de atendimento — 30 dias | `/api/reports?days=30` | 809 | 14 ms |
| Relatório de atendimento — 90 dias | `/api/reports?days=90` | 1244 | 15 ms |
| Relatório de atendimento — 365 dias | `/api/reports?days=365` | 2000 | 19 ms |
| Relatório de atendimento — 365 dias, procura | `/api/reports?days=365&q=maria` | 33 | 17 ms |
| Relatório de atendimento — planilha, 365 dias | `/api/reports.csv?days=365` | arquivo | 253 ms |
| Faturas | `/api/faturamento/faturas` | 500 | 15 ms |
| Faturas — procura sem acento | `/api/faturamento/faturas?q=joao` | 500 | 107 ms |
| Faturas — planilha | `/api/faturamento/exportar.csv` | arquivo | 610 ms |
| Pedidos de reserva | `/api/lion/reservations` | 500 | 101 ms |
| Pedidos — procura sem acento | `/api/lion/reservations?q=joao` | 500 | 119 ms |
| Pedidos — restrito | `/api/lion/reservations` | 500 | 141 ms |
| Pedidos — restrito, procura | `/api/lion/reservations?q=joao` | 350 | 114 ms |
| Contratos | `/api/contracts` | 300 | 42 ms |
| Contratos — procura sem acento | `/api/contracts?q=joao` | 300 | 126 ms |
| Contratos — restrito | `/api/contracts` | 300 | 101 ms |
| Contratos — restrito, procura | `/api/contracts?q=joao` | 300 | 208 ms |
| Multas (todas) | `/api/frota/multas?status=` | 500 | 25 ms |
| Multas — procura sem acento | `/api/frota/multas?q=joao` | 161 | 25 ms |
| Multas — restrito | `/api/frota/multas` | 500 | 56 ms |
| Multas — restrito, procura | `/api/frota/multas?q=joao` | 94 | 24 ms |
| Ordens de serviço (todas) | `/api/manutencao/os?status=` | 500 | 20 ms |
| OS — procura sem acento | `/api/manutencao/os?status=&q=oleo` | 500 | 34 ms |
| OS — restrito | `/api/manutencao/os?status=` | 500 | 64 ms |
| Inadimplentes | `/api/faturamento/inadimplentes` | 500 | 69 ms |
| Rateio — 2 anos | `/api/financas/rateio?from=2025-01-01&to=2026-12-28` | 1000 | 13 ms |
| Caixa — movimentações | `/api/caixa/movimentacoes` | 1000 | 10 ms |
| Abastecimentos — 2 anos | `/api/combustivel/abastecimentos?de=2025-01-01&ate=2026-12-28` | 1000 | 64 ms |
| Abastecimentos — restrito | `/api/combustivel/abastecimentos?de=2025-01-01&ate=2026-12-28` | 1000 | 134 ms |

Nenhuma contagem nem o Relatório de atendimento passou de 0,5 s; **nenhum índice foi criado** (não há migração nova nesta
frente). O único item acima de 0,5 s é a planilha completa de Faturas (19.841 linhas, 0,61 s): é um arquivo com todas as
faturas do filtro — 0,21 s são a leitura das linhas inteiras e o restante é montar e entregar o texto; índice não muda isso.
Limites da medição: o Relatório de atendimento foi medido com os 6.000 atendimentos que a base do ensaio tem (2 anos), não
com um volume maior; as listas novas da P-215a que a base não povoa foram medidas só vazias.

### Frente 221 — avança a P-219a (listas de tela com teto que ainda não avisavam)

A terceira coluna da tabela da frente 219 foi conferida uma a uma nesta frente. Recontadas pela própria tabela, as
consultas dela somam **115** (o texto da frente 219 dizia 117). Estado de cada uma depois desta frente:

- **77** avisam: a rota devolve `total`, `limite` e `cortada` junto com a lista (mesmo formato de antes) e a tela
  mostra **Lista cortada — Mostrando X de Y** só quando cortou;
- **3** devolvem o total, mas nenhuma tela lista a rota (não há onde avisar);
- **7** foram reclassificadas como painel, detalhe ou paginação **por desenho** (sem aviso);
- **28** **ainda faltam** (continuam cortando sem dizer).
  *(Fechadas na frente 222 — ver a seção seguinte.)*

Como foi feito: `comTeto` na consulta (a contagem só roda quando a lista bate no teto), `levarTeto` depois de `map`/`filter`,
`comLista` na rota e `avisoTeto`/`avisoTetoHtml` na tela. Onde ainda sobra filtro em JavaScript depois do banco (impedidos
do Canal de Ética, permissão por mapa de cotação, carteira nas indicações, escopo nos rascunhos de avaria), a lista
cortada devolve `total: null` e o aviso diz "existem mais", como na frente 219. As filas de decisão (Alçadas e Governança)
juntam várias origens, cada uma com o seu teto: o aviso diz **quais origens** têm mais itens esperando
(`ateTeto`, `observarCortes` e `marcarFila`, novos em `src/core/lista-teto.js`); os tipos de decisão registrados por outros
módulos (Marketing) não passam por esse controle.

**Defeitos de resultado achados e corrigidos** (cada um com teste que falhava no código anterior —
`test/221-a-listas-prioritarias.test.js` e `test/221-b-demais-listas.test.js`):

| Onde | O que acontecia | Agora |
|---|---|---|
| A faturar | Olhava as N origens mais recentes e só depois tirava as que já estavam em rascunho ou fatura: a que faltava faturar sumia atrás delas | O filtro está na consulta |
| Fechamentos, A fechar, Prorrogações | Cortava os N da empresa e só depois tirava o que era de outra unidade: a pessoa restrita recebia menos do que existe dela (até zero) | Escopo de unidade na consulta |
| Mapa, quadro e lista de reservas | Escopo e filtros de carro, empresa e unidade aplicados depois do corte de 3.000; a planilha parava em 3.000 | Filtros e escopo na consulta; a planilha leva todas |
| Documentos (GED) | Filtro de validade aplicado depois do corte de 1.000 ("Sem validade" e "Em dia" não achavam nada atrás dos 1.000) | Filtro na consulta |
| Sinistros, Apólices, Garantias | Escopo de unidade depois do corte | Escopo na consulta |
| Assistência 24h | Escopo de unidade depois do corte de 500 | Escopo na consulta |
| Taxas e movimentações de veículo | Escopo de unidade depois do corte | Escopo na consulta |
| Notas de entrada — arquivo de Impressos | Parava nas 1.000 notas da tela | Leva todas as notas do filtro |

Trocas de carro, Pneus e autorizações de saída também passaram a levar o escopo de unidade na consulta, mas sem teste
que prove diferença de resultado.

Não mudou: a procura de **Conversas** continua com o `LIKE` do banco (não ignora acento); nenhuma procura desta frente
foi trocada para "sem acento". Os cartões-resumo de Pneus, Garantias, Despesas e Pesquisa de satisfação contam só as
linhas que aparecem (o Manual diz isso). Nenhuma rota nova e nenhuma migração: nenhum índice foi criado, e os tempos
das contagens **não foram medidos na base grande** nesta frente.

| Arquivo (`src/`) | Consulta (teto) | Estado | Observação |
|---|---|---|---|
| `alcadas.js` | alcadaStatus 500 ×3 | avisa | fila de decisões: o aviso diz quais origens têm mais itens esperando (total desconhecido, porque a fila junta várias origens) |
| `alcadas.js` | alcadaStatus 200 ×3 | avisa | fila de decisões: o aviso diz quais origens têm mais itens esperando (total desconhecido, porque a fila junta várias origens) |
| `alcadas.js` | history 500 | avisa | Histórico de decisões |
| `caixa.js` | listStatement 500 | avisa | Conciliação; a contagem por situação já era de todas |
| `cobranca.js` | listAgreements 500 | avisa | Acordos |
| `compras-170.js` | listNf 1000 | avisa | Notas de entrada: a tela pede `?com_total=1` (a rota sem o parâmetro continua devolvendo a lista pura); **o arquivo de Impressos parava em 1.000 e agora leva todas** |
| `compras.js` | listSupplierRatings 3000 | ainda falta | arquivo da frente 220 — não tocado |
| `contabil-lotes.js` | listBatches 200 | devolve o total; nenhuma tela lista esta rota | a tela dos lotes usa `/lotes/conferir` |
| `contracts/renovacao.js` | expiringContracts 500 | ainda falta | Contratos a vencer: o escopo de unidade é aplicado depois do corte — não conferido |
| `crm/carteira-174.js` | portfolio 2000 | avisa | Carteira |
| `crm/pessoas-locavia.js` | listCondutores 300 ×2 | ainda falta | duas consultas juntadas em JS |
| `crm/relacionamento.js` | listRestrictions 300 | avisa | Restrições |
| `crm/relacionamento.js` | listMerges 200 | avisa | Mesclagens |
| `email.js` | listThreads limit+1 | por desenho | lista paginada: `LIMIT limite+1 OFFSET página` (a linha a mais só diz se há próxima página); a tela não foi conferida |
| `etica.js` | listCases 500 | avisa | Relatos do Canal de Ética; filtro de impedidos em JS: quando corta, o aviso diz "existem mais" |
| `faturamento-completo.js` | listCustomerParams 1000 | avisa | Parâmetros por cliente |
| `faturamento-completo.js` | listFinePayables 500 | avisa | Contas a pagar de multa em rascunho |
| `faturamento-completo.js` | listFinesWithoutPayable 500 | avisa | Multas sem conta a pagar |
| `faturamento-completo.js` | listOsToPrepare 300 | avisa | OS a preparar |
| `faturamento-completo.js` | listCharges 500 | devolve o total; nenhuma tela lista esta rota | `GET /cobrancas-avulsas` |
| `faturamento-completo.js` | pendingToBill 300 | avisa | A faturar: **o filtro "já em rascunho ou fatura" era aplicado depois do corte e agora está na consulta** |
| `faturamento-completo.js` | pendingToBill 500 ×4 | avisa | A faturar: **o filtro "já em rascunho ou fatura" era aplicado depois do corte e agora está na consulta** |
| `faturamento-completo.js` | listDrafts 300 | avisa | Rascunhos |
| `fin-despesas.js` | listRequests 500 | avisa | Despesas (minhas e todas) |
| `fin-reajuste.js` | overview 300 | ainda falta | — |
| `fiscal-retencoes.js` | listNotes 500 | avisa | Notas com retenção |
| `fiscal.js` | listAssessments 300 | avisa | Apurações |
| `fiscal.js` | listPayments 500 | avisa | Guias pagas |
| `fiscal.js` | listDone 200 | avisa | Obrigações cumpridas |
| `frota/alienacao.js` | listContracts 500 | ainda falta | a rota devolve a lista pura e filtra o escopo em JS |
| `frota/assistencia.js` | listCalls 500 | avisa | Assistência 24h: **o escopo de unidade era aplicado depois do corte e agora está na consulta** |
| `frota/assistencia.js` | pendingRequests 100 | ainda falta | pedidos do site e da manutenção ainda sem chamado |
| `frota/assistencia.js` | pendingRequests 50 | ainda falta | pedidos do site e da manutenção ainda sem chamado |
| `frota/cadastro-locavia.js` | listMovements 500 | por desenho | o gerenciador mostra "Últimas entradas e saídas" (40) e a ficha pede as de um carro; a rota devolve o total e **o escopo de unidade passou para a consulta** |
| `frota/cadastro-locavia.js` | listExitAuths 300 | por desenho | a tela só pede as abertas de um carro (ficha); a rota devolve o total e o escopo passou para a consulta |
| `frota/cadastro-locavia.js` | listTaxes 1000 | avisa | Gerenciador de taxas: **o escopo de unidade era aplicado depois do corte e agora está na consulta** |
| `frota/garantia.js` | listWarranties 1000 | avisa | Garantias: escopo e "cancelada/não" na consulta |
| `frota/os-170.js` | listExitAuths 500 | ainda falta | a rota devolve a lista pura e filtra o escopo em JS |
| `frota/p170-base.js` | listDrafts 1000 | avisa | Rascunhos financeiros |
| `frota/pneus.js` | listTires 1000 | avisa | Pneus: escopo na consulta |
| `frota/sinistros.js` | listPolicies 500 | avisa | Apólices: **escopo na consulta** |
| `frota/sinistros.js` | listClaims 500 | avisa | Sinistros: **escopo na consulta** |
| `frota/vistoria-184.js` | listChargeDrafts 300 | avisa | Rascunhos de cobrança de avaria; escopo em JS: quando corta, "existem mais" |
| `frota/vistoria.js` | listInspections 100 | por desenho | vistorias de um carro (`/veiculos/:id/vistorias`): histórico da ficha |
| `ged/store.js` | listDocuments 1000 | avisa | Documentos: **o filtro de validade era aplicado depois do corte e agora está na consulta** |
| `governanca.js` | reqs 500 ×7 | avisa | Minhas decisões: o aviso diz quais origens têm mais itens |
| `governanca.js` | reqs 200 ×2 | avisa | Minhas decisões: o aviso diz quais origens têm mais itens |
| `horas-uteis.js` | listCompanyHolidays 1000 | devolve o total; nenhuma tela lista esta rota | `GET /api/horas-uteis/feriados` |
| `juridico-gestao.js` | noticeCandidates 1000 | ainda falta | arquivo da frente 220 — não tocado |
| `juridico.js` | listHolidays 1000 | ainda falta | arquivo da frente 220 — não tocado |
| `licenciamento-regras.js` | listExceptions 500 | avisa | Exceções de limite |
| `licitacoes/store.js` | listBids 500 | avisa | Licitações |
| `licitacoes/store.js` | listContracts 500 | avisa | Contratos públicos |
| `locavia-186.js` | occQuery 5000 | ainda falta | relatório de ocorrências (5.000) |
| `locavia-186.js` | listInfractions 2000 | ainda falta | — |
| `locavia-186.js` | listThirdContracts 500 | ainda falta | — |
| `locavia-187-compras.js` | listMaps 200 | avisa | Mapas de cotação; permissão por mapa em JS: quando corta, "existem mais" |
| `locavia-187-docs.js` | measurements 2000 | ainda falta | — |
| `locavia-187-frota.js` | closedOrders 300 | ainda falta | — |
| `locavia-187-frota.js` | closedOrders 100 | ainda falta | — |
| `locavia-187-frota.js` | openOrdersSteps 300 | ainda falta | — |
| `locavia-187-portal.js` | supplierRequests 200 | avisa | Solicitações dos fornecedores |
| `locavia-187.js` | closingsWithPayment 200 | ainda falta | escopo aplicado depois do corte — não conferido |
| `marketing-beneficios.js` | benefitLaunches 300 | ainda falta | — |
| `marketing-crescimento.js` | listSends 100 ×2 | avisa | Envios de campanha |
| `marketing-crescimento.js` | listReferrals 500 ×2 | avisa | Indicações; carteira em JS: quando corta, "existem mais" |
| `marketing-crescimento.js` | listReferrals 20 | por desenho | ranking dos 20 que mais indicaram |
| `marketing-crescimento.js` | listNpsInvites 300 | avisa | Convites de pesquisa |
| `marketing.js` | listUses 500 ×2 | avisa | Usos de cupom |
| `marketing.js` | listOrigins 1000 | ainda falta | — |
| `marketing.js` | listOrigins 300 | ainda falta | — |
| `migracao.js` | listBatches 300 | avisa | Lotes |
| `patrimonio.js` | listInventories 200 | avisa | Inventários |
| `portal/acesso.js` | listAccess 200 | avisa | Pedidos de acesso |
| `portal/store.js` | listRequests 300 | avisa | Solicitações |
| `portal/store.js` | listSuppliers 500 | avisa | Fornecedores |
| `precificacao.js` | listSuggestions 200 | avisa | Sugestões de preço |
| `rent/fechamento.js` | listClosings 300 | avisa | Fechamentos: **escopo na consulta** |
| `rent/fechamento.js` | toClose 300 | avisa | A fechar: **escopo na consulta** |
| `rent/locacoes.js` | listBlocks 500 | avisa | Bloqueios |
| `rent/locacoes.js` | listExtensions 300 | avisa | Prorrogações: **escopo na consulta** |
| `rent/locacoes.js` | listWaitlist 500 | avisa | Lista de espera |
| `rent/troca.js` | listChanges 300 | avisa | Trocas: escopo na consulta |
| `reservas-174.js` | queryReservations 3000 | avisa | Mapa, quadro e lista: **escopo e filtros de carro, empresa e unidade na consulta; a planilha parava em 3.000 e agora leva todas** |
| `rh-fechamento.js` | listClosings 200 | ainda falta | arquivo da frente 220 — não tocado |
| `rh-gestao.js` | listCycles 100 | ainda falta | arquivo da frente 220 — não tocado |
| `rh-gestao.js` | scheduleView 500 | ainda falta | arquivo da frente 220 — não tocado |
| `rh-gestao.js` | listCollective 100 | ainda falta | arquivo da frente 220 — não tocado |
| `seguranca.js` | lgpdList 500 | avisa | Pedidos de titulares (LGPD) |
| `server.js` | `/api/chats` 300 | avisa | Conversas: aviso no fim da lista |
| `server.js` | disparos 100 | ainda falta | — |
| `server.js` | destinatários de um disparo 2000 | ainda falta | — |
| `suprimentos.js` | listCounts 300 | avisa | Inventários do estoque |
| `suprimentos.js` | listDivergences 500 | avisa | Divergências de compra |
| `tarefas.js` | listTasks 500 | avisa | Tarefas |
| `team.js` | messages 300 | por desenho | as últimas 300 mensagens do canal da equipe (como as mensagens de uma conversa) |
| `webhooks-saida.js` | listDeliveries 200 | por desenho | a tela chama de "Últimas entregas"; a rota devolve o total |

As 28 que faltam: 7 estão em arquivos que a frente 220 estava alterando (`compras.js`, `juridico.js`,
`juridico-gestao.js`, `rh-fechamento.js`, `rh-gestao.js`) e não foram tocadas; as outras 21 devolvem lista pura, juntam
consultas em JavaScript ou são relatórios das telas do LOCAVIA, e pedem mudança de formato ou conferência de tela que
não coube aqui.

### Frente 222 — fecha a P-221a (as 28 listas que ainda cortavam sem avisar), a P-221b, a P-221c e a P-220a

As 28 consultas que a frente 221 deixou sem aviso foram conferidas uma a uma. Estado das **115** consultas da tabela
depois desta frente:

- **103** avisam (77 da frente 221 + 26 desta): a resposta leva `total`, `limite` e `cortada` no mesmo formato de antes
  e a tela mostra **Lista cortada — Mostrando X de Y** só quando cortou;
- **5** devolvem o total, mas nenhuma tela lista a rota (3 da frente 221 + autorizações de saída e lançamentos de
  benefício, desta);
- **7** continuam "por desenho" (painel, detalhe ou paginação);
- **0** faltam.

Como foi feito: as mesmas peças das frentes 219 e 221 (`comTeto`, `levarTeto`, `comLista`, `avisoTeto`/`avisoTetoHtml`) e
duas novas em `src/core/lista-teto.js` — `juntarTeto` (uma lista feita de duas consultas soma os dois totais) e
`filtrarComTeto` (quando o filtro só existe em JavaScript, ele roda **antes** do corte e o total é o que sobrou dele).
Rota que devolvia a lista pura continua devolvendo a lista pura; com `?com_total=1` devolve `{ list, total, limite, cortada }`.
Nenhuma rota nova, nenhuma migração, nenhum índice.

**Defeitos de resultado achados e corrigidos.** Cada linha, menos a última, tem um teste em
`test/222-a-ultimas-listas.test.js` ou `test/222-b-procura-e-alcadas.test.js`. Os dois arquivos foram rodados contra o
código do commit `a1f4f16` (cópia por `git archive`): **os 12 testes do 222-a e os 5 do 222-b falham lá**; a coluna
"Antes" é o que o código antigo devolveu na mesma base de teste. A última linha (celular) foi medida no navegador, antes e
depois da correção, e não tem teste automático.

| Onde | O que acontecia | Antes (código `a1f4f16`) | Agora |
|---|---|---|---|
| Contratos › A vencer | Cortava os 500 da empresa e só depois tirava os de outra unidade | pessoa restrita recebia 0 dos 3 dela | Escopo de unidade na consulta; recebe os 3 |
| Fechamentos com forma de pagamento (Cadastros LOCAVIA) | Cortava os 200 mais recentes e só depois aplicava o escopo | pessoa restrita recebia 0 dos 2 dela | Escopo na consulta |
| OS encerradas e etapas das OS em andamento | Escopo depois do corte de 300 | restrita recebia 0 das 2 dela | Escopo na consulta |
| Alienação (contratos de financiamento) | Escopo depois do corte de 500 | restrita recebia 0 | Regra do restrito na consulta |
| Pedidos de assistência sem chamado | Unidade conferida depois do corte de 100; o cartão "Pedidos sem chamado" contava só os 100 lidos | restrita recebia 0 dos 2 dela; o cartão dizia 100 quando havia 105 | Unidade antes do corte; o cartão conta todos |
| Reajustes de recorrentes | Propostas e histórico liam juntos os 300 mais recentes: proposta antiga sumia atrás de 300 reajustes decididos | proposta em aberto não aparecia (0 de 1) | Propostas e histórico lidos em separado, cada um com o seu teto e o seu aviso |
| Avaliação de fornecedores | Lia os 3.000 primeiros nomes e só depois procurava | procura por um fornecedor depois dos 3.000 voltava vazia | A procura está na consulta e ignora acento |
| Ocorrências negativas | A contagem "por motivo" e o arquivo (CSV/PDF) paravam nas 5.000 da tela | motivo com 5.003 aparecia como 5.000; arquivo com 5.000 linhas | Contagem por motivo de todas; o arquivo leva todas |
| Relatório de medições | Período, situação e CPF/CNPJ aplicados depois do corte de 2.000 | medição antiga do cliente procurado não aparecia | Filtros na consulta; o arquivo leva todas |
| Conversas, procura (P-221c) | `LIKE` do banco: não ignorava acento | "joao" não achava "João" | Nome, empresa, última mensagem e etiqueta procurados sem acento; telefone como antes |
| Fila das Alçadas, tipos de outros módulos (P-221c) | Descontos e indicações do Marketing entravam na fila sem dizer quando o teto de 500 cortava | sem aviso | Passam por `ateTeto`: a fila diz que a origem tem mais itens esperando |
| Jurídico, listas de escolha (P-220a) | Cliente e colaborador da parte procurados com `LIKE` | "joao" não achava "João" | Procura sem acento (`/api/juridico/buscar`); contrato, multa e sinistro continuam por número ou placa |
| Disparos › lista de destinatários, no celular | Os cartões saíam da caixa de 60% da tela e passavam por baixo do botão **Voltar** | tabela terminava em 344.950 px com o botão em 726 px | A caixa cresce com os cartões (`public/css/comercial.css`); botão depois do último cartão |

Sem prova isolada de "falha antes": **autorizações de saída** (o escopo foi para a consulta, mas a sonda no código antigo
não isolou esse item; o teste cobre o resultado de agora). Disparos, destinatários e condutores só ganharam os três campos
(no código antigo a lista já vinha certa).

**"Falha antes" da frente 221 (P-221b).** `test/221-b-demais-listas.test.js` foi rodado contra o código do commit
`39d1633`: **os 5 testes falham lá**. Por defeito de resultado: Assistência 24h (pessoa restrita recebia 0 dos 4 chamados
dela), taxas de veículo (0 de 3), movimentações de veículo (0 de 2) e arquivo de notas de entrada (1.000 linhas quando o
filtro tinha 1.004). Os outros dois testes falham lá só porque `total`, `limite` e `cortada` não existiam.

**Tempos na base grande (P-221b).** Em `docs/DESEMPENHO-216.md`, seção "Frente 222": nenhuma lista passou de 0,5 s e
nenhum índice foi criado.

**Telas abertas no navegador (P-221b).** Em 1366 px e em celular de 390 px, com a lista cortada de verdade (banco fictício
com mais registros que o teto), olhadas captura a captura: Contratos a vencer; tabela de infrações; ocorrências negativas;
fechamentos com forma de pagamento; ordens de serviço (etapas, encerradas e reaberturas); reajustes (propostas e
histórico); alienação; origem dos leads (pedidos sem origem e origens); disparos; destinatários de um disparo; feriados do
Jurídico; clientes com conta vencida (notificações); ciclos de avaliação; férias coletivas; fechamentos do RH; escala;
documentos (GED); sinistros; condutores (as duas telas); avaliação de fornecedores; relatório de medições; pedidos de
assistência sem chamado. Só no celular: pneus, pedidos LGPD, lista de espera, itens de contrato com fornecedor. Só em
1366 px: licitações, bloqueios, inventários do patrimônio, usos de cupom. Sem transbordo horizontal da página nem da janela
em nenhuma. Único defeito de tela achado: o dos destinatários no celular (tabela acima).

| Arquivo (`src/`) | Consulta (teto) | Antes | Depois | Observação |
|---|---|---|---|---|
| `compras.js` | listSupplierRatings 3000 | cortava sem dizer | avisa | Compras › Avaliação de fornecedores; a procura foi para a consulta |
| `contracts/renovacao.js` | expiringContracts 500 | cortava sem dizer | avisa | Contratos › A vencer; escopo na consulta |
| `crm/pessoas-locavia.js` | listCondutores 300 ×2 | cortava sem dizer | avisa | duas consultas, um total (`juntarTeto`); telas Tabelas e regras e Anexos dos condutores |
| `fin-reajuste.js` | overview 300 | cortava sem dizer | avisa | propostas e histórico com teto e aviso próprios |
| `frota/alienacao.js` | listContracts 500 | cortava sem dizer | avisa | lista pura; `?com_total=1` |
| `frota/assistencia.js` | pendingRequests 100 | cortava sem dizer | avisa | pedidos do site sem chamado; filtro de unidade antes do corte |
| `frota/assistencia.js` | pendingRequests 50 | cortava sem dizer | avisa | conversas de manutenção sem chamado; o total soma as duas origens |
| `frota/os-170.js` | listExitAuths 500 | cortava sem dizer | devolve o total | nenhuma tela lista a rota; `?com_total=1` |
| `juridico-gestao.js` | noticeCandidates 1000 | cortava sem dizer | avisa | Jurídico › Notificações |
| `juridico.js` | listHolidays 1000 | cortava sem dizer | avisa | Jurídico › Prazos › feriados e suspensões |
| `locavia-186.js` | occQuery 5000 | cortava sem dizer | avisa | ocorrências negativas; contagem por motivo e arquivo levam todas |
| `locavia-186.js` | listInfractions 2000 | cortava sem dizer | avisa | tabela de infrações; lista pura; `?com_total=1` |
| `locavia-186.js` | listThirdContracts 500 | cortava sem dizer | avisa | itens do contrato com fornecedor; lista pura; `?com_total=1` |
| `locavia-187-docs.js` | measurements 2000 | cortava sem dizer | avisa | relatório de medições; filtros na consulta; os totais da tela somam só as linhas que aparecem (o aviso diz) |
| `locavia-187-frota.js` | closedOrders 300 | cortava sem dizer | avisa | OS encerradas; escopo na consulta |
| `locavia-187-frota.js` | closedOrders 100 | cortava sem dizer | avisa | histórico de reaberturas (`history_corte`) |
| `locavia-187-frota.js` | openOrdersSteps 300 | cortava sem dizer | avisa | etapas do orçamento; lista pura; `?com_total=1` |
| `locavia-187.js` | closingsWithPayment 200 | cortava sem dizer | avisa | forma de pagamento do encerramento; escopo na consulta; lista pura; `?com_total=1` |
| `marketing-beneficios.js` | benefitLaunches 300 | cortava sem dizer | devolve o total | nenhuma tela lista a rota; `?com_total=1` |
| `marketing.js` | listOrigins 1000 | cortava sem dizer | avisa | Origem dos leads |
| `marketing.js` | listOrigins 300 | cortava sem dizer | avisa | pedidos do período sem origem: o aviso diz quantos pedidos foram olhados e quantos o período tem (`pending_corte`) |
| `rh-fechamento.js` | listClosings 200 | cortava sem dizer | avisa | RH › Fechamento |
| `rh-gestao.js` | listCycles 100 | cortava sem dizer | avisa | RH › Avaliações |
| `rh-gestao.js` | scheduleView 500 | cortava sem dizer | avisa | RH › Escalas: os totais por dia contam só os colaboradores que aparecem (o aviso diz) |
| `rh-gestao.js` | listCollective 100 | cortava sem dizer | avisa | RH › Férias coletivas |
| `server.js` | disparos 100 | cortava sem dizer | avisa | Disparos |
| `server.js` | destinatários de um disparo 2000 | cortava sem dizer | avisa | lista pura; `?com_total=1` |

(27 linhas, 28 consultas: a de condutores vale por duas.)

Não foi feito nesta frente: medir as contagens das listas desta frente com volume (a base do ensaio não tem esses dados —
ver `docs/DESEMPENHO-216.md`); medir como pessoa restrita a uma unidade; abrir as telas de Garantias e da carteira de
vendedores com lista cortada (a captura não chegou à lista); repetir o ensaio das 30 pessoas.

### Travas "uma operação por vez" (frente 215, P-212d)

- O botão **Atualizar** da caução (`POST /api/frota/caucao/:id/atualizar`) entrou na mesma trava da captura e da liberação
  (`src/core/exclusivo.js`, chave `caucao:<empresa>:<id>`): dois cliques → uma consulta ao gateway e 409 "em andamento" no
  segundo; Atualizar em andamento + capturar → a captura é recusada. Teste: `test/215-b-travas-auditoria.test.js`.
- `GET /api/financeiro/lancamentos.csv` passou a registrar na auditoria (`financeiro.lancamentos_exportados`, mesmos campos
  da rota `/lancamentos-exportar`).

**Se um dia houver mais de um servidor** (não construído; hoje é um processo só):

1. A trava de `exclusivo.js` vive na memória de um processo; com dois, cada um teria a sua e o gateway receberia a ordem em dobro.
2. Seria preciso uma tabela `travas (chave PRIMARY KEY, dono, expira_em)` no banco: `INSERT` ganha a trava; chave repetida = 409 "em andamento".
3. Cada trava teria validade (ex.: 60 s, renovada enquanto a operação roda), para um servidor que caiu não deixar a caução presa.
4. A liberação apagaria só a linha do próprio dono, e uma rotina limparia as vencidas; a gravação final conferiria que a trava ainda é sua.
5. O SQLite num só arquivo aceita um escritor por vez; dois servidores pedem disco compartilhado confiável ou outro banco — decisão de infraestrutura, antes da trava.

### 30 pessoas navegando por 5 minutos

30 usuários (atendentes, gerentes, frota, financeiro, balcão) abrindo listas, fichas, pesquisa e painéis com 1 a 3 s entre
um clique e outro, 6 a 7 % dos cliques gravando uma anotação na ficha do cliente:

| | Antes dos índices | Depois |
|---|---|---|
| Pedidos atendidos | 3.715 (12,3/s) | 3.865 (12,8/s) |
| p50 | 28 ms | **20 ms** |
| p95 | 393 ms | **163 ms** |
| p99 | 630 ms | **252 ms** |
| Mais lento | 1.877 ms | **468 ms** |
| Erros | 0 | **0** |

Como o servidor atende um pedido por vez, uma consulta lenta segura todo mundo: tirar a de 7 s (e as de 0,6 s) é o que
derrubou o p95 de todas as telas. Telas mais pesadas depois: A faturar (p95 320 ms), Reservas (235 ms), Frota (164 ms).

## 5. O que não foi ensaiado

> **Atualização (frente 216):** as rotas de 0,3 a 1,9 s que tinham sobrado na tabela acima foram corrigidas, e a
> Contabilidade e o Portal do cliente foram ensaiados com volume — ver `docs/DESEMPENHO-216.md`.

- **Contabilidade** com volume (a base grande não tem lançamentos contábeis), folha/RH, orçamento e BI com dados próprios.
- **WhatsApp de verdade** e gateway de verdade (sempre os falsos locais); e-mail; Dropbox (a cópia medida é a local).
- **Portal do cliente / site** sob carga (30 rotas pedem a sessão do cliente) e webhooks em volume.
- **Dois servidores** apontando para o mesmo banco: a trava de "operação em andamento" vale dentro de um processo (a
  plataforma roda com um só) — o que seria preciso está na seção "Travas" acima (frente 215).
- A corrida de duas pessoas na mesma ficha foi ensaiada em volume para cliente e carro; reserva e OS estão no teste
  `test/212-simultaneo.test.js` (uma vez cada).
- Navegador de verdade: a carga foi por HTTP; o tempo de desenhar a tela não entra.
