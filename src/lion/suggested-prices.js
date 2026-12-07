// ---------------------------------------------------------------------------
// Tabela de preços SUGERIDA (mercado de Cuiabá/Várzea Grande, dezembro de 2026),
// pedida pela empresa para começar a cotar. A empresa ajusta tudo em
// Comercial › Tabela de preços.
//
// Regras de segurança:
//  - Só preenche o que está VAZIO: nunca altera preço que alguém já cadastrou.
//  - Veículos sugeridos só entram se a empresa ainda não tiver nenhum veículo.
//  - Valores em centavos.
// ---------------------------------------------------------------------------
import { migration } from '../core/migrate.js';

// [código da categoria, diária, km excedente, preço por dia dos pacotes { '1', '100', '300', '1000' }]
export const SUGGESTED_CATEGORIES = [
  ['popular', 15000, 120, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 }],
  ['sedan_medio', 21000, 150, { 1: 0, 100: 2500, 300: 5000, 1000: 9000 }],
  ['sedan_executivo', 38000, 200, { 1: 0, 100: 3500, 300: 7000, 1000: 12000 }],
  ['camionete_4x4', 45000, 220, { 1: 0, 100: 4000, 300: 8000, 1000: 14000 }],
  ['minivan', 28000, 180, { 1: 0, 100: 3000, 300: 6000, 1000: 10000 }],
  ['van_16', 75000, 300, { 1: 0, 100: 6000, 300: 12000, 1000: 22000 }],
  ['van_21', 95000, 350, { 1: 0, 100: 7000, 300: 14000, 1000: 26000 }],
  ['onibus', 220000, 600, { 1: 0, 100: 15000, 300: 30000, 1000: 55000 }],
];

// [categoria, marca, modelo, ano, versão, passageiros, valor de mercado (FIPE aprox.), diária]
export const SUGGESTED_MODELS = [
  ['popular', 'Fiat', 'Mobi', 2025, 'Like 1.0', 5, 7200000, 14000],
  ['popular', 'Renault', 'Kwid', 2025, 'Zen 1.0', 5, 7000000, 14000],
  ['popular', 'Fiat', 'Argo', 2025, 'Drive 1.0', 5, 9000000, 15500],
  ['popular', 'Hyundai', 'HB20', 2025, 'Comfort 1.0', 5, 9500000, 16000],
  ['popular', 'Chevrolet', 'Onix', 2025, 'LT 1.0', 5, 9800000, 16500],
  ['sedan_medio', 'Fiat', 'Cronos', 2025, 'Drive 1.3', 5, 10000000, 19000],
  ['sedan_medio', 'Hyundai', 'HB20S', 2025, 'Comfort 1.0', 5, 10500000, 19500],
  ['sedan_medio', 'Chevrolet', 'Onix Plus', 2025, 'LT 1.0', 5, 11000000, 20000],
  ['sedan_medio', 'Volkswagen', 'Virtus', 2025, 'Comfortline 1.0 TSI', 5, 12500000, 22000],
  ['sedan_executivo', 'Toyota', 'Corolla', 2025, 'XEi 2.0', 5, 17000000, 36000],
  ['sedan_executivo', 'Volkswagen', 'Jetta', 2025, 'Comfortline 1.4 TSI', 5, 22000000, 42000],
  ['camionete_4x4', 'Mitsubishi', 'L200 Triton', 2025, 'HPE-S 4x4 Diesel', 5, 26000000, 44000],
  ['camionete_4x4', 'Chevrolet', 'S10', 2025, 'LTZ 4x4 Diesel', 5, 27000000, 45000],
  ['camionete_4x4', 'Ford', 'Ranger', 2025, 'XLT 4x4 Diesel', 5, 29000000, 47000],
  ['camionete_4x4', 'Toyota', 'Hilux', 2025, 'SRV 4x4 Diesel', 5, 30000000, 48000],
  ['minivan', 'Chevrolet', 'Spin', 2025, 'Premier 7 lugares', 7, 13000000, 27000],
  ['van_16', 'Renault', 'Master Minibus', 2025, '16 lugares', 16, 33000000, 75000],
  ['van_16', 'Fiat', 'Ducato Minibus', 2025, '16 lugares', 16, 34000000, 76000],
  ['van_21', 'Iveco', 'Daily Minibus', 2025, '21 lugares', 21, 47000000, 92000],
  ['van_21', 'Mercedes-Benz', 'Sprinter Minibus', 2025, '517 — 20+1 lugares', 21, 50000000, 95000],
  ['onibus', 'Marcopolo', 'Volare Attack 9', 2024, 'Micro-ônibus 30 lugares', 30, 75000000, 180000],
  ['onibus', 'Mercedes-Benz', 'OF-1721 Rodoviário', 2023, '46 lugares', 46, 110000000, 260000],
];

// [código, nome, valor, por dia?] — adicionais ligados com valor sugerido
export const SUGGESTED_FEES = [
  ['entrega', 'Entrega do veículo', 5000, 0],
  ['retirada', 'Retirada do veículo', 5000, 0],
  ['motorista', 'Motorista (por dia)', 25000, 1],
  ['cadeirinha', 'Cadeirinha infantil (por dia)', 2000, 1],
  ['condutor_adicional', 'Condutor adicional (por dia)', 1500, 1],
];

// Textos das proteções (só onde estiver vazio). A franquia combina com as regras do contrato.
export const SUGGESTED_PROTECTIONS = {
  bronze: {
    coverages: 'Colisão, roubo, furto, incêndio e perda total do veículo alugado.',
    deductible: 'R$ 6.000,00 por ocorrência (ou o valor do conserto, se for menor).',
    exclusions: 'Vidros, faróis, lanternas, retrovisores, pneus e rodas; danos causados por condutor não autorizado ou sob efeito de álcool ou drogas; uso em desacordo com o contrato.',
  },
  prata: {
    coverages: 'Colisão, roubo, furto, incêndio e perda total do veículo alugado, e vidros (para-brisa, vidros laterais e traseiro).',
    deductible: 'R$ 4.000,00 por ocorrência (ou o valor do conserto, se for menor).',
    exclusions: 'Faróis, lanternas, retrovisores, pneus e rodas; danos causados por condutor não autorizado ou sob efeito de álcool ou drogas; uso em desacordo com o contrato.',
  },
  ouro: {
    coverages: 'Colisão, roubo, furto, incêndio e perda total do veículo alugado, vidros, faróis, lanternas, retrovisores, pneus e rodas.',
    deductible: 'R$ 2.000,00 por ocorrência (ou o valor do conserto, se for menor).',
    exclusions: 'Danos causados por condutor não autorizado ou sob efeito de álcool ou drogas; uso em desacordo com o contrato.',
  },
};

/** Aplica a tabela sugerida na empresa, só onde estiver vazio. Devolve o que foi preenchido. */
export function applySuggestedPrices(d, companyId) {
  const out = { categories: 0, km: 0, models: 0, fees: 0, protections: 0 };
  const now = Math.floor(Date.now() / 1000);
  const catId = {};
  for (const [code, daily, extraKm, km] of SUGGESTED_CATEGORIES) {
    const c = d.prepare('SELECT id, daily_cents, extra_km_cents FROM vehicle_categories WHERE company_id = ? AND code = ?').get(companyId, code);
    if (!c) continue;
    catId[code] = c.id;
    const r = d.prepare('UPDATE vehicle_categories SET daily_cents = COALESCE(daily_cents, ?), extra_km_cents = COALESCE(extra_km_cents, ?) WHERE id = ? AND (daily_cents IS NULL OR extra_km_cents IS NULL)')
      .run(daily, extraKm, c.id);
    out.categories += r.changes;
    for (const [pkg, price] of Object.entries(km)) {
      out.km += d.prepare('INSERT OR IGNORE INTO km_prices (company_id, category_id, model_id, package, price_cents) VALUES (?, ?, 0, ?, ?)').run(companyId, c.id, pkg, price).changes;
    }
  }
  const hasModels = d.prepare('SELECT COUNT(*) AS n FROM vehicle_models WHERE company_id = ?').get(companyId).n > 0;
  if (!hasModels) {
    const ins = d.prepare(`INSERT INTO vehicle_models (company_id, category_id, brand, model, year, version, passengers, market_value_cents, daily_cents, units, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`);
    for (const [cat, brand, model, year, version, pax, fipe, daily] of SUGGESTED_MODELS) {
      if (!catId[cat]) continue;
      ins.run(companyId, catId[cat], brand, model, year, version, pax, fipe, daily, now, now);
      out.models++;
    }
  }
  for (const [code, name, cents, perDay] of SUGGESTED_FEES) {
    const f = d.prepare('SELECT id, cents, active FROM fee_types WHERE company_id = ? AND code = ?').get(companyId, code);
    if (!f) {
      d.prepare('INSERT INTO fee_types (company_id, code, name, cents, per_day, active) VALUES (?, ?, ?, ?, ?, 1)').run(companyId, code, name, cents, perDay);
      out.fees++;
    } else if (f.cents === 0 && !f.active) {
      // adicional que veio do sistema sem valor e desligado: recebe o valor sugerido e é ligado
      d.prepare('UPDATE fee_types SET cents = ?, active = 1 WHERE id = ?').run(cents, f.id);
      out.fees++;
    }
  }
  for (const [code, t] of Object.entries(SUGGESTED_PROTECTIONS)) {
    out.protections += d.prepare(`UPDATE protection_plans SET coverages = COALESCE(NULLIF(coverages, ''), ?), deductible = COALESCE(NULLIF(deductible, ''), ?),
        exclusions = COALESCE(NULLIF(exclusions, ''), ?) WHERE company_id = ? AND code = ? AND (COALESCE(coverages, '') = '' OR COALESCE(deductible, '') = '' OR COALESCE(exclusions, '') = '')`)
      .run(t.coverages, t.deductible, t.exclusions, companyId, code).changes;
  }
  return out;
}

// 011: aplica na empresa 1 (SAL). Nos testes automáticos não aplica (cada teste monta o seu catálogo).
migration('011_precos_sugeridos', (d) => {
  if (process.env.NODE_TEST_CONTEXT) return;
  if (!d.prepare('SELECT 1 FROM companies WHERE id = 1').get()) return;
  const out = applySuggestedPrices(d, 1);
  console.log('Tabela de preços sugerida aplicada (só campos vazios):', JSON.stringify(out));
});

// 014: a empresa 1 (SAL) tem 100 carros por modelo. Troca só o padrão 1 que a tabela sugerida deixou;
// unidades que alguém já ajustou ficam como estão. Nos testes automáticos não aplica (como a 011).
export function aplicarFrota100(d) {
  return d.prepare('UPDATE vehicle_models SET units = 100 WHERE company_id = 1 AND units = 1').run().changes;
}
migration('014_frota_100_por_modelo', (d) => {
  if (process.env.NODE_TEST_CONTEXT) return;
  const n = aplicarFrota100(d);
  console.log('Frota: unidades ajustadas para 100 em', n, 'modelo(s)');
});
