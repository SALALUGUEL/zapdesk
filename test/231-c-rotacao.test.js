// Frente 231 (P-230a, 2ª parte) — a conferência T-1 do ensaio de desastre (retenção das 14 cópias mais novas) tem de
// fechar em QUALQUER data. Antes dependia do dia: as 20 cópias fictícias eram de novembro/2026 e a conferência esperava
// que a cópia "de hoje" fosse a mais nova da pasta. Aqui o mesmo comando do ensaio (`ensaio-desastre-interno.mjs
// rotacao`) roda com o relógio em datas diferentes e com a pasta em situações diferentes (vazia; com cópia de um dia
// DEPOIS do "hoje" — a da rotina agendada do ensaio; com cópias de novembro/2026, as datas que as fictícias usavam).
// Sem rede (o comando bloqueia tudo fora de 127.0.0.1; sem Dropbox conectado o backup fica só local).
// Pula se scripts/ não existir (a imagem de produção não leva a pasta). Rodar: node --test test/231-c-rotacao.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SCRIPT = path.join(RAIZ, 'scripts', 'ensaio-desastre-interno.mjs');
const pular = !fs.existsSync(SCRIPT) && 'scripts/ensaio-desastre-interno.mjs não existe nesta árvore';

let semente = null; // uma cópia DE VERDADE (banco novo, vazio), para as cópias que "já existiam" serem legíveis pelo teste de restauração
/** Roda a etapa de rotação com o relógio do processo em `iso` e as cópias `jaExistem` na pasta. */
function rotacao(iso, jaExistem, { guardarSemente = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f231c-'));
  try {
    fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
    if (jaExistem.length && !semente) rotacao(new Date().toISOString(), [], { guardarSemente: true });
    for (const d of jaExistem) fs.writeFileSync(path.join(dir, 'backups', `zapdesk-${d}.db`), semente);
    const env = { ...process.env, ZAPDESK_TESTE_RELOGIO_MS: String(Date.parse(iso) - Date.now()), NODE_OPTIONS: `--import ${JSON.stringify(pathToFileURL(path.join(RAIZ, 'test', 'apoio-relogio.js')).href)}` };
    delete env.DATA_DIR; delete env.SMTP_HOST; delete env.SMTP_URL;
    const r = spawnSync(process.execPath, [SCRIPT, 'rotacao', dir], { cwd: RAIZ, encoding: 'utf8', env, maxBuffer: 1 << 26 });
    const linha = r.stdout.split('\n').find((l) => l.startsWith('RESULTADO '));
    assert.ok(linha, `a etapa de rotação terminou: ${(r.stderr || r.stdout).slice(-600)}`);
    if (guardarSemente) semente = fs.readFileSync(path.join(dir, 'backups', `zapdesk-${JSON.parse(linha.slice(10)).backup.date}.db`));
    return { ...JSON.parse(linha.slice(10)), sobrou: fs.readdirSync(path.join(dir, 'backups')).sort() };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const dias = (de, n) => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${de}T12:00:00Z`) + i * 86400000).toISOString().slice(0, 10));

const CASOS = [
  ['pasta vazia, hoje', new Date().toISOString(), []],
  ['novembro/2026 (as datas que as cópias fictícias usavam), com cópias desses dias', '2026-11-10T12:00:00-04:00', dias('2026-11-05', 5)],
  ['o instante do ensaio (03/02/2027), com a cópia da rotina agendada datada do dia seguinte', '2027-02-03T12:00:00-04:00', ['2027-02-03', '2027-02-04']],
  ['virada de ano, 14 cópias seguidas já na pasta', '2028-01-01T00:30:00-04:00', dias('2027-12-18', 14)],
  ['29 de fevereiro, pouco antes da meia-noite', '2028-02-29T23:40:00-04:00', ['2028-02-27']],
];
for (const [nome, iso, jaExistem] of CASOS) {
  test(`231-c T-1 fecha em qualquer data — ${nome}`, { skip: pular, timeout: 120000 }, () => {
    const r = rotacao(iso, jaExistem);
    const hoje = `zapdesk-${r.backup.date}.db`;
    assert.equal(r.backup.local, true, 'o backup local foi feito');
    assert.equal(r.ficaram.length, 14, `ficaram 14: ${r.ficaram.join(', ')}`);
    assert.deepEqual(r.ficaram, r.esperado, 'ficaram as 14 de data mais nova');
    assert.ok(r.ficaram.includes(hoje), 'a cópia de agora ficou');
    const todas = [...new Set([...jaExistem.map((d) => `zapdesk-${d}.db`), hoje, ...r.ficaram])].sort();
    assert.deepEqual(r.ficaram, todas.slice(-14), 'nenhuma cópia que já existia (nem a de agora) perdeu o lugar para uma fictícia mais velha');
    assert.equal(r.ficticias_que_ficaram, Math.max(0, 14 - new Set([...jaExistem.map((d) => `zapdesk-${d}.db`), hoje]).size), 'fictícias que ficaram: só as que completam 14');
    assert.ok(r.anotacoes.every((n) => r.ficaram.includes(n.replace(/\.retrato\.json$/, ''))), 'anotações das que saíram foram apagadas');
    // a etapa limpa as fictícias: sobram as de verdade (as que já existiam e a de agora), sem anotação órfã
    const reais = new Set([...jaExistem.map((d) => `zapdesk-${d}.db`), hoje]);
    assert.deepEqual(r.sobrou.filter((f) => /^zapdesk-\d{4}-\d{2}-\d{2}\.db$/.test(f)), [...reais].sort().slice(-14));
    assert.deepEqual(r.chamadas_externas_bloqueadas, [], 'nada tentou sair para a internet');
  });
}
