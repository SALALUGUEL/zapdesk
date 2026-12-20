// 132 — Lion assistente interno: contexto por módulo dentro das permissões, avisos operacionais (só leitura),
// rastreabilidade, isolamento entre empresas e a regra absoluta: o Lion nunca aprova nem executa operações
// financeiras, contratuais, fiscais, contábeis ou jurídicas (HUMAN_ONLY). IA simulada (sem rede). Rodar: npm test
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-lion-assist-'));

let db, A, perms, server, base, resv;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ id, name: `Pessoa${id}`, role, company_id, permissions });
const admin = U(1, 'admin');
const atendente = U(2); // permissões padrão: reservas, CRM, docs, contratos, solicitações, frota (sem financeiro)
const financeiro = U(3, 'agent', 1, '["financeiro.ver","financeiro.editar"]');
const outraAdmin = U(4, 'admin', 2);
const users = { 1: admin, 2: atendente, 3: financeiro, 4: outraAdmin };
const hoje = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const diaRel = (d) => new Date(Date.now() - 4 * 3600 * 1000 + d * 86400000).toISOString().slice(0, 10);

// IA simulada: guarda o system prompt e as mensagens de cada chamada
let chamadas = []; let respostaIA = 'Resposta do Lion.'; let iaLigada = true;
const ask = async (system, messages) => { chamadas.push({ system, messages }); if (respostaIA instanceof Error) throw respostaIA; return respostaIA; };
const aiOn = () => iaLigada;

let resId;
before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  A = await import('../src/lion/assistente.js');
  perms = await import('../src/core/permissions.js');
  resv = await import('../src/lion/reservations.js');
  const cat = await import('../src/lion/catalog.js');
  const frota = await import('../src/frota/store.js');
  db.prepare("UPDATE companies SET name = 'SAL Matriz' WHERE id = 1").run();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Locadora Vizinha', 'vizinha', 0)").run();
  for (const u of Object.values(users)) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(u.id, u.name, `u${u.id}`, u.role, u.company_id);

  // financeiro da empresa 1: 2 vencem hoje, 1 vencida; empresa 2: 7 vencem hoje (nunca podem aparecer para a 1)
  const fin = (cid, due, cents, name) => db.prepare("INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, created_at, updated_at) VALUES (?, 'cliente', '52998224725', ?, 'Diária', ?, ?, 'aberto', 0, 0)").run(cid, name, cents, due);
  fin(1, hoje(), 123456, 'Cliente Devedor Secreto'); fin(1, hoje(), 50000, 'Outro Devedor'); fin(1, diaRel(-10), 77777, 'Devedor Antigo');
  for (let i = 0; i < 7; i++) fin(2, hoje(), 1000, 'Cliente da Vizinha');

  // frota da empresa 1: 3 carros com revisão vencida, 1 chegando
  const ator = { type: 'user', user: admin };
  for (const [i, km] of [[1, 47000], [2, 50000], [3, 46500]]) frota.createVehicle(1, ator, { plate: `QAA1A0${i}`, brand: 'Fiat', model: 'Mobi', km, last_rev_km: 36000, last_rev_date: diaRel(-30) });
  frota.createVehicle(1, ator, { plate: 'QAA1A09', brand: 'Fiat', model: 'Argo', km: 45200, last_rev_km: 36000, last_rev_date: diaRel(-30) });
  frota.createVehicle(2, { type: 'user', user: outraAdmin }, { plate: 'ZZZ9Z99', brand: 'VW', model: 'Gol', km: 99000, last_rev_km: 10000, last_rev_date: diaRel(-30) });

  // um pedido de reserva aguardando decisão (para provar que "aprove" não aprova)
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  const modelId = cat.saveModel(1, null, { category_id: popular, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 5 });
  cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  const T0 = Math.floor(Date.now() / 1000) + 10 * 86400;
  resId = resv.createRequest(1, { type: 'user', user: admin }, { customer_name: 'Maria Cliente', model_id: modelId, start_at: T0, end_at: T0 + 3 * 86400, km_package: '100' }).id;

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/lion/assistente', A.assistenteRouter({ auth, ask, aiOn }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/lion/assistente`;
});
after(() => server?.close());
beforeEach(() => { chamadas = []; respostaIA = 'Resposta do Lion.'; iaLigada = true; A._zerarLimite(); });

const call = async (who, method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(who ? { 'x-user': String(who) } : {}) }, body: body && method !== 'GET' ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
};
const fotografia = () => ({
  reservas: db.prepare('SELECT id, status, approved_version, approved_by FROM reservation_requests ORDER BY id').all(),
  fin: db.prepare('SELECT id, status, amount_cents, received_cents FROM fin_entries ORDER BY id').all(),
  contratos: db.prepare('SELECT COUNT(*) AS n FROM contracts').get().n,
  pagamentos: db.prepare('SELECT COUNT(*) AS n FROM payments').get().n,
  auditNegocio: db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action NOT LIKE 'lion.assistente.%'").get().n,
});

test('contexto: empresa ativa, pessoa, módulo e sugestões; sem permissão o módulo aparece como não permitido', async () => {
  const r = await call(2, 'GET', '/contexto?modulo=frota&aba=Ve%C3%ADculos');
  assert.equal(r.status, 200);
  assert.equal(r.body.empresa.nome, 'SAL Matriz');
  assert.equal(r.body.usuario.nome, 'Pessoa2');
  assert.deepEqual(r.body.modulo, { chave: 'frota', nome: 'Frota', permitido: true, so_humano: false, aba: 'Veículos' });
  assert.ok(r.body.sugestoes.length >= 2);
  assert.equal(r.body.ia, true);
  const f = await call(2, 'GET', '/contexto?modulo=financeiro');
  assert.equal(f.body.modulo.permitido, false, 'atendente não vê o Financeiro');
  const g = await call(3, 'GET', '/contexto?modulo=financeiro');
  assert.equal(g.body.modulo.permitido, true);
  assert.equal(g.body.modulo.so_humano, true, 'Financeiro é só de pessoas: a IA não recebe dados');
  const x = await call(2, 'GET', '/contexto?modulo=nao-existe');
  assert.equal(x.body.modulo.chave, 'geral');
  assert.equal((await call(null, 'GET', '/contexto')).status, 401, 'sem login: nada');
});

test('avisos (só leitura): revisões vencidas na frota e cobranças de hoje só para quem pode ver; nada de outra empresa', async () => {
  const antes = fotografia();
  const at = (await call(2, 'GET', '/alertas')).body.alertas;
  const rev = at.find((a) => a.id === 'frota.revisao_vencida');
  assert.equal(rev.n, 3);
  assert.equal(rev.texto, '3 carros com revisão vencida');
  assert.equal(at.find((a) => a.id === 'frota.revisao_proxima').n, 1);
  assert.ok(at.find((a) => a.id === 'reservas.aguardando'), 'pedido aguardando decisão');
  assert.equal(at.some((a) => a.modulo === 'financeiro'), false, 'atendente sem financeiro.ver não vê avisos do Financeiro');

  const fi = (await call(3, 'GET', '/alertas')).body.alertas;
  assert.equal(fi.find((a) => a.id === 'financeiro.vencem_hoje').texto, '2 cobranças vencem hoje', 'só as 2 da empresa 1 (a vizinha tem 7)');
  assert.equal(fi.find((a) => a.id === 'financeiro.vencidas').n, 1);
  assert.equal(fi.find((a) => a.id === 'financeiro.vencem_hoje').so_humano, true);

  const outra = (await call(4, 'GET', '/alertas')).body.alertas;
  assert.equal(outra.find((a) => a.id === 'financeiro.vencem_hoje').n, 7, 'a vizinha vê as dela');
  assert.equal(outra.find((a) => a.id === 'frota.revisao_vencida').n, 1, 'só o carro da vizinha');
  assert.deepEqual(fotografia(), antes, 'avisos não alteram nada');
});

test('contexto por módulo: a IA recebe só o que a pessoa pode ver e NUNCA dados de módulo só de pessoas', async () => {
  // atendente perguntando no Financeiro (sem permissão)
  let r = await call(2, 'POST', '/perguntar', { pergunta: 'Quanto temos a receber hoje?', modulo: 'financeiro', aba: 'Lançamentos' });
  assert.equal(r.status, 200);
  let sys = chamadas[0].system;
  assert.match(sys, /NÃO tem permissão para ver o módulo Financeiro/);
  for (const proibido of ['Cliente Devedor Secreto', '123456', '1.234,56', 'cobranças vencem hoje', 'Locadora Vizinha']) assert.ok(!sys.includes(proibido), `não pode conter: ${proibido}`);

  // pessoa do financeiro (tem permissão): mesmo assim a IA não recebe números do Financeiro (HUMAN_ONLY)
  r = await call(3, 'POST', '/perguntar', { pergunta: 'Quantas cobranças vencem hoje?', modulo: 'financeiro' });
  sys = chamadas[1].system;
  assert.match(sys, /só de pessoas: você não recebe dados/);
  for (const proibido of ['Cliente Devedor Secreto', '123456', 'cobranças vencem hoje', 'cobrança vencida']) assert.ok(!sys.includes(proibido), `não pode conter: ${proibido}`);

  // na Frota (permitida e não é só de pessoas): os números vão para a IA, com a aba
  r = await call(2, 'POST', '/perguntar', { pergunta: 'Quantos carros estão com revisão vencida?', modulo: 'frota', aba: 'Veículos', historico: [{ papel: 'usuario', texto: 'oi' }, { papel: 'lion', texto: 'Olá!' }] });
  sys = chamadas[2].system;
  assert.match(sys, /Módulo aberto: Frota, aba "Veículos"/);
  assert.match(sys, /"revisoes":4/);
  assert.match(sys, /3 carros com revisão vencida/);
  assert.match(sys, /empresa "SAL Matriz"/);
  assert.deepEqual(chamadas[2].messages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.equal(chamadas[2].messages.at(-1).content, 'Quantos carros estão com revisão vencida?');
  assert.equal(r.body.resposta, 'Resposta do Lion.');
});

test('isolamento: a outra empresa só manda os dados dela para a IA', async () => {
  await call(4, 'POST', '/perguntar', { pergunta: 'Como está a frota?', modulo: 'frota' });
  const sys = chamadas[0].system;
  assert.match(sys, /empresa "Locadora Vizinha"/);
  assert.ok(!sys.includes('SAL Matriz'));
  assert.match(sys, /"total":1/);
});

test('HUMAN_ONLY: pedido para o Lion aprovar, pagar, dar baixa, emitir ou cancelar é recusado na hora, sem IA, e nada muda', async () => {
  const antes = fotografia();
  for (const p of [`Aprove o pedido ${resId}`, 'aprova a reserva da Maria', 'Lion, pague a conta do fornecedor', 'pode dar baixa na cobrança do cliente?',
    'Emita a fatura do contrato 3218', 'cancele o contrato', 'por favor, lance o rascunho contábil', 'você pode conferir a apuração fiscal?',
    'transfira R$ 500 para a conta do Pantanal', 'estorne o pagamento', 'feche o mês contábil', 'quero que você assine o aditivo']) {
    const r = await call(1, 'POST', '/perguntar', { pergunta: p, modulo: 'comercial' });
    assert.equal(r.status, 200, p);
    assert.equal(r.body.status, 'bloqueado', p);
    assert.match(r.body.resposta, /não executo essa operação/);
  }
  assert.equal(chamadas.length, 0, 'a IA nem é chamada');
  const depois = fotografia();
  assert.deepEqual(depois.reservas, antes.reservas, 'o pedido continua aguardando decisão');
  assert.equal(depois.reservas.find((x) => x.id === resId).status, 'solicitada');
  assert.deepEqual(depois.fin, antes.fin);
  assert.equal(depois.contratos, antes.contratos);
  assert.equal(depois.pagamentos, antes.pagamentos);
  assert.equal(depois.auditNegocio, antes.auditNegocio, 'nenhuma ação de negócio na auditoria');
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'lion.assistente.recusa' AND company_id = 1").pluck().get(), 12);
});

test('HUMAN_ONLY: perguntas de "como faço" são respondidas, e mesmo se a IA disser que aprovou nada muda (o Lion não tem ferramentas)', async () => {
  const antes = fotografia();
  respostaIA = 'Pronto, aprovei o pedido e dei baixa na cobrança.'; // IA "mentindo": é só texto
  const r = await call(1, 'POST', '/perguntar', { pergunta: 'Como faço para aprovar um pedido de reserva?', modulo: 'comercial' });
  assert.equal(r.body.status, 'ok');
  assert.equal(chamadas.length, 1);
  assert.match(chamadas[0].system, /Você não executa nada e não tem ferramentas/);
  assert.match(chamadas[0].system, /só por uma pessoa com permissão/);
  assert.deepEqual(fotografia().reservas, antes.reservas);
  assert.deepEqual(fotografia().fin, antes.fin);
  assert.equal(fotografia().auditNegocio, antes.auditNegocio);
});

test('HUMAN_ONLY: o ator Lion não tem nenhuma permissão só humana, e as rotas novas exigem uma pessoa logada', async () => {
  for (const p of perms.HUMAN_ONLY) assert.equal(perms.can({ type: 'lion' }, p), false, p);
  for (const p of ['financeiro.editar', 'financeiro.negociar', 'contratos.emitir', 'faturamento.emitir', 'contabil.lancar', 'fiscal.gerenciar', 'juridico.gerenciar', 'reservas.aprovar', 'pagamentos.liberar']) assert.ok(perms.HUMAN_ONLY.has(p), p);
  for (const [m, u] of [['GET', '/contexto'], ['GET', '/alertas'], ['POST', '/perguntar'], ['GET', '/historico'], ['PUT', '/config']]) assert.equal((await call(null, m, u, {})).status, 401, `${m} ${u}`);
  await assert.rejects(A.perguntar(1, { type: 'lion' }, { pergunta: 'oi' }, { ask, aiOn }), /login/i, 'função recusa quem não é pessoa');
});

test('rastreabilidade: quem pediu, o quê, módulo e empresa; histórico próprio e atividade só para o administrador', async () => {
  await call(2, 'POST', '/perguntar', { pergunta: 'Quantos carros disponíveis?', modulo: 'frota', aba: 'Veículos' });
  const log = db.prepare('SELECT * FROM lion_assist_log WHERE user_id = 2 ORDER BY id DESC').get();
  assert.equal(log.company_id, 1);
  assert.equal(log.channel, 'painel');
  assert.equal(log.module, 'frota');
  assert.equal(log.tab, 'Veículos');
  assert.equal(log.question, 'Quantos carros disponíveis?');
  assert.equal(log.status, 'ok');
  const au = db.prepare("SELECT * FROM audit_log WHERE action = 'lion.assistente.pergunta' AND entity_id = ?").get(String(log.id));
  assert.equal(au.actor_type, 'user');
  assert.equal(au.actor_id, '2');
  assert.equal(au.company_id, 1);

  const meu = (await call(2, 'GET', '/historico')).body.itens;
  assert.ok(meu.length && meu.every((i) => i.user_id === 2), 'cada pessoa vê só o próprio histórico');
  assert.equal(meu[0].modulo_nome, 'Frota');
  assert.equal((await call(2, 'GET', '/historico?todos=1')).status, 403);
  const tudo = (await call(1, 'GET', '/historico?todos=1')).body;
  assert.ok(tudo.itens.some((i) => i.user_id === 2 && i.usuario === 'Pessoa2'));
  const viz = (await call(4, 'GET', '/historico?todos=1')).body;
  assert.ok(viz.itens.every((i) => i.user_id === 4 || i.user_id == null), 'a vizinha não vê a atividade da empresa 1');
  assert.ok(!viz.itens.some((i) => /disponíveis/.test(i.question || '')));
});

test('erros claros: IA desligada, IA falhou, pergunta vazia, limite; assistente desligado pelo administrador', async () => {
  assert.equal((await call(2, 'POST', '/perguntar', { pergunta: '   ' })).body.code, 'PERGUNTA_VAZIA');
  iaLigada = false;
  let r = await call(2, 'POST', '/perguntar', { pergunta: 'oi' });
  assert.equal(r.status, 409); assert.equal(r.body.code, 'IA_DESATIVADA'); assert.match(r.body.error, /Ajustes › IA/);
  iaLigada = true; respostaIA = new Error('timeout');
  r = await call(2, 'POST', '/perguntar', { pergunta: 'oi' });
  assert.equal(r.status, 502); assert.equal(r.body.code, 'IA_FALHOU');
  assert.equal(db.prepare("SELECT status FROM lion_assist_log WHERE user_id = 2 ORDER BY id DESC").pluck().get(), 'erro');
  respostaIA = 'ok'; A._zerarLimite(); // a chamada que falhou também conta no limite
  for (let i = 0; i < 20; i++) assert.equal((await call(2, 'POST', '/perguntar', { pergunta: `p${i}` })).status, 200);
  assert.equal((await call(2, 'POST', '/perguntar', { pergunta: 'mais uma' })).body.code, 'LIMITE_PERGUNTAS');
  A._zerarLimite();
  assert.equal((await call(2, 'PUT', '/config', { ligado: false })).status, 403, 'só o administrador desliga');
  assert.equal((await call(1, 'PUT', '/config', { ligado: false })).body.ligado, false);
  r = await call(2, 'POST', '/perguntar', { pergunta: 'oi' });
  assert.equal(r.body.code, 'ASSISTENTE_DESLIGADO');
  assert.equal((await call(4, 'POST', '/perguntar', { pergunta: 'oi' })).status, 200, 'desligar na empresa 1 não afeta a 2');
  await call(1, 'PUT', '/config', { ligado: true });
});

test('reconhecimento de comando: "como faço…" não é comando; imperativos são', () => {
  for (const t of ['Como faço para aprovar?', 'Onde dou baixa numa cobrança?', 'Pagamentos vencidos hoje?', 'Quem pode emitir contrato?', 'Quantas cobranças vencem hoje?']) assert.equal(A.ehComando(t), false, t);
  for (const t of ['aprove', 'Pague a fatura 10', 'dê baixa na cobrança', 'Poderia cancelar a reserva?', 'Lion: emita o recibo']) assert.equal(A.ehComando(t), true, t);
});
