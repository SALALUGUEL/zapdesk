// Frente 157 — teste de ponta a ponta (servidor de verdade, só HTTP com cookie de sessão), jornadas 3, 4 e 6:
//  3) locação de balcão → multa lançada pela placa e data → o sistema identifica quem estava com o carro → condutor
//     informado e indicado ao órgão → repasse: "cobrar do cliente" → cobrança no Financeiro ligada à multa → baixa →
//     multa "cliente pagou"; o site do cliente mostra a cobrança uma vez só (a multa ligada não aparece em dobro);
//  4) OS de manutenção (quem edita não aprova) concluída com conta a pagar → custo no carro → seguro da APÓLICE (parte do
//     carro, dia a dia) + IPVA do documento do carro + PNEU montado → Rentabilidade do carro, com o mesmo valor na
//     Precificação da categoria (cada parte do custo = valor da Rentabilidade ÷ dias na frota × 30), sem contar a conta a
//     pagar da OS de novo;
//  6) isolamento multiempresa em cada passo: o administrador de outra empresa não lê nem altera nada (403/404).
// Sem rede. Nenhum dado real (CPF/CNPJ de teste com dígito válido). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { subir, ok, negado, DAY, nowS, isoDay, modulosNoMesmoBanco } from './e2e-servidor.js';
import { fixarRelogio } from './apoio-relogio.js';

// 189: RELÓGIO FIXO (test/apoio-relogio.js), neste processo e no servidor que ele sobe. A jornada 4b confere "janeiro a
// novembro DESTE ano" e a janela de 180 dias até hoje com a apólice e o IPVA do ano: só fecha a conta com o "hoje" em
// dezembro. De 1º de janeiro a 30 de novembro de cada ano o teste falhava sem defeito no código.
fixarRelogio('2026-12-22T10:00:00-04:00');

let S, adm, frotista, gestor, fat, outra;
const X = {};
const hoje = isoDay(nowS());
const CPF = '52998224725';
const ANO = hoje.slice(0, 4);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const linha = (r) => r.list.find((x) => x.id === X.v.id);
const rent = async (de, ate, c = gestor) => linha(ok(await S.get(`/api/frota/rentabilidade?de=${de}&ate=${ate}`, c)));

before(async () => {
  S = await subir('157-frota');
  S.empresa(2, 'Outra Locadora 157');
  S.user('frotista', { perms: ['frota.ver', 'frota.editar', 'manutencao.ver', 'manutencao.editar', 'financeiro.ver', 'financeiro.editar'] });
  S.user('gestor', { perms: ['frota.ver', 'manutencao.ver', 'manutencao.aprovar', 'sinistros.ver', 'sinistros.editar', 'financeiro.ver', 'painel.ver', 'precos.ver'] });
  S.user('faturista', { perms: ['financeiro.ver', 'financeiro.editar'] });
  S.user('outra', { role: 'admin', company: 2 });
  adm = await S.login('admin', 'admin123');
  [frotista, gestor, fat, outra] = await Promise.all(['frotista', 'gestor', 'faturista', 'outra'].map((u) => S.login(u)));
  X.v = ok(await S.post('/api/frota/veiculos', { plate: 'QTF2B57', brand: 'Fiat', model: 'Mobi', year: 2025, km: 20000, category: 'Popular', purchase: '60.000,00', purchase_date: `${Number(ANO) - 1}-06-01` }, frotista));
});
after(() => S?.stop());

test('jornada 3: multa → identificação de quem estava com o carro → condutor indicado → cobrança → baixa (outra empresa: 404)', async () => {
  const use = ok(await S.post(`/api/frota/veiculos/${X.v.id}/saida`, { kind: 'locacao', customer_name: 'Cliente Teste 157', doc: CPF, phone: '65999998888', km_out: 20000, start_date: isoDay(nowS() - 4 * DAY), link_justification: 'Locação de balcão registrada à mão' }, frotista));
  ok(await S.post(`/api/frota/usos/${use.id}/devolucao`, { km_in: 20400, returned_at: isoDay(nowS() - DAY) }, frotista));
  const dia = isoDay(nowS() - 2 * DAY);
  const quem = ok(await S.get(`/api/frota/multas/quem?plate=${X.v.plate}&date=${dia}`, frotista));
  assert.equal(quem.use?.customer_name, 'Cliente Teste 157', 'quem estava com o carro na data da infração');
  const qB = await S.get(`/api/frota/multas/quem?plate=${X.v.plate}&date=${dia}`, outra);
  assert.ok(qB.status === 404 || (qB.status === 200 && !qB.body.use), `outra empresa não descobre quem estava com o carro: ${JSON.stringify(qB.body).slice(0, 200)}`);
  const m = ok(await S.post('/api/frota/multas', { plate: X.v.plate, infraction_date: dia, ait: 'AIT157001', amount: '195,23', organ: 'DETRAN-MT', notified_at: hoje }, frotista));
  assert.deepEqual([m.customer_name, m.doc, m.use_id], ['Cliente Teste 157', CPF, use.id], 'cliente identificado pela saída');
  assert.ok(m.indication_due, 'prazo para indicar o condutor calculado');
  X.multa = m;
  negado(await S.get(`/api/frota/multas/${m.id}`, outra), 'multa de outra empresa', [404]);
  negado(await S.put(`/api/frota/multas/${m.id}`, { charge: 'nao_cobrar' }, outra), 'alterar multa de outra empresa', [404]);
  negado(await S.post(`/api/frota/multas/${m.id}/avisar`, {}, outra), 'avisar cliente da multa de outra empresa', [404]);
  assert.ok(!JSON.stringify(ok(await S.get('/api/frota/multas?status=', outra))).includes('AIT157001'), 'lista de multas isolada');
  // condutor informado → indicado ao órgão
  let f = ok(await S.put(`/api/frota/multas/${m.id}`, { driver_name: 'Condutor Teste', driver_cpf: CPF, driver_cnh: '01234567890' }, frotista));
  assert.equal(f.status, 'condutor_informado');
  f = ok(await S.put(`/api/frota/multas/${m.id}`, { status: 'indicada' }, frotista));
  assert.equal(f.status, 'indicada'); assert.equal(f.indicated_at, hoje);
  // repasse: cobrar do cliente → cobrança no Financeiro ligada à multa → baixa
  f = ok(await S.put(`/api/frota/multas/${m.id}`, { charge: 'cobrar', charged: '195,23' }, frotista));
  let lista = ok(await S.get('/api/frota/multas?status=cobrar', frotista));
  assert.ok(lista.list.some((x) => x.id === m.id));
  assert.equal(lista.summary.a_cobrar_cents, 19523, 'cartão "A cobrar"');
  const r0 = linha(ok(await S.get(`/api/frota/rentabilidade?de=${addDays(hoje, -30)}&ate=${hoje}`, gestor)));
  assert.equal(r0.fines_pending_cents, 19523, 'na Rentabilidade como multa a receber, não como custo');
  assert.equal(r0.fines_cents, 0);
  const c = ok(await S.post('/api/financeiro/lancamentos', { audience: 'cliente', doc: CPF, name: 'Cliente Teste 157', description: `Repasse da multa AIT157001 · ${X.v.plate}`, amount: '195,23', due_date: hoje, plate: X.v.plate, source: 'multa', source_ref: String(m.id) }, fat));
  X.cobr = c;
  ok(await S.put(`/api/frota/multas/${m.id}`, { charge: 'cobrada' }, frotista));
  negado(await S.put(`/api/financeiro/lancamentos/${c.id}`, { status: 'pago', paid_at: hoje }, outra), 'baixa da cobrança de outra empresa', [404]);
  negado(await S.get(`/api/financeiro/lancamentos/${c.id}`, outra), 'cobrança de outra empresa', [404]);
  assert.ok(!JSON.stringify(ok(await S.get('/api/financeiro/lancamentos?status=&audience=cliente', outra))).includes('AIT157001'), 'Financeiro isolado');
  // o site do cliente mostra a cobrança da multa uma vez (a multa ligada à cobrança não entra de novo)
  const { db } = await modulosNoMesmoBanco(S.dataDir);
  const fin = await import('../src/financeiro.js');
  let site = fin.myFinance(1, { doc: CPF, audience: 'cliente' });
  assert.deepEqual(site.items.filter((i) => /AIT157001|Multa/.test(`${i.description} ${i.ref}`)).map((i) => [i.kind, i.amount_cents, i.status]), [['lancamento', 19523, 'aberto']]);
  assert.equal(fin.myFinance(2, { doc: CPF, audience: 'cliente' }).items.length, 0, 'o site da outra empresa não mostra a multa');
  ok(await S.put(`/api/financeiro/lancamentos/${c.id}`, { status: 'pago', paid_at: hoje, method: 'pix' }, fat));
  f = ok(await S.put(`/api/frota/multas/${m.id}`, { charge: 'recebida' }, frotista));
  assert.equal(f.charge, 'recebida');
  site = fin.myFinance(1, { doc: CPF, audience: 'cliente' });
  assert.equal(site.totals.aberto_cents, 0, 'nada em aberto no site depois da baixa');
  lista = ok(await S.get('/api/frota/multas?status=cobrar', frotista));
  assert.equal(lista.summary.a_cobrar_cents, 0);
  assert.ok(db.prepare("SELECT COUNT(*) FROM audit_log WHERE company_id = 1 AND action = 'frota.multa_editada' AND entity_id = ?").pluck().get(String(m.id)) >= 5, 'auditoria das mudanças da multa');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_fines WHERE company_id = 2').pluck().get(), 0);
});

test('jornada 4a: OS (quem edita não aprova) concluída com conta a pagar → custo de manutenção no carro (outra empresa: 404)', async () => {
  const os = ok(await S.post('/api/manutencao/os', { vehicle_id: X.v.id, kind: 'preventiva', km: '20.500', problem: 'Revisão: troca de óleo e filtros', supplier_name: 'Oficina Teste', supplier_doc: '11.222.333/0001-81' }, frotista));
  X.os = os;
  negado(await S.post('/api/manutencao/os', { vehicle_id: X.v.id, kind: 'preventiva', problem: 'OS no carro de outra empresa' }, outra), 'abrir OS no carro de outra empresa', [400, 404]);
  negado(await S.get(`/api/manutencao/os/${os.id}`, outra), 'OS de outra empresa', [404]);
  ok(await S.put(`/api/manutencao/os/${os.id}/itens`, { items: [{ kind: 'servico', description: 'Mão de obra', qty: '1', unit: '150,00' }, { kind: 'peca', description: 'Filtro de óleo', qty: '1', unit: '50,00' }] }, frotista));
  negado(await S.put(`/api/manutencao/os/${os.id}/itens`, { items: [] }, outra), 'mexer nos itens da OS de outra empresa', [404]);
  const env = ok(await S.post(`/api/manutencao/os/${os.id}/enviar`, {}, frotista));
  assert.equal(env.total_cents, 20000);
  negado(await S.post(`/api/manutencao/os/${os.id}/aprovar`, { total_cents: env.total_cents }, frotista), 'quem edita não aprova', [403]);
  negado(await S.post(`/api/manutencao/os/${os.id}/aprovar`, { total_cents: env.total_cents }, outra), 'aprovar OS de outra empresa', [404]);
  ok(await S.post(`/api/manutencao/os/${os.id}/aprovar`, { total_cents: env.total_cents }, gestor));
  ok(await S.post(`/api/manutencao/os/${os.id}/iniciar`, { expected_return: hoje }, frotista));
  negado(await S.post(`/api/manutencao/os/${os.id}/concluir`, { final_cost: '1,00' }, outra), 'concluir OS de outra empresa', [404]);
  const fim = ok(await S.post(`/api/manutencao/os/${os.id}/concluir`, { final_cost: '200,00', km: '20.520', conta_pagar: true, due_date: hoje }, frotista));
  assert.equal(fim.status, 'concluida');
  const fe = ok(await S.get('/api/financeiro/lancamentos?status=&audience=fornecedor', frotista)).list.find((x) => x.id === fim.fin_entry_id);
  assert.deepEqual([fe.status, fe.amount_cents, fe.source], ['aberto', 20000, 'manutencao']);
  // paga no Financeiro: continua contando uma vez só na Rentabilidade
  ok(await S.put(`/api/financeiro/lancamentos/${fe.id}`, { status: 'pago', paid_at: hoje }, fat));
  const r = await rent(addDays(hoje, -30), hoje);
  assert.equal(r.maintenance_cents, 20000, 'OS concluída = custo de manutenção, sem somar a conta a pagar');
  assert.equal(r.supplier_cents, 0, 'a conta a pagar da OS não entra de novo como fornecedor');
});

test('jornada 4b: seguro da apólice + IPVA do documento + pneu → Rentabilidade e Precificação com os mesmos valores (outra empresa: 404)', async () => {
  // apólice do carro (vigência do ano todo) e IPVA do exercício pelo documento do carro
  const ap = ok(await S.post('/api/sinistros/apolices', { scope: 'veiculo', policy_number: 'AP-157', insurer_name: 'Seguradora Teste', start_date: `${ANO}-01-01`, end_date: `${ANO}-12-31`, premium: '3.650,00', vehicle_ids: [X.v.id] }, gestor));
  X.ap = ap;
  negado(await S.get(`/api/sinistros/apolices/${ap.id}`, outra), 'apólice de outra empresa', [404]);
  negado(await S.get(`/api/frota/apolices/${ap.id}/divisao`, outra), 'divisão da apólice de outra empresa', [404]);
  negado(await S.put(`/api/sinistros/apolices/${ap.id}`, { premium: '1,00' }, outra), 'alterar apólice de outra empresa', [404]);
  negado(await S.post('/api/sinistros/apolices', { scope: 'veiculo', policy_number: 'AP-X', insurer_name: 'X', start_date: `${ANO}-01-01`, end_date: `${ANO}-12-31`, premium: '1,00', vehicle_ids: [X.v.id] }, outra), 'apólice com o carro de outra empresa', [400, 404]);
  const doc = ok(await S.post(`/api/frota/veiculos/${X.v.id}/documentos`, { kind: 'ipva', number: 'IPVA-157', due_date: `${ANO}-03-31`, amount: '1.200,00', exercise_year: ANO }, frotista));
  assert.ok(doc.created_id);
  negado(await S.get(`/api/frota/veiculos/${X.v.id}/documentos`, outra), 'documentos do carro de outra empresa', [404]);
  negado(await S.post(`/api/frota/veiculos/${X.v.id}/documentos`, { kind: 'ipva', due_date: `${ANO}-03-31`, amount: '1,00', exercise_year: ANO }, outra), 'documento no carro de outra empresa', [404]);
  negado(await S.post(`/api/frota/documentos/${doc.created_id}/cancelar`, { reason: 'tentativa de cancelar' }, outra), 'cancelar documento de outra empresa', [404]);
  // pneu comprado e montado hoje no carro
  const pn = ok(await S.post('/api/frota/pneus', { code: 'PN157-1', brand: 'Marca Teste', size: '175/65 R14', purchase: '400,00', purchase_date: hoje, tread_new_mm: '8', vehicle_id: X.v.id, position: 'de', km: '20520', date: hoje }, frotista));
  X.pneu = pn.id ?? pn.tire?.id;
  assert.ok(X.pneu, JSON.stringify(pn).slice(0, 200));
  negado(await S.get(`/api/frota/pneus/${X.pneu}`, outra), 'pneu de outra empresa', [404]);
  negado(await S.put(`/api/frota/pneus/${X.pneu}`, { brand: 'invadido' }, outra), 'alterar pneu de outra empresa', [404]);
  negado(await S.get(`/api/frota/veiculos/${X.v.id}/pneus`, outra), 'pneus do carro de outra empresa', [404]);

  // Rentabilidade de janeiro a novembro: IPVA de 11 meses e o seguro = parte do carro na divisão da apólice
  const jn = await rent(`${ANO}-01-01`, `${ANO}-11-30`);
  assert.equal(jn.vehicle_taxes_cents, 110000, 'IPVA R$ 1.200 no exercício = R$ 100 por mês × 11');
  const div = ok(await S.get(`/api/frota/apolices/${ap.id}/divisao?de=${ANO}-01-01&ate=${ANO}-11-30`, gestor));
  const parte = div.rows.find((x) => (x.vehicle_id ?? x.id) === X.v.id);
  assert.ok(parte, JSON.stringify(div).slice(0, 300));
  const parteCents = parte.cents;
  assert.ok(Math.abs(parteCents - Math.round(365000 * 11 / 12)) <= 11, `prêmio de R$ 3.650 rateado mês a mês: 11/12 (${parteCents})`);
  assert.ok(parteCents > 0, JSON.stringify(parte));
  assert.equal(jn.insurance_cents, parteCents, 'seguro na Rentabilidade = parte do carro na apólice');
  assert.equal(jn.insurance_policy_cents, parteCents);
  assert.equal(jn.tires_cents, 0, 'o pneu montado hoje não entra antes');
  // janela de 180 dias até hoje (a mesma da Precificação): manutenção, pneu, seguro e IPVA
  const de = addDays(hoje, -179);
  const w = await rent(de, hoje);
  assert.equal(w.maintenance_cents, 20000);
  assert.equal(w.tires_cents, 40000, 'pneu cadastrado à mão: compra na 1ª montagem');
  assert.ok(w.insurance_cents > 0 && w.vehicle_taxes_cents > 0);
  assert.equal(w.costs_cents, w.maintenance_cents + w.tires_cents + w.insurance_cents + w.vehicle_taxes_cents + w.fines_cents + w.supplier_cents + w.fixed_cents + w.fuel_cents + w.tolls_cents, 'custo total = soma das partes');
  // Precificação da categoria Popular: cada parte = valor da Rentabilidade ÷ dias na frota × 30
  const cat = ok(await S.get('/api/lion/catalog', adm)).categories.find((c) => c.code === 'popular');
  const px = ok(await S.get(`/api/precificacao/categorias/${cat.id}`, gestor));
  assert.equal(px.cost.source, 'frota', JSON.stringify(px.cost).slice(0, 300));
  const part = (k) => px.cost.parts.find((p) => p.key === k)?.cents;
  for (const k of ['tires_cents', 'insurance_cents', 'vehicle_taxes_cents', 'maintenance_cents']) {
    assert.equal(part(k), Math.round(w[k] / w.active_days * 30), `${k}: Precificação × Rentabilidade`);
  }
  negado(await S.get(`/api/precificacao/categorias/${cat.id}`, outra), 'Precificação da categoria de outra empresa', [403, 404]);
  const rB = await S.get(`/api/frota/rentabilidade?de=${de}&ate=${hoje}`, outra);
  assert.equal(rB.status, 200);
  assert.ok(!rB.body.list.some((x) => x.plate === X.v.plate), 'a Rentabilidade da outra empresa não lista o carro');
  negado(await S.get(`/api/frota/veiculos/${X.v.id}/tco`, outra), 'TCO do carro de outra empresa', [404]);
  // sem permissão de dinheiro: o frotista não vê a Rentabilidade nem a Precificação
  assert.equal((await S.get(`/api/frota/rentabilidade?de=${de}&ate=${hoje}`, frotista)).status, 200, 'frotista tem financeiro.ver');
  assert.equal((await S.get(`/api/precificacao/categorias/${cat.id}`, frotista)).status, 403, 'Precificação só com precos.ver');
});
