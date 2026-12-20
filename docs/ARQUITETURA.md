# Arquitetura — ZAPDESK EVOLUTION

## Visão geral

```
Navegador (public/*)  ──HTTP/JSON + Socket.io──►  Express (src/server.js)
                                                    ├─ Atendimento: chats, bot, team, privacy, broadcast, reports...
                                                    ├─ src/core/   migrações · empresas · permissões · auditoria
                                                    └─ src/lion/   preços · catálogo · reservas · pagamentos · rotas
                                                         │
WhatsApp (Baileys) ◄──► src/whatsapp.js              SQLite (data/zapdesk.db)
Gateways ──webhook assinado──► /api/payments/webhook/:provider
```

## Decisões

| Decisão | Motivo |
|---|---|
| Manter Node + Express + SQLite + JS puro | Já funciona em produção, sem etapa de build e com manutenção simples. Trocar não traz ganho agora |
| Módulos novos em `src/core` e `src/lion` | Separa o SaaS novo do atendimento existente, que segue intocado |
| Migrações versionadas (`schema_migrations`) | Banco evolui com segurança e cada migração roda uma vez, em transação |
| `company_id` em toda tabela nova + filtro obrigatório | Isolamento entre empresas testado. A empresa vem do login, nunca do navegador |
| Motor de preço puro (sem banco) | Fácil de testar e igual para todos os canais |
| Valores em centavos inteiros | Sem erro de ponto flutuante |
| Ator "lion" separado do ator "user" | A IA nunca herda poderes humanos (`HUMAN_ONLY`) |
| Adaptadores de pagamento | Troca de gateway sem mexer no fluxo; nenhum gateway real ligado sem contrato |
| Hash SHA-256 da proposta | Prova de que o que foi pago é exatamente o que foi aprovado |

## Modelo de dados (módulos novos)

| Tabela | Conteúdo |
|---|---|
| `schema_migrations` | migrações aplicadas |
| `companies` | empresas (1 = instalação atual) |
| `company_settings` | configurações por empresa (validade da proposta, faixa de proteção, gateway...) |
| `audit_log` | quem fez o quê, quando (sem dados sensíveis) |
| `users` (+ `company_id`, `is_superadmin`, `permissions`) | permissões avulsas em JSON |
| `vehicle_categories` | 8 categorias padrão, diária padrão, km excedente |
| `vehicle_models` | marca, modelo, ano, versão, valor de mercado, aquisição, custo, diária, semanal, mensal, unidades, foto, características |
| `km_prices` | preço por dia de cada pacote, por categoria (`model_id = 0`) ou por veículo |
| `protection_plans` | Bronze, Prata e Ouro: taxa (ppm), coberturas, franquia, exclusões, condições |
| `fee_types` | adicionais (fixo ou por dia) |
| `reservation_requests` | pedido: cliente, proposta atual, hash, versão, aprovação congelada |
| `reservation_versions` | todas as versões da proposta |
| `reservation_events` | histórico: decisões com justificativa, alterações, pagamento |
| `payments` | cobranças (provedor, referência, valor, versão, situação) |
| `payment_events` | eventos de webhook já processados (idempotência) |

## Escalabilidade (caminho para SaaS)

1. **Agora:** um servidor, SQLite, empresa 1. Aguenta o volume atual com folga.
2. **Várias empresas no mesmo servidor:** levar `company_id` às tabelas de atendimento e abrir uma sessão de WhatsApp por empresa (ou WhatsApp Cloud API oficial, que é o recomendado).
3. **Milhares de empresas:** PostgreSQL (o SQL dos módulos novos é padrão e portável), fila de tarefas (Redis/BullMQ) para envios e webhooks, arquivos em armazenamento de objetos (S3) e vários servidores atrás de balanceador.

## Índices e desempenho (137)

Medido num banco sintético grande (20 mil clientes e conversas, 300 mil mensagens, 300 mil registros de auditoria, 60 mil lançamentos, 20 mil faturas, 1.500 carros, 15 mil OS, 30 mil lançamentos contábeis) com o servidor de verdade e `EXPLAIN QUERY PLAN`. A migração **137_indices** (`src/core/indices-137.js`, importada por último em `src/lion/index.js`) só cria índices (`CREATE INDEX IF NOT EXISTS`); na primeira subida com muitos dados leva alguns segundos uma única vez.

| Rota | Antes | Depois | O que mudou |
|---|---|---|---|
| `GET /api/crm/customers` | ~2,8 s | ~3 ms | índices `reservation_requests(customer_id)`, `opportunities(customer_id, stage)`, `customers(company_id, updated_at)` |
| `GET /api/seguranca/auditoria` | ~370 ms | ~10 ms | `audit_log(company_id, id)` |
| `GET /api/seguranca/auditoria/filtros` | ~710 ms | ~90 ms | `audit_log(company_id, action)` e `(company_id, entity, entity_id)` |
| `GET /api/lion/dashboard` | ~1,3 s | ~0,55 s | pedidos por `created_at`; pendência de garantia só para carro com garantia ativa |
| `GET /api/frota/veiculos` / `resumo` | ~1,2–1,3 s | ~0,4–0,6 s | idem + `fleet_uses(vehicle_id, returned_at, start_date)` e `fleet_work_orders(vehicle_id, status)` |
| `GET /api/manutencao/resumo` | ~1,1 s | ~0,57 s | idem |
| `GET /api/diretoria/painel` | ~750 ms | ~360 ms | índice de competência do Financeiro, saldo de contas coberto, linhas contábeis cobertas |
| `GET /api/caixa/fluxo` | ~90 ms | ~26 ms | `fin_movements(account_id, date, amount_cents)` |

Regras para quem mexe: o índice `idx137_fin_competencia` usa **a mesma expressão** da consulta da rentabilidade (`COALESCE(due_date, date(created_at, 'unixepoch', '-4 hours'))`); mudou a consulta, mude o índice. O restante do tempo da Frota/painéis vem das pendências calculadas carro a carro (`alertsOf` + `extraAlerts`): o próximo ganho é calcular essas pendências em lote.

**Pendências da frota em lote (141).** `listVehicles`, `fleetSummary` e `revisionAlerts` rodam dentro de `inAlertBatch(ids, fn)` (`src/frota/store.js`): cada fonte de pendência (uso aberto, caução, km/dia, preventiva, documentos, chaves, recall, pneus, vistoria, garantia) busca de uma vez para todos os carros (`json_each`) e guarda por carro; fora do lote (ficha de um carro) usa a consulta por carro. Ordens explícitas (`ORDER BY ..., id`) deixam o resultado idêntico — `test/frente141-frota-pendencias-lote.test.js` compara as duas formas. Medido (1.500 carros, 10 serviços e 6 usos por carro, média de 3 execuções): `listVehicles` 777 → 104 ms, `fleetSummary` 721 → 50 ms, `revisionAlerts` 782 → 62 ms; com 60 carros, as consultas da lista caem de 1.004 para 90. Para nova pendência em `extraAlerts`, use `batchRows`/`batchMap` (ou a consulta vai para cada carro de novo).

