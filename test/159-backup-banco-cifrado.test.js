// 159 (R1 da auditoria 157): a cópia do banco sobe ao Dropbox cifrada com a mesma chave dos arquivos, DEPOIS que um
// administrador confirma ter guardado as chaves de recuperação (P-14). Desligada (padrão) ou sem chave, sobe como antes
// com aviso; a restauração aceita cópias novas (cifradas) e antigas (sem cifra).
// Rodar: npm test   (DATA_DIR temporário, Dropbox falso, sem rede)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-159-'));
process.env.DATA_DIR = DIR;
const KEY = crypto.randomBytes(32).toString('hex');
process.env.DOCS_ENCRYPTION_KEY = KEY;
const SQLITE = Buffer.from('SQLite format 3\0');
const TOOL = path.resolve('src/tools/restaurar-banco.mjs');

let backup, db, tool, integracoes;
const sent = new Map();
const fakeFetch = async (url, opt) => {
  if (String(url).includes('/oauth2/token')) return { ok: true, status: 200, json: async () => ({ access_token: 'tok-falso', expires_in: 14400 }), text: async () => '' };
  const p = JSON.parse(opt.headers['Dropbox-API-Arg']).path;
  sent.set(p, Buffer.from(opt.body));
  return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
};

before(async () => {
  db = await import('../src/db.js');
  await import('../src/lion/index.js');
  backup = await import('../src/backup.js');
  tool = await import('../src/tools/restaurar-banco.mjs');
  integracoes = await import('../src/integracoes.js');
  backup.setDropboxFetch(fakeFetch);
  backup.arquivos.setDropbox({ fetch: fakeFetch });
  db.setSetting('dropbox_app_key', 'appfalso123');
  db.setSetting('dropbox_refresh_token', 'refresh-falso');
});

const localDoDia = (r) => path.join(DIR, 'backups', `zapdesk-${r.date}.db`);
const admin = () => ({ type: 'user', user: db.db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get() });

test('padrão: cifra desligada → envia sem cifra (como antes) e avisa no painel, na Central (âmbar) e no log', async () => {
  assert.equal(backup.cifraBancoLigada(), false);
  sent.clear();
  const r = await backup.runBackup();
  assert.equal(r.error, undefined);
  assert.equal(r.dropbox, 'ok');
  assert.equal(r.dropbox_cifrado, false);
  assert.equal(r.aviso, backup.AVISO_DESLIGADA);
  assert.match(r.dropbox_arquivo, /^zapdesk-dia-\d{2}\.db$/);
  assert.ok(sent.get(`/${r.dropbox_arquivo}`).subarray(0, 16).equals(SQLITE));
  const st = backup.status();
  assert.equal(st.cifra_banco.ligada, false);
  assert.match(st.cifra_banco.aviso, /Cópia do banco sem cifra: baixe as chaves de recuperação e ligue a cifra/);
  const item = integracoes.CATALOG.find((c) => c.key === 'dropbox_backup').detect();
  assert.match(item.aviso, /sem cifra: baixe as chaves/);
  assert.equal(item.warning, null, 'aviso âmbar, não erro');
  const log = db.db.prepare("SELECT message FROM integration_logs WHERE integration_key = 'dropbox_backup' AND message LIKE 'Backup do banco%' ORDER BY id DESC LIMIT 1").get();
  assert.match(log.message, /sem cifra/);
});

test('ligar a cifra: só pessoa administradora, com confirmação e chaves já baixadas; o Lion é recusado; fica na auditoria', () => {
  assert.throws(() => backup.definirCifraBanco({ type: 'lion' }, { ligar: true, confirmo: true }), (e) => e.status === 403);
  assert.throws(() => backup.definirCifraBanco({ type: 'system' }, { ligar: true, confirmo: true }), (e) => e.status === 403);
  const atendente = { type: 'user', user: { id: 99, role: 'agent', permissions: JSON.stringify(['backup.cifra']) } };
  assert.throws(() => backup.definirCifraBanco(atendente, { ligar: true, confirmo: true }), (e) => e.status === 403);
  assert.throws(() => backup.definirCifraBanco(admin(), { ligar: true }), /Confirme/);
  assert.throws(() => backup.definirCifraBanco(admin(), { ligar: true, confirmo: true }), /Baixe as chaves/);
  assert.equal(backup.cifraBancoLigada(), false);
  db.db.prepare("INSERT INTO audit_log (company_id, actor_type, actor_id, action, entity, at) VALUES (1, 'user', '1', 'backup.chaves_baixadas', 'backup', ?)").run(Math.floor(Date.now() / 1000));
  assert.deepEqual(backup.definirCifraBanco(admin(), { ligar: true, confirmo: true }), { ligada: true });
  assert.equal(backup.cifraBancoLigada(), true);
  const a = db.db.prepare("SELECT * FROM audit_log WHERE action = 'backup.cifra_ligada' ORDER BY id DESC LIMIT 1").get();
  assert.ok(a && a.actor_type === 'user' && a.actor_id);
  assert.equal(backup.status().cifra_banco.aviso, null);
});

test('com chave: o que sobe ao Dropbox é cifrado (sem "SQLite format 3") e volta byte a byte', async () => {
  sent.clear();
  const r = await backup.runBackup();
  assert.equal(r.error, undefined);
  assert.equal(r.dropbox, 'ok');
  assert.equal(r.dropbox_cifrado, true);
  assert.equal(r.aviso, undefined);
  assert.match(r.dropbox_arquivo, /^zapdesk-dia-\d{2}\.db\.zde$/);
  const enviado = sent.get(`/${r.dropbox_arquivo}`);
  assert.ok(enviado, 'enviou o banco');
  assert.equal(enviado.includes(SQLITE), false, 'não pode conter o cabeçalho do SQLite');
  assert.equal(enviado.subarray(0, 4).toString(), 'ZDE1');
  // a cópia local no servidor continua sem cifra (não muda)
  const local = fs.readFileSync(localDoDia(r));
  assert.ok(local.subarray(0, 16).equals(SQLITE));
  // ida e volta
  const { banco, cifrado } = tool.abrirCopiaBanco(enviado, KEY);
  assert.equal(cifrado, true);
  assert.ok(banco.equals(local), 'decifrado igual byte a byte à cópia local');
  // chave errada não abre
  assert.throws(() => tool.abrirCopiaBanco(enviado, crypto.randomBytes(32).toString('hex')), /não foi possível decifrar/);
  assert.throws(() => tool.abrirCopiaBanco(enviado, ''), /DOCS_ENCRYPTION_KEY/);
  // painel sem aviso
  const st = backup.status();
  assert.equal(st.cifra_banco.chave, true);
  assert.equal(st.cifra_banco.aviso, null);
});

test('ferramenta de restauração (linha de comando): decifra, confere e nunca sobrescreve', () => {
  const [nome, enviado] = [...sent].find(([k]) => k.endsWith('.db.zde'));
  const baixado = path.join(DIR, 'baixado', nome.slice(1));
  fs.mkdirSync(path.dirname(baixado), { recursive: true });
  fs.writeFileSync(baixado, enviado);
  const destino = path.join(DIR, 'restaurado', 'zapdesk.db');
  const out = execFileSync(process.execPath, [TOOL, baixado, destino], { env: { ...process.env, DOCS_ENCRYPTION_KEY: KEY }, encoding: 'utf8' });
  assert.match(out, /cópia cifrada/);
  assert.ok(fs.readFileSync(destino).equals(tool.abrirCopiaBanco(enviado, KEY).banco));
  // segunda vez: destino já existe → erro, arquivo intacto
  const antes = fs.readFileSync(destino);
  assert.throws(() => execFileSync(process.execPath, [TOOL, baixado, destino], { env: { ...process.env, DOCS_ENCRYPTION_KEY: KEY }, stdio: 'pipe' }));
  assert.ok(fs.readFileSync(destino).equals(antes));
  // sem chave → erro claro
  const semChave = { ...process.env }; delete semChave.DOCS_ENCRYPTION_KEY;
  assert.throws(() => execFileSync(process.execPath, [TOOL, baixado, path.join(DIR, 'restaurado', 'outro.db')], { env: semChave, stdio: 'pipe' }));
});

test('cópia antiga sem cifra ainda restaura (sem precisar da chave)', async () => {
  const antigo = path.join(DIR, 'baixado', 'zapdesk-dia-01.db');
  fs.copyFileSync(fs.readdirSync(path.join(DIR, 'backups')).map((f) => path.join(DIR, 'backups', f))[0], antigo);
  const destino = path.join(DIR, 'restaurado', 'antigo.db');
  const semChave = { ...process.env }; delete semChave.DOCS_ENCRYPTION_KEY;
  const out = execFileSync(process.execPath, [TOOL, antigo, destino], { env: semChave, encoding: 'utf8' });
  assert.match(out, /sem cifra/);
  assert.ok(fs.readFileSync(destino).equals(fs.readFileSync(antigo)));
  const r = await tool.restaurarBanco(antigo, path.join(DIR, 'restaurado', 'antigo2.db'), '');
  assert.equal(r.cifrado, false);
  assert.throws(() => tool.abrirCopiaBanco(Buffer.from('lixo qualquer'), KEY), /não é uma cópia/);
});

test('cifra ligada mas sem chave configurada: envia sem cifra (não para o backup) e avisa no painel, nas integrações e no log', async () => {
  const keyFile = path.join(DIR, 'docs.key');
  const guardado = fs.existsSync(keyFile) ? fs.readFileSync(keyFile) : null;
  if (guardado) fs.renameSync(keyFile, `${keyFile}.bak-teste`);
  delete process.env.DOCS_ENCRYPTION_KEY;
  try {
    assert.equal(backup.chaveBackupConfigurada(), false);
    sent.clear();
    const r = await backup.runBackup();
    assert.equal(r.error, undefined);
    assert.equal(r.dropbox, 'ok');
    assert.equal(r.dropbox_cifrado, false);
    assert.match(r.aviso, /Cópia do banco enviada sem cifra: configure a chave/);
    assert.match(r.dropbox_arquivo, /^zapdesk-dia-\d{2}\.db$/);
    assert.ok(sent.get(`/${r.dropbox_arquivo}`).subarray(0, 16).equals(SQLITE), 'comportamento antigo: banco como está');
    // painel de backup
    assert.match(backup.status().cifra_banco.aviso, /sem cifra/);
    // Central de integrações: alerta e log
    const item = integracoes.CATALOG.find((c) => c.key === 'dropbox_backup');
    assert.match(item.detect().aviso || '', /sem cifra: configure a chave/);
    const log = db.db.prepare("SELECT message FROM integration_logs WHERE integration_key = 'dropbox_backup' AND message LIKE 'Backup do banco%' ORDER BY id DESC LIMIT 1").get();
    assert.match(log.message, /sem cifra: configure a chave/);
  } finally {
    process.env.DOCS_ENCRYPTION_KEY = KEY;
    if (guardado) fs.renameSync(`${keyFile}.bak-teste`, keyFile);
  }
});

test('desligar a cifra (com auditoria) volta a enviar sem cifra', async () => {
  assert.deepEqual(backup.definirCifraBanco(admin(), { ligar: false }), { ligada: false });
  assert.ok(db.db.prepare("SELECT 1 FROM audit_log WHERE action = 'backup.cifra_desligada'").get());
  sent.clear();
  const r = await backup.runBackup();
  assert.equal(r.dropbox_cifrado, false);
  assert.equal(r.aviso, backup.AVISO_DESLIGADA);
  assert.ok(sent.get(`/${r.dropbox_arquivo}`).subarray(0, 16).equals(SQLITE));
});
