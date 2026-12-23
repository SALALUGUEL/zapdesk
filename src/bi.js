// ---------------------------------------------------------------------------
// SAL BI — indicadores de locadora, metas, relatórios salvos e envio agendado (migração 091).
//  INDICADORES DE LOCADORA (relatórios "kpi_*" no hub 📈 Relatórios de src/orcamento.js, com exportação CSV/XLSX):
//    ocupação por categoria, por unidade e mês a mês (dias locados ÷ dias na frota e ÷ dias fora da oficina),
//    diária média (receita ÷ dias locados), RevPAC (receita ÷ carro-dia na frota), custo operacional por km,
//    tempo parado e ociosidade por carro, funil comercial (pedido → aprovado → pago → contrato) por canal/vendedor,
//    clientes (novos × recorrentes, ticket por cliente, faturado histórico = LTV realizado) e inadimplência das
//    faturas por mês de vencimento. Tudo sai de dados que já estão no sistema (fleet_*, reservation_requests,
//    payments, contracts, invoices): nada é estimado nem inventado.
//  COMPARATIVO PERÍODO × PERÍODO: os indicadores principais do período contra o período anterior de mesmo tamanho e
//    contra o mesmo período do ano anterior, com variação e seta de melhor/pior; exporta CSV/XLSX.
//  METAS (bi_goals): por mês, indicador e escopo (empresa, CNPJ, unidade ou vendedor), com realizado calculado na hora,
//    % atingido e ritmo (projeção linear do mês corrente). Desativar, nunca apagar. Quem é vendedor vê as próprias metas.
//  RELATÓRIOS SALVOS (bi_saved_reports): construtor simples sobre os relatórios do hub — escolher colunas, filtros
//    (até 5), ordenação, limite de linhas e período relativo (mês atual, mês anterior, últimos N dias...). Ao abrir, as
//    permissões são conferidas de novo (relatorios.ver + a permissão do módulo do relatório).
//  ENVIO AGENDADO (bi_schedules + bi_schedule_runs): diário, semanal ou mensal, por e-mail (SMTP de src/core/mailer.js)
//    e/ou WhatsApp (o mesmo remetente dos avisos automáticos, src/avisos.js). Só para pessoas da empresa que podem ver o
//    relatório; o relatório é rodado COM AS PERMISSÕES DE CADA DESTINATÁRIO na hora do envio. Mensagem só com totais
//    (e destaques nos relatórios agregados, sem CPF). Nunca grava "enviado" sem canal configurado; não envia duas vezes.
//  PERMISSÕES: ver = relatorios.ver (como o hub); metas.gerenciar e relatorios.agendar são novas e HUMAN_ONLY.
//    O Lion (IA) não vê nem altera nada daqui.
//  BI POR UNIDADE (rodada 2, migração 108 — sem tabela nova): funil, comercial e contratos filtram pela unidade efetiva
//    do pedido (RESV_UNIT_SQL) e do contrato (CONTRACT_UNIT_SQL) de src/rent/config.js. Sem unidade escolhida e sem
//    funcionário restrito, as consultas ficam exatamente como antes. O restrito vê só as suas unidades (pedido sem unidade
//    não aparece para ele). Relatórios novos: kpi_funil_unidade e kpi_contratos_unidade. Metas de reservas/contratos por unidade.
//  RODADA 3 (113 — sem tabela nova): faturamento, clientes e inadimplência também por unidade — unidade da fatura =
//    invoices.unit_id ou, sem ela, a do carro da placa (mesma regra de src/faturamento.js, 072). Sem unidade escolhida e
//    sem restrito: exatamente como antes. O restrito passa a ver o bloco Faturamento só das suas unidades. Relatório novo
//    kpi_faturamento_unidade; meta de faturamento por unidade. WhatsApp agendado pode levar anexo (.xlsx ou .pdf) gerado
//    com as permissões de cada destinatário, pelo sendFile do remetente dos avisos (injetável nos testes).
// Documentação: docs/BI.md
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { isoDate, fmtDoc, isEmail, normPhone, ValidationError } from './core/validate.js';
import { PermissionError, can } from './core/permissions.js';
import { writeXlsx } from './core/xlsx.js';
import { scopeOf, visibleVehicleIds, unitScope, comLimiteDeUnidades } from './core/escopo.js';
import { regionalDaConsulta, comRegional193 } from './regional-193.js'; // 193 (P-183a): regional nos indicadores (todos têm unidade)
import { profitability } from './frota/rentabilidade.js';
import { REPORTS, runReport, toCsv, headerRows, entityLabel, unitLabel } from './orcamento.js';
import { mailConfigured, sendMail } from './core/mailer.js';
import { getSender as getWhatsappSender } from './avisos.js';
import { buildPdf } from './ged/pdf.js'; // 113: PDF de texto sem biblioteca nova (anexo do WhatsApp agendado)
import { marcaPdf } from './core/marca.js'; // 163: logo oficial SAL no PDF do relatório agendado
import './empresas.js';    // legal_entities, units (042)
import './unidades.js';    // fleet_vehicles.unit_id (059)
import { RESV_UNIT_SQL, CONTRACT_UNIT_SQL } from './rent/config.js'; // unidade efetiva do pedido/contrato (102)

migration('091_bi', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS bi_goals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    month TEXT NOT NULL,                        -- AAAA-MM
    indicator TEXT NOT NULL,                    -- chave de GOAL_INDICATORS
    scope TEXT NOT NULL DEFAULT 'empresa',      -- empresa | cnpj | unidade | vendedor
    scope_id INTEGER,                           -- legal_entities / units / users (vazio em "empresa")
    target REAL NOT NULL,                       -- centavos (dinheiro), quantidade ou % (0–100)
    notes TEXT,
    active INTEGER NOT NULL DEFAULT 1,          -- desativada (nunca apagada)
    created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_bi_goals_key ON bi_goals(company_id, month, indicator, scope, IFNULL(scope_id, 0)) WHERE active = 1;
  CREATE INDEX IF NOT EXISTS idx_bi_goals_month ON bi_goals(company_id, month);
  CREATE TABLE IF NOT EXISTS bi_saved_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    owner_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    report_key TEXT NOT NULL,                   -- chave do relatório do hub (REPORTS)
    config_json TEXT NOT NULL,                  -- colunas, filtros, ordenação, limite, período, CNPJ
    shared INTEGER NOT NULL DEFAULT 0,          -- 1 = outras pessoas que podem ver o relatório também veem
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_bi_saved_company ON bi_saved_reports(company_id, active);
  CREATE TABLE IF NOT EXISTS bi_schedules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    saved_report_id INTEGER NOT NULL REFERENCES bi_saved_reports(id),
    frequency TEXT NOT NULL,                    -- diario | semanal | mensal
    weekday INTEGER,                            -- 0 (domingo) a 6, no semanal
    monthday INTEGER,                           -- 1 a 28, no mensal
    hour INTEGER NOT NULL,                      -- hora de Cuiabá (6 a 22)
    channels_json TEXT NOT NULL,                -- {"email":true,"whatsapp":false}
    recipients_json TEXT NOT NULL,              -- [ids de usuários]
    active INTEGER NOT NULL DEFAULT 1,
    last_run_key TEXT, last_run_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS bi_schedule_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    schedule_id INTEGER NOT NULL,
    run_key TEXT NOT NULL,                      -- AAAA-MM-DD (agendado) ou manual:<ts>
    user_id INTEGER NOT NULL,
    channel TEXT NOT NULL,                      -- email | whatsapp
    status TEXT NOT NULL,                       -- enviando | enviado | falhou | sem_canal | sem_permissao | pulado
    error TEXT, rows INTEGER,
    created_at INTEGER NOT NULL, sent_at INTEGER,
    UNIQUE (schedule_id, run_key, user_id, channel)
  );`);
});

// ========================================================================== UTILITÁRIOS
const now = () => Math.floor(Date.now() / 1000);
export const today = (ms = Date.now()) => new Date(ms - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const daysIncl = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000) + 1;
const monthEnd = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const shiftYear = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); const last = new Date(Date.UTC(y + n, m, 0)).getUTCDate(); return `${y + n}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`; };
const startTs = (iso) => Date.parse(`${iso}T00:00:00-04:00`) / 1000;
const endTs = (iso) => startTs(addDays(iso, 1)); // exclusivo
const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '');
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dec = (c) => (Number(c || 0) / 100).toFixed(2).replace('.', ',');
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const notFound = (msg = 'Não encontrado') => fail('NAO_ENCONTRADO', msg, 404);
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const norm = (s) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const json = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const ratio = (a, b) => (b ? a / b : null);
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const anyOf = (actor, list) => list.some((p) => can(actor, p));
const who = (u) => ({ type: 'user', id: u.id });

function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários usam os indicadores, metas e relatórios. O Lion não vê nem altera.');
  return actor.user;
}
function reportsViewer(actor) {
  const u = human(actor);
  if (!can(actor, 'relatorios.ver')) throw new PermissionError('Sem permissão: indicadores e relatórios (precisa de "Relatórios: ver")');
  return u;
}
function goalsManager(actor) {
  const u = human(actor);
  if (!can(actor, 'metas.gerenciar')) throw new PermissionError('Sem permissão: cadastrar metas (precisa de "Metas: gerenciar")');
  return u;
}
function scheduler(actor) {
  const u = reportsViewer(actor);
  if (!can(actor, 'relatorios.agendar')) throw new PermissionError('Sem permissão: agendar envio de relatórios (precisa de "Relatórios: agendar envio")');
  return u;
}

/** Período: datas ISO (padrão: do dia 1º do mês até hoje), no máximo ~10 anos. */
export function rangeOf(f = {}) {
  const t = today();
  const from = f.from ? isoDate(f.from) : `${t.slice(0, 8)}01`;
  const to = f.to ? isoDate(f.to) : t;
  if (!from || !to) throw fail('DATA_INVALIDA', 'Período: data inválida');
  if (to < from) throw fail('PERIODO_INVALIDO', 'O fim do período é antes do início');
  if (daysIncl(from, to) > 3700) throw fail('PERIODO_INVALIDO', 'Período muito longo (máximo 10 anos)');
  return { from, to };
}
/** Período anterior de mesmo tamanho e mesmo período do ano anterior. */
export function compareRanges({ from, to }) {
  const n = daysIncl(from, to);
  let anterior = { from: addDays(from, -n), to: addDays(from, -1) };
  // começa no dia 1º e fica dentro do mês: compara com o mês anterior até o mesmo dia (1 a 18/12 × 1 a 18/11)
  if (from.slice(8) === '01' && from.slice(0, 7) === to.slice(0, 7)) {
    const pm = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
    const end = `${pm}-${to.slice(8)}`;
    anterior = { from: `${pm}-01`, to: end > monthEnd(pm) ? monthEnd(pm) : end };
  }
  return { anterior, ano_anterior: { from: shiftYear(from, -1), to: shiftYear(to, -1) } };
}

// ========================================================================== FROTA
/** Carros visíveis: escopo do funcionário restrito (M07) ∩ unidade escolhida. null = todos. */
function vehicleFilter(cid, actor, unitId) {
  const scope = scopeOf(actor, cid);
  let only = visibleVehicleIds(cid, scope);
  if (unitId) {
    const u = db.prepare('SELECT id FROM units WHERE id = ? AND company_id = ?').get(Number(unitId), cid);
    if (!u) throw notFound('Unidade não encontrada');
    if (scope && !scope.includes(u.id)) throw notFound('Unidade não encontrada (ou fora das suas unidades)');
    const ids = new Set(db.prepare('SELECT id FROM fleet_vehicles WHERE company_id = ? AND unit_id = ?').pluck().all(cid, u.id));
    only = only ? new Set([...ids].filter((x) => only.has(x))) : ids;
  }
  // 203 (P-183l): unidades de quem pede (restrito e/ou unidade escolhida), para o "adiantamento de clientes" da rentabilidade
  return { scope, only, units: unitId ? [Number(unitId)] : (scope || undefined) };
}
/**
 * Unidades do comercial (pedidos/contratos): escopo do restrito ∩ unidade escolhida.
 * null = sem filtro (a consulta fica exatamente como antes); [] = nenhuma unidade (nada aparece).
 */
export function commercialUnits(cid, actor, unitId) {
  const scope = scopeOf(actor, cid);
  if (unitId) {
    const u = db.prepare('SELECT id FROM units WHERE id = ? AND company_id = ?').get(Number(unitId), cid);
    if (!u) throw notFound('Unidade não encontrada');
    if (scope && !scope.includes(u.id)) throw notFound('Unidade não encontrada (ou fora das suas unidades)');
    return [u.id];
  }
  return scope ? [...scope] : null;
}
/** 113: unidade efetiva da fatura = a dela; sem ela, a do carro da placa (mesma regra de src/faturamento.js, 072). */
export const INVOICE_UNIT_SQL = '(COALESCE(invoices.unit_id, (SELECT fv.unit_id FROM fleet_vehicles fv WHERE fv.company_id = invoices.company_id AND fv.plate = invoices.plate)))';
/** Trecho SQL "a unidade efetiva está na lista" (ids inteiros vindos do banco). Lista null = trecho vazio. */
const unitIn = (expr, units) => {
  if (!units) return '';
  const ids = units.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  return ids.length ? ` AND ${expr} IN (${ids.join(',')})` : ' AND 0';
};
/**
 * Dias de oficina por carro no período: OS de manutenção não canceladas, do início da execução (ou da abertura) até a
 * conclusão (ou hoje). Dias distintos por carro.
 */
function workshopDays(cid, from, to) {
  const out = new Map();
  if (!has('fleet_work_orders')) return out;
  const end = to < today() ? to : today();
  const rows = db.prepare(`SELECT vehicle_id, COALESCE(started_date, opened_date) AS a, finished_date AS b FROM fleet_work_orders
    WHERE company_id = ? AND status != 'cancelada' AND COALESCE(started_date, opened_date) <= ? AND COALESCE(finished_date, '9999-12-31') >= ?`).all(cid, end, from);
  for (const r of rows) {
    const a = r.a > from ? r.a : from; const b = (r.b || end) < end ? (r.b || end) : end;
    if (!out.has(r.vehicle_id)) out.set(r.vehicle_id, new Set());
    for (let d = a; d <= b; d = addDays(d, 1)) out.get(r.vehicle_id).add(d);
  }
  return new Map([...out].map(([k, s]) => [k, s.size]));
}
/** Lista de carros com rentabilidade (src/frota/rentabilidade.js), unidade e dias de oficina. */
export function fleetList(cid, { from, to }, only = null, units = undefined) {
  // 203 (P-183l): `units` = unidades de quem pede; sem elas (e com `only`) o adiantamento de clientes não entra (como antes)
  const r = profitability(cid, { from, to, only, units: only && Array.isArray(units) ? units : undefined });
  const meta = new Map(db.prepare('SELECT v.id, v.unit_id, v.unit, un.name AS unit_name FROM fleet_vehicles v LEFT JOIN units un ON un.id = v.unit_id WHERE v.company_id = ?').all(cid).map((x) => [x.id, x]));
  const shop = workshopDays(cid, r.from, r.to);
  const list = r.list.map((v) => {
    const m = meta.get(v.id) || {};
    const oficina = Math.min(shop.get(v.id) || 0, Math.max(0, v.active_days - v.rented_days));
    return { ...v, unit_id: m.unit_id || null, unit_label: m.unit_name || m.unit || 'Sem unidade', workshop_days: oficina, idle_days: Math.max(0, v.active_days - v.rented_days - oficina) };
  });
  return { from: r.from, to: r.to, list, adiantamento_clientes_cents: r.totals.adiantamento_clientes_cents || 0, adiantamento_clientes_n: r.totals.adiantamento_clientes_n || 0 };
}
/** Soma de um grupo de carros: ocupação, diária média, RevPAC, custo por km. */
export function fleetAgg(list, periodDays = null) {
  const s = (k) => list.reduce((a, v) => a + (v[k] || 0), 0);
  const disp = s('active_days'); const loc = s('rented_days'); const shop = s('workshop_days'); const rec = s('revenue_cents'); const km = s('km');
  const custoOp = s('maintenance_cents') + s('fuel_cents') + s('tolls_cents') + s('supplier_cents');
  return {
    carros: list.length, frota_media: periodDays ? Math.round((disp / periodDays) * 10) / 10 : null,
    dias_disponiveis: disp, dias_locados: loc, dias_oficina: shop, dias_ociosos: s('idle_days'), locacoes: s('rentals'),
    ocupacao: ratio(loc, disp), ocupacao_operacional: ratio(loc, disp - shop),
    receita_cents: rec, diaria_media_cents: loc ? Math.round(rec / loc) : null, revpac_cents: disp ? Math.round(rec / disp) : null,
    km, custo_operacional_cents: custoOp, custo_km_cents: km ? Math.round(custoOp / km) : null, resultado_cents: s('result_cents'),
  };
}
const FLEET_COLS = [['Carros', 'int'], ['Carro-dias na frota', 'int'], ['Dias locados', 'int'], ['Dias em oficina', 'int'], ['Ocupação', 'pct'], ['Ocupação sem oficina', 'pct'],
  ['Receita', 'money'], ['Diária média', 'money'], ['RevPAC (receita por carro-dia)', 'money'], ['Km rodados', 'int'], ['Custo operacional', 'money'], ['Custo por km', 'money'], ['Resultado', 'money']];
const fleetCells = (a) => [a.carros, a.dias_disponiveis, a.dias_locados, a.dias_oficina, a.ocupacao, a.ocupacao_operacional, a.receita_cents, a.diaria_media_cents, a.revpac_cents, a.km, a.custo_operacional_cents, a.custo_km_cents, a.resultado_cents];
const FLEET_NOTE = 'Ocupação = dias locados ÷ carro-dias na frota (saídas de locação e carro substituto). "Sem oficina" desconta os dias com OS de manutenção em aberto. Diária média = receita ÷ dias locados; RevPAC = receita ÷ carro-dias na frota. Custo operacional = manutenção + peças + combustível pago pela empresa + pedágios + pagamentos a fornecedores com a placa; custo por km usa os km das devoluções. Mesma base de 🚗 Frota › Rentabilidade.';
function groupBy(list, keyFn) {
  const m = new Map();
  for (const v of list) { const k = keyFn(v); if (!m.has(k)) m.set(k, []); m.get(k).push(v); }
  return [...m.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'pt-BR'));
}
const INVOICE_UNIT_NOTE = 'Unidade da fatura = a informada na fatura ou, sem ela, a do carro da placa. Fatura sem unidade e sem carro com unidade não aparece no filtro por unidade nem para funcionário restrito. Com o filtro, "novo" e "história" contam só as faturas dessas unidades.';
const UNIT_NOTE = 'Unidade do pedido = a informada no pedido ou, sem ela, a unidade de retirada; unidade do contrato = a do contrato, senão a do pedido. Pedido/contrato sem unidade não aparece no filtro por unidade nem para funcionário restrito.';
const unitNames = (cid) => new Map(db.prepare('SELECT id, name FROM units WHERE company_id = ?').all(cid).map((u) => [u.id, u.name]));
const FUNNEL_COLS = (first) => [[first, 'text'], ['Pedidos (cotações registradas)', 'int'], ['Aprovados', 'int'], ['Confirmados (pagos)', 'int'], ['Perdidos', 'int'], ['Contratos emitidos', 'int'], ['Contratos aceitos/assinados', 'int'],
  ['Pedido → confirmado', 'pct'], ['Pedido → contrato', 'pct'], ['Valor cotado', 'money'], ['Valor confirmado', 'money']];
const funnelLine = (label, g) => [label, g.pedidos, g.aprovados, g.confirmados, g.perdidos, g.contratos, g.contratos_aceitos, g.conv_confirmado, g.conv_contrato, g.valor_cotado, g.valor_confirmado];
/** Contratos emitidos no período por unidade efetiva do contrato (CONTRACT_UNIT_SQL). */
export function contractsByUnit(cid, { from, to }, units = null) {
  if (!has('contracts')) return [];
  const names = unitNames(cid);
  const rows = db.prepare(`SELECT ${CONTRACT_UNIT_SQL} AS unit_id, COUNT(*) AS n,
      SUM(k.status != 'cancelado' AND (k.accepted_at IS NOT NULL OR k.signed_at IS NOT NULL OR k.status IN ('aceito', 'assinado'))) AS aceitos,
      SUM(k.status = 'cancelado') AS cancelados, COALESCE(SUM(CASE WHEN k.status != 'cancelado' THEN k.total_cents END), 0) AS valor
    FROM contracts k LEFT JOIN reservation_requests r ON r.id = k.reservation_id AND r.company_id = k.company_id
    WHERE k.company_id = ? AND k.created_at >= ? AND k.created_at < ?${unitIn(CONTRACT_UNIT_SQL, units)}
    GROUP BY 1`).all(cid, startTs(from), endTs(to));
  return rows.map((x) => {
    const valid = x.n - (x.cancelados || 0);
    return [x.unit_id ? names.get(x.unit_id) || `Unidade ${x.unit_id}` : 'Sem unidade', x.n, x.aceitos || 0, x.cancelados || 0, x.valor, valid > 0 ? Math.round(x.valor / valid) : null];
  }).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
}
const monthsBetween = (from, to) => { const out = []; let [y, m] = from.slice(0, 7).split('-').map(Number); const [ty, tm] = to.slice(0, 7).split('-').map(Number); while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m += 1; if (m > 12) { m = 1; y += 1; } } return out; };

// ========================================================================== COMERCIAL (funil) E CLIENTES
const sellerLabel = (r) => (r.origin === 'site' ? 'Site' : r.origin === 'lion' || r.created_by_type === 'lion' ? 'Lion (IA)' : r.user_name || 'Atendente (sem usuário)');
/** Funil dos pedidos criados no período (pela data de criação), por canal/vendedor. */
export function funnel(cid, { from, to }, units = null, groupFn = sellerLabel) {
  const reqs = db.prepare(`SELECT r.id, r.origin, r.status, r.approved_at, r.total_cents, r.created_by_type, r.created_by_id, u.name AS user_name${units || groupFn !== sellerLabel ? `, ${RESV_UNIT_SQL} AS unit_id` : ''}
    FROM reservation_requests r LEFT JOIN users u ON r.created_by_type = 'user' AND u.id = CAST(r.created_by_id AS INTEGER) AND u.company_id = r.company_id
    WHERE r.company_id = ? AND r.created_at >= ? AND r.created_at < ?${unitIn(RESV_UNIT_SQL, units)}`).all(cid, startTs(from), endTs(to));
  const ctr = new Map();
  if (has('contracts') && reqs.length) {
    const sql = units
      // por unidade: contrato do pedido filtrado, contado só se a unidade efetiva do CONTRATO também estiver no filtro
      ? `SELECT k.reservation_id, k.status, k.accepted_at, k.signed_at FROM contracts k JOIN reservation_requests r ON r.id = k.reservation_id
          WHERE k.company_id = ? AND k.status != 'cancelado' AND r.company_id = ? AND r.created_at >= ? AND r.created_at < ?${unitIn(CONTRACT_UNIT_SQL, units)}`
      : "SELECT reservation_id, status, accepted_at, signed_at FROM contracts WHERE company_id = ? AND status != 'cancelado' AND reservation_id IN (SELECT id FROM reservation_requests WHERE company_id = ? AND created_at >= ? AND created_at < ?)";
    for (const c of db.prepare(sql).all(cid, cid, startTs(from), endTs(to))) {
      ctr.set(c.reservation_id, { aceito: !!(c.accepted_at || c.signed_at || ['aceito', 'assinado'].includes(c.status)) });
    }
  }
  const blank = () => ({ pedidos: 0, aprovados: 0, confirmados: 0, perdidos: 0, contratos: 0, contratos_aceitos: 0, valor_cotado: 0, valor_confirmado: 0 });
  const add = (g, r) => {
    g.pedidos += 1; g.valor_cotado += r.total_cents || 0;
    if (r.approved_at) g.aprovados += 1;
    if (r.status === 'confirmada') { g.confirmados += 1; g.valor_confirmado += r.total_cents || 0; }
    if (['rejeitada', 'cancelada', 'expirada'].includes(r.status)) g.perdidos += 1;
    const c = ctr.get(r.id); if (c) { g.contratos += 1; if (c.aceito) g.contratos_aceitos += 1; }
  };
  const total = blank(); const by = new Map();
  for (const r of reqs) { add(total, r); const k = groupFn(r); if (!by.has(k)) by.set(k, blank()); add(by.get(k), r); }
  const fin = (g) => ({ ...g, conv_confirmado: ratio(g.confirmados, g.pedidos), conv_contrato: ratio(g.contratos, g.pedidos) });
  return { total: fin(total), por: [...by.entries()].map(([k, g]) => ({ label: k, ...fin(g) })).sort((a, b) => b.pedidos - a.pedidos) };
}
const docKey = (d) => String(d || '').replace(/\D/g, '') || null;
/** Faturas não canceladas com o CPF/CNPJ do cliente (base de clientes, recorrência e LTV realizado). */
function invoiceRows(cid, entityId = null, units = null) {
  if (!has('invoices')) return [];
  // 216 (P-212e): os Indicadores comparam três períodos e cada um relia TODAS as faturas da empresa (a lista não depende
  // do período). Dentro de UMA montagem dos indicadores a lista é lida uma vez só; nada fica guardado depois dela.
  const k = faturasDaMontagem ? JSON.stringify([cid, entityId ? Number(entityId) : null, units, unitIn(INVOICE_UNIT_SQL, units)]) : null;
  if (k && faturasDaMontagem.has(k)) return faturasDaMontagem.get(k);
  const rows = db.prepare(`SELECT customer_doc, customer_name, issue_date, total_cents, entity_id FROM invoices WHERE company_id = ? AND status != 'cancelada' ${entityId ? 'AND entity_id = ?' : ''}${unitIn(INVOICE_UNIT_SQL, units)}`)
    .all(cid, ...(entityId ? [Number(entityId)] : [])).filter((i) => docKey(i.customer_doc));
  if (k) faturasDaMontagem.set(k, rows);
  return rows;
}
let faturasDaMontagem = null; // só existe enquanto indicadoresBase() roda (função síncrona): ver invoiceRows
/** Clientes faturados no período: novos (primeira fatura no período), recorrentes, ticket por cliente. */
export function clientStats(cid, { from, to }, entityId = null, units = null) {
  const first = new Map(); const inP = new Map();
  for (const i of invoiceRows(cid, entityId, units)) {
    const k = docKey(i.customer_doc);
    if (!first.has(k) || i.issue_date < first.get(k)) first.set(k, i.issue_date);
    if (i.issue_date >= from && i.issue_date <= to) inP.set(k, (inP.get(k) || 0) + i.total_cents);
  }
  const clientes = inP.size; const novos = [...inP.keys()].filter((k) => first.get(k) >= from).length;
  const fat = [...inP.values()].reduce((a, b) => a + b, 0);
  return { clientes, novos, recorrentes: clientes - novos, recorrencia: ratio(clientes - novos, clientes), faturado_cents: fat, ticket_cliente_cents: clientes ? Math.round(fat / clientes) : null };
}
// 214 (P-209i): títulos a receber que vieram da MIGRAÇÃO (contas a receber em aberto do sistema anterior). Eles ficam só
// no Financeiro (fin_entries, origem "migracao"/"migracao_fatura") e não têm fatura na plataforma: sem eles a inadimplência
// do painel ignorava a carteira migrada (no ensaio 209, R$ 622 mil). Não há contagem em dobro: a cobrança de uma fatura
// emitida aqui tem outra origem ("faturamento") e fica de fora desta soma.
export const ORIGENS_MIGRADAS = ['migracao', 'migracao_fatura'];
const ENTRY_UNIT_SQL_BI = '(COALESCE(fin_entries.unit_id, (SELECT fv.unit_id FROM fleet_vehicles fv WHERE fv.company_id = fin_entries.company_id AND fv.plate = fin_entries.plate)))';
const SEM_MIGRADOS = Object.freeze({ titulos: 0, titulos_abertos: 0, vencidas_cents: 0, aberto_cents: 0, pago_cents: 0, considerados: true });
/** Títulos migrados (de clientes) com vencimento no período: valor vencido, saldo em aberto e o que já entrou. */
export function migratedOverdue(cid, { from, to }, entityId = null, units = null) {
  // o título migrado não guarda o CNPJ emissor: com o filtro de empresa (CNPJ) ele não pode ser atribuído e fica de fora
  if (entityId) return { ...SEM_MIGRADOS, considerados: false };
  if (!has('fin_entries')) return { ...SEM_MIGRADOS };
  const t = today(); const end = to < t ? to : addDays(t, -1);
  if (end < from) return { ...SEM_MIGRADOS };
  const r = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS v, COALESCE(SUM(CASE WHEN status = 'aberto' THEN 1 ELSE 0 END), 0) AS nab,
      COALESCE(SUM(CASE WHEN status = 'aberto' THEN MAX(0, amount_cents - COALESCE(received_cents, 0)) ELSE 0 END), 0) AS ab
    FROM fin_entries WHERE company_id = ? AND audience = 'cliente' AND source IN (${ORIGENS_MIGRADAS.map(() => '?').join(', ')}) AND status != 'cancelado'
      AND due_date BETWEEN ? AND ?${unitIn(ENTRY_UNIT_SQL_BI, units)}`).get(cid, ...ORIGENS_MIGRADAS, from, end);
  return { titulos: r.n, titulos_abertos: r.nab, vencidas_cents: r.v, aberto_cents: r.ab, pago_cents: r.v - r.ab, considerados: true };
}
/**
 * Inadimplência do período = em aberto ÷ valor que venceu no período (até ontem), somando as FATURAS emitidas na
 * plataforma e os TÍTULOS MIGRADOS (214, P-209i). `so_faturas` e `migrados` trazem as duas parcelas da conta.
 */
export function overdueStats(cid, range, entityId = null, units = null) {
  const f = invoiceOverdue(cid, range, entityId, units);
  const m = migratedOverdue(cid, range, entityId, units);
  const vencidas = f.vencidas_cents + m.vencidas_cents; const aberto = f.aberto_cents + m.aberto_cents;
  return {
    vencidas_cents: vencidas, aberto_cents: aberto, pago_cents: f.pago_cents + m.pago_cents, inadimplencia: vencidas ? ratio(aberto, vencidas) : (f.inadimplencia ?? null),
    faturas: f.faturas, faturas_abertas: f.faturas_abertas, so_faturas: f, migrados: m,
  };
}
const reaisBi = (c) => `R$ ${(Number(c || 0) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
/** A conta da inadimplência escrita para a tela (o que entrou no numerador e no denominador). */
export function overdueExplain(o) {
  const m = o.migrados || SEM_MIGRADOS; const f = o.so_faturas || o;
  const partes = `venceu no período ${reaisBi(o.vencidas_cents)} (faturas emitidas aqui ${reaisBi(f.vencidas_cents)} + títulos migrados ${reaisBi(m.vencidas_cents)}); continua em aberto ${reaisBi(o.aberto_cents)} (faturas ${reaisBi(f.aberto_cents)} + migrados ${reaisBi(m.aberto_cents)})`;
  return `Conta: em aberto ÷ valor que venceu no período, até ontem — ${partes}. `
    + (m.considerados ? 'Títulos migrados = contas a receber de clientes que vieram do sistema anterior (ficam no Financeiro, sem fatura aqui). ' : 'Com o filtro de empresa (CNPJ), os títulos migrados ficam de fora: eles não guardam o CNPJ emissor. ')
    + 'A Diretoria mostra outro número: lá é vencido ÷ (vencido + a vencer em 180 dias), sobre todas as cobranças em aberto do Financeiro, na situação de hoje.';
}
/** Só as faturas emitidas na plataforma (a conta de antes da frente 214). */
function invoiceOverdue(cid, { from, to }, entityId = null, units = null) {
  if (!has('invoices')) return { vencidas_cents: 0, aberto_cents: 0, pago_cents: 0, inadimplencia: null, faturas: 0, faturas_abertas: 0 };
  const t = today(); const end = to < t ? to : addDays(t, -1);
  if (end < from) return { vencidas_cents: 0, aberto_cents: 0, pago_cents: 0, inadimplencia: null, faturas: 0, faturas_abertas: 0 };
  const r = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS v, COALESCE(SUM(CASE WHEN status = 'emitida' THEN total_cents END), 0) AS ab,
      SUM(status = 'emitida') AS nab, COALESCE(SUM(CASE WHEN status = 'paga' THEN total_cents END), 0) AS pg
    FROM invoices WHERE company_id = ? AND status != 'cancelada' AND due_date BETWEEN ? AND ? ${entityId ? 'AND entity_id = ?' : ''}${unitIn(INVOICE_UNIT_SQL, units)}`).get(cid, from, end, ...(entityId ? [Number(entityId)] : []));
  return { vencidas_cents: r.v, aberto_cents: r.ab, pago_cents: r.pg, inadimplencia: ratio(r.ab, r.v), faturas: r.n, faturas_abertas: r.nab || 0 };
}

/** 113: faturamento, clientes e inadimplência agrupados pela unidade efetiva da fatura (linha Total quando há mais de uma). */
export function invoicesByUnit(cid, { from, to }, entityId = null, units = null) {
  if (!has('invoices')) return [];
  const list = db.prepare(`SELECT ${INVOICE_UNIT_SQL} AS unit_eff, customer_doc, issue_date, due_date, status, paid_at, total_cents FROM invoices
    WHERE company_id = ? AND status != 'cancelada' ${entityId ? 'AND entity_id = ?' : ''}${unitIn(INVOICE_UNIT_SQL, units)}`).all(cid, ...(entityId ? [Number(entityId)] : []));
  const t = today(); const end = to < t ? to : addDays(t, -1);
  const names = unitNames(cid);
  const calc = (rows) => {
    const first = new Map(); const inP = new Set(); let n = 0; let fat = 0; let rec = 0; let venc = 0; let ab = 0;
    for (const i of rows) {
      const k = docKey(i.customer_doc);
      if (k && (!first.has(k) || i.issue_date < first.get(k))) first.set(k, i.issue_date);
      if (i.issue_date >= from && i.issue_date <= to) { n += 1; fat += i.total_cents; if (k) inP.add(k); }
      if (i.status === 'paga' && i.paid_at && i.paid_at >= from && i.paid_at <= to) rec += i.total_cents;
      if (end >= from && i.due_date >= from && i.due_date <= end) { venc += i.total_cents; if (i.status === 'emitida') ab += i.total_cents; }
    }
    const novos = [...inP].filter((k) => first.get(k) >= from).length;
    return [n, fat, n ? Math.round(fat / n) : null, inP.size, novos, rec, venc, ab, ratio(ab, venc)];
  };
  const by = new Map();
  for (const i of list) { const k = i.unit_eff ?? 0; if (!by.has(k)) by.set(k, []); by.get(k).push(i); }
  const rows = [...by.entries()].map(([k, l]) => [k ? names.get(k) || `Unidade ${k}` : 'Sem unidade', ...calc(l)])
    .filter((r) => r[1] || r[6] || r[7]).sort((a, b) => b[2] - a[2] || a[0].localeCompare(b[0]));
  if (rows.length > 1) rows.push(['Total', ...calc(list)]);
  return rows;
}

// ========================================================================== RELATÓRIOS NO HUB (REPORTS)
const KPI_MODULE = 'Indicadores da locadora';
const FLEET_MONEY = ['painel.ver', 'financeiro.ver'];
const kpiReports = [
  {
    key: 'kpi_ocupacao_categoria', module: KPI_MODULE, title: 'Ocupação, diária média, RevPAC e custo por km — por categoria', perms: FLEET_MONEY, needs: 'fleet_vehicles',
    columns: [['Categoria', 'text'], ...FLEET_COLS],
    run(cid, p, actor) {
      const { only, units } = vehicleFilter(cid, actor, null);
      const f = fleetList(cid, p, only, units); const n = daysIncl(f.from, f.to);
      const rows = groupBy(f.list, (v) => v.category || 'Sem categoria').map(([k, l]) => [k, ...fleetCells(fleetAgg(l, n))]);
      if (rows.length > 1) rows.push(['Total', ...fleetCells(fleetAgg(f.list, n))]);
      return { rows, chart: rows.filter((r) => r[0] !== 'Total').map((r) => ({ label: r[0], value: Math.round((r[5] || 0) * 1000) / 10 })), chart_unit: '%', note: FLEET_NOTE };
    },
  },
  {
    key: 'kpi_ocupacao_unidade', module: KPI_MODULE, title: 'Ocupação, diária média, RevPAC e custo por km — por unidade', perms: FLEET_MONEY, needs: 'fleet_vehicles',
    columns: [['Unidade', 'text'], ...FLEET_COLS],
    run(cid, p, actor) {
      const { only, units } = vehicleFilter(cid, actor, null);
      const f = fleetList(cid, p, only, units); const n = daysIncl(f.from, f.to);
      const rows = groupBy(f.list, (v) => v.unit_label).map(([k, l]) => [k, ...fleetCells(fleetAgg(l, n))]);
      if (rows.length > 1) rows.push(['Total', ...fleetCells(fleetAgg(f.list, n))]);
      return { rows, chart: rows.filter((r) => r[0] !== 'Total').map((r) => ({ label: r[0], value: Math.round((r[5] || 0) * 1000) / 10 })), chart_unit: '%', note: `${FLEET_NOTE} A unidade é a do cadastro do carro.` };
    },
  },
  {
    key: 'kpi_ocupacao_mensal', module: KPI_MODULE, title: 'Ocupação, diária média e RevPAC — mês a mês', perms: FLEET_MONEY, needs: 'fleet_vehicles',
    columns: [['Mês', 'text'], ...FLEET_COLS],
    run(cid, p, actor) {
      const { only, units } = vehicleFilter(cid, actor, null);
      const months = monthsBetween(p.from, p.to < today() ? p.to : today()).slice(-36);
      const rows = months.map((m) => {
        const a = `${m}-01` < p.from ? p.from : `${m}-01`; const b = monthEnd(m) > p.to ? p.to : monthEnd(m);
        const f = fleetList(cid, { from: a, to: b }, only, units);
        return [m, ...fleetCells(fleetAgg(f.list, daysIncl(f.from, f.to)))];
      });
      return { rows, chart: rows.map((r) => ({ label: r[0], value: Math.round((r[5] || 0) * 1000) / 10 })), chart_unit: '%', note: `${FLEET_NOTE} No máximo 36 meses.` };
    },
  },
  {
    key: 'kpi_tempo_parado', module: KPI_MODULE, title: 'Tempo parado e ociosidade por carro', perms: ['frota.ver'], needs: 'fleet_vehicles',
    columns: [['Placa', 'text'], ['Modelo', 'text'], ['Categoria', 'text'], ['Unidade', 'text'], ['Situação', 'text'], ['Última devolução', 'date'], ['Parado há (dias)', 'int'],
      ['Dias na frota', 'int'], ['Dias locados', 'int'], ['Dias em oficina', 'int'], ['Dias ociosos', 'int'], ['Ociosidade', 'pct']],
    run(cid, p, actor) {
      const { only, units } = vehicleFilter(cid, actor, null);
      const f = fleetList(cid, p, only, units); const t = today();
      const last = new Map(db.prepare("SELECT vehicle_id, MAX(returned_at) AS d FROM fleet_uses WHERE company_id = ? AND kind IN ('locacao','substituto') AND returned_at IS NOT NULL GROUP BY vehicle_id").all(cid).map((x) => [x.vehicle_id, x.d]));
      const open = new Set(db.prepare('SELECT vehicle_id FROM fleet_uses WHERE company_id = ? AND returned_at IS NULL').pluck().all(cid));
      const veh = new Map(db.prepare('SELECT id, purchase_date, created_at FROM fleet_vehicles WHERE company_id = ?').all(cid).map((v) => [v.id, v]));
      const rows = f.list.filter((v) => !['vendido', 'inativo'].includes(v.status)).map((v) => {
        const lr = last.get(v.id) || null; const vv = veh.get(v.id) || {};
        const since = lr || vv.purchase_date || (vv.created_at ? today(vv.created_at * 1000) : null);
        const parado = !open.has(v.id) && ['disponivel', 'reservado'].includes(v.status) && since && since <= t ? daysIncl(since, t) - 1 : 0;
        return [v.plate, v.model || '', v.category || '', v.unit_label, v.status, lr || '', parado, v.active_days, v.rented_days, v.workshop_days, v.idle_days, ratio(v.idle_days, v.active_days)];
      }).sort((a, b) => b[6] - a[6] || b[10] - a[10]);
      return { rows, chart: rows.filter((r) => r[6] > 0).slice(0, 15).map((r) => ({ label: r[0], value: r[6] })), chart_unit: 'dias', note: '"Parado há" conta os dias desde a última devolução (ou desde a compra/cadastro) para carro disponível ou reservado sem saída em aberto. Ociosos = dias na frota − locados − em oficina. Vendidos e inativos não aparecem.' };
    },
  },
  {
    key: 'kpi_funil', module: KPI_MODULE, title: 'Funil comercial: pedido → aprovado → pago → contrato, por canal e vendedor', perms: ['painel.ver'], needs: 'reservation_requests',
    columns: FUNNEL_COLS('Canal / vendedor'),
    run(cid, p, actor) {
      const units = commercialUnits(cid, actor, p.unit_id || null);
      const r = funnel(cid, p, units);
      const rows = [...r.por.map((g) => funnelLine(g.label, g)), ...(r.por.length > 1 ? [funnelLine('Total', r.total)] : [])];
      return { rows, chart: r.por.map((g) => ({ label: g.label, value: g.pedidos })), chart_unit: 'pedidos', note: `Pedidos criados no período (pela data do pedido); situação atual de cada um. Vendedor = quem criou o pedido; Site e Lion são canais. "Perdidos" = rejeitados, cancelados ou expirados.${units ? ` ${UNIT_NOTE}` : ''}` };
    },
  },
  {
    key: 'kpi_funil_unidade', module: KPI_MODULE, title: 'Funil comercial por unidade (unidade do pedido)', perms: ['painel.ver'], needs: 'reservation_requests',
    columns: FUNNEL_COLS('Unidade'),
    run(cid, p, actor) {
      const units = commercialUnits(cid, actor, p.unit_id || null);
      const names = unitNames(cid);
      const r = funnel(cid, p, units, (x) => names.get(x.unit_id) || 'Sem unidade');
      const rows = [...r.por.map((g) => funnelLine(g.label, g)), ...(r.por.length > 1 ? [funnelLine('Total', r.total)] : [])];
      return { rows, chart: r.por.map((g) => ({ label: g.label, value: g.pedidos })), chart_unit: 'pedidos', note: `Pedidos criados no período, agrupados pela unidade do pedido. ${UNIT_NOTE}` };
    },
  },
  {
    key: 'kpi_contratos_unidade', module: KPI_MODULE, title: 'Contratos emitidos por unidade', perms: ['contratos.ver', 'painel.ver'], needs: 'contracts',
    columns: [['Unidade', 'text'], ['Contratos emitidos', 'int'], ['Aceitos/assinados', 'int'], ['Cancelados', 'int'], ['Valor (não cancelados)', 'money'], ['Ticket médio', 'money']],
    run(cid, p, actor) {
      const units = commercialUnits(cid, actor, p.unit_id || null);
      const rows = contractsByUnit(cid, p, units);
      const tot = rows.reduce((a, r) => [a[0] + r[1], a[1] + r[2], a[2] + r[3], a[3] + r[4]], [0, 0, 0, 0]);
      if (rows.length > 1) rows.push(['Total', tot[0], tot[1], tot[2], tot[3], tot[0] - tot[2] > 0 ? Math.round(tot[3] / (tot[0] - tot[2])) : null]);
      return { rows, chart: rows.filter((r) => r[0] !== 'Total').map((r) => ({ label: r[0], value: r[1] })), chart_unit: 'contratos', note: `Contratos pela data de emissão. ${UNIT_NOTE} Aceito/assinado = aceite eletrônico ou contrato assinado anexado.` };
    },
  },
  {
    key: 'kpi_clientes_mensal', module: KPI_MODULE, title: 'Clientes por mês: novos × recorrentes e ticket por cliente (faturas)', perms: ['faturamento.ver'], needs: 'invoices',
    columns: [['Mês', 'text'], ['Clientes faturados', 'int'], ['Novos', 'int'], ['Recorrentes', 'int'], ['Recorrência', 'pct'], ['Faturado', 'money'], ['Ticket por cliente', 'money']],
    run(cid, p, actor) {
      const units = commercialUnits(cid, actor, p.unit_id || null); // 113
      const rows = monthsBetween(p.from, p.to).slice(-36).map((m) => {
        const a = `${m}-01` < p.from ? p.from : `${m}-01`; const b = monthEnd(m) > p.to ? p.to : monthEnd(m);
        const s = clientStats(cid, { from: a, to: b }, p.entity_id || null, units);
        return [m, s.clientes, s.novos, s.recorrentes, s.recorrencia, s.faturado_cents, s.ticket_cliente_cents];
      });
      return { rows, chart: rows.map((r) => ({ label: r[0], value: r[1] })), chart_unit: 'clientes', note: `Cliente = CPF/CNPJ das faturas não canceladas. Novo = primeira fatura de toda a história no mês; recorrente = já tinha fatura antes.${units ? ` ${INVOICE_UNIT_NOTE}` : ''}` };
    },
  },
  {
    key: 'kpi_clientes', module: KPI_MODULE, title: 'Clientes: faturado no período, histórico (LTV realizado) e recorrência', perms: ['faturamento.ver'], needs: 'invoices',
    columns: [['Cliente', 'text'], ['CPF/CNPJ', 'text'], ['Primeira fatura', 'date'], ['Última fatura', 'date'], ['Faturas no período', 'int'], ['Faturado no período', 'money'], ['Faturas na história', 'int'], ['Meses com fatura', 'int'], ['Faturado na história (LTV)', 'money'], ['Ticket médio por fatura', 'money']],
    run(cid, p, actor) {
      const units = commercialUnits(cid, actor, p.unit_id || null); // 113
      const m = new Map();
      for (const i of invoiceRows(cid, p.entity_id || null, units)) {
        const k = docKey(i.customer_doc);
        if (!m.has(k)) m.set(k, { name: i.customer_name, doc: i.customer_doc, first: i.issue_date, last: i.issue_date, n: 0, tot: 0, np: 0, totp: 0, months: new Set() });
        const c = m.get(k);
        if (i.issue_date < c.first) c.first = i.issue_date;
        if (i.issue_date > c.last) { c.last = i.issue_date; c.name = i.customer_name; }
        c.n += 1; c.tot += i.total_cents; c.months.add(i.issue_date.slice(0, 7));
        if (i.issue_date >= p.from && i.issue_date <= p.to) { c.np += 1; c.totp += i.total_cents; }
      }
      const rows = [...m.values()].filter((c) => c.np).sort((a, b) => b.totp - a.totp)
        .map((c) => [c.name, fmtDoc(c.doc), c.first, c.last, c.np, c.totp, c.n, c.months.size, c.tot, Math.round(c.tot / c.n)]);
      return { rows, chart: rows.slice(0, 15).map((r) => ({ label: r[0], value: r[5] })), note: `Clientes com fatura no período, do maior para o menor. "História" = todas as faturas não canceladas do cliente (CPF/CNPJ).${units ? ` ${INVOICE_UNIT_NOTE}` : ''}` };
    },
  },
  {
    key: 'kpi_inadimplencia', module: KPI_MODULE, title: 'Inadimplência das faturas por mês de vencimento', perms: ['faturamento.ver'], needs: 'invoices',
    columns: [['Mês de vencimento', 'text'], ['Faturas vencidas', 'int'], ['Valor vencido', 'money'], ['Pago', 'money'], ['Em aberto', 'money'], ['Faturas em aberto', 'int'], ['Inadimplência', 'pct'],
      ['Títulos migrados vencidos', 'int'], ['Migrados: valor vencido', 'money'], ['Migrados: em aberto', 'money']], // 214 (P-209i): as três últimas já estão somadas nas colunas de valor
    run(cid, p, actor) {
      const units = commercialUnits(cid, actor, p.unit_id || null); // 113
      const rows = monthsBetween(p.from, p.to).slice(-36).map((m) => {
        const a = `${m}-01` < p.from ? p.from : `${m}-01`; const b = monthEnd(m) > p.to ? p.to : monthEnd(m);
        const s = overdueStats(cid, { from: a, to: b }, p.entity_id || null, units);
        return [m, s.faturas, s.vencidas_cents, s.pago_cents, s.aberto_cents, s.faturas_abertas, s.inadimplencia, s.migrados.titulos, s.migrados.vencidas_cents, s.migrados.aberto_cents];
      });
      return { rows, chart: rows.map((r) => ({ label: r[0], value: r[4] })), note: `Faturas emitidas na plataforma e títulos a receber migrados do sistema anterior, com vencimento até ontem (não cancelados). Inadimplência = em aberto ÷ valor vencido; "Valor vencido", "Pago" e "Em aberto" já somam os migrados (as três últimas colunas mostram só a parte migrada). Situação de hoje: o que foi pago depois do vencimento conta como pago.${p.entity_id ? ' Com o filtro de empresa (CNPJ) os títulos migrados ficam de fora: eles não guardam o CNPJ emissor.' : ''} A Diretoria usa outra conta (vencido ÷ vencido + a vencer em 180 dias, sobre as cobranças em aberto do Financeiro).${units ? ` ${INVOICE_UNIT_NOTE}` : ''}` };
    },
  },
  {
    key: 'kpi_faturamento_unidade', module: KPI_MODULE, title: 'Faturamento, clientes e inadimplência por unidade (113)', perms: ['faturamento.ver'], needs: 'invoices',
    columns: [['Unidade', 'text'], ['Faturas emitidas', 'int'], ['Faturado', 'money'], ['Ticket por fatura', 'money'], ['Clientes faturados', 'int'], ['Clientes novos', 'int'],
      ['Recebido (pagas no período)', 'money'], ['Vencido no período', 'money'], ['Em aberto', 'money'], ['Inadimplência', 'pct']],
    run(cid, p, actor) {
      const units = commercialUnits(cid, actor, p.unit_id || null);
      const rows = invoicesByUnit(cid, p, p.entity_id || null, units);
      return { rows, chart: rows.filter((r) => r[0] !== 'Total').map((r) => ({ label: r[0], value: r[2] })), note: `Faturas não canceladas: emitidas pela data de emissão, recebidas pela data do pagamento, vencidas com vencimento no período e até ontem. ${INVOICE_UNIT_NOTE} No Total, cada cliente conta uma vez.` };
    },
  },
];
for (const r of kpiReports) if (!REPORTS.some((x) => x.key === r.key)) REPORTS.push(r);
export const KPI_KEYS = kpiReports.map((r) => r.key);

// ========================================================================== COMPARATIVO PERÍODO × PERÍODO
/** Indicadores principais de um intervalo (só os blocos que a pessoa pode ver). */
function snapshot(cid, actor, range, { only, entityId, units = null, frotaUnits = undefined }) {
  const out = [];
  const add = (bloco, key, label, type, value, better = 'up', nota = null) => out.push({ bloco, key, label, type, value, better, ...(nota ? { nota } : {}) }); // 214: nota = a conta explicada na tela
  if (can(actor, 'frota.ver') && has('fleet_vehicles')) {
    const f = fleetList(cid, range, only, frotaUnits); const a = fleetAgg(f.list, daysIncl(f.from, f.to));
    add('Frota', 'frota_media', 'Frota média (carros)', 'num', a.frota_media);
    add('Frota', 'ocupacao', 'Ocupação', 'pct', a.ocupacao);
    add('Frota', 'ocupacao_operacional', 'Ocupação sem oficina', 'pct', a.ocupacao_operacional);
    add('Frota', 'dias_oficina', 'Carro-dias em oficina', 'int', a.dias_oficina, 'down');
    add('Frota', 'dias_ociosos', 'Carro-dias ociosos', 'int', a.dias_ociosos, 'down');
    if (anyOf(actor, FLEET_MONEY)) {
      add('Frota', 'receita_frota', 'Receita da frota', 'money', a.receita_cents);
      add('Frota', 'diaria_media', 'Diária média', 'money', a.diaria_media_cents);
      add('Frota', 'revpac', 'RevPAC (receita por carro-dia)', 'money', a.revpac_cents);
      add('Frota', 'custo_km', 'Custo operacional por km', 'money', a.custo_km_cents, 'down');
    }
  }
  if (can(actor, 'painel.ver') && has('reservation_requests')) {
    const g = funnel(cid, range, units).total;
    add('Comercial', 'pedidos', 'Pedidos de reserva', 'int', g.pedidos);
    add('Comercial', 'confirmados', 'Reservas confirmadas (pagas)', 'int', g.confirmados);
    add('Comercial', 'conv_confirmado', 'Conversão pedido → confirmado', 'pct', g.conv_confirmado);
    add('Comercial', 'contratos', 'Contratos emitidos', 'int', g.contratos);
    add('Comercial', 'conv_contrato', 'Conversão pedido → contrato', 'pct', g.conv_contrato);
    add('Comercial', 'valor_confirmado', 'Valor das reservas confirmadas', 'money', g.valor_confirmado);
  }
  // 113: o faturamento filtra pela unidade da fatura (units = escopo do restrito ∩ unidade escolhida; null = como antes)
  if (can(actor, 'faturamento.ver') && has('invoices')) {
    const ui = unitIn(INVOICE_UNIT_SQL, units);
    const fat = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS v FROM invoices WHERE company_id = ? AND status != 'cancelada' AND issue_date BETWEEN ? AND ? ${entityId ? 'AND entity_id = ?' : ''}${ui}`)
      .get(cid, range.from, range.to, ...(entityId ? [Number(entityId)] : []));
    const rec = db.prepare(`SELECT COALESCE(SUM(total_cents), 0) FROM invoices WHERE company_id = ? AND status = 'paga' AND paid_at BETWEEN ? AND ? ${entityId ? 'AND entity_id = ?' : ''}${ui}`)
      .pluck().get(cid, range.from, range.to, ...(entityId ? [Number(entityId)] : []));
    const c = clientStats(cid, range, entityId, units); const o = overdueStats(cid, range, entityId, units);
    add('Faturamento e clientes', 'faturado', 'Faturado (emitido)', 'money', fat.v);
    add('Faturamento e clientes', 'recebido', 'Recebido (faturas pagas no período)', 'money', rec);
    add('Faturamento e clientes', 'ticket_fatura', 'Ticket médio por fatura', 'money', fat.n ? Math.round(fat.v / fat.n) : null);
    add('Faturamento e clientes', 'clientes', 'Clientes faturados', 'int', c.clientes);
    add('Faturamento e clientes', 'novos', 'Clientes novos', 'int', c.novos);
    add('Faturamento e clientes', 'recorrencia', 'Recorrência (clientes que já tinham fatura)', 'pct', c.recorrencia);
    add('Faturamento e clientes', 'ticket_cliente', 'Faturado por cliente', 'money', c.ticket_cliente_cents);
    add('Faturamento e clientes', 'inadimplencia', 'Inadimplência (faturas e títulos migrados vencidos no período, em aberto)', 'pct', o.inadimplencia, 'down', overdueExplain(o)); // 214 (P-209i)
  }
  return out;
}
const delta = (a, b) => (a == null || b == null ? { abs: null, pct: null } : { abs: a - b, pct: b ? Math.round(((a - b) / Math.abs(b)) * 1000) / 10 : null });
/** Comparativo: período escolhido × período anterior × mesmo período do ano anterior. */
export function indicators(cid, actor, f = {}) {
  // 193 (P-183a): ?regional=<id> — os três blocos (frota, comercial, faturamento e clientes) leem o escopo de unidade;
  // com a regional aberta o escopo vira "as unidades da pessoa ∩ as da regional" (nunca amplia; sem unidade fica de fora).
  const reg = regionalDaConsulta(cid, f.regional);
  const out = comRegional193(reg, () => indicadoresBase(cid, actor, f));
  return reg ? { ...out, regional: { id: reg.id, nome: reg.nome, aplicada: true } } : out;
}
function indicadoresBase(cid, actor, f = {}) {
  const u = reportsViewer(actor);
  const range = rangeOf(f);
  const { only, units: frotaUnits } = vehicleFilter(cid, actor, f.unit_id || null);
  if (f.entity_id && !db.prepare('SELECT 1 FROM legal_entities WHERE id = ? AND company_id = ?').get(Number(f.entity_id), cid)) throw notFound('Empresa (CNPJ) não encontrada');
  const units = commercialUnits(cid, actor, f.unit_id || null);
  const opts = { only, entityId: f.entity_id || null, units, frotaUnits }; // 203 (P-183l): frotaUnits = unidades de quem pede, para a rentabilidade
  const cmp = compareRanges(range);
  let cur; let prev; let yoy;
  faturasDaMontagem = new Map(); // 216: as três fotos abaixo leem a mesma lista de faturas uma vez só (ver invoiceRows)
  try {
    cur = snapshot(cid, actor, range, opts);
    prev = new Map(snapshot(cid, actor, cmp.anterior, opts).map((x) => [x.key, x.value]));
    yoy = new Map(snapshot(cid, actor, cmp.ano_anterior, opts).map((x) => [x.key, x.value]));
  } finally { faturasDaMontagem = null; }
  const items = cur.map((x) => {
    const p = prev.get(x.key) ?? null; const y = yoy.get(x.key) ?? null;
    const dp = delta(x.value, p); const dy = delta(x.value, y);
    const judge = (d) => (d.abs == null || d.abs === 0 ? 'igual' : (d.abs > 0) === (x.better === 'up') ? 'melhor' : 'pior');
    return { ...x, atual: x.value, anterior: p, ano_anterior: y, var_anterior: dp, var_ano_anterior: dy, sinal_anterior: judge(dp), sinal_ano_anterior: judge(dy) };
  });
  const missing = [];
  if (!can(actor, 'frota.ver')) missing.push('Frota (precisa de "Frota: ver")');
  else if (!anyOf(actor, FLEET_MONEY)) missing.push('valores da frota (precisa de "Painel executivo" ou "Financeiro: ver")');
  if (!can(actor, 'painel.ver')) missing.push('Comercial (precisa de "Painel executivo: ver")');
  if (!can(actor, 'faturamento.ver')) missing.push('Faturamento e clientes (precisa de "Faturamento: ver")');
  return { ...range, anterior: cmp.anterior, ano_anterior: cmp.ano_anterior, unit_id: f.unit_id ? Number(f.unit_id) : null, entity_id: f.entity_id ? Number(f.entity_id) : null, items, sem_acesso: missing, user: u.name };
}
const fmtVal = (v, t, numeric) => {
  if (v == null) return '';
  if (t === 'money') return numeric ? Number((v / 100).toFixed(2)) : dec(v);
  if (t === 'pct') return numeric ? Math.round(v * 10000) / 100 : `${(Math.round(v * 1000) / 10).toString().replace('.', ',')}%`;
  if (t === 'num') return numeric ? v : String(v).replace('.', ',');
  return numeric ? v : String(v);
};
function fileOut(base, fmt, data, sheet) {
  if (fmt === 'xlsx') return { mime: XLSX_MIME, name: `${base}.xlsx`, body: writeXlsx(data, sheet) };
  if (fmt === 'csv') return { mime: 'text/csv; charset=utf-8', name: `${base}.csv`, body: toCsv(data.map((r) => r.map((c) => (typeof c === 'number' && !Number.isInteger(c) ? String(c).replace('.', ',') : c)))) };
  throw fail('FORMATO_INVALIDO', 'Formato inválido (use csv ou xlsx)');
}
export function indicatorsFile(cid, actor, fmt, f = {}) {
  const r = indicators(cid, actor, f);
  const numeric = fmt === 'xlsx';
  const pv = (d) => (d.pct == null ? '' : numeric ? d.pct : `${String(d.pct).replace('.', ',')}%`);
  const head = headerRows(f, [['Relatório', 'Indicadores da locadora (comparativo)'], ['Período', `${brDate(r.from)} a ${brDate(r.to)}`], ['Empresa', entityLabel(cid, f.entity_id)], ['Unidade', unitLabel(cid, actor, f.unit_id)], ...(r.regional ? [['Regional', r.regional.nome]] : []),
    ['Comparado com', `${brDate(r.anterior.from)} a ${brDate(r.anterior.to)} e ${brDate(r.ano_anterior.from)} a ${brDate(r.ano_anterior.to)}`]], actor.user); // cabeçalho padrão (131), só com ?cabecalho=1
  const data = [...head, ['Bloco', 'Indicador', `Atual (${brDate(r.from)} a ${brDate(r.to)})`, `Período anterior (${brDate(r.anterior.from)} a ${brDate(r.anterior.to)})`, 'Variação % (anterior)', `Ano anterior (${brDate(r.ano_anterior.from)} a ${brDate(r.ano_anterior.to)})`, 'Variação % (ano anterior)', 'Unidade de medida'],
    ...r.items.map((x) => [x.bloco, x.label, fmtVal(x.atual, x.type, numeric), fmtVal(x.anterior, x.type, numeric), pv(x.var_anterior), fmtVal(x.ano_anterior, x.type, numeric), pv(x.var_ano_anterior), x.type === 'money' ? 'R$' : x.type === 'pct' ? '%' : 'quantidade'])];
  audit(cid, who(actor.user), 'bi.indicadores_exportados', 'report', null, { formato: fmt, de: r.from, ate: r.to, unidade: r.unit_id, cnpj: r.entity_id });
  return fileOut(`indicadores_${r.from}_${r.to}`, fmt, data, 'Indicadores');
}

// ========================================================================== METAS
export const GOAL_SCOPES = { empresa: 'Empresa (grupo todo)', cnpj: 'CNPJ do grupo', unidade: 'Unidade', vendedor: 'Vendedor (usuário)' };
export const GOAL_INDICATORS = {
  faturamento: { label: 'Faturamento emitido', type: 'money', scopes: ['empresa', 'cnpj', 'unidade'], perms: ['faturamento.ver'] },
  receita_reservas: { label: 'Receita das reservas (pagamentos confirmados)', type: 'money', scopes: ['empresa', 'vendedor', 'unidade'], perms: ['painel.ver'] },
  reservas_confirmadas: { label: 'Reservas confirmadas (pagas)', type: 'int', scopes: ['empresa', 'vendedor', 'unidade'], perms: ['painel.ver'] },
  contratos: { label: 'Contratos emitidos', type: 'int', scopes: ['empresa', 'cnpj', 'vendedor', 'unidade'], perms: ['painel.ver', 'contratos.ver'] },
  ocupacao: { label: 'Ocupação da frota', type: 'pct', scopes: ['empresa', 'unidade'], perms: ['frota.ver'] },
  receita_frota: { label: 'Receita da frota', type: 'money', scopes: ['empresa', 'unidade'], perms: FLEET_MONEY },
};
const validMonth = (v) => { const s = String(v || '').trim(); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) throw fail('MES_INVALIDO', 'Mês inválido (use AAAA-MM)'); return s; };
function parseTarget(v, type) {
  const s = String(v ?? '').replace(/[R$%\s]/g, '');
  if (!s) throw fail('META_INVALIDA', 'Informe o valor da meta');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s);
  if (!Number.isFinite(n) || n <= 0) throw fail('META_INVALIDA', 'A meta precisa ser um número maior que zero');
  if (type === 'money') { if (n >= 1e10) throw fail('META_INVALIDA', 'Meta alta demais'); return Math.round(n * 100); }
  if (type === 'int') { if (!Number.isInteger(n) || n > 1e7) throw fail('META_INVALIDA', 'A meta precisa ser um número inteiro'); return n; }
  if (n > 100) throw fail('META_INVALIDA', 'Percentual entre 0 e 100');
  return Math.round(n * 10) / 10;
}
function scopeLabel(cid, scope, id) {
  if (scope === 'empresa') return 'Empresa (grupo todo)';
  if (scope === 'cnpj') { const e = db.prepare('SELECT fantasia, razao, cnpj FROM legal_entities WHERE id = ? AND company_id = ?').get(id, cid); return e ? `${e.fantasia || e.razao} · ${fmtDoc(e.cnpj)}` : '—'; }
  if (scope === 'unidade') return db.prepare('SELECT name FROM units WHERE id = ? AND company_id = ?').pluck().get(id, cid) || '—';
  return db.prepare('SELECT name FROM users WHERE id = ? AND company_id = ?').pluck().get(id, cid) || '—';
}
function cleanScope(cid, actor, scope, rawId) {
  if (!GOAL_SCOPES[scope]) throw fail('ESCOPO_INVALIDO', 'Escolha empresa, CNPJ, unidade ou vendedor');
  if (scope === 'empresa') { if (scopeOf(actor, cid)) throw new PermissionError('Funcionário restrito às suas unidades só cadastra metas das suas unidades'); return null; }
  const id = Number(rawId);
  if (!id) throw fail('ESCOPO_INVALIDO', `Escolha ${scope === 'cnpj' ? 'o CNPJ' : scope === 'unidade' ? 'a unidade' : 'o vendedor'}`);
  const ok = scope === 'cnpj' ? db.prepare('SELECT 1 FROM legal_entities WHERE id = ? AND company_id = ?').get(id, cid)
    : scope === 'unidade' ? db.prepare('SELECT 1 FROM units WHERE id = ? AND company_id = ?').get(id, cid)
      : db.prepare('SELECT 1 FROM users WHERE id = ? AND company_id = ? AND active = 1').get(id, cid);
  if (!ok) throw notFound('Escopo da meta não encontrado');
  const sc = scopeOf(actor, cid);
  if (sc && scope !== 'unidade') throw new PermissionError('Funcionário restrito às suas unidades só cadastra metas das suas unidades');
  if (sc && !sc.includes(id)) throw notFound('Unidade não encontrada (ou fora das suas unidades)');
  return id;
}
/** Realizado da meta no intervalo (mesmas fontes dos relatórios). */
export function goalActual(cid, g, { from, to }) {
  const a = startTs(from), b = endTs(to);
  switch (g.indicator) {
    case 'faturamento':
      return has('invoices') ? db.prepare(`SELECT COALESCE(SUM(total_cents), 0) FROM invoices WHERE company_id = ? AND status != 'cancelada' AND issue_date BETWEEN ? AND ? ${g.scope === 'cnpj' ? 'AND entity_id = ?' : ''}${g.scope === 'unidade' ? unitIn(INVOICE_UNIT_SQL, [g.scope_id]) : ''}`)
        .pluck().get(cid, from, to, ...(g.scope === 'cnpj' ? [g.scope_id] : [])) : 0;
    case 'receita_reservas':
    case 'reservas_confirmadas': {
      if (!has('payments')) return 0;
      const sel = g.indicator === 'receita_reservas' ? 'COALESCE(SUM(p.amount_cents), 0)' : 'COUNT(DISTINCT p.request_id)';
      return db.prepare(`SELECT ${sel} FROM payments p JOIN reservation_requests r ON r.id = p.request_id WHERE p.company_id = ? AND p.status IN ('pago', 'conciliado') AND p.paid_at >= ? AND p.paid_at < ?
        ${g.scope === 'vendedor' ? "AND r.created_by_type = 'user' AND r.created_by_id = ?" : ''}${g.scope === 'unidade' ? unitIn(RESV_UNIT_SQL, [g.scope_id]) : ''}`).pluck().get(cid, a, b, ...(g.scope === 'vendedor' ? [String(g.scope_id)] : []));
    }
    case 'contratos': {
      if (!has('contracts')) return 0;
      if (g.scope === 'unidade') {
        return db.prepare(`SELECT COUNT(*) FROM contracts k LEFT JOIN reservation_requests r ON r.id = k.reservation_id AND r.company_id = k.company_id
          WHERE k.company_id = ? AND k.status != 'cancelado' AND k.created_at >= ? AND k.created_at < ?${unitIn(CONTRACT_UNIT_SQL, [g.scope_id])}`).pluck().get(cid, a, b);
      }
      const cond = g.scope === 'vendedor' ? 'AND created_by = ?' : g.scope === 'cnpj' ? 'AND entity_id = ?' : '';
      return db.prepare(`SELECT COUNT(*) FROM contracts WHERE company_id = ? AND status != 'cancelado' AND created_at >= ? AND created_at < ? ${cond}`).pluck().get(cid, a, b, ...(cond ? [g.scope_id] : []));
    }
    case 'ocupacao':
    case 'receita_frota': {
      const only = g.scope === 'unidade' ? new Set(db.prepare('SELECT id FROM fleet_vehicles WHERE company_id = ? AND unit_id = ?').pluck().all(cid, g.scope_id)) : null;
      const ag = fleetAgg(fleetList(cid, { from, to }, only).list);
      return g.indicator === 'ocupacao' ? (ag.ocupacao == null ? null : Math.round(ag.ocupacao * 1000) / 10) : ag.receita_cents;
    }
    default: return null;
  }
}
function canSeeGoal(cid, actor, g, sc) {
  const def = GOAL_INDICATORS[g.indicator]; if (!def) return false;
  if (g.scope === 'vendedor' && g.scope_id === actor.user.id) return true; // a própria meta
  if (!anyOf(actor, ['relatorios.ver', 'painel.ver', 'metas.gerenciar']) || !anyOf(actor, def.perms)) return false;
  if (sc) return g.scope === 'unidade' && sc.includes(g.scope_id);
  return true;
}
function shapeGoal(cid, g, t = today()) {
  const def = GOAL_INDICATORS[g.indicator];
  const from = `${g.month}-01`; const end = monthEnd(g.month);
  const future = from > t; const current = !future && end >= t;
  const actual = future ? null : goalActual(cid, g, { from, to: current ? t : end });
  const pct = actual == null || !g.target ? null : Math.round((actual / g.target) * 1000) / 10;
  let projection = null;
  if (current && actual != null && def.type !== 'pct') projection = Math.round(actual * daysIncl(from, end) / daysIncl(from, t));
  const ref = def.type === 'pct' ? actual : (projection ?? actual);
  const status = future ? 'futura' : actual != null && actual >= g.target ? 'atingida' : current ? (ref != null && ref >= g.target ? 'no_ritmo' : 'abaixo_do_ritmo') : 'nao_atingida';
  return {
    id: g.id, month: g.month, indicator: g.indicator, indicator_label: def.label, type: def.type, scope: g.scope, scope_label: scopeLabel(cid, g.scope, g.scope_id), scope_id: g.scope_id,
    target: g.target, actual, pct, projection, status, notes: g.notes, active: !!g.active, created_at: g.created_at, updated_at: g.updated_at,
  };
}
export const GOAL_STATUS = { atingida: 'Atingida', no_ritmo: 'No ritmo', abaixo_do_ritmo: 'Abaixo do ritmo', nao_atingida: 'Não atingida', futura: 'Ainda não começou' };
export function listGoals(cid, actor, { month = '', all = '' } = {}) {
  const u = human(actor);
  const m = month ? validMonth(month) : today().slice(0, 7);
  const sc = scopeOf(actor, cid);
  const rows = db.prepare(`SELECT * FROM bi_goals WHERE company_id = ? AND month = ? ${truthy(all) ? '' : 'AND active = 1'} ORDER BY indicator, scope, scope_id, id`).all(cid, m)
    .filter((g) => canSeeGoal(cid, actor, g, sc));
  const list = rows.map((g) => ({ ...shapeGoal(cid, g), mine: g.scope === 'vendedor' && g.scope_id === u.id }));
  return { month: m, list: list.map((g) => ({ ...g, status_label: GOAL_STATUS[g.status] })), can_manage: can(actor, 'metas.gerenciar') };
}
function goalRow(cid, id) {
  const g = db.prepare('SELECT * FROM bi_goals WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!g) throw notFound('Meta não encontrada');
  return g;
}
export function createGoal(cid, actor, b = {}) {
  const u = goalsManager(actor);
  const def = GOAL_INDICATORS[b.indicator];
  if (!def) throw fail('INDICADOR_INVALIDO', 'Escolha o indicador da meta');
  if (!anyOf(actor, def.perms)) throw new PermissionError(`Sem permissão para ver o indicador "${def.label}": não dá para cadastrar a meta`);
  const scope = b.scope || 'empresa';
  if (!def.scopes.includes(scope)) throw fail('ESCOPO_INVALIDO', `"${def.label}" aceita meta por: ${def.scopes.map((s) => GOAL_SCOPES[s]).join(', ')}`);
  const scopeId = cleanScope(cid, actor, scope, b.scope_id);
  const month = validMonth(b.month);
  const target = parseTarget(b.target, def.type);
  if (db.prepare('SELECT 1 FROM bi_goals WHERE company_id = ? AND month = ? AND indicator = ? AND scope = ? AND IFNULL(scope_id, 0) = ? AND active = 1').get(cid, month, b.indicator, scope, scopeId || 0)) {
    throw fail('META_REPETIDA', 'Já existe meta ativa para esse indicador, mês e escopo: altere a existente');
  }
  const t = now();
  const id = Number(db.prepare('INSERT INTO bi_goals (company_id, month, indicator, scope, scope_id, target, notes, active, created_by, created_at, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)')
    .run(cid, month, b.indicator, scope, scopeId, target, txt(b.notes, 500), u.id, t, u.id, t).lastInsertRowid);
  audit(cid, who(u), 'bi.meta_criada', 'bi_goal', id, { mes: month, indicador: b.indicator, escopo: scope, escopo_id: scopeId, meta: target });
  return shapeGoal(cid, goalRow(cid, id));
}
export function updateGoal(cid, actor, id, b = {}) {
  const u = goalsManager(actor);
  const g = goalRow(cid, id);
  const sc = scopeOf(actor, cid);
  if (sc && !(g.scope === 'unidade' && sc.includes(g.scope_id))) throw notFound('Meta não encontrada');
  if (!anyOf(actor, GOAL_INDICATORS[g.indicator].perms)) throw new PermissionError('Sem permissão para o indicador desta meta');
  const next = { target: g.target, notes: g.notes, active: g.active };
  if (b.target !== undefined) next.target = parseTarget(b.target, GOAL_INDICATORS[g.indicator].type);
  if (b.notes !== undefined) next.notes = txt(b.notes, 500);
  if (b.active !== undefined) {
    next.active = truthy(b.active) ? 1 : 0;
    if (next.active && !g.active && db.prepare('SELECT 1 FROM bi_goals WHERE company_id = ? AND month = ? AND indicator = ? AND scope = ? AND IFNULL(scope_id, 0) = ? AND active = 1 AND id != ?').get(cid, g.month, g.indicator, g.scope, g.scope_id || 0, g.id)) {
      throw fail('META_REPETIDA', 'Já existe outra meta ativa para esse indicador, mês e escopo');
    }
  }
  db.prepare('UPDATE bi_goals SET target = ?, notes = ?, active = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(next.target, next.notes, next.active, u.id, now(), g.id);
  audit(cid, who(u), next.active ? 'bi.meta_alterada' : 'bi.meta_desativada', 'bi_goal', g.id, { de: { meta: g.target, ativa: !!g.active }, para: { meta: next.target, ativa: !!next.active } });
  return shapeGoal(cid, goalRow(cid, g.id));
}
/** Copia as metas ativas de um mês para outro (as que já existem no destino ficam como estão). */
export function copyGoals(cid, actor, b = {}) {
  const u = goalsManager(actor);
  const from = validMonth(b.from_month); const to = validMonth(b.to_month);
  if (from === to) throw fail('MES_INVALIDO', 'Escolha meses diferentes');
  const sc = scopeOf(actor, cid);
  const src = db.prepare('SELECT * FROM bi_goals WHERE company_id = ? AND month = ? AND active = 1').all(cid, from)
    .filter((g) => anyOf(actor, GOAL_INDICATORS[g.indicator]?.perms || []) && (!sc || (g.scope === 'unidade' && sc.includes(g.scope_id))));
  let copied = 0; let skipped = 0; const t = now();
  db.transaction(() => {
    for (const g of src) {
      if (db.prepare('SELECT 1 FROM bi_goals WHERE company_id = ? AND month = ? AND indicator = ? AND scope = ? AND IFNULL(scope_id, 0) = ? AND active = 1').get(cid, to, g.indicator, g.scope, g.scope_id || 0)) { skipped += 1; continue; }
      db.prepare('INSERT INTO bi_goals (company_id, month, indicator, scope, scope_id, target, notes, active, created_by, created_at, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)')
        .run(cid, to, g.indicator, g.scope, g.scope_id, g.target, g.notes, u.id, t, u.id, t);
      copied += 1;
    }
  })();
  audit(cid, who(u), 'bi.metas_copiadas', 'bi_goal', null, { de: from, para: to, copiadas: copied, ja_existiam: skipped });
  return { copied, skipped };
}

// ========================================================================== RELATÓRIOS SALVOS (construtor)
export const PERIOD_PRESETS = { mes_atual: 'Mês atual (até hoje)', mes_anterior: 'Mês anterior', ultimos_7: 'Últimos 7 dias', ultimos_30: 'Últimos 30 dias', ultimos_90: 'Últimos 90 dias', ano_atual: 'Ano atual (até hoje)', ano_anterior: 'Ano anterior', fixo: 'Datas fixas' };
export const FILTER_OPS = { contem: 'contém', igual: 'igual a', diferente: 'diferente de', maior: 'maior que', menor: 'menor que', maior_igual: 'maior ou igual a', menor_igual: 'menor ou igual a' };
/** Datas do período relativo na data de hoje (Cuiabá). */
export function resolvePeriod(cfg, t = today()) {
  const y = Number(t.slice(0, 4));
  switch (cfg.period) {
    case 'mes_anterior': { const d = new Date(Date.UTC(y, Number(t.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7); return { from: `${d}-01`, to: monthEnd(d) }; }
    case 'ultimos_7': return { from: addDays(t, -6), to: t };
    case 'ultimos_30': return { from: addDays(t, -29), to: t };
    case 'ultimos_90': return { from: addDays(t, -89), to: t };
    case 'ano_atual': return { from: `${y}-01-01`, to: t };
    case 'ano_anterior': return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
    case 'fixo': return { from: cfg.from, to: cfg.to };
    default: return { from: `${t.slice(0, 8)}01`, to: t };
  }
}
const reportDef = (key) => REPORTS.find((r) => r.key === key);
function visibleDef(actor, key) {
  const def = reportDef(key);
  if (!def) throw notFound('Relatório não encontrado');
  if (!anyOf(actor, def.perms)) throw new PermissionError(`Sem permissão para o relatório "${def.title}" (é do módulo ${def.module})`);
  return def;
}
/** Confere e normaliza a configuração do construtor. */
export function cleanConfig(cid, actor, b = {}) {
  const def = visibleDef(actor, b.report_key);
  const labels = def.columns.map(([l]) => l);
  const types = Object.fromEntries(def.columns.map(([l, t]) => [l, t]));
  const cols = Array.isArray(b.columns) ? b.columns.map(String).filter((c) => labels.includes(c)) : [];
  const filters = (Array.isArray(b.filters) ? b.filters : []).filter((x) => x && String(x.value ?? '').trim() !== '').slice(0, 5).map((x, i) => {
    if (!labels.includes(String(x.column))) throw fail('FILTRO_INVALIDO', `Filtro ${i + 1}: coluna inválida`);
    if (!FILTER_OPS[x.op]) throw fail('FILTRO_INVALIDO', `Filtro ${i + 1}: escolha a comparação`);
    const t = types[x.column];
    if (x.op === 'contem' && t !== 'text') throw fail('FILTRO_INVALIDO', `Filtro ${i + 1}: "contém" só vale para texto`);
    if (t === 'text' && !['contem', 'igual', 'diferente'].includes(x.op)) throw fail('FILTRO_INVALIDO', `Filtro ${i + 1}: em texto use contém, igual ou diferente`);
    const value = String(x.value).trim().slice(0, 120);
    if (['money', 'int', 'pct'].includes(t) && filterNumber(value, t) == null) throw fail('FILTRO_INVALIDO', `Filtro ${i + 1}: número inválido`);
    if (t === 'date' && !isoDate(value)) throw fail('FILTRO_INVALIDO', `Filtro ${i + 1}: data inválida`);
    return { column: String(x.column), op: x.op, value };
  });
  const sort = b.sort?.column && labels.includes(String(b.sort.column)) ? { column: String(b.sort.column), dir: b.sort.dir === 'asc' ? 'asc' : 'desc' } : null;
  const limit = b.limit === '' || b.limit == null ? null : Math.max(1, Math.min(5000, Math.round(Number(b.limit)) || 0)) || null;
  const period = PERIOD_PRESETS[b.period] ? b.period : 'mes_atual';
  let from = null; let to = null;
  if (period === 'fixo') { ({ from, to } = rangeOf({ from: b.from, to: b.to })); if (!b.from) throw fail('DATA_INVALIDA', 'Informe a data inicial'); }
  let entityId = null;
  if (b.entity_id) {
    if (!db.prepare('SELECT 1 FROM legal_entities WHERE id = ? AND company_id = ?').get(Number(b.entity_id), cid)) throw notFound('Empresa (CNPJ) não encontrada');
    entityId = Number(b.entity_id);
  }
  // 139: unidade opcional (favoritos do hub); fora do escopo do restrito → 404. Sem unidade, a configuração fica como antes.
  const unitId = b.unit_id ? commercialUnits(cid, actor, b.unit_id)[0] : null;
  // 195 (P-193b): regional opcional (favorito, relatório salvo e envio agendado guardam a regional escolhida). Inválida → 400;
  // de outra empresa, inativa ou inexistente → 404. Ao rodar, a regional só ESTREITA o escopo de quem roda (src/regional-193.js).
  const reg = regionalDaConsulta(cid, b.regional ?? b.regional_id);
  return { report_key: def.key, columns: cols, filters, sort, limit, period, from, to, entity_id: entityId, ...(unitId ? { unit_id: unitId } : {}), ...(reg ? { regional: reg.id } : {}) };
}
function filterNumber(v, t) {
  const s = String(v).replace(/[R$%\s]/g, '');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s);
  if (!Number.isFinite(n)) return null;
  return t === 'money' ? Math.round(n * 100) : t === 'pct' ? n / 100 : n;
}
/** Roda o relatório do hub (permissões de quem pede) e aplica colunas, filtros, ordenação e limite. */
export function runConfig(cid, actor, cfg, t = today()) {
  const p = resolvePeriod(cfg, t);
  const r = runReport(cid, actor, cfg.report_key, { from: p.from, to: p.to, entity_id: cfg.entity_id || '', unit_id: cfg.unit_id || '', regional: cfg.regional || '' }); // 139: unidade do favorito · 195 (P-193b): regional guardada
  const idx = Object.fromEntries(r.columns.map((c, i) => [c.label, i]));
  let rows = r.rows;
  for (const f of cfg.filters || []) {
    const i = idx[f.column]; if (i == null) continue;
    const ty = r.columns[i].type;
    const want = ty === 'text' ? norm(f.value) : ty === 'date' ? isoDate(f.value) : filterNumber(f.value, ty);
    rows = rows.filter((row) => {
      const v = ty === 'text' ? norm(row[i]) : row[i];
      if (f.op === 'contem') return v.includes(want);
      if (v == null || v === '') return f.op === 'diferente';
      if (f.op === 'igual') return ty === 'pct' ? Math.abs(v - want) < 0.0005 : v === want;
      if (f.op === 'diferente') return v !== want;
      if (f.op === 'maior') return v > want;
      if (f.op === 'menor') return v < want;
      if (f.op === 'maior_igual') return v >= want;
      return v <= want;
    });
  }
  if (cfg.sort && idx[cfg.sort.column] != null) {
    const i = idx[cfg.sort.column]; const k = cfg.sort.dir === 'asc' ? 1 : -1;
    rows = [...rows].sort((a, b) => { const x = a[i]; const y = b[i]; if (x == null || x === '') return 1; if (y == null || y === '') return -1; return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR')) * k; });
  }
  const total = rows.length;
  if (cfg.limit) rows = rows.slice(0, cfg.limit);
  const keep = cfg.columns?.length ? cfg.columns.map((c) => idx[c]).filter((i) => i != null) : r.columns.map((_, i) => i);
  return { ...r, columns: keep.map((i) => r.columns[i]), rows: rows.map((row) => keep.map((i) => row[i])), total_rows: total, config: cfg };
}
function savedRow(cid, id) {
  const s = db.prepare('SELECT * FROM bi_saved_reports WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!s) throw notFound('Relatório salvo não encontrado');
  return s;
}
/** Dono, administrador ou (se compartilhado) quem pode ver o relatório do hub. */
function canOpenSaved(actor, s) {
  if (!anyOf(actor, reportDef(s.report_key)?.perms || ['__nunca'])) return false;
  return s.owner_id === actor.user.id || actor.user.role === 'admin' || !!s.shared;
}
/** 195: nome da regional guardada (mesmo inativa, para a tela dizer qual era). */
export const nomeDaRegional = (cid, id) => { try { return db.prepare('SELECT nome FROM regionais WHERE id = ? AND company_id = ?').pluck().get(Number(id), cid) || `regional ${id}`; } catch { return `regional ${id}`; } };
function shapeSaved(cid, s) {
  const cfg = json(s.config_json, {});
  const def = reportDef(s.report_key);
  const sch = db.prepare('SELECT COUNT(*) FROM bi_schedules WHERE saved_report_id = ? AND active = 1').pluck().get(s.id);
  return { id: s.id, name: s.name, report_key: s.report_key, report_title: def?.title || s.report_key, module: def?.module || '', config: cfg, period_label: PERIOD_PRESETS[cfg.period] || '', shared: !!s.shared, active: !!s.active,
    regional_name: cfg.regional ? nomeDaRegional(cid, cfg.regional) : null, // 195 (P-193b)
    owner_id: s.owner_id, owner_name: db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(s.owner_id) || '—', schedules: sch, updated_at: s.updated_at, favorite: !!s.favorite }; // 139
}
export function listSaved(cid, actor) {
  reportsViewer(actor);
  return db.prepare('SELECT * FROM bi_saved_reports WHERE company_id = ? AND active = 1 ORDER BY name').all(cid).filter((s) => canOpenSaved(actor, s)).map((s) => shapeSaved(cid, s));
}
export function previewConfig(cid, actor, b = {}) {
  reportsViewer(actor);
  return runConfig(cid, actor, cleanConfig(cid, actor, b));
}
export function createSaved(cid, actor, b = {}) {
  const u = reportsViewer(actor);
  const name = txt(b.name, 100); if (!name) throw fail('SEM_NOME', 'Dê um nome ao relatório');
  const cfg = cleanConfig(cid, actor, b);
  const t = now();
  const id = Number(db.prepare('INSERT INTO bi_saved_reports (company_id, owner_id, name, report_key, config_json, shared, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)')
    .run(cid, u.id, name, cfg.report_key, JSON.stringify(cfg), truthy(b.shared) ? 1 : 0, t, t).lastInsertRowid);
  audit(cid, who(u), 'bi.relatorio_salvo', 'bi_saved_report', id, { nome: name, relatorio: cfg.report_key, compartilhado: truthy(b.shared) });
  return shapeSaved(cid, savedRow(cid, id));
}
function ownSaved(cid, actor, id) {
  const s = savedRow(cid, id);
  if (!canOpenSaved(actor, s)) throw notFound('Relatório salvo não encontrado');
  if (s.owner_id !== actor.user.id && actor.user.role !== 'admin') throw new PermissionError('Só quem criou (ou o administrador) altera este relatório salvo');
  return s;
}
export function updateSaved(cid, actor, id, b = {}) {
  const u = reportsViewer(actor);
  const s = ownSaved(cid, actor, id);
  const cur = json(s.config_json, {});
  const name = b.name !== undefined ? txt(b.name, 100) : s.name; if (!name) throw fail('SEM_NOME', 'Dê um nome ao relatório');
  const cfg = cleanConfig(cid, actor, { ...cur, ...b, report_key: s.report_key });
  const shared = b.shared !== undefined ? (truthy(b.shared) ? 1 : 0) : s.shared;
  const active = b.active !== undefined ? (truthy(b.active) ? 1 : 0) : s.active;
  db.prepare('UPDATE bi_saved_reports SET name = ?, config_json = ?, shared = ?, active = ?, updated_at = ? WHERE id = ?').run(name, JSON.stringify(cfg), shared, active, now(), s.id);
  if (!active) db.prepare('UPDATE bi_schedules SET active = 0, updated_by = ?, updated_at = ? WHERE saved_report_id = ? AND active = 1').run(u.id, now(), s.id);
  audit(cid, who(u), active ? 'bi.relatorio_alterado' : 'bi.relatorio_desativado', 'bi_saved_report', s.id, { nome: name });
  return shapeSaved(cid, savedRow(cid, s.id));
}
export function runSaved(cid, actor, id) {
  reportsViewer(actor);
  const s = savedRow(cid, id);
  if (!s.active || !canOpenSaved(actor, s)) throw notFound('Relatório salvo não encontrado');
  return { saved: shapeSaved(cid, s), ...runConfig(cid, actor, json(s.config_json, {})) };
}
/** Linhas da planilha de um relatório já rodado (cabeçalho + dados). numeric = valores como número (XLSX). */
function savedData(r, numeric) {
  const cell = (v, t) => {
    if (t === 'money') return numeric ? Number(((Number(v) || 0) / 100).toFixed(2)) : (v == null ? '' : dec(v));
    if (t === 'pct') return v == null ? '' : (numeric ? Math.round(v * 10000) / 100 : `${(Math.round(v * 1000) / 10).toString().replace('.', ',')}%`);
    if (t === 'date') return brDate(v);
    if (t === 'int') return numeric ? Number(v) || 0 : String(v ?? 0);
    return v ?? '';
  };
  return [r.columns.map((c) => (c.type === 'pct' && numeric ? `${c.label} (%)` : c.label)), ...r.rows.map((row) => row.map((v, i) => cell(v, r.columns[i].type)))];
}
const savedSlug = (name) => norm(name).replace(/[^a-z0-9]+/g, '_').slice(0, 40) || 'relatorio';
export function savedFile(cid, actor, id, fmt) {
  const r = runSaved(cid, actor, id);
  if (!['csv', 'xlsx', 'pdf'].includes(fmt)) throw fail('FORMATO_INVALIDO', 'Formato inválido (use csv, xlsx ou pdf)');
  audit(cid, who(actor.user), 'relatorios.exportado', 'bi_saved_report', r.saved.id, { relatorio: r.key, salvo: r.saved.name, formato: fmt, de: r.from, ate: r.to, linhas: r.rows.length });
  // 211 (P-208n): o MESMO PDF que vai de anexo no envio agendado, para baixar na hora (rodado com as permissões de quem pede)
  if (fmt === 'pdf') return { mime: 'application/pdf', name: `${savedSlug(r.saved.name)}_${r.from}_${r.to}.pdf`, body: reportPdf({ name: r.saved.name, company_id: cid }, r) };
  const data = savedData(r, fmt === 'xlsx');
  return fileOut(`${savedSlug(r.saved.name)}_${r.from}_${r.to}`, fmt, data, r.saved.name.slice(0, 31));
}

// ========================================================================== ENVIO AGENDADO
export const FREQUENCIES = { diario: 'Todo dia', semanal: 'Toda semana', mensal: 'Todo mês' };
export const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
// Relatórios só com números agregados (sem CPF/CNPJ de cliente): a mensagem pode trazer os destaques (5 primeiras linhas).
const DETAIL_OK = new Set(['kpi_faturamento_unidade', 'faturamento_cnpj', 'fluxo_caixa', 'rentabilidade', 'ocupacao', 'combustivel', 'rh_headcount', 'dre', 'orcado_realizado', 'kpi_ocupacao_categoria', 'kpi_ocupacao_unidade', 'kpi_ocupacao_mensal', 'kpi_tempo_parado', 'kpi_funil', 'kpi_clientes_mensal', 'kpi_inadimplencia']);

/** Contato da pessoa: WhatsApp do cadastro do usuário (Ajustes › Usuários) ou do RH com aviso ligado; e-mail do RH. */
function contactOf(cid, userId) {
  const u = db.prepare('SELECT phone FROM users WHERE id = ? AND company_id = ?').get(userId, cid) || {};
  const e = has('hr_employees') ? db.prepare("SELECT phone, email, notify_tasks FROM hr_employees WHERE company_id = ? AND user_id = ? AND status = 'ativo'").get(cid, userId) : null;
  const phone = normPhone(u.phone || '') || (e?.notify_tasks ? normPhone(e.phone || '') : null) || null;
  return { phone, email: e?.email && isEmail(e.email) ? String(e.email).trim().toLowerCase() : null };
}
const defaultChannels = { whatsapp: () => getWhatsappSender(), mailReady: () => mailConfigured(), mail: (m) => sendMail(m), contact: contactOf };
let channels = { ...defaultChannels };
let sendOpts = { delayMs: 3000, maxWhatsappPerRun: 30 };
/** Testes: troca os canais (whatsapp, mailReady, mail, contact) e o ritmo. Sem argumento volta ao padrão. */
export function _setChannels(c = null, o = {}) { channels = c ? { ...defaultChannels, ...c } : { ...defaultChannels }; sendOpts = { delayMs: 3000, maxWhatsappPerRun: 30, ...o }; }
// 113: anexo do WhatsApp agendado. Gerado por destinatário (com as permissões dele), como o .xlsx do e-mail.
export const WA_ATTACH = { xlsx: 'Excel (.xlsx)', pdf: 'PDF' };
const PDF_MAX_ROWS = 500;
const ATTACH_MAX_BYTES = 10 * 1024 * 1024; // mesmo teto do e-mail (src/core/mailer.js)
/** PDF de texto do relatório salvo (src/ged/pdf.js): título, período, totais e uma linha por registro (até 500). */
export function reportPdf(saved, r) {
  const blocks = [{ kind: 'title', text: saved.name }, { kind: 'subtitle', text: r.title }, { kind: 'small', text: `Período: ${brDate(r.from)} a ${brDate(r.to)} · ${r.total_rows} linha(s)${r.rows.length < r.total_rows ? ` (${r.rows.length} no limite escolhido)` : ''}` }];
  const rows = r.rows.slice(0, PDF_MAX_ROWS);
  for (const row of rows) blocks.push({ kind: 'small', text: row.map((v, i) => `${i ? `${r.columns[i].label}: ` : ''}${fmtCell(v, r.columns[i].type)}`).join(' · ') });
  if (r.rows.length > rows.length) blocks.push({ kind: 'small', text: `… mais ${r.rows.length - rows.length} linha(s): veja no sistema ou no Excel.` });
  return buildPdf(blocks, { footer: `${saved.name} · ${brDate(r.from)} a ${brDate(r.to)}`, ...marcaPdf(saved.company_id) }); // 163: logo SAL
}
/** Arquivo do anexo (xlsx ou pdf) para um resultado já rodado com as permissões do destinatário. */
export function attachmentFor(saved, r, kind) {
  const base = `${savedSlug(saved.name)}_${r.from}_${r.to}`;
  if (kind === 'xlsx') return { filename: `${base}.xlsx`, content: writeXlsx(savedData(r, true), saved.name.slice(0, 31)), contentType: XLSX_MIME };
  if (kind === 'pdf') return { filename: `${base}.pdf`, content: reportPdf(saved, r), contentType: 'application/pdf' };
  return null;
}
const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

function channelStatus() {
  let waOn = false; try { const w = channels.whatsapp(); waOn = !!w && !!w.connected(); } catch { waOn = false; }
  let mailOn = false; try { mailOn = !!channels.mailReady(); } catch { mailOn = false; }
  return { whatsapp_conectado: waOn, email_configurado: mailOn };
}
const userRow = (cid, id) => db.prepare('SELECT * FROM users WHERE id = ? AND company_id = ? AND active = 1').get(Number(id), cid);
const asActor = (u) => ({ type: 'user', user: u });
/** Pode receber: pessoa ativa da empresa que vê o relatório (relatorios.ver + a permissão do módulo). */
function mayReceive(u, key) { const a = asActor(u); return !!u && can(a, 'relatorios.ver') && anyOf(a, reportDef(key)?.perms || ['__nunca']); }
function cleanSchedule(cid, actor, b, cur = null) {
  const s = cur ? savedRow(cid, cur.saved_report_id) : savedRow(cid, b.saved_report_id);
  if (!s.active || !canOpenSaved(actor, s)) throw notFound('Relatório salvo não encontrado');
  const frequency = b.frequency ?? cur?.frequency;
  if (!FREQUENCIES[frequency]) throw fail('FREQUENCIA_INVALIDA', 'Escolha diário, semanal ou mensal');
  const hour = Number(b.hour ?? cur?.hour);
  if (!Number.isInteger(hour) || hour < 6 || hour > 22) throw fail('HORA_INVALIDA', 'Hora entre 6 e 22 (horário de Cuiabá)');
  let weekday = null; let monthday = null;
  if (frequency === 'semanal') { weekday = Number(b.weekday ?? cur?.weekday); if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw fail('DIA_INVALIDO', 'Escolha o dia da semana'); }
  if (frequency === 'mensal') { monthday = Number(b.monthday ?? cur?.monthday); if (!Number.isInteger(monthday) || monthday < 1 || monthday > 28) throw fail('DIA_INVALIDO', 'Dia do mês entre 1 e 28'); }
  const ch = b.channels ?? json(cur?.channels_json, {});
  const chans = { email: truthy(ch.email), whatsapp: truthy(ch.whatsapp) };
  if (!chans.email && !chans.whatsapp) throw fail('SEM_CANAL', 'Escolha e-mail e/ou WhatsApp');
  if (chans.email && truthy(ch.xlsx)) chans.xlsx = true; // 106: planilha .xlsx anexa no e-mail (desligado por padrão)
  // 113: anexo no WhatsApp (.xlsx ou .pdf; desligado por padrão)
  if (chans.whatsapp && ch.wa_anexo) {
    if (!WA_ATTACH[ch.wa_anexo]) throw fail('ANEXO_INVALIDO', 'Anexo do WhatsApp: Excel (.xlsx) ou PDF');
    chans.wa_anexo = ch.wa_anexo;
  }
  const raw = b.recipients ?? json(cur?.recipients_json, []);
  const ids = [...new Set((Array.isArray(raw) ? raw : []).map(Number).filter(Boolean))].slice(0, 30);
  if (!ids.length) throw fail('SEM_DESTINATARIO', 'Escolha ao menos uma pessoa');
  for (const id of ids) {
    const u = userRow(cid, id);
    if (!u) throw notFound('Destinatário não encontrado nesta empresa');
    if (!mayReceive(u, s.report_key)) throw new PermissionError(`${u.name} não pode ver este relatório (precisa de "Relatórios: ver" e da permissão do módulo): só pessoas autorizadas recebem`);
  }
  return { saved_report_id: s.id, frequency, hour, weekday, monthday, channels_json: JSON.stringify(chans), recipients_json: JSON.stringify(ids) };
}
function scheduleRow(cid, id) {
  const s = db.prepare('SELECT * FROM bi_schedules WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!s) throw notFound('Agendamento não encontrado');
  return s;
}
function shapeSchedule(cid, s) {
  const sv = db.prepare('SELECT name, report_key FROM bi_saved_reports WHERE id = ?').get(s.saved_report_id) || {};
  const ids = json(s.recipients_json, []);
  const names = ids.map((id) => db.prepare('SELECT name FROM users WHERE id = ? AND company_id = ?').pluck().get(id, cid)).filter(Boolean);
  const when = s.frequency === 'diario' ? `todo dia às ${s.hour}h` : s.frequency === 'semanal' ? `toda ${WEEKDAYS[s.weekday]} às ${s.hour}h` : `todo dia ${s.monthday} às ${s.hour}h`;
  const runs = db.prepare('SELECT r.run_key, r.channel, r.status, r.error, r.created_at, r.sent_at, u.name AS user_name FROM bi_schedule_runs r LEFT JOIN users u ON u.id = r.user_id WHERE r.schedule_id = ? ORDER BY r.id DESC LIMIT 20').all(s.id);
  return { id: s.id, saved_report_id: s.saved_report_id, saved_name: sv.name || '—', frequency: s.frequency, hour: s.hour, weekday: s.weekday, monthday: s.monthday, when, channels: json(s.channels_json, {}),
    recipients: ids, recipient_names: names, active: !!s.active, last_run_key: s.last_run_key, last_run_at: s.last_run_at, runs };
}
export function listSchedules(cid, actor) {
  scheduler(actor);
  return { list: db.prepare('SELECT * FROM bi_schedules WHERE company_id = ? ORDER BY active DESC, id DESC').all(cid).map((s) => shapeSchedule(cid, s)), ...channelStatus() };
}
export function createSchedule(cid, actor, b = {}) {
  const u = scheduler(actor);
  const v = cleanSchedule(cid, actor, b);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO bi_schedules (company_id, saved_report_id, frequency, weekday, monthday, hour, channels_json, recipients_json, active, created_by, created_at, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`).run(cid, v.saved_report_id, v.frequency, v.weekday, v.monthday, v.hour, v.channels_json, v.recipients_json, u.id, t, u.id, t).lastInsertRowid);
  audit(cid, who(u), 'bi.envio_agendado', 'bi_schedule', id, { relatorio_salvo: v.saved_report_id, frequencia: v.frequency, hora: v.hour, canais: json(v.channels_json, {}), destinatarios: json(v.recipients_json, []) });
  return shapeSchedule(cid, scheduleRow(cid, id));
}
export function updateSchedule(cid, actor, id, b = {}) {
  const u = scheduler(actor);
  const s = scheduleRow(cid, id);
  const active = b.active !== undefined ? (truthy(b.active) ? 1 : 0) : s.active;
  const v = active ? cleanSchedule(cid, actor, b, s) : { saved_report_id: s.saved_report_id, frequency: s.frequency, hour: s.hour, weekday: s.weekday, monthday: s.monthday, channels_json: s.channels_json, recipients_json: s.recipients_json };
  db.prepare('UPDATE bi_schedules SET frequency = ?, weekday = ?, monthday = ?, hour = ?, channels_json = ?, recipients_json = ?, active = ?, updated_by = ?, updated_at = ? WHERE id = ?')
    .run(v.frequency, v.weekday, v.monthday, v.hour, v.channels_json, v.recipients_json, active, u.id, now(), s.id);
  audit(cid, who(u), active ? 'bi.envio_alterado' : 'bi.envio_desligado', 'bi_schedule', s.id, { frequencia: v.frequency, hora: v.hour, destinatarios: json(v.recipients_json, []) });
  return shapeSchedule(cid, scheduleRow(cid, s.id));
}
/** Chave da rodada devida agora (dia de Cuiabá) ou null. */
export function dueKey(s, ms = Date.now()) {
  const d = new Date(ms - 4 * 3600 * 1000);
  if (d.getUTCHours() < s.hour) return null;
  if (s.frequency === 'semanal' && d.getUTCDay() !== s.weekday) return null;
  if (s.frequency === 'mensal' && d.getUTCDate() !== s.monthday) return null;
  return d.toISOString().slice(0, 10);
}
const fmtCell = (v, t) => (t === 'money' ? brl(v) : t === 'pct' ? (v == null ? '—' : `${(Math.round(v * 1000) / 10).toString().replace('.', ',')}%`) : t === 'date' ? brDate(v) : String(v ?? ''));
/** Texto da mensagem: totais e, nos relatórios agregados, as 5 primeiras linhas. */
export function messageFor(saved, r, byName) {
  const lines = [`📊 *${saved.name}*`, r.title, `Período: ${brDate(r.from)} a ${brDate(r.to)}`, ...(r.regional ? [`Regional: ${r.regional.nome}${r.regional.aplicada ? '' : ' (não aplicada: relatório sem unidade)'}`] : []), `${r.total_rows} linha(s)${r.rows.length < r.total_rows ? ` (${r.rows.length} no limite escolhido)` : ''}.`];
  const tots = r.columns.map((c, i) => (['money', 'int'].includes(c.type) ? `${c.label}: ${c.type === 'money' ? brl(r.rows.reduce((a, row) => a + (Number(row[i]) || 0), 0)) : r.rows.reduce((a, row) => a + (Number(row[i]) || 0), 0).toLocaleString('pt-BR')}` : null)).filter(Boolean);
  const hasTotalRow = r.rows.some((row) => row[0] === 'Total');
  if (tots.length && !hasTotalRow && !['dre', 'kpi_ocupacao_mensal', 'kpi_clientes_mensal', 'kpi_inadimplencia', 'fluxo_caixa'].includes(r.key)) lines.push(`Totais — ${tots.slice(0, 6).join(' · ')}`);
  if (DETAIL_OK.has(r.key) && r.rows.length) {
    lines.push('Destaques:');
    for (const row of (hasTotalRow ? [r.rows.find((x) => x[0] === 'Total'), ...r.rows.filter((x) => x[0] !== 'Total')] : r.rows).slice(0, 5)) {
      lines.push(`• ${row.slice(0, 4).map((v, i) => `${i ? `${r.columns[i].label}: ` : ''}${fmtCell(v, r.columns[i].type)}`).join(' · ')}`);
    }
  }
  lines.push('', 'Detalhes e exportação: sistema › 📊 Orçamento e BI › 🧩 Relatórios salvos.', `Envio agendado por ${byName || 'a equipe'}. Para não receber mais, fale com quem agendou ou com o administrador.`);
  return lines.join('\n');
}
const claim = (cid, sid, key, uid, channel) => {
  const r = db.prepare('INSERT OR IGNORE INTO bi_schedule_runs (company_id, schedule_id, run_key, user_id, channel, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(cid, sid, key, uid, channel, 'enviando', now());
  return r.changes ? Number(r.lastInsertRowid) : null;
};
const mark = (id, status, extra = {}) => db.prepare('UPDATE bi_schedule_runs SET status = ?, error = ?, rows = ?, sent_at = ? WHERE id = ?')
  .run(status, extra.error ? String(extra.error).slice(0, 200) : null, extra.rows ?? null, status === 'enviado' ? now() : null, id);

let running = false;
// 189: a chave da rodada manual é "manual:<ts>" e é ela que impede o envio em dobro (UNIQUE em bi_schedule_runs). Dois
// "Enviar agora" no MESMO milissegundo (ou com o relógio do servidor voltando) caíam na mesma chave e o segundo não
// enviava nada, sem aviso. O carimbo passa a ser estritamente crescente dentro do processo: cada rodada manual é uma.
let lastManualMs = 0;
const manualKey = (ms) => { lastManualMs = Math.max(Number(ms) || 0, lastManualMs + 1); return `manual:${lastManualMs}`; };
/**
 * Uma rodada dos envios agendados (todas as empresas, ou uma; ou um agendamento com manual=true). Para cada destinatário,
 * o relatório é rodado com as permissões DELE; quem perdeu a permissão não recebe ("sem_permissao"). Cada pessoa × canal
 * × rodada é gravado antes de enviar (nunca manda duas vezes) e só vira "enviado" depois do envio.
 */
export async function runSchedules({ ms = Date.now(), cid = null, scheduleId = null, manual = false } = {}) {
  if (running) return { skipped: 'ocupado' };
  running = true;
  const res = { agendamentos: 0, enviados: 0, falhas: 0, sem_canal: 0, sem_permissao: 0, anexos: 0 };
  try {
    const list = db.prepare(`SELECT s.* FROM bi_schedules s JOIN bi_saved_reports r ON r.id = s.saved_report_id AND r.active = 1 WHERE s.active = 1 ${cid ? 'AND s.company_id = ?' : ''} ${scheduleId ? 'AND s.id = ?' : ''}`)
      .all(...[cid, scheduleId].filter((x) => x != null));
    for (const s of list) {
      const key = manual ? manualKey(ms) : dueKey(s, ms);
      if (!key || (!manual && key === s.last_run_key)) continue;
      res.agendamentos += 1;
      const saved = savedRow(s.company_id, s.saved_report_id);
      const cfg = json(saved.config_json, {});
      const chans = json(s.channels_json, {});
      const byName = db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(s.created_by);
      // 195 (P-193a): o envio roda com o ESCOPO DE UNIDADE DE QUEM AGENDOU (o de hoje), cruzado com o de cada destinatário:
      // ninguém recebe unidade que o agendador não vê, nem unidade que ele próprio não vê. Agendador não restrito = sem limite.
      const agendador = s.created_by ? db.prepare('SELECT * FROM users WHERE id = ? AND company_id = ?').get(s.created_by, s.company_id) : null;
      const limite = agendador ? unitScope(agendador, s.company_id) : null;
      const wa = chans.whatsapp ? channels.whatsapp() : null;
      let waOn = false; try { waOn = !!wa && !!wa.connected(); } catch { waOn = false; }
      let mailOn = false; if (chans.email) { try { mailOn = !!channels.mailReady(); } catch { mailOn = false; } }
      let waSent = 0;
      for (const uid of json(s.recipients_json, [])) {
        const u = userRow(s.company_id, uid);
        let text = null; let rows = 0; let denied = !u || !mayReceive(u, saved.report_key); let attach = null; let waFile = null; let waFileErr = null; let deniedMsg = null;
        if (!denied) {
          try {
            const r = comLimiteDeUnidades(limite, () => runConfig(s.company_id, asActor(u), cfg, today(ms))); rows = r.total_rows; text = messageFor(saved, r, byName);
            // 106: anexo XLSX com as linhas que ESTA pessoa pode ver (rodado com as permissões dela). Falha no anexo não impede o texto.
            if (chans.email && chans.xlsx) {
              try { attach = [attachmentFor(saved, r, 'xlsx')]; } catch { attach = null; }
            }
            // 113: anexo do WhatsApp (.xlsx/.pdf) com as linhas que ESTA pessoa pode ver. Falha no anexo não impede o texto.
            if (chans.whatsapp && chans.wa_anexo) {
              try {
                waFile = attachmentFor(saved, r, chans.wa_anexo);
                if (waFile && waFile.content.length > ATTACH_MAX_BYTES) { waFile = null; waFileErr = 'anexo maior que 10 MB: só o texto foi enviado'; }
              } catch (err) { waFile = null; waFileErr = `anexo não gerado: ${err.message || err}`; }
            }
          } catch (err) { if (err.code === 'SEM_PERMISSAO' || err.status === 403 || err.status === 404) { denied = true; deniedMsg = err.code === 'FORA_DA_UNIDADE' || err.status === 404 ? err.message : null; } else text = null; }
        }
        const contact = u ? channels.contact(s.company_id, u.id) : {};
        for (const ch of ['email', 'whatsapp']) {
          if (!chans[ch]) continue;
          const id = claim(s.company_id, s.id, key, uid, ch);
          if (!id) continue;
          if (denied) { mark(id, 'sem_permissao', { error: deniedMsg || 'sem permissão para o relatório na hora do envio' }); res.sem_permissao += 1; continue; }
          if (text == null) { mark(id, 'falhou', { error: 'não foi possível gerar o relatório' }); res.falhas += 1; continue; }
          if (ch === 'email') {
            if (!mailOn || !contact.email) { mark(id, 'sem_canal', { error: !mailOn ? 'e-mail (SMTP) não configurado' : 'pessoa sem e-mail no RH' }); res.sem_canal += 1; continue; }
            const mailText = text.replace(/\*/g, '') + (attach ? '\n\nAnexo: planilha .xlsx com as linhas do relatório.' : '');
            try { await channels.mail({ companyId: saved.company_id, to: contact.email, subject: `Relatório: ${saved.name}`, text: mailText, ...(attach ? { attachments: attach } : {}) }); mark(id, 'enviado', { rows }); res.enviados += 1; } catch (err) { mark(id, 'falhou', { error: err.message || err }); res.falhas += 1; }
          } else {
            if (!waOn || !contact.phone) { mark(id, 'sem_canal', { error: !waOn ? 'WhatsApp não conectado' : 'pessoa sem WhatsApp cadastrado' }); res.sem_canal += 1; continue; }
            if (waSent >= sendOpts.maxWhatsappPerRun) { mark(id, 'pulado', { error: 'limite de envios por rodada' }); continue; }
            try {
              const jid = await wa.check(contact.phone);
              if (!jid) { mark(id, 'sem_canal', { error: 'número sem WhatsApp' }); res.sem_canal += 1; continue; }
              if (wa.optedOut?.(jid)) { mark(id, 'pulado', { error: 'pediu para não receber mensagens' }); continue; }
              if (waSent) await sleep(sendOpts.delayMs);
              // 116 (auditoria): relatório interno não entra no histórico de conversas do atendimento (como a 2FA): quem
              // atende o número da pessoa não tem, necessariamente, permissão para ver o relatório.
              await wa.send(jid, text, { semHistorico: true }); waSent += 1;
              // 113: o anexo vai depois do texto, pelo mesmo remetente (sendFile). Se falhar, o texto já foi: fica "enviado" com a nota.
              let note = waFileErr;
              if (waFile) {
                if (typeof wa.sendFile !== 'function') note = 'WhatsApp sem envio de arquivo: só o texto foi enviado';
                else {
                  try { await wa.sendFile(jid, waFile.content, waFile.contentType, waFile.filename, { semHistorico: true }); res.anexos += 1; } catch (err) { note = `anexo não enviado: ${err.message || err}`; }
                }
              }
              mark(id, 'enviado', { rows, ...(note ? { error: note } : {}) }); res.enviados += 1;
            } catch (err) { mark(id, 'falhou', { error: err.message || err }); res.falhas += 1; }
          }
        }
      }
      if (!manual) db.prepare('UPDATE bi_schedules SET last_run_key = ?, last_run_at = ? WHERE id = ?').run(key, now(), s.id);
    }
  } finally { running = false; }
  return res;
}
/** "Enviar agora" (quem agenda): manda a rodada para os destinatários, fora do horário marcado. */
export async function runScheduleNow(cid, actor, id) {
  const u = scheduler(actor);
  const s = scheduleRow(cid, id);
  if (!s.active) throw fail('AGENDAMENTO_DESLIGADO', 'Agendamento desligado');
  const r = await runSchedules({ cid, scheduleId: s.id, manual: true });
  audit(cid, who(u), 'bi.envio_manual', 'bi_schedule', s.id, r);
  return { ...r, schedule: shapeSchedule(cid, scheduleRow(cid, s.id)) };
}
let timer = null;
/** Confere a cada 5 minutos (o primeiro, 2 minutos depois de subir). */
export function startSchedules() {
  if (timer) return;
  const tick = () => runSchedules().catch((err) => console.error('BI — envio agendado:', err.message));
  timer = setInterval(tick, 5 * 60 * 1000); timer.unref?.();
  setTimeout(tick, 2 * 60 * 1000).unref?.();
}

// ========================================================================== META E ROTAS
export function meta(cid, actor) {
  const u = human(actor);
  const sc = scopeOf(actor, cid);
  const canRep = can(actor, 'relatorios.ver');
  const admin = u.role === 'admin';
  return {
    today: today(), can_reports: canRep, can_goals: can(actor, 'metas.gerenciar'), can_schedule: canRep && can(actor, 'relatorios.agendar'), is_admin: admin, restricted: !!sc, user_id: u.id,
    goal_indicators: Object.fromEntries(Object.entries(GOAL_INDICATORS).filter(([, d]) => anyOf(actor, d.perms)).map(([k, d]) => [k, { label: d.label, type: d.type, scopes: d.scopes }])),
    goal_scopes: GOAL_SCOPES, goal_status: GOAL_STATUS, periods: PERIOD_PRESETS, filter_ops: FILTER_OPS, frequencies: FREQUENCIES, weekdays: WEEKDAYS,
    units: db.prepare('SELECT id, name FROM units WHERE company_id = ? AND active = 1 ORDER BY name').all(cid).filter((x) => !sc || sc.includes(x.id)),
    entities: db.prepare('SELECT id, razao, fantasia, cnpj FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(cid).map((e) => ({ id: e.id, label: `${e.fantasia || e.razao} · ${fmtDoc(e.cnpj)}` })),
    users: db.prepare('SELECT id, name, role, permissions FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(cid).map((x) => ({
      id: x.id, name: x.name, can_reports: can(asActor(x), 'relatorios.ver'),
      ...(admin ? { role: x.role, permissions: json(x.permissions, []) } : {}),
    })),
  };
}

export function biRouter({ auth, timers = true }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('BI:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  const file = (fn) => (req, res) => {
    try {
      const f = fn(req);
      res.set({ 'Content-Type': f.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `attachment; filename="${encodeURIComponent(f.name)}"` });
      res.send(f.body);
    } catch (err) { res.status(err.status || 400).type('text').send(err.message); }
  };
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/indicadores', auth, wrap((req) => indicators(cid(req), actor(req), qs(req))));
  r.get('/indicadores.:fmt', auth, file((req) => indicatorsFile(cid(req), actor(req), req.params.fmt, qs(req))));
  r.get('/metas', auth, wrap((req) => listGoals(cid(req), actor(req), qs(req))));
  r.post('/metas', auth, wrap((req) => createGoal(cid(req), actor(req), b(req))));
  r.post('/metas/copiar', auth, wrap((req) => copyGoals(cid(req), actor(req), b(req))));
  r.put('/metas/:id', auth, wrap((req) => updateGoal(cid(req), actor(req), req.params.id, b(req))));
  r.get('/salvos', auth, wrap((req) => ({ list: listSaved(cid(req), actor(req)) })));
  r.post('/salvos/previa', auth, wrap((req) => previewConfig(cid(req), actor(req), b(req))));
  r.post('/salvos', auth, wrap((req) => createSaved(cid(req), actor(req), b(req))));
  r.put('/salvos/:id', auth, wrap((req) => updateSaved(cid(req), actor(req), req.params.id, b(req))));
  r.get('/salvos/:id', auth, wrap((req) => runSaved(cid(req), actor(req), req.params.id)));
  r.get('/salvos/:id/exportar.:fmt', auth, file((req) => savedFile(cid(req), actor(req), req.params.id, req.params.fmt)));
  r.get('/agendamentos', auth, wrap((req) => listSchedules(cid(req), actor(req))));
  r.post('/agendamentos', auth, wrap((req) => createSchedule(cid(req), actor(req), b(req))));
  r.put('/agendamentos/:id', auth, wrap((req) => updateSchedule(cid(req), actor(req), req.params.id, b(req))));
  r.post('/agendamentos/:id/enviar', auth, wrap((req) => runScheduleNow(cid(req), actor(req), req.params.id)));
  if (timers) startSchedules();
  return r;
}
