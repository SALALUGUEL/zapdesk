import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { companySetting } from '../core/tenancy.js';
import { calculateQuote, countDays, KM_PACKAGES, PricingError, MAX_DISCOUNT_PCT, MAX_DAYS, seasonDayPcts } from './pricing.js';
import { calendarioDaCotacao } from '../tarifa-calendario-183.js'; // 183: acréscimo de calendário (fim de semana, feriado, data comemorativa)

// ---------------------------------------------------------------------------
// Catálogo comercial por empresa: categorias, veículos (modelos), preços dos
// pacotes de km, proteções Bronze/Prata/Ouro e taxas adicionais.
// ---------------------------------------------------------------------------

export const DEFAULT_CATEGORIES = [
  ['popular', 'Popular', 5], ['sedan_medio', 'Sedan médio', 5], ['sedan_executivo', 'Sedan executivo', 5],
  ['camionete_4x4', 'Camionete 4x4', 5], ['minivan', 'Minivan', 7], ['van_16', 'Van de 16 lugares', 16],
  ['van_21', 'Van de 21 lugares', 21], ['onibus', 'Ônibus de 22 a 55 lugares', 55],
];
// Taxa diária de referência em ppm do valor do veículo (1000 ppm = 0,10% ao dia)
export const DEFAULT_PROTECTIONS = [['bronze', 'Bronze', 1000], ['prata', 'Prata', 1150], ['ouro', 'Ouro', 1300]];
const DEFAULT_FEES = [
  ['taxa_adm', 'Taxa administrativa', 0, 0], ['entrega', 'Entrega do veículo', 0, 0], ['retirada', 'Retirada do veículo', 0, 0],
  ['motorista', 'Motorista (por dia)', 0, 1], ['cadeirinha', 'Cadeirinha infantil (por dia)', 0, 1],
];

migration('002_lion_catalog', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS vehicle_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    code TEXT NOT NULL, name TEXT NOT NULL,
    passengers INTEGER, position INTEGER NOT NULL DEFAULT 0,
    daily_cents INTEGER,                 -- diária padrão da categoria (o veículo pode ter a sua)
    extra_km_cents INTEGER,              -- km excedente
    active INTEGER NOT NULL DEFAULT 1,
    UNIQUE (company_id, code)
  );
  CREATE TABLE IF NOT EXISTS vehicle_models (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    category_id INTEGER NOT NULL REFERENCES vehicle_categories(id),
    brand TEXT NOT NULL, model TEXT NOT NULL, year INTEGER, version TEXT,
    passengers INTEGER, features TEXT, photo TEXT,
    market_value_cents INTEGER,          -- valor médio de mercado (base da proteção)
    acquisition_cents INTEGER, monthly_cost_cents INTEGER,
    daily_cents INTEGER, weekly_cents INTEGER, monthly_cents INTEGER,
    units INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_models_company ON vehicle_models(company_id, category_id);
  -- Preço POR DIA de cada pacote de km. model_id = 0: vale para a categoria toda.
  CREATE TABLE IF NOT EXISTS km_prices (
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    category_id INTEGER NOT NULL,
    model_id INTEGER NOT NULL DEFAULT 0,
    package TEXT NOT NULL CHECK (package IN ('1','100','300','1000')),
    price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
    PRIMARY KEY (company_id, category_id, model_id, package)
  );
  CREATE TABLE IF NOT EXISTS protection_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    code TEXT NOT NULL, name TEXT NOT NULL,
    rate_ppm INTEGER NOT NULL,
    coverages TEXT, deductible TEXT, exclusions TEXT, conditions TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    UNIQUE (company_id, code)
  );
  CREATE TABLE IF NOT EXISTS fee_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    code TEXT NOT NULL, name TEXT NOT NULL,
    cents INTEGER NOT NULL DEFAULT 0, per_day INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    UNIQUE (company_id, code)
  );`);
  seedCompany(1, d);
});

/** Cria o catálogo inicial (sem preços inventados) para uma empresa. */
export function seedCompany(companyId, d = db) {
  DEFAULT_CATEGORIES.forEach(([code, name, pax], i) => d.prepare('INSERT OR IGNORE INTO vehicle_categories (company_id, code, name, passengers, position) VALUES (?, ?, ?, ?, ?)').run(companyId, code, name, pax, i + 1));
  DEFAULT_PROTECTIONS.forEach(([code, name, ppm]) => d.prepare('INSERT OR IGNORE INTO protection_plans (company_id, code, name, rate_ppm) VALUES (?, ?, ?, ?)').run(companyId, code, name, ppm));
  DEFAULT_FEES.forEach(([code, name, cents, perDay]) => d.prepare('INSERT OR IGNORE INTO fee_types (company_id, code, name, cents, per_day, active) VALUES (?, ?, ?, ?, ?, 0)').run(companyId, code, name, cents, perDay));
}

// ---------- leitura ----------
export function getCatalog(companyId) {
  const categories = db.prepare('SELECT * FROM vehicle_categories WHERE company_id = ? ORDER BY position, name').all(companyId);
  // 148: photo_url = foto enviada (servida pelo servidor) ou o endereço antigo; o nome do arquivo cifrado não sai
  const models = db.prepare('SELECT * FROM vehicle_models WHERE company_id = ? ORDER BY active DESC, brand, model, year DESC').all(companyId)
    .map(({ photo_file, photo_by, ...m }) => ({ ...m, photo_url: modelPhotoUrl({ ...m, photo_file }) }));
  const kmPrices = db.prepare('SELECT category_id, model_id, package, price_cents FROM km_prices WHERE company_id = ?').all(companyId);
  const protections = db.prepare('SELECT * FROM protection_plans WHERE company_id = ? ORDER BY rate_ppm').all(companyId);
  const fees = db.prepare('SELECT * FROM fee_types WHERE company_id = ? ORDER BY name').all(companyId);
  return { categories, models, kmPrices, protections, fees, settings: pricingSettings(companyId), packages: KM_PACKAGES };
}

export function pricingSettings(companyId) {
  return {
    proposal_validity_hours: Number(companySetting(companyId, 'proposal_validity_hours', 48)),
    protection_min_ppm: Number(companySetting(companyId, 'protection_min_ppm', 1000)),
    protection_max_ppm: Number(companySetting(companyId, 'protection_max_ppm', 1300)),
    max_discount_pct: Math.min(MAX_DISCOUNT_PCT, Number(companySetting(companyId, 'max_discount_pct', MAX_DISCOUNT_PCT))),
  };
}

/** Preços de km de um veículo: o do veículo se existir; senão, o da categoria. */
export function kmPricesFor(companyId, model) {
  const rows = db.prepare('SELECT model_id, package, price_cents FROM km_prices WHERE company_id = ? AND category_id = ? AND model_id IN (0, ?)').all(companyId, model.category_id, model.id);
  const out = {};
  for (const r of rows.filter((x) => x.model_id === 0)) out[r.package] = r.price_cents;
  for (const r of rows.filter((x) => x.model_id === model.id)) out[r.package] = r.price_cents;
  return out;
}

/**
 * 110: % de temporada de cada diária (opção rent_temporada_cotacao, desligada por padrão). Precisa da data de retirada;
 * diária i = data (horário de Cuiabá) da retirada + i dias. Sem opção, sem data ou sem temporada que bata → undefined.
 */
function seasonFor(companyId, categoryId, startAt, days) {
  if (companySetting(companyId, 'rent_temporada_cotacao', '0') !== '1') return undefined;
  const s = seasonDaysFor(companyId, categoryId, startAt, days);
  return s && s.dayPcts.some((x) => x) ? s : undefined;
}

/**
 * 110/115: % de temporada de cada diária a partir de `startAt` (diária i = data em Cuiabá de startAt + i dias), pelas
 * temporadas ATIVAS cadastradas agora. Não olha a opção (quem chama decide). Sem tabela/temporada/data → undefined.
 * Usada também pela prorrogação/troca/devolução antecipada (src/rent/locacoes.js frozenTotal) para as diárias novas.
 */
export function seasonDaysFor(companyId, categoryId, startAt, days) {
  if (!startAt || !Number.isInteger(days) || days < 1 || days > MAX_DAYS) return undefined;
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'price_seasons'").get()) return undefined;
  const seasons = db.prepare('SELECT id, category_id, name, start_date, end_date, recurring, pct, active FROM price_seasons WHERE company_id = ? AND active = 1').all(companyId);
  if (!seasons.length) return undefined;
  const dates = Array.from({ length: days }, (_, i) => new Date((startAt + i * 86400 - 4 * 3600) * 1000).toISOString().slice(0, 10));
  return seasonDayPcts(seasons, dates, categoryId);
}

/**
 * 169 (src/rent/rac-locavia.js): tarifa combinada com o cliente (Tarifas Acordo), com prioridade sobre a diária de balcão.
 * fn(companyId, { input, model, category, days, startAt }) → null (sem acordo) ou { dailyCents, maxDiscountPct, agreement }.
 */
export const quoteRateHooks = [];
/**
 * 187 (src/locavia-187-tarifas.js): tarifas de balcão nomeadas. fn(companyId, { input, model, category, days, startAt }) → null (a tarifa
 * não tem preço para este veículo: vale a tabela padrão) ou { dailyCents, kmLivre, tariff }. Só é chamada com input.tariff_id.
 */
export const counterTariffHooks = [];
/**
 * Monta a cotação a partir do que está CADASTRADO (nunca de valores vindos do navegador).
 * input = { model_id, start_at, end_at | days, km_package, protection, fees: [{code, qty}] }
 */
export function quoteFromCatalog(companyId, input) {
  const model = db.prepare('SELECT * FROM vehicle_models WHERE id = ? AND company_id = ?').get(Number(input.model_id), companyId);
  if (!model) throw new PricingError('VEICULO_NAO_ENCONTRADO', 'Veículo não encontrado');
  if (!model.active) throw new PricingError('VEICULO_INATIVO', 'Veículo inativo');
  const category = db.prepare('SELECT * FROM vehicle_categories WHERE id = ? AND company_id = ?').get(model.category_id, companyId);
  let days = Number(input.days);
  let startAt = Number(input.start_at) || null; let endAt = Number(input.end_at) || null;
  if (startAt && endAt) days = countDays(startAt * 1000, endAt * 1000);
  const settings = pricingSettings(companyId);

  let protection = null;
  if (input.protection) {
    const pl = db.prepare('SELECT * FROM protection_plans WHERE company_id = ? AND code = ? AND active = 1').get(companyId, String(input.protection));
    if (!pl) throw new PricingError('PROTECAO_INVALIDA', 'Proteção não disponível');
    protection = { code: pl.code, name: pl.name, ratePpm: pl.rate_ppm };
  }
  const fees = [];
  for (const f of input.fees || []) {
    const ft = db.prepare('SELECT * FROM fee_types WHERE company_id = ? AND code = ? AND active = 1').get(companyId, String(f.code));
    if (!ft) throw new PricingError('TAXA_INVALIDA', `Adicional não disponível: ${f.code}`);
    fees.push({ code: ft.code, name: ft.name, cents: ft.cents, perDay: !!ft.per_day, qty: Math.max(1, Math.min(99, Number(f.qty) || 1)) });
  }
  let acordo = null; // 169: Tarifas Acordo (sem acordo ativo para o cliente = cálculo de sempre)
  for (const fn of quoteRateHooks) { acordo = fn(companyId, { input, model, category, days, startAt }) || acordo; }
  // 187: tarifa de balcão nomeada, escolhida por uma pessoa (input.tariff_id). A Tarifa Acordo tem precedência; sem tarifa escolhida = cálculo de sempre
  let tarifa = null;
  if (!acordo && input.tariff_id) for (const fn of counterTariffHooks) { tarifa = fn(companyId, { input, model, category, days, startAt }) || tarifa; }
  const q = calculateQuote({
    days,
    dailyCents: acordo ? acordo.dailyCents : (tarifa?.dailyCents ?? (model.daily_cents || category?.daily_cents)),
    kmPackage: tarifa?.kmLivre ? 'livre' : input.km_package, // 187: tarifa com km livre incluído na diária (quilometragem a R$ 0)
    kmPrices: tarifa?.kmLivre ? { ...kmPricesFor(companyId, model), 1000: 0 } : kmPricesFor(companyId, model),
    ...(tarifa?.kmLivre ? { kmIncluded: true } : {}),
    marketValueCents: model.market_value_cents,
    protection, fees,
    extraKmCents: category?.extra_km_cents,
    maxDiscountPct: acordo ? Math.min(settings.max_discount_pct, acordo.maxDiscountPct) : settings.max_discount_pct,
    // 102 SAL RENT: tarifa semanal/mensal só com a opção ligada pela empresa (padrão: desligada = cálculo de sempre)
    periodRates: !acordo && !tarifa && companySetting(companyId, 'rent_tarifa_periodo', '0') === '1' ? { weeklyCents: model.weekly_cents, monthlyCents: model.monthly_cents } : undefined,
    // 110: temporadas/feriados da Precificação só com a opção ligada (padrão: desligada = cálculo e hash de sempre)
    season: acordo ? undefined : seasonFor(companyId, model.category_id, startAt, days),
    // 183: regra de calendário da empresa (desligada ou sem diária com acréscimo = undefined = cálculo de sempre); nunca com Tarifa Acordo
    calendar: acordo ? undefined : calendarioDaCotacao(companyId, startAt, days),
  });
  return {
    ...q,
    ...(acordo ? { agreement: acordo.agreement } : {}), // 169: só existe quando a Tarifa Acordo foi aplicada
    ...(tarifa ? { tariff: tarifa.tariff } : {}), // 187: só existe quando uma tarifa de balcão nomeada foi aplicada
    vehicle: { model_id: model.id, category_id: model.category_id, category: category?.name, brand: model.brand, model: model.model, year: model.year, version: model.version, photo: modelPhotoUrl(model), passengers: model.passengers || category?.passengers },
    period: { start_at: startAt, end_at: endAt },
    validity_hours: settings.proposal_validity_hours,
  };
}

// ---------- gravação (somente quem tem precos.gerenciar) ----------
const cents = (v, field, { allowNull = true } = {}) => {
  if (v === '' || v == null) { if (allowNull) return null; throw new PricingError('VALOR_OBRIGATORIO', `Informe ${field}`); }
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 0 || n > 1e11) throw new PricingError('VALOR_INVALIDO', `Valor inválido em ${field}`);
  return n;
};
/** 148: foto do modelo para a tela — a enviada como arquivo (src/lion/modelo-foto.js) ou, sem ela, o endereço antigo. */
export const modelPhotoUrl = (m) => (m?.photo_file ? `/api/lion/models/${m.id}/foto?v=${m.photo_at || 0}` : (m?.photo || null));
const txt = (v, max = 200) => (v == null ? null : String(v).trim().slice(0, max) || null);
/** 148: endereço antigo da foto do modelo — só https:// (http:// e outros esquemas a tela nem mostraria). */
const photoAddress = (v) => {
  const s = txt(v, 300);
  if (s && !/^https:\/\/[^\s"'<>]+$/i.test(s)) throw new PricingError('VALOR_INVALIDO', 'O endereço da foto precisa começar com https:// (ou envie a foto como arquivo)');
  return s;
};

/** Campos que não vierem na requisição ficam como estão (não zera diária, não reativa o que estava inativo). */
const definidos = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v !== undefined));

export function saveCategory(companyId, id, body) {
  const row = db.prepare('SELECT * FROM vehicle_categories WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!row) throw new PricingError('NAO_ENCONTRADO', 'Categoria não encontrada');
  const b = { ...row, ...definidos(body) };
  db.prepare('UPDATE vehicle_categories SET name = COALESCE(?, name), daily_cents = ?, extra_km_cents = ?, passengers = ?, active = ? WHERE id = ?')
    .run(txt(b.name, 80), cents(b.daily_cents, 'diária'), cents(b.extra_km_cents, 'km excedente'), b.passengers ? Number(b.passengers) : null, b.active === false || b.active === 0 ? 0 : 1, row.id);
}

export function saveModel(companyId, id, body) {
  const cur = id ? db.prepare('SELECT * FROM vehicle_models WHERE id = ? AND company_id = ?').get(Number(id), companyId) : null;
  if (id && !cur) throw new PricingError('NAO_ENCONTRADO', 'Veículo não encontrado');
  const b = cur ? { ...cur, ...definidos(body) } : (body || {}); // campos não enviados ficam como estão
  const cat = db.prepare('SELECT id FROM vehicle_categories WHERE id = ? AND company_id = ?').get(Number(b.category_id), companyId);
  if (!cat) throw new PricingError('CATEGORIA_INVALIDA', 'Escolha a categoria');
  if (!txt(b.brand) || !txt(b.model)) throw new PricingError('VALOR_OBRIGATORIO', 'Informe marca e modelo');
  const year = b.year ? Number(b.year) : null;
  if (year && (year < 1980 || year > 2100)) throw new PricingError('VALOR_INVALIDO', 'Ano inválido');
  const f = {
    category_id: cat.id, brand: txt(b.brand, 60), model: txt(b.model, 80), year, version: txt(b.version, 80),
    passengers: b.passengers ? Number(b.passengers) : null, features: txt(b.features, 1000), photo: photoAddress(b.photo),
    market_value_cents: cents(b.market_value_cents, 'valor de mercado'), acquisition_cents: cents(b.acquisition_cents, 'valor de aquisição'),
    monthly_cost_cents: cents(b.monthly_cost_cents, 'custo mensal'), daily_cents: cents(b.daily_cents, 'diária'),
    weekly_cents: cents(b.weekly_cents, 'tarifa semanal'), monthly_cents: cents(b.monthly_cents, 'tarifa mensal'),
    units: Math.max(0, Math.min(999, Number(b.units ?? 1) || 0)), active: b.active === false || b.active === 0 ? 0 : 1,
  };
  const now = Math.floor(Date.now() / 1000);
  if (id) {
    const row = db.prepare('SELECT id FROM vehicle_models WHERE id = ? AND company_id = ?').get(Number(id), companyId);
    if (!row) throw new PricingError('NAO_ENCONTRADO', 'Veículo não encontrado');
    db.prepare(`UPDATE vehicle_models SET ${Object.keys(f).map((k) => `${k} = @${k}`).join(', ')}, updated_at = @now WHERE id = @id`).run({ ...f, now, id: row.id });
    return row.id;
  }
  return Number(db.prepare(`INSERT INTO vehicle_models (company_id, ${Object.keys(f).join(', ')}, created_at, updated_at)
    VALUES (@company_id, ${Object.keys(f).map((k) => `@${k}`).join(', ')}, @now, @now)`).run({ ...f, company_id: companyId, now }).lastInsertRowid);
}

/** prices = { '1': cents|null, '100': ..., '300': ..., '1000': ... }; null apaga (usa o da categoria). */
export function saveKmPrices(companyId, categoryId, modelId, prices) {
  const cat = db.prepare('SELECT id FROM vehicle_categories WHERE id = ? AND company_id = ?').get(Number(categoryId), companyId);
  if (!cat) throw new PricingError('CATEGORIA_INVALIDA', 'Categoria não encontrada');
  const mid = Number(modelId) || 0;
  if (mid && !db.prepare('SELECT 1 FROM vehicle_models WHERE id = ? AND company_id = ? AND category_id = ?').get(mid, companyId, cat.id)) throw new PricingError('NAO_ENCONTRADO', 'Veículo não encontrado');
  db.transaction(() => {
    for (const pkg of ['1', '100', '300', '1000']) {
      if (!(pkg in (prices || {}))) continue;
      const v = cents(prices[pkg], `pacote ${pkg} km`);
      if (v == null) db.prepare('DELETE FROM km_prices WHERE company_id = ? AND category_id = ? AND model_id = ? AND package = ?').run(companyId, cat.id, mid, pkg);
      else db.prepare(`INSERT INTO km_prices (company_id, category_id, model_id, package, price_cents) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(company_id, category_id, model_id, package) DO UPDATE SET price_cents = excluded.price_cents`).run(companyId, cat.id, mid, pkg, v);
    }
  })();
}

export function saveProtection(companyId, code, body) {
  const pl = db.prepare('SELECT * FROM protection_plans WHERE company_id = ? AND code = ?').get(companyId, String(code));
  if (!pl) throw new PricingError('NAO_ENCONTRADO', 'Proteção não encontrada');
  const b = { ...pl, ...definidos(body) }; // campos não enviados ficam como estão (inclusive ativo/inativo)
  const s = pricingSettings(companyId);
  const ppm = Math.round(Number(b.rate_ppm));
  if (!Number.isFinite(ppm) || ppm < s.protection_min_ppm || ppm > s.protection_max_ppm) {
    throw new PricingError('TAXA_FORA_DA_FAIXA', `A taxa precisa ficar entre ${(s.protection_min_ppm / 10000).toFixed(3)}% e ${(s.protection_max_ppm / 10000).toFixed(3)}% ao dia`);
  }
  db.prepare('UPDATE protection_plans SET name = COALESCE(?, name), rate_ppm = ?, coverages = ?, deductible = ?, exclusions = ?, conditions = ?, active = ? WHERE id = ?')
    .run(txt(b.name, 40), ppm, txt(b.coverages, 4000), txt(b.deductible, 1000), txt(b.exclusions, 4000), txt(b.conditions, 4000), b.active === false || b.active === 0 ? 0 : 1, pl.id);
}

export function saveFee(companyId, code, b) {
  const ft = db.prepare('SELECT * FROM fee_types WHERE company_id = ? AND code = ?').get(companyId, String(code));
  const name = txt(b.name, 80);
  if (!ft) {
    const c = String(code || '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 30);
    if (!c || !name) throw new PricingError('VALOR_OBRIGATORIO', 'Informe o nome do adicional');
    db.prepare('INSERT INTO fee_types (company_id, code, name, cents, per_day, active) VALUES (?, ?, ?, ?, ?, ?)')
      .run(companyId, c, name, cents(b.cents, 'valor', { allowNull: false }), b.per_day ? 1 : 0, b.active === false ? 0 : 1);
    return;
  }
  db.prepare('UPDATE fee_types SET name = COALESCE(?, name), cents = ?, per_day = ?, active = ? WHERE id = ?')
    .run(name, cents(b.cents, 'valor', { allowNull: false }), b.per_day ? 1 : 0, b.active === false || b.active === 0 ? 0 : 1, ft.id);
}
