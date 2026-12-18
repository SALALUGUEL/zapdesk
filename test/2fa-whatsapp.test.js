// Verificação em duas etapas por CÓDIGO NO WHATSAPP (migração 080, decisão do dono dez/2026). Envio FALSO injetado
// (setWhatsappSender): nada é mandado de verdade. Confere: ligar com número digitado + confirmação; com número já
// cadastrado (não troca); login pede o código e aceita o certo, recusa errado, vencido e reutilizado; reenvio limitado
// a cada 60 s; WhatsApp desconectado → mensagem clara e o código de recuperação funciona; quem tem o aplicativo
// (TOTP) segue igual e pode trocar para WhatsApp; códigos só como hash; auditoria e log de integração.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-2fa-wa-'));
delete process.env.DOCS_ENCRYPTION_KEY;
delete process.env.ZAPDESK_2FA_EMERGENCIA_OFF;

let db, tf, bcrypt;
const sent = [];
const fake = { on: true, fail: false };
const lastCode = () => (sent.at(-1)?.text.match(/^\*(\d{6})\*/) || [])[1];
const PW = 'senha-forte-1';
const U = (id, role = 'agent', extra = {}) => ({ id, name: `U${id}`, username: `u${id}`, role, company_id: 1, ...extra });
const actorOf = (u) => ({ type: 'user', user: u });
const ago = (s) => Math.floor(Date.now() / 1000) - s;

function refTotp(key, ms) {
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(ms / 30000)));
  const h = crypto.createHmac('sha1', key).update(c).digest(); const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  bcrypt = (await import('bcryptjs')).default;
  await import('../src/lion/index.js');
  await import('../src/compliance.js');
  tf = await import('../src/core/twofa.js');
  tf.setWhatsappSender({
    connected: () => fake.on,
    send: async (phone, text) => { if (fake.fail) throw new Error('falha simulada'); sent.push({ phone, text }); },
  });
  for (const [id, role, phone] of [[21, 'admin', null], [22, 'agent', '5565999991234'], [23, 'agent', null], [24, 'admin', '5565988887777']]) {
    db.prepare('INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, phone) VALUES (?, ?, ?, ?, ?, 1, ?)')
      .run(id, `U${id}`, `u${id}`, bcrypt.hashSync(PW, 4), role, phone);
  }
});

test('080: migração cria o método, o celular e a tabela de códigos (só acrescenta)', () => {
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '080_2fa_whatsapp'").get());
  const cols = db.prepare('PRAGMA table_info(user_2fa)').all().map((c) => c.name);
  for (const c of ['method', 'wa_phone', 'wa_pending_phone', 'wa_pending_at', 'grace_used']) assert.ok(cols.includes(c), c);
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'user_2fa_wa_codes'").get());
  assert.equal(tf.maskPhone('5565999991234'), '(65) •••••-1234');
  assert.equal(tf.maskPhone('556599991234'), '(65) ••••-1234');
});

test('login obrigatório (admin sem celular): oferece WhatsApp, digita o número, confirma o código, liga e grava o celular', async () => {
  const adm = U(21, 'admin');
  const r0 = await tf.loginStep(adm, {});
  assert.equal(r0.status, 403); assert.equal(r0.body.need_2fa_setup, true);
  assert.match(r0.body.error, /WhatsApp/);
  assert.equal(r0.body.wa_phone_masked, null, 'sem celular cadastrado: a pessoa digita');
  assert.ok(r0.body.metodos.whatsapp);
  const semNum = await tf.loginStep(adm, { setup: 'whatsapp', password: PW });
  assert.equal(semNum.body.code, 'CELULAR_OBRIGATORIO');
  const senhaErrada = await tf.loginStep(adm, { setup: 'whatsapp', password: 'x', setup_phone: '65 99999-0001' });
  assert.equal(senhaErrada.body.code, 'SENHA_ERRADA');
  const n = sent.length;
  const ini = await tf.loginStep(adm, { setup: 'whatsapp', password: PW, setup_phone: '(65) 99999-0001' });
  assert.equal(ini.ok, false); assert.equal(ini.status, 200, JSON.stringify(ini.body));
  assert.equal(ini.body.setup_wa.sent, true);
  assert.equal(ini.body.setup_wa.phone_fixed, false);
  assert.equal(ini.body.setup_wa.phone_masked, '(65) •••••-0001');
  assert.equal(sent.length, n + 1); assert.equal(sent.at(-1).phone, '5565999990001');
  const code = lastCode();
  assert.match(code, /^\d{6}$/);
  assert.equal(JSON.stringify(ini.body).includes(code), false, 'o código nunca volta na resposta');
  assert.equal(db.prepare('SELECT COUNT(*) FROM user_2fa_wa_codes WHERE code_hash = ? OR salt = ?').pluck().get(code, code), 0, 'só o hash fica no banco');
  const errado = await tf.loginStep(adm, { setup_wa_code: code === '000000' ? '111111' : '000000' });
  assert.equal(errado.ok, false); assert.equal(tf.isEnabled(21), false, 'código errado não liga');
  const ok = await tf.loginStep(adm, { setup_wa_code: code });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.extra.twofa_ligada, true); assert.equal(ok.extra.recovery_codes.length, 10);
  assert.equal(tf.isEnabled(21), true);
  assert.equal(db.prepare('SELECT phone FROM users WHERE id = 21').pluck().get(), '5565999990001', 'celular confirmado gravado em users.phone');
  assert.equal(db.prepare('SELECT method FROM user_2fa WHERE user_id = 21').pluck().get(), 'whatsapp');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'seguranca.2fa_whatsapp_ligada' AND entity_id = '21'").get());
  const a = db.prepare("SELECT detail FROM audit_log WHERE action = 'seguranca.2fa_codigo_enviado' AND entity_id = '21'").pluck().get();
  assert.ok(a && !a.includes(code), 'auditoria do envio sem o código');
});

test('perfil com celular já cadastrado: usa o cadastrado (mascarado) e não deixa trocar ali', async () => {
  const bia = U(22);
  const r = await tf.startWhatsappEnrollment(actorOf(bia), { password: PW, phone: '65 98888-0000' });
  assert.equal(r.phone_fixed, true); assert.equal(r.phone_masked, '(65) •••••-1234');
  assert.equal(sent.at(-1).phone, '5565999991234', 'foi para o número cadastrado, não o digitado');
  await assert.rejects(tf.resendWhatsappEnrollment(actorOf(bia)), { code: 'REENVIO_CEDO' });
  const c = lastCode();
  const ok = tf.confirmWhatsappEnrollment(actorOf(bia), c);
  assert.equal(ok.method, 'whatsapp'); assert.equal(ok.recovery_codes.length, 10);
  assert.equal(db.prepare('SELECT phone FROM users WHERE id = 22').pluck().get(), '5565999991234');
  const st = tf.status(actorOf(bia));
  assert.equal(st.method, 'whatsapp'); assert.equal(st.phone_masked, '(65) •••••-1234');
});

let biaRecovery;
test('login por WhatsApp: senha certa manda o código; aceita o certo, recusa errado, vencido e reutilizado; reenvio a cada 60 s', async () => {
  const bia = U(22);
  db.prepare('UPDATE user_2fa_wa_codes SET created_at = ? WHERE user_id = 22').run(ago(120));
  const n = sent.length;
  const r0 = await tf.loginStep(bia, {});
  assert.equal(r0.ok, false); assert.equal(r0.status, 401);
  assert.equal(r0.body.need_2fa, true); assert.equal(r0.body.method, 'whatsapp');
  assert.equal(r0.body.phone_masked, '(65) •••••-1234'); assert.equal(r0.body.sent, true);
  assert.match(r0.body.error, /\(65\) •••••-1234/);
  assert.equal(sent.length, n + 1);
  assert.match(sent.at(-1).text, /^\*\d{6}\* é o seu código para entrar no ZapDesk\. Vale por 5 minutos\. Se não foi você, avise o administrador\.$/);
  const code = lastCode();
  // reenvio cedo demais (sem código ou com "Reenviar")
  const cedo = await tf.loginStep(bia, { reenviar: true });
  assert.equal(cedo.status, 429); assert.equal(cedo.body.code, 'REENVIO_CEDO'); assert.ok(cedo.body.reenviar_em > 0);
  assert.equal(sent.length, n + 1, 'não mandou de novo');
  // errado
  const bad = await tf.loginStep(bia, { code: code === '000000' ? '111111' : '000000' });
  assert.equal(bad.ok, false); assert.equal(bad.body.code, 'CODIGO_2FA_ERRADO'); assert.equal(bad.body.method, 'whatsapp');
  // certo
  const ok = await tf.loginStep(bia, { code });
  assert.equal(ok.ok, true); assert.equal(ok.method, 'whatsapp');
  // reutilizado
  const again = await tf.loginStep(bia, { code });
  assert.equal(again.ok, false); assert.equal(again.body.code, 'CODIGO_2FA_REUSADO');
  // vencido (5 minutos)
  db.prepare('UPDATE user_2fa_wa_codes SET created_at = ? WHERE user_id = 22').run(ago(120));
  await tf.loginStep(bia, { reenviar: true });
  const c2 = lastCode();
  db.prepare('UPDATE user_2fa_wa_codes SET expires_at = ? WHERE user_id = 22 AND used_at IS NULL AND revoked_at IS NULL').run(ago(1));
  const venc = await tf.loginStep(bia, { code: c2 });
  assert.equal(venc.ok, false); assert.equal(venc.body.code, 'CODIGO_2FA_VENCIDO');
  // o código anterior deixa de valer quando chega um novo
  db.prepare('UPDATE user_2fa_wa_codes SET created_at = ? WHERE user_id = 22').run(ago(120));
  await tf.loginStep(bia, {}); const c3 = lastCode();
  db.prepare('UPDATE user_2fa_wa_codes SET created_at = ? WHERE user_id = 22').run(ago(120));
  await tf.loginStep(bia, {}); const c4 = lastCode();
  if (c3 !== c4) assert.equal((await tf.loginStep(bia, { code: c3 })).ok, false, 'código substituído não vale');
  assert.equal((await tf.loginStep(bia, { code: c4 })).ok, true);
  db.prepare('UPDATE user_2fa SET fail_count = 0, fail_first_at = NULL, locked_until = NULL WHERE user_id = 22').run();
});

test('no máximo 5 tentativas: o bloqueio de sempre (5 em 15 min) continua valendo', async () => {
  const bia = U(22);
  db.prepare('UPDATE user_2fa_wa_codes SET created_at = ? WHERE user_id = 22').run(ago(120));
  await tf.loginStep(bia, {});
  const c = lastCode(); const bad = c === '000000' ? '111111' : '000000';
  for (let i = 0; i < 4; i++) assert.equal((await tf.loginStep(bia, { code: bad })).status, 401);
  const fifth = await tf.loginStep(bia, { code: bad });
  assert.equal(fifth.status, 429); assert.equal(fifth.body.code, '2FA_BLOQUEADO');
  assert.equal((await tf.loginStep(bia, { code: c })).body.code, '2FA_BLOQUEADO', 'nem o certo passa durante o bloqueio');
  assert.equal(db.prepare('SELECT attempts FROM user_2fa_wa_codes WHERE user_id = 22 ORDER BY id DESC LIMIT 1').pluck().get(), 5);
  db.prepare('UPDATE user_2fa SET fail_count = 0, fail_first_at = NULL, locked_until = NULL WHERE user_id = 22').run();
  db.prepare('UPDATE user_2fa_wa_codes SET created_at = ? WHERE user_id = 22').run(ago(120));
  const re = await tf.loginStep(bia, { reenviar: true });
  assert.equal(re.body.sent, true);
  const rest = await tf.loginStep(bia, { code: lastCode() });
  assert.equal(rest.ok, true);
});

test('WhatsApp do ZapDesk desconectado: mensagem clara, falha registrada, e o código de recuperação funciona', async () => {
  const bia = U(22);
  // códigos de recuperação novos (senha + código do WhatsApp pedido pelo perfil)
  db.prepare('UPDATE user_2fa_wa_codes SET created_at = ? WHERE user_id = 22').run(ago(120));
  const env = await tf.sendActionCode(actorOf(bia));
  assert.equal(env.sent, true);
  biaRecovery = tf.regenerateCodes(actorOf(bia), { password: PW, code: lastCode() }).recovery_codes;
  fake.on = false;
  try {
    db.prepare('UPDATE user_2fa_wa_codes SET created_at = ? WHERE user_id = 22').run(ago(120));
    const n = sent.length;
    const r = await tf.loginStep(bia, {});
    assert.equal(sent.length, n, 'nada enviado');
    assert.equal(r.ok, false); assert.equal(r.status, 503); assert.equal(r.body.need_2fa, true);
    assert.equal(r.body.code, '2FA_WHATSAPP_FALHOU');
    assert.equal(r.body.error, 'Não deu para enviar pelo WhatsApp agora (o WhatsApp do ZapDesk está desconectado). Use um código de recuperação ou peça a outro administrador.');
    assert.ok(db.prepare("SELECT 1 FROM integration_logs WHERE integration_key = 'whatsapp' AND ok = 0 AND message LIKE '%duas etapas%'").get(), 'logIntegration');
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'seguranca.2fa_whatsapp_falhou' AND entity_id = '22'").get());
    // dá para tentar de novo logo (o que falhou não conta para o limite de 60 s) — e a recuperação entra
    assert.equal((await tf.loginStep(bia, { reenviar: true })).body.code, '2FA_WHATSAPP_FALHOU');
    const rec = await tf.loginStep(bia, { code: biaRecovery[0] });
    assert.equal(rec.ok, true); assert.equal(rec.method, 'recovery');
    // ligar por WhatsApp com ele desconectado: não liga, explica
    await assert.rejects(tf.startWhatsappEnrollment(actorOf(U(23)), { password: PW, phone: '65 97777-0000' }), { code: '2FA_WHATSAPP_FALHOU' });
    assert.equal(tf.isEnabled(23), false);
  } finally { fake.on = true; }
  // envio que falha com ele conectado (ex.: número sem WhatsApp)
  fake.fail = true;
  try {
    db.prepare('UPDATE user_2fa_wa_codes SET created_at = ? WHERE user_id = 22').run(ago(120));
    const r = await tf.loginStep(bia, {});
    assert.equal(r.body.code, '2FA_WHATSAPP_FALHOU'); assert.match(r.body.error, /envio para o seu celular falhou/);
  } finally { fake.fail = false; }
});

test('quem tem o aplicativo (TOTP) segue igual — nenhum WhatsApp — e pode trocar para WhatsApp com senha + código atual', async () => {
  const caio = U(23);
  const ini = tf.startEnrollment(actorOf(caio), PW);
  const key = tf.base32Decode(ini.secret);
  const caioRec = tf.confirmEnrollment(actorOf(caio), refTotp(key, Date.now())).recovery_codes;
  const n = sent.length;
  const r0 = tf.loginSecondFactor(caio, {});
  assert.equal(r0.body.need_2fa, true); assert.equal(r0.body.method, undefined); assert.equal(r0.body.code, 'CODIGO_2FA_OBRIGATORIO');
  const r1 = await tf.loginStep(caio, {});
  assert.equal(r1.body.code, 'CODIGO_2FA_OBRIGATORIO');
  assert.equal(sent.length, n, 'quem usa o aplicativo não recebe WhatsApp');
  assert.equal((await tf.loginStep(caio, { code: refTotp(key, Date.now() + 30000) })).ok, true);
  assert.equal(tf.status(actorOf(caio)).method, 'totp');
  // trocar para WhatsApp: sem o código atual não troca
  await assert.rejects(tf.startWhatsappEnrollment(actorOf(caio), { password: PW, phone: '65 97777-0000' }), { code: 'CODIGO_2FA_OBRIGATORIO' });
  const s = await tf.startWhatsappEnrollment(actorOf(caio), { password: PW, phone: '65 97777-0000', code: caioRec[0] });
  assert.equal(s.sent, true);
  assert.equal(tf.status(actorOf(caio)).method, 'totp', 'até confirmar, continua o aplicativo');
  const ok = tf.confirmWhatsappEnrollment(actorOf(caio), lastCode());
  assert.equal(ok.method, 'whatsapp');
  assert.equal(db.prepare('SELECT secret_enc FROM user_2fa WHERE user_id = 23').pluck().get(), null, 'segredo do aplicativo descartado');
  const det = db.prepare("SELECT detail FROM audit_log WHERE action = 'seguranca.2fa_whatsapp_ligada' AND entity_id = '23'").pluck().get();
  assert.match(det, /trocou_do_aplicativo/);
});

test('zerar pelo administrador e desligar invalidam os códigos do WhatsApp; política e válvula de emergência não mudam', async () => {
  const adm = { type: 'user', user: U(24, 'admin') };
  tf.adminReset(1, adm, 23, { password: PW, confirm: true });
  assert.equal(tf.isEnabled(23), false);
  assert.equal(db.prepare('SELECT COUNT(*) FROM user_2fa_wa_codes WHERE user_id = 23 AND used_at IS NULL AND revoked_at IS NULL').pluck().get(), 0);
  assert.equal(tf.getPolicy(1), 'admins');
  // admin com celular cadastrado: a configuração obrigatória mostra o número mascarado
  const r = await tf.loginStep(U(24, 'admin'), {});
  assert.equal(r.body.wa_phone_masked, '(65) •••••-7777');
  process.env.ZAPDESK_2FA_EMERGENCIA_OFF = '1';
  try { assert.equal((await tf.loginStep(U(24, 'admin'), {})).ok, true); } finally { delete process.env.ZAPDESK_2FA_EMERGENCIA_OFF; }
});
