# Instagram e Messenger no ZapDesk

Código em `src/social/index.js`. **Desligado** até as 4 credenciais existirem (Ajustes › Canal oficial, ou `.env`):
`SOCIAL_PAGE_ID` (público), `SOCIAL_PAGE_TOKEN`, `SOCIAL_APP_SECRET`, `SOCIAL_VERIFY_TOKEN`. Também precisa de `PUBLIC_URL` para enviar anexos.

- Webhook: `https://atendimento.aluguenasal.com.br/webhooks/meta-social` (verificação por token, POST assinado com o segredo do app).
- Campos a assinar no app da Meta: `messages` (Messenger: objeto Page; Instagram: objeto Instagram).
- Conversas: `<id>@fb` (Messenger) e `<id>@ig` (Instagram). Mídia recebida é baixada na hora (o link da Meta expira).
- Respostas só em até 24 h da última mensagem do cliente; depois disso o ZapDesk recusa com aviso e nada é enviado.
- Respostas dadas na Meta Business Suite entram como mensagens da empresa (eco).
- Sem recibo de leitura e sem checagem de número nesses canais.
