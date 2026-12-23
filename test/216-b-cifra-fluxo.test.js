// Frente 216 — P-213e: a cifra da cópia do banco e a restauração passaram a ler e gravar EM FLUXO (um pedaço por vez),
// sem carregar o banco inteiro na memória. O FORMATO do arquivo .db.zde NÃO mudou — e é isso que este arquivo prova:
//   - cópia cifrada pelo código ANTIGO (em memória) abre com a ferramenta NOVA;
//   - cópia cifrada pelo código NOVO (em fluxo) abre com a ferramenta ANTIGA (cópia congelada em
//     test/216-restaurar-banco-antigo.mjs) e com a decifra em memória de sempre;
//   - arquivo alterado, cortado ou aberto com outra chave é recusado e nada fica gravado no destino;
//   - o backup envia a cópia cifrada lendo o ARQUIVO em pedaços, e o que chega é igual, byte a byte;
//   - quando o teste de restauração não passa pela cifra, o resultado DIZ isso e a Saúde do sistema avisa.
// Rodar: npm test   (pastas temporárias, Dropbox simulado local, sem rede; dados fictícios)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { dropboxFalso } from './apoio-dropbox-falso.js';
import { restaurarBanco, abrirCopiaBanco, BANCO_AAD } from '../src/tools/restaurar-banco.mjs';
import * as antiga from './216-restaurar-banco-antigo.mjs';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-216b-'));
process.env.DATA_DIR = path.join(DIR, 'data');
fs.mkdirSync(process.env.DATA_DIR, { recursive: true });
const KEY = crypto.randomBytes(32);
process.env.DOCS_ENCRYPTION_KEY = KEY.toString('hex');
const DBX = path.join(DIR, 'dropbox-falso');
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

/** A cifra como era feita ANTES da 216, escrita aqui de novo (não depende de src/): tudo em memória, etiqueta no cabeçalho. */
function cifrarComoAntes(buf, aad, key = KEY) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const enc = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([Buffer.from('ZDE1'), iv, c.getAuthTag(), enc]);
}
/** Um banco de verdade com várias páginas (fictício). */
function bancoDeExemplo(nome, linhas = 4000) {
  const arq = path.join(DIR, nome);
  const d = new Database(arq);
  d.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, doc TEXT); CREATE TABLE lancamentos (id INTEGER PRIMARY KEY, valor INTEGER, historico TEXT)');
  d.prepare('INSERT INTO users (name) VALUES (?)').run('Administrador fictício');
  const c = d.prepare('INSERT INTO customers (name, doc) VALUES (?, ?)');
  const l = d.prepare('INSERT INTO lancamentos (valor, historico) VALUES (?, ?)');
  d.transaction(() => { for (let i = 0; i < linhas; i++) { c.run(`Cliente fictício ${i}`, String(10000000000 + i)); l.run(i * 7, `lançamento fictício ${i} ${'x'.repeat(60)}`); } })();
  d.close();
  return arq;
}

let cripto, db, backup, ensaio, D;
before(async () => {
  db = await import('../src/db.js');
  await import('../src/lion/index.js');
  cripto = await import('../src/core/docs-crypto.js');
  backup = await import('../src/backup.js');
  ensaio = await import('../src/backup-ensaio.js');
  D = dropboxFalso(DBX);
  backup.setDropboxFetch(D.fetch);
  backup.arquivos.setDropbox({ fetch: D.fetch });
});
const admin = () => ({ type: 'user', user: db.db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get() });
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

test('cópia cifrada pelo código ANTIGO (em memória) abre com a ferramenta NOVA (em fluxo), byte a byte', async () => {
  const banco = bancoDeExemplo('antes.db');
  // (1) o algoritmo antigo escrito no próprio teste; (2) a função encrypt() do sistema, que não mudou
  for (const [nome, cifrado] of [['reescrito', cifrarComoAntes(fs.readFileSync(banco), BANCO_AAD)], ['encrypt', cripto.encrypt(fs.readFileSync(banco), BANCO_AAD)]]) {
    const origem = path.join(DIR, `antes-${nome}.db.zde`);
    fs.writeFileSync(origem, cifrado);
    const destino = path.join(DIR, `antes-${nome}-restaurado.db`);
    const r = await restaurarBanco(origem, destino, KEY.toString('hex'));
    assert.equal(r.cifrado, true, nome);
    assert.equal(r.bytes, fs.statSync(banco).size, nome);
    assert.equal(r.clientes, 4000, nome);
    assert.equal(sha(destino), sha(banco), `${nome}: o banco restaurado é igual ao original`);
    assert.deepEqual(fs.readdirSync(DIR).filter((f) => f.includes('.restaurando-')), [], 'não sobra arquivo provisório');
  }
});

test('cópia cifrada pelo código NOVO (em fluxo) abre com a ferramenta ANTIGA e com a decifra em memória: o formato não mudou', async () => {
  const banco = bancoDeExemplo('depois.db');
  const origem = path.join(DIR, 'depois.db.zde');
  const info = await cripto.encryptFile(banco, origem, BANCO_AAD);
  const cifrado = fs.readFileSync(origem);
  const claro = fs.readFileSync(banco);
  // o desenho do arquivo: "ZDE1" | vetor inicial (12) | etiqueta (16) | conteúdo cifrado do mesmo tamanho do banco
  assert.equal(cifrado.subarray(0, 4).toString(), 'ZDE1');
  assert.equal(cifrado.length, claro.length + 32);
  assert.deepEqual(info, { bytes: claro.length, cifrado: claro.length + 32 });
  assert.equal(cifrado.includes('SQLite format 3'), false, 'nada do banco aparece em claro');
  assert.ok(!cifrado.subarray(16, 32).equals(Buffer.alloc(16)), 'a etiqueta foi gravada no lugar reservado');
  assert.equal(fs.statSync(origem).mode & 0o777, 0o600);
  // ferramenta antiga (cópia congelada de antes da 216), pelas duas portas: em memória e gravando o destino
  assert.ok(antiga.abrirCopiaBanco(cifrado, KEY.toString('hex')).banco.equals(claro));
  const destinoAntigo = path.join(DIR, 'depois-pela-antiga.db');
  const r = await antiga.restaurarBanco(origem, destinoAntigo, KEY.toString('base64'));
  assert.equal(r.cifrado, true);
  assert.equal(sha(destinoAntigo), sha(banco));
  // decifra em memória do sistema e a ferramenta nova
  assert.ok(cripto.decrypt(cifrado, BANCO_AAD).equals(claro));
  assert.ok(abrirCopiaBanco(cifrado, KEY.toString('hex')).banco.equals(claro));
  const destinoNovo = path.join(DIR, 'depois-pela-nova.db');
  await restaurarBanco(origem, destinoNovo, KEY.toString('hex'));
  assert.equal(sha(destinoNovo), sha(banco));
  // outro dado autenticado (ex.: um documento de cliente) não abre como cópia do banco
  assert.throws(() => cripto.decrypt(cifrado, 'outro:uso'));
});

test('cifra em fluxo: qualquer tamanho (vazio, um byte, na borda do pedaço, vários pedaços) volta igual', async () => {
  const pedaco = 4096;
  for (const n of [0, 1, 15, 16, 17, pedaco - 1, pedaco, pedaco + 1, 3 * pedaco, 5 * pedaco + 333]) {
    const claro = crypto.randomBytes(n);
    const src = path.join(DIR, `t-${n}.bin`); const dst = path.join(DIR, `t-${n}.bin.zde`);
    fs.writeFileSync(src, claro);
    await cripto.encryptFile(src, dst, 'teste:216', { pedaco });
    const cifrado = fs.readFileSync(dst);
    assert.equal(cifrado.length, n + 32, `${n} bytes`);
    assert.ok(cripto.decrypt(cifrado, 'teste:216').equals(claro), `${n} bytes voltam iguais`);
    assert.ok(cifrarComoAntes(claro, 'teste:216').length === cifrado.length, 'mesmo tamanho do formato antigo');
  }
});

test('cifra em fluxo: nunca sobrescreve e, se falhar no meio, não deixa arquivo pela metade', async () => {
  const src = path.join(DIR, 'existe.bin'); fs.writeFileSync(src, 'conteúdo fictício');
  const dst = path.join(DIR, 'ja-existe.zde'); fs.writeFileSync(dst, 'arquivo de outra pessoa');
  await assert.rejects(() => cripto.encryptFile(src, dst, 'teste:216'), /EEXIST/);
  assert.equal(fs.readFileSync(dst, 'utf8'), 'arquivo de outra pessoa', 'o arquivo que já existia fica como estava');
  const novo = path.join(DIR, 'origem-sumiu.zde');
  await assert.rejects(() => cripto.encryptFile(path.join(DIR, 'nao-existe.bin'), novo, 'teste:216'), /ENOENT/);
  assert.equal(fs.existsSync(novo), false, 'falhou no meio: nada fica gravado');
});

test('arquivo alterado, cortado, de outra chave ou sem chave é recusado e NADA fica no destino', async () => {
  const banco = bancoDeExemplo('recusas.db', 1500);
  const boa = path.join(DIR, 'recusas.db.zde');
  await cripto.encryptFile(banco, boa, BANCO_AAD);
  const b = fs.readFileSync(boa);
  const troca = (pos) => { const x = Buffer.from(b); x[pos] ^= 0x01; return x; };
  const casos = {
    'um bit trocado no meio do conteúdo': [troca(Math.floor(b.length / 2)), KEY.toString('hex')],
    'um bit trocado no último byte': [troca(b.length - 1), KEY.toString('hex')],
    'um bit trocado na etiqueta': [troca(20), KEY.toString('hex')],
    'um bit trocado no vetor inicial': [troca(8), KEY.toString('hex')],
    'cortado no meio': [b.subarray(0, Math.floor(b.length * 0.7)), KEY.toString('hex')],
    'cortado dentro do cabeçalho': [b.subarray(0, 20), KEY.toString('hex')],
    'etiqueta ainda zerada (cifra interrompida)': [Buffer.concat([b.subarray(0, 16), Buffer.alloc(16), b.subarray(32)]), KEY.toString('hex')],
    'outra chave': [b, crypto.randomBytes(32).toString('hex')],
    'sem chave': [b, ''],
  };
  for (const [nome, [conteudo, chave]] of Object.entries(casos)) {
    const origem = path.join(DIR, 'recusa.db.zde'); fs.writeFileSync(origem, conteudo);
    const destino = path.join(DIR, 'recusa-destino.db');
    await assert.rejects(() => restaurarBanco(origem, destino, chave), /não foi possível decifrar|esta cópia é cifrada/, nome);
    assert.deepEqual(fs.readdirSync(DIR).filter((f) => f.startsWith('recusa-destino')), [], `${nome}: nem destino nem provisório`);
  }
  // conteúdo autêntico que não é um banco: decifra, mas a ferramenta recusa e apaga
  const naoBanco = path.join(DIR, 'nao-banco.txt'); fs.writeFileSync(naoBanco, 'isto não é um banco '.repeat(500));
  const naoBancoZde = path.join(DIR, 'nao-banco.zde');
  await cripto.encryptFile(naoBanco, naoBancoZde, BANCO_AAD);
  await assert.rejects(() => restaurarBanco(naoBancoZde, path.join(DIR, 'recusa-destino.db'), KEY.toString('hex')), /não é um banco SQLite/);
  assert.deepEqual(fs.readdirSync(DIR).filter((f) => f.startsWith('recusa-destino')), []);
  // arquivo que não é cópia nenhuma
  const lixo = path.join(DIR, 'lixo.bin'); fs.writeFileSync(lixo, 'lixo qualquer');
  await assert.rejects(() => restaurarBanco(lixo, path.join(DIR, 'recusa-destino.db'), KEY.toString('hex')), /não é uma cópia do banco/);
  // cópia antiga sem cifra continua restaurando (em fluxo também), sem precisar da chave
  const r = await restaurarBanco(banco, path.join(DIR, 'sem-cifra-restaurada.db'), '');
  assert.equal(r.cifrado, false);
  assert.equal(sha(path.join(DIR, 'sem-cifra-restaurada.db')), sha(banco));
});

test('backup com a cifra ligada: a cópia cifrada sobe lendo o ARQUIVO (simples e em partes), chega igual e o provisório é apagado', async () => {
  db.setSetting('dropbox_app_key', 'appfalso216');
  db.setSetting('dropbox_refresh_token', 'refresh-falso-216');
  backup.setDropboxFetch(D.fetch);
  backup.arquivos.recoveryKit();
  db.db.prepare("INSERT INTO audit_log (company_id, actor_type, actor_id, action, entity, at) VALUES (1, 'user', ?, 'backup.chaves_baixadas', 'backup', ?)").run(String(admin().user.id), Math.floor(Date.now() / 1000));
  backup.definirCifraBanco(admin(), { ligar: true, confirmo: true });
  const r = await backup.runBackup();
  assert.equal(r.dropbox, 'ok', r.error);
  assert.equal(r.dropbox_cifrado, true);
  assert.match(r.dropbox_arquivo, /^zapdesk-dia-\d\d\.db\.zde$/);
  const BK = path.join(process.env.DATA_DIR, 'backups');
  const local = path.join(BK, `zapdesk-${r.date}.db`);
  const enviado = fs.readFileSync(path.join(DBX, r.dropbox_arquivo));
  assert.equal(enviado.subarray(0, 4).toString(), 'ZDE1');
  assert.ok(antiga.abrirCopiaBanco(enviado, KEY.toString('hex')).banco.equals(fs.readFileSync(local)), 'o que subiu abre com a ferramenta antiga e é a cópia do dia');
  assert.deepEqual(fs.readdirSync(BK).filter((f) => f.includes('.enviando')), [], 'a cópia cifrada provisória não fica no servidor');
  for (let i = 0; i < 400 && (ensaio.emAndamento() || backup.arquivos.isRunning()); i++) await esperar(25);
  // o mesmo arquivo cifrado, enviado EM PARTES a partir do disco (pedaços de 64 KiB): chega igual
  const preparo = await backup.prepararEnvioBanco(local, '31');
  assert.equal(preparo.cifrado, true);
  assert.equal(preparo.apagar, true);
  assert.equal(preparo.name, 'zapdesk-dia-31.db.zde');
  assert.equal(typeof preparo.file, 'string', 'devolve o caminho do arquivo, não o conteúdo em memória');
  await backup._enviarEmPartes(preparo.file, preparo.name, 64 * 1024);
  const emPartes = fs.readFileSync(path.join(DBX, 'zapdesk-dia-31.db.zde'));
  assert.ok(emPartes.equals(fs.readFileSync(preparo.file)), 'o que chegou em partes é o arquivo cifrado inteiro');
  assert.ok(D.chamadas.filter((c) => c.url.includes('upload_session')).length >= 3, 'foi mesmo em partes');
  const destino = path.join(DIR, 'do-dropbox.db');
  fs.writeFileSync(path.join(DIR, 'do-dropbox.db.zde'), emPartes);
  await restaurarBanco(path.join(DIR, 'do-dropbox.db.zde'), destino, KEY.toString('hex'));
  assert.equal(sha(destino), sha(local));
  fs.rmSync(preparo.file, { force: true });
  // cifra desligada: sobe a própria cópia do dia (sem provisório), com o aviso de sempre
  backup.definirCifraBanco(admin(), { ligar: false });
  const sem = await backup.prepararEnvioBanco(local, '31');
  assert.deepEqual({ file: sem.file, name: sem.name, cifrado: sem.cifrado, apagar: sem.apagar }, { file: local, name: 'zapdesk-dia-31.db', cifrado: false, apagar: false });
  assert.equal(sem.aviso, backup.AVISO_DESLIGADA);
});

test('teste de restauração: passa pela cifra em fluxo; quando NÃO passa, o resultado diz e a Saúde do sistema avisa', async () => {
  for (let i = 0; i < 400 && ensaio.emAndamento(); i++) await esperar(25);
  backup.definirCifraBanco(admin(), { ligar: true, confirmo: true });
  const com = await ensaio.testarRestauracao({ origem: 'manual', actor: admin() });
  assert.equal(com.ok, true, com.detalhe);
  assert.equal(com.cifrado, true);
  assert.equal(com.cifra_pulada, undefined);
  assert.match(com.detalhe, /passando pela cifra/);
  assert.equal(ensaio.situacaoTeste().status, 'ok');
  assert.ok(ensaio.CIFRA_MAX >= 32 * 1024 ** 3, 'o teto de 1 GB da 213 (cifra em memória) acabou: só sobra o limite da própria cifra');
  // cópia acima do limite da cifra (simulado com um teto pequeno): restaura sem a cifra e AVISA com clareza
  ensaio._definirCifraMax(1024);
  try {
    const sem = await ensaio.testarRestauracao({ origem: 'manual', actor: admin() });
    assert.equal(sem.ok, true, sem.detalhe);
    assert.equal(sem.cifrado, false);
    assert.match(sem.cifra_pulada, /passa do limite da cifra/);
    assert.match(sem.detalhe, /ATENÇÃO: a etapa da CIFRA foi pulada/);
    assert.doesNotMatch(sem.detalhe, /passando pela cifra/);
    const s = ensaio.situacaoTeste();
    assert.equal(s.status, 'aviso', 'não aparece como "tudo certo"');
    assert.match(s.detalhe, /etapa da CIFRA foi pulada/);
    assert.equal(ensaio.checagens().find((c) => c.key === 'restauracao').status, 'aviso');
    assert.match(ensaio.statusTeste().historico[0].detalhe, /etapa da CIFRA foi pulada/, 'o histórico guarda o motivo');
  } finally { ensaio._definirCifraMax(null); }
  // cifra desligada: não há etapa de cifra a pular, e nada é avisado
  backup.definirCifraBanco(admin(), { ligar: false });
  const desligada = await ensaio.testarRestauracao({ origem: 'manual', actor: admin() });
  assert.equal(desligada.ok, true, desligada.detalhe);
  assert.equal(desligada.cifra_pulada, undefined);
  assert.equal(ensaio.situacaoTeste().status, 'ok');
});
