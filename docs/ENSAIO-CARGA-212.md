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

A varredura de `LIMIT` fixo em `src/` acha cerca de 225 consultas; as oito acima eram as da pendência. As demais listas de
tela com teto (recibos 500, lançamentos contábeis 500, abastecimentos e pedágios 1.000, conversas 300, fechamentos, compras,
governança, qualidade, RH, jurídico, patrimônio…) **continuam sem aviso** — pendência; o ajudante já serve para elas.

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
