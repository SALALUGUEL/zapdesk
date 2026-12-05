# Diagnóstico inicial — ZAPDESK EVOLUTION (Missão 001)

Data: 05/12/2026 · Branch: `main` (única) · 63 commits

## 1. Estado atual

O ZapDesk está **em produção** em um VPS (Hostinger), atendendo a SAL Aluguel de Carros e a Pantanal Locadora por um único número de WhatsApp. É um painel de atendimento multiatendente estável e muito usado.

**Atenção operacional:** o serviço `updater` (docker-compose) puxa o `main` do GitHub **a cada 10 minutos** e reconstrói o container. Todo commit no `main` vai para produção sozinho. Por isso as mudanças precisam ser incrementais, aditivas e testadas antes do push.

## 2. Arquitetura encontrada

| Camada | Tecnologia |
|---|---|
| Servidor | Node.js 22 (ESM), Express 5, Socket.io 4 |
| Banco | SQLite (better-sqlite3), WAL, arquivo único em `data/` |
| WhatsApp | Baileys 7 (protocolo não oficial do WhatsApp Web) |
| IA | SDK da Anthropic (resumo, sugestões, fiscalização) |
| Front-end | HTML + CSS + JavaScript puro (sem framework, sem build) |
| Notificações | Web Push (VAPID) + PWA |
| Implantação | Docker Compose: `zapdesk` + `caddy` (HTTPS) + `updater` |

Monólito modular: `src/server.js` (rotas), um módulo por domínio (`chats`, `bot`, `team`, `privacy`, `reports`, `broadcast`...), e `public/app.js` com toda a interface.

**Decisão:** manter a stack. Ela atende bem um volume de centenas de conversas por dia, não tem etapa de build e quem cuida do servidor não é técnico. Trocar por outro framework seria só risco, sem ganho imediato. Os módulos novos seguem o mesmo padrão, isolados em `src/core/` e `src/lion/`.

## 3. Funcionalidades existentes (funcionando)

- Atendimento WhatsApp multiatendente: fila, "minhas", todas, fechadas; assumir e transferir.
- Setores e robô de menu, horário de funcionamento, almoço, boas-vindas, encerramento e pesquisa de satisfação (1 a 5).
- Mídias (foto, vídeo, áudio, PDF, figurinhas, contatos), visualizador, impressão, download em ZIP.
- Respostas rápidas, notas internas, etiquetas, ficha do cliente, mensagens agendadas, encaminhar, apagar e editar.
- Modo privacidade (pedido de acesso a conversas de outros) e grupos com equipe que acompanha.
- Chat interno da equipe (canais, grupos, arquivos).
- Relatórios com filtros, impressão e planilha; fiscalização por IA (nota de atendimento).
- Disparos em massa com proteção anti-bloqueio e SAIR.
- Backup, registro de acessos e bloqueio por tentativas de senha.
- PWA para celular, tema escuro, papéis de parede.

## 4. Funcionalidades ausentes (pedidas na missão)

Multiempresa, permissões por perfil, LION FLOW (editor visual), omnichannel (Instagram, Messenger, e-mail, Telegram, webchat), CRM com funil, LION PRICE, LION DOCS (OCR/LGPD), reservas com aprovação humana, checkout, frota, contratos, painel executivo.

## 5. Problemas e riscos identificados

| # | Problema | Gravidade | Situação |
|---|---|---|---|
| 1 | Deploy automático do `main` sem rodar testes | Alta | Testes criados (`npm test`). Pendente: rodar os testes no updater antes de publicar |
| 2 | Container `updater` com acesso ao `docker.sock` (equivale a root no host) | Média | Documentado. Alternativa: webhook de deploy com usuário restrito |
| 3 | WhatsApp via Baileys (não oficial): risco de banimento e quebras quando o WhatsApp muda | Alta | Inerente. Plano: conector oficial (WhatsApp Cloud API) na Missão 004 |
| 4 | Tokens de sessão gravados em texto puro no banco | Média | Pendente: guardar só o hash (Missão 014) |
| 5 | Sem cabeçalhos de segurança HTTP | Baixa | **Corrigido**: nosniff, X-Frame-Options, Referrer-Policy |
| 6 | Sem migrações versionadas (ALTERs soltos em db.js) | Média | **Corrigido para os módulos novos**: `src/core/migrate.js` |
| 7 | Sem testes automatizados | Alta | **Iniciado**: 18 testes das regras críticas |
| 8 | Monousuário de empresa (single-tenant) | Alta para SaaS | **Base criada**: `companies`, `company_id`; módulos novos isolados por empresa |
| 9 | Perfis só admin/atendente | Média | **Iniciado**: permissões avulsas (`reservas.aprovar`, `pagamentos.liberar`...) |
| 10 | SQLite limita a escala horizontal (um único servidor) | Média para SaaS | OK até milhares de conversas/dia. Plano de migração para PostgreSQL na Missão 016 |
| 11 | CSRF: proteção só por cookie SameSite=Lax + JSON | Baixa | Pendente: token CSRF (Missão 014) |

## 6. Plano de implementação

Ver [MISSOES.md](MISSOES.md). Ordem adotada, seguindo a prioridade pedida (arquitetura, banco, regras de preço e aprovação humana):

1. **001** Diagnóstico ✔
2. **002** Base multiempresa + migrações + permissões ✔ (base)
3. **007** LION PRICE (motor + tabela de preços) ✔
4. **010** Aprovação humana ✔
5. **011** Checkout (arquitetura + demo, sem gateway real) ✔
6. **009** Cotação e pedidos no painel ✔ (início)
7. Próximas: 006 CRM → 008 LION DOCS → 005 LION FLOW → 004 Omnichannel → 012 Frota → 013 Contratos → 014/015/016.

## 7. Riscos técnicos do plano

- **Produção ao vivo:** cada push vai ao ar em até 10 min. Mitigação: módulos novos só acrescentam e são testados localmente antes do push.
- **Multiempresa no atendimento antigo:** as tabelas de conversas ainda não têm `company_id`. Levar o WhatsApp para várias empresas exige uma sessão do WhatsApp por empresa. É uma mudança grande, planejada para a Missão 004.
- **Integrações externas** (Meta, gateways, OCR, assinatura eletrônica, pesquisa de preços) dependem de contratos e credenciais da empresa. Nada foi simulado como se fosse real.
- **Proteções Bronze/Prata/Ouro:** a estrutura contratual precisa de validação jurídica e regulatória (SUSEP) antes de ir para o cliente.
