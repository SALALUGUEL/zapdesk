// ---------------------------------------------------------------------------
// SAL RENT — troca de categoria (upgrade/downgrade) num pedido aprovado/confirmado ou numa
// locação em andamento (migração 102). Documentação: docs/LOCACOES.md (seção "Troca de categoria").
//
//  - Pedida por funcionário (reservas.criar); DECIDIDA por quem aprova reservas (nunca o Lion).
//  - Valor: diferença entre o total do período inteiro com o veículo novo e o total com os preços
//    CONGELADOS da proposta aprovada (mesmo pacote de km, proteção e adicionais por dia, mesmo desconto
//    progressivo), proporcional às diárias que faltam a partir da troca. O veículo novo usa a Tabela de
//    preços do momento do pedido de troca, que fica congelada no registro (calc_json).
//  - Valor positivo = upgrade (acréscimo); negativo = downgrade (redução). Quem decide escolhe o valor
//    final (0 = cortesia / não devolve) com justificativa. Nada é cobrado nem devolvido sozinho:
//    cobrança em aberto no Financeiro é opcional (financeiro.editar); crédito fica para o Financeiro acertar.
//  - Sem vaga na categoria nova no período restante: só com "overbooking consciente" + justificativa.
//  - Aditivo "Troca de veículo" opcional (contratos.emitir, contrato aceito/assinado).
//  - Aprovada, o pedido passa a ocupar a categoria nova (category_id/model_id). A proposta aprovada
//    (quote_json, hash, contrato) não muda: a troca é um registro próprio, somado no fechamento.
//    O carro físico é trocado na Frota (devolução + nova saída), como sempre.
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { comTeto, levarTeto } from '../core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { reservationScopeSql } from '../core/escopo.js'; // 221: escopo de unidade na consulta (antes do corte)
import { migration } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { requirePerm, can, PermissionError } from '../core/permissions.js';
import { countDays } from '../lion/pricing.js';
import { quoteFromCatalog } from '../lion/catalog.js';
import * as resv from '../lion/reservations.js';
import { createEntry } from '../financeiro.js';
import { issueAmendment } from '../contracts/aditivos.js';
import { fail, now, parse, isoDay, fmt, brl, frozenTotal, effectiveQuote, resvEvent, customerDoc, plateOf, activeContract, EXT_OK, parseTs } from './locacoes.js';

migration('102_rent_troca', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS rent_category_changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    reservation_id INTEGER NOT NULL,
    contract_id INTEGER,
    from_category_id INTEGER NOT NULL, from_model_id INTEGER NOT NULL,
    to_category_id INTEGER NOT NULL, to_model_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                           -- upgrade | downgrade | mesmo_valor (pela diferença de valor)
    effective_at INTEGER NOT NULL, end_at_ref INTEGER NOT NULL,
    total_days INTEGER NOT NULL, remaining_days INTEGER NOT NULL,
    old_total_cents INTEGER NOT NULL, new_total_cents INTEGER NOT NULL,
    diff_cents INTEGER NOT NULL,                  -- calculado (+ acréscimo, − redução), período restante
    agreed_cents INTEGER,                         -- decidido pela pessoa (sempre ≥ 0; o sinal vem de kind)
    calc_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pendente',      -- pendente | aprovada | rejeitada | cancelada
    reason TEXT,
    overbooking INTEGER NOT NULL DEFAULT 0, overbooking_reason TEXT,
    requested_by INTEGER, requested_at INTEGER NOT NULL,
    decided_by INTEGER, decided_at INTEGER, decision_note TEXT,
    amendment_id INTEGER, fin_entry_id INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_rent_cat_changes ON rent_category_changes(company_id, reservation_id, status);`);
});

export const CHANGE_STATUS = { pendente: 'Aguardando decisão', aprovada: 'Aprovada', rejeitada: 'Rejeitada', cancelada: 'Cancelada' };
export const CHANGE_KIND = { upgrade: 'Upgrade (acréscimo)', downgrade: 'Downgrade (redução)', mesmo_valor: 'Mesmo valor' };
const txt = (v, max = 500) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 'true' || v === 1 || v === '1';
function userOnly(actor, msg) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError(msg || 'Somente um funcionário pode fazer isso (o Lion não).');
}
const hasClosing = (rid) => !!db.prepare("SELECT 1 FROM rent_closings WHERE reservation_id = ? AND status = 'fechado'").get(rid);
const modelLabel = (m) => [m.brand, m.model, m.year].filter(Boolean).join(' ');
const catName = (companyId, id) => db.prepare('SELECT name FROM vehicle_categories WHERE id = ? AND company_id = ?').pluck().get(id, companyId) || '?';

/** Calcula a troca (não grava). */
export function changeCalc(companyId, r, toModelId, effectiveRaw) {
  if (!EXT_OK.includes(r.status)) throw fail('RESERVA_NAO_ATIVA', 'Só dá para trocar a categoria de pedido aprovado ou confirmado');
  if (hasClosing(r.id)) throw fail('LOCACAO_FECHADA', 'Esta locação já foi fechada');
  const to = db.prepare('SELECT * FROM vehicle_models WHERE id = ? AND company_id = ? AND active = 1').get(Number(toModelId), companyId);
  if (!to) throw fail('VEICULO_INVALIDO', 'Escolha um veículo ativo da Tabela de preços');
  if (to.category_id === r.category_id) throw fail('MESMA_CATEGORIA', 'O veículo escolhido é da mesma categoria: a troca de carro da mesma categoria é feita na Frota');
  const from = db.prepare('SELECT * FROM vehicle_models WHERE id = ? AND company_id = ?').get(r.model_id, companyId) || {};
  const t = now();
  let eff = parseTs(effectiveRaw, 'Data da troca') ?? Math.max(t, r.start_at);
  if (eff < r.start_at) eff = r.start_at;
  if (eff >= r.end_at) throw fail('DATA_INVALIDA', 'A troca precisa ser antes da devolução prevista');
  const q = effectiveQuote(r); // proposta aprovada ou, se já houve troca aprovada, os preços congelados nela
  const input = parse(r.input_json);
  const totalDays = countDays(r.start_at * 1000, r.end_at * 1000);
  const remaining = Math.min(totalDays, countDays(eff * 1000, r.end_at * 1000));
  let nq;
  try {
    nq = quoteFromCatalog(companyId, { ...input, model_id: to.id, start_at: r.start_at, end_at: r.end_at, days: null });
  } catch (e) { throw fail(e.code || 'PRECO_INDISPONIVEL', `Veículo novo sem preço completo na Tabela: ${e.message}`); }
  // 183: reserva aprovada não ganha nem perde acréscimo de calendário na troca — o veículo novo usa, dia a dia, os mesmos
  // percentuais CONGELADOS na proposta (ou nenhum, se a proposta não tinha), e não a regra de calendário de agora.
  {
    const { calendar: _agora, ...rental } = nq.rental || {};
    const cong = q.rental?.calendar;
    nq = { ...nq, rental: { ...rental, ...(cong && Array.isArray(cong.dayPctBp) ? { calendar: { dayPctBp: cong.dayPctBp, dias: cong.dias || [] } } : {}) } };
  }
  // 115: com a opção de temporada ligada, os dois lados usam a temporada (proposta: % congelado; veículo novo: o da cotação de agora)
  const a = frozenTotal(companyId, q, totalDays, { startAt: r.start_at, categoryId: r.category_id });
  const b = frozenTotal(companyId, nq, totalDays, { startAt: r.start_at, categoryId: to.category_id });
  const diff = Math.round(((b.totalCents - a.totalCents) * remaining) / totalDays);
  const kind = diff > 0 ? 'upgrade' : diff < 0 ? 'downgrade' : 'mesmo_valor';
  const av = resv.availability(companyId, { categoryId: to.category_id, startAt: eff, endAt: r.end_at });
  return {
    reservation: { id: r.id, code: r.code, start_at: r.start_at, end_at: r.end_at, status: r.status },
    from: { category_id: r.category_id, category: catName(companyId, r.category_id), model_id: r.model_id, model: modelLabel(from) },
    to: { category_id: to.category_id, category: catName(companyId, to.category_id), model_id: to.id, model: modelLabel(to) },
    effective_at: eff, total_days: totalDays, remaining_days: remaining,
    old_total_cents: a.totalCents, new_total_cents: b.totalCents, diff_cents: diff, kind, kind_label: CHANGE_KIND[kind],
    detail: {
      old_daily_cents: q.rental?.dailyCents ?? null, new_daily_cents: nq.rental?.dailyCents ?? null,
      old_km_per_day_cents: q.km?.perDayCents ?? null, new_km_per_day_cents: nq.km?.perDayCents ?? null, km_label: q.km?.label || null,
      old_protection_cents: a.protectionCents, new_protection_cents: b.protectionCents, discount_pct: a.discountPct,
      ...(a.season || b.season ? { old_season_cents: a.season?.cents || 0, new_season_cents: b.season?.cents || 0 } : {}), // 115: só com temporada aplicada
      new_quote: { rental: nq.rental, km: nq.km, protection: nq.protection, fees: (nq.fees || []).filter((f) => f.perDay), days: nq.days }, // preços do veículo novo congelados aqui
    },
    availability: av,
  };
}

function row(companyId, id) {
  const c = db.prepare('SELECT * FROM rent_category_changes WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!c) throw fail('NAO_ENCONTRADO', 'Troca de categoria não encontrada', 404);
  return c;
}
const uname = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) : null);
const view = (c) => c && ({ ...c, calc: parse(c.calc_json), calc_json: undefined, status_label: CHANGE_STATUS[c.status], kind_label: CHANGE_KIND[c.kind],
  from_category: catName(c.company_id, c.from_category_id), to_category: catName(c.company_id, c.to_category_id),
  requested_by_name: uname(c.requested_by), decided_by_name: uname(c.decided_by) });

export function listChanges(companyId, { reservationId = null, status = '', scope = null } = {}) {
  const rows = comTeto(`SELECT c.*, r.code AS reservation_code, r.customer_name FROM rent_category_changes c JOIN reservation_requests r ON r.id = c.reservation_id
      WHERE c.company_id = ? AND (? IS NULL OR c.reservation_id = ?) AND (? = '' OR c.status = ?)${reservationScopeSql(scope, 'r')} ORDER BY c.id DESC`, [companyId, reservationId, reservationId, status, status], 300);
  return levarTeto(rows, rows.map((c) => ({ ...view(c), reservation_code: c.reservation_code, customer_name: c.customer_name })));
}

/** Simula (sem gravar) ou pede a troca. Funcionário com reservas.criar. */
export function requestChange(companyId, actor, reservationId, b = {}, { simulate = false } = {}) {
  userOnly(actor, 'A troca de categoria é pedida por um funcionário (o Lion encaminha para a equipe).');
  requirePerm(actor, 'reservas.criar');
  const r = resv.getRequest(companyId, reservationId);
  if (!simulate && db.prepare("SELECT 1 FROM rent_category_changes WHERE reservation_id = ? AND status = 'pendente'").get(r.id)) {
    throw fail('TROCA_PENDENTE', 'Já existe uma troca de categoria aguardando decisão para este pedido', 409);
  }
  const calc = changeCalc(companyId, r, b.model_id, b.effective_at);
  if (simulate) return calc;
  const reason = txt(b.reason, 500);
  const k = activeContract(companyId, r.id);
  const { availability, ...stored } = calc;
  const id = Number(db.prepare(`INSERT INTO rent_category_changes (company_id, reservation_id, contract_id, from_category_id, from_model_id, to_category_id, to_model_id, kind,
      effective_at, end_at_ref, total_days, remaining_days, old_total_cents, new_total_cents, diff_cents, calc_json, reason, requested_by, requested_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(companyId, r.id, k?.id || null, r.category_id, r.model_id, calc.to.category_id, calc.to.model_id, calc.kind,
    calc.effective_at, r.end_at, calc.total_days, calc.remaining_days, calc.old_total_cents, calc.new_total_cents, calc.diff_cents, JSON.stringify(stored), reason, actor.user.id, now()).lastInsertRowid);
  resvEvent(r, actor, 'troca_categoria_pedida', `${calc.from.category} → ${calc.to.category} (${calc.to.model}) a partir de ${fmt(calc.effective_at)}: ${calc.kind_label}, ${brl(Math.abs(calc.diff_cents))}${reason ? ` — ${reason}` : ''}`);
  return { ...view(row(companyId, id)), availability };
}

/**
 * Decisão HUMANA (reservas.aprovar). b = { decision: 'aprovar'|'rejeitar', justification, amount_cents?,
 * overbooking?, overbooking_reason?, issue_amendment?, generate_charge? }.
 */
export function decideChange(companyId, actor, id, b = {}) {
  userOnly(actor, 'Somente um funcionário decide a troca de categoria.');
  requirePerm(actor, 'reservas.aprovar', 'Você não tem permissão para aprovar trocas de categoria.');
  const c = row(companyId, id);
  if (c.status !== 'pendente') throw fail('STATUS_INVALIDO', `Esta troca está "${CHANGE_STATUS[c.status]}"`);
  const decision = b.decision === 'aprovar' ? 'aprovar' : b.decision === 'rejeitar' ? 'rejeitar' : null;
  if (!decision) throw fail('DECISAO_INVALIDA', 'Escolha aprovar ou rejeitar');
  const note = txt(b.justification, 500);
  if (!note || note.length < 3) throw fail('JUSTIFICATIVA_OBRIGATORIA', 'Escreva a justificativa da decisão');
  const r = resv.getRequest(companyId, c.reservation_id);
  if (decision === 'rejeitar') {
    db.prepare("UPDATE rent_category_changes SET status = 'rejeitada', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?").run(actor.user.id, now(), note, c.id);
    resvEvent(r, actor, 'troca_categoria_rejeitada', note);
    return view(row(companyId, c.id));
  }
  if (!EXT_OK.includes(r.status)) throw fail('RESERVA_NAO_ATIVA', 'O pedido não está mais aprovado/confirmado');
  if (hasClosing(r.id)) throw fail('LOCACAO_FECHADA', 'Esta locação já foi fechada');
  if (r.end_at !== c.end_at_ref || r.category_id !== c.from_category_id) throw fail('PEDIDO_MUDOU', 'O pedido mudou depois deste pedido de troca (devolução ou categoria). Cancele e peça de novo.', 409);
  if (!db.prepare('SELECT 1 FROM vehicle_models WHERE id = ? AND company_id = ? AND active = 1').get(c.to_model_id, companyId)) throw fail('VEICULO_INVALIDO', 'O veículo novo não está mais ativo na Tabela de preços');
  const av = resv.availability(companyId, { categoryId: c.to_category_id, startAt: c.effective_at, endAt: r.end_at });
  const overbook = !av.ok;
  const obReason = txt(b.overbooking_reason, 500);
  if (overbook && !truthy(b.overbooking)) {
    throw Object.assign(fail('SEM_DISPONIBILIDADE', `Não há carro livre da categoria nova no período (${av.occupied} reservado(s), ${av.blocked} bloqueado(s) de ${av.capacity}). Para aprovar assim mesmo, marque "overbooking consciente" com a justificativa.`, 409), { availability: av });
  }
  if (overbook && (!obReason || obReason.length < 10)) throw fail('JUSTIFICATIVA_OBRIGATORIA', 'Overbooking: explique como a vaga será resolvida (mínimo 10 letras)');
  const calcAbs = Math.abs(c.diff_cents);
  let agreed = calcAbs;
  if (b.amount_cents !== undefined && b.amount_cents !== null && b.amount_cents !== '') {
    agreed = Number(b.amount_cents);
    if (!Number.isInteger(agreed) || agreed < 0 || agreed > 100_000_000) throw fail('VALOR_INVALIDO', 'Valor decidido inválido (centavos, 0 ou mais)');
  }
  if (agreed !== calcAbs && note.length < 10) throw fail('JUSTIFICATIVA_OBRIGATORIA', `Você mudou o valor calculado (${brl(calcAbs)} → ${brl(agreed)}): explique na justificativa (mínimo 10 letras)`);
  const signed = c.kind === 'downgrade' ? -agreed : agreed;
  const wantAmend = truthy(b.issue_amendment);
  const wantCharge = truthy(b.generate_charge);
  const k = activeContract(companyId, r.id);
  if (wantAmend) {
    requirePerm(actor, 'contratos.emitir', 'Você não tem permissão para emitir o aditivo de troca de veículo.');
    if (!k || !['aceito', 'assinado'].includes(k.status)) throw fail('CONTRATO_NAO_VIGENTE', 'O aditivo só pode ser emitido para contrato aceito ou assinado');
  }
  if (wantCharge) {
    requirePerm(actor, 'financeiro.editar', 'Você não tem permissão para lançar a cobrança no Financeiro.');
    if (c.kind !== 'upgrade' || agreed <= 0) throw fail('SEM_COBRANCA', 'Só há cobrança em upgrade com valor maior que zero');
  }
  const calc = parse(c.calc_json);
  const t = now();
  return db.transaction(() => {
    db.prepare('UPDATE reservation_requests SET category_id = ?, model_id = ?, updated_at = ? WHERE id = ? AND company_id = ?').run(c.to_category_id, c.to_model_id, t, r.id, companyId);
    let amendmentId = null; let finId = null;
    if (wantAmend) {
      const a = issueAmendment(companyId, actor, k.id, {
        type: 'troca_veiculo', effective_date: isoDay(c.effective_at),
        description: `Fica alterada a categoria do veículo locado: de ${calc.from?.category} (${calc.from?.model || 'veículo da proposta'}) para ${calc.to?.category} (${calc.to?.model}), a partir de ${fmt(c.effective_at)} até a devolução prevista em ${fmt(r.end_at)}.`
          + ` ${signed > 0 ? `Acréscimo de ${brl(signed)}` : signed < 0 ? `Redução de ${brl(-signed)}` : 'Sem alteração de valor'} pelo período restante (${c.remaining_days} de ${c.total_days} diárias), mantidas as demais condições do contrato.`,
        value_delta_cents: signed || null,
      });
      amendmentId = a.id;
    }
    if (wantCharge) {
      const doc = customerDoc(companyId, r);
      if (!doc) throw fail('DOC_OBRIGATORIO', 'O pedido não tem CPF/CNPJ do cliente para lançar a cobrança');
      const fe = createEntry(companyId, actor, { audience: 'cliente', doc, name: r.customer_name, description: `Troca de categoria da locação ${r.code} (${calc.from?.category} → ${calc.to?.category})`,
        ref: k?.number || r.code, amount: agreed / 100, due_date: isoDay(t), plate: plateOf(companyId, r.id), source: 'rent_troca', source_ref: `troca:${c.id}` });
      finId = fe.id;
    }
    db.prepare(`UPDATE rent_category_changes SET status = 'aprovada', decided_by = ?, decided_at = ?, decision_note = ?, agreed_cents = ?, overbooking = ?, overbooking_reason = ?,
        amendment_id = ?, fin_entry_id = ?, contract_id = COALESCE(contract_id, ?) WHERE id = ?`)
      .run(actor.user.id, t, note, agreed, overbook ? 1 : 0, overbook ? obReason : null, amendmentId, finId, k?.id || null, c.id);
    const open = db.prepare("SELECT 1 FROM fleet_uses WHERE company_id = ? AND reservation_id = ? AND returned_at IS NULL AND kind IN ('locacao','substituto')").get(companyId, r.id);
    resvEvent(resv.getRequest(companyId, r.id), actor, 'troca_categoria_aprovada',
      `${calc.from?.category} → ${calc.to?.category} a partir de ${fmt(c.effective_at)}; ${signed > 0 ? `acréscimo ${brl(signed)}` : signed < 0 ? `crédito de ${brl(-signed)} ao cliente a acertar pelo Financeiro` : 'sem diferença'}${agreed !== calcAbs ? ` (calculado ${brl(calcAbs)})` : ''}${overbook ? ` — OVERBOOKING: ${obReason}` : ''}${open ? ' — registre a troca do carro na Frota' : ''} — ${note}`);
    audit(companyId, { type: 'user', id: actor.user.id }, 'locacao.troca_categoria', 'rent_category_change', c.id, { reserva: r.code, de: c.from_category_id, para: c.to_category_id, valor_cents: signed, aditivo: amendmentId, fin_entry: finId });
    return { ...view(row(companyId, c.id)), car_out: !!open };
  })();
}

export function cancelChange(companyId, actor, id, reason) {
  userOnly(actor);
  requirePerm(actor, 'reservas.criar');
  const c = row(companyId, id);
  if (c.status !== 'pendente') throw fail('STATUS_INVALIDO', 'Só troca pendente pode ser cancelada');
  if (c.requested_by !== actor.user.id && !can(actor, 'reservas.aprovar')) throw new PermissionError('Só quem pediu ou quem aprova reservas pode cancelar.');
  const why = txt(reason, 300);
  if (!why || why.length < 3) throw fail('JUSTIFICATIVA_OBRIGATORIA', 'Escreva o motivo do cancelamento');
  db.prepare("UPDATE rent_category_changes SET status = 'cancelada', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?").run(actor.user.id, now(), why, c.id);
  resvEvent(resv.getRequest(companyId, c.reservation_id), actor, 'troca_categoria_cancelada', why);
  return view(row(companyId, c.id));
}
