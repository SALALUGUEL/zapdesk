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
  constructor(code, msg) { super(msg); this.code = code; this.status = code === 'NAO_ENCONTRADO' ? 404 : 400; } // 122: categoria/veículo/proteção inexistente ou de outra empresa = 404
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
 * @param {object} [p.periodRates]        OPCIONAL (migração 102, SAL RENT; desligado por padrão): { weeklyCents, monthlyCents }
 *                                        do veículo. Só vem preenchido quando a empresa liga a tarifa semanal/mensal
 *                                        (src/rent/tarifas.js). Sem ele, o cálculo é exatamente o de sempre.
 * @param {object} [p.season]             OPCIONAL (migração 110; desligado por padrão): { dayPcts: [% de cada diária], hits }
 *                                        das temporadas/feriados da Precificação. Só vem quando a empresa liga a opção
 *                                        rent_temporada_cotacao (src/rent/config.js) E alguma diária cai numa temporada.
 *                                        Sem ele (ou tudo zero), o cálculo e o resultado são exatamente os de sempre.
 * @param {object} [p.calendar]           OPCIONAL (migração 183; src/tarifa-calendario-183.js): { dayPctBp: [acréscimo de cada diária em
 *                                        centésimos de %], dias: [{ data, pctBp, nome, tipo }] } da regra de calendário da empresa
 *                                        (fim de semana, feriado, data comemorativa). Só vem com a regra LIGADA e alguma diária com
 *                                        acréscimo. Sem ele, o cálculo e o resultado são exatamente os de sempre (nem chave nova).
 * @param {boolean} [p.kmIncluded]        OPCIONAL (migração 187; src/locavia-187-tarifas.js): a tarifa de balcão escolhida já inclui km livre na
 *                                        diária. Só dispensa o mínimo de diárias do km livre; sem ele, nada muda.
 */
export function calculateQuote(p) {
  const days = Number(p.days);
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw new PricingError('DIAS_INVALIDOS', `Informe de 1 a ${MAX_DAYS} diárias`);
  const daily = int(p.dailyCents);
  if (!(daily > 0)) throw new PricingError('DIARIA_NAO_CONFIGURADA', 'Este veículo está sem valor de diária cadastrado');

  const pkgKey = String(p.kmPackage);
  const pkg = KM_PACKAGES[pkgKey];
  if (!pkg) throw new PricingError('PACOTE_KM_INVALIDO', 'Pacote de quilometragem inválido');
  if (pkgKey === 'livre' && days < KM_LIVRE_MIN_DAYS && !p.kmIncluded) { // 187: tarifa de balcão com km livre incluído na diária não tem mínimo
    throw new PricingError('KM_LIVRE_MINIMO', `Quilometragem livre só para locações a partir de ${KM_LIVRE_MIN_DAYS} diárias`);
  }
  // Km livre usa a tarifa do pacote de 1.000 km/dia como referência
  const priceKey = pkgKey === 'livre' ? '1000' : pkgKey;
  const kmPerDayCents = int(p.kmPrices?.[priceKey]);
  if (!(kmPerDayCents >= 0)) {
    throw new PricingError('PACOTE_KM_NAO_CONFIGURADO', `Preço do pacote "${KM_PACKAGES[priceKey].label}" não cadastrado para este veículo`);
  }

  const period = periodTier(p.periodRates, days);                  // null = regra de sempre (diária × dias)
  const rentalBase = period?.cents ?? daily * days;
  const season = seasonAdjustment(p.season, rentalBase, days);     // null = sem temporada (regra de sempre)
  // 183: acréscimo de calendário só na locação cobrada POR DIÁRIA (com tarifa semanal/mensal o preço é o do período)
  const calendar = !period || period.tier === 'diaria' ? calendarSurcharge(p.calendar, daily, days) : null;
  const rentalCents = rentalBase + (season?.cents || 0) + (calendar?.cents || 0);
  const kmCents = kmPerDayCents * days;
  const discountPct = progressiveDiscountPct(days, p.maxDiscountPct ?? MAX_DISCOUNT_PCT);
  // ÚNICA base do desconto. Com tarifa semanal/mensal (opção da empresa), a locação já tem preço próprio
  // de período e fica FORA do desconto progressivo (que continua valendo para a quilometragem).
  const discountBase = period && period.tier !== 'diaria' ? kmCents : rentalCents + kmCents;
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

  const total = rentalCents + kmCents - discountCents + (protection?.cents || 0) + feesCents;
  return {
    days,
    km: {
      package: pkgKey, label: pkg.label, perDayCents: kmPerDayCents, cents: kmCents,
      franchiseKm: pkg.perDay == null ? null : pkg.perDay * days, // null = livre
      referencePackage: pkgKey === 'livre' ? '1000' : null,
      extraKmCents: int(p.extraKmCents) >= 0 ? p.extraKmCents : null,
    },
    rental: {
      ...(period ? { dailyCents: daily, cents: rentalCents, tier: period.tier, periodRates: period.rates } : { dailyCents: daily, cents: rentalCents }),
      ...(season ? { baseCents: rentalBase, season } : {}), // 110: só existe com temporada aplicada
      ...(calendar ? { baseCents: rentalBase, calendar } : {}), // 183: só existe com acréscimo de calendário aplicado
    },
    discount: { pct: discountPct, baseCents: discountBase, cents: discountCents },
    subtotalCents: rentalCents + kmCents - discountCents,   // locação + km já com desconto
    protection,
    fees,
    feesCents,
    totalCents: total,
  };
}

/**
 * Tarifa semanal/mensal (migração 102, SAL RENT — OPÇÃO desligada por padrão, ver docs/LOCACOES.md):
 *  - 30 diárias ou mais e tarifa mensal cadastrada → locação = mensal ÷ 30 × diárias (tier "mensal");
 *  - 7 diárias ou mais e tarifa semanal cadastrada → locação = semanal ÷ 7 × diárias (tier "semanal");
 *  - senão, diária × dias (tier "diaria").
 * Sem tarifa semanal nem mensal cadastrada (ou sem a opção ligada), devolve null e nada muda.
 */
export function periodTier(rates, days) {
  if (!rates) return null;
  const w = Number.isInteger(rates.weeklyCents) && rates.weeklyCents > 0 ? rates.weeklyCents : null;
  const m = Number.isInteger(rates.monthlyCents) && rates.monthlyCents > 0 ? rates.monthlyCents : null;
  if (!w && !m) return null;
  const out = { rates: { weeklyCents: w, monthlyCents: m } };
  if (m && days >= 30) return { ...out, tier: 'mensal', cents: roundHalfUp((m * days) / 30) };
  if (w && days >= 7) return { ...out, tier: 'semanal', cents: roundHalfUp((w * days) / 7) };
  return { ...out, tier: 'diaria', cents: null };
}

/**
 * Temporadas/feriados da Precificação na cotação (migração 110 — OPÇÃO desligada por padrão, ver docs/PRECIFICACAO.md):
 * cada diária recebe o ajuste % das temporadas em que cai (somado, como na Precificação); a locação (diária × dias ou
 * a tarifa de período) é ajustada pela MÉDIA desses percentuais: ajuste = locação × Σ% ÷ (100 × diárias), arredondado,
 * nunca deixando a locação negativa. Sem season, sem dayPcts ou com soma zero → null (nada muda).
 */
export function seasonAdjustment(season, rentalCents, days) {
  if (!season || !Array.isArray(season.dayPcts)) return null;
  const pcts = season.dayPcts.slice(0, days).map((x) => Number(x) || 0);
  const sum = Math.round(pcts.reduce((s, x) => s + x, 0) * 100) / 100;
  if (!sum) return null;
  const cents = Math.max(-rentalCents, Math.round((rentalCents * sum) / (100 * days)));
  return { dayPcts: pcts, avgPct: Math.round((sum / days) * 100) / 100, cents, hits: Array.isArray(season.hits) ? season.hits : [] };
}

/**
 * 183 — ACRÉSCIMO DE CALENDÁRIO (fim de semana, feriado, data comemorativa). FUNÇÃO ÚNICA do cálculo: cotação do site,
 * do Lion, do painel e a prévia da tela do administrador passam todas por aqui.
 * Cada diária recebe UM percentual (o maior aplicável àquele dia — quem escolhe é src/tarifa-calendario-183.js; aqui nunca
 * se soma um sobre o outro): acréscimo da diária = diária × % ÷ 100, em centavos, arredondado meio para cima POR DIÁRIA;
 * o acréscimo da locação é a soma das diárias. pctBp = centésimos de % (15% = 1500), inteiro ≥ 0.
 * Sem calendar, sem dayPctBp ou tudo zero → null (nada muda).
 */
export function calendarSurcharge(calendar, dailyCents, days) {
  if (!calendar || !Array.isArray(calendar.dayPctBp)) return null;
  const bps = Array.from({ length: days }, (_, i) => { const x = Number(calendar.dayPctBp[i]); return Number.isInteger(x) && x > 0 ? x : 0; });
  if (!bps.some((x) => x)) return null;
  const dayCents = bps.map((bp) => roundHalfUp((dailyCents * bp) / 10000));
  const info = Array.isArray(calendar.dias) ? calendar.dias : [];
  const dias = bps.map((bp, i) => ({ dia: i + 1, data: info[i]?.data || null, pctBp: bp, cents: dayCents[i], nome: bp ? (info[i]?.nome || null) : null, tipo: bp ? (info[i]?.tipo || null) : null }));
  return { label: 'Acréscimo de calendário', cents: dayCents.reduce((s, c) => s + c, 0), dayPctBp: bps, dias };
}

/** 183: "Fim de semana +15% em 2 diária(s); Natal +50% em 1 diária(s)". */
export function calendarLabel183(c) {
  const m = new Map();
  for (const d of c?.dias || []) { if (!d.pctBp) continue; const k = `${d.nome || 'Data'}|${d.pctBp}`; m.set(k, (m.get(k) || 0) + 1); }
  return [...m].map(([k, n]) => { const [nome, bp] = k.split('|'); return `${nome} +${String(Number(bp) / 100).replace('.', ',')}% em ${n} diária(s)`; }).join('; ') || 'ajuste';
}

/**
 * 193 (P-183h) — FAIXAS do acréscimo de calendário, para mostrar ao cliente e ao atendente: uma faixa por motivo e
 * percentual ("Fim de semana +15%", "Natal e final de ano +50%"), com quantas diárias, em quais datas e quantos centavos.
 * Só LÊ o que calendarSurcharge já calculou (congelado na cotação): a soma das faixas é exatamente calendar.cents.
 */
export function calendarFaixas193(c) {
  const m = new Map();
  for (const d of c?.dias || []) {
    if (!d.pctBp) continue;
    const k = `${d.nome || 'Data'}|${d.pctBp}`;
    const f = m.get(k) || { nome: d.nome || 'Data', tipo: d.tipo || null, pct_bp: d.pctBp, pct: d.pctBp / 100, diarias: 0, datas: [], cents: 0 };
    f.diarias += 1; f.cents += d.cents || 0; if (d.data) f.datas.push(d.data);
    m.set(k, f);
  }
  return [...m.values()];
}
const pctTxt193 = (bp) => String(bp / 100).replace('.', ',');
const diaBr193 = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');
const datasTxt193 = (datas) => (datas.length ? ` (${datas.length > 6 ? `${diaBr193(datas[0])} a ${diaBr193(datas[datas.length - 1])}` : datas.map(diaBr193).join(', ')})` : '');
/** Frase fixa e neutra para quem recebe o preço (site, Lion, PDF): diz que há acréscimo de período e de quanto. */
export function calendarAviso193(q) {
  const c = q?.rental?.calendar;
  if (!c?.cents) return null;
  const partes = calendarFaixas193(c).map((f) => `${f.nome} +${pctTxt193(f.pct_bp)}% em ${f.diarias} diária${f.diarias > 1 ? 's' : ''}${datasTxt193(f.datas)}`);
  return `O período inclui acréscimo de calendário sobre a diária base: ${partes.join('; ')}. Total do acréscimo: ${brl(c.cents)}, já somado no valor acima.`;
}
/**
 * 193 (P-183h) — COMPOSIÇÃO do preço de uma cotação já calculada (não recalcula nada, não muda nenhum valor):
 * linhas na ordem em que o cliente lê, cada uma em centavos; a soma das linhas é EXATAMENTE q.totalCents (teste confere).
 * Sem acréscimo de calendário, `calendario` vem null e as linhas são as de sempre.
 */
export function composicaoDaCotacao(q) {
  if (!q?.rental || !Number.isInteger(q.totalCents)) return null;
  const r = q.rental; const cal = r.calendar || null; const season = r.season || null;
  const base = cal || season ? r.baseCents : r.cents; // locação sem os ajustes de data (diária × dias, ou a tarifa do período)
  const porPeriodo = r.tier && r.tier !== 'diaria';
  const linhas = [];
  linhas.push({ chave: 'locacao_base', rotulo: porPeriodo ? `Locação (tarifa ${r.tier}, ${q.days} diárias)` : `Diária base ${brl(r.dailyCents)} × ${q.days} diária${q.days > 1 ? 's' : ''}`, cents: base });
  if (season) linhas.push({ chave: 'temporada', rotulo: `Temporada/feriado (${(season.hits || []).map((h) => h.name).join(', ') || 'ajuste'}; média ${String(season.avgPct).replace('.', ',')}%)`, cents: season.cents });
  const faixas = cal ? calendarFaixas193(cal) : [];
  for (const f of faixas) linhas.push({ chave: 'acrescimo_calendario', rotulo: `Acréscimo de calendário — ${f.nome}: +${pctTxt193(f.pct_bp)}% em ${f.diarias} diária${f.diarias > 1 ? 's' : ''}${datasTxt193(f.datas)}`, cents: f.cents, pct: f.pct, diarias: f.diarias });
  if (q.km?.cents) linhas.push({ chave: 'km', rotulo: `Quilometragem (${q.km.label})`, cents: q.km.cents });
  if (q.discount?.cents) linhas.push({ chave: 'desconto', rotulo: `Desconto progressivo (${q.discount.pct}%)`, cents: -q.discount.cents });
  if (q.protection?.cents) linhas.push({ chave: 'protecao', rotulo: `Proteção ${q.protection.name}`, cents: q.protection.cents });
  for (const f of q.fees || []) if (f.cents) linhas.push({ chave: 'taxa', rotulo: f.name, cents: f.cents });
  return {
    dias: q.days, diaria_base_cents: r.dailyCents, locacao_base_cents: base, locacao_cents: r.cents,
    calendario: cal ? {
      cents: cal.cents, faixas,
      diarias: (cal.dias || []).map((d) => ({ dia: d.dia, data: d.data, base_cents: r.dailyCents, pct: d.pctBp / 100, motivo: d.nome, acrescimo_cents: d.cents, diaria_cents: r.dailyCents + d.cents })),
      aviso: calendarAviso193(q),
    } : null,
    linhas, total_cents: q.totalCents,
    confere: linhas.reduce((s, l) => s + l.cents, 0) === q.totalCents, // sempre true; se um dia não for, a tela mostra só o total
  };
}

/** A data (AAAA-MM-DD) cai na temporada? Igual a seasonHits da Precificação (src/precificacao.js; teste confere). */
export function seasonHitsDay(s, iso) {
  if (!s.recurring) return iso >= s.start_date && iso <= s.end_date;
  const md = iso.slice(5), a = s.start_date.slice(5), b = s.end_date.slice(5);
  return a <= b ? md >= a && md <= b : md >= a || md <= b;
}
/** % de cada data (soma das temporadas ativas da categoria ou de todas) e as temporadas que bateram. */
export function seasonDayPcts(seasons, dates, categoryId) {
  const valid = (seasons || []).filter((s) => (s.active === undefined || s.active) && (s.category_id == null || Number(s.category_id) === Number(categoryId)));
  const hits = new Map();
  const dayPcts = dates.map((iso) => valid.filter((s) => seasonHitsDay(s, iso)).reduce((sum, s) => {
    const h = hits.get(s.id) || { id: s.id, name: s.name, pct: Number(s.pct) || 0, days: 0 }; h.days += 1; hits.set(s.id, h);
    return sum + (Number(s.pct) || 0);
  }, 0));
  return { dayPcts, hits: [...hits.values()] };
}

export const brl = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
