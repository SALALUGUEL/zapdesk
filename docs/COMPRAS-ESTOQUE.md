# 📦 Compras e estoque

Missão M11. Fica no botão **📦 Compras** da barra lateral (aparece só para quem tem alguma permissão de estoque ou compras). Código: `src/compras.js` (migrações `049_compras_estoque`, `063_compras_avaliacao_fornecedores` e `094_suprimentos`) e `src/suprimentos.js` (inventário com aprovação, divergências, reposição, mapa e pedido imprimíveis — SAL SUPPLY/STOCK), telas: `public/compras.js` e `public/suprimentos.js`, testes: `test/compras-estoque.test.js`, `test/compras-avaliacao.test.js`, `test/supply-inventario.test.js` e `test/supply-compras.test.js`.

Abas: **📦 Itens**, **🔁 Movimentações**, **🛒 Requisições e pedidos**, **⚠️ Alertas**, **📋 Inventário** e **🔄 Reposição**. Na ordem de serviço de manutenção (Frota › Ordens de serviço) há a caixa **📦 Peças do estoque**, com o botão **Usar peça do estoque**.

Nada é apagado: item e local são **arquivados/desativados**, item retirado de uma requisição fica marcado, cotação retirada fica marcada, compra é **cancelada** ou **encerrada**. Erro de movimentação se corrige com **devolução** ou **ajuste de inventário**, e as duas linhas ficam no histórico.

## Permissões

| Permissão | O que libera | Coluna em Ajustes › Usuários |
|---|---|---|
| `estoque.ver` | Ver itens, saldos, custo médio, movimentações e alertas | (vem junto com as de baixo) |
| `estoque.movimentar` | Cadastrar itens e locais, lançar entrada, saída (inclusive em OS), devolução e transferência, receber compras | **Estoque** |
| `estoque.ajustar` | **Ajuste de inventário** (com motivo) e **autorizar saldo negativo** | **Ajusta estoque** |
| `compras.solicitar` | Abrir requisições de compra (e editar/cancelar a própria enquanto está em cotação) | **Pede compras** |
| `compras.gerenciar` | Comprador: lançar cotações, escolher a cotação, enviar para aprovação, emitir pedido de compra, cancelar/encerrar, receber | **Comprador** |
| `compras.aprovar` | **Aprovar ou reprovar compras** | **Aprova compras** |

Todas são **só de pessoas** (`HUMAN_ONLY`): o **Lion (IA) nunca** vê o estoque, movimenta, pede, cota ou aprova. O administrador tem todas. Lançar a conta a pagar no recebimento exige também **`financeiro.editar`**. Usar peça numa OS exige também **`manutencao.editar`**.

## Estoque

### Locais

Cada empresa cadastra seus locais (ex.: "Almoxarifado da matriz", "Loja aeroporto"), opcionalmente ligados a uma **unidade** (Ajustes › 🏢 Empresas e unidades). O sistema não cria local sozinho. Um local só é desativado sem saldo (transfira antes).

### Itens

Código (único por empresa), descrição, **unidade de medida** (unidade, par, jogo, litro, quilo, metro, caixa, pacote), **categoria** (peça, pneu, óleo/fluido, acessório, material de limpeza, material de escritório, outro), **estoque mínimo** (soma de todos os locais), **local padrão** e **custo médio**. Quantidades aceitam decimais (ex.: 1,5 L).

### Saldo e custo médio ponderado

- O saldo é guardado por **item e local**; o saldo do item é a soma.
- A cada **entrada** (compra, recebimento, devolução): `novo custo médio = (saldo × custo atual + quantidade × custo da entrada) ÷ (saldo + quantidade)`. Se o saldo estava zerado ou negativo, o custo médio passa a ser o da entrada.
- **Saída, ajuste e transferência** usam o custo médio do momento e não o alteram.
- Exemplo: 10 L a R$ 10 + 10 L a R$ 20 → custo médio R$ 15; sai 5 L (R$ 75); entram 5 L a R$ 30 → (15 × 15 + 5 × 30) ÷ 20 = R$ 18,75.

### Movimentações

| Tipo | Quem | Observação |
|---|---|---|
| **Entrada** | Estoque | Compra sem pedido, sobra. Custo unitário obrigatório; fornecedor e nº da nota opcionais. |
| **Saída** | Estoque | Para onde vai (motivo) ou **veículo** ou **OS de manutenção** (o carro vem da OS). |
| **Devolução** | Estoque | Volta ao estoque parte ou tudo de uma saída, ao mesmo custo, com motivo. Desconta do carro/OS. |
| **Ajuste de inventário** | Ajusta estoque | Informe a **contagem real** do local; o sistema lança a diferença. Motivo obrigatório. Não deixa saldo negativo. |
| **Transferência** | Estoque | Duas linhas ligadas (sai de um local, entra no outro), custo médio igual. |

**Saldo negativo:** saída ou transferência maior que o saldo do local é **recusada**. Só quem tem **Ajusta estoque** pode marcar "autorizar saldo negativo", com motivo (ex.: "nota ainda não lançada"); fica registrado quem autorizou e por quê.

### Alerta de estoque mínimo

A aba **⚠️ Alertas** lista os itens com saldo abaixo do mínimo, mostra se já há compra em andamento e tem o botão **🛒 Pedir compra** (abre a requisição já com o item e a quantidade que falta). O contador aparece no botão 📦 Compras e no **📊 Painel do gestor** (cartão "Compras e estoque", só para empresas que já cadastraram item ou compra).

## Compras

```
requisição (aberta, em cotação) ──(enviar)──▶ aguardando aprovação ──(aprovar)──▶ aprovada ──(emitir pedido)──▶ pedido de compra (PC)
        ▲                                     │                                                                        │
        └──────────(reprovar, com motivo)─────┘                                                     (receber) ▼        ▼
                                                                                                    recebido em parte ──▶ recebida
qualquer situação em aberto ──(cancelar, com motivo)──▶ cancelada        recebido em parte ──(encerrar, com motivo)──▶ encerrada com saldo
```

1. **Requisição** (RQ-00001, por empresa): o que precisa e por quê, itens do estoque ou itens livres (fora do estoque), quantidade, valor estimado opcional, onde receber, "preciso até".
2. **Cotações:** o comprador lança a proposta de cada fornecedor (cadastrado no portal do fornecedor ou só nome + CNPJ), com o preço unitário de cada item, prazo de entrega, condição de pagamento e validade, e pode anexar o PDF ligado à cotação. **Três cotações são o recomendado, não obrigatório.** A tela compara lado a lado.
3. **Escolher a cotação:** os preços dela vão para os itens e o fornecedor passa a ser o dela. Sem cotação, o comprador pode informar o fornecedor e usar os valores dos itens. Mudar os itens desmarca a cotação escolhida.
4. **Enviar para aprovação:** precisa de fornecedor e de preço em todos os itens.
5. **Aprovação humana** (`compras.aprovar`): o **Lion nunca aprova**. A tela manda a **versão** (`rev`) e o total que a pessoa viu; se a requisição mudou depois que ela abriu (outra cotação, itens, fornecedor), a aprovação é **recusada** ("a requisição mudou, confira e aprove de novo"). Fica registrado **quem aprovou, quando e o valor**. A reprovação volta para cotação, com motivo.
6. **Pedido de compra** (PC-00001, numeração própria por empresa): emitido pelo comprador depois da aprovação, com data e entrega prevista.
7. **Recebimento** (quem tem Estoque ou Comprador): total ou **parcial**, por item, no local escolhido, com nº da nota. Itens do estoque viram **entrada** ao preço do pedido (recalcula o custo médio). Itens fora do estoque só ficam registrados como recebidos. Não deixa receber mais do que falta.
8. **Conta a pagar (opcional):** no recebimento, quem tem `financeiro.editar` pode marcar "lançar conta a pagar". Cria um lançamento **a pagar, EM ABERTO**, no 💰 Financeiro, com `source = 'compras'`, valor do recebimento, vencimento informado, sem placa e oculto na Minha conta do fornecedor. **Nunca é pago sozinho**: a baixa é manual (ou pela conciliação). Exige CNPJ do fornecedor.

### Ler o XML da NF-e (opcional)

No recebimento dá para escolher o **arquivo XML da NF-e** que o fornecedor mandou: o sistema lê nº, série, data, emitente (CNPJ e nome), total e itens, preenche o nº da nota e a data e avisa se o CNPJ é diferente do fornecedor do pedido. As quantidades **não** são preenchidas sozinhas (os códigos do fornecedor não são os nossos): a pessoa confere. O XML não é gravado nessa leitura; para guardar, anexe-o (fica cifrado). **Consulta/importação automática na SEFAZ não existe** (exige certificado digital A1 da empresa; ver o item de certificado em `sal/PENDENCIAS.md`, P-11).

## Peças do estoque na ordem de serviço (M09) e na rentabilidade

- Na OS (aberta, orçamento, aprovada ou em execução), a caixa **📦 Peças do estoque** lança a **saída** da peça ligada à OS e ao carro, pelo custo médio, e registra no histórico da OS. Dá para **devolver** a peça não usada. OS concluída ou cancelada não recebe peças.
- Também dá para dar saída direto para um **veículo**, sem OS (ex.: acessório).
- **Um caminho só para o custo da peça no carro:** a 📈 Rentabilidade soma em "manutenção" o custo das **saídas do estoque com veículo, menos as devoluções** (campo `stock_parts_cents`). Por isso:
  - a conta a pagar da compra (`source = 'compras'`) **não entra** na rentabilidade (não tem placa e, mesmo que alguém coloque, `compras` é ignorado, como `manutencao` e `seguro`);
  - o **custo final da OS** continua sendo só a conta da oficina; **não inclua no orçamento da oficina as peças que saem do estoque** (elas já contam pela saída).

## Avaliação de fornecedores

- **Quando:** ao **receber o pedido de compra** (depois do primeiro recebimento, parcial ou total, ou de encerrar com saldo) e ao **concluir a OS** de manutenção (a oficina é o fornecedor da OS).
- **Como:** nota de **1 a 5** em quatro critérios — **prazo, qualidade, preço e atendimento** — e um comentário opcional. A média da avaliação é a média dos quatro.
- **Quem:** no pedido, quem recebe (`estoque.movimentar`) ou o comprador (`compras.gerenciar`); na OS, quem edita a manutenção (`manutencao.editar`) ou o comprador. Só pessoas: o Lion não avalia. (Nenhuma permissão nova: são as que já existiam.)
- **Uma avaliação válida por pedido/OS.** Errou? **Anular** com motivo (o autor ou o comprador): a avaliação **fica guardada**, marcada como anulada, deixa de contar na média, e dá para avaliar de novo. **Nada se apaga.**
- **Onde aparece:**
  - na ficha do pedido (bloco ⭐ Avaliação do fornecedor, com a média geral do fornecedor ao lado do nome);
  - na ficha da OS concluída (Frota › Ordens de serviço);
  - em **📦 Compras › 🛒 Compras › ⭐ Avaliação de fornecedores**: lista de todos os fornecedores com a média geral e por critério e o número de avaliações (ordenada pela média), com busca; clicando, o **histórico** (data, pedido/OS de origem, notas, comentário, quem avaliou e as anuladas, marcadas);
  - na ficha e na lista de fornecedores do 🌐 Portal (para quem também vê compras ou manutenção).
- Fornecedor digitado sem cadastro (só nome/CNPJ) também pode ser avaliado; aparece na lista como "sem cadastro", agrupado pelo CNPJ (ou pelo nome).
- Entra no histórico do pedido/OS e no `audit_log` (`compras.fornecedor_avaliado`, `compras.avaliacao_anulada`). Cada empresa só vê as suas avaliações.


## 📋 Inventário com aprovação (094)

Aba **📋 Inventário**. Substitui o "acerto na mão" por uma contagem conferida, com o ajuste aprovado por outra pessoa.

1. **Abrir** (`estoque.movimentar`): escolha o **local**; opcionalmente **só uma categoria** e **contagem às cegas** (quem conta não vê o saldo do sistema; quem tem "Ajusta estoque" vê). Entram os itens ativos com saldo no local e os que têm o local como padrão. Um inventário aberto por local (INV-00001, numeração por empresa). Botão **🖨️ Folha de contagem** para levar ao almoxarifado (sem o saldo quando é às cegas).
2. **Contar**: lance a quantidade física de cada item (e uma observação). Item achado que não estava na lista: **➕ Incluir**. Salvar quantas vezes quiser.
3. **Enviar para aprovação**: todos os itens precisam de contagem (zero é contagem). O **saldo do sistema é refeito nesse momento**; a diferença (contado − sistema) é valorada pelo **custo médio** do envio: **sobras** e **faltas** em R$.
4. **Aprovar** (`estoque.ajustar`; o **Lion nunca**): confere a versão vista na tela; passa pela **alçada** do tipo **"Ajuste de inventário do estoque"** (valor = sobras + faltas; docs/ALCADAS.md). **Segregação de funções:** quem abriu ou enviou (não administrador) não aprova o próprio. Só então o estoque muda: um movimento **ajuste** por item com diferença, motivo "Inventário INV-…", ligado ao inventário (`count_id`). Se houve movimentação no local depois do envio, a aprovação é **recusada** (`SALDO_MUDOU`): reprove, confira e envie de novo.
5. **Reprovar** (volta para contagem, com motivo) ou **cancelar** (com motivo). Nada se apaga; tudo no `audit_log` (`estoque.inventario_*`).

O **ajuste avulso** (item › Ajuste de inventário) continua existindo para correções pontuais por quem tem "Ajusta estoque".

## ⚠️ Divergências no recebimento (094)

No pedido de compra emitido (pedido, recebido em parte, recebido ou encerrado), o bloco **⚠️ Divergências no recebimento**:

- **Registrar** (quem recebe: `estoque.movimentar` ou `compras.gerenciar`): tipo — **falta, avaria/defeito, item errado, preço diferente, qualidade, atraso, outro** —, item do pedido, recebimento, quantidade, valor e descrição.
- **Resolver** (comprador, `compras.gerenciar`): **reposto, abatimento, devolvido ao fornecedor, aceito, saldo cancelado, outro** (outro exige descrição).
- Entra no histórico do pedido e no `audit_log` (`compras.divergencia`, `compras.divergencia_resolvida`). Lista geral em **🛒 Compras › ⚠️ Divergências no recebimento**, com a **contagem por fornecedor** (total e abertas) para apoiar a avaliação.
- **Não mexe no estoque nem no Financeiro sozinha**: receba só o que chegou (o saldo do pedido fica em aberto); devolução física = saída do estoque; abatimento = ajuste da conta a pagar no 💰 Financeiro por quem tem a permissão.

## 🔄 Sugestão de reposição (094)

Aba **🔄 Reposição** (`estoque.ver`). Para cada item ativo:

- **consumo diário** = (saídas − devoluções dos últimos N dias, todos os locais) ÷ N (N = 30, 60, 90 ou 180);
- **ponto de pedido** = estoque mínimo + consumo diário × **prazo de reposição** do item (campo novo no cadastro do item, em dias; vazio = 0);
- sugere quando **saldo + o que já está em compra em aberto ≤ ponto de pedido**, a quantidade para chegar a ponto de pedido + consumo diário × **dias de cobertura** (15 a 90), arredondada para cima (inteiro para unidade/par/jogo/caixa/pacote; 0,1 para litro/quilo/metro);
- mostra custo estimado (custo médio) e o último fornecedor que entregou.

É só sugestão: a pessoa confere, marca os itens e clica **🛒 Gerar requisição** (`compras.solicitar`) — sai **uma** requisição comum, que segue cotação, aprovação humana e pedido.

## 🖨️ Mapa comparativo e pedido de compra imprimíveis (094)

- **📊 Mapa comparativo** (no detalhe da requisição, com cotações): tabela item × fornecedor com o **menor preço de cada item em verde**, total (marca o menor), prazo, pagamento, validade, **média de avaliação** do fornecedor e observação. Alertas: **menos de 3 cotações**; **a escolhida não é a de menor total** (com a diferença); **sem justificativa**. O sistema não escolhe.
- **Justificativa da escolha:** ao escolher uma cotação que não é a de menor total, a tela pede a justificativa (prazo, qualidade, garantia…); com menos de 3 cotações, é opcional. Fica na requisição (`choice_reason`), no histórico e no mapa. Hoje **não bloqueia** o envio (ver pendências).
- **🖨️ Pedido de compra** (depois de emitido): comprador (CNPJ da unidade da requisição; sem ela, o CNPJ padrão), fornecedor (CNPJ, endereço, contato), itens, total, pagamento, prazo, local de entrega, aprovação (quem, quando, valor) e assinaturas. Abre em nova aba para imprimir ou salvar em PDF; o envio ao fornecedor é pela pessoa (e-mail/WhatsApp). Auditado (`compras.pedido_impresso`).

## Anexos e backup

Cotações/propostas, notas fiscais (PDF ou imagem) e **XML da NF-e**, até 10 MB cada e 40 por compra, gravados **cifrados** em `DATA_DIR/compras` (mesma chave dos documentos). A pasta `compras` entra no backup de arquivos para o Dropbox (docs/BACKUP.md). O download sai com `Content-Security-Policy: sandbox`; XML sempre como arquivo baixado.

## Histórico e auditoria

Cada compra tem histórico (quem, quando, o quê). Toda movimentação guarda quem lançou, data, saldo depois e custo médio depois. Ações importantes vão para o `audit_log` (`estoque.*`, `compras.*`). Tudo isolado por empresa (`company_id`): itens, locais, compras, fornecedores e OS de outra empresa não aparecem nem servem.

## API (`/api/compras`, equipe logada)

| Método e rota | O quê |
|---|---|
| `GET /meta`, `GET /resumo` | Listas para a tela e contadores |
| `GET/POST /locais`, `PUT /locais/:id`, `POST /locais/:id/desativar` e `/reativar` | Locais |
| `GET/POST /itens`, `GET/PUT /itens/:id`, `POST /itens/:id/arquivar` e `/reativar` | Itens (filtros `q`, `category`, `location_id`, `alerta`, `arquivados`) |
| `GET /movimentos`, `POST /movimentos/entrada`, `/saida`, `/devolucao`, `/ajuste`, `/transferencia` | Movimentações |
| `GET /alertas` | Itens abaixo do mínimo |
| `GET/POST /os/:id/pecas` | Peças do estoque numa OS |
| `GET/POST /pedidos`, `GET/PUT /pedidos/:id`, `PUT /pedidos/:id/itens` | Requisições |
| `POST /pedidos/:id/cotacoes`, `/cotacoes/:qid/escolher`, `/cotacoes/:qid/retirar` | Cotações |
| `POST /pedidos/:id/enviar`, `/aprovar` (`rev`, `total_cents`), `/reprovar`, `/emitir`, `/receber`, `/cancelar` | Fluxo |
| `POST /pedidos/:id/anexos`, `GET /pedidos/:id/anexos/:fileId` | Anexos |
| `POST /nfe-xml` | Lê um XML de NF-e enviado (não grava) |
| `POST /pedidos/:id/avaliacao` · `GET/POST /os/:id/avaliacao` | Avaliar o fornecedor do pedido / a oficina da OS (`prazo`, `qualidade`, `preco`, `atendimento` de 1 a 5, `comment`) |
| `POST /avaliacoes/:id/anular` | Anular uma avaliação (`reason`) |
| `GET /fornecedores?q=` · `GET /fornecedores/avaliacoes?key=s:<id>` | Lista com médias · histórico de um fornecedor (`key` também `d:<cnpj>` ou `n:<nome>` para os sem cadastro) |
| `GET/POST /inventarios`, `GET /inventarios/:id`, `GET /inventarios/:id/folha` | Inventários (094): lista (`status=abertos`), abrir (`location_id`, `category`, `blind`), detalhe, folha de contagem (HTML) |
| `POST /inventarios/:id/itens`, `PUT /inventarios/:id/contagem`, `POST /inventarios/:id/enviar`, `/aprovar` (`rev`), `/reprovar`, `/cancelar` | Fluxo do inventário |
| `GET /divergencias?status=`, `GET/POST /pedidos/:id/divergencias`, `POST /divergencias/:id/resolver` | Divergências no recebimento (094) |
| `GET /reposicao?dias=&cobertura=`, `POST /reposicao/requisicao` | Sugestão de reposição e geração da requisição (094) |
| `GET /pedidos/:id/mapa` (JSON), `GET /pedidos/:id/mapa.html`, `GET /pedidos/:id/impressao` | Mapa comparativo e pedido de compra imprimível (094) |

## Unidade (funcionário restrito às suas unidades)
- O **local de estoque** tem unidade (já existia) e a **requisição/pedido** ganhou o campo **Unidade** (em branco = a do local de entrega).
- O funcionário marcado em Empresas como **"só as suas unidades"** vê só os locais, saldos, movimentações e requisições/pedidos das unidades dele (sem unidade não aparece); saída para OS ou carro só de carro dele; o resto responde 404, e cadastrar em unidade que não é dele, 403 `FORA_DA_UNIDADE`. O **cadastro de itens é da empresa toda**: ele vê o item com o saldo só dos locais dele; o estoque mínimo e o alerta de mínimo somam todos os locais. A avaliação de fornecedores continua sendo a média da empresa. Quem não é restrito vê tudo, como antes. Detalhes em [EMPRESAS.md](EMPRESAS.md).

## 🏷️ Estoque avançado (migração 110) — aba "🏷️ Estoque avançado"
Tudo opcional. Item sem rastreio e empresa com a opção desligada funcionam exatamente como antes (há teste provando). Arquivos: `src/estoque-avancado.js` (rotas, curva ABC, etiquetas), `src/estoque-rastreio.js` (lote/série/custo por local usados pelas movimentações de `src/compras.js`), tela `public/estoque-avancado.js`.

### 🔁 Inventário cíclico (curva ABC)
- **Curva ABC pelo valor consumido:** soma das saídas (quantidade × custo da movimentação) na janela configurada (padrão 180 dias). Classe A até 80% do valor acumulado, B até 95%, o resto C. Item sem consumo é C. Os percentuais e a janela são da empresa.
- **Frequência de contagem por classe** (dias entre contagens de A, B e C; em branco = não agenda) e **dias de aviso de validade** (padrão 30). Ninguém começa com frequência: a empresa decide.
- **Agenda:** mostra, por local, os itens de cada classe que já passaram do prazo desde a última contagem aprovada (ou nunca contados).
- **"Abrir contagem"** cria o **inventário normal** (094) só com os itens escolhidos (pode ser às cegas). A contagem segue o fluxo de sempre: contar → enviar → aprovar. **Nada é ajustado sozinho**; o ajuste só acontece quando uma pessoa aprova a contagem.
- Permissões: ver = `estoque.ver`; mudar as regras = `estoque.ajustar`; abrir a contagem = `estoque.movimentar`. O Lion não acessa.

### 🏷️ Lote, validade, número de série e etiquetas
- No cadastro do item: **controla lote**, **controla validade**, **controla número de série** (só para unidade inteira: un, pç, jogo…) e **código de barras** (opcional, único na empresa; em branco usa o código do item).
- **Entrada / recebimento / devolução / ajuste:** o item rastreado exige o lote (e a validade) e uma série por unidade. A série não pode já estar em estoque nem ter sido usada. No recebimento do pedido, cada linha aceita `lot`, `expiry` e `serials`. Desde a frente 115, a **tela de recebimento** também pede esses campos, só nas linhas de item rastreado: lote, validade e nº de série (um por unidade, separados por vírgula ou linha). São opcionais ali; o que entrar sem eles fica no saldo "sem lote"/"sem série". O detalhe do pedido traz `track_lot`/`track_expiry`/`track_serial` em cada linha, e a lista de recebimentos mostra o lote e a validade que entraram.
- **Saída:** escolhe o lote (lista com saldo e validade). **Lote vencido é bloqueado**; para usar mesmo assim, marca "usar vencido", e isso exige `estoque.ajustar` e vai para a auditoria. Com série, escolhe quais séries saem.
- **Transferência** leva o lote e as séries para o local de destino.
- **Rastreio da série:** cada série guarda o histórico (entrada, transferência, saída para carro/OS, devolução, baixa). A aba "Séries" busca pelo número e mostra em qual carro/OS ela foi instalada.
- **Aviso de validade:** lotes vencidos e que vencem nos próximos N dias, com saldo.
- **Etiquetas para imprimir:** `GET /api/compras/etiquetas?ids=1,2&tipo=barras|qr&copias=N`. Código de barras **Code128** gerado no servidor (SVG, sem biblioteca nova); QR pela biblioteca `qrcode`, que já estava instalada. A pessoa imprime pelo navegador (não há integração com leitor ou impressora de etiquetas).
- Saldos e ajustes antigos **sem lote** ficam como "sem lote". Uma aprovação de inventário sem lote mexe só nesse resto.

### 💲 Custo médio por local (opção, DESLIGADA por padrão)
- A chave é `estoque_custo_por_local` (company_settings) e quem liga ou desliga é `estoque.ajustar`. A mudança vai para a auditoria.
- **Desligada:** o custo médio continua um só por item na empresa, exatamente como antes (há teste).
- **Ligada:** cada local passa a ter o seu custo médio (`stock_loc_costs`). Ao ligar, todos os locais começam com o custo médio atual do item. Na entrada, o custo médio do local é recalculado. A saída e o inventário usam o custo do local. Na transferência, o destino recebe pelo custo da origem. O custo médio geral do item continua sendo calculado, para os relatórios de sempre.
- Ver os custos por local: aba "Custo por local" ou `GET /api/compras/itens/:id/custos-locais`.

### Rotas (todas em `/api/compras`)
| Rota | Para quê |
|---|---|
| `GET /estoque-avancado/meta` | Opções, regras e permissões da tela |
| `GET /abc`, `PUT /abc/config`, `GET /abc/agenda`, `POST /abc/agenda/inventario` | Curva ABC, regras, agenda e abrir a contagem cíclica |
| `GET /itens/:id/lotes`, `GET /validade`, `GET /series?q=` | Lotes do item, aviso de validade, rastreio de série |
| `GET /etiquetas` (HTML) | Etiquetas com código de barras/QR |
| `GET /opcoes-estoque`, `PUT /opcoes-estoque/custo-por-local`, `GET /itens/:id/custos-locais` | Opção do custo por local |

## Não faz (ainda)

- Consulta/manifestação de NF-e na SEFAZ e importação automática das notas (precisa de certificado digital; ver P-11).
- Envio do pedido de compra pelo portal do fornecedor ou por e-mail automático (hoje: imprimir/PDF e a pessoa envia).
- Leitura do código de barras por leitor/celular (as etiquetas são impressas; buscar pelo código é digitando).
- Justificativa obrigatória para escolher cotação que não é a de menor total (hoje é alerta; decisão do dono).
- Requisição vinda direto da OS (peça que falta no estoque).
- Custo médio por local (o custo médio é um só por item na empresa).

## Ligações entre módulos (107)

Ver [LIGACOES.md](LIGACOES.md): carros do contrato público, nota → fatura, requisição da OS, pneus pelo Compras, conta a receber da venda do carro e defesa/recurso de multa com modelo do Jurídico.

## Justificativa obrigatória da cotação (125) — opção DESLIGADA por padrão

Opção da empresa `compras_justificativa_cotacao` (company_settings), em 📦 Compras › Compras › ⚙️ Opções de compras; liga/desliga quem tem **compras.aprovar** (o Lion não). `GET/PUT /api/compras/opcoes` { key, on }.
Desligada, a justificativa continua opcional. Ligada, escolher uma cotação de total maior que a mais barata (entre as cotações com preço para todos os itens) exige justificativa com **pelo menos 10 letras** (`JUSTIFICATIVA_OBRIGATORIA`, 400); ela fica no pedido (`choice_reason`), no histórico e na auditoria (`compras.cotacao_escolhida` com `justificativa`, `mais_barata: false`, `menor_total_cents`). Testes: `test/frente125-opcoes.test.js`.

## Formulário no padrão visual (frente 144)
O formulário de cadastro desta tela usa `.ds-form`/`.ds-field` (`window.fc` → `dsForm*` de `public/ds.js`): campos agrupados em seções, obrigatórios com *, e o erro aparece embaixo do campo (inclusive o que vem do servidor, quando a mensagem cita o campo). Só apresentação: as regras e as validações continuam no servidor. Ver docs/UX-PADRAO.md.

## Envio do pedido de compra ao fornecedor: e-mail do setor (frentes 172 e 178)

- Botão "📧 Enviar ao fornecedor" no pedido emitido (`POST /api/decisoes-172/compras/:id/enviar-fornecedor`, exige
  `compras.gerenciar`; só pessoas). Remetente "Compras — SAL"; a resposta e a cópia vão para o e-mail do setor de
  compras (`compras_email_setor`).
- **Frente 178 (decisão de 22/12/2026, P-172a):** o dono informou o endereço do setor de compras da SAL,
  `compras@aluguenasal.com.br`, gravado como padrão **só na empresa SAL** e só se o ajuste estava vazio.
- Quando o ajuste está vazio (as outras empresas), a resposta e a cópia vão para o **e-mail de envio já configurado
  no sistema** (Ajustes › Portal do site › E-mail), em vez de recusar. Nenhum endereço é inventado: sem e-mail do
  setor e sem e-mail de envio configurado, o envio é recusado (409 `SEM_EMAIL_SETOR`) e nada sai.
- O administrador (ou quem tem `compras.aprovar`) troca o endereço **pela tela** (frente 200, P-199d): Compras e estoque ›
  🛒 Requisições e pedidos › ⚙️ Opções de compras › "E-mail do setor de compras" (`GET`/`POST /api/decisoes-172/compras-email`,
  mesma permissão nos dois; e-mail validado na tela e no servidor; em branco apaga; auditoria `compras.email_setor` com o
  antes e o depois). A tarefa "Cadastrar o e-mail do setor de compras" em ✅ Tarefas aponta para esse caminho.

