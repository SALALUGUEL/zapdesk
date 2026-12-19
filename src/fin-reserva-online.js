// ---------------------------------------------------------------------------
// SAL FINANCE — pagamento online de RESERVA lançado como recebido no Financeiro (migração 119_fin_reserva_online).
// Documentação: docs/FINANCEIRO.md (seção "Pagamento online de reserva") e docs/PAGAMENTOS.md.
//
// Antes: o pagamento do pedido de reserva pelo gateway (src/lion/payments.js — Asaas ou "demo" nos testes)
// confirmava a reserva e aparecia só na Minha conta; o Financeiro não sabia que o dinheiro entrou.
// Agora, quando o GATEWAY confirma (webhook autenticado, já idempotente por evento):
//   - "confirmado" ou "pago_a_conciliar" (dinheiro chegou) → cria UM lançamento a receber já PAGO
//     (source 'reserva_online', source_ref 'pagamento:<id do pagamento>'; o índice único idx_fin_source garante
//     uma vez só, mesmo que o gateway mande dois eventos de pagamento). Valor = valor recebido; data = a do gateway
//     (ou hoje em Cuiabá); forma = a do gateway (Pix/cartão…) quando vier. Unidade = a do pedido (ou a de retirada).
//     Fica "não aparece no site" (visible = 0): a Minha conta já mostra a reserva paga, sem duplicar.
//     Pagamento a conciliar fica anotado nas observações (a equipe resolve na conciliação, como hoje).
//   - "reembolsado" (estorno no gateway) → o lançamento pago vira "cancelado" com a anotação do estorno.
//     Se a equipe já tinha mudado o lançamento à mão (não está mais "pago"), nada é desfeito: só anota.
// É registro de fato bancário vindo do gateway (como a baixa automática da fatura), não decisão: nenhuma pessoa nem
// o Lion lança por aqui; nenhuma cobrança é criada. Pagamentos confirmados antes desta versão entram uma vez na
// migração 119 (mesma regra; estornados não entram). Falha aqui NUNCA desfaz a confirmação da reserva: o lançamento
// roda num ponto de salvamento próprio e o erro vai para o log/auditoria.
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { migration, hasColumn } from './core/migrate.js';
import { audit } from './core/tenancy.js';
import { docOf, whoIs, today, METHODS } from './financeiro.js';
import { setFinanceiroHook } from './lion/payments.js';
import { registrarEntradaGateway, registrarEstornoGateway, refReserva } from './fin-gateway-conta.js'; // 121

export const SOURCE = 'reserva_online';
const now = () => Math.floor(Date.now() / 1000);
const refOf = (paymentId) => `pagamento:${paymentId}`;
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const PROVEDOR = { asaas: 'Asaas', demo: 'demonstração' };

/** Cria o lançamento recebido (uma vez só). Devolve o id do lançamento (novo ou já existente). */
export function lancarRecebido({ providerName, payment: p, request: r, result, ev = {} }) {
  const ja = db.prepare('SELECT id FROM fin_entries WHERE company_id = ? AND source = ? AND source_ref = ?').get(p.company_id, SOURCE, refOf(p.id));
  if (ja) return ja.id;
  const doc = docOf(r.customer_doc) || '';
  const who = doc ? whoIs(p.company_id, 'cliente', doc) : null;
  const pago = Number.isInteger(ev.amountCents) && ev.amountCents > 0 ? ev.amountCents : p.amount_cents;
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(ev.pagoEm || '')) ? ev.pagoEm : today();
  const metodo = ev.forma && Object.hasOwn(METHODS, ev.forma) ? ev.forma : null;
  const unit = hasColumn('reservation_requests', 'unit_id') ? (r.unit_id ?? r.pickup_unit_id ?? null) : (r.pickup_unit_id ?? null);
  const notas = [`Pagamento online confirmado pelo gateway (${PROVEDOR[providerName] || providerName}).`];
  if (result === 'pago_a_conciliar') notas.push(`A CONCILIAR: chegou ${brl(pago)} quando o pedido não aguardava mais pagamento — resolva na conciliação das Reservas.`);
  if (pago !== p.amount_cents) notas.push(`Cobrança era de ${brl(p.amount_cents)}.`);
  const t = now();
  const vals = {
    company_id: p.company_id, audience: 'cliente', doc, name: r.customer_name || who?.name || null,
    customer_id: r.customer_id || who?.customer_id || null, description: `Reserva ${r.code} — pagamento online`, ref: r.code,
    amount_cents: pago, due_date: dia, status: 'pago', paid_at: dia, paid_cents: pago, method: metodo, visible: 0,
    notes: notas.join(' '), source: SOURCE, source_ref: refOf(p.id), created_by: null, created_at: t, updated_at: t,
    ...(unit != null && hasColumn('fin_entries', 'unit_id') ? { unit_id: unit } : {}),
  };
  const cols = Object.keys(vals);
  const ins = db.prepare(`INSERT OR IGNORE INTO fin_entries (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...Object.values(vals));
  if (!ins.changes) return db.prepare('SELECT id FROM fin_entries WHERE company_id = ? AND source = ? AND source_ref = ?').get(p.company_id, SOURCE, refOf(p.id))?.id ?? null;
  const id = Number(ins.lastInsertRowid);
  audit(p.company_id, { type: 'gateway', id: providerName }, 'financeiro.reserva_online_recebida', 'fin_entry', id, { payment_id: p.id, code: r.code, amount_cents: pago, a_conciliar: result === 'pago_a_conciliar' });
  return id;
}

/** Estorno no gateway: o lançamento pago vira cancelado (ou só anota, se a equipe já mexeu nele). */
export function reverterEstorno({ providerName, payment: p, request: r }) {
  const e = db.prepare('SELECT * FROM fin_entries WHERE company_id = ? AND source = ? AND source_ref = ?').get(p.company_id, SOURCE, refOf(p.id));
  if (!e) return null;
  const nota = `Estornado no gateway em ${today()}.`;
  if (String(e.notes || '').includes('Estornado no gateway')) return e.id;
  const notes = `${e.notes ? `${e.notes} ` : ''}${nota}${e.status === 'pago' ? '' : ' (situação mantida: o lançamento já tinha sido alterado pela equipe — confira)'}`.slice(0, 2000);
  if (e.status === 'pago') db.prepare("UPDATE fin_entries SET status = 'cancelado', notes = ?, updated_at = ? WHERE id = ?").run(notes, now(), e.id);
  else db.prepare('UPDATE fin_entries SET notes = ?, updated_at = ? WHERE id = ?').run(notes, now(), e.id);
  audit(p.company_id, { type: 'gateway', id: providerName }, 'financeiro.reserva_online_estornada', 'fin_entry', e.id, { payment_id: p.id, code: r?.code, revertido: e.status === 'pago' });
  return e.id;
}

/** Gancho chamado por src/lion/payments.js dentro da transação do webhook. Nunca lança. */
export function aoEventoDoGateway(info) {
  try {
    db.transaction(() => { // ponto de salvamento: erro aqui não desfaz a confirmação da reserva
      if (info.result === 'reembolsado') {
        reverterEstorno(info);
        registrarEstornoGateway({ cid: info.payment.company_id, provider: info.providerName, ref: refReserva(info.payment.id) }); // 121
      } else {
        const finId = lancarRecebido(info);
        const ev = info.ev || {};
        // 121: com conta "Gateway" no Caixa, o recebimento entra nela (uma vez só); sem conta, nada muda
        registrarEntradaGateway({ cid: info.payment.company_id, provider: info.providerName, ref: refReserva(info.payment.id), finEntryId: finId,
          amountCents: Number.isInteger(ev.amountCents) && ev.amountCents > 0 ? ev.amountCents : info.payment.amount_cents, paidAt: ev.pagoEm, netCents: ev.liquidoCents,
          description: `Reserva ${info.request?.code || ''}` });
      }
    })();
  } catch (err) {
    console.error('Financeiro (reserva online): lançamento não feito:', err.message);
    try { audit(info.payment.company_id, { type: 'gateway', id: info.providerName }, 'financeiro.reserva_online_falhou', 'payment', info.payment.id, { erro: String(err.message).slice(0, 200) }); } catch { /* segue */ }
  }
}
setFinanceiroHook(aoEventoDoGateway);

// Pagamentos confirmados antes desta versão: entram uma vez (só ADICIONA lançamentos; estornados não entram).
migration('119_fin_reserva_online', () => {
  const rows = db.prepare(`SELECT p.*, r.id AS r_id FROM payments p JOIN reservation_requests r ON r.id = p.request_id AND r.company_id = p.company_id
    WHERE p.status IN ('pago', 'pago_a_conciliar', 'conciliado')`).all();
  for (const p of rows) {
    const r = db.prepare('SELECT * FROM reservation_requests WHERE id = ?').get(p.r_id);
    const dia = p.paid_at ? new Date((p.paid_at - 4 * 3600) * 1000).toISOString().slice(0, 10) : null;
    lancarRecebido({ providerName: p.provider, payment: p, request: r, result: p.status === 'pago' ? 'confirmado' : 'pago_a_conciliar', ev: { amountCents: p.amount_cents, pagoEm: dia } });
  }
});
