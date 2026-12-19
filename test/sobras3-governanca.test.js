// Sobras rodada 3 (frente 115) — Governança: SLA das aprovações POR FAIXA DE VALOR, configurado pelo gestor
// (governanca.gerenciar). Sem faixa = prazo único do tipo (comportamento de antes). Faixa na fila "minhas decisões" e
// nos indicadores; validação; só tipos com valor; Lion e quem não gerencia não configuram; isolamento entre empresas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-sobras3-gov-'));
let db, G, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions, is_superadmin: 0 } });
const admin = U(1, 'admin');
const gestor = U(6, 'agent', 1, '["governanca.ver","governanca.gerenciar"]');
const aprovador = U(8, 'agent', 1, '["reservas.aprovar","governanca.ver"]');
const atendente = U(7);
const gestorOutra = U(10, 'agent', 2, '["governanca.ver","governanca.gerenciar","reservas.aprovar"]');
const lion = { type: 'lion' };
const ALL = [admin, gestor, aprovador, atendente, gestorOutra];
const now = () => Math.floor(Date.now() / 1000);
const hours = (h) => now() - h * 3600;
let seq = 0;
const resv = (cid, totalCents, createdAt) => {
  seq += 1;
  return Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, customer_name, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at)
    VALUES (?, ?, 'solicitada', ?, '{}', '{}', 'h', ?, 'site', ?, ?)`).run(cid, `PR-115-${seq}`, `Cliente ${seq}`, totalCents, createdAt, createdAt).lastInsertRowid);
};
const deny = (fn) => assert.throws(fn, (e) => e.name === 'PermissionError' || e.code === 'SEM_PERMISSAO' || e.status === 403);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  G = await import('../src/governanca.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of ALL) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `s3g${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET role = ?, company_id = ?, permissions = ?, active = 1 WHERE id = ?').run(a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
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
const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};

test('função pura: primeira faixa em que o valor cabe; sem faixa ou sem valor = prazo do tipo', () => {
  const fx = { reserva: [{ ate_cents: 100000, horas: 4 }, { ate_cents: 500000, horas: 24 }, { ate_cents: null, horas: 72 }] };
  assert.equal(G.slaHorasPara({ reserva: 48 }, fx, 'reserva', 50000), 4);
  assert.equal(G.slaHorasPara({ reserva: 48 }, fx, 'reserva', 100000), 4, '"até" inclui o limite');
  assert.equal(G.slaHorasPara({ reserva: 48 }, fx, 'reserva', 300000), 24);
  assert.equal(G.slaHorasPara({ reserva: 48 }, fx, 'reserva', 9e9), 72);
  assert.equal(G.slaHorasPara({ reserva: 48 }, fx, 'reserva', null), 48, 'sem valor: prazo do tipo');
  assert.equal(G.slaHorasPara({ reserva: 48 }, { reserva: [{ ate_cents: 1000, horas: 2 }] }, 'reserva', 5000), 48, 'acima da última faixa sem "acima": prazo do tipo');
  assert.equal(G.slaHorasPara({ reserva: 48 }, {}, 'reserva', 5000), 48, 'sem faixas: como antes');
  assert.equal(G.slaHorasPara({}, {}, 'reserva', 5000), null);
});

test('sem faixas: fila e indicadores exatamente como antes; com faixas: cada pedido com o prazo da sua faixa', () => {
  G.salvarSla(1, gestor, { sla: { reserva: 10 } });
  const pequena = resv(1, 50000, hours(6)); // R$ 500, há 6 h
  const grande = resv(1, 800000, hours(6)); // R$ 8.000, há 6 h
  const antes = G.minhasDecisoes(1, aprovador, { tipo: 'reserva' });
  assert.deepEqual(antes.map((x) => [x.ref_id, x.sla_horas, x.sla_status]).sort(), [[pequena, 10, 'no_prazo'], [grande, 10, 'no_prazo']].sort());
  const indAntes = G.slaIndicadores(1, aprovador).tipos.find((t) => t.tipo === 'reserva');
  assert.equal(indAntes.sla_faixas, undefined);
  assert.equal(indAntes.pendentes_fora_do_prazo, 0);
  // faixas: até R$ 1.000 → 4 h; acima → 24 h (a ordem enviada não importa)
  const r = G.salvarSla(1, gestor, { faixas: { reserva: [{ ate: '', horas: 24 }, { ate: '1.000,00', horas: 4 }, { ate: '', horas: '' }] } });
  assert.deepEqual(r.sla_faixas, { reserva: [{ ate_cents: 100000, horas: 4 }, { ate_cents: null, horas: 24 }] });
  assert.deepEqual(r.sla, { reserva: 10 }, 'salvar só as faixas mantém o prazo único');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'governanca.sla_ajustado' AND detail LIKE '%faixas_depois%'").get());
  const fila = Object.fromEntries(G.minhasDecisoes(1, aprovador, { tipo: 'reserva' }).map((x) => [x.ref_id, x]));
  assert.deepEqual([fila[pequena].sla_horas, fila[pequena].sla_status], [4, 'estourado']);
  assert.deepEqual([fila[grande].sla_horas, fila[grande].sla_status], [24, 'no_prazo']);
  const ind = G.slaIndicadores(1, aprovador);
  const t = ind.tipos.find((x) => x.tipo === 'reserva');
  assert.equal(t.pendentes_fora_do_prazo, 1);
  assert.deepEqual(t.sla_faixas, r.sla_faixas.reserva);
  assert.ok(ind.sla_faixas.reserva);
  // salvar só os prazos (tela de sempre) mantém as faixas
  assert.deepEqual(G.salvarSla(1, gestor, { sla: { reserva: 12 } }).sla_faixas, r.sla_faixas);
  // apagar as faixas volta ao comportamento de antes
  G.salvarSla(1, gestor, { faixas: { reserva: [] } });
  assert.ok(G.minhasDecisoes(1, aprovador, { tipo: 'reserva' }).every((x) => x.sla_horas === 12));
  assert.equal(G.slaIndicadores(1, aprovador).sla_faixas, undefined);
});

test('validação: só tipos com valor; horas 1–2160; uma faixa sem "até"; "até" repetido recusado', () => {
  assert.deepEqual(G.salvarSla(1, gestor, { faixas: { fornecedor: [{ ate: '100', horas: 2 }], inventado: [{ ate: '1', horas: 1 }] } }).sla_faixas, {}, 'fornecedor não tem valor');
  assert.throws(() => G.salvarSla(1, gestor, { faixas: { reserva: [{ ate: '100', horas: 0 }] } }), { code: 'FAIXA_INVALIDA' });
  assert.throws(() => G.salvarSla(1, gestor, { faixas: { reserva: [{ ate: '100', horas: 3000 }] } }), { code: 'FAIXA_INVALIDA' });
  assert.throws(() => G.salvarSla(1, gestor, { faixas: { reserva: [{ ate: '', horas: 2 }, { ate: '', horas: 3 }] } }), { code: 'FAIXA_INVALIDA' });
  assert.throws(() => G.salvarSla(1, gestor, { faixas: { reserva: [{ ate: '100', horas: 2 }, { ate: '100,00', horas: 3 }] } }), { code: 'FAIXA_INVALIDA' });
  assert.throws(() => G.salvarSla(1, gestor, { faixas: { reserva: [{ ate: 'abc', horas: 2 }] } }), { code: 'FAIXA_INVALIDA' });
});

test('permissões e isolamento: só quem gerencia configura (Lion nunca); faixas são por empresa', async () => {
  deny(() => G.salvarSla(1, lion, { faixas: { reserva: [{ ate: '100', horas: 2 }] } }));
  deny(() => G.salvarSla(1, aprovador, { faixas: { reserva: [{ ate: '100', horas: 2 }] } }));
  assert.equal((await call('PUT', '/api/governanca/sla', 7, { faixas: { reserva: [{ ate: '100', horas: 2 }] } })).status, 403);
  const ok = await call('PUT', '/api/governanca/sla', 6, { faixas: { compra: [{ ate: '5000', horas: 24 }, { ate: '', horas: 72 }] } });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.data.sla_faixas.compra, [{ ate_cents: 500000, horas: 24 }, { ate_cents: null, horas: 72 }]);
  const outra = await call('PUT', '/api/governanca/sla', 10, { sla: { reserva: 5 } });
  assert.equal(outra.status, 200);
  assert.deepEqual(outra.data.sla_faixas, {}, 'empresa 2 não herda as faixas da 1');
  resv(2, 50000, hours(6));
  assert.ok(G.minhasDecisoes(2, gestorOutra, { tipo: 'reserva' }).every((x) => x.sla_horas === 5));
});
