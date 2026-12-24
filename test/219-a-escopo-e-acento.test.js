// Frente 219 — fecha P-215b e P-215c (sal/PENDENCIAS.md).
//   P-215b (defeito de resultado): para a pessoa RESTRITA ÀS SUAS UNIDADES, Pedidos de reserva, Contratos, Multas e Ordens
//     de serviço cortavam a lista (300/500) da EMPRESA e só depois tiravam o que era de outra unidade — ela podia receber
//     poucos registros (ou nenhum) dos que existem dela, e sem o total (`total: null`). O filtro de unidade passou para a
//     consulta: o corte e a contagem são só do que ela enxerga. O escopo não afrouxa: nada de outra unidade aparece nem é
//     contado, e o detalhe de outra unidade continua 404.
//   P-215c: procura sem acento e sem diferença de maiúsculas em Pedidos, Contratos, Faturas, Ordens de serviço e Multas
//     (a mesma função crm_norm de Clientes); placa, número e CPF/CNPJ continuam achando.
// Servidor de verdade (127.0.0.1), HTTP com cookie; as linhas em volume entram direto no banco (fictícias). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { subir, ok, nowS, isoDay } from './e2e-servidor.js';

let S, adm, restrito, semUnidade;
let unA, unB, carroA, carroB, carroSem;
const hoje = isoDay(nowS());
const banco = (f) => { const d = S.dbx(); try { return f(d); } finally { d.close(); } };
const corte = (r) => [r.list.length, r.total, r.limite, r.cortada];
const q = (s) => encodeURIComponent(s);

before(async () => {
  S = await subir('219-a');
  const perms = ['reservas.ver', 'contratos.ver', 'frota.ver', 'manutencao.ver', 'faturamento.ver'];
  const idR = S.user('restrito219', { perms });
  const idS = S.user('semunidade219', { perms });
  S.empresa(2, 'Outra Locadora 219');
  const t = nowS();
  banco((d) => {
    const un = d.prepare('INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)');
    unA = un.run(1, 'Unidade A', 'UA', t, t).lastInsertRowid;
    unB = un.run(1, 'Unidade B', 'UB', t, t).lastInsertRowid;
    d.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)').run(idR, unA);
    d.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, ?)').run(idR, t);
    d.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, ?)').run(idS, t); // restrito sem nenhuma unidade
    const car = d.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, unit_id, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Mobi', 'disponivel', ?, ?, ?)");
    carroA = car.run('AAA1A11', unA, t, t).lastInsertRowid;
    carroB = car.run('BBB2B22', unB, t, t).lastInsertRowid;
    carroSem = car.run('SEM3S33', null, t, t).lastInsertRowid;
  });
  adm = await S.login('admin', 'admin123');
  restrito = await S.login('restrito219');
  semUnidade = await S.login('semunidade219');
});
after(async () => { await S?.stop(); });

test('219 (P-215b): Pedidos de reserva e Contratos — a pessoa restrita vê TODOS os da unidade dela, com o total certo, e nenhum de outra unidade', async () => {
  const t = nowS();
  let idB1, kB1;
  banco((d) => {
    const ins = d.prepare("INSERT INTO reservation_requests (company_id, code, status, customer_name, input_json, quote_json, quote_hash, total_cents, created_by_type, unit_id, pickup_unit_id, created_at, updated_at) VALUES (?, ?, 'cancelada', ?, '{}', '{}', 'h', 30000, 'user', ?, ?, ?, ?)");
    const insK = d.prepare("INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, template_version, data_json, html, sha256, total_cents, created_by, unit_id, created_at, updated_at) VALUES (?, ?, ?, 1, 'h', 1, '{}', '<p>x</p>', 'x', 30000, 1, ?, ?, ?)");
    d.transaction(() => {
      // 600 pedidos (e contratos) da unidade B, os mais recentes: sozinhos passam do teto de 500 (300 nos contratos)
      for (let i = 1; i <= 600; i++) {
        const id = ins.run(1, `B219-${i}`, `Locatário da Unidade B ${i}`, unB, null, t - i, t - i).lastInsertRowid;
        const k = insK.run(1, `KB219-${i}`, id, null, t - i, t - i).lastInsertRowid;
        if (i === 1) { idB1 = id; kB1 = k; }
      }
      // 40 da unidade A (mais antigos): 30 pela unidade do pedido, 10 só pela unidade de retirada; contrato herda a do pedido
      for (let i = 1; i <= 40; i++) {
        const id = ins.run(1, `A219-${i}`, i === 7 ? 'João Conceição' : `Locatário da Unidade A ${i}`, i <= 30 ? unA : null, i <= 30 ? null : unA, t - 5000 - i, t - 5000 - i).lastInsertRowid;
        insK.run(1, `KA219-${i}`, id, null, t - 5000 - i, t - 5000 - i);
      }
      // 5 sem unidade (continuam visíveis para o restrito — regra da 138) e 1 com contrato da unidade A sobre pedido da B
      for (let i = 1; i <= 5; i++) { const id = ins.run(1, `S219-${i}`, `Sem unidade ${i}`, null, null, t - 9000 - i, t - 9000 - i).lastInsertRowid; insK.run(1, `KS219-${i}`, id, null, t - 9000 - i, t - 9000 - i); }
      const mix = ins.run(1, 'M219-1', 'Pedido da B com contrato da A', unB, null, t - 9500, t - 9500).lastInsertRowid;
      insK.run(1, 'KM219-1', mix, unA, t - 9500, t - 9500);
      const fora = ins.run(2, 'F219-1', 'De outra empresa', null, null, t, t).lastInsertRowid;
      insK.run(2, 'KF219-1', fora, null, t, t);
    })();
  });
  // administrador: tudo da empresa, cortado no teto (nada muda para quem não é restrito)
  assert.deepEqual(corte(ok(await S.get('/api/lion/reservations?status=cancelada', adm))), [500, 646, 500, true]);
  assert.deepEqual(corte(ok(await S.get('/api/contracts', adm))), [300, 646, 300, true]);

  // restrito: ANTES vinha [0, null, 500, true] — os 500 mais recentes eram todos da unidade B
  const p = ok(await S.get('/api/lion/reservations?status=cancelada', restrito));
  assert.deepEqual(corte(p), [45, 45, 500, false], 'os 40 da unidade A + os 5 sem unidade, todos, com o total certo');
  assert.ok(p.list.every((x) => /^(A|S)219-/.test(x.code)), 'nenhum pedido da unidade B nem de outra empresa');
  const k = ok(await S.get('/api/contracts', restrito));
  assert.deepEqual(corte(k), [46, 46, 300, false], 'os 40 da A + 5 sem unidade + o contrato da A sobre pedido da B');
  assert.ok(k.list.every((x) => /^K(A|S|M)219-/.test(x.number)));

  // a procura do restrito não acha nem conta o que é de outra unidade
  assert.deepEqual(corte(ok(await S.get(`/api/lion/reservations?q=${q('Unidade B')}`, restrito))), [0, 0, 500, false]);
  assert.deepEqual(corte(ok(await S.get('/api/lion/reservations?q=B219-1', restrito))), [0, 0, 500, false]);
  assert.deepEqual(corte(ok(await S.get(`/api/contracts?q=${q('Unidade B')}`, restrito))), [0, 0, 300, false]);
  assert.deepEqual(corte(ok(await S.get('/api/contracts?q=KB219', restrito))), [0, 0, 300, false]);
  assert.deepEqual(corte(ok(await S.get('/api/lion/reservations?q=B219-', adm))), [500, 600, 500, true], 'o administrador acha e conta os 600');
  // o detalhe de outra unidade continua 404
  assert.equal((await S.get(`/api/lion/reservations/${idB1}`, restrito)).status, 404);
  assert.equal((await S.get(`/api/contracts/${kB1}`, restrito)).status, 404);

  // restrito sem nenhuma unidade: só os sem unidade
  assert.deepEqual(corte(ok(await S.get('/api/lion/reservations?status=cancelada', semUnidade))), [5, 5, 500, false]);
  assert.deepEqual(corte(ok(await S.get('/api/contracts', semUnidade))), [5, 5, 300, false]);

  // restrito com MAIS registros dele do que o teto: recebe o teto e o total DELE (nunca o da empresa)
  banco((d) => {
    const ins = d.prepare("INSERT INTO reservation_requests (company_id, code, status, customer_name, input_json, quote_json, quote_hash, total_cents, created_by_type, unit_id, created_at, updated_at) VALUES (1, ?, 'expirada', ?, '{}', '{}', 'h', 30000, 'user', ?, ?, ?)");
    d.transaction(() => { for (let i = 1; i <= 510; i++) ins.run(`AX219-${i}`, `Expirado da A ${i}`, unA, t - i, t - i); for (let i = 1; i <= 20; i++) ins.run(`BX219-${i}`, `Expirado da B ${i}`, unB, t - i, t - i); })();
  });
  assert.deepEqual(corte(ok(await S.get('/api/lion/reservations?status=expirada', restrito))), [500, 510, 500, true], 'total só da unidade dela (a empresa tem 530)');
  assert.deepEqual(corte(ok(await S.get('/api/lion/reservations?status=expirada', adm))), [500, 530, 500, true]);
});

test('219 (P-215c): Pedidos e Contratos — "joao" acha "João", "JOÃO" acha "joão", "conceicao" acha "Conceição"; código e número continuam achando', async () => {
  for (const termo of ['joao', 'JOÃO', 'joão', 'conceicao', 'CONCEIÇÃO', 'João Conceição']) {
    assert.deepEqual(corte(ok(await S.get(`/api/lion/reservations?q=${q(termo)}`, adm))), [1, 1, 500, false], `pedidos: ${termo}`);
    assert.deepEqual(corte(ok(await S.get(`/api/contracts?q=${q(termo)}`, adm))), [1, 1, 300, false], `contratos: ${termo}`);
  }
  assert.deepEqual(corte(ok(await S.get('/api/lion/reservations?q=A219-7', adm))), [1, 1, 500, false], 'pelo código');
  assert.deepEqual(corte(ok(await S.get('/api/lion/reservations?q=a219-7', adm))), [1, 1, 500, false], 'código em minúsculas');
  assert.deepEqual(corte(ok(await S.get('/api/contracts?q=KA219-7', adm))), [1, 1, 300, false], 'pelo número do contrato');
  assert.deepEqual(corte(ok(await S.get(`/api/lion/reservations?q=${q('joao')}`, restrito))), [1, 1, 500, false], 'o restrito acha o da unidade dele');
  assert.deepEqual(corte(ok(await S.get(`/api/lion/reservations?q=${q('zzz não existe')}`, adm))), [0, 0, 500, false]);
});

test('219 (P-215b e P-215c): Multas — todas as da unidade da pessoa restrita, total certo, nada de outra unidade; procura sem acento', async () => {
  const t = nowS();
  banco((d) => {
    const ins = d.prepare("INSERT INTO fleet_fines (company_id, plate, vehicle_id, ait, infraction_date, status, customer_name, driver_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'encerrada', ?, ?, ?, ?)");
    d.transaction(() => {
      for (let i = 1; i <= 600; i++) ins.run(1, 'BBB2B22', i % 2 ? carroB : null, `AITB219${i}`, '2026-06-10', `Cliente da B ${i}`, null, t, t); // metade só pela placa
      for (let i = 1; i <= 40; i++) ins.run(1, 'AAA1A11', i % 2 ? carroA : null, `AITA219${i}`, '2025-01-10', i === 3 ? 'José Antônio' : `Cliente da A ${i}`, i === 4 ? 'Lúcia Müller' : null, t, t);
      for (let i = 1; i <= 6; i++) ins.run(1, 'SEM3S33', carroSem, `AITS219${i}`, '2025-01-10', `Carro sem unidade ${i}`, null, t, t); // carro sem unidade: não aparece para o restrito
      ins.run(1, 'XXX9X99', null, 'AITX2191', '2025-01-10', 'Placa que não é da frota', null, t, t);
      ins.run(2, 'AAA1A11', null, 'AITF2191', '2025-01-10', 'De outra empresa', null, t, t);
    })();
  });
  assert.deepEqual(corte(ok(await S.get('/api/frota/multas', adm))), [500, 647, 500, true]);
  const r = ok(await S.get('/api/frota/multas', restrito)); // ANTES: [0, null, 500, true]
  assert.deepEqual(corte(r), [40, 40, 500, false], 'as 40 da unidade A (pelo carro ou pela placa), com o total certo');
  assert.ok(r.list.every((x) => x.plate === 'AAA1A11' && x.company_id === 1));
  assert.deepEqual(corte(ok(await S.get('/api/frota/multas?q=BBB2B22', restrito))), [0, 0, 500, false], 'a procura não acha nem conta a outra unidade');
  assert.deepEqual(corte(ok(await S.get('/api/frota/multas?q=AITB219', restrito))), [0, 0, 500, false]);
  assert.deepEqual(corte(ok(await S.get('/api/frota/multas?q=AITS219', restrito))), [0, 0, 500, false], 'carro sem unidade continua fora');
  assert.deepEqual(corte(ok(await S.get('/api/frota/multas', semUnidade))), [0, 0, 500, false]);
  // sem acento / maiúsculas (P-215c); placa e auto continuam
  for (const termo of ['jose antonio', 'JOSÉ ANTÔNIO', 'josé', 'lucia muller', 'LÚCIA', 'müller']) assert.deepEqual(corte(ok(await S.get(`/api/frota/multas?q=${q(termo)}`, adm))), [1, 1, 500, false], `multas: ${termo}`);
  assert.deepEqual(corte(ok(await S.get(`/api/frota/multas?q=${q('jose antonio')}`, restrito))), [1, 1, 500, false]);
  assert.deepEqual(corte(ok(await S.get('/api/frota/multas?q=aaa1a11', adm))), [40, 40, 500, false], 'pela placa, em minúsculas');
  assert.deepEqual(corte(ok(await S.get('/api/frota/multas?q=AAA-1A11', adm))), [40, 40, 500, false], 'pela placa com traço');
  assert.deepEqual(corte(ok(await S.get('/api/frota/multas?q=aita2193', adm))), [11, 11, 500, false], 'pelo auto de infração (3, 30 a 39)');
});

test('219 (P-215b e P-215c): Ordens de serviço — todas as da unidade da pessoa restrita, total certo; procura sem acento', async () => {
  const t = nowS();
  banco((d) => {
    const ins = d.prepare("INSERT INTO fleet_work_orders (company_id, number, vehicle_id, plate, kind, problem, supplier_name, status, opened_date, created_by, created_at, updated_at) VALUES (1, ?, ?, ?, 'corretiva', ?, ?, 'cancelada', ?, 1, ?, ?)");
    d.transaction(() => {
      for (let i = 1; i <= 600; i++) ins.run(5000 + i, carroB, 'BBB2B22', `Problema da B ${i}`, 'Oficina B', hoje, t, t); // números mais altos: vêm primeiro
      for (let i = 1; i <= 40; i++) ins.run(100 + i, carroA, 'AAA1A11', i === 5 ? 'Troca do óleo e revisão' : `Problema da A ${i}`, i === 6 ? 'Mecânica São José' : 'Oficina A', hoje, t, t);
      for (let i = 1; i <= 4; i++) ins.run(50 + i, carroSem, 'SEM3S33', `Carro sem unidade ${i}`, 'Oficina S', hoje, t, t);
    })();
  });
  assert.deepEqual(corte(ok(await S.get('/api/manutencao/os?status=cancelada', adm))), [500, 644, 500, true]);
  const r = ok(await S.get('/api/manutencao/os?status=cancelada', restrito)); // ANTES: [0, null, 500, true]
  assert.deepEqual(corte(r), [40, 40, 500, false], 'as 40 da unidade A, com o total certo');
  assert.ok(r.list.every((x) => x.vehicle_id === carroA));
  assert.deepEqual(corte(ok(await S.get(`/api/manutencao/os?status=&q=${q('Problema da B')}`, restrito))), [0, 0, 500, false], 'a procura não acha nem conta a outra unidade');
  assert.deepEqual(corte(ok(await S.get('/api/manutencao/os?status=&q=BBB2B22', restrito))), [0, 0, 500, false]);
  assert.deepEqual(corte(ok(await S.get('/api/manutencao/os?status=cancelada', semUnidade))), [0, 0, 500, false]);
  for (const termo of ['oleo', 'ÓLEO', 'revisao', 'mecanica sao jose', 'MECÂNICA']) assert.deepEqual(corte(ok(await S.get(`/api/manutencao/os?status=&q=${q(termo)}`, adm))), [1, 1, 500, false], `OS: ${termo}`);
  assert.deepEqual(corte(ok(await S.get(`/api/manutencao/os?status=&q=${q('oleo')}`, restrito))), [1, 1, 500, false]);
  assert.deepEqual(corte(ok(await S.get('/api/manutencao/os?status=&q=aaa1a11', adm))), [40, 40, 500, false], 'pela placa');
  assert.deepEqual(corte(ok(await S.get('/api/manutencao/os?status=&q=5600', adm))), [1, 1, 500, false], 'pelo número');
});

test('219 (P-215c): Faturas — nome sem acento e sem diferença de maiúsculas; CPF/CNPJ, número, placa e contrato continuam achando', async () => {
  const t = nowS();
  banco((d) => {
    let ent = d.prepare('SELECT id FROM legal_entities WHERE company_id = 1 ORDER BY id LIMIT 1').pluck().get();
    if (!ent) ent = d.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, created_at, updated_at) VALUES (1, 'Locadora Exemplo Ltda', '11222333000181', ?, ?)").run(t, t).lastInsertRowid;
    const ins = d.prepare("INSERT INTO invoices (company_id, entity_id, number, customer_name, customer_doc, plate, contract_number, issue_date, due_date, subtotal_cents, total_cents, data_json, html, sha256, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?, '2026-06-10', '2026-07-10', 10000, 10000, '{}', '<p>x</p>', 'x', ?, ?)");
    d.transaction(() => {
      ins.run(ent, 9001, 'João Conceição Transportes', '52998224725', 'AAA1A11', 'K-9001', t, t);
      ins.run(ent, 9002, 'MÁRCIA ÂNGELA DE SOUZA', '11222333000181', 'BBB2B22', 'K-9002', t, t);
      ins.run(ent, 9003, 'Cliente sem acento', '39053344705', 'SEM3S33', 'K-9003', t, t);
    })();
  });
  const um = async (termo, numero) => { const r = ok(await S.get(`/api/faturamento/faturas?q=${q(termo)}`, adm)); assert.deepEqual([r.list.length, r.total, r.list[0]?.number], [1, 1, numero], `faturas: ${termo}`); };
  for (const termo of ['joao', 'JOÃO', 'conceicao transportes', 'CONCEIÇÃO']) await um(termo, 9001);
  for (const termo of ['marcia', 'márcia ângela', 'angela de souza']) await um(termo, 9002);
  await um('529.982.247-25', 9001); await um('11222333000181', 9002); // CPF/CNPJ
  await um('9003', 9003); // número
  await um('bbb2b22', 9002); await um('K-9001', 9001); // placa e contrato
  assert.equal(ok(await S.get(`/api/faturamento/faturas?q=${q('nao existe ninguem')}`, adm)).list.length, 0);
});
