// 213: rota POST /api/backup/teste-restauracao ("Testar restauração agora", Ajustes › Backup) no servidor de verdade
// (DATA_DIR temporário, sem rede, Dropbox desligado). Quem não é administrador desta instalação → 403; sem login → 401;
// administrador → restaura a última cópia numa pasta temporária, confere e registra na auditoria. A situação aparece em
// GET /api/backup e na Saúde do sistema (GET /api/system/health).
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { subir, ok } from './e2e-servidor.js';

let S, ckAdmin, ckAgente, ckOutra;
before(async () => {
  S = await subir('213-rota');
  S.empresa(2, 'Outra empresa 213');
  S.user('agente213', { perms: ['backup.cifra', 'seguranca.ver'] }); // permissão avulsa não basta: a rota é de administrador
  S.user('outra213', { role: 'admin', company: 2 });
  ckAdmin = await S.login('admin', 'admin123');
  ckAgente = await S.login('agente213');
  ckOutra = await S.login('outra213');
});
after(() => S?.stop());

const esperarTeste = async (antes) => {
  for (let i = 0; i < 200; i++) {
    const st = ok(await S.get('/api/backup', ckAdmin));
    if (!st.teste_restauracao.rodando && st.teste_restauracao.ultimo && st.teste_restauracao.ultimo.at !== antes) return st;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`o teste de restauração não terminou: ${JSON.stringify(ok(await S.get('/api/backup', ckAdmin)).teste_restauracao)} ${S.logs.slice(-600)}`);
};

test('quem não pode testar recebe 401/403 e nada é registrado', async () => {
  assert.equal((await S.post('/api/backup/teste-restauracao', {})).status, 401);
  assert.equal((await S.post('/api/backup/teste-restauracao', {}, ckAgente)).status, 403);
  assert.equal((await S.post('/api/backup/teste-restauracao', {}, ckOutra)).status, 403);
  assert.equal((await S.get('/api/backup', ckAgente)).status, 403);
  const d = S.dbx();
  try { assert.equal(d.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'backup.restauracao_testada'").pluck().get(), 0); } finally { d.close(); }
});

test('sem cópia ainda: a tela diz que não há o que testar; a Saúde do sistema não acusa erro de restauração', async () => {
  const st = ok(await S.get('/api/backup', ckAdmin));
  assert.equal(st.teste_restauracao.ultimo, null);
  assert.equal(st.teste_restauracao.situacao.status, 'ok');
  const r = ok(await S.post('/api/backup/teste-restauracao', {}, ckAdmin));
  assert.equal(r.ok, null);
  assert.match(r.detalhe, /Ainda não existe cópia/);
});

test('"Fazer backup agora" → o teste roda sozinho; "Testar restauração agora" → confere de novo e fica na auditoria', async () => {
  const antes = ok(await S.get('/api/backup', ckAdmin)).teste_restauracao.ultimo?.at;
  const b = ok(await S.post('/api/backup/run', {}, ckAdmin));
  assert.equal(b.local, true);
  const st = await esperarTeste(antes);
  assert.equal(st.teste_restauracao.ultimo.origem, 'rotina');
  assert.equal(st.teste_restauracao.ultimo.ok, true, st.teste_restauracao.ultimo.detalhe);
  assert.equal(st.teste_restauracao.ultimo.comparado, true);
  assert.equal(st.teste_restauracao.situacao.status, 'ok');
  assert.ok(fs.existsSync(path.join(S.dataDir, 'backups', `zapdesk-${b.date}.db.retrato.json`)));
  assert.deepEqual(st.local, [`zapdesk-${b.date}.db`], 'a lista de cópias da tela só tem cópias');

  const r = ok(await S.post('/api/backup/teste-restauracao', {}, ckAdmin));
  assert.equal(r.ok, true, r.detalhe);
  assert.equal(r.origem, 'manual');
  assert.match(r.detalhe, /restaurada e conferida: \d+ tabelas, \d+ linhas, iguais às anotadas na hora do backup/);
  assert.equal(fs.existsSync(path.join(S.dataDir, 'backups', 'ensaio-restauracao')), false, 'pasta temporária apagada');
  const d = S.dbx();
  try {
    const a = d.prepare("SELECT actor_type, actor_id, detail FROM audit_log WHERE action = 'backup.restauracao_testada' ORDER BY id").all();
    assert.equal(a.length, 2, 'só os testes pedidos por uma pessoa vão para a auditoria (o de "sem cópia" e este), não o da rotina');
    assert.equal(a[1].actor_type, 'user');
    assert.equal(JSON.parse(a[1].detail).ok, true);
  } finally { d.close(); }
  const h = ok(await S.get('/api/system/health', ckAdmin));
  const c = h.checks.find((x) => x.key === 'restauracao');
  assert.equal(c.label, 'Teste de restauração do backup');
  assert.equal(c.status, 'ok');
});

test('cópia estragada no servidor: o teste falha com mensagem clara e a Saúde do sistema fica em erro', async () => {
  const dir = path.join(S.dataDir, 'backups');
  const copia = fs.readdirSync(dir).find((f) => /^zapdesk-\d{4}-\d{2}-\d{2}\.db$/.test(f));
  const original = fs.readFileSync(path.join(dir, copia));
  const nota = fs.readFileSync(path.join(dir, `${copia}.retrato.json`));
  fs.writeFileSync(path.join(dir, copia), original.subarray(0, Math.floor(original.length / 2)));
  fs.writeFileSync(path.join(dir, `${copia}.retrato.json`), nota); // a anotação continua mais nova que a cópia
  const r = ok(await S.post('/api/backup/teste-restauracao', {}, ckAdmin));
  assert.equal(r.ok, false);
  assert.match(r.detalhe, /mudou depois de feita|NÃO restaurou/);
  const h = ok(await S.get('/api/system/health', ckAdmin));
  const c = h.checks.find((x) => x.key === 'restauracao');
  assert.equal(c.status, 'erro');
  assert.match(c.detail, /FALHOU/);
  assert.equal(h.status, 'erro');
  // um backup novo conserta: a cópia é refeita e o teste volta a passar
  const antes = r.at;
  ok(await S.post('/api/backup/run', {}, ckAdmin));
  const st = await esperarTeste(antes);
  assert.equal(st.teste_restauracao.ultimo.ok, true, st.teste_restauracao.ultimo.detalhe);
  assert.equal(ok(await S.get('/api/system/health', ckAdmin)).checks.find((x) => x.key === 'restauracao').status, 'ok');
});
