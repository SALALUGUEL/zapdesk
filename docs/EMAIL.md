# 📧 E-mail dentro da plataforma

Cada pessoa da equipe usa a **própria** caixa de e-mail (ex.: `fulano@aluguenasal.com.br`) para **receber, ler e enviar**
sem sair da plataforma. Todo o histórico (mensagens e anexos) fica guardado aqui.

Código: `src/email.js` (migrações `076_email_contas` e `084_email_compartilhada`), tela `public/email.js` (botão 📧 E-mail),
testes `test/email.test.js` e `test/email-compartilhada.test.js`.

Além da caixa pessoal, há a **caixa compartilhada** opcional do atendimento (ex.: `contato@aluguenasal.com.br`), os
**e-mails trocados na ficha do cliente** do CRM e os e-mails na **linha do tempo do CRM 360** (seções abaixo).

## Quem pode usar

- Permissão **E-mail** (`email.usar`). O administrador liga para cada pessoa em **Ajustes › Equipe › coluna "E-mail"**.
  O administrador da empresa já tem a permissão.
- É uma permissão **só de pessoas**: o Lion (IA) nunca lê nem envia e-mails.

## Como cada pessoa configura a sua caixa

1. Clique em **📧 E-mail** no menu lateral.
2. Aba **⚙️ Minhas contas** › **➕ Cadastrar a minha caixa de e-mail**.
3. Preencha:
   - **Seu e-mail** e o **nome que aparece no "De"**.
   - **Servidor de entrada (IMAP)** e **porta**; **servidor de saída (SMTP)** e **porta**.
     Para quem usa o e-mail hospedado na **Locaweb**, o botão **"Preencher a sugestão Locaweb"** coloca
     `email-ssl.com.br`, entrada **993** (SSL/TLS) e saída **465** (SSL/TLS) — conforme a central de ajuda da Locaweb
     (artigos de configuração do Thunderbird/Outlook). Os campos continuam editáveis; confira com o seu provedor.
   - **Usuário**: normalmente o próprio e-mail completo.
   - **Senha do e-mail**: a mesma do webmail. Só você digita; ela nunca é mostrada de novo.
   - **Assinatura** (opcional): entra no fim das mensagens que você escrever (dá para apagar na hora).
4. **💾 Salvar**. O sistema faz o **🔌 Testar conexão** na hora (entrada e saída) e mostra o resultado.
5. As mensagens chegam sozinhas a cada **3 minutos**. Na primeira vez vêm as dos **últimos 90 dias** (no máximo 500 por
   pasta; o restante antigo continua só no servidor). O botão **🔄 Atualizar** busca na hora.

Portas aceitas: entrada 993 (SSL/TLS) ou 143 (STARTTLS); saída 465 (SSL/TLS), 587, 25 ou 2525 (STARTTLS).
O servidor precisa ser um nome público (não aceita IP, `localhost` nem endereço da rede interna).

**Trocar a senha**: Editar › digite a nova senha › Salvar (em branco = mantém a atual).
**Desligar**: apaga a senha guardada e para a sincronização; as mensagens e anexos já guardados **continuam** aqui.

## Usando

- **📥 Caixa**: conversas agrupadas (respostas e encaminhamentos ficam juntos pela referência da mensagem), filtro
  Todas / Recebidas / Enviadas / Não lidas e busca (assunto, pessoa, texto). Ao abrir uma conversa ela é marcada como lida
  (há "Marcar como não lida"). 👤 indica que o endereço é de um cliente do CRM.
- **Leitura segura**: o HTML do e-mail é saneado no servidor (sem scripts, eventos, formulários, iframes, links
  `javascript:`) e aberto num quadro isolado (`<iframe sandbox>` + CSP `sandbox`), nunca dentro da página do sistema.
  **Imagens externas ficam bloqueadas** (evitam rastreamento de leitura) até clicar em **"Mostrar imagens"**.
  Imagens embutidas no próprio e-mail aparecem normalmente.
- **Anexos**: botão 📎 baixa o arquivo (sempre como download).
- **✏️ Escrever**, **↩️ Responder**, **↩️ Responder a todos**, **➡️ Encaminhar** (com os anexos do original, se marcar).
  Anexos novos: até 20 MB cada, 25 MB no total; até 50 destinatários.
- O envio sai pelo **SMTP da sua conta** (não pelo e-mail geral do sistema). A mensagem enviada fica no histórico daqui
  e é copiada na pasta **Enviados** do seu servidor (IMAP APPEND), para aparecer também no webmail/celular. Se essa cópia
  falhar, a mensagem foi enviada assim mesmo e o aviso fica registrado nela.

## Caixa compartilhada do atendimento (opcional)

Para uma caixa que várias pessoas leem e respondem (ex.: `contato@aluguenasal.com.br`):

1. O **administrador** abre **📧 E-mail › 👥 Contas da equipe › 📮 Caixas compartilhadas › ➕ Cadastrar caixa compartilhada**.
2. Preenche o e-mail da caixa, os servidores, o usuário e a senha (igual à caixa pessoal; a sugestão Locaweb também vale).
3. Marca **quem pode acessar** (lista de pessoas da empresa; quem não tem a permissão "E-mail" aparece avisado e só
   consegue usar depois de ganhar a permissão).
4. **💾 Salvar**. Para mudar a lista depois: **✏️ Editar e quem acessa**.

Regras:

- **Só quem está na lista** vê a caixa, as conversas, os anexos e o contador. Quem está fora — inclusive o próprio
  administrador, se não se marcar na lista — recebe "não encontrado" (404). Saiu da lista, perde o acesso na hora.
- O administrador **configura** (servidor, senha, testar, desligar, lista), mas só **lê** se estiver na lista.
  Os membros leem, respondem, marcam como lida e clicam em "Atualizar", mas não mudam a configuração.
- **Cada resposta registra quem respondeu**: no histórico (`email_messages.sent_by`; na conversa aparece
  "respondido por Fulano" e, para quem enviou, "Você") e na **auditoria** (`email.compartilhada_enviar`, com a pessoa,
  a conta, o número de destinatários e de anexos — sem o texto). Troca da lista vai para a auditoria
  (`email.compartilhada_membros`, quem entrou e quem saiu).
- A mensagem sai pelo SMTP da caixa compartilhada, com o nome de exibição dela no "De".
- "Lida" é da caixa: quando um membro abre a conversa, ela fica lida para todos da lista.
- As **caixas pessoais continuam privadas** como antes: ninguém mais lê.
- Permissão: a mesma **E-mail** (`email.usar`) + estar na lista da caixa.

## E-mails na ficha do cliente (CRM)

- Na ficha do cliente aparece o bloco **📧 E-mails trocados**: as mensagens com o endereço do cliente **só das caixas
  que a própria pessoa logada lê** (a pessoal dela e as compartilhadas em que está na lista). A caixa pessoal de outra
  pessoa nunca aparece.
- Cada mensagem tem **abrir** (abre o módulo E-mail na conversa) e **↩️ Responder** (abre o "Escrever" já preenchido com
  destinatário, assunto "Re:" e a citação). Há também **✏️ Escrever para** o e-mail do cadastro.
- Quem ainda não ligou a própria caixa vê o link **"Cadastrar minha caixa"**. Sem a permissão "E-mail" o bloco não aparece.
- O vínculo com o cliente é feito pelo endereço (e-mail do cadastro ou identidade de e-mail do CRM) quando a mensagem
  chega ou é enviada.
- Na **linha do tempo do CRM 360** entram os e-mails recebidos e enviados (só **título e data**), com as mesmas regras;
  clicar abre a conversa no módulo E-mail.
- No **painel** (cartão **Atendimento**), além do número no atalho 📧 E-mail, o cabeçalho do cartão mostra
  "📧 N e-mails não lidos" (contando as compartilhadas em que a pessoa está).

## O que fica guardado

| O quê | Onde |
|---|---|
| Configuração da conta (servidores, usuário, assinatura, estado da sincronização, último erro; `shared` = compartilhada) | tabela `email_accounts` |
| Quem acessa cada caixa compartilhada | `email_account_members` (migração 084) |
| Quem enviou cada mensagem pela plataforma | `email_messages.sent_by` (migração 084) |
| Senha | `email_accounts.password_enc`, **cifrada** (AES-256-GCM, chave dos documentos, AAD `email_conta:<id>`) |
| Pastas sincronizadas (Caixa de entrada e Enviados) e último UID | `email_folders` |
| Mensagens: cabeçalhos, De/Para/Cc, assunto, data, Message-ID, In-Reply-To/References, corpo texto e HTML, lida, direção, cliente do CRM | `email_messages` |
| Anexos: nome, tipo, tamanho, hash sha256 | `email_attachments` |
| Arquivos dos anexos | `DATA_DIR/email/<empresa>/<conta>/…`, **cifrados**; entram no backup de arquivos (Dropbox) |

- Anexo recebido maior que 30 MB e mensagem maior que 40 MB não são baixados (ficam só no servidor de e-mail).
- A pasta de Enviados é achada pelo marcador `\Sent` do servidor (o nome varia: `INBOX.Sent`, `Enviados`…).
- Apagar/mover no webmail **não apaga** aqui: o histórico da plataforma é mantido.
- Marcar como lida aqui vale só na plataforma (não muda o webmail).

## Privacidade

- Cada pessoa **só vê as próprias contas e mensagens** (e as das caixas compartilhadas em que está na lista). Outra pessoa, outra empresa do grupo ou o próprio administrador
  recebem "não encontrado" ao tentar abrir a caixa, uma mensagem ou um anexo de outra pessoa (coberto por testes).
- O administrador vê, na aba **👥 Contas da equipe**, **apenas** quais caixas existem, de quem são e o estado da
  sincronização (sem mensagens e sem senha).
- A senha nunca volta pela API, não aparece em logs e não vai para a tela.
- Erros de conexão vão para a **Central de integrações** (cartão "E-mail de cada pessoa") só com o número da conta, sem
  endereço nem conteúdo. Ações (cadastrar, alterar, desligar, enviar) entram na auditoria sem o texto das mensagens.

## API (`/api/email`)

| Método | Rota | O quê |
|---|---|---|
| GET | `/meta` | permissões, sugestão Locaweb, limites e as minhas contas |
| GET | `/selo` | não lidas (contador do botão) |
| GET | `/contas` · POST `/contas` · PUT `/contas/:id` | minhas contas (a senha só entra, nunca sai) |
| POST | `/contas/:id/testar` · `/contas/:id/sincronizar` · `/contas/:id/desligar` | testar, buscar agora, desligar |
| GET | `/contas/:id/conversas?pasta=todas\|entrada\|enviados\|nao_lidas&q=&pagina=` | conversas |
| POST | `/contas/:id/enviar` (multipart: to, cc, bcc, subject, text, mode, reply_to_id, forward_attachments, files[]) | enviar |
| GET | `/mensagens/:id/conversa` · POST `/mensagens/:id/lida` | ler a conversa, marcar lida/não lida |
| GET | `/mensagens/:id/corpo[?imagens=1]` | documento HTML saneado (CSP sandbox) para o iframe |
| GET | `/anexos/:id` | baixar anexo (attachment) |
| GET | `/cliente/:id` | e-mails trocados com um cliente do CRM (só das caixas que eu leio) |
| GET | `/equipe` | administrador: contas da equipe e estado (sem mensagens) |
| GET | `/compartilhadas` | administrador: caixas compartilhadas com a lista de quem acessa + pessoas da empresa |
| POST | `/contas` com `shared: true, members: [ids]` | administrador: cadastrar caixa compartilhada |
| PUT | `/contas/:id/membros` (`members: [ids]`) | administrador: trocar quem acessa a caixa compartilhada |

## Aparência e avisos (frente 136)
- Tela no padrão visual da SAL (docs/UX-PADRAO.md e public/css/pessoas.css): indicadores em cartões, filtros em
  linha, tabelas com cabeçalho e linhas alternadas (rolam dentro da própria caixa no celular), etiquetas de situação
  com as cores do padrão (legíveis no modo escuro) e alvos de toque de pelo menos 40 px no celular.
- Confirmações, motivos e justificativas usam a janela padrão do sistema (dsConfirm/dsPrompt) e os avisos aparecem
  no canto da tela (dsToast); mensagens longas que precisam ser lidas abrem numa janela com "Entendi".
  Cancelar a janela não faz nada. As regras e o que cada botão faz continuam os mesmos.

## Empresa do e-mail quando o contexto sabe qual é (frente 203)

`src/core/email-empresa-203.js` (`comEmpresa`) põe a empresa certa nos e-mails que saíam sem empresa: código e aviso de entrada da área do cliente, pedidos de acesso dos portais e o teste de e-mail. Sem contexto, fica o padrão. Documentos por e-mail: `docs/FRENTE-203.md`.
