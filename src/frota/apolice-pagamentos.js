// ---------------------------------------------------------------------------
// 156: PARCELA DO PRÊMIO lançada à mão no 💰 Financeiro, com a placa, reconhecida como PAGAMENTO DA APÓLICE, e a LISTA
// GERAL de documentos de seguro duplicados com apólice (🚗 Frota › 📄 Documentos e chaves).
//
// Problema (catálogo, frente 150): a apólice (🛡️ Sinistros e seguros) gera só a PRIMEIRA conta a pagar do prêmio
// ("demais parcelas, lance pelo Financeiro"). Uma parcela lançada à mão COM A PLACA contava na 📈 Rentabilidade como
// "pagamento a fornecedor com a placa" ALÉM da parte do carro na apólice (divisão automática, P-64) — dupla contagem.
//
// Regra (sem mudar regra aprovada; o sistema NÃO decide sozinho):
//  1. SUGESTÃO: conta a pagar (fornecedor) com placa, não cancelada, sem ligação (nem a documento, 149, nem a apólice),
//     que não é a conta a pagar do prêmio gerada pela apólice e não tem origem própria (manutenção, compra, combustível,
//     pedágio, venda/compra do carro, documento) e que fala de seguro (descrição/nome/referência: seguro, apólice,
//     prêmio), é do CNPJ da seguradora OU cita o número da apólice — quando o carro da placa está coberto por uma apólice com prêmio na data do
//     lançamento (vencimento; sem vencimento, o dia em que foi lançado) ou o texto cita o número da apólice. Aparece
//     como "possível parcela do prêmio" na ficha do carro, na apólice e na lista geral de Documentos e chaves.
//  2. CONFIRMAÇÃO HUMANA: a pessoa liga o lançamento à apólice (fin_entries.insurance_policy_id, auditado
//     frota.apolice_pagamento_ligado). Ligado = pagamento da apólice: sai de "fornecedores com a placa" na Rentabilidade
//     (src/frota/custos-documentos.js › finDocPaymentClause), porque o custo do carro já é a parte dele na divisão
//     automática. Desligar exige motivo (auditado). Enquanto não ligado, CONTA (o sistema não supõe que é a apólice).
//  3. Nenhum valor é alterado; a placa fica no lançamento (rastreio). Soma dos pagamentos maior que o prêmio só SINALIZA
//     (juros do parcelamento, por exemplo) — não bloqueia.
// Permissões: ver sugestões e pagamentos = frota.ver (ficha/lista) ou sinistros.ver (apólice) + financeiro.ver; ligar e
// desligar = financeiro.editar + frota.editar (HUMAN_ONLY: o Lion nunca). Lista geral de duplicados = frota.ver; ligar o
// documento continua na rota da 150 (frota.editar). Escopo de unidade: só os carros das unidades da pessoa (lançamento
// de carro fora do escopo = 404). Outra empresa = 404.
// Documentação: docs/FROTA.md › "Parcela do prêmio lançada no Financeiro" e "Lista geral de duplicados".
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit, companyOf } from '../core/tenancy.js';
import { can, requirePerm, PermissionError } from '../core/permissions.js';
import { scopeOf, assertVehicleInScope, visibleVehicleIds, unitInScope, notFound } from '../core/escopo.js'; // 210: unitInScope, notFound
import '../financeiro.js'; // fin_entries (035) antes da 156
import './rentabilidade.js'; // fin_entries.plate (037)
import './sinistros.js'; // fleet_insurance_policies (048)
import { premiumPolicies, policyCoverage, effectiveEnd, policyCoversVehicle, probableDuplicates, isoOf, intervalsOfVehicle } from './apolice-divisao.js';
import { costDocs, docPeriod } from './custos-documentos.js';

migration('156_frota_apolice_pagamento', (d) => {
  for (const [col, type] of [['insurance_policy_id', 'INTEGER'], ['policy_linked_at', 'INTEGER'], ['policy_linked_by', 'INTEGER']]) {
    if (!hasColumn('fin_entries', col)) d.exec(`ALTER TABLE fin_entries ADD COLUMN ${col} ${type}`);
  }
  d.exec('CREATE INDEX IF NOT EXISTS idx_fin_insurance_policy ON fin_entries(company_id, insurance_policy_id)');
});

/** Palavras de seguro num lançamento (mesmas da 149). */
const SEGURO = /seguro|ap[oó]lice|pr[eê]mio/i;
/** Origens com caminho próprio: nunca são parcela do prêmio lançada à mão. ('seguro' = a conta gerada pela apólice.) */
const EXCLUDED = ['manutencao', 'compras', 'frota_venda', 'frota_compra', 'combustivel', 'pedagio', 'seguro', 'frota_doc'];
export const PAY_REASONS = {
  numero: 'cita o número da apólice',
  cnpj: 'pago ao CNPJ da seguradora',
  seguradora: 'cita a seguradora',
  vigencia: 'fala de seguro e o carro está coberto pela apólice na data',
};
export const PAY_TEXT = (n) => `Parece parcela do prêmio da apólice ${n} — ligue para não contar em dobro (a parte do carro na apólice já é o custo do seguro)`;

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 300) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const who = (u) => ({ type: 'user', id: u?.id });
const digits = (s) => String(s ?? '').replace(/\D/g, '');
const norm = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const insurerWord = (name) => (String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().match(/[A-Z0-9]{4,}/g) || [])
  .filter((w) => !['SEGURO', 'SEGUROS', 'SEGURADORA', 'COMPANHIA', 'CIA', 'BRASIL', 'GERAIS'].includes(w))[0] || null;
const ready = () => hasColumn('fin_entries', 'insurance_policy_id') && hasColumn('fin_entries', 'plate');

function person(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe fazem isto (o Lion não mexe no Financeiro nem na apólice)');
  return actor.user;
}
const finViewer = (actor) => { const u = person(actor); requirePerm(actor, 'frota.ver'); requirePerm(actor, 'financeiro.ver', 'Sem permissão: ver os lançamentos exige "Financeiro: ver"'); return u; };
const linker = (actor) => {
  const u = person(actor);
  requirePerm(actor, 'frota.editar', 'Sem permissão: ligar a parcela à apólice exige "Frota: editar" e "Financeiro: editar"');
  requirePerm(actor, 'financeiro.editar', 'Sem permissão: ligar a parcela à apólice exige "Frota: editar" e "Financeiro: editar"');
  return u;
};

/** Dia do lançamento para a vigência: vencimento; sem ele, o dia em que foi lançado (Cuiabá). */
const entryDay = (e) => e.due_date || (e.created_at ? isoOf(e.created_at) : null);
const entryRow = (e) => ({ id: e.id, description: e.description, name: e.name, doc: e.doc, ref: e.ref ?? null, amount_cents: e.amount_cents, due_date: e.due_date, status: e.status, source: e.source, plate: e.plate });

/** Conta a pagar do prêmio gerada pela apólice (nunca é "parcela lançada à mão"). */
function premiumEntryIds(cid) {
  const ids = new Set(db.prepare('SELECT fin_entry_id FROM fleet_insurance_policies WHERE company_id = ? AND fin_entry_id IS NOT NULL').pluck().all(cid));
  return ids;
}

/**
 * Sugestões: [{ entry, vehicle_id, plate, policy_id, policy_number, insurer_name, reason, reason_label, text, in_force }]
 * (uma linha por lançamento, com a apólice mais provável; `others` = demais apólices possíveis).
 * opts.vehicleId / opts.policyId recortam; opts.vis = Set de carros visíveis (escopo) ou null.
 */
export function paymentSuggestions(cid, opts = {}) {
  if (!ready()) return [];
  const pols = premiumPolicies(cid);
  if (!pols.length) return [];
  const cache = new Map();
  const covs = pols.map((p) => ({ p, cov: policyCoverage(p, cache) }));
  const premium = premiumEntryIds(cid);
  const cars = new Map(db.prepare('SELECT id, plate FROM fleet_vehicles WHERE company_id = ?').all(cid).map((v) => [v.plate, v.id]));
  const vf = opts.vehicleId ? db.prepare('SELECT plate FROM fleet_vehicles WHERE id = ? AND company_id = ?').pluck().get(Number(opts.vehicleId), cid) : null;
  if (opts.vehicleId && !vf) return [];
  const rows = db.prepare(`SELECT * FROM fin_entries WHERE company_id = ? AND audience = 'fornecedor' AND status != 'cancelado' AND plate IS NOT NULL
      AND insurance_policy_id IS NULL${hasColumn('fin_entries', 'vehicle_doc_id') ? ' AND vehicle_doc_id IS NULL' : ''}
      AND source NOT IN (${EXCLUDED.map(() => '?').join(',')}) AND COALESCE(source_ref, '') NOT LIKE 'apolice:%'${vf ? ' AND plate = ?' : ''}
    ORDER BY id DESC LIMIT 2000`).all(cid, ...EXCLUDED, ...(vf ? [vf] : []));
  const out = [];
  for (const e of rows) {
    if (premium.has(e.id)) continue;
    const vid = cars.get(e.plate);
    if (!vid || (opts.vis && !opts.vis.has(vid))) continue;
    const text = `${e.description || ''} ${e.name || ''} ${e.ref || ''} ${e.notes || ''}`;
    const nt = norm(text);
    const talks = SEGURO.test(`${e.description || ''} ${e.name || ''} ${e.ref || ''}`);
    const day = entryDay(e);
    const found = [];
    for (const { p, cov } of covs) {
      if (opts.policyId && p.id !== Number(opts.policyId)) continue;
      const mine = intervalsOfVehicle(cov, vid); // 224: índice por carro
      if (!mine.length) continue;
      const np = norm(p.policy_number);
      const cites = np.length >= 4 && nt.includes(np);
      const sameDoc = !!p.insurer_doc && digits(p.insurer_doc).length >= 11 && digits(p.insurer_doc) === digits(e.doc);
      const w = insurerWord(p.insurer_name);
      const citesInsurer = !!w && nt.includes(w);
      const inForce = !!day && mine.some((x) => day >= x.from && day <= x.to);
      if (!(talks || sameDoc || cites)) continue; // precisa falar de seguro, ser pago à seguradora ou citar o número da apólice
      if (!cites && !inForce) continue; // apólice vigente na data, ou o número citado
      const reason = cites ? 'numero' : sameDoc ? 'cnpj' : citesInsurer ? 'seguradora' : 'vigencia';
      found.push({ p, reason, inForce, rank: { numero: 0, cnpj: 1, seguradora: 2, vigencia: 3 }[reason] });
    }
    if (!found.length) continue;
    found.sort((a, b) => a.rank - b.rank || (b.inForce ? 1 : 0) - (a.inForce ? 1 : 0) || b.p.id - a.p.id);
    const best = found[0];
    out.push({
      entry: entryRow(e), vehicle_id: vid, plate: e.plate, day,
      policy_id: best.p.id, policy_number: best.p.policy_number, insurer_name: best.p.insurer_name, scope: best.p.scope,
      reason: best.reason, reason_label: PAY_REASONS[best.reason], in_force: best.inForce, text: PAY_TEXT(best.p.policy_number),
      others: found.slice(1).map((x) => ({ policy_id: x.p.id, policy_number: x.p.policy_number, reason: x.reason, reason_label: PAY_REASONS[x.reason] })),
    });
  }
  return out;
}

/** Pagamentos da apólice: conta gerada por ela + lançamentos ligados; total × prêmio (só sinaliza se passar). */
export function policyPayments(cid, policy, vis = null) {
  if (!ready()) return { generated: null, linked: [], total_cents: 0, premium_cents: policy.premium_cents ?? null, over_cents: 0, flag: null };
  const generated = policy.fin_entry_id ? db.prepare("SELECT * FROM fin_entries WHERE id = ? AND company_id = ? AND status != 'cancelado'").get(policy.fin_entry_id, cid) : null;
  const plates = vis ? new Set(db.prepare('SELECT id, plate FROM fleet_vehicles WHERE company_id = ?').all(cid).filter((v) => vis.has(v.id)).map((v) => v.plate)) : null;
  const linkedAll = db.prepare("SELECT * FROM fin_entries WHERE company_id = ? AND insurance_policy_id = ? AND status != 'cancelado' ORDER BY COALESCE(due_date, '9999'), id").all(cid, policy.id);
  const total = (generated?.amount_cents || 0) + linkedAll.reduce((s, e) => s + e.amount_cents, 0);
  const over = policy.premium_cents > 0 && total > policy.premium_cents ? total - policy.premium_cents : 0;
  return {
    generated: generated ? entryRow(generated) : null,
    linked: linkedAll.filter((e) => !plates || plates.has(e.plate)).map((e) => ({ ...entryRow(e), linked_at: e.policy_linked_at ?? null })),
    total_cents: total, premium_cents: policy.premium_cents ?? null, over_cents: over,
    flag: over ? 'Os pagamentos desta apólice passam do prêmio: confira (juros do parcelamento, parcela lançada duas vezes?)' : null,
  };
}

/** Bloco da ficha do carro: parcelas ligadas às apólices do carro e sugestões (só quem vê o Financeiro). */
export function vehiclePolicyPayments(cid, actor, vehicleId) {
  if (!can(actor, 'financeiro.ver') || !ready()) return null;
  const plate = db.prepare('SELECT plate FROM fleet_vehicles WHERE id = ? AND company_id = ?').pluck().get(Number(vehicleId), cid);
  if (!plate) return null;
  const nums = new Map(db.prepare('SELECT id, policy_number FROM fleet_insurance_policies WHERE company_id = ?').all(cid).map((p) => [p.id, p.policy_number]));
  const linked = db.prepare("SELECT * FROM fin_entries WHERE company_id = ? AND plate = ? AND insurance_policy_id IS NOT NULL AND status != 'cancelado' ORDER BY id").all(cid, plate)
    .map((e) => ({ ...entryRow(e), policy_id: e.insurance_policy_id, policy_number: nums.get(e.insurance_policy_id) ?? null }));
  return { linked, suggestions: paymentSuggestions(cid, { vehicleId }), can_link: can(actor, 'frota.editar') && can(actor, 'financeiro.editar') };
}

/** Lista geral (Documentos e chaves): possíveis parcelas do prêmio de todos os carros no escopo. */
export function generalPaymentSuggestions(cid, actor) {
  finViewer(actor);
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  const list = paymentSuggestions(cid, { vis }).sort((a, b) => String(a.plate).localeCompare(String(b.plate)) || String(a.day || '').localeCompare(String(b.day || '')) || a.entry.id - b.entry.id);
  return { list, total_cents: list.reduce((s, x) => s + x.entry.amount_cents, 0), can_link: can(actor, 'frota.editar') && can(actor, 'financeiro.editar') };
}

/** Lista geral (Documentos e chaves): documentos de seguro que parecem a parte do carro numa apólice (detecção da 150). */
export function generalDuplicates(cid, actor) {
  person(actor);
  requirePerm(actor, 'frota.ver');
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  const docs = costDocs(cid).filter((d) => d.kind === 'seguro' && (!vis || vis.has(d.vehicle_id)));
  const byId = new Map(docs.map((d) => [d.id, d]));
  const cars = new Map(db.prepare('SELECT id, plate, brand, model FROM fleet_vehicles WHERE company_id = ?').all(cid).map((v) => [v.id, v]));
  const list = probableDuplicates(cid, docs, docPeriod).map((x) => {
    const d = byId.get(x.doc_id) || {};
    const v = cars.get(x.vehicle_id) || {};
    const per = docPeriod(d);
    return { ...x, plate: v.plate || null, model: [v.brand, v.model].filter(Boolean).join(' ') || null, doc_number: d.number ?? null, doc_amount_cents: d.amount_cents ?? null, doc_from: per.from || null, doc_to: per.to || null };
  }).sort((a, b) => String(a.plate).localeCompare(String(b.plate)) || a.doc_id - b.doc_id || a.policy_id - b.policy_id);
  return { list, docs: new Set(list.map((x) => x.doc_id)).size, can_link: can(actor, 'frota.editar') };
}

function entryOf(cid, actor, entryId) {
  const e = db.prepare('SELECT * FROM fin_entries WHERE id = ? AND company_id = ?').get(Number(entryId), cid);
  if (!e) throw fail('NAO_ENCONTRADO', 'Lançamento não encontrado', 404);
  const vid = e.plate ? db.prepare('SELECT id FROM fleet_vehicles WHERE company_id = ? AND plate = ?').pluck().get(cid, e.plate) : null;
  if (vid) assertVehicleInScope(cid, scopeOf(actor, cid), vid); // carro de outra unidade = 404
  else if (e.unit_id && !unitInScope(scopeOf(actor, cid), e.unit_id)) throw notFound(); // 210: lançamento sem placa, de outra unidade = 404 para o restrito
  return { e, vid };
}

/** Liga a parcela (conta a pagar com placa) à apólice: passa a ser pagamento da apólice e sai de "fornecedores" do carro. */
export function linkPaymentToPolicy(cid, actor, entryId, b = {}) {
  const u = linker(actor);
  if (!ready()) throw fail('INDISPONIVEL', 'Migração 156 pendente', 503);
  const { e, vid } = entryOf(cid, actor, entryId);
  if (e.audience !== 'fornecedor') throw fail('SO_A_PAGAR', 'Só conta a pagar (fornecedor) é parcela do prêmio');
  if (e.status === 'cancelado') throw fail('SITUACAO', 'Lançamento cancelado');
  if (!e.plate || !vid) throw fail('SEM_PLACA', 'Lançamento sem placa de um carro da frota: ele não entra no custo de nenhum carro, não precisa ligar');
  if (e.insurance_policy_id) throw fail('JA_LIGADO', e.insurance_policy_id === Number(b.policy_id) ? 'Este lançamento já está ligado a esta apólice' : 'Este lançamento já está ligado a outra apólice', 409);
  if (e.vehicle_doc_id) throw fail('JA_LIGADO_DOCUMENTO', 'Este lançamento está ligado a um documento do carro (149): desligue de lá antes', 409);
  if (premiumEntryIds(cid).has(e.id) || String(e.source_ref || '').startsWith('apolice:')) throw fail('ORIGEM', 'Esta é a conta a pagar gerada pela apólice: já é o pagamento dela');
  if (EXCLUDED.includes(e.source)) throw fail('ORIGEM', 'Este lançamento tem origem própria (manutenção, compra, combustível, documento…): não é parcela do prêmio');
  const p = db.prepare('SELECT * FROM fleet_insurance_policies WHERE id = ? AND company_id = ?').get(Number(b.policy_id), cid);
  if (!p) throw fail('NAO_ENCONTRADO', 'Apólice não encontrada', 404);
  if (!(p.premium_cents > 0)) throw fail('SEM_PREMIO', `A apólice ${p.policy_number} não tem prêmio: não é dividida entre os carros`);
  if (!policyCoversVehicle(p, vid)) throw fail('NAO_COBRE', `A apólice ${p.policy_number} não cobre o carro ${e.plate}`);
  const t = now();
  const r = db.prepare('UPDATE fin_entries SET insurance_policy_id = ?, policy_linked_at = ?, policy_linked_by = ?, updated_at = ? WHERE id = ? AND company_id = ? AND insurance_policy_id IS NULL').run(p.id, t, u.id, t, e.id, cid);
  if (!r.changes) throw fail('JA_LIGADO', 'Este lançamento acabou de ser ligado por outra pessoa', 409);
  const day = entryDay(e);
  audit(cid, who(u), 'frota.apolice_pagamento_ligado', 'fin_entry', e.id, { apolice: p.id, numero_apolice: p.policy_number, placa: e.plate, veiculo: vid, valor_cents: e.amount_cents, vencimento: e.due_date ?? null, fora_da_vigencia: !!day && (day < p.start_date || day > effectiveEnd(p)) });
  return { ok: true, entry_id: e.id, policy_id: p.id, policy_number: p.policy_number, payments: policyPayments(cid, p) };
}

/** Desliga (volta a contar como pagamento a fornecedor com a placa). Com motivo; auditado. */
export function unlinkPaymentFromPolicy(cid, actor, entryId, b = {}) {
  const u = linker(actor);
  if (!ready()) throw fail('INDISPONIVEL', 'Migração 156 pendente', 503);
  const { e, vid } = entryOf(cid, actor, entryId);
  if (!e.insurance_policy_id) throw fail('NAO_LIGADO', 'Este lançamento não está ligado a apólice', 409);
  const why = txt(b.reason);
  if (!why || why.length < 5) throw fail('MOTIVO', 'Informe o motivo (pelo menos 5 letras)');
  const p = db.prepare('SELECT id, policy_number FROM fleet_insurance_policies WHERE id = ? AND company_id = ?').get(e.insurance_policy_id, cid);
  db.prepare('UPDATE fin_entries SET insurance_policy_id = NULL, policy_linked_at = NULL, policy_linked_by = NULL, updated_at = ? WHERE id = ? AND company_id = ?').run(now(), e.id, cid);
  audit(cid, who(u), 'frota.apolice_pagamento_desligado', 'fin_entry', e.id, { apolice: e.insurance_policy_id, numero_apolice: p?.policy_number ?? null, placa: e.plate, veiculo: vid, valor_cents: e.amount_cents, motivo: why });
  return { ok: true, entry_id: e.id };
}

// =========================================================================== rotas (montadas dentro de /api/frota)
export function apolicePagamentosRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Frota/parcela da apólice:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/apolices/duplicados', auth, wrap((req) => generalDuplicates(cid(req), actor(req))));
  r.get('/apolices/pagamentos-sugeridos', auth, wrap((req) => generalPaymentSuggestions(cid(req), actor(req))));
  r.post('/lancamentos/:id/apolice', auth, wrap((req) => linkPaymentToPolicy(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/lancamentos/:id/apolice/desligar', auth, wrap((req) => unlinkPaymentFromPolicy(cid(req), actor(req), req.params.id, req.body || {})));
  return r;
}
