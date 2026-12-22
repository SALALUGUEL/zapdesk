# Padrão visual e de componentes da SAL (contrato entre as frentes)

Fonte única dos componentes da interface. Toda tela nova ou reformada usa estas classes e funções;
não crie variações locais do mesmo componente. Base: `public/css/ds.css` (estilos) e `public/ds.js`
(funções globais), carregados em todas as páginas do painel. A frente de design (129) é dona desses
dois arquivos; as frentes de módulo só os usam. Estilo específico de um módulo vai em
`public/css/<modulo>.css` (um arquivo por frente, uma linha `<link>` em public/index.html).

## Identidade
- Vermelho SAL `--sal-red: #bd322b` (ação principal, destaque); escuro `--sal-red-dark: #a8291f`.
- Amarelo SAL `--sal-yellow: #ffce2b` (faixa, realce, avisos positivos); texto sobre amarelo `--sal-yellow-ink`.
- Neutros: `--bg`, `--panel`, `--line`, `--text`, `--muted` (já existentes em style.css; modo escuro por `[data-theme="dark"]`).
- Estados: `--ok #1e8e5a`, `--warn #b7791f`, `--danger #c0392b`, `--info #2563eb` (bordas, ícones, faixas).
  Para TEXTO use as versões de contraste AA: `--ok-ink`, `--warn-ink`, `--danger-ink`, `--info-ink`; fundos suaves `--ok-bg`, `--warn-bg`, `--danger-bg`, `--info-bg`.
  Roxo `--purple` / `--purple-ink` / `--purple-bg` (Reservado, Bloqueada) e laranja `--orange` / `--orange-ink` / `--orange-bg` (risco alto).
  Todos os `--*-ink` e `--*-bg` têm valor próprio no modo escuro (texto claro sobre fundo translúcido, AA).
- Tokens da frente 145 (prefixo `--ds-`, contraste AA conferido no claro e no escuro):
  - Reserva (roxo): `--ds-reserva` (barra/marcador), `--ds-reserva-ink` (texto roxo sobre o painel), `--ds-reserva-bg` (fundo suave).
  - Texto SOBRE a cor cheia: `--ds-on-color` (genérico), `--ds-on-brand`, `--ds-on-info`, `--ds-on-ok`, `--ds-on-warn`, `--ds-on-danger`,
    `--ds-on-reserva`, `--ds-on-muted`. Use em barra/etiqueta sólida (`background: var(--info); color: var(--ds-on-info)`): no escuro as
    cores cheias ficam claras e o texto escurece sozinho (branco sobre o azul claro do escuro dava 2,4:1).
  - Texto de situação sobre o painel ou o fundo suave: `--ds-ok-txt`, `--ds-warn-txt`, `--ds-danger-txt`, `--ds-info-txt` (no claro = `--*-ink`;
    no escuro, tons mais claros que continuam legíveis sobre `color-mix(... var(--ok) 13%, transparent)`).
  - Já usam: calendário da Frota (`public/css/frota-r2.css`, sem variáveis de cor locais).
- Superfícies: `--surface-2` (cabeçalho de tabela, rodapé de diálogo), `--surface-3` (campos no escuro, esqueleto); `--line-strong` (borda de campo, 3:1).
- Foco: `--focus` (vermelho no claro, amarelo no escuro) e `--focus-ring`. Link: `--link`.
- Espaçamento: `--s1 4px`, `--s2 8px`, `--s3 12px`, `--s4 16px`, `--s5 24px`, `--s6 32px`. Raios `--r-sm 6px`, `--r 10px`, `--r-lg 14px`, `--r-pill`.
  Sombras `--shadow-sm`, `--shadow`, `--shadow-md`, `--shadow-lg`.
- Tipografia: system-ui (sem fonte externa); tamanhos `--fs-xs 12` `--fs-sm 13` `--fs 14` `--fs-md 15` `--fs-lg 18` `--fs-xl 22`;
  títulos `.ds-h1` (22px/700), `.ds-h2` (18px/650), `.ds-h3` (15px/650), subtítulo `.ds-sub`; números tabulares `.ds-num`.
  Emojis usados como ícone: `--font-emoji` (já aplicado em `.ri`, `.mi-ic`, `.mod-ic`, `.ds-empty-icon`).

## Componentes (classes)
- `.ds-page` contêiner de tela de módulo; `.ds-page-head` (título + ações à direita); `.ds-section` bloco com título `.ds-section-title`.
- `.ds-card` cartão; `.ds-grid` grade responsiva de cartões (auto-fill, min 240px).
- `.ds-kpi` indicador: `<div class="ds-kpi"><span class="ds-kpi-label">…</span><strong class="ds-kpi-value ds-num">…</strong><span class="ds-kpi-delta up|down">…</span></div>`; `.ds-kpis` faixa de indicadores.
- `.ds-toolbar` linha de filtros/ações (quebra no celular); `.ds-filter` rótulo+campo compacto.
- `.ds-table-wrap` > `table.ds-table` (cabeçalho fixo, zebra leve, `td.ds-num` alinhado à direita, `.ds-actions` coluna de ações; no celular rola dentro do wrap).
- `.ds-tabs` > `button.ds-tab` (`.active`); conteúdo `.ds-tabpanel`.
- `.ds-badge` com `.ok|.warn|.danger|.info|.muted` para situação.
- `.ds-empty` estado vazio (ícone, título, texto, ação); `.ds-error` estado de erro; `.ds-skeleton` carregando.
- `.ds-form` formulário em grade (2 colunas no computador, 1 no celular); `.ds-field` (label + campo + `.ds-hint`/`.ds-field-error`); `.ds-form-actions` rodapé.
- `.ds-alert` aviso na página (`.ok|.warn|.danger`, padrão = informação); `<strong>` no começo vira título.
- KPI clicável: `<button type="button" class="ds-kpi">` (fonte, cor e alinhamento de botão zerados; foco visível; `aria-pressed="true"` marca o filtro ativo).
- `.ds-kpis.rolar`: no celular a faixa de KPIs rola na horizontal (cartões de ~170px) em vez de empilhar; no computador é a grade normal.
  Desde a 145 a borda do lado que ainda rola some em degradê (`.mais-esq` / `.mais-dir`, postas pelo ds.js sozinho, também nas faixas criadas depois).
  Faixa montada dentro de um contêiner que já existia é ligada no próximo quadro; `dsRolarIndicador()` força a ligação na hora.
- `.ds-card-head`, `.ds-card.clickable`; `.ds-kpi.ok|.warn|.danger|.info` (cor da faixa lateral).
- `.ds-badge.purple` (= `.violet`; ex.: Reservado, Bloqueada) e `.ds-badge.orange` (ex.: risco alto), com versão no escuro; `.ds-kpi.purple|.orange`; `.ds-badge.brand` (amarelo SAL) e `.ds-badge.dot` (bolinha antes do texto). `.ds-field.invalid`, `span.ds-req` (asterisco de obrigatório).
- `.ds-spinner`, `.ds-loading`, `.ds-divider`, `.ds-kbd`, `.ds-sr` (só leitor de tela), `.ds-dlg-body` / `.ds-dlg-foot` (corpo e rodapé de diálogo).
- Botões: `.btn` (secundário), `.btn.primary`, `.btn.danger` (contorno), `.btn.danger.solid` (cheio), `.btn.ghost`, `.btn.secondary`,
  `.btn.yellow`, `.btn.ai`, tamanhos `.btn.small` / `.btn.lg`, `.btn.block`, `.btn.icon-only` (com `aria-label`), `.btn.busy` (giro).
  `.icon` é o botão-ícone sem borda (✕ de fechar). `button.link` é link dentro do texto.

## Refinamento global (já vale para TODAS as telas, sem mexer no JS dos módulos)
O ds.css também refina o que as telas antigas usam: `.btn`, campos (`input`, `select` com seta própria, `textarea`, foco visível,
16px/42px no celular), `nav.tabs`, `.dlg`/`.dlg-head` (cabeçalho fixo ao rolar, fundo desfocado, animação curta), `table.table`,
`.kpi`, menu lateral, barra de cima, lista de conversas, painel de módulos, `.toast` antigo e a tela de login.
Respeita `prefers-reduced-motion` e o alto contraste do Windows (`forced-colors`).

## Guia vivo
`/ds-guia.html` mostra todos os componentes funcionando (botão claro/escuro no topo; `?tema=escuro` abre no escuro).
Use-o para conferir o visual antes de criar uma tela.

## Funções globais (public/ds.js)
- `dsToast(msg, tipo='ok'|'warn'|'danger'|'info', { duracao, acao: { texto, fn } })` aviso discreto no canto (✕ para fechar; erro é anunciado na hora
  ao leitor de tela; passar o mouse segura o aviso). Devolve a função que fecha. `acao` (opcional, frente 146) põe um botão no aviso
  (ex.: **Desfazer** do funil do CRM): clicar fecha o aviso e chama `fn`; sem `acao`, nada muda.
- `await dsConfirm({ titulo, texto, confirmar='Confirmar', cancelar='Cancelar', perigo=false })` → true/false (substitui `confirm()`).
  Com `perigo`, o foco começa no "Cancelar" e o botão é vermelho cheio. Esc/✕ = false. O foco volta ao botão que abriu.
- `await dsPrompt({ titulo, texto, rotulo, valor, placeholder, dica, tipo='textarea'|'text'|'date'|'number'|'password'|'tel'|'email', obrigatorio=true, min=0, selecionar=false, confirmar, cancelar, perigo })`
  → string|null (motivos, justificativas; substitui `prompt()`). Ctrl+Enter confirma no campo de várias linhas.
  `selecionar: true` deixa o valor já selecionado (ex.: "copie esta chave" quando a área de transferência falhou).
  Frente 201: `tipo: 'datahora'` (ou `'datetime-local'`) cria o campo de data e hora nativo (seletor no celular). O valor entra e
  sai como `AAAA-MM-DDTHH:MM` (hora local); a pessoa vê dd/mm/aaaa hh:mm, que também é o texto de apoio quando não há `dica`.
  Use-o no lugar de pedir a data e a hora em texto (ex.: prorrogar e trocar de categoria em Locações).
- `await dsAlert({ titulo, texto, botao='Entendi', tipo='info'|'warn'|'danger'|'ok' })` → Promise (resolve quando a pessoa fecha;
  um só botão; `role=alertdialog`) — aviso que precisa ser lido, substitui `alert()`.
- `await dsEscolher({ titulo, texto, opcoes: [{ valor, rotulo, dica }], valor, confirmar='Escolher' })` → valor|null — lista de
  escolha (no lugar de "digite o número da opção"); duplo clique confirma; Esc/Cancelar = null.
- Nos diálogos (dsConfirm/dsPrompt/dsAlert/dsEscolher) o `texto` respeita quebras de linha (`\n`).
- `dsLoading(el, linhas=4)` esqueleto de carregando (com `aria-busy`); `dsBadge(texto, tipo)` → HTML escapado;
  `await dsBusy(botao, promessa)` giro no botão e bloqueio de clique duplo; `dsEsc(texto)` escapa HTML.
- `dsEmpty(el, { icone, titulo, texto, acao: { rotulo, onClick } })` preenche um contêiner com o estado vazio.
- `dsError(el, err, tentarDeNovo)` estado de erro com botão "Tentar de novo".
- `dsMoney(cents)`, `dsDate(iso)`, `dsDateTime(iso)`, `dsNum(n)` formatação pt-BR.
  `dsDate` e `dsDateTime` aceitam a data em texto (`AAAA-MM-DD`, ISO) **e em número** (segundos ou milissegundos, como o servidor guarda `*_at`): o número sai em dd/mm/aaaa no fuso `America/Cuiaba`. Nunca mostre data com `String(valor).slice(0, 10)` — só serve para o `value` de `<input type="date">` (frente 199; `test/199-datas-na-tela.test.js`).

## Relatórios (frente 131)
- Frente 201 — formatadores de exibição em `public/formato-201.js` (carregado logo depois do `ds.js`; o servidor usa o mesmo
  arquivo por `src/core/formato-tela.js`): `fmtTel(v)` (telefone brasileiro com máscara, `5565999990105` → `(65) 99999-0105`;
  estrangeiro ou fora do padrão fica como veio), `fiscalCompBr(c)` / `fiscalCompIso(txt)` (competência fiscal: `2026-11` ↔
  `11/2026`, `2026-T1` ↔ `1º trimestre de 2026`) e `permNome(rotulo)` (nome da permissão sem o número interno da frente).
  Só exibição: nada muda no que é gravado ou buscado. **Telefone na tela sempre passa por `fmtTel`**; campo de formulário e
  atributo (`href="tel:…"`, `data-…`) continuam com o número cru. **Código interno** (ação da auditoria, nome de tabela, nome de
  permissão com ponto, situação com sublinhado) **não é texto de tela**: mostre o nome comum e deixe o código, se preciso, na dica
  (`title`) ou num bloco recolhido.
  **Arquivo exportado segue a mesma regra (frente 202):** CSV, Excel, PDF e impressos com telefone usam `fmtTel` de
  `src/core/formato-tela.js` (o mesmo arquivo da tela); a consulta que alimenta a tela continua devolvendo o número cru.
  Guia vivo: o botão "dsPrompt (data e hora)" mostra o tipo `datahora`.
- Cabeçalho padrão `dsRelatorioHead(el, { titulo, periodo, empresa, unidade, criterios })` e gráficos em SVG
  sem biblioteca externa (`dsChart(el, { tipo: 'barras'|'linha'|'rosca', series, rotulos })`) em `public/ds-chart.js`.
  Parâmetros extras: `formato` (como mostrar os valores), `horizontal` (barras deitadas), `empilhado` (séries somadas) e
  `aoClicar` (função chamada ao clicar numa barra/fatia) — detalhes e exemplos em docs/BI.md.
- Exportação padrão: CSV (e XLSX onde já existir) com o mesmo cabeçalho de critérios.

## Formulários longos (frente 144; funções no ds.js desde a 145)
- Funções em `public/ds.js`: `dsFormCampo`, `dsFormSecao`, `dsFormValidar`, `dsFormErroServidor`, `dsFormLigar`. O nome antigo
  `window.fc` (`fc.campo`, `fc.secao`, `fc.validar`, `fc.erroServidor`, `fc.ligar`) continua e só repassa para elas; código novo usa as `dsForm*`.
  `public/form-campos.js` ficou só com o apelido (para quem o carregar sem o ds.js antes).
- Estilos em `public/css/formularios.css`: `<form class="pt-new fc-form">` com topo `.fc-topo`
  (← Voltar, título `.ds-h2`, "Os campos com * são obrigatórios") e a grade `.ds-form`.
- `fc.campo(rotulo, controleHtml, { obrigatorio, dica, cheio, classe, chave })` monta o `label.ds-field` com `span.ds-req`
  (asterisco), `.ds-hint` e o lugar do erro; `fc.secao(titulo, dica)` separa grupos dentro da grade (linha inteira).
- `fc.ligar(form, msgEl)` + `fc.validar(form)` antes de enviar: obrigatório vazio e e-mail inválido marcam o campo
  (`.ds-field.invalid`, `aria-invalid`, mensagem embaixo) e o foco vai para o primeiro. `fc.erroServidor(form, err, msgEl)`
  mostra o erro do servidor no rodapé e embaixo do campo citado na mensagem (rótulo ou `chave: 'cpf|cnpj'`).
- Já usam: novo colaborador (RH), processo (Jurídico), cadastro de veículo (Frota) e requisição de compra (Compras).
  Frente 147: incluir documento e registrar afastamento (ficha do colaborador, RH); incluir parte, prazo, audiência e
  documento (processo, Jurídico); emitir pedido e receber mercadoria (pedido, Compras). Formulário embutido numa ficha usa
  `<form class="fc-form" novalidate>` sem o topo, com rodapé `Cancelar` (`type="reset"`, que também limpa os erros) e o botão de salvar.
- Filtros de relatório e barras de busca continuam em `.rep-filters`/`.ds-toolbar` (não são cadastro).
- CSP do painel (frente 144): nada de `onclick=`/`onerror=` no HTML montado nem `<script>` inline — use `addEventListener`
  ou `el.onclick = …` (o teste `test/144-csp-ux.test.js` falha se aparecer). `/ds-guia.html` recebe a mesma CSP desde a 145
  (o script dele está em `public/ds-guia.js`).

## Diálogos nativos proibidos (frente 145)
- Nenhum `alert()`, `confirm()` ou `prompt()` nativo em `public/*.js` (fora o próprio ds.js): use `dsToast` (erro/aviso rápido),
  `dsAlert` (aviso que precisa ser lido), `dsConfirm`, `dsPrompt` e `dsEscolher`. Eles devolvem Promise: a função que chama vira `async`
  e usa `await`. Num evento que precisava do resultado na hora (Esc de um diálogo, clique num link de download), segure o evento
  (`e.preventDefault()`) e faça a ação depois da resposta. O teste `test/145-ux-r3.test.js` falha se aparecer um nativo novo.
- `cxPrompt` / `cxEscolher` (public/comercial-ux.js) são nomes antigos que só repassam para `dsPrompt` / `dsEscolher`.
- Frente 148: chame `dsPrompt({ titulo, texto, rotulo, valor, tipo, placeholder, dica, obrigatorio })` **direto** — nada de helper
  local que abre o diálogo e preenche o campo mexendo no DOM (`[data-v]`), nem de forçar estilo no `<p>` (o ds.css já respeita `\n`).
  Pergunta "digite o número/nome da opção" vira `dsEscolher`. Formulários longos chamam `dsFormCampo/dsFormSecao/dsFormValidar/
  dsFormErroServidor/dsFormLigar` direto (`window.fc` só como apelido antigo). `test/frente148-acabamento-r4.test.js` falha se voltar.
- Páginas impressas do servidor no celular: regra própria em `@media screen and (max-width: …)` (texto longo quebra, tabela larga
  rola dentro da caixa); o bloco `@media print` (A4) não muda.
- Páginas que o SERVIDOR monta (impressão, 2ª via, fatura/contrato públicos — frente 147): botão Imprimir com
  `botaoImprimir()` de `src/core/csp.js` (`<button data-imprimir>` + `public/imprimir.js`); copiar/selecionar com
  `data-copiar="id"`/`data-selecionar`. Nada de `onclick=` nem `<script>` inline (`test/147-csp-paginas.test.js` falha).

## Regras
- Nada de cor fixa fora dos tokens; tudo funciona no modo escuro.
- Contraste AA: texto 4,5:1 (use `--*-ink` para texto colorido), bordas de campo 3:1; foco por teclado sempre visível.
- Diálogo novo: `<dialog class="dlg" aria-labelledby="…">` com `.dlg-head` (título + `button.icon[data-close][aria-label=Fechar]`).
- Toque mínimo de 40px no celular; nenhuma tela estoura a largura (tabelas rolam dentro do `.ds-table-wrap`).
- Mensagens em português claro; erros dizem o que fazer.
