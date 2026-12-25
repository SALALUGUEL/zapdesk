// ---------------------------------------------------------------------------
// CRM — Segmentos (filtros salvos) e público de Disparos.
//
//  - Um segmento é um conjunto de filtros sobre os clientes do CRM da empresa: tipo PF/PJ, situação, cidade/UF,
//    origem/campanha (Marketing), contrato ativo, última locação há mais de N dias, faturas em atraso, categoria
//    alugada e "aceita receber mensagens" (autorizou marketing E não respondeu SAIR aos disparos).
//  - É sempre recalculado na hora (contagem prévia, lista, CSV, disparo): nada fica congelado no segmento.
//  - Quem respondeu SAIR (broadcast_optout, com ou sem o 9) NUNCA entra no público de um disparo, com qualquer filtro.
//  - Disparo: o segmento só ALIMENTA a lista de destinatários do fluxo atual de src/broadcast.js (agendado por um
//    administrador, com as mesmas travas de horário, ritmo e limite). Nada é enviado sozinho a partir daqui.
//  - Permissões: ver/contar/listar = crm.ver; salvar/arquivar = crm.editar; CSV = crm.ver + relatorios.ver;
//    filtros que revelam dados de outro módulo exigem a permissão dele (contrato ativo → contratos.ver; faturas em
//    atraso → faturamento.ver; origem/campanha → marketing.ver; categoria alugada/última locação → reservas.ver).
//  - audit() ao salvar, arquivar, exportar e usar em disparo (sem dados pessoais no detalhe).
//  - Arquivar nunca apaga (active = 0).
// Documentação: docs/CRM.md
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { ValidationError, phoneVariants } from '../core/validate.js';
import { can, PermissionError } from '../core/permissions.js';
import { carteiraDe, sqlCarteira } from './carteira-197.js'; // 197
import { fmtTel } from '../core/formato-tela.js'; // 202 (P-201c)
import { customerOriginMap, CHANNELS as MKT_CHANNELS } from '../marketing.js';
import { adminSo229 } from '../core/autor-229.js'; // 229 (P-228a); 231 (P-230a)

migration('069_crm_360_segmentos', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS crm_segments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    filters TEXT NOT NULL DEFAULT '{}',      -- JSON (ver FILTERS)
    active INTEGER NOT NULL DEFAULT 1,       -- arquivar = 0 (nunca apaga)
    last_count INTEGER, last_count_at INTEGER,
    last_used_at INTEGER,                    -- último uso em disparo
    created_by INTEGER, created_at INTEGER NOT NULL,
    updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_crm_segments ON crm_segments(company_id, active);`);
});

const now = () => Math.floor(Date.now() / 1000);
const DAY = 86400;
/** Hoje em Cuiabá (UTC−4), AAAA-MM-DD. */
const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const ymdTs = (s) => { const t = Date.parse(`${String(s).slice(0, 10)}T12:00:00-04:00`); return Number.isFinite(t) ? Math.floor(t / 1000) : null; };
const hasTable = (n) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(n);
const hasCol = (t, c) => hasTable(t) && db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const txt = (v, max = 120) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : ''; };
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Filtros aceitos (o rótulo aparece na tela e na documentação). */
export const FILTERS = {
  type: 'Tipo (PF/PJ)',
  stage: 'Situação no CRM',
  city: 'Cidade',
  state: 'UF',
  channel: 'Origem (canal do Marketing)',
  campaign_id: 'Campanha',
  contrato_ativo: 'Tem contrato ativo',
  sem_locacao_dias: 'Última locação há mais de N dias',
  faturas_atraso: 'Tem faturas em atraso',
  category_id: 'Categoria já alugada',
  aceita_mensagens: 'Aceita receber mensagens (autorizou marketing e não respondeu SAIR)',
};
/** Permissão extra que cada filtro exige (o filtro revela dados daquele módulo). */
const FILTER_PERMS = {
  contrato_ativo: ['contratos.ver'],
  faturas_atraso: ['faturamento.ver'],
  channel: ['marketing.ver', 'marketing.gerenciar'],
  campaign_id: ['marketing.ver', 'marketing.gerenciar'],
  category_id: ['reservas.ver'],
  sem_locacao_dias: ['reservas.ver'],
};

function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe usam os segmentos do CRM.');
  return actor.user;
}
function need(actor, perm, msg) { human(actor); if (!can(actor, perm)) throw new PermissionError(msg); }
const viewer = (a) => need(a, 'crm.ver', 'Sem permissão: ver clientes (precisa de "CRM: ver")');
const editor = (a) => need(a, 'crm.editar', 'Sem permissão: salvar segmentos (precisa de "CRM: editar")');

/** Limpa e valida os filtros vindos da tela. */
export function cleanFilters(cid, b = {}) {
  const f = {};
  if (b.type === 'pf' || b.type === 'pj') f.type = b.type;
  if (['lead', 'cliente', 'inativo'].includes(b.stage)) f.stage = b.stage;
  if (txt(b.city)) f.city = txt(b.city, 80);
  if (txt(b.state)) { f.state = txt(b.state, 10).toUpperCase(); if (!/^[A-Z]{2}$/.test(f.state)) throw fail('UF_INVALIDA', 'UF inválida (use a sigla, ex.: MT)'); }
  if (b.channel) { if (b.channel !== 'sem_origem' && !MKT_CHANNELS[b.channel]) throw fail('ORIGEM_INVALIDA', 'Origem inválida'); f.channel = b.channel; }
  if (Number(b.campaign_id)) {
    const c = db.prepare('SELECT id FROM mkt_campaigns WHERE id = ? AND company_id = ?').get(Number(b.campaign_id), cid);
    if (!c) throw fail('CAMPANHA_INVALIDA', 'Campanha não encontrada nesta empresa');
    f.campaign_id = c.id;
  }
  for (const k of ['contrato_ativo', 'faturas_atraso']) if (b[k] === 'sim' || b[k] === 'nao') f[k] = b[k];
  if (b.sem_locacao_dias !== undefined && b.sem_locacao_dias !== '' && b.sem_locacao_dias !== null) {
    const n = Math.round(Number(b.sem_locacao_dias));
    if (!Number.isFinite(n) || n < 0 || n > 3650) throw fail('DIAS_INVALIDOS', 'Dias sem locação: use de 1 a 3650');
    if (n > 0) f.sem_locacao_dias = n;
  }
  if (Number(b.category_id)) {
    const c = hasTable('vehicle_categories') && db.prepare('SELECT id FROM vehicle_categories WHERE id = ? AND company_id = ?').get(Number(b.category_id), cid);
    if (!c) throw fail('CATEGORIA_INVALIDA', 'Categoria não encontrada nesta empresa');
    f.category_id = c.id;
  }
  if (b.aceita_mensagens === true || b.aceita_mensagens === 'sim' || b.aceita_mensagens === '1' || b.aceita_mensagens === 1) f.aceita_mensagens = true;
  return f;
}

/** Confere se quem pede pode usar estes filtros. */
function checkFilterPerms(actor, f) {
  for (const [k, perms] of Object.entries(FILTER_PERMS)) {
    if (f[k] === undefined) continue;
    if (!perms.some((p) => can(actor, p))) throw new PermissionError(`Sem permissão para o filtro "${FILTERS[k]}" (precisa de ${perms.map((p) => `"${p}"`).join(' ou ')})`);
  }
}

// ---------------------------------------------------------------- avaliação
/** Conjunto de chats que responderam SAIR (broadcast_optout). */
function optoutSet() {
  if (!hasTable('broadcast_optout')) return new Set();
  return new Set(db.prepare('SELECT chat_id FROM broadcast_optout').pluck().all());
}
/** JIDs do WhatsApp de um telefone (com e sem o 9). */
const jidsOf = (phone) => [...new Set(phoneVariants(String(phone || '')).filter(Boolean))].map((p) => `${p}@s.whatsapp.net`);

/** Telefones de WhatsApp de cada cliente (cadastro + contatos ligados). */
function whatsappMap(cid) {
  const m = new Map();
  const add = (id, p) => { if (!p) return; if (!m.has(id)) m.set(id, new Set()); m.get(id).add(String(p)); };
  for (const r of db.prepare("SELECT customer_id, value FROM customer_identities WHERE company_id = ? AND channel = 'whatsapp'").all(cid)) add(r.customer_id, r.value);
  for (const r of db.prepare('SELECT id, phone FROM customers WHERE company_id = ? AND phone IS NOT NULL AND anonymized_at IS NULL').all(cid)) add(r.id, r.phone);
  return m;
}

/** Contratos ativos: não cancelados com devolução da reserva ainda por vir (ou sem data), e saídas de locação abertas na Frota. */
function activeContractSet(cid) {
  const s = new Set();
  if (hasTable('contracts')) {
    const endCol = hasCol('reservation_requests', 'end_at') ? "COALESCE(r.end_at, CAST(json_extract(r.input_json, '$.end_at') AS INTEGER))" : "CAST(json_extract(r.input_json, '$.end_at') AS INTEGER)";
    for (const x of db.prepare(`SELECT COALESCE(k.customer_id, r.customer_id) AS cust, ${endCol} AS end_at FROM contracts k LEFT JOIN reservation_requests r ON r.id = k.reservation_id
      WHERE k.company_id = ? AND k.status != 'cancelado'`).all(cid)) {
      if (x.cust && (!x.end_at || x.end_at >= now())) s.add(x.cust);
    }
  }
  if (hasTable('fleet_uses')) for (const x of db.prepare("SELECT customer_id FROM fleet_uses WHERE company_id = ? AND kind = 'locacao' AND returned_at IS NULL AND customer_id IS NOT NULL").all(cid)) s.add(x.customer_id);
  return s;
}

/** Data (unix) da última locação de cada cliente: início da reserva confirmada/contratada, contrato emitido ou saída na Frota. */
function lastRentalMap(cid) {
  const m = new Map();
  const put = (c, t) => { if (c && t && (!m.has(c) || m.get(c) < t)) m.set(c, t); };
  const startCol = hasCol('reservation_requests', 'start_at') ? "COALESCE(r.start_at, CAST(json_extract(r.input_json, '$.start_at') AS INTEGER))" : "CAST(json_extract(r.input_json, '$.start_at') AS INTEGER)";
  const contracted = hasTable('contracts') ? 'OR r.id IN (SELECT reservation_id FROM contracts WHERE company_id = @cid AND status != \'cancelado\')' : '';
  for (const r of db.prepare(`SELECT r.customer_id, ${startCol} AS start_at, r.created_at FROM reservation_requests r
    WHERE r.company_id = @cid AND r.customer_id IS NOT NULL AND (r.status = 'confirmada' ${contracted})`).all({ cid })) put(r.customer_id, r.start_at || r.created_at);
  if (hasTable('contracts')) for (const k of db.prepare("SELECT customer_id, created_at FROM contracts WHERE company_id = ? AND status != 'cancelado' AND customer_id IS NOT NULL").all(cid)) put(k.customer_id, k.created_at);
  if (hasTable('fleet_uses')) for (const u of db.prepare("SELECT customer_id, start_date FROM fleet_uses WHERE company_id = ? AND kind = 'locacao' AND customer_id IS NOT NULL").all(cid)) put(u.customer_id, ymdTs(u.start_date));
  return m;
}

/** Clientes com fatura vencida em aberto (Faturamento) ou cobrança vencida em aberto no Financeiro (sem contar a da fatura duas vezes). */
function overdueSet(cid, docToId) {
  const s = new Set();
  const day = today();
  const mark = (custId, doc) => { const id = custId || (doc && docToId.get(String(doc))); if (id) s.add(id); };
  if (hasTable('invoices')) for (const i of db.prepare("SELECT customer_id, customer_doc FROM invoices WHERE company_id = ? AND status = 'emitida' AND due_date < ?").all(cid, day)) mark(i.customer_id, i.customer_doc);
  if (hasTable('fin_entries')) {
    const linked = hasTable('invoices') ? 'AND id NOT IN (SELECT fin_entry_id FROM invoices WHERE company_id = @cid AND fin_entry_id IS NOT NULL)' : '';
    for (const e of db.prepare(`SELECT customer_id, doc FROM fin_entries WHERE company_id = @cid AND audience = 'cliente' AND status = 'aberto' AND due_date IS NOT NULL AND due_date < @day ${linked}`).all({ cid, day })) mark(e.customer_id, e.doc);
  }
  return s;
}

/** Categorias já alugadas por cada cliente (reserva confirmada ou com contrato). */
function categoriesMap(cid) {
  const m = new Map();
  const contracted = hasTable('contracts') ? 'OR id IN (SELECT reservation_id FROM contracts WHERE company_id = @cid AND status != \'cancelado\')' : '';
  for (const r of db.prepare(`SELECT customer_id, category_id FROM reservation_requests WHERE company_id = @cid AND customer_id IS NOT NULL AND category_id IS NOT NULL AND (status = 'confirmada' ${contracted})`).all({ cid })) {
    if (!m.has(r.customer_id)) m.set(r.customer_id, new Set());
    m.get(r.customer_id).add(r.category_id);
  }
  return m;
}

/**
 * Calcula quem está no segmento. Devolve a lista com o que a tela precisa e os contadores.
 * Só clientes não anonimizados da empresa.
 */
export function evaluate(cid, f = {}, carteira = null) { // 197: carteira = id de quem é restrito à própria carteira (só vê os seus e os sem responsável)
  const rows = db.prepare(`SELECT id, type, name, trade_name, doc, phone, email, city, state, stage, consent_marketing, created_at
    FROM customers WHERE company_id = ? AND anonymized_at IS NULL${sqlCarteira(carteira)} ORDER BY name COLLATE NOCASE`).all(cid);
  const docToId = new Map(rows.filter((r) => r.doc).map((r) => [String(r.doc), r.id]));
  const wa = whatsappMap(cid);
  const optout = optoutSet();
  // o Disparo só alcança quem já tem conversa no WhatsApp (tabela chats), como sempre foi
  const chatSet = new Set(db.prepare("SELECT id FROM chats WHERE id LIKE '%@s.whatsapp.net'").pluck().all());
  const origins = (f.channel || f.campaign_id) ? customerOriginMap(cid) : null;
  const active = f.contrato_ativo ? activeContractSet(cid) : null;
  const last = f.sem_locacao_dias ? lastRentalMap(cid) : null;
  const overdue = f.faturas_atraso ? overdueSet(cid, docToId) : null;
  const cats = f.category_id ? categoriesMap(cid) : null;
  const cityN = f.city ? norm(f.city) : '';
  const limit = f.sem_locacao_dias ? now() - f.sem_locacao_dias * DAY : 0;
  const out = [];
  for (const c of rows) {
    if (f.type && c.type !== f.type) continue;
    if (f.stage && c.stage !== f.stage) continue;
    if (cityN && norm(c.city) !== cityN) continue;
    if (f.state && String(c.state || '').toUpperCase() !== f.state) continue;
    if (origins) {
      const o = origins.get(c.id) || null;
      if (f.channel === 'sem_origem' ? !!o : f.channel && o?.channel !== f.channel) continue;
      if (f.campaign_id && o?.campaign_id !== f.campaign_id) continue;
    }
    if (active && (f.contrato_ativo === 'sim') !== active.has(c.id)) continue;
    if (last) { const t = last.get(c.id); if (!t || t > limit) continue; } // nunca alugou não entra
    if (overdue && (f.faturas_atraso === 'sim') !== overdue.has(c.id)) continue;
    if (cats && !cats.get(c.id)?.has(f.category_id)) continue;
    const phones = [...(wa.get(c.id) || [])];
    const jids = phones.flatMap(jidsOf);
    const saiu = jids.some((j) => optout.has(j));
    const conversa = jids.some((j) => chatSet.has(j));
    if (f.aceita_mensagens && (!c.consent_marketing || saiu || !phones.length)) continue;
    out.push({ ...c, whatsapp: phones[0] || null, jids, saiu, conversa, pode_receber: conversa && !saiu, last_rental_at: last ? last.get(c.id) || null : null });
  }
  return {
    list: out,
    total: out.length,
    com_whatsapp: out.filter((x) => x.whatsapp).length,
    alcancaveis: out.filter((x) => x.pode_receber).length,
    sairam: out.filter((x) => x.saiu).length,
    sem_autorizacao: out.filter((x) => !x.consent_marketing).length,
  };
}

const segRow = (cid, id) => db.prepare('SELECT * FROM crm_segments WHERE id = ? AND company_id = ?').get(Number(id), cid);
function getSegment(cid, id) {
  const s = segRow(cid, id);
  if (!s) throw fail('NAO_ENCONTRADO', 'Segmento não encontrado', 404);
  return s;
}
const parse = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };
const view = (s) => ({ ...s, filters: parse(s.filters) });
const counts = (r) => ({ total: r.total, com_whatsapp: r.com_whatsapp, alcancaveis: r.alcancaveis, sairam: r.sairam, sem_autorizacao: r.sem_autorizacao });
/** Linha da lista (sem CPF/CNPJ completo: a tela mostra só o necessário). */
const listRow = (x) => ({ id: x.id, type: x.type, name: x.name, trade_name: x.trade_name, city: x.city, state: x.state, stage: x.stage, whatsapp: x.whatsapp, consent_marketing: !!x.consent_marketing, saiu: x.saiu, conversa: x.conversa, pode_receber: x.pode_receber, last_rental_at: x.last_rental_at });

// ---------------------------------------------------------------- API (funções)
export function meta(cid, actor) {
  viewer(actor);
  const cities = db.prepare("SELECT city, state, COUNT(*) AS n FROM customers WHERE company_id = ? AND anonymized_at IS NULL AND city IS NOT NULL AND city != '' GROUP BY city COLLATE NOCASE, state ORDER BY n DESC LIMIT 200").all(cid);
  const states = db.prepare("SELECT DISTINCT UPPER(state) AS uf FROM customers WHERE company_id = ? AND anonymized_at IS NULL AND state IS NOT NULL AND state != '' ORDER BY uf").pluck().all(cid);
  const mkt = can(actor, 'marketing.ver') || can(actor, 'marketing.gerenciar');
  return {
    filters: FILTERS,
    cities, states,
    channels: mkt ? { ...MKT_CHANNELS, sem_origem: 'Sem origem registrada' } : null,
    campaigns: mkt && hasTable('mkt_campaigns') ? db.prepare('SELECT id, name FROM mkt_campaigns WHERE company_id = ? ORDER BY active DESC, name').all(cid) : null,
    categories: can(actor, 'reservas.ver') && hasTable('vehicle_categories') ? db.prepare('SELECT id, name FROM vehicle_categories WHERE company_id = ? ORDER BY position, name').all(cid) : null,
    allowed: {
      contrato_ativo: can(actor, 'contratos.ver'), faturas_atraso: can(actor, 'faturamento.ver'), origem: mkt, categoria: can(actor, 'reservas.ver'),
      salvar: can(actor, 'crm.editar'), csv: can(actor, 'crm.ver') && can(actor, 'relatorios.ver'),
      disparo: actor.user?.role === 'admin',
    },
  };
}

export function listSegments(cid, actor, { all = '' } = {}) {
  viewer(actor);
  return db.prepare(`SELECT s.*, u.name AS created_by_name FROM crm_segments s LEFT JOIN users u ON u.id = s.created_by
    WHERE s.company_id = ? ${all ? '' : 'AND s.active = 1'} ORDER BY s.active DESC, s.name COLLATE NOCASE`).all(cid).map(view);
}

/** Contagem prévia (com filtros ainda não salvos). Devolve os contadores e uma amostra. */
export function preview(cid, actor, b = {}) {
  viewer(actor);
  const f = cleanFilters(cid, b.filters || b);
  checkFilterPerms(actor, f);
  const r = evaluate(cid, f, carteiraDe(cid, actor));
  return { filters: f, ...counts(r), sample: r.list.slice(0, 20).map(listRow) };
}

export function createSegment(cid, actor, b = {}) {
  editor(actor);
  const u = actor.user;
  const name = txt(b.name, 80);
  if (!name) throw fail('NOME_OBRIGATORIO', 'Dê um nome ao segmento (ex.: Clientes PJ de Cuiabá)');
  const f = cleanFilters(cid, b.filters || {});
  checkFilterPerms(actor, f);
  const r = evaluate(cid, f);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO crm_segments (company_id, name, description, filters, last_count, last_count_at, created_by, created_at, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, name, txt(b.description, 300) || null, JSON.stringify(f), r.total, t, u.id, t, u.id, t).lastInsertRowid);
  audit(cid, { type: 'user', id: u.id }, 'crm.segmento_salvo', 'crm_segment', id, { nome: name, filtros: Object.keys(f), total: r.total });
  return view(segRow(cid, id));
}

export function updateSegment(cid, actor, id, b = {}) {
  editor(actor);
  const u = actor.user;
  const s = getSegment(cid, id);
  const name = b.name !== undefined ? txt(b.name, 80) : s.name;
  if (!name) throw fail('NOME_OBRIGATORIO', 'Dê um nome ao segmento');
  const f = b.filters !== undefined ? cleanFilters(cid, b.filters) : parse(s.filters);
  checkFilterPerms(actor, f);
  const active = b.active === undefined ? s.active : (b.active ? 1 : 0);
  const r = evaluate(cid, f);
  db.prepare('UPDATE crm_segments SET name = ?, description = ?, filters = ?, active = ?, last_count = ?, last_count_at = ?, updated_by = ?, updated_at = ? WHERE id = ?')
    .run(name, b.description !== undefined ? txt(b.description, 300) || null : s.description, JSON.stringify(f), active, r.total, now(), u.id, now(), s.id);
  const action = active !== s.active ? (active ? 'crm.segmento_reativado' : 'crm.segmento_arquivado') : 'crm.segmento_salvo';
  audit(cid, { type: 'user', id: u.id }, action, 'crm_segment', s.id, { nome: name, filtros: Object.keys(f), total: r.total });
  return view(segRow(cid, s.id));
}

/** Lista de clientes do segmento (recalculada agora). */
export function segmentCustomers(cid, actor, id) {
  viewer(actor);
  const s = getSegment(cid, id);
  const f = parse(s.filters);
  checkFilterPerms(actor, f);
  const uid197 = carteiraDe(cid, actor);
  const r = evaluate(cid, f, uid197);
  if (!uid197) db.prepare('UPDATE crm_segments SET last_count = ?, last_count_at = ? WHERE id = ?').run(r.total, now(), s.id); // 197: a contagem guardada é a da empresa, não a da carteira de quem abriu
  return { segment: view(s), ...counts(r), list: r.list.slice(0, 2000).map(listRow) };
}

const csvCell = (v) => { const s = String(v ?? ''); return /[";\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s; };
/** CSV (separador ;) para quem tem "CRM: ver" e "Relatórios". Registra a exportação na auditoria (sem dados pessoais). */
export function segmentCsv(cid, actor, id) {
  viewer(actor);
  if (!can(actor, 'relatorios.ver')) throw new PermissionError('Sem permissão: exportar a lista (precisa de "Relatórios: ver" além de "CRM: ver")');
  const s = getSegment(cid, id);
  const f = parse(s.filters);
  checkFilterPerms(actor, f);
  const r = evaluate(cid, f, carteiraDe(cid, actor));
  const head = ['id', 'tipo', 'nome', 'nome_fantasia', 'cpf_cnpj', 'whatsapp', 'email', 'cidade', 'uf', 'situacao', 'autorizou_marketing', 'respondeu_sair', 'tem_conversa_whatsapp', 'pode_receber_disparo'];
  const lines = r.list.map((x) => [x.id, x.type.toUpperCase(), x.name, x.trade_name, x.doc, fmtTel(x.whatsapp), x.email, x.city, x.state, x.stage, x.consent_marketing ? 'sim' : 'nao', x.saiu ? 'sim' : 'nao', x.conversa ? 'sim' : 'nao', x.pode_receber ? 'sim' : 'nao'].map(csvCell).join(';'));
  audit(cid, { type: 'user', id: actor.user.id }, 'crm.segmento_exportado', 'crm_segment', s.id, { total: r.total });
  const slug = norm(s.name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'segmento';
  return { filename: `segmento-${slug}.csv`, csv: `\uFEFF${[head.join(';'), ...lines].join('\r\n')}\r\n` };
}

// ---------------------------------------------------------------- Disparos
/**
 * Confere o segmento escolhido como público de um disparo (só administrador, mesma regra dos Disparos).
 * Devolve o público a gravar no disparo. NÃO envia nada.
 */
export function broadcastAudience(cid, actor, segmentId) {
  const u = human(actor);
  if (u.role !== 'admin') throw new PermissionError('Só administradores usam segmentos nos Disparos');
  const s = getSegment(cid, segmentId);
  if (!s.active) throw fail('SEGMENTO_ARQUIVADO', 'Este segmento está arquivado. Reative-o no CRM antes de usar.');
  return { type: 'segment', segment_id: s.id, company_id: cid, segment_name: s.name };
}
/** Registra o uso do segmento num disparo (audit + data do último uso). */
export function markUsedInBroadcast(cid, actor, segmentId, broadcastId) {
  adminSo229(actor, 'marca o segmento como usado num disparo'); // 229 (P-228a): antes só a rota conferia. 231 (P-230a): as três operações que chamam (criar/alterar disparo e envio de campanha) passam antes por broadcastAudience, que só aceita administrador — a mesma regra aqui
  const s = getSegment(cid, segmentId);
  db.prepare('UPDATE crm_segments SET last_used_at = ? WHERE id = ?').run(now(), s.id);
  audit(cid, { type: 'user', id: actor.user.id }, 'crm.segmento_usado_disparo', 'crm_segment', s.id, { disparo: Number(broadcastId) || null });
}
/**
 * Conversas do WhatsApp do segmento (para src/broadcast.js montar a lista de quem recebe).
 * Quem respondeu SAIR já fica de fora aqui (e o broadcast confere de novo antes de cada envio).
 * Segmento arquivado ou inexistente → ninguém.
 */
export function segmentChatIds(companyId, segmentId, aud = null) {
  const s = segRow(Number(companyId), segmentId);
  if (!s || !s.active) return [];
  // 098: envio de campanha do Marketing (aud.require_consent) = só quem autorizou marketing e não respondeu SAIR
  const r = evaluate(Number(companyId), { ...parse(s.filters), ...(aud?.require_consent ? { aceita_mensagens: true } : {}) });
  return [...new Set(r.list.filter((x) => x.pode_receber).flatMap((x) => x.jids))];
}
