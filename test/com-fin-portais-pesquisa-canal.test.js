// Pesquisa de satisfação por canal (119, src/atendimento-pesquisa-canal.js): cada canal (WhatsApp, chat do site)
// segue o ajuste geral do robô, liga ou desliga a pesquisa só para ele. Sem escolha = igual a antes. Permissão
// atendimento.gerir (HUMAN_ONLY), empresa do atendimento (outras: 404), Lion recusado. O robô (onClose) respeita o
// canal no chat do site (sem WhatsApp, sem rede). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-cfp-pesquisa-'));

let db, setSetting, pc, bot, chats, perms, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const atendente = U(2);
const outra = U(4, 'admin', 2);
const gerente = U(5, 'agent', 1, '["atendimento.gerir"]');
const lion = { type: 'lion' };
let seq = 0;

before(async () => {
  ({ db, setSetting } = await import('../src/db.js'));
  chats = await import('../src/chats.js');
  bot = await import('../src/bot.js');
  await import('../src/lion/index.js');
  pc = await import('../src/atendimento-pesquisa-canal.js');
  perms = await import('../src/core/permissions.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [atendente, outra, gerente]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `pc${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(a.user.permissions, a.user.id);
  }
  setSetting('closing_enabled', '0');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 2: atendente.user, 4: outra.user, 5: gerente.user };
  app.use((req, res, next) => { req.user = users[req.get('x-user')]; next(); });
  const auth = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'login' }));
  app.use('/api/atendimento', pc.atendimentoPesquisaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
/** Conversa do chat do site finalizada pelo atendente: o robô pede a nota? */
async function fechaSite() {
  const id = `pesq${++seq}@web`;
  chats.recordMessage({ chatId: id, incoming: true, message: { id: `m${seq}`, from_me: 0, type: 'text', body: 'oi', ts: Math.floor(Date.now() / 1000) } });
  await bot.onClose(id);
  return db.prepare('SELECT bot_state FROM chats WHERE id = ?').pluck().get(id) === 'rating';
}

test('permissões: atendente 403, outra empresa 404, Lion recusado; gerente vê os dois canais em "geral"', async () => {
  assert.equal((await call('GET', '/api/atendimento/pesquisa-canal', 2)).status, 403);
  assert.equal((await call('PUT', '/api/atendimento/pesquisa-canal/site', 2, { mode: 'desligada' })).status, 403);
  assert.equal((await call('GET', '/api/atendimento/pesquisa-canal', 4)).status, 404);
  assert.throws(() => pc.listPesquisa(lion), { status: 403 });
  assert.throws(() => pc.savePesquisa(lion, 'site', 'desligada'), { status: 403 });
  const r = await call('GET', '/api/atendimento/pesquisa-canal', 5);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.list.map((x) => [x.canal, x.mode]), [['whatsapp', 'geral'], ['site', 'geral']]);
  assert.ok(perms.HUMAN_ONLY.has('atendimento.gerir'));
  assert.equal((await call('PUT', '/api/atendimento/pesquisa-canal/telegram', 5, { mode: 'ligada' })).status, 404);
  assert.equal((await call('PUT', '/api/atendimento/pesquisa-canal/site', 5, { mode: 'talvez' })).status, 400);
});

test('sem escolha no canal: o robô faz igual a antes (segue o ajuste geral)', async () => {
  setSetting('rating_enabled', '1');
  assert.equal(await fechaSite(), true);
  setSetting('rating_enabled', '0');
  assert.equal(await fechaSite(), false);
  assert.equal(pc.pesquisaNoCanal('123@g.us', true), false, 'grupo nunca');
});

test('desligada no site: não pede a nota no site, mas o WhatsApp segue o geral; auditado', async () => {
  setSetting('rating_enabled', '1');
  const r = await call('PUT', '/api/atendimento/pesquisa-canal/site', 5, { mode: 'desligada' });
  assert.equal(r.status, 200);
  assert.equal(r.body.efetiva, false);
  assert.equal(await fechaSite(), false);
  assert.equal(pc.pesquisaNoCanal('5565999990001@s.whatsapp.net'), true);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'atendimento.pesquisa_canal' AND entity_id = 'site'").get());
});

test('ligada no site com o geral desligado: pede a nota só no site; ligar exige a mensagem da pesquisa', async () => {
  setSetting('rating_enabled', '0');
  const msg = db.prepare("SELECT value FROM settings WHERE key = 'msg_rating'").pluck().get();
  setSetting('msg_rating', '');
  assert.throws(() => pc.savePesquisa(gerente, 'site', 'ligada'), /mensagem da pesquisa/);
  setSetting('msg_rating', msg || 'Dê uma nota de 1 a 5.');
  pc.savePesquisa(gerente, 'site', 'ligada');
  assert.equal(await fechaSite(), true);
  assert.equal(pc.pesquisaNoCanal('5565999990001@s.whatsapp.net'), false, 'WhatsApp segue o geral (desligado)');
  // volta para "geral": comportamento de antes
  pc.savePesquisa(gerente, 'site', 'geral');
  assert.equal(await fechaSite(), false);
});
