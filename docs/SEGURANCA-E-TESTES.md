# Segurança, LGPD e testes

## Já implementado
- Senhas com bcrypt. Bloqueio de 15 min após 5 senhas erradas. Registro de acessos.
- Cookie de sessão `HttpOnly`, `SameSite=Lax`, `Secure` em HTTPS. Sessão de 30 dias.
- Cabeçalhos: `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: same-origin`.
- Isolamento por empresa nos módulos novos (testado).
- Permissões avulsas. Ações críticas só para humanos (`HUMAN_ONLY`).
- `audit_log` e `reservation_events`, sem senhas, tokens, documentos ou cartão.
- Webhook com HMAC em tempo constante e idempotência.
- Documentos de clientes criptografados (AES-256-GCM), tipo conferido pelo conteúdo, toda visualização auditada (ver LION-DOCS.md).
- Nenhum dado de cartão passa pelo sistema (o checkout é do gateway).
- HTTPS automático (Caddy).

## Pendente (Missão 014)
- Guardar só o hash dos tokens de sessão.
- Token CSRF nas rotas que alteram dados.
- Política de retenção automática e relatório de dados do titular (o consentimento de marketing e a anonimização já existem no CRM).
- Rodar `npm test` no updater **antes** de publicar.
- Trocar o acesso do updater ao `docker.sock` por um mecanismo restrito.

## Variáveis de ambiente novas

| Variável | Uso | Produção |
|---|---|---|
| `PAYMENTS_DEMO` | `1` habilita o gateway de demonstração | **não definir** |
| `PAYMENT_WEBHOOK_SECRET_DEMO` | segredo do webhook demo | **não definir** |
| `DOCS_ENCRYPTION_KEY` | chave dos documentos (64 hex) | recomendado; sem ela usa `data/docs.key` |

## Testes

```bash
npm install
npm test            # 51 testes (preço, aprovação, checkout, webhook, CRM, documentos, Lion, LION FLOW, isolamento, LGPD)
```

Os testes criam um banco temporário próprio e não tocam no `data/` real.
