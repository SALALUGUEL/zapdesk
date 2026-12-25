// Frente 228 — ACESSO (P-227a, parte 3). As 55 funções da lista fechada do teste 210-d que deixavam o pedido passar
// (48 "passou", 5 "condicional", 2 "grava") foram examinadas uma a uma (docs/ACESSO-FUNCOES-228.md). Nove delas
// devolviam dado restrito ou gravavam sem conferir o autor por dentro e passam a conferir:
//   - relatório de ocorrências, relatório de pessoas, fechamentos com forma de pagamento, conferência de cupom e
//     categorias do Patrimônio: só PESSOA com a permissão (o Lion passava, por ter "reservas.ver"/"crm.ver" ou por
//     entrar como leitor);
//   - descartar rascunhos financeiros de uma origem e desfazer a situação patrimonial do carro: com autor, só pessoa
//     (a segunda, com "Frota: editar"); sem autor (chamada interna), como antes;
//   - cadastro do cliente a partir da conversa e vínculo do pedido de reserva: continuam valendo para a pessoa com a
//     permissão, para o Lion (pelo pedido que ele abre) e para a rotina do sistema; gateway, cliente do link, portal,
//     automação, fluxo e autor vazio são recusados.
// Em todas: a recusa não grava nada, e quem já podia recebe exatamente o mesmo.
// Sem servidor e sem rede. Rodar: node --test test/228-a-acesso.test.js
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f228a-'));

let db, l186, l187, mkt, pat, p170, sit, crm;
let CLI, RESV, RESV_LION, CARRO, CARRO2;
const U = (id, permissions = [], role = 'agent') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id: 1, permissions: JSON.stringify(permissions) } });
const admin = U(1, [], 'admin');
const semNada = U(4, ['-reservas.ver', '-crm.ver', '-crm.editar', '-frota.ver']); // tira até as permissões padrão do atendente
const MAQUINAS = [{ type: 'lion' }, { type: 'system' }, { type: 'gateway', id: 'asaas' }, { type: 'public' }, { type: 'portal', id: 1 }, { type: 'automation' }, { type: 'flow' }, {}];
const nomeDe = (m) => m.type || 'autor vazio';
const proibido = (e) => e?.status === 403 || e?.name === 'PermissionError';
const recusa = (fn, rotulo) => assert.throws(fn, proibido, rotulo);
const gravado = () => `${db.prepare('SELECT COUNT(*) FROM audit_log').pluck().get()}|${db.prepare('SELECT total_changes()').pluck().get()}`;
/** Insere uma linha preenchendo as colunas obrigatórias que não foram dadas (texto vazio / zero). */
function inserir(tabela, campos) {
  const cols = db.prepare(`PRAGMA table_info(${tabela})`).all();
  const linha = { ...campos };
  for (const c of cols) if (c.notnull && c.dflt_value == null && !c.pk && !(c.name in linha)) linha[c.name] = /INT|REAL|NUM/i.test(c.type) ? 0 : '';
  const ks = Object.keys(linha);
  return Number(db.prepare(`INSERT INTO ${tabela} (${ks.join(', ')}) VALUES (${ks.map(() => '?').join(', ')})`).run(...ks.map((k) => linha[k])).lastInsertRowid);
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  l186 = await import('../src/locavia-186.js');
  l187 = await import('../src/locavia-187.js');
  mkt = await import('../src/marketing.js');
  pat = await import('../src/patrimonio.js');
  p170 = await import('../src/frota/p170-base.js');
  sit = await import('../src/frota/situacao-patrimonial.js');
  crm = await import('../src/crm/customers.js');
  (await import('../src/core/migrate.js')).runMigrations();
  const t = Math.floor(Date.now() / 1000);
  for (const id of [1, 2, 3, 4, 5, 6, 7]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', 1)").run(id, `U${id}`, `f228u${id}`);
  db.prepare("UPDATE users SET role = 'admin' WHERE id = 1").run();
  CLI = inserir('customers', { company_id: 1, type: 'pf', name: 'Cliente Fictício 228', phone: '5565988780001', doc: '52998224725', email: 'cliente228@exemplo.test', created_at: t, updated_at: t });
  inserir('customer_drivers', { company_id: 1, customer_id: CLI, name: 'Motorista Fictício 228', cpf: '52998224725', cnh_number: '00000000228', created_at: t });
  const motivo = inserir('lv186_lookups', { company_id: 1, kind: 'ocorrencia_negativa', name: 'Motivo fictício 228', created_at: t, updated_at: t });
  inserir('lv186_occurrences', { company_id: 1, kind: 'ocorrencia_negativa', reason_id: motivo, occurred_on: new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Cuiaba' }), customer_id: CLI, customer_name: 'Cliente Fictício 228', notes: 'Observação fictícia 228', created_by: 1, created_at: t });
  RESV = inserir('reservation_requests', { company_id: 1, code: 'R228-1', customer_name: 'Pedido Fictício 228', customer_phone: '5565988780002', input_json: '{}', quote_json: '{}', quote_hash: 'f228', total_cents: 10000, created_at: t, updated_at: t });
  RESV_LION = inserir('reservation_requests', { company_id: 1, code: 'R228-2', origin: 'lion', customer_name: 'Pedido do Lion 228', customer_phone: '5565988780003', input_json: '{}', quote_json: '{}', quote_hash: 'f228', total_cents: 10000, created_at: t, updated_at: t });
  inserir('rent_closings', { company_id: 1, reservation_id: RESV, returned_at: t, lines_json: '[]', net_cents: 12345, sha256: 'f228', closed_at: t });
  CARRO = inserir('fleet_vehicles', { company_id: 1, plate: 'EXE2A28', status: 'a_venda', patrimonio_prev_status: 'disponivel', created_at: t, updated_at: t });
  CARRO2 = inserir('fleet_vehicles', { company_id: 1, plate: 'EXE2B28', status: 'a_venda', patrimonio_prev_status: 'manutencao', created_at: t, updated_at: t });
  mkt.createCoupon(1, admin, { code: 'FIC228', kind: 'pct', value: '10' });
  pat.seedSuggestedCategories(1, admin);
});

test('as cinco leituras: Lion, rotinas, autor vazio e pessoa sem a permissão são recusados por dentro, sem gravar nada', () => {
  const casos = [
    ['relatório de ocorrências (listOccurrences)', (a) => l186.listOccurrences(1, a, {}), ['reservas.ver']],
    ['relatório de pessoas — clientes (peopleReport)', (a) => l186.peopleReport(1, a, { kind: 'clientes' }), ['crm.ver']],
    ['relatório de pessoas — condutores (peopleReport)', (a) => l186.peopleReport(1, a, { kind: 'condutores' }), ['crm.ver']],
    ['relatório de pessoas — fornecedores (peopleReport)', (a) => l186.peopleReport(1, a, { kind: 'fornecedores' }), ['compras.gerenciar']],
    ['fechamentos com forma de pagamento (closingsWithPayment)', (a) => l187.closingsWithPayment(1, a), ['reservas.ver']],
    ['conferência de cupom (validateCoupon)', (a) => mkt.validateCoupon(1, a, { code: 'FIC228', base: '100' }), ['marketing.ver']],
    ['categorias do Patrimônio (listCategories)', (a) => pat.listCategories(1, a), ['patrimonio.ver']],
  ];
  const antes = gravado();
  for (const [nome, chamar, permissoes] of casos) {
    for (const m of MAQUINAS) recusa(() => chamar(m), `${nome} recusa ${nomeDe(m)}`);
    recusa(() => chamar({ type: 'lion', user: admin.user }), `${nome} recusa o Lion mesmo levando um administrador junto`);
    recusa(() => chamar({ type: 'user' }), `${nome} recusa "pessoa" sem pessoa`);
    recusa(() => chamar(null), `${nome} recusa a chamada sem autor (já recusava)`);
    recusa(() => chamar(semNada), `${nome} recusa a pessoa sem a permissão`);
    assert.doesNotThrow(() => chamar(U(7, permissoes)), `${nome}: quem tem a permissão não é recusado`);
    assert.doesNotThrow(() => chamar(admin), `${nome}: o administrador não é recusado`);
  }
  assert.equal(gravado(), antes, 'nenhuma recusa (nem leitura) gravou coisa alguma');
});

test('as cinco leituras: quem já podia recebe o mesmo de antes', () => {
  const oc = l186.listOccurrences(1, U(7, ['reservas.ver']), {});
  assert.equal(oc.list.length, 1);
  assert.equal(oc.list[0].customer_name, 'Cliente Fictício 228');
  assert.equal(oc.list[0].notes, 'Observação fictícia 228');
  assert.equal(oc.list[0].reason_name, 'Motivo fictício 228');
  assert.deepEqual(oc.by_reason, [{ name: 'Motivo fictício 228', total: 1 }]);
  assert.deepEqual(oc, l186.listOccurrences(1, admin, {}), 'a pessoa com a permissão e o administrador recebem a mesma lista');

  const cli = l186.peopleReport(1, U(7, ['crm.ver']), { kind: 'clientes' });
  assert.equal(cli.total, 1);
  assert.equal(cli.list[0].name, 'Cliente Fictício 228');
  assert.equal(cli.list[0].documento, '529.982.247-25');
  const cond = l186.peopleReport(1, U(7, ['crm.ver']), { kind: 'condutores' });
  assert.equal(cond.total, 1);
  assert.equal(cond.list[0].cnh_number, '00000000228');
  assert.equal(l186.peopleReport(1, U(7, ['compras.gerenciar']), { kind: 'fornecedores' }).kind, 'fornecedores');
  recusa(() => l186.peopleReport(1, U(7, ['crm.ver', '-crm.ver']), { kind: 'clientes' }), 'sem "ver clientes": recusado como antes');

  const fech = l187.closingsWithPayment(1, U(7, ['reservas.ver']));
  assert.equal(fech.length, 1);
  assert.equal(fech[0].net_cents, 12345);
  assert.equal(fech[0].reservation_code, 'R228-1');
  assert.equal(fech[0].customer_name, 'Pedido Fictício 228');

  const cup = mkt.validateCoupon(1, U(7, ['marketing.ver']), { code: 'fic228', base: '100' });
  assert.equal(cup.ok, true);
  assert.equal(cup.code, 'FIC228');
  assert.equal(cup.discount_cents, 1000);
  assert.deepEqual(cup, mkt.validateCoupon(1, admin, { code: 'fic228', base: '100' }));

  const cats = pat.listCategories(1, U(7, ['patrimonio.ver']));
  assert.ok(cats.length > 0, 'as categorias sugeridas aparecem');
  assert.deepEqual(cats, pat.listCategories(1, admin));
});

test('o que o Lion tem por decisão registrada continua valendo: contadores do Marketing e do Patrimônio e a lista resumida de bens', () => {
  const lion = { type: 'lion' };
  assert.equal(typeof mkt.summary(1, lion), 'object');
  assert.equal(typeof pat.summary(1, lion), 'object');
  assert.ok(Array.isArray(pat.listAssets(1, lion)));
});

test('descartar rascunhos financeiros de uma origem: com autor, só pessoa; sem autor, como antes', () => {
  const rascunho = (origem) => inserir('p170_fin_drafts', { company_id: 1, origin: 'nf_entrada', origin_id: origem, audience: 'fornecedor', doc: '11222333000181', description: 'Rascunho fictício 228', amount_cents: 5000, due_date: '2027-01-10', status: 'rascunho', created_at: 1 });
  const situacao = (id) => db.prepare('SELECT status FROM p170_fin_drafts WHERE id = ?').pluck().get(id);
  const a = rascunho(228001); const b = rascunho(228002);
  const antes = gravado();
  for (const m of MAQUINAS) recusa(() => p170.discardOrigin(1, m, 'nf_entrada', 228001, 'teste'), `discardOrigin recusa ${nomeDe(m)}`);
  recusa(() => p170.discardOrigin(1, { type: 'lion', user: admin.user }, 'nf_entrada', 228001, 'teste'), 'Lion levando um administrador junto');
  recusa(() => p170.discardOrigin(1, { type: 'user' }, 'nf_entrada', 228001, 'teste'), '"pessoa" sem pessoa');
  assert.equal(gravado(), antes, 'nenhuma recusa gravou coisa alguma');
  assert.equal(situacao(a), 'rascunho');
  // a pessoa (a permissão é a do módulo que chama) e a chamada interna sem autor: como antes
  assert.deepEqual(p170.discardOrigin(1, U(7), 'nf_entrada', 228001, 'Estorno: teste'), { discarded: 1, approved_alive: [] });
  assert.equal(situacao(a), 'descartado');
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'p170.rascunhos_descartados'").pluck().get(), 1, 'o descarte de quem pode continua registrado');
  assert.deepEqual(p170.discardOrigin(1, null, 'nf_entrada', 228002, 'interno'), { discarded: 1, approved_alive: [] });
  assert.equal(situacao(b), 'descartado');
});

test('desfazer a situação patrimonial do carro: com autor, só pessoa com "Frota: editar"; sem autor, como antes', () => {
  const status = (id) => db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(id);
  const antes = gravado();
  for (const m of MAQUINAS) recusa(() => sit.desfazerSituacao(1, CARRO, 'a_venda', { origem: 'teste', actor: m }), `desfazerSituacao recusa ${nomeDe(m)}`);
  recusa(() => sit.desfazerSituacao(1, CARRO, 'a_venda', { origem: 'teste', actor: { type: 'lion', user: admin.user } }), 'Lion levando um administrador junto');
  recusa(() => sit.desfazerSituacao(1, CARRO, 'a_venda', { origem: 'teste', actor: { type: 'user' } }), '"pessoa" sem pessoa');
  recusa(() => sit.desfazerSituacao(1, CARRO, 'a_venda', { origem: 'teste', actor: U(7) }), 'pessoa sem "Frota: editar"');
  recusa(() => sit.desfazerSituacao(1, 999999, 'a_venda', { origem: 'teste', actor: { type: 'system' } }), 'recusa antes de procurar o carro');
  assert.equal(gravado(), antes, 'nenhuma recusa gravou coisa alguma');
  assert.equal(status(CARRO), 'a_venda');
  assert.equal(sit.desfazerSituacao(1, CARRO, 'a_venda', { origem: 'desmobilizacao_cancelada', actor: U(7, ['frota.editar']) }), true);
  assert.equal(status(CARRO), 'disponivel', 'volta ao status anterior, como antes');
  assert.equal(sit.desfazerSituacao(1, CARRO, 'a_venda', { origem: 'desmobilizacao_cancelada', actor: admin }), false, 'carro que não está mais na situação: nada a fazer');
  assert.equal(sit.desfazerSituacao(1, CARRO2, 'a_venda', { origem: 'interno' }), true, 'chamada interna sem autor continua valendo');
  assert.equal(status(CARRO2), 'manutencao');
});

test('cliente a partir da conversa e vínculo do pedido: pessoa com a permissão, Lion (pelo pedido) e rotina do sistema; os demais são recusados sem gravar', () => {
  const chat = { id: '5565988780009@s.whatsapp.net', name: 'Contato Fictício 228', phone: '5565988780009' };
  const clientes = () => db.prepare('SELECT COUNT(*) FROM customers').pluck().get();
  const outros = MAQUINAS.filter((m) => m.type !== 'lion' && m.type !== 'system');
  assert.equal(outros.length, 6);
  const antes = gravado(); const n = clientes();
  for (const m of outros) {
    recusa(() => crm.customerForChat(1, m, chat), `customerForChat recusa ${nomeDe(m)}`);
    recusa(() => crm.linkReservation(1, m, RESV), `linkReservation recusa ${nomeDe(m)}`);
    recusa(() => crm.linkReservation(1, m, 999999), `linkReservation recusa ${nomeDe(m)} antes de procurar o pedido`);
  }
  recusa(() => crm.customerForChat(1, semNada, chat), 'pessoa sem "editar clientes"');
  recusa(() => crm.customerForChat(1, { type: 'user' }, chat), '"pessoa" sem pessoa');
  recusa(() => crm.linkReservation(1, semNada, RESV), 'pessoa sem "editar clientes" não liga o pedido a um cadastro novo');
  assert.equal(gravado(), antes, 'nenhuma recusa gravou coisa alguma');
  assert.equal(clientes(), n);
  assert.equal(db.prepare('SELECT customer_id FROM reservation_requests WHERE id = ?').pluck().get(RESV), null);

  // quem já podia: a rotina do sistema (robô, LGPD) abre a ficha; a pessoa com a permissão acha a mesma ficha (não duplica)
  const c = crm.customerForChat(1, { type: 'system' }, chat);
  assert.equal(c.name, 'Contato Fictício 228');
  assert.equal(clientes(), n + 1);
  assert.equal(crm.customerForChat(1, U(7), chat).id, c.id);
  assert.equal(clientes(), n + 1);
  // o Lion liga o pedido que ele abriu ao cadastro (cria o cliente), como registrado em test/210-d (item 3)
  const idLion = crm.linkReservation(1, { type: 'lion' }, RESV_LION);
  assert.ok(idLion > 0);
  assert.equal(db.prepare('SELECT customer_id FROM reservation_requests WHERE id = ?').pluck().get(RESV_LION), idLion);
  assert.equal(crm.linkReservation(1, { type: 'lion' }, RESV_LION), idLion, 'pedido já ligado: devolve o mesmo cadastro');
  assert.equal(crm.linkReservation(1, { type: 'lion' }, 999999), null, 'pedido que não existe: nada, como antes');
  // a pessoa liga o pedido da equipe
  const idPessoa = crm.linkReservation(1, U(7), RESV);
  assert.ok(idPessoa > 0 && idPessoa !== idLion);
});

test('a lista fechada do teste 210-d perdeu exatamente estas seis; as que ficaram estão explicadas uma a uma em docs/ACESSO-FUNCOES-228.md', () => {
  const lista = JSON.parse(fs.readFileSync(path.join(RAIZ, 'test', '210-lion-funcoes.json'), 'utf8'));
  for (const k of ['src/locavia-186.js listOccurrences', 'src/locavia-186.js peopleReport', 'src/locavia-187.js closingsWithPayment', 'src/marketing.js validateCoupon',
    'src/patrimonio.js listCategories', 'src/frota/p170-base.js discardOrigin']) assert.equal(lista[k], undefined, `${k} não depende mais da rota`);
  assert.ok(Object.keys(lista).length <= 166, 'as 172 que a frente 227 deixou menos as seis desta frente (a frente 229 tirou mais: test/229-a-acesso.test.js)');
  const ficam = Object.entries(lista).filter(([, v]) => v !== 'validou');
  assert.equal(ficam.length, 49, '55 examinadas menos as seis que saíram');
  const doc = path.join(RAIZ, 'docs', 'ACESSO-FUNCOES-228.md');
  if (!fs.existsSync(doc)) return; // a imagem do servidor não leva docs/
  const texto = fs.readFileSync(doc, 'utf8');
  const semLinha = ficam.map(([k]) => k).filter((k) => { const [arq, fn] = k.split(' '); return !texto.includes(`\`${arq}\``) || !new RegExp(`\`${fn}\``).test(texto); });
  assert.deepEqual(semLinha, [], `função da lista sem explicação no documento: ${semLinha.join(', ')}`);
});
