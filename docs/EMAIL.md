# 📧 E-mail dentro da plataforma

Cada pessoa da equipe usa a **própria** caixa de e-mail (ex.: `fulano@aluguenasal.com.br`) para **receber, ler e enviar**
sem sair da plataforma. Todo o histórico (mensagens e anexos) fica guardado aqui.

Código: `src/email.js` (migração `076_email_contas`), tela `public/email.js` (botão 📧 E-mail), testes `test/email.test.js`.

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

## O que fica guardado

| O quê | Onde |
|---|---|
| Configuração da conta (servidores, usuário, assinatura, estado da sincronização, último erro) | tabela `email_accounts` |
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

- Cada pessoa **só vê as próprias contas e mensagens**. Outra pessoa, outra empresa do grupo ou o próprio administrador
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
| GET | `/cliente/:id` | e-mails trocados com um cliente do CRM (só das minhas contas) |
| GET | `/equipe` | administrador: contas da equipe e estado (sem mensagens) |

A ficha do cliente no CRM ainda não mostra a lista "E-mails trocados"; o vínculo está pronto na rota `/cliente/:id`.
