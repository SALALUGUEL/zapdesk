// Painel executivo (Missão 003): períodos no horário de Cuiabá, receita só de pagamento confirmado,
// comparação com o período anterior, empresas separadas e permissão. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-dash-'));

let db, cat, res, dash, perms;
const agent = { type: 'user', user: { id: 2, name: 'Atendente', role: 'agent', company_id: 1, permissions: '[]' } };
const day = 86400;
// "agora" = 15/03/2027 10:00 em Cuiabá (14:00 UTC)
const NOW = Date.UTC(2027, 2, 15, 14) / 1000;
let modelId;

function pedido(createdAt, status, total, paidAt = null, payStatus = 'pago') {
  const r = res.createRequest(1, agent, { customer_name: 'Cliente', model_id: modelId, start_at: NOW + 10 * day, end_at: NOW + 13 * day, km_package: '300' });
  db.prepare('UPDATE reservation_requests SET created_at = ?, status = ?, total_cents = ?, approved_at = ?, approved_total_cents = ? WHERE id = ?')
    .run(createdAt, status, total, ['aprovada', 'aguardando_pagamento', 'confirmada'].includes(status) ? createdAt + 3600 : null, total, r.id);
  if (paidAt) db.prepare("INSERT INTO payments (company_id, request_id, version, provider, provider_ref, amount_cents, status, created_at, paid_at) VALUES (1, ?, 1, 'demo', ?, ?, ?, ?, ?)")
    .run(r.id, `ref-${r.id}`, total, payStatus, paidAt, paidAt);
  return r.id;
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  dash = await import('../src/lion/dashboard.js');
  perms = await import('../src/core/permissions.js');
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role) VALUES (2, 'Atendente', 'u2', 'x', 'agent')").run();
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  modelId = cat.saveModel(1, null, { category_id: popular, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000 });
  cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
});

test('períodos respeitam o dia de Cuiabá', () => {
  const hoje = dash.periodRange({ period: 'hoje' }, NOW);
  assert.equal(hoje.from, Date.UTC(2027, 2, 15, 4) / 1000);   // 00:00 em Cuiabá = 04:00 UTC
  assert.equal(hoje.to - hoje.from, day);
  // 23h30 em Cuiabá ainda é "hoje" (já é dia seguinte em UTC)
  const tarde = Date.UTC(2027, 2, 16, 3, 30) / 1000;
  assert.equal(dash.periodRange({ period: 'hoje' }, tarde).from, hoje.from);
  const mes = dash.periodRange({ period: 'mes' }, NOW);
  assert.equal(mes.from, Date.UTC(2027, 2, 1, 4) / 1000);
  assert.equal(mes.prev_from, Date.UTC(2027, 1, 1, 4) / 1000);
  const ant = dash.periodRange({ period: 'mes_anterior' }, NOW);
  assert.equal(ant.to, mes.from);
  const c = dash.periodRange({ period: 'custom', from: '2027-03-01', to: '2027-03-10' }, NOW);
  assert.equal(c.to - c.from, 10 * day);
  assert.throws(() => dash.periodRange({ period: 'custom', from: '2027-03-10', to: '2027-03-01' }, NOW), { code: 'VALOR_INVALIDO' });
});

test('receita só conta pagamento confirmado; compara com o período anterior', () => {
  const d0 = NOW - 2 * day;
  pedido(d0, 'confirmada', 50000, d0 + 7200);           // pago no período
  pedido(d0, 'confirmada', 30000, d0 + 7200);           // pago no período
  pedido(d0, 'aguardando_pagamento', 80000);            // aprovado, não pago: vai para "a receber"
  pedido(d0, 'solicitada', 20000);                      // esperando decisão
  pedido(d0, 'rejeitada', 10000);
  pedido(d0, 'confirmada', 40000, d0 + 7200, 'reembolsado');
  pedido(NOW - 10 * day, 'confirmada', 60000, NOW - 10 * day + 60); // período anterior (últimos 7 dias)
  const d = dash.dashboard(1, { period: '7d' }, NOW);
  assert.equal(d.atual.pedidos, 6);
  assert.equal(d.atual.receita, 80000);
  assert.equal(d.atual.pagos, 2);
  assert.equal(d.atual.ticket_medio, 40000);
  assert.equal(d.atual.reembolsado, 40000);
  assert.equal(d.atual.conversao, 50);                  // 3 de 6 estão "confirmada"
  assert.equal(d.atual.aprovados, 4);
  assert.equal(d.atual.tempo_aprovacao, 3600);
  assert.equal(d.anterior.receita, 60000);
  assert.equal(d.anterior.pedidos, 1);
  assert.equal(d.agora.a_receber, 80000);
  assert.equal(d.agora.aguardando_decisao, 1);
  assert.equal(d.serie.length, 7);
  assert.equal(d.serie.reduce((s, x) => s + x.receita, 0), 80000);
  assert.equal(d.serie.reduce((s, x) => s + x.pedidos, 0), 6);
  assert.equal(d.top_veiculos[0].nome, 'Fiat Mobi');
  assert.equal(d.por_categoria[0].pedidos, 6);
  assert.ok(d.atendimento, 'empresa 1 mostra o atendimento do WhatsApp');
  // por ano: série mensal
  const ano = dash.dashboard(1, { period: 'ano' }, NOW);
  assert.equal(ano.periodo.por_mes, true);
  assert.equal(ano.serie.length, 3);
});

test('outra empresa não vê os números da SAL; só quem tem permissão vê o painel', () => {
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  const d = dash.dashboard(2, { period: '30d' }, NOW);
  assert.equal(d.atual.pedidos, 0);
  assert.equal(d.atual.receita, 0);
  assert.equal(d.atendimento, null);
  assert.equal(perms.can(agent, 'painel.ver'), false);
  assert.equal(perms.can({ type: 'lion' }, 'painel.ver'), false);
  assert.equal(perms.can({ type: 'user', user: { role: 'admin' } }, 'painel.ver'), true);
  assert.equal(perms.can({ type: 'user', user: { role: 'agent', permissions: '["painel.ver"]' } }, 'painel.ver'), true);
});

test('dinheiro conciliado com nota entra na receita, mas não conta como pedido pago nem muda o ticket médio', () => {
  const antes = dash.dashboard(1, { period: '7d' }, NOW);
  pedido(NOW - day, 'cancelada', 25000, NOW - day + 60, 'conciliado');
  const depois = dash.dashboard(1, { period: '7d' }, NOW);
  assert.equal(depois.atual.receita - antes.atual.receita, 25000);
  assert.equal(depois.atual.pagos, antes.atual.pagos, 'pedido cancelado não conta como pago');
  assert.equal(depois.atual.ticket_medio, antes.atual.ticket_medio, 'ticket médio só com pedidos pagos');
  assert.equal(depois.atual.reembolsado, antes.atual.reembolsado);
  const serie = (d) => d.serie.reduce((s, x) => s + x.receita, 0);
  assert.equal(serie(depois) - serie(antes), 25000, 'a série diária também soma o conciliado');
});

test('painel: site, cadastros, fornecedores e avaliação no Google', () => {
  const t = NOW - 2 * day;
  db.prepare(`INSERT INTO portal_requests (company_id, protocol, access_key_hash, audience, type, status, name, due_at, created_at, updated_at)
    VALUES (1, 'SOL-900001', 'h1', 'cliente', 'assistencia', 'nova', 'A', ?, ?, ?), (1, 'SOL-900002', 'h2', 'cliente', 'assistencia', 'concluida', 'B', NULL, ?, ?)`)
    .run(NOW - 3600, t, t, t, t);
  db.prepare("UPDATE portal_requests SET closed_at = ? WHERE protocol = 'SOL-900002'").run(t + 60);
  db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, created_at, updated_at) VALUES (1, '11444777000161', 'Pneus', 'em_analise', ?, ?)").run(t, t);
  db.prepare(`INSERT INTO portal_access_requests (company_id, kind, audience, doc, channel, token_hash, status, created_at, decided_at)
    VALUES (1, 'precadastro', 'cliente', '1', 'whatsapp', 'x1', 'liberado', ?, ?), (1, 'acesso', 'cliente', '2', 'whatsapp', 'x2', 'pendente', ?, NULL)`).run(t, t, t);
  db.prepare("INSERT INTO google_review_invites (chat_id, rating, sent_at) VALUES ('c1', 5, ?)").run(t);
  const o = dash.dashboard(1, { period: '7d' }, NOW).operacao;
  assert.equal(o.site.novas, 2);
  assert.equal(o.site.encerradas, 1);
  assert.equal(o.site.sem_resposta, 1);
  assert.equal(o.site.atrasadas, 1);
  assert.equal(o.tipos[0].nome, 'Assistência 24h / guincho');
  assert.equal(o.cadastros.precad_clientes, 1);
  assert.equal(o.cadastros.acessos_pendentes, 1);
  assert.equal(o.fornecedores.em_analise, 1);
  assert.equal(o.google.convites, 1);
  const outra = dash.dashboard(2, { period: '7d' }, NOW).operacao;
  assert.equal(outra.site.novas, 0);
  assert.equal(outra.google, null);
});
