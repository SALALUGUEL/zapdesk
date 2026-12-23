// Frente 208 — ENSAIO GERAL, 2ª parte: PAGAMENTO ONLINE com o gateway SIMULADO LOCAL (test/apoio-asaas-falso.js).
// O servidor de verdade fala com o gateway falso em 127.0.0.1 (variável só de teste ZAPDESK_TESTE_ASAAS_URL) e os
// webhooks chegam na rota real /webhooks/pagamentos/asaas/:empresa com o token gerado pela tela. Nada sai para a internet.
//   R1 reserva paga por Pix antes da retirada → adiantamento → receita do carro na retirada → fatura só do fechamento
//   R2 pagamento com valor diferente (parcial)        R3 reserva paga e cancelada pela equipe, depois estornada
//   R4 estorno no gateway de reserva confirmada       R5 pagamento que chega depois de a aprovação vencer
//   F1 fatura paga por Pix (webhook repetido)         F2 boleto vencido, régua e pagamento com juros (valor diferente)
//   F3 link pago no cartão e estornado depois         F4 pagamento em duplicidade (baixa à mão + Pix)
//   caução no cartão: pré-autorização, captura parcial (R1) e liberação (R6)
import { DIA } from './ensaio-mes-apoio.mjs';
import { pessoas, passos, br } from './ensaio-mes-p2-apoio.mjs';

export function online(E, X, C, log, A, G) {
  const P = pessoas(E); const S = passos(E, X);
  const O = (X.p2.online = { reservas: {}, faturas: {}, caucao: {}, fotos: {} });
  const entregar = (corpo, token = G.token) => G.asaas.entregar(E.S.base, 1, token, corpo);
  const rent = async (de = '2027-01-01', ate = '2027-01-31') => P.adm.get(`/api/frota/rentabilidade?de=${de}&ate=${ate}`);
  const pagamentoDe = (resv) => E.um('SELECT * FROM payments WHERE request_id = ? ORDER BY id DESC LIMIT 1', resv);
  const lancDe = (pid) => E.um("SELECT * FROM fin_entries WHERE source = 'reserva_online' AND source_ref = ?", `pagamento:${pid}`);
  const movGateway = (ref) => E.ler('SELECT id, account_id, date, amount_cents, description, kind, reversed_at, gateway_ref FROM fin_movements WHERE gateway_ref LIKE ? ORDER BY id', `${ref}%`);
  O.movGateway = movGateway;

  /** Pedido aprovado e com o pagamento liberado (cobrança criada no gateway). */
  async function reservaComLink(k, d) {
    const L = (O.reservas[k] = { k, ...d });
    await S.pedido(L); await S.aprovar(L);
    L.checkoutPeloGerente = (await P.bruno.tenta('POST', `/api/lion/reservations/${L.resv}/checkout`)).status;
    L.checkoutPelaAtendente = (await P.ana.tenta('POST', `/api/lion/reservations/${L.resv}/checkout`)).status;
    L.pay = await P.diego.post(`/api/lion/reservations/${L.resv}/checkout`);
    L.ref = L.pay.provider_ref;
    return L;
  }

  A.historia('pagamento online: configuração', async () => {
    await A.em('2027-01-04');
    // o gateway não está configurado: nada é gerado nem simulado
    O.semChave = { estado: (await P.adm.get('/api/pagamentos/config')).situacao };
    // só o administrador guarda a chave e gera o token do webhook
    O.chavePeloFinanceiro = (await P.diego.tenta('PUT', '/api/integracoes/gateway_pagamento/credenciais/api_key', { value: G.asaas.G.chave })).status;
    await P.adm.put('/api/integracoes/gateway_pagamento/credenciais/api_key', { value: G.asaas.G.chave });
    const tk = await P.adm.post('/api/pagamentos/config/token-webhook');
    G.token = tk.token;
    O.config = await P.adm.post('/api/pagamentos/config/testar');
    // conta "Gateway" no Caixa: o dinheiro que fica no gateway aparece nela
    X.contaGateway = (await P.diego.post('/api/caixa/contas', { name: 'Gateway de pagamento (simulado)', type: 'gateway', entity_id: X.ent, opening_balance: '0,00', opening_date: '2027-01-01' })).id;
    // caução padrão do contrato (R$ 1.000,00) e prazo da pré-autorização
    O.caucaoConfig = await P.adm.tenta('PUT', '/api/frota/caucao/config', { prazo_dias: 7 });
    O.prazoNoGateway = await P.adm.tenta('POST', '/api/frota/caucao/config/aplicar-asaas');
  });

  // ------------------------------------------------------------------------------------------------ R1: o caminho feliz
  A.historia('online R1: reserva paga por Pix, retirada, fechamento e fatura', async () => {
    await A.em('2027-01-04');
    const L = await reservaComLink('R1', { cli: 1, cat: 'popular', carro: 'p1', retirada: '2027-01-07', dias: 3 });
    const ev = G.asaas.pagar(L.ref, { forma: 'PIX', data: '2027-01-04' });
    L.tokenErrado = await entregar(ev, 'token-que-nao-e-o-da-empresa-000000000000');
    L.semToken = await entregar(ev, null);
    L.depoisDaRecusa = (await P.ana.get(`/api/lion/reservations/${L.resv}`)).status;
    L.webhook = await entregar(ev);
    L.repetido = await entregar(ev); // o MESMO evento de novo
    L.outroEvento = await entregar(G.asaas.evento('PAYMENT_CONFIRMED', L.ref)); // outro evento do MESMO pagamento
    L.depois = (await P.ana.get(`/api/lion/reservations/${L.resv}`)).status;
    L.pagamento = pagamentoDe(L.resv); L.lanc = E.ler("SELECT * FROM fin_entries WHERE source = 'reserva_online' AND ref = ?", L.code);
    L.mov = movGateway(`reserva:pagamento:${L.pagamento.id}`);
    O.fotos.pago = { rent: await rent(), dia: '2027-01-04' };
    // ---- retirada: contrato, saída do carro, caução no cartão
    await A.em('2027-01-07');
    await S.contrato(L); await S.saida(L);
    L.lancNaSaida = lancDe(L.pagamento.id);
    O.fotos.retirado = { rent: await rent() };
    const cau = (O.caucao.R1 = {});
    cau.gerada = await P.carla.post(`/api/frota/caucao/saida/${L.uso}/cartao`, { valor: '1.000,00' });
    cau.dep = E.um('SELECT * FROM fleet_deposits WHERE use_id = ? ORDER BY id DESC LIMIT 1', L.uso);
    cau.capturaAntes = (await P.diego.tenta('POST', `/api/frota/caucao/${cau.dep.id}/capturar`, { motivo_tipo: 'km', motivo: 'tentativa antes de o cliente autorizar' })).status;
    cau.autorizacao = await entregar(G.asaas.autorizar(cau.dep.provider_ref));
    cau.autorizada = E.um('SELECT status, expires_at, authorized_at FROM fleet_deposits WHERE id = ?', cau.dep.id);
    // ---- devolução com km excedente; captura parcial da caução; fatura só do que faltou
    await A.em('2027-01-10');
    await S.devolucao(L, '2027-01-10', { rodou: 1100 });
    await S.fechamento(L, '2027-01-10');
    cau.capturaPelaFrota = (await P.carla.tenta('POST', `/api/frota/caucao/${cau.dep.id}/capturar`, { valor: '100,00', motivo_tipo: 'km', motivo: 'Km excedente da locação' })).status;
    cau.capturaAcima = (await P.diego.tenta('POST', `/api/frota/caucao/${cau.dep.id}/capturar`, { valor: '1.000,01', motivo_tipo: 'km', motivo: 'Km excedente da locação' })).status;
    cau.captura = await P.diego.post(`/api/frota/caucao/${cau.dep.id}/capturar`, { valor: '100,00', motivo_tipo: 'km', motivo: 'Parte do km excedente da locação' });
    cau.fim = E.um('SELECT * FROM fleet_deposits WHERE id = ?', cau.dep.id);
    cau.noGateway = { ...G.asaas.cobranca(cau.dep.provider_ref) };
    cau.movimentos = E.ler("SELECT COUNT(*) AS n FROM fin_movements WHERE description LIKE '%aução%'")[0].n;
    cau.lancamentos = E.ler("SELECT COUNT(*) AS n FROM fin_entries WHERE description LIKE '%aução%' OR source LIKE '%caucao%'")[0].n;
    await S.faturar(L, '2027-01-10', '2027-01-15');
    O.fotos.faturado = { rent: await rent() };
    if (L.fatura) {
      // a fatura do que faltou é paga por Pix gerado pela plataforma: baixa automática
      L.cobranca = await P.diego.post(`/api/pagamentos/faturas/${L.fatura.id}/cobrancas`, { tipo: 'pix' });
      await A.em('2027-01-11');
      const c = L.cobranca.list[0];
      L.baixaAuto = await entregar(G.asaas.pagar(c.provider_ref, { forma: 'PIX', data: '2027-01-11' }));
      L.faturaDepois = await P.diego.get(`/api/faturamento/faturas/${L.fatura.id}`);
      L.movFatura = movGateway(`fatura:cobranca:${c.id}`);
    }
  });

  // ------------------------------------------------------------------------- R2: pagamento com valor diferente (parcial)
  A.historia('online R2: pagamento parcial', async () => {
    await A.em('2027-01-04');
    const L = await reservaComLink('R2', { cli: 3, cat: 'popular', carro: 'p2', retirada: '2027-01-12', dias: 2 });
    L.metade = Math.floor(L.total / 2);
    L.webhook = await entregar(G.asaas.pagar(L.ref, { forma: 'PIX', valorCents: L.metade, data: '2027-01-04' }));
    L.depois = (await P.ana.get(`/api/lion/reservations/${L.resv}`)).status;
    L.pagamento = pagamentoDe(L.resv); L.lanc = lancDe(L.pagamento.id) || null;
    L.mov = movGateway(`reserva:pagamento:${L.pagamento.id}`);
    L.conciliacao = (await P.diego.get('/api/lion/payments/conciliacao')).filter?.((x) => x.request_id === L.resv) ?? null;
    L.auditoria = E.ler("SELECT action FROM audit_log WHERE entity = 'payment' AND entity_id = ? ORDER BY id", L.pagamento.id).map((a) => a.action);
  });

  // ------------------------------------------------ R3: reserva paga, a equipe cancela (cliente desistiu), depois estorna
  A.historia('online R3: reserva paga e cancelada', async () => {
    await A.em('2027-01-04');
    const L = await reservaComLink('R3', { cli: 4, cat: 'sedan', carro: 's1', retirada: '2027-01-08', dias: 3 });
    L.webhook = await entregar(G.asaas.pagar(L.ref, { forma: 'CREDIT_CARD', data: '2027-01-04', tipo: 'PAYMENT_CONFIRMED' }));
    L.pagamento = pagamentoDe(L.resv);
    await A.em('2027-01-05');
    L.cancel = await P.ana.tenta('POST', `/api/lion/reservations/${L.resv}/cancel`, { justification: 'Cliente desistiu da viagem' });
    if (L.cancel.status >= 400) L.cancel2 = await P.bruno.tenta('POST', `/api/lion/reservations/${L.resv}/cancel`, { justification: 'Cliente desistiu da viagem' });
    L.depoisDoCancelamento = { pedido: (await P.ana.get(`/api/lion/reservations/${L.resv}`)).status, pagamento: pagamentoDe(L.resv).status, lanc: lancDe(L.pagamento.id).status };
    O.fotos.canceladaSemEstorno = { rent: await rent(), integridade: await P.adm.get('/api/integridade') };
    // o financeiro devolve o dinheiro no painel do gateway; o gateway avisa
    await A.em('2027-01-06');
    L.estorno = await entregar(G.asaas.estornar(L.ref));
    L.depoisDoEstorno = { pedido: (await P.ana.get(`/api/lion/reservations/${L.resv}`)).status, pagamento: pagamentoDe(L.resv).status, lanc: lancDe(L.pagamento.id) };
    L.mov = movGateway(`reserva:pagamento:${L.pagamento.id}`);
  });

  // ----------------------------------------------------------------- R4: estorno no gateway de uma reserva confirmada
  A.historia('online R4: estorno de reserva confirmada', async () => {
    await A.em('2027-01-04');
    const L = await reservaComLink('R4', { cli: 5, cat: 'sedan', carro: 's2', retirada: '2027-01-09', dias: 2 });
    L.webhook = await entregar(G.asaas.pagar(L.ref, { forma: 'PIX', data: '2027-01-04' }));
    L.pagamento = pagamentoDe(L.resv);
    await A.em('2027-01-06');
    L.estorno = await entregar(G.asaas.estornar(L.ref));
    L.estornoRepetido = await entregar(G.asaas.estornar(L.ref)); // outro evento de estorno do mesmo pagamento
    L.depois = { pedido: (await P.ana.get(`/api/lion/reservations/${L.resv}`)).status, pagamento: pagamentoDe(L.resv).status, lanc: lancDe(L.pagamento.id) };
    L.mov = movGateway(`reserva:pagamento:${L.pagamento.id}`);
  });

  // ------------------------------------------------------------ R5: o cliente paga depois de a aprovação vencer (48 h)
  A.historia('online R5: pagamento depois do prazo', async () => {
    await A.em('2027-01-04');
    const L = await reservaComLink('R5', { cli: 6, cat: 'popular', carro: 'p3', retirada: '2027-01-14', dias: 2 });
    await A.em('2027-01-08');
    L.antes = (await P.ana.get(`/api/lion/reservations/${L.resv}`)).status;
    L.webhook = await entregar(G.asaas.pagar(L.ref, { forma: 'PIX', data: '2027-01-08' }));
    L.depois = (await P.ana.get(`/api/lion/reservations/${L.resv}`)).status;
    L.pagamento = pagamentoDe(L.resv); L.lanc = lancDe(L.pagamento.id) || null;
    L.fila = (await P.diego.get('/api/lion/payments/conciliacao'));
    L.conciliarPelaAtendente = (await P.ana.tenta('POST', `/api/lion/payments/${L.pagamento.id}/conciliar`, { justification: 'Dinheiro devolvido ao cliente por Pix' })).status;
    L.conciliado = await P.diego.post(`/api/lion/payments/${L.pagamento.id}/conciliar`, { justification: 'Dinheiro devolvido ao cliente por Pix em 08/01' });
    L.lancDepois = lancDe(L.pagamento.id) || null;
    L.mov = movGateway(`reserva:pagamento:${L.pagamento.id}`);
  });

  // ------------------------------------------------------- R6: caução no cartão liberada (devolução sem pendência)
  A.historia('online R6: caução no cartão liberada', async () => {
    await A.em('2027-01-12');
    const L = (O.reservas.R6 = { k: 'R6', cli: 7, cat: 'sedan', carro: 's3', retirada: '2027-01-13', dias: 2 });
    await S.pedido(L); await S.aprovar(L); await S.contrato(L);
    await A.em('2027-01-13');
    await S.saida(L);
    const cau = (O.caucao.R6 = {});
    await P.carla.post(`/api/frota/caucao/saida/${L.uso}/cartao`, { valor: '800,00' });
    cau.dep = E.um('SELECT * FROM fleet_deposits WHERE use_id = ? ORDER BY id DESC LIMIT 1', L.uso);
    cau.segunda = (await P.carla.tenta('POST', `/api/frota/caucao/saida/${L.uso}/cartao`, { valor: '800,00' })).status;
    await entregar(G.asaas.autorizar(cau.dep.provider_ref));
    await A.em('2027-01-15');
    await S.devolucao(L, '2027-01-15'); await S.fechamento(L, '2027-01-15');
    cau.liberarPelaFrota = (await P.carla.tenta('POST', `/api/frota/caucao/${cau.dep.id}/liberar`, { motivo: 'Devolvido sem pendência' })).status;
    await P.diego.post(`/api/frota/caucao/${cau.dep.id}/liberar`, { motivo: 'Devolvido sem pendência' });
    cau.fim = E.um('SELECT * FROM fleet_deposits WHERE id = ?', cau.dep.id);
    cau.noGateway = { ...G.asaas.cobranca(cau.dep.provider_ref) };
    cau.capturarDepois = (await P.diego.tenta('POST', `/api/frota/caucao/${cau.dep.id}/capturar`, { motivo_tipo: 'outro', motivo: 'tentativa depois de liberar' })).status;
    await S.faturar(L, '2027-01-15', '2027-01-20');
  });

  // ============================================================================== cobranças de FATURA pelo gateway
  const faturaDe = async (id) => P.diego.get(`/api/faturamento/faturas/${id}`);
  const cobrar = async (fid, tipo) => (await P.diego.post(`/api/pagamentos/faturas/${fid}/cobrancas`, { tipo })).list[0];
  const cobrancaGw = (id) => E.um('SELECT * FROM gateway_charges WHERE id = ?', id);

  // F1 — fatura de dezembro (locação 2, vencida em 08/12) paga por Pix: baixa automática, uma vez só
  A.historia('online F1: fatura paga por Pix', async () => {
    await A.em('2027-01-04');
    const F = (O.faturas.F1 = { fatura: await faturaDe(X.loc.find((l) => l.n === 2).fatura.id) });
    F.pelaAtendente = (await P.ana.tenta('POST', `/api/pagamentos/faturas/${F.fatura.id}/cobrancas`, { tipo: 'pix' })).status;
    F.c = await cobrar(F.fatura.id, 'pix');
    F.segunda = (await P.diego.tenta('POST', `/api/pagamentos/faturas/${F.fatura.id}/cobrancas`, { tipo: 'boleto' })).status;
    F.paginaPublica = E.um('SELECT pix_code, pay_link FROM fin_entries WHERE id = ?', F.fatura.fin_entry_id);
    await A.em('2027-01-05');
    const ev = G.asaas.pagar(F.c.provider_ref, { forma: 'PIX', data: '2027-01-05' });
    F.tokenErrado = await entregar(ev, 'outro-token-qualquer-0000000000000000000');
    F.webhook = await entregar(ev);
    F.repetido = await entregar(ev);
    F.outroEvento = await entregar(G.asaas.evento('PAYMENT_CONFIRMED', F.c.provider_ref));
    F.depois = await faturaDe(F.fatura.id);
    F.cobr = cobrancaGw(F.c.id);
    F.lanc = E.um('SELECT status, paid_cents, paid_at, method FROM fin_entries WHERE id = ?', F.fatura.fin_entry_id);
    F.recibos = E.ler('SELECT number, amount_cents, status FROM receipts WHERE invoice_id = ?', F.fatura.id);
    F.mov = movGateway(`fatura:cobranca:${F.c.id}`);
  });

  // F2 — boleto da fatura mensal do Fleet A (vence 10/01): vence, entra na régua, é pago com juros (valor diferente)
  A.historia('online F2: boleto vencido e pago com juros', async () => {
    await A.em('2027-01-04');
    const F = (O.faturas.F2 = { fatura: await faturaDe(X.fleet[0].faturas[0].id) });
    F.c = await cobrar(F.fatura.id, 'boleto');
    F.boleto = { linha: F.c.boleto_line, url: F.c.boleto_url, pix: !!F.c.pix_payload };
    await A.em('2027-01-12');
    F.vencida = await entregar(G.asaas.vencer(F.c.provider_ref));
    F.cobrDepoisDeVencer = cobrancaGw(F.c.id).status;
    F.regua = await P.diego.tenta('GET', '/api/cobranca/regua/previa');
    await A.em('2027-01-14');
    F.juros = 4440; // R$ 44,40 de multa e juros cobrados pelo banco no boleto pago em atraso
    F.webhook = await entregar(G.asaas.pagar(F.c.provider_ref, { forma: 'BOLETO', valorCents: F.fatura.total_cents + F.juros, data: '2027-01-14' }));
    F.depois = await faturaDe(F.fatura.id);
    F.cobr = cobrancaGw(F.c.id);
    F.mov = movGateway(`fatura:cobranca:${F.c.id}`);
    F.lancAntes = E.um('SELECT status, paid_cents FROM fin_entries WHERE id = ?', F.fatura.fin_entry_id);
    // a pessoa do financeiro confere e dá a baixa à mão, com os juros, na conta do gateway
    F.baixaManual = await P.diego.tenta('POST', `/api/caixa/baixar/${F.fatura.fin_entry_id}`, { account_id: X.contaGateway, paid: br(F.fatura.total_cents + F.juros), paid_at: '2027-01-14' });
    F.fim = await faturaDe(F.fatura.id);
  });

  // F3 — link pago no cartão (fatura do Fleet B) e, dias depois, ESTORNADO no gateway
  A.historia('online F3: link pago no cartão e estornado', async () => {
    await A.em('2027-01-04');
    const F = (O.faturas.F3 = { fatura: await faturaDe(X.fleet[1].faturas[0].id) });
    F.c = await cobrar(F.fatura.id, 'link');
    await A.em('2027-01-08');
    F.webhook = await entregar(G.asaas.pagar(F.c.provider_ref, { forma: 'CREDIT_CARD', data: '2027-01-08', tipo: 'PAYMENT_CONFIRMED' }));
    F.paga = await faturaDe(F.fatura.id);
    F.cobrPaga = cobrancaGw(F.c.id);
    F.movPaga = movGateway(`fatura:cobranca:${F.c.id}`);
    await A.em('2027-01-12');
    F.estorno = await entregar(G.asaas.estornar(F.c.provider_ref));
    F.depoisDoEstorno = await faturaDe(F.fatura.id);
    F.cobr = cobrancaGw(F.c.id);
    F.mov = movGateway(`fatura:cobranca:${F.c.id}`);
    F.integridade = await P.adm.get('/api/integridade');
    // a pessoa desfaz a baixa no Faturamento (o sistema não desfaz sozinho)
    F.estornarBaixa = await P.diego.tenta('POST', `/api/faturamento/faturas/${F.fatura.id}/estornar-baixa`, { reason: 'Pagamento estornado no gateway (contestação do cartão)' });
    if (F.estornarBaixa.status >= 400) F.estornarBaixaAdm = await P.adm.tenta('POST', `/api/faturamento/faturas/${F.fatura.id}/estornar-baixa`, { reason: 'Pagamento estornado no gateway (contestação do cartão)' });
    F.fim = await faturaDe(F.fatura.id);
    F.movFim = movGateway(`fatura:cobranca:${F.c.id}`);
    F.lancFim = E.um('SELECT status, paid_cents FROM fin_entries WHERE id = ?', F.fim.fin_entry_id);
  });

  // F4 — duplicidade: a fatura substituída da locação 25 tem um Pix em aberto; o cliente paga no balcão (baixa à mão)
  //      e, no dia seguinte, paga TAMBÉM o Pix
  A.historia('online F4: pagamento em duplicidade', async () => {
    await A.em('2027-01-04');
    const F = (O.faturas.F4 = { fatura: await faturaDe(X.loc.find((l) => l.n === 25).fatura.id) });
    F.c = await cobrar(F.fatura.id, 'pix');
    await A.em('2027-01-07');
    F.baixaManual = await P.diego.post(`/api/caixa/baixar/${F.fatura.fin_entry_id}`, { account_id: X.conta, paid: br(F.fatura.total_cents), paid_at: '2027-01-07' });
    F.cobrDepoisDaBaixa = cobrancaGw(F.c.id).status;
    await A.em('2027-01-08');
    F.webhook = await entregar(G.asaas.pagar(F.c.provider_ref, { forma: 'PIX', data: '2027-01-08' }));
    F.depois = await faturaDe(F.fatura.id);
    F.cobr = cobrancaGw(F.c.id);
    F.recibos = E.ler("SELECT number, amount_cents, status FROM receipts WHERE invoice_id = ? AND status <> 'cancelado'", F.fatura.id);
    F.lanc = E.um('SELECT status, paid_cents FROM fin_entries WHERE id = ?', F.fatura.fin_entry_id);
    F.mov = movGateway(`fatura:cobranca:${F.c.id}`);
    F.eventos = E.ler("SELECT detail, ok FROM invoice_events WHERE invoice_id = ? AND kind = 'cobranca' ORDER BY id", F.fatura.id);
  });

  // cobrança cancelada antes de pagar (boleto gerado errado): some do gateway e da página do cliente
  A.historia('online F5: cobrança cancelada', async () => {
    await A.em('2027-01-04');
    const m = X.multas?.find((x) => x.fatura); if (!m) return;
    const F = (O.faturas.F5 = { fatura: await faturaDe(m.fatura.id) });
    F.c = await cobrar(F.fatura.id, 'boleto');
    F.semMotivo = (await P.diego.tenta('POST', `/api/pagamentos/cobrancas/${F.c.id}/cancelar`, {})).status;
    F.cancelada = await P.diego.post(`/api/pagamentos/cobrancas/${F.c.id}/cancelar`, { motivo: 'Boleto gerado com vencimento errado' });
    F.noGateway = { ...G.asaas.cobranca(F.c.provider_ref) };
    F.cobr = cobrancaGw(F.c.id);
    F.pagaDepois = await entregar(G.asaas.pagar(F.c.provider_ref, { forma: 'BOLETO', data: '2027-01-04' })); // o cliente paga o boleto cancelado mesmo assim
    F.cobrFim = cobrancaGw(F.c.id);
    F.fim = await faturaDe(F.fatura.id);
    void DIA;
  });
}
