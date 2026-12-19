// 122 — Despesa da equipe (adiantamento, reembolso, prestação de contas; src/fin-despesas.js) na fila única
// "aguardando a minha decisão" e no SLA da Governança: quem pediu não aprova (sem regra), a alçada com 2 etapas
// mostra o pedido só para o nível da vez, e o SLA conta do envio até a decisão.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-122-gov-'));
let db, G, d, alc;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const aprov = U(6, 'agent', 1, '["financeiro.aprovar_despesas","governanca.ver"]');
const aprov2 = U(7, 'agent', 1, '["financeiro.aprovar_despesas"]');
const func = U(4, 'agent', 1, '[]');
const outra = U(5, 'admin', 2);
const fila = (a) => G.minhasDecisoes(a.user.company_id, a, { tipo: 'despesa_equipe' });

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  const { runMigrations } = await import('../src/core/migrate.js');
  runMigrations();
  G = await import('../src/governanca.js');
  d = await import('../src/fin-despesas.js');
  alc = await import('../src/alcadas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, aprov, aprov2, func, outra]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id, a.user.permissions);
});

test('sem regra: a despesa entra na fila de quem aprova, nunca na de quem pediu; SLA conta o pendente', () => {
  assert.ok(G.DEC_TIPOS.despesa_equipe);
  const r = d.createRequest(1, func, { kind: 'adiantamento', purpose: 'Viagem a Sinop', amount: '300' });
  d.submit(1, func, r.id);
  const own = d.createRequest(1, aprov, { kind: 'adiantamento', purpose: 'Compra miúda', amount: '50' });
  d.submit(1, aprov, own.id);
  const it = fila(aprov).find((x) => x.ref_id === r.id);
  assert.ok(it, 'o pedido do colega aparece');
  assert.equal(it.valor_cents, 30000);
  assert.ok(it.desde > 0);
  assert.equal(it.btn, '#btnDesp');
  assert.ok(!fila(aprov).some((x) => x.ref_id === own.id), 'quem pediu não aprova a própria despesa');
  assert.ok(fila(aprov2).some((x) => x.ref_id === own.id));
  assert.ok(fila(admin).some((x) => x.ref_id === own.id && !x.voce_pediu));
  assert.deepEqual(fila(func), [], 'sem a permissão, nada');
  assert.deepEqual(fila(outra), [], 'outra empresa não vê');
  // SLA: prazo configurável e pendentes contados
  G.salvarSla(1, admin, { sla: { despesa_equipe: 24 } });
  const ind = G.slaIndicadores(1, aprov).tipos.find((x) => x.tipo === 'despesa_equipe');
  assert.equal(ind.permitido, true);
  assert.equal(ind.sla_horas, 24);
  assert.ok(ind.pendentes >= 2);
  // decidido: entra no tempo de decisão
  d.approve(1, aprov2, own.id);
  const ind2 = G.slaIndicadores(1, aprov).tipos.find((x) => x.tipo === 'despesa_equipe');
  assert.equal(ind2.decididos, 1);
  assert.equal(ind2.no_prazo, 1);
  assert.ok(!fila(aprov2).some((x) => x.ref_id === own.id), 'decidido sai da fila');
});

test('com regra de 2 etapas: aparece só para o nível da vez; a etapa 2 depois da 1', () => {
  const l1 = alc.createLevel(1, admin, { name: 'Gestor', user_ids: [6] });
  const l2 = alc.createLevel(1, admin, { name: 'Diretoria', user_ids: [7] });
  alc.createRule(1, admin, { tipo: 'despesa_equipe', min: '5000', max: '', level1_id: l1.id, level2_id: l2.id });
  const r = d.createRequest(1, func, { kind: 'adiantamento', purpose: 'Viagem longa', amount: '6000' });
  d.submit(1, func, r.id);
  assert.ok(fila(aprov).some((x) => x.ref_id === r.id), 'etapa 1: Gestor');
  assert.ok(!fila(aprov2).some((x) => x.ref_id === r.id), 'a Diretoria ainda não');
  d.approve(1, aprov, r.id);
  assert.ok(!fila(aprov).some((x) => x.ref_id === r.id), 'quem já aprovou a etapa 1 não vê de novo');
  assert.ok(fila(aprov2).some((x) => x.ref_id === r.id), 'etapa 2: Diretoria');
  d.approve(1, aprov2, r.id);
  assert.ok(!fila(aprov2).some((x) => x.ref_id === r.id));
});

test('o Lion não vê a fila', () => {
  assert.throws(() => G.minhasDecisoes(1, { type: 'lion' }), { code: 'SEM_PERMISSAO' });
});
