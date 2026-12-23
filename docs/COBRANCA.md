# Cobrança: acordos, régua, encargos e aging (SAL FINANCE, migração 088)

Abas dentro do **💰 Financeiro**: **🤝 Acordos**, **📏 Régua de cobrança** (com **⚖️ Encargos por atraso** e **👤 Quem pode negociar**) e **⏳ Aging**.
Código: `src/cobranca.js`, `src/cobranca-routes.js`, `public/cobranca.js`. Testes: `test/finance-cobranca.test.js`.

## Permissões

| Permissão | O que libera |
|---|---|
| `financeiro.ver` | ver acordos, régua, histórico, encargos e aging |
| `financeiro.editar` | montar e enviar **proposta** de acordo; cancelar a própria proposta; pausar/retomar a régua de uma cobrança |
| `financeiro.negociar` (nova) | **aprovar**, cancelar e registrar a **quebra** de acordos; configurar encargos e a régua |

As três são só para pessoas (`HUMAN_ONLY`): o Lion nunca negocia, aprova nem configura. O administrador libera `financeiro.negociar` na própria aba Régua (👤 Quem pode negociar); a troca fica na auditoria (`usuario.permissoes`).
Funcionário **restrito às suas unidades** vê só o **Aging** (das unidades dele); acordos e régua são da empresa toda (403 `FORA_DA_UNIDADE`).

## ⚖️ Encargos por atraso

- Multa (%) e juros de mora ao mês (%) **do contrato**, por empresa, com a **fonte** obrigatória (ex.: "Contrato de locação, cláusula 9ª"). **Não existe percentual padrão**: sem configuração, nada é acrescentado.
- Juros simples, pró-rata por dia (mês de 30 dias), desde o vencimento. Carência (0–60 dias): dentro dela não cobra; passou, conta desde o vencimento.
- Pessoa física (CPF): a multa aplicada é limitada a 2% — Lei 8.078/1990 (CDC), art. 52, § 1º ("As multas de mora decorrentes do inadimplemento de obrigações no seu termo não poderão ser superiores a dois por cento do valor da prestação"), fonte: planalto.gov.br/ccivil_03/leis/l8078compilado.htm. A tela avisa quando a multa configurada passa de 2%.
- Uso: variável `{valor_atualizado}` da régua, coluna de encargos do aging e, se marcado, soma no acordo. A cobrança em si **não muda de valor**.

## 🤝 Acordos (negociação de dívida com parcelamento)

1. **Proposta** (`financeiro.editar`): CPF/CNPJ → cobranças em aberto do cliente → encargos (opcional), desconto, entrada (opcional, com vencimento entre hoje e a 1ª parcela), 1 a 60 parcelas mensais. Botão **Simular** antes. Parcelas iguais, centavos na última; dia 31 vira o último dia do mês.
2. **Aprovação humana** (`financeiro.negociar`): as cobranças originais ficam **canceladas** com `agreement_id` e a nota "Renegociado no acordo AC-AAAA-NNNN" (nada apagado), e cada parcela vira uma cobrança nova (`source='acordo'`), visível na Minha conta e na régua. Se uma original mudou depois da proposta (baixa/cancelamento), a aprovação é recusada (409).
3. **Quitação**: todas as parcelas pagas → o acordo vira "quitado" sozinho.
4. **Cancelar** (motivo obrigatório): proposta (quem propôs ou quem negocia) ou acordo ativo **sem parcela paga** → parcelas canceladas e as originais **reabertas**.
5. **Quebra** (motivo obrigatório, acordo ativo com parcela paga): parcelas em aberto canceladas e o **saldo** vira UMA cobrança nova (`source='acordo_saldo'`, vence hoje), que pode ser negociada de novo.

**Cobrança com recibo parcial de fatura (124)**: entra no acordo só o **saldo** (valor − recibos parciais ativos da fatura, `fin_entries.received_cents` da 122); os encargos incidem sobre o saldo; o já recebido fica guardado no item (`fin_agreement_items.received_cents`) e aparece no termo ("saldo: valor R$ X − R$ Y já recebidos"). Cobrança sem saldo é recusada (`SEM_SALDO`); se o saldo mudar entre a proposta e a aprovação (recibo emitido ou cancelado), a aprovação é recusada (409 `MUDOU`). A régua também usa o saldo em `{valor}` e `{valor_atualizado}`.

Não entram em acordo: cobrança de **fatura** (renegocie pelo Faturamento, para fatura e Financeiro não divergirem), parcela de outro acordo (registre a quebra antes), cobrança já em outra proposta, cobranças de CPF/CNPJ diferentes, contas a pagar.
Termo do acordo em texto (📄 e 📋 Copiar) com débitos, encargos, desconto, parcelas e a **soma total a pagar** (CDC art. 52, V).
Numeração `AC-AAAA-NNNN` por empresa (acordo não é documento fiscal; faturas, recibos e notas continuam com a numeração própria por CNPJ).

## 📏 Régua de cobrança

- Etapas por **dia em relação ao vencimento** (D-30 a D+180) e **canal** (WhatsApp ou e-mail), com texto próprio. Variáveis: `{nome} {descricao} {valor} {valor_atualizado} {data} {dias} {pix} {link}`. Botão **Criar régua sugerida** (D-3, D0, D+3, D+10, WhatsApp; textos sem valores inventados).
- **Desligada por padrão**; só liga com ao menos uma etapa ativa; horário de envio próprio (padrão 9–18 h, Cuiabá). Desativar a última etapa desliga a régua.
- Cada etapa vai **uma vez** por cobrança e vencimento (`fin_dunning_log` UNIQUE). Se o sistema ficou parado, recupera até 2 dias e manda só a etapa mais recente (não dispara a sequência atrasada). Mesmo dia e canais diferentes: uma por canal.
- Vale para cobranças de clientes em aberto com vencimento, **não pausadas** (`PUT /api/cobranca/lancamentos/:id/pausa`). Quem pediu SAIR no WhatsApp é pulado.
- WhatsApp: o mesmo dos Avisos automáticos; e-mail: o SMTP do sistema (Ajustes › Portal do site). Os dois são da empresa principal: em outras empresas a etapa fica registrada como "pulado" com o motivo (nada sai em nome de outra empresa).
- Histórico de envios (enviado / pulado com motivo / falhou) na aba e por cobrança (`GET /api/cobranca/regua/historico?entry_id=`). **👀 Ver o que seria enviado agora** mostra a prévia sem enviar.
- Com a régua ligada, os lembretes "Cobrança: antes do vencimento" e "Cobrança: vencida" dos Avisos deixam de sair (sem mensagem em dobro).

## ⏳ Aging

A receber (clientes) ou a pagar (fornecedores), por CPF/CNPJ, na data de referência escolhida: a vencer, 1–30, 31–60, 61–90, 91–180 e mais de 180 dias; total, % vencido, encargos estimados (se configurados) e 🤝 quem tem acordo. CSV (`;`, vírgula decimal, BOM).

## API (`/api/cobranca`)

`GET /meta` · `GET /aging` · `GET /aging.csv` · `GET|PUT /encargos` · `GET|POST /acordos` · `POST /acordos/simular` · `GET /acordos/:id` (com o termo) · `POST /acordos/:id/aprovar|cancelar|quebrar` · `GET|PUT /regua` · `POST /regua/etapas` · `PUT /regua/etapas/:id` · `POST /regua/sugerida` · `GET /regua/previa` · `GET /regua/historico` · `PUT /lancamentos/:id/pausa` · `GET /negociadores` · `PUT /negociadores/:id` (só administrador).

## Auditoria

`financeiro.encargos_config`, `financeiro.acordo_proposto|aprovado|cancelado|quebrado|quitado`, `financeiro.regua_config`, `financeiro.regua_etapa_criada|alterada`, `financeiro.regua_pausada|retomada`, `usuario.permissoes`; as baixas/cancelamentos das cobranças continuam com `financeiro.alterado`.

## Tabelas (088)

`fin_late_rules`, `fin_agreements`, `fin_agreement_items`, `fin_agreement_installments`, `fin_dunning_config`, `fin_dunning_steps`, `fin_dunning_log`; colunas novas `fin_entries.agreement_id` e `fin_entries.dunning_paused`. Só acréscimos. 124: coluna `fin_agreement_items.received_cents` (já recebido em recibo parcial da fatura).

## 🧾 Cobrança com fatura emitida que entra em acordo (125, P-53)

Opção da empresa (`company_settings.cobranca_acordo_fatura`), configurável em 🤝 Cobrança › Régua (quem pode negociar acordos — financeiro.negociar; o Lion não). `GET/PUT /api/cobranca/acordo-fatura` { modo }.

- **avisar** (padrão): a simulação, a proposta e a aprovação mostram o aviso; a proposta e a aprovação ficam anotadas no histórico da fatura (`invoice_events`, kind `acordo`). A fatura continua emitida.
- **bloquear**: simulação/proposta e também a aprovação de proposta antiga são recusadas (409 `FATURA_EMITIDA`).
- **cancelar**: na **aprovação** do acordo a fatura é cancelada (`faturamento.cancelInvoiceByAgreement`: motivo "Cobrança renegociada no acordo AC-…", quem e quando, auditoria `faturamento.fatura_cancelada` com `origem: 'acordo'`; nunca apagada; o número não volta para a fila). Fatura com recibo ativo: aprovação recusada (409 `FATURA_COM_RECIBO`) — cancele os recibos antes ou use "avisar". Cancelar o acordo depois reabre a cobrança, mas a fatura continua cancelada (anotado no histórico dela).
- Vale para cobranças ligadas a fatura por `invoices.fin_entry_id` (a cobrança criada pela própria fatura, `source = 'faturamento'`, continua bloqueada como antes).
- Testes: `test/frente125-opcoes.test.js`.

> Telas no padrão visual SAL (cabeçalho, indicadores, tabelas, estados vazio/erro e diálogos do padrão): ver docs/FINANCEIRO.md, seção "Telas no padrão visual SAL (frente 133)".
