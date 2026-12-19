// Governança (109): avisos ativos de obrigações societárias e ações 5W2H vencendo.
// Confere: desligado por padrão; só "Governança: gerenciar" configura (o Lion não); push sempre e WhatsApp da própria
// pessoa só se a empresa ligar; uma vez por item/pessoa/dia/canal; horário de Cuiabá; sem responsável válido não avisa;
// isolamento entre empresas; falha no envio fica registrada e não para os outros avisos. Sem rede (envios falsos).
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-mcg-govavisos-'));

let db, GA, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions, is_superadmin: 0 } });
const admin = U(1, 'admin');
const secretaria = U(2, 'agent', 1, '["governanca.ver","governanca.gerenciar"]');
const leitor = U(3, 'agent', 1, '["governanca.ver"]');
const diretor = U(4, 'agent', 1, '["governanca.ver"]');
const inativo = U(5, 'agent', 1);
const adminOutra = U(6, 'admin', 2);
const lion = { type: 'lion' };
const ALL = [admin, secretaria, leitor, diretor, inativo, adminOutra];
// 10/03/2027, 12h em Cuiabá (UTC−4)
const MS = Date.UTC(2027, 2, 10, 16, 0, 0);
const DAY = '2027-03-10';
const deny = (fn) => assert.throws(fn, (e) => e.status === 403);

let oblN = 0; let actN = 0;
const obl = (cid, { due, alert = 30, owner, status = 'pendente', title = `Obrigação ${++oblN}` }) => Number(db.prepare(`INSERT INTO gov_obligations (company_id, title, category, due_date, alert_days, owner_id, status, created_at, updated_at)
  VALUES (?, ?, 'outra', ?, ?, ?, ?, 0, 0)`).run(cid, title, due, alert, owner ?? null, status).lastInsertRowid);
const act = (cid, { due, who, status = 'aberta', what = `Ação ${++actN}` }) => Number(db.prepare(`INSERT INTO gov_actions (company_id, number, what, due_date, who_id, status, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, 0, 0)`).run(cid, 1000 + actN, what, due, who, status).lastInsertRowid);
function fakes() {
  const push = []; const wa = [];
  return {
    push, wa,
    deps: {
      push: async (ids, payload) => { push.push({ ids, payload }); },
      wa: { connected: () => true, check: async (phone) => (String(phone).includes('000') ? null : `${phone}@s.whatsapp.net`), send: async (jid, text) => { wa.push({ jid, text }); } },
    },
  };
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  const G = await import('../src/governanca.js');
  GA = await import('../src/governanca-avisos.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of ALL) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `ga${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET name = ?, role = ?, company_id = ?, permissions = ?, active = 1 WHERE id = ?').run(a.user.name, a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  db.prepare('UPDATE users SET active = 0 WHERE id = 5').run();
  db.prepare("UPDATE users SET phone = '5565981112222' WHERE id = 2").run();
  db.prepare("UPDATE users SET phone = '5565900000000' WHERE id = 4").run(); // número sem WhatsApp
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
const http = (u, method, url, body) => fetch(`${base}${url}`, { method, headers: { 'x-user': String(u), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });

test('109: desligado por padrão; só quem gerencia configura; o Lion não acessa', async () => {
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'gov_alert_log'").get());
  assert.equal(GA.getConfig(1).ativo, false);
  assert.equal(GA.getConfig(1).whatsapp, false);
  const f = fakes();
  assert.deepEqual((await GA.runCompany(1, { ms: MS, deps: f.deps })).desligado, true);
  deny(() => GA.saveConfig(1, leitor, { ativo: 1 }));
  deny(() => GA.saveConfig(1, lion, { ativo: 1 }));
  deny(() => GA.configView(1, leitor));
  assert.equal((await http(3, 'GET', '/api/governanca/avisos')).status, 403);
  assert.equal((await http(3, 'PUT', '/api/governanca/avisos', { ativo: 1 })).status, 403);
  assert.equal((await http(2, 'GET', '/api/governanca/avisos')).status, 200);
  assert.throws(() => GA.saveConfig(1, secretaria, { dias_acoes: 99 }), /0 a 30/);
  assert.throws(() => GA.saveConfig(1, secretaria, { ativo: 1, obrigacoes: 0, acoes: 0 }), /Escolha/);
  await assert.rejects(GA.runNow(1, secretaria, f.deps), { code: 'DESLIGADO' });
});

test('avisa obrigações dentro da antecedência ou vencidas e ações vencendo/atrasadas, uma vez por item/dia', async () => {
  const o1 = obl(1, { due: '2027-03-25', alert: 30, owner: 2 }); // dentro da antecedência
  const o2 = obl(1, { due: '2027-03-01', alert: 10, owner: 4 }); // vencida
  obl(1, { due: '2027-06-30', alert: 30, owner: 2 }); // longe: não avisa
  obl(1, { due: '2027-03-11', owner: 2, status: 'cumprida' }); // cumprida: não avisa
  const oSem = obl(1, { due: '2027-03-12', owner: null }); // sem responsável
  obl(1, { due: '2027-03-12', owner: 5 }); // responsável inativo
  const a1 = act(1, { due: '2027-03-12', who: 4 }); // vence em 2 dias (padrão: 3)
  const a2 = act(1, { due: '2027-03-05', who: 2, status: 'andamento' }); // atrasada
  act(1, { due: '2027-03-20', who: 2 }); // longe
  act(1, { due: '2027-03-09', who: 2, status: 'concluida' }); // concluída
  obl(2, { due: '2027-03-12', owner: 6 }); // outra empresa
  GA.saveConfig(1, secretaria, { ativo: 1 });
  const f = fakes();
  const r = await GA.runCompany(1, { ms: MS, deps: f.deps });
  assert.equal(r.enviados, 4);
  assert.equal(r.sem_responsavel, 2);
  assert.equal(f.wa.length, 0, 'WhatsApp desligado por padrão');
  const got = f.push.map((p) => `${p.ids[0]}:${p.payload.title}`);
  assert.ok(got.some((g) => g.startsWith('2:🏛️ Obrigação vencendo')));
  assert.ok(got.some((g) => g.startsWith('4:⚠️ Obrigação vencida')));
  assert.ok(got.some((g) => g.startsWith('4:📌 Ação vencendo')));
  assert.ok(got.some((g) => g.startsWith('2:⚠️ Ação atrasada')));
  const log = db.prepare('SELECT kind, item_id, user_id, channel, status FROM gov_alert_log WHERE company_id = 1 AND day = ?').all(DAY);
  assert.deepEqual(log.map((l) => `${l.kind}:${l.item_id}`).sort(), [`acao:${a1}`, `acao:${a2}`, `obrigacao:${o1}`, `obrigacao:${o2}`].sort());
  assert.ok(!log.some((l) => l.item_id === oSem && l.kind === 'obrigacao'));
  // de novo no mesmo dia: nada
  const r2 = await GA.runCompany(1, { ms: MS + 3600 * 1000, deps: f.deps });
  assert.equal(r2.enviados, 0); assert.equal(r2.ja_avisados, 4);
  assert.equal(f.push.length, 4);
  // no dia seguinte avisa de novo (ainda pendente)
  const r3 = await GA.runCompany(1, { ms: MS + 86400 * 1000, deps: f.deps });
  assert.equal(r3.enviados, 4);
  // fora do horário: não manda
  const r4 = await GA.runCompany(1, { ms: Date.UTC(2027, 2, 12, 2, 0, 0), deps: f.deps }); // 22h em Cuiabá
  assert.equal(r4.fora_do_horario, true);
  // a outra empresa (desligada) não recebe nada
  assert.equal((await GA.runCompany(2, { ms: MS, deps: f.deps })).desligado, true);
  assert.equal(db.prepare('SELECT COUNT(*) FROM gov_alert_log WHERE company_id = 2').pluck().get(), 0);
});

test('WhatsApp da própria pessoa só se a empresa ligar; sem telefone/sem WhatsApp fica registrado e não para os outros', async () => {
  GA.saveConfig(1, secretaria, { ativo: 1, whatsapp: 1, acoes: 0 });
  const f = fakes();
  const ms = MS + 2 * 86400 * 1000; // 12/03
  const r = await GA.runCompany(1, { ms, deps: f.deps });
  assert.ok(f.wa.length >= 1);
  assert.ok(f.wa.every((m) => m.jid === '5565981112222@s.whatsapp.net'), 'só para o telefone da própria pessoa');
  assert.match(f.wa[0].text, /Governança/);
  const falhas = db.prepare("SELECT user_id, error FROM gov_alert_log WHERE channel = 'whatsapp' AND status = 'falhou' AND day = '2027-03-12'").all();
  assert.ok(falhas.some((x) => x.user_id === 4 && /não tem WhatsApp/.test(x.error)));
  assert.ok(r.falhas >= 1);
  assert.ok(f.push.length >= 2, 'o push continua saindo');
  // WhatsApp desconectado: falha registrada, push segue
  const g = fakes();
  g.deps.wa = { connected: () => false };
  const r2 = await GA.runCompany(1, { ms: ms + 86400 * 1000, deps: g.deps });
  assert.ok(r2.enviados >= 2); assert.ok(r2.falhas >= 2);
  assert.equal(g.wa.length, 0);
  // e o envio que lança não quebra a rodada
  const h = fakes();
  h.deps.push = async () => { throw new Error('serviço de push fora'); };
  const r3 = await GA.runCompany(1, { ms: ms + 2 * 86400 * 1000, deps: h.deps });
  assert.ok(r3.falhas >= 1);
});

test('tela: configuração com contadores e registro; rodar agora pela rota só para quem gerencia', async () => {
  const v = GA.configView(1, secretaria);
  assert.equal(v.ativo, true);
  assert.ok(Array.isArray(v.registro) && v.registro.length > 0);
  assert.ok(v.registro.every((x) => !('phone' in x)), 'o registro não mostra telefone');
  assert.equal((await http(3, 'POST', '/api/governanca/avisos/rodar')).status, 403);
  const res = await http(1, 'POST', '/api/governanca/avisos/rodar');
  assert.equal(res.status, 200);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'governanca.avisos_config'").get());
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'governanca.avisos_rodar'").get());
  // a outra empresa vê só a sua configuração (desligada)
  assert.equal(GA.configView(2, adminOutra).ativo, false);
  assert.equal(GA.configView(2, adminOutra).registro.length, 0);
});
