import express from 'express';
import { db } from './db.js';
import { companyOf } from './core/tenancy.js';
import { can, PermissionError } from './core/permissions.js';
import { unitScope, isRestricted, userUnitIds } from './core/escopo.js';
import { atendimentoDaEmpresa } from './core/empresa-ativa.js';
import { guardaLicenciado } from './licenciamento-regras.js';
import { fleetSummary } from './frota/store.js';
import { summary as finSummary } from './financeiro.js';
import { companySummary as faturamentoSummary } from './faturamento.js';
import { companySummary as empresasSummary } from './empresas.js';
import { companySummary as rhSummary } from './rh.js';
import { summary as licitacoesSummary } from './licitacoes/store.js';
import { minhasDecisoes, resumo as govResumo, DEC_TIPOS } from './governanca.js';

// ---------------------------------------------------------------------------
// Frente 130 — PAINEL PRINCIPAL (tela inicial): GET /api/painel/resumo.
//
// Junta, para QUEM ESTÁ LOGADO, o que interessa ao abrir o sistema: saudação (pessoa, empresa ativa, unidades),
// faixa de indicadores, "Pendências e aprovações" e "Atalhos frequentes". Só leitura; nada é alterado.
//
//  - Não há regra nova: cada número vem da função que o próprio módulo já usa no seu resumo/painel
//    (fleetSummary, financeiro.summary, faturamento.companySummary, empresas/rh/licitações, governança
//    minhasDecisoes/resumo — que já incluem a fila das alçadas). As únicas consultas daqui são contagens diretas
//    e sem regra (reservas com retirada/devolução hoje; tarefas atribuídas a mim).
//  - Permissão: cada bloco só vem se a pessoa tem a permissão de VER daquele módulo (a mesma que o módulo exige).
//    Bloco que não pode ver simplesmente não vem (nem a chave). Sem bloco de dinheiro para quem não vê financeiro.
//  - Empresa: tudo por companyOf(req.user) — a empresa ATIVA da sessão (src/core/empresa-ativa.js).
//  - Unidade: quem é "restrito às suas unidades" recebe os números das suas unidades nos blocos que têm unidade
//    (frota, financeiro, faturamento, RH), pelo mesmo escopo dos módulos (src/core/escopo.js).
//  - Licenciado com módulos fora do plano bloqueados: o bloco do módulo fora do plano não vem (mesmo portão do servidor).
//  - Atendimento (conversas): só na empresa do atendimento. Os números vêm dos contadores que a tela já mostra
//    (fila e minhas), que respeitam os setores da pessoa — por isso aqui só vai o "lugar" do indicador.
//  - Só pessoas: o Lion (IA) e automações não usam o painel.
// Documentação: docs/PAINEL-PRINCIPAL.md
// ---------------------------------------------------------------------------

const H = 3600;
const now = () => Math.floor(Date.now() / 1000);
const hojeCuiaba = (t = now()) => new Date((t - 4 * H) * 1000).toISOString().slice(0, 10);
const inicioDoDia = (t = now()) => Math.floor((t - 4 * H) / 86400) * 86400 + 4 * H; // 00:00 em Cuiabá (UTC−4), em segundos
const hasTable = (n) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(n);

function human(actor) {
  if (actor?.type === 'lion') throw new PermissionError('O Lion (IA) não usa o painel principal: ele é só da equipe.');
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários usam o painel principal.');
  return actor.user;
}

/** Módulo fora do plano do licenciado (com o bloqueio ligado)? Mesmo portão das rotas (src/licenciamento-regras.js). */
const foraDoPlano = (user, rota) => guardaLicenciado(user, 'GET', rota)?.status === 403;

/** Executa um bloco sem derrubar o painel inteiro se um módulo falhar (o erro fica no log). */
function bloco(nome, fn) {
  try { return fn(); } catch (err) { console.error(`Painel principal (${nome}):`, err.message); return undefined; }
}

function saudacao(cid, u, t = now()) {
  const hora = new Date((t - 4 * H) * 1000).getUTCHours();
  const empresa = db.prepare('SELECT id, name FROM companies WHERE id = ?').get(cid) || { id: cid, name: `Empresa ${cid}` };
  const cnpj = hasTable('legal_entities')
    ? db.prepare('SELECT COALESCE(fantasia, razao) AS nome, cnpj FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, id LIMIT 1').get(cid) || null
    : null;
  const restrito = isRestricted(u.id, cid) && !(u.role === 'admin' || u.is_superadmin);
  const ids = hasTable('user_units') ? userUnitIds(u.id, cid) : [];
  const unidades = ids.length ? db.prepare(`SELECT id, name, code FROM units WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY name`).all(...ids) : [];
  return {
    texto: hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite',
    nome: String(u.name || '').split(' ')[0] || u.name || '',
    nome_completo: u.name || '',
    empresa: { id: empresa.id, nome: empresa.name },
    entidade: cnpj,
    unidades,
    restrito, // true: os números de frota, financeiro, faturamento e RH são só das unidades acima
    hoje: hojeCuiaba(t),
  };
}

/**
 * Resumo do painel principal para a pessoa. Lança PermissionError para o Lion/automação.
 * Devolve { saudacao, blocos, kpis, pendencias, atalhos, gerado_em }.
 */
export function resumoPainel(cid, actor, t = now()) {
  const u = human(actor);
  const pode = (p) => can(actor, p);
  const scope = unitScope(u, cid);
  const blocos = {};
  const kpis = [];
  const pendencias = [];
  const atalhos = [];
  const kpi = (k) => kpis.push(k);
  const pend = (p) => { if (p.n > 0 || p.n == null) pendencias.push(p); };

  // ---- atendimento (empresa do atendimento): números vêm dos contadores da tela
  const atendimento = u.atendimento !== false && atendimentoDaEmpresa(cid);
  if (atendimento) {
    blocos.atendimento = { contadores: ['fila', 'minhas'] };
    kpi({ id: 'fila', grupo: 'atendimento', rotulo: 'Conversas na fila', contador: 'fila', tipo: 'num', btn: '#tabs [data-filter="fila"]', icone: '📥' });
    kpi({ id: 'minhas', grupo: 'atendimento', rotulo: 'Minhas conversas', contador: 'minhas', tipo: 'num', btn: '#tabs [data-filter="minhas"]', icone: '🙋' });
  }

  // ---- reservas do dia (pedidos aprovados/confirmados com retirada ou devolução hoje)
  if (pode('reservas.ver') && !foraDoPlano(u, '/api/lion/reservations') && hasTable('reservation_requests')) {
    const r = bloco('reservas', () => {
      const a = inicioDoDia(t), b = a + 86400;
      const ativos = "status IN ('aprovada','aguardando_pagamento','confirmada')";
      const q = (col) => db.prepare(`SELECT COUNT(*) FROM reservation_requests WHERE company_id = ? AND ${ativos} AND ${col} >= ? AND ${col} < ?`).pluck().get(cid, a, b);
      const out = { retiradas_hoje: q('start_at'), devolucoes_hoje: q('end_at') };
      if (pode('reservas.aprovar')) out.aguardando_decisao = db.prepare("SELECT COUNT(*) FROM reservation_requests WHERE company_id = ? AND status IN ('solicitada','em_analise','docs_pendentes','correcao')").pluck().get(cid);
      return out;
    });
    if (r) {
      blocos.reservas = r;
      kpi({ id: 'retiradas_hoje', grupo: 'reservas', rotulo: 'Retiradas hoje', valor: r.retiradas_hoje, tipo: 'num', btn: '#btnCom', aba: '#comTabs [data-cpane="comList"]', icone: '🔑' });
      kpi({ id: 'devolucoes_hoje', grupo: 'reservas', rotulo: 'Devoluções hoje', valor: r.devolucoes_hoje, tipo: 'num', btn: '#btnCom', aba: '#comTabs [data-cpane="comList"]', icone: '↩️' });
    }
  }

  // ---- frota (escopo de unidade)
  if (pode('frota.ver') && !foraDoPlano(u, '/api/frota') && hasTable('fleet_vehicles')) {
    const f = bloco('frota', () => fleetSummary(cid, scope));
    if (f) {
      blocos.frota = { total: f.total, disponivel: f.disponivel, locado: f.locado, manutencao: f.manutencao, reservado: f.reservado, devolucoes_atrasadas: f.devolucoes_atrasadas, documentos: f.documentos, pendencias: f.pendencias };
      kpi({ id: 'frota_disponivel', grupo: 'frota', rotulo: 'Carros disponíveis', valor: f.disponivel, tipo: 'num', detalhe: `${f.total} na frota`, btn: '#btnFrota', aba: '#frotaTabs [data-fpane="frList"]', icone: '🚗' });
      kpi({ id: 'frota_locado', grupo: 'frota', rotulo: 'Locados', valor: f.locado, tipo: 'num', btn: '#btnFrota', aba: '#frotaTabs [data-fpane="frList"]', icone: '🛣️' });
      kpi({ id: 'frota_manutencao', grupo: 'frota', rotulo: 'Em manutenção', valor: f.manutencao, tipo: 'num', nivel: f.manutencao ? 'warn' : null, btn: '#btnFrota', aba: '#frotaTabs [data-fpane="frList"]', icone: '🔧' });
      pend({ id: 'frota_devolucoes', icone: '⏰', titulo: 'Devoluções atrasadas', detalhe: 'Carros que passaram da devolução prevista', n: f.devolucoes_atrasadas, nivel: 'danger', btn: '#btnFrota', aba: '#frotaTabs [data-fpane="frPend"]' });
      pend({ id: 'frota_documentos', icone: '📄', titulo: 'Documentos de veículos a vencer', detalhe: 'IPVA, licenciamento, seguro e documentos', n: f.documentos, nivel: 'warn', btn: '#btnFrota', aba: '#frotaTabs [data-fpane="frPend"]' });
    }
  }

  // ---- financeiro (escopo de unidade)
  if (pode('financeiro.ver') && !foraDoPlano(u, '/api/financeiro') && hasTable('fin_entries')) {
    const s = bloco('financeiro', () => finSummary(cid, { scope }));
    if (s) {
      blocos.financeiro = { receber_vencido: s.receber_vencido, receber_vencido_cents: s.receber_vencido_cents, a_receber_cents: s.a_receber_cents, recebido_mes_cents: s.recebido_mes_cents, pagar_vencido: s.pagar_vencido, pagar_vencido_cents: s.pagar_vencido_cents };
      kpi({ id: 'receber_vencido', grupo: 'financeiro', rotulo: 'A receber vencido', valor: s.receber_vencido_cents, tipo: 'money', detalhe: `${s.receber_vencido} lançamento(s)`, nivel: s.receber_vencido ? 'danger' : null, btn: '#btnFin', aba: '#finTabs [data-fpane="finList"]', icone: '⚠️' });
      kpi({ id: 'recebido_mes', grupo: 'financeiro', rotulo: 'Recebido no mês', valor: s.recebido_mes_cents, tipo: 'money', detalhe_prefixo: 'em aberto: ', detalhe_money: s.a_receber_cents, btn: '#btnFin', aba: '#finTabs [data-fpane="finList"]', icone: '💰' });
      pend({ id: 'pagar_vencido', icone: '💸', titulo: 'Contas a pagar vencidas', detalhe: 'Pagamentos a fornecedores em atraso', n: s.pagar_vencido, valor_cents: s.pagar_vencido_cents, nivel: 'danger', btn: '#btnFin', aba: '#finTabs [data-fpane="finList"]' });
    }
  }

  // ---- faturamento (escopo de unidade)
  if (pode('faturamento.ver') && !foraDoPlano(u, '/api/faturamento') && hasTable('invoices')) {
    const s = bloco('faturamento', () => faturamentoSummary(cid, scope));
    if (s) {
      blocos.faturamento = { emitido_mes: s.emitido_mes, emitido_mes_cents: s.emitido_mes_cents, vencidas: s.vencidas, vencidas_cents: s.vencidas_cents };
      kpi({ id: 'faturas_mes', grupo: 'faturamento', rotulo: 'Faturas emitidas no mês', valor: s.emitido_mes, tipo: 'num', detalhe_prefixo: 'total ', detalhe_money: s.emitido_mes_cents, btn: '#btnFat', aba: '#ftTabs [data-ftpane="ftList"]', icone: '🧾' });
      pend({ id: 'faturas_vencidas', icone: '🧾', titulo: 'Faturas vencidas', detalhe: 'Faturas emitidas com vencimento passado', n: s.vencidas, valor_cents: s.vencidas_cents, nivel: 'danger', btn: '#btnFat', aba: '#ftTabs [data-ftpane="ftList"]' });
    }
  }

  // ---- minhas tarefas (todas as pessoas; só as atribuídas a mim)
  if (!foraDoPlano(u, '/api/tarefas') && hasTable('tasks')) {
    const s = bloco('tarefas', () => {
      const open = "status IN ('aberta','andamento','aguardando')";
      return {
        abertas: db.prepare(`SELECT COUNT(*) FROM tasks WHERE company_id = ? AND assignee_id = ? AND ${open}`).pluck().get(cid, u.id),
        atrasadas: db.prepare(`SELECT COUNT(*) FROM tasks WHERE company_id = ? AND assignee_id = ? AND ${open} AND due_date IS NOT NULL AND due_date < ?`).pluck().get(cid, u.id, hojeCuiaba(t)),
      };
    });
    if (s) {
      blocos.tarefas = s;
      kpi({ id: 'tarefas_atrasadas', grupo: 'tarefas', rotulo: 'Minhas tarefas atrasadas', valor: s.atrasadas, tipo: 'num', detalhe: `${s.abertas} em aberto`, nivel: s.atrasadas ? 'danger' : null, btn: '#btnTask', icone: '✅' });
      pend({ id: 'tarefas_atrasadas', icone: '✅', titulo: 'Minhas tarefas atrasadas', detalhe: 'Tarefas atribuídas a você com prazo vencido', n: s.atrasadas, nivel: 'danger', btn: '#btnTask' });
    }
  }

  // ---- aprovações aguardando por mim (fila única da governança: inclui as alçadas) e governança pessoal
  const dec = bloco('aprovações', () => minhasDecisoes(cid, actor)) || [];
  const gov = bloco('governança', () => govResumo(cid, actor)) || {};
  blocos.aprovacoes = { total: dec.length, estouradas: dec.filter((d) => d.sla_status === 'estourado').length };
  // o indicador só aparece para quem decide algo em algum módulo (ou tem algo esperando por ele)
  const decide = Object.values(DEC_TIPOS).some((T) => (Array.isArray(T.perm) ? T.perm : [T.perm]).some(pode));
  if (decide || dec.length) kpi({ id: 'aprovacoes', grupo: 'aprovacoes', rotulo: 'Aprovações aguardando você', valor: dec.length, tipo: 'num', detalhe: blocos.aprovacoes.estouradas ? `${blocos.aprovacoes.estouradas} fora do prazo` : null, nivel: blocos.aprovacoes.estouradas ? 'danger' : dec.length ? 'warn' : null, btn: '#btnGov', icone: '🗳️' });
  const MAX_DEC = 6;
  for (const d of dec.slice(0, MAX_DEC)) {
    pendencias.push({ id: `dec:${d.tipo}:${d.ref_id}`, icone: '🗳️', titulo: d.label, detalhe: `${d.tipo_label} · ${d.onde}`, valor_cents: d.valor_cents, nivel: d.sla_status === 'estourado' ? 'danger' : d.sla_status === 'vencendo' ? 'warn' : 'info', btn: d.btn, aprovacao: true, voce_pediu: !!d.voce_pediu });
  }
  if (dec.length > MAX_DEC) pendencias.push({ id: 'dec:mais', icone: '🗳️', titulo: `Mais ${dec.length - MAX_DEC} aprovação(ões)`, detalhe: 'Veja todas na Governança › Decisões', n: dec.length - MAX_DEC, nivel: 'info', btn: '#btnGov' });
  pend({ id: 'gov_atas', icone: '📝', titulo: 'Atas para dar ciência', detalhe: 'Reuniões de que você participou', n: gov.atas_para_ciencia || 0, nivel: 'warn', btn: '#btnGov' });
  pend({ id: 'gov_acoes', icone: '📌', titulo: 'Minhas ações atrasadas (5W2H)', detalhe: 'Plano de ação da governança', n: gov.minhas_acoes_atrasadas || 0, nivel: 'danger', btn: '#btnGov' });
  if (gov.obrigacoes_vencidas != null) pend({ id: 'gov_obrigacoes', icone: '🏛️', titulo: 'Obrigações societárias vencidas', detalhe: 'Governança › Obrigações', n: gov.obrigacoes_vencidas, nivel: 'danger', btn: '#btnGov' });

  // ---- documentos e certidões a vencer (cada fonte com a sua permissão)
  const docs = {};
  if (pode('empresas.gerenciar') && hasTable('legal_entities')) {
    const s = bloco('empresas', () => empresasSummary(cid));
    if (s) { docs.empresas = { vencendo: s.documentos_vencendo, vencidos: s.documentos_vencidos }; pend({ id: 'docs_empresas', icone: '🏢', titulo: 'Documentos das empresas a vencer', detalhe: s.documentos_vencidos ? `${s.documentos_vencidos} já vencido(s)` : 'Alvarás, contratos sociais e licenças', n: s.documentos_vencendo, nivel: s.documentos_vencidos ? 'danger' : 'warn', btn: '#btnAdmin', aba: '#adminTabs [data-pane="paneEmpresas"]' }); }
  }
  if (pode('licitacoes.ver') && !foraDoPlano(u, '/api/licitacoes') && hasTable('gov_certificates')) {
    const s = bloco('licitações', () => licitacoesSummary(cid));
    if (s) { docs.certidoes = { vencendo: s.certidoes_vencendo }; pend({ id: 'docs_certidoes', icone: '🗂️', titulo: 'Certidões a vencer', detalhe: 'Licitações › Certidões', n: s.certidoes_vencendo, nivel: 'warn', btn: '#btnLic', aba: '#lcTabs [data-lpane="lcCerts"]' }); }
  }
  if (pode('rh.ver') && !foraDoPlano(u, '/api/rh') && hasTable('hr_employees')) {
    const s = bloco('rh', () => rhSummary(cid, scope));
    if (s) { docs.rh = { vencendo: s.documentos_vencendo, vencidos: s.documentos_vencidos }; pend({ id: 'docs_rh', icone: '🪪', titulo: 'Documentos da equipe a vencer', detalhe: s.documentos_vencidos ? `${s.documentos_vencidos} já vencido(s) (CNH, ASO…)` : 'CNH, ASO e outros', n: s.documentos_vencendo, nivel: s.documentos_vencidos ? 'danger' : 'warn', btn: '#btnRh', aba: '#rhTabs [data-rhpane="rhDocs"]' }); }
  }
  if (blocos.frota) docs.frota = { vencendo: blocos.frota.documentos };
  if (Object.keys(docs).length) {
    const total = Object.values(docs).reduce((s, d) => s + (d.vencendo || 0), 0);
    blocos.documentos = { ...docs, total };
    kpi({ id: 'documentos', grupo: 'documentos', rotulo: 'Documentos a vencer', valor: total, tipo: 'num', nivel: total ? 'warn' : null, alvo: 'pendencias', icone: '📄' });
  }

  // ---- atalhos frequentes (conforme permissão; a tela ainda esconde os do módulo que estiver escondido)
  const at = (a) => atalhos.push(a);
  if (atendimento) at({ id: 'nova_conversa', icone: '💬', rotulo: 'Nova conversa', btn: '#btnNew' });
  if (pode('reservas.criar') && !foraDoPlano(u, '/api/lion/quote')) at({ id: 'nova_reserva', icone: '🦁', rotulo: 'Nova cotação / reserva', btn: '#btnCom', aba: '#comTabs [data-cpane="comQuote"]' });
  if (pode('crm.editar') && !foraDoPlano(u, '/api/crm')) at({ id: 'novo_cliente', icone: '👤', rotulo: 'Novo cliente', btn: '#btnCrm', aba: '#crmTabs [data-rpane="crmList"]', acao: '#crmNew' });
  if (pode('financeiro.editar') && !foraDoPlano(u, '/api/financeiro')) at({ id: 'novo_lancamento', icone: '📒', rotulo: 'Novo lançamento', btn: '#btnFin', aba: '#finTabs [data-fpane="finList"]', acao: '#finNew' });
  if (pode('faturamento.emitir') && !foraDoPlano(u, '/api/faturamento')) at({ id: 'nova_fatura', icone: '🧾', rotulo: 'Nova fatura', btn: '#btnFat', aba: '#ftTabs [data-ftpane="ftList"]', acao: '#ftNew' });
  if (!foraDoPlano(u, '/api/tarefas')) at({ id: 'nova_tarefa', icone: '✅', rotulo: 'Nova tarefa', btn: '#btnTask', acao: '#tkNew' });
  if (pode('frota.editar') && !foraDoPlano(u, '/api/frota')) at({ id: 'novo_veiculo', icone: '🚗', rotulo: 'Cadastrar veículo', btn: '#btnFrota', aba: '#frotaTabs [data-fpane="frList"]', acao: '#frNew' });
  if (pode('solicitacoes.ver') && !foraDoPlano(u, '/api/portal')) at({ id: 'solicitacoes', icone: '📥', rotulo: 'Solicitações do site', btn: '#btnPortal' });

  // pendências mais graves primeiro (aprovações mantêm a ordem do SLA)
  const ord = { danger: 0, warn: 1, info: 2 };
  pendencias.sort((a, b) => (ord[a.nivel] ?? 3) - (ord[b.nivel] ?? 3));

  return { saudacao: saudacao(cid, u, t), blocos, kpis, pendencias, atalhos, gerado_em: t };
}

// ---------- rotas (/api/painel) ----------
export function painelRouter({ auth }) {
  const r = express.Router();
  r.get('/resumo', auth, (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json(resumoPainel(companyOf(req.user), { type: 'user', user: req.user }));
    } catch (err) {
      const status = err.status || 500;
      if (status >= 500) console.error('Painel principal:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  });
  return r;
}
