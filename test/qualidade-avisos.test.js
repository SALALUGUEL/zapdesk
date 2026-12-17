// Qualidade e treinamento (M21) — aviso ativo e certificado dos treinamentos internos.
// Aviso: desligado por padrão, só quem gerencia liga, não duplica (registro do que já foi avisado), horário comercial
// de Cuiabá, não envia (nem finge) sem canal configurado, mensagem sem dados sensíveis, resumo diário para gestores.
// Certificado: só para treinamento concluído, só a própria pessoa ou quem gerencia, código de verificação (hash).
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-qualidade-avisos-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, q, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const pessoa = U(2);
const gestor = U(3, 'agent', 1, '["qualidade.gerenciar"]');
const leitor = U(4, 'agent', 1, '["qualidade.ver"]');
const outra = U(5, 'admin', 2);
const colega = U(6);
const lion = { type: 'lion' };
const day = (n) => { const d = new Date(Date.now() - 4 * 3600 * 1000); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const sent = { push: [], wa: [], mail: [] };
const fakeWa = (connected = true) => ({ connected: () => connected, check: async (p) => `${p}@s.whatsapp.net`, optedOut: () => false, send: async (jid, text) => { sent.wa.push({ jid, text }); } });
const fakePush = { push: async (ids, payload) => { sent.push.push({ ids, payload }); }, pushReady: () => true };
const reset = () => { sent.push = []; sent.wa = []; sent.mail = []; };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  q = await import('../src/qualidade.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid, role, perms] of [[1, 1, 'admin', '[]'], [2, 1, 'agent', '[]'], [3, 1, 'agent', '["qualidade.gerenciar"]'], [4, 1, 'agent', '["qualidade.ver"]'], [5, 2, 'admin', '[]'], [6, 1, 'agent', '[]']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, cid);
    db.prepare('UPDATE users SET name = ?, role = ?, company_id = ?, permissions = ? WHERE id = ?').run(`U${id}`, role, cid, perms, id);
  }
  const t = Math.floor(Date.now() / 1000);
  const ent = db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'Empresa Teste Ltda', '11222333000181', 0, 1, ?, ?)").run(t, t).lastInsertRowid;
  db.prepare("INSERT INTO hr_employees (company_id, name, role_title, entity_id, admission_date, status, phone, email, user_id, created_at, updated_at) VALUES (1, 'Pessoa Dois da Silva', 'Atendente', ?, ?, 'ativo', '65999990002', 'pessoa2@exemplo.invalid', 2, ?, ?)")
    .run(ent, day(-400), t, t);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: pessoa.user, 3: gestor.user, 4: leitor.user, 5: outra.user, 6: colega.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/qualidade', q.qualidadeRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { q?._setNoticeChannels(null); server?.close(); });

const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { /* html */ }
  return { status: r.status, data, text, headers: r.headers };
};
const deny = (fn) => assert.throws(fn, (e) => e.status === 403);

test('Aviso ativo: migração 066 (tabelas, carga horária) e horário comercial de Cuiabá', () => {
  for (const t of ['qa_notices', 'qa_certificates']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t), t);
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '066_qualidade_avisos'").get());
  for (const t of ['qa_materials', 'qa_tracks']) assert.ok(db.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === 'hours'), t);
  // 2026-12-16 é quarta-feira. 14:00 UTC = 10:00 em Cuiabá; 23:30 UTC = 19:30; domingo 14:00 UTC = 10:00 de domingo
  assert.equal(q.isBusinessHours(Date.parse('2026-12-16T14:00:00Z')), true);
  assert.equal(q.isBusinessHours(Date.parse('2026-12-16T11:30:00Z')), false); // 7:30
  assert.equal(q.isBusinessHours(Date.parse('2026-12-16T23:30:00Z')), false);
  assert.equal(q.isBusinessHours(Date.parse('2026-12-20T14:00:00Z')), false);
});

test('Aviso ativo: DESLIGADO por padrão — nada é avisado; fora do horário não roda', async () => {
  q._setNoticeChannels({ ...fakePush, whatsapp: () => fakeWa(), mailReady: () => true, mail: async (m) => { sent.mail.push(m); } }, { delayMs: 0 });
  q.createExternal(1, gestor, { user_id: 2, title: 'Direção defensiva', done_at: day(-300), expires_at: day(5) });
  assert.deepEqual(q.noticeSettings(1), { enabled: false, resumo: true, whatsapp: false, email: false });
  reset();
  assert.deepEqual(await q.runQualityNotices({ cid: 1, force: true }), { skipped: 'desligado' });
  await q.runQualityNotices({ force: true }); // todas as empresas: nenhuma ligou
  assert.equal(db.prepare('SELECT COUNT(*) FROM qa_notices').pluck().get(), 0);
  assert.equal(sent.push.length + sent.wa.length + sent.mail.length, 0);
  assert.deepEqual(await q.runQualityNotices({ cid: 1, t: Date.parse('2026-12-20T14:00:00Z') }), { skipped: 'horario' });
});

test('Aviso ativo: só quem gerencia liga (atendente, leitor e Lion não); fica na auditoria', async () => {
  deny(() => q.saveNoticeSettings(1, pessoa, { enabled: true }));
  deny(() => q.saveNoticeSettings(1, leitor, { enabled: true }));
  assert.throws(() => q.saveNoticeSettings(1, lion, { enabled: true }), (e) => e.status === 403);
  assert.equal((await call('PUT', '/api/qualidade/avisos', 2, { enabled: true })).status, 403);
  const r = await call('PUT', '/api/qualidade/avisos', 3, { enabled: true });
  assert.equal(r.status, 200);
  assert.equal(r.data.settings.enabled, true);
  assert.equal(r.data.settings.whatsapp, false); // WhatsApp e e-mail continuam desligados
  assert.equal(r.data.settings.email, false);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'qualidade.avisos_ajustados'").get());
  assert.equal(q.noticeSettings(2).enabled, false); // outra empresa não muda
});

test('Aviso ativo: avisa uma vez (notificação interna + Web Push), não duplica e não manda WhatsApp/e-mail desligados', async () => {
  reset();
  const r1 = await q.runQualityNotices({ cid: 1, force: true });
  assert.ok(r1.app >= 1);
  const mine = db.prepare("SELECT * FROM qa_notices WHERE user_id = 2 AND kind = 'treinamento_vence_7'").all();
  assert.equal(mine.length, 1);
  assert.equal(mine[0].channel, 'app');
  assert.equal(mine[0].status, 'registrado');
  assert.equal(mine[0].pushed, 1);
  assert.match(mine[0].body, /Direção defensiva/);
  assert.ok(sent.push.some((p) => p.ids[0] === 2 && /Direção defensiva/.test(p.payload.body)));
  assert.equal(sent.wa.length, 0);
  assert.equal(sent.mail.length, 0);
  // resumo diário para quem gerencia (admin e gestor), só com contadores
  const resumo = db.prepare("SELECT user_id, body FROM qa_notices WHERE kind = 'resumo_diario' ORDER BY user_id").all();
  assert.deepEqual(resumo.map((x) => x.user_id), [1, 3]);
  assert.doesNotMatch(resumo[0].body, /Direção defensiva/);
  // segunda rodada: nada novo
  const before = db.prepare('SELECT COUNT(*) FROM qa_notices').pluck().get();
  reset();
  const r2 = await q.runQualityNotices({ cid: 1, force: true });
  assert.equal(r2.app, 0);
  assert.equal(db.prepare('SELECT COUNT(*) FROM qa_notices').pluck().get(), before);
  assert.equal(sent.push.length, 0);
  // a pessoa vê os próprios avisos; outra pessoa não vê os dela
  assert.ok(q.myNotices(1, pessoa).some((n) => n.kind === 'treinamento_vence_7'));
  assert.equal(q.myNotices(1, colega).length, 0);
  // renovou (validade nova): é outro caso, avisa de novo na janela certa
  const ext = db.prepare("SELECT id FROM qa_external WHERE title = 'Direção defensiva'").pluck().get();
  q.updateExternal(1, gestor, ext, { expires_at: day(20) });
  await q.runQualityNotices({ cid: 1, force: true });
  assert.equal(db.prepare("SELECT COUNT(*) FROM qa_notices WHERE user_id = 2 AND kind = 'treinamento_vence_30'").pluck().get(), 1);
});

test('Aviso ativo: WhatsApp e e-mail ligados NÃO enviam sem canal configurado (nada gravado como enviado)', async () => {
  q.saveNoticeSettings(1, gestor, { whatsapp: true, email: true });
  q._setNoticeChannels({ ...fakePush, whatsapp: () => null, mailReady: () => false, mail: async (m) => { sent.mail.push(m); } }, { delayMs: 0 });
  q.createExternal(1, gestor, { user_id: 2, title: 'Primeiros socorros', done_at: day(-300), expires_at: day(0) });
  reset();
  const r = await q.runQualityNotices({ cid: 1, force: true });
  assert.ok(r.sem_canal.whatsapp >= 1 && r.sem_canal.email >= 1);
  assert.equal(r.whatsapp, 0);
  assert.equal(r.email, 0);
  assert.equal(sent.wa.length + sent.mail.length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM qa_notices WHERE channel IN ('whatsapp','email')").pluck().get(), 0);
  // WhatsApp configurado mas desconectado: também não envia
  q._setNoticeChannels({ ...fakePush, whatsapp: () => fakeWa(false), mailReady: () => false }, { delayMs: 0 });
  await q.runQualityNotices({ cid: 1, force: true });
  assert.equal(db.prepare("SELECT COUNT(*) FROM qa_notices WHERE channel = 'whatsapp'").pluck().get(), 0);
  // sem aparelho inscrito no Web Push: a notificação interna fica registrada, sem fingir que foi para o celular
  q._setNoticeChannels({ push: async () => { throw new Error('não devia chamar'); }, pushReady: () => false, whatsapp: () => null, mailReady: () => false }, { delayMs: 0 });
  q.createExternal(1, gestor, { user_id: 2, title: 'NR-35 interna', done_at: day(-300), expires_at: day(3) });
  await q.runQualityNotices({ cid: 1, force: true });
  const n = db.prepare("SELECT * FROM qa_notices WHERE channel = 'app' AND body LIKE '%NR-35 interna%'").get();
  assert.equal(n.status, 'registrado');
  assert.equal(n.pushed, 0);
});

test('Aviso ativo: com os canais configurados envia uma vez por WhatsApp e e-mail, sem dados sensíveis', async () => {
  q._setNoticeChannels({ ...fakePush, whatsapp: () => fakeWa(), mailReady: () => true, mail: async (m) => { sent.mail.push(m); } }, { delayMs: 0 });
  reset();
  const r = await q.runQualityNotices({ cid: 1, force: true });
  assert.ok(r.whatsapp >= 1 && r.email >= 1);
  assert.ok(sent.wa.every((m) => m.jid === '5565999990002@s.whatsapp.net'));
  assert.ok(sent.mail.every((m) => m.to === 'pessoa2@exemplo.invalid'));
  const all = [...sent.wa.map((m) => m.text), ...sent.mail.map((m) => m.text)].join('\n');
  assert.match(all, /Primeiros socorros/);
  assert.doesNotMatch(all, /Silva|Atendente|65999990002|pessoa2@/); // só o primeiro nome do usuário, sem cargo, telefone ou e-mail
  const waCount = db.prepare("SELECT COUNT(*) FROM qa_notices WHERE channel = 'whatsapp' AND status = 'enviado'").pluck().get();
  reset();
  await q.runQualityNotices({ cid: 1, force: true });
  assert.equal(sent.wa.length + sent.mail.length, 0); // não duplica
  assert.equal(db.prepare("SELECT COUNT(*) FROM qa_notices WHERE channel = 'whatsapp' AND status = 'enviado'").pluck().get(), waCount);
  q.saveNoticeSettings(1, gestor, { whatsapp: false, email: false });
});

test('Aviso ativo: trilha atrasada, POP pendente e NC atrasada (só o código e a data); painel do gestor', async () => {
  q._setNoticeChannels(fakePush, { delayMs: 0 });
  const m = q.createMaterial(1, gestor, { title: 'Boas-vindas', kind: 'texto', body: 'Conteúdo.' });
  const t = q.createTrack(1, gestor, { name: 'Integração', deadline_days: 5, items: [m.id] });
  db.prepare('UPDATE qa_tracks SET created_at = ? WHERE id = ?').run(Math.floor(Date.now() / 1000) - 30 * 86400, t.id);
  db.prepare("UPDATE hr_employees SET admission_date = ? WHERE user_id = 2").run(day(-400));
  q.createPop(1, gestor, { title: 'Abertura da loja', body: 'Passo a passo.' });
  q.createNc(1, gestor, { title: 'Cliente reclamou de atraso sigiloso', description: 'Detalhe sensível', origin: 'interna', severity: 'media', responsible_id: 6, due_date: day(-2) });
  await q.runQualityNotices({ cid: 1, force: true });
  assert.ok(db.prepare("SELECT 1 FROM qa_notices WHERE user_id = 2 AND kind = 'trilha_atrasada'").get());
  assert.ok(db.prepare("SELECT 1 FROM qa_notices WHERE user_id = 6 AND kind = 'pop_pendente'").get());
  const nc = db.prepare("SELECT body FROM qa_notices WHERE user_id = 6 AND kind = 'nc_atrasada'").pluck().get();
  assert.match(nc, /NC-\d{4}/);
  assert.doesNotMatch(nc, /sigiloso|sensível/);
  deny(() => q.noticeAdmin(1, leitor));
  const adm = await call('GET', '/api/qualidade/avisos', 3);
  assert.equal(adm.status, 200);
  assert.ok(adm.data.recent.length > 0);
  assert.equal(typeof adm.data.whatsapp_conectado, 'boolean');
  assert.equal((await call('POST', '/api/qualidade/avisos/rodar', 2, {})).status, 403);
});

test('Certificado: carga horária opcional; só para treinamento concluído', async () => {
  const m = q.createMaterial(1, gestor, { title: 'Atendimento ao cliente', kind: 'texto', body: 'Conteúdo.', hours: '1,5' });
  assert.equal(m.hours, 1.5);
  assert.throws(() => q.createMaterial(1, gestor, { title: 'Carga ruim', kind: 'texto', body: 'x', hours: 'abc' }), /Carga horária/);
  const semCarga = q.createMaterial(1, gestor, { title: 'Sem carga', kind: 'texto', body: 'x' });
  assert.equal(semCarga.hours, null);
  assert.equal(q.updateMaterial(1, gestor, m.id, { hours: 2 }).version, 1); // carga horária não gera versão nova
  assert.throws(() => q.issueCertificate(1, pessoa, 'material', m.id), (e) => e.status === 409 && /concluído/.test(e.message));
  q.completeMaterial(1, pessoa, m.id, { ack: true });
  const c = q.issueCertificate(1, pessoa, 'material', m.id);
  assert.equal(c.person_name, 'Pessoa Dois da Silva');
  assert.equal(c.title, 'Atendimento ao cliente');
  assert.equal(c.hours, 2);
  assert.match(c.version_label, /Versão 1/);
  assert.equal(c.entity_razao, 'Empresa Teste Ltda');
  assert.equal(c.entity_cnpj, '11.222.333/0001-81');
  assert.match(c.code, /^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
  // reemitir devolve o mesmo código
  assert.equal(q.issueCertificate(1, pessoa, 'material', m.id).code, c.code);
  assert.equal(q.issueCertificate(1, gestor, 'material', m.id, 2).code, c.code);
  // sem carga horária: campo vazio
  q.completeMaterial(1, pessoa, semCarga.id, { ack: true });
  assert.equal(q.issueCertificate(1, pessoa, 'material', semCarga.id).hours, null);
  // tentativa reprovada não dá certificado
  const quiz = q.createMaterial(1, gestor, { title: 'Com prova', kind: 'texto', body: 'x', min_score: 100, quiz: [{ q: 'P?', options: ['a', 'b'], answer: 0 }] });
  q.completeMaterial(1, pessoa, quiz.id, { ack: true, answers: [1] });
  assert.throws(() => q.issueCertificate(1, pessoa, 'material', quiz.id), (e) => e.status === 409);
});

test('Certificado: só a própria pessoa ou quem gerencia emite; outra empresa não acha; página imprimível', async () => {
  const m = db.prepare("SELECT id FROM qa_materials WHERE title = 'Atendimento ao cliente'").pluck().get();
  deny(() => q.issueCertificate(1, colega, 'material', m, 2));
  deny(() => q.issueCertificate(1, leitor, 'material', m, 2)); // "ver" não emite para os outros
  assert.throws(() => q.issueCertificate(1, lion, 'material', m), (e) => e.status === 403);
  assert.throws(() => q.issueCertificate(2, outra, 'material', m), (e) => e.status === 404);
  const page = await call('GET', `/api/qualidade/certificados/material/${m}`, 2);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(page.text, /CERTIFICADO/);
  assert.match(page.text, /Pessoa Dois da Silva/);
  assert.match(page.text, /2 hora\(s\)/);
  assert.match(page.text, /11\.222\.333\/0001-81/);
  assert.match(page.headers.get('content-security-policy'), /script-src 'nonce-/);
  assert.equal((await call('GET', `/api/qualidade/certificados/material/${m}?user_id=2`, 6)).status, 403);
  assert.equal((await call('GET', `/api/qualidade/certificados/material/${m}?user_id=2`, 3)).status, 200);
  assert.equal((await call('GET', `/api/qualidade/certificados/material/${m}`, 6)).status, 409); // colega não concluiu
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'qualidade.certificado_emitido'").get());
});

test('Certificado de trilha: só com a trilha completa', () => {
  const a = q.createMaterial(1, gestor, { title: 'Parte A', kind: 'texto', body: 'x' });
  const b = q.createMaterial(1, gestor, { title: 'Parte B', kind: 'texto', body: 'x' });
  const t = q.createTrack(1, gestor, { name: 'Trilha completa', hours: 4, items: [a.id, b.id] });
  q.completeMaterial(1, pessoa, a.id, { ack: true });
  assert.throws(() => q.issueCertificate(1, pessoa, 'trilha', t.id), (e) => e.status === 409 && /trilha completa/.test(e.message));
  q.completeMaterial(1, pessoa, b.id, { ack: true });
  const c = q.issueCertificate(1, pessoa, 'trilha', t.id);
  assert.equal(c.kind, 'trilha');
  assert.equal(c.hours, 4);
  assert.match(c.version_label, /Parte A \(v1\); Parte B \(v1\)/);
  // versão nova de um material: a trilha deixa de estar completa até rever
  q.updateMaterial(1, gestor, b.id, { body: 'conteúdo novo' });
  assert.throws(() => q.issueCertificate(1, pessoa, 'trilha', t.id), (e) => e.status === 409);
  assert.throws(() => q.issueCertificate(1, pessoa, 'curso', t.id), /inválido/);
});

test('Certificado: verificação do código (válido, inexistente, adulterado) e quem pode verificar', async () => {
  const m = db.prepare("SELECT id FROM qa_materials WHERE title = 'Atendimento ao cliente'").pluck().get();
  const c = q.issueCertificate(1, pessoa, 'material', m);
  const ok = q.verifyCertificate(1, leitor, c.code.toLowerCase().replace(/-/g, ' '));
  assert.equal(ok.valid, true);
  assert.equal(ok.certificate.person_name, 'Pessoa Dois da Silva');
  assert.equal(q.verifyCertificate(1, pessoa, c.code).valid, true); // a própria pessoa
  deny(() => q.verifyCertificate(1, colega, c.code)); // sem "Qualidade: ver" e não é dele
  assert.equal(q.verifyCertificate(2, outra, c.code).valid, false); // outra empresa não acha
  assert.equal(q.verifyCertificate(1, leitor, '0000-0000-0000-0000').valid, false);
  assert.throws(() => q.verifyCertificate(1, leitor, '123'), /inválido/);
  const api = await call('GET', `/api/qualidade/verificar-certificado/${c.code}`, 4);
  assert.equal(api.status, 200);
  assert.equal(api.data.valid, true);
  // adulterar o registro (ex.: trocar o nome) quebra a verificação
  db.prepare('UPDATE qa_certificates SET person_name = ? WHERE code = ?').run('Outra Pessoa', c.code);
  const bad = q.verifyCertificate(1, leitor, c.code);
  assert.equal(bad.valid, false);
  assert.match(bad.message, /não batem/);
});
