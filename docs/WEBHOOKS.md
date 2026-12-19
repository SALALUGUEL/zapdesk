# Webhooks de saída: catálogo de eventos

Os webhooks de saída avisam outros sistemas da empresa (um CRM externo, uma planilha de BI, uma automação) quando algo acontece na plataforma SAL. Foram criados na migração `100_webhooks_saida`.

- Código: `src/webhooks-saida.js`. Tela: `public/atendimento-avancado.js`. Testes: `test/connect-webhooks.test.js`.
- Onde fica: **Ajustes › 🔗 Webhooks de saída**.
- Permissão: **"Webhooks de saída: gerenciar"** (`webhooks.gerenciar`). O administrador já tem. Só pessoas podem ter essa permissão (HUMAN_ONLY): o Lion não cadastra nem vê os destinos.
- Cada destino pertence à empresa de quem o cadastrou e só recebe eventos dessa empresa. Os eventos do atendimento são da empresa 1, dona do núcleo do atendimento.

## 1. Cadastrar um destino

Para cadastrar um destino, informe:

1. **Nome** (ex.: "CRM").
2. **URL**: precisa ser `https://` e um endereço público.
   - Não são aceitos: `localhost`, IPs internos (10.x, 192.168.x, 172.16–31.x, 127.x, 169.254.x, IPv6 local), nomes sem domínio (`intranet`) ou terminados em `.local` e `.internal`, nem usuário e senha na URL.
   - A cada envio o domínio é conferido de novo no DNS. Se apontar para um endereço interno, o envio não acontece.
   - Redirecionamentos não são seguidos.
3. **Eventos** que o destino quer receber.
4. **Incluir contato:** vem desligado. Ligado, o evento leva também o nome e o telefone do cliente (dado pessoal, LGPD). Ligue só se o destino precisar e for de confiança.

Ao cadastrar, a tela mostra o **segredo** (`whsec_…`) **uma única vez**:

- Copie o segredo para o sistema que vai receber os eventos.
- No banco ele fica cifrado (AES-256-GCM). Depois do cadastro, a tela só mostra os 4 últimos caracteres.
- **Gerar novo segredo** troca o segredo na hora: o antigo para de valer.

Cada destino tem também os botões **Enviar teste** (manda o evento `webhook.teste`), **Desligar** e **Ligar**. Toda mudança fica na auditoria, sem o segredo.

## 2. Como o evento chega

O sistema faz um `POST` na URL com o corpo em JSON:

```json
{
  "id": "evt_3f1c…",
  "evento": "atendimento.finalizado",
  "empresa_id": 1,
  "criado_em": "2026-12-19T14:03:00.000Z",
  "dados": { "atendimento_id": 812, "canal": "whatsapp", "setor": "Comercial", "atendente": "Ana", "motivo": "Reserva fechada" }
}
```

Junto vão estes cabeçalhos:

| Cabeçalho | Conteúdo |
|---|---|
| `X-SAL-Evento` | nome do evento |
| `X-SAL-Evento-Id` | id do evento (igual ao `id` do corpo; use para não processar duas vezes) |
| `X-SAL-Entrega` | número da entrega |
| `X-SAL-Timestamp` | segundos desde 1970 |
| `X-SAL-Assinatura` | `sha256=` + HMAC-SHA256 em hexadecimal |

O HMAC usa o segredo do destino e é calculado sobre o texto `"{X-SAL-Timestamp}.{corpo exatamente como chegou}"`.

### Como o receptor confere a assinatura (exemplo em Node.js)

```js
const crypto = require('node:crypto');
function confere(req, corpoBruto, segredo) {
  const ts = req.headers['x-sal-timestamp'];
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // recusa eventos com mais de 5 min
  const esperado = 'sha256=' + crypto.createHmac('sha256', segredo).update(`${ts}.${corpoBruto}`).digest('hex');
  const a = Buffer.from(esperado), b = Buffer.from(String(req.headers['x-sal-assinatura'] || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

## 3. Fila e reenvio

- Cada evento vira uma **entrega por destino** e entra numa fila no banco (`wh_deliveries`). A fila é conferida a cada 30 s, e logo depois de cada evento.
- **Sucesso** é uma resposta HTTP 2xx em até **10 s**. Qualquer outra resposta (incluindo redirecionamento) ou falta de resposta conta como falha.
- Depois de uma falha, o sistema tenta de novo em **1 min, 5 min, 30 min, 2 h, 6 h e 12 h**, num total de **7 tentativas**. Depois disso, a entrega fica como **"desistiu"**.
- **Reenviar** recoloca uma entrega pendente ou desistida na fila. Nada é apagado.
- As falhas aparecem na **Central de integrações › Logs**, com a chave `webhooks_saida` e sem segredos.
- A mesma entrega pode chegar mais de uma vez (por exemplo, quando o destino recebeu mas demorou para responder). O receptor deve ignorar um `X-SAL-Evento-Id` que já processou.

## 4. Catálogo de eventos

Os campos de `dados` não trazem dado pessoal. Com "incluir contato" ligado, chega também `dados.contato = { nome, telefone }`.

| Evento | Quando | `dados` |
|---|---|---|
| `atendimento.aberto` | O cliente iniciou ou reabriu uma conversa no WhatsApp ou no chat do site | `atendimento_id`, `canal` (`whatsapp`/`site`), `aberto_em` |
| `atendimento.na_fila` | A conversa entrou na fila de um setor (escolha no menu ou transferência) | `atendimento_id`, `canal`, `setor_id`, `setor` |
| `atendimento.atribuido` | A distribuição automática entregou a conversa a um atendente | `atendimento_id`, `canal`, `setor_id`, `setor`, `atendente_id`, `atendente`, `modo` (`rodizio`/`menor_carga`) |
| `atendimento.finalizado` | A equipe finalizou o atendimento | `atendimento_id`, `canal`, `setor`, `atendente`, `aberto_em`, `finalizado_em`, `primeira_resposta_s`, `duracao_s`, `motivo` |
| `atendimento.avaliado` | O cliente respondeu a pesquisa de satisfação | `atendimento_id`, `canal`, `nota` (1 a 5), `atendente` |
| `atendimento.sla_violado` | O atendimento passou do prazo da fila | `atendimento_id`, `canal`, `setor`, `tipo` (`primeira_resposta`/`resolucao`), `limite_min`, `atendente` |
| `reserva.criada` | Pedido de reserva criado (atendente, site ou Lion); ainda depende de aprovação humana | `reserva_id`, `codigo`, `origem` (`atendente`/`site`/`lion`), `categoria_id`, `modelo_id`, `retirada_em`, `devolucao_em`, `total_centavos` |
| `reserva.aprovada` | Uma pessoa aprovou o pedido | `reserva_id`, `codigo`, `versao`, `total_centavos`, `aprovada_em`, `validade_ate`, `retirada_em`, `devolucao_em` |
| `contrato.emitido` | Contrato de locação emitido | `contrato_id`, `numero`, `reserva_id`, `codigo_reserva`, `total_centavos`, `renovacao_de`, `emitido_em` |
| `fatura.emitida` | Fatura emitida no Faturamento | `fatura_id`, `numero`, `emissor_id`, `emissao`, `vencimento`, `competencia`, `total_centavos`, `contrato`, `placa` |
| `fatura.paga` | Fatura baixada (manual ou confirmação do gateway) | `fatura_id`, `numero`, `emissor_id`, `total_centavos`, `pago_em`, `forma`, `origem` (`manual`/`gateway`) |
| `cobranca.paga` | Cobrança a receber do Financeiro marcada como paga (inclui a cobrança ligada a uma fatura) | `cobranca_id`, `descricao`, `referencia`, `valor_centavos`, `pago_centavos`, `pago_em`, `forma`, `origem` (módulo que criou) |
| `veiculo.devolvido` | Fim de uma saída da frota (devolução) | `veiculo_id`, `placa`, `saida_id`, `tipo`, `saida_em`, `devolvido_em`, `km_saida`, `km_devolucao`, `reserva_id`, `contrato_id`, `situacao_carro` |
| `reserva.cancelada` | Pedido de reserva cancelado pela equipe (109) ou pelo estorno do pagamento no gateway (114) | `reserva_id`, `codigo`, `situacao_anterior`, `total_centavos`, `retirada_em`, `devolucao_em`, `cancelada_em`, `origem` (`equipe`/`estorno_gateway`) |
| `contrato.aceito` | Cliente aceitou o contrato pelo link ou a equipe marcou como assinado em papel (109) | `contrato_id`, `numero`, `reserva_id`, `codigo_reserva`, `total_centavos`, `forma` (`link`/`papel`), `aceito_em` |
| `veiculo.retirado` | Saída do carro registrada na Frota: locação, uso interno ou substituto (109; a "reserva de carro" não publica) | `veiculo_id`, `placa`, `saida_id`, `tipo`, `saida_em`, `devolucao_prevista`, `km_saida`, `reserva_id`, `contrato_id` |
| `multa.registrada` | Multa cadastrada na frota (109) | `multa_id`, `placa`, `veiculo_id`, `ait`, `orgao`, `data_infracao`, `codigo_infracao`, `valor_centavos`, `prazo_indicacao`, `vencimento`, `saida_id`, `cliente_identificado` |
| `webhook.teste` | Botão "Enviar teste" (vai só para o destino escolhido) | `mensagem` |

Os eventos de grupos do WhatsApp não são publicados.

Eventos de negócio (106): datas com hora em ISO 8601 (UTC) e datas simples em `AAAA-MM-DD`; valores em centavos. Os dados nunca levam CPF/CNPJ, e-mail ou endereço. Com "incluir contato", `contato` traz só o nome e o telefone do cliente (no `veiculo.devolvido` de uso interno, nada). Os eventos de reservas, contratos, faturas, cobranças e frota são da empresa onde a operação aconteceu. Uma falha na publicação nunca atrasa nem desfaz a operação: a fatura é emitida, a reserva aprovada etc. do mesmo jeito. Quando a operação está dentro de uma transação que é desfeita (ex.: baixa pelo gateway que falhou), o evento também é desfeito. Testes: `test/connect-eventos.test.js`.

### Acrescentar um evento novo (para quem desenvolve)

1. Acrescente o nome, a descrição e os campos em `EVENTOS` (`src/webhooks-saida.js`) e nesta tabela.
2. No módulo, chame `publicar(companyId, 'modulo.acao', () => ({ dados, contato }))` de `src/core/eventos.js` (sem importar o `webhooks-saida.js`, para não mexer na ordem de carga). Os dados só são montados se algum destino ligado quiser o evento. A função nunca lança erro e não espera a entrega, por isso não atrapalha o fluxo de quem chama. (O atendimento usa `emitEvent` direto, como antes.)
3. Não coloque em `dados` CPF, documento, valor de cartão, token ou senha. Dado pessoal do cliente vai só em `contato`.

Os quatro eventos da migração 109 (`reserva.cancelada`, `contrato.aceito`, `veiculo.retirado`, `multa.registrada`) seguem as mesmas regras; testes em `test/mkt-crm-gov-eventos.test.js`. Desde a 114, o cancelamento automático por **estorno do gateway** (`src/lion/payments.js`, Asaas ou demo) também publica `reserva.cancelada`, com `origem: "estorno_gateway"`, dentro da transação do webhook e só quando a reserva muda de "confirmada" para "cancelada" — evento repetido do gateway ou reserva já cancelada por outra via não publicam de novo. Testes em `test/fin-pag-mkt-estorno-evento.test.js`.

## 5. Rotas (`/api/webhooks-saida`, todas com "Webhooks de saída: gerenciar")

| Método e rota | O que faz |
|---|---|
| `GET /eventos` | Catálogo de eventos, tempos de reenvio e número de tentativas |
| `GET /destinos` | Destinos da empresa (sem o segredo) |
| `POST /destinos` | `{ name, url, events[], include_contact }`. Devolve o `secret` uma vez |
| `PUT /destinos/:id` | `{ name?, url?, events?, include_contact?, active? }` |
| `POST /destinos/:id/segredo` | Gera um segredo novo e o devolve uma vez |
| `POST /destinos/:id/testar` | Envia `webhook.teste` na hora e devolve o resultado |
| `GET /entregas?endpoint_id=&status=` | As últimas 200 entregas |
| `POST /entregas/:id/reenviar` | Recoloca a entrega na fila |
