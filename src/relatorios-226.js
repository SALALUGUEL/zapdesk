// ---------------------------------------------------------------------------
// Frente 226 — RELATÓRIOS DE SEMINOVOS E POSIÇÃO DA FROTA (manual 15 do LOCAVIA, p. 18-19), no hub de relatórios do
// 📊 BI (src/orcamento.js, REPORTS): tela, CSV, Excel e PDF já vêm do hub; nenhuma tela nova.
//
//   seminovos_a_venda       carros liberados para venda (Frota › Desmobilização › "liberar para venda")
//   seminovos_vendas        vendas de veículos do período (data da venda), com vendedor, tipo de mídia e situação
//   seminovos_por_vendedor  vendas APROVADAS do período somadas por vendedor (quantidade, carros e valor)
//   seminovos_por_midia     vendas APROVADAS do período somadas por tipo de mídia
//   posicao_frota           retrato de hoje: quantos carros em cada situação, por unidade
//
// COMISSÃO DE VENDAS: não é calculada. A SAL não tem regra de comissão cadastrada (percentual, base, quem recebe) — é
// decisão do dono. O relatório por vendedor mostra o valor vendido, que é a base para qualquer regra.
// Unidades: quem é restrito às suas unidades só recebe os carros delas (venda com carro de outra unidade não entra).
// Leitura apenas: nada é gravado. Documentação: docs/PATRIMONIO-FROTA-170.md
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { REPORTS } from './orcamento.js';
import { visibleVehicleIds } from './core/escopo.js';
import { STATUS } from './frota/store.js';
import { PATRIMONIAL } from './frota/situacao-patrimonial.js';
import { MEDIA, SALE_STATUS } from './frota/desmob-170.js';

const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const SIT = { ...STATUS, ...PATRIMONIAL };
const SEM_VENDEDOR = 'Sem vendedor informado';
const SEM_MIDIA = 'Sem tipo de mídia informado';

/** Vendas do período (pela data da venda) com os carros de cada uma; `units` = só vendas cujos carros são todos dessas unidades. */
function vendasDoPeriodo(cid, { from, to, units }, { soAprovadas = false } = {}) {
  const vis = units ? visibleVehicleIds(cid, units) : null;
  const itens = db.prepare(`SELECT i.vehicle_id, i.value_cents, v.plate FROM p170_vehicle_sale_items i JOIN fleet_vehicles v ON v.id = i.vehicle_id WHERE i.sale_id = ? AND i.removed_at IS NULL ORDER BY i.id`);
  const nomes = new Map(db.prepare('SELECT id, name FROM users WHERE company_id = ?').all(cid).map((u) => [u.id, u.name]));
  return db.prepare(`SELECT * FROM p170_vehicle_sales WHERE company_id = ? AND sale_date BETWEEN ? AND ? ${soAprovadas ? "AND status = 'aprovada'" : ''} ORDER BY sale_date, number`).all(cid, from, to)
    .map((s) => ({ ...s, itens: itens.all(s.id) }))
    .filter((s) => !vis || (s.itens.length > 0 && s.itens.every((i) => vis.has(i.vehicle_id))))
    .map((s) => ({ ...s, total_cents: s.itens.reduce((a, i) => a + i.value_cents, 0), placas: s.itens.map((i) => i.plate).join(', '),
      vendedor: (s.seller_user_id && nomes.get(s.seller_user_id)) || s.seller_name || SEM_VENDEDOR, midia: MEDIA[s.media_type] || SEM_MIDIA }));
}
/** Soma por chave: [rótulo, vendas, carros, valor]. */
function somar(vendas, chave) {
  const m = new Map();
  for (const s of vendas) { const k = s[chave]; const cur = m.get(k) || [k, 0, 0, 0]; cur[1] += 1; cur[2] += s.itens.length; cur[3] += s.total_cents; m.set(k, cur); }
  return [...m.values()].sort((a, b) => b[3] - a[3] || String(a[0]).localeCompare(String(b[0]), 'pt-BR'));
}
const NOTA_APROVADAS = 'Só vendas APROVADAS com data da venda no período (abertas, canceladas e devolvidas ficam de fora).';

const RELATORIOS_226 = [
  {
    key: 'seminovos_a_venda', module: 'Frota', title: 'Seminovos: carros disponíveis para venda', perms: ['frota.ver'], needs: 'p170_vehicle_sales',
    columns: [['Placa', 'text'], ['Modelo', 'text'], ['Ano', 'text'], ['Cor', 'text'], ['Km', 'int'], ['Liberado para venda em', 'date'], ['Dias à venda', 'int'], ['Preço pedido', 'money'], ['Descontos técnicos', 'money'], ['Preço líquido', 'money']],
    run(cid, { units }) {
      const vis = units ? visibleVehicleIds(cid, units) : null;
      const hoje = new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
      const rows = db.prepare(`SELECT d.vehicle_id, d.plate, d.asking_cents, d.ready_at, v.brand, v.model, v.year, v.km, v.color,
          (SELECT COALESCE(SUM(value_cents), 0) FROM p170_disposal_discounts x WHERE x.disposal_id = d.id AND x.removed_at IS NULL) AS tech
        FROM fleet_disposals d JOIN fleet_vehicles v ON v.id = d.vehicle_id WHERE d.company_id = ? AND d.ready_at IS NOT NULL AND d.status IN ('planejada','anunciada','proposta_aceita') ORDER BY d.ready_at`).all(cid)
        .filter((r) => !vis || vis.has(r.vehicle_id))
        .map((r) => {
          const dia = new Date((r.ready_at - 4 * 3600) * 1000).toISOString().slice(0, 10);
          return [r.plate, [r.brand, r.model].filter(Boolean).join(' '), r.year ? String(r.year) : '', r.color || '', r.km ?? 0, dia, Math.max(0, Math.round((Date.parse(hoje) - Date.parse(dia)) / 86400000)), r.asking_cents ?? 0, r.tech, Math.max(0, (r.asking_cents ?? 0) - r.tech)];
        });
      return { rows, chart: rows.map((r) => ({ label: r[0], value: r[9] / 100 })).slice(0, 15), note: 'Retrato de hoje (o período não se aplica): carros com a desmobilização liberada para venda e ainda não vendidos. Preço líquido = preço pedido menos os descontos técnicos da pré-venda.' };
    },
  },
  {
    key: 'seminovos_vendas', module: 'Frota', title: 'Seminovos: vendas de veículos do período', perms: ['frota.ver'], needs: 'p170_vehicle_sales',
    columns: [['Venda', 'text'], ['Data da venda', 'date'], ['Situação', 'text'], ['Comprador', 'text'], ['Placas', 'text'], ['Carros', 'int'], ['Vendedor', 'text'], ['Tipo de mídia', 'text'], ['Valor dos veículos', 'money']],
    run(cid, f) {
      const rows = vendasDoPeriodo(cid, f).map((s) => [`CV${String(s.number).padStart(6, '0')}`, s.sale_date, SALE_STATUS[s.status] || s.status, s.customer_name, s.placas, s.itens.length, s.vendedor, s.midia, s.total_cents]);
      return { rows, chart: [], note: 'Todas as vendas com data no período, em qualquer situação. O total de cada situação está nos relatórios por vendedor e por tipo de mídia (só as aprovadas).' };
    },
  },
  {
    key: 'seminovos_por_vendedor', module: 'Frota', title: 'Seminovos: vendas aprovadas por vendedor (base para comissão)', perms: ['frota.ver'], needs: 'p170_vehicle_sales',
    columns: [['Vendedor', 'text'], ['Vendas', 'int'], ['Carros', 'int'], ['Valor vendido', 'money']],
    run(cid, f) {
      const rows = somar(vendasDoPeriodo(cid, f, { soAprovadas: true }), 'vendedor');
      return { rows, chart: rows.map((r) => ({ label: r[0], value: r[3] / 100 })).slice(0, 15), note: `${NOTA_APROVADAS} A comissão não é calculada: a regra de comissão (percentual, base e quem recebe) ainda não foi definida pelo dono; o valor vendido é a base para aplicá-la.` };
    },
  },
  {
    key: 'seminovos_por_midia', module: 'Frota', title: 'Seminovos: vendas aprovadas por tipo de mídia', perms: ['frota.ver'], needs: 'p170_vehicle_sales',
    columns: [['Tipo de mídia', 'text'], ['Vendas', 'int'], ['Carros', 'int'], ['Valor vendido', 'money']],
    run(cid, f) {
      const rows = somar(vendasDoPeriodo(cid, f, { soAprovadas: true }), 'midia');
      return { rows, chart: rows.map((r) => ({ label: r[0], value: r[3] / 100 })).slice(0, 15), note: `${NOTA_APROVADAS} O tipo de mídia é o informado na venda (Frota › Venda de veículos).` };
    },
  },
  {
    key: 'posicao_frota', module: 'Frota', title: 'Posição da frota: carros por situação e unidade (hoje)', perms: ['frota.ver'], needs: 'fleet_vehicles',
    columns: [['Unidade', 'text'], ['Situação', 'text'], ['Carros', 'int'], ['Placas', 'text']],
    run(cid, { units }) {
      const vis = units ? visibleVehicleIds(cid, units) : null;
      const unidades = new Map(has('units') ? db.prepare('SELECT id, name FROM units WHERE company_id = ?').all(cid).map((u) => [u.id, u.name]) : []);
      const m = new Map();
      for (const v of db.prepare('SELECT id, plate, status, unit_id FROM fleet_vehicles WHERE company_id = ? ORDER BY plate').all(cid)) {
        if (vis && !vis.has(v.id)) continue;
        const un = v.unit_id ? (unidades.get(v.unit_id) || `Unidade ${v.unit_id}`) : 'Sem unidade';
        const k = `${un}\u0000${v.status}`;
        const cur = m.get(k) || [un, SIT[v.status] || v.status, 0, []];
        cur[2] += 1; cur[3].push(v.plate); m.set(k, cur);
      }
      const ordem = Object.keys(SIT);
      const rows = [...m.entries()].sort(([a], [b]) => { const [ua, sa] = a.split('\u0000'); const [ub, sb] = b.split('\u0000'); return ua.localeCompare(ub, 'pt-BR') || ordem.indexOf(sa) - ordem.indexOf(sb); })
        .map(([, r]) => [r[0], r[1], r[2], r[3].join(', ')]);
      const porSit = new Map();
      for (const r of rows) porSit.set(r[1], (porSit.get(r[1]) || 0) + r[2]);
      return { rows, chart: [...porSit.entries()].map(([label, value]) => ({ label, value })), chart_unit: 'carros', note: 'Retrato de hoje (o período não se aplica): a situação é a do cadastro do carro na 🚗 Frota. Inclui os vendidos e os inativos.' };
    },
  },
];
for (const r of RELATORIOS_226) if (!REPORTS.some((x) => x.key === r.key)) REPORTS.push(r);
export const CHAVES_RELATORIOS_226 = RELATORIOS_226.map((r) => r.key);
