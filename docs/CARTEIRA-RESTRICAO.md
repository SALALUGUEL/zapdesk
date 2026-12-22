# Restrição por carteira de vendedor (frentes 196 e 197)

Origem: decisão do dono de 22/12/2026 (`docs/DECISOES-2026-12-21.md` § 9 item 6 e § 11): "quem só enxerga a própria
carteira **não vê nem altera** esses dados de cliente de outra carteira; vale também para os dados de origem da
migração". A frente 196 criou a regra (**desligada por padrão**) e aplicou o "não altera"; a frente 197 aplicou o
"não vê" (P-196a, P-180f) e tirou da ficha os botões de alteração de quem é restrito (P-196c).

Arquivos: `src/crm/carteira-197.js` (núcleo da regra e funções de leitura, sem migração), `src/crm/carteira-196.js`
(migração `196_carteira_restricao` — só acrescenta a tabela `crm_carteira_restritos` —, configuração, marcas e a recusa
de alteração), `public/carteira-196.js`. Testes: `test/196-carteira-restricao.test.js` (alcance "vê, mas não altera") e
`test/197-carteira-leitura.test.js` (alcance "não vê nem altera"), os dois com servidor de verdade, por HTTP.

## A regra

1. **Opção da empresa, desligada por padrão.** Fica em `company_settings` (`crm_carteira_restricao` = `1`). Só o
   **administrador** liga ou desliga. Enquanto estiver desligada, nada muda em lugar nenhum.
2. **Marca por pessoa.** O administrador ou quem tem a permissão `crm.carteira` (transferir carteira) marca quem é
   "restrito à própria carteira" (tabela `crm_carteira_restritos`, por empresa). A marca pode ser feita com a regra
   desligada; só passa a valer quando a regra for ligada.
3. **Alcance da regra ligada** (`company_settings`, `crm_carteira_esconde`; só o administrador muda):
   - **"Não vê nem altera" — o padrão** (`1`, ou a chave ausente): a pessoa restrita **não vê** cliente cujo
     **Responsável** (`customers.owner_id`, a carteira da frente 174) é outra pessoa. O cliente some das listas, das
     buscas, dos seletores, das exportações e dos relatórios de clientes; a ficha e tudo o que fica debaixo dela
     respondem **404**, igual a cliente que não existe. Como não vê, também não altera.
   - **"Vê, mas não altera"** (`0`): a regra da 196 — a pessoa continua vendo todos os clientes, mas só altera os da
     própria carteira (ficha, Tarifa Acordo e taxa administrativa). Na ficha aparece o selo e somem os botões de
     alteração.
4. **O que não muda, nos dois alcances:**
   - cliente **sem responsável**: visível e alterável por quem tem a permissão, como sempre;
   - **administrador**, quem tem `crm.carteira` (gerência) e quem **não está marcado**: seguem como hoje — marcar uma
     dessas pessoas não as restringe;
   - as travas que já existiam (permissões de cada módulo, escopo de unidade, alçada de desconto, cliente anonimizado)
     continuam valendo antes e depois desta regra. **Carteira e escopo de unidade valem juntos**: um nunca amplia o
     outro (a reserva de outra unidade continua 404 mesmo sendo de cliente da pessoa; a reserva da unidade dela de
     cliente de outra carteira aparece, mas a ficha do cliente não abre);
   - **criar cliente novo** continua permitido;
   - o **Lion**, o portal do cliente, o site e as rotinas: a regra só vale para pessoa logada (`actor.type === 'user'`).
     O Lion atende o próprio cliente pelo WhatsApp e acha o cadastro dele seja de que carteira for.
5. **Empresas:** a opção, o alcance e as marcas são por empresa; ligar numa empresa não liga em outra.
6. **Auditoria:** `crm.carteira_restricao_ligada` / `_desligada`, `crm.carteira_leitura_escondida` / `_liberada` (troca
   do alcance), `crm.carteira_restrito_marcado` / `_desmarcado` e `crm.carteira_recusa` (cada recusa 403, com o cliente,
   o que se tentou e de quem é a carteira). O 404 da leitura escondida não gera auditoria (é igual a "não existe").

## Fronteira do balcão (alcance "não vê nem altera")

A regra esconde o **cadastro** do cliente de outra carteira, não o que a locadora já tem em andamento com ele.

| Situação | O que acontece para quem é restrito |
|---|---|
| Reserva, contrato, locação, fechamento, fatura, cobrança, vistoria, sinistro, multa, processo e solicitação do portal que **já existem** | Continuam visíveis a quem tem a permissão do módulo e mostram o **nome do cliente** (e os dados gravados no próprio registro), como hoje. O balcão entrega, recebe, fecha e cobra normalmente. |
| Abrir a **ficha** do cliente a partir desses registros, 360º, documentos, dados pessoais completos | **404** "Cliente não encontrado — ou é de outra carteira". |
| **Pedido novo** para cliente de outra carteira: reserva nova (por CPF/CNPJ, pelo WhatsApp já ligado ao cadastro ou pelo cliente escolhido), lista de espera e a conversão dela, contrato de balcão, incluir o cliente como parte de uma reserva, reserva gerada de contrato público | **403** `CARTEIRA_DE_OUTRO`: "Este cliente é da carteira de Fulano. Você está restrito(a) à própria carteira e não pode … Peça a Fulano ou à gerência." Vai para a auditoria. |
| **Trocar o cliente de uma reserva que já existe** (frente 199, P-197b): `PUT /api/lion/reservations/:id` com CPF/CNPJ, WhatsApp ou código de cliente diferente do que a reserva tem | Se o cliente de destino é de outra carteira: **403** `CARTEIRA_DE_OUTRO` ("… não pode apontar esta reserva para ele") + auditoria `crm.carteira_recusa`. Só o campo que **mudou** é conferido: salvar de novo a reserva em andamento de um cliente de outra carteira (mesmo CPF, mesmo telefone, com ou sem o 55) continua passando. |
| **Ligar** um cliente de outra carteira a um registro (frente 199, P-197c): sinistro, chamado da Assistência 24h, carro reservado para cliente, contrato master do Fleet (titular, pessoas, grupo de faturamento), indicação de marketing | **403** `CARTEIRA_DE_OUTRO` dizendo de quem é + auditoria. O que já estava ligado continua (regravar com o mesmo cliente não é vínculo novo). Tabela das rotas abaixo. |
| Conversa do WhatsApp do cliente de outra carteira | A pessoa atende a conversa normalmente. **Abrir no CRM** e **guardar documento na ficha** a partir da conversa são recusados (403, dizendo de quem é a carteira). |
| Cadastrar de novo o CPF/CNPJ, o telefone ou o e-mail de um cliente de outra carteira | Recusado como duplicado, dizendo só de quem é a carteira (sem o nome do cadastro). |
| Renovação e prorrogação de locação que já existe | Não mudam (é o que já está em andamento). |

Por que 403 com o nome do dono nesses casos e 404 na ficha: no pedido novo e na conversa a pessoa **já tem** o cliente na
frente dela (o CPF digitado, a conversa aberta) e precisa saber a quem pedir; na ficha, na lista e na busca ela não deve
nem saber que o cadastro existe.

Para o balcão atender um cliente de outra carteira que chega sem reserva, há três caminhos, todos da gerência: outra
pessoa (não restrita) abre o pedido; a gerência transfere o cliente (📇 Clientes › 💼 Carteira de vendedores ›
Transferir); ou o administrador troca o alcance para "vê, mas não altera", em que o balcão volta a abrir pedido para
qualquer cliente.

## Varredura das rotas que devolvem dados de cliente (197)

"Aplica" = no alcance "não vê nem altera" a pessoa restrita não recebe cliente de outra carteira por essa rota.

| Rota | Aplica? | Como / por quê |
|---|---|---|
| `GET /api/crm/customers` (lista, busca e seletor de cliente dos outros módulos) | sim | filtro pelo responsável |
| `GET /api/busca` (busca global da tela inicial) — grupo Clientes | sim | filtro pelo responsável |
| `GET /api/busca` — grupos Contratos, Faturas, Conversas | não | registros que já existem (fronteira do balcão) |
| `GET/PUT/POST /api/crm/customers/:id` e tudo debaixo (ficha, `/360`, `/relacionamento`, `/classificacao`, `/documents`, `/notes`, `/drivers`, `/nps`, `/restricoes`, `/merge`, `/request-docs`, `/anonymize`, `/lgpd-report`) | sim | 404 no roteador, antes de qualquer função |
| `POST /api/crm/customers` com CPF/telefone/e-mail de cliente de outra carteira | sim | duplicado sem o nome do cadastro |
| `GET /api/crm/documents/:id/file`, `POST …/review`, `…/delete-file`, `…/extract` (LION DOCS) | sim | 404 pelo cliente do documento |
| `POST /api/crm/from-chat` (abrir no CRM pela conversa) | sim | 403 dizendo de quem é a carteira |
| `GET /api/crm/pipeline`, `POST/PUT /api/crm/opportunities` | sim | oportunidade de cliente escondido não aparece / 404 |
| `GET /api/crm/reminders`, `POST /api/crm/reminders` | sim | o lembrete é da pessoa e fica; o cliente escondido sai dele; lembrete novo = 404 |
| `POST /api/crm/segmentos/previa`, `GET /api/crm/segmentos/:id/clientes` e `…/clientes.csv` | sim | filtro pelo responsável; a contagem guardada do segmento continua a da empresa |
| `GET /api/crm/relacionamento/restricoes`, `/nps`, `/duplicados`, `/mesclagens` | sim | filtro pelo responsável |
| `GET /api/crm/pessoas/clientes/:id` e alterações (situação, crédito, categorias, gerar condutor/fornecedor) | sim | 404 no roteador |
| `GET /api/crm/pessoas/condutores`, `…/condutores/:id`, endereços e contatos | sim | condutor, endereço e contato de cliente escondido não aparecem / 404 |
| `GET /api/crm-174/carteira` (carteira de vendedores) e `/carteira/historico` | sim | só a própria linha e a dos sem responsável |
| `GET/POST /api/crm-174/condutores/:kind/:id/anexos`, `/anexos/:id/arquivo` | sim | 404 pelo cliente do condutor |
| `GET /api/crm-196/carteira/clientes/:id/acesso` (selo) | sim | 404 |
| `GET /api/rent/rac/acordos`, `POST/PUT …/acordos`, `…/desativar` (Tarifa Acordo) | sim | filtro / 404 |
| `GET/PUT /api/rent/rac/clientes/:id/taxa-administrativa` | sim | 404 no roteador |
| `POST /api/rent/rac/balcao`, `POST /api/rent/rac/reservas/:id/partes` | sim | 403 (pedido novo) |
| `POST /api/lion/reservations`, `POST /api/rent/espera`, `…/espera/:id/converter`, `POST /api/licitacoes/contratos/:id/reserva` | sim | 403 (pedido novo) |
| `GET /api/lion/reservations` e detalhe, contratos, locações, fechamento, faturas, cobranças, vistorias, sinistros, multas, processos | não | registros que já existem: mostram o nome do cliente (fronteira do balcão) |
| `GET /api/locavia-186/pessoas` e `/pessoas.csv|xlsx|pdf` (Cadastros LOCAVIA › Pessoas: clientes e condutores) | sim | filtro pelo responsável |
| `GET /api/locavia-186/clientes/:id/condutores`, `…/principal`, `POST /api/locavia-186/ocorrencias` com cliente, `…/fornecedores/:id/gerar-cliente` | sim | 404 / 403 |
| `GET /api/locavia-187/relatorios/comparativo-clientes` e `/arquivo` | sim | faturas de CPF/CNPJ de cliente escondido ficam fora |
| `GET /api/locavia-187/…` desempenho por vendedor | não | só totais por vendedor, sem dado de cliente |
| `GET /api/migracao/origem` e `/anexos/:id` (dados de origem na ficha — P-180f) | sim | 404 para cliente, endereço, contato, condutor, análise de crédito e Tarifa Acordo de cliente escondido |
| `/api/migracao/*` (lotes, linhas, conferência, busca nos dados de origem, histórico) | sim | quem é restrito à carteira não usa a migração (403), como já era com o restrito por unidade |
| `GET /api/juridico/buscar?tipo=cliente`, `POST /api/juridico/…/partes` com cliente | sim | filtro / recusa |
| `GET /api/marketing/origens/buscar`, `/origens`, `/consentimentos`, `/consentimentos/:id`, uso de cupom com cliente, código de indicação | sim | filtro / 404 |
| `GET /api/licitacoes/orgaos`, `/por-cliente/:id` | sim | filtro / vazio |
| `GET /api/ged/busca` e vencimentos — fonte "Clientes (LION DOCS)" | sim | filtro; o aviso automático de vencimento dessa fonte não vai para quem é restrito |
| `GET /api/email/cliente/:id` | sim | 404; a conversa de e-mail continua visível sem o vínculo com a ficha |
| `GET/PUT /api/portal/perfis/clientes/:id…` (perfis do portal no cadastro) | sim | 404 no roteador |
| `GET /api/portal/requests/:id` (solicitação que já existe) | parcial | a solicitação continua; os dados do cadastro ligado (telefone, CPF) não vão junto |
| `GET /api/portal/lookup?doc=` (abrir solicitação em nome do cliente) | sim | 403 dizendo de quem é a carteira |
| BI / Relatórios de faturamento por cliente (`src/bi.js`), painel executivo, governança (filas de aprovação), conformidade/LGPD (pedidos do titular, prazo de guarda) | não | são telas de gestão com permissão própria, montadas sobre faturas e registros que já existem; ficam como pendência P-197a para o dono decidir |
| Lion no WhatsApp, portal do cliente, site, rotinas (avisos, cobrança, NPS) | não | não há pessoa logada; falam com o próprio cliente |

## Na tela

- **📇 Clientes › 🗂️ Tabelas e regras** (bloco "Carteira de vendedores") e **📇 Clientes › 💼 Carteira de vendedores**:
  botão **🔒 Restrição por carteira**. A janela mostra se a regra está ligada, o botão **Ligar a regra / Desligar a
  regra** e o **Alcance da regra** (administrador), e a lista de pessoas com a caixa **só a própria carteira**
  (administrador ou quem transfere carteira). Quem não pode marcar vê só a própria situação.
- **Ficha do cliente**, alcance "vê, mas não altera": selo **🔒 Carteira de Fulano — só leitura para você**; somem
  **✏️ Editar**, o cadastro e o Desativar de condutor, **Unir**, **✏️ Dados complementares**, **➕ Endereço**,
  **➕ Contato**, **desativar** de endereço e de contato, **🪪 Gerar condutor**, **Alterar** das categorias,
  **➕ Tarifa Acordo**, **desativar** da Tarifa Acordo e **Alterar** da taxa administrativa. Notas, documentos, situação
  e crédito têm regra própria e continuam.
- Alcance "não vê nem altera": o cliente simplesmente não aparece; ao tentar abrir, a mensagem é "Cliente não encontrado
  — ou é de outra carteira (você está restrito(a) à própria carteira; peça à gerência)".

## API (`/api/crm-196`)

| Rota | Quem | O que faz |
|---|---|---|
| `GET /carteira/restricao` | `crm.ver` | situação da regra (`ligada`, `esconde`, `eu.restrito`, `eu.nao_ve`); a lista de pessoas só vem para quem pode marcar |
| `PUT /carteira/restricao` `{ ligada?, esconder? }` | administrador | liga/desliga e troca o alcance |
| `PUT /carteira/restritos/:userId` `{ restrito }` | administrador ou `crm.carteira` | marca/desmarca |
| `GET /carteira/clientes/:id/acesso` | `crm.ver` | selo da ficha (`pode_alterar`, `carteira_de`) |

Para outro módulo aplicar a regra (`src/crm/carteira-197.js`):

- lista/busca: `sqlCarteira(carteiraDe(cid, actor), 'c.owner_id')` no `WHERE` (ou `sqlCarteiraPorId` / `sqlCarteiraPorDoc`
  quando a tabela só tem o id ou o CPF/CNPJ do cliente);
- registro por id: `exigirVer(cid, actor, customerId)` (404) ou `veCliente(...)` (não lança);
- pedido novo: `conferirPedidoNovo(cid, actor, { customer_id, customer_doc, customer_phone })` ou
  `recusarOutraCarteira(cid, actor, customerId, 'frase')` (403 com o nome do dono);
- alteração no alcance "vê, mas não altera": `conferirCarteira(cid, actor, clienteOuId, 'o que')` (`carteira-196.js`).

## Vínculo de cliente por código nos outros módulos (frente 199 — P-197b e P-197c)

Função comum: `recusarOutraCarteira` (403 nomeado + auditoria) e `conferirTrocaDeCliente` (reserva), em
`src/crm/carteira-197.js`. Só valem com a regra **ligada** e no alcance "não vê nem altera"; desligada, nada muda.

| Rota | Aplicou? | Como / por quê |
|---|---|---|
| `PUT /api/lion/reservations/:id` (trocar o cliente da reserva) | sim | 403 nomeado quando o CPF/CNPJ, o WhatsApp ou o código informado é diferente do que a reserva tem e aponta para cliente de outra carteira. |
| `POST /api/sinistros/sinistros` e `PUT /api/sinistros/sinistros/:id` (`customer_id`, `customer_doc`) | sim | 403 nomeado no vínculo novo (pelo código ou pelo CPF/CNPJ digitado). Sinistro que já está ligado ao cliente continua editável. |
| `PUT /api/frota-patrimonio/sinistros/:id` (`driver_customer_id`: condutor = cliente cadastrado) | sim | 403 nomeado quando o condutor escolhido muda para cliente de outra carteira. |
| `GET /api/sinistros/sinistros/:id` e lista | não | Registro que já existe: mostra o nome do cliente (fronteira do balcão). A ficha continua 404. |
| `POST /api/assistencia/chamados` (`customer_id`) | sim | 403 nomeado. Chamado aberto a partir do portal ou do WhatsApp usa o cliente do próprio pedido (registro existente): não é conferido. |
| `GET /api/assistencia/sugestao?customer_id=` | sim (leitura) | Procurar o carro pelo código de um cliente de outra carteira responde igual a cliente sem carro. Pela placa, pelo contrato ou pelo telefone continua achando (registro em andamento). |
| `POST /api/assistencia/chamados/:id/sinistro` | não | O cliente vem do chamado que já existe (herdado), não é vínculo novo. |
| `POST/PUT /api/frota/veiculos` (`reserved_customer_id`: carro reservado para cliente) | sim | 403 nomeado quando muda para cliente de outra carteira. A tela hoje não tem esse campo; a regra vale para quem grava pela API. |
| `POST /api/fleet-master/masters` (cliente pelo CPF/CNPJ) | sim | Contrato master novo = pedido novo: 403 nomeado. |
| `PUT /api/fleet-master/masters/:id` (trocar o CPF/CNPJ do cliente) | sim | 403 nomeado só quando o documento muda. |
| `POST /api/fleet-master/filhos/pessoas|grupo/:master` e `PUT …/item/:id` | sim | Pessoa (papel) e grupo de faturamento pelo CPF/CNPJ: 403 nomeado no vínculo novo ou na troca do documento. |
| Contratinho (`fm_contracts`) | não se aplica | Não tem cliente próprio: herda o do contrato master; o condutor é texto livre (nome e CPF), sem ligação com o cadastro. |
| Lista e detalhe de contratos master | não | Registro que já existe (fronteira do balcão). |
| `POST /api/marketing/indicacoes` (`referrer_customer_id`, `referred_customer_id`, WhatsApp de quem já é cliente) | sim | 403 nomeado para indicador ou indicado de outra carteira escolhido no cadastro (ou achado pelo WhatsApp). |
| `POST /api/marketing/indicacoes` pelo **código** `IND-XXXXX` | não (de propósito) | O código é trazido pelo indicado, como na captura automática do WhatsApp; recusar tiraria o benefício do indicador. A resposta sai sem o nome do indicador. |
| `GET /api/marketing/indicacoes` | sim (leitura) | A indicação aparece se a pessoa vê o indicador, vê o indicado cadastrado ou foi ela quem registrou; o lado de outra carteira sai como "Cliente de outra carteira" (sem código, telefone ou nome). Ranking sem indicador de outra carteira. |
| `POST /api/marketing/indicacoes/:id/aprovar|decidir` | sim (leitura) | Indicação escondida = 404, igual à que não existe. |
| `POST /api/marketing/indicacoes/codigo` | já era (197) | 404 para cliente de outra carteira. |

Testes: `test/199-carteira-vinculos.test.js`.

## O que ficou de fora (de propósito)

- **BI e relatórios de faturamento por cliente, painel executivo, filas da governança e telas de LGPD/conformidade**:
  não filtram por carteira (ver a última linha "não" da varredura). Pendência P-197a.
- **Registros que já existem** mostram o nome do cliente e os dados gravados neles (telefone e CPF do pedido de reserva,
  por exemplo): é a fronteira do balcão. Esconder isso impediria entregar e receber carro.
- **Situação e análise de crédito** (`credito.analisar`), desbloqueio, consentimento e anonimização LGPD: no alcance
  "vê, mas não altera" continuam fora da carteira (são do financeiro/administrador); no alcance "não vê nem altera"
  ficam debaixo da ficha e somem junto com ela para quem é restrito.
- **Criar cliente já com outro responsável** e **passar um cliente próprio para outra pessoa pela ficha**: continuam
  permitidos (depois disso o cliente deixa de ser da carteira de quem passou e some para ela).
- **Responsável inativo ou fora da empresa**: o cliente continua "da carteira dele" até a gerência transferir a carteira
  (💼 Carteira de vendedores › Transferir).
