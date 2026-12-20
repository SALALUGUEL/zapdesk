// Frente 133 — UX dos módulos SAL FINANCE / ACCOUNTING / TAX (Financeiro, Faturamento, Despesas, Contabilidade, Fiscal).
// Confere: (1) as telas desses módulos não usam mais confirm()/prompt()/alert() nativos (padrão dsConfirm/dsPrompt/dsToast,
// docs/UX-PADRAO.md) e os arquivos compilam; (2) public/css/financeiro.css está ligado logo depois do ds.css, com
// cache-busting no servidor; (3) o novo formulário da baixa parcial (um diálogo no lugar de 4 prompts, com campos de data
// AAAA-MM-DD e a conta escolhida numa lista) manda um corpo que a rota aceita: datas ISO, vencimento do saldo em branco
// = o mesmo da cobrança, sem conta = sem movimentação; permissão (403), outra empresa (404) e o Lion bloqueado. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-fin-ux-133-'));
delete process.env.DOCS_ENCRYPTION_KEY;

const PUB = path.resolve('public');
const FILES = ['caixa.js', 'cobranca.js', 'fin-gestao.js', 'fin-rotinas.js', 'faturamento.js', 'despesas.js', 'contabilidade.js', 'fiscal.js'];
const semComentarios = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

test('telas financeiras: sem confirm()/prompt()/alert() nativos e sem erro de sintaxe', () => {
  for (const f of FILES) {
    const src = fs.readFileSync(path.join(PUB, f), 'utf8');
    assert.doesNotThrow(() => new vm.Script(src, { filename: f }), `${f} não compila`);
    const code = semComentarios(src);
    const nativos = code.match(/(?<![\w.$])(confirm|prompt|alert)\s*\(/g) || [];
    assert.deepEqual(nativos, [], `${f} ainda usa diálogo nativo: ${nativos.join(', ')}`);
  }
});

test('telas financeiras: usam os componentes do padrão (ds-*) e não a marcação antiga', () => {
  for (const f of FILES) {
    const src = fs.readFileSync(path.join(PUB, f), 'utf8');
    for (const velho of ['class="table com-table"', 'class="rep-filters"', 'class="lc-grid"', 'class="pt-cards"', 'class="pt-new-actions"']) {
      assert.ok(!src.includes(velho), `${f} ainda tem ${velho}`);
    }
  }
  const cx = fs.readFileSync(path.join(PUB, 'caixa.js'), 'utf8');
  for (const fn of ['window.finUx', 'window.finFormDlg', 'window.finRowEmpty', 'window.finRowError']) assert.ok(cx.includes(fn), `falta ${fn}`);
  // cada módulo liga o padrão no seu diálogo
  for (const [f, dlg] of [['caixa.js', 'finDlg'], ['faturamento.js', 'ftDlg'], ['despesas.js', 'despDlg'], ['contabilidade.js', 'ctbDlg'], ['fiscal.js', 'fisDlg']]) {
    assert.match(fs.readFileSync(path.join(PUB, f), 'utf8'), new RegExp(`finUx\\??\\.?\\(\\{\\s*dlg: '${dlg}'`), `${f} não aplica o padrão em #${dlg}`);
  }
});

test('financeiro.css: <link> logo depois do ds.css e cache-busting no servidor', () => {
  const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
  const ds = html.indexOf('href="/css/ds.css"'); const fin = html.indexOf('href="/css/financeiro.css"');
  assert.ok(ds > 0 && fin > ds, 'financeiro.css precisa vir depois do ds.css');
  assert.ok(fs.existsSync(path.join(PUB, 'css', 'financeiro.css')));
  const server = fs.readFileSync(path.resolve('src/server.js'), 'utf8');
  assert.ok(server.includes(".replace('href=\"/css/financeiro.css\"', `href=\"/css/financeiro.css?v=${BUILD}\"`)"));
  // só tokens do padrão para as cores de estado (funciona no modo escuro)
  const css = fs.readFileSync(path.join(PUB, 'css', 'financeiro.css'), 'utf8');
  assert.ok(css.includes('[data-theme="dark"]'));
});

// ------------------------------------------------------------------ baixa parcial pelo novo formulário
let db, fin, cx, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const editor = U(2, 'agent', 1, '["financeiro.ver","financeiro.editar"]');
const leitor = U(3, 'agent', 1, '["financeiro.ver"]');
const outra = U(5, 'admin', 2);
const CPF = '52998224725';

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  fin = await import('../src/financeiro.js');
  cx = await import('../src/caixa.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, editor, leitor, outra]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET role = ?, company_id = ?, permissions = ? WHERE id = ?').run(a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  const express = (await import('express')).default;
  const { financeiroRouter } = await import('../src/financeiro-routes.js');
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries([admin, editor, leitor, outra].map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/financeiro', financeiroRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (u, url, body) => fetch(`${base}${url}`, { method: 'POST', headers: { 'x-user': String(u), 'content-type': 'application/json' }, body: JSON.stringify(body) });
const cobranca = (cid = 1, actor = editor) => fin.createEntry(cid, actor, { audience: 'cliente', doc: CPF, name: 'Cliente UX', description: 'Locação semanal', amount: '800,00', due_date: '2026-12-28' });

test('baixa parcial (formulário novo): datas AAAA-MM-DD, vencimento do saldo em branco = o mesmo, sem conta = sem caixa', async () => {
  const e = cobranca();
  const movs0 = db.prepare('SELECT COUNT(*) FROM fin_movements').pluck().get();
  // exatamente o que o diálogo envia quando o vencimento fica em branco e nenhuma conta é escolhida
  const r = await call(editor.user.id, `/api/financeiro/lancamentos/${e.id}/parcial`, { paid: '300,00', paid_at: '2026-12-19', saldo_due: '' });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.entry.status, 'pago'); assert.equal(j.entry.amount_cents, 30000); assert.equal(j.entry.paid_at, '2026-12-19');
  assert.equal(j.saldo.amount_cents, 50000); assert.equal(j.saldo.due_date, '2026-12-28');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fin_movements').pluck().get(), movs0, 'sem conta escolhida não lança no caixa');
});

test('baixa parcial (formulário novo): conta escolhida na lista gera a movimentação; data inválida é recusada sem mudar nada', async () => {
  const conta = cx.createAccount(1, editor, { name: 'Banco UX', type: 'conta_corrente', opening_balance: '0', opening_date: '2026-01-01' });
  const e = cobranca();
  const ok = await call(editor.user.id, `/api/financeiro/lancamentos/${e.id}/parcial`, { paid: '200,00', paid_at: '2026-12-20', saldo_due: '2027-01-15', account_id: String(conta.id) });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).saldo.due_date, '2027-01-15');
  const mov = db.prepare('SELECT amount_cents FROM fin_movements WHERE account_id = ? ORDER BY id DESC LIMIT 1').get(conta.id);
  assert.equal(mov.amount_cents, 20000);
  const e2 = cobranca();
  const bad = await call(editor.user.id, `/api/financeiro/lancamentos/${e2.id}/parcial`, { paid: '100,00', paid_at: '2026-02-31' });
  assert.equal(bad.status, 400);
  assert.equal(fin.getEntry(1, e2.id).status, 'aberto');
});

test('baixa parcial (formulário novo): sem editar 403, outra empresa 404, Lion bloqueado', async () => {
  const e = cobranca();
  assert.equal((await call(leitor.user.id, `/api/financeiro/lancamentos/${e.id}/parcial`, { paid: '100,00', paid_at: '2026-12-20' })).status, 403);
  assert.equal((await call(outra.user.id, `/api/financeiro/lancamentos/${e.id}/parcial`, { paid: '100,00', paid_at: '2026-12-20' })).status, 404);
  const rot = await import('../src/fin-rotinas.js');
  assert.throws(() => rot.partialPay(1, { type: 'lion' }, e.id, { paid: '100,00' }), (err) => err.status === 403 || /humana|pessoa|Lion|permiss/i.test(err.message));
  assert.equal(fin.getEntry(1, e.id).status, 'aberto');
});
