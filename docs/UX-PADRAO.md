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
- Estados: `--ok #1e8e5a`, `--warn #b7791f`, `--danger #c0392b`, `--info #2563eb`.
- Espaçamento: `--s1 4px`, `--s2 8px`, `--s3 12px`, `--s4 16px`, `--s5 24px`, `--s6 32px`. Raio `--r 10px`. Sombra `--shadow`.
- Tipografia: system-ui; títulos `.ds-h1` (22px/700), `.ds-h2` (18px/650), `.ds-h3` (15px/650); números tabulares `.ds-num`.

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
- Botões continuam `.btn`, `.btn.primary`, `.btn.danger`, `.btn.small` (style.css), refinados pelo ds.css.

## Funções globais (public/ds.js)
- `dsToast(msg, tipo='ok'|'warn'|'danger'|'info')` aviso discreto no canto.
- `await dsConfirm({ titulo, texto, confirmar='Confirmar', perigo=false })` → true/false (substitui `confirm()`).
- `await dsPrompt({ titulo, texto, rotulo, obrigatorio=true, min=0 })` → string|null (motivos, justificativas; substitui `prompt()`).
- `dsEmpty(el, { icone, titulo, texto, acao: { rotulo, onClick } })` preenche um contêiner com o estado vazio.
- `dsError(el, err, tentarDeNovo)` estado de erro com botão "Tentar de novo".
- `dsMoney(cents)`, `dsDate(iso)`, `dsNum(n)` formatação pt-BR.

## Relatórios (frente 131)
- Cabeçalho padrão `dsRelatorioHead(el, { titulo, periodo, empresa, unidade, criterios })` e gráficos em SVG
  sem biblioteca externa (`dsChart(el, { tipo: 'barras'|'linha'|'rosca', series, rotulos })`) em `public/ds-chart.js`.
- Exportação padrão: CSV (e XLSX onde já existir) com o mesmo cabeçalho de critérios.

## Regras
- Nada de cor fixa fora dos tokens; tudo funciona no modo escuro.
- Toque mínimo de 40px no celular; nenhuma tela estoura a largura (tabelas rolam dentro do `.ds-table-wrap`).
- Mensagens em português claro; erros dizem o que fazer.
