# 🧾 Fiscal e tributário (Missão M16)

> ⚠️ **AVISO IMPORTANTE — LEIA ANTES DE USAR**
>
> Tudo neste módulo é **ESTIMATIVA GERENCIAL** para o dono e o contador conferirem. **Não é guia, não é declaração e não substitui a apuração do contador.** O valor devido é sempre o que o contador apurar.
>
> - O sistema **não emite NFS-e**. A emissão está **bloqueada** até a SAL ter o que falta (certificado digital, webservice da prefeitura e confirmação do regime tributário de cada CNPJ). Hoje só se **registra** a nota emitida fora do sistema, na fatura (🧾 Faturamento, M06).
> - O sistema **não gera DAS nem DARF** e **não transmite nada** ao governo (nem PGDAS-D, DCTFWeb, EFD, ECF ou qualquer outra declaração).
> - As tabelas de referência foram preenchidas a partir da lei citada em cada registro e ficam marcadas **"a conferir com o contador"**. Onde não havia certeza, o campo ficou **em branco** — e o que está em branco **não é calculado**.
> - O Lion (IA) **não vê, não calcula e não confere** nada do Fiscal. Apuração só é "conferida" por uma pessoa com permissão, e **nunca** vira "paga" no sistema.

Botão **🧾 Fiscal** na barra lateral (só para quem tem `fiscal.ver` ou `fiscal.gerenciar`). Código: `src/fiscal.js` (migração `053_fiscal`), tela `public/fiscal.js`, testes `test/fiscal.test.js`.

## De onde vêm os dados

| Dado | Fonte |
|---|---|
| CNPJs do grupo e regime tributário de cada período | Ajustes › 🏢 Empresas e unidades (M07, `legal_entities` e `entity_tax_regimes`). O Fiscal **não duplica** esse cadastro: usa o regime vigente no período (`regimeAt`). |
| Receita | Faturas emitidas (M06, `invoices` + `invoice_items`) do CNPJ. Base **competência** (padrão: competência da fatura, ou o mês da emissão) ou **caixa** (faturas pagas, pela data do pagamento) — configurável por CNPJ. Fatura cancelada não conta. O desconto da fatura é rateado pelos itens. Recibos parciais não são considerados. |
| Tipo de receita de cada item | Coluna `invoice_items.fiscal_revenue_type` (migração 053; vazio = **locação**). Uma pessoa com `fiscal.gerenciar` troca o tipo em 🧮 Apuração › 🏷️ Tipos dos itens das faturas. A fatura em si (HTML congelado com SHA-256) não muda; a troca fica na auditoria. |
| Receita de meses anteriores (RBT12) | Para meses sem faturas no sistema (antes de usar a plataforma), informe a receita bruta do mês em 📚 Tabelas › Configuração por CNPJ. O valor informado **substitui** as faturas daquele mês no RBT12. Um valor novo substitui o anterior (que fica guardado). |
| Lucro Real (só referência) | Resultado da Contabilidade gerencial (M15, DRE) do CNPJ no período, **se houver lançamentos lançados**. Sem lançamentos: não calcula. |

## Tipos de receita

Cada tipo diz: se **compõe a receita bruta** (sim / não / **a definir**), se **tem ISS** no Presumido/Real (sim / não / a definir), o **anexo do Simples** e se, no Simples, **tira a parcela do ISS** da repartição. Receita de tipo "a definir" fica **fora** do cálculo, com aviso.

Referência sugerida (carregada só por clique; tudo "conferir com o contador"):

| Chave | Tipo | Compõe receita bruta | ISS | Anexo Simples | Observação |
|---|---|---|---|---|---|
| `locacao` | Locação de veículos | Sim | Não | III, sem a parcela do ISS | Locação de bens móveis em geral não sofre ISS (STF, **Súmula Vinculante 31**). No Simples, a LC 123/2006 (art. 18) manda tributar a locação de bens móveis pelo Anexo III sem a parcela do ISS. **Conferir.** |
| `servicos` | Serviços (taxas, lavagem, entrega...) | Sim | a definir | a definir | Depende do serviço (lista da LC 116/2003) e do município. |
| `venda_ativo` | Venda de ativo / seminovo | **a definir** | Não | a definir | Se compõe ou não a receita bruta e como tributar o ganho de capital dependem do regime e do caso. |
| `reembolso` | Reembolsos e multas repassadas | Não | Não | — | Reembolso de despesa do cliente em geral não é receita. Conferir caso a caso. |
| `outros` | Outras receitas | a definir | a definir | — | |

## Tabelas tributárias versionadas

Cada tabela tem **"vale a partir de"** (`valid_from`). A apuração usa a versão vigente no **início do período**. Salvar com a **mesma data** de uma versão ativa = **correção** (a anterior fica guardada, marcada como substituída); data nova = nova vigência. Toda versão nova nasce **"a conferir com o contador"**; uma pessoa com `fiscal.gerenciar` marca **"conferida"**. Nada é apagado. A carga de referência (📥 Carregar referência) **só acontece por clique** e não altera o que já existe.

### Valores de referência pré-preenchidos (com a fonte)

| Tabela | Valores | Fonte citada |
|---|---|---|
| Simples Nacional — **Anexo III** | Faixas de RBT12 até R$ 180 mil / 360 mil / 720 mil / 1,8 mi / 3,6 mi / 4,8 mi; alíquotas nominais 6% / 11,2% / 13,5% / 16% / 21% / 33%; parcelas a deduzir R$ 0 / 9.360 / 17.640 / 35.640 / 125.640 / 648.000 | LC 123/2006, Anexo III, redação da LC 155/2016 (desde 01/01/2018) |
| Simples Nacional — **Anexo I** | Mesmas faixas; 4% / 7,3% / 9,5% / 10,7% / 14,3% / 19%; R$ 0 / 5.940 / 13.860 / 22.500 / 87.300 / 378.000 | LC 123/2006, Anexo I, redação da LC 155/2016 |
| Lucro Presumido | IRPJ 15% + adicional 10% sobre o que passar de R$ 20.000/mês (R$ 60.000/trimestre); CSLL 9%; PIS 0,65% e COFINS 3% (cumulativos); presunção de IRPJ e CSLL de **32%** para locação e serviços | Lei 9.249/1995, arts. 3º, 15 e 20; Lei 9.430/1996, arts. 1º e 4º; Lei 7.689/1988, art. 3º; Leis 9.715/1998 e 9.718/1998 |
| Lucro Real (referência) | IRPJ 15% + adicional 10% (R$ 20.000/mês); CSLL 9% | Lei 9.249/1995, art. 3º; Lei 9.430/1996, art. 4º; Lei 7.689/1988, art. 3º |
| Reforma — IBS/CBS | **Só o ano-teste de 2026:** CBS 0,9% e IBS 0,1% (compensáveis com PIS/COFINS) | EC 132/2023 (ADCT, transição) e LC 214/2025 |
| Obrigações | DAS/PGDAS-D dia 20 do mês seguinte; DEFIS até 31/03; PIS e COFINS dia 25 do mês seguinte (antecipa se não for dia útil); IRPJ e CSLL trimestrais no último dia útil do mês seguinte ao trimestre | LC 123/2006, art. 21; Resolução CGSN 140/2018; MP 2.158-35/2001, art. 18; Lei 9.430/1996, arts. 5º e 6º |

### Deixados em branco (o contador preenche)

- **Repartição dos tributos** no Simples (inclusive o **percentual do ISS**, usado para tirar o ISS da locação). Enquanto estiver em branco, a estimativa do DAS **não** tira o ISS (pode ficar acima do devido) e mostra aviso.
- Anexos II, IV e V do Simples e o Fator R (não usados por padrão).
- **Alíquotas de ISS** de qualquer município (tabela por município e por tipo de receita).
- Presunção para venda de ativo e "outras receitas".
- **Alíquotas de CBS/IBS de 2027 a 2033** (dependem de resolução do Senado e da lei).
- Vencimento do ISS municipal, EFD-Contribuições, DCTFWeb/EFD-Reinf, ECF e estimativas do Lucro Real.
- Eventuais mudanças recentes de percentuais (por exemplo, acréscimos de presunção para faturamento alto previstos em lei posterior): o contador cria uma nova versão com a data de vigência.

## Apuração estimada

🧮 **Apuração**: escolha o CNPJ, **mensal** (AAAA-MM) ou **trimestral** (AAAA-T1 a T4) e clique **Calcular (prévia)** — nada é salvo. Mostra a receita por tipo, o que ficou fora da receita bruta, o que está "a definir", o RBT12, cada tributo (base, alíquota efetiva, valor **estimado**, competência, vencimento), os avisos, as tabelas usadas (e se estão conferidas) e quantas notas fiscais foram registradas no período (M06), para conferência.

- **Simples Nacional** (mensal): RBT12 = receita bruta dos **12 meses anteriores** ao mês (meses informados à mão valem no lugar das faturas). **Alíquota efetiva = (RBT12 × alíquota nominal − parcela a deduzir) ÷ RBT12** (LC 123/2006, art. 18, §1º-A), por tipo de receita e anexo. Se o tipo "tira o ISS" e a repartição tem o percentual do ISS, a alíquota efetiva é multiplicada por (1 − ISS%). **Início de atividade** (configurável por CNPJ) nos últimos 12 meses: RBT12 = média dos meses de atividade anteriores × 12; no primeiro mês, a receita do próprio mês × 12 (conferir com o contador). RBT12 acima da última faixa: não calcula (limite do Simples). Acima de R$ 3,6 milhões: aviso de sublimite (ISS/ICMS fora do DAS). Fator R, anexos IV/V e outras particularidades não são tratados.
- **Lucro Presumido**: **PIS e COFINS** mensais (cumulativos) sobre a receita bruta; **ISS** mensal só para os tipos com ISS = sim e alíquota cadastrada para o município do CNPJ (cidade/UF do cadastro); **IRPJ e CSLL** só na apuração **trimestral**: base = Σ receita do tipo × presunção do tipo; IRPJ = base × 15% + 10% × (base − R$ 20.000 × meses); CSLL = base × 9%. Receitas financeiras, ganhos de capital e outras adições não entram. Na apuração trimestral, PIS/COFINS/ISS aparecem só como informação (os vencimentos são mensais).
- **Lucro Real** (só referência): IRPJ/CSLL estimados na apuração trimestral sobre o **resultado gerencial da Contabilidade (M15)**, sem adições/exclusões do LALUR, **só se houver lançamentos** no CNPJ e período. PIS/COFINS não cumulativos **não** são estimados (dependem dos créditos).
- **MEI**: o DAS-MEI é fixo — não calculado; registre a guia paga.
- **Sem regime cadastrado** no período: nada é calculado (aviso para cadastrar em Empresas). Se o regime muda **dentro** do período, usa o do início e avisa.

**Salvar como rascunho** (precisa de `fiscal.gerenciar`) guarda uma **fotografia** da apuração (os números e as tabelas usadas naquele momento). Salvar de novo o mesmo CNPJ/período marca a anterior como **substituída** (fica guardada). **✅ Marcar como conferida**: uma pessoa com `fiscal.gerenciar` registra que revisou com o contador (quem, quando e observação). Situações possíveis: **rascunho → conferido → substituído**. **Não existe "pago"**: pagamento é registrado à parte, em Guias pagas.

## Guias pagas e diferença

💳 **Guias pagas**: registro manual da guia já paga — CNPJ, tributo (DAS, IRPJ, CSLL, PIS, COFINS, ISS, IBS, CBS, outro), competência (AAAA-MM, AAAA-Tn ou AAAA), valor, data do pagamento (não pode ser futura), número do documento, observação e o **comprovante** (PDF ou imagem até 10 MB, **cifrado** em `DATA_DIR/fiscal`, incluído no backup de arquivos). Registro errado é **anulado com motivo** (fica guardado), nunca apagado.

⚖️ **Estimado × pago** (na aba Apuração): para cada CNPJ, tributo e competência, compara o valor da **última apuração salva** (rascunho ou conferida) com a soma das guias registradas → **diferença = pago − estimado**.

## Reforma tributária — IBS/CBS (simulação)

🔮 **Reforma IBS/CBS**: aplica CBS + IBS do ano escolhido (da tabela, ou digitados na tela só para a simulação, sem salvar) sobre a receita bruta dos **últimos 12 meses** (faturas) e compara com PIS/COFINS/ISS (ou DAS, no Simples) estimados hoje para os mesmos meses. **É só simulação**: não considera créditos de IBS/CBS (compras, frota), regimes específicos, redutores, a situação do Simples Nacional nem a transição de ICMS/ISS. Só o ano-teste de 2026 tem valor de referência; os demais anos ficam para o contador preencher. Base legal citada: EC 132/2023 e LC 214/2025 — sem outras afirmações legais.

## NFS-e

**Bloqueado — P-11.** A emissão de NFS-e depende do certificado digital, do webservice da prefeitura e da confirmação do regime tributário de cada CNPJ. Não há simulação de emissão. Continua valendo só o **registro manual da nota já emitida** na fatura (M06: número, série, data, código de verificação, valor e PDF/XML cifrado). A apuração mostra quantas notas foram registradas no período, para conferência.

## Obrigações (calendário)

📅 **Obrigações**: lista configurável por regime (Simples, Presumido, Real, MEI ou todos) com tributo ligado (opcional), periodicidade (mensal, trimestral, anual), dia do vencimento (ou último dia útil), meses depois do período, mês do vencimento anual e regra de dia não útil (antecipa / adia / não ajusta). **Só fins de semana** são considerados — feriados não. Obrigação sem prazo aparece como **"a definir com o contador"** e não gera alerta. O calendário mostra os próximos 60 dias para cada CNPJ ativo, conforme o regime de hoje; quando há guia paga registrada para o tributo e a competência, aparece "Guia paga registrada". **Nada é transmitido.**

**Responsável, cumprida e avisos** (migração `097_fiscal_obrigacoes`):
- Cada obrigação pode ter um **responsável** (pessoa com acesso ao Fiscal) e **quantos dias antes avisar** (0–60; padrão 5).
- O calendário mostra também as **atrasadas** (até 45 dias) e a coluna Responsável. **✅ Cumprida** (data e protocolo/recibo opcionais) tira a competência dos avisos e aparece como "Cumprida"; pode marcar quem tem `fiscal.gerenciar` ou o próprio responsável. **Desfazer** só com `fiscal.gerenciar` e motivo (fica guardado no histórico "Cumpridas").
- **Avisos** (verificação a cada hora no servidor): push ao responsável quando faltam N dias e quando atrasa — **uma vez por competência e tipo** (`fiscal_alerts_sent`). Só para quem ainda tem `fiscal.ver`. Retenções a recolher entram no mesmo calendário e aviso.

## Retenções na fonte (serviços tomados)

✂️ **Retenções** (migração `097_fiscal_retencoes`, `src/fiscal-retencoes.js`): quando a empresa **toma** um serviço (contabilidade, manutenção, vigilância etc.), pode ter de reter IRRF, CSRF, PIS, COFINS, CSLL, INSS ou ISS da nota e recolher a guia.
- **Regras** cadastradas **pela empresa com o contador**: tributo, alíquota, base mínima, valor mínimo do retido (dispensa), competência pela **emissão** ou pelo **pagamento**, vencimento (dia ou último dia útil, meses depois, dia não útil), códigos de serviço a que se aplica, referência legal e responsável. **Nenhuma alíquota vem pronta** (as regras dependem do serviço, do prestador, do município e do regime — a confirmar). Regra incompleta não calcula; regra nova ou alterada fica "a conferir com o contador" até alguém marcar ✅.
- **Nota de serviço tomado**: tomador (CNPJ do grupo), prestador, número/série, emissão, pagamento, código do serviço, bruto e deduções. 🔎 Calcular mostra as regras sugeridas (por código; regra sem código é sempre sugerida), base, alíquota, valor, competência e vencimento; a pessoa **escolhe** as regras e pode **ajustar** um valor com justificativa. Nota repetida (mesmo prestador, número e série) é recusada. Ligação opcional a um pagamento do Financeiro (contas a pagar).
- **Retido a recolher**: por CNPJ, tributo e competência, comparado com as **guias pagas** registradas na aba 💳 Guias com o tributo "… retido (serviços tomados)": aguardando pagamento, a recolher, vencida, parcial, recolhida.
- **CSV** das notas e retenções para o escritório (também entra no lote mensal da Contabilidade).
- Nada é emitido nem transmitido (sem EFD-Reinf/DCTFWeb/DARF). O Lion não cadastra nem registra nada.

## Painel

Cartão **Fiscal (estimativa)**: apurações em rascunho a conferir, obrigações vencendo em 7 dias (e a próxima), obrigações atrasadas, retenções vencidas/a recolher, tabelas a conferir com o contador e o status da NFS-e (bloqueado — P-11). Só aparece para quem já carregou tabelas/obrigações ou salvou apuração.

## Permissões

| Permissão | O que libera |
|---|---|
| `fiscal.ver` | Ver apurações (e calcular prévias), guias pagas e comprovantes, tabelas, tipos de receita, simulação IBS/CBS e calendário. |
| `fiscal.gerenciar` | Carregar a referência, criar versões de tabelas e marcar como conferidas, alterar tipos de receita e o tipo dos itens das faturas, configuração por CNPJ e receita de meses anteriores, salvar e **conferir** apurações, registrar e anular guias, cadastrar obrigações. |

As duas são **só de pessoas** (`HUMAN_ONLY`): o Lion não tem acesso. Ligadas em Ajustes › Usuários (colunas "Fiscal (ver)" e "Fiscal (gerenciar)"). Toda alteração fica na auditoria (`fiscal.*`). Isolamento por empresa do sistema (`company_id`) em todas as consultas.

## API (`/api/fiscal`)

`GET /meta`, `GET /resumo`, `POST /referencia`, `GET|PUT /tipos-receita`, `GET|POST /tabelas`, `POST /tabelas/:id/conferir`, `GET|PUT /empresas/:id/config`, `GET|POST /receita-historica`, `GET /apuracao?entity_id&period_type&period` (prévia), `GET|POST /apuracoes`, `GET /apuracoes/:id`, `POST /apuracoes/:id/conferir`, `GET /itens?entity_id&period`, `POST /itens/classificar`, `GET|POST /guias` (multipart com `file`), `POST /guias/:id/anular`, `GET /guias/:id/arquivo`, `GET /diferencas`, `GET|POST /obrigacoes`, `GET /calendario?days&atrasadas`, `GET /reforma?entity_id&ano&cbs&ibs`, `POST /obrigacoes/cumprir` (`{obligation_id, entity_id, competence, done_date, protocol, note}`), `GET /obrigacoes/cumpridas`, `POST /obrigacoes/cumpridas/:id/desfazer` (`{reason}`).

Retenções (`/api/fiscal/retencoes`): `GET /meta`, `GET|POST /regras`, `POST /regras/:id/conferir`, `POST /notas/previa`, `GET|POST /notas`, `GET /notas/exportar.csv`, `GET /notas/:id`, `POST /notas/:id/pagamento`, `POST /notas/:id/cancelar`, `GET /a-recolher`.

Tabelas novas (só adicionam): `fiscal_obligation_done`, `fiscal_alerts_sent`, colunas `responsible_user_id`/`alert_days` em `fiscal_obligations`; `fiscal_wh_rules`, `fiscal_service_notes`, `fiscal_service_note_wh`. Tributos novos para guias: `*_ret` (retidos de serviços tomados).

## O que o contador precisa confirmar (P-11 / P-18)

1. **Regime tributário de cada CNPJ** e a data de início (Ajustes › Empresas) — sem isso nada é calculado.
2. **Tabelas**: Anexos do Simples usados e a **repartição** (percentual do ISS na locação); percentuais de presunção e alíquotas do Presumido; vigência de qualquer alteração legal recente; alíquotas de CBS/IBS por ano.
3. **ISS**: se cada tipo de receita tem ISS e a alíquota de cada município (locação de bens móveis em geral não tem — Súmula Vinculante 31).
4. **Tipos de receita**: o que compõe a receita bruta (venda de seminovos, reembolsos, multas repassadas, outras receitas) e o anexo de cada um.
5. **Base da receita** (competência ou caixa) de cada CNPJ e o início de atividade, se recente; receita bruta dos meses anteriores ao sistema (para o RBT12).
6. **Calendário de obrigações**: prazos do ISS municipal, EFD-Contribuições, DCTFWeb/EFD-Reinf, ECF e a opção do Lucro Real (trimestral ou estimativa mensal).
7. **Retenções em serviços tomados**: quais tributos reter por tipo de serviço/prestador, alíquotas, mínimos, competência e prazo de cada guia (e o ISS de cada município).

## Sugestão de dia útil em feriado (opção, 108)

Com `horas_uteis_fiscal_sugestao` ligada, o calendário de obrigações mostra uma **sugestão** quando o vencimento cai em feriado do calendário de horas úteis (nacional fixo ou cadastrado pela empresa): dia útil anterior (regra *antecipa* ou *último dia útil*) ou seguinte (*posterga*); nas demais regras só avisa. O vencimento calculado não muda — confira com o contador. Ver `docs/HORAS-UTEIS.md`.

> Telas no padrão visual SAL (cabeçalho, indicadores, tabelas, estados vazio/erro e diálogos do padrão): ver docs/FINANCEIRO.md, seção "Telas no padrão visual SAL (frente 133)".
