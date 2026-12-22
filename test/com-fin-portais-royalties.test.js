// Franquias (119, src/licenciamento-royalties.js): relatório MENSAL do que seria devido por licenciado — mensalidade,
// adesão no mês do início do contrato e royalty = % do plano × base do mês informada pela equipe. Nada inventado
// ("definir (P-22)" / "informe a base"), nenhuma cobrança ou lançamento gerado, CSV, permissões (só matriz, só pessoa;
// leitor não informa base), Lion recusado. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afastarDaViradaDoDia } from './apoio-relogio.js';

// 189: este arquivo calcula o mês/dia de "hoje" no começo e confere contra o que os módulos calculam depois; se o dia (e o
// mês) virasse no meio, os dois lados ficavam em meses diferentes. Na última meia hora do dia o relógio é atrasado 30 min.
afastarDaViradaDoDia();

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-cfp-roy-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, L, R, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const gestor = U(3, 'agent', 1, '["licenciamento.gerenciar"]');
const leitor = U(4, 'agent', 1, '["licenciamento.ver"]');
const outra = U(5, 'admin', 2);
const atendente = U(2);
const lion = { type: 'lion' };
const mes = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 7);
function cnpj(n) {
  const b = String(n).padStart(8, '0').slice(0, 8) + '0001';
  const dv = (s, w) => { const r = s.split('').reduce((a, c, i) => a + Number(c) * w[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(b, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${b}${d1}${dv(b + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])}`;
}
const ids = {};

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  L = await import('../src/licenciamento.js');
  R = await import('../src/licenciamento-royalties.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [atendente, gestor, leitor, outra]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `r${a.user.id}`, a.user.role, a.user.company_id);
  }
  // plano SEM valores (P-22) e plano com valores informados pela SAL no teste
  ids.pVazio = L.createPlan(1, gestor, { name: 'Sem valores', modules: ['frota'] }).id;
  ids.pCheio = L.createPlan(1, gestor, { name: 'Com valores', modules: ['frota'], monthly_fee: '1.000,00', adhesion_fee: '5.000,00', royalty_pct: '4', royalty_base: 'faturamento bruto de locação' }).id;
  ids.A = L.createLicensee(1, gestor, { razao_social: 'Alfa Licenciada Ltda', cnpj: cnpj(11111), plan_id: ids.pCheio, contract_start: `${mes()}-01` }).id;
  ids.B = L.createLicensee(1, gestor, { razao_social: 'Beta Licenciada Ltda', cnpj: cnpj(22222), plan_id: ids.pVazio }).id;
  ids.C = L.createLicensee(1, gestor, { razao_social: 'Gama Prospecção Ltda', cnpj: cnpj(33333), plan_id: ids.pCheio }).id; // não ativo
  L.setStatus(1, gestor, ids.A, { status: 'ativo' });
  L.setStatus(1, gestor, ids.B, { status: 'ativo' });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 2: atendente.user, 3: gestor.user, 4: leitor.user, 5: outra.user };
  app.use((req, res, next) => { req.user = users[req.get('x-user')]; next(); });
  const auth = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'login' }));
  app.use('/api/licenciamento', R.licRoyaltiesRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text() };
};

test('permissões: atendente 403, outra empresa 403, Lion recusado, leitor vê mas não informa base', async () => {
  assert.equal((await call('GET', `/api/licenciamento/devido?mes=${mes()}`, 2)).status, 403);
  assert.equal((await call('GET', `/api/licenciamento/devido?mes=${mes()}`, 5)).status, 403);
  assert.throws(() => R.monthlyDue(1, lion, mes()), (e) => e.status === 403 && /Lion/.test(e.message));
  assert.equal((await call('GET', `/api/licenciamento/devido?mes=${mes()}`, 4)).status, 200);
  assert.equal((await call('PUT', `/api/licenciamento/devido/${ids.A}/base`, 4, { mes: mes(), base: '100000' })).status, 403);
  assert.equal((await call('GET', '/api/licenciamento/devido?mes=2026-13', 4)).status, 400);
});

test('sem base informada: royalty "informe a base"; plano vazio "definir (P-22)"; adesão só no mês do início; nada gerado', () => {
  const finAntes = db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get();
  const r = R.monthlyDue(1, leitor, mes());
  assert.deepEqual(r.list.map((x) => x.id).sort(), [ids.A, ids.B].sort(), 'só licenciados ativos');
  const a = r.list.find((x) => x.id === ids.A);
  assert.equal(a.monthly_fee_cents, 100000);
  assert.equal(a.adhesion_fee_cents, 500000, 'contrato começou neste mês');
  assert.equal(a.royalty_cents, null);
  assert.equal(a.royalty_text, 'informe a base do mês');
  assert.equal(a.complete, false);
  const b = r.list.find((x) => x.id === ids.B);
  assert.equal(b.monthly_fee_text, 'a definir pela SAL');
  assert.equal(b.royalty_text, 'a definir pela SAL');
  assert.equal(b.adhesion_fee_text, '—');
  assert.equal(b.total_cents, 0);
  assert.equal(r.total_cents, 600000);
  assert.match(r.note, /nenhuma cobrança/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get(), finAntes);
});

test('base informada pela equipe: royalty = % × base, auditado; limpar volta a "informe a base"; CSV', async () => {
  const w = await call('PUT', `/api/licenciamento/devido/${ids.A}/base`, 3, { mes: mes(), base: '250.000,00', note: 'Declaração do licenciado' });
  assert.equal(w.status, 200);
  const a = w.body.list.find((x) => x.id === ids.A);
  assert.equal(a.base_cents, 25000000);
  assert.equal(a.royalty_cents, 1000000, '4% de R$ 250.000,00');
  assert.equal(a.total_cents, 100000 + 500000 + 1000000);
  assert.equal(a.complete, true);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'licenciamento.royalty_base' AND entity_id = ?").get(String(ids.A)));
  assert.throws(() => R.saveBase(1, gestor, ids.A, mes(), { base: '-5' }), { code: 'VALOR_INVALIDO' });
  assert.throws(() => R.saveBase(1, gestor, 99999, mes(), { base: '1' }), { status: 404 });
  const csv = await call('GET', `/api/licenciamento/devido.csv?mes=${mes()}`, 4);
  assert.equal(csv.status, 200);
  assert.match(csv.body, /Alfa Licenciada Ltda;Com valores;1000,00;5000,00;4;faturamento bruto de locação;250000,00;10000,00;16000,00/);
  assert.match(csv.body, /a definir pela SAL/);
  R.saveBase(1, gestor, ids.A, mes(), { base: '' });
  assert.equal(R.monthlyDue(1, leitor, mes()).list.find((x) => x.id === ids.A).royalty_text, 'informe a base do mês');
});
