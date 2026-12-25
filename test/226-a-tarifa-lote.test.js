// Frente 226 — REAJUSTE DA TARIFA BASE EM LOTE, COMO PROPOSTA (src/tarifa-lote-226.js).
// O que se confere: a prévia não grava nada; "propor" cria uma sugestão pendente por categoria e NÃO muda preço;
// o preço só muda quando uma pessoa com "Aprova preços" aceita, pela função de sempre (histórico e auditoria);
// conta em percentual e em valor, acréscimo e desconto, com arredondamento; quem não pode recebe 403; o Lion nunca;
// uma empresa não alcança a outra; prévia desatualizada é recusada; aceitar proposta do lote não toca a tarifa
// semanal/mensal dos veículos.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-226a-'));

let db, lote, px, catalog, leitura, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["precos.ver"]');
const aprovador = U(3, 'agent', 1, '["precos.ver","precos.aprovar"]');
const editor = U(4, 'agent', 1, '["precos.gerenciar"]');
const atendente = U(5);
const outra = U(6, 'admin', 2);
const lion = { type: 'lion' };
let popular, sedan, suv, semDiaria, modeloProprio;
const diaria = (id) => db.prepare('SELECT daily_cents FROM vehicle_categories WHERE id = ?').pluck().get(id);
const sug = (id) => db.prepare('SELECT * FROM price_suggestions WHERE id = ?').get(id);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  lote = await import('../src/tarifa-lote-226.js');
  px = await import('../src/precificacao.js');
  catalog = await import('../src/lion/catalog.js');
  leitura = await import('../src/core/auditoria-leitura.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  catalog.seedCompany(2);
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  const cat = (code) => db.prepare('SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = ?').pluck().get(code);
  const todas = db.prepare('SELECT id, code FROM vehicle_categories WHERE company_id = 1 ORDER BY position').all();
  [popular, sedan, suv, semDiaria] = [cat('popular'), cat('sedan_medio'), todas.find((c) => !['popular', 'sedan_medio'].includes(c.code)).id, todas.filter((c) => !['popular', 'sedan_medio'].includes(c.code))[1].id];
  for (const c of todas) db.prepare('UPDATE vehicle_categories SET active = ? WHERE id = ?').run([popular, sedan, suv, semDiaria].includes(c.id) ? 1 : 0, c.id);
  catalog.saveCategory(1, popular, { daily_cents: 15000 });
  catalog.saveCategory(1, sedan, { daily_cents: 19990 });
  catalog.saveCategory(1, suv, { daily_cents: 30000 });
  // um veículo da categoria Popular com diária própria e tarifa semanal/mensal de referência: o lote não mexe nele
  modeloProprio = Number(db.prepare("INSERT INTO vehicle_models (company_id, category_id, brand, model, daily_cents, weekly_cents, monthly_cents, active, created_at, updated_at) VALUES (1, ?, 'Marca', 'Modelo Teste', 16500, 99000, 390000, 1, 0, 0)").run(popular).lastInsertRowid);
  // outra empresa com a mesma categoria e outro preço
  const pop2 = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 2 AND code = 'popular'").pluck().get();
  catalog.saveCategory(2, pop2, { daily_cents: 22200 });

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: leitor.user, 3: aprovador.user, 4: editor.user, 5: atendente.user, 6: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/precificacao/lote', lote.tarifaLote226Router({ auth }));
  app.use('/api/precificacao', px.precificacaoRouter({ auth }));
  await new Promise((ok) => { server = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

const req = async (user, method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'x-user': String(user), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
};

test('226: a conta do reajuste — percentual e valor, acréscimo e desconto, arredondamento', () => {
  const R = (mode, direction, v, round = 0) => ({ mode, direction, bp: mode === 'percentual' ? v : null, cents: mode === 'valor' ? v : null, round });
  assert.equal(lote.diariaReajustada(15000, R('percentual', 'acrescimo', 500)), 15750); // +5%
  assert.equal(lote.diariaReajustada(15000, R('percentual', 'desconto', 1000)), 13500); // −10%
  assert.equal(lote.diariaReajustada(19990, R('percentual', 'acrescimo', 750)), 21489); // 19990 × 7,5% = 1499,25 → 1499
  assert.equal(lote.diariaReajustada(19990, R('percentual', 'acrescimo', 750, 100)), 21500); // real mais próximo
  assert.equal(lote.diariaReajustada(19990, R('percentual', 'acrescimo', 750, 500)), 21500);
  assert.equal(lote.diariaReajustada(19990, R('percentual', 'acrescimo', 750, 1000)), 21000);
  assert.equal(lote.diariaReajustada(15000, R('valor', 'acrescimo', 1000)), 16000);
  assert.equal(lote.diariaReajustada(15000, R('valor', 'desconto', 250)), 14750);
  assert.equal(lote.diariaReajustada(15050, R('valor', 'acrescimo', 0, 100)), 15100); // meio real sobe
});

test('226: a prévia calcula cada categoria e não grava nada', () => {
  const antes = db.prepare('SELECT COUNT(*) FROM price_suggestions').pluck().get();
  const p = lote.previaLote(1, editor, { modo: 'percentual', sentido: 'acrescimo', valor: '5' });
  assert.deepEqual(p.linhas.map((l) => [l.category_id, l.current_cents, l.new_cents]), [[popular, 15000, 15750], [sedan, 19990, 20990], [suv, 30000, 31500]].sort((a, b) => p.linhas.findIndex((l) => l.category_id === a[0]) - p.linhas.findIndex((l) => l.category_id === b[0])));
  assert.equal(p.linhas.find((l) => l.category_id === popular).models_with_own_daily, 1, 'avisa o veículo com diária própria');
  assert.deepEqual(p.fora.map((f) => [f.category_id, f.motivo]), [[semDiaria, 'Sem diária publicada na Tabela de preços']]);
  assert.match(p.regra.texto, /Acréscimo de 5%/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM price_suggestions').pluck().get(), antes, 'nenhuma sugestão gravada');
  assert.equal(db.prepare('SELECT COUNT(*) FROM price_batches').pluck().get(), 0, 'nenhum lote gravado');
  assert.equal(diaria(popular), 15000);
  // só as categorias escolhidas; vírgula decimal; desconto em valor
  const q = lote.previaLote(1, aprovador, { modo: 'valor', sentido: 'desconto', valor: '10,50', category_ids: [sedan] });
  assert.deepEqual(q.linhas.map((l) => [l.category_id, l.new_cents, l.diff_cents]), [[sedan, 18940, -1050]]);
});

test('226: entradas recusadas com mensagem em português', () => {
  const erro = (b, code) => assert.throws(() => lote.previaLote(1, editor, b), (e) => e.code === code && e.message.length > 5);
  erro({ sentido: 'acrescimo', valor: '5' }, 'MODO_INVALIDO');
  erro({ modo: 'percentual', valor: '5' }, 'SENTIDO_INVALIDO');
  erro({ modo: 'percentual', sentido: 'acrescimo', valor: '' }, 'VALOR_INVALIDO');
  erro({ modo: 'percentual', sentido: 'acrescimo', valor: '-3' }, 'VALOR_INVALIDO');
  erro({ modo: 'percentual', sentido: 'acrescimo', valor: 'abc' }, 'VALOR_INVALIDO');
  erro({ modo: 'percentual', sentido: 'desconto', valor: '100' }, 'VALOR_INVALIDO');
  erro({ modo: 'percentual', sentido: 'acrescimo', valor: '150' }, 'VALOR_INVALIDO');
  erro({ modo: 'percentual', sentido: 'acrescimo', valor: '5', arredondar: 7 }, 'ARREDONDAMENTO_INVALIDO');
  erro({ modo: 'percentual', sentido: 'acrescimo', valor: '5', category_ids: [] }, 'SEM_CATEGORIA');
  erro({ modo: 'percentual', sentido: 'acrescimo', valor: '5', category_ids: [999999] }, 'NAO_ENCONTRADO');
  // desconto em valor maior que a diária: a categoria fica de fora, com o motivo
  const p = lote.previaLote(1, editor, { modo: 'valor', sentido: 'desconto', valor: '160', category_ids: [popular, suv] });
  assert.deepEqual(p.linhas.map((l) => l.category_id), [suv]);
  assert.match(p.fora[0].motivo, /zerada ou negativa/);
  assert.throws(() => lote.proporLote(1, editor, { modo: 'percentual', sentido: 'acrescimo', valor: '5' }), (e) => e.code === 'MOTIVO_OBRIGATORIO');
  assert.throws(() => lote.proporLote(1, editor, { modo: 'valor', sentido: 'desconto', valor: '160', category_ids: [popular], motivo: 'teste de lote' }), (e) => e.code === 'NADA_A_PROPOR');
});

test('226: quem não pode recebe 403; o Lion nunca; outra empresa não alcança', async () => {
  const b = { modo: 'percentual', sentido: 'acrescimo', valor: '5', motivo: 'reajuste anual' };
  for (const quem of [leitor, atendente]) {
    assert.throws(() => lote.previaLote(1, quem, b), (e) => e.status === 403);
    assert.throws(() => lote.proporLote(1, quem, b), (e) => e.status === 403);
  }
  for (const f of [lote.previaLote, lote.proporLote, lote.listarLotes]) assert.throws(() => f(1, lion, b), (e) => e.status === 403 && /Lion/.test(e.message));
  assert.throws(() => lote.listarLotes(1, atendente), (e) => e.status === 403);
  assert.equal((await req(5, 'POST', '/api/precificacao/lote/previa', b)).status, 403);
  assert.equal((await req(2, 'POST', '/api/precificacao/lote/propor', b)).status, 403);
  assert.equal((await req(5, 'GET', '/api/precificacao/lote')).status, 403);
  assert.equal((await req(9, 'GET', '/api/precificacao/lote')).status, 401);
  const ver = await req(2, 'GET', '/api/precificacao/lote');
  assert.equal(ver.status, 200); assert.equal(ver.body.pode_propor, false, 'quem só vê não propõe');
  // categoria de outra empresa: não encontrada
  assert.equal((await req(6, 'POST', '/api/precificacao/lote/previa', { ...b, category_ids: [popular] })).status, 404);
  const p2 = (await req(6, 'POST', '/api/precificacao/lote/previa', b)).body;
  assert.deepEqual(p2.linhas.map((l) => l.current_cents), [22200], 'a outra empresa só vê as categorias dela');
  assert.equal(db.prepare('SELECT COUNT(*) FROM price_batches').pluck().get(), 0, 'nada foi gravado até aqui');
});

let primeiro;
test('226: propor cria uma sugestão pendente por categoria e NÃO muda preço; fica na auditoria com nome em português', async () => {
  const b = { modo: 'percentual', sentido: 'acrescimo', valor: '5', arredondar: 100, motivo: 'Reajuste anual da tabela' };
  const p = (await req(4, 'POST', '/api/precificacao/lote/previa', b)).body;
  // prévia desatualizada: alguém muda a diária entre a prévia e a criação das propostas
  catalog.saveCategory(1, suv, { daily_cents: 31000 });
  const conferido = p.linhas.map((l) => ({ category_id: l.category_id, current_cents: l.current_cents, new_cents: l.new_cents }));
  const velho = await req(4, 'POST', '/api/precificacao/lote/propor', { ...b, conferido });
  assert.equal(velho.status, 409); assert.equal(velho.body.code, 'PREVIA_DESATUALIZADA');
  catalog.saveCategory(1, suv, { daily_cents: 30000 });
  const r = await req(4, 'POST', '/api/precificacao/lote/propor', { ...b, conferido });
  assert.equal(r.status, 200);
  primeiro = r.body;
  assert.equal(primeiro.propostas.length, 3);
  assert.deepEqual([diaria(popular), diaria(sedan), diaria(suv)], [15000, 19990, 30000], 'nenhuma diária mudou');
  assert.equal(db.prepare('SELECT COUNT(*) FROM price_history').pluck().get(), 0, 'nada no histórico de preços ainda');
  for (const id of primeiro.propostas) { const s = sug(id); assert.equal(s.status, 'pendente'); assert.equal(s.batch_id, primeiro.lote_id); assert.equal(s.created_by, 4); assert.equal(s.suggested_weekly_cents, null); }
  assert.deepEqual(primeiro.propostas.map((id) => sug(id).suggested_daily_cents).sort((a, b) => a - b), [15800, 21000, 31500]); // 15750→15800; 20990→21000; 31500
  const a = db.prepare("SELECT * FROM audit_log WHERE action = 'precificacao.lote_proposto' ORDER BY id DESC LIMIT 1").get();
  assert.ok(a, 'auditoria gravada'); assert.equal(Number(a.entity_id), primeiro.lote_id);
  assert.match(a.detail || a.details || JSON.stringify(a), /Reajuste anual da tabela/);
  assert.match(String(leitura.ACOES['precificacao.lote_proposto']), /Reajuste de tarifa em lote proposto \(nenhum preço mudou\)$/, 'a Auditoria mostra a ação com nome em português');
  // aparece na fila de sugestões de sempre, com a marca do lote
  const lista = (await req(2, 'GET', '/api/precificacao/sugestoes?status=pendente')).body.list;
  assert.equal(lista.filter((s) => s.batch_id === primeiro.lote_id).length, 3);
  assert.match(lista[0].breakdown.lote.regra, /Acréscimo de 5%, arredondado para o real mais próximo/);
  const lotes = (await req(2, 'GET', '/api/precificacao/lote')).body.list;
  assert.deepEqual([lotes[0].id, lotes[0].categorias, lotes[0].pendentes, lotes[0].aceitas, lotes[0].criado_por], [primeiro.lote_id, 3, 3, 0, 'U4']);
});

test('226: só quem tem "Aprova preços" aceita; o aceite grava a diária, o histórico e não toca a tarifa semanal/mensal', async () => {
  const idPop = primeiro.propostas.find((id) => sug(id).category_id === popular);
  // quem propôs (só "Editar tabela de preços") não aceita; o Lion também não
  assert.equal((await req(4, 'POST', `/api/precificacao/sugestoes/${idPop}/aceitar`, {})).status, 403);
  assert.throws(() => px.acceptSuggestion(1, lion, idPop, {}), (e) => e.status === 403);
  assert.equal(diaria(popular), 15000);
  const r = await req(3, 'POST', `/api/precificacao/sugestoes/${idPop}/aceitar`, { reason: 'Conferido', expected_cents: 15800, apply_models: true });
  assert.equal(r.status, 200); assert.equal(r.body.new_cents, 15800); assert.equal(r.body.models, 0, 'proposta do lote não grava tarifa nos veículos');
  assert.equal(diaria(popular), 15800);
  const m = db.prepare('SELECT daily_cents, weekly_cents, monthly_cents FROM vehicle_models WHERE id = ?').get(modeloProprio);
  assert.deepEqual([m.daily_cents, m.weekly_cents, m.monthly_cents], [16500, 99000, 390000], 'veículo com diária própria e tarifas de referência intactos');
  const h = db.prepare('SELECT * FROM price_history WHERE suggestion_id = ?').all(idPop);
  assert.deepEqual(h.map((x) => [x.field, x.old_cents, x.new_cents, x.origin, x.user_id]), [['daily_cents', 15000, 15800, 'sugestao', 3]]);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'precificacao.sugestao_aceita' AND entity_id = ?").get(String(popular)));
  // rejeitar outra do lote: o preço fica; a diária que mudou por fora impede o aceite (regra de sempre)
  const idSedan = primeiro.propostas.find((id) => sug(id).category_id === sedan);
  assert.equal((await req(3, 'POST', `/api/precificacao/sugestoes/${idSedan}/rejeitar`, { reason: 'Fica para o próximo mês' })).status, 200);
  assert.equal(diaria(sedan), 19990);
  const idSuv = primeiro.propostas.find((id) => sug(id).category_id === suv);
  catalog.saveCategory(1, suv, { daily_cents: 30500 });
  const mudou = await req(3, 'POST', `/api/precificacao/sugestoes/${idSuv}/aceitar`, {});
  assert.equal(mudou.status, 409); assert.equal(mudou.body.code, 'PRECO_MUDOU');
  const lotes = (await req(3, 'GET', '/api/precificacao/lote')).body.list;
  assert.deepEqual([lotes[0].pendentes, lotes[0].aceitas, lotes[0].rejeitadas], [1, 1, 1]);
});

test('226: novo lote substitui a proposta pendente da mesma categoria (uma pendente por categoria)', () => {
  const idSuv = primeiro.propostas.find((id) => sug(id).category_id === suv);
  const r = lote.proporLote(1, admin, { modo: 'valor', sentido: 'desconto', valor: '5,00', category_ids: [suv], motivo: 'Ajuste de mercado' });
  assert.equal(sug(idSuv).status, 'substituida'); assert.equal(sug(idSuv).superseded_by, r.propostas[0]);
  assert.equal(sug(r.propostas[0]).suggested_daily_cents, 30000);
  assert.equal(db.prepare("SELECT COUNT(*) FROM price_suggestions WHERE company_id = 1 AND category_id = ? AND status = 'pendente'").pluck().get(suv), 1);
  assert.equal(diaria(suv), 30500, 'continua sem mudar preço');
  assert.equal(db.prepare('SELECT COUNT(*) FROM price_batches WHERE company_id = 2').pluck().get(), 0);
  assert.deepEqual(lote.listarLotes(2, outra), [], 'a outra empresa não vê os lotes desta');
});
