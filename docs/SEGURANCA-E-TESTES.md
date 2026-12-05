# Segurança, LGPD e testes

## Já implementado
- Senhas com bcrypt. Bloqueio de 15 min após 5 senhas erradas. Registro de acessos.
- Cookie de sessão `HttpOnly`, `SameSite=Lax`, `Secure` em HTTPS. Sessão de 30 dias.
- Cabeçalhos: `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: same-origin`.
- Isolamento por empresa nos módulos novos (testado).
- Permissões avulsas. Ações críticas só para humanos (`HUMAN_ONLY`).
- `audit_log` e `reservation_events`, sem senhas, tokens, documentos ou cartão.
- Webhook com HMAC em tempo constante e idempotência.
- Nenhum dado de cartão passa pelo sistema (o checkout é do gateway).
- HTTPS automático (Caddy).

## Pendente (Missão 014)
- Guardar só o hash dos tokens de sessão.
- Token CSRF nas rotas que alteram dados.
- Criptografia de documentos pessoais em repouso (LION DOCS).
- Política de retenção e exclusão (LGPD), registro de consentimento, relatório de dados do titular.
- Rodar `npm test` no updater **antes** de publicar.
- Trocar o acesso do updater ao `docker.sock` por um mecanismo restrito.

## Variáveis de ambiente novas

| Variável | Uso | Produção |
|---|---|---|
| `PAYMENTS_DEMO` | `1` habilita o gateway de demonstração | **não definir** |
| `PAYMENT_WEBHOOK_SECRET_DEMO` | segredo do webhook demo | **não definir** |

## Testes

```bash
npm install
npm test            # 18 testes (motor de preço, aprovação, checkout, webhook, isolamento)
```

Os testes criam um banco temporário próprio e não tocam no `data/` real.
