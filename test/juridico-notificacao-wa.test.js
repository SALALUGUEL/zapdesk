// Jurídico — notificação extrajudicial por WhatsApp com PDF gerado no servidor (migração 112_juridico_notificacao_wa).
// Só notificação APROVADA por pessoa; envio só por "Jurídico: gerenciar" (HUMAN_ONLY) com confirmação expressa;
// Lion nunca envia; WhatsApp injetado (sem rede); comprovante (data, número, id da mensagem, SHA-256 do PDF e cópia
// cifrada) no envio e nos andamentos do processo; falha mantém aprovada; isolamento entre empresas. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-jur-wa-'));

let db, jur, jg, jw, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["juridico.ver"]');
const gestor = U(3, 'agent', 1, '["juridico.ver","juridico.gerenciar","financeiro.ver"]');
const outra = U(6, 'admin', 2);
const lion = { type: 'lion' };
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => { const dt = new Date(`${iso}T12:00:00Z`); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); };
const cpf = (nine) => {
  const d = String(nine).padStart(9, '0').split('').map(Number);
  for (const n of [10, 11]) { const s = d.reduce((a, x, i) => a + x * (n - i), 0); const r = (s * 10) % 11; d.push(r === 10 ? 0 : r); }
  return d.join('');
};
let seq = 0;
const MODELO = `# NOTIFICAÇÃO EXTRAJUDICIAL

**Notificado(a):** {{notificado.nome}}, {{notificado.documento}}.

Débitos em aberto:
{{debito.lista}}

Total: {{debito.total}}. Prazo para pagar: {{debito.prazo_pagamento}}.`;

// WhatsApp falso (sem rede)
const fake = { connected: true, enviados: [], falhar: null, semWa: false };
const waFake = {
  connected: () => fake.connected,
  check: async (phone) => (fake.semWa ? null : `${phone}@s.whatsapp.net`),
  sendPdf: async (jid, buffer, name, caption) => {
    if (fake.falhar) throw new Error(fake.falhar);
    fake.enviados.push({ jid, buffer, name, caption });
    return { id: `WAMSG${fake.enviados.length}` };
  },
};

let tpl;
function aprovada(cid = 1, { caso = null } = {}) {
  const doc = cpf(100000000 + (++seq));
  db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, visible, source, created_at, updated_at)
    VALUES (?, 'cliente', ?, 'Cliente Devedor', ?, 15000, ?, 'aberto', 0, 'manual', 0, 0)`).run(cid, doc, `Locação ${seq}`, addDays(today(), -40));
  db.prepare("INSERT INTO customers (company_id, type, name, doc, phone, created_at, updated_at) VALUES (?, 'pf', 'Cliente Devedor', ?, '5565999887766', 0, 0)").run(cid, doc);
  const n = jg.createNotice(cid, gestor, { doc, template_id: tpl.id, pay_by: addDays(today(), 10), case_id: caso });
  jg.approveNotice(cid, gestor, n.id, { confirmo: '1' });
  return n;
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  jur = await import('../src/juridico.js');
  jg = await import('../src/juridico-gestao.js');
  jw = await import('../src/juridico-notificacao-wa.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [6, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `uw${id}`, cid);
  tpl = jur.saveTemplate(1, gestor, null, { name: 'Notificação de cobrança', category: 'notificacao', body: MODELO });
  jw.setNoticeWhatsapp(waFake);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: leitor.user, 3: gestor.user, 6: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/juridico', jg.juridicoGestaoRouter({ auth }));
  app.use('/api/juridico', jw.juridicoNotificacaoWaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); jw?.setNoticeWhatsapp(null); });
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });

test('PDF gerado no servidor: começa com %PDF, traz o código e o SHA-256; rascunho marcado; rota nova GET /api/juridico/notificacoes/:id/pdf', async () => {
  const doc = cpf(222333444);
  db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, visible, source, created_at, updated_at)
    VALUES (1, 'cliente', ?, 'Fulano', 'Locação X', 9900, ?, 'aberto', 0, 'manual', 0, 0)`).run(doc, addDays(today(), -30));
  const n = jg.createNotice(1, gestor, { doc, template_id: tpl.id, pay_by: addDays(today(), 7) });
  const r = await call(2, `/api/juridico/notificacoes/${n.id}/pdf`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  const txt = buf.toString('latin1');
  assert.match(txt, /RASCUNHO/);
  assert.match(txt, /NOT-\d{5}/);
  // determinístico: o mesmo texto gera o mesmo PDF
  const x = db.prepare('SELECT * FROM legal_notices WHERE id = ?').get(n.id);
  assert.ok(jw.noticePdf(x).equals(jw.noticePdf(x)));
  assert.equal((await call(6, `/api/juridico/notificacoes/${n.id}/pdf`)).status, 404, 'outra empresa não vê');
  assert.equal((await call(5, `/api/juridico/notificacoes/${n.id}/pdf`)).status, 401);
  // HTML → blocos
  const b = jw.htmlToBlocks('<h1>Título</h1><p>Linha 1<br>Linha 2 &amp; mais</p><h2>Sub</h2><p>Fim</p>');
  assert.deepEqual(b, [{ kind: 'title', text: 'Título' }, { kind: 'p', text: 'Linha 1\nLinha 2 & mais' }, { kind: 'subtitle', text: 'Sub' }, { kind: 'p', text: 'Fim' }]);
});

test('só envia notificação aprovada, por quem gerencia, com confirmação; Lion e leitor recusados', async () => {
  const doc = cpf(555666777);
  db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, visible, source, created_at, updated_at)
    VALUES (1, 'cliente', ?, 'Beltrano', 'Locação Y', 9900, ?, 'aberto', 0, 'manual', 0, 0)`).run(doc, addDays(today(), -30));
  const rasc = jg.createNotice(1, gestor, { doc, template_id: tpl.id, pay_by: addDays(today(), 7) });
  await assert.rejects(jw.sendNoticeWhatsapp(1, gestor, rasc.id, { phone: '65999887766', confirmo: '1' }), { code: 'NAO_APROVADA' });
  const n = aprovada();
  await assert.rejects(jw.sendNoticeWhatsapp(1, lion, n.id, { phone: '65999887766', confirmo: '1' }), { status: 403 });
  await assert.rejects(jw.sendNoticeWhatsapp(1, leitor, n.id, { phone: '65999887766', confirmo: '1' }), { status: 403 });
  await assert.rejects(jw.sendNoticeWhatsapp(1, gestor, n.id, { phone: '65999887766' }), { code: 'CONFIRMAR' });
  await assert.rejects(jw.sendNoticeWhatsapp(1, gestor, n.id, { phone: '123', confirmo: '1' }), { code: 'TELEFONE_INVALIDO' });
  let r = await call(2, `/api/juridico/notificacoes/${n.id}/whatsapp`, { method: 'POST', body: JSON.stringify({ phone: '65999887766', confirmo: '1' }) });
  assert.equal(r.status, 403);
  r = await call(6, `/api/juridico/notificacoes/${n.id}/whatsapp`, { method: 'POST', body: JSON.stringify({ phone: '65999887766', confirmo: '1' }) });
  assert.equal(r.status, 404, 'outra empresa');
  // juridico.gerenciar é HUMAN_ONLY
  const { HUMAN_ONLY } = await import('../src/core/permissions.js');
  assert.ok(HUMAN_ONLY.has('juridico.gerenciar'));
  assert.equal(fake.enviados.length, 0, 'nada foi enviado');
});

test('envio com sucesso: PDF no WhatsApp, comprovante no envio, na notificação e no processo; segundo envio recusado', async () => {
  const caso = jur.createCase(1, gestor, { kind: 'civel', side: 'autor', subject: 'Cobrança de locação' });
  const n = aprovada(1, { caso: caso.id });
  const info0 = await (await call(3, `/api/juridico/notificacoes/${n.id}/whatsapp`)).json();
  assert.equal(info0.phone_suggested, '5565999887766');
  assert.equal(info0.can_send, true);
  const r = await call(3, `/api/juridico/notificacoes/${n.id}/whatsapp`, { method: 'POST', body: JSON.stringify({ phone: '(65) 99988-7766', confirmo: '1' }) });
  assert.equal(r.status, 200);
  const info = await r.json();
  const env = fake.enviados.at(-1);
  assert.equal(env.jid, '5565999887766@s.whatsapp.net');
  assert.equal(env.buffer.subarray(0, 5).toString(), '%PDF-');
  assert.match(env.name, /^NOT-\d{5}\.pdf$/);
  assert.match(env.caption, /SHA-256/);
  const s = info.sends[0];
  assert.equal(s.status, 'enviado');
  assert.equal(s.phone, '5565999887766');
  assert.match(s.message_id, /^WAMSG/);
  assert.equal(s.pdf_sha256, crypto.createHash('sha256').update(env.buffer).digest('hex'));
  assert.ok(s.sent_at && s.has_pdf);
  const x = db.prepare('SELECT * FROM legal_notices WHERE id = ?').get(n.id);
  assert.equal(x.status, 'enviada');
  assert.equal(x.sent_channel, 'whatsapp');
  assert.match(x.tracking, /WAMSG/);
  assert.equal(jg.noticeDetail(1, gestor, n.id).sent_channel_label, jg.SENT_BY_SYSTEM.whatsapp);
  const ev = db.prepare("SELECT body FROM legal_events WHERE case_id = ? AND body LIKE '%WhatsApp%'").pluck().get(caso.id);
  assert.match(ev, /\+5565999887766/);
  assert.match(ev, /WAMSG/);
  // comprovante: o PDF guardado (cifrado) é exatamente o enviado
  const pr = await call(2, `/api/juridico/notificacoes-envios/${s.id}/pdf`);
  assert.equal(pr.status, 200);
  assert.ok(Buffer.from(await pr.arrayBuffer()).equals(env.buffer));
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'juridico', db.prepare('SELECT pdf_file FROM legal_notice_sends WHERE id = ?').pluck().get(s.id)));
  assert.notEqual(raw.subarray(0, 5).toString(), '%PDF-', 'cópia guardada cifrada');
  assert.equal((await call(6, `/api/juridico/notificacoes-envios/${s.id}/pdf`)).status, 404);
  assert.ok(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'juridico.notificacao_whatsapp'").pluck().get() >= 1);
  await assert.rejects(jw.sendNoticeWhatsapp(1, gestor, n.id, { phone: '65999887766', confirmo: '1' }), { code: 'NAO_APROVADA' });
});

test('falhas: desconectado, número sem WhatsApp, erro no envio (continua aprovada com o erro) e conta paga depois', async () => {
  const n = aprovada();
  fake.connected = false;
  await assert.rejects(jw.sendNoticeWhatsapp(1, gestor, n.id, { phone: '65999887766', confirmo: '1' }), { code: 'WHATSAPP_DESCONECTADO' });
  fake.connected = true;
  fake.semWa = true;
  await assert.rejects(jw.sendNoticeWhatsapp(1, gestor, n.id, { phone: '65999887766', confirmo: '1' }), { code: 'SEM_WHATSAPP' });
  fake.semWa = false;
  fake.falhar = 'socket fechado';
  const r = await call(3, `/api/juridico/notificacoes/${n.id}/whatsapp`, { method: 'POST', body: JSON.stringify({ phone: '65999887766', confirmo: '1' }) });
  assert.equal(r.status, 502);
  fake.falhar = null;
  const x = db.prepare('SELECT * FROM legal_notices WHERE id = ?').get(n.id);
  assert.equal(x.status, 'aprovada');
  assert.match(x.send_error, /socket fechado/);
  const sends = db.prepare('SELECT status FROM legal_notice_sends WHERE notice_id = ? ORDER BY id').pluck().all(n.id);
  assert.deepEqual(sends, ['falhou', 'falhou']);
  // depois da falha dá para tentar de novo
  const ok = await jw.sendNoticeWhatsapp(1, gestor, n.id, { phone: '65999887766', confirmo: '1' });
  assert.equal(ok.sends[0].status, 'enviado');
  // conta paga depois da aprovação: não envia
  const n2 = aprovada();
  db.prepare("UPDATE fin_entries SET status = 'pago' WHERE company_id = 1 AND doc = (SELECT doc FROM legal_notices WHERE id = ?)").run(n2.id);
  await assert.rejects(jw.sendNoticeWhatsapp(1, gestor, n2.id, { phone: '65999887766', confirmo: '1' }), { code: 'DEBITO_MUDOU' });
});

// 116 (auditoria de segurança): o WhatsApp do sistema é da empresa principal. Notificação de outra empresa não sai
// pelo número da principal nem entra no histórico de conversas dela.
test('outra empresa: não envia notificação pelo WhatsApp da principal (403) e a tela não oferece o envio', async () => {
  const gestor2 = U(7, 'agent', 2, '["juridico.ver","juridico.gerenciar","financeiro.ver"]');
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (7, 'U7', 'uw7', 'x', 'agent', 2)").run();
  const tpl2 = jur.saveTemplate(2, gestor2, null, { name: 'Notificação da outra', category: 'notificacao', body: MODELO });
  const doc = cpf(100000000 + (++seq));
  db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, visible, source, created_at, updated_at)
    VALUES (2, 'cliente', ?, 'Cliente da Outra', 'Locação', 15000, ?, 'aberto', 0, 'manual', 0, 0)`).run(doc, addDays(today(), -40));
  const n = jg.createNotice(2, gestor2, { doc, template_id: tpl2.id, pay_by: addDays(today(), 10) });
  jg.approveNotice(2, gestor2, n.id, { confirmo: '1' });
  fake.connected = true; fake.falhar = null; fake.semWa = false;
  const antes = fake.enviados.length;
  await assert.rejects(jw.sendNoticeWhatsapp(2, gestor2, n.id, { phone: '65999887766', confirmo: '1' }), { code: 'WHATSAPP_DA_EMPRESA_PRINCIPAL', status: 403 });
  assert.equal(fake.enviados.length, antes, 'nada foi enviado');
  assert.equal(db.prepare('SELECT COUNT(*) FROM legal_notice_sends WHERE company_id = 2').pluck().get(), 0);
  const info = jw.whatsappInfo(2, gestor2, n.id);
  assert.equal(info.can_send, false);
  assert.equal(info.connected, false);
  assert.ok(info.aviso);
});
