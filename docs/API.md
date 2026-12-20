# API — módulo comercial

Todas as rotas `/api/lion/*` exigem login (cookie de sessão) e trabalham **só na empresa do usuário logado**. Erros: `{ "error": "mensagem", "code": "CODIGO" }`. Erro não previsto vira `500` com `code: ERRO_INTERNO`, sem detalhes técnicos. Códigos de negócio: ver APROVACAO-E-PAGAMENTOS.md.

| Método | Rota | Permissão | Descrição |
|---|---|---|---|
| GET | `/api/lion/catalog` | reservas.ver | Categorias, veículos, preços de km, proteções, adicionais, configurações, situação do pagamento e suas permissões. Custos e valor de mercado (`acquisition_cents`, `monthly_cost_cents`, `market_value_cents`) só com `precos.gerenciar` |
| PUT | `/api/lion/categories/:id` | precos.gerenciar | `{daily_cents, extra_km_cents, passengers, active}`. Campos não enviados são mantidos |
| POST | `/api/lion/models` | precos.gerenciar | Cria veículo |
| PUT | `/api/lion/models/:id` | precos.gerenciar | Edita veículo. `units` = quantidade de carros desse modelo (a soma dá a capacidade da categoria). Campos não enviados são mantidos |
| GET | `/api/lion/models/:id/foto` | reservas.ver | 148: foto do modelo enviada como arquivo (decifrada; `Content-Security-Policy: default-src 'none'; sandbox`). 404 sem foto ou modelo de outra empresa |
| POST | `/api/lion/models/:id/foto` | precos.gerenciar (só pessoas) | 148: envia/troca a foto (`multipart`, campo `file`; JPG/PNG/WEBP pelo conteúdo, até 5 MB). Auditoria `precos.veiculo_foto` |
| DELETE | `/api/lion/models/:id/foto` | precos.gerenciar (só pessoas) | 148: remove a foto enviada (o arquivo fica guardado; volta ao endereço antigo, se houver). Auditoria `precos.veiculo_foto_removida` |
| PUT | `/api/lion/km-prices` | precos.gerenciar | `{category_id, model_id (0 = categoria), prices: {"1":c,"100":c,"300":c,"1000":c}}` (`null` apaga) |
| PUT | `/api/lion/protections/:code` | precos.gerenciar | `{rate_ppm, coverages, deductible, exclusions, conditions, active}`. Campos não enviados são mantidos |
| PUT | `/api/lion/fees/:code` | precos.gerenciar | Cria ou edita adicional `{name, cents, per_day, active}` |
| PUT | `/api/lion/settings` | precos.gerenciar | `{proposal_validity_hours, payment_provider*}` (*só admin) |
| POST | `/api/lion/quote` | reservas.criar | Calcula a cotação `{model_id, start_at, end_at, km_package, protection, fees:[{code,qty}]}` |
| GET | `/api/lion/dashboard?period=hoje\|7d\|30d\|mes\|mes_anterior\|ano\|custom&from=AAAA-MM-DD&to=AAAA-MM-DD` | painel.ver (humano) | Painel executivo (só leitura): `atual`, `anterior`, `agora`, `serie`, `por_categoria`, `por_origem`, `top_veiculos`, `por_status`, `contratos`, `crm`, `atendimento` |
| GET | `/api/lion/reservations?status=&q=` | reservas.ver | Lista pedidos |
| POST | `/api/lion/reservations` | reservas.criar | Cria pedido. Corpo: campos da cotação (`/quote`), com `model_id`, `start_at` e `end_at` obrigatórios (`PERIODO_OBRIGATORIO`), mais `customer_name`, `customer_phone`, `customer_doc`, `customer_email`, `chat_id` e `notes`. Não tem placa: o pedido é por categoria |
| GET | `/api/lion/reservations/:id` | reservas.ver | Detalhe com versões, histórico e pagamentos. Enquanto o pedido espera análise, traz `disponibilidade` (carros livres da categoria no período) |
| PUT | `/api/lion/reservations/:id` | reservas.criar | Altera a proposta (gera nova versão) |
| PUT | `/api/lion/reservations/:id/local` | reservas.criar (humano) | Local de entrega/retirada (Missão 074): `pickup_mode`/`return_mode` (`loja`\|`endereco`), `*_unit_id`, `*_address`, `*_reference`, `*_map_url`, `*_time` (HH:MM), `delivery_fee` (reais) ou `delivery_fee_cents`, `local_notes`. Fora da proposta: não muda versão, hash nem aprovação; vai para o histórico. O detalhe traz `local`, `local_units` e `logistica` |
| POST | `/api/lion/reservations/:id/decision` | reservas.aprovar (humano) | `{decision: aprovar\|rejeitar\|pedir_documentos\|pedir_correcao\|devolver_revisao, justification}` (justificativa com 3 caracteres ou mais). `aprovar` confere a vaga da categoria no período (`SEM_DISPONIBILIDADE`, 409) e congela a versão |
| POST | `/api/lion/reservations/:id/cancel` | quem criou o pedido ou `reservas.aprovar` (humano) | `{justification}`. Pedido confirmado não se cancela por aqui: só por estorno do gateway |
| POST | `/api/lion/reservations/:id/checkout` | pagamentos.liberar (humano) | Libera o pagamento do pedido aprovado. Erros: `APROVACAO_EXPIRADA`, `CHECKOUT_BLOQUEADO`, `SEM_DISPONIBILIDADE`, `CHECKOUT_EM_ANDAMENTO`, `SEM_GATEWAY`, `GATEWAY_FALHOU` |
| GET | `/api/lion/payments/conciliacao` | pagamentos.liberar (humano) | Cobranças `pago_a_conciliar` da empresa, com código, cliente, valor e data do pagamento. Alimenta a faixa do Comercial |
| POST | `/api/lion/payments/:id/conciliar` | pagamentos.liberar (humano) | `{justification}` com no mínimo 10 caracteres. Marca a cobrança como `conciliado` e grava a nota. Não confirma nem reativa o pedido. Erros: `PAGAMENTO_NAO_CONCILIAVEL` (409), `JUSTIFICATIVA_OBRIGATORIA`, `NAO_ENCONTRADO`, `SOMENTE_HUMANO` |
| POST | `/api/lion/reservations/:id/send` | reservas.criar | Envia o resumo da proposta para o WhatsApp da conversa ligada |
| GET | `/api/lion/permissions` | login | Lista as permissões |
| PUT | `/api/lion/users/:id/permissions` | admin | `{permissions: [...]}` |
| POST | `/api/payments/webhook/:provider` | assinatura | Webhook do gateway (ver APROVACAO-E-PAGAMENTOS.md) |
| GET | `/api/lion/assistente/contexto?modulo=&aba=` | login (pessoa) | 132: empresa ativa, pessoa, módulo (`permitido`, `so_humano`), sugestões rápidas, IA e assistente ligados (ver LION-ASSISTENTE.md) |
| GET | `/api/lion/assistente/alertas` | login (pessoa) | 132: avisos operacionais só leitura, conforme as permissões e unidades da pessoa |
| POST | `/api/lion/assistente/perguntar` | login (pessoa) | 132: `{pergunta, modulo, aba, historico}` → `{id, status: ok\|bloqueado, resposta}`. Pedido de operação → `bloqueado` sem IA. Erros: `PERGUNTA_VAZIA`, `IA_DESATIVADA` (409), `ASSISTENTE_DESLIGADO` (409), `LIMITE_PERGUNTAS` (429), `IA_FALHOU` (502) |
| GET | `/api/lion/assistente/historico[?todos=1]` | login; `todos` só admin ou seguranca.ver | 132: perguntas da própria pessoa; com `todos=1`, toda a atividade do Lion na empresa (painel, WhatsApp, site) e os encaminhamentos |
| PUT | `/api/lion/assistente/config` | admin | 132: `{ligado}` liga/desliga o assistente na empresa |

Datas são em segundos (Unix). Valores são em centavos.

## CRM — `/api/crm/*`

| Método | Rota | Permissão | Descrição |
|---|---|---|---|
| GET | `/api/crm/meta` | crm.ver | Situações do cliente e etapas do funil |
| GET | `/api/crm/customers?q=&stage=&type=` | crm.ver | Lista/procura (nome, CPF/CNPJ, telefone, e-mail) |
| POST | `/api/crm/customers` | crm.editar | Cria cliente (`type` pf/pj, `name`, `doc`, `phone`, `email`, CNH, endereço, `consent_marketing`...) |
| GET | `/api/crm/customers/:id` | crm.ver | Ficha completa: contatos, conversas, condutores, oportunidades, reservas, lembretes, histórico, possíveis duplicados |
| GET | `/api/crm/customers/:id/relacionamento` | crm.ver | Classificação interna (conta aberta), restrições, NPS, fidelidade e mesclagens — demais rotas de Relacionamento em docs/CRM.md §4 |
| PUT | `/api/crm/customers/:id` | crm.editar | Altera |
| POST | `/api/crm/customers/:id/merge` | crm.editar | `{from_id}` une o outro cadastro a este: transfere todos os registros ligados e guarda a cópia do outro em `crm_merges` (CPF/CNPJ diferentes são recusados) |
| POST | `/api/crm/customers/:id/anonymize` | admin | `{reason}` LGPD, sem volta |
| GET | `/api/crm/customers/:id/lgpd-report[?format=json]` | admin | Relatório do titular (página para imprimir ou JSON). Registrado na auditoria |
| GET | `/api/crm/lgpd/retention` | admin | Prazo de guarda, última execução e registro das ações LGPD |
| PUT | `/api/crm/lgpd/retention` | admin | `{months (0 = desligado, 6–120), docs_days (30–3650)}` |
| POST | `/api/crm/lgpd/retention/preview` | admin | `{months}` simula quem seria anonimizado (não altera nada) |
| POST | `/api/crm/customers/:id/notes` | crm.editar | `{text}` |
| POST/PUT | `/api/crm/customers/:id/drivers[/:did]` | crm.editar | Condutores (PJ) |
| POST | `/api/crm/from-chat` | crm.editar | `{chat_id}` acha ou cria o cliente da conversa |
| POST | `/api/crm/import-chats` | admin | Importa as conversas individuais |
| GET | `/api/crm/pipeline?mine=1` | crm.ver | Funil |
| POST/PUT | `/api/crm/opportunities[/:id]` | crm.editar | `{customer_id, title, value_cents, stage, lost_reason}` |
| GET/POST | `/api/crm/reminders` | crm.ver / crm.editar | Meus lembretes / criar `{customer_id, text, due_at}` |
| POST | `/api/crm/reminders/:id/done` | crm.ver | Marca como feito |
| GET | `/api/crm/customers/:id/360` | crm.ver (+ permissão de cada módulo por bloco) | Ficha 360º: origem, conversas, reservas, contratos, faturas/recibos/saldo, multas, solicitações, tarefas, avaliações e linha do tempo (docs/CRM.md) |
| GET | `/api/crm/segmentos/meta` · `/api/crm/segmentos[?all=1]` | crm.ver | Opções dos filtros; segmentos salvos |
| POST | `/api/crm/segmentos/previa` | crm.ver | `{filters}` contagem prévia e amostra (não salva) |
| POST/PUT | `/api/crm/segmentos[/:id]` | crm.editar | Salvar/editar/arquivar `{name, description, filters, active}` (auditado) |
| GET | `/api/crm/segmentos/:id/clientes[.csv]` | crm.ver (CSV: + relatorios.ver) | Lista recalculada / CSV (exportação auditada) |

## LION DOCS — `/api/crm/*`

| Método | Rota | Permissão | Descrição |
|---|---|---|---|
| GET | `/api/crm/doc-meta` | login | Tipos, situações, exigidos por PF/PJ e se a IA está ligada |
| GET | `/api/crm/customers/:id/documents` | docs.ver | `{docs, missing}` |
| POST | `/api/crm/customers/:id/documents` | crm.editar | multipart: `file`, `type`, `expires_at` |
| POST | `/api/crm/customers/:id/documents/from-message` | crm.editar | `{message_id, type, expires_at}` arquivo recebido no WhatsApp |
| GET | `/api/crm/documents/:id/file[?dl=1]` | docs.ver | Arquivo decifrado (registrado no audit_log) |
| POST | `/api/crm/documents/:id/extract` | docs.ver | Leitura por IA + divergências |
| POST | `/api/crm/documents/:id/review` | docs.validar (pessoa) | `{status: aprovado\|recusado\|em_validacao, note, expires_at}` |
| POST | `/api/crm/documents/:id/delete-file` | admin | `{reason}` |
| POST | `/api/crm/customers/:id/request-docs` | crm.editar | Envia pelo WhatsApp a lista do que falta |

## LION FLOW — `/api/flow/*` (administrador)

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/flow/meta` | Tipos de bloco, campos da ficha, condições, canais |
| GET | `/api/flow/:canal` | Rascunho, versão publicada, conferência, setores e estatísticas (30 dias) |
| PUT | `/api/flow/:canal/draft` | `{flow}` salva o rascunho |
| POST | `/api/flow/:canal/publish` | `{note}` publica (recusa se houver erros) |
| POST | `/api/flow/:canal/unpublish` | Volta ao menu clássico |
| GET | `/api/flow/:canal/versions` | Versões publicadas |
| POST | `/api/flow/:canal/versions/:id/restore` | Copia a versão para o rascunho |
| GET | `/api/flow/:canal/template/:nome` | `atual` ou `lion` |
| POST | `/api/flow/:canal/validate` | `{flow}` confere sem salvar: `{errors, warnings, issues:[{node, level, msg}]}` |
| POST | `/api/flow/:canal/simulate` | `{flow, state, input, ctx}` roda o motor sem enviar nada |

Cada bloco pode trazer `x`, `y` e `collapsed: true`, restos do editor antigo em tela (posição e submenu recolhido). O editor atual não usa esses campos e o motor do robô também não: são mantidos ao salvar e não mudam o comportamento.

## Contratos — `/api/contracts/*`

| Método | Rota | Permissão | Descrição |
|---|---|---|---|
| GET | `/api/contracts/meta` | contratos.ver | Situações, campos, dados da empresa, modelo em uso e versões |
| PUT | `/api/contracts/company` | admin | `{razao, cnpj, endereco, telefone, foro}` |
| PUT | `/api/contracts/template` | admin | `{body, note}` salva nova versão do modelo |
| GET | `/api/contracts/template/:versao` | contratos.ver | Texto de uma versão (0 = padrão) |
| POST | `/api/contracts/template/preview` | contratos.ver | `{body}` → `{html, errors}` com dados de exemplo |
| GET | `/api/contracts/precheck/:reservaId` | contratos.ver | `{blockers, pending}` |
| GET | `/api/contracts?reservation_id=&status=&q=` | contratos.ver | Lista |
| POST | `/api/contracts` | contratos.emitir (pessoa) | `{reservation_id, override_reason}` emite |
| GET | `/api/contracts/:id` | contratos.ver | Detalhe e histórico |
| GET | `/api/contracts/:id/print` | contratos.ver | Página HTML para imprimir/salvar PDF (registrada no audit_log) |
| POST | `/api/contracts/:id/link` | contratos.emitir | Gera link de aceite `{url, expires_at}` (anula o anterior) |
| POST | `/api/contracts/:id/send` | contratos.emitir | Gera link e envia pela conversa da reserva |
| POST | `/api/contracts/:id/signed` | contratos.emitir | multipart `file`: contrato assinado em papel |
| POST | `/api/contracts/:id/cancel` | contratos.emitir | `{reason}` |

Públicas (sem login, o token do link é a chave):

| Método | Rota | Descrição |
|---|---|---|
| GET | `/contrato/:token` | Página de leitura e aceite |
| POST | `/api/public/contracts/:token/accept` | `{doc, agree: true}` |

## Chat do site — público (ver CHAT-DO-SITE.md)
| Método | Rota | Acesso | O que faz |
|---|---|---|---|
| GET | `/webchat.js` | público | Script para colar no site (botão + janela) |
| GET | `/webchat` | público | Janela do chat (só abre dentro dos sites autorizados; link direto funciona em qualquer lugar) |
| GET | `/webchat/api/config` | público | Título, cor, saudação, ligado/desligado |
| POST | `/webchat/api/start` | público (limite por IP) | `{name, phone?, email?, consent: true, page?}` → `{token}` |
| POST | `/webchat/api/send` | `X-Webchat-Token` | `{text}` (até 2000 caracteres, 20/min) |
| GET | `/webchat/api/messages?after=` | `X-Webchat-Token` | Mensagens novas; marca as do atendente como lidas |
| GET | `/webchat/api/media/:id?t=` | código do visitante | Arquivo mandado pelo atendente |
| GET/PUT | `/api/webchat/settings` | admin | `{enabled, title, greeting, color, origins}` |

## Saúde do sistema
| Método | Rota | Acesso | O que faz |
|---|---|---|---|
| GET | `/healthz` | público | `{ok:true}` se o servidor e o banco respondem (usado pelo Docker) |
| GET | `/api/system/health` | admin | Checagens (banco, WhatsApp, backup, disco, atualização, erros, memória), versão e erros das últimas 24 h |
