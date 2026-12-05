// Testes do motor de preços (cálculo puro). Rodar: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateQuote, progressiveDiscountPct, countDays } from '../src/lion/pricing.js';

const base = {
  dailyCents: 20000,                                   // R$ 200,00
  kmPrices: { 1: 0, 100: 3000, 300: 6000, 1000: 10000 }, // por dia
  marketValueCents: 10000000,                          // R$ 100.000,00
};

test('1. desconto de 1 dia = 0%', () => {
  const q = calculateQuote({ ...base, days: 1, kmPackage: 100 });
  assert.equal(q.discount.pct, 0);
  assert.equal(q.discount.cents, 0);
  assert.equal(q.totalCents, 20000 + 3000);
});

test('2. desconto de 2 dias = 2%', () => {
  const q = calculateQuote({ ...base, days: 2, kmPackage: 100 });
  assert.equal(q.discount.pct, 2);
  assert.equal(q.discount.baseCents, 2 * 20000 + 2 * 3000);
  assert.equal(q.discount.cents, 920);                 // 2% de 46.000
  assert.equal(q.totalCents, 46000 - 920);
});

test('3. desconto de 3 dias = 4%, 4 dias = 6%, 5 dias = 8%', () => {
  assert.equal(progressiveDiscountPct(3), 4);
  assert.equal(progressiveDiscountPct(4), 6);
  assert.equal(progressiveDiscountPct(5), 8);
  const q = calculateQuote({ ...base, days: 3, kmPackage: 300 });
  assert.equal(q.discount.pct, 4);
  assert.equal(q.discount.cents, Math.round((3 * 20000 + 3 * 6000) * 0.04));
});

test('4. limite máximo de 62% (32 dias em diante)', () => {
  assert.equal(progressiveDiscountPct(31), 60);
  assert.equal(progressiveDiscountPct(32), 62);
  assert.equal(progressiveDiscountPct(33), 62);
  assert.equal(progressiveDiscountPct(365), 62);
  assert.equal(calculateQuote({ ...base, days: 90, kmPackage: 100 }).discount.pct, 62);
  // teto da empresa menor que 62
  assert.equal(progressiveDiscountPct(40, 30), 30);
  assert.equal(progressiveDiscountPct(40, 99), 62);
});

test('5. franquia de km acumulada pelas diárias (300 km × 5 dias = 1.500 km)', () => {
  const q = calculateQuote({ ...base, days: 5, kmPackage: 300 });
  assert.equal(q.km.franchiseKm, 1500);
  assert.equal(q.km.cents, 5 * 6000);
  assert.equal(calculateQuote({ ...base, days: 2, kmPackage: 1 }).km.franchiseKm, 2);
  assert.equal(calculateQuote({ ...base, days: 4, kmPackage: 1000 }).km.franchiseKm, 4000);
});

test('6. km livre só a partir de 3 dias e com tarifa do pacote de 1.000 km', () => {
  assert.throws(() => calculateQuote({ ...base, days: 1, kmPackage: 'livre' }), { code: 'KM_LIVRE_MINIMO' });
  assert.throws(() => calculateQuote({ ...base, days: 2, kmPackage: 'livre' }), { code: 'KM_LIVRE_MINIMO' });
  const q = calculateQuote({ ...base, days: 3, kmPackage: 'livre' });
  assert.equal(q.km.franchiseKm, null);
  assert.equal(q.km.perDayCents, base.kmPrices[1000]);
  assert.equal(q.km.referencePackage, '1000');
  const ref = calculateQuote({ ...base, days: 3, kmPackage: 1000 });
  assert.equal(q.totalCents, ref.totalCents);
});

test('7. proteção NÃO recebe desconto (valor × taxa × dias)', () => {
  const prata = { code: 'prata', name: 'Prata', ratePpm: 1150 }; // 0,115% ao dia
  const q = calculateQuote({ ...base, days: 10, kmPackage: 100, protection: prata });
  assert.equal(q.protection.cents, 10000000 * 0.00115 * 10);    // R$ 1.150,00, sem desconto
  assert.equal(q.discount.pct, 18);
  assert.equal(q.discount.baseCents, 10 * 20000 + 10 * 3000);   // proteção fora da base
  const sem = calculateQuote({ ...base, days: 10, kmPackage: 100 });
  assert.equal(q.discount.cents, sem.discount.cents);
  assert.equal(q.totalCents - sem.totalCents, q.protection.cents);
  // Bronze 0,10% e Ouro 0,13%
  assert.equal(calculateQuote({ ...base, days: 1, kmPackage: 1, protection: { code: 'bronze', name: 'Bronze', ratePpm: 1000 } }).protection.cents, 10000);
  assert.equal(calculateQuote({ ...base, days: 1, kmPackage: 1, protection: { code: 'ouro', name: 'Ouro', ratePpm: 1300 } }).protection.cents, 13000);
});

test('8. taxas adicionais separadas e sem desconto', () => {
  const fees = [
    { code: 'taxa_adm', name: 'Taxa administrativa', cents: 5000, perDay: false },
    { code: 'entrega', name: 'Entrega', cents: 8000, perDay: false },
    { code: 'motorista', name: 'Motorista', cents: 25000, perDay: true },
  ];
  const q = calculateQuote({ ...base, days: 5, kmPackage: 100, fees });
  assert.equal(q.fees.length, 3);
  assert.equal(q.fees[2].cents, 25000 * 5);
  assert.equal(q.feesCents, 5000 + 8000 + 125000);
  assert.equal(q.discount.baseCents, 5 * 20000 + 5 * 3000);
  assert.equal(q.totalCents, q.subtotalCents + q.feesCents);
});

test('validações: diária ausente, pacote sem preço, dias inválidos, período', () => {
  assert.throws(() => calculateQuote({ ...base, dailyCents: null, days: 2, kmPackage: 100 }), { code: 'DIARIA_NAO_CONFIGURADA' });
  assert.throws(() => calculateQuote({ ...base, kmPrices: {}, days: 2, kmPackage: 100 }), { code: 'PACOTE_KM_NAO_CONFIGURADO' });
  assert.throws(() => calculateQuote({ ...base, days: 0, kmPackage: 100 }), { code: 'DIAS_INVALIDOS' });
  assert.throws(() => calculateQuote({ ...base, days: 2.5, kmPackage: 100 }), { code: 'DIAS_INVALIDOS' });
  assert.throws(() => calculateQuote({ ...base, days: 2, kmPackage: 500 }), { code: 'PACOTE_KM_INVALIDO' });
  assert.throws(() => calculateQuote({ ...base, marketValueCents: null, days: 2, kmPackage: 100, protection: { code: 'b', name: 'B', ratePpm: 1000 } }), { code: 'VALOR_MERCADO_AUSENTE' });
  assert.equal(countDays(0, 86400000), 1);
  assert.equal(countDays(0, 86400000 + 1), 2);
  assert.throws(() => countDays(10, 5), { code: 'PERIODO_INVALIDO' });
});
