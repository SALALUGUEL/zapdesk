# Relatório de segurança — Plataforma SAL (ZapDesk)

> Revisão interna feita a partir do código-fonte e dos testes automatizados do repositório. **Não é homologação e não
> é teste de intrusão (pentest) externo.** Ninguém de fora atacou o sistema em produção; nada aqui foi conferido no
> servidor publicado.

## 1. Escopo e data

- **Data:** 21/12/2026.
- **Base:** branch da frente 157 (a partir do commit `71bae9d`), com a correção descrita na seção 4.
- **O que foi revisado:** cabeçalhos e CSP (`src/core/csp.js`, `src/server.js`), login, sessão e bloqueio por
  tentativas (`src/server.js`, `src/core/sessions.js`, `src/seguranca.js`), verificação em duas etapas
  (`src/core/twofa.js`), permissões e a regra "só pessoas" do Lion (`src/core/permissions.js`), isolamento entre
  empresas (`company_id`, `src/core/tenancy.js`, `src/core/escopo.js`), cifragem de documentos e segredos
  (`src/core/docs-crypto.js`, `src/core/segredos.js`), trilha de auditoria (`audit_log`), backups (`src/backup.js`,
  `src/backup-arquivos.js`), limites de tentativas do site (`src/portal/routes.js`) e webhooks.
- **Fonte complementar:** auditoria 154 (segurança e multiempresa, 250 itens). Nela, 211 itens estão como
  "implementada e testada" e o restante depende de terceiro, do dono ou de configuração. Os pontos em aberto dessa
  auditoria estão na seção 5.
- **Fora do escopo:** sistema operacional e Docker do VPS, configuração real do Caddy em produção, conta do Dropbox,
  celular do WhatsApp, o site estático (`aluguenasal.com.br`) e as dependências npm (não houve `npm audit` nesta revisão).

## 2. Controles implementados, com evidência

As linhas citadas valem para o commit desta frente.

### 2.1 Login, senha e sessão
| Controle | Evidência no código | Teste que cobre |
|---|---|---|
| Senha guardada só como hash bcrypt; login compara com `bcrypt.compareSync` | `src/server.js:229`, `src/server.js:1391`, `src/server.js:1424` | `test/seguranca-login.test.js`, `test/157-e2e-login-2fa.test.js` |
| Sessão: token aleatório de 32 bytes no cookie; no banco fica **só o SHA-256** | `src/core/sessions.js:10`, `src/server.js:177-184` (`userFromCookie`), `newSession` em `src/server.js` | `test/security.test.js`, `test/seguranca-login.test.js` |
| Cookie `HttpOnly; SameSite=Lax`, e `Secure` quando chega por HTTPS | `src/server.js:245` | `test/compliance-login.test.js` |
| Sessão vale no máximo 30 dias | `src/server.js:135`, `src/server.js:180-182` | `test/157-e2e-login-2fa.test.js` (sessão com 31 dias → 401) |
| Expiração por inatividade, configurável por empresa (desligada por padrão; opções de 15 min a 24 h); a sessão vencida é apagada e auditada | `src/seguranca.js:169-185` (política), `src/seguranca.js:294-308` (`sessionAlive`) | `test/inatividade.test.js`, `test/157-e2e-login-2fa.test.js` |
| Bloqueio por tentativas: padrão de 5 senhas erradas em 15 min por usuário (a empresa ajusta de 3 a 10 tentativas e de 5 a 60 min) e 20 por IP; o administrador desbloqueia, com auditoria | `src/server.js:206-238` (`failures`/`checkLogin`), `src/seguranca.js:236-254` | `test/seguranca-login.test.js`, `test/157-e2e-login-2fa.test.js` |
| Trocar a própria senha exige a senha atual (com limite de tentativas próprio) e encerra os outros aparelhos | `src/seguranca.js:264` | `test/seguranca-r2-login.test.js` |
| Política de senha (tamanho mínimo, lista de senhas comuns) aplicada ao criar ou trocar | `src/seguranca.js:213` (`validatePassword`) | `test/seguranca-lgpd.test.js` |
| Encerrar sessão, trocar senha ou desativar a pessoa derruba o tempo real (socket.io) na hora | `src/server.js:1713` (`kickDeadSockets`) | `test/seguranca-r2-login.test.js` |
| Proteção contra CSRF: POST/PUT/PATCH/DELETE em `/api` com `Origin`/`Referer` de outro site → 403 | `src/server.js:163-167`, `src/core/sessions.js:23-31` | `test/security.test.js` |

### 2.2 Verificação em duas etapas (2FA)
| Controle | Evidência no código | Teste que cobre |
|---|---|---|
| Regra padrão (migração 082): 2FA exigida dos administradores; a configuração acontece na tela de login, sem abrir sessão antes; até 3 adiamentos em 7 dias | `src/core/twofa.js:46-52`, `src/core/twofa.js:463-500` | `test/compliance-login.test.js`, `test/157-e2e-login-2fa.test.js` |
| Código pelo WhatsApp: 6 dígitos (`crypto.randomInt`), só o hash fica no banco, vale 5 min e uma vez só, aceita até 5 tentativas, reenvio no mínimo a cada 60 s. O envio é injetável (testes sem rede) | `src/core/twofa.js:183-190`, `src/core/twofa.js:216-251` | `test/2fa-whatsapp.test.js`, `test/157-e2e-login-2fa.test.js` (envio falso em `test/157-servidor-wa-falso.mjs`) |
| TOTP (RFC 6238) com janela de ±1 passo e bloqueio de código reutilizado; segredo **cifrado** (AES-256-GCM, AAD por usuário) | `src/core/twofa.js:86-115`, `src/core/twofa.js:123-125` | `test/compliance.test.js`, `test/compliance-login.test.js` |
| 5 códigos errados em 15 min bloqueiam a verificação por 15 min (429) | `src/core/twofa.js:138-149` | `test/157-e2e-login-2fa.test.js` |
| 10 códigos de recuperação, guardados como SHA-256 com sal, uso único | `src/core/twofa.js:152-181` | `test/157-e2e-login-2fa.test.js` (WhatsApp desconectado → código de recuperação) |
| WhatsApp desconectado: resposta 503 clara, sem sessão; a falha vai para a auditoria e para a Central de integrações | `src/core/twofa.js:262-288` | `test/157-e2e-login-2fa.test.js` |
| Administrador zera a 2FA de outra pessoa só da própria empresa, digitando a própria senha | `src/core/twofa.js:701-713` | `test/157-e2e-login-2fa.test.js` (outra empresa recebe 404) |
| Válvula de emergência `ZAPDESK_2FA_EMERGENCIA_OFF=1`: suspende só a exigência, com aviso no log e registro na auditoria | `src/core/twofa.js:53-56`, `src/core/twofa.js:467-471` | `test/2fa-whatsapp.test.js`, `test/compliance.test.js` |

### 2.3 Permissões e o Lion (IA)
| Controle | Evidência no código | Teste que cobre |
|---|---|---|
| Permissões por pessoa/função; o administrador tem todas | `src/core/permissions.js:135-152` | `test/seguranca-rotas.test.js` |
| `HUMAN_ONLY`: operações financeiras, contratuais, fiscais, contábeis, jurídicas e de aprovação só por pessoas. O Lion só recebe `reservas.ver`, `reservas.criar` e `crm.ver` | `src/core/permissions.js:110-128` (`HUMAN_ONLY`), `src/core/permissions.js:133` (`LION_ALLOWED`), `src/core/permissions.js:147-152` (`can`) | `test/seguranca-rotas.test.js` (varredura de rotas com o ator Lion), `test/e2e-locacao.test.js`, `test/e2e-faturamento-contabil.test.js`, `test/e2e-frota.test.js` (o Lion não aprova, não emite, não baixa, não fecha) |
| Escopo por unidade (o funcionário restrito só vê os carros, pedidos, contratos, OS e compras das suas unidades) | `src/core/escopo.js:95` (`keepInScope`), `src/core/escopo.js:106` (`scopeGuard`) | `test/escopo-modulos.test.js`, `test/isolamento.test.js` |

### 2.4 Isolamento entre empresas
| Controle | Evidência no código | Teste que cobre |
|---|---|---|
| Toda consulta das rotas usa a empresa do usuário logado (`companyOf`) | `src/core/tenancy.js:62` | `test/isolamento.test.js` |
| Varredura de **todas** as rotas GET com marcador semeado em todas as tabelas: nada da empresa 1 aparece para outra empresa do grupo nem para a empresa de um licenciado | `test/154-varredura-rotas.mjs` | `test/154-auditoria-multiempresa.test.js` |
| Registro de outra empresa = 404 (leitura **e** alteração) em cada passo das jornadas críticas: pedido, contrato, saída/devolução, vistoria, fechamento, fatura, baixa, estorno, lançamento contábil, multa, OS, apólice, documento do carro, pneu, TCO, Precificação, zerar 2FA, desbloquear login | rotas de cada módulo | `test/157-e2e-locacao-contabil.test.js`, `test/157-e2e-multa-manutencao.test.js`, `test/157-e2e-login-2fa.test.js` |
| Empresa ativa (multi-CNPJ) por sessão e atendimento só na empresa principal | `src/server.js:189` | `test/multiempresa-ativa.test.js` |

### 2.5 Cifragem de documentos e segredos
| Controle | Evidência no código | Teste que cobre |
|---|---|---|
| Documentos, fotos de vistoria e anexos gravados cifrados com AES-256-GCM (IV aleatório, AAD = nome do arquivo). A chave vem de `DOCS_ENCRYPTION_KEY` ou de `data/docs.key` (0600) | `src/core/docs-crypto.js:12-46` | `test/docs.test.js` |
| Credenciais (canal oficial do WhatsApp, cofre da instalação) cifradas com AES-256-GCM; chave mestra de `ZAPDESK_SECRET_KEY` ou de `data/.secret-key` (0600); o valor nunca volta para a tela | `src/core/segredos.js:6-28` | `test/segredos.test.js`, `test/seguranca-cofre-antigas.test.js` |
| Chaves do MCP guardadas só como hash; sem chave, `/mcp` responde 404 | `src/mcp/server.js:13`, `src/mcp/server.js:34-35` | `test/mcp.test.js` |
| Webhooks conferidos por assinatura HMAC com comparação em tempo constante (Meta, Telnyx, 360dialog, gateway) | `src/wa/webhook.js:45-67`, `src/wa/webhook.js:341`, `src/wa/telnyx.js:100` | `test/wa-meta.test.js`, `test/wa-telnyx.test.js`, `test/wa-d360.test.js` |

### 2.6 Cabeçalhos, CSP e arquivos recebidos
| Controle | Evidência no código | Teste que cobre |
|---|---|---|
| `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: same-origin`; HSTS por 180 dias quando chega por HTTPS | `src/server.js:138-147` | `test/seguranca-rotas.test.js` |
| CSP de base em tudo (`object-src 'none'`, `base-uri`, `frame-ancestors`, `form-action`) | `src/core/csp.js:10` | `test/144-csp-ux.test.js` |
| Páginas HTML do servidor só com scripts de arquivo próprio, sem nada inline (`script-src 'self'; script-src-attr 'none'`) | `src/core/csp.js:12-16`, `src/core/csp.js:33-44` | `test/147-csp-paginas.test.js` |
| Painel com `connect-src`, `img-src`, `media-src` e `font-src` restritos | `src/core/csp.js:59-73` | `test/147-csp-paginas.test.js`, `test/frente148-acabamento-r4.test.js` |
| Arquivo recebido de fora com tipo fora da lista segura: sempre download, em documento isolado (`default-src 'none'; sandbox`) | `src/server.js:1554-1557` | `test/seguranca-rotas.test.js` |

### 2.7 Limites de tentativas (rate limits)
| Onde | Evidência | Teste |
|---|---|---|
| Login da equipe (usuário e IP) e 2FA | ver 2.1 e 2.2 | `test/seguranca-login.test.js`, `test/157-e2e-login-2fa.test.js` |
| Site: envio de solicitações, acompanhamento por protocolo, resposta, login do cliente (código, verificação, senha), cadastro e acesso, todos por IP e, nos logins, também por documento | `src/portal/routes.js:111-165` | `test/portal.test.js`, `test/portal-login.test.js` |
| Chat do site (abrir conversa e mensagens seguidas) | `src/webchat.js:112`, `src/webchat.js:143` | `test/webchat.test.js` |
| Canal de ética (protocolo ou chave errados) | `src/etica.js:150` | `test/governanca-etica.test.js` |
| Teste de integração (1 a cada 30 s por empresa) | `src/integracoes-testar.js:150` | `test/integracoes-testar.test.js` |

### 2.8 Trilha de auditoria
- `audit()` grava empresa, tipo e id do ator, ação, entidade e detalhes em `audit_log` (`src/core/tenancy.js:53-59`). O
  código não tem `UPDATE` nem `DELETE` em `audit_log` (busca no `src/`).
- Viram auditoria, entre outros: login em aparelho novo, 2FA (ligada, código enviado, falha do envio, recuperação
  usada, zerada pelo administrador), sessão vencida por inatividade, desbloqueio, política, estorno no Caixa, baixa com
  conta, multa lançada/editada e documentos do carro.
- Visualizador com filtros e exportação: `test/seguranca-auditoria-r3.test.js`. Registro de acesso a dados pessoais
  (LGPD, art. 37): `src/core/acesso-dados.js`.

### 2.9 Backups
- Banco: cópia diária consistente (`db.backup`), conferida com `PRAGMA quick_check`; 14 cópias locais e, com o Dropbox
  ligado, uma por dia do mês (`src/backup.js:27-47`, `src/backup.js:138-168`).
- Arquivos: enviados ao Dropbox **cifrados** (AES-256-GCM). A chave de recuperação não vai para o Dropbox
  (`src/backup-arquivos.js:8-10`). Teste: `test/backup-arquivos.test.js`.
- O **banco** pode subir para o Dropbox **cifrado** com a mesma chave dos arquivos desde a frente 159. A cifra começa desligada e o administrador a liga depois de guardar as chaves (P-14). R1 resolvido no código, ativação pendente do dono (seção 5).

## 3. Testes executados e resultado real

Rodados nesta worktree em 21/12/2026 (Node 22, `node --test`, servidor de verdade em DATA_DIR temporário, sem rede).

**Suíte completa (`npm test`): 1.537 testes, 1.537 passaram, 0 falhas** (cerca de 117 s).

Arquivos de segurança e os de ponta a ponta desta frente, rodados um a um:

| Arquivo | Passaram / total |
|---|---|
| `test/security.test.js` | 2/2 |
| `test/seguranca-rotas.test.js` (varredura de rotas: 401, permissão, empresa, unidade, Lion) | 11/11 |
| `test/isolamento.test.js` | 16/16 |
| `test/154-auditoria-multiempresa.test.js` (todas as rotas GET × 3 empresas) | 1/1 |
| `test/144-csp-ux.test.js` | 7/7 |
| `test/147-csp-paginas.test.js` | 7/7 |
| `test/segredos.test.js` | 5/5 |
| `test/seguranca-cofre-antigas.test.js` | 5/5 |
| `test/backup-arquivos.test.js` | 4/4 |
| `test/compliance-login.test.js` | 6/6 |
| `test/2fa-whatsapp.test.js` | 8/8 |
| `test/inatividade.test.js` | 4/4 |
| `test/seguranca-login.test.js` | 8/8 |
| `test/seguranca-r2-login.test.js` | 5/5 |
| `test/seguranca-auditoria-r3.test.js` | 1/1 |
| `test/seguranca-lgpd.test.js` | 7/7 |
| `test/escopo-modulos.test.js` | 7/7 |
| **novo** `test/157-e2e-locacao-contabil.test.js` | 5/5 |
| **novo** `test/157-e2e-multa-manutencao.test.js` | 3/3 |
| **novo** `test/157-e2e-login-2fa.test.js` | 6/6 |

Os três arquivos novos (frente 157) percorrem as jornadas inteiras só por HTTP, com cookie de sessão:
1. cotação → pedido → aprovação → contrato → saída com vistoria → devolução com vistoria de retorno → fechamento →
   fatura → baixa com juros e baixa com desconto → as 3 partidas contábeis de cada baixa → DRE e balancete;
2. estorno da baixa → a fatura volta a receber e a Contabilidade desfaz as 3 partidas → baixa nova, com e sem conta,
   entrando uma vez só;
3. multa → quem estava com o carro → condutor indicado → cobrança no Financeiro → baixa → site do cliente sem
   duplicidade;
4. OS (quem edita não aprova) → custo no carro → seguro da apólice + IPVA + pneu → Rentabilidade = Precificação;
5. login com 2FA pelo WhatsApp (envio injetado) → bloqueio por tentativas (2FA e senha) → sessão vencida;
6. em cada passo, o administrador de outra empresa recebe 404 (ou lista vazia) ao ler e ao alterar.

## 4. Problema encontrado e corrigido nesta revisão

**Bloqueio por tentativas ignorava as senhas erradas digitadas no mesmo segundo do último login certo.**
- **Causa:** `failures()` (`src/server.js`) contava as falhas com `at > último acerto`, e `at` é gravado em segundos.
  Erros no mesmo segundo do último acerto ficavam de fora; numa sequência rápida, 5 senhas erradas não bloqueavam e
  o aviso "Restam N tentativas" não aparecia. A lista de bloqueados do administrador (`lockedUsers` em
  `src/seguranca.js`) tinha a mesma conta.
- **Correção (diff mínimo):** "depois do último acerto" passa a usar a ordem do registro (`login_events.id`); a janela
  de tempo e o desbloqueio pelo administrador continuam como antes.
- **Teste que falhava antes e passa depois:** `test/157-e2e-login-2fa.test.js`, teste "bloqueio por senha errada".

## 5. Riscos residuais e itens não feitos

| # | Risco / item | Situação | O que falta |
|---|---|---|---|
| R1 | **A cópia do banco subia para o Dropbox sem cifra própria.** O banco tem dados pessoais de clientes (nome, CPF, telefone, conversas) | **Resolvido no código na frente 159; a ativação depende do dono, depois da P-14.** Com a cifra ligada, a cópia sobe cifrada (AES-256-GCM, formato `ZDE1`, dado autenticado `backup:banco`) como `zapdesk-dia-DD.db.zde`, com a **mesma chave dos arquivos** (chave 1 das chaves de recuperação): `prepararEnvioBanco` em `src/backup.js`, que usa `encrypt` de `src/core/docs-crypto.js`. A cifra começa **desligada**: só um administrador a liga em Ajustes › Backup, marcando que baixou e guardou as chaves de recuperação (o sistema exige que as chaves já tenham sido baixadas; permissão `backup.cifra`, HUMAN_ONLY, o Lion é recusado; auditoria `backup.cifra_ligada`/`backup.cifra_desligada`). Assim, a perda do servidor antes de guardar a chave não deixa a cópia irrecuperável. Desligada, sobe sem cifra com aviso âmbar "Cópia do banco sem cifra: baixe as chaves de recuperação e ligue a cifra em Ajustes › Backup". Com a cifra ligada mas sem chave configurada, sobe sem cifra como antes (o backup não para) e avisa em Ajustes › Backup, na Central de integrações e no log. Restauração: `src/tools/restaurar-banco.mjs` (aceita a cópia nova cifrada e a antiga sem cifra; confere com `PRAGMA quick_check`; nunca sobrescreve). Evidência: `test/159-backup-banco-cifrado.test.js` (padrão desligado envia sem cifra com aviso; ligar exige administrador, confirmação e chaves baixadas, Lion recusado; desligar volta; o que sobe não contém `SQLite format 3`; ida e volta byte a byte; chave errada recusada; cópia antiga restaura; sem chave → sem cifra + aviso) e `test/159-backup-cifra-rota.test.js` (rota: atendente e administrador de outra empresa 403, sem login 401). Docs: `docs/BACKUP-RECUPERACAO.md` (seções 1.1, 1.3 e 3.2) e `docs/BACKUP.md` | Falta: o dono baixar e guardar as chaves (P-14) e **ligar a cifra** em Ajustes › Backup (seção 1.6 de `docs/BACKUP-RECUPERACAO.md`); até lá a cópia segue legível no Dropbox. Resíduo: as cópias **antigas** `zapdesk-dia-DD.db` (sem cifra) continuam no Dropbox, porque o nome novo não as substitui e o sistema não apaga nada lá. O dono decide se as apaga à mão depois de ver os `.db.zde` chegando. As 14 cópias locais em `data/backups` seguem sem cifra (dentro do servidor) |
| R2 | `style-src 'unsafe-inline'` no painel (`src/core/csp.js:68`): o painel usa `style="…"` em toda parte | Não feito (auditoria 154) | Tirar os estilos inline por módulo nas próximas frentes de UX |
| R3 | `img-src https:` no painel: fotos de modelo cadastradas por endereço externo | Pendente de configuração (P-62) | Trocar as fotos por arquivo e tirar `https:` do `img-src` |
| R4 | WhatsApp por QR Code (Baileys, não oficial). O código do 2FA e os avisos dependem do celular conectado | WhatsApp oficial preparado e testado, sem credencial (P-09) | Conta Meta verificada e credenciais (dono) |
| R5 | Certificado digital (NFS-e, NF-e de entrada) | Dependente de terceiro (P-11) | Certificado, acesso à prefeitura e regime de cada CNPJ |
| R6 | Contador do IP do login: um login certo **de qualquer conta** no mesmo IP zera o contador por IP (20 erros). O limite por usuário continua valendo | Comportamento atual, sem mudança | Avaliar contar o IP pela janela de tempo, sem zerar no acerto |
| R7 | O IP vem do primeiro valor de `X-Forwarded-For` (`src/server.js`, `clientIp`). Fica seguro só se o proxy substituir esse cabeçalho vindo do cliente. O `docker-compose.yml` usa `caddy reverse-proxy` e não publica a porta 3000, mas a configuração real do servidor não foi conferida nesta revisão | Não conferido em produção | Conferir no VPS que a porta 3000 não está exposta e que o Caddy não repassa o `X-Forwarded-For` do cliente |
| R8 | Usuário inicial `admin` com senha `admin123` quando `ADMIN_PASSWORD` não é definido (`src/db.js:229-232`). A 2FA obrigatória do administrador reduz o risco, mas a senha é conhecida | Comportamento da instalação | Definir `ADMIN_PASSWORD` na instalação e trocar a senha no primeiro acesso |
| R9 | CSRF: pedido **sem** `Origin`/`Referer` é aceito (`src/core/sessions.js:21-25`), contando com o `SameSite=Lax` | Decisão de projeto (apps e curl) | Manter `SameSite=Lax`; avaliar token anti-CSRF se algum dia o cookie precisar de `SameSite=None` |
| R10 | Escopo por unidade em contabilidade, orçamento, jurídico e marketing | Dependente do dono (auditoria 154) | Decisão do dono |
| R11 | Encarregado (DPO), canal público do titular e prazos regulamentares da LGPD | Dependente do dono/jurídico/ANPD | Decisão do dono e do jurídico |
| R12 | Dependências npm sem `npm audit` nesta revisão; sem pentest externo; sem homologação | Não feito | Rodar `npm audit` no ambiente com acesso ao registro; contratar teste externo se o dono decidir |
| R13 | Fatura não aceita baixa com desconto (valor menor vira recibo parcial na fatura, regra 122). Não é falha de segurança: o desconto só existe em cobrança sem fatura | Regra de negócio atual | Se o dono quiser desconto em fatura, definir a regra |

## 6. Dependências externas que afetam a segurança

- **WhatsApp (Baileys, QR Code):** entrega do código do 2FA e dos avisos. Desconectado: o login usa código de
  recuperação (testado).
- **Dropbox:** cópia externa do banco e dos arquivos. Os arquivos vão cifrados; o banco vai cifrado depois que o dono ligar a cifra (R1, 159). Cópias antigas do banco sem cifra ficam lá até o dono apagá-las. Precisa ser ligado pelo dono em Ajustes › Backup.
- **Caddy / Let's Encrypt:** HTTPS e HSTS. O cookie `Secure` depende de o pedido chegar como HTTPS (`x-forwarded-proto`).
- **Meta / Telnyx / 360dialog:** canal oficial preparado, sem credencial.
- **Asaas:** webhooks de pagamento conferidos pelo token do gateway no cofre; conta ainda não aberta (P-05).
- **Anthropic (Lion/IA):** sem chave, a IA fica desligada. O Lion nunca executa operação `HUMAN_ONLY`.
- **SMTP:** códigos de acesso do site e envios por e-mail dependem da configuração do dono (P-10).

## 7. Recomendações (por prioridade)

1. **Guardar as chaves de recuperação e ligar a cifra do banco** (R1, código pronto na 159): o dono baixa e guarda as
   chaves (P-14), liga a cifra em Ajustes › Backup e depois decide se apaga as cópias antigas `zapdesk-dia-DD.db`.
2. **Conferir no VPS** a porta 3000 fechada, o repasse do `X-Forwarded-For` pelo Caddy e a definição de
   `ADMIN_PASSWORD` e `DOCS_ENCRYPTION_KEY`/`ZAPDESK_SECRET_KEY`, guardando as chaves fora do servidor (R7, R8).
3. **Rodar `npm audit`** e atualizar o que tiver correção (R12).
4. **Contador de IP sem zerar no acerto** de outra conta (R6).
5. **Tirar `unsafe-inline` do `style-src`** por módulo, junto com as reformas de UX (R2), e **tirar `https:` do
   `img-src`** depois de P-62 (R3).
6. Ligar o **WhatsApp oficial** quando o dono aprovar (R4) e, se ele decidir, contratar um **teste externo**.
