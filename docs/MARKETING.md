# Marketing: campanhas, cupons e origem dos leads

Botão **📣 Marketing** (aparece para quem tem "Marketing: ver"). Código: `src/marketing.js` (migração `065_marketing_campanhas`), tela `public/marketing.js`, testes `test/marketing.test.js`.

## Abas

### 📣 Campanhas

- Nome, canal (WhatsApp, site/chat, Google, Instagram, Facebook, indicação, licitação, parceiro, campanha, outro), período, **orçamento investido informado**, código (ex.: `NATAL`), página de destino, `utm_source`/`utm_medium`/`utm_campaign` (vazio = preenchido pelo canal e pelo código) e observação.
- **Link com UTM** pronto para copiar. Se a campanha tem cupom ativo ligado, o link leva `?cupom=CÓDIGO`, e o formulário de reserva do site já preenche o campo "Cupom promocional" com esse parâmetro (`site-aluguenasal/html/assets/js/site.js`).
- Texto sugerido para o anúncio que leva ao WhatsApp: `CUPOM <código>`.
- Indicadores no período escolhido: leads, conversões e **custo por lead = investido ÷ leads**. Sem investido ou sem leads, aparece "—". Nada é estimado.
- Arquivar = desmarcar "Ativa". Nada é apagado.
- Um código não pode ser de duas coisas: campanha e cupom só repetem o código quando o cupom é da própria campanha (campanha `NATAL` com cupom `NATAL`).

### 🎟️ Cupons

- Código, tipo (% ou valor em R$), validade (de/até, inclusive), limite de usos (vazio = sem limite), categorias de carro da Tabela de preços (nenhuma = todas), campanha e observação. **Nenhum cupom vem pronto.**
- **Conferir cupom:** pelo código do pedido (usa a categoria e o total do pedido) ou por categoria + valor base. Mostra se vale (vencido, ainda não começou, limite atingido, categoria fora, desativado) e o **desconto sugerido**. Um desconto em valor nunca passa do total.
- **Registrar uso** no pedido (ou no cliente): confere tudo de novo na mesma transação (o limite não estoura) e grava o desconto **sugerido**. Se o pedido ainda não tinha origem, ele recebe a campanha do cupom, como marcação da equipe.
- **Decisão:** "Apliquei" (a equipe lançou o desconto onde cabe) ou "cancelar" (com motivo, e o uso deixa de contar no limite). O código de um cupom já usado não muda.

#### Por que o desconto não é aplicado automaticamente

A cotação do pedido vem da Tabela de preços (`src/lion/pricing.js` e `catalog.js`), com desconto progressivo próprio e hash da proposta aprovada. Não há campo de desconto manual no pedido de reserva. Mudar o valor de reserva, contrato ou fatura é decisão humana e passa por aprovação. Por isso o cupom só **sugere**: a equipe aplica onde couber (por exemplo, no campo de desconto da fatura em 🧾 Faturamento, ou negociando a proposta) e marca o uso como aplicado. O sistema nunca altera preço, contrato nem financeiro por causa de um cupom.

### 🧭 Origem dos leads

Cada **cliente (CRM)**, **conversa** (WhatsApp ou chat do site), **pedido de reserva** ou **solicitação do site** pode ter uma origem: canal, campanha, cupom, `utm_*`, detalhe (quem indicou, qual parceiro), como foi registrada (automática ou pela equipe) e a **evidência** (de onde a informação saiu).

**Captura automática** (só do que o sistema já recebe; nada é inventado):

| Onde | O que é lido | Resultado |
|---|---|---|
| Chat do site | `webchat_sessions.page`: o endereço da página do site onde o chat abriu (o `webchat.js` do site manda `location.href`) | `utm_*`, `?cupom=`/`?coupon=` cadastrado, `gclid` (Google), `fbclid` (Facebook/Instagram), ou o site de onde veio (google.com, instagram.com…). Sem nada disso: canal **site** |
| Formulários do site (Solicitações) | `portal_requests.page` (o `portal.js` do site manda `location.href`) | Igual ao chat. Sem nada: canal **site** |
| WhatsApp | A **primeira mensagem** de uma conversa nova ou reaberta | Código de campanha/cupom cadastrado (`CUPOM NATAL`, `*Cupom:* NATAL`, que o formulário de reserva do site monta, ou o código sozinho como palavra) → campanha e canal dela. Texto do site ("Vim pelo site…") → **site**. Sem nada: canal de entrada **WhatsApp** |
| Pedido de reserva | Origem da conversa (`chat_id`) ou do cliente | Herdada no relatório. Pedido com `origin = 'site'` e sem conversa → **site** |

- A primeira origem registrada vale (**primeiro toque**). A captura automática nunca sobrescreve.
- Cupom informado mas não cadastrado fica no detalhe ("cupom informado não cadastrado: XPTO") e não vira campanha.
- Grupos do WhatsApp não viram lead.
- O site, o chat do site e o WhatsApp atendem a empresa 1 (como o robô, o Lion e o portal). As conversas não têm empresa própria, então a origem de conversas só existe na empresa 1.
- Chat e formulários são capturados ao receber a mensagem (evento `incoming` de `src/chats.js`) e também por uma varredura idempotente ao abrir a aba ou o relatório.
- A avaliação no Google (convite depois de nota alta) não é origem de lead e não entra aqui.

**Marcação manual:** botão "🧭 Marcar origem" (busca por nome, telefone, código do pedido ou protocolo) ou "Corrigir" em cada linha. A marcação da equipe substitui a automática. Indicação e parceiro exigem o detalhe. O audit guarda antes → depois (canal, campanha, método), sem o detalhe livre. Pode marcar quem tem "Marketing: gerenciar" ou "CRM: editar" (todo atendente tem; é quem pergunta "como nos conheceu?"), mas a tela só abre com "Marketing: ver".

A aba lista também os **pedidos de reserva do período sem origem nenhuma**, para a equipe marcar.

### 📈 Relatório

Período (padrão: últimos 30 dias), por origem e por campanha, com exportação CSV:

- **Leads:** registros de origem que chegaram no período, contando uma vez cada cliente já identificado. Para o cliente, a origem marcada pela equipe vale mais que a automática; entre iguais, vale a primeira.
- **Pedidos:** pedidos de reserva criados no período, com a origem resolvida por: origem do próprio pedido → da conversa → do cliente.
- **Confirmadas** (status "confirmada", pagamento recebido) e **valor das confirmadas**.
- **Contratos:** pedidos do período com contrato emitido (não cancelado).
- **Conversões:** pedido com contrato emitido ou reserva confirmada.
- **Faturado / recebido:** faturas emitidas no período (não canceladas) ligadas ao pedido, ao contrato ou ao cliente. Recebido = fatura paga. Fatura sem ligação com pedido, contrato ou cliente cai em "Sem origem registrada".
- **Campanhas:** investido, custo por lead e custo por conversão.
- **Cupons usados** no período: usos, aplicados e desconto aplicado (o valor sugerido que a equipe confirmou).
- O que não tem origem aparece na linha **"Sem origem registrada"**, sempre por último.

**Até onde a ligação vai:** lead → pedido (por `chat_id` ou `customer_id`) → contrato (`contracts.reservation_id`) → fatura (`invoices.reservation_id`/`contract_id`/`customer_id`). Locação fechada fora do sistema, ou fatura sem esses vínculos, não tem como ser atribuída. Lançamentos avulsos do Financeiro não entram.

## Permissões

| Permissão | O que libera |
|---|---|
| `marketing.ver` | Ver campanhas, cupons, usos, origem e relatório; conferir cupom |
| `marketing.gerenciar` | Campanhas, cupons, registrar e decidir uso de cupom, marcar origem. **Só pessoas** (`HUMAN_ONLY`): mexe com preço |
| `crm.editar` (padrão do atendente) | Marcar a origem do lead |

- Administrador tem tudo. As colunas "Marketing (ver/gerenciar)" estão em Ajustes › Usuários.
- O **Lion só consulta** os contadores (`GET /api/marketing/resumo` / `summary`). Nunca cria campanha nem cupom e nunca marca origem. Não foi criada ferramenta nova para o Lion.
- Tudo é isolado por `company_id`: campanha, cupom, categoria, pedido e cliente de outra empresa não são aceitos. O mesmo código de cupom pode existir em empresas diferentes.
- `audit()` em toda mudança (campanha criada/alterada/arquivada, cupom criado/alterado/desativado, uso registrado/aplicado/cancelado, origem marcada, relatório exportado). Nomes, telefones e o detalhe livre ficam fora do audit e dos logs.

## Painel

O cartão "Marketing" aparece no Painel quando há campanha ou cupom cadastrado. Mostra os leads com origem em 30 dias, as campanhas no ar, os cupons válidos e os descontos sugeridos que aguardam a equipe. O mesmo número de descontos aguardando aparece no selo do botão 📣.

## API (`/api/marketing`, sessão da equipe)

| Método | Rota | O quê |
|---|---|---|
| GET | `/meta`, `/resumo` | Listas da tela; contadores |
| GET/POST/PUT | `/campanhas`, `/campanhas/:id` | Campanhas (`?all=1` inclui arquivadas) |
| GET/POST/PUT | `/cupons`, `/cupons/:id` | Cupons |
| POST | `/cupons/validar` | Confere `code` com `reservation_id` ou `category_id` + `base` |
| GET/POST | `/usos` | Usos de cupom (registrar: `code` + `reservation_id` ou `customer_id`) |
| POST | `/usos/:id/decidir` | `status`: `aplicado` ou `cancelado` (+ `note`) |
| GET/POST | `/origens` | Lista do período (`from`, `to`, `channel`, `campaign_id`, `method`) com pedidos sem origem; marcar (`subject_type`, `subject_id`, `channel`, `campaign_id`, `coupon_id`, `detail`) |
| GET | `/origens/buscar?q=` | Busca o que marcar |
| GET | `/relatorio`, `/relatorio.csv` | Relatório do período |

## Fica para depois

- Mostrar e marcar a origem direto na ficha do cliente (CRM) e no pedido de reserva (hoje é feito na aba 🧭 do Marketing).
- Campo de cupom no próprio pedido de reserva com desconto aplicado na cotação: exige um ponto de desconto manual na precificação e na aprovação, que hoje não existe.
- Página de destino por campanha no site, e captura de UTM no clique do botão flutuante do WhatsApp (o site manda só o texto fixo "Vim pelo site da SAL"; para levar a campanha, o anúncio deve usar o texto `CUPOM <código>`).
- Investimento puxado das plataformas de anúncio (Google Ads, Meta): sem integração; o valor é informado.
