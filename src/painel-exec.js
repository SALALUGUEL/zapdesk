import express from 'express';
import { EventEmitter } from 'node:events';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { companyOf, audit } from './core/tenancy.js';
import { can, PermissionError, requirePerm } from './core/permissions.js';
import { unitScope, isRestricted, userUnitIds, selectableUnits } from './core/escopo.js';
import { regionalDaConsulta, escopoNaRegional } from './regional-193.js'; // 193 (P-183a): filtro por regional no painel principal
import { atendimentoDaEmpresa } from './core/empresa-ativa.js';
import { nomeDeTela } from './core/email-empresa-203.js'; // 205 (P-204b): nunca o nome técnico "Empresa principal" na tela
import { guardaLicenciado } from './licenciamento-regras.js';
import { fleetSummary } from './frota/store.js';
import { summary as finSummary, ENTRY_UNIT_SQL } from './financeiro.js';
import { companySummary as faturamentoSummary, INVOICE_UNIT_SQL } from './faturamento.js';
import { companySummary as empresasSummary } from './empresas.js';
import { companySummary as rhSummary } from './rh.js';
import { summary as licitacoesSummary } from './licitacoes/store.js';
import { minhasDecisoes, resumo as govResumo, DEC_TIPOS } from './governanca.js';
import { listDocuments as gedDocumentos } from './ged/store.js';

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
//
// Frente 142 (rodada 2): personalização por pessoa (indicadores e atalhos: quais e em que ordem — migração 142,
// tabela painel_prefs, com "restaurar padrão"), comparação com o período anterior e série curta nos indicadores que
// têm histórico gravado (retiradas/devoluções por dia, recebido e faturas por mês), agenda do dia detalhada
// (cliente, placa, hora e unidade), filtro por unidade para quem tem mais de uma, vencimentos do SAL DOCS (ged.ver)
// em "Documentos a vencer", tempo real por socket (aviso "algo mudou" — sem dados; a tela busca de novo e o servidor
// aplica as permissões) e rótulos legíveis para a tela da conferência de integridade (seguranca.ver).
// Documentação: docs/PAINEL-PRINCIPAL.md
// ---------------------------------------------------------------------------

// 142: preferências do painel por pessoa e empresa (só acrescenta a tabela; nada é apagado).
migration('142_painel_preferencias', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS painel_prefs (
    user_id INTEGER NOT NULL,
    company_id INTEGER NOT NULL,
    prefs_json TEXT NOT NULL DEFAULT '{}',   -- { kpis: { ordem: [], ocultos: [] }, atalhos: { ordem: [], ocultos: [] }, unidade: id|null }
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, company_id)
  )`);
});

const H = 3600;
const now = () => Math.floor(Date.now() / 1000);
const hojeCuiaba = (t = now()) => new Date((t - 4 * H) * 1000).toISOString().slice(0, 10);
const inicioDoDia = (t = now()) => Math.floor((t - 4 * H) / 86400) * 86400 + 4 * H; // 00:00 em Cuiabá (UTC−4), em segundos
const hasTable = (n) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(n);
const hasCol = (t, c) => { try { return db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c); } catch { return false; } };
const isoDia = (t) => new Date((t - 4 * H) * 1000).toISOString().slice(0, 10);
const horaCuiaba = (t) => (t ? new Date((t - 4 * H) * 1000).toISOString().slice(11, 16) : null);
const mesesAte = (mes, n) => { // ['AAAA-MM', ...] terminando em `mes`
  const [y, m] = mes.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => { const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1)); return d.toISOString().slice(0, 7); });
};
/** Mesmo dia do mês anterior (limitado ao último dia daquele mês): base da comparação "mês até hoje". */
const mesmoDiaMesAnterior = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  const ult = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
  return `${new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7)}-${String(Math.min(d, ult)).padStart(2, '0')}`;
};
const ROT_MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const rotMes = (ym) => `${ROT_MES[Number(ym.slice(5, 7)) - 1]}/${ym.slice(2, 4)}`;
const rotDia = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

// ---------- 142: preferências (quais indicadores/atalhos e em que ordem) ----------
// Todos os ids possíveis (a pessoa só vê os que a permissão já libera; ids desconhecidos são recusados).
export const KPI_IDS = ['fila', 'minhas', 'retiradas_hoje', 'devolucoes_hoje', 'frota_disponivel', 'frota_locado', 'frota_manutencao', 'receber_vencido', 'recebido_mes', 'faturas_mes', 'tarefas_atrasadas', 'aprovacoes', 'documentos'];
export const ATALHO_IDS = ['nova_conversa', 'nova_reserva', 'novo_cliente', 'novo_lancamento', 'nova_fatura', 'nova_tarefa', 'novo_veiculo', 'solicitacoes'];
// 166: blocos do topo da tela inicial (busca/ajuda e atalho do e-mail) — visíveis por padrão, escondíveis no ⚙️ Personalizar
export const BLOCO_IDS = ['busca', 'email'];
const prefsErr = (msg, status = 400, code = 'PREFERENCIA_INVALIDA') => Object.assign(new Error(msg), { status, code });

function lerPrefs(uid, cid) {
  if (!hasTable('painel_prefs')) return {};
  const raw = db.prepare('SELECT prefs_json FROM painel_prefs WHERE user_id = ? AND company_id = ?').pluck().get(uid, cid);
  try { const p = JSON.parse(raw || '{}'); return p && typeof p === 'object' ? p : {}; } catch { return {}; }
}
function gravarPrefs(uid, cid, prefs) {
  db.prepare(`INSERT INTO painel_prefs (user_id, company_id, prefs_json, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (user_id, company_id) DO UPDATE SET prefs_json = excluded.prefs_json, updated_at = excluded.updated_at`).run(uid, cid, JSON.stringify(prefs), now());
}
/** Valida { ordem: [ids], ocultos: [ids] } contra os ids conhecidos (sem repetição, no máximo a lista inteira). */
function listaValida(v, ids, nome) {
  if (v == null) return undefined;
  if (typeof v !== 'object' || Array.isArray(v)) throw prefsErr(`${nome}: formato inválido`);
  const out = {};
  for (const k of ['ordem', 'ocultos']) {
    const a = v[k] == null ? [] : v[k];
    if (!Array.isArray(a) || a.length > ids.length) throw prefsErr(`${nome}: lista "${k}" inválida`);
    const set = new Set();
    for (const x of a) {
      if (typeof x !== 'string' || !ids.includes(x)) throw prefsErr(`${nome}: item desconhecido (${String(x).slice(0, 40)})`);
      set.add(x);
    }
    out[k] = [...set];
  }
  return out;
}
/** Aplica ordem/ocultos: devolve os visíveis (na ordem escolhida) e o catálogo para a tela de personalizar. */
function aplicarPrefs(lista, pref) {
  const ordem = Array.isArray(pref?.ordem) ? pref.ordem : [];
  const ocultos = new Set(Array.isArray(pref?.ocultos) ? pref.ocultos : []);
  const pos = new Map(lista.map((x, i) => [x.id, ordem.includes(x.id) ? ordem.indexOf(x.id) : ordem.length + i]));
  const todos = [...lista].sort((a, b) => pos.get(a.id) - pos.get(b.id));
  return {
    visiveis: todos.filter((x) => !ocultos.has(x.id)),
    catalogo: todos.map((x) => ({ id: x.id, rotulo: x.rotulo, icone: x.icone || null, visivel: !ocultos.has(x.id) })),
  };
}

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
    empresa: { id: empresa.id, nome: nomeDeTela(empresa.id, empresa.name) }, // 205 (P-204b)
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
export function resumoPainel(cid, actor, t = now(), opts = {}) {
  const u = human(actor);
  const pode = (p) => can(actor, p);
  // 142: filtro por unidade. Opções = as unidades que a pessoa pode escolher (as dela, se restrita; senão todas as ativas).
  // `opts.unidade` (da tela) vale na hora; sem ele, a última unidade salva nas preferências (se ainda for válida).
  const prefs = opts.prefs || lerPrefs(u.id, cid);
  const opcoesUnidade = hasTable('units') ? selectableUnits(cid, actor) : [];
  let unidade = null;
  if (opts.unidade != null && opts.unidade !== '' && opts.unidade !== 'todas') {
    unidade = opcoesUnidade.find((x) => x.id === Number(opts.unidade)) || null;
    if (!unidade) throw Object.assign(new Error('Unidade não encontrada (ou fora das suas unidades)'), { status: 404, code: 'UNIDADE_FORA' });
  } else if (opts.unidade == null && prefs.unidade != null) {
    unidade = opcoesUnidade.find((x) => x.id === Number(prefs.unidade)) || null;
  }
  // com uma unidade só não há filtro: a unidade salva não restringe nada (registros sem unidade continuam aparecendo)
  if (opcoesUnidade.length < 2 && (opts.unidade == null || opts.unidade === '')) unidade = null;
  // 193 (P-183a): regional (padrão: todas). O escopo dos blocos com unidade vira "o que a pessoa já vê ∩ unidades da regional":
  // nunca amplia (restrito continua só nas suas unidades) e registro sem unidade fica de fora enquanto o filtro está ligado.
  const regional = regionalDaConsulta(cid, opts.regional);
  const scope = escopoNaRegional(unidade ? [unidade.id] : unitScope(u, cid), regional);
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
  // 142: unidade do pedido pela mesma regra da 138 (src/core/escopo.js): a informada ou, sem ela, a de retirada.
  //   Restrito sem filtro: as suas unidades + pedidos ainda sem unidade (como na lista de pedidos). Com filtro: só a unidade.
  if (pode('reservas.ver') && !foraDoPlano(u, '/api/lion/reservations') && hasTable('reservation_requests')) {
    const r = bloco('reservas', () => {
      const a = inicioDoDia(t), b = a + 86400;
      const ativos = "r.status IN ('aprovada','aguardando_pagamento','confirmada')";
      const uc = unidadeDoPedido(scope, !!unidade || !!regional); // 193: com regional, pedido sem unidade fica de fora
      const q = (col, de, ate) => db.prepare(`SELECT COUNT(*) FROM reservation_requests r WHERE r.company_id = ? AND ${ativos} AND r.${col} >= ? AND r.${col} < ?${uc.sql}`).pluck().get(cid, de, ate, ...uc.args);
      const out = { retiradas_hoje: q('start_at', a, b), devolucoes_hoje: q('end_at', a, b) };
      if (pode('reservas.aprovar')) out.aguardando_decisao = db.prepare(`SELECT COUNT(*) FROM reservation_requests r WHERE r.company_id = ? AND r.status IN ('solicitada','em_analise','docs_pendentes','correcao')${uc.sql}`).pluck().get(cid, ...uc.args);
      // série dos últimos 7 dias e o mesmo dia da semana passada (contagens diretas, mesma regra do número de hoje)
      const dias = Array.from({ length: 7 }, (_, i) => a - (6 - i) * 86400);
      const serie = (col) => dias.map((d) => q(col, d, d + 86400));
      out.tendencia = {
        rotulos: dias.map((d) => rotDia(isoDia(d + 12 * H))),
        retiradas: serie('start_at'), devolucoes: serie('end_at'),
        retiradas_semana_passada: q('start_at', a - 7 * 86400, b - 7 * 86400), devolucoes_semana_passada: q('end_at', a - 7 * 86400, b - 7 * 86400),
      };
      out.agenda = agendaDoDia(cid, a, b, ativos, uc);
      return out;
    });
    if (r) {
      const tend = r.tendencia; delete r.tendencia;
      blocos.reservas = r;
      const tr = (k, ant) => ({ rotulos: tend.rotulos, serie: tend[k], anterior: tend[ant], rotulo_anterior: 'mesmo dia da semana passada', rotulo_curto: 'sem. passada', formato: 'int', periodo: 'últimos 7 dias', sentido: 'neutro' });
      kpi({ id: 'retiradas_hoje', grupo: 'reservas', rotulo: 'Retiradas hoje', valor: r.retiradas_hoje, tipo: 'num', btn: '#btnCom', aba: '#comTabs [data-cpane="comList"]', icone: '🔑', tendencia: tr('retiradas', 'retiradas_semana_passada') });
      kpi({ id: 'devolucoes_hoje', grupo: 'reservas', rotulo: 'Devoluções hoje', valor: r.devolucoes_hoje, tipo: 'num', btn: '#btnCom', aba: '#comTabs [data-cpane="comList"]', icone: '↩️', tendencia: tr('devolucoes', 'devolucoes_semana_passada') });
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
      const tend = bloco('financeiro (tendência)', () => tendenciaRecebido(cid, scope, t));
      kpi({ id: 'recebido_mes', grupo: 'financeiro', rotulo: 'Recebido no mês', valor: s.recebido_mes_cents, tipo: 'money', detalhe_prefixo: 'em aberto: ', detalhe_money: s.a_receber_cents, btn: '#btnFin', aba: '#finTabs [data-fpane="finList"]', icone: '💰', ...(tend ? { tendencia: tend } : {}) });
      pend({ id: 'pagar_vencido', icone: '💸', titulo: 'Contas a pagar vencidas', detalhe: 'Pagamentos a fornecedores em atraso', n: s.pagar_vencido, valor_cents: s.pagar_vencido_cents, nivel: 'danger', btn: '#btnFin', aba: '#finTabs [data-fpane="finList"]' });
    }
  }

  // ---- faturamento (escopo de unidade)
  if (pode('faturamento.ver') && !foraDoPlano(u, '/api/faturamento') && hasTable('invoices')) {
    const s = bloco('faturamento', () => faturamentoSummary(cid, scope));
    if (s) {
      blocos.faturamento = { emitido_mes: s.emitido_mes, emitido_mes_cents: s.emitido_mes_cents, vencidas: s.vencidas, vencidas_cents: s.vencidas_cents };
      const tend = bloco('faturamento (tendência)', () => tendenciaFaturas(cid, scope, t));
      kpi({ id: 'faturas_mes', grupo: 'faturamento', rotulo: 'Faturas emitidas no mês', valor: s.emitido_mes, tipo: 'num', detalhe_prefixo: 'total ', detalhe_money: s.emitido_mes_cents, btn: '#btnFat', aba: '#ftTabs [data-ftpane="ftList"]', icone: '🧾', ...(tend ? { tendencia: tend } : {}) });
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
  // 142: SAL DOCS (repositório central) — mesma lista da aba ⏰ Vencimentos, com a confidencialidade de cada documento
  if ((pode('ged.ver') || pode('ged.gerenciar')) && hasTable('ged_documents')) {
    const s = bloco('ged', () => {
      const l = gedDocumentos(cid, actor, { vencimento: 'alerta' });
      return { vencendo: l.length, vencidos: l.filter((x) => x.expiry === 'vencido').length };
    });
    if (s) { docs.ged = s; pend({ id: 'docs_ged', icone: '🗂️', titulo: 'Documentos da empresa a vencer', detalhe: s.vencidos ? `${s.vencidos} já vencido(s) · SAL DOCS` : 'Contratos, licenças, apólices e laudos (SAL DOCS)', n: s.vencendo, nivel: s.vencidos ? 'danger' : 'warn', btn: '#btnGed', aba: '#gedTabs [data-gedpane="gedVenc"]' }); }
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

  // 142: personalização da pessoa (quais e em que ordem). O que a permissão não libera nunca entra, nem no catálogo.
  const pk = aplicarPrefs(kpis, prefs.kpis);
  const pa = aplicarPrefs(atalhos, prefs.atalhos);
  // 166: busca/ajuda (todos) e atalho do e-mail (só quem tem email.usar — a mesma permissão do módulo de e-mail)
  const topo = [{ id: 'busca', rotulo: 'Busca e ajuda', icone: '🔎' }];
  if (pode('email.usar')) topo.push({ id: 'email', rotulo: 'Atalho do e-mail', icone: '✉️' });
  const pt = aplicarPrefs(topo, prefs.blocos);
  const sd = saudacao(cid, u, t);
  return {
    saudacao: sd, blocos, kpis: pk.visiveis, pendencias, atalhos: pa.visiveis, gerado_em: t,
    tela: pt.visiveis.map((x) => x.id),
    personalizacao: { kpis: pk.catalogo, atalhos: pa.catalogo, blocos: pt.catalogo, personalizado: !!(prefs.kpis || prefs.atalhos || prefs.blocos) },
    unidades: { opcoes: opcoesUnidade.length > 1 ? opcoesUnidade : [], atual: unidade ? { id: unidade.id, name: unidade.name, code: unidade.code } : null },
    // 193: o que a regional filtrou e o que continua sendo da empresa toda (a tela escreve isso)
    ...(regional ? { regional: { id: regional.id, nome: regional.nome, unidades: scope.length,
      aplicada: ['reservas do dia', 'frota', 'financeiro', 'faturamento', 'documentos da equipe (RH)'],
      empresa_toda: ['atendimento', 'minhas tarefas', 'aprovações', 'documentos das empresas, certidões e SAL DOCS'],
      aviso: 'Regional aplicada em reservas do dia, frota, financeiro, faturamento e documentos da equipe. Atendimento, tarefas, aprovações e documentos das empresas não têm unidade: são da empresa toda.' } } : {}),
  };
}

/** Trecho SQL da unidade do pedido (alias r). filtro=true: só a unidade escolhida; restrito: as dele + sem unidade. */
function unidadeDoPedido(scope, filtro) {
  if (!scope) return { sql: '', args: [] };
  const a = hasCol('reservation_requests', 'unit_id'); const b = hasCol('reservation_requests', 'pickup_unit_id');
  const expr = a && b ? 'COALESCE(r.unit_id, r.pickup_unit_id)' : a ? 'r.unit_id' : b ? 'r.pickup_unit_id' : 'NULL';
  if (!scope.length) return filtro ? { sql: ' AND 0', args: [] } : { sql: ` AND ${expr} IS NULL`, args: [] };
  const inn = `${expr} IN (${scope.map(() => '?').join(',')})`;
  return { sql: filtro ? ` AND ${inn}` : ` AND (${expr} IS NULL OR ${inn})`, args: [...scope] };
}

/**
 * 142: agenda do dia — retiradas e devoluções de hoje com cliente, placa, hora e unidade. A placa vem do que já está
 * gravado (saída na Frota ligada ao pedido; senão a entrega/retirada agendada na Logística); sem carro ligado, null.
 */
function agendaDoDia(cid, a, b, ativos, uc) {
  const col = (c) => (hasCol('reservation_requests', c) ? `r.${c}` : 'NULL');
  const usos = hasTable('fleet_uses') && hasCol('fleet_uses', 'reservation_id');
  const logi = hasTable('fleet_logistics');
  const placa = [
    usos ? "(SELECT v.plate FROM fleet_uses fu JOIN fleet_vehicles v ON v.id = fu.vehicle_id WHERE fu.company_id = r.company_id AND fu.reservation_id = r.id ORDER BY fu.id DESC LIMIT 1)" : null,
    logi ? "(SELECT l.plate FROM fleet_logistics l WHERE l.company_id = r.company_id AND l.reservation_id = r.id AND l.status != 'cancelada' AND l.plate IS NOT NULL ORDER BY l.id DESC LIMIT 1)" : null,
  ].filter(Boolean);
  const saiu = usos ? "EXISTS (SELECT 1 FROM fleet_uses fu WHERE fu.company_id = r.company_id AND fu.reservation_id = r.id AND fu.kind IN ('locacao','substituto'))" : '0';
  const aberto = usos ? "EXISTS (SELECT 1 FROM fleet_uses fu WHERE fu.company_id = r.company_id AND fu.reservation_id = r.id AND fu.kind IN ('locacao','substituto') AND fu.returned_at IS NULL)" : '0';
  const sel = `SELECT r.id, r.code, r.status, r.customer_name, r.start_at, r.end_at, ${col('pickup_time')} AS pickup_time, ${col('return_time')} AS return_time,
      ${col('pickup_mode')} AS pickup_mode, ${col('return_mode')} AS return_mode,
      COALESCE(${col('pickup_unit_id')}, ${col('unit_id')}) AS u_ret, COALESCE(${col('return_unit_id')}, ${col('unit_id')}, ${col('pickup_unit_id')}) AS u_dev,
      ${placa.length ? `COALESCE(${placa.join(', ')})` : 'NULL'} AS placa, ${saiu} AS saiu, ${aberto} AS aberto
    FROM reservation_requests r WHERE r.company_id = ? AND ${ativos}`;
  const LIM = 30;
  const unidades = hasTable('units') ? new Map(db.prepare('SELECT id, name, code FROM units WHERE company_id = ?').all(cid).map((x) => [x.id, x])) : new Map();
  const nomeUn = (id) => { const x = id != null ? unidades.get(Number(id)) : null; return x ? { id: x.id, nome: x.name, codigo: x.code } : null; };
  const ler = (c) => db.prepare(`${sel} AND r.${c} >= ? AND r.${c} < ?${uc.sql} ORDER BY r.${c}, r.id LIMIT ${LIM + 1}`).all(cid, a, b, ...uc.args);
  const total = (c) => db.prepare(`SELECT COUNT(*) FROM reservation_requests r WHERE r.company_id = ? AND ${ativos} AND r.${c} >= ? AND r.${c} < ?${uc.sql}`).pluck().get(cid, a, b, ...uc.args);
  const item = (x, tipo) => {
    const ret = tipo === 'retirada';
    const situacao = ret ? (x.saiu ? 'retirado' : 'a_retirar') : (x.saiu && !x.aberto ? 'devolvido' : x.saiu ? 'com_cliente' : 'nao_retirado');
    return {
      tipo, reserva_id: x.id, codigo: x.code, status: x.status, cliente: x.customer_name || null, placa: x.placa || null,
      hora: (ret ? x.pickup_time : x.return_time) || horaCuiaba(ret ? x.start_at : x.end_at),
      no_endereco: (ret ? x.pickup_mode : x.return_mode) === 'endereco', // entrega/retirada no endereço do cliente (LOCAL_MODES)
      unidade: nomeUn(ret ? x.u_ret : x.u_dev), situacao,
    };
  };
  const out = {};
  for (const [k, c, tipo] of [['retiradas', 'start_at', 'retirada'], ['devolucoes', 'end_at', 'devolucao']]) {
    const rows = ler(c);
    out[k] = rows.slice(0, LIM).map((x) => item(x, tipo)).sort((p, q) => String(p.hora || '99').localeCompare(String(q.hora || '99')));
    out[`${k}_total`] = rows.length > LIM ? total(c) : rows.length;
  }
  return out;
}

/** 142: recebido por mês (6 meses), mesma regra do financeiro.summary (pago no mês, clientes, escopo de unidade). */
function tendenciaRecebido(cid, scope, t) {
  const hoje = hojeCuiaba(t); const mes = hoje.slice(0, 7);
  const uc = scopeClause(scope, ENTRY_UNIT_SQL());
  const meses = mesesAte(mes, 6);
  const somaMes = db.prepare(`SELECT COALESCE(SUM(COALESCE(paid_cents, amount_cents)), 0) FROM fin_entries WHERE company_id = ? AND audience = 'cliente' AND status = 'pago' AND substr(paid_at, 1, 7) = ?${uc.sql}`);
  const serie = meses.map((m) => somaMes.pluck().get(cid, m, ...uc.args));
  const ate = mesmoDiaMesAnterior(hoje);
  const anterior = db.prepare(`SELECT COALESCE(SUM(COALESCE(paid_cents, amount_cents)), 0) FROM fin_entries WHERE company_id = ? AND audience = 'cliente' AND status = 'pago'
    AND substr(paid_at, 1, 7) = ? AND substr(paid_at, 1, 10) <= ?${uc.sql}`).pluck().get(cid, ate.slice(0, 7), ate, ...uc.args);
  return { rotulos: meses.map(rotMes), serie, anterior, rotulo_anterior: `mês passado até o dia ${Number(ate.slice(8, 10))}`, rotulo_curto: 'mês passado', formato: 'brl', periodo: 'últimos 6 meses', sentido: 'alta_boa' };
}
/** 142: faturas emitidas por mês (6 meses), mesma regra do faturamento (não canceladas, pela data de emissão). */
function tendenciaFaturas(cid, scope, t) {
  const hoje = hojeCuiaba(t); const mes = hoje.slice(0, 7);
  const uc = scopeClause(scope, INVOICE_UNIT_SQL('i'));
  const meses = mesesAte(mes, 6);
  const nMes = db.prepare(`SELECT COUNT(*) FROM invoices i WHERE i.company_id = ? AND i.status <> 'cancelada' AND substr(i.issue_date, 1, 7) = ?${uc.sql}`);
  const serie = meses.map((m) => nMes.pluck().get(cid, m, ...uc.args));
  const ate = mesmoDiaMesAnterior(hoje);
  const anterior = db.prepare(`SELECT COUNT(*) FROM invoices i WHERE i.company_id = ? AND i.status <> 'cancelada' AND substr(i.issue_date, 1, 7) = ? AND substr(i.issue_date, 1, 10) <= ?${uc.sql}`)
    .pluck().get(cid, ate.slice(0, 7), ate, ...uc.args);
  return { rotulos: meses.map(rotMes), serie, anterior, rotulo_anterior: `mês passado até o dia ${Number(ate.slice(8, 10))}`, rotulo_curto: 'mês passado', formato: 'int', periodo: 'últimos 6 meses', sentido: 'alta_boa' };
}
const scopeClause = (scope, expr) => (!scope ? { sql: '', args: [] } : !scope.length ? { sql: ' AND 0', args: [] } : { sql: ` AND ${expr} IN (${scope.map(() => '?').join(',')})`, args: [...scope] });

// ---------- 142: preferências ----------
/** Preferências da pessoa (empresa ativa) e o catálogo do que ela pode ver, para a tela de personalizar. */
export function preferenciasPainel(cid, actor) {
  const u = human(actor);
  const prefs = lerPrefs(u.id, cid);
  const r = resumoPainel(cid, actor, now(), { prefs });
  return { kpis: r.personalizacao.kpis, atalhos: r.personalizacao.atalhos, blocos: r.personalizacao.blocos, personalizado: r.personalizacao.personalizado, unidade: r.unidades.atual?.id ?? null, unidades: r.unidades.opcoes };
}
/** Salva (parcial): { kpis?: {ordem, ocultos}, atalhos?: {ordem, ocultos}, blocos?: {ordem, ocultos} (166), unidade?: id|null }. */
export function salvarPreferencias(cid, actor, body = {}) {
  const u = human(actor);
  const atual = lerPrefs(u.id, cid);
  const kpis = listaValida(body.kpis, KPI_IDS, 'Indicadores');
  const atalhos = listaValida(body.atalhos, ATALHO_IDS, 'Atalhos');
  const blocosTela = listaValida(body.blocos, BLOCO_IDS, 'Blocos'); // 166
  const next = { ...atual };
  if (kpis) next.kpis = kpis;
  if (atalhos) next.atalhos = atalhos;
  if (blocosTela) next.blocos = blocosTela;
  if (body.unidade !== undefined) {
    if (body.unidade === null || body.unidade === '' || body.unidade === 'todas') next.unidade = null;
    else {
      const ok = hasTable('units') && selectableUnits(cid, actor).some((x) => x.id === Number(body.unidade));
      if (!ok) throw prefsErr('Unidade não encontrada (ou fora das suas unidades)', 404, 'UNIDADE_FORA');
      next.unidade = Number(body.unidade);
    }
  }
  gravarPrefs(u.id, cid, next);
  if (kpis || atalhos || blocosTela) audit(cid, { type: 'user', id: u.id }, 'painel.preferencias_salvas', 'user', u.id, { indicadores_ocultos: next.kpis?.ocultos?.length ?? 0, atalhos_ocultos: next.atalhos?.ocultos?.length ?? 0, blocos_ocultos: next.blocos?.ocultos?.length ?? 0 });
  return preferenciasPainel(cid, actor);
}
/** Restaurar padrão: volta indicadores e atalhos ao que o sistema mostra (o filtro de unidade fica como está). */
export function restaurarPreferencias(cid, actor) {
  const u = human(actor);
  const atual = lerPrefs(u.id, cid);
  gravarPrefs(u.id, cid, atual.unidade != null ? { unidade: atual.unidade } : {});
  audit(cid, { type: 'user', id: u.id }, 'painel.preferencias_restauradas', 'user', u.id, {});
  return preferenciasPainel(cid, actor);
}

// ---------- 142: rótulos legíveis para a tela da conferência de integridade (GET /api/integridade, frente 137) ----------
// A conferência devolve ids; a tela mostra "Fatura nº 12 · Cliente", "Placa ABC1D23"… para a pessoa achar o registro.
// Só da empresa ativa (cada consulta filtra company_id) e só para quem tem seguranca.ver (a mesma permissão da conferência).
const ROTULOS = {
  fatura: { tabelas: ['invoices'], sql: "SELECT id, 'Fatura nº ' || number || COALESCE(' · ' || customer_name, '') AS r FROM invoices WHERE company_id = ? AND id IN (@IDS@)" },
  lancamento: { tabelas: ['fin_entries'], sql: "SELECT id, 'Lançamento #' || id || COALESCE(' · ' || name, '') || COALESCE(' · ' || description, '') AS r FROM fin_entries WHERE company_id = ? AND id IN (@IDS@)" },
  veiculo: { tabelas: ['fleet_vehicles'], sql: "SELECT id, 'Placa ' || plate || COALESCE(' · ' || model, '') AS r FROM fleet_vehicles WHERE company_id = ? AND id IN (@IDS@)" },
  saida: { tabelas: ['fleet_uses', 'fleet_vehicles'], sql: "SELECT u.id, 'Saída #' || u.id || ' · placa ' || v.plate || COALESCE(' · ' || u.customer_name, '') AS r FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id WHERE u.company_id = ? AND u.id IN (@IDS@)" },
  fechamento: { tabelas: ['rent_closings', 'reservation_requests'], sql: "SELECT c.id, 'Fechamento #' || c.id || COALESCE(' · pedido ' || r.code, '') || COALESCE(' · ' || r.customer_name, '') AS r FROM rent_closings c LEFT JOIN reservation_requests r ON r.id = c.reservation_id WHERE c.company_id = ? AND c.id IN (@IDS@)" },
  contrato: { tabelas: ['contracts'], sql: "SELECT id, 'Contrato ' || COALESCE(number, '#' || id) AS r FROM contracts WHERE company_id = ? AND id IN (@IDS@)" },
  os: { tabelas: ['fleet_work_orders'], sql: "SELECT id, 'OS nº ' || number || COALESCE(' · placa ' || plate, '') AS r FROM fleet_work_orders WHERE company_id = ? AND id IN (@IDS@)" },
  contabil: { tabelas: ['acc_entries'], sql: "SELECT id, 'Lançamento contábil nº ' || number || COALESCE(' · ' || history, '') AS r FROM acc_entries WHERE company_id = ? AND id IN (@IDS@)" },
  multa: { tabelas: ['fleet_fines'], sql: "SELECT id, 'Multa ' || COALESCE('AIT ' || NULLIF(ait, ''), '#' || id) || ' · placa ' || plate || COALESCE(' · ' || NULLIF(organ, ''), '') AS r FROM fleet_fines WHERE company_id = ? AND id IN (@IDS@)" }, // 211 (P-208j)
  cliente: { tabelas: ['customers'], sql: "SELECT id, name || COALESCE(' · ' || doc, '') AS r FROM customers WHERE company_id = ? AND anonymized_at IS NULL AND id IN (@IDS@)" },
};
/** Conferência → tipo do registro, onde abrir (botão original do rail + aba) e o texto a procurar na lista. */
export const INTEGRIDADE_ALVOS = {
  fatura_paga_cobranca_aberta: { tipo: 'fatura', btn: '#btnFat', aba: '#ftTabs [data-ftpane="ftList"]' },
  fatura_emitida_cobranca_paga: { tipo: 'fatura', btn: '#btnFat', aba: '#ftTabs [data-ftpane="ftList"]' },
  fatura_ativa_cobranca_cancelada: { tipo: 'fatura', btn: '#btnFat', aba: '#ftTabs [data-ftpane="ftList"]' },
  fatura_total_itens: { tipo: 'fatura', btn: '#btnFat', aba: '#ftTabs [data-ftpane="ftList"]' },
  pago_sem_data: { tipo: 'lancamento', btn: '#btnFin', aba: '#finTabs [data-fpane="finList"]' },
  baixa_em_dobro_caixa: { tipo: 'lancamento', btn: '#btnFin', aba: '#finTabs [data-fpane="cxContas"]' },
  veiculo_locado_sem_saida: { tipo: 'veiculo', btn: '#btnFrota', aba: '#frotaTabs [data-fpane="frList"]' },
  saida_aberta_carro_disponivel: { tipo: 'saida', btn: '#btnFrota', aba: '#frotaTabs [data-fpane="frList"]' },
  fechamento_sem_cobranca: { tipo: 'fechamento', btn: '#btnCom', aba: '#comTabs [data-cpane="comRent"]' },
  contrato_ativo_reserva_encerrada: { tipo: 'contrato', btn: '#btnCom', aba: '#comTabs [data-cpane="comContracts"]' },
  os_concluida_sem_custo: { tipo: 'os', btn: '#btnFrota', aba: '#frotaTabs [data-fpane="frOS"]' },
  lancamento_contabil_desequilibrado: { tipo: 'contabil', btn: '#btnCtb', aba: '#ctbTabs [data-ctbpane="ctbLanc"]' },
  saldo_estoque_divergente: { tipo: 'estoque', btn: '#btnCompras', aba: '#ceTabs [data-cepane="ceInv"]' },
  cliente_documento_repetido: { tipo: 'cliente', btn: '#btnCrm', aba: '#crmTabs [data-rpane="crmList"]' },
  multa_repassada_sem_conta_pagar: { tipo: 'multa', btn: '#btnFat', aba: '#ftTabs [data-ftpane="ftDraft"]' }, // 211 (P-208j)
};
export function rotulosIntegridade(cid, actor, itens = []) {
  human(actor);
  requirePerm(actor, 'seguranca.ver', 'A conferência de integridade é de quem vê a Segurança (auditoria).');
  if (!Array.isArray(itens) || itens.length > 40) throw prefsErr('Pedido inválido');
  const out = {};
  for (const it of itens) {
    const alvo = INTEGRIDADE_ALVOS[it?.key];
    if (!alvo) continue;
    const ids = (Array.isArray(it.ids) ? it.ids : []).slice(0, 20).map(String);
    const rot = {};
    if (alvo.tipo === 'estoque') {
      if (hasTable('stock_items') && hasTable('stock_locations')) {
        for (const k of ids) {
          const [item, loc] = k.split(':').map(Number);
          const x = db.prepare(`SELECT i.description AS item, COALESCE(i.code, '') AS code, l.name AS local FROM stock_items i JOIN stock_locations l ON l.id = ? AND l.company_id = i.company_id
            WHERE i.id = ? AND i.company_id = ?`).get(loc, item, cid);
          if (x) rot[k] = `${x.code ? `${x.code} · ` : ''}${x.item} · ${x.local}`;
        }
      }
    } else {
      const R = ROTULOS[alvo.tipo];
      const nums = ids.map(Number).filter((n) => Number.isInteger(n) && n > 0);
      if (R && nums.length && R.tabelas.every(hasTable)) {
        try {
          for (const x of db.prepare(R.sql.replace('@IDS@', nums.map(() => '?').join(','))).all(cid, ...nums)) rot[String(x.id)] = String(x.r).slice(0, 140);
        } catch (err) { console.error('Painel (rótulos da integridade):', err.message); }
      }
    }
    out[it.key] = { ...alvo, rotulos: rot };
  }
  return { itens: out };
}

// ---------- 142: tempo real ----------
// Depois que uma rota de módulo que mexe nos números do painel responde com sucesso, avisa (no máximo a cada 3 s por
// empresa) as telas abertas daquela empresa: o socket recebe só { em } — nenhum dado. A tela busca o resumo de novo e o
// servidor aplica as permissões de cada pessoa. Sem socket (licenciado, conexão caída), vale o intervalo de 2 minutos.
export const painelEventos = new EventEmitter();
const ROTAS_PAINEL = /^\/api\/(lion\/(reservations|quote)|rent|locacoes|contratos|frota|financeiro|caixa|cobranca|faturamento|tarefas|governanca|alcadas|ged|empresas|rh|licitacoes|portal|logistica)(\/|$)/;
const pendentes = new Map();
export function avisarPainel(cid) {
  if (pendentes.has(cid)) return;
  const tm = setTimeout(() => { pendentes.delete(cid); painelEventos.emit('mudou', { company_id: cid }); }, 3000);
  tm.unref?.();
  pendentes.set(cid, tm);
}
export function painelTempoReal() {
  return (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS' || !ROTAS_PAINEL.test(req.path)) return next();
    res.on('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 300 && req.user?.id) avisarPainel(companyOf(req.user));
    });
    return next();
  };
}
/** Liga o aviso ao Socket.io (uma linha em server.js, depois de criar o io). */
export function ligarSocketPainel(io) {
  painelEventos.on('mudou', ({ company_id }) => {
    for (const s of io.sockets.sockets.values()) if (s.data?.user && companyOf(s.data.user) === company_id) s.emit('painel', { em: now() });
  });
}

// ---------- rotas (/api/painel) ----------
export function painelRouter({ auth }) {
  const r = express.Router();
  const responder = (fn) => (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json(fn(req));
    } catch (err) {
      const status = err.status || (err.name === 'PermissionError' ? 403 : 500);
      if (status >= 500) console.error('Painel principal:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const ator = (req) => ({ type: 'user', user: req.user });
  r.get('/resumo', auth, responder((req) => resumoPainel(companyOf(req.user), ator(req), now(), { unidade: req.query.unidade, regional: req.query.regional })));
  r.get('/preferencias', auth, responder((req) => preferenciasPainel(companyOf(req.user), ator(req))));
  r.put('/preferencias', auth, responder((req) => salvarPreferencias(companyOf(req.user), ator(req), req.body || {})));
  r.delete('/preferencias', auth, responder((req) => restaurarPreferencias(companyOf(req.user), ator(req))));
  r.post('/integridade-rotulos', auth, responder((req) => rotulosIntegridade(companyOf(req.user), ator(req), req.body?.itens)));
  return r;
}
