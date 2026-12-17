// Governança — aprovação em alçadas (migração 067): sem regra nada muda; faixa de valor; dois níveis em ordem;
// autoaprovação bloqueada (e liberada quando a regra permite); a mesma pessoa não cumpre duas etapas; fora do nível
// não aprova; o Lion nunca aprova; isolamento entre empresas; histórico e fila "Aguardando minha aprovação";
// aplicação real nas OS de manutenção e nas compras; rotas HTTP com a permissão governanca.alcadas.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-alcadas-'));

let db, A, m, c, f, perms, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const mecanico = U(2, 'agent', 1, '["manutencao.ver","manutencao.editar"]');
const gestorOS = U(3, 'agent', 1, '["manutencao.ver","manutencao.editar","manutencao.aprovar","compras.aprovar","compras.solicitar","compras.gerenciar"]');
const controller = U(4, 'agent', 1, '["manutencao.ver","manutencao.aprovar","compras.aprovar"]');
const diretor = U(5, 'agent', 1, '["manutencao.ver","manutencao.aprovar","compras.aprovar"]');
const comprador = U(6, 'agent', 1, '["compras.solicitar","compras.gerenciar"]');
const outra = U(7, 'admin', 2);
const governanca = U(8, 'agent', 1, '["governanca.alcadas"]');
const outroOutra = U(9, 'agent', 2, '["manutencao.ver","manutencao.editar","manutencao.aprovar"]');
const lion = { type: 'lion' };
const CNPJ = '11222333000181';
let lvGestor, lvControl, lvDiretoria, lvOutra;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  A = await import('../src/alcadas.js');
  m = await import('../src/frota/ordens.js');
  c = await import('../src/compras.js');
  f = await import('../src/frota/store.js');
  perms = await import('../src/core/permissions.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, mecanico, gestorOS, controller, diretor, comprador, outra, governanca, outroOutra]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id);
  }
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries([admin, mecanico, gestorOS, controller, diretor, comprador, outra, governanca].map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/alcadas', A.alcadasRouter({ auth }));
  app.use('/api/manutencao', m.manutencaoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};
let seq = 0;
const carro = (cid = 1) => { seq += 1; return f.createVehicle(cid, cid === 1 ? admin : outra, { plate: `ALC${seq}A${String(seq).padStart(2, '0')}`, brand: 'Fiat', model: 'Argo', km: 10000 }); };
const oficina = (cid = 1) => {
  const ex = db.prepare('SELECT id FROM suppliers WHERE company_id = ? AND cnpj = ?').pluck().get(cid, CNPJ);
  const t = Math.floor(Date.now() / 1000);
  return ex || Number(db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, created_at, updated_at) VALUES (?, ?, 'Oficina', 'aprovado', ?, ?)").run(cid, CNPJ, t, t).lastInsertRowid);
};
/** OS aguardando aprovação com o valor pedido (em reais). */
const osAguardando = (reais, cid = 1, quem = mecanico) => {
  const w = m.createOrder(cid, quem, { vehicle_id: carro(cid).id, kind: 'corretiva', problem: 'Freio', supplier_id: oficina(cid) });
  m.setItems(cid, quem, w.id, [{ kind: 'servico', description: 'Mão de obra', qty: 1, unit: String(reais) }]);
  return m.submitQuote(cid, quem, w.id);
};
const compraAguardando = (reais, quem = comprador) => {
  let p = c.createPurchase(1, quem, { title: `Compra ${reais}`, items: [{ description: 'Peça', qty: 1, unit: String(reais) }] });
  p = c.updatePurchase(1, quem, p.id, { supplier_name: 'Loja X', supplier_doc: CNPJ });
  return c.submit(1, quem, p.id);
};
const deny = (fn, code) => assert.throws(fn, (e) => e.status === 403 && (!code || e.code === code));

test('migração 067, permissão governanca.alcadas só de pessoas; tipos só dos módulos que já têm aprovação', () => {
  for (const t of ['alc_levels', 'alc_rules', 'alc_decisions']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t), t);
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '067_alcadas'").get());
  assert.ok(perms.PERMISSIONS['governanca.alcadas']);
  assert.ok(perms.HUMAN_ONLY.has('governanca.alcadas'));
  assert.equal(perms.can(lion, 'governanca.alcadas'), false);
  assert.equal(perms.can(admin, 'governanca.alcadas'), true);
  assert.equal(perms.can(mecanico, 'governanca.alcadas'), false);
  assert.deepEqual(Object.keys(A.TIPOS).sort(), ['compra', 'orcamento', 'os', 'preco']);
});

test('SEM REGRA nada muda: OS e compra aprovadas por uma pessoa, inclusive quem pediu; nada gravado nas alçadas', () => {
  assert.deepEqual(A.checkAlcada(1, 'os', 999999, gestorOS, { requesterId: 3, refId: 1 }), { regra: null, concluida: true });
  const w = osAguardando(500, 1, gestorOS); // gestor abriu e aprova a própria (comportamento atual)
  const x = m.approve(1, gestorOS, w.id, { total_cents: w.total_cents });
  assert.equal(x.status, 'aprovada');
  assert.equal(x.alcada, undefined);
  const p = compraAguardando(300, gestorOS);
  const y = c.approve(1, gestorOS, p.id, { rev: p.rev, total_cents: p.total_cents });
  assert.equal(y.status, 'aprovada');
  assert.equal(db.prepare('SELECT COUNT(*) FROM alc_decisions').pluck().get(), 0);
  // o Lion nunca aprova, com ou sem regra
  deny(() => A.checkAlcada(1, 'os', 100, lion, { refId: 1 }));
});

test('cadastro: só governanca.alcadas (e admin) configura; níveis por usuário ou permissão; faixas não se sobrepõem', () => {
  deny(() => A.createLevel(1, gestorOS, { name: 'X', user_ids: [3] }));
  deny(() => A.createLevel(1, lion, { name: 'X', user_ids: [3] }));
  assert.throws(() => A.createLevel(1, governanca, { name: 'Vazio' }), { code: 'NIVEL_VAZIO' });
  assert.throws(() => A.createLevel(1, governanca, { name: 'Outra empresa', user_ids: [7] }), { code: 'USUARIO_INVALIDO' });
  lvGestor = A.createLevel(1, governanca, { name: 'Gestor do setor', perm: 'manutencao.aprovar' });
  lvControl = A.createLevel(1, governanca, { name: 'Controladoria', user_ids: [4] });
  lvDiretoria = A.createLevel(1, admin, { name: 'Diretoria', user_ids: '5' });
  assert.deepEqual(lvDiretoria.user_ids, [5]);
  assert.equal(A.inLevel(lvGestor, gestorOS), true);
  assert.equal(A.inLevel(lvControl, gestorOS), false);
  // OS: até 1.000 → gestor; 1.000,01 a 10.000 → controladoria + diretoria; acima → diretoria 2x (duas pessoas)
  A.createRule(1, governanca, { tipo: 'os', min: '0', max: '1.000,00', level1_id: lvGestor.id });
  assert.throws(() => A.createRule(1, governanca, { tipo: 'os', min: '500', max: '2000', level1_id: lvGestor.id }), { code: 'FAIXA_SOBREPOSTA' });
  assert.throws(() => A.createRule(1, governanca, { tipo: 'os', min: '5000', max: '100', level1_id: lvGestor.id }), { code: 'FAIXA_INVALIDA' });
  assert.throws(() => A.createRule(1, governanca, { tipo: 'pagamento', min: '0', level1_id: lvGestor.id }), { code: 'TIPO_INVALIDO' });
  const r2 = A.createRule(1, governanca, { tipo: 'os', min: '1.000,01', max: '10.000,00', level1_id: lvControl.id, level2_id: lvDiretoria.id });
  assert.equal(r2.etapas, 2);
  const r3 = A.createRule(1, governanca, { tipo: 'os', min: '10.000,01', max: '', level1_id: lvGestor.id, aprovacoes: 1 });
  assert.equal(r3.max_cents, null);
  // nível de outra empresa não serve
  lvOutra = A.createLevel(2, outra, { name: 'Diretoria Outra', user_ids: [9] });
  assert.throws(() => A.createRule(1, governanca, { tipo: 'compra', min: '0', level1_id: lvOutra.id }), { code: 'NIVEL_INVALIDO' });
  assert.ok(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action LIKE 'alcadas.%'").pluck().get() >= 5);
});

test('faixa de valor: a regra certa vale para cada valor; acima da faixa do gestor ele já não aprova sozinho', () => {
  assert.equal(A.ruleFor(1, 'os', 100000).level1_id, lvGestor.id);
  assert.equal(A.ruleFor(1, 'os', 100001).level1_id, lvControl.id);
  assert.equal(A.ruleFor(1, 'os', 1000000).level2_id, lvDiretoria.id);
  assert.equal(A.ruleFor(1, 'os', 1000001).level2_id, null);
  assert.equal(A.ruleFor(1, 'compra', 100), null, 'compra ainda sem regra');
  // R$ 800: gestor (nível por permissão) aprova em 1 etapa
  const w = osAguardando(800);
  const x = m.approve(1, gestorOS, w.id, { total_cents: w.total_cents, note: 'ok' });
  assert.equal(x.status, 'aprovada');
  assert.equal(x.alcada.concluida, true);
  // R$ 5.000: gestor não está na controladoria → FORA_DA_ALCADA, e a OS continua aguardando
  const w2 = osAguardando(5000);
  deny(() => m.approve(1, gestorOS, w2.id, { total_cents: w2.total_cents }), 'FORA_DA_ALCADA');
  assert.equal(m.orderDetail(1, admin, w2.id).status, 'orcamento');
});

test('dois níveis em ordem (OS real): controladoria e depois diretoria; só conclui na 2ª; histórico com quem/nível/quando/comentário', async () => {
  const w = osAguardando(5000);
  // diretoria antes da controladoria: fora da etapa
  deny(() => m.approve(1, diretor, w.id, { total_cents: w.total_cents }), 'FORA_DA_ALCADA');
  let x = m.approve(1, controller, w.id, { total_cents: w.total_cents, note: 'Conferido com 3 orçamentos' });
  assert.equal(x.status, 'orcamento', 'ainda não concluiu');
  assert.equal(x.alcada.concluida, false);
  assert.equal(x.alcada.etapa, 1);
  assert.deepEqual(x.alcada.faltam.map((s) => s.level_name), ['Diretoria']);
  assert.equal(db.prepare('SELECT approved_by FROM fleet_work_orders WHERE id = ?').pluck().get(w.id), null);
  // a fila do diretor mostra a OS; a do controller não (já aprovou)
  assert.ok(A.myQueue(1, diretor).some((q) => q.tipo === 'os' && q.ref_id === w.id && q.etapa === 2));
  assert.ok(!A.myQueue(1, controller).some((q) => q.ref_id === w.id && q.tipo === 'os'));
  x = m.approve(1, diretor, w.id, { total_cents: w.total_cents });
  assert.equal(x.status, 'aprovada');
  assert.equal(x.approved_by, 5);
  assert.equal(x.alcada.concluida, true);
  const h = A.history(1, admin, { tipo: 'os', ref_id: w.id });
  assert.deepEqual(h.map((d) => [d.step, d.level_name, d.user_id, d.decision]).reverse(), [[1, 'Controladoria', 4, 'aprovado'], [2, 'Diretoria', 5, 'aprovado']]);
  assert.equal(h.at(-1).comment, 'Conferido com 3 orçamentos');
  assert.ok(h.every((d) => d.at > 0 && d.closed_reason === 'concluida'));
  assert.ok(!A.myQueue(1, diretor).some((q) => q.ref_id === w.id && q.tipo === 'os'));
  // pela rota HTTP
  const r = await call('GET', `/api/alcadas/historico?tipo=os&ref_id=${w.id}`, 1);
  assert.equal(r.status, 200);
  assert.equal(r.data.list.length, 2);
});

test('mesma pessoa não cumpre as duas etapas; orçamento alterado zera as aprovações anteriores; reprovação encerra a rodada', () => {
  // acima de 10 mil: um nível só (gestor) → mas criamos uma regra de 2 etapas do MESMO nível para compras
  const lvCompras = A.createLevel(1, governanca, { name: 'Aprovadores de compras', perm: 'compras.aprovar' });
  A.createRule(1, governanca, { tipo: 'compra', min: '0', max: '', level1_id: lvCompras.id, level2_id: lvCompras.id });
  let p = compraAguardando(2000);
  let y = c.approve(1, controller, p.id, { rev: p.rev, total_cents: p.total_cents });
  assert.equal(y.status, 'aguardando_aprovacao');
  assert.equal(y.rev, p.rev, 'aprovação parcial não muda a versão');
  assert.throws(() => c.approve(1, controller, p.id, { rev: y.rev, total_cents: y.total_cents }), { code: 'JA_APROVOU' });
  // a requisição muda (nova versão): a aprovação anterior deixa de contar
  p = c.setLines(1, comprador, p.id, [{ description: 'Peça', qty: 1, unit: '2100' }]);
  y = c.approve(1, controller, p.id, { rev: p.rev, total_cents: p.total_cents });
  assert.equal(y.alcada.etapa, 1, 'recomeçou da etapa 1');
  assert.equal(db.prepare("SELECT COUNT(*) FROM alc_decisions WHERE tipo = 'compra' AND ref_id = ? AND closed_reason = 'item_mudou'").pluck().get(p.id), 1);
  // reprovação: registra no histórico e encerra a rodada
  y = c.reject(1, diretor, p.id, { reason: 'Sem 3 cotações' });
  assert.equal(y.status, 'aberta');
  const h = A.history(1, admin, { tipo: 'compra', ref_id: p.id });
  assert.equal(h[0].decision, 'reprovado');
  assert.equal(h[0].comment, 'Sem 3 cotações');
  assert.equal(db.prepare("SELECT COUNT(*) FROM alc_decisions WHERE tipo = 'compra' AND ref_id = ? AND closed_at IS NULL").pluck().get(p.id), 0);
  // resubmetida: duas pessoas diferentes concluem
  p = c.submit(1, comprador, p.id);
  y = c.approve(1, diretor, p.id, { rev: p.rev, total_cents: p.total_cents });
  assert.equal(y.status, 'aguardando_aprovacao');
  y = c.approve(1, controller, p.id, { rev: y.rev, total_cents: y.total_cents });
  assert.equal(y.status, 'aprovada');
  assert.equal(y.approved_total_cents, 210000);
});

test('autoaprovação: bloqueada por padrão quando há regra (OS e compras); liberada quando a regra permite', () => {
  // gestor abre a OS de R$ 300 (faixa do gestor) e tenta aprovar a própria
  const w = osAguardando(300, 1, gestorOS);
  deny(() => m.approve(1, gestorOS, w.id, { total_cents: w.total_cents }), 'AUTOAPROVACAO');
  assert.ok(!A.myQueue(1, gestorOS).some((q) => q.tipo === 'os' && q.ref_id === w.id), 'nem aparece na fila dele');
  assert.ok(A.myQueue(1, controller).some((q) => q.tipo === 'os' && q.ref_id === w.id), 'controller tem manutencao.aprovar = nível gestor');
  // compra: quem pediu (ou enviou) também não aprova
  const p = compraAguardando(100, gestorOS);
  deny(() => c.approve(1, gestorOS, p.id, { rev: p.rev, total_cents: p.total_cents }), 'AUTOAPROVACAO');
  // a regra passa a permitir autoaprovação
  const rule = A.ruleFor(1, 'os', 30000);
  A.updateRule(1, governanca, rule.id, { allow_self: true });
  const x = m.approve(1, gestorOS, w.id, { total_cents: w.total_cents });
  assert.equal(x.status, 'aprovada');
});

test('Lion nunca aprova; isolamento entre empresas (regras, fila, histórico)', async () => {
  const w = osAguardando(300);
  deny(() => m.approve(1, lion, w.id, { total_cents: w.total_cents }));
  deny(() => A.checkAlcada(1, 'os', 30000, lion, { refId: w.id }));
  deny(() => A.myQueue(1, lion));
  deny(() => A.listRules(1, lion));
  // empresa 2 não tem regra: lá nada muda (o admin dela aprova a própria OS)
  assert.equal(A.ruleFor(2, 'os', 30000), null);
  const w2 = osAguardando(300, 2, outroOutra);
  assert.equal(m.approve(2, outroOutra, w2.id, { total_cents: w2.total_cents }).status, 'aprovada');
  assert.equal(A.listRules(2, outra).length, 0);
  assert.equal(A.history(2, outra).length, 0);
  assert.equal(A.myQueue(2, outra).length, 0);
  // regra/nível de uma empresa não são alterados pela outra
  const r1 = A.listRules(1, admin)[0];
  assert.throws(() => A.updateRule(2, outra, r1.id, { allow_self: true }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => A.updateLevel(2, outra, lvGestor.id, { name: 'X' }), { code: 'NIVEL_INVALIDO' });
  assert.equal((await call('GET', '/api/alcadas/regras', 7)).data.list.length, 0);
});

test('rotas HTTP: gerenciar exige governanca.alcadas; fila e resumo para quem aprova; aprovação parcial pela rota da OS', async () => {
  assert.equal((await call('POST', '/api/alcadas/niveis', 3, { name: 'X', user_ids: [3] })).status, 403);
  assert.equal((await call('POST', '/api/alcadas/regras', 2, { tipo: 'os', level1_id: lvGestor.id })).status, 403);
  assert.equal((await call('GET', '/api/alcadas/regras', 2)).status, 200, 'mecânico vê as regras de OS (manutencao.ver)');
  assert.equal((await call('GET', '/api/alcadas/regras', 6)).status, 200);
  const meta = await call('GET', '/api/alcadas/meta', 8);
  assert.equal(meta.data.can_manage, true);
  assert.ok(meta.data.users.length >= 5);
  const lv = await call('PUT', `/api/alcadas/niveis/${lvDiretoria.id}`, 8, { user_ids: [5, 1] });
  assert.equal(lv.status, 200);
  assert.deepEqual(lv.data.user_ids, [5, 1]);
  const w = osAguardando(4000);
  const r1 = await call('POST', `/api/manutencao/os/${w.id}/aprovar`, 4, { total_cents: w.total_cents });
  assert.equal(r1.status, 200);
  assert.equal(r1.data.status, 'orcamento');
  assert.equal(r1.data.alcada.concluida, false);
  const s = await call('GET', '/api/alcadas/resumo', 5);
  assert.ok(s.data.fila >= 1);
  const q = await call('GET', '/api/alcadas/fila', 5);
  assert.ok(q.data.list.some((i) => i.tipo === 'os' && i.ref_id === w.id && i.nivel === 'Diretoria'));
  const self = await call('POST', `/api/manutencao/os/${w.id}/aprovar`, 4, { total_cents: w.total_cents });
  assert.equal(self.status, 409);
  assert.equal(self.data.code, 'JA_APROVOU');
  const r2 = await call('POST', `/api/manutencao/os/${w.id}/aprovar`, 5, { total_cents: w.total_cents });
  assert.equal(r2.data.status, 'aprovada');
  // desativar a regra devolve o comportamento antigo
  for (const r of A.listRules(1, admin).filter((x) => x.tipo === 'os')) A.updateRule(1, governanca, r.id, { active: false });
  const w3 = osAguardando(5000, 1, gestorOS);
  assert.equal(m.approve(1, gestorOS, w3.id, { total_cents: w3.total_cents }).status, 'aprovada');
});
