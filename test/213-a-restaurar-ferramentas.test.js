// 213 (ensaio de desastre): as FERRAMENTAS de restauração. Defeitos achados restaurando uma base de verdade numa pasta
// vazia, seguindo só a documentação — cada teste abaixo falhava antes da correção:
//  - cópia danificada deixava um banco ruim gravado no destino (e a tentativa seguinte esbarrava em "o destino já existe");
//  - sobra de <banco>-wal/-shm de um banco anterior ao lado do destino não era percebida;
//  - a ferramenta dos arquivos terminava "com sucesso" (código 0) mesmo quando nenhum arquivo abria com a chave, e só
//    aceitava a chave em hex (o servidor aceita base64 também);
//  - a chave 2 do arquivo de chaves, quando vinha da variável ZAPDESK_SECRET_KEY, não abria os segredos depois de gravada
//    em data/.secret-key como manda o roteiro;
//  - nada conferia que o banco restaurado tem os MESMOS dados da cópia (retrato: contagem e soma de todas as tabelas).
// Rodar: npm test   (pastas temporárias, sem rede)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { restaurarBanco, BANCO_AAD } from '../src/tools/restaurar-banco.mjs';
import { retratoBanco, compararRetratos } from '../src/tools/retrato-banco.mjs';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-213a-data-')); // o último teste importa src/backup-arquivos.js (abre o banco): pasta temporária, nunca data/

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-213a-'));
const RAIZ = path.resolve('.');
const KEY = crypto.randomBytes(32);
const cifrar = (buf, aad, key = KEY) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(aad)); const e = Buffer.concat([c.update(buf), c.final()]); return Buffer.concat([Buffer.from('ZDE1'), iv, c.getAuthTag(), e]); };
const cli = (ferramenta, args, env = {}) => { const limpo = { ...process.env }; delete limpo.DOCS_ENCRYPTION_KEY; delete limpo.ZAPDESK_SECRET_KEY; const r = spawnSync(process.execPath, [path.join(RAIZ, 'src/tools', ferramenta), ...args], { encoding: 'utf8', env: { ...limpo, ...env } }); return { codigo: r.status, saida: `${r.stdout}${r.stderr}` }; };

/** Um banco pequeno de verdade (várias páginas), como a cópia que o backup faz. */
function bancoDeExemplo(nome, linhas = 3000) {
  const arq = path.join(DIR, nome);
  const d = new Database(arq);
  d.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, doc TEXT); CREATE TABLE lancamentos (id INTEGER PRIMARY KEY, valor INTEGER, historico TEXT)');
  d.prepare('INSERT INTO users (name) VALUES (?)').run('Administrador fictício');
  const c = d.prepare('INSERT INTO customers (name, doc) VALUES (?, ?)');
  const l = d.prepare('INSERT INTO lancamentos (valor, historico) VALUES (?, ?)');
  d.transaction(() => { for (let i = 0; i < linhas; i++) { c.run(`Cliente fictício ${i}`, String(10000000000 + i)); l.run(i * 7, `lançamento fictício ${i} ${'x'.repeat(40)}`); } })();
  d.close();
  return arq;
}

test('cópia boa: restaura, confere e diz o que tem dentro (tabelas, linhas, usuários, clientes)', async () => {
  const origem = bancoDeExemplo('boa.db');
  const destino = path.join(DIR, 'boa-restaurada.db');
  const r = await restaurarBanco(origem, destino);
  assert.equal(r.cifrado, false);
  assert.equal(r.tabelas, 3);
  assert.equal(r.linhas, 6001);
  assert.equal(r.usuarios, 1);
  assert.equal(r.clientes, 3000);
  assert.deepEqual(fs.readdirSync(DIR).filter((f) => f.startsWith('boa-restaurada')), ['boa-restaurada.db'], 'não sobra arquivo provisório');
  const saida = cli('restaurar-banco.mjs', [origem, path.join(DIR, 'boa-cli.db')]);
  assert.equal(saida.codigo, 0);
  assert.match(saida.saida, /verificação ok; 3 tabelas, 6001 linhas, 1 usuários, 3000 clientes/);
});

test('cópia truncada ou com páginas estragadas é recusada e NÃO deixa banco ruim no destino', async () => {
  const boa = fs.readFileSync(bancoDeExemplo('para-estragar.db'));
  const casos = { truncada: boa.subarray(0, Math.floor(boa.length * 0.6)), cabecalho: Buffer.concat([boa.subarray(0, 4096), crypto.randomBytes(boa.length - 4096)]) };
  for (const [nome, conteudo] of Object.entries(casos)) {
    const origem = path.join(DIR, `${nome}.db`);
    fs.writeFileSync(origem, conteudo);
    const destino = path.join(DIR, `${nome}-restaurada.db`);
    await assert.rejects(() => restaurarBanco(origem, destino), /danificada ou incompleta/, nome);
    assert.deepEqual(fs.readdirSync(DIR).filter((f) => f.startsWith(`${nome}-restaurada`)), [], `${nome}: nada fica gravado`);
    const pelaLinha = cli('restaurar-banco.mjs', [origem, destino]);
    assert.equal(pelaLinha.codigo, 1);
    assert.match(pelaLinha.saida, /^Erro: .*danificada ou incompleta/m);
    assert.equal(fs.existsSync(destino), false);
  }
});

test('cópia cifrada: chave errada, arquivo truncado e 1 byte trocado são recusados; a chave certa abre', async () => {
  const boa = fs.readFileSync(bancoDeExemplo('para-cifrar.db'));
  const zde = cifrar(boa, BANCO_AAD);
  const hex = KEY.toString('hex');
  const destino = path.join(DIR, 'cifrada-restaurada.db');
  const casos = [['chave errada', zde, crypto.randomBytes(32).toString('hex')], ['truncada', zde.subarray(0, Math.floor(zde.length / 2)), hex], ['byte trocado', (() => { const b = Buffer.from(zde); b[b.length - 100] ^= 1; return b; })(), hex], ['sem chave', zde, '']];
  for (const [nome, conteudo, chave] of casos) {
    const origem = path.join(DIR, 'caso.db.zde');
    fs.writeFileSync(origem, conteudo);
    await assert.rejects(() => restaurarBanco(origem, destino, chave), /não foi possível decifrar|esta cópia é cifrada/, nome);
    assert.equal(fs.existsSync(destino), false, `${nome}: nada gravado`);
  }
  fs.writeFileSync(path.join(DIR, 'certa.db.zde'), zde);
  const r = await restaurarBanco(path.join(DIR, 'certa.db.zde'), destino, KEY.toString('base64'));
  assert.equal(r.cifrado, true);
  assert.ok(fs.readFileSync(destino).equals(boa), 'byte a byte igual à cópia');
});

test('nunca restaura por cima: destino existente fica intacto; sobra de -wal/-shm do banco anterior também barra', async () => {
  const origem = bancoDeExemplo('origem-por-cima.db', 50);
  const existente = path.join(DIR, 'ja-existe.db');
  fs.writeFileSync(existente, 'banco em uso (fictício)');
  await assert.rejects(() => restaurarBanco(origem, existente), /o destino já existe/);
  assert.equal(fs.readFileSync(existente, 'utf8'), 'banco em uso (fictício)');
  for (const suf of ['-wal', '-shm']) {
    const destino = path.join(DIR, `com-sobra${suf}.db`);
    fs.writeFileSync(destino + suf, 'sobra do banco anterior');
    await assert.rejects(() => restaurarBanco(origem, destino), /sobrou um arquivo do banco anterior/);
    assert.equal(fs.existsSync(destino), false);
    assert.equal(fs.readFileSync(destino + suf, 'utf8'), 'sobra do banco anterior', 'a sobra não é apagada pela ferramenta');
  }
});

test('retrato: bancos com os mesmos dados são IGUAIS; uma linha a menos ou um valor trocado aparece', async () => {
  const a = bancoDeExemplo('retrato-a.db', 200);
  const b = path.join(DIR, 'retrato-b.db');
  fs.copyFileSync(a, b);
  const ra = await retratoBanco(a);
  assert.equal(ra.integridade, 'ok');
  assert.equal(ra.n_tabelas, 3);
  assert.equal(ra.linhas, 401);
  assert.deepEqual(compararRetratos(ra, await retratoBanco(b)), []);
  assert.match(cli('retrato-banco.mjs', [a, '--comparar', b]).saida, /IGUAIS: as 3 tabelas/);
  const d = new Database(b);
  d.prepare('UPDATE lancamentos SET valor = valor + 1 WHERE id = 7').run();
  d.prepare('DELETE FROM customers WHERE id = 3').run();
  d.close();
  const dif = compararRetratos(ra, await retratoBanco(b));
  assert.deepEqual(dif.map((x) => x.tabela), ['customers', 'lancamentos']);
  const comparar = cli('retrato-banco.mjs', [a, '--comparar', b]);
  assert.equal(comparar.codigo, 3);
  assert.match(comparar.saida, /DIFERENTES em 2 tabela/);
  // também compara com o retrato guardado em JSON (o que o backup anota ao lado da cópia)
  fs.writeFileSync(path.join(DIR, 'retrato-a.json'), JSON.stringify({ retrato: ra }));
  assert.equal(cli('retrato-banco.mjs', [a, '--comparar', path.join(DIR, 'retrato-a.json')]).codigo, 0);
});

test('arquivos: chave errada termina com ERRO (código 1) e não cria arquivo vazio; chave certa (hex ou base64) restaura e diz a identificação', () => {
  const baixado = path.join(DIR, 'arquivos');
  fs.mkdirSync(path.join(baixado, 'media'), { recursive: true });
  fs.mkdirSync(path.join(baixado, 'vistorias'), { recursive: true });
  fs.writeFileSync(path.join(baixado, 'media', 'foto.jpg.zde'), cifrar(Buffer.from('conteúdo da foto fictícia'), 'backup:media/foto.jpg'));
  fs.writeFileSync(path.join(baixado, 'vistorias', 'v1.bin'), 'já cifrado pelo sistema');
  const id = crypto.createHash('sha256').update(KEY).digest('hex').slice(0, 12);

  const errado = path.join(DIR, 'data-chave-errada');
  const r1 = cli('restaurar-arquivos.mjs', [baixado, errado], { DOCS_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex') });
  assert.equal(r1.codigo, 1, 'antes da 213 terminava com código 0');
  assert.match(r1.saida, /1 arquivo\(s\) não abriram/);
  assert.equal(fs.existsSync(path.join(errado, 'media', 'foto.jpg')), false, 'não deixa arquivo vazio');

  for (const [nome, chave] of [['hex', KEY.toString('hex')], ['base64', KEY.toString('base64')]]) {
    const destino = path.join(DIR, `data-${nome}`);
    const r = cli('restaurar-arquivos.mjs', [baixado, destino], { DOCS_ENCRYPTION_KEY: chave });
    assert.equal(r.codigo, 0, `${nome}: ${r.saida}`);
    assert.match(r.saida, new RegExp(`identificação ${id}`));
    assert.equal(fs.readFileSync(path.join(destino, 'media', 'foto.jpg'), 'utf8'), 'conteúdo da foto fictícia');
    assert.equal(fs.readFileSync(path.join(destino, 'vistorias', 'v1.bin'), 'utf8'), 'já cifrado pelo sistema');
    // rodar de novo não sobrescreve nada
    fs.writeFileSync(path.join(destino, 'media', 'foto.jpg'), 'alterado depois');
    const de_novo = cli('restaurar-arquivos.mjs', [baixado, destino], { DOCS_ENCRYPTION_KEY: chave });
    assert.match(de_novo.saida, /ja_existiam: 2/);
    assert.equal(fs.readFileSync(path.join(destino, 'media', 'foto.jpg'), 'utf8'), 'alterado depois');
  }
  assert.equal(cli('restaurar-arquivos.mjs', [path.join(DIR, 'pasta-que-nao-existe'), path.join(DIR, 'x')], { DOCS_ENCRYPTION_KEY: KEY.toString('hex') }).codigo, 1);
  assert.equal(cli('restaurar-arquivos.mjs', [baixado, path.join(DIR, 'x')], { DOCS_ENCRYPTION_KEY: 'curta' }).codigo, 1);
});

test('arquivo de chaves: a chave 2 vinda da variável do servidor, gravada em data/.secret-key, abre os segredos', () => {
  const d1 = path.join(DIR, 'servidor-com-variavel'); const d2 = path.join(DIR, 'servidor-novo');
  fs.mkdirSync(d1); fs.mkdirSync(d2);
  const rodar = (dataDir, env, codigo) => {
    const limpo = { ...process.env }; delete limpo.ZAPDESK_SECRET_KEY; delete limpo.DOCS_ENCRYPTION_KEY;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', codigo], { cwd: RAIZ, encoding: 'utf8', env: { ...limpo, DATA_DIR: dataDir, ...env } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.split('\n').find((l) => l.startsWith('SAIDA '))?.slice(6);
  };
  const saida = JSON.parse(rodar(d1, { ZAPDESK_SECRET_KEY: 'frase secreta fictícia do servidor 213' },
    "const s = await import('./src/core/segredos.js'); const a = await import('./src/backup-arquivos.js'); console.log('SAIDA ' + JSON.stringify({ blob: s.encrypt('segredo-ficticio-213'), kit: a.recoveryKit() })); process.exit(0);"));
  const chave2 = saida.kit.match(/ZAPDESK_SECRET_KEY_HEX=(\S+)/)[1];
  assert.match(chave2, /^[0-9a-f]{64}$/, 'a chave 2 do arquivo de chaves tem de ser os 64 caracteres que vão para data/.secret-key');
  fs.writeFileSync(path.join(d2, '.secret-key'), chave2);
  const aberto = rodar(d2, {}, `const s = await import('./src/core/segredos.js'); console.log('SAIDA ' + s.decrypt(${JSON.stringify(saida.blob)})); process.exit(0);`);
  assert.equal(aberto, 'segredo-ficticio-213');
  assert.equal(fs.readFileSync(path.join(d2, '.secret-key'), 'utf8'), chave2, 'o sistema não troca a chave gravada');
});

test('toda pasta de arquivos que o sistema grava em data/ está no backup dos arquivos (ou é uma exceção conhecida)', async () => {
  const { FOLDERS } = await import('../src/backup-arquivos.js');
  const noBackup = new Set(FOLDERS.map((f) => f.dir));
  // o que NÃO é pasta de arquivos do backup: o próprio banco, as cópias locais, as chaves (vão no arquivo de chaves de
  // recuperação) e a sessão do WhatsApp (reconecta pelo QR Code — docs/RESTAURACAO.md)
  const excecoes = new Set(['zapdesk.db', 'backups', 'docs.key', '.secret-key', 'whatsapp-auth']);
  const fora = new Set();
  const andar = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { andar(full); continue; }
      if (!/\.m?js$/.test(e.name)) continue;
      for (const m of fs.readFileSync(full, 'utf8').matchAll(/path\.join\(DATA_DIR,\s*'([^']+)'/g)) if (!noBackup.has(m[1]) && !excecoes.has(m[1])) fora.add(`${m[1]} (${path.relative(RAIZ, full)})`);
    }
  };
  andar(path.join(RAIZ, 'src'));
  assert.deepEqual([...fora], [], 'pasta gravada em data/ que não entra no backup dos arquivos: acrescente em FOLDERS (src/backup-arquivos.js)');
});
