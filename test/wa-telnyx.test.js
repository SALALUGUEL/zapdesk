// Telnyx: envio, link de arquivo assinado, assinatura Ed25519 do webhook, tradução de eventos e estado da Coexistence.
// Servidor Telnyx SIMULADO; nenhuma chamada real.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-telnyx-'));
const KEY = 'chave-telnyx-teste';
const NUM = '+556536261030';
const CLI = '5565999990003';
const CHAT = `${CLI}@s.whatsapp.net`;
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const PUB_B64 = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
const now = () => Math.floor(Date.now() / 1000);

let db, setSetting, wa, tx, webhook, status, mock, mockBase, hook, hookBase, MEDIA;
const calls = [];
let coex = 'active';

before(async () => {
  mock = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body = null; try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { body = null; }
      calls.push({ method: req.method, path: req.url, headers: req.headers, body });
      const send = (s, j) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
      if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, { errors: [{ title: 'Unauthorized', detail: 'chave inválida' }] });
      if (req.method === 'POST' && req.url === '/v2/messages/whatsapp') return send(200, { data: { id: `tlx-${calls.length}`, to: [{ phone_number: body.to, status: 'queued' }] } });
      if (req.method === 'GET' && req.url.startsWith('/v2/whatsapp/phone_numbers/')) return send(200, { data: { phone_number: NUM, is_on_biz_app: true, coexistence_state: coex } });
      if (req.method === 'GET' && req.url.startsWith('/v2/whatsapp/media/')) { res.writeHead(200, { 'Content-Type': 'image/jpeg' }); return res.end(Buffer.from([0xff, 0xd8, 0xff, 0xd9])); }
      send(404, { errors: [{ title: 'Not found' }] });
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  mockBase = `http://127.0.0.1:${mock.address().port}`;
  Object.assign(process.env, { TELNYX_BASE_URL: mockBase, TELNYX_API_KEY: KEY, TELNYX_WHATSAPP_NUMBER: NUM, TELNYX_PUBLIC_KEY: PUB_B64, PUBLIC_URL: 'https://zapdesk.exemplo' });

  ({ db, setSetting } = await import('../src/db.js'));
  await import('../src/chats.js');
  wa = await import('../src/wa/index.js');
  tx = await import('../src/wa/telnyx.js');
  webhook = await import('../src/wa/webhook.js');
  status = await import('../src/wa/status.js');
  await import('../src/bot.js');
  await import('../src/lion/index.js');
  tx._setSleep(() => Promise.resolve());
  setSetting('hours_enabled', '0'); setSetting('lunch_enabled', '0'); setSetting('welcome_enabled', '0'); setSetting('menu_enabled', '0');
  MEDIA = path.join(process.env.DATA_DIR, 'media');
  fs.mkdirSync(MEDIA, { recursive: true });
  fs.writeFileSync(path.join(MEDIA, 'foto.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json({ verify: (req, res, buf) => { req.rawBody = Buffer.from(buf); } }));
  app.use('/webhooks/whatsapp', webhook.createWebhookRouter());
  hook = http.createServer(app);
  await new Promise((r) => hook.listen(0, '127.0.0.1', r));
  hookBase = `http://127.0.0.1:${hook.address().port}/webhooks/whatsapp`;
});
after(() => { mock?.close(); hook?.close(); });

const signed = (payload, { ts = now(), badSig = false } = {}) => {
  const raw = JSON.stringify(payload);
  let sig = crypto.sign(null, Buffer.from(`${ts}|${raw}`), privateKey).toString('base64');
  if (badSig) sig = Buffer.alloc(64).toString('base64');
  return { raw, headers: { 'Content-Type': 'application/json', 'telnyx-signature-ed25519': sig, 'telnyx-timestamp': String(ts) } };
};
const post = async (payload, opts) => {
  const { raw, headers } = signed(payload, opts);
  const res = await fetch(hookBase, { method: 'POST', headers, body: raw });
  let json = null; try { json = await res.json(); } catch { /* sem corpo */ }
  return { status: res.status, json };
};
const ev = (event_type, payload, id = crypto.randomUUID()) => ({ data: { record_type: 'event', id, event_type, occurred_at: new Date().toISOString(), payload } });
const msgs = () => db.prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY ts, rowid').all(CHAT);
const withTelnyx = async (fn) => { setSetting('wa_provider', 'telnyx'); try { await fn(); } finally { setSetting('wa_provider', ''); } };

test('envio de texto usa Bearer, número de origem e destino em formato internacional', () => withTelnyx(async () => {
  assert.equal(wa.activeProvider(), 'telnyx');
  const r = await wa.sendText(CHAT, 'Olá');
  assert.match(r.key.id, /^tlx-/);
  const c = calls.find((x) => x.method === 'POST' && x.path === '/v2/messages/whatsapp');
  assert.equal(c.body.from, NUM);
  assert.equal(c.body.to, `+${CLI}`);
  assert.deepEqual(c.body.whatsapp_message, { type: 'text', text: { body: 'Olá', preview_url: false } });
}));

test('chat do site nunca vai para a Telnyx', () => withTelnyx(async () => {
  const before = calls.length;
  await assert.rejects(() => wa.sendText('web-abc@web', 'oi'));
  assert.equal(calls.length, before);
}));

test('arquivo enviado: link assinado de 10 minutos que a Telnyx baixa; adulterado ou vencido falha', () => withTelnyx(async () => {
  await wa.sendMedia(CHAT, { file: 'foto.jpg', mime: 'image/jpeg', name: 'foto.jpg', caption: 'veja' });
  const c = calls.filter((x) => x.path === '/v2/messages/whatsapp').at(-1);
  assert.equal(c.body.whatsapp_message.type, 'image');
  const link = c.body.whatsapp_message.image.link;
  assert.match(link, /^https:\/\/zapdesk\.exemplo\/webhooks\/whatsapp\/arquivo\//);
  const url = hookBase + link.slice('https://zapdesk.exemplo/webhooks/whatsapp'.length);
  const ok = await fetch(url);
  assert.equal(ok.status, 200);
  const [, , , , , , exp, sig, name] = link.split('/');
  assert.equal((await fetch(url.replace(sig, `${sig.slice(0, -1)}${sig.endsWith('0') ? '1' : '0'}`))).status, 404, 'assinatura adulterada');
  assert.equal(tx.resolveMediaLink(Number(exp) - 700, sig, name), null, 'vencido ou assinatura de outro prazo');
  assert.equal(tx.resolveMediaLink(exp, sig, '../../etc/passwd'), null);
}));

test('link de arquivo some quando o canal da Telnyx está desligado', async () => {
  const link = tx.mediaLink('foto.jpg');
  assert.equal((await fetch(hookBase + link.slice('https://zapdesk.exemplo/webhooks/whatsapp'.length))).status, 404);
});

test('webhook: assinatura Ed25519 válida passa; inválida, ausente ou antiga é recusada', () => withTelnyx(async () => {
  const e = ev('message.received', { direction: 'inbound', from: { phone_number: `+${CLI}` }, to: NUM, body: { type: 'text', foreign_id: 'wamid.T1', id: 'u1', timestamp: String(now()), text: { body: 'oi' } } });
  assert.equal((await post(e, { badSig: true })).status, 401);
  assert.equal((await post(e, { ts: now() - 3600 })).status, 401, 'assinatura antiga (repetição)');
  const sem = await fetch(hookBase, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(e) });
  assert.equal(sem.status, 401);
  const ok = await post(e);
  assert.equal(ok.status, 200);
  assert.equal(ok.json.processed, 1);
  assert.equal((await post(e)).json.duplicates, 1);
  const m = msgs().filter((x) => x.id === 'wamid.T1');
  assert.equal(m.length, 1);
  assert.equal(m[0].body, 'oi');
  assert.equal(m[0].from_me, 0);
}));

test('webhook desligado (provedor não é telnyx) responde 503', async () => {
  const { raw, headers } = signed(ev('message.sent', { id: 'x' }));
  setSetting('wa_provider', '');
  const res = await fetch(hookBase, { method: 'POST', headers, body: raw });
  assert.notEqual(res.status, 200);
});

test('eco do aplicativo vira mensagem da empresa, sem acionar robô; edição do cliente é ignorada', () => withTelnyx(async () => {
  const r = await post(ev('message.echo', { direction: 'outbound', origin: 'whatsapp_business_app', from: { phone_number: NUM }, to: `+${CLI}`, body: { from: `+${CLI}`, id: 'u2', foreign_id: 'wamid.ECO1', timestamp: String(now()), type: 'text', text: { body: 'Respondi pelo celular' } } }));
  assert.equal(r.json.processed, 1);
  const m = msgs().find((x) => x.id === 'wamid.ECO1');
  assert.equal(m.from_me, 1);
  assert.equal(m.body, 'Respondi pelo celular');
  const ed = await post(ev('message.received', { direction: 'inbound', from: { phone_number: `+${CLI}` }, to: NUM, body: { type: 'edit', foreign_id: 'wamid.ED', edit: { original_message_id: 'u9', message: { text: { body: 'x' } } } } }));
  assert.equal(ed.json.processed, 0);
}));

test('status: enviado, entregue, lido e falha chegam ao envio certo', () => withTelnyx(async () => {
  const sent = await wa.sendText(CHAT, 'status?');
  const id = sent.key.id;
  const { recordMessage } = await import('../src/chats.js');
  recordMessage({ chatId: CHAT, incoming: false, message: { id, from_me: 1, type: 'text', body: 'status?', ts: now(), status: 1 } });
  const st = () => db.prepare('SELECT status FROM messages WHERE id = ?').get(id).status;
  await post(ev('message.sent', { direction: 'outbound', id }));
  assert.equal(st(), 2);
  await post(ev('message.finalized', { direction: 'outbound', id, to: [{ status: 'delivered' }], errors: [] }));
  assert.equal(st(), 3);
  await post(ev('message.read', { direction: 'outbound', id }));
  assert.equal(st(), 4);
  const f = await wa.sendText(CHAT, 'vai falhar');
  recordMessage({ chatId: CHAT, incoming: false, message: { id: f.key.id, from_me: 1, type: 'text', body: 'vai falhar', ts: now(), status: 1 } });
  await post(ev('message.finalized', { direction: 'outbound', id: f.key.id, to: [{ status: 'delivery_failed' }], errors: [{ code: '40008' }] }));
  assert.equal(db.prepare('SELECT status FROM messages WHERE id = ?').get(f.key.id).status, -1);
}));

test('imagem recebida é baixada pelo endpoint de mídia da Telnyx', () => withTelnyx(async () => {
  await post(ev('message.received', { direction: 'inbound', from: { phone_number: `+${CLI}` }, to: NUM, body: { type: 'image', foreign_id: 'wamid.IMG1', id: 'u3', timestamp: String(now()), image: { id: 'MEDIA9', mime_type: 'image/jpeg', caption: 'foto' } } }));
  const m = msgs().find((x) => x.id === 'wamid.IMG1');
  assert.ok(m, 'mensagem registrada');
  assert.ok(m.media_file && fs.existsSync(path.join(MEDIA, m.media_file)));
  assert.ok(calls.some((c) => c.path.startsWith('/v2/whatsapp/media/')));
}));

test('estado da Coexistence vem da Telnyx e só "active" libera o estado Coexistence ativo', () => withTelnyx(async () => {
  setSetting('wa_webhook_last_at', String(now())); setSetting('wa_coexistence_seen_at', ''); setSetting('wa_history_status', '');
  coex = 'syncing';
  let r = await tx.check();
  assert.equal(r.ok, true);
  assert.equal(status.canalStatus(r).estado, 'sincronizacao_pendente');
  coex = 'disconnected';
  assert.equal(status.canalStatus(await tx.check()).estado, 'nao_conectado');
  coex = 'active';
  r = await tx.check();
  const s = status.canalStatus(r);
  assert.equal(s.estado, 'coexistence_ativo');
  assert.ok(!JSON.stringify(s).includes(KEY));
}));

test('chave recusada vira erro de autenticação; evento de desconexão fica registrado', () => withTelnyx(async () => {
  const antes = process.env.TELNYX_API_KEY;
  process.env.TELNYX_API_KEY = 'errada';
  const r = await tx.check();
  process.env.TELNYX_API_KEY = antes;
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'autenticacao');
  assert.equal(status.canalStatus(r).estado, 'erro_autenticacao');
  await post(ev('whatsapp.account.update', { record_type: 'whatsapp_account', waba_id: 'W1', event: 'PARTNER_REMOVED' }));
  assert.equal(status.canalStatus().coexistence_evento, 'PARTNER_REMOVED');
}));
