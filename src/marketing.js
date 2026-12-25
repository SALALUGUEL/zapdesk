// ---------------------------------------------------------------------------
// Marketing: campanhas, cupons de desconto e origem dos leads.
//  ORIGEM DOS LEADS (mkt_origins): de onde veio cada cliente (CRM), conversa (WhatsApp ou chat do site), pedido de
//    reserva ou solicitação do site. Canal (WhatsApp, site/chat, Google, Instagram, Facebook, indicação, licitação,
//    parceiro, campanha, outro), campanha e cupom opcionais, parâmetros utm_* e a EVIDÊNCIA de onde a informação saiu.
//    Captura AUTOMÁTICA só do que o sistema já recebe, sem inventar:
//      - chat do site: a página de origem (webchat_sessions.page — o endereço da página do site onde o chat abriu)
//        com utm_*, ?cupom=, gclid/fbclid ou o site de onde o visitante veio (Google, Instagram...);
//      - formulários do site: portal_requests.page (o site manda location.href) com os mesmos parâmetros;
//      - WhatsApp: a PRIMEIRA mensagem de uma conversa nova ou reaberta com o código de uma campanha/cupom cadastrado
//        ("CUPOM NATAL", "*Cupom:* NATAL" — a mensagem que o formulário de reserva do site monta) ou o texto do
//        botão do site ("Vim pelo site"); sem nada disso, o canal de entrada é WhatsApp;
//      - pedido de reserva: herda a origem da conversa (chat_id) ou do cliente; pedido com origem "site" vira site.
//    A primeira origem registrada vale (primeiro toque). Marcação MANUAL pela equipe sobrescreve a automática e fica
//    no audit (antes → depois). Nada é apagado.
//  CAMPANHAS (mkt_campaigns): nome, canal, período, orçamento investido INFORMADO, código, página de destino, utm_*,
//    observação e o link com UTM pronto para copiar (com ?cupom= quando há cupom ligado: o site já preenche o campo).
//    Indicadores calculados: leads, conversões (pedido com contrato emitido ou reserva confirmada), custo por lead =
//    investido ÷ leads, custo por conversão e receita atribuída. Sem leads: "—" (nada estimado).
//  CUPONS (mkt_coupons): código, % ou valor, validade, limite de usos, categorias de carro e uso registrado
//    (mkt_coupon_uses). O sistema NÃO aplica o desconto no preço: a cotação vem da Tabela de preços e mudar valor de
//    reserva, contrato ou fatura é decisão humana. A equipe valida o cupom, registra o uso no pedido e o desconto
//    aparece como SUGESTÃO; quem tem a permissão marca "aplicado" depois de lançar o desconto onde couber (proposta,
//    fatura). Nenhum cupom vem pronto.
//  RELATÓRIO por origem e por campanha no período: leads, pedidos de reserva, reservas confirmadas, contratos,
//    valor das reservas confirmadas, receita faturada e recebida (faturas ligadas ao contrato/pedido/cliente).
//  PERMISSÕES: marketing.ver (ver tudo) e marketing.gerenciar (campanhas, cupons, usos; HUMAN_ONLY — mexe com preço).
//    Marcar a origem: marketing.gerenciar ou crm.editar (atendente que pergunta "como nos conheceu?"). audit() em toda
//    mudança; tudo isolado por company_id. O Lion só CONSULTA os contadores; nunca cria campanha, cupom nem origem.
//    Dados pessoais nunca vão para logs nem para o audit.
// Documentação: docs/MARKETING.md
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe, ateTeto } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { isoDate, normPhone, ValidationError } from './core/validate.js';
import { PermissionError, can } from './core/permissions.js';
import { bus } from './chats.js';
import { checkAlcada, registrarReprovacao, registrarTipo, alcadaStatus } from './alcadas.js'; // 098: desconto de cupom só com aprovação humana conforme as alçadas
import { clausulaP55 } from './core/escopo-p55.js'; // 172 (P-55)
import { carteiraDe, sqlCarteira, veCliente } from './crm/carteira-197.js'; // 197: restrição por carteira (leitura)
import { enderecoDoSite } from './core/dados-empresa-214.js'; // 214 (P-211c)

migration('065_marketing_campanhas', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS mkt_campaigns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    channel TEXT NOT NULL DEFAULT 'outro',       -- mesmo vocabulário de mkt_origins.channel
    starts_at TEXT, ends_at TEXT,                -- período (AAAA-MM-DD)
    budget_cents INTEGER,                        -- orçamento investido INFORMADO (centavos)
    code TEXT,                                   -- código da campanha (ex.: NATAL), único por empresa
    landing_url TEXT,                            -- página de destino do link com UTM
    utm_source TEXT, utm_medium TEXT, utm_campaign TEXT,
    notes TEXT,
    active INTEGER NOT NULL DEFAULT 1,           -- arquivar = 0 (nunca apaga)
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_mkt_campaign_code ON mkt_campaigns(company_id, code) WHERE code IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_mkt_campaigns ON mkt_campaigns(company_id, active);
  CREATE TABLE IF NOT EXISTS mkt_coupons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    campaign_id INTEGER REFERENCES mkt_campaigns(id),
    code TEXT NOT NULL,
    kind TEXT NOT NULL,                          -- pct | valor
    pct REAL,                                    -- % de desconto (kind = pct)
    value_cents INTEGER,                         -- valor de desconto (kind = valor)
    valid_from TEXT, valid_until TEXT,           -- validade (AAAA-MM-DD, inclusive)
    max_uses INTEGER,                            -- NULL = sem limite
    category_ids TEXT NOT NULL DEFAULT '[]',     -- categorias de carro (vehicle_categories); [] = todas
    notes TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, code)
  );
  CREATE TABLE IF NOT EXISTS mkt_coupon_uses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    coupon_id INTEGER NOT NULL REFERENCES mkt_coupons(id),
    reservation_id INTEGER,                      -- pedido de reserva (reservation_requests), opcional
    customer_id INTEGER,                         -- cliente (customers), opcional
    base_cents INTEGER,                          -- valor sobre o qual o desconto foi SUGERIDO
    discount_cents INTEGER,                      -- desconto SUGERIDO (a equipe aplica onde couber)
    status TEXT NOT NULL DEFAULT 'sugerido',     -- sugerido | aplicado | cancelado
    note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL,
    decided_by INTEGER, decided_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_mkt_uses ON mkt_coupon_uses(company_id, coupon_id, status);
  CREATE TABLE IF NOT EXISTS mkt_origins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    subject_type TEXT NOT NULL,                  -- cliente | conversa | reserva | solicitacao
    subject_id TEXT NOT NULL,                    -- id do cliente / da conversa / do pedido / da solicitação
    channel TEXT NOT NULL,                       -- whatsapp | site | google | instagram | facebook | indicacao | licitacao | parceiro | campanha | outro
    campaign_id INTEGER, coupon_id INTEGER,
    utm_source TEXT, utm_medium TEXT, utm_campaign TEXT, utm_content TEXT, utm_term TEXT,
    detail TEXT,                                 -- quem indicou, nome do parceiro, observação
    method TEXT NOT NULL,                        -- automatico | manual
    evidence TEXT,                               -- de onde saiu (ex.: "utm_source na página do chat do site")
    customer_id INTEGER,                         -- cliente quando já se sabe (para juntar no relatório)
    first_at INTEGER NOT NULL,                   -- quando o lead chegou (data do registro de origem)
    created_by INTEGER, created_at INTEGER NOT NULL,
    updated_by INTEGER, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, subject_type, subject_id)
  );
  CREATE INDEX IF NOT EXISTS idx_mkt_origins ON mkt_origins(company_id, first_at);
  CREATE INDEX IF NOT EXISTS idx_mkt_origins_camp ON mkt_origins(company_id, campaign_id);`);
});

// ========================================================================== CONSTANTES
export const CHANNELS = {
  whatsapp: 'WhatsApp', site: 'Site / chat do site', google: 'Google', instagram: 'Instagram', facebook: 'Facebook',
  indicacao: 'Indicação', licitacao: 'Licitação', parceiro: 'Parceiro', campanha: 'Campanha', outro: 'Outro',
};
export const SUBJECTS = { cliente: 'Cliente (CRM)', conversa: 'Conversa', reserva: 'Pedido de reserva', solicitacao: 'Solicitação do site' };
export const COUPON_KINDS = { pct: 'Percentual (%)', valor: 'Valor (R$)' };
export const USE_STATUS = { sugerido: 'Sugerido (aguarda a equipe)', aplicado: 'Aplicado pela equipe', cancelado: 'Cancelado' };
export const METHODS = { automatico: 'Automática', manual: 'Marcada pela equipe' };
export const DEFAULT_LANDING = 'https://www.aluguenasal.com.br/'; // valor de partida
/** 214 (P-211c): página de destino de partida = site da empresa (Dados da empresa › site); sem site, o valor de partida. */
export const defaultLanding = (cid = 1) => { try { return enderecoDoSite(cid, '/'); } catch { return DEFAULT_LANDING; } };
const SITE_COMPANY = 1; // o site, o chat do site e o WhatsApp atendem a empresa 1 (como o robô, o Lion e o portal)
const NONE = 'sem_origem';

const now = () => Math.floor(Date.now() / 1000);
/** Data de hoje em Cuiabá (UTC−4), AAAA-MM-DD. */
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const dayStart = (iso) => Math.floor(Date.parse(`${iso}T00:00:00-04:00`) / 1000);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const notFound = (msg) => fail('NAO_ENCONTRADO', msg, 404);
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 2000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const has = (b, k) => Object.prototype.hasOwnProperty.call(b, k);
const who = (u) => ({ type: 'user', id: u.id });
// 224 (P-222b): a resposta "a tabela existe" é guardada (tabela não deixa de existir: as migrações só acrescentam). A
// conferência era refeita a cada origem registrada — 30.000 consultas ao catálogo do banco para abrir Origem dos leads.
const tabelasQueExistem = new Set();
const hasTable = (n) => {
  if (tabelasQueExistem.has(n)) return true;
  const existe = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(n);
  if (existe) tabelasQueExistem.add(n);
  return existe;
};
export const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** "1.234,56" / "1234.56" / "R$ 10" → centavos. */
export function parseCents(v) {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') return Math.round(v * 100);
  let s = String(v).replace(/[R$\s]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  if (!Number.isFinite(n)) throw fail('VALOR_INVALIDO', 'Valor inválido');
  return Math.round(n * 100);
}
/** Código de campanha/cupom: maiúsculas, sem acento, letras/números/hífen/sublinhado, 3 a 30 caracteres. */
export function normCode(v) {
  const s = String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9_-]/g, '');
  return s || null;
}
function codeOrFail(v, label, required = false) {
  const c = normCode(v);
  if (!c) { if (required) throw fail('CODIGO_OBRIGATORIO', `${label}: informe o código`); return null; }
  if (c.length < 3 || c.length > 30) throw fail('CODIGO_INVALIDO', `${label}: use de 3 a 30 letras ou números (sem espaço)`);
  return c;
}
const slug = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const dateOr = (v, label) => { if (v === '' || v == null) return null; const x = isoDate(v); if (!x) throw fail('DATA_INVALIDA', `${label}: data inválida`); return x; };
const channelOr = (v, fallback = null) => { const c = String(v ?? '').trim(); if (!c) { if (fallback) return fallback; throw fail('CANAL_INVALIDO', 'Escolha o canal'); } if (!CHANNELS[c]) throw fail('CANAL_INVALIDO', 'Canal inválido'); return c; };

// ========================================================================== QUEM PODE
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe fazem isto. O Lion apenas consulta os contadores do Marketing; nunca cria campanha, cupom nem marca origem.');
  return actor.user;
}
const isViewer = (actor) => actor?.type === 'user' && (can(actor, 'marketing.ver') || can(actor, 'marketing.gerenciar'));
const isManager = (actor) => actor?.type === 'user' && can(actor, 'marketing.gerenciar');
const canMark = (actor) => actor?.type === 'user' && (can(actor, 'marketing.gerenciar') || can(actor, 'crm.editar'));
function viewer(actor) {
  const u = human(actor);
  if (!isViewer(actor)) throw new PermissionError('Sem permissão: ver o Marketing (precisa de "Marketing: ver")');
  return u;
}
function manager(actor) {
  const u = human(actor);
  if (!isManager(actor)) throw new PermissionError('Sem permissão: campanhas, cupons e uso de cupom (precisa de "Marketing: gerenciar")');
  return u;
}
function marker(actor) {
  const u = human(actor);
  if (!canMark(actor)) throw new PermissionError('Sem permissão: marcar a origem do lead (precisa de "Marketing: gerenciar" ou "CRM: editar")');
  return u;
}
/** Consulta que o Lion também pode fazer (só leitura). */
function reader(actor) {
  if (actor?.type === 'lion') return null;
  return viewer(actor);
}

// ========================================================================== CAMPANHAS
const campaignRow = (cid, id) => db.prepare('SELECT * FROM mkt_campaigns WHERE id = ? AND company_id = ?').get(Number(id), cid);
function campaignRef(cid, v) {
  if (v === '' || v == null) return null;
  const c = campaignRow(cid, v);
  if (!c) throw fail('CAMPANHA_INVALIDA', 'Campanha não encontrada nesta empresa');
  return c.id;
}
/**
 * Um código não pode ser de duas coisas ao mesmo tempo, senão a captura fica ambígua. Exceção: o cupom pode ter o
 * MESMO código da própria campanha (ex.: campanha NATAL com cupom NATAL).
 */
function campaignCodeFree(cid, code, campaignId = 0) {
  if (!code) return;
  if (db.prepare('SELECT 1 FROM mkt_campaigns WHERE company_id = ? AND code = ? AND id != ?').get(cid, code, campaignId)) throw fail('CODIGO_EM_USO', `O código ${code} já é de outra campanha`);
  if (db.prepare('SELECT 1 FROM mkt_coupons WHERE company_id = ? AND code = ? AND COALESCE(campaign_id, 0) != ?').get(cid, code, campaignId || -1)) throw fail('CODIGO_EM_USO', `O código ${code} já é de um cupom de outra campanha`);
}
function couponCodeFree(cid, code, couponId = 0, campaignId = null) {
  if (db.prepare('SELECT 1 FROM mkt_coupons WHERE company_id = ? AND code = ? AND id != ?').get(cid, code, couponId)) throw fail('CODIGO_EM_USO', `Já existe um cupom ${code}`);
  if (db.prepare('SELECT 1 FROM mkt_campaigns WHERE company_id = ? AND code = ? AND id != ?').get(cid, code, campaignId || 0)) throw fail('CODIGO_EM_USO', `O código ${code} já é de outra campanha`);
}
/** Link com UTM pronto para copiar (o site já lê ?cupom= e preenche o campo do formulário de reserva). */
export function utmLink(c, couponCode = null) {
  let u;
  const partida = defaultLanding(c.company_id || 1);
  try { u = new URL(c.landing_url || partida); } catch { u = new URL(partida); }
  const src = c.utm_source || { google: 'google', instagram: 'instagram', facebook: 'facebook', whatsapp: 'whatsapp', site: 'site', parceiro: 'parceiro', indicacao: 'indicacao', licitacao: 'licitacao' }[c.channel] || 'outro';
  u.searchParams.set('utm_source', src);
  u.searchParams.set('utm_medium', c.utm_medium || ({ google: 'cpc', instagram: 'social', facebook: 'social', whatsapp: 'mensagem' }[c.channel] || 'campanha'));
  u.searchParams.set('utm_campaign', c.utm_campaign || slug(c.code || c.name) || `campanha-${c.id}`);
  if (couponCode) u.searchParams.set('cupom', couponCode);
  return u.toString();
}
function campaignView(cid, c) {
  const coupon = db.prepare('SELECT code FROM mkt_coupons WHERE company_id = ? AND campaign_id = ? AND active = 1 ORDER BY id LIMIT 1').pluck().get(cid, c.id) || null;
  return { ...c, channel_label: CHANNELS[c.channel] || c.channel, coupon_code: coupon, link: utmLink(c, coupon), whatsapp_text: c.code ? `CUPOM ${c.code}` : null };
}
function campaignClean(cid, b, cur = {}) {
  const pick = (k, fn) => (has(b, k) ? fn(b[k]) : cur[k] ?? null);
  const out = {
    name: pick('name', (v) => txt(v, 120)),
    channel: has(b, 'channel') || !cur.id ? channelOr(b.channel) : cur.channel,
    starts_at: pick('starts_at', (v) => dateOr(v, 'Início')),
    ends_at: pick('ends_at', (v) => dateOr(v, 'Fim')),
    budget_cents: has(b, 'budget') ? parseCents(b.budget) : has(b, 'budget_cents') ? (b.budget_cents === '' || b.budget_cents == null ? null : Math.round(Number(b.budget_cents))) : cur.budget_cents ?? null,
    code: pick('code', (v) => codeOrFail(v, 'Código da campanha')),
    landing_url: pick('landing_url', (v) => txt(v, 300)),
    utm_source: pick('utm_source', (v) => slug(v) || null),
    utm_medium: pick('utm_medium', (v) => slug(v) || null),
    utm_campaign: pick('utm_campaign', (v) => slug(v) || null),
    notes: pick('notes', (v) => longTxt(v)),
  };
  if (!out.name) throw fail('NOME_OBRIGATORIO', 'Informe o nome da campanha');
  if (out.starts_at && out.ends_at && out.ends_at < out.starts_at) throw fail('PERIODO_INVALIDO', 'O fim da campanha é antes do início');
  if (out.budget_cents != null && (!Number.isFinite(out.budget_cents) || out.budget_cents < 0)) throw fail('VALOR_INVALIDO', 'Orçamento investido inválido');
  if (out.landing_url && !/^https?:\/\/[^\s]+$/i.test(out.landing_url)) throw fail('LINK_INVALIDO', 'Página de destino: use um endereço https://...');
  return out;
}
export function listCampaigns(cid, actor, { all = '' } = {}) {
  viewer(actor);
  return db.prepare(`SELECT * FROM mkt_campaigns WHERE company_id = ? ${all ? '' : 'AND active = 1'} ORDER BY active DESC, COALESCE(starts_at, '') DESC, id DESC`).all(cid).map((c) => campaignView(cid, c));
}
export function createCampaign(cid, actor, b = {}) {
  const u = manager(actor);
  const v = campaignClean(cid, b);
  campaignCodeFree(cid, v.code);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO mkt_campaigns (company_id, name, channel, starts_at, ends_at, budget_cents, code, landing_url, utm_source, utm_medium, utm_campaign, notes, active, created_by, created_at, updated_at)
    VALUES (@cid, @name, @channel, @starts_at, @ends_at, @budget_cents, @code, @landing_url, @utm_source, @utm_medium, @utm_campaign, @notes, 1, @u, @t, @t)`).run({ ...v, cid, u: u.id, t }).lastInsertRowid);
  audit(cid, who(u), 'marketing.campanha_criada', 'mkt_campaign', id, { nome: v.name, canal: v.channel, codigo: v.code, investido_cents: v.budget_cents });
  return campaignView(cid, campaignRow(cid, id));
}
export function updateCampaign(cid, actor, id, b = {}) {
  const u = manager(actor);
  const cur = campaignRow(cid, id);
  if (!cur) throw notFound('Campanha não encontrada');
  const v = campaignClean(cid, b, cur);
  campaignCodeFree(cid, v.code, cur.id);
  const active = has(b, 'active') ? (b.active === true || b.active === 1 || b.active === '1' || b.active === 'true' ? 1 : 0) : cur.active;
  db.prepare(`UPDATE mkt_campaigns SET name = @name, channel = @channel, starts_at = @starts_at, ends_at = @ends_at, budget_cents = @budget_cents, code = @code, landing_url = @landing_url,
    utm_source = @utm_source, utm_medium = @utm_medium, utm_campaign = @utm_campaign, notes = @notes, active = @active, updated_at = @t WHERE id = @id`).run({ ...v, active, t: now(), id: cur.id });
  const changed = Object.keys(v).filter((k) => String(v[k] ?? '') !== String(cur[k] ?? ''));
  audit(cid, who(u), active !== cur.active ? (active ? 'marketing.campanha_reativada' : 'marketing.campanha_arquivada') : 'marketing.campanha_alterada', 'mkt_campaign', cur.id,
    { campos: changed, ...(changed.includes('budget_cents') ? { investido_antes: cur.budget_cents, investido_depois: v.budget_cents } : {}) });
  return campaignView(cid, campaignRow(cid, cur.id));
}

// ========================================================================== CUPONS
const couponRow = (cid, id) => db.prepare('SELECT * FROM mkt_coupons WHERE id = ? AND company_id = ?').get(Number(id), cid);
const couponByCode = (cid, code) => (code ? db.prepare('SELECT * FROM mkt_coupons WHERE company_id = ? AND code = ?').get(cid, code) : null);
const usesOf = (cid, couponId) => db.prepare("SELECT COUNT(*) FROM mkt_coupon_uses WHERE company_id = ? AND coupon_id = ? AND status != 'cancelado'").pluck().get(cid, couponId);
function categoriesOf(c) { try { return JSON.parse(c.category_ids || '[]').map(Number).filter(Boolean); } catch { return []; } }
function couponView(cid, c) {
  const cats = categoriesOf(c);
  const names = cats.length ? db.prepare(`SELECT id, name FROM vehicle_categories WHERE company_id = ? AND id IN (${cats.map(() => '?').join(',')})`).all(cid, ...cats) : [];
  const used = usesOf(cid, c.id);
  const st = couponState(c, used);
  return {
    ...c, category_ids: cats, categories: names.map((x) => x.name), uses: used, kind_label: COUPON_KINDS[c.kind] || c.kind,
    discount_label: c.kind === 'pct' ? `${String(c.pct).replace('.', ',')}%` : brl(c.value_cents),
    campaign_name: c.campaign_id ? db.prepare('SELECT name FROM mkt_campaigns WHERE id = ?').pluck().get(c.campaign_id) : null,
    state: st.state, state_label: st.label,
  };
}
/** Situação do cupom hoje (sem checar categoria nem valor). */
function couponState(c, used, day = today()) {
  if (!c.active) return { state: 'inativo', label: 'Desativado' };
  if (c.valid_from && day < c.valid_from) return { state: 'futuro', label: `Vale a partir de ${c.valid_from.split('-').reverse().join('/')}` };
  if (c.valid_until && day > c.valid_until) return { state: 'vencido', label: 'Vencido' };
  if (c.max_uses != null && used >= c.max_uses) return { state: 'esgotado', label: 'Limite de usos atingido' };
  return { state: 'valido', label: 'Válido' };
}
function couponClean(cid, b, cur = {}) {
  const pick = (k, fn) => (has(b, k) ? fn(b[k]) : cur[k] ?? null);
  const kind = has(b, 'kind') ? String(b.kind) : cur.kind;
  if (!COUPON_KINDS[kind]) throw fail('TIPO_INVALIDO', 'Escolha o tipo do desconto: % ou valor');
  const out = {
    code: has(b, 'code') ? codeOrFail(b.code, 'Código do cupom', true) : cur.code,
    campaign_id: has(b, 'campaign_id') ? campaignRef(cid, b.campaign_id) : cur.campaign_id ?? null,
    kind,
    pct: null, value_cents: null,
    valid_from: pick('valid_from', (v) => dateOr(v, 'Válido de')),
    valid_until: pick('valid_until', (v) => dateOr(v, 'Válido até')),
    max_uses: pick('max_uses', (v) => (v === '' || v == null ? null : Math.trunc(Number(v)))),
    category_ids: has(b, 'category_ids') ? b.category_ids : categoriesOf(cur),
    notes: pick('notes', (v) => longTxt(v)),
  };
  if (!out.code) throw fail('CODIGO_OBRIGATORIO', 'Informe o código do cupom');
  if (kind === 'pct') {
    const p = Number(String(has(b, 'pct') ? b.pct : (has(b, 'value') ? b.value : cur.pct) ?? '').replace(',', '.'));
    if (!Number.isFinite(p) || p <= 0 || p > 100) throw fail('DESCONTO_INVALIDO', 'Percentual de desconto: de 0,01 a 100');
    out.pct = Math.round(p * 100) / 100;
  } else {
    const v = has(b, 'value') ? parseCents(b.value) : has(b, 'value_cents') ? Math.round(Number(b.value_cents)) : cur.value_cents;
    if (!Number.isFinite(v) || v <= 0) throw fail('DESCONTO_INVALIDO', 'Valor do desconto inválido');
    out.value_cents = v;
  }
  if (out.valid_from && out.valid_until && out.valid_until < out.valid_from) throw fail('PERIODO_INVALIDO', 'A validade termina antes de começar');
  if (out.max_uses != null && (!Number.isInteger(out.max_uses) || out.max_uses < 1)) throw fail('LIMITE_INVALIDO', 'Limite de usos: número inteiro a partir de 1 (vazio = sem limite)');
  let cats = out.category_ids;
  if (typeof cats === 'string') cats = cats.split(/[\s,;]+/);
  cats = [...new Set((Array.isArray(cats) ? cats : []).map(Number).filter((x) => Number.isInteger(x) && x > 0))];
  for (const c of cats) if (!db.prepare('SELECT 1 FROM vehicle_categories WHERE id = ? AND company_id = ?').get(c, cid)) throw fail('CATEGORIA_INVALIDA', 'Categoria de carro não encontrada nesta empresa');
  out.category_ids = JSON.stringify(cats);
  return out;
}
export function listCoupons(cid, actor, { all = '' } = {}) {
  viewer(actor);
  return db.prepare(`SELECT * FROM mkt_coupons WHERE company_id = ? ${all ? '' : 'AND active = 1'} ORDER BY active DESC, id DESC`).all(cid).map((c) => couponView(cid, c));
}
export function createCoupon(cid, actor, b = {}) {
  const u = manager(actor);
  const v = couponClean(cid, b);
  couponCodeFree(cid, v.code, 0, v.campaign_id);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO mkt_coupons (company_id, campaign_id, code, kind, pct, value_cents, valid_from, valid_until, max_uses, category_ids, notes, active, created_by, created_at, updated_at)
    VALUES (@cid, @campaign_id, @code, @kind, @pct, @value_cents, @valid_from, @valid_until, @max_uses, @category_ids, @notes, 1, @u, @t, @t)`).run({ ...v, cid, u: u.id, t }).lastInsertRowid);
  audit(cid, who(u), 'marketing.cupom_criado', 'mkt_coupon', id, { codigo: v.code, tipo: v.kind, pct: v.pct, valor_cents: v.value_cents, limite: v.max_uses, validade: [v.valid_from, v.valid_until] });
  return couponView(cid, couponRow(cid, id));
}
export function updateCoupon(cid, actor, id, b = {}) {
  const u = manager(actor);
  const cur = couponRow(cid, id);
  if (!cur) throw notFound('Cupom não encontrado');
  const v = couponClean(cid, b, cur);
  if (v.code !== cur.code && usesOf(cid, cur.id)) throw fail('CUPOM_USADO', 'O cupom já foi usado: o código não muda (crie outro cupom)');
  couponCodeFree(cid, v.code, cur.id, v.campaign_id);
  const active = has(b, 'active') ? (b.active === true || b.active === 1 || b.active === '1' || b.active === 'true' ? 1 : 0) : cur.active;
  db.prepare(`UPDATE mkt_coupons SET campaign_id = @campaign_id, code = @code, kind = @kind, pct = @pct, value_cents = @value_cents, valid_from = @valid_from, valid_until = @valid_until,
    max_uses = @max_uses, category_ids = @category_ids, notes = @notes, active = @active, updated_at = @t WHERE id = @id`).run({ ...v, active, t: now(), id: cur.id });
  const changed = Object.keys(v).filter((k) => String(v[k] ?? '') !== String(cur[k] ?? ''));
  audit(cid, who(u), active !== cur.active ? (active ? 'marketing.cupom_reativado' : 'marketing.cupom_desativado') : 'marketing.cupom_alterado', 'mkt_coupon', cur.id, { campos: changed });
  return couponView(cid, couponRow(cid, cur.id));
}

/**
 * Confere um cupom (só leitura): validade, limite de usos, categoria do carro e o desconto SUGERIDO sobre o valor.
 * b: code, reservation_id (usa a categoria e o total do pedido) ou category_id + base (R$) / base_cents, date.
 */
export function validateCoupon(cid, actor, b = {}) {
  // 228 (P-227a): quem confere cupom é a EQUIPE (pessoa com "Marketing: ver"). O Lion só consulta os contadores (summary) —
  // decisão registrada no alto deste arquivo e em docs/MARKETING.md; antes ele passava aqui e só a rota o barrava.
  viewer(actor);
  const code = normCode(b.code);
  const c = couponByCode(cid, code);
  if (!c) return { ok: false, code, reasons: ['Cupom não encontrado nesta empresa'] };
  const day = dateOr(b.date, 'Data') || today();
  let categoryId = b.category_id ? Number(b.category_id) : null;
  let base = has(b, 'base') ? parseCents(b.base) : has(b, 'base_cents') && b.base_cents !== '' && b.base_cents != null ? Math.round(Number(b.base_cents)) : null;
  let resv = null;
  if (b.reservation_id) {
    resv = db.prepare('SELECT id, code, category_id, total_cents, status FROM reservation_requests WHERE id = ? AND company_id = ?').get(Number(b.reservation_id), cid);
    if (!resv) throw fail('PEDIDO_INVALIDO', 'Pedido de reserva não encontrado nesta empresa');
    categoryId = resv.category_id; if (base == null) base = resv.total_cents;
  }
  const reasons = [];
  const used = usesOf(cid, c.id);
  const st = couponState(c, used, day);
  if (st.state !== 'valido') reasons.push(st.label);
  const cats = categoriesOf(c);
  if (cats.length && categoryId && !cats.includes(categoryId)) reasons.push('Categoria do carro fora do cupom');
  if (cats.length && !categoryId) reasons.push('Cupom só para algumas categorias: informe o pedido ou a categoria');
  const discount = base == null ? null : c.kind === 'pct' ? Math.round((base * c.pct) / 100) : Math.min(c.value_cents, base);
  return {
    ok: !reasons.length, code: c.code, coupon_id: c.id, reasons, kind: c.kind, pct: c.pct, value_cents: c.value_cents,
    uses: used, max_uses: c.max_uses, base_cents: base, discount_cents: discount, reservation: resv ? { id: resv.id, code: resv.code } : null,
    note: 'Desconto SUGERIDO: o sistema não muda o preço. A equipe aplica onde couber (proposta, fatura) e marca o uso como aplicado.',
  };
}
/** Registra o uso do cupom (pedido e/ou cliente). Respeita validade, categoria e limite (na mesma transação). */
export function registerUse(cid, actor, b = {}) {
  const u = manager(actor);
  const res = db.transaction(() => {
    const v = validateCoupon(cid, actor, b);
    if (!v.coupon_id) throw fail('CUPOM_INVALIDO', v.reasons.join('; '));
    if (!v.ok) throw fail('CUPOM_INVALIDO', `Cupom ${v.code}: ${v.reasons.join('; ')}`);
    let customerId = b.customer_id ? Number(b.customer_id) : null;
    if (customerId && (!db.prepare('SELECT 1 FROM customers WHERE id = ? AND company_id = ?').get(customerId, cid) || !veCliente(cid, actor, customerId))) throw fail('CLIENTE_INVALIDO', 'Cliente não encontrado nesta empresa');
    if (v.reservation) {
      if (!customerId) customerId = db.prepare('SELECT customer_id FROM reservation_requests WHERE id = ?').pluck().get(v.reservation.id) || null;
      if (db.prepare("SELECT 1 FROM mkt_coupon_uses WHERE company_id = ? AND coupon_id = ? AND reservation_id = ? AND status != 'cancelado'").get(cid, v.coupon_id, v.reservation.id)) throw fail('USO_REPETIDO', 'Este cupom já está registrado neste pedido');
    }
    if (!v.reservation && !customerId) throw fail('ALVO_OBRIGATORIO', 'Informe o pedido de reserva ou o cliente que usou o cupom');
    const id = Number(db.prepare(`INSERT INTO mkt_coupon_uses (company_id, coupon_id, reservation_id, customer_id, base_cents, discount_cents, status, note, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'sugerido', ?, ?, ?)`).run(cid, v.coupon_id, v.reservation?.id || null, customerId, v.base_cents, v.discount_cents, longTxt(b.note, 500), u.id, now()).lastInsertRowid);
    // o pedido sem origem passa a ter a campanha do cupom (marcado pela equipe, que registrou o uso)
    if (v.reservation && !originOf(cid, 'reserva', v.reservation.id)) {
      const c = couponRow(cid, v.coupon_id);
      const camp = c.campaign_id ? campaignRow(cid, c.campaign_id) : null;
      writeOrigin(cid, { subject_type: 'reserva', subject_id: String(v.reservation.id), channel: camp?.channel || 'campanha', campaign_id: camp?.id || null, coupon_id: c.id, method: 'manual', evidence: 'cupom registrado pela equipe no pedido', customer_id: customerId }, u.id);
    }
    audit(cid, who(u), 'marketing.cupom_usado', 'mkt_coupon_use', id, { cupom: v.code, pedido: v.reservation?.code || null, desconto_sugerido_cents: v.discount_cents });
    return id;
  })();
  return useView(cid, db.prepare('SELECT * FROM mkt_coupon_uses WHERE id = ?').get(res));
}
function useView(cid, x) {
  return {
    ...x, status_label: USE_STATUS[x.status] || x.status,
    coupon_code: db.prepare('SELECT code FROM mkt_coupons WHERE id = ?').pluck().get(x.coupon_id),
    reservation_code: x.reservation_id ? db.prepare('SELECT code FROM reservation_requests WHERE id = ? AND company_id = ?').pluck().get(x.reservation_id, cid) : null,
    customer_name: x.customer_id ? db.prepare('SELECT name FROM customers WHERE id = ? AND company_id = ?').pluck().get(x.customer_id, cid) : null,
    user_name: x.created_by ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(x.created_by) : null,
  };
}
export function listUses(cid, actor, { coupon_id = '' } = {}) {
  viewer(actor);
  const u55 = clausulaP55(actor, cid, '(SELECT COALESCE(r.unit_id, r.pickup_unit_id) FROM reservation_requests r WHERE r.id = mkt_coupon_uses.reservation_id AND r.company_id = mkt_coupon_uses.company_id)'); // 172 (P-55): restrito vê só os usos de pedidos das suas unidades
  const rows = coupon_id
    ? comTeto(`SELECT * FROM mkt_coupon_uses WHERE company_id = ? AND coupon_id = ?${u55.sql} ORDER BY id DESC`, [cid, Number(coupon_id), ...u55.args], 500)
    : comTeto(`SELECT * FROM mkt_coupon_uses WHERE company_id = ?${u55.sql} ORDER BY id DESC`, [cid, ...u55.args], 500);
  return levarTeto(rows, rows.map((x) => useView(cid, x))); // 221 (P-219a)
}
/**
 * A equipe decide o uso: "aplicado" (desconto aprovado e lançado onde couber) ou "cancelado" (libera o limite).
 * 098: APLICAR passa pela aprovação humana conforme as alçadas (tipo "desconto", valor = desconto sugerido): exige
 * "Marketing: aprovar desconto"; quem registrou o uso não aprova o próprio (exceto administrador, marcado como
 * autoaprovação); com regra de 2 etapas o uso continua "sugerido" até a última aprovação. Cancelar segue com
 * "Marketing: gerenciar". O Lion nunca decide. Nada muda o preço do pedido, do contrato nem da fatura.
 */
export function decideUse(cid, actor, id, b = {}) {
  const u = human(actor);
  const x = db.prepare('SELECT * FROM mkt_coupon_uses WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!x) throw notFound('Uso de cupom não encontrado');
  const status = String(b.status || '');
  if (!['aplicado', 'cancelado'].includes(status)) throw fail('SITUACAO_INVALIDA', 'Escolha: aplicado ou cancelado');
  if (status === 'aplicado' && !can(actor, 'marketing.desconto.aprovar')) throw new PermissionError('Sem permissão: aprovar o desconto do cupom (precisa de "Marketing: aprovar desconto")');
  if (status === 'cancelado') manager(actor);
  if (x.status !== 'sugerido') throw fail('JA_DECIDIDO', `Este uso já está ${USE_STATUS[x.status].toLowerCase()}`);
  if (status === 'cancelado' && !txt(b.note)) throw fail('MOTIVO_OBRIGATORIO', 'Informe o motivo do cancelamento');
  let alcada = null;
  if (status === 'aplicado') {
    alcada = checkAlcada(cid, 'desconto', x.discount_cents || 0, actor, { requesterId: x.created_by, refId: x.id, comentario: b.note });
    if (!alcada.concluida) {
      audit(cid, who(u), 'marketing.cupom_aprovacao_etapa', 'mkt_coupon_use', x.id, { cupom_id: x.coupon_id, desconto_sugerido_cents: x.discount_cents, etapa: alcada.etapa, de: alcada.etapas });
      return { ...useView(cid, x), alcada };
    }
  } else registrarReprovacao(cid, 'desconto', x.id, actor, { valorCents: x.discount_cents || 0, comentario: b.note });
  db.prepare('UPDATE mkt_coupon_uses SET status = ?, note = COALESCE(?, note), decided_by = ?, decided_at = ? WHERE id = ?').run(status, longTxt(b.note, 500), u.id, now(), x.id);
  audit(cid, who(u), status === 'aplicado' ? 'marketing.cupom_aplicado' : 'marketing.cupom_uso_cancelado', 'mkt_coupon_use', x.id, { cupom_id: x.coupon_id, desconto_sugerido_cents: x.discount_cents, ...(alcada?.autoaprovada ? { autoaprovada: true } : {}) });
  return { ...useView(cid, db.prepare('SELECT * FROM mkt_coupon_uses WHERE id = ?').get(x.id)), alcada };
}
/** Situação da alçada de um uso de cupom ainda sugerido (para a tela). */
export function useApproval(cid, actor, id) {
  viewer(actor);
  const x = db.prepare('SELECT * FROM mkt_coupon_uses WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!x) throw notFound('Uso de cupom não encontrado');
  return alcadaStatus(cid, 'desconto', x.id, x.discount_cents || 0);
}

// Alçadas (098): o desconto de cupom entra como tipo de operação com aprovação (regras em 🏛️ Governança › Alçadas).
registrarTipo('desconto', { label: 'Desconto de cupom (Marketing)', perm: 'marketing.desconto.aprovar', ver: ['marketing.ver', 'marketing.gerenciar', 'marketing.desconto.aprovar'], onde: '📣 Marketing › 🎟️ Cupons', valor: 'desconto sugerido' }, {
  // 222 (P-221c): ateTeto avisa a fila das Alçadas quando esta origem veio cheia (500) — a fila diz que há mais descontos esperando
  pendentes: (cid) => ateTeto(500, db.prepare(`SELECT u.id, u.discount_cents, u.created_by, c.code FROM mkt_coupon_uses u JOIN mkt_coupons c ON c.id = u.coupon_id
    WHERE u.company_id = ? AND u.status = 'sugerido' ORDER BY u.id LIMIT 500`).all(cid))
    .map((u) => ({ ref_id: u.id, label: `Cupom ${u.code} · uso #${u.id}`, valor_cents: u.discount_cents || 0, versao: '', requesters: [u.created_by] })),
  label: (id) => { const r = db.prepare('SELECT c.code FROM mkt_coupon_uses u JOIN mkt_coupons c ON c.id = u.coupon_id WHERE u.id = ?').get(id); return r ? `Cupom ${r.code} · uso #${id}` : null; },
});

// ========================================================================== ORIGEM: CAPTURA AUTOMÁTICA
const HOSTS = [[/(^|\.)google\./, 'google'], [/(^|\.)instagram\.com$/, 'instagram'], [/(^|\.)(facebook\.com|fb\.com|fb\.me|m\.facebook\.com)$/, 'facebook'], [/(^|\.)(whatsapp\.com|wa\.me)$/, 'whatsapp'], [/(^|\.)bing\.com$/, 'outro']];
const SOURCE_MAP = { google: 'google', 'google-ads': 'google', googleads: 'google', adwords: 'google', gmb: 'google', 'google-meu-negocio': 'google', instagram: 'instagram', ig: 'instagram', facebook: 'facebook', fb: 'facebook', meta: 'facebook', whatsapp: 'whatsapp', wa: 'whatsapp', indicacao: 'indicacao', parceiro: 'parceiro', licitacao: 'licitacao', site: 'site' };
/** Campanha/cupom cadastrados para um código (o cupom traz a campanha dele). */
export function matchCode(cid, code) {
  const c = normCode(code);
  if (!c) return null;
  const coupon = couponByCode(cid, c);
  if (coupon) {
    const camp = coupon.campaign_id ? campaignRow(cid, coupon.campaign_id) : null;
    return { coupon_id: coupon.id, campaign_id: camp?.id || null, channel: camp?.channel || 'campanha', code: c };
  }
  const camp = db.prepare('SELECT * FROM mkt_campaigns WHERE company_id = ? AND code = ?').get(cid, c);
  return camp ? { coupon_id: null, campaign_id: camp.id, channel: camp.channel || 'campanha', code: c } : null;
}
/**
 * Lê a origem de um endereço de página (utm_*, ?cupom=, gclid/fbclid ou o site de onde veio).
 * Devolve null quando o endereço não diz nada além de "veio do site" (quem chama decide o canal padrão).
 */
export function parseUrl(cid, raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const q = (k) => txt(u.searchParams.get(k), 120);
  const utm = { utm_source: q('utm_source'), utm_medium: q('utm_medium'), utm_campaign: q('utm_campaign'), utm_content: q('utm_content'), utm_term: q('utm_term') };
  const out = { ...utm, channel: null, campaign_id: null, coupon_id: null, evidence: null };
  const cupom = q('cupom') || q('coupon');
  const m = cupom ? matchCode(cid, cupom) : null;
  if (m) Object.assign(out, { channel: m.channel, campaign_id: m.campaign_id, coupon_id: m.coupon_id, evidence: `cupom ${m.code} no endereço da página` });
  if (!out.campaign_id && utm.utm_campaign) {
    const s = slug(utm.utm_campaign);
    const camp = db.prepare('SELECT * FROM mkt_campaigns WHERE company_id = ?').all(cid).find((c) => (c.utm_campaign && c.utm_campaign === s) || (c.code && slug(c.code) === s) || slug(c.name) === s);
    if (camp) Object.assign(out, { campaign_id: camp.id, channel: out.channel || camp.channel || 'campanha', evidence: out.evidence || `utm_campaign=${utm.utm_campaign} da campanha cadastrada` });
  }
  if (!out.channel && utm.utm_source) {
    const ch = SOURCE_MAP[slug(utm.utm_source)] || 'outro';
    Object.assign(out, { channel: ch, evidence: `utm_source=${utm.utm_source} no endereço da página` });
  }
  if (!out.channel && u.searchParams.get('gclid')) Object.assign(out, { channel: 'google', evidence: 'gclid (anúncio do Google) no endereço da página' });
  if (!out.channel && u.searchParams.get('fbclid')) Object.assign(out, { channel: 'facebook', evidence: 'fbclid (Facebook/Instagram) no endereço da página' });
  if (!out.channel) {
    const host = u.hostname.toLowerCase();
    const hit = HOSTS.find(([re]) => re.test(host));
    if (hit) Object.assign(out, { channel: hit[1], evidence: `veio de ${host}` });
  }
  if (cupom && !m) out.detail = `cupom informado não cadastrado: ${normCode(cupom)}`;
  return out.channel || out.detail ? out : null;
}
/**
 * Lê a origem do texto da 1ª mensagem do WhatsApp: código de campanha/cupom cadastrado ("CUPOM NATAL",
 * "*Cupom:* NATAL" do formulário do site, ou o código sozinho como palavra) e o texto "vim pelo site".
 */
export function parseText(cid, text) {
  const s = String(text || '').slice(0, 2000);
  if (!s.trim()) return null;
  const marked = [...s.matchAll(/cupom\W{0,3}\s*([A-Za-z0-9À-ú_-]{3,30})/gi)].map((x) => x[1]);
  for (const code of marked) {
    const m = matchCode(cid, code);
    if (m) return { channel: m.channel, campaign_id: m.campaign_id, coupon_id: m.coupon_id, evidence: `código ${m.code} na primeira mensagem` };
  }
  const words = new Set((s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().match(/[A-Z0-9_-]{3,30}/g) || []));
  if (words.size) {
    const codes = [
      ...db.prepare('SELECT code FROM mkt_coupons WHERE company_id = ? AND active = 1').pluck().all(cid),
      ...db.prepare('SELECT code FROM mkt_campaigns WHERE company_id = ? AND active = 1 AND code IS NOT NULL').pluck().all(cid),
    ];
    const hit = codes.find((c) => words.has(c));
    if (hit) { const m = matchCode(cid, hit); return { channel: m.channel, campaign_id: m.campaign_id, coupon_id: m.coupon_id, evidence: `código ${m.code} na primeira mensagem` }; }
  }
  const site = /vim pelo site|pelo site da sal|fazer uma \*?reserva\*? pelo site/i.test(s);
  if (marked.length) return { channel: site ? 'site' : 'whatsapp', evidence: site ? 'texto do site na primeira mensagem' : 'primeira mensagem pelo WhatsApp', detail: `cupom informado não cadastrado: ${normCode(marked[0])}` };
  if (site) return { channel: 'site', evidence: 'texto do botão/formulário do site na primeira mensagem' };
  return null;
}

const originOf = (cid, type, id) => db.prepare('SELECT * FROM mkt_origins WHERE company_id = ? AND subject_type = ? AND subject_id = ?').get(cid, type, String(id));
/** Grava (ou sobrescreve, se manual) a origem. A automática nunca sobrescreve uma origem já registrada. */
function writeOrigin(cid, o, userId = null, firstAt = null) {
  const t = now();
  const row = {
    cid, subject_type: o.subject_type, subject_id: String(o.subject_id), channel: o.channel, campaign_id: o.campaign_id || null, coupon_id: o.coupon_id || null,
    utm_source: o.utm_source || null, utm_medium: o.utm_medium || null, utm_campaign: o.utm_campaign || null, utm_content: o.utm_content || null, utm_term: o.utm_term || null,
    detail: o.detail || null, method: o.method, evidence: o.evidence || null, customer_id: o.customer_id || null, first_at: firstAt || t, u: userId, t,
  };
  if (o.method === 'automatico') {
    return db.prepare(`INSERT OR IGNORE INTO mkt_origins (company_id, subject_type, subject_id, channel, campaign_id, coupon_id, utm_source, utm_medium, utm_campaign, utm_content, utm_term, detail, method, evidence, customer_id, first_at, created_by, created_at, updated_by, updated_at)
      VALUES (@cid, @subject_type, @subject_id, @channel, @campaign_id, @coupon_id, @utm_source, @utm_medium, @utm_campaign, @utm_content, @utm_term, @detail, @method, @evidence, @customer_id, @first_at, NULL, @t, NULL, @t)`).run(row).changes > 0;
  }
  db.prepare(`INSERT INTO mkt_origins (company_id, subject_type, subject_id, channel, campaign_id, coupon_id, utm_source, utm_medium, utm_campaign, utm_content, utm_term, detail, method, evidence, customer_id, first_at, created_by, created_at, updated_by, updated_at)
    VALUES (@cid, @subject_type, @subject_id, @channel, @campaign_id, @coupon_id, @utm_source, @utm_medium, @utm_campaign, @utm_content, @utm_term, @detail, @method, @evidence, @customer_id, @first_at, @u, @t, @u, @t)
    ON CONFLICT(company_id, subject_type, subject_id) DO UPDATE SET channel = excluded.channel, campaign_id = excluded.campaign_id, coupon_id = excluded.coupon_id,
      detail = excluded.detail, method = 'manual', evidence = excluded.evidence,
      utm_source = excluded.utm_source, utm_medium = excluded.utm_medium, utm_campaign = excluded.utm_campaign, utm_content = excluded.utm_content, utm_term = excluded.utm_term, customer_id = COALESCE(excluded.customer_id, mkt_origins.customer_id), updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(row);
  return true;
}

/** 098: grava uma origem AUTOMÁTICA (nunca sobrescreve) — usado pelo pré-cadastro do site e pela indicação. */
export function recordAutoOrigin(cid, o, firstAt = null) { return writeOrigin(cid, { ...o, method: 'automatico' }, null, firstAt); }
/** Origem automática de uma conversa (WhatsApp ou chat do site), na primeira mensagem dela. Idempotente. */
export function captureChat(chatId, text, ts = now()) {
  const cid = SITE_COMPANY;
  const id = String(chatId || '');
  if (!id || id.endsWith('@g.us') || id.endsWith('@broadcast') || id.startsWith('status@')) return false;
  if (originOf(cid, 'conversa', id)) return false;
  if (id.endsWith('@web')) {
    const s = hasTable('webchat_sessions') ? db.prepare('SELECT page, created_at FROM webchat_sessions WHERE chat_id = ?').get(id) : null;
    const fromUrl = s?.page ? parseUrl(cid, s.page) : null;
    const fromText = !fromUrl?.campaign_id ? parseText(cid, text) : null;
    const o = fromText?.campaign_id ? fromText : fromUrl || { channel: 'site', evidence: 'conversa aberta pelo chat do site' };
    return writeOrigin(cid, { subject_type: 'conversa', subject_id: id, ...o, channel: o.channel || 'site', evidence: o.evidence || 'conversa aberta pelo chat do site', method: 'automatico' }, null, s?.created_at || ts);
  }
  const o = parseText(cid, text) || { channel: 'whatsapp', evidence: 'primeira mensagem pelo WhatsApp (sem código de campanha)' };
  return writeOrigin(cid, { subject_type: 'conversa', subject_id: id, ...o, method: 'automatico' }, null, ts);
}
// Primeira mensagem de uma conversa nova ou reaberta: tenta registrar a origem (não derruba o atendimento se falhar).
bus.on('incoming', ({ chat, message, opened }) => {
  try {
    if (!opened || !chat?.id || !hasTable('mkt_origins')) return;
    captureChat(chat.id, message?.body, message?.ts);
  } catch (err) { console.error('Marketing: origem da conversa:', err.message); } // nunca atrapalha o recebimento
});

/**
 * Varre o que já está gravado e ainda não tem origem: chat do site (página), formulários do site (página) e pedidos
 * de reserva com origem "site". Idempotente (nunca sobrescreve). Chamado ao abrir a tela e o relatório.
 */
export function syncAutomatic(cid) {
  let n = 0;
  const tx = db.transaction(() => {
    if (cid === SITE_COMPANY && hasTable('webchat_sessions')) {
      for (const s of db.prepare("SELECT chat_id FROM webchat_sessions WHERE chat_id NOT IN (SELECT subject_id FROM mkt_origins WHERE company_id = ? AND subject_type = 'conversa') AND msg_count > 0 LIMIT 2000").all(cid)) {
        const first = db.prepare('SELECT body FROM messages WHERE chat_id = ? AND from_me = 0 ORDER BY ts LIMIT 1').pluck().get(s.chat_id);
        if (captureChat(s.chat_id, first)) n++;
      }
    }
    if (hasTable('portal_requests')) {
      for (const r of db.prepare("SELECT id, page, customer_id, created_at FROM portal_requests WHERE company_id = ? AND audience = 'cliente' AND CAST(id AS TEXT) NOT IN (SELECT subject_id FROM mkt_origins WHERE company_id = ? AND subject_type = 'solicitacao') LIMIT 2000").all(cid, cid)) {
        const o = (r.page && parseUrl(cid, r.page)) || { channel: 'site', evidence: 'solicitação enviada pelo formulário do site' };
        if (writeOrigin(cid, { subject_type: 'solicitacao', subject_id: r.id, ...o, channel: o.channel || 'site', evidence: o.evidence || 'solicitação enviada pelo formulário do site', customer_id: r.customer_id, method: 'automatico' }, null, r.created_at)) n++;
      }
    }
    for (const r of db.prepare("SELECT id, customer_id, created_at FROM reservation_requests WHERE company_id = ? AND origin = 'site' AND chat_id IS NULL AND CAST(id AS TEXT) NOT IN (SELECT subject_id FROM mkt_origins WHERE company_id = ? AND subject_type = 'reserva') LIMIT 2000").all(cid, cid)) {
      if (writeOrigin(cid, { subject_type: 'reserva', subject_id: r.id, channel: 'site', evidence: 'pedido de reserva com origem "site"', customer_id: r.customer_id, method: 'automatico' }, null, r.created_at)) n++;
    }
  });
  tx();
  return n;
}

// ========================================================================== ORIGEM: MARCAÇÃO MANUAL E LISTA
function subjectInfo(cid, type, id) {
  if (type === 'cliente') { const c = db.prepare('SELECT id, name, created_at FROM customers WHERE id = ? AND company_id = ?').get(Number(id), cid); return c && { label: c.name, customer_id: c.id, at: c.created_at }; }
  if (type === 'reserva') { const r = db.prepare('SELECT id, code, customer_name, customer_id, created_at FROM reservation_requests WHERE id = ? AND company_id = ?').get(Number(id), cid); return r && { label: `${r.code} · ${r.customer_name}`, customer_id: r.customer_id, at: r.created_at }; }
  if (type === 'solicitacao') { const r = hasTable('portal_requests') && db.prepare('SELECT id, protocol, name, customer_id, created_at FROM portal_requests WHERE id = ? AND company_id = ?').get(Number(id), cid); return r && { label: `${r.protocol || r.id} · ${r.name || ''}`, customer_id: r.customer_id, at: r.created_at }; }
  if (type === 'conversa') {
    if (cid !== SITE_COMPANY) return null; // as conversas são da empresa 1 (instalação atual)
    const c = db.prepare('SELECT id, name, phone FROM chats WHERE id = ?').get(String(id));
    if (!c || c.id.endsWith('@g.us')) return null;
    const firstTs = db.prepare('SELECT MIN(ts) FROM messages WHERE chat_id = ?').pluck().get(c.id);
    return { label: c.name || (c.phone ? `+${c.phone}` : c.id), customer_id: chatCustomer(cid, c.id, c.phone), at: firstTs || now() };
  }
  return null;
}
/** Cliente do CRM de uma conversa (pelos contatos já ligados; não cria cadastro). */
function chatCustomer(cid, chatId, phone = null) {
  if (!hasTable('customer_identities')) return null;
  if (chatId.endsWith('@web')) return db.prepare("SELECT customer_id FROM customer_identities WHERE company_id = ? AND channel = 'site' AND value = ?").pluck().get(cid, chatId) || null;
  const p = normPhone(phone || (chatId.endsWith('@s.whatsapp.net') ? chatId.split('@')[0] : ''));
  return p ? db.prepare("SELECT customer_id FROM customer_identities WHERE company_id = ? AND channel = 'whatsapp' AND value = ?").pluck().get(cid, p) || null : null;
}
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
/** 114: opções para marcar a origem fora da tela do Marketing (cartão do pedido e ficha 360º). Quem marca: marketing.gerenciar ou crm.editar. */
export function originOptions(cid, actor) {
  marker(actor);
  return {
    channels: CHANNELS, can_mark: true,
    campaigns: db.prepare('SELECT id, name, code, channel FROM mkt_campaigns WHERE company_id = ? AND active = 1 ORDER BY name').all(cid),
    coupons: db.prepare('SELECT id, code FROM mkt_coupons WHERE company_id = ? AND active = 1 ORDER BY code').all(cid),
  };
}
/** 114: a origem PRÓPRIA de um alvo (sem herdar), para preencher o formulário de correção. */
export function ownOrigin(cid, actor, { subject_type = '', subject_id = '' } = {}) {
  marker(actor);
  if (!SUBJECTS[subject_type]) throw fail('ALVO_INVALIDO', 'Alvo inválido');
  if (!subjectInfo(cid, subject_type, subject_id)) throw notFound(`${SUBJECTS[subject_type]} não encontrado nesta empresa`);
  const o = originOf(cid, subject_type, subject_id);
  return { origem: o ? originView(cid, o) : null };
}
/** Marcação manual (sobrescreve a automática; antes → depois no audit). */
export function setOrigin(cid, actor, b = {}) {
  const u = marker(actor);
  const type = String(b.subject_type || '');
  if (!SUBJECTS[type]) throw fail('ALVO_INVALIDO', 'Escolha: cliente, conversa, pedido de reserva ou solicitação');
  const info = subjectInfo(cid, type, b.subject_id);
  if (!info) throw notFound(`${SUBJECTS[type]} não encontrado nesta empresa`);
  const channel = channelOr(b.channel);
  const campaign_id = campaignRef(cid, b.campaign_id);
  let coupon_id = null;
  if (b.coupon_id) { const c = couponRow(cid, b.coupon_id); if (!c) throw fail('CUPOM_INVALIDO', 'Cupom não encontrado nesta empresa'); coupon_id = c.id; }
  const detail = txt(b.detail, 300);
  if (['indicacao', 'parceiro'].includes(channel) && !detail) throw fail('DETALHE_OBRIGATORIO', channel === 'indicacao' ? 'Indicação: informe quem indicou' : 'Parceiro: informe qual');
  const before = originOf(cid, type, b.subject_id);
  // 114: UTM também na marcação/correção manual. Campo não enviado = mantém o que já estava (a correção do canal não
  // apaga o utm capturado do site); enviado vazio = apaga.
  const utm = {};
  for (const k of UTM_KEYS) utm[k] = Object.hasOwn(b, k) ? txt(b[k], 120) : before?.[k] ?? null;
  const tela = ['pedido', 'ficha', 'marketing'].includes(String(b.tela || '')) ? String(b.tela) : 'marketing';
  writeOrigin(cid, { subject_type: type, subject_id: String(b.subject_id), channel, campaign_id, coupon_id, detail, ...utm, method: 'manual', evidence: tela === 'marketing' ? 'marcada pela equipe' : `marcada pela equipe (${tela === 'pedido' ? 'no pedido' : 'na ficha do cliente'})`, customer_id: info.customer_id }, u.id, before?.first_at || info.at);
  const utmTxt = (o) => UTM_KEYS.map((k) => o?.[k] || '').join('|').replace(/^\|+$/, '') || null;
  audit(cid, who(u), 'marketing.origem_marcada', 'mkt_origin', `${type}:${b.subject_id}`, {
    antes: before ? { canal: before.channel, campanha: before.campaign_id, metodo: before.method, utm: utmTxt(before) } : null, depois: { canal: channel, campanha: campaign_id, cupom: coupon_id, utm: utmTxt(utm) }, tela,
  });
  return originView(cid, originOf(cid, type, b.subject_id));
}
function originView(cid, o) {
  const info = subjectInfo(cid, o.subject_type, o.subject_id);
  return {
    ...o, channel_label: CHANNELS[o.channel] || o.channel, subject_label: SUBJECTS[o.subject_type], method_label: METHODS[o.method] || o.method, label: info?.label || `#${o.subject_id}`,
    campaign_name: o.campaign_id ? db.prepare('SELECT name FROM mkt_campaigns WHERE id = ?').pluck().get(o.campaign_id) : null,
    coupon_code: o.coupon_id ? db.prepare('SELECT code FROM mkt_coupons WHERE id = ?').pluck().get(o.coupon_id) : null,
  };
}
function period(b = {}) {
  const to = dateOr(b.to, 'Até') || today();
  const from = dateOr(b.from, 'De') || new Date(Date.parse(`${to}T12:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10);
  if (to < from) throw fail('PERIODO_INVALIDO', 'O fim do período é antes do início');
  return { from, to, fromTs: dayStart(from), toTs: dayStart(to) + 86400 };
}
export function listOrigins(cid, actor, b = {}) {
  viewer(actor);
  syncAutomatic(cid);
  const p = period(b);
  const where = ['company_id = @cid', 'first_at >= @fromTs', 'first_at < @toTs'];
  if (b.channel) where.push('channel = @channel');
  if (b.campaign_id) where.push('campaign_id = @campaign_id');
  if (b.subject_type) where.push('subject_type = @subject_type');
  if (b.method) where.push('method = @method');
  // 222 (P-221a): a lista informa o total do filtro; quem é restrito à carteira (filtro em JavaScript) recebe "existem mais" quando corta
  const brutas = comTeto(`SELECT * FROM mkt_origins WHERE ${where.join(' AND ')} ORDER BY first_at DESC`,
    [{ cid, fromTs: p.fromTs, toTs: p.toTs, channel: String(b.channel || ''), campaign_id: Number(b.campaign_id || 0), subject_type: String(b.subject_type || ''), method: String(b.method || '') }], 1000);
  const rows = levarTeto(brutas, brutas.filter((o) => o.subject_type !== 'cliente' || veCliente(cid, actor, Number(o.subject_id)))); // 197: origem marcada no cliente de outra carteira
  // pedidos de reserva do período ainda sem origem (nem própria, nem da conversa, nem do cliente): para a equipe marcar
  const ctx = attribution(cid);
  // 222 (P-221a): olhava só os 300 pedidos mais recentes do período; agora o banco diz se havia mais pedidos do que os olhados
  const pedidos = comTeto('SELECT id, code, customer_name, chat_id, customer_id, status, total_cents, created_at FROM reservation_requests WHERE company_id = ? AND created_at >= ? AND created_at < ? ORDER BY created_at DESC', [cid, p.fromTs, p.toTs], 300);
  const pending = pedidos.filter((r) => !ctx.ofReservation(r)).map((r) => ({ id: r.id, code: r.code, customer_name: r.customer_name, status: r.status, total_cents: r.total_cents, created_at: r.created_at }));
  const cp = tetoDe(pedidos);
  return { ...p, list: levarTeto(rows, rows.map((o) => originView(cid, o))), ...tetoDe(rows), pending_reservations: pending, pending_corte: { olhados: pedidos.length, pedidos_no_periodo: cp.total, limite: cp.limite, cortada: cp.cortada } };
}
/** Busca o que marcar (clientes, pedidos, solicitações e conversas recentes) por nome, código ou telefone. */
export function searchSubjects(cid, actor, { q = '' } = {}) {
  marker(actor);
  const s = txt(q, 60);
  if (!s || s.length < 2) return { list: [] };
  const like = `%${s}%`;
  const out = [];
  for (const c of db.prepare('SELECT id, name FROM customers WHERE company_id = ? AND anonymized_at IS NULL AND (name LIKE ? OR phone LIKE ? OR doc LIKE ?)' + sqlCarteira(carteiraDe(cid, actor)) + ' ORDER BY id DESC LIMIT 10').all(cid, like, like, like)) out.push({ subject_type: 'cliente', subject_id: String(c.id), label: c.name });
  for (const r of db.prepare('SELECT id, code, customer_name FROM reservation_requests WHERE company_id = ? AND (code LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ?) ORDER BY id DESC LIMIT 10').all(cid, like, like, like)) out.push({ subject_type: 'reserva', subject_id: String(r.id), label: `${r.code} · ${r.customer_name}` });
  if (hasTable('portal_requests')) for (const r of db.prepare("SELECT id, protocol, name FROM portal_requests WHERE company_id = ? AND audience = 'cliente' AND (protocol LIKE ? OR name LIKE ? OR phone LIKE ?) ORDER BY id DESC LIMIT 10").all(cid, like, like, like)) out.push({ subject_type: 'solicitacao', subject_id: String(r.id), label: `${r.protocol} · ${r.name || ''}` });
  if (cid === SITE_COMPANY) for (const c of db.prepare("SELECT id, name, phone FROM chats WHERE id NOT LIKE '%@g.us' AND (name LIKE ? OR phone LIKE ?) ORDER BY last_at DESC LIMIT 10").all(like, like)) out.push({ subject_type: 'conversa', subject_id: c.id, label: c.name || `+${c.phone}` });
  return { list: out.map((x) => { const o = originOf(cid, x.subject_type, x.subject_id); return { ...x, subject_label: SUBJECTS[x.subject_type], channel: o?.channel || null, channel_label: o ? CHANNELS[o.channel] : null, method: o?.method || null }; }) };
}

// ========================================================================== RELATÓRIO
/** Resolve a origem de clientes, pedidos e faturas a partir do que está registrado (primeiro toque). */
function attribution(cid) {
  const rows = db.prepare('SELECT * FROM mkt_origins WHERE company_id = ? ORDER BY first_at, id').all(cid);
  const bySubject = new Map(rows.map((o) => [`${o.subject_type}:${o.subject_id}`, o]));
  const resvCust = new Map(db.prepare('SELECT id, customer_id FROM reservation_requests WHERE company_id = ?').all(cid).map((r) => [String(r.id), r.customer_id]));
  const reqCust = hasTable('portal_requests') ? new Map(db.prepare('SELECT id, customer_id FROM portal_requests WHERE company_id = ?').all(cid).map((r) => [String(r.id), r.customer_id])) : new Map();
  const custOf = (o) => o.customer_id || (o.subject_type === 'cliente' ? Number(o.subject_id) : o.subject_type === 'reserva' ? resvCust.get(o.subject_id) : o.subject_type === 'solicitacao' ? reqCust.get(o.subject_id) : o.subject_type === 'conversa' && cid === SITE_COMPANY ? chatCustomer(cid, o.subject_id) : null) || null;
  // origem do cliente: a marcada pela equipe vale mais que a automática; entre iguais, a primeira (primeiro toque).
  // 114: a marcada pela equipe NO PRÓPRIO CLIENTE (ficha 360º/Marketing) vale mais que a marcada num pedido/conversa dele.
  const rank = (o) => (o.method === 'manual' ? (o.subject_type === 'cliente' ? 2 : 1) : 0);
  const byCustomer = new Map();
  const custOfRow = new Map();
  for (const o of rows) {
    const c = custOf(o);
    custOfRow.set(o.id, c);
    if (!c) continue;
    const cur = byCustomer.get(c);
    if (!cur || rank(o) > rank(cur)) byCustomer.set(c, o);
  }
  const ofReservation = (r) => bySubject.get(`reserva:${r.id}`) || (r.chat_id && bySubject.get(`conversa:${r.chat_id}`)) || (r.customer_id && byCustomer.get(r.customer_id)) || null;
  return { rows, bySubject, byCustomer, custOfRow, ofReservation };
}
/** CRM 360º/segmentos: mapa cliente → origem (primeiro toque; a manual vale mais). Só leitura, sem permissão própria (quem chama confere). */
export function customerOriginMap(cid) { return attribution(cid).byCustomer; }
/** Origem de um cliente, já com os nomes (canal, campanha, cupom), ou null. Só leitura. */
export function customerOrigin(cid, customerId) {
  const o = attribution(cid).byCustomer.get(Number(customerId));
  return o ? originView(cid, o) : null;
}
/**
 * 109: origem de um pedido de reserva (a do pedido; senão a da conversa; senão a do cliente), com os nomes, e de onde
 * veio (pedido | conversa | cliente). Só leitura, sem permissão própria (quem chama confere). null = não registrada.
 */
export function reservationOrigin(cid, reservationId) {
  const r = db.prepare('SELECT id, chat_id, customer_id FROM reservation_requests WHERE id = ? AND company_id = ?').get(Number(reservationId), cid);
  if (!r) return null;
  const a = attribution(cid);
  const o = a.ofReservation(r);
  if (!o) return null;
  const herdada = o.subject_type === 'reserva' ? 'pedido' : o.subject_type === 'conversa' ? 'conversa' : 'cliente';
  return { ...originView(cid, o), herdada_de: herdada };
}
/** 109: usos de cupom de um pedido e/ou cliente (com o código e a situação). Só leitura; quem chama confere a permissão. */
export function couponUsesOf(cid, { reservationId = null, customerId = null } = {}) {
  if (!reservationId && !customerId) return [];
  const rows = db.prepare(`SELECT * FROM mkt_coupon_uses WHERE company_id = ? AND (reservation_id = ? OR customer_id = ?) ORDER BY id DESC LIMIT 50`)
    .all(cid, reservationId ? Number(reservationId) : -1, customerId ? Number(customerId) : -1);
  return rows.map((x) => { const v = useView(cid, x); return { id: v.id, coupon_code: v.coupon_code, status: v.status, status_label: v.status_label, discount_cents: v.discount_cents, reservation_id: v.reservation_id, reservation_code: v.reservation_code, created_at: v.created_at }; });
}
const keyOf = (o) => (o ? o.channel : NONE);
function bucket(map, key, label) {
  if (!map.has(key)) map.set(key, { key, label, leads: 0, pedidos: 0, confirmadas: 0, contratos: 0, conversoes: 0, valor_confirmadas_cents: 0, faturado_cents: 0, recebido_cents: 0 });
  return map.get(key);
}
/** Relatório por origem e por campanha no período (só números das tabelas; nada estimado). */
export function report(cid, actor, b = {}) {
  viewer(actor);
  syncAutomatic(cid);
  const p = period(b);
  const ctx = attribution(cid);
  const byChannel = new Map(); const byCampaign = new Map();
  const campaigns = db.prepare('SELECT * FROM mkt_campaigns WHERE company_id = ?').all(cid);
  const campName = new Map(campaigns.map((c) => [c.id, c.name]));
  const add = (o, field, value = 1) => {
    bucket(byChannel, keyOf(o), o ? CHANNELS[o.channel] || o.channel : 'Sem origem registrada')[field] += value;
    if (o?.campaign_id) bucket(byCampaign, o.campaign_id, campName.get(o.campaign_id) || `#${o.campaign_id}`)[field] += value;
  };
  // LEADS: registros de origem que chegaram no período, um por cliente quando ele já é conhecido (o primeiro)
  const seen = new Set();
  for (const o of ctx.rows) {
    const c = ctx.custOfRow.get(o.id);
    const k = c ? `c:${c}` : `${o.subject_type}:${o.subject_id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    if (o.first_at >= p.fromTs && o.first_at < p.toTs) add(c ? ctx.byCustomer.get(c) || o : o, 'leads');
  }
  // PEDIDOS, CONFIRMADAS, CONTRATOS E CONVERSÕES (pedidos criados no período)
  const resv = db.prepare('SELECT id, chat_id, customer_id, status, total_cents, created_at FROM reservation_requests WHERE company_id = ? AND created_at >= ? AND created_at < ?').all(cid, p.fromTs, p.toTs);
  const hasContracts = hasTable('contracts');
  // 225 (P-224a): consultas preparadas uma vez (antes: uma por pedido e duas por fatura do período). O "+" em "+company_id" só
  // impede o banco de entrar pelo índice de contratos por situação (idx216_contracts_status), que o fazia ler todos os contratos
  // da empresa para cada pedido; com ele a busca vai pelo índice do pedido (idx_contracts_resv). O resultado é o mesmo.
  const qContrato = hasContracts ? db.prepare("SELECT 1 FROM contracts WHERE +company_id = ? AND reservation_id = ? AND status != 'cancelado' LIMIT 1") : null;
  for (const r of resv) {
    const o = ctx.ofReservation(r);
    add(o, 'pedidos');
    const contract = hasContracts && qContrato.get(cid, r.id);
    if (r.status === 'confirmada') { add(o, 'confirmadas'); add(o, 'valor_confirmadas_cents', r.total_cents || 0); }
    if (contract) add(o, 'contratos');
    if (contract || r.status === 'confirmada') add(o, 'conversoes');
  }
  // RECEITA: faturas emitidas no período (não canceladas) ligadas ao pedido, ao contrato ou ao cliente
  let faturamento = false;
  if (hasTable('invoices')) {
    faturamento = true;
    const iso = (ts) => today(ts * 1000);
    const invs = db.prepare("SELECT id, customer_id, contract_id, reservation_id, status, total_cents FROM invoices WHERE company_id = ? AND status != 'cancelada' AND issue_date >= ? AND issue_date <= ?").all(cid, p.from, iso(p.toTs - 1));
    const qResvDoContrato = hasContracts ? db.prepare('SELECT reservation_id FROM contracts WHERE id = ? AND company_id = ?').pluck() : null; // 225: preparadas uma vez
    const qPedido = db.prepare('SELECT id, chat_id, customer_id FROM reservation_requests WHERE id = ? AND company_id = ?');
    for (const f of invs) {
      let rid = f.reservation_id;
      if (!rid && f.contract_id && hasContracts) rid = qResvDoContrato.get(f.contract_id, cid);
      const r = rid ? qPedido.get(rid, cid) : null;
      const o = r ? ctx.ofReservation(r) : (f.customer_id ? ctx.byCustomer.get(f.customer_id) || null : null);
      add(o, 'faturado_cents', f.total_cents || 0);
      if (f.status === 'paga') add(o, 'recebido_cents', f.total_cents || 0);
    }
  }
  const channels = [...byChannel.values()].sort((a, b2) => (a.key === NONE) - (b2.key === NONE) || b2.leads - a.leads || b2.pedidos - a.pedidos);
  // CAMPANHAS: indicadores com o investido informado (custo por lead = investido ÷ leads)
  const discByCampaign = new Map(db.prepare(`SELECT c.campaign_id AS id, COALESCE(SUM(u.discount_cents), 0) AS s FROM mkt_coupon_uses u JOIN mkt_coupons c ON c.id = u.coupon_id
    WHERE u.company_id = ? AND u.status = 'aplicado' AND c.campaign_id IS NOT NULL AND u.created_at >= ? AND u.created_at < ? GROUP BY c.campaign_id`).all(cid, p.fromTs, p.toTs).map((r) => [r.id, r.s]));
  const camps = campaigns.filter((c) => c.active || byCampaign.has(c.id)).map((c) => {
    const x = byCampaign.get(c.id) || bucket(new Map(), c.id, c.name);
    return {
      ...x, id: c.id, name: c.name, channel: c.channel, channel_label: CHANNELS[c.channel] || c.channel, starts_at: c.starts_at, ends_at: c.ends_at, code: c.code, active: c.active,
      investido_cents: c.budget_cents, cpl_cents: c.budget_cents != null && x.leads ? Math.round(c.budget_cents / x.leads) : null,
      custo_conversao_cents: c.budget_cents != null && x.conversoes ? Math.round(c.budget_cents / x.conversoes) : null,
      // 098: descontos de cupom aplicados da campanha e ROI = (faturado − investido − descontos aplicados) ÷ investido
      desconto_aplicado_cents: discByCampaign.get(c.id) || 0,
      roi_pct: c.budget_cents ? Math.round(((x.faturado_cents - c.budget_cents - (discByCampaign.get(c.id) || 0)) / c.budget_cents) * 100) : null,
    };
  });
  const total = channels.reduce((s, x) => { for (const k of Object.keys(s)) s[k] += x[k]; return s; }, { leads: 0, pedidos: 0, confirmadas: 0, contratos: 0, conversoes: 0, valor_confirmadas_cents: 0, faturado_cents: 0, recebido_cents: 0 });
  const coupons = db.prepare(`SELECT c.code, COUNT(u.id) AS usos, SUM(u.status = 'aplicado') AS aplicados, COALESCE(SUM(CASE WHEN u.status = 'aplicado' THEN u.discount_cents END), 0) AS desconto_aplicado_cents
    FROM mkt_coupon_uses u JOIN mkt_coupons c ON c.id = u.coupon_id WHERE u.company_id = ? AND u.status != 'cancelado' AND u.created_at >= ? AND u.created_at < ? GROUP BY c.id ORDER BY usos DESC`).all(cid, p.fromTs, p.toTs);
  return {
    ...p, channels, campaigns: camps, total, coupons, faturamento,
    notes: [
      'Leads: registros de origem que chegaram no período, contando uma vez cada cliente já identificado (vale a primeira origem).',
      'Pedidos, confirmadas, contratos e conversões: pedidos de reserva criados no período. Conversão = pedido com contrato emitido (não cancelado) ou reserva confirmada.',
      'Receita: faturas emitidas no período (não canceladas) ligadas ao pedido, ao contrato ou ao cliente; recebida = fatura paga. Locação faturada sem ligação com pedido/cliente fica em "Sem origem registrada".',
      'Custo por lead = orçamento investido informado ÷ leads da campanha. Sem investido ou sem leads: "—".',
      'ROI da campanha = (faturado atribuído − investido informado − descontos de cupom aplicados) ÷ investido. Sem investido: "—". É receita faturada, não lucro.',
    ],
  };
}
export function reportCsv(cid, actor, b = {}) {
  const u = viewer(actor);
  const r = report(cid, actor, b);
  const money = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  const head = ['tipo', 'origem_ou_campanha', 'leads', 'pedidos', 'confirmadas', 'contratos', 'conversoes', 'valor_confirmadas', 'faturado', 'recebido', 'investido', 'custo_por_lead', 'desconto_aplicado', 'roi_pct'];
  const lines = [head, ...r.channels.map((x) => ['origem', x.label, x.leads, x.pedidos, x.confirmadas, x.contratos, x.conversoes, money(x.valor_confirmadas_cents), money(x.faturado_cents), money(x.recebido_cents), '', '', '', '']),
    ...r.campaigns.map((x) => ['campanha', x.name, x.leads, x.pedidos, x.confirmadas, x.contratos, x.conversoes, money(x.valor_confirmadas_cents), money(x.faturado_cents), money(x.recebido_cents), money(x.investido_cents), money(x.cpl_cents), money(x.desconto_aplicado_cents), x.roi_pct ?? ''])];
  const cell = (v) => { const s = String(v ?? ''); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  audit(cid, who(u), 'marketing.relatorio', 'mkt_report', null, { de: r.from, ate: r.to });
  return { mime: 'text/csv; charset=utf-8', name: `marketing-${r.from}-a-${r.to}.csv`, body: `\ufeff${lines.map((l) => l.map(cell).join(';')).join('\n')}\n` };
}

// ========================================================================== RESUMO / PAINEL
/** Contadores (sem checar permissão: uso interno do Painel). */
export function companySummary(cid) {
  const day = today();
  const from = now() - 30 * 86400;
  const coupons = db.prepare('SELECT * FROM mkt_coupons WHERE company_id = ? AND active = 1').all(cid);
  return {
    campanhas_ativas: db.prepare('SELECT COUNT(*) FROM mkt_campaigns WHERE company_id = ? AND active = 1 AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at >= ?)').pluck().get(cid, day, day),
    cupons_validos: coupons.filter((c) => couponState(c, usesOf(cid, c.id), day).state === 'valido').length,
    leads_30d: db.prepare('SELECT COUNT(*) FROM mkt_origins WHERE company_id = ? AND first_at >= ?').pluck().get(cid, from),
    automaticas_30d: db.prepare("SELECT COUNT(*) FROM mkt_origins WHERE company_id = ? AND first_at >= ? AND method = 'automatico'").pluck().get(cid, from),
    usos_sugeridos: db.prepare("SELECT COUNT(*) FROM mkt_coupon_uses WHERE company_id = ? AND status = 'sugerido'").pluck().get(cid),
  };
}
export const hasData = (cid) => !!(db.prepare('SELECT 1 FROM mkt_campaigns WHERE company_id = ? LIMIT 1').get(cid) || db.prepare('SELECT 1 FROM mkt_coupons WHERE company_id = ? LIMIT 1').get(cid));
/** Resumo: o Lion pode consultar os contadores (só leitura). */
export function summary(cid, actor) {
  reader(actor);
  return companySummary(cid);
}
export function meta(cid, actor) {
  viewer(actor);
  return {
    channels: CHANNELS, subjects: SUBJECTS, coupon_kinds: COUPON_KINDS, use_status: USE_STATUS, methods: METHODS, today: today(), default_landing: defaultLanding(cid),
    can_manage: isManager(actor), can_mark: canMark(actor), can_approve: actor?.type === 'user' && can(actor, 'marketing.desconto.aprovar'),
    campaigns: db.prepare('SELECT id, name, code, channel, active FROM mkt_campaigns WHERE company_id = ? ORDER BY active DESC, id DESC').all(cid),
    coupons: db.prepare('SELECT id, code, active FROM mkt_coupons WHERE company_id = ? ORDER BY active DESC, id DESC').all(cid),
    categories: db.prepare('SELECT id, name FROM vehicle_categories WHERE company_id = ? AND active = 1 ORDER BY position, name').all(cid),
  };
}

// ========================================================================== ROTAS
export function marketingRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Marketing:', err.message);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => ({ ...(req.body || {}) });
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  r.get('/campanhas', auth, wrap((req) => ({ list: listCampaigns(cid(req), actor(req), qs(req)) })));
  r.post('/campanhas', auth, wrap((req) => createCampaign(cid(req), actor(req), b(req))));
  r.put('/campanhas/:id', auth, wrap((req) => updateCampaign(cid(req), actor(req), req.params.id, b(req))));
  r.get('/cupons', auth, wrap((req) => ({ list: listCoupons(cid(req), actor(req), qs(req)) })));
  r.post('/cupons', auth, wrap((req) => createCoupon(cid(req), actor(req), b(req))));
  r.put('/cupons/:id', auth, wrap((req) => updateCoupon(cid(req), actor(req), req.params.id, b(req))));
  r.post('/cupons/validar', auth, wrap((req) => validateCoupon(cid(req), actor(req), b(req))));
  r.get('/usos', auth, wrap((req) => comLista(listUses(cid(req), actor(req), qs(req)))));
  r.post('/usos', auth, wrap((req) => registerUse(cid(req), actor(req), b(req))));
  r.post('/usos/:id/decidir', auth, wrap((req) => decideUse(cid(req), actor(req), req.params.id, b(req))));
  r.get('/usos/:id/alcada', auth, wrap((req) => useApproval(cid(req), actor(req), req.params.id)));
  r.get('/origens', auth, wrap((req) => listOrigins(cid(req), actor(req), qs(req))));
  r.post('/origens', auth, wrap((req) => setOrigin(cid(req), actor(req), b(req))));
  r.get('/origens/opcoes', auth, wrap((req) => originOptions(cid(req), actor(req)))); // 114
  r.get('/origens/propria', auth, wrap((req) => ownOrigin(cid(req), actor(req), qs(req)))); // 114
  r.get('/origens/buscar', auth, wrap((req) => searchSubjects(cid(req), actor(req), qs(req))));
  r.get('/relatorio', auth, wrap((req) => report(cid(req), actor(req), qs(req))));
  r.get('/relatorio.csv', auth, async (req, res) => {
    try {
      const f = reportCsv(cid(req), actor(req), qs(req));
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `attachment; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
      res.send(f.body);
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
  return r;
}
