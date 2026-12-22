// Patrimônio (bens não veiculares): depreciação linear com números conhecidos (arredondamento e residual), baixa e
// venda com ganho/perda de capital (nunca apaga), transferência com termo de responsabilidade, inventário, etiquetas
// com QR, relatórios CSV, isolamento entre empresas, permissões (gerenciar só de pessoas; o Lion só consulta) e
// lançamentos de depreciação na Contabilidade só por ação humana e idempotentes por bem/mês.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-patrimonio-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, pat, perms, ct, dash, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2);
const gestor = U(3, 'agent', 1, '["patrimonio.gerenciar"]');
const leitor = U(4, 'agent', 1, '["patrimonio.ver"]');
const outra = U(5, 'admin', 2);
const contador = U(6, 'agent', 1, '["patrimonio.gerenciar","contabil.lancar"]');
const lion = { type: 'lion' };
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('nota fiscal do bem '.repeat(30))]);
let entA, entB, entOutra, unitA, unitB, unitOutra, despesa, acumulada, catMov, catSem;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  pat = await import('../src/patrimonio.js');
  perms = await import('../src/core/permissions.js');
  ct = await import('../src/contabilidade.js');
  dash = await import('../src/lion/dashboard.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 1, 'agent'], [5, 2, 'admin'], [6, 1, 'agent']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, cid);
    db.prepare('UPDATE users SET name = ?, role = ?, company_id = ? WHERE id = ?').run(`U${id}`, role, cid, id);
  }
  const ent = (cid, razao, cnpj, def) => {
    const cur = def && db.prepare('SELECT id FROM legal_entities WHERE company_id = ? AND is_default = 1').pluck().get(cid);
    if (cur) return cur;
    return Number(db.prepare('INSERT INTO legal_entities (company_id, razao, cnpj, is_default, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 0, 0)').run(cid, razao, cnpj, def).lastInsertRowid);
  };
  entA = ent(1, 'SAL Matriz Ltda', '11222333000181', 1);
  entB = ent(1, 'SAL Filial Ltda', '11444777000161', 0);
  entOutra = ent(2, 'Outra Ltda', '19131243000197', 1);
  const unit = (cid, name) => Number(db.prepare('INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (?, ?, 1, 0, 0)').run(cid, name).lastInsertRowid);
  unitA = unit(1, 'Cuiabá'); unitB = unit(1, 'Várzea Grande'); unitOutra = unit(2, 'Outra cidade');
  const acc = (code, name, type) => Number(db.prepare("INSERT INTO acc_accounts (company_id, code, name, type, nature, analytic, active, created_at, updated_at) VALUES (1, ?, ?, ?, ?, 1, 1, 0, 0)").run(code, name, type, type === 'despesa' ? 'devedora' : 'credora').lastInsertRowid);
  despesa = acc('4.9.01', 'Despesa de depreciação', 'despesa');
  acumulada = acc('1.2.99', '(-) Depreciação acumulada', 'ativo');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: atendente.user, 3: gestor.user, 4: leitor.user, 5: outra.user, 6: contador.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/patrimonio', pat.patrimonioRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { /* html/csv */ }
  return { status: r.status, data, text, headers: r.headers };
};
const deny = (fn, re = /permiss|Lion|pessoas/i) => assert.throws(fn, (e) => e.status === 403 && re.test(e.message));
const novo = (actor, extra = {}) => pat.createAsset(1, actor, { description: 'Notebook Dell', category_id: catMov, acquired_at: '2024-01-15', acquisition_value: '12.000,00', unit_id: unitA, ...extra });

test('Patrimônio: migração 064, permissões novas e patrimonio.gerenciar só de pessoas', () => {
  for (const t of ['pat_categories', 'pat_assets', 'pat_files', 'pat_movements', 'pat_depr_postings', 'pat_inventories', 'pat_inventory_items']) {
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t), t);
  }
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '064_patrimonio'").get());
  assert.ok(perms.PERMISSIONS['patrimonio.ver'] && perms.PERMISSIONS['patrimonio.gerenciar']);
  assert.ok(perms.HUMAN_ONLY.has('patrimonio.gerenciar'));
  assert.equal(perms.can(admin, 'patrimonio.gerenciar'), true);
  assert.equal(perms.can(atendente, 'patrimonio.ver'), false);
  assert.equal(perms.can(lion, 'patrimonio.gerenciar'), false);
  assert.equal(pat.hasData(1), false);
  assert.equal(db.prepare('SELECT COUNT(*) FROM pat_categories').pluck().get(), 0, 'nenhuma categoria entra sozinha');
});

test('Patrimônio: categorias sugeridas só por clique, com a referência da IN RFB 1.700/2017 marcada P-18 e editáveis', () => {
  deny(() => pat.seedSuggestedCategories(1, leitor));
  deny(() => pat.seedSuggestedCategories(1, lion));
  const r = pat.seedSuggestedCategories(1, gestor);
  assert.equal(r.created, pat.SUGGESTED_CATEGORIES.length);
  assert.equal(pat.seedSuggestedCategories(1, gestor).created, 0, 'não duplica');
  const info = r.list.find((c) => c.name === 'Equipamentos de informática');
  assert.equal(info.useful_life_months, 60);
  assert.match(info.reference_rate, /1\.700\/2017/);
  assert.match(info.reference_note, /conferir com o contador/);
  const mov = r.list.find((c) => c.name === 'Móveis e utensílios');
  const ed = pat.updateCategory(1, gestor, mov.id, { useful_life_months: 120, residual_pct: '0', expense_account_id: despesa, accum_account_id: acumulada });
  assert.equal(ed.expense_account_id, despesa);
  catMov = mov.id;
  catSem = pat.createCategory(1, gestor, { name: 'Ferramentas sem conta', kind: 'ferramenta', useful_life_months: 12 }).id;
  assert.throws(() => pat.updateCategory(1, gestor, catSem, { useful_life_months: 0 }), { code: 'VIDA_UTIL' });
  assert.equal(db.prepare('SELECT COUNT(*) FROM pat_categories WHERE company_id = 2').pluck().get(), 0);
});

test('Patrimônio: depreciação linear com números conhecidos (mensal, acumulada, valor contábil, arredondamento, residual)', () => {
  const a = novo(gestor);
  assert.equal(a.code, 'PAT-00001');
  assert.equal(a.entity_id, entA, 'CNPJ padrão quando não informado');
  assert.equal(a.useful_life_months, 120, 'vida útil padrão da categoria');
  assert.equal(a.depr_start, '2024-02', 'começa no mês seguinte à aquisição');
  assert.equal(a.monthly_cents, 10000, 'R$ 12.000 em 120 meses = R$ 100/mês');
  const row = db.prepare('SELECT * FROM pat_assets WHERE id = ?').get(a.id);
  assert.equal(pat.amountFor(row, '2024-01'), 0);
  assert.equal(pat.amountFor(row, '2024-02'), 10000);
  assert.equal(pat.accumulatedThrough(row, '2024-11'), 100000, 'fev a nov = 10 meses');
  assert.equal(pat.bookValueAt(row, '2024-12-17'), 1100000, 'em 17/12/2024: R$ 11.000');
  const sch = pat.schedule(row);
  assert.equal(sch.length, 120);
  assert.equal(sch.at(-1).period, '2034-01');
  assert.equal(sch.at(-1).book_value_cents, 0);
  assert.equal(pat.amountFor(row, '2034-02'), 0, 'depois da vida útil não deprecia');
  // arredondamento: R$ 1.000 em 3 meses = 333,33 + 333,33 + 333,34
  const r3 = { acquisition_cents: 100000, residual_cents: 0, useful_life_months: 3, depr_start: '2024-05', disposed_at: null };
  assert.deepEqual(pat.schedule(r3).map((x) => x.amount_cents), [33333, 33333, 33334]);
  assert.equal(pat.accumulatedThrough(r3, '2030-01'), 100000);
  // residual: R$ 10.000, residual R$ 1.000, 12 meses = R$ 750/mês e para em R$ 1.000
  const b = pat.createAsset(1, gestor, { description: 'Compressor de ar', category_id: catSem, acquired_at: '2024-03-10', acquisition_value: '10000', residual_value: '1000', useful_life_months: 12, entity_id: entB });
  assert.equal(b.monthly_cents, 75000);
  assert.equal(b.code, 'PAT-00002', 'código sequencial por empresa');
  const rb = db.prepare('SELECT * FROM pat_assets WHERE id = ?').get(b.id);
  assert.equal(pat.schedule(rb).at(-1).book_value_cents, 100000);
  assert.equal(pat.bookValueAt(rb, '2030-01-01'), 100000);
  // validações
  assert.throws(() => pat.createAsset(1, gestor, { description: 'Sem vida', acquired_at: '2024-01-01', acquisition_value: '100' }), { code: 'VIDA_UTIL' });
  assert.throws(() => novo(gestor, { residual_value: '13000' }), { code: 'RESIDUAL' });
  assert.throws(() => novo(gestor, { acquisition_value: '0' }), { code: 'VALOR' });
  assert.throws(() => novo(gestor, { depr_start: '2023-12' }), { code: 'INICIO_DEPRECIACAO' });
});

test('Patrimônio: baixa e venda calculam ganho/perda de capital, param a depreciação e nunca apagam', () => {
  const v = novo(gestor, { description: 'Mesa de reunião', acquired_at: '2024-01-15' });
  // venda em 10/07/2024: depreciou fev a jun (5 × R$ 100) → contábil R$ 11.500; vendida por R$ 11.000 → perda de R$ 500
  deny(() => pat.disposeAsset(1, leitor, v.id, { reason: 'venda', date: '2024-07-10', sale_value: '11000' }));
  deny(() => pat.disposeAsset(1, lion, v.id, { reason: 'venda', date: '2024-07-10', sale_value: '11000' }));
  assert.throws(() => pat.disposeAsset(1, gestor, v.id, { reason: 'venda', date: '2024-07-10' }), { code: 'VALOR_VENDA' });
  assert.throws(() => pat.disposeAsset(1, gestor, v.id, { reason: 'xyz', date: '2024-07-10' }), { code: 'MOTIVO' });
  const d = pat.disposeAsset(1, gestor, v.id, { reason: 'venda', date: '2024-07-10', sale_value: '11.000,00', buyer: 'Comprador X' }, { buffer: PDF, originalname: 'recibo.pdf' });
  assert.equal(d.status, 'vendido');
  assert.equal(d.book_value_cents, 1150000);
  assert.equal(d.gain_cents, -50000, 'perda de R$ 500');
  assert.equal(d.files.filter((f) => f.kind === 'baixa').length, 1, 'comprovante anexado');
  const row = db.prepare('SELECT * FROM pat_assets WHERE id = ?').get(v.id);
  assert.equal(pat.amountFor(row, '2024-06'), 10000);
  assert.equal(pat.amountFor(row, '2024-07'), 0, 'não deprecia no mês da baixa nem depois');
  assert.throws(() => pat.disposeAsset(1, gestor, v.id, { reason: 'perda', date: '2024-08-01', note: 'x' }), { code: 'JA_BAIXADO' });
  assert.throws(() => pat.updateAsset(1, gestor, v.id, { description: 'Outra' }), { code: 'BAIXADO' });
  assert.throws(() => pat.transferAsset(1, gestor, v.id, { unit_id: unitB }), { code: 'BAIXADO' });
  // venda com ganho: R$ 12.000 em 01/2024, vendida em 15/03/2024 (depreciou só fev: contábil 11.900) por 12.500 → ganho 600
  const g = pat.disposeAsset(1, gestor, novo(gestor, { description: 'Cadeira' }).id, { reason: 'venda', date: '2024-03-15', sale_value: '12500' });
  assert.equal(g.gain_cents, 60000);
  // furto: sem valor, exige descrição; perda = valor contábil inteiro
  const f0 = novo(gestor, { description: 'Projetor' });
  assert.throws(() => pat.disposeAsset(1, gestor, f0.id, { reason: 'furto', date: '2024-02-20' }), { code: 'OBSERVACAO' });
  const f = pat.disposeAsset(1, gestor, f0.id, { reason: 'furto', date: '2024-02-20', note: 'B.O. 123/2024', sale_value: '999' });
  assert.equal(f.status, 'baixado');
  assert.equal(f.sale_cents, 0, 'furto não tem valor de venda');
  assert.equal(f.gain_cents, -1200000);
  assert.ok(db.prepare("SELECT 1 FROM pat_movements WHERE asset_id = ? AND kind = 'baixa'").get(v.id));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'patrimonio.vendido' AND entity_id = ?").get(String(v.id)));
  assert.equal(db.prepare('SELECT COUNT(*) FROM pat_assets WHERE id IN (?, ?)').pluck().get(v.id, f0.id), 2, 'nada é apagado');
  assert.ok(pat.listAssets(1, leitor, { status: 'baixados' }).some((x) => x.id === v.id));
  assert.ok(!pat.listAssets(1, leitor).some((x) => x.id === v.id), 'baixado sai da lista de ativos');
});

test('Patrimônio: isolamento entre empresas (outra empresa não vê, não altera e não referencia)', async () => {
  const a = pat.listAssets(1, admin)[0];
  assert.equal(pat.listAssets(2, outra).length, 0);
  assert.throws(() => pat.assetDetail(2, outra, a.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => pat.transferAsset(2, outra, a.id, { unit_id: unitOutra }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => pat.disposeAsset(2, outra, a.id, { reason: 'perda', date: '2024-05-01', note: 'x' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => pat.createAsset(2, outra, { description: 'Mesa', category_id: catMov, acquired_at: '2024-01-01', acquisition_value: '100', useful_life_months: 10 }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => pat.createAsset(2, outra, { description: 'Mesa', acquired_at: '2024-01-01', acquisition_value: '100', useful_life_months: 10, unit_id: unitA }), { code: 'UNIDADE_INVALIDA' });
  assert.throws(() => pat.createAsset(2, outra, { description: 'Mesa', acquired_at: '2024-01-01', acquisition_value: '100', useful_life_months: 10, entity_id: entA }), { code: 'EMPRESA_INVALIDA' });
  const o = pat.createAsset(2, outra, { description: 'Mesa da outra', acquired_at: '2024-01-01', acquisition_value: '100', useful_life_months: 10, unit_id: unitOutra });
  assert.equal(o.code, 'PAT-00001', 'a sequência é por empresa');
  assert.equal(o.entity_id, entOutra);
  assert.ok(!pat.listAssets(1, admin, { status: 'todos' }).some((x) => x.id === o.id));
  assert.equal((await call('GET', `/api/patrimonio/bens/${a.id}`, 5)).status, 404);
  assert.equal((await call('GET', `/api/patrimonio/bens/${a.id}/termo`, 5)).status, 404);
  assert.equal(pat.generateEntries(2, outra, { period: '2024-03' }).created.length, 0, 'outra empresa não gera lançamento dos bens da empresa 1');
});

test('Patrimônio: permissões (ver, gerenciar) e o Lion só consulta', async () => {
  deny(() => pat.listAssets(1, atendente));
  deny(() => pat.meta(1, atendente));
  assert.ok(pat.listAssets(1, leitor).length > 0);
  deny(() => novo(leitor));
  deny(() => novo(lion));
  deny(() => pat.createInventory(1, leitor, {}));
  deny(() => pat.addFile(1, lion, 1, { kind: 'foto' }, { buffer: PDF }));
  // Lion: lista resumida (sem responsável, CNPJ, fornecedor) e contadores
  const l = pat.listAssets(1, lion);
  assert.ok(l.length > 0);
  assert.equal(l[0].responsible, undefined);
  assert.equal(l[0].supplier, undefined);
  assert.ok(pat.summary(1, lion).bens_ativos > 0);
  deny(() => pat.assetDetail(1, lion, l[0].id));
  deny(() => pat.generateEntries(1, lion, { period: '2024-03' }));
  // gerar lançamentos exige também contabil.lancar
  deny(() => pat.generateEntries(1, gestor, { period: '2024-03' }), /Contabilidade: lançar/);
  deny(() => pat.generateEntries(1, leitor, { period: '2024-03' }));
  // rotas
  assert.equal((await call('GET', '/api/patrimonio/bens', 2)).status, 403);
  assert.equal((await call('GET', '/api/patrimonio/bens', 4)).status, 200);
  assert.equal((await call('POST', '/api/patrimonio/bens', 4, { description: 'X' })).status, 403);
  const m = await call('GET', '/api/patrimonio/meta', 6);
  assert.equal(m.data.can_post, true);
  assert.equal((await call('GET', '/api/patrimonio/meta', 3)).data.can_post, false);
});

test('Patrimônio: lançamentos de depreciação só por ação humana, pela Contabilidade (createEntry) e idempotentes por bem/mês', () => {
  const p = '2024-03';
  const prev = pat.generateEntries(1, contador, { period: p, dry: '1' });
  assert.equal(prev.created.length, 0, 'prévia não grava');
  assert.equal(db.prepare('SELECT COUNT(*) FROM pat_depr_postings').pluck().get(), 0);
  assert.equal(prev.pending.length, 0);
  // em 04/2024 o PAT-00002 (categoria sem contas contábeis) também deprecia: fica pendente, com o motivo
  assert.ok(pat.generateEntries(1, contador, { period: '2024-04', dry: '1' }).pending.some((x) => x.code === 'PAT-00002' && /contas/.test(x.reason)));
  const r1 = pat.generateEntries(1, contador, { period: p });
  assert.equal(r1.created.length, 1, 'um rascunho por CNPJ');
  const e = ct.entryDetail(1, admin, r1.created[0].entry_id);
  assert.equal(e.status, 'rascunho', 'nasce rascunho: uma pessoa lança na Contabilidade');
  assert.equal(e.date, '2024-03-31');
  assert.equal(e.entity_id, entA);
  assert.equal(e.doc_ref, 'PAT-DEP-2024-03');
  const deb = e.lines.filter((x) => x.debit_cents > 0); const cre = e.lines.filter((x) => x.credit_cents > 0);
  assert.equal(deb[0].account_id, despesa); assert.equal(cre[0].account_id, acumulada);
  assert.equal(deb.reduce((s, x) => s + x.debit_cents, 0), cre.reduce((s, x) => s + x.credit_cents, 0));
  // inclui o PAT-00001 (R$ 100) e os outros móveis ainda depreciando em março (Mesa vendida em julho)
  const assets = r1.created[0].assets;
  assert.equal(e.total_cents, assets * 10000);
  // idempotente
  const r2 = pat.generateEntries(1, contador, { period: p });
  assert.equal(r2.created.length, 0);
  assert.equal(r2.already_posted, assets);
  assert.equal(db.prepare('SELECT COUNT(*) FROM acc_entries WHERE doc_ref = ?').pluck().get('PAT-DEP-2024-03'), 1);
  // relatório mostra o lançamento
  const rep = pat.depreciationReport(1, leitor, { period: p });
  assert.ok(rep.rows.find((x) => x.code === 'PAT-00001').entry_code);
  // valores financeiros travados enquanto houver lançamento válido
  const a1 = pat.listAssets(1, admin).find((x) => x.code === 'PAT-00001');
  assert.throws(() => pat.updateAsset(1, gestor, a1.id, { acquisition_value: '13000' }), { code: 'TEM_LANCAMENTO' });
  assert.equal(pat.updateAsset(1, gestor, a1.id, { serial_number: 'SN-1' }).serial_number, 'SN-1', 'dados não financeiros mudam');
  // rascunho descartado na Contabilidade libera gerar de novo (o vínculo antigo fica guardado)
  ct.discardDraft(1, admin, e.id, { reason: 'teste de descarte' });
  const r3 = pat.generateEntries(1, contador, { period: p });
  assert.equal(r3.created.length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) FROM pat_depr_postings WHERE asset_id = ? AND period = ?').pluck().get(a1.id, p), 2);
  assert.throws(() => pat.generateEntries(1, contador, { period: '2999-01' }), { code: 'PERIODO' });
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'patrimonio.lancamentos_gerados'").get());
});

test('Patrimônio: transferência com histórico e termo de responsabilidade imprimível; situação', async () => {
  const a = novo(gestor, { description: 'Impressora laser', responsible_user_id: 2, location: 'Recepção' });
  assert.equal(a.responsible, 'U2');
  assert.throws(() => pat.transferAsset(1, gestor, a.id, {}), { code: 'SEM_MUDANCA' });
  const t = pat.transferAsset(1, gestor, a.id, { unit_id: unitB, responsible_name: 'Fulano da Silva', responsible_user_id: '', location: 'Sala 2', note: 'Mudança de filial' });
  assert.equal(t.unit_id, unitB);
  assert.equal(t.responsible, 'Fulano da Silva');
  const mov = t.movements.find((m) => m.kind === 'transferencia');
  assert.equal(mov.from_unit_name, 'Cuiabá'); assert.equal(mov.to_unit_name, 'Várzea Grande');
  assert.equal(mov.from_responsible, 'U2'); assert.equal(mov.to_responsible, 'Fulano da Silva');
  const term = await call('GET', `/api/patrimonio/bens/${a.id}/termo?mov=${t.movement_id}`, 4);
  assert.equal(term.status, 200);
  assert.match(term.headers.get('content-type'), /text\/html/);
  assert.match(term.text, /Termo de responsabilidade/);
  assert.match(term.text, /Fulano da Silva/);
  assert.match(term.text, /PAT-\d{5}/);
  assert.match(term.headers.get('content-security-policy'), /default-src 'none'/);
  const s = pat.setStatus(1, gestor, a.id, { status: 'manutencao', note: 'Troca de toner' });
  assert.equal(s.status, 'manutencao');
  assert.throws(() => pat.setStatus(1, gestor, a.id, { status: 'vendido' }), { code: 'SITUACAO' });
  // anexo cifrado
  const withFile = pat.addFile(1, gestor, a.id, { kind: 'nota' }, { buffer: PDF, originalname: 'nf.pdf' });
  const fid = withFile.files[0].id;
  const stored = db.prepare('SELECT file FROM pat_files WHERE id = ?').pluck().get(fid);
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'patrimonio', stored));
  assert.equal(raw.includes(Buffer.from('nota fiscal do bem')), false, 'cifrado no disco');
  assert.deepEqual(pat.readFile(1, leitor, fid).buffer, PDF);
  assert.throws(() => pat.readFile(2, outra, fid), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => pat.addFile(1, gestor, a.id, { kind: 'foto' }, { buffer: Buffer.from('<html>nao</html>'.repeat(5)) }), { code: 'ARQUIVO_INVALIDO' });
  pat.archiveFile(1, gestor, fid);
  assert.ok(db.prepare('SELECT archived_at FROM pat_files WHERE id = ?').pluck().get(fid), 'arquivado, não apagado');
});

test('Patrimônio: inventário conferível por unidade, etiquetas com QR e relatórios CSV', async () => {
  novo(gestor, { description: 'Armário de aço' });
  const inv = pat.createInventory(1, gestor, { unit_id: unitA });
  assert.ok(inv.total > 0);
  assert.ok(inv.items.every((x) => x.unit_id === unitA));
  const [i1, i2] = inv.items;
  pat.checkItem(1, gestor, inv.id, i1.asset_id, { result: 'conferido', date: '2024-09-01' });
  const d = pat.checkItem(1, gestor, inv.id, i2.asset_id, { result: 'nao_encontrado', note: 'não estava na sala' });
  assert.equal(d.conferidos, 1); assert.equal(d.nao_encontrados, 1);
  assert.equal(d.items.find((x) => x.asset_id === i1.asset_id).checked_at, '2024-09-01');
  assert.ok(pat.companySummary(1).nao_encontrados >= 1);
  const closed = pat.closeInventory(1, gestor, inv.id);
  assert.equal(closed.status, 'encerrado');
  assert.throws(() => pat.checkItem(1, gestor, inv.id, i1.asset_id, { result: 'conferido' }), { code: 'ENCERRADO' });
  assert.ok(db.prepare("SELECT 1 FROM pat_movements WHERE asset_id = ? AND kind = 'inventario'").get(i1.asset_id));
  // etiqueta com QR (SVG) e o código em texto
  const lab = await call('GET', `/api/patrimonio/bens/${i1.asset_id}/etiqueta`, 4);
  assert.equal(lab.status, 200);
  assert.match(lab.text, /<svg/);
  assert.match(lab.text, /PAT-\d{5}/);
  const all = await call('GET', `/api/patrimonio/etiquetas?unit_id=${unitA}`, 4);
  assert.ok((all.text.match(/class="label"/g) || []).length >= 2);
  // CSV
  for (const k of ['bens', 'depreciacao', 'movimentacoes', 'baixas']) {
    const r = await call('GET', `/api/patrimonio/relatorios/${k}.csv?period=2024-03`, 4);
    assert.equal(r.status, 200, k);
    assert.match(r.headers.get('content-type'), /text\/csv/);
  }
  const bens = await call('GET', '/api/patrimonio/relatorios/bens.csv', 4);
  assert.match(bens.text, /codigo;descricao;categoria/);
  assert.match(bens.text, /PAT-00001/);
  const baixas = await call('GET', '/api/patrimonio/relatorios/baixas.csv', 4);
  assert.match(baixas.text, /-500,00/);
  const invCsv = await call('GET', `/api/patrimonio/relatorios/inventario.csv?id=${inv.id}`, 4);
  assert.match(invCsv.text, /Não encontrado/);
  assert.equal((await call('GET', '/api/patrimonio/relatorios/bens.csv', 2)).status, 403);
  assert.equal((await call('GET', '/api/patrimonio/relatorios/bens.csv', 5)).text.includes('PAT-00002'), false, 'CSV da outra empresa não traz bens da empresa 1');
});

test('Patrimônio: cartão do Painel e auditoria', () => {
  const s = pat.companySummary(1);
  assert.ok(s.bens_ativos >= 1);
  assert.ok(s.valor_contabil_cents <= s.valor_aquisicao_cents);
  assert.ok(s.baixados >= 3);
  assert.ok(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action LIKE 'patrimonio.%' AND company_id = 1").pluck().get() > 10);
  assert.ok(dash.dashboard(1).operacao.patrimonio.bens_ativos >= 1, 'cartão do Painel');
  assert.equal(dash.dashboard(2).operacao.patrimonio.bens_ativos, 1, 'a outra empresa vê só o seu');
});
