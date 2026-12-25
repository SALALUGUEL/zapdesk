# Catálogo de módulos e funcionalidades — Plataforma SAL

Fonte do escopo: lista da "Missão Mestra" (16/12/2026). O documento detalhado do escopo original ainda **não está no repositório** (ver `PENDENCIAS.md`, P-01). Quando chegar, cada módulo abaixo recebe as funcionalidades que faltarem.

## Como ler e como o percentual é calculado

- Cada linha de tabela é **uma funcionalidade verificável**.
- Status:
  - `✅` = pronta, testada e com evidência no código.
  - `🟡` = parcial.
  - `⬜` = falta.
  - `⛔` = depende de terceiro, credencial ou decisão (ver PENDENCIAS).
- Peso no percentual:
  - ✅ = 1
  - 🟡 = 0,5
  - ⬜ ou ⛔ = 0
- Percentual do módulo = soma dos pesos ÷ número de funcionalidades.
- Percentual geral = soma de todos os pesos ÷ total de funcionalidades.
- Quem calcula é o script `node sal/infra/progresso.mjs`. **Nada de percentual "no olho".**
- Toda mudança de status precisa citar uma evidência: arquivo, teste ou commit.

| Módulo | Funcionalidade | Status | Evidência / observação |
|---|---|---|---|
| Governança | Pasta do projeto, LEIA-ME, missões e pendências | ✅ | sal/ |
| Governança | Relatório automático a cada 2 dias | ✅ | sal/relatorios/, tarefa agendada |
| Governança | Integração contínua (testes em todo push) | ✅ | .github/workflows/testes.yml; execuções de 16/12 com sucesso |
| Governança | Janela de publicação (horário de Cuiabá) com verificação | ✅ | sal/infra/janela-publicacao.mjs |
| Governança | Painel da diretoria (indicadores consolidados) | ✅ | src/diretoria.js + public/diretoria.js (🏛️ Diretoria; diretoria.ver, só admin por padrão): grupo e por CNPJ/unidade, período com comparação ao anterior e ao mesmo período do ano anterior — receita faturada/recebida, despesas, DRE, caixa e projeção 30/60/90, inadimplência e aging, frota, ticket médio, orçado × realizado e pendências críticas, tudo das funções dos módulos (cada bloco exige a permissão do módulo; "sem dados" quando vazio); CSV/XLSX; test/diretoria.test.js; docs/DIRETORIA.md |
| Governança | Aprovação em alçadas (diretoria/controladoria) | ✅ | src/alcadas.js (migração 067), public/alcadas.js (✍️ Alçadas), test/alcadas.test.js, docs/ALCADAS.md: níveis e regras por faixa de valor (1 ou 2 etapas, pessoas diferentes, autoaprovação configurável), aplicadas em OS, compras, orçamento e preço; sem regra nada muda; Lion nunca aprova. Pagamentos e aditivos ainda sem passo de aprovação no código |
| Governança | Segregação: ninguém aprova o próprio pedido (admin pode, marcado como autoaprovada e conferido no painel da Diretoria) | ✅ | migração 078; test/alcadas.test.js, test/diretoria.test.js |
| Societário | Cadastro das empresas do grupo (CNPJs, sócios, quadro societário) | ✅ | src/empresas.js (migração 042); test/empresas.test.js (CNPJ válido e único, empresa padrão, sócios com CPF/CNPJ e soma ≤ 100%); Playwright |
| Societário | Documentos societários com vencimentos (contrato social, procurações, alvarás) | ✅ | entity_documents com arquivo cifrado; lista de vencidos/vencendo em 30 dias e cartão no Painel; test/empresas.test.js |
| Societário | Carga inicial da empresa padrão da SAL a partir dos dados do contrato | ✅ | migração 042; test/empresas.test.js |
| Societário | Cadastro dos demais CNPJs, sócios, regimes e documentos reais do grupo | ⛔ | dados que a empresa precisa informar na tela (P-16) |
| Multiempresa | Isolamento de dados por empresa (company_id) | ✅ | src/core/tenancy.js; todas as rotas usam companyOf |
| Multiempresa | Cadastro de unidades/filiais ligadas a um CNPJ, com usuários por unidade | ✅ | units e user_units (migração 042); unitsOf/listUnits; test/empresas.test.js; Playwright |
| Multiempresa | Permissões por unidade aplicadas aos dados dos módulos (frota, financeiro, tarefas…) | ✅ | Restrito "só as suas unidades" nos módulos do carro (059) e em Contas e caixa, Financeiro, Faturamento, RH e Compras/estoque (migração 072); fora do escopo = 404, cadastro em outra unidade = 403, sem unidade = oculto; tarefas por setor. Painel do gestor por unidade para o restrito (etiqueta "suas unidades") e abas de importação escondidas para ele (test/painel-unidade.test.js). Resumo da aba Entregas e retiradas também por unidade. docs/EMPRESAS.md, src/core/escopo.js, test/escopo-modulos.test.js |
| Multiempresa | Escolha do CNPJ emissor nos documentos (contrato, fatura) | ✅ | fatura e recibo (src/faturamento.js); contrato: issuerFor/contractEntities + contracts.entity_id (src/contracts/store.js, migração 070), padrão = Ajustes do contrato, renovação/aditivo herdam, numeração única inalterada, contratos emitidos intocados; test/contrato-emissor.test.js; Playwright |
| Multiempresa | Teste automatizado de isolamento entre empresas | ✅ | suíte única test/isolamento.test.js: empresa B não lista nem acessa por id os dados da A em frota, multas, OS, sinistros, apólices, combustível, pedágios, logística, caixa, compras/estoque, RH, jurídico, contabilidade, fiscal, orçamento, precificação, faturamento, tarefas e unidades (funções e rotas HTTP); mais os testes de cada módulo |
| Multiempresa | Troca de empresa ativa pelo usuário (multi-CNPJ) | ✅ | 111 (src/core/empresa-ativa.js) |
| CRM | Cadastro único PF/PJ por CPF/CNPJ | ✅ | src/crm/customers.js |
| CRM | Funil de vendas (leads) e lembretes | ✅ | src/crm |
| CRM | Condutores adicionais | ✅ | customer_drivers |
| CRM | Documentos do cliente com aprovação (LION DOCS) | ✅ | src/crm/documents.js |
| CRM | Histórico 360º (conversas, reservas, contratos, financeiro, multas) | ✅ | Ficha 360º (GET /api/crm/customers/:id/360, src/crm/c360.js, public/crm360.js): origem, conversas, reservas, contratos, faturas/recibos e saldo, multas, solicitações, tarefas, avaliações e linha do tempo; cada bloco só com a permissão do módulo; só leitura (test/crm-360.test.js, docs/CRM.md) |
| CRM | Segmentação e campanhas | ✅ | Segmentos salvos (migração 069, src/crm/segmentos.js): PF/PJ, cidade/UF, origem/campanha, contrato ativo, dias sem locar, faturas em atraso, categoria, aceita mensagens; contagem, lista, CSV, audit; público de um Disparo existente (só administrador, mesmas travas, SAIR nunca entra, nada enviado sozinho) (test/crm-segmentos.test.js, docs/CRM.md) |
| Atendimento | WhatsApp multiatendente com filas, setores e protocolos | ✅ | src/chats.js, src/bot.js |
| Atendimento | IA: sugerir/resumir resposta | ✅ | src/ai.js — pendente de configuração: chave do Claude em produção (auditoria 154) |
| Atendimento | Fiscalização da qualidade e relatórios | ✅ | src/supervisor.js, src/reports.js — nota da IA depende da chave do Claude (auditoria 154) |
| Atendimento | Chat do site | ✅ | widget do ZapDesk nas 7 páginas do site (data-bottom, tela cheia no celular, falha silenciosa); docs/CHAT-DO-SITE.md; entra no ar com o modo "arquivos" do site e a opção ligada em Ajustes › Chat do site |
| Atendimento | WhatsApp API oficial | ⛔ | estrutura "Canal oficial" existe; falta conta/credencial Meta |
| Comercial | Cotação pela tabela de preços | ✅ | src/lion/pricing.js |
| Comercial | Pedido de reserva com aprovação humana | ✅ | src/lion/reservations.js |
| Comercial | Lion cotando no WhatsApp | ✅ | src/lion/agent.js (desligado por padrão) |
| Comercial | Disponibilidade por categoria | ✅ | migração 013 |
| Comercial | Reserva online pelo site com pagamento | 🟡 | provedor Asaas no checkout (migração 083), botão Pagar na Minha conta para pedido aprovado, webhook idempotente; test/reserva-pagamento.test.js; falta a chave do Asaas (P-05). O pedido continua entrando pelo WhatsApp (sem rota pública de criação, por segurança) |
| Comercial | Check-out/check-in de locação ligados à reserva | ✅ | saída da frota liga pedido/contrato (src/frota/checkout.js, migração 070), situação aguardando/em andamento/concluída com km e vistorias na reserva e no contrato, obrigatoriedade por empresa com justificativa (padrão desligado); test/checkout-reserva.test.js; Playwright |
| Contratos | Emissão com texto congelado e hash | ✅ | src/contracts/store.js |
| Contratos | Aceite eletrônico por link e upload do contrato assinado em papel | ✅ | test/contracts.test.js |
| Contratos | Numeração base/renovação (3218/1, 3218/2) | ✅ | migração 038; test/contratos-numeracao.test.js |
| Contratos | Renovação ≠ aditivo: aditivo contratual como documento próprio | ✅ | src/contracts/aditivos.js (migração 045): numeração por contrato, texto congelado com SHA-256, aceite por link com CPF/CNPJ e limite de tentativas, papel assinado, cancelamento sem apagar; test/contratos-vencimento.test.js; Playwright (emissão pela tela e aceite na página pública) |
| Contratos | Alerta de contratos a vencer e fluxo de renovação | ✅ | src/contracts/renovacao.js (migração 044): aba "⏰ A vencer" (7/15/30/60 dias), "Renovar" cria pedido de reserva com aprovação normal e o contrato sai base/2; cartão no Painel; aviso automático opcional (desligado); test/contratos-vencimento.test.js; Playwright |
| Contratos | Assinatura digital (Clicksign) | ⛔ | falta conta/token Clicksign |
| Contratos | Continuação da numeração do LOCAVIA por CNPJ | ⛔ | modo base pronto; falta o último número de cada CNPJ (P-04) |
| Frota | Cadastro de veículos, situação e filial | ✅ | src/frota/store.js |
| Frota | Com quem está o carro (saída/devolução) | ✅ | fleet_uses |
| Frota | Pendências e agenda (revisão, IPVA, licenciamento, seguro) | ✅ | src/frota |
| Frota | Importação de planilha | ✅ | src/frota |
| Frota | Rentabilidade por carro | ✅ | src/frota/rentabilidade.js |
| Patrimônio | Ativos não veiculares, depreciação e baixa/venda | ✅ | src/patrimonio.js (migração 064_patrimonio), tela public/patrimonio.js (botão 🗄️ Patrimônio), docs/PATRIMONIO.md; test/patrimonio.test.js; Playwright |
| Patrimônio | Cadastro de bens não veiculares: código patrimonial sequencial por empresa, categoria, CNPJ dono, unidade, responsável, localização, aquisição, fornecedor/nota, série, vínculo opcional com pedido de compra, situação | ✅ | pat_assets, pat_categories; referências sempre da mesma empresa (CNPJ, unidade, usuário, pedido); test/patrimonio.test.js |
| Patrimônio | Foto, nota fiscal, termo assinado e comprovante de baixa anexados cifrados (pasta no backup dos arquivos) | ✅ | pat_files + DATA_DIR/patrimonio (encrypt de src/crm/documents.js); src/backup-arquivos.js; test/patrimonio.test.js (conteúdo ilegível no disco; outra empresa não abre) |
| Patrimônio | Depreciação linear mensal com vida útil e residual por bem, padrão por categoria editável, taxas da IN RFB 1.700/2017 só como referência (P-18), valor contábil e tabela mês a mês | ✅ | monthlyAmounts/amountFor/accumulatedThrough/bookValueAt/schedule; categorias sugeridas só por clique; test/patrimonio.test.js (R$ 12.000/120 meses = R$ 100; 333,33+333,33+333,34; residual) |
| Patrimônio | Lançamento contábil mensal da depreciação só por ação humana, como rascunho na Contabilidade, idempotente por bem/mês | ✅ | generateEntries → createEntry (src/contabilidade.js), pat_depr_postings; exige patrimonio.gerenciar + contabil.lancar; rascunho descartado/estornado libera gerar de novo; test/patrimonio.test.js |
| Patrimônio | Baixa e venda (venda, perda, furto, doação, sucata) com ganho/perda de capital, anexo e sem apagar | ✅ | disposeAsset (valor de venda − valor contábil na data; depreciação para no mês anterior); test/patrimonio.test.js (perda de R$ 500, ganho de R$ 600, furto) |
| Patrimônio | Transferência entre unidades/responsáveis/locais com histórico e termo de responsabilidade imprimível | ✅ | pat_movements, transferAsset, responsibilityTerm (HTML para imprimir/PDF); test/patrimonio.test.js; Playwright |
| Patrimônio | Inventário conferível por unidade (conferido/não encontrado com data) e etiqueta imprimível com código em texto grande e QR | ✅ | pat_inventories + pat_inventory_items; labels (pacote qrcode já existente, SVG); test/patrimonio.test.js; Playwright |
| Patrimônio | Permissões patrimonio.ver e patrimonio.gerenciar (só pessoas), audit(), isolamento por empresa, Lion só consulta; relatórios CSV e cartão no Painel | ✅ | src/core/permissions.js (patrimonio.gerenciar em HUMAN_ONLY); colunas em Ajustes › Usuários; reportCsv; src/lion/dashboard.js (patrimonio); test/patrimonio.test.js |
| Patrimônio | Lançamento contábil da baixa/venda (ganho/perda) e escopo por unidade para funcionário restrito | ✅ | Contas da categoria (bem/ganho/perda), prévia e rascunho na Contabilidade sem duplicar; restrito só vê e mexe nos bens das suas unidades. src/patrimonio.js (migração 073), test/patrimonio-baixa-escopo.test.js, docs/PATRIMONIO.md |
| Manutenção | Lançamento de manutenção com custo e próxima revisão | ✅ | src/frota |
| Manutenção | Agendamento pelo robô (MNT-) | ✅ | src/manutencao.js |
| Manutenção | Ordem de serviço com oficina, orçamento e aprovação | ✅ | src/frota/ordens.js (migração 047); OS por veículo com tipo, km, oficina = fornecedor, previsão de retorno; fluxo aberta → orçamento → aprovada → em execução → concluída/cancelada; test/manutencao-os.test.js; Playwright |
| Manutenção | Orçamento com itens (peça/serviço, quantidade, valor) e aprovação só humana, registrando quem e quando | ✅ | permissão manutencao.aprovar (HUMAN_ONLY, Lion bloqueado); approved_by/approved_at/approved_total_cents; confirmação do valor visto; test/manutencao-os.test.js |
| Manutenção | Carro indisponível enquanto a OS está em execução | ✅ | situação "Em manutenção" na Frota ao iniciar e liberação ao concluir/cancelar; test/manutencao-os.test.js |
| Manutenção | Anexos da OS (orçamento, nota, fotos) cifrados e no backup | ✅ | DATA_DIR/manutencao + backup-arquivos.js; test/manutencao-os.test.js |
| Manutenção | Custo da OS na rentabilidade e conta a pagar em aberto no Financeiro | ✅ | conclusão cria manutenção feita (fleet_services.work_order_id) e, opcional, fin_entries source=manutencao em aberto (nunca paga sozinha; sem contar duas vezes); test/manutencao-os.test.js |
| Manutenção | Alerta de revisão por km/data com atalho para abrir a OS; histórico de OS no veículo; cartão no Painel | ✅ | revisionAlerts (src/frota/ordens.js), public/manutencao.js, src/lion/dashboard.js (ordens_servico); Playwright |
| Manutenção | Assistência 24h (fluxo de atendimento) | ✅ | Chamado (site/WhatsApp/equipe, sempre aberto por pessoa) com prazo de 2h configurável e alerta por push, plantonista, despacho de prestador, carro reserva via logística, OS/sinistro, modelos de mensagem ao cliente (envio humano) e linha do tempo; escopo por unidade; assistencia.ver/atender. src/frota/assistencia.js (migração 073), public/assistencia.js, test/assistencia24h.test.js, docs/MANUTENCAO.md |
| Vistoria | Vistoria com fotos, comparação e envio ao cliente | ✅ | src/frota (migração 033) — envio ao cliente só com o WhatsApp da empresa conectado (auditoria 153) |
| Compras | Pedido de compra, cotação de fornecedores e aprovação | ✅ | src/compras.js (migração 049): requisição RQ-00001 → cotações (anexos) → escolha → aprovação → pedido PC-00001 por empresa → recebimento; test/compras-estoque.test.js; Playwright |
| Compras | Aprovação só humana, com quem/quando/valor e recusa se a requisição mudou | ✅ | permissão compras.aprovar (HUMAN_ONLY, Lion bloqueado); approved_by/approved_at/approved_total_cents; confere rev + total; test/compras-estoque.test.js |
| Compras | Recebimento total/parcial com entrada no estoque e conta a pagar em aberto | ✅ | purchase_receipts; fin_entries source=compras em aberto (nunca paga sozinha, exige financeiro.editar, fora da rentabilidade); test/compras-estoque.test.js |
| Compras | Leitura do XML da NF-e enviado pela pessoa para conferir o recebimento | ✅ | parseNfeXml (sem SEFAZ); test/compras-estoque.test.js |
| Compras | Importação/manifestação de NF-e direto da SEFAZ | ⛔ | precisa de certificado digital (P-11) |
| Estoque | Itens, entradas e saídas, estoque mínimo | ✅ | src/compras.js: itens, locais (unidades), saldo por local, entrada/saída/devolução/ajuste/transferência, alerta de mínimo (aba + Painel); test/compras-estoque.test.js; Playwright |
| Estoque | Custo médio ponderado e saldo nunca negativo sem autorização humana | ✅ | estoque.ajustar com motivo (negative_ok_by); test/compras-estoque.test.js |
| Estoque | Peça do estoque usada na OS com custo no carro (rentabilidade sem contar duas vezes) | ✅ | stock_movements work_order_id/vehicle_id; src/frota/rentabilidade.js (stock_parts_cents); public/compras.js na OS; test/compras-estoque.test.js; Playwright |
| Estoque | Anexos de compras cifrados e no backup | ✅ | DATA_DIR/compras + backup-arquivos.js; test/compras-estoque.test.js |
| Fornecedores | Cadastro, análise, aprovação e bloqueio | ✅ | src/portal |
| Fornecedores | Portal do fornecedor (pedidos, documentos, financeiro) | ✅ | site Minha conta |
| Fornecedores | Avaliação de fornecedores | ✅ | src/compras.js (migração 063_compras_avaliacao_fornecedores): notas 1–5 (prazo, qualidade, preço, atendimento) ao receber pedido ou concluir OS, média e histórico, anular com motivo; Compras › ⭐ Avaliação de fornecedores, fichas do pedido/OS/fornecedor; test/compras-avaliacao.test.js; docs/COMPRAS-ESTOQUE.md |
| Multas | Lançamento, identificação do condutor e prazo | ✅ | migração 032 |
| Multas | Repasse ao cliente | ✅ | src/frota |
| Multas | Consulta automática SENATRAN/DETRAN | ⛔ | depende de credencial/convênio |
| Sinistros | Registro de sinistro com fotos, B.O., franquia e andamento | ✅ | src/frota/sinistros.js (migração 048): SIN-00001 por empresa, tipo, data/local, B.O., condutor, terceiros, franquia/valores; fluxo aberto → análise → aguardando seguradora → aprovado → indenizado/negado → encerrado/cancelado com histórico; test/sinistros.test.js; Playwright |
| Sinistros | Ligação com cliente (CRM), saída da Frota, contrato/reserva e OS do conserto (M09) | ✅ | sugestão por data (fleet_uses), contrato pelo número, botão "Abrir OS de sinistro"; test/sinistros.test.js |
| Sinistros | Decisões com dinheiro só humanas (indenização, cobrar cliente) e conta a receber em aberto | ✅ | permissão sinistros.decidir (HUMAN_ONLY, Lion bloqueado); fin_entries source=sinistro em aberto e oculta; test/sinistros.test.js |
| Sinistros | Carro "Sinistrado" (indisponível) na Frota | ✅ | nova situação em src/frota/store.js; imobilizar/liberar; test/sinistros.test.js |
| Sinistros | Anexos (fotos, B.O., laudos) cifrados e no backup | ✅ | DATA_DIR/sinistros + backup-arquivos.js; test/sinistros.test.js |
| Seguros | Apólices, vigência, coberturas e acionamentos | ✅ | apólice por veículo ou de frota com seguradora, corretor, coberturas, franquia, prêmio; sinistro aciona a apólice vigente; vencimento do seguro da Frota sincronizado; test/sinistros.test.js; Playwright |
| Seguros | Alerta de apólices vencendo / vencidas sem renovação (lista e Painel) | ✅ | expiringPolicies (src/frota/sinistros.js), src/lion/dashboard.js (seguros); test/sinistros.test.js |
| Seguros | Conta a pagar do prêmio em aberto no Financeiro, sem contar duas vezes | ✅ | fin_entries source=seguro sem placa; rentabilidade ignora source=seguro; test/sinistros.test.js |
| Seguros | Integração com seguradoras/corretoras (aviso de sinistro, boletos) | ⛔ | nenhuma API/credencial disponível |
| Licitações | Funil de licitações | ✅ | src/licitacoes |
| Licitações | Contratos públicos, aditivos, reajustes, notas e atraso | ✅ | src/licitacoes |
| Licitações | Certidões com validade | ✅ | src/licitacoes |
| Financeiro | Cobranças e pagamentos por CPF/CNPJ | ✅ | src/financeiro.js |
| Financeiro | Importação de planilha | ✅ | src/financeiro.js |
| Financeiro | Lembrete automático de cobrança | ✅ | src/avisos.js |
| Financeiro | Financeiro do cliente/fornecedor no site | ✅ | portal /me/finance |
| Financeiro | Contas bancárias, caixa e conciliação | ✅ | src/caixa.js (migração 046), public/caixa.js; test/caixa.test.js (10 testes); Playwright (conta, movimento, transferência, OFX, conciliação) |
| Financeiro | Fluxo de caixa projetado | ✅ | projection em src/caixa.js; test/caixa.test.js (receber/pagar, vencidos, data do saldo negativo); Playwright (gráfico SVG) |
| Financeiro | Contas (corrente, poupança, caixa, aplicação, cartão) por CNPJ com saldo inicial; saldo = inicial + movimentações | ✅ | fin_accounts/balanceOf; test/caixa.test.js |
| Financeiro | Entradas/saídas com categoria gerencial e centro de custo | ✅ | createMovement; test/caixa.test.js |
| Financeiro | Transferência entre contas (duas movimentações ligadas, total mantido) | ✅ | transfer; test/caixa.test.js; Playwright |
| Financeiro | Estorno sem apagar (movimentação inversa, original marcada, auditado; reabre a cobrança baixada) | ✅ | reverseMovement; test/caixa.test.js; Playwright |
| Financeiro | Baixa de cobrança/pagamento escolhendo a conta (atômica; sem conta continua como antes) | ✅ | payEntry + PUT /api/financeiro/lancamentos/:id com account_id; test/caixa.test.js; Playwright |
| Financeiro | Importação de extrato OFX e CSV/XLSX sem duplicar (FITID por conta) | ✅ | importStatement/parseOfx/parseTable; test/caixa.test.js; Playwright (OFX) |
| Financeiro | Conciliação com sugestões (valor exato, data ±3 dias; movimentação ou cobrança em aberto), confirmar/lançar/ignorar/desfazer | ✅ | reconcileLine/ignoreLine/undoLine; test/caixa.test.js; Playwright |
| Financeiro | Plano de categorias gerencial de locadora, editável | ✅ | fin_categories/ensureCategories; test/caixa.test.js |
| Financeiro | Fluxo projetado 30/60/90/180 dias, diário/semanal/mensal, por conta/CNPJ, realizado, vencidos à parte, alerta de saldo negativo, gráfico SVG e tabela | ✅ | projection + public/caixa.js; test/caixa.test.js; Playwright |
| Financeiro | Saldo das contas e menor saldo em 30 dias no Painel do gestor | ✅ | src/lion/dashboard.js (caixa); test/caixa.test.js |
| Financeiro | Extrato direto do banco (API/Open Finance, busca automática) | ⛔ | depende da escolha do banco e das credenciais (P-05) |
| Financeiro | Pix/boleto com baixa automática | 🟡 | gateway escolhido: Asaas (sal/GATEWAY-PAGAMENTO.md); src/pagamentos/ (migração 077), webhook autenticado e idempotente, test/pagamentos.test.js; falta o dono abrir a conta e colar a chave (P-05) |
| Faturamento | Fatura interna com numeração própria por CNPJ | ✅ | src/faturamento.js (migração 043, UNIQUE(entity_id, number)); test/faturamento.test.js (sequências independentes por CNPJ; cancelada mantém o número e não é reaproveitada); Playwright |
| Faturamento | Continuação da numeração por CNPJ informada pelo administrador (recusa voltar ou reaproveitar) | ✅ | entity_numbering + setNumbering (só admin, auditado); test/faturamento.test.js (5001, 5002, recusa ≤ último usado); Playwright (aba Numeração) |
| Faturamento | Itens, desconto e totais calculados no servidor | ✅ | cleanItems/issueInvoice (quantidade fracionada em milésimos); test/faturamento.test.js (total do navegador ignorado) |
| Faturamento | Escolha do CNPJ emissor, cliente por CPF/CNPJ com busca no CRM, placa, competência e contrato | ✅ | issueInvoice + /api/faturamento/busca; test/faturamento.test.js (placa, competência, contrato inexistente, CNPJ de outra empresa recusado); Playwright |
| Faturamento | Fatura impressa/PDF congelada com dados do CNPJ emissor e código SHA-256 (observações internas nunca saem) | ✅ | invoicePrintPage; test/faturamento.test.js (HTML escapado, CNPJ emissor, sem observação interna, congelada após mudar a empresa); Playwright |
| Faturamento | Cobrança no Financeiro criada, cancelada e paga junto com a fatura | ✅ | createEntry/updateEntry (source faturamento); test/faturamento.test.js |
| Faturamento | Baixa da fatura com recibo automático do saldo | ✅ | markPaid; test/faturamento.test.js; Playwright |
| Faturamento | Recibo separado de fatura e de nota fiscal (numeração própria, avulso ou da fatura até o saldo, valor por extenso, cancelamento com motivo) | ✅ | issueReceipt/cancelReceipt/receiptPrintPage; test/faturamento.test.js; Playwright (recibo avulso) |
| Faturamento | Registro de nota fiscal já emitida (número, série, data, código, valor, PDF/XML cifrado, anulação do registro) | ✅ | registerNf/voidNf/readNfFile (pasta faturamento no backup); test/faturamento.test.js (arquivo cifrado no disco, download igual ao original, XML aceito, nota repetida recusada); Playwright |
| Faturamento | Filtros, cartões (a receber, vencidas, emitido e recebido no mês, por CNPJ) e cartão no Painel do gestor | ✅ | listInvoices/summary/companySummary; test/faturamento.test.js |
| Faturamento | Permissões próprias (só pessoas; Lion nunca emite/cancela) e isolamento entre empresas | ✅ | faturamento.ver/faturamento.emitir em HUMAN_ONLY; toggle em Ajustes › Usuários; test/faturamento.test.js |
| Faturamento | Migração da sequência de faturas do LOCAVIA | ⛔ | o mecanismo existe (aba Numeração); faltam os números finais de cada CNPJ (P-04) |
| Faturamento | Emissão eletrônica de NFS-e a partir da fatura | ⛔ | depende do certificado digital e da prefeitura (P-11); não é simulada, só se registra a nota emitida fora |
| Faturamento | Envio da fatura ao cliente (WhatsApp/e-mail) | ✅ | src/faturamento.js sendInvoice: link próprio da página para imprimir (90 dias, hash, revogável), WhatsApp do sistema (avisos) e SMTP; sem configuração recusa e não registra; histórico da fatura e audit; test/faturamento-estorno-envio.test.js; docs/FATURAMENTO.md |
| Faturamento | Boleto/Pix na fatura com baixa automática | 🟡 | bloco 💳 Cobrança na fatura e na página pública; baixa só com valor exato, divergência vai para conciliação; falta conta/chave do Asaas (P-05) |
| Contratos/Frota | Caução no cartão (pré-autorização) na saída do carro, captura total/parcial com motivo ou liberação por pessoa | 🟡 | src/frota/caucao.js e src/pagamentos/preautorizacao.js (migração 085), alerta de expiração, caução manual; test/caucao.test.js; falta a chave do Asaas (P-05) e o MCC 7512 para 25 dias |
| Faturamento | Estorno de baixa (desfazer fatura paga) | ✅ | src/faturamento.js reverseBaixa (migração 063_faturamento_estorno_envio): motivo obrigatório, recibo "estornado" mantém o número, fatura volta a receber, cobrança reaberta, baixa com conta recebe estorno pelo Caixa (reverseMovement), divergência na Contabilidade; test/faturamento-estorno-envio.test.js; docs/FATURAMENTO.md |
| Contabilidade | Plano de contas e lançamentos contábeis | ✅ | src/contabilidade.js (migração 052): plano hierárquico (tipo, natureza, analítica/sintética, ativa, código do contador; nada se apaga), plano sugerido para locadora só por clique (não automático), importar/exportar CSV; partidas dobradas com débitos = créditos conferido, rascunho → lançado, estorno sem apagar; test/contabilidade.test.js; Playwright |
| Contabilidade | Geração assistida de lançamentos a partir do Financeiro, caixa e faturamento | ✅ | de-para configurável (categoria, conta bancária, origem da cobrança, regras gerais); generate() cria só RASCUNHOS, idempotente (source_key única), pendências e divergências; lançamento humano um a um ou em lote; test/contabilidade.test.js |
| Contabilidade | Fechamento do mês por CNPJ | ✅ | closePeriod/reopenPeriod: mês fechado trava lançar, estornar e gerar; recusa com rascunhos; reabrir só o administrador com motivo (acc_period_log + auditoria); test/contabilidade.test.js; Playwright |
| Contabilidade | DRE e balancete | ✅ | balancete de verificação (saldo anterior, débitos, créditos, saldo atual; sintéticas somadas; débitos = créditos), DRE gerencial, razão por conta; tela, impressão (HTML), CSV e XLSX (writeXlsx em src/core/xlsx.js); test/contabilidade.test.js; Playwright |
| Contabilidade | Exportação para o contador | 🟡 | layout genérico (CSV/XLSX de lançamentos por partida + plano CSV, docs/CONTABILIDADE.md); layout específico do sistema do contador (Domínio etc.) e plano oficial dependem do contador (P-18) |
| Contabilidade | Permissões só humanas e isolamento por empresa | ✅ | contabil.ver/lancar/fechar (HUMAN_ONLY; Lion bloqueado); company_id em todas as consultas; cartão no Painel (rascunhos, último mês fechado); test/contabilidade.test.js |
| Contabilidade | Escrituração oficial e transmissão (SPED Contábil/ECD, ECF) | ⛔ | fora do escopo do sistema: feito pelo contador; o sistema só gera a contabilidade gerencial e os arquivos de apoio |
| Contabilidade | Depreciação, provisões e encerramento do resultado automáticos | ✅ | src/contabilidade.js (migração 068), 🔒 Fechamento › 🗓️ Fechamento do mês: tudo rascunho e idempotente; depreciação dos veículos (valor/data de compra da Frota; parâmetros informados pela empresa) + atalho do Patrimônio; provisões por modelo (folha informada, recebíveis vencidos, valor fixo; reversão opcional); encerramento pela DRE contra a conta de apuração, recusa se o resultado mudou, complementar, bloqueio opcional; números a conferir com o contador (P-18); test/contabilidade-encerramento.test.js. Carro vendido fica pendente (a Frota não guarda a data de venda) |
| Fiscal | Regime tributário por CNPJ e período (Simples, Presumido, Real) | ✅ | cadastro do histórico e regimeAt (M07, test/empresas.test.js) usados pela apuração do M16 (troca de regime por período coberta em test/fiscal.test.js); o regime real de cada CNPJ depende do contador (P-11/P-16) |
| Fiscal | Tabelas tributárias versionadas (Simples por anexo, Presumido, Real referência, ISS por município, IBS/CBS) | ✅ | src/fiscal.js (migração 053): versão por "vale a partir de", correção guarda a anterior, conferência por pessoa; referência só por clique com fonte legal e "conferir com o contador" (Simples Anexos I e III, Presumido, Real, IBS/CBS 2026; o duvidoso em branco); test/fiscal.test.js; Playwright |
| Fiscal | Tipos de receita (compõe receita bruta, ISS, anexo do Simples) e tipo nos itens das faturas | ✅ | fiscal_revenue_types (sim/não/a definir) e invoice_items.fiscal_revenue_type (padrão locação; troca auditada); test/fiscal.test.js |
| Fiscal | Apuração estimada mensal/trimestral por CNPJ conforme o regime do período | ✅ | computeAssessment: receita das faturas por tipo (competência ou caixa), RBT12 (com meses informados e início de atividade), alíquota efetiva do Simples, PIS/COFINS/ISS e IRPJ/CSLL trimestrais do Presumido, Real só com resultado da Contabilidade (M15), vencimentos; ESTIMATIVA para o contador; test/fiscal.test.js; Playwright |
| Fiscal | Fotografia da apuração (rascunho → conferido por pessoa; nunca "pago") | ✅ | fiscal_assessments; nova substitui a anterior (guardada); conferir só com fiscal.gerenciar (Lion bloqueado); test/fiscal.test.js |
| Fiscal | Guias pagas (registro manual, comprovante cifrado) e diferença estimado × pago | ✅ | fiscal_payments (anular com motivo, nada apagado; pasta fiscal no backup); differences(); test/fiscal.test.js; Playwright |
| Fiscal | Calendário de obrigações por regime com alerta no Painel | ✅ | fiscal_obligations configuráveis (dia, último dia útil, antecipa/adia fim de semana; feriados não); calendário e cartão no Painel; test/fiscal.test.js |
| Fiscal | Transição IBS/CBS | 🟡 | painel de SIMULAÇÃO sobre a receita dos últimos 12 meses (simulateReform; test/fiscal.test.js); só o ano-teste 2026 com valor de referência (EC 132/2023, LC 214/2025); alíquotas de 2027 em diante, créditos e regras de transição dependem do contador e de regulamentação |
| Fiscal | Permissões só humanas e isolamento por empresa | ✅ | fiscal.ver/gerenciar (HUMAN_ONLY; Lion bloqueado); company_id em todas as consultas; test/fiscal.test.js |
| Fiscal | Emissão de NFS-e | ⛔ | bloqueado — P-11 (certificado digital, webservice da prefeitura e regime confirmado); só o registro manual da nota emitida fora (M06) |
| Fiscal | Geração de DAS/DARF e transmissão de declarações (PGDAS-D, DCTFWeb, EFD, ECF) | ⛔ | fora do escopo: feito pelo contador nos sistemas oficiais; o sistema só estima e organiza |
| RH | Cadastro de colaboradores e documentos | ✅ | src/rh.js (migração 050): colaborador com cargo, setor, empresa empregadora, unidade, vínculo, admissão/desligamento (fica inativo), WhatsApp e usuário ligado; documentos cifrados com validade (CNH/ASO obrigatória) e arquivamento; test/rh.test.js; Playwright |
| RH | Dados sensíveis só para quem gerencia o RH (CPF, salário, banco cifrado) | ✅ | permissões rh.ver/rh.gerenciar/rh.aprovar_ferias (HUMAN_ONLY, Lion bloqueado); campos escondidos na API; test/rh.test.js |
| RH | Alertas de CNH/ASO e documentos vencendo | ✅ | documentsExpiring (30 dias; só ativos); aba "Documentos a vencer" e cartão no Painel; test/rh.test.js |
| RH | Férias: períodos aquisitivos, saldo, concessivo e aprovação humana | ✅ | vacationPeriods (12 meses, art. 130 da CLT, vencendo/vencida); approveVacation só com rh.aprovar_ferias; test/rh.test.js; Playwright |
| RH | Férias conforme a CLT (arts. 130, 133–137, 143, 145) e recesso do estágio (Lei 11.788, art. 13) | ✅ | src/rh.js (migração 079): faltas, fracionamento, início vedado antes de feriado/DSR, aviso de 30 dias, abono, data-limite e estimativa de pagamento; test/rh-ferias.test.js; pontos para a contabilidade em docs/RH-FERIAS.md |
| RH | Afastamentos, atestados, licenças e faltas | ✅ | hr_leaves com período e anexo cifrado, cancelamento sem apagar; test/rh.test.js |
| RH | Ponto: importação de arquivo e resumo mensal de horas | ✅ | importPonto CSV/XLSX sem duplicar (une as marcações), monthSummary; test/rh.test.js; Playwright. Não é REP/AFD certificado (controle interno) |
| RH | Horas extras e banco de horas | ✅ | Jornada contratual no cadastro; espelho de ponto do mês imprimível (trabalhadas, faltas/atrasos, extras em dia útil e domingo/feriado, noturnas com hora reduzida opcional) a partir do ponto importado; regras por empresa vazias/desligadas por padrão com referência legal sem impor; banco de horas com apuração, folga, ajuste com motivo, cancelamento sem apagar, vencimento e alerta; restrito só vê as suas unidades; nada vai para a folha (migração 075, src/rh.js, test/rh-banco-horas.test.js, docs/RH.md) |
| RH | Ponto eletrônico certificado (REP/AFD, Portaria MTP 671/2021) | ⬜ | fora do escopo: o ponto é importação para controle interno (docs/RH.md) |
| RH | Folha de pagamento | ⬜ | fase posterior (salário, INSS, IRRF, FGTS, eSocial, holerite) |
| Jurídico | Processos judiciais/administrativos com prazos e andamentos | ✅ | src/juridico.js (migração 051): número CNJ com dígito verificador módulo 97, tipo, polo, partes ligadas ao CRM/RH ou texto livre, empresa do grupo, tribunal/vara/comarca, advogado interno ou externo (OAB), valor da causa, risco informativo, situação com resultado, andamentos manuais (riscar sem apagar); test/juridico.test.js; Playwright |
| Jurídico | Prazos e audiências com alerta (vencidos, 7 dias) e tarefa para o responsável | ✅ | alerts() e aba Prazos e audiências; cartão no Painel; tarefa criada/concluída com o prazo (src/tarefas.js); test/juridico.test.js; Playwright |
| Jurídico | Custos, honorários, acordos e condenações com lançamento em aberto no Financeiro | ✅ | addCost: acordo/condenação exigem confirmação humana; fin_entries source='juridico', em aberto, exige financeiro.editar, nunca pago; test/juridico.test.js |
| Jurídico | Documentos e peças cifrados, ligação com contrato, sinistro e multa | ✅ | DATA_DIR/juridico cifrado (backup dos arquivos), arquivar sem apagar; referências só da mesma empresa; test/juridico.test.js |
| Jurídico | Modelos de documentos jurídicos | ✅ | legal_templates com campos {{...}} no mesmo motor do contrato (renderMarkup, valores escapados), documento gerado congelado com SHA-256 para imprimir; nada é enviado; test/juridico.test.js; Playwright |
| Jurídico | Permissões só humanas e isolamento por empresa | ✅ | juridico.ver/juridico.gerenciar (HUMAN_ONLY; Lion bloqueado); company_id em todas as consultas; test/juridico.test.js |
| Jurídico | Integração com tribunais (PJe, intimações, Diário Oficial) | ⛔ | não há API/credencial disponível; andamentos e prazos são lançados à mão |
| Jurídico | Cálculo automático de prazos processuais (dias úteis, feriados forenses) | ✅ | src/juridico.js countDeadline/suggestDeadline (migração 063_juridico_prazos_feriados): CPC arts. 219/224, feriados nacionais fixos e móveis, recesso 20/12–20/01 (art. 220), prazo em dobro, feriados locais por comarca cadastrados pela empresa; data sugerida editável e "conferir no tribunal"; test/juridico-prazos.test.js; docs/JURIDICO.md |
| Compliance/LGPD | Consentimento, relatório do titular e anonimização | ✅ | src/privacy.js, src/crm/lgpd.js |
| Compliance/LGPD | Registro de auditoria das ações | ✅ | audit() em src/core/tenancy.js |
| Compliance/LGPD | Matriz de riscos (probabilidade × impacto, nível, mapa de calor 5×5, revisão periódica, tarefa de mitigação, histórico) | ✅ | src/compliance.js (migração 057); riskLevel/heatmap/reviewRisk/createRiskTask; sugestões só como rascunho; test/compliance.test.js; Playwright |
| Compliance/LGPD | Políticas de retenção configuráveis por categoria de dado com relatório do que passou do prazo (sem apagar nada) | ✅ | compliance_retention; retentionReport só lê (teste confere que nenhuma linha some e ninguém é anonimizado); test/compliance.test.js; Playwright |
| Compliance/LGPD | Prazos de guarda definidos e confirmados (contador/jurídico) | ⛔ | P-17: os prazos começam vazios; o dono, o contador e o jurídico preenchem na tela |
| Compliance/LGPD | Registro de incidentes de segurança/LGPD (comunicação à ANPD só registrada) | ✅ | compliance_incidents com histórico; nada é enviado; test/compliance.test.js; Playwright |
| Tecnologia/Segurança | Login com bloqueio por tentativas e sessões | ✅ | src/core/sessions.js |
| Tecnologia/Segurança | Permissões por função e por pessoa | ✅ | src/core/permissions.js |
| Tecnologia/Segurança | Permissões por setor e unidade | ✅ | Unidade em frota, OS, sinistros, combustível, logística, multas, caixa, financeiro, faturamento, RH, compras/estoque, patrimônio e assistência (src/core/escopo.js); setor nas tarefas; admin, não restritos, Lion e automações veem tudo; test/isolamento.test.js, test/escopo-modulos.test.js |
| Tecnologia/Segurança | Criptografia de documentos e segredos | ✅ | src/crm/documents.js, src/core/segredos.js |
| Tecnologia/Segurança | Backup do banco e dos arquivos com chaves de recuperação | ✅ | src/backup.js, src/backup-arquivos.js |
| Tecnologia/Segurança | Autenticação em dois fatores para a equipe | ✅ | src/core/twofa.js: TOTP RFC 6238 (vetores da RFC testados), opcional por pessoa e desligada por padrão, segredo cifrado, 10 códigos de recuperação com hash, bloqueio de código repetido e de tentativas, o administrador zera com a própria senha e auditoria; o login de quem não tem 2FA não muda (test/compliance-login.test.js sobe o servidor); test/compliance.test.js; Playwright |
| Tecnologia/Segurança | 2FA obrigatória para administradores | ✅ | migração 082: configuração no próprio login (QR, código, códigos de recuperação), até 3 adiamentos em 7 dias, válvula de emergência ZAPDESK_2FA_EMERGENCIA_OFF; test/compliance-login.test.js |
| Comunicação | E-mail de cada pessoa dentro da plataforma (receber, enviar, histórico e anexos) | ✅ | src/email.js (migração 076), public/email.js (📧), IMAP/SMTP da própria caixa, senha cifrada, só o dono da caixa acessa; test/email.test.js; cada pessoa cadastra a própria caixa |
| Tarefas e setores | Tarefas internas com responsável, prazo, prioridade e setor | ✅ | src/tarefas.js; test/tarefas.test.js; docs/TAREFAS.md |
| Tarefas e setores | Visibilidade por setor e histórico/comentários | ✅ | test/tarefas.test.js |
| Tarefas e setores | Vínculo da tarefa com cliente/placa/contrato e atalhos a partir dessas telas | ✅ | botões data-tk-new em Frota, Clientes e Contratos; testado com Playwright |
| Tarefas e setores | Tarefas recorrentes | ✅ | migração 040; test/tarefas.test.js |
| Tarefas e setores | Anexos cifrados | ✅ | test/tarefas.test.js (cifrado no disco, visibilidade) |
| Tarefas e setores | Tarefas no Painel do gestor | ✅ | src/lion/dashboard.js (tarefas) |
| Tarefas e setores | Checklist dentro da tarefa | ✅ | migração 041; test/tarefas.test.js; Playwright |
| Tarefas e setores | Aviso de tarefa por WhatsApp para a equipe | ✅ | src/rh.js (taskAssigned via onAssign de src/tarefas.js): WhatsApp do colaborador ligado ao usuário; ajuste da empresa desligado por padrão (só o admin liga), fila com ritmo (20 s, 30/h) e registro em hr_task_notices; testado com envio falso (test/rh.test.js). Envio real ainda não foi testado com o WhatsApp de produção |
| Tarefas e setores | Chat interno da equipe | ✅ | src/team.js |
| Marketing | Disparos em massa com opt-out | ✅ | src/broadcast.js |
| Marketing | Avaliação no Google pós-atendimento | ✅ | src/avaliacao.js |
| Marketing | Site institucional | ✅ | site-aluguenasal/ |
| Marketing | Campanhas/cupons e origem dos leads | ✅ | src/marketing.js, public/marketing.js (📣 Marketing), migração 065, test/marketing.test.js, docs/MARKETING.md: campanhas com link UTM e custo por lead (investido informado ÷ leads); cupons com validade/limite/categorias e desconto só SUGERIDO (preço, contrato e fatura não mudam); origem automática pela página do chat/formulários do site (utm_*, cupom, gclid/fbclid) e pelo código na 1ª mensagem do WhatsApp, marcação manual; relatório por origem/campanha até faturas. Fora: origem na ficha do CRM/pedido, cupom aplicado na cotação, investimento puxado das plataformas de anúncio |
| Planejamento | Centros de custo hierárquicos por empresa, com unidade opcional (desativar, nunca apagar) | ✅ | cost_centers (migração 055, src/orcamento.js); ligados ao campo de centro de custo do caixa pelo código/nome, sem coluna nova no Financeiro; test/orcamento-bi.test.js; Playwright |
| Planejamento | Orçamento anual por versões: mês × categoria × centro de custo, rascunho → aprovado só por pessoa (total conferido), aprovado travado, revisão = nova versão | ✅ | budgets/budget_lines; orcamento.aprovar (HUMAN_ONLY); TOTAL_DIVERGENTE, VERSAO_TRAVADA, substituída ao aprovar a revisão; test/orcamento-bi.test.js; Playwright |
| Planejamento | Orçamento a partir do realizado do ano anterior ± %, cópia de versão e importação/exportação XLSX | ✅ | createBudget (origem realizado/copia), importBudget/exportBudget (conferir antes, nada gravado com erro); test/orcamento-bi.test.js |
| Planejamento | Orçado × realizado (caixa ou competência), variação R$/% no mês e acumulado, estouros, drill-down, gráfico SVG e exportação | ✅ | compare/drill/compareFile em src/orcamento.js; public/orcamento.js; test/orcamento-bi.test.js (agregação na base caixa, categoria-mãe, centro pelo código, estorno, transferência); Playwright. A base competência depende do de-para da Contabilidade |
| Planejamento | Cartão do Painel: variação do mês contra o orçamento aprovado | ✅ | companySummary (src/orcamento.js), src/lion/dashboard.js (orcamento); test/orcamento-bi.test.js |
| BI | Painel do gestor com indicadores de várias áreas | ✅ | src/lion/dashboard.js |
| BI | Relatórios exportáveis por período (CSV/XLSX) | ✅ | hub 📈 Relatórios (src/orcamento.js REPORTS): faturamento, contas a receber/pagar, fluxo de caixa, movimentações, rentabilidade, ocupação, OS, compras, sinistros, multas, combustível, headcount, prazos jurídicos, DRE, orçado × realizado; relatorios.ver + permissão de cada módulo; test/orcamento-bi.test.js; Playwright |
| BI | Gráficos dos relatórios (SVG, sem biblioteca externa) | ✅ | public/orcamento.js (barras horizontais e orçado × realizado mensal); Playwright |
| Precificação | Tabela de preços (categorias, km, proteções, adicionais) | ✅ | src/lion/catalog.js |
| Precificação | Preços sugeridos | ✅ | src/lion/suggested-prices.js |
| Precificação | Custo mensal por carro de cada categoria (rentabilidade da Frota + depreciação informada; sem carro, custo da Tabela de preços) e ponto de equilíbrio | ✅ | src/precificacao.js (migração 056, price_rules); carro ligado à categoria pelo código/nome/apelidos; test/precificacao.test.js; Playwright |
| Precificação | Ocupação por categoria: 30/90 dias, mês a mês (12 meses), mesmo mês do ano passado e futura pelos pedidos confirmados | ✅ | analyzeCategory/forwardOccupancy; test/precificacao.test.js; Playwright |
| Precificação | Regras por categoria: margem alvo, piso (nunca violado), teto, faixas de ocupação, temporadas/feriados, antecedência, descontos semanal/mensal | ✅ | price_rules/price_seasons; computePrice/bandAdjust/seasonAdjust/leadAdjust; precos.aprovar (HUMAN_ONLY); test/precificacao.test.js; Playwright |
| Precificação | Sugestão explicada (custo, margem, ocupação, sazonalidade) com comparação e impacto estimado; simulador | ✅ | price_suggestions (pendente → aceita/rejeitada/ignorada/substituída); simulate; test/precificacao.test.js; Playwright |
| Precificação | Aceite humano grava a diária na Tabela de preços (saveCategory) com histórico; nunca automático; cotação já feita mantém o preço | ✅ | acceptSuggestion (PRECO_MUDOU, VALOR_DIVERGENTE), price_history (inclui edição manual), Lion bloqueado; test/precificacao.test.js; Playwright |
| Precificação | Cartão no Painel (abaixo do piso, sugestões pendentes) e relatório no hub de BI | ✅ | companySummary, REPORTS 'precificacao'; test/precificacao.test.js; Playwright |
| Precificação | Comparação com preços de mercado/concorrentes | ⛔ | depende de fonte externa de dados (nada é inventado) |
| Rastreamento | Integração com a API de rastreamento contratada | ⛔ | falta saber o fornecedor e a credencial (P-06) |
| Combustível/Pedágio | Lançamento de abastecimentos e pedágios por placa | ✅ | src/frota/combustivel.js (migração 054); data/hora, km (sobe o km do carro), litros, valor, combustível, posto, cartão, quem abasteceu, tanque cheio; cancelar sem apagar; test/combustivel-logistica.test.js; Playwright |
| Combustível/Pedágio | Consumo km/l entre tanques cheios e alertas (consumo fora da média, km regressivo, acima do tanque) | ✅ | consumption() em src/frota/combustivel.js; tank_liters opcional no veículo; bloco no detalhe do veículo (public/combustivel.js); test/combustivel-logistica.test.js |
| Combustível/Pedágio | Pedágio ligado a quem estava com o carro e repasse ao cliente (conta a receber só por pessoa, em aberto, oculta) | ✅ | whoHadIt (fleet_uses) + chargeTolls (source='pedagio', exige financeiro.editar); test/combustivel-logistica.test.js |
| Combustível/Pedágio | Importação CSV/XLSX do arquivo da operadora (colunas por título, conferência, sem duplicar, relatório de erros) | ✅ | importFile em src/frota/combustivel.js; fleet_cost_imports; test/combustivel-logistica.test.js; Playwright |
| Combustível/Pedágio | Combustível e pedágios na rentabilidade por carro, sem contar duas vezes | ✅ | src/frota/rentabilidade.js (fuel_cents, tolls_cents; payable combustivel/pedagio fora; repasse como receita); test/combustivel-logistica.test.js |
| Combustível/Pedágio | Integração automática com operadoras de cartão de combustível e tag (Sem Parar, ConectCar, Veloe, Ticket Log…) | ⛔ | nenhuma API disponível; só importação do arquivo exportado |
| Logística | Agenda de entrega/retirada de veículos com motorista | ✅ | src/frota/logistica.js (migração 054); agendada → em rota → concluída/cancelada, motorista colaborador/usuário/nome, km e combustível, vistoria do dia, tarefa do motorista, visão por dia; permissões logistica.ver/gerenciar; test/combustivel-logistica.test.js; Playwright |
| Logística | Sugestões a partir das reservas e devoluções previstas | ✅ | src/frota/logistica.js suggestions() + local de entrega/retirada no pedido (src/lion/reservations.js, migração 074): modo na loja/unidade ou no endereço, unidade, endereço, referência, mapa, horário e taxa informada, fora do hash da proposta aprovada e no histórico; sugestão com endereço/horário/unidade, saída ligada ao pedido sugere a retirada no endereço, tarefa aceita ligada ao pedido; cartão 📍 no pedido (public/reserva-local.js); test/reserva-local-entrega.test.js; Playwright |
| Qualidade/Treinamento | Materiais de treinamento (texto, link, PDF ou vídeo curto) por setor/cargo, com versão e data de revisão | ✅ | src/qualidade.js (migração 061), qa_materials + qa_material_versions; arquivo cifrado em DATA_DIR/qualidade (pasta no backup dos arquivos); mudança de conteúdo gera versão nova e pede revisão; arquivar sem apagar; test/qualidade.test.js; Playwright |
| Qualidade/Treinamento | Questionário simples opcional com nota mínima (gabarito só para quem gerencia; tentativa reprovada registrada) | ✅ | parseQuiz/completeMaterial em src/qualidade.js; test/qualidade.test.js (gabarito ausente da API para atendente e Lion, 50% = mínima aprova); Playwright |
| Qualidade/Treinamento | Trilhas por setor/cargo, obrigatória ou opcional, com prazo para novos colaboradores contado da admissão do RH (vínculo usuário ↔ colaborador; sem vínculo, da criação da trilha) | ✅ | qa_tracks, profileOf/trackProgress; aba 🧭 Minhas trilhas e 🛤️ Trilhas (public/qualidade.js); test/qualidade.test.js (atrasada pela admissão, cargo do RH, setor do atendimento sem vínculo); Playwright |
| Qualidade/Treinamento | Registro de capacitação: quem concluiu qual versão e quando, com "li e entendi"; cada pessoa conclui só por si (nem gestor nem Lion concluem por ninguém) | ✅ | qa_completions; rota usa o usuário da sessão (user_id enviado é ignorado); test/qualidade.test.js |
| Qualidade/Treinamento | Treinamentos externos/presenciais lançados pelo gestor, com carga horária, certificado anexado (cifrado), validade e aviso de vencimento (30 dias) | ✅ | qa_external, externalExpiring; selo do botão, Indicadores e cartão do Painel; test/qualidade.test.js (certificado cifrado, só a pessoa e quem vê tudo abrem); Playwright |
| Qualidade/Treinamento | POPs versionados com aceite obrigatório de cada versão nova pelas pessoas do setor | ✅ | qa_pops, qa_pop_versions, qa_pop_acks; publishPopVersion/acceptPop (aceite de versão antiga recusado); test/qualidade.test.js; Playwright |
| Qualidade/Treinamento | Não conformidades (descrição, setor, origem, gravidade, responsável, ação corretiva, prazo, eficácia verificada) com tarefa em 📋 Tarefas | ✅ | qa_nonconformities + qa_nc_events; createTask (src/tarefas.js) para o responsável; eficaz encerra, ineficaz volta; cancelar com motivo sem apagar; test/qualidade.test.js; Playwright |
| Qualidade/Treinamento | Indicadores: % de trilhas obrigatórias concluídas por setor, treinamentos vencendo em 30 dias, não conformidades abertas/atrasadas; cartão no Painel | ✅ | trackStatsByDepartment/companySummary; aba 📈 Indicadores; src/lion/dashboard.js (qualidade); test/qualidade.test.js; Playwright |
| Qualidade/Treinamento | Permissões qualidade.ver e qualidade.gerenciar (só pessoas), audit() em toda mudança, isolamento por empresa, Lion só consulta | ✅ | src/core/permissions.js (qualidade.gerenciar em HUMAN_ONLY); colunas em Ajustes › Usuários; test/qualidade.test.js (outra empresa não vê nada; Lion recusado ao concluir/aceitar) |
| Qualidade/Treinamento | Aviso ativo de treinamento vencendo/vencido, trilha atrasada, POP pendente e não conformidade atrasada (interno/Web Push, resumo diário; WhatsApp/e-mail opcionais; desligado por padrão) | ✅ | src/qualidade.js (migração 066, qa_notices sem duplicar; rodada a cada 15 min, seg–sex 8h–18h Cuiabá; nunca grava envio sem canal configurado; mensagem só com nome e data); 🏅 Qualidade › Indicadores › Avisos ativos; test/qualidade-avisos.test.js |
| Qualidade/Treinamento | Certificado gerado pelo sistema para treinamento interno concluído (material aprovado ou trilha completa), com carga horária opcional, empresa do grupo e código de verificação | ✅ | src/qualidade.js (qa_certificates, /api/qualidade/certificados/:kind/:id e /verificar-certificado/:code; só a própria pessoa ou quem gerencia emite; registro adulterado não confere); test/qualidade-avisos.test.js |
| Marketplace/Franquias | Arquitetura de licenciamento: cada licenciado é uma empresa própria e isolada no modelo de multiempresa (sem usuários; a empresa 1 nunca é alterada) | ✅ | src/licenciamento.js (migração 062), createTenant/syncTenant; test/licenciamento.test.js (empresa nova ≠ 1, inativa fora de "ativo", nenhum usuário criado, empresa 1 idêntica) |
| Marketplace/Franquias | Cadastro de licenciados: razão social, fantasia, CNPJ conferido e único, contato da empresa, plano, contrato (início/fim, vencido marcado), observações e histórico | ✅ | lic_licensees + lic_events; aba 🤝 Licenciados (public/licenciamento.js); test/licenciamento.test.js; Playwright |
| Marketplace/Franquias | Responsável (nome, CPF, e-mail, telefone) cifrado no banco, fora do audit, do histórico e dos logs | ✅ | responsavel_enc (encrypt de src/crm/documents.js); test/licenciamento.test.js (nada em claro no banco, no audit_log nem em lic_events) |
| Marketplace/Franquias | Situação prospecção/ativo/suspenso/encerrado com histórico (ativar exige plano; suspender/encerrar exige motivo) | ✅ | setStatus em src/licenciamento.js; test/licenciamento.test.js; Playwright |
| Marketplace/Franquias | Documentos do licenciado cifrados (DATA_DIR/licenciamento, pasta no backup dos arquivos), abertura auditada, arquivar sem apagar | ✅ | lic_documents; FOLDERS em src/backup-arquivos.js; test/licenciamento.test.js (cifrado no disco, outra empresa e atendente recebem 403) |
| Marketplace/Franquias | Planos: módulos incluídos (lista dos módulos existentes) e limites de usuários, carros e unidades | ✅ | lic_plans; aba 📑 Planos; test/licenciamento.test.js (módulo inexistente recusado; mudança no plano propaga à empresa do licenciado) |
| Marketplace/Franquias | Valores dos planos: taxa de adesão, mensalidade, royalty e base | ⛔ | campos prontos e vazios ("definir (P-22)"), nada inventado; test/licenciamento.test.js. Falta a SAL definir o modelo comercial (P-22) |
| Marketplace/Franquias | Territórios por cidade/UF com aviso de conflito entre licenças ativas (acento e caixa ignorados; não bloqueia) | ✅ | lic_territories, territoryConflictsFor/listTerritories; aba 🗺️ Territórios e selo do botão; test/licenciamento.test.js; Playwright |
| Marketplace/Franquias | Exclusividade territorial: território por UF + municípios ou UF inteira; "avisar" (padrão) ou "bloquear"; relatório de sobreposições | ✅ | 126 src/licenciamento.js, GET /api/licenciamento/sobreposicoes; test/lic-regras.test.js |
| Marketplace/Franquias | Isolamento comercial: licenciado não vê dados de outro nem da SAL; licenciamento só na matriz (admin de outra empresa recebe 403) | ✅ | company_id por licenciado + test/isolamento.test.js; isMatriz em src/licenciamento.js; test/licenciamento.test.js (frota isolada entre matriz e licenciados; rotas 403) |
| Marketplace/Franquias | Indicadores por licenciado: usuários, carros e unidades em uso × limites do plano (somente leitura) | ✅ | usage/limitsOf/indicators; aba 📈 Indicadores; test/licenciamento.test.js; Playwright |
| Marketplace/Franquias | Módulos fora do plano bloqueados nas rotas para a equipe do licenciado (opção global desligada; nunca a empresa principal nem o atendimento) | ✅ | 126 ROTAS_MODULO + moduleAllowed; test/lic-regras-servidor.test.js |
| Marketplace/Franquias | Login e usuários do licenciado na própria empresa | ✅ | 111: equipe na empresa do licenciado, sem acesso às conversas da SAL |
| Marketplace/Franquias | Bloqueio automático ao passar dos limites do plano ("só avisar" padrão ou "bloquear"; exceção do admin da SAL com motivo) | ✅ | 126 src/licenciamento-regras.js; test/lic-regras.test.js |
| Marketplace/Franquias | Relatório de royalties/mensalidades "o que seria devido" sem gerar cobrança | ✅ | 119 (src/licenciamento-royalties.js); valores dependem de P-22 |
| Marketplace/Franquias | Permissões licenciamento.ver/gerenciar (só pessoas, só matriz), audit() em tudo, Lion só consulta contadores | ✅ | src/core/permissions.js (HUMAN_ONLY); colunas em Ajustes › Usuários; summary() para o Lion; test/licenciamento.test.js |
| Marketplace/Franquias | Contrato padrão de licenciamento/franquia | ⛔ | depende do jurídico (P-22) |
| Marketplace/Franquias | Marketplace (vitrine pública de licenciados/franquias) | ⬜ | fora do escopo da M22 |
| Central de integrações | Tela única de integrações (status, credenciais e logs) | ✅ | botão 🔌 Integrações (public/integracoes.js), src/integracoes.js (migração 060), rotas /api/integracoes; test/integracoes.test.js |
| Central de integrações | Levantamento de todas as integrações reais com status lido sem chamadas externas novas (WhatsApp QR, canal oficial, API do Claude, Dropbox backup/pastas/relatório, SMTP, avaliação no Google, chat do site, portal, MCP, Web Push, importações) | ✅ | CATALOG/detect() em src/integracoes.js; estado ao vivo do WhatsApp só lido do servidor (setProbe em src/server.js), sem servidor diz "indisponível" e nunca "conectado"; test/integracoes.test.js |
| Central de integrações | Cofre de credenciais por empresa: cifrado (AES-256-GCM amarrado a empresa/integração/campo), nunca devolve o valor (só data, autor e até 4 últimos), rotacionar e revogar sem apagar, audit() em toda mudança, leitura só por módulo do servidor | ✅ | integration_credentials; saveCredential/revokeCredential/readCredential; test/integracoes.test.js (valor ausente de todas as rotas, do banco, do audit e do log; Lion recusado; cifra de outra empresa não abre) |
| Central de integrações | Log de eventos de integração (sucesso/erro) com filtro, e logIntegration() chamada pelos módulos sem mudar o fluxo deles | ✅ | integration_logs, src/core/integracoes-log.js (mascara segredos, evita repetição, nunca lança erro); chamado no backup do banco e dos arquivos, conexão/queda do WhatsApp, envio de e-mail e relatório de saúde no Dropbox; test/integracoes.test.js |
| Central de integrações | Integrações futuras (M24) no catálogo como "bloqueada — aguardando P-xx", sem simular conexão (gateway P-05, rastreamento P-06, Clicksign P-07, WhatsApp oficial P-09, e-mail P-10, NFS-e P-11, SENATRAN/DETRAN P-12, plataformas de reserva) | ✅ | CATALOG (future); test/integracoes.test.js (todas bloqueadas, credencial guardada não "liga" nada) |
| Central de integrações | Permissão só humana (integracoes.gerenciar, HUMAN_ONLY; administrador por padrão), isolamento por empresa e Lion sem acesso ao cofre | ✅ | src/core/permissions.js; test/integracoes.test.js |
| Central de integrações | Cartão no Painel: integrações com erro nas últimas 24 h | ✅ | companySummary (src/integracoes.js), src/lion/dashboard.js (integracoes); test/integracoes.test.js |
| Central de integrações | Credenciais das integrações antigas (chave do Claude, senha do SMTP, canal oficial) no mesmo cofre | ✅ | 116 (src/core/cofre-instalacao.js) |
| Central de integrações | Botão "testar conexão agora" por integração | ✅ | src/integracoes-testar.js: só leitura (WhatsApp, Dropbox, SMTP verify, Asaas saldo), 10 s de prazo, 1 teste/30 s, auditado; test/integracoes-testar.test.js |
| SAL DOCS | Documentos criptografados com aprovação e Dropbox | ✅ | LION DOCS + pastas do Dropbox |
| SAL CONNECT | Hub de mensagens (WhatsApp, site, e-mail) | ✅ | WhatsApp, chat do site e e-mail (caixas pessoais e compartilhadas, migração 084), e-mails na ficha do CRM e na linha do tempo 360; test/email-compartilhada.test.js |
| SAL CLIENT | Portal do cliente (pedidos, documentos, financeiro) | ✅ | site Minha conta |
| SAL FLEET CLIENT | Portal da empresa cliente de frota (veículos, condutores, multas, faturas) | ✅ | src/portal/portais.js (migração 058), aba 🚚 Minha frota no site; test/portais.test.js (isolamento entre clientes, faturas/pedágios ocultos fora); Playwright |
| SAL FLEET CLIENT | Contratos e renovações, agenda de entregas/retiradas/manutenções e relatório de uso CSV | ✅ | src/portal/portais.js; test/portais.test.js (CSV e agenda só do próprio cliente); Playwright |
| SAL FLEET CLIENT | Motoristas cadastrados pelo cliente (CNH cifrada) com liberar/revogar acesso ao site | ✅ | customer_drivers + migração 058; test/portais.test.js (libera, revoga, outro cliente não mexe, arquivo cifrado) |
| SAL DRIVER | App/portal do motorista (checklist, ocorrências) | ✅ | aba 🪪 Motorista (carro atribuído, vistorias, agenda; ocorrência vira solicitação para a equipe); test/portais.test.js (não cria sinistro); Playwright. Motoristas da logística (colaboradores) ficam no ZapDesk |
| SAL OWNER | Portal do proprietário/investidor do veículo | ✅ | 119: regra por carro, "o que seria devido", documentos liberados |
| SAL PARTNER | Portal do fornecedor/parceiro | ✅ | site Minha conta (fornecedor) |
| SAL EXECUTIVE | Visão executiva no celular | ✅ | Painel da diretoria em /#diretoria: cartões grandes, sem tabelas, tela cheia até 600 px (Playwright 390x844), "Instalar como app" e "Enviar resumo" pelo compartilhamento do aparelho; além do Painel do gestor e do resumo diário no WhatsApp |

## Onda 1 das frentes paralelas (integrada em 19/12/2026)

| Módulo | Funcionalidade | Situação | Evidência |
|---|---|---|---|
| RH | Checklist de admissão e integração (modelo por empresa, quem/quando) | ✅ | src/rh-pessoal.js (089); test/people-pessoal.test.js; Playwright |
| RH | Checklist de desligamento com devolução conferida e revogação do acesso ao ZapDesk | ✅ | revokeAccess (089); test/people-pessoal.test.js |
| RH | EPI, uniformes, chaves e equipamentos entregues/devolvidos | ✅ | hr_issued_items (089); test/people-pessoal.test.js |
| RH | Solicitações do colaborador (atestado, ajuste de ponto, declaração) com aprovação | ✅ | hr_requests (089), aba 🙋 Minha área; test/people-pessoal.test.js |
| RH | Cargos e salários (CBO, faixa informada pela empresa) | ✅ | hr_positions (089); test/people-pessoal.test.js |
| RH | Exportação dos eventos do mês para a contabilidade (CSV) | ✅ | accountingCsv (089); test/people-pessoal.test.js |
| RH | ASO com tipo e periodicidade por cargo, alertas de vencendo/sem ASO/retorno | ✅ | hr_documents.aso_kind, hr_positions.aso_months (104); test/people-gestao.test.js |
| RH | Avaliação de desempenho periódica (autoavaliação + gestor, feedback, plano; não decide salário) | ✅ | src/rh-gestao.js (104); test/people-gestao.test.js; Playwright |
| RH | Escalas de trabalho por unidade (turnos, revezamento, conflitos; alertas só com parâmetro) | ✅ | src/rh-gestao.js (104), rh.escalas |
| RH | Férias coletivas (CLT 139–140) com proporcional, aviso e confirmação humana | ✅ | src/rh-gestao.js (104); cálculo a confirmar com a contabilidade |
| RH | Fechamento mensal com trava e reabertura justificada auditada | ✅ | src/rh-fechamento.js (104) |
| RH | Folha de pagamento / eSocial | ⛔ | contabilidade |
| RH | Ponto certificado REP/AFD | ⛔ | equipamento certificado |
| Financeiro | Régua de cobrança configurável (etapas, canais, pausa, prévia, histórico) | ✅ | src/cobranca.js (088); test/finance-cobranca.test.js; Playwright |
| Financeiro | Acordo de dívida com parcelamento e aprovação humana (financeiro.negociar) | ✅ | src/cobranca.js; test/finance-cobranca.test.js |
| Financeiro | Multa e juros por atraso conforme contrato (sem padrão; CDC art. 52 §1º para CPF) | ✅ | lateRules; test/finance-cobranca.test.js |
| Financeiro | Aging de recebíveis e contas a pagar (CSV, escopo de unidade) | ✅ | aging; test/finance-cobranca.test.js |
| Financeiro | Acordo sobre cobrança de fatura emitida (P-53: fatura "em acordo", volta a vencer se o acordo quebrar) | ✅ | 125/172 src/cobranca.js; test/frente125-opcoes.test.js, test/frente172-decisoes.test.js |
| Financeiro | Fluxo de caixa com cenários | ✅ | 103 (src/fin-gestao.js) |
| Financeiro | Conciliação por regras configuráveis | ✅ | 103 |
| Financeiro | Rateio entre centros de custo | ✅ | 103 |
| Financeiro | Adiantamentos e reembolsos da equipe | ✅ | 103 (src/fin-despesas.js) |
| Financeiro | Cartões corporativos | ✅ | 103 |
| Financeiro | Boleto/Pix nas parcelas do acordo | ⛔ | P-05 |
| Financeiro | Negativação e protesto | ⛔ | birô/cartório |
| SAL Security | Minhas sessões e aparelhos (encerrar uma ou as outras) | ✅ | src/seguranca.js (093); test/seguranca-login.test.js |
| SAL Security | Administrador vê e encerra sessões da equipe | ✅ | /api/seguranca/sessoes; test/seguranca-login.test.js |
| SAL Security | Expiração por inatividade configurável (desligada por padrão) | ✅ | sessionAlive; test/seguranca-login.test.js |
| SAL Security | Política de senha (só ao criar/trocar) | ✅ | validatePassword; testes |
| SAL Security | Bloqueio por tentativas configurável + desbloqueio pelo administrador | ✅ | login_unlocks; test/seguranca-login.test.js |
| SAL Security | Alerta de login em aparelho novo (auditoria; WhatsApp opcional) | ✅ | known_devices; test/seguranca-lgpd.test.js |
| SAL Security | Visualizador da auditoria com filtros e exportação | ✅ | /api/seguranca/auditoria; Playwright |
| SAL Security | LGPD: pedidos do titular com protocolo, prazo, identidade e resposta | ✅ | lgpd_requests; test/seguranca-lgpd.test.js |
| SAL Security | Trocar a própria senha exige a senha atual (erro não bloqueia o login) e encerra os outros aparelhos | ✅ | checkCurrentPassword (105); test/seguranca-r2-login.test.js |
| SAL Security | Sessão encerrada, senha trocada ou pessoa desativada derruba na hora o tempo real | ✅ | kickDeadSockets; test/seguranca-r2-login.test.js |
| SAL Security | LGPD: portabilidade estruturada (JSON/CSV) e registro de comunicação a quem recebeu os dados (art. 18 §6º) | ✅ | lgpd_request_communications (105); test/seguranca-r2-lgpd.test.js |
| SAL Security | Prazos regulamentares dos demais pedidos LGPD | ⛔ | ANPD |
| SAL Security | Encarregado (DPO) e canal público do titular | ⛔ | decisão do dono/jurídico |
| SAL Core | Perfis de permissão prontos aplicáveis | ✅ | perm_profiles (093); testes |
| SAL Core | Matriz usuário × permissão exportável | ✅ | /api/seguranca/matriz; testes |
| SAL Core | Usuários por empresa (lista, criação e edição isoladas) | ✅ | src/server.js /api/users (105); test/seguranca-r2-login.test.js |
| CRM | Classificação interna do cliente com critérios configuráveis (só informativa) | ✅ | src/crm/relacionamento.js (092); test/crm-relacionamento.test.js |
| CRM | Lista de restrição interna com aprovação humana (quem propõe não decide) | ✅ | crm_restrictions; test/crm-relacionamento.test.js |
| CRM | Duplicados e mesclagem auditada (25 referências, cópia guardada) | ✅ | crm_merges; test/crm-relacionamento.test.js |
| CRM | NPS pós-locação | ✅ | crm_nps; test/crm-relacionamento.test.js |
| CRM | Programa de fidelidade | 🟡 | configurável, desligado até a SAL definir níveis |
| CRM | Convite automático de NPS após a devolução | ✅ | 098/109 |
| CRM | Aviso de restrição na aprovação de reserva/emissão de contrato | ✅ | 102 |
| CRM | Consulta de crédito externa | ⛔ | birôs |
| SAL CLIENT | Minhas locações: histórico, 2ª via, pedido de prorrogação e avaliação | ✅ | src/portal/cliente.js; test/crm-relacionamento.test.js |
| SAL DRIVER | Checklist de retirada pelo celular | ✅ | POST /portal/api/me/motorista/checklist → vistoria de saída aguardando conferência (101); test/frota-cuidados.test.js |
| SAL OWNER | Extrato mensal de uso (CSV, sem repasse) | ✅ | ownerMonthCsv; test/crm-relacionamento.test.js |
| Comercial | Bloqueios de calendário por categoria/período | ✅ | src/rent/locacoes.js (086); test/rent-locacoes.test.js |
| Comercial | Mapa de disponibilidade categoria × dia com alerta de overbooking | ✅ | /api/rent/disponibilidade; Playwright |
| Comercial | Prorrogação com preço congelado e decisão humana | ✅ | rent_extensions; test/rent-locacoes.test.js |
| Comercial | Fechamento da locação (atraso, antecipação, km, combustível, avarias, lavagem) com conta a receber | ✅ | src/rent/fechamento.js; test/rent-locacoes.test.js |
| Comercial | Regras de devolução por categoria | ✅ | rent_rules |
| Comercial | Lista de espera com conversão em pedido | ✅ | rent_waitlist; test/rent-locacoes.test.js |
| Comercial | Tarifa semanal/mensal e temporada na cotação | ✅ | 102: semanal/mensal opcional (desligada); temporadas na frente 110 |
| Comercial | Disponibilidade por unidade | ✅ | 102 (mapa pela Frota/unidade) |
| Comercial | Troca de categoria com diferença de valor | ✅ | 102 (src/rent/troca.js) |
| Comercial | Política de devolução antecipada e franquia por proteção | ⛔ | jurídico/dono |
| SAL DOCS | Repositório central de documentos da empresa (pastas, DOC-00001) | ✅ | src/ged/store.js (090); test/sal-docs.test.js; Playwright |
| SAL DOCS | Versões de documento com SHA-256 | ✅ | ged_versions |
| SAL DOCS | Validade, aviso e tarefa de renovação | ✅ | createRenewalTask |
| SAL DOCS | Etiqueta de confidencialidade | ✅ | canSeeDoc |
| SAL DOCS | Trilha de acesso (viu/baixou/negado) | ✅ | ged_access |
| SAL DOCS | Busca única em todos os módulos com a permissão de cada um | ✅ | src/ged/indice.js |
| SAL DOCS | Vencimentos unificados | ✅ | expiringAll |
| SAL DOCS | Modelos com campos gerando PDF | ✅ | src/ged/pdf.js |
| SAL DOCS | Retenção ligada ao Compliance (só relata) | ✅ | retentionReport |
| SAL DOCS | Aviso automático de vencimento (tarefa ao responsável, desligado por padrão) | ✅ | src/ged/avisos.js (106); test/docs-bi-rodada2.test.js |
| SAL DOCS | Licenciamento e certificados da Qualidade na busca única e nos vencimentos | ✅ | src/ged/indice.js (106) |
| SAL DOCS | Assinatura eletrônica | ⛔ | fornecedor/credencial |
| SAL DOCS | Certidões automáticas nos órgãos | ⛔ | integração externa |
| SAL DOCS | OCR e busca no conteúdo | ⛔ | serviço de OCR |
| Manutenção | Plano preventivo por modelo com agenda automática | ✅ | src/frota/gestao.js (087); test/frota-gestao.test.js; Playwright |
| Frota | Documentos do veículo com vencimento e arquivo cifrado | ✅ | fleet_vehicle_docs; test/frota-gestao.test.js |
| Frota | Controle de chaves com histórico e alerta | ✅ | fleet_keys; test/frota-gestao.test.js |
| Frota | Linha do tempo completa do veículo | ✅ | /api/frota/veiculos/:id/linha-do-tempo |
| Frota | TCO, mês de menor custo médio e candidatos à renovação | ✅ | src/frota/desmobilizacao.js |
| Frota | Desmobilização/venda com frota.vender (HUMAN_ONLY) | ✅ | fleet_disposals; test/frota-gestao.test.js |
| Frota | Pneus: posição, sulco, rodízio, recapagem e custo por km | ✅ | src/frota/pneus.js (101); limite 1,6 mm CONTRAN 913/2022 art. 4º; test/frota-cuidados.test.js |
| Vistoria | Checklist de vistoria configurável por empresa | ✅ | src/frota/vistoria.js (101_frota_checklist), frota.checklist; compatível com vistorias antigas |
| Frota | Recall: campanha manual, situação por carro e pendência | ✅ | src/frota/recall.js (101) |
| Frota | Conta a receber da venda do carro | ✅ | 107 (src/ligacoes.js) |
| Frota | Detran/Sefaz-MT, FIPE, recall, portais, ATPV-e, NF de venda | ⛔ | terceiros |
| BI | Ocupação, diária média, RevPAC e custo por km por categoria/unidade/mês | ✅ | src/bi.js (091); test/bi-indicadores.test.js; Playwright |
| BI | Tempo parado e ociosidade por carro | ✅ | kpi_tempo_parado |
| BI | Funil pedido → aprovado → pago → contrato por canal e vendedor | ✅ | kpi_funil |
| BI | Clientes novos × recorrentes, LTV e inadimplência | ✅ | kpi_clientes, kpi_inadimplencia |
| BI | Comparativo período × anterior × ano anterior (XLSX/CSV) | ✅ | /api/bi/indicadores; Playwright |
| BI | Metas por empresa/CNPJ/unidade/vendedor | ✅ | bi_goals; Playwright |
| BI | Construtor de relatório salvo e compartilhável | ✅ | bi_saved_reports |
| BI | Envio agendado só para pessoas autorizadas | 🟡 | envio real depende do SMTP/WhatsApp de produção |
| BI | Filtro por unidade em comercial e faturamento | ✅ | 108 comercial; 113 faturamento/clientes/inadimplência |
| BI | XLSX anexo ao e-mail agendado | ✅ | src/bi.js channels.xlsx, mailer attachments (106) |
| BI | Benchmark contra o mercado | ⛔ | fonte externa |
| BI | Painéis em Power BI/Looker | ⛔ | decisão e credenciais |
| Estoque | Inventário por local (contagem às cegas opcional) com ajuste só na aprovação humana e segregação de funções | ✅ | src/suprimentos.js (094); test/supply-inventario.test.js |
| Compras | Divergência no recebimento registrada e resolvida pelo comprador | ✅ | purchase_divergences; test/supply-compras.test.js |
| Estoque | Sugestão de reposição por consumo, prazo e compras em aberto | ✅ | suggestFor; test/supply-compras.test.js |
| Compras | Mapa comparativo das cotações com justificativa da escolha | ✅ | comparativeMap; test/supply-compras.test.js |
| Compras | Pedido de compra imprimível/PDF | ✅ | /api/compras/pedidos/:id/impressao |
| Governança | Alçada para ajuste de inventário | ✅ | src/alcadas.js TIPOS.inventario |
| Compras | Justificativa obrigatória ao escolher cotação que não é a mais barata (P-35, padrão da 172) | ✅ | src/compras.js, src/decisoes-172.js; test/frente125-opcoes.test.js, test/frente172-decisoes.test.js |
| Estoque | Inventário cíclico (curva ABC) | ✅ | 110 (src/estoque-avancado.js) |
| Estoque | Lote/validade/série e código de barras | ✅ | 110 (src/estoque-rastreio.js; etiqueta Code128/QR) |
| Compras | Requisição direto da OS quando falta peça | ✅ | 107 |
| Estoque | Custo médio por local | ✅ | 110 (opção desligada) |
| Compras | Envio automático do pedido ao fornecedor | ⛔ | canal/remetente |
| Licitações | Prazos de impugnação/esclarecimento/recurso/contrarrazões sugeridos pela Lei 14.133 | ✅ | src/licitacoes/tender.js (095); test/tender-licitacoes.test.js |
| Licitações | Agenda de sessões, prazos e vencimentos (+ .ics) | ✅ | /api/licitacoes/calendario |
| Licitações | Checklist de habilitação ligado às certidões e documentos das Empresas | ✅ | gov_bid_requirements (095) |
| Licitações | CNPJ do grupo que participa / certidão por CNPJ | ✅ | gov_bids.entity_id (095) |
| Licitações | Composição de preço da proposta (custo, tributos, margem) | ✅ | gov_bid_costs (095) |
| Licitações | Empenhos com saldo e reforço | ✅ | gov_commitments (095) |
| Licitações | Medições mensais com glosa e atesto → nota fiscal | ✅ | gov_measurements (095) |
| Licitações | Saldo contratual e alertas de saldo/empenho/medição | ✅ | contractExtraAlerts |
| Licitações | Atestados de capacidade técnica ligados ao contrato | ✅ | gov_certificates.contract_id |
| Licitações | Busca e importação no PNCP (API pública) | ✅ | src/licitacoes/pncp.js |
| Licitações | Veículos do contrato público ligados à Frota | ✅ | 107 |
| Licitações | Notas de contrato público no Faturamento/Financeiro | ✅ | 107 |
| Licitações | Feriados do órgão na contagem de dias úteis | ✅ | 108: suggested_feriados (opção) |
| Licitações | Proposta/lances no ComprasNet, BLL, Licitanet | ⛔ | credencial do licitante |
| Licitações | Emissão automática de certidões e SICAF | ⛔ | captcha/certificado/gov.br |
| Jurídico | Classificação de risco por pessoa com histórico e fundamento | ✅ | src/juridico.js (096); test/juridico-gestao.test.js |
| Jurídico | Provisão sugerida e contingências pelo CPC 25 | ✅ | src/juridico-gestao.js portfolio(); Playwright |
| Jurídico | Relatório jurídico para a diretoria | ✅ | /api/juridico/relatorio-diretoria |
| Jurídico | Contratos com terceiros com vencimento, aviso prévio, reajuste e renovação | ✅ | legal_third_contracts (096); Playwright |
| Jurídico | Notificação extrajudicial de cobrança com aprovação humana | ✅ | legal_notices; test/juridico-gestao.test.js |
| Jurídico | Alertas diários de prazos/audiências/contratos por e-mail e WhatsApp | ✅ | runDigests (desligado por padrão) |
| Jurídico | Consulta automática ao Datajud (CNJ) | ⛔ | termo "não comercial": decisão do dono |
| Jurídico | Envio da notificação por WhatsApp e PDF no servidor | ✅ | 112 (src/juridico-notificacao-wa.js) |
| Jurídico | Defesa/recurso de multa gerados direto da multa | ✅ | 107 |
| Atendimento | SLA de 1ª resposta e resolução por fila com alerta ao gestor | ✅ | src/atendimento-avancado.js (100); test/connect-atendimento.test.js; Playwright |
| Atendimento | Distribuição automática por fila (rodízio/menor carga), desligada por padrão | ✅ | src/atendimento-avancado.js; test/connect-atendimento.test.js |
| Atendimento | Motivo de encerramento (opção obrigatório) | ✅ | atd_close_reasons; test/connect-atendimento.test.js |
| Atendimento | Respostas rápidas por setor com variáveis | ✅ | quick_replies.department_id |
| Atendimento | Relatório por atendente, canal, setor e motivo com SLA (CSV) | ✅ | /api/atendimento/relatorio |
| Atendimento | Pesquisa de satisfação por canal | ✅ | 119 (src/atendimento-pesquisa-canal.js) |
| Atendimento | Horário e mensagem fora do horário por canal | ✅ | 112 (src/atendimento-canais.js) |
| Atendimento | SLA em horas úteis | ✅ | 108 (opção desligada; src/core/horas-uteis.js) |
| Atendimento | Etiquetas por equipe | ✅ | 112 (tags.department_id) |
| Atendimento | Instagram e Messenger | ⛔ | conta Meta |
| SAL CONNECT | Webhooks de saída (HMAC, fila, reenvio, segredo cifrado) | ✅ | src/webhooks-saida.js (100); test/connect-webhooks.test.js; docs/WEBHOOKS.md |
| SAL CONNECT | Eventos de negócio nos webhooks (reserva criada/aprovada, contrato emitido, fatura emitida/paga, cobrança paga, veículo devolvido) | ✅ | src/core/eventos.js (106); test/connect-eventos.test.js |
| Marketing | Consentimento LGPD com histórico e evidência; SAIR revoga sozinho | ✅ | src/marketing-crescimento.js (098); test/marketing-crescimento.test.js; Playwright |
| Marketing | Envio de campanha por segmento só para quem autorizou, com as travas do motor de Disparos | ✅ | createSend → broadcasts (require_consent) |
| Marketing | Programa de indicação com benefício aprovado pela alçada | ✅ | mkt_referrals; vem desligado |
| Marketing | Convite automático de NPS depois da devolução | ✅ | npsTick; desligado por padrão |
| Marketing | Desconto de cupom só com aprovação humana pelas alçadas | ✅ | marketing.desconto.aprovar (HUMAN_ONLY) |
| Marketing | ROI por campanha | ✅ | report().campaigns.roi_pct |
| Marketing | UTM e autorização de promoções no pré-cadastro do site | ✅ | acesso.js setSignupHook; republicar o site |
| Marketing | Calendário editorial | ✅ | mkt_editorial |
| Marketing | NPS respondido na própria conversa do WhatsApp | ✅ | 109 (captureNpsReply) |
| Marketing | Benefício/cupom lançado direto na fatura | ✅ | 109 (src/marketing-beneficios.js) |
| Marketing | Google Ads/Meta, publicação automática e API oficial do WhatsApp | ⛔ | credenciais/contratação |
| Governança | Fila única "aguardando minha decisão" de todos os módulos (só lista e leva ao módulo) | ✅ | src/governanca.js (099); test/governanca-gestao.test.js; Playwright |
| Governança | SLA das aprovações por tipo | ✅ | slaIndicadores; test/governanca-gestao.test.js |
| Governança | Reuniões e atas (ata aprovada travada com SHA-256, retificação, ciência) | ✅ | gov_meetings; test/governanca-gestao.test.js |
| Governança | Plano de ação 5W2H com tarefa e acompanhamento | ✅ | gov_actions |
| Governança | Calendário de obrigações societárias | ✅ | gov_obligations |
| Governança | Canal de ética interno (anônimo, cifrado, protocolo + chave, impedidos) | ✅ | src/etica.js (099); test/governanca-etica.test.js |
| Governança | Políticas internas com versão e ciência | ✅ | POPs versionados (src/qualidade.js) |
| Governança | SLA em horas úteis e por faixa de valor | ✅ | 108 horas úteis; 115 faixas por valor |
| Governança | Avisos ativos de obrigações e ações vencendo | ✅ | 109 (src/governanca-avisos.js, desligado por padrão) |
| Governança | Canal de ética público (sem login) | ⛔ | decisão do dono |
| Governança | Assinatura ICP-Brasil da ata | ⛔ | certificado/fornecedor |
| Governança | Prazos legais das obrigações societárias | ⛔ | contador/jurídico |
| Comercial | Aviso de restrição do cliente na aprovação do pedido e na emissão do contrato | ✅ | src/core/avisos-cliente.js (102); test/rent-rodada2.test.js |
| Comercial | Troca de categoria com preço congelado, decisão humana, aditivo e cobrança opcionais | ✅ | src/rent/troca.js (102) |
| Comercial | Mapa de disponibilidade pela Frota e por unidade (opção desligada) | ✅ | src/rent/config.js |
| Comercial | Unidade do pedido/contrato | ✅ | 102_rent_unidade |
| Precificação | Tarifa semanal/mensal na cotação (opção desligada) | 🟡 | periodTier; ligar é decisão do dono |
| Comercial | Aprovação contando carros da Frota/unidade | ⛔ | decisão do dono |
| Comercial | Temporadas aplicadas na cotação | 🟡 | 110 cotação; 115 prorrogação/devolução/troca — opção desligada por padrão; ligar exige precos.aprovar (auditoria 151) |
| Contabilidade | Acordos de cobrança sem receita em dobro (corrige contagem dupla) | ✅ | src/contabilidade.js (097); test/accounting-tax-contabil.test.js |
| Contabilidade | Depreciação até a data da venda + taxa anual | ✅ | vehicleQuota |
| Contabilidade | Baixa do carro vendido com ganho/perda de capital | ✅ | acc_vehicle_disposals (097) |
| Contabilidade | Lote mensal ao escritório (zip com lançamentos, plano, balancete, DRE, retenções; versões e envio) | ✅ | src/contabil-lotes.js |
| Contabilidade | Layout específico do Agilize / plano oficial | ⛔ | P-18 |
| Contabilidade | DRE/balancete por unidade | ✅ | 108 (acc_entries.unit_id) |
| Contabilidade | Lançamento automático das retenções | ✅ | 110: rascunho (src/contabil-retencoes.js); contas com o contador |
| Fiscal | Retenções na fonte em serviços tomados | ✅ | src/fiscal-retencoes.js (097); test/accounting-tax-fiscal.test.js; Playwright |
| Fiscal | Obrigações com responsável, aviso, atraso e cumprida com protocolo | ✅ | runObligationAlerts |
| Fiscal | Alíquotas e regras de retenção pré-cadastradas | ⛔ | contador (P-18) |
| Fiscal | Feriados no vencimento das obrigações | ✅ | 108: sugestão de dia útil (opção) |
| Manutenção | Garantia de peças/serviços por OS com alerta de defeito que volta | ✅ | src/frota/garantia.js (101); test/frota-cuidados.test.js |
| Frota | Estoque de pneus no Compras e custo de pneu na Rentabilidade/TCO | ✅ | 107 |
| Frota | Consulta automática de recall | ⛔ | sem fonte com API |
| Frota | Sulco/pressão por telemetria (TPMS) | ⛔ | fornecedor e credencial |
| Compliance | Retenção: categoria "Documentos da empresa (SAL DOCS)" | ✅ | RETENTION_CATEGORIES.documentos_empresa (105) |
| SAL Core | Presença (online/ausente) separada por empresa | ✅ | 108 (src/core/presenca.js) |
| SAL Security | Comunicação automática aos operadores e portabilidade direta a outro fornecedor | ⛔ | integração com destinatários / ANPD |
| SAL CONNECT | Eventos contrato.aceito, reserva.cancelada, veiculo.retirado, multa.registrada | ✅ | 109 (src/webhooks-saida.js) |
| BI | Anexo no WhatsApp agendado | ✅ | 113 (wa_anexo xlsx/pdf) |
| Integrações | PNCP na Central de integrações | ✅ | src/integracoes.js (106) |
| RH | Alerta automático de ASO de mudança de função | ✅ | 112 (src/rh-mudanca-funcao.js, NR-7) |
- **FINANCE r2 (103)** — cenários de caixa, regras automáticas de conciliação, rateio por centro de custo, despesas da equipe (adiantamento, reembolso, prestação de contas pela alçada; ninguém aprova o próprio), cartões corporativos. Telas: Financeiro (abas novas) e 🧾 Despesas.
- **Ligações entre módulos r2 (107)** — carros do contrato público na Frota, nota → fatura, requisição de peças da OS no Compras, pneus comprados vão para o carro, venda do carro gera conta a receber, defesa da multa ligada ao Jurídico.
- **Celular** — o botão "Módulos" da barra de baixo abre todos os módulos em tela cheia (mesmos grupos do computador) e as opções antigas do "Mais".

- **BI + CORE r2 (108)** — BI comercial/funil/contratos por unidade, calendário de horas úteis (expediente por empresa, feriados nacionais fixos com fonte + feriados da empresa; 4 opções desligadas), presença por empresa, DRE/balancete/razão por unidade. Pendente: relatório de atendimento em horas úteis, faturamento e depreciação por unidade.

| Webhooks | reserva.cancelada no cancelamento por estorno do gateway | ✅ | 114 (src/lion/payments.js) |
| Marketing | Benefício na cobrança avulsa do Financeiro (sem fatura) | ✅ | 114 (botão 🎁 no Financeiro) |

| Multiempresa | WhatsApp próprio por empresa | 🟡 | 172 avisos de outra empresa não saem pelo WhatsApp da SAL (src/core/canal-empresa.js); falta o número próprio de cada empresa (dono) |
| Atendimento | Etiqueta de outra equipe escondida também no cartão da conversa | ✅ | 115 (cartaoPara) |
| Estoque | Lote/série na tela de recebimento do pedido | ✅ | 115 (public/compras.js) |
| Contabilidade | Provisões e encerramento por unidade | ✅ | 115_contabil_unidade |
- **Estoque/Contábil/Precificação r2 (110), multiempresa r2 (111), atendimento/jurídico/RH r3 (112), BI/contábil r3 (113)** — integradas em 19/12; detalhes em sal/PAINEL-FRENTES.md.

| Marketing | Marcar a origem direto no pedido e na ficha | ✅ | 114: ✏️ no cartão #cdMkt e na ficha 360º, audit antes→depois |
| Financeiro | Baixa parcial com saldo em nova cobrança em aberto | ✅ | 114: src/fin-rotinas.js, botão 💵 Parcial |
| Financeiro | Lançamentos recorrentes (contas fixas e mensalidades) | ✅ | 114: aba 🔁 Recorrentes |
| Financeiro | Reajuste de recorrente/contrato por índice (IPCA padrão, P-48; o sistema calcula, uma pessoa aplica) | ✅ | src/fin-reajuste.js; test/frente172-decisoes.test.js |
| Financeiro | Pagamento online de reserva lançado como recebido no Financeiro | ✅ | 119 (src/fin-reserva-online.js) |
| Pagamentos | Estorno iniciado pelo sistema (devolver pelo Asaas) | ⛔ | P-05 (chave do Asaas) |

| Locações | Temporada nas diárias extras por atraso (fechamento) | 🟡 | 121 (src/rent/fechamento.js) — mesma opção de temporada, desligada por padrão (auditoria 151) |
| SAL Security | Envios por WhatsApp de outras empresas (financeiro, vistoria, avisos de governança/GED) pelo número da principal | ⛔ | decisão do dono (P-49) |

| M25 Migração | Lotes de importação por entidade (XLSX/CSV) com mapeamento salvo; coluna sem par vira observação | ✅ | 118 src/migracao.js |
| M25 Migração | Simulação obrigatória com relatório por linha (CSV) | ✅ | 118 |
| M25 Migração | Importação real com confirmação, id do lote e permissão só humana | ✅ | 118 migracao.importar |
| M25 Migração | Desfazer lote inteiro enquanto nada foi alterado | ✅ | 118 |
| M25 Migração | Histórico de contratos/faturas/recibos do sistema antigo | ✅ | 118 migr_legacy_docs |
| M25 Migração | Continuação da numeração (contrato base/renovação; fatura/recibo por CNPJ) | ✅ | 118 |
| M25 Migração | Conferência lado a lado por entidade e CNPJ | ✅ | 118 |
| M25 Migração | Mapeamento real do LOCAVIA | ⛔ | aguarda formato de exportação do suporte |
| M25 Migração | Importação de anexos (CNH, contratos assinados, fotos) | ⛔ | download em lote no LOCAVIA |
| Financeiro | Baixa do gateway como movimentação na conta bancária/caixa | ✅ | 121 (src/fin-gateway-conta.js) |
| SAL OWNER | Regra padrão de repasse e repasse como conta a pagar | ⛔ | P-19 |

| Testes | Testes de ponta a ponta com o servidor real (locação, faturamento/contabilidade, frota, pessoas/governança) | ✅ | 120 test/e2e-*.test.js |
| Faturamento | Faturar cobrança já existente (fechamento/prorrogação) sem duplicar | ✅ | 120 fin_entry_id |
| Contabilidade | Geração sem receita em dobro (cobrança faturada; saldo de baixa parcial) | ✅ | 120 balanceCovered |
| RH | Segregação: ninguém aprova as próprias férias | ✅ | 120 PROPRIAS_FERIAS |
| Faturamento | Baixa/conciliação no Financeiro refletir na fatura | ✅ | 122 (ver linha abaixo) |
| Governança | Despesa da equipe na fila única e no SLA | ✅ | 122 (ver linha abaixo) |
| M25 Migração | Importação de reservas futuras do sistema antigo | ✅ | 121 entidade reservas_futuras |
| M25 Migração | Importação de tarifas do sistema antigo | ⛔ | precificação é decisão do dono |
| Financeiro | Tarifa do gateway lançada automaticamente | ⬜ | depende do extrato do Asaas e decisão contábil |
| Plataforma | Guia de uso por módulo (ajuda) | ✅ | 121 src/ajuda.js → public/ajuda.html |
| Faturamento | Baixa/conciliação no Financeiro refletir na fatura | ✅ | 122 src/faturamento.js (addEntryHook), test/correcoes122-fatura-baixa.test.js |
| Faturamento | Recibo parcial abate o saldo da cobrança (resumo, aging, projeção, conciliação) sem receita nova | ✅ | 122 migração 122_fin_recebido_fatura, fin_entries.received_cents |
| Governança | Despesa da equipe na fila única e no SLA | ✅ | 122 DEC_TIPOS.despesa_equipe, test/correcoes122-governanca-despesa.test.js |
| Frota | Origem própria para a conta a pagar da compra do carro (fora da rentabilidade/TCO) | ✅ | 122 /api/frota/veiculos/:id/conta-compra, test/correcoes122-frota-compra.test.js |
| Frota | Reclassificar lançamento antigo com a placa como compra do carro (com auditoria) | ✅ | 122 frota.conta_compra_reclassificada |
| Contabilidade | Compra do carro vai ao imobilizado pelo de-para (nunca despesa padrão) | ✅ | 122 fin:fornecedor:frota_compra → 1.2.2.01 |
| Plataforma | Registro inexistente/de outra empresa = 404 | ✅ | 122 NotFoundError, test/correcoes122-nao-encontrado.test.js |
| Financeiro | Recibo parcial da fatura gerar movimentação/lançamento contábil do valor recebido | ⬜ | P-52 (dono + contador) |
| Financeiro | Acordo de dívida considerar o saldo da cobrança de fatura | ✅ | 124 src/cobranca.js (openCents; migração 124_acordo_saldo), test/frente124-acordo-saldo.test.js |
| Frota | Desfazer a reclassificação de compra do carro | ✅ | 124 POST /api/frota/veiculos/:id/conta-compra/desfazer-reclassificacao/:entryId, test/frente124-frota-desfazer-reclass.test.js |
| Financeiro | Fatura emitida cuja cobrança vai para acordo (P-53): padrão "em acordo" | ✅ | src/cobranca.js; test/frente172-decisoes.test.js |
| Plataforma | Ajuda (/ajuda.html) com a identidade visual SAL (logomarca, cores, celular e modo escuro) | ✅ | 123 src/ajuda.js, public/ajuda.html |
| Plataforma | Configurações no celular e tabela de Usuários rolando no computador | ✅ | 123 QA visual r2 (400 telas sem erro) |
| Marketplace/Franquias | Esconder na tela do licenciado os módulos fora do plano (opção global; desligada = nada muda) | ✅ | 127 public/menu-modulos.js PLANO_BTN, meu-plano.esconder_modulos; Playwright |
| Marketplace/Franquias | Limite do plano na migração, na reativação de usuário e linha a linha na planilha da frota | ✅ | 127 test/lic-limites-lote.test.js |
| Financeiro | Busca automática do índice (IBGE/FGV) | ⛔ | de propósito: o % é informado por pessoa |
| Marketplace/Franquias | Abas internas fora do plano escondidas (Frota: OS/Sinistros/Combustível/Entregas; Comercial: Contratos/Precificação; Financeiro: abas do Caixa) | ✅ | 128 public/menu-modulos.js ABAS_PLANO; test/lic-abas-plano.test.js |
| Multiempresa | Atalhos do atendimento (Equipe, Nova, Disparos; no celular fechadas/web/nova/robô) escondidos quando a empresa ativa está sem atendimento | ✅ | 128 SO_ATD/SO_ATD_MAIS |
| Multiempresa | Tela "sem atendimento" aplicada mesmo quando /api/me volta antes do empresa-ativa.js, sem apagar os cartões | ✅ | 128 public/empresa-ativa.js |

## Onda 3 — comando mestre (integrada em 20/12/2026)

| Módulo | Funcionalidade | Situação | Evidência |
|---|---|---|---|
| SAL UX/UI | Contrato de componentes e base visual (ds.css/ds.js) | ✅ | docs/UX-PADRAO.md, public/css/ds.css, public/ds.js |
| SAL CORE | Painel principal: saudação com pessoa, empresa ativa, CNPJ e unidades | ✅ | 130 src/painel-exec.js; test/frente130-painel.test.js |
| SAL CORE | Painel principal: indicadores por permissão e unidade | ✅ | 130 GET /api/painel/resumo |
| SAL CORE | Painel principal: pendências e aprovações unificadas abrindo módulo/aba | ✅ | 130 |
| SAL CORE | Painel principal: atalhos de ação conforme permissão e plano | ✅ | 130 |
| SAL CORE | Painel principal: personalizar indicadores/atalhos por usuário | ✅ | frente 142 (ver Onda 3b) |
| SAL CORE | Painel principal: comparação com período anterior/minigráfico | ✅ | frente 142 (ver Onda 3b) |
| SAL CORE | Painel principal: agenda do dia detalhada, filtro por unidade, tempo real | ✅ | frente 142 (ver Onda 3b) |
| SAL BI | Gráficos SVG padrão (barras, linha, rosca), tooltip toque/teclado, paleta acessível, escuro | ✅ | 131 public/ds-chart.js, test/bi-ds-chart.test.js |
| SAL BI | Cabeçalho padrão de relatório na tela e na exportação (?cabecalho=1) | ✅ | 131 test/bi-relatorio-cabecalho.test.js |
| SAL BI | Hub de relatórios, Orçado × realizado, Indicadores, Fluxo de caixa, Cenários, Diretoria no padrão | ✅ | 131 |
| SAL BI | DRE gerencial comparativo mês a mês no hub | ✅ | frente 139 (ver Onda 3b) |
| SAL BI | TCO por carro (vida toda), aging de contas a pagar, PDF do relatório | ✅ | frente 139 (ver Onda 3b) |
| Lion (IA) | Painel interno do Lion (empresa/pessoa/módulo, sugestões, histórico) | ✅ | 132 public/lion-assistente.js, src/lion/assistente.js |
| Lion (IA) | Contexto por módulo dentro das permissões; IA nunca recebe dados HUMAN_ONLY nem de outra empresa | ✅ | 132 test/lion-assistente.test.js |
| Lion (IA) | Avisos operacionais só leitura | ✅ | 132 GET /api/lion/assistente/alertas |
| Lion (IA) | Coleta e encaminhamento à fila do setor, com protocolo, nota e auditoria | ✅ | 132 src/lion/setores.js; test/lion-encaminhamento.test.js |
| Lion (IA) | Rastreabilidade das ações do Lion | ✅ | 132 lion_assist_log, lion_routings |
| Lion (IA) | O Lion nunca aprova nem executa operações | ✅ | 132 recusa sem IA; testes |
| Lion (IA) | Tela para escolher o setor de cada assunto; FAQ da empresa; resumo no encaminhamento; indicadores no BI; 👍/👎 | ✅ | frente 140 (ver Onda 3b) |
| Lion (IA) | Lion responder financeiro do cliente (saldo, 2ª via) | ⛔ | decisão do dono e regra de identidade |
| Lion (IA) | Áudio do cliente no WhatsApp | ⛔ | serviço de transcrição externo |
| SAL FLEET | Quadro de disponibilidade da frota por situação e unidade | ✅ | 134 public/frota-gestao.js; test/frente134-frota-ux.test.js |
| SAL FLEET | Ficha do veículo em abas com foto e indicadores | ✅ | 134 public/app.js |
| SAL FLEET/SERVICE/SUPPLY/STOCK | Telas no padrão SAL, diálogos do padrão, escuro, celular | ✅ | 134 public/css/frota.css |
| SAL FLEET | Foto própria do veículo; disponibilidade futura (calendário); exportar/imprimir; ações em lote | ✅ | frente 141 (ver Onda 3b) |
| SAL CRM | Ficha do cliente em abas com indicadores e 360º automática | ✅ | 135 public/comercial-ux.js; test/135-ux-comercial.test.js |
| SAL CRM | Funil em colunas kanban | ✅ | 135 public/css/comercial.css |
| SAL RENT | Cotar com busca no cadastro central (cadastro único) | ✅ | 135 |
| SAL RENT | Pedidos com indicadores e filtro por clique | ✅ | 135 |
| SAL RENT/CRM/TENDER | Diálogos do padrão nas telas do Comercial no app.js, Solicitações e Licitações | ✅ | frente 143 (ver Onda 3b) |
| SAL CRM | Arrastar e soltar no funil; órgão público ligado ao cadastro PJ; consentimento com histórico | ✅ | frente 143 (ver Onda 3b) |
| SAL PEOPLE | Ficha do colaborador em cabeçalho + abas | ✅ | 136 public/rh.js; test/136-ux-pessoas.test.js |
| SAL CORE | Configurações agrupadas com título/descrição; menu lateral e seletor no celular | ✅ | 136 public/app.js ADM_GROUPS |
| SAL PEOPLE/LEGAL/DOCS/GOV | Padrão visual, diálogos do padrão, vazio/erro nas listas principais | ✅ | 136 public/css/pessoas.css |
| SAL PEOPLE/LEGAL | Formulários longos em .ds-form; vazio padrão nas tabelas secundárias | ✅ | frente 144 (ver Onda 3b) |
| SAL CORE | Índices medidos (listas até 900× mais rápidas no banco grande) | ✅ | 137 src/core/indices-137.js; test/frente137-qualidade.test.js |
| SAL CORE | Auditoria das rotas antigas de usuários, ajustes, disparos e conexões, sem segredos | ✅ | 137 rastreioAjustes; test/e2e-137-fluxos.test.js |
| SAL CORE | Auditoria grava a pessoa com o ator das rotas | ✅ | 137 src/core/tenancy.js |
| SAL CORE | Conferência de integridade entre módulos (15 checagens, só leitura) | ✅ | frente 142 (ver Onda 3b) |
| SAL FLEET | Segregação na OS: quem enviou o orçamento não aprova | ✅ | 137 src/frota/ordens.js |
| SAL FLEET | Receita de reserva paga online na rentabilidade do carro utilizado (antes da retirada = adiantamento) | ✅ | 183 src/frota/rentabilidade.js; test/183-reserva-online-rentabilidade.test.js |
| SAL FLEET | Pendências da frota calculadas em lote | ✅ | frente 141 (ver Onda 3b) |
| SAL Security | Varredura automática de todas as 1.509 rotas (401/permissão/empresa/unidade/Lion) | ✅ | 138 test/seguranca-rotas.test.js |
| SAL Security | Arquivo recebido de fora aberto isolado (anti-XSS) | ✅ | 138 src/server.js /media |
| SAL Security | Configurações da instalação só na empresa principal | ✅ | 138 src/portal/routes.js |
| SAL Security | Escopo por unidade em pedidos, contratos, OS e compras | ✅ | 138 src/core/escopo.js |
| SAL Security | CSP de base e HSTS | ✅ | 138 |
| SAL Security | Registro de acesso a dados pessoais (LGPD art. 37) e relatório do titular completo | ✅ | 138 src/core/acesso-dados.js, src/crm/lgpd.js |
| SAL Security | CSP rígida de scripts | ✅ | 144 src/server.js CSP_PAINEL; test/144-csp-ux.test.js |
| SAL Security | Escopo por unidade em contabilidade, orçamento, jurídico e marketing | ⛔ | decisão do dono |
| SAL UX/UI | Design system: tokens claro/escuro com contraste AA e componentes .ds-* completos | ✅ | 129 public/css/ds.css, docs/UX-PADRAO.md |
| SAL UX/UI | Refinamento global (botões, campos, abas, diálogos, tabelas, menu, topo, módulos) sem mexer no JS dos módulos | ✅ | 129 qa 4 modos (~800 telas) |
| SAL UX/UI | Funções padrão acessíveis (dsToast/Confirm/Prompt/Alert/Escolher/Loading/Busy/Badge) | ✅ | 129 public/ds.js |
| SAL UX/UI | Login com a marca SAL | ✅ | 129 public/index.html |
| SAL UX/UI | Guia vivo de componentes | ✅ | 129 /ds-guia.html |
| SAL UX/UI | Trocar confirm()/prompt()/alert() por ds* em todos os módulos | ✅ | 145 test/145-ux-r3.test.js (trava) — antes: 🟡 | feito em Financeiro, Frota, Comercial (parcial), Pessoas; faltam telas do Comercial no app.js, Solicitações, Licitações |
| SAL FINANCE | Telas do Financeiro no padrão (3 seções, cabeçalho, indicadores, badges, vazio/erro) | ✅ | 133 public/caixa.js finUx, public/css/financeiro.css, test/fin-ux-133.test.js |
| SAL FINANCE | Baixa parcial em formulário único | ✅ | 133 public/fin-rotinas.js |
| SAL FINANCE | Faturamento e Despesas no padrão | ✅ | 133 |
| SAL ACCOUNTING | Contabilidade no padrão (estorno e envio do lote em formulário) | ✅ | 133 |
| SAL TAX | Fiscal no padrão (tabelas rolam no celular, aviso de estimativa) | ✅ | 133 |
| SAL FINANCE | Lista de Lançamentos refeita no código-fonte (hoje adaptada na tela) | ✅ | 144 public/app.js loadFin |

### Onda 3b (frentes 139–144, 20/12/2026)
| Módulo | Funcionalidade | Status | Evidência |
|---|---|---|---|
| SAL BI | DRE gerencial mês a mês, TCO por carro, aging de contas a pagar, PDF do hub e favoritos | ✅ | 139 src/bi-gerencial.js |
| SAL BI | Seguro/IPVA no TCO como valores informativos | ✅ | 149 — decidido pelo dono (P-57): agora são custo do carro |
| Lion | Setor de cada assunto em Ajustes, resumo no encaminhamento, 👍/👎 e indicadores no BI | ✅ | 140 src/lion/gestao.js |
| Lion | FAQ da empresa com revisão humana antes de publicar | ✅ | 140 docs/LION-ASSISTENTE.md |
| SAL CORE | Painel principal r2: personalizar, comparação, agenda do dia, filtro de unidade, tempo real, SAL DOCS | ✅ | 142 src/painel-exec.js |
| SAL Security | Tela da conferência de integridade | ✅ | 142 /api/integridade (permissão compliance.ver) |
| Frota | Foto própria do veículo (cifrada, no backup) | ✅ | 141 src/frota/ficha-lote.js |
| Frota | Calendário de disponibilidade por carro, por categoria e por dia | ✅ | 141 src/frota/calendario.js |
| Frota | CSV da lista, impressão da ficha, ações em lote com motivo e auditoria (frota.lote) | ✅ | 141 public/frota-r2.js |
| Frota | Pendências calculadas em lote (lista 777→104 ms com 1.500 carros) | ✅ | 141 test/frente141-frota-pendencias-lote.test.js |
| SAL CRM | Funil com arrastar e soltar, teclado e "Mover para…" no celular | ✅ | 143 public/comercial-ux.js |
| SAL CRM | Indicadores na lista de clientes; consentimento de marketing com evidência e histórico | ✅ | 143 src/crm/routes.js |
| SAL TENDER | Órgão da licitação/contrato ligado a cliente PJ; bloco na ficha do órgão; selo e indicadores | ✅ | 143 migração 143_licitacao_orgao_cliente |
| SAL RENT | Comercial, Solicitações, Licitações e Disparos sem diálogo nativo | ✅ | 143 |
| SAL RENT | Contrato público → reserva/locação; desfazer etapa do funil pelo aviso | ✅ | 146 |
| SAL Security | /api/portal/meta sem dados de SMTP/Dropbox fora do admin principal | ✅ | 144 src/portal/routes.js |
| SAL Security | CSP com connect-src/img-src restritos; páginas de impressão sem onclick inline | ✅ | 147 src/core/csp.js |
| SAL UX/UI | Formulários longos em .ds-form com erro por campo (RH, Jurídico, Frota, Compras) | ✅ | 144 public/form-campos.js |
| SAL UX/UI | Demais formulários em rep-filters | ✅ | 147 (RH, Jurídico, Compras) |

### Onda 4 (frentes 145–147, 20/12/2026)
| Módulo | Funcionalidade | Status | Evidência |
|---|---|---|---|
| SAL UX/UI | Nenhum diálogo nativo no painel (trava em teste) | ✅ | 145 test/145-ux-r3.test.js |
| SAL UX/UI | Tokens de reserva, texto sobre cor e texto de situação no escuro (AA) | ✅ | 145 public/css/ds.css |
| SAL UX/UI | dsForm* no ds.js; indicador de rolagem nas faixas de KPI; guia com CSP rígida | ✅ | 145 public/ds.js, public/ds-guia.js |
| SAL UX/UI | Helpers locais ask/dsAsk migrados para dsPrompt({valor}); módulos chamando dsForm* direto | ✅ | 148 |
| SAL UX/UI | dsToast com ação (Desfazer) clicável com diálogo aberto | ✅ | 146 public/ds.js |
| Frota | OS ocupa o carro até a previsão de término; alterar previsão pelo calendário | ✅ | 146 src/frota/calendario.js |
| Frota | Remarcar manutenção agendada (arrastar ou Remarcar…) com conflito no servidor e auditoria | ✅ | 146 PUT /api/frota/servicos/:id/remarcar |
| Frota | Remarcar OS aprovada ainda não iniciada | ✅ | 148 PUT /api/manutencao/os/:id/remarcar |
| SAL TENDER | Gerar pedido de reserva a partir do contrato público vigente | ✅ | 146 src/licitacoes/reserva.js |
| SAL TENDER | Preço do contrato público aplicado direto na cotação | ⛔ | regra comercial — dono (P-61) |
| SAL CRM | Desfazer mudança de etapa no funil (8 s) | ✅ | 146 public/comercial-ux.js |
| SAL Security | CSP rígida de scripts em todas as páginas do servidor (impressão, públicas, aceite); chat do site com nonce | ✅ | 147 src/core/csp.js, test/147-csp-paginas.test.js |
| SAL Security | CSP do painel com connect/img/media/font restritos | ✅ | 147 docs/SEGURANCA.md §11 |
| SAL Security | img-src sem https: (foto do modelo por arquivo) | 🟡 | 148 envio por arquivo pronto; tirar https: quando não restar modelo com foto por endereço (P-62) |
| SAL Security | style-src sem unsafe-inline | ⬜ | trabalho interno grande (reescrever os style= do painel); baixo ganho de segurança — não priorizado (auditoria 154) |
| SAL UX/UI | Formulários r3 em .ds-form (RH documento/afastamento; Jurídico parte/prazo/audiência/documento; Compras emitir/receber) | ✅ | 147 |
| Impressão | Contrato impresso e relatório LGPD estouram a largura no celular | ✅ | 148 (A4 igual) |
| Comercial | Foto do modelo de veículo por arquivo cifrado (endereço antigo ainda vale) | ✅ | 148 src/lion/modelo-foto.js |

### Frente 149 (20/12/2026) — seguro e IPVA como custo do carro (decisão do dono, P-57)
Regra: seguro e IPVA/licenciamento são custo do carro: vêm dos documentos do veículo (seguro com valor e vigência; IPVA e licenciamento com valor e exercício), rateados mês a mês pela vigência (apólice anual ÷ 12; IPVA nos 12 meses do exercício; sem vigência, no mês da data do documento, sinalizado), na Rentabilidade, no TCO, no BI e na Precificação. O custo fixo mensal do carro é só parcela, rastreador e outros. A conta a pagar ligada ao documento ou gerada por ele é o pagamento do documento e não soma de novo.

| Módulo | Funcionalidade | Status | Evidência |
|---|---|---|---|
| Frota/Finanças | Seguro e IPVA/licenciamento como custo do carro pelos documentos, rateados pela vigência (função única) | ✅ | src/frota/custos-documentos.js, test/frente149-custo-documentos.test.js |
| Frota | Documento de seguro (valor + vigência) e IPVA/licenciamento (valor + exercício) obrigatórios | ✅ | migração 149 |
| Frota | Aviso "Revise o custo fixo mensal" + "Já revisei" auditado (sem alterar valores) | ✅ | src/frota/custo-carro.js |
| Financeiro | Conta a pagar ligada ao documento do carro, sem dupla contagem; gerar, ligar e desligar auditados, só humano | ✅ | src/frota/custo-carro.js |
| BI | TCO por carro com seguro e IPVA no custo | ✅ | src/bi-gerencial.js |
| Precificação | Pneus nas partes do custo | ✅ | P-63 decidido pelo dono; src/precificacao.js |
| Frota | Prêmio da apólice coletiva repartido por carro | ✅ | 150 (P-64 decidido pelo dono) |
| Frota | Valor de IPVA/licenciamento buscado na Sefaz/Detran-MT | ⛔ | integração e credencial |

### Frente 150 (21/12/2026) — apólice coletiva dividida automaticamente (decisão do dono, P-64)
Regra: o prêmio da apólice é dividido automaticamente entre os carros cobertos — rateado pela vigência mês a mês e, em cada dia, igualmente entre os carros cobertos naquele dia (apólice de um carro só: prêmio todo dele; de frota sem lista: carros ativos, sinalizado; cancelada: até o cancelamento). A conta a pagar do prêmio é pagamento, não custo. Documento de seguro ligado à apólice não soma; sobreposto ainda não ligado soma junto e mostra aviso para ligar.

| Módulo | Funcionalidade | Status | Evidência |
|---|---|---|---|
| Frota | Apólice coletiva: prêmio dividido automaticamente entre os carros (mesmo valor na Rentabilidade, TCO, BI e Precificação) | ✅ | 150 src/frota/apolice-divisao.js; test/frente150-apolice-coletiva.test.js |
| Frota | Quadro "Divisão do prêmio por carro" na apólice, com CSV | ✅ | 150 GET /api/frota/apolices/:id/divisao(.csv) |
| Frota | Documento de seguro ligado à apólice, aviso de provável duplicado e botão para ligar | ✅ | 150 migração 150_a_frota_apolice_coletiva |
| Frota | Conta a pagar do prêmio nunca é custo do carro (mesmo com placa) | ✅ | 150 |
| Frota | Parcela do prêmio lançada à mão no Financeiro com placa reconhecida como pagamento da apólice | ✅ | 156 src/frota/apolice-pagamentos.js — sugestão + confirmação humana; ligada sai de "fornecedores" (função única); test/frente156-apolice-pagamento.test.js |
| Frota | Lista geral de documentos duplicados com apólice na aba Documentos e chaves | ✅ | 156 GET /api/frota/apolices/duplicados (todos os carros, escopo de unidade) |
| Sinistros | Reembolso do prêmio de apólice cancelada | ⛔ | valor da seguradora; lançar à mão |

### Auditoria final (frentes 152–155, 21/12/2026)
| Módulo | Funcionalidade | Status | Evidência |
|---|---|---|---|
| Contabilidade | Baixa com juros/multa ou desconto contabilizada com a diferença em conta própria (sem resto em Clientes/Fornecedores) | ✅ | 152 src/contabilidade.js; test/frente152-consistencia-fin-contabil.test.js |
| Contabilidade | Divergências: baixa sem conta que ganhou movimentação de caixa; valor alterado depois de contabilizado | ✅ | 152 |
| Contabilidade | Conferência automatizada Caixa × balancete × Financeiro × DRE × BI | ✅ | 152 test/frente152-consistencia-fin-contabil.test.js |
| Contabilidade | Adiantamentos/reembolsos rateados classificados por categoria e conta de adiantamento | ⬜ | 152 — contador define a conta (P-66) |
| Frota/Suprimentos | Rotas de reprovação, transferência, chaves, preventiva, pneus, recall, venda, sinistro, pedágio e patrimônio testadas por HTTP com permissão e isolamento | ✅ | 153 test/auditoria153-operacao-http.test.js |
| Multiempresa | Varredura automática de todas as rotas GET (empresa do grupo e licenciado) | ✅ | 154 test/154-auditoria-multiempresa.test.js |
| Multiempresa | Setores da SAL escondidos da empresa de licenciado (RH, Tarefas, Qualidade, Lion) | ✅ | 154 src/core/setores-empresa.js |
| SAL Security | 2FA por WhatsApp (código no WhatsApp; autenticador como alternativa) | ✅ | 080 src/core/twofa.js; test/2fa-whatsapp.test.js |
| Governança | Manual de operação do dia a dia por módulo (não técnico) | ✅ | 155 docs/MANUAL-OPERACAO.md |
| Governança | Manual administrativo (permissões, opções desligadas, integrações, 2FA, auditoria) | ✅ | 155 docs/MANUAL-ADMINISTRATIVO.md |
| Governança | Documentação de backup, recuperação e rollback | ✅ | 155 docs/BACKUP-RECUPERACAO.md |
| Governança | Lista de integrações operacionais e dependências externas | ✅ | 155 docs/INTEGRACOES-E-DEPENDENCIAS.md |
| Comercial/Portais | Auditoria final 151: isolamento entre empresas, permissões e Minha conta pelo servidor de verdade; site sem diálogo nativo | ✅ | 151 test/151-auditoria-comercial.test.js, test/151-site-paginas.test.js |

## Frentes 156–157 (21/12/2026)

| Módulo | Funcionalidade | Status | Evidência |
|---|---|---|---|
| Frota | Lista geral de parcelas do prêmio com placa a ligar à apólice e quadro "Pagamentos do prêmio" na apólice (total × prêmio) | ✅ | 156 GET /api/frota/apolices/pagamentos-sugeridos; divisão com payments |
| Financeiro | Selo "parcela da apólice" no lançamento ligado | ✅ | 156 public/app.js |
| Financeiro | Sugestão "parece parcela da apólice" na lista do Financeiro | ✅ | 176 public/frente176.js; test/176-acabamentos.test.js |
| SAL Security | Bloqueio por tentativas conta erros no mesmo segundo do último acerto | ✅ | 157 src/server.js failures (id); test/157-e2e-login-2fa.test.js |
| SAL Security | Teste ponta a ponta do login com 2FA pelo WhatsApp (envio injetado), bloqueios e sessão vencida | ✅ | test/157-e2e-login-2fa.test.js |
| Financeiro/Contabilidade | Ponta a ponta: locação → fatura → baixa com juros e desconto → 3 partidas → DRE, estorno e baixa nova | ✅ | test/157-e2e-locacao-contabil.test.js |
| Frota | Ponta a ponta: multa → condutor → cobrança; OS, apólice, IPVA e pneu → Rentabilidade = Precificação | ✅ | test/157-e2e-multa-manutencao.test.js |
| Tecnologia/Segurança | Relatório de segurança interno | ✅ | docs/RELATORIO-SEGURANCA.md |
| Backup | Cópia do banco no Dropbox cifrada (AES-256-GCM, mesma chave dos arquivos), ligada pelo administrador após guardar as chaves; desligada = sem cifra com aviso âmbar | 🟡 | 159 src/backup.js (prepararEnvioBanco, definirCifraBanco), POST /api/backup/cifra, test/159-*.test.js — pronto no código, falta o dono ligar (P-14) |
| Backup | Restauração da cópia do banco (nova cifrada e antiga sem cifra), com verificação de integridade e sem sobrescrever | ✅ | 159 src/tools/restaurar-banco.mjs, docs/BACKUP-RECUPERACAO.md §3.2 |
| Backup | Remoção das cópias antigas sem cifra (zapdesk-dia-DD.db) no Dropbox | ⛔ | decisão do dono, feita à mão no Dropbox (o sistema não apaga backups) — P-75 |
| Tecnologia/Segurança | Dependências sem vulnerabilidade conhecida (npm audit) | ✅ | nodemailer 10.6.8; npm audit --omit=dev: 0 (21/12) |
| UX/UI | Toque ≥ 40px no celular na barra superior, Equipe e Frota | ✅ | public/css/ds.css (QA de 21/12 com aviso 30–39px) |

## Marca SAL — Manual de Aplicação da Marca (21/12/2026, frentes 161–163)

| Módulo | Funcionalidade | Status | Evidência |
|---|---|---|---|
| UX/UI | Logo oficial vetorial (4 variações do manual) e regras de aplicação | ✅ | public/marca/, docs/MARCA-SAL.md, docs/marca/Brandbook_SAL.pdf |
| UX/UI | Painel interno com cores oficiais #B62025/#FFD41B, logo oficial no login, marca d'água, ícones do app e guia do design system | ✅ | 162 public/css/ds.css, public/css/marca.css, public/ds-guia.html#marca |
| Comercial/Portais | Site público com logo e cores do manual (favicon, og:image, rodapé) | 🟡 | 161 site-aluguenasal/html (versão 20261221b) — falta o dono republicar (P-76) |
| Faturamento | Documentos externos com logo oficial (contrato, aditivo, aceite, fatura, recibo, notificação, pedido de compra, relatórios contábeis, PDFs do BI, LGPD, Ajuda) | ✅ | 163 src/core/marca.js, test/163-marca-documentos.test.js |
| Comunicação | E-mails com logo (modelo HTML com a marca; logo próprio para outra marca) | ✅ | 173/179 src/core/mailer-marca.js; test/frente173-email-marca.test.js, test/179-logo-proprio.test.js |
| UX/UI | Painel sem marca d'água transparente: fundos lisos, cartões opacos, logo oficial opaco só em estados vazios (3x livre; no escuro em bloco branco) | ✅ | 164 public/css/marca.css; decidido pelo dono em 21/12 (P-77) |
| Comercial/Portais | Banners da página inicial nas cores oficiais (fotos sem letreiro, frases em HTML) | 🟡 | 165 site-aluguenasal/html (versão 20261221c) — falta o dono republicar (P-76) |
| Comercial/Portais | Vídeo tutorial do portal regravado com a marca oficial e dados fictícios (3:43) | ✅ | 165 site-aluguenasal/video/tutorial-portal-sal.mp4 (antigo em tutorial-portal-sal-antigo.mp4) |


## Frente 166: busca global e atalho de e-mail (21/12/2026)

| Módulo | Funcionalidade | Status | Evidência |
|---|---|---|---|
| Painel principal | Busca global na tela inicial (módulos/abas, clientes, fornecedores, placas, contratos, faturas, conversas, ajuda) + Ctrl+K | ✅ | src/busca-global.js, public/busca-global.js, test/166-busca-global.test.js |
| Painel principal | Atalho ✉️ E-mail com não lidos, só com email.usar | ✅ | public/painel-exec.js, test/166 |
| Painel principal | Busca e e-mail escondíveis no ⚙️ Personalizar | ✅ | src/painel-exec.js, test/166 |
| Painel principal | "Perguntar ao Lion" quando a busca não acha nada (o Lion só responde) | ✅ | public/busca-global.js |
| Painel principal | Abas dos módulos montados por JS na busca | ✅ | 176 src/busca-global.js (ABAS_JS); test/176-acabamentos.test.js |


## Frente 167: Contrato Master Fleet/CaaS (21/12/2026)

| Módulo | Funcionalidade | Situação | Evidência |
|---|---|---|---|
| Fleet/CaaS | Contrato master com abas completas e numeração do LOCAVIA | ✅ | src/fleet-master/store.js; test/frente167-fleet-master.test.js |
| Fleet/CaaS | Contratinhos por placa e ciclo (gerar, movimentar, substituir, cancelar) | ✅ | /api/fleet-master/masters/:id/gerar-contratos, /contratos/:id/* |
| Fleet/CaaS | Renovação mês cheio / mensal pró-rata / específico; alongar 1º período | ✅ | src/fleet-master/calc.js; test/frente167-calc.test.js |
| Fleet/CaaS | Franquia de km, acumular, cobrar no encerramento, serviço flexível | ✅ | calc.js kmCharge/serviceCharge |
| Fleet/CaaS | Calcular → Fechar → Faturar (rascunho) → aprovação humana → novo ciclo | ✅ | /calcular, /fechar, /faturar, /faturas/:id/aprovar |
| Fleet/CaaS | Fatura antecipada e primeira cobrança | ✅ | /faturar-antecipado, /masters/:id/primeira-cobranca |
| Fleet/CaaS | Nota de débito e recibo com numeração própria | 🟡 | funciona; qual documento usar em cada caso depende do contador (P-167d) |
| Fleet/CaaS | Medição (PDF com marca, aprovar/reprovar, enviar) | 🟡 | o envio depende de SMTP (P-10) |
| Fleet/CaaS | Encerramento com pró-rata, avarias, repasses e taxa administrativa de 20% | ✅ | /contratos/:id/encerrar[/simular] |
| Fleet/CaaS | Inadimplente bloqueado; desbloqueio só pelo administrador | ✅ | /bloqueio, /desbloqueios |
| Fleet/CaaS | Desconto acima de 10% só com alçada superior | ✅ | ligado ao tipo desconto_comercial das alçadas na frente 171 (src/desconto-alcada.js) |
| Fleet/CaaS | Tarifas CaaS e planilha CSV | ✅ | /tarifas, /tarifas.csv, /tarifas/importar |
| Fleet/CaaS | Assinatura digital do contrato | ⛔ | P-07 |
| Fleet/CaaS | Importador LOCAVIA de masters e contratinhos | ✅ | frente 171 (src/migracao-locavia.js) |

## Frente 168: faturamento completo (21/12/2026)

| Módulo | Funcionalidade | Situação | Evidência |
|---|---|---|---|
| Faturamento | Parcelas/duplicatas com dia útil e feriados | ✅ | src/faturamento-completo.js installmentPlan; test 168 parcelas |
| Faturamento | Faturamento em lote e agrupado por cliente | ✅ | POST /api/faturamento/lote; test 168 lote |
| Faturamento | RAC encerrado sem cobrança em dobro (adiantamento/caução) | ✅ | racComposition; test 168 RAC |
| Faturamento | Rascunho e medição (contrato master, API p/ 167) | ✅ | createDraft/generateMeasurement; test 168 |
| Faturamento | Nota de débito | ✅ | doc_type nota_debito; test 168 |
| Faturamento | Multa com taxa adm. 20% e conta a pagar ao órgão em rascunho | ✅ | fineComposition/createFinePayable; test 168 multa |
| Faturamento | OS reembolsável: liberar e faturar | ✅ | releaseOs; test 168 OS |
| Faturamento | Sinistro/franquia/avaria avulsas | ✅ | createCharge; test 168 franquia |
| Faturamento | Bloqueio de inadimplente (desbloqueio admin) | ✅ | regra única em src/core/inadimplencia.js, ligada no Faturamento, Fleet e CRM (frente 171) |
| Faturamento | Desconto por alçada (10%) | ✅ | checkDiscountAlcada; test 168 |
| Faturamento | Campos fiscais NFS-e | 🟡 | invoice_fiscal; emissão depende de P-11 |
| Faturamento | Emissão eletrônica NFS-e | ⛔ | P-11 |
| Faturamento | Boleto/Pix por parcela | ⛔ | P-05 |
| Faturamento | Alterar empresa / Substituir fatura | ✅ | 174 src/faturamento-174.js; test/174-faturamento.test.js |

## Frente 169: cadastros do LOCAVIA, crédito e locação diária (21/12/2026)

| Módulo | Funcionalidade | Situação | Evidência |
|---|---|---|---|
| Frota | Cadastro do veículo com todos os campos do LOCAVIA (MVA, CRV, posse, emplacamento, restrição, compra, implantação, pedido, venda, depreciação) | ✅ | src/frota/cadastro-locavia.js, migração 169_frota_cadastro, teste "campos do veículo" |
| Frota | Saída e devolução com data, hora e combustível, e histórico de movimentações | ✅ | fleet_uses.start_time/return_time, tabela fleet_movements, GET /api/frota/movimentacoes |
| Frota | Autorização de saída obrigatória para veículo com restrição | ✅ | fleet_exit_auths; a saída é recusada sem ela (teste) |
| Frota | Taxas do veículo (IPVA, licenciamento, seguro) separadas, com parcelas, padrão por UF e geração de conta a pagar (só humano) | ✅ | fleet_tax_*, POST /taxas/valores/gerar-pagamento, `frota.taxas.pagar` HUMAN_ONLY |
| Frota | Consulta FIPE automática | ⛔ | depende de serviço externo; só o código FIPE está guardado |
| CRM | Cadastro completo de PF e PJ (RG, passaporte, IE, IM, estado civil, grupo econômico, área de atuação, categorias, vários endereços e contatos) | ✅ | src/crm/pessoas-locavia.js, migração 169_crm_pessoas |
| CRM | Condutor avulso, CNH completa, gerar condutor, cliente ou fornecedor | ✅ | crm_condutores; rotas gerar-condutor, gerar-cliente, gerar-fornecedor |
| CRM | Situação do cliente com bloqueio do inadimplente; só o administrador desbloqueia | ✅ | approveGuards e precheckHooks; `crm.desbloquear` HUMAN_ONLY; auditoria crm.cliente_desbloqueado |
| CRM | "Em débito" automático por cobrança vencida (3 dias), sem desbloqueio automático | ✅ | sweepDebts de hora em hora e na aprovação (teste) |
| CRM | Análise de crédito manual (limite, validade, parecer) | ✅ | crm_credit_analyses, `credito.analisar` HUMAN_ONLY |
| CRM | Consulta a birô de crédito | ⛔ | depende de contrato com Serasa/SPC |
| CRM | Carteira de vendedores (tela, transferência auditada, restrição opcional por carteira) | ✅ | 174/196 src/crm/carteira-174.js, src/crm/carteira-196.js; test/174-crm.test.js, test/196-carteira-restricao.test.js |
| CRM | Anexos do condutor (cifrados) | ✅ | 174 src/crm/carteira-174.js; test/174-crm.test.js |
| CRM | Aba Configurações Fiscais do cadastro | ⬜ | não confirmado nos prints |
| Locação | Tarifas Acordo com prioridade sobre a de balcão (modelo > grupo > geral) | ✅ | rac_tariff_agreements, quoteRateHooks (teste) |
| Locação | Avalista, fiador, responsável financeiro e condutores no contrato | ✅ | rac_parties; lista no HTML do contrato antes do hash (teste) |
| Locação | Contrato de balcão sem reserva prévia (tudo ou nada) | ✅ | POST /api/rent/rac/balcao (teste de rollback) |
| Locação | Desconto máximo por grupo de usuários (base de 10%) | ✅ | rac_discount_limits; erro DESCONTO_ACIMA_DO_LIMITE |
| Locação | Taxa administrativa em % no fechamento (padrão de 20%, por empresa e por cliente) | ✅ | closingLineHooks; customers.admin_fee_pct |
| Locação | Contrato master | ✅ | frente 167 |
| Faturamento | Parâmetros de faturamento do cliente (a "aba Fatura" do cadastro; fica em Faturamento › Parâmetros) | ✅ | 168 src/faturamento-completo.js; test/168-faturamento-completo.test.js |

## Frente 170: patrimônio, OS, sinistros e compras (21/12/2026)

| Módulo | Funcionalidade | Situação | Evidência |
|---|---|---|---|
| Frota/Patrimônio | Contrato de alienação/financiamento (Price/SAC, entrada, taxa, prazo, residual, balões, simulação, parcelas em rascunho, quitação, cancelamento, relatório de dívida) | ✅ | src/frota/alienacao.js; test/170 |
| Financeiro | Rascunhos de contas a pagar/receber com aprovação humana | ✅ | src/frota/p170-base.js (approveDrafts) |
| Frota/Patrimônio | Implementos/carretas: classificação e engate/desengate com histórico | ✅ | src/frota/implementos.js |
| Manutenção | OS interna/externa com catálogo de serviços, unidades, reembolsáveis, pagamentos, OS→requisição, autorização de saída, replicar, CSV | ✅ | src/frota/os-170.js |
| Manutenção | Plano de manutenção (km/meses, tolerâncias, modelos, desprezar, gerar OS, agenda) | ✅ | src/frota/plano-170.js |
| Frota/Venda | Desmobilização e venda, com o carro marcado "À venda" | ✅ | 170/171 src/frota/desmob-170.js, src/frota/situacao-patrimonial.js; test/171-amarracoes.test.js |
| Sinistros | Tipos, local, vítima, condutor, terceiros/testemunhas, BO, seguradora, franquia, cobranças, reabertura, recuperação | ✅ | src/frota/sinistros-170.js |
| Compras | Requisição→cotação→OC com campos extras, pagamentos da OC em rascunho, replicar, impressão | ✅ | src/compras-170.js |
| Fiscal/Compras | NF de entrada com itens, impostos por item, retenções, CFOP (formato), natureza, chave com DV, parcelas em rascunho, importação de XML | 🟡 | src/compras-170.js; regras fiscais com o contador (P-170-01/02/07) |

## Frente 171: importador do LOCAVIA sem perda e vínculos entre frentes (21/12/2026)

| Módulo | Funcionalidade | Situação | Evidência |
|---|---|---|---|
| Migração | Importação LOCAVIA de todas as entidades 167–170 (cadastros, tarifas, contratos abertos, financeiro em aberto, frota) | ✅ | src/migracao-locavia.js; test/171-migracao-locavia.test.js |
| Migração | Nenhum campo perdido: linha bruta por registro, consultável na ficha | ✅ | migr_raw; GET /api/migracao/origem; public/migracao-locavia.js |
| Migração | Relatório de conferência na simulação e conferência geral LOCAVIA | ✅ | GET /api/migracao/conferencia-locavia, /lotes/:id/conferencia |
| Migração | Anexos por ZIP ligados pela chave de origem | ✅ | POST /api/migracao/anexos/*; migr_attachments (cifrado) |
| Migração | Formato real da exportação LOCAVIA | ⛔ | depende da InfoSistemas (P-23/P-04) |
| Comercial | Inadimplente único com tolerância única (Faturamento/Fleet/CRM) | ✅ | src/core/inadimplencia.js; test/171-amarracoes.test.js |
| Comercial | Desconto acima da base pela alçada (tipo desconto_comercial) | ✅ | src/desconto-alcada.js; test/171-amarracoes.test.js |
| Frota | Status À venda/Roubado/Perda total pela desmobilização e sinistro | ✅ | src/frota/situacao-patrimonial.js |
| Faturamento | OS 170 reembolsável no "a faturar" | ✅ | src/faturamento-completo.js (OS170); test/171-amarracoes.test.js |
| Fleet | Rascunho do master enviado ao Faturamento (emitir fecha e renova) | ✅ | POST /api/fleet-master/faturas/:id/enviar-faturamento |

## Frente 172: decisões delegadas de 21/12 como padrões (21/12/2026)

| Módulo | Funcionalidade | Situação | Evidência |
|---|---|---|---|
| Core | Padrões das decisões de 21/12 (aplicar/conferir sem sobrescrever) | ✅ | src/decisoes-172.js, test/frente172-decisoes.test.js |
| Financeiro | Multa 2%/juros 1% aguardando o jurídico + régua −3/0/+3/+10/+30 | 🟡 | src/cobranca.js (pendente_juridico) |
| Financeiro | Fatura "em acordo" (P-53) | ✅ | src/cobranca.js sairDoAcordo |
| Financeiro | Reajuste anual IPCA padrão (P-48) | ✅ | src/fin-reajuste.js comPadrao |
| Compras | Justificativa obrigatória (P-35) / envio do pedido "Compras — SAL" (P-68) | ✅ | src/decisoes-172.js, src/decisoes-178.js; test/frente178-decisoes.test.js — envio real depende do SMTP (P-10) |
| Atendimento | SLA 15 min / 2 h fora do expediente, motivos (P-38) | ✅ | src/atendimento-avancado.js |
| Core | Expediente e feriados de Cuiabá com fonte (P-44) | 🟡 | src/core/horas-uteis.js (falta o feriado de MT) |
| Segurança | Perfis por papel, "CRM: somente ver", filtro P-55 | ✅ | src/seguranca.js, src/core/escopo-p55.js |
| Licitações | Reserva pelo valor contratado (P-61) | ✅ | src/licitacoes/reserva.js |
| Multiempresa | Canal WhatsApp por empresa (P-49), setores por empresa (P-67) | ✅ | src/core/canal-empresa.js, src/core/setores-empresa.js |
| Locações | Tarifa por período, temporada, frota real | 🟡 | opções prontas e desligadas; ligar após a migração (tarefas decisao_172) |

## Frente 173: e-mails com a marca SAL e revisão de frota em lote (21/12/2026)

| Módulo | Funcionalidade | Situação | Evidência |
|---|---|---|---|
| Marca/E-mail | E-mails do SMTP com a marca SAL (texto + HTML, logo oficial por cid; Pantanal sem marca; opção de desligar) | ✅ | src/core/mailer-marca.js, src/core/mailer.js, test/frente173-email-marca.test.js, docs/MARCA-SAL.md §5 |
| Marca/E-mail | Aparência do e-mail de marca nos leitores reais (Outlook, Gmail, modo escuro) | 🟡 | não confirmado: só MIME montado e render no Chrome |
| Frota | Revisão em lote: custo fixo, documento de seguro × apólice, parcelas do prêmio (P-65/P-69/P-72) | ✅ | src/frota/revisao-lote.js, public/frota-revisao-lote.js, test/frente173-revisao-lote.test.js, docs/FROTA.md |

## Frente 174: reservas, alterar/substituir fatura, carteira e anexos do condutor (21/12/2026)

| Módulo | Funcionalidade | Situação | Evidência |
|---|---|---|---|
| Reservas | Reserva por grupo, modelo ou veículo, com escolha de placa e conflitos | ✅ | src/reservas-174.js; test/174-reservas.test.js |
| Reservas | Mapa de reservas com filtros empresa/grupo/modelo/veículo | ✅ | GET /api/reservas-174/mapa |
| Reservas | Kanban de entregas e devoluções | ✅ | GET /api/reservas-174/kanban |
| Reservas | Relatório de reservas em PDF e CSV | ✅ | /api/reservas-174/lista.csv, /lista.pdf |
| Reservas | Anexos, impressão e e-mail da reserva | ✅ | 175 src/reservas-175.js; test/175-reserva-docs.test.js (envio real: P-10) |
| Faturamento | Alterar empresa do rascunho e da fatura emitida (por substituição) | ✅ | src/faturamento-174.js |
| Faturamento | Substituir fatura (cancela com motivo e emite a nova vinculada) | ✅ | POST /api/faturamento/faturas/:id/substituir; test/174-faturamento.test.js |
| Faturamento | Substituição de fatura vinda do Fleet Master (herda o vínculo com o ciclo) | ✅ | 175 src/fleet-master/substituicao-175.js; test/175-fatura-master.test.js |
| CRM | Carteira de vendedores e transferência auditada | ✅ | src/crm/carteira-174.js; test/174-crm.test.js |
| CRM | Anexos do condutor (CNH etc.) cifrados | ✅ | /api/crm-174/condutores/:kind/:id/anexos |
| Sistema | Regras de senha, logo por CNPJ, regionais, itens por página | 🟡 | 176 src/sistema-176.js; test/176-sistema.test.js — falta SMTP por CNPJ (decisão do dono) |

## Frente 175: fatura do master substituída e documentos da reserva (21/12/2026)

| Módulo | Funcionalidade | Situação | Evidência |
|---|---|---|---|
| Faturamento / Fleet Master | Fatura do master substituída ou com empresa alterada herda o vínculo (ciclo, contratinhos, medição); master mostra a vigente e as substituídas | ✅ | src/fleet-master/substituicao-175.js, migração 175_a, test/175-fatura-master.test.js |
| Reservas | Anexos da reserva cifrados (anexar, ver, retirar; apagar só admin; LGPD) | ✅ | src/reservas-175.js, migração 175_b, test/175-reserva-docs.test.js |
| Reservas | Impressão da reserva em PDF com a marca SAL | ✅ | GET /api/reservas-175/reservas/:id/pdf |
| Reservas | Envio da reserva por e-mail ao cliente (só pessoa, nunca Lion) | 🟡 | POST /api/reservas-175/reservas/:id/email; depende do SMTP de produção (P-10) |
| Reservas | PDF da reserva pelo WhatsApp (só por pessoa) | ✅ | 176 src/reservas-176.js; test/176-acabamentos.test.js |
| Reservas | Excluir reserva | ⛔ | por regra o pedido é cancelado, nunca apagado |

## Frentes 176, 177 e 178 (22/12/2026)

| Módulo | Funcionalidade | Situação | Evidência |
|---|---|---|---|
| Sistema | Regras de senha configuráveis (mín. 8, letra + número, não repetir as 5 últimas, expiração opcional desligada) | ✅ | src/sistema-176.js, test/176-sistema.test.js, test/176-e2e-senha.test.js |
| Sistema | Regionais (cidades e unidades) | ✅ | migração 176_b, /api/sistema-176/regionais |
| Sistema | Filtro por regional em relatórios e painéis | ✅ | 183/193; test/183-regional-filtro.test.js, test/193-regional-blocos.test.js |
| Sistema | Itens por página por usuário (Auditoria e E-mail) | ✅ | /api/sistema-176/preferencias |
| Sistema | Logo por empresa/CNPJ nos documentos (a marca SAL não muda) | ✅ | migração 176_c, src/core/marca.js |
| Sistema | Logo próprio em e-mails, página pública do contrato e relatório da contabilidade | ✅ | 179 src/core/marca.js; test/179-logo-proprio.test.js |
| Busca global | Abas dos módulos montados por JS | ✅ | GET /api/busca/abas, test/176-acabamentos.test.js |
| Financeiro | "Parece parcela da apólice" na lista do Financeiro | ✅ | GET /api/frente-176/financeiro/sugestoes-apolice |
| Reservas | PDF da reserva pelo WhatsApp (só por pessoa) | ✅ | src/reservas-176.js; em produção depende do WhatsApp conectado |
| Migração | Ensaio geral ponta a ponta com conjunto fictício (todas as entidades) | ✅ | test/177-ensaio-migracao.test.js, docs/ENSAIO-MIGRACAO-177.md |
| Migração | Roteiro do dia do corte (antes, durante, depois, voltar atrás) | ✅ | docs/ENSAIO-MIGRACAO-177.md |
| Migração | Situação "A pagar/A receber", valor ambíguo recusado, km decimal, cabeçalho de relatório, anexo com barra, conferência com soma | ✅ | regressões do teste 177 |
| Faturamento | Numeração de fatura/recibo continua do histórico importado por CNPJ; fatura sobre RAC importado | ✅ | teste 177 |
| Fleet master | Km no encerramento de contratinho importado por carro | ✅ | teste 177 |
| Migração | Layout real da exportação do LOCAVIA | ⬜ | depende de amostra da InfoSistemas (P-171a) |
| Migração | Itens do contrato master na importação | ✅ | 179 src/migracao-locavia.js; test/177-ensaio-migracao.test.js |
| Fleet master | Franquia de km no mês quebrado: inteira × proporcional (padrão proporcional na SAL) | ✅ | src/fleet-master/calc.js, test/frente178-decisoes.test.js |
| Governança | Desconto comercial por perfil: 10% quem atende, 15% gerentes, 20% Diretoria, acima só administrador | ✅ | src/decisoes-178.js, src/desconto-alcada.js |
| Compras | Envio do pedido "Compras — SAL" com o e-mail do setor; sem e-mail próprio usa o de envio do sistema | ✅ | src/decisoes-172.js, src/decisoes-178.js |
| Governança | Conferência dos padrões de 22/12 | ✅ | GET /api/decisoes-178 |

## Frente 179: itens do contrato master na importação e logo próprio (22/12/2026)

| Módulo | Funcionalidade | Situação | Evidência |
|---|---|---|---|
| Migração | Importação dos itens do contrato master (modelo, quantidade, valores, franquia) e dos serviços adicionais do item | ✅ | src/migracao-locavia.js (master_itens, master_servicos), migração 179_a, test/177-ensaio-migracao.test.js |
| Migração | Contratinho importado ligado ao item do master (nº do item ou modelo sem dúvida) | ✅ | testes "179 itens do master" |
| Migração | Layout real do LOCAVIA para itens do master | 🟡 | layout provável; falta amostra real (P-179a) |
| Migração | Desfazer lote de contratinhos; fatura já recebida bloqueia o desfazer | ✅ | src/migracao.js (opção undo) |
| Sistema | Logo próprio da empresa nos e-mails, na página pública de assinatura, na página simples do link e no relatório da contabilidade | ✅ | src/core/mailer-marca.js, src/contracts/, src/contabilidade.js, test/179-logo-proprio.test.js |

## Frente 180: revisão de defeitos e segurança das frentes 167–179 (22/12/2026)

| Módulo | Funcionalidade | Situação | Evidência |
|---|---|---|---|
| Fleet master | Fatura de despesa separada: um rascunho por grupo e por ciclo; o contratinho só fica faturado quando todos foram emitidos; sem desconto em dobro ao enviar ao Faturamento | ✅ | test/180-fleet-master.test.js |
| Patrimônio/OS/Compras/Venda | Pagamentos ou recebíveis em rascunho (170) bloqueiam a conta do fluxo antigo (conclusão da OS, recebimento da compra, venda), e vice-versa | ✅ | test/180-patrimonio.test.js |
| Faturamento | Taxa administrativa do cliente do contrato na OS reembolsável; rascunho avulso não fecha ciclo de master | ✅ | test/180-faturamento.test.js |
| LGPD | Anonimização limpa os dados de origem e os anexos da migração e o condutor avulso que gerou o cliente | ✅ | test/180-lgpd.test.js |
| Backup | Cópia dos arquivos inclui fleet-master, patrimonio-170, alienacao e migracao-anexos | ✅ | src/backup-arquivos.js |
| Segurança | CSV sem fórmula; arquivo acima do limite responde 400 em português | ✅ | testes 180 |

## Frente 181 — revisão de defeitos e segurança, parte 2 (22/12/2026)

| Área | O que foi corrigido | Situação | Prova |
|---|---|---|---|
| Dinheiro | Valor com ponto lido errado: "80.000" na quitação de alienação, diária "150.50", limite de crédito "5000.50" | ✅ | test/181-patrimonio.test.js, test/181-crm-rac.test.js |
| Escopo de unidade | Alienação (balões, veículos, anexos, encerramento) e avalista/fiador da reserva respondem 404 fora das unidades do usuário | ✅ | testes 181 |
| Permissão | Tirar cliente de "bloqueado" exige a permissão de desbloquear e motivo | ✅ | test/181-crm-rac.test.js |
| LGPD | Anonimização apaga endereços e contatos dos condutores do cliente | ✅ | test/181-crm-rac.test.js |
| Integridade | Contrato de alienação e taxa do veículo criados em transação (tudo ou nada) | ✅ | test/181-patrimonio.test.js |
| Faturamento | Substituição de fatura copia formas de pagamento, endereço, grupo, referência e dados fiscais da original (P-180c) | ✅ | test/181-faturamento.test.js |
| Sinistro | Os dois caminhos de cobrança do cliente se bloqueiam com 409 (P-180e) | ✅ | test/181-patrimonio.test.js |
| Servidor | JSON inválido ou grande demais responde 400/413 em português, sem detalhe interno | ✅ | test/181-telas.test.js |
| Telas | Frota › Veículos sem carro não rola de lado no celular; 164 telas/abas abertas com banco vazio sem erro | ✅ | test/181-telas.test.js |

## Frente 182 — decisões delegadas, segunda rodada (22/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| RAC | Tarifa Acordo com diária fixa passa pela alçada de desconto (tabela − fixa); sem tabela, só administrador | ✅ | src/rent/rac-locavia.js; test/182-decisoes-delegadas.test.js |
| RAC | Crédito avulso do fechamento soma ao desconto para a alçada | ✅ | src/rent/rac-locavia.js; test/182-decisoes-delegadas.test.js |
| CRM | Débito automático e dias de atraso do cliente só com crm.desbloquear, motivo e auditoria | ✅ | src/crm/customers.js, src/crm/pessoas-locavia.js; test/182-decisoes-delegadas.test.js |
| Fleet master | Fatura cancelada no Faturamento reabre o ciclo ("a faturar"), com auditoria, sem fatura nova | ✅ | src/faturamento.js, src/fleet-master/store.js; test/182-decisoes-delegadas.test.js |
| Patrimônio | Alienação: desfazer quitação (administrador, motivo, conta não paga); valor vazio recusado; quitado com parcela aberta no endividamento | ✅ | src/frota/alienacao.js; test/182-decisoes-delegadas.test.js |
| CRM | Restrição de carteira (cada pessoa só vê os clientes dela) | ⛔ | não existe a regra no sistema; depende de definição do dono (P-182a) |
| Integrações | Integração ativa não mostra mais a pendência do dono (P-05 com a chave do Asaas cadastrada) | ✅ | test/182-integracao-pendencia.test.js |

## Frente 183 — regional, receita de reserva e tarifa por calendário (22/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| SAL FLEET | Receita de reserva paga online na rentabilidade do carro (carro utilizado; antes da retirada = adiantamento de clientes) | ✅ | src/frota/rentabilidade.js; test/183-reserva-online-rentabilidade.test.js |
| Sistema | Filtro por regional em Faturamento, Financeiro, Frota, Rentabilidade, Reservas e Painel do gestor | ✅ | src/regional-183.js, src/core/escopo.js; test/183-regional-filtro.test.js |
| Sistema | Filtro por regional na Diretoria (blocos sem unidade marcados "Empresa toda") | ✅ | 193 src/regional-193.js; test/193-regional-blocos.test.js |
| Sistema | Filtro por regional no painel principal e no BI | ✅ | 193 test/193-regional-blocos.test.js |
| Comercial | Tarifa por calendário: acréscimo por fim de semana, feriado e data comemorativa (padrão do dono 15/25/50%, ligada em todas as empresas) | ✅ | src/tarifa-calendario-183.js, src/lion/pricing.js; test/183-tarifa-calendario.test.js |
| Comercial | Tarifa por calendário: tela do administrador com prévia e auditoria | ✅ | public/frente183.js |
| Comercial | Acréscimo de calendário discriminado na cotação, no texto ao cliente e na proposta | ✅ | src/contracts/store.js, src/lion/agent.js |
| Site | Acréscimo de calendário discriminado em Minhas reservas | ✅ (site depende de republicação, P-76) | 193 test/193-composicao-calendario.test.js |

## Frente 184 — vistoria completa (22/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Frota › Vistoria | Assinatura do cliente na tela (saída e devolução), recusa com motivo, trava após assinar | ✅ | src/frota/vistoria-184.js; test/184-vistoria.test.js |
| Frota › Vistoria | Laudo em PDF com a marca (checklist, fotos, assinatura, comparação com a saída) e download | ✅ | test/184-vistoria.test.js |
| Frota › Vistoria | Enviar laudo em PDF pelo WhatsApp (só por pessoa) | 🟡 | testado com remetente simulado (P-184f) |
| Frota › Vistoria | Rascunho de cobrança de avaria a partir da devolução (valor em branco; confirma quem tem permissão de faturamento) | ✅ | test/184-vistoria.test.js |
| Frota › Vistoria | Texto da assinatura editável por empresa | 🟡 | aguarda revisão do jurídico (P-184a) |
| Frota › Checklist | Tabela de itens e lista de vistorias em cartões no celular | ✅ | public/css/184.css |

## Frente 186 — Cadastros LOCAVIA e reauditoria do comparativo (22/12/2026)

Comparativo reauditado linha a linha (274 linhas): Coberto 201 · Parcial 32 · Falta 2 · Não confirmado 7 · Depende de terceiro/dono/contador 32 (docs/COMPARATIVO-LOCAVIA-SAL.md).

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Reservas | Origem comercial e voucher da reserva; aviso de feriado na retirada/devolução | ✅ | src/locavia-186.js; test/186-locavia-complementos.test.js |
| Reservas | Ocorrências negativas (motivos, registro, relatório CSV/PDF) | ✅ | src/locavia-186.js |
| CRM | Condutor principal do cliente | ✅ | src/locavia-186.js |
| Fornecedores | Cadastro PF/PJ pela equipe, dados fiscais de registro, gerar cliente | ✅ | src/locavia-186.js |
| CRM | Relatório de pessoas (clientes, condutores, fornecedores) CSV/PDF | ✅ | src/locavia-186.js |
| Multas | Tabela de infrações, órgão ligado a fornecedor, recurso com datas e resultado; pagamentos nos próximos 5 dias | ✅ | src/locavia-186.js |
| Frota | Histórico de km, km em lote e restrição em lote | ✅ | src/locavia-186.js |
| Compras | Itens do contrato com fornecedor | ✅ | src/locavia-186.js |
| Financeiro | Pagamentos abertos por fornecedor CSV/PDF | ✅ | src/locavia-186.js |
| Locação | Fechamento da locação em PDF | 🟡 | envio por e-mail depende do SMTP (P-10) |
| Manutenção | OS em PDF; listagem de OS em PDF/CSV; preventiva e planos em PDF | 🟡 | envio por e-mail depende do SMTP |
| Compras | Lista de NF de entrada em CSV/PDF | 🟡 | "Excel Contábil" depende do contador (P-186f) |

## Frente 187 — as 16 lacunas restantes das telas do LOCAVIA (22/12/2026)

Comparativo depois da frente: Coberto 216 · Parcial 17 · Falta 0 · Não confirmado 7 · Depende de terceiro/dono/contador 34 (274 linhas).

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Frota › Multas | Anexos do auto/notificação na própria multa | ✅ | src/locavia-187.js; test/187-a-registros.test.js |
| Frota › Multas | Modelos editáveis de carta e e-mail (gera texto e PDF; envio depende de SMTP) | 🟡 | src/locavia-187-docs.js; test/187-d-documentos.test.js |
| Frota › Taxas | Replicar taxa para outro exercício/placas | ✅ | src/locavia-187.js |
| Frota › Modelos | Equipamentos/acessórios do modelo ligados ao estoque | ✅ | src/locavia-187-frota.js; test/187-b-frota-manutencao.test.js |
| Frota › Implementos | Movimentação automática junto com o trator (opção da empresa) | ✅ | src/locavia-187-frota.js |
| Manutenção › OS | Reabrir OS concluída e desfazer cancelamento | ✅ | src/locavia-187-frota.js |
| Manutenção › OS | Etapas orçamento solicitado/recebido travando a compra | ✅ | src/locavia-187-frota.js |
| Compras | Requisição em PDF antes do pedido (e-mail depende de SMTP) | 🟡 | src/locavia-187.js |
| Compras | Mapa de cotação com itens de várias requisições | ✅ | src/locavia-187-compras.js; test/187-c-compras.test.js |
| Compras | Pagamento/estorno de várias ordens de compra de uma vez (rascunho) | ✅ | src/locavia-187-compras.js |
| Compras › Portal | Fornecedor lança requisição; pessoa de Compras aceita ou recusa | ✅ (site depende de republicação) | src/locavia-187-portal.js; test/187-f-portal-fornecedor.test.js |
| CRM › Vendedores | Canal de venda e carteira de seminovos | ✅ | src/locavia-187.js |
| Contratos | Observação livre no contrato emitido | ✅ | src/locavia-187.js |
| Locações › Encerramento | Registro da forma de pagamento no fechamento | ✅ | src/locavia-187.js |
| Faturamento › Relatórios | Comparativo por cliente e relatório de medições | ✅ | src/locavia-187-docs.js |
| Precificação | Tarifas de balcão nomeadas, por canal, com km livre e ativa/inativa | ✅ | src/locavia-187-tarifas.js; test/187-e-tarifas-balcao.test.js |

## Manual da plataforma — frentes 185, 188 e 190 (22/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Manual | Módulo "📘 Manual": 38 módulos, 275 capítulos, 441 passo a passos; índice, primeiros passos, página por perfil, anterior/próximo, impressão | ✅ | public/manual/*.json; src/manual.js; public/manual.js; docs/MANUAL.md |
| Manual | Pesquisa sem acento com destaque; também na busca da tela inicial | ✅ | test/185-manual.test.js |
| Manual | Selo "Você tem acesso / Sem acesso" por capítulo, conforme a permissão de quem lê; todos leem tudo | ✅ | test/185-manual.test.js |
| Manual | Botão "❓ Manual" em cada módulo abre o capítulo da aba ativa; "Abrir esta tela" | ✅ | public/manual.js |
| Manual | Teste de cobertura: aba sem capítulo falha (inclui abas de lv186.addTab, sub-abas dos Contratos, Tarifa por calendário) | ✅ | test/185-manual.test.js (20 testes) |
| Manual | Imagens nos capítulos mais usados (79 imagens); vídeos não | 🟡 | 198 public/manual/img/; vídeos: não previstos |

## Frente 189 — estabilidade da suíte de testes (22/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Qualidade | Suíte estável: relógio fixo nos testes que dependiam da data, subida do servidor de teste à prova de disputa de porta e com teto de 120 s | ✅ | test/apoio-relogio.js; test/apoio-servidor.js; test/189-*.test.js; docs/SEGURANCA-E-TESTES.md |
| BI | "Enviar agora" duas vezes no mesmo milissegundo: a segunda rodada não é mais descartada | ✅ | src/bi.js; test/bi-accounting-r3.test.js |

## Frentes 191, 192 e 193 (22/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Frota / Vistoria / Fleet | Trava contra cobrar a mesma avaria duas vezes (vistoria × encerramento do Fleet × fechamento do balcão), 409 dizendo onde está a cobrança | ✅ | src/frota/avaria-trava-191.js; test/191-avaria-trava.test.js |
| Comercial › Locações | Forma de pagamento do encerramento na própria tela de Fechamento e no cartão do pedido (só registro) | ✅ | public/rent.js; public/locavia-187.js |
| Comercial › Contratos / Locações | Troca rápida de aba e sub-aba sem erro (resposta atrasada descartada) | ✅ | public/app.js; public/contratos-extra.js; public/frente174.js |
| Cadastros LOCAVIA | Celular: seletor de aba e tabelas em cartões; teste do despachante de abas | ✅ | public/css/191.css; test/191-locavia-abas.test.js |
| Comparativo LOCAVIA × SAL | Quadro-resumo conferido por teste (216/17/0/7/34 = 274) | ✅ | test/191-comparativo-locavia.test.js |
| Homologação pela tela | Vistoria, caução, locação completa, balcão, alienação, Fleet, compras, Cadastros LOCAVIA e área do fornecedor executados pela tela com dados fictícios; 6 defeitos corrigidos com teste; Manual ajustado em 10 módulos | ✅ | test/192-homologacao.test.js; test/checkout-reserva.test.js |
| Frota › saída | Troca de carro ou substituto do mesmo pedido pode ser ligado na saída | ✅ | src/frota/checkout.js |
| Tarifa por calendário | Composição do preço (diária base + acréscimo por faixa + total) na cotação, pedido, PDF/e-mail, proposta do WhatsApp, textos fixos do Lion e Minhas reservas do site | ✅ (site depende de republicação) | src/lion/pricing.js; test/193-composicao-calendario.test.js |
| Regional | Filtro por regional nos blocos consolidados da Diretoria, no painel principal e no BI; blocos sem unidade marcados "Empresa toda" | ✅ | src/regional-193.js; test/193-regional-blocos.test.js |

## Frente 196 — restrição por carteira e auditoria do catálogo (22/12/2026)

Auditoria das 70 linhas ⬜/🟡 deste catálogo contra o código e os testes: 23 passaram a ✅, 3 de ⬜ a 🟡, 44 continuam (quase todas dependem de terceiro, contador, jurídico ou do dono).

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| CRM | Restrição por carteira de vendedor: opção da empresa (desligada por padrão, só o administrador liga); pessoa marcada só altera clientes da própria carteira na ficha, na Tarifa Acordo e na taxa administrativa; recusa 403 com o dono da carteira; tudo auditado | ✅ | src/crm/carteira-196.js; public/carteira-196.js; test/196-carteira-restricao.test.js; docs/CARTEIRA-RESTRICAO.md |
| CRM | Selo "Carteira de Fulano — só leitura para você" na ficha; capítulo no Manual | ✅ | public/carteira-196.js; public/manual/clientes.json |
| CRM | Restrição por carteira na leitura: alcance "não vê nem altera" (padrão quando ligada) ou "vê, mas não altera"; cliente de outra carteira some de listas, buscas, exportações e a ficha responde como inexistente; registros existentes continuam visíveis; pedido novo é recusado dizendo de quem é a carteira; inclui dados de origem da migração | ✅ | 197 src/crm/carteira-197.js; test/197-carteira-leitura.test.js; docs/CARTEIRA-RESTRICAO.md |
| Sinistros | Cobrança do cliente no fluxo antigo respeita o escopo de unidade (P-181f conferida) | ✅ | test/196-sinistro-cobranca-escopo.test.js |

## Frente 195 — escopo de unidade nos relatórios, textos de tela e trava de avaria (22/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| BI / Relatórios | Todos os relatórios do hub (tela, CSV, Excel, PDF, favorito, salvo, agendado) respeitam a unidade de quem pede; relatório sem unidade é recusado ao restrito com mensagem; envio agendado roda com o escopo de quem agendou limitado pelo do destinatário | ✅ | src/orcamento.js; src/bi.js; test/195-relatorios-escopo.test.js; test/195-bi-agendado-escopo.test.js |
| BI | Favorito, relatório salvo e envio agendado guardam a regional | ✅ | src/bi.js; src/bi-gerencial.js |
| Fleet / Vistoria | Trava da avaria em dobro cobre o carro substituído e a confirmação simultânea | ✅ | src/frota/avaria-trava-191.js; test/195-avaria-trava-troca.test.js |
| Patrimônio da frota | OS achada pelo número da OS ou pela placa, com escopo de unidade | ✅ | src/frota/os-170.js |
| Geral | Telas sem código interno de pendência nem nome técnico de permissão; caução com títulos e avisos certos; justificativa obrigatória no Decidir | ✅ | test/195-textos-de-tela.test.js |

## Frente 198 — imagens das telas no Manual (22/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Manual | Imagens das telas reais nos capítulos mais usados: 79 imagens WebP (2,47 MB) com dados fictícios; campo `imagens` (arquivo, legenda, alt) por capítulo e por tarefa; ampliar com clique (fecha com Esc/✕); carregamento tardio; sai na impressão | ✅ | public/manual/img/; public/manual.js; test/185-manual.test.js |
| Manual | Capturas reproduzíveis: `node scripts/manual-capturas.mjs` sobe banco vazio, cadastra dados fictícios e refaz as imagens | ✅ | scripts/manual-capturas*.mjs; docs/MANUAL.md |

## Frente 199 — datas cruas, carteira nos vínculos e textos de decisão (22/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Faturamento | A faturar › Contratos RAC encerrados: coluna Período em dd/mm/aaaa (era o número interno da data) | ✅ | public/faturamento-completo.js, public/ds.js; test/199-datas-na-tela.test.js |
| Plataforma (UX) | dsDate/dsDateTime aceitam data em segundos/milissegundos (fuso America/Cuiaba); varredura de datas cruas em telas e exportações | ✅ | public/ds.js, ligacoes.js, fin-rotinas.js, src/fleet-master/store.js, src/frota/plano-170.js, src/reservas-174.js |
| CRM › Restrição por carteira | Trocar o cliente de reserva existente passa pela conferência (recusa nomeada + auditoria) | ✅ | src/crm/carteira-197.js; test/199-carteira-vinculos.test.js |
| CRM › Restrição por carteira | Vínculo de cliente por código em sinistros, assistência, carro reservado, contrato master e indicação de marketing | ✅ | docs/CARTEIRA-RESTRICAO.md; test/199-carteira-vinculos.test.js |
| Tarefas | Tarefa criada pelo sistema sem código interno na tela | ✅ | public/tarefas.js, src/decisoes-172.js; test/199-textos-decisoes.test.js |
| Compras | Tela para cadastrar o e-mail do setor de compras (Requisições e pedidos › Opções de compras; validado e auditado) | ✅ | 200 public/compras.js; test/200-homologacao.test.js |

## Frente 200 — homologação pela tela das frentes 195–199 (22/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Locações | Prorrogar e trocar de categoria recebem a data em dd/mm/aaaa hh:mm; histórico do pedido sem código interno | ✅ | public/rent.js; test/200-homologacao.test.js |
| Faturamento / Patrimônio / Cadastros LOCAVIA | CSV de faturas, CSV de OS e PDF do fechamento com datas em dd/mm/aaaa | ✅ | src/faturamento-completo.js; src/frota/os-170.js; src/locavia-186.js |
| Orçamento e BI | Relatório só da empresa toda mostra explicação própria para quem é restrito por unidade | ✅ | public/orcamento.js |
| Horas úteis | Feriado estadual de MT conferido em fonte oficial (Lei Estadual 7.879/2002 — 20/11, já nacional); nada a cadastrar | ✅ | docs/HORAS-UTEIS.md |
| Homologação | Fluxos das frentes 195–199 executados pela tela com administrador, restrita por carteira e restrita por unidade; cerca de 150 exportações conferidas | ✅ | test/200-homologacao.test.js |

## Frente 201 — leitura comum nas telas (22/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Compliance | Auditoria em leitura comum (tela e exportação): ação com nome de tela, detalhe "Campo: valor", técnico recolhido; nada muda no que é gravado | ✅ | src/core/auditoria-leitura.js, public/seguranca.js, test/201-linguagem-de-tela.test.js |
| Plataforma (UX) | Telefone com máscara em todas as telas e na busca global (formatador único) | ✅ | public/formato-201.js, src/core/formato-tela.js |
| Plataforma (UX) | Pergunta padrão com data e hora, usada em prorrogar e trocar de categoria | ✅ | public/ds.js, public/rent.js |
| Fiscal | Competência em mm/aaaa e "1º trimestre de aaaa" (digitar e exibir; formato antigo aceito) | ✅ | public/fiscal.js |
| Relatórios | Estrela do hub reflete o favorito aberto e permite tirar | ✅ | public/orcamento.js |
| Compliance / Alçadas / Governança | Permissão mostrada pelo nome; código só na dica e na exportação | ✅ | public/seguranca.js, public/alcadas.js, public/governanca.js |
| Contabilidade | Origens de cobrança com nome de tela no de-para | ✅ | src/contabilidade.js |

## Frente 202 — pendências em ordem e apresentação (22/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Governança do projeto | Pendências organizadas por quem deve (dono, terceiros, desenvolvimento, resolvidas) com quadro-resumo | ✅ | sal/PENDENCIAS.md, test/202-pendencias.test.js |
| Segurança / Auditoria | Ações da Auditoria com nome próprio (mais 416 rótulos; nenhuma sai com código) | ✅ | src/core/auditoria-acoes-202.js, test/202-apresentacao.test.js |
| Segurança / Compliance | Planilha da matriz de permissões igual à tela (nome da permissão, código em coluna própria) | ✅ | src/seguranca.js |
| Exportações | Telefone com máscara em CSV, PDF e impressos pelo formatador único | ✅ | src/core/formato-tela.js, src/locavia-186.js |
| Manual | Pesquisa também nas legendas e textos alternativos das imagens | ✅ | src/manual.js, public/manual.js |

## Frente 203 — documentos por e-mail, Assistência ligada ao cliente, migração e rentabilidade por unidade (22/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Documentos | OS, fechamento da locação, contrato, carta de multa e requisição de compra enviados em PDF pelo botão "Enviar por e-mail" (ação humana; mesma permissão de ver o documento; auditoria e histórico; proteção contra envio repetido) | ✅ | src/docs-email-203.js; test/203-a-docs-email.test.js; docs/FRENTE-203.md |
| Frota | Ficha do carro: quadro "Carro reservado para cliente", respeitando unidade e carteira | ✅ | src/frota/reservado-203.js |
| Assistência 24h | Chamado ligado ao cadastro do cliente (opcional), com a restrição por carteira | ✅ | src/frota/assistencia.js |
| Migração | Dias de débito e débito automático do cliente só com a permissão de desbloquear, com motivo e auditoria | ✅ | src/migracao.js |
| Diretoria e BI | Rentabilidade com a unidade de quem pede; adiantamento de clientes por unidade | ✅ | src/bi.js; src/diretoria.js |
| E-mail | Empresa do contexto nos e-mails do portal e no teste de e-mail | ✅ | src/core/email-empresa-203.js |

## Frente 204 — homologação do envio por e-mail e fichas no celular (22/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Frota › Multas | Cartas enviadas por e-mail na ficha da multa | ✅ | src/docs-email-203.js, public/frente-203.js, test/204-a-envio-documentos.test.js |
| Documentos por e-mail | Nome fantasia da empresa no assunto, na assinatura e no remetente (inclusive empresa não principal) | ✅ | src/core/email-empresa-203.js |
| Compras | PDF da requisição ao fornecedor sem cotações de concorrentes e sem assinaturas internas | ✅ | src/locavia-187.js |
| Locações › Fechamento | PDF do cliente sem orientações internas | ✅ | src/locavia-186.js |
| Fichas de detalhe | Sem transbordo a 390 e 360 px | 🟡 | public/css/204.css, test/204-b-celular.test.js; falta aparelho real (P-204d) |
| Contabilidade | Relatório para imprimir legível no celular | ✅ | src/contabilidade.js |
| Reservas | PDF e e-mail da reserva com composição do preço conferida | ✅ | src/ged/pdf.js; docs/FRENTE-204.md |
| Vistoria | Redução das fotos do laudo | 🟡 | componente não declarado (P-184e) |

## Frente 205 — QA de telas no repositório, fichas no celular e banco de demonstração (23/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Qualidade das telas (QA) | Roteiro automático que abre todos os módulos, abas e fichas no computador e no celular (390 e 360 px), claro e escuro, e mede transbordo, toque, texto cortado, datas, telefones e códigos internos | ✅ | scripts/qa-telas/rodar.mjs; docs/QA-TELAS.md |
| Qualidade das telas (QA) | Conferência das fichas em celular de verdade (teclado na tela, contraste) | ⬜ | P-205a |
| Plataforma | Banco de demonstração com empresa fictícia (ZAPDESK_DEMO=1), sem alterar a produção | ✅ | test/205-a-empresa.test.js |
| Plataforma | Nome fantasia da empresa (e não o nome interno) em Frota, RH, painel executivo, Lion e troca de empresa | ✅ | src/core/email-empresa-203.js |
| Telas no celular | Links de texto, campos de RH e Jurídico, janelas do Financeiro e variáveis do disparo com 40 px de toque e sem transbordo | ✅ | public/css/205.css; test/205-b-telas.test.js |
| Telas | Data e hora sem segundos nas telas e nos relatórios impressos | ✅ | test/205-b-telas.test.js |
| Cadastros LOCAVIA | Relatório de pessoas com a situação em texto comum | ✅ | src/locavia-186.js |

## Frente 207 — ensaio geral de um mês de operação (23/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Ensaio geral | Simula um mês de locadora (26 locações, 2 contratos do Fleet, multas, OS, compras, sinistro, fechamento) com perfis reais e confere 51 invariantes entre módulos | ✅ | scripts/ensaio-mes.mjs; docs/ENSAIO-GERAL-207.md; test/207-ensaio.test.js |
| Locações | Pedido com saída registrada não expira pela validade da aprovação | ✅ | src/lion/reservations.js; test/207-a-defeitos.test.js |
| Faturamento / RAC | Taxa administrativa do encerramento cobrada uma vez; desbloqueio do inadimplente pelo administrador vale para aprovar reserva e emitir contrato | ✅ | src/faturamento-completo.js; src/crm/pessoas-locavia.js |
| Contabilidade | Recibo parcial de fatura vira rascunho contábil quando o saldo é baixado no Caixa | ✅ | src/contabilidade.js |
| Fleet | A fatura mensal herda a unidade do contrato master | ✅ | src/fleet-master/store.js |
| Integridade | Cobrança de fechamento substituída por fatura não é acusada como problema | ✅ | src/core/integridade.js |

## Frente 206 — Manual conferido na tela e imagem em quase todo capítulo (23/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Manual | Conferência na tela: cada capítulo aberto por "Abrir esta tela" e cada nome em negrito procurado na tela (278 capítulos, 2.595 nomes); 107 nomes e 14 rótulos de aba corrigidos; nomes de 10 módulos iguais aos do botão | ✅ | scripts/manual-conferir.mjs; test/206-manual.test.js |
| Manual | 46 fluxos executados de ponta a ponta clicando de verdade (cotar → reservar → entregar → devolver → fechar → faturar → receber; cliente; multa; OS; compras; Fleet; cobrança; relatórios; usuários) | ✅ | scripts/manual-fluxos.mjs |
| Manual | Imagem em 267 de 278 capítulos: 290 imagens, com dados fictícios | ✅ | public/manual/img/; scripts/manual-capturas-roteiro.mjs |
| Manual | Imagem nos 11 capítulos restantes e legendas revisadas uma a uma | 🟡 | P-206d, P-206e |
| Manual | Por função / perfil: "O seu primeiro dia" em 10 funções (novas: Compras e Faturamento), coerente com os perfis prontos | ✅ | public/manual/por-perfil.json; test/206-manual.test.js |
| Manual | Pesquisa em linguagem comum: ignora palavras de ligação e aceita variações da palavra; 34 perguntas acham o capítulo certo entre os 3 primeiros | ✅ | src/manual.js; public/manual.js |
| Manual | "Abrir esta tela" alcança as abas dos grupos Cobrança e Planejamento do Financeiro | ✅ | public/manual.js |

## Frente 208 — segunda parte do ensaio: pagamento online, virada do ano e perfis (23/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Ensaio geral | Janeiro/2027 sobre dezembro, com gateway de pagamento simulado local: 69 conferências novas (120 no total) | ✅ | scripts/ensaio-mes.mjs --parte2; docs/ENSAIO-GERAL-208.md; test/208-ensaio.test.js |
| Pagamentos | Variável só de teste que aponta o gateway para a própria máquina (nunca em produção) | ✅ | src/pagamentos/asaas.js; docs/PAGAMENTOS.md |
| Faturamento | Recebido e saldo da fatura contam a baixa pelo Caixa e as parcelas pagas | ✅ | src/faturamento.js |
| Fleet | Medição fechada atualiza o km do carro; a troca de carro preserva o km do carro que saiu | ✅ | src/fleet-master/store.js |
| Rentabilidade | Fatura de encerramento de reserva paga online conta como receita do carro | ✅ | src/frota/rentabilidade.js |
| Perfis de acesso | Tabela "tarefa → perfil que consegue" (52 tarefas, 10 perfis) e proposta de ajuste | 🟡 | docs/ENSAIO-GERAL-208.md; P-207k (decisão do dono) |

## Frente 209 — ensaio da migração com base grande (23/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Migração | Ensaio com base grande (3.000 clientes, 10.293 linhas): invariantes com a conta, importação interrompida, operação sobre a base migrada, roteiro do dia | ✅ | scripts/ensaio-migracao.mjs; docs/ENSAIO-MIGRACAO-209.md |
| Migração | Trava do desfazer enxerga alteração feita no mesmo segundo da importação | ✅ | src/migracao.js; test/209-migracao.test.js |
| Migração | Conferência LOCAVIA: total em aberto de todos os clientes (lista limitada aos 500 maiores) | ✅ | src/migracao-locavia.js |
| Migração | Aviso na prévia para contrato aberto de carro que não está "Locado" | ✅ | src/migracao-locavia.js |
| Migração | CSV com linha de cabeçalho de relatório contendo vírgula; andamento na tela ao carregar, importar e desfazer | ✅ | src/caixa.js; public/migracao.js |
| CRM | Busca de clientes sem diferenciar maiúsculas e acentos; a lista informa o total | ✅ | src/crm/customers.js |
| Migração | Caução, saldo a favor do cliente e saldos bancários | ⬜ | sem entidade no importador (P-209g) |
| Migração | Layout real do LOCAVIA | 🟡 | ensaio com o formato aceito hoje; falta o arquivo (P-23, P-04) |

## Frente 210 — auditoria de acesso (23/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Segurança | Matriz automática de todas as rotas (2.128: 40 públicas justificadas, 2.088 classificadas); rota nova sem classificação derruba o teste | ✅ | test/210-a-matriz-rotas.test.js; scripts/auditoria-rotas.mjs; docs/AUDITORIA-ACESSO-210.md |
| Segurança | Isolamento entre empresas, unidades e carteiras em todas as rotas; proprietário, repasse, documentos de veículo e apólice respeitam a unidade | ✅ | test/210-b-isolamento.test.js |
| Segurança | Portal do cliente e do fornecedor e links públicos (contrato, fatura): token alterado, vencido ou de outra conta é recusado | ✅ | test/210-c-portais-links.test.js |
| Segurança | Lion, rotinas e gateway recusados em toda ação que exige pessoa, inclusive nas frentes 195–208 | ✅ | test/210-d-lion-automacoes.test.js |
| Segurança | Sessão, verificação em duas etapas e envio de arquivo: arquivo com página ou script dentro sai só como download; erro sem caminho interno | ✅ | test/210-e-sessao-entrada.test.js; src/server.js |

## Frente 211 — pendências de desenvolvimento (23/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Compliance › Integridade | Nova verificação "multa cobrada do cliente sem conta a pagar ao órgão" | ✅ | src/core/integridade.js; test/211-a-integridade-multa.test.js |
| Orçamento e BI | Relatório salvo com botão para baixar o PDF | ✅ | test/211-b-impressos-bi-regua.test.js |
| Financeiro › Régua de cobrança | Botão "Ver o que seria enviado agora" (prévia; nada é enviado) | ✅ | test/211-b-impressos-bi-regua.test.js |
| Contabilidade, Frota, Migração | Impressos com ponto de milhar | ✅ | test/211-b-impressos-bi-regua.test.js |
| Manual | Imagem em 276 de 278 capítulos; "Abrir esta tela" espera o módulo carregar; selo "Sem acesso" conferido por teste | ✅ | test/211-c, 211-d, 211-i |
| Telas | Nome comum ao lado dos identificadores de integração | ✅ | test/211-f-nome-comum.test.js |
| Testes | Espera por condição, relógio simulado que alcança o banco, roteiro de datas simuladas até 2031 (60 de 60 datas rodadas) | ✅ | scripts/testes-em-datas.mjs |

## Frente 214 — pendências de desenvolvimento restantes (23/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Empresa | Telefone, nome e site do robô, do chat do site e do portal vêm do cadastro da empresa | ✅ | src/core/dados-empresa-214.js; test/214-a-empresa-robo.test.js |
| Faturamento, Frota | Rascunho da conta a pagar ao órgão para multa já cobrada do cliente | ✅ | test/214-b-multa-conta-pagar.test.js |
| Clientes, Financeiro | "Carregar mais", exportação completa e aviso de lista cortada; separador de CSV pela primeira linha | ✅ | test/214-c, test/214-d |
| Indicadores | Inadimplência com títulos migrados, com a conta explicada na tela | ✅ | src/bi.js; docs/BI.md |
| Auditoria | Toda ação, entidade e campo gravado tem nome em português | ✅ | test/214-e-auditoria-rotulos.test.js |
| Segurança | Código de "sem permissão" nas recusas; funções que gravam conferem o autor por dentro | ✅ | test/214-f-acesso.test.js |
| Manual | 8 telas com dados de exemplo; 66 imagens conferidas em tamanho real | 🟡 | P-206d, P-206e |

## Frente 212 — uso simultâneo e carga (23/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Plataforma | Uma operação por vez nas ações que falam com o gateway (capturar e liberar caução, cancelar cobrança) | ✅ | src/core/exclusivo.js; test/212-simultaneo.test.js |
| Plataforma | Aviso "alterada por outra pessoa" em cliente, carro, reserva e ordem de serviço | ✅ | src/core/trava-otimista.js; test/212-simultaneo.test.js |
| Financeiro, Caixa, Auditoria | Procura em todos os lançamentos, totais do extrato de todas as movimentações, aviso na exportação da auditoria | ✅ | test/212-listas.test.js |
| Plataforma | Ensaio de carga (3.000 clientes, 2 anos, 639 MB): 947 consultas, 1 acima de 1 s; 30 pessoas ao mesmo tempo sem erro; índices novos | 🟡 | scripts/ensaio-carga.mjs; docs/ENSAIO-CARGA-212.md; P-212c a P-212e |

## Frente 213 — restauração da cópia de segurança (23/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Backup | Teste automático de restauração depois de cada backup, botão "Testar restauração agora" e alerta na Saúde do sistema | ✅ | src/backup-ensaio.js; POST /api/backup/teste-restauracao; test/213-b, 213-c |
| Backup | Alerta "Chave dos documentos" quando o servidor é religado com chave diferente da do banco | ✅ | src/backup-ensaio.js; test/213-b |
| Backup | Ferramentas de restauração recusam cópia danificada sem gravar nada; retrato do banco para comparar | ✅ | src/tools/restaurar-banco.mjs, restaurar-arquivos.mjs, retrato-banco.mjs; test/213-a |
| Backup | Envio do banco ao Dropbox em partes acima de 140 MB | 🟡 | src/backup.js; test/213-b (só Dropbox simulado); P-213a |
| Backup | Ensaio de desastre repetível e roteiro de restauração | ✅ | scripts/ensaio-desastre.mjs; docs/RESTAURACAO.md; docs/ENSAIO-DESASTRE-213.md |

## Frente 215 — listas com teto e travas (23/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Plataforma | Aviso "Mostrando X de Y" em Faturas, Pedidos, Multas, Ordens de serviço, Inadimplentes, Contratos, Relatório de atendimento e Rateio | ✅ | src/core/lista-teto.js; test/215-a-listas-teto.test.js |
| Faturamento | Exportação CSV de faturas leva todas as do filtro (antes parava em 500) | ✅ | src/faturamento-completo.js; test/215-a |
| Atendimento | Relatório: procura em todos os atendimentos do período e planilha completa (antes 2.000) | ✅ | src/reports.js; test/215-a |
| Financeiro | Rateio: filtros "Rateadas" e "Sem rateio" olham todas as movimentações do período; CSV de lançamentos registrado na auditoria | ✅ | src/fin-gestao.js; src/financeiro-routes.js; test/215-a, 215-b |
| Frota | Multas: procura acha nome com acento; caução: "Atualizar" aceita um pedido por vez | ✅ | src/frota/multas.js; src/frota/caucao.js; test/215-a, 215-b |
| Plataforma | Aviso de corte nas demais listas com teto | ✅ | frentes 219, 221 e 222; test/219-b; test/221-a; test/222-a |

## Frentes 216 e 217 — desempenho, cifra em fluxo e imagens do Manual (23/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Plataforma | Doze índices novos e consultas reescritas (reforma tributária, inadimplentes, indicadores, painel do Lion, custo total, precificação, exportação da Auditoria, portal do proprietário), com resposta idêntica | ✅ | src/core/indices-216.js; docs/DESEMPENHO-216.md; test/216-a-desempenho-identico.test.js |
| Backup | Cifra, envio e restauração do banco em fluxo, mesmo formato de arquivo | ✅ | src/core/docs-crypto.js; src/backup.js; test/216-b-cifra-fluxo.test.js |
| Manual | As 300 imagens abertas uma a uma e conferidas contra o capítulo; 45 telas vazias com dados fictícios; conferidor sem falso "não achado" | ✅ | docs/MANUAL-IMAGENS-217.md; test/217-manual-imagens.test.js |
| Manual | Imagem dos 2 capítulos do site e das 17 telas que estavam vazias; 302 imagens, nenhum capítulo sem imagem | ✅ | scripts/manual-capturas-dados.mjs; scripts/manual-capturas-roteiro.mjs; docs/MANUAL-IMAGENS-217.md |

## Frente 219 — unidade na consulta, procura sem acento e mais listas com aviso (23/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Plataforma | Filtro de unidade na consulta: a pessoa restrita vê e conta todos os registros das suas unidades em Pedidos, Contratos, Multas, Ordens de serviço, Abastecimentos e Pedágios | ✅ | src/core/escopo.js; test/219-a-escopo-e-acento.test.js; test/219-b |
| Plataforma | Procura sem acento e sem diferença de maiúsculas em Pedidos, Contratos, Faturas, Recibos, Multas, Ordens de serviço, Abastecimentos e Pedágios | ✅ | src/core/sem-acento.js; test/219-a |
| Plataforma | Aviso "Mostrando X de Y" em mais 26 listas (recibos, lançamentos contábeis, abastecimentos, pedágios, Fleet, governança, qualidade, RH, jurídico, patrimônio, compras) | ✅ | src/core/lista-teto.js; test/219-b-demais-listas-teto.test.js |
| Fleet | Exportação dos contratos leva todos os do filtro (antes parava em 1.000) | ✅ | src/fleet-master/store.js; test/219-b |
| Plataforma | Aviso de lista cortada nas demais listas de tela com teto fixo e em Conversas | ✅ | frentes 221 e 222; test/221-a; test/222-a; docs/ENSAIO-CARGA-212.md |

## Frente 218 — defeitos de tela (24/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Compliance | Auditoria: ajustes alterados com o nome de tela de cada ajuste | ✅ | src/core/auditoria-rotulos-218.js; test/218-a-auditoria-ajustes.test.js |
| Manual | Atalho de uma tela para um capítulo; nenhuma tela cita arquivos de documentação; módulo "Compliance e riscos" com o nome da janela | ✅ | public/manual.js; test/218-b-telas.test.js |
| Cadastros LOCAVIA | Situação do carro com nome de tela | ✅ | src/locavia-186.js; src/locavia-187-frota.js; test/218-c-situacao-carro.test.js |
| Financeiro, Faturamento | Barra de abas presa abaixo do cabeçalho ao rolar; campos e colunas espremidos corrigidos em Indicadores, Compliance, Precificação, Fleet, RH e Patrimônio | ✅ | public/caixa.js; public/css/financeiro.css; test/218-b |

## Frente 221 — aviso de corte nas listas que crescem (24/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Plataforma | Listas de tela com teto avisam "Mostrando X de Y": 77 de 115 consultas da varredura; 28 ainda sem aviso | 🟡 | test/221-a; test/221-b; docs/ENSAIO-CARGA-212.md; P-221a |
| Atendimento | Conversas: aviso de lista cortada no fim da caixa de entrada | ✅ | test/221-a-listas-prioritarias.test.js |
| Comercial | Fechamentos, A fechar, Prorrogações e Mapa de reservas: unidade e filtros na consulta; planilha de reservas leva todas | ✅ | test/221-a |
| Faturamento | A faturar: itens já em rascunho ou fatura não escondem os que faltam | ✅ | test/221-a |
| Documentos | Filtro de validade vale para todos os documentos | ✅ | test/221-a |
| Frota | Sinistros, Apólices, Garantias, Assistência 24h, taxas e movimentações: pessoa restrita vê todos os da sua unidade; arquivo de notas de entrada completo | ✅ | test/221-a; test/221-b-demais-listas.test.js |

## Frente 220 — atalho do Manual no celular e sobras (24/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Manual | "Abrir esta tela" alcança as abas no celular (Ajustes, Cadastros LOCAVIA) e reescolhe a aba de dentro se a tela redesenha | ✅ | public/manual.js; test/220-a-manual-e-nomes.test.js |
| Plataforma | Falta de permissão mostra o nome da permissão, não o código | ✅ | src/core/permissions.js; test/220-a-manual-e-nomes.test.js |
| Fleet, Governança | Procura e período em Medições, Rascunhos e faturas e Reuniões | ✅ | test/220-b-listas.test.js |
| Frota, Jurídico | Totais de Abastecimentos, Pedágios e Custos do jurídico somados no banco | ✅ | src/frota/combustivel.js; src/juridico.js; test/220-b-listas.test.js |
| Plataforma | Procura sem acento em RH, jurídico, patrimônio, compras, Fleet, lançamentos contábeis e Qualidade | ✅ | src/core/sem-acento.js; test/220-b-listas.test.js |

## Frente 223 — imagens do Manual (24/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Manual | Conferidor: nome escrito igual vale mais que o parecido; conferência completa sem diferença de grafia | ✅ | scripts/manual-conferir.mjs; scripts/manual-conferir-enfase.json; docs/MANUAL.md |

## Frente 222 — listas restantes e medição (24/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Plataforma | Listas de tela com teto: as 115 consultas tratadas (103 avisam "Mostrando X de Y", 5 sem tela, 7 por desenho) | ✅ | test/222-a; test/222-b; docs/ENSAIO-CARGA-212.md |
| Atendimento | Conversas: procura ignora acento em nome, empresa, última mensagem e etiqueta | ✅ | test/222-b |
| Jurídico | Listas de escolha de cliente e colaborador ignoram acento | ✅ | test/222-b |
| Governança | Fila de decisões mostra o nome do tipo de documento | ✅ | test/223-nomes-na-fila.test.js |

## Frente 224 — teto no cruzamento de garantias e defeitos de tela (25/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Frota | Garantias: cruzamento com ordens de serviço com tetos, total e aviso de corte; consultas preparadas uma vez | ✅ | src/frota/garantia.js; test/224-a-garantia-cruzamento.test.js |
| Cadastros LOCAVIA | Cada abertura de aba tem a sua área de desenho; a aba marcada rola para a vista | ✅ | public/locavia-186.js; test/224-b-telas.test.js |
| Site | Solicitação aberta pela equipe não aparece como "Nova resposta"; unidade por extenso no plural (depende de republicar o site) | ✅ | src/portal/accounts.js; test/224-b-telas.test.js |

## Frente 225 — medições com volume, Contabilidade e leituras com autor (25/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Jurídico | Quem é restrito a unidades e tem a permissão recebe o motivo da recusa, com o nome da permissão e quem libera | ✅ | src/decisoes-172.js; public/juridico.js; test/225-a-acesso.test.js |
| Plataforma | Listas de RH, Jurídico, Patrimônio, Compras, Alienação, Marketing, Faturas e Relatório de atendimento medidas com volume; sete índices e consultas preparadas uma vez | ✅ | src/core/indices-225.js; src/core/preparada.js; test/225-b-desempenho.test.js |
| Contabilidade | "Gerar do Financeiro" e "lançar em lote" mais rápidos, com os mesmos lançamentos linha a linha | ✅ | src/contabilidade.js; test/225-b-desempenho.test.js |
| Compliance | Sete leituras com dado restrito conferem pessoa e permissão por dentro | ✅ | src/bi-gerencial.js; src/licitacoes/store.js; test/225-a-acesso.test.js |

## Frente 226 — itens parciais do comparativo com o LOCAVIA (25/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Comercial | Reajuste da tarifa base em lote como proposta (prévia, motivo, uma sugestão por categoria; a diária só muda no aceite de quem aprova preços) | ✅ | src/tarifa-lote-226.js; test/226-a-tarifa-lote.test.js; docs/PRECIFICACAO.md |
| Contratos | Quadro "Faturas deste contrato" no cartão do contrato | ✅ | src/locavia-226.js; test/226-b-relatorios-faturas.test.js |
| Indicadores | Relatórios de seminovos (à venda, vendas, por vendedor, por mídia) e posição da frota | ✅ | src/relatorios-226.js; test/226-b-relatorios-faturas.test.js |
| Indicadores | Comissão de venda de seminovos | ⬜ | P-186e (regra do dono) |

## Frente 227 — sobras das frentes 225 e 226 (25/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Indicadores | Gráfico dos relatórios de seminovos com o valor certo; detalhe da linha legível no celular | ✅ | src/relatorios-226.js; test/227-c-telas.test.js |
| Contratos | Quadro "Faturas deste contrato" com todas as colunas à vista | ✅ | public/css/226.css; test/227-c-telas.test.js |
| Faturamento, Contabilidade | Relatório e arquivo de medições lidos em blocos; lista de lotes contábeis sem ler o arquivo de cada lote | ✅ | src/core/indices-227.js; test/227-b-desempenho.test.js |
| Compliance | Mais sete funções com dado ou arquivo restrito conferem pessoa e permissão por dentro | ✅ | test/227-a-acesso.test.js |

## Frente 228 — imagens do Manual, gráfico no celular e funções de acesso (25/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Manual | 163 das 305 imagens refeitas com a tela e os dados de exemplo de 25/12/2026 | ✅ | docs/MANUAL-IMAGENS-217.md; test/228-c-manual.test.js |
| Indicadores | Eixo do gráfico de barras mostra só as marcas que cabem em tela estreita; valor de barra negativa com lugar próprio | ✅ | public/ds-chart.js; test/228-b-grafico.test.js |
| Compliance | 55 funções de acesso examinadas uma a uma; nove passaram a conferir pessoa e permissão por dentro | ✅ | docs/ACESSO-FUNCOES-228.md; test/228-a-acesso.test.js |

## Frente 229 — funções que paravam na validação antes de olhar o autor (25/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Compliance | 117 funções examinadas uma a uma; 75 passaram a conferir pessoa (e permissão, onde só a rota chama) por dentro, 21 delas de operação financeira, contratual ou de acesso; lista fechada de 166 para 93 | ✅ | src/core/autor-229.js; test/229-a-acesso.test.js; docs/ACESSO-FUNCOES-229.md |
| Comercial | Tela de Pedidos de reserva com desempate por número quando a hora é igual | ✅ | src/lion/reservations.js; test/229-b-ordem.test.js |

## Frente 230 — prova de não-regressão da frente 229 (25/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Compliance | Mapa dos 156 pontos que chamam as 75 funções conferidas por dentro, com origem e autor; operações do portal, do robô, do Lion e das rotinas exercitadas de ponta a ponta sem recusa | ✅ | docs/ACESSO-CHAMADAS-230.md; test/230-b-operacoes.test.js; test/230-c-mapa.test.js |
| Portal | Importação da listagem exige administrador também por dentro | ✅ | src/portal/importar.js; test/230-c-mapa.test.js |

## Frente 231 — operações sem teste, roteiros de ensaio e permissão por dentro (25/12/2026)

| Área | O que foi feito | Situação | Prova |
|---|---|---|---|
| Compliance | Sete operações, venda de veículo, alienação e aprovação de rascunho exercitadas pela rota com o efeito conferido; dez funções que só exigiam "pessoa" passam a exigir por dentro uma das permissões das operações que chamam | ✅ | test/231-a-operacoes.test.js; test/231-b-doze.test.js; docs/ACESSO-OPERACOES-231.md |
| Tecnologia/Segurança | Ensaios do mês (121 conferências, 0 que não fecham) e de desastre (33, 0 que não fecham) com roteiro corrigido | ✅ | test/231-c-rotacao.test.js; docs/ENSAIO-GERAL-208.md; docs/ENSAIO-DESASTRE-213.md |

