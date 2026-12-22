# CRM — Ficha 360º, Segmentos e Relacionamento

O CRM (📇 Clientes) é o cadastro único de clientes PF/PJ, com funil, lembretes, condutores, documentos (LION DOCS, ver `docs/LION-DOCS.md`) e LGPD. Este documento cobre duas partes: a **ficha 360º** e os **segmentos** (filtros salvos usados como público de um Disparo).

Código: `src/crm/c360.js`, `src/crm/segmentos.js`, rotas em `src/crm/routes.js`, tela em `public/crm360.js`. Migração `069_crm_360_segmentos` (só cria a tabela `crm_segments`). Testes: `test/crm-360.test.js` e `test/crm-segmentos.test.js`.

## 1. Ficha 360º

Na ficha do cliente, a seção **🔭 Visão 360º** (botão "Abrir") junta numa tela só:

- **Resumo:** origem, número de reservas e contratos, saldo em aberto (e quanto está vencido), multas e nota média do atendimento.
- **Conversas** (WhatsApp e chat do site), com link para abrir a conversa.
- **Reservas** (código, valor, situação, categoria, período), com link para o pedido.
- **Contratos** (número, valor, situação).
- **Faturas e recibos** (saldo de cada fatura = total − recibos emitidos) e **cobranças avulsas do Financeiro**. A cobrança que nasceu de uma fatura não conta duas vezes.
- **Multas** atribuídas ao cliente (pelo cadastro ou pelo CPF/CNPJ).
- **Solicitações do site**.
- **Tarefas** ligadas ao cliente (pelo CPF/CNPJ ou nome do vínculo "Cliente"), aos contratos ou às reservas dele.
- **Avaliações:** notas do atendimento (pesquisa de satisfação) e convites para avaliar no Google.
- **Origem e cupons (109):** a origem traz também `utm_source`/`utm_medium`/`utm_campaign`; o bloco lista os cupons usados pelo cliente e nas reservas dele (até 30), com situação e desconto, e cada uso entra na linha do tempo (🎟️). Mesma permissão da origem.
- **Linha do tempo única**, do mais novo ao mais antigo, com os eventos de todos os blocos que a pessoa pode ver (e as notas do CRM).

API: `GET /api/crm/customers/:id/360` (exige login e "CRM: ver").

### Quem vê cada bloco

Cada bloco só vem da API se a pessoa tiver a permissão do módulo. Os que faltam aparecem na tela como "Sem permissão para ver: …" e não entram na linha do tempo.

| Bloco | Permissão |
|---|---|
| Dados do cliente, notas, conversas, avaliações | `crm.ver` |
| Origem (Marketing) | `marketing.ver` ou `marketing.gerenciar` |
| Reservas | `reservas.ver` |
| Contratos | `contratos.ver` |
| Faturas, recibos e saldo | `faturamento.ver` (cobranças avulsas do Financeiro: `financeiro.ver`) |
| Multas | `frota.ver` (funcionário restrito às suas unidades só vê multas dos carros das unidades dele) |
| Solicitações do site | `solicitacoes.ver` |
| Tarefas | qualquer pessoa da equipe, com a visibilidade normal das tarefas (admin vê todas; os demais, as suas, as do seu setor e as sem setor) |

Regras:

- Tudo é filtrado pela empresa de quem pede (`company_id`). Cliente de outra empresa responde "Cliente não encontrado".
- As conversas do WhatsApp e do chat do site pertencem à empresa 1 (como no Marketing e no portal): nas demais empresas o bloco vem vazio.
- Só leitura: abrir a ficha não altera nada e não grava nada no console nem na auditoria. O Lion não usa a ficha 360º.

## 2. Segmentos

Aba **🎯 Segmentos** no CRM. Um segmento é um conjunto de filtros salvo com um nome. Ele é **recalculado na hora** sempre que é usado (contagem, lista, CSV, disparo): nada fica congelado.

### Filtros

| Filtro | Como funciona | Permissão extra |
|---|---|---|
| Tipo | PF ou PJ | — |
| Situação | Lead, Cliente ou Inativo | — |
| Cidade | sem diferenciar maiúsculas e acentos ("cuiaba" = "Cuiabá") | — |
| UF | sigla | — |
| Origem | canal registrado no Marketing (primeiro toque; a marcação manual vale mais), ou "Sem origem registrada" | `marketing.ver`/`marketing.gerenciar` |
| Campanha | campanha do Marketing | `marketing.ver`/`marketing.gerenciar` |
| Contrato ativo | contrato não cancelado cuja devolução da reserva ainda não passou (ou sem data), ou saída de locação aberta na Frota | `contratos.ver` |
| Última locação há mais de N dias | data da última locação = início da reserva confirmada ou contratada, emissão do contrato ou saída na Frota. Quem nunca alugou **não** entra | `reservas.ver` |
| Faturas em atraso | fatura emitida vencida, ou cobrança avulsa do Financeiro vencida em aberto | `faturamento.ver` |
| Categoria já alugada | categoria de reserva confirmada ou com contrato | `reservas.ver` |
| Aceita receber mensagens | autorizou marketing no cadastro **e** não respondeu SAIR **e** tem WhatsApp | — |

Clientes anonimizados (LGPD) nunca entram.

### Contagem, lista e CSV

- **Contagem prévia** enquanto os filtros são escolhidos: total, com WhatsApp, **podem receber disparo** (têm conversa no WhatsApp e não responderam SAIR), quantos responderam SAIR e quantos não autorizaram marketing.
- **Lista** (até 2.000 linhas na tela) com a situação de mensagens de cada cliente.
- **CSV** (separador `;`, com BOM para o Excel) com id, tipo, nome, fantasia, CPF/CNPJ, WhatsApp, e-mail, cidade, UF, situação, autorização de marketing, SAIR, conversa e se pode receber disparo. Exige `crm.ver` **e** `relatorios.ver`.

### Permissões e auditoria

- Ver, contar e listar: `crm.ver`. Salvar, editar, arquivar e reativar: `crm.editar`. Só pessoas (o Lion não usa).
- Filtros de outros módulos exigem a permissão daquele módulo (tabela acima), também para abrir um segmento salvo por outra pessoa.
- `audit()` em: `crm.segmento_salvo`, `crm.segmento_arquivado`, `crm.segmento_reativado`, `crm.segmento_exportado` e `crm.segmento_usado_disparo`. O detalhe guarda nome do segmento, os nomes dos filtros e a contagem — nunca dados de clientes.
- Arquivar não apaga (o segmento fica guardado e pode ser reativado). Segmento arquivado não pode ser usado em disparo e, se já estava num disparo agendado, não alcança ninguém.

API (todas sob `/api/crm`):

| Rota | O quê |
|---|---|
| `GET /segmentos/meta` | opções dos filtros (cidades, UFs, canais, campanhas, categorias) e o que a pessoa pode usar |
| `GET /segmentos?all=1` | segmentos (com `all`, inclui os arquivados) |
| `POST /segmentos/previa` | `{ filters }` → contadores e amostra (não salva) |
| `POST /segmentos` · `PUT /segmentos/:id` | salvar / editar (`{ name, description, filters, active }`) |
| `GET /segmentos/:id/clientes` | lista recalculada |
| `GET /segmentos/:id/clientes.csv` | CSV |

## 3. Segmento como público de um Disparo

Na tela **📣 Disparos**, em "Quem recebe", há a opção **"Só um segmento do CRM"**. Na lista de um segmento, o botão **📣 Usar em um disparo** abre um disparo novo já com o segmento marcado.

- O segmento **só alimenta a lista de destinatários** do fluxo atual de `src/broadcast.js`. O disparo continua sendo criado, revisado e **confirmado por um administrador**, com as mesmas travas (horário, intervalos aleatórios, lotes com pausa, limite por dia, rodapé "responda SAIR", pausa automática por falhas/recusas).
- Nada é enviado sozinho: salvar, contar, exportar ou escolher um segmento não cria disparo nem manda mensagem. A lista é montada só quando chega a hora marcada do disparo e cada envio ainda espera o WhatsApp conectado.
- Quem respondeu **SAIR** (com ou sem o 9 da frente) nunca entra, com qualquer filtro, e o motor confere de novo antes de cada envio. Números da própria equipe também ficam de fora, como em qualquer disparo.
- Como os demais públicos, só alcança quem **já tem conversa** no WhatsApp.
- Só administradores (a mesma regra dos Disparos). O segmento precisa ser da empresa do administrador e estar ativo. Ao agendar ou editar o disparo, fica na auditoria `crm.segmento_usado_disparo` com o número do disparo.

## 4. Relacionamento (migração 092) — `src/crm/relacionamento.js`, `public/crm-relacionamento.js`

Na ficha do cliente aparece o bloco **🤝 Relacionamento** e, no CRM, a aba **🤝 Relacionamento** (Restrições, NPS, Possíveis duplicados, Mesclagens e, para o administrador, Configurar). Classificação e restrição são **avisos internos**: nada no sistema nega, bloqueia ou muda preço sozinho por causa delas. Quem decide atender é sempre uma pessoa.

### Classificação interna (score 0–100)
- Calculada na hora, na empresa de quem pede, dentro da janela configurada (padrão sugerido: 24 meses). A ficha mostra a **conta inteira**: pontuação inicial, cada critério, quantas ocorrências, pontos de cada uma e total.
- Critérios: fatura paga depois do vencimento (−), fatura/cobrança vencida em aberto hoje (−), multa atribuída ao cliente (exceto cancelada) (−), sinistro/avaria ligado ao cliente (exceto cancelado) (−), locação concluída — contrato aceito ou assinado (+, até um limite).
- **Os pontos são uma sugestão inicial** (base 100; −5, −15, −3, −10; +2 por locação até +20; faixas A ≥ 90 Excelente, B ≥ 70 Bom, C ≥ 50 Atenção, D < 50 Crítico). A SAL deve revisar e salvar os seus em Configurar (só administrador; fica no audit `crm.classificacao_configurada`). Enquanto não salvar, a tela avisa "pontos da sugestão inicial".
- Cliente sem nenhuma ocorrência aparece como "Sem histórico".
- Só contagens: a classificação não mostra valores em R$.

### Restrição interna (com aprovação humana)
- **Propor** (`crm.editar`): categoria (inadimplência, avaria/sinistro, multas, documentação, conduta, outro) e motivo com fatos (mín. 10 caracteres). Não pode haver duas da mesma categoria propostas/ativas para o mesmo cliente.
- **Aprovar ou recusar** (permissão nova `crm.restricao.aprovar`, só pessoas — está em `HUMAN_ONLY`): quem propôs **não decide a própria proposta**; recusa exige motivo.
- **Encerrar** (mesma permissão): exige motivo (ex.: dívida quitada).
- Restrição ativa aparece em vermelho na ficha do cliente. Para outros módulos (reservas, contratos, balcão) existe `restrictionAlert(cid, { customerId, doc })`, que só devolve o aviso e nunca bloqueia.
- Audit: `crm.restricao_proposta`, `crm.restricao_aprovada`, `crm.restricao_recusada`, `crm.restricao_encerrada`.
- LGPD: restrições e respostas de NPS entram no relatório do titular (art. 18); ao anonimizar o cliente, o motivo e as observações viram "[apagado na anonimização (LGPD)]" e o comentário do NPS é apagado.

### NPS pós-locação
- Nota de 0 a 10 (uma por contrato). O cliente responde na **Minha conta** do site (contratos aceitos/assinados depois da devolução) ou a equipe registra (ex.: por telefone; `crm.editar`).
- Relatório do período: promotores (9–10), neutros (7–8), detratores (0–6) e NPS = % promotores − % detratores.
- O convite automático por WhatsApp é do Marketing (⭐ NPS automático, 098). Desde a 109 o cliente também pode responder a nota na própria conversa (canal `whatsapp`; regras em `docs/MARKETING.md`).

### Fidelidade
- Níveis por número de locações concluídas, com benefício em **texto**. Não existe nível nem benefício padrão: sem níveis cadastrados pelo administrador, o programa fica desligado. Nenhum desconto é aplicado automaticamente.
- O nível aparece na ficha e na Minha conta do cliente.

### Duplicados e mesclagens
- **Possíveis duplicados** da empresa inteira: mesmo telefone (últimos 10 dígitos), mesmo e-mail ou mesmo nome sem acento (nome igual com CPF/CNPJ diferentes não conta). Escolhe-se o principal e une-se os outros.
- **Unir cadastros** (`POST /api/crm/customers/:id/merge`) agora transfere **todos** os registros ligados (reservas, contratos, faturas, cobranças, saídas da frota, multas, sinistros, pedágios, assistência, jurídico, origem/cupons do Marketing, solicitações do site, perfis do portal, e-mails, manutenção, carros do proprietário, restrições e NPS — lista em `CUSTOMER_REFS`), recusa cadastros com CPF/CNPJ diferentes e anonimizados, e grava em `crm_merges` a cópia completa do cadastro que deixou de existir e quantos registros de cada tabela foram transferidos.

### Rotas (`/api/crm`)
| Método | Rota | Quem |
|---|---|---|
| GET | `/relacionamento/meta` | crm.ver |
| PUT | `/relacionamento/classificacao` · `/relacionamento/fidelidade` | administrador |
| GET | `/relacionamento/restricoes?status=` | crm.ver |
| POST | `/customers/:id/restricoes` | crm.editar |
| POST | `/relacionamento/restricoes/:id/decidir` (`approve`, `note`) · `/relacionamento/restricoes/:id/encerrar` (`reason`) | crm.restricao.aprovar |
| GET | `/relacionamento/nps?de=&ate=` | crm.ver |
| POST | `/customers/:id/nps` (`score`, `comment`, `contract_id`) | crm.editar |
| GET | `/relacionamento/duplicados` · `/relacionamento/mesclagens` | crm.ver |
| GET | `/customers/:id/relacionamento` · `/customers/:id/classificacao` | crm.ver |

Dados: `crm_settings`, `crm_restrictions`, `crm_nps`, `crm_merges`. Testes: `test/crm-relacionamento.test.js`.

## 5. Apresentação da ficha e das telas (frente 135)

Só apresentação e uso; nenhuma regra mudou. Código: `public/comercial-ux.js`, estilos em `public/css/comercial.css`
(sobre o padrão `docs/UX-PADRAO.md`), chamada `window.cxFichaAbas?.(d)` no fim de `openCrmDetail` (`public/app.js`).

- **Ficha do cliente em abas:** cabeçalho com iniciais, nome, situação e as ações (Editar, Conversa, Cotar, Criar tarefa,
  Relatório LGPD, Anonimizar); faixa de indicadores (reservas, contratos, em aberto/vencido, multas, nota média) vinda da
  visão 360º, que agora carrega sozinha; abas **📋 Dados** (cadastro, contatos, documentos, portais, condutores),
  **🚗 Comercial** (oportunidades, reservas, contratos), **💰 Financeiro** (faturas, recibos, cobranças, multas),
  **💬 Atendimento** (e-mails, lembretes, histórico e notas, conversas, solicitações, tarefas, avaliações, linha do tempo)
  e **🤝 Relacionamento** (classificação, restrições, NPS, fidelidade, origem e cupons). Uma aba sem nenhum bloco some.
  Depois de salvar algo, a ficha recarrega na mesma aba.
- **Funil:** colunas tipo kanban com cor por etapa; no celular, uma coluna por tela, deslizando para o lado.
- **Lista, lembretes e funil:** estado vazio (`dsEmpty`) com ação e erro com "Tentar de novo" (`dsError`).
- **Diálogos:** unir cadastros, anonimizar (LGPD), motivo da perda, importar das conversas, restrições, NPS etc. usam
  `dsConfirm`/`dsPrompt` (e `cxPrompt`/`cxEscolher`, que desde a frente 143 só repassam para `dsPrompt`/`dsEscolher`)
  no lugar de `confirm()`/`prompt()`/`alert()` do navegador.
- **🦁 Comercial › Cotar — cadastro único:** o campo "🔎 Cliente já cadastrado?" procura no CRM (nome, CPF/CNPJ, telefone,
  e-mail; `GET /api/crm/customers?q=`) e preenche nome, WhatsApp, CPF/CNPJ e e-mail. O pedido continua sendo ligado ao
  cliente por `linkReservation` (telefone → CPF/CNPJ → e-mail), então escolher da busca reaproveita o cadastro existente
  em vez de criar outro. **Pedidos** ganhou a faixa de indicadores (na lista, aguardando decisão, aprovados, valor
  aprovado), com clique para filtrar.
- **Celular:** as tabelas dos módulos Comercial, Clientes, Solicitações, Licitações, Marketing, Disparos e Licenciados
  viram cartões (rótulo de cada coluna vindo do cabeçalho); tabelas de edição (várias caixas por linha) continuam rolando
  de lado. Toque mínimo de 40px, campos de 44px.

Testes: `test/135-ux-comercial.test.js`.

## 6. Funil com arrastar e soltar, indicadores e consentimento com evidência (frente 143)

- **Funil:** o cartão da oportunidade pode ser arrastado para outra coluna. Soltar só troca a etapa no seletor que já existe
  no cartão e dispara a mesma gravação de antes (`PUT /api/crm/opportunities/:id`, auditada como `crm.oportunidade_etapa`;
  "Perdido" continua pedindo o motivo). Alternativas acessíveis: o seletor de etapa (teclado), **Ctrl + ← / →** com o cartão
  em foco e, no celular (onde não há arrastar), o botão **↔️ Mover para…** (lista `dsEscolher`). Código: `cxFunil` em
  `public/comercial-ux.js`.
- **Desfazer (frente 146):** depois de mover a etapa no funil (arrastar, Mover para…, seletor ou teclado), o aviso mostra
  "De → Para" com o botão **↩️ Desfazer** por ~8 s. Desfazer volta a etapa anterior pela MESMA rota
  (`PUT /api/crm/opportunities/:id`, nova linha de auditoria `crm.oportunidade_etapa` e nota no histórico). Voltar para
  "Perdido" usa o motivo já gravado; desfazer "Ganho" não volta a situação do cliente (lead → cliente). Código:
  `cxFunilDesfazer` em `public/comercial-ux.js`, chamado por `bindOppSelects` (app.js) só depois de gravar.
- **Lista de clientes:** faixa de indicadores da lista carregada (total, uma por situação — clicar filtra —, empresas PJ,
  com negócio aberto).
- **Consentimento de marketing no formulário:** marcar ou desmarcar a caixa "Cliente autorizou receber promoções…" passa
  pela MESMA função da aba Consentimento do 📣 Marketing (`setConsent` de `src/marketing-crescimento.js`): grava o histórico
  em `mkt_consents` (concedido/revogado, fonte `equipe`, evidência, quem e quando), a nota LGPD e a auditoria
  `marketing.consentimento_concedido|revogado`. **Conceder exige a evidência** (campo "Como o cliente autorizou?", 8+ letras;
  sem ela o servidor responde `EVIDENCIA_OBRIGATORIA` e nada é salvo); retirar aceita evidência opcional. Salvar o formulário
  sem mexer na caixa não cria registro. Vale para `POST /api/crm/customers` e `PUT /api/crm/customers/:id`
  (campos `consent_marketing` e `consent_evidence`).
- **Órgão público:** cliente PJ pode ser ligado como órgão de licitação/contrato público; a ficha mostra o bloco
  🏛️ Licitações e contratos públicos (ver docs/LICITACOES.md).
- **Diálogos:** `cxPrompt`/`cxEscolher` agora só repassam para `dsPrompt`/`dsEscolher` (public/ds.js); as telas do
  Comercial (Cotar, pedido, contrato, Contratos, Tabela de preços), Solicitações, Licitações e Disparos em `public/app.js`
  usam `dsConfirm`/`dsPrompt`/`dsAlert`/`dsEscolher`/`dsToast` (renovação de contrato virou lista de escolha; chave de
  acompanhamento da solicitação aparece num `dsAlert` que precisa ser fechado).

Testes: `test/143-comercial-r2.test.js`.

## Cadastro completo de pessoas (169)

Paridade de campos com o LOCAVIA (manual 09 e 20). Código: `src/crm/pessoas-locavia.js`, migração `169_crm_pessoas` (só acrescenta). Tela: cartão "Cadastro completo, situação e crédito" na ficha do cliente e botão "🗂️ Tabelas e regras" na lista (`public/cadastros-169.js`).

- **Pessoa física e jurídica:** estrangeiro e passaporte, RG (órgão, emissão, validade), sexo, estado civil, nacionalidade, inscrição estadual e municipal, área de atuação, grupo econômico, tipo de assinatura, categorias (várias por cliente), vários endereços e vários contatos (com ativo/inativo).
- **Condutores:** além dos condutores do cliente, existe o condutor avulso (`crm_condutores`), sem cliente. Campos de CNH completos (registro, espelho, UF emissora, primeira habilitação, emissão, observações), filiação, documento, perfil, forma de contato preferida e condutor interno. Botões para gerar condutor a partir do cliente, cliente a partir do condutor e fornecedor a partir do cliente (o fornecedor nasce "em análise").
- **Tabelas auxiliares** (`crm_aux`): motivos de bloqueio, categorias do cliente, grupos econômicos, áreas de atuação, perfis do condutor e formas de contato.
- **Análise de crédito manual** (`crm_credit_analyses`): resultado, limite, validade e parecer. Só pessoas registram (`credito.analisar`, HUMAN_ONLY). Não há consulta automática a birô de crédito.

### Situação do cliente e bloqueio de inadimplente

**Decidido pelo dono em 21/12/2026:** inadimplente fica **bloqueado**. Não aprova reserva nem emite contrato. **Só o administrador desbloqueia**, com motivo, e isso fica na auditoria (`crm.cliente_desbloqueado`). A permissão `crm.desbloquear` é HUMAN_ONLY.

- Situações: não informada, liberado, em curso, em débito e bloqueado. O histórico fica em `crm_situacao_log`.
- **Em débito automático:** vale para todos os clientes por padrão (regra `crm_debito_auto` = ligada). Quem tem cobrança vencida há mais de 3 dias passa a "em débito". A verificação roda de hora em hora e também na hora de aprovar a reserva. O sistema nunca desbloqueia sozinho: depois do pagamento, o administrador libera.
- Os 3 dias de tolerância (`crm_debito_dias`) cobrem a compensação de boleto e PIX. Foi decisão da equipe técnica e o administrador pode mudar o número.
- "Em curso" bloqueia só a emissão do contrato. "Em débito" e "bloqueado" bloqueiam aprovação e contrato.
- O modo `aviso` (só avisa, não bloqueia) continua disponível na regra `crm_bloqueio_modo`, mas o padrão é `bloqueio`.

API (`/api/crm/pessoas`): `GET /meta`, `GET|POST /tabelas`, `PUT /tabelas/:id`, `GET|PUT /config`, `POST /debitos/verificar`, `GET /clientes/:id`, `PUT /clientes/:id/situacao`, `POST /clientes/:id/credito`, `PUT /clientes/:id/categorias`, `POST /clientes/:id/gerar-condutor`, `POST /clientes/:id/gerar-fornecedor`, `POST /enderecos`, `PUT /enderecos/:id`, `POST /contatos`, `PUT /contatos/:id`, `GET|POST /condutores`, `GET|PUT /condutores/:id`, `POST /condutores/:id/gerar-cliente`. A anonimização LGPD também apaga esses dados novos.

## Carteira de vendedores e anexos do condutor (174)

> **Restrição por carteira (196):** regra opcional da empresa, desligada por padrão, em que a pessoa marcada só altera
> clientes da própria carteira (ficha, Tarifa Acordo, taxa administrativa). Ver `docs/CARTEIRA-RESTRICAO.md`.

Arquivos: `src/crm/carteira-174.js` (migração `174_c_crm_carteira_anexos`: `crm_owner_transfers`, `crm_driver_documents`,
só acrescenta), `public/frente174.js`. Testes: `test/174-crm.test.js`.

- **💼 Carteira de vendedores** (CRM › Clientes): clientes por responsável (`customers.owner_id`), com clientes ativos e
  oportunidades em aberto; "Sem responsável" à parte. **Transferir** (todos ou só os marcados) para outro usuário ativo da
  empresa, com motivo, e opcionalmente levar as oportunidades em aberto (ganhas/perdidas ficam). Permissão nova
  **`crm.carteira`** (HUMAN_ONLY). Cada transferência fica em `crm_owner_transfers` (lote) e na auditoria
  (`crm.carteira_transferida`); a lista "Transferências feitas" mostra o histórico.
- **🪪 Anexos dos condutores**: CNH, CPF/RG, comprovante de endereço ou outro, para condutor de cliente (`customer_drivers`) ou
  avulso (`crm_condutores`). Arquivo cifrado como os documentos do cliente (`data/docs`, mesma chave), foto ou PDF até 15 MB,
  validade opcional. Ver exige `docs.ver` e cada visualização fica na auditoria; anexar/retirar exige `crm.editar` (retirar pede
  motivo; o registro fica). Apagar o arquivo só o administrador. Anonimização do cliente (LGPD) apaga os arquivos.

API `/api/crm-174`: `GET /carteira?owner=<id|sem>`, `POST /carteira/transferir` `{ from_owner_id, to_owner_id, customer_ids?, motivo, levar_oportunidades? }`,
`GET /carteira/historico`, `GET|POST /condutores/:kind(driver|condutor)/:id/anexos`, `POST /anexos/:docId/retirar`, `GET /anexos/:docId/arquivo`.

**182 (decisão delegada de 22/12/2026):** "Em débito automático" e "Dias de atraso tolerados" do cliente só mudam por pessoa com `crm.desbloquear` (administrador), com motivo (`debt_reason`) e auditoria `crm.regra_debito_alterada`; quem tem só `crm.editar` recebe 403 nesses dois campos. A carteira **não restringe** o que cada pessoa vê (não existe essa regra no sistema: pendência P-182a).
