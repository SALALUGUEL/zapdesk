# Missões do projeto SAL

As missões seguem a ordem: **uso imediato sem dependência externa → base estrutural → módulos novos → integrações**. Cada missão só é concluída com o código, os testes, as telas verificadas, a documentação e o catálogo atualizados. A publicação acontece quando a janela permitir.

**Próxima migração livre: `040`** (038: numeração de contratos; 039: tarefas).

Situação: `concluída` · `em andamento` · `próxima` · `fila` · `bloqueada (P-xx)`.

| Nº | Missão | Objetivo / critério de conclusão | Depende de | Situação |
|---|---|---|---|---|
| M01 | Governança do projeto | Pasta `sal/`, LEIA-ME, catálogo, missões, pendências, política de publicação | — | concluída (16/12/2026) |
| M02 | Qualidade contínua | Workflow de testes no GitHub; verificador da janela; relatório a cada 2 dias agendado | — | concluída (16/12/2026) |
| M03 | Contratos: numeração base/renovação | 3218/1 → 3218/2; continuação da sequência; tela de configuração; testes | P-03 e P-04 (ajuste fino) | concluída (16/12/2026) |
| M04 | Tarefas e setores | Tarefas internas: responsável, setor, prazo, prioridade, comentários, anexos, "minhas tarefas", atrasadas no painel, aviso no WhatsApp da equipe, ligação com cliente/placa/contrato | — | em andamento — 1ª entrega pronta em 16/12/2026 (tarefas, setores, prazos, comentários, avisos); falta: anexos, contagem no Painel do gestor, atalhos "criar tarefa" nas telas de cliente/veículo/contrato, tarefas recorrentes e checklists |
| M05 | Contratos a vencer e renovação | Lista de locações terminando, ação "renovar" (nova reserva já ligada ao contrato anterior), aditivo contratual como documento próprio | M03 | próxima |
| M06 | Faturamento | Fatura interna numerada por CNPJ, separada de recibo e de nota fiscal; recibo em PDF; ligação com o Financeiro e o contrato | P-04 (sequência LOCAVIA) só para a migração | fila |
| M07 | Multi-CNPJ e unidades | Empresas do grupo com dados societários, unidades/filiais, usuário com empresa e unidade ativas, permissões por unidade e setor, suíte de testes de isolamento | — | fila |
| M08 | Financeiro: contas, caixa e fluxo projetado | Contas bancárias, lançamentos de caixa, conciliação por importação de extrato (OFX/CSV), fluxo de caixa projetado | — | fila |
| M09 | Manutenção: ordens de serviço | OS com oficina (fornecedor), orçamento, aprovação, peças e custo indo para a rentabilidade | — | fila |
| M10 | Sinistros e seguros | Sinistro com fotos, B.O., terceiros, franquia, seguradora e andamento; apólices e coberturas | — | fila |
| M11 | Compras e estoque | Requisição → cotação → pedido → recebimento; itens com estoque mínimo | — | fila |
| M12 | Combustível, pedágio e logística | Abastecimentos e pedágios por placa (com importação), agenda de entrega/retirada | — | fila |
| M13 | RH e departamento pessoal | Colaboradores, documentos, férias, afastamentos, ponto (importação); folha em fase posterior | — | fila |
| M14 | Jurídico | Processos, prazos, andamentos, audiências, custos e modelos de documentos | — | fila |
| M15 | Contabilidade | Plano de contas, lançamentos (automáticos a partir do Financeiro), DRE, balancete, exportação ao contador | M06, M08 | fila |
| M16 | Fiscal e tributário | Regime por CNPJ e período (Simples, Presumido, Real), apuração estimada, transição IBS/CBS, NFS-e | P-11 | fila / parte bloqueada |
| M17 | Planejamento, orçamento e BI | Orçado × realizado por centro de custo; relatórios exportáveis de todos os módulos | M08, M15 | fila |
| M18 | Precificação inteligente | Preço sugerido a partir do custo e da rentabilidade do carro, ocupação e sazonalidade | — | fila |
| M19 | Portais SAL FLEET CLIENT, DRIVER e OWNER | Empresa cliente de frota, motorista e proprietário/investidor, no site (Minha conta) | M07 | fila |
| M20 | Compliance e riscos | Matriz de riscos, políticas de retenção configuráveis, 2FA para a equipe | — | fila |
| M21 | Qualidade e treinamento | Trilhas, materiais, registro de capacitação | — | fila |
| M22 | Marketplace, franquias e licenciamento | Cadastro de licenciados, planos, isolamento comercial | M07 | fila |
| M23 | Central de integrações | Tela única com o status, as credenciais (cofre) e os logs de todas as integrações | — | fila |
| M24 | Integrações externas | Gateway de pagamento, Clicksign, rastreamento, WhatsApp oficial, SENATRAN/DETRAN, NFS-e, e-mail, plataformas de reserva | P-05, P-06, P-07, P-09, P-10, P-11, P-12 | bloqueada |
| M25 | Migração LOCAVIA | Inventário, mapeamento, importação de teste, validação lado a lado; corte só com autorização | P-04 e aprovação do dono | bloqueada |

## Processo de cada missão

Diagnóstico → desenho (dados, permissões, telas) → migração → implementação → testes automatizados → navegador → documentação (`docs/`) → catálogo e relatório → publicação na janela → verificação em produção.
