# Telefone, nome e site da empresa: de onde vêm (frente 214, P-211c)

O telefone, o nome e o site que aparecem nas mensagens do robô, no chat do site, no portal e nos exemplos da tela vêm do
**cadastro da empresa**. O texto antigo ficou só como **valor de partida**: para a SAL nada muda.

Módulo: `src/core/dados-empresa-214.js`. Tela: `public/frente-214.js` (`window.empresaTela214`, vindo de `/api/me`).

| Dado | De onde vem | Sem cadastro |
|---|---|---|
| Telefone | Dados da empresa e valores (`contract_telefone`); depois o telefone do CNPJ padrão | telefone de partida |
| Nome | nome fantasia do CNPJ padrão; sem fantasia, a razão social. Razão social da SAL → sempre "SAL Aluguel de Carros" | nome de partida |
| Site | Dados da empresa e valores (`contract_site`) | site de partida |

Texto que a pessoa gravou nos Ajustes (menu, encerramento, sites autorizados, endereço de acompanhamento) **não é
tocado**: a troca só vale enquanto o valor guardado é igual ao texto com que o banco nasceu.

## O que passou a ler do cadastro

- frase "ligue para …" do robô (`src/flow/engine.js`, via `ctx.ligue`; `src/bot.js`, `src/flow/routes.js`);
- textos de partida do menu e do encerramento (`ajusteComEmpresa` em `src/bot.js`, `src/flow/store.js`, `src/server.js`);
- sites autorizados de partida do chat do site (`src/webchat.js`) e nome do chat nas Integrações (`src/integracoes.js`);
- endereço de partida da página de acompanhamento do portal (`src/portal/store.js`) e do link de fatura (`src/financeiro.js`);
- página de destino de partida e textos do Marketing (`src/marketing.js`, `src/marketing-crescimento.js`);
- modelo de mensagem da Assistência 24h (`src/frota/assistencia.js`);
- domínios próprios ignorados na importação de contatos (`src/portal/importar.js`);
- exemplos e campos de exemplo da tela (`public/email.js`, campos de `public/index.html` corrigidos por `public/frente-214.js`).

## O que continua fixo, e por quê

- `src/contracts/store.js` (migração 010): são os dados da própria SAL gravados **no cadastro** — é o cadastro, não um texto solto.
- `src/core/mailer.js`: nome do remetente de partida. A escolha do logo do e-mail depende dele; quem configura é o campo "Nome do remetente".
- `src/decisoes-178.js`: e-mail de compras informado pelo dono, aplicado só na empresa SAL.
- `src/pagamentos/index.js`: endereço público da instalação (configurável por `PUBLIC_URL`).
- `public/privacidade.html` e `public/ajuda.html`: páginas públicas da SAL (CNPJ, endereço, telefone e e-mail do encarregado). Texto jurídico: muda com revisão de quem responde por ele.
- Cabeçalhos de impressão e modelos de feriado em `public/app.js` com o nome das duas marcas, e o texto alternativo do logo.

Teste: `test/214-a-empresa-robo.test.js` — inclui a lista fechada de arquivos com dado da SAL fixo (arquivo novo fora da lista derruba o teste).
