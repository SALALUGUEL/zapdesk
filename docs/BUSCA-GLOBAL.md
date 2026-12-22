# 🔎 Busca e ajuda na tela inicial (e atalho do e-mail)

No topo da tela inicial (o painel "Bom dia, …"), um campo único procura **módulos e funções, clientes, fornecedores,
veículos (placa ou modelo), contratos, faturas, conversas e tópicos da Ajuda**. Ao lado fica o atalho **✉️ E-mail**,
com a quantidade de e-mails não lidos. Os dois podem ser escondidos no **⚙️ Personalizar** (seção "Topo da tela") e
voltam com "Restaurar padrão".

## Onde fica
- Tela inicial › campo **Buscar módulo, cliente, fornecedor, placa, contrato, fatura ou ajuda…** (no celular, o campo ocupa a largura toda, no topo da tela de Módulos).
- De qualquer tela: **Ctrl+K** (no Mac, **⌘K**). Com a tela inicial à vista, o atalho coloca o cursor no campo; em outra tela (um módulo ou uma conversa aberta), abre uma janela de busca igual.
- Ao lado da busca: **✉️ E-mail** — abre a sua caixa de e-mail na plataforma.

## Como usar
- Digite pelo menos **2 letras ou números**. Os resultados aparecem enquanto você digita, separados por grupo
  (no máximo 5 por grupo; "mostrando os primeiros" quando há mais — refine o termo).
- Não importa acento nem maiúscula: "joao conceicao" acha "João Conceição". Placa com ou sem traço, CPF/CNPJ e telefone com ou sem pontuação.
- **↑ ↓** escolhem, **Enter** abre, **Esc** fecha a lista (e, com a lista fechada, limpa o campo). Clique ou toque também abre.
- Abrir leva direto ao lugar: o módulo ou a aba; a ficha do cliente, do fornecedor ou do veículo; o pedido do contrato;
  a fatura; a conversa. Tópico da Ajuda abre esta página na seção, em outra aba.
- Nada encontrado: aparece a mensagem e o botão **🦁 Perguntar ao Lion**, que abre o Lion com o texto digitado. O Lion só
  responde e orienta; não executa nenhuma operação.

## O que cada pessoa vê
- **Módulos e funções**: só os módulos e as abas que aparecem para você no menu de módulos (a mesma regra de visibilidade,
  inclusive módulos fora do plano do licenciado). Uma aba que só aparece depois de abrir o módulo entra na busca a partir daí.
- **Clientes** (permissão de ver o CRM), **Fornecedores** (ver as solicitações do site), **Veículos** (ver a frota),
  **Contratos** (ver contratos), **Faturas** (ver o faturamento): cada grupo só aparece para quem tem a permissão de ver
  aquele módulo.
- **Conversas**: só na empresa do atendimento, com as mesmas regras da lista de conversas (setores na fila, modo privado,
  grupos).
- **Ajuda**: para todos.
- Sempre só da **empresa ativa**. Quem é restrito às suas unidades vê só os veículos e as faturas das suas unidades, e os
  contratos das suas unidades ou ainda sem unidade (como na lista de contratos).
- **✉️ E-mail**: só para quem tem a permissão de usar o E-mail; a contagem é a mesma do botão de e-mail (sem contagem quando
  não há não lidos).

## Regras
- Só leitura: a busca não altera nada e não grava auditoria. O Lion (IA) e as automações não usam a busca.
- Limite leve de buscas seguidas por pessoa (o campo espera 250 ms entre teclas); passando do limite, a resposta pede para esperar alguns segundos.

## Abas dos módulos montados na tela (frente 176)
Além dos módulos e das abas fixas, a busca acha as **abas** de Governança, Despesas, E-mail, Migração, Fleet e Patrimônio
(ex.: "decisões" → Governança › Minhas decisões; "cartões" → Despesas › Cartões). Cada aba só aparece para quem a vê na
tela (mesma regra de permissão); clicar abre o módulo já na aba. Diretoria e Tarefas não têm abas (tela única), continuam
como módulo. A lista fica em `ABAS_JS` (`src/busca-global.js`) e o teste confere que cada aba existe no arquivo da tela.

## API
- `GET /api/busca/abas` → `{ modulos: [{ btn, modulo, abas: [{ id, rotulo, seletor }] }] }` (só as abas permitidas; Lion → 403).
- `GET /api/busca?q=termo` → `{ q, grupos: [{ id, titulo, icone, itens: [{ id, titulo, sub, abrir }], mais }] }`.
  Grupos possíveis: `clientes`, `fornecedores`, `veiculos`, `contratos`, `faturas`, `conversas`, `ajuda` (só os permitidos e com
  resultado). Termo com menos de 2 caracteres → 400 `TERMO_CURTO`; muitas buscas seguidas → 429 `BUSCA_LIMITE`; Lion → 403.
- Preferências do painel: `PUT /api/painel/preferencias` aceita `blocos: { ordem, ocultos }` com os ids `busca` e `email`;
  `GET /api/painel/resumo` devolve `tela` (blocos à vista, na ordem) e `personalizacao.blocos`.

## Arquivos
- `src/busca-global.js` — a rota e as consultas (frente 166).
- `public/busca-global.js` — o campo, a lista de resultados, o Ctrl+K e a abertura de cada resultado.
- `public/painel-exec.js` / `public/css/painel.css` — topo da tela inicial (busca e ✉️ E-mail) e o ⚙️ Personalizar.
- Ganchos pequenos: `public/menu-modulos.js` (cada atalho guarda o botão do módulo), `public/faturamento.js`
  (abrir a fatura direto), `src/server.js` (rota e cache-busting), `public/index.html` (script).
- `test/166-busca-global.test.js` — permissão por fonte, isolamento entre empresas, escopo de unidade, termo curto,
  sem acento, limite de 5 por grupo, ajuda, Lion, limite de chamadas e blocos do Personalizar.
