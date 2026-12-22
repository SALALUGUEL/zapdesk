# Faturamento (faturas, recibos e notas fiscais)

Botão **🧾 Faturamento** na barra lateral (computador). Só aparece para quem tem a permissão `faturamento.ver`. Missão M06.

Três documentos diferentes, que o sistema não mistura:

| Documento | O que é | Numeração |
|---|---|---|
| **Fatura** | Documento interno de cobrança: diz o que o cliente deve, de quê e até quando. **Não é nota fiscal nem recibo.** | Sequência própria de cada CNPJ do grupo |
| **Recibo** | Comprovante de que um pagamento foi recebido. Avulso ou ligado a uma fatura. Não substitui a nota fiscal. | Outra sequência, também por CNPJ |
| **Nota fiscal** | Documento fiscal emitido na prefeitura. **O sistema ainda não emite NFS-e** (falta o certificado digital e o acesso à prefeitura, pendência P-11). Aqui só se **registra** a nota já emitida, ligada à fatura. | A da prefeitura |

## Como usar

### Nova fatura
1. **🧾 Faturamento › ➕ Nova fatura.**
2. **CNPJ emissor:** já vem a empresa padrão (Ajustes › 🏢 Empresas e unidades). Escolha outra se for o caso.
3. **CPF/CNPJ do cliente** (conferido). Ao sair do campo, se o cliente já existe no CRM, o nome, o e-mail e o telefone são preenchidos.
4. **Emissão** (hoje), **vencimento** (não pode ser antes da emissão), **competência** (mês/ano, opcional), **placa** (opcional, mesmo formato do Financeiro: ABC1D23) e **nº do contrato** (opcional; precisa existir em Comercial › Contratos, ex.: 3218/1 — a reserva do contrato fica ligada também).
5. **Itens:** descrição, quantidade (aceita fração: 1,5 diária) e valor unitário. ➕ adiciona linhas, ✕ remove. O total aparece na hora, mas **quem calcula de verdade é o servidor** (o que o navegador mandar como total é ignorado).
6. **Desconto** (não pode passar do subtotal). O total precisa ser maior que zero.
7. **Observações:** saem na fatura impressa. **Observações internas:** só a equipe vê; nunca saem na impressão nem vão para o cliente.
8. **Criar a cobrança no Financeiro** (marcado): cria a cobrança para o cliente, com o mesmo CPF/CNPJ, valor, vencimento e placa, descrição "Fatura nº X — nome da empresa", que aparece na **Minha conta** do site.
   - **Faturar uma cobrança que já existe** (120): informe o nº do lançamento do Financeiro (ex.: a conta a receber do fechamento da locação ou da prorrogação). A fatura passa a usar essa cobrança e **não cria outra** (antes o cliente ficava cobrado duas vezes). Exige: mesma empresa, mesmo CPF/CNPJ, cobrança de cliente em aberto, que não veio de fatura, sem outra fatura ativa e com o **mesmo valor** do total da fatura. A baixa da fatura baixa essa cobrança; **cancelar a fatura não cancela a cobrança de origem** (ela volta a poder ser faturada). API: `fin_entry_id` no `POST /api/faturamento/faturas`.
9. **🧾 Emitir fatura.** O número é dado nesse momento, na sequência do CNPJ escolhido.

### Detalhe da fatura
- **🖨️ Imprimir / PDF:** abre a fatura pronta para imprimir ou salvar em PDF, com razão social, CNPJ, IE/IM e endereço da empresa emissora, dados do cliente, itens e totais. No rodapé vai o **código de verificação (SHA-256)**: o documento fica **congelado** na emissão (mudar o cadastro da empresa depois não altera faturas já emitidas). Se o conteúdo guardado for alterado, a página avisa.
- **✅ Dar baixa (paga):** data e forma do pagamento. Com "Emitir recibo do saldo" marcado, já sai o recibo do que faltava receber. A cobrança ligada no Financeiro também fica **paga**.
- **🧾 Recibo parcial:** recibo de parte do valor. Nunca acima do saldo. Recibo parcial **não** dá baixa sozinho: quando terminar de receber, use "Dar baixa".
  - (122) O valor dos recibos parciais **ativos** abate o saldo da cobrança ligada no Financeiro (`fin_entries.received_cents`): o resumo do Financeiro, o aging da Cobrança, a projeção do Caixa, a "Minha conta" do cliente e as sugestões da conciliação passam a mostrar só o que falta. O valor da cobrança **não muda** e **nenhuma cobrança nova** é criada (a Contabilidade não vê receita nova). Cancelar o recibo devolve o saldo.
  - A baixa parcial do Financeiro (114) **não** vale para cobrança com fatura ativa, e o Financeiro/Caixa recusa baixar **menos que o saldo** dessa cobrança (`E_DE_FATURA`): receba a parte pelo recibo parcial aqui.
- **📄 Registrar nota fiscal:** número, série, data de emissão, código de verificação/chave, valor (vazio = total da fatura) e o arquivo da nota (**PDF ou XML**, até 5 MB). O arquivo fica **cifrado** no servidor (pasta `faturamento`, entra no backup do Dropbox). A mesma nota (número + série) não pode ser registrada duas vezes no mesmo CNPJ. Registro feito por engano: **Anular registro** (com motivo; nada é apagado). A nota em si se cancela na prefeitura.
- **↩️ Estornar baixa** (só fatura **paga**, quem tem `faturamento.emitir`): desfaz o "paga", com **motivo** (pelo menos 5 letras). **Nada é apagado:**
  - o recibo emitido na baixa fica **estornado** (situação própria, com o motivo e a referência ao estorno). O **número continua dele** e não volta para a fila: a próxima baixa sai com o número seguinte. Marcando "estornar também os recibos parciais", os parciais ativos também ficam estornados;
  - a fatura volta a **emitida (a receber)**, com o saldo de novo. A baixa desfeita (data, forma, quem deu) fica guardada no estorno;
  - a cobrança ligada no Financeiro volta a ficar **em aberto**;
  - se a baixa tinha entrado numa **conta do 🏦 Caixa** (baixa com conta), o estorno lança a **movimentação inversa** pelo próprio Caixa (a original fica marcada como estornada, sem mudar o valor) e o saldo da conta volta. Nesse caso é preciso **também** a permissão `financeiro.editar`; sem ela, o sistema recusa e nada muda;
  - **Contabilidade:** a baixa do faturamento não gera lançamento contábil sozinha. Se o lançamento da baixa (ou da movimentação do Caixa) já tinha sido gerado na Contabilidade, o sistema avisa e ele aparece lá como **divergência** ("a baixa foi desfeita"): quem cuida da contabilidade estorna (ou descarta o rascunho). Lançamento antigo nunca é editado.
  - Fica no histórico da fatura e no registro de auditoria (`faturamento.baixa_estornada`, `faturamento.recibo_estornado`).
- **📲 Enviar por WhatsApp · 📧 Enviar por e-mail** (quem tem `faturamento.emitir`; fatura não cancelada): manda ao cliente uma mensagem com número, valor, vencimento (ou "paga em") e um **link da fatura**, que abre a **mesma página para imprimir/salvar PDF**, sem login. O destino vem preenchido com o telefone/e-mail da fatura (ou do cadastro do cliente) e pode ser trocado na hora.
  - **WhatsApp:** usa o mesmo envio do sistema (o dos avisos automáticos). Se o WhatsApp não estiver conectado, ou o número não tiver WhatsApp, aparece a mensagem e **nada é enviado nem registrado como enviado**.
  - **E-mail:** usa o e-mail de saída do sistema (Ajustes › Portal do site › e-mail SMTP). Sem SMTP configurado, aparece a mensagem e nada é enviado.
  - Se o provedor falhar no envio, fica registrado como **falha** (e o link criado é revogado).
  - **Link:** aleatório, **válido por 90 dias**; no banco fica só o código de conferência (hash), não o link. Mostra "paga", "a receber" ou "vencida". Fatura cancelada depois do envio: o link mostra só o aviso de cancelamento. **Revogar links** (no detalhe) invalida os links já enviados (ex.: mandou para o número errado). A primeira abertura pelo cliente entra no histórico.
  - **Boleto e Pix não vão na mensagem** (dependem do gateway de pagamento, P-05).
- **Histórico:** emissão, baixa, cancelamento, estornos, envios (canal, destino, ok/falha) e "o cliente abriu o link", com data e quem fez.
- **✖ Cancelar fatura:** pede o motivo (pelo menos 5 letras). Só fatura em aberto e sem recibo ativo (cancele os recibos antes). O **número continua da fatura cancelada** e não volta para a fila. A cobrança do Financeiro, se ainda estiver em aberto, é cancelada junto.

### Recibos
- Aba **🧾 Recibos:** lista com filtro por CNPJ, situação e busca. Cada recibo tem 🖨️ para imprimir (com o valor por extenso).
- **➕ Recibo avulso:** sem fatura (ex.: caução, franquia). CNPJ emissor, quem pagou, CPF/CNPJ (opcional, conferido), valor, data, forma e a que se refere.
- **Cancelar recibo:** com motivo. O número continua dele. Cancelar um recibo não muda a situação da fatura (se ela já tinha baixa, confira).

### Numeração (continuação do LOCAVIA)
- Aba **🔢 Numeração:** para cada CNPJ, a última e a próxima fatura e o último e o próximo recibo.
- **Só o administrador** muda o próximo número. Uso típico: continuar a sequência que vinha do sistema antigo (LOCAVIA) — por exemplo, se a última fatura do LOCAVIA naquele CNPJ foi 5000, informe **5001**.
- O sistema **recusa** número menor ou igual ao maior já usado no CNPJ: número nunca é reaproveitado. Cada mudança fica no registro de auditoria (de → para).
- **Pendente (P-04):** os números finais do LOCAVIA de cada CNPJ ainda não foram informados. O mecanismo está pronto; falta o dado.

### Cartões e filtros
- Cartões: **a receber** (saldo das faturas em aberto), **vencidas**, **emitidas no mês**, **recebido no mês** e, havendo mais de um CNPJ, o resumo por CNPJ.
- Filtros: CNPJ, situação (a receber, vencidas, pagas, canceladas), período de emissão e busca por cliente, CPF/CNPJ, número, placa ou contrato.
- O botão mostra um contador com as faturas vencidas.
- **📊 Painel do gestor:** cartão "Faturas a receber" (vencidas, valor a receber e recebido no mês), quando a empresa tem faturas.

## Permissões

| Permissão | O que libera |
|---|---|
| `faturamento.ver` | Ver faturas, recibos e notas fiscais registradas |
| `faturamento.emitir` | Emitir e cancelar faturas e recibos, registrar notas fiscais, dar baixa, estornar baixa e enviar a fatura ao cliente (o estorno de baixa que entrou numa conta do Caixa pede também `financeiro.editar`) |

- O administrador tem as duas. Para um atendente: **Ajustes › Usuários › coluna Faturamento** (liga as duas de uma vez).
- A numeração só o **administrador** altera.
- As duas são **só de pessoas**: o Lion (IA) nunca vê, emite, cancela nem dá baixa em nada do faturamento.
- Cada empresa do sistema só vê as suas faturas, e só emite pelos seus próprios CNPJs.

## Unidade (funcionário restrito às suas unidades)
- A fatura tem o campo **Unidade**; deixando em branco, fica a do carro da placa (fatura antiga sem unidade vale pela placa). O recibo avulso também tem Unidade; o recibo de uma fatura segue a fatura. A cobrança que a fatura cria no Financeiro leva a mesma unidade.
- O funcionário marcado em Empresas como **"só as suas unidades"** vê e mexe só nas faturas, recibos e notas das unidades dele (lista, detalhe, impressão, envio, baixa, estorno, cancelamento e totais do resumo); o resto responde 404, e emitir em unidade que não é dele responde 403 `FORA_DA_UNIDADE`. A página pública da fatura (link enviado ao cliente) não muda. Quem não é restrito vê tudo. Detalhes em [EMPRESAS.md](EMPRESAS.md).

## Regras importantes
- Fatura sempre ligada a um CNPJ do grupo (ativo). Sem CNPJ cadastrado, o sistema pede para cadastrar em Ajustes › 🏢 Empresas e unidades.
- Situações da fatura: **emitida** (a receber; "vencida" quando passa do vencimento), **paga**, **cancelada**. Fatura paga não é cancelada.
- Recibo: **emitido**, **cancelado** ou **estornado** (baixa desfeita). Recibo estornado não se cancela de novo.
- (122) **Baixa fora do faturamento reflete na fatura:** quando a cobrança ligada é baixada **inteira** no 💰 Financeiro, no 🏦 Caixa (baixa com conta) ou pela **conciliação do extrato**, a fatura passa a **paga** com a data e a forma dessa baixa (sem recibo: emita-o aqui se o cliente pedir), **uma vez só** (se a fatura já estava paga, nada muda), com auditoria `faturamento.fatura_paga` (`origem: financeiro`) e no histórico. "Inteira" = o pago agora mais os recibos parciais cobre o total da fatura (o Caixa já sugere o saldo).
- (122) **Estorno fora do faturamento:** se a baixa da cobrança for desfeita no Financeiro ou pelo estorno da movimentação no Caixa, a fatura volta a **emitida (a receber)**; o recibo da baixa (se houve) fica **estornado**, a baixa desfeita fica em `invoice_reversals` (motivo "Baixa da cobrança desfeita no Financeiro/Caixa") e entra no histórico e na auditoria (`faturamento.baixa_estornada`, `origem: financeiro`). Recibos parciais ativos voltam a abater o saldo.
- **Benefício de marketing (109):** ao emitir, quem emite pode escolher um benefício já aprovado do cliente (cupom ou indicação). O desconto soma ao manual, nunca passa do aprovado, não é lançado duas vezes e volta a ficar disponível se a fatura for cancelada. Detalhes em `docs/MARKETING.md`.
- Tudo fica no registro de auditoria: emissão, cancelamento, baixa, recibos, notas (registro, anulação e download), impressão e numeração.

## O que ainda não existe
- **Emissão eletrônica de NFS-e** (P-11: certificado digital e prefeitura). Não é simulada.
- **Números finais do LOCAVIA** por CNPJ (P-04).
- Boleto/Pix na fatura e baixa automática pelo pagamento (depende do gateway, P-05).

## Técnico
- Código: `src/faturamento.js` (migrações `043_faturamento` e `063_faturamento_estorno_envio`, regras e rotas `/api/faturamento`), tela `public/faturamento.js`, testes `test/faturamento.test.js` e `test/faturamento-estorno-envio.test.js`.
- Migração 063: `invoices.paid_receipt_id` (recibo emitido na baixa), `receipts.reversal_id`, `invoice_reversals` (baixa desfeita, motivo, recibos, ação na cobrança e estornos do Caixa), `invoice_events` (envios e estornos: canal, destino, ok/falha), `invoice_links` (hash do token, validade, revogação, aberturas). Baixa antiga (antes da 063): o recibo da baixa é achado no registro de auditoria da baixa.
- Estorno no Caixa: `reverseMovement` de `src/caixa.js` (movimentação `kind = 'estorno'`, `reversal_of` = original). Cobrança: `updateEntry(... { status: 'aberto' })`.
- WhatsApp: `faturamentoRouter({ auth, sender })`; sem `sender`, usa `getSender()` de `src/avisos.js` (o mesmo envio dos avisos). E-mail: `sendMail` de `src/core/mailer.js`. Endereço do link: `PUBLIC_URL` ou o endereço do pedido.
- Tabelas: `invoices` (`UNIQUE(entity_id, number)`, `data_json` + `html` congelados + `sha256`), `invoice_items` (quantidade em milésimos, `qty_milli`), `receipts` (`UNIQUE(entity_id, number)`, `html` + `sha256`), `invoice_nfs` (arquivo cifrado, índice único por CNPJ + número + série entre os não anulados), `entity_numbering` (próximo número de fatura e de recibo por CNPJ).
- O próximo número é sempre o maior entre o configurado e (maior já usado + 1), dentro de uma transação.
- Cobrança no Financeiro: `fin_entries` criada por `createEntry` com `source = 'faturamento'` e `source_ref = 'fatura:<id>'`; cancelamento e baixa por `updateEntry`.
- Migração 122 (`122_fin_recebido_fatura`, em src/financeiro.js): `fin_entries.received_cents` (recibos parciais ativos da fatura, enquanto a cobrança está em aberto). O reflexo Financeiro → fatura é um gancho `addEntryHook` registrado por src/faturamento.js (roda na mesma transação do `updateEntry`, então vale para Financeiro, Caixa, conciliação e rotinas).

### API (todas exigem login)
| Método e rota | Para quê |
|---|---|
| `GET /api/faturamento/meta` | CNPJs, situações, formas de pagamento, se pode emitir, se é admin |
| `GET /api/faturamento/resumo` | Cartões (geral e por CNPJ) |
| `GET /api/faturamento/busca?doc=` | Nome, e-mail e telefone do cliente pelo CPF/CNPJ |
| `GET /api/faturamento/faturas?entity_id=&status=&q=&from=&to=&doc=` | Lista (status: emitida, vencida, paga, cancelada) |
| `POST /api/faturamento/faturas` | Emitir (`entity_id`, `customer_doc`, `customer_name`, `items[{description, qty, unit}]`, `discount`, `issue_date`, `due_date`, `competence`, `plate`, `contract_number`, `notes`, `internal_notes`, `create_fin`, `beneficio` — `cupom:<id>` ou `indicacao:<id>`, ver `docs/MARKETING.md`) |
| `GET /api/faturamento/faturas/:id` | Detalhe com itens, recibos, notas e cobrança |
| `GET /api/faturamento/faturas/:id/imprimir` | Página para imprimir |
| `POST /api/faturamento/faturas/:id/cancelar` | `{ reason }` |
| `POST /api/faturamento/faturas/:id/pagar` | `{ paid_at, method, receipt }` |
| `POST /api/faturamento/faturas/:id/estornar-baixa` | `{ reason, todos_recibos }` → detalhe + `receipts_reversed`, `fin_action`, `caixa_reversals`, `contabil_pendente` |
| `POST /api/faturamento/faturas/:id/enviar` | `{ channel: 'whatsapp' \| 'email', to }` (503 se o canal não estiver configurado; 502 se o provedor falhar) |
| `POST /api/faturamento/faturas/:id/links/revogar` | Revoga os links válidos já enviados |
| `GET /api/faturamento/publica/:token` | **Público (sem login):** página da fatura do link enviado ao cliente |
| `POST /api/faturamento/faturas/:id/recibos` | Recibo da fatura `{ amount, paid_at, method, description }` |
| `POST /api/faturamento/faturas/:id/notas` | Registrar nota (multipart: `number`, `serie`, `issued_at`, `verification_code`, `amount`, `file`) |
| `POST /api/faturamento/notas/:nfId/anular` | `{ reason }` |
| `GET /api/faturamento/notas/:nfId/arquivo` | Baixar o PDF/XML (`?view=1` abre no navegador) |
| `GET /api/faturamento/recibos` · `POST /api/faturamento/recibos` | Lista · recibo avulso |
| `GET /api/faturamento/recibos/:id` · `/imprimir` · `POST …/cancelar` | Detalhe · impressão · cancelar |
| `GET /api/faturamento/numeracao` · `PUT /api/faturamento/numeracao/:entityId` | Ver · definir `{ next_invoice, next_receipt }` (só admin) |

## Ligações entre módulos (107)

Ver [LIGACOES.md](LIGACOES.md): carros do contrato público, nota → fatura, requisição da OS, pneus pelo Compras, conta a receber da venda do carro e defesa/recurso de multa com modelo do Jurídico.

> Telas no padrão visual SAL (cabeçalho, indicadores, tabelas, estados vazio/erro e diálogos do padrão): ver docs/FINANCEIRO.md, seção "Telas no padrão visual SAL (frente 133)".

## Faturamento completo (frente 168)

Paridade com os manuais LOCAVIA 10-Faturamento, 11-Faturar_Contrato_Rac, 23-Encerrando_Contrato_RAC, 08-Multas (faturamento/repasse) e 18-Ordem_de_Servico (faturar OS). Código: `src/faturamento-completo.js` (migração `168_faturamento_completo`), tela `public/faturamento-completo.js` + `public/css/168-faturamento.css`, testes `test/168-faturamento-completo.test.js`.

### Decisões do dono (decidido pelo dono em 21/12/2026)
1. A SAL opera **Fleet/CaaS e locação diária desde o começo**: o mesmo fluxo atende RAC (encerramento), contrato master (mensalidade/medição) e cobranças avulsas.
2. **Taxa administrativa padrão de 20%** sempre (multas, encerramento do RAC sobre combustível/avarias e repasses de custo: OS reembolsável, avaria, combustível, diversos). Editável por empresa (⚙️ Parâmetros, permissão `faturamento.parametros`) e por cliente; o próprio registro (multa/OS) pode ter valor próprio. Precedência: registro > cliente > empresa. **Não** incide sobre franquia/sinistro nem km excedente (decisão técnica da frente: não são repasse de custo).
3. **Cliente inadimplente fica BLOQUEADO** para nova locação e faturamento antecipado (`assertCustomerCanRent`, exportada para contratos/frente 167). Inadimplente = cobrança em aberto vencida há mais de `delinquency_days` (padrão 3). **Só o ADMINISTRADOR desbloqueia**, com motivo (mín. 10 caracteres), validade (padrão 7 dias, máx. 90), auditado e revogável.
4. **Desconto máximo depende da alçada, partindo de 10%** (`discount_max_bp = 1000`). Acima disso só o administrador (alçada superior) aplica; vale para o desconto manual da fatura e para descontos do rascunho. **Frente 178 (22/12/2026):** faixas por perfil — até 15% Gerente comercial/Gerente financeiro, até 20% Diretoria, acima só o administrador (docs/ALCADAS.md). A tolerância única de **3 dias** para marcar inadimplente (`inadimplencia_tolerancia_dias`, `src/core/inadimplencia.js`) foi confirmada como padrão (P-171c).

### O que faz
- **A faturar** (📥): RAC encerrados, multas a cobrar, OS liberadas para faturamento, cobranças avulsas (avaria, sinistro/franquia, combustível, diversos). Seleção múltipla → faturamento **em lote**, opcionalmente **agrupado por cliente** (uma fatura por CPF/CNPJ), emitindo já ou deixando em rascunho.
- **RAC sem cobrança em dobro:** fatura = locação + prorrogações aprovadas + trocas (upgrade) + cobranças do encerramento − créditos/downgrade − pagamentos do pedido − **adiantamento/caução já faturado** (faturas ativas do mesmo pedido/contrato) − o que já foi recebido no Financeiro. Cobranças da locação ainda em aberto no Financeiro são **substituídas** (canceladas com nota) e voltam se a fatura for cancelada. Recebimento parcial bloqueia (resolver no Financeiro). Encerramento já faturado não pode ser cancelado (`JA_FATURADO`). A prévia do encerramento mostra `invoiced_cents` e `balance_after_invoices_cents`.
- **Rascunho / medição** (📝): rascunho por origem (idempotente por `source_ref`), itens por categoria, descontos por categoria (valor ou %, motivo, alçada), medição gerada/aprovada/reprovada (impressão), emitir. **API para a frente 167:** `createDraft(companyId, actor, { customer_doc, customer_name, entity_id, items[{category, description, qty, unit}], parcelas, intervalo_dias, forma, contrato_master, referencia, requires_measurement, source_ref }, opts)` — aceita usuário com `faturamento.emitir` ou `{ type: 'system' }`; o Lion é recusado; só cria **RASCUNHO**; emitir é sempre humano.
- **Parcelas/duplicatas:** N parcelas com intervalo, resto na 1ª, vencimento ajustado pela regra de dia útil (manter / antecipar / postergar) com os feriados da empresa (tabela única `legal_holidays`, Horas úteis). Cada parcela vira uma cobrança no Financeiro (`source='faturamento'`, `source_ref='fatura:<id>:p<n>'`); pagar todas marca a fatura paga; reabrir uma devolve a fatura a emitida. Parcela não aceita baixa parcial nem cancelamento avulso.
- **Nota de débito:** mesmo cadastro e numeração da fatura, título "NOTA DE DÉBITO" e texto legal; padrão para multas, OS e cobranças avulsas (configurável).
- **Multa:** composição (valor, desconto ao cliente, taxa adm.), aba Financeiro do LOCAVIA, e **conta a pagar ao órgão em rascunho** (confirmar exige `financeiro.editar` e CNPJ do órgão; cria lançamento `source='multa_orgao'`).
- **OS:** itens reembolsáveis e valor, aprovação do cliente (quando o cliente exige), **liberar para faturamento** / desfazer, e faturar (com taxa adm.).
- **Fiscal:** dados para NFS-e na fatura (serviço, código, alíquota ISS, retenções, natureza, município) com situação "não emitida" — **não emite** (P-11).
- **Consolidação** de faturas pagas, filtros extras (tipo de documento, meio, tipo de fatura, consolidada, contrato master, usuário, vencimento), exportar CSV, formas de pagamento (cartão só com os 4 últimos dígitos).
- **Parâmetros por cliente:** condição de pagamento, dia de vencimento, parcelas/intervalo, forma, taxa adm. própria (multa/repasse), OS exige aprovação, e-mail de cobrança.
- **Cancelamento/estorno:** exige motivo; cancela parcelas, restaura cobranças substituídas e devolve as origens (multa volta a "cobrar", cobrança avulsa a "pendente", rascunho a "cancelada"). Fatura consolidada ou com parcela paga não se cancela.

### Permissões
- Novas: `faturamento.parametros` (humana, fora do alcance do Lion).
- Usa: `faturamento.ver`, `faturamento.emitir`, `faturamento.cancelar`, `financeiro.editar` (confirmar conta a pagar da multa). Desbloqueio de inadimplente e desconto acima da alçada: só admin.
- O Lion e rotinas automáticas **nunca** emitem, cancelam, dão baixa ou desbloqueiam: só criam rascunho.

### API (todas sob `/api/faturamento`, exigem login)
| Método e rota | Para quê |
|---|---|
| `GET /completo/meta` | Origens, categorias, regras, parâmetros, se pode emitir/configurar, decisões do dono |
| `GET /a-faturar?origem=rac\|multa\|os\|cobranca` | Pendentes de faturamento |
| `GET /composicao/:origem/:id` | Composição (cobrado, descontos, abatimentos, substituições) |
| `POST /lote` | `{ itens[{origem,id}], agrupar, emitir, entity_id, issue_date, due_date }` |
| `GET/POST /rascunhos` · `POST /rascunhos/origem/:origem/:id` | Listar/criar rascunho |
| `GET/PUT /rascunhos/:id` · `POST …/desconto` · `…/itens/:itemId/remover` · `…/descartar` · `…/emitir` | Rascunho |
| `POST /rascunhos/:id/medicao` · `…/medicao/aprovar` · `…/medicao/reprovar` · `GET …/medicao/imprimir` | Medição |
| `GET/PUT /parametros/empresa` · `GET/PUT /parametros/clientes` · `GET /parametros/clientes/:doc` | Parâmetros |
| `GET/POST /feriados` · `POST /feriados/:id/arquivar` · `GET /dia-util?data=` | Feriados e dia útil |
| `GET /inadimplentes` · `GET /inadimplencia/:doc` · `POST /inadimplencia/desbloquear` · `POST /inadimplencia/desbloqueios/:id/revogar` | Bloqueio (desbloqueio só admin) |
| `GET /os-a-preparar` · `GET/PUT /os/:id/faturamento` · `POST /os/:id/liberar` · `POST /os/:id/desfazer-liberacao` | OS |
| `GET/PUT /multas/:id/faturamento` · `POST /multas/:id/conta-pagar` · `GET /contas-pagar-multas` · `POST /contas-pagar-multas/:id/confirmar\|descartar` | Multas |
| `GET/POST /cobrancas-avulsas` · `POST /cobrancas-avulsas/:id/cancelar` | Avulsas |
| `POST /faturas/:id/consolidar\|desconsolidar` · `PUT /faturas/:id/fiscal` · `GET /exportar.csv` | Fatura |

O formulário de emitir aceita também (bloco "Mais opções"): `doc_type`, `meio`, `tipo_fatura`, `parcelas`, `intervalo_dias`, `regra_dia_util`, `forma`, `contrato_master`, `grupo`, `multa_rescisoria`, endereço do cliente e dados fiscais.

### Ainda não existe (168)
- Emissão de NFS-e (P-11), boleto/Pix nas parcelas (P-05), integração Vindi, numeração final LOCAVIA (P-04).
- Bloqueio de inadimplente ligado na emissão do contrato (a função existe; a ligação fica com contratos/167).
- "Alterar empresa" e "Substituir fatura" do LOCAVIA (cancelar e emitir de novo cobre o caso hoje); reautenticação de cartão.
- Cobrança substituída que já estava contabilizada: ajuste fica com o contador.

## Alterar empresa e substituir fatura (174)

Arquivos: `src/faturamento-174.js` (migração `174_b_fatura_substituicao`: tabelas `invoice_replacements` e
`invoice_entity_changes`, só acrescenta), `public/frente174.js`. Testes: `test/174-faturamento.test.js`.
Permissão nova **`faturamento.substituir`** (HUMAN_ONLY — o Lion nunca), sempre junto com `faturamento.emitir`.

- **Rascunho** (📝 Rascunhos e medições › "🏢 Alterar empresa"): troca o CNPJ emissor de um rascunho ainda não emitido, com
  motivo (≥ 5 letras). Medição já aprovada pelo cliente trava a troca. Fica em `invoice_entity_changes` e na auditoria
  (`faturamento.rascunho_empresa_alterada`).
- **Fatura emitida** não muda (número por CNPJ e conteúdo congelado). Por isso:
  - **🔁 Substituir fatura**: cancela a original com o motivo ("Substituição: …" — o número continua dela, nada é apagado) e
    emite a nova **na mesma transação**, vinculada, podendo corrigir emissão, vencimento, observações e a empresa. Os itens, o
    cliente, a placa, o contrato e as condições (tipo, meio, parcelas) são os mesmos.
  - **🏢 Alterar empresa**: a mesma substituição, obrigatoriamente para outro CNPJ (a nova pega o número da sequência dele).
  - Fatura vinda de rascunho: o rascunho é clonado (itens, travas das origens refeitas) e o clone é emitido.
  - Recusado: fatura cancelada, paga, com recibo/baixa ou já substituída.
  - O detalhe das duas faturas mostra "Emitida em substituição à nº X" / "Substituída pela nº Y"; `invoice_events`
    (`substituicao`) nas duas e auditoria `faturamento.fatura_substituida` / `faturamento.fatura_empresa_alterada`.

API (montada em `/api/faturamento`): `POST /rascunhos/:id/alterar-empresa` `{ entity_id, motivo }`, `GET /rascunhos/:id/trocas-empresa`,
`POST /faturas/:id/substituir` `{ motivo, entity_id?, issue_date?, due_date?, notes? }`, `POST /faturas/:id/alterar-empresa`
`{ entity_id, motivo }`, `GET /faturas/:id/substituicoes`.

Pendências: ~~fatura de rascunho vindo do Fleet Master continua apontando para a original~~ **resolvido na frente 175**
(veja abaixo); nota fiscal já registrada na original precisa ser tratada (cancelada/substituída) no
emissor fiscal externo — o SAL só registra.

## Fatura do contrato master substituída (175, P-174a)

Arquivos: `src/fleet-master/substituicao-175.js` (migração `175_a_fleet_fatura_substituida`: tabela `fm_billing_invoices`, só
acrescenta), gancho `invoiceReplaceHooks` em `src/faturamento-174.js`, `public/frente175.js`, `public/fleet-master.js`.
Testes: `test/175-fatura-master.test.js`.

- Substituir (ou alterar a empresa de) uma fatura emitida pelo Contrato Master — aprovada no master ou enviada ao Faturamento
  pela 171 — faz a **nova herdar o vínculo** na mesma transação: `fm_billings.invoice_id` passa para a nova; o ciclo, os
  contratinhos (`fm_billing_contracts`) e a medição (dos mesmos contratinhos) continuam os mesmos — nada é refeito nem renovado
  de novo. Substituição em cadeia segue até a vigente.
- Histórico preservado em `fm_billing_invoices` (original "substituída", com a nova, o motivo, quem e quando; nova "vigente"),
  em `fm_history` do master e na auditoria `fleet.fatura_substituida`. A original continua existindo (cancelada).
- O detalhe da fatura no 🧾 Faturamento mostra o cartão "🚚 Contrato master" (vigente ou substituída, contratinhos, medições);
  o master mostra a fatura vigente e as substituídas (aba Faturas e detalhe do rascunho).
- Só pessoa com `faturamento.emitir` + `faturamento.substituir` (HUMAN_ONLY): o gancho só roda dentro de `replaceInvoice`, que
  recusa o Lion e as rotinas (teste).
- A migração corrige as substituições feitas antes da 175 (segue `invoice_replacements` até a vigente), sem apagar nada, e
  registra no histórico do master.

API: `GET /api/fleet-master/fatura-faturamento/:invoiceId/vinculo` (`faturamento.ver` ou `fleet.ver`; escopo de unidade do master).

