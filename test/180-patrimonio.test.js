// Frente 180 — revisão de defeitos do Patrimônio/OS/Compras (frente 170). Dados FICTÍCIOS.
//  1. OS com pagamentos em rascunho (170) não lança OUTRA conta a pagar ao concluir (pagaria a oficina duas vezes).
//  2. Compra com pagamentos em rascunho (170) não lança OUTRA conta a pagar no recebimento.
//  3. Planilhas da OS e da agenda de preventiva não levam fórmula para o Excel.
//  4. Arquivo acima do limite: resposta 400 em português (era 500).
//  5. As pastas de anexos cifrados novas (167, 170, 171) entram na cópia de segurança dos arquivos.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-180-pat-'));
let db, B, O, PL, CP, C, F, ORD, R, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const CNPJ = '11222333000181';
let seq = 0;
const carro = (extra = {}) => { seq += 1; return F.createVehicle(1, admin, { plate: `PTB${seq % 10}B${String(seq).padStart(2, '0')}`, brand: 'Fiat', model: 'Argo', km: 10000, ...extra }); };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  B = await import('../src/frota/p170-base.js');
  O = await import('../src/frota/os-170.js');
  PL = await import('../src/frota/plano-170.js');
  CP = await import('../src/compras-170.js');
  C = await import('../src/compras.js');
  F = await import('../src/frota/store.js');
  ORD = await import('../src/frota/ordens.js');
  R = await import('../src/frota/p170-routes.js');
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (1, 'U1', 'u180p1', 'x', 'admin', 1)").run();
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { if (req.get('x-user') !== '1') return res.status(401).json({ error: 'login' }); req.user = admin.user; return next(); };
  app.use('/api/frota-patrimonio', R.frotaPatrimonioRouter({ auth }));
  const K = await import('../src/crm/carteira-174.js');
  app.use('/api/crm-174', K.crm174Router({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

function osAprovada(problem = 'Revisão') {
  const v = carro();
  const w = ORD.createOrder(1, admin, { vehicle_id: v.id, kind: 'corretiva', km: '10100', problem, supplier_name: 'Oficina Ficticia', supplier_doc: CNPJ });
  O.updateOsExtra(1, admin, w.id, { maint_type: 'externa' });
  O.setItemsFull(1, admin, w.id, [{ product_type: 'material', description: 'Para-choque', qty: 1, unit: '650' }]);
  O.setPayments(1, admin, w.id, { payments: [{ method: 'boleto', value: '650', installments: 1 }], fin_first_due: '2027-01-05' });
  ORD.submitQuote(1, admin, w.id);
  ORD.approve(1, admin, w.id, { rev: ORD.orderDetail(1, admin, w.id).rev, confirm_cents: ORD.orderDetail(1, admin, w.id).total_cents });
  return w;
}

test('180: OS com pagamentos em rascunho não lança outra conta a pagar ao concluir', () => {
  const w = osAprovada();
  const gp = O.generatePayables(1, admin, w.id);
  assert.equal(gp.drafts.length, 1);
  ORD.start(1, admin, w.id, {});
  assert.throws(() => ORD.finish(1, admin, w.id, { conta_pagar: 1, due_date: '2027-01-05' }), (e) => e.status === 409 && /rascunho/i.test(e.message), 'recusa a segunda conta a pagar');
  // aprovado o rascunho (já está no Financeiro), continua recusando; sem pedir a conta a pagar, conclui normalmente
  B.approveDrafts(1, admin, [gp.drafts[0].id]);
  assert.throws(() => ORD.finish(1, admin, w.id, { conta_pagar: 1, due_date: '2027-01-05' }), (e) => e.status === 409);
  ORD.finish(1, admin, w.id, {});
  assert.equal(db.prepare("SELECT COUNT(*) FROM fin_entries WHERE company_id = 1 AND audience = 'fornecedor' AND status <> 'cancelado' AND description LIKE 'Manutenção%'").pluck().get(), 1, 'uma conta a pagar só');
  // rascunho descartado: a conclusão volta a poder lançar a conta
  const w2 = osAprovada('Freios');
  const g2 = O.generatePayables(1, admin, w2.id);
  B.discardDrafts(1, admin, [g2.drafts[0].id], 'forma de pagamento errada');
  ORD.start(1, admin, w2.id, {});
  ORD.finish(1, admin, w2.id, { conta_pagar: 1, due_date: '2027-01-05' });
  assert.ok(db.prepare('SELECT fin_entry_id FROM fleet_work_orders WHERE id = ?').pluck().get(w2.id));
});

test('180: compra com pagamentos em rascunho não lança outra conta a pagar no recebimento', () => {
  const p = C.createPurchase(1, admin, { title: 'Pneus ficticios', items: [{ description: 'Pneu 175/70', qty: 4, unit: '300' }] });
  const item = CP.purchaseExtra(1, admin, p.id).items[0];
  const q = C.addQuote(1, admin, p.id, { supplier_name: 'Pneus Ficticia SA', supplier_doc: CNPJ, prices: { [item.id]: '280' } }).quotes[0];
  C.chooseQuote(1, admin, p.id, q.id, {});
  C.submit(1, admin, p.id);
  const d0 = C.purchaseDetail(1, admin, p.id);
  C.approve(1, admin, p.id, { rev: d0.rev, total_cents: d0.total_cents });
  C.issueOrder(1, admin, p.id, {});
  CP.setPoPayments(1, admin, p.id, { payments: [{ method: 'boleto', value: '1120', installments: 1, first_due: '2027-01-15' }] });
  const gen = CP.generatePoPayables(1, admin, p.id);
  assert.equal(gen.drafts.length, 1);
  assert.throws(() => C.receive(1, admin, p.id, { conta_pagar: 1, due_date: '2027-01-15' }), (e) => e.status === 409 && /rascunho/i.test(e.message), 'recusa a segunda conta a pagar');
  C.receive(1, admin, p.id, {});
  assert.equal(db.prepare("SELECT COUNT(*) FROM fin_entries WHERE company_id = 1 AND description LIKE 'Compra %'").pluck().get(), 0, 'o recebimento não lançou conta');
});

test('180: venda de veículo aprovada (recebíveis em rascunho) não aceita a conta a receber antiga da desmobilização', async () => {
  const DES = await import('../src/frota/desmobilizacao.js');
  const DS = await import('../src/frota/desmob-170.js');
  const L = await import('../src/ligacoes.js');
  const hoje = new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
  const v = carro({ km: 80000 });
  const d = DES.createDisposal(1, admin, { vehicle_id: v.id, reason: 'venda', motive: 'Idade' });
  DS.updateDisposal(1, admin, d.id, { conf_equip: 1, conf_check: 1, pend_multas: 1, remocao_equip: 1, restricao_vendas: 1 });
  DS.releaseForSale(1, admin, d.id, { justification: 'Checagem ficticia feita' });
  const s = DS.createSale(1, admin, { customer_doc: '52998224725', customer_name: 'Comprador Ficticio', sale_date: hoje, items: [{ vehicle_id: v.id, value: '40000' }], payments: [{ method: 'pix', value: '40000', first_due: hoje }] });
  const a = DS.approveSale(1, admin, s.id, { confirm_cents: 4000000 });
  assert.equal(a.drafts.length, 1);
  assert.equal(L.saleReceivable(1, admin, d.id).can_create, false, 'a tela não oferece a segunda conta');
  assert.throws(() => L.createSaleReceivable(1, admin, d.id, { confirm_cents: 4000000, doc: '52998224725' }), (e) => e.status === 409 && /rascunho/i.test(e.message));
  assert.equal(db.prepare("SELECT COUNT(*) FROM fin_entries WHERE company_id = 1 AND source = 'frota_venda'").pluck().get(), 0);
});

test('180: planilhas da OS e da agenda de preventiva não levam fórmula (CSV injection)', () => {
  const v = carro();
  ORD.createOrder(1, admin, { vehicle_id: v.id, kind: 'corretiva', km: '10100', problem: '=HYPERLINK("http://x.example";"clique")', supplier_name: '@SUM(1+1)', supplier_doc: CNPJ });
  const csv = O.reportCsv(1, admin, {});
  assert.doesNotMatch(csv, /(^|;|\n)"?[=@]/, 'nenhuma célula começa com = ou @');
  assert.match(csv, /'=HYPERLINK|'@SUM/);
  const v2 = carro({ model: '=1+1' });
  PL.savePlanFull(1, admin, null, { name: '+Plano ficticio', brand: 'Fiat', model: '=1+1', km_every: 5000, items: [{ name: '=cmd', kind: 'preventiva', every_km: 5000 }] });
  const ag = PL.agendaCsv(1, admin, { days: 3650 });
  assert.doesNotMatch(ag, /(^|;|\n)"?[=@+]/, `agenda sem fórmula (carro ${v2.id})`);
});

test('180: arquivo acima do limite responde 400 em português (não 500)', async () => {
  const big = new Blob([Buffer.alloc(17 * 1024 * 1024, 1)], { type: 'application/pdf' });
  for (const url of ['/api/frota-patrimonio/anexos/venda/1', '/api/frota-patrimonio/alienacao/1/anexos', '/api/frota-patrimonio/nf-entrada/xml', '/api/crm-174/condutores/driver/1/anexos']) {
    const fd = new FormData(); fd.append('file', big, 'grande.pdf');
    const res = await fetch(base + url, { method: 'POST', headers: { 'x-user': '1' }, body: fd });
    assert.equal(res.status, 400, url);
    const b = await res.json();
    assert.match(b.error, /MB|arquivo/i, url);
  }
});

test('180: pastas de anexos cifrados das frentes 167, 170 e 171 entram na cópia de segurança', async () => {
  const bk = await import('../src/backup-arquivos.js');
  const dirs = bk.FOLDERS.map((x) => x.dir);
  for (const d of ['fleet-master', 'patrimonio-170', 'alienacao', 'migracao-anexos']) {
    assert.ok(dirs.includes(d), `pasta ${d} na cópia`);
    assert.equal(bk.FOLDERS.find((x) => x.dir === d).cifrado, true);
  }
});
