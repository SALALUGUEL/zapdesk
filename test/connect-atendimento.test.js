// SAL CONNECT — Atendimento avançado (migração 100_atendimento_avancado): SLA por fila com alerta aos gestores,
// distribuição automática (desligada por padrão; rodízio e menor carga, só online, com limite, nunca grupos),
// motivo de encerramento obrigatório configurável, respostas rápidas por setor com variáveis, relatório por
// atendente/canal/setor/motivo exportável e eventos de webhook. Permissão atendimento.gerir (HUMAN_ONLY),
// núcleo do atendimento só na empresa 1 (outras: 404) e Lion sem acesso. Sem rede. Rodar: npm test
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-connect-atendimento-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, atd, chats, wh, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const ana = U(2);
const bia = U(3);
const outra = U(4, 'admin', 2);
const gerente = U(5, 'agent', 1, '["atendimento.gerir"]');
const semSetor = U(6);
const lion = { type: 'lion' };
let A; let B; // setores

let relogio = 1_700_000_000_000;
let avisos = [];
let aberto = true;
let conectados = new Set([2, 3]);
const ts = () => Math.floor(relogio / 1000);

let seq = 0;
let msgSeq = 0; // 189: id de mensagem único por contador (era `m${seq}-${Date.now()}`: com o id da conversa informado o seq não anda, e duas mensagens no mesmo milissegundo ganhavam o MESMO id — a segunda era ignorada como repetida)
/** Conversa nova que entrou na fila do setor (como o robô faz). */
function naFila(dep, { id = `5565999${String(++seq).padStart(6, '0')}@s.whatsapp.net`, name = `Cliente ${seq}` } = {}) {
  chats.recordMessage({ chatId: id, phone: id.split('@')[0], name, incoming: true, message: { id: `m${seq}-${++msgSeq}`, from_me: 0, type: 'text', body: 'oi', ts: ts() } });
  const chat = chats.updateChat(id, { bot_state: null, department_id: dep, status: 'fila', assigned_to: null });
  chats.bus.emit('queued', { chat });
  return chats.getChat(id);
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  chats = await import('../src/chats.js');
  atd = await import('../src/atendimento-avancado.js');
  wh = await import('../src/webhooks-saida.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid, role, perms] of [[1, 1, 'admin', '[]'], [2, 1, 'agent', '[]'], [3, 1, 'agent', '[]'], [4, 2, 'admin', '[]'], [5, 1, 'agent', '["atendimento.gerir"]'], [6, 1, 'agent', '[]']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, cid);
    db.prepare("UPDATE users SET name = ?, role = ?, company_id = ?, permissions = ?, presence = 'online' WHERE id = ?").run(`U${id}`, role, cid, perms, id);
  }
  [A, B] = db.prepare('SELECT id FROM departments ORDER BY position LIMIT 2').all().map((d) => d.id);
  for (const u of [2, 3]) db.prepare('INSERT OR IGNORE INTO user_departments (user_id, department_id) VALUES (?, ?)').run(u, A);
  atd.setTestDeps({ now: () => relogio, isOpen: () => aberto, isConnected: (id) => conectados.has(id), notify: async (a) => { avisos.push(a); } });
  wh.setTestDeps({ now: () => relogio, lookup: async () => [{ address: '93.184.216.34', family: 4 }], fetch: async () => new Response('ok', { status: 200 }) });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: ana.user, 3: bia.user, 4: outra.user, 5: gerente.user, 6: semSetor.user };
  app.use((req, res, next) => { req.user = users[req.get('x-user')]; next(); });
  const auth = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'login' }));
  app.use('/api/atendimento', atd.atendimentoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { atd?.setTestDeps(); wh?.setTestDeps(); server?.close(); });
beforeEach(() => { avisos = []; aberto = true; relogio += 60_000; });

const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text();
  let json = null; try { json = JSON.parse(txt); } catch { /* csv */ }
  return { status: r.status, body: json, text: txt, type: r.headers.get('content-type') };
};

test('permissão: atendente 403, outra empresa 404, Lion recusado; gerente delegado pode; rota nova GET /api/atendimento/filas', async () => {
  assert.equal((await call('GET', '/api/atendimento/filas', 2)).status, 403);
  assert.equal((await call('PUT', `/api/atendimento/filas/${A}`, 2, { dist_mode: 'rodizio' })).status, 403);
  assert.equal((await call('GET', '/api/atendimento/relatorio.csv', 2)).status, 403);
  assert.equal((await call('GET', '/api/atendimento/filas', 4)).status, 404);
  assert.equal((await call('GET', '/api/atendimento/motivos', 4)).status, 404);
  assert.throws(() => atd.listRules(lion), /Lion|Somente pessoas/);
  assert.throws(() => atd.createReason(lion, { name: 'x' }), /Lion|Somente pessoas/);
  const { can, HUMAN_ONLY } = await import('../src/core/permissions.js');
  assert.ok(HUMAN_ONLY.has('atendimento.gerir'));
  assert.equal(can(lion, 'atendimento.gerir'), false);
  const r = await call('GET', '/api/atendimento/filas', 5);
  assert.equal(r.status, 200);
  const fa = r.body.list.find((f) => f.department_id === A);
  assert.equal(fa.dist_mode, 'desligado', 'distribuição desligada por padrão');
  assert.equal(fa.membros.length, 2);
});

test('distribuição desligada por padrão: a conversa fica na fila', () => {
  const c = naFila(A);
  assert.equal(c.status, 'fila');
  assert.equal(c.assigned_to, null);
});

test('regra da fila: validação e auditoria', async () => {
  assert.equal((await call('PUT', `/api/atendimento/filas/${A}`, 1, { dist_mode: 'aleatorio' })).status, 400);
  assert.equal((await call('PUT', `/api/atendimento/filas/${A}`, 1, { sla_first_min: -1 })).status, 400);
  assert.equal((await call('PUT', `/api/atendimento/filas/${A}`, 1, { sla_first_min: 30, sla_resolve_min: 10 })).status, 400);
  const ok = await call('PUT', `/api/atendimento/filas/${A}`, 1, { sla_first_min: 5, sla_resolve_min: 60 });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.sla_first_min, 5);
  assert.equal(ok.body.dist_mode, 'desligado');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'atendimento.fila_regra' AND entity_id = ?").get(String(A)));
});

test('rodízio: alterna entre os atendentes online do setor, pula quem está offline, respeita o limite, nunca grupos', () => {
  db.prepare("UPDATE chats SET status = 'fechada', assigned_to = NULL").run();
  atd.saveRule(admin, A, { dist_mode: 'rodizio', dist_max: 2 });
  const c1 = naFila(A); const c2 = naFila(A); const c3 = naFila(A);
  assert.deepEqual([c1, c2, c3].map((c) => c.assigned_to), [2, 3, 2]);
  assert.equal(c1.status, 'atendimento');
  assert.ok(db.prepare("SELECT 1 FROM messages WHERE chat_id = ? AND type = 'system' AND body LIKE 'Distribuição automática (rodízio)%'").get(c1.id));
  db.prepare("UPDATE users SET presence = 'ausente' WHERE id = 3").run();
  const c4 = naFila(A); // Ana já tem 2 (limite) e Bia está ausente
  assert.equal(c4.status, 'fila');
  assert.equal(c4.assigned_to, null);
  db.prepare("UPDATE users SET presence = 'online' WHERE id = 3").run();
  assert.equal(atd.distribuirPendentes(), 1, 'a varredura entrega quando alguém fica online');
  assert.equal(chats.getChat(c4.id).assigned_to, 3);
  // status "online" gravado, mas com o ZapDesk fechado: não recebe
  db.prepare("UPDATE chats SET status = 'fechada' WHERE assigned_to = 2").run();
  conectados = new Set([3]);
  db.prepare('UPDATE chats SET status = \'fechada\' WHERE assigned_to = 3').run();
  assert.equal(naFila(A).assigned_to, 3, 'Ana com o painel fechado fica de fora');
  conectados = new Set([2, 3]);
  // grupo nunca é distribuído
  const g = naFila(A, { id: '120363000000000001@g.us', name: '👥 Grupo' });
  assert.equal(g.assigned_to, null);
  // fila de outro setor (sem regra) não é distribuída
  assert.equal(naFila(B).assigned_to, null);
});

test('menor carga: escolhe quem tem menos conversas em atendimento', () => {
  db.prepare("UPDATE chats SET status = 'fechada', assigned_to = NULL").run();
  atd.saveRule(admin, A, { dist_mode: 'menor_carga', dist_max: 0 });
  const x = naFila(A); // empate: segue a ordem depois do último
  const y = naFila(A);
  assert.notEqual(x.assigned_to, y.assigned_to);
  db.prepare("UPDATE chats SET status = 'fechada' WHERE id = ?").run(x.id); // quem recebeu x fica com 0
  assert.equal(naFila(A).assigned_to, x.assigned_to);
  atd.saveRule(admin, A, { dist_mode: 'desligado' });
});

test('SLA: estoura a 1ª resposta uma vez só, avisa só os gestores, não conta fora do horário', () => {
  db.prepare("UPDATE chats SET status = 'fechada', assigned_to = NULL").run();
  db.prepare('UPDATE tickets SET closed_at = ? WHERE closed_at IS NULL').run(ts());
  const c = naFila(A); const respondida = naFila(A);
  chats.recordMessage({ chatId: respondida.id, incoming: false, message: { id: `r-${Date.now()}`, from_me: 1, user_id: 2, type: 'text', body: 'Olá!', ts: ts() + 60 } });
  relogio += 4 * 60_000;
  assert.equal(atd.checkSla().length, 0, 'ainda dentro do prazo de 5 min');
  relogio += 2 * 60_000;
  aberto = false;
  assert.equal(atd.checkSla().length, 0, 'fora do horário não alerta');
  aberto = true;
  const ev = atd.checkSla();
  assert.equal(ev.length, 1);
  assert.equal(ev[0].chat_id, c.id);
  assert.equal(ev[0].kind, 'primeira_resposta');
  assert.equal(avisos.length, 1);
  assert.deepEqual([...avisos[0].userIds].sort(), [1, 5], 'administrador e gerente (atendimento.gerir), não os atendentes');
  assert.match(avisos[0].text, /SLA estourado/);
  assert.equal(atd.checkSla().length, 0, 'não repete');
  relogio += 60 * 60_000;
  const res = atd.checkSla();
  assert.deepEqual(res.map((e) => e.kind).sort(), ['resolucao', 'resolucao']);
});

test('motivo de encerramento: opcional por padrão, obrigatório quando ligado, inválido recusado', async () => {
  assert.equal(atd.checkCloseReason({}), null, 'desligado e sem motivo: fluxo de sempre');
  assert.equal((await call('PUT', '/api/atendimento/motivo-obrigatorio', 1, { obrigatorio: true })).status, 400, 'sem motivos cadastrados');
  assert.equal((await call('POST', '/api/atendimento/motivos', 2, { name: 'X' })).status, 403);
  const m1 = (await call('POST', '/api/atendimento/motivos', 1, { name: 'Dúvida resolvida' })).body;
  const m2 = (await call('POST', '/api/atendimento/motivos', 5, { name: 'Reserva fechada' })).body;
  assert.equal((await call('POST', '/api/atendimento/motivos', 1, { name: 'dúvida resolvida' })).status, 400, 'repetido');
  assert.equal((await call('PUT', '/api/atendimento/motivo-obrigatorio', 1, { obrigatorio: true })).status, 200);
  const lista = await call('GET', '/api/atendimento/motivos', 2); // atendente lê para finalizar
  assert.equal(lista.status, 200);
  assert.equal(lista.body.obrigatorio, true);
  assert.equal(lista.body.list.length, 2);
  assert.throws(() => atd.checkCloseReason({}), (e) => e.status === 400 && e.code === 'MOTIVO_OBRIGATORIO');
  assert.throws(() => atd.checkCloseReason({ reason_id: 9999 }), /inválido/);
  assert.deepEqual(atd.checkCloseReason({ reason_id: m2.id, reason_note: ' ok ' }), { id: m2.id, name: 'Reserva fechada', note: 'ok' });
  await call('PUT', `/api/atendimento/motivos/${m1.id}`, 1, { active: false });
  assert.throws(() => atd.checkCloseReason({ reason_id: m1.id }), /inválido/, 'desativado não vale');
  assert.equal(db.prepare('SELECT COUNT(*) FROM atd_close_reasons').pluck().get(), 2, 'desativar não apaga');
  await call('PUT', '/api/atendimento/motivo-obrigatorio', 1, { obrigatorio: false });
});

test('finalizar com motivo publica o webhook atendimento.finalizado (sem contato por padrão) e entra no relatório', async () => {
  const ep = wh.createEndpoint(1, admin, { name: 'BI', url: 'https://bi.exemplo.com.br/x', events: ['atendimento.finalizado', 'atendimento.na_fila'] });
  db.prepare("UPDATE chats SET status = 'fechada', assigned_to = NULL").run();
  const site = naFila(A, { id: 'wabc123@web', name: 'Visitante' });
  const motivo = atd.checkCloseReason({ reason_id: db.prepare("SELECT id FROM atd_close_reasons WHERE name = 'Reserva fechada'").pluck().get() });
  chats.updateChat(site.id, { status: 'fechada' });
  const ticketId = chats.ensureTicket(site.id);
  db.prepare('UPDATE tickets SET closed_at = ?, closed_by = 1, assigned_to = 2, department_id = ? WHERE id = ?').run(ts() + 120, A, ticketId);
  atd.saveCloseReason(ticketId, motivo);
  chats.bus.emit('ticket-closed', { ticketId });
  const fin = db.prepare("SELECT payload FROM wh_deliveries WHERE endpoint_id = ? AND event = 'atendimento.finalizado'").get(ep.id);
  const p = JSON.parse(fin.payload);
  assert.equal(p.dados.canal, 'site');
  assert.equal(p.dados.motivo, 'Reserva fechada');
  assert.equal(p.dados.atendente, 'U2');
  assert.equal(p.dados.contato, undefined);
  assert.ok(!fin.payload.includes('Visitante'));
  assert.ok(db.prepare("SELECT 1 FROM wh_deliveries WHERE endpoint_id = ? AND event = 'atendimento.na_fila'").get(ep.id));
  wh.updateEndpoint(1, admin, ep.id, { active: false });

  const from = new Date((ts() - 86400) * 1000).toLocaleDateString('en-CA', { timeZone: 'America/Cuiaba' });
  const to = new Date((ts() + 86400) * 1000).toLocaleDateString('en-CA', { timeZone: 'America/Cuiaba' });
  const r = await call('GET', `/api/atendimento/relatorio?from=${from}&to=${to}`, 5);
  assert.equal(r.status, 200);
  const canais = r.body.porCanal.map((x) => x.canal).sort();
  assert.deepEqual(canais, ['site', 'whatsapp']);
  assert.ok(r.body.porMotivo.some((m) => m.nome === 'Reserva fechada' && m.finalizados === 1));
  assert.ok(r.body.violacoes.length >= 1);
  assert.ok(r.body.porAtendente.length >= 1);
  assert.ok(!JSON.stringify(r.body.porCanal).includes('grupo'), 'grupos fora do relatório');
  const csv = await call('GET', `/api/atendimento/relatorio.csv?from=${from}&to=${to}`, 1);
  assert.equal(csv.status, 200);
  assert.match(csv.type, /text\/csv/);
  assert.ok(csv.text.replace(/^\ufeff/, '').startsWith('"Grupo";"Nome";"Abertos"'));
  assert.ok(atd.relatorioCsv(admin, {}).startsWith('\ufeff'), 'BOM para o Excel');
  assert.match(csv.text, /"Canal";"Chat do site"/);
  assert.match(csv.text, /"Motivo";"Reserva fechada"/);
});

test('respostas rápidas por setor e variáveis', async () => {
  const ins = db.prepare('INSERT INTO quick_replies (shortcut, text, department_id) VALUES (?, ?, ?)');
  ins.run('geral', '{saudacao}, {primeiro_nome}!', null);
  const qa = Number(ins.run('frota', 'Setor {setor}: aqui é {atendente}.', null).lastInsertRowid);
  ins.run('fin', 'Boleto', B);
  assert.equal((await call('PUT', `/api/atendimento/respostas/${qa}/setor`, 2, { department_id: A })).status, 403);
  assert.equal((await call('PUT', `/api/atendimento/respostas/${qa}/setor`, 1, { department_id: A })).status, 200);
  const daAna = (await call('GET', '/api/atendimento/respostas', 2)).body.list.map((q) => q.shortcut);
  assert.ok(daAna.includes('geral') && daAna.includes('frota') && !daAna.includes('fin'), 'Ana (setor A) não vê a do setor B');
  const semSetorVe = (await call('GET', '/api/atendimento/respostas', 6)).body.list.map((q) => q.shortcut);
  assert.ok(semSetorVe.includes('fin'), 'quem não tem setor vê todas');
  assert.equal((await call('GET', '/api/atendimento/respostas', 4)).status, 404);
  assert.equal(atd.preencherVariaveis('{saudacao}, {primeiro_nome}! {telefone}', { nome: 'Maria Souza', telefone: '5565999990000', hora: 9 }), 'bom dia, Maria! +5565999990000');
  assert.equal(atd.preencherVariaveis('{saudacao} {atendente} {setor}', { atendente: 'Ana', setor: 'Comercial', hora: 19 }), 'boa noite Ana Comercial');
});

test('canal pela identificação da conversa', () => {
  assert.equal(atd.canal('5565999990000@s.whatsapp.net'), 'whatsapp');
  assert.equal(atd.canal('123@lid'), 'whatsapp');
  assert.equal(atd.canal('wabc@web'), 'site');
  assert.equal(atd.canal('1203@g.us'), 'grupo');
});
