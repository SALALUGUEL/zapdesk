// Saúde do sistema (Missão 016): backup conferido, atualização não aplicada, WhatsApp fora,
// alertas sem repetição e erros recentes. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-sys-'));
process.env.DATA_DIR = path.join(tmp, 'data'); fs.mkdirSync(process.env.DATA_DIR);
// "imagem" rodando e "código baixado" no servidor
const app = path.join(tmp, 'app'); const repo = path.join(tmp, 'repo');
for (const root of [app, repo]) {
  fs.mkdirSync(path.join(root, 'src'), { recursive: true }); fs.mkdirSync(path.join(root, 'public'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'server.js'), 'console.log(1)');
  fs.writeFileSync(path.join(root, 'public', 'app.js'), 'x');
}
// .git com um commit "solto"
const body = 'tree 0000\nauthor SAL <x> 1765000000 -0400\ncommitter SAL <x> 1765000000 -0400\n\nPainel executivo\n\ndetalhes';
const raw = Buffer.from(`commit ${Buffer.byteLength(body)}\0${body}`);
const hash = crypto.createHash('sha1').update(raw).digest('hex');
fs.mkdirSync(path.join(repo, '.git', 'refs', 'heads'), { recursive: true });
fs.mkdirSync(path.join(repo, '.git', 'objects', hash.slice(0, 2)), { recursive: true });
fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
fs.writeFileSync(path.join(repo, '.git', 'refs', 'heads', 'main'), `${hash}\n`);
fs.writeFileSync(path.join(repo, '.git', 'objects', hash.slice(0, 2), hash.slice(2)), zlib.deflateSync(raw));
process.env.APP_DIR = app; process.env.REPO_DIR = repo;

let sys, backup, db, setSetting;
before(async () => {
  ({ db, setSetting } = await import('../src/db.js'));
  sys = await import('../src/system.js');
  backup = await import('../src/backup.js');
});

test('backup: a cópia é aberta e conferida; arquivo estragado é recusado', async () => {
  db.exec("INSERT OR IGNORE INTO chats (id, name, status) VALUES ('1@s.whatsapp.net', 'X', 'fila')");
  const file = path.join(tmp, 'copia.db');
  await backup.snapshot(file);
  const v = backup.verifyBackup(file);
  assert.equal(v.chats, 1);
  assert.ok(v.size > 4096);
  const bad = path.join(tmp, 'ruim.db');
  const buf = fs.readFileSync(file); buf.fill(7, 100, buf.length); fs.writeFileSync(bad, buf);
  assert.throws(() => backup.verifyBackup(bad));
  fs.writeFileSync(path.join(tmp, 'vazio.db'), '');
  assert.throws(() => backup.verifyBackup(path.join(tmp, 'vazio.db')), /vazia/);
});

test('atualização: em dia, instalando e não aplicada (lê o commit sem git)', () => {
  const t = Math.floor(Date.now() / 1000);
  assert.equal(sys.versionInfo(t).update, 'em_dia');
  const c = sys.repoCommit(repo);
  assert.deepEqual(c, { hash: hash.slice(0, 7), message: 'Painel executivo', date: 1765000000 });
  fs.writeFileSync(path.join(repo, 'src', 'server.js'), 'console.log(2)'); // git pull trouxe versão nova
  assert.equal(sys.versionInfo(t).update, 'atualizando');
  assert.equal(sys.versionInfo(t + 21 * 60).update, 'nao_aplicada');
  const h = sys.healthChecks({ waState: { status: 'conectado' }, nowS: t + 21 * 60 });
  assert.equal(h.checks.find((x) => x.key === 'atualizacao').status, 'erro');
  fs.writeFileSync(path.join(repo, 'src', 'server.js'), 'console.log(1)');
  assert.equal(sys.versionInfo(t + 22 * 60).update, 'em_dia');
});

test('checagens e alertas: WhatsApp fora, backup com falha; avisa uma vez e avisa quando normaliza', () => {
  sys._resetAlerts();
  const t = Math.floor(Date.now() / 1000);
  setSetting('last_backup', JSON.stringify({ date: '2026-12-01', error: 'disco cheio', at: new Date().toISOString() }));
  let h = sys.healthChecks({ waState: { status: 'desconectado' }, nowS: t });
  assert.equal(h.checks.find((c) => c.key === 'whatsapp').status, 'aviso');
  assert.equal(h.checks.find((c) => c.key === 'backup').status, 'erro');
  h = sys.healthChecks({ waState: { status: 'desconectado' }, nowS: t + 11 * 60 });
  assert.equal(h.checks.find((c) => c.key === 'whatsapp').status, 'erro');
  assert.equal(h.status, 'erro');
  // o disco depende da máquina que roda o teste (build do Docker incluído): fica fora desta conferência
  const semDisco = (cs) => cs.filter((c) => c.key !== 'disco');
  const a1 = sys.alertsFor(semDisco(h.checks), t + 11 * 60);
  assert.deepEqual(a1.map((a) => a.key).sort(), ['backup', 'whatsapp']);
  assert.equal(sys.alertsFor(semDisco(h.checks), t + 20 * 60).length, 0, 'não repete');
  setSetting('last_backup', JSON.stringify({ date: '2026-12-06', at: new Date().toISOString(), local: true, dropbox: 'ok', verified: { size: 9e6, messages: 10 } }));
  h = sys.healthChecks({ waState: { status: 'conectado', me: '5565999990000' }, nowS: t + 30 * 60 });
  assert.equal(h.checks.find((c) => c.key === 'backup').status, 'ok');
  const a2 = sys.alertsFor(semDisco(h.checks), t + 30 * 60);
  assert.ok(a2.every((a) => /normalizado/.test(a.title)) && a2.length === 2);
});

test('erros recentes ficam guardados para o administrador ver', () => {
  const before = sys.recentErrors().length;
  const orig = process.stderr.write; process.stderr.write = () => true;
  try { console.error('Falha de teste:', new Error('algo quebrou')); } finally { process.stderr.write = orig; }
  const errs = sys.recentErrors();
  assert.equal(errs.length, before + 1);
  assert.match(errs.at(-1).text, /algo quebrou/);
});
