# 🛡️ Compliance e riscos (Missão M20)

Botão **🛡️ Compliance** na barra lateral (aparece para o administrador e para quem tem "Compliance: ver"). Quatro abas: **Riscos**, **Retenção**, **Incidentes** e **Segurança da equipe**. Cada pessoa também tem **🔐 Segurança** no menu do próprio nome (canto de cima), para ligar a verificação em duas etapas.

**Novo (093):** abas 🖥️ Sessões e senhas, 👥 Perfis e acessos, 📜 Auditoria e 🧾 Pedidos LGPD, mais "Minhas sessões e aparelhos" no menu do nome — veja **docs/SEGURANCA.md**.

Código: `src/compliance.js` (riscos, retenção, incidentes, rotas `/api/compliance`), `src/core/twofa.js` (verificação em duas etapas), `public/compliance.js` (telas). Migrações **057_compliance**, **082_2fa_admins_obrigatoria** (2FA obrigatória para administradores) e **080_2fa_whatsapp** (código pelo WhatsApp). Testes: `test/compliance.test.js`, `test/2fa-whatsapp.test.js` (envio de WhatsApp falso) e `test/compliance-login.test.js` (sobe o servidor de verdade e confere o login).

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

- Uma política por categoria de dado: clientes (CRM), conversas do WhatsApp, documentos dos clientes, financeiro/fiscal, RH, jurídico, logs/auditoria, anexos e **documentos da empresa (SAL DOCS)** (migração 105).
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
  - anexos: anexos de tarefas e das solicitações do site;
  - documentos da empresa (105): documentos do 📁 SAL DOCS que a equipe marcou com a categoria "Documentos da empresa" (campo Retenção do documento). A referência é a mesma do relatório de retenção do SAL DOCS: fim da validade; sem validade, a data do arquivamento. Documento sem validade e ativo não conta.
- A anonimização automática antiga de clientes (Ajustes › LGPD, M14) continua separada e funciona como antes. Ela vem desligada e a tela de retenção avisa se estiver ligada.

## 3. Registro de incidentes de segurança e LGPD

- Campos:
  - número (INC-0001 por empresa), título, data em que ocorreu e em que foi descoberto;
  - o que aconteceu, dados afetados, titulares afetados (quem e quantos), gravidade e medidas tomadas;
  - responsável e situação (aberto, em apuração, encerrado).
- **Comunicação à ANPD** e **aos titulares**: a avaliar, sim ou não, com a data e o protocolo. É **só registro**: o sistema não envia nada. A comunicação é feita fora do sistema.
- Histórico das alterações e auditoria. Nada é apagado.

## 4. Verificação em duas etapas (2FA) da equipe

### 📱 Código pelo WhatsApp (recomendado) — passo a passo para a equipe

Decisão do dono (dez/2026): **a verificação é por mensagem do WhatsApp**. Não precisa instalar nada.

**Administrador, uma vez:** em **Ajustes › Usuários**, clique no botão da coluna **WhatsApp** de cada pessoa e cadastre o celular com DDD (ex.: `65 99999-1234`). É para esse número que o código vai. Só o administrador cadastra ou troca o celular; cada troca fica na auditoria (`usuario.celular_alterado`, sem o número inteiro).

**Cada pessoa, para ligar** (no primeiro login, quando a empresa exige, ou em **seu nome › 🔐 Segurança**):
1. Clique em **"📱 Receber código pelo WhatsApp (recomendado)"**.
2. Se o administrador já cadastrou o seu celular, ele aparece escondido (ex.: `(65) •••••-1234`) — não dá para trocar ali. Se não cadastrou, digite o seu celular com DDD.
3. Clique em **"Mandar código pelo WhatsApp"**. Chega uma mensagem do WhatsApp do ZapDesk com um código de 6 dígitos.
4. Digite o código e clique em **"Confirmar e entrar"** (ou "Confirmar e ligar"). Só liga depois disso — é a prova de que o número é seu. Se você digitou o número, ele fica gravado no seu cadastro.
5. Aparecem os **10 códigos de recuperação**, uma única vez: clique em **"⬇️ Baixar .txt"** e guarde fora do celular.

**Para entrar dali em diante:** usuário e senha → chega no WhatsApp a mensagem *"123456 é o seu código para entrar no ZapDesk. Vale por 5 minutos. Se não foi você, avise o administrador."* → digite o código → entra.
- Não chegou? Espere 1 minuto e clique em **"Reenviar código"**.
- Sem o celular, ou com o WhatsApp do ZapDesk fora do ar? Clique em **"Usar um código de recuperação"** e digite um dos códigos que você guardou. Ou peça a outro administrador para zerar a sua verificação.

**Regras (técnica):** código de 6 dígitos gerado com `crypto.randomInt`, guardado **só como hash** (SHA-256 com sal, tabela `user_2fa_wa_codes`); vale **5 minutos**; no máximo **5 tentativas** por código; **reenvio no mínimo a cada 60 s** (um envio que falhou não conta); cada código vale **uma vez** e o pedido de um novo invalida o anterior. O bloqueio de sempre (5 erros em 15 min → 15 min de espera) continua valendo. Ao ligar, a migração `080_2fa_whatsapp` guarda o método da pessoa (`user_2fa.method = 'whatsapp'`) e o celular confirmado.
- **WhatsApp do ZapDesk desconectado ou envio falhou:** a tela mostra *"Não deu para enviar pelo WhatsApp agora (o WhatsApp do ZapDesk está desconectado). Use um código de recuperação ou peça a outro administrador."*; o código de recuperação continua funcionando; a falha vai para a **Central de integrações** (WhatsApp) e para a auditoria. Ninguém fica trancado: a válvula de emergência (abaixo) continua valendo.
- A mensagem com o código **não** entra no histórico de conversas. Com o provedor oficial (API da Meta), mensagem de texto livre só chega a quem falou com a empresa nas últimas 24 h; fora disso o envio falha e vale o código de recuperação (um modelo aprovado para isso fica pendente).
- **Quem já usa o aplicativo autenticador continua igual.** Para trocar: 🔐 Segurança › "📱 Trocar para código pelo WhatsApp" — senha + o código atual do aplicativo (ou de recuperação) + o código que chega no WhatsApp. Os códigos de recuperação são renovados.
- **Auditoria:** `seguranca.2fa_whatsapp_ligada`, `seguranca.2fa_codigo_enviado` (para onde, mascarado; **nunca** o código), `seguranca.2fa_whatsapp_falhou`.

### Como funciona (aplicativo autenticador — alternativa)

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

- Opções: não exigir, **exigir dos administradores (padrão)**, exigir de toda a equipe. Só o administrador muda, e fica na auditoria.
- **Decisão do dono (dez/2026), migração `082_2fa_admins_obrigatoria`:** a 2FA passou a ser **obrigatória para administradores**. A migração gravou "exigir dos administradores" nas empresas que ainda não tinham escolhido nada (sem registro, ou registro vazio nunca gravado pela tela), com auditoria `seguranca.2fa_regra` (ator: sistema). Quem tinha escolhido explicitamente pela tela mantém a escolha. Empresa nova, sem registro, também fica em "exigir dos administradores".
- **Como funciona no login** para quem a regra alcança e ainda não tem a 2FA (administrador = perfil admin ou superadministrador):
  1. Usuário e senha certos → a tela de login abre **"🔐 Verificação em duas etapas"** em vez de entrar. **Nenhuma sessão é aberta** ainda.
  2. **Configurar agora:** a tela oferece primeiro **📱 Receber código pelo WhatsApp (recomendado)** (passo a passo acima) e, como alternativa, o aplicativo autenticador, que mostra o QR code e a chave → a pessoa digita o código de 6 dígitos do aplicativo → a 2FA é ligada, os **10 códigos de recuperação aparecem uma única vez** (copiar / baixar .txt) e só então a sessão é aberta.
  3. **Carência curta (adiar):** se não der para configurar naquele momento, dá para **adiar no máximo 3 vezes**, todas dentro de **7 dias a partir do 1º adiamento**. Cada adiamento abre a sessão daquela vez, é contado e fica na auditoria (`seguranca.2fa_adiada`, com quantos restam e até quando). Esgotado (3 vezes ou 7 dias), **só entra configurando**.
  - Por que é seguro e não tranca ninguém: a configuração acontece na própria tela de login, com usuário e senha, então quem tem a senha e um celular sempre consegue entrar; e ninguém pula a exigência por mais de 7 dias.
  - "Entrar com outra conta" (menu do perfil) não configura nem adia: pede para entrar por aquela conta na tela de login.
  - Dentro do sistema (sessão já aberta, por exemplo depois de um adiamento), 🔐 Segurança mostra o aviso e quantos adiamentos restam.
  - **Sessões já abertas antes da mudança continuam valendo** até sair ou expirar (30 dias); a exigência vale no próximo login.
- **Não muda:** o login do Lion/automações (chaves MCP), o login do portal de clientes, fornecedores e motoristas (Minha conta, com CPF/CNPJ e código) e quem não é alcançado pela regra (atendentes, com a regra "administradores").

### Válvula de emergência (para não trancar o dono)

Se, numa emergência, um administrador não conseguir configurar (ex.: sem celular nenhum) e não houver outro administrador para ajudar:

1. No servidor, coloque a variável de ambiente **`ZAPDESK_2FA_EMERGENCIA_OFF=1`** e reinicie o ZapDesk.
2. Enquanto ela estiver ligada, a **exigência** fica suspensa: quem não tem a 2FA entra só com a senha. **Quem já tem a 2FA continua precisando do código** (a válvula não desliga a 2FA de ninguém).
3. O servidor avisa no log ao subir (`⚠️ ZAPDESK_2FA_EMERGENCIA_OFF=1 ...`) e a cada login que passou por causa dela, e grava na auditoria `seguranca.2fa_exigencia_suspensa` (quem, IP). A tela 🔐 Segurança mostra que a exigência está suspensa.
4. **Tire a variável e reinicie** assim que resolver. Para quem perdeu o celular e tem 2FA, o caminho continua sendo o código de recuperação ou "Zerar 2FA" por outro administrador (seção abaixo).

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
- 2FA pelo WhatsApp (080): `POST /2fa/whatsapp/iniciar` (senha + `phone` se não houver celular cadastrado; quem troca do aplicativo manda também `code`), `POST /2fa/whatsapp/reenviar`, `POST /2fa/whatsapp/confirmar` (código → liga e devolve os códigos de recuperação), `POST /2fa/whatsapp/enviar-codigo` (manda um código para confirmar desligar/novos códigos). Envio falhou: `503 2FA_WHATSAPP_FALHOU`; reenvio cedo: `429 REENVIO_CEDO`.
- Equipe: `GET /equipe`, `POST /equipe/:id/zerar-2fa` (senha do admin + `confirm: true`), `PUT /equipe/regra-2fa`.
- Riscos: `GET /meta`, `GET /resumo`, `GET|POST /riscos`, `GET /riscos/mapa`, `POST /riscos/sugestoes`, `GET|PUT /riscos/:id`, `POST /riscos/:id/revisar`, `POST /riscos/:id/tarefa`, `POST /riscos/:id/descartar`.
- Retenção: `GET /retencao`, `PUT /retencao/:categoria`, `GET /retencao/relatorio`.
- Incidentes: `GET|POST /incidentes`, `GET|PUT /incidentes/:id`.
- Login (src/server.js): `POST /api/login` e `POST /api/accounts/add` aceitam o campo opcional `code`.
  - Quem não tem 2FA e a regra não alcança: resposta igual à de antes.
  - Quem tem 2FA e não mandou o código: `401 { need_2fa: true }`, sem criar sessão.
  - Quem usa o WhatsApp (080): sem `code` (ou com `reenviar: true`) → manda o código e responde `401 { need_2fa: true, method: 'whatsapp', phone_masked, sent: true }`; reenvio antes de 60 s → `429 REENVIO_CEDO`; envio falhou → `503 { code: '2FA_WHATSAPP_FALHOU', need_2fa: true }` (o código de recuperação continua valendo).
  - Quem a regra alcança e ainda não tem 2FA (082): `403 { need_2fa_setup: true, code: '2FA_CONFIGURAR', adiar: { restantes, ate } }`, sem sessão. Em seguida, sempre com usuário e senha:
    - `setup: 'iniciar'` → `200 { need_2fa_setup: true, setup: { secret, uri, qr, ... } }`, **sem sessão**;
    - `setup_code: '123456'` → liga a 2FA, abre a sessão e devolve `{ ok: true, twofa_ligada: true, recovery_codes: [...] }` (uma vez só);
    - WhatsApp (080): `setup: 'whatsapp'` (+ `setup_phone` se o `403` veio com `wa_phone_masked: null`) → `200 { setup_wa: { phone_masked, phone_fixed, sent } }` sem sessão; `setup: 'whatsapp_reenviar'`; `setup_wa_code: '123456'` → liga, abre a sessão e devolve os códigos de recuperação;
    - `adiar: true` → consome 1 adiamento, abre a sessão e devolve `{ ok: true, twofa_adiada: true, adiar: { restantes, ate } }`; esgotado: `403 ADIAMENTO_ESGOTADO`.
    - Em `/api/accounts/add` só a mensagem (configurar pela tela de login).

## Aparência e avisos (frente 136)
- Tela no padrão visual da SAL (docs/UX-PADRAO.md e public/css/pessoas.css): indicadores em cartões, filtros em
  linha, tabelas com cabeçalho e linhas alternadas (rolam dentro da própria caixa no celular), etiquetas de situação
  com as cores do padrão (legíveis no modo escuro) e alvos de toque de pelo menos 40 px no celular.
- Confirmações, motivos e justificativas usam a janela padrão do sistema (dsConfirm/dsPrompt) e os avisos aparecem
  no canto da tela (dsToast); mensagens longas que precisam ser lidas abrem numa janela com "Entendi".
  Cancelar a janela não faz nada. As regras e o que cada botão faz continuam os mesmos.
