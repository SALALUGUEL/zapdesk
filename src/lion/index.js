// Carrega os módulos novos na ordem das migrações e aplica o que estiver pendente.
import { runMigrations } from '../core/migrate.js';
import '../core/tenancy.js';     // 001
import './catalog.js';           // 002
import './reservations.js';      // 003, 013, 074
import '../crm/customers.js';    // 004
import '../crm/documents.js';    // 005
import './agent.js';             // 006
import '../flow/store.js';       // 007
import '../core/sessions.js';    // 008
import '../contracts/store.js';  // 009, 010
import './suggested-prices.js';  // 011
import './dashboard.js';         // 012
import './estado.js';            // 020
import '../mcp/schema.js';       // 021
import '../portal/store.js';     // 022 (portal do cliente e do fornecedor)
import '../portal/accounts.js';  // 023-026 (portal: login do cliente/fornecedor, pasta no Dropbox, contatos confirmados)
import '../portal/acesso.js';    // 027-028 (portal: pedido de acesso e pré-cadastro)
import '../avaliacao.js';         // 029 (convite para avaliar no Google)
import '../frota/store.js';       // 030 (frota e manutenção)
import '../avisos.js';            // 031 (avisos automáticos)
import '../frota/multas.js';      // 032 (multas e indicação de condutor)
import '../frota/vistoria.js';    // 033 (vistoria com fotos)
import '../licitacoes/store.js';  // 034 (licitações e contratos públicos)
import '../financeiro.js';  // 035 (financeiro: cobranças e pagamentos, Minha conta)
import '../backup-arquivos.js';  // 036 (backup dos arquivos no Dropbox)
import '../frota/rentabilidade.js';  // 037 (rentabilidade por carro)
import '../tarefas.js';  // 039 (tarefas e setores)
import '../empresas.js';  // 042 (empresas do grupo e unidades)
import '../faturamento.js';  // 043 (faturamento)
import '../contracts/renovacao.js';  // 044 (contratos a vencer e renovação)
import '../contracts/aditivos.js';  // 045 (aditivos contratuais)
import '../caixa.js';  // 046 (contas, caixa e fluxo)
import '../frota/ordens.js';  // 047 (manutenção: ordens de serviço)
import '../frota/sinistros.js'; // 048 (sinistros e seguros)
import '../compras.js'; // 049 (compras e estoque)
import '../suprimentos.js'; // 094 (inventário com aprovação, divergências, reposição; migração em compras.js)
import '../rh.js'; // 050 (RH e departamento pessoal)
import '../rh-pessoal.js'; // 089 (departamento pessoal: checklists, itens, solicitações, cargos, exportação)
import '../juridico.js'; // 051 (jurídico)
import '../juridico-gestao.js'; // 096 (jurídico: contratos com terceiros, notificações, carteira, alertas)
import '../contabilidade.js'; // 052 (contabilidade)
import '../fiscal.js'; // 053 (fiscal e tributário)
import '../orcamento.js'; // 055 (orçamento e BI)
import '../precificacao.js'; // 056 (precificação inteligente)
import '../compliance.js'; // 057 (compliance e riscos, 2FA da equipe)
import '../portal/portais.js'; // 058 (portais SAL FLEET CLIENT, DRIVER e OWNER)
import '../unidades.js'; // 059 (unidade do carro e funcionário restrito às suas unidades)
import '../integracoes.js'; // 060 (central de integrações: status, cofre de credenciais e logs)
import '../qualidade.js'; // 061 (qualidade e treinamento: materiais, trilhas, capacitação, POPs e não conformidades)
import '../licenciamento.js'; // 062 (licenciamento: licenciados, planos, territórios e indicadores)
import '../patrimonio.js'; // 064 (patrimônio: bens não veiculares, depreciação, baixa/venda e inventário)
import '../marketing.js'; // 065 (marketing: campanhas, cupons e origem dos leads)
import '../alcadas.js'; // 067 (governança: alçadas de aprovação; já carregado pelos módulos que aprovam)
import '../crm/segmentos.js'; // 069 (CRM: segmentos salvos; a ficha 360º só lê)
import '../frota/checkout.js'; // 070 (CNPJ emissor no contrato; saída/devolução ligada à reserva e ao contrato)
import '../frota/assistencia.js'; // 073 (assistência 24h; contas e lançamento da baixa no Patrimônio)
import '../email.js'; // 076 (e-mail de cada pessoa dentro da plataforma: contas IMAP/SMTP, mensagens e anexos)
import '../pagamentos/index.js'; // 077 (gateway de pagamento Asaas: cobrança Pix/boleto/link da fatura e baixa automática)
import './payments.js'; // 083 (pagamento online do pedido de reserva pelo Asaas: Pix copia e cola e link)
import '../frota/caucao.js'; // 085 (caução da locação: pré-autorização no cartão pelo Asaas e caução manual)
import '../cobranca.js'; // 088 (cobrança: encargos, acordos com parcelamento, régua configurável e aging)
import '../seguranca.js'; // 093 (segurança: sessões, política de senha, perfis de permissão, pedidos LGPD do titular)
import '../crm/relacionamento.js'; // 092 (CRM: classificação interna, restrições, NPS, fidelidade e mesclagens auditadas)
import '../rent/fechamento.js'; // 086 (SAL RENT: regras de devolução, bloqueios, prorrogação, lista de espera e fechamento da locação)
import '../ged/store.js'; // 090 (SAL DOCS: repositório central de documentos, versões, trilha de acesso e modelos → PDF)
import '../frota/gestao.js'; // 087 (frota: plano preventivo por modelo, documentos do carro, chaves e linha do tempo)
import '../frota/desmobilizacao.js'; // 087 (frota: TCO, renovação e desmobilização/venda do carro)
import '../frota/pneus.js'; // 101 (frota: pneus por posição, sulco, rodízio, recapagem e custo por km)
import '../frota/recall.js'; // 101 (frota: campanhas de recall por carro)
import '../frota/garantia.js'; // 101 (manutenção: garantia de peças/serviços por OS e defeito que volta)
import '../bi.js'; // 091 (SAL BI: indicadores de locadora, metas, relatórios salvos e envio agendado)
import '../webhooks-saida.js'; // 100 (webhooks de saída: eventos assinados com HMAC, fila e reenvio)
import '../atendimento-avancado.js'; // 100 (atendimento: SLA e distribuição por fila, motivos de encerramento, relatório)
import '../marketing-crescimento.js'; // 098 (marketing: consentimento, envios de campanha, indicação, NPS automático e calendário editorial)
import '../governanca.js'; // 099 (SAL GOVERNANCE: fila única de decisões, SLA, reuniões e atas, plano de ação 5W2H, obrigações societárias e canal de ética)
import '../rent/troca.js'; import '../rent/config.js'; // 102 (SAL RENT rodada 2: troca de categoria, opções, mapa pela Frota/unidade, unidade do pedido, aviso de restrição)
import '../fiscal-retencoes.js'; // 097 (SAL TAX: retenções na fonte em notas de serviços tomados)
import '../contabil-lotes.js'; // 097 (SAL ACCOUNTING: lote mensal ao escritório de contabilidade)
import '../ged/avisos.js'; // 106 (SAL DOCS: aviso automático de vencimento; SAL CONNECT: eventos de negócio nos webhooks de saída)
import '../rh-gestao.js'; // 104 (SAL PEOPLE: avaliação de desempenho, escalas, férias coletivas, fechamento mensal e ASO)
import '../fin-despesas.js'; // 103 (SAL FINANCE: cenários, regras de conciliação, rateio, despesas da equipe e cartões corporativos; carrega fin-gestao.js)
import '../core/empresa-ativa.js'; // 111 (SAL CORE multiempresa: empresa ativa por sessão, acessos a outras empresas, atendimento só na empresa principal)
import '../ligacoes.js'; // 107 (ligações entre módulos: carros do contrato público, nota → fatura, requisição da OS, pneus do Compras, venda → conta a receber, defesa da multa)
import '../horas-uteis.js'; // 108 (SAL CORE: calendário de horas úteis — expediente, feriados da empresa na tabela do Jurídico, opções)
import '../marketing-beneficios.js'; import '../governanca-avisos.js'; // 109 (Marketing: benefício na fatura e origem no pedido; NPS no WhatsApp; Governança: avisos ativos)
import '../estoque-avancado.js'; import '../contabil-retencoes.js'; // 110 (SAL STOCK rodada 2: ABC, lote/validade/série, custo por local; SAL ACCOUNTING: rascunho das retenções)
import '../atendimento-canais.js'; import '../juridico-notificacao-wa.js'; import '../rh-mudanca-funcao.js'; // 112 (atendimento: horário/mensagem fora do horário por canal e etiquetas por equipe; jurídico: notificação por WhatsApp com PDF; RH: troca de cargo com data e ASO de mudança de função)
import '../fin-rotinas.js'; // 114 (Financeiro: baixa parcial com saldo em aberto e lançamentos recorrentes; benefício na cobrança avulsa em marketing-beneficios.js)
import '../migracao.js'; // 118 (M25 migração de dados: lotes de planilha com mapeamento, simulação, importação/desfazer, numeração e conferência)
import '../fin-reserva-online.js'; import '../atendimento-pesquisa-canal.js'; import '../portal/proprietario-repasse.js'; import '../licenciamento-royalties.js'; // 119 (Financeiro: pagamento online de reserva lançado como recebido, estorno revertendo; Atendimento: pesquisa de satisfação por canal; SAL OWNER: repasse "o que seria devido" e documentos; Franquias: relatório mensal do que seria devido)
import '../fin-reajuste.js'; // 125 (Financeiro: reajuste de recorrentes por índice, opção desligada por padrão; acordo × fatura em cobranca.js; justificativa de cotação em compras.js)
import '../licenciamento-regras.js'; // 126 (Franquias: limites do plano com aviso/bloqueio e exceção, exclusividade territorial, módulos fora do plano — opções desligadas por padrão)
import './assistente.js'; // 132 (Lion: assistente interno por módulo, avisos, coleta e encaminhamento ao setor, rastreabilidade; migração em setores.js)
import '../painel-exec.js'; // 142 (painel principal r2: preferências por pessoa — indicadores e atalhos escolhidos e ordenados)
import './gestao.js'; // 140 (Lion r2: setor de cada assunto, FAQ da empresa com revisão humana, feedback, indicadores e resumo no encaminhamento)
import '../bi-gerencial.js'; // 139 (SAL BI r2: DRE mês a mês, TCO por carro, aging de contas a pagar e favoritos no hub; PDF do hub em bi-pdf.js)
import '../frota/ficha-lote.js'; // 141 (frota: foto própria do carro e ações em lote; calendário e pendências em lote sem tabela nova)
import '../licitacoes/reserva.js'; // 146 (Licitações: pedido de reserva gerado do contrato público, reservation_requests.gov_contract_id)
import './modelo-foto.js'; // 148 (Comercial: foto do modelo de veículo por arquivo cifrado, além do endereço antigo)
import '../frota/custo-carro.js'; // 149 (Frota/Finanças: seguro e IPVA como custo do carro pelos documentos, revisão do custo fixo, conta a pagar ligada ao documento)
import '../frota/apolice-coletiva.js'; // 150 (Frota: apólice coletiva dividida automaticamente entre os carros, documento de seguro ligado à apólice)
import '../frota/apolice-pagamentos.js'; // 156 (Frota: parcela do prêmio lançada no Financeiro reconhecida como pagamento da apólice, lista geral de duplicados)
import '../fleet-master/store.js'; // 167 (Contrato Master Fleet/CaaS: contrato-mãe, contratinhos por placa e ciclo, rascunho de fatura, medição, tarifas CaaS)
import '../faturamento-completo.js'; // 168 (Faturamento completo: rascunho/medição, parcelas com dia útil, lote, nota de débito, RAC sem cobrança em dobro, multa/OS/sinistro, fiscal p/ NFS-e)
import '../frota/p170-routes.js'; // 170 (patrimônio da frota: alienação, implementos, OS/plano/desmobilização/venda/sinistros com campos LOCAVIA, NF de entrada e rascunhos financeiros)
import '../frota/cadastro-locavia.js'; // 169 (Frota: cadastro completo do veículo como no LOCAVIA, movimentação com data e hora, autorização de saída, taxas do veículo)
import '../crm/pessoas-locavia.js'; // 169 (CRM: cadastro completo de pessoas, condutores, situação/em débito, análise de crédito, tabelas)
import '../rent/rac-locavia.js'; // 169 (RAC: Tarifas Acordo, pessoas e papéis do contrato, balcão, taxa administrativa, desconto máximo por grupo)
import '../migracao-locavia.js'; // 171 (migração do LOCAVIA sem perda: todas as entidades 167–170, dados de origem, conferência e anexos)
import '../tarifa-calendario-183.js'; // 183 (tarifa por calendário: fim de semana, feriados e datas comemorativas por empresa)
import '../frota/vistoria-184.js'; // 184 (Vistoria: assinatura do cliente na tela, laudo em PDF e rascunho de cobrança de avaria; migração 184_vistoria_assinatura em src/frota/vistoria.js)
import '../locavia-186.js'; // 186 (lacunas das telas do LOCAVIA: origem/voucher da reserva, ocorrências negativas, condutor principal, fornecedor PF/PJ, infrações e recursos de multa, histórico de km, itens de contrato de fornecedor; migração 186_locavia_complementos)
import '../locavia-187-index.js'; // 187 (as 16 lacunas restantes das telas do LOCAVIA; migrações 187_*; docs/LOCAVIA-187.md)
import '../crm/carteira-196.js'; // 196 (restrição por carteira de vendedor, desligada por padrão; migração 196_carteira_restricao; docs/CARTEIRA-RESTRICAO.md)
import '../docs-email-203.js'; // 203 (envio de documento por e-mail; migração 203_docs_email; docs/DOCS-EMAIL-203.md)
import '../core/indices-137.js'; // 137 (SAL CORE + QUALITY: índices medidos com EXPLAIN QUERY PLAN, rastreio dos ajustes antigos e conferência de integridade)
import '../decisoes-172.js'; // 172 (decisões delegadas de 21/12/2026 como configuração padrão; migração 172_decisoes_padrao)
import '../reservas-174.js'; import '../faturamento-174.js'; import '../crm/carteira-174.js'; // 174 (reservas: veículo/mapa/kanban/exportação; substituir fatura e alterar empresa; carteira de vendedores e anexos do condutor)
import '../fleet-master/substituicao-175.js'; import '../reservas-175.js'; // 175 (fatura do master substituída herda o vínculo; anexos, PDF e e-mail da reserva)
import '../sistema-176.js'; import '../reservas-176.js'; // 176 (regras de senha, regionais, preferências, logo por empresa; PDF da reserva pelo WhatsApp)
import { sweepExpired } from './reservations.js';
import '../decisoes-178.js'; // 178 (decisões delegadas de 22/12/2026 como padrões; migração 178_decisoes_padrao)
import '../core/indices-212.js'; // 212 (ensaio de carga: índices medidos sobre a base grande; migração 212_indices; docs/ENSAIO-CARGA-212.md)
import '../core/indices-216.js'; // 216 (P-212e: índices medidos nas telas de 0,3 a 0,8 s com dois anos de dados; migração 216_indices; docs/DESEMPENHO-216.md)
import '../core/indices-225.js'; // 225 (P-219e, P-224a: índices medidos nas listas de RH, Jurídico, Compras e Alienação com volume; migração 225_indices; docs/DESEMPENHO-216.md)
import '../core/indices-227.js'; // 227 (P-225b: a lista de lotes contábeis não percorre o arquivo de cada lote; migração 227_indices; docs/DESEMPENHO-216.md, seção "Frente 227")
import '../locavia-226.js'; // 226 (reajuste de tarifa em lote como proposta, relatórios de seminovos e posição da frota, faturas do contrato; migração 226_tarifa_lote)

try {
  runMigrations();
} catch (err) {
  // Não derruba o atendimento: o módulo comercial fica indisponível até corrigir
  console.error('ERRO nas migrações do módulo comercial:', err);
}

// Aprovação vencida vira "expirada" e libera a vaga (além da checagem em cada ação). unref: não segura o processo.
setInterval(() => {
  try { sweepExpired(); } catch (err) { console.error('Lion: validade das aprovações:', err.message); }
}, 5 * 60 * 1000).unref();
