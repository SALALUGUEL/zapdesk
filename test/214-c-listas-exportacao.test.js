// Frente 214 — P-209e: lista de clientes de 200 em 200 e exportação COMPLETA (CSV e Excel); Financeiro avisa quando corta
// a lista e exporta tudo; os leitores de CSV (RH, combustível, contabilidade, orçamento, Fleet) escolhem o separador pelo
// arquivo, como o da migração. Sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-214c-'));
let db, crm, exp, fin, finExp, xlsx, sep, contab, rh, comb;
const U = (id, role, permissions = [], cid = 1) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id: cid, permissions: JSON.stringify(permissions) } });
const admin = U(1, 'admin');
const t0 = 1_780_000_000;
const negado = (fn) => assert.throws(fn, (e) => e.name === 'PermissionError' || e.status === 403);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  crm = await import('../src/crm/customers.js');
  exp = await import('../src/crm/exportar-214.js');
  fin = await import('../src/financeiro.js');
  finExp = await import('../src/financeiro-exportar-214.js');
  xlsx = await import('../src/core/xlsx.js');
  sep = await import('../src/core/csv-separador.js');
  contab = await import('../src/contabilidade.js');
  rh = await import('../src/rh.js');
  comb = await import('../src/frota/combustivel.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra Locadora', 'outra-214c', ?)").run(t0);
  for (const id of [1, 2, 3, 4]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, 1)").run(id, `U${id}`, `u214c${id}`, id === 1 ? 'admin' : 'agent');
  const cli = db.prepare('INSERT INTO customers (company_id, type, name, doc, phone, email, stage, city, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  db.transaction(() => {
    for (let i = 1; i <= 450; i++) cli.run(1, i % 5 === 0 ? 'pj' : 'pf', `Cliente Fictício ${String(i).padStart(3, '0')}`, String(10000000000 + i), `6599990${String(i).padStart(4, '0')}`, `c${i}@exemplo.example`, i % 3 === 0 ? 'lead' : 'cliente', 'Cuiabá', 'MT', t0, t0 + i);
    cli.run(1, 'pf', '=SOMA(A1:A9)', '10000009999', null, null, 'cliente', null, null, t0, t0); // nome que parece fórmula
    for (let i = 1; i <= 3; i++) cli.run(2, 'pf', `De Outra Empresa ${i}`, String(20000000000 + i), null, null, 'cliente', null, null, t0, t0);
    const lanc = db.prepare("INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, created_at, updated_at) VALUES (?, 'cliente', ?, ?, ?, ?, ?, 'aberto', ?, ?)");
    for (let i = 1; i <= 1205; i++) lanc.run(1, '11222333000181', i === 1205 ? 'Zulmira Última da Lista' : 'Cliente Fictício', `Locação ${i}`, 10000 + i, `2031-${String(1 + (i % 12)).padStart(2, '0')}-10`, t0, t0);
    lanc.run(2, '11222333000181', 'De Outra Empresa', 'Locação', 5000, '2031-01-10', t0, t0);
  })();
});
after(() => { try { db.close(); } catch { /* já fechado */ } fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

test('P-209e clientes: a lista vem de 200 em 200 (offset), sem repetir nem pular, e o total é o do filtro', () => {
  const total = crm.countCustomers(1, {});
  assert.equal(total, 451);
  const vistos = new Set();
  for (let off = 0; off < total; off += 200) {
    const pag = crm.listCustomers(1, { offset: off });
    assert.ok(pag.length <= 200);
    for (const c of pag) { assert.ok(!vistos.has(c.id), 'sem repetição entre páginas'); vistos.add(c.id); }
  }
  assert.equal(vistos.size, 451);
  assert.equal(crm.listCustomers(1, { offset: 400 }).length, 51);
  assert.equal(crm.listCustomers(1, { offset: 'x' }).length, 200, 'offset inválido = começo');
  assert.equal(crm.listCustomers(1, { stage: 'lead', offset: 0 }).length, 150);
});

test('P-209e clientes: exportação completa em CSV — todos os do filtro (não só 200), separador ;, sem fórmula executável', () => {
  const x = exp.exportarClientes(1, admin, {}, 'csv');
  assert.equal(x.linhas, 451);
  assert.match(x.filename, /^clientes-\d{4}-\d{2}-\d{2}\.csv$/);
  assert.ok(x.content.startsWith('\uFEFF'), 'marca de acentuação para o Excel');
  const linhas = x.content.trim().split('\r\n');
  assert.equal(linhas.length, 452);
  assert.equal(linhas[0].replace('\uFEFF', ''), 'Nº;Tipo;Nome;Nome fantasia;CPF/CNPJ;WhatsApp;E-mail;Cidade;UF;Situação;Cadastrado em;Atualizado em;Anonimizado');
  assert.ok(linhas.some((l) => l.includes("'=SOMA(A1:A9)")), 'nome que começa com = sai como texto');
  assert.ok(!x.content.includes('De Outra Empresa'), 'outra empresa não entra');
  assert.match(x.content, /100\.000\.000-01/, 'CPF com pontuação');
  // filtros da tela valem na exportação
  assert.equal(exp.exportarClientes(1, admin, { stage: 'lead' }, 'csv').linhas, 150);
  assert.equal(exp.exportarClientes(1, admin, { type: 'pj' }, 'csv').linhas, 90);
  assert.equal(exp.exportarClientes(1, admin, { q: 'ficticio 007' }, 'csv').linhas, 1);
  assert.equal(exp.exportarClientes(2, U(9, 'admin', [], 2), {}, 'csv').linhas, 3);
});

test('P-209e clientes: exportação completa em Excel abre como planilha com todas as linhas', () => {
  const x = exp.exportarClientes(1, admin, {}, 'xlsx');
  assert.match(x.filename, /\.xlsx$/);
  const rows = xlsx.readXlsx(x.content);
  assert.equal(rows.length, 452);
  assert.equal(rows[0][2], 'Nome');
  assert.ok(rows.some((r) => r[2] === "'=SOMA(A1:A9)"));
});

test('P-209e clientes: só pessoa com "CRM: ver" e "Relatórios: ver"; Lion não exporta; carteira respeitada; auditoria sem dado pessoal', () => {
  negado(() => exp.exportarClientes(1, U(2, 'agent', []), {}, 'csv')); // atendente comum vê o CRM, mas não tem "Relatórios"
  negado(() => exp.exportarClientes(1, U(2, 'agent', ['crm.ver']), {}, 'csv'));
  negado(() => exp.exportarClientes(1, U(2, 'agent', ['relatorios.ver', '-crm.ver']), {}, 'csv')); // tem "Relatórios", mas o CRM foi tirado
  negado(() => exp.exportarClientes(1, { type: 'lion', id: 'lion' }, {}, 'csv'));
  negado(() => exp.exportarClientes(1, { type: 'system', id: 'rotina' }, {}, 'csv'));
  const pode = U(3, 'agent', ['crm.ver', 'relatorios.ver']);
  db.prepare('UPDATE customers SET owner_id = 4 WHERE company_id = 1 AND id IN (SELECT id FROM customers WHERE company_id = 1 ORDER BY id LIMIT 100)').run();
  assert.equal(exp.exportarClientes(1, pode, { carteira: 3 }, 'csv').linhas, 351, 'restrito à carteira: sem os 100 clientes de outra pessoa');
  db.prepare('UPDATE customers SET owner_id = NULL WHERE company_id = 1').run();
  const antes = db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'crm.clientes_exportados'").pluck().get();
  exp.exportarClientes(1, pode, { q: 'Cliente Fictício 010', stage: 'cliente' }, 'xlsx');
  const reg = db.prepare("SELECT * FROM audit_log WHERE action = 'crm.clientes_exportados' ORDER BY id DESC LIMIT 1").get();
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'crm.clientes_exportados'").pluck().get(), antes + 1);
  assert.equal(reg.actor_id, '3');
  const d = JSON.parse(reg.detail);
  assert.deepEqual(d, { formato: 'xlsx', linhas: 1, situacao: 'cliente', tipo: 'todos', com_busca: true, so_carteira: false });
  assert.ok(!reg.detail.includes('Fictício'), 'o texto procurado não vai para a auditoria');
});

test('P-209e Financeiro: a lista diz o total e que foi cortada; a busca acha título além do milésimo; a exportação leva todos', () => {
  const r = fin.listEntriesInfo(1, { status: 'aberto' });
  assert.equal(r.total, 1205);
  assert.equal(r.list.length, 1000);
  assert.equal(r.cortada, true);
  assert.equal(r.limite, 1000);
  assert.deepEqual(r.list.map((e) => e.id), fin.listEntries(1, { status: 'aberto' }).map((e) => e.id), 'os 1.000 da tela são os mesmos de antes');
  // o título de nome único está fora dos 1.000 da tela…
  const busca = fin.listEntriesInfo(1, { status: 'aberto', q: 'zulmira' });
  assert.equal(busca.total, 1); assert.equal(busca.cortada, false);
  assert.equal(busca.list[0].name, 'Zulmira Última da Lista', '…e a busca o encontra');
  const pouco = fin.listEntriesInfo(1, { status: 'pago' });
  assert.equal(pouco.total, 0); assert.equal(pouco.cortada, false);
  const x = finExp.exportarLancamentos(1, admin, { status: 'aberto' }, 'csv');
  assert.equal(x.linhas, 1205);
  assert.equal(x.content.trim().split('\r\n').length, 1206);
  assert.match(x.content, /Zulmira Última da Lista/);
  assert.match(x.content.split('\r\n')[0], /Nº;Tipo;Nome;CPF\/CNPJ;Descrição;Referência;Placa;Valor \(R\$\);Saldo em aberto \(R\$\);Vencimento;Situação/);
  assert.ok(!x.content.includes('De Outra Empresa'));
  const xl = xlsx.readXlsx(finExp.exportarLancamentos(1, admin, { status: 'aberto' }, 'xlsx').content);
  assert.equal(xl.length, 1206);
  assert.ok(Number(xl[1][7]) > 100 && !String(xl[1][7]).includes(','), 'valor é número na planilha (sem vírgula de texto)');
});

test('P-209e Financeiro: exportar exige "Financeiro: ver" e ser pessoa; não muda nenhum lançamento; fica na auditoria', () => {
  negado(() => finExp.exportarLancamentos(1, U(2, 'agent', []), {}, 'csv'));
  negado(() => finExp.exportarLancamentos(1, { type: 'lion', id: 'lion' }, {}, 'csv'));
  const foto = () => JSON.stringify(db.prepare('SELECT COUNT(*) AS n, SUM(amount_cents) AS s, MAX(updated_at) AS u FROM fin_entries').get());
  const antes = foto();
  const x = finExp.exportarLancamentos(1, U(3, 'agent', ['financeiro.ver']), { status: '', audience: 'cliente' }, 'csv');
  assert.equal(x.linhas, 1205);
  assert.equal(foto(), antes);
  const reg = db.prepare("SELECT detail FROM audit_log WHERE action = 'financeiro.lancamentos_exportados' ORDER BY id DESC LIMIT 1").get();
  assert.deepEqual(JSON.parse(reg.detail), { formato: 'csv', linhas: 1205, situacao: 'todas', tipo: 'cliente', com_busca: false });
});

test('P-209e CSV: o separador sai do arquivo (linha de título com vírgula não engana) nos leitores de contabilidade, RH e combustível', () => {
  const comTitulo = 'Relatório de exemplo, emitido em 01/12/2026\ncodigo;nome;valor\n1;Combustível, etanol;10,50\n2;Pedágio;3,00\n';
  assert.equal(sep.separadorCsv(comTitulo), ';');
  assert.equal(sep.separadorCsv('a,b,c\n1,2,3\n'), ',');
  assert.equal(sep.separadorCsv('a\tb\n1\t2\n'), '\t');
  assert.equal(sep.separadorCsv('a\tb\n1\t2\n', [';', ',']), ';', 'leitor que não aceita tab cai no padrão');
  assert.equal(sep.separadorCsv('uma coluna só\nlinha\n'), ';');
  for (const [nome, ler] of [['contabilidade', contab.parseCsv], ['RH', rh.parseCsv], ['combustível', comb.parseCsv]]) {
    const rows = ler(comTitulo).filter((r) => r.some((c) => String(c).trim()));
    assert.deepEqual(rows[1], ['codigo', 'nome', 'valor'], `${nome}: títulos em 3 colunas`);
    assert.deepEqual(rows[2], ['1', 'Combustível, etanol', '10,50'], `${nome}: a vírgula do texto e do valor não separa`);
    assert.deepEqual(ler('a,b\n1,2\n').filter((r) => r.length > 1)[1], ['1', '2'], `${nome}: arquivo com vírgula continua lido`);
  }
});

test('P-209e CSV: orçamento e Fleet usam o mesmo critério (um separador por arquivo); telas com "carregar mais", aviso de corte e exportação', () => {
  for (const arq of ['src/orcamento.js', 'src/fleet-master/store.js', 'src/contabilidade.js', 'src/rh.js', 'src/frota/combustivel.js', 'src/caixa.js']) {
    const s = fs.readFileSync(path.resolve(arq), 'utf8');
    assert.match(s, /from '\.\.?\/core\/csv-separador\.js'/, `${arq} usa o separador comum`);
    assert.match(s, /separadorCsv\(/, arq);
    assert.doesNotMatch(s, /first\.match\(\/;\/g\)/, `${arq} não olha mais só a primeira linha`);
  }
  assert.doesNotMatch(fs.readFileSync(path.resolve('src/fleet-master/store.js'), 'utf8'), /ch === ';' \|\| ch === ','/, 'Fleet: ; e , não separam ao mesmo tempo');
  const app = fs.readFileSync(path.resolve('public/app.js'), 'utf8');
  assert.match(app, /data-crm-mais/); assert.match(app, /data-crm-exp="xlsx"/); assert.match(app, /clientes-exportar/);
  assert.match(app, /Lista cortada/); assert.match(app, /lancamentos-exportar/);
});
