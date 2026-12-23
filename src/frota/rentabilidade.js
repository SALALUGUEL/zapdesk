// ---------------------------------------------------------------------------
// Rentabilidade por carro: quanto cada placa rendeu e custou num período.
//   Receita  = valor das locações lançado na saída (rateado pelos dias do período)
//            + cobranças de clientes no 💰 Financeiro com a placa.
//   Custos   = manutenções feitas + peças do estoque usadas no carro (M11: saída do estoque com o veículo,
//              menos devoluções) + pagamentos a fornecedores no Financeiro com a placa
//            + multas que a SAL decidiu não cobrar + custo fixo mensal do carro (rateado; 149: parcela, rastreador e outros,
//              SEM seguro e IPVA)
//            + 149: seguro e IPVA/licenciamento dos DOCUMENTOS do carro, rateados pela vigência (src/frota/custos-documentos.js);
//              150: + a parte do carro nas APÓLICES (prêmio dividido automaticamente entre os carros cobertos, dia a dia);
//              conta a pagar ligada ao documento ou gerada por ele é o pagamento do documento e não soma de novo.
//            + combustível pago pela empresa e pedágios (M12: fleet_fuelings / fleet_tolls, único caminho;
//              pedágio repassado ao cliente vira RECEITA só quando a conta a receber existe no Financeiro).
//            + 107: pneus (fleet_tires) — compra do pneu cadastrado à mão na 1ª montagem da vida 0, recapagem na
//              1ª montagem daquela vida, consertos com carro. Pneu que entrou pelo Compras/Estoque NÃO conta aqui
//              (já conta pela saída do estoque na montagem). OS em garantia aceita (fleet_warranty_claims) é só
//              informativa (warranty_os_cents), não soma de novo. Conta a receber da venda do carro (frota_venda)
//              não é receita de locação.
//            + 183 (decisão do dono de 22/12/2026, P-54): pagamento ONLINE de reserva (lançamento 'reserva_online') entra como
//              receita do carro UTILIZADO na reserva (o da saída ligada ao pedido). Sem carro retirado ainda, fica como
//              "adiantamento de cliente" num total separado (totals.adiantamento_clientes_cents) e não é receita de carro
//              nenhum. Não soma em dobro com o valor da locação lançado na saída nem com fatura da mesma reserva; pagamento
//              estornado (lançamento cancelado) sai. Só leitura: nenhum lançamento é criado nem alterado (ver reservaOnline).
//   Ocupação = dias locado ÷ dias na frota no período.
// Documentação: docs/RENTABILIDADE.md
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { isoDate } from '../core/validate.js';
import { docCostsByVehicle, finDocPaymentClause } from './custos-documentos.js'; // 149: seguro e IPVA pelos documentos do carro

migration('037_rentabilidade', (d) => {
  if (!hasColumn('fleet_uses', 'amount_cents')) d.exec('ALTER TABLE fleet_uses ADD COLUMN amount_cents INTEGER');
  if (!hasColumn('fleet_vehicles', 'purchase_cents')) d.exec('ALTER TABLE fleet_vehicles ADD COLUMN purchase_cents INTEGER');
  if (!hasColumn('fleet_vehicles', 'purchase_date')) d.exec('ALTER TABLE fleet_vehicles ADD COLUMN purchase_date TEXT');
  if (!hasColumn('fleet_vehicles', 'fixed_monthly_cents')) d.exec('ALTER TABLE fleet_vehicles ADD COLUMN fixed_monthly_cents INTEGER');
  if (!hasColumn('fin_entries', 'plate')) d.exec('ALTER TABLE fin_entries ADD COLUMN plate TEXT');
  d.exec('CREATE INDEX IF NOT EXISTS idx_fin_plate ON fin_entries(company_id, plate)');
});

const now = () => Math.floor(Date.now() / 1000);
export const today = (t = now()) => new Date((t - 4 * 3600) * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const days = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000) + 1; // inclusivo
/** Número do dia (dias desde 1970) de uma data AAAA-MM-DD; NaN quando o texto não é uma data nesse formato. */
const diaNum = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? Date.parse(`${iso}T00:00:00Z`) / 86400000 : NaN);
const maxD = (...l) => l.filter(Boolean).sort().at(-1);
const minD = (...l) => l.filter(Boolean).sort()[0];
const fail = (msg) => Object.assign(new Error(msg), { status: 400, code: 'PERIODO_INVALIDO' });
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);

/** Período pronto: 30, 90, 365 dias, ano atual, mês atual ou datas. */
export function period({ preset = '90', from, to } = {}) {
  const t = today();
  if (from || to) {
    const f = isoDate(from), e = isoDate(to) || t;
    if (!f || f > e) throw fail('Período inválido');
    if (days(f, e) > 3700) throw fail('Período muito longo (máximo 10 anos)');
    return { from: f, to: e };
  }
  if (preset === 'mes') return { from: `${t.slice(0, 8)}01`, to: t };
  if (preset === 'ano') return { from: `${t.slice(0, 4)}-01-01`, to: t };
  const n = { 30: 30, 90: 90, 180: 180, 365: 365 }[preset] || 90;
  return { from: addDays(t, -(n - 1)), to: t };
}

export function profitability(companyId, opts = {}) {
  const { from, to } = period(opts);
  const end = minD(to, today());
  // opts.only (M07): Set de ids de carros visíveis ao funcionário restrito às suas unidades; null/ausente = todos
  const vehicles = db.prepare('SELECT * FROM fleet_vehicles WHERE company_id = ? ORDER BY plate').all(companyId).filter((v) => !opts.only || opts.only.has(v.id));
  // 216 (P-212e): quando o relatório é de POUCOS carros (custo total de um carro mês a mês, lista de desmobilização), busca
  // só as saídas desses carros pelo índice do carro, em vez de ler todas as saídas da empresa no período a cada chamada.
  // As saídas dos outros carros nunca eram usadas (só as de `vehicles` entram na conta): o resultado é o mesmo.
  // "+company_id" vale o mesmo que "company_id"; só faz o banco entrar pelo índice do carro.
  const poucos = opts.only && vehicles.length <= 40;
  const uses = poucos
    ? db.prepare(`SELECT * FROM fleet_uses WHERE +company_id = ? AND kind IN ('locacao','substituto') AND start_date <= ?
    AND COALESCE(returned_at, '9999-12-31') >= ? AND vehicle_id IN (SELECT value FROM json_each(?))`).all(companyId, end, from, JSON.stringify(vehicles.map((v) => v.id)))
    : db.prepare(`SELECT * FROM fleet_uses WHERE company_id = ? AND kind IN ('locacao','substituto') AND start_date <= ?
    AND COALESCE(returned_at, '9999-12-31') >= ?`).all(companyId, end, from);
  const services = db.prepare("SELECT vehicle_id, kind, cost_cents FROM fleet_services WHERE company_id = ? AND status = 'feita' AND date BETWEEN ? AND ?").all(companyId, from, end);
  const fines = has('fleet_fines') ? db.prepare('SELECT plate, vehicle_id, amount_cents, charged_cents, charge FROM fleet_fines WHERE company_id = ? AND infraction_date BETWEEN ? AND ?').all(companyId, from, end) : [];
  const fin = has('fin_entries') && db.prepare("SELECT 1 FROM pragma_table_info('fin_entries') WHERE name = 'plate'").get()
    // contas a pagar geradas por OS concluída (M09) não contam aqui: o custo já entra pela manutenção feita.
    // prêmio de seguro (M10, source 'seguro', apólice da frota sem placa) também não: 149 — o seguro entra pelos documentos do carro.
    // 149: pagamento de documento do carro (vehicle_doc_id preenchido ou source 'frota_doc') também não: o custo é o do documento.
    // compra de estoque (M11, source 'compras') também não: a peça entra quando sai do estoque para o carro.
    // combustível/pedágio (M12): conta a pagar com source 'combustivel'/'pedagio' também não (o custo entra pelos lançamentos
    // da aba ⛽); a conta a RECEBER do repasse de pedágio (source 'pedagio', audience 'cliente') entra como receita normalmente.
    // 122: a conta a pagar da COMPRA do carro (source 'frota_compra') também não: a depreciação (compra − venda/mercado) já é esse custo.
    ? db.prepare(`SELECT plate, audience, amount_cents FROM fin_entries WHERE company_id = ? AND plate IS NOT NULL AND status != 'cancelado' AND source NOT IN ('manutencao', 'seguro', 'compras', 'frota_venda', 'frota_compra', 'reserva_online')
      AND NOT (audience = 'fornecedor' AND source IN ('combustivel', 'pedagio'))${finDocPaymentClause()}
      AND COALESCE(due_date, date(created_at, 'unixepoch', '-4 hours')) BETWEEN ? AND ?`).all(companyId, from, end)
    : [];
  // 183 (P-54): pagamento online de reserva → receita do carro utilizado, ou adiantamento de cliente (nunca os dois, nunca em dobro)
  const online = reservaOnline(companyId, from, end, { only: opts.only || null, units: opts.units });
  // M11: peças do estoque usadas no carro (único caminho do custo da peça; devolução ao estoque desconta)
  const parts = new Map(has('stock_movements')
    ? db.prepare(`SELECT vehicle_id, -SUM(total_cents) AS cents FROM stock_movements WHERE company_id = ? AND vehicle_id IS NOT NULL
      AND kind IN ('saida','devolucao') AND date BETWEEN ? AND ? GROUP BY vehicle_id`).all(companyId, from, end).map((r) => [r.vehicle_id, r.cents || 0])
    : []);

  // M12: combustível pago pela empresa (abastecimento "pago pelo cliente" só conta para o consumo) e pedágios
  // (a tag é da empresa: todo pedágio é custo; o repasse ao cliente aparece como receita pela conta a receber).
  const sumBy = (sql) => new Map(has(sql.table) ? db.prepare(sql.q).all(companyId, from, end).map((r) => [r.vehicle_id, r]) : []);
  const fuel = sumBy({ table: 'fleet_fuelings', q: "SELECT vehicle_id, SUM(amount_cents) AS cents FROM fleet_fuelings WHERE company_id = ? AND status = 'ativo' AND paid_by = 'empresa' AND date BETWEEN ? AND ? GROUP BY vehicle_id" });
  const tolls = sumBy({ table: 'fleet_tolls', q: "SELECT vehicle_id, SUM(amount_cents) AS cents, SUM(CASE WHEN charge = 'repassar' THEN amount_cents ELSE 0 END) AS pending FROM fleet_tolls WHERE company_id = ? AND status = 'ativo' AND date BETWEEN ? AND ? GROUP BY vehicle_id" });

  // 107: pneus (aba 🛞) — um caminho só por custo. Pneu cadastrado À MÃO: o valor de compra entra no carro da 1ª montagem.
  // Pneu que veio do Estoque/Compras (stock_item_id): o custo entra SÓ pela saída do estoque (peças, acima), nunca aqui.
  // Recapagem: entra no carro em que o pneu é montado pela 1ª vez depois dela. Conserto feito com o pneu montado: no carro.
  const tires = tireCosts(companyId, from, end);
  // 149: seguro e IPVA/licenciamento dos documentos do carro, rateados pela vigência (mesma função em todos os relatórios)
  const docCosts = docCostsByVehicle(companyId, from, end, opts.only || null);
  // 107: garantias — custo das OS concluídas no período com garantia ACEITA pela oficina (já está na manutenção: só informa)
  const warr = new Map(has('fleet_warranty_claims') && has('fleet_work_orders')
    ? db.prepare(`SELECT w.vehicle_id, SUM(w.final_cost_cents) AS cents, COUNT(*) AS n FROM fleet_work_orders w WHERE w.company_id = ? AND w.status = 'concluida' AND w.finished_date BETWEEN ? AND ?
      AND EXISTS (SELECT 1 FROM fleet_warranty_claims c WHERE c.work_order_id = w.id AND c.status = 'aceita') GROUP BY w.vehicle_id`).all(companyId, from, end).map((r) => [r.vehicle_id, r])
    : []);

  // 137: agrupa uma vez por carro/placa (antes cada carro varria todas as saídas, lançamentos, serviços e multas)
  const group = (rows, key) => { const m = new Map(); for (const r of rows) { const k = key(r); if (k == null) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return m; };
  const usesBy = group(uses, (x) => x.vehicle_id);
  const finBy = group(fin, (e) => e.plate);
  const servicesBy = group(services, (x) => x.vehicle_id);
  const finesByVid = group(fines, (f) => f.vehicle_id);
  const finesByPlate = group(fines, (f) => f.plate);
  const list = [];
  for (const v of vehicles) {
    const since = maxD(from, v.purchase_date || null, v.purchase_date ? null : new Date((v.created_at - 4 * 3600) * 1000).toISOString().slice(0, 10));
    const stillHere = !['vendido'].includes(v.status) || usesBy.has(v.id);
    const activeDays = since <= end ? days(since, end) : 0;
    let rentedDays = 0, revUses = 0, km = 0, rentals = 0;
    const seen = new Set();
    for (const u of usesBy.get(v.id) || []) {
      const uEnd = u.returned_at || maxD(u.end_date || null, today()) || today();
      const a = maxD(u.start_date, from), b = minD(uEnd, end);
      if (a > b) continue;
      rentals += 1;
      // dias distintos (reserva + substituto não contam dobrado). 216 (P-212e): conta pelo NÚMERO do dia em vez de montar
      // o texto de cada data (era ~40% do tempo da Precificação com um ano de locações); só o tamanho do conjunto é usado.
      const na = diaNum(a), nb = diaNum(b);
      if (Number.isInteger(na) && Number.isInteger(nb)) for (let n = na; n <= nb; n += 1) seen.add(n);
      else for (let d = a; d <= b; d = addDays(d, 1)) seen.add(d); // data fora do padrão AAAA-MM-DD: caminho de sempre
      if (u.amount_cents) revUses += Math.round(u.amount_cents * days(a, b) / Math.max(1, days(u.start_date, uEnd)));
      if (u.returned_at && u.returned_at <= end && u.km_in != null && u.km_out != null) km += u.km_in - u.km_out;
    }
    rentedDays = seen.size;
    const vFin = finBy.get(v.plate) || [];
    const revFin = vFin.filter((e) => e.audience === 'cliente').reduce((s, e) => s + e.amount_cents, 0);
    const costFin = vFin.filter((e) => e.audience === 'fornecedor').reduce((s, e) => s + e.amount_cents, 0);
    const vs = servicesBy.get(v.id) || [];
    const stockParts = parts.get(v.id) || 0;
    const maint = vs.reduce((s, x) => s + (x.cost_cents || 0), 0) + stockParts;
    const vf = [...new Set([...(finesByVid.get(v.id) || []), ...(finesByPlate.get(v.plate) || [])])]; // mesma multa pelo id e pela placa conta uma vez
    const finesCost = vf.filter((f) => f.charge === 'nao_cobrar').reduce((s, f) => s + (f.amount_cents || 0), 0);
    const finesPending = vf.filter((f) => ['a_definir', 'cobrar', 'cobrada'].includes(f.charge)).reduce((s, f) => s + (f.charged_cents ?? f.amount_cents ?? 0), 0);
    const fixed = v.fixed_monthly_cents ? Math.round(v.fixed_monthly_cents * activeDays / 30) : 0;
    const fuelCost = fuel.get(v.id)?.cents || 0;
    const tollCost = tolls.get(v.id)?.cents || 0;
    const tollPending = tolls.get(v.id)?.pending || 0;
    const tireCost = tires.get(v.id) || 0;
    const dc = docCosts.get(v.id) || { seguro_cents: 0, impostos_cents: 0, total_cents: 0, sinalizados: 0, apolice_cents: 0 };
    const revOnline = online.porCarro.get(v.id) || 0; // 183 (P-54)
    const revenue = revUses + revFin + revOnline;
    const costs = maint + costFin + finesCost + fixed + fuelCost + tollCost + tireCost + dc.total_cents;
    if (!stillHere && !revenue && !costs) continue;
    const result = revenue - costs;
    const months = activeDays / 30;
    const occupancy = activeDays ? rentedDays / activeDays : 0;
    const flags = [];
    if (activeDays >= 14 && occupancy < 0.5 && !['vendido', 'inativo'].includes(v.status)) flags.push({ level: 'proximo', text: `Ocupação baixa (${Math.round(occupancy * 100)}%)` });
    if (result < 0 && (revenue || costs)) flags.push({ level: 'vencido', text: 'Deu prejuízo no período' });
    if (revenue && maint > revenue * 0.4) flags.push({ level: 'proximo', text: 'Manutenção alta (mais de 40% da receita)' });
    list.push({
      id: v.id, plate: v.plate, model: [v.brand, v.model].filter(Boolean).join(' ') || null, year: v.year, status: v.status, category: v.category,
      active_days: activeDays, rented_days: rentedDays, occupancy, rentals, km,
      revenue_cents: revenue, revenue_uses_cents: revUses, revenue_fin_cents: revFin, revenue_reserva_online_cents: revOnline,
      maintenance_cents: maint, stock_parts_cents: stockParts, supplier_cents: costFin, fines_cents: finesCost, fines_pending_cents: finesPending, fixed_cents: fixed,
      fuel_cents: fuelCost, tolls_cents: tollCost, tolls_pending_cents: tollPending,
      tires_cents: tireCost, insurance_cents: dc.seguro_cents, insurance_policy_cents: dc.apolice_cents || 0, vehicle_taxes_cents: dc.impostos_cents, docs_cents: dc.total_cents, docs_flagged: dc.sinalizados,
      warranty_os_cents: warr.get(v.id)?.cents || 0, warranty_os: warr.get(v.id)?.n || 0,
      costs_cents: costs, result_cents: result,
      result_month_cents: months >= 0.5 ? Math.round(result / months) : null,
      revenue_per_rented_day_cents: rentedDays ? Math.round(revenue / rentedDays) : null,
      cost_per_km_cents: km > 0 ? Math.round((maint + costFin) / km) : null,
      margin: revenue ? result / revenue : null,
      missing: { revenue: !revenue && rentedDays > 0, fixed: !v.fixed_monthly_cents },
      flags,
    });
  }
  list.sort((a, b) => b.result_cents - a.result_cents);
  const sum = (k) => list.reduce((s, x) => s + (x[k] || 0), 0);
  const act = sum('active_days');
  return {
    from, to: end, days: days(from, end),
    list,
    adiantamentos: online.adiantamentos, // 183 (P-54): reservas pagas online ainda sem carro retirado (fora da receita)
    totals: {
      vehicles: list.length, revenue_cents: sum('revenue_cents'), costs_cents: sum('costs_cents'), result_cents: sum('result_cents'),
      maintenance_cents: sum('maintenance_cents'), stock_parts_cents: sum('stock_parts_cents'), supplier_cents: sum('supplier_cents'), fines_cents: sum('fines_cents'), fixed_cents: sum('fixed_cents'),
      fuel_cents: sum('fuel_cents'), tolls_cents: sum('tolls_cents'), tolls_pending_cents: sum('tolls_pending_cents'),
      tires_cents: sum('tires_cents'), warranty_os_cents: sum('warranty_os_cents'),
      insurance_cents: sum('insurance_cents'), vehicle_taxes_cents: sum('vehicle_taxes_cents'), docs_cents: sum('docs_cents'),
      fines_pending_cents: sum('fines_pending_cents'), occupancy: act ? sum('rented_days') / act : 0, km: sum('km'),
      prejuizo: list.filter((x) => x.result_cents < 0 && (x.revenue_cents || x.costs_cents)).length,
      sem_receita: list.filter((x) => x.missing.revenue).length, sem_custo_fixo: list.filter((x) => x.missing.fixed).length,
      // 183 (P-54): reservas pagas online — o que virou receita de carro, o que ainda é adiantamento (fora da receita) e o que já estava contado
      revenue_reserva_online_cents: sum('revenue_reserva_online_cents'),
      adiantamento_clientes_cents: online.adiantamentoCents, adiantamento_clientes_n: online.adiantamentos.length,
      reserva_online_ja_contada_cents: online.jaContadaCents,
    },
  };
}

/**
 * 183 (P-54, decisão do dono de 22/12/2026): pagamentos ONLINE de reserva do período (lançamento source 'reserva_online',
 * não cancelado — o estorno no gateway cancela o lançamento, src/fin-reserva-online.js).
 *  - Reserva COM carro utilizado (primeira saída 'locacao' ligada ao pedido): o valor pago é receita desse carro, MENOS o
 *    que já entra por outro caminho da mesma reserva — o valor da locação lançado nas saídas do pedido e as faturas do
 *    pedido/contrato cuja cobrança tem placa (nunca fica negativo). Assim não conta em dobro.
 *  - Reserva SEM carro utilizado: adiantamento de cliente — fica no total separado, fora da receita de qualquer carro.
 * opts.only = carros visíveis (restrito); opts.units = unidades visíveis (restrito ou filtro de regional), usadas para o
 * adiantamento (pela unidade do lançamento); com `only` e sem `units`, o adiantamento não é mostrado.
 * Só leitura. A classificação contábil do adiantamento é do contador (pendência).
 */
export function reservaOnline(companyId, from, end, { only = null, units } = {}) {
  const out = { porCarro: new Map(), adiantamentos: [], adiantamentoCents: 0, jaContadaCents: 0 };
  if (!has('fin_entries') || !has('payments') || !has('fleet_uses') || !hasColumn('fleet_uses', 'reservation_id')) return out;
  const unitCol = hasColumn('fin_entries', 'unit_id') ? 'e.unit_id' : 'NULL';
  const rows = db.prepare(`SELECT e.id, e.amount_cents, ${unitCol} AS unit_id, e.ref, p.request_id, COALESCE(e.due_date, date(e.created_at, 'unixepoch', '-4 hours')) AS dia
    FROM fin_entries e JOIN payments p ON p.company_id = e.company_id AND e.source_ref = 'pagamento:' || p.id
    WHERE e.company_id = ? AND e.source = 'reserva_online' AND e.status != 'cancelado'
      AND COALESCE(e.due_date, date(e.created_at, 'unixepoch', '-4 hours')) BETWEEN ? AND ?`).all(companyId, from, end);
  if (!rows.length) return out;
  const usoDe = db.prepare("SELECT vehicle_id FROM fleet_uses WHERE company_id = ? AND reservation_id = ? AND kind = 'locacao' ORDER BY id LIMIT 1").pluck();
  const saidas = db.prepare('SELECT COALESCE(SUM(amount_cents), 0) FROM fleet_uses WHERE company_id = ? AND reservation_id = ?').pluck();
  // 208: a fatura de encerramento do RAC (Faturamento › A faturar) JÁ ABATE o pagamento online do pedido (item
  // "Pagamento recebido no pedido"): a cobrança dela é só o que FALTOU (km excedente, combustível…), valor a MAIS do
  // que foi pago online — não é o mesmo dinheiro. Antes ela era descontada do pagamento online como "já contada" e o
  // carro perdia essa receita (pagou R$ 952,26 online + fatura de R$ 288,00 do fechamento → o carro ficava com
  // R$ 952,26 em vez de R$ 1.240,26). Só é "já contada" a fatura que NÃO abateu o pagamento (cobra a locação inteira).
  const semAbatimento = has('invoice_drafts') && has('invoice_draft_items')
    ? ` AND NOT EXISTS (SELECT 1 FROM invoice_drafts d JOIN invoice_draft_items di ON di.draft_id = d.id AND di.company_id = d.company_id
            WHERE d.company_id = i.company_id AND d.invoice_id = i.id AND di.kind = 'deducao' AND di.origin_type = 'payment'
              AND di.origin_id IN (SELECT p2.id FROM payments p2 WHERE p2.company_id = i.company_id AND p2.request_id = ?))`
    : '';
  const faturas = has('invoices') && hasColumn('invoices', 'fin_entry_id') && hasColumn('invoices', 'reservation_id')
    ? db.prepare(`SELECT COALESCE(SUM(f.amount_cents), 0) FROM invoices i JOIN fin_entries f ON f.id = i.fin_entry_id AND f.company_id = i.company_id
        WHERE i.company_id = ? AND i.status <> 'cancelada' AND f.status != 'cancelado' AND f.plate IS NOT NULL
          AND (i.reservation_id = ? OR i.contract_id IN (SELECT k.id FROM contracts k WHERE k.company_id = i.company_id AND k.reservation_id = ?))${semAbatimento}`).pluck()
    : null;
  const pagoPorReserva = new Map();
  for (const e of rows) { const g = pagoPorReserva.get(e.request_id) || { cents: 0, rows: [] }; g.cents += e.amount_cents; g.rows.push(e); pagoPorReserva.set(e.request_id, g); }
  for (const [rid, g] of pagoPorReserva) {
    const vid = usoDe.get(companyId, rid);
    if (vid == null) { // ainda sem carro retirado: adiantamento de cliente
      if (only && units === undefined) continue;
      for (const e of g.rows) {
        if (Array.isArray(units) && !(e.unit_id != null && units.includes(e.unit_id))) continue;
        out.adiantamentos.push({ fin_entry_id: e.id, reserva: e.ref || null, amount_cents: e.amount_cents, date: e.dia, unit_id: e.unit_id ?? null });
        out.adiantamentoCents += e.amount_cents;
      }
      continue;
    }
    if (only && !only.has(vid)) continue;
    const jaContado = Math.min(g.cents, saidas.get(companyId, rid) + (faturas ? faturas.get(...[companyId, rid, rid, ...(semAbatimento ? [rid] : [])]) : 0));
    out.jaContadaCents += jaContado;
    if (g.cents - jaContado > 0) out.porCarro.set(vid, (out.porCarro.get(vid) || 0) + g.cents - jaContado);
  }
  return out;
}

/**
 * 107: custo de pneus por carro no período (Map vehicle_id → centavos), sem contar em dobro:
 *  - compra do pneu cadastrado à mão (sem stock_item_id): na 1ª montagem do pneu (vida 0);
 *  - pneu vindo do Estoque/Compras: nada aqui (o custo entra pela saída do estoque para o carro);
 *  - recapagem (custo do retorno): na 1ª montagem do pneu depois dela;
 *  - conserto com o pneu montado (move com vehicle_id): no carro, na data do conserto.
 */
export function tireCosts(companyId, from, end) {
  const out = new Map();
  if (!has('fleet_tire_moves')) return out;
  const fromStock = db.prepare("SELECT 1 FROM pragma_table_info('fleet_tires') WHERE name = 'stock_item_id'").get();
  const add = (vid, c) => { if (vid && c > 0) out.set(vid, (out.get(vid) || 0) + c); };
  const mounts = db.prepare(`SELECT m.tire_id, m.vehicle_id, m.date, m.life, m.at, m.id, t.purchase_cents${fromStock ? ', t.stock_item_id' : ', NULL AS stock_item_id'}
    FROM fleet_tire_moves m JOIN fleet_tires t ON t.id = m.tire_id WHERE m.company_id = ? AND m.action = 'montagem' AND m.date BETWEEN ? AND ?`).all(companyId, from, end);
  const firstInLife = db.prepare("SELECT id FROM fleet_tire_moves WHERE tire_id = ? AND action = 'montagem' AND life = ? ORDER BY at, id LIMIT 1").pluck();
  const recap = db.prepare("SELECT COALESCE(SUM(cost_cents), 0) FROM fleet_tire_moves WHERE tire_id = ? AND action = 'recapagem_retorno' AND life = ?").pluck();
  for (const m of mounts) {
    if (firstInLife.get(m.tire_id, m.life) !== m.id) continue;
    if (m.life === 0) { if (!m.stock_item_id) add(m.vehicle_id, m.purchase_cents || 0); } else add(m.vehicle_id, recap.get(m.tire_id, m.life) || 0);
  }
  for (const r of db.prepare("SELECT vehicle_id, SUM(cost_cents) AS c FROM fleet_tire_moves WHERE company_id = ? AND action = 'conserto' AND vehicle_id IS NOT NULL AND date BETWEEN ? AND ? GROUP BY vehicle_id").all(companyId, from, end)) add(r.vehicle_id, r.c || 0);
  return out;
}
