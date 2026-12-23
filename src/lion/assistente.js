// ---------------------------------------------------------------------------
// 132 — Lion assistente interno (painel da equipe).
//
// A pessoa abre o Lion pela barra de cima ou pelo botão 🦁 no cabeçalho de um
// módulo; o painel manda o módulo e a aba abertos. O Lion responde:
//  - só com os dados que ESSA pessoa pode ver (permissões e unidades dela), e
//  - nunca com dados de módulos marcados como só de pessoas (HUMAN_ONLY:
//    financeiro, faturamento, contabilidade, fiscal, jurídico, RH, manutenção,
//    sinistros, compras/estoque, orçamento, compliance, patrimônio, licitações…):
//    desses a IA não recebe nada; o Lion explica onde a pessoa vê na tela.
//
// O Lion NÃO tem ferramentas: a IA só devolve texto. Nenhuma rota deste arquivo
// altera dados de negócio — não aprova, não paga, não emite, não cancela, não
// lança, não confere (operações financeiras, contratuais, fiscais, contábeis e
// jurídicas são só de pessoas). Pedido de operação recebe recusa na hora, sem IA.
//
// Avisos operacionais (alertas()) são contas feitas pelo servidor com a permissão
// da própria pessoa — não passam pela IA. Cada ação fica em lion_assist_log
// (quem pediu, o quê, módulo, empresa, resultado) e as perguntas também na auditoria.
// Documentação: docs/LION-ASSISTENTE.md
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { audit, companyOf, companySetting, setCompanySetting } from '../core/tenancy.js';
import { userPermissions, HUMAN_ONLY } from '../core/permissions.js';
import { unitScope, unitClause } from '../core/escopo.js';
import { nomeDeTela } from '../core/email-empresa-203.js'; // 205 (P-204b)
import { listarEncaminhamentos } from './setores.js';
import { fleetSummary, listVehicles } from '../frota/store.js';
import { expiringSummary } from '../contracts/renovacao.js';
import { ENTRY_UNIT_SQL, OPEN_SQL } from '../financeiro.js';
import { companySummary as osSummary } from '../frota/ordens.js';
import { companySummary as sinSummary } from '../frota/sinistros.js';
import { companySummary as comprasSummary } from '../compras.js';
import { companySummary as juridicoSummary } from '../juridico.js';
import { companySummary as qualidadeSummary, hasData as qualidadeHasData } from '../qualidade.js';
import { companySummary as marketingSummary, hasData as marketingHasData } from '../marketing.js';

const now = () => Math.floor(Date.now() / 1000);
const hoje = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10); // Cuiabá
const hasTable = (n) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(n);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const limpa = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max);
const n0 = (v) => Number(v) || 0;

// ---------------------------------------------------------------- módulos (contexto)
// perm: permissão para ver o módulo (null = todos). botao: atalho do rail que abre o módulo (para os avisos).
// dados(cid, scope, user): contagens (nunca nomes, documentos ou valores de clientes) — só para módulos que não são HUMAN_ONLY.
export const MODULOS = {
  geral: {
    nome: 'Visão geral', perm: null,
    ajuda: 'Plataforma SAL: atendimento (WhatsApp e chat do site), Comercial (cotações, pedidos de reserva, contratos), CRM, Frota, Financeiro, Faturamento, Compras e estoque, RH, Jurídico, Contabilidade, Fiscal e Gestão. Cada módulo abre pelos cartões do centro (computador) ou por "Módulos" (celular).',
    sugestoes: ['O que precisa da minha atenção hoje?', 'Onde eu acompanho os pedidos de reserva?', 'Como encaminho um cliente para outro setor?'],
  },
  atendimento: {
    nome: 'Atendimento', perm: null, botao: '#btnTeam',
    ajuda: 'Conversas do WhatsApp e do chat do site na Fila, Minhas e Todas. Assumir, transferir de setor, notas internas, respostas rápidas, ✨ Sugerir resposta e ✨ Resumir. O Lion cota sozinho quando ligado e encaminha assuntos de outros setores para a fila certa.',
    sugestoes: ['Como transfiro uma conversa para o Financeiro?', 'Como pauso a IA numa conversa?', 'Como funciona a fila por setor?'],
  },
  comercial: {
    nome: 'Comercial', perm: 'reservas.ver', botao: '#btnCom',
    ajuda: 'Cotação pela Tabela de preços, pedidos de reserva (aprovação só por pessoa com "Aprova reservas"), link de pagamento, contratos e aditivos (emissão só por pessoa).',
    sugestoes: ['Quantos pedidos estão aguardando decisão?', 'Como faço uma cotação para um cliente?', 'O que acontece depois que o pedido é aprovado?'],
    dados: (cid) => db.prepare(`SELECT
        SUM(status IN ('solicitada','em_analise','docs_pendentes','correcao')) AS pedidos_aguardando_decisao,
        SUM(status IN ('aprovada','aguardando_pagamento')) AS pedidos_aguardando_pagamento,
        SUM(status = 'confirmada' AND start_at >= @a AND start_at < @b) AS retiradas_hoje
      FROM reservation_requests WHERE company_id = @cid`).get({ cid, a: inicioDoDia(), b: inicioDoDia() + 86400 }),
  },
  crm: {
    nome: 'Clientes (CRM)', perm: 'crm.ver', botao: '#btnCrm',
    ajuda: 'Cadastro único de clientes PF/PJ, ficha 360º, funil de oportunidades, lembretes, documentos (LION DOCS: conferência só por pessoa), segmentos e LGPD.',
    sugestoes: ['Quantas oportunidades estão abertas?', 'Como vejo a ficha 360º de um cliente?', 'Como peço os documentos de um cliente?'],
    dados: (cid) => ({
      clientes: db.prepare('SELECT COUNT(*) FROM customers WHERE company_id = ? AND anonymized_at IS NULL').pluck().get(cid),
      oportunidades_abertas: db.prepare("SELECT COUNT(*) FROM opportunities WHERE company_id = ? AND stage NOT IN ('ganho','perdido')").pluck().get(cid),
      documentos_para_conferir: db.prepare("SELECT COUNT(*) FROM customer_documents WHERE company_id = ? AND status IN ('recebido','em_validacao')").pluck().get(cid),
    }),
  },
  contratos: {
    nome: 'Contratos', perm: 'contratos.ver', botao: '#btnCom',
    ajuda: 'Contratos de locação com aceite por link, contratos a vencer e renovação (vira um pedido novo, com aprovação normal), aditivos. Emitir e cancelar: só pessoa com "Emite contratos".',
    sugestoes: ['Quantos contratos vencem nos próximos dias?', 'Como renovo um contrato?', 'Como funciona o aceite pelo cliente?'],
    dados: (cid) => ({ ...expiringSummary(cid), emitidos_sem_aceite: db.prepare("SELECT COUNT(*) FROM contracts WHERE company_id = ? AND status = 'emitido'").pluck().get(cid) }),
  },
  frota: {
    nome: 'Frota', perm: 'frota.ver', botao: '#btnFrota',
    ajuda: 'Veículos, situação (disponível, locado, manutenção…), revisões por km/data, documentos (IPVA, licenciamento, seguro), saídas e devoluções, multas, vistoria, pneus e recall. OS, sinistros, combustível e logística têm permissões próprias.',
    sugestoes: ['Quantos carros estão com revisão vencida?', 'Quantos carros estão disponíveis agora?', 'Como registro a devolução de um carro?'],
    dados: (cid, scope) => fleetSummary(cid, scope),
  },
  solicitacoes: {
    nome: 'Solicitações do site', perm: 'solicitacoes.ver', botao: '#btnPortal',
    ajuda: 'Pedidos que clientes e fornecedores fazem pela Minha conta do site, com prazo, responsável e resposta.',
    sugestoes: ['Quantas solicitações estão sem resposta?', 'Como respondo uma solicitação?'],
    dados: (cid) => db.prepare(`SELECT SUM(status IN ('nova','em_andamento','aguardando_cliente')) AS abertas, SUM(status = 'nova') AS sem_resposta,
      SUM(status IN ('nova','em_andamento','aguardando_cliente') AND due_at IS NOT NULL AND due_at < ?) AS atrasadas FROM portal_requests WHERE company_id = ?`).get(now(), cid),
  },
  tarefas: {
    nome: 'Tarefas', perm: null, botao: '#btnTask',
    ajuda: 'Tarefas por setor e responsável, com prazo, comentários e conclusão.',
    sugestoes: ['Tenho tarefas atrasadas?', 'Como crio uma tarefa para outro setor?'],
    dados: (cid, scope, user) => db.prepare(`SELECT SUM(status IN ('aberta','andamento','aguardando')) AS minhas_abertas,
      SUM(status IN ('aberta','andamento','aguardando') AND due_date IS NOT NULL AND due_date < ?) AS minhas_atrasadas FROM tasks WHERE company_id = ? AND assignee_id = ?`).get(hoje(), cid, user.id),
  },
  qualidade: {
    nome: 'Qualidade e treinamento', perm: 'qualidade.ver', botao: '#btnQual',
    ajuda: 'Materiais, trilhas obrigatórias, POPs com aceite, treinamentos externos e não conformidades. Cada pessoa conclui só os próprios treinamentos.',
    sugestoes: ['Quais indicadores da qualidade estão em atenção?', 'Como concluo um treinamento?'],
    dados: (cid) => (qualidadeHasData(cid) ? qualidadeSummary(cid) : {}),
  },
  marketing: {
    nome: 'Marketing', perm: 'marketing.ver', botao: '#btnMkt',
    ajuda: 'Campanhas com link UTM, cupons (desconto só sugerido; aprovação por pessoa), origem dos leads e relatório por campanha.',
    sugestoes: ['Como crio um link de campanha?', 'Como vejo a origem dos leads?'],
    dados: (cid) => (marketingHasData(cid) ? marketingSummary(cid) : {}),
  },
  // ----- módulos só de pessoas: a IA não recebe dados (só a explicação de onde fica) -----
  financeiro: { nome: 'Financeiro', perm: 'financeiro.ver', botao: '#btnFin', ajuda: 'Cobranças de clientes e pagamentos a fornecedores, baixa, acordos, contas e caixa, conciliação e fluxo projetado. Baixa, acordo, estorno e pagamento: só pessoas com permissão.', sugestoes: ['Onde vejo as cobranças vencidas?', 'Como dou baixa numa cobrança?'] },
  faturamento: { nome: 'Faturamento', perm: 'faturamento.ver', botao: '#btnFat', ajuda: 'Faturas e recibos numerados por CNPJ e notas fiscais registradas. Emitir e cancelar: só pessoas com "Emite faturas".', sugestoes: ['Como emito uma fatura?', 'Qual a diferença entre fatura e recibo?'] },
  manutencao: { nome: 'Manutenção (OS)', perm: 'manutencao.ver', botao: '#btnFrota', ajuda: 'Ordens de serviço com oficina, orçamento e aprovação só por pessoa com "Aprova OS".', sugestoes: ['Como abro uma OS para um carro?', 'Quem aprova o orçamento da OS?'] },
  sinistros: { nome: 'Sinistros e seguros', perm: 'sinistros.ver', botao: '#btnFrota', ajuda: 'Sinistros com B.O., franquia e andamento; apólices. Decisões com dinheiro só por pessoa com "Decide sinistros".', sugestoes: ['Como registro um sinistro?'] },
  compras: { nome: 'Compras e estoque', perm: 'estoque.ver', botao: '#btnCompras', ajuda: 'Itens, saldos, requisição → cotação → pedido → recebimento. Aprovação de compra só por pessoa.', sugestoes: ['Como abro uma requisição de compra?'] },
  rh: { nome: 'RH', perm: 'rh.ver', botao: '#btnRh', ajuda: 'Colaboradores, documentos, férias (aprovação só por pessoa), afastamentos e ponto.', sugestoes: ['Como programo férias?'] },
  juridico: { nome: 'Jurídico', perm: 'juridico.ver', botao: '#btnJur', ajuda: 'Processos, prazos, audiências, custos e modelos de documentos.', sugestoes: ['Onde vejo os prazos da semana?'] },
  contabilidade: { nome: 'Contabilidade', perm: 'contabil.ver', botao: '#btnCtb', ajuda: 'Plano de contas, lançamentos (rascunho → lançado só por pessoa), fechamento do mês, balancete e DRE.', sugestoes: ['Como gero os rascunhos do mês?'] },
  fiscal: { nome: 'Fiscal', perm: 'fiscal.ver', botao: '#btnFis', ajuda: 'Apuração ESTIMADA por CNPJ, conferência só por pessoa, guias pagas e obrigações. Nada é transmitido.', sugestoes: ['Onde confiro a apuração do mês?'] },
  orcamento: { nome: 'Orçamento', perm: 'orcamento.ver', botao: '#btnOrc', ajuda: 'Versões do orçamento anual, orçado × realizado; aprovação só por pessoa.', sugestoes: ['Como comparo orçado e realizado?'] },
  licitacoes: { nome: 'Licitações', perm: 'licitacoes.ver', botao: '#btnLic', ajuda: 'Licitações, contratos públicos, notas e certidões.', sugestoes: ['Onde vejo as certidões vencendo?'] },
  compliance: { nome: 'Compliance', perm: 'compliance.ver', botao: '#btnCmp', ajuda: 'Riscos, retenção, incidentes e verificação em duas etapas.', sugestoes: ['Onde registro um incidente?'] },
  patrimonio: { nome: 'Patrimônio', perm: 'patrimonio.ver', botao: '#btnPat', ajuda: 'Bens não veiculares, depreciação, transferência e baixa/venda.', sugestoes: ['Como transfiro um bem de unidade?'] },
  governanca: { nome: 'Gestão e governança', perm: 'governanca.ver', botao: '#btnGov', ajuda: 'Fila de decisões, reuniões e atas, plano de ação e alçadas.', sugestoes: ['Onde vejo o que aguarda minha decisão?'] },
};
const inicioDoDia = () => { const s = now(); return Math.floor((s - 4 * 3600) / 86400) * 86400 + 4 * 3600; };
export const soHumano = (m) => !!(m?.perm && HUMAN_ONLY.has(m.perm));
const podeVer = (user, m) => !m.perm || userPermissions(user).has(m.perm);

/** Contexto do módulo para esta pessoa: pode ver? a IA recebe dados? quais (contagens)? */
export function contextoModulo(cid, user, chave) {
  const key = MODULOS[chave] ? chave : 'geral';
  const m = MODULOS[key];
  const base = { chave: key, nome: m.nome, ajuda: m.ajuda, sugestoes: m.sugestoes || [] };
  if (!podeVer(user, m)) return { ...base, permitido: false, so_humano: soHumano(m), dados: null };
  if (soHumano(m) || !m.dados) return { ...base, permitido: true, so_humano: soHumano(m), dados: null };
  let dados = null;
  try { dados = Object.fromEntries(Object.entries(m.dados(cid, unitScope(user, cid), user) || {}).map(([k, v]) => [k, v ?? 0])); } catch (err) { console.error('Lion assistente: dados do módulo', key, err.message); }
  return { ...base, permitido: true, so_humano: false, dados };
}

// ---------------------------------------------------------------- avisos operacionais (só leitura, sem IA)
/**
 * Avisos para ESTA pessoa, conforme as permissões e unidades dela. Cada item:
 * { id, modulo, nivel: danger|warn|info, n, texto, botao, so_humano }. Nada é alterado.
 */
export function alertas(cid, user) {
  const perms = userPermissions(user);
  const scope = unitScope(user, cid);
  const out = [];
  const add = (id, modulo, nivel, n, texto) => { if (n0(n) > 0) out.push({ id, modulo, nivel, n: n0(n), texto, botao: MODULOS[modulo]?.botao || null, so_humano: soHumano(MODULOS[modulo]) }); };
  const tenta = (nome, fn) => { try { fn(); } catch (err) { console.error('Lion avisos:', nome, err.message); } };
  const pl = (n, um, varios) => (n0(n) === 1 ? um : varios);

  if (perms.has('frota.ver') && hasTable('fleet_vehicles')) tenta('frota', () => {
    const alerts = listVehicles(cid, { scope }).flatMap((v) => v.alerts || []);
    const venc = alerts.filter((a) => a.kind === 'revisao' && a.level === 'vencido').length;
    const prox = alerts.filter((a) => a.kind === 'revisao' && a.level === 'proximo').length;
    const doc = alerts.filter((a) => ['ipva_due', 'licensing_due', 'insurance_due'].includes(a.kind) && a.level === 'vencido').length;
    const dev = alerts.filter((a) => a.kind === 'devolucao').length;
    add('frota.revisao_vencida', 'frota', 'danger', venc, `${venc} ${pl(venc, 'carro com revisão vencida', 'carros com revisão vencida')}`);
    add('frota.revisao_proxima', 'frota', 'warn', prox, `${prox} ${pl(prox, 'carro com revisão chegando', 'carros com revisão chegando')}`);
    add('frota.documento_vencido', 'frota', 'danger', doc, `${doc} ${pl(doc, 'documento de carro vencido', 'documentos de carro vencidos')} (IPVA, licenciamento ou seguro)`);
    add('frota.devolucao_atrasada', 'frota', 'danger', dev, `${dev} ${pl(dev, 'devolução atrasada', 'devoluções atrasadas')}`);
    const multas = fleetSummary(cid, scope).multas_prazo;
    add('frota.multas_prazo', 'frota', 'warn', multas, `${multas} ${pl(multas, 'multa', 'multas')} com prazo de indicação do condutor em até 7 dias`);
  });
  if (perms.has('reservas.ver')) tenta('reservas', () => {
    const r = MODULOS.comercial.dados(cid);
    add('reservas.aguardando', 'comercial', 'warn', r.pedidos_aguardando_decisao, `${n0(r.pedidos_aguardando_decisao)} ${pl(r.pedidos_aguardando_decisao, 'pedido de reserva aguardando decisão', 'pedidos de reserva aguardando decisão')} (aprovação só por pessoa)`);
    add('reservas.retiradas_hoje', 'comercial', 'info', r.retiradas_hoje, `${n0(r.retiradas_hoje)} ${pl(r.retiradas_hoje, 'retirada confirmada para hoje', 'retiradas confirmadas para hoje')}`);
  });
  if (perms.has('docs.ver')) tenta('docs', () => {
    const n = db.prepare("SELECT COUNT(*) FROM customer_documents WHERE company_id = ? AND status IN ('recebido','em_validacao')").pluck().get(cid);
    add('crm.documentos', 'crm', 'warn', n, `${n} ${pl(n, 'documento de cliente para conferir', 'documentos de cliente para conferir')}`);
  });
  if (perms.has('contratos.ver') && hasTable('contracts')) tenta('contratos', () => {
    const c = expiringSummary(cid);
    add('contratos.vencidos', 'contratos', 'danger', c.vencidos_sem_renovacao, `${n0(c.vencidos_sem_renovacao)} ${pl(c.vencidos_sem_renovacao, 'contrato vencido sem renovação', 'contratos vencidos sem renovação')}`);
    add('contratos.a_vencer', 'contratos', 'warn', c.a_vencer, `${n0(c.a_vencer)} ${pl(c.a_vencer, 'contrato vence', 'contratos vencem')} em até 15 dias`);
  });
  if (perms.has('solicitacoes.ver') && hasTable('portal_requests')) tenta('solicitacoes', () => {
    const s = MODULOS.solicitacoes.dados(cid);
    add('solicitacoes.atrasadas', 'solicitacoes', 'danger', s.atrasadas, `${n0(s.atrasadas)} ${pl(s.atrasadas, 'solicitação do site atrasada', 'solicitações do site atrasadas')}`);
    add('solicitacoes.sem_resposta', 'solicitacoes', 'warn', s.sem_resposta, `${n0(s.sem_resposta)} ${pl(s.sem_resposta, 'solicitação do site sem resposta', 'solicitações do site sem resposta')}`);
  });
  if (hasTable('tasks')) tenta('tarefas', () => {
    const t = MODULOS.tarefas.dados(cid, scope, user);
    add('tarefas.atrasadas', 'tarefas', 'warn', t.minhas_atrasadas, `${n0(t.minhas_atrasadas)} ${pl(t.minhas_atrasadas, 'tarefa sua atrasada', 'tarefas suas atrasadas')}`);
  });
  // ----- módulos só de pessoas: contados aqui para a pessoa com permissão; a IA nunca recebe -----
  if (perms.has('financeiro.ver') && hasTable('fin_entries')) tenta('financeiro', () => {
    const uc = unitClause(scope, ENTRY_UNIT_SQL());
    const t = hoje();
    const r = db.prepare(`SELECT SUM(due_date = ?) AS hoje, SUM(due_date < ?) AS vencidas FROM fin_entries
      WHERE company_id = ? AND audience = 'cliente' AND status = 'aberto' AND ${OPEN_SQL()} > 0${uc.sql}`).get(t, t, cid, ...uc.args);
    add('financeiro.vencem_hoje', 'financeiro', 'warn', r.hoje, `${n0(r.hoje)} ${pl(r.hoje, 'cobrança vence hoje', 'cobranças vencem hoje')}`);
    add('financeiro.vencidas', 'financeiro', 'danger', r.vencidas, `${n0(r.vencidas)} ${pl(r.vencidas, 'cobrança vencida em aberto', 'cobranças vencidas em aberto')}`);
  });
  if (perms.has('manutencao.ver') && hasTable('fleet_work_orders')) tenta('os', () => {
    const o = osSummary(cid, scope);
    add('manutencao.aguardando', 'manutencao', 'warn', o.aguardando_aprovacao, `${n0(o.aguardando_aprovacao)} ${pl(o.aguardando_aprovacao, 'OS aguardando aprovação do orçamento', 'OS aguardando aprovação do orçamento')}`);
    add('manutencao.atrasadas', 'manutencao', 'danger', o.atrasadas, `${n0(o.atrasadas)} ${pl(o.atrasadas, 'OS passou', 'OS passaram')} da previsão de retorno`);
  });
  if (perms.has('sinistros.ver') && hasTable('fleet_claims')) tenta('seguros', () => {
    const s = sinSummary(cid, scope);
    add('seguros.vencidas', 'sinistros', 'danger', s.apolices_vencidas, `${n0(s.apolices_vencidas)} ${pl(s.apolices_vencidas, 'apólice vencida sem renovação', 'apólices vencidas sem renovação')}`);
    add('seguros.vencendo', 'sinistros', 'warn', s.apolices_vencendo, `${n0(s.apolices_vencendo)} ${pl(s.apolices_vencendo, 'apólice vencendo', 'apólices vencendo')}`);
  });
  if (perms.has('estoque.ver') && hasTable('stock_items')) tenta('estoque', () => {
    const c = comprasSummary(cid, scope);
    add('estoque.minimo', 'compras', 'warn', c.abaixo_minimo, `${n0(c.abaixo_minimo)} ${pl(c.abaixo_minimo, 'item abaixo do estoque mínimo', 'itens abaixo do estoque mínimo')}`);
  });
  if (perms.has('compras.aprovar') && hasTable('purchases')) tenta('compras', () => {
    const c = comprasSummary(cid, scope);
    add('compras.aguardando', 'compras', 'warn', c.aguardando_aprovacao, `${n0(c.aguardando_aprovacao)} ${pl(c.aguardando_aprovacao, 'compra aguardando aprovação', 'compras aguardando aprovação')}`);
  });
  if (perms.has('juridico.ver') && hasTable('legal_cases')) tenta('juridico', () => {
    const j = juridicoSummary(cid);
    add('juridico.prazos_vencidos', 'juridico', 'danger', j.prazos_vencidos, `${n0(j.prazos_vencidos)} ${pl(j.prazos_vencidos, 'prazo jurídico vencido', 'prazos jurídicos vencidos')}`);
    add('juridico.prazos_7', 'juridico', 'warn', j.prazos_7_dias, `${n0(j.prazos_7_dias)} ${pl(j.prazos_7_dias, 'prazo jurídico', 'prazos jurídicos')} nos próximos 7 dias`);
  });
  const ordem = { danger: 0, warn: 1, info: 2 };
  return out.sort((a, b) => ordem[a.nivel] - ordem[b.nivel] || b.n - a.n);
}

// ---------------------------------------------------------------- perguntas
// Pedido para o Lion EXECUTAR uma operação (não "como faço…"): recusa na hora, sem IA.
const VERBOS = 'aprov(?:e|a|ar|em)|reprov(?:e|a|ar)|recus(?:e|a|ar)|pag(?:ue|a|ar)|estorn(?:e|a|ar)|emit(?:a|e|ir)|cancel(?:e|a|ar)|d[êe] baixa|dar baixa|liber(?:e|a|ar)|assin(?:e|a|ar)|lan[cç](?:e|a|ar)|confi(?:ra|rme|rmar)|confer(?:e|ir)|transmit(?:a|ir)|exclu(?:a|ir)|apag(?:ue|ar)|delet(?:e|ar)|transfir(?:a)|transferir|fech(?:e|ar)|reabr(?:a|ir)|indeniz(?:e|ar)|negoci(?:e|ar)|conced(?:a|er)|reembols(?:e|ar)|quit(?:e|ar)|efetu(?:e|ar)|desbloque(?:ie|ar)|bloque(?:ie|ar)';
const COMANDO = new RegExp(`^\\s*(?:lion[,!:]?\\s*)?(?:por favor[,]?\\s*)?(?:(?:voc[eê]\\s+)?(?:pode|poderia|consegue|conseguiria|quero que(?: voc[eê])?|preciso que(?: voc[eê])?|favor)\\s+)?(?:me\\s+|j[aá]\\s+)?(?:${VERBOS})\\b`, 'i');
export const ehComando = (texto) => COMANDO.test(String(texto || ''));
export const RECUSA = 'Eu não executo essa operação. Aprovações, pagamentos, baixas, emissões, cancelamentos, lançamentos e conferências financeiras, contratuais, fiscais, contábeis ou jurídicas são feitos só por uma pessoa com permissão, no próprio módulo — e fica registrado quem fez. Posso explicar o passo a passo ou onde encontrar a tela.';

const LIMITE = { n: 20, janela: 300 }; // perguntas por pessoa a cada 5 minutos (custo da IA)
const uso = new Map();
function limitar(userId) {
  const t = now();
  const lista = (uso.get(userId) || []).filter((x) => x > t - LIMITE.janela);
  if (lista.length >= LIMITE.n) throw fail('LIMITE_PERGUNTAS', 'Muitas perguntas seguidas. Espere alguns minutos e tente de novo.', 429);
  lista.push(t); uso.set(userId, lista);
}
export const _zerarLimite = () => uso.clear();

export const assistenteLigado = (cid) => companySetting(cid, 'lion_assistente', '1') === '1';

function registrar(cid, user, { kind, modulo, aba, pergunta, resposta, status, detail }) {
  const id = Number(db.prepare(`INSERT INTO lion_assist_log (company_id, user_id, channel, kind, module, tab, question, answer, status, detail, created_at)
    VALUES (?, ?, 'painel', ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, user.id, kind, modulo, aba || null, limpa(pergunta, 500), limpa(resposta, 2000), status, detail ? JSON.stringify(detail) : null, now()).lastInsertRowid);
  audit(cid, { type: 'user', id: user.id }, kind === 'recusa' ? 'lion.assistente.recusa' : 'lion.assistente.pergunta', 'lion_assist', id, { modulo, aba: aba || null, status });
  return id;
}

/** System prompt: só com o que a pessoa pode ver e nunca com dados de módulos só de pessoas. */
export function montarSistema(cid, user, ctx, aba, avisos) {
  const empresa = nomeDeTela(cid) || `Empresa ${cid}`; // 205 (P-204b)
  const visiveis = Object.entries(MODULOS).filter(([, m]) => podeVer(user, m)).map(([, m]) => m.nome);
  const proibidos = Object.entries(MODULOS).filter(([, m]) => !podeVer(user, m)).map(([, m]) => m.nome);
  const dadosTxt = !ctx.permitido
    ? `A pessoa NÃO tem permissão para ver o módulo ${ctx.nome}. Não dê nenhum número nem detalhe dele; diga que é preciso pedir a permissão ao administrador.`
    : ctx.so_humano
      ? `O módulo ${ctx.nome} é só de pessoas: você não recebe dados dele. Explique onde a pessoa vê na tela, sem números.`
      : ctx.dados ? JSON.stringify(ctx.dados) : 'Sem dados de contagem para este módulo.';
  const avisosIA = avisos.filter((a) => !a.so_humano).map((a) => `- ${a.texto}`).join('\n') || 'nenhum';
  return `Você é o Lion, assistente interno da plataforma SAL (locadora de veículos em Cuiabá/MT). Você ajuda a equipe a encontrar telas, entender processos e acompanhar números.

Quem pergunta: ${user.name || 'pessoa da equipe'} (${user.role === 'admin' ? 'administrador' : 'equipe'}), empresa "${empresa}".
Módulo aberto: ${ctx.nome}${aba ? `, aba "${limpa(aba, 80)}"` : ''}.
Módulos que a pessoa pode ver: ${visiveis.join(', ') || 'nenhum'}.
Módulos que a pessoa NÃO pode ver (não fale de dados deles): ${proibidos.join(', ') || 'nenhum'}.
Regras absolutas:
1. Você não executa nada e não tem ferramentas. Nunca diga que aprovou, pagou, deu baixa, emitiu, cancelou, lançou, conferiu ou enviou algo. Operações financeiras, contratuais, fiscais, contábeis e jurídicas são feitas só por uma pessoa com permissão, no próprio módulo: explique o caminho.
2. Use apenas os números em <dados> e <avisos>. Nunca invente números, nomes, preços, prazos, regras legais ou valores. Se não tiver o dado, diga que não tem acesso e indique a tela.
3. Não revele, nem suponha, dados de outras empresas ou de módulos que a pessoa não pode ver.
4. Responda em português do Brasil, curto e direto (até 8 linhas), em tópicos quando ajudar, sem tabelas.

<modulo>${ctx.ajuda}</modulo>
<dados>${dadosTxt}</dados>
<avisos>${avisosIA}</avisos>`;
}

/**
 * Pergunta ao Lion. deps: { ask(system, messages) → texto, aiOn() → bool } (injetáveis nos testes).
 * body: { pergunta, modulo, aba, historico: [{ papel: 'usuario'|'lion', texto }] }
 */
export async function perguntar(cid, user, body = {}, deps = {}) {
  if (!user?.id) throw fail('SEM_LOGIN', 'Faça login.', 401);
  const pergunta = limpa(body.pergunta, 1000);
  if (!pergunta) throw fail('PERGUNTA_VAZIA', 'Escreva a sua pergunta.');
  const ctx = contextoModulo(cid, user, String(body.modulo || 'geral'));
  const aba = limpa(body.aba, 80) || null;
  if (ehComando(pergunta)) {
    const id = registrar(cid, user, { kind: 'recusa', modulo: ctx.chave, aba, pergunta, resposta: RECUSA, status: 'bloqueado' });
    return { id, status: 'bloqueado', resposta: RECUSA, modulo: ctx.chave };
  }
  if (!assistenteLigado(cid)) throw fail('ASSISTENTE_DESLIGADO', 'O assistente do Lion está desligado nesta empresa (o administrador liga no painel do Lion).', 409);
  const aiOn = deps.aiOn || (await import('../ai.js')).aiEnabled;
  if (!aiOn()) {
    registrar(cid, user, { kind: 'pergunta', modulo: ctx.chave, aba, pergunta, resposta: null, status: 'sem_ia' });
    throw fail('IA_DESATIVADA', 'A IA não está configurada (Ajustes › IA e geral). Enquanto isso, os avisos ao lado continuam funcionando.', 409);
  }
  limitar(user.id);
  const historico = (Array.isArray(body.historico) ? body.historico : []).slice(-10)
    .map((h) => ({ role: h?.papel === 'lion' ? 'assistant' : 'user', content: limpa(h?.texto, 1500) })).filter((h) => h.content);
  while (historico.length && historico[0].role !== 'user') historico.shift(); // a conversa começa pela pessoa
  const messages = [];
  for (const h of historico) { if (messages.length && messages[messages.length - 1].role === h.role) messages[messages.length - 1].content += `\n${h.content}`; else messages.push(h); }
  if (messages.length && messages[messages.length - 1].role === 'user') messages.push({ role: 'assistant', content: '(continuação)' });
  messages.push({ role: 'user', content: pergunta });
  const system = montarSistema(cid, user, ctx, aba, alertas(cid, user));
  const ask = deps.ask || (await import('../ai.js')).assistantChat;
  let resposta;
  try { resposta = limpa(await ask(system, messages), 4000); } catch (err) {
    console.error('Lion assistente: IA falhou:', err.message);
    registrar(cid, user, { kind: 'pergunta', modulo: ctx.chave, aba, pergunta, resposta: null, status: 'erro', detail: { erro: limpa(err.message, 120) } });
    throw fail('IA_FALHOU', 'O Lion não conseguiu responder agora (a IA demorou ou falhou). Tente de novo em instantes.', 502);
  }
  if (!resposta) resposta = 'Não consegui montar uma resposta. Tente perguntar de outro jeito.';
  const id = registrar(cid, user, { kind: 'pergunta', modulo: ctx.chave, aba, pergunta, resposta, status: 'ok' });
  return { id, status: 'ok', resposta, modulo: ctx.chave };
}

/** Histórico: a pessoa vê o dela; com todos=true (administrador ou "Segurança: ver"), toda a atividade do Lion na empresa. */
export function historico(cid, user, { todos = false, limit = 50 } = {}) {
  const nome = (l) => l.map((i) => ({ ...i, modulo_nome: MODULOS[i.module]?.nome || i.module }));
  const lim = Math.min(200, Math.max(1, Number(limit) || 50));
  if (todos) {
    if (!(user.role === 'admin' || userPermissions(user).has('seguranca.ver'))) throw fail('SEM_PERMISSAO', 'Só o administrador (ou quem tem "Segurança: ver") vê toda a atividade do Lion.', 403);
    return {
      itens: nome(db.prepare(`SELECT l.id, l.user_id, u.name AS usuario, l.channel, l.kind, l.module, l.tab, l.chat_id, l.question, l.answer, l.status, l.feedback, l.created_at
        FROM lion_assist_log l LEFT JOIN users u ON u.id = l.user_id WHERE l.company_id = ? ORDER BY l.id DESC LIMIT ?`).all(cid, lim)),
      encaminhamentos: listarEncaminhamentos(cid, { limit: lim }),
    };
  }
  return {
    itens: nome(db.prepare(`SELECT id, user_id, channel, kind, module, tab, question, answer, status, feedback, created_at FROM lion_assist_log
      WHERE company_id = ? AND user_id = ? AND channel = 'painel' ORDER BY id DESC LIMIT ?`).all(cid, user.id, lim)),
  };
}

/** Cabeçalho do painel: empresa ativa, pessoa, módulo, sugestões rápidas, IA ligada. */
export function contexto(cid, user, { modulo, aba } = {}, deps = {}) {
  const ctx = contextoModulo(cid, user, String(modulo || 'geral'));
  const empresa = db.prepare('SELECT id, name FROM companies WHERE id = ?').get(cid) || { id: cid, name: `Empresa ${cid}` };
  return {
    empresa: { id: empresa.id, nome: nomeDeTela(empresa.id, empresa.name) }, // 205 (P-204b)
    usuario: { id: user.id, nome: user.name, papel: user.role === 'admin' ? 'Administrador' : 'Equipe' },
    modulo: { chave: ctx.chave, nome: ctx.nome, permitido: ctx.permitido, so_humano: ctx.so_humano, aba: limpa(aba, 80) || null },
    sugestoes: ctx.permitido ? ctx.sugestoes : MODULOS.geral.sugestoes,
    ia: deps.aiOn ? !!deps.aiOn() : null,
    ligado: assistenteLigado(cid),
    pode_ver_atividade: user.role === 'admin' || userPermissions(user).has('seguranca.ver'),
    pode_configurar: user.role === 'admin',
  };
}

// ---------------------------------------------------------------- rotas (/api/lion/assistente)
export function assistenteRouter({ auth, ask = null, aiOn = null }) {
  const r = express.Router();
  const cid = (req) => companyOf(req.user);
  const deps = async () => ({ ask: ask || (await import('../ai.js')).assistantChat, aiOn: aiOn || (await import('../ai.js')).aiEnabled });
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = Number(err.status) || (err.code ? 400 : 500);
      if (status >= 500 && err.code !== 'IA_FALHOU') console.error('Lion assistente:', err);
      res.status(status).json(status >= 500 && !err.code ? { error: 'Erro interno. Tente de novo.', code: 'ERRO_INTERNO' } : { error: err.message, code: err.code || null });
    }
  };
  // só pessoas logadas (o Lion não é usuário e não chama estas rotas)
  const pessoa = (req, res, next) => (req.user?.id ? next() : res.status(401).json({ error: 'Faça login.', code: 'SEM_LOGIN' }));
  r.get('/contexto', auth, pessoa, wrap(async (req) => contexto(cid(req), req.user, { modulo: req.query.modulo, aba: req.query.aba }, await deps())));
  r.get('/alertas', auth, pessoa, wrap((req) => ({ alertas: alertas(cid(req), req.user), gerado_em: now() })));
  r.post('/perguntar', auth, pessoa, wrap(async (req) => perguntar(cid(req), req.user, req.body || {}, await deps())));
  r.get('/historico', auth, pessoa, wrap((req) => historico(cid(req), req.user, { todos: req.query.todos === '1', limit: req.query.limit })));
  r.put('/config', auth, pessoa, wrap((req) => {
    if (req.user.role !== 'admin') throw fail('SEM_PERMISSAO', 'Só o administrador liga ou desliga o assistente.', 403);
    const ligado = !!req.body?.ligado;
    setCompanySetting(cid(req), 'lion_assistente', ligado ? '1' : '0');
    audit(cid(req), { type: 'user', id: req.user.id }, 'lion.assistente.config', 'company', cid(req), { ligado });
    return { ok: true, ligado };
  }));
  return r;
}
