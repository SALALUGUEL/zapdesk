// Compliance e riscos (Missão M20): TOTP contra os vetores da RFC 6238, ligar/confirmar/desligar a 2FA, login de
// quem NÃO tem 2FA igual ao de sempre, login com 2FA exige código, código de recuperação vale uma vez, código
// repetido bloqueado, limite de tentativas, zerar pelo administrador (com senha e auditoria), relatório de retenção
// que só conta (não apaga nada), matemática do nível de risco, sugestões como rascunho, incidentes, isolamento entre
// empresas, Lion bloqueado e rotas. O login de verdade (src/server.js) é testado em test/compliance-login.test.js.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-compliance-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, cp, tf, perms, dash, bcrypt, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["compliance.ver"]');
const gestor = U(3, 'agent', 1, '["compliance.ver","compliance.gerenciar"]');
const atendente = U(4);
const outra = U(5, 'admin', 2);
const ana = U(6); // pessoa comum que liga a 2FA
const lion = { type: 'lion' };
const PASS = { 1: 'admin-senha', 6: 'ana-senha', 4: 'beto-senha' };

/** TOTP independente (para conferir o módulo): RFC 6238 SHA-1. */
function refTotp(key, ms, digits = 6) {
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(ms / 30000)));
  const h = crypto.createHmac('sha1', key).update(c).digest();
  const o = h[19] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 10 ** digits)).padStart(digits, '0');
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  bcrypt = (await import('bcryptjs')).default;
  await import('../src/lion/index.js');
  cp = await import('../src/compliance.js');
  tf = await import('../src/core/twofa.js');
  perms = await import('../src/core/permissions.js');
  dash = await import('../src/lion/dashboard.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 1, 'agent'], [5, 2, 'admin'], [6, 1, 'agent']]) {
    db.prepare('INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, `U${id}`, `u${id}`, bcrypt.hashSync(PASS[id] || 'x', 4), role, cid);
    // o banco novo já cria o admin inicial (id 1): ajusta senha/perfil/empresa para o teste
    db.prepare('UPDATE users SET password_hash = ?, role = ?, company_id = ? WHERE id = ?').run(bcrypt.hashSync(PASS[id] || 'x', 4), role, cid, id);
  }
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: leitor.user, 3: gestor.user, 4: atendente.user, 5: outra.user, 6: ana.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/compliance', cp.complianceRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });

// ------------------------------------------------------------------ TOTP
test('TOTP: vetores da RFC 6238 (SHA-1) e truncamento para 6 dígitos', () => {
  const key = Buffer.from('12345678901234567890');
  // RFC 6238, apêndice B (8 dígitos)
  assert.equal(tf.totp(key, 59 * 1000, 8), '94287082');
  assert.equal(tf.totp(key, 1111111109 * 1000, 8), '07081804');
  assert.equal(tf.totp(key, 1111111111 * 1000, 8), '14050471');
  assert.equal(tf.totp(key, 1234567890 * 1000, 8), '89005924');
  assert.equal(tf.totp(key, 2000000000 * 1000, 8), '69279037');
  assert.equal(tf.totp(key, 20000000000 * 1000, 8), '65353130');
  // 6 dígitos = mesmo número binário mod 10^6 (os 6 últimos dígitos)
  assert.equal(tf.totp(key, 59 * 1000), '287082');
  assert.equal(tf.totp(key, 1111111109 * 1000), '081804');
  // RFC 4226 (HOTP), contadores 0 e 1
  assert.equal(tf.hotp(key, 0), '755224');
  assert.equal(tf.hotp(key, 1), '287082');
  // base32 ida e volta (e o vetor clássico)
  assert.equal(tf.base32Encode(key), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.deepEqual(tf.base32Decode('GEZD GNBV-GY3TQOJQGEZDGNBVGY3TQOJQ'), key);
  // janela ±1 passo e repetição
  const t = 1700000000000;
  assert.equal(tf.matchTotp(key, tf.hotp(key, tf.timeStep(t) - 1), { ms: t }).step, tf.timeStep(t) - 1);
  assert.equal(tf.matchTotp(key, tf.hotp(key, tf.timeStep(t) + 1), { ms: t }).step, tf.timeStep(t) + 1);
  assert.equal(tf.matchTotp(key, tf.hotp(key, tf.timeStep(t) + 2), { ms: t }), null, 'fora da janela');
  assert.deepEqual(tf.matchTotp(key, tf.hotp(key, tf.timeStep(t)), { ms: t, lastStep: tf.timeStep(t) }), { replay: true });
  assert.match(tf.otpauthUri('ABC', 'ana'), /^otpauth:\/\/totp\/ZapDesk%20SAL%3Aana\?secret=ABC&issuer=ZapDesk%20SAL&algorithm=SHA1&digits=6&period=30$/);
});

// ------------------------------------------------------------------ 2FA
let anaKey;
test('2FA vem DESLIGADA para todos; quem não liga entra como sempre (login sem código)', () => {
  for (const id of [1, 2, 3, 4, 6]) assert.equal(tf.isEnabled(id), false);
  assert.deepEqual(tf.loginSecondFactor({ id: 4, company_id: 1 }, {}), { ok: true });
  assert.deepEqual(tf.loginSecondFactor({ id: 4, company_id: 1 }, { code: 'qualquer coisa' }), { ok: true }, 'código ignorado para quem não tem 2FA');
  assert.equal(tf.getPolicy(1), 'admins', 'decisão do dono (082): regra padrão = exigir dos administradores');
  assert.equal(tf.setupRequired(admin.user), true, 'administrador sem 2FA precisa configurar');
  assert.equal(tf.setupRequired(atendente.user), false, 'atendente segue opcional');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM user_2fa').get().n, 0, 'nada criado para ninguém');
});

test('ligar: senha → segredo pendente (cifrado) → confirmar com código → 10 códigos de recuperação', async () => {
  assert.throws(() => tf.startEnrollment(ana, 'errada'), { code: 'SENHA_ERRADA' });
  assert.throws(() => tf.startEnrollment(lion, PASS[6]), { code: 'SEM_PERMISSAO' });
  const s = tf.startEnrollment(ana, PASS[6]);
  assert.match(s.secret, /^[A-Z2-7]{32}$/);
  assert.match(s.uri, /^otpauth:\/\/totp\//);
  anaKey = tf.base32Decode(s.secret);
  const row = db.prepare('SELECT * FROM user_2fa WHERE user_id = 6').get();
  assert.equal(row.enabled, 0, 'ainda não ligada');
  assert.ok(!row.pending_enc.includes(s.secret) && !Buffer.from(row.pending_enc, 'base64').includes(anaKey), 'segredo cifrado no banco');
  assert.equal(tf.isEnabled(6), false);
  assert.deepEqual(tf.loginSecondFactor(ana.user, {}), { ok: true }, 'pendente não muda o login');
  assert.throws(() => tf.confirmEnrollment(ana, '000000' === refTotp(anaKey, Date.now()) ? '111111' : '000000'), { code: 'CODIGO_2FA_ERRADO' });
  const ok = tf.confirmEnrollment(ana, refTotp(anaKey, Date.now()));
  assert.equal(ok.enabled, true);
  assert.equal(ok.recovery_codes.length, 10);
  assert.ok(ok.recovery_codes.every((c) => /^[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(c)));
  assert.equal(new Set(ok.recovery_codes).size, 10);
  const rec = db.prepare('SELECT * FROM user_2fa_recovery WHERE user_id = 6').all();
  assert.equal(rec.length, 10);
  assert.ok(rec.every((r) => !ok.recovery_codes.some((c) => r.code_hash.includes(c.replace('-', '')))), 'códigos só como hash');
  assert.equal(tf.isEnabled(6), true);
  assert.equal(tf.status(ana).recovery_left, 10);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'seguranca.2fa_ligada' AND entity_id = '6'").get());
  globalThis.anaCodes = ok.recovery_codes;
  // resetar falhas da tentativa errada acima para os próximos testes
  db.prepare('UPDATE user_2fa SET fail_count = 0, fail_first_at = NULL, locked_until = NULL WHERE user_id = 6').run();
});

test('login com 2FA: sem código pede o código; código certo entra; o mesmo código não vale duas vezes', () => {
  const r0 = tf.loginSecondFactor(ana.user, {});
  assert.equal(r0.ok, false); assert.equal(r0.status, 401); assert.equal(r0.body.need_2fa, true); assert.equal(r0.body.code, 'CODIGO_2FA_OBRIGATORIO');
  // usa o passo seguinte (o atual foi gasto na confirmação)
  const next = Date.now() + 30000;
  const code = refTotp(anaKey, next);
  assert.equal(tf.loginSecondFactor(ana.user, { code }).ok, true);
  const again = tf.loginSecondFactor(ana.user, { code });
  assert.equal(again.ok, false);
  assert.equal(again.body.code, 'CODIGO_2FA_REUSADO', 'replay bloqueado');
  const wrong = tf.loginSecondFactor(ana.user, { code: code === '123456' ? '654321' : '123456' });
  assert.equal(wrong.ok, false); assert.equal(wrong.body.code, 'CODIGO_2FA_ERRADO');
  db.prepare('UPDATE user_2fa SET fail_count = 0, fail_first_at = NULL WHERE user_id = 6').run();
});

test('código de recuperação: vale uma vez só e fica na auditoria', () => {
  const c = globalThis.anaCodes[0];
  assert.equal(tf.loginSecondFactor(ana.user, { code: c.toLowerCase().replace('-', ' ') }).method, 'recovery');
  assert.equal(tf.status(ana).recovery_left, 9);
  const again = tf.loginSecondFactor(ana.user, { code: c });
  assert.equal(again.ok, false, 'usado não vale de novo');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'seguranca.2fa_recuperacao_usada' AND entity_id = '6'").get());
  db.prepare('UPDATE user_2fa SET fail_count = 0, fail_first_at = NULL WHERE user_id = 6').run();
});

test('limite de tentativas: 5 erros bloqueiam por 15 min (até o código certo)', () => {
  const good = refTotp(anaKey, Date.now() + 60000);
  const bad = good === '000001' ? '000002' : '000001';
  for (let i = 0; i < 4; i++) assert.equal(tf.loginSecondFactor(ana.user, { code: bad }).status, 401);
  const fifth = tf.loginSecondFactor(ana.user, { code: bad });
  assert.equal(fifth.status, 429); assert.equal(fifth.body.code, '2FA_BLOQUEADO');
  assert.equal(tf.loginSecondFactor(ana.user, { code: good }).status, 429, 'bloqueado mesmo com o código certo');
  assert.equal(tf.loginSecondFactor(ana.user, { code: globalThis.anaCodes[1] }).status, 429, 'e com código de recuperação');
  assert.equal(tf.teamStatus(1).find((x) => x.id === 6).locked, true);
  db.prepare('UPDATE user_2fa SET locked_until = ? WHERE user_id = 6').run(Math.floor(Date.now() / 1000) - 1); // passou o tempo
  assert.equal(tf.loginSecondFactor(ana.user, { code: globalThis.anaCodes[1] }).ok, true, 'depois do bloqueio volta a aceitar');
});

test('novos códigos e desligar exigem senha + código; desligar volta ao login de sempre', () => {
  assert.throws(() => tf.regenerateCodes(ana, { password: 'errada', code: '123456' }), { code: 'SENHA_ERRADA' });
  db.prepare('UPDATE user_2fa SET fail_count = 0, fail_first_at = NULL WHERE user_id = 6').run();
  const r = tf.regenerateCodes(ana, { password: PASS[6], code: globalThis.anaCodes[2] });
  assert.equal(r.recovery_codes.length, 10);
  assert.equal(tf.status(ana).recovery_left, 10);
  assert.equal(tf.loginSecondFactor(ana.user, { code: globalThis.anaCodes[3] }).ok, false, 'códigos antigos deixaram de valer');
  db.prepare('UPDATE user_2fa SET fail_count = 0, fail_first_at = NULL WHERE user_id = 6').run();
  assert.throws(() => tf.disable(ana, { password: PASS[6] }), { code: 'CODIGO_2FA_OBRIGATORIO' });
  tf.disable(ana, { password: PASS[6], code: r.recovery_codes[0] });
  assert.equal(tf.isEnabled(6), false);
  assert.deepEqual(tf.loginSecondFactor(ana.user, {}), { ok: true });
  assert.equal(db.prepare('SELECT secret_enc FROM user_2fa WHERE user_id = 6').get().secret_enc, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM user_2fa_recovery WHERE user_id = 6').get().n, 20, 'códigos ficam guardados (revogados), nada apagado');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'seguranca.2fa_desligada' AND entity_id = '6'").get());
});

test('administrador zera a 2FA de outra pessoa: precisa da própria senha e confirmação; fica na auditoria', async () => {
  const s = tf.startEnrollment(ana, PASS[6]); const key = tf.base32Decode(s.secret);
  tf.confirmEnrollment(ana, refTotp(key, Date.now()));
  assert.equal(tf.isEnabled(6), true);
  assert.throws(() => tf.adminReset(1, gestor, 6, { password: 'x', confirm: true }), { code: 'SEM_PERMISSAO' }, 'só administrador');
  assert.throws(() => tf.adminReset(1, admin, 6, { password: PASS[1] }), { code: 'CONFIRMACAO_OBRIGATORIA' });
  assert.throws(() => tf.adminReset(1, admin, 6, { password: 'errada', confirm: true }), { code: 'SENHA_ERRADA' });
  assert.throws(() => tf.adminReset(2, outra, 6, { password: 'errada', confirm: true }), { code: 'SENHA_ERRADA' });
  assert.throws(() => tf.adminReset(2, outra, 6, { password: 'x', confirm: true }), { code: 'NAO_ENCONTRADO' }, 'admin de outra empresa não alcança');
  assert.throws(() => tf.adminReset(1, admin, 1, { password: PASS[1], confirm: true }), { code: 'USE_SEU_PERFIL' });
  // pela rota
  const res = await call(1, '/api/compliance/equipe/6/zerar-2fa', { method: 'POST', body: { password: PASS[1], confirm: true, reason: 'perdeu o celular' } });
  assert.equal(res.status, 200);
  assert.equal(tf.isEnabled(6), false);
  const a = db.prepare("SELECT * FROM audit_log WHERE action = 'seguranca.2fa_zerada_pelo_admin' AND entity_id = '6'").get();
  assert.ok(a); assert.equal(a.actor_id, '1'); assert.match(a.detail, /perdeu o celular/);
  assert.ok(!/password|senha/i.test(a.detail.replace('perdeu o celular', '')), 'senha nunca vai para a auditoria');
});

test('regra "exigir 2FA": padrão "admins"; admin sem 2FA não abre sessão sem configurar (ou adiar)', () => {
  assert.throws(() => tf.setPolicy(1, gestor, 'todos'), { code: 'SEM_PERMISSAO' });
  tf.setPolicy(1, admin, 'admins');
  assert.equal(tf.setupRequired(admin.user), true);
  assert.equal(tf.setupRequired(atendente.user), false);
  const r = tf.loginSecondFactor(admin.user, {});
  assert.equal(r.ok, false, 'sem sessão');
  assert.equal(r.status, 403);
  assert.equal(r.body.need_2fa_setup, true);
  assert.equal(r.body.code, '2FA_CONFIGURAR');
  assert.equal(r.body.adiar.restantes, tf.GRACE_MAX);
  assert.deepEqual(tf.loginSecondFactor(atendente.user, {}), { ok: true }, 'atendente sem 2FA entra como sempre');
  tf.setPolicy(1, admin, 'todos');
  assert.equal(tf.setupRequired(atendente.user), true);
  assert.equal(tf.status(atendente).setup_required, true);
  tf.setPolicy(1, admin, '');
  assert.equal(tf.setupRequired(atendente.user), false);
  assert.equal(tf.getPolicy(1), '', 'quem escolheu "Não exigir" explicitamente mantém');
  assert.equal(tf.setupRequired(admin.user), false);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'seguranca.2fa_regra'").get());
  tf.setPolicy(1, admin, 'admins');
});

test('082: migração grava "admins" só onde a empresa não escolheu; empresa nova sem registro também é "admins"', () => {
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '082_2fa_admins_obrigatoria'").get());
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'seguranca.2fa_regra' AND actor_type = 'system' AND detail LIKE '%082%'").get(), 'mudança da migração auditada');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (9, 'Nova', 'nova', 0)").run();
  assert.equal(tf.getPolicy(9), 'admins');
  db.prepare("INSERT INTO company_settings (company_id, key, value) VALUES (9, 'seguranca_2fa_exigir', 'todos')").run();
  assert.equal(tf.getPolicy(9), 'todos');
});

test('2FA obrigatória no login: QR/segredo → confirmar → códigos de recuperação → sessão; adiamento limitado e auditado', () => {
  const PW = 'chefe-senha';
  db.prepare('INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (7, ?, ?, ?, ?, 1)').run('Chefe', 'chefe', bcrypt.hashSync(PW, 4), 'admin');
  const chefe = { id: 7, name: 'Chefe', username: 'chefe', role: 'admin', company_id: 1 };
  // adiar: no máximo GRACE_MAX vezes, contado e auditado
  for (let i = 1; i <= tf.GRACE_MAX; i++) {
    const a = tf.loginSecondFactor(chefe, { adiar: true });
    assert.equal(a.ok, true, `adiamento ${i}`);
    assert.equal(a.extra.adiar.restantes, tf.GRACE_MAX - i);
  }
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'seguranca.2fa_adiada' AND entity_id = '7'").pluck().get(), tf.GRACE_MAX);
  const esgotado = tf.loginSecondFactor(chefe, { adiar: true });
  assert.equal(esgotado.ok, false); assert.equal(esgotado.body.code, 'ADIAMENTO_ESGOTADO');
  assert.equal(tf.loginSecondFactor(chefe, {}).body.adiar.restantes, 0);
  // janela de dias: depois de GRACE_DAYS do 1º adiamento não sobra nenhum
  db.prepare('UPDATE user_2fa SET grace_used = 1, grace_first_at = ? WHERE user_id = 7').run(Math.floor(Date.now() / 1000) - (tf.GRACE_DAYS * 86400 + 60));
  assert.equal(tf.graceInfo(7).restantes, 0);
  assert.equal(tf.graceInfo(7).expirou, true);
  // configurar: senha errada não inicia; certa devolve segredo (sem sessão: ok=false, status 200)
  assert.equal(tf.loginSecondFactor(chefe, { setup: 'iniciar', password: 'errada' }).body.code, 'SENHA_ERRADA');
  const ini = tf.loginSecondFactor(chefe, { setup: 'iniciar', password: PW });
  assert.equal(ini.ok, false); assert.equal(ini.status, 200);
  assert.match(ini.body.setup.secret, /^[A-Z2-7]{32}$/);
  assert.match(ini.body.setup.uri, /^otpauth:/);
  const key = tf.base32Decode(ini.body.setup.secret);
  assert.equal(tf.loginSecondFactor(chefe, { setup_code: '000000' === refTotp(key, Date.now()) ? '111111' : '000000' }).ok, false, 'código errado não abre sessão');
  const ok = tf.loginSecondFactor(chefe, { setup_code: refTotp(key, Date.now()) });
  assert.equal(ok.ok, true);
  assert.equal(ok.extra.twofa_ligada, true);
  assert.equal(ok.extra.recovery_codes.length, 10);
  assert.equal(tf.isEnabled(7), true);
  assert.equal(tf.setupRequired(chefe), false);
  // dali em diante: login normal com código
  assert.equal(tf.loginSecondFactor(chefe, {}).body.need_2fa, true);
  // "Entrar com outra conta" não configura nem adia (manda para a tela de login)
  const other = { id: 8, name: 'Outro', username: 'outro', role: 'admin', company_id: 1 };
  db.prepare('INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (8, ?, ?, ?, ?, 1)').run('Outro', 'outro', bcrypt.hashSync('x', 4), 'admin');
  const add = tf.loginSecondFactor(other, { adiar: true }, { context: 'add' });
  assert.equal(add.ok, false); assert.match(add.body.error, /tela de login/);
});

test('válvula de emergência ZAPDESK_2FA_EMERGENCIA_OFF=1: suspende a exigência (com auditoria), não desliga a 2FA de quem tem', () => {
  const other = { id: 8, name: 'Outro', username: 'outro', role: 'admin', company_id: 1 };
  process.env.ZAPDESK_2FA_EMERGENCIA_OFF = '1';
  try {
    assert.equal(tf.emergencyOff(), true);
    assert.deepEqual(tf.loginSecondFactor(other, {}), { ok: true });
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'seguranca.2fa_exigencia_suspensa' AND entity_id = '8'").get());
    const chefe = { id: 7, role: 'admin', company_id: 1 };
    assert.equal(tf.loginSecondFactor(chefe, {}).body.need_2fa, true, 'quem tem 2FA continua precisando do código');
  } finally { delete process.env.ZAPDESK_2FA_EMERGENCIA_OFF; }
  assert.equal(tf.loginSecondFactor(other, {}).ok, false, 'sem a variável, volta a exigir');
  db.prepare('UPDATE users SET active = 0 WHERE id IN (7, 8)').run(); // não entram nas contagens dos testes seguintes
});

// ------------------------------------------------------------------ RISCOS
test('nível do risco: probabilidade × impacto (baixo 1–4, médio 5–9, alto 10–19, crítico 20–25)', () => {
  assert.deepEqual(cp.riskLevel(1, 1), { score: 1, level: 'baixo', label: 'Baixo' });
  assert.equal(cp.riskLevel(2, 2).level, 'baixo');
  assert.equal(cp.riskLevel(1, 5).level, 'medio');
  assert.equal(cp.riskLevel(3, 3).level, 'medio');
  assert.equal(cp.riskLevel(2, 5).level, 'alto');
  assert.equal(cp.riskLevel(4, 4).level, 'alto');
  assert.equal(cp.riskLevel(4, 5).level, 'critico');
  assert.equal(cp.riskLevel(5, 5).score, 25);
  assert.equal(cp.riskLevel(0, 3), null);
  assert.equal(cp.riskLevel(6, 1), null);
  assert.equal(cp.riskLevel(2.5, 2), null);
  // todas as 25 células têm nível
  const levels = new Set(); for (let p = 1; p <= 5; p++) for (let i = 1; i <= 5; i++) levels.add(cp.riskLevel(p, i).level);
  assert.deepEqual([...levels].sort(), ['alto', 'baixo', 'critico', 'medio']);
  assert.equal(cp.addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(cp.addMonths('2026-12-16', -60), '2021-12-16');
});

let riskId;
test('riscos: só quem gerencia cria; histórico, revisão, tarefa e mapa de calor', () => {
  assert.throws(() => cp.createRisk(1, leitor, { title: 'X', category: 'frota', probability: 3, impact: 3 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => cp.createRisk(1, gestor, { title: 'X', category: 'nada', probability: 3, impact: 3 }), { code: 'CATEGORIA_INVALIDA' });
  assert.throws(() => cp.createRisk(1, gestor, { title: 'X', category: 'frota', probability: 6, impact: 3 }), { code: 'ESCALA_INVALIDA' });
  const r = cp.createRisk(1, gestor, { title: 'Carro não devolvido', category: 'frota', probability: 4, impact: 5, owner_id: 3, controls: 'Rastreador', review_months: 6 });
  riskId = r.id;
  assert.equal(r.level, 'critico'); assert.equal(r.score, 20); assert.equal(r.code, `R-${String(r.id).padStart(3, '0')}`);
  assert.equal(r.next_review, cp.addMonths(cp.today(), 6));
  assert.equal(r.history[0].action, 'criado');
  const u = cp.updateRisk(1, gestor, r.id, { probability: 2, status: 'em_tratamento', note: 'rastreador instalado' });
  assert.equal(u.level, 'alto'); assert.equal(u.status, 'em_tratamento');
  assert.deepEqual(u.history[0].detail.nivel, { de: 'critico', para: 'alto' });
  // revisão vencida → alerta; revisar empurra a próxima
  db.prepare("UPDATE compliance_risks SET next_review = '2020-01-01' WHERE id = ?").run(r.id);
  assert.equal(cp.riskDetail(1, leitor, r.id).review_overdue, true);
  assert.equal(cp.companySummary(1).revisoes_vencidas, 1);
  const rv = cp.reviewRisk(1, gestor, r.id, { note: 'ok', impact: 4 });
  assert.equal(rv.review_overdue, false); assert.equal(rv.score, 8); assert.equal(rv.level, 'medio');
  assert.equal(rv.next_review, cp.addMonths(cp.today(), 6));
  assert.equal(rv.last_reviewed_by, 3);
  // tarefa de mitigação (src/tarefas.js)
  const t = cp.createRiskTask(1, gestor, r.id, {});
  assert.ok(t.task?.id); assert.equal(t.task.status, 'aberta');
  assert.equal(db.prepare('SELECT link_ref FROM tasks WHERE id = ?').get(t.task.id).link_ref, `Risco ${t.code}`);
  assert.throws(() => cp.createRiskTask(1, gestor, r.id, {}), { code: 'TAREFA_EXISTE' });
  // mapa de calor 5×5
  const h = cp.heatmap(1, leitor);
  assert.equal(h.cells.length, 5); assert.equal(h.cells[1][3], 1, 'P2 × I4');
  assert.equal(h.levels[4][4], 'critico'); assert.equal(h.levels[0][0], 'baixo');
  assert.equal(cp.listRisks(1, leitor, { level: 'medio' }).length, 1);
});

test('sugestões: rascunhos genéricos sem avaliação, fora da matriz até alguém aceitar; não repete', () => {
  assert.throws(() => cp.loadSuggestions(1, leitor), { code: 'SEM_PERMISSAO' });
  const n0 = db.prepare('SELECT COUNT(*) AS n FROM compliance_risks').get().n;
  const s = cp.loadSuggestions(1, gestor);
  assert.equal(s.created, cp.SUGGESTIONS.length);
  assert.equal(cp.loadSuggestions(1, gestor).created, 0, 'não duplica');
  const list = cp.listRisks(1, leitor, { status: 'sugestoes' });
  assert.equal(list.length, cp.SUGGESTIONS.length);
  assert.ok(list.every((r) => r.suggestion && r.probability == null && r.impact == null && r.level == null && r.origin === 'sugestao'));
  assert.equal(cp.listRisks(1, leitor).length, 1, 'fora da lista de ativos');
  assert.equal(cp.heatmap(1, leitor).cells.flat().reduce((a, b) => a + b, 0), 1, 'fora do mapa');
  assert.equal(cp.companySummary(1).sugestoes_pendentes, cp.SUGGESTIONS.length);
  // aceitar exige avaliação
  assert.throws(() => cp.updateRisk(1, gestor, list[0].id, { status: 'aberto' }), { code: 'AVALIACAO_OBRIGATORIA' });
  const ok = cp.updateRisk(1, gestor, list[0].id, { status: 'aberto', probability: 5, impact: 5 });
  assert.equal(ok.level, 'critico'); assert.equal(ok.history[0].action, 'sugestao_aceita');
  const d = cp.discardRisk(1, gestor, list[1].id, { reason: 'não se aplica' });
  assert.equal(d.status, 'descartado');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM compliance_risks').get().n, n0 + cp.SUGGESTIONS.length, 'nada apagado');
  assert.equal(cp.companySummary(1).riscos_criticos, 1);
});

// ------------------------------------------------------------------ RETENÇÃO
test('retenção: começa vazia; salvar exige gerenciar; referência só como texto "confirmar"', () => {
  const p = cp.listPolicies(1, leitor);
  assert.equal(p.list.length, 9);
  assert.ok(p.list.every((x) => x.months == null && !x.legal_basis), 'nenhum prazo pré-preenchido');
  assert.match(p.list.find((x) => x.category === 'financeiro').reference, /confirmar/i);
  assert.equal(p.list.find((x) => x.category === 'rh').reference, null, 'prazos incertos ficam em branco');
  assert.throws(() => cp.savePolicy(1, leitor, 'logs', { anos: 1 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => cp.savePolicy(1, gestor, 'xyz', { anos: 1 }), { code: 'CATEGORIA_INVALIDA' });
  assert.throws(() => cp.savePolicy(1, gestor, 'logs', { meses: 12 }), { code: 'PRAZO_INVALIDO' });
  assert.throws(() => cp.savePolicy(1, gestor, 'logs', { anos: 1, action: 'apagar' }), { code: 'ACAO_INVALIDA' });
  const s = cp.savePolicy(1, gestor, 'logs', { anos: 1, meses: 6, legal_basis: 'A definir com o jurídico', action: 'revisar' });
  assert.equal(s.months, 18); assert.equal(s.years_part, 1); assert.equal(s.months_part, 6);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'compliance.retencao_salva'").get());
});

test('relatório de retenção: CONTA o que passou do prazo e NÃO apaga, anonimiza nem altera nada', () => {
  const old = Math.floor(Date.now() / 1000) - 3 * 365 * 86400;
  db.prepare('INSERT INTO audit_log (company_id, actor_type, action, at) VALUES (1, ?, ?, ?)').run('system', 'teste.antigo', old);
  db.prepare('INSERT INTO audit_log (company_id, actor_type, action, at) VALUES (1, ?, ?, ?)').run('system', 'teste.antigo2', old);
  db.prepare('INSERT INTO audit_log (company_id, actor_type, action, at) VALUES (2, ?, ?, ?)').run('system', 'outra.empresa', old);
  db.prepare("INSERT INTO login_events (user_id, username, ip, ok, at) VALUES (1, 'u1', '1.1.1.1', 1, ?)").run(old);
  db.prepare("INSERT INTO chats (id, phone, name, status, last_at) VALUES ('5511999990000@s.whatsapp.net', '5511999990000', 'Antigo', 'fechada', ?)").run(old);
  db.prepare("INSERT INTO customers (company_id, type, name, created_at, updated_at) VALUES (1, 'pf', 'Cliente Antigo', ?, ?)").run(old, old);
  db.prepare("INSERT INTO customers (company_id, type, name, created_at, updated_at) VALUES (2, 'pf', 'Cliente Outra', ?, ?)").run(old, old);
  cp.savePolicy(1, gestor, 'conversas', { anos: 2 });
  cp.savePolicy(1, gestor, 'clientes', { anos: 2, action: 'anonimizar' });
  const tables = ['audit_log', 'login_events', 'chats', 'customers', 'messages', 'compliance_risks'];
  const before = Object.fromEntries(tables.map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n]));
  const anonBefore = db.prepare('SELECT COUNT(*) AS n FROM customers WHERE anonymized_at IS NOT NULL').get().n;
  const r = cp.retentionReport(1, leitor);
  const logs = r.list.find((x) => x.category === 'logs');
  assert.equal(logs.sources.find((s) => s.label === 'Registros de auditoria').count, 2, 'só desta empresa');
  assert.equal(logs.sources.find((s) => s.label === 'Registros de login').count, 1);
  assert.ok(logs.cutoff);
  assert.equal(r.list.find((x) => x.category === 'conversas').total, 1);
  const cli = r.list.find((x) => x.category === 'clientes');
  assert.equal(cli.total, 1); assert.equal(cli.sources[0].items[0].label, 'Cliente Antigo');
  assert.equal(r.list.find((x) => x.category === 'rh').total, null, 'sem prazo = não calcula');
  assert.match(r.note, /nada foi apagado/);
  const afterCounts = Object.fromEntries(tables.map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n]));
  afterCounts.audit_log -= 1; // o próprio relatório registra 1 linha na auditoria
  assert.deepEqual(afterCounts, before, 'nenhuma linha apagada');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM customers WHERE anonymized_at IS NOT NULL').get().n, anonBefore, 'ninguém anonimizado');
  assert.equal(db.prepare("SELECT name FROM customers WHERE name = 'Cliente Antigo'").get().name, 'Cliente Antigo');
  // outra empresa: só vê os próprios (e não vê conversas/logins da instalação)
  cp.savePolicy(2, outra, 'logs', { anos: 1 });
  const r2 = cp.retentionReport(2, outra, { category: 'logs' });
  assert.equal(r2.list[0].total, 1);
});

// ------------------------------------------------------------------ INCIDENTES
test('incidentes: registro com comunicação à ANPD só anotada (nada enviado); histórico; sem apagar', () => {
  assert.throws(() => cp.createIncident(1, leitor, { title: 'x', detected_at: cp.today() }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => cp.createIncident(1, gestor, { title: 'x' }), { code: 'DATA_OBRIGATORIA' });
  assert.throws(() => cp.createIncident(1, gestor, { title: 'x', detected_at: '2999-01-01' }), { code: 'DATA_FUTURA' });
  assert.throws(() => cp.createIncident(1, gestor, { title: 'x', detected_at: cp.today(), anpd: 'sim' }), { code: 'DATA_OBRIGATORIA' });
  const i = cp.createIncident(1, gestor, { title: 'Celular perdido com WhatsApp', detected_at: cp.today(), data_affected: 'conversas', subjects_count: 30, severity: 'alta', measures: 'Sessão encerrada' });
  assert.equal(i.code, 'INC-0001'); assert.equal(i.anpd, 'a_avaliar'); assert.equal(i.status, 'aberto');
  const u = cp.updateIncident(1, gestor, i.id, { anpd: 'sim', anpd_date: cp.today(), status: 'encerrado' });
  assert.equal(u.anpd_label, 'Sim'); assert.ok(u.closed_at); assert.equal(u.history[0].action, 'alterado');
  assert.equal(cp.listIncidents(1, leitor).length, 0, 'encerrado sai da lista de abertos');
  assert.equal(cp.listIncidents(1, leitor, { status: 'encerrado' }).length, 1);
  const i2 = cp.createIncident(2, outra, { title: 'Outro', detected_at: cp.today() });
  assert.equal(i2.code, 'INC-0001', 'numeração por empresa');
});

// ------------------------------------------------------------------ PERMISSÕES / ISOLAMENTO / ROTAS
test('permissões: compliance.* só de pessoas; Lion bloqueado; atendente sem acesso', () => {
  assert.ok(perms.PERMISSIONS['compliance.ver'] && perms.PERMISSIONS['compliance.gerenciar']);
  assert.ok(perms.HUMAN_ONLY.has('compliance.ver') && perms.HUMAN_ONLY.has('compliance.gerenciar'));
  assert.equal(perms.can(lion, 'compliance.ver'), false);
  for (const fn of [() => cp.listRisks(1, lion), () => cp.meta(1, lion), () => cp.retentionReport(1, lion), () => cp.listIncidents(1, lion), () => cp.teamSecurity(1, lion), () => tf.status(lion)]) {
    assert.throws(fn, { code: 'SEM_PERMISSAO' });
  }
  assert.throws(() => cp.listRisks(1, atendente), { code: 'SEM_PERMISSAO' });
  assert.throws(() => cp.teamSecurity(1, atendente), { code: 'SEM_PERMISSAO' });
  assert.equal(cp.meta(1, leitor).can_manage, false);
  assert.equal(cp.meta(1, admin).can_manage, true);
});

test('isolamento: outra empresa não vê nem altera riscos/incidentes/equipe desta', () => {
  assert.throws(() => cp.riskDetail(2, outra, riskId), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => cp.updateRisk(2, outra, riskId, { probability: 1 }), { code: 'NAO_ENCONTRADO' });
  assert.equal(cp.listRisks(2, outra, { status: 'todos' }).length, 0);
  assert.equal(cp.listIncidents(2, outra).length, 1);
  assert.throws(() => cp.createRisk(2, outra, { title: 'x', category: 'frota', probability: 1, impact: 1, owner_id: 3 }), { code: 'RESPONSAVEL_INVALIDO' });
  assert.deepEqual(cp.teamSecurity(2, outra).list.map((x) => x.id), [5]);
});

test('Painel: KPI de riscos críticos/altos, revisões vencidas e % da equipe com 2FA', () => {
  const s = cp.companySummary(1);
  assert.equal(s.equipe_total, 5); assert.equal(s.equipe_2fa, 0); assert.equal(s.pct_2fa, 0);
  assert.equal(s.politicas_total, 9); assert.ok(s.politicas_definidas >= 3);
  const d = dash.dashboard(1);
  assert.ok(d.operacao.compliance, 'cartão no painel');
  assert.equal(d.operacao.compliance.riscos_criticos, s.riscos_criticos);
});

test('rotas: permissões, 2FA do próprio perfil sem permissão especial, nada de segredo na lista da equipe', async () => {
  assert.equal((await call(4, '/api/compliance/meta')).status, 403);
  assert.equal((await call(2, '/api/compliance/meta')).status, 200);
  assert.equal((await call(2, '/api/compliance/riscos', { method: 'POST', body: { title: 'x', category: 'frota', probability: 1, impact: 1 } })).status, 403);
  const c = await call(3, '/api/compliance/riscos', { method: 'POST', body: { title: 'Via rota', category: 'lgpd', probability: 3, impact: 4 } });
  assert.equal(c.status, 200); assert.equal((await c.json()).level, 'alto');
  assert.equal((await (await call(2, '/api/compliance/riscos/mapa')).json()).cells.length, 5);
  assert.equal((await call(3, '/api/compliance/retencao/anexos', { method: 'PUT', body: { anos: 3, action: 'arquivar' } })).status, 200);
  const rep = await (await call(2, '/api/compliance/retencao/relatorio?category=anexos')).json();
  assert.equal(rep.list[0].category, 'anexos'); assert.equal(rep.list[0].total, 0);
  assert.equal((await call(3, '/api/compliance/incidentes', { method: 'POST', body: { title: 'Rota', detected_at: cp.today() } })).status, 200);
  // atendente (sem permissão nenhuma) usa a 2FA dele: status e iniciar (com QR code)
  const st = await (await call(4, '/api/compliance/2fa')).json();
  assert.equal(st.enabled, false);
  const ini = await call(4, '/api/compliance/2fa/iniciar', { method: 'POST', body: { password: PASS[4] } });
  assert.equal(ini.status, 200);
  const ij = await ini.json();
  assert.match(ij.qr || '', /^data:image\/png;base64,/); assert.match(ij.uri, /^otpauth:/);
  const conf = await call(4, '/api/compliance/2fa/confirmar', { method: 'POST', body: { code: refTotp(tf.base32Decode(ij.secret), Date.now()) } });
  assert.equal(conf.status, 200);
  assert.equal((await conf.json()).recovery_codes.length, 10);
  // lista da equipe: só o admin/compliance; sem segredo
  const eq = await call(1, '/api/compliance/equipe');
  const ej = await eq.json();
  assert.equal(ej.list.find((x) => x.id === 4).enabled, true);
  assert.ok(!JSON.stringify(ej).match(/secret|pending|code_hash|salt/), 'sem segredos');
  assert.equal((await call(4, '/api/compliance/equipe')).status, 403);
  assert.equal((await call(3, '/api/compliance/equipe/4/zerar-2fa', { method: 'POST', body: { password: 'x', confirm: true } })).status, 403);
  assert.equal((await call(3, '/api/compliance/equipe/regra-2fa', { method: 'PUT', body: { policy: 'todos' } })).status, 403);
  assert.equal(cp.companySummary(1).equipe_2fa, 1); assert.equal(cp.companySummary(1).pct_2fa, 20);
});
