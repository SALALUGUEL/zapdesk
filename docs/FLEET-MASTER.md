# Contrato Master Fleet / CaaS (frente 167)

Módulo novo: **🚚 Fleet / CaaS** (barra lateral e menu de módulos › Comercial). Ele cobre a terceirização de frota
(Fleet) e o carro por assinatura (CaaS), que no LOCAVIA estão nos manuais 01 (Encerramento de contrato Fleet), 13
(Faturar Contrato Master), 19 (Locação / Terceirização de Fleet) e 24 (Tarifa CaaS).

- Código: `src/fleet-master/calc.js` (cálculos puros), `src/fleet-master/store.js` (migrações `167_fleet_master` e
  `167_b_fleet_desbloqueio`, mais as regras) e `src/fleet-master/routes.js` (rotas em `/api/fleet-master`).
- Tela: `public/fleet-master.js` e `public/css/fleet-master.css`.
- Testes: `test/frente167-calc.test.js` e `test/frente167-fleet-master.test.js`.

## Decisões do dono (decidido pelo dono em 21/12/2026)

1. A SAL opera **Fleet/CaaS e locação diária desde o começo**. Por isso o módulo vem ligado junto com Locações.
2. A **taxa administrativa padrão é de 20%**, sempre. Ela vale para multas, encerramento e repasses de custo.
   - A equipe autorizada pode mudar o padrão da empresa em ⚙️ Configuração (exige `fleet.aprovar`).
   - Também pode definir uma taxa própria para um cliente, na aba Operações do contrato master: percentual, valor
     fixo ou isento.
   - No encerramento, a taxa incide sobre as avarias e sobre os repasses de custo (multas, guincho etc.).
   - **Avaria por um caminho só (frente 191, P-184d):** se a vistoria de devolução do carro já tem rascunho ou cobrança
     de avaria (Frota › Checklist), **Simular** e **Encerrar contrato** recusam a avaria com 409 dizendo onde ela está;
     e contratinho encerrado com avaria impede o rascunho pela vistoria. Detalhes em `docs/VISTORIA.md`.
     **Carro substituído e confirmação simultânea (frente 195):** a troca de carro guarda a locação da Frota do carro
     que saiu (`fm_substitutions.old_fleet_use_id`, migração `195_fleet_troca_locacao`, que também preenche as trocas
     antigas pela anotação da locação); a trava olha **todas** as locações do contratinho, nos dois sentidos. Quem grava
     (encerrar, gerar/confirmar o rascunho, fechar a locação) refaz a consulta dentro da própria gravação
     (`BEGIN IMMEDIATE`) e o encerramento só vale com o contratinho ainda aberto: duas telas ou dois processos ao mesmo
     tempo não passam os dois. Testes: `test/195-avaria-trava-troca.test.js`.
3. **Cliente inadimplente fica bloqueado** para novo contrato e para novo ciclo.
   - Conta como inadimplência toda cobrança do cliente que esteja vencida e em aberto no Financeiro, pelo CPF/CNPJ.
   - Com o cliente bloqueado, "Gerar contratos" responde 409 `CLIENTE_BLOQUEADO`. A renovação automática também
     não abre o ciclo seguinte e anota o motivo no contratinho.
   - **Só o administrador desbloqueia**, informando um motivo e, se quiser, uma data de validade. O desbloqueio é
     auditado (`fleet.cliente_desbloqueado`) e pode ser encerrado depois.
   - Depois do pagamento ou do desbloqueio, use "Renovar ciclo" no contratinho para abrir o ciclo que ficou parado.
4. **O desconto máximo depende da alçada.** O ponto de partida é **10%** (configurável).
   - Desconto acima do limite exige a alçada superior: administrador ou quem tem `fleet.aprovar`. Sem essa
     permissão, a resposta é 403 `DESCONTO_ALCADA`.
   - Quando alguém autorizado dá esse desconto, ele fica auditado (`fleet.desconto_acima_alcada`).
   - A conferência vale para o desconto do master, o do contratinho (percentual e valor) e os descontos dados no
     encerramento.

## Como funciona

1. **Contrato master** (contrato-mãe) tem estas abas:
   - **Dados**: principal, cliente, rescisão, renovação, vendedor e reajuste, parâmetros e dados do faturamento,
     operações, observações e cancelamento.
   - Pessoas e papéis (avalista, fiador, responsável financeiro, condutores).
   - Grupo de faturamento (faturar em nome de outro CNPJ).
   - Itens por modelo, com serviços adicionais e placas.
   - Impostos (só registro), formas de pagamento e garantia, faturas e medições, anexos cifrados e histórico.
   - Ao criar, o número pode ser informado. Assim a numeração continua a do LOCAVIA.
2. **Gerar contratos**: cria um **contratinho por placa**.
   - Aceita datas passadas, para trazer contratos que já estão em andamento.
   - Opcionalmente registra a saída do carro na Frota.
   - O master passa a **Em vigência**.
3. **Faturar contrato master**, numa sequência de passos:
   1. **Calcular**: locação com pró-rata, descontos, km excedente pela franquia (acumular ou cobrar no encerramento),
      serviços adicionais (incluído, flexível em N parcelas, % ou por diária) e abatimento de fatura antecipada.
   2. **Fechar**: trava o cálculo.
   3. **Faturar**: gera um **RASCUNHO**.
   4. Uma pessoa com `fleet.aprovar` **aprova**:
      - **fatura**: é emitida no Faturamento (`src/faturamento.js`), e para isso exige também `faturamento.emitir`;
      - **recibo** ou **nota de débito**: recebe numeração própria por CNPJ, gera um documento com a marca SAL e
        um lançamento no Financeiro.
   5. Na renovação, o ciclo seguinte abre sozinho.
4. **Fatura antecipada** e **primeira cobrança**: o contratinho continua aberto e o valor pago é abatido no cálculo
   do ciclo.
5. **Medição** (cliente privado):
   - gerar, abrir o PDF com a marca SAL, aprovar ou reprovar (reprovar exige motivo) e enviar por e-mail;
   - o envio usa o SMTP do sistema e, sem SMTP, responde 409 (P-10);
   - se o master exige medição, só é possível faturar com uma medição aprovada que tenha os mesmos valores.
6. **Encerramento do contratinho** (manual 01):
   - dados: devolução, km, combustível (litros × preço do litro), diferença da diária, avarias, repasses de custo,
     descontos e motivo;
   - primeiro **Simula** e depois **Encerra**: o contratinho fica "Fechado" e pronto para faturar, sem renovar;
   - **Reabrir** só é possível sem faturamento.
7. **Substituir veículo**: troca a placa, registra a substituição e preserva o km já rodado.
8. **Situação do master**: Aberto, Em assinatura, Em vigência, Vencido, Encerrado, Liquidado com opção de compra
   (com o valor da opção), Liquidado sem opção de compra ou Cancelado. As situações finais exigem que todos os
   contratinhos estejam faturados ou cancelados.
9. **Tarifas CaaS**:
   - cadastro por modelo e prazo em meses, com exportar e importar planilha CSV;
   - no item do master, escolher a tarifa preenche os valores;
   - excluir uma tarifa é exclusão lógica.

## Permissões (todas só de pessoas: HUMAN_ONLY, o Lion nunca usa)

| Permissão | O que libera |
|---|---|
| `fleet.ver` | ver tudo do módulo |
| `fleet.editar` | master e abas, tarifas, gerar contratos, movimentar, substituir, editar contratinho, renovar ciclo |
| `fleet.encerrar` | encerrar, reabrir e cancelar contratinho; situação final do master |
| `fleet.faturar` | calcular, fechar e reabrir; rascunhos (inclusive antecipada); gerar e enviar medição |
| `fleet.aprovar` | aprovar rascunho, aprovar ou reprovar medição, configuração; alçada superior de desconto |

Mais estas regras:

- Desbloquear um inadimplente: **só o administrador**.
- Isolamento por empresa (`company_id`), com 404 fora da empresa.
- Escopo de unidade: o master pode ter unidade, e o funcionário restrito só vê as unidades dele.
- Todas as operações sensíveis chamam `audit()`.

## Franquia de km no mês quebrado (frente 178)

Opção da empresa em **Fleet master › Configuração**: "Franquia de km no mês quebrado" (`km_franchise_partial` dentro
de `fleet_master_config`), com dois valores:

- **Proporcional aos dias cobrados** (padrão decidido em 22/12/2026): quando o período do contratinho é cobrado
  pró-rata, a franquia do ciclo é `franquia × dias cobrados ÷ base`, com a **mesma base do valor** (30, ou os dias
  do mês quando o tipo pró-rata é "dias do mês"). Vale para o mês quebrado da renovação mensal e para a devolução
  antes do fim do período. Período cobrado inteiro usa a franquia inteira.
- **Franquia inteira**: como era antes (o cliente tem a franquia toda mesmo pagando só parte do mês).

**Arredondamento:** para o km inteiro mais próximo (meio km sobe), nunca acima da franquia do período. Exemplos:
3.000 km com 20 dias na base 30 = 2.000 km; 1.000 km com 20 dias de um mês de 31 (base "dias do mês") = 645 km
(645,16); 1.000 km com 11 dias na base 30 = 367 km (366,67). Conta em `franchiseForPeriod` (`src/fleet-master/calc.js`).

O que **não muda**: ciclo já calculado e fechado, ou já faturado, não é recalculado — o cálculo fica guardado no
contratinho (`calc_json`) e a franquia usada fica em `fm_contracts.franchise_km_eff` (migração
`178_fleet_franquia_proporcional`). Ciclos anteriores à frente 178 ficam com esse campo vazio e contam pela franquia
inteira, inclusive na soma de "cobrar km no encerramento". Reabrir e calcular de novo um ciclo é ato de pessoa e
usa a opção em vigor. Com "acumular franquia", a sobra que passa ao ciclo seguinte é a da franquia proporcional. A
linha da fatura mostra a conta ("franquia 2000 — proporcional a 20 de 30 dias, de 3000 km").

A empresa que nunca gravou a opção continua na franquia inteira; o padrão "proporcional" é gravado pela frente 178
(`src/decisoes-178.js`) nas empresas da SAL que ainda não escolheram — na publicação, em base já em uso, ou por
`POST /api/decisoes-178/aplicar` (administrador). Empresa de licenciado não recebe.

## Fatura cancelada reabre o ciclo (frente 182)

Decisão delegada de 22/12/2026 (`docs/DECISOES-2026-12-21.md` § 9, item 4). Quando a fatura vigente de um rascunho do
master é **cancelada no 🧾 Faturamento**, o rascunho emitido fica "descartado" (com o número da fatura e o motivo) e o
contratinho volta para **a faturar** (Aberto com o ciclo fechado, ou Fechado se já estava encerrado); o adiantamento
abatido é devolvido. Nada é faturado sozinho: alguém gera o rascunho de novo em Faturar. O ciclo seguinte que a
renovação já abriu continua e não é aberto em dobro. Auditoria `fleet.ciclo_reaberto_fatura_cancelada` e histórico
`ciclo_reaberto`. Substituir a fatura e cancelar por acordo de dívida não reabrem o ciclo.

## Pendências e regras que dependem do dono ou de terceiros

- ~~P-167a~~ **decidida em 22/12/2026 (delegada), frente 178**: atraso após o término cobra **horas extras** (o
  padrão que já valia, `CFG_DEFAULT.late_hours_rule`). A opção "diárias pró-rata" continua em Configuração.
- ~~P-167b~~ **decidida em 22/12/2026 (delegada), frente 178**: no período cobrado pró-rata (mês quebrado da
  renovação mensal ou devolução antes do fim), a **franquia de km é proporcional aos dias cobrados**. Ver "Franquia
  de km no mês quebrado" abaixo.
- **P-167c**: o tipo de pró-rata do LOCAVIA tem outras opções além de "30 dias" e "dias do mês"? Não confirmado
  pelos prints.
- **P-167d**: recibo × nota de débito para locação. É preciso confirmar com o contador (Agilize) qual documento usar
  em cada caso.
- ~~P-167e~~ **feito na frente 171**: o desconto acima da base usa o tipo comum de alçada `desconto_comercial`
  (`src/desconto-alcada.js`), o mesmo do RAC (169) e do Faturamento (168). Sem regra cadastrada, vale a alçada
  superior (`fleet.aprovar` ou administrador), auditada. **Frente 178 (22/12/2026):** nas empresas com as faixas
  por perfil aplicadas (10% quem atende, 15% gerentes, 20% Diretoria), acima do limite do perfil só o administrador
  concede — `fleet.aprovar` deixa de ser alçada superior de desconto (`desconto_alcada_superior = admin`).
- ~~P-167f~~ **feito na frente 171**: importação de contratos master e contratinhos (abertos entram operacionais, com
  o ciclo atual e o uso aberto na Frota; faturamento automático entra desligado) — `src/migracao-locavia.js`.
- **179 (P-177c)**: a importação também traz os **itens** do master e os **serviços adicionais** do item, e liga os
  contratinhos importados ao item quando dá para identificar (nº do item; senão modelo sem dúvida). Com isso o serviço
  adicional entra no cálculo do ciclo e dá para gerar contratinho novo pelo item importado. Layout da exportação do
  LOCAVIA não confirmado — docs/MIGRACAO.md › "Itens do contrato master e serviços adicionais".
- **171**: o rascunho de FATURA do master pode ir para o Faturamento (`POST /api/fleet-master/faturas/:id/enviar-faturamento`,
  `createDraft` da 168): emitir lá fecha o rascunho do master e renova o ciclo na mesma transação; descartar lá devolve
  o rascunho ao master. O inadimplente é o mesmo conceito do Faturamento/CRM (`src/core/inadimplencia.js`).
- **175 (P-174a)**: fatura do master substituída no 🧾 Faturamento (🔁 Substituir / 🏢 Alterar empresa) — a nova herda o
  vínculo (`fm_billings.invoice_id`), o ciclo/contratinhos/medição continuam os mesmos, e o histórico fica em
  `fm_billing_invoices` + `fm_history` + auditoria `fleet.fatura_substituida`. O master mostra a fatura vigente e as substituídas.
  Detalhes em `docs/FATURAMENTO.md` › "Fatura do contrato master substituída (175)". `src/fleet-master/substituicao-175.js`.
- Dependem de terceiros:
  - assinatura digital (P-07);
  - boleto registrado (P-05);
  - NFS-e (P-11);
  - SMTP (P-10);
  - portal CarSubs (só fica registrado na tarifa);
  - retenção de impostos na fatura (P-40, contador).
