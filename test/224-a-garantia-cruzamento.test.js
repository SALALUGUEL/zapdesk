// Frente 224 (P-222a) — cruzamento de garantias com ordens de serviço por carro, agora com teto e sem preparar uma
// consulta nova a cada par (era isso que levava o servidor a mais de 7 GB com 1.003 garantias × 606 OS num carro).
//   1) Volumes normais: o resultado é IDÊNTICO ao do cálculo antigo (copiado aqui como referência), na mesma ordem —
//      por OS, na lista "defeito que voltou" e na pendência do carro.
//   2) Volume num carro só: poucas consultas preparadas (ANTES: 4 por par garantia × OS), memória estável, e o teto
//      avisa (`total`, `cortada`, "e mais N").
// Módulos direto no banco temporário, sem rede. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f224-garantia-'));
let db, f, gar, ordens;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1, permissions: '[]' } };
const t = Math.floor(Date.now() / 1000);
let hoje;
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

function ins(table, row) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  const data = { ...row };
  for (const c of cols) {
    if (c.pk || c.name in data || !c.notnull || c.dflt_value != null) continue;
    data[c.name] = /INT/i.test(c.type) ? 0 : 'x';
  }
  const k = Object.keys(data);
  return Number(db.prepare(`INSERT INTO ${table} (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`).run(...k.map((x) => data[x])).lastInsertRowid);
}
const OPEN_OS = ['aberta', 'orcamento', 'aprovada', 'em_execucao'];

// ---------------------------------------------------------------- o cálculo ANTIGO (referência, copiado do código de antes)
const STOP = new Set(['troca', 'trocar', 'servico', 'servicos', 'revisao', 'substituicao', 'substituir', 'conserto', 'reparo', 'verificacao', 'verificar', 'mao de obra', 'peca', 'pecas', 'dianteiro', 'dianteira', 'traseiro', 'traseira', 'esquerdo', 'esquerda', 'direito', 'direita', 'barulho', 'ruido', 'problema', 'carro', 'veiculo', 'original', 'novo', 'nova', 'completo', 'completa', 'jogo', 'kit']);
const norm = (s) => ` ${String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
function defectMatchAntigo(x, text) {
  const tx = norm(text);
  const cat = gar.CATEGORIES[x.category];
  if (cat && x.category !== 'outro') {
    const w = cat.words.find((word) => tx.includes(` ${word}`));
    if (w) return `mesmo sistema (${cat.label}: "${w}")`;
  }
  const words = norm(`${x.description} ${x.keywords || ''}`).trim().split(' ').filter((w) => w.length >= 4 && !STOP.has(w));
  const hit = words.find((w) => tx.includes(` ${w}`));
  return hit ? `mesma peça/serviço ("${hit}")` : null;
}
let visao; // id da garantia → a garantia completa, como a tela recebe (sem placa/carro)
const osTextAntigo = (w) => [w.problem, ...db.prepare('SELECT description FROM fleet_work_order_items WHERE work_order_id = ? AND removed_at IS NULL').pluck().all(w.id)].join(' ');
function hitsAntigo(cid, w) {
  const text = osTextAntigo(w);
  return db.prepare("SELECT * FROM fleet_warranties WHERE company_id = ? AND vehicle_id = ? AND status = 'ativa' AND COALESCE(work_order_id, 0) <> ?").all(cid, w.vehicle_id, w.id)
    .filter((x) => gar.inForce(x, w.opened_date, w.km))
    .map((x) => {
      const reason = defectMatchAntigo(x, text);
      if (!reason) return null;
      const claim = db.prepare('SELECT * FROM fleet_warranty_claims WHERE warranty_id = ? AND work_order_id = ?').get(x.id, w.id) || null;
      return { warranty: visao.get(x.id), reason, claim: claim ? { ...claim, status_label: gar.CLAIM_STATUS[claim.status] } : null };
    }).filter(Boolean);
}
function pendingAntigo(cid) {
  const out = [];
  for (const w of db.prepare(`SELECT * FROM fleet_work_orders WHERE company_id = ? AND status IN (${OPEN_OS.map(() => '?').join(',')})`).all(cid, ...OPEN_OS)) {
    for (const h of hitsAntigo(cid, w)) if (!h.claim) out.push({ work_order_id: w.id, os_code: ordens.osNumber(w.number), vehicle_id: w.vehicle_id, plate: w.plate, problem: w.problem, opened_date: w.opened_date, warranty: h.warranty, reason: h.reason });
  }
  return out;
}
function pendenciaCarroAntiga(v) {
  const out = [];
  for (const w of db.prepare(`SELECT * FROM fleet_work_orders WHERE vehicle_id = ? AND status IN (${OPEN_OS.map(() => '?').join(',')}) ORDER BY id`).all(v.id, ...OPEN_OS)) {
    const hits = hitsAntigo(v.company_id, w).filter((h) => !h.claim);
    if (hits.length) out.push({ kind: 'garantia', level: 'vencido', text: `${ordens.osNumber(w.number)} pode estar na garantia: ${hits.map((h) => h.warranty.description).join(', ')}` });
  }
  return out;
}
const carregarVisao = () => {
  const r = gar.listWarranties(1, admin, { status: 'todas' });
  assert.equal(r.cortada, false, 'a base de comparação cabe inteira na lista');
  visao = new Map(r.list.map(({ plate, car, brand, model, ...x }) => [x.id, x]));
};

// ---------------------------------------------------------------- base de exemplo (fictícia)
const PECAS = [
  ['Pastilha de freio dianteira', 'freios', null], ['Amortecedor traseiro', 'suspensao', 'batida seca'], ['Bomba de combustível', 'injecao', null],
  ['Compressor do ar', 'ar_condicionado', 'gelando pouco'], ['Película dos vidros', 'outro', 'insulfilm bolhas'], ['Bateria 60 Ah', 'eletrica', null],
  ['Radiador', 'arrefecimento', 'vazamento'], ['Kit embreagem', 'transmissao', 'trepidação'], ['Tapete borracha', 'outro', null], ['Alinhamento', 'pneus', 'puxando'],
];
const PROBLEMAS = ['Freio fazendo barulho ao frear', 'Carro puxando para a direita', 'Ar não está gelando, compressor fazendo ruído', 'Bolhas no insulfilm do vidro traseiro',
  'Bateria descarregando', 'Vazamento de água, radiador', 'Trepidação ao sair', 'Revisão de rotina', 'Tapete rasgado', 'Luz da injeção acesa, bomba fraca'];

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  f = await import('../src/frota/store.js');
  gar = await import('../src/frota/garantia.js');
  ordens = await import('../src/frota/ordens.js');
  hoje = f.today();
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (1, 'Admin', 'f224a', 'x', 'admin', 1)").run();
  let numero = 100;
  for (let i = 0; i < 90; i += 1) {
    const v = f.createVehicle(1, admin, { plate: `GAR${i % 10}B${String(i).padStart(2, "0")}`, brand: 'Fiat', model: 'Argo', km: 20000 + i * 1000 });
    const osAntiga = ins('fleet_work_orders', { company_id: 1, vehicle_id: v.id, number: numero++, plate: v.plate, status: 'concluida', opened_date: addDays(hoje, -90), finished_date: addDays(hoje, -80), km: 15000, problem: 'Serviço anterior', created_by: 1, created_at: t, updated_at: t });
    const garantias = [];
    for (let k = 0; k < (i % 7); k += 1) { // de 0 a 6 garantias por carro
      const [desc, cat, chaves] = PECAS[(i + k * 3) % PECAS.length];
      const vencida = (i + k) % 5 === 0; const porKm = (i + k) % 4 === 1;
      garantias.push(ins('fleet_warranties', { company_id: 1, vehicle_id: v.id, work_order_id: k % 3 === 2 ? null : osAntiga, kind: 'peca', description: desc, category: cat, keywords: chaves,
        supplier_name: k % 2 ? 'Oficina Exemplo' : null, start_date: addDays(hoje, -80), start_km: 15000, months: porKm ? null : 6, km_limit: porKm ? 10000 : null,
        end_date: porKm ? null : addDays(hoje, vencida ? -5 : 100), end_km: porKm ? (vencida ? 15500 : 25000 + i * 1000) : null, status: (i + k) % 9 === 0 ? 'cancelada' : 'ativa', created_at: t, updated_at: t }));
    }
    for (let k = 0; k < (i % 4); k += 1) { // de 0 a 3 OS por carro, uma delas fechada
      const w = ins('fleet_work_orders', { company_id: 1, vehicle_id: v.id, number: numero++, plate: v.plate, status: k === 2 ? 'concluida' : OPEN_OS[(i + k) % OPEN_OS.length], opened_date: addDays(hoje, -k), km: 20000 + i * 1000,
        problem: PROBLEMAS[(i + k * 2) % PROBLEMAS.length], created_by: 1, created_at: t, updated_at: t });
      if ((i + k) % 3 === 0) ins('fleet_work_order_items', { work_order_id: w, kind: 'peca', description: PECAS[(i + k) % PECAS.length][0], created_at: t });
      if (i % 11 === 3 && k === 0) ins('fleet_warranties', { company_id: 1, vehicle_id: v.id, work_order_id: w, kind: 'peca', description: 'Pastilha de freio', category: 'freios', start_date: addDays(hoje, -1), months: 3, end_date: addDays(hoje, 90), status: 'ativa', created_at: t, updated_at: t });
    }
  }
});

test('volume normal: garantias que batem com cada OS, lista "defeito que voltou" e pendência do carro iguais ao cálculo antigo', () => {
  const todas = db.prepare('SELECT * FROM fleet_work_orders WHERE company_id = 1 ORDER BY id').all();
  // decisões já tomadas em algumas das OS que batem (acionada / não é o mesmo defeito), para o cruzamento trazê-las
  let decididas = 0;
  for (const w of todas.filter((x) => OPEN_OS.includes(x.status))) {
    const x = db.prepare("SELECT * FROM fleet_warranties WHERE vehicle_id = ? AND status = 'ativa' AND COALESCE(work_order_id, 0) <> ?").all(w.vehicle_id, w.id)
      .find((g) => gar.inForce(g, w.opened_date, w.km) && defectMatchAntigo(g, osTextAntigo(w)));
    if (!x || decididas >= 4) continue;
    ins('fleet_warranty_claims', { company_id: 1, warranty_id: x.id, work_order_id: w.id, status: decididas % 2 ? 'descartado' : 'acionada', note: 'decidido', created_by: 1, created_at: t });
    decididas += 1;
  }
  assert.equal(decididas, 4);
  carregarVisao();
  let comHit = 0; let comDecisao = 0;
  for (const w of todas) {
    const antes = hitsAntigo(1, w);
    const depois = gar.hitsForOrder(1, w);
    assert.deepEqual([...depois], antes, `OS ${w.number}`);
    assert.equal(depois.total, antes.length); assert.equal(depois.cortada, false);
    if (antes.length) comHit += 1;
    if (antes.some((h) => h.claim)) comDecisao += 1;
    // o bloco da OS na tela
    const bloco = gar.orderWarranty(1, admin, w.id);
    assert.deepEqual(bloco.hits, antes); assert.equal(bloco.hits_total, antes.length); assert.equal(bloco.hits_cortada, false);
  }
  assert.ok(comHit >= 10 && comDecisao === 4, `a base exercita o cruzamento (${comHit} OS com garantia, ${comDecisao} com decisão)`);

  const pendAntes = pendingAntigo(1);
  assert.ok(pendAntes.length >= 8, 'há defeitos que voltaram na base');
  assert.deepEqual(gar.pendingAlerts(1), pendAntes);
  const tela = gar.listWarranties(1, admin, {});
  assert.deepEqual(tela.alerts, pendAntes); assert.equal(tela.alerts_total, pendAntes.length); assert.equal(tela.alerts_cortada, false);

  // pendência do carro, na ficha (carro a carro) e na lista (em lote)
  const lista = f.listVehicles(1);
  let carrosComPend = 0;
  for (const v of db.prepare('SELECT * FROM fleet_vehicles WHERE company_id = 1 ORDER BY id').all()) {
    const esperado = pendenciaCarroAntiga(v);
    assert.deepEqual(f.alertsOf(v).alerts.filter((a) => a.kind === 'garantia'), esperado, `ficha ${v.plate}`);
    assert.deepEqual(lista.find((x) => x.id === v.id).alerts.filter((a) => a.kind === 'garantia'), esperado, `lista ${v.plate}`);
    if (esperado.length) carrosComPend += 1;
  }
  assert.ok(carrosComPend >= 5, 'há carros com a pendência de garantia');
  // defectMatch continua público e igual
  for (const x of db.prepare('SELECT * FROM fleet_warranties').all()) for (const p of PROBLEMAS) assert.equal(gar.defectMatch(x, p), defectMatchAntigo(x, p));
});

test('muitas garantias e muitas OS num carro só: poucas consultas preparadas, memória estável e teto avisado', () => {
  const G = 300; const O = 250; // 75.000 pares que batem
  const v = f.createVehicle(1, admin, { plate: 'VOL2C24', brand: 'Fiat', model: 'Mobi', km: 30000 });
  db.transaction(() => {
    for (let i = 0; i < G; i += 1) ins('fleet_warranties', { company_id: 1, vehicle_id: v.id, kind: 'peca', description: `Pastilha de freio lote ${i}`, category: 'freios', start_date: '2020-01-01', months: 999, end_date: '2099-01-01', status: 'ativa', created_at: t, updated_at: t });
    for (let i = 0; i < O; i += 1) ins('fleet_work_orders', { company_id: 1, vehicle_id: v.id, number: 5000 + i, plate: v.plate, status: 'aberta', opened_date: hoje, problem: `Freio com barulho ${i}`, created_by: 1, created_at: t, updated_at: t });
  })();
  const pendOutros = pendingAntigo(1).filter((a) => a.vehicle_id !== v.id).length; // o que já havia (carros do teste anterior)

  const orig = db.prepare.bind(db);
  let preparadas = 0;
  db.prepare = (sql) => { preparadas += 1; return orig(sql); };
  const rss0 = process.memoryUsage().rss; const t0 = performance.now();
  let lista, tela, bloco;
  try {
    lista = f.listVehicles(1);
    tela = gar.listWarranties(1, admin, { vehicle_id: v.id });
    bloco = gar.orderWarranty(1, admin, db.prepare('SELECT id FROM fleet_work_orders WHERE number = 5000').pluck().get());
  } finally { db.prepare = orig; }
  const ms = performance.now() - t0; const cresceuMb = (process.memoryUsage().rss - rss0) / 1048576;
  // ANTES: 4 consultas preparadas por par (75.000 pares → mais de 300.000 em cada uma das três chamadas) e mais de 1 GB
  assert.ok(preparadas < 3000, `consultas preparadas: ${preparadas}`);
  assert.ok(cresceuMb < 300, `memória cresceu ${Math.round(cresceuMb)} MB`);
  assert.ok(ms < 15000, `levou ${Math.round(ms)} ms`);

  // pendência do carro: até TETO_OS_CARRO ordens, cada uma com até TETO_HITS nomes e "e mais N"; uma linha diz que há mais ordens
  const pend = lista.find((x) => x.id === v.id).alerts.filter((a) => a.kind === 'garantia');
  assert.equal(pend.length, gar.TETO_OS_CARRO + 1);
  assert.match(pend[0].text, new RegExp(`^OS.* pode estar na garantia: Pastilha de freio lote 0, .* e mais ${G - gar.TETO_HITS}$`));
  assert.equal(pend[0].text.split(', ').length, gar.TETO_HITS);
  assert.match(pend.at(-1).text, /só as 200 primeiras ordens de serviço em aberto deste carro foram conferidas/);
  assert.equal(pend.at(-1).level, 'info');

  // aba Garantias: até TETO_ALERTAS linhas, com o total de verdade
  assert.equal(tela.alerts.length, gar.TETO_ALERTAS);
  assert.equal(tela.alerts_total, G * O + pendOutros);
  assert.equal(tela.alerts_cortada, true);
  assert.ok(tela.alerts.every((a) => a.warranty.validity === 'vigente' && a.reason), 'cada linha traz a garantia completa');

  // bloco da OS: até TETO_HITS, com o total
  assert.equal(bloco.hits.length, gar.TETO_HITS); assert.equal(bloco.hits_total, G); assert.equal(bloco.hits_cortada, true);
});

test('o teto não esconde o que falta decidir atrás do que já foi decidido', () => {
  const v = db.prepare("SELECT * FROM fleet_vehicles WHERE plate = 'VOL2C24'").get();
  const w = db.prepare('SELECT * FROM fleet_work_orders WHERE number = 5001').get();
  const ids = db.prepare('SELECT id FROM fleet_warranties WHERE vehicle_id = ? ORDER BY id').pluck().all(v.id);
  db.transaction(() => { for (const id of ids.slice(0, 290)) ins('fleet_warranty_claims', { company_id: 1, warranty_id: id, work_order_id: w.id, status: 'descartado', note: 'outro defeito', created_by: 1, created_at: t }); })();
  const pendentes = gar.hitsForOrder(1, w, { semDecisao: true });
  assert.equal(pendentes.length, 10); assert.equal(pendentes.total, 10); assert.equal(pendentes.cortada, false);
  assert.deepEqual(pendentes.map((h) => h.warranty.id), ids.slice(290));
  const texto = f.alertsOf(v).alerts.find((a) => a.text.startsWith(ordens.osNumber(w.number)));
  assert.equal(texto.text.split(', ').length, 10, 'a pendência do carro lista as 10 que faltam decidir');
  assert.doesNotMatch(texto.text, /e mais/);
});

test('pessoa restrita a uma unidade: os defeitos que voltaram contam só os carros dela', () => {
  const un = ins('units', { company_id: 1, name: 'Unidade 224', created_at: t });
  const outro = db.prepare("SELECT id FROM fleet_vehicles WHERE plate LIKE 'GAR%' ORDER BY id LIMIT 1 OFFSET 5").pluck().get();
  const doRestrito = db.prepare("SELECT vehicle_id FROM fleet_work_orders WHERE status = 'aberta' AND plate LIKE 'GAR%'").pluck().all();
  db.prepare(`UPDATE fleet_vehicles SET unit_id = ? WHERE plate LIKE 'GAR%' AND id <> ?`).run(un, outro);
  const uid = ins('users', { name: 'Restrito 224', username: 'f224r', password_hash: 'x', role: 'agent', company_id: 1, permissions: JSON.stringify(['manutencao.ver']) });
  const cols = db.prepare('PRAGMA table_info(user_units)').all().map((c) => c.name);
  assert.ok(cols.includes('user_id') && cols.includes('unit_id'), 'tabela user_units');
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)').run(uid, un);
  ins('user_unit_scope', { user_id: uid, company_id: 1, restricted: 1 });
  const restrito = { type: 'user', user: db.prepare('SELECT * FROM users WHERE id = ?').get(uid) };
  const r = gar.listWarranties(1, restrito, {});
  assert.ok(doRestrito.length > 0);
  const esperado = pendingAntigo(1).filter((a) => a.plate.startsWith('GAR') && a.vehicle_id !== outro);
  assert.ok(esperado.length >= 5);
  assert.deepEqual(r.alerts, esperado, 'só os carros da unidade dela, sem o carro de volume (outra unidade)');
  assert.equal(r.alerts_total, esperado.length); assert.equal(r.alerts_cortada, false);
});
