// ---------------------------------------------------------------------------
// 149: seguro e IPVA/licenciamento como custo do carro (P-57) — migração, revisão do custo fixo antigo, ligação do
// lançamento financeiro ao documento do carro e conta a pagar gerada pelo documento. O CÁLCULO fica numa função
// única em src/frota/custos-documentos.js (Rentabilidade, TCO da ficha, TCO do BI e Precificação).
//
// Regras (sem contar em dobro):
//  1. O "custo fixo mensal" do carro passa a ser parcela, rastreador e outros — SEM seguro e IPVA. Valores já gravados
//     NÃO mudam: carro com custo fixo > 0 e documento de seguro/IPVA/licenciamento com valor mostra o aviso "Revise o
//     custo fixo mensal" (ficha do carro e lista em 🚗 Frota › 📄 Documentos e chaves) até uma pessoa com frota.editar
//     confirmar "Já revisei" (auditado: frota.custo_fixo_revisado, com o custo fixo na hora).
//  2. Lançamento financeiro (conta a pagar) LIGADO a um documento do carro (fin_entries.vehicle_doc_id) ou gerado por
//     ele (source 'frota_doc') é o PAGAMENTO do documento: o custo do carro é o do documento, rateado pela vigência; o
//     lançamento não soma de novo na Rentabilidade. Ligar/desligar exige financeiro.editar (HUMAN_ONLY) + frota.editar,
//     só a pagar (fornecedor), da mesma placa (ou sem placa: recebe a do carro) e com motivo para desligar; auditado.
//  3. Lançamento a pagar com a placa NÃO ligado, cuja descrição fala de seguro/apólice/IPVA/licenciamento, enquanto o
//     carro tem documento desse tipo com valor, aparece como "possível pagamento do documento" para a pessoa ligar
//     (o sistema não liga nem tira do custo sozinho).
//  4. A conta a pagar do documento é operação HUMANA (financeiro.editar, HUMAN_ONLY): nasce em aberto, com a placa,
//     ligada ao documento; o Lion nunca cria.
// Documentação: docs/FROTA.md › "Seguro e IPVA no custo do carro"; docs/FINANCEIRO.md.
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit, companyOf } from '../core/tenancy.js';
import { isoDate } from '../core/validate.js';
import { can, requirePerm, PermissionError } from '../core/permissions.js';
import { scopeOf, assertVehicleInScope, visibleVehicleIds, scopeGuard } from '../core/escopo.js';
import './gestao.js'; // fleet_vehicle_docs (087) antes da 149
import { createEntry, docOf } from '../financeiro.js'; // fin_entries antes da 149
import './rentabilidade.js'; // fin_entries.plate (037)
import { DOC_COST_KINDS, DOC_COST_GROUPS, BASIS_LABELS, costDocs, docPeriod, docMonthly } from './custos-documentos.js';
import { vehiclePolicyParts, probableDuplicates } from './apolice-divisao.js'; // 150: parte do carro nas apólices e prováveis duplicados
import { today as todayIso } from './rentabilidade.js';
import { vehiclePolicyPayments } from './apolice-pagamentos.js'; // 156: parcela do prêmio lançada à mão reconhecida como pagamento da apólice

migration('149_frota_custo_documentos', (d) => {
  for (const [col, type] of [['valid_from', 'TEXT'], ['valid_to', 'TEXT'], ['exercise_year', 'INTEGER']]) {
    if (!hasColumn('fleet_vehicle_docs', col)) d.exec(`ALTER TABLE fleet_vehicle_docs ADD COLUMN ${col} ${type}`);
  }
  if (!hasColumn('fin_entries', 'vehicle_doc_id')) d.exec('ALTER TABLE fin_entries ADD COLUMN vehicle_doc_id INTEGER');
  d.exec('CREATE INDEX IF NOT EXISTS idx_fin_vehicle_doc ON fin_entries(company_id, vehicle_doc_id)');
  if (!hasColumn('fleet_vehicles', 'fixed_cost_reviewed_at')) d.exec('ALTER TABLE fleet_vehicles ADD COLUMN fixed_cost_reviewed_at INTEGER');
  if (!hasColumn('fleet_vehicles', 'fixed_cost_reviewed_by')) d.exec('ALTER TABLE fleet_vehicles ADD COLUMN fixed_cost_reviewed_by INTEGER');
});

export const REVIEW_TEXT = 'Revise o custo fixo mensal: seguro e IPVA agora vêm dos documentos do carro';
/** Palavras que indicam pagamento de seguro/IPVA/licenciamento num lançamento sem ligação. */
const SUSPECT = { seguro: /seguro|ap[oó]lice|pr[eê]mio/i, impostos: /ipva|licenciamento|crlv|detran|sefaz/i };
const PAYMENT_EXCLUDED = ['manutencao', 'compras', 'frota_venda', 'frota_compra', 'combustivel', 'pedagio', 'seguro']; // têm caminho próprio

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const who = (u) => ({ type: 'user', id: u?.id });
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const cents = (v) => {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v * 100) : undefined;
  const s = String(v).replace(/[R$\s]/g, '');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s);
  return Number.isFinite(n) && n > 0 && n < 1e10 ? Math.round(n * 100) : undefined;
};

function person(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe fazem isto (o Lion não mexe em custo nem no Financeiro)');
  return actor.user;
}
const viewer = (actor) => { const u = person(actor); requirePerm(actor, 'frota.ver'); return u; };
const editor = (actor) => { const u = person(actor); requirePerm(actor, 'frota.editar'); return u; };
const finEditor = (actor) => {
  const u = editor(actor);
  requirePerm(actor, 'financeiro.editar', 'Sem permissão: lançar ou ligar conta a pagar precisa de "Financeiro: editar" (e "Frota: editar")');
  return u;
};
function vehicleOf(cid, actor, id) {
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), v.id);
  return v;
}
function docOfVehicle(cid, actor, docId) {
  const d = db.prepare('SELECT * FROM fleet_vehicle_docs WHERE id = ? AND company_id = ?').get(Number(docId), cid);
  if (!d) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  const v = vehicleOf(cid, actor, d.vehicle_id);
  return { d, v };
}

const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
/** 150: a conta a pagar do prêmio da apólice nunca é pagamento de documento nem custo do carro. */
const premiumEntryClause = () => (has('fleet_insurance_policies') ? ' AND id NOT IN (SELECT fin_entry_id FROM fleet_insurance_policies WHERE fin_entry_id IS NOT NULL)' : '');
const isPremiumEntry = (cid, id) => has('fleet_insurance_policies') && !!db.prepare('SELECT 1 FROM fleet_insurance_policies WHERE company_id = ? AND fin_entry_id = ?').get(cid, id);
/** 156: lançamento ligado à apólice (parcela do prêmio) não é pagamento de documento. */
const policyPaidClause = () => (hasColumn('fin_entries', 'insurance_policy_id') ? ' AND insurance_policy_id IS NULL' : '');

/** Precisa revisar? custo fixo > 0, documento de custo com valor e ainda sem "Já revisei". */
const needsReview = (v, docs) => (v.fixed_monthly_cents || 0) > 0 && !v.fixed_cost_reviewed_at && docs.length > 0;

const entryRow = (e) => ({ id: e.id, description: e.description, name: e.name, doc: e.doc, amount_cents: e.amount_cents, due_date: e.due_date, status: e.status, source: e.source, plate: e.plate, vehicle_doc_id: e.vehicle_doc_id ?? null });

/** Bloco da ficha do carro: documentos que entram no custo, pagamentos ligados, possíveis duplicidades e o aviso de revisão. */
export function vehicleCost(cid, actor, vehicleId) {
  viewer(actor);
  const v = vehicleOf(cid, actor, vehicleId);
  const docs = costDocs(cid, v.id);
  const seeFin = can(actor, 'financeiro.ver');
  const linked = seeFin ? db.prepare("SELECT * FROM fin_entries WHERE company_id = ? AND vehicle_doc_id IN (SELECT id FROM fleet_vehicle_docs WHERE vehicle_id = ? AND company_id = ?) AND status != 'cancelado' ORDER BY id").all(cid, v.id, cid) : [];
  const polNum = new Map(has('fleet_insurance_policies') ? db.prepare('SELECT id, policy_number FROM fleet_insurance_policies WHERE company_id = ?').all(cid).map((x) => [x.id, x.policy_number]) : []);
  const list = docs.map((d) => {
    const p = docPeriod(d);
    const pays = linked.filter((e) => e.vehicle_doc_id === d.id);
    return {
      insurance_policy_id: d.insurance_policy_id ?? null, insurance_policy_number: d.insurance_policy_id ? polNum.get(d.insurance_policy_id) ?? null : null, // 150: ligado à apólice = não entra no custo
      id: d.id, kind: d.kind, group: DOC_COST_KINDS[d.kind], group_label: DOC_COST_GROUPS[DOC_COST_KINDS[d.kind]], number: d.number, status: d.status,
      amount_cents: d.amount_cents, from: p.from, to: p.to, basis: p.basis, basis_label: BASIS_LABELS[p.basis], flag: p.flag, monthly_cents: docMonthly(d),
      exercise_year: d.exercise_year ?? null, payments: pays.map(entryRow), paid_linked_cents: pays.reduce((s, e) => s + e.amount_cents, 0),
    };
  });
  // possíveis pagamentos do documento sem ligação (só quem vê o Financeiro)
  let suspects = [];
  if (seeFin && docs.length) {
    const groups = new Set(docs.map((d) => DOC_COST_KINDS[d.kind]));
    suspects = db.prepare(`SELECT * FROM fin_entries WHERE company_id = ? AND plate = ? AND audience = 'fornecedor' AND status != 'cancelado' AND vehicle_doc_id IS NULL${premiumEntryClause()}${policyPaidClause()}
      AND source NOT IN ('frota_doc', ${PAYMENT_EXCLUDED.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 50`).all(cid, v.plate, ...PAYMENT_EXCLUDED)
      .map((e) => ({ e, g: [...groups].find((x) => SUSPECT[x].test(`${e.description || ''} ${e.name || ''} ${e.ref || ''}`)) })).filter((x) => x.g)
      .map(({ e, g }) => ({ ...entryRow(e), suggested_doc_id: (docs.filter((d) => DOC_COST_KINDS[d.kind] === g).sort((a, b) => (a.status === 'ativo' ? 0 : 1) - (b.status === 'ativo' ? 0 : 1) || b.id - a.id)[0] || {}).id ?? null }));
  }
  const policies = vehiclePolicyParts(cid, v.id, todayIso());
  const reviewer = v.fixed_cost_reviewed_by ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(v.fixed_cost_reviewed_by) : null;
  return {
    vehicle_id: v.id, plate: v.plate, docs: list,
    // 150: parte do carro nas apólices (divisão automática) e documentos que parecem a mesma cobertura
    policies, policy_duplicates: probableDuplicates(cid, docs, docPeriod), can_link_policy: can(actor, 'frota.editar'),
    monthly_cents: { seguro: list.filter((x) => x.group === 'seguro' && x.status === 'ativo' && !x.insurance_policy_id).reduce((s, x) => s + (x.monthly_cents || 0), 0) + policies.filter((x) => x.in_force).reduce((s, x) => s + (x.current_month_cents || 0), 0), impostos: list.filter((x) => x.group === 'impostos' && x.status === 'ativo').reduce((s, x) => s + (x.monthly_cents || 0), 0) },
    suspects,
    policy_payments: vehiclePolicyPayments(cid, actor, v.id), // 156: parcelas do prêmio com a placa (ligadas e sugeridas); null sem financeiro.ver
    review: { needed: needsReview(v, docs), text: REVIEW_TEXT, fixed_monthly_cents: v.fixed_monthly_cents ?? null, reviewed_at: v.fixed_cost_reviewed_at ?? null, reviewed_by_name: reviewer || null },
    can_review: can(actor, 'frota.editar'), can_link: can(actor, 'frota.editar') && can(actor, 'financeiro.editar'), can_see_fin: seeFin,
  };
}

/** Lista da Frota: carros (no escopo) que precisam revisar o custo fixo mensal. */
export function reviewList(cid, actor) {
  viewer(actor);
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  const byVehicle = new Map();
  for (const d of costDocs(cid)) { if (!byVehicle.has(d.vehicle_id)) byVehicle.set(d.vehicle_id, []); byVehicle.get(d.vehicle_id).push(d); }
  const list = db.prepare("SELECT * FROM fleet_vehicles WHERE company_id = ? AND COALESCE(fixed_monthly_cents, 0) > 0 AND fixed_cost_reviewed_at IS NULL AND status NOT IN ('vendido') ORDER BY plate").all(cid)
    .filter((v) => (!vis || vis.has(v.id)) && needsReview(v, byVehicle.get(v.id) || []))
    .map((v) => {
      const ds = byVehicle.get(v.id);
      return { vehicle_id: v.id, plate: v.plate, model: [v.brand, v.model].filter(Boolean).join(' ') || null, fixed_monthly_cents: v.fixed_monthly_cents,
        docs: [...new Set(ds.map((d) => DOC_COST_GROUPS[DOC_COST_KINDS[d.kind]]))], docs_monthly_cents: ds.filter((d) => d.status === 'ativo').reduce((s, d) => s + (docMonthly(d) || 0), 0) };
    });
  return { text: REVIEW_TEXT, list, can_review: can(actor, 'frota.editar') };
}

/** "Já revisei": a pessoa conferiu o custo fixo (sem seguro e IPVA). Não muda nenhum valor; auditado. */
export function confirmReview(cid, actor, vehicleId, b = {}) {
  const u = editor(actor);
  const v = vehicleOf(cid, actor, vehicleId);
  if (v.fixed_cost_reviewed_at) throw fail('JA_REVISADO', 'O custo fixo deste carro já foi revisado', 409);
  const t = now();
  db.prepare('UPDATE fleet_vehicles SET fixed_cost_reviewed_at = ?, fixed_cost_reviewed_by = ?, updated_at = ? WHERE id = ?').run(t, u.id, t, v.id);
  audit(cid, who(u), 'frota.custo_fixo_revisado', 'fleet_vehicle', v.id, { placa: v.plate, custo_fixo_cents: v.fixed_monthly_cents ?? null, observacao: txt(b.note, 300) });
  return vehicleCost(cid, actor, v.id);
}

/** Liga um lançamento a pagar (mesma placa, ou sem placa) ao documento: passa a ser o pagamento dele (não soma de novo). */
export function linkEntry(cid, actor, docId, b = {}) {
  const u = finEditor(actor);
  const { d, v } = docOfVehicle(cid, actor, docId);
  if (!DOC_COST_KINDS[d.kind]) throw fail('TIPO', 'Só documento de seguro, IPVA ou licenciamento recebe pagamento ligado');
  if (d.status === 'cancelado') throw fail('SITUACAO', 'Documento cancelado');
  const e = db.prepare('SELECT * FROM fin_entries WHERE id = ? AND company_id = ?').get(Number(b.entry_id), cid);
  if (!e) throw fail('NAO_ENCONTRADO', 'Lançamento não encontrado', 404);
  if (e.audience !== 'fornecedor') throw fail('SO_A_PAGAR', 'Só conta a pagar (fornecedor) é pagamento do documento');
  if (e.status === 'cancelado') throw fail('SITUACAO', 'Lançamento cancelado');
  if (e.plate && e.plate !== v.plate) throw fail('OUTRA_PLACA', `O lançamento é da placa ${e.plate}, não de ${v.plate}`);
  if (e.vehicle_doc_id) throw fail('JA_LIGADO', e.vehicle_doc_id === d.id ? 'Este lançamento já está ligado a este documento' : 'Este lançamento já está ligado a outro documento', 409);
  if (e.insurance_policy_id) throw fail('JA_LIGADO_APOLICE', 'Este lançamento está ligado a uma apólice como parcela do prêmio (156): desligue de lá antes', 409);
  if (isPremiumEntry(cid, e.id)) throw fail('ORIGEM', 'Esta é a conta a pagar do prêmio da apólice: o custo do seguro já vem da divisão automática da apólice entre os carros (150)');
  if (PAYMENT_EXCLUDED.includes(e.source)) throw fail('ORIGEM', 'Este lançamento tem origem própria (manutenção, compra, combustível, apólice…): não se liga a documento');
  db.prepare('UPDATE fin_entries SET vehicle_doc_id = ?, plate = COALESCE(plate, ?), updated_at = ? WHERE id = ? AND company_id = ?').run(d.id, v.plate, now(), e.id, cid);
  audit(cid, who(u), 'frota.documento_pagamento_ligado', 'fin_entry', e.id, { documento: d.id, tipo: d.kind, veiculo: v.id, placa: v.plate, placa_antes: e.plate ?? null, valor_cents: e.amount_cents });
  return vehicleCost(cid, actor, v.id);
}

/** Desliga o lançamento do documento (volta a contar como pagamento a fornecedor com a placa). Com motivo. */
export function unlinkEntry(cid, actor, docId, entryId, b = {}) {
  const u = finEditor(actor);
  const { d, v } = docOfVehicle(cid, actor, docId);
  const e = db.prepare('SELECT * FROM fin_entries WHERE id = ? AND company_id = ? AND vehicle_doc_id = ?').get(Number(entryId), cid, d.id);
  if (!e) throw fail('NAO_ENCONTRADO', 'Lançamento ligado a este documento não encontrado', 404);
  if (e.source === 'frota_doc') throw fail('GERADO_PELO_DOCUMENTO', 'Esta conta a pagar foi gerada pelo documento: se estiver errada, cancele no Financeiro', 409);
  const why = txt(b.reason, 300);
  if (!why || why.length < 5) throw fail('MOTIVO', 'Informe o motivo (pelo menos 5 letras)');
  db.prepare('UPDATE fin_entries SET vehicle_doc_id = NULL, updated_at = ? WHERE id = ?').run(now(), e.id);
  audit(cid, who(u), 'frota.documento_pagamento_desligado', 'fin_entry', e.id, { documento: d.id, tipo: d.kind, veiculo: v.id, placa: v.plate, valor_cents: e.amount_cents, motivo: why });
  return vehicleCost(cid, actor, v.id);
}

/** Conta a pagar do documento (em aberto, com a placa, ligada ao documento). Parcelas: uma chamada por parcela. */
export function createDocPayable(cid, actor, docId, b = {}) {
  const u = finEditor(actor);
  const { d, v } = docOfVehicle(cid, actor, docId);
  if (!DOC_COST_KINDS[d.kind]) throw fail('TIPO', 'Só documento de seguro, IPVA ou licenciamento gera conta a pagar por aqui');
  if (d.status === 'cancelado') throw fail('SITUACAO', 'Documento cancelado');
  const amount = b.amount === undefined || b.amount === '' ? d.amount_cents : cents(b.amount);
  if (!(amount > 0)) throw fail('VALOR_INVALIDO', 'Informe o valor da conta a pagar');
  const doc = docOf(b.doc);
  if (!doc) throw fail('DOC_INVALIDO', `Informe o CNPJ de quem recebe (${d.kind === 'seguro' ? 'seguradora ou corretor' : 'Sefaz/Detran ou despachante'})`);
  const due = b.due_date ? isoDate(b.due_date) : null;
  if (b.due_date && !due) throw fail('DATA_INVALIDA', 'Vencimento inválido');
  const n = db.prepare("SELECT COUNT(*) FROM fin_entries WHERE company_id = ? AND source = 'frota_doc' AND vehicle_doc_id = ?").pluck().get(cid, d.id) + 1;
  const label = { seguro: 'Seguro', ipva: 'IPVA', crlv: 'Licenciamento' }[d.kind];
  const per = d.exercise_year ? ` ${d.exercise_year}` : d.valid_from ? ` ${brDate(d.valid_from)} a ${brDate(d.valid_to)}` : '';
  let e;
  db.transaction(() => {
    e = createEntry(cid, actor, {
      audience: 'fornecedor', doc, name: txt(b.name, 160) || '', description: `${label}${per} · ${v.plate}${d.number ? ` · nº ${d.number}` : ''}${n > 1 ? ` (parcela ${n})` : ''}`.slice(0, 200),
      ref: txt(b.ref, 60) || (d.number || '').slice(0, 60), amount: (amount / 100).toFixed(2), due_date: due || '', plate: v.plate, visible: 0,
      source: 'frota_doc', source_ref: `doc:${d.id}:${n}`,
      notes: `Gerada pelo documento do carro (Frota). É o PAGAMENTO do documento: o custo do carro é o valor do documento rateado pela vigência (não soma de novo na Rentabilidade). Dar baixa só depois de pagar.`,
    });
    db.prepare('UPDATE fin_entries SET vehicle_doc_id = ? WHERE id = ?').run(d.id, e.id);
  })();
  audit(cid, who(u), 'frota.documento_conta_pagar', 'fin_entry', e.id, { documento: d.id, tipo: d.kind, veiculo: v.id, placa: v.plate, valor_cents: amount, vencimento: due, parcela: n });
  const linkedTotal = db.prepare("SELECT COALESCE(SUM(amount_cents), 0) FROM fin_entries WHERE company_id = ? AND vehicle_doc_id = ? AND status != 'cancelado'").pluck().get(cid, d.id);
  return { ...vehicleCost(cid, actor, v.id), fin_entry_id: e.id, warning: linkedTotal > d.amount_cents ? `As contas ligadas somam ${brl(linkedTotal)}, mais que o valor do documento (${brl(d.amount_cents)}): confira` : null };
}

// =========================================================================== rotas (montadas dentro de /api/frota)
export function custoCarroRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Frota/custo do carro:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.use('/documentos/:id', scopeGuard(auth, (c, id) => db.prepare('SELECT vehicle_id FROM fleet_vehicle_docs WHERE id = ? AND company_id = ?').pluck().get(id, c) ?? undefined));
  r.get('/custo-fixo/revisar', auth, wrap((req) => reviewList(cid(req), actor(req))));
  r.get('/veiculos/:id/custo-documentos', auth, wrap((req) => vehicleCost(cid(req), actor(req), req.params.id)));
  r.post('/veiculos/:id/custo-fixo/revisado', auth, wrap((req) => confirmReview(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/documentos/:id/conta-pagar', auth, wrap((req) => createDocPayable(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/documentos/:id/lancamentos', auth, wrap((req) => linkEntry(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/documentos/:id/lancamentos/:entryId/desligar', auth, wrap((req) => unlinkEntry(cid(req), actor(req), req.params.id, req.params.entryId, req.body || {})));
  return r;
}
