// 159: rota POST /api/backup/cifra no servidor de verdade (DATA_DIR temporário, sem rede, Dropbox desligado).
// Atendente → 403; administrador de outra empresa → 403; administrador sem baixar as chaves → 400;
// baixar chaves → ligar (200) → status mostra ligada → desligar (200). Tudo na auditoria.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { subir, ok } from './e2e-servidor.js';

let S, ckAdmin, ckAgente, ckOutra;
before(async () => {
  S = await subir('159-cifra');
  S.empresa(2, 'Outra empresa 159');
  S.user('agente159', { perms: ['backup.cifra'] }); // permissão avulsa não basta: a rota é de administrador
  S.user('outra159', { role: 'admin', company: 2 });
  ckAdmin = await S.login('admin', 'admin123');
  ckAgente = await S.login('agente159');
  ckOutra = await S.login('outra159');
});
after(() => S?.stop());

test('padrão desligado; sem Dropbox conectado não há aviso de cifra (nada sobe)', async () => {
  const st = ok(await S.get('/api/backup', ckAdmin));
  assert.equal(st.cifra_banco.ligada, false);
  assert.equal(st.cifra_banco.chaves_baixadas_em, null);
  assert.equal(st.cifra_banco.aviso, null);
});

test('quem não pode ligar recebe 403 e nada muda', async () => {
  assert.equal((await S.post('/api/backup/cifra', { ligar: true, confirmo: true }, ckAgente)).status, 403);
  assert.equal((await S.post('/api/backup/cifra', { ligar: true, confirmo: true }, ckOutra)).status, 403);
  assert.equal((await S.post('/api/backup/cifra', { ligar: true, confirmo: true })).status, 401);
  assert.equal(ok(await S.get('/api/backup', ckAdmin)).cifra_banco.ligada, false);
});

test('administrador: exige confirmação e chaves baixadas; liga, aparece no status e desliga, com auditoria', async () => {
  assert.equal((await S.post('/api/backup/cifra', { ligar: true }, ckAdmin)).status, 400);
  const semChaves = await S.post('/api/backup/cifra', { ligar: true, confirmo: true }, ckAdmin);
  assert.equal(semChaves.status, 400);
  assert.match(semChaves.body.error, /Baixe as chaves/);
  const kit = await S.get('/api/backup/chaves', ckAdmin);
  assert.equal(kit.status, 200);
  assert.deepEqual(ok(await S.post('/api/backup/cifra', { ligar: true, confirmo: true }, ckAdmin)), { ligada: true });
  const st = ok(await S.get('/api/backup', ckAdmin));
  assert.equal(st.cifra_banco.ligada, true);
  assert.ok(st.cifra_banco.chaves_baixadas_em);
  assert.deepEqual(ok(await S.post('/api/backup/cifra', { ligar: false }, ckAdmin)), { ligada: false });
  const d = S.dbx();
  try {
    const acoes = d.prepare("SELECT action FROM audit_log WHERE action LIKE 'backup.cifra_%' ORDER BY id").pluck().all();
    assert.deepEqual(acoes, ['backup.cifra_ligada', 'backup.cifra_desligada']);
  } finally { d.close(); }
});
