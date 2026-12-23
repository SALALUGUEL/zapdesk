// Frente 211 (P-189c/P-189d) — o relógio dos testes vale também para o BANCO (os gatilhos que gravam "agora" pelo SQLite)
// e a lista de datas simuladas cobre o calendário todo até 12/2030. Sem rede. Rodar: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { datasSimuladas } from './apoio-datas.js';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const APOIO = pathToFileURL(path.join(RAIZ, 'test/apoio-relogio.js')).href;
// o relógio de VERDADE: este arquivo também roda dentro de uma data simulada (scripts/testes-em-datas.mjs)
const real = () => (globalThis.__zapdeskDateReal || Date).now();

/** Roda um trecho num processo novo, com o relógio dos testes em `iso` (ou sem relógio, se `iso` for nulo). */
function emProcesso(iso, codigo) {
  const env = { ...process.env };
  delete env.ZAPDESK_TESTE_RELOGIO_MS;
  env.NODE_OPTIONS = (env.NODE_OPTIONS || '').replace(/--import\s+"[^"]*apoio-relogio\.js"/g, '').trim();
  if (iso) { env.ZAPDESK_TESTE_RELOGIO_MS = String(Date.parse(iso) - real()); env.NODE_OPTIONS = `${env.NODE_OPTIONS} --import ${JSON.stringify(APOIO)}`.trim(); }
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', codigo], { cwd: RAIZ, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

const GATILHO = `
  import Database from 'better-sqlite3';
  const db = new Database(':memory:');
  db.exec("CREATE TABLE u (id INTEGER PRIMARY KEY, h TEXT, em INTEGER); CREATE TRIGGER t AFTER UPDATE OF h ON u BEGIN UPDATE u SET em = CAST(strftime('%s', 'now') AS INTEGER) WHERE id = NEW.id; END; INSERT INTO u (id, h) VALUES (1, 'a');");
  db.prepare("UPDATE u SET h = 'b' WHERE id = 1").run();
  const direto = db.prepare("SELECT CAST(strftime('%s','now') AS INTEGER)").pluck().get();
  const outro = db.prepare("SELECT strftime('%Y', 86400, 'unixepoch')").pluck().get(); // outros usos do strftime não mudam
  console.log(JSON.stringify({ gatilho: db.prepare('SELECT em FROM u').pluck().get(), direto, outro, js: Math.floor(Date.now() / 1000) }));`;

test('P-189c: com o relógio fixado, o "agora" do banco (gatilho e consulta) é o mesmo do sistema simulado', () => {
  const alvo = Date.parse('2028-02-29T10:00:00-04:00') / 1000;
  const r = emProcesso('2028-02-29T10:00:00-04:00', GATILHO);
  for (const k of ['gatilho', 'direto', 'js']) assert.ok(r[k] >= alvo && r[k] < alvo + 120, `${k} em 29/02/2028 (veio ${new Date(r[k] * 1000).toISOString()})`);
  assert.equal(r.outro, '1970');
});

test('P-189c: sem relógio fixado nada muda — o banco usa o relógio de verdade', () => {
  const r = emProcesso(null, GATILHO);
  const agora = Math.floor(real() / 1000);
  for (const k of ['gatilho', 'direto', 'js']) assert.ok(Math.abs(r[k] - agora) < 120, `${k} é agora`);
});

test('P-189c: a troca de senha de verdade (migração 176) grava a data simulada e a expiração conta a partir dela', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-211g-'));
  try {
    const r = emProcesso('2030-12-31T23:40:00-04:00', `
      process.env.DATA_DIR = ${JSON.stringify(dir)};
      const { db } = await import('./src/db.js');
      const { runMigrations } = await import('./src/core/migrate.js');
      await import('./src/lion/index.js');
      const s = await import('./src/sistema-176.js');
      runMigrations();
      db.prepare("INSERT INTO users (username, name, password_hash, role, company_id) VALUES ('ana211', 'Ana', 'hash-antigo', 'agent', 1)").run();
      const id = db.prepare("SELECT id FROM users WHERE username = 'ana211'").pluck().get();
      db.prepare("UPDATE users SET password_hash = 'hash-novo' WHERE id = ?").run(id);
      const u = db.prepare('SELECT password_changed_at AS em FROM users WHERE id = ?').get(id);
      const h = db.prepare('SELECT replaced_at AS em FROM password_history WHERE user_id = ?').get(id);
      console.log(JSON.stringify({ trocada: u.em, historico: h?.em ?? null, js: Math.floor(Date.now() / 1000), exporta: Object.keys(s).length }));`);
    const alvo = Date.parse('2030-12-31T23:40:00-04:00') / 1000;
    assert.ok(r.trocada >= alvo && r.trocada < alvo + 300, `data da troca em 31/12/2030 (veio ${new Date(r.trocada * 1000).toISOString()})`);
    assert.ok(r.historico >= alvo && r.historico < alvo + 300, 'histórico de senhas na mesma data');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('P-189c: o código do sistema só usa o relógio do banco na forma que o relógio dos testes troca', () => {
  const ruins = [];
  const varrer = (pasta) => {
    for (const e of fs.readdirSync(pasta, { withFileTypes: true })) {
      const p = path.join(pasta, e.name);
      if (e.isDirectory()) varrer(p);
      else if (e.name.endsWith('.js')) {
        fs.readFileSync(p, 'utf8').split('\n').forEach((l, i) => {
          if (/\b(date|datetime|time|julianday)\(\s*'now'|CURRENT_TIMESTAMP|CURRENT_DATE|CURRENT_TIME\b|unixepoch\(\s*\)|strftime\(\s*'(?!%s')[^']*'\s*,\s*'now'/i.test(l)) ruins.push(`${path.relative(RAIZ, p)}:${i + 1}`);
        });
      }
    }
  };
  varrer(path.join(RAIZ, 'src'));
  assert.deepEqual(ruins, [], 'use o "agora" do JavaScript (ou strftime(\'%s\',\'now\') em gatilho): senão a data simulada dos testes não alcança esse trecho');
});

test('P-189d: teste que para o relógio (Date.now = () => fixo) funciona com a data simulada e devolve o relógio ao sair', () => {
  const r = emProcesso('2029-07-15T12:00:00-04:00', `
    const antes = Date.now; const parado = antes();
    Date.now = () => parado;
    const a = Date.now(), b = new Date().getTime();
    await new Promise((ok) => setTimeout(ok, 30));
    const c = Date.now();
    Date.now = antes;
    await new Promise((ok) => setTimeout(ok, 30));
    console.log(JSON.stringify({ parado, a, b, c, depois: Date.now(), ano: new Date().getUTCFullYear() }));`);
  assert.equal(r.a, r.parado); assert.equal(r.b, r.parado); assert.equal(r.c, r.parado, 'relógio parado');
  assert.ok(r.depois > r.parado, 'voltou a andar');
  assert.equal(r.ano, 2029);
});

test('P-189d: datas simuladas — uma por mês até 12/2030, as duas pontas de cada virada de ano e o 29/02/2028', () => {
  const datas = datasSimuladas();
  const dias = datas.map((d) => d.slice(0, 10));
  for (let ano = 2027; ano <= 2030; ano++) {
    for (let mes = 1; mes <= 12; mes++) {
      const pref = `${ano}-${String(mes).padStart(2, '0')}`;
      assert.ok(dias.some((d) => d.startsWith(pref)), `tem data em ${pref}`);
    }
  }
  for (let ano = 2026; ano <= 2030; ano++) {
    assert.ok(datas.includes(`${ano}-12-31T23:40:00-04:00`), `fim de ${ano}`);
    assert.ok(datas.includes(`${ano + 1}-01-01T00:10:00-04:00`), `começo de ${ano + 1}`);
  }
  assert.ok(dias.includes('2028-02-29') && dias.includes('2028-03-01'), 'ano bissexto');
  assert.ok(dias.some((d) => /-(28|30|31)$/.test(d)) && dias.some((d) => d.endsWith('-01')) && dias.some((d) => d.endsWith('-15')), 'fim, começo e meio de mês');
  assert.equal(new Set(datas).size, datas.length, 'sem repetição');
  assert.ok(datas.every((d) => Number.isFinite(Date.parse(d)) && /-04:00$/.test(d)), 'instantes válidos, com fuso');
  assert.deepEqual([...datas].sort((a, b) => Date.parse(a) - Date.parse(b)), datas, 'em ordem');
  assert.ok(datas.length >= 58, `${datas.length} datas`);
});
