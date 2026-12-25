// ---------------------------------------------------------------------------
// Governança — PAINEL DA DIRETORIA (indicadores consolidados) e VISÃO EXECUTIVA no celular.
//  Só LEITURA: junta, num lugar só, os números que cada módulo já calcula. Nenhuma regra de negócio é
//  refeita aqui: cada bloco chama a função do módulo de origem (relatórios do hub de BI, DRE da Contabilidade,
//  projeção do Contas e caixa, rentabilidade da Frota, orçado × realizado do Orçamento, resumo de cada módulo).
//  Onde o módulo ainda não tem dados, o bloco volta com sem_dados = true (a tela mostra "sem dados"); nada é
//  estimado nem inventado.
//  FILTROS: período (mês, ano ou datas), CNPJ do grupo (legal_entities) e unidade (units). O CNPJ vale para
//  faturamento, caixa, DRE, inadimplência e orçamento (como em cada módulo); a unidade vale para a frota (o carro
//  tem unidade; cobranças e contas ainda não). COMPARAÇÃO: período anterior (mês anterior) e o mesmo período do
//  ano anterior; no mês corrente os três intervalos vão até o mesmo dia.
//  PERMISSÕES: diretoria.ver abre o painel (só administrador por padrão; HUMAN_ONLY: o Lion não vê). Cada bloco
//  exige TAMBÉM a permissão do módulo de origem (sem ela o bloco volta permitido = false, sem números).
//  Funcionário restrito às suas unidades (M07) só vê a frota das suas unidades. Isolamento: tudo por company_id.
//  EXPORTAÇÃO: CSV e XLSX (writeXlsx) só com os blocos que a pessoa pode ver; registrada no audit_log.
// Documentação: docs/DIRETORIA.md
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { audit, companyOf } from './core/tenancy.js';
import { isoDate, fmtDoc, ValidationError } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { writeXlsx } from './core/xlsx.js';
import { scopeOf, unidadesDaRegional } from './core/escopo.js'; // 183: filtro por regional no bloco da Frota
import { REPORTS, compare as orcCompare, toCsv, headerRows } from './orcamento.js';
import { dreData } from './contabilidade.js';
import { projection } from './caixa.js';
import { profitability } from './frota/rentabilidade.js';
import { headline } from './lion/dashboard.js';
import { INVOICE_UNIT_SQL } from './faturamento.js'; // 193: unidade efetiva da fatura (a da fatura ou a do carro da placa)
import { comRegional193 } from './regional-193.js'; // 193 (P-183a): regional nos blocos consolidados que têm unidade
import { companySummary as osSummary } from './frota/ordens.js';
import { companySummary as comprasSummary } from './compras.js';
import { companySummary as precoSummary, hasData as precoHasData } from './precificacao.js';
import { companySummary as rhSummary, hasData as rhHasData } from './rh.js';
import { companySummary as complianceSummary } from './compliance.js';
import { companySummary as integracoesSummary, hasData as integracoesHasData } from './integracoes.js';
import { companySummary as juridicoSummary, hasData as juridicoHasData } from './juridico.js';
import { companySummary as qualidadeSummary, hasData as qualidadeHasData } from './qualidade.js';
import { companySummary as fiscalSummary, hasData as fiscalHasData } from './fiscal.js';
import { myQueue, listAutoaprovacoes, countAutoaprovacoesPendentes } from './alcadas.js';
import { companySummary as govSummary, hasData as govHasData, eticaResumo } from './governanca.js';

const DAY = 86400;
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const hasCol = (t, c) => has(t) && db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
const pad = (n) => String(n).padStart(2, '0');
const sum = (l, f = (x) => x) => l.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '');
const monthEnd = (ym) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`; };
const shiftYm = (ym, n) => { const [y, m] = ym.split('-').map(Number); const t = y * 12 + (m - 1) + n; return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`; };
/** Data ISO ± n meses (o dia fica limitado ao último dia do mês). */
export const shiftMonths = (iso, n) => { const ym = shiftYm(iso.slice(0, 7), n); const d = Math.min(Number(iso.slice(8, 10)), Number(monthEnd(ym).slice(8, 10))); return `${ym}-${pad(d)}`; };
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY * 1000).toISOString().slice(0, 10);
const daysIncl = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / (DAY * 1000)) + 1;
const tsOf = (iso) => Date.parse(`${iso}T00:00:00-04:00`) / 1000; // início do dia em Cuiabá
const ymLabel = (ym) => `${MESES[Number(ym.slice(5, 7)) - 1]}/${ym.slice(0, 4)}`;

// ========================================================================== QUEM PODE
function viewer(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente pessoas da diretoria veem o painel consolidado. O Lion não vê.');
  requirePerm(actor, 'diretoria.ver', 'Sem permissão: ver o Painel da diretoria (precisa de "Diretoria: ver o painel consolidado")');
  return actor.user;
}
/** Cada bloco também exige a permissão do módulo de origem (qualquer uma da lista). */
export const BLOCK_PERMS = {
  faturamento: { perms: ['faturamento.ver'], label: 'Faturamento: ver' },
  caixa_realizado: { perms: ['financeiro.ver'], label: 'Financeiro: ver' },
  resultado: { perms: ['contabil.ver'], label: 'Contabilidade: ver' },
  caixa: { perms: ['financeiro.ver'], label: 'Financeiro: ver' },
  inadimplencia: { perms: ['financeiro.ver'], label: 'Financeiro: ver' },
  frota: { perms: ['frota.ver'], label: 'Frota: ver' },
  comercial: { perms: ['painel.ver'], label: 'Painel executivo: ver' },
  orcamento: { perms: ['orcamento.ver', 'orcamento.editar', 'orcamento.aprovar'], label: 'Orçamento: ver' },
};
const allowed = (actor, key) => BLOCK_PERMS[key].perms.some((p) => can(actor, p));
const denied = (key, extra = null) => ({ permitido: false, motivo: extra || `Sem permissão do módulo de origem (precisa de "${BLOCK_PERMS[key].label}")` });

// ========================================================================== PERÍODO E COMPARAÇÕES
/**
 * Intervalos do painel. f.periodo: 'mes' (f.mes = AAAA-MM; padrão: mês atual), 'ano' (f.ano) ou 'custom' (f.from, f.to,
 * no máximo 366 dias). Devolve { atual, anterior, ano_anterior } com from/to ISO e rótulo. No mês/ano corrente os
 * intervalos vão até hoje e as comparações até o mesmo dia.
 */
export function periodos(f = {}, t = today()) {
  const tipo = ['mes', 'ano', 'custom'].includes(f.periodo) ? f.periodo : 'mes';
  const curYm = t.slice(0, 7);
  const r = (from, to, label) => ({ from, to, label, dias: daysIncl(from, to) });
  if (tipo === 'mes') {
    const ym = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(f.mes || '')) ? String(f.mes) : curYm;
    if (ym > curYm) throw fail('PERIODO_FUTURO', 'Escolha um mês até o mês atual');
    const partial = ym === curYm;
    const day = Number(t.slice(8, 10));
    const upTo = (m) => (partial ? `${m}-${pad(Math.min(day, Number(monthEnd(m).slice(8, 10))))}` : monthEnd(m));
    const prev = shiftYm(ym, -1); const last = shiftYm(ym, -12);
    const suf = partial ? ` (até dia ${day})` : '';
    return { tipo, atual: r(`${ym}-01`, upTo(ym), ymLabel(ym) + suf), anterior: r(`${prev}-01`, upTo(prev), ymLabel(prev) + suf), ano_anterior: r(`${last}-01`, upTo(last), ymLabel(last) + suf) };
  }
  if (tipo === 'ano') {
    const y = /^\d{4}$/.test(String(f.ano || '')) ? Number(f.ano) : Number(t.slice(0, 4));
    if (y > Number(t.slice(0, 4))) throw fail('PERIODO_FUTURO', 'Escolha um ano até o ano atual');
    const to = y === Number(t.slice(0, 4)) ? t : `${y}-12-31`;
    const suf = y === Number(t.slice(0, 4)) ? ` (até ${brDate(t).slice(0, 5)})` : '';
    return { tipo, atual: r(`${y}-01-01`, to, `${y}${suf}`), anterior: null, ano_anterior: r(`${y - 1}-01-01`, shiftMonths(to, -12), `${y - 1}${suf}`) };
  }
  const from = isoDate(f.from); const to = isoDate(f.to);
  if (!from || !to) throw fail('DATA_INVALIDA', 'Escolha as duas datas');
  if (to < from) throw fail('PERIODO_INVALIDO', 'A data final é antes da inicial');
  if (to > t) throw fail('PERIODO_FUTURO', 'A data final não pode passar de hoje');
  if (daysIncl(from, to) > 366) throw fail('PERIODO_LONGO', 'Escolha no máximo 1 ano');
  const pTo = addDays(from, -1); const pFrom = addDays(pTo, -(daysIncl(from, to) - 1));
  const lab = (a, b) => `${brDate(a)} a ${brDate(b)}`;
  return { tipo, atual: r(from, to, lab(from, to)), anterior: r(pFrom, pTo, lab(pFrom, pTo)), ano_anterior: r(shiftMonths(from, -12), shiftMonths(to, -12), lab(shiftMonths(from, -12), shiftMonths(to, -12))) };
}
/** Calcula fn para o período atual e as comparações (null quando a comparação não se aplica). */
const triple = (p, fn) => ({ atual: fn(p.atual), anterior: p.anterior ? fn(p.anterior) : null, ano_anterior: p.ano_anterior ? fn(p.ano_anterior) : null });

// ========================================================================== FILTROS (CNPJ, UNIDADE, ESCOPO)
function filtros(cid, actor, f) {
  const scope = scopeOf(actor, cid); // null = vê tudo; lista = restrito às suas unidades
  let entity = null; let unit = null;
  if (f.entity_id) {
    entity = db.prepare('SELECT id, razao, fantasia, cnpj FROM legal_entities WHERE id = ? AND company_id = ?').get(Number(f.entity_id), cid);
    if (!entity) throw fail('NAO_ENCONTRADO', 'Empresa do grupo (CNPJ) não encontrada', 404);
  }
  if (f.unit_id) {
    unit = has('units') ? db.prepare('SELECT id, name, entity_id FROM units WHERE id = ? AND company_id = ?').get(Number(f.unit_id), cid) : null;
    if (!unit) throw fail('NAO_ENCONTRADO', 'Unidade não encontrada', 404);
    if (scope && !scope.includes(unit.id)) throw fail('FORA_DA_UNIDADE', 'Esta unidade não é das suas', 403);
  }
  // 183: regional (padrão: todas). Filtra os carros pelas unidades da regional, sempre dentro do que a pessoa já vê
  // (unidade escolhida e escopo do restrito). Os blocos consolidados do grupo não têm unidade e ficam sem este filtro.
  let regional = null; let regUnits = null;
  if (f.regional && f.regional !== 'todas') {
    regional = has('regionais') ? db.prepare('SELECT id, nome FROM regionais WHERE id = ? AND company_id = ? AND ativo = 1').get(Number(f.regional), cid) : null;
    if (!regional) throw fail('NAO_ENCONTRADO', 'Regional não encontrada', 404);
    regUnits = unidadesDaRegional(cid, regional.id);
  }
  // carros visíveis: unidade escolhida e/ou escopo do funcionário restrito (null = todos)
  let only = null;
  let onlyUnits; // 203 (P-183l): as mesmas unidades que filtram os carros valem para o "adiantamento de clientes" da rentabilidade
  if (has('fleet_vehicles') && hasCol('fleet_vehicles', 'unit_id') && (unit || scope || regional)) {
    let units = unit ? [unit.id] : scope;
    if (regUnits) units = (units || regUnits).filter((u) => regUnits.includes(u));
    onlyUnits = [...units];
    only = new Set(units.length ? db.prepare(`SELECT id FROM fleet_vehicles WHERE company_id = ? AND unit_id IN (${units.map(() => '?').join(',')})`).pluck().all(cid, ...units) : []);
  }
  return {
    scope, entity, unit, only, onlyUnits, restrito: !!scope, regional,
    entity_id: entity ? entity.id : '',
    entity_name: entity ? `${entity.fantasia || entity.razao} · ${fmtDoc(entity.cnpj)}` : 'Grupo todo (todos os CNPJs)',
    regUnits, // 193: unidades da regional (null = sem filtro). Vale nos blocos consolidados que têm unidade (REGIONAL_BLOCOS)
    unit_name: `${unit ? unit.name : (scope ? 'Suas unidades' : 'Todas as unidades')}${regional ? ` · regional: ${regional.nome} (nos blocos com unidade; orçamento e pendências são da empresa toda)` : ''}`,
  };
}
// 193 (P-183a): com a regional escolhida, cada bloco diz se foi filtrado (tem unidade) ou se é da empresa toda.
export const REGIONAL_BLOCOS = {
  faturamento: { aplicada: true, como: 'faturas das unidades da regional (unidade da fatura ou do carro da placa)' },
  caixa_realizado: { aplicada: true, como: 'movimentações das contas das unidades da regional (conta sem unidade fica de fora)' },
  resultado: { aplicada: true, como: 'lançamentos contábeis com unidade da regional (lançamento sem unidade fica de fora)' },
  caixa: { aplicada: true, como: 'contas e cobranças das unidades da regional' },
  inadimplencia: { aplicada: true, como: 'cobranças das unidades da regional' },
  frota: { aplicada: true, como: 'carros das unidades da regional' },
  comercial: { aplicada: true, como: 'pedidos de reserva das unidades da regional (pedido sem unidade fica de fora)' },
  orcamento: { aplicada: false, como: 'o orçamento não tem unidade: número da empresa toda' },
};
const inUnits = (expr, units) => (units.length ? ` AND ${expr} IN (${units.map(Number).filter((n) => Number.isInteger(n) && n > 0).join(',') || 'NULL'})` : ' AND 0');
const restrictedBlock = () => ({ permitido: false, motivo: 'Você está restrito às suas unidades: os números consolidados do grupo não aparecem (só a frota das suas unidades).' });

// ========================================================================== BLOCOS
const report = (key) => REPORTS.find((r) => r.key === key);

/** Receita faturada (faturas emitidas, sem as canceladas) por CNPJ — relatório "faturamento_cnpj" do hub de BI. */
function blocoFaturamento(cid, actor, p, F) {
  if (F.restrito) return restrictedBlock();
  if (!allowed(actor, 'faturamento')) return denied('faturamento');
  if (!has('invoices') || !db.prepare(`SELECT 1 FROM invoices WHERE company_id = ? ${F.entity_id ? 'AND entity_id = ?' : ''} LIMIT 1`).get(cid, ...(F.entity_id ? [F.entity_id] : []))) {
    return { permitido: true, sem_dados: true, nota: 'Nenhuma fatura emitida no Faturamento' + (F.entity_id ? ' por este CNPJ.' : '.') };
  }
  const def = report('faturamento_cnpj');
  const calc = (r) => {
    // 193: com regional, a MESMA consulta do relatório "faturamento_cnpj" só com as faturas das unidades da regional
    const rows = F.regUnits ? { rows: db.prepare(`SELECT substr(i.issue_date, 1, 7) AS mes, le.fantasia, le.razao, le.cnpj, COUNT(*) AS n,
          SUM(CASE WHEN i.status != 'cancelada' THEN i.total_cents ELSE 0 END) AS emitido, SUM(CASE WHEN i.status = 'paga' THEN i.total_cents ELSE 0 END) AS pago, SUM(i.status = 'cancelada') AS canc
        FROM invoices i JOIN legal_entities le ON le.id = i.entity_id WHERE i.company_id = ? AND i.issue_date BETWEEN ? AND ? ${F.entity_id ? 'AND i.entity_id = ?' : ''}${inUnits(INVOICE_UNIT_SQL('i'), F.regUnits)}
        GROUP BY mes, i.entity_id ORDER BY mes, le.razao`).all(cid, r.from, r.to, ...(F.entity_id ? [Number(F.entity_id)] : []))
      .map((x) => [x.mes, `${x.fantasia || x.razao} · ${fmtDoc(x.cnpj)}`, x.n, x.emitido, x.pago, x.canc]) }
      : def.run(cid, { from: r.from, to: r.to, entity_id: F.entity_id });
    // colunas: Mês, CNPJ emissor, Faturas emitidas, Emitido, Recebido (pagas), Canceladas
    const faturas = sum(rows.rows, (x) => x[2] - x[5]);
    const faturado = sum(rows.rows, (x) => x[3]);
    return { faturado_cents: faturado, faturas, faturas_pagas_cents: sum(rows.rows, (x) => x[4]), canceladas: sum(rows.rows, (x) => x[5]), ticket_medio_cents: faturas ? Math.round(faturado / faturas) : null, _rows: rows.rows };
  };
  const t = triple(p, calc);
  const porCnpj = new Map();
  for (const x of t.atual._rows) { const c = porCnpj.get(x[1]) || { nome: x[1], faturado_cents: 0, faturas: 0, faturas_pagas_cents: 0 }; c.faturado_cents += x[3]; c.faturas += x[2] - x[5]; c.faturas_pagas_cents += x[4]; porCnpj.set(x[1], c); }
  for (const k of ['atual', 'anterior', 'ano_anterior']) if (t[k]) delete t[k]._rows;
  return { permitido: true, sem_dados: false, ...t, por_cnpj: [...porCnpj.values()].sort((a, b) => b.faturado_cents - a.faturado_cents), fonte: '🧾 Faturamento (faturas pela data de emissão; canceladas não entram)' };
}

/** Receita recebida e despesas pagas: fluxo de caixa realizado (relatório "fluxo_caixa": sem transferências). */
function blocoCaixaRealizado(cid, actor, p, F) {
  if (F.restrito) return restrictedBlock();
  if (!allowed(actor, 'caixa_realizado')) return denied('caixa_realizado');
  const any = has('fin_movements') && db.prepare(`SELECT 1 FROM fin_movements m JOIN fin_accounts a ON a.id = m.account_id WHERE m.company_id = ? ${F.entity_id ? 'AND a.entity_id = ?' : ''} LIMIT 1`).get(cid, ...(F.entity_id ? [F.entity_id] : []));
  if (!any) return { permitido: true, sem_dados: true, nota: 'Nenhuma movimentação nas contas (💰 Contas e caixa)' + (F.entity_id ? ' deste CNPJ.' : '.') };
  const def = report('fluxo_caixa');
  const calc = (r) => {
    // 193: com regional, a MESMA regra do relatório "fluxo_caixa" (sem transferências) só nas contas das unidades da regional
    const rows = F.regUnits ? db.prepare(`SELECT substr(m.date, 1, 7) AS mes, SUM(CASE WHEN m.amount_cents > 0 THEN m.amount_cents ELSE 0 END) AS ent, SUM(CASE WHEN m.amount_cents < 0 THEN -m.amount_cents ELSE 0 END) AS sai, COUNT(*) AS n
        FROM fin_movements m JOIN fin_accounts a ON a.id = m.account_id WHERE m.company_id = ? AND m.transfer_group IS NULL AND m.date BETWEEN ? AND ? ${F.entity_id ? 'AND a.entity_id = ?' : ''}${inUnits('a.unit_id', F.regUnits)} GROUP BY mes`)
      .all(cid, r.from, r.to, ...(F.entity_id ? [Number(F.entity_id)] : [])).map((x) => [x.mes, x.ent, x.sai, x.ent - x.sai, x.n])
      : def.run(cid, { from: r.from, to: r.to, entity_id: F.entity_id }).rows; // Mês, Entradas, Saídas, Resultado, Movimentações
    const ent = sum(rows, (x) => x[1]); const sai = sum(rows, (x) => x[2]);
    return { recebido_cents: ent, despesas_cents: sai, resultado_caixa_cents: ent - sai, movimentacoes: sum(rows, (x) => x[4]) };
  };
  return { permitido: true, sem_dados: false, ...triple(p, calc), fonte: '💰 Contas e caixa (entradas e saídas das contas; transferências não entram, estornos se anulam)' };
}

/** Resultado gerencial: DRE da Contabilidade (só lançamentos lançados). */
function blocoResultado(cid, actor, p, F) {
  if (F.restrito) return restrictedBlock();
  if (!allowed(actor, 'resultado')) return denied('resultado');
  const any = has('acc_entries') && db.prepare(`SELECT 1 FROM acc_entries WHERE company_id = ? AND status = 'lancado' ${F.entity_id ? 'AND entity_id = ?' : ''} LIMIT 1`).get(cid, ...(F.entity_id ? [F.entity_id] : []));
  if (!any) return { permitido: true, sem_dados: true, nota: 'Nenhum lançamento contábil lançado (📒 Contabilidade)' + (F.entity_id ? ' neste CNPJ.' : '.') };
  const calc = (r) => {
    // 193: com regional, soma a DRE de cada unidade da regional (mesmo filtro por unidade do relatório, 108)
    const d = F.regUnits
      ? F.regUnits.map((u) => dreData(cid, { from: r.from, to: r.to, entity_id: F.entity_id || '', unit_id: u })).reduce((a, x) => { for (const k of Object.keys(a)) a[k] += x[k]; return a; }, { receitas_cents: 0, custos_cents: 0, resultado_bruto_cents: 0, despesas_cents: 0, resultado_cents: 0 })
      : dreData(cid, { from: r.from, to: r.to, entity_id: F.entity_id || '' });
    return { receitas_cents: d.receitas_cents, custos_cents: d.custos_cents, resultado_bruto_cents: d.resultado_bruto_cents, despesas_cents: d.despesas_cents, resultado_cents: d.resultado_cents, margem: d.receitas_cents ? Math.round((d.resultado_cents / d.receitas_cents) * 1000) / 10 : null };
  };
  return { permitido: true, sem_dados: false, ...triple(p, calc), fonte: '📒 Contabilidade › DRE gerencial (competência; não substitui a escrituração do contador)' };
}

/** Caixa disponível hoje e projeção 30/60/90 dias (projeção do Contas e caixa). Não depende do período. */
function blocoCaixa(cid, actor, F) {
  if (F.restrito) return restrictedBlock();
  if (!allowed(actor, 'caixa')) return denied('caixa');
  const any = has('fin_accounts') && db.prepare(`SELECT 1 FROM fin_accounts WHERE company_id = ? AND active = 1 ${F.entity_id ? 'AND entity_id = ?' : ''} LIMIT 1`).get(cid, ...(F.entity_id ? [F.entity_id] : []));
  if (!any) return { permitido: true, sem_dados: true, nota: 'Nenhuma conta cadastrada no 💰 Contas e caixa' + (F.entity_id ? ' para este CNPJ.' : '.') };
  const proj = [30, 60, 90].map((dias) => {
    const r = projection(cid, actor, { dias, ...(F.entity_id ? { entity_id: F.entity_id } : {}) }).resumo;
    return { dias, saldo_final_cents: r.saldo_final_cents, a_receber_cents: r.a_receber_cents, a_pagar_cents: r.a_pagar_cents, menor_saldo_cents: r.menor_saldo_cents, menor_saldo_data: r.menor_saldo_data, negativo_em: r.negativo?.data || null, saldo_atual_cents: r.saldo_atual_cents };
  });
  return { permitido: true, sem_dados: false, hoje: today(), saldo_atual_cents: proj[0].saldo_atual_cents, projecao: proj.map(({ saldo_atual_cents, ...x }) => x), fonte: '💰 Contas e caixa › Fluxo (saldo das contas + a receber − a pagar pelo vencimento; vencidos à parte)' };
}

/** Inadimplência e aging das cobranças vencidas (mesma base da projeção do caixa). Situação de hoje. */
function blocoInadimplencia(cid, actor, F) {
  if (F.restrito) return restrictedBlock();
  if (!allowed(actor, 'inadimplencia')) return denied('inadimplencia');
  if (!has('fin_entries') || !db.prepare("SELECT 1 FROM fin_entries WHERE company_id = ? AND audience = 'cliente' LIMIT 1").get(cid)) {
    return { permitido: true, sem_dados: true, nota: 'Nenhuma cobrança de cliente no 💰 Financeiro.' };
  }
  const pr = projection(cid, actor, { dias: 180, ...(F.entity_id ? { entity_id: F.entity_id } : {}) });
  const r = pr.resumo;
  const venc = pr.vencidos.filter((e) => e.audience === 'cliente');
  const faixas = [['1 a 30 dias', 1, 30], ['31 a 60 dias', 31, 60], ['61 a 90 dias', 61, 90], ['mais de 90 dias', 91, Infinity]].map(([label, a, b]) => {
    const l = venc.filter((e) => (e.dias ?? 0) >= a && (e.dias ?? 0) <= b);
    return { label, qtd: l.length, valor_cents: sum(l, (e) => e.amount_cents) };
  });
  const semData = venc.filter((e) => e.dias == null || e.dias < 1);
  if (semData.length) faixas.push({ label: 'sem vencimento informado', qtd: semData.length, valor_cents: sum(semData, (e) => e.amount_cents) });
  const listed = sum(faixas, (x) => x.valor_cents);
  if (listed < r.vencidos_receber_cents) faixas.push({ label: 'não detalhado (lista longa)', qtd: r.vencidos_receber - sum(faixas, (x) => x.qtd), valor_cents: r.vencidos_receber_cents - listed });
  const aberto = r.vencidos_receber_cents + r.a_receber_cents;
  return {
    permitido: true, sem_dados: false, hoje: pr.hoje,
    vencido_cents: r.vencidos_receber_cents, vencidos: r.vencidos_receber, a_vencer_180_cents: r.a_receber_cents,
    pct_inadimplencia: aberto ? Math.round((r.vencidos_receber_cents / aberto) * 1000) / 10 : null,
    aging: faixas, pagar_vencido_cents: r.vencidos_pagar_cents, pagar_vencidos: r.vencidos_pagar,
    fonte: '💰 Financeiro (cobranças em aberto pelo vencimento; % = vencido ÷ (vencido + a vencer em 180 dias))',
  };
}

/** Ocupação e rentabilidade da frota, diária média (rentabilidade por carro). Unidade filtra os carros. */
function blocoFrota(cid, actor, p, F) {
  if (!allowed(actor, 'frota')) return denied('frota');
  if (!has('fleet_vehicles')) return { permitido: true, sem_dados: true, nota: 'Nenhum veículo cadastrado na 🚗 Frota.' };
  const nVeh = F.only ? F.only.size : db.prepare('SELECT COUNT(*) FROM fleet_vehicles WHERE company_id = ?').pluck().get(cid);
  if (!nVeh) return { permitido: true, sem_dados: true, nota: F.unit || F.restrito ? 'Nenhum veículo nesta(s) unidade(s).' : 'Nenhum veículo cadastrado na 🚗 Frota.' };
  const valores = can(actor, 'financeiro.ver') || can(actor, 'painel.ver'); // como o relatório "Rentabilidade por carro" do hub
  const unitOf = hasCol('fleet_vehicles', 'unit_id') ? new Map(db.prepare('SELECT v.id, u.name FROM fleet_vehicles v LEFT JOIN units u ON u.id = v.unit_id WHERE v.company_id = ?').all(cid).map((x) => [x.id, x.name || 'Sem unidade'])) : new Map();
  let lastList = null; let adiant = { cents: 0, n: 0 };
  const calc = (r) => {
    const out = profitability(cid, { from: r.from, to: r.to, ...(F.only ? { only: F.only, units: Array.isArray(F.onlyUnits) ? F.onlyUnits : undefined } : {}) }); // 203 (P-183l): unidade de quem pede
    if (r === p.atual) { lastList = out.list; adiant = { cents: out.totals.adiantamento_clientes_cents || 0, n: out.totals.adiantamento_clientes_n || 0 }; }
    const rented = sum(out.list, (x) => x.rented_days);
    const o = { veiculos: out.totals.vehicles, dias_locados: rented, ocupacao: Math.round(out.totals.occupancy * 1000) / 10 };
    if (valores) Object.assign(o, { receita_cents: out.totals.revenue_cents, custos_cents: out.totals.costs_cents, resultado_cents: out.totals.result_cents, margem: out.totals.revenue_cents ? Math.round((out.totals.result_cents / out.totals.revenue_cents) * 1000) / 10 : null, diaria_media_cents: rented ? Math.round(out.totals.revenue_cents / rented) : null, carros_com_prejuizo: out.totals.prejuizo });
    return o;
  };
  const t = triple(p, calc);
  const porUnidade = new Map();
  for (const v of lastList || []) {
    const k = unitOf.get(v.id) || 'Sem unidade';
    const u = porUnidade.get(k) || { unidade: k, veiculos: 0, ativos: 0, locados: 0, receita_cents: 0, resultado_cents: 0 };
    u.veiculos += 1; u.ativos += v.active_days; u.locados += v.rented_days; u.receita_cents += v.revenue_cents; u.resultado_cents += v.result_cents;
    porUnidade.set(k, u);
  }
  const por_unidade = [...porUnidade.values()].map((u) => ({ unidade: u.unidade, veiculos: u.veiculos, ocupacao: u.ativos ? Math.round((u.locados / u.ativos) * 1000) / 10 : 0, ...(valores ? { receita_cents: u.receita_cents, resultado_cents: u.resultado_cents } : {}) })).sort((a, b) => a.unidade.localeCompare(b.unidade, 'pt-BR'));
  // 203 (P-183l): adiantamento de clientes (reserva paga online ainda sem carro retirado) — fora da receita; para quem é
  // restrito ou filtrou unidade/regional, só os lançamentos dessas unidades (antes vinha sempre zerado nesses casos).
  const notaAdiant = valores && adiant.cents ? `Adiantamento de clientes: R$ ${(adiant.cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} em ${adiant.n} pagamento(s) online de reserva ainda sem carro retirado (fora da receita).` : null;
  return { permitido: true, sem_dados: false, valores, ...t, por_unidade, ...(valores ? { adiantamento_clientes_cents: adiant.cents, adiantamento_clientes_n: adiant.n } : {}), nota: valores ? notaAdiant : 'Receita e resultado da frota exigem "Financeiro: ver" ou "Painel executivo: ver".', fonte: '🚗 Frota › Rentabilidade (ocupação = dias locados ÷ dias na frota; diária média = receita ÷ dias locados)' };
}

/** Ticket médio e receita das reservas pagas (mesmo cálculo do Painel do gestor). */
function blocoComercial(cid, actor, p, F) {
  if (F.restrito) return restrictedBlock();
  if (!allowed(actor, 'comercial')) return denied('comercial');
  const any = db.prepare('SELECT 1 FROM reservation_requests WHERE company_id = ? LIMIT 1').get(cid) || db.prepare('SELECT 1 FROM payments WHERE company_id = ? LIMIT 1').get(cid);
  if (!any) return { permitido: true, sem_dados: true, nota: 'Nenhum pedido de reserva no 🦁 Comercial.' };
  const calc = (r) => {
    const h = headline(cid, tsOf(r.from), tsOf(r.to) + DAY, F.regUnits || null); // 193: com regional, só os pedidos das unidades dela
    return { pedidos: h.pedidos, receita_reservas_cents: h.receita, reservas_pagas: h.pagos, ticket_medio_cents: h.ticket_medio, conversao: h.conversao, reembolsado_cents: h.reembolsado };
  };
  return { permitido: true, sem_dados: false, ...triple(p, calc), nota: F.entity_id ? 'Reservas não têm CNPJ: este bloco é sempre do grupo todo.' : null, fonte: '🦁 Comercial › Painel (pagamentos confirmados pela data do pagamento; ticket = receita ÷ reservas pagas)' };
}

/** Orçado × realizado (versão APROVADA do ano do fim do período, regime de caixa), no mês e no acumulado. */
function blocoOrcamento(cid, actor, p, F) {
  if (F.restrito) return restrictedBlock();
  if (!allowed(actor, 'orcamento')) return denied('orcamento');
  const year = Number(p.atual.to.slice(0, 4)); const month = Number(p.atual.to.slice(5, 7));
  const b = has('budgets') ? db.prepare("SELECT id, version FROM budgets WHERE company_id = ? AND year = ? AND status = 'aprovado' AND IFNULL(entity_id, 0) = ?").get(cid, year, Number(F.entity_id) || 0) : null;
  if (!b) return { permitido: true, sem_dados: true, nota: `Não há orçamento APROVADO para ${year}${F.entity_id ? ' neste CNPJ' : ' (grupo todo)'} (📊 Orçamento e BI).` };
  const r = orcCompare(cid, actor, b.id, { basis: 'caixa', month });
  const pick = (k) => ({ receitas: r.totals.receitas[k], despesas: r.totals.despesas[k], resultado: r.totals.resultado[k] });
  return { permitido: true, sem_dados: false, ano: year, mes: month, mes_label: `${MESES[month - 1]}/${year}`, versao: b.version, mes_ref: pick('mes'), acumulado: pick('ytd'), estouros: r.estouros, fonte: '📊 Orçamento e BI › Orçado × realizado (regime de caixa)' };
}

/** Pendências críticas: cada item só aparece para quem vê o módulo de origem (o resto vira "sem permissão"). */
function pendencias(cid, actor, F) {
  if (F.restrito) return { ...restrictedBlock(), itens: [] };
  const itens = []; const semPermissao = [];
  const add = (perms, label, fn) => {
    if (!perms.some((x) => can(actor, x))) { semPermissao.push(label); return; }
    try { for (const it of fn() || []) if (it && it.n) itens.push(it); } catch (err) { console.error(`Diretoria (${label}):`, err.message); }
  };
  add(['manutencao.ver', 'manutencao.aprovar'], 'Manutenção', () => (has('fleet_work_orders') ? [((s) => ({ key: 'os_aprovacao', grupo: 'Aprovações', label: 'OS de manutenção aguardando aprovação', n: s.aguardando_aprovacao, valor_cents: s.aguardando_aprovacao_cents, nivel: 'medio', onde: 'Frota › Ordens de serviço' }))(osSummary(cid))] : []));
  add(['compras.aprovar', 'compras.gerenciar', 'compras.solicitar'], 'Compras', () => (has('purchases') ? [((s) => ({ key: 'compras_aprovacao', grupo: 'Aprovações', label: 'Compras aguardando aprovação', n: s.aguardando_aprovacao, valor_cents: s.aguardando_aprovacao_cents, nivel: 'medio', onde: '📦 Compras › Requisições' }))(comprasSummary(cid))] : []));
  add(['precos.ver', 'precos.aprovar'], 'Precificação', () => (has('price_rules') && precoHasData(cid) ? [{ key: 'precos_aprovacao', grupo: 'Aprovações', label: 'Sugestões de preço aguardando decisão', n: precoSummary(cid).sugestoes_pendentes, nivel: 'medio', onde: '🦁 Comercial › Precificação' }] : []));
  add(['rh.ver', 'rh.gerenciar', 'rh.aprovar_ferias'], 'RH', () => (has('hr_employees') && rhHasData(cid) ? [{ key: 'ferias_aprovacao', grupo: 'Aprovações', label: 'Férias aguardando aprovação', n: rhSummary(cid).ferias_aguardando_aprovacao, nivel: 'medio', onde: '👥 RH' }] : []));
  if (has('alc_rules') && db.prepare('SELECT 1 FROM alc_rules WHERE company_id = ? AND active = 1 LIMIT 1').get(cid)) {
    try { const q = myQueue(cid, actor); if (q.length) itens.push({ key: 'alcadas_minhas', grupo: 'Aprovações', label: 'Aguardando a SUA aprovação (alçadas)', n: q.length, valor_cents: sum(q, (x) => x.valor_cents), nivel: 'alto', onde: '✍️ Alçadas' }); } catch (err) { console.error('Diretoria (alçadas):', err.message); }
  }
  // 078: autoaprovações (administrador aprovou a própria solicitação) aguardando conferência
  if (has('alc_decisions')) {
    try { const n = countAutoaprovacoesPendentes(cid); if (n) itens.push({ key: 'autoaprovacoes', grupo: 'Aprovações', label: 'Autoaprovações para conferir', n, nivel: 'medio', onde: '🏛️ Diretoria › Autoaprovações' }); } catch (err) { console.error('Diretoria (autoaprovações):', err.message); }
  }
  add(['integracoes.gerenciar'], 'Integrações', () => (has('integration_logs') && integracoesHasData(cid) ? [((s) => ({ key: 'integracoes_erro', grupo: 'Integrações', label: 'Integrações com erro nas últimas 24 h', n: s.com_erro_24h, detalhe: s.integracoes_com_erro.slice(0, 5).join(', '), nivel: 'alto', onde: '🔌 Integrações' }))(integracoesSummary(cid))] : []));
  add(['compliance.ver', 'compliance.gerenciar'], 'Compliance', () => (has('compliance_risks') ? ((s) => [
    { key: 'riscos_criticos', grupo: 'Compliance', label: 'Riscos CRÍTICOS ativos', n: s.riscos_criticos, nivel: 'alto', onde: '🛡️ Compliance' },
    { key: 'riscos_altos', grupo: 'Compliance', label: 'Riscos altos ativos', n: s.riscos_altos, nivel: 'medio', onde: '🛡️ Compliance' },
    { key: 'incidentes', grupo: 'Compliance', label: 'Incidentes de segurança/LGPD abertos', n: s.incidentes_abertos, nivel: 'alto', onde: '🛡️ Compliance' },
    { key: 'revisoes_risco', grupo: 'Compliance', label: 'Revisões de risco vencidas', n: s.revisoes_vencidas, nivel: 'medio', onde: '🛡️ Compliance' },
  ])(complianceSummary(cid)) : []));
  add(['juridico.ver', 'juridico.gerenciar'], 'Jurídico', () => (has('legal_cases') && juridicoHasData(cid) ? ((s) => [
    { key: 'prazos_vencidos', grupo: 'Jurídico', label: 'Prazos jurídicos VENCIDOS', n: s.prazos_vencidos, nivel: 'alto', onde: '⚖️ Jurídico' },
    { key: 'prazos_7', grupo: 'Jurídico', label: 'Prazos jurídicos em até 7 dias', n: s.prazos_7_dias, nivel: 'medio', onde: '⚖️ Jurídico' },
    { key: 'audiencias_7', grupo: 'Jurídico', label: 'Audiências em até 7 dias', n: s.audiencias_7_dias, nivel: 'medio', onde: '⚖️ Jurídico' },
  ])(juridicoSummary(cid)) : []));
  add(['qualidade.ver', 'qualidade.gerenciar'], 'Qualidade', () => (has('qa_materials') && qualidadeHasData(cid) ? ((s) => [
    { key: 'treinamentos_vencidos', grupo: 'Qualidade', label: 'Treinamentos externos vencidos', n: s.treinamentos_vencidos, nivel: 'medio', onde: '🏅 Qualidade' },
    { key: 'trilhas_atrasadas', grupo: 'Qualidade', label: 'Trilhas de treinamento atrasadas', n: s.trilhas_atrasadas, nivel: 'medio', onde: '🏅 Qualidade' },
    { key: 'nc_atrasadas', grupo: 'Qualidade', label: 'Não conformidades atrasadas', n: s.nc_atrasadas, nivel: 'alto', onde: '🏅 Qualidade' },
  ])(qualidadeSummary(cid)) : []));
  add(['fiscal.ver', 'fiscal.gerenciar'], 'Fiscal', () => (has('fiscal_tables') && fiscalHasData(cid) ? [{ key: 'obrigacoes_7', grupo: 'Fiscal', label: 'Obrigações fiscais vencendo em 7 dias', n: fiscalSummary(cid).obrigacoes_vencendo, nivel: 'alto', onde: '🧾 Fiscal' }] : []));
  // 099 SAL GOVERNANCE: deliberações/ações atrasadas, obrigações societárias, atas a aprovar e relatos de ética (só contagem, só para quem trata)
  add(['governanca.ver', 'governanca.gerenciar'], 'Governança', () => (has('gov_actions') && govHasData(cid) ? ((s) => [
    { key: 'gov_acoes_atrasadas', grupo: 'Governança', label: 'Ações do plano de ação (5W2H) atrasadas', n: s.acoes_atrasadas, nivel: 'alto', onde: '🧭 Governança › Plano de ação' },
    { key: 'gov_obrigacoes_vencidas', grupo: 'Governança', label: 'Obrigações societárias VENCIDAS', n: s.obrigacoes_vencidas, nivel: 'alto', onde: '🧭 Governança › Obrigações societárias' },
    { key: 'gov_obrigacoes_7', grupo: 'Governança', label: 'Obrigações societárias em até 7 dias', n: s.obrigacoes_7_dias, nivel: 'medio', onde: '🧭 Governança › Obrigações societárias' },
    { key: 'gov_atas', grupo: 'Governança', label: 'Reuniões realizadas com ata ainda não aprovada', n: s.atas_pendentes, nivel: 'medio', onde: '🧭 Governança › Reuniões e atas' },
  ])(govSummary(cid)) : []));
  if (can(actor, 'governanca.etica') && has('gov_ethics_cases')) {
    try { const n = eticaResumo(cid, actor).etica_abertos; if (n) itens.push({ key: 'etica_abertos', grupo: 'Governança', label: 'Relatos do canal de ética em aberto', n, nivel: 'alto', onde: '🧭 Governança › Canal de ética' }); } catch (err) { console.error('Diretoria (ética):', err.message); }
  }
  itens.sort((a, b) => (a.nivel === b.nivel ? 0 : a.nivel === 'alto' ? -1 : 1));
  return { permitido: true, itens, total: sum(itens, (x) => x.n), altos: sum(itens.filter((x) => x.nivel === 'alto'), (x) => x.n), sem_permissao: semPermissao };
}

// ========================================================================== PAINEL, META, EXPORTAÇÃO
export function painel(cid, actor, f = {}) {
  const u = viewer(actor);
  const p = periodos(f);
  const F = filtros(cid, actor, f);
  const safe0 = (key, fn) => { try { return fn(); } catch (err) { if (err.status === 403 || err.code === 'SEM_PERMISSAO') return denied(key, err.message); console.error(`Diretoria (${key}):`, err.message); return { permitido: true, sem_dados: true, erro: true, nota: 'Não foi possível calcular este bloco agora.' }; } };
  // 193 (P-183a): com regional, cada bloco visível leva a marca "filtrado pela regional" ou "empresa toda"
  const safe = (key, fn) => { const b = safe0(key, fn); if (F.regional && b && b.permitido && REGIONAL_BLOCOS[key]) b.regional = { aplicada: REGIONAL_BLOCOS[key].aplicada, como: REGIONAL_BLOCOS[key].como }; return b; };
  return {
    periodo: p,
    filtros: { entity_id: F.entity_id || null, entity_name: F.entity_name, unit_id: F.unit ? F.unit.id : null, unit_name: F.unit_name, restrito: F.restrito,
      regional_id: F.regional ? F.regional.id : null, regional_name: F.regional ? F.regional.nome : null, // 183/193: a regional filtra os blocos com unidade
      ...(F.regional ? { regional_aviso: 'Regional aplicada nos blocos com unidade (faturamento, caixa, resultado, inadimplência, frota e comercial). Orçado × realizado, pendências e autoaprovações não têm unidade: são da empresa toda.' } : {}) },
    blocos: {
      faturamento: safe('faturamento', () => blocoFaturamento(cid, actor, p, F)),
      caixa_realizado: safe('caixa_realizado', () => blocoCaixaRealizado(cid, actor, p, F)),
      resultado: safe('resultado', () => blocoResultado(cid, actor, p, F)),
      // 193: a projeção do Contas e caixa lê o escopo de unidade; com a regional aberta, lê as unidades dela (só chega aqui quem não é restrito)
      caixa: safe('caixa', () => comRegional193(F.regional, () => blocoCaixa(cid, actor, F))),
      inadimplencia: safe('inadimplencia', () => comRegional193(F.regional, () => blocoInadimplencia(cid, actor, F))),
      frota: safe('frota', () => blocoFrota(cid, actor, p, F)),
      comercial: safe('comercial', () => blocoComercial(cid, actor, p, F)),
      orcamento: safe('orcamento', () => blocoOrcamento(cid, actor, p, F)),
    },
    pendencias: { ...pendencias(cid, actor, F), ...(F.regional ? { regional: { aplicada: false, como: 'as pendências não têm unidade: lista da empresa toda' } } : {}) },
    autoaprovacoes: safe('autoaprovacoes', () => (has('alc_decisions') ? { permitido: true, pendentes: countAutoaprovacoesPendentes(cid), list: listAutoaprovacoes(cid, actor, { limit: 30 }) } : { permitido: true, pendentes: 0, list: [] })),
    usuario: u.name || null,
    gerado_em: Math.floor(Date.now() / 1000),
  };
}

export function meta(cid, actor) {
  viewer(actor);
  const scope = scopeOf(actor, cid);
  const units = has('units') ? db.prepare('SELECT id, name FROM units WHERE company_id = ? AND active = 1 ORDER BY name').all(cid).filter((x) => !scope || scope.includes(x.id)) : [];
  return {
    hoje: today(), restrito: !!scope,
    entities: scope ? [] : db.prepare('SELECT id, razao, fantasia, cnpj FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(cid).map((e) => ({ id: e.id, label: `${e.fantasia || e.razao} · ${fmtDoc(e.cnpj)}` })),
    units,
    blocos: Object.fromEntries(Object.keys(BLOCK_PERMS).map((k) => [k, allowed(actor, k)])),
    pode_exportar: true,
  };
}

const n2 = (c) => (c == null ? null : Number((c / 100).toFixed(2)));
/** Linhas planas do painel (Bloco, Indicador, Atual, Período anterior, Mesmo período do ano anterior). */
export function exportRows(d) {
  const P = d.periodo;
  const rows = [['Painel da diretoria'], ['Período', P.atual.label], ['Comparação', P.anterior ? P.anterior.label : '—', P.ano_anterior ? P.ano_anterior.label : '—'], ['CNPJ', d.filtros.entity_name], ['Unidade', d.filtros.unit_name], [],
    ['Bloco', 'Indicador', 'Atual', 'Período anterior', 'Mesmo período do ano anterior', 'Unidade']];
  const B = d.blocos;
  const status = (b) => (!b.permitido ? 'sem permissão' : b.sem_dados ? 'sem dados' : null);
  const tri = (bloco, b, fields) => {
    const st = status(b);
    if (st) { rows.push([bloco, st, '', '', '', '']); return; }
    for (const [k, label, kind] of fields) {
      const v = (o) => (o == null || o[k] == null ? '' : kind === 'R$' ? n2(o[k]) : o[k]);
      if (b.atual && !(k in b.atual)) continue;
      rows.push([bloco, label, v(b.atual), v(b.anterior), v(b.ano_anterior), kind]);
    }
  };
  tri('Faturamento', B.faturamento, [['faturado_cents', 'Receita faturada', 'R$'], ['faturas', 'Faturas emitidas', 'qtd'], ['ticket_medio_cents', 'Ticket médio por fatura', 'R$']]);
  tri('Caixa realizado', B.caixa_realizado, [['recebido_cents', 'Receita recebida (entradas)', 'R$'], ['despesas_cents', 'Despesas pagas (saídas)', 'R$'], ['resultado_caixa_cents', 'Resultado de caixa', 'R$']]);
  tri('Resultado (DRE)', B.resultado, [['receitas_cents', 'Receitas', 'R$'], ['custos_cents', 'Custos', 'R$'], ['despesas_cents', 'Despesas', 'R$'], ['resultado_cents', 'Resultado do período', 'R$'], ['margem', 'Margem', '%']]);
  tri('Frota', B.frota, [['veiculos', 'Veículos', 'qtd'], ['ocupacao', 'Ocupação', '%'], ['dias_locados', 'Dias locados', 'qtd'], ['diaria_media_cents', 'Diária média', 'R$'], ['receita_cents', 'Receita da frota', 'R$'], ['custos_cents', 'Custos da frota', 'R$'], ['resultado_cents', 'Resultado da frota', 'R$']]);
  tri('Comercial', B.comercial, [['pedidos', 'Pedidos de reserva', 'qtd'], ['reservas_pagas', 'Reservas pagas', 'qtd'], ['receita_reservas_cents', 'Receita das reservas', 'R$'], ['ticket_medio_cents', 'Ticket médio', 'R$'], ['conversao', 'Conversão', '%']]);
  const c = B.caixa;
  if (status(c)) rows.push(['Caixa e projeção', status(c), '', '', '', '']);
  else { rows.push(['Caixa e projeção', `Saldo das contas hoje (${brDate(c.hoje)})`, n2(c.saldo_atual_cents), '', '', 'R$']); for (const x of c.projecao) rows.push(['Caixa e projeção', `Saldo projetado em ${x.dias} dias (menor: ${brDate(x.menor_saldo_data)})`, n2(x.saldo_final_cents), '', '', 'R$']); }
  const i = B.inadimplencia;
  if (status(i)) rows.push(['Inadimplência', status(i), '', '', '', '']);
  else { rows.push(['Inadimplência', 'Vencido a receber', n2(i.vencido_cents), '', '', 'R$'], ['Inadimplência', '% de inadimplência', i.pct_inadimplencia ?? '', '', '', '%']); for (const a of i.aging) rows.push(['Inadimplência', `Aging: ${a.label}`, n2(a.valor_cents), '', '', 'R$']); }
  const o = B.orcamento;
  if (status(o)) rows.push(['Orçado × realizado', status(o), '', '', '', '']);
  else for (const [lab, x] of [['Receitas', 'receitas'], ['Despesas', 'despesas'], ['Resultado', 'resultado']]) rows.push(['Orçado × realizado', `${lab} acumulado até ${o.mes_label}: orçado / realizado / variação`, n2(o.acumulado[x].orcado_cents), n2(o.acumulado[x].realizado_cents), n2(o.acumulado[x].variacao_cents), 'R$']);
  rows.push([]);
  for (const it of d.pendencias.itens || []) rows.push(['Pendências', `${it.label} (${it.onde})`, it.n, '', '', 'qtd']);
  if (!d.pendencias.itens?.length) rows.push(['Pendências', d.pendencias.permitido === false ? 'fora do seu escopo' : 'nenhuma pendência crítica', '', '', '', '']);
  return rows;
}
export function exportFile(cid, actor, fmt, f = {}) {
  viewer(actor); // 227 (P-210d): pessoa e permissão ANTES de qualquer outra coisa (o painel já conferia, mas depois do formato)
  if (!['csv', 'xlsx'].includes(fmt)) throw fail('FORMATO_INVALIDO', 'Formato inválido (use csv ou xlsx)');
  const d = painel(cid, actor, f);
  const P = d.periodo; // cabeçalho padrão de critérios (131), só com ?cabecalho=1
  const rows = [...headerRows(f, [['Relatório', 'Painel da diretoria'], ['Período', P.atual.label], ['Empresa', d.filtros.entity_name], ['Unidade', d.filtros.unit_name],
    ['Comparado com', [P.anterior?.label, P.ano_anterior?.label].filter(Boolean).join(' e ')]], actor.user), ...exportRows(d)];
  audit(cid, { type: 'user', id: actor.user.id }, 'diretoria.exportado', 'diretoria', null, { formato: fmt, de: d.periodo.atual.from, ate: d.periodo.atual.to, cnpj: d.filtros.entity_id, unidade: d.filtros.unit_id });
  const base = `painel_diretoria_${d.periodo.atual.from}_${d.periodo.atual.to}`;
  if (fmt === 'xlsx') return { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: `${base}.xlsx`, body: writeXlsx(rows, 'Painel da diretoria') };
  return { mime: 'text/csv; charset=utf-8', name: `${base}.csv`, body: toCsv(rows.map((r) => r.map((v) => (typeof v === 'number' && !Number.isInteger(v) ? String(v).replace('.', ',') : v ?? '')))) };
}

// ========================================================================== ROTAS (/api/diretoria)
export function diretoriaRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  const err = (res, e) => { const status = e.status || 400; if (status >= 500 || !e.code) console.error('Diretoria:', e); res.status(status).json({ error: e.message || 'Erro', code: e.code || null }); };
  r.get('/meta', auth, (req, res) => { try { res.json(meta(cid(req), actor(req))); } catch (e) { err(res, e); } });
  r.get('/painel', auth, (req, res) => { try { res.json(painel(cid(req), actor(req), qs(req))); } catch (e) { err(res, e); } });
  r.get('/exportar.:fmt', auth, (req, res) => {
    try {
      const f = exportFile(cid(req), actor(req), req.params.fmt, qs(req));
      res.set({ 'Content-Type': f.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `attachment; filename="${encodeURIComponent(f.name)}"` });
      res.send(f.body);
    } catch (e) { err(res, e); }
  });
  return r;
}
