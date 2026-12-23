// 213 (ensaio de desastre): TESTE AUTOMÁTICO DE RESTAURAÇÃO do backup (src/backup-ensaio.js) e o que o ensaio achou no
// backup em si. Antes da 213 não havia nada disso: o sistema conferia que a cópia do dia abria, mas não que ela
// restaurava, nem avisava de uma cópia estragada no disco, de um servidor religado com a chave errada ou de um banco
// grande demais para o envio simples do Dropbox.
// Rodar: npm test   (DATA_DIR temporário, Dropbox SIMULADO local, sem rede)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { dropboxFalso } from './apoio-dropbox-falso.js';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-213b-'));
process.env.DATA_DIR = DIR;
process.env.DOCS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
const DBX = path.join(DIR, 'dropbox-falso');
const BK = path.join(DIR, 'backups');

let db, backup, ensaio, D;
before(async () => {
  db = await import('../src/db.js');
  await import('../src/lion/index.js');
  backup = await import('../src/backup.js');
  ensaio = await import('../src/backup-ensaio.js');
  D = dropboxFalso(DBX, { limiteSimples: 64 * 1024 }); // limite pequeno só no simulado, para provar a recusa do envio simples
  backup.setDropboxFetch(D.fetch);
  backup.arquivos.setDropbox({ fetch: D.fetch });
});

const admin = () => ({ type: 'user', user: db.db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get() });
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
/** Espera o teste automático que roda depois do backup terminar (ele roda em segundo plano). */
async function depoisDoBackup(antes) {
  for (let i = 0; i < 600; i++) { await esperar(25); if (!ensaio.emAndamento() && ensaio.statusTeste().ultimo && ensaio.statusTeste().ultimo.at !== antes) return ensaio.statusTeste().ultimo; }
  throw new Error('o teste de restauração depois do backup não terminou');
}

test('sem cópia no servidor: não há o que testar (nem alerta)', async () => {
  const r = await ensaio.testarRestauracao({ origem: 'manual', actor: admin() });
  assert.equal(r.ok, null);
  assert.match(r.detalhe, /Ainda não existe cópia/);
});

test('depois do backup: anota o retrato da cópia, restaura numa pasta temporária, compara e apaga a pasta', async () => {
  const r = await backup.runBackup();
  assert.equal(r.local, true);
  const t = await depoisDoBackup(null);
  assert.equal(t.ok, true, t.detalhe);
  assert.equal(t.origem, 'rotina');
  assert.equal(t.comparado, true);
  assert.equal(t.arquivo, `zapdesk-${r.date}.db`);
  assert.ok(t.tabelas > 100 && t.linhas > 0);
  const nota = JSON.parse(fs.readFileSync(path.join(BK, `zapdesk-${r.date}.db.retrato.json`), 'utf8'));
  assert.match(nota.sha256, /^[0-9a-f]{64}$/);
  assert.equal(nota.retrato.linhas, t.linhas);
  assert.equal(fs.existsSync(ensaio.ENSAIO_DIR), false, 'a pasta temporária é apagada');
  assert.equal(ensaio.situacaoTeste().status, 'ok');
  const checagem = ensaio.checagens().find((c) => c.key === 'restauracao');
  assert.equal(checagem.status, 'ok');
  assert.match(checagem.detail, /restaurada e conferida/);
  assert.deepEqual(backup.status().local.filter((f) => !f.endsWith('.db')), [], 'a anotação não aparece como cópia');
});

test('pelo botão: registra quem pediu na auditoria e guarda o histórico', async () => {
  const r = await ensaio.testarRestauracao({ origem: 'manual', actor: admin(), companyId: 1 });
  assert.equal(r.ok, true, r.detalhe);
  const a = db.db.prepare("SELECT detail FROM audit_log WHERE action = 'backup.restauracao_testada' ORDER BY id DESC LIMIT 1").get();
  assert.equal(JSON.parse(a.detail).ok, true);
  const st = ensaio.statusTeste();
  assert.equal(st.historico[0].origem, 'manual');
  assert.equal(st.historico[1].origem, 'rotina');
});

test('cifra ligada: o teste passa pela cifra (prova que a chave 1 abre a cópia que sobe ao Dropbox)', async () => {
  backup.arquivos.recoveryKit();
  db.db.prepare("INSERT INTO audit_log (company_id, actor_type, actor_id, action, entity, at) VALUES (1, 'user', ?, 'backup.chaves_baixadas', 'backup', ?)").run(String(admin().user.id), Math.floor(Date.now() / 1000));
  backup.definirCifraBanco(admin(), { ligar: true, confirmo: true });
  const r = await ensaio.testarRestauracao({ origem: 'manual', actor: admin() });
  assert.equal(r.ok, true, r.detalhe);
  assert.equal(r.cifrado, true);
  assert.match(r.detalhe, /passando pela cifra/);
  backup.definirCifraBanco(admin(), { ligar: false });
});

test('cópia estragada no disco: o teste FALHA, a Saúde do sistema fica em erro e nada do banco em uso é tocado', async () => {
  const c = ensaio.ultimaCopiaLocal();
  const original = fs.readFileSync(c.arquivo);
  const nota = fs.readFileSync(`${c.arquivo}.retrato.json`);
  const emUso = fs.statSync(path.join(DIR, 'zapdesk.db')).size;
  // a) um pedaço do arquivo trocado (a anotação da hora do backup continua lá, mais nova que a cópia)
  const ruim = Buffer.from(original); crypto.randomBytes(4096).copy(ruim, 8192);
  fs.writeFileSync(c.arquivo, ruim); fs.writeFileSync(`${c.arquivo}.retrato.json`, nota);
  let r = await ensaio.testarRestauracao({ origem: 'manual', actor: admin() });
  assert.equal(r.ok, false);
  assert.match(r.detalhe, /mudou depois de feita/);
  assert.equal(ensaio.situacaoTeste().status, 'erro');
  assert.match(ensaio.checagens().find((x) => x.key === 'restauracao').detail, /FALHOU/);
  // b) cópia truncada e sem anotação: quem pega é a própria restauração
  fs.rmSync(`${c.arquivo}.retrato.json`);
  fs.writeFileSync(c.arquivo, original.subarray(0, Math.floor(original.length / 2)));
  r = await ensaio.testarRestauracao({ origem: 'manual', actor: admin() });
  assert.equal(r.ok, false);
  assert.equal(r.etapa, 'restaurar');
  assert.match(r.detalhe, /NÃO restaurou/);
  assert.equal(fs.existsSync(ensaio.ENSAIO_DIR), false);
  assert.equal(fs.statSync(path.join(DIR, 'zapdesk.db')).size, emUso);
  // c) a cópia volta ao normal → o teste volta a passar (sem anotação: confere, mas avisa que não comparou)
  fs.writeFileSync(c.arquivo, original);
  r = await ensaio.testarRestauracao({ origem: 'manual', actor: admin() });
  assert.equal(r.ok, true, r.detalhe);
  assert.equal(r.comparado, false);
});

test('anotação de um backup anterior do mesmo dia não vira falso alarme quando a cópia é refeita', async () => {
  const antes = ensaio.statusTeste().ultimo.at;
  db.setSetting('teste_213_mudou', String(Date.now()));
  await backup.runBackup(); // refaz a cópia do dia
  const t = await depoisDoBackup(antes);
  assert.equal(t.ok, true, t.detalhe);
  assert.equal(t.comparado, true);
  // anotação mais velha que a cópia (o backup refez o arquivo e a anotação nova ainda não foi escrita)
  const c = ensaio.ultimaCopiaLocal();
  const velho = new Date(fs.statSync(c.arquivo).mtimeMs - 60000);
  fs.writeFileSync(`${c.arquivo}.retrato.json`, JSON.stringify({ sha256: 'f'.repeat(64), retrato: { tabelas: {} } }));
  fs.utimesSync(`${c.arquivo}.retrato.json`, velho, velho);
  const r = await ensaio.testarRestauracao({ origem: 'manual', actor: admin() });
  assert.equal(r.ok, true, r.detalhe);
  assert.equal(r.comparado, false);
});

test('teste velho (o backup parou de rodar) vira aviso; falha de backup com cópia local ainda é testada', async () => {
  const agora = Math.floor(Date.now() / 1000);
  assert.equal(ensaio.situacaoTeste(agora).status, 'ok');
  const velho = ensaio.situacaoTeste(agora + (ensaio.VELHO_H + 5) * 3600);
  assert.equal(velho.status, 'aviso');
  assert.match(velho.detalhe, /Último teste há \d+ dias/);
});

test('chave dos documentos: a identificação fica no banco; servidor com outra chave → erro na Saúde do sistema', async () => {
  const { docsKey } = await import('../src/core/docs-crypto.js');
  assert.equal(db.getSetting('docs_key_id'), docsKey().id, 'anotada já na subida');
  assert.equal(ensaio.situacaoChave().status, 'ok');
  db.setSetting('docs_key_id', 'aaaaaaaaaaaa'); // como se este banco tivesse sido gravado com outra chave (restauração sem a chave 1)
  const k = ensaio.situacaoChave();
  assert.equal(k.status, 'erro');
  assert.match(k.detalhe, /NÃO é a do banco/);
  assert.equal(ensaio.checagens().find((c) => c.key === 'chave_documentos').status, 'erro');
  db.setSetting('docs_key_id', docsKey().id);
});

test('backup DURANTE escritas: a cópia nunca pega uma transação pela metade', async () => {
  db.db.exec('CREATE TABLE IF NOT EXISTS t213_a (id INTEGER PRIMARY KEY, n INTEGER); CREATE TABLE IF NOT EXISTS t213_b (id INTEGER PRIMARY KEY, a_id INTEGER, n INTEGER)');
  const par = db.db.transaction((n) => {
    const id = db.db.prepare('INSERT INTO t213_a (n) VALUES (?)').run(n).lastInsertRowid;
    for (let k = 0; k < 3; k++) db.db.prepare('INSERT INTO t213_b (a_id, n) VALUES (?, ?)').run(id, n);
  });
  // enche o banco para a cópia levar vários passos
  db.db.transaction(() => { for (let i = 0; i < 4000; i++) par(i); })();
  let parar = false; let escritas = 0;
  const escritor = (async () => { while (!parar) { for (let i = 0; i < 20; i++) par(escritas++); await esperar(0); } })();
  const fotos = [];
  for (let i = 0; i < 4; i++) { const f = path.join(DIR, `durante-${i}.db`); await backup.snapshot(f); fotos.push(f); await esperar(5); }
  parar = true; await escritor;
  assert.ok(escritas > 0);
  const contagens = [];
  for (const f of fotos) {
    backup.verifyBackup(f);
    const d = new Database(f, { readonly: true });
    const a = d.prepare('SELECT COUNT(*) FROM t213_a').pluck().get();
    const b = d.prepare('SELECT COUNT(*) FROM t213_b').pluck().get();
    const orfas = d.prepare('SELECT COUNT(*) FROM t213_a x WHERE (SELECT COUNT(*) FROM t213_b y WHERE y.a_id = x.id) != 3').pluck().get();
    assert.equal(d.prepare('PRAGMA integrity_check').pluck().get(), 'ok');
    d.close();
    assert.equal(b, a * 3, 'as duas tabelas da mesma transação andam juntas');
    assert.equal(orfas, 0);
    contagens.push(a);
  }
  assert.ok(contagens.at(-1) >= contagens[0]);
});

test('cópia do dia danificada não impede o backup seguinte (antes: "database disk image is malformed" o dia todo)', async () => {
  const c = ensaio.ultimaCopiaLocal();
  const boa = fs.readFileSync(c.arquivo);
  fs.writeFileSync(c.arquivo, boa.subarray(0, Math.floor(boa.length / 2))); // cópia do dia pela metade
  const antes = ensaio.statusTeste().ultimo.at;
  const r = await backup.runBackup();
  assert.equal(r.error, undefined);
  assert.equal(r.local, true);
  backup.verifyBackup(c.arquivo);
  const t = await depoisDoBackup(antes);
  assert.equal(t.ok, true, t.detalhe);
  assert.deepEqual(fs.readdirSync(BK).filter((f) => f.includes('.fazendo')), [], 'o arquivo provisório não fica na pasta');
});

test('rotação: ficam as 14 cópias mais novas e as anotações das que saíram são apagadas', async () => {
  for (let d = 1; d <= 20; d++) {
    const nome = `zapdesk-2020-01-${String(d).padStart(2, '0')}.db`;
    fs.writeFileSync(path.join(BK, nome), 'cópia antiga fictícia');
    fs.writeFileSync(path.join(BK, `${nome}.retrato.json`), '{}');
  }
  const antes = ensaio.statusTeste().ultimo.at;
  const r = await backup.runBackup();
  await depoisDoBackup(antes);
  const copias = fs.readdirSync(BK).filter((f) => /^zapdesk-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  assert.equal(copias.length, 14);
  assert.equal(copias[0], 'zapdesk-2020-01-08.db');
  assert.equal(copias.at(-1), `zapdesk-${r.date}.db`);
  const notas = fs.readdirSync(BK).filter((f) => f.endsWith('.retrato.json')).map((f) => f.replace('.retrato.json', '')).sort();
  assert.deepEqual(notas, copias, 'uma anotação por cópia que ficou');
});

test('Dropbox: cópia maior que o limite do envio simples sobe EM PARTES e chega inteira', async () => {
  db.setSetting('dropbox_app_key', 'appfalso213');
  db.setSetting('dropbox_refresh_token', 'refresh-falso-213');
  backup.setDropboxFetch(D.fetch); // zera o acesso guardado
  const corpo = crypto.randomBytes(300 * 1024 + 123); // 4 pedaços de 96 KiB (o último incompleto)
  await backup._enviarEmPartes(corpo, 'zapdesk-dia-31.db.zde', 96 * 1024);
  assert.ok(fs.readFileSync(path.join(DBX, 'zapdesk-dia-31.db.zde')).equals(corpo));
  const rotas = D.chamadas.filter((c) => c.url.includes('upload_session')).map((c) => c.url.split('/').pop());
  assert.deepEqual(rotas, ['start', 'append_v2', 'append_v2', 'finish']);
  // tamanho múltiplo exato do pedaço e corpo menor que um pedaço também fecham
  for (const n of [192 * 1024, 1000]) {
    const b = crypto.randomBytes(n);
    await backup._enviarEmPartes(b, `exato-${n}.bin`, 96 * 1024);
    assert.ok(fs.readFileSync(path.join(DBX, `exato-${n}.bin`)).equals(b), `corpo de ${n} bytes`);
  }
  // o simulado recusa, como o Dropbox de verdade, o envio simples acima do limite (era o que acontecia com banco grande)
  const simples = await D.fetch('https://content.dropboxapi.com/2/files/upload', { method: 'POST', headers: { Authorization: 'Bearer acesso-falso-213', 'Dropbox-API-Arg': JSON.stringify({ path: '/grande.bin' }) }, body: corpo });
  assert.equal(simples.status, 413);
  assert.ok(backup.LIMITE_SIMPLES < 150 * 1024 * 1024, 'acima de 140 MB o backup usa o envio em partes');
  // falha no meio do envio em partes vira erro claro (o backup registra e tenta de novo na próxima rodada)
  D.falhar = (url) => (url.endsWith('/append_v2') ? 500 : null);
  await assert.rejects(() => backup._enviarEmPartes(corpo, 'falha.bin', 96 * 1024), /Falha ao enviar para o Dropbox em partes \(append_v2 500/);
  D.falhar = null;
  assert.equal(fs.existsSync(path.join(DBX, 'falha.bin')), false);
});

test('backup completo com o Dropbox simulado: banco e arquivos chegam; falha do Dropbox não impede o teste da cópia local', async () => {
  fs.mkdirSync(path.join(DIR, 'media'), { recursive: true });
  fs.writeFileSync(path.join(DIR, 'media', 'foto-213.jpg'), 'foto fictícia 213');
  D = dropboxFalso(DBX); // agora com o limite de verdade do envio simples (150 MB)
  backup.setDropboxFetch(D.fetch);
  backup.arquivos.setDropbox({ fetch: D.fetch });
  let antes = ensaio.statusTeste().ultimo.at;
  const r = await backup.runBackup();
  assert.equal(r.dropbox, 'ok', r.error);
  await depoisDoBackup(antes);
  for (let i = 0; i < 200 && backup.arquivos.isRunning(); i++) await esperar(25);
  await backup.arquivos.syncFiles();
  assert.ok(fs.existsSync(path.join(DBX, r.dropbox_arquivo)));
  assert.ok(fs.existsSync(path.join(DBX, 'arquivos', 'media', 'foto-213.jpg.zde')));
  D.falhar = () => 507; // Dropbox cheio/fora do ar
  antes = ensaio.statusTeste().ultimo.at;
  const falhou = await backup.runBackup();
  assert.equal(falhou.local, true);
  assert.equal(falhou.dropbox, 'erro');
  const t = await depoisDoBackup(antes);
  assert.equal(t.ok, true, 'a cópia local continua boa e testada');
  D.falhar = null;
});

test('213: pelo botão, a função recusa quem não é administrador (Lion, rotina, atendente) sem rodar o teste', async () => {
  const antes = db.getSetting('backup_teste_restauracao');
  const recusa = (e) => e?.status === 403 && e?.code === 'SEM_PERMISSAO';
  for (const actor of [null, { type: 'lion' }, { type: 'system' }, { type: 'user' }, { type: 'user', user: { id: 9, role: 'agent' } }]) {
    await assert.rejects(ensaio.testarRestauracao({ origem: 'manual', actor }), recusa, JSON.stringify(actor));
  }
  assert.equal(db.getSetting('backup_teste_restauracao'), antes, 'nada foi gravado');
});

