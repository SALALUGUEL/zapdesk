// Frente 199 (P-198a) — nenhuma data sai crua (número de segundos ou AAAA-MM-DD) em tela ou exportação.
// Dados FICTÍCIOS, sem rede. Servidor de verdade para as rotas; a tela é exercitada com o código REAL de public/
// (public/ds.js carregado num contexto isolado e a linha da tabela tirada de public/faturamento-completo.js).
//  1. dsDate/dsDateTime (public/ds.js): data em segundos, em milissegundos e em texto viram dd/mm/aaaa (fuso America/Cuiaba).
//  2. Faturamento › A faturar › "Contratos RAC encerrados": a rota devolve o período em segundos e a coluna Período da tela
//     mostra dd/mm/aaaa — falha se a tela voltar a mostrar o número.
//  3. Exportações e avisos do servidor que saíam em AAAA-MM-DD: Excel dos contratos do Fleet, agenda do plano de manutenção,
//     avisos de conflito de carro na reserva.
//  4. Varredura: telas que mostravam data crua (ligações › multa, rotinas financeiras) e o padrão que causou o defeito.
// Lê só public/, src/ e test/ (o que existe na imagem do servidor). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-199-datas-'));

let db, server, base;
const admin = { id: 1, name: 'Ana Administradora', role: 'admin', company_id: 1, permissions: '[]' };
const now = () => Math.floor(Date.now() / 1000);
const INICIO = 1798214400; // 25/12/2026 em Cuiabá — o exemplo do defeito relatado
const FIM = 1798560000; // 29/12/2026
const ler = (f) => fs.readFileSync(f, 'utf8');
const CRU = /\b1[5-9]\d{8}\b|\b\d{4}-\d{2}-\d{2}\b/; // número de segundos (2017–2033) ou AAAA-MM-DD

/** public/ds.js de verdade, num contexto isolado (sem navegador): só as funções de formatação são usadas. */
function carregarDs() {
  const oco = new Proxy(function () {}, { get: () => oco, apply: () => oco, construct: () => oco });
  const window = {};
  vm.runInNewContext(ler('public/ds.js'), { window, document: oco, navigator: oco, MutationObserver: oco, console, setTimeout, clearTimeout, Intl, Date, Number, String, Math, JSON, Promise, Array, Object, RegExp, isNaN });
  return window;
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (1, ?, 'u199d-1', 'x', 'admin', 1, '[]')").run(admin.name);
  (await import('../src/empresas.js')).defaultEntity(1);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { req.user = admin; next(); };
  app.use('/api/faturamento', (await import('../src/faturamento-completo.js')).faturamentoCompletoRouter({ auth }));
  app.use('/api/fleet-master', (await import('../src/fleet-master/routes.js')).fleetMasterRouter({ auth }));
  app.use('/api/frota-patrimonio', (await import('../src/frota/p170-routes.js')).frotaPatrimonioRouter({ auth }));
  await new Promise((ok) => { server = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });
const get = async (url) => { const res = await fetch(base + url); const text = await res.text(); let body = null; try { body = JSON.parse(text); } catch { /* CSV */ } return { status: res.status, text, body }; };

// ============================================================================ 1
test('199 datas/1: dsDate e dsDateTime formatam data em segundos, milissegundos e texto (nunca devolvem o número)', () => {
  const w = carregarDs();
  assert.equal(w.dsDate(INICIO), '25/12/2026', 'segundos (número)');
  assert.equal(w.dsDate(String(FIM)), '29/12/2026', 'segundos (texto só de dígitos)');
  assert.equal(w.dsDate(INICIO * 1000), '25/12/2026', 'milissegundos');
  assert.equal(w.dsDate('2026-12-25'), '25/12/2026', 'AAAA-MM-DD continua valendo');
  assert.equal(w.dsDate(null), '—'); assert.equal(w.dsDate(0), '—'); assert.equal(w.dsDate(''), '—');
  // virada do dia no fuso de Cuiabá (UTC-4): 03:59 UTC ainda é o dia anterior em Cuiabá
  assert.equal(w.dsDate(Date.UTC(2027, 0, 1, 3, 59) / 1000), '31/12/2026');
  assert.equal(w.dsDate(Date.UTC(2027, 0, 1, 4, 0) / 1000), '01/01/2027');
  assert.match(w.dsDateTime(Date.UTC(2027, 0, 1, 16, 30) / 1000), /^01\/01\/2027,? 12:30$/, 'data e hora no fuso de Cuiabá');
  for (const v of [INICIO, FIM, String(INICIO), INICIO * 1000]) { assert.doesNotMatch(w.dsDate(v), /\d{5,}/); assert.doesNotMatch(w.dsDateTime(v), /\d{5,}/); }
});

// ============================================================================ 2
test('199 datas/2 (P-198a): A faturar › Contratos RAC encerrados — a coluna Período mostra dd/mm/aaaa, não o número interno da data', async () => {
  const t = now();
  db.prepare("INSERT INTO customers (company_id, name, doc, created_at, updated_at) VALUES (1, 'Cliente Ficticio 199', '52998224725', ?, ?)").run(t, t);
  const cust = db.prepare("SELECT id FROM customers WHERE doc = '52998224725'").pluck().get();
  const rid = Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, customer_name, customer_doc, customer_id, input_json, quote_json, quote_hash, total_cents, approved_total_cents, start_at, end_at, created_by_type, created_at, updated_at)
    VALUES (1, 'RES-199-D1', 'aprovado', 'Cliente Ficticio 199', '52998224725', ?, '{}', '{}', 'h', 30000, 30000, ?, ?, 'user', ?, ?)`).run(cust, INICIO, FIM, t, t).lastInsertRowid);
  db.prepare(`INSERT INTO rent_closings (company_id, reservation_id, status, returned_at, days_contracted, days_charged, lines_json, charges_cents, credits_cents, net_cents, contracted_cents, paid_cents, sha256, closed_by, closed_at)
    VALUES (1, ?, 'fechado', ?, 4, 4, '[]', 0, 0, 0, 30000, 0, 'x', 1, ?)`).run(rid, FIM, t);

  const r = await get('/api/faturamento/a-faturar?origem=rac');
  assert.equal(r.status, 200, r.text.slice(0, 300));
  const x = r.body.list.find((i) => i.ref === 'RES-199-D1');
  assert.ok(x, 'a locação encerrada aparece em A faturar');
  assert.equal(x.inicio, INICIO, 'a rota devolve o início em segundos (contrato da rota: quem formata é a tela)');
  assert.equal(x.fim, FIM);

  // a linha da tabela, com o código REAL da tela (public/faturamento-completo.js) e o dsDate REAL (public/ds.js)
  const tela = ler('public/faturamento-completo.js');
  const m = tela.match(/if \(S\.origem === 'rac'\) return (`<tr>[^\n]*<\/tr>`);/);
  assert.ok(m, 'achei a linha da origem "Contratos RAC encerrados" na tela');
  const w = carregarDs();
  const day = (iso) => (iso ? w.dsDate(iso) : '—'); // igual ao `day` da tela
  assert.match(tela, /const day = \(iso\) => \(iso \? dsDate\(iso\) : '—'\);/, 'o `day` da tela continua sendo o dsDate');
  const linha = new Function('x', 'S', 'ck', 'blk', 'av', 'esc', 'money', 'day', `return ${m[1]};`)(x, { sel: new Set() }, '', '', '', w.dsEsc, w.dsMoney, day);
  assert.match(linha, /<small>25\/12\/2026 → 29\/12\/2026<\/small>/, linha);
  assert.ok(!linha.includes(String(INICIO)) && !linha.includes(String(FIM)), 'o número interno da data não aparece');
  assert.doesNotMatch(linha.replace(/data-fc-\w+="\d+"/g, ''), CRU, 'nenhuma data crua na linha');
  // locação sem período gravado: travessão, nunca "undefined" nem "0"
  const semPeriodo = new Function('x', 'S', 'ck', 'blk', 'av', 'esc', 'money', 'day', `return ${m[1]};`)({ ...x, inicio: null, fim: null }, { sel: new Set() }, '', '', '', w.dsEsc, w.dsMoney, day);
  assert.match(semPeriodo, /<small>— → —<\/small>/);
});

// ============================================================================ 3
test('199 datas/3: exportações e avisos do servidor saem em dd/mm/aaaa (Excel do Fleet, agenda de manutenção, conflito de carro)', async () => {
  const t = now();
  // Fleet › Faturar Contrato Master › Excel (contratos.csv)
  const ent = db.prepare('SELECT id FROM legal_entities WHERE company_id = 1 LIMIT 1').pluck().get();
  const master = Number(db.prepare(`INSERT INTO fm_masters (company_id, number, kind, description, entity_id, customer_name, customer_doc, start_date, status, created_by, created_at, updated_at)
    VALUES (1, 901, 'fleet', 'Master Ficticio 199', ?, 'Cliente Ficticio 199', '52998224725', '2027-01-01', 'aberto', 1, ?, ?)`).run(ent, t, t).lastInsertRowid);
  db.prepare(`INSERT INTO fm_contracts (company_id, master_id, seq, plate, start_at, end_at, status, created_by, created_at, updated_at)
    VALUES (1, ?, 1, 'ZZZ9D91', '2027-01-05T08:30', '2027-02-04T08:30', 'aberto', 1, ?, ?)`).run(master, t, t);
  const csv = await get('/api/fleet-master/contratos.csv');
  assert.equal(csv.status, 200, csv.text.slice(0, 300));
  const linha = csv.text.split('\n').find((l) => l.includes('ZZZ9D91'));
  assert.ok(linha, 'o contratinho está no arquivo');
  assert.match(linha, /;05\/01\/2027 08:30;04\/02\/2027 08:30;/, linha);
  assert.doesNotMatch(linha, /\d{4}-\d{2}-\d{2}/, 'sem AAAA-MM-DD no Excel');

  // Reserva › avisos de conflito do carro (saída da Frota e manutenção agendada)
  const veic = Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, status, created_at, updated_at) VALUES (1, 'ZZZ9D92', 'disponivel', ?, ?)").run(t, t).lastInsertRowid);
  db.prepare("INSERT INTO fleet_uses (company_id, vehicle_id, kind, customer_name, start_date, end_date, created_at, updated_at) VALUES (1, ?, 'locacao', 'Cliente Ficticio 199', '2026-12-24', '2026-12-30', ?, ?)").run(veic, t, t);
  db.prepare("INSERT INTO fleet_services (company_id, vehicle_id, kind, date, description, status, created_at, updated_at) VALUES (1, ?, 'revisao', '2026-12-27', 'Revisão ficticia', 'agendada', ?, ?)").run(veic, t, t);
  const { vehicleConflicts } = await import('../src/reservas-174.js');
  const conflitos = vehicleConflicts(1, veic, INICIO, FIM).map((x) => x.texto);
  assert.ok(conflitos.some((x) => /\(24\/12\/2026 a 30\/12\/2026\)/.test(x)), conflitos.join(' | '));
  assert.ok(conflitos.some((x) => /Manutenção agendada em 27\/12\/2026/.test(x)), conflitos.join(' | '));
  for (const x of conflitos) assert.doesNotMatch(x, /\d{4}-\d{2}-\d{2}/, x);

  // Patrimônio da frota › agenda do plano de manutenção (CSV): as duas colunas de data passam pelo formatador
  const agenda = await get('/api/frota-patrimonio/preventiva/agenda.csv');
  if (agenda.status === 200) for (const l of agenda.text.split('\n').slice(1)) assert.doesNotMatch(l, /\d{4}-\d{2}-\d{2}/, l);
  assert.match(ler('src/frota/plano-170.js'), /B\.brDate\(x\.predicted_date \|\| x\.due_date\), B\.brDate\(x\.last\?\.date\)\]\.map\(csvCell\)/);
  // Alienação: o histórico da quitação desfeita grava a data em dd/mm/aaaa
  assert.match(ler('src/frota/alienacao.js'), /Quitação desfeita \(era de \$\{B\.brDate\(c\.payoff_date\)\}/);
});

// ============================================================================ 4
test('199 datas/4: varredura das telas — as que mostravam data crua usam o formatador; o padrão do defeito não volta', () => {
  // Frota › multa › Defesa/recurso (Jurídico): "Gerado em" vinha em segundos
  assert.match(ler('public/ligacoes.js'), /<td>\$\{dsDate\(g\.created_at\)\}/);
  // Financeiro › rotinas e reajustes: meses e data-base vinham como AAAA-MM
  const rot = ler('public/fin-rotinas.js');
  for (const cru of ['esc(x.start_month)', 'esc(x.end_month', 'esc(p.apply_from)', 'esc(a.apply_from)', 'esc(p.minimo)']) assert.ok(!rot.includes(cru), `public/fin-rotinas.js ainda mostra ${cru}`);
  const brDate = new Function(`${rot.match(/const brDate = [^\n]+/)[0]} return brDate;`)();
  assert.equal(brDate('2027-01'), '01/2027'); assert.equal(brDate('2027-01-15'), '15/01/2027');

  // o padrão que causou o defeito: mostrar String(valor).slice(0, 10) direto na tela (só serve para value="" de <input type="date">)
  const achados = [];
  for (const f of fs.readdirSync('public').filter((x) => x.endsWith('.js'))) {
    ler(path.join('public', f)).split('\n').forEach((l, n) => {
      for (const m of l.matchAll(/esc\(String\([^()]+\)\.slice\(0, 10\)\)/g)) {
        if (!/value="\$\{$/.test(l.slice(0, m.index))) achados.push(`public/${f}:${n + 1}: ${m[0]}`);
      }
    });
  }
  assert.deepEqual(achados, [], 'data mostrada sem formatar (use dsDate)');
});
