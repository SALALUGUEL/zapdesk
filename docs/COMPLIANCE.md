# 🛡️ Compliance e riscos (Missão M20)

Botão **🛡️ Compliance** na barra lateral (aparece para o administrador e para quem tem "Compliance: ver"). Quatro abas: **Riscos**, **Retenção**, **Incidentes** e **Segurança da equipe**. Cada pessoa também tem **🔐 Segurança** no menu do próprio nome (canto de cima), para ligar a verificação em duas etapas.

Código: `src/compliance.js` (riscos, retenção, incidentes, rotas `/api/compliance`), `src/core/twofa.js` (verificação em duas etapas), `public/compliance.js` (telas). Migração **057_compliance**. Testes: `test/compliance.test.js` e `test/compliance-login.test.js` (sobe o servidor de verdade e confere o login).

## 1. Matriz de riscos

- Cada risco tem título, descrição, **categoria** (operacional, financeiro, legal/regulatório, LGPD/segurança, frota, reputacional), **probabilidade 1–5** e **impacto 1–5**, responsável, controles e ações de mitigação, situação e revisão periódica.
- **Pontuação = probabilidade × impacto** (1 a 25). **Nível:** baixo 1–4 · médio 5–9 · alto 10–19 · crítico 20–25.
- **Mapa de calor 5×5**: linhas = probabilidade, colunas = impacto. Clique num quadrado para listar os riscos dele. Entram só os riscos ativos.
- **Situações:** identificado, em tratamento, mitigado/controlado, aceito, encerrado, descartado. Nada é apagado: risco que não vale mais é encerrado ou descartado.
- **Revisão periódica:** "revisar a cada N meses" calcula a próxima revisão. Revisão vencida aparece em destaque, no contador do botão e no Painel. "Registrar revisão" guarda quem, quando, o que foi conferido e a nova avaliação, e empurra a próxima data.
- **Tarefa de mitigação:** cria uma tarefa em 📋 Tarefas para o responsável, ligada ao risco ("Risco R-001"). A situação da tarefa aparece na lista.
- **Histórico:** toda mudança (nível de → para, situação, responsável, nota) fica no histórico do risco e na auditoria.
- **Sugestões:** o sistema **não traz riscos prontos**. O botão "💡 Carregar sugestões de riscos comuns de locadora" cria **rascunhos genéricos**, sem nenhum dado da empresa, marcados como **sugestão** e **sem probabilidade e impacto**. Eles não entram na matriz, no mapa nem no Painel até uma pessoa avaliar e clicar em "Aceitar sugestão". Os que não se aplicam podem ser descartados. Clicar de novo não duplica.

## 2. Políticas de retenção

- Uma política por categoria de dado: clientes (CRM), conversas do WhatsApp, documentos dos clientes, financeiro/fiscal, RH, jurídico, logs/auditoria e anexos.
- Para cada uma: **prazo** (anos e meses), **base legal** (texto livre), **ação ao vencer** (revisar, anonimizar ou arquivar), quem confirmou o prazo (nome do contador ou advogado) e observações.
- **Os prazos começam vazios.** Quem define é o dono, com o contador e o jurídico (pendência **P-17**). A tela mostra só uma referência, como ponto de partida e marcada "confirmar": financeiro/fiscal, CTN arts. 173 e 174 (5 anos). Os prazos trabalhistas e previdenciários (RH) ficam em branco, porque variam conforme o documento.
- **O sistema só relata.** "Ver o que passou do prazo" mostra, para cada categoria com prazo definido, a data de corte, a quantidade por fonte e até 50 exemplos. **Nada é apagado, anonimizado nem arquivado automaticamente** por estas políticas, nem em lote.
- Para agir, uma pessoa usa a ação de cada registro no módulo de origem. Para clientes, o administrador vê no relatório o botão "Anonimizar…", que chama a mesma ação do CRM: um cliente por vez, com confirmação e motivo, registrada na auditoria. Faturas, recibos e lançamentos contábeis continuam fora da anonimização (guarda legal, P-17).
- Como cada categoria é contada:
  - clientes: mesma regra da anonimização LGPD, ou seja, sem atividade desde o corte e sem nada em andamento;
  - conversas: data da última mensagem;
  - documentos: data de recebimento, só os que ainda estão guardados;
  - financeiro: data de emissão da fatura, data do recibo, da cobrança ou pagamento e da movimentação de caixa;
  - RH: data do desligamento;
  - jurídico: processos encerrados ou arquivados;
  - logs: auditoria e logins;
  - anexos: anexos de tarefas e das solicitações do site.
- A anonimização automática antiga de clientes (Ajustes › LGPD, M14) continua separada e funciona como antes. Ela vem desligada e a tela de retenção avisa se estiver ligada.

## 3. Registro de incidentes de segurança e LGPD

- Campos:
  - número (INC-0001 por empresa), título, data em que ocorreu e em que foi descoberto;
  - o que aconteceu, dados afetados, titulares afetados (quem e quantos), gravidade e medidas tomadas;
  - responsável e situação (aberto, em apuração, encerrado).
- **Comunicação à ANPD** e **aos titulares**: a avaliar, sim ou não, com a data e o protocolo. É **só registro**: o sistema não envia nada. A comunicação é feita fora do sistema.
- Histórico das alterações e auditoria. Nada é apagado.

## 4. Verificação em duas etapas (2FA) da equipe

### Como funciona

- É **opcional** e vem **desligada para todos**. Quem não liga entra só com usuário e senha, exatamente como antes.
- Para ligar, cada pessoa usa **o próprio nome (canto de cima) › 🔐 Segurança**:
  1. digita a senha;
  2. lê o QR code no aplicativo autenticador (Google Authenticator, Microsoft Authenticator, Authy, 2FAS, 1Password…) ou digita a chave mostrada;
  3. digita o código de 6 dígitos para confirmar.
- Ao ligar, aparecem **10 códigos de recuperação**. Guarde-os fora do celular (impressos ou num cofre de senhas): cada um vale **uma vez**. Eles não aparecem de novo; dá para gerar outros (os antigos deixam de valer).
- Depois de ligada, o login pede a senha e, em seguida, o código do aplicativo (ou um código de recuperação). Vale também para "Entrar com outra conta". Trocar entre contas já abertas no aparelho não pede código de novo.
- **Técnica:** TOTP (RFC 6238), HMAC-SHA1, passo de 30 s, 6 dígitos, aceitando um passo antes ou depois por causa do relógio. É feito só com `node:crypto`, sem biblioteca nova; o QR code usa a biblioteca `qrcode`, que o projeto já tinha.
  - O segredo fica cifrado no banco (AES-256-GCM, mesma chave dos documentos, `DOCS_ENCRYPTION_KEY` ou `data/docs.key`).
  - Os códigos de recuperação ficam só como hash (SHA-256 com sal).
  - Um código já aceito não vale de novo (replay).
  - 5 códigos errados em 15 minutos bloqueiam a verificação daquela pessoa por 15 minutos.
- **Não muda:** o login do site (Minha conta, com CPF/CNPJ e código por WhatsApp ou e-mail), as chaves da integração MCP e as sessões já abertas.

### Regra da empresa "exigir 2FA" (Segurança da equipe)

- Opções: não exigir (padrão), exigir dos administradores, exigir de toda a equipe. Só o administrador muda, e fica na auditoria.
- Quando ligada, quem ainda não tem a 2FA é **convidado** ao entrar a configurar, com o botão "Agora não". **Ninguém fica trancado do lado de fora.**

### Lista da equipe

- A aba "Segurança da equipe" mostra quem tem a 2FA ligada, desde quando, quantos códigos de recuperação sobram e se está bloqueado por tentativas.
- Nenhum segredo aparece. Veem o administrador e quem tem "Compliance: ver".

### Perdeu o celular? Como recuperar o acesso

1. **Tem os códigos de recuperação:**
   1. na tela de login, digite usuário e senha;
   2. no campo do código, digite **um código de recuperação** (ex.: `ABCDE-FGH23`);
   3. já dentro, abra 🔐 Segurança e **desligue** a 2FA (senha + outro código de recuperação);
   4. ligue de novo no celular novo.
2. **Não tem os códigos:** peça ao **administrador**. Ele abre 🛡️ Compliance › Segurança da equipe e clica em **"Zerar 2FA…"** ao lado do seu nome.
   - Ele digita a **própria senha**, marca que conferiu a sua identidade e informa o motivo.
   - A sua 2FA é desligada e os códigos antigos deixam de valer. Você entra só com a senha e liga de novo.
   - Fica na auditoria (`seguranca.2fa_zerada_pelo_admin`, com quem fez e o motivo).
3. **O administrador perdeu o celular e não tem os códigos:** outro administrador zera a 2FA dele pelo mesmo caminho. O sistema não deixa ninguém zerar a própria 2FA por esse botão.
   - **Recomendação:** tenha **pelo menos dois administradores** ou guarde os códigos de recuperação do administrador num lugar seguro.
   - Último recurso, só para quem cuida do servidor: no banco (`data/zapdesk.db`), `UPDATE user_2fa SET enabled = 0, secret_enc = NULL WHERE user_id = <id>;`. Depois, ligue de novo pelo perfil.
4. **A chave de criptografia dos documentos mudou ou se perdeu:** o segredo cifrado não abre mais. Entre com um código de recuperação ou peça ao administrador para zerar.

## 5. Permissões

| Permissão | O que libera |
|---|---|
| `compliance.ver` | Ver riscos, mapa, histórico, políticas e relatório de retenção, incidentes e a lista de 2FA da equipe |
| `compliance.gerenciar` | Criar, editar e revisar riscos, carregar e aceitar sugestões, tarefa de mitigação, salvar políticas de retenção, registrar e editar incidentes |
| (nenhuma) | Ligar, desligar e gerar códigos da **própria** 2FA |
| administrador | Zerar a 2FA de outra pessoa (com a própria senha) e mudar a regra "exigir 2FA" |

As duas permissões são **só de pessoas** (HUMAN_ONLY): o Lion (IA) não vê nem altera nada do Compliance. Para marcar, use Ajustes › Usuários, nas colunas "Compliance (ver)" e "Compliance (gerenciar)".

## 6. Painel

O cartão **"Compliance e segurança"** mostra:
- riscos críticos e altos;
- revisões vencidas;
- incidentes abertos;
- % da equipe com 2FA;
- quantos prazos de retenção estão definidos.

## 7. Rotas (`/api/compliance`)

- 2FA do próprio perfil: `GET /2fa`, `POST /2fa/iniciar` (senha), `POST /2fa/confirmar` (código), `POST /2fa/desligar` (senha + código), `POST /2fa/novos-codigos` (senha + código).
- Equipe: `GET /equipe`, `POST /equipe/:id/zerar-2fa` (senha do admin + `confirm: true`), `PUT /equipe/regra-2fa`.
- Riscos: `GET /meta`, `GET /resumo`, `GET|POST /riscos`, `GET /riscos/mapa`, `POST /riscos/sugestoes`, `GET|PUT /riscos/:id`, `POST /riscos/:id/revisar`, `POST /riscos/:id/tarefa`, `POST /riscos/:id/descartar`.
- Retenção: `GET /retencao`, `PUT /retencao/:categoria`, `GET /retencao/relatorio`.
- Incidentes: `GET|POST /incidentes`, `GET|PUT /incidentes/:id`.
- Login (src/server.js): `POST /api/login` e `POST /api/accounts/add` aceitam o campo opcional `code`.
  - Quem não tem 2FA: resposta igual à de antes.
  - Quem tem 2FA e não mandou o código: `401 { need_2fa: true }`, sem criar sessão.
