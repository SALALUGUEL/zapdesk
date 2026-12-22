// Frente 187 (item 16, src/locavia-187-portal.js): o fornecedor lança a requisição no portal dele; entra como
// SOLICITAÇÃO pendente e só uma pessoa de Compras aceita (vira requisição ABERTA, nunca pedido nem compra) ou recusa.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-187f-'));

let db, P, C, accounts, server, base, supA, supB, supPend, tokA, tokB, tokPend, tokCli, unA, unB;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const comprador = U(2, 'agent', 1, '["compras.gerenciar","compras.solicitar"]');
const aprovador = U(3, 'agent', 1, '["compras.aprovar"]');
const solicitante = U(4, 'agent', 1, '["compras.solicitar"]');
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["compras.gerenciar","compras.solicitar"]');
const lion = { type: 'lion' };
const now = () => Math.floor(Date.now() / 1000);
const code = (fn) => { try { fn(); return 'OK'; } catch (e) { return e.code || e.name; } };
const stat = (fn) => { try { fn(); return 200; } catch (e) { return e.status || (e.name === 'PermissionError' ? 403 : e.code === 'NAO_ENCONTRADO' ? 404 : 400); } };
const count = (sql, ...a) => db.prepare(sql).pluck().get(...a);
const api = async (p, { token, body, method } = {}) => {
  const headers = {}; if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const r = await fetch(`${base}/portal/api${p}`, { method: method || (body ? 'POST' : 'GET'), headers, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const pedido = (extra = {}) => ({ title: 'Reposição de pneus 175/65 R14', notes: 'Entrega em 5 dias úteis', items: [{ description: 'Pneu 175/65 R14', qty: '4', unit: 'un', price: '310,00' }, { description: 'Alinhamento', qty: 1 }], ...extra });

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  P = await import('../src/locavia-187-portal.js'); C = await import('../src/compras.js');
  accounts = await import('../src/portal/accounts.js');
  const routes = await import('../src/portal/routes.js');
  const express = (await import('express')).default;
  const t = now();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, co, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 1, 'agent'], [5, 2, 'admin'], [6, 1, 'agent']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u187f_${id}`, role, co);
  const un = (nome, cod) => Number(db.prepare('INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?)').run(nome, cod, t, t).lastInsertRowid);
  unA = un('Matriz 187f', 'A87F'); unB = un('Filial 187f', 'B87F');
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unA);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  const sup = (name, cnpj, status) => Number(db.prepare('INSERT INTO suppliers (company_id, name, cnpj, status, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?)').run(name, cnpj, status, t, t).lastInsertRowid);
  supA = sup('Pneus Exemplo LTDA', '11222333000181', 'aprovado'); supB = sup('Outro Fornecedor LTDA', '11444777000161', 'aprovado'); supPend = sup('Em Análise LTDA', '45723174000110', 'pendente');
  const conta = (audience, doc, supplier) => {
    const id = Number(db.prepare("INSERT INTO portal_accounts (company_id, audience, name, phone, doc, supplier_id, active, created_at) VALUES (1, ?, 'Conta Exemplo', '65999990000', ?, ?, 1, ?)").run(audience, doc, supplier, t).lastInsertRowid);
    return accounts.openSession(db.prepare('SELECT * FROM portal_accounts WHERE id = ?').get(id), 'codigo').token;
  };
  tokA = conta('fornecedor', '11222333000181', supA); tokB = conta('fornecedor', '11444777000161', supB); tokPend = conta('fornecedor', '45723174000110', supPend); tokCli = conta('cliente', '52998224725', null);
  const app = express(); app.use(express.json()); routes.mountPortal(app);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

test('187.16 portal: fornecedor aprovado lança, vê só as suas e cancela; cliente, pendente e sem login não lançam', async () => {
  assert.equal((await api('/me/requisicoes')).status, 401);
  assert.equal((await api('/me/requisicoes', { token: tokCli })).status, 403, 'conta de cliente não tem esta função');
  assert.equal((await api('/me/requisicoes', { token: tokPend, body: pedido() })).status, 403, 'fornecedor ainda não aprovado não lança');
  assert.equal((await api('/me/requisicoes', { token: tokA, body: pedido({ items: [] }) })).body.code, 'SEM_ITENS');
  assert.equal((await api('/me/requisicoes', { token: tokA, body: pedido({ title: 'oi' }) })).body.code, 'SEM_DESCRICAO');
  assert.equal((await api('/me/requisicoes', { token: tokA, body: pedido({ items: [{ description: 'Pneu', qty: 0 }] }) })).body.code, 'QTD_INVALIDA');
  const r = await api('/me/requisicoes', { token: tokA, body: pedido() });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.code, 'SF-00001'); assert.equal(r.body.status, 'pendente'); assert.equal(r.body.total_cents, 124000);
  // nada foi criado em Compras nem no Financeiro
  assert.equal(count('SELECT COUNT(*) FROM purchases'), 0); assert.equal(count('SELECT COUNT(*) FROM fin_entries'), 0); assert.equal(count('SELECT COUNT(*) FROM p170_fin_drafts'), 0);
  const mine = await api('/me/requisicoes', { token: tokA });
  assert.equal(mine.body.list.length, 1); assert.match(mine.body.note, /não é um pedido de compra/);
  assert.equal((await api('/me/requisicoes', { token: tokB })).body.list.length, 0, 'outro fornecedor não vê');
  assert.equal((await api(`/me/requisicoes/${r.body.id}/cancelar`, { token: tokB, body: {} })).status, 404, 'nem cancela a de outro');
  const segunda = await api('/me/requisicoes', { token: tokA, body: pedido({ title: 'Segunda proposta de fornecimento' }) });
  const c = await api(`/me/requisicoes/${segunda.body.id}/cancelar`, { token: tokA, body: {} });
  assert.equal(c.body.status, 'cancelada');
  assert.equal((await api(`/me/requisicoes/${segunda.body.id}/cancelar`, { token: tokA, body: {} })).status, 409);
});

test('187.16 equipe: só pessoa de Compras decide; aceitar cria requisição ABERTA (nunca pedido); recusar leva motivo', async () => {
  assert.equal(stat(() => P.supplierRequests(1, solicitante)), 403);
  assert.equal(stat(() => P.supplierRequests(1, lion)), 403);
  assert.equal(P.supplierRequests(2, outra).list.length, 0, 'outra empresa não vê');
  const inbox = P.supplierRequests(1, aprovador);
  assert.equal(inbox.list.length, 1); assert.equal(inbox.can_decide, false); assert.equal(inbox.list[0].supplier_name, 'Pneus Exemplo LTDA');
  const id = inbox.list[0].id;
  assert.equal(stat(() => P.acceptSupplierRequest(1, aprovador, id, { unit_id: unA })), 403, 'quem só aprova compras não decide a solicitação');
  assert.equal(stat(() => P.acceptSupplierRequest(1, lion, id, { unit_id: unA })), 403);
  assert.equal(stat(() => P.acceptSupplierRequest(2, outra, id, {})), 404);
  assert.equal(stat(() => P.refuseSupplierRequest(2, outra, id, { reason: 'não precisamos' })), 404);
  assert.equal(stat(() => P.acceptSupplierRequest(1, restrito, id, { unit_id: unB })), 403, 'restrito não abre requisição em unidade que não é a dele (a mesma regra da requisição comum)');
  assert.equal(count("SELECT status FROM lv187_supplier_requests WHERE id = ?", id), 'pendente', 'a tentativa que falhou não mudou nada');
  const ok = P.acceptSupplierRequest(1, comprador, id, { unit_id: unA });
  assert.equal(ok.request.status, 'aceita'); assert.equal(ok.purchase.status, 'aberta', 'nasce aberta (em cotação)');
  const p = C.purchaseDetail(1, comprador, ok.purchase.id);
  assert.equal(p.items.length, 2); assert.equal(p.items[0].unit_cents, 31000, 'preço do fornecedor entra como estimativa');
  assert.equal(p.quotes.length, 0, 'sem cotação escolhida'); assert.equal(p.po_number, null, 'sem pedido de compra');
  assert.match(p.notes, /SF-00001/); assert.match(p.notes, /Pneus Exemplo LTDA/);
  assert.equal(count('SELECT COUNT(*) FROM fin_entries'), 0); assert.equal(count('SELECT COUNT(*) FROM p170_fin_drafts'), 0);
  assert.equal(code(() => P.acceptSupplierRequest(1, comprador, id, { unit_id: unA })), 'SITUACAO_INVALIDA', 'não aceita duas vezes (sem requisição em dobro)');
  assert.equal(count('SELECT COUNT(*) FROM purchases'), 1);
  assert.equal((await api('/me/requisicoes', { token: tokA })).body.list.find((x) => x.id === id).status, 'aceita');
  // recusa
  const r2 = await api('/me/requisicoes', { token: tokA, body: pedido({ title: 'Proposta que será recusada' }) });
  assert.equal(code(() => P.refuseSupplierRequest(1, comprador, r2.body.id, { reason: 'x' })), 'SEM_MOTIVO');
  assert.equal(P.refuseSupplierRequest(1, comprador, r2.body.id, { reason: 'Estoque já atendido' }).status, 'recusada');
  const visto = (await api('/me/requisicoes', { token: tokA })).body.list.find((x) => x.id === r2.body.id);
  assert.equal(visto.status, 'recusada'); assert.equal(visto.decision_reason, 'Estoque já atendido');
  // fornecedor bloqueado depois de lançar: não dá para aceitar
  const r3 = await api('/me/requisicoes', { token: tokB, body: pedido({ title: 'Proposta de fornecedor que será bloqueado' }) });
  db.prepare("UPDATE suppliers SET status = 'bloqueado' WHERE id = ?").run(supB);
  assert.equal(code(() => P.acceptSupplierRequest(1, comprador, r3.body.id, { unit_id: unA })), 'FORNECEDOR_BLOQUEADO');
  assert.ok(count("SELECT COUNT(*) FROM audit_log WHERE action LIKE 'compras.solicitacao_fornecedor%'") >= 5);
});
