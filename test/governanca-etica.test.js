// SAL GOVERNANCE — canal de ética (migração 099_governanca_etica): relato anônimo sem autor, sem horário exato e
// sem linha no audit_log; conteúdo cifrado no banco; acompanhamento por protocolo + chave (com limite de
// tentativas); só governanca.etica trata; impedidos deixam de ver (mesmo admin); notas internas não vão ao
// denunciante; conclusão obrigatória; isolamento entre empresas; o Lion nunca acessa.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-etica-'));

let db, E, G, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions, is_superadmin: 0 } });
const admin = U(1, 'admin');
const colaborador = U(2);
const comite1 = U(3, 'agent', 1, '["governanca.etica"]');
const comite2 = U(4, 'agent', 1, '["governanca.etica"]');
const gestor = U(5, 'agent', 1, '["governanca.ver","governanca.gerenciar"]');
const outraAdmin = U(6, 'admin', 2);
const outraColab = U(7, 'agent', 2);
const lion = { type: 'lion' };
const ALL = [admin, colaborador, comite1, comite2, gestor, outraAdmin, outraColab];

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  E = await import('../src/etica.js');
  G = await import('../src/governanca.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of ALL) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `e${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET name = ?, role = ?, company_id = ?, permissions = ?, active = 1 WHERE id = ?').run(a.user.name, a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  db.prepare('UPDATE users SET active = 0 WHERE id NOT IN (1,2,3,4,5,6,7)').run();
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries(ALL.map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/governanca', G.governancaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const deny = (fn) => assert.throws(fn, (e) => e.status === 403);
const RELATO = 'Presenciei o encarregado do pátio cobrando valor por fora de clientes para liberar o carro antes do horário.';

let anon;
test('relato ANÔNIMO: sem autor, só o dia, nada no audit_log e conteúdo cifrado no banco', () => {
  assert.throws(() => E.submitReport(1, colaborador, { category: 'fraude', description: 'curto' }), { code: 'RELATO_CURTO' });
  assert.throws(() => E.submitReport(1, colaborador, { category: 'xx', description: RELATO }), { code: 'CATEGORIA' });
  deny(() => E.submitReport(1, lion, { category: 'fraude', description: RELATO }));
  const before = db.prepare('SELECT COUNT(*) FROM audit_log').pluck().get();
  anon = E.submitReport(1, colaborador, { category: 'fraude', subject: 'Cobrança por fora', description: RELATO, envolvidos: 'Encarregado do pátio', anonymous: true });
  assert.match(anon.protocol, /^ET-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.match(anon.chave, /^([A-Z2-9]{5}-){3}[A-Z2-9]{5}$/);
  const row = db.prepare('SELECT * FROM gov_ethics_cases WHERE protocol = ?').get(anon.protocol);
  assert.equal(row.reporter_id, null);
  assert.equal(row.anonymous, 1);
  assert.equal(new Date((row.created_at - 4 * 3600) * 1000).toISOString().slice(11, 19), '00:00:00', 'só o dia (00:00 de Cuiabá)');
  assert.equal(db.prepare('SELECT COUNT(*) FROM audit_log').pluck().get(), before, 'nenhum registro de auditoria do envio anônimo');
  assert.ok(!row.description.includes('encarregado') && !row.envolvidos.includes('pátio'), 'cifrado');
  assert.ok(!row.access_hash.includes(anon.chave), 'a chave fica só como hash');
  assert.deepEqual(E.myReports(1, colaborador), [], 'anônimo não aparece em "meus relatos"');
});

test('acompanhamento por protocolo + chave; chave errada não abre; limite de tentativas; outra empresa não abre', () => {
  const v = E.followByKey(1, colaborador, { protocolo: anon.protocol.toLowerCase(), chave: anon.chave });
  assert.equal(v.status, 'recebida');
  assert.equal(v.subject, 'Cobrança por fora');
  assert.equal(v.reporter_name, undefined);
  assert.throws(() => E.followByKey(1, colaborador, { protocolo: anon.protocol, chave: 'AAAAA-AAAAA-AAAAA-AAAAA' }), (e) => e.status === 404);
  assert.throws(() => E.followByKey(2, outraColab, { protocolo: anon.protocol, chave: anon.chave }), (e) => e.status === 404, 'protocolo de outra empresa');
  const lim = U(2); // mesma pessoa: 1 erro acima + mais 9 = 10 → a 11ª é bloqueada
  for (let i = 0; i < 9; i += 1) assert.throws(() => E.followByKey(1, lim, { protocolo: anon.protocol, chave: 'x' }), (e) => e.status === 404);
  assert.throws(() => E.followByKey(1, lim, { protocolo: anon.protocol, chave: anon.chave }), (e) => e.status === 429);
  // outra pessoa não é afetada
  assert.equal(E.followByKey(1, gestor, { protocolo: anon.protocol, chave: anon.chave }).protocol, anon.protocol);
});

test('só quem tem governanca.etica trata; abrir o caso fica na auditoria; Lion, gestor e colaborador recebem 403', () => {
  deny(() => E.listCases(1, colaborador));
  deny(() => E.listCases(1, gestor));
  deny(() => E.listCases(1, lion));
  deny(() => E.caseDetail(1, lion, 1));
  const list = E.listCases(1, comite1);
  assert.equal(list.length, 1);
  assert.equal(list[0].reporter_name, null);
  assert.equal(list[0].description, undefined, 'a lista não traz o relato');
  const d = E.caseDetail(1, comite1, list[0].id);
  assert.equal(d.description, RELATO);
  assert.equal(d.envolvidos, 'Encarregado do pátio');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'etica.caso_aberto' AND actor_id = '3'").get());
  assert.equal(E.listCases(2, outraAdmin).length, 0, 'outra empresa não vê');
  assert.throws(() => E.caseDetail(2, outraAdmin, list[0].id), (e) => e.status === 404);
  assert.ok(E.listCases(1, admin).length === 1, 'administrador tem a permissão');
  assert.equal(G.resumo(1, comite1).etica_novos, 1);
  assert.equal(G.resumo(1, gestor).etica_novos, undefined, 'contadores só para quem trata');
});

test('impedidos: o caso some para o impedido (mesmo administrador); não pode se impedir; responsável precisa poder tratar', () => {
  const id = E.listCases(1, comite1)[0].id;
  assert.throws(() => E.updateCase(1, comite1, id, { impedidos: [3] }), { code: 'IMPEDIDO_PROPRIO' });
  assert.throws(() => E.updateCase(1, comite1, id, { assignee_id: 2 }), { code: 'RESPONSAVEL' });
  const d = E.updateCase(1, comite1, id, { impedidos: [1], assignee_id: 4 });
  assert.deepEqual(d.impedidos.map((x) => x.id), [1]);
  assert.equal(d.assignee_id, 4);
  assert.equal(E.listCases(1, admin).length, 0, 'admin impedido não vê');
  assert.throws(() => E.caseDetail(1, admin, id), (e) => e.status === 404);
  assert.throws(() => E.updateCase(1, admin, id, { impedidos: [] }), (e) => e.status === 404);
  assert.equal(G.resumo(1, admin).etica_abertos, 0);
  assert.ok(!d.tratadores.some((t) => t.id === 1));
});

test('mensagens: nota interna não vai ao denunciante; resposta do comitê vai; conclusão obrigatória e visível', () => {
  const id = E.listCases(1, comite1)[0].id;
  E.caseMessage(1, comite2, id, { texto: 'Checar câmeras do pátio do dia 10', interna: true });
  const d = E.caseMessage(1, comite2, id, { texto: 'Recebemos o relato. Pode dizer em que dia aconteceu?' });
  assert.equal(d.status, 'em_apuracao', 'primeira resposta coloca em apuração');
  let v = E.followByKey(1, gestor, { protocolo: anon.protocol, chave: anon.chave });
  assert.equal(v.mensagens.length, 1);
  assert.equal(v.mensagens[0].user_name, 'Comitê de ética', 'sem o nome de quem trata');
  assert.ok(!v.mensagens.some((m) => /câmeras/.test(m.body)));
  v = E.messageByKey(1, gestor, { protocolo: anon.protocol, chave: anon.chave, texto: 'Foi no dia 10, de manhã.' });
  assert.equal(v.mensagens.length, 2);
  assert.equal(v.mensagens[1].user_name, 'Denunciante (anônimo)');
  const msg = db.prepare("SELECT * FROM gov_ethics_messages WHERE author = 'denunciante'").get();
  assert.equal(msg.user_id, null, 'anônimo: mensagem sem autor');
  assert.ok(!msg.body.includes('dia 10'), 'cifrada');
  assert.equal(E.listCases(1, comite1)[0].mensagens_novas, 1);
  assert.throws(() => E.updateCase(1, comite1, id, { status: 'procedente' }), { code: 'SEM_CONCLUSAO' });
  E.updateCase(1, comite1, id, { status: 'procedente', conclusion: 'Apurado e confirmado; medidas disciplinares aplicadas.' });
  v = E.followByKey(1, gestor, { protocolo: anon.protocol, chave: anon.chave });
  assert.equal(v.status, 'procedente');
  assert.match(v.conclusion, /medidas disciplinares/);
  assert.throws(() => E.messageByKey(1, gestor, { protocolo: anon.protocol, chave: anon.chave, texto: 'mais' }), { code: 'ENCERRADO' });
  assert.throws(() => E.updateCase(1, comite1, id, { status: 'em_apuracao' }), { code: 'ENCERRADO' });
});

test('relato IDENTIFICADO: aparece em "meus relatos" só para quem enviou; auditoria sem o conteúdo; rotas HTTP', async () => {
  const r = await call('POST', '/api/governanca/etica/relatos', 2, { category: 'assedio_moral', description: 'Meu supervisor grita comigo na frente dos clientes todos os dias.', anonymous: false });
  assert.equal(r.status, 200);
  assert.equal(r.data.anonymous, false);
  const row = db.prepare('SELECT * FROM gov_ethics_cases WHERE protocol = ?').get(r.data.protocol);
  assert.equal(row.reporter_id, 2);
  const au = db.prepare("SELECT * FROM audit_log WHERE action = 'etica.relato_enviado'").get();
  assert.ok(au && !String(au.detail).includes('supervisor'));
  let x = await call('GET', '/api/governanca/etica/meus', 2);
  assert.equal(x.data.list.length, 1);
  assert.equal((await call('GET', '/api/governanca/etica/meus', 5)).data.list.length, 0);
  x = await call('POST', `/api/governanca/etica/meus/${r.data.protocol}/mensagens`, 5, { texto: 'invasão' });
  assert.equal(x.status, 404, 'outro usuário não escreve no relato alheio');
  x = await call('POST', `/api/governanca/etica/meus/${r.data.protocol}/mensagens`, 2, { texto: 'Aconteceu de novo hoje.' });
  assert.equal(x.status, 200);
  assert.equal((await call('GET', '/api/governanca/etica/casos', 2)).status, 403);
  assert.equal((await call('GET', '/api/governanca/etica/casos', 5)).status, 403);
  x = await call('GET', '/api/governanca/etica/casos', 3);
  assert.equal(x.status, 200);
  const caso = x.data.list.find((c) => c.protocol === r.data.protocol);
  assert.equal(caso.reporter_name, 'U2', 'identificado: quem trata vê o nome');
  assert.equal((await call('GET', `/api/governanca/etica/casos/${caso.id}`, 6)).status, 404, 'outra empresa');
  assert.equal((await call('GET', '/api/governanca/etica/meta', 2)).data.pode_tratar, false);
});
