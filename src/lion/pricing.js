// ---------------------------------------------------------------------------
// LION PRICE — motor de precificação (cálculo puro, sem banco de dados).
//
// Toda cotação de todos os canais (painel, Lion, site) passa por aqui.
// Valores SEMPRE em centavos (inteiros) para não haver erro de arredondamento.
//
// Regras (ver docs/REGRAS-DE-PRECIFICACAO.md):
//  - Locação = diária × dias.
//  - Quilometragem = preço do pacote por dia × dias. Franquia = km/dia × dias.
//  - Km livre: só a partir de 3 dias; usa a tarifa do pacote de 1.000 km/dia.
//  - Desconto progressivo D(n) = min(2 × (n − 1), 62)% — SOMENTE sobre
//    (locação + quilometragem).
//  - Proteção = valor médio do veículo × taxa diária × dias — SEM desconto.
//  - Taxas e adicionais — SEM desconto.
// ---------------------------------------------------------------------------

export const KM_PACKAGES = {
  1: { label: '1 km por dia', perDay: 1 },
  100: { label: '100 km por dia', perDay: 100 },
  300: { label: '300 km por dia', perDay: 300 },
  1000: { label: '1.000 km por dia', perDay: 1000 },
  livre: { label: 'Quilometragem livre', perDay: null },
};
export const KM_LIVRE_MIN_DAYS = 3;
export const MAX_DISCOUNT_PCT = 62;
export const MAX_DAYS = 365;

export class PricingError extends Error {
  constructor(code, msg) { super(msg); this.code = code; this.status = 400; }
}

/** Desconto progressivo em % inteiro: 1 dia 0%, 2 dias 2%, ... até 62%. */
export function progressiveDiscountPct(days, maxPct = MAX_DISCOUNT_PCT) {
  const n = Number(days);
  if (!Number.isInteger(n) || n < 1) throw new PricingError('DIAS_INVALIDOS', 'Quantidade de diárias inválida');
  return Math.min(2 * (n - 1), Math.min(MAX_DISCOUNT_PCT, maxPct));
}

/** Arredonda meio para cima (valores positivos). */
const roundHalfUp = (x) => Math.floor(x + 0.5);

/** Conta diárias entre duas datas/horas (cada 24h ou fração = 1 diária; mínimo 1). */
export function countDays(startMs, endMs) {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) throw new PricingError('PERIODO_INVALIDO', 'A devolução precisa ser depois da retirada');
  return Math.max(1, Math.ceil((endMs - startMs) / 86400000));
}

const int = (v) => (Number.isInteger(v) ? v : NaN);

/**
 * Calcula uma cotação.
 * @param {object} p
 * @param {number} p.days                 diárias (inteiro ≥ 1)
 * @param {number} p.dailyCents           diária do veículo
 * @param {string|number} p.kmPackage     1 | 100 | 300 | 1000 | 'livre'
 * @param {object} p.kmPrices             { '1': c, '100': c, '300': c, '1000': c } preço POR DIA de cada pacote
 * @param {number} [p.marketValueCents]   valor médio de mercado do veículo (base da proteção)
 * @param {object|null} [p.protection]    { code, name, ratePpm }  (ppm = partes por milhão ao dia; 0,10% = 1000)
 * @param {Array}  [p.fees]               [{ code, name, cents, perDay, qty }]
 * @param {number} [p.extraKmCents]       preço do km excedente (só informativo)
 * @param {number} [p.maxDiscountPct]     teto de desconto da empresa (≤ 62)
 */
export function calculateQuote(p) {
  const days = Number(p.days);
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw new PricingError('DIAS_INVALIDOS', `Informe de 1 a ${MAX_DAYS} diárias`);
  const daily = int(p.dailyCents);
  if (!(daily > 0)) throw new PricingError('DIARIA_NAO_CONFIGURADA', 'Este veículo está sem valor de diária cadastrado');

  const pkgKey = String(p.kmPackage);
  const pkg = KM_PACKAGES[pkgKey];
  if (!pkg) throw new PricingError('PACOTE_KM_INVALIDO', 'Pacote de quilometragem inválido');
  if (pkgKey === 'livre' && days < KM_LIVRE_MIN_DAYS) {
    throw new PricingError('KM_LIVRE_MINIMO', `Quilometragem livre só para locações a partir de ${KM_LIVRE_MIN_DAYS} diárias`);
  }
  // Km livre usa a tarifa do pacote de 1.000 km/dia como referência
  const priceKey = pkgKey === 'livre' ? '1000' : pkgKey;
  const kmPerDayCents = int(p.kmPrices?.[priceKey]);
  if (!(kmPerDayCents >= 0)) {
    throw new PricingError('PACOTE_KM_NAO_CONFIGURADO', `Preço do pacote "${KM_PACKAGES[priceKey].label}" não cadastrado para este veículo`);
  }

  const rentalCents = daily * days;
  const kmCents = kmPerDayCents * days;
  const discountPct = progressiveDiscountPct(days, p.maxDiscountPct ?? MAX_DISCOUNT_PCT);
  const discountBase = rentalCents + kmCents;                       // ÚNICA base do desconto
  const discountCents = roundHalfUp((discountBase * discountPct) / 100);

  let protection = null;
  if (p.protection) {
    const market = int(p.marketValueCents);
    if (!(market > 0)) throw new PricingError('VALOR_MERCADO_AUSENTE', 'Cadastre o valor médio de mercado do veículo para calcular a proteção');
    const ppm = int(p.protection.ratePpm);
    if (!(ppm > 0)) throw new PricingError('PROTECAO_SEM_TAXA', 'Proteção sem taxa cadastrada');
    protection = {
      code: p.protection.code, name: p.protection.name, ratePpm: ppm,
      ratePctPerDay: ppm / 10000,                                      // 1000 ppm = 0,10%
      cents: roundHalfUp((market * ppm * days) / 1e6),                // sem desconto
    };
  }

  const fees = (p.fees || []).map((f) => {
    const cents = int(f.cents); const qty = Number.isInteger(f.qty) && f.qty > 0 ? f.qty : 1;
    if (!(cents >= 0)) throw new PricingError('TAXA_INVALIDA', `Valor inválido na taxa "${f.name}"`);
    return { code: f.code, name: f.name, perDay: !!f.perDay, qty, unitCents: cents, cents: cents * qty * (f.perDay ? days : 1) }; // sem desconto
  });
  const feesCents = fees.reduce((s, f) => s + f.cents, 0);

  const total = discountBase - discountCents + (protection?.cents || 0) + feesCents;
  return {
    days,
    km: {
      package: pkgKey, label: pkg.label, perDayCents: kmPerDayCents, cents: kmCents,
      franchiseKm: pkg.perDay == null ? null : pkg.perDay * days, // null = livre
      referencePackage: pkgKey === 'livre' ? '1000' : null,
      extraKmCents: int(p.extraKmCents) >= 0 ? p.extraKmCents : null,
    },
    rental: { dailyCents: daily, cents: rentalCents },
    discount: { pct: discountPct, baseCents: discountBase, cents: discountCents },
    subtotalCents: discountBase - discountCents,   // locação + km já com desconto
    protection,
    fees,
    feesCents,
    totalCents: total,
  };
}

export const brl = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
