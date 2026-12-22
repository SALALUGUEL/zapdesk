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

## Baixa parcial e lançamentos recorrentes (114)

- **💵 Parcial** (lista de lançamentos, em aberto): o cliente pagou (ou a SAL pagou) só uma parte. Informe o valor, a data, o vencimento do **saldo** e, se quiser, a conta. A cobrança original fica **paga com o valor recebido** (o valor original fica nas observações) e o saldo vira uma **cobrança nova em aberto** ("Saldo de: …", mesmo CPF/CNPJ, nome, nº, placa e unidade; aparece na Minha conta igual à original e entra na régua e no aging). Com conta, a baixa entra no caixa (movimentação do valor recebido). O saldo também pode receber baixa parcial. Antes, baixa com valor menor fechava a cobrança inteira e a diferença sumia. Não vale para cobrança de fatura (registre na fatura) nem para parcela de acordo (receba inteira ou registre a quebra). Auditoria `financeiro.baixa_parcial`.
- **🔁 Recorrentes** (aba): contas fixas a pagar e mensalidades a receber (aluguel do pátio, internet, locação mensal para empresa). Cadastre quem, descrição, valor, **dia do vencimento** (31 em mês curto = último dia), mês de início e de fim (opcional). O sistema cria a cobrança **em aberto** de cada mês **sem duplicar**: pelo botão **⚙️ Gerar o mês** (um modelo ou todos) ou **sozinho**, N dias antes do vencimento, nos marcados "gerar sozinho" (de hora em hora; padrão 10 dias). Nada é pago sozinho e o valor **não** é reajustado sozinho (índice e data-base dependem de cada contrato). **Desativar** para as próximas; as já criadas continuam; nada é apagado. Auditoria `financeiro.recorrente_criado/alterado/gerado/gerado_auto`.
- **Cobrança de fatura (122):** baixar inteira aqui (ou no Caixa/conciliação) deixa a fatura paga no 🧾 Faturamento; desfazer a baixa volta a fatura para a receber. O recibo parcial emitido na fatura abate o **saldo** da cobrança (campo `saldo_cents` na lista; resumo, aging e projeção usam o saldo); baixa menor que o saldo é recusada (`E_DE_FATURA`). Detalhes em [FATURAMENTO.md](FATURAMENTO.md).
- **🎁 Benefício do Marketing** na cobrança avulsa: veja [MARKETING.md](MARKETING.md#benefício-na-cobrança-avulsa-do-financeiro-114).
- Código: `src/fin-rotinas.js` (migração `114_fin_rotinas`, tabela `fin_recurring`), `public/fin-rotinas.js`. Testes: `test/fin-pag-mkt-rotinas.test.js`. Restrito às suas unidades: só as dele (fora = 404).

## Pagamento online de reserva (119)

- Quando o **gateway confirma** o pagamento de um pedido de reserva (Asaas pelo webhook; "demo" nos testes), o Financeiro ganha **um lançamento a receber já pago**: "Reserva <código> — pagamento online", com o valor recebido, a data e a forma (Pix/cartão…) informadas pelo gateway, o CPF/CNPJ e o nome do pedido, a unidade do pedido. Fica "🔒 não aparece no site" (a Minha conta já mostra a reserva paga). Entra no "Recebido no mês".
- **Uma vez só** por pagamento (origem `reserva_online`, referência `pagamento:<id>`, índice único), mesmo com eventos repetidos do gateway.
- **Estorno no gateway**: o lançamento vira **cancelado** com a anotação "Estornado no gateway em …". Se a equipe já tinha mudado o lançamento à mão, nada é desfeito: só anota para conferir.
- Dinheiro que chega para pedido que **não aguardava mais pagamento** (vai para a conciliação das Reservas): também é lançado como recebido, com a observação "A CONCILIAR". Pagamento com **valor diferente**, falha ou cobrança cancelada **não** lançam nada (a equipe confere, como antes).
- É registro de fato bancário do gateway (como a baixa automática da fatura): ninguém (nem o Lion) lança por aqui e nenhuma cobrança é criada. Erro ao lançar nunca desfaz a confirmação da reserva (fica na auditoria `financeiro.reserva_online_falhou`). Pagamentos confirmados antes desta versão entram uma vez na migração (estornados não).
- Código: `src/fin-reserva-online.js` (migração `119_fin_reserva_online`; gancho `setFinanceiroHook` em `src/lion/payments.js`). Auditoria `financeiro.reserva_online_recebida/estornada`. Testes: `test/com-fin-portais-reserva-financeiro.test.js`.
- **Conta do gateway (121)**: com uma conta "Gateway de pagamento (Asaas)" cadastrada no Caixa, o recebimento também entra nela como movimentação (uma vez só) e o reembolso lança a inversa. Sem essa conta, nada muda. Ver `docs/CAIXA.md`.

## Contas, caixa, conciliação e fluxo de caixa

Abas 🏦 Contas e caixa, 🔄 Conciliação, 📈 Fluxo de caixa e 🏷️ Categorias: veja **docs/CAIXA.md**. O **✅ Recebido/Pago** agora pergunta a conta (opcional): com conta, a baixa entra no caixa na mesma hora.

## Acordos, régua de cobrança, encargos e aging
Abas **🤝 Acordos**, **📏 Régua de cobrança** e **⏳ Aging** dentro do 💰 Financeiro (migração 088). Negociação de dívida com parcelamento (proposta da equipe, aprovação humana com `financeiro.negociar`), régua configurável D-3/D0/D+3/D+10… por WhatsApp ou e-mail com histórico, multa e juros conforme o contrato (sem percentual padrão) e aging por cliente/fornecedor. Detalhes em [COBRANCA.md](COBRANCA.md).

## Site (Minha conta › 💰 Financeiro)

A aba aparece quando há algo para a pessoa. Ela vê:
- os lançamentos visíveis do seu CPF/CNPJ (fornecedor: também o CNPJ da empresa), em aberto e o histórico, com **Pagar agora**, **Copiar Pix** e o **boleto/nota** para baixar;
- **multas** marcadas para cobrar em Frota › Multas (sem precisar lançar);
- **reservas** aguardando pagamento (com o link do checkout) e as já pagas.

Lançamentos cancelados ou marcados como "não aparece no site" nunca aparecem.

## Conta a pagar ligada ao documento do carro (149)
- Seguro e IPVA/licenciamento são **custo do carro** pelos documentos do veículo (docs/FROTA.md › "Seguro e IPVA no custo do carro"). O lançamento financeiro é o **pagamento** do documento.
- Campo opcional `vehicle_doc_id` (aditivo): lançamento a pagar ligado a um documento de seguro/IPVA/licenciamento do carro. Gerado pela Frota (`source = frota_doc`, `source_ref = doc:<id>:<parcela>`, com a placa, em aberto, sem aparecer ao cliente) ou ligado depois a um lançamento existente da mesma placa. Ligado ou gerado, **não** soma em "fornecedores" na 📈 Rentabilidade/TCO/BI/Precificação (o custo é o do documento, rateado pela vigência).
- Quem faz: **Financeiro: editar** + **Frota: editar** (HUMAN_ONLY; o Lion nunca cria nem liga). Desligar pede motivo. Auditoria: `frota.documento_conta_pagar`, `frota.documento_pagamento_ligado`, `frota.documento_pagamento_desligado` (além de `financeiro.lancamento`).
- Conta a pagar com a placa que fala de seguro/IPVA e **não** está ligada continua contando e aparece na ficha do carro como "possível pagamento do documento" para ligar.

## Parcela do prêmio da apólice lançada à mão (156)
- Campo opcional `insurance_policy_id` (aditivo): conta a pagar com a placa ligada, por uma pessoa, a uma apólice de 🛡️ Sinistros e seguros como **parcela do prêmio**. Ligada, **não** soma em "fornecedores" na 📈 Rentabilidade/TCO/BI/Precificação (o custo do carro é a parte dele na divisão automática da apólice). Na lista do Financeiro aparece o selo **🛡️ parcela da apólice**.
- O sistema só **sugere** (fala de seguro, é do CNPJ da seguradora ou cita o número da apólice, e o carro está coberto na data): a sugestão aparece na ficha do carro, na apólice e em Frota › Documentos e chaves. Não ligada, continua contando. Quem liga/desliga: **Financeiro: editar** + **Frota: editar** (HUMAN_ONLY; o Lion nunca). Regras em docs/FROTA.md › "Parcela do prêmio lançada no Financeiro".
- **Na lista do Financeiro (176):** o lançamento que parece parcela de apólice mostra o aviso "🛡️ parece parcela da apólice" na
  própria linha, com o botão **Ligar à apólice** para quem pode editar a Frota e o Financeiro (mesma confirmação humana da 156;
  o Lion não). Quem não vê a Frota vê o aviso sem o número da apólice. Respeita a unidade do restrito.
  Rota: `GET /api/frente-176/financeiro/sugestoes-apolice`.

## Unidade (funcionário restrito às suas unidades)
- O lançamento tem o campo **Unidade** (opcional para quem não é restrito). Sem unidade escolhida, vale a do **carro da placa**.
- O funcionário marcado em Empresas como **"só as suas unidades"** vê, no resumo e na lista, só as cobranças e pagamentos das unidades dele (sem unidade e sem placa de carro dele, não aparece); alterar, avisar ou baixar o arquivo de um lançamento de fora responde 404, lançar em unidade que não é dele responde 403 `FORA_DA_UNIDADE`, e com uma unidade só ela vem marcada. Ele não usa a importação de planilha (403). Quem não é restrito vê tudo, como antes. Detalhes em [EMPRESAS.md](EMPRESAS.md).

## Permissões e API

`financeiro.ver` / `financeiro.editar` / `financeiro.negociar` (acordos, encargos e régua): só pessoas (o Lion nunca).

`/api/financeiro`: `GET /meta`, `/resumo`, `/busca?audience&doc`, `GET|POST /lancamentos`, `PUT /lancamentos/:id`, `POST /lancamentos/:id/avisar`, `GET /lancamentos/:id/arquivo`, `POST /importar`; 114: `POST /lancamentos/:id/parcial` (`paid`, `paid_at`, `saldo_due`, `method`, `account_id`), `GET|POST /recorrentes`, `PUT /recorrentes/:id`, `POST /recorrentes/gerar` (`month`, `id`).
Site: `GET /portal/api/me/finance`, `GET /portal/api/me/finance/:id/file`.

## 📈 Reajuste de recorrentes por índice (125) — opção DESLIGADA por padrão

Código: `src/fin-reajuste.js` (migração `125_fin_reajuste`), tela em 💰 Financeiro › 📈 Reajustes (`public/fin-rotinas.js`).

- **Opção da empresa** (`company_settings.fin_reajuste_indice`), desligada por padrão: desligada, nada muda. Liga/desliga quem tem **financeiro.reajustar** (permissão nova, só pessoas — HUMAN_ONLY).
- Em cada recorrente: **índice** (IPCA, IGP-M, INPC ou "outro" com o nome) e **mês da data-base** (1..12) — `PUT /api/financeiro/recorrentes/:id/indice` (financeiro.editar).
- O sistema lista os recorrentes que **chegam à data-base** (mês da data-base deste ano até o mês que vem) sem reajuste proposto/aplicado/recusado para aquele ano — `GET /api/financeiro/reajustes`.
- **O percentual do índice é INFORMADO por uma pessoa** (financeiro.editar), com a **fonte** obrigatória; nada é buscado nem inventado. Aceita índice negativo (−50% a 100%, até 4 casas). `POST /api/financeiro/reajustes` { recurring_id, pct, source, period? }.
- **Aplica só com aprovação humana** (financeiro.reajustar; o Lion nunca): `POST /api/financeiro/reajustes/:id/aprovar`. Muda o valor do recorrente para as cobranças **ainda não geradas**; o valor anterior fica no histórico (`fin_recurring_adjustments.old_cents`) e na auditoria (`financeiro.reajuste_aplicado`). Cobranças já geradas em aberto daquele mês em diante **não mudam sozinhas**: a resposta as lista para conferência. Se o valor do recorrente mudou depois da proposta, a aprovação é recusada (409 `MUDOU`).
- Recusar (`/recusar`, financeiro.reajustar) e cancelar a proposta (`/cancelar`, quem propôs ou quem aprova), sempre com motivo.
- **Periodicidade mínima de 12 meses** (desde o início do recorrente e desde o último reajuste aplicado): Lei 10.192/2001, art. 2º, § 1º (https://www.planalto.gov.br/ccivil_03/leis/leis_2001/l10192.htm).
- Testes: `test/frente125-opcoes.test.js`.

## Telas no padrão visual SAL (frente 133)
Financeiro, Faturamento, Despesas, Contabilidade e Fiscal seguem `docs/UX-PADRAO.md`. Só visual e fluxo de tela:
nenhuma regra financeira, contábil ou fiscal mudou.
- **Seções do Financeiro**: as 15 abas ficam em 3 seções — 📒 *Lançamentos e caixa* (Lançamentos, Importar planilha,
  Contas e caixa, Conciliação, Categorias, Regras de conciliação), 🤝 *Cobrança* (Acordos, Régua, Aging, Recorrentes,
  Reajustes) e 📈 *Planejamento e controle* (Fluxo de caixa, Cenários, Rateio, Cartões corporativos).
- **Cabeçalho de cada tela** com título, uma frase do que a tela faz e a ação principal (➕ Novo lançamento, ➕ Nova
  fatura, ➕ Recibo avulso). Indicadores no topo (`.ds-kpis`; vermelho quando há atraso/saldo negativo), filtros em
  `.ds-toolbar`, tabelas `.ds-table` com valores à direita e situação em badge, formulários `.ds-form`.
- **Estados**: lista vazia mostra o estado vazio padrão (com a ação, quando cabe); falha de carregamento mostra o erro
  com "Tentar de novo".
- **Confirmações e motivos** em diálogos do padrão (`dsConfirm`/`dsPrompt`); avisos em `dsToast`. Onde antes havia
  vários `prompt()` seguidos, há um formulário único: **baixa parcial** (valor, data, vencimento do saldo e a conta
  escolhida numa lista — antes digitava-se o número da conta), proposta de **reajuste**, **estorno contábil**, registro
  do **envio do lote** ao contador, **obrigação cumprida**, **pagamento ao prestador** (retenções) e **fechamento da
  fatura do cartão**.
- Código: `window.finUx`, `finFormDlg`, `finRowEmpty`, `finRowError` em `public/caixa.js`; estilos em
  `public/css/financeiro.css`. Testes: `test/fin-ux-133.test.js`.
- **Lista de Lançamentos (frente 144)**: indicadores, tabela, situação em badge (pago verde, cancelado cinza, em aberto
  amarelo e vermelho quando vencido) e os estados vazio/erro já saem montados no padrão por `loadFin()` em `public/app.js`
  — a adaptação posterior que `finUx` fazia em `#finCards`/`#finTable` foi removida. Mesmo visual; "vence hoje/em N dias"
  agora fica amarelo (antes ficava vermelho como o vencido). Teste: `test/144-csp-ux.test.js`.
- **Recorrentes**: o formulário usa `#frRecForm` (antes `#frForm`, o mesmo id do cadastro de veículo da Frota — depois de abrir
  Recorrentes, o ➕ Cadastrar veículo escrevia dentro do Financeiro).
