// ---------------------------------------------------------------------------
// Marketing — benefícios na fatura e origem no pedido (migração 109_mkt_beneficios).
//
//  BENEFÍCIO NA FATURA (mkt_benefit_launches): quem EMITE a fatura (faturamento.emitir, só pessoas) pode escolher um
//  benefício JÁ APROVADO do cliente e ele entra como desconto da fatura (e da cobrança do Financeiro, que nasce com o
//  total já descontado). Nada é lançado sozinho: sem a escolha de quem emite, a fatura sai como sempre.
//    - Benefícios que podem ser lançados:
//        * uso de cupom "aplicado" (aprovado pelas alçadas em 📣 Marketing › Cupons, tipo "desconto") com o valor
//          aprovado (discount_cents). Uso sem valor aprovado (registrado sem o valor base) não pode: a alçada não
//          aprovou um valor;
//        * indicação com "benefício aprovado" (alçadas, tipo "indicacao"), do cliente INDICADOR. Benefício em R$:
//          o valor aprovado. Em %: o percentual sobre o subtotal da fatura (a alçada de 098 trata % como R$ 0, como
//          está documentado lá). Benefício "texto" (outro tipo) não é desconto e não aparece aqui.
//    - Respeita a alçada: nunca lança mais do que o valor aprovado; o desconto não pode zerar a fatura.
//    - Sem duplicar: um benefício só fica lançado em UMA fatura (índice único por benefício enquanto "lançado").
//      Lançou → a indicação vira "benefício concedido" com a fatura como evidência. Cancelou a fatura → o benefício
//      volta a ficar disponível (lançamento "liberado", indicação volta a "benefício aprovado"). Nada é apagado.
//    - Só o cliente da fatura (pelo CPF/CNPJ do cadastro) pode usar o benefício dele.
//  ORIGEM E CUPOM NO PEDIDO: GET /api/marketing/pedidos/:id/marketing — a origem do pedido (do pedido, senão da
//  conversa, senão do cliente) e os cupons registrados nele, para o cartão "🎯 Origem e cupom" do detalhe do pedido.
//  Quem vê: reservas.ver ou Marketing (ver/gerenciar). Só leitura.
//  BENEFÍCIO NA COBRANÇA AVULSA DO FINANCEIRO (114_mkt_beneficio_cobranca): para cobrança a receber criada direto no
//  Financeiro (sem fatura), quem tem financeiro.editar (só pessoas) escolhe um benefício aprovado do cliente da cobrança
//  e o valor em aberto diminui. Mesmas regras: nunca acima do aprovado (em %, sobre o valor da cobrança), não zera a
//  cobrança, um benefício só fica lançado em UMA fatura OU cobrança (mesmo índice único; invoice_id = 0 e
//  fin_entry_id = a cobrança), uma cobrança recebe no máximo um benefício. Cobrança cancelada (fora de acordo de dívida)
//  → o benefício volta a ficar disponível e o valor original volta. "Desfazer" (cobrança em aberto) faz o mesmo.
//  Cobrança da fatura (source faturamento) não: o benefício vai na fatura. Com Pix/link já gravado: tire antes
//  (o valor vai mudar). Mexer no valor da cobrança com benefício lançado é recusado (desfaça antes).
//  Cobrança cancelada por ACORDO de dívida (cobranca.js) mantém o benefício: o acordo foi feito sobre o valor já
//  descontado; se o acordo for cancelado, a cobrança reabre com o desconto e o benefício continua lançado nela.
//  O LION NÃO FAZ NADA DAQUI (faturamento.emitir, financeiro.editar e as aprovações são HUMAN_ONLY). audit() em lançar/liberar.
// Documentação: docs/MARKETING.md (seções "Benefício na fatura" e "Benefício na cobrança avulsa") e docs/FATURAMENTO.md.
// ---------------------------------------------------------------------------
import express from 'express';
import { reservationGuard } from './core/escopo.js'; // 138
import { comTeto, levarTeto, comLista } from './core/lista-teto.js'; // 222 (P-221a)
import { db } from './db.js';
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf, companySetting } from './core/tenancy.js';
import { ValidationError } from './core/validate.js';
import { PermissionError, can } from './core/permissions.js';
import { setBenefitHook } from './faturamento.js';
import { reservationOrigin, couponUsesOf } from './marketing.js';
import { getEntry, addEntryHook, entryInScope, entryScope } from './financeiro.js';
import './marketing-crescimento.js'; // 098 (mkt_referrals) antes da 109

migration('109_mkt_beneficios', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS mkt_benefit_launches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                          -- cupom (mkt_coupon_uses) | indicacao (mkt_referrals)
    ref_id INTEGER NOT NULL,
    customer_id INTEGER,
    invoice_id INTEGER NOT NULL,
    invoice_number INTEGER,
    discount_cents INTEGER NOT NULL,             -- desconto lançado na fatura
    approved_cents INTEGER,                      -- valor aprovado pela alçada (teto); NULL = percentual
    label TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'lancado',      -- lancado | liberado (fatura cancelada)
    created_by INTEGER, created_at INTEGER NOT NULL,
    released_by INTEGER, released_at INTEGER, released_reason TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_mkt_benefit_active ON mkt_benefit_launches(company_id, kind, ref_id) WHERE status = 'lancado';
  CREATE INDEX IF NOT EXISTS idx_mkt_benefit_invoice ON mkt_benefit_launches(invoice_id);
  CREATE INDEX IF NOT EXISTS idx_mkt_benefit_customer ON mkt_benefit_launches(company_id, customer_id);`);
});

// 114: benefício na cobrança avulsa do Financeiro. invoice_id = 0 quando o lançamento é numa cobrança (sem fatura).
migration('114_mkt_beneficio_cobranca', (d) => {
  if (!hasColumn('mkt_benefit_launches', 'fin_entry_id')) d.exec('ALTER TABLE mkt_benefit_launches ADD COLUMN fin_entry_id INTEGER');
  if (!hasColumn('mkt_benefit_launches', 'original_cents')) d.exec('ALTER TABLE mkt_benefit_launches ADD COLUMN original_cents INTEGER');
  d.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ux_mkt_benefit_entry ON mkt_benefit_launches(company_id, fin_entry_id) WHERE status = 'lancado' AND fin_entry_id IS NOT NULL;`);
});

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const pctTxt = (p) => `${String(Math.round(Number(p) * 100) / 100).replace('.', ',')}%`;
const KINDS = { cupom: 'Cupom', indicacao: 'Indicação' };

function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe lançam benefício na fatura. O Lion não lança.');
  return actor.user;
}
function issuer(actor) {
  const u = human(actor);
  if (!can(actor, 'faturamento.emitir')) throw new PermissionError('Sem permissão: emitir faturas (precisa de "Faturamento: emitir")');
  return u;
}
const activeLaunch = (cid, kind, refId) => db.prepare("SELECT * FROM mkt_benefit_launches WHERE company_id = ? AND kind = ? AND ref_id = ? AND status = 'lancado'").get(cid, kind, refId);
const customerByDoc = (cid, doc) => {
  const d = String(doc || '').replace(/\D/g, '');
  return d ? db.prepare('SELECT id, name FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL LIMIT 1').get(cid, d) : null;
};

/** Benefícios aprovados e ainda não lançados de um cliente. */
export function benefitsOfCustomer(cid, customerId) {
  if (!customerId) return [];
  const out = [];
  const uses = db.prepare(`SELECT u.*, c.code, c.kind AS ckind, c.pct AS cpct FROM mkt_coupon_uses u JOIN mkt_coupons c ON c.id = u.coupon_id AND c.company_id = u.company_id
    LEFT JOIN reservation_requests r ON r.id = u.reservation_id AND r.company_id = u.company_id
    WHERE u.company_id = ? AND u.status = 'aplicado' AND (u.customer_id = ? OR (u.customer_id IS NULL AND r.customer_id = ?)) ORDER BY u.id`).all(cid, customerId, customerId);
  for (const u of uses) {
    if (activeLaunch(cid, 'cupom', u.id)) continue;
    const ok = Number(u.discount_cents) > 0;
    out.push({
      ref: `cupom:${u.id}`, kind: 'cupom', ref_id: u.id, label: `Cupom ${u.code} (uso #${u.id}) — até ${ok ? brl(u.discount_cents) : 'valor não aprovado'}`,
      approved_cents: ok ? u.discount_cents : null, pct: null, disponivel: ok, motivo: ok ? null : 'Uso registrado sem o valor base: a alçada não aprovou um valor. Registre o uso de novo com o valor.',
    });
  }
  const refs = db.prepare("SELECT * FROM mkt_referrals WHERE company_id = ? AND status = 'beneficio_aprovado' AND referrer_customer_id = ? ORDER BY id").all(cid, customerId);
  for (const r of refs) {
    if (activeLaunch(cid, 'indicacao', r.id)) continue;
    if (r.benefit_kind === 'valor' && Number(r.benefit_cents) > 0) out.push({ ref: `indicacao:${r.id}`, kind: 'indicacao', ref_id: r.id, label: `Indicação #${r.id} — ${brl(r.benefit_cents)} de desconto`, approved_cents: r.benefit_cents, pct: null, disponivel: true, motivo: null });
    else if (r.benefit_kind === 'pct' && Number(r.benefit_pct) > 0) out.push({ ref: `indicacao:${r.id}`, kind: 'indicacao', ref_id: r.id, label: `Indicação #${r.id} — ${pctTxt(r.benefit_pct)} de desconto sobre o subtotal`, approved_cents: null, pct: r.benefit_pct, disponivel: true, motivo: null });
  }
  return out;
}

/** Tela do Faturamento: benefícios disponíveis para o CPF/CNPJ informado. */
export function availableBenefits(cid, actor, { doc = '' } = {}) {
  issuer(actor);
  const c = customerByDoc(cid, doc);
  if (!c) return { customer: null, list: [] };
  return { customer: { id: c.id, name: c.name }, list: benefitsOfCustomer(cid, c.id) };
}

// ---------------------------------------------------------------- gancho do Faturamento
/**
 * Confere o benefício escolhido e calcula o desconto. Lança ValidationError se não puder (a fatura não é emitida).
 * @returns {{ ref, kind, ref_id, customer_id, discount_cents, approved_cents, label }}
 */
function prepare(cid, actor, { ref, customerId, doc, subtotal, discount = 0 }, { check = issuer, alvo = 'fatura' } = {}) {
  check(actor);
  const m = String(ref || '').match(/^(cupom|indicacao):(\d+)$/);
  if (!m) throw fail('BENEFICIO_INVALIDO', 'Benefício inválido');
  const [, kind, idTxt] = m;
  const refId = Number(idTxt);
  const cust = customerId || customerByDoc(cid, doc)?.id || null;
  if (!cust) throw fail('BENEFICIO_SEM_CLIENTE', 'O benefício só pode ser lançado para um cliente cadastrado no CRM (mesmo CPF/CNPJ)');
  const b = benefitsOfCustomer(cid, cust).find((x) => x.ref === `${kind}:${refId}`);
  if (!b) {
    if (activeLaunch(cid, kind, refId)) throw fail('BENEFICIO_JA_LANCADO', 'Este benefício já foi lançado em outra fatura ou cobrança', 409);
    throw fail('BENEFICIO_INDISPONIVEL', 'Benefício não disponível para este cliente (precisa estar aprovado e ser deste CPF/CNPJ)');
  }
  if (!b.disponivel) throw fail('BENEFICIO_SEM_VALOR', b.motivo);
  const room = Number(subtotal) - Number(discount || 0);
  let value = b.approved_cents != null ? Number(b.approved_cents) : Math.round((Number(subtotal) * Number(b.pct)) / 100);
  if (b.approved_cents != null) value = Math.min(value, Number(b.approved_cents)); // nunca acima do aprovado
  let teto = null; // 172 (P-45/P-37): benefício em % limitado ao valor de UMA diária da categoria
  if (b.approved_cents == null && companySetting(cid, 'mkt_beneficio_pct_teto', '') === 'diaria_categoria') {
    teto = tetoDiaria(cid, cust);
    if (!teto) throw fail('BENEFICIO_SEM_TETO', 'Benefício em percentual tem teto de uma diária da categoria (decisão de 21/12/2026), e não achei a locação do cliente para saber a diária. Registre o pedido de reserva do cliente antes de lançar o benefício.');
    value = Math.min(value, teto);
  }
  if (!(value > 0)) throw fail('BENEFICIO_SEM_VALOR', 'O benefício não tem valor a lançar');
  if (value >= room) throw fail(alvo === 'fatura' ? 'BENEFICIO_MAIOR_QUE_A_FATURA' : 'BENEFICIO_MAIOR_QUE_A_COBRANCA', `O benefício (${brl(value)}) cobre a ${alvo} inteira: lance numa ${alvo} de valor maior`);
  const label = `${KINDS[kind]} — ${b.label} · desconto de ${brl(value)}${teto && value === teto ? ' (teto: uma diária)' : ''}`;
  return { ref: `${kind}:${refId}`, kind, ref_id: refId, customer_id: cust, discount_cents: value, approved_cents: b.approved_cents, label: label.slice(0, 300) };
}

/** 172 (P-45): diária da categoria da locação mais recente do cliente (a da cotação; senão a do modelo/categoria). null = não achou. */
export function tetoDiaria(cid, customerId) {
  const r = db.prepare('SELECT quote_json, model_id, category_id FROM reservation_requests WHERE company_id = ? AND customer_id = ? ORDER BY id DESC LIMIT 1').get(cid, Number(customerId));
  if (!r) return null;
  let d = null;
  try { d = Number(JSON.parse(r.quote_json || '{}')?.rental?.dailyCents) || null; } catch { d = null; }
  if (!(d > 0)) d = db.prepare('SELECT COALESCE(m.daily_cents, c.daily_cents) FROM vehicle_models m LEFT JOIN vehicle_categories c ON c.id = m.category_id WHERE m.id = ? AND m.company_id = ?').pluck().get(r.model_id, cid) || null;
  return d > 0 ? d : null;
}
/** Dentro da transação da emissão: grava o vínculo (sem duplicar). Lança se o benefício foi usado no meio do caminho. */
function link(cid, actor, p, invoiceId, invoiceNumber) {
  const u = issuer(actor);
  const t = now();
  try {
    db.prepare(`INSERT INTO mkt_benefit_launches (company_id, kind, ref_id, customer_id, invoice_id, invoice_number, discount_cents, approved_cents, label, status, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'lancado', ?, ?)`).run(cid, p.kind, p.ref_id, p.customer_id, invoiceId, invoiceNumber ?? null, p.discount_cents, p.approved_cents ?? null, p.label, u.id, t);
  } catch (err) {
    if (/UNIQUE/i.test(String(err.message))) throw fail('BENEFICIO_JA_LANCADO', 'Este benefício já foi lançado em outra fatura ou cobrança', 409);
    throw err;
  }
  if (p.kind === 'indicacao') {
    const r = db.prepare("UPDATE mkt_referrals SET status = 'beneficio_concedido', granted_by = ?, granted_at = ?, note = ?, updated_at = ? WHERE id = ? AND company_id = ? AND status = 'beneficio_aprovado'")
      .run(u.id, t, `Desconto de ${brl(p.discount_cents)} lançado na fatura nº ${invoiceNumber ?? invoiceId}`, t, p.ref_id, cid);
    if (!r.changes) throw fail('BENEFICIO_INDISPONIVEL', 'A indicação mudou de situação: o benefício não está mais aprovado', 409);
  } else if (!db.prepare("SELECT 1 FROM mkt_coupon_uses WHERE id = ? AND company_id = ? AND status = 'aplicado'").get(p.ref_id, cid)) {
    throw fail('BENEFICIO_INDISPONIVEL', 'O uso do cupom mudou de situação', 409);
  }
  audit(cid, { type: 'user', id: u.id }, 'marketing.beneficio_lancado_fatura', p.kind === 'cupom' ? 'mkt_coupon_use' : 'mkt_referral', p.ref_id, { fatura: invoiceId, numero: invoiceNumber ?? null, desconto_cents: p.discount_cents, aprovado_cents: p.approved_cents ?? null });
}

/** Dentro da transação do cancelamento da fatura: o benefício volta a ficar disponível. */
function release(cid, actor, invoiceId, reason) {
  const rows = db.prepare("SELECT * FROM mkt_benefit_launches WHERE company_id = ? AND invoice_id = ? AND status = 'lancado'").all(cid, invoiceId);
  if (!rows.length) return 0;
  const uid = actor?.user?.id || null;
  const t = now();
  for (const l of rows) {
    db.prepare("UPDATE mkt_benefit_launches SET status = 'liberado', released_by = ?, released_at = ?, released_reason = ? WHERE id = ?").run(uid, t, String(reason || '').slice(0, 300) || 'fatura cancelada', l.id);
    if (l.kind === 'indicacao') {
      db.prepare("UPDATE mkt_referrals SET status = 'beneficio_aprovado', granted_by = NULL, granted_at = NULL, note = ?, updated_at = ? WHERE id = ? AND company_id = ? AND status = 'beneficio_concedido'")
        .run(`Fatura nº ${l.invoice_number ?? l.invoice_id} cancelada: benefício disponível de novo`, t, l.ref_id, cid);
    }
    audit(cid, { type: 'user', id: uid }, 'marketing.beneficio_liberado', l.kind === 'cupom' ? 'mkt_coupon_use' : 'mkt_referral', l.ref_id, { fatura: invoiceId, desconto_cents: l.discount_cents });
  }
  return rows.length;
}

setBenefitHook({ prepare, link, release });

/** Lançamentos de benefício (para a tela do Marketing e a fatura). */
export function benefitLaunches(cid, actor, { invoice_id = '' } = {}) {
  human(actor);
  if (!(can(actor, 'marketing.ver') || can(actor, 'marketing.gerenciar') || can(actor, 'faturamento.ver'))) throw new PermissionError('Sem permissão: ver o Marketing ou o Faturamento');
  const rows = invoice_id
    ? db.prepare('SELECT * FROM mkt_benefit_launches WHERE company_id = ? AND invoice_id = ? ORDER BY id DESC').all(cid, Number(invoice_id))
    : comTeto('SELECT * FROM mkt_benefit_launches WHERE company_id = ? ORDER BY id DESC', [cid], 300); // 222 (P-221a)
  return levarTeto(rows, rows.map(launchView));
}

const launchView = (l) => ({
  ...l, kind_label: KINDS[l.kind] || l.kind, alvo: l.fin_entry_id && !l.invoice_id ? 'cobranca' : 'fatura',
  status_label: l.fin_entry_id && !l.invoice_id
    ? (l.status === 'lancado' ? 'Lançado na cobrança do Financeiro' : 'Liberado (cobrança cancelada ou desfeito)')
    : (l.status === 'lancado' ? 'Lançado na fatura' : 'Liberado (fatura cancelada)'),
});

// ---------------------------------------------------------------- 114: benefício na cobrança avulsa do Financeiro
function finEditor(actor) {
  const u = human(actor);
  if (!can(actor, 'financeiro.editar')) throw new PermissionError('Sem permissão: lançar no Financeiro (precisa de "Financeiro: editar")');
  return u;
}
/** Cobrança do Financeiro dentro da empresa e do escopo de unidade de quem pede (fora: 404, sem revelar). */
function entryFor(cid, actor, id) {
  let e;
  try { e = getEntry(cid, id); } catch { throw fail('NAO_ENCONTRADO', 'Lançamento não encontrado', 404); }
  if (!entryInScope(cid, entryScope(actor, cid), e)) throw fail('NAO_ENCONTRADO', 'Lançamento não encontrado', 404);
  return e;
}
const activeOnEntry = (cid, entryId) => db.prepare("SELECT * FROM mkt_benefit_launches WHERE company_id = ? AND fin_entry_id = ? AND status = 'lancado'").get(cid, entryId);
/** Por que a cobrança não pode receber benefício (ou null). */
function entryBlock(cid, e) {
  if (e.audience !== 'cliente') return 'Benefício só em cobrança a receber de cliente.';
  if (e.status !== 'aberto') return 'A cobrança precisa estar em aberto.';
  if (e.source === 'faturamento') return 'Esta cobrança é de uma fatura: o benefício é lançado na emissão da fatura (🧾 Faturamento).';
  if (e.pix_code || e.pay_link) return 'A cobrança já tem Pix ou link de pagamento com o valor atual: tire o Pix/link (✏️), lance o benefício e gere de novo.';
  if (hasGatewayTable() && db.prepare("SELECT 1 FROM gateway_charges WHERE company_id = ? AND fin_entry_id = ? AND status IN ('preparando','pendente')").get(cid, e.id)) return 'Há cobrança aberta no gateway para este lançamento.';
  return null;
}
const hasGatewayTable = () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'gateway_charges'").get();

/** Tela do Financeiro: benefício já lançado na cobrança e os disponíveis para o cliente dela. */
export function entryBenefits(cid, actor, entryId) {
  finEditor(actor);
  const e = entryFor(cid, actor, entryId);
  const active = activeOnEntry(cid, e.id);
  const cust = e.audience === 'cliente' ? (e.customer_id && db.prepare('SELECT id, name FROM customers WHERE id = ? AND company_id = ? AND anonymized_at IS NULL').get(e.customer_id, cid)) || customerByDoc(cid, e.doc) : null;
  let bloqueio = active ? null : entryBlock(cid, e);
  if (!active && !bloqueio && !cust) bloqueio = 'O benefício só pode ser lançado para um cliente cadastrado no CRM (mesmo CPF/CNPJ da cobrança).';
  return {
    entry: { id: e.id, description: e.description, amount_cents: e.amount_cents, status: e.status, doc: e.doc, name: e.name },
    customer: cust ? { id: cust.id, name: cust.name } : null,
    lancado: active ? launchView(active) : null,
    bloqueio,
    list: active || bloqueio || !cust ? [] : benefitsOfCustomer(cid, cust.id),
  };
}

/** Lança o benefício escolhido na cobrança avulsa: o valor da cobrança diminui; audit; sem duplicar. */
export function applyEntryBenefit(cid, actor, entryId, { ref } = {}) {
  const u = finEditor(actor);
  const e0 = entryFor(cid, actor, entryId);
  return db.transaction(() => {
    const e = getEntry(cid, e0.id);
    if (activeOnEntry(cid, e.id)) throw fail('COBRANCA_JA_TEM_BENEFICIO', 'Esta cobrança já tem um benefício lançado: desfaça antes de lançar outro', 409);
    const bloq = entryBlock(cid, e);
    if (bloq) throw fail('COBRANCA_NAO_ACEITA_BENEFICIO', bloq, 409);
    const cust = (e.customer_id && db.prepare('SELECT id FROM customers WHERE id = ? AND company_id = ? AND anonymized_at IS NULL').get(e.customer_id, cid)?.id) || customerByDoc(cid, e.doc)?.id || null;
    const p = prepare(cid, actor, { ref, customerId: cust, doc: e.doc, subtotal: e.amount_cents, discount: 0 }, { check: finEditor, alvo: 'cobrança' });
    const t = now();
    const { label } = p;
    try {
      db.prepare(`INSERT INTO mkt_benefit_launches (company_id, kind, ref_id, customer_id, invoice_id, invoice_number, discount_cents, approved_cents, label, status, created_by, created_at, fin_entry_id, original_cents)
        VALUES (?, ?, ?, ?, 0, NULL, ?, ?, ?, 'lancado', ?, ?, ?, ?)`).run(cid, p.kind, p.ref_id, p.customer_id, p.discount_cents, p.approved_cents ?? null, label, u.id, t, e.id, e.amount_cents);
    } catch (err) {
      if (/UNIQUE/i.test(String(err.message))) throw fail('BENEFICIO_JA_LANCADO', 'Este benefício já foi lançado em outra fatura ou cobrança', 409);
      throw err;
    }
    if (p.kind === 'indicacao') {
      const r = db.prepare("UPDATE mkt_referrals SET status = 'beneficio_concedido', granted_by = ?, granted_at = ?, note = ?, updated_at = ? WHERE id = ? AND company_id = ? AND status = 'beneficio_aprovado'")
        .run(u.id, t, `Desconto de ${brl(p.discount_cents)} lançado na cobrança #${e.id} do Financeiro`, t, p.ref_id, cid);
      if (!r.changes) throw fail('BENEFICIO_INDISPONIVEL', 'A indicação mudou de situação: o benefício não está mais aprovado', 409);
    }
    const novo = e.amount_cents - p.discount_cents;
    const nota = `Benefício lançado: ${label} (de ${brl(e.amount_cents)} para ${brl(novo)}).`;
    db.prepare("UPDATE fin_entries SET amount_cents = ?, notes = TRIM(COALESCE(notes, '') || ?), updated_at = ? WHERE id = ? AND company_id = ? AND status = 'aberto' AND amount_cents = ?")
      .run(novo, `\n${nota}`, t, e.id, cid, e.amount_cents);
    audit(cid, { type: 'user', id: u.id }, 'marketing.beneficio_lancado_cobranca', p.kind === 'cupom' ? 'mkt_coupon_use' : 'mkt_referral', p.ref_id,
      { cobranca: e.id, de_cents: e.amount_cents, para_cents: novo, desconto_cents: p.discount_cents, aprovado_cents: p.approved_cents ?? null });
    return entryBenefits(cid, actor, e.id);
  })();
}

/** Libera o benefício de uma cobrança (dentro de transação). restaura = devolve o valor original à cobrança. */
function releaseEntry(cid, uid, entryId, reason, { restaura = true } = {}) {
  const l = activeOnEntry(cid, entryId);
  if (!l) return null;
  const t = now();
  db.prepare("UPDATE mkt_benefit_launches SET status = 'liberado', released_by = ?, released_at = ?, released_reason = ? WHERE id = ?").run(uid, t, String(reason || '').slice(0, 300), l.id);
  if (l.kind === 'indicacao') {
    db.prepare("UPDATE mkt_referrals SET status = 'beneficio_aprovado', granted_by = NULL, granted_at = NULL, note = ?, updated_at = ? WHERE id = ? AND company_id = ? AND status = 'beneficio_concedido'")
      .run(`Cobrança #${entryId} do Financeiro: ${reason} — benefício disponível de novo`, t, l.ref_id, cid);
  }
  if (restaura && l.original_cents) {
    db.prepare("UPDATE fin_entries SET amount_cents = ?, notes = TRIM(COALESCE(notes, '') || ?), updated_at = ? WHERE id = ? AND company_id = ?")
      .run(l.original_cents, `\nBenefício liberado (${reason}): valor volta a ${brl(l.original_cents)}.`, t, entryId, cid);
  }
  audit(cid, { type: 'user', id: uid }, 'marketing.beneficio_liberado', l.kind === 'cupom' ? 'mkt_coupon_use' : 'mkt_referral', l.ref_id, { cobranca: entryId, desconto_cents: l.discount_cents, motivo: reason });
  return l;
}

/** Desfaz o benefício de uma cobrança EM ABERTO: o valor original volta e o benefício fica disponível. */
export function undoEntryBenefit(cid, actor, entryId, { reason = '' } = {}) {
  const u = finEditor(actor);
  const e0 = entryFor(cid, actor, entryId);
  return db.transaction(() => {
    const e = getEntry(cid, e0.id);
    const l = activeOnEntry(cid, e.id);
    if (!l) throw fail('SEM_BENEFICIO', 'Esta cobrança não tem benefício lançado', 409);
    if (e.status !== 'aberto') throw fail('COBRANCA_FECHADA', e.status === 'pago' ? 'A cobrança já foi paga: o benefício foi usado. Para devolver, estorne a baixa antes.' : 'A cobrança não está em aberto', 409);
    if (e.amount_cents !== l.original_cents - l.discount_cents) throw fail('VALOR_MUDOU', 'O valor da cobrança mudou depois do benefício: confira antes de desfazer', 409);
    const why = String(reason || '').trim().slice(0, 200) || 'desfeito pela equipe';
    releaseEntry(cid, u.id, e.id, why);
    return entryBenefits(cid, actor, e.id);
  })();
}

/** Entra numa proposta/acordo de dívida ativo? (o acordo foi feito sobre o valor já descontado) */
// (acordo ativo, ou proposta sendo aprovada agora: as parcelas source 'acordo' já foram criadas antes de cancelar as originais)
const inAgreement = (cid, entryId) => !!db.prepare(`SELECT 1 FROM fin_agreement_items i JOIN fin_agreements a ON a.id = i.agreement_id
  WHERE a.company_id = ? AND i.fin_entry_id = ? AND (a.status = 'ativo' OR (a.status = 'proposta' AND EXISTS (
    SELECT 1 FROM fin_entries p WHERE p.company_id = a.company_id AND p.source = 'acordo' AND p.source_ref LIKE a.id || ':%'))) LIMIT 1`).get(cid, entryId);
const hasAgreements = () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fin_agreements'").get();

addEntryHook({
  before(cid, actor, cur, set) {
    if (!('amount_cents' in set) || set.amount_cents === cur.amount_cents) return;
    if (activeOnEntry(cid, cur.id)) throw fail('COBRANCA_COM_BENEFICIO', 'Esta cobrança tem benefício do Marketing lançado: desfaça o benefício (🎁) antes de mudar o valor', 409);
  },
  after(cid, actor, cur, set) {
    if (set.status !== 'cancelado' || cur.status === 'cancelado') return;
    if (!activeOnEntry(cid, cur.id)) return;
    if (hasAgreements() && inAgreement(cid, cur.id)) return; // renegociada: o benefício continua usado
    releaseEntry(cid, actor?.user?.id || null, cur.id, 'cobrança cancelada');
  },
});

// ---------------------------------------------------------------- origem e cupom do pedido de reserva
export function reservationMarketing(cid, actor, id) {
  human(actor);
  if (!(can(actor, 'reservas.ver') || can(actor, 'marketing.ver') || can(actor, 'marketing.gerenciar'))) throw new PermissionError('Sem permissão: ver pedidos de reserva');
  const r = db.prepare('SELECT id, code, customer_id FROM reservation_requests WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw fail('NAO_ENCONTRADO', 'Pedido não encontrado', 404);
  const o = reservationOrigin(cid, r.id);
  return {
    reserva_id: r.id,
    origem: o ? { channel: o.channel, channel_label: o.channel_label, campaign_name: o.campaign_name, coupon_code: o.coupon_code, method_label: o.method_label, evidence: o.evidence, detail: o.detail,
      utm_source: o.utm_source, utm_medium: o.utm_medium, utm_campaign: o.utm_campaign, first_at: o.first_at, herdada_de: o.herdada_de } : null,
    cupons: couponUsesOf(cid, { reservationId: r.id }),
    // 114: quem pode marcar/corrigir a origem direto no cartão (marketing.gerenciar ou crm.editar; grava no PEDIDO)
    pode_marcar: can(actor, 'marketing.gerenciar') || can(actor, 'crm.editar'),
  };
}

// ---------------------------------------------------------------- rotas (/api/marketing)
export function marketingBeneficiosRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => (req, res) => {
    try { res.json(fn(req)); } catch (err) {
      const status = err.status || (err instanceof PermissionError ? 403 : 400);
      if (status >= 500) console.error('Marketing (benefícios):', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/beneficios/disponiveis', auth, wrap((req) => availableBenefits(cid(req), actor(req), { doc: String(req.query.doc || '') })));
  r.get('/beneficios/lancamentos', auth, wrap((req) => { const list = benefitLaunches(cid(req), actor(req), { invoice_id: String(req.query.invoice_id || '') }); return req.query.com_total === '1' ? comLista(list) : list; })); // 222 (P-221a)
  // 114: benefício na cobrança avulsa do Financeiro (financeiro.editar; escopo de unidade = 404)
  r.get('/beneficios/cobranca/:id', auth, wrap((req) => entryBenefits(cid(req), actor(req), req.params.id)));
  r.post('/beneficios/cobranca/:id', auth, express.json(), wrap((req) => applyEntryBenefit(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/beneficios/cobranca/:id/desfazer', auth, express.json(), wrap((req) => undoEntryBenefit(cid(req), actor(req), req.params.id, req.body || {})));
  r.get('/pedidos/:id/marketing', reservationGuard(auth, 'reserva'), auth, wrap((req) => reservationMarketing(cid(req), actor(req), req.params.id))); // 138: pedido de outra unidade = 404 para o restrito
  return r;
}
