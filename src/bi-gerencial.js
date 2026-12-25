// ---------------------------------------------------------------------------
// Frente 139 — SAL BI rodada 2: relatórios gerenciais no hub 📈 Relatórios (padrão da frente 131) e favoritos.
//
//  1. dre_mensal   DRE gerencial comparativo MÊS A MÊS (um mês por coluna, Total e % da receita), a partir dos
//                  lançamentos contábeis LANÇADOS (mesma classificação do DRE do módulo Contabilidade: contas de
//                  receita, custo e despesa do plano de contas; sem o encerramento). Nada é reclassificado aqui.
//  2. tco_frota    TCO por carro na VIDA TODA (da compra/cadastro até hoje ou a venda): exatamente o cálculo do
//                  quadro 💰 Custo total de propriedade da ficha do carro (src/frota/desmobilizacao.js → tco()),
//                  com a quebra por tipo de custo. 149 (P-57): seguro e IPVA/licenciamento vêm dos DOCUMENTOS do
//                  carro, rateados pela vigência, e entram nos custos de operação (colunas próprias, não mais
//                  informativas); o "custo fixo mensal" é parcela, rastreador e outros.
//  3. aging_pagar  Aging de contas a pagar em aberto por faixa (a vencer, 1–30, 31–60, 61–90, mais de 90 dias),
//                  por fornecedor e unidade (unidade do lançamento ou do carro da placa, regra 072).
//  4. Favoritos    ⭐ no hub: um relatório do hub com os filtros da tela vira um "Relatório salvo" (bi_saved_reports,
//                  091) marcado como favorito da pessoa (coluna nova `favorite`, migração 139). Desfavoritar só tira
//                  a estrela (o relatório salvo continua). Nada é apagado.
//  O PDF de qualquer relatório do hub (exportar.pdf) está em src/orcamento.js + src/bi-pdf.js.
//
// Permissões: as do hub (relatorios.ver + a do módulo de cada relatório; TCO exige também frota.ver).
// Funcionário restrito às suas unidades (M07): DRE só com os lançamentos das suas unidades, TCO só dos carros das
// suas unidades, aging só dos lançamentos das suas unidades; unidade fora do escopo → 404. O Lion não vê nada daqui.
// Documentação: docs/BI.md ("SAL BI r2 — frente 139").
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { fmtDoc } from './core/validate.js';
import { PermissionError, can } from './core/permissions.js';
import { scopeOf, visibleVehicleIds, unitClause } from './core/escopo.js';
import { REPORTS } from './orcamento.js';
import { dreData, DRE_GROUPS } from './contabilidade.js';
import { tco } from './frota/desmobilizacao.js';
import { STATUS as VEHICLE_STATUS } from './frota/store.js';
import { ENTRY_UNIT_SQL, openCents } from './financeiro.js';
import { commercialUnits, createSaved, resolvePeriod, PERIOD_PRESETS, nomeDaRegional } from './bi.js';
import { regionalDaConsulta } from './regional-193.js'; // 195 (P-193b): o favorito guarda a regional

migration('139_bi_favoritos', (d) => {
  if (!hasColumn('bi_saved_reports', 'favorite')) d.exec('ALTER TABLE bi_saved_reports ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0');
  d.exec('CREATE INDEX IF NOT EXISTS idx_bi_saved_fav ON bi_saved_reports(company_id, owner_id, favorite)');
});

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const mesBr = (m) => `${MESES[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`;
const monthEnd = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
const monthsBetween = (from, to) => { const out = []; let [y, m] = from.slice(0, 7).split('-').map(Number); const [ty, tm] = to.slice(0, 7).split('-').map(Number); while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } } return out; };
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const unitNames = (cid) => new Map(db.prepare('SELECT id, name FROM units WHERE company_id = ?').all(cid).map((u) => [u.id, u.name]));
const human = (actor) => { if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários acessam os relatórios. O Lion não vê nem altera.'); return actor.user; };
const who = (u) => ({ type: 'user', id: u.id });

// ========================================================================== 1) DRE MÊS A MÊS
export const DRE_MAX_MESES = 24;
/** DRE de um intervalo: grupo todo (units null) ou soma das unidades da lista (lista vazia = zero). */
function dreFor(cid, from, to, entityId, units) {
  if (!units) return dreData(cid, { from, to, entity_id: entityId || '' });
  const parts = units.map((u) => dreData(cid, { from, to, entity_id: entityId || '', unit_id: u }));
  const groups = DRE_GROUPS.map((g) => {
    const m = new Map();
    for (const p of parts) for (const c of p.groups.find((x) => x.key === g.key)?.contas || []) {
      const cur = m.get(c.id) || { ...c, valor_cents: 0 }; cur.valor_cents += c.valor_cents; m.set(c.id, cur);
    }
    const contas = [...m.values()].filter((c) => c.valor_cents);
    return { key: g.key, label: g.label, total_cents: contas.reduce((s, c) => s + c.valor_cents, 0), contas };
  });
  return { groups };
}

/**
 * 225 (P-210d): os três relatórios abaixo devolvem dado financeiro e contábil e dependiam de quem chama (o hub de
 * relatórios, runReport) para conferir o autor. Agora conferem por dentro, com a MESMA regra do cadastro do relatório
 * (uma das permissões de `perms` e todas as de `requires`) e só para pessoa — Lion, automação e portal são recusados.
 * Quem já abria pelo hub continua abrindo, com a mesma resposta.
 */
function leitor225(actor, titulo, perms, requires = []) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError(`O relatório "${titulo}" é só para funcionário com permissão (o Lion e as automações não leem).`);
  if (!perms.some((p) => can(actor, p))) throw new PermissionError(`Sem permissão para o relatório "${titulo}"`);
  for (const p of requires) if (!can(actor, p)) throw new PermissionError(`Sem permissão para o relatório "${titulo}" (precisa também de "${p}")`);
}

export function dreMensal(cid, { from, to, entity_id, unit_id }, actor) {
  leitor225(actor, 'DRE gerencial mês a mês', ['contabil.ver']);
  const units = commercialUnits(cid, actor, unit_id || null); // null = sem filtro; restrito = só as unidades dele
  const months = monthsBetween(from, to);
  if (months.length > DRE_MAX_MESES) throw fail('PERIODO_LONGO', `Escolha no máximo ${DRE_MAX_MESES} meses no DRE mês a mês (o período tem ${months.length}).`);
  const per = months.map((m) => {
    const a = `${m}-01` < from ? from : `${m}-01`; const b = monthEnd(m) > to ? to : monthEnd(m);
    return dreFor(cid, a, b, entity_id, units);
  });
  const n = months.length;
  // linhas: grupo, contas do grupo (ordem do código), resultado bruto depois dos custos, resultado do período
  const groupVals = DRE_GROUPS.map((g) => per.map((p) => p.groups.find((x) => x.key === g.key)?.total_cents || 0));
  const sum = (arr) => arr.reduce((s, v) => s + v, 0);
  const recTotal = sum(groupVals[0]);
  const pct = (v) => (recTotal ? v / recTotal : null);
  const line = (code, label, vals) => [code, label, ...vals, sum(vals), pct(sum(vals))];
  const rows = [];
  DRE_GROUPS.forEach((g, gi) => {
    rows.push(line('', g.label, groupVals[gi]));
    const accs = new Map();
    per.forEach((p, mi) => {
      for (const c of p.groups.find((x) => x.key === g.key)?.contas || []) {
        if (!accs.has(c.id)) accs.set(c.id, { code: c.code, name: c.name, vals: Array(n).fill(0) });
        accs.get(c.id).vals[mi] += c.valor_cents;
      }
    });
    const codeKey = (c) => String(c).split('.').map((x) => x.padStart(6, '0')).join('.');
    for (const a of [...accs.values()].sort((x, y) => codeKey(x.code).localeCompare(codeKey(y.code)))) rows.push(line(a.code, `  ${a.name}`, a.vals));
    if (gi === 1) rows.push(line('', '= Resultado bruto', groupVals[0].map((v, i) => v - groupVals[1][i])));
  });
  const resultado = groupVals[0].map((v, i) => v - groupVals[1][i] - groupVals[2][i]);
  rows.push(line('', '= Resultado do período', resultado));
  const columns = [{ label: 'Código', type: 'text' }, { label: 'Descrição', type: 'text' }, ...months.map((m) => ({ label: mesBr(m), type: 'money' })), { label: 'Total', type: 'money' }, { label: '% da receita', type: 'pct' }];
  const gastos = sum(groupVals[1]) + sum(groupVals[2]);
  return {
    columns, rows,
    kpis: [
      { label: 'Receitas', value: recTotal, type: 'money' },
      { label: 'Custos + despesas', value: gastos, type: 'money' },
      { label: 'Resultado do período', value: sum(resultado), type: 'money' },
      { label: 'Margem (resultado ÷ receita)', value: pct(sum(resultado)), type: 'pct' },
    ],
    chart_series: { rotulos: months.map(mesBr), formato: 'brl', series: [
      { nome: 'Receitas', cor: 2, valores: groupVals[0] },
      { nome: 'Custos + despesas', cor: 1, valores: groupVals[1].map((v, i) => v + groupVals[2][i]) },
      { nome: 'Resultado', cor: 3, tipo: 'linha', valores: resultado },
    ] },
    criterios: [['Base', 'Lançamentos contábeis lançados (sem o encerramento)']],
    note: `Contabilidade gerencial: não substitui a escrituração do contador. Mesma classificação do DRE da Contabilidade (contas de receita, custo e despesa do plano de contas). % da receita = total da linha ÷ receitas do período.${units ? ' Filtro por unidade: só os lançamentos com unidade (gerados de faturas, cobranças, caixa e carros com unidade); lançamentos sem unidade não entram.' : ''}`,
    chart: [],
  };
}

// ========================================================================== 2) TCO POR CARRO (VIDA TODA)
/** Carros visíveis: escopo do restrito ∩ unidade escolhida (unidade fora do escopo → 404). */
function vehiclesFor(cid, actor, unitId) {
  const units = commercialUnits(cid, actor, unitId || null);
  const scope = scopeOf(actor, cid);
  const vis = visibleVehicleIds(cid, scope);
  return db.prepare('SELECT v.*, un.name AS unit_name FROM fleet_vehicles v LEFT JOIN units un ON un.id = v.unit_id WHERE v.company_id = ? ORDER BY v.plate').all(cid)
    .filter((v) => (!vis || vis.has(v.id)) && (!units || units.includes(v.unit_id)));
}
export const TCO_COLUMNS = [['Placa', 'text'], ['Modelo', 'text'], ['Unidade', 'text'], ['Situação', 'text'], ['Desde', 'date'], ['Até', 'date'], ['Meses', 'int'],
  ['Compra', 'money'], ['Valor residual', 'money'], ['Depreciação', 'money'], ['Manutenção e pneus', 'money'], ['Multas não cobradas', 'money'], ['Combustível e pedágios', 'money'],
  ['Fornecedores (placa)', 'money'], ['Custo fixo mensal', 'money'], ['Custos de operação', 'money'], ['TCO', 'money'], ['Receita', 'money'], ['Resultado', 'money'], ['TCO por km', 'money'],
  ['Seguro (documentos do carro)', 'money'], ['IPVA e licenciamento (documentos do carro)', 'money'], ['Falta informar', 'text']];
// 149: seguro e IPVA/licenciamento saíram do "(informativo)": entram nos custos de operação pelos documentos do carro,
// rateados pela vigência (src/frota/custos-documentos.js); o "Custo fixo mensal" é parcela, rastreador e outros.

export function tcoFrota(cid, p, actor) {
  leitor225(actor, 'TCO por carro', ['painel.ver', 'financeiro.ver'], ['frota.ver']);
  const list = vehiclesFor(cid, actor, p.unit_id);
  const rows = []; const tot = Array(TCO_COLUMNS.length).fill(0); let known = 0;
  for (const v of list) {
    const t = tco(cid, actor, v.id, { series: false }); // mesmo cálculo da ficha do carro (permissão e escopo conferidos lá)
    const b = t.breakdown || {};
    const row = [v.plate, [v.brand, v.model].filter(Boolean).join(' ') || '', v.unit_name || v.unit || 'Sem unidade', VEHICLE_STATUS[v.status] || v.status, t.from, t.to, Math.round(t.months),
      t.purchase_cents, t.residual_cents, t.depreciation_cents, (b.manutencao || 0) + (b.pneus || 0), b.multas || 0, (b.combustivel || 0) + (b.pedagios || 0),
      b.fornecedores || 0, b.custo_fixo || 0, t.operating_cents, t.tco_cents, t.revenue_cents, t.result_cents, t.tco_km_cents,
      b.seguro || null, b.impostos || null, t.missing.join('; ')];
    rows.push(row);
    if (t.tco_cents != null) known += 1;
    row.forEach((x, i) => { if (TCO_COLUMNS[i][1] === 'money' && x != null && i !== 19) tot[i] += x; });
  }
  rows.sort((a, b) => (b[16] ?? -Infinity) - (a[16] ?? -Infinity) || a[0].localeCompare(b[0]));
  if (rows.length > 1) {
    const total = TCO_COLUMNS.map(([, ty], i) => (i === 0 ? 'Total' : ty === 'money' && i !== 19 ? tot[i] : ty === 'int' || ty === 'date' ? null : ''));
    total[6] = null; total[16] = known ? tot[16] : null; total[18] = known ? tot[18] : null; total[19] = null;
    rows.push(total);
  }
  const semTco = list.length - known;
  return {
    rows,
    chart: rows.filter((r) => r[0] !== 'Total' && r[16] != null).map((r) => ({ label: r[0], value: r[16] })).slice(0, 15),
    kpis: [
      { label: 'Carros', value: list.length, type: 'int' },
      { label: `TCO somado (${known} com valor)`, value: known ? tot[16] : null, type: 'money' },
      { label: 'Receita da vida', value: tot[17], type: 'money' },
      { label: 'Resultado (receita − TCO)', value: known ? tot[18] : null, type: 'money' },
    ],
    criterios: [['Base', 'Vida toda de cada carro (da compra ou do cadastro até hoje ou a venda); o período escolhido não se aplica']],
    note: `TCO = depreciação (compra − venda ou valor de mercado informado com a fonte) + custos de operação — o mesmo cálculo de 🚗 Frota › ficha do carro › Custo total de propriedade. Seguro e IPVA/licenciamento vêm dos documentos do carro (🚗 Frota › ficha do carro › Documentos), rateados pela vigência (apólice anual ÷ 12 por mês; IPVA e licenciamento nos 12 meses do exercício; sem vigência, no mês da data do documento) e já estão nos custos de operação; o "custo fixo mensal" é só parcela, rastreador e outros, e a conta a pagar ligada ao documento é o pagamento dele (não soma de novo). 150: o seguro inclui a parte de cada carro nas apólices de 🛡️ Sinistros e seguros (prêmio dividido automaticamente entre os carros cobertos, dia a dia); documento de seguro ligado à apólice não soma.${semTco ? ` ${semTco} carro(s) sem TCO: falta valor de compra ou de mercado (coluna "Falta informar").` : ''} A Total soma só os valores calculados. Empresa (CNPJ) não se aplica.`,
  };
}

// ========================================================================== 3) AGING DE CONTAS A PAGAR
export const AGING_FAIXAS = [
  { key: 'a_vencer', label: 'A vencer', min: -Infinity, max: 0 },
  { key: 'd1_30', label: '1–30 dias', min: 1, max: 30 },
  { key: 'd31_60', label: '31–60 dias', min: 31, max: 60 },
  { key: 'd61_90', label: '61–90 dias', min: 61, max: 90 },
  { key: 'd90', label: 'Mais de 90 dias', min: 91, max: Infinity },
];
export function agingPagar(cid, { to, unit_id }, actor) {
  leitor225(actor, 'Aging de contas a pagar', ['financeiro.ver']);
  const units = commercialUnits(cid, actor, unit_id || null);
  const ref = to < today() ? to : today();
  const uc = unitClause(units, ENTRY_UNIT_SQL('e'));
  const list = db.prepare(`SELECT e.*, ${ENTRY_UNIT_SQL('e')} AS eff_unit FROM fin_entries e WHERE e.company_id = ? AND e.audience = 'fornecedor' AND e.status = 'aberto'${uc.sql}`).all(cid, ...uc.args);
  const names = unitNames(cid);
  const groups = new Map(); const tot = { qtd: 0, total: 0, vencido: 0, maior: 0, ...Object.fromEntries(AGING_FAIXAS.map((f) => [f.key, 0])) };
  for (const e of list) {
    const v = openCents(e); if (!v) continue;
    const dias = e.due_date ? daysBetween(e.due_date, ref) : 0;
    const f = AGING_FAIXAS.find((x) => dias >= x.min && dias <= x.max);
    const k = `${e.doc}|${e.eff_unit || 0}`;
    const g = groups.get(k) || { nome: e.name || '', doc: e.doc, unit: e.eff_unit ? names.get(e.eff_unit) || `Unidade ${e.eff_unit}` : 'Sem unidade', qtd: 0, total: 0, vencido: 0, maior: 0, ...Object.fromEntries(AGING_FAIXAS.map((x) => [x.key, 0])) };
    if (!g.nome && e.name) g.nome = e.name;
    for (const o of [g, tot]) { o[f.key] += v; o.total += v; o.qtd += 1; if (dias > 0) { o.vencido += v; o.maior = Math.max(o.maior, dias); } }
    groups.set(k, g);
  }
  const line = (g, a, b, c) => [a, b, c, ...AGING_FAIXAS.map((f) => g[f.key]), g.total, g.vencido, g.qtd, g.maior || 0];
  const rows = [...groups.values()].sort((a, b) => b.vencido - a.vencido || b.total - a.total || a.nome.localeCompare(b.nome, 'pt-BR'))
    .map((g) => line(g, g.nome || fmtDoc(g.doc), fmtDoc(g.doc), g.unit));
  if (rows.length > 1) rows.push(line(tot, 'Total', '', ''));
  return {
    rows,
    chart: AGING_FAIXAS.map((f) => ({ label: f.label, value: tot[f.key] })),
    kpis: [
      { label: 'Em aberto', value: tot.total, type: 'money' },
      { label: 'Vencido', value: tot.vencido, type: 'money' },
      { label: '% vencido', value: tot.total ? tot.vencido / tot.total : null, type: 'pct' },
      { label: 'Mais de 90 dias', value: tot.d90, type: 'money' },
    ],
    criterios: [['Posição em', brDate(ref)]],
    note: `Contas a pagar em aberto (saldo), situação de hoje, com o atraso contado até ${brDate(ref)}. Sem vencimento entra em "A vencer". Unidade = a do lançamento ou, sem ela, a do carro da placa. Empresa (CNPJ) não se aplica (a conta a pagar não guarda o CNPJ pagador). Aging com encargos: 💰 Financeiro › Cobrança.`,
  };
}

// ========================================================================== REGISTRO NO HUB
const r2Reports = [
  {
    key: 'dre_mensal', module: 'Contabilidade', title: 'DRE gerencial comparativo mês a mês (lançamentos contábeis)', perms: ['contabil.ver'], needs: 'acc_accounts',
    columns: [['Código', 'text'], ['Descrição', 'text'], ['Total', 'money'], ['% da receita', 'pct']], run: dreMensal,
  },
  {
    key: 'tco_frota', module: 'Frota', title: 'TCO por carro — custo total de propriedade na vida toda', perms: ['painel.ver', 'financeiro.ver'], requires: ['frota.ver'], needs: 'fleet_vehicles',
    columns: TCO_COLUMNS, run: tcoFrota,
    // PDF (A4 deitado): as colunas principais; datas, residual, fornecedores, seguro e IPVA (já somados nos custos de operação) ficam no Excel/CSV
    pdf_columns: ['Placa', 'Modelo', 'Unidade', 'Compra', 'Depreciação', 'Manutenção e pneus', 'Multas não cobradas', 'Combustível e pedágios', 'Custo fixo mensal', 'Custos de operação', 'TCO', 'Receita', 'Resultado', 'TCO por km'],
  },
  {
    key: 'aging_pagar', module: 'Financeiro', title: 'Aging de contas a pagar por faixa de atraso (fornecedor e unidade)', perms: ['financeiro.ver'], needs: 'fin_entries',
    columns: [['Fornecedor', 'text'], ['CPF/CNPJ', 'text'], ['Unidade', 'text'], ...AGING_FAIXAS.map((f) => [f.label, 'money']), ['Total em aberto', 'money'], ['Vencido', 'money'], ['Lançamentos', 'int'], ['Maior atraso (dias)', 'int']],
    run: agingPagar,
  },
];
for (const r of r2Reports) if (!REPORTS.some((x) => x.key === r.key)) REPORTS.push(r);

// ========================================================================== 4) FAVORITOS (reaproveitam os Relatórios salvos)
const reportDef = (key) => REPORTS.find((r) => r.key === key);
const canSeeDef = (actor, def) => !!def && def.perms.some((p) => can(actor, p)) && (def.requires || []).every((p) => can(actor, p));
function viewer(actor) {
  const u = human(actor);
  if (!can(actor, 'relatorios.ver')) throw new PermissionError('Sem permissão: ver o hub de relatórios (precisa de "Relatórios: ver")');
  return u;
}
const json = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };
function shapeFav(s, t = today(), cid = s.company_id) {
  const cfg = json(s.config_json); const def = reportDef(s.report_key);
  const p = resolvePeriod(cfg, t);
  return { id: s.id, name: s.name, report_key: s.report_key, report_title: def?.title || s.report_key, module: def?.module || '', period: cfg.period, period_label: PERIOD_PRESETS[cfg.period] || '',
    from: p.from, to: p.to, entity_id: cfg.entity_id || null, unit_id: cfg.unit_id || null,
    regional_id: cfg.regional || null, regional_name: cfg.regional ? nomeDaRegional(cid, cfg.regional) : null }; // 195 (P-193b)
}
/** Favoritos da pessoa (só os relatórios que ela ainda pode ver). */
export function listFavorites(cid, actor) {
  const u = viewer(actor);
  return db.prepare('SELECT * FROM bi_saved_reports WHERE company_id = ? AND owner_id = ? AND active = 1 AND favorite = 1 ORDER BY name').all(cid, u.id)
    .filter((s) => canSeeDef(actor, reportDef(s.report_key))).map((s) => shapeFav(s));
}
/** Período "relativo" quando as datas da tela batem com um dos períodos prontos (o favorito não envelhece); senão, datas fixas. */
export function presetFor(from, to, t = today()) {
  for (const k of Object.keys(PERIOD_PRESETS)) {
    if (k === 'fixo') continue;
    const p = resolvePeriod({ period: k }, t);
    if (p.from === from && p.to === to) return k;
  }
  return 'fixo';
}
export function addFavorite(cid, actor, b = {}) {
  const u = viewer(actor);
  const def = reportDef(String(b.report_key || ''));
  if (!def) throw fail('NAO_ENCONTRADO', 'Relatório não encontrado', 404);
  if (!canSeeDef(actor, def)) throw new PermissionError(`Sem permissão para o relatório "${def.title}" (é do módulo ${def.module})`);
  const from = String(b.from || ''); const to = String(b.to || '');
  const period = from && to ? presetFor(from, to) : 'mes_atual';
  const name = String(b.name || '').trim().slice(0, 100) || def.title.slice(0, 100);
  const unitId = b.unit_id ? Number(b.unit_id) : null; const entityId = b.entity_id ? Number(b.entity_id) : null;
  const regId = regionalDaConsulta(cid, b.regional)?.id || null; // 195 (P-193b): regional da tela (inválida → 400; inexistente/inativa → 404)
  // o mesmo relatório com os mesmos filtros já é favorito: devolve o que existe
  for (const s of db.prepare('SELECT * FROM bi_saved_reports WHERE company_id = ? AND owner_id = ? AND active = 1 AND favorite = 1 AND report_key = ?').all(cid, u.id, def.key)) {
    const c = json(s.config_json);
    if (c.period === period && (c.entity_id || null) === entityId && (c.unit_id || null) === unitId && (c.regional || null) === regId && (period !== 'fixo' || (c.from === from && c.to === to))) return { ...shapeFav(s), already: true };
  }
  const saved = createSaved(cid, actor, { name, report_key: def.key, period, from, to, entity_id: entityId || '', unit_id: unitId || '', regional: regId || '' }); // confere CNPJ, unidade (escopo) e regional
  db.prepare('UPDATE bi_saved_reports SET favorite = 1 WHERE id = ? AND company_id = ?').run(saved.id, cid);
  audit(cid, who(u), 'bi.relatorio_favoritado', 'bi_saved_report', saved.id, { relatorio: def.key, periodo: period });
  return shapeFav(db.prepare('SELECT * FROM bi_saved_reports WHERE id = ?').get(saved.id));
}
export function removeFavorite(cid, actor, id) {
  const u = viewer(actor);
  const s = db.prepare('SELECT * FROM bi_saved_reports WHERE id = ? AND company_id = ? AND owner_id = ? AND favorite = 1').get(Number(id), cid, u.id);
  if (!s) throw fail('NAO_ENCONTRADO', 'Favorito não encontrado', 404);
  db.prepare('UPDATE bi_saved_reports SET favorite = 0, updated_at = ? WHERE id = ?').run(Math.floor(Date.now() / 1000), s.id);
  audit(cid, who(u), 'bi.relatorio_desfavoritado', 'bi_saved_report', s.id, { relatorio: s.report_key });
  return { ok: true, id: s.id };
}

export function relatoriosR2Router({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Relatórios r2:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/favoritos', auth, wrap((req) => ({ list: listFavorites(cid(req), actor(req)) })));
  r.post('/favoritos', auth, wrap((req) => addFavorite(cid(req), actor(req), req.body || {})));
  r.post('/favoritos/:id/remover', auth, wrap((req) => removeFavorite(cid(req), actor(req), req.params.id)));
  return r;
}
