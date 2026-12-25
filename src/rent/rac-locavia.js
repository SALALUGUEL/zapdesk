// ---------------------------------------------------------------------------
// Frente 169: paridade com a locação RAC do LOCAVIA (manuais 09, 12, 17 e 20).
//
//  TARIFAS ACORDO (aba do cadastro do cliente): preço combinado por cliente, para todas as categorias, uma categoria
//    ou um modelo, com vigência (início/fim). Pode ser uma DIÁRIA FIXA ou um % DE DESCONTO sobre a diária de balcão.
//    Na cotação de uma reserva ligada ao cliente (customer_id), o acordo vigente na data de retirada vale NO LUGAR da
//    diária de balcão (gancho quoteRateHooks de src/lion/catalog.js). Com acordo, a temporada e a tarifa semanal/mensal
//    não se aplicam e o desconto progressivo só soma se o acordo permitir (stack_progressive, desligado por padrão).
//    Sem acordo vigente = cálculo de sempre. Só pessoa com precos.acordos (nunca o Lion).
//  PESSOAS E PAPÉIS do contrato: 1º e 2º condutor, assegurado, avalista, fiador, responsável financeiro e outro;
//    cadastradas no pedido de reserva (cliente do CRM ou digitada) e congeladas no texto do contrato ({{partes}}).
//  CONTRATO DE BALCÃO sem reserva prévia: cria o pedido (reserva implícita), aprova e emite o contrato numa única
//    operação, pelas MESMAS funções de sempre (createRequest → decide → issueContract), tudo ou nada. Exige quem tenha
//    reservas.criar, reservas.aprovar e contratos.emitir. Só pessoa.
//  TAXA ADMINISTRATIVA em % no fechamento — DECIDIDO PELO DONO EM 21/12/2026: padrão 20% sempre (Fleet/CaaS e
//    diária), editável pela empresa (rent_taxa_admin_pct: administrador ou precos.gerenciar) e por cliente
//    (customers.admin_fee_pct: precos.acordos). Linha sugerida sobre as cobranças do fechamento, alterável com justificativa.
//  DESCONTO MÁXIMO POR ALÇADA — DECIDIDO PELO DONO EM 21/12/2026: base 10% para todos; grupos (perfil de permissões,
//    users.perm_profile) com alçada maior cadastrados pelo administrador; acima da alçada, quem confirma é a alçada
//    superior. Vale para o que se reduz das cobranças sugeridas no fechamento e para o % de uma Tarifa Acordo.
//    O administrador não tem limite.
// Documentação: docs/LOCACOES.md › "Locação RAC: Tarifas Acordo, pessoas e papéis, balcão, taxa administrativa (169)".
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from '../core/tenancy.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { digits, isCpf, isCnpj, isoDate, isEmail, normPhone } from '../core/validate.js';
import { quoteRateHooks } from '../lion/catalog.js';
import { contractDataHooks } from '../contracts/store.js';
import * as contracts from '../contracts/store.js';
import * as resv from '../lion/reservations.js';
import { closingLineHooks, confirmClosingHooks } from './fechamento.js';
import { CUSTOMER_REFS, getCustomer } from '../crm/customers.js';
import { carteiraDe, sqlCarteiraPorId, exigirVer, recusarOutraCarteira } from '../crm/carteira-197.js'; // 197: restrito à própria carteira não vê Tarifa Acordo nem taxa de cliente de outra
import { conferirCarteira } from '../crm/carteira-196.js'; // 196: restrição por carteira (desligada por padrão)
import { scopeOf, reservationVisible } from '../core/escopo.js'; // 181: pessoas do contrato só da reserva das unidades de quem consulta
import { assertDesconto, limiteDescontoPct } from '../desconto-alcada.js'; // 171: tipo comum de alçada de desconto

export const ROLES = { condutor_1: '1º Condutor', condutor_2: '2º Condutor', assegurado: 'Assegurado', avalista: 'Avalista', fiador: 'Fiador', responsavel_financeiro: 'Responsável financeiro', outro: 'Outro' };
export const AGREEMENT_MODES = { diaria: 'Diária fixa', percentual: '% de desconto sobre a diária de balcão' };

migration('169_rac', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS rac_tariff_agreements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    customer_id INTEGER NOT NULL,
    category_id INTEGER, model_id INTEGER,  -- os dois vazios = vale para todas as categorias
    identifier TEXT NOT NULL, description TEXT,
    mode TEXT NOT NULL,                     -- diaria | percentual
    daily_cents INTEGER, discount_pct REAL,
    stack_progressive INTEGER NOT NULL DEFAULT 0, -- 1 = soma o desconto progressivo por nº de diárias
    start_date TEXT NOT NULL, end_date TEXT,
    active INTEGER NOT NULL DEFAULT 1, deactivated_reason TEXT, deactivated_by INTEGER, deactivated_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_rac_agree ON rac_tariff_agreements(company_id, customer_id, active);
  CREATE TABLE IF NOT EXISTS rac_parties (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    reservation_id INTEGER NOT NULL,
    role TEXT NOT NULL,                     -- ROLES
    customer_id INTEGER,                    -- "Cliente cadastrado"
    name TEXT NOT NULL, doc TEXT, phone TEXT, email TEXT, nationality TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_rac_parties ON rac_parties(company_id, reservation_id, active);
  CREATE TABLE IF NOT EXISTS rac_discount_limits (
    company_id INTEGER NOT NULL,
    profile_name TEXT NOT NULL,             -- nome do perfil (users.perm_profile); '*' = quem não tem perfil
    max_pct REAL NOT NULL,
    updated_by INTEGER, updated_at INTEGER NOT NULL,
    PRIMARY KEY (company_id, profile_name)
  );`);
  if (!d.prepare('PRAGMA table_info(customers)').all().some((c) => c.name === 'admin_fee_pct')) d.exec('ALTER TABLE customers ADD COLUMN admin_fee_pct REAL'); // taxa administrativa do cliente (vazio = a da empresa)
});
CUSTOMER_REFS.push(['rac_tariff_agreements', 'customer_id'], ['rac_parties', 'customer_id']);

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const sim = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const humano = (actor) => { if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só um funcionário faz esta operação (o Lion nunca).'); };
const isAdmin = (actor) => actor?.user?.role === 'admin' || !!actor?.user?.is_superadmin;
const dayOf = (ts) => new Date(Number(ts) * 1000 - 4 * 3600 * 1000).toISOString().slice(0, 10);
const reais = (v, label) => {
  if (v === '' || v == null) return null;
  // 181: "150.50" (ponto decimal, sem vírgula) é R$ 150,50 — antes virava R$ 15.050,00. "1.500" e "1.234,56" continuam milhar.
  const s = typeof v === 'number' ? String(v) : String(v).replace(/[R$\s]/g, '');
  const n = Math.round(Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s) * 100);
  if (!Number.isFinite(n) || n <= 0) throw fail('VALOR_INVALIDO', `${label}: valor inválido`);
  return n;
};
const pctOf = (v, label) => {
  const n = Number(String(v ?? '').replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0 || n >= 100) throw fail('VALOR_INVALIDO', `${label}: de 0,01 a 99,99`);
  return Math.round(n * 100) / 100;
};

// ===================================================================== desconto máximo por grupo
const profileOf = (actor) => db.prepare('SELECT perm_profile FROM users WHERE id = ?').get(actor?.user?.id || 0)?.perm_profile || null;
/** Alçada base de desconto: 10% (decidido pelo dono em 21/12/2026). Grupos com alçada maior são cadastrados pelo administrador. */
export const DISCOUNT_BASE_PCT = 10;
/** Limite de desconto (%) de quem está agindo; null = sem limite (administrador). Grupo sem linha = a do '*' ou 10%. */
export function discountLimit(companyId, actor) {
  return limiteDescontoPct(companyId, actor); // 171: limite único (grupo, '*' ou a base da empresa — src/desconto-alcada.js)
}
export function listDiscountLimits(companyId) {
  return db.prepare('SELECT profile_name, max_pct, updated_at FROM rac_discount_limits WHERE company_id = ? ORDER BY profile_name').all(companyId);
}
export function saveDiscountLimit(companyId, actor, b = {}) {
  humano(actor);
  if (!isAdmin(actor)) throw new PermissionError('Só o administrador cadastra o desconto máximo por grupo (regra do dono).');
  const name = txt(b.profile_name, 60);
  if (!name) throw fail('VALOR_INVALIDO', 'Informe o perfil (grupo de usuário) ou * para quem não tem perfil');
  if (b.max_pct === '' || b.max_pct == null) {
    db.prepare('DELETE FROM rac_discount_limits WHERE company_id = ? AND profile_name = ?').run(companyId, name); // tirar o limite = voltar ao "sem limite"
    audit(companyId, actor, 'rac.desconto_maximo_removido', 'company', companyId, { perfil: name });
    return listDiscountLimits(companyId);
  }
  const n = Number(String(b.max_pct).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 100) throw fail('VALOR_INVALIDO', 'Desconto máximo: de 0 a 100%');
  db.prepare(`INSERT INTO rac_discount_limits (company_id, profile_name, max_pct, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(company_id, profile_name) DO UPDATE SET max_pct = excluded.max_pct, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(companyId, name, n, actor.user.id, now());
  audit(companyId, actor, 'rac.desconto_maximo', 'company', companyId, { perfil: name, max_pct: n });
  return listDiscountLimits(companyId);
}
function checkDiscount(companyId, actor, pct, what, valorCents = 0) {
  // 171: tipo comum de alçada de desconto; sem regra cadastrada, acima do limite só um grupo maior ou o administrador
  assertDesconto(companyId, actor, { pct, valorCents, origem: what === 'Tarifa Acordo' ? 'tarifa_acordo' : 'rac_fechamento', rotulo: what,
    onRefuse: (lim) => { throw fail('DESCONTO_ACIMA_DO_LIMITE', `${what}: ${pct.toFixed(2).replace('.', ',')}% passa da sua alçada de desconto (${String(lim).replace('.', ',')}%). Acima disso, quem confirma é a alçada superior (um grupo com limite maior ou o administrador).`, 403); } });
}
// Fechamento: o que a pessoa reduziu das cobranças sugeridas, em % do total sugerido.
// 182 (decisão delegada de 22/12/2026, P-181b): o CRÉDITO AVULSO (linha "avulso:N" do tipo crédito, digitada na hora)
// SOMA ao desconto para a conferência da alçada. Crédito avulso sem cobrança sugerida para comparar conta como 100%.
confirmClosingHooks.push((companyId, actor, p) => {
  const lines = (p.lines || []).filter((l) => l.kind === 'cobranca' && l.suggested_cents > 0);
  const base = lines.reduce((s, l) => s + l.suggested_cents, 0);
  const avulso = (p.lines || []).filter((l) => l.kind === 'credito' && String(l.key || '').startsWith('avulso:')).reduce((s, l) => s + Math.max(0, l.amount_cents || 0), 0);
  const cut = lines.reduce((s, l) => s + Math.max(0, l.suggested_cents - (l.amount_cents ?? l.suggested_cents)), 0) + avulso;
  if (cut > 0 && (base > 0 || avulso > 0)) checkDiscount(companyId, actor, base > 0 ? Math.min(100, (cut * 100) / base) : 100, 'Desconto no fechamento', cut);
});

// ===================================================================== taxa administrativa (fechamento)
/** Padrão 20% (decidido pelo dono em 21/12/2026); a empresa e cada cliente podem ter outro % (0 = não cobra). */
export const ADMIN_FEE_DEFAULT = 20;
const pctSetting = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null; };
export const companyAdminFee = (companyId) => pctSetting(companySetting(companyId, 'rent_taxa_admin_pct', String(ADMIN_FEE_DEFAULT))) ?? ADMIN_FEE_DEFAULT;
export function adminFeePct(companyId, customerId = null) {
  const c = customerId ? db.prepare('SELECT admin_fee_pct FROM customers WHERE id = ? AND company_id = ?').get(Number(customerId), companyId) : null;
  return c?.admin_fee_pct != null ? pctSetting(c.admin_fee_pct) ?? 0 : companyAdminFee(companyId);
}
closingLineHooks.push((companyId, r, lines, amounts) => {
  const pct = adminFeePct(companyId, r?.customer_id);
  if (!pct) return [];
  const base = lines.filter((l) => l.kind === 'cobranca').reduce((s, l) => s + (l.amount_cents || 0), 0);
  if (base <= 0) return [];
  const suggested = Math.round((base * pct) / 100);
  let amount = suggested;
  if (Object.hasOwn(amounts, 'taxa_administrativa')) {
    const v = amounts.taxa_administrativa;
    const n = v === '' || v == null ? null : Number(v);
    if (n != null && (!Number.isInteger(n) || n < 0 || n > 100_000_000)) throw fail('VALOR_INVALIDO', 'Valor inválido em "Taxa administrativa"');
    amount = n;
  }
  return [{ key: 'taxa_administrativa', kind: 'cobranca', label: `Taxa administrativa (${String(pct).replace('.', ',')}% sobre as cobranças do fechamento)`, qty: null, unit_cents: null,
    suggested_cents: suggested, amount_cents: amount, changed: amount != null && amount !== suggested, note: 'Regra da empresa/cliente (padrão 20%). Mudar o valor pede justificativa.' }];
});
/** % da empresa: administrador ou quem tem precos.gerenciar. */
export function setAdminFee(companyId, actor, pct) {
  humano(actor);
  if (!isAdmin(actor)) requirePerm(actor, 'precos.gerenciar', 'Só o administrador ou quem gerencia preços muda a taxa administrativa.');
  const n = pct === '' || pct == null ? ADMIN_FEE_DEFAULT : Number(String(pct).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 100) throw fail('VALOR_INVALIDO', 'Taxa administrativa: de 0 a 100% (0 = não cobra)');
  setCompanySetting(companyId, 'rent_taxa_admin_pct', String(n));
  audit(companyId, actor, 'rac.taxa_administrativa', 'company', companyId, { pct: n });
  return { taxa_admin_pct: n };
}
/** % do cliente (vazio = volta à da empresa): quem tem precos.acordos. */
export function setCustomerAdminFee(companyId, actor, customerId, pct) {
  humano(actor);
  requirePerm(actor, 'precos.acordos');
  const c = getCustomer(companyId, customerId);
  conferirCarteira(companyId, actor, c, 'a taxa administrativa deste cliente'); // 196
  const n = pct === '' || pct == null ? null : Number(String(pct).replace(',', '.'));
  if (n != null && (!Number.isFinite(n) || n < 0 || n > 100)) throw fail('VALOR_INVALIDO', 'Taxa administrativa: de 0 a 100% (vazio = a da empresa)');
  db.prepare('UPDATE customers SET admin_fee_pct = ?, updated_at = ? WHERE id = ?').run(n, now(), c.id);
  audit(companyId, actor, 'rac.taxa_administrativa_cliente', 'customer', c.id, { pct: n });
  return { customer_id: c.id, admin_fee_pct: n, efetiva: adminFeePct(companyId, c.id) };
}

// ===================================================================== Tarifas Acordo
const agreementRow = (companyId, id) => { const a = db.prepare('SELECT * FROM rac_tariff_agreements WHERE id = ? AND company_id = ?').get(Number(id), companyId); if (!a) throw fail('NAO_ENCONTRADO', 'Tarifa Acordo não encontrada', 404); return a; };
const agreementView = (a) => ({ ...a, mode_label: AGREEMENT_MODES[a.mode] || a.mode,
  category_name: a.category_id ? db.prepare('SELECT name FROM vehicle_categories WHERE id = ?').get(a.category_id)?.name || null : null,
  model_name: a.model_id ? db.prepare("SELECT TRIM(brand || ' ' || model) AS n FROM vehicle_models WHERE id = ?").get(a.model_id)?.n || null : null });
export function listAgreements(companyId, { customer_id = '', all = false, carteira = null } = {}) { // 197: carteira = id de quem é restrito à própria carteira
  return db.prepare(`SELECT * FROM rac_tariff_agreements WHERE company_id = ? ${customer_id ? 'AND customer_id = ?' : ''} ${all ? '' : 'AND active = 1'}${sqlCarteiraPorId(carteira)} ORDER BY active DESC, start_date DESC, id DESC`)
    .all(...[companyId, ...(customer_id ? [Number(customer_id)] : [])]).map(agreementView);
}
export function saveAgreement(companyId, actor, id, b = {}) {
  humano(actor);
  requirePerm(actor, 'precos.acordos');
  const cur = id ? agreementRow(companyId, id) : null;
  if (cur && !cur.active) throw fail('INATIVA', 'Tarifa Acordo desativada não muda: cadastre outra');
  const v = { ...(cur || {}), ...b };
  const customerId = cur ? cur.customer_id : getCustomer(companyId, b.customer_id).id;
  exigirVer(companyId, actor, customerId); // 197
  conferirCarteira(companyId, actor, customerId, 'a Tarifa Acordo deste cliente'); // 196
  const modelId = Number(v.model_id) || null;
  const categoryId = modelId ? null : (Number(v.category_id) || null);
  if (modelId && !db.prepare('SELECT 1 FROM vehicle_models WHERE id = ? AND company_id = ?').get(modelId, companyId)) throw fail('NAO_ENCONTRADO', 'Modelo não encontrado', 404);
  if (categoryId && !db.prepare('SELECT 1 FROM vehicle_categories WHERE id = ? AND company_id = ?').get(categoryId, companyId)) throw fail('NAO_ENCONTRADO', 'Categoria não encontrada', 404);
  const identifier = txt(v.identifier, 40);
  if (!identifier) throw fail('VALOR_INVALIDO', 'Informe o identificador da tarifa (ex.: ACORDO-EMPRESA-X)');
  const mode = Object.hasOwn(AGREEMENT_MODES, v.mode) ? v.mode : null;
  if (!mode) throw fail('VALOR_INVALIDO', 'Escolha o tipo: diária fixa ou % de desconto');
  const daily = mode === 'diaria' ? (b.daily !== undefined ? reais(b.daily, 'Diária acordada') : cur?.daily_cents) : null;
  if (mode === 'diaria' && !daily) throw fail('VALOR_INVALIDO', 'Informe o valor da diária acordada');
  const pct = mode === 'percentual' ? pctOf(v.discount_pct, 'Percentual de desconto') : null;
  if (pct != null) checkDiscount(companyId, actor, pct, 'Tarifa Acordo');
  // 182 (P-181a): a diária fixa também passa pela alçada — desconto efetivo = (diária de tabela − diária fixa) / diária
  // de tabela. Sem diária de tabela para comparar, só o administrador grava.
  if (mode === 'diaria') {
    const tabela = tableDailyFor(companyId, { modelId, categoryId });
    if (!tabela) { if (!isAdmin(actor)) throw fail('SEM_DIARIA_DE_TABELA', 'Tarifa Acordo com diária fixa: não há diária de tabela cadastrada para comparar (Tabela de preços). Sem ela, só o administrador grava este acordo.', 403); }
    else if (daily < tabela) checkDiscount(companyId, actor, Math.round(((tabela - daily) * 10000) / tabela) / 100, 'Tarifa Acordo', tabela - daily);
  }
  const start = isoDate(v.start_date);
  if (!start) throw fail('DATA_INVALIDA', 'Informe o início da vigência');
  const end = v.end_date ? isoDate(v.end_date) : null;
  if (v.end_date && !end) throw fail('DATA_INVALIDA', 'Fim da vigência inválido');
  if (end && end < start) throw fail('DATA_INVALIDA', 'O fim da vigência não pode ser antes do início');
  const f = { customer_id: customerId, category_id: categoryId, model_id: modelId, identifier, description: txt(v.description, 200), mode, daily_cents: daily, discount_pct: pct,
    stack_progressive: sim(v.stack_progressive) ? 1 : 0, start_date: start, end_date: end };
  const t = now();
  if (cur) db.prepare(`UPDATE rac_tariff_agreements SET ${Object.keys(f).map((k) => `${k} = @${k}`).join(', ')}, updated_at = @t WHERE id = @id`).run({ ...f, t, id: cur.id });
  else id = Number(db.prepare(`INSERT INTO rac_tariff_agreements (company_id, ${Object.keys(f).join(', ')}, created_by, created_at, updated_at) VALUES (@co, ${Object.keys(f).map((k) => `@${k}`).join(', ')}, @by, @t, @t)`)
    .run({ ...f, co: companyId, by: actor.user.id, t }).lastInsertRowid);
  audit(companyId, actor, cur ? 'rac.acordo_alterado' : 'rac.acordo_criado', 'rac_tariff_agreement', Number(id), { cliente: customerId, ...f });
  return agreementView(agreementRow(companyId, id));
}
export function deactivateAgreement(companyId, actor, id, reason) {
  humano(actor);
  requirePerm(actor, 'precos.acordos');
  const a = agreementRow(companyId, id);
  if (!a.active) return agreementView(a);
  exigirVer(companyId, actor, a.customer_id); // 197
  conferirCarteira(companyId, actor, a.customer_id, 'a Tarifa Acordo deste cliente'); // 196
  const why = txt(reason, 300);
  if (!why || why.length < 5) throw fail('JUSTIFICATIVA_OBRIGATORIA', 'Escreva o motivo (mín. 5 letras)');
  db.prepare('UPDATE rac_tariff_agreements SET active = 0, deactivated_reason = ?, deactivated_by = ?, deactivated_at = ?, updated_at = ? WHERE id = ?').run(why, actor.user.id, now(), now(), a.id);
  audit(companyId, actor, 'rac.acordo_desativado', 'rac_tariff_agreement', a.id, { motivo: why });
  return agreementView(agreementRow(companyId, a.id));
}
/**
 * 182 (decisão delegada de 22/12/2026, P-181a): DIÁRIA DE TABELA com que a diária fixa de um acordo é comparada.
 * Acordo de um modelo: a diária do modelo (ou a da categoria dele). Acordo de uma categoria ou de todas: a MAIOR
 * diária de tabela que o acordo alcança (categoria e modelos ativos), que é a comparação mais conservadora.
 * null = não há diária de tabela cadastrada para comparar.
 */
export function tableDailyFor(companyId, { modelId = null, categoryId = null } = {}) {
  if (modelId) {
    const m = db.prepare('SELECT m.daily_cents AS md, c.daily_cents AS cd FROM vehicle_models m LEFT JOIN vehicle_categories c ON c.id = m.category_id WHERE m.id = ? AND m.company_id = ?').get(modelId, companyId);
    return m?.md || m?.cd || null;
  }
  const args = categoryId ? [companyId, categoryId] : [companyId];
  const cat = db.prepare(`SELECT MAX(daily_cents) FROM vehicle_categories WHERE company_id = ? AND active = 1 ${categoryId ? 'AND id = ?' : ''}`).pluck().get(...args);
  const mod = db.prepare(`SELECT MAX(daily_cents) FROM vehicle_models WHERE company_id = ? AND active = 1 ${categoryId ? 'AND category_id = ?' : ''}`).pluck().get(...args);
  return Math.max(cat || 0, mod || 0) || null;
}
/** Acordo vigente do cliente para o modelo na data (modelo > categoria > todas; o de início mais recente). */
export function agreementFor(companyId, customerId, model, day) {
  if (!customerId || !model) return null;
  return db.prepare(`SELECT * FROM rac_tariff_agreements WHERE company_id = ? AND customer_id = ? AND active = 1 AND start_date <= ? AND (end_date IS NULL OR end_date >= ?)
      AND (model_id = ? OR (model_id IS NULL AND category_id = ?) OR (model_id IS NULL AND category_id IS NULL))
    ORDER BY CASE WHEN model_id IS NOT NULL THEN 0 WHEN category_id IS NOT NULL THEN 1 ELSE 2 END, start_date DESC, id DESC LIMIT 1`)
    .get(companyId, Number(customerId), day, day, model.id, model.category_id) || null;
}
quoteRateHooks.push((companyId, { input, model, category, startAt }) => {
  if (!input?.customer_id || !startAt) return null;
  const a = agreementFor(companyId, input.customer_id, model, dayOf(startAt));
  if (!a) return null;
  const balcao = model.daily_cents || category?.daily_cents || null;
  let daily = a.daily_cents;
  if (a.mode === 'percentual') {
    if (!balcao) return null; // sem diária de balcão cadastrada não há sobre o que aplicar o %
    daily = Math.round(balcao * (1 - a.discount_pct / 100));
  }
  return { dailyCents: daily, maxDiscountPct: a.stack_progressive ? 100 : 0,
    agreement: { id: a.id, identifier: a.identifier, mode: a.mode, discount_pct: a.discount_pct, daily_cents: daily, balcao_daily_cents: balcao, stack_progressive: !!a.stack_progressive } };
});

// ===================================================================== pessoas e papéis
const reservationRow = (companyId, id) => { const r = db.prepare('SELECT * FROM reservation_requests WHERE id = ? AND company_id = ?').get(Number(id), companyId); if (!r) throw fail('NAO_ENCONTRADO', 'Pedido de reserva não encontrado', 404); return r; };
const hasActiveContract = (rid) => !!db.prepare("SELECT 1 FROM contracts WHERE reservation_id = ? AND status != 'cancelado'").get(rid);
export function listParties(companyId, reservationId, actor = null) {
  // 225 (P-210d): com autor (chamada que vem de rota), confere por dentro — só pessoa com a permissão de ver reservas recebe nome, CPF, telefone e e-mail
  // das pessoas do pedido. A rota já exigia; a chamada interna (sem autor) continua como antes.
  if (actor) { humano(actor); requirePerm(actor, 'reservas.ver'); }
  const row = reservationRow(companyId, reservationId);
  // 181: funcionário restrito às suas unidades não vê (nome, CPF, telefone, e-mail) as pessoas de reserva de outra unidade
  if (actor && !reservationVisible(companyId, scopeOf(actor, companyId), row.id)) throw fail('NAO_ENCONTRADO', 'Pedido de reserva não encontrado', 404);
  return db.prepare('SELECT * FROM rac_parties WHERE company_id = ? AND reservation_id = ? AND active = 1 ORDER BY id').all(companyId, Number(reservationId))
    .map((p) => ({ ...p, role_label: ROLES[p.role] || p.role }));
}
export function saveParty(companyId, actor, reservationId, id, b = {}) {
  humano(actor);
  requirePerm(actor, 'reservas.criar');
  const r = reservationRow(companyId, reservationId);
  if (!reservationVisible(companyId, scopeOf(actor, companyId), r.id)) throw fail('NAO_ENCONTRADO', 'Pedido de reserva não encontrado', 404); // 181: escopo de unidade
  if (hasActiveContract(r.id)) throw fail('CONTRATO_EMITIDO', 'Já há contrato emitido para esta reserva: cancele-o para mudar as pessoas (o texto do contrato fica congelado)', 409);
  const cur = id ? db.prepare('SELECT * FROM rac_parties WHERE id = ? AND reservation_id = ? AND company_id = ?').get(Number(id), r.id, companyId) : null;
  if (id && !cur) throw fail('NAO_ENCONTRADO', 'Pessoa não encontrada', 404);
  const t = now();
  if (b.active !== undefined && !sim(b.active)) {
    if (!cur) throw fail('NAO_ENCONTRADO', 'Pessoa não encontrada', 404);
    db.prepare('UPDATE rac_parties SET active = 0, updated_at = ? WHERE id = ?').run(t, cur.id);
    audit(companyId, actor, 'rac.parte_removida', 'reservation', r.id, { parte: cur.id, papel: cur.role });
    return listParties(companyId, r.id);
  }
  const role = Object.hasOwn(ROLES, b.role) ? b.role : null;
  if (!role) throw fail('VALOR_INVALIDO', 'Escolha o papel');
  let f;
  if (Number(b.customer_id) > 0) {
    const c = getCustomer(companyId, b.customer_id);
    recusarOutraCarteira(companyId, actor, c, 'incluir este cliente como parte da reserva'); // 197
    f = { role, customer_id: c.id, name: c.name, doc: c.doc, phone: c.phone, email: c.email, nationality: c.nationality ?? null };
  } else {
    const name = txt(b.name, 160);
    if (!name) throw fail('NOME_OBRIGATORIO', 'Informe o nome (ou escolha um cliente cadastrado)');
    const doc = digits(b.doc) || null;
    if (doc && !isCpf(doc) && !isCnpj(doc)) throw fail('DOC_INVALIDO', 'CPF/CNPJ inválido');
    const phone = b.phone ? normPhone(b.phone) : null;
    if (b.phone && !phone) throw fail('TELEFONE_INVALIDO', 'Telefone inválido');
    const email = txt(b.email, 120)?.toLowerCase() || null;
    if (email && !isEmail(email)) throw fail('EMAIL_INVALIDO', 'E-mail inválido');
    f = { role, customer_id: null, name, doc, phone, email, nationality: txt(b.nationality, 60) };
  }
  if (['condutor_1', 'condutor_2', 'responsavel_financeiro'].includes(role)) {
    const dup = db.prepare('SELECT id FROM rac_parties WHERE reservation_id = ? AND role = ? AND active = 1 AND id != ?').get(r.id, role, cur?.id || 0);
    if (dup) throw fail('PAPEL_DUPLICADO', `Já há ${ROLES[role]} nesta reserva: tire o atual antes`);
  }
  if (cur) db.prepare(`UPDATE rac_parties SET ${Object.keys(f).map((k) => `${k} = @${k}`).join(', ')}, updated_at = @t WHERE id = @id`).run({ ...f, t, id: cur.id });
  else db.prepare(`INSERT INTO rac_parties (company_id, reservation_id, ${Object.keys(f).join(', ')}, created_by, created_at, updated_at) VALUES (@co, @rid, ${Object.keys(f).map((k) => `@${k}`).join(', ')}, @by, @t, @t)`)
    .run({ ...f, co: companyId, rid: r.id, by: actor.user.id, t });
  audit(companyId, actor, cur ? 'rac.parte_alterada' : 'rac.parte_incluida', 'reservation', r.id, { papel: role, nome: f.name });
  return listParties(companyId, r.id);
}
contractDataHooks.push((companyId, r) => {
  const partes = db.prepare('SELECT role, name, doc, phone, email, nationality, customer_id FROM rac_parties WHERE company_id = ? AND reservation_id = ? AND active = 1 ORDER BY id').all(companyId, r.id)
    .map((p) => ({ ...p, role_label: ROLES[p.role] || p.role }));
  return partes.length ? { partes } : {};
});

// ===================================================================== contrato de balcão
/**
 * Balcão sem reserva prévia: pedido (reserva implícita, origem atendente) → aprovação → contrato, tudo ou nada.
 * body = { customer_id, model_id, start_at, end_at, km_package, protection, fees, justification, override_reason, entity_id, parties: [...] }
 */
export function counterContract(companyId, actor, b = {}) {
  humano(actor);
  for (const p of ['reservas.criar', 'reservas.aprovar', 'contratos.emitir']) requirePerm(actor, p, 'O contrato de balcão exige quem crie, aprove a reserva e emita o contrato.');
  const c = getCustomer(companyId, b.customer_id);
  recusarOutraCarteira(companyId, actor, c, 'abrir contrato de balcão para ele'); // 197: pedido novo para cliente de outra carteira
  if (c.anonymized_at) throw fail('ANONIMIZADO', 'Cadastro anonimizado (LGPD)');
  const just = txt(b.justification, 500) || 'Contrato de balcão (sem reserva prévia)';
  return db.transaction(() => {
    const req = resv.createRequest(companyId, actor, {
      customer_id: c.id, customer_name: c.name, customer_phone: c.phone, customer_doc: c.doc, customer_email: c.email,
      model_id: b.model_id, start_at: b.start_at, end_at: b.end_at, days: b.days, km_package: b.km_package, protection: b.protection, fees: b.fees,
      notes: `Balcão: ${just}`.slice(0, 2000),
    });
    for (const p of Array.isArray(b.parties) ? b.parties.slice(0, 10) : []) saveParty(companyId, actor, req.id, null, p);
    resv.decide(companyId, actor, req.id, 'aprovar', just);
    const k = contracts.issueContract(companyId, actor, req.id, { override_reason: b.override_reason, entity_id: b.entity_id });
    audit(companyId, actor, 'rac.contrato_balcao', 'reservation', req.id, { contrato: k.id, numero: k.number });
    return { reservation_id: req.id, reservation_code: req.code, contract: k };
  })();
}

export function config(companyId, actor) {
  // 227 (P-210d): com autor, confere por dentro — só pessoa com a permissão de ver reservas recebe os limites de desconto
  // e os nomes de perfil (a rota já exigia). Sem autor: como antes.
  if (actor) { humano(actor); requirePerm(actor, 'reservas.ver'); }
  return { taxa_admin_pct: companyAdminFee(companyId), desconto_base_pct: DISCOUNT_BASE_PCT, descontos: listDiscountLimits(companyId), meu_desconto_max: discountLimit(companyId, actor), roles: ROLES, modes: AGREEMENT_MODES,
    perfis: db.prepare("SELECT DISTINCT perm_profile AS name FROM users WHERE company_id = ? AND perm_profile IS NOT NULL AND perm_profile != '' ORDER BY 1").all(companyId).map((x) => x.name) };
}

// ------------------------------------------------------------------ rotas (/api/rent/rac/...)
export function racRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.code === 'NAO_ENCONTRADO' ? 404 : (err.status || 400);
      if (status >= 500 || !err.code) console.error('RAC 169:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null, ...(err.pending ? { pending: err.pending } : {}) });
    }
  };
  const perm = (p) => (req, res, next) => { try { requirePerm(actor(req), p); next(); } catch (err) { res.status(403).json({ error: err.message, code: err.code }); } };
  const b = (req) => req.body || {};
  // 197 — restrição por carteira (leitura): taxa administrativa de cliente de outra carteira = 404, como cliente inexistente
  r.use('/rac/clientes/:id', auth, (req, res, next) => { try { exigirVer(cid(req), actor(req), req.params.id); next(); } catch (err) { res.status(404).json({ error: err.message, code: err.code }); } });
  r.get('/rac/config', auth, perm('reservas.ver'), wrap((req) => config(cid(req), actor(req))));
  r.put('/rac/config/taxa-administrativa', auth, wrap((req) => setAdminFee(cid(req), actor(req), b(req).pct)));
  r.put('/rac/config/desconto-maximo', auth, wrap((req) => ({ list: saveDiscountLimit(cid(req), actor(req), b(req)) })));
  r.put('/rac/clientes/:id/taxa-administrativa', auth, wrap((req) => setCustomerAdminFee(cid(req), actor(req), req.params.id, b(req).pct)));
  r.get('/rac/clientes/:id/taxa-administrativa', auth, perm('crm.ver'), wrap((req) => ({ admin_fee_pct: getCustomer(cid(req), req.params.id).admin_fee_pct ?? null, efetiva: adminFeePct(cid(req), req.params.id) })));
  r.get('/rac/meu-desconto', auth, wrap((req) => ({ max_pct: discountLimit(cid(req), actor(req)) })));
  r.get('/rac/acordos', auth, perm('crm.ver'), wrap((req) => ({ list: listAgreements(cid(req), { customer_id: req.query.customer_id || '', all: req.query.all === '1', carteira: carteiraDe(cid(req), actor(req)) }) })));
  r.post('/rac/acordos', auth, wrap((req) => saveAgreement(cid(req), actor(req), null, b(req))));
  r.put('/rac/acordos/:id', auth, wrap((req) => saveAgreement(cid(req), actor(req), req.params.id, b(req))));
  r.post('/rac/acordos/:id/desativar', auth, wrap((req) => deactivateAgreement(cid(req), actor(req), req.params.id, b(req).reason)));
  r.get('/rac/reservas/:id/partes', auth, perm('reservas.ver'), wrap((req) => ({ list: listParties(cid(req), req.params.id, actor(req)), roles: ROLES })));
  r.post('/rac/reservas/:id/partes', auth, wrap((req) => ({ list: saveParty(cid(req), actor(req), req.params.id, null, b(req)) })));
  r.put('/rac/reservas/:id/partes/:pid', auth, wrap((req) => ({ list: saveParty(cid(req), actor(req), req.params.id, req.params.pid, b(req)) })));
  r.post('/rac/balcao', auth, wrap((req) => counterContract(cid(req), actor(req), b(req))));
  return r;
}
