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
