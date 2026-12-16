# 💰 Financeiro (Minha conta)

Botão **Financeiro** na barra lateral. Aparece para quem tem a permissão (Ajustes › Usuários › coluna **Financeiro**); administradores sempre veem.

## Equipe

- **Lançamentos**: cobranças de **clientes** (a receber) e pagamentos a **fornecedores** (a pagar), sempre por CPF/CNPJ. O nome vem do cadastro (CRM ou fornecedores).
  - Campos: descrição, nº (nota/fatura/contrato), valor, vencimento, forma, **Pix copia e cola**, **link de pagamento**, arquivo (boleto, nota ou recibo, em PDF ou foto, guardado criptografado), "aparece na Minha conta do site" e observações internas (nunca vão para o site).
  - **✅ Recebido/Pago** dá a baixa com a data. **📲 Avisar** manda a cobrança no WhatsApp do cadastro, com o Pix, o link, o endereço da Minha conta e o arquivo anexado.
  - Resumo: a receber, clientes vencidos, recebido no mês, a pagar, fornecedores vencidos e pago no mês. O número no botão é a quantidade de lançamentos vencidos.
- **Importar planilha**: .xlsx exportado do sistema de gestão, com o título das colunas na primeira linha. Reconhece CPF/CNPJ e Valor (obrigatórias), Nome, Descrição, Nº documento, Vencimento, Situação, Data de pagamento, Link e Pix. **Conferir** mostra o que entraria sem gravar. Importar de novo a mesma planilha não duplica: só atualiza a situação (ex.: virou "pago").

O painel do gestor mostra **Clientes: a receber** e **Fornecedores: a pagar**, com os vencidos.

- **Placa** (opcional): o lançamento entra na rentabilidade daquele carro (docs/RENTABILIDADE.md).
- **Lembrete automático**: com os Avisos automáticos ligados, o cliente recebe a cobrança no WhatsApp N dias antes do vencimento e, se não houver baixa, depois de vencida (docs/AVISOS.md).

## Contas, caixa, conciliação e fluxo de caixa

Abas 🏦 Contas e caixa, 🔄 Conciliação, 📈 Fluxo de caixa e 🏷️ Categorias: veja **docs/CAIXA.md**. O **✅ Recebido/Pago** agora pergunta a conta (opcional): com conta, a baixa entra no caixa na mesma hora.

## Site (Minha conta › 💰 Financeiro)

A aba aparece quando há algo para a pessoa. Ela vê:
- os lançamentos visíveis do seu CPF/CNPJ (fornecedor: também o CNPJ da empresa), em aberto e o histórico, com **Pagar agora**, **Copiar Pix** e o **boleto/nota** para baixar;
- **multas** marcadas para cobrar em Frota › Multas (sem precisar lançar);
- **reservas** aguardando pagamento (com o link do checkout) e as já pagas.

Lançamentos cancelados ou marcados como "não aparece no site" nunca aparecem.

## Permissões e API

`financeiro.ver` / `financeiro.editar`: só pessoas (o Lion nunca).

`/api/financeiro`: `GET /meta`, `/resumo`, `/busca?audience&doc`, `GET|POST /lancamentos`, `PUT /lancamentos/:id`, `POST /lancamentos/:id/avisar`, `GET /lancamentos/:id/arquivo`, `POST /importar`.
Site: `GET /portal/api/me/finance`, `GET /portal/api/me/finance/:id/file`.
