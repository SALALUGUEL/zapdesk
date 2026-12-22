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
  "para que serve", títulos das tarefas, passos, regras, dúvidas e palavras-chave. A comparação tira acentos e
  maiúsculas; todas as palavras digitadas precisam aparecer no capítulo; o resultado mostra o trecho com a palavra
  realçada e leva ao ponto exato (âncora da tarefa, da regra ou da dúvida).
- Na busca da tela inicial: `buscarManual()` (servidor, mesmo critério) devolve até 5 capítulos no grupo **Manual**.

## Botão "❓ Manual desta tela"

É colocado em **um ponto só** (`public/manual.js`): quando uma janela de módulo abre, o script procura no índice o
módulo cujo `dlg` é o id da janela e põe o botão no cabeçalho; ao clicar, abre o capítulo da aba que está ativa.
Nenhuma tela precisa ser editada — basta o módulo ter `dlg` no arquivo de conteúdo.
