# 🏛️ Licitações e contratos públicos

Botão **Licitações** na barra lateral. Aparece para quem tem a permissão (Ajustes › Usuários › coluna **Licitações**); administradores sempre veem.

## Abas

- **⚠️ Pendências**: resumo (licitações em andamento, sessões em 7 dias, contratos vigentes, receita mensal, veículos em contrato, a receber, pagamento atrasado, certidões vencendo) e a lista do que precisa de atenção:
  - sessão/prazo de licitação em até 7 dias;
  - contrato terminando em até 90 dias (hora de pedir a prorrogação);
  - reajuste anual (data-base + 12 meses) em até 60 dias;
  - garantia contratual vencendo em até 30 dias;
  - notas fiscais com pagamento atrasado (vencimento = emissão + prazo do contrato, padrão 30 dias);
  - certidões vencendo em até 15 dias ou vencidas.
- **📑 Licitações**: órgão, modalidade, número, objeto, veículos, data da sessão, valor estimado, nosso lance, situação (prospecção → análise → proposta → disputa → habilitação → recurso → ganha/perdida/desistida/cancelada) e link do edital. Em uma licitação, **🏆 Ganhamos: criar o contrato** cria o contrato já com órgão, objeto, veículos e valor, e marca a licitação como ganha.
- **📄 Contratos**: vigência, valor mensal e total, veículos, garantia, empenho/ata, fiscal, prazo de pagamento.
  - **Notas fiscais e pagamentos**: lance a nota por competência (MM/AAAA); o sistema calcula o vencimento e marca o atraso; clique **recebido** quando o órgão pagar.
  - **Aditivos, reajustes e ocorrências**: aditivo de prazo muda o fim da vigência; aditivo de valor muda o valor total; reajuste muda o valor mensal e a data-base; apostilamento e ocorrência ficam só no histórico.
- **🗂️ Certidões**: CND federal, FGTS, CNDT, estadual, municipal, falência etc., com validade e o arquivo (PDF/imagem, guardado criptografado). Opcional: **de qual CNPJ** (vazio = vale para todos os CNPJs do grupo). Atestado de capacidade técnica pode ficar ligado ao contrato.
- **📅 Agenda**: num lugar só, por dia, as sessões e prazos das licitações em andamento (impugnação, esclarecimento, proposta, sessão, resultado, recurso, contrarrazões), fim de vigência, aniversário da data-base (reajuste) e garantia dos contratos, vencimento das notas em aberto e das certidões. **📥 Baixar agenda (.ics)** gera o arquivo para importar no Google Agenda/Outlook (sessão com hora vira evento de 1 h no horário de Cuiabá).
- **🔎 PNCP**: busca na **API pública de consulta do PNCP** (sem login nem credencial) as contratações com **proposta em aberto** na UF (padrão MT), filtrando o objeto por palavras (vazio = veículo, automóvel, caminhonete, pick-up, frota, utilitário, ônibus, van). Lê no máximo 6 páginas de 50. **Importar** relê a contratação no portal e cria a licitação em **Prospecção** (órgão e unidade, modalidade, número, processo, objeto, valor estimado, link, prazo da proposta = encerramento informado no PNCP); importar de novo não duplica. Só lê, só quando a pessoa clica; cada consulta vai para o log das integrações (`pncp`). ComprasNet/Compras.gov.br, BLL, Licitanet etc. pedem cadastro: ficam como pendência.

## SAL TENDER (migração 095)

### Na licitação

- **Campos novos**: prazo de esclarecimento, data do resultado/ata, prazo do recurso, prazo das contrarrazões, **CNPJ que participa** (empresas do grupo) e **duração do contrato em meses**. Os prazos novos entram nas pendências (até 7 dias) e na agenda.
- **⏱️ Prazos sugeridos** (Lei 14.133/2021, planalto.gov.br): impugnação e esclarecimento até **3 dias úteis antes da abertura** (art. 164); recurso em **3 dias úteis** da intimação/lavratura da ata (art. 165, I) — a intenção de recorrer é manifestada na sessão (art. 165, §1º, I); contrarrazões no mesmo prazo, contado da intimação da interposição (art. 165, §4º); contagem com exclusão do dia do começo (art. 183). O sistema **só conta sábado e domingo** como não úteis (não conhece feriados nem o expediente de cada órgão): é sugestão, só grava quando a pessoa clica em "Usar a sugestão nos prazos vazios"; o edital prevalece.
- **✅ Habilitação**: checklist por licitação. **📋 Acrescentar a lista-base** traz os itens dos arts. 62 a 69 da Lei 14.133 (ato constitutivo, CNPJ, inscrições, Fazendas federal/estadual/municipal, FGTS, CNDT, declaração do art. 7º, XXXIII, da Constituição, balanço, falência, atestados) e já liga cada item ao documento mais novo do tipo — **sem copiar nada**: 🗂️ certidões desta tela e 🏢 documentos societários de **Empresas** (o arquivo continua lá, com a permissão de Empresas). Para cada item o sistema mostra: conferido, pendente, **vence antes da sessão**, vencido, documento arquivado/inexistente ou não se aplica. Pendências: documento vencido/vencendo antes da sessão (sempre que a sessão está marcada) e item não conferido com a sessão a até 7 dias. O edital define o que vale: acrescente, marque "não se aplica" ou remova.
- **🧮 Composição de preço**: a equipe lança os custos (o sistema **não sugere valor nenhum**): custo mensal por veículo, custo único por veículo (rateado nos meses), custo mensal do contrato (rateado pelos veículos), tributos (%) e margem (%). Cálculo: custo por veículo/mês = Σ mensais por veículo + Σ únicos ÷ meses + Σ do contrato ÷ veículos; **preço = custo ÷ (1 − tributos% − margem%)** (percentuais "por dentro", sobre o preço); mensal = preço × veículos; global = mensal × meses; e a diferença para o valor estimado. **Usar como nosso valor** grava o global em "Nosso valor" (auditado).

### No contrato

- **💰 Saldo**: valor total − notas lançadas = saldo contratual (e quantos meses de faturamento ainda cabem). Pendência quando sobra menos de 2 meses.
- **🧾 Empenhos**: nº da nota de empenho, tipo (ordinário, estimativo, global), data, valor e anulação; reforço = alterar o valor total. A nota fiscal pode indicar o empenho; saldo do empenho = valor − anulado − notas. Pendência quando o saldo dos empenhos fica abaixo de um mês de faturamento ("peça reforço").
- **📏 Medições mensais**: competência, veículos, veículos-dia à disposição, valor bruto (vazio = pró-rata: mensal × veículos-dia ÷ (veículos do contrato × dias do mês) — confira a regra do seu contrato), glosa com motivo obrigatório. Fluxo: rascunho → enviada ao fiscal → **atestada** (com o nome de quem atestou) → **lançar nota** (valor líquido = bruto − glosa; pode indicar o empenho). Medição atestada não muda de valor; cancelada libera a competência. Contratos que usam medição recebem a pendência "medição do mês passado não lançada".
- **🏅 Atestados de capacidade técnica**: guardados como certidão do tipo atestado, ligados ao contrato (servem no checklist das próximas licitações). Pendência em contrato vigente com mais de 1 ano sem atestado.

O painel do gestor mostra **Licitações: pendências** e **Órgãos públicos: pagamento atrasado**.

## Permissões

- `licitacoes.ver` / `licitacoes.editar`: só pessoas (estão em HUMAN_ONLY: o Lion/IA nunca vê nem altera). O botão "Licitações" na tabela de usuários concede as duas. Quem só vê consulta agenda, checklist, composição e busca no PNCP, mas não altera nem importa.
- Auditoria: situação da licitação, itens do checklist, lista-base, preço aplicado, importação do PNCP, empenhos, medições (cada mudança de situação) e nota gerada da medição.

## Código e testes

`src/licitacoes/store.js` (tabelas, migrações 034 e 095), `src/licitacoes/tender.js` (prazos, agenda, habilitação, composição, empenhos, medições), `src/licitacoes/pncp.js` (API pública do PNCP, fetch injetável), `src/licitacoes/routes.js`; tela em `public/app.js` e `public/licitacoes-tender.js`. Testes: `test/licitacoes.test.js` e `test/tender-licitacoes.test.js` (sem rede).

## API

`/api/licitacoes`: `GET /calendario?dias=60` (ou `de`/`ate`), `GET /calendario.ics`; `GET /licitacoes/:id/prazos-sugeridos[?interposicao=]`; `GET|POST /licitacoes/:id/habilitacao`, `POST /licitacoes/:id/habilitacao/padrao`, `PUT|DELETE /habilitacao/:id`; `GET|POST /licitacoes/:id/composicao`, `POST /licitacoes/:id/composicao/aplicar`, `PUT|DELETE /composicao/:id`; `POST /contratos/:id/empenhos`, `PUT /empenhos/:id`; `POST /contratos/:id/medicoes`, `PUT /medicoes/:id`, `POST /medicoes/:id/nota`; `GET /pncp/buscar?uf=MT&q=`, `POST /pncp/importar {pncp_id}`. Leitura exige `licitacoes.ver`; o resto, `licitacoes.editar`.

Mais: `GET /meta`, `/resumo`, `/pendencias`; `GET|POST /licitacoes`, `GET|PUT /licitacoes/:id`; `GET|POST /contratos`, `GET|PUT /contratos/:id`, `POST /contratos/:id/eventos`, `POST /contratos/:id/notas`, `PUT /notas/:id`; `GET|POST /certidoes`, `PUT /certidoes/:id`, `GET /certidoes/:id/arquivo`.

## Ligações entre módulos (107)

Ver [LIGACOES.md](LIGACOES.md): carros do contrato público, nota → fatura, requisição da OS, pneus pelo Compras, conta a receber da venda do carro e defesa/recurso de multa com modelo do Jurídico.
## Prazos sugeridos com feriados (opção, 108)

Com `horas_uteis_licitacoes_sugestao` ligada, `GET /api/licitacoes/licitacoes/:id/prazos-sugeridos` devolve também `suggested_feriados`, contando como não úteis os feriados do calendário de horas úteis da empresa. A sugestão de sempre (só fins de semana) não muda; o edital e o calendário do órgão prevalecem. Ver `docs/HORAS-UTEIS.md`.

## Órgão ligado a um cliente PJ do CRM (migração 143)

- `gov_bids.customer_id` e `gov_contracts.customer_id` (migração `143_licitacao_orgao_cliente`, só acrescenta colunas e índices).
  O texto livre **Órgão** continua obrigatório e é o que aparece quando não há cliente ligado (fallback).
- No formulário da licitação e do contrato, "🔗 Órgão já cadastrado no CRM?" procura no cadastro central
  (`GET /api/licitacoes/orgaos?q=` — nome, fantasia ou CNPJ; só clientes **PJ** ativos da empresa; exige `licitacoes.editar`).
  Escolher grava `customer_id` e preenche o texto; "Desligar" manda `customer_id: ''` e o texto fica como estava.
- Validação no servidor: cliente de outra empresa → 404; PF → `CLIENTE_NAO_PJ`; anonimizado → `CLIENTE_ANONIMIZADO`.
  Ao criar com o texto vazio, o nome do cadastro vira o órgão; ao alterar sem mandar o texto, o texto antigo fica.
- O contrato criado a partir da licitação ganha herda o cliente. Auditoria: `licitacao.criada`/`contrato_publico.criado`
  levam `cliente`; trocar ou desligar grava `licitacao.orgao_cliente` / `contrato_publico.orgao_cliente` (de → para).
- A ficha do cliente PJ (📇 CRM, aba 🚗 Comercial) mostra o bloco **🏛️ Licitações e contratos públicos**
  (`GET /api/licitacoes/por-cliente/:id`, exige `licitacoes.ver`; quem não vê Licitações não recebe o bloco).
- Lista de licitações: selo de situação (`dsBadge`) e faixa de indicadores (na lista, sessões em 7 dias, prazo vencendo,
  ganhas, somas do estimado e do nosso valor). Testes: `test/143-comercial-r2.test.js`.

## Gerar reserva a partir do contrato (146)

No contrato público **vigente**, o bloco **🚗 Pedido de reserva a partir do contrato** (só para quem tem `licitacoes.editar`, que é HUMAN_ONLY, e `reservas.criar`) cria um **pedido de reserva "Aguardando análise"** no 🛒 Comercial — nunca uma locação nem um contrato definitivo: aprovação, cobrança e saída do carro seguem o fluxo normal do Comercial (aprovação humana).

- **Cliente** = o órgão ligado ao cliente PJ do CRM (frente 143): nome, CNPJ, telefone e e-mail do cadastro, e `reservation_requests.customer_id`. Sem cliente ligado (ou anonimizado), a tela pede para ligar antes (botão 🔗 abre a edição do contrato) e o servidor responde 409 `SEM_CLIENTE`.
- **Referência ao contrato**: coluna nova `reservation_requests.gov_contract_id` (migração **146_reserva_contrato_publico**, só acrescenta) e a observação "Gerado do contrato público …". O bloco lista os pedidos já gerados (código, situação e período; clicar abre o pedido no Comercial).
- **A pessoa informa**: categoria e modelo (da Tabela de preços), pacote de quilometragem, data e hora de retirada e de devolução (dentro da vigência do contrato, horário de Cuiabá), unidade (obrigatória para funcionário restrito, só as suas) e observações. A cotação sai pela Tabela de preços; o preço contratado com o órgão é conferido pelo Comercial na análise (nenhum valor é inventado).
- **Quem pode**: só pessoas; o Lion não usa (não há ferramenta nem rota para ele). Outra empresa: 404. Restrito vê só os pedidos das suas unidades.
- **Auditoria**: `contrato_publico.reserva_gerada` (contrato, pedido, cliente, modelo, período, unidade), além do `reserva.criado` do pedido.
- **API**: `GET /api/licitacoes/contratos/:id/reserva` (cliente ligado, modelos, pacotes, unidades, pedidos gerados, motivo do bloqueio) e `POST /api/licitacoes/contratos/:id/reserva`. Código: `src/licitacoes/reserva.js`; tela em `public/licitacoes-tender.js` (`window.lcReserva`).
