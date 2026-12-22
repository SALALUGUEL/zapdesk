// Instagram e Messenger: verificação do webhook, assinatura, recebimento (texto e anexo), eco, janela de 24 h e envio.
// Meta falsa local; sem rede externa. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-social-'));
let db, social, app, base, fake, fakeBase, srv, sent = [];
const SECRET = 's3cret'; 

before(async () => {
  fake = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
      if (req.url.startsWith('/img')) return res.end('PNGDATA');
      if (req.method === 'POST') { sent.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(b) }); return res.end(JSON.stringify({ recipient_id: '1', message_id: `m_out_${sent.length}` })); }
      res.end(JSON.stringify({ name: 'Maria Silva' }));
    });
  });
  await new Promise((r) => fake.listen(0, r));
  fakeBase = `http://127.0.0.1:${fake.address().port}`;
  process.env.SOCIAL_GRAPH_BASE_URL = fakeBase;
  ({ db } = await import('../src/db.js'));
  social = await import('../src/social/index.js');
  const { default: express } = await import('express');
  app = express();
  app.use(express.json({ verify: (req, res, buf) => { req.rawBody = Buffer.from(buf); } }));
  app.use('/webhooks/meta-social', social.createSocialRouter());
  srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}/webhooks/meta-social`;
});
after(() => { srv?.close(); fake?.close(); });

const post = (payload, sigOk = true) => {
  const raw = JSON.stringify(payload);
  const sig = `sha256=${crypto.createHmac('sha256', sigOk ? SECRET : 'outro').update(raw).digest('hex')}`;
  return fetch(base, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, body: raw });
};
const ev = (object, mid, extra = {}, sender = 'U1', recipient = 'PAGE') => ({ object, entry: [{ id: recipient, messaging: [{ sender: { id: sender }, recipient: { id: recipient }, timestamp: Date.now(), message: { mid, ...extra } }] }] });

test('desligado sem credenciais: 503', async () => {
  assert.equal(social.socialEnabled(), false);
  assert.equal((await fetch(base)).status, 503);
});

test('ligado pelas credenciais: verificação, assinatura e mensagens', async () => {
  Object.assign(process.env, { SOCIAL_PAGE_ID: 'PAGE', SOCIAL_PAGE_TOKEN: 'tok', SOCIAL_APP_SECRET: SECRET, SOCIAL_VERIFY_TOKEN: 'vt', PUBLIC_URL: 'https://x.test' });
  assert.equal(social.socialEnabled(), true);
  assert.equal((await fetch(`${base}?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=123`)).status, 200);
  assert.equal((await fetch(`${base}?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=123`)).status, 403);
  assert.equal((await post(ev('page', 'm1', { text: 'oi' }), false)).status, 401);

  assert.equal((await post(ev('page', 'm1', { text: 'oi' }))).status, 200);
  assert.equal((await post(ev('page', 'm1', { text: 'oi' }))).status, 200); // repetição
  assert.equal(db.prepare("SELECT COUNT(*) n FROM messages WHERE id = 'm1'").get().n, 1);
  const chat = db.prepare("SELECT * FROM chats WHERE id = 'U1@fb'").get();
  assert.equal(chat.name, 'Maria Silva');

  await post(ev('instagram', 'm2', { text: 'ola ig' }, 'IG9'));
  assert.ok(db.prepare("SELECT 1 FROM chats WHERE id = 'IG9@ig'").get());

  await post(ev('page', 'm3', { attachments: [{ type: 'image', payload: { url: `${fakeBase}/img.jpg` } }] }));
  const img = db.prepare("SELECT * FROM messages WHERE id = 'm3'").get();
  assert.equal(img.type, 'image');
  assert.equal(fs.readFileSync(path.join(process.env.DATA_DIR, 'media', img.media_file), 'utf8'), 'PNGDATA');
});

test('eco (resposta dada na Meta Business Suite) entra como mensagem nossa', async () => {
  await post(ev('page', 'm4', { text: 'resposta pelo app', is_echo: true }, 'PAGE', 'U1'));
  const m = db.prepare("SELECT from_me FROM messages WHERE id = 'm4'").get();
  assert.equal(m.from_me, 1);
});

test('envio dentro da janela vai para a Meta com o token no cabeçalho', async () => {
  const k = await social.sendText('U1@fb', 'bom dia');
  assert.equal(k.key.id, 'm_out_1');
  assert.equal(sent[0].url.split('?')[0], '/v23.0/PAGE/messages');
  assert.equal(sent[0].auth, 'Bearer tok');
  assert.equal(sent[0].body.recipient.id, 'U1');
  assert.equal(sent[0].body.messaging_type, 'RESPONSE');
});

test('fora das 24 horas o envio é recusado e nada vai à Meta', async () => {
  db.prepare("UPDATE messages SET ts = ? WHERE chat_id = 'U1@fb'").run(Math.floor(Date.now() / 1000) - 25 * 3600);
  const n = sent.length;
  await assert.rejects(() => social.sendText('U1@fb', 'tarde'), (e) => e.code === 'janela-24h');
  assert.equal(sent.length, n);
  await assert.rejects(() => social.sendText('NUNCA@fb', 'x'), (e) => e.code === 'janela-24h');
});

test('link de arquivo assinado: confere assinatura e validade', async () => {
  fs.writeFileSync(path.join(process.env.DATA_DIR, 'media', 'a.txt'), 'x');
  const link = social.mediaLink('a.txt');
  const p = link.replace('https://x.test/webhooks/meta-social', base);
  assert.equal((await fetch(p)).status, 200);
  assert.equal((await fetch(p.replace(/\/[0-9a-f]{64}\//, `/${'0'.repeat(64)}/`))).status, 404);
});
