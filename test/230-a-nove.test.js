// Frente 230 — P-229a (1ª parte). As NOVE funções que a frente 229 conferiu só pela leitura do código (conclusão A:
// "já conferia por dentro, depois da validação") agora são chamadas com DADOS VÁLIDOS — o registro existe, a validação
// passa — para provar o que a leitura dizia:
//   1) Lion, rotina, gateway, cliente do link, portal, automação, fluxo e autor vazio: recusa 403, sem gravar nada;
//   2) pessoa sem a permissão: recusa 403, sem gravar nada;
//   3) a pessoa que já podia: funciona (prova de que os dados eram válidos).
// As nove: addExpense, updateExpense, invoiceDetail (cartão da empresa), decideOffer (proposta de compra do carro),
// cancelCollective, getReview, cancelLeave (RH), saveFromMessage (documento a partir da conversa), cleanConfig (relatório).
// Sem servidor e sem rede. Rodar: node --test test/230-a-nove.test.js
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f230a-'));

let db; const M = {}; const F = {};
const U = (id, permissions = [], role = 'agent') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id: 1, permissions: JSON.stringify(permissions) } });
const admin = U(1, [], 'admin');
const MAQUINAS = [{ type: 'lion' }, { type: 'system' }, { type: 'gateway', id: 'asaas' }, { type: 'public' }, { type: 'portal', id: 1 }, { type: 'automation' }, { type: 'flow' }, {}];
const nomeDe = (m) => m.type || 'autor vazio';
const proibido = (e) => e?.status === 403 || e?.name === 'PermissionError' || e?.code === 'SEM_PERMISSAO';
const gravado = () => `${db.prepare('SELECT COUNT(*) FROM audit_log').pluck().get()}|${db.prepare('SELECT total_changes()').pluck().get()}`;
const dia = (n) => new Date(Date.now() - 4 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
async function chamar(fn) { try { return { valor: await fn() }; } catch (erro) { return { erro }; } }
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const cpf = (n) => { const b = String(111222300 + n * 1013).padStart(9, '0').slice(0, 9).split('').map(Number); const dv = (a) => { const s = a.reduce((t, d, i) => t + d * (a.length + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; }; const d1 = dv(b); return [...b, d1, dv([...b, d1])].join(''); };

/** Cada caso: nome, chamada(autor), pessoa sem a permissão, pessoa que já podia, e a prova de que funcionou. */
const CASOS = [];

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  for (const [k, rel] of Object.entries({ desp: 'fin-despesas.js', desm: 'frota/desmobilizacao.js', frota: 'frota/store.js', rh: 'rh.js', rhg: 'rh-gestao.js', docs: 'crm/documents.js', bi: 'bi.js' })) M[k] = await import(`../src/${rel}`);
  (await import('../src/core/migrate.js')).runMigrations();
  const t = Math.floor(Date.now() / 1000);
  for (const id of [1, 2, 3, 4, 5, 6]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', 1)").run(id, `U${id}`, `f230u${id}`);
  db.prepare("UPDATE users SET role = 'admin' WHERE id = 1").run();
  const semNada = U(2, ['-crm.editar']);

  // ---- cartão da empresa (src/fin-despesas.js): portador = pessoa 3; o financeiro = pessoa 4
  const financeiro = U(4, ['financeiro.ver', 'financeiro.editar']);
  F.cartao = M.desp.createCard(1, admin, { name: 'Cartão Fictício 230', last4: '4321', closing_day: 5, due_day: 15, holder_user_id: 3 }).id;
  const d1 = M.desp.addExpense(1, admin, F.cartao, { date: dia(-1), description: 'Despesa fictícia 230 (preparo)', amount: '10,00' });
  F.fatura = d1.invoice.id;
  F.despesa = d1.list[0].id;
  CASOS.push({ nome: 'src/fin-despesas.js addExpense', run: (a) => M.desp.addExpense(1, a, F.cartao, { date: dia(-1), description: 'Despesa fictícia 230', amount: '25,00' }), sem: semNada, com: financeiro,
    prova: (v) => assert.ok(v.list.some((x) => x.description === 'Despesa fictícia 230' && x.amount_cents === 2500)) });
  CASOS.push({ nome: 'src/fin-despesas.js updateExpense', run: (a) => M.desp.updateExpense(1, a, F.despesa, { description: 'Despesa fictícia 230 (alterada)' }), sem: semNada, com: financeiro,
    prova: () => assert.equal(db.prepare('SELECT description FROM fin_card_expenses WHERE id = ?').pluck().get(F.despesa), 'Despesa fictícia 230 (alterada)') });
  CASOS.push({ nome: 'src/fin-despesas.js invoiceDetail', run: (a) => M.desp.invoiceDetail(1, a, F.fatura), sem: semNada, com: U(3), leitura: true, semErro404: true, // o portador vê a fatura do próprio cartão; quem não é portador nem vê o Financeiro recebe "não encontrado"
    prova: (v) => assert.equal(v.invoice.id, F.fatura) });

  // ---- proposta de compra do carro (src/frota/desmobilizacao.js)
  F.carro = M.frota.createVehicle(1, admin, { plate: 'EXE3A30', brand: 'Marca Exemplo', model: 'Modelo Exemplo', km: 1000 }).id;
  F.desmob = M.desm.createDisposal(1, admin, { vehicle_id: F.carro, reason: 'venda', motive: 'Idade (fictício)' }).id;
  const oferta = (nome) => { M.desm.addOffer(1, admin, F.desmob, { buyer_name: nome, amount: '50.000,00' }); return db.prepare('SELECT MAX(id) FROM fleet_disposal_offers WHERE disposal_id = ?').pluck().get(F.desmob); };
  F.ofertaRecusar = oferta('Comprador Fictício A'); F.ofertaAceitar = oferta('Comprador Fictício B');
  CASOS.push({ nome: 'src/frota/desmobilizacao.js decideOffer (recusar)', run: (a) => M.desm.decideOffer(1, a, F.desmob, F.ofertaRecusar, 'recusar', { note: 'fictício' }), sem: U(2, ['frota.ver']), com: U(5, ['frota.ver', 'frota.editar']),
    prova: () => assert.equal(db.prepare('SELECT status FROM fleet_disposal_offers WHERE id = ?').pluck().get(F.ofertaRecusar), 'recusada') });
  CASOS.push({ nome: 'src/frota/desmobilizacao.js decideOffer (ACEITAR)', run: (a) => M.desm.decideOffer(1, a, F.desmob, F.ofertaAceitar, 'aceitar', { confirm_cents: 5000000 }), sem: U(5, ['frota.ver', 'frota.editar']), com: U(6, ['frota.ver', 'frota.editar', 'frota.vender']),
    prova: () => assert.equal(db.prepare('SELECT status FROM fleet_disposal_offers WHERE id = ?').pluck().get(F.ofertaAceitar), 'aceita') });

  // ---- RH (src/rh.js, src/rh-gestao.js)
  const gestorRh = U(4, ['rh.ver', 'rh.gerenciar']);
  const soVeRh = U(2, ['rh.ver']);
  F.colab = M.rh.createEmployee(1, admin, { name: 'Colaborador Fictício 230', cpf: cpf(2301), admission_date: dia(-900), bond: 'clt', user_id: 5 }).id;
  F.afast = M.rh.addLeave(1, admin, F.colab, { kind: 'atestado', start_date: dia(-2), days: 1 }).id ?? db.prepare('SELECT MAX(id) FROM hr_leaves WHERE employee_id = ?').pluck().get(F.colab);
  CASOS.push({ nome: 'src/rh.js cancelLeave', run: (a) => M.rh.cancelLeave(1, a, F.afast, { reason: 'Lançado errado (fictício)' }), sem: soVeRh, com: gestorRh,
    prova: () => assert.equal(db.prepare('SELECT status FROM hr_leaves WHERE id = ?').pluck().get(F.afast), 'cancelada') });
  M.rhg.saveForm(1, admin, null, { title: 'Formulário Fictício 230', criteria: 'Qualidade\nAtendimento', scale_max: 5 });
  const ciclo = M.rhg.createCycle(1, admin, { name: 'Ciclo Fictício 230', period_start: dia(-180), period_end: dia(-1), due_date: dia(30), employee_ids: [F.colab], evaluator_user_id: 4 });
  F.avaliacao = ciclo.reviews[0].id;
  CASOS.push({ nome: 'src/rh-gestao.js getReview', run: (a) => M.rhg.getReview(1, a, F.avaliacao), sem: U(2, []), com: U(5), leitura: true, semErro404: true, // o avaliado (pessoa 5) vê a própria avaliação, sem permissão de RH
    prova: (v) => assert.equal(v.id, F.avaliacao) });
  F.coletiva = M.rhg.createCollective(1, admin, { start_date: dia(60), days: 10, employee_ids: [F.colab], small_business: 1 }).id;
  CASOS.push({ nome: 'src/rh-gestao.js cancelCollective', run: (a) => M.rhg.cancelCollective(1, a, F.coletiva, { reason: 'Cancelada (fictício)' }), sem: soVeRh, com: gestorRh,
    prova: () => assert.equal(db.prepare('SELECT status FROM hr_collective_vacations WHERE id = ?').pluck().get(F.coletiva), 'cancelada') });

  // ---- documento do cliente a partir de um arquivo recebido na conversa (src/crm/documents.js)
  F.cli = Number(db.prepare("INSERT INTO customers (company_id, type, name, phone, source, created_at, updated_at) VALUES (1, 'pf', 'Cliente Fictício 230', '5565988790230', 'manual', ?, ?)").run(t, t).lastInsertRowid);
  fs.mkdirSync(path.join(process.env.DATA_DIR, 'media'), { recursive: true });
  fs.writeFileSync(path.join(process.env.DATA_DIR, 'media', 'f230-foto.png'), PNG);
  db.prepare('INSERT OR IGNORE INTO chats (id, name, phone) VALUES (?, ?, ?)').run('5565988790230@s.whatsapp.net', 'Cliente Fictício 230', '5565988790230');
  const colsMsg = db.prepare('PRAGMA table_info(messages)').all();
  const msg = { id: 'F230MSG1', chat_id: '5565988790230@s.whatsapp.net', media_file: 'f230-foto.png', media_name: 'cnh-ficticia.png', type: 'image' };
  for (const c of colsMsg) if (c.notnull && c.dflt_value == null && !c.pk && !(c.name in msg)) msg[c.name] = /INT|REAL|NUM/i.test(c.type) ? 0 : '';
  db.prepare(`INSERT INTO messages (${Object.keys(msg).join(', ')}) VALUES (${Object.keys(msg).map(() => '?').join(', ')})`).run(...Object.values(msg));
  CASOS.push({ nome: 'src/crm/documents.js saveFromMessage', run: (a) => M.docs.saveFromMessage(1, a, F.cli, 'F230MSG1', 'cnh', null), sem: semNada, com: U(3, ['crm.ver', 'crm.editar', 'docs.ver']),
    prova: () => assert.equal(db.prepare("SELECT COUNT(*) FROM customer_documents WHERE customer_id = ? AND source = 'whatsapp'").pluck().get(F.cli), 1) });

  // ---- configuração de relatório salvo (src/bi.js): o relatório "tempo parado" é da Frota (exige "Frota: ver")
  CASOS.push({ nome: 'src/bi.js cleanConfig', run: (a) => M.bi.cleanConfig(1, a, { report_key: 'kpi_tempo_parado', columns: [], filters: [] }), sem: U(2, ['-frota.ver']), com: U(5, ['frota.ver']), leitura: true,
    prova: (v) => assert.equal(v.report_key ?? 'kpi_tempo_parado', 'kpi_tempo_parado') });
});

test('230-a: as nove funções — com dados válidos, Lion, rotinas, gateway, portal e autor vazio são recusados sem gravar', async () => {
  assert.equal(CASOS.length, 10, 'nove funções (decideOffer nos dois caminhos: recusar e aceitar)');
  for (const c of CASOS) {
    for (const m of MAQUINAS) {
      const antes = gravado();
      const r = await chamar(() => c.run(m));
      assert.ok(r.erro, `${c.nome}: ${nomeDe(m)} deveria ser recusado e passou`);
      assert.ok(proibido(r.erro), `${c.nome}: ${nomeDe(m)} deveria receber 403 e recebeu ${r.erro.status || ''} ${r.erro.code || ''} "${r.erro.message}"`);
      assert.equal(gravado(), antes, `${c.nome}: ${nomeDe(m)} foi recusado mas algo foi gravado`);
    }
  }
});

test('230-a: as nove funções — a pessoa sem a permissão é recusada sem gravar; a que já podia consegue', async () => {
  for (const c of CASOS) {
    const antes = gravado();
    const r = await chamar(() => c.run(c.sem));
    assert.ok(r.erro, `${c.nome}: a pessoa sem a permissão passou`);
    assert.ok(proibido(r.erro) || (c.semErro404 && r.erro.status === 404), `${c.nome}: a pessoa sem a permissão deveria receber 403 e recebeu ${r.erro.status || ''} ${r.erro.code || ''} "${r.erro.message}"`);
    assert.equal(gravado(), antes, `${c.nome}: a pessoa sem a permissão foi recusada mas algo foi gravado`);
  }
  for (const c of CASOS) {
    const antes = gravado();
    const r = await chamar(() => c.run(c.com));
    assert.ok(!r.erro, `${c.nome}: a pessoa que já podia foi recusada: ${r.erro?.status || ''} ${r.erro?.code || ''} "${r.erro?.message}"`);
    c.prova(r.valor);
    if (!c.leitura) assert.notEqual(gravado(), antes, `${c.nome}: a pessoa que já podia não gravou nada`);
  }
});
