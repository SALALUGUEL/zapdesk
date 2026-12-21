// Frente 175 (P-174d) — Reserva: anexos cifrados (anexar, ver, retirar, apagar só administrador), PDF com a marca SAL
// (sem a marca para emissor Pantanal), envio por e-mail ao cliente (mailer FAKE, sem rede): só pessoa, nunca o Lion,
// sem SMTP erro claro e nada enviado, histórico e auditoria; permissões (403/404), escopo de unidade e isolamento.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-175r-'));
delete process.env.SMTP_HOST; delete process.env.SMTP_URL;

let db, R, mailer, server, base, rid, ridPantanal, ridOutraUnid, ridOutra;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2); // reservas.ver/criar por padrão
const leitor = U(3, 'agent', 1, '["-reservas.criar"]'); // só vê
const semPerm = U(4, 'agent', 1, '["-reservas.ver","-reservas.criar"]');
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["reservas.ver","reservas.criar"]');
const lion = { type: 'lion' };
const now = () => Math.floor(Date.now() / 1000);
const PDF = Buffer.from('%PDF-1.4\n% anexo ficticio de teste 175\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('imagem ficticia 175 cnh')]);
const sent = [];
const QUOTE = {
  days: 3, km: { package: '100', label: '100 km por dia', perDayCents: 0, cents: 0, franchiseKm: 300 },
  rental: { dailyCents: 15000, cents: 45000 }, discount: { pct: 0, baseCents: 0, cents: 0 }, subtotalCents: 45000,
  protection: { code: 'basica', name: 'Básica', cents: 6000 }, fees: [{ code: 'cad', name: 'Cadeirinha', cents: 3000 }], feesCents: 3000, totalCents: 54000,
  vehicle: { brand: 'Fiat', model: 'Mobi', year: 2025, category: 'Econômico' }, period: { start_at: now() + 86400, end_at: now() + 4 * 86400 }, validity_hours: 24,
};

function resv(code, { unit = null, company = 1, email = 'cliente175@example.com', status = 'aprovada' } = {}) {
  const t = now();
  return Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, customer_name, customer_doc, customer_phone, customer_email, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, start_at, end_at, unit_id)
    VALUES (?, ?, ?, ?, '52998224725', '65999990000', ?, '{}', ?, 'h', 54000, 'user', ?, ?, ?, ?, ?)`).run(company, code, status, `Cliente ${code}`, email, JSON.stringify(QUOTE), t, t, QUOTE.period.start_at, QUOTE.period.end_at, unit).lastInsertRowid);
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  R = await import('../src/reservas-175.js');
  mailer = await import('../src/core/mailer.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 1, 'agent'], [5, 2, 'admin'], [6, 1, 'agent']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u175r${id}`, role, c);
  const t = now();
  const emp = await import('../src/empresas.js');
  const ent1 = (emp.defaultEntity(1) || { id: Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, active, is_default, created_at, updated_at) VALUES (1, 'SAL Matriz Ficticia', 'SAL', '11222333000181', 1, 1, ?, ?)").run(t, t).lastInsertRowid) }).id;
  const entP = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, active, is_default, created_at, updated_at) VALUES (1, 'Pantanal Locadora Ficticia', 'Pantanal', '11444777000161', 1, 0, ?, ?)").run(t, t).lastInsertRowid);
  const unA = Number(db.prepare("INSERT INTO units (company_id, entity_id, name, code, active, created_at, updated_at) VALUES (1, ?, 'Cuiabá', 'CBA', 1, ?, ?)").run(ent1, t, t).lastInsertRowid);
  const unP = Number(db.prepare("INSERT INTO units (company_id, entity_id, name, code, active, created_at, updated_at) VALUES (1, ?, 'Pantanal VG', 'PVG', 1, ?, ?)").run(entP, t, t).lastInsertRowid);
  rid = resv('RES-2026-17501', { unit: unA });
  ridPantanal = resv('RES-2026-17502', { unit: unP });
  ridOutraUnid = resv('RES-2026-17503', { unit: unP });
  ridOutra = resv('RES-2026-17504', { company: 2 });
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unA);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: atendente.user, 3: leitor.user, 4: semPerm.user, 5: outra.user, 6: restrito.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/reservas-175', R.reservas175Router({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/reservas-175`;
});
after(() => { mailer._setMailer(null); server?.close(); });
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && typeof opts.body === 'string' ? { 'content-type': 'application/json' } : {}) } });
const upload = (user, id, buf, type = 'cnh', name = 'cnh.pdf') => { const fd = new FormData(); fd.append('type', type); fd.append('file', new Blob([buf]), name); return call(user, `/reservas/${id}/anexos`, { method: 'POST', body: fd }); };

test('anexos: anexar (cifrado), ver, repetido recusado, retirar com motivo; apagar o arquivo só o administrador', async () => {
  const res = await upload(2, rid, PDF, 'cnh', 'cnh-cliente.pdf');
  assert.equal(res.status, 200);
  const a = await res.json();
  assert.equal(a.type_label, 'CNH'); assert.equal(a.has_file, true); assert.equal(a.file, undefined, 'o nome do arquivo cifrado não sai na API');
  const row = db.prepare('SELECT * FROM reservation_attachments WHERE id = ?').get(a.id);
  const onDisk = fs.readFileSync(path.join(process.env.DATA_DIR, 'docs', row.file));
  assert.ok(!onDisk.includes(Buffer.from('anexo ficticio')), 'o arquivo no disco está cifrado');
  const f = await call(3, `/anexos/${a.id}/arquivo`);
  assert.equal(f.status, 200);
  assert.ok(Buffer.from(await f.arrayBuffer()).equals(PDF), 'quem vê (reservas.ver) abre o original');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'reserva.anexo_visualizado' AND entity_id = ?").get(String(a.id)));
  assert.ok(db.prepare("SELECT 1 FROM reservation_events WHERE request_id = ? AND action = 'anexo_incluido'").get(rid));
  assert.equal((await upload(2, rid, PDF)).status, 400, 'mesmo arquivo de novo');
  assert.equal((await upload(2, rid, Buffer.from('texto qualquer sem formato'))).status, 400, 'formato inválido');
  const b = await (await upload(2, rid, PNG, 'documento', 'rg.png')).json();
  const docs = await (await call(2, `/reservas/${rid}/documentos`)).json();
  assert.equal(docs.anexos.length, 2); assert.equal(docs.customer_email, 'cliente175@example.com');
  // retirar: motivo; o registro e o arquivo ficam
  assert.equal((await call(2, `/anexos/${b.id}/retirar`, { method: 'POST', body: JSON.stringify({ motivo: '' }) })).status, 400);
  const ret = await (await call(2, `/anexos/${b.id}/retirar`, { method: 'POST', body: JSON.stringify({ motivo: 'documento ilegível' }) })).json();
  assert.equal(ret.status, 'retirado'); assert.equal(ret.has_file, true);
  assert.equal((await call(2, `/anexos/${b.id}/retirar`, { method: 'POST', body: JSON.stringify({ motivo: 'apagar de vez', apagar_arquivo: true }) })).status, 403, 'apagar o arquivo: só o administrador');
  const del = await (await call(1, `/anexos/${b.id}/retirar`, { method: 'POST', body: JSON.stringify({ motivo: 'pedido do cliente (LGPD)', apagar_arquivo: true }) })).json();
  assert.equal(del.has_file, false);
  assert.ok(db.prepare('SELECT 1 FROM reservation_attachments WHERE id = ?').get(b.id), 'o registro continua');
  assert.equal((await call(2, `/anexos/${b.id}/arquivo`)).status, 400);
});

test('anexos: permissões (403), Lion não anexa, escopo de unidade e outra empresa (404)', async () => {
  assert.equal((await upload(3, rid, PNG)).status, 403, 'quem só vê não anexa');
  assert.equal((await call(4, `/reservas/${rid}/documentos`)).status, 403);
  assert.equal((await call(5, `/reservas/${rid}/documentos`)).status, 404, 'outra empresa');
  assert.equal((await call(1, `/reservas/${ridOutra}/documentos`)).status, 404, 'reserva da outra empresa');
  assert.equal((await call(6, `/reservas/${ridOutraUnid}/documentos`)).status, 404, 'fora da unidade do restrito');
  assert.equal((await call(6, `/reservas/${rid}/documentos`)).status, 200);
  const a = db.prepare("SELECT id FROM reservation_attachments WHERE request_id = ? AND status = 'ativo'").pluck().get(rid);
  assert.equal((await call(5, `/anexos/${a}/arquivo`)).status, 404);
  assert.throws(() => R.saveAttachment(1, lion, rid, { type: 'cnh', buffer: PNG, originalName: 'x.png' }), (e) => e.status === 403);
  assert.throws(() => R.listAttachments(1, lion, rid), (e) => e.status === 403);
});

test('PDF da reserva: com a marca SAL e os valores da proposta; emissor Pantanal sem a marca; auditoria', async () => {
  const res = await call(3, `/reservas/${rid}/pdf`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /application\/pdf/);
  const pdf = Buffer.from(await res.arrayBuffer());
  const s = pdf.toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4'));
  assert.ok(s.includes('Reserva RES-2026-17501'));
  assert.ok(s.includes('Total: R$ 540,00'));
  assert.ok(s.includes('Cadeirinha: R$ 30,00'));
  assert.ok(s.includes('Valores sujeitos ') , 'o mesmo aviso da proposta');
  assert.ok(/ rg\n/.test(s), 'logo oficial (vetor) desenhado');
  const p = Buffer.from(await (await call(3, `/reservas/${ridPantanal}/pdf`)).arrayBuffer()).toString('latin1');
  assert.ok(p.includes('Pantanal Locadora Ficticia'));
  assert.ok(!/ rg\n/.test(p), 'emissor Pantanal: sem a marca SAL');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'reserva.pdf' AND entity_id = ?").get(String(rid)));
  assert.equal((await call(4, `/reservas/${rid}/pdf`)).status, 403);
  assert.equal((await call(5, `/reservas/${rid}/pdf`)).status, 404);
  assert.throws(() => R.reservationPdf(1, lion, rid), (e) => e.status === 403);
});

test('e-mail ao cliente: sem SMTP erro claro e nada enviado; o Lion nunca envia; quem só vê não envia', async () => {
  mailer._setMailer(null);
  const res = await call(2, `/reservas/${rid}/email`, { method: 'POST', body: JSON.stringify({}) });
  assert.equal(res.status, 409);
  const j = await res.json();
  assert.equal(j.code, 'SMTP_NAO_CONFIGURADO');
  assert.match(j.error, /não está configurado.*Nada foi enviado/);
  await assert.rejects(R.sendReservationEmail(1, atendente, rid, {}, { mailer: { mailConfigured: () => false, sendMail: () => assert.fail('enviou') } }), (e) => e.code === 'SMTP_NAO_CONFIGURADO');
  const fake = { mailConfigured: () => true, sendMail: async () => assert.fail('o Lion não pode enviar') };
  await assert.rejects(R.sendReservationEmail(1, lion, rid, {}, { mailer: fake }), (e) => e.status === 403);
  await assert.rejects(R.sendReservationEmail(1, { type: 'system' }, rid, {}, { mailer: fake }), (e) => e.status === 403, 'rotina automática também não');
  assert.equal((await call(3, `/reservas/${rid}/email`, { method: 'POST', body: JSON.stringify({}) })).status, 403);
  assert.equal(db.prepare('SELECT COUNT(*) FROM reservation_emails WHERE request_id = ?').pluck().get(rid), 0, 'nada registrado como enviado');
});

test('e-mail ao cliente: pessoa envia o PDF (e anexo escolhido) com a marca; histórico, auditoria; falha registrada', async () => {
  mailer.saveMailSettings({ host: 'email-ssl.com.br', port: 465, from: 'reservas@example.com', from_name: 'SAL Aluguel de Carros' });
  mailer._setMailer(async (m, message) => { sent.push({ ...m, message }); return { sent: true }; });
  const a = db.prepare("SELECT id FROM reservation_attachments WHERE request_id = ? AND status = 'ativo'").pluck().get(rid);
  const retirado = db.prepare("SELECT id FROM reservation_attachments WHERE request_id = ? AND status = 'retirado'").pluck().get(rid);
  assert.equal((await call(2, `/reservas/${rid}/email`, { method: 'POST', body: JSON.stringify({ to: 'nao-e-email' }) })).status, 400);
  assert.equal((await call(2, `/reservas/${rid}/email`, { method: 'POST', body: JSON.stringify({ anexo_ids: [retirado] }) })).status, 400, 'anexo retirado não vai');
  const res = await call(2, `/reservas/${rid}/email`, { method: 'POST', body: JSON.stringify({ anexo_ids: [a], mensagem: 'Segue a sua reserva confirmada para conferência.' }) });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.to, 'cliente175@example.com', 'sem "to": o e-mail do pedido');
  const m = sent.at(-1);
  assert.equal(m.to, 'cliente175@example.com');
  assert.match(m.subject, /Reserva RES-2026-17501/);
  assert.match(m.text, /Segue a sua reserva confirmada/);
  assert.match(m.text, /Total: R\$ 540,00/);
  assert.deepEqual(m.attachments.map((x) => x.contentType), ['application/pdf', 'application/pdf']);
  assert.ok(m.attachments[0].content.subarray(0, 8).toString().startsWith('%PDF-1.4'));
  assert.ok(m.attachments[1].content.equals(PDF), 'o anexo escolhido vai decifrado');
  assert.ok(m.message.html && /cid:/.test(m.message.html), 'versão HTML com o logo SAL (173)');
  const row = db.prepare('SELECT * FROM reservation_emails WHERE request_id = ? ORDER BY id DESC').get(rid);
  assert.equal(row.ok, 1); assert.equal(row.user_id, 2);
  assert.ok(db.prepare("SELECT 1 FROM reservation_events WHERE request_id = ? AND action = 'email_enviado'").get(rid));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'reserva.email_enviado' AND entity_id = ?").get(String(rid)));
  // Pantanal: sai só o texto (sem a marca SAL)
  await call(2, `/reservas/${ridPantanal}/email`, { method: 'POST', body: JSON.stringify({ to: 'outro175@example.com' }) });
  assert.ok(!sent.at(-1).message.html, 'emissor Pantanal: sem HTML com a marca SAL');
  // falha do servidor: registrada, erro claro
  await assert.rejects(R.sendReservationEmail(1, atendente, rid, {}, { mailer: { mailConfigured: () => true, sendMail: async () => { throw Object.assign(new Error('O servidor de e-mail recusou o usuário ou a senha.'), { code: 'EMAIL_FALHOU' }); } } }),
    (e) => e.status === 502 && /não foi enviado/.test(e.message));
  assert.equal(db.prepare('SELECT ok FROM reservation_emails WHERE request_id = ? ORDER BY id DESC').pluck().get(rid), 0);
  const docs = await (await call(2, `/reservas/${rid}/documentos`)).json();
  assert.equal(docs.email_configurado, true);
  assert.equal(docs.emails.length, 2);
  assert.deepEqual(docs.emails.map((e) => e.ok), [0, 1]);
});

test('LGPD: anonimizar o cliente apaga os arquivos anexados às reservas dele', async () => {
  const cid = Number(db.prepare("INSERT INTO customers (company_id, name, created_at, updated_at) VALUES (1, 'Cliente LGPD 175', ?, ?)").run(now(), now()).lastInsertRowid);
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(cid, ridPantanal);
  await upload(2, ridPantanal, PNG, 'cnh', 'cnh.png');
  const { anonymizeHooks } = await import('../src/crm/hooks.js');
  for (const h of anonymizeHooks) { try { h(1, cid); } catch { /* outros ganchos podem exigir mais dados */ } }
  assert.equal(db.prepare('SELECT COUNT(*) FROM reservation_attachments WHERE request_id = ? AND file IS NOT NULL').pluck().get(ridPantanal), 0);
});
