// ---------------------------------------------------------------------------
// SAL FINANCE — reajuste de recorrentes/contratos por índice (migração 125_fin_reajuste). Documentação: docs/FINANCEIRO.md
//
// OPÇÃO da empresa (company_settings 'fin_reajuste_indice'), DESLIGADA por padrão: desligada, nada muda (o valor
// do recorrente só muda quando alguém edita, como antes). Ligada:
//  - cada lançamento recorrente (src/fin-rotinas.js, fin_recurring) pode ter um ÍNDICE (IPCA, IGP-M, INPC ou
//    "outro", com o nome) e o MÊS DA DATA-BASE (1..12);
//  - o sistema lista os recorrentes que chegam à data-base (o mês da data-base deste ano até o mês que vem) e ainda
//    não têm reajuste proposto/aplicado/recusado para aquele ano;
//  - o PERCENTUAL DO ÍNDICE É INFORMADO POR UMA PESSOA (financeiro.editar), com a fonte (ex.: "IBGE — IPCA acumulado
//    em 12 meses até nov/2026"). Nada é buscado na internet nem inventado. O sistema calcula o valor proposto;
//  - só APLICA com aprovação de PESSOA com financeiro.reajustar (HUMAN_ONLY: o Lion nunca aprova). Na aprovação o
//    valor do recorrente muda (vale para as cobranças ainda NÃO geradas, do mês da data-base em diante); o valor
//    anterior fica no histórico (fin_recurring_adjustments.old_cents) e na auditoria. Cobranças já geradas não
//    mudam sozinhas: a resposta lista as em aberto daquele mês em diante para a equipe conferir.
//  - Periodicidade mínima de 12 meses (desde o início do recorrente e desde o último reajuste aplicado):
//    Lei 10.192/2001, art. 2º, § 1º — "É nula de pleno direito qualquer estipulação de reajuste ou correção
//    monetária de periodicidade inferior a um ano." Fonte: https://www.planalto.gov.br/ccivil_03/leis/leis_2001/l10192.htm
// Quem: financeiro.ver (ver), financeiro.editar (índice/data-base e propor), financeiro.reajustar (aprovar, recusar,
// ligar/desligar a opção). Restrito às suas unidades: só os recorrentes das suas unidades (fora = 404).
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { migration, hasColumn } from './core/migrate.js';
import { audit, companySetting, setCompanySetting } from './core/tenancy.js';
import { can, requirePerm, PermissionError } from './core/permissions.js';
import { scopeOf, unitInScope, unitClause } from './core/escopo.js';
import { comTeto, levarTeto, tetoDe } from './core/lista-teto.js'; // 222 (P-221a): propostas e histórico informam o total
import * as fin from './financeiro.js';
import './fin-rotinas.js'; // fin_recurring (114)

migration('125_fin_reajuste', (d) => {
  const exists = (t) => !!d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  if (exists('fin_recurring')) {
    if (!hasColumn('fin_recurring', 'index_kind')) d.exec('ALTER TABLE fin_recurring ADD COLUMN index_kind TEXT');   // ipca | igpm | inpc | outro
    if (!hasColumn('fin_recurring', 'index_label')) d.exec('ALTER TABLE fin_recurring ADD COLUMN index_label TEXT'); // nome do índice "outro"
    if (!hasColumn('fin_recurring', 'base_month')) d.exec('ALTER TABLE fin_recurring ADD COLUMN base_month INTEGER'); // 1..12
  }
  d.exec(`CREATE TABLE IF NOT EXISTS fin_recurring_adjustments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    recurring_id INTEGER NOT NULL,
    ref_year INTEGER NOT NULL,                 -- ano da data-base
    apply_from TEXT NOT NULL,                  -- AAAA-MM: o novo valor vale das cobranças deste mês em diante
    index_kind TEXT NOT NULL, index_label TEXT,
    pct_e4 INTEGER NOT NULL,                   -- percentual INFORMADO × 10000 (4,62% = 46200); pode ser negativo
    period TEXT,                               -- período do índice (ex.: "12 meses até nov/2026")
    source TEXT NOT NULL,                      -- de onde veio o percentual (informado pela pessoa)
    old_cents INTEGER NOT NULL, new_cents INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'proposto',   -- proposto | aplicado | recusado | cancelado
    notes TEXT,
    proposed_by INTEGER NOT NULL, proposed_at INTEGER NOT NULL,
    decided_by INTEGER, decided_at INTEGER, decision_note TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_fin_rec_adj ON fin_recurring_adjustments(company_id, status);
  CREATE INDEX IF NOT EXISTS idx_fin_rec_adj_rec ON fin_recurring_adjustments(recurring_id, ref_year);`);
});

export const INDICES = { ipca: 'IPCA (IBGE)', igpm: 'IGP-M (FGV)', inpc: 'INPC (IBGE)', outro: 'Outro' };
export const ADJ_STATUS = { proposto: 'Proposto (aguardando aprovação)', aplicado: 'Aplicado', recusado: 'Recusado', cancelado: 'Cancelado' };
const OPT_KEY = 'fin_reajuste_indice';
export const reajusteLigado = (cid) => companySetting(cid, OPT_KEY, '0') === '1';

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const notFound = (msg = 'Não encontrado') => fail('NAO_ENCONTRADO', msg, 404);
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const who = (u) => ({ type: 'user', id: u?.id ?? null });
const addMonths = (month, k) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + k, 1)).toISOString().slice(0, 7); };
const mm = (y, m) => `${y}-${String(m).padStart(2, '0')}`;
const pctStr = (e4) => `${(e4 / 10000).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}%`;

function human(actor, perm) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe fazem isto no Financeiro. O Lion não faz.');
  requirePerm(actor, perm);
  return actor.user;
}
const needOn = (cid) => { if (!reajusteLigado(cid)) throw fail('REAJUSTE_DESLIGADO', 'O reajuste por índice está desligado nesta empresa (liga quem pode aprovar reajustes, em 💰 Financeiro › 📈 Reajustes).', 409); };

/** "4,62" | "4.62" | "-0,5%" → 46200 (× 10000). Entre -50% e 100%, até 4 casas. */
export function pctToE4(v) {
  const s = String(v ?? '').replace('%', '').replace(/\s/g, '').replace(',', '.');
  if (!s || !/^-?\d+(\.\d{1,4})?$/.test(s)) throw fail('PERCENTUAL_INVALIDO', 'Informe o percentual do índice (ex.: 4,62), com até 4 casas');
  const n = Number(s);
  if (!(n >= -50 && n <= 100)) throw fail('PERCENTUAL_INVALIDO', 'Percentual fora do intervalo aceito (-50% a 100%)');
  return Math.round(n * 10000);
}
export const applyPct = (cents, e4) => Math.round(cents * (1_000_000 + e4) / 1_000_000);

// 172 (decisão delegada de 21/12/2026, P-48): ÍNDICE PADRÃO da empresa (company_settings 'fin_reajuste_indice_padrao',
// gravado 'ipca' pela migração 172_decisoes_padrao). Recorrente SEM índice próprio passa a usar o padrão, com a data-base
// no mês de início do recorrente; o sistema lista/avisa quando chega a data-base e calcula com o percentual informado
// pela pessoa — APLICAR continua só por pessoa com financeiro.reajustar. Recorrente marcado "nenhum" fica de fora.
export const indicePadrao = (cid) => { const v = companySetting(cid, 'fin_reajuste_indice_padrao', ''); return v && v !== 'outro' && Object.hasOwn(INDICES, v) ? v : null; };
export function comPadrao(r) {
  if (!r) return r;
  if (r.index_kind === 'nenhum') return { ...r, index_kind: null, base_month: null };
  if (r.index_kind) return r;
  const k = indicePadrao(r.company_id);
  const m = Number(String(r.start_month || '').slice(5, 7));
  return k && m >= 1 && m <= 12 ? { ...r, index_kind: k, index_label: null, base_month: m, index_padrao: true } : r;
}
const recRow = (cid, id) => db.prepare('SELECT * FROM fin_recurring WHERE id = ? AND company_id = ?').get(Number(id), cid);
function recFor(cid, actor, id) {
  const r = recRow(cid, id);
  if (!r || !unitInScope(scopeOf(actor, cid), r.unit_id)) throw notFound('Lançamento recorrente não encontrado');
  return r;
}
const lastApplied = (rid) => db.prepare("SELECT * FROM fin_recurring_adjustments WHERE recurring_id = ? AND status = 'aplicado' ORDER BY apply_from DESC, id DESC LIMIT 1").get(rid);
const forYear = (rid, y) => db.prepare("SELECT * FROM fin_recurring_adjustments WHERE recurring_id = ? AND ref_year = ? AND status IN ('proposto','aplicado','recusado') ORDER BY id DESC LIMIT 1").get(rid, y);

/** Data-base mais recente que já chegou (até o mês que vem) e se cumpre 12 meses (Lei 10.192/2001, art. 2º, § 1º). */
export function anniversary(r, month = fin.today().slice(0, 7)) {
  if (!r.base_month || !r.index_kind) return null;
  const limit = addMonths(month, 1);
  let y = Number(limit.slice(0, 4));
  if (mm(y, r.base_month) > limit) y -= 1;
  const at = mm(y, r.base_month);
  const last = lastApplied(r.id);
  const minimo = [addMonths(r.start_month, 12), last ? addMonths(last.apply_from, 12) : null].filter(Boolean).sort().pop();
  return { ref_year: y, apply_from: at, ok_12m: at >= minimo, minimo };
}

const adjView = (a) => ({ ...a, pct: a.pct_e4 / 10000, pct_label: pctStr(a.pct_e4), index_name: a.index_kind === 'outro' ? (a.index_label || 'Outro') : INDICES[a.index_kind], status_label: ADJ_STATUS[a.status] || a.status });

/** Painel: opção, recorrentes com índice, os que chegam à data-base, propostas e histórico. */
export function overview(cid, actor) {
  human(actor, 'financeiro.ver');
  const enabled = reajusteLigado(cid);
  const base = { enabled, indices: INDICES, can_propose: can(actor, 'financeiro.editar'), can_approve: can(actor, 'financeiro.reajustar'), can_option: can(actor, 'financeiro.reajustar') };
  if (!enabled) return { ...base, recorrentes: [], pendentes: [], propostas: [], historico: [] };
  const sc = scopeOf(actor, cid);
  const recs = db.prepare('SELECT * FROM fin_recurring WHERE company_id = ? AND active = 1 ORDER BY description').all(cid).filter((r) => unitInScope(sc, r.unit_id)).map(comPadrao); // 172: índice padrão
  const ids = new Set(recs.map((r) => r.id));
  const pendentes = [];
  for (const r of recs) {
    const an = anniversary(r);
    if (!an || forYear(r.id, an.ref_year)) continue;
    if (r.end_month && r.end_month < an.apply_from) continue;
    pendentes.push({ index_padrao: !!r.index_padrao, recurring_id: r.id, description: r.description, name: r.name, doc: r.doc, audience: r.audience, amount_cents: r.amount_cents, index_kind: r.index_kind, index_name: r.index_kind === 'outro' ? (r.index_label || 'Outro') : INDICES[r.index_kind], ...an });
  }
  // 222 (P-221a): o escopo de unidade entra na consulta (antes do corte de 300); o filtro em JavaScript continua, como conferência
  const uc = unitClause(sc, 'r.unit_id');
  // As propostas e o histórico têm cada um o seu teto de 300: antes eram os 300 ajustes mais recentes JUNTOS, e uma proposta ainda
  // esperando aprovação sumia da tela quando havia 300 ajustes mais novos que ela.
  const ler = (cond) => {
    const brutas = comTeto(`SELECT a.*, r.description, r.name, u.name AS proposed_by_name, v.name AS decided_by_name FROM fin_recurring_adjustments a JOIN fin_recurring r ON r.id = a.recurring_id LEFT JOIN users u ON u.id = a.proposed_by LEFT JOIN users v ON v.id = a.decided_by WHERE a.company_id = ? AND ${cond}${uc.sql} ORDER BY a.id DESC`, [cid, ...uc.args], 300);
    return levarTeto(brutas, brutas.filter((a) => ids.has(a.recurring_id) || unitInScope(sc, recRow(cid, a.recurring_id)?.unit_id)).map(adjView));
  };
  const propostas = ler("a.status = 'proposto'"); const historico = ler("a.status <> 'proposto'");
  return {
    ...base,
    recorrentes: recs.map((r) => ({ id: r.id, description: r.description, name: r.name, amount_cents: r.amount_cents, start_month: r.start_month, index_kind: r.index_kind, index_label: r.index_label, base_month: r.base_month, index_padrao: !!r.index_padrao })),
    pendentes, propostas, historico, propostas_corte: tetoDe(propostas), historico_corte: tetoDe(historico), // 222: { total, limite, cortada } de cada lista
  };
}

/** Liga/desliga a opção (financeiro.reajustar; o Lion nunca). */
export function setOption(cid, actor, on) {
  const u = human(actor, 'financeiro.reajustar');
  const v = on === true || on === 1 || on === '1' || on === 'true';
  const before = reajusteLigado(cid);
  setCompanySetting(cid, OPT_KEY, v ? '1' : '0');
  if (before !== v) audit(cid, who(u), 'financeiro.reajuste_opcao', 'company_setting', null, { de: before, para: v });
  return overview(cid, actor);
}

/** Índice e mês da data-base do recorrente (financeiro.editar). Vazio = sem reajuste por índice. */
export function setIndex(cid, actor, id, b = {}) {
  const u = human(actor, 'financeiro.editar');
  needOn(cid);
  const r = recFor(cid, actor, id);
  const kind = String(b.index_kind || '').trim();
  let set;
  if (!kind) set = { index_kind: null, index_label: null, base_month: null };
  else if (kind === 'nenhum') set = { index_kind: 'nenhum', index_label: null, base_month: null }; // 172: fora do índice padrão
  else {
    if (!Object.hasOwn(INDICES, kind)) throw fail('INDICE_INVALIDO', 'Índice: IPCA, IGP-M, INPC ou outro');
    const label = kind === 'outro' ? txt(b.index_label, 60) : null;
    if (kind === 'outro' && !label) throw fail('INDICE_INVALIDO', 'Diga o nome do índice (ex.: o previsto no contrato)');
    const m = Number(b.base_month);
    if (!(Number.isInteger(m) && m >= 1 && m <= 12)) throw fail('MES_INVALIDO', 'Mês da data-base: de 1 a 12');
    set = { index_kind: kind, index_label: label, base_month: m };
  }
  db.prepare('UPDATE fin_recurring SET index_kind = ?, index_label = ?, base_month = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(set.index_kind, set.index_label, set.base_month, u.id, now(), r.id);
  audit(cid, who(u), 'financeiro.reajuste_indice', 'fin_recurring', r.id, { antes: { index_kind: r.index_kind, index_label: r.index_label, base_month: r.base_month }, depois: set });
  return { ...recRow(cid, r.id) };
}

/** Propõe o reajuste com o percentual INFORMADO (financeiro.editar). b = { recurring_id, pct, source, period?, notes? }. */
export function propose(cid, actor, b = {}) {
  const u = human(actor, 'financeiro.editar');
  needOn(cid);
  const r = comPadrao(recFor(cid, actor, b.recurring_id)); // 172: índice padrão da empresa
  if (!r.active) throw fail('SITUACAO', 'Recorrente desativado', 409);
  const an = anniversary(r);
  if (!an) throw fail('SEM_INDICE', 'Defina o índice e o mês da data-base do recorrente antes');
  if (!an.ok_12m) throw fail('MENOS_DE_12_MESES', `Reajuste só a cada 12 meses (Lei 10.192/2001, art. 2º, § 1º): o próximo pode valer a partir de ${an.minimo}`, 409);
  if (forYear(r.id, an.ref_year)) throw fail('JA_EXISTE', `Já há reajuste proposto, aplicado ou recusado para a data-base de ${an.ref_year}`, 409);
  const e4 = pctToE4(b.pct);
  const source = txt(b.source, 300);
  if (!source || source.length < 5) throw fail('SEM_FONTE', 'Informe de onde veio o percentual (ex.: "IBGE — IPCA acumulado em 12 meses até nov/2026")');
  const newCents = applyPct(r.amount_cents, e4);
  if (!(newCents > 0)) throw fail('VALOR_INVALIDO', 'O valor reajustado ficaria zero ou negativo');
  const t = now();
  const id = Number(db.prepare(`INSERT INTO fin_recurring_adjustments (company_id, recurring_id, ref_year, apply_from, index_kind, index_label, pct_e4, period, source, old_cents, new_cents, status, notes, proposed_by, proposed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposto', ?, ?, ?)`).run(cid, r.id, an.ref_year, an.apply_from, r.index_kind, r.index_label, e4, txt(b.period, 120), source, r.amount_cents, newCents, txt(b.notes, 1000), u.id, t).lastInsertRowid);
  audit(cid, who(u), 'financeiro.reajuste_proposto', 'fin_recurring', r.id, { reajuste: id, data_base: an.apply_from, indice: r.index_kind, pct_e4: e4, fonte: source, de_cents: r.amount_cents, para_cents: newCents });
  return adjView(db.prepare('SELECT * FROM fin_recurring_adjustments WHERE id = ?').get(id));
}

function adjFor(cid, actor, id) {
  const a = db.prepare('SELECT * FROM fin_recurring_adjustments WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!a) throw notFound('Reajuste não encontrado');
  recFor(cid, actor, a.recurring_id); // escopo de unidade
  return a;
}

/** Aprova e APLICA (financeiro.reajustar, só pessoa). O valor anterior fica no histórico. */
export function approve(cid, actor, id, b = {}) {
  const u = human(actor, 'financeiro.reajustar');
  const a = adjFor(cid, actor, id);
  needOn(cid);
  if (a.status !== 'proposto') throw fail('SITUACAO', 'Só reajuste proposto pode ser aprovado', 409);
  const r = recRow(cid, a.recurring_id);
  if (r.amount_cents !== a.old_cents) throw fail('MUDOU', `O valor do recorrente mudou desde a proposta (era ${brl(a.old_cents)}, agora ${brl(r.amount_cents)}). Cancele e proponha de novo.`, 409);
  const t = now();
  db.transaction(() => {
    db.prepare('UPDATE fin_recurring SET amount_cents = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(a.new_cents, u.id, t, r.id);
    db.prepare("UPDATE fin_recurring_adjustments SET status = 'aplicado', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ? AND status = 'proposto'").run(u.id, t, txt(b.note, 500), a.id);
    audit(cid, who(u), 'financeiro.reajuste_aplicado', 'fin_recurring', r.id, { reajuste: a.id, data_base: a.apply_from, pct_e4: a.pct_e4, valor_anterior_cents: a.old_cents, valor_novo_cents: a.new_cents });
  })();
  // cobranças já geradas daquele mês em diante, ainda em aberto, NÃO mudam sozinhas: devolve para a equipe conferir
  const geradas = db.prepare("SELECT id, description, due_date, amount_cents FROM fin_entries WHERE company_id = ? AND source = 'recorrente' AND source_ref LIKE ? AND substr(source_ref, instr(source_ref, ':') + 1) >= ? AND status = 'aberto' ORDER BY due_date")
    .all(cid, `${r.id}:%`, a.apply_from);
  return { ...adjView(db.prepare('SELECT * FROM fin_recurring_adjustments WHERE id = ?').get(a.id)), ja_geradas_em_aberto: geradas };
}

/** Recusa (financeiro.reajustar) com motivo. */
export function reject(cid, actor, id, b = {}) {
  const u = human(actor, 'financeiro.reajustar');
  const a = adjFor(cid, actor, id);
  if (a.status !== 'proposto') throw fail('SITUACAO', 'Só reajuste proposto pode ser recusado', 409);
  const why = txt(b.reason, 500);
  if (!why) throw fail('SEM_MOTIVO', 'Informe o motivo');
  db.prepare("UPDATE fin_recurring_adjustments SET status = 'recusado', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?").run(u.id, now(), why, a.id);
  audit(cid, who(u), 'financeiro.reajuste_recusado', 'fin_recurring', a.recurring_id, { reajuste: a.id, motivo: why });
  return adjView(db.prepare('SELECT * FROM fin_recurring_adjustments WHERE id = ?').get(a.id));
}

/** Cancela a proposta (quem propôs ou quem aprova) — por exemplo, percentual digitado errado. */
export function cancel(cid, actor, id, b = {}) {
  const u = human(actor, 'financeiro.editar');
  const a = adjFor(cid, actor, id);
  if (a.status !== 'proposto') throw fail('SITUACAO', 'Só reajuste proposto pode ser cancelado', 409);
  if (a.proposed_by !== u.id && !can(actor, 'financeiro.reajustar')) throw new PermissionError('Só quem propôs ou quem aprova reajustes cancela esta proposta');
  const why = txt(b.reason, 500);
  if (!why) throw fail('SEM_MOTIVO', 'Informe o motivo');
  db.prepare("UPDATE fin_recurring_adjustments SET status = 'cancelado', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?").run(u.id, now(), why, a.id);
  audit(cid, who(u), 'financeiro.reajuste_cancelado', 'fin_recurring', a.recurring_id, { reajuste: a.id, motivo: why });
  return adjView(db.prepare('SELECT * FROM fin_recurring_adjustments WHERE id = ?').get(a.id));
}
