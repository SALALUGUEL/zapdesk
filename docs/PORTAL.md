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
| `minha-conta.html` (Minha conta) | clientes e fornecedores | Entrar com o WhatsApp → **Meus pedidos**, **Documentos** (pasta no Dropbox) e **Minha conta** (senha opcional) |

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

## Fase B: Minha conta (login) e pasta de documentos no Dropbox

Regras em `src/portal/accounts.js`; chamadas ao Dropbox em `src/portal/dropbox.js`.

**Entrar** (`minha-conta.html`): a pessoa escolhe *Sou cliente* ou *Sou fornecedor*, digita o WhatsApp e recebe um
**código de 6 dígitos** pelo WhatsApp da SAL (vale 10 minutos, 5 tentativas, no máximo 3 códigos a cada 15 minutos por número).
Quem quiser cria uma **senha** em *Minha conta* (mínimo 8 caracteres, letras e números; guardada com scrypt) e passa a poder
entrar com WhatsApp + senha. A sessão dura 30 dias neste navegador (token aleatório; no banco só o hash).

**Quem entra**: cliente que já abriu solicitação pelo site com aquele WhatsApp ou que está no CRM com ele; fornecedor com
cadastro (pelo CNPJ) com aquele WhatsApp. Fornecedor **bloqueado** não entra. Ninguém cria conta "do nada".
A equipe pode **bloquear/liberar** o acesso no detalhe da solicitação ou do fornecedor.

**Meus pedidos**: todas as solicitações daquele WhatsApp (inclusive as feitas antes, sem login), com aviso de
"nova resposta da equipe"; abre, responde e baixa anexos sem precisar da chave. Logado, os formulários do site já vêm preenchidos.

**Documentos (Dropbox)**: usa o Dropbox ligado em *Ajustes › Backup*. Cada cliente (conta) e cada fornecedor (empresa) tem uma pasta:

```
/Portal SAL/Clientes/<Nome> - <4 últimos dígitos do WhatsApp> #<nº>/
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

**LGPD**: anonimizar o cliente no CRM desliga o acesso, apaga nome/WhatsApp/e-mail/senha da conta e encerra as sessões.
A pasta no Dropbox fica registrada no histórico para a equipe apagar lá, se for o caso.

## API

Pública (`/portal/api`): `GET /types`, `POST /requests` (multipart com `files`), `POST /track` (`protocol`, `key`),
`POST /reply` (`protocol`, `key`, `text`, `files`), `GET /file/:id?p=&k=`.

Login (`/portal/api`): `POST /login/code` (`audience`, `phone`), `POST /login/verify` (`audience`, `phone`, `code`),
`POST /login/password` (`audience`, `phone`, `password`), `POST /logout`. Com `Authorization: Bearer <token>`:
`GET /me`, `GET /me/requests/:protocol`, `POST /me/requests/:protocol/reply`, `GET /me/file/:id?p=`,
`POST /me/password` (`password`, `current`), `POST /me/password/remove`, `GET /me/docs`, `POST /me/docs` (multipart `files`),
`POST /me/docs/link` (`id`) → link temporário do Dropbox.

Equipe (`/api/portal`, com login): `GET /meta`, `GET /summary`, `GET /requests`, `GET|PUT /requests/:id`,
`POST /requests/:id/messages` (multipart: `text`, `internal`, `status`, `files`), `POST /requests/:id/link-customer`,
`POST /requests/:id/new-key`, `POST /requests/:id/folder`, `GET /files/:id`, `GET /suppliers`, `GET|PUT /suppliers/:id`,
`POST /suppliers/:id/folder`, `PUT /accounts/:id` (`active`), `POST /docs/test`, `PUT /settings`.

Testes: `test/portal.test.js` e `test/portal-login.test.js`.
