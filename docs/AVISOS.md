# 🔔 Avisos automáticos

Em **Ajustes › 🔔 Avisos automáticos** (só administrador). O sistema manda sozinho, no WhatsApp do cliente, os avisos que estiverem ligados.

**Vem desligado.** Nada é enviado até um administrador marcar "Ligar os avisos automáticos" e salvar.

## Avisos

| Aviso | Quem recebe | Padrão |
|---|---|---|
| 🔑 Devolução chegando | quem está com um carro da frota: saída registrada em 🚗 Frota, com WhatsApp e devolução prevista daqui a N dias (padrão: 1, véspera) | ligado |
| ⏰ Devolução atrasada | o mesmo cliente, N dias depois da data prevista, se a devolução não foi registrada (uma vez) | desligado |
| 🔧 Revisão do carro que está com o cliente | carro locado que chegou perto da revisão (faltando 1.000 km ou 15 dias). Bom para a locação mensal | ligado |
| 🪪 CNH vencendo | clientes do CRM com validade da CNH nos próximos N dias (padrão: 30) | desligado |
| 🎂 Aniversário | clientes PF do CRM com data de nascimento igual a hoje | desligado |
| 📥 Solicitação do site esperando o cliente | solicitação em "Aguardando sua resposta" há N dias (padrão: 3); vai uma vez por resposta da equipe, com o link de acompanhamento | ligado |
| 💰 Cobrança: lembrete antes do vencimento | cobrança de cliente em aberto no Financeiro (visível no site) vencendo em N dias (padrão: 3); vai com Pix, link e o boleto/nota anexado | ligado |
| 🔔 Cobrança: vencida | uma vez, N dias depois do vencimento (padrão: 1) sem baixa no Financeiro | ligado |
| 📄 Contrato terminando: oferecer renovação | cliente com contrato aceito ou assinado (último da série) cuja locação termina em até N dias (padrão: 5), sem pedido de renovação; uma vez por contrato e data de fim (docs/CONTRATOS.md) | desligado |

> Com a **régua de cobrança** do Financeiro ligada ([COBRANCA.md](COBRANCA.md)), os dois lembretes de cobrança acima deixam de sair: a régua os substitui, sem mensagem em dobro.

## Regras de envio

- **Uma vez por caso.** Exemplos:
  - A mesma devolução não é avisada de novo. Se a data mudar (prorrogação), vira um caso novo.
  - O aniversário vai uma vez por ano.
  - A CNH vai uma vez por validade.
- **Só no horário escolhido** (padrão: das 9h às 18h, horário de Cuiabá). O sistema confere a cada 10 minutos.
- **Só com o WhatsApp conectado.** Se ele estiver desconectado, os avisos saem quando ele voltar, ainda no horário.
- Até 30 avisos por rodada, com 4 a 9 segundos entre uma mensagem e outra.
- **Quem respondeu SAIR nos Disparos não recebe.** Número sem WhatsApp também não. Os dois casos ficam registrados como "Não enviado", com o motivo.
- Se a conversa com o cliente já existe, a mensagem entra no histórico dela como "Aviso automático".

## Textos

Cada aviso tem um texto próprio, que pode ser editado. Apague o texto para voltar ao padrão. Marcadores disponíveis:

| Marcador | O que vira |
|---|---|
| `{nome}` | primeiro nome do cliente |
| `{veiculo}` | marca e modelo |
| `{placa}` | placa |
| `{data}` | data da devolução ou da validade da CNH |
| `{revisao}` | km ou data da próxima revisão |
| `{protocolo}` e `{tipo}` | protocolo e tipo da solicitação |
| `{dias}` | dias sem resposta |
| `{link}` | link de acompanhamento da solicitação |
| `{contrato}` | número do contrato (aviso de contrato terminando) |

## Tela

- **Vão ser enviados**: o que sairia agora pelo que está ligado, já com o texto final. Dá para conferir antes de ligar. O botão **📤 Enviar agora** manda na hora, sem esperar a rodada de 10 minutos.
- **Últimos enviados**: histórico com situação (enviado, falhou, não enviado) e motivo.

## API (administrador)

- `GET /api/avisos`: ajustes, pendentes e últimos 100.
- `PUT /api/avisos`: `{ enabled, hour_start, hour_end, kinds: { devolucao_amanha: { enabled, days, message }, ... } }`.
- `POST /api/avisos/enviar`: envia agora, fora do horário também.

Tabela: `auto_notices`, com chave única `(kind, ref)` (migração `031_avisos`). Por enquanto, os avisos olham só a empresa principal.
