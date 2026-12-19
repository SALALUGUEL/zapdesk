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
//  O LION NÃO FAZ NADA DAQUI (faturamento.emitir e as aprovações são HUMAN_ONLY). audit() em lançar/liberar.
// Documentação: docs/MARKETING.md (seção "Benefício na fatura") e docs/FATURAMENTO.md.
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { ValidationError } from './core/validate.js';
import { PermissionError, can } from './core/permissions.js';
import { setBenefitHook } from './faturamento.js';
import { reservationOrigin, couponUsesOf } from './marketing.js';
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
function prepare(cid, actor, { ref, customerId, doc, subtotal, discount = 0 }) {
  issuer(actor);
  const m = String(ref || '').match(/^(cupom|indicacao):(\d+)$/);
  if (!m) throw fail('BENEFICIO_INVALIDO', 'Benefício inválido');
  const [, kind, idTxt] = m;
  const refId = Number(idTxt);
  const cust = customerId || customerByDoc(cid, doc)?.id || null;
  if (!cust) throw fail('BENEFICIO_SEM_CLIENTE', 'O benefício só pode ser lançado para um cliente cadastrado no CRM (mesmo CPF/CNPJ)');
  const b = benefitsOfCustomer(cid, cust).find((x) => x.ref === `${kind}:${refId}`);
  if (!b) {
    if (activeLaunch(cid, kind, refId)) throw fail('BENEFICIO_JA_LANCADO', 'Este benefício já foi lançado em outra fatura', 409);
    throw fail('BENEFICIO_INDISPONIVEL', 'Benefício não disponível para este cliente (precisa estar aprovado e ser deste CPF/CNPJ)');
  }
  if (!b.disponivel) throw fail('BENEFICIO_SEM_VALOR', b.motivo);
  const room = Number(subtotal) - Number(discount || 0);
  let value = b.approved_cents != null ? Number(b.approved_cents) : Math.round((Number(subtotal) * Number(b.pct)) / 100);
  if (b.approved_cents != null) value = Math.min(value, Number(b.approved_cents)); // nunca acima do aprovado
  if (!(value > 0)) throw fail('BENEFICIO_SEM_VALOR', 'O benefício não tem valor a lançar');
  if (value >= room) throw fail('BENEFICIO_MAIOR_QUE_A_FATURA', `O benefício (${brl(value)}) cobre a fatura inteira: lance numa fatura de valor maior`);
  const label = `${KINDS[kind]} — ${b.label} · desconto de ${brl(value)}`;
  return { ref: `${kind}:${refId}`, kind, ref_id: refId, customer_id: cust, discount_cents: value, approved_cents: b.approved_cents, label: label.slice(0, 300) };
}

/** Dentro da transação da emissão: grava o vínculo (sem duplicar). Lança se o benefício foi usado no meio do caminho. */
function link(cid, actor, p, invoiceId, invoiceNumber) {
  const u = issuer(actor);
  const t = now();
  try {
    db.prepare(`INSERT INTO mkt_benefit_launches (company_id, kind, ref_id, customer_id, invoice_id, invoice_number, discount_cents, approved_cents, label, status, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'lancado', ?, ?)`).run(cid, p.kind, p.ref_id, p.customer_id, invoiceId, invoiceNumber ?? null, p.discount_cents, p.approved_cents ?? null, p.label, u.id, t);
  } catch (err) {
    if (/UNIQUE/i.test(String(err.message))) throw fail('BENEFICIO_JA_LANCADO', 'Este benefício já foi lançado em outra fatura', 409);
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
    : db.prepare('SELECT * FROM mkt_benefit_launches WHERE company_id = ? ORDER BY id DESC LIMIT 300').all(cid);
  return rows.map((l) => ({ ...l, kind_label: KINDS[l.kind] || l.kind, status_label: l.status === 'lancado' ? 'Lançado na fatura' : 'Liberado (fatura cancelada)' }));
}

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
  r.get('/beneficios/lancamentos', auth, wrap((req) => benefitLaunches(cid(req), actor(req), { invoice_id: String(req.query.invoice_id || '') })));
  r.get('/pedidos/:id/marketing', auth, wrap((req) => reservationMarketing(cid(req), actor(req), req.params.id)));
  return r;
}
