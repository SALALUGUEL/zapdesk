// SAL STOCK (094) — inventário com aprovação: abertura por local, contagem (às cegas), envio com sobras/faltas pelo
// custo médio, aprovação humana com segregação de funções e alçada (src/alcadas.js, tipo "inventario"), ajustes só na
// aprovação, recusa se o saldo mudou, reprovação volta para contagem; permissões, Lion, escopo de unidade e isolamento.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-supply-inv-'));
let db, c, s, alc, emp, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const almox = U(2, 'agent', 1, '["estoque.ver","estoque.movimentar"]');
const ajusta = U(3, 'agent', 1, '["estoque.ver","estoque.movimentar","estoque.ajustar"]');
const ajusta2 = U(6, 'agent', 1, '["estoque.ver","estoque.ajustar"]');
const so_ver = U(4, 'agent', 1, '["estoque.ver"]');
const atendente = U(7);
const outra = U(8, 'admin', 2);
const restrito = U(9, 'agent', 1, '["estoque.ver","estoque.movimentar"]');
const lion = { type: 'lion' };
let LOC, LOC2, ITA, ITB, ITC, UA, UB;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  c = await import('../src/compras.js');
  s = await import('../src/suprimentos.js');
  alc = await import('../src/alcadas.js');
  emp = await import('../src/empresas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid, perms, role] of [[1, 1, '[]', 'admin'], [2, 1, almox.user.permissions], [3, 1, ajusta.user.permissions], [4, 1, so_ver.user.permissions], [6, 1, ajusta2.user.permissions], [7, 1, '[]'], [8, 2, '[]', 'admin'], [9, 1, restrito.user.permissions]]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(id, `U${id}`, `u${id}`, role || 'agent', cid, perms);
  }
  UA = emp.createUnit(1, admin, { name: 'Cuiabá', code: 'CBA', user_ids: [9] });
  UB = emp.createUnit(1, admin, { name: 'Várzea Grande', code: 'VG' });
  emp.setUserRestricted(1, admin, 9, true);
  LOC = c.createLocation(1, almox, { name: 'Almoxarifado matriz', unit_id: UA.id });
  LOC2 = c.createLocation(1, almox, { name: 'Loja VG', unit_id: UB.id });
  ITA = c.createItem(1, almox, { code: 'OLEO5W30', description: 'Óleo 5W30', unit: 'L', category: 'oleo', location_id: LOC.id });
  ITB = c.createItem(1, almox, { code: 'FILTRO', description: 'Filtro de óleo', category: 'peca', location_id: LOC.id });
  ITC = c.createItem(1, almox, { code: 'PALHETA', description: 'Palheta', category: 'peca' });
  c.entry(1, almox, { item_id: ITA.id, location_id: LOC.id, qty: 20, unit_cost: '30,00' });
  c.entry(1, almox, { item_id: ITB.id, location_id: LOC.id, qty: 10, unit_cost: '25,00' });
  c.entry(1, almox, { item_id: ITC.id, location_id: LOC2.id, qty: 4, unit_cost: '40,00' });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: almox.user, 3: ajusta.user, 4: so_ver.user, 7: atendente.user, 8: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/compras', s.suprimentosRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/compras`;
});
after(() => server?.close());
const call = async (user, url, opts = {}) => {
  const r = await fetch(base + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
  const txt = await r.text();
  let body; try { body = JSON.parse(txt); } catch { body = txt; }
  return { status: r.status, body };
};
const bal = (item, loc) => db.prepare('SELECT qty_milli FROM stock_balances WHERE item_id = ? AND location_id = ?').pluck().get(item, loc) ?? 0;

test('abre inventário do local com os itens do local; um aberto por local; permissões e Lion', () => {
  assert.throws(() => s.createCount(1, so_ver, { location_id: LOC.id }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => s.createCount(1, lion, { location_id: LOC.id }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => s.createCount(1, atendente, { location_id: LOC.id }), { code: 'SEM_PERMISSAO' });
  const inv = s.createCount(1, almox, { location_id: LOC.id, blind: true });
  assert.equal(inv.code, 'INV-00001');
  assert.equal(inv.status, 'contando');
  assert.deepEqual(inv.lines.map((l) => l.code).sort(), ['FILTRO', 'OLEO5W30'], 'só os itens do local (PALHETA está em outro)');
  assert.equal(inv.hidden_system, true, 'às cegas: quem conta não vê o saldo');
  assert.equal(inv.lines[0].system, null);
  assert.equal(s.countDetail(1, ajusta, inv.id).hidden_system, false, 'quem ajusta vê');
  assert.throws(() => s.createCount(1, almox, { location_id: LOC.id }), { code: 'INVENTARIO_ABERTO' });
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'estoque.inventario_aberto'").get());
  s.cancelCount(1, almox, inv.id, { reason: 'teste' });
});

test('contagem → envio (sobras/faltas pelo custo médio) → segregação → aprovação lança os ajustes', () => {
  let inv = s.createCount(1, almox, { location_id: LOC.id });
  assert.throws(() => s.saveCounts(1, so_ver, inv.id, { lines: [{ item_id: ITA.id, counted: 18 }] }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => s.saveCounts(1, almox, inv.id, { lines: [{ item_id: ITC.id, counted: 1 }] }), { code: 'ITEM_INVALIDO' }, 'item fora da lista precisa ser incluído');
  inv = s.addCountItem(1, almox, inv.id, { item_id: ITC.id });
  assert.throws(() => s.addCountItem(1, almox, inv.id, { item_id: ITC.id }), { code: 'ITEM_REPETIDO' });
  inv = s.saveCounts(1, almox, inv.id, { lines: [{ item_id: ITA.id, counted: '18' }, { item_id: ITB.id, counted: '11', note: 'achado na prateleira' }] });
  assert.throws(() => s.submitCount(1, almox, inv.id), { code: 'FALTA_CONTAR' });
  inv = s.saveCounts(1, almox, inv.id, { lines: [{ item_id: ITC.id, counted: '0' }] });
  inv = s.submitCount(1, almox, inv.id);
  assert.equal(inv.status, 'aguardando_aprovacao');
  assert.equal(inv.loss_cents, 2 * 3000, 'faltaram 2 L a R$ 30');
  assert.equal(inv.gain_cents, 2500, 'sobrou 1 filtro a R$ 25');
  assert.equal(bal(ITA.id, LOC.id), 20000, 'nada muda no estoque antes da aprovação');
  // contando não muda mais
  assert.throws(() => s.saveCounts(1, almox, inv.id, { lines: [{ item_id: ITA.id, counted: 1 }] }), { code: 'SITUACAO_INVALIDA' });
  // aprovação: só estoque.ajustar; Lion nunca; precisa da versão vista
  assert.throws(() => s.approveCount(1, almox, inv.id, { rev: inv.rev }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => s.approveCount(1, lion, inv.id, { rev: inv.rev }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => s.approveCount(1, ajusta, inv.id, {}), { code: 'CONFIRMACAO' });
  assert.throws(() => s.approveCount(1, ajusta, inv.id, { rev: inv.rev - 1 }), { code: 'INVENTARIO_MUDOU' });
  // saldo mudou depois do envio → recusa
  c.exit(1, almox, { item_id: ITA.id, location_id: LOC.id, qty: 1, reason: 'uso na loja' });
  assert.throws(() => s.approveCount(1, ajusta, inv.id, { rev: inv.rev }), { code: 'SALDO_MUDOU' });
  inv = s.rejectCount(1, ajusta, inv.id, { reason: 'houve saída, recontar' });
  assert.equal(inv.status, 'contando');
  inv = s.submitCount(1, almox, inv.id);
  assert.equal(inv.loss_cents, 3000, 'agora falta 1 L (o sistema tem 19)');
  // segregação: quem contou/enviou (não administrador) não aprova o próprio
  const inv2 = s.createCount(1, ajusta, { location_id: LOC2.id });
  s.saveCounts(1, ajusta, inv2.id, { lines: [{ item_id: ITC.id, counted: 3 }] });
  const sent2 = s.submitCount(1, ajusta, inv2.id);
  assert.throws(() => s.approveCount(1, ajusta, inv2.id, { rev: sent2.rev }), { code: 'AUTOAPROVACAO' });
  const ok2 = s.approveCount(1, ajusta2, inv2.id, { rev: sent2.rev });
  assert.equal(ok2.status, 'aprovado');
  assert.equal(bal(ITC.id, LOC2.id), 3000);
  // aprovação do primeiro
  const done = s.approveCount(1, ajusta, inv.id, { rev: inv.rev, note: 'conferido' });
  assert.equal(done.status, 'aprovado');
  assert.equal(done.ajustes, 2, 'óleo e filtro (palheta zerada já era zero)');
  assert.equal(bal(ITA.id, LOC.id), 18000);
  assert.equal(bal(ITB.id, LOC.id), 11000);
  const movs = db.prepare("SELECT * FROM stock_movements WHERE count_id = ? AND kind = 'ajuste'").all(inv.id);
  assert.equal(movs.length, 2);
  assert.ok(movs.every((m) => /Inventário INV-/.test(m.reason) && m.user_id === 3));
  assert.ok(done.lines.every((l) => l.diff === 0 || l.movement_id));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'estoque.inventario_aprovado' AND entity_id = ?").get(String(inv.id)));
  assert.throws(() => s.approveCount(1, ajusta, inv.id, { rev: done.rev }), { code: 'SITUACAO_INVALIDA' });
});

test('alçada "inventario": regra com nível exige quem está no nível; o tipo aparece nas alçadas', () => {
  assert.ok(alc.TIPOS.inventario, 'tipo registrado nas alçadas');
  const lvl = alc.createLevel(1, admin, { name: 'Controladoria', user_ids: [6] });
  alc.createRule(1, admin, { tipo: 'inventario', min: '0', level1_id: lvl.id });
  c.entry(1, almox, { item_id: ITB.id, location_id: LOC.id, qty: 1, unit_cost: '25' });
  let inv = s.createCount(1, almox, { location_id: LOC.id });
  inv = s.saveCounts(1, almox, inv.id, { lines: inv.lines.map((l) => ({ item_id: l.item_id, counted: l.code === 'FILTRO' ? 10 : 18 })) });
  inv = s.submitCount(1, almox, inv.id);
  assert.ok(inv.alcada?.regra, 'detalhe mostra a alçada');
  assert.throws(() => s.approveCount(1, ajusta, inv.id, { rev: inv.rev }), { code: 'FORA_DA_ALCADA' });
  assert.ok(alc.myQueue(1, ajusta2).some((q) => q.tipo === 'inventario' && q.ref_id === inv.id), 'aparece na fila de quem é do nível');
  const ok = s.approveCount(1, ajusta2, inv.id, { rev: inv.rev });
  assert.equal(ok.status, 'aprovado');
  assert.equal(bal(ITB.id, LOC.id), 10000);
});

test('escopo de unidade e isolamento entre empresas', async () => {
  const lista = s.listCounts(1, restrito, {});
  assert.ok(lista.length && lista.every((x) => x.location_id === LOC.id), 'restrito só vê inventários dos locais das suas unidades');
  const deVG = s.listCounts(1, admin, {}).find((x) => x.location_id === LOC2.id);
  assert.throws(() => s.countDetail(1, restrito, deVG.id), (e) => e.status === 404);
  assert.throws(() => s.createCount(1, restrito, { location_id: LOC2.id }), (e) => e.status === 404);
  assert.throws(() => s.countDetail(2, outra, deVG.id), (e) => e.status === 404, 'outra empresa não vê');
  assert.equal(s.listCounts(2, outra, {}).length, 0);
  assert.throws(() => s.createCount(2, outra, { location_id: LOC.id }), (e) => e.status === 404);
  // HTTP: 403 sem permissão, 404 de outra empresa, folha de contagem imprimível
  assert.equal((await call(7, '/inventarios')).status, 403);
  assert.equal((await call(8, `/inventarios/${deVG.id}`)).status, 404);
  const folha = await call(2, `/inventarios/${deVG.id}/folha`);
  assert.equal(folha.status, 200);
  assert.match(folha.body, /Folha de contagem — INV-/);
  const r = await call(3, `/inventarios/${deVG.id}/aprovar`, { method: 'POST', body: { rev: 1 } });
  assert.equal(r.status, 409, 'já aprovado');
});
