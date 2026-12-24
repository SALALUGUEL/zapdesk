// ---------------------------------------------------------------------------
// Permissões.
// Administrador da empresa tem todas. Os demais recebem permissões avulsas
// (users.permissions). O Lion (IA) é um "ator" separado e NUNCA tem as
// permissões marcadas como humanas_apenas.
// ---------------------------------------------------------------------------

export const PERMISSIONS = {
  'precos.gerenciar': 'Editar tabela de preços, proteções e taxas',
  'reservas.ver': 'Ver pedidos de reserva',
  'reservas.criar': 'Criar cotações e pedidos de reserva',
  'reservas.aprovar': 'Aprovar, rejeitar ou devolver pedidos de reserva',
  'pagamentos.liberar': 'Liberar o pagamento de um pedido aprovado',
  'crm.ver': 'Ver clientes, funil e lembretes (CRM)',
  'crm.editar': 'Cadastrar e editar clientes, oportunidades e notas',
  'crm.restricao.aprovar': 'CRM: aprovar, recusar e encerrar restrições internas de clientes (quem propõe não decide a própria proposta)',
  'docs.ver': 'Ver documentos dos clientes',
  'docs.validar': 'Conferir (aprovar ou recusar) documentos dos clientes',
  'contratos.ver': 'Ver contratos',
  'contratos.emitir': 'Emitir, enviar e cancelar contratos',
  'painel.ver': 'Ver o painel executivo (vendas, receita e indicadores)',
  'solicitacoes.ver': 'Ver as solicitações do site (clientes e fornecedores)',
  'solicitacoes.atender': 'Atender solicitações do site: responder, mudar status, prazo e responsável',
  'fornecedores.aprovar': 'Aprovar, reprovar ou bloquear fornecedores',
  'frota.ver': 'Ver a frota: veículos, manutenções, com quem está cada carro e pendências',
  'frota.editar': 'Cadastrar veículos, lançar manutenções, saídas e devoluções, importar planilha',
  'frota.checklist': 'Frota: configurar o checklist de vistoria da empresa (itens, obrigatórios e o que aparece para o motorista no portal)',
  'frota.lote': 'Frota: mudar a unidade ou a situação de vários carros de uma vez (ação em lote, com motivo e registro carro a carro)',
  'frota.vender': 'Frota: vender/baixar carro — aceitar proposta de compra, registrar a venda ou outra baixa (perda total, furto, devolução) e a política de renovação',
  'licitacoes.ver': 'Ver licitações, contratos públicos e certidões da empresa',
  'licitacoes.editar': 'Cadastrar e alterar licitações, contratos públicos, notas fiscais e certidões',
  'financeiro.ver': 'Ver o financeiro: cobranças de clientes e pagamentos a fornecedores',
  'financeiro.editar': 'Lançar, importar, dar baixa e avisar cobranças e pagamentos (aparecem na Minha conta do site)',
  'financeiro.negociar': 'Aprovar, cancelar e quebrar acordos de dívida, configurar encargos por atraso e a régua de cobrança',
  'empresas.gerenciar': 'Cadastrar empresas do grupo, CNPJs, sócios, documentos societários e unidades',
  'faturamento.ver': 'Ver faturas, recibos e notas fiscais registradas',
  'faturamento.emitir': 'Emitir e cancelar faturas e recibos, registrar notas fiscais, dar baixa',
  'faturamento.parametros': 'Faturamento: alterar os parâmetros financeiros por empresa e por cliente (taxa administrativa, descontos, condição de pagamento, dia de vencimento, regra de dia útil) e os feriados do vencimento (168)',
  'manutencao.ver': 'Ver as ordens de serviço de manutenção (oficina, orçamento, custos e anexos)',
  'manutencao.editar': 'Abrir e editar ordens de serviço, lançar orçamento, anexos, iniciar, concluir e cancelar',
  'manutencao.aprovar': 'Aprovar ou reprovar orçamentos de manutenção (ordens de serviço)',
  'sinistros.ver': 'Ver sinistros e apólices de seguro (valores, terceiros, anexos)',
  'sinistros.editar': 'Registrar e editar sinistros e apólices, anexos, andamento, imobilizar o carro e abrir OS do conserto',
  'sinistros.decidir': 'Decisões com dinheiro em sinistros: registrar aprovação/negativa e indenização da seguradora e cobrar o cliente',
  'estoque.ver': 'Ver o estoque: itens, saldos, custo médio, movimentações e alertas de estoque mínimo',
  'estoque.movimentar': 'Cadastrar itens e locais, lançar entradas, saídas (inclusive em OS), devoluções e transferências, receber compras',
  'estoque.ajustar': 'Ajustar o inventário (com motivo) e autorizar saldo negativo',
  'compras.solicitar': 'Abrir requisições de compra',
  'compras.gerenciar': 'Cotar com fornecedores, escolher a cotação, emitir e cancelar pedidos de compra',
  'compras.aprovar': 'Aprovar ou reprovar compras (requisições com cotação escolhida)',
  'rh.ver': 'Ver o RH: lista de colaboradores (sem CPF, salário e dados bancários), férias e afastamentos',
  'rh.gerenciar': 'RH: dados sensíveis (CPF, salário, dados bancários), documentos, admissão, desligamento, programar férias, afastamentos e ponto',
  'rh.aprovar_ferias': 'Aprovar ou recusar férias dos colaboradores',
  'rh.escalas': 'Montar as escalas de trabalho (turnos e folgas); inclui ver o RH sem dados sensíveis', // 104
  'juridico.ver': 'Ver o Jurídico: processos, partes, andamentos, audiências, prazos, custos, documentos e modelos',
  'juridico.gerenciar': 'Jurídico: cadastrar e alterar processos, partes, andamentos, audiências, prazos, custos (acordos e condenações), documentos e modelos',
  'contabil.ver': 'Ver a Contabilidade: plano de contas, lançamentos, de-para, balancete, DRE, razão e exportação ao contador',
  'contabil.lancar': 'Contabilidade: criar e lançar lançamentos, gerar rascunhos do Financeiro, estornar, plano de contas e de-para',
  'contabil.fechar': 'Contabilidade: fechar o mês contábil de cada CNPJ (reabrir só o administrador)',
  'fiscal.ver': 'Ver o Fiscal: apuração ESTIMADA por CNPJ, guias pagas, tabelas tributárias, simulação IBS/CBS e calendário de obrigações',
  'logistica.ver': 'Ver a agenda de entregas e retiradas de veículos (Frota › Entregas e retiradas); o motorista inicia e conclui a própria',
  'logistica.gerenciar': 'Logística: agendar entregas e retiradas, escolher o motorista, mudar a situação, cancelar e criar a tarefa do motorista',
  'assistencia.ver': 'Ver a Assistência 24h (Frota › 🆘 Assistência 24h): chamados de pane, acidente, chaveiro e pneu, prestadores, prazos e linha do tempo',
  'assistencia.atender': 'Assistência 24h: abrir chamados (do site, do WhatsApp ou pela equipe), assumir o plantão, despachar prestador, pedir carro reserva, encaminhar para OS/sinistro e registrar mensagens ao cliente',
  'orcamento.ver': 'Ver o Orçamento: versões, orçado × realizado e centros de custo',
  'orcamento.editar': 'Orçamento: montar e alterar versões em rascunho (linhas, importação, revisão, descarte) e centros de custo',
  'orcamento.aprovar': 'Orçamento: APROVAR uma versão do orçamento anual (a versão aprovada fica travada)',
  'relatorios.ver': 'Ver o hub de Relatórios (BI) e exportar CSV/XLSX — cada relatório exige também a permissão do próprio módulo',
  'relatorios.agendar': 'BI: agendar o ENVIO de relatórios salvos por e-mail/WhatsApp (diário, semanal ou mensal) — só para pessoas que podem ver o relatório',
  'metas.gerenciar': 'BI: cadastrar, alterar, copiar e desativar METAS por mês (empresa, CNPJ, unidade ou vendedor)',
  'precos.ver': 'Ver a Precificação: custo por categoria, ponto de equilíbrio, ocupação, sugestões de preço e histórico',
  'precos.aprovar': 'Precificação: alterar as regras e ACEITAR ou rejeitar sugestões de preço (o aceite grava a diária na Tabela de preços)',
  'compliance.ver': 'Ver o Compliance: matriz de riscos, políticas de retenção e relatório do que passou do prazo, incidentes de segurança/LGPD e quem da equipe tem verificação em duas etapas',
  'compliance.gerenciar': 'Compliance: cadastrar e revisar riscos, definir políticas de retenção (o sistema só relata; nada é apagado) e registrar incidentes (nada é enviado à ANPD)',
  'integracoes.gerenciar': 'Central de integrações: ver o status e os logs de todas as integrações e gravar, rotacionar ou revogar credenciais do cofre (o valor nunca volta para a tela)',
  'qualidade.ver': 'Ver a Qualidade e treinamento da equipe: trilhas e progresso de todos, registros de capacitação, treinamentos externos e certificados, aceites dos POPs, não conformidades e indicadores',
  'qualidade.gerenciar': 'Qualidade e treinamento: cadastrar materiais, trilhas, POPs (versões novas), registrar treinamentos externos com certificado e tratar não conformidades (nunca conclui treinamento por outra pessoa)',
  'licenciamento.ver': 'Ver o Licenciamento (só na matriz SAL): licenciados, planos, territórios, indicadores de uso × limites e o relatório do que seria devido',
  'licenciamento.gerenciar': 'Licenciamento (só na matriz SAL): cadastrar e alterar licenciados, planos, territórios, situação e documentos (nenhuma cobrança é gerada)',
  'patrimonio.ver': 'Ver o Patrimônio: bens não veiculares, valor contábil, depreciação, movimentações, termos, inventários e relatórios',
  'patrimonio.gerenciar': 'Patrimônio: cadastrar e alterar bens e categorias, transferir, anexar, inventariar, dar BAIXA/VENDER e gerar os lançamentos de depreciação (com "Contabilidade: lançar")',
  'marketing.ver': 'Ver o Marketing: campanhas (investido, link com UTM), cupons e usos, origem dos leads e o relatório de leads, reservas, contratos e receita por origem/campanha',
  'marketing.gerenciar': 'Marketing: cadastrar e alterar campanhas e CUPONS DE DESCONTO, registrar e decidir o uso de cupom (o desconto é só sugerido; a equipe aplica onde couber) e marcar a origem dos leads',
  'marketing.desconto.aprovar': 'Marketing: APROVAR o desconto de cupom e o benefício de indicação (conforme as alçadas; quem registrou não aprova o próprio)',
  'governanca.alcadas': 'Governança: cadastrar os níveis e as REGRAS DE ALÇADA de aprovação (faixa de valor, 1 ou 2 aprovações, autoaprovação) e ver todo o histórico',
  'diretoria.ver': 'Diretoria: ver o painel consolidado (grupo e por CNPJ/unidade) e exportar; cada bloco exige também a permissão do módulo de origem',
  'email.usar': 'E-mail na plataforma: cadastrar a PRÓPRIA caixa de e-mail (IMAP/SMTP), receber, ler e enviar por ela (cada pessoa só vê a própria caixa e as caixas compartilhadas em que o administrador a incluiu)',
  'ged.ver': 'Documentos da empresa (SAL DOCS): ver o repositório central (contratos com fornecedores, licenças, apólices, laudos, políticas), versões, vencimentos, modelos e a busca única (cada módulo continua exigindo a própria permissão)',
  'ged.gerenciar': 'Documentos da empresa (SAL DOCS): cadastrar documentos e versões novas, pastas, etiquetas de confidencialidade, arquivar, modelos e gerar PDF, tarefa de renovação e ver a trilha de acesso',
  'ged.confidencial': 'Documentos da empresa (SAL DOCS): ver e baixar os documentos com etiqueta CONFIDENCIAL',
  'atendimento.gerir': 'Atendimento (WhatsApp e chat do site): prazos (SLA) e distribuição automática por fila, motivos de encerramento, respostas rápidas por setor e relatório de atendimento',
  'webhooks.gerenciar': 'Webhooks de saída: cadastrar URLs que recebem os eventos da plataforma (assinados com HMAC), ver as entregas e reenviar',
  'fiscal.gerenciar': 'Fiscal: alterar tabelas tributárias e tipos de receita, salvar e CONFERIR apurações estimadas, registrar guias pagas e obrigações (nada é transmitido)',
  'seguranca.ver': 'Segurança (093): ver a auditoria da empresa (com filtros e exportação), a matriz de quem tem acesso a quê, os perfis de permissão, as sessões abertas da equipe e quem está bloqueado por tentativas',
  'lgpd.atender': 'LGPD (093): registrar e atender pedidos do titular (acesso, correção, eliminação/anonimização…) com prazo, conferência de identidade e resposta; anonimizar continua só com o administrador',
  'locacoes.gerenciar': 'Locações: BLOQUEAR e desbloquear vagas do calendário por categoria (manutenção programada, evento, carro separado); o bloqueio tira a vaga da aprovação de reservas',
  'financeiro.aprovar_despesas': 'Financeiro: APROVAR adiantamentos, reembolsos e prestações de contas da equipe (pela alçada; ninguém aprova o próprio)',
  'locacoes.fechar': 'Locações: conferir e FECHAR a locação na devolução (atraso, devolução antecipada, km excedente, combustível, avarias, lavagem) e lançar a conta a receber em aberto no Financeiro; cancelar fechamento',
  'governanca.ver': 'Governança: ver reuniões e atas, todo o plano de ação 5W2H, o calendário de obrigações societárias e os indicadores de SLA das aprovações',
  'governanca.gerenciar': 'Governança: registrar reuniões, escrever e APROVAR atas, criar deliberações/ações 5W2H, cadastrar obrigações societárias e definir o SLA das aprovações',
  'empresas.acessos': 'Empresas: LIBERAR a um usuário o acesso a outra empresa do sistema (troca de empresa ativa no topo) e retirar o acesso; só na empresa principal',
  'migracao.ver': 'Migração de dados (118): ver os lotes de importação, o relatório por linha, o histórico importado do sistema antigo e a conferência lado a lado',
  'migracao.importar': 'Migração de dados (118): CARREGAR planilhas, mapear colunas, simular, IMPORTAR e DESFAZER lotes, e informar a continuação da numeração (esta última só com administrador)',
  'financeiro.reajustar': 'Financeiro: APROVAR (aplicar) ou recusar o reajuste por índice de recorrentes/contratos e ligar/desligar essa opção (125)',
  'governanca.etica': 'Governança: TRATAR os relatos do canal de ética (ler, responder, concluir e marcar impedidos); o conteúdo é confidencial',
  'lion.faq': 'Lion: cadastrar e alterar as perguntas frequentes que o Lion usa para responder clientes no WhatsApp e no chat do site (140); ficam aguardando revisão',
  'backup.cifra': 'Backup: LIGAR ou desligar a cifra da cópia do banco no Dropbox, confirmando que as chaves de recuperação foram baixadas e guardadas fora do Dropbox (159; só administrador)',
  'frota.alienacao': 'Frota: contratos de alienação/financiamento dos veículos — cadastrar, simular, gerar parcelas em rascunho, quitar e encerrar (170)',
  'financeiro.aprovar_rascunhos': 'Financeiro: aprovar ou descartar os RASCUNHOS de contas a pagar/receber gerados por alienação, NF de entrada, OC, OS, venda de veículo e sinistro (170)',
  'compras.nf_entrada': 'Compras: lançar, importar (XML), cancelar a nota fiscal de entrada e gerar os pagamentos dela em rascunho (170)',
  'lion.faq.revisar': 'Lion: REVISAR e ATIVAR (ou desativar) as perguntas frequentes — decisão do dono (20/12/2026): quem revisa é o dono/administrador; não dê a outros sem ordem dele',
  'fleet.ver': 'Contrato Master Fleet/CaaS (167): ver contratos master, contratinhos por placa, rascunhos, medições e tarifas CaaS',
  'fleet.editar': 'Contrato Master Fleet/CaaS (167): cadastrar e alterar o master e suas abas, tarifas CaaS, gerar contratos, movimentar e substituir veículos',
  'fleet.encerrar': 'Contrato Master Fleet/CaaS (167): ENCERRAR, reabrir e cancelar contratinhos e levar o master a Encerrado/Liquidado/Cancelado',
  'fleet.faturar': 'Contrato Master Fleet/CaaS (167): calcular, fechar e reabrir ciclos, gerar RASCUNHOS de fatura (inclusive antecipada) e medições',
  'fleet.aprovar': 'Contrato Master Fleet/CaaS (167): APROVAR o rascunho (emite a fatura/recibo/nota de débito; fatura exige também a permissão de emitir faturas), aprovar/reprovar medição e a configuração',
  'credito.analisar': 'CRM (169): registrar a análise de crédito do cliente (resultado, limite e validade) e mudar a situação do cadastro (aprovado, em débito, bloqueado)',
  'precos.calendario': 'Tarifa por calendário (183): ligar/desligar e alterar o acréscimo de fim de semana, feriados e datas comemorativas da empresa',
  'precos.acordos': 'Tarifas Acordo (169): cadastrar, alterar e desativar o preço combinado por cliente (diária fixa ou % de desconto, por categoria e vigência)',
  'frota.taxas.pagar': 'Taxas do veículo (169): GERAR as contas a pagar de IPVA, licenciamento, seguro obrigatório e outras taxas, e estornar',
  'crm.desbloquear': 'CRM (169): DESBLOQUEAR cliente bloqueado ou em débito (inadimplente), com motivo — decisão do dono (21/12/2026): só o administrador; não dê a outros sem ordem dele',
  'faturamento.substituir': 'Faturamento (174): SUBSTITUIR fatura (cancela a original com motivo e emite a nova vinculada) e ALTERAR A EMPRESA emissora (CNPJ) do rascunho ou da fatura não paga; exige também a permissão de emitir faturas',
  'crm.carteira': 'CRM (174): TRANSFERIR a carteira de clientes de um vendedor para outro (responsável do cadastro), com motivo e registro cliente a cliente',
};

/** Só pessoas podem ter estas permissões — nunca o Lion ou automações. */
export const HUMAN_ONLY = new Set(['relatorios.agendar', 'metas.gerenciar', 'frota.vender', 'locacoes.gerenciar', 'locacoes.fechar', 'crm.restricao.aprovar', 'seguranca.ver', 'lgpd.atender', 'email.usar', 'diretoria.ver', 'governanca.alcadas','marketing.gerenciar', 'patrimonio.gerenciar', 'licenciamento.ver', 'licenciamento.gerenciar', 'qualidade.gerenciar', 'integracoes.gerenciar', 'compliance.ver', 'compliance.gerenciar', 'precos.ver', 'precos.aprovar', 'orcamento.ver', 'orcamento.editar', 'orcamento.aprovar', 'relatorios.ver', 'assistencia.ver', 'assistencia.atender', 'logistica.ver', 'logistica.gerenciar', 'fiscal.ver', 'fiscal.gerenciar', 'contabil.ver', 'contabil.lancar', 'contabil.fechar', 'juridico.ver', 'juridico.gerenciar', 'rh.ver', 'rh.gerenciar', 'rh.aprovar_ferias', 'estoque.ver', 'estoque.movimentar', 'estoque.ajustar', 'compras.solicitar', 'compras.gerenciar', 'compras.aprovar', 'sinistros.ver', 'sinistros.editar', 'sinistros.decidir', 'manutencao.ver', 'manutencao.editar', 'manutencao.aprovar', 'faturamento.ver', 'faturamento.emitir', 'empresas.gerenciar', 'licitacoes.ver', 'licitacoes.editar', 'financeiro.ver', 'financeiro.editar', 'financeiro.negociar', 'reservas.aprovar', 'pagamentos.liberar', 'precos.gerenciar', 'docs.validar', 'contratos.emitir', 'painel.ver', 'fornecedores.aprovar']);

HUMAN_ONLY.add('frota.checklist'); // 101: checklist de vistoria configurável (src/frota/vistoria.js)
HUMAN_ONLY.add('frota.lote'); // 141_frota_foto: ações em lote na lista de veículos (src/frota/ficha-lote.js)
HUMAN_ONLY.add('frota.alienacao'); HUMAN_ONLY.add('financeiro.aprovar_rascunhos'); HUMAN_ONLY.add('compras.nf_entrada'); // 170_patrimonio (src/frota/alienacao.js, src/frota/p170-base.js, src/compras-170.js)

// SAL DOCS (090): documentos da empresa só por pessoas.
for (const p of ['ged.ver', 'ged.gerenciar', 'ged.confidencial']) HUMAN_ONLY.add(p);
HUMAN_ONLY.add('atendimento.gerir'); // 100_atendimento_avancado (SLA, distribuição, motivos, relatório)
HUMAN_ONLY.add('webhooks.gerenciar'); // 100_webhooks_saida
HUMAN_ONLY.add('marketing.desconto.aprovar'); // 098 (Marketing: aprovar desconto de cupom e benefício de indicação)
HUMAN_ONLY.add('governanca.ver'); HUMAN_ONLY.add('governanca.gerenciar'); HUMAN_ONLY.add('governanca.etica'); // 099_governanca (SAL GOVERNANCE)
HUMAN_ONLY.add('rh.escalas'); // 104 (SAL PEOPLE rodada 2: escalas de trabalho)
HUMAN_ONLY.add('empresas.acessos'); // 111_empresa_ativa (liberar a um usuário o acesso a outra empresa do sistema)
HUMAN_ONLY.add('financeiro.aprovar_despesas'); // 103: despesas da equipe (src/fin-despesas.js)
HUMAN_ONLY.add('migracao.ver'); HUMAN_ONLY.add('migracao.importar'); // 118_migracao (importador genérico de planilhas, src/migracao.js)
HUMAN_ONLY.add('financeiro.reajustar'); // 125_fin_reajuste (reajuste de recorrentes por índice, src/fin-reajuste.js)
HUMAN_ONLY.add('lion.faq'); // 140_lion_gestao (revisão humana das perguntas frequentes do Lion, src/lion/gestao.js)
HUMAN_ONLY.add('backup.cifra'); // 159: ligar/desligar a cifra da cópia do banco no Dropbox (src/backup.js) só por pessoa
HUMAN_ONLY.add('lion.faq.revisar'); // P-58: revisão/ativação da FAQ do Lion só pelo dono (administrador)
HUMAN_ONLY.add('fleet.ver'); // 167 Contrato Master Fleet/CaaS (src/fleet-master/store.js)
HUMAN_ONLY.add('fleet.editar'); // 167 Contrato Master Fleet/CaaS (src/fleet-master/store.js)
HUMAN_ONLY.add('fleet.encerrar'); // 167 Contrato Master Fleet/CaaS (src/fleet-master/store.js)
HUMAN_ONLY.add('fleet.faturar'); // 167 Contrato Master Fleet/CaaS (src/fleet-master/store.js)
HUMAN_ONLY.add('fleet.aprovar'); // 167 Contrato Master Fleet/CaaS (src/fleet-master/store.js)
HUMAN_ONLY.add('faturamento.parametros'); // 168 faturamento completo: parâmetros financeiros e feriados só por pessoa (src/faturamento-completo.js)
HUMAN_ONLY.add('credito.analisar'); // 169_crm_pessoas (análise de crédito e situação do cliente, src/crm/pessoas-locavia.js)
HUMAN_ONLY.add('precos.acordos'); // 169_rac (Tarifas Acordo, src/rent/rac-locavia.js)
HUMAN_ONLY.add('frota.taxas.pagar'); // 169_frota_cadastro (contas a pagar das taxas do veículo, src/frota/cadastro-locavia.js)
HUMAN_ONLY.add('crm.desbloquear'); // 169: desbloqueio de cliente inadimplente/bloqueado só pelo administrador (decisão do dono, 21/12/2026)
HUMAN_ONLY.add('faturamento.substituir'); HUMAN_ONLY.add('crm.carteira'); // 174_b/174_c (src/faturamento-174.js, src/crm/carteira-174.js)
HUMAN_ONLY.add('precos.calendario'); // 183_tarifa_calendario (src/tarifa-calendario-183.js)

/** Permissões que todo atendente tem. */
const AGENT_DEFAULT = ['reservas.ver', 'reservas.criar', 'crm.ver', 'crm.editar', 'docs.ver', 'contratos.ver', 'solicitacoes.ver', 'solicitacoes.atender', 'frota.ver'];

/** Permissões que o Lion pode receber (configurável por empresa no futuro). */
export const LION_ALLOWED = ['reservas.ver', 'reservas.criar', 'crm.ver'];

export function userPermissions(user) {
  if (!user) return new Set();
  if (user.role === 'admin' || user.is_superadmin) return new Set(Object.keys(PERMISSIONS));
  let extra = [];
  try { extra = JSON.parse(user.permissions || '[]'); } catch { extra = []; }
  // 172 (P-60): "-permissão" nas avulsas TIRA uma permissão padrão (ex.: perfil "CRM: somente ver" tira crm.editar)
  const deny = new Set(extra.filter((p) => typeof p === 'string' && p.startsWith('-')).map((p) => p.slice(1)));
  return new Set([...AGENT_DEFAULT, ...extra.filter((p) => PERMISSIONS[p])].filter((p) => !deny.has(p)));
}

/**
 * Confere se o ator pode fazer algo.
 * actor = { type: 'user', user } | { type: 'lion' } | { type: 'system' } | { type: 'gateway' }
 */
export function can(actor, perm) {
  if (!actor) return false;
  if (actor.type === 'user') return userPermissions(actor.user).has(perm);
  if (actor.type === 'lion') return !HUMAN_ONLY.has(perm) && LION_ALLOWED.includes(perm);
  return false;
}

export class PermissionError extends Error {
  constructor(msg) { super(msg); this.status = 403; this.code = 'SEM_PERMISSAO'; }
}
export function requirePerm(actor, perm, msg) {
  if (!can(actor, perm)) throw new PermissionError(msg || `Sem permissão: ${PERMISSIONS[perm] || perm}`);
}

/**
 * 220 (P-218b): o nome da permissão como aparece na tela de permissões (Compliance › Perfis e acessos) — o texto de PERMISSIONS sem o número interno da
 * frente ("Migração de dados (118): …" → "Migração de dados: …"; a mesma regra de permNome, public/formato-201.js).
 * Para as mensagens de tela dizerem QUAL permissão falta pelo nome que a pessoa vê, e não pelo código ("fleet.faturar").
 */
export const nomeDaPermissao = (chave) => String(PERMISSIONS[chave] || chave).replace(/ \((?:M|frente )?\d{2,3}[a-z]?\)(?=:)/g, '');
