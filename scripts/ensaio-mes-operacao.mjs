// Frente 207 — ENSAIO GERAL, parte 3: o resto da operação do mês — Fleet (terceirização), multas, oficina, compras e
// estoque, abastecimento, sinistro e a régua de cobrança. Cada frente é uma história própria: se uma parar, as outras
// seguem e a parada vira achado no relatório.
import { dec } from './ensaio-mes-apoio.mjs';

export function operacao(E, X, C, log, A) {
  const P = { ana: E.de('ana.atendente'), bruno: E.de('bruno.gerente'), carla: E.de('carla.frota'), beto: E.de('beto.balcao'), diego: E.de('diego.financeiro'), admin: E.de('admin') };
  X.quem = {}; // ação → quem conseguiu fazer (e quem foi recusado antes)
  /** Tenta a ação com cada pessoa da lista, na ordem em que a empresa esperaria; registra quem foi recusado (403) e quem fez. */
  async function com(acao, nomes, metodo, url, corpo) {
    const recusados = [];
    for (const n of nomes) {
      const r = await P[n].tenta(metodo, url, corpo);
      if (r.status === 403) { recusados.push(n); continue; }
      if (r.status >= 400) throw new Error(`${n} ${metodo} ${url} → ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
      X.quem[acao] = { fez: n, recusados: [...new Set([...(X.quem[acao]?.recusados || []), ...recusados])] };
      return r.body;
    }
    throw new Error(`${acao}: ninguém da lista (${nomes.join(', ')}) tem permissão — ${metodo} ${url}`);
  }
  X.com = com;

  // ============================================================================================ Fleet (terceirização)
  X.fleet = [];
  function fleet({ nome, cli, carros, mensal, franquia, kmExcedente, kmDoMes, substituto }) {
    const M = { nome, cliente: X.cli[cli], carros: carros.map((k) => X.carro[k]), mensal, franquia, kmExcedente, kmDoMes }; X.fleet.push(M);
    A.historia(`fleet ${nome}`, async () => {
      await A.em('2026-12-01');
      const m = await com('fleet: contrato master', ['bruno', 'admin'], 'POST', '/api/fleet-master/masters', { entity_id: X.ent, kind: 'fleet', charge_km_excess: 1, customer_name: M.cliente.name, customer_doc: M.cliente.doc, customer_email: 'frota@ensaio.example', renewal_type: 'mes_cheio', unit_id: M.carros[0].unit_id });
      M.id = m.id;
      const quem = X.quem['fleet: contrato master'].fez;
      const comItem = await P[quem].post(`/api/fleet-master/filhos/itens/${m.id}`, { model_name: `${M.carros[0].brand} ${M.carros[0].model}`, qty: M.carros.length, period_cents: mensal, km_cents: kmExcedente, franchise_km: franquia, pickup_location: 'Matriz' });
      const item = (comItem.itens || [])[0];
      M.item = item.id;
      for (const c of M.carros) await P[quem].post(`/api/fleet-master/filhos/veiculos/${item.id}`, { plate: c.plate, driver_name: `Motorista ${c.plate}` });
      await P[quem].post(`/api/fleet-master/filhos/pagamentos/${m.id}`, { method: 'boleto', installments: 1, weekend_rule: 'postergar', principal: 1 });
      const inicio = '2026-12-01T09:00';
      const cheio = await P[quem].get(`/api/fleet-master/masters/${m.id}`);
      const g = await P[quem].post(`/api/fleet-master/masters/${m.id}/gerar-contratos`, { start_at: inicio, vehicles: ((cheio.itens || [])[0]?.vehicles || []).map((v) => v.id), gerar_movimentacao: 1, movement_at: inicio });
      M.gerados = g;
      M.contratinhos = (g.created || []).map((k) => k.id ?? k.contract_id ?? k);
      if (substituto) await substituto(M, quem);
      // ---- medição e fatura do mês (31/12)
      await A.em('2026-12-31');
      const km = Object.fromEntries(M.contratinhos.map((id, i) => [id, M.carros[i].km + kmDoMes[i]])); // hodômetro no fim do mês
      M.kmFinal = km;
      M.calculo = await com('fleet: medição (calcular)', ['diego', 'bruno', 'admin'], 'POST', '/api/fleet-master/calcular', { contracts: M.contratinhos, km });
      M.fechado = await com('fleet: medição (fechar)', ['diego', 'bruno', 'admin'], 'POST', '/api/fleet-master/fechar', { contracts: M.contratinhos });
      M.faturar = await com('fleet: gerar rascunho da fatura', ['diego', 'admin'], 'POST', '/api/fleet-master/faturar', { contracts: M.contratinhos });
      M.rascunhos = (M.faturar.drafts || []).map((d) => d.id);
      M.faturas = [];
      for (const id of M.rascunhos) {
        const e = await com('fleet: aprovar rascunho (emite a fatura)', ['diego', 'admin'], 'POST', `/api/fleet-master/faturas/${id}/aprovar`, { issue_date: '2026-12-31', due_date: '2027-01-10' });
        M.aprovacao = e;
        const fid = e.invoice_id ?? e.invoice?.id ?? e.draft?.invoice_id;
        if (fid) M.faturas.push(await P.diego.get(`/api/faturamento/faturas/${fid}`));
      }
    });
    return M;
  }
  // A — 2 camionetes na matriz, R$ 4.200,00/mês cada, franquia 3.000 km, R$ 1,20 por km excedente; uma rodou 3.400 km
  fleet({ nome: 'A', cli: 13, carros: ['c1', 'c2'], mensal: 420000, franquia: 3000, kmExcedente: 120, kmDoMes: [3400, 2100] });
  // B — 1 camionete na filial, R$ 4.500,00/mês, franquia 2.500 km
  fleet({ nome: 'B', cli: 15, carros: ['c3'], mensal: 450000, franquia: 2500, kmExcedente: 150, kmDoMes: [2500] });

  // ============================================================================================================ multas
  X.multas = [];
  A.historia('multas', async () => {
    // 1) infração em 05/12 com o Popular p2 (estava com o cliente 2, locação 2); a notificação chega em 14/12
    await A.em('2026-12-14');
    const m1 = await com('multa: lançar', ['carla', 'admin'], 'POST', '/api/frota/multas', { plate: X.carro.p2.plate, infraction_date: '2026-12-05', ait: 'AIT-ENSAIO-001', amount: '195,23', organ: 'DETRAN-MT', code: '745-50', description: 'Velocidade até 20% acima da máxima', notified_at: '2026-12-14', due_date: '2027-01-15' });
    const f1 = await P.carla.get(`/api/frota/multas/${m1.id}`);
    X.multas.push({ id: m1.id, esperado: X.cli[2], valor: 19523, ficha: f1, origem: 'RAC (locação 2)' });
    // 2) infração em 10/12 com a camionete c1 (Fleet A — Empresa Ensaio 2)
    const m2 = await P.carla.post('/api/frota/multas', { plate: X.carro.c1.plate, infraction_date: '2026-12-10', ait: 'AIT-ENSAIO-002', amount: '130,16', organ: 'SEMOB Cuiabá', code: '554-12', description: 'Estacionar em desacordo com a sinalização', notified_at: '2026-12-14', due_date: '2027-01-15' });
    X.multas.push({ id: m2.id, esperado: X.cli[13], valor: 13016, ficha: await P.carla.get(`/api/frota/multas/${m2.id}`), origem: 'Fleet A' });
    // 3) infração em 30/11 com o p3, sem ninguém (carro no pátio): fica com a locadora
    const m3 = await P.carla.post('/api/frota/multas', { plate: X.carro.p3.plate, infraction_date: '2026-11-30', ait: 'AIT-ENSAIO-003', amount: '88,38', organ: 'SEMOB Cuiabá', code: '550-90', description: 'Estacionar afastado da guia', notified_at: '2026-12-14', due_date: '2027-01-15' });
    X.multas.push({ id: m3.id, esperado: null, valor: 8838, ficha: await P.carla.get(`/api/frota/multas/${m3.id}`), origem: 'pátio' });
    // identificação do condutor (o cliente informa; a frota indica ao órgão), decisão de cobrar do cliente e carta
    const modelos = await P.carla.tenta('GET', '/api/locavia-187/multas-modelos');
    X.multaModelos = modelos.body;
    const tid = (modelos.body?.list || modelos.body?.templates || [])[0]?.id;
    for (const m of X.multas.slice(0, 2)) {
      m.indicacao = await P.carla.tenta('PUT', `/api/frota/multas/${m.id}`, { status: 'indicada', driver_name: m.esperado.name, driver_doc: m.esperado.doc, indicated_at: '2026-12-15', charge: 'cobrar' });
      m.carta = tid ? (await P.carla.cru(`/api/locavia-187/multas/${m.id}/carta/${tid}/carta.pdf`)).status : 'sem modelo de carta cadastrado';
    }
    X.multas[2].semCliente = await P.carla.tenta('PUT', `/api/frota/multas/${X.multas[2].id}`, { charge: 'nao_cobrar' });
    // repasse ao cliente: o financeiro fatura a multa (Faturamento › A faturar › Multas)
    await A.em('2026-12-16');
    X.multasPendentes = await P.diego.get('/api/faturamento/a-faturar?origem=multa');
    for (const m of X.multas.slice(0, 2)) {
      m.composicao = await P.diego.tenta('GET', `/api/faturamento/multas/${m.id}/faturamento`);
      const r = await P.diego.tenta('POST', '/api/faturamento/lote', { origem: 'multa', ids: [m.id], emitir: true, entity_id: X.ent, issue_date: '2026-12-16', due_date: '2026-12-28' });
      m.lote = r.body;
      const fid = r.body?.emitted?.[0]?.invoice_id;
      if (fid) m.fatura = await P.diego.get(`/api/faturamento/faturas/${fid}`);
    }
    // conta a pagar ao órgão (rascunho → confirmar)
    const m = X.multas[0];
    m.contaPagar = await P.diego.tenta('POST', `/api/faturamento/multas/${m.id}/conta-pagar`, { due_date: '2027-01-15' });
    if (m.contaPagar.status < 400) m.contaPagarConfirmada = await P.diego.tenta('POST', `/api/faturamento/contas-pagar-multas/${m.contaPagar.body.id}/confirmar`, {});
  });

  // =================================================================================== oficina (OS) + compras e estoque
  X.os = []; X.compras = []; X.estoque = { itens: {}, movimentos: [] };
  A.historia('compras e estoque', async () => {
    await A.em('2026-12-01');
    X.estoque.local = (await com('estoque: local', ['carla', 'diego', 'admin'], 'POST', '/api/compras/locais', { name: 'Almoxarifado da matriz', unit_id: X.un.cba })).id;
    for (const [k, code, description, min] of [['filtro', 'FO-ENS', 'Filtro de óleo', 2], ['oleo', 'OL-ENS', 'Óleo 5W30 (litro)', 8], ['pastilha', 'PA-ENS', 'Jogo de pastilhas dianteiras', 1]]) {
      X.estoque.itens[k] = { id: (await com('estoque: cadastrar item', ['carla', 'diego', 'admin'], 'POST', '/api/compras/itens', { code, description, unit: 'un', category: 'peca', min_qty: min })).id, description, entradas: 0, saidas: 0 };
    }
    // requisição → 2 cotações → escolha → envio → aprovação → pedido → recebimento com conta a pagar
    const I = X.estoque.itens;
    const req = await com('compra: requisição', ['carla', 'admin'], 'POST', '/api/compras/pedidos', { title: 'Filtros, óleo e pastilhas para as revisões', location_id: X.estoque.local, items: [{ item_id: I.filtro.id, description: I.filtro.description, qty: 10, unit: '58,00' }, { item_id: I.oleo.id, description: I.oleo.description, qty: 40, unit: '46,00' }, { item_id: I.pastilha.id, description: I.pastilha.description, qty: 4, unit: '189,00' }] });
    const K = { id: req.id }; X.compras.push(K);
    const linhas = (await P.admin.get(`/api/compras/pedidos/${req.id}`)).items || [];
    const precos = (...v) => Object.fromEntries(linhas.map((l, i) => [l.id, v[i]]));
    const q1 = await com('compra: cotação', ['carla', 'diego', 'admin'], 'POST', `/api/compras/pedidos/${req.id}/cotacoes`, { supplier_name: X.fornecedor.pecas.name, supplier_doc: X.fornecedor.pecas.doc, prices: precos('52,00', '43,50', '175,00'), delivery_days: 3, payment_terms: '28 dias' });
    await com('compra: cotação', ['carla', 'diego', 'admin'], 'POST', `/api/compras/pedidos/${req.id}/cotacoes`, { supplier_name: X.fornecedor.pecas2.name, supplier_doc: X.fornecedor.pecas2.doc, prices: precos('55,00', '45,00', '180,00'), delivery_days: 5 });
    const qid = (q1.quotes || []).find((q) => q.supplier_doc === X.fornecedor.pecas.doc)?.id ?? (q1.quotes || [])[0]?.id ?? q1.id;
    await com('compra: escolher cotação', ['carla', 'diego', 'admin'], 'POST', `/api/compras/pedidos/${req.id}/cotacoes/${qid}/escolher`, { justification: 'Menor preço e entrega em 3 dias' });
    const env = await com('compra: enviar para aprovação', ['carla', 'diego', 'admin'], 'POST', `/api/compras/pedidos/${req.id}/enviar`, {});
    await com('compra: aprovar', ['carla', 'bruno', 'diego', 'admin'], 'POST', `/api/compras/pedidos/${req.id}/aprovar`, { rev: env.rev, note: 'Dentro do orçamento de manutenção' });
    await com('compra: emitir pedido', ['carla', 'diego', 'admin'], 'POST', `/api/compras/pedidos/${req.id}/emitir`, {});
    K.total = 10 * 5200 + 40 * 4350 + 4 * 17500; // R$ 520,00 + 1.740,00 + 700,00 = R$ 2.960,00
    await A.em('2026-12-03');
    K.recebimento = await com('compra: receber com conta a pagar', ['diego', 'admin'], 'POST', `/api/compras/pedidos/${req.id}/receber`, { location_id: X.estoque.local, date: '2026-12-03', invoice_number: 'NF-ENSAIO-100', conta_pagar: 1, due_date: '2026-12-20' });
    K.pedido = await P.diego.get(`/api/compras/pedidos/${req.id}`);
    I.filtro.entradas += 10; I.oleo.entradas += 40; I.pastilha.entradas += 4;
    // pagamento da conta ao fornecedor (financeiro), pelo Caixa
    await A.em('2026-12-20');
    const pagar = ((await P.diego.get('/api/financeiro/lancamentos?status=&audience=fornecedor')).list || []).filter((x) => x.doc === X.fornecedor.pecas.doc && x.status === 'aberto');
    K.contas = pagar;
    for (const fe of pagar) await P.diego.post(`/api/caixa/baixar/${fe.id}`, { account_id: X.conta, paid: dec(fe.amount_cents).replace('.', ','), paid_at: '2026-12-20' });
  });

  function ordem({ nome, carro, tipo, quando, km, problema, itens, pecas = [], concluiEm, etapas }) {
    const O = { nome, carro: X.carro[carro], tipo }; X.os.push(O);
    A.historia(`OS ${nome}`, async () => {
      await A.em(quando);
      const os = await com('OS: abrir', ['carla', 'admin'], 'POST', '/api/manutencao/os', { vehicle_id: O.carro.id, kind: tipo, km: String(km ?? O.carro.km), problem: problema, supplier_name: X.fornecedor.oficina.name, supplier_doc: X.fornecedor.oficina.doc });
      O.id = os.id;
      // orçamento em etapas: 1ª versão, cliente interno pede revisão, 2ª versão (o valor aprovado é o da última)
      for (const etapa of etapas || [itens]) {
        await P.carla.put(`/api/manutencao/os/${os.id}/itens`, { items: etapa });
        O.enviada = await com('OS: enviar orçamento', ['carla', 'admin'], 'POST', `/api/manutencao/os/${os.id}/enviar`, {});
        if (etapa !== (etapas || [itens]).at(-1)) O.reprovada = await com('OS: devolver orçamento', ['bruno', 'diego', 'admin'], 'POST', `/api/manutencao/os/${os.id}/reprovar`, { reason: 'Orçamento alto: pedir revisão do valor da mão de obra', note: 'Orçamento alto: pedir revisão' });
      }
      O.orcado = O.enviada.total_cents;
      O.aprovada = await com('OS: aprovar orçamento', ['carla', 'bruno', 'diego', 'admin'], 'POST', `/api/manutencao/os/${os.id}/aprovar`, { total_cents: O.enviada.total_cents });
      await com('OS: iniciar', ['carla', 'admin'], 'POST', `/api/manutencao/os/${os.id}/iniciar`, { expected_return: concluiEm });
      // peças do estoque usadas na OS (saída do almoxarifado)
      for (const [k, qtd] of pecas) {
        const r = await com('OS: baixar peça do estoque', ['carla', 'admin'], 'POST', `/api/compras/os/${os.id}/pecas`, { item_id: X.estoque.itens[k].id, location_id: X.estoque.local, qty: qtd });
        X.estoque.itens[k].saidas += qtd; O.pecas = r;
      }
      await A.em(concluiEm);
      O.concluida = await com('OS: concluir', ['carla', 'admin'], 'POST', `/api/manutencao/os/${os.id}/concluir`, { km: String((km ?? O.carro.km)), final_total_cents: O.enviada.total_cents, total_cents: O.enviada.total_cents, invoice_number: `NF-OS-${os.id}`, due_date: concluiEm, conta_pagar: 1, generate_payable: 1 });
      O.ficha = await P.carla.get(`/api/manutencao/os/${os.id}`);
    });
    return O;
  }
  // preventiva do Popular p5 (revisão) em 03–04/12, com peças do estoque (recebidas em 04/12)
  ordem({ nome: 'preventiva', carro: 'p5', tipo: 'preventiva', quando: '2026-12-04', concluiEm: '2026-12-05', problema: 'Revisão dos 30 mil km: óleo, filtro e pastilhas',
    itens: [{ kind: 'servico', description: 'Mão de obra da revisão', qty: '1', unit: '280,00' }], pecas: [['filtro', 1], ['oleo', 4], ['pastilha', 1]] });
  // corretiva do Sedan s2 (pane da locação 8) em 12–14/12, com orçamento em duas etapas (1ª devolvida, 2ª aprovada)
  ordem({ nome: 'corretiva', carro: 's2', tipo: 'corretiva', quando: '2026-12-12', concluiEm: '2026-12-14', problema: 'Pane elétrica: carro não liga (cliente trocado para o substituto)',
    etapas: [[{ kind: 'servico', description: 'Diagnóstico e reparo elétrico', qty: '1', unit: '900,00' }, { kind: 'peca', description: 'Alternador', qty: '1', unit: '1.150,00' }],
      [{ kind: 'servico', description: 'Diagnóstico e reparo elétrico', qty: '1', unit: '700,00' }, { kind: 'peca', description: 'Alternador', qty: '1', unit: '1.150,00' }]] });

  // ====================================================================================================== abastecimento
  X.abastecimentos = [];
  A.historia('abastecimento', async () => {
    for (const [dia, carro, litros, total, km] of [['2026-12-03', 'c1', '48,5', '291,00', null], ['2026-12-12', 'p1', '32', '195,20', null], ['2026-12-22', 'c3', '55', '335,50', null]]) {
      await A.em(dia);
      const c = X.carro[carro];
      const r = await com('abastecimento: lançar', ['carla', 'admin'], 'POST', '/api/combustivel/abastecimentos', { vehicle_id: c.id, plate: c.plate, date: dia, fueled_at: dia, liters: litros, total, amount: total, km: String(km ?? c.km + 50), odometer: String(km ?? c.km + 50), fuel: 'gasolina', fuel_type: 'gasolina', station: X.fornecedor.posto.name, supplier_name: X.fornecedor.posto.name, supplier_doc: X.fornecedor.posto.doc, destination: 'empresa' });
      X.abastecimentos.push({ dia, carro, placa: c.plate, cents: Math.round(Number(total.replace('.', '').replace(',', '.')) * 100), ret: r });
    }
  });

  // ============================================================================================================ sinistro
  A.historia('sinistro', async () => {
    await A.em('2026-12-17');
    const c = X.carro.c2;
    const s = await com('sinistro: abrir', ['carla', 'admin'], 'POST', '/api/sinistros/sinistros', { vehicle_id: c.id, kind: 'colisao', description: 'Colisão traseira leve no estacionamento do cliente, sem feridos', occurred_date: '2026-12-16', occurred_time: '09:30', place: 'Avenida do Ensaio, 500 — Centro', driver_name: `Motorista ${c.plate}` });
    X.sinistro = { id: s.id, carro: c };
    X.sinistro.ficha = await P.carla.get(`/api/sinistros/sinistros/${s.id}`);
    // decisão de cobrar a franquia do cliente do Fleet (R$ 2.000,00) — é decisão de gente
    X.sinistro.decisao = await com('sinistro: decidir cobrança', ['bruno', 'diego', 'admin'], 'POST', `/api/sinistros/sinistros/${s.id}/decisao`, { decision: 'negado', note: 'Seguradora negou: abaixo da franquia' }).catch((e) => ({ erro: e.message }));
    X.sinistro.cobrarPeloFinanceiro = (await P.diego.tenta('POST', `/api/sinistros/sinistros/${s.id}/cobrar`, { amount: '2.000,00', due_date: '2027-01-05', note: 'Franquia do sinistro', lancamento: 1 })).status;
    X.sinistro.cobrar = await P.admin.tenta('POST', `/api/sinistros/sinistros/${s.id}/cobrar`, { amount: '2.000,00', due_date: '2027-01-05', note: 'Franquia do sinistro', lancamento: 1 });
  });

  // ==================================================================================================== régua de cobrança
  A.historia('régua de cobrança', async () => {
    await A.em('2026-12-15');
    X.regua = { criada: await P.diego.tenta('POST', '/api/cobranca/regua/sugerida', {}), em1512: await P.diego.tenta('GET', '/api/cobranca/regua/previa') };
    await A.em('2026-12-30');
    X.regua.em3012 = await P.diego.tenta('GET', '/api/cobranca/regua/previa');
  });
}
