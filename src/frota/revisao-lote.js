// Frente 173 — Frota › ✅ Revisão em lote (pendências P-65, P-69 e P-72; docs/FROTA.md › "Revisão em lote").
// Uma fila só com o que hoje está espalhado em três avisos:
//  - custo_fixo:        carros com custo fixo mensal e documento de seguro/IPVA com valor, ainda sem "Já revisei" (149);
//  - documento_apolice: documentos de seguro que parecem a parte do carro numa apólice com prêmio (150/156);
//  - parcela_apolice:   contas a pagar com a placa que parecem parcela do prêmio de uma apólice (156).
// Nada aqui decide nem altera sozinho: a fila só lista (com "o que muda" de cada linha) e a ação em lote é de uma
// pessoa, item por item, chamando AS MESMAS funções dos botões individuais (confirmReview, linkDocToPolicy,
// linkPaymentToPolicy) — mesmas validações, mesmo escopo de unidade e a mesma auditoria por item. Um registro extra
// (frota.revisao_lote) resume o lote. O Lion nunca executa (custo e Financeiro são operação de pessoa).
import express from 'express';
import { audit, companyOf } from '../core/tenancy.js';
import { can, PermissionError } from '../core/permissions.js';
import { reviewList, confirmReview } from './custo-carro.js';
import { linkDocToPolicy } from './apolice-coletiva.js';
import { generalDuplicates, generalPaymentSuggestions, linkPaymentToPolicy } from './apolice-pagamentos.js';

export const KINDS = {
  custo_fixo: { label: 'Custo fixo a revisar', action: 'Já revisei', pend: 'P-65' },
  documento_apolice: { label: 'Documento de seguro com apólice', action: 'Ligar à apólice', pend: 'P-69' },
  parcela_apolice: { label: 'Parcela do prêmio sugerida', action: 'Ligar à apólice', pend: 'P-72' },
};
export const MAX_ITEMS = 200;

const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
function person(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe fazem isto (o Lion não mexe em custo nem no Financeiro)');
  return actor.user;
}
/** Permissões de cada tipo — as mesmas dos botões individuais. */
const canDo = (actor) => ({
  custo_fixo: can(actor, 'frota.editar'),
  documento_apolice: can(actor, 'frota.editar'),
  parcela_apolice: can(actor, 'frota.editar') && can(actor, 'financeiro.editar'),
});

/** A fila: as três listas existentes numa só, cada linha com o que muda se a pessoa confirmar. */
export function revisionQueue(cid, actor) {
  person(actor);
  const rev = reviewList(cid, actor); // frota.ver (lança 403 sem ela)
  const dup = generalDuplicates(cid, actor);
  let pay = null;
  if (can(actor, 'financeiro.ver')) pay = generalPaymentSuggestions(cid, actor);
  const items = [];
  for (const x of rev.list) {
    items.push({
      key: `custo_fixo:${x.vehicle_id}`, kind: 'custo_fixo', id: x.vehicle_id, vehicle_id: x.vehicle_id, plate: x.plate, model: x.model,
      title: `Custo fixo mensal ${brl(x.fixed_monthly_cents)} · documentos com valor: ${x.docs.join(', ')} (${brl(x.docs_monthly_cents)}/mês)`,
      change: `Registra que o custo fixo mensal de ${x.plate} (${brl(x.fixed_monthly_cents)}) já não tem seguro nem IPVA dentro. O aviso some; nenhum valor muda.`,
      options: [],
    });
  }
  // um documento pode parecer duplicado com mais de uma apólice: uma linha por documento, com as apólices para escolher
  const byDoc = new Map();
  for (const x of dup.list) {
    if (!byDoc.has(x.doc_id)) byDoc.set(x.doc_id, { x, options: [] });
    byDoc.get(x.doc_id).options.push({ policy_id: x.policy_id, policy_number: x.policy_number, reason_label: x.reason_label });
  }
  for (const { x, options } of byDoc.values()) {
    items.push({
      key: `documento_apolice:${x.doc_id}`, kind: 'documento_apolice', id: x.doc_id, vehicle_id: x.vehicle_id, plate: x.plate, model: x.model,
      title: `Documento de seguro ${x.doc_number ? `nº ${x.doc_number}` : 'sem número'} · ${brl(x.doc_amount_cents)} · ${x.reason_label}`,
      change: `O documento de seguro ${x.doc_number ? `nº ${x.doc_number} ` : ''}(${brl(x.doc_amount_cents)}) de ${x.plate} deixa de entrar no custo do carro; a parte do carro na apólice escolhida substitui. Nenhum valor é apagado nem alterado.`,
      options, policy_id: options[0].policy_id,
    });
  }
  for (const x of pay?.list || []) {
    const options = [{ policy_id: x.policy_id, policy_number: x.policy_number, reason_label: x.reason_label }, ...(x.others || [])];
    items.push({
      key: `parcela_apolice:${x.entry.id}`, kind: 'parcela_apolice', id: x.entry.id, vehicle_id: x.vehicle_id, plate: x.plate, model: null,
      title: `Lançamento #${x.entry.id} · ${x.entry.description || ''} · ${brl(x.entry.amount_cents)}${x.entry.due_date ? ` · vence ${x.entry.due_date.split('-').reverse().join('/')}` : ''}`,
      change: `O lançamento #${x.entry.id} (${brl(x.entry.amount_cents)}, ${x.plate}) passa a ser parcela do prêmio da apólice escolhida e deixa de contar como fornecedor no custo do carro. Nenhum valor é alterado.`,
      options, policy_id: x.policy_id,
    });
  }
  items.sort((a, b) => String(a.plate || '').localeCompare(String(b.plate || '')) || Object.keys(KINDS).indexOf(a.kind) - Object.keys(KINDS).indexOf(b.kind) || a.id - b.id);
  const counts = Object.fromEntries(Object.keys(KINDS).map((k) => [k, items.filter((i) => i.kind === k).length]));
  return { items, counts, kinds: KINDS, can: canDo(actor), fin_visible: !!pay };
}

/**
 * Aplica, item por item, a ação que a pessoa marcou. Body: { items: [{ kind, id, policy_id? }], note? }.
 * Sem a permissão de algum tipo pedido → 403 e nada é feito. Cada item usa a função do botão individual (com a sua
 * auditoria); erro num item não desfaz os outros e volta na lista `results`.
 */
export function applyBatch(cid, actor, b = {}) {
  const u = person(actor);
  const list = Array.isArray(b.items) ? b.items : null;
  if (!list || !list.length) throw fail('SEM_ITENS', 'Marque pelo menos um item');
  if (list.length > MAX_ITEMS) throw fail('MUITOS_ITENS', `No máximo ${MAX_ITEMS} itens por vez`);
  const allowed = canDo(actor);
  const seen = new Set();
  const clean = list.map((x) => {
    const kind = String(x?.kind || '');
    if (!KINDS[kind]) throw fail('TIPO_INVALIDO', 'Item de tipo desconhecido');
    const id = Number(x.id);
    if (!Number.isInteger(id) || id <= 0) throw fail('ITEM_INVALIDO', 'Item inválido');
    const key = `${kind}:${id}`;
    if (seen.has(key)) throw fail('ITEM_REPETIDO', 'O mesmo item foi marcado duas vezes');
    seen.add(key);
    const policyId = kind === 'custo_fixo' ? null : Number(x.policy_id);
    if (kind !== 'custo_fixo' && (!Number.isInteger(policyId) || policyId <= 0)) throw fail('SEM_APOLICE', 'Escolha a apólice de cada item a ligar');
    return { kind, id, policy_id: policyId, key };
  });
  const missing = [...new Set(clean.filter((x) => !allowed[x.kind]).map((x) => x.kind))];
  if (missing.length) {
    throw new PermissionError(missing.includes('parcela_apolice') ? 'Sem permissão: ligar parcela do prêmio precisa de "Frota: editar" e "Financeiro: editar"' : 'Sem permissão: precisa de "Frota: editar"');
  }
  const note = typeof b.note === 'string' ? b.note : undefined;
  const results = clean.map((x) => {
    try {
      if (x.kind === 'custo_fixo') confirmReview(cid, actor, x.id, { note });
      else if (x.kind === 'documento_apolice') linkDocToPolicy(cid, actor, x.id, { policy_id: x.policy_id });
      else linkPaymentToPolicy(cid, actor, x.id, { policy_id: x.policy_id });
      return { key: x.key, kind: x.kind, id: x.id, ok: true };
    } catch (err) {
      return { key: x.key, kind: x.kind, id: x.id, ok: false, error: err.message || 'Erro', code: err.code || null };
    }
  });
  const ok = results.filter((r) => r.ok).length;
  audit(cid, { type: 'user', id: u.id }, 'frota.revisao_lote', 'fleet_review_batch', null, {
    total: results.length, feitos: ok, falhas: results.length - ok,
    itens: results.map((r) => `${r.key}${r.ok ? '' : ' (falhou)'}`).slice(0, MAX_ITEMS),
  });
  return { ok, failed: results.length - ok, results };
}

// =========================================================================== rotas (montadas dentro de /api/frota)
export function revisaoLoteRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || (err instanceof PermissionError ? 403 : 400);
      if (status >= 500 || !err.code) console.error('Frota/revisão em lote:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/revisao-lote', auth, wrap((req) => revisionQueue(cid(req), actor(req))));
  r.post('/revisao-lote/aplicar', auth, wrap((req) => applyBatch(cid(req), actor(req), req.body || {})));
  return r;
}
