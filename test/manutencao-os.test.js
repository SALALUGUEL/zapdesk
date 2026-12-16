// Manutenção: ordens de serviço (Missão M09). Fluxo aberta → orçamento → aprovada → em execução → concluída/cancelada,
// aprovação só por pessoa com manutencao.aprovar (Lion nunca), quem aprovou e quando, carro indisponível em execução,
// custo indo para a rentabilidade sem contar duas vezes, conta a pagar em aberto (nunca paga sozinha), anexos cifrados,
// isolamento entre empresas e rotas HTTP com permissão.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-os-'));
let db, m, f, rent, perms, dash, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const mecanico = U(2, 'agent', 1, '["manutencao.ver","manutencao.editar"]');
const gestor = U(3, 'agent', 1, '["manutencao.ver","manutencao.aprovar"]');
const atendente = U(4); // só as permissões padrão (vê a frota, não vê OS)
const outra = U(5, 'admin', 2);
const financeiro = U(6, 'agent', 1, '["manutencao.ver","manutencao.editar","financeiro.ver","financeiro.editar"]');
const lion = { type: 'lion' };
const CNPJ = '11222333000181';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  m = await import('../src/frota/ordens.js');
  f = await import('../src/frota/store.js');
  rent = await import('../src/frota/rentabilidade.js');
  perms = await import('../src/core/permissions.js');
  dash = await import('../src/lion/dashboard.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2], [6, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, c);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: mecanico.user, 3: gestor.user, 4: atendente.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/manutencao', m.manutencaoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });
let seq = 0;
const carro = (cid = 1, extra = {}) => { seq += 1; return f.createVehicle(cid, cid === 1 ? admin : outra, { plate: `OSA${seq % 10}${String.fromCharCode(65 + Math.floor(seq / 10))}${String(seq).padStart(2, '0')}`, brand: 'Fiat', model: 'Argo', km: 10000, ...extra }); };
const oficina = (cid = 1, cnpj = CNPJ, name = 'Oficina Teste') => {
  const t = Math.floor(Date.now() / 1000);
  return Number(db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, created_at, updated_at) VALUES (?, ?, ?, 'aprovado', ?, ?)").run(cid, cnpj, name, t, t).lastInsertRowid);
};
const ITENS = [{ kind: 'peca', description: 'Pastilha de freio', qty: '2', unit: '150,00' }, { kind: 'servico', description: 'Mão de obra', qty: 1, unit: '200' }];

test('permissões novas existem e são só de pessoas; Lion nunca aprova', () => {
  for (const p of ['manutencao.ver', 'manutencao.editar', 'manutencao.aprovar']) {
    assert.ok(perms.PERMISSIONS[p], p);
    assert.ok(perms.HUMAN_ONLY.has(p), `${p} é HUMAN_ONLY`);
    assert.equal(perms.can(lion, p), false);
  }
  assert.equal(perms.can(atendente, 'manutencao.ver'), false); // não vem no padrão do atendente
  assert.equal(perms.can(admin, 'manutencao.aprovar'), true);
});

test('fluxo completo: abrir, orçamento, aprovar (quem e quando), executar (carro indisponível), concluir', () => {
  const v = carro();
  const sup = oficina();
  const w = m.createOrder(1, mecanico, { vehicle_id: v.id, kind: 'corretiva', km: '10.500', problem: 'Barulho no freio dianteiro', supplier_id: sup, expected_return: '' });
  assert.equal(w.status, 'aberta');
  assert.equal(w.code, 'OS-00001');
  assert.equal(w.supplier_name, 'Oficina Teste');
  assert.equal(w.supplier_doc, CNPJ);
  assert.equal(w.km, 10500);
  assert.equal(db.prepare('SELECT km FROM fleet_vehicles WHERE id = ?').get(v.id).km, 10500); // km do carro sobe
  assert.throws(() => m.submitQuote(1, mecanico, w.id), { code: 'SEM_ITENS' });
  let x = m.setItems(1, mecanico, w.id, ITENS);
  assert.equal(x.items.length, 2);
  assert.equal(x.total_cents, 50000);
  // itens retirados não somem do banco: ficam marcados
  x = m.setItems(1, mecanico, w.id, [ITENS[0], { kind: 'servico', description: 'Mão de obra', qty: '1,5', unit: '200,00' }]);
  assert.equal(x.total_cents, 30000 + 30000);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_work_order_items WHERE work_order_id = ?').pluck().get(w.id), 4);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_work_order_items WHERE work_order_id = ? AND removed_at IS NOT NULL').pluck().get(w.id), 2);
  // aprovar antes de enviar: situação errada
  assert.throws(() => m.approve(1, gestor, w.id), { code: 'SITUACAO_INVALIDA' });
  x = m.submitQuote(1, mecanico, w.id);
  assert.equal(x.status, 'orcamento');
  // quem só edita não aprova; Lion não aprova; nem vê
  assert.throws(() => m.approve(1, mecanico, w.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => m.approve(1, lion, w.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => m.orderDetail(1, lion, w.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => m.approve(1, gestor, w.id, { total_cents: 1 }), { code: 'ORCAMENTO_MUDOU' });
  x = m.approve(1, gestor, w.id, { total_cents: 60000 });
  assert.equal(x.status, 'aprovada');
  assert.equal(x.approved_by, 3);
  assert.ok(x.approved_at > 0);
  assert.equal(x.approved_total_cents, 60000);
  assert.equal(x.approved_by_name, 'U3');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'manutencao.orcamento_aprovado' AND actor_id = '3' AND entity_id = ?").get(String(w.id)));
  // orçamento aprovado não muda
  assert.throws(() => m.setItems(1, mecanico, w.id, ITENS), { code: 'SITUACAO_INVALIDA' });
  // concluir sem iniciar: não
  assert.throws(() => m.finish(1, mecanico, w.id, {}), { code: 'SITUACAO_INVALIDA' });
  x = m.start(1, mecanico, w.id, { expected_return: today() });
  assert.equal(x.status, 'em_execucao');
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').get(v.id).status, 'manutencao');
  // custo acima do aprovado exige justificativa
  assert.throws(() => m.finish(1, mecanico, w.id, { final_cost: '700,00' }), { code: 'JUSTIFICATIVA' });
  x = m.finish(1, mecanico, w.id, { final_cost: '650,00', final_note: 'Disco também estava gasto', km: '10.520' });
  assert.equal(x.status, 'concluida');
  assert.equal(x.final_cost_cents, 65000);
  assert.equal(x.fin_entry_id, null); // não pediu conta a pagar
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').get(v.id).status, 'disponivel'); // liberado
  const s = db.prepare('SELECT * FROM fleet_services WHERE work_order_id = ?').get(w.id);
  assert.equal(s.status, 'feita');
  assert.equal(s.cost_cents, 65000);
  assert.equal(s.kind, 'corretiva');
  assert.equal(s.supplier_id, sup);
  assert.match(s.description, /^OS-00001/);
  // concluída não se edita nem se cancela
  assert.throws(() => m.updateOrder(1, mecanico, w.id, { problem: 'x' }), { code: 'SITUACAO_INVALIDA' });
  assert.throws(() => m.cancel(1, mecanico, w.id, { reason: 'x' }), { code: 'SITUACAO_INVALIDA' });
  const hist = m.orderDetail(1, gestor, w.id).history.map((h) => h.body).join('\n');
  assert.match(hist, /aprovado por U3/);
  assert.match(hist, /Concluída/);
});

test('custo vai para a rentabilidade; conta a pagar fica em aberto e não conta duas vezes', () => {
  const v = carro();
  const w = m.createOrder(1, financeiro, { vehicle_id: v.id, kind: 'revisao', problem: 'Revisão dos 20 mil', supplier_name: 'Mecânica do Zé', supplier_doc: '11.444.777/0001-61' });
  m.setItems(1, financeiro, w.id, [{ kind: 'servico', description: 'Revisão', qty: 1, unit: '800' }]);
  m.submitQuote(1, financeiro, w.id);
  m.approve(1, admin, w.id);
  m.start(1, financeiro, w.id, {});
  // sem financeiro.editar não lança conta a pagar
  assert.throws(() => m.finish(1, mecanico, w.id, { conta_pagar: '1' }), { code: 'SEM_PERMISSAO' });
  const x = m.finish(1, financeiro, w.id, { conta_pagar: '1', due_date: today(), km: 20000 });
  assert.ok(x.fin_entry_id);
  const e = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(x.fin_entry_id);
  assert.equal(e.status, 'aberto'); // nunca paga sozinha
  assert.equal(e.paid_at, null);
  assert.equal(e.audience, 'fornecedor');
  assert.equal(e.amount_cents, 80000);
  assert.equal(e.doc, '11444777000161');
  assert.equal(e.source, 'manutencao');
  assert.equal(e.source_ref, `os:${w.id}`);
  assert.equal(e.plate, v.plate);
  assert.equal(e.visible, 0);
  assert.equal(x.fin_entry.status, 'aberto');
  // revisão concluída vira a "última revisão" do carro (a Frota recalcula a próxima)
  const car = db.prepare('SELECT last_rev_date, last_rev_km FROM fleet_vehicles WHERE id = ?').get(v.id);
  assert.equal(car.last_rev_date, today());
  assert.equal(car.last_rev_km, 20000);
  // rentabilidade: R$ 800 de manutenção; a conta a pagar com a placa NÃO entra de novo como fornecedor
  const r = rent.profitability(1, { preset: '30' }).list.find((y) => y.plate === v.plate);
  assert.equal(r.maintenance_cents, 80000);
  assert.equal(r.supplier_cents, 0);
  assert.equal(r.costs_cents, 80000);
});

test('sem CNPJ da oficina não gera conta a pagar; cancelamento libera o carro e guarda o motivo', () => {
  const v = carro();
  const w = m.createOrder(1, financeiro, { vehicle_id: v.id, kind: 'sinistro', problem: 'Batida traseira', supplier_name: 'Funilaria sem CNPJ' });
  m.setItems(1, financeiro, w.id, [{ description: 'Para-choque', unit: '1.200,00' }]);
  m.submitQuote(1, financeiro, w.id);
  m.approve(1, gestor, w.id);
  m.start(1, financeiro, w.id, {});
  assert.throws(() => m.finish(1, financeiro, w.id, { conta_pagar: '1' }), { code: 'SEM_CNPJ' });
  assert.equal(m.orderDetail(1, gestor, w.id).status, 'em_execucao'); // nada mudou
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_services WHERE work_order_id = ?').pluck().get(w.id), 0);
  assert.throws(() => m.cancel(1, financeiro, w.id, {}), { code: 'SEM_MOTIVO' });
  const x = m.cancel(1, financeiro, w.id, { reason: 'Seguradora assumiu o conserto' });
  assert.equal(x.status, 'cancelada');
  assert.equal(x.cancel_reason, 'Seguradora assumiu o conserto');
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').get(v.id).status, 'disponivel');
  assert.ok(db.prepare('SELECT 1 FROM fleet_work_orders WHERE id = ?').get(w.id)); // não apaga
});

test('reprovação volta para aberta com motivo; carro locado não vai para a oficina', () => {
  const v = carro();
  const w = m.createOrder(1, mecanico, { vehicle_id: v.id, kind: 'preventiva', problem: 'Troca de óleo', supplier_name: 'Posto' });
  m.setItems(1, mecanico, w.id, [{ description: 'Óleo 5W30', qty: '4', unit: '45' }]);
  m.submitQuote(1, mecanico, w.id);
  assert.throws(() => m.reject(1, gestor, w.id, {}), { code: 'SEM_MOTIVO' });
  let x = m.reject(1, gestor, w.id, { reason: 'Caro demais, pedir outro orçamento' });
  assert.equal(x.status, 'aberta');
  assert.equal(x.reject_reason, 'Caro demais, pedir outro orçamento');
  m.submitQuote(1, mecanico, w.id);
  m.approve(1, gestor, w.id);
  f.startUse(1, admin, v.id, { customer_name: 'Cliente', start_date: today() });
  assert.throws(() => m.start(1, mecanico, w.id, {}), { code: 'VEICULO_EM_USO' });
  x = m.orderDetail(1, mecanico, w.id);
  assert.equal(x.status, 'aprovada');
});

test('validações: veículo, tipo, descrição, CNPJ, permissão de editar', () => {
  const v = carro();
  assert.throws(() => m.createOrder(1, mecanico, { vehicle_id: 999999, kind: 'corretiva', problem: 'x' }), { code: 'VEICULO_INVALIDO' });
  assert.throws(() => m.createOrder(1, mecanico, { vehicle_id: v.id, kind: 'xx', problem: 'x' }), { code: 'TIPO_INVALIDO' });
  assert.throws(() => m.createOrder(1, mecanico, { vehicle_id: v.id, kind: 'corretiva', problem: '  ' }), { code: 'SEM_DESCRICAO' });
  assert.throws(() => m.createOrder(1, mecanico, { vehicle_id: v.id, kind: 'corretiva', problem: 'x', supplier_doc: '123' }), { code: 'DOC_INVALIDO' });
  assert.throws(() => m.createOrder(1, gestor, { vehicle_id: v.id, kind: 'corretiva', problem: 'x' }), { code: 'SEM_PERMISSAO' }); // aprova mas não edita
  assert.throws(() => m.createOrder(1, lion, { vehicle_id: v.id, kind: 'corretiva', problem: 'x' }), { code: 'SEM_PERMISSAO' });
  const w = m.createOrder(1, mecanico, { vehicle_id: v.id, kind: 'corretiva', problem: 'Luz do motor' });
  assert.throws(() => m.submitQuote(1, mecanico, w.id), { code: 'SEM_OFICINA' });
  assert.throws(() => m.setItems(1, mecanico, w.id, [{ description: 'x', unit: '' }]), { code: 'VALOR_INVALIDO' });
  assert.throws(() => m.setItems(1, mecanico, w.id, [{ description: '', unit: '1' }]), { code: 'ITEM_INVALIDO' });
  const y = m.updateOrder(1, mecanico, w.id, { supplier_name: 'Auto Elétrica', expected_return: today() });
  assert.equal(y.supplier_name, 'Auto Elétrica');
  assert.equal(y.expected_return, today());
});

test('isolamento entre empresas: OS, veículo e fornecedor de outra empresa não aparecem nem servem', () => {
  const v1 = carro(1);
  const w1 = m.createOrder(1, mecanico, { vehicle_id: v1.id, kind: 'corretiva', problem: 'Empresa 1' });
  const v2 = carro(2);
  const sup2 = oficina(2, '11444777000161', 'Oficina da outra');
  assert.throws(() => m.createOrder(1, mecanico, { vehicle_id: v2.id, kind: 'corretiva', problem: 'x' }), { code: 'VEICULO_INVALIDO' });
  assert.throws(() => m.createOrder(1, mecanico, { vehicle_id: v1.id, kind: 'corretiva', problem: 'x', supplier_id: sup2 }), { code: 'FORNECEDOR_INVALIDO' });
  const w2 = m.createOrder(2, outra, { vehicle_id: v2.id, kind: 'corretiva', problem: 'Empresa 2', supplier_id: sup2 });
  assert.equal(w2.code, 'OS-00001'); // numeração própria por empresa
  assert.throws(() => m.orderDetail(2, outra, w1.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.orderDetail(1, admin, w2.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.cancel(2, outra, w1.id, { reason: 'x' }), { code: 'NAO_ENCONTRADO' });
  assert.ok(m.listOrders(2, outra, { status: '' }).every((x) => x.company_id === 2));
  assert.ok(!m.listOrders(1, admin, { status: '' }).some((x) => x.id === w2.id));
  assert.equal(m.companySummary(2).abertas, 1);
  assert.ok(!m.meta(1, admin).suppliers.some((s) => s.id === sup2));
});

test('anexos cifrados em DATA_DIR/manutencao e na lista do backup', async () => {
  const v = carro();
  const w = m.createOrder(1, mecanico, { vehicle_id: v.id, kind: 'corretiva', problem: 'Anexos' });
  assert.throws(() => m.addFile(1, mecanico, w.id, { buffer: Buffer.from('texto'), originalname: 'a.txt' }), { code: 'ARQUIVO_INVALIDO' });
  const x = m.addFile(1, mecanico, w.id, { buffer: PDF, originalname: 'orcamento.pdf' }, 'orcamento');
  assert.equal(x.files.length, 1);
  assert.equal(x.files[0].kind, 'orcamento');
  const row = db.prepare('SELECT file FROM fleet_work_order_files WHERE work_order_id = ?').get(w.id);
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'manutencao', row.file));
  assert.ok(!raw.includes(Buffer.from('%PDF')), 'gravado cifrado');
  assert.deepEqual(m.readFile(1, gestor, w.id, x.files[0].id).buffer, PDF);
  assert.throws(() => m.readFile(2, outra, w.id, x.files[0].id), { code: 'NAO_ENCONTRADO' });
  const { FOLDERS } = await import('../src/backup-arquivos.js');
  assert.ok(FOLDERS.some((d) => d.dir === 'manutencao' && d.cifrado));
});

test('painel: OS abertas e aguardando aprovação; revisões chegando', () => {
  const s = m.companySummary(1);
  assert.ok(s.abertas >= 3);
  assert.ok(s.custo_mes_cents >= 65000 + 80000);
  const v = carro(1, { last_rev_km: 1000, last_rev_date: '2020-01-01', km: 50000 });
  const rev = m.revisionAlerts(1);
  assert.ok(rev.some((r) => r.vehicle_id === v.id && r.level === 'vencido' && !r.has_open_os));
  m.createOrder(1, mecanico, { vehicle_id: v.id, kind: 'revisao', problem: 'Revisão atrasada' });
  assert.ok(m.revisionAlerts(1).find((r) => r.vehicle_id === v.id).has_open_os);
  const o = dash.dashboard(1, { period: '30d' }).operacao;
  assert.ok(o.ordens_servico.abertas >= 1);
  assert.ok('aguardando_aprovacao' in o.ordens_servico);
});

test('rotas HTTP: permissão, fluxo e isolamento', async () => {
  const v = carro();
  const sup = oficina(1, '11444777000161', 'Oficina HTTP');
  assert.equal((await call(4, '/api/manutencao/os')).status, 403); // atendente sem manutencao.ver
  assert.equal((await call(9, '/api/manutencao/os')).status, 401);
  let r = await call(2, '/api/manutencao/os', { method: 'POST', body: JSON.stringify({ vehicle_id: v.id, kind: 'corretiva', problem: 'Pelo HTTP', supplier_id: sup }) });
  assert.equal(r.status, 200);
  const w = await r.json();
  r = await call(2, `/api/manutencao/os/${w.id}/itens`, { method: 'PUT', body: JSON.stringify({ items: ITENS }) });
  assert.equal((await r.json()).total_cents, 50000);
  assert.equal((await call(2, `/api/manutencao/os/${w.id}/enviar`, { method: 'POST' })).status, 200);
  r = await call(2, `/api/manutencao/os/${w.id}/aprovar`, { method: 'POST', body: '{}' });
  assert.equal(r.status, 403);
  r = await call(3, `/api/manutencao/os/${w.id}/aprovar`, { method: 'POST', body: JSON.stringify({ total_cents: 50000 }) });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).status, 'aprovada');
  assert.equal((await call(5, `/api/manutencao/os/${w.id}`)).status, 404); // outra empresa
  const fd = new FormData();
  fd.append('kind', 'nota');
  fd.append('file', new Blob([PDF], { type: 'application/pdf' }), 'nota.pdf');
  r = await call(2, `/api/manutencao/os/${w.id}/anexos`, { method: 'POST', body: fd });
  assert.equal(r.status, 200);
  const fid = (await r.json()).files[0].id;
  r = await call(3, `/api/manutencao/os/${w.id}/anexos/${fid}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.equal((await call(5, `/api/manutencao/os/${w.id}/anexos/${fid}`)).status, 404);
  r = await call(1, '/api/manutencao/meta');
  const meta = await r.json();
  assert.equal(meta.can_approve, true);
  assert.ok(meta.kinds.sinistro);
  r = await call(3, `/api/manutencao/os?status=&vehicle_id=${v.id}`);
  assert.equal((await r.json()).list.length, 1);
});
