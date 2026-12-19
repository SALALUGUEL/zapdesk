// 116 (SAL Security, rodada 3): credenciais das integrações antigas (chave do Claude, senha do SMTP, segredos do canal
// oficial) no mesmo cofre cifrado da Central de integrações. Confere: com a configuração ANTIGA tudo continua lendo
// (antes e depois da migração, e se o cofre ficar ilegível); a migração copia sem registrar o valor; as telas de
// sempre gravam no cofre e limpam o lugar antigo; apagar não ressuscita o valor antigo; a Central mostra só
// "configurada / não configurada", a origem e a data da troca, nunca o valor; só administrador; Lion recusado;
// outra empresa não vê as credenciais da instalação.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-cofre116-'));
delete process.env.DOCS_ENCRYPTION_KEY;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;
delete process.env.WA_META_ACCESS_TOKEN;

const CLAUDE_OLD = 'sk-ant-TESTE-legado-nao-real-0001';
const CLAUDE_NEW = 'sk-ant-TESTE-novo-nao-real-0002';
const SMTP_OLD = ' senha-TESTE-legada ';
const SMTP_NEW = 'senha-TESTE-nova-123';
const WA_OLD = 'EAAG-TESTE-legado-nao-real-0003';
const WA_NEW = 'EAAG-TESTE-novo-nao-real-0004';
const TODOS = [CLAUDE_OLD, CLAUDE_NEW, SMTP_OLD.trim(), SMTP_NEW, WA_OLD, WA_NEW];

let db, getSetting, setSetting, ai, mailer, seg, docs, ig, server, base;
const admin = { id: 1, name: 'Admin', role: 'admin', company_id: 1, permissions: '[]' };
const atendente = { id: 2, name: 'Atendente', role: 'agent', company_id: 1, permissions: '[]' };
const outra = { id: 3, name: 'Outra', role: 'admin', company_id: 2, permissions: '[]' };

const semSegredo = (txt, onde) => { for (const s of TODOS) assert.ok(!String(txt).includes(s), `${onde} contém um segredo`); };
const cofre = (key, field) => db.prepare('SELECT * FROM integration_credentials WHERE company_id = 1 AND integration_key = ? AND field = ?').get(key, field);

before(async () => {
  ({ db, getSetting, setSetting } = await import('../src/db.js'));
  docs = await import('../src/core/docs-crypto.js');
  seg = await import('../src/core/segredos.js');
  ai = await import('../src/ai.js');
  mailer = await import('../src/core/mailer.js');
  // Configuração ANTIGA, exatamente como produção guarda hoje (antes da migração 116).
  setSetting('anthropic_api_key', CLAUDE_OLD);
  setSetting('smtp_host', 'smtp.exemplo.com.br'); setSetting('smtp_from', 'nao-responda@exemplo.com.br'); setSetting('smtp_user', 'usuario');
  setSetting('smtp_pass', docs.encrypt(Buffer.from(SMTP_OLD, 'utf8'), 'smtp_pass').toString('base64'));
  setSetting('cred_WA_META_ACCESS_TOKEN', seg.encrypt(WA_OLD));
  setSetting('cred_PUBLIC_URL', seg.encrypt('https://exemplo.com.br'));
});
after(() => server?.close());

test('116: antes da migração (configuração antiga) tudo lê do lugar de sempre', () => {
  assert.equal(ai.apiKey(), CLAUDE_OLD);
  assert.equal(ai.aiEnabled(), true);
  assert.equal(mailer.readPass(), SMTP_OLD);
  assert.equal(mailer.mailConfigured(), true);
  assert.equal(seg.cred('WA_META_ACCESS_TOKEN'), WA_OLD);
  assert.equal(seg.listarCreds().find((c) => c.nome === 'WA_META_ACCESS_TOKEN').configurado, true);
});

test('116: a migração copia o valor atual para o cofre cifrado, sem apagar o antigo e sem registrar o valor', async () => {
  await import('../src/lion/index.js'); // aplica as migrações (060 → … → 116)
  ig = await import('../src/integracoes.js');
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '116_cofre_integracoes_antigas'").get());
  for (const [k, f] of [['claude_api', 'api_key'], ['email_smtp', 'password'], ['whatsapp_oficial', 'WA_META_ACCESS_TOKEN']]) {
    const r = cofre(k, f);
    assert.ok(r?.value_enc, `${k}.${f} no cofre`);
    assert.equal(r.last4, null, 'nem os 4 últimos caracteres');
    assert.equal(r.set_by, null, 'cópia automática');
    semSegredo(r.value_enc, 'valor cifrado');
    semSegredo(Buffer.from(r.value_enc, 'base64').toString('latin1'), 'valor cifrado (bytes)');
  }
  assert.equal(cofre('whatsapp_oficial', 'PUBLIC_URL'), undefined, 'itens públicos ficam onde estavam');
  // o lugar antigo continua lá (migração só acrescenta)
  assert.equal(getSetting('anthropic_api_key'), CLAUDE_OLD);
  assert.ok(getSetting('smtp_pass'));
  assert.ok(getSetting('cred_WA_META_ACCESS_TOKEN'));
  // leitura igual
  assert.equal(ai.apiKey(), CLAUDE_OLD);
  assert.equal(mailer.readPass(), SMTP_OLD, 'senha do SMTP exatamente como estava (com espaços)');
  assert.equal(seg.cred('WA_META_ACCESS_TOKEN'), WA_OLD);
  const aud = db.prepare("SELECT action, detail FROM audit_log WHERE action = 'integracoes.credencial_migrada'").all();
  assert.equal(aud.length, 3);
  semSegredo(JSON.stringify(db.prepare('SELECT * FROM audit_log').all()), 'auditoria');
  semSegredo(JSON.stringify(db.prepare('SELECT * FROM integration_logs').all()), 'log das integrações');
});

test('116: cofre ilegível (chave trocada) → volta a ler o lugar antigo; nada para', () => {
  const r = cofre('claude_api', 'api_key');
  db.prepare('UPDATE integration_credentials SET value_enc = ? WHERE id = ?').run(Buffer.from('lixo-que-nao-decifra-0000000000000000000').toString('base64'), r.id);
  assert.equal(ai.apiKey(), CLAUDE_OLD);
  assert.equal(ai.apiKeyStatus().origem, 'antigo');
  db.prepare('UPDATE integration_credentials SET value_enc = ? WHERE id = ?').run(r.value_enc, r.id);
  assert.equal(ai.apiKeyStatus().origem, 'cofre');
});

test('116: a tela de sempre grava no cofre (nova versão) e limpa o lugar antigo; apagar não ressuscita o antigo', () => {
  ai.saveApiKey(CLAUDE_NEW, admin.id);
  assert.equal(ai.apiKey(), CLAUDE_NEW);
  assert.equal(getSetting('anthropic_api_key'), '', 'a chave em texto puro sai dos ajustes');
  assert.equal(cofre('claude_api', 'api_key').version, 2);
  assert.equal(cofre('claude_api', 'api_key').set_by, admin.id);

  mailer.saveMailSettings({ password: SMTP_NEW }, admin.id);
  assert.equal(mailer.readPass(), SMTP_NEW);
  assert.equal(getSetting('smtp_pass'), '');
  assert.equal(mailer.mailSettings().has_password, true);
  mailer.saveMailSettings({ clear_password: true }, admin.id);
  assert.equal(mailer.readPass(), '', 'apagada: não volta para a senha antiga');
  assert.equal(mailer.mailSettings().has_password, false);
  assert.equal(mailer.mailConfigured(), false);

  seg.salvarCred('WA_META_ACCESS_TOKEN', WA_NEW, admin.id);
  assert.equal(seg.cred('WA_META_ACCESS_TOKEN'), WA_NEW);
  assert.equal(getSetting('cred_WA_META_ACCESS_TOKEN'), '');
  process.env.WA_META_ACCESS_TOKEN = 'DO-AMBIENTE';
  assert.equal(seg.cred('WA_META_ACCESS_TOKEN'), 'DO-AMBIENTE', 'variável de ambiente continua vencendo');
  delete process.env.WA_META_ACCESS_TOKEN;
  seg.removerCred('WA_META_ACCESS_TOKEN', admin.id);
  assert.equal(seg.cred('WA_META_ACCESS_TOKEN'), '');
  assert.equal(seg.listarCreds().find((c) => c.nome === 'WA_META_ACCESS_TOKEN').configurado, false);
  assert.equal(seg.cred('PUBLIC_URL'), 'https://exemplo.com.br', 'públicos seguem no lugar de sempre');

  const acoes = db.prepare("SELECT action FROM audit_log WHERE action LIKE 'integracoes.credencial_%'").pluck().all();
  for (const a of ['integracoes.credencial_rotacionada', 'integracoes.credencial_revogada']) assert.ok(acoes.includes(a), a);
  semSegredo(JSON.stringify(db.prepare('SELECT * FROM audit_log').all()), 'auditoria');
  semSegredo(JSON.stringify(db.prepare('SELECT * FROM integration_logs').all()), 'log das integrações');
});

test('116: Central mostra só configurada / não configurada, origem e data da troca; troca só na tela de sempre; Lion e outra empresa fora', async () => {
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const u of [admin, atendente, outra]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(u.id, u.name, `u${u.id}`, u.role, u.company_id);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin, 2: atendente, 3: outra };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/integracoes', ig.integracoesRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, user, body) => {
    const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, text: await r.text() };
  };

  const d = await call('GET', '/api/integracoes/claude_api', 1);
  assert.equal(d.status, 200);
  semSegredo(d.text, 'resposta da API');
  const c = JSON.parse(d.text).credentials[0];
  assert.equal(c.configured, true);
  assert.equal(c.origem, 'cofre');
  assert.equal(c.readonly, true);
  assert.equal(c.last4, null);
  assert.ok(c.set_at);
  assert.match(c.status_text, /trocada em \d{2}\/\d{2}\/\d{4}/);

  const sm = JSON.parse((await call('GET', '/api/integracoes/email_smtp', 1)).text).credentials[0];
  assert.equal(sm.configured, false);
  assert.match(sm.status_text, /Não configurada/);
  const lista = await call('GET', '/api/integracoes', 1);
  semSegredo(lista.text, 'lista da Central');

  const put = await call('PUT', '/api/integracoes/claude_api/credenciais/api_key', 1, { value: 'sk-ant-TESTE-pela-central-0005' });
  assert.equal(put.status, 400);
  assert.match(put.text, /CONFIGURE_NA_TELA/);
  assert.equal((await call('POST', '/api/integracoes/claude_api/credenciais/api_key/revogar', 1)).status, 400);
  assert.equal(ai.apiKey(), CLAUDE_NEW, 'nada mudou');

  assert.equal((await call('GET', '/api/integracoes/claude_api', 2)).status, 403, 'atendente sem permissão');
  const o = await call('GET', '/api/integracoes/claude_api', 3);
  assert.equal(o.status, 200);
  assert.deepEqual(JSON.parse(o.text).credentials, [], 'outra empresa não vê as credenciais da instalação');

  assert.throws(() => ig.readCredential(1, 'claude_api', 'api_key', { type: 'lion' }), /Lion/);
  assert.equal(ig.readCredential(1, 'claude_api', 'api_key', { type: 'system' }), CLAUDE_NEW);
});
