// Marketing — crescimento (migração 098): consentimento com evidência e revogação pelo SAIR, envio de campanha só para
// quem autorizou (com as travas do motor de Disparos), indicação com aprovação do benefício pelas alçadas, convite
// automático de NPS depois da devolução (horário, limite, SAIR), calendário editorial, cupom aprovado pela alçada,
// pré-cadastro do site com UTM e autorização opcional, isolamento entre empresas, permissões e o Lion bloqueado.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-mkt-cresc-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, mkt, mg, perms, seg, bc, alc, chats, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2); // crm.editar por padrão; não vê o Marketing
const gestor = U(3, 'agent', 1, '["marketing.gerenciar"]');
const leitor = U(4, 'agent', 1, '["marketing.ver"]');
const outra = U(5, 'admin', 2);
const aprovador = U(6, 'agent', 1, '["marketing.ver","marketing.desconto.aprovar"]');
const lion = { type: 'lion' };
const t0 = Math.floor(Date.now() / 1000);
const deny = (fn, re = /permiss|Lion|pessoas|administrador/i) => assert.throws(fn, (e) => e.status === 403 && re.test(e.message));

function customer(cid, name, phone, consent = 0) {
  return Number(db.prepare('INSERT INTO customers (company_id, type, name, phone, consent_marketing, consent_at, created_at, updated_at) VALUES (?, \'pf\', ?, ?, ?, ?, ?, ?)')
    .run(cid, name, phone, consent, consent ? t0 : null, t0, t0).lastInsertRowid);
}
function chat(phone, name) {
  const id = `${phone}@s.whatsapp.net`;
  db.prepare('INSERT OR IGNORE INTO chats (id, phone, name, status, last_at) VALUES (?, ?, ?, \'fechada\', ?)').run(id, phone, name, t0);
  return id;
}
let rn = 0;
function rental(cid, customerId, { endAt, phone = null, chatId = null, status = 'aceito', createdAt = t0 } = {}) {
  rn++;
  const rid = Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, customer_phone, chat_id, customer_id, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, end_at)
    VALUES (?, ?, 'confirmada', 'atendente', 'Cliente', ?, ?, ?, ?, '{}', 'h', 100000, 'user', ?, ?, ?)`).run(cid, `R-C${rn}`, phone, chatId, customerId, JSON.stringify({ end_at: endAt }), createdAt, createdAt, endAt).lastInsertRowid);
  const kid = Number(db.prepare(`INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, customer_id, template_version, status, data_json, html, sha256, total_cents, created_by, created_at, updated_at)
    VALUES (?, ?, ?, 1, 'h', ?, 1, ?, '{}', '<p></p>', 'x', 100000, 1, ?, ?)`).run(cid, `CT-${rn}`, rid, customerId, status, createdAt, createdAt).lastInsertRowid);
  return { rid, kid };
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  bc = await import('../src/broadcast.js');
  mkt = await import('../src/marketing.js');
  mg = await import('../src/marketing-crescimento.js');
  perms = await import('../src/core/permissions.js');
  seg = await import('../src/crm/segmentos.js');
  alc = await import('../src/alcadas.js');
  chats = await import('../src/chats.js');
  bc.setSegmentResolver(seg.segmentChatIds);
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid, role, p] of [[1, 1, 'admin', '[]'], [2, 1, 'agent', '[]'], [3, 1, 'agent', '["marketing.gerenciar"]'], [4, 1, 'agent', '["marketing.ver"]'], [5, 2, 'admin', '[]'], [6, 1, 'agent', '["marketing.ver","marketing.desconto.aprovar"]']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, cid);
    db.prepare('UPDATE users SET name = ?, role = ?, company_id = ?, permissions = ? WHERE id = ?').run(`U${id}`, role, cid, p, id);
  }
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: atendente.user, 3: gestor.user, 4: leitor.user, 5: outra.user, 6: aprovador.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/marketing', mkt.marketingRouter({ auth }));
  app.use('/api/marketing', mg.marketingCrescimentoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const http = (u, method, url, body) => fetch(`${base}${url}`, { method, headers: { 'x-user': String(u), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });

test('098: migração, permissão nova só de pessoas e o Lion bloqueado', () => {
  for (const t of ['mkt_consents', 'mkt_sends', 'mkt_referral_program', 'mkt_referral_codes', 'mkt_referrals', 'mkt_nps_settings', 'mkt_nps_invites', 'mkt_editorial']) {
    assert.ok(db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(t), t);
  }
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '098_marketing_crescimento'").get());
  assert.ok(db.prepare('PRAGMA table_info(portal_access_requests)').all().some((c) => c.name === 'page'));
  assert.ok(perms.PERMISSIONS['marketing.desconto.aprovar'] && perms.HUMAN_ONLY.has('marketing.desconto.aprovar'));
  assert.equal(perms.can(lion, 'marketing.desconto.aprovar'), false);
  assert.ok(alc.TIPOS.desconto && alc.TIPOS.indicacao, 'tipos registrados nas alçadas');
  deny(() => mg.listConsents(1, lion));
  deny(() => mg.setConsent(1, lion, { customer_id: 1, granted: true, evidence: 'qualquer coisa' }));
  deny(() => mg.createReferral(1, lion, {}));
  deny(() => mg.saveNpsSettings(1, lion, { enabled: 1 }));
  deny(() => mg.createEditorial(1, lion, {}));
  deny(() => mg.createSend(1, lion, {}));
});

test('Consentimento: só com evidência, histórico, isolamento e revogação pelo SAIR', () => {
  const c = customer(1, 'Ana Cliente', '5565991110001');
  const c2 = customer(2, 'Outra Empresa', '5565991110009');
  assert.throws(() => mg.setConsent(1, atendente, { customer_id: c, granted: true }), { code: 'EVIDENCIA_OBRIGATORIA' });
  const r = mg.setConsent(1, atendente, { customer_id: c, granted: true, evidence: 'pediu pelo WhatsApp em 10/12 para receber promoções' });
  assert.equal(r.consent_marketing, true);
  assert.equal(db.prepare('SELECT consent_marketing FROM customers WHERE id = ?').pluck().get(c), 1);
  assert.throws(() => mg.setConsent(1, atendente, { customer_id: c, granted: true, evidence: 'de novo, repetido' }), { code: 'SEM_MUDANCA' });
  assert.throws(() => mg.setConsent(1, atendente, { customer_id: c2, granted: true, evidence: 'outra empresa aqui' }), (e) => e.status === 404);
  assert.throws(() => mg.setConsent(2, outra, { customer_id: c, granted: true, evidence: 'outra empresa aqui' }), (e) => e.status === 404);
  deny(() => mg.listConsents(1, atendente)); // não vê o Marketing
  const h = mg.consentHistory(1, leitor, c);
  assert.equal(h.length, 1); assert.equal(h[0].source, 'equipe'); assert.match(h[0].evidence, /WhatsApp/);
  // SAIR (evento de src/broadcast.js) revoga
  chats.bus.emit('optout', { chatId: '5565991110001@s.whatsapp.net' });
  assert.equal(db.prepare('SELECT consent_marketing FROM customers WHERE id = ?').pluck().get(c), 0);
  const h2 = mg.consentHistory(1, leitor, c);
  assert.equal(h2[0].action, 'revogado'); assert.equal(h2[0].source, 'whatsapp_sair');
  const l = mg.listConsents(1, leitor, { status: 'revogado' });
  assert.ok(l.list.some((x) => x.id === c));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'marketing.consentimento_revogado' AND entity_id = ?").get(String(c)));
});

test('Envio de campanha: só administrador, só quem autorizou e travas limitadas aos padrões do motor de Disparos', () => {
  const camp = mkt.createCampaign(1, gestor, { name: 'Verão', channel: 'whatsapp', code: 'VERAO' });
  const sim = customer(1, 'Bruno Autorizou', '5565992220001', 1); chat('5565992220001', 'Bruno');
  const nao = customer(1, 'Carla Sem Autorizacao', '5565992220002', 0); chat('5565992220002', 'Carla');
  const saiu = customer(1, 'Davi Saiu', '5565992220003', 1); chat('5565992220003', 'Davi');
  db.prepare('INSERT OR REPLACE INTO broadcast_optout (chat_id, at) VALUES (?, ?)').run('5565992220003@s.whatsapp.net', t0);
  const s = seg.createSegment(1, admin, { name: 'Todos PF', filters: { type: 'pf' } });
  const pv = mg.previewSend(1, admin, { segment_id: s.id });
  assert.ok(pv.no_segmento >= 3); assert.equal(pv.recebem, 1);
  deny(() => mg.createSend(1, gestor, { campaign_id: camp.id, segment_id: s.id, bodies: 'Oi', send_at: '2099-01-01T10:00' }), /administrador/);
  deny(() => mg.previewSend(1, leitor, { segment_id: s.id }), /administrador/);
  assert.throws(() => mg.createSend(2, outra, { campaign_id: camp.id, segment_id: s.id, bodies: 'Oi', send_at: '2099-01-01T10:00' }), (e) => e.status === 404);
  const env = mg.createSend(1, admin, { campaign_id: camp.id, segment_id: s.id, bodies: ['Olá {primeiro_nome}, promoção de verão!'], send_at: '2099-01-01T10:00', daily_limit: 5000, min_delay: 1, max_delay: 2, batch_size: 500, batch_pause: 0, hour_start: 0, hour_end: 24 });
  const b = db.prepare('SELECT * FROM broadcasts WHERE id = ?').get(env.broadcast_id);
  assert.equal(b.daily_limit, 400); assert.equal(b.min_delay, 25); assert.ok(b.max_delay >= 60); assert.equal(b.batch_size, 40); assert.equal(b.batch_pause, 10);
  assert.equal(b.hour_start, 8); assert.equal(b.hour_end, 20); assert.equal(b.optout_footer, 1); assert.equal(b.status, 'agendado');
  const aud = JSON.parse(b.audience);
  assert.equal(aud.require_consent, true); assert.equal(aud.campaign_id, camp.id);
  // o motor de Disparos monta a lista: só quem autorizou e não saiu
  assert.equal(bc.audienceCount(aud), 1);
  const ids = seg.segmentChatIds(1, s.id, aud);
  assert.deepEqual(ids.filter((j) => j.startsWith('5565992220')).map((j) => j.slice(0, 13)), ['5565992220001']);
  // sem consentimento obrigatório (Disparo comum) continua como antes
  assert.ok(seg.segmentChatIds(1, s.id).length >= 2);
  void sim; void nao; void saiu;
  const list = mg.listSends(1, leitor);
  assert.equal(list.list[0].campaign_name, 'Verão'); assert.equal(list.safe.daily_limit, 400);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'marketing.envio_agendado'").get());
});

test('Indicação: programa sem benefício não liga, código, captura automática, conversão e aprovação pela alçada', () => {
  assert.throws(() => mg.saveProgram(1, gestor, { active: 1 }), { code: 'BENEFICIO_OBRIGATORIO' });
  deny(() => mg.saveProgram(1, leitor, { active: 0 }));
  const p = mg.saveProgram(1, gestor, { active: 1, benefit_kind: 'valor', benefit_value: '50,00', conditions: 'Vale no primeiro contrato do indicado' });
  assert.equal(p.benefit_cents, 5000); assert.equal(p.active, 1);
  const ind = customer(1, 'Elisa Indicadora', '5565993330001');
  const code = mg.referrerCode(1, atendente, ind).code;
  assert.match(code, /^IND-[A-Z2-9]{5}$/);
  assert.equal(mg.referrerCode(1, atendente, ind).code, code, 'código fixo por cliente');
  // autoindicação pelo próprio WhatsApp é ignorada
  const own = chat('5565993330001', 'Elisa');
  assert.equal(mg.captureReferral(own, `Oi, meu código ${code}`), null);
  // indicado chega pelo WhatsApp com o código
  const jid = chat('5565993330002', 'Fábio Indicado');
  mkt.captureChat(jid, `Olá! Vim pela indicação ${code}`);
  const rid = mg.captureReferral(jid, `Olá! Vim pela indicação ${code}`);
  assert.ok(rid);
  assert.equal(db.prepare("SELECT channel FROM mkt_origins WHERE subject_type = 'conversa' AND subject_id = ?").pluck().get(jid), 'indicacao');
  assert.equal(mg.captureReferral(jid, `de novo ${code}`), null, 'não duplica');
  assert.throws(() => mg.createReferral(1, atendente, { code, referred_name: 'Fábio', referred_phone: '65993330002' }), { code: 'JA_INDICADO' });
  assert.throws(() => mg.createReferral(1, atendente, { referrer_customer_id: ind, referred_customer_id: ind }), { code: 'AUTOINDICACAO' });
  // ainda sem contrato
  assert.equal(mg.listReferrals(1, leitor).list.find((x) => x.id === rid).status, 'indicado');
  const fab = customer(1, 'Fábio Indicado', '5565993330002');
  rental(1, fab, { endAt: t0 + 86400 * 5, createdAt: Math.floor(Date.now() / 1000) + 10 }); // 137: contrato DEPOIS da indicação pelo relógio de agora (com t0 o teste falhava quando a suíte demorava mais de 10 s até aqui)
  const r = mg.listReferrals(1, leitor).list.find((x) => x.id === rid);
  assert.equal(r.status, 'convertido'); assert.equal(r.benefit_cents, 5000); assert.equal(r.referred_customer_id, fab);
  // aprovar: só quem tem "aprovar desconto"; o Lion nunca
  deny(() => mg.approveBenefit(1, gestor, rid, {}), /aprovar desconto/);
  deny(() => mg.approveBenefit(1, lion, rid, {}));
  assert.throws(() => mg.decideReferral(1, gestor, rid, { action: 'conceder', note: 'x' }), { code: 'SITUACAO_INVALIDA' });
  const ap = mg.approveBenefit(1, aprovador, rid, { note: 'ok' });
  assert.equal(ap.status, 'beneficio_aprovado');
  assert.throws(() => mg.decideReferral(1, gestor, rid, { action: 'conceder' }), { code: 'ONDE_OBRIGATORIO' });
  assert.equal(mg.decideReferral(1, gestor, rid, { action: 'conceder', note: 'desconto na fatura 10' }).status, 'beneficio_concedido');
  // indicação manual: quem registrou e não é administrador não aprova a própria (segregação das alçadas)
  const ind2 = customer(1, 'Gil Indicador', '5565993330003');
  const g = customer(1, 'Hugo Novo', '5565993330004');
  const manual = mg.createReferral(1, aprovador, { referrer_customer_id: ind2, referred_customer_id: g, note: 'falou na loja' });
  rental(1, g, { endAt: t0 + 86400, createdAt: Math.floor(Date.now() / 1000) + 20 }); // 189: contrato DEPOIS da indicação pelo relógio de agora (com t0 + 20 o teste falhava quando a suíte levava mais de 20 s até aqui, como na linha da 137 acima)
  assert.equal(mg.listReferrals(1, leitor).list.find((x) => x.id === manual.id).status, 'convertido');
  assert.throws(() => mg.approveBenefit(1, aprovador, manual.id, {}), (e) => e.status === 403 && /Segregação/.test(e.message));
  // isolamento
  assert.throws(() => mg.approveBenefit(2, outra, manual.id, {}), (e) => e.status === 404);
  assert.equal(mg.listReferrals(2, outra).list.length, 0);
  assert.ok(alc.myQueue(1, admin).some((x) => x.tipo === 'indicacao' && x.ref_id === manual.id), 'aparece na fila das alçadas');
});

test('Cupom: aplicar passa pela alçada (2 etapas = continua sugerido até a última)', () => {
  const lv = alc.createLevel(1, admin, { name: 'Aprovadores de desconto', perm: 'marketing.desconto.aprovar' });
  alc.createRule(1, admin, { tipo: 'desconto', min_cents: 0, max_cents: null, level1_id: lv.id, level2_id: lv.id, aprovacoes: 2 });
  mkt.createCoupon(1, gestor, { code: 'DUAS', kind: 'valor', value: '30,00', valid_from: '2020-01-01', valid_until: '2099-12-31' });
  const cust = customer(1, 'Iara Cupom', '5565994440001');
  const use = mkt.registerUse(1, gestor, { code: 'DUAS', customer_id: cust, base: '300,00', category_id: '' });
  const r1 = mkt.decideUse(1, aprovador, use.id, { status: 'aplicado' });
  assert.equal(r1.status, 'sugerido'); assert.equal(r1.alcada.concluida, false);
  assert.throws(() => mkt.decideUse(1, aprovador, use.id, { status: 'aplicado' }), { code: 'JA_APROVOU' });
  const r2 = mkt.decideUse(1, admin, use.id, { status: 'aplicado' });
  assert.equal(r2.status, 'aplicado');
  assert.equal(mkt.useApproval(1, leitor, use.id).regra.tipo, 'desconto');
});

test('NPS automático: desligado por padrão, horário, limite, espaçamento, SAIR e um convite por contrato', async () => {
  // 12h em Cuiabá (UTC−4) de um dia futuro
  const d = new Date(); d.setUTCDate(d.getUTCDate() + 2); d.setUTCHours(16, 0, 0, 0);
  const T = Math.floor(d.getTime() / 1000);
  const sent = [];
  const deps = { now: T, send: async (jid, text) => { sent.push({ jid, text }); return `msg-${sent.length}`; }, connected: async () => true, siteUrl: async () => 'https://www.aluguenasal.com.br/minha-conta', gapMs: [1000, 1000] };
  assert.deepEqual(await mg.npsTick(deps), { skipped: 'desligado' });
  assert.throws(() => mg.saveNpsSettings(2, outra, { enabled: 1 }), { code: 'SO_EMPRESA_DO_SITE' });
  assert.throws(() => mg.saveNpsSettings(1, gestor, { enabled: 1, message: 'sem link' }), { code: 'LINK_OBRIGATORIO' });
  deny(() => mg.saveNpsSettings(1, leitor, { enabled: 1 }));
  mg.saveNpsSettings(1, gestor, { enabled: 1, delay_hours: 2, daily_limit: 2, hour_start: 9, hour_end: 19 });
  db.prepare('UPDATE mkt_nps_settings SET enabled_at = ? WHERE company_id = 1').run(T - 3 * 86400);
  const k1 = customer(1, 'João Devolveu', '5565995550001'); const j1 = chat('5565995550001', 'João');
  const k2 = customer(1, 'Lia Saiu', '5565995550002'); const j2 = chat('5565995550002', 'Lia');
  const k3 = customer(1, 'Mia Sem Conversa', '5565995550003');
  const k4 = customer(1, 'Nil Ainda Nao', '5565995550004'); chat('5565995550004', 'Nil');
  const old = customer(1, 'Osmar Antigo', '5565995550005'); chat('5565995550005', 'Osmar');
  const c1 = rental(1, k1, { endAt: T - 86400, chatId: j1 });
  rental(1, k2, { endAt: T - 80000, chatId: j2 });
  rental(1, k3, { endAt: T - 70000 });
  rental(1, k4, { endAt: T - 3600 }); // devolveu há 1h: espera 2h
  rental(1, old, { endAt: T - 5 * 86400 }); // terminou antes de ligar
  rental(1, k1, { endAt: T - 60000, status: 'emitido' }); // contrato não aceito
  db.prepare('INSERT OR REPLACE INTO broadcast_optout (chat_id, at) VALUES (?, ?)').run(j2, T - 100);
  // fora do horário
  assert.deepEqual(await mg.npsTick({ ...deps, now: T - 10 * 3600 }), { skipped: 'fora_do_horario' });
  // disparo em andamento: espera
  const bid = Number(db.prepare("INSERT INTO broadcasts (name, bodies, audience, send_at, status, created_at) VALUES ('x', '[]', '{}', 0, 'enviando', 0)").run().lastInsertRowid);
  assert.deepEqual(await mg.npsTick(deps), { skipped: 'disparo_em_andamento' });
  db.prepare("UPDATE broadcasts SET status = 'concluido' WHERE id = ?").run(bid);
  assert.deepEqual(await mg.npsTick({ ...deps, connected: async () => false }), { skipped: 'whatsapp_desconectado' });
  mg._resetNpsPacing();
  const r1 = await mg.npsTick(deps);
  assert.equal(r1.contract_id, c1.kid);
  assert.equal(sent.length, 1); assert.equal(sent[0].jid, j1);
  assert.match(sent[0].text, /João/); assert.match(sent[0].text, /minha-conta/); assert.match(sent[0].text, /responda SAIR/);
  assert.deepEqual(await mg.npsTick(deps), { skipped: 'espacamento' });
  mg._resetNpsPacing();
  const r2 = await mg.npsTick(deps); // Lia saiu e Mia não tem conversa: pulados; ninguém mais pronto
  assert.deepEqual(r2, { skipped: 'nenhum_contrato' });
  const inv = mg.listNpsInvites(1, leitor);
  const by = Object.fromEntries(inv.list.map((x) => [x.customer_name, x]));
  assert.equal(by['Lia Saiu'].status, 'pulado'); assert.match(by['Lia Saiu'].reason, /SAIR/);
  assert.equal(by['Mia Sem Conversa'].reason, 'sem conversa no WhatsApp');
  assert.ok(!by['Nil Ainda Nao'] && !by['Osmar Antigo']);
  assert.equal(inv.count.enviados, 1);
  // mais tarde Nil fica pronto, mas o limite do dia (2) conta só os enviados: ainda cabe 1
  mg._resetNpsPacing();
  const r3 = await mg.npsTick({ ...deps, now: T + 7200 });
  assert.ok(r3.sent);
  mg._resetNpsPacing();
  rental(1, customer(1, 'Pia Extra', '5565995550006'), { endAt: T - 50000, chatId: chat('5565995550006', 'Pia') });
  assert.deepEqual(await mg.npsTick({ ...deps, now: T + 7300 }), { skipped: 'limite_do_dia' });
  // o convite vale para o SAIR (src/broadcast.js) e o SAIR revoga a autorização
  db.prepare('UPDATE customers SET consent_marketing = 1 WHERE id = ?').run(k1);
  db.prepare('UPDATE mkt_nps_invites SET sent_at = ? WHERE chat_id = ?').run(Math.floor(Date.now() / 1000) - 60, j1);
  const ok = await bc.handleOptOut({ id: j1 }, { body: 'SAIR' }, false);
  assert.equal(ok, true);
  assert.ok(db.prepare('SELECT 1 FROM broadcast_optout WHERE chat_id = ?').get(j1));
  assert.equal(db.prepare('SELECT consent_marketing FROM customers WHERE id = ?').pluck().get(k1), 0);
});

test('Calendário editorial: gerenciar cria, leitor só vê, campanha de outra empresa recusada', () => {
  const camp = mkt.createCampaign(1, gestor, { name: 'Black Friday', channel: 'instagram' });
  const campOutra = mkt.createCampaign(2, outra, { name: 'Da outra', channel: 'instagram' });
  deny(() => mg.createEditorial(1, leitor, { date: '2026-12-20', channel: 'instagram', title: 'Post' }));
  assert.throws(() => mg.createEditorial(1, gestor, { date: '2026-12-20', channel: 'tiktok', title: 'Post' }), { code: 'CANAL_INVALIDO' });
  assert.throws(() => mg.createEditorial(1, gestor, { date: '2026-12-20', channel: 'instagram', title: 'Post', campaign_id: campOutra.id }), { code: 'CAMPANHA_INVALIDA' });
  const e = mg.createEditorial(1, gestor, { date: '2026-12-20', channel: 'instagram', title: 'Carrossel de Natal', campaign_id: camp.id, owner_id: 3 });
  assert.equal(e.status, 'ideia'); assert.equal(e.campaign_name, 'Black Friday'); assert.equal(e.owner_name, 'U3');
  assert.throws(() => mg.updateEditorial(1, gestor, e.id, { link: 'javascript:alert(1)' }), { code: 'LINK_INVALIDO' });
  const u = mg.updateEditorial(1, gestor, e.id, { status: 'publicado', link: 'https://instagram.com/p/x' });
  assert.equal(u.status, 'publicado');
  assert.equal(mg.listEditorial(1, leitor, { month: '2026-12' }).list.length, 1);
  assert.equal(mg.listEditorial(2, outra, { month: '2026-12' }).list.length, 0);
  assert.throws(() => mg.updateEditorial(2, outra, e.id, { status: 'cancelado' }), (x) => x.status === 404);
});

test('Pré-cadastro do site: origem pela página (utm_*) e autorização opcional com evidência', () => {
  const c = customer(1, 'Quésia Site', '5565996660001');
  mg.onSignup({ companyId: 1, audience: 'cliente', customerId: c, page: 'https://www.aluguenasal.com.br/minha-conta?utm_source=instagram&utm_campaign=ferias-julho', optin: true });
  const o = db.prepare("SELECT * FROM mkt_origins WHERE company_id = 1 AND subject_type = 'cliente' AND subject_id = ?").get(String(c));
  assert.equal(o.channel, 'instagram'); assert.equal(o.utm_campaign, 'ferias-julho'); assert.equal(o.method, 'automatico');
  assert.equal(db.prepare('SELECT consent_marketing FROM customers WHERE id = ?').pluck().get(c), 1);
  assert.equal(mg.consentHistory(1, leitor, c)[0].source, 'site_precadastro');
  const c2 = customer(1, 'Rui Sem Caixa', '5565996660002');
  mg.onSignup({ companyId: 1, audience: 'cliente', customerId: c2, page: null, optin: false });
  assert.equal(db.prepare('SELECT consent_marketing FROM customers WHERE id = ?').pluck().get(c2), 0);
  assert.equal(db.prepare("SELECT channel FROM mkt_origins WHERE subject_type = 'cliente' AND subject_id = ?").pluck().get(String(c2)), 'site');
});

test('Rotas: 403 sem permissão, 404 de outra empresa, ROI no relatório', async () => {
  assert.equal((await http(2, 'GET', '/api/marketing/consentimentos')).status, 403);
  assert.equal((await http(4, 'GET', '/api/marketing/consentimentos')).status, 200);
  assert.equal((await http(4, 'POST', '/api/marketing/calendario', { date: '2026-12-21', channel: 'site', title: 'x' })).status, 403);
  assert.equal((await http(3, 'POST', '/api/marketing/envios', {})).status, 403);
  assert.equal((await http(5, 'POST', '/api/marketing/indicacoes/1/decidir', { action: 'cancelar', note: 'x' })).status, 404);
  const g = await (await http(4, 'GET', '/api/marketing/crescimento')).json();
  assert.equal(g.can_manage, false); assert.equal(g.nps_ligado, true);
  const rep = await (await http(4, 'GET', '/api/marketing/relatorio')).json();
  assert.ok(rep.campaigns.every((c) => 'roi_pct' in c));
});
