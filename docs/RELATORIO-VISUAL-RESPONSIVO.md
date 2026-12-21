# Relatório visual e responsivo — Plataforma SAL

Data: 21/12/2026. Assunto: o painel interno do ZapDesk/Plataforma SAL no computador e no celular, nos modos claro e escuro.
Base: a rodada de QA visual integrado **int8** (arquivos de 21/12/2026, das 01h03 às 01h23 em Cuiabá), o padrão visual em `docs/UX-PADRAO.md` e `public/css/ds.css`, e os testes de interface em `test/`.

## 1. Método

### 1.1 Ferramenta e roteiro

- **Playwright com Chromium**, rodando um servidor local do ZapDesk com banco novo. O log do servidor da rodada (`int8.server.log`) mostra o usuário inicial criado na hora (`admin`), a tabela de preços sugerida aplicada e as migrações rodadas do zero. A exigência de 2FA estava suspensa pela variável de emergência `ZAPDESK_2FA_EMERGENCIA_OFF=1`, para o robô conseguir entrar.
- O roteiro de QA usado nas rodadas integradas (`qa.js` da frente 129, no rascunho da coordenação; os nomes dos arquivos de saída da int8 seguem exatamente o padrão desse script) faz o seguinte:
  1. abre a tela de login e tira a captura (`<modo>-login.png`);
  2. entra como administrador e captura o painel principal (`00-home`);
  3. no celular, abre a grade "Módulos" da barra de baixo (`01-modulos`);
  4. abre **cada módulo da grade** (captura `NN-<Módulo>.png`) e, dentro dele, **cada aba** (captura `NN-<Módulo>-tNN.png`);
  5. em cada tela, roda as conferências automáticas da seção 1.3 e guarda os erros de JavaScript e do console.
- As capturas mostram a área visível da tela (sem rolar). Já as conferências da seção 1.3 rodam sobre a tela inteira (DOM inteiro ou o diálogo aberto).

### 1.2 Tamanhos de tela e modos

| Modo | Tamanho de tela | Tema |
|---|---|---|
| desktop | 1366 × 768 | claro |
| desktop-dark | 1366 × 768 | escuro (`localStorage.theme = 'dark'` e `data-theme="dark"`) |
| mobile | perfil "iPhone 13" do Playwright (390 × 844, toque) no Chromium | claro |
| mobile-dark | igual ao anterior | escuro |

### 1.3 O que conta como problema

Uma tela é contada "com problema" se qualquer uma destas conferências falhar:

- a página rola na horizontal (largura do documento maior que a da tela);
- um diálogo é maior que a tela ou fica fora dela;
- um painel de módulo ou diálogo rola na horizontal (a tabela é que deve rolar, dentro do seu contêiner);
- algum botão, campo, tabela, rótulo, link ou título passa da borda direita sem estar dentro de algo que rola;
- abas que não cabem e não rolam;
- no celular (largura menor que 800 px), botões ou campos com **menos de 30 px de altura**;
- uso da cor verde-água antiga (matiz 160–200), trocada pela marca SAL na frente 117.

Erros de JavaScript (`pageerror`) e erros do console são contados à parte. No Chromium, uma violação de CSP também aparece como erro de console.

## 2. Resultado da rodada int8

Números tirados do `run.log` e dos quatro `*-report.json` da pasta `int8` (o relatório só lista as telas com problema).

| Modo | Telas conferidas | Com problema | Erros de JS/console | Capturas (PNG) |
|---|---:|---:|---:|---:|
| desktop (claro) | 196 | 0 | 1 | 197 |
| desktop-dark | 196 | 0 | 1 | 197 |
| mobile (claro) | 197 | 0 | 1 | 198 |
| mobile-dark | 197 | 0 | 1 | 198 |
| **Total** | **786** | **0** | **4** | **790** |

- **Telas por modo**: painel principal + 30 módulos + 165 abas = 196. O celular soma a grade "Módulos" = 197. Cada modo também tem uma captura da tela de login, que não entra na contagem de telas: por isso há 197 e 198 PNGs.
- **Os 30 módulos percorridos** (nomes da grade): Equipe, Nova, Solicitações, E-mail, Comercial, Clientes, Marketing, Disparos, Licitações, Frota, Compras, Patrimônio, Financeiro, Faturamento, Despesas, Contabilidade, Fiscal, Orçamento e BI, RH, Qualidade, Tarefas, Diretoria, Alçadas, Governança, Jurídico, Compliance, Integrações, Licenciados, Documentos e Migração.
- **Único erro, igual nos 4 modos**: `[login] console: Failed to load resource: the server responded with a status of 401 (Unauthorized)`. Acontece na tela de login, antes de entrar: o painel pergunta quem está logado e o servidor responde 401 porque ninguém entrou ainda. É o comportamento esperado. Não houve `pageerror` nem violação de CSP registrada.

### 2.1 Rodadas anteriores (mesmo roteiro, mesma pasta)

Linha final de cada log (`int*.<modo>.log`). Horário de Cuiabá, pela data de gravação do log do modo desktop (o fim dessa etapa).

| Rodada | Data/hora | desktop | desktop-dark | mobile | mobile-dark |
|---|---|---|---|---|---|
| int | 20/12 16h16 | 193 telas, 0 com problema | 193 / 0 | 194 / **2** | 194 / **2** |
| int2 | 20/12 16h45 | 196 / 0 | 196 / 0 | 197 / 0 | 197 / 0 |
| int3 | 20/12 17h14 | 196 / 0 | 196 / 0 | 197 / 0 | 197 / 0 |
| int4 | 20/12 17h35 | 196 / 0 | 196 / 0 | 197 / 0 | 197 / 0 |
| int5 | 20/12 18h31 | 196 / 0 | 196 / 0 | 197 / 0 | 197 / 0 |
| int6 | 20/12 22h01 | 196 / 0 | 196 / 0 | 197 / 0 | 197 / 0 |
| int7 | 21/12 00h47 | 196 / 0 | 196 / 0 | 197 / 0 | 197 / 0 |
| int8 | 21/12 01h08 | 196 / 0 | 196 / 0 | 197 / 0 | 197 / 0 |

Em todas as rodadas houve 1 erro de console por modo (o 401 do login). Na tabela de Publicações de `sal/PAINEL-FRENTES.md`, a publicação `e27b978` (20/12 18h02) registra "QA visual 4 modos 197 telas sem problema" e a `94c2145` (20/12 22h17) registra "QA 197 telas sem problema". Nos dois casos, 197 é a contagem do celular.

### 2.2 Capturas das auditorias por área (complementares)

As auditorias funcionais 151–154 tiraram capturas próprias com Playwright (1366 × 768 e iPhone 13, claro e escuro), usando dados de teste:

| Auditoria | Área | PNGs |
|---|---|---:|
| 151 | site público e Minha conta (cliente, fornecedor, pedidos, reservar, acompanhar) | 272 |
| 152 | Financeiro, Contabilidade (balancete, DRE, fechamento), Fiscal | 176 |
| 153 | Frota, Compras, Estoque | 168 |
| 154 | demais módulos (Alçadas, governança, configurações etc.) | 230 |

O resultado de cada uma está no registro da própria auditoria (campo `evidencia` de `151.json` a `154.json`), resumido em `docs/RELATORIO-AUDITORIA-FUNCIONAL.md`.

## 3. Padrão visual (design system)

Fonte única: `docs/UX-PADRAO.md` (contrato entre as frentes), `public/css/ds.css` (456 linhas), `public/ds.js` (288 linhas) e `public/ds-chart.js` (gráficos). Guia vivo em `/ds-guia.html`.

- **Identidade**: vermelho SAL `--sal-red #bd322b` (ação principal) e amarelo SAL `--sal-yellow #ffce2b`, mais os neutros `--bg`, `--panel`, `--line`, `--text`, `--muted`. Estados `--ok`, `--warn`, `--danger`, `--info`. Para texto, as versões `--*-ink`, com contraste AA declarado no próprio `ds.css` (ex.: `--muted #5f6b78`, "5,4:1 no branco").
- **Modo escuro**: em `:root[data-theme="dark"]` todas as cores têm valor próprio. A frente 145 acrescentou os tokens `--ds-on-*` (texto sobre cor cheia) e `--ds-*-txt` (texto de situação), com contraste AA conferido no claro e no escuro, como registra o `ds.css`.
- **Medidas**: espaçamento `--s1` a `--s6` (4–32 px), raios `--r-sm`/`--r`/`--r-lg`, sombras, tipografia do sistema (`system-ui`, sem fonte externa) de 12 a 22 px.
- **Componentes**: `.ds-page`, `.ds-card`, `.ds-kpi`/`.ds-kpis` (no celular, `.rolar` rola na horizontal com degradê na borda), `.ds-table-wrap` + `table.ds-table` (no celular a tabela rola dentro do contêiner), `.ds-tabs`, `.ds-badge`, `.ds-empty`/`.ds-error`/`.ds-skeleton`, `.ds-form` (2 colunas no computador, 1 no celular), `.ds-alert` e botões `.btn.*`.
- **Refinamento global**: o `ds.css` também melhora os elementos antigos (`.btn`, campos com 16 px/42 px no celular, `nav.tabs`, `.dlg` com cabeçalho fixo, tabelas, menu lateral, barra de cima, lista de conversas). Respeita `prefers-reduced-motion` e `forced-colors`.
- **Funções**: `dsToast`, `dsConfirm`, `dsPrompt`, `dsAlert`, `dsEscolher`, `dsLoading`, `dsBusy`, `dsEmpty`, `dsError`, `dsForm*`, além de formatação pt-BR.
- **Regras do contrato** (`docs/UX-PADRAO.md`, seção "Regras"): nenhuma cor fixa fora dos tokens; contraste AA (texto 4,5:1, borda de campo 3:1); foco visível; **toque mínimo de 40 px no celular**; nenhuma tela estoura a largura.

### 3.1 Travas em teste automatizado (rodam em todo `npm test` e no build da imagem)

| Teste | O que trava |
|---|---|
| `test/145-ux-r3.test.js` | nenhum `alert()`/`confirm()`/`prompt()` nativo em `public/*.js` |
| `test/frente148-acabamento-r4.test.js` | diálogos sem truque de DOM; formulários longos com `dsForm*` |
| `test/144-csp-ux.test.js` | nada de `onclick=`/`<script>` inline no painel (CSP rígida de scripts) |
| `test/147-csp-paginas.test.js` | CSP rígida nas páginas montadas pelo servidor (impressão, públicas, aceite) |
| `test/bi-ds-chart.test.js` | gráficos SVG padrão |
| `test/fin-ux-133.test.js`, `test/frente134-frota-ux.test.js`, `test/135-ux-comercial.test.js`, `test/136-ux-pessoas.test.js` | telas de Financeiro, Frota, Comercial e Pessoas no padrão |

## 4. Limitações conhecidas (do produto)

- **CSP de estilo com `'unsafe-inline'`**: `src/core/csp.js` (`cspPainel`) usa `style-src 'self' 'unsafe-inline'`. O comentário do próprio arquivo explica: "a tela inteira usa style=\"…\"". Há 984 linhas com `style="` em `public/*.js` e `public/*.html`. O catálogo registra o item como ⬜ (linha "style-src sem unsafe-inline"): trabalho interno grande, pouco ganho de segurança, não priorizado (auditoria 154). A CSP de **scripts** é rígida (`script-src 'self'; script-src-attr 'none'`).
- **`img-src` ainda aceita `https:`**: só falta isso por causa das fotos de modelo de veículo cadastradas por endereço. Depende de a equipe comercial reenviar essas fotos como arquivo (P-62, catálogo 🟡).
- **Alvo de toque**: o contrato pede no mínimo 40 px, mas a conferência automática só acusa abaixo de 30 px. Um botão com 30 a 39 px de altura passa no QA sem cumprir o contrato.

## Limitações deste relatório

- **Banco vazio e só o administrador**: a int8 roda num banco recém-criado (o servidor cria o `admin` na hora) e entra como administrador. Ficaram de fora: listas com muitos dados, fichas e detalhes de registros, diálogos de cadastro e edição abertos, telas de quem tem acesso restrito (permissões ou "só as suas unidades") e a visão da empresa de um licenciado. As capturas mostram os estados vazios (ex.: Financeiro com "R$ 0,00" em todos os indicadores).
- **Telas que não aparecem sem credenciais ou serviços externos**: QR e conversas reais do WhatsApp (o log mostra "WhatsApp desconectou" por falta de pareamento), checkout do Asaas (chave pendente, P-05), respostas da IA/Lion (chave do Claude), caixa de e-mail (IMAP/SMTP de cada pessoa, P-10), canal oficial da Meta (P-09). O roteiro percorre só a grade de módulos e as abas. Páginas públicas do servidor (aceite de contrato, fatura pública, impressões) e o site não entram na int8; o site e a Minha conta foram capturados na auditoria 151.
- **Só Chromium**: o perfil "iPhone 13" imita tamanho e toque, mas não é o Safari/WebKit de verdade. Não foram testados tablets nem outras larguras além de 1366 e 390 px.
- **Captura da área visível**: as capturas não mostram a parte de baixo das telas compridas. As conferências automáticas, porém, olham a tela inteira.
- **Contraste**: o roteiro não mede contraste. As afirmações de contraste AA vêm dos comentários do `ds.css` e de `docs/UX-PADRAO.md` (frentes 129 e 145) e não foram medidas de novo aqui.
- **Revisão humana**: os números vêm das conferências automáticas. Esta frente não revisou as 790 capturas uma a uma (olhou só por amostra).
- O `run.log` não registra qual commit foi testado. A rodada começou às 01h03 em Cuiabá (horário da primeira captura de login) e terminou às 01h23. Se ela usou o `main` integrado daquele momento (`bcbfa00`, 00h57), o código do painel é o mesmo do `71bae9d`: entre os dois, `src/` e `public/` não mudam. Só mudam `site-aluguenasal/`, `test/`, `docs/PORTAL.md` e `sal/` (`git diff --stat bcbfa00 71bae9d -- src public` vem vazio). Isso é uma dedução: não há registro que confirme qual commit foi testado.
