// 360dialog (mesmo cliente, perfil d360), eventos de Coexistence do webhook e estados do canal.
// Tudo contra servidores SIMULADOS; nenhuma chamada real.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-wad360-'));
const KEY = 'chave-d360-teste';
const SEG = 'segredo-webhook-d360';
const FROM = '5565999990002';
const CHAT = `${FROM}@s.whatsapp.net`;
const now = () => Math.floor(Date.now() / 1000);

let db, setSetting, wa, cloud, webhook, status, mock, mockBase, hook, hookBase;
const calls = [];
let probe = { status: 200, json: { url: 'https://zapdesk.exemplo/webhooks/whatsapp' } };

before(async () => {
  mock = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body = null;
      try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { body = null; }
      calls.push({ method: req.method, path: req.url, headers: req.headers, body });
      const send = (s, j) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
      if (req.headers['d360-api-key'] !== KEY) return send(401, { error: 'chave inválida' });
      if (req.method === 'POST' && req.url === '/messages') return send(200, { messaging_product: 'whatsapp', messages: [{ id: 'wamid.D360OUT1' }] });
      if (req.method === 'GET' && req.url === '/v1/configs/webhook') return send(probe.status, probe.json);
      if (req.method === 'GET' && req.url.startsWith('/v1/configs/templates')) return send(200, { waba_templates: [{ name: 'aviso', status: 'approved', category: 'UTILITY', language: 'pt_BR' }] });
      if (req.method === 'GET' && req.url === '/MID1') return send(200, { url: 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=MID1&ext=1', mime_type: 'image/jpeg' });
      if (req.method === 'GET' && req.url.startsWith('/whatsapp_business/attachments/')) { res.writeHead(200, { 'Content-Type': 'image/jpeg' }); return res.end(Buffer.from([0xff, 0xd8, 0xff, 0xd9])); }
      send(404, { error: 'rota desconhecida' });
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  mockBase = `http://127.0.0.1:${mock.address().port}`;
  process.env.WA_D360_BASE_URL = mockBase;
  process.env.WA_D360_API_KEY = KEY;
  process.env.WA_D360_WEBHOOK_SECRET = SEG;
  process.env.PUBLIC_URL = 'https://zapdesk.exemplo';

  ({ db, setSetting } = await import('../src/db.js'));
  await import('../src/chats.js');
  wa = await import('../src/wa/index.js');
  cloud = await import('../src/wa/cloud.js');
  webhook = await import('../src/wa/webhook.js');
  status = await import('../src/wa/status.js');
  await import('../src/bot.js');
  await import('../src/lion/index.js');
  cloud._setSleep(() => Promise.resolve());
  setSetting('hours_enabled', '0'); setSetting('lunch_enabled', '0'); setSetting('welcome_enabled', '0'); setSetting('menu_enabled', '0');

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json({ limit: '1mb', verify: (req, res, buf) => { req.rawBody = Buffer.from(buf); } }));
  app.use('/webhooks/whatsapp', webhook.createWebhookRouter());
  hook = http.createServer(app);
  await new Promise((r) => hook.listen(0, '127.0.0.1', r));
  hookBase = `http://127.0.0.1:${hook.address().port}/webhooks/whatsapp`;
});
after(() => { mock?.close(); hook?.close(); });

const post = async (payload, headers = { 'x-zapdesk-secret': SEG }) => {
  const res = await fetch(hookBase, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(payload) });
  let json = null; try { json = await res.json(); } catch { /* sem corpo */ }
  return { status: res.status, json };
};
const wrap = (field, value) => ({ object: 'whatsapp_business_account', entry: [{ id: 'W', changes: [{ field, value: { messaging_product: 'whatsapp', ...value } }] }] });
const msgs = (chat = CHAT) => db.prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY ts, rowid').all(chat);

test('d360: envio usa o cabeçalho D360-API-KEY, a URL base e a rota sem versão', async () => {
  setSetting('wa_provider', 'd360');
  try {
    assert.equal(wa.activeProvider(), 'd360');
    const r = await wa.sendText(CHAT, 'Olá');
    assert.equal(r.key.id, 'wamid.D360OUT1');
    const c = calls.find((x) => x.method === 'POST' && x.path === '/messages');
    assert.equal(c.headers['d360-api-key'], KEY);
    assert.equal(c.headers.authorization, undefined);
    assert.equal(c.body.to, FROM);
    assert.equal(c.body.text.body, 'Olá');
  } finally { setSetting('wa_provider', ''); }
});

test('d360: modelos vêm de waba_templates e são normalizados', async () => {
  setSetting('wa_provider', 'd360');
  try {
    const t = await cloud.listTemplates();
    assert.equal(t.length, 1);
    assert.equal(t[0].name, 'aviso');
  } finally { setSetting('wa_provider', ''); }
});

test('d360: o link de mídia é reescrito para o host da 360dialog e baixado com a chave', async () => {
  setSetting('wa_provider', 'd360');
  try {
    const file = await cloud.downloadMedia('MID1', 'image/jpeg', 'wamid.X1');
    assert.ok(file);
    const dl = calls.find((x) => x.path.startsWith('/whatsapp_business/attachments/'));
    assert.ok(dl, 'baixou pelo host da 360dialog');
    assert.equal(dl.headers['d360-api-key'], KEY);
  } finally { setSetting('wa_provider', ''); }
});

test('d360: erro 401 em texto simples vira erro de autenticação normalizado', async () => {
  const antes = process.env.WA_D360_API_KEY;
  process.env.WA_D360_API_KEY = 'errada';
  setSetting('wa_provider', 'd360');
  try {
    const r = await cloud.check('d360');
    assert.equal(r.ok, false);
    assert.equal(r.kind, 'autenticacao');
    assert.match(r.detail, /chave inválida/);
  } finally { process.env.WA_D360_API_KEY = antes; setSetting('wa_provider', ''); }
});

test('d360: webhook exige o segredo combinado no cabeçalho', async () => {
  setSetting('wa_provider', 'd360');
  try {
    const p = wrap('messages', { contacts: [{ wa_id: FROM, profile: { name: 'C' } }], messages: [{ from: FROM, id: 'wamid.D1', timestamp: String(now()), type: 'text', text: { body: 'oi' } }] });
    assert.equal((await post(p, {})).status, 401);
    assert.equal((await post(p, { 'x-zapdesk-secret': 'errado' })).status, 401);
    const ok = await post(p);
    assert.equal(ok.status, 200);
    assert.equal(ok.json.processed, 1);
    assert.equal((await post(p)).json.duplicates, 1);
    assert.equal(msgs().filter((m) => m.id === 'wamid.D1').length, 1);
  } finally { setSetting('wa_provider', ''); }
});

test('coexistence: edição e revogação feitas no aplicativo atualizam a mensagem', async () => {
  setSetting('wa_provider', 'd360');
  try {
    await post(wrap('smb_message_echoes', { message_echoes: [{ from: '5565999999999', to: FROM, id: 'wamid.E1', timestamp: String(now()), type: 'text', text: { body: 'versão 1' } }] }));
    assert.equal(msgs().find((m) => m.id === 'wamid.E1').from_me, 1);
    await post(wrap('smb_message_echoes', { message_echoes: [{ from: '5565999999999', to: FROM, id: 'wamid.E2', timestamp: String(now()), type: 'edit', edit: { original_message_id: 'wamid.E1', message: { text: { body: 'versão 2' } } } }] }));
    const e = msgs().find((m) => m.id === 'wamid.E1');
    assert.equal(e.body, 'versão 2');
    assert.ok(e.edited_at);
    await post(wrap('smb_message_echoes', { message_echoes: [{ from: '5565999999999', to: FROM, id: 'wamid.E3', timestamp: String(now()), type: 'revoke', revoke: { original_message_id: 'wamid.E1' } }] }));
    assert.equal(msgs().find((m) => m.id === 'wamid.E1').deleted, 1);
  } finally { setSetting('wa_provider', ''); }
});

test('coexistence: sincronização de contatos só renomeia conversa existente e não travada', async () => {
  setSetting('wa_provider', 'd360');
  try {
    const sync = (phone, name) => wrap('smb_app_state_sync', { state_sync: [{ type: 'contact', contact: { full_name: name, first_name: name, phone_number: phone }, action: 'add', metadata: { timestamp: String(now()) } }] });
    await post(sync(FROM, 'Maria da Padaria'));
    assert.equal(db.prepare('SELECT name FROM chats WHERE id = ?').get(CHAT).name, 'Maria da Padaria');
    await post(sync('5565988887777', 'Desconhecido'));
    assert.equal(db.prepare('SELECT 1 FROM chats WHERE id = ?').get('5565988887777@s.whatsapp.net'), undefined, 'não cria conversa nova');
    db.prepare('UPDATE chats SET name_locked = 1 WHERE id = ?').run(CHAT);
    await post(sync(FROM, 'Outro Nome'));
    assert.equal(db.prepare('SELECT name FROM chats WHERE id = ?').get(CHAT).name, 'Maria da Padaria');
  } finally { setSetting('wa_provider', ''); }
});

test('coexistence: histórico entra em conversa fechada, sem robô, sem duplicar e com o estado da entrega', async () => {
  setSetting('wa_provider', 'd360');
  const peer = '5565977776666';
  const hist = (progress, extra = {}) => wrap('history', { history: [{ metadata: { phase: 0, chunk_order: 1, progress }, threads: [{ id: peer, messages: [
    { from: peer, id: 'wamid.H1', timestamp: String(now() - 5000), type: 'text', text: { body: 'mensagem antiga do cliente' }, history_context: { status: 'read' } },
    { from: '5565999999999', to: peer, id: 'wamid.H2', timestamp: String(now() - 4000), type: 'text', text: { body: 'resposta antiga' }, history_context: { status: 'read' } },
  ] }], ...extra }] });
  try {
    const r = await post(hist(40));
    assert.equal(r.json.processed, 2);
    const list = msgs(`${peer}@s.whatsapp.net`);
    assert.equal(list.length, 2);
    assert.equal(list[0].from_me, 0);
    assert.equal(list[1].from_me, 1);
    assert.equal(list[1].status, 4);
    assert.equal(db.prepare('SELECT status FROM chats WHERE id = ?').get(`${peer}@s.whatsapp.net`).status, 'fechada');
    assert.equal(msgs(`${peer}@s.whatsapp.net`).filter((m) => m.from_me === 1 && m.author === 'robo').length, 0);
    assert.equal((await post(hist(40))).json.duplicates, 2);
    assert.equal(status.canalStatus().historico, 'em_andamento');
  } finally { setSetting('wa_provider', ''); }
});

test('estados do canal: só afirma o que os fatos sustentam', async () => {
  const keep = { ...process.env };
  setSetting('wa_provider', '');
  setSetting('wa_webhook_last_at', ''); setSetting('wa_coexistence_seen_at', ''); setSetting('wa_history_status', '');
  try {
    // nenhuma credencial cadastrada e canal desligado: o painel acompanha a Telnyx (padrão) e lista os NOMES do que falta
    const d360 = { k: process.env.WA_D360_API_KEY, w: process.env.WA_D360_WEBHOOK_SECRET };
    delete process.env.WA_D360_API_KEY; delete process.env.WA_D360_WEBHOOK_SECRET;
    let s = status.canalStatus();
    process.env.WA_D360_API_KEY = d360.k; process.env.WA_D360_WEBHOOK_SECRET = d360.w;
    assert.equal(s.estado, 'aguardando_configuracao');
    assert.equal(s.provedor, 'telnyx');
    assert.ok(s.faltando.includes('TELNYX_API_KEY'));
    assert.ok(!JSON.stringify(s).includes(KEY), 'nenhum segredo no resultado');

    setSetting('wa_provider', 'd360');
    probe = { status: 200, json: { url: 'https://zapdesk.exemplo/webhooks/whatsapp' } };

    // webhook cadastrado em outra URL
    probe = { status: 200, json: { url: 'https://outro.exemplo/hook' } };
    s = status.canalStatus(await cloud.check('d360'));
    assert.equal(s.estado, 'webhook_indisponivel');
    probe = { status: 200, json: { url: 'https://zapdesk.exemplo/webhooks/whatsapp' } };

    // chave recusada
    const antes = process.env.WA_D360_API_KEY;
    process.env.WA_D360_API_KEY = 'errada';
    s = status.canalStatus(await cloud.check('d360'));
    assert.equal(s.estado, 'erro_autenticacao');
    process.env.WA_D360_API_KEY = antes;

    // ligado, credencial ok, mas nenhum webhook recebido ainda
    const ok = await cloud.check('d360');
    s = status.canalStatus(ok);
    assert.equal(s.estado, 'webhook_indisponivel');
    // recebeu webhook comum: conectado, NÃO coexistence
    setSetting('wa_webhook_last_at', String(now()));
    assert.equal(status.canalStatus(ok).estado, 'conectado');
    // histórico em andamento
    setSetting('wa_history_status', 'em_andamento');
    assert.equal(status.canalStatus(ok).estado, 'sincronizacao_pendente');
    // evento próprio da Coexistence visto
    setSetting('wa_history_status', 'completo');
    setSetting('wa_coexistence_seen_at', String(now()));
    assert.equal(status.canalStatus(ok).estado, 'coexistence_ativo');
  } finally { setSetting('wa_provider', ''); Object.assign(process.env, keep); }
});

test('estados do canal: token expirado da Meta é reconhecido', () => {
  setSetting('wa_provider', 'meta');
  try {
    process.env.WA_META_ACCESS_TOKEN = 'x'; process.env.WA_META_PHONE_NUMBER_ID = '1'; process.env.WA_META_WABA_ID = '1';
    process.env.WA_META_APP_SECRET = 'x'; process.env.WA_META_VERIFY_TOKEN = 'x';
    const s = status.canalStatus({ ok: false, kind: 'autenticacao', expired: true, detail: 'token expirado ou inválido', status: 401, code: 190 });
    assert.equal(s.estado, 'token_expirado');
    // credenciais válidas, mas o canal oficial ainda desligado (wa_provider vazio): falta ligar/autorizar
    setSetting('wa_provider', '');
    assert.equal(status.canalStatus({ ok: true, name: 'Empresa' }).estado, 'aguardando_autorizacao_meta');
  } finally { setSetting('wa_provider', ''); }
});

test('webhook: limite de pedidos por IP devolve 429', async () => {
  setSetting('wa_provider', 'd360');
  // o limite conta por minuto do relógio: congela o relógio para os 602 pedidos não atravessarem a virada do minuto
  const realNow = Date.now; const fixo = realNow();
  try {
    Date.now = () => fixo;
    webhook._resetWebhookLimit();
    let last = 0;
    for (let i = 0; i < 602; i++) last = (await post({ entry: [] })).status;
    assert.equal(last, 429);
  } finally { Date.now = realNow; webhook._resetWebhookLimit(); setSetting('wa_provider', ''); }
});
