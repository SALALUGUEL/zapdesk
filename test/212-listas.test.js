// Frente 212 — ENSAIO DE CARGA: os defeitos de LISTA GRANDE achados em scripts/ensaio-carga.mjs, com o teste que falhava
// antes. Servidor de verdade; as linhas em volume entram direto no banco (fictícias), o resto é HTTP com cookie.
//  1) Financeiro com mais de 1.000 lançamentos no filtro: a lista diz o TOTAL (a tela avisa "mostrando X de Y"), a
//     procura acha um lançamento que ficou além dos 1.000 (antes: procurava só nos 1.000 primeiros) e o CSV traz todos;
//  2) Caixa › Extrato com mais de 1.000 movimentações: entradas/saídas somam TODAS (antes: só as 1.000 da tela);
//  3) migração 212_indices: as faturas de uma locação são achadas pelo índice (antes: varria todas as faturas da empresa
//     para cada locação da lista "A faturar" — 7,5 s com 20 mil faturas).
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { subir, ok, nowS, isoDay } from './e2e-servidor.js';

let S, adm, semFin;
const hoje = isoDay(nowS());
const banco = (f) => { const d = S.dbx(); try { return f(d); } finally { d.close(); } };
const baixar = async (url, cookie) => { const r = await fetch(S.base + url, { headers: { cookie, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36' } }); return { status: r.status, tipo: r.headers.get('content-type'), texto: await r.text() }; };

before(async () => {
  S = await subir('212-listas');
  S.user('semfin', { perms: ['crm.ver'] });
  adm = await S.login('admin', 'admin123');
  semFin = await S.login('semfin');
});
after(async () => { await S?.stop(); });

test('212: Financeiro com mais de 1.000 lançamentos — total informado, procura em todos e CSV completo', async () => {
  const t = nowS();
  banco((d) => {
    const ins = d.prepare("INSERT INTO fin_entries (company_id, audience, name, doc, description, amount_cents, due_date, status, visible, source, created_at, updated_at) VALUES (1, 'cliente', ?, ?, ?, ?, ?, 'aberto', 1, 'manual', ?, ?)");
    d.transaction(() => {
      for (let i = 0; i < 1005; i++) ins.run(`Cliente Fictício ${i}`, '52998224725', `Locação fictícia ${i}`, 10000, '2026-01-10', t, t);
      // vence por último: fica DEPOIS dos 1.000 primeiros da lista (ordem de vencimento)
      ins.run('Zulmira Antiga do Ensaio', '11144477735', '=Parcela; com "aspas"', 12345, '2027-06-30', t, t);
    })();
  });
  const r = ok(await S.get('/api/financeiro/lancamentos?status=aberto&audience=cliente', adm));
  assert.equal(r.list.length, 1000, 'a tela recebe até 1.000');
  assert.equal(r.total, 1006, 'e fica sabendo quantos são');
  assert.equal(r.limite, 1000);
  assert.ok(!r.list.some((e) => e.name === 'Zulmira Antiga do Ensaio'), 'o lançamento ficou além dos 1.000');
  const achou = ok(await S.get('/api/financeiro/lancamentos?status=aberto&audience=cliente&q=zulmira', adm));
  assert.equal(achou.list.length, 1, 'a procura olha TODOS os lançamentos do filtro');
  assert.equal(achou.total, 1);
  assert.equal(ok(await S.get('/api/financeiro/lancamentos?status=aberto&audience=cliente&q=11144477735', adm)).list.length, 1, 'e acha pelo CPF');
  assert.equal(ok(await S.get('/api/financeiro/lancamentos?status=pago', adm)).total, 0);
  // exportação completa
  const csv = await baixar('/api/financeiro/lancamentos.csv?status=aberto&audience=cliente', adm);
  assert.equal(csv.status, 200);
  assert.match(csv.tipo, /text\/csv/);
  const linhas = csv.texto.trim().split('\r\n');
  assert.equal(linhas.length, 1007, 'cabeçalho + os 1.006 lançamentos');
  assert.match(linhas[0], /Nome;CPF\/CNPJ;Descrição/);
  const z = linhas.find((l) => l.includes('Zulmira Antiga do Ensaio'));
  assert.ok(z.includes('123,45') && z.includes('2027-06-30'), z);
  assert.ok(z.includes('"\'=Parcela; com ""aspas"""'), `fórmula neutralizada e aspas/; protegidos: ${z}`);
  assert.equal((await baixar('/api/financeiro/lancamentos.csv?status=aberto&q=zulmira', adm)).texto.trim().split('\r\n').length, 2, 'o CSV respeita o filtro');
  assert.equal((await baixar('/api/financeiro/lancamentos.csv', semFin)).status, 403, 'sem permissão do Financeiro não exporta');
  assert.equal((await baixar('/api/financeiro/lancamentos.csv', '')).status, 401);
});

test('212: Caixa › Extrato com mais de 1.000 movimentações — entradas e saídas somam todas', async () => {
  const conta = ok(await S.post('/api/caixa/contas', { name: 'Banco 212', type: 'conta_corrente', opening_balance: '0,00', opening_date: '2026-01-01' }, adm), 200, 'conta').id;
  const t = nowS();
  banco((d) => {
    const ins = d.prepare("INSERT INTO fin_movements (company_id, account_id, date, amount_cents, description, kind, reconciled, created_at) VALUES (1, ?, ?, ?, ?, 'manual', 0, ?)");
    d.transaction(() => {
      for (let i = 0; i < 1002; i++) ins.run(conta, '2026-03-10', 1000, `Entrada fictícia ${i}`, t);
      ins.run(conta, '2026-01-05', -70000, 'Saída antiga fictícia', t); // a mais antiga: fora das 1.000 da tela
    })();
  });
  const r = ok(await S.get(`/api/caixa/movimentacoes?account_id=${conta}`, adm));
  assert.equal(r.list.length, 1000);
  assert.equal(r.total, 1003);
  assert.equal(r.entradas_cents, 1002 * 1000, 'entradas de TODAS as movimentações do filtro');
  assert.equal(r.saidas_cents, 70000, 'a saída antiga entra no total mesmo fora da tela');
  const mes = ok(await S.get(`/api/caixa/movimentacoes?account_id=${conta}&from=2026-01-01&to=2026-01-31`, adm));
  assert.deepEqual([mes.list.length, mes.total, mes.entradas_cents, mes.saidas_cents], [1, 1, 0, 70000]);
  assert.equal(hoje.length, 10);
});

test('212: índices do ensaio de carga (migração 212_indices) — faturas da locação pelo índice, sem varrer a empresa', async () => {
  banco((d) => {
    const nomes = d.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx212_%'").pluck().all();
    for (const n of ['idx212_invoices_resv', 'idx212_invoices_contract', 'idx212_invoices_contract_number', 'idx212_invoices_fin', 'idx212_invoices_issue', 'idx212_contracts_created', 'idx212_contracts_customer', 'idx212_fleet_use_resv_ret'])
      assert.ok(nomes.includes(n), `índice ${n} criado`);
    const plano = (sql, ...a) => d.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...a).map((x) => x.detail).join(' | ');
    // a consulta de racComposition (src/faturamento-completo.js): faturas anteriores da mesma locação/contrato
    const p1 = plano(`SELECT i.id FROM (SELECT id FROM invoices WHERE reservation_id = ? UNION SELECT id FROM invoices WHERE contract_id = ? UNION SELECT id FROM invoices WHERE contract_number = ?) s
      CROSS JOIN invoices i ON i.id = s.id LEFT JOIN invoice_ext x ON x.invoice_id = i.id WHERE i.company_id = ? AND i.status <> 'cancelada' ORDER BY i.id`, 1, 1, 'CT-1', 1);
    for (const n of ['idx212_invoices_resv', 'idx212_invoices_contract', 'idx212_invoices_contract_number']) assert.ok(p1.includes(n), `usa ${n}: ${p1}`);
    assert.match(p1, /SEARCH i USING INTEGER PRIMARY KEY/, `lê só as faturas achadas, sem varrer as da empresa: ${p1}`);
    assert.ok(fs.readFileSync(new URL('../src/faturamento-completo.js', import.meta.url), 'utf8').includes('CROSS JOIN invoices i ON i.id = s.id'), 'racComposition usa a consulta conferida aqui');
    // Reservas › Lista/Mapa (174): a última devolução de cada reserva sai do índice, sem percorrer as saídas da empresa
    const p4 = plano("SELECT MAX(fu.returned_at) FROM fleet_uses fu WHERE fu.company_id = ? AND fu.reservation_id = ? AND fu.kind IN ('locacao','substituto')", 1, 1);
    assert.match(p4, /idx212_fleet_use_resv_ret|idx_fleet_use_resv\b/, p4);
    assert.doesNotMatch(p4, /idx_fleet_use_open/, p4);
    const p2 = plano("SELECT id, number FROM invoices WHERE company_id = ? AND fin_entry_id = ? AND status <> 'cancelada'", 1, 1);
    assert.match(p2, /idx212_invoices_fin/, p2);
    const p3 = plano('SELECT k.id FROM contracts k WHERE k.company_id = ? ORDER BY k.created_at DESC LIMIT 300', 1);
    assert.match(p3, /idx212_contracts_created/, p3);
    assert.doesNotMatch(p3, /TEMP B-TREE/, `sem ordenar a tabela inteira: ${p3}`);
  });
  // e a consulta de verdade continua respondendo (lista vazia nesta base)
  assert.deepEqual(ok(await S.get('/api/faturamento/a-faturar?origem=rac', adm)).list, []);
});

test('212: exportação da auditoria com mais de 10.000 registros avisa que foi limitada (antes cortava calada)', async () => {
  const t = nowS();
  banco((d) => { const ins = d.prepare("INSERT INTO audit_log (company_id, actor_type, actor_id, action, entity, entity_id, detail, at) VALUES (1, 'system', NULL, 'ensaio.carga', 'ensaio', ?, NULL, ?)"); d.transaction(() => { for (let i = 0; i < 10050; i++) ins.run(String(i), t - i); })(); });
  const csv = await baixar('/api/seguranca/auditoria/exportar', adm);
  assert.equal(csv.status, 200);
  const linhas = csv.texto.trim().split(/\r?\n/);
  assert.equal(linhas.length, 1 + 10000 + 1, 'cabeçalho + 10.000 registros + o aviso');
  assert.match(linhas.at(-1), /ATENÇÃO/);
  assert.match(linhas.at(-1), /10\.000 registros mais recentes dos 10\.\d{3} deste filtro/);
  // filtro pequeno: sem aviso
  const pouco = await baixar('/api/seguranca/auditoria/exportar?entidade=ensaio&entidade_id=7', adm);
  assert.equal(pouco.texto.trim().split(/\r?\n/).length, 2);
  assert.doesNotMatch(pouco.texto, /ATENÇÃO/);
});
