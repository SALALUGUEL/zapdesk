# Manual da plataforma (frente 185) — guia para quem desenvolve

O **📘 Manual** é o módulo que ensina a equipe a usar o sistema, tela por tela. Fica dentro do painel, aberto a
**qualquer pessoa logada**. Este arquivo explica como ele é montado e **como mantê-lo em dia** quando uma tela muda.

> Regra da casa: **mudou a tela, mudou o Manual no mesmo commit.** O teste `test/185-manual.test.js` quebra o
> `npm test` quando um módulo ou uma aba fica sem capítulo, ou quando um capítulo aponta para algo que saiu.

## Onde fica cada coisa

| O quê | Onde |
|---|---|
| Conteúdo (um arquivo por módulo) | `public/manual/<modulo>.json` |
| Ordem dos módulos e grupos | `public/manual/indice.json` |
| Tela do Manual (índice, pesquisa, selo, botão ❓) | `public/manual.js` + `public/css/manual.css` |
| Servidor (índice leve, módulo, pesquisa) | `src/manual.js` — rotas `GET /api/manual/indice` e `GET /api/manual/modulo/:id` |
| Resultados "Manual" na busca da tela inicial | `src/busca-global.js` (grupo `manual`) e `public/busca-global.js` (`tipo: 'manual'`) |
| Teste de cobertura | `test/185-manual.test.js` |
| Imagens das telas (frente 198) | `public/manual/img/<nome>.webp` — citadas no campo `imagens` dos capítulos e das tarefas |
| Captura das imagens (ferramenta de quem desenvolve) | `scripts/manual-capturas.mjs` (roda), `scripts/manual-capturas-roteiro.mjs` (que tela fotografar), `scripts/manual-capturas-dados.mjs` (dados fictícios), `scripts/manual-capturas-tela.mjs` (apoio do navegador) |

O conteúdo mora em `public/` porque a imagem de produção só leva `src/`, `public/` e `test/`. A pasta
`/manual/*` e as rotas `/api/manual/*` exigem login. O painel **não** carrega o conteúdo ao abrir: o índice vem
quando o Manual é aberto e cada módulo só quando é lido (ou na primeira pesquisa).

## Formato de um módulo

```json
{
  "id": "frota",                      // nome do arquivo, sem .json
  "titulo": "Frota", "icone": "🚗",
  "grupo": "operacao",                // um id de "grupos" do indice.json
  "btn": "#btnFrota",                 // botão que abre o módulo no painel (some em módulos-guia)
  "dlg": "frotaDlg",                  // id da janela do módulo (é onde entra o botão ❓)
  "acesso": { "perms": ["frota.ver"] },
  "resumo": "Uma frase sobre o módulo.",
  "capitulos": [ ... ]
}
```

## Formato de um capítulo (uma aba, tela ou função)

```json
{
  "id": "multas",                     // único dentro do módulo; vira o link #manual/frota/multas
  "titulo": "Multas",
  "aba": "frMultas",                  // id da aba (o valor do data-…pane do botão da aba)
  "rotulo": "🧾 Multas",              // texto da aba como aparece na tela
  "acesso": { "perms": ["frota.ver"], "nota": "Lançar exige a permissão de editar a Frota." },
  "serve": "Para que serve, em uma ou duas frases.",
  "tarefas": [
    { "titulo": "Lançar uma multa", "passos": ["Abra **🚗 Frota**…", "Clique em **➕ Lançar multa**.", "…"], "obs": "opcional" }
  ],
  "regras": ["O que a pessoa precisa saber (alçada, bloqueio, o que só o administrador faz, o que o Lion nunca faz)."],
  "duvidas": [["Mensagem ou pergunta comum", "Resposta."]],
  "chaves": ["multa", "infração"]     // palavras que a pessoa digitaria na pesquisa
}
```

Campos opcionais: `sub` (subtela das Locações, com `"aba": "comRent"`, ou sub-aba dos Contratos, com
`"aba": "comContracts"` e o valor do `data-ct`), `dentro` (nome do botão/subtela dentro da aba, **igual ao rótulo da
tela**: é por ele que o botão ❓ acha o capítulo de uma aba que não tem id, como a "📅 Tarifa por calendário"), `botao` (quando o capítulo abre por outro botão, ex.: `"#btnNew"`), `onde` (`{ "pc": "…", "cel": "…" }`,
substitui o caminho calculado), `aviso` (faixa no alto), `links` (`[["modulo", "capitulo"], …]`) e `links_titulo`.
`**texto**` vira negrito — use para **nomes de botões e abas, exatamente como estão na tela**.

## Imagens das telas (frente 198)

O capítulo e cada tarefa aceitam o campo opcional `imagens` (lista; se existir, tem pelo menos uma imagem):

```json
"imagens": [
  { "arquivo": "frota-multas.webp",
    "legenda": "A lista de multas: os cartões do alto mostram o que falta fazer. O botão Lançar multa abre o cadastro.",
    "alt": "Aba Multas com os cartões de pendências, o botão Lançar multa e a lista de multas." }
]
```

- **No capítulo**, as imagens aparecem na seção "Como é a tela", logo depois de "Onde fica". **Na tarefa**, aparecem
  depois dos passos. A mesma imagem pode ser citada em mais de um capítulo (o "Por função / perfil" reaproveita as
  dos módulos).
- `arquivo`: só o nome, em `public/manual/img/`. Minúsculas, números e hífen, começando pelo módulo:
  `<modulo>-<assunto>.webp` (`comercial-cotar.webp`, `frota-vistoria-nova.webp`). Aceita `.webp`, `.jpg` e `.png`.
- `legenda` (obrigatória): **ensina** — o que olhar na tela e onde clicar. Sem negrito e sem jargão.
- `alt` (obrigatório): **descreve** a imagem para quem não a vê (leitor de tela, imagem que não carregou). Não pode
  ser igual à legenda.
- O leitor (`public/manual.js`) desenha `<figure>` com `loading="lazy"`, largura e altura (o servidor mede o arquivo
  e manda `largura`/`altura` junto do módulo, para a página não pular), e um botão que **amplia** a imagem numa
  janela simples (fecha com Esc, no ✕ ou clicando fora; clicar na imagem alterna entre caber na tela e o tamanho
  real). A imagem nunca passa da largura da tela e sai na impressão. Nada de biblioteca nova e nada de mudar a CSP:
  as imagens vêm do próprio sistema (`/manual/img/…`, atrás do login como o resto de `/manual`).
- Limites (o teste cobra): **120 KB por imagem** e **12 MB na pasta** (eram 6 MB até a frente 206, que pôs imagem em
  quase todo capítulo com tela); largura de até 1366 px. Imagem que passa de 118 KB é cortada no rodapé pelo próprio
  script de captura até caber.

### Regras das capturas

1. **Só dado fictício.** As imagens saem de um banco vazio com dados de exemplo: "Locadora Exemplo", clientes
   "Cliente Exemplo …", placas `EXE1A01`…, CPF/CNPJ de teste, telefones `(65) 99999-01xx`. Nunca fotografe a
   produção nem um banco com dado real, token, senha ou telefone de verdade.
   CNPJ de exemplo: use os de teste já declarados em `scripts/manual-capturas-dados.mjs` (sequências evidentes,
   com dígito válido); não invente um número "qualquer", que pode ser o de uma empresa de verdade. Texto pronto
   do sistema que cita a empresa (a mensagem sugerida da régua de cobrança) é trocado pelo da empresa fictícia no
   próprio roteiro de dados. A conferência imagem por imagem da frente 217 está em `docs/MANUAL-IMAGENS-217.md`.
2. Navegador em **1366×768, tema claro, escala 1**, recortando a área útil (a janela do módulo).
3. Formato leve: **WebP qualidade 70**.

### Como refazer ou acrescentar uma imagem

```
node scripts/manual-capturas.mjs                  # refaz todas
node scripts/manual-capturas.mjs frota comercial  # só as que começam com "frota" ou "comercial"
node scripts/manual-capturas.mjs --lista          # nomes que o roteiro produz
node scripts/manual-capturas.mjs --dados          # só cadastra os dados e mostra o que o servidor recusou
node scripts/manual-capturas.mjs --servidor       # deixa o servidor no ar com os dados (usuário admin / admin123)
```

O script sobe o servidor numa porta livre, com banco temporário (pasta em `TMPDIR`, apagada no fim) e
`ZAPDESK_2FA_EMERGENCIA_OFF=1` e `ZAPDESK_DEMO=1` (frente 205: o banco novo nasce com a empresa fictícia "Locadora
Exemplo", sem os dados reais da SAL; ver `docs/QA-TELAS.md`), cadastra os dados fictícios pela API, abre cada tela do roteiro e grava a imagem em
`public/manual/img/`. Precisa de Playwright e de um Chrome (não são dependência do projeto: o script usa a instalação
global; `PLAYWRIGHT_DIR` e `CHROME` apontam para outro lugar) e do `sharp` que já vem em `node_modules` (na falta
dele, `ffmpeg`).

Imagem nova:

1. Acrescente um item em `scripts/manual-capturas-roteiro.mjs`: `{ arquivo: 'modulo-assunto', ir: async (A, D) => { … } }`
   — `A` são as funções de apoio (`modulo`, `aba`, `clicar`, `clicarTexto`, `preencher`, `rolarAte`…) e `D` os ids do
   que foi cadastrado. Sem `alvo`, o recorte é a janela aberta; `alvo` recorta um seletor; `inteira` fotografa a tela.
2. Precisa de um dado que ainda não existe? Cadastre em `scripts/manual-capturas-dados.mjs` (sempre fictício) e confira
   com `--dados` que o servidor não recusou nada.
3. Rode o script só para ela (`node scripts/manual-capturas.mjs modulo-assunto`) e **olhe a imagem**.
4. Cite a imagem no capítulo ou na tarefa (`imagens`), com legenda e alt.
5. `node --test test/185-manual.test.js`.

### A tela de cada capítulo (frente 206)

Além das imagens feitas à mão (um item do roteiro para cada uma), o roteiro tem a lista `TELAS_DOS_CAPITULOS`
(`scripts/manual-capturas-roteiro.mjs`): módulo do Manual → capítulos. Para cada capítulo da lista o script abre o
capítulo no Manual e clica em **Abrir esta tela** (função de apoio `A.capitulo(modulo, capitulo)`), ou seja, o
módulo, a aba e a sub-aba vêm do próprio capítulo, e a foto só sai se o caminho do Manual funcionar. O recorte é o
alto da janela (540 px: abas, filtros, botões e as primeiras linhas). O arquivo sai como
`<prefixo do módulo>-<capítulo>.webp`.

- Capítulo novo com tela: acrescente o id dele na lista do módulo, rode `node scripts/manual-capturas.mjs <arquivo>`,
  olhe a imagem e cite-a no capítulo (`imagens`, com legenda e alt).
- `MANUAL_IMG_INFO=/caminho/info.json node scripts/manual-capturas.mjs …` grava, para cada foto, o que aparece no
  recorte (aba ativa, botões, colunas, quadros, campos, aviso de lista vazia). Serve de apoio para escrever o texto
  alternativo: descreva o que a imagem mostra, não o que a tela faz.
- Tela que aparece vazia na foto: cadastre o dado fictício em `scripts/manual-capturas-dados.mjs` (blocos "frente 206" e "frente 211").
- (frente 211) Conversas de exemplo: `conversasDeExemplo(api)` (em `manual-capturas-dados.mjs`) abre três conversas
  pelo chat do site com visitantes fictícios — é o que alimenta as fotos de Conversas e do Lion no atendimento. O
  texto do robô e o site autorizado do chat também são trocados por fictícios ali.
- (frente 211) Item do roteiro que muda algo para a foto (um filtro, a aparência) pode ter `depois: async (A, D) => {…}`,
  que roda logo depois da foto e desfaz a mudança, para não vazar para a foto seguinte.
- (frente 211) Legenda e alt citam **nomes** (cartões, botões, colunas), nunca números que mudam com o dado de exemplo
  ("0 Processos ativos") nem datas ("ter 22/12"). Lista vazia na foto: o texto diz que está vazia.
- (frente 223) Os dois capítulos do Site (`site/minha-conta` e `site/area-do-fornecedor`) têm imagem: nenhum capítulo
  fica sem. As páginas ficam fora do painel (`site-aluguenasal/`), então o item do roteiro usa `propria: async
  ({ browser, base, UA, dados }) => PNG` em vez de `ir`: a função `paginaDoSite` (em `manual-capturas-roteiro.mjs`)
  serve os arquivos do site dentro do navegador das capturas, no endereço do servidor temporário, aponta a página para
  o portal desse servidor, **bloqueia todo pedido para fora de 127.0.0.1** e recorta só a área da conta (o cabeçalho e
  o rodapé do site, com a marca e os contatos de verdade, ficam fora). A sessão de exemplo vem de `sessoesDoSite`
  (em `manual-capturas-dados.mjs`), que grava a sessão direto no banco temporário — o site só abre sessão com código
  enviado por WhatsApp ou e-mail, e a captura não envia nada. Mudou a página do site? Rode
  `node scripts/manual-capturas.mjs site-`.
- (frente 223) As 17 telas que apareciam vazias têm dado fictício no bloco "frente 223" de `manual-capturas-dados.mjs`.
  O bloco fica antes das conversas de exemplo para a foto da Auditoria continuar terminando nos mesmos registros.
- `test/206-manual.test.js` cobra **pelo menos 200 capítulos com imagem** e legenda/alt que não se repetem.

Mudou uma tela? Rode o script para as imagens daquele módulo e confira o resultado antes de enviar. Tirou uma
imagem do capítulo? Apague o arquivo e o item do roteiro — imagem solta na pasta derruba o teste.

### Declaração de acesso (obrigatória em todo capítulo)

| Valor | Significa |
|---|---|
| `{ "todos": true }` | qualquer pessoa logada usa |
| `{ "admin": true }` | só o administrador |
| `{ "perms": ["a.b", "c.d"] }` | quem tem **qualquer uma** dessas permissões (chaves de `src/core/permissions.js`) |
| `"nota": "…"` | frase extra em "Quem tem acesso" (ex.: "aprovar exige…") |
| `"info": true` | capítulo-guia, sem tela: não mostra selo |

O selo (**✅ Você tem acesso** / **🔒 Sem acesso**) é decidido na tela com as permissões que o servidor devolve em
`/api/me` (as mesmas de `userPermissions()`), nunca com uma cópia da tabela. O Manual **só informa**: abrir a tela
continua passando pelas regras do próprio módulo, e ler um capítulo não libera nada.

## "Abrir esta tela" sem espera fixa (frente 191, P-185e)

O botão **Abrir esta tela** clica no botão do módulo, depois na aba e na sub-aba do capítulo, uma atrás da outra, sem
pausa fixa (a pausa de 0,5 s da frente 188 saiu). Isso só é seguro porque as telas com sub-aba descartam a resposta
atrasada da aba anterior em vez de desenhá-la por cima da nova: Contratos (`renderContracts` em `public/app.js` e
"⏰ A vencer" em `public/contratos-extra.js`), Locações › Disponibilidade (`public/rent.js`) e Mapa, Kanban e Lista de
reservas (`public/frente174.js`). Tela nova com sub-aba
segue a mesma regra: guarde o elemento em que vai desenhar antes do `await` e confira se ele ainda está na tela
(`el.isConnected`) ou se o número do desenho ainda é o último, antes de escrever.

### Módulo e abas que chegam depois (frente 211, P-206c)

Vários módulos só mostram o botão alguns segundos depois de a página carregar (cada um pergunta ao servidor se a pessoa
pode vê-lo, com um `setTimeout` para escalonar as consultas da abertura), e alguns só abrem a janela depois de outra
consulta (Qualidade, Cadastros LOCAVIA). Por isso o **Abrir esta tela**:

- enquanto a página é nova (até 12 s, `ESPERA_MODULOS_MS` em `public/manual.js`), **espera o botão do módulo aparecer**
  (o botão do Manual mostra "Abrindo…"); depois disso, botão escondido é falta de acesso e o aviso sai na hora;
- conta a espera da **aba** (3 s) a partir de a **janela do módulo estar aberta**, não do clique.

As esperas de escalonamento dos módulos que apareciam mais tarde foram encurtadas: nenhuma passa de 5,5 s (o Cadastros
LOCAVIA aparecia aos 7,8 s; agora aos 4,8 s). Módulo novo: use uma espera de até 5,5 s — `test/211-c-manual-abrir.test.js`
cobra.


## "Abrir esta tela" no celular e em aba que redesenha (frente 220, P-218a)

Duas causas faziam o botão falhar, e as duas foram corrigidas em `public/manual.js`:

- **Barra de abas trocada por seletor.** No celular, Ajustes (`#adminDlg`) e Cadastros LOCAVIA (`#lv186Dlg`) escondem
  a barra de abas inteira e mostram um seletor ("Ir para", "Aba"). O Manual só aceitava aba com o botão à vista: dizia
  "esta aba não está disponível para você" e a pessoa ficava na primeira aba (WhatsApp, Reservas). Agora a aba conta
  como alcançável quando o que está escondido é a **barra** e a mesma aba é oferecida num seletor à vista da janela
  (`abaNoSeletor`). Aba escondida por falta de permissão (classe `hidden` ou `display: none` no próprio botão)
  continua fora. O botão **❓ Manual** do cabeçalho usa a mesma regra para achar a aba ativa.
- **Aba de dentro escolhida antes de a tela redesenhar.** Quando a janela já tinha ficado na aba de fora (ex.: Comercial
  em Precificação), o botão de dentro ("📅 Tarifa por calendário") já estava na tela na hora do clique, mas a aba de
  fora ainda buscava os dados e redesenhava em seguida — a escolha se perdia. Por 2,5 s o Manual confere se a escolha
  continua valendo e escolhe de novo se a tela foi redesenhada; para na hora se a pessoa tocar ou digitar.

Janela nova que trocar a barra de abas por um seletor no celular precisa manter os botões das abas no documento e pôr
no seletor um `<option value>` com o mesmo id da aba. Conferência: todos os capítulos com **Abrir esta tela**, em
sequência e sem fechar a janela anterior, em 1366, 390 e 360 de largura (254 de 254 nos três tamanhos na frente 220).
Teste da regra sem navegador: `test/220-a-manual-e-nomes.test.js`.

## Passo a passo: acrescentei uma aba (ou um módulo). E agora?

1. Rode `node --test test/185-manual.test.js`. Ele diz qual aba ficou sem capítulo e em que arquivo ela foi achada.
2. Abra `public/manual/<modulo>.json` e acrescente o capítulo com `"aba": "<id da aba>"`. Módulo novo: crie o
   arquivo e inclua o id em `indice.json` (com `btn` e `dlg`, para ganhar o botão **❓ Manual** na janela).
3. Escreva para leigo: frases curtas, o nome real de cada botão em negrito, um passo por ação. Sem nome de arquivo,
   rota ou sigla técnica (o teste recusa `/api/`, `.js`, "endpoint"…). Exemplos sempre fictícios — nunca dado de cliente.
4. Declare o `acesso` com a mesma permissão que o servidor exige para aquela tela.
5. Só descreva o que **existe**. Integração desligada ou futura aparece como "**ainda não está disponível**".
6. Mudou o nome de um botão? Procure o nome antigo em `public/manual/` e troque.
7. Tirou uma aba? Tire o capítulo (o teste acusa capítulo apontando para aba que não existe).

## O que o teste confere

- (a) todo botão de módulo (`public/menu-modulos.js` e barra lateral do `index.html`) e toda aba registrada
  (abas fixas do `index.html`, registro `ABAS_JS` de `src/busca-global.js`, abas injetadas pelos scripts de
  `public/`, subtelas `SUBS` de `public/rent.js`) têm capítulo;
- (a, frente 188) as 7 abas do módulo Cadastros LOCAVIA (lista `TABS` de `public/locavia-186.js`, com o rótulo igual),
  as sub-abas dos Contratos (`data-ct` do `index.html`: capítulo com `"aba": "comContracts"`, `"sub"` e `"dentro"`) e as
  abas que um script acrescenta dentro de outra sem id próprio (hoje, `data-t183` — "📅 Tarifa por calendário");
- (a, frente 190) as abas que **outro script** acrescenta ao Cadastros LOCAVIA por `window.lv186.addTab` (hoje, as 8 da
  frente 187, em `public/locavia-187.js`): o teste lê **todo** arquivo de `public/` que chama `lv186.addTab` e exige um
  capítulo com `"aba": "<chave>"` e o `"rotulo"` igual ao da tela; nas abas da 187, confere também que o `acesso`
  declarado é a permissão que a aba exige;
- (a, frente 192) a lista de permissões do módulo Cadastros LOCAVIA (`acesso.perms` de `cadastros-locavia.json`) é a
  mesma que o sistema usa para mostrar o módulo: a lista que `public/locavia-186.js` confere para exibir o botão mais
  as permissões que o `meta()` de `src/locavia-187.js` devolve. Permissão nova numa das frentes derruba o teste;
- (b) cada `btn`, `dlg`, `aba`, `sub`, `botao`, permissão e `links` de um capítulo existe;
- (c) cada capítulo tem `serve`, ao menos uma tarefa com 2 passos, `chaves` e a declaração de acesso;
- texto sem jargão e sem dado real; rotas só com login; qualquer perfil lê tudo; pesquisa sem acento/maiúscula;
  grupo "Manual" na busca da tela inicial.
- (frente 198) imagens: toda imagem citada existe em `public/manual/img/`, tem nome no padrão, `legenda` e `alt`
  (diferentes entre si, sem jargão e sem dado real); cada arquivo tem até 120 KB, a pasta até 12 MB, e as dimensões são
  legíveis; **arquivo que nenhum capítulo cita derruba o teste**; os capítulos mais usados (lista `minimo` no teste) e
  todas as funções do "Por função / perfil" têm imagem; o servidor manda largura e altura; o leitor desenha com `alt`,
  `loading="lazy"`, legenda e ampliação. Quando `scripts/` existe (não vai para a imagem de produção), confere também
  que toda imagem tem item no roteiro de captura e vice-versa.
- (frente 202) a pesquisa (servidor: `trechosDoCapitulo` em `src/manual.js`; tela: `carregarTudo` em `public/manual.js`)
  busca também na `legenda` e no `alt` das imagens; imagem de tarefa leva à tarefa, imagem do capítulo leva ao topo
  (`test/202-apresentacao.test.js`).
- (frente 206, `test/206-manual.test.js`) o nome do módulo no passo "Abra **…**" e o ícone do módulo são os do botão
  na tela; as abas de Ajustes têm o rótulo da tela; 34 perguntas em linguagem comum acham o capítulo certo entre os 3
  primeiros; "Abrir esta tela" alcança as abas dos grupos do Financeiro; cada função do "Por função / perfil" tem
  "O seu primeiro dia" e só indica capítulos que o perfil pronto dela abre; pelo menos 200 capítulos têm imagem.

Se uma aba nova for montada por um mecanismo que o teste ainda não enxerga, inclua-a no registro `ABAS_JS`
(é a mesma lista que a busca da tela inicial usa) — assim ela entra na busca **e** na cobertura do Manual.
Módulo cujas abas saem de uma lista em JS (como `TABS` do Cadastros LOCAVIA) ou aba sem id (botão só com o atributo,
como `data-t183`): acrescente a leitura nas funções `abasLocavia()`, `subAbasContratos()` ou `abasDentro()` do teste.
Aba acrescentada por `lv186.addTab`: nada a fazer no teste se o arquivo usa uma das duas formas que ele já lê — a
chamada direta `lv186.addTab('chave', 'Rótulo', função)` ou o registro em lote `T.chave = ['Rótulo', função]` percorrido
no fim (como faz `public/locavia-187.js`). Outra forma de escrever faz o teste falhar pedindo o ajuste de
`abasLocaviaExtras()` — ele nunca passa calado por uma aba que não conseguiu ler.
As listas `BOTOES_FORA` e `ABAS_FORA`, no começo do teste, guardam as exceções, cada uma com o motivo.

## Como a pesquisa funciona

- Dentro do Manual: na primeira pesquisa o navegador baixa os módulos e monta um índice em memória com título,
  "para que serve", títulos das tarefas, passos, regras, dúvidas e palavras-chave. O resultado mostra o trecho com a
  palavra realçada e leva ao ponto exato (âncora da tarefa, da regra ou da dúvida).
- Na busca da tela inicial: `buscarManual()` (servidor, mesmo critério) devolve até 5 capítulos no grupo **Manual**.
- Critério (frente 206, igual no servidor e no navegador — `radical`, `palavrasDaBusca` e `notaDoCapitulo` em
  `src/manual.js`, espelhadas em `public/manual.js`; o teste confere que as listas são as mesmas):
  - a comparação tira acentos e maiúsculas e **ignora as palavras de ligação** ("como", "o", "para", "meu"…); se a
    pessoa só digitou palavra de ligação, ela vale;
  - cada palavra vale pelo **radical** ("devolveu", "devolver" e "devolução" começam igual; plural e singular
    também) e casa no **começo** de uma palavra do texto;
  - com **uma ou duas** palavras, todas têm de aparecer no capítulo (ou no nome do módulo); com **três ou mais**, uma
    pode faltar (o capítulo perde pontos);
  - a nota é a média do melhor lugar em que cada palavra apareceu (título e palavras-chave valem mais que passos e
    dúvidas); capítulo em que um mesmo trecho tem todas as palavras sobe.
- **Pergunta em linguagem comum**: `test/206-manual.test.js` tem a lista `PERGUNTAS` ("multa chegou", "cliente bateu o
  carro", "segunda via do boleto"…) e exige o capítulo certo entre os 3 primeiros. Quando uma pergunta real não achar
  o capítulo, acrescente a expressão nas `chaves` do capítulo (sinônimo do que a tela faz; nunca uma função que não
  existe) e a pergunta na lista do teste.

## Conferir o Manual na tela (frente 206, P-185b)

Duas ferramentas de quem desenvolve; ficam fora do `npm test` e da imagem de produção (precisam de Playwright e de um
Chrome, como as capturas). As duas sobem um servidor próprio, com banco temporário e os dados fictícios das capturas
(`ZAPDESK_DEMO=1`), e apagam tudo no fim. Use `TMPDIR` para escolher onde fica o banco temporário.

```
node scripts/manual-conferir.mjs                      # todos os capítulos (cerca de 1h30 num processo só)
node scripts/manual-conferir.mjs frota comercial      # só esses módulos do Manual
node scripts/manual-conferir.mjs --parte=1/3          # divide os capítulos em 3 partes (rode as 3 em paralelo)
node scripts/manual-conferir.mjs --raso               # não clica em nada além do caminho (rápido; acha menos)
node scripts/manual-conferir.mjs --saida=/pasta       # onde gravar conferencia.md e conferencia.json

node scripts/manual-fluxos.mjs                        # executa os fluxos de ponta a ponta (cerca de 10 min)
node scripts/manual-fluxos.mjs cotar saida            # só os fluxos cujo id começa assim
node scripts/manual-fluxos.mjs --lista                # lista os fluxos
```

- **`manual-conferir.mjs`** abre cada capítulo pelo Manual, clica em **Abrir esta tela**, confere que a janela, a aba
  e a sub-aba declaradas abriram e que o rótulo da aba é o do capítulo; depois explora a tela (abre os quadros
  recolhidos, clica nos botões que não gravam nada, abre a primeira linha das tabelas) e procura **cada nome em
  negrito** do capítulo. O relatório "capítulo → nomes não encontrados" classifica cada nome: `ok` (está na tela do
  capítulo), `quase` (está, mas escrito diferente — o relatório mostra como a tela escreve), `trecho` (aparece dentro
  de um texto maior), `outra` (é de outra tela do sistema), `codigo` (só aparece no código das telas: botão que
  depende de dado ou de situação), `site` (não está no sistema, mas está no site público de `site-aluguenasal/`),
  `manual` (é o título de um módulo ou capítulo do próprio Manual), `regra` (ênfase de regra, não é nome de tela —
  veja abaixo) e `falta` (não foi achado em lugar nenhum). `quase` e `falta` são para olhar à mão: ou o Manual está
  errado, ou a tela mudou.
- **Ordem da classificação (frente 223, P-217f).** O nome escrito **igual** vale mais que o parecido: primeiro o
  conferidor procura o nome igual na tela do capítulo, depois em outra tela, no código das telas e no site; só quando
  não há igual em lugar nenhum é que acusa o parecido (`quase` e as variações `trecho-quase`, `outra-quase`,
  `codigo-quase`). Antes, um rótulo parecido da própria tela ("RH") ganhava do nome igual de outra tela ("👥 RH", o
  botão da tela inicial), e o relatório trazia cerca de 300 alarmes falsos. Quando o nome é igual ao de outra tela e
  parecido com um rótulo desta, o relatório lista em "conferir à mão" com a anotação `nesta tela há "…"`.
- **Ênfase que vale em qualquer capítulo (frente 223).** A chave `"_geral"` de `scripts/manual-conferir-enfase.json`
  guarda as frases que são ênfase em todo capítulo — o título **Lista grande:** da regra das listas com teto e as
  palavras "todas"/"todos" dessa regra. Entra ali só o que se repete igual em dezenas de capítulos.
- **Negrito que não é nome de tela (frente 217, P-214b).** O Manual também usa negrito para destacar uma regra
  ("**Quem pediu não aprova a própria requisição.**"), uma ação na nota de acesso ou uma orientação. O conferidor
  não adivinha: essas frases ficam em `scripts/manual-conferir-enfase.json`, por capítulo (`"modulo/capitulo":
  { "frase como está entre os asteriscos": "motivo" }`), e saem no relatório como `regra`, sem alarme. A lista é
  conferida à mão: só entra frase que de fato não é botão, aba, campo nem aviso; nome de tela que mudou se corrige
  no Manual. Escreveu uma regra nova com negrito e o relatório acusou `NÃO ACHADO`? Confira se não é mesmo um nome
  de tela e acrescente a frase à lista. O teste `test/217-manual-imagens.test.js` acusa frase da lista que saiu do
  Manual. Aviso da tela com um pedaço que muda (o número do pedido, o nome da pessoa) se escreve com reticências —
  "**Este cliente é da carteira de …**" — e o conferidor aceita qualquer trecho curto no lugar do `…`.
- **`manual-fluxos.mjs`** executa, clicando de verdade, os fluxos de `scripts/manual-fluxos-roteiro.mjs` (cotar →
  aprovar → contrato → saída → vistoria → devolução → fechamento → faturar → receber; cliente; multa; OS; compras;
  Fleet; cobrança; relatórios; usuários e permissões…). Cada fluxo aponta o capítulo que ele segue (`manual`) e cada
  passo é escrito como o Manual escreve. As funções de apoio (`F.modulo`, `F.clicar`, `F.campo`, `F.ve`…) acham o
  botão e o campo **pelo nome que a pessoa lê**: se o Manual manda clicar num nome que não existe, o passo falha e o
  relatório diz qual. Mudou um fluxo de tela? Rode o fluxo, acerte o Manual e o roteiro juntos.
- Selo **🔒 Sem acesso**: a conferência com a atendente padrão (sem permissão a mais) está no repositório desde a
  frente 211 (`test/211-d-manual-selo.test.js`, P-206g): sobe o servidor, entra como atendente comum e compara, capítulo
  por capítulo, o selo que a tela calcula (a própria função `temAcesso` de `public/manual.js`) com a conta do servidor
  (`can()`) e com a resposta de verdade (200 ou 403) da rota principal de cada módulo. Módulo novo: acrescente a rota
  dele na lista `ROTAS` do teste.

## Botão "❓ Manual desta tela"

É colocado em **um ponto só** (`public/manual.js`): quando uma janela de módulo abre, o script procura no índice o
módulo cujo `dlg` é o id da janela e põe o botão no cabeçalho; ao clicar, abre o capítulo da aba que está ativa.
Nenhuma tela precisa ser editada — basta o módulo ter `dlg` no arquivo de conteúdo.

## Atalho de uma tela para um capítulo (frente 218, P-217c)

O texto de uma tela nunca manda ler um arquivo `docs/*.md` (quem usa a plataforma não tem esses arquivos; o teste
`test/218-b-telas.test.js` recusa). Quando a explicação é maior do que cabe na tela, o texto leva ao capítulo do Manual:

```html
<button type="button" class="link" data-mn-ir="comercial/loc-opcoes">abrir o capítulo Locações › Opções no Manual</button>
```

`data-mn-ir` é `módulo/capítulo` (os ids do arquivo de conteúdo). O clique é tratado em um ponto só (`public/manual.js`);
a tela não precisa de código próprio. O mesmo teste confere que o capítulo citado existe. Hoje usam o atalho:
Ajustes › Webhooks de saída e Comercial › Locações › Opções.
