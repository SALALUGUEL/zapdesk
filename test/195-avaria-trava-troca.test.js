// Frente 195 (P-191a) — trava da avaria em dobro (191) cobrindo o que faltava:
//   1) o carro SUBSTITUÍDO no contratinho do Fleet (a troca muda fleet_use_id: a devolução do carro que saiu fica na locação antiga);
//   2) a confirmação SIMULTÂNEA: a consulta é refeita dentro da gravação (BEGIN IMMEDIATE) e o UPDATE do encerramento
//      só vale com o contratinho ainda aberto — inclusive com dois PROCESSOS gravando no mesmo banco.
// Dados FICTÍCIOS. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-195-avaria-'));
delete process.env.SMTP_HOST; delete process.env.SMTP_URL;
const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

let db, S, f, VI, V, T, entity;
const admin = { type: 'user', user: { id: 1, name: 'U1', role: 'admin', company_id: 1, permissions: '[]' } };
let numero = 9500;
const is409 = (re) => (err) => { assert.equal(err.status, 409, err.message); assert.equal(err.code, 'AVARIA_JA_COBRADA'); assert.match(err.message, re); return true; };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  S = await import('../src/fleet-master/store.js');
  f = await import('../src/frota/store.js');
  VI = await import('../src/frota/vistoria.js');
  V = await import('../src/frota/vistoria-184.js');
  T = await import('../src/frota/avaria-trava-191.js');
  await S.loadFrota();
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (1, 'U1', 'u195a', 'x', 'admin', 1)").run();
  const t = Math.floor(Date.now() / 1000);
  db.prepare('UPDATE legal_entities SET is_default = 0 WHERE company_id = 1').run();
  entity = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Ficticia Ltda', 'SAL', '11222333000181', 1, 1, ?, ?)").run(t, t).lastInsertRowid);
});
after(() => { try { db.close(); } catch { /* já fechado */ } fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

/** Contratinho do Fleet com o carro na rua, vistoria de saída e de devolução (2 itens pioraram) na locação desse carro. */
function contratinhoComDevolucao(plate) {
  const v = f.createVehicle(1, admin, { plate, brand: 'Fiat', model: 'Strada', km: 5000 });
  const m = S.createMaster(1, admin, { number: ++numero, entity_id: entity, kind: 'fleet', customer_name: 'Empresa Cliente Ficticia', customer_doc: '11444777000161', renewal_type: 'mes_cheio' });
  S.addChild(1, admin, 'itens', m.id, { model_name: 'Fiat Strada', qty: 1, period_cents: 300000, km_cents: 0, franchise_km: 0, pickup_location: 'Matriz' });
  const item = S.masterDetail(1, admin, m.id).itens[0];
  S.addChild(1, admin, 'veiculos', item.id, { plate });
  const veh = S.masterDetail(1, admin, m.id).itens[0].vehicles.map((x) => x.id);
  const cId = S.generateContracts(1, admin, m.id, { start_at: '2026-06-01T10:00', vehicles: veh, gerar_movimentacao: 1, movement_at: '2026-06-01T10:00' }).created[0];
  const c = db.prepare('SELECT * FROM fm_contracts WHERE id = ?').get(cId);
  assert.ok(c.fleet_use_id, 'o contratinho abriu a locação na Frota');
  VI.createInspection(1, admin, v.id, { kind: 'saida', use_id: c.fleet_use_id, km: 5000, fuel: 8, items: JSON.stringify({ lataria: 'ok', estepe: 'ok' }) });
  const dev = VI.createInspection(1, admin, v.id, { kind: 'devolucao', use_id: c.fleet_use_id, km: 5600, fuel: 8, items: JSON.stringify({ lataria: { s: 'avaria', n: 'porta amassada' }, estepe: 'falta' }) });
  return { m, c, v, dev };
}
/** Troca o carro do contratinho (o carro novo existe na Frota e sai na hora). Devolve o contratinho depois da troca. */
function trocar(c, plateNova) {
  f.createVehicle(1, admin, { plate: plateNova, brand: 'Fiat', model: 'Strada', km: 900 });
  S.substituteVehicle(1, admin, c.id, { plate: plateNova, reason: 'Carro foi para a oficina (ficticio)', at: '2026-06-10T10:00', old_km: 5600, new_km: 900 });
  return db.prepare('SELECT * FROM fm_contracts WHERE id = ?').get(c.id);
}
const fechar = (extra = {}) => ({ returned_at: '2026-06-20T10:00', return_km: 1500, reason: 'Devolução ao fim do uso', ...extra });
const AVARIA = [{ description: 'Porta traseira amassada', cents: 80000 }];

test('195 troca: a troca guarda a locação do carro que saiu e o contratinho passa a ter as duas locações', () => {
  const { c } = contratinhoComDevolucao('TRC1A95');
  const depois = trocar(c, 'TRC1B95');
  assert.ok(depois.fleet_use_id && depois.fleet_use_id !== c.fleet_use_id, 'a troca abriu outra locação para o carro novo');
  assert.equal(db.prepare('SELECT old_fleet_use_id FROM fm_substitutions WHERE contract_id = ?').pluck().get(c.id), c.fleet_use_id);
  assert.deepEqual(T.locacoesDoContratinho(1, depois).sort((a, b) => a - b), [c.fleet_use_id, depois.fleet_use_id].sort((a, b) => a - b));
  assert.deepEqual(T.locacoesDoContratinho(2, depois), [depois.fleet_use_id], 'outra empresa não enxerga as trocas');
  assert.ok(db.prepare('SELECT returned_at FROM fleet_uses WHERE id = ?').pluck().get(c.fleet_use_id), 'a locação do carro que saiu foi devolvida');
});

test('195 troca: rascunho da vistoria do carro SUBSTITUÍDO → o encerramento do contratinho com avaria recusa (409); sem avaria encerra', () => {
  const { c, dev } = contratinhoComDevolucao('TRC2A95');
  const depois = trocar(c, 'TRC2B95');
  const d = V.createChargeDraft(1, admin, dev.id); // devolução do carro que saiu: locação antiga
  assert.equal(d.use_id, c.fleet_use_id);
  const onde = new RegExp(`rascunho de cobrança de avaria nº ${d.id} da vistoria nº ${dev.id} \\(TRC2A95\\)`);
  assert.throws(() => S.simulateClose(1, admin, c.id, fechar({ damages: AVARIA })), is409(onde), 'a simulação já avisa');
  assert.throws(() => S.closeContract(1, admin, c.id, fechar({ damages: AVARIA })), is409(onde));
  assert.equal(db.prepare('SELECT status FROM fm_contracts WHERE id = ?').pluck().get(c.id), 'aberto', 'nada foi gravado');
  assert.equal(db.prepare('SELECT returned_at FROM fleet_uses WHERE id = ?').pluck().get(depois.fleet_use_id), null, 'o carro novo continua na rua');
  // confirmado com cobrança avulsa viva: continua travando
  const conf = V.confirmChargeDraft(1, admin, d.id, { lines: d.lines.map((l, n) => ({ id: l.id, amount: n === 0 ? 350 : 0 })) });
  assert.throws(() => S.closeContract(1, admin, c.id, fechar({ damages: AVARIA })), is409(/já confirmado — cobrança avulsa nº \d+ em Faturamento › A faturar/));
  assert.ok(conf.lines.some((l) => l.charge_id));
  assert.equal(S.closeContract(1, admin, c.id, fechar()).status, 'fechado', 'sem avaria no encerramento, encerra');
});

test('195 troca: encerramento com avaria → a vistoria do carro SUBSTITUÍDO não gera nem confirma rascunho; reaberto, libera', () => {
  const { m, c, dev } = contratinhoComDevolucao('TRC3A95');
  trocar(c, 'TRC3B95');
  assert.equal(V.extras(1, admin, dev.id).cobranca.pode_gerar, true);
  S.closeContract(1, admin, c.id, fechar({ damages: AVARIA }));
  const onde = new RegExp(`encerramento do contratinho ${m.number}/${c.seq} \\(TRC3B95\\) do Fleet`);
  assert.throws(() => V.createChargeDraft(1, admin, dev.id), is409(onde));
  const e = V.extras(1, admin, dev.id).cobranca;
  assert.equal(e.pode_gerar, false, 'a tela não oferece o botão');
  assert.equal(e.base.caminho, 'fleet');
  assert.equal(T.avariaNoEncerramentoFleet(2, c.fleet_use_id), null, 'isolamento por empresa');
  S.reopenContract(1, admin, c.id);
  const d = V.createChargeDraft(1, admin, dev.id);
  // contratinho encerrado com avaria "por fora" entre gerar e confirmar: a confirmação recusa e não cria cobrança
  db.prepare("UPDATE fm_contracts SET status = 'fechado', close_json = ? WHERE id = ?").run(JSON.stringify({ damages: AVARIA }), c.id);
  assert.throws(() => V.confirmChargeDraft(1, admin, d.id, { lines: d.lines.map((l) => ({ id: l.id, amount: 100 })) }), is409(/Descarte este rascunho/));
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_inspection_charge_lines WHERE draft_id = ? AND charge_id IS NOT NULL').pluck().get(d.id), 0);
});

test('195 troca: troca antiga (sem a locação gravada) é preenchida pela anotação que a troca deixa na locação', () => {
  const { c, dev } = contratinhoComDevolucao('TRC4A95');
  trocar(c, 'TRC4B95');
  db.prepare('UPDATE fm_substitutions SET old_fleet_use_id = NULL WHERE contract_id = ?').run(c.id); // como ficou gravada antes da 195
  assert.equal(T.avariaNoEncerramentoFleet(1, c.fleet_use_id), null);
  // o preenchimento que a migração 195_fleet_troca_locacao faz nas trocas antigas
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'idx_fm_subst_uso'").get(), 'migração aplicada');
  assert.equal(S.preencherLocacaoDasTrocas(), 1);
  assert.equal(db.prepare('SELECT old_fleet_use_id FROM fm_substitutions WHERE contract_id = ?').pluck().get(c.id), c.fleet_use_id, 'a anotação da troca aponta a locação do carro que saiu');
  assert.equal(S.preencherLocacaoDasTrocas(), 0, 'rodar de novo não muda nada');
  V.createChargeDraft(1, admin, dev.id);
  assert.throws(() => S.closeContract(1, admin, c.id, fechar({ damages: AVARIA })), is409(/rascunho de cobrança de avaria/));
});

test('195 simultâneo: o UPDATE do encerramento só vale com o contratinho ainda aberto (outro encerramento no meio → 409, nada pela metade)', () => {
  const { c } = contratinhoComDevolucao('TRC5A95');
  // simula a outra tela encerrando no meio desta gravação: quando a devolução do carro é gravada, o contratinho já aparece fechado
  db.exec(`CREATE TEMP TRIGGER t195_corrida AFTER UPDATE OF returned_at ON fleet_uses WHEN NEW.id = ${Number(c.fleet_use_id)}
    BEGIN UPDATE fm_contracts SET status = 'fechado' WHERE id = ${Number(c.id)}; END`);
  try {
    assert.throws(() => S.closeContract(1, admin, c.id, { returned_at: '2026-06-20T10:00', return_km: 5600, reason: 'Devolução ao fim do uso' }),
      (err) => err.status === 409 && err.code === 'SITUACAO' && /já foi encerrado por outra pessoa/.test(err.message));
  } finally { db.exec('DROP TRIGGER t195_corrida'); }
  const depois = db.prepare('SELECT status, close_json FROM fm_contracts WHERE id = ?').get(c.id);
  assert.equal(depois.status, 'aberto', 'a gravação inteira foi desfeita');
  assert.equal(depois.close_json, null);
  assert.equal(db.prepare('SELECT returned_at FROM fleet_uses WHERE id = ?').pluck().get(c.fleet_use_id), null, 'a devolução do carro também foi desfeita');
  assert.equal(S.closeContract(1, admin, c.id, { returned_at: '2026-06-20T10:00', return_km: 5600, reason: 'Devolução ao fim do uso' }).status, 'fechado');
});

// Dois PROCESSOS no mesmo banco, liberados ao mesmo tempo: um gera o rascunho de avaria da vistoria, o outro encerra o
// contratinho COM avaria. Nunca os dois: quem grava depois refaz a consulta dentro da própria gravação.
const TRABALHADOR = `
import readline from 'node:readline';
const { db } = await import(process.env.RAIZ_195 + '/src/db.js');
await import(process.env.RAIZ_195 + '/src/lion/index.js');
const S = await import(process.env.RAIZ_195 + '/src/fleet-master/store.js');
const V = await import(process.env.RAIZ_195 + '/src/frota/vistoria-184.js');
await S.loadFrota();
const admin = { type: 'user', user: { id: 1, name: 'U1', role: 'admin', company_id: 1, permissions: '[]' } };
const pares = JSON.parse(process.env.PARES_195);
const papel = process.env.PAPEL_195;
const rl = readline.createInterface({ input: process.stdin });
console.log('PRONTO');
rl.once('line', () => {
  const out = [];
  for (const p of pares) {
    try {
      if (papel === 'vistoria') V.createChargeDraft(1, admin, p.dev);
      else S.closeContract(1, admin, p.c, { returned_at: '2026-06-20T10:00', return_km: 5600, reason: 'Devolução ao fim do uso', damages: [{ description: 'Porta amassada', cents: 80000 }] });
      out.push({ ok: true });
    } catch (err) { out.push({ ok: false, code: err.code || null, status: err.status || null, message: String(err.message).slice(0, 200) }); }
  }
  console.log('RESULTADO ' + JSON.stringify(out));
  db.close(); process.exit(0);
});
`;
function trabalhador(papel, pares) {
  const p = spawn(process.execPath, ['--input-type=module', '-e', TRABALHADOR], { env: { ...process.env, RAIZ_195: RAIZ, PARES_195: JSON.stringify(pares), PAPEL_195: papel }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = ''; let errBuf = '';
  let prontoOk; const pronto = new Promise((r) => { prontoOk = r; });
  const fim = new Promise((resolve, reject) => {
    p.stdout.on('data', (d) => { buf += d; if (/^PRONTO$/m.test(buf)) prontoOk(); });
    p.stderr.on('data', (d) => { errBuf += d; });
    p.on('error', reject);
    p.on('close', () => { const m = buf.match(/^RESULTADO (.*)$/m); if (m) resolve(JSON.parse(m[1])); else reject(new Error(`processo ${papel} sem resultado: ${errBuf.slice(-600)}`)); });
  });
  return { pronto, fim, go: () => p.stdin.write('GO\n') };
}

test('195 simultâneo: dois processos (gerar o rascunho × encerrar com avaria) — só um dos dois cobra a avaria', { timeout: 120000 }, async () => {
  const pares = ['TRC6A95', 'TRC6B95', 'TRC6C95', 'TRC6D95'].map((pl) => { const { c, dev } = contratinhoComDevolucao(pl); return { c: c.id, dev: dev.id, use: c.fleet_use_id }; });
  db.pragma('wal_checkpoint(FULL)');
  const a = trabalhador('vistoria', pares); const b = trabalhador('fleet', pares);
  await Promise.all([a.pronto, b.pronto]);
  a.go(); b.go();
  const [ra, rb] = await Promise.all([a.fim, b.fim]);
  pares.forEach((p, n) => {
    const rascunho = !!T.rascunhoAvariaDaLocacao(1, p.use);
    const encerrado = !!T.avariaNoEncerramentoFleet(1, p.use);
    assert.equal(ra[n].ok, rascunho, `par ${n}: resposta da vistoria confere com o banco (${JSON.stringify(ra[n])})`);
    assert.equal(rb[n].ok, encerrado, `par ${n}: resposta do encerramento confere com o banco (${JSON.stringify(rb[n])})`);
    assert.ok(rascunho !== encerrado, `par ${n}: exatamente um caminho ficou com a avaria (rascunho=${rascunho}, encerramento=${encerrado})`);
    const perdeu = ra[n].ok ? rb[n] : ra[n];
    assert.equal(perdeu.status, 409, perdeu.message);
    assert.equal(perdeu.code, 'AVARIA_JA_COBRADA');
  });
});
