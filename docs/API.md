# API — módulo comercial

Todas as rotas `/api/lion/*` exigem login (cookie de sessão) e trabalham **só na empresa do usuário logado**. Erros: `{ "error": "mensagem", "code": "CODIGO" }`.

| Método | Rota | Permissão | Descrição |
|---|---|---|---|
| GET | `/api/lion/catalog` | reservas.ver | Categorias, veículos, preços de km, proteções, adicionais, configurações, situação do pagamento e suas permissões |
| PUT | `/api/lion/categories/:id` | precos.gerenciar | `{daily_cents, extra_km_cents, passengers, active}` |
| POST | `/api/lion/models` | precos.gerenciar | Cria veículo |
| PUT | `/api/lion/models/:id` | precos.gerenciar | Edita veículo |
| PUT | `/api/lion/km-prices` | precos.gerenciar | `{category_id, model_id (0 = categoria), prices: {"1":c,"100":c,"300":c,"1000":c}}` (`null` apaga) |
| PUT | `/api/lion/protections/:code` | precos.gerenciar | `{rate_ppm, coverages, deductible, exclusions, conditions, active}` |
| PUT | `/api/lion/fees/:code` | precos.gerenciar | Cria ou edita adicional `{name, cents, per_day, active}` |
| PUT | `/api/lion/settings` | precos.gerenciar | `{proposal_validity_hours, payment_provider*}` (*só admin) |
| POST | `/api/lion/quote` | reservas.criar | Calcula a cotação `{model_id, start_at, end_at, km_package, protection, fees:[{code,qty}]}` |
| GET | `/api/lion/reservations?status=&q=` | reservas.ver | Lista pedidos |
| POST | `/api/lion/reservations` | reservas.criar | Cria pedido (cotação + `customer_name`, `customer_phone`, `customer_doc`, `customer_email`, `chat_id`, `notes`) |
| GET | `/api/lion/reservations/:id` | reservas.ver | Detalhe com versões, histórico e pagamentos |
| PUT | `/api/lion/reservations/:id` | reservas.criar | Altera a proposta (gera nova versão) |
| POST | `/api/lion/reservations/:id/decision` | reservas.aprovar (humano) | `{decision: aprovar\|rejeitar\|pedir_documentos\|pedir_correcao\|devolver_revisao, justification}` |
| POST | `/api/lion/reservations/:id/cancel` | reservas.criar (humano) | `{justification}` |
| POST | `/api/lion/reservations/:id/checkout` | pagamentos.liberar (humano) | Libera o pagamento do pedido aprovado |
| POST | `/api/lion/reservations/:id/send` | reservas.criar | Envia o resumo da proposta para o WhatsApp da conversa ligada |
| GET | `/api/lion/permissions` | login | Lista as permissões |
| PUT | `/api/lion/users/:id/permissions` | admin | `{permissions: [...]}` |
| POST | `/api/payments/webhook/:provider` | assinatura | Webhook do gateway (ver APROVACAO-E-PAGAMENTOS.md) |

Datas são em segundos (Unix). Valores são em centavos.
