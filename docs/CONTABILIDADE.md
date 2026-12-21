# 📒 Contabilidade gerencial

Missão M15. O módulo fica no botão **📒 Contabilidade** da barra lateral, que só aparece para quem tem permissão da Contabilidade. Código: `src/contabilidade.js` (migrações `052_contabilidade` e `068_contabilidade_provisoes_encerramento`). Tela: `public/contabilidade.js`. Testes: `test/contabilidade.test.js` e `test/contabilidade-encerramento.test.js` (fechamento do mês).

A janela tem seis abas: **📝 Lançamentos**, **⚙️ Gerar do Financeiro** (com o de-para), **🗂️ Plano de contas**, **⚖️ Balancete** (com o razão), **📈 DRE** e **🔒 Fechamento** (com o **🗓️ Fechamento do mês** — depreciação, provisões e encerramento do resultado —, o bloqueio do mês e a exportação ao contador).

**É contabilidade gerencial.** O sistema organiza os números e gera arquivos para o contador. Ele **não substitui o contador** e **não transmite nada**: não gera nem envia SPED, ECD ou ECF e não apura tributos. O plano de contas oficial e o layout de exportação dependem do contador (pendência **P-18**).

**O Lion (IA) não vê, não lança e não aprova nada** da Contabilidade. Todo lançamento é decisão de uma pessoa.

## Regras que não mudam

- **Partidas dobradas:** todo lançamento tem pelo menos duas partidas. Cada partida é só débito ou só crédito, e a soma dos débitos é igual à soma dos créditos. O sistema confere isso ao salvar e de novo ao lançar.
- **Rascunho → lançado.** O rascunho pode ser editado. As partidas trocadas na edição continuam guardadas, marcadas como retiradas. O rascunho também pode ser descartado: ele fica guardado e pode voltar a rascunho.
- **Lançado não se altera nem se apaga.** Para corrigir, use o **estorno**: ele cria o lançamento inverso, já lançado e ligado ao original, e os dois ficam.
- **Mês fechado** (por CNPJ) não aceita lançar, estornar, restaurar rascunho nem gerar rascunho com data nele. Só o **administrador** reabre, e precisa explicar o motivo, que fica no histórico e na auditoria.
- **Nada é apagado.** Conta que não serve mais é desativada. Nenhum registro é removido.
- Tudo é auditado (`audit_log`, ações `contabil.*`).

## Permissões

| Permissão | O que libera | Coluna em Ajustes › Usuários |
|---|---|---|
| `contabil.ver` | Ver o plano de contas, os lançamentos, o de-para, a prévia da geração, o balancete, a DRE, o razão e o fechamento. Baixar relatórios e a exportação ao contador | **Contabilidade (ver)** |
| `contabil.lancar` | Criar, editar, lançar (um a um ou em lote), descartar e estornar lançamentos. Gerar rascunhos do Financeiro. Mexer no plano de contas (incluindo o sugerido e a importação) e no de-para. No fechamento do mês: ajustes, modelos de provisão e gerar os rascunhos de depreciação dos veículos, provisões e encerramento do resultado | **Contabilidade (lançar)** |
| `contabil.fechar` | Fechar o mês contábil de cada CNPJ (inclusive o bloqueio dos meses de um encerramento lançado) | **Fecha mês contábil** |
| (administrador) | Reabrir um mês fechado, com motivo | — |

- As três permissões são **só de pessoas** (`HUMAN_ONLY`). O Lion não recebe nenhuma delas.
- O administrador tem todas. O atendente comum não tem nenhuma.

## Plano de contas

Há **um plano por empresa do sistema**, que vale para todas as empresas do grupo. Cada lançamento leva o **CNPJ** (empresa do grupo, `legal_entities`). Balancete, DRE, razão, fechamento e exportação podem ser filtrados por CNPJ. Se o contador exigir um plano diferente para cada CNPJ, isso vira uma decisão (P-18).

**Campos de cada conta:**
- **código hierárquico**: números separados por ponto (`1`, `1.1`, `1.1.01`). A conta-mãe é o código sem o último pedaço e precisa existir e ser sintética. **O código não muda** depois de criado: para trocar, crie a conta nova e desative a antiga;
- **nome**;
- **tipo**: ativo, passivo, patrimônio líquido, receita, custo ou despesa. Se não for informado, herda o tipo da conta-mãe;
- **natureza**: devedora ou credora. Se não for informada, sai pelo tipo (ativo, custo e despesa são devedoras; passivo, PL e receita são credoras). Contas retificadoras, como depreciação acumulada e deduções da receita, têm a natureza invertida;
- **analítica** (recebe lançamento) ou **sintética** (só soma as filhas). Conta com lançamento não vira sintética, e conta com subcontas não vira analítica;
- **ativa ou inativa**: conta inativa não recebe lançamento novo;
- **código do contador** (`codigo_referencial`): o código da conta no plano do contador, que sai na exportação.

### Plano sugerido para locadora (só por clique)

O botão **📥 Carregar plano sugerido (locadora)** cria um plano com cerca de 90 contas:
- ativo: caixa, bancos, clientes, estoque de peças, veículos da frota e depreciação;
- passivo e patrimônio líquido: fornecedores, obrigações trabalhistas e tributárias, financiamento de veículos, cauções e capital;
- receitas: locação, franquias, multas repassadas, venda de veículos e deduções;
- custos: manutenção, combustível, seguro, IPVA, depreciação e sinistros;
- despesas: administrativas, comerciais, financeiras e tributárias.

Regras do plano sugerido:
- **É uma sugestão** para revisar com o contador. Não é o plano oficial da empresa.
- **Nunca entra sozinho.** Só entra quando uma pessoa com `contabil.lancar` clica.
- **Não mexe em conta que já existe** (mesmo código). Só cria as que faltam, então pode ser clicado de novo sem duplicar nada.
- Também preenche as regras **vazias** do de-para, inclusive as categorias do caixa (pelo nome das categorias iniciais do M08).
- As contas que vieram dele aparecem marcadas como "(sugerida)".

### Importar e exportar (CSV)

O CSV usa separador `;` (também aceita `,`), UTF-8, com cabeçalho:

```
codigo;nome;tipo;natureza;analitica;ativa;codigo_referencial
1;ATIVO;ativo;devedora;N;S;
1.1.1.01;Caixa;ativo;devedora;S;S;1.01.01.01
```

- `tipo`: ativo, passivo, pl, receita, custo, despesa. Se ficar vazio, herda da conta-mãe.
- `natureza`: devedora ou credora. Se ficar vazio, sai pelo tipo.
- `analitica` e `ativa`: S ou N.

O que a importação faz:
- primeiro mostra uma **conferência**: quantas contas serão criadas e alteradas, e os erros de cada linha;
- **conta nova** é criada (as linhas são ordenadas por código, para a conta-mãe vir antes). Se tiver subcontas no arquivo, ela fica sintética;
- **conta que já existe** (mesmo código) tem atualizados o nome, a natureza, a situação (ativa/inativa) e o código do contador;
- **nunca apaga** nada.

## Lançamentos

Cada lançamento tem:
- número `LC-000001` (sequência da empresa);
- data, CNPJ, histórico e documento (NF, recibo, contrato...);
- origem: manual, financeiro, caixa, faturamento ou estorno;
- partidas (conta analítica, débito ou crédito, observação).

**Como funciona:**
- **Novo lançamento** salva como rascunho, ou já lança com **Salvar e lançar**. A tela mostra os totais e a diferença enquanto você digita.
- **Lançar em lote:** marque os rascunhos na lista e clique em **✅ Lançar selecionados**. Cada um é conferido sozinho: os que falham continuam rascunho e aparecem com o motivo.
- **Estorno:** pede o motivo e a data. A data tem que estar em mês aberto e não pode ser anterior à do original. O estorno pode cair no mês seguinte, enquanto o original fica no mês fechado.
  - Se o original veio da geração automática, a origem fica livre para gerar de novo. Mas só gera se a origem ainda valer: uma fatura cancelada, por exemplo, não volta.

## Gerar do Financeiro (geração assistida)

A geração cria **rascunhos** para um período (e, se quiser, para um só CNPJ) a partir do que ainda não foi contabilizado:

| Origem | Data | Partidas |
|---|---|---|
| **Fatura** emitida (M06, não cancelada) | emissão | D Clientes / C Receita das faturas. CNPJ: o que emitiu a fatura |
| **Cobrança** do Financeiro (a receber; menos as que vieram de fatura) | data do registro | D Clientes / C regra da origem (ou Receita padrão) |
| **Pagamento** do Financeiro (a pagar) | data do registro | D regra da origem (ou Despesa padrão) / C Fornecedores |
| **Baixa sem conta** (cobrança/pagamento marcado pago sem escolher conta bancária) | data do pagamento | Recebimento: D Baixa sem conta / C Clientes. Pagamento: D Fornecedores / C Baixa sem conta |
| **Movimentação de caixa** (M08) | data da movimentação | Entrada: D conta bancária / C contrapartida. Saída: D contrapartida / C conta bancária |

A contrapartida da movimentação de caixa depende do que ela é:
- **Baixa de cobrança/pagamento** (com conta): Clientes ou Fornecedores.
- **Transferência entre contas:** conta transitória. Cada perna gera o seu lançamento, e a transitória volta a zero.
- **Lançamento com categoria:** regra da categoria (ou da categoria-mãe). Sem regra, vai para Receita padrão ou Despesa padrão.
- **Estorno de movimentação:** usa a regra da movimentação original, com o sinal invertido.
- **CNPJ:** o da conta bancária. Se a conta não tiver CNPJ, vai para o CNPJ padrão. Cobranças e pagamentos do Financeiro vão para o CNPJ padrão, porque não guardam o CNPJ.

**Regras da geração:**
- **Idempotente:** cada origem só pode estar em um lançamento ativo (`source_key`, índice único). Gerar de novo não duplica.
- **Sem receita em dobro (120):** a cobrança que ganhou fatura (ex.: a do fechamento da locação faturada depois) entra só pela fatura; se a cobrança já tinha sido contabilizada antes de ser faturada, a fatura não gera receita de novo. O **saldo de uma baixa parcial** (114, origem `saldo`) não entra quando a cobrança de origem já foi contabilizada pelo valor cheio (de antes da baixa parcial); contabilizada depois, pelo valor recebido, o saldo entra. Teste: `test/e2e-faturamento-contabil.test.js`.
- **Prévia** (🔎) mostra o que seria criado e não grava nada.
- **Nada é lançado sozinho.** Uma pessoa revisa na aba Lançamentos e lança (um a um ou em lote).
- **Pendentes:** a origem não é gerada e aparece com o motivo quando falta conta no de-para, falta o CNPJ padrão ou a data cai em mês fechado.
- **Divergências:** a lista aponta o lançamento que já foi gerado e cuja origem mudou depois (fatura cancelada, cobrança cancelada, baixa desfeita) e diz o que fazer: estornar ou descartar.
- **Rascunho descartado** continua ligado à origem, que não volta a ser gerada. Para gerar de novo, volte o rascunho para rascunho e edite.
- **Recibos** (M06) não geram lançamento. O dinheiro já entra pela fatura, pela baixa ou pelo caixa, e contar o recibo também duplicaria o valor.

**Acordos de cobrança (renegociação, `src/cobranca.js`)** — migração `097`:
- Ao aprovar um acordo, a Cobrança cancela as cobranças originais e cria as parcelas novas no Financeiro (origem `acordo`/`acordo_saldo`). Antes isso contava a receita **duas vezes** (a original já lançada + as parcelas) e marcava a original cancelada como divergência. Agora:
  - As **parcelas e o saldo do acordo não geram receita de novo** (ficam fora da geração e do de-para por origem).
  - A **cobrança original cancelada por renegociação não aparece como divergência** (o valor continua em Clientes e passa a ser recebido pelas parcelas).
  - Gera-se **um rascunho por acordo aprovado** (data da aprovação) só com a **diferença** entre o total do acordo e o valor original: acordo maior → D Clientes / C **Encargos de acordos** (`acordo_encargos`, sugerido 3.3.01 Receitas financeiras); acordo menor → D **Descontos em acordos** (`acordo_descontos`, sugerido 3.2.02) / C Clientes. CNPJ: o da fatura, quando todas as cobranças do acordo vêm da mesma; senão, o CNPJ padrão.
  - Acordo **cancelado** depois de gerado aparece em Divergências (estornar ou descartar). Acordo quebrado continua valendo (as parcelas pagas foram pagas).

### Consistência das baixas (frente 152)

- **Baixa com valor diferente da cobrança/pagamento** (juros ou multa recebidos/pagos a mais, desconto dado/obtido a menos): antes a diferença ficava como resto em Clientes/Fornecedores (o Financeiro dizia "pago", a Contabilidade continuava cobrando a diferença). Agora o rascunho da baixa tem três partidas: banco (ou baixa sem conta) pelo valor que entrou/saiu, Clientes/Fornecedores pelo valor esperado (valor − recibo parcial da fatura) e a diferença numa regra própria do de-para: `baixa_juros_recebidos` (sugerido 3.3.01), `baixa_descontos_concedidos` (3.2.02), `baixa_juros_pagos` (5.3.01), `baixa_descontos_obtidos` (3.3.01). **Regra vazia → receita padrão / despesa padrão** (nada fica pendente em empresas que semearam o plano antes). As contas são sugestão para o contador confirmar (P-18). O estorno da baixa no Caixa gera as mesmas três partidas invertidas.
- **Baixa sem conta depois de estornar uma baixa com conta:** a movimentação estornada não esconde mais a nova baixa (antes ela não ia para a Contabilidade).
- **Divergências novas:** (1) baixa sem conta já contabilizada que depois ganhou movimentação no Caixa (o dinheiro entraria duas vezes) → estornar; (2) cobrança/pagamento cujo valor mudou depois de contabilizado (edição, benefício aplicado) → estornar e gerar de novo (rascunho: corrigir o valor). O saldo da baixa parcial (114) conta junto e não é divergência.
- Conferência automatizada em `test/frente152-consistencia-fin-contabil.test.js`: saldo das contas do Caixa = bancos no balancete; Clientes = a receber em aberto; Fornecedores = a pagar em aberto; receitas e resultado da DRE = BI (DRE mês a mês); transitória das transferências zerada.

### De-para

Cada linha liga uma origem a uma conta analítica. Sem regra, o item fica pendente.

**Regras gerais:**
- Clientes a receber;
- Fornecedores a pagar;
- Receita das faturas;
- Receita padrão e Despesa padrão;
- Banco padrão e Caixa padrão;
- Transferências (transitória);
- Baixa sem conta.

**Regras específicas:**
- **Cobranças e pagamentos do Financeiro, por origem:** manual, manutenção, seguro, sinistro, compras, jurídico, planilha...
- **Contas bancárias:** uma conta contábil para cada conta do caixa.
- **Categorias do caixa.**


## 🧾 Retenções dos serviços tomados (migração 110)
Fica em **📒 Contabilidade › Gerar**. Para cada nota de serviço tomado com retenção (Fiscal, `src/fiscal-retencoes.js`) do mês, monta um lançamento em **rascunho**. Uma pessoa confere e lança, como nos outros rascunhos. Arquivo: `src/contabil-retencoes.js`.

- **Contas:** a empresa escolhe uma conta de **passivo** para cada tributo (`ret:ISS`, `ret:IRRF`, `ret:INSS`, `ret:PIS`, `ret:COFINS`, `ret:CSLL`) e, para o modo "complementa", a conta de **despesa/custo** dos serviços. Nada vem preenchido: a escolha é com o contador (P-18).
- **Sem contar duas vezes:**
  - **Reclassifica** (padrão quando a conta a pagar do Financeiro tem o valor **bruto**): o lançamento de Financeiro já lançou despesa e fornecedor pelo bruto. O rascunho só faz **D Fornecedores / C Tributo retido**, e o fornecedor fica com o líquido.
  - **Complementa** (quando a conta a pagar tem o valor **líquido**): o Financeiro lançou só o líquido. O rascunho faz **D Despesa de serviços / C Tributo retido**, e a despesa fica pelo bruto.
  - Quando não dá para saber o modo (nota sem conta a pagar ligada, ou valor diferente), a nota fica **pendente** e a pessoa escolhe o modo.
- **Uma vez por nota:** gerar de novo não duplica. Se o rascunho for descartado ou o lançamento estornado, a nota volta a ficar disponível.
- **Pendências:** falta a conta, o mês está fechado, ou a soma não bate. **Divergência:** a nota foi cancelada no Fiscal, mas o lançamento continua valendo. A tela diz o que fazer, e nada é estornado sozinho.
- ⚠️ **Pagamento da guia:** para o tributo retido sair do passivo, a categoria do Financeiro usada para pagar a guia (DAM/DARF/GPS) precisa estar mapeada para a **mesma conta de passivo**.
- Permissões: ver a prévia = `contabil.ver` **e** `fiscal.ver`; mudar as contas e gerar = `contabil.lancar` (mais `fiscal.ver`). O Lion não acessa.
- Rotas: `GET/PUT /api/contabil/retencoes/contas`, `GET /api/contabil/retencoes/previa?periodo=AAAA-MM`, `POST /api/contabil/retencoes/gerar`.

## Fechamento do mês

- O fechamento é feito **por CNPJ e por mês** (AAAA-MM), por quem tem `contabil.fechar`.
- Não fecha mês futuro.
- **Não fecha com rascunhos** pendentes no mês: lance ou descarte antes.
- **Reabrir:** só o administrador, com motivo de pelo menos 10 letras. Cada fechamento e cada reabertura ficam no histórico (`acc_period_log`) e na auditoria.
- O Painel mostra o último mês fechado.

### 🗓️ Fechamento do mês (depreciação, provisões e encerramento do resultado)

Fica no alto da aba 🔒 Fechamento, para o CNPJ e o mês escolhidos. Tudo vira **rascunho** (nada é lançado sozinho): uma pessoa revisa e lança na aba 📝 Lançamentos. **Nenhum percentual, vida útil, residual ou regra fiscal vem pré-preenchido**: a empresa informa, e cada número deve ser **conferido com o contador (P-18)**. Quem gera precisa de `contabil.lancar`; o Lion não gera nada.

O quadro mostra os últimos 12 meses com: carros depreciados, provisões geradas/modelos ativos, situação do encerramento (Aberto, Encerramento em rascunho, Encerrado, Encerrado com lançamento depois), bloqueio (Aberto, 🔒, Reaberto) e rascunhos pendentes.

**Depreciação**

- **Bens não veiculares** (móveis, equipamentos, informática): continuam no módulo 🏷️ Patrimônio › Depreciação (o botão abre direto), que gera o rascunho mensal por CNPJ.
- **Veículos da frota:** usa o **valor e a data de compra** que a Frota já guarda (carro › Rentabilidade). Nos ajustes do fechamento a empresa escolhe: conta de despesa/custo de depreciação, conta de depreciação acumulada (patrimonial), **vida útil em meses**, **residual em % do valor de compra** (pode ser 0) e se começa **no mês da compra** ou **no mês seguinte**. Sem esses ajustes nada é gerado.
  - Quota do mês = (compra − residual) ÷ vida útil; a última parcela ajusta o arredondamento; fora da vida útil é zero.
  - Um rascunho **por CNPJ, unidade do carro e mês** (D despesa / C depreciação acumulada). O CNPJ do carro é o da unidade dele; sem unidade, o CNPJ padrão. Desde a 113 o rascunho leva `acc_entries.unit_id` (e o nome da unidade no histórico) quando o carro tem unidade; carros sem unidade ficam juntos num rascunho sem unidade. A soma por CNPJ é a mesma de antes (só muda a divisão em lançamentos).
  - **Idempotente por carro e mês** (`acc_vehicle_depr`). Rascunho descartado ou lançamento estornado libera a geração de novo.
  - **Taxa anual (%)** como alternativa à vida útil: 20% ao ano = 60 meses (100 ÷ taxa × 12, precisa dar um número inteiro de meses; senão `TAXA_MESES`). A taxa é **informada pela empresa** (não há tabela embutida); confira com o contador (P-18).
  - **Carro vendido** (migração `087_frota_venda`, Frota › carro › Venda/baixa): a depreciação **para na data da venda** — o mês da venda leva a quota proporcional aos dias (dia da venda ÷ dias do mês, arredondado) e os meses seguintes são zero. Carro marcado como vendido **sem a data da venda** fica pendente, com o caminho para registrar.
  - Pendentes (não geram): carro sem valor/data de compra; carro vendido sem data da venda; mês fechado.
  - Só gera o mês escolhido: meses anteriores (saldo de depreciação acumulada antes de começar a usar o sistema) são gerados mês a mês ou lançados à mão com o contador.

**Baixa do carro vendido (ganho ou perda de capital)** — migração `097`

- Nos ajustes: **conta do imobilizado (veículos)** (patrimonial) e o **modo da baixa**:
  - **Custo do bem vendido** (`custo`): D depreciação acumulada + D **custo do bem vendido** (valor contábil) / C imobilizado; e D **conta a receber/caixa da venda** / C **receita de venda de ativo** (valor da venda).
  - **Ganho ou perda** (`ganho_perda`): D depreciação acumulada + D conta da venda / C imobilizado, e a diferença em C **ganho** ou D **perda de capital**.
- Botões **"Baixas do mês (prévia)"** → **"Gerar os rascunhos"**: um rascunho **por carro** vendido no mês (data da venda), com custo, depreciação acumulada até a venda, valor contábil, venda e resultado. Usa `sale_date`/`sale_cents` da Frota.
- **Idempotente por carro** (`acc_vehicle_disposals`). Avisos: depreciação lançada diferente da calculada até a venda (gere os meses que faltam antes), carro sem valor da venda. Venda corrigida ou desfeita na Frota depois de gerada → Divergências (estornar/descartar e gerar de novo). Mês fechado → pendente.
- As contas e o modo são escolhas da empresa com o contador (P-18); nada vem pré-preenchido.

**Provisões do mês (modelos configuráveis)**

- Cada modelo é de um CNPJ e tem nome, tipo, conta de débito e de crédito, e (conforme o tipo) percentual, valor fixo ou dias de atraso — **todos vazios ao criar**. Há um campo livre de referência (lei/norma), exibido com "conferir com o contador (P-18)".
- Tipos:
  - **Percentual sobre a folha do mês** (ex.: férias e 13º): a folha do mês é **informada na geração** (não vem do RH).
  - **Percentual sobre recebíveis vencidos há mais de N dias** (ex.: devedores duvidosos): soma das cobranças a receber **em aberto** do Financeiro com vencimento anterior a (último dia do mês − N dias). O CNPJ é o da fatura ligada; sem fatura, o CNPJ padrão.
  - **Valor fixo mensal** (outras provisões).
- **Reverter no mês seguinte** (opcional por modelo): ao gerar o mês M, cria também o rascunho de reversão da provisão de M−1 (dia 1º, partidas invertidas). Combinado com a provisão cheia do mês, mantém o saldo igual ao calculado.
- Botão **"Gerar provisões do mês (prévia)"** → mostra base, percentual, valor, partidas e situação de cada modelo → **"Confirmar e gerar os rascunhos"**. Data: último dia do mês.
- **Idempotente por modelo, mês e tipo** (provisão/reversão; `acc_provision_runs`). Modelo incompleto fica pendente dizendo o que falta. Descartar o rascunho libera gerar de novo (e o descartado não pode mais ser restaurado, para não duplicar).

**Encerramento do resultado**

- Período de um mês (De = Até) ou de vários (o exercício, de janeiro a dezembro). Apura receitas, custos e despesas pela DRE e propõe o rascunho que **zera cada conta de resultado** (receita, custo, despesa) contra a **conta de apuração / lucros ou prejuízos escolhida pela empresa** (precisa ser patrimonial; fica salva nos ajustes). Data: último dia do mês final.
- **Prévia → confirmação.** Fica pendente (não gera) se: falta a conta de apuração; há rascunhos no período (lance ou descarte antes, senão o resultado fica incompleto); conta de resultado inativa com saldo; o mês final está fechado.
- **Idempotente:** com o resultado já zerado, nada é gerado; se já existe o rascunho e algo mudou, o **mesmo rascunho é recalculado** (nunca duplica). Na hora de lançar, o sistema confere de novo: se o resultado mudou depois da geração, recusa (`RESULTADO_MUDOU`) e pede para gerar de novo. Lançamento lançado depois de um encerramento lançado gera um **encerramento complementar** só com a diferença.
- A **DRE continua mostrando o resultado apurado** depois do encerramento (o lançamento de origem "Encerramento do resultado" fica fora da DRE, e por isso também da estimativa do Lucro Real no Fiscal e do realizado no Orçamento). O balancete e o razão mostram as contas de resultado zeradas e o resultado na conta de apuração.
- **Bloqueio opcional:** marcando "bloquear os meses quando o encerramento for lançado", ao lançar o rascunho os meses do período são **fechados** (o mesmo fechamento por CNPJ acima), se quem lança tem `contabil.fechar`; senão, quem tem `contabil.fechar` usa **🔒 Bloquear meses** na lista de encerramentos. Mês com rascunho pendente ou futuro fica de fora (avisado). **Reabrir:** só o administrador, com motivo (histórico e auditoria), como qualquer mês fechado.

## Relatórios

Todos os relatórios usam **só lançamentos lançados**. Podem ser por CNPJ ou de todas as empresas do grupo, que é uma soma simples, sem eliminar operações entre as empresas.

- **Balancete de verificação:** para cada conta, saldo anterior, débitos, créditos e saldo atual (com D ou C).
  - As sintéticas somam as filhas.
  - Os totais das analíticas mostram se débitos e créditos fecham.
  - "todas as contas" inclui as contas sem movimento.
- **Razão:** clique numa conta do balancete. Mostra o saldo anterior, cada partida com o saldo corrido e o saldo final. Numa conta sintética, junta as filhas.
- **DRE gerencial do período**, nesta ordem:
  - Receitas, já líquidas das deduções (crédito − débito das contas do tipo receita);
  - (−) Custos;
  - = Resultado bruto;
  - (−) Despesas;
  - = Resultado do período.
- **Formatos:** tela, 🖨️ Imprimir (página HTML para imprimir ou salvar em PDF), CSV (`;`, vírgula decimal, UTF-8 com BOM, abre no Excel) e Excel (.xlsx, gerado sem biblioteca externa por `writeXlsx` em `src/core/xlsx.js`).

### Unidade nos lançamentos e filtro por unidade (108)

- Coluna opcional `acc_entries.unit_id` (migração `108_contabil_unidade`, só acrescenta). Preenchida **só nos
  rascunhos gerados** de origens que já têm unidade: fatura (`invoices.unit_id`), cobrança/pagamento e baixa do
  Financeiro (`fin_entries.unit_id`), movimentação de caixa (unidade da conta, `fin_accounts.unit_id`) e baixa do carro
  vendido (`fleet_vehicles.unit_id`) e, desde a 113, depreciação dos veículos (unidade do carro). O estorno herda a
  unidade. Lançamentos manuais, antigos, depreciação de carro sem unidade ficam sem unidade. Provisões e encerramento
  só têm unidade com as opções da frente 115 (abaixo).
- Balancete, DRE e razão aceitam `unit_id` opcional (tela: filtro **Unidade**). Sem filtro, o resultado é o de
  sempre. Com filtro, entram só os lançamentos com aquela unidade (o balancete continua fechando: cada lançamento é
  balanceado), com a nota `unit_note`. A exportação ao contador não muda.
- Testes: `test/core-presenca-contabil.test.js`.

### Provisões e encerramento por unidade (frente 115)

Migração `115_contabil_unidade` (só acrescenta colunas). **Os totais por CNPJ não mudam**: muda só como os lançamentos se dividem.

- **Modelo de provisão com unidade (opcional):** campo **Unidade** no modelo (`acc_provision_models.unit_id`). Vazio = CNPJ inteiro, como antes.
  - Com unidade, o rascunho da provisão leva `acc_entries.unit_id`, e a reversão do mês seguinte herda a unidade da provisão revertida.
  - No modelo sobre **recebíveis vencidos**, a base passa a ser só os recebíveis daquela unidade. A unidade é a do lançamento do Financeiro ou, sem ela, a do carro da placa (`ENTRY_UNIT_SQL`). Se o mesmo CNPJ tiver também um modelo sem unidade sobre recebíveis, ele continua contando todos: a configuração é da empresa.
  - A unidade precisa ser da empresa. Se a unidade tem CNPJ, precisa ser o do modelo; senão, o erro é `UNIDADE_OUTRO_CNPJ`.
- **Encerramento dividido por unidade (opcional):** caixa "dividir por unidade" no encerramento (`por_unidade=1` em `POST /fechamento/encerramento/gerar`).
  - Gera **um rascunho por unidade** com resultado, mais um para os lançamentos sem unidade. Cada um zera as contas de resultado daquela unidade contra a mesma conta de apuração, com `acc_entries.unit_id` e `acc_closings.unit_id` / `por_unidade = 1`.
  - A soma das partidas por conta é igual à do encerramento único (a resposta traz `lines` somadas e `groups` por unidade).
  - É idempotente por unidade: rascunho igual não muda, diferente é recalculado. Na hora de lançar, cada rascunho confere o resultado da **sua** unidade (`RESULTADO_MUDOU`).
  - Não mistura os modos: com rascunho único aberto, o "por unidade" fica pendente, e vice-versa.
  - Depois de lançado, o balancete filtrado pela unidade mostra as contas de resultado zeradas e o lucro ou prejuízo da unidade na apuração. A DRE do CNPJ não muda.
  - Sem a caixa marcada, o encerramento é exatamente o de antes.
- Permissões de sempre (`contabil.lancar` para gerar, `contabil.fechar` para o bloqueio); o Lion não gera nada. Teste: `test/sobras3-contabil.test.js`.

## Exportação ao contador (layout genérico)

Fica na aba 🔒 Fechamento. Exporta os **lançamentos lançados** do período, com uma linha por partida, em CSV ou XLSX:

```
data;lancamento;cnpj;empresa;conta_codigo;conta_nome;conta_referencial;debito;credito;historico;documento;origem;estorno_de
10/11/2026;LC-000123;19.226.325/0001-15;SAL ALUGUEL DE CARROS LTDA;3.1.01;Locação de veículos;3.01.01.01;0,00;1000,00;Locações do mês;;Manual;
```

- `data` vem em DD/MM/AAAA, e os valores com vírgula decimal (no XLSX, como número).
- `conta_referencial` é o "código do contador" de cada conta. É o de-para para o plano do contador.
- `estorno_de` traz o número do lançamento estornado, quando a linha é de um estorno.
- O **plano de contas** sai no CSV da seção "Importar e exportar".
- Cada exportação fica na auditoria (`contabil.exportado_contador`).

> **Layouts específicos** (Domínio, Alterdata, Questor, Fortes etc.) e o **plano de contas oficial** dependem do contador: pendência **P-18**. Quando o layout for confirmado, ele entra como mais um formato de exportação.

### 📦 Lote mensal ao escritório (migração `097_contabil_lotes`, `src/contabil-lotes.js`)

Na aba 🔒 Fechamento, para o CNPJ e o mês escolhidos (os arquivos soltos acima continuam em "Arquivos avulsos"):

- **Escritório contábil** (nome, contato, e-mail, observação) fica salvo nos ajustes. Nada é enviado pelo sistema: o lote é baixado e entregue pelo canal de costume.
- **Conferência antes de gerar** (`GET /api/contabil/lotes/conferir`): rascunhos no período, origens ainda não geradas, pendências, divergências e se o mês está fechado. Com algo em aberto o lote sai marcado como **provisório** (dito no LEIA-ME).
- **Gerar o lote**: um `.zip` com `lancamentos.csv` e `.xlsx` (layout genérico acima), `plano_de_contas.csv`, `balancete.csv`, `dre.csv`, `retencoes_servicos_tomados.csv` (quando há notas no Fiscal) e `LEIA-ME.txt` (período, CNPJ, totais, situação e o SHA-256 de cada arquivo). Fica guardado com versão, totais e hashes.
  - Gerar de novo **sem mudança** devolve o mesmo lote. Com mudança cria a **versão seguinte** e marca a anterior como **substituída**; se a anterior já foi **enviada**, pede o **motivo** (`MOTIVO_NOVA_VERSAO`). Mês futuro é recusado.
- **Marcar como enviado** (canal: e-mail, portal, WhatsApp, Drive, pessoalmente, outro; observação), com quem e quando. Lote substituído não pode ser marcado.
- Permissões: ver/baixar com qualquer permissão da Contabilidade; gerar e marcar enviado com `contabil.lancar` ou `contabil.fechar`. O Lion não gera nem envia. Tudo na auditoria (`contabil.lote_*`).
- O layout do **Agilize** (ou de outro sistema do escritório) não foi informado: o lote usa o layout genérico. Pendência **P-18**.

## Tabelas (migração `052_contabilidade`)

| Tabela | Conteúdo |
|---|---|
| `acc_accounts` | Plano de contas (código único por empresa, tipo, natureza, analítica, ativa, código do contador, se veio do sugerido) |
| `acc_entries` | Lançamentos (CNPJ, número, data, histórico, documento, origem, `source_type`/`source_id`/`source_key`, situação, estorno) |
| `acc_lines` | Partidas (conta, débito, crédito, observação; `removed_at` nas partidas trocadas de um rascunho) |
| `acc_mappings` | De-para (chave → conta) |
| `acc_periods` / `acc_period_log` | Meses fechados/reabertos por CNPJ e o histórico com motivo |

Migração `068_contabilidade_provisoes_encerramento` (só adiciona):

| Tabela | Conteúdo |
|---|---|
| `acc_settings` | Ajustes do fechamento por empresa: conta de apuração e, para os veículos, contas, vida útil, residual e início (vazios por padrão) |
| `acc_provision_models` | Modelos de provisão (CNPJ, tipo, contas, percentual em partes por milhão, valor fixo, dias de atraso, reverter no mês seguinte, referência, ativo) |
| `acc_provision_runs` | Provisão/reversão gerada por modelo e mês → rascunho (idempotência; base, percentual e valor usados) |
| `acc_vehicle_depr` | Depreciação gerada por carro e mês → rascunho (idempotência) |
| `acc_closings` | Encerramentos do resultado (CNPJ, mês inicial e final, conta de apuração, resultado, rascunho, bloquear ao lançar, quando foi bloqueado) |

Origens novas em `acc_entries.origin`: `provisao`, `depreciacao` (veículos) e `encerramento`.

Migrações `097_contabil_baixa_veiculos` e `097_contabil_lotes` (só adicionam):

| Tabela | Conteúdo |
|---|---|
| `acc_vehicle_disposals` | Baixa gerada por carro vendido → rascunho (data e valor da venda, custo, depreciação acumulada, valor contábil, resultado, modo) |
| `acc_export_batches` | Lotes mensais ao escritório (CNPJ, período, versão, situação gerado/enviado/substituído, provisório, conferência, arquivos e SHA-256, zip, envio e substituição) |

Origem nova em `acc_entries.origin`: `baixa_veiculo`. Ajustes novos em `acc_settings`: `veic_asset_account_id`, `veic_baixa_modo`, `veic_cost_sold_account_id`, `veic_sale_account_id`, `veic_gain_account_id`, `veic_loss_account_id`, `escritorio_contabil`. Chaves novas no de-para: `acordo_encargos`, `acordo_descontos`.

## API (`/api/contabil`, login obrigatório)

`GET /meta`, `GET /resumo`, `GET|POST /contas`, `PUT /contas/:id`, `POST /contas/sugerido`, `POST /contas/importar` (`{csv, dry}`), `GET /contas/exportar.csv`, `GET|POST /lancamentos`, `GET|PUT /lancamentos/:id`, `POST /lancamentos/:id/lancar|descartar|restaurar|estornar`, `POST /lancamentos/lancar-lote` (`{ids}`), `GET|PUT /de-para`, `POST /gerar` (`{from, to, entity_id, dry}`), `GET /periodos`, `POST /periodos/fechar|reabrir`, `GET /balancete`, `GET /dre`, `GET /razao`, `GET /relatorios/{balancete|dre|razao}.{html|csv|xlsx}`, `GET /exportar/lancamentos.{csv|xlsx}`.

Fechamento do mês: `GET /fechamento` (`?entity_id`), `PUT /fechamento/ajustes`, `GET|POST /fechamento/provisoes/modelos`, `PUT /fechamento/provisoes/modelos/:id`, `POST /fechamento/provisoes/gerar` (`{entity_id, period, bases: {id_do_modelo: valor_da_folha}, dry}`), `POST /fechamento/depreciacao-veiculos/gerar` (`{entity_id, period, dry}`), `POST /fechamento/encerramento/gerar` (`{entity_id, from, to, account_id, bloquear, dry}`), `POST /fechamento/encerramento/:id/bloquear`, `POST /fechamento/baixa-veiculos/gerar` (`{entity_id, period, dry}`).

Lote mensal (`/api/contabil/lotes`): `GET /meta`, `PUT /escritorio`, `GET /conferir?entity_id&period`, `GET /` (lista), `POST /` (`{entity_id, period, motivo, forcar}`), `POST /:id/enviado` (`{channel, note}`), `GET /:id/arquivo.zip`.

## Limitações conhecidas (para confirmar com o contador)

- **Data de reconhecimento** das cobranças e pagamentos do Financeiro: hoje é a data do registro, porque o Financeiro não guarda a competência. As faturas usam a data de emissão.
- **Diferença entre o valor cobrado e o pago** (juros, desconto) não é lançada automaticamente: fica no saldo de Clientes ou de Fornecedores, e quem quiser acerta com um lançamento manual.
- **Depreciação, provisões e encerramento do resultado** são gerados como rascunho (seção acima), mas os **números** (vida útil, residual, percentuais, dias, contas) são os informados pela empresa e precisam ser conferidos com o contador (P-18). Não há regra fiscal embutida.
- **Veículos vendidos:** depreciação até a venda e baixa (custo/ganho/perda) são geradas como rascunho; a depreciação de meses anteriores ao sistema precisa estar lançada (com o contador) para a baixa bater.
- **DRE e balancete por unidade (filial):** ainda não — os lançamentos guardam o CNPJ, não a unidade. Por CNPJ funciona.
- **Retenções de serviços tomados:** geram lançamento em **rascunho** (seção "🧾 Retenções dos serviços tomados"); a conta de cada tributo é escolhida pela empresa (com o contador, P-18).
- **DRE e balancete por unidade (filial):** desde a 108 com filtro de unidade, mas só os lançamentos gerados de origens com unidade (faturas, cobranças, caixa, baixa e — desde a 113 — depreciação de carros com unidade). Provisões, encerramento e lançamentos manuais continuam sem unidade.
- **Retenções de serviços tomados** (Fiscal) não geram lançamento contábil automático: saem no lote (CSV) para o escritório.
- **Folha para provisões:** informada na geração; não vem do RH.
- **Apuração de impostos** (IRPJ/CSLL, PIS/COFINS etc.) não é lançada automaticamente: lançamento manual (o Fiscal só estima).
- **Consolidado do grupo** é uma soma simples, sem eliminar operações entre as empresas.

> Telas no padrão visual SAL (cabeçalho, indicadores, tabelas, estados vazio/erro e diálogos do padrão): ver docs/FINANCEIRO.md, seção "Telas no padrão visual SAL (frente 133)".
