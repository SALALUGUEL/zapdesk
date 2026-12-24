// Frente 215 — P-212c: as listas com TETO que não avisavam (Faturas 500, Pedidos de reserva 500, Multas 500, Ordens de
// serviço 500, Inadimplentes 500, Contratos 300, Relatório de atendimento 2.000, Rateio 1.000). Para cada uma:
//   - a resposta diz quantos registros o filtro tem (total / limite / cortada), sem mudar o que já vinha em `list`;
//   - a procura olha TODOS os registros (acha o que ficou além do teto);
//   - defeitos que falhavam antes: a planilha de Faturas e a do Relatório paravam no teto; a procura do Relatório olhava só
//     os 2.000 da tela; o filtro "Rateadas" do Rateio olhava só as 1.000 movimentações mais recentes.
// Servidor de verdade (127.0.0.1), HTTP com cookie; as linhas em volume entram direto no banco (fictícias). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { subir, ok, nowS, isoDay, DAY } from './e2e-servidor.js';
// 221: lista-teto.js abre o banco ao ser importado; importado aqui em cima (antes de subir() apontar o DATA_DIR para a pasta
// temporária) ele criava a pasta data/ na raiz do repositório. Passa a ser importado dentro do before, depois de subir().
let comTotal, soTotal;

let S, adm, semNada;
const hoje = isoDay(nowS());
const dia = (n) => isoDay(nowS() + n * DAY);
const banco = (f) => { const d = S.dbx(); try { return f(d); } finally { d.close(); } };
const baixar = async (url, cookie) => { const r = await fetch(S.base + url, { headers: { cookie, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36' } }); return { status: r.status, texto: await r.text() }; };
const corte = (r) => [r.list.length, r.total, r.limite, r.cortada];

before(async () => {
  S = await subir('215-a');
  ({ comTotal, soTotal } = await import('../src/core/lista-teto.js'));
  S.user('semnada', { perms: ['crm.ver'] });
  S.empresa(2, 'Outra Locadora 215');
  adm = await S.login('admin', 'admin123');
  semNada = await S.login('semnada');
});
after(async () => { await S?.stop(); });

test('215: comTotal — não cortou, cortou, e pessoa restrita às suas unidades (não informa o total do banco)', () => {
  let contou = 0; const contar = () => { contou++; return 1234; };
  assert.deepEqual(comTotal({ brutas: [1, 2, 3], teto: 500, contar }), { list: [1, 2, 3], total: 3, limite: 500, cortada: false });
  assert.equal(contou, 0, 'lista abaixo do teto: nem conta no banco');
  const cheia = Array.from({ length: 500 }, (_, i) => i);
  assert.deepEqual(soTotal(comTotal({ brutas: cheia, teto: 500, contar })), { total: 1234, limite: 500, cortada: true });
  assert.deepEqual(soTotal(comTotal({ brutas: cheia, teto: 500, contar: () => 500 })), { total: 500, limite: 500, cortada: false }, 'exatamente o teto: nada foi cortado');
  const restrita = comTotal({ brutas: 500, visiveis: [1, 2], teto: 500, contar, restrito: true });
  assert.deepEqual(restrita, { list: [1, 2], total: null, limite: 500, cortada: true }, 'restrito: avisa que cortou, sem o total das outras unidades');
  assert.deepEqual(comTotal({ brutas: 3, visiveis: [1], teto: 500, contar, restrito: true }), { list: [1], total: 1, limite: 500, cortada: false });
});

test('215: Faturas — total do filtro, procura em todas e planilha completa (antes: parava em 500)', async () => {
  const t = nowS();
  banco((d) => {
    let ent = d.prepare('SELECT id FROM legal_entities WHERE company_id = 1 ORDER BY id LIMIT 1').pluck().get();
    if (!ent) ent = d.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, created_at, updated_at) VALUES (1, 'Locadora Exemplo Ltda', '11222333000181', ?, ?)").run(t, t).lastInsertRowid;
    const ent2 = d.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, created_at, updated_at) VALUES (2, 'Outra Ltda', '11444777000161', ?, ?)").run(t, t).lastInsertRowid;
    const ins = d.prepare("INSERT INTO invoices (company_id, entity_id, number, customer_name, customer_doc, issue_date, due_date, subtotal_cents, total_cents, data_json, html, sha256, created_at, updated_at) VALUES (?, ?, ?, ?, '52998224725', ?, ?, 10000, 10000, '{}', '<p>x</p>', 'x', ?, ?)");
    d.transaction(() => {
      for (let i = 1; i <= 502; i++) ins.run(1, ent, 1000 + i, `Cliente Fictício ${i}`, '2026-06-10', '2026-07-10', t, t);
      ins.run(1, ent, 1, 'Zulmira Antiga do Ensaio', '2020-01-05', '2020-02-05', t, t); // a mais antiga: fica além das 500
      for (let i = 1; i <= 7; i++) ins.run(2, ent2, i, `De outra empresa ${i}`, '2026-06-10', '2026-07-10', t, t);
    })();
  });
  const r = ok(await S.get('/api/faturamento/faturas', adm));
  assert.deepEqual(corte(r), [500, 503, 500, true], 'a tela recebe 500 e fica sabendo que são 503 (a outra empresa não entra)');
  assert.ok(!r.list.some((x) => x.customer_name.startsWith('Zulmira')));
  const z = ok(await S.get('/api/faturamento/faturas?q=zulmira', adm));
  assert.deepEqual(corte(z), [1, 1, 500, false], 'a procura olha todas as faturas');
  assert.deepEqual(corte(ok(await S.get('/api/faturamento/faturas?from=2020-01-01&to=2020-12-31', adm))), [1, 1, 500, false]);
  const csv = await baixar('/api/faturamento/exportar.csv', adm);
  assert.equal(csv.status, 200);
  assert.equal(csv.texto.trim().split('\n').length, 504, 'cabeçalho + as 503 faturas (antes: 500, sem aviso)');
  assert.ok(csv.texto.includes('Zulmira Antiga do Ensaio'));
  assert.equal((await S.get('/api/faturamento/faturas', semNada)).status, 403);
});

test('215: Pedidos de reserva e Contratos — total do filtro e procura em todos', async () => {
  const t = nowS();
  banco((d) => {
    const ins = d.prepare("INSERT INTO reservation_requests (company_id, code, status, customer_name, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at) VALUES (?, ?, 'cancelada', ?, '{}', '{}', 'h', 30000, 'user', ?, ?)");
    const insK = d.prepare("INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, template_version, data_json, html, sha256, total_cents, created_by, created_at, updated_at) VALUES (?, ?, ?, 1, 'h', 1, '{}', '<p>x</p>', 'x', 30000, 1, ?, ?)");
    d.transaction(() => {
      for (let i = 1; i <= 502; i++) {
        const id = ins.run(1, `T215-${i}`, `Locatário Fictício ${i}`, t - i, t - i).lastInsertRowid;
        if (i <= 301) insK.run(1, `K215-${i}`, id, t - i, t - i);
      }
      const velho = ins.run(1, 'T215-VELHO', 'Zulmira Antiga do Ensaio', t - 900000, t - 900000).lastInsertRowid; // atualizado há mais tempo: além dos 500
      insK.run(1, 'K215-VELHO', velho, t - 900000, t - 900000);
      const fora = ins.run(2, 'T215-FORA', 'De outra empresa', t, t).lastInsertRowid;
      insK.run(2, 'K215-FORA', fora, t, t);
    })();
  });
  const p = ok(await S.get('/api/lion/reservations?status=cancelada', adm));
  assert.deepEqual(corte(p), [500, 503, 500, true]);
  assert.ok(p.statuses, 'o resto da resposta continua igual');
  assert.ok(!p.list.some((x) => x.code === 'T215-VELHO'));
  assert.deepEqual(corte(ok(await S.get('/api/lion/reservations?q=zulmira', adm))), [1, 1, 500, false], 'a procura olha todos os pedidos');
  assert.deepEqual(corte(ok(await S.get('/api/lion/reservations?q=T215-VELHO', adm))), [1, 1, 500, false]);

  const k = ok(await S.get('/api/contracts', adm));
  assert.deepEqual(corte(k), [300, 302, 300, true]);
  assert.ok(!k.list.some((x) => x.number === 'K215-VELHO'));
  assert.deepEqual(corte(ok(await S.get('/api/contracts?q=zulmira', adm))), [1, 1, 300, false], 'a procura olha todos os contratos');
  assert.deepEqual(corte(ok(await S.get('/api/contracts?q=K215-VELHO', adm))), [1, 1, 300, false]);
});

test('215: Multas — total do filtro, procura em todas e o filtro "prazo em alerta" contado no banco', async () => {
  const t = nowS();
  banco((d) => {
    const ins = d.prepare("INSERT INTO fleet_fines (company_id, plate, ait, infraction_date, indication_due, status, customer_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    d.transaction(() => {
      for (let i = 1; i <= 502; i++) ins.run(1, 'ABC1D23', `AIT215${i}`, '2026-05-10', null, 'encerrada', `Condutor Fictício ${i}`, t, t);
      ins.run(1, 'ZUL9Z99', 'AIT215VELHA', '2019-03-01', null, 'encerrada', 'Zulmira Antiga do Ensaio', t, t); // infração mais antiga: além das 500
      for (let i = 1; i <= 3; i++) ins.run(1, 'ALE1R23', `AIT215ALERTA${i}`, hoje, dia(2), 'recebida', 'Com prazo perto', t, t);
      ins.run(1, 'LON1G23', 'AIT215LONGE', hoje, dia(30), 'recebida', 'Com prazo longe', t, t);
      ins.run(2, 'FOR4A99', 'AIT215FORA', hoje, dia(2), 'recebida', 'De outra empresa', t, t);
      ins.run(1, 'ACE1N70', 'AIT215ACENTO', '2019-03-02', null, 'encerrada', 'João Conceição', t, t);
    })();
  });
  const r = ok(await S.get('/api/frota/multas', adm));
  assert.deepEqual(corte(r), [500, 508, 500, true]);
  assert.ok(r.summary && r.status, 'o resto da resposta continua igual');
  assert.ok(!r.list.some((x) => x.ait === 'AIT215VELHA'));
  assert.deepEqual(corte(ok(await S.get('/api/frota/multas?q=zulmira', adm))), [1, 1, 500, false], 'a procura olha todas as multas');
  assert.deepEqual(corte(ok(await S.get('/api/frota/multas?q=ZUL9Z99', adm))), [1, 1, 500, false]);
  assert.deepEqual(corte(ok(await S.get(`/api/frota/multas?q=${encodeURIComponent('joão')}`, adm))), [1, 1, 500, false], 'nome com acento é achado (antes: a procura por "joão" não achava o João)');
  assert.deepEqual(corte(ok(await S.get(`/api/frota/multas?q=${encodeURIComponent('conceição')}`, adm))), [1, 1, 500, false]);
  const al = ok(await S.get('/api/frota/multas?alert=sim', adm));
  assert.deepEqual(corte(al), [3, 3, 500, false], 'só as 3 com prazo em até 7 dias');
  assert.ok(al.list.every((x) => x.alert));
});

test('215: Ordens de serviço — total do filtro e procura em todas', async () => {
  const carro = ok(await S.post('/api/frota/veiculos', { plate: 'QBE1A23', brand: 'Fiat', model: 'Mobi', km: 10000, category: 'Popular', year: 2025 }, adm)).id;
  const t = nowS();
  banco((d) => {
    const ins = d.prepare("INSERT INTO fleet_work_orders (company_id, number, vehicle_id, plate, kind, problem, status, opened_date, created_by, created_at, updated_at) VALUES (1, ?, ?, 'QBE1A23', 'corretiva', ?, 'cancelada', ?, 1, ?, ?)");
    d.transaction(() => {
      for (let i = 1; i <= 502; i++) ins.run(1000 + i, carro, `Problema fictício ${i}`, hoje, t, t);
      ins.run(1, carro, 'Barulho da Zulmira antiga', '2020-01-05', t, t); // número mais baixo: além das 500
    })();
  });
  const r = ok(await S.get('/api/manutencao/os?status=cancelada', adm));
  assert.deepEqual(corte(r), [500, 503, 500, true]);
  assert.ok(!r.list.some((x) => x.number === 1));
  assert.deepEqual(corte(ok(await S.get('/api/manutencao/os?status=&q=zulmira', adm))), [1, 1, 500, false], 'a procura olha todas as OS');
  assert.deepEqual(corte(ok(await S.get('/api/manutencao/os', adm))), [0, 0, 500, false], 'abertas: nenhuma');
  assert.equal((await S.get('/api/manutencao/os', semNada)).status, 403);
});

test('215: Inadimplentes — total informado quando passam de 500', async () => {
  const t = nowS();
  banco((d) => {
    const ins = d.prepare("INSERT INTO fin_entries (company_id, audience, name, doc, description, amount_cents, due_date, status, visible, source, created_at, updated_at) VALUES (?, 'cliente', ?, ?, 'Locação fictícia', 10000, ?, 'aberto', 1, 'manual', ?, ?)");
    d.transaction(() => {
      for (let i = 1; i <= 504; i++) ins.run(1, `Devedor Fictício ${i}`, String(10000000000 + i), dia(-40), t, t);
      ins.run(2, 'Devedor de outra empresa', '10000009999', dia(-40), t, t);
    })();
  });
  const r = ok(await S.get('/api/faturamento/inadimplentes', adm));
  assert.deepEqual(corte(r), [500, 504, 500, true]);
  assert.ok(r.list[0].doc && 'blocked' in r.list[0], 'cada linha continua com a situação do cliente');
});

test('215: Relatório de atendimento — total do período, procura em todos e planilha completa (antes: 2.000)', async () => {
  const t = nowS();
  banco((d) => {
    const cols = d.prepare('PRAGMA table_info(chats)').all().map((c) => c.name);
    assert.ok(cols.includes('name') && cols.includes('phone'), `colunas de chats: ${cols.join(',')}`);
    d.prepare("INSERT INTO chats (id, name, phone) VALUES ('c215-comum', 'Cliente Comum', '5565900000001')").run();
    d.prepare("INSERT INTO chats (id, name, phone) VALUES ('c215-velho', 'Zulmira Antiga do Ensaio', '5565911112222')").run();
    const ins = d.prepare('INSERT INTO tickets (chat_id, opened_at, closed_at) VALUES (?, ?, ?)');
    d.transaction(() => {
      for (let i = 1; i <= 2002; i++) ins.run('c215-comum', t - i * 60, t - i * 60 + 30);
      ins.run('c215-velho', t - 20 * DAY, t - 20 * DAY + 30); // o mais antigo do período: além dos 2.000
    })();
  });
  const r = ok(await S.get('/api/reports?days=30', adm));
  assert.deepEqual([r.lista.length, r.lista_total, r.lista_limite, r.lista_cortada], [2000, 2003, 2000, true]);
  assert.ok(!r.lista.some((x) => x.cliente.startsWith('Zulmira')));
  assert.ok(r.totals && r.porAtendente && r.agora, 'o resto do relatório continua igual');
  const z = ok(await S.get('/api/reports?days=30&q=ZULMIRA', adm));
  assert.deepEqual([z.lista.length, z.lista_total, z.lista_cortada], [1, 1, false], 'a procura olha todos os atendimentos do período (antes: só os 2.000 da tela)');
  assert.equal(z.totals.abertos, r.totals.abertos, 'a procura só filtra a lista; os totais do período não mudam');
  assert.deepEqual([ok(await S.get('/api/reports?days=30&q=11112222', adm)).lista.length], [1], 'e acha pelo telefone');
  const csv = await baixar('/api/reports.csv?days=30', adm);
  assert.equal(csv.status, 200);
  assert.equal(csv.texto.trim().split('\r\n').length, 2004, 'cabeçalho + os 2.003 atendimentos (antes: 2.000, sem aviso)');
  assert.equal((await S.get('/api/reports', semNada)).status, 403);
});

test('215: Rateio — total do filtro; "Rateadas" e "Sem rateio" olham todas as movimentações do período (antes: só as 1.000 mais recentes)', async () => {
  const conta = ok(await S.post('/api/caixa/contas', { name: 'Banco 215', type: 'conta_corrente', opening_balance: '0,00', opening_date: '2026-01-01' }, adm), 200, 'conta').id;
  const t = nowS();
  const de = dia(-50);
  let velha;
  banco((d) => {
    const ins = d.prepare("INSERT INTO fin_movements (company_id, account_id, date, amount_cents, description, kind, reconciled, created_at) VALUES (1, ?, ?, ?, ?, 'manual', 0, ?)");
    d.transaction(() => {
      for (let i = 0; i < 1002; i++) ins.run(conta, dia(-2), -1000, `Saída fictícia ${i}`, t);
      velha = ins.run(conta, dia(-45), -70000, 'Conta de luz antiga da Zulmira', t).lastInsertRowid; // a mais antiga do período: além das 1.000
      d.prepare("INSERT INTO fin_movement_splits (company_id, movement_id, n, cost_center, amount_cents, created_at) VALUES (1, ?, 1, 'ADM', -40000, ?)").run(velha, t);
      d.prepare("INSERT INTO fin_movement_splits (company_id, movement_id, n, cost_center, amount_cents, created_at) VALUES (1, ?, 2, 'OPER', -30000, ?)").run(velha, t);
    })();
  });
  const q = `from=${de}&to=${hoje}&account_id=${conta}`;
  const r = ok(await S.get(`/api/financas/rateio?${q}`, adm));
  assert.deepEqual(corte(r), [1000, 1003, 1000, true]);
  assert.ok(!r.list.some((m) => m.id === velha), 'a rateada antiga ficou além das 1.000');
  const rat = ok(await S.get(`/api/financas/rateio?${q}&situacao=rateadas`, adm));
  assert.deepEqual(corte(rat), [1, 1, 1000, false], 'o filtro "Rateadas" acha a movimentação antiga');
  assert.equal(rat.list[0].id, velha);
  assert.equal(rat.list[0].rateado, true);
  const sem = ok(await S.get(`/api/financas/rateio?${q}&situacao=sem`, adm));
  assert.deepEqual(corte(sem), [1000, 1002, 1000, true]);
  assert.ok(sem.list.every((m) => !m.rateado));
  assert.deepEqual(corte(ok(await S.get(`/api/financas/rateio?${q}&q=zulmira`, adm))), [1, 1, 1000, false], 'a procura olha todas');
  // o Extrato do Caixa (mesma consulta por baixo) continua com tudo o que tinha, e passa a dizer `cortada`
  const ext = ok(await S.get(`/api/caixa/movimentacoes?account_id=${conta}`, adm));
  assert.deepEqual([ext.list.length, ext.total, ext.cortada, ext.saidas_cents], [1000, 1003, true, 1002 * 1000 + 70000]);
  assert.equal((await S.get('/api/financas/rateio', semNada)).status, 403);
});

test('215: as telas mostram "Mostrando X de Y" só quando a lista foi cortada, pelo mesmo ajudante', { skip: !fs.existsSync(new URL('../public/app.js', import.meta.url)) }, () => {
  const ler = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const app = ler('app.js');
  assert.match(app, /function avisoTetoHtml\(r, oque, dica = ''\) \{\s+if \(!r\?\.cortada\) return '';/, 'sem corte, nada aparece');
  assert.match(app, /Mostrando <b>\$\{x\}<\/b> de <b>\$\{n\(r\.total\)\}<\/b> \$\{esc\(oque\)\}/);
  for (const [arq, re] of [
    ['app.js', /avisoTeto\('#clTable', r, 'pedidos'/], ['app.js', /avisoTeto\('#ctTable', r, 'contratos'/], ['app.js', /avisoTeto\('#fmTable', d, 'multas'/],
    ['app.js', /avisoTeto\('#repList', r && \{ cortada: r\.lista_cortada/], ['faturamento.js', /avisoTeto\?\.\('#ftTable', resp, 'faturas'/],
    ['manutencao.js', /avisoTeto\?\.\('#osTable', resp, 'ordens de serviço'/], ['faturamento-completo.js', /avisoTetoHtml\?\.\(del, 'clientes inadimplentes'/],
    ['fin-gestao.js', /avisoTetoHtml\?\.\(d, 'movimentações deste filtro'/],
  ]) assert.match(ler(arq), re, `${arq}: ${re}`);
  assert.match(app, /\$\('#repSearch'\)\.oninput = repBuscar;/, 'Relatório: com a lista cortada, a procura vai ao servidor');
});
