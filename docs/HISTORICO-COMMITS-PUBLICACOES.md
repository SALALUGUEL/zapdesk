# Histórico de commits e publicações — Plataforma SAL

Data: 21/12/2026. Fontes: tabela "## Publicações" de `sal/PAINEL-FRENTES.md`, `git log` do repositório (branch de trabalho com o `main` integrado até `f49af24`), `sal/PUBLICACAO.md`, `deploy/auto-update.sh`, `docker-compose.yml`, `Dockerfile`, `.github/workflows/testes.yml` e `sal/infra/janela-publicacao.mjs`. Horários em Cuiabá (UTC−4).

## 1. Publicações registradas

Transcrição da tabela de Publicações (30 linhas), na ordem da tabela. "Commit em" = horário do commit no git, convertido para Cuiabá. "Commits desde a anterior" = `git rev-list --count <publicação anterior>..<commit>`, contando os commits das branches das frentes que entraram pelo merge. "Rollback" = commit de volta anotado na própria linha; nas linhas sem anotação, a tabela não registra o commit de volta.

| # | Data/hora (tabela) | Commit | Commit em | Commits desde a anterior | O que entrou (resumo da tabela) | Rollback anotado |
|---:|---|---|---|---:|---|---|
| 1 | 18/12/2026 23h21 (no ar 23h29) | `ef6f9b3` | 18/12 23h21 | 188 | onda 1 inteira: RENT 086, FLEET+SERVICE 087, FINANCE 088, PEOPLE 089, DOCS 090, BI 091, CRM+portais 092, SECURITY+CORE 093 (7 rotas novas conferidas: 401 sem login) | não anotado |
| 2 | 18/12/2026 23h28 (no ar 23h41) | `91336c7` | 18/12 23h28 | 8 | SUPPLY+STOCK 094, TENDER 095 | não anotado |
| 3 | 18/12/2026 23h44 (no ar ~23h55) | `957b6a0` | 18/12 23h44 | 17 | LEGAL 096, ACCOUNTING+TAX 097, MARKETING 098, GOVERNANCE 099, CONNECT 100, RENT r2 102 | não anotado |
| 4 | 18/12/2026 23h53 (no ar ~00h04) | `9a2f88b` | 18/12 23h53 | 7 | FLEET r2 101, SECURITY r2 105 | não anotado |
| 5 | 19/12/2026 00h05 | `200be0f` | 19/12 00h05 | 9 | celular: todos os módulos em tela cheia no botão "Módulos" da barra de baixo; CONNECT eventos + DOCS/BI r2 106; PEOPLE r2 104 | não anotado |
| 6 | 19/12/2026 00h20 | `8068d5c` | 19/12 00h07 | 5 | FINANCE r2 103, ligações entre módulos r2 107 | não anotado |
| 7 | 19/12/2026 00h50 | `5d06af4` | 19/12 00h11 | 6 | BI + CORE r2 108 (horas úteis, BI/DRE por unidade, presença por empresa) | não anotado |
| 8 | 19/12/2026 ~01h10 | `ae20ff8` | 19/12 00h17 | 9 | Marketing + CRM + Governança r2 109 | não anotado |
| 9 | 19/12/2026 00h24 | `70b9411` | 19/12 00h24 | 2 | visual: cores da logomarca SAL (vermelho e amarelo) e logomarca de fundo na tela principal | não anotado |
| 10 | 19/12/2026 ~00h40 | `18bdf3e` | 19/12 00h29 | 9 | STOCK+ACCOUNTING+PRICING r2 110, multiempresa r2 111, atendimento/jurídico/RH r3 112, BI/contábil r3 113 | não anotado |
| 11 | 19/12/2026 ~00h45 | `458e677` | 19/12 00h31 | 1 | segurança P-47: QR do WhatsApp só para administrador | não anotado |
| 12 | 19/12/2026 00h34 | `126f22e` | 19/12 00h34 | 2 | visual: logomarca de fundo também na lista de conversas (tela principal do celular) | não anotado |
| 13 | 19/12/2026 ~00h45 | `4299a1e` | 19/12 00h36 | 3 | Financeiro + Pagamentos + Marketing r3 114 | não anotado |
| 14 | 19/12/2026 00h53 | `40c513f` | 19/12 00h53 | 12 | sobras operacionais 115, SECURITY r3 116 (cofre + 3 correções) | não anotado |
| 15 | 19/12/2026 01h02 | `cc2e781` | 19/12 01h02 | 8 | migração M25 118 (importador), Comercial/Financeiro/Portais r4 119 (site: portal.js?v=20261219c — dono roda o comando "arquivos") | não anotado |
| 16 | 19/12/2026 01h18 | `f828f1f` | 19/12 01h18 | 10 | teste ponta a ponta 120 (5 correções), últimas sobras 121 (ajuda por módulo em /ajuda.html) | não anotado |
| 17 | 19/12/2026 01h21 | `4b5085e` | 19/12 01h21 | 4 | QA visual 117 (celular em tela cheia, nada estoura a largura, cores da marca) | não anotado |
| 18 | 19/12/2026 01h38 | `b15325d` | 19/12 01h38 | 7 | correções do e2e 122 (fatura paga pela baixa no Financeiro, despesa da equipe na governança, compra do carro fora da rentabilidade, 404) | não anotado |
| 19 | 19/12/2026 01h50 | `a43588e` | 19/12 01h45 | 3 | sobras 124 (acordo sobre o saldo, desfazer reclassificação da compra do carro) | não anotado |
| 20 | 19/12/2026 02h12 | `0ea3995` | 19/12 02h11 | 4 | QA visual r2 123 (telas novas, Configurações no celular, ajuda com a marca) | não anotado |
| 21 | 19/12/2026 18h32 | `d1d7de7` | 19/12 18h32 | 5 | opções configuráveis 125 (cotação, reajuste por índice, acordo × fatura) e licenciados 126 (limites, território, módulos) — tudo desligado até decisão do dono | não anotado |
| 22 | 19/12/2026 18h44 | `600fbc5` | 19/12 18h44 | 3 | licenciados 127 (módulos escondidos na tela, limite na reativação/migração/planilha) — desligado até decisão do dono | não anotado |
| 23 | 19/12/2026 18h55 | `5f83c82` | 19/12 18h55 | 3 | licenciados 128 (abas internas fora do plano, atalhos do atendimento, correção da tela sem atendimento) | não anotado |
| 24 | 20/12/2026 18h02 (no ar 18h15) | `e27b978` | 20/12 17h30 | 67 | ondas 3, 3b e 4: frentes 129–147 (design system e reforma visual, Financeiro/Frota/Comercial/People no padrão, BI r2, Lion r2, painel r2, índices, segurança r4, CSP rígida em painel e páginas do servidor, fim dos diálogos nativos, calendário da Frota, reserva a partir do contrato público). 1448 testes; QA visual 4 modos 197 telas sem problema; conferido no ar: /ds-guia.js e /imprimir.js 200, 7 rotas novas 401, CSP nova em /, login sem erro de script. | `491740c` |
| 25 | 20/12/2026 20h18 (no ar 20h31) | `d551175` | 20/12 20h18 | 8 | frente 148 (diálogos sem truque de DOM, foto do modelo por arquivo, remarcar OS aprovada, impressões sem estourar no celular). Publicada às 18h47, mas o build do servidor recusou: o teste da 148 lia docs/, que não entra na imagem; a versão anterior ficou no ar. Corrigido + trava test/docker-imagem.test.js; também o teste intermitente do limite por minuto (wa-d360). | `5991bef` |
| 26 | 20/12/2026 21h28 (no ar 21h37) | `f13a10e` | 20/12 21h26 | 3 | P-58 decidida pelo dono: revisão e ativação da FAQ do Lion só por ele (permissão lion.faq.revisar). | `ed95b3d` |
| 27 | 20/12/2026 22h17 (no ar 22h33) | `94c2145` | 20/12 22h17 | 5 | frente 149 — P-57 decidida pelo dono: seguro e IPVA/licenciamento como custo do carro pelos documentos do veículo, rateados pela vigência (Rentabilidade, TCO, BI, Precificação); aviso de revisão do custo fixo; conta a pagar ligada ao documento. 1476 testes; QA 197 telas sem problema. | `4c7b95f` |
| 28 | 20/12/2026 23h23 | `3287455` | 20/12 23h23 | 2 | P-63 decidida pelo dono: pneus no custo da Precificação. Mudança só no servidor (sem arquivo público novo): não dá para conferir de fora qual versão está no ar; CI e simulação do build da imagem passaram, painel no ar e login sem erro às 23h52. | `cb1040e` |
| 29 | 21/12/2026 01h03 | `a6af969` | 21/12 00h36 | 4 | Frente 150: apólice coletiva dividida automaticamente entre os veículos (P-64). No ar às 01h14 (sinistros.js conferido, rota nova responde 401 sem login). | `95219f1` |
| 30 | 21/12/2026 01h26 | `71bae9d` | 21/12 01h08 | 14 | Auditorias 151–155: correções financeiro→contábil (juros/desconto na baixa, baixa após estorno, DRE), ficha da frota no celular, setores isolados por empresa, manuais de operação/administração/backup/integrações, catálogo e pendências atualizados. QA visual integrado: 197 telas, 0 problemas. | `a6af969` |

Observações sobre a tabela:

- Algumas linhas não estão em ordem de horário: `70b9411` (00h24), `126f22e` (00h34), `18bdf3e` (~00h40), `458e677` (~00h45) e `4299a1e` (~00h45) aparecem depois de `ae20ff8` (~01h10). Na coluna "Commits desde a anterior", as publicações foram ordenadas pelo horário do commit.
- A linha de `d551175` registra uma publicação recusada: a frente 148 foi enviada às 18h47 de 20/12, mas o build do servidor falhou porque um teste lia `docs/`, pasta que não entra na imagem, e a versão anterior ficou no ar. A correção entrou às 20h18 (no ar 20h31), junto com a trava `test/docker-imagem.test.js`.
- A linha de `3287455` registra que, por ser uma mudança só no servidor, "não dá para conferir de fora qual versão está no ar". CI e simulação do build passaram, e o painel estava no ar com login sem erro às 23h52.
- Cada commit de rollback anotado fica, no histórico, entre a publicação anterior e a publicação da sua linha (conferido com `git merge-base --is-ancestor` para os cinco primeiros): `491740c` "Painel: publicação 128"; `5991bef` "Teste wa-d360: congela o relógio…"; `ed95b3d` "Painel: publicação da frente 148"; `4c7b95f` "Painel: publicação P-58"; `cb1040e` "Painel: publicação da frente 149".

### 1.1 Publicações de 21/12/2026 (frente 150 e auditorias 151–155)

Os 18 commits entre `3287455` e `71bae9d` estão cobertos pelas linhas `a6af969` (21/12 01h03, frente 150, "No ar às 01h14", rollback `95219f1`) e `71bae9d` (21/12 01h26, auditorias 151–155, rollback `a6af969`). A coordenação informou também: conferência no ar de `71bae9d` às 01h39 (md5 de `css/frota.css` e login em produção) e publicação de `f49af24` às 01h41 (só o texto do campo de código no login). Esses dois dados vieram da coordenação e não estavam na tabela no momento da leitura; `f49af24` está no histórico (f49af24 Login: texto do campo de código cabe em 1366px (antes cortava "aplicativo (ou de recuperação)")).

| Commit | Commit em | Mensagem | Coberto pela publicação |
|---|---|---|---|
| `95219f1` | 20/12 23h54 | Painel: publicação P-63 (20/12 23h23) | `a6af969` |
| `8318ec8` | 21/12 00h19 | Pendências: P-64 decidida pelo dono (apólice coletiva dividida automaticamente) | `a6af969` |
| `aaef6df` | 21/12 00h36 | Frota 150: apólice coletiva dividida automaticamente entre os carros (P-64) | `a6af969` |
| `a6af969` | 21/12 00h36 | Integra worktree-agent-a7df50290b001c9d2 (frente 150: apólice coletiva dividida automaticamente, P-64) | `a6af969` |
| `ef0820d` | 21/12 00h37 | Contabilidade: baixas consistentes com o Financeiro e o Caixa (frente 152) | `71bae9d` |
| `e743fd5` | 21/12 00h43 | Documentação final: manuais de operação e administrativo, backup e integrações | `71bae9d` |
| `8cba974` | 21/12 00h50 | Auditoria 153: ficha do veículo sem estouro no celular e testes HTTP da operação | `71bae9d` |
| `cd6662c` | 21/12 00h52 | Financeiro e Contabilidade: ajustes de tela achados na auditoria (frente 152) | `71bae9d` |
| `4eba5ae` | 21/12 00h55 | Auditoria 154: varredura multiempresa de todas as rotas GET e setores escondidos do licenciado | `71bae9d` |
| `8cf0868` | 21/12 00h57 | Integra worktree-agent-a85b5cd4d6517b152 (auditoria final) | `71bae9d` |
| `849e18a` | 21/12 00h57 | Integra worktree-agent-a41b4a904a35aac6f (auditoria final) | `71bae9d` |
| `49e7373` | 21/12 00h57 | Integra worktree-agent-a4f31a22e674cc38e (auditoria final) | `71bae9d` |
| `bcbfa00` | 21/12 00h57 | Integra worktree-agent-a91feb5f44ca0d41f (auditoria final) | `71bae9d` |
| `9133e66` | 21/12 01h01 | Catálogo e pendências: frente 150 e auditoria final 152–155 (duplicatas unificadas), P-66..P-69 | `71bae9d` |
| `82d69a1` | 21/12 01h04 | Frente 151: auditoria final do Comercial/CRM/Contratos/Licitações/Marketing e portais | `71bae9d` |
| `388f22e` | 21/12 01h05 | Integra worktree-agent-a6ac093d949f2bca2 (auditoria final 151: comercial, portais e site) | `71bae9d` |
| `ef69b9e` | 21/12 01h05 | Catálogo e pendências: auditoria 151 (temporadas 🟡), P-70, P-71 | `71bae9d` |
| `71bae9d` | 21/12 01h08 | Catálogo: temporadas na cotação e nas diárias extras ficam 🟡 (opção desligada, auditoria 151) | `71bae9d` |

## 2. Resumo do git log

- Total: **432 commits** de 02/12/2026 17h29 a 21/12/2026 01h45 (horário de Cuiabá; primeiro commit `266589d`). Commits de merge: 73.
- Autores no git: "Claude" (385), "SAL Aluguel" (47).

### 2.1 Commits por dia (Cuiabá)

| Dia | Commits |
|---|---:|
| 02/12/2026 | 4 |
| 03/12/2026 | 8 |
| 04/12/2026 | 9 |
| 05/12/2026 | 22 |
| 06/12/2026 | 4 |
| 07/12/2026 | 1 |
| 08/12/2026 | 3 |
| 10/12/2026 | 13 |
| 11/12/2026 | 1 |
| 13/12/2026 | 26 |
| 14/12/2026 | 1 |
| 15/12/2026 | 11 |
| 16/12/2026 | 37 |
| 17/12/2026 | 23 |
| 18/12/2026 | 66 |
| 19/12/2026 | 97 |
| 20/12/2026 | 85 |
| 21/12/2026 | 21 |
| **Total** | **432** |

### 2.2 Commits por período

| Período | Intervalo no git | Commits |
|---|---|---:|
| até a 1ª publicação registrada, inclusive (missões de 02 a 17/12 e onda 1, frentes 086–093) | até `ef6f9b3` | 188 |
| onda 2 e correções (frentes 094–124), publicações de 18/12 23h28 a 19/12 02h12 | `ef6f9b3..0ea3995` | 126 |
| licenciamento 125–128 (19/12 18h32–18h55) | `0ea3995..5f83c82` | 11 |
| ondas 3, 3b e 4 (frentes 129–147), publicada em 20/12 18h02 | `5f83c82..e27b978` | 67 |
| frente 148, P-58, frente 149, P-63 (20/12 20h18–23h23) | `e27b978..3287455` | 18 |
| frente 150 e auditorias 151–155, publicadas em 21/12 01h03 e 01h26 | `3287455..71bae9d` | 18 |
| depois de 71bae9d (f49af24, login; e esta documentação) | `71bae9d..HEAD` | 4 |

### 2.3 Commits por frente (pela mensagem do commit)

Conta os commits cuja mensagem cita o número da frente (086–155), por exemplo "Frente 151: …", "Frota 150: …", "Integra … (frente 150 …)" ou "Painel/catálogo: frentes 110–113 integradas". Um commit que cita várias frentes conta para cada uma. **233 dos 432 commits não citam número de frente**: as missões de 02 a 17/12, as integrações "Integra worktree-agent-… (onda 3)" e os ajustes da coordenação. Por isso a tabela é só um indicador, não a contagem real de trabalho por frente.

| Frente | Commits | Frente | Commits | Frente | Commits | Frente | Commits |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 086 | 1 | 087 | 2 | 088 | 1 | 089 | 1 |
| 090 | 2 | 091 | 1 | 092 | 2 | 093 | 2 |
| 095 | 1 | 096 | 1 | 097 | 3 | 098 | 2 |
| 099 | 1 | 100 | 3 | 101 | 4 | 102 | 4 |
| 103 | 5 | 104 | 3 | 105 | 2 | 106 | 4 |
| 107 | 4 | 108 | 5 | 109 | 11 | 110 | 5 |
| 111 | 7 | 112 | 6 | 113 | 5 | 114 | 5 |
| 115 | 10 | 116 | 6 | 117 | 5 | 118 | 4 |
| 119 | 7 | 120 | 7 | 121 | 7 | 122 | 8 |
| 123 | 5 | 124 | 3 | 125 | 3 | 126 | 3 |
| 127 | 3 | 128 | 3 | 129 | 5 | 130 | 4 |
| 131 | 4 | 132 | 4 | 133 | 7 | 134 | 4 |
| 135 | 4 | 136 | 10 | 137 | 3 | 138 | 4 |
| 139 | 3 | 140 | 4 | 141 | 4 | 142 | 4 |
| 143 | 3 | 144 | 4 | 145 | 4 | 146 | 6 |
| 147 | 5 | 148 | 7 | 149 | 5 | 150 | 4 |
| 151 | 5 | 152 | 4 | 153 | 3 | 154 | 3 |
| 155 | 2 | 158 | 1 |  |  |  |  |

## 3. Mecanismo de publicação

### 3.1 O que é "publicar"

Pela regra em `sal/PUBLICACAO.md`, **publicar = enviar commits ao branch `main`** do GitHub. O servidor busca o `main` sozinho e não há nenhum passo manual no servidor.

### 3.2 Atualização automática no servidor

- `docker-compose.yml` tem três serviços: `zapdesk` (aplicação), `caddy` (HTTPS automático) e `updater` (imagem `docker:27-cli`, que roda `deploy/auto-update.sh`).
- `deploy/auto-update.sh` faz um laço infinito. A cada volta, `git fetch origin main`; se o `HEAD` local for diferente de `origin/main`, faz `git pull` e `docker compose -p zapdesk up -d --build zapdesk caddy`, e então dorme **600 s (10 min)**. Também confere uma vez logo que o serviço liga, por exemplo depois de reiniciar o servidor.
- Se o build falhar, o script registra "ATUALIZAÇÃO NÃO APLICADA (testes ou build falharam) — a versão anterior continua no ar".
- Existe também `deploy/update.sh`, mais antigo: atualiza na hora e instala um cron diário às 4h com `git pull` + `docker compose up -d --build`. Este relatório não conferiu no servidor qual dos dois está ativo. O procedimento descrito em `sal/PUBLICACAO.md` (conferência a cada 10 min) corresponde ao `updater`.

### 3.3 O build roda os testes e preserva a versão anterior

- `Dockerfile`: instala as dependências (`npm ci --omit=dev`), copia `src/`, `public/` e `test/` e roda `node --test test/*.test.js`. **Se algum teste falhar, a imagem não é criada** e o contêiner em execução continua com a versão anterior. Depois dos testes, a pasta `test` é apagada da imagem.
- Só `package*.json`, `src/`, `public/` e `test/` entram na imagem. `docs/`, `sal/` e `site-aluguenasal/` ficam de fora. Por isso um teste que lia `docs/` derrubou o build da frente 148 (linha 25 da tabela), e a trava `test/docker-imagem.test.js` foi criada.
- `HEALTHCHECK` a cada 60 s em `/healthz` (`docker ps` mostra healthy/unhealthy).
- Antes disso, a integração contínua `.github/workflows/testes.yml` roda em todo push para `main` e `claude/**`: `npm ci`, `node --check public/app.js`, `npm test` e `node sal/infra/progresso.mjs`.

### 3.4 Janelas de publicação (Cuiabá, UTC−4)

| Período | Publicação |
|---|---|
| 00h00 – 07h00 | permitida |
| 07h00 – 12h00 | bloqueada |
| 12h00 – 14h00 | permitida |
| 14h00 – 18h00 | bloqueada |
| 18h00 – 23h59 | permitida |

- A conferência é feita por `node sal/infra/janela-publicacao.mjs` (código de saída 0 = pode). O script exige uma **margem de 45 min** antes do próximo bloqueio (opção `--margem=`), porque o servidor leva até 10 min para notar a mudança e o build com os testes leva cerca de 10 min.
- Todas as 30 publicações da tabela foram feitas dentro das janelas permitidas: de 18h02 a 23h59 e de 00h05 a 02h12, pelos horários da tabela.
- Checklist de cada publicação (`sal/PUBLICACAO.md`): `npm test` com 0 falhas, inclusive numa cópia só com `package.json src public test`; backup diário às 03h; migrações que só acrescentam; `node --check public/app.js` e Playwright nas telas alteradas; registro no relatório; anotar o rollback (`git rev-parse origin/main`); depois de enviar, laço de `curl` até uma rota nova responder 401 ou o `app.js` publicado ter uma função nova. Se passar de 30 min, o build falhou.
- Rollback: `git revert <commit>` + `git push origin HEAD:main` dentro da janela, ou em emergência. As migrações já aplicadas ficam no banco (só acrescentam). Restaurar dados exige autorização do dono (`docs/BACKUP.md`, `docs/BACKUP-RECUPERACAO.md`).
- Fora da janela, só em emergência (falha de segurança ou sistema fora do ar), com registro em `sal/auditorias/AAAA-MM-DD-emergencia.md`. A pasta `sal/auditorias/` tem só o `LEIA-ME.md`: não há registro de publicação de emergência.

## Limitações deste relatório

- A tabela de Publicações foi transcrita como está. Os horários "no ar" e as conferências (rotas 401, login sem erro, QA) são os que a coordenação anotou e não foram refeitos. Nada foi conferido no servidor de produção.
- As linhas 1 a 23 não anotam commit de rollback. A coluna fica "não anotado" e nenhum valor foi deduzido.
- A conferência de 01h39 e a publicação de `f49af24` (01h41) foram informadas pela coordenação e não constavam da tabela no momento da leitura.
- A contagem "commits desde a anterior" inclui os commits das branches das frentes que entraram pelos merges (`git rev-list`). Não é "commits enviados naquele push".
- A contagem por frente (2.3) depende de a mensagem do commit citar o número da frente. A maior parte dos commits (missões de 02 a 17/12 e integrações "Integra worktree-agent-…") não cita, então os números por frente ficam abaixo do real.
- Horários do git convertidos de UTC para Cuiabá (UTC−4, sem horário de verão, como em `sal/infra/janela-publicacao.mjs`).
