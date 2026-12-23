# Inventário de rotas — auditoria de acesso (frente 210)

Gerado por `node scripts/auditoria-rotas.mjs --md <arquivo>` (servidor real, banco temporário, sem rede). Não edite à mão.

Total: **2129** rotas — públicas (sem login): 39; exigem permissão que o atendente padrão não tem: 1527; só login (atendente padrão alcança): 563.

Colunas: resposta sem login · resposta ao atendente padrão · resposta ao administrador · middlewares da rota · permissões conferidas (observadas em tempo de execução ou citadas na função da rota).

| Método | Caminho | Classe | Sem login | Atendente | Admin | Middlewares | Permissões |
|---|---|---|---|---|---|---|---|
| GET | `/webhooks/whatsapp` | publica | 403 | 403 | 403 | — | — |
| GET | `/webhooks/whatsapp/arquivo/:exp/:sig/:name` | publica | 404 | 404 | 404 | — | — |
| POST | `/webhooks/whatsapp` | publica | 503 | 503 | 503 | — | — |
| GET | `/webhooks/meta-social` | publica | 503 | 503 | 503 | — | — |
| POST | `/webhooks/meta-social` | publica | 503 | 503 | 503 | — | — |
| GET | `/webhooks/meta-social/arquivo/:exp/:sig/:name` | publica | 503 | 503 | 503 | — | — |
| POST | `/webhooks/pagamentos/:provider/:empresa` | publica | 404 | 404 | 404 | — | — |
| POST | `/mcp` | publica | 404 | 404 | 404 | — | — |
| GET | `/mcp` | publica | 404 | 404 | 404 | — | — |
| POST | `/api/login` | login | 401 | 401 | — | — | — |
| GET | `/api/accounts` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/accounts/add` | login | 401 | 401 | — | auth | — |
| POST | `/api/accounts/switch` | login | 401 | 404 | — | auth | — |
| POST | `/api/accounts/remove` | login | 401 | 200 | — | auth | — |
| POST | `/api/logout` | publica | 200 | 200 | — | — | — |
| GET | `/api/me` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/chats` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/chats/:id/request` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/requests` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/requests/:id` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/chats/:id/messages` | login | 401 | 404 | 404 | auth | — |
| POST | `/api/chats/:id/messages` | login | 401 | 400 | 400 | auth, multerMiddleware | — |
| POST | `/api/chats/:id/messages/:mid/delete` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/chats/:id/messages/:mid/edit` | login | 401 | 400 | 400 | auth | — |
| PUT | `/api/chats/:id/members` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/chats/:id/messages/:mid/redownload` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/chats/:id/messages/:mid/forward` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/contacts` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/chats/:id/contacts` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/chats/new` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/groups` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/wa-groups/:jid` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/wa-groups/:jid/fix-delivery` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/wa-groups/:jid/invite` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/wa-groups/:jid/participants` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/groups/open` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/chats/:id/ia` | login | 401 | 404 | 404 | auth | — |
| POST | `/api/chats/:id/ia` | login | 401 | 404 | 404 | auth | — |
| POST | `/api/chats/:id/assign` | login | 401 | 404 | 404 | auth | — |
| POST | `/api/chats/:id/close` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/supervisor` | permissao | 401 | 403 | 200 | auth, admin | — |
| PUT | `/api/supervisor` | permissao | 401 | 403 | 200 | auth, admin | — |
| POST | `/api/supervisor/test` | permissao | 401 | 403 | 400 | auth, admin | — |
| POST | `/api/supervisor/summary` | permissao | 401 | 403 | 400 | auth, admin | — |
| GET | `/api/supervisor/tickets` | permissao | 401 | 403 | 200 | auth, admin | — |
| POST | `/api/supervisor/tickets/:id/evaluate` | permissao | 401 | 403 | 400 | auth, admin | — |
| GET | `/api/reports` | permissao | 401 | 403 | 200 | auth, admin | — |
| GET | `/api/reports.csv` | permissao | 401 | 403 | 200 | auth, admin | — |
| GET | `/api/logins` | permissao | 401 | 403 | 200 | auth, admin | — |
| GET | `/api/tags` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/tags` | login | 401 | 400 | 400 | auth | — |
| DELETE | `/api/tags/:id` | permissao | 401 | 403 | 200 | auth, admin | — |
| PATCH | `/api/chats/:id/profile` | login | 401 | 404 | 404 | auth | — |
| PUT | `/api/chats/:id/tags` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/broadcasts` | permissao | 401 | 403 | 200 | auth, admin | — |
| POST | `/api/broadcasts/count` | permissao | 401 | 403 | 200 | auth, admin | — |
| POST | `/api/broadcasts/media` | permissao | 401 | 403 | 400 | auth, admin, multerMiddleware | — |
| POST | `/api/broadcasts` | permissao | 401 | 403 | 400 | auth, admin | — |
| PUT | `/api/broadcasts/:id` | permissao | 401 | 403 | 400 | auth, admin | — |
| POST | `/api/broadcasts/:id/:act` | permissao | 401 | 403 | 400 | auth, admin | — |
| DELETE | `/api/broadcasts/:id` | permissao | 401 | 403 | 400 | auth, admin | — |
| GET | `/api/broadcasts/:id/recipients` | permissao | 401 | 403 | 200 | auth, admin | — |
| POST | `/api/broadcasts/test` | permissao | 401 | 403 | 400 | auth, admin | — |
| GET | `/api/broadcasts/optouts` | permissao | 401 | 403 | 200 | auth, admin | — |
| DELETE | `/api/broadcasts/optouts/:chatId` | permissao | 401 | 403 | 200 | auth, admin | — |
| POST | `/api/payments/webhook/:provider` | publica | 404 | 404 | 404 | — | — |
| GET | `/api/lion/assistente/contexto` | login | 401 | 200 | 200 | auth, pessoa | — |
| GET | `/api/lion/assistente/alertas` | login | 401 | 200 | 200 | auth, pessoa | compras.aprovar, contratos.ver, docs.ver, estoque.ver, financeiro.ver, frota.ver, juridico.ver, manutencao.ver, reservas.ver, sinistros.ver, solicitacoes.ver |
| POST | `/api/lion/assistente/perguntar` | login | 401 | 400 | 400 | auth, pessoa | — |
| GET | `/api/lion/assistente/historico` | login | 401 | 200 | 200 | auth, pessoa | — |
| PUT | `/api/lion/assistente/config` | permissao | 401 | 403 | 200 | auth, pessoa | — |
| GET | `/api/lion/gestao/permissoes` | login | 401 | 200 | 200 | auth, pessoa | lion.faq, lion.faq.revisar |
| GET | `/api/lion/gestao/setores` | permissao | 401 | 403 | 200 | auth, pessoa, admin | — |
| PUT | `/api/lion/gestao/setores/:chave` | permissao | 401 | 403 | 400 | auth, pessoa, admin | — |
| GET | `/api/lion/gestao/faq` | permissao | 401 | 403 | 200 | auth, pessoa | lion.faq |
| POST | `/api/lion/gestao/faq` | permissao | 401 | 403 | 400 | auth, pessoa | lion.faq |
| PUT | `/api/lion/gestao/faq/:id` | permissao | 401 | 403 | 400 | auth, pessoa | lion.faq |
| POST | `/api/lion/gestao/faq/:id/revisar` | permissao | 401 | 403 | 400 | auth, pessoa | lion.faq.revisar |
| POST | `/api/lion/gestao/faq/:id/desativar` | permissao | 401 | 403 | 200 | auth, pessoa | lion.faq |
| GET | `/api/lion/gestao/faq/:id/auditoria` | permissao | 401 | 403 | 200 | auth, pessoa | lion.faq |
| POST | `/api/lion/gestao/feedback/:id` | login | 401 | 404 | 404 | auth, pessoa | — |
| GET | `/api/lion/gestao/indicadores` | permissao | 401 | 403 | 200 | auth, pessoa | — |
| GET | `/api/lion/models/:id/foto` | login | 401 | 404 | 404 | auth | reservas.ver |
| POST | `/api/lion/models/:id/foto` | permissao | 401 | 403 | 400 | auth, <anonymous> | precos.gerenciar |
| DELETE | `/api/lion/models/:id/foto` | permissao | 401 | 403 | 400 | auth | precos.gerenciar |
| GET | `/api/lion/dashboard` | permissao | 401 | 403 | 500 | auth, <anonymous> | painel.ver |
| GET | `/api/lion/catalog` | login | 401 | 200 | 200 | auth, <anonymous> | precos.gerenciar, reservas.ver |
| PUT | `/api/lion/categories/:id` | permissao | 401 | 403 | 200 | auth, <anonymous> | precos.gerenciar |
| POST | `/api/lion/models` | permissao | 401 | 403 | 400 | auth, <anonymous> | precos.gerenciar |
| PUT | `/api/lion/models/:id` | permissao | 401 | 403 | 200 | auth, <anonymous> | precos.gerenciar |
| PUT | `/api/lion/km-prices` | permissao | 401 | 403 | 400 | auth, <anonymous> | precos.gerenciar |
| PUT | `/api/lion/protections/:code` | permissao | 401 | 403 | 404 | auth, <anonymous> | precos.gerenciar |
| PUT | `/api/lion/fees/:code` | permissao | 401 | 403 | 400 | auth, <anonymous> | precos.gerenciar |
| PUT | `/api/lion/settings` | permissao | 401 | 403 | 200 | auth, <anonymous> | precos.gerenciar |
| POST | `/api/lion/quote` | login | 401 | 400 | 400 | auth | reservas.criar |
| GET | `/api/lion/reservations` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.ver |
| POST | `/api/lion/reservations` | login | 401 | 400 | 400 | auth | reservas.criar |
| GET | `/api/lion/reservations/:id` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.ver |
| PUT | `/api/lion/reservations/:id` | login | 401 | 400 | 400 | auth | reservas.criar |
| POST | `/api/lion/reservations/:id/decision` | permissao | 401 | 403 | 400 | auth | reservas.aprovar |
| PUT | `/api/lion/reservations/:id/local` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.criar, reservas.ver |
| POST | `/api/lion/reservations/:id/cancel` | permissao | 401 | 403 | 400 | auth | reservas.aprovar, reservas.criar |
| POST | `/api/lion/reservations/:id/checkout` | permissao | 401 | 403 | 409 | auth | pagamentos.liberar |
| GET | `/api/lion/payments/conciliacao` | permissao | 401 | 403 | 200 | auth, <anonymous> | pagamentos.liberar |
| POST | `/api/lion/payments/:id/conciliar` | permissao | 401 | 403 | 400 | auth | pagamentos.liberar |
| POST | `/api/lion/reservations/:id/send` | login | 401 | 400 | 400 | auth, <anonymous> | reservas.criar |
| GET | `/api/lion/permissions` | login | 401 | 200 | 200 | auth | — |
| PUT | `/api/lion/users/:id/permissions` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/flow/meta` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/flow/:channel` | permissao | 401 | 403 | 400 | auth | — |
| PUT | `/api/flow/:channel/draft` | permissao | 401 | 403 | 400 | auth | — |
| POST | `/api/flow/:channel/publish` | permissao | 401 | 403 | 400 | auth | — |
| POST | `/api/flow/:channel/unpublish` | permissao | 401 | 403 | 400 | auth | — |
| GET | `/api/flow/:channel/versions` | permissao | 401 | 403 | 400 | auth | — |
| POST | `/api/flow/:channel/versions/:id/restore` | permissao | 401 | 403 | 400 | auth | — |
| GET | `/api/flow/:channel/template/:name` | permissao | 401 | 403 | 400 | auth | — |
| POST | `/api/flow/:channel/validate` | permissao | 401 | 403 | 400 | auth | — |
| POST | `/api/flow/:channel/simulate` | permissao | 401 | 403 | 400 | auth | — |
| GET | `/api/crm/pessoas/meta` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| GET | `/api/crm/pessoas/tabelas` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| POST | `/api/crm/pessoas/tabelas` | login | 401 | 400 | 400 | auth | — |
| PUT | `/api/crm/pessoas/tabelas/:id` | login | 401 | 200 | 200 | auth | crm.editar |
| GET | `/api/crm/pessoas/config` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| PUT | `/api/crm/pessoas/config` | permissao | 401 | 403 | 200 | auth | — |
| POST | `/api/crm/pessoas/debitos/verificar` | permissao | 401 | 403 | 200 | auth, <anonymous> | credito.analisar |
| GET | `/api/crm/pessoas/clientes/:id` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| PUT | `/api/crm/pessoas/clientes/:id/situacao` | permissao | 401 | 403 | 400 | auth | credito.analisar |
| POST | `/api/crm/pessoas/clientes/:id/credito` | permissao | 401 | 403 | 400 | auth | credito.analisar |
| PUT | `/api/crm/pessoas/clientes/:id/categorias` | login | 401 | 200 | 200 | auth | crm.editar |
| POST | `/api/crm/pessoas/clientes/:id/gerar-condutor` | login | 401 | 200 | 400 | auth | crm.editar |
| POST | `/api/crm/pessoas/clientes/:id/gerar-fornecedor` | permissao | 401 | 403 | 400 | auth | compras.gerenciar |
| POST | `/api/crm/pessoas/enderecos` | login | 401 | 400 | 400 | auth | crm.editar |
| PUT | `/api/crm/pessoas/enderecos/:id` | login | 401 | 200 | 200 | auth | crm.editar |
| POST | `/api/crm/pessoas/contatos` | login | 401 | 400 | 400 | auth | crm.editar |
| PUT | `/api/crm/pessoas/contatos/:id` | login | 401 | 200 | 200 | auth | crm.editar |
| GET | `/api/crm/pessoas/condutores` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| POST | `/api/crm/pessoas/condutores` | login | 401 | 400 | 400 | auth | crm.editar |
| GET | `/api/crm/pessoas/condutores/:id` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| PUT | `/api/crm/pessoas/condutores/:id` | login | 401 | 400 | 400 | auth | crm.editar |
| POST | `/api/crm/pessoas/condutores/:id/gerar-cliente` | login | 401 | 400 | 400 | auth | crm.editar |
| GET | `/api/crm/meta` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| GET | `/api/crm/customers` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| POST | `/api/crm/customers` | login | 401 | 400 | 400 | auth, <anonymous> | crm.editar |
| GET | `/api/crm/customers/:id` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| GET | `/api/crm/customers/:id/360` | login | 401 | 200 | 200 | auth, <anonymous> | contratos.ver, crm.ver, email.usar, faturamento.ver, financeiro.ver, frota.ver, marketing.ver, reservas.ver, solicitacoes.ver |
| GET | `/api/crm/segmentos/meta` | login | 401 | 200 | 200 | auth, <anonymous> | contratos.ver, crm.editar, crm.ver, faturamento.ver, marketing.ver, relatorios.ver, reservas.ver |
| GET | `/api/crm/segmentos` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| POST | `/api/crm/segmentos/previa` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| POST | `/api/crm/segmentos` | login | 401 | 400 | 400 | auth, <anonymous> | crm.editar |
| PUT | `/api/crm/segmentos/:id` | login | 401 | 200 | 200 | auth, <anonymous> | crm.editar |
| GET | `/api/crm/segmentos/:id/clientes` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| GET | `/api/crm/segmentos/:id/clientes.csv` | permissao | 401 | 403 | 200 | auth, <anonymous> | crm.ver, relatorios.ver |
| GET | `/api/crm/relacionamento/meta` | login | 401 | 200 | 200 | auth | crm.editar, crm.restricao.aprovar, crm.ver |
| PUT | `/api/crm/relacionamento/classificacao` | permissao | 401 | 403 | 200 | auth | — |
| PUT | `/api/crm/relacionamento/fidelidade` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/crm/relacionamento/restricoes` | login | 401 | 200 | 200 | auth | crm.ver |
| POST | `/api/crm/relacionamento/restricoes/:id/decidir` | permissao | 401 | 403 | 400 | auth | crm.restricao.aprovar |
| POST | `/api/crm/relacionamento/restricoes/:id/encerrar` | permissao | 401 | 403 | 400 | auth | crm.restricao.aprovar |
| GET | `/api/crm/relacionamento/nps` | login | 401 | 200 | 200 | auth | crm.ver |
| GET | `/api/crm/relacionamento/duplicados` | login | 401 | 200 | 200 | auth | crm.ver |
| GET | `/api/crm/relacionamento/mesclagens` | login | 401 | 200 | 200 | auth | crm.ver |
| GET | `/api/crm/customers/:id/relacionamento` | login | 401 | 200 | 200 | auth | crm.ver |
| GET | `/api/crm/customers/:id/classificacao` | login | 401 | 200 | 200 | auth | crm.ver |
| POST | `/api/crm/customers/:id/restricoes` | login | 401 | 400 | 400 | auth | crm.editar |
| POST | `/api/crm/customers/:id/nps` | login | 401 | 400 | 400 | auth | crm.editar |
| PUT | `/api/crm/customers/:id` | login | 401 | 400 | 400 | auth, <anonymous> | crm.editar |
| POST | `/api/crm/customers/:id/merge` | login | 401 | 404 | 404 | auth, <anonymous> | crm.editar |
| POST | `/api/crm/customers/:id/anonymize` | login | 401 | 400 | 200 | auth | — |
| GET | `/api/crm/customers/:id/lgpd-report` | permissao | 401 | 403 | 400 | auth | — |
| GET | `/api/crm/lgpd/retention` | permissao | 401 | 403 | 200 | auth | — |
| PUT | `/api/crm/lgpd/retention` | permissao | 401 | 403 | 200 | auth | — |
| POST | `/api/crm/lgpd/retention/preview` | permissao | 401 | 403 | 400 | auth | — |
| POST | `/api/crm/customers/:id/notes` | login | 401 | 400 | 400 | auth, <anonymous> | crm.editar |
| POST | `/api/crm/customers/:id/drivers` | login | 401 | 400 | 400 | auth, <anonymous> | crm.editar |
| PUT | `/api/crm/customers/:id/drivers/:did` | login | 401 | 400 | 400 | auth, <anonymous> | crm.editar |
| POST | `/api/crm/from-chat` | login | 401 | 404 | 404 | auth, <anonymous> | crm.editar |
| POST | `/api/crm/import-chats` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/crm/pipeline` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| POST | `/api/crm/opportunities` | login | 401 | 404 | 404 | auth, <anonymous> | crm.editar |
| PUT | `/api/crm/opportunities/:id` | login | 401 | 200 | 200 | auth, <anonymous> | crm.editar |
| GET | `/api/crm/reminders` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| POST | `/api/crm/reminders` | login | 401 | 400 | 400 | auth, <anonymous> | crm.editar |
| POST | `/api/crm/reminders/:id/done` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| GET | `/api/crm/doc-meta` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/crm/customers/:id/documents` | login | 401 | 400 | 400 | auth, <anonymous> | docs.ver |
| POST | `/api/crm/customers/:id/documents` | login | 401 | 400 | 400 | auth, <anonymous>, <anonymous> | crm.editar |
| POST | `/api/crm/customers/:id/documents/from-message` | login | 401 | 404 | 404 | auth, <anonymous> | crm.editar |
| GET | `/api/crm/documents/:id/file` | login | 401 | 500 | 500 | auth | docs.ver |
| POST | `/api/crm/documents/:id/review` | permissao | 401 | 403 | 400 | auth | docs.validar |
| POST | `/api/crm/documents/:id/delete-file` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/crm/documents/:id/extract` | login | 401 | 400 | 400 | auth, <anonymous> | docs.ver |
| POST | `/api/crm/customers/:id/request-docs` | login | 401 | 400 | 400 | auth, <anonymous> | crm.editar |
| GET | `/api/contracts/meta` | login | 401 | 200 | 200 | auth, <anonymous> | contratos.ver |
| PUT | `/api/contracts/numbering` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/contracts/renewals/:reservationId` | login | 401 | 200 | 200 | auth, <anonymous> | contratos.ver |
| PUT | `/api/contracts/rules` | permissao | 401 | 403 | 200 | auth | — |
| PUT | `/api/contracts/company` | permissao | 401 | 403 | 200 | auth | — |
| PUT | `/api/contracts/template` | permissao | 401 | 403 | 400 | auth | — |
| GET | `/api/contracts/template/:version` | login | 401 | 404 | 404 | auth, <anonymous> | contratos.ver |
| POST | `/api/contracts/template/preview` | login | 401 | 200 | 200 | auth, <anonymous> | contratos.ver |
| GET | `/api/contracts/precheck/:reservationId` | login | 401 | 400 | 400 | auth, <anonymous> | contratos.ver |
| GET | `/api/contracts/emissores` | login | 401 | 200 | 200 | auth, <anonymous> | contratos.ver |
| GET | `/api/contracts` | login | 401 | 200 | 200 | auth, <anonymous> | contratos.ver |
| POST | `/api/contracts` | permissao | 401 | 403 | 404 | auth | contratos.emitir |
| GET | `/api/contracts/vencendo` | login | 401 | 200 | 200 | auth, <anonymous> | contratos.ver |
| GET | `/api/contracts/aditivos/meta` | login | 401 | 200 | 200 | auth, <anonymous> | contratos.ver |
| GET | `/api/contracts/:id` | login | 401 | 200 | 200 | auth, <anonymous> | contratos.ver |
| GET | `/api/contracts/:id/series` | login | 401 | 200 | 200 | auth, <anonymous> | contratos.ver |
| GET | `/api/contracts/:id/print` | login | 401 | 200 | 200 | auth, <anonymous> | contratos.ver |
| POST | `/api/contracts/:id/link` | permissao | 401 | 403 | 400 | auth | contratos.emitir |
| POST | `/api/contracts/:id/send` | permissao | 401 | 403 | 400 | auth | contratos.emitir |
| POST | `/api/contracts/:id/signed` | login | 401 | 400 | 400 | auth, multerMiddleware | — |
| POST | `/api/contracts/:id/cancel` | permissao | 401 | 403 | 400 | auth | contratos.emitir |
| POST | `/api/contracts/:id/renovar` | login | 401 | 400 | 400 | auth | reservas.criar |
| GET | `/api/contracts/:id/aditivos` | login | 401 | 200 | 200 | auth, <anonymous> | contratos.ver |
| POST | `/api/contracts/:id/aditivos` | permissao | 401 | 403 | 400 | auth | contratos.emitir |
| GET | `/api/contracts/:id/aditivos/:aid` | login | 401 | 200 | 200 | auth, <anonymous> | contratos.ver |
| GET | `/api/contracts/:id/aditivos/:aid/print` | login | 401 | 200 | 200 | auth, <anonymous> | contratos.ver |
| POST | `/api/contracts/:id/aditivos/:aid/link` | permissao | 401 | 403 | 400 | auth | contratos.emitir |
| POST | `/api/contracts/:id/aditivos/:aid/send` | permissao | 401 | 403 | 400 | auth | contratos.emitir |
| POST | `/api/contracts/:id/aditivos/:aid/signed` | permissao | 401 | 403 | 400 | auth, multerMiddleware | contratos.emitir |
| POST | `/api/contracts/:id/aditivos/:aid/cancel` | permissao | 401 | 403 | 400 | auth | contratos.emitir |
| GET | `/contrato/:token` | publica | 404 | 404 | 404 | — | — |
| GET | `/aditivo/:token` | publica | 404 | 404 | 404 | — | — |
| POST | `/api/public/aditivos/:token/accept` | publica | 400 | 400 | 400 | — | — |
| POST | `/api/public/contracts/:token/accept` | publica | 400 | 400 | 400 | — | — |
| GET | `/healthz` | publica | 200 | 200 | 200 | — | — |
| GET | `/api/canal-oficial/credenciais` | permissao | 401 | 403 | 200 | auth, admin | — |
| POST | `/api/canal-oficial/credenciais` | permissao | 401 | 403 | 400 | auth, admin | — |
| GET | `/api/mcp/chaves` | permissao | 401 | 403 | 200 | auth, admin | — |
| POST | `/api/mcp/chaves` | permissao | 401 | 403 | 400 | auth, admin | — |
| GET | `/api/mcp/aprovacoes` | permissao | 401 | 403 | 200 | auth, admin | — |
| POST | `/api/mcp/aprovacoes/:id` | permissao | 401 | 403 | 400 | auth, admin | — |
| GET | `/api/canal-oficial` | permissao | 401 | 403 | 200 | auth, admin | — |
| POST | `/api/canal-oficial/verificar` | permissao | 401 | 403 | 200 | auth, admin | — |
| GET | `/api/system/health` | permissao | 401 | 403 | 200 | auth, admin | — |
| GET | `/webchat/api/config` | publica | 200 | 200 | 200 | <anonymous> | — |
| POST | `/webchat/api/start` | publica | 503 | 503 | 503 | — | — |
| POST | `/webchat/api/send` | publica | 503 | 503 | 503 | — | — |
| GET | `/webchat/api/messages` | login | 401 | 401 | 401 | — | — |
| GET | `/webchat/api/media/:id` | login | 401 | 401 | 401 | — | — |
| GET | `/webchat` | publica | 200 | 200 | 200 | — | — |
| GET | `/webchat.js` | publica | 200 | 200 | 200 | — | — |
| GET | `/portal/api/types` | publica | 200 | 200 | 200 | — | — |
| POST | `/portal/api/requests` | publica | 400 | 400 | 400 | <anonymous>, withFiles | — |
| POST | `/portal/api/track` | publica | 404 | 404 | 404 | <anonymous>, keyCheck | — |
| POST | `/portal/api/reply` | publica | 404 | 404 | 404 | withFiles, keyCheck, <anonymous> | — |
| GET | `/portal/api/file/:id` | publica | 404 | 404 | 404 | keyCheck | — |
| POST | `/portal/api/login/start` | publica | 400 | 400 | 400 | fields, <anonymous> | — |
| POST | `/portal/api/login/code` | publica | 400 | 400 | 400 | fields, <anonymous> | — |
| POST | `/portal/api/login/verify` | publica | 400 | 400 | 400 | fields, <anonymous> | — |
| POST | `/portal/api/login/password` | publica | 400 | 400 | 400 | fields, <anonymous> | — |
| POST | `/portal/api/logout` | publica | 200 | 200 | 200 | — | — |
| POST | `/portal/api/access/start` | publica | 400 | 400 | 400 | fields, <anonymous> | — |
| POST | `/portal/api/access/verify` | publica | 400 | 400 | 400 | <anonymous>, <anonymous> | — |
| POST | `/portal/api/signup/start` | publica | 400 | 400 | 400 | fields, <anonymous> | — |
| POST | `/portal/api/signup/verify` | publica | 400 | 400 | 400 | fields, <anonymous> | — |
| GET | `/portal/api/me` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/finance` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/requisicoes` | login | 401 | 401 | 401 | logged | — |
| POST | `/portal/api/me/requisicoes` | login | 401 | 401 | 401 | logged, <anonymous> | — |
| POST | `/portal/api/me/requisicoes/:id/cancelar` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/reservas` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/finance/:id/file` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/requests/:protocol` | login | 401 | 401 | 401 | logged | — |
| POST | `/portal/api/me/requests/:protocol/reply` | login | 401 | 401 | 401 | logged, withFiles, <anonymous> | — |
| GET | `/portal/api/me/file/:id` | login | 401 | 401 | 401 | logged | — |
| POST | `/portal/api/me/password` | login | 401 | 401 | 401 | logged, fields, <anonymous> | — |
| POST | `/portal/api/me/password/remove` | login | 401 | 401 | 401 | logged, fields, <anonymous> | — |
| GET | `/portal/api/me/docs` | login | 401 | 401 | 401 | logged | — |
| POST | `/portal/api/me/docs` | login | 401 | 401 | 401 | logged, <anonymous>, withDocs | — |
| POST | `/portal/api/me/docs/link` | login | 401 | 401 | 401 | logged, fields | — |
| GET | `/portal/api/me/frota` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/frota/contratos` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/frota/faturas` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/frota/faturas/:id/imprimir` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/frota/recibos/:id/imprimir` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/frota/multas` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/frota/pedagios` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/frota/agenda` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/frota/ocorrencias` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/frota/relatorio.csv` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/frota/motoristas` | login | 401 | 401 | 401 | logged | — |
| POST | `/portal/api/me/frota/motoristas` | login | 401 | 401 | 401 | logged, fields | — |
| POST | `/portal/api/me/frota/motoristas/:id` | login | 401 | 401 | 401 | logged, fields | — |
| POST | `/portal/api/me/frota/motoristas/:id/acesso` | login | 401 | 401 | 401 | logged, fields | — |
| POST | `/portal/api/me/frota/motoristas/:id/carro` | login | 401 | 401 | 401 | logged, fields | — |
| POST | `/portal/api/me/frota/motoristas/:id/ativo` | login | 401 | 401 | 401 | logged, fields | — |
| POST | `/portal/api/me/frota/motoristas/:id/cnh` | login | 401 | 401 | 401 | logged, <anonymous>, withCnh | — |
| GET | `/portal/api/me/frota/motoristas/:id/cnh` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/motorista` | login | 401 | 401 | 401 | logged | — |
| POST | `/portal/api/me/motorista/ocorrencia` | login | 401 | 401 | 401 | logged, <anonymous>, withFiles | — |
| POST | `/portal/api/me/motorista/checklist` | login | 401 | 401 | 401 | logged, <anonymous>, withPhotos | — |
| GET | `/portal/api/me/proprietario` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/proprietario/extrato.csv` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/proprietario/repasse` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/proprietario/documentos` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/proprietario/documentos/:id` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/locacoes` | login | 401 | 401 | 401 | logged | — |
| GET | `/portal/api/me/locacoes/:id/contrato` | login | 401 | 401 | 401 | logged | — |
| POST | `/portal/api/me/locacoes/:id/prorrogacao` | login | 401 | 401 | 401 | logged, fields, <anonymous> | — |
| POST | `/portal/api/me/locacoes/:id/avaliar` | login | 401 | 401 | 401 | logged, fields, <anonymous> | — |
| GET | `/api/portal/meta` | login | 401 | 200 | 200 | auth, <anonymous> | fornecedores.aprovar, solicitacoes.atender, solicitacoes.ver |
| GET | `/api/portal/summary` | login | 401 | 200 | 200 | auth, <anonymous> | solicitacoes.ver |
| GET | `/api/portal/access` | permissao | 401 | 403 | 200 | auth, admin | — |
| GET | `/api/portal/access/:id/file/:n` | permissao | 401 | 403 | 500 | auth, admin | — |
| POST | `/api/portal/access/:id/approve` | permissao | 401 | 403 | 409 | auth, admin | — |
| POST | `/api/portal/access/:id/reject` | permissao | 401 | 403 | 409 | auth, admin | — |
| GET | `/api/portal/requests` | login | 401 | 200 | 200 | auth, <anonymous> | solicitacoes.ver |
| GET | `/api/portal/forms` | login | 401 | 200 | 200 | auth, <anonymous> | solicitacoes.atender |
| GET | `/api/portal/lookup` | login | 401 | 200 | 200 | auth, <anonymous> | solicitacoes.atender |
| POST | `/api/portal/requests` | login | 401 | 400 | 400 | auth, <anonymous>, withFiles | solicitacoes.atender |
| GET | `/api/portal/requests/:id` | login | 401 | 200 | 200 | auth, <anonymous> | solicitacoes.ver |
| POST | `/api/portal/requests/:id/folder` | login | 401 | 400 | 400 | auth, <anonymous> | solicitacoes.atender |
| PUT | `/api/portal/requests/:id` | login | 401 | 200 | 200 | auth, <anonymous> | solicitacoes.atender |
| POST | `/api/portal/requests/:id/messages` | login | 401 | 400 | 400 | auth, <anonymous>, withFiles | solicitacoes.atender |
| POST | `/api/portal/requests/:id/link-customer` | login | 401 | 400 | 400 | auth, <anonymous>, <anonymous> | crm.editar, solicitacoes.atender |
| POST | `/api/portal/requests/:id/new-key` | login | 401 | 200 | 200 | auth, <anonymous> | solicitacoes.atender |
| GET | `/api/portal/files/:id` | login | 401 | 404 | 404 | auth, <anonymous> | solicitacoes.ver |
| GET | `/api/portal/suppliers` | login | 401 | 200 | 200 | auth, <anonymous> | solicitacoes.ver |
| GET | `/api/portal/suppliers/:id` | login | 401 | 200 | 200 | auth, <anonymous> | solicitacoes.ver |
| POST | `/api/portal/suppliers/:id/folder` | login | 401 | 400 | 400 | auth, <anonymous> | solicitacoes.atender |
| PUT | `/api/portal/accounts/:id` | login | 401 | 200 | 200 | auth, <anonymous> | solicitacoes.atender |
| GET | `/api/portal/perfis/clientes/:id` | login | 401 | 200 | 200 | auth | crm.ver |
| PUT | `/api/portal/perfis/clientes/:id/:kind` | login | 401 | 400 | 400 | auth | crm.editar |
| PUT | `/api/portal/perfis/clientes/:id/motoristas/:driver` | login | 401 | 404 | 404 | auth | crm.editar |
| GET | `/api/portal/perfis/motoristas/:driver/cnh` | login | 401 | 404 | 404 | auth | crm.ver |
| GET | `/api/portal/proprietario/veiculos/:id` | login | 401 | 200 | 200 | auth | frota.ver |
| PUT | `/api/portal/proprietario/veiculos/:id` | permissao | 401 | 403 | 200 | auth | frota.editar, frota.ver |
| GET | `/api/portal/proprietario/veiculos/:id/repasse` | login | 401 | 200 | 200 | auth | frota.ver |
| PUT | `/api/portal/proprietario/veiculos/:id/repasse` | permissao | 401 | 403 | 200 | auth | frota.editar, frota.ver |
| GET | `/api/portal/proprietario/veiculos/:id/documentos` | login | 401 | 200 | 200 | auth | frota.ver |
| PUT | `/api/portal/proprietario/documentos/:id` | permissao | 401 | 403 | 200 | auth | frota.editar, frota.ver |
| GET | `/api/portal/proprietario/repasse` | permissao | 401 | 403 | 400 | auth | financeiro.ver |
| POST | `/api/portal/docs/test` | permissao | 401 | 403 | 200 | auth, admin, principal | — |
| POST | `/api/portal/dbx/start` | permissao | 401 | 403 | 400 | auth, admin, principal | — |
| POST | `/api/portal/dbx/finish` | permissao | 401 | 403 | 400 | auth, admin, principal | — |
| POST | `/api/portal/dbx/disconnect` | permissao | 401 | 403 | 200 | auth, admin, principal | — |
| POST | `/api/portal/import` | permissao | 401 | 403 | 400 | auth, admin, <anonymous> | — |
| PUT | `/api/portal/suppliers/:id` | login | 401 | 200 | 200 | auth, <anonymous> | fornecedores.aprovar, solicitacoes.atender |
| PUT | `/api/portal/settings` | permissao | 401 | 403 | 200 | auth, admin, principal | — |
| POST | `/api/portal/mail/test` | permissao | 401 | 403 | 200 | auth, admin, principal | — |
| GET | `/api/licitacoes/meta` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.editar, licitacoes.ver |
| GET | `/api/licitacoes/resumo` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.ver |
| GET | `/api/licitacoes/pendencias` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.ver |
| GET | `/api/licitacoes/orgaos` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.editar |
| GET | `/api/licitacoes/por-cliente/:id` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.ver |
| GET | `/api/licitacoes/licitacoes` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.ver |
| POST | `/api/licitacoes/licitacoes` | permissao | 401 | 403 | 400 | auth, <anonymous> | licitacoes.editar |
| GET | `/api/licitacoes/licitacoes/:id` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.ver |
| PUT | `/api/licitacoes/licitacoes/:id` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.editar |
| GET | `/api/licitacoes/contratos` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.ver |
| POST | `/api/licitacoes/contratos` | permissao | 401 | 403 | 400 | auth, <anonymous> | licitacoes.editar |
| GET | `/api/licitacoes/contratos/:id` | permissao | 401 | 403 | 400 | auth, <anonymous> | licitacoes.ver |
| PUT | `/api/licitacoes/contratos/:id` | permissao | 401 | 403 | 400 | auth, <anonymous> | licitacoes.editar |
| GET | `/api/licitacoes/contratos/:id/reserva` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.editar, reservas.criar |
| POST | `/api/licitacoes/contratos/:id/reserva` | permissao | 401 | 403 | 409 | auth, <anonymous> | licitacoes.editar, reservas.criar |
| POST | `/api/licitacoes/contratos/:id/eventos` | permissao | 401 | 403 | 400 | auth, <anonymous> | licitacoes.editar |
| POST | `/api/licitacoes/contratos/:id/notas` | permissao | 401 | 403 | 400 | auth, <anonymous> | licitacoes.editar |
| PUT | `/api/licitacoes/notas/:id` | permissao | 401 | 403 | 404 | auth, <anonymous> | licitacoes.editar |
| GET | `/api/licitacoes/certidoes` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.ver |
| POST | `/api/licitacoes/certidoes` | permissao | 401 | 403 | 400 | auth, <anonymous>, multerMiddleware | licitacoes.editar |
| PUT | `/api/licitacoes/certidoes/:id` | permissao | 401 | 403 | 200 | auth, <anonymous>, multerMiddleware | licitacoes.editar |
| GET | `/api/licitacoes/certidoes/:id/arquivo` | permissao | 401 | 403 | 404 | auth, <anonymous> | licitacoes.ver |
| GET | `/api/licitacoes/calendario` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.ver |
| GET | `/api/licitacoes/calendario.ics` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.ver |
| GET | `/api/licitacoes/licitacoes/:id/prazos-sugeridos` | permissao | 401 | 403 | 400 | auth, <anonymous> | licitacoes.ver |
| GET | `/api/licitacoes/licitacoes/:id/habilitacao` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.ver |
| POST | `/api/licitacoes/licitacoes/:id/habilitacao` | permissao | 401 | 403 | 400 | auth, <anonymous> | licitacoes.editar |
| POST | `/api/licitacoes/licitacoes/:id/habilitacao/padrao` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.editar |
| PUT | `/api/licitacoes/habilitacao/:id` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.editar |
| DELETE | `/api/licitacoes/habilitacao/:id` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.editar |
| GET | `/api/licitacoes/licitacoes/:id/composicao` | permissao | 401 | 403 | 200 | auth, <anonymous> | licitacoes.ver |
| POST | `/api/licitacoes/licitacoes/:id/composicao` | permissao | 401 | 403 | 400 | auth, <anonymous> | licitacoes.editar |
| POST | `/api/licitacoes/licitacoes/:id/composicao/aplicar` | permissao | 401 | 403 | 400 | auth, <anonymous> | licitacoes.editar |
| PUT | `/api/licitacoes/composicao/:id` | permissao | 401 | 403 | 404 | auth, <anonymous> | licitacoes.editar |
| DELETE | `/api/licitacoes/composicao/:id` | permissao | 401 | 403 | 404 | auth, <anonymous> | licitacoes.editar |
| POST | `/api/licitacoes/contratos/:id/empenhos` | permissao | 401 | 403 | 400 | auth, <anonymous> | licitacoes.editar |
| PUT | `/api/licitacoes/empenhos/:id` | permissao | 401 | 403 | 404 | auth, <anonymous> | licitacoes.editar |
| POST | `/api/licitacoes/contratos/:id/medicoes` | permissao | 401 | 403 | 400 | auth, <anonymous> | licitacoes.editar |
| PUT | `/api/licitacoes/medicoes/:id` | permissao | 401 | 403 | 404 | auth, <anonymous> | licitacoes.editar |
| POST | `/api/licitacoes/medicoes/:id/nota` | permissao | 401 | 403 | 404 | auth, <anonymous> | licitacoes.editar |
| GET | `/api/licitacoes/pncp/buscar` | permissao | 401 | 403 | 502 | auth, <anonymous> | licitacoes.ver |
| POST | `/api/licitacoes/pncp/importar` | permissao | 401 | 403 | 400 | auth, <anonymous> | licitacoes.editar |
| GET | `/api/tarefas/meta` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/tarefas/resumo` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/tarefas` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/tarefas` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/tarefas/:id` | login | 401 | 404 | 200 | auth | — |
| PUT | `/api/tarefas/:id` | login | 401 | 404 | 200 | auth | — |
| POST | `/api/tarefas/:id/comentarios` | login | 401 | 404 | 400 | auth | — |
| POST | `/api/tarefas/:id/checklist` | login | 401 | 404 | 400 | auth | — |
| PUT | `/api/tarefas/:id/checklist/:itemId` | login | 401 | 404 | 404 | auth | — |
| DELETE | `/api/tarefas/:id/checklist/:itemId` | login | 401 | 404 | 404 | auth | — |
| POST | `/api/tarefas/:id/anexos` | login | 401 | 404 | 400 | auth, multerMiddleware | — |
| GET | `/api/tarefas/:id/anexos/:fileId` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/empresas/meta` | login | 401 | 200 | 200 | auth | empresas.gerenciar |
| GET | `/api/empresas/escopo` | login | 401 | 200 | 200 | auth | — |
| PUT | `/api/empresas/usuarios/:userId/restrito` | permissao | 401 | 403 | 200 | auth | empresas.gerenciar |
| GET | `/api/empresas` | permissao | 401 | 403 | 200 | auth | empresas.gerenciar |
| POST | `/api/empresas` | permissao | 401 | 403 | 400 | auth | empresas.gerenciar |
| GET | `/api/empresas/documentos/vencendo` | permissao | 401 | 403 | 200 | auth | empresas.gerenciar |
| PUT | `/api/empresas/documentos/:docId` | permissao | 401 | 403 | 404 | auth, multerMiddleware | empresas.gerenciar |
| DELETE | `/api/empresas/documentos/:docId` | permissao | 401 | 403 | 404 | auth | empresas.gerenciar |
| GET | `/api/empresas/documentos/:docId/arquivo` | permissao | 401 | 403 | 404 | auth | empresas.gerenciar |
| GET | `/api/empresas/unidades` | permissao | 401 | 403 | 200 | auth | empresas.gerenciar |
| POST | `/api/empresas/unidades` | permissao | 401 | 403 | 400 | auth | empresas.gerenciar |
| PUT | `/api/empresas/unidades/:unitId` | permissao | 401 | 403 | 200 | auth | empresas.gerenciar |
| PUT | `/api/empresas/unidades/:unitId/usuarios` | permissao | 401 | 403 | 200 | auth | empresas.gerenciar |
| GET | `/api/empresas/:id` | permissao | 401 | 403 | 200 | auth | empresas.gerenciar |
| PUT | `/api/empresas/:id` | permissao | 401 | 403 | 200 | auth | empresas.gerenciar |
| POST | `/api/empresas/:id/regimes` | permissao | 401 | 403 | 400 | auth | empresas.gerenciar |
| DELETE | `/api/empresas/:id/regimes/:regimeId` | permissao | 401 | 403 | 404 | auth | empresas.gerenciar |
| POST | `/api/empresas/:id/socios` | permissao | 401 | 403 | 400 | auth | empresas.gerenciar |
| PUT | `/api/empresas/:id/socios/:partnerId` | permissao | 401 | 403 | 404 | auth | empresas.gerenciar |
| POST | `/api/empresas/:id/documentos` | permissao | 401 | 403 | 400 | auth, multerMiddleware | empresas.gerenciar |
| GET | `/api/faturamento/meta` | permissao | 401 | 403 | 200 | auth | faturamento.emitir, faturamento.ver, financeiro.editar |
| GET | `/api/faturamento/resumo` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| GET | `/api/faturamento/busca` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| GET | `/api/faturamento/numeracao` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| PUT | `/api/faturamento/numeracao/:entityId` | permissao | 401 | 403 | 400 | auth | — |
| GET | `/api/faturamento/faturas` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| POST | `/api/faturamento/faturas` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| GET | `/api/faturamento/faturas/:id` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| GET | `/api/faturamento/faturas/:id/imprimir` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| POST | `/api/faturamento/faturas/:id/cancelar` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/faturas/:id/pagar` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/faturas/:id/estornar-baixa` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/faturas/:id/enviar` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/faturas/:id/links/revogar` | permissao | 401 | 403 | 200 | auth | faturamento.emitir, faturamento.ver |
| GET | `/api/faturamento/publica/:token` | publica | 404 | 404 | 404 | — | — |
| POST | `/api/faturamento/faturas/:id/recibos` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/faturas/:id/notas` | permissao | 401 | 403 | 400 | auth, multerMiddleware | faturamento.emitir |
| POST | `/api/faturamento/notas/:nfId/anular` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| GET | `/api/faturamento/notas/:nfId/arquivo` | permissao | 401 | 403 | 404 | auth | faturamento.ver |
| GET | `/api/faturamento/recibos` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| POST | `/api/faturamento/recibos` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| GET | `/api/faturamento/recibos/:id` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| GET | `/api/faturamento/recibos/:id/imprimir` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| POST | `/api/faturamento/recibos/:id/cancelar` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| GET | `/api/faturamento/completo/meta` | permissao | 401 | 403 | 200 | auth | faturamento.emitir, faturamento.parametros, faturamento.ver, financeiro.editar |
| GET | `/api/faturamento/a-faturar` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| GET | `/api/faturamento/composicao/:origem/:id` | permissao | 401 | 403 | 400 | auth | faturamento.ver |
| POST | `/api/faturamento/lote` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| GET | `/api/faturamento/rascunhos` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| POST | `/api/faturamento/rascunhos` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/rascunhos/origem/:origem/:id` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| GET | `/api/faturamento/rascunhos/:id` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| PUT | `/api/faturamento/rascunhos/:id` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/rascunhos/:id/desconto` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/rascunhos/:id/itens/:itemId/remover` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/rascunhos/:id/descartar` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/rascunhos/:id/emitir` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/rascunhos/:id/medicao` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/rascunhos/:id/medicao/aprovar` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/rascunhos/:id/medicao/reprovar` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| GET | `/api/faturamento/rascunhos/:id/medicao/imprimir` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| GET | `/api/faturamento/parametros/empresa` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| PUT | `/api/faturamento/parametros/empresa` | permissao | 401 | 403 | 200 | auth | faturamento.parametros |
| GET | `/api/faturamento/parametros/clientes` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| GET | `/api/faturamento/parametros/clientes/:doc` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| PUT | `/api/faturamento/parametros/clientes` | permissao | 401 | 403 | 400 | auth | faturamento.parametros |
| GET | `/api/faturamento/feriados` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| POST | `/api/faturamento/feriados` | permissao | 401 | 403 | 400 | auth | empresas.gerenciar |
| POST | `/api/faturamento/feriados/:id/arquivar` | permissao | 401 | 403 | 200 | auth | empresas.gerenciar, faturamento.ver |
| GET | `/api/faturamento/inadimplentes` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| GET | `/api/faturamento/inadimplencia/:doc` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| POST | `/api/faturamento/inadimplencia/desbloquear` | permissao | 401 | 403 | 400 | auth | — |
| POST | `/api/faturamento/inadimplencia/desbloqueios/:id/revogar` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/faturamento/dia-util` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| GET | `/api/faturamento/os-a-preparar` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| GET | `/api/faturamento/os/:id/faturamento` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| PUT | `/api/faturamento/os/:id/faturamento` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/os/:id/liberar` | permissao | 401 | 403 | 400 | auth | faturamento.emitir, faturamento.ver |
| POST | `/api/faturamento/os/:id/desfazer-liberacao` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| GET | `/api/faturamento/multas/:id/faturamento` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| PUT | `/api/faturamento/multas/:id/faturamento` | permissao | 401 | 403 | 200 | auth | faturamento.emitir |
| POST | `/api/faturamento/multas/:id/conta-pagar` | permissao | 401 | 403 | 409 | auth | faturamento.emitir |
| GET | `/api/faturamento/contas-pagar-multas` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| POST | `/api/faturamento/contas-pagar-multas/:id/confirmar` | permissao | 401 | 403 | 400 | auth | financeiro.editar |
| POST | `/api/faturamento/contas-pagar-multas/:id/descartar` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| GET | `/api/faturamento/cobrancas-avulsas` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| POST | `/api/faturamento/cobrancas-avulsas` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/cobrancas-avulsas/:id/cancelar` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/faturas/:id/consolidar` | permissao | 401 | 403 | 400 | auth | faturamento.emitir |
| POST | `/api/faturamento/faturas/:id/desconsolidar` | permissao | 401 | 403 | 200 | auth | faturamento.emitir |
| PUT | `/api/faturamento/faturas/:id/fiscal` | permissao | 401 | 403 | 200 | auth | faturamento.emitir |
| GET | `/api/faturamento/exportar.csv` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| GET | `/api/caixa/meta` | permissao | 401 | 403 | 200 | auth | financeiro.editar, financeiro.ver |
| GET | `/api/caixa/contas` | permissao | 401 | 403 | 200 | auth | financeiro.ver |
| POST | `/api/caixa/contas` | permissao | 401 | 403 | 400 | auth | financeiro.editar |
| GET | `/api/caixa/contas/:id` | permissao | 401 | 403 | 200 | auth | financeiro.ver |
| PUT | `/api/caixa/contas/:id` | permissao | 401 | 403 | 200 | auth | financeiro.editar |
| GET | `/api/caixa/movimentacoes` | permissao | 401 | 403 | 200 | auth | financeiro.ver |
| POST | `/api/caixa/movimentacoes` | permissao | 401 | 403 | 404 | auth | financeiro.editar |
| PUT | `/api/caixa/movimentacoes/:id` | permissao | 401 | 403 | 200 | auth | financeiro.editar |
| POST | `/api/caixa/movimentacoes/:id/estornar` | permissao | 401 | 403 | 400 | auth | financeiro.editar |
| POST | `/api/caixa/transferencias` | permissao | 401 | 403 | 404 | auth | financeiro.editar |
| POST | `/api/caixa/baixar/:entryId` | permissao | 401 | 403 | 400 | auth | financeiro.editar |
| GET | `/api/caixa/categorias` | permissao | 401 | 403 | 200 | auth | financeiro.ver |
| POST | `/api/caixa/categorias` | permissao | 401 | 403 | 400 | auth | financeiro.editar |
| PUT | `/api/caixa/categorias/:id` | permissao | 401 | 403 | 200 | auth | financeiro.editar |
| POST | `/api/caixa/contas/:id/extrato` | login | 401 | 400 | 400 | auth, multerMiddleware | — |
| GET | `/api/caixa/extrato` | permissao | 401 | 403 | 200 | auth | financeiro.ver |
| POST | `/api/caixa/extrato/:id/conciliar` | permissao | 401 | 403 | 400 | auth | financeiro.editar |
| POST | `/api/caixa/extrato/:id/ignorar` | permissao | 401 | 403 | 400 | auth | financeiro.editar |
| POST | `/api/caixa/extrato/:id/desfazer` | permissao | 401 | 403 | 200 | auth | financeiro.editar |
| GET | `/api/caixa/fluxo` | permissao | 401 | 403 | 200 | auth | financeiro.ver |
| GET | `/api/cobranca/meta` | permissao | 401 | 403 | 200 | auth, <anonymous> | financeiro.editar, financeiro.negociar, financeiro.ver |
| GET | `/api/cobranca/aging` | permissao | 401 | 403 | 200 | auth, <anonymous> | financeiro.ver |
| GET | `/api/cobranca/aging.csv` | permissao | 401 | 403 | 200 | auth, <anonymous> | financeiro.ver |
| GET | `/api/cobranca/encargos` | permissao | 401 | 403 | 200 | auth, <anonymous> | financeiro.ver |
| PUT | `/api/cobranca/encargos` | permissao | 401 | 403 | 200 | auth, <anonymous>, <anonymous> | financeiro.negociar |
| GET | `/api/cobranca/acordos` | permissao | 401 | 403 | 200 | auth, <anonymous>, <anonymous> | financeiro.ver |
| POST | `/api/cobranca/acordos/simular` | permissao | 401 | 403 | 400 | auth, <anonymous>, <anonymous> | financeiro.editar |
| POST | `/api/cobranca/acordos` | permissao | 401 | 403 | 400 | auth, <anonymous>, <anonymous> | financeiro.editar |
| GET | `/api/cobranca/acordos/:id` | permissao | 401 | 403 | 200 | auth, <anonymous>, <anonymous> | financeiro.ver |
| POST | `/api/cobranca/acordos/:id/aprovar` | permissao | 401 | 403 | 409 | auth, <anonymous>, <anonymous> | financeiro.negociar |
| POST | `/api/cobranca/acordos/:id/cancelar` | permissao | 401 | 403 | 400 | auth, <anonymous>, <anonymous> | financeiro.editar, financeiro.negociar |
| GET | `/api/cobranca/acordo-fatura` | permissao | 401 | 403 | 200 | auth, <anonymous> | financeiro.negociar, financeiro.ver |
| PUT | `/api/cobranca/acordo-fatura` | permissao | 401 | 403 | 400 | auth, <anonymous>, <anonymous> | financeiro.negociar |
| POST | `/api/cobranca/acordos/:id/quebrar` | permissao | 401 | 403 | 400 | auth, <anonymous>, <anonymous> | financeiro.negociar |
| GET | `/api/cobranca/regua` | permissao | 401 | 403 | 200 | auth, <anonymous>, <anonymous> | financeiro.ver |
| PUT | `/api/cobranca/regua` | permissao | 401 | 403 | 400 | auth, <anonymous>, <anonymous> | financeiro.negociar |
| POST | `/api/cobranca/regua/etapas` | permissao | 401 | 403 | 400 | auth, <anonymous>, <anonymous> | financeiro.negociar |
| POST | `/api/cobranca/regua/sugerida` | permissao | 401 | 403 | 200 | auth, <anonymous>, <anonymous> | financeiro.negociar |
| PUT | `/api/cobranca/regua/etapas/:id` | permissao | 401 | 403 | 400 | auth, <anonymous>, <anonymous> | financeiro.negociar |
| GET | `/api/cobranca/regua/previa` | permissao | 401 | 403 | 200 | auth, <anonymous>, <anonymous> | financeiro.ver |
| GET | `/api/cobranca/regua/historico` | permissao | 401 | 403 | 200 | auth, <anonymous>, <anonymous> | financeiro.ver |
| PUT | `/api/cobranca/lancamentos/:id/pausa` | permissao | 401 | 403 | 200 | auth, <anonymous>, <anonymous> | financeiro.editar |
| GET | `/api/cobranca/negociadores` | permissao | 401 | 403 | 200 | auth, admin | — |
| PUT | `/api/cobranca/negociadores/:id` | permissao | 401 | 403 | 200 | auth, admin | — |
| GET | `/api/financas/meta` | permissao | 401 | 403 | 200 | auth | financeiro.editar, financeiro.ver |
| GET | `/api/financas/cenarios` | permissao | 401 | 403 | 200 | auth | financeiro.ver |
| PUT | `/api/financas/cenarios` | permissao | 401 | 403 | 400 | auth, <anonymous> | financeiro.editar |
| GET | `/api/financas/cenarios/historico` | permissao | 401 | 403 | 200 | auth | financeiro.ver |
| GET | `/api/financas/cenarios/fluxo` | permissao | 401 | 403 | 200 | auth | financeiro.ver |
| POST | `/api/financas/cenarios/simular` | permissao | 401 | 403 | 200 | auth | financeiro.ver |
| GET | `/api/financas/regras` | permissao | 401 | 403 | 200 | auth | financeiro.ver |
| POST | `/api/financas/regras` | permissao | 401 | 403 | 400 | auth, <anonymous> | financeiro.editar |
| PUT | `/api/financas/regras/:id` | permissao | 401 | 403 | 200 | auth, <anonymous> | financeiro.editar |
| GET | `/api/financas/regras/sugestoes` | permissao | 401 | 403 | 200 | auth | financeiro.ver |
| POST | `/api/financas/regras/aplicar/:lineId` | permissao | 401 | 403 | 404 | auth | financeiro.editar |
| POST | `/api/financas/regras/aplicar-lote` | permissao | 401 | 403 | 400 | auth | financeiro.editar |
| GET | `/api/financas/rateio` | permissao | 401 | 403 | 200 | auth | financeiro.ver |
| GET | `/api/financas/rateio/:id` | permissao | 401 | 403 | 200 | auth | financeiro.ver |
| PUT | `/api/financas/rateio/:id` | permissao | 401 | 403 | 400 | auth | financeiro.editar |
| POST | `/api/financas/rateio/:id/remover` | permissao | 401 | 403 | 400 | auth | financeiro.editar |
| GET | `/api/financas/despesas/meta` | login | 401 | 200 | 200 | auth | financeiro.aprovar_despesas, financeiro.editar, financeiro.ver |
| GET | `/api/financas/despesas/resumo` | login | 401 | 200 | 200 | auth | financeiro.aprovar_despesas, financeiro.editar |
| GET | `/api/financas/despesas` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/financas/despesas/aprovar` | permissao | 401 | 403 | 200 | auth | financeiro.aprovar_despesas |
| POST | `/api/financas/despesas` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/financas/despesas/:id` | login | 401 | 404 | 200 | auth | financeiro.ver |
| PUT | `/api/financas/despesas/:id` | login | 401 | 404 | 404 | auth | — |
| POST | `/api/financas/despesas/:id/itens` | login | 401 | 404 | 404 | auth, multerMiddleware | — |
| POST | `/api/financas/despesas/:id/itens/:item/remover` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/financas/despesas/:id/itens/:item/comprovante` | login | 401 | 404 | 404 | auth | financeiro.ver |
| POST | `/api/financas/despesas/:id/enviar` | login | 401 | 404 | 404 | auth | — |
| POST | `/api/financas/despesas/:id/cancelar` | login | 401 | 404 | 404 | auth | — |
| POST | `/api/financas/despesas/:id/aprovar` | permissao | 401 | 403 | 400 | auth | financeiro.aprovar_despesas |
| POST | `/api/financas/despesas/:id/reprovar` | permissao | 401 | 403 | 400 | auth | financeiro.aprovar_despesas |
| POST | `/api/financas/despesas/:id/pagar` | permissao | 401 | 403 | 400 | auth | financeiro.editar |
| POST | `/api/financas/despesas/:id/devolucao` | permissao | 401 | 403 | 400 | auth | financeiro.editar |
| GET | `/api/financas/cartoes` | login | 401 | 200 | 200 | auth | financeiro.ver |
| POST | `/api/financas/cartoes` | permissao | 401 | 403 | 400 | auth | financeiro.editar |
| PUT | `/api/financas/cartoes/:id` | permissao | 401 | 403 | 200 | auth | financeiro.editar |
| GET | `/api/financas/cartoes/:id/faturas` | login | 401 | 404 | 200 | auth | financeiro.ver |
| POST | `/api/financas/cartoes/:id/despesas` | permissao | 401 | 403 | 400 | auth, multerMiddleware | financeiro.editar |
| POST | `/api/financas/cartoes/:id/importar` | login | 401 | 400 | 400 | auth, multerMiddleware | — |
| GET | `/api/financas/faturas/:id` | login | 401 | 404 | 200 | auth | financeiro.editar, financeiro.ver |
| POST | `/api/financas/faturas/:id/fechar` | permissao | 401 | 403 | 400 | auth | financeiro.editar |
| POST | `/api/financas/faturas/:id/reabrir` | permissao | 401 | 403 | 400 | auth | financeiro.editar |
| PUT | `/api/financas/cartoes/despesas/:id` | login | 401 | 404 | 404 | auth, multerMiddleware | — |
| POST | `/api/financas/cartoes/despesas/:id/conferir` | permissao | 401 | 403 | 404 | auth | financeiro.editar |
| POST | `/api/financas/cartoes/despesas/:id/remover` | permissao | 401 | 403 | 404 | auth | financeiro.editar |
| GET | `/api/financas/cartoes/despesas/:id/comprovante` | login | 401 | 404 | 404 | auth | financeiro.ver |
| GET | `/api/manutencao/meta` | permissao | 401 | 403 | 200 | auth | financeiro.editar, manutencao.aprovar, manutencao.editar, manutencao.ver |
| GET | `/api/manutencao/resumo` | permissao | 401 | 403 | 400 | auth | manutencao.ver |
| GET | `/api/manutencao/revisoes` | permissao | 401 | 403 | 400 | auth | manutencao.ver |
| GET | `/api/manutencao/os` | permissao | 401 | 403 | 200 | auth | manutencao.ver |
| POST | `/api/manutencao/os` | permissao | 401 | 403 | 404 | auth | manutencao.editar |
| GET | `/api/manutencao/os/:id` | permissao | 401 | 403 | 200 | auth | manutencao.aprovar, manutencao.editar, manutencao.ver |
| PUT | `/api/manutencao/os/:id` | permissao | 401 | 403 | 409 | auth | manutencao.editar |
| PUT | `/api/manutencao/os/:id/itens` | permissao | 401 | 403 | 409 | auth | manutencao.editar |
| POST | `/api/manutencao/os/:id/enviar` | permissao | 401 | 403 | 409 | auth | manutencao.editar |
| POST | `/api/manutencao/os/:id/aprovar` | permissao | 401 | 403 | 409 | auth | manutencao.aprovar |
| POST | `/api/manutencao/os/:id/reprovar` | permissao | 401 | 403 | 409 | auth | manutencao.aprovar |
| PUT | `/api/manutencao/os/:id/remarcar` | permissao | 401 | 403 | 409 | auth | manutencao.editar |
| POST | `/api/manutencao/os/:id/iniciar` | permissao | 401 | 403 | 409 | auth | manutencao.editar |
| POST | `/api/manutencao/os/:id/concluir` | permissao | 401 | 403 | 409 | auth | manutencao.editar |
| POST | `/api/manutencao/os/:id/cancelar` | permissao | 401 | 403 | 409 | auth | manutencao.editar |
| POST | `/api/manutencao/os/:id/anexos` | permissao | 401 | 403 | 400 | auth, multerMiddleware | manutencao.editar |
| GET | `/api/manutencao/os/:id/anexos/:fileId` | permissao | 401 | 403 | 404 | auth | manutencao.ver |
| GET | `/api/sinistros/meta` | permissao | 401 | 403 | 200 | auth | financeiro.editar, manutencao.editar, sinistros.decidir, sinistros.editar, sinistros.ver |
| GET | `/api/sinistros/resumo` | permissao | 401 | 403 | 200 | auth | sinistros.ver |
| GET | `/api/sinistros/vencendo` | permissao | 401 | 403 | 200 | auth | sinistros.ver |
| GET | `/api/sinistros/sugestao` | permissao | 401 | 403 | 404 | auth | sinistros.ver |
| GET | `/api/sinistros/apolices` | permissao | 401 | 403 | 200 | auth | sinistros.ver |
| POST | `/api/sinistros/apolices` | permissao | 401 | 403 | 400 | auth | sinistros.editar |
| GET | `/api/sinistros/apolices/:id` | permissao | 401 | 403 | 200 | auth | financeiro.editar, sinistros.editar, sinistros.ver |
| PUT | `/api/sinistros/apolices/:id` | permissao | 401 | 403 | 200 | auth | financeiro.editar, sinistros.editar, sinistros.ver |
| POST | `/api/sinistros/apolices/:id/cancelar` | permissao | 401 | 403 | 400 | auth | sinistros.editar |
| POST | `/api/sinistros/apolices/:id/conta-pagar` | permissao | 401 | 403 | 409 | auth | financeiro.editar, sinistros.editar |
| POST | `/api/sinistros/apolices/:id/anexos` | permissao | 401 | 403 | 400 | auth, multerMiddleware | sinistros.editar |
| GET | `/api/sinistros/apolices/:id/anexos/:fileId` | permissao | 401 | 403 | 404 | auth | sinistros.ver |
| GET | `/api/sinistros/sinistros` | permissao | 401 | 403 | 200 | auth | sinistros.ver |
| POST | `/api/sinistros/sinistros` | permissao | 401 | 403 | 404 | auth | sinistros.editar |
| GET | `/api/sinistros/sinistros/:id` | permissao | 401 | 403 | 200 | auth | financeiro.editar, manutencao.editar, sinistros.decidir, sinistros.editar, sinistros.ver |
| PUT | `/api/sinistros/sinistros/:id` | permissao | 401 | 403 | 409 | auth | sinistros.editar |
| POST | `/api/sinistros/sinistros/:id/situacao` | permissao | 401 | 403 | 409 | auth | sinistros.editar |
| POST | `/api/sinistros/sinistros/:id/decisao` | permissao | 401 | 403 | 400 | auth | sinistros.decidir |
| POST | `/api/sinistros/sinistros/:id/cobrar` | permissao | 401 | 403 | 400 | auth | sinistros.decidir |
| POST | `/api/sinistros/sinistros/:id/cancelar` | permissao | 401 | 403 | 409 | auth | sinistros.editar |
| POST | `/api/sinistros/sinistros/:id/imobilizar` | permissao | 401 | 403 | 409 | auth | sinistros.editar |
| POST | `/api/sinistros/sinistros/:id/liberar-carro` | permissao | 401 | 403 | 409 | auth | sinistros.editar |
| POST | `/api/sinistros/sinistros/:id/os` | permissao | 401 | 403 | 409 | auth | sinistros.editar |
| POST | `/api/sinistros/sinistros/:id/anexos` | permissao | 401 | 403 | 400 | auth, multerMiddleware | sinistros.editar |
| GET | `/api/sinistros/sinistros/:id/anexos/:fileId` | permissao | 401 | 403 | 404 | auth | sinistros.ver |
| GET | `/api/combustivel/meta` | login | 401 | 200 | 200 | auth | financeiro.editar, frota.editar, frota.ver |
| GET | `/api/combustivel/resumo` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/combustivel/abastecimentos` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/combustivel/abastecimentos` | permissao | 401 | 403 | 404 | auth | frota.editar |
| POST | `/api/combustivel/abastecimentos/:id/cancelar` | permissao | 401 | 403 | 409 | auth | frota.editar |
| GET | `/api/combustivel/veiculos/:id` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/combustivel/pedagios` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/combustivel/pedagios` | permissao | 401 | 403 | 404 | auth | frota.editar |
| GET | `/api/combustivel/pedagios/:id` | login | 401 | 200 | 200 | auth | frota.ver |
| PUT | `/api/combustivel/pedagios/:id/destino` | permissao | 401 | 403 | 409 | auth | frota.editar, frota.ver |
| POST | `/api/combustivel/pedagios/:id/cancelar` | permissao | 401 | 403 | 409 | auth | frota.editar, frota.ver |
| POST | `/api/combustivel/pedagios/repassar` | permissao | 401 | 403 | 400 | auth | financeiro.editar, frota.editar |
| GET | `/api/combustivel/importacoes` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/combustivel/importar` | login | 401 | 400 | 400 | auth, <anonymous>, multerMiddleware | — |
| GET | `/api/logistica/meta` | permissao | 401 | 403 | 200 | auth | logistica.gerenciar, logistica.ver |
| GET | `/api/logistica/resumo` | permissao | 401 | 403 | 200 | auth | logistica.ver |
| GET | `/api/logistica/agenda` | permissao | 401 | 403 | 200 | auth | logistica.ver |
| GET | `/api/logistica/sugestoes` | permissao | 401 | 403 | 200 | auth | logistica.ver |
| POST | `/api/logistica/tarefas` | permissao | 401 | 403 | 400 | auth | logistica.gerenciar |
| GET | `/api/logistica/tarefas/:id` | permissao | 401 | 403 | 200 | auth | logistica.ver |
| PUT | `/api/logistica/tarefas/:id` | permissao | 401 | 403 | 409 | auth | logistica.gerenciar |
| POST | `/api/logistica/tarefas/:id/situacao` | permissao | 401 | 403 | 400 | auth | logistica.gerenciar, logistica.ver |
| POST | `/api/logistica/tarefas/:id/tarefa` | permissao | 401 | 403 | 409 | auth | logistica.gerenciar |
| GET | `/api/assistencia/meta` | permissao | 401 | 403 | 200 | auth | assistencia.atender, assistencia.ver, contratos.ver, crm.editar, crm.ver, docs.ver, frota.ver, logistica.gerenciar, manutencao.editar, reservas.criar, reservas.ver, sinistros.editar, solicitacoes.atender, solicitacoes.ver |
| GET | `/api/assistencia/resumo` | permissao | 401 | 403 | 200 | auth | assistencia.ver |
| PUT | `/api/assistencia/config` | permissao | 401 | 403 | 400 | auth | assistencia.atender |
| GET | `/api/assistencia/pendentes` | permissao | 401 | 403 | 200 | auth | assistencia.ver |
| GET | `/api/assistencia/sugestao` | permissao | 401 | 403 | 200 | auth | assistencia.ver |
| GET | `/api/assistencia/prestadores` | permissao | 401 | 403 | 200 | auth | assistencia.ver |
| POST | `/api/assistencia/solicitacao/:id` | permissao | 401 | 403 | 404 | auth | assistencia.atender |
| POST | `/api/assistencia/whatsapp/:id` | permissao | 401 | 403 | 404 | auth | assistencia.atender |
| GET | `/api/assistencia/chamados` | permissao | 401 | 403 | 200 | auth | assistencia.ver |
| POST | `/api/assistencia/chamados` | permissao | 401 | 403 | 400 | auth | assistencia.atender |
| GET | `/api/assistencia/chamados/:id` | permissao | 401 | 403 | 200 | auth | assistencia.atender, assistencia.ver, logistica.gerenciar, manutencao.editar, sinistros.editar, solicitacoes.atender |
| PUT | `/api/assistencia/chamados/:id` | permissao | 401 | 403 | 409 | auth | assistencia.atender |
| POST | `/api/assistencia/chamados/:id/plantonista` | permissao | 401 | 403 | 409 | auth | assistencia.atender |
| POST | `/api/assistencia/chamados/:id/situacao` | permissao | 401 | 403 | 409 | auth | assistencia.atender |
| POST | `/api/assistencia/chamados/:id/encerrar` | permissao | 401 | 403 | 409 | auth | assistencia.atender |
| POST | `/api/assistencia/chamados/:id/cancelar` | permissao | 401 | 403 | 409 | auth | assistencia.atender |
| POST | `/api/assistencia/chamados/:id/nota` | permissao | 401 | 403 | 400 | auth | assistencia.atender |
| POST | `/api/assistencia/chamados/:id/prestadores` | permissao | 401 | 403 | 409 | auth | assistencia.atender |
| POST | `/api/assistencia/chamados/:id/prestadores/:did` | permissao | 401 | 403 | 200 | auth | assistencia.atender, assistencia.ver, logistica.gerenciar, manutencao.editar, sinistros.editar, solicitacoes.atender |
| POST | `/api/assistencia/chamados/:id/carro-reserva` | permissao | 401 | 403 | 409 | auth | assistencia.atender |
| POST | `/api/assistencia/chamados/:id/os` | permissao | 401 | 403 | 409 | auth | assistencia.atender |
| POST | `/api/assistencia/chamados/:id/sinistro` | permissao | 401 | 403 | 409 | auth | assistencia.atender |
| GET | `/api/assistencia/chamados/:id/mensagem/:key` | permissao | 401 | 403 | 400 | auth | assistencia.ver |
| POST | `/api/assistencia/chamados/:id/mensagem` | permissao | 401 | 403 | 400 | auth | assistencia.atender |
| GET | `/api/rent/rac/config` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.ver |
| PUT | `/api/rent/rac/config/taxa-administrativa` | permissao | 401 | 403 | 200 | auth | — |
| PUT | `/api/rent/rac/config/desconto-maximo` | permissao | 401 | 403 | 400 | auth | — |
| PUT | `/api/rent/rac/clientes/:id/taxa-administrativa` | permissao | 401 | 403 | 200 | auth | precos.acordos |
| GET | `/api/rent/rac/clientes/:id/taxa-administrativa` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| GET | `/api/rent/rac/meu-desconto` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/rent/rac/acordos` | login | 401 | 200 | 200 | auth, <anonymous> | crm.ver |
| POST | `/api/rent/rac/acordos` | permissao | 401 | 403 | 404 | auth | precos.acordos |
| PUT | `/api/rent/rac/acordos/:id` | permissao | 401 | 403 | 400 | auth | precos.acordos |
| POST | `/api/rent/rac/acordos/:id/desativar` | permissao | 401 | 403 | 400 | auth | precos.acordos |
| GET | `/api/rent/rac/reservas/:id/partes` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.ver |
| POST | `/api/rent/rac/reservas/:id/partes` | login | 401 | 409 | 409 | auth | reservas.criar |
| PUT | `/api/rent/rac/reservas/:id/partes/:pid` | login | 401 | 409 | 409 | auth | reservas.criar |
| POST | `/api/rent/rac/balcao` | permissao | 401 | 403 | 404 | auth | contratos.emitir, reservas.aprovar, reservas.criar |
| GET | `/api/rent/meta` | login | 401 | 200 | 200 | auth, <anonymous> | contratos.emitir, financeiro.editar, locacoes.fechar, locacoes.gerenciar, precos.gerenciar, reservas.aprovar, reservas.criar, reservas.ver |
| GET | `/api/rent/disponibilidade` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.ver |
| GET | `/api/rent/opcoes` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.ver |
| PUT | `/api/rent/opcoes/:key` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/rent/trocas` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.ver |
| GET | `/api/rent/reservas/:id/trocas` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.ver |
| POST | `/api/rent/reservas/:id/trocas/simular` | login | 401 | 400 | 400 | auth | reservas.criar |
| POST | `/api/rent/reservas/:id/trocas` | login | 401 | 400 | 400 | auth | reservas.criar |
| POST | `/api/rent/trocas/:id/decidir` | permissao | 401 | 403 | 400 | auth | reservas.aprovar |
| POST | `/api/rent/trocas/:id/cancelar` | login | 401 | 400 | 400 | auth | reservas.criar |
| GET | `/api/rent/reservas/:id/unidade` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.ver |
| PUT | `/api/rent/reservas/:id/unidade` | login | 401 | 200 | 200 | auth | reservas.criar |
| GET | `/api/rent/regras` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.ver |
| PUT | `/api/rent/regras/:categoryId` | permissao | 401 | 403 | 200 | auth | precos.gerenciar |
| GET | `/api/rent/bloqueios` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.ver |
| POST | `/api/rent/bloqueios` | permissao | 401 | 403 | 400 | auth | locacoes.gerenciar |
| POST | `/api/rent/bloqueios/:id/remover` | permissao | 401 | 403 | 400 | auth | locacoes.gerenciar |
| GET | `/api/rent/prorrogacoes` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.ver |
| GET | `/api/rent/reservas/:id/prorrogacoes` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.ver |
| POST | `/api/rent/reservas/:id/prorrogacoes/simular` | login | 401 | 400 | 400 | auth | reservas.criar |
| POST | `/api/rent/reservas/:id/prorrogacoes` | login | 401 | 400 | 400 | auth | reservas.criar |
| POST | `/api/rent/prorrogacoes/:id/decidir` | permissao | 401 | 403 | 400 | auth | reservas.aprovar |
| POST | `/api/rent/prorrogacoes/:id/cancelar` | login | 401 | 400 | 400 | auth | reservas.criar |
| GET | `/api/rent/fechamentos` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.ver |
| GET | `/api/rent/fechamentos/:id` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.ver |
| POST | `/api/rent/fechamentos/:id/cancelar` | permissao | 401 | 403 | 400 | auth | locacoes.fechar |
| POST | `/api/rent/reservas/:id/fechamento/simular` | login | 401 | 400 | 400 | auth, <anonymous> | reservas.ver |
| POST | `/api/rent/reservas/:id/fechamento` | permissao | 401 | 403 | 400 | auth | locacoes.fechar |
| GET | `/api/rent/espera` | login | 401 | 200 | 200 | auth, <anonymous> | reservas.ver |
| POST | `/api/rent/espera` | login | 401 | 400 | 400 | auth | reservas.criar |
| POST | `/api/rent/espera/:id/situacao` | login | 401 | 400 | 400 | auth | reservas.criar |
| POST | `/api/rent/espera/:id/converter` | login | 401 | 400 | 400 | auth | reservas.criar |
| GET | `/api/compras/meta` | permissao | 401 | 403 | 200 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.ajustar, estoque.movimentar, estoque.ver, financeiro.editar, manutencao.editar, manutencao.ver |
| GET | `/api/compras/opcoes` | permissao | 401 | 403 | 200 | auth | compras.aprovar, compras.solicitar |
| PUT | `/api/compras/opcoes` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/compras/resumo` | permissao | 401 | 403 | 200 | auth | estoque.ver |
| GET | `/api/compras/locais` | permissao | 401 | 403 | 200 | auth | estoque.ver |
| POST | `/api/compras/locais` | permissao | 401 | 403 | 400 | auth | estoque.movimentar |
| PUT | `/api/compras/locais/:id` | permissao | 401 | 403 | 200 | auth | estoque.movimentar |
| POST | `/api/compras/locais/:id/desativar` | permissao | 401 | 403 | 200 | auth | estoque.movimentar |
| POST | `/api/compras/locais/:id/reativar` | permissao | 401 | 403 | 200 | auth | estoque.movimentar |
| GET | `/api/compras/itens` | permissao | 401 | 403 | 200 | auth | estoque.ver |
| POST | `/api/compras/itens` | permissao | 401 | 403 | 400 | auth | estoque.movimentar |
| GET | `/api/compras/itens/:id` | permissao | 401 | 403 | 200 | auth | estoque.ajustar, estoque.movimentar, estoque.ver |
| PUT | `/api/compras/itens/:id` | permissao | 401 | 403 | 400 | auth | estoque.movimentar |
| POST | `/api/compras/itens/:id/arquivar` | permissao | 401 | 403 | 200 | auth | estoque.ajustar, estoque.movimentar, estoque.ver |
| POST | `/api/compras/itens/:id/reativar` | permissao | 401 | 403 | 200 | auth | estoque.ajustar, estoque.movimentar, estoque.ver |
| GET | `/api/compras/movimentos` | permissao | 401 | 403 | 200 | auth | estoque.ver |
| POST | `/api/compras/movimentos/entrada` | permissao | 401 | 403 | 404 | auth | estoque.movimentar |
| POST | `/api/compras/movimentos/saida` | permissao | 401 | 403 | 404 | auth | estoque.movimentar |
| POST | `/api/compras/movimentos/devolucao` | permissao | 401 | 403 | 404 | auth | estoque.movimentar |
| POST | `/api/compras/movimentos/ajuste` | permissao | 401 | 403 | 404 | auth | estoque.ajustar |
| POST | `/api/compras/movimentos/transferencia` | permissao | 401 | 403 | 404 | auth | estoque.movimentar |
| GET | `/api/compras/alertas` | permissao | 401 | 403 | 200 | auth | estoque.ver |
| GET | `/api/compras/os/:id/pecas` | permissao | 401 | 403 | 200 | auth | estoque.ver, manutencao.ver |
| POST | `/api/compras/os/:id/pecas` | permissao | 401 | 403 | 404 | auth | estoque.movimentar |
| GET | `/api/compras/pedidos` | permissao | 401 | 403 | 200 | auth | compras.solicitar |
| POST | `/api/compras/pedidos` | permissao | 401 | 403 | 400 | auth | compras.solicitar |
| GET | `/api/compras/pedidos/:id` | permissao | 401 | 403 | 200 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| PUT | `/api/compras/pedidos/:id` | permissao | 401 | 403 | 409 | auth | compras.gerenciar |
| PUT | `/api/compras/pedidos/:id/itens` | permissao | 401 | 403 | 409 | auth | compras.gerenciar |
| POST | `/api/compras/pedidos/:id/cotacoes` | permissao | 401 | 403 | 409 | auth | compras.gerenciar |
| POST | `/api/compras/pedidos/:id/cotacoes/:qid/retirar` | permissao | 401 | 403 | 409 | auth | compras.gerenciar |
| POST | `/api/compras/pedidos/:id/cotacoes/:qid/escolher` | permissao | 401 | 403 | 409 | auth | compras.gerenciar |
| POST | `/api/compras/pedidos/:id/enviar` | permissao | 401 | 403 | 409 | auth | compras.gerenciar |
| POST | `/api/compras/pedidos/:id/aprovar` | permissao | 401 | 403 | 409 | auth | compras.aprovar |
| POST | `/api/compras/pedidos/:id/reprovar` | permissao | 401 | 403 | 409 | auth | compras.aprovar |
| POST | `/api/compras/pedidos/:id/emitir` | permissao | 401 | 403 | 409 | auth | compras.gerenciar |
| POST | `/api/compras/pedidos/:id/receber` | permissao | 401 | 403 | 409 | auth | estoque.movimentar |
| POST | `/api/compras/pedidos/:id/avaliacao` | permissao | 401 | 403 | 409 | auth | estoque.movimentar |
| GET | `/api/compras/os/:id/avaliacao` | permissao | 401 | 403 | 200 | auth | compras.solicitar |
| POST | `/api/compras/os/:id/avaliacao` | permissao | 401 | 403 | 409 | auth | manutencao.editar |
| POST | `/api/compras/avaliacoes/:id/anular` | permissao | 401 | 403 | 409 | auth | compras.gerenciar |
| GET | `/api/compras/fornecedores` | permissao | 401 | 403 | 200 | auth | compras.solicitar |
| GET | `/api/compras/fornecedores/avaliacoes` | permissao | 401 | 403 | 404 | auth | compras.solicitar |
| POST | `/api/compras/pedidos/:id/cancelar` | permissao | 401 | 403 | 409 | auth | compras.gerenciar |
| POST | `/api/compras/pedidos/:id/anexos` | permissao | 401 | 403 | 400 | auth, multerMiddleware | compras.gerenciar |
| GET | `/api/compras/pedidos/:id/anexos/:fileId` | permissao | 401 | 403 | 404 | auth | compras.solicitar |
| POST | `/api/compras/nfe-xml` | permissao | 401 | 403 | 400 | auth, multerMiddleware | estoque.movimentar |
| GET | `/api/compras/suprimentos/meta` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/compras/inventarios` | permissao | 401 | 403 | 200 | auth | estoque.ver |
| POST | `/api/compras/inventarios` | permissao | 401 | 403 | 400 | auth | estoque.movimentar |
| GET | `/api/compras/inventarios/:id` | permissao | 401 | 403 | 200 | auth | estoque.ver |
| GET | `/api/compras/inventarios/:id/folha` | permissao | 401 | 403 | 200 | auth | estoque.ver |
| POST | `/api/compras/inventarios/:id/itens` | permissao | 401 | 403 | 409 | auth | estoque.movimentar |
| PUT | `/api/compras/inventarios/:id/contagem` | permissao | 401 | 403 | 409 | auth | estoque.movimentar |
| POST | `/api/compras/inventarios/:id/enviar` | permissao | 401 | 403 | 409 | auth | estoque.movimentar |
| POST | `/api/compras/inventarios/:id/aprovar` | permissao | 401 | 403 | 409 | auth | estoque.ajustar |
| POST | `/api/compras/inventarios/:id/reprovar` | permissao | 401 | 403 | 409 | auth | estoque.ajustar |
| POST | `/api/compras/inventarios/:id/cancelar` | permissao | 401 | 403 | 409 | auth | estoque.movimentar |
| GET | `/api/compras/divergencias` | permissao | 401 | 403 | 200 | auth | compras.gerenciar, compras.solicitar |
| GET | `/api/compras/pedidos/:id/divergencias` | permissao | 401 | 403 | 200 | auth | compras.gerenciar, compras.solicitar |
| POST | `/api/compras/pedidos/:id/divergencias` | permissao | 401 | 403 | 409 | auth | estoque.movimentar |
| POST | `/api/compras/divergencias/:id/resolver` | permissao | 401 | 403 | 409 | auth | compras.gerenciar |
| GET | `/api/compras/reposicao` | permissao | 401 | 403 | 200 | auth | compras.solicitar, estoque.ver |
| POST | `/api/compras/reposicao/requisicao` | permissao | 401 | 403 | 400 | auth | estoque.ver |
| GET | `/api/compras/pedidos/:id/mapa` | permissao | 401 | 403 | 200 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| GET | `/api/compras/pedidos/:id/mapa.html` | permissao | 401 | 403 | 200 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| GET | `/api/compras/pedidos/:id/impressao` | permissao | 401 | 403 | 200 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| GET | `/api/compras/estoque-avancado/meta` | permissao | 401 | 403 | 200 | auth | estoque.ajustar, estoque.movimentar, estoque.ver |
| GET | `/api/compras/abc` | permissao | 401 | 403 | 200 | auth | estoque.ver |
| PUT | `/api/compras/abc/config` | permissao | 401 | 403 | 400 | auth | estoque.ajustar |
| GET | `/api/compras/abc/agenda` | permissao | 401 | 403 | 200 | auth | estoque.ajustar, estoque.movimentar, estoque.ver |
| POST | `/api/compras/abc/agenda/inventario` | permissao | 401 | 403 | 400 | auth | estoque.movimentar |
| GET | `/api/compras/itens/:id/lotes` | permissao | 401 | 403 | 200 | auth | estoque.ver |
| GET | `/api/compras/itens/:id/custos-locais` | permissao | 401 | 403 | 200 | auth | estoque.ver |
| GET | `/api/compras/validade` | permissao | 401 | 403 | 200 | auth | estoque.ver |
| GET | `/api/compras/series` | permissao | 401 | 403 | 400 | auth | estoque.ver |
| GET | `/api/compras/etiquetas` | permissao | 401 | 403 | 400 | auth | estoque.ver |
| GET | `/api/compras/opcoes-estoque` | permissao | 401 | 403 | 200 | auth | estoque.ajustar, estoque.ver |
| PUT | `/api/compras/opcoes-estoque/custo-por-local` | permissao | 401 | 403 | 200 | auth | estoque.ajustar, estoque.ver |
| GET | `/api/rh/meta` | permissao | 401 | 403 | 200 | auth | rh.aprovar_ferias, rh.gerenciar, rh.ver |
| GET | `/api/rh/resumo` | permissao | 401 | 403 | 200 | auth | rh.ver |
| GET | `/api/rh/colaboradores` | permissao | 401 | 403 | 200 | auth | rh.ver |
| POST | `/api/rh/colaboradores` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| GET | `/api/rh/colaboradores/:id` | permissao | 401 | 403 | 200 | auth | rh.aprovar_ferias, rh.gerenciar, rh.ver |
| PUT | `/api/rh/colaboradores/:id` | permissao | 401 | 403 | 200 | auth | rh.aprovar_ferias, rh.gerenciar, rh.ver |
| POST | `/api/rh/colaboradores/:id/desligar` | permissao | 401 | 403 | 409 | auth | rh.gerenciar |
| POST | `/api/rh/colaboradores/:id/reativar` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| POST | `/api/rh/colaboradores/:id/documentos` | permissao | 401 | 403 | 400 | auth, multerMiddleware | rh.gerenciar |
| POST | `/api/rh/colaboradores/:id/ferias` | permissao | 401 | 403 | 409 | auth | rh.gerenciar |
| POST | `/api/rh/colaboradores/:id/ferias/conferir` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| PUT | `/api/rh/colaboradores/:id/ferias/periodo` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| POST | `/api/rh/colaboradores/:id/afastamentos` | permissao | 401 | 403 | 400 | auth, multerMiddleware | rh.gerenciar |
| GET | `/api/rh/documentos/vencendo` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| PUT | `/api/rh/documentos/:docId` | permissao | 401 | 403 | 409 | auth, multerMiddleware | rh.gerenciar |
| POST | `/api/rh/documentos/:docId/arquivar` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| GET | `/api/rh/documentos/:docId/arquivo` | permissao | 401 | 403 | 404 | auth | rh.gerenciar |
| GET | `/api/rh/ferias` | permissao | 401 | 403 | 200 | auth | rh.gerenciar, rh.ver |
| POST | `/api/rh/afastamentos/:id/aprovar` | permissao | 401 | 403 | 409 | auth | rh.aprovar_ferias |
| POST | `/api/rh/afastamentos/:id/recusar` | permissao | 401 | 403 | 409 | auth | rh.aprovar_ferias |
| POST | `/api/rh/afastamentos/:id/cancelar` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| GET | `/api/rh/afastamentos/:id/arquivo` | permissao | 401 | 403 | 404 | auth | rh.gerenciar |
| POST | `/api/rh/ponto/importar` | permissao | 401 | 403 | 400 | auth, multerMiddleware | rh.gerenciar |
| GET | `/api/rh/ponto/resumo` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| GET | `/api/rh/ponto/importacoes` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| GET | `/api/rh/ponto/colaboradores/:id` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| GET | `/api/rh/ponto/regras` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| PUT | `/api/rh/ponto/regras` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| GET | `/api/rh/ponto/espelho/:id` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| GET | `/api/rh/banco-horas` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| GET | `/api/rh/banco-horas/:id` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| POST | `/api/rh/banco-horas/:id/apurar` | permissao | 401 | 403 | 409 | auth | rh.gerenciar |
| POST | `/api/rh/banco-horas/:id/lancamentos` | permissao | 401 | 403 | 409 | auth | rh.gerenciar |
| POST | `/api/rh/banco-horas/lancamentos/:entryId/cancelar` | permissao | 401 | 403 | 409 | auth | rh.gerenciar |
| GET | `/api/rh/avisos-tarefas` | permissao | 401 | 403 | 200 | auth | — |
| PUT | `/api/rh/avisos-tarefas` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/rh/pessoal/resumo` | permissao | 401 | 403 | 200 | auth | rh.gerenciar, rh.ver |
| GET | `/api/rh/checklists/modelos` | permissao | 401 | 403 | 200 | auth | rh.ver |
| PUT | `/api/rh/checklists/modelos/:kind` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| GET | `/api/rh/checklists/abertos` | permissao | 401 | 403 | 200 | auth | rh.ver |
| GET | `/api/rh/colaboradores/:id/checklists` | permissao | 401 | 403 | 200 | auth | rh.gerenciar, rh.ver |
| POST | `/api/rh/colaboradores/:id/checklists/:kind` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| POST | `/api/rh/checklists/itens/:itemId` | permissao | 401 | 403 | 200 | auth | rh.gerenciar, rh.ver |
| POST | `/api/rh/colaboradores/:id/revogar-acesso` | permissao | 401 | 403 | 200 | auth | rh.gerenciar, rh.ver |
| GET | `/api/rh/colaboradores/:id/itens` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| POST | `/api/rh/colaboradores/:id/itens` | permissao | 401 | 403 | 400 | auth, multerMiddleware | rh.gerenciar |
| POST | `/api/rh/itens/:itemId/devolver` | permissao | 401 | 403 | 409 | auth | rh.gerenciar |
| POST | `/api/rh/itens/:itemId/cancelar` | permissao | 401 | 403 | 409 | auth | rh.gerenciar |
| GET | `/api/rh/itens/:itemId/arquivo` | permissao | 401 | 403 | 404 | auth | rh.gerenciar |
| GET | `/api/rh/eu` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/rh/eu/solicitacoes` | permissao | 401 | 403 | 403 | auth, multerMiddleware | — |
| POST | `/api/rh/eu/solicitacoes/:id/cancelar` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/rh/solicitacoes` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| POST | `/api/rh/colaboradores/:id/solicitacoes` | permissao | 401 | 403 | 409 | auth, multerMiddleware | rh.gerenciar |
| POST | `/api/rh/solicitacoes/:id/aprovar` | permissao | 401 | 403 | 409 | auth, multerMiddleware | rh.gerenciar |
| POST | `/api/rh/solicitacoes/:id/recusar` | permissao | 401 | 403 | 409 | auth | rh.gerenciar |
| GET | `/api/rh/solicitacoes/:id/arquivo` | permissao | 401 | 403 | 404 | auth | rh.gerenciar |
| GET | `/api/rh/cargos` | permissao | 401 | 403 | 200 | auth | rh.gerenciar, rh.ver |
| POST | `/api/rh/cargos` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| PUT | `/api/rh/cargos/:id` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| GET | `/api/rh/contabilidade/eventos` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| GET | `/api/rh/contabilidade/exportacoes` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| GET | `/api/rh/contabilidade/eventos.csv` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| GET | `/api/rh/gestao/resumo` | login | 401 | 200 | 200 | auth | rh.gerenciar |
| GET | `/api/rh/avaliacoes/formularios` | permissao | 401 | 403 | 200 | auth | rh.ver |
| POST | `/api/rh/avaliacoes/formularios` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| PUT | `/api/rh/avaliacoes/formularios/:id` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| GET | `/api/rh/avaliacoes/ciclos` | permissao | 401 | 403 | 200 | auth | rh.ver |
| POST | `/api/rh/avaliacoes/ciclos` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| GET | `/api/rh/avaliacoes/ciclos/:id` | permissao | 401 | 403 | 200 | auth | rh.gerenciar, rh.ver |
| POST | `/api/rh/avaliacoes/ciclos/:id/colaboradores` | permissao | 401 | 403 | 409 | auth | rh.gerenciar |
| POST | `/api/rh/avaliacoes/ciclos/:id/encerrar` | permissao | 401 | 403 | 409 | auth | rh.gerenciar |
| GET | `/api/rh/avaliacoes/minhas` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/rh/avaliacoes/acoes/:id` | login | 401 | 404 | 400 | auth | rh.gerenciar |
| GET | `/api/rh/avaliacoes/:id` | login | 401 | 404 | 200 | auth | rh.gerenciar |
| POST | `/api/rh/avaliacoes/:id/autoavaliacao` | login | 401 | 404 | 403 | auth | rh.gerenciar |
| POST | `/api/rh/avaliacoes/:id/gestor` | login | 401 | 404 | 403 | auth | rh.gerenciar |
| POST | `/api/rh/avaliacoes/:id/compartilhar` | login | 401 | 404 | 409 | auth | rh.gerenciar |
| POST | `/api/rh/avaliacoes/:id/ciente` | login | 401 | 404 | 403 | auth | rh.gerenciar |
| PUT | `/api/rh/avaliacoes/:id/avaliador` | permissao | 401 | 403 | 409 | auth | rh.gerenciar |
| POST | `/api/rh/avaliacoes/:id/acoes` | login | 401 | 404 | 400 | auth | rh.gerenciar |
| GET | `/api/rh/escalas` | permissao | 401 | 403 | 200 | auth | rh.gerenciar, rh.ver |
| POST | `/api/rh/escalas` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| POST | `/api/rh/escalas/revezamento` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| GET | `/api/rh/escalas/minha` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/rh/escalas/turnos` | permissao | 401 | 403 | 200 | auth | rh.ver |
| POST | `/api/rh/escalas/turnos` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| PUT | `/api/rh/escalas/turnos/:id` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| GET | `/api/rh/escalas/regras` | permissao | 401 | 403 | 200 | auth | rh.ver |
| PUT | `/api/rh/escalas/regras` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| GET | `/api/rh/ferias-coletivas` | permissao | 401 | 403 | 200 | auth | rh.aprovar_ferias, rh.gerenciar, rh.ver |
| POST | `/api/rh/ferias-coletivas/simular` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| POST | `/api/rh/ferias-coletivas` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| GET | `/api/rh/ferias-coletivas/:id` | permissao | 401 | 403 | 200 | auth | rh.ver |
| PUT | `/api/rh/ferias-coletivas/:id` | permissao | 401 | 403 | 200 | auth | rh.gerenciar, rh.ver |
| POST | `/api/rh/ferias-coletivas/:id/confirmar` | permissao | 401 | 403 | 409 | auth | rh.aprovar_ferias |
| POST | `/api/rh/ferias-coletivas/:id/cancelar` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| GET | `/api/rh/ferias-coletivas/:id/aviso` | permissao | 401 | 403 | 200 | auth | rh.ver |
| GET | `/api/rh/fechamentos` | permissao | 401 | 403 | 200 | auth | rh.ver |
| GET | `/api/rh/fechamentos/situacao` | permissao | 401 | 403 | 200 | auth | rh.ver |
| POST | `/api/rh/fechamentos` | permissao | 401 | 403 | 400 | auth | rh.gerenciar |
| POST | `/api/rh/fechamentos/:id/reabrir` | permissao | 401 | 403 | 409 | auth | rh.gerenciar |
| GET | `/api/rh/aso/alertas` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| GET | `/api/rh/aso/regras` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| PUT | `/api/rh/aso/regras` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| GET | `/api/rh/colaboradores/:id/trocas-cargo` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| PUT | `/api/rh/trocas-cargo/:id/risco` | permissao | 401 | 403 | 409 | auth | rh.gerenciar |
| PUT | `/api/rh/trocas-cargo/:id/data` | permissao | 401 | 403 | 409 | auth | rh.gerenciar |
| POST | `/api/rh/trocas-cargo/:id/cancelar` | permissao | 401 | 403 | 200 | auth | rh.gerenciar |
| GET | `/api/decisoes-172` | permissao | 401 | 403 | 200 | auth | — |
| POST | `/api/decisoes-172/aplicar` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/decisoes-172/setores` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/decisoes-172/setores` | permissao | 401 | 403 | 400 | auth | — |
| GET | `/api/decisoes-172/compras-email` | permissao | 401 | 403 | 200 | auth | — |
| POST | `/api/decisoes-172/compras-email` | permissao | 401 | 403 | 200 | auth | — |
| POST | `/api/decisoes-172/compras/:id/enviar-fornecedor` | permissao | 401 | 403 | 409 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| GET | `/api/decisoes-178` | permissao | 401 | 403 | 200 | auth | — |
| POST | `/api/decisoes-178/aplicar` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/reservas-174/meta` | login | 401 | 200 | 200 | auth | reservas.criar, reservas.ver |
| GET | `/api/reservas-174/mapa` | login | 401 | 200 | 200 | auth | reservas.ver |
| GET | `/api/reservas-174/kanban` | login | 401 | 200 | 200 | auth | reservas.ver |
| GET | `/api/reservas-174/lista` | login | 401 | 200 | 200 | auth | reservas.ver |
| GET | `/api/reservas-174/lista.csv` | login | 401 | 200 | 200 | auth | reservas.ver |
| GET | `/api/reservas-174/lista.pdf` | login | 401 | 200 | 200 | auth | reservas.ver |
| GET | `/api/reservas-174/veiculos-disponiveis` | login | 401 | 400 | 400 | auth | reservas.ver |
| GET | `/api/reservas-174/reservas/:id/veiculo` | login | 401 | 200 | 200 | auth | reservas.ver |
| PUT | `/api/reservas-174/reservas/:id/veiculo` | login | 401 | 400 | 400 | auth | reservas.criar |
| POST | `/api/faturamento/rascunhos/:id/alterar-empresa` | permissao | 401 | 403 | 400 | auth | faturamento.emitir, faturamento.substituir |
| GET | `/api/faturamento/rascunhos/:id/trocas-empresa` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| POST | `/api/faturamento/faturas/:id/substituir` | permissao | 401 | 403 | 400 | auth | faturamento.emitir, faturamento.substituir, faturamento.ver |
| POST | `/api/faturamento/faturas/:id/alterar-empresa` | permissao | 401 | 403 | 400 | auth | faturamento.emitir, faturamento.substituir, faturamento.ver |
| GET | `/api/faturamento/faturas/:id/substituicoes` | permissao | 401 | 403 | 200 | auth | faturamento.emitir, faturamento.substituir, faturamento.ver |
| GET | `/api/crm-174/carteira` | login | 401 | 200 | 200 | auth | crm.ver |
| POST | `/api/crm-174/carteira/transferir` | permissao | 401 | 403 | 400 | auth | crm.carteira |
| GET | `/api/crm-174/carteira/historico` | login | 401 | 200 | 200 | auth | crm.ver |
| GET | `/api/crm-174/condutores/:kind/:id/anexos` | login | 401 | 400 | 400 | auth | docs.ver |
| POST | `/api/crm-174/condutores/:kind/:id/anexos` | login | 401 | 400 | 400 | auth, <anonymous> | crm.editar |
| POST | `/api/crm-174/anexos/:docId/retirar` | login | 401 | 400 | 400 | auth | crm.editar |
| GET | `/api/crm-174/anexos/:docId/arquivo` | login | 401 | 500 | 500 | auth | docs.ver |
| GET | `/api/reservas-175/reservas/:id/documentos` | login | 401 | 200 | 200 | auth | reservas.criar, reservas.ver |
| GET | `/api/reservas-175/reservas/:id/anexos` | login | 401 | 200 | 200 | auth | reservas.ver |
| POST | `/api/reservas-175/reservas/:id/anexos` | login | 401 | 400 | 400 | auth, up | reservas.criar |
| POST | `/api/reservas-175/anexos/:aid/retirar` | login | 401 | 400 | 400 | auth | reservas.criar |
| GET | `/api/reservas-175/anexos/:aid/arquivo` | login | 401 | 500 | 500 | auth | reservas.ver |
| GET | `/api/reservas-175/reservas/:id/pdf` | login | 401 | 200 | 200 | auth | reservas.ver |
| POST | `/api/reservas-175/reservas/:id/email` | login | 401 | 400 | 400 | auth | reservas.criar |
| GET | `/api/regional-183/opcoes` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/tarifa-calendario/posso` | login | 401 | 200 | 200 | auth | precos.calendario |
| GET | `/api/tarifa-calendario` | permissao | 401 | 403 | 200 | auth | precos.calendario |
| PUT | `/api/tarifa-calendario/config` | permissao | 401 | 403 | 200 | auth | precos.calendario |
| GET | `/api/tarifa-calendario/previa` | permissao | 401 | 403 | 400 | auth | precos.calendario |
| POST | `/api/tarifa-calendario/datas` | permissao | 401 | 403 | 400 | auth | precos.calendario |
| PUT | `/api/tarifa-calendario/datas/:id` | permissao | 401 | 403 | 200 | auth | precos.calendario |
| DELETE | `/api/tarifa-calendario/datas/:id` | permissao | 401 | 403 | 200 | auth | precos.calendario |
| GET | `/api/sistema-176/minha-senha` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/sistema-176/senha` | permissao | 401 | 403 | 200 | auth | — |
| PUT | `/api/sistema-176/senha` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/sistema-176/regionais` | permissao | 401 | 403 | 200 | auth | empresas.gerenciar |
| POST | `/api/sistema-176/regionais` | permissao | 401 | 403 | 400 | auth | empresas.gerenciar |
| PUT | `/api/sistema-176/regionais/:id` | permissao | 401 | 403 | 200 | auth | empresas.gerenciar |
| GET | `/api/sistema-176/preferencias` | login | 401 | 200 | 200 | auth | — |
| PUT | `/api/sistema-176/preferencias` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/sistema-176/logos` | permissao | 401 | 403 | 200 | auth | empresas.gerenciar |
| POST | `/api/sistema-176/logos` | permissao | 401 | 403 | 409 | auth, up | empresas.gerenciar |
| DELETE | `/api/sistema-176/logos` | permissao | 401 | 403 | 404 | auth | empresas.gerenciar |
| GET | `/api/sistema-176/logos/arquivo` | permissao | 401 | 403 | 404 | auth | empresas.gerenciar |
| GET | `/api/frente-176/reservas/:id/whatsapp` | login | 401 | 200 | 200 | auth | reservas.criar, reservas.ver |
| POST | `/api/frente-176/reservas/:id/whatsapp` | login | 401 | 400 | 400 | auth | reservas.criar |
| GET | `/api/frente-176/financeiro/sugestoes-apolice` | permissao | 401 | 403 | 200 | auth | financeiro.editar, financeiro.ver, frota.editar, frota.ver |
| GET | `/api/locavia-186/meta` | login | 401 | 200 | 200 | auth | compras.gerenciar, compras.nf_entrada, crm.editar, crm.ver, financeiro.ver, fornecedores.aprovar, frota.editar, frota.ver, juridico.gerenciar, juridico.ver, locacoes.gerenciar, manutencao.ver, reservas.criar, reservas.ver |
| GET | `/api/locavia-186/impressos/fechamento/:id.:fmt` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/locavia-186/impressos/os/:id.:fmt` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/locavia-186/impressos/os.:fmt` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/locavia-186/impressos/nf-entrada.:fmt` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/locavia-186/impressos/preventiva.:fmt` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/locavia-186/impressos/planos-preventiva.:fmt` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/locavia-186/multas-a-vencer` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/locavia-186/tabelas/:kind` | login | 401 | 404 | 404 | auth | reservas.ver |
| POST | `/api/locavia-186/tabelas/:kind` | permissao | 401 | 403 | 404 | auth | locacoes.gerenciar |
| PUT | `/api/locavia-186/tabelas/:kind/:id` | permissao | 401 | 403 | 404 | auth | locacoes.gerenciar |
| GET | `/api/locavia-186/reservas/:id` | login | 401 | 200 | 200 | auth | reservas.criar, reservas.ver |
| PUT | `/api/locavia-186/reservas/:id` | login | 401 | 200 | 200 | auth | reservas.criar, reservas.ver |
| GET | `/api/locavia-186/ocorrencias` | login | 401 | 200 | 200 | auth | reservas.ver |
| POST | `/api/locavia-186/ocorrencias` | login | 401 | 400 | 400 | auth | reservas.criar |
| GET | `/api/locavia-186/ocorrencias.:fmt` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/locavia-186/clientes/:id/condutores` | login | 401 | 200 | 200 | auth | crm.ver |
| POST | `/api/locavia-186/clientes/:id/condutores/:did/principal` | login | 401 | 200 | 200 | auth | crm.editar, crm.ver |
| POST | `/api/locavia-186/fornecedores` | permissao | 401 | 403 | 400 | auth | fornecedores.aprovar |
| GET | `/api/locavia-186/fornecedores/:id` | permissao | 401 | 403 | 200 | auth | fornecedores.aprovar |
| PUT | `/api/locavia-186/fornecedores/:id` | permissao | 401 | 403 | 400 | auth | fornecedores.aprovar |
| POST | `/api/locavia-186/fornecedores/:id/gerar-cliente` | permissao | 401 | 403 | 400 | auth | crm.editar, fornecedores.aprovar |
| GET | `/api/locavia-186/pessoas` | login | 401 | 200 | 200 | auth | crm.ver |
| GET | `/api/locavia-186/pessoas.:fmt` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/locavia-186/infracoes` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/locavia-186/infracoes` | permissao | 401 | 403 | 400 | auth | frota.editar |
| PUT | `/api/locavia-186/infracoes/:id` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/locavia-186/multas/:id` | login | 401 | 200 | 200 | auth | frota.ver |
| PUT | `/api/locavia-186/multas/:id/orgao` | permissao | 401 | 403 | 200 | auth | frota.editar, frota.ver |
| POST | `/api/locavia-186/multas/:id/recursos` | permissao | 401 | 403 | 400 | auth | frota.editar |
| PUT | `/api/locavia-186/multas/:id/recursos/:aid` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/locavia-186/frota/carros` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/locavia-186/frota/carros/:id/km` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/locavia-186/frota/km-lote` | permissao | 401 | 403 | 400 | auth | frota.editar |
| POST | `/api/locavia-186/frota/restricao-lote` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/locavia-186/contratos-fornecedor` | permissao | 401 | 403 | 200 | auth | juridico.ver |
| GET | `/api/locavia-186/contratos-fornecedor/:id/itens` | permissao | 401 | 403 | 200 | auth | juridico.ver |
| POST | `/api/locavia-186/contratos-fornecedor/:id/itens` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| PUT | `/api/locavia-186/contratos-fornecedor/:id/itens/:iid` | permissao | 401 | 403 | 200 | auth | juridico.gerenciar, juridico.ver |
| GET | `/api/locavia-186/pagamentos-abertos` | permissao | 401 | 403 | 200 | auth | financeiro.ver |
| GET | `/api/locavia-186/pagamentos-abertos.:fmt` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/crm-196/carteira/restricao` | login | 401 | 200 | 200 | auth | contratos.ver, crm.carteira, crm.editar, crm.ver, docs.ver, frota.ver, reservas.criar, reservas.ver, solicitacoes.atender, solicitacoes.ver |
| PUT | `/api/crm-196/carteira/restricao` | permissao | 401 | 403 | 400 | auth | — |
| PUT | `/api/crm-196/carteira/restritos/:userId` | permissao | 401 | 403 | 400 | auth | — |
| GET | `/api/crm-196/carteira/clientes/:id/acesso` | login | 401 | 200 | 200 | auth | crm.ver |
| GET | `/api/locavia-187/meta` | login | 401 | 200 | 200 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, contratos.emitir, contratos.ver, crm.carteira, crm.ver, estoque.ver, faturamento.ver, financeiro.ver, fornecedores.aprovar, frota.editar, frota.ver, locacoes.fechar, locacoes.gerenciar, manutencao.aprovar, manutencao.editar, manutencao.ver, precos.gerenciar, reservas.ver |
| GET | `/api/locavia-187/multas/:id/anexos` | login | 401 | 200 | 200 | auth | frota.editar, frota.ver |
| POST | `/api/locavia-187/multas/:id/anexos` | permissao | 401 | 403 | 400 | auth, upload | frota.editar |
| GET | `/api/locavia-187/multas/:id/anexos/:fid` | login | 401 | 404 | 404 | auth | frota.ver |
| POST | `/api/locavia-187/multas/:id/anexos/:fid/retirar` | permissao | 401 | 403 | 400 | auth | frota.editar |
| POST | `/api/locavia-187/taxas/:id/replicar` | permissao | 401 | 403 | 409 | auth | frota.editar, frota.ver |
| GET | `/api/locavia-187/requisicoes/:id.pdf` | permissao | 401 | 403 | 200 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| GET | `/api/locavia-187/vendedores` | login | 401 | 200 | 200 | auth | crm.carteira, crm.ver, frota.ver |
| PUT | `/api/locavia-187/vendedores/:id` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/locavia-187/contratos/:id/observacoes` | login | 401 | 200 | 200 | auth | contratos.emitir, contratos.ver |
| POST | `/api/locavia-187/contratos/:id/observacoes` | permissao | 401 | 403 | 400 | auth | contratos.emitir |
| POST | `/api/locavia-187/contratos/:id/observacoes/:nid/retirar` | permissao | 401 | 403 | 409 | auth | contratos.emitir |
| GET | `/api/locavia-187/fechamentos` | login | 401 | 200 | 200 | auth | reservas.ver |
| GET | `/api/locavia-187/fechamentos/:id/pagamento` | login | 401 | 200 | 200 | auth | locacoes.fechar, reservas.ver |
| PUT | `/api/locavia-187/fechamentos/:id/pagamento` | permissao | 401 | 403 | 409 | auth | locacoes.fechar |
| GET | `/api/locavia-187/opcoes` | login | 401 | 200 | 200 | auth | — |
| PUT | `/api/locavia-187/opcoes/:key` | permissao | 401 | 403 | 404 | auth | — |
| GET | `/api/locavia-187/os/encerradas` | permissao | 401 | 403 | 200 | auth | manutencao.aprovar, manutencao.ver |
| POST | `/api/locavia-187/os/:id/reabrir` | permissao | 401 | 403 | 409 | auth | manutencao.aprovar |
| POST | `/api/locavia-187/os/:id/desfazer-cancelamento` | permissao | 401 | 403 | 409 | auth | manutencao.aprovar |
| GET | `/api/locavia-187/os/etapas` | permissao | 401 | 403 | 200 | auth | manutencao.ver |
| GET | `/api/locavia-187/os/:id/etapas` | permissao | 401 | 403 | 200 | auth | manutencao.editar, manutencao.ver |
| PUT | `/api/locavia-187/os/:id/etapas` | permissao | 401 | 403 | 400 | auth | manutencao.editar |
| GET | `/api/locavia-187/modelos` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/locavia-187/modelos/:id/equipamentos` | login | 401 | 200 | 200 | auth | estoque.ver, frota.editar, frota.ver |
| POST | `/api/locavia-187/modelos/:id/equipamentos` | permissao | 401 | 403 | 400 | auth | frota.editar |
| PUT | `/api/locavia-187/modelos/:id/equipamentos/:eid` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/locavia-187/implementos` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/locavia-187/mapas` | permissao | 401 | 403 | 200 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| GET | `/api/locavia-187/mapas/requisicoes` | permissao | 401 | 403 | 200 | auth | compras.gerenciar, compras.solicitar |
| POST | `/api/locavia-187/mapas` | permissao | 401 | 403 | 400 | auth | compras.gerenciar |
| GET | `/api/locavia-187/mapas/:id` | permissao | 401 | 403 | 200 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| GET | `/api/locavia-187/mapas/:id/mapa.csv` | permissao | 401 | 403 | 200 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| POST | `/api/locavia-187/mapas/:id/requisicoes` | permissao | 401 | 403 | 400 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| POST | `/api/locavia-187/mapas/:id/itens/:iid/retirar` | permissao | 401 | 403 | 400 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| POST | `/api/locavia-187/mapas/:id/fornecedores` | permissao | 401 | 403 | 400 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| POST | `/api/locavia-187/mapas/:id/fornecedores/:sid/retirar` | permissao | 401 | 403 | 400 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| PUT | `/api/locavia-187/mapas/:id/fornecedores/:sid/precos` | permissao | 401 | 403 | 400 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| POST | `/api/locavia-187/mapas/:id/aplicar` | permissao | 401 | 403 | 400 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| POST | `/api/locavia-187/mapas/:id/cancelar` | permissao | 401 | 403 | 400 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| GET | `/api/locavia-187/ordens-compra` | permissao | 401 | 403 | 200 | auth | compras.gerenciar, compras.solicitar |
| POST | `/api/locavia-187/ordens-compra/lote` | permissao | 401 | 403 | 400 | auth | compras.gerenciar |
| GET | `/api/locavia-187/multas-modelos` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/locavia-187/multas-modelos` | permissao | 401 | 403 | 400 | auth | — |
| PUT | `/api/locavia-187/multas-modelos/:id` | permissao | 401 | 403 | 400 | auth | — |
| GET | `/api/locavia-187/multas/:id/carta/:tid` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/locavia-187/multas/:id/carta/:tid/carta.pdf` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/locavia-187/relatorios/comparativo-clientes` | permissao | 401 | 403 | 400 | auth | faturamento.ver |
| GET | `/api/locavia-187/relatorios/comparativo-clientes/arquivo` | permissao | 401 | 403 | 400 | auth | faturamento.ver |
| GET | `/api/locavia-187/relatorios/medicoes` | permissao | 401 | 403 | 400 | auth | faturamento.ver |
| GET | `/api/locavia-187/relatorios/medicoes/arquivo` | permissao | 401 | 403 | 400 | auth | faturamento.ver |
| GET | `/api/locavia-187/tarifas` | permissao | 401 | 403 | 200 | auth | precos.gerenciar |
| GET | `/api/locavia-187/tarifas/disponiveis` | login | 401 | 200 | 200 | auth | reservas.criar |
| POST | `/api/locavia-187/tarifas` | permissao | 401 | 403 | 400 | auth | precos.gerenciar |
| GET | `/api/locavia-187/tarifas/:id` | permissao | 401 | 403 | 200 | auth | precos.gerenciar |
| PUT | `/api/locavia-187/tarifas/:id` | permissao | 401 | 403 | 200 | auth | precos.gerenciar |
| PUT | `/api/locavia-187/tarifas/:id/precos` | permissao | 401 | 403 | 400 | auth | precos.gerenciar |
| GET | `/api/locavia-187/fornecedor-solicitacoes` | permissao | 401 | 403 | 200 | auth | compras.gerenciar |
| POST | `/api/locavia-187/fornecedor-solicitacoes/:id/aceitar` | permissao | 401 | 403 | 400 | auth | compras.gerenciar |
| POST | `/api/locavia-187/fornecedor-solicitacoes/:id/recusar` | permissao | 401 | 403 | 400 | auth | compras.gerenciar |
| GET | `/api/docs-email/situacao` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/docs-email/:kind/:id/envios` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/docs-email/:kind/:id` | login | 401 | 404 | 404 | auth | — |
| POST | `/api/docs-email/:kind/:id` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/frota-203/veiculos/:id/cliente-reservado` | login | 401 | 200 | 200 | auth | crm.ver, frota.editar, frota.ver |
| PUT | `/api/frota-203/veiculos/:id/cliente-reservado` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/juridico/meta` | permissao | 401 | 403 | 200 | auth | financeiro.editar, juridico.gerenciar, juridico.ver |
| GET | `/api/juridico/resumo` | permissao | 401 | 403 | 200 | auth | juridico.ver |
| GET | `/api/juridico/cnj` | permissao | 401 | 403 | 200 | auth | juridico.ver |
| GET | `/api/juridico/buscar` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| GET | `/api/juridico/processos` | permissao | 401 | 403 | 200 | auth | juridico.ver |
| POST | `/api/juridico/processos` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| GET | `/api/juridico/processos/:id` | permissao | 401 | 403 | 200 | auth | financeiro.editar, juridico.gerenciar, juridico.ver |
| PUT | `/api/juridico/processos/:id` | permissao | 401 | 403 | 200 | auth | financeiro.editar, juridico.gerenciar, juridico.ver |
| POST | `/api/juridico/processos/:id/situacao` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| POST | `/api/juridico/processos/:id/partes` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| POST | `/api/juridico/processos/:id/andamentos` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| POST | `/api/juridico/processos/:id/audiencias` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| POST | `/api/juridico/processos/:id/prazos` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| POST | `/api/juridico/processos/:id/custos` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| POST | `/api/juridico/processos/:id/documentos` | permissao | 401 | 403 | 400 | auth, multerMiddleware | juridico.gerenciar |
| POST | `/api/juridico/processos/:id/previa` | permissao | 401 | 403 | 400 | auth | juridico.ver |
| POST | `/api/juridico/processos/:id/gerar` | permissao | 401 | 403 | 404 | auth | juridico.gerenciar |
| POST | `/api/juridico/partes/:id/retirar` | permissao | 401 | 403 | 200 | auth | juridico.gerenciar |
| POST | `/api/juridico/andamentos/:id/riscar` | permissao | 401 | 403 | 404 | auth | juridico.gerenciar |
| PUT | `/api/juridico/audiencias/:id` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| POST | `/api/juridico/prazos/:id/cumprir` | permissao | 401 | 403 | 409 | auth | juridico.gerenciar |
| POST | `/api/juridico/prazos/:id/reabrir` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| POST | `/api/juridico/prazos/:id/cancelar` | permissao | 401 | 403 | 409 | auth | juridico.gerenciar |
| GET | `/api/juridico/agenda` | permissao | 401 | 403 | 200 | auth | juridico.ver |
| GET | `/api/juridico/prazos/calcular` | permissao | 401 | 403 | 400 | auth | juridico.ver |
| GET | `/api/juridico/feriados` | permissao | 401 | 403 | 200 | auth | juridico.ver |
| POST | `/api/juridico/feriados` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| POST | `/api/juridico/feriados/:id/arquivar` | permissao | 401 | 403 | 200 | auth | juridico.gerenciar |
| GET | `/api/juridico/custos` | permissao | 401 | 403 | 200 | auth | juridico.ver |
| POST | `/api/juridico/custos/:id/cancelar` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| GET | `/api/juridico/documentos/:id/arquivo` | permissao | 401 | 403 | 404 | auth | juridico.ver |
| POST | `/api/juridico/documentos/:id/arquivar` | permissao | 401 | 403 | 200 | auth | juridico.gerenciar |
| GET | `/api/juridico/modelos` | permissao | 401 | 403 | 200 | auth | juridico.ver |
| POST | `/api/juridico/modelos` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| PUT | `/api/juridico/modelos/:id` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| POST | `/api/juridico/modelos/:id/arquivar` | permissao | 401 | 403 | 200 | auth | juridico.gerenciar |
| GET | `/api/juridico/gerados/:id` | permissao | 401 | 403 | 200 | auth | juridico.ver |
| POST | `/api/juridico/gerados/:id/arquivar` | permissao | 401 | 403 | 200 | auth | juridico.gerenciar |
| GET | `/api/juridico/gestao/meta` | permissao | 401 | 403 | 200 | auth | financeiro.ver, juridico.gerenciar, juridico.ver |
| GET | `/api/juridico/contratos-terceiros` | permissao | 401 | 403 | 200 | auth | juridico.ver |
| POST | `/api/juridico/contratos-terceiros` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| GET | `/api/juridico/contratos-terceiros/:id` | permissao | 401 | 403 | 400 | auth | juridico.ver |
| PUT | `/api/juridico/contratos-terceiros/:id` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar, juridico.ver |
| POST | `/api/juridico/contratos-terceiros/:id/alteracao` | permissao | 401 | 403 | 409 | auth | juridico.gerenciar |
| POST | `/api/juridico/contratos-terceiros/:id/situacao` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| POST | `/api/juridico/contratos-terceiros/:id/documentos` | permissao | 401 | 403 | 400 | auth, multerMiddleware | juridico.gerenciar |
| GET | `/api/juridico/contratos-terceiros-documentos/:id/arquivo` | permissao | 401 | 403 | 404 | auth | juridico.ver |
| POST | `/api/juridico/contratos-terceiros-documentos/:id/arquivar` | permissao | 401 | 403 | 200 | auth | juridico.gerenciar |
| GET | `/api/juridico/notificacoes/candidatos` | permissao | 401 | 403 | 200 | auth | financeiro.ver, juridico.ver |
| GET | `/api/juridico/notificacoes` | permissao | 401 | 403 | 400 | auth | juridico.ver |
| POST | `/api/juridico/notificacoes` | permissao | 401 | 403 | 400 | auth | financeiro.ver, juridico.gerenciar |
| GET | `/api/juridico/notificacoes/:id` | permissao | 401 | 403 | 400 | auth | juridico.ver |
| GET | `/api/juridico/notificacoes/:id/pagina` | permissao | 401 | 403 | 200 | auth | juridico.ver |
| POST | `/api/juridico/notificacoes/:id/aprovar` | permissao | 401 | 403 | 409 | auth | juridico.gerenciar |
| POST | `/api/juridico/notificacoes/:id/enviar` | permissao | 401 | 403 | 409 | auth | juridico.gerenciar |
| POST | `/api/juridico/notificacoes/:id/cancelar` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| GET | `/api/juridico/carteira` | permissao | 401 | 403 | 200 | auth | juridico.ver |
| GET | `/api/juridico/relatorio-diretoria` | permissao | 401 | 403 | 200 | auth | juridico.ver |
| GET | `/api/juridico/alertas` | permissao | 401 | 403 | 200 | auth | contratos.ver, crm.editar, crm.ver, docs.ver, frota.ver, juridico.gerenciar, juridico.ver, reservas.criar, reservas.ver, solicitacoes.atender, solicitacoes.ver |
| POST | `/api/juridico/alertas` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| GET | `/api/juridico/notificacoes/:id/pdf` | permissao | 401 | 403 | 200 | auth | juridico.ver |
| GET | `/api/juridico/notificacoes/:id/whatsapp` | permissao | 401 | 403 | 200 | auth | juridico.gerenciar, juridico.ver |
| POST | `/api/juridico/notificacoes/:id/whatsapp` | permissao | 401 | 403 | 409 | auth | juridico.gerenciar |
| GET | `/api/juridico/notificacoes-envios/:id/pdf` | permissao | 401 | 403 | 404 | auth | juridico.ver |
| GET | `/api/contabil/lotes/meta` | permissao | 401 | 403 | 200 | auth | contabil.lancar, contabil.ver |
| PUT | `/api/contabil/lotes/escritorio` | permissao | 401 | 403 | 200 | auth | contabil.lancar |
| GET | `/api/contabil/lotes/conferir` | permissao | 401 | 403 | 400 | auth | contabil.ver |
| GET | `/api/contabil/lotes` | permissao | 401 | 403 | 200 | auth | contabil.ver |
| POST | `/api/contabil/lotes` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| POST | `/api/contabil/lotes/:id/enviado` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| GET | `/api/contabil/lotes/:id/arquivo.zip` | permissao | 401 | 403 | 200 | auth | contabil.ver |
| GET | `/api/contabil/retencoes/contas` | permissao | 401 | 403 | 200 | auth | contabil.lancar, contabil.ver, fiscal.ver |
| PUT | `/api/contabil/retencoes/contas` | permissao | 401 | 403 | 400 | auth | contabil.lancar, contabil.ver, fiscal.ver |
| GET | `/api/contabil/retencoes/previa` | permissao | 401 | 403 | 400 | auth | contabil.ver, fiscal.ver |
| POST | `/api/contabil/retencoes/gerar` | permissao | 401 | 403 | 400 | auth | contabil.lancar, contabil.ver, fiscal.ver |
| GET | `/api/contabil/meta` | permissao | 401 | 403 | 200 | auth | contabil.fechar, contabil.lancar, contabil.ver |
| GET | `/api/contabil/resumo` | permissao | 401 | 403 | 200 | auth | contabil.ver |
| GET | `/api/contabil/contas` | permissao | 401 | 403 | 200 | auth | contabil.ver |
| POST | `/api/contabil/contas` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| PUT | `/api/contabil/contas/:id` | permissao | 401 | 403 | 200 | auth | contabil.lancar |
| POST | `/api/contabil/contas/sugerido` | permissao | 401 | 403 | 200 | auth | contabil.lancar |
| POST | `/api/contabil/contas/importar` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| GET | `/api/contabil/contas/exportar.csv` | permissao | 401 | 403 | 200 | auth | contabil.ver |
| GET | `/api/contabil/lancamentos` | permissao | 401 | 403 | 200 | auth | contabil.ver |
| POST | `/api/contabil/lancamentos` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| POST | `/api/contabil/lancamentos/lancar-lote` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| GET | `/api/contabil/lancamentos/:id` | permissao | 401 | 403 | 200 | auth | contabil.ver |
| PUT | `/api/contabil/lancamentos/:id` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| POST | `/api/contabil/lancamentos/:id/lancar` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| POST | `/api/contabil/lancamentos/:id/descartar` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| POST | `/api/contabil/lancamentos/:id/restaurar` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| POST | `/api/contabil/lancamentos/:id/estornar` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| GET | `/api/contabil/de-para` | permissao | 401 | 403 | 200 | auth | contabil.ver |
| PUT | `/api/contabil/de-para` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| POST | `/api/contabil/gerar` | permissao | 401 | 403 | 200 | auth | contabil.lancar |
| GET | `/api/contabil/periodos` | permissao | 401 | 403 | 200 | auth | contabil.ver |
| POST | `/api/contabil/periodos/fechar` | permissao | 401 | 403 | 400 | auth | contabil.fechar |
| POST | `/api/contabil/periodos/reabrir` | permissao | 401 | 403 | 400 | auth | — |
| GET | `/api/contabil/balancete` | permissao | 401 | 403 | 200 | auth | contabil.ver |
| GET | `/api/contabil/dre` | permissao | 401 | 403 | 200 | auth | contabil.ver |
| GET | `/api/contabil/razao` | permissao | 401 | 403 | 404 | auth | contabil.ver |
| GET | `/api/contabil/relatorios/:kind.:fmt` | permissao | 401 | 403 | 400 | auth | contabil.ver |
| GET | `/api/contabil/exportar/lancamentos.:fmt` | permissao | 401 | 403 | 200 | auth | contabil.ver |
| GET | `/api/contabil/fechamento` | permissao | 401 | 403 | 200 | auth | contabil.fechar, contabil.lancar, contabil.ver |
| PUT | `/api/contabil/fechamento/ajustes` | permissao | 401 | 403 | 200 | auth | contabil.lancar |
| GET | `/api/contabil/fechamento/provisoes/modelos` | permissao | 401 | 403 | 200 | auth | contabil.ver |
| POST | `/api/contabil/fechamento/provisoes/modelos` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| PUT | `/api/contabil/fechamento/provisoes/modelos/:id` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| POST | `/api/contabil/fechamento/provisoes/gerar` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| POST | `/api/contabil/fechamento/depreciacao-veiculos/gerar` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| POST | `/api/contabil/fechamento/baixa-veiculos/gerar` | permissao | 401 | 403 | 200 | auth | contabil.lancar |
| POST | `/api/contabil/fechamento/encerramento/gerar` | permissao | 401 | 403 | 400 | auth | contabil.lancar |
| POST | `/api/contabil/fechamento/encerramento/:id/bloquear` | permissao | 401 | 403 | 400 | auth | contabil.fechar |
| GET | `/api/fiscal/retencoes/meta` | permissao | 401 | 403 | 200 | auth | fiscal.gerenciar, fiscal.ver |
| GET | `/api/fiscal/retencoes/regras` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| POST | `/api/fiscal/retencoes/regras` | permissao | 401 | 403 | 400 | auth | fiscal.gerenciar |
| POST | `/api/fiscal/retencoes/regras/:id/conferir` | permissao | 401 | 403 | 200 | auth | fiscal.gerenciar |
| POST | `/api/fiscal/retencoes/notas/previa` | permissao | 401 | 403 | 400 | auth | fiscal.ver |
| GET | `/api/fiscal/retencoes/notas` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| POST | `/api/fiscal/retencoes/notas` | permissao | 401 | 403 | 400 | auth | fiscal.gerenciar |
| GET | `/api/fiscal/retencoes/notas/exportar.csv` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| GET | `/api/fiscal/retencoes/notas/:id` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| POST | `/api/fiscal/retencoes/notas/:id/pagamento` | permissao | 401 | 403 | 400 | auth | fiscal.gerenciar |
| POST | `/api/fiscal/retencoes/notas/:id/cancelar` | permissao | 401 | 403 | 400 | auth | fiscal.gerenciar |
| GET | `/api/fiscal/retencoes/a-recolher` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| GET | `/api/fiscal/meta` | permissao | 401 | 403 | 200 | auth | contratos.ver, crm.editar, crm.ver, docs.ver, fiscal.gerenciar, fiscal.ver, frota.ver, reservas.criar, reservas.ver, solicitacoes.atender, solicitacoes.ver |
| GET | `/api/fiscal/resumo` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| POST | `/api/fiscal/referencia` | permissao | 401 | 403 | 200 | auth | fiscal.gerenciar |
| GET | `/api/fiscal/tipos-receita` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| PUT | `/api/fiscal/tipos-receita` | permissao | 401 | 403 | 400 | auth | fiscal.gerenciar |
| GET | `/api/fiscal/tabelas` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| POST | `/api/fiscal/tabelas` | permissao | 401 | 403 | 400 | auth | fiscal.gerenciar |
| POST | `/api/fiscal/tabelas/:id/conferir` | permissao | 401 | 403 | 400 | auth | fiscal.gerenciar |
| GET | `/api/fiscal/empresas/:id/config` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| PUT | `/api/fiscal/empresas/:id/config` | permissao | 401 | 403 | 200 | auth | fiscal.gerenciar, fiscal.ver |
| GET | `/api/fiscal/receita-historica` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| POST | `/api/fiscal/receita-historica` | permissao | 401 | 403 | 400 | auth | fiscal.gerenciar |
| GET | `/api/fiscal/apuracao` | permissao | 401 | 403 | 400 | auth | fiscal.ver |
| GET | `/api/fiscal/apuracoes` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| POST | `/api/fiscal/apuracoes` | permissao | 401 | 403 | 400 | auth | fiscal.gerenciar |
| GET | `/api/fiscal/apuracoes/:id` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| POST | `/api/fiscal/apuracoes/:id/conferir` | permissao | 401 | 403 | 400 | auth | fiscal.gerenciar |
| GET | `/api/fiscal/itens` | permissao | 401 | 403 | 400 | auth | fiscal.ver |
| POST | `/api/fiscal/itens/classificar` | permissao | 401 | 403 | 400 | auth | fiscal.gerenciar |
| GET | `/api/fiscal/guias` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| POST | `/api/fiscal/guias` | permissao | 401 | 403 | 400 | auth, multerMiddleware | fiscal.gerenciar |
| POST | `/api/fiscal/guias/:id/anular` | permissao | 401 | 403 | 400 | auth | fiscal.gerenciar |
| GET | `/api/fiscal/guias/:id/arquivo` | permissao | 401 | 403 | 404 | auth | fiscal.ver |
| GET | `/api/fiscal/diferencas` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| GET | `/api/fiscal/obrigacoes` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| POST | `/api/fiscal/obrigacoes` | permissao | 401 | 403 | 400 | auth | fiscal.gerenciar |
| GET | `/api/fiscal/calendario` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| POST | `/api/fiscal/obrigacoes/cumprir` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/fiscal/obrigacoes/cumpridas` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| POST | `/api/fiscal/obrigacoes/cumpridas/:id/desfazer` | permissao | 401 | 403 | 400 | auth | fiscal.gerenciar |
| GET | `/api/fiscal/reforma` | permissao | 401 | 403 | 200 | auth | fiscal.ver |
| GET | `/api/orcamento/meta` | permissao | 401 | 403 | 200 | auth | contabil.ver, financeiro.ver, orcamento.aprovar, orcamento.editar, orcamento.ver, relatorios.ver |
| GET | `/api/orcamento/resumo` | permissao | 401 | 403 | 200 | auth | orcamento.ver |
| GET | `/api/orcamento/centros` | permissao | 401 | 403 | 200 | auth | orcamento.ver |
| POST | `/api/orcamento/centros` | permissao | 401 | 403 | 400 | auth | orcamento.editar |
| PUT | `/api/orcamento/centros/:id` | permissao | 401 | 403 | 200 | auth | orcamento.editar |
| GET | `/api/orcamento/versoes` | permissao | 401 | 403 | 200 | auth | orcamento.ver |
| POST | `/api/orcamento/versoes` | permissao | 401 | 403 | 400 | auth | orcamento.editar |
| GET | `/api/orcamento/versoes/:id` | permissao | 401 | 403 | 200 | auth | orcamento.ver |
| PUT | `/api/orcamento/versoes/:id` | permissao | 401 | 403 | 409 | auth | orcamento.editar |
| PUT | `/api/orcamento/versoes/:id/linhas` | permissao | 401 | 403 | 409 | auth | orcamento.editar |
| POST | `/api/orcamento/versoes/:id/aprovar` | permissao | 401 | 403 | 409 | auth | orcamento.aprovar |
| POST | `/api/orcamento/versoes/:id/revisar` | permissao | 401 | 403 | 400 | auth | orcamento.editar |
| POST | `/api/orcamento/versoes/:id/descartar` | permissao | 401 | 403 | 409 | auth | orcamento.editar |
| POST | `/api/orcamento/versoes/:id/importar` | permissao | 401 | 403 | 409 | auth, multerMiddleware | orcamento.editar |
| GET | `/api/orcamento/versoes/:id/exportar.:fmt` | permissao | 401 | 403 | 400 | auth | orcamento.ver |
| GET | `/api/orcamento/versoes/:id/comparativo` | permissao | 401 | 403 | 200 | auth | financeiro.ver, orcamento.ver |
| GET | `/api/orcamento/versoes/:id/comparativo.:fmt` | permissao | 401 | 403 | 400 | auth | financeiro.ver, orcamento.ver |
| GET | `/api/orcamento/versoes/:id/detalhe` | permissao | 401 | 403 | 200 | auth | financeiro.ver, orcamento.ver |
| GET | `/api/orcamento/relatorios` | permissao | 401 | 403 | 200 | auth | compras.solicitar, contabil.ver, contratos.ver, faturamento.ver, financeiro.ver, frota.ver, juridico.ver, manutencao.ver, orcamento.ver, painel.ver, precos.ver, relatorios.ver, rh.ver, sinistros.ver |
| GET | `/api/orcamento/relatorios/:key` | permissao | 401 | 403 | 404 | auth | relatorios.ver |
| GET | `/api/orcamento/relatorios/:key/exportar.:fmt` | permissao | 401 | 403 | 404 | auth | relatorios.ver |
| GET | `/api/precificacao/visao` | permissao | 401 | 403 | 400 | auth | precos.ver |
| GET | `/api/precificacao/categorias/:id` | permissao | 401 | 403 | 400 | auth | precos.ver |
| PUT | `/api/precificacao/regras/:categoryId` | permissao | 401 | 403 | 400 | auth | precos.aprovar |
| GET | `/api/precificacao/temporadas` | permissao | 401 | 403 | 200 | auth | precos.ver |
| POST | `/api/precificacao/temporadas` | permissao | 401 | 403 | 400 | auth | precos.aprovar |
| PUT | `/api/precificacao/temporadas/:id` | permissao | 401 | 403 | 400 | auth | precos.aprovar |
| POST | `/api/precificacao/simular` | permissao | 401 | 403 | 404 | auth | precos.ver |
| GET | `/api/precificacao/sugestoes` | permissao | 401 | 403 | 200 | auth | precos.ver |
| POST | `/api/precificacao/sugestoes/gerar` | permissao | 401 | 403 | 400 | auth | precos.ver |
| GET | `/api/precificacao/sugestoes/:id` | permissao | 401 | 403 | 200 | auth | precos.ver |
| POST | `/api/precificacao/sugestoes/:id/aceitar` | permissao | 401 | 403 | 409 | auth | precos.aprovar |
| POST | `/api/precificacao/sugestoes/:id/rejeitar` | permissao | 401 | 403 | 409 | auth | precos.aprovar |
| GET | `/api/precificacao/historico` | permissao | 401 | 403 | 200 | auth | precos.ver |
| GET | `/api/compliance/2fa` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/compliance/2fa/iniciar` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/compliance/2fa/confirmar` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/compliance/2fa/desligar` | login | 401 | 409 | 409 | auth | — |
| POST | `/api/compliance/2fa/novos-codigos` | login | 401 | 409 | 409 | auth | — |
| POST | `/api/compliance/2fa/whatsapp/iniciar` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/compliance/2fa/whatsapp/reenviar` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/compliance/2fa/whatsapp/confirmar` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/compliance/2fa/whatsapp/enviar-codigo` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/compliance/equipe` | permissao | 401 | 403 | 200 | auth | — |
| POST | `/api/compliance/equipe/:id/zerar-2fa` | permissao | 401 | 403 | 400 | auth | — |
| PUT | `/api/compliance/equipe/regra-2fa` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/compliance/meta` | permissao | 401 | 403 | 200 | auth | compliance.gerenciar, compliance.ver |
| GET | `/api/compliance/resumo` | permissao | 401 | 403 | 200 | auth | compliance.ver |
| GET | `/api/compliance/riscos` | permissao | 401 | 403 | 200 | auth | compliance.ver |
| GET | `/api/compliance/riscos/mapa` | permissao | 401 | 403 | 200 | auth | compliance.ver |
| POST | `/api/compliance/riscos` | permissao | 401 | 403 | 400 | auth | compliance.gerenciar |
| POST | `/api/compliance/riscos/sugestoes` | permissao | 401 | 403 | 200 | auth | compliance.gerenciar |
| GET | `/api/compliance/riscos/:id` | permissao | 401 | 403 | 200 | auth | compliance.ver |
| PUT | `/api/compliance/riscos/:id` | permissao | 401 | 403 | 200 | auth | compliance.gerenciar, compliance.ver |
| POST | `/api/compliance/riscos/:id/revisar` | permissao | 401 | 403 | 409 | auth | compliance.gerenciar |
| POST | `/api/compliance/riscos/:id/tarefa` | permissao | 401 | 403 | 409 | auth | compliance.gerenciar |
| POST | `/api/compliance/riscos/:id/descartar` | permissao | 401 | 403 | 200 | auth | compliance.gerenciar, compliance.ver |
| GET | `/api/compliance/retencao` | permissao | 401 | 403 | 200 | auth | compliance.ver |
| PUT | `/api/compliance/retencao/:categoria` | permissao | 401 | 403 | 400 | auth | compliance.gerenciar |
| GET | `/api/compliance/retencao/relatorio` | permissao | 401 | 403 | 200 | auth | compliance.ver |
| GET | `/api/compliance/incidentes` | permissao | 401 | 403 | 200 | auth | compliance.ver |
| POST | `/api/compliance/incidentes` | permissao | 401 | 403 | 400 | auth | compliance.gerenciar |
| GET | `/api/compliance/incidentes/:id` | permissao | 401 | 403 | 200 | auth | compliance.ver |
| PUT | `/api/compliance/incidentes/:id` | permissao | 401 | 403 | 200 | auth | compliance.gerenciar, compliance.ver |
| GET | `/api/seguranca/minhas-sessoes` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/seguranca/minhas-sessoes/:id/encerrar` | login | 401 | 200 | 404 | auth | — |
| GET | `/api/seguranca/meta` | permissao | 401 | 403 | 200 | auth | lgpd.atender, seguranca.ver |
| PUT | `/api/seguranca/politica` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/seguranca/bloqueados` | permissao | 401 | 403 | 200 | auth | seguranca.ver |
| POST | `/api/seguranca/bloqueados/:id/desbloquear` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/seguranca/sessoes` | permissao | 401 | 403 | 200 | auth | seguranca.ver |
| POST | `/api/seguranca/sessoes/:id/encerrar` | permissao | 401 | 403 | — | auth | — |
| POST | `/api/seguranca/usuarios/:id/encerrar-sessoes` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/seguranca/perfis` | permissao | 401 | 403 | 200 | auth | assistencia.atender, assistencia.ver, atendimento.gerir, backup.cifra, compliance.gerenciar, compliance.ver, compras.aprovar, compras.gerenciar, compras.nf_entrada, compras.solicitar, contabil.fechar, contabil.lancar, contabil.ver, contratos.emitir, contratos.ver, credito.analisar, crm.carteira, crm.desbloquear, crm.editar, crm.restricao.aprovar, crm.ver, diretoria.ver, docs.validar, docs.ver, email.usar, empresas.acessos, empresas.gerenciar, estoque.ajustar, estoque.movimentar, estoque.ver, faturamento.emitir, faturamento.parametros, faturamento.substituir, faturamento.ver, financeiro.aprovar_despesas, financeiro.aprovar_rascunhos, financeiro.editar, financeiro.negociar, financeiro.reajustar, financeiro.ver, fiscal.gerenciar, fiscal.ver, fleet.aprovar, fleet.editar, fleet.encerrar, fleet.faturar, fleet.ver, fornecedores.aprovar, frota.alienacao, frota.checklist, frota.editar, frota.lote, frota.taxas.pagar, frota.vender, frota.ver, ged.confidencial, ged.gerenciar, ged.ver, governanca.alcadas, governanca.etica, governanca.gerenciar, governanca.ver, integracoes.gerenciar, juridico.gerenciar, juridico.ver, lgpd.atender, licenciamento.gerenciar, licenciamento.ver, licitacoes.editar, licitacoes.ver, lion.faq, lion.faq.revisar, locacoes.fechar, locacoes.gerenciar, logistica.gerenciar, logistica.ver, manutencao.aprovar, manutencao.editar, manutencao.ver, marketing.desconto.aprovar, marketing.gerenciar, marketing.ver, metas.gerenciar, migracao.importar, migracao.ver, orcamento.aprovar, orcamento.editar, orcamento.ver, pagamentos.liberar, painel.ver, patrimonio.gerenciar, patrimonio.ver, precos.acordos, precos.aprovar, precos.calendario, precos.gerenciar, precos.ver, qualidade.gerenciar, qualidade.ver, relatorios.agendar, relatorios.ver, reservas.aprovar, reservas.criar, reservas.ver, rh.aprovar_ferias, rh.escalas, rh.gerenciar, rh.ver, seguranca.ver, sinistros.decidir, sinistros.editar, sinistros.ver, solicitacoes.atender, solicitacoes.ver, webhooks.gerenciar |
| POST | `/api/seguranca/perfis` | permissao | 401 | 403 | 400 | auth | — |
| PUT | `/api/seguranca/perfis/:id` | permissao | 401 | 403 | 400 | auth | — |
| POST | `/api/seguranca/perfis/:id/arquivar` | permissao | 401 | 403 | 200 | auth | — |
| POST | `/api/seguranca/usuarios/:id/aplicar-perfil` | permissao | 401 | 403 | 400 | auth | — |
| GET | `/api/seguranca/matriz` | permissao | 401 | 403 | 200 | auth | assistencia.atender, assistencia.ver, atendimento.gerir, backup.cifra, compliance.gerenciar, compliance.ver, compras.aprovar, compras.gerenciar, compras.nf_entrada, compras.solicitar, contabil.fechar, contabil.lancar, contabil.ver, contratos.emitir, contratos.ver, credito.analisar, crm.carteira, crm.desbloquear, crm.editar, crm.restricao.aprovar, crm.ver, diretoria.ver, docs.validar, docs.ver, email.usar, empresas.acessos, empresas.gerenciar, estoque.ajustar, estoque.movimentar, estoque.ver, faturamento.emitir, faturamento.parametros, faturamento.substituir, faturamento.ver, financeiro.aprovar_despesas, financeiro.aprovar_rascunhos, financeiro.editar, financeiro.negociar, financeiro.reajustar, financeiro.ver, fiscal.gerenciar, fiscal.ver, fleet.aprovar, fleet.editar, fleet.encerrar, fleet.faturar, fleet.ver, fornecedores.aprovar, frota.alienacao, frota.checklist, frota.editar, frota.lote, frota.taxas.pagar, frota.vender, frota.ver, ged.confidencial, ged.gerenciar, ged.ver, governanca.alcadas, governanca.etica, governanca.gerenciar, governanca.ver, integracoes.gerenciar, juridico.gerenciar, juridico.ver, lgpd.atender, licenciamento.gerenciar, licenciamento.ver, licitacoes.editar, licitacoes.ver, lion.faq, lion.faq.revisar, locacoes.fechar, locacoes.gerenciar, logistica.gerenciar, logistica.ver, manutencao.aprovar, manutencao.editar, manutencao.ver, marketing.desconto.aprovar, marketing.gerenciar, marketing.ver, metas.gerenciar, migracao.importar, migracao.ver, orcamento.aprovar, orcamento.editar, orcamento.ver, pagamentos.liberar, painel.ver, patrimonio.gerenciar, patrimonio.ver, precos.acordos, precos.aprovar, precos.calendario, precos.gerenciar, precos.ver, qualidade.gerenciar, qualidade.ver, relatorios.agendar, relatorios.ver, reservas.aprovar, reservas.criar, reservas.ver, rh.aprovar_ferias, rh.escalas, rh.gerenciar, rh.ver, seguranca.ver, sinistros.decidir, sinistros.editar, sinistros.ver, solicitacoes.atender, solicitacoes.ver, webhooks.gerenciar |
| GET | `/api/seguranca/matriz/exportar` | permissao | 401 | 403 | 200 | auth | assistencia.atender, assistencia.ver, atendimento.gerir, backup.cifra, compliance.gerenciar, compliance.ver, compras.aprovar, compras.gerenciar, compras.nf_entrada, compras.solicitar, contabil.fechar, contabil.lancar, contabil.ver, contratos.emitir, contratos.ver, credito.analisar, crm.carteira, crm.desbloquear, crm.editar, crm.restricao.aprovar, crm.ver, diretoria.ver, docs.validar, docs.ver, email.usar, empresas.acessos, empresas.gerenciar, estoque.ajustar, estoque.movimentar, estoque.ver, faturamento.emitir, faturamento.parametros, faturamento.substituir, faturamento.ver, financeiro.aprovar_despesas, financeiro.aprovar_rascunhos, financeiro.editar, financeiro.negociar, financeiro.reajustar, financeiro.ver, fiscal.gerenciar, fiscal.ver, fleet.aprovar, fleet.editar, fleet.encerrar, fleet.faturar, fleet.ver, fornecedores.aprovar, frota.alienacao, frota.checklist, frota.editar, frota.lote, frota.taxas.pagar, frota.vender, frota.ver, ged.confidencial, ged.gerenciar, ged.ver, governanca.alcadas, governanca.etica, governanca.gerenciar, governanca.ver, integracoes.gerenciar, juridico.gerenciar, juridico.ver, lgpd.atender, licenciamento.gerenciar, licenciamento.ver, licitacoes.editar, licitacoes.ver, lion.faq, lion.faq.revisar, locacoes.fechar, locacoes.gerenciar, logistica.gerenciar, logistica.ver, manutencao.aprovar, manutencao.editar, manutencao.ver, marketing.desconto.aprovar, marketing.gerenciar, marketing.ver, metas.gerenciar, migracao.importar, migracao.ver, orcamento.aprovar, orcamento.editar, orcamento.ver, pagamentos.liberar, painel.ver, patrimonio.gerenciar, patrimonio.ver, precos.acordos, precos.aprovar, precos.calendario, precos.gerenciar, precos.ver, qualidade.gerenciar, qualidade.ver, relatorios.agendar, relatorios.ver, reservas.aprovar, reservas.criar, reservas.ver, rh.aprovar_ferias, rh.escalas, rh.gerenciar, rh.ver, seguranca.ver, sinistros.decidir, sinistros.editar, sinistros.ver, solicitacoes.atender, solicitacoes.ver, webhooks.gerenciar |
| GET | `/api/seguranca/auditoria` | permissao | 401 | 403 | 200 | auth | seguranca.ver |
| GET | `/api/seguranca/auditoria/filtros` | permissao | 401 | 403 | 200 | auth | seguranca.ver |
| GET | `/api/seguranca/auditoria/exportar` | permissao | 401 | 403 | 200 | auth | seguranca.ver |
| GET | `/api/seguranca/lgpd/meta` | permissao | 401 | 403 | 200 | auth | lgpd.atender |
| GET | `/api/seguranca/lgpd/pedidos` | permissao | 401 | 403 | 200 | auth | lgpd.atender |
| POST | `/api/seguranca/lgpd/pedidos` | permissao | 401 | 403 | 400 | auth | lgpd.atender |
| GET | `/api/seguranca/lgpd/pedidos/:id` | permissao | 401 | 403 | 200 | auth | lgpd.atender |
| PUT | `/api/seguranca/lgpd/pedidos/:id` | permissao | 401 | 403 | 400 | auth | lgpd.atender |
| POST | `/api/seguranca/lgpd/pedidos/:id/anonimizar` | permissao | 401 | 403 | 400 | auth | lgpd.atender |
| GET | `/api/seguranca/lgpd/pedidos/:id/portabilidade` | permissao | 401 | 403 | 400 | auth | lgpd.atender |
| GET | `/api/seguranca/lgpd/destinatarios` | permissao | 401 | 403 | 200 | auth | lgpd.atender |
| POST | `/api/seguranca/lgpd/pedidos/:id/comunicacoes` | permissao | 401 | 403 | 400 | auth | lgpd.atender |
| GET | `/api/integracoes` | permissao | 401 | 403 | 200 | auth | integracoes.gerenciar |
| GET | `/api/integracoes/meta` | permissao | 401 | 403 | 200 | auth | integracoes.gerenciar |
| GET | `/api/integracoes/resumo` | permissao | 401 | 403 | 200 | auth | integracoes.gerenciar |
| GET | `/api/integracoes/logs` | permissao | 401 | 403 | 200 | auth | integracoes.gerenciar |
| GET | `/api/integracoes/:key` | permissao | 401 | 403 | 404 | auth | integracoes.gerenciar |
| POST | `/api/integracoes/:key/testar` | permissao | 401 | 403 | 404 | auth | integracoes.gerenciar |
| PUT | `/api/integracoes/:key/observacao` | permissao | 401 | 403 | 404 | auth | integracoes.gerenciar |
| PUT | `/api/integracoes/:key/credenciais/:campo` | permissao | 401 | 403 | 404 | auth | integracoes.gerenciar |
| POST | `/api/integracoes/:key/credenciais/:campo/revogar` | permissao | 401 | 403 | 404 | auth | integracoes.gerenciar |
| GET | `/api/pagamentos/config` | permissao | 401 | 403 | 200 | auth | integracoes.gerenciar |
| PUT | `/api/pagamentos/config` | permissao | 401 | 403 | 400 | auth | integracoes.gerenciar |
| POST | `/api/pagamentos/config/token-webhook` | permissao | 401 | 403 | 200 | auth | integracoes.gerenciar |
| POST | `/api/pagamentos/config/testar` | permissao | 401 | 403 | 409 | auth | integracoes.gerenciar |
| GET | `/api/pagamentos/faturas/:id/cobrancas` | permissao | 401 | 403 | 200 | auth | faturamento.emitir, faturamento.ver |
| POST | `/api/pagamentos/faturas/:id/cobrancas` | permissao | 401 | 403 | 400 | auth | faturamento.emitir, faturamento.ver |
| POST | `/api/pagamentos/cobrancas/:id/atualizar` | permissao | 401 | 403 | 409 | auth | faturamento.emitir, faturamento.ver |
| POST | `/api/pagamentos/cobrancas/:id/cancelar` | permissao | 401 | 403 | 400 | auth | faturamento.emitir, faturamento.ver |
| GET | `/api/qualidade/avisos` | permissao | 401 | 403 | 200 | auth | qualidade.gerenciar |
| PUT | `/api/qualidade/avisos` | permissao | 401 | 403 | 200 | auth | qualidade.gerenciar |
| POST | `/api/qualidade/avisos/rodar` | permissao | 401 | 403 | 200 | auth | qualidade.gerenciar |
| GET | `/api/qualidade/avisos/meus` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/qualidade/verificar-certificado/:code` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/qualidade/certificados/:kind/:id` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/qualidade/meta` | login | 401 | 200 | 200 | auth | qualidade.gerenciar, qualidade.ver |
| GET | `/api/qualidade/selo` | login | 401 | 200 | 200 | auth | qualidade.ver |
| GET | `/api/qualidade/minhas` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/qualidade/indicadores` | permissao | 401 | 403 | 200 | auth | qualidade.ver |
| GET | `/api/qualidade/materiais` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/qualidade/materiais` | permissao | 401 | 403 | 400 | auth, <anonymous> | qualidade.gerenciar |
| GET | `/api/qualidade/materiais/:id` | login | 401 | 404 | 200 | auth | qualidade.gerenciar |
| PUT | `/api/qualidade/materiais/:id` | permissao | 401 | 403 | 409 | auth, <anonymous> | qualidade.gerenciar |
| POST | `/api/qualidade/materiais/:id/arquivar` | permissao | 401 | 403 | 200 | auth | qualidade.gerenciar |
| POST | `/api/qualidade/materiais/:id/reativar` | permissao | 401 | 403 | 200 | auth | qualidade.gerenciar |
| POST | `/api/qualidade/materiais/:id/concluir` | login | 401 | 409 | 400 | auth | — |
| GET | `/api/qualidade/materiais/:id/arquivo` | login | 401 | 404 | 404 | auth | qualidade.gerenciar |
| GET | `/api/qualidade/trilhas` | permissao | 401 | 403 | 200 | auth | qualidade.ver |
| POST | `/api/qualidade/trilhas` | permissao | 401 | 403 | 400 | auth | qualidade.gerenciar |
| PUT | `/api/qualidade/trilhas/:id` | permissao | 401 | 403 | 409 | auth | qualidade.gerenciar |
| POST | `/api/qualidade/trilhas/:id/arquivar` | permissao | 401 | 403 | 200 | auth | qualidade.gerenciar |
| GET | `/api/qualidade/registros` | permissao | 401 | 403 | 200 | auth | qualidade.ver |
| GET | `/api/qualidade/externos` | permissao | 401 | 403 | 200 | auth | qualidade.ver |
| POST | `/api/qualidade/externos` | permissao | 401 | 403 | 400 | auth, <anonymous> | qualidade.gerenciar |
| PUT | `/api/qualidade/externos/:id` | permissao | 401 | 403 | 409 | auth, <anonymous> | qualidade.gerenciar |
| POST | `/api/qualidade/externos/:id/arquivar` | permissao | 401 | 403 | 200 | auth | qualidade.gerenciar |
| GET | `/api/qualidade/externos/:id/certificado` | permissao | 401 | 403 | 404 | auth | qualidade.ver |
| GET | `/api/qualidade/pops` | login | 401 | 200 | 200 | auth | qualidade.ver |
| POST | `/api/qualidade/pops` | permissao | 401 | 403 | 400 | auth, <anonymous> | qualidade.gerenciar |
| GET | `/api/qualidade/pops/:id` | login | 401 | 404 | 200 | auth | qualidade.gerenciar, qualidade.ver |
| PUT | `/api/qualidade/pops/:id` | permissao | 401 | 403 | 200 | auth | qualidade.gerenciar, qualidade.ver |
| POST | `/api/qualidade/pops/:id/versoes` | permissao | 401 | 403 | 409 | auth, <anonymous> | qualidade.gerenciar |
| POST | `/api/qualidade/pops/:id/aceitar` | login | 401 | 409 | 409 | auth | — |
| POST | `/api/qualidade/pops/:id/arquivar` | permissao | 401 | 403 | 200 | auth | qualidade.gerenciar, qualidade.ver |
| GET | `/api/qualidade/pops/:id/arquivo` | login | 401 | 404 | 404 | auth | qualidade.gerenciar |
| GET | `/api/qualidade/ncs` | permissao | 401 | 403 | 200 | auth | qualidade.ver |
| POST | `/api/qualidade/ncs` | permissao | 401 | 403 | 400 | auth | qualidade.gerenciar |
| GET | `/api/qualidade/ncs/:id` | permissao | 401 | 403 | 200 | auth | qualidade.ver |
| PUT | `/api/qualidade/ncs/:id` | permissao | 401 | 403 | 409 | auth | qualidade.gerenciar |
| POST | `/api/qualidade/ncs/:id/tarefa` | permissao | 401 | 403 | 409 | auth | qualidade.gerenciar |
| POST | `/api/qualidade/ncs/:id/eficacia` | permissao | 401 | 403 | 409 | auth | qualidade.gerenciar |
| POST | `/api/qualidade/ncs/:id/cancelar` | permissao | 401 | 403 | 409 | auth | qualidade.gerenciar |
| GET | `/api/ged/meta` | permissao | 401 | 403 | 200 | auth | ged.confidencial, ged.gerenciar, ged.ver |
| GET | `/api/ged/resumo` | permissao | 401 | 403 | 200 | auth | ged.ver |
| GET | `/api/ged/pastas` | permissao | 401 | 403 | 200 | auth | ged.ver |
| POST | `/api/ged/pastas` | permissao | 401 | 403 | 400 | auth | ged.gerenciar |
| POST | `/api/ged/pastas/sugeridas` | permissao | 401 | 403 | 200 | auth | ged.gerenciar, ged.ver |
| PUT | `/api/ged/pastas/:id` | permissao | 401 | 403 | 400 | auth | ged.gerenciar |
| POST | `/api/ged/pastas/:id/arquivar` | permissao | 401 | 403 | 200 | auth | ged.gerenciar |
| GET | `/api/ged/busca` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/ged/vencimentos` | login | 401 | 200 | 200 | auth | compras.gerenciar, docs.ver, empresas.gerenciar, ged.ver, juridico.ver, licenciamento.ver, licitacoes.ver, manutencao.ver, patrimonio.ver, qualidade.ver, rh.gerenciar, sinistros.ver |
| GET | `/api/ged/fontes` | login | 401 | 200 | 200 | auth | compras.gerenciar, docs.ver, empresas.gerenciar, ged.ver, juridico.ver, licenciamento.ver, licitacoes.ver, manutencao.ver, patrimonio.ver, qualidade.ver, rh.gerenciar, sinistros.ver |
| GET | `/api/ged/aviso-vencimento` | permissao | 401 | 403 | 200 | auth | ged.gerenciar |
| PUT | `/api/ged/aviso-vencimento` | permissao | 401 | 403 | 200 | auth | ged.gerenciar |
| POST | `/api/ged/aviso-vencimento/rodar` | permissao | 401 | 403 | 409 | auth | ged.gerenciar |
| GET | `/api/ged/retencao` | permissao | 401 | 403 | 200 | auth | ged.gerenciar |
| GET | `/api/ged/modelos` | permissao | 401 | 403 | 200 | auth | ged.ver |
| POST | `/api/ged/modelos` | permissao | 401 | 403 | 400 | auth | ged.gerenciar |
| PUT | `/api/ged/modelos/:id` | permissao | 401 | 403 | 400 | auth | ged.gerenciar |
| POST | `/api/ged/modelos/:id/arquivar` | permissao | 401 | 403 | 200 | auth | ged.gerenciar |
| POST | `/api/ged/modelos/:id/previa` | permissao | 401 | 403 | 200 | auth | ged.ver |
| POST | `/api/ged/modelos/:id/gerar` | permissao | 401 | 403 | 409 | auth | ged.gerenciar |
| GET | `/api/ged/acesso` | permissao | 401 | 403 | 200 | auth | — |
| PUT | `/api/ged/acesso/:userId` | permissao | 401 | 403 | 400 | auth | — |
| GET | `/api/ged/documentos` | permissao | 401 | 403 | 200 | auth | ged.ver |
| POST | `/api/ged/documentos` | permissao | 401 | 403 | 400 | auth, up | ged.gerenciar |
| GET | `/api/ged/documentos/:id` | permissao | 401 | 403 | 200 | auth | ged.gerenciar, ged.ver |
| PUT | `/api/ged/documentos/:id` | permissao | 401 | 403 | 409 | auth | ged.gerenciar |
| POST | `/api/ged/documentos/:id/versoes` | permissao | 401 | 403 | 409 | auth, up | ged.gerenciar |
| POST | `/api/ged/documentos/:id/arquivar` | permissao | 401 | 403 | 400 | auth | ged.gerenciar |
| POST | `/api/ged/documentos/:id/reativar` | permissao | 401 | 403 | 200 | auth | ged.gerenciar, ged.ver |
| POST | `/api/ged/documentos/:id/tarefa-renovacao` | permissao | 401 | 403 | 409 | auth | ged.gerenciar |
| GET | `/api/ged/documentos/:id/arquivo` | permissao | 401 | 403 | 404 | auth | ged.ver |
| GET | `/api/migracao/meta` | permissao | 401 | 403 | 200 | auth | migracao.importar, migracao.ver |
| GET | `/api/migracao/lotes` | permissao | 401 | 403 | 200 | auth | migracao.ver |
| POST | `/api/migracao/lotes` | permissao | 401 | 403 | 400 | auth, up | migracao.importar |
| GET | `/api/migracao/lotes/:id` | permissao | 401 | 403 | 400 | auth | migracao.ver |
| GET | `/api/migracao/lotes/:id/linhas` | permissao | 401 | 403 | 200 | auth | migracao.ver |
| GET | `/api/migracao/lotes/:id/relatorio.csv` | permissao | 401 | 403 | 400 | auth | migracao.ver |
| PUT | `/api/migracao/lotes/:id/mapeamento` | permissao | 401 | 403 | 400 | auth | migracao.importar |
| POST | `/api/migracao/lotes/:id/mapeamento/:mid` | permissao | 401 | 403 | 404 | auth | migracao.importar |
| POST | `/api/migracao/lotes/:id/simular` | permissao | 401 | 403 | 400 | auth | migracao.importar |
| POST | `/api/migracao/lotes/:id/importar` | permissao | 401 | 403 | 400 | auth | migracao.importar |
| GET | `/api/migracao/lotes/:id/desfazer` | permissao | 401 | 403 | 200 | auth | migracao.ver |
| POST | `/api/migracao/lotes/:id/desfazer` | permissao | 401 | 403 | 400 | auth | migracao.importar |
| GET | `/api/migracao/mapeamentos` | permissao | 401 | 403 | 200 | auth | migracao.ver |
| GET | `/api/migracao/numeracao` | permissao | 401 | 403 | 200 | auth | migracao.ver |
| PUT | `/api/migracao/numeracao/contrato` | permissao | 401 | 403 | 400 | auth | migracao.importar |
| PUT | `/api/migracao/numeracao/cnpj/:entityId` | permissao | 401 | 403 | 400 | auth | migracao.importar |
| GET | `/api/migracao/conferencia` | permissao | 401 | 403 | 200 | auth | migracao.ver |
| GET | `/api/migracao/conferencia-locavia` | permissao | 401 | 403 | 200 | auth | migracao.ver |
| GET | `/api/migracao/lotes/:id/conferencia` | permissao | 401 | 403 | 200 | auth | migracao.ver |
| GET | `/api/migracao/origem` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/migracao/origem/busca` | permissao | 401 | 403 | 200 | auth | migracao.ver |
| POST | `/api/migracao/anexos/simular` | login | 401 | 400 | 400 | auth, upMany | — |
| POST | `/api/migracao/anexos/importar` | login | 401 | 400 | 400 | auth, upMany | — |
| GET | `/api/migracao/anexos/:id` | login | 401 | 404 | 404 | auth | migracao.ver |
| GET | `/api/migracao/historico` | permissao | 401 | 403 | 200 | auth | migracao.ver |
| GET | `/api/fleet-master/meta` | permissao | 401 | 403 | 200 | auth | faturamento.emitir, fleet.aprovar, fleet.editar, fleet.encerrar, fleet.faturar, fleet.ver |
| PUT | `/api/fleet-master/config` | permissao | 401 | 403 | 200 | auth | fleet.aprovar |
| GET | `/api/fleet-master/bloqueio` | permissao | 401 | 403 | 200 | auth | fleet.ver |
| POST | `/api/fleet-master/desbloqueios` | permissao | 401 | 403 | 400 | auth | fleet.ver |
| POST | `/api/fleet-master/desbloqueios/:id/encerrar` | permissao | 401 | 403 | 409 | auth | fleet.ver |
| GET | `/api/fleet-master/masters` | permissao | 401 | 403 | 200 | auth | fleet.ver |
| POST | `/api/fleet-master/masters` | permissao | 401 | 403 | 400 | auth | fleet.editar |
| GET | `/api/fleet-master/masters/:id` | permissao | 401 | 403 | 404 | auth | fleet.ver |
| PUT | `/api/fleet-master/masters/:id` | permissao | 401 | 403 | 404 | auth | fleet.editar |
| DELETE | `/api/fleet-master/masters/:id` | permissao | 401 | 403 | 404 | auth | fleet.editar |
| POST | `/api/fleet-master/masters/:id/situacao` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/fleet-master/masters/:id/gerar-contratos` | permissao | 401 | 403 | 404 | auth | fleet.editar |
| POST | `/api/fleet-master/masters/:id/primeira-cobranca` | permissao | 401 | 403 | 404 | auth | fleet.faturar |
| POST | `/api/fleet-master/masters/:id/anexos` | permissao | 401 | 403 | 404 | auth, up | fleet.editar |
| POST | `/api/fleet-master/masters/:id/email` | permissao | 401 | 403 | 404 | auth | fleet.editar, fleet.ver |
| GET | `/api/fleet-master/masters/:id/imprimir` | permissao | 401 | 403 | 404 | auth | fleet.ver |
| GET | `/api/fleet-master/anexos/:id` | permissao | 401 | 403 | 404 | auth | fleet.ver |
| POST | `/api/fleet-master/filhos/:kind/:parent` | login | 401 | 404 | 404 | auth | — |
| PUT | `/api/fleet-master/filhos/:kind/item/:id` | login | 401 | 404 | 404 | auth | — |
| DELETE | `/api/fleet-master/filhos/:kind/item/:id` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/fleet-master/contratos` | permissao | 401 | 403 | 200 | auth | fleet.ver |
| GET | `/api/fleet-master/contratos.csv` | permissao | 401 | 403 | 200 | auth | fleet.ver |
| GET | `/api/fleet-master/contratos/:id` | permissao | 401 | 403 | 404 | auth | fleet.ver |
| PUT | `/api/fleet-master/contratos/:id` | permissao | 401 | 403 | 404 | auth | fleet.editar |
| GET | `/api/fleet-master/contratos/:id/imprimir` | permissao | 401 | 403 | 404 | auth | fleet.ver |
| POST | `/api/fleet-master/contratos/:id/email` | permissao | 401 | 403 | 404 | auth | fleet.editar, fleet.ver |
| POST | `/api/fleet-master/contratos/:id/movimentar` | permissao | 401 | 403 | 404 | auth | fleet.editar |
| POST | `/api/fleet-master/contratos/:id/combustivel` | permissao | 401 | 403 | 404 | auth | fleet.editar |
| POST | `/api/fleet-master/contratos/:id/substituir` | permissao | 401 | 403 | 404 | auth | fleet.editar |
| POST | `/api/fleet-master/contratos/:id/cancelar` | permissao | 401 | 403 | 404 | auth | fleet.encerrar |
| POST | `/api/fleet-master/contratos/:id/encerrar/simular` | permissao | 401 | 403 | 404 | auth | fleet.encerrar |
| POST | `/api/fleet-master/contratos/:id/encerrar` | permissao | 401 | 403 | 404 | auth | fleet.encerrar |
| POST | `/api/fleet-master/contratos/:id/reabrir` | permissao | 401 | 403 | 404 | auth | fleet.encerrar |
| POST | `/api/fleet-master/contratos/:id/renovar` | permissao | 401 | 403 | 404 | auth | fleet.editar |
| POST | `/api/fleet-master/calcular` | permissao | 401 | 403 | 400 | auth | fleet.faturar |
| POST | `/api/fleet-master/fechar` | permissao | 401 | 403 | 400 | auth | fleet.faturar |
| POST | `/api/fleet-master/reabrir` | permissao | 401 | 403 | 400 | auth | fleet.faturar |
| POST | `/api/fleet-master/faturar` | permissao | 401 | 403 | 400 | auth | fleet.faturar |
| POST | `/api/fleet-master/faturar-antecipado` | permissao | 401 | 403 | 400 | auth | fleet.faturar |
| GET | `/api/fleet-master/faturas` | permissao | 401 | 403 | 200 | auth | fleet.ver |
| GET | `/api/fleet-master/faturas/:id` | permissao | 401 | 403 | 404 | auth | fleet.ver |
| GET | `/api/fleet-master/faturas/:id/documento` | permissao | 401 | 403 | 404 | auth | fleet.ver |
| POST | `/api/fleet-master/faturas/:id/aprovar` | permissao | 401 | 403 | 404 | auth | fleet.aprovar |
| POST | `/api/fleet-master/faturas/:id/enviar-faturamento` | permissao | 401 | 403 | 404 | auth | faturamento.emitir, fleet.faturar |
| GET | `/api/fleet-master/fatura-faturamento/:invoiceId/vinculo` | permissao | 401 | 403 | 200 | auth | faturamento.ver |
| POST | `/api/fleet-master/faturas/:id/descartar` | permissao | 401 | 403 | 404 | auth | fleet.faturar |
| GET | `/api/fleet-master/medicoes` | permissao | 401 | 403 | 200 | auth | fleet.ver |
| POST | `/api/fleet-master/medicoes` | permissao | 401 | 403 | 400 | auth | fleet.faturar |
| GET | `/api/fleet-master/medicoes/:id` | permissao | 401 | 403 | 404 | auth | fleet.ver |
| GET | `/api/fleet-master/medicoes/:id/pdf` | permissao | 401 | 403 | 404 | auth | fleet.ver |
| POST | `/api/fleet-master/medicoes/:id/decidir` | permissao | 401 | 403 | 404 | auth | fleet.aprovar |
| POST | `/api/fleet-master/medicoes/:id/enviar` | permissao | 401 | 403 | 404 | auth | fleet.faturar |
| GET | `/api/fleet-master/tarifas` | permissao | 401 | 403 | 200 | auth | fleet.ver |
| GET | `/api/fleet-master/tarifas.csv` | permissao | 401 | 403 | 200 | auth | fleet.ver |
| POST | `/api/fleet-master/tarifas/importar` | permissao | 401 | 403 | 400 | auth, up | fleet.editar |
| POST | `/api/fleet-master/tarifas` | permissao | 401 | 403 | 400 | auth | fleet.editar |
| PUT | `/api/fleet-master/tarifas/:id` | permissao | 401 | 403 | 404 | auth | fleet.editar |
| DELETE | `/api/fleet-master/tarifas/:id` | permissao | 401 | 403 | 404 | auth | fleet.editar |
| GET | `/api/licenciamento/meta` | permissao | 401 | 403 | 200 | auth | licenciamento.gerenciar, licenciamento.ver |
| GET | `/api/licenciamento/resumo` | permissao | 401 | 403 | 200 | auth | licenciamento.ver |
| GET | `/api/licenciamento/indicadores` | permissao | 401 | 403 | 200 | auth | licenciamento.ver |
| GET | `/api/licenciamento/royalties` | permissao | 401 | 403 | 200 | auth | licenciamento.ver |
| GET | `/api/licenciamento/planos` | permissao | 401 | 403 | 200 | auth | licenciamento.ver |
| POST | `/api/licenciamento/planos` | permissao | 401 | 403 | 400 | auth | licenciamento.gerenciar |
| PUT | `/api/licenciamento/planos/:id` | permissao | 401 | 403 | 400 | auth | licenciamento.gerenciar |
| POST | `/api/licenciamento/planos/:id/arquivar` | permissao | 401 | 403 | 200 | auth | licenciamento.gerenciar |
| GET | `/api/licenciamento/licenciados` | permissao | 401 | 403 | 200 | auth | licenciamento.ver |
| POST | `/api/licenciamento/licenciados` | permissao | 401 | 403 | 400 | auth | licenciamento.gerenciar |
| GET | `/api/licenciamento/licenciados/:id` | permissao | 401 | 403 | 200 | auth | licenciamento.ver |
| PUT | `/api/licenciamento/licenciados/:id` | permissao | 401 | 403 | 400 | auth | licenciamento.gerenciar |
| POST | `/api/licenciamento/licenciados/:id/situacao` | permissao | 401 | 403 | 400 | auth | licenciamento.gerenciar |
| POST | `/api/licenciamento/licenciados/:id/territorios` | permissao | 401 | 403 | 400 | auth | licenciamento.gerenciar |
| POST | `/api/licenciamento/licenciados/:id/documentos` | permissao | 401 | 403 | 400 | auth, up | licenciamento.gerenciar |
| GET | `/api/licenciamento/territorios` | permissao | 401 | 403 | 200 | auth | licenciamento.ver |
| POST | `/api/licenciamento/territorios/:id/remover` | permissao | 401 | 403 | 404 | auth | licenciamento.gerenciar |
| POST | `/api/licenciamento/documentos/:id/arquivar` | permissao | 401 | 403 | 404 | auth | licenciamento.gerenciar |
| GET | `/api/licenciamento/documentos/:id/arquivo` | permissao | 401 | 403 | 404 | auth | licenciamento.ver |
| GET | `/api/licenciamento/devido` | permissao | 401 | 403 | 400 | auth | licenciamento.ver |
| PUT | `/api/licenciamento/devido/:id/base` | permissao | 401 | 403 | 400 | auth | licenciamento.gerenciar |
| GET | `/api/licenciamento/devido.csv` | permissao | 401 | 403 | 400 | auth | licenciamento.ver |
| GET | `/api/licenciamento/meu-plano` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/licenciamento/opcoes` | permissao | 401 | 403 | 200 | auth | licenciamento.gerenciar, licenciamento.ver |
| PUT | `/api/licenciamento/opcoes` | permissao | 401 | 403 | 200 | auth | licenciamento.gerenciar, licenciamento.ver |
| PUT | `/api/licenciamento/planos/:id/limite-modo` | permissao | 401 | 403 | 400 | auth | licenciamento.gerenciar, licenciamento.ver |
| GET | `/api/licenciamento/limites` | permissao | 401 | 403 | 200 | auth | licenciamento.gerenciar, licenciamento.ver |
| GET | `/api/licenciamento/excecoes` | permissao | 401 | 403 | 200 | auth | licenciamento.gerenciar, licenciamento.ver |
| POST | `/api/licenciamento/excecoes` | permissao | 401 | 403 | 404 | auth | licenciamento.gerenciar, licenciamento.ver |
| POST | `/api/licenciamento/excecoes/:id/revogar` | permissao | 401 | 403 | 404 | auth | licenciamento.gerenciar, licenciamento.ver |
| GET | `/api/licenciamento/sobreposicoes` | permissao | 401 | 403 | 200 | auth | licenciamento.gerenciar, licenciamento.ver |
| GET | `/api/licenciamento/sobreposicoes.csv` | permissao | 401 | 403 | 200 | auth | licenciamento.gerenciar, licenciamento.ver |
| GET | `/api/patrimonio/meta` | permissao | 401 | 403 | 200 | auth | contabil.lancar, patrimonio.gerenciar, patrimonio.ver |
| GET | `/api/patrimonio/resumo` | permissao | 401 | 403 | 200 | auth | patrimonio.ver |
| GET | `/api/patrimonio/categorias` | permissao | 401 | 403 | 200 | auth | patrimonio.ver |
| POST | `/api/patrimonio/categorias` | permissao | 401 | 403 | 400 | auth | patrimonio.gerenciar |
| POST | `/api/patrimonio/categorias/sugeridas` | permissao | 401 | 403 | 200 | auth | patrimonio.gerenciar, patrimonio.ver |
| PUT | `/api/patrimonio/categorias/:id` | permissao | 401 | 403 | 200 | auth | patrimonio.gerenciar |
| GET | `/api/patrimonio/bens` | permissao | 401 | 403 | 200 | auth | patrimonio.ver |
| POST | `/api/patrimonio/bens` | permissao | 401 | 403 | 400 | auth | patrimonio.gerenciar |
| GET | `/api/patrimonio/bens/:id` | permissao | 401 | 403 | 200 | auth | contabil.lancar, patrimonio.gerenciar, patrimonio.ver |
| PUT | `/api/patrimonio/bens/:id` | permissao | 401 | 403 | 409 | auth | patrimonio.gerenciar |
| POST | `/api/patrimonio/bens/:id/situacao` | permissao | 401 | 403 | 409 | auth | patrimonio.gerenciar |
| POST | `/api/patrimonio/bens/:id/transferir` | permissao | 401 | 403 | 409 | auth | patrimonio.gerenciar |
| POST | `/api/patrimonio/bens/:id/baixa` | permissao | 401 | 403 | 409 | auth, up | patrimonio.gerenciar |
| POST | `/api/patrimonio/bens/:id/baixa/lancamento` | permissao | 401 | 403 | 400 | auth | contabil.lancar, patrimonio.gerenciar |
| POST | `/api/patrimonio/bens/:id/arquivos` | permissao | 401 | 403 | 400 | auth, up | patrimonio.gerenciar |
| GET | `/api/patrimonio/bens/:id/termo` | permissao | 401 | 403 | 200 | auth | patrimonio.ver |
| GET | `/api/patrimonio/bens/:id/etiqueta` | permissao | 401 | 403 | 200 | auth | patrimonio.ver |
| GET | `/api/patrimonio/etiquetas` | permissao | 401 | 403 | 400 | auth | patrimonio.ver |
| GET | `/api/patrimonio/arquivos/:id` | permissao | 401 | 403 | 404 | auth | patrimonio.ver |
| POST | `/api/patrimonio/arquivos/:id/arquivar` | permissao | 401 | 403 | 200 | auth | contabil.lancar, patrimonio.gerenciar, patrimonio.ver |
| GET | `/api/patrimonio/movimentacoes` | permissao | 401 | 403 | 200 | auth | patrimonio.ver |
| GET | `/api/patrimonio/depreciacao` | permissao | 401 | 403 | 200 | auth | patrimonio.ver |
| POST | `/api/patrimonio/depreciacao/gerar` | permissao | 401 | 403 | 400 | auth | contabil.lancar, patrimonio.gerenciar |
| GET | `/api/patrimonio/inventarios` | permissao | 401 | 403 | 200 | auth | patrimonio.ver |
| POST | `/api/patrimonio/inventarios` | permissao | 401 | 403 | 400 | auth | patrimonio.gerenciar |
| GET | `/api/patrimonio/inventarios/:id` | permissao | 401 | 403 | 200 | auth | patrimonio.ver |
| POST | `/api/patrimonio/inventarios/:id/itens/:assetId` | permissao | 401 | 403 | 409 | auth | patrimonio.gerenciar |
| POST | `/api/patrimonio/inventarios/:id/encerrar` | permissao | 401 | 403 | 200 | auth | patrimonio.gerenciar, patrimonio.ver |
| GET | `/api/patrimonio/relatorios/:kind.csv` | permissao | 401 | 403 | 400 | auth | patrimonio.ver |
| GET | `/api/marketing/meta` | permissao | 401 | 403 | 200 | auth | marketing.desconto.aprovar, marketing.gerenciar, marketing.ver |
| GET | `/api/marketing/resumo` | permissao | 401 | 403 | 200 | auth | marketing.ver |
| GET | `/api/marketing/campanhas` | permissao | 401 | 403 | 200 | auth | marketing.ver |
| POST | `/api/marketing/campanhas` | permissao | 401 | 403 | 400 | auth | marketing.gerenciar |
| PUT | `/api/marketing/campanhas/:id` | permissao | 401 | 403 | 400 | auth | marketing.gerenciar |
| GET | `/api/marketing/cupons` | permissao | 401 | 403 | 200 | auth | marketing.ver |
| POST | `/api/marketing/cupons` | permissao | 401 | 403 | 400 | auth | marketing.gerenciar |
| PUT | `/api/marketing/cupons/:id` | permissao | 401 | 403 | 400 | auth | marketing.gerenciar |
| POST | `/api/marketing/cupons/validar` | permissao | 401 | 403 | 200 | auth | marketing.ver |
| GET | `/api/marketing/usos` | permissao | 401 | 403 | 200 | auth | marketing.ver |
| POST | `/api/marketing/usos` | permissao | 401 | 403 | 400 | auth | marketing.gerenciar, marketing.ver |
| POST | `/api/marketing/usos/:id/decidir` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/marketing/usos/:id/alcada` | permissao | 401 | 403 | 200 | auth | marketing.ver |
| GET | `/api/marketing/origens` | permissao | 401 | 403 | 200 | auth | marketing.ver |
| POST | `/api/marketing/origens` | login | 401 | 400 | 400 | auth | marketing.gerenciar |
| GET | `/api/marketing/origens/opcoes` | login | 401 | 200 | 200 | auth | marketing.gerenciar |
| GET | `/api/marketing/origens/propria` | login | 401 | 400 | 400 | auth | marketing.gerenciar |
| GET | `/api/marketing/origens/buscar` | login | 401 | 200 | 200 | auth | marketing.gerenciar |
| GET | `/api/marketing/relatorio` | permissao | 401 | 403 | 200 | auth | marketing.ver |
| GET | `/api/marketing/relatorio.csv` | permissao | 401 | 403 | 200 | auth | marketing.ver |
| GET | `/api/marketing/crescimento` | permissao | 401 | 403 | 200 | auth | crm.editar, marketing.desconto.aprovar, marketing.gerenciar, marketing.ver |
| GET | `/api/marketing/consentimentos` | permissao | 401 | 403 | 200 | auth | marketing.ver |
| GET | `/api/marketing/consentimentos/:customerId` | permissao | 401 | 403 | 400 | auth | marketing.ver |
| POST | `/api/marketing/consentimentos` | login | 401 | 404 | 404 | auth | crm.editar |
| GET | `/api/marketing/envios` | permissao | 401 | 403 | 200 | auth | marketing.ver |
| POST | `/api/marketing/envios/previa` | permissao | 401 | 403 | 404 | auth | — |
| POST | `/api/marketing/envios` | permissao | 401 | 403 | 404 | auth | — |
| GET | `/api/marketing/indicacoes` | permissao | 401 | 403 | 200 | auth | marketing.ver |
| POST | `/api/marketing/indicacoes` | login | 401 | 404 | 404 | auth | crm.editar |
| GET | `/api/marketing/indicacoes/programa` | permissao | 401 | 403 | 200 | auth | marketing.ver |
| PUT | `/api/marketing/indicacoes/programa` | permissao | 401 | 403 | 200 | auth | marketing.gerenciar, marketing.ver |
| POST | `/api/marketing/indicacoes/codigo` | login | 401 | 404 | 404 | auth | crm.editar |
| POST | `/api/marketing/indicacoes/:id/aprovar` | permissao | 401 | 403 | 400 | auth | marketing.desconto.aprovar |
| POST | `/api/marketing/indicacoes/:id/decidir` | permissao | 401 | 403 | 400 | auth | marketing.gerenciar |
| GET | `/api/marketing/nps-automatico` | permissao | 401 | 403 | 200 | auth | marketing.ver |
| PUT | `/api/marketing/nps-automatico` | permissao | 401 | 403 | 400 | auth | marketing.gerenciar |
| GET | `/api/marketing/calendario` | permissao | 401 | 403 | 200 | auth | marketing.ver |
| POST | `/api/marketing/calendario` | permissao | 401 | 403 | 400 | auth | marketing.gerenciar |
| PUT | `/api/marketing/calendario/:id` | permissao | 401 | 403 | 400 | auth | marketing.gerenciar |
| GET | `/api/marketing/beneficios/disponiveis` | permissao | 401 | 403 | 200 | auth | faturamento.emitir |
| GET | `/api/marketing/beneficios/lancamentos` | permissao | 401 | 403 | 200 | auth | marketing.ver |
| GET | `/api/marketing/beneficios/cobranca/:id` | permissao | 401 | 403 | 200 | auth | financeiro.editar |
| POST | `/api/marketing/beneficios/cobranca/:id` | permissao | 401 | 403 | 409 | auth, jsonParser | financeiro.editar |
| POST | `/api/marketing/beneficios/cobranca/:id/desfazer` | permissao | 401 | 403 | 409 | auth, jsonParser | financeiro.editar |
| GET | `/api/marketing/pedidos/:id/marketing` | login | 401 | 200 | 200 | <anonymous>, auth | marketing.gerenciar, reservas.ver |
| GET | `/api/alcadas/meta` | login | 401 | 200 | 200 | auth | governanca.alcadas |
| GET | `/api/alcadas/resumo` | login | 401 | 200 | 200 | auth | compras.aprovar, estoque.ajustar, financeiro.aprovar_despesas, governanca.alcadas, manutencao.aprovar, marketing.desconto.aprovar, orcamento.aprovar, precos.aprovar |
| GET | `/api/alcadas/niveis` | permissao | 401 | 403 | 200 | auth | governanca.alcadas |
| POST | `/api/alcadas/niveis` | permissao | 401 | 403 | 400 | auth | governanca.alcadas |
| PUT | `/api/alcadas/niveis/:id` | permissao | 401 | 403 | 400 | auth | governanca.alcadas |
| GET | `/api/alcadas/regras` | permissao | 401 | 403 | 200 | auth | governanca.alcadas |
| POST | `/api/alcadas/regras` | permissao | 401 | 403 | 400 | auth | governanca.alcadas |
| PUT | `/api/alcadas/regras/:id` | permissao | 401 | 403 | 400 | auth | governanca.alcadas |
| GET | `/api/alcadas/fila` | login | 401 | 200 | 200 | auth | compras.aprovar, estoque.ajustar, financeiro.aprovar_despesas, manutencao.aprovar, marketing.desconto.aprovar, orcamento.aprovar, precos.aprovar |
| GET | `/api/alcadas/autoaprovacoes` | permissao | 401 | 403 | 200 | auth | diretoria.ver |
| POST | `/api/alcadas/autoaprovacoes/:id/conferir` | permissao | 401 | 403 | 409 | auth | diretoria.ver |
| GET | `/api/alcadas/historico` | permissao | 401 | 403 | 200 | auth | governanca.alcadas |
| GET | `/api/email/meta` | login | 401 | 200 | 200 | auth | email.usar |
| GET | `/api/email/selo` | login | 401 | 200 | 200 | auth | email.usar |
| GET | `/api/email/equipe` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/email/compartilhadas` | permissao | 401 | 403 | 200 | auth | contratos.ver, crm.editar, crm.ver, docs.ver, email.usar, frota.ver, reservas.criar, reservas.ver, solicitacoes.atender, solicitacoes.ver |
| PUT | `/api/email/contas/:id/membros` | permissao | 401 | 403 | 200 | auth | email.usar |
| GET | `/api/email/contas` | permissao | 401 | 403 | 200 | auth | email.usar |
| POST | `/api/email/contas` | permissao | 401 | 403 | 400 | auth | email.usar |
| PUT | `/api/email/contas/:id` | permissao | 401 | 403 | 200 | auth | email.usar |
| POST | `/api/email/contas/:id/desligar` | permissao | 401 | 403 | 200 | auth | email.usar |
| POST | `/api/email/contas/:id/testar` | permissao | 401 | 403 | 400 | auth | email.usar |
| POST | `/api/email/contas/:id/sincronizar` | permissao | 401 | 403 | 400 | auth | email.usar |
| GET | `/api/email/contas/:id/conversas` | permissao | 401 | 403 | 404 | auth | email.usar |
| POST | `/api/email/contas/:id/enviar` | permissao | 401 | 403 | 404 | auth, up | email.usar |
| GET | `/api/email/mensagens/:id/conversa` | permissao | 401 | 403 | 404 | auth | email.usar |
| POST | `/api/email/mensagens/:id/lida` | permissao | 401 | 403 | 404 | auth | email.usar |
| GET | `/api/email/mensagens/:id/corpo` | permissao | 401 | 403 | 404 | auth | email.usar |
| GET | `/api/email/anexos/:id` | permissao | 401 | 403 | 404 | auth | email.usar |
| GET | `/api/email/cliente/:id` | permissao | 401 | 403 | 200 | auth | email.usar |
| GET | `/api/diretoria/meta` | permissao | 401 | 403 | 200 | auth | contabil.ver, diretoria.ver, faturamento.ver, financeiro.ver, frota.ver, orcamento.ver, painel.ver |
| GET | `/api/diretoria/painel` | permissao | 401 | 403 | 200 | auth | compliance.ver, compras.aprovar, contabil.ver, diretoria.ver, estoque.ajustar, faturamento.ver, financeiro.aprovar_despesas, financeiro.ver, fiscal.ver, frota.ver, governanca.etica, governanca.ver, integracoes.gerenciar, juridico.ver, manutencao.aprovar, manutencao.ver, marketing.desconto.aprovar, orcamento.aprovar, orcamento.ver, painel.ver, precos.aprovar, precos.ver, qualidade.ver, rh.ver |
| GET | `/api/diretoria/exportar.:fmt` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/bi/meta` | login | 401 | 200 | 200 | auth | contratos.ver, crm.editar, crm.ver, docs.ver, faturamento.ver, frota.ver, metas.gerenciar, painel.ver, relatorios.agendar, relatorios.ver, reservas.criar, reservas.ver, solicitacoes.atender, solicitacoes.ver |
| GET | `/api/bi/indicadores` | permissao | 401 | 403 | 200 | auth | faturamento.ver, frota.ver, painel.ver, relatorios.ver |
| GET | `/api/bi/indicadores.:fmt` | permissao | 401 | 403 | 400 | auth | faturamento.ver, frota.ver, painel.ver, relatorios.ver |
| GET | `/api/bi/metas` | login | 401 | 200 | 200 | auth | metas.gerenciar |
| POST | `/api/bi/metas` | permissao | 401 | 403 | 400 | auth | metas.gerenciar |
| POST | `/api/bi/metas/copiar` | permissao | 401 | 403 | 400 | auth | metas.gerenciar |
| PUT | `/api/bi/metas/:id` | permissao | 401 | 403 | 400 | auth | metas.gerenciar |
| GET | `/api/bi/salvos` | permissao | 401 | 403 | 200 | auth | relatorios.ver |
| POST | `/api/bi/salvos/previa` | permissao | 401 | 403 | 404 | auth | relatorios.ver |
| POST | `/api/bi/salvos` | permissao | 401 | 403 | 400 | auth | relatorios.ver |
| PUT | `/api/bi/salvos/:id` | permissao | 401 | 403 | 404 | auth | relatorios.ver |
| GET | `/api/bi/salvos/:id` | permissao | 401 | 403 | 404 | auth | relatorios.ver |
| GET | `/api/bi/salvos/:id/exportar.:fmt` | permissao | 401 | 403 | 404 | auth | relatorios.ver |
| GET | `/api/bi/agendamentos` | permissao | 401 | 403 | 400 | auth | relatorios.agendar, relatorios.ver |
| POST | `/api/bi/agendamentos` | permissao | 401 | 403 | 404 | auth | relatorios.agendar, relatorios.ver |
| PUT | `/api/bi/agendamentos/:id` | permissao | 401 | 403 | 404 | auth | relatorios.agendar, relatorios.ver |
| POST | `/api/bi/agendamentos/:id/enviar` | permissao | 401 | 403 | 400 | auth | relatorios.agendar, relatorios.ver |
| GET | `/api/relatorios/favoritos` | permissao | 401 | 403 | 200 | auth | relatorios.ver |
| POST | `/api/relatorios/favoritos` | permissao | 401 | 403 | 404 | auth | relatorios.ver |
| POST | `/api/relatorios/favoritos/:id/remover` | permissao | 401 | 403 | 404 | auth | relatorios.ver |
| GET | `/api/painel/resumo` | login | 401 | 200 | 200 | auth | compras.aprovar, crm.editar, diretoria.ver, docs.validar, email.usar, empresas.gerenciar, faturamento.emitir, faturamento.ver, financeiro.aprovar_despesas, financeiro.editar, financeiro.ver, fornecedores.aprovar, frota.editar, frota.ver, ged.ver, governanca.etica, governanca.ver, licitacoes.ver, manutencao.aprovar, orcamento.aprovar, precos.aprovar, reservas.aprovar, reservas.criar, reservas.ver, rh.aprovar_ferias, rh.ver, solicitacoes.ver |
| GET | `/api/painel/preferencias` | login | 401 | 200 | 200 | auth | compras.aprovar, crm.editar, diretoria.ver, docs.validar, email.usar, empresas.gerenciar, faturamento.emitir, faturamento.ver, financeiro.aprovar_despesas, financeiro.editar, financeiro.ver, fornecedores.aprovar, frota.editar, frota.ver, ged.ver, governanca.etica, governanca.ver, licitacoes.ver, manutencao.aprovar, orcamento.aprovar, precos.aprovar, reservas.aprovar, reservas.criar, reservas.ver, rh.aprovar_ferias, rh.ver, solicitacoes.ver |
| PUT | `/api/painel/preferencias` | login | 401 | 200 | 200 | auth | compras.aprovar, crm.editar, diretoria.ver, docs.validar, email.usar, empresas.gerenciar, faturamento.emitir, faturamento.ver, financeiro.aprovar_despesas, financeiro.editar, financeiro.ver, fornecedores.aprovar, frota.editar, frota.ver, ged.ver, governanca.etica, governanca.ver, licitacoes.ver, manutencao.aprovar, orcamento.aprovar, precos.aprovar, reservas.aprovar, reservas.criar, reservas.ver, rh.aprovar_ferias, rh.ver, solicitacoes.ver |
| DELETE | `/api/painel/preferencias` | login | 401 | 200 | 200 | auth | compras.aprovar, crm.editar, diretoria.ver, docs.validar, email.usar, empresas.gerenciar, faturamento.emitir, faturamento.ver, financeiro.aprovar_despesas, financeiro.editar, financeiro.ver, fornecedores.aprovar, frota.editar, frota.ver, ged.ver, governanca.etica, governanca.ver, licitacoes.ver, manutencao.aprovar, orcamento.aprovar, precos.aprovar, reservas.aprovar, reservas.criar, reservas.ver, rh.aprovar_ferias, rh.ver, solicitacoes.ver |
| POST | `/api/painel/integridade-rotulos` | permissao | 401 | 403 | 200 | auth | seguranca.ver |
| GET | `/api/busca/abas` | login | 401 | 200 | 200 | auth | financeiro.aprovar_despesas, financeiro.ver, governanca.gerenciar, governanca.ver |
| GET | `/api/busca` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/manual/indice` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/manual/modulo/:id` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/governanca/meta` | login | 401 | 200 | 200 | auth | governanca.etica, governanca.gerenciar, governanca.ver |
| GET | `/api/governanca/resumo` | login | 401 | 200 | 200 | auth | compras.aprovar, diretoria.ver, docs.validar, financeiro.aprovar_despesas, fornecedores.aprovar, governanca.etica, governanca.ver, manutencao.aprovar, orcamento.aprovar, precos.aprovar, reservas.aprovar, rh.aprovar_ferias |
| GET | `/api/governanca/decisoes` | login | 401 | 200 | 200 | auth | compras.aprovar, diretoria.ver, docs.validar, financeiro.aprovar_despesas, fornecedores.aprovar, manutencao.aprovar, orcamento.aprovar, precos.aprovar, reservas.aprovar, rh.aprovar_ferias |
| GET | `/api/governanca/sla` | permissao | 401 | 403 | 200 | auth | compras.aprovar, diretoria.ver, docs.validar, financeiro.ver, fornecedores.aprovar, governanca.gerenciar, governanca.ver, manutencao.ver, precos.ver, reservas.aprovar, rh.ver |
| PUT | `/api/governanca/sla` | permissao | 401 | 403 | 200 | auth | governanca.gerenciar |
| GET | `/api/governanca/reunioes` | login | 401 | 200 | 200 | auth | governanca.gerenciar, governanca.ver |
| POST | `/api/governanca/reunioes` | permissao | 401 | 403 | 400 | auth | governanca.gerenciar |
| GET | `/api/governanca/reunioes/:id` | login | 401 | 404 | 200 | auth | governanca.gerenciar, governanca.ver |
| PUT | `/api/governanca/reunioes/:id` | permissao | 401 | 403 | 409 | auth | governanca.gerenciar |
| POST | `/api/governanca/reunioes/:id/aprovar-ata` | permissao | 401 | 403 | 409 | auth | governanca.gerenciar |
| POST | `/api/governanca/reunioes/:id/retificar` | permissao | 401 | 403 | 409 | auth | governanca.gerenciar |
| POST | `/api/governanca/reunioes/:id/cancelar` | permissao | 401 | 403 | 409 | auth | governanca.gerenciar |
| POST | `/api/governanca/reunioes/:id/ciencia` | login | 401 | 404 | 403 | auth | governanca.ver |
| POST | `/api/governanca/reunioes/:id/deliberacoes` | permissao | 401 | 403 | 400 | auth | governanca.gerenciar |
| GET | `/api/governanca/acoes` | login | 401 | 200 | 200 | auth | governanca.ver |
| POST | `/api/governanca/acoes` | permissao | 401 | 403 | 400 | auth | governanca.gerenciar |
| GET | `/api/governanca/acoes/:id` | login | 401 | 404 | 200 | auth | governanca.gerenciar, governanca.ver |
| PUT | `/api/governanca/acoes/:id` | permissao | 401 | 403 | 409 | auth | governanca.gerenciar |
| POST | `/api/governanca/acoes/:id/acompanhamento` | login | 401 | 404 | 409 | auth | governanca.gerenciar |
| POST | `/api/governanca/acoes/:id/concluir` | login | 401 | 404 | 409 | auth | governanca.gerenciar |
| POST | `/api/governanca/acoes/:id/cancelar` | permissao | 401 | 403 | 409 | auth | governanca.gerenciar |
| POST | `/api/governanca/acoes/:id/tarefa` | permissao | 401 | 403 | 409 | auth | governanca.gerenciar |
| GET | `/api/governanca/obrigacoes` | login | 401 | 200 | 200 | auth | governanca.ver |
| POST | `/api/governanca/obrigacoes` | permissao | 401 | 403 | 400 | auth | governanca.gerenciar |
| GET | `/api/governanca/obrigacoes/:id` | login | 401 | 404 | 200 | auth | governanca.gerenciar, governanca.ver |
| PUT | `/api/governanca/obrigacoes/:id` | permissao | 401 | 403 | 409 | auth | governanca.gerenciar |
| POST | `/api/governanca/obrigacoes/:id/cumprir` | login | 401 | 404 | 409 | auth | governanca.gerenciar |
| POST | `/api/governanca/obrigacoes/:id/cancelar` | permissao | 401 | 403 | 409 | auth | governanca.gerenciar |
| POST | `/api/governanca/obrigacoes/:id/tarefa` | permissao | 401 | 403 | 409 | auth | governanca.gerenciar |
| GET | `/api/governanca/permissoes` | permissao | 401 | 403 | 200 | auth | — |
| GET | `/api/governanca/etica/meta` | login | 401 | 200 | 200 | auth | governanca.etica |
| POST | `/api/governanca/etica/relatos` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/governanca/etica/meus` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/governanca/etica/meus/:protocol/mensagens` | login | 401 | 404 | 404 | auth | — |
| POST | `/api/governanca/etica/acompanhar` | login | 401 | 404 | 404 | auth | — |
| POST | `/api/governanca/etica/acompanhar/mensagem` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/governanca/etica/casos` | permissao | 401 | 403 | 200 | auth | governanca.etica |
| GET | `/api/governanca/etica/casos/:id` | permissao | 401 | 403 | 200 | auth | contratos.ver, crm.editar, crm.ver, docs.ver, frota.ver, governanca.etica, reservas.criar, reservas.ver, solicitacoes.atender, solicitacoes.ver |
| PUT | `/api/governanca/etica/casos/:id` | permissao | 401 | 403 | 200 | auth | contratos.ver, crm.editar, crm.ver, docs.ver, frota.ver, governanca.etica, reservas.criar, reservas.ver, solicitacoes.atender, solicitacoes.ver |
| POST | `/api/governanca/etica/casos/:id/mensagens` | permissao | 401 | 403 | 400 | auth | governanca.etica |
| GET | `/api/governanca/avisos` | permissao | 401 | 403 | 200 | auth | governanca.gerenciar |
| PUT | `/api/governanca/avisos` | permissao | 401 | 403 | 200 | auth | governanca.gerenciar |
| POST | `/api/governanca/avisos/rodar` | permissao | 401 | 403 | 200 | auth | governanca.gerenciar |
| GET | `/api/horas-uteis` | login | 401 | 200 | 200 | auth | empresas.gerenciar |
| PUT | `/api/horas-uteis/expediente` | permissao | 401 | 403 | 400 | auth | empresas.gerenciar |
| PUT | `/api/horas-uteis/opcoes` | permissao | 401 | 403 | 200 | auth | empresas.gerenciar |
| GET | `/api/horas-uteis/feriados` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/horas-uteis/feriados` | permissao | 401 | 403 | 400 | auth | empresas.gerenciar |
| POST | `/api/horas-uteis/feriados/:id/arquivar` | permissao | 401 | 403 | 200 | auth | empresas.gerenciar |
| GET | `/api/horas-uteis/simular` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/webhooks-saida/eventos` | permissao | 401 | 403 | 200 | auth | webhooks.gerenciar |
| GET | `/api/webhooks-saida/destinos` | permissao | 401 | 403 | 200 | auth | webhooks.gerenciar |
| POST | `/api/webhooks-saida/destinos` | permissao | 401 | 403 | 400 | auth | webhooks.gerenciar |
| PUT | `/api/webhooks-saida/destinos/:id` | permissao | 401 | 403 | 200 | auth | webhooks.gerenciar |
| POST | `/api/webhooks-saida/destinos/:id/segredo` | permissao | 401 | 403 | 200 | auth | webhooks.gerenciar |
| POST | `/api/webhooks-saida/destinos/:id/testar` | permissao | 401 | 403 | 200 | auth | webhooks.gerenciar |
| GET | `/api/webhooks-saida/entregas` | permissao | 401 | 403 | 200 | auth | webhooks.gerenciar |
| POST | `/api/webhooks-saida/entregas/:id/reenviar` | permissao | 401 | 403 | 200 | auth | webhooks.gerenciar |
| GET | `/api/atendimento/meta` | login | 401 | 200 | 200 | auth | atendimento.gerir |
| GET | `/api/atendimento/filas` | permissao | 401 | 403 | 200 | auth | atendimento.gerir |
| PUT | `/api/atendimento/filas/:dep` | permissao | 401 | 403 | 404 | auth | atendimento.gerir |
| GET | `/api/atendimento/motivos` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/atendimento/motivos` | permissao | 401 | 403 | 400 | auth | atendimento.gerir |
| PUT | `/api/atendimento/motivos/:id` | permissao | 401 | 403 | 200 | auth | atendimento.gerir |
| PUT | `/api/atendimento/motivo-obrigatorio` | permissao | 401 | 403 | 200 | auth | atendimento.gerir |
| GET | `/api/atendimento/respostas` | login | 401 | 200 | 200 | auth | atendimento.gerir |
| PUT | `/api/atendimento/respostas/:id/setor` | permissao | 401 | 403 | 404 | auth | atendimento.gerir |
| GET | `/api/atendimento/relatorio` | permissao | 401 | 403 | 200 | auth | atendimento.gerir |
| GET | `/api/atendimento/relatorio.csv` | permissao | 401 | 403 | 200 | auth | atendimento.gerir |
| GET | `/api/atendimento/horarios` | permissao | 401 | 403 | 200 | auth | atendimento.gerir |
| PUT | `/api/atendimento/horarios/:canal` | permissao | 401 | 403 | 404 | auth | atendimento.gerir |
| GET | `/api/atendimento/horarios/envios` | permissao | 401 | 403 | 200 | auth | atendimento.gerir |
| GET | `/api/atendimento/etiquetas` | permissao | 401 | 403 | 200 | auth | atendimento.gerir |
| PUT | `/api/atendimento/etiquetas/:id/setor` | permissao | 401 | 403 | 404 | auth | atendimento.gerir |
| GET | `/api/atendimento/pesquisa-canal` | permissao | 401 | 403 | 200 | auth | atendimento.gerir |
| PUT | `/api/atendimento/pesquisa-canal/:canal` | permissao | 401 | 403 | 404 | auth | atendimento.gerir |
| GET | `/api/ligacoes/licitacoes/contratos/:id/veiculos` | permissao | 401 | 403 | 200 | auth | licitacoes.editar, licitacoes.ver |
| POST | `/api/ligacoes/licitacoes/contratos/:id/veiculos` | permissao | 401 | 403 | 400 | auth | licitacoes.editar |
| POST | `/api/ligacoes/licitacoes/alocacoes/:id/encerrar` | permissao | 401 | 403 | 409 | auth | licitacoes.editar |
| POST | `/api/ligacoes/licitacoes/alocacoes/:id/substituir` | permissao | 401 | 403 | 409 | auth | licitacoes.editar |
| GET | `/api/ligacoes/licitacoes/veiculos` | permissao | 401 | 403 | 200 | auth | licitacoes.editar |
| GET | `/api/ligacoes/frota/veiculos/:id/contratos-publicos` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/ligacoes/licitacoes/contratos/:id/faturas` | permissao | 401 | 403 | 200 | auth | faturamento.emitir, financeiro.editar, licitacoes.editar, licitacoes.ver |
| POST | `/api/ligacoes/licitacoes/notas/:id/faturar` | permissao | 401 | 403 | 404 | auth | faturamento.emitir, licitacoes.editar |
| GET | `/api/ligacoes/os/:id/requisicoes` | permissao | 401 | 403 | 200 | auth | estoque.ver, manutencao.ver |
| POST | `/api/ligacoes/os/:id/requisicao` | permissao | 401 | 403 | 409 | auth | compras.solicitar, manutencao.ver |
| GET | `/api/ligacoes/compras/pedidos/:id` | permissao | 401 | 403 | 200 | auth | compras.solicitar, estoque.movimentar, frota.editar |
| POST | `/api/ligacoes/compras/recebimentos/linhas/:id/pneus` | permissao | 401 | 403 | 404 | auth | estoque.movimentar, frota.editar |
| GET | `/api/ligacoes/desmobilizacao/:id/conta-receber` | login | 401 | 200 | 200 | auth | financeiro.ver, frota.ver |
| POST | `/api/ligacoes/desmobilizacao/:id/conta-receber` | permissao | 401 | 403 | 400 | auth | financeiro.editar, frota.ver |
| GET | `/api/ligacoes/multas/:id/juridico` | permissao | 401 | 403 | 200 | auth | juridico.gerenciar, juridico.ver |
| POST | `/api/ligacoes/multas/:id/defesa` | permissao | 401 | 403 | 400 | auth | juridico.gerenciar |
| GET | `/api/integridade` | permissao | 401 | 403 | 200 | auth | seguranca.ver |
| GET | `/api/empresa-ativa` | login | 401 | 200 | 200 | auth | empresas.acessos |
| POST | `/api/empresa-ativa` | login | 401 | 400 | — | auth | — |
| GET | `/api/empresa-ativa/acessos` | permissao | 401 | 403 | 200 | auth | empresas.acessos |
| POST | `/api/empresa-ativa/acessos` | permissao | 401 | 403 | 404 | auth | empresas.acessos |
| DELETE | `/api/empresa-ativa/acessos/:userId/:companyId` | permissao | 401 | 403 | 404 | auth | empresas.acessos |
| GET | `/api/financeiro/meta` | permissao | 401 | 403 | 200 | auth, <anonymous> | financeiro.editar, financeiro.ver |
| GET | `/api/financeiro/resumo` | permissao | 401 | 403 | 200 | auth, <anonymous> | financeiro.ver |
| GET | `/api/financeiro/busca` | permissao | 401 | 403 | 200 | auth, <anonymous> | financeiro.ver |
| GET | `/api/financeiro/lancamentos` | permissao | 401 | 403 | 200 | auth, <anonymous> | financeiro.ver |
| POST | `/api/financeiro/lancamentos` | permissao | 401 | 403 | 400 | auth, <anonymous>, multerMiddleware | financeiro.editar |
| PUT | `/api/financeiro/lancamentos/:id` | permissao | 401 | 403 | 200 | auth, <anonymous>, inScope, multerMiddleware | financeiro.editar |
| POST | `/api/financeiro/lancamentos/:id/parcial` | permissao | 401 | 403 | 409 | auth, <anonymous>, inScope | financeiro.editar |
| GET | `/api/financeiro/recorrentes` | permissao | 401 | 403 | 200 | auth, <anonymous> | financeiro.editar, financeiro.ver |
| POST | `/api/financeiro/recorrentes` | permissao | 401 | 403 | 400 | auth, <anonymous> | financeiro.editar |
| POST | `/api/financeiro/recorrentes/gerar` | permissao | 401 | 403 | 200 | auth, <anonymous> | financeiro.editar |
| PUT | `/api/financeiro/recorrentes/:id` | permissao | 401 | 403 | 200 | auth, <anonymous> | financeiro.editar |
| GET | `/api/financeiro/reajustes` | permissao | 401 | 403 | 200 | auth, <anonymous> | financeiro.editar, financeiro.reajustar, financeiro.ver |
| PUT | `/api/financeiro/reajustes/opcao` | permissao | 401 | 403 | 200 | auth | financeiro.editar, financeiro.reajustar, financeiro.ver |
| PUT | `/api/financeiro/recorrentes/:id/indice` | permissao | 401 | 403 | 409 | auth, <anonymous> | financeiro.editar |
| POST | `/api/financeiro/reajustes` | permissao | 401 | 403 | 409 | auth, <anonymous> | financeiro.editar |
| POST | `/api/financeiro/reajustes/:id/aprovar` | permissao | 401 | 403 | 409 | auth | financeiro.reajustar |
| POST | `/api/financeiro/reajustes/:id/recusar` | permissao | 401 | 403 | 409 | auth | financeiro.reajustar |
| POST | `/api/financeiro/reajustes/:id/cancelar` | permissao | 401 | 403 | 409 | auth, <anonymous> | financeiro.editar |
| POST | `/api/financeiro/lancamentos/:id/avisar` | permissao | 401 | 403 | 503 | auth, <anonymous>, inScope | financeiro.editar |
| GET | `/api/financeiro/lancamentos/:id/arquivo` | permissao | 401 | 403 | 404 | auth, <anonymous>, inScope | financeiro.ver |
| POST | `/api/financeiro/importar` | permissao | 401 | 403 | 400 | auth, <anonymous>, <anonymous>, multerMiddleware | financeiro.editar |
| GET | `/api/frota-patrimonio/meta` | login | 401 | 200 | 200 | auth | compras.gerenciar, compras.nf_entrada, financeiro.aprovar_rascunhos, financeiro.ver, frota.alienacao, frota.editar, frota.vender, frota.ver, manutencao.aprovar, manutencao.editar, manutencao.ver, sinistros.decidir, sinistros.editar, sinistros.ver |
| GET | `/api/frota-patrimonio/aux/:kind` | login | 401 | 404 | 404 | auth | — |
| POST | `/api/frota-patrimonio/aux/:kind` | permissao | 401 | 403 | 404 | auth | manutencao.editar |
| PUT | `/api/frota-patrimonio/aux/:kind/:id` | permissao | 401 | 403 | 404 | auth | manutencao.editar |
| GET | `/api/frota-patrimonio/rascunhos` | permissao | 401 | 403 | 200 | auth | financeiro.ver |
| POST | `/api/frota-patrimonio/rascunhos/aprovar` | permissao | 401 | 403 | 400 | auth | financeiro.aprovar_rascunhos |
| POST | `/api/frota-patrimonio/rascunhos/descartar` | permissao | 401 | 403 | 400 | auth | financeiro.aprovar_rascunhos |
| GET | `/api/frota-patrimonio/alienacao/tipos` | permissao | 401 | 403 | 200 | auth | frota.alienacao |
| POST | `/api/frota-patrimonio/alienacao/tipos` | permissao | 401 | 403 | 400 | auth | frota.alienacao |
| PUT | `/api/frota-patrimonio/alienacao/tipos/:id` | permissao | 401 | 403 | 400 | auth | frota.alienacao |
| GET | `/api/frota-patrimonio/alienacao/relatorio` | permissao | 401 | 403 | 200 | auth | frota.alienacao |
| GET | `/api/frota-patrimonio/alienacao` | permissao | 401 | 403 | 200 | auth | frota.alienacao |
| POST | `/api/frota-patrimonio/alienacao` | permissao | 401 | 403 | 400 | auth | frota.alienacao |
| GET | `/api/frota-patrimonio/alienacao/:id` | permissao | 401 | 403 | 200 | auth | frota.alienacao |
| PUT | `/api/frota-patrimonio/alienacao/:id` | permissao | 401 | 403 | 400 | auth | frota.alienacao |
| PUT | `/api/frota-patrimonio/alienacao/:id/baloes` | permissao | 401 | 403 | 400 | auth | frota.alienacao |
| POST | `/api/frota-patrimonio/alienacao/:id/veiculos` | permissao | 401 | 403 | 400 | auth | frota.alienacao |
| DELETE | `/api/frota-patrimonio/alienacao/:id/veiculos/:row` | permissao | 401 | 403 | 400 | auth | frota.alienacao |
| POST | `/api/frota-patrimonio/alienacao/:id/gerar-pagamentos` | permissao | 401 | 403 | 409 | auth | frota.alienacao |
| POST | `/api/frota-patrimonio/alienacao/:id/reabrir` | permissao | 401 | 403 | 409 | auth | frota.alienacao |
| POST | `/api/frota-patrimonio/alienacao/:id/quitar` | permissao | 401 | 403 | 409 | auth | frota.alienacao |
| POST | `/api/frota-patrimonio/alienacao/:id/desfazer-quitacao` | permissao | 401 | 403 | 409 | auth | frota.alienacao |
| POST | `/api/frota-patrimonio/alienacao/:id/cancelar` | permissao | 401 | 403 | 409 | auth | frota.alienacao |
| POST | `/api/frota-patrimonio/alienacao/:id/encerrar` | permissao | 401 | 403 | 409 | auth | frota.alienacao |
| POST | `/api/frota-patrimonio/alienacao/:id/anexos` | permissao | 401 | 403 | 400 | auth, <anonymous> | frota.alienacao |
| GET | `/api/frota-patrimonio/alienacao/:id/anexos/:fid` | permissao | 401 | 403 | 404 | auth | frota.alienacao |
| GET | `/api/frota-patrimonio/veiculos/:id/alienacao` | permissao | 401 | 403 | 200 | auth | frota.alienacao |
| GET | `/api/frota-patrimonio/classificacoes` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota-patrimonio/classificacoes` | permissao | 401 | 403 | 400 | auth | frota.editar |
| PUT | `/api/frota-patrimonio/classificacoes/:id` | permissao | 401 | 403 | 400 | auth | frota.editar |
| PUT | `/api/frota-patrimonio/veiculos/:id/classificacao` | permissao | 401 | 403 | 200 | auth | frota.editar |
| GET | `/api/frota-patrimonio/veiculos/:id/implementos` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota-patrimonio/veiculos/:id/implementos` | permissao | 401 | 403 | 400 | auth | frota.editar |
| POST | `/api/frota-patrimonio/veiculos/:id/implementos/sincronizar` | permissao | 401 | 403 | 200 | auth | frota.editar |
| POST | `/api/frota-patrimonio/implementos/:link/desengatar` | permissao | 401 | 403 | 404 | auth | frota.editar |
| GET | `/api/frota-patrimonio/servicos` | permissao | 401 | 403 | 200 | auth | manutencao.ver |
| POST | `/api/frota-patrimonio/servicos` | permissao | 401 | 403 | 400 | auth | manutencao.editar |
| PUT | `/api/frota-patrimonio/servicos/:id` | permissao | 401 | 403 | 400 | auth | manutencao.editar |
| GET | `/api/frota-patrimonio/unidades-medida` | permissao | 401 | 403 | 200 | auth | manutencao.ver |
| POST | `/api/frota-patrimonio/unidades-medida` | permissao | 401 | 403 | 400 | auth | manutencao.editar |
| PUT | `/api/frota-patrimonio/unidades-medida/:id` | permissao | 401 | 403 | 400 | auth | manutencao.editar |
| GET | `/api/frota-patrimonio/materiais/:id` | permissao | 401 | 403 | 200 | auth | manutencao.ver |
| PUT | `/api/frota-patrimonio/materiais/:id` | permissao | 401 | 403 | 200 | auth | estoque.movimentar, manutencao.ver |
| GET | `/api/frota-patrimonio/os-reembolsaveis` | permissao | 401 | 403 | 200 | auth | manutencao.ver |
| GET | `/api/frota-patrimonio/os-relatorio.csv` | permissao | 401 | 403 | 200 | auth | manutencao.ver |
| GET | `/api/frota-patrimonio/autorizacoes-saida` | login | 401 | 200 | 200 | auth | manutencao.ver |
| POST | `/api/frota-patrimonio/autorizacoes-saida` | permissao | 401 | 403 | 404 | auth | manutencao.editar |
| GET | `/api/frota-patrimonio/os-busca` | permissao | 401 | 403 | 400 | auth | manutencao.ver |
| GET | `/api/frota-patrimonio/os/:id` | permissao | 401 | 403 | 200 | auth | manutencao.ver |
| PUT | `/api/frota-patrimonio/os/:id` | permissao | 401 | 403 | 200 | auth | manutencao.editar, manutencao.ver |
| PUT | `/api/frota-patrimonio/os/:id/itens` | permissao | 401 | 403 | 409 | auth | manutencao.editar |
| POST | `/api/frota-patrimonio/os/:id/itens-preventiva` | permissao | 401 | 403 | 400 | auth | manutencao.editar |
| PUT | `/api/frota-patrimonio/os/:id/pagamentos` | permissao | 401 | 403 | 200 | auth | manutencao.editar, manutencao.ver |
| POST | `/api/frota-patrimonio/os/:id/gerar-pagamentos` | permissao | 401 | 403 | 409 | auth | manutencao.editar |
| POST | `/api/frota-patrimonio/os/:id/gerar-compra` | permissao | 401 | 403 | 409 | auth | manutencao.editar |
| POST | `/api/frota-patrimonio/os/:id/liberar-faturamento` | permissao | 401 | 403 | 409 | auth | manutencao.aprovar |
| POST | `/api/frota-patrimonio/os/:id/replicar` | permissao | 401 | 403 | 400 | auth | manutencao.editar |
| GET | `/api/frota-patrimonio/planos` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/frota-patrimonio/planos/:id` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota-patrimonio/planos` | permissao | 401 | 403 | 400 | auth | frota.editar |
| PUT | `/api/frota-patrimonio/planos/:id` | permissao | 401 | 403 | 400 | auth | frota.editar |
| PUT | `/api/frota-patrimonio/planos/:id/modelos` | permissao | 401 | 403 | 200 | auth | frota.editar |
| POST | `/api/frota-patrimonio/planos/:id/aplicar` | permissao | 401 | 403 | 200 | auth | frota.editar |
| GET | `/api/frota-patrimonio/preventiva/agenda.csv` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota-patrimonio/veiculos/:id/preventiva/desprezar` | permissao | 401 | 403 | 404 | auth | frota.editar |
| GET | `/api/frota-patrimonio/veiculos/:id/preventiva/desprezadas` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota-patrimonio/veiculos/:id/preventiva/gerar-os` | permissao | 401 | 403 | 400 | auth | manutencao.editar |
| GET | `/api/frota-patrimonio/tipos-venda` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota-patrimonio/tipos-venda` | permissao | 401 | 403 | 400 | auth | frota.editar |
| PUT | `/api/frota-patrimonio/tipos-venda/:id` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota-patrimonio/checklist-modelos` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota-patrimonio/checklist-modelos` | permissao | 401 | 403 | 400 | auth | frota.editar |
| PUT | `/api/frota-patrimonio/checklist-modelos/:id` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota-patrimonio/a-venda` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/frota-patrimonio/desmobilizacao/:id` | login | 401 | 200 | 200 | auth | frota.editar, frota.vender, frota.ver |
| PUT | `/api/frota-patrimonio/desmobilizacao/:id` | permissao | 401 | 403 | 409 | auth | frota.editar |
| PUT | `/api/frota-patrimonio/desmobilizacao/:id/descontos` | permissao | 401 | 403 | 409 | auth | frota.editar |
| PUT | `/api/frota-patrimonio/desmobilizacao/:id/checklist` | permissao | 401 | 403 | 409 | auth | frota.editar |
| POST | `/api/frota-patrimonio/desmobilizacao/:id/aprovacoes` | permissao | 401 | 403 | 409 | auth | frota.editar |
| POST | `/api/frota-patrimonio/desmobilizacao/:id/ordens` | permissao | 401 | 403 | 409 | auth | frota.editar |
| POST | `/api/frota-patrimonio/desmobilizacao/:id/liberar-venda` | permissao | 401 | 403 | 409 | auth | frota.editar |
| POST | `/api/frota-patrimonio/desmobilizacao/:id/reabrir` | permissao | 401 | 403 | 409 | auth | frota.editar |
| GET | `/api/frota-patrimonio/vendas` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota-patrimonio/vendas` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota-patrimonio/vendas/:id` | login | 401 | 200 | 200 | auth | frota.ver |
| PUT | `/api/frota-patrimonio/vendas/:id` | permissao | 401 | 403 | 400 | auth | frota.editar |
| POST | `/api/frota-patrimonio/vendas/:id/aprovar` | permissao | 401 | 403 | 400 | auth | frota.vender, frota.ver |
| POST | `/api/frota-patrimonio/vendas/:id/cancelar` | permissao | 401 | 403 | 409 | auth | frota.editar |
| POST | `/api/frota-patrimonio/vendas/:id/devolucao` | permissao | 401 | 403 | 409 | auth | frota.vender, frota.ver |
| GET | `/api/frota-patrimonio/vendas/:id/imprimir` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/frota-patrimonio/sinistro-tipos` | permissao | 401 | 403 | 200 | auth | sinistros.ver |
| POST | `/api/frota-patrimonio/sinistro-tipos` | permissao | 401 | 403 | 400 | auth | sinistros.editar |
| PUT | `/api/frota-patrimonio/sinistro-tipos/:id` | permissao | 401 | 403 | 400 | auth | sinistros.editar |
| GET | `/api/frota-patrimonio/sinistros/:id` | permissao | 401 | 403 | 200 | auth | financeiro.editar, manutencao.editar, sinistros.decidir, sinistros.editar, sinistros.ver |
| PUT | `/api/frota-patrimonio/sinistros/:id` | permissao | 401 | 403 | 200 | auth | financeiro.editar, manutencao.editar, sinistros.decidir, sinistros.editar, sinistros.ver |
| PUT | `/api/frota-patrimonio/sinistros/:id/terceiros` | permissao | 401 | 403 | 200 | auth | financeiro.editar, manutencao.editar, sinistros.decidir, sinistros.editar, sinistros.ver |
| PUT | `/api/frota-patrimonio/sinistros/:id/testemunhas` | permissao | 401 | 403 | 200 | auth | financeiro.editar, manutencao.editar, sinistros.decidir, sinistros.editar, sinistros.ver |
| POST | `/api/frota-patrimonio/sinistros/:id/faturamento` | permissao | 401 | 403 | 400 | auth | sinistros.decidir |
| POST | `/api/frota-patrimonio/sinistros/:id/faturamento/:bid/cancelar` | permissao | 401 | 403 | 400 | auth | sinistros.decidir |
| POST | `/api/frota-patrimonio/sinistros/:id/reabrir` | permissao | 401 | 403 | 409 | auth | sinistros.editar |
| POST | `/api/frota-patrimonio/sinistros/:id/recuperar` | permissao | 401 | 403 | 409 | auth | sinistros.editar |
| GET | `/api/frota-patrimonio/sinistros/:id/imprimir` | permissao | 401 | 403 | 200 | auth | financeiro.editar, manutencao.editar, sinistros.decidir, sinistros.editar, sinistros.ver |
| GET | `/api/frota-patrimonio/compras/:id` | permissao | 401 | 403 | 200 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| PUT | `/api/frota-patrimonio/compras/:id` | permissao | 401 | 403 | 200 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| PUT | `/api/frota-patrimonio/compras/:id/cotacoes/:qid` | permissao | 401 | 403 | 404 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| PUT | `/api/frota-patrimonio/compras/:id/pagamentos` | permissao | 401 | 403 | 409 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| POST | `/api/frota-patrimonio/compras/:id/gerar-pagamentos` | permissao | 401 | 403 | 409 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| POST | `/api/frota-patrimonio/compras/:id/estornar` | permissao | 401 | 403 | 400 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| POST | `/api/frota-patrimonio/compras/:id/replicar` | permissao | 401 | 403 | 400 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| GET | `/api/frota-patrimonio/compras/:id/imprimir` | permissao | 401 | 403 | 200 | auth | compras.aprovar, compras.gerenciar, compras.solicitar, estoque.movimentar, financeiro.editar |
| GET | `/api/frota-patrimonio/naturezas` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/frota-patrimonio/naturezas` | permissao | 401 | 403 | 400 | auth | compras.nf_entrada |
| PUT | `/api/frota-patrimonio/naturezas/:id` | permissao | 401 | 403 | 400 | auth | compras.nf_entrada |
| GET | `/api/frota-patrimonio/nf-entrada` | permissao | 401 | 403 | 200 | auth | compras.nf_entrada |
| POST | `/api/frota-patrimonio/nf-entrada` | permissao | 401 | 403 | 400 | auth | compras.nf_entrada |
| POST | `/api/frota-patrimonio/nf-entrada/xml` | permissao | 401 | 403 | 400 | auth, <anonymous> | compras.nf_entrada |
| GET | `/api/frota-patrimonio/nf-entrada/:id` | permissao | 401 | 403 | 400 | auth | compras.nf_entrada |
| PUT | `/api/frota-patrimonio/nf-entrada/:id` | permissao | 401 | 403 | 400 | auth | compras.nf_entrada |
| POST | `/api/frota-patrimonio/nf-entrada/:id/itens-oc` | permissao | 401 | 403 | 400 | auth | compras.nf_entrada |
| POST | `/api/frota-patrimonio/nf-entrada/:id/gerar-pagamentos` | permissao | 401 | 403 | 400 | auth | compras.nf_entrada |
| POST | `/api/frota-patrimonio/nf-entrada/:id/estornar` | permissao | 401 | 403 | 400 | auth | compras.nf_entrada |
| POST | `/api/frota-patrimonio/nf-entrada/:id/cancelar` | permissao | 401 | 403 | 400 | auth | compras.nf_entrada |
| POST | `/api/frota-patrimonio/anexos/:kind/:id` | login | 401 | 404 | 404 | auth, <anonymous> | — |
| GET | `/api/frota-patrimonio/anexos/:kind/:id/:fid` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/frota/cadastro/meta` | login | 401 | 200 | 200 | auth, ver | frota.ver |
| PUT | `/api/frota/cadastro/grupos/:id` | permissao | 401 | 403 | 200 | auth | precos.gerenciar |
| PUT | `/api/frota/cadastro/modelos/:id` | permissao | 401 | 403 | 200 | auth | precos.gerenciar |
| POST | `/api/frota/veiculos/:id/entrada-inicial` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/movimentacoes` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/frota/autorizacoes-saida` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota/autorizacoes-saida` | permissao | 401 | 403 | 404 | auth | frota.editar |
| POST | `/api/frota/autorizacoes-saida/:id/cancelar` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/taxas/tipos` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota/taxas/tipos` | permissao | 401 | 403 | 400 | auth | frota.editar |
| PUT | `/api/frota/taxas/tipos/:id` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/taxas/uf` | login | 401 | 200 | 200 | auth | frota.ver |
| PUT | `/api/frota/taxas/uf` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/taxas` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota/taxas` | permissao | 401 | 403 | 404 | auth | frota.editar |
| POST | `/api/frota/taxas/valores/gerar-pagamento` | permissao | 401 | 403 | 400 | auth | frota.taxas.pagar |
| PUT | `/api/frota/taxas/valores/:id` | permissao | 401 | 403 | 400 | auth | frota.editar |
| POST | `/api/frota/taxas/valores/:id/estornar` | permissao | 401 | 403 | 400 | auth | frota.taxas.pagar |
| GET | `/api/frota/taxas/:id` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota/taxas/:id/valores` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/meta` | login | 401 | 200 | 200 | auth, <anonymous> | assistencia.ver, frota.editar, frota.lote, frota.ver, logistica.ver, manutencao.ver, painel.ver, sinistros.ver |
| GET | `/api/frota/resumo` | login | 401 | 400 | 400 | auth, <anonymous> | frota.ver |
| GET | `/api/frota/rentabilidade` | permissao | 401 | 403 | 200 | auth, <anonymous>, verRent | frota.ver, painel.ver |
| GET | `/api/frota/veiculos` | login | 401 | 400 | 400 | auth, <anonymous> | frota.ver |
| POST | `/api/frota/veiculos` | permissao | 401 | 403 | 400 | auth, <anonymous> | frota.editar |
| GET | `/api/frota/veiculos/:id` | login | 401 | 400 | 400 | auth, <anonymous> | frota.ver |
| PUT | `/api/frota/veiculos/:id` | permissao | 401 | 403 | 400 | auth, <anonymous> | frota.editar |
| POST | `/api/frota/veiculos/:id/servicos` | permissao | 401 | 403 | 400 | auth, <anonymous> | frota.editar |
| PUT | `/api/frota/servicos/:id` | permissao | 401 | 403 | 400 | auth, <anonymous> | frota.editar |
| POST | `/api/frota/veiculos/:id/saida` | permissao | 401 | 403 | 409 | auth, <anonymous> | frota.editar |
| GET | `/api/frota/checkout/config` | login | 401 | 200 | 200 | auth, <anonymous> | frota.ver |
| PUT | `/api/frota/checkout/config` | permissao | 401 | 403 | 200 | auth, <anonymous> | frota.editar |
| GET | `/api/frota/checkout/candidatos` | permissao | 401 | 403 | 200 | auth, <anonymous> | frota.editar |
| GET | `/api/frota/checkout/reserva/:id` | login | 401 | 200 | 200 | <anonymous>, auth, verLoc | frota.ver |
| GET | `/api/frota/checkout/contrato/:id` | login | 401 | 200 | 200 | <anonymous>, auth, verLoc | frota.ver |
| POST | `/api/frota/usos/:id/devolucao` | permissao | 401 | 403 | 400 | auth, <anonymous> | frota.editar |
| GET | `/api/frota/gestao/meta` | login | 401 | 200 | 200 | auth | frota.editar, frota.ver |
| GET | `/api/frota/preventiva/planos` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota/preventiva/planos` | permissao | 401 | 403 | 400 | auth | frota.editar |
| PUT | `/api/frota/preventiva/planos/:pid` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/preventiva/agenda` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/frota/veiculos/:id/preventiva` | login | 401 | 200 | 200 | auth | frota.ver |
| PUT | `/api/frota/veiculos/:id/preventiva/plano` | permissao | 401 | 403 | 200 | auth | frota.editar, frota.ver |
| POST | `/api/frota/veiculos/:id/preventiva/agendar` | permissao | 401 | 403 | 404 | auth | frota.editar |
| POST | `/api/frota/veiculos/:id/preventiva/feito` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/documentos` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/frota/veiculos/:id/documentos` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota/veiculos/:id/documentos` | permissao | 401 | 403 | 400 | auth, multerMiddleware | frota.editar |
| POST | `/api/frota/documentos/:id/cancelar` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/documentos/:id/arquivo` | login | 401 | 404 | 404 | auth | frota.ver |
| GET | `/api/frota/chaves` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/frota/veiculos/:id/chaves` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota/veiculos/:id/chaves` | permissao | 401 | 403 | 400 | auth | frota.editar |
| POST | `/api/frota/chaves/:id/:acao` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/veiculos/:id/linha-do-tempo` | login | 401 | 200 | 200 | auth | assistencia.ver, frota.ver, manutencao.ver, sinistros.ver |
| GET | `/api/frota/venda/meta` | login | 401 | 200 | 200 | auth | frota.editar, frota.vender, frota.ver, painel.ver |
| GET | `/api/frota/veiculos/:id/tco` | permissao | 401 | 403 | 200 | auth | frota.ver, painel.ver |
| GET | `/api/frota/veiculos/:id/conta-compra` | permissao | 401 | 403 | 200 | auth | financeiro.editar, frota.editar, frota.ver, painel.ver |
| POST | `/api/frota/veiculos/:id/conta-compra` | permissao | 401 | 403 | 400 | auth | financeiro.editar, frota.editar |
| POST | `/api/frota/veiculos/:id/conta-compra/reclassificar/:entryId` | permissao | 401 | 403 | 404 | auth | financeiro.editar |
| POST | `/api/frota/veiculos/:id/conta-compra/desfazer-reclassificacao/:entryId` | permissao | 401 | 403 | 404 | auth | financeiro.editar |
| PUT | `/api/frota/veiculos/:id/valor-mercado` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/renovacao` | permissao | 401 | 403 | 400 | auth | frota.ver, painel.ver |
| PUT | `/api/frota/renovacao/politica` | permissao | 401 | 403 | 200 | auth | frota.vender |
| GET | `/api/frota/desmobilizacao` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota/desmobilizacao` | permissao | 401 | 403 | 404 | auth | frota.editar |
| GET | `/api/frota/desmobilizacao/:id` | login | 401 | 200 | 200 | auth | frota.editar, frota.vender, frota.ver |
| PUT | `/api/frota/desmobilizacao/:id/anuncio` | permissao | 401 | 403 | 400 | auth | frota.editar |
| POST | `/api/frota/desmobilizacao/:id/propostas` | permissao | 401 | 403 | 400 | auth | frota.editar |
| POST | `/api/frota/desmobilizacao/:id/propostas/:oid/:acao` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/frota/desmobilizacao/:id/concluir` | permissao | 401 | 403 | 400 | auth | frota.vender |
| POST | `/api/frota/desmobilizacao/:id/cancelar` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/pneus-meta` | login | 401 | 200 | 200 | auth | frota.editar, frota.ver |
| GET | `/api/frota/pneus` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/frota/pneus-custo` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota/pneus` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/pneus/:id` | login | 401 | 200 | 200 | auth | frota.editar, frota.ver |
| PUT | `/api/frota/pneus/:id` | permissao | 401 | 403 | 400 | auth | frota.editar |
| POST | `/api/frota/pneus/:id/:acao` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/frota/veiculos/:id/pneus` | login | 401 | 200 | 200 | auth | frota.editar, frota.ver |
| POST | `/api/frota/veiculos/:id/pneus/rodizio` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/recalls` | login | 401 | 200 | 200 | auth | frota.editar, frota.ver |
| POST | `/api/frota/recalls` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/recalls/:rid` | login | 401 | 200 | 200 | auth | frota.editar, frota.ver |
| PUT | `/api/frota/recalls/:rid` | permissao | 401 | 403 | 200 | auth | frota.editar, frota.ver |
| POST | `/api/frota/recalls/:rid/procurar` | permissao | 401 | 403 | 409 | auth | frota.editar |
| POST | `/api/frota/recalls/:rid/carros` | permissao | 401 | 403 | 404 | auth | frota.editar |
| PUT | `/api/frota/recall-carros/:id` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/veiculos/:id/recalls` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/frota/garantias` | permissao | 401 | 403 | 200 | auth | manutencao.editar, manutencao.ver |
| POST | `/api/frota/garantias` | permissao | 401 | 403 | 404 | auth | manutencao.editar |
| POST | `/api/frota/garantias/:id/cancelar` | permissao | 401 | 403 | 409 | auth | manutencao.editar |
| POST | `/api/frota/garantias/:id/acionamento` | permissao | 401 | 403 | 404 | auth | manutencao.editar |
| POST | `/api/frota/garantias-acionamentos/:cid/resposta` | permissao | 401 | 403 | 409 | auth | manutencao.editar |
| GET | `/api/frota/garantias-os/:os` | permissao | 401 | 403 | 404 | auth | manutencao.ver |
| GET | `/api/frota/veiculos/:id/foto` | login | 401 | 404 | 404 | auth | frota.ver |
| POST | `/api/frota/veiculos/:id/foto` | permissao | 401 | 403 | 400 | auth, <anonymous> | frota.editar |
| DELETE | `/api/frota/veiculos/:id/foto` | permissao | 401 | 403 | 200 | auth | frota.editar |
| POST | `/api/frota/veiculos-lote` | permissao | 401 | 403 | 400 | auth | frota.lote |
| GET | `/api/frota/custo-fixo/revisar` | login | 401 | 200 | 200 | auth | frota.editar, frota.ver |
| GET | `/api/frota/veiculos/:id/custo-documentos` | login | 401 | 200 | 200 | auth | financeiro.editar, financeiro.ver, frota.editar, frota.ver |
| POST | `/api/frota/veiculos/:id/custo-fixo/revisado` | permissao | 401 | 403 | 409 | auth | frota.editar |
| POST | `/api/frota/documentos/:id/conta-pagar` | permissao | 401 | 403 | 400 | auth | financeiro.editar, frota.editar |
| POST | `/api/frota/documentos/:id/lancamentos` | permissao | 401 | 403 | 400 | auth | financeiro.editar, frota.editar |
| POST | `/api/frota/documentos/:id/lancamentos/:entryId/desligar` | permissao | 401 | 403 | 400 | auth | financeiro.editar, frota.editar |
| GET | `/api/frota/apolices/:id/divisao` | permissao | 401 | 403 | 200 | auth | financeiro.editar, financeiro.ver, frota.editar, sinistros.ver |
| GET | `/api/frota/apolices/:id/divisao.csv` | permissao | 401 | 403 | 200 | auth | financeiro.editar, financeiro.ver, frota.editar, sinistros.ver |
| POST | `/api/frota/documentos/:id/apolice` | permissao | 401 | 403 | 400 | auth | frota.editar |
| POST | `/api/frota/documentos/:id/apolice/desligar` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/apolices/duplicados` | login | 401 | 200 | 200 | auth | frota.editar, frota.ver |
| GET | `/api/frota/apolices/pagamentos-sugeridos` | permissao | 401 | 403 | 200 | auth | financeiro.editar, financeiro.ver, frota.editar, frota.ver |
| POST | `/api/frota/lancamentos/:id/apolice` | permissao | 401 | 403 | 400 | auth | financeiro.editar, frota.editar |
| POST | `/api/frota/lancamentos/:id/apolice/desligar` | permissao | 401 | 403 | 400 | auth | financeiro.editar, frota.editar |
| GET | `/api/frota/revisao-lote` | login | 401 | 200 | 200 | auth | financeiro.editar, financeiro.ver, frota.editar, frota.ver |
| POST | `/api/frota/revisao-lote/aplicar` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/frota/vistoria/declaracao` | login | 401 | 200 | 200 | auth | frota.checklist, frota.ver |
| PUT | `/api/frota/vistoria/declaracao` | permissao | 401 | 403 | 200 | auth | frota.checklist |
| GET | `/api/frota/vistorias/:id/extras` | login | 401 | 200 | 200 | auth | frota.editar, frota.ver |
| POST | `/api/frota/vistorias/:id/assinatura` | permissao | 401 | 403 | 400 | auth, assinatura | frota.editar |
| POST | `/api/frota/vistorias/:id/assinatura/recusa` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/vistorias/:id/assinatura.png` | login | 401 | 404 | 404 | auth | frota.ver |
| POST | `/api/frota/vistorias/:id/adendos` | permissao | 401 | 403 | 400 | auth | frota.editar |
| GET | `/api/frota/vistorias/:id/laudo.pdf` | login | 401 | 200 | 200 | auth | frota.ver |
| POST | `/api/frota/vistorias/:id/laudo/whatsapp` | permissao | 401 | 403 | 400 | auth | frota.editar |
| POST | `/api/frota/vistorias/:id/cobranca` | permissao | 401 | 403 | 409 | auth | frota.editar |
| GET | `/api/frota/vistoria-cobrancas` | login | 401 | 200 | 200 | auth | faturamento.emitir, frota.ver |
| POST | `/api/frota/vistoria-cobrancas/:id/confirmar` | permissao | 401 | 403 | 409 | auth | faturamento.emitir |
| POST | `/api/frota/vistoria-cobrancas/:id/descartar` | permissao | 401 | 403 | 409 | auth | faturamento.emitir |
| GET | `/api/frota/calendario` | login | 401 | 200 | 200 | auth, <anonymous> | frota.editar, frota.ver, manutencao.editar, reservas.ver |
| PUT | `/api/frota/servicos/:id/remarcar` | permissao | 401 | 403 | 409 | auth, <anonymous> | frota.editar |
| GET | `/api/frota/caucao/config` | login | 401 | 200 | 200 | auth | financeiro.editar, frota.editar, frota.ver |
| PUT | `/api/frota/caucao/config` | permissao | 401 | 403 | 400 | auth | — |
| POST | `/api/frota/caucao/config/aplicar-asaas` | permissao | 401 | 403 | 409 | auth | — |
| GET | `/api/frota/caucao/alertas` | login | 401 | 200 | 200 | auth | frota.ver |
| GET | `/api/frota/caucao/reserva/:id` | login | 401 | 200 | 200 | <anonymous>, auth | frota.ver |
| GET | `/api/frota/caucao/contrato/:id` | login | 401 | 200 | 200 | <anonymous>, auth | frota.ver |
| GET | `/api/frota/caucao/saida/:useId` | login | 401 | 200 | 200 | auth | financeiro.editar, frota.editar, frota.ver |
| POST | `/api/frota/caucao/saida/:useId/cartao` | permissao | 401 | 403 | 400 | auth | frota.editar |
| POST | `/api/frota/caucao/saida/:useId/manual` | permissao | 401 | 403 | 400 | auth | frota.editar |
| POST | `/api/frota/caucao/:id/atualizar` | permissao | 401 | 403 | 409 | auth | frota.editar |
| POST | `/api/frota/caucao/:id/capturar` | permissao | 401 | 403 | 400 | auth | financeiro.editar |
| POST | `/api/frota/caucao/:id/liberar` | permissao | 401 | 403 | 409 | auth | financeiro.editar |
| GET | `/api/frota/agenda` | login | 401 | 200 | 200 | auth, <anonymous> | frota.ver |
| POST | `/api/frota/importar` | permissao | 401 | 403 | 400 | auth, <anonymous>, <anonymous>, multerMiddleware | frota.editar |
| GET | `/api/frota/vistoria/meta` | login | 401 | 200 | 200 | auth, <anonymous> | frota.ver |
| GET | `/api/frota/checklist` | login | 401 | 200 | 200 | auth, <anonymous> | frota.checklist, frota.editar, frota.ver |
| PUT | `/api/frota/checklist` | permissao | 401 | 403 | 400 | auth | frota.checklist |
| GET | `/api/frota/checklist/pendentes` | login | 401 | 200 | 200 | auth, <anonymous> | frota.ver |
| POST | `/api/frota/vistorias/:id/conferir` | permissao | 401 | 403 | 400 | auth, <anonymous> | frota.editar |
| GET | `/api/frota/veiculos/:id/vistorias` | login | 401 | 200 | 200 | auth, <anonymous> | frota.ver |
| POST | `/api/frota/veiculos/:id/vistorias` | permissao | 401 | 403 | 400 | auth, <anonymous>, multerMiddleware | frota.editar |
| GET | `/api/frota/vistorias/:id` | login | 401 | 200 | 200 | auth, <anonymous> | frota.ver |
| POST | `/api/frota/vistorias/:id/fotos` | permissao | 401 | 403 | 400 | auth, <anonymous>, multerMiddleware | frota.editar |
| POST | `/api/frota/vistorias/:id/enviar` | permissao | 401 | 403 | 400 | auth, <anonymous> | frota.editar |
| GET | `/api/frota/fotos/:id` | login | 401 | 404 | 404 | auth, <anonymous> | frota.ver |
| GET | `/api/frota/multas` | login | 401 | 200 | 200 | auth, <anonymous> | frota.ver |
| GET | `/api/frota/multas/quem` | login | 401 | 200 | 200 | auth, <anonymous> | frota.ver |
| POST | `/api/frota/multas` | permissao | 401 | 403 | 400 | auth, <anonymous> | frota.editar |
| GET | `/api/frota/multas/:id` | login | 401 | 200 | 200 | auth, <anonymous> | frota.ver |
| PUT | `/api/frota/multas/:id` | permissao | 401 | 403 | 200 | auth, <anonymous> | frota.editar |
| POST | `/api/frota/multas/:id/avisar` | permissao | 401 | 403 | 409 | auth, <anonymous> | frota.editar |
| GET | `/api/avisos` | permissao | 401 | 403 | 200 | auth, admin | — |
| PUT | `/api/avisos` | permissao | 401 | 403 | 200 | auth, admin | — |
| POST | `/api/avisos/enviar` | permissao | 401 | 403 | 200 | auth, admin | — |
| GET | `/api/webchat/settings` | permissao | 401 | 403 | 200 | auth, admin | — |
| PUT | `/api/webchat/settings` | permissao | 401 | 403 | 200 | auth, admin | — |
| GET | `/api/chats/:id/scheduled` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/chats/:id/scheduled` | login | 401 | 404 | 404 | auth | — |
| DELETE | `/api/scheduled/:id` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/backup` | permissao | 401 | 403 | 200 | auth, admin | — |
| POST | `/api/backup/teste-restauracao` | permissao | 401 | 403 | — | auth, admin | — |
| POST | `/api/backup/run` | permissao | 401 | 403 | — | auth, admin | — |
| POST | `/api/backup/arquivos/run` | permissao | 401 | 403 | — | auth, admin | — |
| GET | `/api/backup/chaves` | permissao | 401 | 403 | 200 | auth, admin | — |
| POST | `/api/backup/cifra` | permissao | 401 | 403 | — | auth, admin | — |
| GET | `/api/backup/download` | permissao | 401 | 403 | 200 | auth, admin | — |
| POST | `/api/backup/dropbox/start` | permissao | 401 | 403 | — | auth, admin | — |
| POST | `/api/backup/dropbox/finish` | permissao | 401 | 403 | — | auth, admin | — |
| POST | `/api/backup/dropbox/disconnect` | permissao | 401 | 403 | — | auth, admin | — |
| GET | `/api/departments` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/departments` | permissao | 401 | 403 | 400 | auth, admin | — |
| PATCH | `/api/departments/:id` | permissao | 401 | 403 | 200 | auth, admin | — |
| PUT | `/api/users/:id/departments` | permissao | 401 | 403 | — | auth, admin | — |
| POST | `/api/chats/:id/notes` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/team` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/team-groups` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/team-groups/:id` | login | 401 | 400 | 400 | auth | — |
| PUT | `/api/team-groups/:id` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/team-groups/:id/leave` | login | 401 | 400 | 400 | auth | — |
| DELETE | `/api/team-groups/:id` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/team/:channel` | login | 401 | 404 | 404 | auth | — |
| POST | `/api/team/:channel` | login | 401 | 400 | 400 | auth, multerMiddleware | — |
| POST | `/api/team/:channel/contacts` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/team/:channel/read` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/chats/:id/unread` | login | 401 | 404 | 404 | auth | — |
| POST | `/api/chats/:id/rename` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/chats/:id/ai/suggest` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/chats/:id/ai/summary` | login | 401 | 400 | 400 | auth | — |
| GET | `/api/push/key` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/push/subscribe` | login | 401 | 400 | 400 | auth | — |
| POST | `/api/push/unsubscribe` | login | 401 | 200 | 200 | auth | — |
| GET | `/api/quick-replies` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/quick-replies` | permissao | 401 | 403 | 400 | auth, admin | — |
| DELETE | `/api/quick-replies/:id` | permissao | 401 | 403 | 200 | auth, admin | — |
| GET | `/api/users` | login | 401 | 200 | 200 | auth | — |
| POST | `/api/users` | permissao | 401 | 403 | — | auth, admin | — |
| PATCH | `/api/users/:id` | permissao | 401 | 403 | — | auth | — |
| GET | `/api/encaminhamento` | permissao | 401 | 403 | 200 | auth, admin | — |
| PUT | `/api/encaminhamento/setores/:id` | permissao | 401 | 403 | 200 | auth, admin | — |
| POST | `/api/encaminhamento/setores/:id/teste` | permissao | 401 | 403 | 400 | auth, admin | — |
| POST | `/api/encaminhamento/caixa/:id/reenviar` | permissao | 401 | 403 | 400 | auth, admin | — |
| GET | `/api/settings` | permissao | 401 | 403 | 200 | auth, admin | — |
| PUT | `/api/settings` | permissao | 401 | 403 | 200 | auth, admin | — |
| GET | `/api/whatsapp` | permissao | 401 | 403 | 200 | auth, admin | — |
| POST | `/api/whatsapp/pair` | permissao | 401 | 403 | 400 | auth, admin | — |
| POST | `/api/whatsapp/logout` | permissao | 401 | 403 | 200 | auth, admin | — |
| GET | `/api/media-key` | login | 401 | 200 | 200 | auth | — |
| GET | `/media/:file` | login | 401 | 404 | 404 | — | — |
| GET | `/api/chats/:id/media` | login | 401 | 404 | 404 | auth | — |
| GET | `/api/chats/:id/media.zip` | login | 401 | 404 | 404 | — | — |
| GET | `/` | publica | 200 | 200 | 200 | — | — |
| GET | `/index.html` | publica | 200 | 200 | 200 | — | — |
| GET | `/ds-guia.html` | publica | 200 | 200 | 200 | — | — |
| GET | `/api/presence` | login | 401 | 200 | 200 | auth | — |
| PUT | `/api/me/presence` | login | 401 | 400 | 400 | auth | — |
