// ---------------------------------------------------------------------------
// 150: apólice coletiva DIVIDIDA AUTOMATICAMENTE entre os carros (P-64) — migração, quadro "Divisão do prêmio por carro"
// (com CSV) e o VÍNCULO documento de seguro do carro → apólice, para não contar em dobro.
//
// O CÁLCULO fica em src/frota/apolice-divisao.js e entra na função única do custo de seguro/IPVA por carro
// (src/frota/custos-documentos.js), usada pela Rentabilidade, TCO da ficha, TCO do BI e Precificação.
//
// Sem contar em dobro:
//  (a) a conta a pagar do prêmio (fleet_insurance_policies.fin_entry_id, source 'seguro') é PAGAMENTO da apólice: nunca
//      entra em "fornecedores com a placa" nem em outro custo do carro, e não se liga a documento.
//  (b) documento de seguro do carro que é a mesma cobertura da apólice (antes a equipe repartia à mão): a pessoa LIGA o
//      documento à apólice (fleet_vehicle_docs.insurance_policy_id, auditado) e ele deixa de entrar no custo — a divisão
//      automática substitui. O sistema detecta os prováveis duplicados (mesmo número; vigência sobreposta) e mostra o
//      aviso com o botão para ligar; NUNCA liga sozinho, nunca apaga nem altera valores. Enquanto não ligado, CONTA OS
//      DOIS (o sistema não pode supor que é a mesma cobertura) e o aviso fica na ficha do carro e na apólice.
// Permissões: ver a divisão = sinistros.ver (o prêmio é da apólice); ligar/desligar documento = frota.editar (só pessoas;
// o Lion nunca). Não mexe no Financeiro. Escopo de unidade: o restrito vê só os carros das suas unidades (apólice sem
// nenhum carro dele = 404; ligar documento fora das suas unidades = 404). Outra empresa = 404.
// Documentação: docs/FROTA.md › "Apólice coletiva dividida entre os carros".
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit, companyOf } from '../core/tenancy.js';
import { isoDate } from '../core/validate.js';
import { can, requirePerm, PermissionError } from '../core/permissions.js';
import { scopeOf, assertVehicleInScope, visibleVehicleIds, scopeGuard } from '../core/escopo.js';
import './gestao.js'; // fleet_vehicle_docs (087)
import './sinistros.js'; // fleet_insurance_policies (048)
import { vehicleCost } from './custo-carro.js'; // 149 antes da 150
import { costDocs, docPeriod } from './custos-documentos.js';
import { policySplit, policyCoverage, effectiveEnd, MODES, probableDuplicates, policyCoversVehicle } from './apolice-divisao.js';
import { policyPayments, paymentSuggestions } from './apolice-pagamentos.js'; // 156: parcelas do prêmio lançadas à mão no Financeiro

migration('150_a_frota_apolice_coletiva', (d) => {
  for (const [col, type] of [['insurance_policy_id', 'INTEGER'], ['policy_linked_at', 'INTEGER'], ['policy_linked_by', 'INTEGER']]) {
    if (!hasColumn('fleet_vehicle_docs', col)) d.exec(`ALTER TABLE fleet_vehicle_docs ADD COLUMN ${col} ${type}`);
  }
  d.exec('CREATE INDEX IF NOT EXISTS idx_fvd_policy ON fleet_vehicle_docs(company_id, insurance_policy_id)');
});

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 300) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const who = (u) => ({ type: 'user', id: u?.id });
const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const reais = (c) => (c == null ? '' : (Number(c) / 100).toFixed(2).replace('.', ','));

function person(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe fazem isto (o Lion não mexe em apólice nem no custo do carro)');
  return actor.user;
}
const policyViewer = (actor) => { const u = person(actor); requirePerm(actor, 'sinistros.ver', 'Sem permissão: ver sinistros e seguros'); return u; };
const editor = (actor) => { const u = person(actor); requirePerm(actor, 'frota.editar', 'Sem permissão: ligar documento à apólice exige "Frota: editar"'); return u; };

function policyOf(cid, id) {
  const p = db.prepare('SELECT * FROM fleet_insurance_policies WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!p) throw fail('NAO_ENCONTRADO', 'Apólice não encontrada', 404);
  return p;
}

/**
 * Quadro "Divisão do prêmio por carro": carro, dias cobertos, valor no período, valor mensal. Período padrão: a vigência
 * inteira (até o cancelamento); ?de=&ate= recorta. O restrito vê só os carros das suas unidades (os totais da apólice
 * continuam os da apólice inteira).
 */
export function policyDivision(cid, actor, id, q = {}) {
  policyViewer(actor);
  const p = policyOf(cid, id);
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  const cov = policyCoverage(p);
  if (vis && !cov.intervals.some((x) => vis.has(x.vehicle_id))) throw fail('NAO_ENCONTRADO', 'Apólice não encontrada', 404);
  const end = effectiveEnd(p);
  const from = q.de ? isoDate(q.de) : p.start_date;
  const to = q.ate ? isoDate(q.ate) : end;
  if (!from || !to || from > to) throw fail('PERIODO_INVALIDO', 'Período inválido');
  const s = policySplit(p, from, to);
  const ids = [...new Set(cov.intervals.map((x) => x.vehicle_id))];
  const cars = new Map(ids.length ? db.prepare(`SELECT id, plate, brand, model, status FROM fleet_vehicles WHERE company_id = ? AND id IN (${ids.map(() => '?').join(',')})`).all(cid, ...ids).map((v) => [v.id, v]) : []);
  const rows = ids.filter((vid) => !vis || vis.has(vid)).map((vid) => {
    const v = cars.get(vid) || {};
    const x = s.shares.get(vid) || { cents: 0, days: 0, units: 0 };
    const iv = cov.intervals.filter((i) => i.vehicle_id === vid);
    return { vehicle_id: vid, plate: v.plate || null, model: [v.brand, v.model].filter(Boolean).join(' ') || null, status: v.status || null,
      covered_from: iv.map((i) => i.from).sort()[0] || null, covered_to: iv.map((i) => i.to).sort().at(-1) || null,
      days: x.days || 0, cents: x.cents || 0, monthly_cents: x.units > 0 ? Math.round(x.cents / x.units) : null };
  }).filter((r) => r.days > 0 || s.mode !== 'frota_ativa').sort((a, b) => String(a.plate).localeCompare(String(b.plate)));
  const hidden = vis ? ids.filter((vid) => !vis.has(vid) && (s.shares.get(vid)?.days || 0) > 0).length : 0;
  // documentos de seguro destes carros que parecem a mesma cobertura (ainda não ligados)
  const docs = costDocs(cid).filter((d) => d.kind === 'seguro' && (!vis || vis.has(d.vehicle_id)));
  const dups = probableDuplicates(cid, docs, docPeriod).filter((x) => x.policy_id === p.id).map((x) => ({ ...x, plate: cars.get(x.vehicle_id)?.plate || null, doc_number: docs.find((d) => d.id === x.doc_id)?.number || null, doc_amount_cents: docs.find((d) => d.id === x.doc_id)?.amount_cents ?? null }));
  const linked = hasColumn('fleet_vehicle_docs', 'insurance_policy_id') ? db.prepare(`SELECT d.id, d.vehicle_id, d.number, d.amount_cents, v.plate FROM fleet_vehicle_docs d JOIN fleet_vehicles v ON v.id = d.vehicle_id
    WHERE d.company_id = ? AND d.insurance_policy_id = ? ORDER BY v.plate`).all(cid, p.id).filter((d) => !vis || vis.has(d.vehicle_id)) : [];
  return {
    policy_id: p.id, policy_number: p.policy_number, insurer_name: p.insurer_name, scope: p.scope, status: p.status, premium_cents: p.premium_cents ?? null,
    start_date: p.start_date, end_date: p.end_date, effective_end: end, from, to, mode: s.mode, mode_label: MODES[s.mode], flag: s.flag,
    total_cents: s.total_cents, unassigned_cents: s.unassigned_cents, rows, hidden_vehicles: hidden, duplicates: dups, linked_docs: linked,
    can_link: can(actor, 'frota.editar'),
    // 156: pagamentos da apólice (conta gerada + parcelas lançadas à mão e ligadas) e possíveis parcelas com a placa (só quem vê o Financeiro)
    payments: can(actor, 'financeiro.ver') ? policyPayments(cid, p, vis) : null,
    payment_suggestions: can(actor, 'financeiro.ver') ? paymentSuggestions(cid, { policyId: p.id, vis }) : null,
    can_link_payment: can(actor, 'frota.editar') && can(actor, 'financeiro.editar'),
    rule: 'Prêmio dividido pela vigência mês a mês (mesmo rateio do seguro do carro); em cada dia, o valor do dia é dividido igualmente entre os carros cobertos naquele dia. Apólice cancelada conta até o cancelamento. A conta a pagar do prêmio é o pagamento da apólice e não entra no custo do carro.',
  };
}

const SEP = ';';
const csvCell = (v) => { const s = String(v ?? ''); return /[;"\r\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s; };
export function divisionCsv(d) {
  const rows = [['Apólice', 'Seguradora', 'Placa', 'Modelo', 'Coberto de', 'Coberto até', 'Dias cobertos', 'Valor no período (R$)', 'Valor mensal (R$)']];
  for (const r of d.rows) rows.push([d.policy_number, d.insurer_name, r.plate, r.model, brDate(r.covered_from), brDate(r.covered_to), r.days, reais(r.cents), reais(r.monthly_cents)]);
  rows.push(['Total', '', '', '', brDate(d.from), brDate(d.to), '', reais(d.rows.reduce((s, r) => s + r.cents, 0)), '']);
  if (d.unassigned_cents) rows.push(['Sem carro coberto', '', '', '', '', '', '', reais(d.unassigned_cents), '']);
  return `\uFEFF${rows.map((r) => r.map(csvCell).join(SEP)).join('\r\n')}\r\n`;
}

function docOfVehicle(cid, actor, docId) {
  const d = db.prepare('SELECT * FROM fleet_vehicle_docs WHERE id = ? AND company_id = ?').get(Number(docId), cid);
  if (!d) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(d.vehicle_id, cid);
  if (!v) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), v.id);
  return { d, v };
}

/** Liga o documento de seguro do carro à apólice: deixa de entrar no custo (a divisão automática substitui). Não muda valores. */
export function linkDocToPolicy(cid, actor, docId, b = {}) {
  const u = editor(actor);
  const { d, v } = docOfVehicle(cid, actor, docId);
  if (d.kind !== 'seguro') throw fail('TIPO', 'Só documento de seguro se liga a uma apólice');
  if (d.status === 'cancelado') throw fail('SITUACAO', 'Documento cancelado');
  if (d.insurance_policy_id) throw fail('JA_LIGADO', 'Este documento já está ligado a uma apólice', 409);
  const p = policyOf(cid, b.policy_id);
  if (!policyCoversVehicle(p, v.id)) throw fail('NAO_COBRE', `A apólice ${p.policy_number} não cobre o carro ${v.plate}`);
  const t = now();
  db.prepare('UPDATE fleet_vehicle_docs SET insurance_policy_id = ?, policy_linked_at = ?, policy_linked_by = ?, updated_at = ? WHERE id = ? AND company_id = ?').run(p.id, t, u.id, t, d.id, cid);
  audit(cid, who(u), 'frota.documento_apolice_ligado', 'fleet_vehicle_doc', d.id, { veiculo: v.id, placa: v.plate, apolice: p.id, numero_apolice: p.policy_number, numero_documento: d.number ?? null, valor_documento_cents: d.amount_cents ?? null });
  return vehicleCost(cid, actor, v.id);
}

/** Desliga (o documento volta a contar no custo). Com motivo; auditado. */
export function unlinkDocFromPolicy(cid, actor, docId, b = {}) {
  const u = editor(actor);
  const { d, v } = docOfVehicle(cid, actor, docId);
  if (!d.insurance_policy_id) throw fail('NAO_LIGADO', 'Este documento não está ligado a apólice', 409);
  const why = txt(b.reason);
  if (!why || why.length < 5) throw fail('MOTIVO', 'Informe o motivo (pelo menos 5 letras)');
  const p = db.prepare('SELECT id, policy_number FROM fleet_insurance_policies WHERE id = ?').get(d.insurance_policy_id);
  db.prepare('UPDATE fleet_vehicle_docs SET insurance_policy_id = NULL, policy_linked_at = NULL, policy_linked_by = NULL, updated_at = ? WHERE id = ? AND company_id = ?').run(now(), d.id, cid);
  audit(cid, who(u), 'frota.documento_apolice_desligado', 'fleet_vehicle_doc', d.id, { veiculo: v.id, placa: v.plate, apolice: d.insurance_policy_id, numero_apolice: p?.policy_number ?? null, motivo: why });
  return vehicleCost(cid, actor, v.id);
}

// =========================================================================== rotas (montadas dentro de /api/frota)
export function apoliceColetivaRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Frota/apólice coletiva:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.use('/documentos/:id/apolice', scopeGuard(auth, (c, id) => db.prepare('SELECT vehicle_id FROM fleet_vehicle_docs WHERE id = ? AND company_id = ?').pluck().get(id, c) ?? undefined));
  r.get('/apolices/:id/divisao', auth, wrap((req) => policyDivision(cid(req), actor(req), req.params.id, req.query || {})));
  r.get('/apolices/:id/divisao.csv', auth, (req, res) => {
    try {
      const d = policyDivision(cid(req), actor(req), req.params.id, req.query || {});
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="divisao-apolice-${String(d.policy_number).replace(/[^\w-]/g, '_')}.csv"`, 'Cache-Control': 'private, no-store' });
      res.send(divisionCsv(d));
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
  r.post('/documentos/:id/apolice', auth, wrap((req) => linkDocToPolicy(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/documentos/:id/apolice/desligar', auth, wrap((req) => unlinkDocFromPolicy(cid(req), actor(req), req.params.id, req.body || {})));
  return r;
}
