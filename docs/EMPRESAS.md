# Empresas do grupo (CNPJs) e unidades

Em **Ajustes › 🏢 Empresas e unidades** ficam as empresas (CNPJs) do grupo SAL que emitem contratos e faturas, e as unidades/filiais com os funcionários de cada uma. Esse cadastro é a base do faturamento por CNPJ (M06), do fiscal (regime por CNPJ e período) e da contabilidade.

> A "empresa do sistema" (`companies`, o grupo todo) continua separando os dados entre clientes do sistema. As empresas do grupo e as unidades ficam **dentro** dela.

## Como usar

### Empresas (CNPJs)
- **➕ Nova empresa (CNPJ):** razão social e CNPJ (obrigatórios e conferidos), nome fantasia, inscrição estadual e municipal, CNAE, endereço, cidade, UF, CEP, telefone e e-mail.
- **Empresa padrão:** sempre existe exatamente uma. É a usada quando nenhuma outra for escolhida. A primeira cadastrada vira a padrão. Para trocar, abra a outra empresa e marque "Empresa padrão". A padrão não pode ser desativada nem desmarcada.
- **CNPJ repetido** na mesma empresa do sistema é recusado.
- **Desativar:** a empresa sai das listas de escolha e dos vencimentos, mas o histórico fica guardado.
- **Carga inicial:** na instalação da SAL (empresa 1), a migração 042 cria a empresa padrão com a razão social, o CNPJ, o endereço, o telefone e o e-mail do contrato (Comercial › Ajustes do contrato). O regime tributário **não** é preenchido: ele precisa ser informado pela empresa ou pelo contador.

### Regime tributário por período
- Cada linha diz o regime (MEI, Simples Nacional, Lucro Presumido, Lucro Real) **a partir de** uma data.
- O regime de um dia é o da linha com o início mais recente até esse dia. Exemplo: Simples desde 01/01/2020 e Presumido desde 01/01/2026 → em 15/06/2025 é Simples; em 10/03/2026 é Presumido.
- Há um campo de observação e outro para notas da transição **IBS/CBS**.
- Não pode haver duas linhas começando na mesma data. Uma linha errada pode ser retirada (fica no registro de auditoria).

### Quadro societário
- Nome, CPF ou CNPJ (conferido), qualificação (sócio, administrador, sócio-administrador ou procurador), participação (0 a 100%), desde e até.
- A soma das participações dos **ativos** não pode passar de 100%. A tela mostra a soma.
- Sócio que saiu: **Desativar** (e informar o "até"). Ele continua na lista, apagado.

### Documentos societários e licenças
- Tipos: contrato social, alteração contratual, procuração, alvará, certificado digital, inscrição estadual, inscrição municipal, outro.
- Número, emissão, validade, observação e um arquivo opcional (PDF ou imagem, até 10 MB).
- O arquivo fica **cifrado** no servidor (pasta `empresas`) e entra no backup do Dropbox.
- Marcação da validade: **vencido** (vermelho), **vence em breve** (amarelo, até 30 dias), **em dia** ou sem validade.
- No topo da aba aparece a lista dos documentos vencidos ou vencendo em até 30 dias. O **Painel do gestor** mostra o cartão "Documentos da empresa vencendo".

### Unidades / filiais
- Nome, código (único, ex.: VG, CBA), empresa (CNPJ) da unidade, cidade, UF, endereço e telefone.
- **Funcionários da unidade:** marque as caixas. Uma pessoa pode estar em várias unidades.
- Unidade desativada deixa de contar para os funcionários.
- A coluna **Carros** mostra quantos carros da Frota estão na unidade (sem contar os vendidos).

### Unidades e escopo: funcionário restrito às suas unidades
- Na lista **🔒 Restritos às suas unidades** (abaixo das unidades) aparecem os funcionários que estão em alguma unidade. Marcar **"só as suas unidades"** faz o funcionário ver e alterar **apenas o que é das unidades dele**: os carros e os registros desses carros (M07, migração 059) e também as contas e o caixa, as cobranças e pagamentos do Financeiro, as faturas e recibos, os colaboradores do RH, os locais de estoque e as requisições de compra (migração 072). Na lista de unidades, quem é restrito aparece com 🔒.
- Vale para: 🚗 Frota (lista, ficha, manutenções, saídas e devoluções, vistorias e fotos, agenda, resumo e rentabilidade), 🔧 Ordens de serviço, 🛡️ Sinistros e apólices, ⛽ Combustível e pedágios, 🚚 Entregas e retiradas, multas, 🏦 Contas e caixa, 💰 Financeiro, 🧾 Faturamento, 👥 RH e 📦 Compras e estoque (tabela abaixo).
- **Carro sem unidade não aparece para o restrito.** Por isso, antes de restringir alguém, coloque a unidade nos carros (Frota › ✏️ Editar › **Unidade**).
- O restrito também não vê carro de unidade **desativada**. Restrito sem nenhuma unidade ativa não vê carro nenhum.
- Quem **não** está marcado continua vendo tudo, como antes. O **administrador** sempre vê tudo e não pode ser marcado.
- Ao cadastrar carro, o restrito só escolhe entre as unidades dele (com uma unidade só, ela é usada automaticamente). Ele não tira nem troca o carro para unidade de outra pessoa. Quem não é restrito escolhe qualquer unidade ativa ou deixa sem unidade.
- O restrito não importa planilhas que trazem a frota inteira (Frota › Importar, Combustível/pedágio › Importar) e não vê o histórico dessas importações. Para ele, essas abas **somem da tela**, junto com Financeiro › 📥 Importar planilha e, no RH › Ponto, o formulário de importação e as importações anteriores (ele continua vendo o ponto do mês dos colaboradores dele). O servidor continua recusando (403) se alguém chamar a API direto.
- **Apólice de frota** com carros de várias unidades: o restrito vê a apólice se ela cobre ao menos um carro dele, e dentro dela só os carros dele. Alterar ou cancelar a apólice exige que todos os carros sejam das unidades dele.
- **Entregas e retiradas:** o restrito vê as dos carros das unidades dele e também aquelas em que ele é o motorista. Para agendar, ele precisa escolher um carro das unidades dele. As sugestões vindas de reservas (ainda sem carro) não aparecem para ele.
- **Multas:** valem pelo carro da multa (ou pela placa, quando a multa não está ligada ao carro). Multa de placa que não está na Frota não aparece para o restrito.
- Os cartões de resumo da Frota, das multas, das OS, dos sinistros e do combustível/pedágio são por unidade para o restrito; os do Financeiro, do Faturamento, do RH e de Compras e estoque também (072). O resumo da aba Entregas e retiradas (`GET /api/logistica/resumo`) também: conta as dos carros das unidades dele e aquelas em que ele é o motorista, a mesma regra da lista; é a mesma função usada no Painel do gestor.
- **Painel do gestor:** para o restrito, os cartões que vêm de dados com unidade contam só as unidades dele: frota e multas, ordens de serviço, sinistros e apólices (a apólice conta se cobre ao menos um carro dele), combustível e pedágio, entregas e retiradas (as dos carros dele e aquelas em que ele é o motorista), Financeiro (a receber e a pagar), caixa (contas, saldo, projeção e extrato a conciliar), faturamento, RH, compras e estoque e patrimônio. Usa as mesmas funções de escopo de cada módulo. No topo aparece a etiqueta **"🔒 suas unidades: X, Y"**. Ficam iguais aos da empresa os cartões que não têm unidade: reservas e vendas do período, contratos e clientes, site e fornecedores, conversas do WhatsApp, tarefas (por setor), licitações, jurídico, contabilidade, fiscal, orçamento, precificação, compliance, integrações, qualidade, marketing e documentos das empresas. Para o administrador e os não restritos o Painel fica exatamente como antes.
- Marcar, desmarcar e trocar a unidade de um carro fica no registro de auditoria (`unidade.usuario_restrito`, `unidade.usuario_liberado`, `frota.veiculo_editado` com a unidade antes e depois).

#### Como cada módulo se liga a uma unidade

A regra é a mesma em todos: quem **não** é restrito (o administrador, o Lion e as automações também) vê tudo e **nada muda**; o restrito vê só o que é das unidades dele; **registro sem unidade não aparece para ele**; abrir ou alterar algo de fora responde **404** (não revela que existe); cadastrar numa unidade que não é dele responde **403** (`FORA_DA_UNIDADE`); no cadastro, quem tem **uma unidade só** ganha ela automaticamente (com mais de uma, precisa escolher). Ele também não tira a unidade de um registro nem o manda para a unidade de outra pessoa.

| Módulo | De onde vem a unidade do registro | O que o restrito vê e faz | Campo Unidade na tela |
|---|---|---|---|
| 🚗 Frota, OS, sinistros, combustível, pedágios, entregas, multas, rentabilidade (059) | A do **carro** (`fleet_vehicles.unit_id`) | Só os carros das unidades dele e os registros desses carros (detalhes acima) | Frota › ✏️ Editar › Unidade |
| 🏦 Contas e caixa (072) | A da **conta** (`fin_accounts.unit_id`, nova). Movimentações, transferências, extrato e conciliação seguem a conta | Só as contas das unidades dele; transferência e estorno exigem as **duas** contas no escopo; o fluxo de caixa soma só as contas e as cobranças dele | Contas e caixa › ➕ Nova conta / ✏️ › Unidade |
| 💰 Financeiro — cobranças e pagamentos (072) | A do **lançamento** (`fin_entries.unit_id`, nova); sem ela, a do **carro da placa** | Lista, resumo (contadores e totais), alterar, dar baixa, avisar e baixar o arquivo só dos lançamentos dele. Não importa planilha (ela traz a empresa toda) | Financeiro › ➕ Novo lançamento › Unidade |
| 🧾 Faturamento (072) | A da **fatura** (`invoices.unit_id`, nova); ao emitir sem escolher, fica a do carro da placa; fatura antiga sem unidade vale pela placa. **Recibo**: o dele (`receipts.unit_id`, novo) ou o da fatura. Nota fiscal registrada: a da fatura | Faturas, recibos, notas, impressão, envio ao cliente, baixa, estorno e resumo (totais) só das unidades dele. A cobrança que a fatura cria no Financeiro leva a mesma unidade | Nova fatura e Recibo avulso › Unidade |
| 👥 RH (072) | A do **colaborador** (`hr_employees.unit_id`, já existia) | Colaboradores, documentos, férias, afastamentos, aprovações, ponto do mês, documentos vencendo, alertas de férias, registro dos avisos de tarefa, resumo, espelho de ponto e banco de horas (075) só dos colaboradores das unidades dele. Não importa o ponto, não vê o histórico das importações (o arquivo traz todos) e não muda as regras de jornada da empresa | Colaborador › Unidade (o restrito só vê as dele) |
| 📦 Compras e estoque (072) | **Local de estoque**: o dele (`stock_locations.unit_id`, já existia). **Requisição/pedido**: o dela (`purchases.unit_id`, nova); sem ela, a do local de entrega | Locais, saldos, movimentações (entrada, saída, devolução, ajuste, transferência), recebimento e requisições/pedidos só das unidades dele; peça numa OS ou num carro só de carro dele. O **cadastro de itens é da empresa toda**: o restrito vê o item com o saldo só dos locais dele. O estoque mínimo e o alerta de mínimo continuam somando todos os locais | Local de estoque › Unidade da empresa; Nova requisição › Unidade |
| 🗓️ Pedidos de reserva e contratos (138) | A informada no pedido/contrato (`reservation_requests.unit_id`, `contracts.unit_id`, 102); sem ela, a **unidade de retirada** do pedido | Pedido/contrato de **outra** unidade some das listas (Pedidos, Contratos, vencendo, trocas, prorrogações, fechamentos) e responde **404** nas rotas com o número dele (ficha, saídas da frota, caução, origem/cupom do Marketing). **Pedido/contrato sem unidade continua visível** (o comercial atende pedidos ainda sem unidade) | 🏢 Unidade no cartão 🗓️ Locação |
| ✅ Tarefas | Por **setor** (já era assim) | Não muda | — |

Ficam de fora de propósito (não são de uma unidade): as **categorias** do caixa, o **cadastro de itens** do estoque, a **avaliação de fornecedores** (média da empresa), a **numeração** das faturas (só o administrador) e a busca de cliente por CPF/CNPJ.

## Empresa ativa: uma pessoa em mais de uma empresa do sistema (migração 111)

Cada usuário tem **uma empresa de origem** (a do cadastro). A empresa principal pode liberar a ele o acesso a **outras empresas do sistema** (por exemplo, a de um licenciado). Quem tem mais de uma empresa vê no topo o seletor **🏢 empresa**; ao trocar, a página recarrega e todos os módulos passam a mostrar os dados da empresa escolhida.

- **Onde liberar:** menu do usuário (canto superior direito) › **🏢 Acessos a outras empresas**. Escolha a pessoa, a empresa e o **papel lá** (atendente ou administrador). "Retirar" tira o acesso (o histórico fica na lista, apagado).
- **Quem libera:** quem tem a permissão **`empresas.acessos`** ("Empresas: liberar acesso a outra empresa"), **com a empresa principal ativa**. O administrador da principal já tem. É **só de pessoas**: o Lion nunca recebe. Administrador de outra empresa (inclusive de licenciado) não libera nada, nem para si.
- **A troca vale para a sessão** (este aparelho/navegador). Os outros aparelhos da mesma pessoa continuam na empresa em que estavam. Entrar de novo começa na empresa de origem.
- **Só entre as empresas liberadas:** pedir uma empresa sem acesso responde 404 e nada muda. Acesso retirado ou empresa desativada: a sessão volta sozinha para a empresa de origem.
- **Papel por empresa:** na empresa de origem vale o cadastro de sempre. Nas outras vale o papel marcado no acesso; as **permissões avulsas** e o superadministrador valem só na origem. Com outra empresa ativa, a pessoa também não troca o próprio celular da verificação em duas etapas (troque de volta para a origem).
- **O administrador continua vendo o que vê hoje:** sem acesso liberado não aparece seletor e nada muda.
- **Auditoria:** cada troca fica registrada (`empresa_ativa.trocada`, com "de" e "para") na empresa de onde a pessoa saiu e na de destino; liberar e retirar (`empresa_ativa.acesso_liberado`, `empresa_ativa.acesso_retirado`) ficam na principal e na empresa do acesso.
- **Login e 2FA não mudaram.** Só uma regra nova: quem é de uma empresa **inativa** (licenciado suspenso ou encerrado) não entra (`EMPRESA_INATIVA`) e as sessões abertas caem. A empresa principal sempre entra.

### O atendimento do WhatsApp é da empresa principal

As conversas, mensagens, setores, respostas rápidas, etiquetas, agendamentos e o chat interno (tabelas antigas de `src/db.js`) **não têm empresa**: são da empresa principal (há um WhatsApp só). Por isso, com **outra empresa ativa**:

- as rotas do atendimento respondem **403** (`ATENDIMENTO_DA_EMPRESA_PRINCIPAL`): conversas, mensagens, pedidos de conversa, contatos, grupos, supervisor, relatórios, acessos, etiquetas, disparos, canal oficial, MCP, saúde do sistema, avisos, chat do site, agendamentos, backup, setores, chat interno, respostas rápidas, encaminhamento, configurações gerais, WhatsApp, chave dos arquivos, presença e o LION FLOW (`/api/flow`, desde a 116: o robô só roda no WhatsApp/site da principal e o modelo lê os setores e o menu dela); os arquivos das conversas (`/media`) respondem 401;
- o tempo real (socket.io) recusa a conexão, e ao trocar de empresa o tempo real daquela sessão é derrubado para reconectar já com a empresa nova;
- os avisos da fila, os pedidos de conversa, o canal geral do chat interno e os alertas do servidor vão só para a equipe da empresa principal;
- no CRM, a ficha do cliente não mostra conversas, "cliente da conversa" e "importar conversas" não funcionam e não dá para salvar arquivo de mensagem;
- a tela esconde a lista de conversas e mostra um aviso; os módulos seguem pelo botão **Módulos**.
- **Setores nas telas dos módulos (154):** a lista de setores de RH, Tarefas, Qualidade e Lion (`departments`, sem empresa) continua aparecendo para as empresas do **grupo** (mesmos setores da SAL), mas vem **vazia** para a empresa de um **licenciado** (`src/core/setores-empresa.js`). A varredura `test/154-auditoria-multiempresa.test.js` chama todas as rotas GET como outra empresa do grupo e como licenciado e confere que nada da empresa principal aparece.

Rotas (`/api/empresa-ativa`): `GET /` (empresa ativa, empresas da pessoa), `POST /` `{company_id}` (trocar), `GET /acessos`, `POST /acessos` `{user_id, company_id, role}`, `DELETE /acessos/:userId/:companyId`. Código: `src/core/empresa-ativa.js`, `public/empresa-ativa.js`; testes: `test/multiempresa-ativa.test.js` (servidor de verdade) e `test/multiempresa-ativa-unit.test.js`.

## Permissões
- Permissão **`empresas.gerenciar`**: "Cadastrar empresas do grupo, CNPJs, sócios, documentos societários e unidades". O administrador já tem. Ela é **só para pessoas**: o Lion (IA) e as automações nunca recebem.
- Sem essa permissão, o funcionário só consegue a lista resumida (`GET /meta`): empresas ativas e unidades, para escolher um CNPJ ou uma unidade em outras telas.
- Hoje a aba aparece só para o administrador. Um funcionário com a permissão avulsa pode usar a API.
- Inclusões, alterações, downloads de arquivo e mudanças de unidade ficam no registro de auditoria (sem dados pessoais no detalhe).

## Regionais (frente 176) — Compliance › ⚙️ Sistema
Uma **regional** agrupa **cidades** (Cidade/UF) e **unidades** da empresa, para organizar a operação. Quem tem "Empresas:
gerenciar" cria, edita e desativa (auditoria `regional.criada` / `regional.alterada`); o Lion não.
- Uma cidade e uma unidade ficam em **uma só** regional ativa (409 `CIDADE_EM_OUTRA_REGIONAL` / `UNIDADE_EM_OUTRA_REGIONAL`);
  nome repetido → 409 `NOME_REPETIDO`. Desativar libera as cidades e unidades; nada é apagado.
- A regional é **só agrupamento**: não muda preço, permissão nem o que cada pessoa vê. Para os outros módulos:
  `regionalDaUnidade(companyId, unitId)` e `regionalDaCidade(companyId, cidade, uf)` em `src/sistema-176.js`.
- Rotas: `GET|POST /api/sistema-176/regionais`, `PUT /api/sistema-176/regionais/:id`. Banco (migração `176_b_regionais`):
  `regionais`, `regional_cidades`, `regional_unidades`.
- Não faz ainda: filtro "por regional" nos relatórios e painéis (falta o dono dizer onde quer ver).

## Filtro por regional (frente 183, decisão de 22/12/2026 — P-176b)

- A regional se liga aos registros pela **unidade** (`regional_unidades`). Carro, fatura, recibo, lançamento do Financeiro, pedido de reserva e contrato já têm unidade e já seguem o escopo de unidade (`src/core/escopo.js`).
- O filtro **"Regional"** (padrão: **todas**) aparece ao lado dos filtros de: 🧾 Faturamento (faturas e cartões), 💰 Financeiro (contas a receber e a pagar, cartões), 🚗 Frota (lista, cartões e 📈 rentabilidade), 🦁 Comercial (pedidos; mapa, quadro e lista/exportação das reservas), 📊 Painel do gestor (cartões com unidade) e 🏛️ Diretoria (frente 193: também os blocos consolidados com unidade, a tela inicial e o BI — ver abaixo). Só aparece quando há regional ativa com unidade que a pessoa vê.
- **Nunca amplia:** dentro da consulta, o escopo vira "as unidades da pessoa ∩ as unidades da regional". Administrador e não restritos passam a ver só a regional; o restrito vê só as suas unidades que estão nela. Registro **sem unidade** não tem regional conhecida e fica de fora enquanto o filtro está ligado.
- **Só leitura:** vale apenas em consultas (GET) das rotas listadas em `ROTAS` (`src/regional-183.js`): `?regional=<id>`. Em qualquer outra rota e em gravações o parâmetro é ignorado. Regional inexistente, inativa ou de outra empresa = nada aparece; valor inválido = 400.
- **O que não filtra (não há unidade no registro):** blocos consolidados da Diretoria (faturamento por CNPJ, caixa, DRE, inadimplência, orçado × realizado) e a parte comercial do Painel do gestor (pedidos, vendas, site, CRM, conversas) — pendência P-183a.
- Código: `filtroRegional`/`unidadesDaRegional` em `src/core/escopo.js`, `src/regional-183.js` (`GET /api/regional-183/opcoes`), `filtros()` em `src/diretoria.js`, `public/frente183.js`. Testes: `test/183-regional-filtro.test.js`.

### Regional nos blocos que tinham ficado de fora (frente 193, P-183a)

Mesma regra (escopo de unidade da pessoa ∩ unidades da regional; nunca amplia; registro sem unidade fica de fora), agora também em:

| Tela | O que a regional filtra | O que continua da empresa toda (a tela escreve "🏢 Empresa toda") |
|---|---|---|
| 🏛️ Diretoria (`GET /api/diretoria/painel?regional=`) | faturamento (unidade da fatura ou do carro da placa), caixa realizado (contas da unidade), resultado/DRE (lançamentos com unidade), caixa e projeção, inadimplência, frota, comercial (unidade do pedido) | orçado × realizado, pendências críticas, autoaprovações |
| Tela inicial / painel principal (`GET /api/painel/resumo?regional=`) | reservas do dia, frota, financeiro, faturamento, documentos da equipe (RH) | atendimento, minhas tarefas, aprovações, documentos das empresas, certidões e SAL DOCS |
| 📊 BI › Indicadores (`GET /api/bi/indicadores?regional=`) | os três blocos (frota, comercial, faturamento e clientes) | — |
| 📊 BI › Relatórios (`GET /api/orcamento/relatorios/:key?regional=`) | só os relatórios de `RELATORIOS_COM_UNIDADE` (`src/regional-193.js`): funil, funil por unidade, contratos por unidade, clientes (mensal e lista), inadimplência, faturamento por unidade, ocupação (categoria, unidade, mensal), tempo parado, DRE mês a mês, TCO por carro, aging de contas a pagar | todos os outros: resposta com `regional.aplicada = false`, nota "Este relatório não tem unidade…" e critério "Regional — não aplicada" (tela, CSV, Excel e PDF) |

- Na Diretoria cada bloco devolve `regional: { aplicada, como }` e a tela mostra a marca embaixo do bloco. O funcionário restrito continua sem os blocos consolidados, com ou sem regional (a regional nunca libera bloco).
- Regional inexistente, inativa ou de outra empresa = **404**; valor inválido = **400** (nunca "todas" por engano). Sem o parâmetro, as respostas são as de antes.
- O favorito, o relatório salvo e o envio agendado do BI **guardam** a regional desde a frente 195 (P-193b) — ver abaixo. (Na 193 não guardavam.)
- Desde a 195 a regional vale em **todos** os relatórios do hub que têm unidade (a lista da tabela acima cresceu: ver "Relatórios do hub e envio agendado").
- Código: `src/regional-193.js` (`regionalDaConsulta`, `comRegional193`, `escopoNaRegional`), `src/diretoria.js` (`REGIONAL_BLOCOS`), `src/painel-exec.js`, `src/bi.js` (`indicators`), `src/orcamento.js` (`runReport`), `headline(cid, de, ate, unidades)` em `src/lion/dashboard.js`. Telas: `public/diretoria.js`, `public/painel-exec.js`, `public/bi.js`, `public/orcamento.js`. Testes: `test/193-regional-blocos.test.js`.

### Relatórios do hub e envio agendado (frente 195, P-193a/P-193b)

Todos os relatórios do hub 📈 Relatórios leem o escopo de unidade de quem pede (tela, CSV, Excel, PDF, favorito,
relatório salvo e envio agendado); os filtros **Unidade** e **Regional** valem em todos os que têm unidade. Só três
não têm unidade (prazos jurídicos, orçado × realizado e precificação): com regional escolhida mostram o selo
"🏢 Empresa toda", e quem é **restrito às suas unidades não os recebe** (403 com a mensagem "é da empresa toda; seu
acesso é restrito à(s) unidade(s): X"). Favorito e relatório salvo guardam a regional. O envio agendado roda com o
escopo de quem agendou ∩ o de cada destinatário (`comLimiteDeUnidades`, `src/core/escopo.js`). Detalhes e a tabela
relatório × regra de unidade: `docs/BI.md` ("Escopo de unidade em todos os relatórios do hub").

## Logo por empresa / CNPJ nos documentos (frente 176) — Compliance › ⚙️ Sistema
- Documento da **SAL** leva o logo oficial (docs/MARCA-SAL.md), que **não pode ser trocado** (409 `MARCA_SAL`).
- CNPJ de **outra marca** (ex.: Pantanal) ou **empresa licenciada** pode ter logo próprio: PNG ou JPG, até 300 KB, de 96 a
  4000 px de largura (conferido pelo conteúdo do arquivo; SVG não entra). Sai no mesmo lugar do logo SAL em: fatura,
  contrato e aditivo, PDF da reserva, proposta, pedido de compra, termo LGPD, notificação jurídica, medição e relatórios em
  PDF. Sem logo enviado, o documento sai sem logo, como antes. A faixa e as cores da SAL não são usadas nas outras marcas.
- Ordem: logo do CNPJ emissor → logo da empresa (só licenciada) → nenhum. Quem tem "Empresas: gerenciar" envia e retira
  (auditoria `empresa.logo_enviado` / `empresa.logo_removido`).
- Rotas: `GET|POST|DELETE /api/sistema-176/logos`, `GET /api/sistema-176/logos/arquivo`. Banco (migração `176_c_logo_empresa`):
  `company_logos`. Código: `marcaOuLogo`, `marcaDocOuLogo`, `marcaPdf` em `src/core/marca.js`.
- **Frente 179 (P-176a)** — o logo próprio também sai em:
  - **e-mails** (`src/core/mailer-marca.js`): e-mail de empresa/CNPJ de outra marca com logo cadastrado sai em HTML com o
    logo dela no topo (176 px de largura, no máximo 132 px de altura, arquivo embutido por `cid`), links em cor neutra e o
    nome de quem emite no rodapé (quando o módulo informa o emissor). Sem logo cadastrado: só texto, como antes. E-mail da
    SAL: marca oficial, sem mudança. A caixa "E-mails com a marca SAL" (Ajustes › Portal do site) desligada tira o HTML
    de todos;
  - **página pública de assinatura do contrato e do aditivo** (`/contrato/:token`, `/aditivo/:token`): logo próprio acima
    do texto (o texto com SHA-256 não muda) e botão de aceite em cor neutra;
  - **página simples do link** (vencido, bloqueado, indisponível): a marca é a do documento — SAL oficial, logo próprio ou
    nenhuma. Antes, documento de outra marca mostrava o logo SAL nesses avisos; link inválido (sem documento) continua
    com a página da plataforma;
  - **relatório da contabilidade** para imprimir (balancete, DRE, razão em HTML): logo do CNPJ do relatório.
  - Testes: `test/179-logo-proprio.test.js`.
- Não faz ainda: e-mails que o módulo envia sem dizer a empresa (avisos do portal do site e teste de e-mail) saem como
  SAL, que é a dona do portal; o remetente (nome e endereço do SMTP) é um só para todas as empresas.

## O que ainda não faz
- WhatsApp próprio por empresa: as conversas continuam só da empresa principal (falta decidir o número de cada licenciado e pôr `company_id` nas tabelas do atendimento).
- Tarefas, jurídico, contabilidade, fiscal, orçamento, precificação e licitações **não** filtram por unidade (as tarefas já se limitam por setor). Na contabilidade e no fiscal a separação é por CNPJ. (O patrimônio filtra: docs/PATRIMONIO.md.)
- O alerta de estoque mínimo continua somando todos os locais.
- A Assistência 24h não tem cartão no Painel do gestor.
- O restrito não se limita também por **setor** fora das tarefas (a unidade é a única fronteira nos outros módulos).
- Fatura, recibo e contrato já escolhem o CNPJ emissor (contrato: docs/CONTRATOS.md › "CNPJ emissor"). Os demais módulos ainda não pedem.
- Não há troca de "empresa ativa" pelo usuário.

## Funções para os outros módulos (`src/empresas.js`)
- `listEntities(cid)`: empresas ativas, a padrão primeiro (com o regime de hoje).
- `defaultEntity(cid)`: a empresa padrão, ou `null`.
- `entityById(cid, id)`: a empresa. Dá erro se não existir ou for de outra empresa do sistema.
- `regimeAt(entityId, 'AAAA-MM-DD')`: `mei` | `simples` | `presumido` | `real` | `null`.
- `listUnits(cid)`: unidades com a empresa e os usuários (`user_ids`).
- `unitsOf(userId)`: unidades ativas do usuário.
- `documentsExpiring(cid, dias = 30)`: documentos vencidos ou vencendo.
- `unitScope(user, cid)` (regra em `src/core/escopo.js`, reexportada aqui): `null` = vê tudo; lista de `unit_id` = só os carros dessas unidades.
- `setUserRestricted(cid, actor, userId, restrito)`, `scopeInfo(cid, actor)`.

### Escopo por unidade nos módulos (`src/core/escopo.js`)
Um lugar só para a regra, usado por Frota, OS, sinistros, combustível, logística e multas:
- `unitScope(user, cid)` / `scopeOf(actor, cid)`: o escopo (o Lion e as automações não têm escopo).
- `keepInScope(cid, escopo, lista, item => id_do_carro)`: filtra listagens.
- `vehicleInScope(cid, escopo, vehicleId)`: confere um carro (cadastros e lançamentos).
- `scopeGuard(auth, resolve)`: middleware para as rotas com `:id`; fora do escopo responde **404** (não revela que existe). Leitura basta um carro no escopo; alteração exige todos.
- `denyRestricted(auth)`: bloqueia a rota para o restrito (importações).
- `vehicleUnitFor(cid, actor, unit_id)`: valida a unidade escolhida para o carro.

Para os módulos que não são do carro (072):
- `unitInScope(escopo, unit_id)` / `assertUnitInScope(...)`: o registro está no escopo? (sem unidade = não, para o restrito).
- `unitClause(escopo, expressão)`: trecho SQL para as listagens (escopo null = trecho vazio, a consulta fica igual).
- `vehicleScopeSql(escopo, coluna)`: trecho SQL "o carro do registro está no escopo" para os contadores (OS, sinistros, combustível e pedágio); escopo null = trecho vazio.
- `reservationScopeSql(escopo, 'r')`, `contractScopeSql(escopo, 'k', 'r')` e `vehicleRecordScopeSql(escopo, tabela, { porPlaca })` (frente 219): o mesmo escopo de `keepReservationsInScope`, `keepContractsInScope` e `keepInScope`, escrito como trecho da consulta. **Lista com teto (`LIMIT`) tem de filtrar a unidade na consulta**, não depois: senão o banco corta os registros da empresa e a pessoa restrita recebe menos do que existe dela (era o defeito de Pedidos, Contratos, Multas, OS, Abastecimentos e Pedágios). O filtro em JavaScript continua depois, como segunda conferência.
- Contadores com escopo (`scope` = lista de unidades, null = empresa toda): `fleetSummary`, `financeiro.summary(cid, {scope})`, e `companySummary(cid, scope)` de caixa, faturamento, OS, sinistros, combustível, RH, compras e patrimônio. O Painel do gestor (`src/lion/dashboard.js`, `dashboard(cid, { scope, user_id })`) chama todos com o escopo de quem pede e devolve `escopo: { restrito, unidades }` (null para quem vê tudo).
- `recordUnitFor(cid, actor, unit_id, { creating, inherit, label })`: valida a unidade escolhida para conta, lançamento, fatura, recibo, colaborador, local ou requisição (`inherit` = unidade herdada do carro da placa ou do local).
- `selectableUnits(cid, actor)`: unidades que a pessoa pode escolher num cadastro.
- `unitOfPlate(cid, placa)`: unidade do carro da placa.

## API (`/api/empresas`)
- `GET /meta` (qualquer funcionário logado)
- `GET /`
- `POST /`
- `GET /:id`
- `PUT /:id` (inclui `is_default` e `active`)
- `POST /:id/regimes` `{regime, valid_from, note, ibs_cbs_note}`
- `DELETE /:id/regimes/:regimeId`
- `POST /:id/socios` `{name, doc, role, share_pct, since, until}`
- `PUT /:id/socios/:partnerId` (inclui `active`)
- `POST /:id/documentos` (formulário; campo `file` opcional)
- `PUT /documentos/:docId` (formulário; campo `file` opcional troca o arquivo; o anterior fica guardado)
- `DELETE /documentos/:docId` (arquiva: sai das listas e alertas, mas a linha e o arquivo continuam guardados)
- `GET /documentos/:docId/arquivo` (`?view=1` abre no navegador)
- `GET /documentos/vencendo?dias=30`
- `GET /unidades` (unidades e usuários da empresa)
- `POST /unidades`
- `PUT /unidades/:unitId`
- `PUT /unidades/:unitId/usuarios` `{user_ids: []}`
- `GET /escopo` (qualquer funcionário logado): `{restricted, all, units, unit_ids, selectable}`. `selectable` = unidades que ele pode escolher para um carro.
- `PUT /usuarios/:userId/restrito` `{restricted: true|false}`
- `GET /unidades` traz também `vehicles` (carros por unidade) em cada unidade e `restricted` em cada usuário.

Nos demais módulos (072): `unit_id` é aceito em `POST/PUT /api/caixa/contas`, `POST/PUT /api/financeiro/lancamentos`, `POST /api/faturamento/faturas`, `POST /api/faturamento/recibos` (avulso), `POST/PUT /api/rh/colaboradores`, `POST/PUT /api/compras/locais` e `POST/PUT /api/compras/pedidos`. O `GET .../meta` do caixa, do financeiro, do faturamento e do RH traz `units` (as que a pessoa pode escolher) e `restricted`; o de compras traz `units_company` (já existia) e `restricted`.

Na Frota: `POST/PUT /api/frota/veiculos` aceitam `unit_id` (vazio = sem unidade, só para quem não é restrito); `GET /api/frota/meta` traz `units` (as que pode escolher) e `restricted`; carros trazem `unit_id` e `unit_name`.

Todas, menos `/meta` e `/escopo`, exigem `empresas.gerenciar`. Sem ela a resposta é 403 com `code: "SEM_PERMISSAO"`.

## Banco (migração 042)
- `legal_entities`: empresas do grupo (`company_id`, CNPJ único por empresa do sistema, `is_default` único por empresa).
- `entity_tax_regimes`: regime por período.
- `entity_partners`: quadro societário.
- `entity_documents`: documentos e licenças (arquivo cifrado em `DATA_DIR/empresas`).
- `units`: unidades (`company_id`, `entity_id` opcional, código único por empresa).
- `user_units`: usuário × unidade.

## Banco (migração 059, `src/unidades.js`)
- `fleet_vehicles.unit_id`: unidade do carro (opcional). O campo antigo `unit` (texto da planilha) continua como estava.
- `user_unit_scope`: `user_id`, `company_id`, `restricted` (1 = só as suas unidades), quem mudou e quando.

## Banco (migração 072, `src/unidades.js`)
- Só adiciona a coluna `unit_id` (opcional, com índice por empresa) em `fin_accounts`, `fin_entries`, `invoices`, `receipts` e `purchases`. `hr_employees.unit_id` e `stock_locations.unit_id` já existiam. Nada é preenchido nos registros antigos: sem unidade, valem as regras de herança da tabela acima (placa, fatura, local).

Testes: `test/empresas.test.js`, `test/isolamento.test.js` (suíte única de isolamento entre empresas de todos os módulos e do escopo por unidade nos módulos do carro), `test/escopo-modulos.test.js` (escopo por unidade em contas e caixa, Financeiro, Faturamento, RH e Compras e estoque) e `test/painel-unidade.test.js` (Painel do gestor por unidade para o restrito; para o administrador e o não restrito, igual ao de antes).

## Banco (migração 111, `src/core/empresa-ativa.js`)
- `user_companies` (user_id, company_id, role, granted_by, granted_at, revoked_by, revoked_at): acesso de uma pessoa a uma empresa que não é a de origem. Retirar marca `revoked_at` (nada é apagado).
- `sessions.active_company_id`: empresa ativa da sessão (vazio = empresa de origem). `auth()` aplica em `req.user` (`company_id`, `role`, `permissions`, `home_company_id`, `atendimento`), por isso `companyOf(req.user)` respeita a empresa ativa em todas as rotas.
