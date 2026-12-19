// Marketing (114): marcar/corrigir a origem do lead (canal, campanha, cupom, detalhe e UTM) direto no cartão do
// pedido de reserva e na ficha 360º. Confere: quem pode (marketing.gerenciar ou crm.editar — padrão de toda a equipe;
// Lion nunca),
// UTM gravado e mantido quando a correção não o envia, auditoria antes → depois com a tela, o pedido passa a ter
// origem própria (deixa de herdar), a ficha 360º mostra a do cliente e isolamento entre empresas. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-fpm-origem-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, mkt, mb, c360, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const gestor = U(2, 'agent', 1, '["marketing.gerenciar","marketing.ver"]');
const atendente = U(3); // padrão: reservas.ver, crm.ver, crm.editar
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const t0 = Math.floor(Date.now() / 1000);
const deny = (fn) => assert.throws(fn, (e) => e.status === 403 || /permiss|Lion/i.test(e.message));
let cli; let rid; let camp;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  mkt = await import('../src/marketing.js');
  mb = await import('../src/marketing-beneficios.js');
  c360 = await import('../src/crm/c360.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, gestor, atendente, outra]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET role = ?, company_id = ?, permissions = ? WHERE id = ?').run(a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  cli = Number(db.prepare("INSERT INTO customers (company_id, type, name, doc, created_at, updated_at) VALUES (1, 'pf', 'Carla Origem', '52998224725', ?, ?)").run(t0, t0).lastInsertRowid);
  db.prepare("INSERT OR IGNORE INTO chats (id, phone, name, status, last_at) VALUES ('5565990009999@s.whatsapp.net', '5565990009999', 'Carla', 'fechada', ?)").run(t0);
  rid = Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, chat_id, customer_id, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at)
    VALUES (1, 'RES-ORIG1', 'solicitada', 'atendente', 'Carla', '5565990009999@s.whatsapp.net', ?, '{}', '{}', 'h', 100000, 'user', ?, ?)`).run(cli, t0, t0).lastInsertRowid);
  camp = mkt.createCampaign(1, gestor, { name: 'Black Friday', channel: 'instagram', code: 'BF26', starts_on: '2026-11-01', ends_on: '2026-12-31' });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries([admin, gestor, atendente, outra].map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/marketing', mkt.marketingRouter({ auth }));
  app.use('/api/marketing', mb.marketingBeneficiosRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (u, method, url, body) => fetch(`${base}${url}`, { method, headers: { 'x-user': String(u), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });

test('cartão do pedido: diz quem pode marcar; o atendente (crm.editar) marca canal + UTM no PEDIDO, que deixa de herdar', () => {
  // origem automática da conversa (com UTM capturado)
  mkt.recordAutoOrigin(1, { subject_type: 'conversa', subject_id: '5565990009999@s.whatsapp.net', channel: 'google', utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'marca', evidence: 'página do site' });
  let d = mb.reservationMarketing(1, atendente, rid);
  assert.equal(d.origem.herdada_de, 'conversa'); assert.equal(d.origem.utm_medium, 'cpc');
  assert.equal(d.pode_marcar, true);
  assert.throws(() => mb.reservationMarketing(1, lion, rid), (e) => e.status === 403 || /Lion/i.test(e.message));
  // opções e origem própria (ainda nenhuma no pedido)
  assert.ok(mkt.originOptions(1, atendente).campaigns.some((c) => c.id === camp.id));
  assert.equal(mkt.ownOrigin(1, atendente, { subject_type: 'reserva', subject_id: String(rid) }).origem, null);
  mkt.setOrigin(1, atendente, { subject_type: 'reserva', subject_id: String(rid), channel: 'instagram', campaign_id: camp.id, utm_source: 'instagram', utm_medium: 'social', utm_campaign: 'bf26', tela: 'pedido' });
  d = mb.reservationMarketing(1, atendente, rid);
  assert.equal(d.origem.herdada_de, 'pedido'); assert.equal(d.origem.channel, 'instagram'); assert.equal(d.origem.campaign_name, 'Black Friday');
  assert.equal(d.origem.utm_source, 'instagram'); assert.equal(d.origem.utm_campaign, 'bf26');
  assert.match(d.origem.evidence, /no pedido/);
  const a = db.prepare("SELECT * FROM audit_log WHERE action = 'marketing.origem_marcada' AND entity_id = ? ORDER BY id DESC").get(`reserva:${rid}`);
  const det = JSON.parse(a.detail);
  assert.equal(det.tela, 'pedido'); assert.equal(det.antes, null); assert.equal(det.depois.canal, 'instagram'); assert.match(det.depois.utm, /instagram\|social\|bf26/);
  assert.equal(a.actor_id, String(atendente.user.id));
});

test('corrigir só o canal mantém o UTM; enviar UTM vazio apaga; antes → depois auditado', () => {
  mkt.setOrigin(1, gestor, { subject_type: 'reserva', subject_id: String(rid), channel: 'facebook', tela: 'pedido' });
  let o = mkt.ownOrigin(1, gestor, { subject_type: 'reserva', subject_id: String(rid) }).origem;
  assert.equal(o.channel, 'facebook'); assert.equal(o.utm_source, 'instagram', 'utm mantido');
  const det = JSON.parse(db.prepare("SELECT detail FROM audit_log WHERE action = 'marketing.origem_marcada' AND entity_id = ? ORDER BY id DESC").pluck().get(`reserva:${rid}`));
  assert.equal(det.antes.canal, 'instagram'); assert.equal(det.depois.canal, 'facebook');
  mkt.setOrigin(1, gestor, { subject_type: 'reserva', subject_id: String(rid), channel: 'facebook', utm_source: '', utm_medium: '', utm_campaign: '' });
  o = mkt.ownOrigin(1, gestor, { subject_type: 'reserva', subject_id: String(rid) }).origem;
  assert.equal(o.utm_source, null); assert.equal(o.utm_campaign, null);
});

test('ficha 360º: marcar a origem do CLIENTE aparece na ficha (com UTM)', () => {
  mkt.setOrigin(1, atendente, { subject_type: 'cliente', subject_id: String(cli), channel: 'indicacao', detail: 'indicada pela Ana', utm_source: 'boca-a-boca', tela: 'ficha' });
  const f = c360.customer360(1, admin, cli);
  assert.equal(f.origem.channel, 'indicacao'); assert.equal(f.origem.utm_source, 'boca-a-boca');
  const det = JSON.parse(db.prepare("SELECT detail FROM audit_log WHERE action = 'marketing.origem_marcada' AND entity_id = ? ORDER BY id DESC").pluck().get(`cliente:${cli}`));
  assert.equal(det.tela, 'ficha');
  assert.throws(() => mkt.setOrigin(1, atendente, { subject_type: 'cliente', subject_id: String(cli), channel: 'indicacao', tela: 'ficha' }), { code: 'DETALHE_OBRIGATORIO' });
});

test('permissões: Lion nunca marca nem vê as opções; outra empresa = 404', async () => {
  deny(() => mkt.setOrigin(1, lion, { subject_type: 'reserva', subject_id: String(rid), channel: 'site' }));
  deny(() => mkt.originOptions(1, lion));
  deny(() => mkt.ownOrigin(1, lion, { subject_type: 'reserva', subject_id: String(rid) }));
  assert.equal((await call(999, 'GET', '/api/marketing/origens/opcoes')).status, 401);
  assert.equal((await call(atendente.user.id, 'GET', '/api/marketing/origens/opcoes')).status, 200);
  assert.equal((await call(outra.user.id, 'GET', `/api/marketing/origens/propria?subject_type=reserva&subject_id=${rid}`)).status, 404);
  assert.equal((await call(outra.user.id, 'POST', '/api/marketing/origens', { subject_type: 'reserva', subject_id: String(rid), channel: 'site' })).status, 404);
  const r = await call(atendente.user.id, 'POST', '/api/marketing/origens', { subject_type: 'reserva', subject_id: String(rid), channel: 'site', utm_source: 'site', tela: 'pedido' });
  assert.equal(r.status, 200);
  assert.equal(mb.reservationMarketing(1, atendente, rid).origem.channel, 'site');
  const op = await call(outra.user.id, 'GET', '/api/marketing/origens/opcoes');
  assert.equal(op.status, 200);
  assert.equal((await op.json()).campaigns.length, 0, 'a outra empresa vê só as campanhas dela');
});
