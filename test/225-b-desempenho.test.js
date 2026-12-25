// Frente 225 — DESEMPENHO DAS LISTAS QUE FALTAVAM (P-219e, P-224a) E DA CONTABILIDADE (P-216a).
// A medição com volume está em docs/DESEMPENHO-216.md, seção "Frente 225" (base fictícia grande, respostas comparadas
// byte a byte com o código de antes). Aqui fica o que dá para conferir em base pequena, sem servidor e sem rede:
//  1) a migração 225_indices cria os índices (só CREATE INDEX IF NOT EXISTS) e as consultas medidas entram por eles;
//  2) "consulta preparada uma vez" não guarda resultado: cada chamada lê o banco de novo;
//  3) o relatório de depreciação, que passou a ler os lançamentos do mês numa consulta só, devolve para cada bem o
//     mesmo lançamento que a consulta bem a bem devolvia (o válido de maior número; estornado e descartado não contam);
//  4) a planilha do Relatório de atendimento formata as datas com um formatador só, com o mesmo texto de antes;
//  5) "Gerar do Financeiro": a consulta dos recibos parciais procura a baixa pelo índice da cobrança.
// Rodar: node --test test/225-b-desempenho.test.js
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f225b-'));

let db, idx, prep, pat;
const admin = { type: 'user', user: { id: 1, name: 'Adm', role: 'admin', company_id: 1, permissions: '[]' } };
const plano = (sql, ...args) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args).map((r) => r.detail).join(' | ');

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  idx = await import('../src/core/indices-225.js');
  prep = await import('../src/core/preparada.js');
  pat = await import('../src/patrimonio.js');
  (await import('../src/core/migrate.js')).runMigrations();
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (1, 'Adm', 'f225adm', 'x', 'admin', 1)").run();
});

test('a migração 225_indices cria os índices medidos — só acréscimo, e roda de novo sem erro', () => {
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '225_indices'").get(), 'migração registrada');
  assert.ok(idx.INDICES_225.length >= 7);
  for (const [nome, tabela, cols] of idx.INDICES_225) {
    assert.match(nome, /^idx225_/);
    const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?").pluck().get(nome);
    assert.ok(sql, `${nome} existe`);
    assert.ok(sql.includes(`ON ${tabela}${cols}`), `${nome} é o índice declarado`);
    assert.ok(!/UNIQUE/i.test(sql), `${nome} não é restrição: não recusa nenhum dado`);
    db.exec(`CREATE INDEX IF NOT EXISTS ${nome} ON ${tabela}${cols}`); // idempotente
  }
  const fonte = fs.readFileSync(path.join(RAIZ, 'src', 'core', 'indices-225.js'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.ok(!/\b(DROP|DELETE|UPDATE|ALTER|INSERT)\b/i.test(fonte), 'a migração só cria índice');
  assert.match(fs.readFileSync(path.join(RAIZ, 'src', 'lion', 'index.js'), 'utf8'), /import '\.\.\/core\/indices-225\.js';/);
});

test('as consultas medidas entram pelos índices novos', () => {
  assert.match(plano("SELECT 1 FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id WHERE pi.item_id = ? AND p.status IN ('aprovada','pedido_emitido')", 1), /idx225_purchase_items_item/);
  assert.match(plano("SELECT due_date FROM legal_deadlines WHERE case_id = ? AND status = 'aberto' ORDER BY due_date LIMIT 1", 1), /idx225_ld_case/);
  assert.match(plano("SELECT date, time FROM legal_hearings WHERE case_id = ? AND status = 'agendada' ORDER BY date, time LIMIT 1", 1), /idx225_lh_case/);
  assert.match(plano('SELECT * FROM p170_alien_vehicles WHERE contract_id = ? AND removed_at IS NULL ORDER BY id', 1), /idx225_alien_v_contract/);
  assert.match(plano("SELECT COALESCE(SUM(qty_milli), 0) FROM stock_movements WHERE reverses_id = ? AND kind = 'devolucao'", 1), /idx225_stock_mov_reverses/);
  assert.match(plano('SELECT COUNT(*) FROM lv186_supplier_contract_items WHERE contract_id = ? AND active = 1', 1), /idx225_sci_contract/);
});

test('consulta preparada uma vez: a mesma para o mesmo texto, e nunca guarda resultado', () => {
  const sql = 'SELECT COUNT(*) AS n FROM units WHERE company_id = ?';
  assert.equal(prep.preparada(sql), prep.preparada(sql));
  assert.notEqual(prep.preparada(sql), prep.preparada(sql, true), 'a versão "só a primeira coluna" é outra consulta');
  const antes = prep.preparada(sql).get(1).n;
  assert.equal(prep.preparada(sql, true).get(1), antes);
  const t = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Unidade 225-b', 1, ?, ?)").run(t, t);
  assert.equal(prep.preparada(sql).get(1).n, antes + 1, 'lê o banco de novo a cada chamada');
});

test('relatório de depreciação: o lançamento de cada bem é o mesmo que a consulta bem a bem devolve', () => {
  const t = Math.floor(Date.now() / 1000);
  const ent = Number(db.prepare("SELECT id FROM legal_entities WHERE company_id = 1 LIMIT 1").pluck().get()
    || db.prepare("INSERT INTO legal_entities (company_id, cnpj, razao, created_at, updated_at) VALUES (1, '11222333000181', 'Empresa 225', ?, ?)").run(t, t).lastInsertRowid);
  const bem = (n) => Number(db.prepare(`INSERT INTO pat_assets (company_id, number, description, entity_id, acquired_at, acquisition_cents, useful_life_months, residual_cents, depr_start, status, created_at, updated_at)
    VALUES (1, ?, ?, ?, '2026-01-10', 600000, 60, 0, '2026-01', 'em_uso', ?, ?)`).run(9000 + n, `Bem ${n}`, ent, t, t).lastInsertRowid);
  let numero = 9000;
  const lanc = (status, estornado = false) => Number(db.prepare(`INSERT INTO acc_entries (company_id, entity_id, number, date, history, origin, status, reversed_by_entry, created_at, updated_at)
    VALUES (1, ?, ?, '2026-06-30', 'Depreciação', 'depreciacao', ?, ?, ?, ?)`).run(ent, ++numero, status, estornado ? 1 : null, t, t).lastInsertRowid);
  const liga = (asset, entry, period = '2026-06') => db.prepare('INSERT INTO pat_depr_postings (company_id, asset_id, period, amount_cents, acc_entry_id, created_at) VALUES (1, ?, ?, 10000, ?, ?)').run(asset, period, entry, t);
  const [a, b, c, d, e] = [1, 2, 3, 4, 5].map(bem);
  const lA1 = lanc('lancado'); const lA2 = lanc('rascunho'); liga(a, lA1); liga(a, lA2); // dois válidos: vale o de maior número
  const lB1 = lanc('lancado'); const lB2 = lanc('lancado', true); liga(b, lB1); liga(b, lB2); // o segundo foi estornado: vale o primeiro
  liga(c, lanc('descartado')); // só descartado: sem lançamento
  liga(d, lanc('lancado'), '2026-05'); // de outro mês: sem lançamento em junho
  // (e) nunca teve lançamento

  const r = pat.depreciationReport(1, admin, { period: '2026-06' });
  const porBem = new Map(r.rows.map((x) => [x.asset_id, x]));
  const umAUm = db.prepare(`SELECT p.*, e.status AS entry_status, e.number AS entry_number FROM pat_depr_postings p JOIN acc_entries e ON e.id = p.acc_entry_id
    WHERE p.company_id = ? AND p.asset_id = ? AND p.period = ? AND e.status IN ('rascunho','lancado') AND e.reversed_by_entry IS NULL ORDER BY p.id DESC LIMIT 1`);
  for (const id of [a, b, c, d, e]) {
    const linha = porBem.get(id); assert.ok(linha, 'o bem está no relatório do mês');
    const ref = umAUm.get(1, id, '2026-06') || null;
    assert.equal(linha.entry_id, ref?.acc_entry_id || null);
    assert.equal(linha.entry_status, ref?.entry_status || null);
    assert.equal(linha.entry_code, ref ? `LC-${String(ref.entry_number).padStart(6, '0')}` : null);
    assert.equal(linha.amount_cents, 10000);
  }
  assert.equal(porBem.get(a).entry_id, lA2);
  assert.equal(porBem.get(b).entry_id, lB1);
  assert.equal(porBem.get(c).entry_id, null);
  assert.equal(porBem.get(d).entry_id, null);
  assert.equal(r.pending, r.rows.filter((x) => !x.entry_id).length);
  assert.ok(r.pending >= 3);
  // o resumo conta como pendente do mês anterior exatamente os bens sem lançamento válido (mesma regra)
  assert.equal(pat.depreciationReport(1, admin, { period: '2026-05' }).rows.find((x) => x.asset_id === d).entry_status, 'lancado');
});

test('planilha do Relatório de atendimento: um formatador só, com o mesmo texto que toLocaleString dava', () => {
  const fonte = fs.readFileSync(path.join(RAIZ, 'src', 'server.js'), 'utf8');
  const m = fonte.match(/const fmtData225 = new Intl\.DateTimeFormat\('pt-BR', (\{[^}]*\})\);/);
  assert.ok(m, 'o formatador é criado uma vez por planilha');
  const f = new Intl.DateTimeFormat('pt-BR', Function(`return (${m[1]})`)());
  for (let i = 0; i < 5000; i++) {
    const d = new Date(1262304000000 + i * 123456789 + (i % 7) * 3600000); // de 2010 a 2029, horas variadas
    assert.equal(f.format(d), d.toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' }));
  }
});

test('"Gerar do Financeiro": a baixa de cada recibo parcial é procurada pelo índice da cobrança (não pelo de empresa e data)', () => {
  const fonte = fs.readFileSync(path.join(RAIZ, 'src', 'contabilidade.js'), 'utf8');
  const m = fonte.match(/\(SELECT MAX\(m\.date\) FROM fin_movements m WHERE ([^)]*)\) AS baixa/);
  assert.ok(m, 'a consulta dos recibos parciais continua lá');
  assert.equal(m[1], "+m.company_id = f.company_id AND m.fin_entry_id = f.id AND m.kind <> 'estorno' AND m.reversed_at IS NULL", 'mesmas condições; o "+" só escolhe o caminho');
  const sub = (cond) => plano(`SELECT f.id, (SELECT MAX(m.date) FROM fin_movements m WHERE ${cond}) AS baixa FROM fin_entries f WHERE f.company_id = ?`, 1);
  assert.match(sub(m[1]), /idx_fin_mov_entry/);
  // e o resultado é o mesmo com e sem o "+"
  const t = Math.floor(Date.now() / 1000);
  const conta = Number(db.prepare("INSERT INTO fin_accounts (company_id, name, opening_date, created_at, updated_at) VALUES (1, 'Conta 225', '2026-01-01', ?, ?)").run(t, t).lastInsertRowid);
  const cobr = (n) => Number(db.prepare("INSERT INTO fin_entries (company_id, audience, doc, description, amount_cents, status, created_at, updated_at) VALUES (1, 'cliente', '52998224725', ?, 1000, 'pago', ?, ?)").run(`Cobrança ${n}`, t, t).lastInsertRowid);
  const mov = (fe, date, kind = 'entrada', rev = null) => db.prepare('INSERT INTO fin_movements (company_id, account_id, date, kind, amount_cents, description, fin_entry_id, reversed_at, created_at) VALUES (1, ?, ?, ?, 1000, ?, ?, ?, ?)').run(conta, date, kind, 'Baixa', fe, rev, t);
  const f1 = cobr(1), f2 = cobr(2), f3 = cobr(3);
  mov(f1, '2026-03-05'); mov(f1, '2026-03-20'); mov(f2, '2026-04-01', 'entrada', t); mov(f2, '2026-02-10'); mov(f3, '2026-05-05', 'estorno');
  const q = (cond) => db.prepare(`SELECT f.id, (SELECT MAX(m.date) FROM fin_movements m WHERE ${cond}) AS baixa FROM fin_entries f WHERE f.company_id = ? ORDER BY f.id`).all(1);
  const novo = q(m[1]);
  assert.deepEqual(novo, q(m[1].replace('+m.company_id', 'm.company_id')));
  assert.deepEqual(novo.filter((x) => [f1, f2, f3].includes(x.id)).map((x) => x.baixa), ['2026-03-20', '2026-02-10', null]);
});

test('o relatório da medição está em docs/DESEMPENHO-216.md, seção "Frente 225"', { skip: !fs.existsSync(path.join(RAIZ, 'docs', 'DESEMPENHO-216.md')) && 'sem a pasta docs/' }, () => {
  const doc = fs.readFileSync(path.join(RAIZ, 'docs', 'DESEMPENHO-216.md'), 'utf8');
  assert.match(doc, /## Frente 225/);
  for (const [nome] of idx.INDICES_225) assert.ok(doc.includes(nome), `${nome} está no relatório`);
});
