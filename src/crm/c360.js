// ---------------------------------------------------------------------------
// CRM — Ficha 360º do cliente: junta numa tela o que hoje fica em telas separadas.
//
// Cada bloco só vem se quem pede tem a permissão do módulo (o resto vem em `hidden`, só com o nome do bloco):
//   cliente, notas, conversas e avaliações ......... crm.ver (a rota exige)
//   origem (Marketing) .............................. marketing.ver ou marketing.gerenciar
//   reservas ........................................ reservas.ver
//   contratos ....................................... contratos.ver
//   faturas, recibos e saldo ........................ faturamento.ver (cobranças avulsas do Financeiro: financeiro.ver)
//   multas .......................................... frota.ver (respeita o escopo por unidade do funcionário restrito)
//   solicitações do site ............................ solicitacoes.ver
//   tarefas ......................................... qualquer pessoa, com a visibilidade normal das tarefas
//   e-mails (só na linha do tempo) .................. email.usar, e só das caixas que a própria pessoa lê (src/email.js)
// Tudo filtrado pela empresa de quem pede (company_id). As conversas do WhatsApp são da empresa 1 (como no Marketing).
// Só leitura: nada é alterado, nada vai para o console. A linha do tempo junta os blocos visíveis, do mais novo ao
// mais antigo.
// Documentação: docs/CRM.md
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { can, PermissionError } from '../core/permissions.js';
import { customerDetail } from './customers.js';
import { STATUS as RES_STATUS } from '../lion/reservations.js';
import { CONTRACT_STATUS } from '../contracts/store.js';
import { INVOICE_STATUS, RECEIPT_STATUS } from '../faturamento.js';
import { FINE_STATUS, CHARGE as FINE_CHARGE } from '../frota/multas.js';
import { STATUSES as REQ_STATUS, TYPES as REQ_TYPES } from '../portal/store.js';
import { listTasks, STATUS as TASK_STATUS } from '../tarefas.js';
import { customerOrigin, couponUsesOf } from '../marketing.js'; // 109: cupons do cliente na ficha 360º
import { unitScope, keepInScope, vehicleIdByPlate } from '../core/escopo.js';
import { customerEmailEvents } from '../email.js';

const WA_COMPANY = 1; // o WhatsApp e o chat do site atendem a empresa 1
const now = () => Math.floor(Date.now() / 1000);
const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const ymdTs = (s) => { if (!s) return null; const t = Date.parse(`${String(s).slice(0, 10)}T12:00:00-04:00`); return Number.isFinite(t) ? Math.floor(t / 1000) : null; };
const hasTable = (n) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(n);
const hasCol = (t, c) => hasTable(t) && db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
const anyOf = (actor, perms) => perms.some((p) => can(actor, p));
const inList = (ids) => ids.map(() => '?').join(',');
const digits = (v) => String(v ?? '').replace(/\D/g, '');
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Blocos da ficha e a permissão que cada um exige. */
export const BLOCKS = {
  origem: { label: 'Origem (Marketing)', perms: ['marketing.ver', 'marketing.gerenciar'] },
  conversas: { label: 'Conversas', perms: ['crm.ver'] },
  avaliacoes: { label: 'Avaliações', perms: ['crm.ver'] },
  reservas: { label: 'Reservas', perms: ['reservas.ver'] },
  contratos: { label: 'Contratos', perms: ['contratos.ver'] },
  financeiro: { label: 'Faturas, recibos e saldo', perms: ['faturamento.ver', 'financeiro.ver'] },
  multas: { label: 'Multas', perms: ['frota.ver'] },
  solicitacoes: { label: 'Solicitações do site', perms: ['solicitacoes.ver'] },
  tarefas: { label: 'Tarefas', perms: null },
};

/** Monta a ficha 360º. `actor` = { type: 'user', user }. */
export function customer360(cid, actor, customerId) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe veem a ficha 360º.');
  if (!can(actor, 'crm.ver')) throw new PermissionError('Sem permissão: ver clientes (precisa de "CRM: ver")');
  const c = customerDetail(cid, customerId);
  const doc = c.doc ? String(c.doc) : null;
  const show = (k) => (BLOCKS[k].perms ? anyOf(actor, BLOCKS[k].perms) : true);
  const hidden = Object.entries(BLOCKS).filter(([k]) => !show(k)).map(([k, b]) => ({ key: k, label: b.label }));
  const timeline = [];
  const ev = (at, kind, icon, title, ref = null) => { if (at) timeline.push({ at, kind, icon, title, ref }); };
  const out = {
    customer: {
      id: c.id, type: c.type, name: c.name, trade_name: c.trade_name, doc: c.doc, phone: c.phone, email: c.email,
      city: c.city, state: c.state, stage: c.stage, source: c.source, consent_marketing: !!c.consent_marketing, consent_at: c.consent_at,
      created_at: c.created_at, updated_at: c.updated_at, anonymized_at: c.anonymized_at,
    },
    hidden,
  };
  ev(c.created_at, 'cliente', '👤', 'Cadastro criado no CRM');
  for (const n of c.history.slice(0, 50)) ev(n.at, 'nota', '📝', `${n.kind === 'nota' ? 'Nota' : n.kind}: ${String(n.text).slice(0, 120)}`);

  // ---- origem
  if (show('origem')) {
    const o = hasTable('mkt_origins') ? customerOrigin(cid, c.id) : null;
    out.origem = o ? { channel: o.channel, channel_label: o.channel_label, campaign_name: o.campaign_name, coupon_code: o.coupon_code, method_label: o.method_label, evidence: o.evidence, detail: o.detail, first_at: o.first_at } : null;
    if (o) ev(o.first_at, 'origem', '🎯', `Chegou por ${o.channel_label}${o.campaign_name ? ` (campanha ${o.campaign_name})` : ''}`);
    // 109: cupons registrados para o cliente (ou nos pedidos dele) e o utm da origem
    if (out.origem) Object.assign(out.origem, { utm_source: o.utm_source || null, utm_medium: o.utm_medium || null, utm_campaign: o.utm_campaign || null });
    const resvIds = db.prepare('SELECT id FROM reservation_requests WHERE company_id = ? AND customer_id = ?').pluck().all(cid, c.id);
    const seen = new Set();
    out.cupons = [c.id, ...resvIds].flatMap((x, i) => (hasTable('mkt_coupon_uses') ? couponUsesOf(cid, i === 0 ? { customerId: x } : { reservationId: x }) : []))
      .filter((u) => (seen.has(u.id) ? false : seen.add(u.id))).slice(0, 30);
    for (const u of out.cupons) ev(u.created_at, 'origem', '🎟️', `Cupom ${u.coupon_code} — ${u.status_label}`);
  }

  // ---- conversas e avaliações (WhatsApp/chat do site = empresa 1)
  const chats = cid === WA_COMPANY ? c.chats : [];
  if (show('conversas')) {
    out.conversas = chats.slice(0, 10).map((ch) => {
      const m = db.prepare("SELECT COUNT(*) AS n, MIN(ts) AS first FROM messages WHERE chat_id = ? AND type != 'system'").get(ch.id);
      return { id: ch.id, name: ch.name, status: ch.status, last_at: ch.last_at, messages: m.n, first_at: m.first, canal: ch.id.endsWith('@web') ? 'site' : 'whatsapp' };
    });
    out.conversas_total = chats.length;
    for (const ch of out.conversas) {
      ev(ch.first_at, 'conversa', '💬', `Primeira mensagem (${ch.canal === 'site' ? 'chat do site' : 'WhatsApp'})`, { chat: ch.id });
      if (ch.last_at && ch.last_at !== ch.first_at) ev(ch.last_at, 'conversa', '💬', `Última mensagem (${ch.canal === 'site' ? 'chat do site' : 'WhatsApp'})`, { chat: ch.id });
    }
  }
  if (show('avaliacoes')) {
    const ids = chats.map((ch) => ch.id);
    const notas = ids.length ? db.prepare(`SELECT chat_id, rating, rated_at FROM tickets WHERE chat_id IN (${inList(ids)}) AND rating IS NOT NULL ORDER BY rated_at DESC LIMIT 20`).all(...ids) : [];
    const google = ids.length && hasTable('google_review_invites') ? db.prepare(`SELECT rating, sent_at FROM google_review_invites WHERE chat_id IN (${inList(ids)}) ORDER BY sent_at DESC LIMIT 10`).all(...ids) : [];
    out.avaliacoes = {
      atendimento: notas.map((n) => ({ rating: n.rating, at: n.rated_at })),
      media: notas.length ? Math.round((notas.reduce((s, n) => s + n.rating, 0) / notas.length) * 10) / 10 : null,
      convites_google: google.map((g) => ({ rating: g.rating, at: g.sent_at })),
    };
    for (const n of notas) ev(n.rated_at, 'avaliacao', '⭐', `Avaliou o atendimento com nota ${n.rating}`);
    for (const g of google) ev(g.sent_at, 'avaliacao', '🌟', 'Recebeu o convite para avaliar no Google');
  }

  // ---- reservas (também usadas para achar contratos e faturas ligados)
  const resvs = db.prepare(`SELECT id, code, status, origin, total_cents, approved_total_cents, category_id, input_json, created_at
    ${hasCol('reservation_requests', 'start_at') ? ', start_at, end_at' : ''} FROM reservation_requests WHERE customer_id = ? AND company_id = ? ORDER BY id DESC`).all(c.id, cid);
  const resIds = resvs.map((r) => r.id);
  if (show('reservas')) {
    const catName = hasTable('vehicle_categories') ? db.prepare('SELECT name FROM vehicle_categories WHERE id = ? AND company_id = ?') : null;
    out.reservas = resvs.slice(0, 50).map((r) => {
      let i = {}; try { i = JSON.parse(r.input_json || '{}'); } catch { i = {}; }
      return {
        id: r.id, code: r.code, status: r.status, status_label: RES_STATUS[r.status] || r.status, origin: r.origin,
        total_cents: r.approved_total_cents ?? r.total_cents, start_at: r.start_at || Number(i.start_at) || null, end_at: r.end_at || Number(i.end_at) || null,
        category: r.category_id && catName ? catName.pluck().get(r.category_id, cid) || null : null, created_at: r.created_at,
      };
    });
    out.reservas_total = resvs.length;
    for (const r of out.reservas) {
      ev(r.created_at, 'reserva', '🚗', `Pedido de reserva ${r.code} (${r.status_label})`, { reserva: r.id });
      if (r.start_at && ['confirmada'].includes(r.status)) ev(r.start_at, 'reserva', '🔑', `Retirada do carro (reserva ${r.code})`, { reserva: r.id });
    }
  }

  // ---- contratos
  let contracts = [];
  if (hasTable('contracts')) {
    contracts = db.prepare(`SELECT id, number, status, total_cents, reservation_id, created_at, accepted_at, signed_at, cancelled_at FROM contracts
      WHERE company_id = ? AND (customer_id = ? ${resIds.length ? `OR reservation_id IN (${inList(resIds)})` : ''}) ORDER BY id DESC`).all(cid, c.id, ...resIds);
  }
  if (show('contratos')) {
    out.contratos = contracts.slice(0, 50).map((k) => ({ ...k, status_label: CONTRACT_STATUS[k.status] || k.status }));
    out.contratos_total = contracts.length;
    for (const k of out.contratos) {
      ev(k.created_at, 'contrato', '📄', `Contrato ${k.number} emitido`, { contrato: k.id });
      ev(k.accepted_at, 'contrato', '✅', `Contrato ${k.number} aceito eletronicamente`, { contrato: k.id });
      ev(k.signed_at, 'contrato', '✍️', `Contrato ${k.number} assinado`, { contrato: k.id });
      ev(k.cancelled_at, 'contrato', '🚫', `Contrato ${k.number} cancelado`, { contrato: k.id });
    }
  }

  // ---- faturas, recibos e saldo
  if (show('financeiro')) {
    const fin = { faturas: null, recibos: null, cobrancas: null, saldo_aberto_cents: 0, vencido_cents: 0 };
    const day = today();
    const kIds = contracts.map((k) => k.id);
    let invIds = [];
    if (can(actor, 'faturamento.ver') && hasTable('invoices')) {
      const or = [`customer_id = ?`];
      const args = [cid, c.id];
      if (doc) { or.push('customer_doc = ?'); args.push(doc); }
      if (kIds.length) { or.push(`contract_id IN (${inList(kIds)})`); args.push(...kIds); }
      if (resIds.length) { or.push(`reservation_id IN (${inList(resIds)})`); args.push(...resIds); }
      const inv = db.prepare(`SELECT i.id, i.number, i.status, i.issue_date, i.due_date, i.total_cents, i.paid_at, i.contract_number, i.fin_entry_id,
          i.total_cents - COALESCE((SELECT SUM(r.amount_cents) FROM receipts r WHERE r.invoice_id = i.id AND r.status = 'emitido'), 0) AS saldo
        FROM invoices i WHERE i.company_id = ? AND (${or.join(' OR ')}) ORDER BY i.issue_date DESC, i.id DESC LIMIT 100`).all(...args);
      invIds = inv.map((i) => i.id);
      fin.faturas = inv.map((i) => {
        const open = i.status === 'emitida';
        const saldo = open ? Math.max(0, i.saldo) : 0;
        return { id: i.id, number: i.number, status: i.status, status_label: INVOICE_STATUS[i.status] || i.status, issue_date: i.issue_date, due_date: i.due_date, total_cents: i.total_cents, saldo_cents: saldo, vencida: open && i.due_date < day, paid_at: i.paid_at, contract_number: i.contract_number };
      });
      for (const i of fin.faturas) {
        fin.saldo_aberto_cents += i.saldo_cents;
        if (i.vencida) fin.vencido_cents += i.saldo_cents;
        ev(ymdTs(i.issue_date), 'fatura', '🧾', `Fatura nº ${i.number} emitida (${i.status_label})`, { fatura: i.id });
        if (i.paid_at) ev(ymdTs(i.paid_at), 'fatura', '💵', `Fatura nº ${i.number} paga`, { fatura: i.id });
      }
      const rOr = invIds.length ? [`invoice_id IN (${inList(invIds)})`] : [];
      const rArgs = [cid, ...invIds];
      if (doc) { rOr.push('payer_doc = ?'); rArgs.push(doc); }
      fin.recibos = rOr.length ? db.prepare(`SELECT id, number, invoice_id, amount_cents, paid_at, method, status FROM receipts WHERE company_id = ? AND (${rOr.join(' OR ')}) ORDER BY paid_at DESC, id DESC LIMIT 100`).all(...rArgs)
        .map((r) => ({ ...r, status_label: RECEIPT_STATUS[r.status] || r.status })) : [];
      for (const r of fin.recibos) ev(ymdTs(r.paid_at), 'recibo', '🧾', `Recibo nº ${r.number} (${r.status_label})`, { recibo: r.id });
    }
    if (can(actor, 'financeiro.ver') && hasTable('fin_entries')) {
      // cobranças avulsas do Financeiro (as ligadas a uma fatura já contam na fatura)
      const linked = hasTable('invoices') ? db.prepare('SELECT fin_entry_id FROM invoices WHERE company_id = ? AND fin_entry_id IS NOT NULL').pluck().all(cid) : [];
      const linkedSet = new Set(linked);
      const fOr = ['customer_id = ?']; const fArgs = [cid, c.id];
      if (doc) { fOr.push('doc = ?'); fArgs.push(doc); }
      const rows = db.prepare(`SELECT id, description, ref, amount_cents, due_date, status, paid_at, paid_cents, created_at FROM fin_entries
        WHERE company_id = ? AND audience = 'cliente' AND (${fOr.join(' OR ')}) ORDER BY COALESCE(due_date, '') DESC, id DESC LIMIT 100`).all(...fArgs).filter((e) => !linkedSet.has(e.id));
      fin.cobrancas = rows.map((e) => ({ ...e, vencida: e.status === 'aberto' && !!e.due_date && e.due_date < day }));
      for (const e of fin.cobrancas) {
        if (e.status === 'aberto') { fin.saldo_aberto_cents += e.amount_cents; if (e.vencida) fin.vencido_cents += e.amount_cents; }
        ev(e.created_at, 'cobranca', '💳', `Cobrança: ${String(e.description).slice(0, 80)} (${e.status})`);
      }
    }
    out.financeiro = fin;
  }

  // ---- multas (com o escopo por unidade do funcionário restrito)
  if (show('multas') && hasTable('fleet_fines')) {
    const or = ['customer_id = ?']; const args = [cid, c.id];
    if (doc) { or.push('doc = ?'); args.push(doc); }
    let fines = db.prepare(`SELECT id, plate, vehicle_id, ait, infraction_date, description, amount_cents, status, charge, charged_cents, payment_due, indication_due, created_at
      FROM fleet_fines WHERE company_id = ? AND (${or.join(' OR ')}) ORDER BY infraction_date DESC, id DESC LIMIT 100`).all(...args);
    fines = keepInScope(cid, unitScope(actor.user, cid), fines, (x) => x.vehicle_id ?? vehicleIdByPlate(cid, x.plate));
    out.multas = fines.map((f) => ({ ...f, status_label: FINE_STATUS[f.status] || f.status, charge_label: FINE_CHARGE[f.charge] || f.charge }));
    for (const f of out.multas) ev(ymdTs(f.infraction_date), 'multa', '🚨', `Multa ${f.plate}${f.description ? ` — ${String(f.description).slice(0, 60)}` : ''} (${f.status_label})`, { multa: f.id });
  }

  // ---- solicitações do site
  if (show('solicitacoes') && hasTable('portal_requests')) {
    const or = ['customer_id = ?']; const args = [cid, c.id];
    if (doc) { or.push('doc = ?'); args.push(doc); }
    out.solicitacoes = db.prepare(`SELECT id, protocol, type, status, summary, created_at, closed_at FROM portal_requests
      WHERE company_id = ? AND audience = 'cliente' AND (${or.join(' OR ')}) ORDER BY id DESC LIMIT 50`).all(...args)
      .map((r) => ({ ...r, type_label: REQ_TYPES[r.type]?.label || r.type, status_label: REQ_STATUS[r.status] || r.status }));
    for (const r of out.solicitacoes) {
      ev(r.created_at, 'solicitacao', '🌐', `Solicitação ${r.protocol || r.id}: ${r.type_label}`, { solicitacao: r.id });
      ev(r.closed_at, 'solicitacao', '✔️', `Solicitação ${r.protocol || r.id} encerrada`, { solicitacao: r.id });
    }
  }

  // ---- tarefas ligadas (ao cliente, aos contratos ou às reservas dele), com a visibilidade normal das tarefas
  if (show('tarefas') && hasTable('tasks')) {
    const nameN = norm(c.name);
    const kNums = new Set(contracts.map((k) => String(k.number)));
    const rCodes = new Set(resvs.map((r) => String(r.code)));
    const all = listTasks(cid, actor, { scope: 'todas', status: '' });
    out.tarefas = all.filter((t) => (t.link_type === 'cliente' && ((doc && digits(t.link_ref) === doc) || norm(t.link_ref) === nameN || String(t.link_ref) === `#${c.id}`))
      || (t.link_type === 'contrato' && kNums.has(String(t.link_ref))) || (t.link_type === 'reserva' && rCodes.has(String(t.link_ref))))
      .slice(0, 50)
      .map((t) => ({ id: t.id, title: t.title, status: t.status, status_label: TASK_STATUS[t.status] || t.status, due_date: t.due_date, assignee_name: t.assignee_name, link_type: t.link_type, created_at: t.created_at, done_at: t.done_at }));
    for (const t of out.tarefas) {
      ev(t.created_at, 'tarefa', '📋', `Tarefa: ${String(t.title).slice(0, 80)}`, { tarefa: t.id });
      ev(t.done_at, 'tarefa', '✅', `Tarefa concluída: ${String(t.title).slice(0, 80)}`, { tarefa: t.id });
    }
  }

  // ---- e-mails trocados (só título e data; só das caixas que a própria pessoa lê, com a permissão "E-mail")
  if (hasTable('email_messages')) {
    for (const m of customerEmailEvents(cid, actor, c.id)) ev(m.at, 'email', '📧', `${m.direction === 'entrada' ? 'E-mail recebido' : 'E-mail enviado'}: ${String(m.subject).slice(0, 100)}`, { email: m.id, conta: m.account_id });
  }

  out.timeline = timeline.filter((x) => x.at <= now() + 400 * 86400).sort((a, b) => b.at - a.at).slice(0, 300);
  return out;
}
