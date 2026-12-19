// Marketing: origem automática dos leads (utm_*/cupom no endereço da página do chat e dos formulários do site, código
// na 1ª mensagem do WhatsApp), marcação manual que substitui a automática, cupom com validade, categoria e limite de
// usos (desconto só SUGERIDO), custo por lead = investido ÷ leads, relatório com pedidos/contratos/receita por origem,
// isolamento entre empresas e permissões (gerenciar só de pessoas; o Lion só consulta).
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-marketing-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, mkt, perms, chats, dash, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2); // tem crm.editar por padrão: marca origem, mas não vê nem mexe em cupom
const gestor = U(3, 'agent', 1, '["marketing.gerenciar"]');
const leitor = U(4, 'agent', 1, '["marketing.ver"]');
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
let catEco, catSuv, catOutra, entA;
const t0 = Math.floor(Date.now() / 1000);

function resv(cid, code, { chat_id = null, customer_id = null, status = 'solicitada', total = 100000, category_id = null, origin = 'atendente' } = {}) {
  return Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, chat_id, customer_id, category_id, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'Cliente Teste', ?, ?, ?, '{}', '{}', 'h', ?, 'user', ?, ?)`).run(cid, code, status, origin, chat_id, customer_id, category_id, total, t0, t0).lastInsertRowid);
}
const deny = (fn, re = /permiss|Lion|pessoas/i) => assert.throws(fn, (e) => e.status === 403 && re.test(e.message));

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  await import('../src/webchat.js');
  mkt = await import('../src/marketing.js');
  perms = await import('../src/core/permissions.js');
  chats = await import('../src/chats.js');
  dash = await import('../src/lion/dashboard.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 1, 'agent'], [5, 2, 'admin']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, cid);
    db.prepare('UPDATE users SET name = ?, role = ?, company_id = ? WHERE id = ?').run(`U${id}`, role, cid, id);
  }
  const cat = (cid, code, name) => Number(db.prepare('INSERT INTO vehicle_categories (company_id, code, name) VALUES (?, ?, ?)').run(cid, code, name).lastInsertRowid);
  catEco = cat(1, 'ECO', 'Econômico'); catSuv = cat(1, 'SUV', 'SUV'); catOutra = cat(2, 'ECO', 'Econômico');
  entA = db.prepare('SELECT id FROM legal_entities WHERE company_id = 1 AND is_default = 1').pluck().get()
    || Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Ltda', '11222333000181', 1, 1, 0, 0)").run().lastInsertRowid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: atendente.user, 3: gestor.user, 4: leitor.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/marketing', mkt.marketingRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

test('Marketing: migração 065, permissões novas e marketing.gerenciar só de pessoas', () => {
  for (const t of ['mkt_campaigns', 'mkt_coupons', 'mkt_coupon_uses', 'mkt_origins']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t), t);
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '065_marketing_campanhas'").get());
  assert.ok(perms.PERMISSIONS['marketing.ver'] && perms.PERMISSIONS['marketing.gerenciar']);
  assert.ok(perms.HUMAN_ONLY.has('marketing.gerenciar'));
  assert.equal(perms.can(lion, 'marketing.gerenciar'), false);
  assert.equal(perms.can(lion, 'marketing.ver'), false);
});

test('Marketing: campanha com link UTM (e ?cupom= do cupom ligado) e código único entre campanha e cupom', () => {
  const c = mkt.createCampaign(1, gestor, { name: 'Natal 2026', channel: 'instagram', starts_at: '2026-12-01', ends_at: '2026-12-31', budget: '1.000,00', code: 'natal' });
  assert.equal(c.code, 'NATAL');
  assert.equal(c.budget_cents, 100000);
  const u = new URL(c.link);
  assert.equal(u.searchParams.get('utm_source'), 'instagram');
  assert.equal(u.searchParams.get('utm_medium'), 'social');
  assert.equal(u.searchParams.get('utm_campaign'), 'natal');
  assert.equal(c.whatsapp_text, 'CUPOM NATAL');
  // cupom com o mesmo código da própria campanha pode; de outra campanha não
  const cup = mkt.createCoupon(1, gestor, { code: 'NATAL', campaign_id: c.id, kind: 'pct', value: '10' });
  assert.equal(new URL(mkt.listCampaigns(1, leitor).find((x) => x.id === c.id).link).searchParams.get('cupom'), 'NATAL');
  assert.throws(() => mkt.createCampaign(1, gestor, { name: 'Outra', channel: 'google', code: 'NATAL' }), { code: 'CODIGO_EM_USO' });
  assert.throws(() => mkt.createCampaign(1, gestor, { name: 'Sem canal' }), { code: 'CANAL_INVALIDO' });
  assert.throws(() => mkt.createCampaign(1, gestor, { name: 'Datas', channel: 'google', starts_at: '2026-12-10', ends_at: '2026-12-01' }), { code: 'PERIODO_INVALIDO' });
  assert.ok(cup.id);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'marketing.campanha_criada' AND entity_id = ?").get(String(c.id)));
});

test('Marketing: origem automática por UTM/cupom no endereço da página (chat do site e formulário do site)', () => {
  const camp = mkt.createCampaign(1, gestor, { name: 'Google Ads Verão', channel: 'google', code: 'VERAO', utm_campaign: 'verao-2027' });
  // leitura do endereço
  assert.equal(mkt.parseUrl(1, 'https://www.aluguenasal.com.br/reservar.html?utm_source=google&utm_campaign=verao-2027').campaign_id, camp.id);
  assert.equal(mkt.parseUrl(1, 'https://www.aluguenasal.com.br/?utm_source=ig&utm_medium=social').channel, 'instagram');
  assert.equal(mkt.parseUrl(1, 'https://www.aluguenasal.com.br/?gclid=abc').channel, 'google');
  assert.equal(mkt.parseUrl(1, 'https://www.google.com/').channel, 'google');
  assert.equal(mkt.parseUrl(1, 'https://www.aluguenasal.com.br/'), null, 'endereço sem parâmetro não inventa origem');
  assert.match(mkt.parseUrl(1, 'https://www.aluguenasal.com.br/?cupom=XPTO1').detail, /não cadastrado: XPTO1/);
  // chat do site: a página onde o chat abriu (gravada pelo webchat) traz ?cupom=NATAL
  db.prepare("INSERT INTO webchat_sessions (chat_id, token_hash, name, page, consent_at, created_at, last_seen) VALUES ('wabc@web', 'h1', 'Visitante', 'https://www.aluguenasal.com.br/reservar.html?cupom=natal&utm_source=instagram', ?, ?, ?)").run(t0, t0, t0);
  chats.recordMessage({ chatId: 'wabc@web', name: 'Visitante', incoming: true, message: { id: 'm-web-1', from_me: 0, type: 'text', body: 'Oi, quero alugar', ts: t0 } });
  const o = db.prepare("SELECT * FROM mkt_origins WHERE subject_type = 'conversa' AND subject_id = 'wabc@web'").get();
  assert.equal(o.method, 'automatico');
  assert.equal(o.channel, 'instagram');
  assert.equal(o.coupon_id, db.prepare("SELECT id FROM mkt_coupons WHERE code = 'NATAL'").pluck().get());
  assert.match(o.evidence, /cupom NATAL/);
  assert.equal(o.utm_source, 'instagram');
  // chat do site sem parâmetros: canal site (fato), sem campanha
  db.prepare("INSERT INTO webchat_sessions (chat_id, token_hash, name, page, consent_at, created_at, last_seen) VALUES ('wdef@web', 'h2', 'V2', 'https://www.aluguenasal.com.br/', ?, ?, ?)").run(t0, t0, t0);
  chats.recordMessage({ chatId: 'wdef@web', name: 'V2', incoming: true, message: { id: 'm-web-2', from_me: 0, type: 'text', body: 'Olá', ts: t0 } });
  const o2 = db.prepare("SELECT * FROM mkt_origins WHERE subject_id = 'wdef@web'").get();
  assert.equal(o2.channel, 'site'); assert.equal(o2.campaign_id, null);
  // formulário do site (portal_requests.page) é varrido ao abrir a tela/relatório
  db.prepare("INSERT INTO portal_requests (company_id, protocol, audience, type, name, data, access_key_hash, page, created_at, updated_at) VALUES (1, 'SOL-000077', 'cliente', 'orcamento_pj', 'Empresa X', '{}', 'k', 'https://www.aluguenasal.com.br/cliente.html?utm_source=google&utm_campaign=verao-2027', ?, ?)").run(t0, t0);
  const list = mkt.listOrigins(1, leitor, {});
  const sol = list.list.find((x) => x.subject_type === 'solicitacao');
  assert.equal(sol.campaign_id, camp.id); assert.equal(sol.channel, 'google');
});

test('Marketing: origem automática pelo código na 1ª mensagem do WhatsApp, sem sobrescrever; manual substitui', () => {
  const jid = '5565999990001@s.whatsapp.net';
  chats.recordMessage({ chatId: jid, phone: '5565999990001', name: 'Cliente WA', incoming: true, message: { id: 'm-wa-1', from_me: 0, type: 'text', body: 'Oi! Vi no Instagram, CUPOM NATAL vale?', ts: t0 } });
  let o = db.prepare("SELECT * FROM mkt_origins WHERE subject_type = 'conversa' AND subject_id = ?").get(jid);
  assert.equal(o.channel, 'instagram'); // canal da campanha do cupom
  assert.match(o.evidence, /primeira mensagem/);
  // a mensagem montada pelo formulário de reserva do site (*Cupom:* NATAL)
  assert.equal(mkt.parseText(1, 'Olá! Quero fazer uma *reserva* pelo site.\n*Cupom:* natal').coupon_id, o.coupon_id);
  assert.equal(mkt.parseText(1, 'Olá! Vim pelo site da SAL.').channel, 'site');
  assert.equal(mkt.parseText(1, 'Bom dia, quero um carro'), null);
  // outra conversa sem código: canal de entrada WhatsApp
  const jid2 = '5565999990002@s.whatsapp.net';
  chats.recordMessage({ chatId: jid2, phone: '5565999990002', name: 'Sem código', incoming: true, message: { id: 'm-wa-2', from_me: 0, type: 'text', body: 'Bom dia', ts: t0 } });
  assert.equal(db.prepare("SELECT channel FROM mkt_origins WHERE subject_id = ?").pluck().get(jid2), 'whatsapp');
  // grupos não viram lead
  chats.recordMessage({ chatId: '123@g.us', name: 'Grupo', incoming: true, message: { id: 'm-g-1', from_me: 0, type: 'text', body: 'CUPOM NATAL', ts: t0 } });
  assert.equal(db.prepare("SELECT 1 FROM mkt_origins WHERE subject_id = '123@g.us'").get(), undefined);
  // automática nunca sobrescreve
  assert.equal(mkt.captureChat(jid, 'Vim pelo site'), false);
  // manual (atendente com crm.editar) substitui e fica no audit
  const m = mkt.setOrigin(1, atendente, { subject_type: 'conversa', subject_id: jid2, channel: 'indicacao', detail: 'indicado pelo cliente João' });
  assert.equal(m.channel, 'indicacao'); assert.equal(m.method, 'manual');
  assert.throws(() => mkt.setOrigin(1, atendente, { subject_type: 'conversa', subject_id: jid2, channel: 'indicacao' }), { code: 'DETALHE_OBRIGATORIO' });
  const a = db.prepare("SELECT detail FROM audit_log WHERE action = 'marketing.origem_marcada' ORDER BY id DESC").pluck().get();
  assert.match(a, /"antes":\{"canal":"whatsapp"/);
  assert.doesNotMatch(a, /João/, 'detalhe livre (dado pessoal) não vai para o audit');
  o = db.prepare("SELECT * FROM mkt_origins WHERE subject_id = ?").get(jid2);
  assert.equal(mkt.captureChat(jid2, 'CUPOM NATAL'), false);
  assert.equal(db.prepare("SELECT channel FROM mkt_origins WHERE subject_id = ?").pluck().get(jid2), 'indicacao');
});

test('Marketing: cupom com validade, categoria e limite de usos; desconto só sugerido; cancelar libera o limite', () => {
  const day = mkt.today();
  const past = '2020-01-01';
  const c = mkt.createCoupon(1, gestor, { code: 'suv50', kind: 'valor', value: '50,00', valid_from: past, valid_until: '2099-12-31', max_uses: 1, category_ids: [catSuv] });
  assert.equal(c.code, 'SUV50'); assert.equal(c.state, 'valido'); assert.deepEqual(c.categories, ['SUV']);
  const rSuv = resv(1, 'R-9001', { category_id: catSuv, total: 30000 });
  const rEco = resv(1, 'R-9002', { category_id: catEco, total: 30000 });
  const rSuv2 = resv(1, 'R-9003', { category_id: catSuv, total: 3000 });
  assert.deepEqual(mkt.validateCoupon(1, leitor, { code: 'SUV50', reservation_id: rEco }).reasons, ['Categoria do carro fora do cupom']);
  const v = mkt.validateCoupon(1, leitor, { code: 'suv50', reservation_id: rSuv });
  assert.equal(v.ok, true); assert.equal(v.discount_cents, 5000); assert.match(v.note, /SUGERIDO/);
  assert.equal(mkt.validateCoupon(1, leitor, { code: 'SUV50', reservation_id: rSuv2 }).discount_cents, 3000, 'valor nunca passa do total');
  const use = mkt.registerUse(1, gestor, { code: 'SUV50', reservation_id: rSuv });
  assert.equal(use.status, 'sugerido'); assert.equal(use.discount_cents, 5000);
  assert.equal(db.prepare('SELECT total_cents FROM reservation_requests WHERE id = ?').pluck().get(rSuv), 30000, 'o preço do pedido não muda');
  // o pedido sem origem ganhou a do cupom (registrado pela equipe)
  assert.equal(db.prepare("SELECT method FROM mkt_origins WHERE subject_type = 'reserva' AND subject_id = ?").pluck().get(String(rSuv)), 'manual');
  // limite atingido
  assert.throws(() => mkt.registerUse(1, gestor, { code: 'SUV50', reservation_id: rSuv2 }), (e) => e.code === 'CUPOM_INVALIDO' && /Limite/.test(e.message));
  assert.throws(() => mkt.decideUse(1, gestor, use.id, { status: 'cancelado' }), { code: 'MOTIVO_OBRIGATORIO' });
  mkt.decideUse(1, gestor, use.id, { status: 'cancelado', note: 'cliente desistiu' });
  assert.equal(mkt.registerUse(1, gestor, { code: 'SUV50', reservation_id: rSuv2 }).discount_cents, 3000);
  const u2 = mkt.listUses(1, leitor, {}).find((x) => x.reservation_id === rSuv2);
  // 098: aplicar exige "Marketing: aprovar desconto" (alçada); quem só gerencia não aprova
  deny(() => mkt.decideUse(1, gestor, u2.id, { status: 'aplicado' }), /aprovar desconto/);
  assert.equal(mkt.decideUse(1, admin, u2.id, { status: 'aplicado' }).status, 'aplicado');
  assert.throws(() => mkt.decideUse(1, gestor, u2.id, { status: 'cancelado', note: 'x' }), { code: 'JA_DECIDIDO' });
  // validade
  const venc = mkt.createCoupon(1, gestor, { code: 'VELHO10', kind: 'pct', value: '10', valid_from: past, valid_until: '2020-12-31' });
  assert.equal(venc.state, 'vencido');
  assert.deepEqual(mkt.validateCoupon(1, leitor, { code: 'VELHO10', base: '100' }).reasons, ['Vencido']);
  const fut = mkt.createCoupon(1, gestor, { code: 'FUTURO5', kind: 'pct', value: '5', valid_from: '2099-01-01' });
  assert.equal(fut.state, 'futuro');
  assert.equal(mkt.validateCoupon(1, leitor, { code: 'FUTURO5', base: '100', date: '2099-01-02' }).discount_cents, 500);
  assert.ok(day);
  assert.throws(() => mkt.createCoupon(1, gestor, { code: 'X1', kind: 'pct', value: '10' }), { code: 'CODIGO_INVALIDO' });
  assert.throws(() => mkt.createCoupon(1, gestor, { code: 'PCT200', kind: 'pct', value: '200' }), { code: 'DESCONTO_INVALIDO' });
  assert.throws(() => mkt.createCoupon(1, gestor, { code: 'SUV50', kind: 'pct', value: '10' }), { code: 'CODIGO_EM_USO' });
  assert.throws(() => mkt.updateCoupon(1, gestor, c.id, { code: 'NOVOCOD' }), { code: 'CUPOM_USADO' });
});

test('Marketing: custo por lead = investido ÷ leads e relatório com pedidos, contratos e receita por origem', () => {
  const camp = mkt.createCampaign(1, gestor, { name: 'Panfletos', channel: 'outro', budget: '300', code: 'PANFLETO' });
  // 3 leads da campanha (conversas novas com o código na 1ª mensagem)
  for (const n of [11, 12, 13]) {
    chats.recordMessage({ chatId: `55659999900${n}@s.whatsapp.net`, phone: `55659999900${n}`, name: `L${n}`, incoming: true, message: { id: `m-p-${n}`, from_me: 0, type: 'text', body: 'Peguei o panfleto, código PANFLETO', ts: t0 } });
  }
  // um deles virou pedido confirmado com contrato e fatura paga
  const rid = resv(1, 'R-9100', { chat_id: '5565999990011@s.whatsapp.net', status: 'confirmada', total: 45000 });
  db.prepare(`INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, template_version, status, data_json, html, sha256, total_cents, created_by, created_at, updated_at)
    VALUES (1, '9100', ?, 1, 'h', 1, 'aceito', '{}', '<p>x</p>', 's', 45000, 1, ?, ?)`).run(rid, t0, t0);
  db.prepare(`INSERT INTO invoices (company_id, entity_id, number, customer_name, customer_doc, reservation_id, issue_date, due_date, status, subtotal_cents, total_cents, data_json, html, sha256, created_at, updated_at)
    VALUES (1, ?, 9100, 'Cliente', '52998224725', ?, ?, ?, 'paga', 45000, 45000, '{}', '<p>x</p>', 's', ?, ?)`).run(entA, rid, mkt.today(), mkt.today(), t0, t0);
  // pedido sem origem nenhuma
  resv(1, 'R-9101', { total: 1000 });
  const r = mkt.report(1, leitor, {});
  const pc = r.campaigns.find((x) => x.id === camp.id);
  assert.equal(pc.leads, 3);
  assert.equal(pc.investido_cents, 30000);
  assert.equal(pc.cpl_cents, 10000, 'R$ 300 ÷ 3 leads = R$ 100');
  assert.equal(pc.pedidos, 1); assert.equal(pc.confirmadas, 1); assert.equal(pc.contratos, 1); assert.equal(pc.conversoes, 1);
  assert.equal(pc.custo_conversao_cents, 30000);
  assert.equal(pc.valor_confirmadas_cents, 45000); assert.equal(pc.faturado_cents, 45000); assert.equal(pc.recebido_cents, 45000);
  const outro = r.channels.find((x) => x.key === 'outro');
  assert.ok(outro.leads >= 3 && outro.recebido_cents === 45000);
  const none = r.channels.find((x) => x.key === 'sem_origem');
  assert.ok(none.pedidos >= 1, 'pedido sem origem aparece como "Sem origem registrada"');
  assert.equal(r.channels[r.channels.length - 1].key, 'sem_origem');
  // campanha sem leads: custo por lead "—" (null), nada estimado
  const vazia = mkt.createCampaign(1, gestor, { name: 'Rádio', channel: 'outro', budget: '500' });
  assert.equal(mkt.report(1, leitor, {}).campaigns.find((x) => x.id === vazia.id).cpl_cents, null);
  // pedidos sem origem listados para marcar; marcando, sai da lista
  const lo = mkt.listOrigins(1, leitor, {});
  const p = lo.pending_reservations.find((x) => x.code === 'R-9101');
  assert.ok(p);
  mkt.setOrigin(1, gestor, { subject_type: 'reserva', subject_id: p.id, channel: 'licitacao' });
  assert.equal(mkt.listOrigins(1, leitor, {}).pending_reservations.some((x) => x.code === 'R-9101'), false);
  assert.ok(mkt.report(1, leitor, {}).channels.find((x) => x.key === 'licitacao').pedidos >= 1);
  const csv = mkt.reportCsv(1, leitor, {});
  assert.match(csv.body, /campanha;Panfletos;3;1;1;1;1;450,00;450,00;450,00;300,00;100,00/);
});

test('Marketing: isolamento entre empresas', async () => {
  const camp1 = mkt.listCampaigns(1, leitor)[0];
  assert.equal(mkt.listCampaigns(2, outra).length, 0);
  assert.equal(mkt.listCoupons(2, outra).length, 0);
  assert.throws(() => mkt.updateCampaign(2, outra, camp1.id, { name: 'invadida' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => mkt.createCoupon(2, outra, { code: 'NATAL', kind: 'pct', value: '5', campaign_id: camp1.id }), { code: 'CAMPANHA_INVALIDA' });
  assert.throws(() => mkt.createCoupon(2, outra, { code: 'ECO5', kind: 'pct', value: '5', category_ids: [catEco] }), { code: 'CATEGORIA_INVALIDA' });
  // o mesmo código pode existir em outra empresa, e o cupom da empresa 1 não vale na 2
  const c2 = mkt.createCoupon(2, outra, { code: 'NATAL', kind: 'pct', value: '5', category_ids: [catOutra] });
  assert.equal(c2.code, 'NATAL');
  assert.equal(mkt.validateCoupon(2, outra, { code: 'SUV50', base: '100' }).ok, false);
  const r1 = db.prepare("SELECT id FROM reservation_requests WHERE company_id = 1 LIMIT 1").pluck().get();
  assert.throws(() => mkt.validateCoupon(2, outra, { code: 'NATAL', reservation_id: r1 }), { code: 'PEDIDO_INVALIDO' });
  assert.throws(() => mkt.setOrigin(2, outra, { subject_type: 'reserva', subject_id: r1, channel: 'google' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => mkt.setOrigin(2, outra, { subject_type: 'conversa', subject_id: '5565999990001@s.whatsapp.net', channel: 'google' }), { code: 'NAO_ENCONTRADO' });
  const rep2 = mkt.report(2, outra, {});
  assert.equal(rep2.total.leads, 0); assert.equal(rep2.total.pedidos, 0);
  assert.equal(mkt.listOrigins(2, outra, {}).list.length, 0);
  const res = await fetch(`${base}/api/marketing/campanhas`, { headers: { 'x-user': '5' } });
  assert.deepEqual((await res.json()).list, []);
});

test('Marketing: permissões (ver, gerenciar, marcar origem) e o Lion só consulta', async () => {
  deny(() => mkt.listCampaigns(1, atendente));
  deny(() => mkt.createCampaign(1, leitor, { name: 'X', channel: 'google' }));
  deny(() => mkt.createCoupon(1, atendente, { code: 'ABC10', kind: 'pct', value: '10' }));
  deny(() => mkt.registerUse(1, leitor, { code: 'NATAL', base: '100', customer_id: 1 }));
  deny(() => mkt.createCampaign(1, lion, { name: 'X', channel: 'google' }));
  deny(() => mkt.setOrigin(1, lion, { subject_type: 'reserva', subject_id: 1, channel: 'google' }));
  deny(() => mkt.listOrigins(1, lion, {}));
  const s = mkt.summary(1, lion);
  assert.ok(s.campanhas_ativas >= 1 && s.leads_30d >= 1);
  assert.equal(mkt.meta(1, leitor).can_manage, false);
  assert.equal(mkt.meta(1, gestor).can_manage, true);
  assert.equal(mkt.meta(1, admin).can_manage, true);
  // rotas HTTP
  const get = (u, who) => fetch(`${base}/api/marketing${u}`, { headers: { 'x-user': who } });
  assert.equal((await get('/meta', '2')).status, 403);
  assert.equal((await get('/relatorio', '4')).status, 200);
  const post = await fetch(`${base}/api/marketing/cupons`, { method: 'POST', headers: { 'x-user': '4', 'content-type': 'application/json' }, body: JSON.stringify({ code: 'LEITOR1', kind: 'pct', value: 5 }) });
  assert.equal(post.status, 403);
  const csv = await get('/relatorio.csv', '4');
  assert.equal(csv.status, 200); assert.match(csv.headers.get('content-type'), /text\/csv/);
  // atendente marca origem pela rota (crm.editar), mas não vê o Marketing
  const r = db.prepare("SELECT id FROM reservation_requests WHERE code = 'R-9002'").pluck().get();
  const mark = await fetch(`${base}/api/marketing/origens`, { method: 'POST', headers: { 'x-user': '2', 'content-type': 'application/json' }, body: JSON.stringify({ subject_type: 'reserva', subject_id: r, channel: 'google' }) });
  assert.equal(mark.status, 200);
});

test('Marketing: cartão do Painel e auditoria', () => {
  const s = mkt.companySummary(1);
  assert.ok(dash.dashboard(1).operacao.marketing.campanhas_ativas >= 1, 'cartão do Painel');
  assert.equal(dash.dashboard(2).operacao.marketing.campanhas_ativas, 0, 'a outra empresa vê só o seu');
  assert.ok(s.cupons_validos >= 1);
  assert.equal(mkt.hasData(2), true);
  for (const a of ['marketing.cupom_criado', 'marketing.cupom_usado', 'marketing.cupom_aplicado', 'marketing.cupom_uso_cancelado', 'marketing.origem_marcada']) {
    assert.ok(db.prepare('SELECT 1 FROM audit_log WHERE action = ?').get(a), a);
  }
  // nada de dado pessoal no audit do uso de cupom
  const det = db.prepare("SELECT detail FROM audit_log WHERE action = 'marketing.cupom_usado'").pluck().all().join(' ');
  assert.doesNotMatch(det, /Cliente Teste/);
});
