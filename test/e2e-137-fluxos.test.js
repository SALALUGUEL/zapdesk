// Frente 137 — teste de ponta a ponta da INTEGRAÇÃO entre módulos, com o servidor de verdade e só HTTP com cookie:
//  1) reserva → contrato → saída → devolução → fechamento → fatura (contratado, com a placa) + fatura do fechamento
//     (usa a conta a receber que o fechamento criou) → baixa no Caixa → Contabilidade (gera, uma pessoa lança) →
//     DRE e Rentabilidade do carro batendo com o que foi faturado (cada valor uma vez só);
//  2) OS → orçamento enviado por uma pessoa e aprovado por outra (quem enviou não aprova) → concluída com conta a
//     pagar → paga no Caixa → manutenção na Rentabilidade uma vez (a conta a pagar não soma de novo);
//  3) estoque: duas entradas com custos diferentes → custo médio → saída para o carro → peça na Rentabilidade pelo
//     custo médio; saldo do estoque = soma das movimentações;
//  4) rastreio: criar usuário, mudar perfil, desativar, setores e ajustes gerais ficam na auditoria (sem segredo);
//  5) conferência de integridade (GET /api/integridade) sem nenhum problema depois de tudo; atendente 403; outra
//     empresa vê só a dela. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { subir, ok, negado, nowS, isoDay, locacaoFechada } from './e2e-servidor.js';

let S, adm, gerente, fat, contador, frotista, gestor, atendente, outra, L;
const X = {};
const hoje = isoDay(nowS());
const mes = hoje.slice(0, 7);
const linhaDo = (r, id) => (r.list || []).find((x) => x.id === id);
const fin = async (aud, id) => ok(await S.get(`/api/financeiro/lancamentos?status=&audience=${aud}`, fat)).list.find((x) => x.id === id);

before(async () => {
  S = await subir('e2e-137');
  S.empresa(2, 'Outra Locadora');
  S.user('gerente', { perms: ['reservas.ver', 'reservas.criar', 'reservas.aprovar', 'contratos.ver', 'contratos.emitir', 'crm.ver', 'crm.editar', 'frota.ver', 'frota.editar', 'financeiro.ver', 'financeiro.editar', 'locacoes.fechar', 'painel.ver'] });
  S.user('faturista', { perms: ['faturamento.ver', 'faturamento.emitir', 'financeiro.ver', 'financeiro.editar', 'painel.ver'] });
  S.user('contador', { perms: ['contabil.ver', 'contabil.lancar', 'financeiro.ver'] });
  S.user('frotista', { perms: ['frota.ver', 'frota.editar', 'manutencao.ver', 'manutencao.editar', 'manutencao.aprovar', 'estoque.ver', 'estoque.movimentar', 'financeiro.ver', 'financeiro.editar'] });
  S.user('gestor', { perms: ['manutencao.ver', 'manutencao.aprovar', 'frota.ver'] });
  S.user('atendente', { perms: ['frota.ver', 'financeiro.ver'] });
  S.user('outra', { role: 'admin', company: 2 });
  adm = await S.login('admin', 'admin123');
  [gerente, fat, contador, frotista, gestor, atendente, outra] = await Promise.all(['gerente', 'faturista', 'contador', 'frotista', 'gestor', 'atendente', 'outra'].map((u) => S.login(u)));
  L = await locacaoFechada(S, { admin: adm, quem: gerente });
});
after(() => S?.stop());

test('1) locação → faturas → baixa no Caixa → Contabilidade → DRE e Rentabilidade batem (cada valor uma vez)', async () => {
  X.ent = ok(await S.post('/api/empresas', { razao: 'SAL Aluguel de Carros Ltda', cnpj: '11.222.333/0001-81', is_default: true }, adm)).id;
  assert.ok(L.closing.fin_entry_id, 'o fechamento criou a conta a receber');
  const fech = await fin('cliente', L.closing.fin_entry_id);
  assert.equal(fech.plate, L.plate, 'a conta do fechamento leva a placa (entra na rentabilidade do carro)');
  // fatura do valor contratado (com a placa) e fatura do fechamento (ligada à conta que o fechamento criou)
  const fc = ok(await S.post('/api/faturamento/faturas', { entity_id: X.ent, customer_doc: L.doc, contract_number: L.contract.number, plate: L.plate, due_date: hoje,
    items: [{ description: 'Locação — diárias, km e proteção', qty: 1, unit: (L.total / 100).toFixed(2) }] }, fat));
  const ff = ok(await S.post('/api/faturamento/faturas', { entity_id: X.ent, customer_doc: L.doc, contract_number: L.contract.number, plate: L.plate, due_date: hoje,
    fin_entry_id: L.closing.fin_entry_id, items: [{ description: 'Fechamento da locação', qty: 1, unit: (L.closing.net_cents / 100).toFixed(2) }] }, fat));
  assert.equal(ff.fin_entry_id ?? ok(await S.get(`/api/faturamento/faturas/${ff.id}`, fat)).fin_entry_id, L.closing.fin_entry_id, 'sem cobrança nova para o fechamento');
  const fcFin = ok(await S.get(`/api/faturamento/faturas/${fc.id}`, fat)).fin_entry_id;
  assert.equal((await fin('cliente', fcFin)).plate, L.plate, 'a cobrança da fatura herda a placa');
  // baixa das duas pelo Caixa (com conta bancária): a fatura fica paga junto
  const conta = ok(await S.post('/api/caixa/contas', { name: 'Banco', type: 'conta_corrente', entity_id: X.ent, opening_balance: '0,00', opening_date: `${mes}-01` }, fat));
  assert.equal((await S.post(`/api/caixa/baixar/${fcFin}`, { account_id: conta.id, paid_at: hoje, method: 'pix' }, atendente)).status, 403);
  negado(await S.post(`/api/caixa/baixar/${fcFin}`, { account_id: conta.id, paid_at: hoje, method: 'pix' }, outra), 'outra empresa');
  for (const id of [fcFin, L.closing.fin_entry_id]) ok(await S.post(`/api/caixa/baixar/${id}`, { account_id: conta.id, paid_at: hoje, method: 'pix' }, fat));
  for (const f of [fc, ff]) assert.equal(ok(await S.get(`/api/faturamento/faturas/${f.id}`, fat)).status, 'paga', `fatura ${f.number} paga pela baixa no Caixa`);
  const saldo = ok(await S.get(`/api/caixa/contas/${conta.id}`, fat));
  assert.equal(saldo.balance_cents ?? saldo.account?.balance_cents ?? saldo.saldo_cents, L.total + L.closing.net_cents, JSON.stringify(saldo).slice(0, 300));
  // contabilidade: gera os rascunhos, uma pessoa lança; receita = contratado + fechamento (nada em dobro)
  ok(await S.post('/api/contabil/contas/sugerido', {}, contador));
  const g = ok(await S.post('/api/contabil/gerar', { from: `${mes}-01`, to: hoje }, contador));
  assert.deepEqual(g.pending.filter((x) => !/fechado/i.test(x.reason)), [], 'nada pendente de de-para');
  ok(await S.post('/api/contabil/lancamentos/lancar-lote', { ids: g.ids }, contador));
  const dre = ok(await S.get(`/api/contabil/dre?from=${mes}-01&to=${hoje}`, contador));
  assert.equal(dre.receitas_cents, L.total + L.closing.net_cents, 'DRE = faturado');
  const bal = ok(await S.get(`/api/contabil/balancete?from=${mes}-01&to=${hoje}`, contador));
  assert.equal(bal.totals.ok, true, 'débitos = créditos');
  // gerar de novo não duplica nada
  const g2 = ok(await S.post('/api/contabil/gerar', { from: `${mes}-01`, to: hoje }, contador));
  assert.equal(g2.created || 0, 0, JSON.stringify(g2).slice(0, 300));
  // rentabilidade do carro: receita = conta do contratado + conta do fechamento (a fatura do fechamento não soma de novo)
  const r = ok(await S.get('/api/frota/rentabilidade?periodo=30', gerente));
  const l = r.list.find((x) => x.plate === L.plate);
  assert.equal(l.revenue_cents, L.total + L.closing.net_cents, JSON.stringify(l));
  X.plate = L.plate; X.vehicle = L.vehicle; X.receita = l.revenue_cents;
});

test('2) OS → quem enviou o orçamento não aprova → outra pessoa aprova → concluída com conta a pagar → paga no Caixa; manutenção uma vez na rentabilidade', async () => {
  const os = ok(await S.post('/api/manutencao/os', { vehicle_id: X.vehicle, kind: 'corretiva', km: '11.600', problem: 'Barulho no freio dianteiro', supplier_name: 'Mecânica do Zé', supplier_doc: '11.444.777/0001-61' }, frotista));
  ok(await S.put(`/api/manutencao/os/${os.id}/itens`, { items: [{ kind: 'servico', description: 'Troca das pastilhas', qty: '1', unit: '320,00' }] }, frotista));
  const env = ok(await S.post(`/api/manutencao/os/${os.id}/enviar`, {}, frotista));
  negado(await S.post(`/api/manutencao/os/${os.id}/aprovar`, { total_cents: env.total_cents }, frotista), 'quem abriu e enviou não aprova', [403]);
  negado(await S.post(`/api/manutencao/os/${os.id}/aprovar`, { total_cents: env.total_cents }, outra), 'outra empresa', [404]);
  ok(await S.post(`/api/manutencao/os/${os.id}/aprovar`, { total_cents: env.total_cents }, gestor));
  ok(await S.post(`/api/manutencao/os/${os.id}/iniciar`, { expected_return: hoje }, frotista));
  const fim = ok(await S.post(`/api/manutencao/os/${os.id}/concluir`, { final_cost: '320,00', km: '11.650', conta_pagar: true, due_date: hoje }, frotista));
  assert.ok(fim.fin_entry_id, 'conta a pagar da oficina');
  const cp = await fin('fornecedor', fim.fin_entry_id);
  assert.deepEqual([cp.status, cp.amount_cents, cp.source], ['aberto', 32000, 'manutencao']);
  const conta = ok(await S.get('/api/caixa/contas', fat)).list?.[0] || ok(await S.get('/api/caixa/contas', fat))[0];
  ok(await S.post(`/api/caixa/baixar/${fim.fin_entry_id}`, { account_id: conta.id, paid_at: hoje, method: 'pix' }, fat));
  assert.equal((await fin('fornecedor', fim.fin_entry_id)).status, 'pago');
  const r = ok(await S.get('/api/frota/rentabilidade?periodo=30', gerente));
  const l = r.list.find((x) => x.plate === X.plate);
  assert.equal(l.maintenance_cents, 32000, 'OS concluída entra como manutenção');
  assert.equal(l.supplier_cents, 0, 'a conta a pagar da OS não soma de novo em fornecedores');
  assert.equal(l.revenue_cents, X.receita);
  // a despesa vai para a contabilidade uma vez
  const g = ok(await S.post('/api/contabil/gerar', { from: `${mes}-01`, to: hoje }, contador));
  if (g.ids.length) ok(await S.post('/api/contabil/lancamentos/lancar-lote', { ids: g.ids }, contador));
  const dre = ok(await S.get(`/api/contabil/dre?from=${mes}-01&to=${hoje}`, contador));
  assert.equal(dre.receitas_cents, X.receita, 'receita não muda');
  assert.equal(dre.custos_cents + dre.despesas_cents, 32000, 'a OS entra uma vez na contabilidade (conta a pagar, sem duplicar com a manutenção)');
  X.os = os.id;
});

test('3) estoque: custo médio de duas entradas → saída para o carro entra na rentabilidade pelo custo médio; saldo = movimentos', async () => {
  const loc = ok(await S.post('/api/compras/locais', { name: 'Almoxarifado' }, frotista));
  const item = ok(await S.post('/api/compras/itens', { code: 'FILTRO1', description: 'Filtro de óleo', unit: 'UN', location_id: loc.id }, frotista));
  ok(await S.post('/api/compras/movimentos/entrada', { item_id: item.id, location_id: loc.id, qty: '2', unit_cost: '30,00', doc_ref: 'NF 1' }, frotista));
  ok(await S.post('/api/compras/movimentos/entrada', { item_id: item.id, location_id: loc.id, qty: '2', unit_cost: '50,00', doc_ref: 'NF 2' }, frotista));
  const it = ok(await S.get(`/api/compras/itens/${item.id}`, frotista));
  assert.equal((it.item || it).avg_cost_cents, 4000, 'custo médio ponderado');
  assert.equal((await S.post('/api/compras/movimentos/saida', { item_id: item.id, location_id: loc.id, qty: '1', vehicle_id: X.vehicle }, atendente)).status, 403);
  ok(await S.post('/api/compras/movimentos/saida', { item_id: item.id, location_id: loc.id, qty: '1', vehicle_id: X.vehicle }, frotista));
  const r = ok(await S.get('/api/frota/rentabilidade?periodo=30', gerente));
  const l = r.list.find((x) => x.plate === X.plate);
  assert.equal(l.stock_parts_cents, 4000);
  assert.equal(l.maintenance_cents, 32000 + 4000, 'OS + peça, cada uma uma vez');
});

test('4) rastreio: criar usuário, perfil, desativar, setores e ajustes gerais ficam na auditoria, sem segredo', async () => {
  ok(await S.post('/api/users', { name: 'Pessoa Nova', username: 'pessoa137', password: 'Senha-Boa-137!', role: 'agent' }, adm));
  const d = S.dbx();
  const uid = d.prepare("SELECT id FROM users WHERE username = 'pessoa137'").pluck().get();
  d.close();
  ok(await S.call('PATCH', `/api/users/${uid}`, { role: 'admin' }, adm));
  ok(await S.call('PATCH', `/api/users/${uid}`, { active: false }, adm));
  const dep = ok(await S.post('/api/departments', { name: 'Setor 137' }, adm));
  const depId = (dep.find?.((x) => x.name === 'Setor 137') || {}).id;
  ok(await S.put(`/api/users/${uid}/departments`, { ids: [depId] }, adm));
  ok(await S.put('/api/settings', { company_context: 'Locadora em Cuiabá', anthropic_api_key: 'sk-ant-segredo-137', read_receipts: true }, adm));
  // sem efeito (atendente não pode): nada é auditado
  assert.equal((await S.put('/api/settings', { company_context: 'x' }, atendente)).status, 403);
  const aud = ok(await S.get('/api/seguranca/auditoria?limit=100', adm)).list;
  const de = (acao) => aud.filter((a) => a.action === acao);
  assert.equal(de('usuario.criado')[0].entity_id, String(uid));
  assert.deepEqual(JSON.parse(de('usuario.perfil_alterado')[0].detail), { de: 'agent', para: 'admin' });
  assert.equal(de('usuario.desativado').length, 1);
  assert.deepEqual(JSON.parse(de('usuario.setores')[0].detail), { antes: [], depois: [depId] });
  assert.equal(de('setor.criado').length, 1);
  const aj = de('ajustes.alterados');
  assert.equal(aj.length, 1, 'só a mudança feita pelo administrador');
  const det = JSON.parse(aj[0].detail);
  assert.ok(det.chaves.includes('company_context') && det.chaves.includes('anthropic_api_key (trocada)'));
  assert.ok(!JSON.stringify(aud).includes('sk-ant-segredo-137'), 'a chave nunca vai para a auditoria');
  assert.ok(!JSON.stringify(aud).includes('Senha-Boa-137'), 'a senha nunca vai para a auditoria');
  for (const a of [...de('usuario.criado'), ...de('usuario.perfil_alterado'), ...de('ajustes.alterados')]) assert.equal(a.actor_id, '1', 'quem fez: o administrador');
});

test('5) integridade: nenhum problema depois dos fluxos; atendente 403; outra empresa vê só a dela; conferência auditada', async () => {
  const r = ok(await S.get('/api/integridade', adm));
  assert.deepEqual(r.itens.filter((x) => x.total || x.erro).map((x) => [x.key, x.total, x.exemplos, x.erro]), []);
  assert.equal(r.ok, true);
  assert.equal((await S.get('/api/integridade', atendente)).status, 403);
  // um problema criado direto no banco na empresa 1 não aparece para a empresa 2
  const d = S.dbx();
  d.prepare("UPDATE fleet_vehicles SET status = 'locado' WHERE id = ?").run(X.vehicle);
  d.close();
  const r1 = ok(await S.get('/api/integridade', adm));
  assert.deepEqual(r1.itens.find((x) => x.key === 'veiculo_locado_sem_saida').exemplos, [X.vehicle]);
  const r2 = ok(await S.get('/api/integridade', outra));
  assert.equal(r2.problemas, 0);
  const aud = ok(await S.get('/api/seguranca/auditoria?acao=integridade', adm)).list;
  assert.ok(aud.length >= 2 && aud.every((a) => a.action === 'seguranca.integridade_conferida'));
});
