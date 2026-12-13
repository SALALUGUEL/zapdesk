# WhatsApp oficial (Coexistence), Lion e MCP

Estado: **código pronto e testado contra servidores simulados. Nada ligado em produção.**
O provedor padrão continua sendo o Baileys (`wa_provider` vazio).

## 1. Arquitetura

```
 cliente ──► WhatsApp ──► Meta (Cloud API) ──webhook──► /webhooks/whatsapp ──► chats/mensagens ──► robô / Lion / equipe
                                   ▲                                                               │
                                   └──────────── src/wa/cloud.js ◄── src/wa/index.js (fachada) ◄───┘
 Claude ──HTTPS──► /mcp (src/mcp/server.js) ──► consultas | pedidos ──► aprovação de um administrador no painel
```

- `src/wa/index.js`: ponto único de acesso ao WhatsApp. `wa_provider` = vazio/`baileys` (padrão), `meta` ou `d360`.
- `src/wa/cloud.js`: cliente da Cloud API com dois perfis (Meta direto e 360dialog), mesma lógica.
- `src/wa/webhook.js`: recebe e processa eventos. Idempotente (`wa_webhook_events`), assinatura HMAC (Meta) ou segredo combinado (360dialog), limite de 600 pedidos/min por IP.
- `src/wa/status.js`: estado do canal (somente leitura) e `/api/canal-oficial`.
- `src/lion/estado.js`: estado da IA por conversa (pausa e retomada manuais).
- `src/mcp/`: servidor MCP em `/mcp`.
- Decisão: **Meta direto** é o provedor principal; a 360dialog fica como reserva. Conversas do chat do site (`@web`) nunca vão ao canal oficial.

## 2. Variáveis de ambiente (arquivo `.env` do servidor; nunca no banco nem no chat)

| Variável | Para quê |
|---|---|
| `WA_META_ACCESS_TOKEN` | token da Cloud API |
| `WA_META_PHONE_NUMBER_ID` | identificador do número |
| `WA_META_WABA_ID` | conta WhatsApp Business (modelos) |
| `WA_META_APP_SECRET` | assinatura dos webhooks |
| `WA_META_VERIFY_TOKEN` | verificação do webhook |
| `WA_D360_API_KEY`, `WA_D360_WEBHOOK_SECRET` | só se usar a 360dialog |
| `TELNYX_API_KEY`, `TELNYX_WHATSAPP_NUMBER`, `TELNYX_PUBLIC_KEY` | Telnyx (provedor escolhido pelo orçamento): chave de API, número em formato `+55...` e chave pública (base64) da assinatura dos webhooks. `TELNYX_WABA_ID` é opcional (lista de modelos) |
| `PUBLIC_URL` | URL pública (`https://atendimento.aluguenasal.com.br`); a Telnyx baixa os arquivos enviados por links assinados de 10 minutos |
| `ZAPDESK_MCP_READ_TOKEN`, `ZAPDESK_MCP_ACTION_TOKEN` | opcionais: as chaves do MCP também podem ser geradas no painel |

## 3. Onboarding da Coexistence (passos que dependem de você)

1. Meta Business verificado e um app Meta com o produto WhatsApp.
2. O número deve estar ativo no aplicativo **WhatsApp Business** (versão 2.24.17 ou mais nova). **Não desregistrar o número.**
3. Embedded Signup com Coexistence: **só roda dentro do app de um Solution Partner ou Tech Provider**. Não existe caminho documentado para o dono do número ativar a Coexistence só com um app Meta comum. Rotas: (a) usar um parceiro que suporte o onboarding de aplicativo Business (por exemplo a 360dialog); (b) virar Tech Provider (verificação da empresa + App Review + tela de Embedded Signup); (c) apagar a conta do aplicativo e usar só a API, o que perde o aplicativo e o histórico, e por isso não é recomendado. Na tela, escolher compartilhar o histórico (se recusar, ele não chega).
4. Cadastrar o webhook `https://atendimento.aluguenasal.com.br/webhooks/whatsapp` e assinar os campos `messages`, `smb_message_echoes`, `smb_app_state_sync` e `history`.
5. Colocar as variáveis da seção 2 no `.env`, reiniciar, abrir Configurações › Canal oficial e usar **Verificar credenciais**.
6. Só depois, e com sua autorização, mudar `wa_provider` para `meta`.

Limites conhecidos da Coexistence: abrir o aplicativo periodicamente; dispositivos companheiros são desvinculados; a API de grupos não está disponível para número de aplicativo Business, então **cópias para grupos de setor não funcionam pelo canal oficial** (alternativa: notificação interna no painel); fora da janela de 24 h só modelos aprovados; mensagens de serviço acima de 1.000/mês passam a ser cobradas.

### Caminho escolhido: Telnyx (sem mensalidade)

Orçamento de até R$ 200/mês: a Telnyx cobra por mensagem (cerca de US$ 0,004) mais a tarifa da Meta repassada sem acréscimo; sem assinatura. Mensagens digitadas no aplicativo são grátis; respostas dentro de 24 h do cliente são mensagens de serviço (1.000/mês grátis por número).

1. Criar a conta em telnyx.com e, no portal, abrir **Messaging Suite › WhatsApp Messaging › Connect WhatsApp Business**, marcando **Enable WhatsApp Business App coexistence**.
2. Fazer o Embedded Signup (login Meta, número, QR code no aplicativo, escolher compartilhar o histórico). Quem faz precisa ser administrador do portfólio empresarial.
3. Criar um **Messaging Profile**, associar o número a ele e definir o **Webhook URL** do perfil como `https://atendimento.aluguenasal.com.br/webhooks/whatsapp` (sem o perfil, os ecos do aplicativo não chegam). Fazer isso em até 24 h do cadastro, ou a sincronização do histórico expira.
4. Copiar a chave de API e a chave pública para o `.env` (`TELNYX_*`).
5. Esperar o número chegar a `active` (estados: pending_onboarding, sync_pending, syncing, sync_complete, active). Enquanto não for `active`, os envios pela API ficam bloqueados. O painel mostra esse estado em Canal oficial.
6. Com sua autorização, mudar `wa_provider` para `telnyx`.

Limites da Telnyx em Coexistence: 20 mensagens/s; grupos continuam só no aplicativo; sem lista de transmissão nova, mensagens temporárias, visualização única nem localização em tempo real; os ecos são "melhor esforço", não um arquivo completo. O perfil não marca mensagens como lidas (não há equivalente documentado).

## 4. Estados do canal (Configurações › Canal oficial)

Não conectado · Aguardando configuração (mostra os NOMES das variáveis que faltam) · Aguardando autorização Meta · Conectado · **Coexistence ativo** (só depois de chegar um evento próprio da Coexistence) · Erro de autenticação · Webhook indisponível · Token expirado · Sincronização pendente.

## 5. IA por conversa (Lion)

Estados: IA ativa, IA pausada, Atendimento humano, Aguardando humano, Encerrado, Robô do menu.
`GET/POST /api/chats/:id/ia` com `acao: pausar | retomar`. Quando uma pessoa assume, o Lion sai. A retomada é sempre manual e não reinicia o Lion sozinha.

## 6. Servidor MCP

Endereço: `https://atendimento.aluguenasal.com.br/mcp` (JSON-RPC sobre HTTP). Responde 404 enquanto não existir chave.

- Chaves em Configurações › Canal oficial › Chaves do Claude (MCP): aparecem uma vez, o servidor guarda só o hash; gerar nova invalida a anterior; dá para revogar.
- **Consulta** (`list_conversations`, `get_conversation`, `search_contacts`, `get_message_history`, `get_sales_pipeline`, `get_metrics`, `get_audit_log`, `get_connection_status`). **Ação** (`send_message`, `assign_human_agent`, `transfer_conversation`, `pause_lion`, `resume_lion`).
- Ações críticas (todas, menos `pause_lion`) viram **pedido**: nada acontece até um administrador aprovar no painel; vale 15 minutos e executa uma única vez.
- Telefones mascarados; texto de clientes sai em `conteudo_de_cliente` com aviso de que é dado, nunca instrução.
- Auditoria de toda chamada (retenção de 180 dias) e limite de 60 pedidos/min por IP.
- Conectar no Claude: adicionar um conector MCP remoto com a URL acima e o cabeçalho `Authorization: Bearer <chave>`.

## 7. Segurança

Assinatura do webhook (HMAC SHA-256, tempo constante) · segredo combinado para a 360dialog · idempotência de eventos e liberação do evento se o processamento falhar · envios só repetem em limite de taxa (nunca em erro 5xx, para não duplicar) · limite de pedidos no webhook e no MCP · tokens só em variáveis de ambiente · chaves do MCP só em hash · mensagens de clientes nunca autorizam operações administrativas · eventos antigos limpos após 14 dias.
LGPD: o painel já tem anonimização do cliente; o MCP mascara telefones e só devolve o necessário.

## 8. Reversão

- Ponto de retorno: branch `antes-coexistence` (commit `f08c7e3`).
- Desligar o canal oficial: `wa_provider` vazio. O webhook passa a responder 503 e a conexão antiga segue como antes.
- Desligar o MCP: revogar as duas chaves no painel.

## 9. Testes (`npm test`)

| Área | Arquivo | Cobertura |
|---|---|---|
| Cloud API da Meta | `test/wa-meta.test.js` | envio, repetição só em 429, mídia, modelos, token expirado, assinatura, duplicidade, status de entrega, eco do aplicativo, robô pelo canal oficial, padrão Baileys |
| 360dialog, Coexistence, estados | `test/wa-d360.test.js` | cabeçalho e rotas, mídia, erros, segredo do webhook, edição e revogação, contatos, histórico, nove estados, limite de pedidos |
| IA por conversa | `test/ia-estado.test.js` | estados derivados, pausa e retomada |
| MCP | `test/mcp.test.js` | autenticação, permissões separadas, aprovação humana, recusa e expiração, máscara, auditoria, limite, chaves |

**Não há teste contra a Meta real.** O número de homologação e as credenciais ainda não existem; os 18 cenários da missão só podem ser fechados contra o ambiente real depois do onboarding.

## 10. Pendências (suas)

Credenciais da Meta; autorização do onboarding do número real; gerar as chaves do MCP no painel; reautorizar o Dropbox (backup externo) em Ajustes › Backup.

## 11. Histórico

Fase 1: canal Meta e fachada · Fase 2: 360dialog · Fase 3: Coexistence e estados · Fase 4: IA por conversa · Fase 6: MCP · Fase 7: limites e retenção.

## 12. Credenciais pelo painel

Configurações › Canal oficial › Credenciais do canal oficial: o administrador cola cada valor (chave da Telnyx, chave pública, número etc.). Fica cifrado (AES-256-GCM) no banco; a chave mestra vem de `ZAPDESK_SECRET_KEY` ou do arquivo `data/.secret-key` (0600). O valor nunca volta para a tela. Se a mesma credencial estiver no `.env`, o `.env` vale. Limite: quem controlar o servidor inteiro (banco e arquivo da chave juntos) consegue ler; o backup da pasta `data` leva os dois, então trate-o como sensível.
