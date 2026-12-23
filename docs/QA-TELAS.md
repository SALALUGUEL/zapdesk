# QA de telas (frente 205)

Roteiro automático que abre **todas as telas** da plataforma — módulos, abas, sub-abas e as **fichas de detalhe** — no
computador e no celular, tema claro e escuro, e mede o que costuma sair errado: conteúdo que passa da largura da tela,
botão pequeno demais para o dedo, texto cortado, data ou telefone "cru", código interno aparecendo, erro de JavaScript.

É ferramenta de quem desenvolve. **Não entra em `npm test`**, não vai para a imagem do servidor (o `Dockerfile` copia só
`src/`, `public/` e `test/`) e não precisa de dependência nova: usa o Playwright e o Chrome/Chromium instalados fora do
projeto.

## Como rodar

Na raiz do repositório:

```bash
node scripts/qa-telas/rodar.mjs                    # tudo: 6 modos de tela; relatório em qa-telas-saida/
node scripts/qa-telas/rodar.mjs --saida /tmp/qa    # outra pasta para o relatório e as capturas
node scripts/qa-telas/rodar.mjs --porta 4100       # porta do servidor local (padrão: uma porta livre)
node scripts/qa-telas/rodar.mjs --modos celular-390-claro,computador-escuro
node scripts/qa-telas/rodar.mjs --so fichas        # só as fichas; --so modulos = só módulos e abas; --so Frota = pelo nome
node scripts/qa-telas/rodar.mjs --paralelo 2       # quantos modos ao mesmo tempo (padrão 3)
node scripts/qa-telas/rodar.mjs --capturar-tudo    # guarda a captura de TODAS as telas (para conferir o roteiro)
node scripts/qa-telas/rodar.mjs --lista            # mostra os modos e as fichas do roteiro
node scripts/qa-telas/rodar.mjs --autoteste        # confere as próprias medições (páginas com defeito plantado)
```

O script sozinho:

1. sobe o servidor (`node src/server.js`) num **banco vazio e temporário**, com `ZAPDESK_DEMO=1` (o banco nasce com a
   empresa fictícia "Locadora Exemplo" — ver abaixo) e a verificação em duas etapas desligada só nesse processo;
2. cadastra os **dados fictícios** de `scripts/manual-capturas-dados.mjs` (os mesmos das imagens do Manual): carros,
   clientes pessoa física e empresa, pedidos em vários estágios, contrato, locação aberta e encerrada, fatura, ordem de
   serviço, multa, sinistro, vistoria, chamado da Assistência 24h, contrato master do Fleet com contratinho e rascunho
   de fatura, requisição e pedido de compra, lançamentos financeiros, oportunidades no funil;
3. percorre cada modo de tela e grava o relatório;
4. encerra o servidor e apaga o banco temporário.

Modos de tela: `computador-claro` e `computador-escuro` (1366×768), `celular-390-claro` e `celular-390-escuro`
(390×844), `celular-360-claro` e `celular-360-escuro` (360×740).

Tempo (medido em 23/12/2026): cerca de 5 minutos por modo (342 telas no celular, 359 no computador); os seis modos,
três de cada vez, levam cerca de 10 minutos (2.086 telas). Só as fichas (`--so fichas`): 3 minutos para dois modos.

Se o Playwright ou o Chrome não estiverem nos lugares de sempre, aponte `PLAYWRIGHT_DIR` (pasta do pacote
`playwright`) e `CHROME` (executável).

### Resultado

- `relatorio.json` — tudo: por modo, cada tela com os problemas e os avisos.
- `resumo.txt` — o mesmo em texto, começando por `telas: N; com problemas: M`.
- `<modo>/<nº>-<tela>.png` — captura **só das telas com problema**.
- Código de saída: `0` sem problema, `1` com problema, `2` se o roteiro não conseguiu rodar.

## O que é medido

A tela medida é a última janela aberta; sem janela aberta, a página inteira.

| Tipo no relatório | O que significa |
|---|---|
| `transbordo-pagina` | A página ficou mais larga que a tela. |
| `transbordo-janela` | A janela aberta por último (ou um painel dela) rola de lado, ou passa da tela. |
| `fora-da-tela` | Botão, campo, título ou tabela que sai pela lateral sem estar num bloco que rola. |
| `abas-cortadas` | Barra de abas que não cabe e não rola. |
| `toque` | No celular: botão, link sozinho, campo ou título de abrir/fechar com menos de 40 px de altura (ou 32 px de largura). Vale o tamanho do leiaute mais a área invisível de toque em volta do elemento. |
| `texto-cortado` | Rótulo de botão, título, cabeçalho de tabela ou etiqueta que não coube e ficou cortado. |
| `imagem-quebrada` | Imagem que não carregou. |
| `data-crua` | Data no formato `AAAA-MM-DD` ou hora com segundos. O padrão da tela é `dd/mm/aaaa hh:mm`. |
| `telefone-cru` | Telefone só com dígitos, sem máscara. |
| `codigo-interno` | Palavra com sublinhado (`rent_fechamento`), código de pendência (`P-123`) ou permissão com ponto (`frota.editar`) em texto para a pessoa. |
| `erro-js` | Erro de JavaScript na página ou no console. |
| `erro-5xx` | O servidor respondeu com erro 500 ou acima. |
| `navegacao` | O roteiro não chegou na tela (o botão ou a linha esperada não estava lá): a tela mudou e o roteiro precisa acompanhar. Também aparece como "Cobertura do roteiro" quando um modo abriu menos telas que outro do mesmo aparelho. |

Avisos (não reprovam): `texto-com-reticencias` (texto comum encurtado com "…", em geral de propósito) e
`toque-animacao` (controle desenhado menor que 40 px só durante a animação de abrir a janela; o tamanho de leiaute
é 40 px ou mais).

Sobre os controles que mediam 39 px nas rodadas antigas: a conferência um a um (23/12/2026, 60 controles de 10 módulos)
mostrou que todos têm 40 px de leiaute e são desenhados com 39,4 px só enquanto a janela abre (a animação `ds-dlg-in`
do DS começa em 98,5% do tamanho). Não é defeito; por isso a medição usa o tamanho de leiaute.

O que **não** é medido aqui: contraste de cor e a aparência em um aparelho de verdade (teclado na tela, barra do
navegador). Isso continua sendo conferência manual.

### Exceções aceitas

Ficam em `scripts/qa-telas/excecoes.mjs`, cada uma com o motivo. As da frente 201 (P-201b): nomes dos eventos dos
Webhooks de saída, variáveis dos modelos (`{{nome_cliente}}`), escopos do Dropbox e a coluna `codigo_referencial`. Da
frente 205: as barras do calendário da frota (a largura da barra é a duração; o texto inteiro está na ficha) e os
nomes dos parâmetros UTM dos links de campanha (`utm_source`, `utm_medium`, `utm_campaign`).

Só acrescente uma exceção quando o texto for literal de integração, identificador que a pessoa precisa copiar como
está, ou desenho proposital. Nunca para "fazer passar".

## Como acrescentar uma ficha ao roteiro

Módulos, abas e sub-abas novas **entram sozinhos**: o roteiro percorre o que estiver na tela. O que precisa ser
acrescentado à mão é o que exige um clique a mais — abrir um registro, uma janela, um formulário.

1. Abra `scripts/qa-telas/roteiro.mjs` e acrescente um item em `FICHAS`:

   ```js
   { nome: 'Sinistro', ir: async (A, D, T) => {
     await tela('#btnFrota', 'frSin')(A);                               // módulo e aba
     await A.clicar(`[data-sn-id="${D.sinistro}"]`, { espera: 1200 });  // abre o registro
     await T();                                                         // mede a ficha aberta
     await A.clicarTexto('Editar', { espera: 900 });
     await T('Editar');                                                 // mede a janela seguinte
   } },
   ```

   - `A` são os cliques de apoio (`modulo`, `aba`, `clicar`, `clicarTexto`, `preencher`, `escolher`, `rolarTopo`,
     `manual`), os mesmos das capturas do Manual (`scripts/manual-capturas-tela.mjs`). `A.celular` diz se o modo é de
     celular.
   - `D` são os registros fictícios (`D.carros`, `D.clientes`, `D.resvAprovada`, `D.fatura`, `D.master`, `D.sinistro`…).
   - `T()` mede a tela aberta **agora**. Chame depois de cada janela ou aba que abrir. `cadaUm(A, T, seletor)` clica
     em cada aba de uma ficha e mede todas.
   - `so: 'celular'` ou `so: 'computador'` limita a ficha a um tipo de tela.
2. A ficha precisa de um registro que ainda não existe? Cadastre em `scripts/manual-capturas-dados.mjs` (sempre
   fictício: nomes "Exemplo", placas `EXE…`, domínio `.example`), pelas mesmas rotas que a tela usa, e guarde o id em `D`.
3. Rode só a ficha nova e **olhe a captura**: `node scripts/qa-telas/rodar.mjs --so "Sinistro" --capturar-tudo`.
   Para não esperar o servidor subir a cada tentativa, deixe um no ar com
   `node scripts/manual-capturas.mjs --servidor` e passe `--sessao <caminho do sessao.json>` que ele informa.
4. Rode o roteiro inteiro antes de entregar.

Mexeu numa medição (`scripts/qa-telas/medir.mjs`) ou numa exceção? Rode `--autoteste`: ele abre páginas com um defeito
plantado de cada tipo e confere que a medição acusa — e que a tela certa não acusa nada.

## Banco de demonstração (`ZAPDESK_DEMO=1`)

Um banco **novo** nasce com o cadastro inicial da empresa (razão social, CNPJ, endereço, telefone, e-mail e site) — em
produção é o desejado. Para demonstração, capturas do Manual e QA, suba o servidor com a variável de ambiente
`ZAPDESK_DEMO=1`: o banco novo nasce com a empresa fictícia **Locadora Exemplo Ltda** (CNPJ de teste, telefone que não
existe, domínio reservado `.example`).

- Só vale no nascimento do banco (a migração roda uma vez). **Banco que já existe não muda**, com ou sem a variável.
- Sem a variável, ou com qualquer valor diferente de `1`, nada muda.
- `scripts/manual-capturas.mjs` e `scripts/qa-telas/rodar.mjs` já sobem o servidor assim.
- Não use em produção.

## Arquivos

| Arquivo | Para quê |
|---|---|
| `scripts/qa-telas/rodar.mjs` | Roda tudo: servidor, dados, modos de tela, relatório. |
| `scripts/qa-telas/roteiro.mjs` | As fichas de detalhe (os 13 passos de `docs/FRENTE-204.md` e as demais). |
| `scripts/qa-telas/medir.mjs` | As medições de uma tela (roda dentro do navegador). |
| `scripts/qa-telas/excecoes.mjs` | Exceções aceitas, com o motivo. |
| `scripts/qa-telas/autoteste.mjs` | Páginas com defeito plantado para conferir as medições. |
| `scripts/ambiente-local.mjs` | Servidor temporário, entrada como administrador, Playwright e Chrome (também usado pelas capturas do Manual). |
| `scripts/manual-capturas-dados.mjs` | Os dados fictícios. |
| `public/css/205.css` | Correções do que o roteiro mediu fora do padrão. |
