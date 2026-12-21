# Portal do cliente e do fornecedor

Formulários no site **www.aluguenasal.com.br** que caem na aba **📥 Solicitações** do ZapDesk.
Ninguém precisa criar conta: quem envia recebe um **protocolo** (ex.: `SOL-000123`, ou `FOR-000123` para fornecedor)
e uma **chave de acompanhamento** (ex.: `K7P2-QX9M`). Os dois aparecem na tela e chegam pelo WhatsApp.

## Páginas do site

| Página | Para quem | O que tem |
|---|---|---|
| `cliente.html` (Área do cliente) | clientes | Assistência 24h/guincho, avaria/sinistro, manutenção, multa e indicação de condutor, prorrogar/antecipar devolução, 2ª via (boleto, nota, contrato), orçamento de frota PJ, reclamação/elogio/sugestão, pedido LGPD, outro assunto |
| `fornecedores.html` | fornecedores | Cadastro (credenciamento por CNPJ, áreas, cidades, documentos), proposta/orçamento, falar com Compras/financeiro |
| `acompanhar.html` | todos | Protocolo + chave → andamento, mensagens da equipe, anexos e campo para responder |
| `minha-conta.html` (Minha conta) | clientes e fornecedores | Entrar com CPF/CNPJ (código no WhatsApp ou e-mail) → **Meus pedidos**, **Documentos** (pasta no Dropbox) e **Minha conta** (senha opcional) |

Os campos de cada formulário são definidos **uma vez só**, em `src/portal/store.js` (`TYPES`). O site lê essa definição em
`GET /portal/api/types`, então mudar um campo no ZapDesk muda o site sem editar HTML.
Endereço da API usado pelo site: `https://atendimento.aluguenasal.com.br/portal/api` (dá para trocar pelo atributo
`data-portal-api` da tag `<html>`).

## Na equipe (aba 📥 Solicitações)

- **Cartões**: em aberto, novas, comigo, sem responsável, atrasadas (clique filtra a lista).
- **Filtros**: busca (protocolo, nome, placa, telefone, CPF/CNPJ), cliente/fornecedor, situação, tipo, responsável, só atrasadas.
- **Detalhe**: dados enviados, anexos, histórico do mesmo cliente, ligação com o CRM (acha pelo WhatsApp/CPF/e-mail ou cadastra).
- **Atendimento**: situação, prioridade, responsável (ou 🙋 Assumir), prazo. Cada mudança fica no histórico.
- **💬 Responder ao cliente**: aparece no site e vai por WhatsApp. **🔒 Nota interna**: só a equipe vê.
- **🔑 Nova chave**: se o cliente perdeu a chave (a antiga para de funcionar).
- **🤝 Fornecedores**: lista por situação e área; aprovar, reprovar ou bloquear (o fornecedor recebe aviso por WhatsApp).
- **⚙️ Ajustes** (administrador): ligar/desligar o envio pelo site, avisos por WhatsApp e o endereço da página de acompanhamento.
- Avisos: nova solicitação → todos que veem Solicitações (tempo real + celular); resposta do cliente → o responsável.

Prazo automático por tipo (pode ser mudado em cada solicitação): assistência 2 h, prorrogação 12 h, avaria/manutenção/2ª via/orçamento PJ 24 h,
multa/reclamação/outros 48 h, proposta 72 h, credenciamento 5 dias, LGPD 15 dias (prazo legal).

## Permissões

| Permissão | Quem tem |
|---|---|
| `solicitacoes.ver` | todo atendente |
| `solicitacoes.atender` | todo atendente |
| `fornecedores.aprovar` | administradores e quem for marcado em Configurações › Usuários › "Aprova fornecedores" (só pessoas) |

## Segurança e LGPD

- Envio aceito só dos **sites autorizados** do chat do site (Configurações › Chat do site). Teste local: acrescente `http://localhost:3010` lá.
- Armadilha para robôs (campo escondido), limite de 6 envios a cada 10 min por IP, limite de tentativas de chave por protocolo.
- A chave é guardada só como hash. Protocolo inexistente e chave errada dão a mesma resposta.
- Anexos: só foto (JPG, PNG, WEBP, HEIC) ou PDF, conferidos pelo conteúdo, até 6 de 10 MB; guardados **criptografados** em `data/portal/`
  com a mesma chave dos documentos do CRM. Download sempre como anexo.
- Consentimento obrigatório (data registrada). Ao **anonimizar** o cliente no CRM, as solicitações dele perdem nome, contato, respostas e anexos.
  Solicitação em aberto segura o prazo de guarda; as encerradas contam como atividade.

## Portais de frota, motorista e proprietário (M19)

A Minha conta também tem as abas 🚚 Minha frota, 🪪 Motorista e 📈 Meus carros, com o mesmo login. Ver [PORTAIS.md](PORTAIS.md).

## Fase B: Minha conta (login) e pasta de documentos no Dropbox

Regras em `src/portal/accounts.js`; chamadas ao Dropbox em `src/portal/dropbox.js`.

**Entrar** (`minha-conta.html`): a pessoa escolhe *Sou cliente* ou *Sou fornecedor* e digita o **CPF ou CNPJ**
(fornecedor também: CPF ou CNPJ, porque há fornecedores pessoa física). O site mostra, mascarados, o WhatsApp e o e-mail do cadastro; ela escolhe onde receber o
**código de 6 dígitos** (vale 10 minutos, 5 tentativas, no máximo 3 códigos a cada 15 minutos por documento).
O WhatsApp e o e-mail vêm do cadastro da SAL: CRM primeiro, depois a solicitação mais recente (fornecedor: cadastro de fornecedor).
Para mudar o contato, a equipe atualiza o cadastro. O e-mail só aparece como opção quando o envio está configurado em
*Solicitações › Ajustes › E-mail para os códigos* (SMTP; senha guardada cifrada).
Quem quiser cria uma **senha** em *Minha conta* (mínimo 8 caracteres, letras e números; guardada com scrypt) e passa a poder
entrar com CPF/CNPJ + senha. A sessão dura 30 dias neste navegador (token aleatório; no banco só o hash).

**Quem entra**: cliente com solicitação pelo site com aquele CPF/CNPJ ou cadastrado no CRM com ele; fornecedor com
cadastro por aquele CPF/CNPJ. Fornecedor **bloqueado** não entra. Ninguém cria conta "do nada". Por isso o campo
*CPF ou CNPJ* é obrigatório nos formulários do cliente. Contas antigas (criadas só com o WhatsApp) são adotadas ao entrar com o documento.
A equipe pode **bloquear/liberar** o acesso no detalhe da solicitação ou do fornecedor.

**Meus pedidos**: todas as solicitações daquele CPF/CNPJ (e do WhatsApp do cadastro) (inclusive as feitas antes, sem login), com aviso de
"nova resposta da equipe"; abre, responde e baixa anexos sem precisar da chave. Logado, os formulários do site já vêm preenchidos.

**Documentos (Dropbox)**: usa o Dropbox ligado em *Ajustes › Backup*. Cada cliente (conta) e cada fornecedor (empresa) tem uma pasta:

```
/Portal SAL/Clientes/<Nome> - CPF final <4 últimos dígitos> #<nº>/
    Enviados pelo cliente/      ← o que ele envia pelo site
    Documentos da SAL/          ← a equipe põe aqui o que ele deve receber
/Portal SAL/Fornecedores/<Razão social> - CNPJ <número>/
    Enviados pelo fornecedor/
    Documentos da SAL/
```

Pelo site a pessoa **lista, baixa e envia** (foto, PDF, Word, Excel, XML, TXT; até 10 arquivos de 25 MB por vez).
**Não existe** como apagar, renomear ou sobrescrever: o envio é sempre "adicionar" (nome repetido vira `nome (1).pdf`),
o download só aceita arquivos de dentro da própria pasta e o módulo do Dropbox não tem função de apagar.
A equipe trabalha direto no Dropbox (organiza e apaga quando precisar) e recebe aviso no celular quando chega documento.
A pasta é criada quando a pessoa entra a primeira vez, ou antes, pelo botão **📁 Criar pasta agora** no painel.
Envios e downloads ficam registrados (`portal_doc_log`).

**Ajustes** (aba Solicitações › Ajustes, administrador): ligar/desligar o login, ligar/desligar a pasta, pasta-raiz no Dropbox
e botão **Testar Dropbox** (cria a pasta-raiz, grava um LEIA-ME e gera um link: confere as três permissões).
O app do Dropbox precisa das permissões `files.metadata.read`, `files.content.read` e `files.content.write`
(dropbox.com/developers › app › Permissions). Se faltar alguma, marque, salve e reconecte o Dropbox em Ajustes › Backup.

### Contatos confirmados, pedido de acesso e aviso de entrada

- **Contatos da planilha antiga** (importação) ficam em `portal_untrusted_contacts` e **não recebem código** até serem confirmados:
  a pessoa já mandou mensagem à SAL por esse WhatsApp, usou esse WhatsApp/e-mail numa solicitação do site, ou o administrador
  liberou um pedido de acesso. Os demais contatos (cadastrados pela equipe, conversas, solicitações) valem como antes.
- **Pedido de acesso** (`src/portal/acesso.js`): quem tem cadastro mas não tem contato confirmado (ou o contato mudou) clica em
  *Pedir liberação do acesso*, informa nome, WhatsApp (e e-mail, opcional) e, se quiser, até 3 fotos/PDF do documento
  ("com o documento a liberação é mais rápida"). Um código vai para o WhatsApp informado (prova que o número é da pessoa).
  O pedido aparece para os **administradores** em *Solicitações › 🔑 Acessos* (aviso no celular), com o cadastro ao lado do informado.
  **Liberar**: o contato novo passa a valer no CRM (ou no cadastro do fornecedor; quem só tinha solicitações vira cliente no CRM),
  o anterior fica nas observações, e a pessoa recebe "acesso liberado". **Recusar**: a pessoa recebe o motivo.
  As fotos ficam cifradas no servidor e são apagadas 180 dias depois da decisão.
- **Pré-cadastro** (na própria tela de entrar): quem ainda não tem cadastro clica em *Fazer pré-cadastro* (ou digita um CPF/CNPJ
  que não existe e cai direto nele). Informa CPF/CNPJ, nome, WhatsApp, e-mail (opcional) e, se for fornecedor, o que fornece;
  marca a autorização LGPD. Um código vai para o WhatsApp; confirmado, o cadastro é criado e a pessoa **já entra**:
  cliente vira **lead** no CRM (origem `portal`); fornecedor fica **em análise** em *🤝 Fornecedores* para Compras aprovar.
  A equipe recebe aviso (tempo real e celular). Não passa pela fila de *Acessos*: o documento não tinha nada registrado.
  Usa a tabela `portal_access_requests` com `kind = 'precadastro'` (migração 028).
- **Aviso de entrada**: a cada login, aviso no WhatsApp/e-mail confirmados do cadastro, menos o canal que acabou de receber o código
  ("se não foi você, responda"). Com senha, nos dois.

### Pastas da empresa (7-CLIENTES e 5-FORNECEDORES)

Em *Solicitações › Ajustes › Pastas da empresa no Dropbox* o administrador liga um **segundo app do Dropbox**, com acesso
*Full Dropbox* (o do backup é só da pasta do app e continua igual). Com ele ligado (modo `empresa` em `src/portal/dropbox.js`):

- O portal usa as pastas que a equipe já usa: `docs_root_clientes` (padrão `/3-DEPARTAMENTOS/3-COMERCIAL/7-CLIENTES`) e
  `docs_root_fornecedores` (padrão `/3-departamentos/2-frota/1-COMPRAS/5-FORNECEDORES`). Times do Dropbox: a raiz do time
  (`root_namespace_id`) é guardada ao conectar e vai no cabeçalho `Dropbox-API-Path-Root`.
- A pasta de cada um é a que **começa com o CPF/CNPJ** (só números), ex.: `12345678000190 - EMPRESA LTDA` (a lista de pastas fica
  10 minutos em memória). Se não houver, o ZapDesk cria `CPF/CNPJ - NOME`. Dentro, cria `Enviados pelo cliente|fornecedor` e
  `Documentos da SAL`. O código da pasta (`dropbox_folder_id`) é guardado: se a equipe renomear ou mover a pasta, o portal a reacha.
- **Nada fora dessas duas pastas** é lido ou gravado (`DROPBOX_FORA_DA_PASTA`), e continua sem função de apagar.
- `docs_show`: `portal` (padrão) mostra ao cliente só as duas subpastas do portal; `tudo` mostra a pasta inteira (arquivos internos da equipe também).
- *Testar Dropbox* só lê: conta as pastas de cada raiz e quantas já têm CPF/CNPJ no nome.
- Desconectar volta a usar o Dropbox do backup (`/Portal SAL`); nenhum arquivo é apagado.

### Importar cadastros do sistema de locação

Em *Ajustes › Importar cadastros*: envie a listagem de **Clientes** ou **Fornecedores** exportada em .xlsx (leitor próprio, sem
dependências: `src/core/xlsx.js`; regras em `src/portal/importar.js`). As colunas são achadas pelo nome do cabeçalho.
Só entram linhas com nome e CPF/CNPJ válido (zero da frente perdido pelo Excel é recolocado). Celular vira WhatsApp; fixo vai para as
observações. São ignorados: telefones/e-mails repetidos em mais de 5 linhas (números da própria SAL, `5565…0000`), e-mails do tipo
`atualizaremail@…`/`naotem` e os dos domínios da SAL. Clientes entram no CRM como `cliente` (origem `importado`); fornecedores
como `aprovado`. Quem já existe **só ganha os dados que faltam**; nada é apagado nem sobrescrito; anonimizado (LGPD) não volta.
Pode importar de novo quando quiser (atualizações mensais, por exemplo). Fica registrado no histórico (`portal.importacao_*`).

**LGPD**: anonimizar o cliente no CRM desliga o acesso, apaga nome/WhatsApp/e-mail/senha da conta e encerra as sessões.
A pasta no Dropbox fica registrada no histórico para a equipe apagar lá, se for o caso.

## API

Pública (`/portal/api`): `GET /types`, `POST /requests` (multipart com `files`), `POST /track` (`protocol`, `key`),
`POST /reply` (`protocol`, `key`, `text`, `files`), `GET /file/:id?p=&k=`.

Login (`/portal/api`): `POST /login/start` (`audience`, `doc`) → opções `whatsapp`/`email` mascaradas, `POST /login/code` (`audience`, `doc`, `channel`),
`POST /login/verify` (`audience`, `doc`, `code`), `POST /login/password` (`audience`, `doc`, `password`), `POST /logout`. Com `Authorization: Bearer <token>`:
`GET /me`, `GET /me/requests/:protocol`, `POST /me/requests/:protocol/reply`, `GET /me/file/:id?p=`,
`POST /me/password` (`password`, `current`), `POST /me/password/remove`, `GET /me/docs`, `POST /me/docs` (multipart `files`),
`POST /me/docs/link` (`id`) → link temporário do Dropbox.
Pré-cadastro: `POST /signup/start` (`audience`, `doc`, `name`, `phone`, `email`, `note`, `consent`) → `token`, `POST /signup/verify` (`token`, `code`) → sessão.
Pedido de acesso: `POST /access/start` (`audience`, `doc`, `name`, `phone`, `email`, `channel`) → `token`, `POST /access/verify` (multipart: `token`, `code`, `files`).

### Solicitação aberta pela equipe
Botão **➕ Abrir solicitação para cliente ou fornecedor** (aba 📋 Solicitações) e **📥 Solicitação** dentro da conversa do WhatsApp
(já vem com nome, telefone, e-mail, CPF/CNPJ e placa da ficha). Quem tem `solicitacoes.atender` escolhe cliente ou fornecedor e o tipo;
os campos são os mesmos do site (`GET /api/portal/forms`), com três diferenças: fornecedor pode ter CPF, e-mail e "pessoa de contato"
são opcionais, e não há aceite de uso de dados (fica sem `consent_at`, com `page = 'equipe'`). **🔎 Buscar cadastro** (`GET /api/portal/lookup`)
preenche nome, WhatsApp e e-mail pelo CPF/CNPJ. Opções: ficar como responsável (situação "em andamento") e mandar protocolo e chave
no WhatsApp do cliente; sem o aviso, a chave aparece para a equipe repassar. Fornecedor já cadastrado só é vinculado (não sobrescreve
o cadastro); "Quero ser fornecedor" de quem não tem cadastro cria o fornecedor em análise. `POST /api/portal/requests` (multipart).

Equipe (`/api/portal`, com login): `GET /meta`, `GET /summary`, `GET /requests`, `GET|PUT /requests/:id`,
`POST /requests/:id/messages` (multipart: `text`, `internal`, `status`, `files`), `POST /requests/:id/link-customer`,
`POST /requests/:id/new-key`, `POST /requests/:id/folder`, `GET /files/:id`, `GET /suppliers`, `GET|PUT /suppliers/:id`,
`POST /suppliers/:id/folder`, `PUT /accounts/:id` (`active`), `POST /docs/test`, `PUT /settings`,
`GET /access?status=`, `GET /access/:id/file/:n`, `POST /access/:id/approve`, `POST /access/:id/reject` (`reason`), `POST /dbx/start` (`app_key`) → `url`, `POST /dbx/finish` (`code`), `POST /dbx/disconnect`, `POST /import` (multipart `kind`, `file`).

Testes: `test/portal.test.js`, `test/portal-login.test.js` e `test/portal-empresa.test.js`.

## Auditoria final (frente 151, 21/12/2026)

- O `portal.js` do site não usa mais `alert`/`confirm`/`prompt` do navegador: erros aparecem num aviso do próprio site
  (`.site-aviso`, some sozinho em 6 s), a confirmação de "Liberar acesso" do motorista é uma caixa do site e, se o
  navegador não deixar copiar o Pix, o código aparece numa caixa com o texto selecionado (`.site-dlg`).
- No celular, a situação longa da reserva/locação ("Aprovado — o pagamento será liberado pela equipe") quebra linha em
  vez de passar da borda do cartão.
- Versões de cache das páginas: `site.css?v=20261221a` e `portal.js?v=20261221a`. **O site precisa ser republicado**
  na hospedagem para a correção chegar aos clientes.
- Testes: `test/151-site-paginas.test.js` (páginas, sem script inline, sem diálogo nativo; pulado sem a pasta do site)
  e `test/151-auditoria-comercial.test.js` (Minha conta: cada cliente vê só os próprios pedidos e contratos;
  isolamento entre empresas e permissões do Comercial/CRM/Contratos/Licitações/Marketing pelo servidor de verdade).
