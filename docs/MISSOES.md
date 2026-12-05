# Acompanhamento das missões — ZAPDESK EVOLUTION

Legenda: ✅ concluída · 🟡 parcial (base pronta) · ⏳ não iniciada

| Missão | Situação | Resumo |
|---|---|---|
| 001 Diagnóstico e arquitetura | ✅ | [DIAGNOSTICO.md](DIAGNOSTICO.md), [ARQUITETURA.md](ARQUITETURA.md) |
| 002 Multiempresa e banco | 🟡 | `companies`, `company_id`, migrações versionadas, auditoria, permissões. Atendimento antigo ainda é de uma empresa |
| 003 Interface e painel administrativo | 🟡 | Módulo 🦁 Comercial; painel executivo pendente |
| 004 Omnichannel | ⏳ | Conectores (Cloud API oficial, Instagram, Messenger, e-mail, Telegram, webchat) |
| 005 LION FLOW (editor visual) | ⏳ | Robô atual: menu de setores fixo; menu padrão LION a importar |
| 006 CRM | ⏳ | — |
| 007 LION PRICE | ✅ | Motor de preços, tabela de preços, proteções, adicionais, testes |
| 008 LION DOCS | ⏳ | — |
| 009 Comercial e reservas | 🟡 | Cotação no painel, pedido de reserva, envio da proposta pelo WhatsApp |
| 010 Aprovação humana | ✅ | Painel de decisão, justificativa, versões congeladas, histórico |
| 011 Checkout e gateways | 🟡 | Adaptadores, webhook assinado e idempotente, modo demo. Gateways reais aguardam contrato |
| 012 Frota | ⏳ | Cadastro de modelos já existe no catálogo; placas e manutenções pendentes |
| 013 Contratos | ⏳ | — |
| 014 Segurança e LGPD | 🟡 | Cabeçalhos HTTP, auditoria, permissões. Faltam hash de sessão, CSRF e retenção |
| 015 Testes integrados | 🟡 | 18 testes unitários e de fluxo + teste de navegador (Playwright) |
| 016 Produção | ⏳ | — |

---

## Entrega 1 — 05/12/2026

### Arquivos criados
- `src/core/migrate.js`: migrações versionadas (tabela `schema_migrations`)
- `src/core/tenancy.js`: empresas, configurações por empresa, auditoria
- `src/core/permissions.js`: permissões e o ator "Lion" sem poderes humanos
- `src/lion/pricing.js`: motor de preços (cálculo puro, em centavos)
- `src/lion/catalog.js`: categorias, veículos, pacotes de km, proteções e adicionais
- `src/lion/reservations.js`: pedidos de reserva, versões, decisões e histórico
- `src/lion/payments.js`: adaptadores de pagamento, checkout e webhook
- `src/lion/routes.js`: API `/api/lion/*` e `/api/payments/webhook/:provider`
- `src/lion/index.js`: carrega os módulos e aplica as migrações
- `test/pricing.test.js`, `test/reservations.test.js`
- `docs/*`

### Arquivos alterados
- `src/server.js`: cabeçalhos de segurança, corpo bruto do webhook, empresa e permissões no login, rotas novas
- `public/index.html`, `public/app.js`, `public/style.css`: módulo 🦁 Comercial, botão 💰 Cotar na conversa, coluna "Aprova reservas" em Usuários
- `package.json`: `npm test`
- `.env.example`: variáveis de pagamento (demo desligado)

### Testes
`npm test`: **18 de 18 aprovados**, cobrindo os 12 itens obrigatórios:

| # | Teste | Resultado |
|---|---|---|
| 1 | Desconto de 1 dia (0%) | ✅ |
| 2 | Desconto de 2 dias (2%) | ✅ |
| 3 | Desconto de 3 dias (4%) | ✅ |
| 4 | Limite de 62% | ✅ |
| 5 | Km acumulada (300 × 5 = 1.500) | ✅ |
| 6 | Km livre a partir de 3 dias, tarifa de 1.000 km | ✅ |
| 7 | Proteção sem desconto | ✅ |
| 8 | Taxas adicionais separadas e sem desconto | ✅ |
| 9 | Aprovação humana obrigatória (Lion e atendente sem permissão bloqueados) | ✅ |
| 10 | Checkout bloqueado antes da aprovação, após alteração e após expirar | ✅ |
| 11 | Pagamento só por webhook assinado, idempotente e com valor conferido | ✅ |
| 12 | Isolamento entre empresas | ✅ |

Teste de navegador (Playwright): administrador cadastra preços e veículo → atendente cota a partir da conversa → pedido aguardando análise → atendente não consegue aprovar (nem pela API) → administrador aprova com justificativa → libera pagamento (demo) → webhook com assinatura errada é recusado (401) → webhook certo confirma → webhook repetido é ignorado. Celular sem rolagem lateral. Teste geral do painel antigo sem regressões.

### Pendências
- Gateways reais (Mercado Pago, Asaas, Pagar.me): precisam de contrato, credenciais e homologação.
- Pesquisa de preços de concorrentes: precisa de fontes autorizadas. Não há API pública oficial da Localiza, Movida ou Unidas. Raspar os sites deles pode violar os termos de uso.
- Lion (IA) ainda não chama a cotação sozinho no WhatsApp. A API e as permissões do ator "lion" já estão prontas para isso.
- Reembolso e estorno pelo painel.
- Margem mínima e custo por veículo na recomendação de preço.
- Menu padrão LION (7 departamentos): **não** foi aplicado automaticamente para não trocar o menu que está em uso. Entra como modelo importável no LION FLOW.

### Riscos
- Commits no `main` vão para produção em até 10 minutos (updater).
- As proteções precisam de validação jurídica antes de serem oferecidas.

### Próximo passo
Missão 006 (CRM: cadastro unificado de clientes PF/PJ sem duplicidade entre canais) e 008 (LION DOCS), que alimentam o pedido de reserva. Depois, ligar o Lion à cotação no WhatsApp.
