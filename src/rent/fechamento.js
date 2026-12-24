// ---------------------------------------------------------------------------
// SAL RENT — fechamento da locação (conferência na devolução e lançamentos).
// Documentação: docs/LOCACOES.md (seção "Fechamento").
//
// O sistema MONTA a conferência a partir do que já está registrado e a PESSOA confirma:
//  - período: retirada prevista → devolução real informada; atraso além da tolerância
//    cadastrada vira diárias extras (diária, km do pacote, proteção e adicionais por dia,
//    pelos preços congelados da proposta); devolução antecipada mostra a diferença pelo
//    preço congelado, mas QUANTO devolver é decisão da pessoa (nada é devolvido sozinho);
//  - km: soma das saídas/devoluções ligadas ao pedido (Frota) × franquia do pacote; o
//    excedente usa o preço do km excedente da proposta (ou o da categoria);
//  - combustível: vistoria de saída × devolução da mesma saída; falta em 1/8 de tanque ×
//    valor cadastrado em Locações › Regras;
//  - avarias novas apontadas na vistoria: cada uma precisa de valor informado (0 = não cobra);
//  - lavagem (se marcada), taxa de entrega informada no pedido e itens avulsos.
// Linha sem valor cadastrado fica "a informar" e trava a confirmação. Mudar um valor
// sugerido exige justificativa. Confirmar (locacoes.fechar, só pessoa) congela as linhas
// com SHA-256 e lança UMA conta a receber EM ABERTO no Financeiro (source rent_fechamento,
// com a placa: entra na rentabilidade do carro). Nada é cobrado nem enviado ao cliente.
// ---------------------------------------------------------------------------
import crypto from 'node:crypto';
import { db } from '../db.js';
import { comTeto, levarTeto } from '../core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { reservationScopeSql } from '../core/escopo.js'; // 221: escopo de unidade na consulta (antes do corte)
import { migration } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { countDays, KM_PACKAGES } from '../lion/pricing.js';
import * as resv from '../lion/reservations.js';
import { compare, FUEL } from '../frota/vistoria.js';
import { createEntry } from '../financeiro.js';
import { seasonDaysFor } from '../lion/catalog.js';
import { temporadaCotacaoOn } from './config.js';
import { travarAvariaNoFechamento } from '../frota/avaria-trava-191.js'; // 191 (P-184d)
import { fail, now, parseTs, isoDay, todayIso, brl, fmt, parse, ruleFor, frozenTotal, effectiveQuote, resvEvent, customerDoc, plateOf, activeContract, EXT_OK } from './locacoes.js';

migration('086_rent_fechamento', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS rent_closings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    reservation_id INTEGER NOT NULL,
    contract_id INTEGER,
    status TEXT NOT NULL DEFAULT 'fechado',       -- fechado | cancelado
    returned_at INTEGER NOT NULL,
    days_contracted INTEGER NOT NULL, days_charged INTEGER NOT NULL,
    km_driven INTEGER, franchise_km INTEGER,
    lines_json TEXT NOT NULL,
    charges_cents INTEGER NOT NULL, credits_cents INTEGER NOT NULL, net_cents INTEGER NOT NULL,
    contracted_cents INTEGER, paid_cents INTEGER,
    justification TEXT, sha256 TEXT NOT NULL,
    fin_entry_id INTEGER, due_date TEXT,
    closed_by INTEGER NOT NULL, closed_at INTEGER NOT NULL,
    cancelled_by INTEGER, cancelled_at INTEGER, cancel_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_rent_closings ON rent_closings(company_id, closed_at);
  CREATE UNIQUE INDEX IF NOT EXISTS ux_rent_closing_ativo ON rent_closings(reservation_id) WHERE status = 'fechado';`);
});

/** 169 (src/rent/rac-locavia.js): linhas extras do fechamento depois dos valores finais (ex.: taxa administrativa em %). fn(companyId, r, lines, amounts) → [linha]. */
export const closingLineHooks = [];
/** 169: conferências antes de confirmar (ex.: desconto máximo do grupo de usuário). fn(companyId, actor, preview) pode lançar erro. */
export const confirmClosingHooks = [];
const txt = (v, max = 500) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const PAID = ['pago', 'pago_a_conciliar', 'conciliado'];

/** Saídas de locação/substituto ligadas ao pedido (direto ou pelo contrato). */
function usesOf(companyId, r) {
  return db.prepare(`SELECT u.*, v.plate, v.category AS vehicle_category FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id
      WHERE u.company_id = ? AND u.kind IN ('locacao','substituto')
        AND (u.reservation_id = ? OR u.contract_id IN (SELECT id FROM contracts WHERE reservation_id = ? AND company_id = ?)) ORDER BY u.id`).all(companyId, r.id, r.id, companyId);
}
const inspection = (useId, kind) => db.prepare('SELECT * FROM fleet_inspections WHERE use_id = ? AND kind = ? ORDER BY created_at DESC, id DESC LIMIT 1').get(useId, kind);

function centsOrNull(v, label) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 100_000_000) throw fail('VALOR_INVALIDO', `Valor inválido em "${label}"`);
  return n;
}

/**
 * Monta a conferência (não grava nada). input = { returned_at, lavagem: ''|'simples'|'especial',
 * amounts: { [key]: centavos }, extras: [{ label, amount_cents, kind: 'cobranca'|'credito' }] }.
 */
export function previewClosing(companyId, reservationId, input = {}) {
  const r = resv.getRequest(companyId, reservationId);
  if (!EXT_OK.includes(r.status)) throw fail('RESERVA_NAO_ATIVA', 'Só dá para fechar locação de pedido aprovado ou confirmado');
  const q = effectiveQuote(r); // 102: com troca de categoria aprovada, os preços congelados da troca
  const cat = db.prepare('SELECT id, name, extra_km_cents FROM vehicle_categories WHERE id = ? AND company_id = ?').get(r.category_id, companyId) || {};
  const rules = ruleFor(companyId, r.category_id);
  const uses = usesOf(companyId, r);
  const blocking = []; const warnings = [];
  const open = uses.filter((u) => !u.returned_at);
  for (const u of open) blocking.push(`O carro ${u.plate} ainda está com o cliente: registre a devolução na Frota antes de fechar.`);
  if (!uses.length) warnings.push('Nenhuma saída de carro ligada a este pedido na Frota: km, combustível e avarias não puderam ser conferidos.');

  // ---------- período
  const lastReturnDay = uses.filter((u) => u.returned_at).map((u) => u.returned_at).sort().pop();
  const endClock = isoDay(r.end_at) && fmt(r.end_at).slice(11);
  let returnedAt = parseTs(input.returned_at, 'Devolução');
  if (!returnedAt) returnedAt = lastReturnDay ? parseTs(`${lastReturnDay}T${endClock}`) : r.end_at;
  if (returnedAt <= r.start_at) throw fail('DATA_INVALIDA', 'A devolução precisa ser depois da retirada');
  const tolMin = rules.late_tolerance_min ?? 0;
  const lateSec = returnedAt - r.end_at;
  const effective = lateSec > 0 && lateSec <= tolMin * 60 ? r.end_at : returnedAt;
  const daysContracted = countDays(r.start_at * 1000, r.end_at * 1000);
  const daysCharged = countDays(r.start_at * 1000, effective * 1000);
  const lines = [];
  const add = (l) => lines.push({ kind: 'cobranca', qty: null, unit_cents: null, note: null, ...l });

  if (daysCharged > daysContracted) {
    const n = daysCharged - daysContracted;
    add({ key: 'diarias_extras', label: `Diárias extras por atraso (${n})`, qty: n, unit_cents: q.rental?.dailyCents ?? null, suggested_cents: q.rental?.dailyCents != null ? q.rental.dailyCents * n : null,
      note: `Devolução em ${fmt(returnedAt)}; prevista ${fmt(r.end_at)}${tolMin ? ` (tolerância de ${tolMin} min)` : ' (sem tolerância cadastrada)'}. Diária da proposta, sem desconto.` });
    if (q.km?.perDayCents) add({ key: 'km_pacote_extra', label: `Km do pacote nas diárias extras (${q.km.label || ''})`, qty: n, unit_cents: q.km.perDayCents, suggested_cents: q.km.perDayCents * n });
    if (q.protection?.cents && q.days) {
      const per = Math.round(q.protection.cents / q.days);
      add({ key: 'protecao_extra', label: `Proteção ${q.protection.name || ''} nas diárias extras`, qty: n, unit_cents: per, suggested_cents: per * n });
    }
    for (const f of (q.fees || []).filter((x) => x.perDay)) {
      add({ key: `adicional_extra:${f.code}`, label: `${f.name} nas diárias extras`, qty: n * (f.qty || 1), unit_cents: f.unitCents, suggested_cents: f.unitCents * (f.qty || 1) * n });
    }
    // 121: com a opção rent_temporada_cotacao LIGADA, cada diária de atraso que cai numa temporada cadastrada recebe o
    // ajuste % sobre a diária da proposta (diária i = retirada + dias contratados + i, horário de Cuiabá — como a
    // prorrogação da 115). Linha própria; desligada (ou sem temporada nesses dias) nada muda: nem linha, nem hash.
    if (temporadaCotacaoOn(companyId) && q.rental?.dailyCents != null) {
      const s = seasonDaysFor(companyId, r.category_id ?? q.vehicle?.category_id, r.start_at + daysContracted * 86400, n);
      const pcts = (s?.dayPcts || []).map((x) => Number(x) || 0);
      const cents = pcts.reduce((sum, pct) => sum + Math.round((q.rental.dailyCents * pct) / 100), 0);
      if (cents) {
        const hitDays = pcts.filter((x) => x).length;
        add({ key: 'temporada_extra', kind: cents > 0 ? 'cobranca' : 'credito', label: `Temporada nas diárias extras (${hitDays} diária(s))`, qty: hitDays, suggested_cents: Math.abs(cents),
          note: `${(s.hits || []).map((h) => `${h.name} ${h.pct > 0 ? '+' : ''}${h.pct}% em ${h.days} diária(s)`).join('; ')}. % da temporada cadastrada sobre a diária da proposta (${brl(q.rental.dailyCents)}).`,
          season_day_pcts: pcts });
      }
    }
  } else if (lateSec > 0) {
    warnings.push(`Atraso de ${Math.round(lateSec / 60)} min dentro da tolerância cadastrada (${tolMin} min): sem diária extra.`);
  }
  if (daysCharged < daysContracted) {
    let diff = null;
    const ctx = { startAt: r.start_at, categoryId: r.category_id }; // 115: temporada congelada da proposta, com a opção ligada
    try { diff = frozenTotal(companyId, q, daysContracted, ctx).totalCents - frozenTotal(companyId, q, daysCharged, ctx).totalCents; } catch (e) { warnings.push(`Diferença da devolução antecipada não calculada: ${e.message}`); }
    add({ key: 'credito_antecipada', kind: 'credito', label: `Devolução antecipada (${daysContracted - daysCharged} diária(s) a menos)`, suggested_cents: null, reference_cents: diff,
      note: `Usou ${daysCharged} de ${daysContracted} diárias. ${diff != null ? `Diferença pelo preço congelado: ${brl(diff)}. ` : ''}Quanto devolver depende do contrato/política da empresa: informe o valor (0 = não devolve).` });
  }

  // ---------- km
  const pkg = String(q.km?.package ?? '');
  const perDay = KM_PACKAGES[pkg]?.perDay;
  const returned = uses.filter((u) => u.returned_at);
  const kmMissing = returned.some((u) => u.km_in == null || u.km_out == null);
  const kmDriven = returned.length && !kmMissing ? returned.reduce((s, u) => s + (u.km_in - u.km_out), 0) : null;
  const franchise = perDay != null ? perDay * Math.max(daysContracted, daysCharged) : null;
  const extraKmCents = q.km?.extraKmCents ?? cat.extra_km_cents ?? null;
  if (returned.length && kmMissing) warnings.push('Falta o km de saída ou de devolução em alguma saída da Frota: o km excedente não foi conferido.');
  if (kmDriven != null && franchise != null && kmDriven > franchise) {
    const ex = kmDriven - franchise;
    add({ key: 'km_excedente', label: `Km excedente (${ex} km além da franquia de ${franchise} km)`, qty: ex, unit_cents: extraKmCents, suggested_cents: extraKmCents != null ? ex * extraKmCents : null,
      note: extraKmCents == null ? 'Preço do km excedente não cadastrado (Tabela de preços › categoria): informe o valor.' : `Rodou ${kmDriven} km.` });
  }

  // ---------- combustível e avarias (vistorias da Frota)
  let missingEighths = 0; let fuelUnknown = false;
  for (const u of returned) {
    const s = inspection(u.id, 'saida'); const dv = inspection(u.id, 'devolucao');
    if (!s || !dv || s.fuel == null || dv.fuel == null) { fuelUnknown = true; } else if (dv.fuel < s.fuel) missingEighths += s.fuel - dv.fuel;
    if (s && dv) {
      const cmp = compare(s, dv);
      for (const c of (cmp?.changes || []).filter((x) => x.worse)) {
        add({ key: `avaria:${u.id}:${c.k}`, label: `Avaria: ${c.label} (${c.before} → ${c.after}) — ${u.plate}`, suggested_cents: null,
          note: `${c.note ? `Vistoria: ${c.note}. ` : ''}Informe o valor a cobrar (0 = não cobrar; franquia da proteção conforme o contrato).` });
      }
    }
  }
  if (returned.length && fuelUnknown) warnings.push('Alguma saída não tem vistoria de saída e de devolução com o nível de combustível: o combustível não foi conferido nela.');
  if (missingEighths > 0) {
    add({ key: 'combustivel', label: `Reabastecimento (faltou ${missingEighths}/8 de tanque)`, qty: missingEighths, unit_cents: rules.fuel_eighth_cents,
      suggested_cents: rules.fuel_eighth_cents != null ? rules.fuel_eighth_cents * missingEighths : null,
      note: rules.fuel_eighth_cents == null ? 'Valor por 1/8 de tanque não cadastrado (Locações › Regras): informe o valor.' : null });
  }

  // ---------- lavagem, entrega e avulsos
  if (input.lavagem === 'simples' || input.lavagem === 'especial') {
    const v = input.lavagem === 'especial' ? rules.wash_special_cents : rules.wash_cents;
    add({ key: 'lavagem', label: input.lavagem === 'especial' ? 'Lavagem especial / higienização' : 'Lavagem', qty: 1, unit_cents: v, suggested_cents: v,
      note: v == null ? 'Valor da lavagem não cadastrado (Locações › Regras): informe o valor.' : null });
  }
  if (r.delivery_fee_cents > 0) {
    add({ key: 'taxa_entrega', label: 'Taxa de entrega/retirada informada no pedido', qty: 1, unit_cents: r.delivery_fee_cents, suggested_cents: r.delivery_fee_cents,
      note: 'Fica fora da proposta aprovada. Se já foi cobrada, ponha 0 e justifique.' });
  }
  (Array.isArray(input.extras) ? input.extras : []).slice(0, 20).forEach((x, i) => {
    const label = txt(x?.label, 120);
    if (!label) return;
    const v = centsOrNull(x.amount_cents, label);
    add({ key: `avulso:${i}`, kind: x.kind === 'credito' ? 'credito' : 'cobranca', label, suggested_cents: v ?? null, manual: true });
  });

  // ---------- valores finais (o informado pela pessoa vale sobre o sugerido)
  const amounts = input.amounts && typeof input.amounts === 'object' ? input.amounts : {};
  for (const l of lines) {
    const o = Object.hasOwn(amounts, l.key) ? centsOrNull(amounts[l.key], l.label) : undefined;
    l.amount_cents = o !== undefined ? o : l.suggested_cents;
    l.changed = !l.manual && l.suggested_cents != null && l.amount_cents != null && l.amount_cents !== l.suggested_cents;
  }
  for (const fn of closingLineHooks) lines.push(...(fn(companyId, r, lines, amounts) || [])); // 169: taxa administrativa (desligada por padrão)
  const charges = lines.filter((l) => l.kind === 'cobranca').reduce((s, l) => s + (l.amount_cents || 0), 0);
  const credits = lines.filter((l) => l.kind === 'credito').reduce((s, l) => s + (l.amount_cents || 0), 0);
  const exts = db.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS s FROM rent_extensions WHERE reservation_id = ? AND status = 'aprovada'").get(r.id).s;
  // 102: trocas de categoria aprovadas (+ acréscimo, − crédito decidido) entram no contratado
  const changes = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rent_category_changes'").get()
    ? db.prepare("SELECT COALESCE(SUM(CASE WHEN kind = 'downgrade' THEN -agreed_cents ELSE agreed_cents END), 0) FROM rent_category_changes WHERE reservation_id = ? AND status = 'aprovada'").pluck().get(r.id) : 0;
  const contracted = (r.approved_total_cents ?? r.total_cents) + exts + changes;
  const paid = db.prepare(`SELECT COALESCE(SUM(amount_cents), 0) FROM payments WHERE request_id = ? AND status IN (${PAID.map(() => '?').join(',')})`).pluck().get(r.id, ...PAID);
  const k = activeContract(companyId, r.id);
  const existing = db.prepare("SELECT id, closed_at, net_cents FROM rent_closings WHERE reservation_id = ? AND status = 'fechado'").get(r.id) || null;
  // 168: faturas já emitidas desta locação (adiantamento/caução): informadas e abatidas do saldo — a fatura de
  // encerramento (🧾 Faturamento › A faturar › RAC) abate o mesmo valor, sem cobrança em dobro
  const invoiced = db.prepare("SELECT COALESCE(SUM(total_cents), 0) FROM invoices WHERE company_id = ? AND status <> 'cancelada' AND (reservation_id = ? OR (? IS NOT NULL AND contract_id = ?))").pluck().get(companyId, r.id, k?.id ?? null, k?.id ?? null);
  if (invoiced > 0) warnings.push(`Já há ${brl(invoiced)} faturado desta locação (adiantamento/caução ou faturas anteriores): o valor é abatido na fatura de encerramento.`);
  return {
    reservation: { id: r.id, code: r.code, status: r.status, customer_name: r.customer_name, start_at: r.start_at, end_at: r.end_at, category: cat.name || null },
    contract: k, existing, rules,
    returned_at: returnedAt, days_contracted: daysContracted, days_charged: daysCharged,
    km: { driven: kmDriven, franchise, package: q.km?.label || null, extra_km_cents: extraKmCents },
    fuel: { missing_eighths: missingEighths, scale: FUEL },
    uses: uses.map((u) => ({ id: u.id, plate: u.plate, kind: u.kind, start_date: u.start_date, returned_at: u.returned_at, km_out: u.km_out, km_in: u.km_in })),
    lines, charges_cents: charges, credits_cents: credits, net_cents: charges - credits,
    contracted_cents: contracted, extensions_cents: exts, changes_cents: changes, paid_cents: paid, invoiced_cents: invoiced, balance_cents: contracted + charges - credits - paid, balance_after_invoices_cents: contracted + charges - credits - paid - invoiced,
    missing: lines.filter((l) => l.amount_cents == null).map((l) => l.label), changed: lines.filter((l) => l.changed).map((l) => l.label),
    blocking, warnings,
  };
}

/** Confirma o fechamento (pessoa com locacoes.fechar) e lança a conta a receber em aberto. */
export function confirmClosing(companyId, actor, reservationId, input = {}) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('O fechamento da locação é feito por um funcionário (o Lion nunca fecha).');
  requirePerm(actor, 'locacoes.fechar', 'Você não tem permissão para fechar locações.');
  const p = previewClosing(companyId, reservationId, input);
  if (p.existing) throw fail('JA_FECHADA', 'Esta locação já foi fechada. Cancele o fechamento para refazer.', 409);
  if (p.blocking.length) throw fail('NAO_PODE_FECHAR', p.blocking.join(' '), 409);
  if (p.missing.length) throw Object.assign(fail('VALOR_PENDENTE', `Informe o valor de: ${p.missing.join('; ')}`), { missing: p.missing });
  const just = txt(input.justification, 1000);
  if (p.changed.length && (!just || just.length < 5)) throw fail('JUSTIFICATIVA_OBRIGATORIA', `Você mudou valores sugeridos (${p.changed.join('; ')}): escreva a justificativa`);
  // 191 (P-184d): linha de avaria com valor é recusada quando a vistoria daquela saída já tem rascunho ou cobrança de avaria
  for (const useId of new Set(p.lines.filter((l) => /^avaria:\d+:/.test(l.key || '') && l.amount_cents > 0).map((l) => Number(l.key.split(':')[1])))) travarAvariaNoFechamento(companyId, useId, 'feche a locação com o valor 0 nas linhas de avaria');
  for (const fn of confirmClosingHooks) fn(companyId, actor, p); // 169: desconto máximo por grupo (sem limite cadastrado = como sempre)
  const due = input.due_date ? String(input.due_date).slice(0, 10) : todayIso();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw fail('DATA_INVALIDA', 'Vencimento inválido');
  const r = resv.getRequest(companyId, reservationId);
  const doc = customerDoc(companyId, r);
  if (p.net_cents > 0 && !doc) throw fail('DOC_OBRIGATORIO', 'O pedido não tem CPF/CNPJ do cliente: ligue o pedido ao cadastro do CRM antes de fechar com cobrança');
  const linesJson = JSON.stringify(p.lines.map(({ key, kind, label, qty, unit_cents, suggested_cents, amount_cents, note, reference_cents }) => ({ key, kind, label, qty, unit_cents, suggested_cents, amount_cents, note, reference_cents })));
  const sha = crypto.createHash('sha256').update(linesJson).digest('hex');
  const t = now();
  const usosComAvaria = [...new Set(p.lines.filter((l) => /^avaria:\d+:/.test(l.key || '') && l.amount_cents > 0).map((l) => Number(l.key.split(':')[1])))];
  const id = db.transaction(() => {
    // 195 (P-191a): consultas refeitas dentro da gravação (trava de escrita) — duas confirmações simultâneas não passam as duas
    if (db.prepare("SELECT 1 FROM rent_closings WHERE company_id = ? AND reservation_id = ? AND status = 'fechado'").get(companyId, r.id)) throw fail('JA_FECHADA', 'Esta locação já foi fechada. Cancele o fechamento para refazer.', 409);
    for (const useId of usosComAvaria) travarAvariaNoFechamento(companyId, useId, 'feche a locação com o valor 0 nas linhas de avaria');
    const cid = Number(db.prepare(`INSERT INTO rent_closings (company_id, reservation_id, contract_id, returned_at, days_contracted, days_charged, km_driven, franchise_km, lines_json,
        charges_cents, credits_cents, net_cents, contracted_cents, paid_cents, justification, sha256, due_date, closed_by, closed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(companyId, r.id, p.contract?.id || null, p.returned_at, p.days_contracted, p.days_charged, p.km.driven, p.km.franchise,
      linesJson, p.charges_cents, p.credits_cents, p.net_cents, p.contracted_cents, p.paid_cents, just, sha, due, actor.user.id, t).lastInsertRowid);
    let finId = null;
    if (p.net_cents > 0) {
      const desc = `Fechamento da locação ${r.code}${p.contract ? ` (contrato ${p.contract.number})` : ''}`;
      const notes = p.lines.filter((l) => l.amount_cents).map((l) => `${l.kind === 'credito' ? '(−) ' : ''}${l.label}: ${brl(l.amount_cents)}`).join('\n');
      const fe = createEntry(companyId, actor, { audience: 'cliente', doc, name: r.customer_name, description: desc, ref: p.contract?.number || r.code, amount: p.net_cents / 100,
        due_date: due, plate: plateOf(companyId, r.id), notes, source: 'rent_fechamento', source_ref: `fech:${cid}` });
      finId = fe.id;
      db.prepare('UPDATE rent_closings SET fin_entry_id = ? WHERE id = ?').run(finId, cid);
    }
    const summary = `Devolução ${fmt(p.returned_at)}; ${p.days_charged} diária(s) cobradas de ${p.days_contracted}; cobranças ${brl(p.charges_cents)}, créditos ${brl(p.credits_cents)}${finId ? `; conta a receber em aberto no Financeiro` : ''}${p.net_cents < 0 ? `; crédito de ${brl(-p.net_cents)} ao cliente a acertar pelo Financeiro` : ''}`;
    resvEvent(r, actor, 'locacao_fechada', `${summary}${just ? ` — ${just}` : ''}`);
    if (p.contract) {
      db.prepare("INSERT INTO contract_events (contract_id, actor_type, actor_id, actor_name, action, detail, at) VALUES (?, 'user', ?, ?, 'locacao_fechada', ?, ?)")
        .run(p.contract.id, String(actor.user.id), actor.user.name || null, summary.slice(0, 500), t);
    }
    audit(companyId, { type: 'user', id: actor.user.id }, 'locacao.fechamento', 'rent_closing', cid, { reserva: r.code, net_cents: p.net_cents, fin_entry: finId, sha256: sha });
    return cid;
  }).immediate();
  return closingDetail(companyId, id);
}

export function closingDetail(companyId, id) {
  const c = db.prepare(`SELECT c.*, r.code AS reservation_code, r.customer_name, u.name AS closed_by_name, f.status AS fin_status FROM rent_closings c
      JOIN reservation_requests r ON r.id = c.reservation_id LEFT JOIN users u ON u.id = c.closed_by LEFT JOIN fin_entries f ON f.id = c.fin_entry_id
      WHERE c.id = ? AND c.company_id = ?`).get(Number(id), companyId);
  if (!c) throw fail('NAO_ENCONTRADO', 'Fechamento não encontrado', 404);
  return { ...c, lines: parse(c.lines_json), lines_json: undefined,
    intact: crypto.createHash('sha256').update(c.lines_json).digest('hex') === c.sha256 };
}

export function listClosings(companyId, { status = '', scope = null } = {}) {
  return comTeto(`SELECT c.id, c.reservation_id, c.status, c.returned_at, c.days_contracted, c.days_charged, c.charges_cents, c.credits_cents, c.net_cents, c.fin_entry_id, c.closed_at,
      r.code AS reservation_code, r.customer_name, u.name AS closed_by_name, f.status AS fin_status FROM rent_closings c
      JOIN reservation_requests r ON r.id = c.reservation_id LEFT JOIN users u ON u.id = c.closed_by LEFT JOIN fin_entries f ON f.id = c.fin_entry_id
      WHERE c.company_id = ? AND (? = '' OR c.status = ?)${reservationScopeSql(scope, 'r')} ORDER BY c.closed_at DESC`, [companyId, status, status], 300);
}

/** Pedidos com carro já devolvido e sem fechamento (fila "A fechar"). */
export function toClose(companyId, { scope = null } = {}) {
  return comTeto(`SELECT r.id, r.code, r.customer_name, r.start_at, r.end_at, r.status,
      (SELECT MAX(u.returned_at) FROM fleet_uses u WHERE u.reservation_id = r.id AND u.kind IN ('locacao','substituto')) AS returned_day,
      (SELECT v.plate FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id WHERE u.reservation_id = r.id AND u.kind IN ('locacao','substituto') ORDER BY u.id DESC LIMIT 1) AS plate
    FROM reservation_requests r
    WHERE r.company_id = ? AND r.status IN ('aprovada','aguardando_pagamento','confirmada')
      AND EXISTS (SELECT 1 FROM fleet_uses u WHERE u.reservation_id = r.id AND u.kind IN ('locacao','substituto'))
      AND NOT EXISTS (SELECT 1 FROM fleet_uses u WHERE u.reservation_id = r.id AND u.kind IN ('locacao','substituto') AND u.returned_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM rent_closings c WHERE c.reservation_id = r.id AND c.status = 'fechado')${reservationScopeSql(scope, 'r')}
    ORDER BY r.end_at`, [companyId], 300);
}

/** Cancela o fechamento (para refazer). A conta a receber em aberto é cancelada; se já foi paga, não cancela. */
export function cancelClosing(companyId, actor, id, reason) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente um funcionário cancela o fechamento.');
  requirePerm(actor, 'locacoes.fechar', 'Você não tem permissão para cancelar fechamentos.');
  const c = db.prepare('SELECT * FROM rent_closings WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!c) throw fail('NAO_ENCONTRADO', 'Fechamento não encontrado', 404);
  if (c.status !== 'fechado') throw fail('JA_CANCELADO', 'Este fechamento já foi cancelado');
  const why = txt(reason, 500);
  if (!why || why.length < 5) throw fail('JUSTIFICATIVA_OBRIGATORIA', 'Escreva o motivo do cancelamento');
  const fe = c.fin_entry_id ? db.prepare('SELECT id, status FROM fin_entries WHERE id = ? AND company_id = ?').get(c.fin_entry_id, companyId) : null;
  // 168: fechamento já faturado (fatura de encerramento do RAC ativa) não se reabre: cancele a fatura antes
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'billing_origin_locks'").get()
    && db.prepare("SELECT 1 FROM billing_origin_locks WHERE company_id = ? AND origin_type = 'rac' AND origin_id = ? AND status = 'ativa'").get(companyId, c.reservation_id)) {
    throw fail('JA_FATURADO', 'Esta locação já foi faturada (ou está em rascunho de fatura): cancele a fatura/descarte o rascunho no 🧾 Faturamento antes de reabrir o fechamento', 409);
  }
  if (fe?.status === 'pago') throw fail('JA_PAGO', 'A cobrança deste fechamento já foi paga: trate o estorno no Financeiro antes de cancelar', 409);
  const t = now();
  db.transaction(() => {
    db.prepare("UPDATE rent_closings SET status = 'cancelado', cancelled_by = ?, cancelled_at = ?, cancel_reason = ? WHERE id = ?").run(actor.user.id, t, why, c.id);
    if (fe && fe.status === 'aberto') {
      db.prepare("UPDATE fin_entries SET status = 'cancelado', updated_at = ? WHERE id = ?").run(t, fe.id);
      audit(companyId, { type: 'user', id: actor.user.id }, 'financeiro.alterado', 'fin_entry', fe.id, { status: 'cancelado', motivo: 'fechamento da locação cancelado' });
    }
    resvEvent(resv.getRequest(companyId, c.reservation_id), actor, 'locacao_fechamento_cancelado', why);
    audit(companyId, { type: 'user', id: actor.user.id }, 'locacao.fechamento_cancelado', 'rent_closing', c.id, { motivo: why });
  })();
  return closingDetail(companyId, c.id);
}
