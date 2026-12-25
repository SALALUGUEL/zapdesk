// ---------------------------------------------------------------------------
// Portais SAL FLEET CLIENT, DRIVER e OWNER (Missão M19) — dentro da "Minha conta" do site.
// Usa o MESMO login do portal (CPF/CNPJ + código pelo WhatsApp/e-mail, ou senha; ./accounts.js) e a mesma sessão.
// Não existe login novo. O que muda é o que a conta vê, conforme os perfis liberados pela equipe:
//
//  • FLEET CLIENT (cliente de frota): o cadastro do CRM com o MESMO CPF/CNPJ da conta e o perfil "frota" ativo
//    (liberado pela equipe no CRM). Vê só o que é dele: carros com ele agora (saídas da Frota), contratos e
//    renovações, faturas e recibos (só as faturas com cobrança VISÍVEL no Financeiro), multas atribuídas a ele
//    (depois que a equipe avisou), pedágios repassados (conta a receber VISÍVEL), agenda dos seus carros,
//    ocorrências dos seus motoristas e relatório de uso em CSV. Cadastra os próprios motoristas (os "condutores
//    autorizados" do CRM, customer_drivers), envia a CNH (arquivo cifrado) e libera/revoga o acesso de cada um.
//  • DRIVER (motorista autorizado): entra com o próprio CPF quando um cliente de frota liberou o acesso
//    (customer_drivers.portal_access = 1, com WhatsApp). Vê, só para leitura, o carro que o cliente atribuiu a ele
//    (enquanto o carro está com o cliente), as vistorias desse carro na saída atual e a agenda do carro; comunica
//    uma ocorrência, que vira uma SOLICITAÇÃO "Avaria, batida ou sinistro" para a equipe analisar (nada é decidido
//    aqui; sinistro, cobrança e OS continuam sendo decisão da equipe).
//  • OWNER (proprietário/investidor): o cadastro do CRM com o mesmo CPF/CNPJ, o perfil "proprietario" ativo e
//    carros ligados a ele na Frota (fleet_vehicles.owner_customer_id, definido pela equipe). Vê só os próprios carros:
//    ocupação, receita bruta e custos por carro, da Rentabilidade da Frota (./../frota/rentabilidade.js), a partir da
//    data de início da parceria. Repasse: NÃO existe regra cadastrada (percentuais da parceria a definir pelo dono,
//    PENDENCIAS P-19). Só o extrato de rentabilidade é mostrado; nenhum percentual é inventado.
//
// Isolamento: toda consulta é filtrada pela identidade da conta logada (cliente do CRM pelo documento da conta;
// motorista pelo CPF da conta + liberação ativa; proprietário pelos carros ligados a ele). Nada daqui aceita
// "customer_id" vindo do navegador. Documentação: docs/PORTAIS.md
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { requirePerm } from '../core/permissions.js';
import { scopeOf, assertVehicleInScope } from '../core/escopo.js'; // 210: proprietário do carro respeita o escopo de unidade
import { veCliente } from '../crm/carteira-197.js'; // 227: CNH do motorista respeita a restrição por carteira
import { isoDate, digits, normPhone, phoneVariants, isCpf, isCnpj } from '../core/validate.js';
import '../crm/customers.js'; // 004: customers, customer_drivers (antes da 058)
import { anonymizeHooks } from '../crm/hooks.js';
import { encrypt, decrypt, sniffMime } from '../crm/documents.js';
import { STATUS as VEHICLE_STATUS, USE_KINDS, alertsOf, today } from '../frota/store.js'; // 030
import { FINE_STATUS, CHARGE as FINE_CHARGE } from '../frota/multas.js';
import { profitability, period as rentPeriod, today as rentToday } from '../frota/rentabilidade.js';
import { activeItems as checklistItems, createDriverInspection, ITEM_STATUS as CHECK_STATUS, FUEL as FUEL_LEVELS, POSITIONS as PHOTO_POSITIONS, DRIVER_MAX_PHOTOS, REVIEW_STATUS } from '../frota/vistoria.js'; // 101: checklist de retirada pelo celular
import * as store from './store.js';

migration('058_portais', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS portal_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                      -- frota | proprietario
    customer_id INTEGER NOT NULL,            -- cadastro do CRM (a conta do site entra com o mesmo CPF/CNPJ)
    active INTEGER NOT NULL DEFAULT 1,
    note TEXT,
    enabled_by INTEGER, enabled_at INTEGER,
    disabled_by INTEGER, disabled_at INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_portal_profiles ON portal_profiles(company_id, kind, customer_id);`);
  // motoristas: os "condutores autorizados" do CRM ganham o acesso ao site (liberado pelo cliente de frota ou pela equipe)
  const add = (t, c, def) => { if (!hasColumn(t, c)) d.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`); };
  add('customer_drivers', 'portal_access', 'INTEGER NOT NULL DEFAULT 0');
  add('customer_drivers', 'portal_granted_at', 'INTEGER');
  add('customer_drivers', 'portal_granted_by', 'TEXT');   // conta:<id> (cliente pelo site) | usuario:<id> (equipe)
  add('customer_drivers', 'portal_revoked_at', 'INTEGER');
  add('customer_drivers', 'vehicle_id', 'INTEGER');       // carro atribuído pelo cliente (vale enquanto o carro está com ele)
  add('customer_drivers', 'source', "TEXT NOT NULL DEFAULT 'equipe'"); // equipe | portal
  add('customer_drivers', 'updated_at', 'INTEGER');
  add('customer_drivers', 'doc_file', 'TEXT');            // CNH enviada pelo cliente (cifrada em DATA_DIR/portais)
  add('customer_drivers', 'doc_name', 'TEXT');
  add('customer_drivers', 'doc_mime', 'TEXT');
  add('customer_drivers', 'doc_size', 'INTEGER');
  add('customer_drivers', 'doc_at', 'INTEGER');
  d.exec('CREATE INDEX IF NOT EXISTS idx_customer_drivers_cpf ON customer_drivers(company_id, cpf)');
  // proprietário/investidor do carro (parceria), definido pela equipe na Frota
  add('fleet_vehicles', 'owner_customer_id', 'INTEGER');
  add('fleet_vehicles', 'owner_since', 'TEXT');
  add('fleet_vehicles', 'owner_set_by', 'INTEGER');
  add('fleet_vehicles', 'owner_set_at', 'INTEGER');
  d.exec('CREATE INDEX IF NOT EXISTS idx_fleet_vehicles_owner ON fleet_vehicles(company_id, owner_customer_id)');
  // ocorrência comunicada por motorista: o cliente de frota acompanha
  add('portal_requests', 'fleet_customer_id', 'INTEGER');
});

export const PROFILE_KINDS = { frota: 'Cliente de frota (SAL FLEET CLIENT)', proprietario: 'Proprietário / investidor (SAL OWNER)' };
const { COMPANY } = store;
const DIR = path.join(DATA_DIR, 'portais');
const MAX_DOC = 10 * 1024 * 1024;
const DOC_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const br = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '');
const tsDay = (ts) => (ts ? new Date((Number(ts) - 4 * 3600) * 1000).toISOString().slice(0, 10) : null);
const json = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// ---------------------------------------------------------------- identidade

/** Cadastro do CRM com o MESMO CPF/CNPJ da conta do site (o vínculo vale só pelo documento). */
export function customerOfAccount(a) {
  if (!a || a.audience !== 'cliente' || !a.doc) return null;
  return db.prepare('SELECT * FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL').get(COMPANY, a.doc) || null;
}
const profileOf = (companyId, kind, customerId) => db.prepare('SELECT * FROM portal_profiles WHERE company_id = ? AND kind = ? AND customer_id = ?').get(companyId, kind, customerId) || null;
const activeProfile = (kind, customerId) => profileOf(COMPANY, kind, customerId)?.active === 1;

/** Liberações de motorista ativas para o CPF da conta (pode ser motorista de mais de um cliente). */
function driverGrants(a) {
  if (!a || a.audience !== 'cliente' || !a.doc || !isCpf(a.doc)) return [];
  return db.prepare(`SELECT d.*, c.name AS client_name, c.trade_name AS client_trade, c.doc AS client_doc FROM customer_drivers d
      JOIN customers c ON c.id = d.customer_id AND c.company_id = d.company_id AND c.anonymized_at IS NULL
      JOIN portal_profiles p ON p.company_id = d.company_id AND p.kind = 'frota' AND p.customer_id = d.customer_id AND p.active = 1
    WHERE d.company_id = ? AND d.cpf = ? AND d.active = 1 AND d.portal_access = 1 ORDER BY d.portal_granted_at DESC, d.id`).all(COMPANY, a.doc);
}

const ownedVehicles = (customerId) => db.prepare("SELECT * FROM fleet_vehicles WHERE company_id = ? AND owner_customer_id = ? ORDER BY plate").all(COMPANY, customerId);

/** Perfis da conta logada (decide as abas do site). */
export function profilesOf(a) {
  const c = customerOfAccount(a);
  const frota = c && activeProfile('frota', c.id) ? { name: c.trade_name || c.name } : null;
  const owned = c && activeProfile('proprietario', c.id) ? ownedVehicles(c.id).length : 0;
  const grants = driverGrants(a);
  return {
    frota,
    proprietario: owned ? { vehicles: owned } : null,
    motorista: grants.length ? { clients: grants.map((g) => g.client_trade || g.client_name) } : null,
  };
}

function fleetClient(a) {
  const c = customerOfAccount(a);
  if (!c || !activeProfile('frota', c.id)) throw fail('SEM_PERFIL', 'Este acesso não tem o portal do cliente de frota. Fale com a SAL para liberar.', 403);
  return c;
}

// ---------------------------------------------------------------- cliente de frota: dados

const P = (c) => ({ cid: c.id, doc: c.doc, co: COMPANY, day: today() });
// pertence ao cliente: pelo cadastro do CRM ou, quando o lançamento não tem cadastro, pelo CPF/CNPJ
const OWN = (al) => `(${al}.customer_id = @cid OR (${al}.customer_id IS NULL AND @doc IS NOT NULL AND ${al}.doc = @doc))`;

/** Saídas em aberto (carro com o cliente agora). */
function currentUses(c) {
  return db.prepare(`SELECT u.*, v.plate, v.brand, v.model, v.version, v.year, v.color, v.category, v.km, v.km_at, v.status AS vehicle_status,
      v.rev_every_km, v.rev_every_months, v.last_rev_km, v.last_rev_date, v.ipva_due, v.licensing_due, v.insurance_due
    FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id
    WHERE u.company_id = @co AND ${OWN('u')} AND u.kind IN ('locacao','substituto') AND u.returned_at IS NULL AND u.start_date <= @day
    ORDER BY v.plate`).all(P(c));
}

function vehicleOut(u, drivers = []) {
  const a = alertsOf({ id: u.vehicle_id, km: u.km, status: u.vehicle_status, rev_every_km: u.rev_every_km, rev_every_months: u.rev_every_months, last_rev_km: u.last_rev_km, last_rev_date: u.last_rev_date, _use: u });
  return {
    vehicle_id: u.vehicle_id, use_id: u.id, plate: u.plate, model: [u.brand, u.model, u.version].filter(Boolean).join(' '), year: u.year, color: u.color, category: u.category,
    km: u.km, kind_label: USE_KINDS[u.kind] || u.kind, start_date: u.start_date, end_date: u.end_date, km_out: u.km_out, contract_ref: u.contract_ref,
    next_revision: a.next_revision,
    // só o que interessa ao cliente: revisão chegando e devolução atrasada (IPVA/seguro são da locadora)
    alerts: a.alerts.filter((x) => ['revisao', 'devolucao'].includes(x.kind) && x.level !== 'info').map((x) => ({ level: x.level, text: x.text })),
    drivers: drivers.filter((d) => d.vehicle_id === u.vehicle_id).map((d) => d.name),
  };
}

const clientDrivers = (c) => db.prepare('SELECT * FROM customer_drivers WHERE company_id = ? AND customer_id = ? ORDER BY active DESC, name').all(COMPANY, c.id);

export function fleetOverview(a) {
  const c = fleetClient(a);
  const uses = currentUses(c);
  const drivers = clientDrivers(c).filter((d) => d.active);
  return {
    client: { name: c.trade_name || c.name, doc: c.doc },
    vehicles: uses.map((u) => vehicleOut(u, drivers)),
    counts: {
      vehicles: uses.length,
      drivers: drivers.length,
      drivers_with_access: drivers.filter((d) => d.portal_access).length,
      fines_open: fleetFinesRows(c).filter((f) => ['aguardando_condutor', 'condutor_informado'].includes(f.status)).length,
      invoices_open: fleetInvoiceRows(c).filter((i) => i.status === 'emitida').length,
    },
  };
}

// ---- contratos
export function fleetContracts(a) {
  const c = fleetClient(a);
  const t = now();
  const rows = db.prepare(`SELECT k.id, k.number, k.base_number, k.renewal_seq, k.status, k.total_cents, k.created_at, k.accepted_at, k.signed_at,
      CAST(json_extract(k.data_json, '$.quote.period.start_at') AS INTEGER) AS start_at,
      CAST(json_extract(k.data_json, '$.quote.period.end_at') AS INTEGER) AS end_at,
      json_extract(k.data_json, '$.quote.vehicle') AS vehicle_json
    FROM contracts k WHERE k.company_id = ? AND k.customer_id = ? AND k.status != 'cancelado' ORDER BY k.created_at DESC LIMIT 200`).all(COMPANY, c.id);
  const LABEL = { emitido: 'Aguardando aceite/assinatura', aceito: 'Aceito', assinado: 'Assinado' };
  const lastOfBase = new Map();
  for (const r of rows) { const cur = lastOfBase.get(r.base_number); if (!cur || (r.renewal_seq || 1) > (cur.renewal_seq || 1)) lastOfBase.set(r.base_number, r); }
  return {
    list: rows.map((r) => {
      const v = json(r.vehicle_json);
      const last = lastOfBase.get(r.base_number)?.id === r.id;
      const ending = last && ['aceito', 'assinado'].includes(r.status) && r.end_at && r.end_at < t + 30 * 86400;
      return {
        id: r.id, number: r.number, base_number: r.base_number, renewal_seq: r.renewal_seq || 1, is_renewal: (r.renewal_seq || 1) > 1,
        status: r.status, status_label: LABEL[r.status] || r.status, total_cents: r.total_cents,
        start_date: tsDay(r.start_at), end_date: tsDay(r.end_at), vehicle: [v.brand, v.model, v.year].filter(Boolean).join(' ') || v.category || '',
        latest_in_series: last,
        renewal_hint: ending ? (r.end_at < t ? 'Vencido: fale com a SAL para renovar' : 'Termina em até 30 dias: abra uma solicitação para renovar') : null,
      };
    }),
  };
}

// ---- faturas e recibos (só as faturas com cobrança visível no Financeiro)
function fleetInvoiceRows(c) {
  return db.prepare(`SELECT i.id, i.number, i.status, i.issue_date, i.due_date, i.total_cents, i.contract_number, i.plate, i.competence, i.paid_at,
      e.razao AS entity_razao, e.cnpj AS entity_cnpj
    FROM invoices i JOIN legal_entities e ON e.id = i.entity_id JOIN fin_entries f ON f.id = i.fin_entry_id AND f.company_id = i.company_id
    WHERE i.company_id = @co AND (i.customer_id = @cid OR (i.customer_id IS NULL AND i.customer_doc = @doc)) AND i.status != 'cancelada' AND f.visible = 1
    ORDER BY i.issue_date DESC, i.id DESC LIMIT 300`).all(P(c));
}
export function fleetInvoices(a) {
  const c = fleetClient(a);
  const inv = fleetInvoiceRows(c);
  const ids = inv.map((i) => i.id);
  const receipts = ids.length ? db.prepare(`SELECT r.id, r.number, r.invoice_id, r.amount_cents, r.paid_at, r.method, r.description FROM receipts r
    WHERE r.company_id = ? AND r.status = 'emitido' AND r.invoice_id IN (${ids.map(() => '?').join(',')}) ORDER BY r.paid_at DESC, r.id DESC`).all(COMPANY, ...ids) : [];
  const t = today();
  const LABEL = { emitida: 'A pagar', paga: 'Paga' };
  return {
    invoices: inv.map((i) => {
      const received = receipts.filter((r) => r.invoice_id === i.id).reduce((s, r) => s + r.amount_cents, 0);
      const overdue = i.status === 'emitida' && i.due_date < t;
      return { id: i.id, number: i.number, issuer: i.entity_razao, status: i.status, status_label: overdue ? 'Vencida' : LABEL[i.status] || i.status, overdue,
        issue_date: i.issue_date, due_date: i.due_date, total_cents: i.total_cents, received_cents: received, contract_number: i.contract_number, plate: i.plate, competence: i.competence, paid_at: i.paid_at };
    }),
    receipts: receipts.map((r) => ({ id: r.id, number: r.number, invoice_number: inv.find((i) => i.id === r.invoice_id)?.number, amount_cents: r.amount_cents, paid_at: r.paid_at, description: r.description })),
  };
}

/** Página para imprimir/salvar PDF da fatura ou do recibo (só se for do cliente e visível). */
export async function fleetPrint(a, kind, id) {
  const c = fleetClient(a);
  const inv = fleetInvoiceRows(c);
  const { publicPrintPage } = await import('../faturamento.js');
  if (kind === 'fatura') {
    if (!inv.some((i) => i.id === Number(id))) throw fail('NAO_ENCONTRADO', 'Fatura não encontrada', 404);
  } else {
    const r = db.prepare("SELECT invoice_id FROM receipts WHERE id = ? AND company_id = ? AND status = 'emitido'").get(Number(id), COMPANY);
    if (!r || !inv.some((i) => i.id === r.invoice_id)) throw fail('NAO_ENCONTRADO', 'Recibo não encontrado', 404);
  }
  audit(COMPANY, { type: 'portal', id: a.id }, kind === 'fatura' ? 'portal.fatura_vista' : 'portal.recibo_visto', kind === 'fatura' ? 'invoice' : 'receipt', Number(id), {});
  return publicPrintPage(COMPANY, kind, Number(id));
}

// ---- multas (as que a equipe já atribuiu e avisou: "recebida" ainda está em conferência)
function fleetFinesRows(c) {
  if (!has('fleet_fines')) return [];
  return db.prepare(`SELECT f.* FROM fleet_fines f WHERE f.company_id = @co AND ${OWN('f')} AND f.status != 'recebida' ORDER BY f.infraction_date DESC, f.id DESC LIMIT 300`).all(P(c));
}
export function fleetFines(a) {
  const c = fleetClient(a);
  const protos = new Map(db.prepare("SELECT id, protocol FROM portal_requests WHERE company_id = ? AND type = 'multa'").all(COMPANY).map((r) => [r.id, r.protocol]));
  return {
    list: fleetFinesRows(c).map((f) => ({
      id: f.id, plate: f.plate, ait: f.ait, organ: f.organ, infraction_date: f.infraction_date, infraction_time: f.infraction_time, place: f.place, description: f.description,
      points: f.points, amount_cents: f.amount_cents, status: f.status, status_label: FINE_STATUS[f.status] || f.status,
      indication_due: ['aguardando_condutor', 'condutor_informado'].includes(f.status) ? f.indication_due : null,
      driver_name: f.driver_name, indicated_at: f.indicated_at,
      charge_label: ['cobrar', 'cobrada', 'recebida', 'nao_cobrar'].includes(f.charge) ? FINE_CHARGE[f.charge] : null,
      charged_cents: ['cobrar', 'cobrada', 'recebida'].includes(f.charge) ? (f.charged_cents ?? f.amount_cents) : null,
      protocol: f.portal_request_id ? protos.get(f.portal_request_id) || null : null,
    })),
  };
}

// ---- pedágios repassados (conta a receber criada E visível para o cliente)
export function fleetTolls(a) {
  const c = fleetClient(a);
  if (!has('fleet_tolls')) return { list: [], total_cents: 0 };
  const list = db.prepare(`SELECT t.id, t.plate, t.date, t.time, t.plaza, t.amount_cents, f.status AS fin_status, f.ref, f.due_date FROM fleet_tolls t
      JOIN fin_entries f ON f.id = t.fin_entry_id AND f.company_id = t.company_id
    WHERE t.company_id = @co AND ${OWN('t')} AND t.status = 'ativo' AND t.charge = 'repassado' AND f.visible = 1 AND f.status != 'cancelado'
    ORDER BY t.date DESC, t.id DESC LIMIT 500`).all(P(c)).map((t) => ({ ...t, fin_status_label: t.fin_status === 'pago' ? 'Pago' : 'Em aberto' }));
  return { list, total_cents: list.reduce((s, t) => s + t.amount_cents, 0) };
}

// ---- agenda: entregas/retiradas, devoluções previstas e manutenções dos carros com o cliente
function agendaFor(c, { vehicleId = null } = {}) {
  const day = today();
  const until = addDays(day, 90);
  const uses = currentUses(c).filter((u) => !vehicleId || u.vehicle_id === vehicleId);
  const vids = uses.map((u) => u.vehicle_id);
  const items = [];
  for (const u of uses) if (u.end_date) items.push({ kind: 'devolucao', label: 'Devolução prevista', date: u.end_date, time: null, plate: u.plate, status: u.end_date < day ? 'atrasada' : 'prevista' });
  if (has('fleet_logistics')) {
    const contractIds = db.prepare('SELECT id FROM contracts WHERE company_id = ? AND customer_id = ?').pluck().all(COMPANY, c.id);
    const resvIds = has('reservation_requests') ? db.prepare(`SELECT id FROM reservation_requests WHERE company_id = ? AND (customer_id = ? OR (? IS NOT NULL AND customer_doc = ?))`).pluck().all(COMPANY, c.id, c.doc, c.doc) : [];
    const rows = db.prepare(`SELECT l.* FROM fleet_logistics l WHERE l.company_id = ? AND l.status IN ('agendada','em_rota') AND l.date <= ? ORDER BY l.date, l.time`).all(COMPANY, until);
    for (const l of rows) {
      const mine = (l.contract_id && contractIds.includes(l.contract_id)) || (l.reservation_id && resvIds.includes(l.reservation_id))
        // sem contrato/reserva: vale o carro que está com o cliente, a partir da saída
        || (!l.contract_id && !l.reservation_id && l.vehicle_id && uses.some((u) => u.vehicle_id === l.vehicle_id && l.date >= u.start_date));
      if (!mine || (vehicleId && l.vehicle_id !== vehicleId)) continue;
      items.push({ kind: l.kind, label: l.kind === 'entrega' ? 'Entrega do carro' : 'Retirada do carro', date: l.date, time: l.time, plate: l.plate, place: l.place, status: l.status === 'em_rota' ? 'em rota' : 'agendada' });
    }
  }
  if (vids.length) {
    const ph = vids.map(() => '?').join(',');
    for (const s of db.prepare(`SELECT s.date, s.kind, v.plate FROM fleet_services s JOIN fleet_vehicles v ON v.id = s.vehicle_id WHERE s.company_id = ? AND s.status = 'agendada' AND s.vehicle_id IN (${ph}) AND s.date <= ?`).all(COMPANY, ...vids, until)) {
      items.push({ kind: 'manutencao', label: s.kind === 'revisao' ? 'Revisão agendada' : 'Manutenção agendada', date: s.date, time: null, plate: s.plate, status: s.date < day ? 'atrasada' : 'agendada' });
    }
    if (has('fleet_work_orders')) {
      for (const o of db.prepare(`SELECT o.plate, o.kind, o.status, o.opened_date, o.expected_return FROM fleet_work_orders o WHERE o.company_id = ? AND o.vehicle_id IN (${ph}) AND o.status IN ('aberta','orcamento','aprovada','em_execucao')`).all(COMPANY, ...vids)) {
        items.push({ kind: 'manutencao', label: o.status === 'em_execucao' ? 'Em manutenção' : 'Manutenção programada', date: o.expected_return || o.opened_date, time: null, plate: o.plate, status: o.expected_return ? 'previsão de retorno' : 'aberta' });
      }
    }
  }
  items.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : String(x.time || '') < String(y.time || '') ? -1 : 1));
  return { today: day, items };
}
export function fleetAgenda(a) { return agendaFor(fleetClient(a)); }

// ---- ocorrências comunicadas pelos motoristas do cliente
export function fleetIncidents(a) {
  const c = fleetClient(a);
  return {
    list: db.prepare('SELECT protocol, plate, status, summary, name, created_at, updated_at FROM portal_requests WHERE company_id = ? AND fleet_customer_id = ? ORDER BY created_at DESC LIMIT 100').all(COMPANY, c.id)
      .map((r) => ({ protocol: r.protocol, plate: r.plate, driver: r.name, summary: r.summary, status_label: store.STATUSES[r.status] || r.status, created_at: r.created_at })),
  };
}

// ---- relatório de uso (CSV)
const csvCell = (v) => { const s = v == null ? '' : String(v); return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const dayDiff = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000) + 1;
export function fleetUsageCsv(a, { from, to } = {}) {
  const c = fleetClient(a);
  const end = isoDate(to) || today();
  const start = isoDate(from) || addDays(end, -364);
  if (start > end) throw fail('PERIODO_INVALIDO', 'Período inválido');
  const rows = db.prepare(`SELECT u.*, v.plate, v.brand, v.model, v.year FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id
    WHERE u.company_id = @co AND ${OWN('u')} AND u.kind IN ('locacao','substituto') AND u.start_date <= @end AND COALESCE(u.returned_at, '9999-12-31') >= @start
    ORDER BY u.start_date, v.plate`).all({ ...P(c), start, end });
  const head = ['Placa', 'Veículo', 'Tipo', 'Saída', 'Devolução prevista', 'Devolvido em', 'Km na saída', 'Km na devolução', 'Km rodados', 'Dias no período', 'Contrato/reserva'];
  const lines = rows.map((u) => {
    const uEnd = u.returned_at || (end < today() ? end : today());
    const a1 = u.start_date > start ? u.start_date : start; const b1 = uEnd < end ? uEnd : end;
    return [u.plate, [u.brand, u.model, u.year].filter(Boolean).join(' '), USE_KINDS[u.kind] || u.kind, br(u.start_date), br(u.end_date), br(u.returned_at),
      u.km_out ?? '', u.km_in ?? '', u.km_in != null && u.km_out != null ? u.km_in - u.km_out : '', a1 <= b1 ? dayDiff(a1, b1) : 0, u.contract_ref || ''].map(csvCell).join(';');
  });
  audit(COMPANY, { type: 'portal', id: a.id }, 'portal.relatorio_uso', 'customer', c.id, { from: start, to: end, rows: rows.length });
  return { name: `uso-frota-${start}-a-${end}.csv`, csv: `﻿${[head.join(';'), ...lines].join('\r\n')}\r\n` };
}

// ---------------------------------------------------------------- cliente de frota: motoristas

function driverOut(d, vehicles) {
  const v = vehicles.find((x) => x.vehicle_id === d.vehicle_id);
  return {
    id: d.id, name: d.name, cpf: d.cpf, cnh_number: d.cnh_number, cnh_category: d.cnh_category, cnh_expires: d.cnh_expires, phone: d.phone,
    active: !!d.active, portal_access: !!d.portal_access, portal_granted_at: d.portal_granted_at, portal_revoked_at: d.portal_revoked_at,
    cnh_expired: !!(d.cnh_expires && d.cnh_expires < today()),
    vehicle: v ? { id: v.vehicle_id, plate: v.plate } : null,
    has_doc: !!d.doc_file, doc_name: d.doc_file ? d.doc_name : null, source: d.source,
  };
}
export function fleetDrivers(a) {
  const c = fleetClient(a);
  const vehicles = currentUses(c).map((u) => ({ vehicle_id: u.vehicle_id, plate: u.plate }));
  return { list: clientDrivers(c).map((d) => driverOut(d, vehicles)), vehicles };
}
function clientDriver(c, id) {
  const d = db.prepare('SELECT * FROM customer_drivers WHERE id = ? AND company_id = ? AND customer_id = ?').get(Number(id), COMPANY, c.id);
  if (!d) throw fail('NAO_ENCONTRADO', 'Motorista não encontrado', 404);
  return d;
}
function driverFields(b, cur = {}) {
  const name = txt(b.name ?? cur.name, 160);
  if (!name) throw fail('NOME_OBRIGATORIO', 'Informe o nome do motorista');
  const cpf = digits(b.cpf ?? cur.cpf) || null;
  if (!cpf || !isCpf(cpf)) throw fail('CPF_INVALIDO', 'Informe um CPF válido');
  const expRaw = b.cnh_expires ?? cur.cnh_expires;
  const exp = expRaw ? isoDate(expRaw) : null;
  if (expRaw && !exp) throw fail('DATA_INVALIDA', 'Validade da CNH inválida');
  const phoneRaw = b.phone ?? cur.phone;
  const phone = phoneRaw ? normPhone(phoneRaw) : null;
  if (phoneRaw && !phone) throw fail('TELEFONE_INVALIDO', 'WhatsApp inválido (com DDD)');
  return { name, cpf, cnh_number: digits(b.cnh_number ?? cur.cnh_number).slice(0, 20) || null, cnh_category: txt(b.cnh_category ?? cur.cnh_category, 5)?.toUpperCase() || null, cnh_expires: exp, phone };
}
const portalActor = (a) => ({ type: 'portal', id: a.id });

export function fleetSaveDriver(a, id, b = {}) {
  const c = fleetClient(a);
  const t = now();
  if (id) {
    const cur = clientDriver(c, id);
    const f = driverFields(b, cur);
    // trocar o CPF ou o WhatsApp de quem tem acesso exige liberar de novo (evita repassar o acesso sem perceber)
    const reset = cur.portal_access && (f.cpf !== cur.cpf || f.phone !== cur.phone);
    db.prepare(`UPDATE customer_drivers SET name = ?, cpf = ?, cnh_number = ?, cnh_category = ?, cnh_expires = ?, phone = ?, updated_at = ?,
      portal_access = CASE WHEN ? THEN 0 ELSE portal_access END, portal_revoked_at = CASE WHEN ? THEN ? ELSE portal_revoked_at END WHERE id = ?`)
      .run(f.name, f.cpf, f.cnh_number, f.cnh_category, f.cnh_expires, f.phone, t, reset ? 1 : 0, reset ? 1 : 0, t, cur.id);
    audit(COMPANY, portalActor(a), 'portal.motorista_editado', 'customer_driver', cur.id, { customer: c.id, acesso_suspenso: !!reset });
    return fleetDrivers(a);
  }
  const f = driverFields(b);
  if (db.prepare('SELECT 1 FROM customer_drivers WHERE company_id = ? AND customer_id = ? AND cpf = ? AND active = 1').get(COMPANY, c.id, f.cpf)) throw fail('JA_CADASTRADO', 'Este CPF já está na sua lista de motoristas');
  const nid = Number(db.prepare(`INSERT INTO customer_drivers (company_id, customer_id, name, cpf, cnh_number, cnh_category, cnh_expires, phone, active, source, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'portal', ?, ?)`).run(COMPANY, c.id, f.name, f.cpf, f.cnh_number, f.cnh_category, f.cnh_expires, f.phone, t, t).lastInsertRowid);
  audit(COMPANY, portalActor(a), 'portal.motorista_cadastrado', 'customer_driver', nid, { customer: c.id });
  return fleetDrivers(a);
}

/** Libera ou revoga o acesso do motorista ao site (pelo CPF dele). */
function setDriverAccess(companyId, d, grant, by, actor) {
  const t = now();
  if (grant) {
    if (!d.active) throw fail('MOTORISTA_INATIVO', 'Reative o motorista antes de liberar o acesso');
    if (!d.cpf || !isCpf(d.cpf)) throw fail('CPF_INVALIDO', 'O motorista precisa ter CPF válido para entrar no site');
    if (!d.phone) throw fail('SEM_WHATSAPP', 'Informe o WhatsApp do motorista: o código de acesso vai para ele');
    // decisão do dono (dez/2026): o código vai para o celular DO MOTORISTA, nunca para o do cliente de frota
    const fleetPhone = normPhone(db.prepare('SELECT phone FROM customers WHERE id = ?').pluck().get(d.customer_id));
    const mine = normPhone(d.phone);
    if (fleetPhone && mine && phoneVariants(fleetPhone).some((v) => phoneVariants(mine).includes(v))) throw fail('WHATSAPP_DO_CLIENTE', 'Este WhatsApp é o da empresa (cliente de frota). Informe o celular do próprio motorista: o código de acesso vai para ele.');
    db.prepare('UPDATE customer_drivers SET portal_access = 1, portal_granted_at = ?, portal_granted_by = ?, portal_revoked_at = NULL, updated_at = ? WHERE id = ?').run(t, by, t, d.id);
  } else {
    db.prepare('UPDATE customer_drivers SET portal_access = 0, portal_revoked_at = ?, updated_at = ? WHERE id = ?').run(t, t, d.id);
  }
  audit(companyId, actor, grant ? 'portal.motorista_acesso_liberado' : 'portal.motorista_acesso_revogado', 'customer_driver', d.id, { customer: d.customer_id, por: by });
}
export function fleetDriverAccess(a, id, grant) {
  const c = fleetClient(a);
  setDriverAccess(COMPANY, clientDriver(c, id), !!grant, `conta:${a.id}`, portalActor(a));
  return fleetDrivers(a);
}

/** Atribui um dos carros que estão com o cliente ao motorista (ou tira). */
export function fleetDriverVehicle(a, id, vehicleId) {
  const c = fleetClient(a);
  const d = clientDriver(c, id);
  const vid = vehicleId ? Number(vehicleId) : null;
  if (vid && !currentUses(c).some((u) => u.vehicle_id === vid)) throw fail('VEICULO_INVALIDO', 'Escolha um carro que está com a sua empresa agora');
  db.prepare('UPDATE customer_drivers SET vehicle_id = ?, updated_at = ? WHERE id = ?').run(vid, now(), d.id);
  audit(COMPANY, portalActor(a), 'portal.motorista_carro', 'customer_driver', d.id, { customer: c.id, vehicle: vid });
  return fleetDrivers(a);
}

/** Tira o motorista da lista (fica inativo, sem acesso; nada é apagado). */
export function fleetDriverActive(a, id, active) {
  const c = fleetClient(a);
  const d = clientDriver(c, id);
  const t = now();
  if (active) db.prepare('UPDATE customer_drivers SET active = 1, updated_at = ? WHERE id = ?').run(t, d.id);
  else db.prepare('UPDATE customer_drivers SET active = 0, portal_access = 0, portal_revoked_at = CASE WHEN portal_access = 1 THEN ? ELSE portal_revoked_at END, vehicle_id = NULL, updated_at = ? WHERE id = ?').run(t, t, d.id);
  audit(COMPANY, portalActor(a), active ? 'portal.motorista_reativado' : 'portal.motorista_desativado', 'customer_driver', d.id, { customer: c.id });
  return fleetDrivers(a);
}

// ---- CNH do motorista (arquivo cifrado; não sobrescreve sem guardar quando foi enviado)
export function fleetDriverDoc(a, id, file) {
  const c = fleetClient(a);
  const d = clientDriver(c, id);
  if (!file?.buffer?.length) throw fail('SEM_ARQUIVO', 'Escolha a foto ou o PDF da CNH');
  if (file.buffer.length > MAX_DOC) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 10 MB');
  const mime = sniffMime(file.buffer);
  if (!DOC_MIMES.includes(mime)) throw fail('ARQUIVO_INVALIDO', 'Envie PDF ou imagem (JPG, PNG ou WEBP)');
  fs.mkdirSync(DIR, { recursive: true });
  const name = `cnh-c${c.id}-d${d.id}-${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `portais:${name}`));
  // o arquivo anterior continua no disco (nada é apagado); o cadastro aponta para o novo
  db.prepare('UPDATE customer_drivers SET doc_file = ?, doc_name = ?, doc_mime = ?, doc_size = ?, doc_at = ?, updated_at = ? WHERE id = ?')
    .run(name, txt(file.originalname, 120) || (mime === 'application/pdf' ? 'cnh.pdf' : 'cnh'), mime, file.buffer.length, now(), now(), d.id);
  audit(COMPANY, portalActor(a), 'portal.motorista_cnh_enviada', 'customer_driver', d.id, { customer: c.id, previous: d.doc_file || null });
  return fleetDrivers(a);
}
function readDriverDoc(d) {
  if (!d.doc_file) throw fail('NAO_ENCONTRADO', 'Nenhum documento enviado', 404);
  const full = path.join(DIR, path.basename(d.doc_file));
  if (!fs.existsSync(full)) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado', 404);
  return { buffer: decrypt(fs.readFileSync(full), `portais:${path.basename(d.doc_file)}`), mime: d.doc_mime, name: d.doc_name || 'cnh' };
}
export function fleetDriverDocFile(a, id) { return readDriverDoc(clientDriver(fleetClient(a), id)); }

// ---------------------------------------------------------------- motorista (DRIVER)

function driverCtx(a) {
  const grants = driverGrants(a);
  if (!grants.length) throw fail('SEM_PERFIL', 'Este acesso não tem o perfil de motorista (ou o acesso foi revogado pela empresa).', 403);
  return grants;
}

/** Carro atribuído ao motorista, enquanto está com o cliente que liberou o acesso. */
function assignedUse(g) {
  if (!g.vehicle_id) return null;
  const c = { id: g.customer_id, doc: g.client_doc };
  return currentUses(c).find((u) => u.vehicle_id === g.vehicle_id) || null;
}

export function driverView(a) {
  const grants = driverCtx(a);
  return {
    assignments: grants.map((g) => {
      const u = assignedUse(g);
      let inspections = [];
      if (u && has('fleet_inspections')) {
        inspections = db.prepare(`SELECT i.id, i.kind, i.km, i.fuel, i.items, i.created_at, i.source, i.driver_id, i.review_status FROM fleet_inspections i WHERE i.company_id = ? AND i.vehicle_id = ? AND (i.use_id = ? OR i.created_at >= ?) ORDER BY i.created_at DESC LIMIT 10`)
          .all(COMPANY, u.vehicle_id, u.id, Math.floor(Date.parse(`${u.start_date}T00:00:00-04:00`) / 1000))
          .map((i) => {
            const items = json(i.items);
            const notes = Object.values(items).filter((x) => x && x.s && x.s !== 'ok').length;
            const FUEL = ['Vazio', '1/8', '1/4', '3/8', '1/2', '5/8', '3/4', '7/8', 'Cheio'];
            return { kind: { saida: 'Saída', devolucao: 'Devolução', avulsa: 'Vistoria avulsa' }[i.kind] || i.kind, km: i.km, fuel: i.fuel != null ? FUEL[i.fuel] || null : null, observations: notes, created_at: i.created_at,
              by_driver: i.source === 'motorista', review: i.source === 'motorista' && i.review_status ? REVIEW_STATUS[i.review_status] : null, mine: i.source === 'motorista' && i.driver_id === g.id };
          });
      }
      return {
        driver_id: g.id, client: g.client_trade || g.client_name,
        cnh_expires: g.cnh_expires, cnh_expired: !!(g.cnh_expires && g.cnh_expires < today()),
        vehicle: u ? { plate: u.plate, model: [u.brand, u.model, u.version].filter(Boolean).join(' '), year: u.year, color: u.color, km: u.km, end_date: u.end_date,
          next_revision: alertsOf({ id: u.vehicle_id, km: u.km, status: u.vehicle_status, rev_every_km: u.rev_every_km, rev_every_months: u.rev_every_months, last_rev_km: u.last_rev_km, last_rev_date: u.last_rev_date, _use: u }).next_revision } : null,
        inspections,
        agenda: u ? agendaFor({ id: g.customer_id, doc: g.client_doc }, { vehicleId: u.vehicle_id }).items : [],
        // 101: checklist de retirada pelo celular (só com carro atribuído; um envio pendente por retirada)
        checkout_pending: !!(u && has('fleet_inspections') && db.prepare("SELECT 1 FROM fleet_inspections WHERE company_id = ? AND use_id = ? AND driver_id = ? AND source = 'motorista' AND review_status = 'pendente'").get(COMPANY, u.id, g.id)),
      };
    }),
    incident_types: store.TYPES.avaria.fields.find((f) => f.k === 'kind')?.opts || [],
    checklist: { items: checklistItems(COMPANY, { forDriver: true }), status: CHECK_STATUS, fuel: FUEL_LEVELS, positions: PHOTO_POSITIONS, max_photos: DRIVER_MAX_PHOTOS },
  };
}

/**
 * 101 — Checklist de retirada pelo celular: o motorista marca o checklist da empresa (itens "do motorista"), km,
 * combustível e fotos do carro que está com ele. Grava uma vistoria de SAÍDA "aguardando conferência" para a equipe
 * (src/frota/vistoria.js). Nada é fechado aqui: não muda o km do carro, não abre nem fecha saída, não cobra nada.
 */
export function driverChecklist(a, b = {}, files = []) {
  const grants = driverCtx(a);
  const g = grants.find((x) => x.id === Number(b.driver_id)) || (grants.length === 1 ? grants[0] : null);
  if (!g) throw fail('ESCOLHA_EMPRESA', 'Escolha a empresa do carro');
  const u = assignedUse(g);
  if (!u) throw fail('SEM_CARRO', 'Nenhum carro atribuído a você agora. Fale com a sua empresa ou com a SAL pelo WhatsApp.', 400);
  const x = createDriverInspection(COMPANY, { vehicleId: u.vehicle_id, useId: u.id, driverId: g.id, name: g.name }, b, files);
  audit(COMPANY, portalActor(a), 'portal.motorista_checklist', 'fleet_inspection', x.id, { plate: u.plate, driver: g.id, fotos: x.photos.length });
  return { ok: true, plate: u.plate, photos: x.photos.length, status: REVIEW_STATUS.pendente };
}

/**
 * Motorista comunica uma ocorrência: vira uma solicitação "Avaria, batida ou sinistro" (mesmo fluxo do site),
 * ligada ao cliente de frota. A equipe analisa e decide (sinistro, OS, cobrança). Nada é decidido aqui.
 */
export async function driverIncident(a, b = {}, files = [], meta = {}) {
  const grants = driverCtx(a);
  const g = grants.find((x) => x.id === Number(b.driver_id)) || (grants.length === 1 ? grants[0] : null);
  if (!g) throw fail('ESCOLHA_EMPRESA', 'Escolha a empresa do carro');
  const u = assignedUse(g);
  if (!u) throw fail('SEM_CARRO', 'Nenhum carro atribuído a você agora. Fale com a sua empresa ou com a SAL pelo WhatsApp.', 400);
  const client = g.client_trade || g.client_name;
  const body = {
    type: 'avaria', name: a.name || g.name, phone: String(a.phone || g.phone || '').replace(/^55/, ''), email: a.email || '', doc: a.doc,
    plate: u.plate, when: b.when, location: b.location, kind: b.kind, third_party: b.third_party, third_party_info: b.third_party_info, bo: b.bo,
    details: `[Motorista autorizado de ${client}] ${String(b.details || '').trim()}`.slice(0, 3000), consent: '1',
  };
  const r = await store.createRequest(body, files, { ...meta, account: a });
  db.prepare('UPDATE portal_requests SET fleet_customer_id = ? WHERE company_id = ? AND protocol = ?').run(g.customer_id, COMPANY, r.protocol);
  audit(COMPANY, portalActor(a), 'portal.motorista_ocorrencia', 'customer', g.customer_id, { protocol: r.protocol, plate: u.plate });
  return { protocol: r.protocol, status: r.status, label: r.label };
}

// ---------------------------------------------------------------- proprietário (OWNER)

export function ownerView(a, { preset = '90', from, to } = {}) {
  const c = customerOfAccount(a);
  if (!c || !activeProfile('proprietario', c.id)) throw fail('SEM_PERFIL', 'Este acesso não tem o portal do proprietário.', 403);
  const cars = ownedVehicles(c.id);
  if (!cars.length) throw fail('SEM_PERFIL', 'Nenhum carro ligado a você na frota da SAL.', 403);
  // 216 (P-212e): antes a rentabilidade da FROTA INTEIRA era calculada uma vez só para validar o período e mais uma vez
  // para CADA carro do proprietário (30 carros = 31 cálculos da frota: 0,7 s em 90 dias e 2,5 s em um ano, com dois anos
  // de dados). Agora o período é validado pela mesma função que a rentabilidade usa (rentPeriod) e os carros com o mesmo
  // início de parceria são calculados juntos, só eles (`only`). A linha de cada carro é a mesma: `only` só escolhe quais
  // carros saem na lista, não muda a conta de nenhum (test/216-a compara com o cálculo carro a carro).
  const pr = rentPeriod({ preset: String(preset), from, to }); // valida e devolve o período
  const hoje = rentToday();
  const base = { from: pr.from, to: pr.to < hoje ? pr.to : hoje };
  // a parceria começa em owner_since: antes disso o carro não era do investidor
  const inicioDe = (v) => (v.owner_since && v.owner_since > base.from ? v.owner_since : base.from);
  const porInicio = new Map();
  for (const v of cars) { const pFrom = inicioDe(v); if (pFrom > base.to) continue; if (!porInicio.has(pFrom)) porInicio.set(pFrom, new Set()); porInicio.get(pFrom).add(v.id); }
  const linhas = new Map();
  for (const [pFrom, ids] of porInicio) for (const x of profitability(COMPANY, { from: pFrom, to: base.to, only: ids }).list) linhas.set(x.id, x);
  const list = cars.map((v) => {
    const pFrom = inicioDe(v);
    const row = pFrom <= base.to ? linhas.get(v.id) : null;
    return {
      plate: v.plate, model: [v.brand, v.model].filter(Boolean).join(' '), year: v.year, status_label: VEHICLE_STATUS[v.status] || v.status, owner_since: v.owner_since,
      from: pFrom, to: base.to,
      active_days: row?.active_days || 0, rented_days: row?.rented_days || 0, occupancy: row?.occupancy || 0, rentals: row?.rentals || 0, km: row?.km || 0,
      revenue_cents: row?.revenue_cents || 0,
      costs: {
        maintenance_cents: row?.maintenance_cents || 0, supplier_cents: row?.supplier_cents || 0, fuel_cents: row?.fuel_cents || 0, tolls_cents: row?.tolls_cents || 0,
        fines_cents: row?.fines_cents || 0, fixed_cents: row?.fixed_cents || 0,
      },
      costs_cents: row?.costs_cents || 0, result_cents: row?.result_cents || 0,
    };
  });
  const sum = (k) => list.reduce((s, x) => s + (x[k] || 0), 0);
  const act = sum('active_days');
  return {
    from: base.from, to: base.to,
    list,
    totals: { vehicles: list.length, revenue_cents: sum('revenue_cents'), costs_cents: sum('costs_cents'), result_cents: sum('result_cents'), occupancy: act ? sum('rented_days') / act : 0 },
    repasse: { defined: false, note: 'Repasse a definir: as regras da parceria (percentuais e prazos) ainda não foram cadastradas pela SAL. Este é só o extrato de rentabilidade dos seus carros.' },
  };
}

/**
 * Extrato mensal de uso (CSV) dos carros do proprietário, mês a mês (092): ocupação, locações, km, receita bruta e
 * custos de cada carro no mês escolhido (AAAA-MM; mês corrente vai até hoje). Os números são os mesmos do extrato
 * da tela (Rentabilidade da Frota). NÃO tem repasse: as regras da parceria não estão definidas (PENDENCIAS P-19).
 */
export function ownerMonthCsv(a, mes) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(mes || ''));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw fail('MES_INVALIDO', 'Escolha o mês (AAAA-MM)');
  const from = `${m[1]}-${m[2]}-01`;
  if (from > today()) throw fail('MES_INVALIDO', 'Mês ainda não começou');
  const last = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).toISOString().slice(0, 10);
  const to = last < today() ? last : today();
  const v = ownerView(a, { from, to });
  const money = (c) => (Number(c || 0) / 100).toFixed(2).replace('.', ',');
  const head = ['Placa', 'Veículo', 'Ano', 'Parceria desde', 'Período', 'Dias ativos', 'Dias alugado', 'Ocupação %', 'Locações', 'Km', 'Receita bruta (R$)',
    'Manutenção (R$)', 'Fornecedores (R$)', 'Combustível (R$)', 'Pedágios (R$)', 'Multas (R$)', 'Custos fixos (R$)', 'Custos (R$)', 'Resultado (R$)'];
  const lines = v.list.map((x) => [x.plate, x.model, x.year ?? '', br(x.owner_since), `${br(x.from)} a ${br(x.to)}`, x.active_days, x.rented_days, (x.occupancy * 100).toFixed(1).replace('.', ','),
    x.rentals, x.km, money(x.revenue_cents), money(x.costs.maintenance_cents), money(x.costs.supplier_cents), money(x.costs.fuel_cents), money(x.costs.tolls_cents),
    money(x.costs.fines_cents), money(x.costs.fixed_cents), money(x.costs_cents), money(x.result_cents)].map(csvCell).join(';'));
  lines.push(['TOTAL', `${v.totals.vehicles} carro(s)`, '', '', `${br(from)} a ${br(to)}`, '', '', (v.totals.occupancy * 100).toFixed(1).replace('.', ','), '', '',
    money(v.totals.revenue_cents), '', '', '', '', '', '', money(v.totals.costs_cents), money(v.totals.result_cents)].map(csvCell).join(';'));
  lines.push(csvCell(v.repasse.note));
  const c = customerOfAccount(a);
  audit(COMPANY, { type: 'portal', id: a.id }, 'portal.proprietario_extrato', 'customer', c?.id ?? null, { mes: `${m[1]}-${m[2]}`, carros: v.list.length });
  return { name: `extrato-carros-${m[1]}-${m[2]}.csv`, csv: `\ufeff${[head.join(';'), ...lines].join('\r\n')}\r\n` };
}

// ---------------------------------------------------------------- equipe (ZapDesk)

const staffCustomer = (cid, id) => {
  const c = db.prepare('SELECT * FROM customers WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw fail('NAO_ENCONTRADO', 'Cliente não encontrado', 404);
  return c;
};
const human = (actor) => { if (actor?.type !== 'user') throw Object.assign(new Error('Somente uma pessoa da equipe pode fazer isto.'), { status: 403, code: 'SO_HUMANO' }); };

/** Bloco "Portais do site" no cadastro do CRM. */
export function staffCustomerPortal(cid, actor, customerId) {
  requirePerm(actor, 'crm.ver');
  const c = staffCustomer(cid, customerId);
  const prof = (k) => { const p = profileOf(cid, k, c.id); return p ? { active: !!p.active, enabled_at: p.enabled_at, disabled_at: p.disabled_at, note: p.note } : { active: false }; };
  const acc = c.doc ? db.prepare("SELECT id, active, last_login_at FROM portal_accounts WHERE company_id = ? AND audience = 'cliente' AND doc = ?").get(cid, c.doc) : null;
  const plates = new Map(db.prepare('SELECT id, plate FROM fleet_vehicles WHERE company_id = ?').all(cid).map((v) => [v.id, v.plate]));
  return {
    single_company: cid === COMPANY, // o site é da empresa 1
    has_doc: !!c.doc,
    account: acc ? { active: !!acc.active, last_login_at: acc.last_login_at } : null,
    profiles: { frota: prof('frota'), proprietario: prof('proprietario') },
    kinds: PROFILE_KINDS,
    drivers: db.prepare('SELECT * FROM customer_drivers WHERE company_id = ? AND customer_id = ? ORDER BY active DESC, name').all(cid, c.id).map((d) => ({
      id: d.id, name: d.name, cpf: d.cpf, phone: d.phone, active: !!d.active, portal_access: !!d.portal_access, portal_granted_at: d.portal_granted_at, portal_granted_by: d.portal_granted_by,
      portal_revoked_at: d.portal_revoked_at, vehicle_plate: d.vehicle_id ? plates.get(d.vehicle_id) || null : null, has_doc: !!d.doc_file, source: d.source,
    })),
    owned_vehicles: db.prepare('SELECT id, plate, brand, model, owner_since FROM fleet_vehicles WHERE company_id = ? AND owner_customer_id = ? ORDER BY plate').all(cid, c.id),
  };
}

/** Liga/desliga um perfil do portal (cliente de frota / proprietário). Ação humana, auditada. */
export function staffSetProfile(cid, actor, customerId, kind, active, note) {
  human(actor);
  requirePerm(actor, 'crm.editar');
  if (!PROFILE_KINDS[kind]) throw fail('PERFIL_INVALIDO', 'Perfil inválido');
  const c = staffCustomer(cid, customerId);
  if (c.anonymized_at) throw fail('ANONIMIZADO', 'Cadastro anonimizado');
  if (active && !c.doc) throw fail('SEM_DOCUMENTO', 'Informe o CPF/CNPJ do cliente: é com ele que o cliente entra no site');
  const t = now();
  const cur = profileOf(cid, kind, c.id);
  const uid = actor.user?.id || null;
  if (!cur) {
    db.prepare(`INSERT INTO portal_profiles (company_id, kind, customer_id, active, note, enabled_by, enabled_at, disabled_by, disabled_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, kind, c.id, active ? 1 : 0, txt(note, 300), active ? uid : null, active ? t : null, active ? null : uid, active ? null : t, t, t);
  } else if (active) {
    db.prepare('UPDATE portal_profiles SET active = 1, note = COALESCE(?, note), enabled_by = ?, enabled_at = ?, updated_at = ? WHERE id = ?').run(txt(note, 300), uid, t, t, cur.id);
  } else {
    db.prepare('UPDATE portal_profiles SET active = 0, note = COALESCE(?, note), disabled_by = ?, disabled_at = ?, updated_at = ? WHERE id = ?').run(txt(note, 300), uid, t, t, cur.id);
  }
  audit(cid, { type: 'user', id: uid }, active ? 'portal.perfil_ligado' : 'portal.perfil_desligado', 'customer', c.id, { kind });
  return staffCustomerPortal(cid, actor, c.id);
}

/** A equipe também libera/revoga o acesso de um motorista do cliente (ex.: pedido por telefone). */
export function staffDriverAccess(cid, actor, customerId, driverId, grant) {
  human(actor);
  requirePerm(actor, 'crm.editar');
  const c = staffCustomer(cid, customerId);
  const d = db.prepare('SELECT * FROM customer_drivers WHERE id = ? AND company_id = ? AND customer_id = ?').get(Number(driverId), cid, c.id);
  if (!d) throw fail('NAO_ENCONTRADO', 'Motorista não encontrado', 404);
  setDriverAccess(cid, d, !!grant, `usuario:${actor.user?.id}`, { type: 'user', id: actor.user?.id });
  return staffCustomerPortal(cid, actor, c.id);
}

export function staffDriverDoc(cid, actor, driverId) {
  // 227 (P-210d): a CNH do motorista é só para PESSOA com a permissão de ver clientes. O Lion tem "crm.ver" para consultar
  // o cadastro, mas não abre documento: antes passava por esta conferência (só a rota, que exige sessão, o barrava).
  if (actor?.type !== 'user' || !actor.user?.id) throw Object.assign(new Error('Somente uma pessoa da equipe abre a CNH do motorista (o Lion e as automações não).'), { status: 403, code: 'SO_HUMANO' });
  requirePerm(actor, 'crm.ver');
  const d = db.prepare('SELECT * FROM customer_drivers WHERE id = ? AND company_id = ?').get(Number(driverId), cid);
  if (!d) throw fail('NAO_ENCONTRADO', 'Motorista não encontrado', 404);
  // 227: restrição por carteira (197) — motorista de cliente de outra carteira responde como motorista inexistente. A guarda
  // da rota só cobria /perfis/clientes/:id; este endereço (/perfis/motoristas/:driver/cnh) ficava de fora.
  if (!veCliente(cid, actor, d.customer_id)) throw fail('NAO_ENCONTRADO', 'Motorista não encontrado', 404);
  audit(cid, { type: 'user', id: actor.user?.id }, 'portal.motorista_cnh_vista', 'customer_driver', d.id, {});
  return readDriverDoc(d);
}

/** Proprietário do carro (Frota › veículo). */
export function staffVehicleOwner(cid, actor, vehicleId) {
  requirePerm(actor, 'frota.ver');
  const v = db.prepare('SELECT id, plate, owner_customer_id, owner_since, owner_set_at FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(vehicleId), cid);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), v.id); // 210: carro de outra unidade = 404 para o funcionário restrito
  const c = v.owner_customer_id ? db.prepare('SELECT id, name, doc FROM customers WHERE id = ? AND company_id = ?').get(v.owner_customer_id, cid) : null;
  return {
    vehicle_id: v.id, plate: v.plate, owner: c ? { customer_id: c.id, name: c.name, doc: c.doc } : null, owner_since: v.owner_since, owner_set_at: v.owner_set_at,
    portal_active: c ? profileOf(cid, 'proprietario', c.id)?.active === 1 : false,
  };
}

/** Define (pelo CPF/CNPJ de um cadastro do CRM) ou tira o proprietário/investidor do carro. Ação humana, auditada. */
export function staffSetVehicleOwner(cid, actor, vehicleId, b = {}) {
  human(actor);
  requirePerm(actor, 'frota.editar');
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(vehicleId), cid);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), v.id); // 210: o restrito às suas unidades não troca o proprietário de carro de outra unidade
  const t = now();
  const doc = digits(b.doc);
  if (!doc) {
    db.prepare('UPDATE fleet_vehicles SET owner_customer_id = NULL, owner_since = NULL, owner_set_by = ?, owner_set_at = ?, updated_at = ? WHERE id = ?').run(actor.user?.id || null, t, t, v.id);
    audit(cid, { type: 'user', id: actor.user?.id }, 'frota.proprietario_removido', 'fleet_vehicle', v.id, { antes: v.owner_customer_id });
    return staffVehicleOwner(cid, actor, v.id);
  }
  if (!isCpf(doc) && !isCnpj(doc)) throw fail('DOCUMENTO_INVALIDO', 'CPF ou CNPJ inválido');
  const c = db.prepare('SELECT id FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL').get(cid, doc);
  if (!c) throw fail('NAO_CADASTRADO', 'Não há cliente no CRM com este CPF/CNPJ. Cadastre o proprietário no CRM primeiro.', 404);
  const since = b.since ? isoDate(b.since) : today();
  if (!since) throw fail('DATA_INVALIDA', 'Data de início da parceria inválida');
  db.prepare('UPDATE fleet_vehicles SET owner_customer_id = ?, owner_since = ?, owner_set_by = ?, owner_set_at = ?, updated_at = ? WHERE id = ?').run(c.id, since, actor.user?.id || null, t, t, v.id);
  audit(cid, { type: 'user', id: actor.user?.id }, 'frota.proprietario_definido', 'fleet_vehicle', v.id, { customer: c.id, antes: v.owner_customer_id, since });
  return staffVehicleOwner(cid, actor, v.id);
}

// LGPD: ao anonimizar o cliente, o CRM apaga os condutores (customer_drivers). Os arquivos de CNH enviados pelo site
// iriam ficar órfãos com dado pessoal: o arquivo cifrado é removido junto (é a própria ação de anonimizar, humana e confirmada).
anonymizeHooks.push((companyId, customerId) => {
  try {
    // os condutores já foram apagados pelo CRM: os arquivos são achados pelo prefixo do cliente no nome
    const prefix = `cnh-c${Number(customerId)}-`;
    if (fs.existsSync(DIR)) for (const f of fs.readdirSync(DIR)) if (f.startsWith(prefix)) { try { fs.unlinkSync(path.join(DIR, f)); } catch { /* já não existe */ } }
    db.prepare('UPDATE portal_profiles SET active = 0, disabled_at = ?, updated_at = ? WHERE company_id = ? AND customer_id = ?').run(now(), now(), companyId, customerId);
    db.prepare('UPDATE fleet_vehicles SET owner_customer_id = NULL WHERE company_id = ? AND owner_customer_id = ?').run(companyId, customerId);
  } catch (err) { console.warn('Portais (LGPD):', err.message); }
});
