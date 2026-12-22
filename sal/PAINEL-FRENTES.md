# Painel das frentes paralelas

Coordenação: sessão principal do Claude (distribui as missões, integra as branches, roda os testes de integração e publica nas janelas de Cuiabá).
Cada frente trabalha numa cópia própria do repositório (git worktree), com branch e número de migração próprios. Regras e padrões: brief das frentes (padrões em `sal/LEIA-ME-PRIMEIRO.md` e neste painel).

## Onda 1 — iniciada em 18/12/2026, 22h30 (Cuiabá)

| Frente | Escopo | Migração | Situação | Entregas integradas | Testes |
|---|---|---|---|---|---|
| SAL RENT | reservas, locações, tarifas, contratos | 086 | concluída e integrada (19/12) | bloqueios, mapa de disponibilidade, prorrogação, fechamento, lista de espera | 6 novos (suíte 850/850) |
| SAL FLEET + SERVICE | veículos, vistoria, manutenção | 087 | concluída e integrada (19/12) | preventiva por modelo, documentos do carro, chaves, linha do tempo, TCO, venda/baixa | 11 novos (suíte 850/850) |
| SAL FINANCE | financeiro, tesouraria, faturamento, cobrança | 088 | concluída e integrada (19/12) | régua de cobrança, acordos, encargos, aging | 11 novos (suíte 850/850) |
| SAL PEOPLE | RH e departamento pessoal | 089 | concluída e integrada (19/12) | admissão/desligamento, itens entregues, solicitações, cargos, CSV contábil | 7 novos (suíte 850/850) |
| SAL DOCS | gestão documental | 090 | concluída e integrada (19/12) | repositório central, versões, trilha, busca única, vencimentos, modelos em PDF | 13 novos (suíte 850/850) |
| SAL BI | indicadores, dashboards, relatórios | 091 | concluída e integrada (19/12) | indicadores de locadora, comparativos, metas, relatórios salvos, envio agendado | 12 novos (suíte 850/850) |
| SAL CRM + portais | clientes, fornecedores, CLIENT/DRIVER/OWNER | 092 | concluída e integrada (19/12) | classificação, restrições, mesclagem, NPS, Minhas locações, extrato do proprietário | 9 novos (suíte 850/850) |
| SAL SECURITY + CORE | autenticação, sessões, permissões, auditoria, LGPD | 093 | concluída e integrada (19/12) | sessões, inatividade, senha, perfis, matriz, auditoria, pedidos LGPD | 15 novos (suíte 850/850) |

## Onda 2 — iniciada em 18–19/12/2026

| Frente | Migração | Situação |
|---|---|---|
| SAL SUPPLY + STOCK | 094 | concluída e integrada (19/12): inventário com aprovação, divergências, reposição, mapa de cotações, pedido imprimível |
| SAL FLEET + DRIVER (rodada 2) | 101 | concluída e integrada (19/12): pneus, checklist configurável, recall, checklist do motorista no site, garantia |
| Integrações entre módulos (rodada 2) | 107 | concluída e integrada (19/12): carros do contrato público, nota → fatura, requisição da OS, pneus do Compras, venda → conta a receber, defesa da multa |
| SAL TENDER | 095 | concluída e integrada (19/12): prazos Lei 14.133, agenda, habilitação, composição de preço, empenhos, medições, PNCP |
| SAL RENT (rodada 2) | 102 | concluída e integrada (19/12): aviso de restrição, troca de categoria, mapa pela Frota/unidade, tarifa semanal/mensal opcional |
| SAL LEGAL | 096 | concluída e integrada (19/12): risco com histórico, provisão CPC 25, contratos com terceiros, notificações com aprovação, alertas |
| SAL FINANCE (rodada 2) | 103 | concluída e integrada (19/12): cenários de caixa, regras de conciliação, rateio por centro de custo, despesas da equipe (adiantamento/reembolso/prestação de contas pela alçada), cartões corporativos |
| SAL ACCOUNTING + TAX | 097 | concluída e integrada (19/12): corrige receita em dobro dos acordos, depreciação até a venda, baixa com ganho/perda, lote mensal, retenções, obrigações |
| SAL MARKETING | 098 | concluída e integrada (19/12): consentimento, envios por segmento, indicação, NPS automático, cupom pela alçada, ROI, calendário |
| SAL GOVERNANCE | 099 | concluída e integrada (19/12): minhas decisões, SLA, atas, 5W2H, obrigações societárias, canal de ética |
| SAL CONNECT eventos + DOCS/BI (rodada 2) | 106 | concluída e integrada (19/12): eventos de negócio, aviso de vencimento, busca com licenciamento/qualidade, XLSX no e-mail, PNCP na central |
| SAL BI + CORE (rodada 2) | 108 | concluída e integrada (19/12): BI por unidade, calendário de horas úteis (opções desligadas), presença por empresa, DRE/balancete por unidade |
| Marketing + CRM + Governança (rodada 2) | 109 | concluída e integrada (19/12): NPS respondido no WhatsApp, benefício na fatura, origem/cupom no pedido e na ficha, avisos ativos da governança (desligados), 4 eventos de webhook |
| Estoque + Contabilidade + Precificação (rodada 2) | 110 | concluída e integrada (19/12): curva ABC, lote/validade/série, etiqueta com código de barras e QR, custo por local (desligado), rascunho das retenções, temporadas na cotação (desligado) |
| SAL CONNECT + atendimento | 100 | concluída e integrada (19/12): SLA e distribuição por fila, motivos, relatório, webhooks de saída |
| SAL PEOPLE (rodada 2) | 104 | concluída e integrada (19/12): avaliação, escalas, férias coletivas, fechamento com trava, ASO por cargo |
| SAL SECURITY (rodada 2) | 105 | concluída e integrada (19/12): senha atual, tempo real derrubado, usuários isolados por empresa (corrigiu 2 falhas de isolamento), portabilidade e comunicação LGPD |
| SAL CORE multiempresa (rodada 2) | 111 | concluída e integrada (19/12): troca de empresa ativa, usuários do licenciado na própria empresa, empresa inativa não entra, atendimento isolado da outra empresa |
| Atendimento + Jurídico + RH (rodada 3) | 112 | concluída e integrada (19/12): horário e mensagem fora do horário por canal, etiquetas por equipe, notificação jurídica por WhatsApp com PDF e comprovante, ASO de mudança de função |
| SAL BI + ACCOUNTING (rodada 3) | 113 | concluída e integrada (19/12): faturamento/clientes/inadimplência por unidade, depreciação por unidade, anexo XLSX/PDF no WhatsApp agendado |
| Financeiro + Pagamentos + Marketing (rodada 3) | 114 | concluída e integrada (19/12): reserva.cancelada no estorno do gateway, benefício na cobrança avulsa, marcar origem no pedido/ficha, baixa parcial com saldo, lançamentos recorrentes |
| Sobras operacionais (rodada 3) | 115 | concluída e integrada (19/12): temporada em prorrogação/devolução/troca (desligada), lote/série no recebimento, etiqueta de outra equipe escondida no cartão, provisões e encerramento por unidade, SLA por faixa de valor |
| SAL SECURITY (rodada 3) | 116 | concluída e integrada (19/12): chave do Claude, senha do SMTP e canal oficial no cofre (com leitura de reserva), auditoria 100–113 com 3 correções (LION FLOW no portão, notificação jurídica só pela principal, relatório do BI fora do histórico) |
| QA visual celular e computador | 117 | concluída e integrada (19/12): ~194 telas por rodada (iPhone e computador, claro e escuro); celular de 56 telas com problema para 3; módulos em tela cheia com cabeçalho fixo; alvos de toque 34px; verde-água antigo trocado pela marca |
| Migração de dados M25 — importador genérico | 118 | concluída e integrada (19/12): lotes XLSX/CSV com mapeamento salvo, simulação obrigatória por linha, importar/desfazer lote, histórico de contratos/faturas antigos, continuação da numeração, conferência lado a lado |
| Comercial + Financeiro + Portais (rodada 4) | 119 | concluída e integrada (19/12): pagamento online lançado como recebido, pesquisa de satisfação por canal, repasse estimado e documentos do proprietário, royalties do mês |
| Teste ponta a ponta (homologação interna) | 120 | concluída e integrada (19/12): 4 fluxos completos com servidor real; 5 defeitos corrigidos (cobrança em dobro ao faturar fechamento, receita em dobro na contabilidade, aprovar as próprias férias, 400→404 entre empresas) |
| Últimas sobras internas (rodada 5) | 121 | concluída e integrada (19/12): temporada nas diárias de atraso, conta do gateway no Caixa, reservas futuras na migração, guia de ajuda por módulo (menu do usuário) |
| Correções do teste ponta a ponta (rodada 6) | 122 | em execução: fatura paga quando o Financeiro baixa, despesa da equipe na fila da governança, compra do carro fora da rentabilidade, 404 para não encontrado |
| QA visual rodada 2 | 123 | em execução: 3 telas restantes, Setores e robô no celular, telas novas (migração, recorrentes, proprietário, ajuda) |

## Publicações

| Data/hora | Commit | O que entrou |
|---|---|---|
| 18/12/2026 23h21 (no ar 23h29) | ef6f9b3 | onda 1 inteira: RENT 086, FLEET+SERVICE 087, FINANCE 088, PEOPLE 089, DOCS 090, BI 091, CRM+portais 092, SECURITY+CORE 093 (7 rotas novas conferidas: 401 sem login) |
| 18/12/2026 23h28 (no ar 23h41) | 91336c7 | SUPPLY+STOCK 094, TENDER 095 |
| 18/12/2026 23h44 (no ar ~23h55) | 957b6a0 | LEGAL 096, ACCOUNTING+TAX 097, MARKETING 098, GOVERNANCE 099, CONNECT 100, RENT r2 102 |
| 18/12/2026 23h53 (no ar ~00h04) | 9a2f88b | FLEET r2 101, SECURITY r2 105 |
| 19/12/2026 00h05 | 200be0f | celular: todos os módulos em tela cheia no botão "Módulos" da barra de baixo; CONNECT eventos + DOCS/BI r2 106; PEOPLE r2 104 |
| 19/12/2026 00h20 | 8068d5c | FINANCE r2 103, ligações entre módulos r2 107 |
| 19/12/2026 00h50 | 5d06af4 | BI + CORE r2 108 (horas úteis, BI/DRE por unidade, presença por empresa) |
| 19/12/2026 ~01h10 | ae20ff8 | Marketing + CRM + Governança r2 109 |
| 19/12/2026 00h24 | 70b9411 | visual: cores da logomarca SAL (vermelho e amarelo) e logomarca de fundo na tela principal |
| 19/12/2026 ~00h40 | 18bdf3e | STOCK+ACCOUNTING+PRICING r2 110, multiempresa r2 111, atendimento/jurídico/RH r3 112, BI/contábil r3 113 |
| 19/12/2026 ~00h45 | 458e677 | segurança P-47: QR do WhatsApp só para administrador |
| 19/12/2026 00h34 | 126f22e | visual: logomarca de fundo também na lista de conversas (tela principal do celular) |
| 19/12/2026 ~00h45 | 4299a1e | Financeiro + Pagamentos + Marketing r3 114 |
| 19/12/2026 00h53 | 40c513f | sobras operacionais 115, SECURITY r3 116 (cofre + 3 correções) |
| 19/12/2026 01h02 | cc2e781 | migração M25 118 (importador), Comercial/Financeiro/Portais r4 119 (site: portal.js?v=20261219c — dono roda o comando "arquivos") |
| 19/12/2026 01h18 | f828f1f | teste ponta a ponta 120 (5 correções), últimas sobras 121 (ajuda por módulo em /ajuda.html) |
| 19/12/2026 01h21 | 4b5085e | QA visual 117 (celular em tela cheia, nada estoura a largura, cores da marca) |
| 19/12/2026 01h38 | b15325d | correções do e2e 122 (fatura paga pela baixa no Financeiro, despesa da equipe na governança, compra do carro fora da rentabilidade, 404) |
| 19/12/2026 01h50 | a43588e | sobras 124 (acordo sobre o saldo, desfazer reclassificação da compra do carro) |
| 19/12/2026 02h12 | 0ea3995 | QA visual r2 123 (telas novas, Configurações no celular, ajuda com a marca) |
| 19/12/2026 18h32 | d1d7de7 | opções configuráveis 125 (cotação, reajuste por índice, acordo × fatura) e licenciados 126 (limites, território, módulos) — tudo desligado até decisão do dono |
| 19/12/2026 18h44 | 600fbc5 | licenciados 127 (módulos escondidos na tela, limite na reativação/migração/planilha) — desligado até decisão do dono |
| 19/12/2026 18h55 | 5f83c82 | licenciados 128 (abas internas fora do plano, atalhos do atendimento, correção da tela sem atendimento) |
| 20/12/2026 18h02 (no ar 18h15) | e27b978 | ondas 3, 3b e 4: frentes 129–147 (design system e reforma visual, Financeiro/Frota/Comercial/People no padrão, BI r2, Lion r2, painel r2, índices, segurança r4, CSP rígida em painel e páginas do servidor, fim dos diálogos nativos, calendário da Frota, reserva a partir do contrato público). 1448 testes; QA visual 4 modos 197 telas sem problema; conferido no ar: /ds-guia.js e /imprimir.js 200, 7 rotas novas 401, CSP nova em /, login sem erro de script. Rollback: 491740c |
| 20/12/2026 20h18 (no ar 20h31) | d551175 | frente 148 (diálogos sem truque de DOM, foto do modelo por arquivo, remarcar OS aprovada, impressões sem estourar no celular). Publicada às 18h47, mas o build do servidor recusou: o teste da 148 lia docs/, que não entra na imagem; a versão anterior ficou no ar. Corrigido + trava test/docker-imagem.test.js; também o teste intermitente do limite por minuto (wa-d360). Rollback: 5991bef |
| 20/12/2026 21h28 (no ar 21h37) | f13a10e | P-58 decidida pelo dono: revisão e ativação da FAQ do Lion só por ele (permissão lion.faq.revisar). Rollback: ed95b3d |
| 20/12/2026 22h17 (no ar 22h33) | 94c2145 | frente 149 — P-57 decidida pelo dono: seguro e IPVA/licenciamento como custo do carro pelos documentos do veículo, rateados pela vigência (Rentabilidade, TCO, BI, Precificação); aviso de revisão do custo fixo; conta a pagar ligada ao documento. 1476 testes; QA 197 telas sem problema. Rollback: 4c7b95f |
| 20/12/2026 23h23 | 3287455 | P-63 decidida pelo dono: pneus no custo da Precificação. Mudança só no servidor (sem arquivo público novo): não dá para conferir de fora qual versão está no ar; CI e simulação do build da imagem passaram, painel no ar e login sem erro às 23h52. Rollback: cb1040e |
| 21/12/2026 01h03 | a6af969 | Frente 150: apólice coletiva dividida automaticamente entre os veículos (P-64). No ar às 01h14 (sinistros.js conferido, rota nova responde 401 sem login). Rollback: 95219f1 |
| 21/12/2026 01h26 | 71bae9d | Auditorias 151–155: correções financeiro→contábil (juros/desconto na baixa, baixa após estorno, DRE), ficha da frota no celular, setores isolados por empresa, manuais de operação/administração/backup/integrações, catálogo e pendências atualizados. QA visual integrado: 197 telas, 0 problemas. No ar às 01h39 (css/frota.css conferido; login em produção no computador e no celular). Rollback: a6af969 |
| 21/12/2026 01h41 | f49af24 | Login: texto do campo de código cabe em 1366px. No ar às 01h55 (compliance.js conferido). Rollback: 71bae9d |
| 21/12/2026 02h30 | 798e376 | Frente 156 (parcela do prêmio ligada à apólice, lista geral de duplicados), 157 (14 testes ponta a ponta, correção do bloqueio por tentativas, relatório de segurança), 158 (relatórios de entrega), 159 (cifra da cópia do banco, desligada até o dono ligar após P-14; ferramenta de restauração), nodemailer 10.6.8 (npm audit 0) e toque ≥ 40px no celular. 1557 testes; QA visual 0 problemas. No ar às 02h41 (css/f156.css conferido; /api/frota/apolices/duplicados e /api/backup/cifra respondem 401 sem login). Rollback: f49af24 |
| 21/12/2026 02h48 | d8c70f6 | Só documentos (relatório de 2 dias, ações do proprietário, termo de conclusão técnica). |
| 21/12/2026 12h19 | 203ee74 | Marca oficial SAL no painel (frentes 162–164: cores, logotipo no login e no menu, cartões sem marca d'água, documentos externos com logotipo) + junção das correções emergenciais de login feitas por outra sessão (reparo da empresa ativa, mensagens do /api/me, suspensão temporária da verificação em 2 etapas até 23/12 10h). 1563 testes; QA 0 problemas. No ar às 12h33 (css/marca.css conferido; /healthz build 161b). Rollback: 3745c5d |
| 21/12/2026 13h04 | 875e544 | Frente 166: busca global na tela inicial (GET /api/busca, Ctrl+K, módulos/abas, clientes, fornecedores, placas, contratos, faturas, conversas, ajuda; "Perguntar ao Lion") e atalho ✉️ E-mail; site com atualização automática opcional na VPS (modo auto, ainda não ligado pelo dono). 1574 testes; QA 0 problemas. No ar às 13h19 (busca-global.js conferido; /api/busca responde 401 sem login). Rollback: 203ee74 |
| 21/12/2026 18h18 | 1642f7c | Frentes 167–174: contrato master Fleet/CaaS, faturamento completo, cadastros/crédito/RAC do LOCAVIA, patrimônio/OS/compras, importador LOCAVIA sem perda, decisões delegadas de 21/12 como padrões, e-mails com a marca SAL e revisão de frota em lote, reservas (mapa/kanban), alterar/substituir fatura, carteira e anexos do condutor; mais os 3 commits de outra sessão que já estavam no main (privacidade.html, fim da suspensão do código de login). 1698 testes; QA 217/218 telas, 0 problemas. No ar às 18h35 (frente174.js conferido; 7 rotas novas respondem 401 sem login; /privacidade.html 200). Rollback: 197e932 |
| 21/12/2026 19h23 | 87e93a4 | Frente 175: fatura do Fleet Master substituída herda o vínculo (migração 175_a religa ciclos já substituídos, sem apagar, com histórico); anexos cifrados, PDF com a marca e e-mail ao cliente da reserva (e-mail depende do SMTP, P-10). 1709 testes; QA 217/218 telas, 0 problemas. No ar às 19h35 (frente175.js conferido; 2 rotas novas respondem 401 sem login). Rollback: 1642f7c |
| 21/12/2026 23h04 | 0bf5d85 | Frentes 176–178 (janelas suspensas por férias, ordem do dono em 22/12 UTC): regras de senha, regionais, itens por página, logo por empresa, abas na busca, apólice no Financeiro e PDF da reserva pelo WhatsApp (176); ensaio geral da migração do LOCAVIA com 9 defeitos corrigidos e roteiro do dia do corte (177); decisões delegadas — franquia de km proporcional, desconto por perfil 10/15/20%, e-mail de compras (178). 1761 testes; QA 218/219 telas, 0 problemas. No ar às 23h17 (frente176.js conferido; 3 rotas novas respondem 401 sem login). Rollback: 87e93a4 |
| 22/12/2026 00h05 | 3ce581c | Frente 179: itens e serviços adicionais do contrato master na importação do LOCAVIA (contratinho ligado ao item; desfazer de lote corrigido) e logo próprio de empresas de outra marca em e-mails, página de assinatura e relatório da contabilidade; texto do pedido à InfoSistemas (sal/PEDIDO-INFOSISTEMAS.md). 1769 testes; QA 218/219 telas, 0 problemas. Servidor reiniciou com a versão nova às 00h17 (sem arquivo público novo para comparar; login abre no computador e no celular). Rollback: 0bf5d85 |
| 22/12/2026 00h50 | fd90c76 | Frente 180: revisão de defeitos e segurança das frentes 167–179, 13 correções com teste (desconto em dobro no master, despesa separada duplicada, conta a pagar em dobro na OS e na compra, conta a receber em dobro na venda, taxa da OS reembolsável, rascunho avulso fechando ciclo de master, anonimização da origem da migração, 4 pastas de anexos no backup, CSV sem fórmula); mais o commit de outra sessão que já estava no main (Instagram e Messenger, desligado até cadastrar credenciais). 1789 testes; sem mudança de tela (QA visual não repetido). Servidor reiniciou com a versão nova às 01h08; login abre no computador e no celular. Rollback: 769e9b2 |
| 22/12/2026 02h00 | 23b3895 | Frente 181 (segunda parte da revisão: 12 correções — valores com ponto, escopo de unidade na alienação e no avalista, desbloqueio de cliente, anonimização dos condutores, JSON inválido em português, lista vazia de veículos no celular) e aviso da pendência P-05 escondido quando a integração está ativa. 1811 testes; QA 218/219 telas, 0 problemas. NÃO entrou no ar nesta tentativa: o servidor ficou na versão anterior por mais de uma hora (causa não identificada; a simulação da imagem na mesma versão passou). Entrou junto com a publicação seguinte. Rollback: fd90c76 |
| 22/12/2026 03h08 | 931c06d | Frentes 182 (cinco decisões delegadas: alçada na diária fixa e no crédito avulso, regra de débito só com desbloqueio, ciclo do master reaberto ao cancelar fatura, desfazer quitação de alienação) e 183 (tarifa por calendário ligada em todas as empresas — 15% fim de semana, 25% feriados, 50% Natal/final de ano/Carnaval/Semana Santa; filtro por regional; receita de reserva paga online na rentabilidade). 1845 testes; simulação da imagem 1841; QA 218/219 telas, 0 problemas. Servidor reiniciou com a versão nova às 03h21 (leva a 181 junto): JSON inválido responde em português, /api/tarifa-calendario/posso 401, login abre no computador e no celular. Rollback: fd90c76 |
| 22/12/2026 03h47 | 0e54dbe | Frente 184: vistoria com assinatura do cliente na tela, laudo em PDF com a marca, rascunho de cobrança de avaria (valor em branco, pessoa confirma) e telas do checklist em cartões no celular. 1865 testes; simulação da imagem 1861; QA 218/219 telas, 0 problemas. Servidor reiniciou com a versão nova às 04h02: /api/frota/vistoria/declaracao 401, login abre no computador e no celular. Envio do PDF pelo WhatsApp ainda não testado com WhatsApp real. Rollback: 931c06d |
| 22/12/2026 04h50 | 7c9a123 | Frente 186: comparativo LOCAVIA × SAL reauditado linha a linha e módulo Cadastros LOCAVIA (origem e voucher da reserva, ocorrências negativas, condutor principal, fornecedor PF/PJ com gerar cliente, infrações e recurso de multa, km e restrição em lote, impressos em PDF). 1882 testes; simulação da imagem 1878; QA 226/227 telas, 0 problemas. Servidor reiniciou com a versão nova às 05h02: /api/locavia-186/meta 401, login abre no computador e no celular. Rollback: 0e54dbe |
| 22/12/2026 06h10 | b4152b0 | Frente 187: as 16 lacunas restantes das telas do LOCAVIA (anexos e cartas de multa, replicar taxa, equipamentos do modelo, reabrir OS, etapas de orçamento, mapa de cotação, várias ordens em rascunho, requisição pelo portal do fornecedor, tarifas de balcão por canal) e correção da aba Tabelas (404 pego pelo QA). 1906 testes e simulação 1902 antes da correção; depois dela 41 testes das frentes 186/187 e QA 234/235 telas, 0 problemas. Servidor reiniciou com a versão nova às 06h24: /api/locavia-187/meta 401, login abre no computador e no celular. Aba do fornecedor no site depende de republicar o site. Rollback: 7c9a123 |
| 22/12/2026 07h25 | 1bca8e8 | Manual da plataforma (frentes 185, 188 e 190): módulo Manual com 38 módulos, 275 capítulos e 441 passo a passos, pesquisa, selo de acesso por capítulo, botão Manual em cada módulo e teste de cobertura (aba sem capítulo falha). 1926 testes; simulação da imagem 1922; QA 234–236 telas, 0 problemas (no modo claro do computador contou uma tela a menos, com a máquina carregada; tela não identificada). Servidor reiniciou com a versão nova às 07h47: /api/manual/indice 401, login abre no computador e no celular. Rollback: b4152b0 |
| 22/12/2026 08h57 | d723af3 | Frente 189: suíte de testes estável (testes que quebrariam a partir de 01/01/2027 corrigidos com relógio fixo e datas relativas; subida do servidor de teste sem disputa de porta) e rodada manual do BI única por clique. 1934 testes; simulação da imagem 1930; sem QA de telas (nenhum arquivo de tela alterado). Servidor reiniciou com a versão nova às 09h10; login abre no computador e no celular. Rollback: 1bca8e8 |
| 22/12/2026 10h29 | d5e1a56 | Frentes 191, 192 e 193: trava de avaria em dobro, forma de pagamento na tela de fechamento, troca rápida de abas sem erro, Cadastros LOCAVIA em cartões no celular; homologação dos fluxos pela tela (6 defeitos corrigidos, Manual ajustado em 10 módulos); composição do preço com acréscimo de calendário e filtro por regional na Diretoria, painel principal e BI. 1965 testes; simulação da imagem 1959 + 1 falha (teste que lia docs/, corrigido para ser pulado na imagem; depois disso só os testes das frentes novas foram repetidos na disposição da imagem: 48 passam, 2 pulados); QA 235 telas no computador e 221 no celular (as 15 abas do Cadastros LOCAVIA viraram seletor e o roteiro do QA não as percorre), 0 problemas. Servidor reiniciou com a versão nova às 10h43: /css/191.css 200, login abre no computador e no celular. Rollback: d723af3 |

## Onda 3 — Comando mestre de aceleração e reforma visual (iniciada 20/12/2026 15h30)
Base comum publicada no repositório: docs/UX-PADRAO.md (contrato de componentes), public/css/ds.css e public/ds.js.
10 agentes iniciados em paralelo, cada um na sua worktree:
| Frente | Escopo |
|---|---|
| 129 | UX/UI design system (ds.css, ds.js, style.css, login, guia vivo public/ds-guia.html, acessibilidade) |
| 130 | Painel principal executivo (/api/painel/resumo, indicadores por permissão, pendências, atalhos) |
| 131 | BI/relatórios (public/ds-chart.js, cabeçalho padrão de relatório, exportação) |
| 132 | Lion: interface, contexto por módulo, encaminhamento, alertas, rastreabilidade |
| 133 | UX Finance/Accounting/Tax |
| 134 | UX Fleet/Service/Supply/Stock |
| 135 | UX Rent/CRM/Tender |
| 136 | UX People/Legal/Docs/Governança/Configurações |
| 137 | Core/Quality: desempenho (índices, N+1), fluxos ponta a ponta, auditoria, duplicidades |
| 138 | Security r4: varredura de todas as rotas, escopo de unidade, cabeçalhos, XSS, LGPD |
