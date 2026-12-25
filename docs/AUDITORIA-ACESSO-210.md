# Auditoria de acesso (frente 210)

Data: 23/12/2026. Trabalho de segurança **defensiva** no nosso próprio código: quem não devia ver ou mexer em alguma
coisa consegue? Tudo foi feito em **ambiente local, com dados fictícios, sem rede** (os testes sobem o servidor por
`test/210-servidor-sem-rede.js`, que recusa qualquer conexão para fora da máquina). Nada foi feito contra produção nem
contra terceiros.

Nenhuma regra de negócio aprovada mudou, nenhuma dependência nova, nenhuma migração, nenhuma permissão de perfil
alterada. Nenhum teste existente foi removido ou afrouxado.

## Resumo

| | |
|---|---|
| Rotas no servidor (lidas em tempo de execução) | **2.128** |
| Públicas, cada uma com o motivo escrito no teste | 40 |
| Com classificação conferida (`test/210-rotas-classificadas.json`) | 2.088 — 1.523 exigem permissão que o atendente padrão não tem; 279 só negam a quem teve as permissões padrão retiradas; 286 servem a qualquer pessoa logada |
| Rotas que respondem sem login fora da lista pública | **0** |
| Rotas que respondem 500 a pedido vazio, torto, gigante ou com aspas | **0** (depois das correções) |
| Falhas encontradas | 9 — nenhuma crítica; 2 altas, 4 médias, 3 baixas — **todas corrigidas, cada uma com teste que caía antes** |
| Pontos que dependem de decisão (não mexidos) | 6 — ver "Pendências propostas" |

A tabela completa das rotas (método, caminho, resposta sem login / ao atendente / ao administrador, middlewares e
permissões observadas) está em `docs/AUDITORIA-ACESSO-210-rotas.md`, gerada por máquina.

## Como rodar

```
# os cinco testes (entram no npm test)
node --test test/210-a-matriz-rotas.test.js      # matriz de todas as rotas (uns 60 s)
node --test test/210-b-isolamento.test.js        # empresas, unidades, carteiras, caminho de arquivo
node --test test/210-c-portais-links.test.js     # portal do cliente/fornecedor e links públicos
node --test test/210-d-lion-automacoes.test.js   # o que o Lion e as rotinas não podem fazer
node --test test/210-e-sessao-entrada.test.js    # sessão, 2FA, cabeçalhos, envio de arquivo, telas, SQL

# inventário (fora do npm test e da imagem): refaz a tabela de rotas
TMPDIR=/algum/lugar node scripts/auditoria-rotas.mjs saida.json --md docs/AUDITORIA-ACESSO-210-rotas.md
```

### A matriz cresce sozinha

- **Rota nova** sem classificação faz `test/210-a` cair. Depois de conferir que a rota exige o que devia:
  `ZAPDESK_210_GRAVAR=1 node --test test/210-a-matriz-rotas.test.js` regrava `test/210-rotas-classificadas.json` —
  revise a diferença antes de registrar. Rota pública nova entra na lista `PUBLICAS` do teste, com o motivo.
- **Tabela nova com empresa** entra sozinha na varredura de isolamento (o teste semeia uma linha marcada em toda tabela
  que tem `company_id`).
- **Função nova que recebe o autor** e não recusa o Lion por dentro faz `test/210-d` cair
  (`ZAPDESK_210_GRAVAR=1 node --test test/210-d-lion-automacoes.test.js` regrava `test/210-lion-funcoes.json`).
- **Chamada nova com autor que não é pessoa** (`{ type: 'lion' }`, `'system'`, `'gateway'`…) faz `test/210-d` cair.
- **Rota nova que recebe arquivo** entra sozinha no teste de envio (lida do fonte).
- **Campo com nome de texto cru no HTML** de uma tela, ou valor do pedido dentro do texto de um SQL, faz `test/210-e` cair.

## Falhas encontradas e corrigidas

Gravidade: **crítica** = qualquer pessoa de fora lê ou altera dado; **alta** = pessoa logada lê/altera o que não é
dela, ou roda script na sessão de outra; **média** = vazamento limitado ou detalhe interno exposto; **baixa** =
mensagem ruim, sem dado exposto.

| # | Gravidade | Onde | O que acontecia | Correção | Teste |
|---|---|---|---|---|---|
| F7 | **Alta** | `GET /media/:arquivo?name=…` | O tipo do conteúdo seguia o **nome pedido no link**. Um arquivo guardado como `.png`/`.pdf` com HTML dentro (enviado no chat da equipe ou em transmissão) abria **como página** no endereço do painel com `?name=pagina.html` (ou `.svg`). E um `.js` enviado saía como JavaScript, carregável por essa página (`<script src>` é aceito pela política do painel para arquivos do próprio servidor) — script rodando com a sessão de quem abrisse o link. Exige pessoa logada para enviar e alguém clicar. | O tipo vem do **arquivo guardado**, nunca do nome do link; arquivo de script/página/estilo sai como dado puro (`application/octet-stream`), em download isolado. `src/server.js` | `test/210-e` item 4 |
| F5 | **Alta** | `GET/PUT /api/portal/proprietario/veiculos/:id`, `…/:id/repasse`, `…/:id/documentos`, `PUT /api/portal/proprietario/documentos/:id`, `POST /api/frota/lancamentos/:id/apolice/desligar` | Funcionário **restrito à unidade 1** lia e alterava o proprietário/investidor, a regra de repasse e os documentos de um veículo da **unidade 2**, e desligava a apólice de um lançamento (sem placa) de outra unidade. | As seis funções passam a conferir a unidade do veículo/lançamento (`assertVehicleInScope`, `unitInScope`): fora da unidade = "não encontrado". `src/portal/portais.js`, `src/portal/proprietario-repasse.js`, `src/frota/apolice-pagamentos.js` | `test/210-b` item 3 |
| F4 | Média | Trilhas, POPs e materiais (Qualidade), cargos, colaborador e férias coletivas (RH), etiquetas, respostas rápidas, filas, setores do usuário | Setor **próprio de outra empresa** (P-67) era aceito no cadastro e o nome dele voltava na resposta; `GET /api/atendimento/filas` listava regra apontando para setor de outra empresa. Vazamento só do **nome do setor**. | Nova conferência única `setorPertence(empresa, setor)` em `src/core/setores-empresa.js`, usada em todos esses cadastros. | `test/210-b` itens 1a, 1b, 1c |
| F9 | Média | `POST/PUT /api/crm/customers`, `POST/PUT /api/crm/opportunities` | O campo "responsável" aceitava **qualquer número**: uma pessoa de outra empresa do sistema virava responsável do cliente/da oportunidade e a ficha devolvia o **nome dela** (dava para ler, um a um, o nome das pessoas das outras empresas). | O responsável tem de ser pessoa da empresa (ou com acesso liberado a ela); só confere quando o responsável muda. `src/crm/customers.js` | `test/210-b` itens 1a e 1d |
| F1 | Média | Qualquer rota cujo erro escapasse (achado em `POST /api/broadcasts/:id/:act` e `DELETE /api/broadcasts/:id`, só administrador) | Erro lançado fora de promessa escapava do `wrap()` e caía na página padrão do Express: HTML em inglês **com a pilha e os caminhos de arquivo do servidor**. Não havia tratador final de erro. | `wrap()` pega também erro síncrono; novo tratador final responde JSON em português sem detalhe (o detalhe vai só para o log). `src/server.js` | `test/210-a` item 3c |
| F6 | Média | 38 rotas de envio de arquivo (documentos de RH, jurídico, empresas, frota, financeiro, tarefas, vistorias, importações…) | Arquivo **acima do limite** respondia erro 500 (antes da F1, a página do Express com a pilha). | O tratador final reconhece a recusa do leitor de arquivos: **413** "Arquivo grande demais para este envio". `src/server.js` | `test/210-e` item 4 |
| F2 | Baixa | `POST /api/flow/:channel/simulate` | Sem o fluxo no pedido: erro 500 com texto interno em inglês (`Cannot read properties of undefined`). | 400 "Envie o fluxo para simular." `src/flow/routes.js` | `test/210-a` item 3c |
| F3 | Baixa | `POST /api/portal/dbx/finish` | Sem o código (ou sem rede): erro 500 genérico. | 400 "código obrigatório"; falha de rede = 502 "Dropbox indisponível". `src/portal/routes.js` | `test/210-a` item 3c |
| F8 | Baixa | Todas as respostas | Cabeçalho `X-Powered-By: Express` anunciava a tecnologia do servidor. | Desligado. `src/server.js` | `test/210-e` item 3 |

### Como reproduzir localmente (antes da correção)

Suba um servidor local com banco temporário (`DATA_DIR=<pasta> PORT=<porta> node test/210-servidor-sem-rede.js`) no
commit anterior ao da correção (`git log --oneline -- test/210-*.test.js`), entre com um usuário de teste e:

- **F7**: no chat da equipe, envie um arquivo chamado `foto.png` cujo conteúdo é HTML
  (`POST /api/team/geral`, campo `file`). A resposta traz `media_file`. Abra
  `/media/<media_file>?name=pagina.html`: vinha `Content-Type: text/html`, sem download.
- **F5**: crie um usuário com `frota.editar` restrito à unidade 1 (`user_unit_scope` + `user_units`) e peça
  `GET /api/portal/proprietario/veiculos/<id de um veículo da unidade 2>`: vinha 200 com o proprietário.
- **F4**: na empresa 2, `POST /api/qualidade/trilhas` com `department_id` de um setor próprio da empresa 3: gravava e
  devolvia o nome do setor.
- **F9**: na empresa 2, `PUT /api/crm/customers/<id>` com `owner_id` de um usuário da empresa 3: gravava, e a ficha
  mostrava o nome dele.
- **F1**: como administrador, `DELETE /api/broadcasts/abc`: vinha HTML com `at file:///…/src/…`.
- **F6**: `POST /api/tarefas/<id>/anexos` com arquivo de 30 MB: vinha 500.
- **F2/F3**: `POST /api/flow/whatsapp/simulate` com `{}`; `POST /api/portal/dbx/finish` com `{}`.
- **F8**: `curl -I http://127.0.0.1:<porta>/`.

Os testes fazem exatamente isso; revertendo a correção de cada item, o teste indicado cai.

## O que foi testado e passou

**Matriz de rotas (`210-a`)** — sem login, toda rota fora da lista pública responde 401; o atendente padrão recebe 403
nas 1.523 rotas de permissão, nunca 200 nem 500; toda rota recebeu seis pedidos ruins (id que não existe, id de texto,
corpo vazio, JSON quebrado, ~60 campos de 4.000 caracteres, tipos trocados, aspas nos valores **e nos nomes** dos
campos) como anônimo, atendente e administrador: nenhuma responde 500, nenhuma mensagem de erro traz caminho de
arquivo, SQL, pilha ou chave, e as respostas de erro são JSON em português (as rotas de máquina — webhooks e MCP —
respondem no protocolo delas).

**Isolamento entre empresas (`210-b`)** — a empresa B recebe uma linha marcada em **toda** tabela que tem empresa
(mais de 380), todas com o mesmo número; um administrador só da empresa A pede todas as rotas `/api` com esse número
na URL e no corpo (ler, alterar, apagar, exportar, anexar, referenciar): a marca de B não aparece em nenhuma resposta,
a "assinatura" de todas as linhas de B fica igual, nenhum registro de A passa a apontar para B, a auditoria de B fica
limpa. O mesmo com registros de verdade (reserva, contrato, locação fechada, fatura, lançamentos) entre duas empresas:
leitura direta, impressão, exportação CSV/Excel/PDF, busca global, autocompletar, contadores, anexos e vínculos
cruzados — tudo 403/404/400. A empresa principal também não lê as licenciadas (fora o que é dela por definição: a
cópia de segurança da instalação e a auditoria de segurança).

**Unidade e carteira (`210-b`)** — funcionário com todas as permissões, restrito à unidade 1, contra registros da
unidade 2 em todas as rotas: nada aparece nem muda (exceções: as mesmas do teste 138 — listas de seleção de unidade —
mais a busca de origens do Marketing, ver pendência P-210a). Vendedor restrito à própria carteira não vê nem altera o
cliente de outro vendedor em nenhuma rota.

**Caminho de arquivo (`210-b`)** — `../`, `..%2f`, `%2e%2e/`, caminho absoluto e byte nulo em toda rota de leitura com
parâmetro, em `/media`, `/manual` e nos arquivos estáticos: nunca devolve arquivo de fora da pasta.

**Portal e links públicos (`210-c`)** — link de aceite do contrato e link da fatura: só o token inteiro abre; token
alterado, encurtado, em minúsculas, o resumo guardado no banco, o número do documento ou um id em sequência = "link
inválido" sem nenhum dado; link vencido e link revogado recusados; link novo invalida o anterior; 5 documentos errados
bloqueiam o aceite. Portal do cliente e do fornecedor: a conta de um varre todas as rotas do portal contra o universo
de outra conta (mais de 300 tabelas marcadas) — nada aparece, nada muda; sessão vencida, alterada, curta, de conta
bloqueada ou o número da conta no lugar do token = 401/403; a sessão do portal não entra no painel e vice-versa.
Acompanhamento por protocolo + chave: o protocolo é sequencial, mas chave errada responde igual a protocolo que não
existe, e há limite de tentativas (429). Webhook do gateway de pagamento: sem o token da empresa = 401; o token de
uma empresa não vale na outra.

**Lion e rotinas (`210-d`)** — para todas as permissões do sistema, quem não é pessoa não tem nenhuma; o Lion só tem
`reservas.ver`, `reservas.criar` e `crm.ver`, e nenhuma delas é "só de pessoa". Das 1.734 funções do servidor que
recebem o autor, **1.545 recusam o Lion por dentro** e também recusam rotina, gateway, cliente do link e automação,
sem gravar nada; as outras 189 dependem da conferência da rota (lista fechada em `test/210-lion-funcoes.json`). O
código que age como Lion só chama cotação, abertura de pedido de reserva e vínculo com o cadastro. As ações sensíveis
das frentes 195–208 foram chamadas uma a uma como Lion, rotina, automação e gateway — e-mail de documento, baixa,
estorno, cancelamento e substituição de fatura, desconto, limite de desconto, desbloqueio de cliente, aprovação e
proposta de reajuste, medição e fatura do Fleet, captura de caução, aprovação de despesa: todas recusadas.

**Sessão e entrada (`210-e`)** — trocar a própria senha exige a atual e derruba os outros aparelhos; o administrador
trocar a senha de alguém derruba todas as sessões da pessoa; desativar derruba na hora e reativar não devolve a sessão
antiga; sair invalida o cookie; cookie alterado ou o valor guardado no banco não entram; o cookie é `HttpOnly` e
`SameSite`; atendente não se promove; senha errada responde igual para usuário que existe e que não existe.
Verificação em duas etapas: quem precisa dela só adia a configuração 3 vezes (regra existente) e depois nenhuma das
1.400 rotas de escrita abre sessão só com a senha, nem "guardar outra conta" nem "trocar de conta". Cabeçalhos de
segurança presentes em página, API, estático e portal. Envio de arquivo: 78 rotas receberam HTML, SVG com script,
HTML com nome de `.png`/`.pdf`, `.js` e `.css` — nenhum volta como página nem como script; acima do limite é recusado.
Telas: nenhum campo com nome de texto colocado cru no HTML (50 ocorrências conferidas: todas números ou códigos fixos);
nas telas novas das frentes 195–208 (`carteira-196.js`, `formato-201.js`, `frente-203.js`) nenhum campo cru; nada de
`eval`, `new Function` ou `document.write`. SQL: nenhum valor do pedido dentro do texto de um SQL.

## O que NÃO foi testado

- **Produção e serviços externos**: nada. Gateway de pagamento real, e-mail real, WhatsApp real, Dropbox e PNCP não
  foram chamados (as integrações respondem "indisponível" nos testes).
- **Tempo real (socket)**: a queda do socket de quem foi desativado é coberta pelo teste 105, não repetida aqui.
- **Navegador de verdade**: a leitura das telas é do código-fonte (campo cru no HTML), não a execução no navegador.
  Variáveis soltas e funções que montam HTML foram consideradas prontas (elas escapam por dentro); 672 interpolações
  de campo numérico não foram abertas uma a uma.
- **SQL montado com nomes de coluna** (`UPDATE … SET ${campos}`): cerca de 250 pontos; os nomes vêm de listas fixas
  nos pontos lidos por amostra e o teste manda nomes de campo hostis a todas as rotas, mas a maioria das rotas de
  edição responde "não encontrado" antes de chegar ao SQL. Não foi lido um a um.
- **Classe "só login" (286 rotas)**: travada pelo comportamento (o atendente padrão alcança), conferida por amostra —
  em várias a validação (400/404) vem antes da conferência de permissão, que está dentro da função.
- **Força bruta com muitos endereços**, negação de serviço e desempenho sob ataque.
- **Dependências** (bibliotecas de terceiros) e o sistema operacional do servidor.
- **Aditivo de contrato e vistoria/assinatura pelo link**: usam o mesmo mecanismo de token do contrato (testado); o
  link do aditivo só foi coberto pela varredura de rotas públicas, não pelo roteiro de aceite.

## Pendências propostas (dependem de decisão — nada foi mudado)

| Código | O que é | Por que não foi mexido |
|---|---|---|
| P-210a | `GET /api/marketing/origens/buscar` mostra reserva de outra unidade a quem é restrito por unidade e tem `marketing.gerenciar`. | O Marketing é documentado como área central (vê todas as unidades). Decidir se a busca de origens deve respeitar a unidade. |
| P-210b | `POST /api/crm/customers/:id/anonymize` e `POST /api/crm/documents/:id/delete-file` recusam quem não é administrador com **400** (código `SEM_PERMISSAO`) em vez de 403. | A recusa funciona; mudar o número muda o que a tela trata. |
| P-210c | `GET /api/users` mostra a qualquer pessoa logada o usuário de entrada e as permissões dos colegas da empresa. | É usado por várias telas (atribuir conversa, tarefa). Decidir se o atendente deve ver só nome e setor. |
| P-210d | 189 funções do servidor não conferem o autor por dentro: dependem só da rota. Cinco delas **gravam** (encargos e régua de cobrança, importação de contatos das conversas). | Hoje nenhuma é alcançada pelo Lion nem por rotina (teste 210-d, item 3). Colocar a conferência dentro delas é reforço, não correção. Frentes 214, 225, 227 e 228: a lista caiu para 166; as 55 que deixavam o pedido passar foram examinadas uma a uma em `docs/ACESSO-FUNCOES-228.md`. Frente 229: as 117 que paravam na validação antes de olhar o autor foram examinadas uma a uma (`docs/ACESSO-FUNCOES-229.md`); 75 passaram a conferir por dentro e a lista caiu para 93. |
| P-210e | Anexo do pedido de compra e anexo da multa aceitam `.svg`. | O arquivo só sai em documento isolado (sem script). Recusar `.svg` muda o que a tela aceita. |
| P-210f | As rotas de máquina públicas (webhooks, MCP) respondem erro em inglês curto. | É o protocolo de quem chama (Meta, gateway, cliente MCP). |

## Registro de transparência

Durante a exploração inicial, **antes** de o bloqueio de rede estar completo, três pedidos saíram da máquina por
acidente: duas consultas à busca pública do PNCP (`/api/licitacoes/pncp/buscar`, com termo de teste) e uma chamada ao
endereço de token do Dropbox com código vazio (`/api/portal/dbx/finish`, recusada por eles). Nenhum dado nosso foi
enviado. A causa era a variável `https_proxy` em minúsculas; desde então o servidor de teste apaga todas as variáveis
de proxy e recusa qualquer conexão que não seja local (`test/210-servidor-sem-rede.js`). Observação: o teste antigo
`test/seguranca-rotas.test.js` (138) também chama a rota do PNCP quando há rede — não foi alterado.

## Arquivos

- Testes: `test/210-a-matriz-rotas.test.js`, `test/210-b-isolamento.test.js`, `test/210-c-portais-links.test.js`,
  `test/210-d-lion-automacoes.test.js`, `test/210-e-sessao-entrada.test.js`.
- Apoio dos testes: `test/210-apoio.js`, `test/210-fuzz.js`, `test/210-varredura-tela.js`,
  `test/210-servidor-sem-rede.js`, `test/210-rotas-classificadas.json`, `test/210-lion-funcoes.json`.
- Inventário: `scripts/auditoria-rotas.mjs` → `docs/AUDITORIA-ACESSO-210-rotas.md`.
- Correções: `src/server.js`, `src/core/setores-empresa.js`, `src/qualidade.js`, `src/rh.js`, `src/rh-gestao.js`,
  `src/rh-pessoal.js`, `src/atendimento-avancado.js`, `src/atendimento-canais.js`, `src/portal/portais.js`,
  `src/portal/proprietario-repasse.js`, `src/portal/routes.js`, `src/frota/apolice-pagamentos.js`,
  `src/flow/routes.js`, `src/crm/customers.js`.
