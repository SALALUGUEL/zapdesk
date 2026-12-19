# Painel das frentes paralelas

Coordenação: sessão principal do Claude (distribui as missões, integra as branches, roda os testes de integração e publica nas janelas de Cuiabá).
Cada frente trabalha numa cópia própria do repositório (git worktree), com branch e número de migração próprios. Regras e padrões: brief das frentes (padrões em `sal/LEIA-ME-PRIMEIRO.md` e neste painel).

## Onda 1 — iniciada em 18/12/2026, 22h30 (Cuiabá)

| Frente | Escopo | Migração | Situação | Entregas integradas | Testes |
|---|---|---|---|---|---|
| SAL RENT | reservas, locações, tarifas, contratos | 086 | em execução | — | — |
| SAL FLEET + SERVICE | veículos, vistoria, manutenção | 087 | em execução | — | — |
| SAL FINANCE | financeiro, tesouraria, faturamento, cobrança | 088 | em execução | — | — |
| SAL PEOPLE | RH e departamento pessoal | 089 | em execução | — | — |
| SAL DOCS | gestão documental | 090 | em execução | — | — |
| SAL BI | indicadores, dashboards, relatórios | 091 | em execução | — | — |
| SAL CRM + portais | clientes, fornecedores, CLIENT/DRIVER/OWNER | 092 | em execução | — | — |
| SAL SECURITY + CORE | autenticação, sessões, permissões, auditoria, LGPD | 093 | em execução | — | — |

## Onda 2 — próxima (assim que houver frente livre)

SAL SUPPLY + STOCK (094), SAL TENDER (095), SAL LEGAL (096), SAL ACCOUNTING + TAX (097), SAL MARKETING (098), SAL GOVERNANCE (099).

## Publicações

| Data/hora | Commit | O que entrou |
|---|---|---|
