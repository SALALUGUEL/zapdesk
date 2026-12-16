# Missões do projeto SAL

A coluna **Ordem** é a sequência de execução, revista em 16/12/2026. Critérios, nesta ordem:
1. Dá para fazer com os recursos existentes.
2. A equipe usa já.
3. Módulo interno, sem integração externa.
4. Aproveita o que o ZapDesk já tem.
5. Integrações conforme a disponibilidade.

Dependências de arquitetura pesam junto: por exemplo, **Empresas do grupo (CNPJs) e unidades (M07) vem antes de Faturamento (M06)**, porque fatura, fiscal e contabilidade são por CNPJ. Contabilidade e fiscal vêm depois de faturamento e financeiro bancário, porque se alimentam deles. Cada missão só é concluída com o código, os testes, as telas verificadas, a documentação e o catálogo atualizados. A publicação acontece quando a janela permitir.

**Próxima migração livre: `047`** (038: numeração de contratos; 039–041: tarefas; 042: empresas do grupo e unidades; 043: faturamento; 044: renovação de contratos; 045: aditivos contratuais; 046: contas, caixa e fluxo).

Situação: `concluída` · `em andamento` · `próxima` · `fila` · `bloqueada (P-xx)`.

| Ordem | Nº | Missão | Objetivo / critério de conclusão | Depende de | Situação |
|---|---|---|---|---|---|
| 1 | M01 | Governança do projeto | Pasta `sal/`, LEIA-ME, catálogo, missões, pendências, política de publicação | — | concluída (16/12/2026) |
| 2 | M02 | Qualidade contínua | Workflow de testes no GitHub; verificador da janela; relatório a cada 2 dias agendado | — | concluída (16/12/2026) |
| 3 | M03 | Contratos: numeração base/renovação | 3218/1 → 3218/2; continuação da sequência; tela de configuração; testes | P-03 e P-04 (ajuste fino) | concluída (16/12/2026) |
| 4 | M04 | Tarefas e setores | Tarefas internas: responsável, setor, prazo, prioridade, comentários, anexos, "minhas tarefas", atrasadas no painel, aviso no WhatsApp da equipe, ligação com cliente/placa/contrato | — | concluída (16/12/2026): tarefas, setores, prazos, comentários, avisos, recorrência, anexos, checklist, painel e atalhos. O aviso por WhatsApp para a equipe passou para M13, porque depende do telefone de cada colaborador |
| 5 | M07 | Empresas do grupo (CNPJs) e unidades | Cadastro das empresas/CNPJs emissores do grupo (razão, CNPJ, regime tributário por período, dados societários) e das unidades/filiais; usuário com unidade; permissões por unidade e setor; suíte de testes de isolamento. É a base do faturamento por CNPJ, do fiscal e da contabilidade. | — | em andamento (16/12/2026): feitos e testados o cadastro de CNPJs com empresa padrão, regime por período, quadro societário, documentos com vencimento (cifrados), unidades com usuários, permissão `empresas.gerenciar`, isolamento entre empresas e cartão no Painel (migração 042, test/empresas.test.js, docs/EMPRESAS.md). Falta: aplicar a unidade como filtro de dados nos módulos (permissões por unidade) e a suíte única de isolamento de todos os módulos |
| 6 | M06 | Faturamento | Fatura interna numerada por CNPJ, separada de recibo e de nota fiscal; recibo em PDF; ligação com o Financeiro e o contrato | P-04 (sequência LOCAVIA) só para a migração | concluída (16/12/2026): fatura com numeração própria por CNPJ (continuação da sequência pelo administrador, sem reaproveitar número; cancelada mantém o número), recibo com numeração própria (avulso ou da fatura, até o saldo), registro de nota fiscal já emitida com PDF/XML cifrado, baixa, cobrança sincronizada com o Financeiro, ligação com o contrato, páginas para imprimir/PDF com código SHA-256, permissões `faturamento.ver`/`faturamento.emitir` (Lion bloqueado), isolamento e cartão no Painel (migração 043, test/faturamento.test.js com 11 testes, Playwright, docs/FATURAMENTO.md). Ficam fora, por dependência externa: os números finais do LOCAVIA por CNPJ (P-04, o mecanismo existe) e a emissão de NFS-e (P-11, missão do Fiscal) |
| 7 | M05 | Contratos a vencer e renovação | Lista de locações terminando, ação "renovar" (nova reserva já ligada ao contrato anterior), aditivo contratual como documento próprio | M03 | concluída (16/12/2026): aba "⏰ A vencer" (7/15/30/60 dias e vencidos há até 30 dias, só o último contrato ativo da série), "Renovar" cria pedido de reserva copiado do anterior (preço recalculado, aprovação humana normal) e o contrato desse pedido sai como renovação (3218/1 → 3218/2); aditivo contratual como documento próprio (tipos, numeração por contrato, texto congelado, aceite por link com CPF/CNPJ ou papel assinado, cancelamento sem apagar; Lion bloqueado); cartão no Painel; aviso automático opcional ao cliente (desligado por padrão) (migrações 044 e 045, test/contratos-vencimento.test.js com 6 testes, Playwright, docs/CONTRATOS.md). Assinatura ICP/Clicksign do aditivo continua dependendo da integração (M24) |
| 8 | M08 | Financeiro: contas, caixa e fluxo projetado | Contas bancárias, lançamentos de caixa, conciliação por importação de extrato (OFX/CSV), fluxo de caixa projetado | — | concluída (16/12/2026): contas por CNPJ com saldo inicial, entradas/saídas com categoria e centro de custo, transferências ligadas, estorno sem apagar, baixa de cobrança escolhendo a conta (atômica, compatível com a API antiga), extrato OFX/CSV/XLSX sem duplicar, conciliação sugerida (valor exato, ±3 dias) com confirmação humana, fluxo projetado 30–180 dias com vencidos à parte e alerta de saldo negativo (gráfico SVG), plano de categorias editável, cartão no Painel; permissões financeiro.ver/editar (Lion bloqueado), auditoria e isolamento (migração 046, test/caixa.test.js com 10 testes, Playwright, docs/CAIXA.md). Extrato direto do banco e Pix/boleto automático ficam para P-05 |
| 9 | M09 | Manutenção: ordens de serviço | OS com oficina (fornecedor), orçamento, aprovação, peças e custo indo para a rentabilidade | — | fila |
| 10 | M10 | Sinistros e seguros | Sinistro com fotos, B.O., terceiros, franquia, seguradora e andamento; apólices e coberturas | — | fila |
| 11 | M11 | Compras e estoque | Requisição → cotação → pedido → recebimento; itens com estoque mínimo | — | fila |
| 12 | M13 | RH e departamento pessoal | Colaboradores (com WhatsApp), documentos, férias, afastamentos, ponto (importação), aviso de tarefas por WhatsApp; folha em fase posterior | — | fila |
| 13 | M14 | Jurídico | Processos, prazos, andamentos, audiências, custos e modelos de documentos | — | fila |
| 14 | M15 | Contabilidade | Plano de contas, lançamentos (automáticos a partir do Financeiro), DRE, balancete, exportação ao contador | M06, M08 | fila |
| 15 | M16 | Fiscal e tributário | Regime por CNPJ e período (Simples, Presumido, Real), apuração estimada, transição IBS/CBS, NFS-e | P-11 | fila / parte bloqueada |
| 16 | M12 | Combustível, pedágio e logística | Abastecimentos e pedágios por placa (com importação), agenda de entrega/retirada | — | fila |
| 17 | M17 | Planejamento, orçamento e BI | Orçado × realizado por centro de custo; relatórios exportáveis de todos os módulos | M08, M15 | fila |
| 18 | M18 | Precificação inteligente | Preço sugerido a partir do custo e da rentabilidade do carro, ocupação e sazonalidade | — | fila |
| 19 | M20 | Compliance e riscos | Matriz de riscos, políticas de retenção configuráveis, 2FA para a equipe | — | fila |
| 20 | M19 | Portais SAL FLEET CLIENT, DRIVER e OWNER | Empresa cliente de frota, motorista e proprietário/investidor, no site (Minha conta) | M07 | fila |
| 21 | M23 | Central de integrações | Tela única com o status, as credenciais (cofre) e os logs de todas as integrações | — | fila |
| 22 | M21 | Qualidade e treinamento | Trilhas, materiais, registro de capacitação | — | fila |
| 23 | M22 | Marketplace, franquias e licenciamento | Cadastro de licenciados, planos, isolamento comercial | M07 | fila |
| 24 | M24 | Integrações externas | Gateway de pagamento, Clicksign, rastreamento, WhatsApp oficial, SENATRAN/DETRAN, NFS-e, e-mail, plataformas de reserva | P-05, P-06, P-07, P-09, P-10, P-11, P-12 | bloqueada |
| 25 | M25 | Migração LOCAVIA | Inventário, mapeamento, importação de teste, validação lado a lado; corte só com autorização | P-04 e aprovação do dono | bloqueada |

## Processo de cada missão

Diagnóstico → desenho (dados, permissões, telas) → migração → implementação → testes automatizados → navegador → documentação (`docs/`) → catálogo e relatório → publicação na janela → verificação em produção.
