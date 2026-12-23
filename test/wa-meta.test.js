// Provedor oficial (Cloud API da Meta), camada de abstração e webhook, tudo contra um servidor Meta SIMULADO.
// Nenhuma chamada real à Meta. Cobre: envio, repetição só em limite de taxa, mídia, modelos, assinatura do webhook,
// repetição de eventos (idempotência), status de entrega, mensagens do aplicativo (Coexistence), o robô respondendo
// pelo canal oficial e a fachada que mantém o Baileys como padrão.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-wameta-'));

const PHONE_ID = '1555000111';
const SECRET = 'segredo-de-teste-do-app';
const VERIFY = 'token-de-verificacao';
const FROM = '5565999990001';
const CHAT = `${FROM}@s.whatsapp.net`;

let db, setSetting, wa, meta, webhook, wc;
let mock, mockBase, hook, hookBase;
const calls = [];       // pedidos recebidos pelo servidor Meta simulado
const sendQueue = [];   // respostas programadas para o próximo envio: { status, json }
let outSeq = 0;
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  // servidor Meta simulado
  mock = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      let body = null;
      if ((req.headers['content-type'] || '').includes('json')) { try { body = JSON.parse(raw.toString()); } catch { body = null; } }
      calls.push({ method: req.method, path: req.url, headers: req.headers, body, rawLength: raw.length });
      const send = (status, json) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); };
      if (req.headers.authorization === 'Bearer token-expirado') return send(401, { error: { message: 'Error validating access token: Session has expired', code: 190 } });
      if (req.method === 'POST' && req.url.endsWith(`/${PHONE_ID}/messages`)) {
        const next = sendQueue.shift();
        if (next) return send(next.status, next.json);
        return send(200, { messaging_product: 'whatsapp', messages: [{ id: `wamid.OUT${++outSeq}` }] });
      }
      if (req.method === 'POST' && req.url.endsWith(`/${PHONE_ID}/media`)) return send(200, { id: 'MEDIA1' });
      if (req.method === 'GET' && req.url.startsWith(`/v23.0/${PHONE_ID}?`)) return send(200, { display_phone_number: '+55 65 3626-1030', quality_rating: 'GREEN', messaging_limit_tier: 'TIER_1K' });
      if (req.method === 'GET' && req.url.startsWith('/v23.0/WABA1/message_templates')) return send(200, { data: [{ name: 'aviso_fora_do_horario', status: 'APPROVED', category: 'UTILITY', language: 'pt_BR' }] });
      if (req.method === 'GET' && req.url === '/v23.0/IMG1') return send(200, { url: `${mockBase}/arquivos/IMG1`, mime_type: 'image/jpeg' });
      if (req.method === 'GET' && req.url === '/arquivos/IMG1') { res.writeHead(200, { 'Content-Type': 'image/jpeg' }); return res.end(Buffer.from([0xff, 0xd8, 0xff, 0xd9])); }
      send(404, { error: { message: 'rota desconhecida no simulador', code: 100 } });
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  mockBase = `http://127.0.0.1:${mock.address().port}`;

  process.env.WA_META_BASE_URL = mockBase;
  process.env.WA_META_ACCESS_TOKEN = 'token-de-teste';
  process.env.WA_META_PHONE_NUMBER_ID = PHONE_ID;
  process.env.WA_META_WABA_ID = 'WABA1';
  process.env.WA_META_APP_SECRET = SECRET;
  process.env.WA_META_VERIFY_TOKEN = VERIFY;

  ({ db, setSetting } = await import('../src/db.js'));
  await import('../src/chats.js');
  wa = await import('../src/wa/index.js');
  meta = await import('../src/wa/cloud.js');
  webhook = await import('../src/wa/webhook.js');
  wc = await import('../src/webchat.js');
  await import('../src/bot.js'); // registra o robô
  await import('../src/lion/index.js'); // aplica as migrações (inclui a do webhook)
  meta._setSleep(() => Promise.resolve()); // sem esperar entre tentativas

  db.prepare('DELETE FROM departments').run();
  db.prepare("INSERT INTO departments (id, name, position) VALUES (1, 'Locação', 1), (2, 'Vendas', 2)").run();
  setSetting('hours_enabled', '0');
  setSetting('lunch_enabled', '0');
  setSetting('welcome_enabled', '0');
  setSetting('menu_enabled', '1');

  // aplicação mínima com a mesma ligação do servidor real (corpo bruto + rota)
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json({ limit: '1mb', verify: (req, res, buf) => { if (req.url.startsWith('/webhooks/whatsapp')) req.rawBody = Buffer.from(buf); } }));
  app.use('/webhooks/whatsapp', webhook.createWebhookRouter());
  hook = http.createServer(app);
  await new Promise((r) => hook.listen(0, '127.0.0.1', r));
  hookBase = `http://127.0.0.1:${hook.address().port}/webhooks/whatsapp`;
});

after(() => { mock?.close(); hook?.close(); });

// ---------- ajudantes ----------
const sign = (raw, secret = SECRET) => `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
async function post(payload, { signature, secret } = {}) {
  const raw = JSON.stringify(payload);
  const headers = { 'Content-Type': 'application/json' };
  const sig = signature === undefined ? sign(raw, secret) : signature;
  if (sig) headers['X-Hub-Signature-256'] = sig;
  const res = await fetch(hookBase, { method: 'POST', headers, body: raw });
  let json = null; try { json = await res.json(); } catch { json = null; }
  return { status: res.status, json };
}
const wrap = (field, value) => ({ object: 'whatsapp_business_account', entry: [{ id: 'WABA1', changes: [{ field, value: { messaging_product: 'whatsapp', metadata: { phone_number_id: PHONE_ID }, ...value } }] }] });
const inboundText = (id, text, from = FROM, ts = now()) => wrap('messages', {
  contacts: [{ wa_id: from, profile: { name: 'Cliente Teste' } }],
  messages: [{ from, id, timestamp: String(ts), type: 'text', text: { body: text } }],
});
const sentToMeta = () => calls.filter((c) => c.method === 'POST' && c.path.endsWith(`/${PHONE_ID}/messages`));
const countMsgs = (chatId, id) => db.prepare('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ?' + (id ? ' AND id = ?' : '')).get(...(id ? [chatId, id] : [chatId])).n;
async function waitFor(fn, ms = 30000) { // 211 (P-189b): teto folgado (era 4 s); volta assim que a condição vale
  const t0 = Date.now();
  while (!fn()) { if (Date.now() - t0 > ms) throw new Error('tempo esgotado'); await sleep(20); }
}

// ---------- provedor Meta ----------
test('envia texto no formato da Cloud API e devolve o identificador no formato que o sistema espera', async () => {
  calls.length = 0;
  const sent = await meta.sendText(CHAT, 'Olá!');
  const c = sentToMeta().at(-1);
  assert.equal(c.headers.authorization, 'Bearer token-de-teste');
  assert.equal(c.path, `/v23.0/${PHONE_ID}/messages`);
  assert.deepEqual(c.body, { messaging_product: 'whatsapp', recipient_type: 'individual', to: FROM, type: 'text', text: { body: 'Olá!', preview_url: false } });
  assert.match(sent.key.id, /^wamid\.OUT\d+$/);
  assert.equal(sent.key.fromMe, true);
});

test('resposta citando outra mensagem leva o contexto', async () => {
  calls.length = 0;
  await meta.sendText(CHAT, 'Sim', { id: 'wamid.ORIGINAL' });
  assert.deepEqual(sentToMeta().at(-1).body.context, { message_id: 'wamid.ORIGINAL' });
});

test('limite de taxa (429) é repetido; erro 500 em envio NÃO é repetido (evita mensagem duplicada)', async () => {
  calls.length = 0;
  sendQueue.push({ status: 429, json: { error: { message: 'muitas chamadas', code: 130429 } } });
  const ok = await meta.sendText(CHAT, 'depois do limite');
  assert.ok(ok.key.id);
  assert.equal(sentToMeta().length, 2, 'uma recusa por limite e uma tentativa que passou');

  calls.length = 0;
  sendQueue.push({ status: 500, json: { error: { message: 'erro interno', code: 2 } } });
  await assert.rejects(() => meta.sendText(CHAT, 'não repetir'), (e) => e.name === 'MetaError' && e.status === 500);
  assert.equal(sentToMeta().length, 1, 'sem nova tentativa: o resultado do envio é incerto');
});

test('destino que não é um número de telefone é recusado antes de ir à Meta', async () => {
  calls.length = 0;
  await assert.rejects(() => meta.sendText('120363000000000000@g.us', 'grupo'), (e) => e.name === 'UnsupportedByProvider');
  assert.equal(calls.length, 0);
});

test('envia imagem com legenda: envia o arquivo e depois a mensagem', async () => {
  fs.mkdirSync(path.join(process.env.DATA_DIR, 'media'), { recursive: true });
  fs.writeFileSync(path.join(process.env.DATA_DIR, 'media', 'teste.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  calls.length = 0;
  const sent = await meta.sendMedia(CHAT, { file: 'teste.png', mime: 'image/png', name: 'teste.png', caption: 'Veja' });
  assert.ok(calls.some((c) => c.path.endsWith(`/${PHONE_ID}/media`)));
  assert.deepEqual(sentToMeta().at(-1).body.image, { id: 'MEDIA1', caption: 'Veja' });
  assert.equal(sentToMeta().at(-1).body.type, 'image');
  assert.ok(sent.key.id);
});

test('modelo aprovado: envia e lista', async () => {
  calls.length = 0;
  await meta.sendTemplate(CHAT, { name: 'aviso_fora_do_horario', language: 'pt_BR' });
  assert.deepEqual(sentToMeta().at(-1).body.template, { name: 'aviso_fora_do_horario', language: { code: 'pt_BR' } });
  const list = await meta.listTemplates();
  assert.equal(list[0].name, 'aviso_fora_do_horario');
});

test('estado: conectado com a qualidade e o limite do número; token recusado vira "desconectado"', async () => {
  const st = await meta.start();
  assert.equal(st.status, 'conectado');
  assert.equal(st.quality, 'GREEN');
  assert.equal(st.tier, 'TIER_1K');
  const saved = process.env.WA_META_ACCESS_TOKEN;
  process.env.WA_META_ACCESS_TOKEN = 'token-expirado'; // a Meta responde 401 com o código 190
  try {
    const st2 = await meta.start();
    assert.equal(st2.status, 'desconectado');
    assert.match(st2.detail, /token expirado/);
    await assert.rejects(() => meta.sendText(CHAT, 'x'), (e) => e.code === 190);
  } finally { process.env.WA_META_ACCESS_TOKEN = saved; }
  assert.equal((await meta.start()).status, 'conectado'); // volta ao normal com o token certo
});

// ---------- fachada ----------
test('padrão continua sendo o Baileys; o canal oficial só liga com wa_provider = meta', async () => {
  setSetting('wa_provider', '');
  assert.equal(wa.activeProvider(), 'baileys');
  assert.equal(wa.capabilities().groups, true);
  assert.notEqual(wa.getState().provider, 'meta');
  setSetting('wa_provider', 'meta');
  assert.equal(wa.activeProvider(), 'meta');
  assert.equal(wa.capabilities().groups, false);
  assert.equal(wa.getState().provider, 'meta');
  setSetting('wa_provider', '');
});

test('conversa do chat do site nunca vai para a Meta, mesmo com o canal oficial ligado', async () => {
  setSetting('wa_provider', 'meta');
  try {
    wc._resetLimits();
    wc.saveWebchatSettings({ origins: 'https://www.aluguenasal.com.br', color: '#123abc', enabled: true });
    const { token } = wc.startSession({ name: 'Visitante Site', consent: true, ip: '10.7.0.1', page: 'https://www.aluguenasal.com.br/' });
    const chatId = db.prepare('SELECT chat_id FROM webchat_sessions WHERE name = ?').get('Visitante Site').chat_id;
    calls.length = 0;
    await wa.sendText(chatId, 'resposta pelo site');
    assert.equal(sentToMeta().length, 0);
    assert.ok(token);
  } finally { setSetting('wa_provider', ''); }
});

// ---------- webhook ----------
test('verificação do webhook: devolve o desafio e recusa token errado', async () => {
  const ok = await fetch(`${hookBase}?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=12345`);
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), '12345');
  const no = await fetch(`${hookBase}?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=12345`);
  assert.equal(no.status, 403);
});

test('assinatura inválida ou ausente é recusada e nada é gravado', async () => {
  setSetting('wa_provider', 'meta');
  try {
    const bad = await post(inboundText('wamid.FALSA1', 'oi'), { signature: 'sha256=' + 'a'.repeat(64) });
    assert.equal(bad.status, 401);
    const none = await post(inboundText('wamid.FALSA2', 'oi'), { signature: '' });
    assert.equal(none.status, 401);
    const wrongSecret = await post(inboundText('wamid.FALSA3', 'oi'), { secret: 'outro-segredo' });
    assert.equal(wrongSecret.status, 401);
    assert.equal(countMsgs(CHAT), 0);
  } finally { setSetting('wa_provider', ''); }
});

test('com o canal oficial desligado, o webhook assinado responde 503 e não grava', async () => {
  setSetting('wa_provider', '');
  const r = await post(inboundText('wamid.DESLIGADO', 'oi'));
  assert.equal(r.status, 503);
  assert.equal(countMsgs(CHAT), 0);
});

test('cliente escreve pelo canal oficial: a conversa abre e o robô responde com o menu pela Meta', async () => {
  setSetting('wa_provider', 'meta');
  calls.length = 0;
  const r = await post(inboundText('wamid.IN1', 'oi'));
  assert.equal(r.status, 200);
  assert.equal(r.json.processed, 1);
  const chat = db.prepare('SELECT status, name, bot_state FROM chats WHERE id = ?').get(CHAT);
  assert.equal(chat.name, 'Cliente Teste');
  assert.equal(countMsgs(CHAT, 'wamid.IN1'), 1);

  await waitFor(() => sentToMeta().some((c) => /\*1\* - Locação/.test(c.body?.text?.body || '')));
  const menu = sentToMeta().find((c) => /\*1\* - Locação/.test(c.body?.text?.body || ''));
  assert.equal(menu.body.to, FROM);
  assert.equal(menu.headers.authorization, 'Bearer token-de-teste');
  // o menu enviado ficou registrado como mensagem da casa, com o id que a Meta devolveu
  const out = db.prepare('SELECT id, from_me, author FROM messages WHERE chat_id = ? AND from_me = 1').get(CHAT);
  assert.match(out.id, /^wamid\.OUT\d+$/);
  assert.equal(out.author, 'Automático');
  setSetting('wa_provider', '');
});

test('o mesmo evento repetido pela Meta não duplica mensagem nem faz o robô responder de novo', async () => {
  setSetting('wa_provider', 'meta');
  const antes = sentToMeta().length;
  const r = await post(inboundText('wamid.IN1', 'oi'));
  assert.equal(r.status, 200);
  assert.equal(r.json.duplicates, 1);
  assert.equal(r.json.processed, 0);
  await sleep(150);
  assert.equal(countMsgs(CHAT, 'wamid.IN1'), 1);
  assert.equal(sentToMeta().length, antes);
});

test('status de entrega: enviada, entregue, lida; repetição e ordem trocada não fazem voltar atrás', async () => {
  setSetting('wa_provider', 'meta');
  const out = db.prepare('SELECT id FROM messages WHERE chat_id = ? AND from_me = 1').get(CHAT).id;
  const st = (status, extra = {}) => wrap('messages', { statuses: [{ id: out, status, timestamp: String(now()), recipient_id: FROM, ...extra }] });
  const lido = () => db.prepare('SELECT status FROM messages WHERE id = ?').get(out).status;

  assert.equal((await post(st('delivered'))).status, 200);
  assert.equal(lido(), 3);
  await post(st('read'));
  assert.equal(lido(), 4);
  const again = await post(st('read'));
  assert.equal(again.json.duplicates, 1);
  await post(st('sent')); // chegou depois: não rebaixa
  assert.equal(lido(), 4);
});

test('falha de envio informada pela Meta marca a mensagem como recusada', async () => {
  setSetting('wa_provider', 'meta');
  const recusada = db.prepare("INSERT INTO messages (id, chat_id, from_me, type, body, author, ts, status) VALUES ('wamid.FALHA', ?, 1, 'text', 'x', 'Automático', ?, 2)").run(CHAT, now());
  assert.ok(recusada.changes);
  await post(wrap('messages', { statuses: [{ id: 'wamid.FALHA', status: 'failed', timestamp: String(now()), recipient_id: FROM, errors: [{ code: 131047, title: 'Re-engagement message' }] }] }));
  assert.equal(db.prepare("SELECT status FROM messages WHERE id = 'wamid.FALHA'").get().status, -1);
});

test('Coexistence: mensagem enviada pelo aplicativo no celular entra como da casa e o robô não responde', async () => {
  setSetting('wa_provider', 'meta');
  const antes = sentToMeta().length;
  const r = await post(wrap('smb_message_echoes', { message_echoes: [{ from: '556536261030', to: FROM, id: 'wamid.ECO1', timestamp: String(now()), type: 'text', text: { body: 'Respondi pelo celular' } }] }));
  assert.equal(r.status, 200);
  assert.equal(r.json.processed, 1);
  const m = db.prepare('SELECT from_me, body FROM messages WHERE id = ?').get('wamid.ECO1');
  assert.deepEqual({ ...m }, { from_me: 1, body: 'Respondi pelo celular' });
  const dup = await post(wrap('smb_message_echoes', { message_echoes: [{ from: '556536261030', to: FROM, id: 'wamid.ECO1', timestamp: String(now()), type: 'text', text: { body: 'Respondi pelo celular' } }] }));
  assert.equal(dup.json.duplicates, 1);
  await sleep(150);
  assert.equal(sentToMeta().length, antes, 'o robô não responde ao que a própria casa escreveu');
});

test('falha ao gravar não "queima" o evento: a nova tentativa da Meta é processada', async () => {
  setSetting('wa_provider', 'meta');
  db.exec("CREATE TRIGGER quebra_teste BEFORE INSERT ON messages WHEN NEW.id = 'wamid.QUEBRA' BEGIN SELECT RAISE(ABORT, 'falha simulada'); END");
  const origErr = console.error; console.error = () => {};
  try {
    const falhou = await post(inboundText('wamid.QUEBRA', 'oi', '5565999990003'));
    assert.equal(falhou.status, 500); // a Meta vai repetir
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM wa_webhook_events WHERE event_id = 'm:wamid.QUEBRA'").get().n, 0);
  } finally { console.error = origErr; db.exec('DROP TRIGGER quebra_teste'); }
  const repetido = await post(inboundText('wamid.QUEBRA', 'oi', '5565999990003'));
  assert.equal(repetido.status, 200);
  assert.equal(repetido.json.processed, 1);
  assert.equal(countMsgs('5565999990003@s.whatsapp.net', 'wamid.QUEBRA'), 1);
  setSetting('wa_provider', '');
});

test('imagem recebida: o arquivo é baixado e a legenda vira o texto', async () => {
  setSetting('wa_provider', 'meta');
  const r = await post(wrap('messages', {
    contacts: [{ wa_id: '5565999990002', profile: { name: 'Cliente Foto' } }],
    messages: [{ from: '5565999990002', id: 'wamid.FOTO1', timestamp: String(now()), type: 'image', image: { id: 'IMG1', mime_type: 'image/jpeg', caption: 'minha CNH' } }],
  }));
  assert.equal(r.status, 200);
  const m = db.prepare('SELECT type, body, media_file FROM messages WHERE id = ?').get('wamid.FOTO1');
  assert.equal(m.type, 'image');
  assert.equal(m.body, 'minha CNH');
  assert.ok(m.media_file && fs.existsSync(path.join(process.env.DATA_DIR, 'media', m.media_file)));
  setSetting('wa_provider', '');
});

test('resposta de botão/lista com identificador numérico chega como a opção do menu', () => {
  assert.deepEqual(webhook.parseInbound({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: '2', title: 'Vendas' } } }), { type: 'text', body: '2' });
  assert.deepEqual(webhook.parseInbound({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'sim', title: 'Sim' } } }), { type: 'text', body: 'Sim' });
  assert.equal(webhook.parseInbound({ type: 'unsupported' }), null);
});

test('assinatura: só aceita o formato e o segredo corretos', () => {
  const raw = Buffer.from('{"a":1}');
  assert.equal(webhook.verifySignature(raw, sign(raw), SECRET), true);
  assert.equal(webhook.verifySignature(raw, sign(raw), 'outro'), false);
  assert.equal(webhook.verifySignature(raw, 'sha256=zzz', SECRET), false);
  assert.equal(webhook.verifySignature(raw, '', SECRET), false);
  assert.equal(webhook.verifySignature(raw, sign(raw), ''), false);
});

test('o canal oficial desligado não abre nenhuma conversa nova no robô', async () => {
  setSetting('wa_provider', '');
  const antes = db.prepare('SELECT COUNT(*) AS n FROM chats').get().n;
  await post(inboundText('wamid.SEM1', 'oi', '5565999990099'));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM chats').get().n, antes);
});
