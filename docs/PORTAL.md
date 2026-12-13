# Portal do cliente e do fornecedor (Fase A)

Formulários no site **www.aluguenasal.com.br** que caem na aba **📥 Solicitações** do ZapDesk.
Ninguém precisa criar conta: quem envia recebe um **protocolo** (ex.: `SOL-000123`, ou `FOR-000123` para fornecedor)
e uma **chave de acompanhamento** (ex.: `K7P2-QX9M`). Os dois aparecem na tela e chegam pelo WhatsApp.

## Páginas do site

| Página | Para quem | O que tem |
|---|---|---|
| `cliente.html` (Área do cliente) | clientes | Assistência 24h/guincho, avaria/sinistro, manutenção, multa e indicação de condutor, prorrogar/antecipar devolução, 2ª via (boleto, nota, contrato), orçamento de frota PJ, reclamação/elogio/sugestão, pedido LGPD, outro assunto |
| `fornecedores.html` | fornecedores | Cadastro (credenciamento por CNPJ, áreas, cidades, documentos), proposta/orçamento, falar com Compras/financeiro |
| `acompanhar.html` | todos | Protocolo + chave → andamento, mensagens da equipe, anexos e campo para responder |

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

## Fase B (preparada, ainda não feita)

Login do cliente e do fornecedor: código pelo WhatsApp por padrão e senha opcional. A tabela `portal_accounts` e a coluna
`portal_requests.account_id` já existem. Depois: "minhas solicitações", ordens de serviço, cotações e notas do fornecedor.

## API

Pública (`/portal/api`): `GET /types`, `POST /requests` (multipart com `files`), `POST /track` (`protocol`, `key`),
`POST /reply` (`protocol`, `key`, `text`, `files`), `GET /file/:id?p=&k=`.

Equipe (`/api/portal`, com login): `GET /meta`, `GET /summary`, `GET /requests`, `GET|PUT /requests/:id`,
`POST /requests/:id/messages` (multipart: `text`, `internal`, `status`, `files`), `POST /requests/:id/link-customer`,
`POST /requests/:id/new-key`, `GET /files/:id`, `GET /suppliers`, `GET|PUT /suppliers/:id`, `PUT /settings`.

Testes: `test/portal.test.js`.
