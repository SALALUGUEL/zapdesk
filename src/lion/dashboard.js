// ---------------------------------------------------------------------------
// Painel executivo (Missão 003): números da empresa num período, com
// comparação com o período anterior de mesmo tamanho.
//
//  - Receita = pagamentos confirmados pelo gateway (status 'pago') e dinheiro
//    conciliado com nota (status 'conciliado'), pela data do pagamento.
//    Reembolsos aparecem à parte. Ticket médio só considera pedidos pagos.
//  - "Agora" = situação atual (não depende do período).
//  - Dias contados no horário de Cuiabá (UTC−4, sem horário de verão).
//  - Só leitura: o painel não altera nada.
//  - M07 (escopo por unidade): para o funcionário restrito às suas unidades, os
//    cartões que vêm de dados com unidade (frota e multas, OS, sinistros, combustível
//    e pedágio, entregas e retiradas, Financeiro, caixa, faturamento, RH, compras e
//    patrimônio) contam só as unidades dele, pelas mesmas funções de escopo de cada
//    módulo (src/core/escopo.js). Os demais (reservas e vendas, contratos, clientes,
//    site, conversas, tarefas por setor, licitações, jurídico, contabilidade, fiscal,
//    orçamento, precificação, compliance, integrações, qualidade, marketing e
//    documentos das empresas) não têm unidade e continuam somando a empresa.
//    Administrador e não restritos: escopo null, números exatamente iguais.
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { report } from '../reports.js';
import { STATUS } from './reservations.js';
import { TYPES as PORTAL_TYPES } from '../portal/store.js';
import { fleetSummary, today as fleetToday } from '../frota/store.js';
import { visibleVehicleIds } from '../core/escopo.js';
import { summary as govSummary } from '../licitacoes/store.js';
import { companySummary as taskSummary } from '../tarefas.js';
import { companySummary as empresasSummary } from '../empresas.js';
import { companySummary as faturamentoSummary } from '../faturamento.js';
import { summary as finSummary } from '../financeiro.js';
import { companySummary as caixaSummary } from '../caixa.js';
import { expiringSummary } from '../contracts/renovacao.js';
import { companySummary as osSummary } from '../frota/ordens.js';
import { companySummary as sinSummary, hasData as sinHasData } from '../frota/sinistros.js';
import { companySummary as comprasSummary, hasData as comprasHasData } from '../compras.js';
import { companySummary as rhSummary, hasData as rhHasData } from '../rh.js';
import { companySummary as juridicoSummary, hasData as juridicoHasData } from '../juridico.js';
import { companySummary as contabilSummary, hasData as contabilHasData } from '../contabilidade.js';
import { companySummary as fiscalSummary, hasData as fiscalHasData } from '../fiscal.js';
import { companySummary as clSummary, hasData as clHasData } from '../frota/combustivel.js';
import { companySummary as logSummary, hasData as logHasData } from '../frota/logistica.js';
import { companySummary as orcSummary, hasData as orcHasData } from '../orcamento.js';
import { companySummary as precoSummary, hasData as precoHasData } from '../precificacao.js';
import { companySummary as complianceSummary } from '../compliance.js';
import { companySummary as integracoesSummary, hasData as integracoesHasData } from '../integracoes.js';
import { companySummary as qualidadeSummary, hasData as qualidadeHasData } from '../qualidade.js';
import { companySummary as patrimonioSummary, hasData as patrimonioHasData } from '../patrimonio.js';
import { companySummary as marketingSummary, hasData as marketingHasData } from '../marketing.js';

const TZ = -4 * 3600;
const DAY = 86400;
export const PERIODS = { hoje: 'Hoje', '7d': 'Últimos 7 dias', '30d': 'Últimos 30 dias', mes: 'Este mês', mes_anterior: 'Mês passado', ano: 'Este ano', custom: 'Escolher datas' };

const localDayStart = (s) => Math.floor((s + TZ) / DAY) * DAY - TZ;
/** 'AAAA-MM-DD' no horário de Cuiabá → segundos (início do dia). */
const parseDay = (str) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(str || ''))) return null;
  const ms = Date.parse(`${str}T00:00:00-04:00`);
  return Number.isFinite(ms) ? ms / 1000 : null;
};
const localParts = (s) => { const d = new Date((s + TZ) * 1000); return { y: d.getUTCFullYear(), m: d.getUTCMonth() }; };
const monthStart = (y, m) => Date.UTC(y, m, 1) / 1000 - TZ;
const fmtDay = (s) => new Date((s + TZ) * 1000).toISOString().slice(0, 10);

/** Intervalo [from, to) do período e o período anterior de mesmo tamanho. */
export function periodRange({ period = '30d', from, to } = {}, nowS = Math.floor(Date.now() / 1000)) {
  const today = localDayStart(nowS);
  const tomorrow = today + DAY;
  const { y, m } = localParts(nowS);
  let a, b, label = PERIODS[period] || PERIODS['30d'];
  switch (period) {
    case 'hoje': a = today; b = tomorrow; break;
    case '7d': a = today - 6 * DAY; b = tomorrow; break;
    case 'mes': a = monthStart(y, m); b = tomorrow; break;
    case 'mes_anterior': a = monthStart(y, m - 1); b = monthStart(y, m); break;
    case 'ano': a = monthStart(y, 0); b = tomorrow; break;
    case 'custom': {
      const f = parseDay(from), t = parseDay(to);
      if (f == null || t == null || t < f) throw Object.assign(new Error('Escolha as duas datas (a final depois da inicial)'), { code: 'VALOR_INVALIDO' });
      if (t - f > 366 * DAY) throw Object.assign(new Error('Escolha no máximo 1 ano'), { code: 'VALOR_INVALIDO' });
      a = f; b = t + DAY; label = `${fmtDay(f).split('-').reverse().join('/')} a ${fmtDay(t).split('-').reverse().join('/')}`; break;
    }
    default: period = '30d'; a = today - 29 * DAY; b = tomorrow;
  }
  // período anterior: para "mês", o mês anterior inteiro até o mesmo dia; nos outros, a mesma duração logo antes
  let pa, pb;
  if (period === 'mes' || period === 'mes_anterior') {
    const ref = localParts(a);
    pa = monthStart(ref.y, ref.m - 1);
    pb = Math.min(pa + (b - a), a);
  } else if (period === 'ano') {
    pa = monthStart(y - 1, 0); pb = pa + (b - a);
  } else { pa = a - (b - a); pb = a; }
  return { period, label, from: a, to: b, prev_from: pa, prev_to: pb };
}

/** Indicadores principais de um intervalo (usados também para comparar e pelo Painel da diretoria, src/diretoria.js). */
export function headline(cid, from, to) {
  const p = { cid, from, to };
  const pedidos = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS valor,
      SUM(status = 'confirmada') AS confirmados
    FROM reservation_requests WHERE company_id = @cid AND created_at >= @from AND created_at < @to`).get(p);
  const aprov = db.prepare(`SELECT COUNT(*) AS n, AVG(approved_at - created_at) AS tempo
    FROM reservation_requests WHERE company_id = @cid AND approved_at >= @from AND approved_at < @to`).get(p);
  const pay = db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN status IN ('pago', 'conciliado') THEN amount_cents END), 0) AS receita,
      COALESCE(SUM(CASE WHEN status = 'pago' THEN amount_cents END), 0) AS receita_pedidos,
      COUNT(DISTINCT CASE WHEN status = 'pago' THEN request_id END) AS pagos,
      COALESCE(SUM(CASE WHEN status = 'reembolsado' THEN amount_cents END), 0) AS reembolsado
    FROM payments WHERE company_id = @cid AND paid_at >= @from AND paid_at < @to`).get(p);
  const perdidos = db.prepare(`SELECT COUNT(*) AS n FROM reservation_requests
    WHERE company_id = @cid AND status IN ('rejeitada','cancelada','expirada') AND updated_at >= @from AND updated_at < @to`).get(p).n;
  return {
    pedidos: pedidos.n,
    valor_cotado: pedidos.valor,
    aprovados: aprov.n,
    tempo_aprovacao: aprov.tempo == null ? null : Math.round(aprov.tempo),
    receita: pay.receita,
    pagos: pay.pagos,
    reembolsado: pay.reembolsado,
    ticket_medio: pay.pagos ? Math.round(pay.receita_pedidos / pay.pagos) : null,
    perdidos,
    // conversão: dos pedidos feitos no período, quantos já viraram reserva confirmada (paga)
    conversao: pedidos.n ? Math.round((pedidos.confirmados || 0) * 1000 / pedidos.n) / 10 : null,
  };
}

/**
 * opts.scope = escopo por unidade do usuário (unitScope; null = vê tudo) e opts.user_id = quem pede
 * (na logística o restrito também vê as entregas em que é o motorista). Sem scope, tudo igual a antes.
 */
export function dashboard(cid, opts = {}, nowS = Math.floor(Date.now() / 1000)) {
  const scope = Array.isArray(opts.scope) ? opts.scope : null;
  const r = periodRange(opts, nowS);
  const p = { cid, from: r.from, to: r.to };
  const atual = headline(cid, r.from, r.to);
  const anterior = headline(cid, r.prev_from, r.prev_to);

  const agora = {
    ...db.prepare(`SELECT
        SUM(status IN ('solicitada','em_analise','docs_pendentes','correcao')) AS aguardando_decisao,
        SUM(status = 'solicitada') AS aguardando_analise,
        SUM(status IN ('aprovada','aguardando_pagamento')) AS aguardando_pagamento_n,
        COALESCE(SUM(CASE WHEN status IN ('aprovada','aguardando_pagamento') THEN COALESCE(approved_total_cents, total_cents) END), 0) AS a_receber
      FROM reservation_requests WHERE company_id = ?`).get(cid),
    contratos_sem_aceite: db.prepare("SELECT COUNT(*) AS n FROM contracts WHERE company_id = ? AND status = 'emitido'").get(cid).n,
    docs_para_conferir: db.prepare("SELECT COUNT(*) AS n FROM customer_documents WHERE company_id = ? AND status IN ('recebido','em_validacao')").get(cid).n,
    pagamentos_a_conciliar: db.prepare("SELECT COUNT(*) AS n FROM payments WHERE company_id = ? AND status = 'pago_a_conciliar'").get(cid).n,
  };

  const origemNome = { atendente: 'Atendente', lion: 'Lion (IA)', site: 'Site' };
  const porOrigem = db.prepare(`SELECT origin, COUNT(*) AS pedidos, SUM(status = 'confirmada') AS confirmados, COALESCE(SUM(total_cents), 0) AS valor
    FROM reservation_requests WHERE company_id = @cid AND created_at >= @from AND created_at < @to GROUP BY origin ORDER BY pedidos DESC`).all(p)
    .map((x) => ({ ...x, nome: origemNome[x.origin] || x.origin }));

  const porCategoria = db.prepare(`SELECT COALESCE(c.name, 'Sem categoria') AS nome, COUNT(*) AS pedidos, SUM(r.status = 'confirmada') AS confirmados,
      COALESCE(SUM(CASE WHEN r.status = 'confirmada' THEN COALESCE(r.approved_total_cents, r.total_cents) END), 0) AS vendido
    FROM reservation_requests r LEFT JOIN vehicle_categories c ON c.id = r.category_id
    WHERE r.company_id = @cid AND r.created_at >= @from AND r.created_at < @to GROUP BY r.category_id ORDER BY pedidos DESC`).all(p);

  const topVeiculos = db.prepare(`SELECT m.brand || ' ' || m.model || COALESCE(' ' || NULLIF(m.version, ''), '') AS nome, COUNT(*) AS pedidos, SUM(r.status = 'confirmada') AS confirmados
    FROM reservation_requests r JOIN vehicle_models m ON m.id = r.model_id
    WHERE r.company_id = @cid AND r.created_at >= @from AND r.created_at < @to GROUP BY r.model_id ORDER BY pedidos DESC, confirmados DESC LIMIT 5`).all(p);

  const porStatus = db.prepare(`SELECT status, COUNT(*) AS n FROM reservation_requests
    WHERE company_id = @cid AND created_at >= @from AND created_at < @to GROUP BY status ORDER BY n DESC`).all(p)
    .map((x) => ({ ...x, nome: STATUS[x.status] || x.status }));

  // série: por dia (até 92 dias) ou por mês (sempre por mês em "este ano")
  const byMonth = r.period === 'ano' || r.to - r.from > 92 * DAY;
  const buckets = [];
  if (byMonth) {
    let { y, m } = localParts(r.from);
    for (let s = monthStart(y, m); s < r.to; s = monthStart(y, ++m)) buckets.push({ from: s, to: monthStart(y, m + 1), rotulo: fmtDay(s).slice(0, 7).split('-').reverse().join('/') });
  } else {
    for (let s = r.from; s < r.to; s += DAY) buckets.push({ from: s, to: s + DAY, rotulo: fmtDay(s).slice(5).split('-').reverse().join('/') });
  }
  const qPed = db.prepare('SELECT COUNT(*) AS n FROM reservation_requests WHERE company_id = @cid AND created_at >= @from AND created_at < @to');
  const qRec = db.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS v FROM payments WHERE company_id = @cid AND status IN ('pago', 'conciliado') AND paid_at >= @from AND paid_at < @to");
  const serie = buckets.map((b) => {
    const q = { cid, from: Math.max(b.from, r.from), to: Math.min(b.to, r.to) };
    return { rotulo: b.rotulo, pedidos: qPed.get(q).n, receita: qRec.get(q).v };
  });

  const contratos = db.prepare(`SELECT
      SUM(created_at >= @from AND created_at < @to) AS emitidos,
      SUM(accepted_at >= @from AND accepted_at < @to) AS aceitos,
      SUM(signed_at >= @from AND signed_at < @to) AS assinados,
      SUM(cancelled_at >= @from AND cancelled_at < @to) AS cancelados
    FROM contracts WHERE company_id = @cid`).get(p);

  const crm = {
    novos_clientes: db.prepare('SELECT COUNT(*) AS n FROM customers WHERE company_id = @cid AND anonymized_at IS NULL AND created_at >= @from AND created_at < @to').get(p).n,
    clientes: db.prepare('SELECT COUNT(*) AS n FROM customers WHERE company_id = ? AND anonymized_at IS NULL').get(cid).n,
    oportunidades_abertas: db.prepare("SELECT COUNT(*) AS n FROM opportunities WHERE company_id = ? AND stage NOT IN ('ganho','perdido')").get(cid).n,
  };

  // atendimento pelo WhatsApp: a base de conversas ainda é da empresa principal (1)
  let atendimento = null;
  if (cid === 1) {
    const rep = report({ from: r.from, to: r.to - 1 });
    atendimento = { ...rep.totals, agora: rep.agora };
  }

  const operacao = operation(cid, r, nowS, scope, opts.user_id || null);

  return {
    periodo: { ...r, por_mes: byMonth },
    atual, anterior, agora,
    por_origem: porOrigem, por_categoria: porCategoria, top_veiculos: topVeiculos, por_status: porStatus,
    serie, contratos: zeroNulls(contratos), crm, atendimento, operacao,
    // M07: etiqueta "suas unidades" no Painel do restrito (null = vê tudo)
    escopo: scope ? { restrito: true, unidades: scopeUnits(cid, scope) } : null,
    gerado_em: nowS,
  };
}

/** Nomes das unidades do escopo (para a etiqueta do Painel). */
function scopeUnits(cid, scope) {
  if (!scope.length) return [];
  return db.prepare(`SELECT id, name, code FROM units WHERE company_id = ? AND id IN (${scope.map(() => '?').join(',')}) ORDER BY name`).all(cid, ...scope);
}

/**
 * Entregas e retiradas do dia só do escopo (mesmas contas de companySummary em src/frota/logistica.js
 * e a mesma regra da lista: carro das unidades dele OU ele é o motorista). Só é usada para o restrito.
 */
function logisticsScoped(cid, scope, userId) {
  const day = fleetToday();
  const vis = visibleVehicleIds(cid, scope);
  const rows = db.prepare("SELECT kind, date, status, vehicle_id, driver_user_id FROM fleet_logistics WHERE company_id = ? AND (date = ? OR status IN ('agendada','em_rota'))").all(cid, day)
    .filter((x) => vis.has(x.vehicle_id) || (!!userId && x.driver_user_id === userId));
  const n = (fn) => rows.filter(fn).length;
  return {
    entregas_hoje: n((x) => x.kind === 'entrega' && x.date === day && x.status !== 'cancelada'),
    retiradas_hoje: n((x) => x.kind === 'retirada' && x.date === day && x.status !== 'cancelada'),
    concluidas_hoje: n((x) => x.date === day && x.status === 'concluida'),
    em_rota: n((x) => x.status === 'em_rota'),
    atrasadas: n((x) => ['agendada', 'em_rota'].includes(x.status) && x.date < day),
  };
}

/** Site (solicitações, pré-cadastros, acessos), fornecedores, manutenção e avaliação no Google. scope/userId: ver dashboard(). */
function operation(cid, r, nowS, scope = null, userId = null) {
  const p = { cid, from: r.from, to: r.to, now: nowS };
  const one = (sql, params = p) => db.prepare(sql).get(params) || {};
  const open = "('nova','em_andamento','aguardando_cliente')";
  const site = one(`SELECT
      SUM(created_at >= @from AND created_at < @to) AS novas,
      SUM(created_at >= @from AND created_at < @to AND audience = 'fornecedor') AS novas_fornecedor,
      SUM(closed_at >= @from AND closed_at < @to) AS encerradas,
      SUM(status IN ${open}) AS abertas,
      SUM(status = 'nova') AS sem_resposta,
      SUM(status IN ${open} AND due_at IS NOT NULL AND due_at < @now) AS atrasadas
    FROM portal_requests WHERE company_id = @cid`);
  const tipos = db.prepare(`SELECT type, COUNT(*) AS n FROM portal_requests WHERE company_id = @cid AND created_at >= @from AND created_at < @to
    GROUP BY type ORDER BY n DESC LIMIT 6`).all(p)
    .map((x) => ({ ...x, nome: PORTAL_TYPES[x.type]?.label || x.type }));
  const cad = one(`SELECT
      SUM(kind = 'precadastro' AND status = 'liberado' AND decided_at >= @from AND decided_at < @to AND audience = 'cliente') AS precad_clientes,
      SUM(kind = 'precadastro' AND status = 'liberado' AND decided_at >= @from AND decided_at < @to AND audience = 'fornecedor') AS precad_fornecedores,
      SUM(kind = 'acesso' AND status = 'pendente') AS acessos_pendentes,
      SUM(kind = 'acesso' AND status = 'liberado' AND decided_at >= @from AND decided_at < @to) AS acessos_liberados
    FROM portal_access_requests WHERE company_id = @cid`);
  const forn = one(`SELECT
      SUM(created_at >= @from AND created_at < @to) AS novos,
      SUM(status = 'em_analise') AS em_analise,
      SUM(status = 'aprovado') AS aprovados
    FROM suppliers WHERE company_id = @cid`);
  const logins = one(`SELECT COUNT(DISTINCT s.account_id) AS contas FROM portal_sessions s JOIN portal_accounts a ON a.id = s.account_id
    WHERE a.company_id = @cid AND s.created_at >= @from AND s.created_at < @to`);
  let manutencao = null, google = null, frota = null, licitacoes = null, financeiro = null, tarefas = null, empresas = null, faturamento = null, contratos_vencendo = null, caixa = null, ordens_servico = null, seguros = null, compras_estoque = null, rh = null, juridico = null, contabilidade = null, fiscal = null, combustivel_logistica = null, orcamento = null, precificacao = null, compliance = null, integracoes = null, qualidade = null, patrimonio = null, marketing = null;
  const hasTable = (n) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(n);
  if (cid === 1) {
    if (hasTable('maintenance_requests')) manutencao = one('SELECT COUNT(*) AS n FROM maintenance_requests WHERE created_at >= @from AND created_at < @to').n || 0;
    if (hasTable('google_review_invites')) google = { convites: db.prepare('SELECT COUNT(*) FROM google_review_invites WHERE sent_at >= ? AND sent_at < ?').pluck().get(r.from, r.to) };
  }
  if (hasTable('gov_bids') && (db.prepare('SELECT 1 FROM gov_bids WHERE company_id = ? LIMIT 1').get(cid) || db.prepare('SELECT 1 FROM gov_contracts WHERE company_id = ? LIMIT 1').get(cid) || db.prepare('SELECT 1 FROM gov_certificates WHERE company_id = ? LIMIT 1').get(cid))) licitacoes = govSummary(cid);
  if (hasTable('fin_entries') && db.prepare('SELECT 1 FROM fin_entries WHERE company_id = ? LIMIT 1').get(cid)) financeiro = finSummary(cid, { scope });
  if (hasTable('fleet_vehicles') && db.prepare('SELECT 1 FROM fleet_vehicles WHERE company_id = ? LIMIT 1').get(cid)) frota = fleetSummary(cid, scope);
  if (hasTable('tasks') && db.prepare('SELECT 1 FROM tasks WHERE company_id = ? LIMIT 1').get(cid)) tarefas = taskSummary(cid, r.from, r.to);
  if (hasTable('legal_entities') && db.prepare('SELECT 1 FROM legal_entities WHERE company_id = ? LIMIT 1').get(cid)) empresas = empresasSummary(cid);
  if (hasTable('invoices') && db.prepare('SELECT 1 FROM invoices WHERE company_id = ? LIMIT 1').get(cid)) faturamento = faturamentoSummary(cid, scope);
  // M08: saldo das contas e menor saldo projetado em 30 dias (só quem já cadastrou contas)
  if (hasTable('fin_accounts') && db.prepare('SELECT 1 FROM fin_accounts WHERE company_id = ? AND active = 1 LIMIT 1').get(cid)) caixa = caixaSummary(cid, scope);
  // M05: contratos ativos terminando em até 15 dias ou vencidos sem renovação (só quem já tem contratos)
  if (hasTable('contracts') && db.prepare("SELECT 1 FROM contracts WHERE company_id = ? LIMIT 1").get(cid)) contratos_vencendo = expiringSummary(cid);
  // M09: ordens de serviço de manutenção abertas e aguardando aprovação (só quem já abriu alguma OS)
  if (hasTable('fleet_work_orders') && db.prepare('SELECT 1 FROM fleet_work_orders WHERE company_id = ? LIMIT 1').get(cid)) ordens_servico = osSummary(cid, scope);
  // M10: sinistros abertos e apólices vencendo (só quem já cadastrou apólice ou sinistro)
  if (hasTable('fleet_claims') && sinHasData(cid)) seguros = sinSummary(cid, scope);
  // M11: itens abaixo do estoque mínimo e compras aguardando aprovação (só quem já cadastrou item ou compra)
  if (hasTable('stock_items') && comprasHasData(cid)) compras_estoque = comprasSummary(cid, scope);
  // M13: colaboradores ativos, documentos (CNH/ASO) vencendo e férias vencendo/vencidas (só quem já cadastrou colaborador)
  if (hasTable('hr_employees') && rhHasData(cid)) rh = rhSummary(cid, scope);
  // M14: processos ativos, prazos vencidos/vencendo em 7 dias e audiências da semana (só contadores)
  if (hasTable('legal_cases') && juridicoHasData(cid)) juridico = juridicoSummary(cid);
  // M15: rascunhos contábeis esperando revisão e último mês fechado (só quem já tem plano de contas)
  if (hasTable('acc_accounts') && contabilHasData(cid)) contabilidade = contabilSummary(cid);
  // M16: apurações fiscais estimadas a conferir e obrigações vencendo em 7 dias (só quem já carregou tabelas/obrigações)
  if (hasTable('fiscal_tables') && fiscalHasData(cid)) fiscal = fiscalSummary(cid);
  // M12: custo de combustível no mês, pedágios a repassar e entregas/retiradas de hoje (só quem já lançou algo)
  if (hasTable('fleet_fuelings') && (clHasData(cid) || logHasData(cid))) combustivel_logistica = { ...clSummary(cid, scope), ...(scope ? logisticsScoped(cid, scope, userId) : logSummary(cid)) };
  // M17: variação do mês contra o orçamento APROVADO do ano, regime de caixa (só quem já aprovou um orçamento)
  if (hasTable('budgets') && orcHasData(cid)) { const o = orcSummary(cid); if (o.tem_aprovado) orcamento = o; }
  // M18: sugestões de preço pendentes e categorias com diária abaixo do piso (só quem já configurou regras de precificação)
  if (hasTable('price_rules') && precoHasData(cid)) { try { precificacao = precoSummary(cid); } catch (err) { console.error('Painel: precificação:', err.message); } }
  // M20: riscos críticos/altos, revisões vencidas, incidentes abertos e % da equipe com verificação em duas etapas
  if (hasTable('compliance_risks')) { try { compliance = complianceSummary(cid); } catch (err) { console.error('Painel: compliance:', err.message); } }
  // M23: integrações com erro nas últimas 24 h (só depois do primeiro evento de integração registrado)
  if (hasTable('integration_logs') && integracoesHasData(cid)) { try { integracoes = integracoesSummary(cid); } catch (err) { console.error('Painel: integrações:', err.message); } }
  // M21: treinamentos externos vencendo em 30 dias/vencidos e não conformidades abertas/atrasadas (só quem já cadastrou algo na Qualidade)
  if (hasTable('qa_materials') && qualidadeHasData(cid)) { try { qualidade = qualidadeSummary(cid); } catch (err) { console.error('Painel: qualidade:', err.message); } }
  // Patrimônio: bens ativos, valor contábil, inventário e depreciação do mês anterior sem lançamento (só quem já cadastrou bens)
  if (hasTable('pat_assets') && patrimonioHasData(cid)) { try { patrimonio = patrimonioSummary(cid, scope); } catch (err) { console.error('Painel: patrimônio:', err.message); } }
  if (hasTable('mkt_campaigns') && marketingHasData(cid)) { try { marketing = marketingSummary(cid); } catch (err) { console.error('Painel: marketing:', err.message); } }
  return {
    site: zeroNulls(site), tipos, cadastros: zeroNulls(cad), fornecedores: zeroNulls(forn),
    contas_que_entraram: logins.contas || 0, manutencao, google, frota, licitacoes, financeiro, tarefas, empresas, faturamento, contratos_vencendo, caixa, ordens_servico, seguros, compras_estoque, rh, juridico, contabilidade, fiscal, combustivel_logistica, orcamento, precificacao, compliance, integracoes, qualidade, patrimonio, marketing,
  };
}

const zeroNulls = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v ?? 0]));

// 012: quem já aprova reservas passa a ver o painel executivo (o administrador já vê tudo)
migration('012_painel_executivo', (d) => {
  for (const u of d.prepare("SELECT id, permissions FROM users WHERE permissions LIKE '%reservas.aprovar%'").all()) {
    let list = [];
    try { list = JSON.parse(u.permissions || '[]'); } catch { list = []; }
    if (!list.includes('painel.ver')) d.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify([...list, 'painel.ver']), u.id);
  }
});
