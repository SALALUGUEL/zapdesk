// Atendimento rodada 3 (migração 112_atendimento_canais): horário de funcionamento e mensagem fora do horário POR
// CANAL (WhatsApp e chat do site), escrita pelo gestor (sem texto padrão; o rascunho marcado é recusado ao ligar),
// sem repetir para o mesmo cliente dentro do intervalo; canal sem regra segue o horário geral do robô. Etiquetas por
// equipe (setor), com as de outras equipes preservadas na conversa e filtro na lista. Permissão atendimento.gerir
// (HUMAN_ONLY), empresa 1 (outras: 404), Lion recusado. Sem WhatsApp (chat do site) e sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ate } from './apoio-espera.js';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-atd-canais-'));

let db, setSetting, ac, wc, chats, perms, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const ana = U(2); // atendente do setor A
const bia = U(3); // atendente do setor B
const outra = U(4, 'admin', 2);
const gerente = U(5, 'agent', 1, '["atendimento.gerir"]');
const semSetor = U(6);
const lion = { type: 'lion' };
let A; let B;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  ({ db, setSetting } = await import('../src/db.js'));
  wc = await import('../src/webchat.js');
  chats = await import('../src/chats.js');
  await import('../src/bot.js'); // o robô responde às conversas (chat do site, sem WhatsApp)
  await import('../src/lion/index.js');
  ac = await import('../src/atendimento-canais.js');
  perms = await import('../src/core/permissions.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid, role, p] of [[1, 1, 'admin', '[]'], [2, 1, 'agent', '[]'], [3, 1, 'agent', '[]'], [4, 2, 'admin', '[]'], [5, 1, 'agent', '["atendimento.gerir"]'], [6, 1, 'agent', '[]']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `ac${id}`, role, cid);
    db.prepare('UPDATE users SET role = ?, company_id = ?, permissions = ? WHERE id = ?').run(role, cid, p, id);
  }
  [A, B] = db.prepare('SELECT id FROM departments ORDER BY position LIMIT 2').all().map((d) => d.id);
  db.prepare('INSERT OR IGNORE INTO user_departments (user_id, department_id) VALUES (2, ?), (3, ?)').run(A, B);
  setSetting('hours_enabled', '0'); setSetting('lunch_enabled', '0'); setSetting('welcome_enabled', '0');
  wc.saveWebchatSettings({ origins: 'https://www.aluguenasal.com.br', enabled: true });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: ana.user, 3: bia.user, 4: outra.user, 5: gerente.user, 6: semSetor.user };
  app.use((req, res, next) => { req.user = users[req.get('x-user')]; next(); });
  const auth = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'login' }));
  app.use('/api/atendimento', ac.atendimentoCanaisRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { ac?.setTestDeps(); server?.close(); });
const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const hoje = () => ac.localDayHm(Date.now()).day;

test('permissões: atendente 403, outra empresa 404, Lion recusado; gerente pode; rota nova GET /api/atendimento/horarios', async () => {
  assert.equal((await call('GET', '/api/atendimento/horarios', 2)).status, 403);
  assert.equal((await call('PUT', '/api/atendimento/horarios/site', 2, { enabled: false })).status, 403);
  assert.equal((await call('GET', '/api/atendimento/horarios', 4)).status, 404);
  assert.equal((await call('GET', '/api/atendimento/etiquetas', 4)).status, 404);
  assert.throws(() => ac.listHorarios(lion), { status: 403 });
  assert.throws(() => ac.saveHorario(lion, 'site', {}), { status: 403 });
  const r = await call('GET', '/api/atendimento/horarios', 5);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.list.map((x) => x.canal), ['whatsapp', 'site']);
  assert.ok(r.body.list.every((x) => !x.enabled && x.message === ''), 'nada ligado e nenhum texto padrão');
  assert.match(r.body.rascunho, /^\[RASCUNHO/);
  assert.ok(perms.HUMAN_ONLY.has('atendimento.gerir'));
  assert.equal((await call('PUT', '/api/atendimento/horarios/telegram', 5, {})).status, 404);
});

test('validação: sem mensagem, com o rascunho, sem dias, horário invertido e intervalo fora da faixa são recusados', () => {
  const d = { 1: ['08:00', '18:00'] };
  assert.throws(() => ac.saveHorario(gerente, 'site', { enabled: true, days: d, message: '' }), /Escreva a mensagem/);
  assert.throws(() => ac.saveHorario(gerente, 'site', { enabled: true, days: d, message: ac.RASCUNHO }), { code: 'RASCUNHO' });
  assert.throws(() => ac.saveHorario(gerente, 'site', { enabled: true, days: {}, message: 'Fechado agora.' }), /pelo menos um dia/);
  assert.throws(() => ac.saveHorario(gerente, 'site', { days: { 2: ['18:00', '08:00'] } }), /depois do início/);
  assert.throws(() => ac.saveHorario(gerente, 'site', { days: { 2: ['8h', '18:00'] } }), /HH:MM/);
  assert.throws(() => ac.saveHorario(gerente, 'site', { repeat_min: 5 }), /30 a 4320/);
  // rascunho pode ser GUARDADO desligado (para editar depois)
  const s = ac.saveHorario(gerente, 'site', { enabled: false, days: d, message: ac.RASCUNHO });
  assert.equal(s.enabled, false);
  assert.equal(ac.regraDoChat('x@web'), null, 'desligada não vale');
  assert.equal(ac.horarioTexto({ 1: ['08:00', '18:00'], 2: ['08:00', '18:00'], 3: ['08:00', '18:00'], 4: ['08:00', '18:00'], 5: ['08:00', '18:00'], 6: ['08:00', '12:00'] }), 'seg a sex 08:00–18:00, sáb 08:00–12:00');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'atendimento.horario_canal'").get());
});

test('aberto/fechado por canal com relógio injetado; grupos nunca; sem regra = null (vale o horário geral)', () => {
  // 189: o relógio é injetado DE VERDADE (instante fixo). Antes o teste lia a hora do sistema: às 23:59 de Cuiabá a
  // janela "00:00–23:59" já está fechada (o fim não entra) e, na virada do dia, "hoje" mudava no meio do teste.
  const agora = Date.UTC(2026, 5, 10, 16, 0); // quarta-feira, 12:00 em Cuiabá
  const { day, hm } = ac.localDayHm(agora);
  assert.deepEqual({ day, hm }, { day: 3, hm: '12:00' });
  ac.saveHorario(gerente, 'whatsapp', { enabled: true, days: { [day]: ['00:00', '23:59'] }, message: 'Estamos fechados. Horário: {horario}.', repeat_min: 60 });
  assert.equal(ac.abertoNoCanal('5565999990001@s.whatsapp.net', agora), true);
  assert.equal(ac.abertoNoCanal('123@g.us', agora), null);
  assert.equal(ac.abertoNoCanal('abc@web', agora), null, 'site sem regra ligada');
  // as bordas da janela: o início entra, o fim não (23:59 já é fechado); o dia seguinte não tem regra
  const noDia = (h, m) => agora + ((h - 12) * 60 + m) * 60000;
  assert.equal(ac.abertoNoCanal('5565999990001@s.whatsapp.net', noDia(0, 0)), true);
  assert.equal(ac.abertoNoCanal('5565999990001@s.whatsapp.net', noDia(23, 58)), true);
  assert.equal(ac.abertoNoCanal('5565999990001@s.whatsapp.net', noDia(23, 59)), false);
  assert.equal(ac.abertoNoCanal('5565999990001@s.whatsapp.net', noDia(24, 0)), false, 'quinta-feira sem regra');
  // sem instante informado, usa o relógio do módulo (trocável nos testes)
  ac.setTestDeps({ now: () => agora });
  assert.equal(ac.abertoNoCanal('5565999990001@s.whatsapp.net'), true);
  ac.saveHorario(gerente, 'whatsapp', { days: { [(day + 1) % 7]: ['08:00', '18:00'] } });
  assert.equal(ac.abertoNoCanal('5565999990001@s.whatsapp.net', agora), false);
  assert.equal(ac.abertoNoCanal('5565999990001@s.whatsapp.net'), false);
  ac.setTestDeps();
  // regra que fica para os próximos testes (relógio de verdade): só AMANHÃ, das 8h às 18h → fechado agora em qualquer
  // hora do dia, mesmo se o dia virar no meio (00:00 de amanhã ainda é antes das 8h)
  ac.saveHorario(gerente, 'whatsapp', { days: { [(hoje() + 1) % 7]: ['08:00', '18:00'] } });
  assert.equal(ac.abertoNoCanal('5565999990001@s.whatsapp.net'), false);
});

test('mensagem fora do horário: texto do gestor com {horario}, sem repetir dentro do intervalo; volta depois dele', async () => {
  let relogio = Date.now();
  ac.setTestDeps({ now: () => relogio });
  const enviados = [];
  const send = async (id, text) => { enviados.push({ id, text }); };
  const jid = '5565999990002@s.whatsapp.net';
  assert.equal(await ac.avisarForaDoHorario(jid, send), 'enviada');
  assert.match(enviados[0].text, /^Estamos fechados\. Horário: (seg|ter|qua|qui|sex|sáb|dom)/);
  relogio += 30 * 60 * 1000;
  assert.equal(await ac.avisarForaDoHorario(jid, send), 'repetida');
  assert.equal(await ac.avisarForaDoHorario('5565999990003@s.whatsapp.net', send), 'enviada', 'outro cliente recebe');
  relogio += 31 * 60 * 1000;
  assert.equal(await ac.avisarForaDoHorario(jid, send), 'enviada', 'passado o intervalo, manda de novo');
  assert.equal(await ac.avisarForaDoHorario('1@g.us', send), null);
  assert.equal(enviados.length, 3);
  const env = await call('GET', '/api/atendimento/horarios/envios', 5);
  assert.equal(env.body.list.find((x) => x.canal === 'whatsapp').enviadas, 3);
  ac.setTestDeps();
});

test('ponta a ponta no chat do site: com a regra do canal, o robô manda a mensagem do gestor uma vez; desligada, nada', async () => {
  const day = hoje();
  ac.saveHorario(gerente, 'site', { enabled: true, days: { [(day + 3) % 7]: ['08:00', '18:00'] }, message: 'Chat do site fechado agora. Respondemos {horario}.', repeat_min: 240 });
  wc._resetLimits();
  const { token } = wc.startSession({ name: 'Visitante Noturno', consent: true, ip: '10.8.0.1', page: 'https://www.aluguenasal.com.br/' });
  wc.visitorSend(token, 'oi');
  // 211 (P-189b): espera o aviso de fechado chegar (era espera fixa de 0,3 s); a segunda espera é NEGATIVA (não pode repetir)
  await ate(() => wc.visitorMessages(token).messages.some((m) => !m.mine && /^Chat do site fechado agora/.test(m.body)), 'o robô avisar que o chat do site está fechado');
  wc.visitorSend(token, 'alguém?');
  await sleep(300);
  const msgs = wc.visitorMessages(token).messages.filter((m) => !m.mine).map((m) => m.body);
  assert.equal(msgs.filter((b) => /^Chat do site fechado agora/.test(b)).length, 1, 'uma vez só');
  // canal desligado: volta ao horário geral (desligado aqui): sem aviso
  ac.saveHorario(gerente, 'site', { enabled: false });
  wc._resetLimits();
  const s2 = wc.startSession({ name: 'Visitante Diurno', consent: true, ip: '10.8.0.2', page: 'https://www.aluguenasal.com.br/' });
  wc.visitorSend(s2.token, 'oi');
  await sleep(300);
  assert.ok(!wc.visitorMessages(s2.token).messages.some((m) => /fechado agora/.test(m.body)));
});

test('etiquetas por equipe: visibilidade, criação restrita, as de outras equipes ficam na conversa, filtro e gestão', async () => {
  const geral = db.prepare("SELECT id FROM tags WHERE name = 'VIP'").pluck().get();
  ac.createTag(admin.user, { name: 'Frota-A', color: '#112233', department_id: A });
  ac.createTag(bia.user, { name: 'Cobrança-B', department_id: B });
  const ta = db.prepare("SELECT id FROM tags WHERE name = 'Frota-A'").pluck().get();
  const tb = db.prepare("SELECT id FROM tags WHERE name = 'Cobrança-B'").pluck().get();
  assert.throws(() => ac.createTag(ana.user, { name: 'Invasora', department_id: B }), { status: 403 });
  const nomes = (u) => ac.tagsVisiveis(u).map((t) => t.name);
  assert.ok(nomes(ana.user).includes('Frota-A') && !nomes(ana.user).includes('Cobrança-B') && nomes(ana.user).includes('VIP'));
  assert.ok(nomes(bia.user).includes('Cobrança-B') && !nomes(bia.user).includes('Frota-A'));
  assert.ok(nomes(gerente.user).includes('Frota-A') && nomes(gerente.user).includes('Cobrança-B'), 'gestor vê todas');
  assert.ok(nomes(semSetor.user).includes('Cobrança-B'), 'sem setor vê todas (como as respostas rápidas)');
  // conversa com etiqueta da equipe B; Ana (A) marca as dela sem apagar a de B
  const chatId = '5565999991111@s.whatsapp.net';
  chats.recordMessage({ chatId, phone: '5565999991111', name: 'Cliente T', incoming: true, message: { id: 'mt1', from_me: 0, type: 'text', body: 'oi', ts: 1 } });
  ac.setChatTags(bia.user, chatId, [tb]);
  ac.setChatTags(ana.user, chatId, [ta, geral, tb /* não vê: ignorada */]);
  let ids = db.prepare('SELECT tag_id FROM chat_tags WHERE chat_id = ? ORDER BY tag_id').pluck().all(chatId);
  assert.deepEqual(ids, [geral, ta, tb].sort((x, y) => x - y));
  ac.setChatTags(ana.user, chatId, []); // Ana tira as dela
  ids = db.prepare('SELECT tag_id FROM chat_tags WHERE chat_id = ?').pluck().all(chatId);
  assert.deepEqual(ids, [tb], 'a de outra equipe continua');
  // filtro: só etiqueta visível
  assert.equal(ac.tagParaFiltro(bia.user, tb), tb);
  assert.equal(ac.tagParaFiltro(ana.user, tb), null);
  assert.equal(ac.tagParaFiltro(ana.user, 'x'), null);
  // gestão: só gestor muda a equipe da etiqueta
  assert.equal((await call('PUT', `/api/atendimento/etiquetas/${ta}/setor`, 2, { department_id: B })).status, 403);
  assert.equal((await call('PUT', `/api/atendimento/etiquetas/${ta}/setor`, 4, { department_id: B })).status, 404);
  assert.throws(() => ac.setTagDept(lion, ta, null), { status: 403 });
  const r = await call('PUT', `/api/atendimento/etiquetas/${ta}/setor`, 5, { department_id: '' });
  assert.equal(r.status, 200);
  assert.ok(nomes(bia.user).includes('Frota-A'), 'virou geral');
  const l = await call('GET', '/api/atendimento/etiquetas', 5);
  assert.equal(l.body.list.find((t) => t.id === tb).conversas, 1);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'atendimento.etiqueta_setor'").get());
});
