// Frente 231 (P-230a, 3ª parte) — as funções que só exigiam "pessoa" por dentro (docs/ACESSO-CHAMADAS-230.md, seção 7)
// passam a exigir, por dentro, UMA das permissões das operações que as chamam (conjunto fechado tirado do mapa). Este
// teste prova, para cada uma das dez que mudaram:
//   a) CADA operação que chama continua funcionando com a SUA permissão — a pessoa do teste tem só a permissão daquela
//      operação e as outras do conjunto NEGADAS (ex.: a OS concluída por quem tem "Manutenção: editar" e não tem "Frota:
//      editar"; o contratinho encerrado por quem tem só "encerrar" do Contrato Master);
//   b) pessoa SEM nenhuma das permissões do conjunto é recusada ao chamar a função direto, e nada é gravado;
//   c) o Lion e as rotinas continuam recusados; sem autor (chamada interna) segue como antes;
//   d) os arquivos que chamam cada função são os que estavam no mapa (chamada nova em outro arquivo faz o teste falhar
//      até a permissão dela entrar no conjunto).
// createEntry e updateEntry NÃO mudaram (o motivo está em docs/ACESSO-OPERACOES-231.md).
// Dados 100% fictícios, sem servidor e sem rede. Rodar: node --test test/231-b-doze.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f231b-'));
delete process.env.SMTP_HOST; delete process.env.SMTP_URL;
const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

let db; const M = {}; let entidade;
const enviados = [];
const hoje = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const CNPJ = '11222333000181'; const CNPJ2 = '11444777000161'; const CPF = '52998224725';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const SEM = /Sem permissão|Apenas administradores/;
const SO_PESSOA = /Só uma pessoa da equipe/;
const LION = { type: 'lion' }; const ROTINA = { type: 'system' };

// todas as permissões que aparecem em algum conjunto: a pessoa "só X" tem X e as demais NEGADAS
const TODAS = ['frota.editar', 'manutencao.editar', 'fleet.editar', 'fleet.encerrar', 'solicitacoes.atender', 'assistencia.atender', 'sinistros.editar', 'sinistros.decidir', 'compras.gerenciar', 'compras.nf_entrada', 'frota.alienacao', 'frota.vender'];
let seqPessoa = 100;
const pessoas = {};
/** Pessoa com as permissões `tem` (e as de ver que a operação precisa em `ver`) e TODAS as outras dos conjuntos negadas. */
function so(nome, tem, ver = []) {
  const id = ++seqPessoa;
  const perms = [...tem, ...ver, ...TODAS.filter((p) => !tem.includes(p)).map((p) => `-${p}`)];
  db.prepare("INSERT INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', 'agent', 1, ?)").run(id, `Pessoa ${nome}`, `f231b-${nome}`, JSON.stringify(perms));
  pessoas[nome] = { type: 'user', user: db.prepare('SELECT * FROM users WHERE id = ?').get(id) };
  for (const p of TODAS) assert.equal(M.perms.can(pessoas[nome], p), tem.includes(p), `${nome}: ${p}`);
  return pessoas[nome];
}
let admin; let nenhum;
let seqCarro = 0;
const carro = (extra = {}) => { seqCarro += 1; return M.F.createVehicle(1, admin, { plate: `FTB${seqCarro % 10}${String.fromCharCode(65 + (seqCarro % 26))}${String(seqCarro).padStart(2, '0')}`, brand: 'Marca Fictícia', model: 'Modelo 231', km: 10000, ...extra }); };
const conta = (sql, ...a) => db.prepare(sql).pluck().get(...a);
/** A função chamada direto por quem não tem nenhuma permissão do conjunto: recusa (403) e a contagem não muda. */
async function recusaSemGravar(fn, sqlContagem, oQue, padrao = SEM) {
  const antes = conta(sqlContagem);
  await assert.rejects(async () => fn(), (err) => { assert.equal(err.status, 403, `${oQue}: ${err.message}`); assert.match(err.message, padrao, oQue); return true; }, oQue);
  assert.equal(conta(sqlContagem), antes, `${oQue}: a recusa não gravou nada`);
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  for (const [k, rel] of Object.entries({ perms: 'core/permissions.js', F: 'frota/store.js', ck: 'frota/checkout.js', ORD: 'frota/ordens.js', FM: 'fleet-master/store.js', B: 'frota/p170-base.js', AL: 'frota/alienacao.js', O: 'frota/os-170.js',
    DS: 'frota/desmob-170.js', DES: 'frota/desmobilizacao.js', SN: 'frota/sinistros-170.js', SIN: 'frota/sinistros.js', CP: 'compras-170.js', C: 'compras.js', LV: 'locavia-187.js', MU: 'frota/multas.js', SP: 'frota/situacao-patrimonial.js',
    store: 'portal/store.js', ASS: 'frota/assistencia.js', seg: 'crm/segmentos.js' })) M[k] = await import(`../src/${rel}`);
  (await import('../src/core/migrate.js')).runMigrations();
  await M.FM.loadFrota();
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (1, 'Administrador 231', 'f231b-adm', 'x', 'admin', 1)").run();
  db.prepare("UPDATE users SET role = 'admin' WHERE id = 1").run();
  admin = { type: 'user', user: db.prepare('SELECT * FROM users WHERE id = 1').get() };
  nenhum = so('nenhum', [], ['frota.ver', 'manutencao.ver', 'fleet.ver', 'sinistros.ver', 'solicitacoes.ver', 'assistencia.ver', 'financeiro.ver']);
  M.store.setNotifier({ whatsapp: async (phone, text) => { enviados.push({ phone, text }); }, staff: () => {} });
  const t = Math.floor(Date.now() / 1000);
  db.prepare('UPDATE legal_entities SET is_default = 0 WHERE company_id = 1').run();
  entidade = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'Locadora Fictícia 231 Ltda', 'Fictícia', ?, 1, 1, ?, ?)").run(CNPJ, t, t).lastInsertRowid);
});
after(() => { try { db.close(); } catch { /* já fechado */ } fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

test('231-b addService: a rota da Frota ("Frota: editar") e a conclusão da OS ("Manutenção: editar") continuam; sem nenhuma das duas → recusado', async () => {
  const frota = so('frota-servico', ['frota.editar'], ['frota.ver']);
  const mec = so('mecanico', ['manutencao.editar'], ['frota.ver', 'manutencao.ver']);
  const v = carro();
  const n = () => conta('SELECT COUNT(*) FROM fleet_services WHERE vehicle_id = ?', v.id);
  M.F.addService(1, frota, v.id, { kind: 'preventiva', status: 'feita', date: hoje(), cost: '120,00', description: 'Troca de óleo (fictício 231)' });
  assert.equal(n(), 1, 'manutenção lançada pela Frota');
  const os1 = M.ORD.createOrder(1, mec, { vehicle_id: v.id, kind: 'corretiva', problem: 'Pastilhas (fictício 231)' });
  db.prepare("UPDATE fleet_work_orders SET status = 'em_execucao', approved_total_cents = 10000, started_date = opened_date WHERE id = ?").run(os1.id);
  assert.equal(M.ORD.finish(1, mec, os1.id, { final_cost: '100,00', km: 10020 }).status, 'concluida');
  assert.equal(n(), 2, 'a conclusão da OS registrou a manutenção no carro');
  const corpo = { kind: 'outro', status: 'feita', date: hoje(), description: 'x' };
  await recusaSemGravar(() => M.F.addService(1, nenhum, v.id, corpo), 'SELECT COUNT(*) FROM fleet_services', 'addService sem permissão');
  await recusaSemGravar(() => M.F.addService(1, LION, v.id, corpo), 'SELECT COUNT(*) FROM fleet_services', 'addService pelo Lion', SO_PESSOA);
  await recusaSemGravar(() => M.F.addService(1, ROTINA, v.id, corpo), 'SELECT COUNT(*) FROM fleet_services', 'addService por rotina', SO_PESSOA);
});

test('231-b startUse e endUse: saída/devolução pela Frota e pelo Contrato Master (movimentar, substituir, encerrar) continuam, cada um com a sua permissão', async () => {
  const frota = so('frota-uso', ['frota.editar'], ['frota.ver']);
  const fleetEd = so('fleet-editar', ['fleet.editar'], ['fleet.ver', 'frota.ver']);
  const fleetEnc = so('fleet-encerrar', ['fleet.encerrar'], ['fleet.ver', 'frota.ver']);
  const usos = (id) => db.prepare('SELECT * FROM fleet_uses WHERE vehicle_id = ? ORDER BY id').all(id);
  // Frota: saída (rota POST /veiculos/:id/saida → startLinkedUse → startUse) e devolução (rota → endUse)
  const v1 = carro();
  M.ck.startLinkedUse(1, frota, v1.id, { kind: 'uso_interno', start_date: hoje(), customer_name: 'Uso interno (fictício 231)', km_out: 10000 });
  assert.equal(usos(v1.id).length, 1, 'saída registrada pela Frota');
  M.F.endUse(1, frota, usos(v1.id)[0].id, { returned_at: hoje(), km_in: 10050 });
  assert.ok(usos(v1.id)[0].returned_at, 'devolução registrada pela Frota');
  // Contrato Master: gerar contratinho com movimentação (startUse), devolução pela movimentação (endUse), por quem tem só "fleet.editar"
  const contratinho = (v, numero) => {
    const m = M.FM.createMaster(1, admin, { number: numero, entity_id: entidade, kind: 'fleet', customer_name: 'Cliente Frota Fictício 231', customer_doc: CNPJ2, renewal_type: 'mes_cheio' });
    M.FM.addChild(1, admin, 'itens', m.id, { model_name: 'Modelo 231', qty: 1, period_cents: 300000, km_cents: 0, franchise_km: 0, pickup_location: 'Matriz' });
    const item = M.FM.masterDetail(1, admin, m.id).itens[0];
    M.FM.addChild(1, admin, 'veiculos', item.id, { plate: v.plate });
    return { m, veiculos: M.FM.masterDetail(1, admin, m.id).itens[0].vehicles.map((x) => x.id) };
  };
  const v2 = carro(); const k2 = contratinho(v2, 23101);
  const c2 = M.FM.generateContracts(1, fleetEd, k2.m.id, { start_at: '2026-06-01T10:00', vehicles: k2.veiculos, gerar_movimentacao: 1, movement_at: '2026-06-01T10:00' }).created[0];
  const linha = (id) => db.prepare('SELECT * FROM fm_contracts WHERE id = ?').get(id);
  assert.ok(linha(c2).fleet_use_id, 'gerar o contratinho com movimentação abriu a locação na Frota (startUse com "fleet.editar")');
  assert.equal(usos(v2.id).length, 1);
  M.FM.moveVehicle(1, fleetEd, c2, { tipo: 'entrada', at: '2026-06-10T10:00', km: 10400 });
  assert.ok(usos(v2.id)[0].returned_at, 'a devolução pela movimentação fechou a locação na Frota (endUse com "fleet.editar")');
  // substituir: devolve o carro velho (endUse) e sai com o novo (startUse)
  const v3 = carro(); const v3b = carro({ km: 900 }); const k3 = contratinho(v3, 23102);
  const c3 = M.FM.generateContracts(1, fleetEd, k3.m.id, { start_at: '2026-06-01T10:00', vehicles: k3.veiculos, gerar_movimentacao: 1, movement_at: '2026-06-01T10:00' }).created[0];
  M.FM.substituteVehicle(1, fleetEd, c3, { plate: v3b.plate, reason: 'Carro foi para a oficina (fictício 231)', at: '2026-06-10T10:00', old_km: 10600, new_km: 900 });
  assert.ok(usos(v3.id)[0].returned_at, 'a troca devolveu o carro antigo (endUse)');
  assert.equal(usos(v3b.id).length, 1, 'a troca registrou a saída do carro novo (startUse)');
  assert.equal(usos(v3b.id)[0].returned_at, null);
  // encerrar: só "fleet.encerrar" (sem "fleet.editar" e sem "frota.editar") fecha a locação na Frota
  M.FM.closeContract(1, fleetEnc, c3, { returned_at: '2026-06-20T10:00', return_km: 1500, reason: 'Devolução ao fim do uso (fictício 231)' });
  assert.equal(linha(c3).status, 'fechado');
  assert.ok(usos(v3b.id)[0].returned_at, 'o encerramento fechou a locação na Frota (endUse com "fleet.encerrar")');
  // quem só encerra não registra SAÍDA (não é operação dele) — e quem não tem nenhuma é recusado nas duas
  const v4 = carro();
  const corpo = { kind: 'uso_interno', start_date: hoje(), customer_name: 'x' };
  await recusaSemGravar(() => M.F.startUse(1, fleetEnc, v4.id, corpo), 'SELECT COUNT(*) FROM fleet_uses', 'startUse só com "fleet.encerrar"');
  await recusaSemGravar(() => M.F.startUse(1, nenhum, v4.id, corpo), 'SELECT COUNT(*) FROM fleet_uses', 'startUse sem permissão');
  await recusaSemGravar(() => M.F.startUse(1, LION, v4.id, corpo), 'SELECT COUNT(*) FROM fleet_uses', 'startUse pelo Lion', SO_PESSOA);
  M.F.startUse(1, frota, v4.id, corpo);
  const aberto = usos(v4.id)[0];
  await recusaSemGravar(() => M.F.endUse(1, nenhum, aberto.id, { returned_at: hoje() }), 'SELECT COUNT(*) FROM fleet_uses WHERE returned_at IS NOT NULL', 'endUse sem permissão');
  await recusaSemGravar(() => M.F.endUse(1, ROTINA, aberto.id, { returned_at: hoje() }), 'SELECT COUNT(*) FROM fleet_uses WHERE returned_at IS NOT NULL', 'endUse por rotina', SO_PESSOA);
});

test('231-b createDrafts: OC, NF de entrada, alienação (parcelas e quitação), venda, OS e sinistro geram rascunho cada um com a sua permissão', async () => {
  const rasc = (origin, id) => db.prepare("SELECT * FROM p170_fin_drafts WHERE origin = ? AND origin_id = ? AND status = 'rascunho'").all(origin, id);
  // ordem de compra — "compras.gerenciar"
  const comprador = so('comprador', ['compras.gerenciar'], ['compras.solicitar']);
  const p = M.C.createPurchase(1, admin, { title: 'Pneus (fictício 231)', items: [{ description: 'Pneu 175/70', qty: 4, unit: '300' }] });
  const item = M.CP.purchaseExtra(1, admin, p.id).items[0];
  const cot = M.C.addQuote(1, admin, p.id, { supplier_name: 'Pneus Fictícios SA', supplier_doc: CNPJ, prices: { [item.id]: '280' } }).quotes[0];
  M.C.chooseQuote(1, admin, p.id, cot.id, {}); M.C.submit(1, admin, p.id);
  const d0 = M.C.purchaseDetail(1, admin, p.id);
  M.C.approve(1, admin, p.id, { rev: d0.rev, total_cents: d0.total_cents }); M.C.issueOrder(1, admin, p.id, {});
  M.CP.setPoPayments(1, admin, p.id, { payments: [{ method: 'boleto', value: '1120', installments: 1, first_due: '2027-01-15' }] });
  M.CP.generatePoPayables(1, comprador, p.id);
  assert.equal(rasc('ordem_compra', p.id).length, 1, 'rascunho da OC');
  // NF de entrada — "compras.nf_entrada"
  const fiscal = so('nf-entrada', ['compras.nf_entrada']);
  const chave = (() => { const k = `412612${CNPJ}55001${String(231).padStart(9, '0')}112345678`; return k + M.B.nfeKeyDv(k); })();
  const nf = M.CP.createNf(1, fiscal, { number: '231', series: '1', supplier_doc: CNPJ, supplier_name: 'Autopeças Fictícias', issue_date: '2026-12-01', entry_date: '2026-12-02', doc_value: '1000', access_key: chave, model: '55', freight_mode: 'cif',
    items: [{ description: 'Pastilha', qty: 2, unit: '500', cfop: '1556' }], payments: [{ method: 'boleto', value: '1000', installments: 1, first_due: '2026-12-30' }] });
  M.CP.generateNfPayables(1, fiscal, nf.id);
  assert.equal(rasc('nf_entrada', nf.id).length, 1, 'rascunho da NF de entrada');
  // alienação: parcelas e quitação — "frota.alienacao"
  const banco = so('alienacao', ['frota.alienacao'], ['frota.ver']);
  const va = carro();
  const tp = M.AL.saveType(1, banco, null, { name: 'CDC fictício 231', nature_principal: 'Financiamento de veículos', nature_interest: 'Juros de financiamento' });
  const ct = M.AL.createContract(1, banco, { type_id: tp.id, number: 'CT-231-B', amortization: 'price', supplier_doc: CNPJ, supplier_name: 'Banco Fictício 231', n_installments: 3, first_due: '2027-01-10', start_date: '2026-12-10', payment_method: 'boleto', rate: '1',
    vehicles: [{ vehicle_id: va.id, value: '60000' }] });
  M.AL.generatePayments(1, banco, ct.id);
  assert.equal(rasc('alienacao', ct.id).length, 3, 'rascunhos das parcelas');
  M.AL.payoff(1, banco, ct.id, { date: '2027-03-01', value: '40000' });
  assert.deepEqual(rasc('alienacao', ct.id).map((x) => x.label), ['Quitação'], 'rascunho da quitação');
  // venda de veículo — "frota.vender" (sem "frota.editar")
  const vendedor = so('vendedor', ['frota.vender'], ['frota.ver']);
  const vv = carro({ km: 80000 });
  const d = M.DES.createDisposal(1, admin, { vehicle_id: vv.id, reason: 'venda', motive: 'Idade (fictício 231)' });
  M.DS.updateDisposal(1, admin, d.id, { conf_equip: 1, conf_check: 1, pend_multas: 1, remocao_equip: 1, restricao_vendas: 1 });
  M.DS.releaseForSale(1, admin, d.id, { justification: 'Conferido (fictício 231)' });
  const venda = M.DS.createSale(1, admin, { customer_doc: CPF, customer_name: 'Comprador Fictício 231', sale_date: hoje(), items: [{ vehicle_id: vv.id, value: '40000' }], payments: [{ method: 'pix', value: '40000', first_due: hoje() }] });
  assert.equal(M.DS.approveSale(1, vendedor, venda.id, { confirm_cents: 4000000 }).status, 'aprovada');
  assert.equal(rasc('venda_veiculo', venda.id).length, 1, 'rascunho do recebível da venda');
  // OS — "manutencao.editar"
  const mec = so('mecanico-os', ['manutencao.editar'], ['frota.ver', 'manutencao.ver']);
  const vo = carro();
  const w = M.ORD.createOrder(1, mec, { vehicle_id: vo.id, kind: 'corretiva', km: '10100', problem: 'Revisão (fictício 231)', supplier_name: 'Oficina Fictícia', supplier_doc: CNPJ });
  M.O.updateOsExtra(1, mec, w.id, { maint_type: 'externa' });
  M.O.setItemsFull(1, mec, w.id, [{ product_type: 'material', description: 'Para-choque', qty: 1, unit: '650' }]);
  M.O.setPayments(1, mec, w.id, { payments: [{ method: 'boleto', value: '650', installments: 2 }], fin_first_due: '2027-01-05' });
  M.ORD.submitQuote(1, mec, w.id);
  M.ORD.approve(1, admin, w.id, { rev: M.ORD.orderDetail(1, admin, w.id).rev, confirm_cents: M.ORD.orderDetail(1, admin, w.id).total_cents });
  M.O.generatePayables(1, mec, w.id);
  assert.equal(rasc('os', w.id).length, 2, 'rascunhos da OS');
  // faturamento do sinistro — "sinistros.decidir"
  const decide = so('sinistro-decide', ['sinistros.decidir'], ['sinistros.ver', 'frota.ver']);
  const vs = carro();
  const sin = M.SIN.createClaim(1, admin, { vehicle_id: vs.id, kind: 'colisao', occurred_date: hoje(), description: 'Colisão leve (fictício 231)' });
  const fb = M.SN.addBilling(1, decide, sin.id, { target: 'terceiro', name: 'Terceiro Fictício', doc: CPF, value: '1000', due_date: hoje(), confirm_cents: 100000 });
  assert.equal(fb.billings[0].draft_status, 'rascunho', 'rascunho do faturamento do sinistro');
  // direto, sem nenhuma das permissões (nem com "Frota: editar", que não gera rascunho em operação nenhuma): recusado
  const lista = [{ seq: 1, label: 'x', audience: 'cliente', doc: CPF, name: 'x', description: 'x', amount_cents: 100, due_date: hoje() }];
  const soFrota = so('frota-sem-rascunho', ['frota.editar'], ['frota.ver']);
  for (const [quem, nome, padrao] of [[nenhum, 'sem permissão', SEM], [soFrota, 'só com "Frota: editar"', SEM], [LION, 'Lion', SO_PESSOA], [ROTINA, 'rotina', SO_PESSOA]]) {
    await recusaSemGravar(() => M.B.createDrafts(1, quem, 'venda_veiculo', venda.id, lista), 'SELECT COUNT(*) FROM p170_fin_drafts', `createDrafts — ${nome}`, padrao);
  }
  assert.deepEqual([...M.B.PERMS_RASCUNHO_231].sort(), ['compras.gerenciar', 'compras.nf_entrada', 'frota.alienacao', 'frota.vender', 'manutencao.editar', 'sinistros.decidir']);
  // guardado para o teste dos anexos
  M._ = { p, nf, venda, d, fiscal, comprador };
});

test('231-b addFile: anexo de venda/desmobilização e de multa ("Frota: editar"), NF de entrada e XML importado, ordem de compra — cada um com a sua permissão', async () => {
  const { p, nf, venda, d, fiscal, comprador } = M._;
  const frota = so('frota-anexo', ['frota.editar'], ['frota.ver']);
  const arq = (nome = 'anexo-ficticio.pdf') => ({ buffer: PDF, originalname: nome });
  const n = (kind, id) => conta('SELECT COUNT(*) FROM p170_files WHERE kind = ? AND ref_id = ? AND removed_at IS NULL', kind, id);
  // rota POST /anexos/:kind/:id — a permissão é a do tipo (FILE_RULES de src/frota/p170-routes.js)
  M.B.addFile(1, frota, 'venda', venda.id, arq()); assert.equal(n('venda', venda.id), 1);
  M.B.addFile(1, frota, 'desmobilizacao', d.id, arq()); assert.equal(n('desmobilizacao', d.id), 1);
  M.B.addFile(1, fiscal, 'nf_entrada', nf.id, arq()); assert.equal(n('nf_entrada', nf.id), 1);
  M.B.addFile(1, comprador, 'ordem_compra', p.id, arq()); assert.equal(n('ordem_compra', p.id), 1);
  // importação do XML da NF-e — "compras.nf_entrada"
  const k = (() => { const x = `412612${CNPJ2}55001${String(778).padStart(9, '0')}112345678`; return x + M.B.nfeKeyDv(x); })();
  const xml = `<?xml version="1.0" encoding="UTF-8"?><nfeProc><NFe><infNFe Id="NFe${k}" versao="4.00"><ide><natOp>Venda de mercadoria</natOp><mod>55</mod><serie>1</serie><nNF>778</nNF><dhEmi>2026-12-10T10:00:00-03:00</dhEmi></ide>
<emit><CNPJ>${CNPJ2}</CNPJ><xNome>Distribuidora Ficticia</xNome></emit><dest><CNPJ>${CNPJ}</CNPJ></dest>
<det nItem="1"><prod><cProd>P1</cProd><xProd>Filtro de oleo</xProd><NCM>84212300</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>10.0000</qCom><vUnCom>25.00</vUnCom><vProd>250.00</vProd></prod>
<imposto><ICMS><ICMS00><orig>0</orig><CST>00</CST><vBC>250.00</vBC><pICMS>18.00</pICMS><vICMS>45.00</vICMS></ICMS00></ICMS></imposto></det>
<total><ICMSTot><vNF>250.00</vNF><vDesc>0.00</vDesc><vFrete>0.00</vFrete><vOutro>0.00</vOutro><vSeg>0.00</vSeg></ICMSTot></total><transp><modFrete>1</modFrete></transp>
<cobr><dup><nDup>001</nDup><dVenc>2027-01-10</dVenc><vDup>250.00</vDup></dup></cobr></infNFe></NFe></nfeProc>`;
  const imp = M.CP.importXml(1, fiscal, { buffer: Buffer.from(xml), originalname: 'nfe-ficticia.xml' });
  assert.equal(imp.files.length, 1, 'o XML importado ficou anexado à nota');
  // anexo da multa (rota POST /api/locavia-187/multas/:id/anexos) — "Frota: editar"
  const multa = M.MU.createFine(1, admin, { plate: carro().plate, infraction_date: hoje(), ait: 'AIT231B001', amount: '100,00' });
  assert.equal(M.LV.addFineFile(1, frota, multa.id, arq('notificacao-ficticia.pdf'), {}).files.length, 1, 'anexo da multa');
  // direto, sem nenhuma das três permissões (nem quem só vende, que anexa em operação nenhuma)
  const vendedor = so('vendedor-sem-anexo', ['frota.vender'], ['frota.ver']);
  for (const [quem, nome, padrao] of [[nenhum, 'sem permissão', SEM], [vendedor, 'só com "Frota: vender"', SEM], [LION, 'Lion', SO_PESSOA], [ROTINA, 'rotina', SO_PESSOA]]) {
    await recusaSemGravar(() => M.B.addFile(1, quem, 'venda', venda.id, arq()), 'SELECT COUNT(*) FROM p170_files', `addFile — ${nome}`, padrao);
  }
  assert.deepEqual([...M.B.PERMS_ANEXO_231].sort(), ['compras.gerenciar', 'compras.nf_entrada', 'frota.editar']);
});

test('231-b marcarSituacao: desmobilização e liberação para venda ("Frota: editar") e sinistro de roubo ("Sinistros: editar") continuam mudando a situação do carro', async () => {
  const frota = so('frota-situacao', ['frota.editar'], ['frota.ver']);
  const sinistros = so('sinistros-editar', ['sinistros.editar'], ['sinistros.ver', 'frota.ver']);
  const status = (id) => conta('SELECT status FROM fleet_vehicles WHERE id = ?', id);
  // desmobilização por perda total (createDisposal → marcarSituacao)
  const v1 = carro();
  M.DES.createDisposal(1, frota, { vehicle_id: v1.id, reason: 'perda_total', motive: 'Perda total (fictício 231)' });
  assert.equal(status(v1.id), M.SP.situacaoDoMotivo('perda_total'));
  // liberar para venda (releaseForSale → marcarSituacao)
  const v2 = carro({ km: 90000 });
  const d = M.DES.createDisposal(1, frota, { vehicle_id: v2.id, reason: 'venda', motive: 'Idade (fictício 231)' });
  M.DS.updateDisposal(1, frota, d.id, { conf_equip: 1, conf_check: 1, pend_multas: 1, remocao_equip: 1, restricao_vendas: 1 });
  assert.match(M.DS.releaseForSale(1, frota, d.id, { justification: 'Conferido (fictício 231)' }).situacao_locavia, /À venda/);
  assert.equal(status(v2.id), 'a_venda');
  // sinistro com tipo "roubo" (updateExtra → marcarSituacao) por quem tem só "Sinistros: editar"
  const v3 = carro();
  const c = M.SIN.createClaim(1, sinistros, { vehicle_id: v3.id, kind: 'roubo_furto', occurred_date: hoje(), description: 'Roubo (fictício 231)', police_report: 'BO-231' });
  const tp = M.SN.saveType(1, admin, null, { name: 'Roubo fictício 231', is_theft: 1 });
  M.SN.updateExtra(1, sinistros, c.id, { claim_type_id: tp.id });
  assert.equal(status(v3.id), 'roubado');
  // direto: sem nenhuma das duas → recusado e o carro fica como estava; sem autor (chamada interna) segue como antes
  const v4 = carro();
  for (const [quem, nome, padrao] of [[nenhum, 'sem permissão', SEM], [LION, 'Lion', SO_PESSOA], [ROTINA, 'rotina', SO_PESSOA]]) {
    assert.throws(() => M.SP.marcarSituacao(1, v4.id, 'a_venda', { origem: 'teste', actor: quem }), (err) => { assert.equal(err.status, 403); assert.match(err.message, padrao, nome); return true; });
    assert.equal(status(v4.id), 'disponivel', `${nome}: o carro não mudou`);
  }
  assert.equal(M.SP.marcarSituacao(1, v4.id, 'a_venda', { origem: 'teste' }), true, 'sem autor: como antes');
  assert.equal(status(v4.id), 'a_venda');
});

test('231-b solicitações: abrir em nome do cliente, responder e alterar — pelas Solicitações, pela Frota (aviso de multa) e pela Assistência 24h (nota interna)', async () => {
  const atende = so('atende', ['solicitacoes.atender'], ['solicitacoes.ver']);
  const frota = so('frota-multa', ['frota.editar'], ['frota.ver']);
  const assist = so('assistencia', ['assistencia.atender'], ['assistencia.ver', 'frota.ver']);
  const nSol = 'SELECT COUNT(*) FROM portal_requests'; const nEv = 'SELECT COUNT(*) FROM portal_events';
  // staffCreateRequest: rota das solicitações ("atender") e aviso de multa da Frota ("Frota: editar", sem "atender")
  const pelaEquipe = await M.store.staffCreateRequest(1, atende, { type: 'documentos', name: 'Cliente Fictício 231', doc: CPF, phone: '65988792321', email: 'cliente231b@exemplo.test', doc_kind: 'Recibo de pagamento', details: 'Pedido fictício' }, []);
  assert.match(pelaEquipe.protocol, /^SOL-/);
  const multa = M.MU.createFine(1, admin, { plate: carro().plate, infraction_date: hoje(), ait: 'AIT231B002', amount: '130,00', customer_name: 'Condutor Fictício 231', phone: '65988792322', doc: CPF });
  const aviso = await M.MU.askCustomer(1, frota, multa.id, M.store.staffCreateRequest, { notify: false });
  assert.match(aviso.protocol, /^SOL-/);
  assert.equal(conta('SELECT portal_request_id FROM fleet_fines WHERE id = ?', multa.id), conta('SELECT id FROM portal_requests WHERE protocol = ?', aviso.protocol));
  const corpoSol = { type: 'documentos', name: 'x', doc: CPF, phone: '65988792329', doc_kind: 'Recibo de pagamento', details: 'x' };
  for (const [quem, nome, padrao] of [[nenhum, 'sem permissão', SEM], [assist, 'só com a Assistência 24h', SEM], [LION, 'Lion', SO_PESSOA], [ROTINA, 'rotina', SO_PESSOA]]) {
    await recusaSemGravar(() => M.store.staffCreateRequest(1, quem, corpoSol, []), nSol, `staffCreateRequest — ${nome}`, padrao);
  }
  // staffMessage: resposta pelas Solicitações; nota interna da Assistência 24h ao abrir o chamado (sem "atender")
  const sol = db.prepare("INSERT INTO portal_requests (company_id, audience, type, status, priority, name, phone, doc, plate, summary, data, due_at, access_key_hash, page, unread, created_at, updated_at, protocol) VALUES (1, 'cliente', 'assistencia', 'nova', 'urgente', 'Cliente Assistência 231', '65988792323', ?, NULL, 'Pneu furado', ?, ?, 'x', 'site', 1, ?, ?, 'SOL-231B-1')")
    .run(CPF, JSON.stringify({ problem: 'Pneu furado', location: 'Av. Fictícia, Cuiabá', can_drive: 'nao' }), Math.floor(Date.now() / 1000) + 7200, Math.floor(Date.now() / 1000), Math.floor(Date.now() / 1000)).lastInsertRowid;
  const chamado = await M.ASS.openFromPortal(1, assist, sol, {});
  assert.ok(chamado.id, 'a Assistência abriu o chamado');
  assert.equal(conta("SELECT COUNT(*) FROM portal_events WHERE request_id = ? AND kind = 'nota' AND internal = 1 AND user_id = ?", sol, assist.user.id), 1, 'a nota interna do chamado entrou na solicitação (como antes), por quem tem só a Assistência 24h');
  await M.store.staffMessage(1, atende, sol, { text: 'Estamos a caminho (fictício 231)' });
  assert.equal(conta("SELECT COUNT(*) FROM portal_events WHERE request_id = ? AND kind = 'mensagem' AND user_id = ?", sol, atende.user.id), 1, 'resposta pelas Solicitações');
  // a mensagem "pela solicitação" da Assistência continua exigindo também "atender solicitações" (regra de antes)
  await recusaSemGravar(() => M.ASS.recordMessage(1, assist, chamado.id, { via: 'solicitacao', text: 'x' }), nEv, 'mensagem pela solicitação sem "atender"');
  for (const [quem, nome, padrao] of [[nenhum, 'sem permissão', SEM], [frota, 'só com "Frota: editar"', SEM], [LION, 'Lion', SO_PESSOA], [ROTINA, 'rotina', SO_PESSOA]]) {
    await recusaSemGravar(() => M.store.staffMessage(1, quem, sol, { text: 'x' }), nEv, `staffMessage — ${nome}`, padrao);
  }
  // updateRequest: a rota (assumir, mudar a situação) e a resposta COM mudança de situação — "atender solicitações"
  await M.store.updateRequest(1, atende, sol, { status: 'aguardando_cliente' });
  assert.equal(conta('SELECT status FROM portal_requests WHERE id = ?', sol), 'aguardando_cliente');
  await M.store.staffMessage(1, atende, sol, { text: 'Resolvido (fictício 231)', status: 'resolvida' });
  assert.equal(conta('SELECT status FROM portal_requests WHERE id = ?', sol), 'resolvida', 'a resposta com mudança de situação (staffMessage → updateRequest) continua');
  for (const [quem, nome, padrao] of [[nenhum, 'sem permissão', SEM], [assist, 'só com a Assistência 24h', SEM], [frota, 'só com "Frota: editar"', SEM], [LION, 'Lion', SO_PESSOA], [ROTINA, 'rotina', SO_PESSOA]]) {
    await recusaSemGravar(() => M.store.updateRequest(1, quem, sol, { status: 'em_andamento' }), "SELECT COUNT(*) FROM portal_requests WHERE status = 'em_andamento'", `updateRequest — ${nome}`, padrao);
  }
});

test('231-b markUsedInBroadcast: só administrador — a mesma regra de broadcastAudience, por onde as três operações passam antes', async () => {
  const s = M.seg.createSegment(1, admin, { name: 'Segmento Fictício 231-b', filters: {} });
  M.seg.markUsedInBroadcast(1, admin, s.id, 231);
  assert.ok(conta('SELECT last_used_at FROM crm_segments WHERE id = ?', s.id) > 0);
  // quem não é administrador é recusado nas DUAS (por isso ninguém que hoje chega a markUsedInBroadcast perde nada)
  const tudo = { type: 'user', user: { ...nenhum.user, id: 9001, permissions: JSON.stringify(Object.keys(M.perms.PERMISSIONS)) } };
  const superNaoAdm = { type: 'user', user: { ...nenhum.user, id: 9002, is_superadmin: 1 } };
  for (const [quem, nome] of [[nenhum, 'sem permissão'], [tudo, 'atendente com todas as permissões'], [superNaoAdm, 'superadministrador que não é administrador da empresa']]) {
    assert.throws(() => M.seg.broadcastAudience(1, quem, s.id), (err) => err.status === 403, `broadcastAudience recusa ${nome}`);
    await recusaSemGravar(() => M.seg.markUsedInBroadcast(1, quem, s.id, 231), "SELECT COUNT(*) FROM audit_log WHERE action = 'crm.segmento_usado_disparo'", `markUsedInBroadcast — ${nome}`);
  }
  await recusaSemGravar(() => M.seg.markUsedInBroadcast(1, LION, s.id, 231), "SELECT COUNT(*) FROM audit_log WHERE action = 'crm.segmento_usado_disparo'", 'markUsedInBroadcast — Lion', SO_PESSOA);
  // as três operações que chamam passam por broadcastAudience ANTES de marcar o uso
  for (const [arq, n] of [['src/server.js', 2], ['src/marketing-crescimento.js', 1]]) {
    const txt = fs.readFileSync(path.join(RAIZ, arq), 'utf8');
    const marcas = [...txt.matchAll(/markUsedInBroadcast\(/g)].map((m) => m.index).filter((i) => !/import[^;]*$/.test(txt.slice(Math.max(0, i - 200), i).split('\n').at(-1)));
    assert.equal(marcas.length, n, `${arq}: pontos que marcam o uso`);
    for (const i of marcas) assert.ok(/broadcastAudience\(|bcFields\(/.test(txt.slice(Math.max(0, i - 3500), i)), `${arq}: broadcastAudience vem antes de markUsedInBroadcast`);
  }
});

test('231-b os arquivos que chamam cada função são os do mapa (chamada nova tem de entrar no conjunto de permissões)', () => {
  const arquivos = [];
  (function andar(dir) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) andar(p); else if (/\.m?js$/.test(e.name)) arquivos.push(p); } })(path.join(RAIZ, 'src'));
  const chamam = (re, fora) => arquivos.filter((p) => path.relative(RAIZ, p).split(path.sep).join('/') !== fora && re.test(fs.readFileSync(p, 'utf8'))).map((p) => path.relative(RAIZ, p).split(path.sep).join('/')).sort();
  const ESPERADO = {
    'addService (frota/store.js)': [/\b(f|frota|frotaMod)\.addService\(/, 'src/frota/store.js', ['src/frota/ordens.js', 'src/frota/routes.js']],
    'startUse (frota/store.js)': [/\b(f|frota|frotaMod)\.startUse\(/, 'src/frota/store.js', ['src/fleet-master/store.js', 'src/frota/checkout.js']],
    'endUse (frota/store.js)': [/\b(f|frota|frotaMod)\.endUse\(/, 'src/frota/store.js', ['src/fleet-master/store.js', 'src/frota/routes.js']],
    'createDrafts (frota/p170-base.js)': [/\bB\.createDrafts\(/, 'src/frota/p170-base.js', ['src/compras-170.js', 'src/frota/alienacao.js', 'src/frota/desmob-170.js', 'src/frota/os-170.js', 'src/frota/sinistros-170.js']],
    'addFile (frota/p170-base.js)': [/\bB\.addFile\(/, 'src/frota/p170-base.js', ['src/compras-170.js', 'src/frota/p170-routes.js', 'src/locavia-187.js']],
    'marcarSituacao': [/(?<!function )\bmarcarSituacao\(/, 'src/frota/situacao-patrimonial.js', ['src/frota/desmob-170.js', 'src/frota/desmobilizacao.js', 'src/frota/sinistros-170.js']],
    'staffMessage (portal/store.js)': [/\bstaffMessage\(/, 'src/portal/store.js', ['src/frota/assistencia.js', 'src/portal/routes.js']],
    'staffCreateRequest (portal/store.js)': [/(store\.staffCreateRequest\(|, staffCreateRequest, )/, 'src/portal/store.js', ['src/frota/routes.js', 'src/portal/routes.js']],
    'updateRequest (portal/store.js)': [/\bstore\.updateRequest\(/, 'src/portal/store.js', ['src/portal/routes.js']],
    'markUsedInBroadcast (crm/segmentos.js)': [/markUsedInBroadcast\(/, 'src/crm/segmentos.js', ['src/marketing-crescimento.js', 'src/server.js']],
  };
  for (const [nome, [re, fora, esperado]] of Object.entries(ESPERADO)) assert.deepEqual(chamam(re, fora), esperado, `quem chama ${nome}`);
});
