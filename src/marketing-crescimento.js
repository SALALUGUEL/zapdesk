// ---------------------------------------------------------------------------
// Marketing — crescimento (migração 098): consentimento, envios de campanha, indicação, NPS automático e calendário.
//
//  CONSENTIMENTO (LGPD, art. 7º, I e art. 8º da Lei 13.709/2018 — https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm):
//    o consentimento para marketing tem de ser livre, informado e demonstrável, e pode ser revogado a qualquer momento.
//    A fonte da verdade continua sendo customers.consent_marketing (CRM); aqui fica o HISTÓRICO com a evidência
//    (mkt_consents: concedido/revogado, de onde veio, como foi registrado, quem, quando). "SAIR" no WhatsApp
//    revoga sozinho (evento 'optout' de src/broadcast.js). A equipe só registra concessão com a evidência escrita.
//    Autorizar de novo NÃO tira a pessoa da lista de quem respondeu SAIR (isso continua só pelo administrador nos
//    Disparos): quem saiu nunca recebe envio.
//  ENVIOS DE CAMPANHA (mkt_sends): uma campanha + um segmento do CRM viram um Disparo do motor que já existe
//    (src/broadcast.js), com público "só quem autorizou marketing e não respondeu SAIR" (require_consent) e com as
//    travas do motor LIMITADAS aos padrões seguros (intervalo ≥ 25–60 s, lote ≤ 40 com pausa ≥ 10 min, ≤ 400/dia,
//    8h–20h, rodapé SAIR obrigatório). Nenhum motor de envio novo: o Disparo aparece em 📣 Disparos e pode ser
//    pausado/cancelado lá. Só administrador cria (mesma regra dos Disparos). Resultado: enviadas, entregues, lidas,
//    responderam, SAIR, pedidos/contratos/faturado dos destinatários na janela da campanha.
//  INDICAÇÃO (mkt_referral_program, mkt_referral_codes, mkt_referrals): a SAL define o benefício (nada vem pronto;
//    desligado até definir). Cada cliente indicador tem um código (IND-XXXXX). Quem chega com o código na 1ª mensagem
//    (WhatsApp ou chat do site) vira indicação automática; a equipe também registra. Quando o indicado tem contrato
//    emitido (não cancelado) depois da indicação → "convertida". O benefício só é APROVADO por pessoa com
//    "Marketing: aprovar desconto" conforme as alçadas (tipo "indicacao") e depois marcado "concedido" por quem
//    lançou (ex.: desconto na próxima fatura). Nada é lançado no financeiro automaticamente. Autoindicação recusada.
//  NPS AUTOMÁTICO (mkt_nps_settings, mkt_nps_invites): depois da devolução (fim da locação de contrato aceito ou
//    assinado), convite por WhatsApp com o link da Minha conta, onde a nota é dada (src/portal/cliente.js, crm_nps).
//    Desligado por padrão; um convite por contrato; só contratos que terminaram depois de ligar; espera configurável;
//    só no horário (Cuiabá); limite diário; espaçamento aleatório; nunca enquanto um Disparo está enviando; pula quem
//    respondeu SAIR ou retirou a autorização; rodapé SAIR (que vale para o convite: src/broadcast.js). Só empresa 1
//    (o portal e o WhatsApp atendem a empresa 1).
//  CALENDÁRIO EDITORIAL (mkt_editorial): o que vai ser publicado, quando, em que canal, situação e campanha.
//  PRÉ-CADASTRO DO SITE: guarda a página (utm_*, ?cupom=) e a caixa opcional "quero receber promoções" (src/portal/acesso.js);
//    vira origem do cliente e consentimento com evidência.
//
//  PERMISSÕES: marketing.ver (ver), marketing.gerenciar (programa, calendário, NPS, indicação, consentimento),
//    crm.editar (registrar consentimento e indicação no atendimento), marketing.desconto.aprovar (aprovar benefício;
//    HUMAN_ONLY), administrador (envio de campanha). O Lion não faz nada daqui. audit() em toda mudança, sem dados
//    pessoais no detalhe. Tudo por company_id.
// Documentação: docs/MARKETING.md
// ---------------------------------------------------------------------------
import express from 'express';
import crypto from 'node:crypto';
import { db, getSetting } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe, ateTeto } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration } from './core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from './core/tenancy.js';
import { ValidationError, normPhone, phoneVariants, isoDate } from './core/validate.js';
import { PermissionError, can } from './core/permissions.js';
import { bus, recordMessage, systemNote } from './chats.js';
import { CHANNELS, parseUrl, recordAutoOrigin } from './marketing.js';
import { evaluate as segEvaluate, broadcastAudience, markUsedInBroadcast } from './crm/segmentos.js';
import { checkAlcada, registrarReprovacao, registrarTipo } from './alcadas.js';
import { setSignupHook } from './portal/acesso.js';
import { clausulaP55 } from './core/escopo-p55.js'; // 172 (P-55)
import { carteiraDe, sqlCarteira, veCliente, visivelPara, recusarOutraCarteira } from './crm/carteira-197.js'; // 197: restrição por carteira (leitura)
import { nomeMarca } from './core/dados-empresa-214.js'; // 214 (P-211c)

migration('098_marketing_crescimento', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS mkt_consents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    customer_id INTEGER NOT NULL,
    action TEXT NOT NULL,                        -- concedido | revogado
    source TEXT NOT NULL,                        -- equipe | site_precadastro | whatsapp_sair | titular
    evidence TEXT,                               -- como foi dado/retirado (texto da equipe ou do sistema)
    created_by INTEGER, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_mkt_consents ON mkt_consents(company_id, customer_id, at);
  CREATE TABLE IF NOT EXISTS mkt_sends (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    campaign_id INTEGER NOT NULL,
    segment_id INTEGER NOT NULL,
    broadcast_id INTEGER NOT NULL,
    window_days INTEGER NOT NULL DEFAULT 30,     -- janela para atribuir pedidos/contratos/faturas aos destinatários
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_mkt_sends ON mkt_sends(company_id, campaign_id);
  CREATE TABLE IF NOT EXISTS mkt_referral_program (
    company_id INTEGER PRIMARY KEY,
    active INTEGER NOT NULL DEFAULT 0,
    benefit_kind TEXT,                           -- pct | valor | texto
    benefit_pct REAL, benefit_cents INTEGER, benefit_text TEXT,
    conditions TEXT,                             -- regras escritas pela SAL (ex.: vale no 1º contrato do indicado)
    updated_by INTEGER, updated_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS mkt_referral_codes (
    company_id INTEGER NOT NULL,
    customer_id INTEGER NOT NULL,
    code TEXT NOT NULL,
    created_by INTEGER, created_at INTEGER NOT NULL,
    PRIMARY KEY (company_id, customer_id),
    UNIQUE (company_id, code)
  );
  CREATE TABLE IF NOT EXISTS mkt_referrals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    referrer_customer_id INTEGER NOT NULL,
    code TEXT,
    referred_customer_id INTEGER, referred_name TEXT, referred_phone TEXT, chat_id TEXT,
    method TEXT NOT NULL,                        -- automatico | manual
    status TEXT NOT NULL DEFAULT 'indicado',     -- indicado | convertido | beneficio_aprovado | beneficio_concedido | cancelado
    contract_id INTEGER, converted_at INTEGER,
    benefit_kind TEXT, benefit_pct REAL, benefit_cents INTEGER, benefit_text TEXT, -- benefício congelado na conversão
    approved_by INTEGER, approved_at INTEGER, granted_by INTEGER, granted_at INTEGER,
    note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_mkt_referrals ON mkt_referrals(company_id, status);
  CREATE TABLE IF NOT EXISTS mkt_nps_settings (
    company_id INTEGER PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0,
    enabled_at INTEGER,
    delay_hours INTEGER NOT NULL DEFAULT 24,
    max_age_days INTEGER NOT NULL DEFAULT 7,
    hour_start INTEGER NOT NULL DEFAULT 9, hour_end INTEGER NOT NULL DEFAULT 19,
    daily_limit INTEGER NOT NULL DEFAULT 20,
    message TEXT,
    updated_by INTEGER, updated_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS mkt_nps_invites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    contract_id INTEGER NOT NULL,
    customer_id INTEGER,
    chat_id TEXT,
    status TEXT NOT NULL,                        -- enviando | enviado | pulado | falhou
    reason TEXT,
    message_id TEXT,
    sent_at INTEGER, created_at INTEGER NOT NULL,
    UNIQUE (company_id, contract_id)
  );
  CREATE INDEX IF NOT EXISTS idx_mkt_nps_inv ON mkt_nps_invites(company_id, status, sent_at);
  CREATE INDEX IF NOT EXISTS idx_mkt_nps_chat ON mkt_nps_invites(chat_id, sent_at);
  CREATE TABLE IF NOT EXISTS mkt_editorial (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    date TEXT NOT NULL,                          -- AAAA-MM-DD
    channel TEXT NOT NULL,
    title TEXT NOT NULL,
    briefing TEXT,
    status TEXT NOT NULL DEFAULT 'ideia',        -- ideia | producao | agendado | publicado | cancelado
    campaign_id INTEGER, owner_id INTEGER, link TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_mkt_editorial ON mkt_editorial(company_id, date);`);
  // pré-cadastro do site: página (utm_*) e caixa opcional de marketing
  if (d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'portal_access_requests'").get()) {
    const cols = d.prepare('PRAGMA table_info(portal_access_requests)').all().map((c) => c.name);
    if (!cols.includes('page')) d.exec('ALTER TABLE portal_access_requests ADD COLUMN page TEXT');
    if (!cols.includes('mkt_optin')) d.exec('ALTER TABLE portal_access_requests ADD COLUMN mkt_optin INTEGER');
  }
});

// 109: nota do NPS respondida na própria conversa do WhatsApp (resposta ao convite automático).
migration('109_mkt_nps_whatsapp', (d) => {
  const inv = d.prepare('PRAGMA table_info(mkt_nps_invites)').all().map((c) => c.name);
  if (!inv.includes('answered_at')) d.exec('ALTER TABLE mkt_nps_invites ADD COLUMN answered_at INTEGER');
  if (!inv.includes('answer_score')) d.exec('ALTER TABLE mkt_nps_invites ADD COLUMN answer_score INTEGER');
  if (!inv.includes('answer_message_id')) d.exec('ALTER TABLE mkt_nps_invites ADD COLUMN answer_message_id TEXT');
  const st = d.prepare('PRAGMA table_info(mkt_nps_settings)').all().map((c) => c.name);
  if (!st.includes('capture_reply')) d.exec('ALTER TABLE mkt_nps_settings ADD COLUMN capture_reply INTEGER NOT NULL DEFAULT 1');
});

// ========================================================================== BASE
const SITE_COMPANY = 1;
const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const notFound = (msg) => fail('NAO_ENCONTRADO', msg, 404);
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 2000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const who = (u) => ({ type: 'user', id: u.id });
const hasTable = (n) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(n);
const hasCol = (t, c) => db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
const int = (v, lo, hi, def) => { const n = Math.round(Number(v)); return Number.isFinite(n) && v !== '' && v != null ? Math.min(hi, Math.max(lo, n)) : def; };
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || `usuário ${id}` : null);
const custName = (cid, id) => (id ? db.prepare('SELECT name FROM customers WHERE id = ? AND company_id = ?').pluck().get(Number(id), cid) || null : null);
const tz = () => getSetting('timezone') || 'America/Cuiaba';
/** Hora (0–23) e dia (AAAA-MM-DD) no fuso da empresa. */
export function localParts(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24 };
}
const dayStartTs = (iso) => Math.floor(Date.parse(`${iso}T00:00:00-04:00`) / 1000);
function parseCents(v) {
  if (v === '' || v == null) return null;
  const s = String(v).replace(/[R$\s]/g, '');
  const n = typeof v === 'number' ? v : s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s);
  if (!Number.isFinite(n) || n < 0 || n >= 1e9) throw fail('VALOR_INVALIDO', 'Valor inválido');
  return Math.round(n * 100);
}
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// ---------- quem pode ----------
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe fazem isto. O Lion não usa consentimento, envios, indicações, NPS nem o calendário do Marketing.');
  return actor.user;
}
const isAdmin = (u) => u?.role === 'admin' || !!u?.is_superadmin;
function viewer(actor) {
  const u = human(actor);
  if (!(can(actor, 'marketing.ver') || can(actor, 'marketing.gerenciar'))) throw new PermissionError('Sem permissão: ver o Marketing (precisa de "Marketing: ver")');
  return u;
}
function manager(actor) {
  const u = human(actor);
  if (!can(actor, 'marketing.gerenciar')) throw new PermissionError('Sem permissão: precisa de "Marketing: gerenciar"');
  return u;
}
/** Atendimento: "CRM: editar" (quem conversa com o cliente) ou "Marketing: gerenciar". */
function attendant(actor) {
  const u = human(actor);
  if (!(can(actor, 'crm.editar') || can(actor, 'marketing.gerenciar'))) throw new PermissionError('Sem permissão: precisa de "CRM: editar" ou "Marketing: gerenciar"');
  return u;
}
function approver(actor) {
  const u = human(actor);
  if (!can(actor, 'marketing.desconto.aprovar')) throw new PermissionError('Sem permissão: aprovar benefício (precisa de "Marketing: aprovar desconto")');
  return u;
}
function customerOf(cid, id, actor = null) {
  const c = db.prepare('SELECT * FROM customers WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c || !veCliente(cid, actor, c)) throw notFound('Cliente não encontrado nesta empresa');
  if (c.anonymized_at) throw fail('ANONIMIZADO', 'Cliente anonimizado (LGPD): não há o que registrar');
  return c;
}

// ---------- telefones e conversas ----------
/** JIDs possíveis (com e sem o 9) de um telefone. */
const jidsOf = (phone) => { const p = normPhone(phone); return p ? [...new Set(phoneVariants(p))].map((v) => `${v}@s.whatsapp.net`) : []; };
/** Telefones de WhatsApp do cliente (identidades do CRM + telefone do cadastro). */
function phonesOfCustomer(cid, customerId) {
  const out = new Set();
  if (hasTable('customer_identities')) for (const v of db.prepare("SELECT value FROM customer_identities WHERE company_id = ? AND customer_id = ? AND channel = 'whatsapp'").pluck().all(cid, customerId)) out.add(v);
  const p = db.prepare('SELECT phone FROM customers WHERE id = ? AND company_id = ?').pluck().get(customerId, cid);
  if (p) out.add(p);
  return [...out].map(normPhone).filter(Boolean);
}
/** Clientes da empresa com este telefone (identidades do CRM ou cadastro). */
function customersByPhone(cid, phone) {
  const p = normPhone(phone);
  if (!p) return [];
  const vs = [...new Set(phoneVariants(p))];
  const ids = new Set();
  if (hasTable('customer_identities')) for (const v of vs) for (const id of db.prepare("SELECT customer_id FROM customer_identities WHERE company_id = ? AND channel = 'whatsapp' AND value = ?").pluck().all(cid, v)) ids.add(id);
  for (const c of db.prepare('SELECT id, phone FROM customers WHERE company_id = ? AND phone IS NOT NULL AND anonymized_at IS NULL').all(cid)) if (vs.includes(normPhone(c.phone))) ids.add(c.id);
  return [...ids];
}
const optedOut = (jids) => hasTable('broadcast_optout') && jids.some((j) => db.prepare('SELECT 1 FROM broadcast_optout WHERE chat_id = ?').get(j));

// ========================================================================== CONSENTIMENTO
export const CONSENT_SOURCES = {
  equipe: 'Registrado pela equipe (com a evidência)', site_precadastro: 'Pré-cadastro no site (caixa opcional marcada)',
  whatsapp_sair: 'Respondeu SAIR no WhatsApp', titular: 'Pedido do titular (LGPD)',
};
function writeConsent(cid, customerId, granted, source, evidence, userId = null) {
  const t = now();
  db.prepare('UPDATE customers SET consent_marketing = ?, consent_at = ?, updated_at = ? WHERE id = ? AND company_id = ?').run(granted ? 1 : 0, t, t, customerId, cid);
  const id = Number(db.prepare('INSERT INTO mkt_consents (company_id, customer_id, action, source, evidence, created_by, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(cid, customerId, granted ? 'concedido' : 'revogado', source, evidence, userId, t).lastInsertRowid);
  if (hasTable('customer_notes')) {
    try {
      db.prepare("INSERT INTO customer_notes (company_id, customer_id, user_id, kind, text, at) VALUES (?, ?, ?, 'lgpd', ?, ?)")
        .run(cid, customerId, userId, granted ? `Autorizou receber mensagens de marketing (${CONSENT_SOURCES[source] || source})` : `Retirou a autorização de marketing (${CONSENT_SOURCES[source] || source})`, t);
    } catch { /* estrutura de notas diferente: o histórico fica em mkt_consents */ }
  }
  return id;
}
/** A equipe registra a concessão (com evidência) ou a revogação da autorização de marketing do cliente. */
export function setConsent(cid, actor, b = {}) {
  const u = attendant(actor);
  const c = customerOf(cid, b.customer_id, actor);
  const granted = truthy(b.granted);
  const evidence = longTxt(b.evidence, 500);
  if (granted && (!evidence || evidence.length < 8)) throw fail('EVIDENCIA_OBRIGATORIA', 'Escreva como o cliente autorizou (ex.: "pediu pelo WhatsApp em 10/12 para receber promoções"). Sem evidência não dá para registrar o consentimento.');
  if (!!c.consent_marketing === granted) throw fail('SEM_MUDANCA', granted ? 'O cliente já está com a autorização registrada' : 'O cliente já está sem autorização');
  const source = b.source === 'titular' ? 'titular' : 'equipe';
  const id = writeConsent(cid, c.id, granted, source, evidence || (granted ? null : 'retirada registrada pela equipe'), u.id);
  audit(cid, who(u), granted ? 'marketing.consentimento_concedido' : 'marketing.consentimento_revogado', 'customer', c.id, { registro: id, fonte: source });
  const jids = phonesOfCustomer(cid, c.id).flatMap(jidsOf);
  return { ok: true, consent_marketing: granted, saiu: optedOut(jids), aviso: granted && optedOut(jids) ? 'Este cliente respondeu SAIR aos disparos: continua sem receber envios até um administrador tirá-lo da lista de saída em 📣 Disparos.' : null };
}
/** "SAIR" no WhatsApp (evento de src/broadcast.js): revoga a autorização dos clientes com esse número. */
export function revokeByChat(chatId) {
  const jid = String(chatId || '');
  if (!jid.endsWith('@s.whatsapp.net') || !hasTable('mkt_consents')) return 0;
  let n = 0;
  for (const id of customersByPhone(SITE_COMPANY, jid.split('@')[0])) {
    const c = db.prepare('SELECT id, consent_marketing FROM customers WHERE id = ? AND company_id = ?').get(id, SITE_COMPANY);
    if (!c?.consent_marketing) continue;
    writeConsent(SITE_COMPANY, c.id, false, 'whatsapp_sair', 'respondeu SAIR a uma mensagem automática');
    audit(SITE_COMPANY, { type: 'system' }, 'marketing.consentimento_revogado', 'customer', c.id, { fonte: 'whatsapp_sair' });
    n++;
  }
  return n;
}
bus.on('optout', ({ chatId } = {}) => { try { revokeByChat(chatId); } catch (err) { console.error('Marketing: revogação pelo SAIR:', err.message); } });

/** Situação de consentimento dos clientes (contadores + lista filtrada) e histórico. */
export function listConsents(cid, actor, { q = '', status = '' } = {}) {
  viewer(actor);
  const rows = db.prepare('SELECT id, name, phone, consent_marketing, consent_at FROM customers WHERE company_id = ? AND anonymized_at IS NULL' + sqlCarteira(carteiraDe(cid, actor)) + ' ORDER BY name COLLATE NOCASE').all(cid);
  const optout = hasTable('broadcast_optout') ? new Set(db.prepare('SELECT chat_id FROM broadcast_optout').pluck().all()) : new Set();
  const last = new Map(db.prepare(`SELECT customer_id, action, source, at FROM mkt_consents WHERE id IN (SELECT MAX(id) FROM mkt_consents WHERE company_id = ? GROUP BY customer_id)`).all(cid).map((r) => [r.customer_id, r]));
  const qn = String(q || '').trim().toLowerCase();
  const list = [];
  const count = { autorizados: 0, sem_autorizacao: 0, revogados: 0, sairam: 0, total: rows.length };
  for (const c of rows) {
    const saiu = jidsOf(c.phone).some((j) => optout.has(j));
    const l = last.get(c.id) || null;
    const st = c.consent_marketing ? (saiu ? 'saiu' : 'autorizado') : (l?.action === 'revogado' ? 'revogado' : 'sem_autorizacao');
    if (c.consent_marketing) count.autorizados++; else if (st === 'revogado') count.revogados++; else count.sem_autorizacao++;
    if (saiu) count.sairam++;
    if (status && st !== status) continue;
    if (qn && !String(c.name || '').toLowerCase().includes(qn) && !String(c.phone || '').includes(qn.replace(/\D/g, '') || '§')) continue;
    if (list.length < 300) list.push({ id: c.id, name: c.name, status: st, consent_at: c.consent_at, last_source: l ? CONSENT_SOURCES[l.source] || l.source : null, saiu });
  }
  return { count, list, sources: CONSENT_SOURCES };
}
export function consentHistory(cid, actor, customerId) {
  viewer(actor);
  customerOf(cid, customerId, actor);
  return db.prepare('SELECT id, action, source, evidence, created_by, at FROM mkt_consents WHERE company_id = ? AND customer_id = ? ORDER BY id DESC').all(cid, Number(customerId))
    .map((r) => ({ ...r, source_label: CONSENT_SOURCES[r.source] || r.source, user_name: userName(r.created_by) }));
}

// ========================================================================== PRÉ-CADASTRO DO SITE
/** Chamado por src/portal/acesso.js depois de criar o cliente do pré-cadastro: origem pela página e consentimento opcional. */
export function onSignup({ companyId = SITE_COMPANY, audience, customerId, page = null, optin = false } = {}) {
  if (audience !== 'cliente' || !customerId) return;
  const cid = Number(companyId);
  const o = (page && parseUrl(cid, page)) || { channel: 'site', evidence: 'pré-cadastro feito no site' };
  recordAutoOrigin(cid, { subject_type: 'cliente', subject_id: String(customerId), ...o, channel: o.channel || 'site', evidence: o.evidence ? `${o.evidence} (pré-cadastro)` : 'pré-cadastro feito no site', customer_id: customerId });
  if (optin) {
    writeConsent(cid, Number(customerId), true, 'site_precadastro', `caixa opcional "quero receber promoções" marcada no pré-cadastro do site em ${localParts().day}, com o WhatsApp confirmado por código`);
    audit(cid, { type: 'system' }, 'marketing.consentimento_concedido', 'customer', customerId, { fonte: 'site_precadastro' });
  }
}

setSignupHook(onSignup);

// ========================================================================== ENVIOS DE CAMPANHA
/** Limites seguros do motor de Disparos (os padrões de src/broadcast.js); o envio de campanha nunca passa deles. */
export const SAFE = { min_delay: 25, max_delay: 60, batch_size: 40, batch_pause: 10, daily_limit: 400, hour_start: 8, hour_end: 20 };
function campaignOf(cid, id) {
  const c = db.prepare('SELECT * FROM mkt_campaigns WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw notFound('Campanha não encontrada nesta empresa');
  return c;
}
function sendAdmin(actor) {
  const u = human(actor);
  if (!isAdmin(u)) throw new PermissionError('Só administradores agendam envios em massa (mesma regra dos Disparos)');
  return u;
}
/** Contagem prévia: quem do segmento recebe (autorizou marketing, tem conversa no WhatsApp e não respondeu SAIR). */
export function previewSend(cid, actor, b = {}) {
  sendAdmin(actor);
  const aud = broadcastAudience(cid, actor, b.segment_id);
  const s = db.prepare('SELECT filters FROM crm_segments WHERE id = ? AND company_id = ?').pluck().get(aud.segment_id, cid);
  let f = {}; try { f = JSON.parse(s || '{}'); } catch { f = {}; }
  const all = segEvaluate(cid, f);
  const ok = segEvaluate(cid, { ...f, aceita_mensagens: true });
  return { segmento: aud.segment_name, no_segmento: all.total, sem_autorizacao: all.sem_autorizacao, sairam: all.sairam, recebem: ok.alcancaveis };
}
/** Brasília/Cuiabá: "AAAA-MM-DDTHH:MM" no horário da empresa → epoch. */
function localTs(v) {
  const m = String(v || '').match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) throw fail('DATA_INVALIDA', 'Informe a data e a hora do envio');
  const off = new Intl.DateTimeFormat('en-US', { timeZone: tz(), timeZoneName: 'longOffset' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value?.replace('GMT', '') || '-04:00';
  const t = Math.floor(Date.parse(`${m[1]}T${m[2]}:${m[3]}:00${off || '+00:00'}`) / 1000);
  if (!Number.isFinite(t)) throw fail('DATA_INVALIDA', 'Data inválida');
  return t;
}
/**
 * Cria o Disparo da campanha no motor que já existe, com público "só quem autorizou" e travas limitadas aos padrões.
 * b = { campaign_id, segment_id, name, bodies: [..] | texto, send_at, min_delay, max_delay, batch_size, batch_pause,
 *       daily_limit, hour_start, hour_end, window_days }
 */
export function createSend(cid, actor, b = {}) {
  const u = sendAdmin(actor);
  if (!hasTable('broadcasts')) throw fail('DISPAROS_INDISPONIVEL', 'O motor de Disparos não está carregado', 503);
  const camp = campaignOf(cid, b.campaign_id);
  if (!camp.active) throw fail('CAMPANHA_ARQUIVADA', 'A campanha está arquivada');
  const aud = broadcastAudience(cid, actor, b.segment_id);
  const bodies = (Array.isArray(b.bodies) ? b.bodies : [b.bodies]).map((x) => String(x || '').slice(0, 4000)).filter((x) => x.trim()).slice(0, 5);
  if (!bodies.length) throw fail('TEXTO_OBRIGATORIO', 'Escreva a mensagem');
  const name = txt(b.name, 80) || `Campanha ${camp.name}`.slice(0, 80);
  const sendAt = localTs(b.send_at);
  const minDelay = int(b.min_delay, SAFE.min_delay, 600, SAFE.min_delay);
  const f = {
    min_delay: minDelay, max_delay: Math.max(minDelay, int(b.max_delay, SAFE.max_delay, 900, SAFE.max_delay)),
    batch_size: int(b.batch_size, 1, SAFE.batch_size, SAFE.batch_size), batch_pause: int(b.batch_pause, SAFE.batch_pause, 180, SAFE.batch_pause),
    daily_limit: int(b.daily_limit, 1, SAFE.daily_limit, SAFE.daily_limit),
    hour_start: int(b.hour_start, SAFE.hour_start, 19, SAFE.hour_start), hour_end: int(b.hour_end, 9, SAFE.hour_end, SAFE.hour_end),
  };
  if (f.hour_end <= f.hour_start) throw fail('HORARIO_INVALIDO', 'O horário final precisa ser depois do inicial');
  const pv = previewSend(cid, actor, { segment_id: aud.segment_id });
  if (!pv.recebem) throw fail('NINGUEM_RECEBE', 'Ninguém deste segmento pode receber: é preciso ter autorizado marketing, ter conversa no WhatsApp e não ter respondido SAIR.');
  const audience = { type: 'segment', company_id: cid, segment_id: aud.segment_id, segment_name: aud.segment_name, require_consent: true, campaign_id: camp.id, tags: [], excludeTags: [], days: 365 };
  const t = now();
  const res = db.transaction(() => {
    const bid = Number(db.prepare(`INSERT INTO broadcasts (name, bodies, audience, send_at, min_delay, max_delay, hour_start, hour_end, batch_size, batch_pause,
        daily_limit, optout_footer, repeat_yearly, created_by, created_at)
      VALUES (@name, @bodies, @audience, @send_at, @min_delay, @max_delay, @hour_start, @hour_end, @batch_size, @batch_pause, @daily_limit, 1, 0, @u, @t)`)
      .run({ name, bodies: JSON.stringify(bodies), audience: JSON.stringify(audience), send_at: sendAt, ...f, u: u.id, t }).lastInsertRowid);
    const id = Number(db.prepare('INSERT INTO mkt_sends (company_id, campaign_id, segment_id, broadcast_id, window_days, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(cid, camp.id, aud.segment_id, bid, int(b.window_days, 1, 120, 30), u.id, t).lastInsertRowid);
    return { id, bid };
  })();
  markUsedInBroadcast(cid, actor, aud.segment_id, res.bid);
  audit(cid, who(u), 'marketing.envio_agendado', 'mkt_send', res.id, { campanha: camp.id, segmento: aud.segment_id, disparo: res.bid, previstos: pv.recebem, limite_dia: f.daily_limit });
  bus.emit('broadcast', { id: res.bid });
  return sendView(cid, db.prepare('SELECT * FROM mkt_sends WHERE id = ?').get(res.id));
}
function sendView(cid, s) {
  const b = hasTable('broadcasts') ? db.prepare('SELECT id, name, status, send_at, started_at, finished_at, pause_reason, daily_limit FROM broadcasts WHERE id = ?').get(s.broadcast_id) : null;
  const r = { pendente: 0, enviada: 0, falhou: 0, pulada: 0, entregue: 0, lida: 0 };
  let responderam = 0; let sairam = 0; let pedidos = 0; let contratos = 0; let faturado = 0;
  if (hasTable('broadcast_recipients')) {
    for (const x of db.prepare('SELECT status, COUNT(*) AS n, SUM(delivered_at IS NOT NULL) AS e, SUM(read_at IS NOT NULL) AS l FROM broadcast_recipients WHERE broadcast_id = ? GROUP BY status').all(s.broadcast_id)) {
      r[x.status] = (r[x.status] || 0) + x.n; r.entregue += x.e || 0; r.lida += x.l || 0;
    }
    const sent = db.prepare("SELECT chat_id, sent_at FROM broadcast_recipients WHERE broadcast_id = ? AND status = 'enviada' AND sent_at IS NOT NULL").all(s.broadcast_id);
    const win = s.window_days * 86400;
    const resv = new Set();
    for (const x of sent) {
      if (db.prepare('SELECT 1 FROM messages WHERE chat_id = ? AND from_me = 0 AND ts > ? AND ts <= ? LIMIT 1').get(x.chat_id, x.sent_at, x.sent_at + win)) responderam++;
      if (hasTable('broadcast_optout') && db.prepare('SELECT 1 FROM broadcast_optout WHERE chat_id = ? AND at >= ?').get(x.chat_id, x.sent_at)) sairam++;
      for (const id of db.prepare('SELECT id FROM reservation_requests WHERE company_id = ? AND chat_id = ? AND created_at > ? AND created_at <= ?').pluck().all(cid, x.chat_id, x.sent_at, x.sent_at + win)) resv.add(id);
    }
    pedidos = resv.size;
    for (const rid of resv) {
      const k = hasTable('contracts') ? db.prepare("SELECT id FROM contracts WHERE company_id = ? AND reservation_id = ? AND status != 'cancelado'").pluck().all(cid, rid) : [];
      if (k.length) contratos++;
      if (hasTable('invoices')) {
        faturado += db.prepare(`SELECT COALESCE(SUM(total_cents), 0) FROM invoices WHERE company_id = ? AND status != 'cancelada'
          AND (reservation_id = ? OR (contract_id IS NOT NULL AND contract_id IN (SELECT value FROM json_each(?))))`).pluck().get(cid, rid, JSON.stringify(k));
      }
    }
  }
  const camp = db.prepare('SELECT name FROM mkt_campaigns WHERE id = ?').pluck().get(s.campaign_id);
  const seg = db.prepare('SELECT name FROM crm_segments WHERE id = ?').pluck().get(s.segment_id);
  return { ...s, campaign_name: camp, segment_name: seg, broadcast: b, recipients: r, responderam, sairam, pedidos, contratos, faturado_cents: faturado, user_name: userName(s.created_by) };
}
export function listSends(cid, actor, { campaign_id = '' } = {}) {
  viewer(actor);
  const rows = campaign_id
    ? comTeto('SELECT * FROM mkt_sends WHERE company_id = ? AND campaign_id = ? ORDER BY id DESC', [cid, Number(campaign_id)], 100)
    : comTeto('SELECT * FROM mkt_sends WHERE company_id = ? ORDER BY id DESC', [cid], 100);
  return { list: rows.map((s) => sendView(cid, s)), ...tetoDe(rows), safe: SAFE };
}

// ========================================================================== INDICAÇÃO
export const REFERRAL_STATUS = {
  indicado: 'Indicado (aguardando contrato)', convertido: 'Convertido (aguarda aprovação do benefício)', beneficio_aprovado: 'Benefício aprovado (aguarda a equipe conceder)',
  beneficio_concedido: 'Benefício concedido', cancelado: 'Cancelado',
};
export const BENEFIT_KINDS = { pct: 'Desconto em % (na próxima locação)', valor: 'Desconto em R$ (na próxima locação)', texto: 'Outro benefício (descrito)' };
function program(cid) {
  return db.prepare('SELECT * FROM mkt_referral_program WHERE company_id = ?').get(cid) || { company_id: cid, active: 0, benefit_kind: null, benefit_pct: null, benefit_cents: null, benefit_text: null, conditions: null };
}
const benefitLabel = (x) => (x.benefit_kind === 'pct' ? `${String(x.benefit_pct).replace('.', ',')}% de desconto` : x.benefit_kind === 'valor' ? `${brl(x.benefit_cents)} de desconto` : x.benefit_kind === 'texto' ? x.benefit_text : null);
export function getProgram(cid, actor) {
  viewer(actor);
  const p = program(cid);
  return { ...p, benefit_label: benefitLabel(p), kinds: BENEFIT_KINDS };
}
export function saveProgram(cid, actor, b = {}) {
  const u = manager(actor);
  const cur = program(cid);
  const kind = b.benefit_kind ? String(b.benefit_kind) : null;
  if (kind && !BENEFIT_KINDS[kind]) throw fail('TIPO_INVALIDO', 'Tipo de benefício inválido');
  const v = { kind, pct: null, cents: null, text: longTxt(b.benefit_text, 300), conditions: longTxt(b.conditions, 1000) };
  if (kind === 'pct') { const n = Number(String(b.benefit_value ?? '').replace(',', '.')); if (!(n > 0 && n <= 100)) throw fail('VALOR_INVALIDO', 'Percentual entre 0 e 100'); v.pct = Math.round(n * 100) / 100; }
  if (kind === 'valor') { v.cents = parseCents(b.benefit_value); if (!v.cents) throw fail('VALOR_INVALIDO', 'Informe o valor do benefício'); }
  if (kind === 'texto' && !v.text) throw fail('DESCRICAO_OBRIGATORIA', 'Descreva o benefício');
  const active = truthy(b.active) ? 1 : 0;
  if (active && !kind) throw fail('BENEFICIO_OBRIGATORIO', 'Defina o benefício antes de ligar o programa de indicação');
  db.prepare(`INSERT INTO mkt_referral_program (company_id, active, benefit_kind, benefit_pct, benefit_cents, benefit_text, conditions, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(company_id) DO UPDATE SET active = excluded.active, benefit_kind = excluded.benefit_kind, benefit_pct = excluded.benefit_pct,
    benefit_cents = excluded.benefit_cents, benefit_text = excluded.benefit_text, conditions = excluded.conditions, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(cid, active, kind, v.pct, v.cents, kind === 'texto' ? v.text : null, v.conditions, u.id, now());
  audit(cid, who(u), 'marketing.indicacao_programa', 'mkt_referral_program', cid, { antes: { ativo: cur.active, tipo: cur.benefit_kind, pct: cur.benefit_pct, valor_cents: cur.benefit_cents }, depois: { ativo: active, tipo: kind, pct: v.pct, valor_cents: v.cents } });
  return getProgram(cid, actor);
}
const CODE_RE = /\bIND-?([A-HJ-NP-Z2-9]{5})\b/i;
/** Código de indicação do cliente (cria na primeira vez). */
export function referrerCode(cid, actor, customerId) {
  const u = attendant(actor);
  const c = customerOf(cid, customerId, actor);
  let code = db.prepare('SELECT code FROM mkt_referral_codes WHERE company_id = ? AND customer_id = ?').pluck().get(cid, c.id);
  if (!code) {
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let i = 0; i < 20 && !code; i++) {
      const tryCode = `IND-${Array.from(crypto.randomBytes(5), (x) => abc[x % abc.length]).join('')}`;
      if (!db.prepare('SELECT 1 FROM mkt_referral_codes WHERE company_id = ? AND code = ?').get(cid, tryCode)) code = tryCode;
    }
    db.prepare('INSERT INTO mkt_referral_codes (company_id, customer_id, code, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(cid, c.id, code, u.id, now());
    audit(cid, who(u), 'marketing.indicacao_codigo', 'customer', c.id, { codigo: code });
  }
  const p = program(cid);
  return { code, customer_id: c.id, programa_ativo: !!p.active, texto_sugerido: `Indique a ${nomeMarca(cid)}! Quem chamar no WhatsApp com o código ${code} é atendido como sua indicação.` };
}
function referralClash(cid, { customerId = null, phone = null }) {
  if (customerId && db.prepare("SELECT 1 FROM mkt_referrals WHERE company_id = ? AND referred_customer_id = ? AND status != 'cancelado'").get(cid, customerId)) return true;
  if (phone) for (const v of phoneVariants(phone)) if (db.prepare("SELECT 1 FROM mkt_referrals WHERE company_id = ? AND referred_phone = ? AND status != 'cancelado'").get(cid, v)) return true;
  return false;
}
/** A equipe registra uma indicação: indicador (cliente ou código) e indicado (cliente ou nome + telefone). */
export function createReferral(cid, actor, b = {}) {
  const u = attendant(actor);
  let referrer = null;
  if (b.code) {
    const m = String(b.code).toUpperCase().match(CODE_RE);
    const code = m ? `IND-${m[1].toUpperCase()}` : null;
    referrer = code ? db.prepare('SELECT customer_id FROM mkt_referral_codes WHERE company_id = ? AND code = ?').pluck().get(cid, code) : null;
    if (!referrer) throw notFound('Código de indicação não encontrado nesta empresa');
  } else {
    referrer = customerOf(cid, b.referrer_customer_id).id;
    recusarOutraCarteira(cid, actor, referrer, 'registrar indicação em nome dele'); // 199 (P-197c): indicador escolhido pelo cadastro
  }
  // pelo CÓDIGO (IND-XXXXX) o indicador não é conferido: quem traz o código é o indicado, como na captura automática do WhatsApp;
  // a resposta e a lista saem sem o nome do indicador quando ele é de outra carteira (referralView)
  const ref = customerOf(cid, referrer);
  let referredId = b.referred_customer_id ? customerOf(cid, b.referred_customer_id).id : null;
  const phone = normPhone(b.referred_phone) || (referredId ? phonesOfCustomer(cid, referredId)[0] || null : null);
  const name = referredId ? custName(cid, referredId) : txt(b.referred_name, 120);
  if (!referredId && (!name || !phone)) throw fail('INDICADO_OBRIGATORIO', 'Informe o cliente indicado ou o nome e o WhatsApp de quem foi indicado');
  if (!referredId && phone) referredId = customersByPhone(cid, phone)[0] || null;
  if (referredId) recusarOutraCarteira(cid, actor, referredId, 'registrar indicação para ele'); // 199 (P-197c): indicado já cadastrado (pelo código ou pelo WhatsApp)
  if (referredId === ref.id || (phone && phonesOfCustomer(cid, ref.id).some((p) => phoneVariants(p).includes(phone)))) throw fail('AUTOINDICACAO', 'O cliente não pode indicar a si mesmo');
  if (referralClash(cid, { customerId: referredId, phone })) throw fail('JA_INDICADO', 'Esta pessoa já tem uma indicação registrada (vale a primeira)', 409);
  const t = now();
  const code = db.prepare('SELECT code FROM mkt_referral_codes WHERE company_id = ? AND customer_id = ?').pluck().get(cid, ref.id) || null;
  const id = Number(db.prepare(`INSERT INTO mkt_referrals (company_id, referrer_customer_id, code, referred_customer_id, referred_name, referred_phone, method, status, note, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'manual', 'indicado', ?, ?, ?, ?)`).run(cid, ref.id, code, referredId, name, phone, longTxt(b.note, 500), u.id, t, t).lastInsertRowid);
  audit(cid, who(u), 'marketing.indicacao_registrada', 'mkt_referral', id, { indicador: ref.id, indicado: referredId, metodo: 'manual' });
  syncReferrals(cid);
  return referralView(cid, db.prepare('SELECT * FROM mkt_referrals WHERE id = ?').get(id), actor);
}
/** Primeira mensagem com código IND-XXXXX (WhatsApp ou chat do site): indicação automática e origem "indicação". */
export function captureReferral(chatId, text) {
  const cid = SITE_COMPANY;
  const id = String(chatId || '');
  if (!id || id.endsWith('@g.us') || id.endsWith('@broadcast')) return null;
  const m = String(text || '').match(CODE_RE);
  if (!m) return null;
  const code = `IND-${m[1].toUpperCase()}`;
  const referrer = db.prepare('SELECT customer_id FROM mkt_referral_codes WHERE company_id = ? AND code = ?').pluck().get(cid, code);
  if (!referrer) return null;
  if (db.prepare('SELECT 1 FROM mkt_referrals WHERE company_id = ? AND chat_id = ?').get(cid, id)) return null;
  const chat = db.prepare('SELECT name, phone FROM chats WHERE id = ?').get(id) || {};
  const phone = id.endsWith('@s.whatsapp.net') ? normPhone(id.split('@')[0]) : normPhone(chat.phone);
  const referredId = phone ? customersByPhone(cid, phone)[0] || null : null;
  if (referredId === referrer || (phone && phonesOfCustomer(cid, referrer).some((p) => phoneVariants(p).includes(phone)))) return null; // autoindicação
  if (referralClash(cid, { customerId: referredId, phone })) return null;
  const t = now();
  const rid = Number(db.prepare(`INSERT INTO mkt_referrals (company_id, referrer_customer_id, code, referred_customer_id, referred_name, referred_phone, chat_id, method, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'automatico', 'indicado', ?, ?)`).run(cid, referrer, code, referredId, txt(chat.name, 120), phone, id, t, t).lastInsertRowid);
  // a origem automática genérica da conversa (WhatsApp/site sem campanha) passa a ser "indicação"
  db.prepare(`UPDATE mkt_origins SET channel = 'indicacao', detail = ?, evidence = ?, updated_at = ? WHERE company_id = ? AND subject_type = 'conversa' AND subject_id = ?
    AND method = 'automatico' AND campaign_id IS NULL`).run(`indicado pelo código ${code}`, `código de indicação ${code} na primeira mensagem`, t, cid, id);
  recordAutoOrigin(cid, { subject_type: 'conversa', subject_id: id, channel: 'indicacao', detail: `indicado pelo código ${code}`, evidence: `código de indicação ${code} na primeira mensagem` });
  audit(cid, { type: 'system' }, 'marketing.indicacao_registrada', 'mkt_referral', rid, { indicador: referrer, metodo: 'automatico' });
  return rid;
}
bus.on('incoming', ({ chat, message, opened }) => {
  try { if (opened && chat?.id && hasTable('mkt_referrals')) captureReferral(chat.id, message?.body); } catch (err) { console.error('Marketing: indicação:', err.message); }
});
/** Indicado com contrato emitido (não cancelado) depois da indicação → convertido, com o benefício do programa congelado. */
export function syncReferrals(cid) {
  if (!hasTable('contracts')) return 0;
  let n = 0;
  const p = program(cid);
  for (const r of db.prepare("SELECT * FROM mkt_referrals WHERE company_id = ? AND status = 'indicado'").all(cid)) {
    let refId = r.referred_customer_id;
    if (!refId && r.referred_phone) {
      refId = customersByPhone(cid, r.referred_phone)[0] || null;
      if (refId) db.prepare('UPDATE mkt_referrals SET referred_customer_id = ?, updated_at = ? WHERE id = ?').run(refId, now(), r.id);
    }
    if (!refId) continue;
    if (refId === r.referrer_customer_id) { db.prepare("UPDATE mkt_referrals SET status = 'cancelado', note = 'autoindicação', updated_at = ? WHERE id = ?").run(now(), r.id); continue; }
    const k = db.prepare(`SELECT k.id, k.created_at FROM contracts k LEFT JOIN reservation_requests rr ON rr.id = k.reservation_id
      WHERE k.company_id = ? AND k.status != 'cancelado' AND (k.customer_id = ? OR rr.customer_id = ?) AND k.created_at >= ? ORDER BY k.created_at LIMIT 1`).get(cid, refId, refId, r.created_at);
    if (!k) continue;
    db.prepare(`UPDATE mkt_referrals SET status = 'convertido', contract_id = ?, converted_at = ?, benefit_kind = ?, benefit_pct = ?, benefit_cents = ?, benefit_text = ?, updated_at = ? WHERE id = ?`)
      .run(k.id, k.created_at, p.active ? p.benefit_kind : null, p.active ? p.benefit_pct : null, p.active ? p.benefit_cents : null, p.active ? p.benefit_text : null, now(), r.id);
    audit(cid, { type: 'system' }, 'marketing.indicacao_convertida', 'mkt_referral', r.id, { contrato: k.id });
    n++;
  }
  return n;
}
// 199 (P-197c): restrição por carteira nas indicações. A indicação aparece para quem é restrito quando ele vê o indicador,
// vê o indicado cadastrado ou foi ele quem registrou; o lado que é de outra carteira sai sem nome, telefone e código do cadastro.
const OUTRA_CARTEIRA = 'Cliente de outra carteira';
function ladosVisiveis(cid, actor, r) {
  const uid = carteiraDe(cid, actor);
  if (!uid) return { indicador: true, indicado: true, linha: true };
  const indicador = visivelPara(uid, cid, r.referrer_customer_id);
  const indicado = r.referred_customer_id ? visivelPara(uid, cid, r.referred_customer_id) : indicador || Number(r.created_by) === uid;
  return { indicador, indicado, linha: indicador || (r.referred_customer_id ? indicado : false) || Number(r.created_by) === uid };
}
function referralView(cid, r, actor = null) {
  const v = ladosVisiveis(cid, actor, r);
  return {
    ...r, ...(v.indicador ? {} : { referrer_customer_id: null, code: null }), ...(v.indicado ? {} : { referred_customer_id: null, referred_name: null, referred_phone: null, chat_id: null }),
    status_label: REFERRAL_STATUS[r.status] || r.status, referrer_name: v.indicador ? custName(cid, r.referrer_customer_id) : OUTRA_CARTEIRA,
    referred_label: v.indicado ? (custName(cid, r.referred_customer_id) || r.referred_name) : OUTRA_CARTEIRA,
    contract_number: r.contract_id && hasTable('contracts') ? db.prepare('SELECT number FROM contracts WHERE id = ? AND company_id = ?').pluck().get(r.contract_id, cid) : null,
    benefit_label: benefitLabel(r), approved_name: userName(r.approved_by), granted_name: userName(r.granted_by),
  };
}
export function listReferrals(cid, actor, { status = '' } = {}) {
  viewer(actor);
  syncReferrals(cid);
  const rows = status
    ? comTeto('SELECT * FROM mkt_referrals WHERE company_id = ? AND status = ? ORDER BY id DESC', [cid, status], 500)
    : comTeto('SELECT * FROM mkt_referrals WHERE company_id = ? ORDER BY id DESC', [cid], 500);
  const ranking = db.prepare(`SELECT referrer_customer_id AS id, COUNT(*) AS indicacoes, SUM(status IN ('convertido','beneficio_aprovado','beneficio_concedido')) AS convertidas
    FROM mkt_referrals WHERE company_id = ? AND status != 'cancelado' GROUP BY referrer_customer_id ORDER BY convertidas DESC, indicacoes DESC LIMIT 20`).all(cid)
    .filter((x) => veCliente(cid, actor, x.id)) // 199 (P-197c): ranking sem indicador de outra carteira
    .map((x) => ({ ...x, name: custName(cid, x.id) }));
  const list = levarTeto(rows, rows.filter((r) => ladosVisiveis(cid, actor, r).linha).map((r) => referralView(cid, r, actor))); // 221 (P-219a)
  return { list, ...tetoDe(list), ranking, status: REFERRAL_STATUS, program: getProgram(cid, actor) };
}
function referralOf(cid, id, actor = null) {
  const r = db.prepare('SELECT * FROM mkt_referrals WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r || !ladosVisiveis(cid, actor, r).linha) throw notFound('Indicação não encontrada'); // 199: escondida = igual à que não existe
  return r;
}
/** Aprovar o benefício: pessoa com "Marketing: aprovar desconto", conforme as alçadas (tipo "indicacao"). */
export function approveBenefit(cid, actor, id, b = {}) {
  const u = approver(actor);
  const r = referralOf(cid, id, actor);
  if (r.status !== 'convertido') throw fail('SITUACAO_INVALIDA', 'Só uma indicação convertida (indicado com contrato) tem benefício a aprovar');
  if (!r.benefit_kind) throw fail('SEM_BENEFICIO', 'O programa de indicação não tinha benefício definido quando o indicado fechou contrato');
  const alc = checkAlcada(cid, 'indicacao', r.benefit_cents || 0, actor, { requesterId: r.created_by, refId: r.id, comentario: b.note });
  if (!alc.concluida) {
    audit(cid, who(u), 'marketing.indicacao_aprovacao_etapa', 'mkt_referral', r.id, { etapa: alc.etapa, de: alc.etapas });
    return { ...referralView(cid, r, actor), alcada: alc };
  }
  db.prepare("UPDATE mkt_referrals SET status = 'beneficio_aprovado', approved_by = ?, approved_at = ?, note = COALESCE(?, note), updated_at = ? WHERE id = ?").run(u.id, now(), longTxt(b.note, 500), now(), r.id);
  audit(cid, who(u), 'marketing.indicacao_beneficio_aprovado', 'mkt_referral', r.id, { valor_cents: r.benefit_cents, pct: r.benefit_pct, ...(alc.autoaprovada ? { autoaprovada: true } : {}) });
  return { ...referralView(cid, referralOf(cid, r.id), actor), alcada: alc };
}
/** Conceder (a equipe lançou o benefício onde couber) ou cancelar (com motivo). Nada vai para o financeiro sozinho. */
export function decideReferral(cid, actor, id, b = {}) {
  const u = manager(actor);
  const r = referralOf(cid, id, actor);
  const action = String(b.action || '');
  if (action === 'conceder') {
    if (r.status !== 'beneficio_aprovado') throw fail('SITUACAO_INVALIDA', 'Só um benefício aprovado pode ser marcado como concedido');
    if (!txt(b.note)) throw fail('ONDE_OBRIGATORIO', 'Diga onde o benefício foi lançado (ex.: desconto na fatura 123)');
    db.prepare("UPDATE mkt_referrals SET status = 'beneficio_concedido', granted_by = ?, granted_at = ?, note = ?, updated_at = ? WHERE id = ?").run(u.id, now(), longTxt(b.note, 500), now(), r.id);
    audit(cid, who(u), 'marketing.indicacao_beneficio_concedido', 'mkt_referral', r.id, {});
  } else if (action === 'cancelar') {
    if (['beneficio_concedido', 'cancelado'].includes(r.status)) throw fail('SITUACAO_INVALIDA', 'Esta indicação já está encerrada');
    if (!txt(b.note)) throw fail('MOTIVO_OBRIGATORIO', 'Informe o motivo do cancelamento');
    if (r.status === 'convertido') registrarReprovacao(cid, 'indicacao', r.id, actor, { valorCents: r.benefit_cents || 0, comentario: b.note });
    db.prepare("UPDATE mkt_referrals SET status = 'cancelado', note = ?, updated_at = ? WHERE id = ?").run(longTxt(b.note, 500), now(), r.id);
    audit(cid, who(u), 'marketing.indicacao_cancelada', 'mkt_referral', r.id, { antes: r.status });
  } else throw fail('ACAO_INVALIDA', 'Escolha: conceder ou cancelar');
  return referralView(cid, referralOf(cid, r.id), actor);
}
registrarTipo('indicacao', { label: 'Benefício de indicação (Marketing)', perm: 'marketing.desconto.aprovar', ver: ['marketing.ver', 'marketing.gerenciar', 'marketing.desconto.aprovar'], onde: '📣 Marketing › 🤝 Indicações', valor: 'benefício em R$ (percentual = R$ 0)' }, {
  // 222 (P-221c): ateTeto avisa a fila das Alçadas quando esta origem veio cheia (500)
  pendentes: (cid) => ateTeto(500, db.prepare("SELECT id, benefit_cents, created_by FROM mkt_referrals WHERE company_id = ? AND status = 'convertido' AND benefit_kind IS NOT NULL ORDER BY id LIMIT 500").all(cid))
    .map((r) => ({ ref_id: r.id, label: `Indicação #${r.id}`, valor_cents: r.benefit_cents || 0, versao: '', requesters: [r.created_by] })),
  label: (id) => `Indicação #${id}`,
});

// ========================================================================== NPS AUTOMÁTICO
export const NPS_DEFAULT_MESSAGE = 'Olá, {primeiro_nome}! Obrigado por alugar com a SAL. 🚗 Como foi a sua locação? Responda esta mensagem só com uma nota de 0 a 10, ou dê a nota na sua Minha conta: {link}';
export const NPS_FOOTER = '\n\n_Para não receber mais mensagens automáticas, responda SAIR._';
function npsSettings(cid) {
  return db.prepare('SELECT * FROM mkt_nps_settings WHERE company_id = ?').get(cid)
    || { company_id: cid, enabled: 0, enabled_at: null, delay_hours: 24, max_age_days: 7, hour_start: 9, hour_end: 19, daily_limit: 20, message: null, capture_reply: 1 };
}
export function getNpsSettings(cid, actor) {
  viewer(actor);
  const s = npsSettings(cid);
  return { ...s, capture_reply: s.capture_reply == null ? 1 : s.capture_reply, message: s.message || NPS_DEFAULT_MESSAGE, default_message: NPS_DEFAULT_MESSAGE, so_empresa_do_site: cid !== SITE_COMPANY, janela_resposta_h: NPS_REPLY_WINDOW_H };
}
export function saveNpsSettings(cid, actor, b = {}) {
  const u = manager(actor);
  const cur = npsSettings(cid);
  const enabled = truthy(b.enabled) ? 1 : 0;
  if (enabled && cid !== SITE_COMPANY) throw fail('SO_EMPRESA_DO_SITE', 'O convite automático usa a Minha conta do site e o WhatsApp, que atendem só a empresa principal');
  const message = longTxt(b.message, 1000) || null;
  if (message && !message.includes('{link}')) throw fail('LINK_OBRIGATORIO', 'A mensagem precisa ter {link} (o endereço da Minha conta, onde o cliente dá a nota)');
  const v = {
    enabled, enabled_at: enabled ? (cur.enabled ? cur.enabled_at : now()) : cur.enabled_at,
    delay_hours: int(b.delay_hours, 1, 168, cur.delay_hours), max_age_days: int(b.max_age_days, 1, 30, cur.max_age_days),
    hour_start: int(b.hour_start, 8, 19, cur.hour_start), hour_end: int(b.hour_end, 9, 20, cur.hour_end), daily_limit: int(b.daily_limit, 1, 50, cur.daily_limit),
    capture_reply: b.capture_reply === undefined ? (cur.capture_reply == null ? 1 : cur.capture_reply) : (truthy(b.capture_reply) ? 1 : 0),
  };
  if (v.hour_end <= v.hour_start) throw fail('HORARIO_INVALIDO', 'O horário final precisa ser depois do inicial');
  db.prepare(`INSERT INTO mkt_nps_settings (company_id, enabled, enabled_at, delay_hours, max_age_days, hour_start, hour_end, daily_limit, message, capture_reply, updated_by, updated_at)
    VALUES (@cid, @enabled, @enabled_at, @delay_hours, @max_age_days, @hour_start, @hour_end, @daily_limit, @message, @capture_reply, @u, @t)
    ON CONFLICT(company_id) DO UPDATE SET enabled = excluded.enabled, enabled_at = excluded.enabled_at, delay_hours = excluded.delay_hours, max_age_days = excluded.max_age_days,
      hour_start = excluded.hour_start, hour_end = excluded.hour_end, daily_limit = excluded.daily_limit, message = excluded.message, capture_reply = excluded.capture_reply,
      updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run({ cid, ...v, message, u: u.id, t: now() });
  audit(cid, who(u), 'marketing.nps_configurado', 'mkt_nps_settings', cid, { ligado: enabled, espera_h: v.delay_hours, limite_dia: v.daily_limit, horario: `${v.hour_start}-${v.hour_end}`, resposta_no_whatsapp: v.capture_reply });
  return getNpsSettings(cid, actor);
}
const endExpr = () => (hasCol('reservation_requests', 'end_at') ? "COALESCE(r.end_at, CAST(json_extract(r.input_json, '$.end_at') AS INTEGER))" : "CAST(json_extract(r.input_json, '$.end_at') AS INTEGER)");
/** Contratos que já podem receber o convite (fim da locação passado + espera; não avaliados; sem convite). */
export function npsCandidates(cid, t = now()) {
  const s = npsSettings(cid);
  if (!s.enabled || !hasTable('contracts')) return [];
  const from = Math.max(s.enabled_at || t, t - s.max_age_days * 86400);
  return db.prepare(`SELECT k.id AS contract_id, k.number, COALESCE(k.customer_id, r.customer_id) AS customer_id, r.customer_name, r.customer_phone, r.chat_id, ${endExpr()} AS end_at
    FROM contracts k JOIN reservation_requests r ON r.id = k.reservation_id AND r.company_id = k.company_id
    WHERE k.company_id = ? AND k.status IN ('aceito', 'assinado')
      AND ${endExpr()} IS NOT NULL AND ${endExpr()} <= ? AND ${endExpr()} >= ?
      AND NOT EXISTS (SELECT 1 FROM mkt_nps_invites i WHERE i.company_id = k.company_id AND i.contract_id = k.id)
      ${hasTable('crm_nps') ? 'AND NOT EXISTS (SELECT 1 FROM crm_nps n WHERE n.company_id = k.company_id AND n.contract_id = k.id)' : ''}
    ORDER BY end_at LIMIT 50`).all(cid, t - s.delay_hours * 3600, from);
}
function chatFor(c) {
  if (c.chat_id && String(c.chat_id).endsWith('@s.whatsapp.net')) return c.chat_id;
  const phones = [normPhone(c.customer_phone), ...(c.customer_id ? phonesOfCustomer(SITE_COMPANY, c.customer_id) : [])].filter(Boolean);
  for (const p of phones) for (const j of jidsOf(p)) if (db.prepare('SELECT 1 FROM chats WHERE id = ?').get(j)) return j;
  return null;
}
async function defaultSiteUrl() {
  try { const store = await import('./portal/store.js'); return `${new URL(store.settings().track_url).origin}/minha-conta`; } catch { return null; }
}
async function defaultSend(jid, text) {
  const wa = await import('./wa/index.js');
  const sent = await wa.sendText(jid, text);
  return sent?.key?.id || null;
}
async function defaultConnected() {
  try { const wa = await import('./wa/index.js'); return wa.getState().status === 'conectado'; } catch { return false; }
}
const firstName = (n) => { const f = String(n || '').trim().split(/\s+/)[0] || ''; return /^[\p{L}'-]{2,}$/u.test(f) ? f.charAt(0).toUpperCase() + f.slice(1).toLowerCase() : ''; };
export function renderNps(tpl, { name, link, contract }) {
  return String(tpl || NPS_DEFAULT_MESSAGE).replace(/\{primeiro_nome\}/gi, firstName(name)).replace(/\{link\}/gi, link).replace(/\{contrato\}/gi, contract || '')
    .replace(/,\s*(?=[!.?,])/g, '').replace(/ +([,!.?])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim() + NPS_FOOTER;
}
// 172 (decisão delegada de 21/12/2026, P-37): "NPS automático: ligar depois que o WhatsApp oficial (P-09) estiver ativo".
// Com company_settings 'mkt_nps_ligar_com_oficial' = '1' (padrão gravado pela migração 172), o convite liga sozinho UMA vez
// quando o provedor oficial (Meta/360dialog/Telnyx) estiver ativo e conectado — e só se ninguém configurou o NPS à mão
// (configuração de pessoa sempre prevalece; desligar depois mantém desligado). Fica na auditoria como ação do sistema.
async function defaultOficialAtivo() {
  try { const wa = await import('./wa/index.js'); return wa.activeProvider() !== 'baileys' && wa.getState().status === 'conectado'; } catch { return false; }
}
export async function npsLigarComOficial(cid, deps = {}) {
  if (companySetting(cid, 'mkt_nps_ligar_com_oficial', '0') !== '1') return false;
  const row = db.prepare('SELECT * FROM mkt_nps_settings WHERE company_id = ?').get(cid);
  if (row && (row.enabled || row.updated_by != null)) return false; // uma pessoa já decidiu
  if (!(await (deps.oficialAtivo || defaultOficialAtivo)())) return false;
  const t = now();
  db.prepare(`INSERT INTO mkt_nps_settings (company_id, enabled, enabled_at, updated_by, updated_at) VALUES (?, 1, ?, NULL, ?)
    ON CONFLICT(company_id) DO UPDATE SET enabled = 1, enabled_at = excluded.enabled_at, updated_at = excluded.updated_at`).run(cid, t, t);
  setCompanySetting(cid, 'mkt_nps_ligar_com_oficial', 'feito');
  audit(cid, { type: 'system' }, 'marketing.nps_ligado_automatico', 'mkt_nps_settings', cid, { motivo: 'WhatsApp oficial ativo (decisão do dono de 21/12/2026)' });
  return true;
}
let npsNextAt = 0; // próximo envio permitido (ms): espaçamento aleatório entre convites
let npsRunning = false;
export function _resetNpsPacing() { npsNextAt = 0; }
/**
 * Uma rodada do convite automático (no máximo UM envio). Dependências injetáveis para teste:
 * { now (s), send(jid, text) → message_id, connected() → bool, siteUrl() → url, gapMs: [min, max] }.
 */
export async function npsTick(deps = {}) {
  if (npsRunning) return { skipped: 'rodando' };
  npsRunning = true;
  try {
    const cid = SITE_COMPANY;
    if (!hasTable('mkt_nps_settings')) return { skipped: 'sem_tabela' };
    let s = npsSettings(cid);
    if (!s.enabled && !(await npsLigarComOficial(cid, deps))) return { skipped: 'desligado' }; // 172 (P-37)
    s = npsSettings(cid);
    const t = deps.now || now();
    const nowMs = t * 1000;
    const { hour, day } = localParts(new Date(nowMs));
    if (hour < s.hour_start || hour >= s.hour_end) return { skipped: 'fora_do_horario' };
    if (nowMs < npsNextAt) return { skipped: 'espacamento' };
    if (hasTable('broadcasts') && db.prepare("SELECT 1 FROM broadcasts WHERE status = 'enviando' LIMIT 1").get()) return { skipped: 'disparo_em_andamento' };
    const sentToday = db.prepare("SELECT COUNT(*) FROM mkt_nps_invites WHERE company_id = ? AND status IN ('enviado', 'enviando', 'falhou') AND sent_at >= ?").pluck().get(cid, dayStartTs(day));
    if (sentToday >= s.daily_limit) return { skipped: 'limite_do_dia' };
    const connected = deps.connected || defaultConnected;
    if (!(await connected())) return { skipped: 'whatsapp_desconectado' };
    const link = await (deps.siteUrl || defaultSiteUrl)();
    if (!link || !/^https:\/\//.test(link)) return { skipped: 'sem_link_da_minha_conta' };
    const skip = (c, reason, chatId = null) => db.prepare("INSERT OR IGNORE INTO mkt_nps_invites (company_id, contract_id, customer_id, chat_id, status, reason, created_at) VALUES (?, ?, ?, ?, 'pulado', ?, ?)")
      .run(cid, c.contract_id, c.customer_id || null, chatId, reason, t);
    for (const c of npsCandidates(cid, t)) {
      const jid = chatFor(c);
      if (!jid) { skip(c, 'sem conversa no WhatsApp'); continue; }
      if (optedOut([...new Set([jid, ...jidsOf(jid.split('@')[0])])])) { skip(c, 'respondeu SAIR', jid); continue; }
      if (c.customer_id) {
        const last = db.prepare('SELECT action FROM mkt_consents WHERE company_id = ? AND customer_id = ? ORDER BY id DESC LIMIT 1').pluck().get(cid, c.customer_id);
        if (last === 'revogado') { skip(c, 'retirou a autorização de mensagens', jid); continue; }
      }
      const name = c.customer_id ? custName(cid, c.customer_id) || c.customer_name : c.customer_name;
      const text = renderNps(s.message, { name, link, contract: c.number });
      const id = Number(db.prepare("INSERT INTO mkt_nps_invites (company_id, contract_id, customer_id, chat_id, status, sent_at, created_at) VALUES (?, ?, ?, ?, 'enviando', ?, ?)")
        .run(cid, c.contract_id, c.customer_id || null, jid, t, t).lastInsertRowid);
      const [lo, hi] = deps.gapMs || [90000, 240000];
      npsNextAt = nowMs + lo + Math.random() * (hi - lo);
      try {
        const messageId = await (deps.send || defaultSend)(jid, text);
        db.prepare("UPDATE mkt_nps_invites SET status = 'enviado', message_id = ? WHERE id = ?").run(messageId, id);
        try {
          recordMessage({ chatId: jid, incoming: false, message: { id: messageId || `nps-${id}`, from_me: 1, user_id: null, type: 'text', body: text, author: '⭐ Pesquisa de satisfação', ts: t } });
        } catch { /* conversa sem registro local: o convite já está gravado */ }
        audit(cid, { type: 'system' }, 'marketing.nps_convite_enviado', 'contract', c.contract_id, { convite: id });
        return { sent: id, contract_id: c.contract_id };
      } catch (err) {
        db.prepare("UPDATE mkt_nps_invites SET status = 'falhou', reason = ? WHERE id = ?").run(String(err.message || 'erro').slice(0, 200), id);
        return { failed: id };
      }
    }
    return { skipped: 'nenhum_contrato' };
  } finally { npsRunning = false; }
}
setInterval(() => { npsTick().catch((err) => console.error('Marketing (NPS automático):', err.message)); }, 60000).unref();

export function listNpsInvites(cid, actor) {
  viewer(actor);
  const u55 = clausulaP55(actor, cid, '(SELECT COALESCE(k2.unit_id, r2.unit_id, r2.pickup_unit_id) FROM contracts k2 LEFT JOIN reservation_requests r2 ON r2.id = k2.reservation_id WHERE k2.id = i.contract_id)'); // 172 (P-55)
  const rows = comTeto(`SELECT i.*, k.number AS contract_number FROM mkt_nps_invites i LEFT JOIN contracts k ON k.id = i.contract_id
    WHERE i.company_id = ?${u55.sql} ORDER BY i.id DESC`, [cid, ...u55.args], 300);
  const answered = hasTable('crm_nps') ? new Map(db.prepare('SELECT contract_id, score FROM crm_nps WHERE company_id = ? AND contract_id IS NOT NULL').all(cid).map((r) => [r.contract_id, r.score])) : new Map();
  const list = rows.map((r) => ({ id: r.id, contract_id: r.contract_id, contract_number: r.contract_number, customer_name: custName(cid, r.customer_id), status: r.status, reason: r.reason, sent_at: r.sent_at, created_at: r.created_at, nota: answered.has(r.contract_id) ? answered.get(r.contract_id) : null, respondido_no_whatsapp: !!r.answered_at, respondido_em: r.answered_at || null }));
  const enviados = list.filter((x) => x.status === 'enviado');
  const respondidos = enviados.filter((x) => x.nota != null).length;
  return { list, ...tetoDe(rows), count: { enviados: enviados.length, respondidos, taxa_resposta_pct: enviados.length ? Math.round((respondidos / enviados.length) * 100) : null, pulados: list.filter((x) => x.status === 'pulado').length, falhas: list.filter((x) => x.status === 'falhou').length, aguardando: npsCandidates(cid).length }, settings: getNpsSettings(cid, actor) };
}

// ========================================================================== NPS: NOTA RESPONDIDA NO WHATSAPP (109)
// O cliente responde o convite automático só com a nota ("9"). Gancho ADITIVO na chegada da mensagem:
//  - nunca lança erro, roda depois (setImmediate) e NÃO muda nada no fluxo da mensagem: o robô, os menus, a fila e
//    a pesquisa de satisfação do atendimento (1 a 5) seguem exatamente como antes; aqui só se GRAVA a nota;
//  - só captura quando NÃO há ambiguidade. Todas as condições abaixo precisam valer, senão não captura:
//      1) conversa individual de WhatsApp (…@s.whatsapp.net), mensagem de texto que é SÓ um número de 0 a 10;
//      2) não é a resposta da pesquisa de satisfação do atendimento (ratingReply) e a conversa não está com o robô
//         no meio de um menu/fluxo, com o Lion ou num agendamento (conversa já aberta com bot_state/flow_state);
//      3) existe EXATAMENTE UM convite NPS "enviado", não respondido, para esta conversa, enviado há no máximo
//         NPS_REPLY_WINDOW_H horas, de um contrato ainda sem nota (crm_nps);
//      4) a última mensagem visível da conversa ANTES desta resposta (ignorando notas internas do sistema) é o
//         próprio convite — se a equipe, o robô ou o cliente escreveram algo entre o convite e o número, o número
//         pode ser resposta a outra coisa, e não é capturado;
//      5) a captura está ligada na configuração do NPS automático (vem ligada; só age onde houve convite).
//  - grava em crm_nps (canal "whatsapp") ligada ao contrato do convite, marca o convite como respondido e deixa uma
//    nota interna na conversa (não vai ao cliente). Sem resposta automática ao cliente.
export const NPS_REPLY_WINDOW_H = 72;
const NPS_ONLY_NUMBER = /^\s*(10|[0-9])\s*$/;
/** Tenta gravar a nota NPS de uma mensagem recebida. Devolve { captured, motivo }. Nunca lança. */
export function captureNpsReply(ev, t = now()) {
  try {
    const { chat, message, opened = false, ratingReply = false } = ev || {};
    const chatId = String(chat?.id || '');
    if (!chatId.endsWith('@s.whatsapp.net')) return { captured: false, motivo: 'nao_e_conversa_individual' };
    if (!message || message.from_me || message.type !== 'text') return { captured: false, motivo: 'nao_e_texto_do_cliente' };
    const m = String(message.body ?? '').match(NPS_ONLY_NUMBER);
    if (!m) return { captured: false, motivo: 'nao_e_so_um_numero' };
    if (ratingReply) return { captured: false, motivo: 'pesquisa_do_atendimento' };
    if (!hasTable('mkt_nps_invites') || !hasCol('mkt_nps_invites', 'answered_at')) return { captured: false, motivo: 'sem_tabela' };
    if (!opened && (chat.bot_state || chat.flow_state || chat.manut_state)) return { captured: false, motivo: 'conversa_com_o_robo' };
    const cid = SITE_COMPANY;
    const s = npsSettings(cid);
    if (s.capture_reply === 0) return { captured: false, motivo: 'captura_desligada' };
    const invites = db.prepare(`SELECT * FROM mkt_nps_invites WHERE company_id = ? AND chat_id = ? AND status IN ('enviado', 'enviando') AND answered_at IS NULL
      AND sent_at >= ? ORDER BY id DESC LIMIT 3`).all(cid, chatId, t - NPS_REPLY_WINDOW_H * 3600);
    if (!invites.length) return { captured: false, motivo: 'sem_convite_pendente' };
    if (invites.length > 1 || invites[0].status !== 'enviado') return { captured: false, motivo: 'convite_ambiguo' };
    const inv = invites[0];
    if (hasTable('crm_nps') && db.prepare('SELECT 1 FROM crm_nps WHERE company_id = ? AND contract_id = ?').get(cid, inv.contract_id)) return { captured: false, motivo: 'contrato_ja_avaliado' };
    const cur = db.prepare('SELECT rowid AS rid FROM messages WHERE id = ? AND chat_id = ?').get(String(message.id), chatId);
    if (!cur) return { captured: false, motivo: 'mensagem_nao_gravada' };
    const prev = db.prepare(`SELECT id, from_me FROM messages WHERE chat_id = ? AND rowid < ? AND type NOT IN ('system', 'note') ORDER BY rowid DESC LIMIT 1`).get(chatId, cur.rid);
    const inviteMsgIds = [inv.message_id, `nps-${inv.id}`].filter(Boolean).map(String);
    if (!prev || !prev.from_me || !inviteMsgIds.includes(String(prev.id))) return { captured: false, motivo: 'convite_nao_e_a_ultima_mensagem' };
    const score = Number(m[1]);
    const done = db.transaction(() => {
      const upd = db.prepare('UPDATE mkt_nps_invites SET answered_at = ?, answer_score = ?, answer_message_id = ? WHERE id = ? AND answered_at IS NULL').run(t, score, String(message.id), inv.id);
      if (!upd.changes) return false;
      db.prepare(`INSERT INTO crm_nps (company_id, customer_id, contract_id, score, comment, channel, account_id, created_by, answered_at) VALUES (?, ?, ?, ?, NULL, 'whatsapp', NULL, NULL, ?)`)
        .run(cid, inv.customer_id || null, inv.contract_id, score, t);
      audit(cid, { type: 'system', id: 'nps.whatsapp' }, 'marketing.nps_respondido_whatsapp', 'contract', inv.contract_id, { convite: inv.id, nota: score });
      return true;
    })();
    if (!done) return { captured: false, motivo: 'ja_respondido' };
    const number = hasTable('contracts') ? db.prepare('SELECT number FROM contracts WHERE id = ?').pluck().get(inv.contract_id) : null;
    try { systemNote(chatId, `⭐ Nota ${score} da pesquisa NPS registrada pela resposta no WhatsApp${number ? ` (contrato ${number})` : ''}`); } catch { /* nota interna é só informativa */ }
    return { captured: true, score, invite_id: inv.id, contract_id: inv.contract_id };
  } catch (err) {
    try { console.error('Marketing (NPS pelo WhatsApp):', err?.message || err); } catch { /* nada */ }
    return { captured: false, motivo: 'erro' };
  }
}
bus.on('incoming', (ev) => {
  // depois do fluxo normal da mensagem e fora dele: nada aqui pode atrasar nem interromper o robô/atendimento
  try { setImmediate(() => { try { captureNpsReply(ev); } catch { /* nunca propaga */ } }); } catch { /* nunca propaga */ }
});

// ========================================================================== CALENDÁRIO EDITORIAL
export const EDITORIAL_STATUS = { ideia: 'Ideia', producao: 'Em produção', agendado: 'Agendado', publicado: 'Publicado', cancelado: 'Cancelado' };
export const EDITORIAL_CHANNELS = { instagram: 'Instagram', facebook: 'Facebook', google: 'Google (perfil da empresa)', site: 'Site / blog', whatsapp: 'WhatsApp (status/lista)', email: 'E-mail', outro: 'Outro' };
function editorialClean(cid, b, cur = {}) {
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const date = has('date') ? isoDate(b.date) : cur.date;
  if (!date) throw fail('DATA_INVALIDA', 'Informe a data da publicação');
  const channel = has('channel') ? String(b.channel || '') : cur.channel;
  if (!EDITORIAL_CHANNELS[channel]) throw fail('CANAL_INVALIDO', 'Escolha o canal');
  const title = has('title') ? txt(b.title, 160) : cur.title;
  if (!title) throw fail('TITULO_OBRIGATORIO', 'Dê um título');
  const status = has('status') ? String(b.status || 'ideia') : cur.status || 'ideia';
  if (!EDITORIAL_STATUS[status]) throw fail('SITUACAO_INVALIDA', 'Situação inválida');
  let campaign = has('campaign_id') ? (b.campaign_id ? Number(b.campaign_id) : null) : cur.campaign_id ?? null;
  if (campaign && !db.prepare('SELECT 1 FROM mkt_campaigns WHERE id = ? AND company_id = ?').get(campaign, cid)) throw fail('CAMPANHA_INVALIDA', 'Campanha não encontrada nesta empresa');
  let owner = has('owner_id') ? (b.owner_id ? Number(b.owner_id) : null) : cur.owner_id ?? null;
  if (owner && !db.prepare('SELECT 1 FROM users WHERE id = ? AND company_id = ?').get(owner, cid)) throw fail('RESPONSAVEL_INVALIDO', 'Responsável não encontrado nesta empresa');
  let link = has('link') ? txt(b.link, 500) : cur.link ?? null;
  if (link) { try { const u = new URL(link); if (!/^https?:$/.test(u.protocol)) throw new Error(); } catch { throw fail('LINK_INVALIDO', 'Link inválido (use http/https)'); } }
  if (status === 'publicado' && !link && !cur.link) link = null;
  campaign = campaign || null; owner = owner || null;
  return { date, channel, title, briefing: has('briefing') ? longTxt(b.briefing, 3000) : cur.briefing ?? null, status, campaign_id: campaign, owner_id: owner, link };
}
const editorialView = (x) => ({ ...x, channel_label: EDITORIAL_CHANNELS[x.channel] || x.channel, status_label: EDITORIAL_STATUS[x.status] || x.status, owner_name: userName(x.owner_id),
  campaign_name: x.campaign_id ? db.prepare('SELECT name FROM mkt_campaigns WHERE id = ?').pluck().get(x.campaign_id) : null });
export function listEditorial(cid, actor, { month = '' } = {}) {
  viewer(actor);
  const m = /^\d{4}-\d{2}$/.test(month) ? month : localParts().day.slice(0, 7);
  const rows = db.prepare("SELECT * FROM mkt_editorial WHERE company_id = ? AND substr(date, 1, 7) = ? ORDER BY date, id").all(cid, m);
  const atrasados = db.prepare("SELECT COUNT(*) FROM mkt_editorial WHERE company_id = ? AND date < ? AND status IN ('ideia', 'producao', 'agendado')").pluck().get(cid, localParts().day);
  return { month: m, list: rows.map(editorialView), atrasados, status: EDITORIAL_STATUS, channels: EDITORIAL_CHANNELS, users: db.prepare('SELECT id, name FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(cid) };
}
export function createEditorial(cid, actor, b = {}) {
  const u = manager(actor);
  const v = editorialClean(cid, b);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO mkt_editorial (company_id, date, channel, title, briefing, status, campaign_id, owner_id, link, created_by, created_at, updated_by, updated_at)
    VALUES (@cid, @date, @channel, @title, @briefing, @status, @campaign_id, @owner_id, @link, @u, @t, @u, @t)`).run({ cid, ...v, u: u.id, t }).lastInsertRowid);
  audit(cid, who(u), 'marketing.calendario_criado', 'mkt_editorial', id, { data: v.date, canal: v.channel, situacao: v.status });
  return editorialView(db.prepare('SELECT * FROM mkt_editorial WHERE id = ?').get(id));
}
export function updateEditorial(cid, actor, id, b = {}) {
  const u = manager(actor);
  const cur = db.prepare('SELECT * FROM mkt_editorial WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!cur) throw notFound('Publicação não encontrada');
  const v = editorialClean(cid, b, cur);
  db.prepare(`UPDATE mkt_editorial SET date = @date, channel = @channel, title = @title, briefing = @briefing, status = @status, campaign_id = @campaign_id, owner_id = @owner_id, link = @link,
    updated_by = @u, updated_at = @t WHERE id = @id`).run({ ...v, u: u.id, t: now(), id: cur.id });
  audit(cid, who(u), 'marketing.calendario_alterado', 'mkt_editorial', cur.id, { antes: { data: cur.date, situacao: cur.status }, depois: { data: v.date, situacao: v.status } });
  return editorialView(db.prepare('SELECT * FROM mkt_editorial WHERE id = ?').get(cur.id));
}

// ========================================================================== RESUMO
/** Contadores para a tela (sem dados pessoais). */
export function growthSummary(cid, actor) {
  viewer(actor);
  return {
    consentimentos_30d: db.prepare("SELECT COUNT(*) FROM mkt_consents WHERE company_id = ? AND action = 'concedido' AND at >= ?").pluck().get(cid, now() - 30 * 86400),
    indicacoes_abertas: db.prepare("SELECT COUNT(*) FROM mkt_referrals WHERE company_id = ? AND status IN ('indicado', 'convertido', 'beneficio_aprovado')").pluck().get(cid),
    beneficios_a_aprovar: db.prepare("SELECT COUNT(*) FROM mkt_referrals WHERE company_id = ? AND status = 'convertido' AND benefit_kind IS NOT NULL").pluck().get(cid),
    nps_ligado: !!npsSettings(cid).enabled,
    calendario_atrasado: db.prepare("SELECT COUNT(*) FROM mkt_editorial WHERE company_id = ? AND date < ? AND status IN ('ideia', 'producao', 'agendado')").pluck().get(cid, localParts().day),
    can_manage: can(actor, 'marketing.gerenciar'), can_approve: can(actor, 'marketing.desconto.aprovar'), can_attend: can(actor, 'crm.editar') || can(actor, 'marketing.gerenciar'),
    is_admin: isAdmin(actor.user), channels: CHANNELS,
  };
}

// ========================================================================== ROTAS (/api/marketing, junto do router de src/marketing.js)
export function marketingCrescimentoRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Marketing (crescimento):', err.message);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => ({ ...(req.body || {}) });
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  r.get('/crescimento', auth, wrap((req) => growthSummary(cid(req), actor(req))));
  r.get('/consentimentos', auth, wrap((req) => listConsents(cid(req), actor(req), qs(req))));
  r.get('/consentimentos/:customerId', auth, wrap((req) => ({ list: consentHistory(cid(req), actor(req), req.params.customerId) })));
  r.post('/consentimentos', auth, wrap((req) => setConsent(cid(req), actor(req), b(req))));
  r.get('/envios', auth, wrap((req) => listSends(cid(req), actor(req), qs(req))));
  r.post('/envios/previa', auth, wrap((req) => previewSend(cid(req), actor(req), b(req))));
  r.post('/envios', auth, wrap((req) => createSend(cid(req), actor(req), b(req))));
  r.get('/indicacoes', auth, wrap((req) => listReferrals(cid(req), actor(req), qs(req))));
  r.post('/indicacoes', auth, wrap((req) => createReferral(cid(req), actor(req), b(req))));
  r.get('/indicacoes/programa', auth, wrap((req) => getProgram(cid(req), actor(req))));
  r.put('/indicacoes/programa', auth, wrap((req) => saveProgram(cid(req), actor(req), b(req))));
  r.post('/indicacoes/codigo', auth, wrap((req) => referrerCode(cid(req), actor(req), b(req).customer_id)));
  r.post('/indicacoes/:id/aprovar', auth, wrap((req) => approveBenefit(cid(req), actor(req), req.params.id, b(req))));
  r.post('/indicacoes/:id/decidir', auth, wrap((req) => decideReferral(cid(req), actor(req), req.params.id, b(req))));
  r.get('/nps-automatico', auth, wrap((req) => listNpsInvites(cid(req), actor(req))));
  r.put('/nps-automatico', auth, wrap((req) => saveNpsSettings(cid(req), actor(req), b(req))));
  r.get('/calendario', auth, wrap((req) => listEditorial(cid(req), actor(req), qs(req))));
  r.post('/calendario', auth, wrap((req) => createEditorial(cid(req), actor(req), b(req))));
  r.put('/calendario/:id', auth, wrap((req) => updateEditorial(cid(req), actor(req), req.params.id, b(req))));
  return r;
}
