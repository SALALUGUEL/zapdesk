// Frente 229 (P-228a, parte 2) — ordem das linhas nas capturas `comercial-pedidos` e `governanca-minhas-decisoes`.
//   1) Tela de Pedidos de reserva: dois pedidos alterados no MESMO segundo não tinham critério de desempate (a ordem do
//      empate não era definida). A consulta passou a desempatar pelo mais novo (número do pedido). Sem empate, nada muda.
//   2) Fila "aguardando a minha decisão": já tinha desempate (ordem dos tipos e, no tipo, o número) — só se confere.
//   3) Roteiro de dados das capturas (scripts/manual-capturas-dados.mjs): `fixarOrdem` regrava, no banco TEMPORÁRIO das
//      capturas, as horas dessas linhas com um segundo de diferença, numa ordem que não depende do relógio — a mesma
//      ordem sai em toda rodada. Pula quando o pacote não traz scripts/.
// Sem servidor e sem rede. Rodar: node --test test/229-b-ordem.test.js
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(RAIZ, 'scripts', 'manual-capturas-dados.mjs');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f229b-'));

let db, resv, gov;
const admin = { type: 'user', user: { id: 1, name: 'Administrador', role: 'admin', company_id: 1, permissions: '[]' } };
function inserir(tabela, campos) {
  const cols = db.prepare(`PRAGMA table_info(${tabela})`).all();
  const linha = { ...campos };
  for (const c of cols) if (c.notnull && c.dflt_value == null && !c.pk && !(c.name in linha)) linha[c.name] = /INT|REAL|NUM/i.test(c.type) ? 0 : '';
  const ks = Object.keys(linha);
  return Number(db.prepare(`INSERT INTO ${tabela} (${ks.join(', ')}) VALUES (${ks.map(() => '?').join(', ')})`).run(...ks.map((k) => linha[k])).lastInsertRowid);
}
const pedido = (codigo, status, quando) => inserir('reservation_requests', { company_id: 1, code: codigo, status, customer_name: `Cliente Fictício ${codigo}`, customer_phone: '5565988790009',
  input_json: '{}', quote_json: '{}', quote_hash: 'f229b', total_cents: 10000, created_by_type: 'user', created_by_id: '2', created_at: quando, updated_at: quando });
const codigos = () => resv.listRequests(1).map((r) => r.code);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  resv = await import('../src/lion/reservations.js');
  gov = await import('../src/governanca.js');
  (await import('../src/core/migrate.js')).runMigrations();
  for (const id of [1, 2]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', 1)").run(id, `U${id}`, `f229b${id}`);
  db.prepare("UPDATE users SET role = 'admin' WHERE id = 1").run();
});

test('229: pedidos alterados no mesmo segundo aparecem sempre na mesma ordem (o mais novo primeiro); sem empate, a ordem é a de antes', () => {
  const T = Math.floor(Date.now() / 1000) + 3600; // à frente de qualquer outro pedido do banco de teste
  // três pedidos pendentes no MESMO segundo, inseridos fora de ordem de propósito
  const b = pedido('F229-B', 'solicitada', T); const a = pedido('F229-A', 'solicitada', T); const c = pedido('F229-C', 'em_analise', T);
  assert.ok(b < a && a < c);
  // dois já decididos, também no mesmo segundo (segundo grupo da tela)
  pedido('F229-D', 'aprovada', T); pedido('F229-E', 'aprovada', T);
  const lista = codigos().filter((x) => x.startsWith('F229-'));
  assert.deepEqual(lista, ['F229-C', 'F229-A', 'F229-B', 'F229-E', 'F229-D'], 'pendentes primeiro; no empate, o de número maior primeiro');
  for (let i = 0; i < 5; i++) assert.deepEqual(codigos().filter((x) => x.startsWith('F229-')), lista, 'a mesma ordem a cada consulta');
  // sem empate continua valendo a hora da última alteração (o pedido antigo alterado agora sobe)
  db.prepare('UPDATE reservation_requests SET updated_at = ? WHERE id = ?').run(T + 5, b);
  assert.deepEqual(codigos().filter((x) => x.startsWith('F229-')).slice(0, 3), ['F229-B', 'F229-C', 'F229-A']);
  // a consulta desempata pelo número do pedido
  const fonte = fs.readFileSync(path.join(RAIZ, 'src', 'lion', 'reservations.js'), 'utf8');
  assert.match(fonte, /r\.updated_at DESC, r\.id DESC LIMIT/);
});

test('229: a fila "aguardando a minha decisão" já desempata — itens que chegaram no mesmo segundo saem na ordem dos tipos e, no tipo, pelo número', () => {
  const T = Math.floor(Date.now() / 1000) - 600;
  db.prepare("UPDATE reservation_requests SET created_at = ? WHERE status IN ('solicitada','em_analise')").run(T);
  const f1 = inserir('suppliers', { company_id: 1, name: 'Fornecedor Fictício 229 Um', cnpj: '11222333000181', status: 'em_analise', created_at: T, updated_at: T });
  const f2 = inserir('suppliers', { company_id: 1, name: 'Fornecedor Fictício 229 Dois', cnpj: '11444777000161', status: 'em_analise', created_at: T, updated_at: T });
  const fila = () => gov.minhasDecisoes(1, admin).filter((d) => ['reserva', 'fornecedor'].includes(d.tipo)).map((d) => `${d.tipo}:${d.ref_id}`);
  const primeira = fila();
  const reservas = primeira.filter((x) => x.startsWith('reserva:')).map((x) => Number(x.split(':')[1]));
  assert.ok(reservas.length >= 3, 'os pedidos pendentes do teste anterior entram na fila');
  assert.deepEqual(reservas, [...reservas].sort((x, y) => x - y), 'no tipo, pelo número');
  assert.deepEqual(primeira.slice(-2), [`fornecedor:${f1}`, `fornecedor:${f2}`], 'pedido de reserva vem antes de fornecedor (ordem dos tipos da tela)');
  for (let i = 0; i < 5; i++) assert.deepEqual(fila(), primeira, 'a mesma ordem a cada consulta');
});

test('229: o roteiro de dados das capturas fixa a ordem das duas telas, qualquer que tenha sido o segundo de cada cadastro', { skip: !fs.existsSync(SCRIPT) }, async () => {
  const { fixarOrdem } = await import(SCRIPT);
  assert.equal(typeof fixarOrdem, 'function');
  assert.deepEqual(fixarOrdem(null), {}, 'sem a pasta do banco temporário não faz nada');
  assert.deepEqual(fixarOrdem(path.join(os.tmpdir(), 'pasta-que-nao-existe-229')), {});
  const ids = db.prepare('SELECT id FROM reservation_requests ORDER BY id').pluck().all();
  const pendentes = db.prepare("SELECT id FROM suppliers WHERE status = 'em_analise' ORDER BY id").pluck().all();
  const telas = () => ({ pedidos: resv.listRequests(1).map((r) => r.id), decisoes: gov.minhasDecisoes(1, admin).map((d) => `${d.tipo}:${d.ref_id}`) });
  const rodadas = [];
  // três "rodadas": as horas originais embaralhadas de três jeitos (mesmo segundo, crescente, decrescente)
  for (const [k, hora] of [(i) => 1_800_000_000, (i) => 1_800_000_000 + i * 7, (i) => 1_800_000_000 - i * 7].entries()) {
    ids.forEach((id, i) => db.prepare('UPDATE reservation_requests SET created_at = ?, updated_at = ? WHERE id = ?').run(hora(i), hora(ids.length - i), id));
    pendentes.forEach((id, i) => db.prepare('UPDATE suppliers SET created_at = ? WHERE id = ?').run(hora(i + 3), id));
    const falhas = [];
    const r = fixarOrdem(process.env.DATA_DIR, falhas, 1_900_000_000 + k);
    assert.deepEqual(falhas, [], falhas.join('; '));
    assert.equal(r.pedidos, ids.length);
    assert.ok(r.decisoes >= pendentes.length + 3, `itens da fila acertados: ${r.decisoes}`);
    rodadas.push(telas());
  }
  assert.deepEqual(rodadas[1], rodadas[0], 'segunda rodada: a mesma ordem');
  assert.deepEqual(rodadas[2], rodadas[0], 'terceira rodada: a mesma ordem');
  // nenhuma hora repetida entre as linhas de cada tela (não sobra empate)
  const alteradas = db.prepare('SELECT updated_at FROM reservation_requests').pluck().all();
  assert.equal(new Set(alteradas).size, alteradas.length, 'pedidos: cada um com o seu segundo');
  const desde = gov.minhasDecisoes(1, admin).map((d) => d.desde);
  assert.equal(new Set(desde).size, desde.length, 'fila de decisões: cada item com o seu segundo');
  // pedidos: dentro de cada grupo da tela, o de número maior primeiro
  const grupo = (id) => (['solicitada', 'em_analise', 'docs_pendentes', 'correcao'].includes(db.prepare('SELECT status FROM reservation_requests WHERE id = ?').pluck().get(id)) ? 0 : 1);
  const esperado = [...ids].sort((x, y) => grupo(x) - grupo(y) || y - x);
  assert.deepEqual(rodadas[0].pedidos, esperado);
  // "criado em" nunca passa de "alterado em"
  assert.equal(db.prepare('SELECT COUNT(*) FROM reservation_requests WHERE created_at > updated_at').pluck().get(), 0);
  // o roteiro chama a função por último, depois de todos os cadastros
  const fonte = fs.readFileSync(SCRIPT, 'utf8');
  assert.ok(fonte.indexOf('D.ordemFixa = fixarOrdem(dataDir, api.falhas)') > fonte.indexOf('D.conversas = await conversasDeExemplo(api)'), 'fixarOrdem depois do último cadastro');
});
