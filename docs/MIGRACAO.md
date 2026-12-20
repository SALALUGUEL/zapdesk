# Migração de dados (M25) — importador genérico de planilhas

Migração **118_migracao** · código `src/migracao.js` · tela `public/migracao.js` (botão **📥 Migração**, grupo Gestão)
· rotas `/api/migracao/*` · testes `test/migracao-importador.test.js`.

Ferramenta para trazer os dados de outro sistema (ex.: LOCAVIA) para a SAL **sem conhecer de antemão o layout**
da exportação. Recebe qualquer planilha **XLSX** ou **CSV** (separador `;`, `,` ou tab; UTF-8 ou Latin-1).
Planilha `.xls` (Excel antigo) é recusada com a orientação de salvar como `.xlsx`/`.csv`.

> **Faça primeiro numa BASE DE TESTE (cópia do banco), nunca direto em produção.** Só depois de conferir a
> simulação, a importação e a conferência na cópia, repita em produção na data do corte (fase 6), com
> autorização do dono. O sistema antigo continua funcionando até lá.

## Quem pode

| Permissão | O que libera |
|---|---|
| `migracao.ver` | ver lotes, relatório por linha (tela e CSV), histórico importado, numeração e conferência |
| `migracao.importar` | carregar planilha, mapear, simular, **importar**, **desfazer** e informar a numeração |

As duas são **HUMAN_ONLY** (o Lion/IA nunca importa nada; não há ferramenta do Lion aqui). Funcionário restrito
às suas unidades recebe 403 (a migração vale para a empresa inteira). A **numeração** exige também ser
**administrador** (reaproveita as regras do Contratos e do Faturamento). Tudo isolado por empresa (`company_id`).

## Passo a passo

1. **Carregar** — escolha o que o arquivo contém e envie. Um arquivo por entidade. O sistema acha a linha de
   títulos (primeira linha com 2+ colunas nas 15 primeiras), guarda as linhas no lote e sugere o mapeamento:
   primeiro um **mapeamento salvo** com os mesmos títulos; senão, pelos nomes comuns (Nome, CPF, Placa…).
   Limite: 25 MB e 20.000 linhas por lote. Se o mesmo arquivo já foi importado, aparece um aviso.
2. **Mapear** — para cada coluna, escolha o campo da SAL (`*` = obrigatório). Coluna **sem par** vai para a
   **observação** do registro criado ("Colunas sem campo na SAL — Coluna: valor | …"): nada é descartado em
   silêncio. Dá para **salvar o mapeamento** com um nome e reaproveitar nos próximos lotes.
3. **Simular (obrigatório)** — roda a importação de verdade dentro de uma transação e **desfaz tudo no fim**:
   nada é gravado, só o relatório. Cada linha sai como:
   - **importaria** (com aviso, quando há colunas sem par ou contato já ligado a outro cadastro);
   - **recusada** e por quê: CPF/CNPJ inválido, placa inválida, data inválida, valor inválido, campo obrigatório
     vazio, cliente/carro inexistente na SAL, CNPJ do emitente não cadastrado, situação não reconhecida, título
     pago sem data, linha **repetida no próprio arquivo**…;
   - **duplicada** de registro que já existe na SAL.
   O relatório completo baixa em CSV (abre no Excel).
4. **Importar** — botão "Importar de verdade", digitando **IMPORTAR**. Grava só as linhas "importaria", tudo numa
   transação, com o **id do lote** em cada registro (`migr_batch_id`). Se a base mudou desde a simulação (o
   resultado não bate), **nada é gravado** e o sistema pede nova simulação. Mudar o mapeamento também exige
   simular de novo.
5. **Desfazer** — apaga **só o que o lote criou**, em transação, com motivo, **enquanto nada foi alterado depois**:
   bloqueia se algum registro do lote foi editado (data de alteração diferente da importação), se outro registro
   aponta para ele (ex.: contrato de outro lote ou reserva para o cliente; multa ou serviço no carro; baixa no
   caixa da conta) ou se já foi apagado/unido. A tela mostra o motivo do bloqueio.

**Ordem recomendada:** clientes → veículos → contratos → faturas → recibos → contas a receber/pagar → multas →
manutenções (contratos, faturas, contas a receber e multas procuram o cliente e o carro já importados, pelo CPF/CNPJ
e pela placa).

## Para onde vai cada entidade

| Entidade | Destino na SAL | Duplicado quando | Observações |
|---|---|---|---|
| Clientes (PF/PJ) | CRM (`customers`, estágio "cliente", origem `migracao`) | mesmo CPF/CNPJ | tipo pelo campo ou pelo tamanho do documento; telefone/e-mail já ligado a outro cadastro: importa e avisa para "Unir cadastros" |
| Veículos | Frota (`fleet_vehicles`) | mesma placa | chassi repetido em outra placa = recusada; unidade ligada pelo nome, se existir |
| Contratos (abertos/encerrados) | **histórico** (`migr_legacy_docs`, tipo contrato) | mesmo número (ou contrato da SAL com esse número) | cliente obrigatório e existente; carro, se informado, existente |
| Faturas | **histórico** (tipo fatura, por CNPJ) | mesmo número no mesmo CNPJ | situação aberta/paga/cancelada; paga exige data |
| Recibos | **histórico** (tipo recibo, por CNPJ) | mesmo número no mesmo CNPJ | pagador = cliente importado ou nome |
| Contas a receber | Financeiro (`fin_entries`, cliente) | mesmo cliente, valor, vencimento e referência (ou descrição) | cliente obrigatório e existente; **não aparece na Minha conta** (visible = 0) até a equipe liberar |
| Contas a pagar | Financeiro (`fin_entries`, fornecedor) | mesmo fornecedor, valor, vencimento e referência (ou descrição) | liga ao fornecedor do cadastro pelo CNPJ, se existir |
| Multas | Frota › Multas (`fleet_fines`) | mesma placa + AIT (ou data/hora/código) | carro obrigatório e existente; situação não reconhecida vai para a observação |
| Manutenções | Frota (`fleet_services`) | mesmo carro, data, tipo, km e custo | tipo pelo texto (revisão, óleo → preventiva, pneu…) |
| Reservas futuras (121) | Comercial: **pedido de reserva "Aguardando análise"** (`reservation_requests`, status `solicitada`) | mesmo cliente com pedido ativo no mesmo período | ver abaixo |

**Por que contratos, faturas e recibos viram histórico:** documento da SAL tem texto congelado, hash, reserva e
numeração própria; reemitir um documento de outro sistema seria inventar dados. O histórico fica consultável
(aba **Histórico importado**), entra na **conferência** e trava a **numeração** (não deixa voltar a número que
já existe no histórico). Os saldos em aberto entram pelas **contas a receber**.

Títulos pagos importados não geram movimentação no Caixa (são histórico); a conciliação bancária de períodos
antigos não é refeita.

**Reservas futuras (121):** cada linha vira um pedido de reserva pelo mesmo caminho do atendente (`createRequest`), com
a **cotação da tabela atual da SAL**. O pedido fica **Aguardando análise**: nunca é aprovado, confirmado nem cobrado
sozinho, e a vaga não é conferida na importação (a equipe confere ao analisar). Regras:
- cliente pelo CPF/CNPJ, já importado no CRM (obrigatório);
- data e **hora** de retirada e devolução (a hora pode vir junto da data ou numa coluna separada; sem hora, a linha é
  recusada), horário de Cuiabá; retirada que já passou é recusada (não é reserva futura);
- carro pelo **modelo** como cadastrado na Tabela de preços ("marca modelo" ou "modelo") ou pela **categoria**, só se ela
  tiver um único modelo ativo;
- **pacote de km** obrigatório (1, 100, 300, 1000 ou livre);
- o **valor combinado** e o **código** do sistema antigo vão para as observações do pedido, com o aviso "IMPORTADO DO
  SISTEMA ANTIGO — conferir vaga, preço e condições antes de aprovar". O histórico do pedido ganha o evento
  `importado_migracao` com o lote e a linha. A conferência compara a quantidade de pedidos (o valor antigo não é somado);
- precisa também da permissão `reservas.criar` (padrão de todo atendente);
- desfazer o lote apaga o pedido, as versões e o histórico dele, só enquanto ninguém mexeu no pedido nem ligou nada a
  ele (pagamento, contrato…).

## Continuação da numeração (aba Numeração)

- **Contratos** (padrão da SAL base/renovação: 3218/1, renovação 3218/2): informe o **último** número do sistema
  antigo; o próximo contrato novo será último + 1 (`3219/1`) e o modo passa a "número-base". Usa
  `saveNumbering` de `src/contracts/store.js` (que já recusa número usado na SAL) e recusa número menor que o
  maior do histórico importado. A numeração de contratos é **por empresa** (como no módulo Contratos).
- **Faturas e recibos por CNPJ**: informe a última fatura e o último recibo de cada CNPJ; próximo = último + 1.
  Usa `setNumbering` de `src/faturamento.js` (que recusa número já usado na SAL) e recusa número menor que o
  maior do histórico daquele CNPJ.
- Auditoria: `migracao.numeracao_contrato` / `migracao.numeracao_cnpj` (além das auditorias originais
  `contrato.numeracao` / `faturamento.numeracao`).

## Conferência lado a lado (aba Conferência — fase 5)

Por **entidade** e por **CNPJ** (contratos, faturas, recibos e contas com CNPJ do emitente): linhas do arquivo,
linhas válidas, recusadas, duplicadas e **soma dos valores** do arquivo × **registros que existem hoje na SAL**
com o id do lote e a soma deles, com a diferença. Registro apagado depois aparece como diferença. Também mostra
totais atuais da SAL (clientes, veículos, contratos abertos do histórico, a receber e a pagar em aberto) para
comparar com os totais do sistema antigo.

## Rotas

`GET /api/migracao/meta` · `GET|POST /lotes` (multipart: `entity`, `file`, `notes`) · `GET /lotes/:id` ·
`GET /lotes/:id/linhas?resultado=&limite=&inicio=` · `GET /lotes/:id/relatorio.csv` ·
`PUT /lotes/:id/mapeamento` (`{ mapping: [campo por coluna], save_as }`) · `POST /lotes/:id/mapeamento/:mid` ·
`POST /lotes/:id/simular` · `POST /lotes/:id/importar` (`{ confirmacao: 'IMPORTAR' }`) ·
`GET|POST /lotes/:id/desfazer` (`{ motivo }`) · `GET /mapeamentos` · `GET /numeracao` ·
`PUT /numeracao/contrato` (`{ ultimo }`) · `PUT /numeracao/cnpj/:entityId` (`{ ultima_fatura, ultimo_recibo }`) ·
`GET /conferencia` · `GET /historico?tipo=&q=`.

## Banco (118_migracao — só adiciona)

`migr_batches` (lote: entidade, arquivo, hash, títulos, mapeamento, situação, resumo, quem/quando simulou,
importou e desfez), `migr_rows` (cada linha da planilha, resultado, motivo e o registro criado),
`migr_mappings` (mapeamentos salvos por entidade), `migr_legacy_docs` (histórico de contratos/faturas/recibos) e a
coluna `migr_batch_id` em `customers`, `fleet_vehicles`, `fin_entries`, `fleet_fines`, `fleet_services` e (121_migracao_reservas) `reservation_requests`.

Auditoria: `migracao.lote_carregado`, `migracao.mapeamento`, `migracao.mapeamento_salvo`, `migracao.simulacao`,
`migracao.importacao`, `migracao.desfeito`, `migracao.numeracao_contrato`, `migracao.numeracao_cnpj`.

## Dados pessoais

As linhas das planilhas ficam no banco da empresa (`migr_rows`) para o relatório e a conferência; **nunca vão para
o repositório**. Os testes usam só dados fictícios (CPFs gerados, placas TST…).

## O que ainda depende de terceiros

- Formato real da exportação do sistema antigo (aguardando o suporte): quando chegar, basta mapear as colunas
  (e salvar o mapeamento). Se vier banco de dados ou API em vez de planilha, converter para planilha primeiro.
- Anexos (CNH, contratos assinados, fotos de vistoria) — dependem de download em lote pelo sistema antigo; a
  importação de arquivos não está nesta ferramenta.
- Últimos números de contrato e de fatura/recibo por CNPJ — informados pelo dono/suporte.

## Aparência e avisos (frente 136)
- Tela no padrão visual da SAL (docs/UX-PADRAO.md e public/css/pessoas.css): indicadores em cartões, filtros em
  linha, tabelas com cabeçalho e linhas alternadas (rolam dentro da própria caixa no celular), etiquetas de situação
  com as cores do padrão (legíveis no modo escuro) e alvos de toque de pelo menos 40 px no celular.
- Confirmações, motivos e justificativas usam a janela padrão do sistema (dsConfirm/dsPrompt) e os avisos aparecem
  no canto da tela (dsToast); mensagens longas que precisam ser lidas abrem numa janela com "Entendi".
  Cancelar a janela não faz nada. As regras e o que cada botão faz continuam os mesmos.
