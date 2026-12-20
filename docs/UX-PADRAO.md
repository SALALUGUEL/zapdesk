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
- `dsToast(msg, tipo='ok'|'warn'|'danger'|'info', { duracao })` aviso discreto no canto (✕ para fechar; erro é anunciado na hora
  ao leitor de tela; passar o mouse segura o aviso). Devolve a função que fecha.
- `await dsConfirm({ titulo, texto, confirmar='Confirmar', cancelar='Cancelar', perigo=false })` → true/false (substitui `confirm()`).
  Com `perigo`, o foco começa no "Cancelar" e o botão é vermelho cheio. Esc/✕ = false. O foco volta ao botão que abriu.
- `await dsPrompt({ titulo, texto, rotulo, valor, placeholder, dica, tipo='textarea'|'text'|'date'|'number', obrigatorio=true, min=0 })`
  → string|null (motivos, justificativas; substitui `prompt()`). Ctrl+Enter confirma no campo de várias linhas.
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

## Relatórios (frente 131)
- Cabeçalho padrão `dsRelatorioHead(el, { titulo, periodo, empresa, unidade, criterios })` e gráficos em SVG
  sem biblioteca externa (`dsChart(el, { tipo: 'barras'|'linha'|'rosca', series, rotulos })`) em `public/ds-chart.js`.
  Parâmetros extras: `formato` (como mostrar os valores), `horizontal` (barras deitadas), `empilhado` (séries somadas) e
  `aoClicar` (função chamada ao clicar numa barra/fatia) — detalhes e exemplos em docs/BI.md.
- Exportação padrão: CSV (e XLSX onde já existir) com o mesmo cabeçalho de critérios.

## Formulários longos (frente 144)
- `public/form-campos.js` (`window.fc`) e `public/css/formularios.css`: `<form class="pt-new fc-form">` com topo `.fc-topo`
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
  ou `el.onclick = …` (o teste `test/144-csp-ux.test.js` falha se aparecer).
- Páginas que o SERVIDOR monta (impressão, 2ª via, fatura/contrato públicos — frente 147): botão Imprimir com
  `botaoImprimir()` de `src/core/csp.js` (`<button data-imprimir>` + `public/imprimir.js`); copiar/selecionar com
  `data-copiar="id"`/`data-selecionar`. Nada de `onclick=` nem `<script>` inline (`test/147-csp-paginas.test.js` falha).

## Regras
- Nada de cor fixa fora dos tokens; tudo funciona no modo escuro.
- Contraste AA: texto 4,5:1 (use `--*-ink` para texto colorido), bordas de campo 3:1; foco por teclado sempre visível.
- Diálogo novo: `<dialog class="dlg" aria-labelledby="…">` com `.dlg-head` (título + `button.icon[data-close][aria-label=Fechar]`).
- Toque mínimo de 40px no celular; nenhuma tela estoura a largura (tabelas rolam dentro do `.ds-table-wrap`).
- Mensagens em português claro; erros dizem o que fazer.
