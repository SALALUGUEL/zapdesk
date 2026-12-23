// Frente 207 — ENSAIO GERAL, parte 2: as locações diárias (RAC) de dezembro, cada passo por quem o faria:
//   Ana (atendente padrão) cota e abre o pedido · Bruno (gerente comercial) aprova e emite o contrato ·
//   Carla (frota) registra saída, vistoria e devolução · Beto (balcão) fecha a locação ·
//   Diego (financeiro) fatura, recebe e dá baixa · o administrador só entra onde a regra exige administrador.
import { ts, diaDe, DIA, dec } from './ensaio-mes-apoio.mjs';

export const dMais = (dia, n) => diaDe(ts(dia, '12:00') + n * DIA);

export function locacoes(E, X, C, log, A) {
  const ana = E.de('ana.atendente'); const bruno = E.de('bruno.gerente'); const carla = E.de('carla.frota'); const beto = E.de('beto.balcao'); const diego = E.de('diego.financeiro'); const adm = E.de('admin');
  X.loc = [];
  let itensOk = null;
  const checklist = async () => (itensOk ||= Object.fromEntries(((await carla.get('/api/frota/vistoria/meta')).checklist || []).map((i) => [i.k, { s: 'ok' }])));
  const usoAberto = (ficha) => (ficha.uses || []).find((u) => !u.returned_at && u.kind !== 'reserva')?.id;
  X.usoAberto = usoAberto; X.checklist = checklist;

  /** Fatura de encerramento do RAC (Faturamento › A faturar › RAC), emitida pelo financeiro. */
  async function faturar(L, dia, venc) {
    const r = await diego.post('/api/faturamento/lote', { origem: 'rac', ids: [L.resv], emitir: true, entity_id: X.ent, issue_date: dia, due_date: venc || dMais(dia, 5) });
    if (!r.emitted?.length) throw new Error(`fatura da locação ${L.n} não saiu: ${JSON.stringify(r.errors)}`);
    L.fatura = await diego.get(`/api/faturamento/faturas/${r.emitted[0].invoice_id}`);
    return L.fatura;
  }
  X.faturarRac = faturar;
  const cobrancaDaFatura = async (fid) => ((await diego.get('/api/financeiro/lancamentos?status=&audience=cliente')).list || []).filter((x) => String(x.source_ref || '').startsWith(`fatura:${fid}`));
  X.cobrancaDaFatura = cobrancaDaFatura;
  /** Recebimento no Caixa (conta bancária), pelo valor da cobrança (ou outro valor: juros/desconto). */
  async function receber(L, dia, { conta = X.conta, valor = null } = {}) {
    const [fe] = await cobrancaDaFatura(L.fatura.id);
    const v = valor ?? fe.amount_cents;
    L.baixa = await diego.post(`/api/caixa/baixar/${fe.id}`, { account_id: conta, paid: dec(v).replace('.', ','), paid_at: dia });
    L.recebido = v; L.recebidoEm = dia;
  }
  X.receber = receber;

  /**
   * Uma locação completa. Campos: n, cli, cat ('popular'|'sedan'|'pickup'), carro, retirada 'AAAA-MM-DD', hora, dias,
   * km_package, protection, fees, rodou (km), devolve { dia, hora }, fuelIn, avarias, lavagem, extras, e os ganchos
   * `pedido` (troca o jeito de abrir o pedido), `depois` (depois do contrato), `naRua`, `valores` (fechamento),
   * `fechada`, e `pagar` ({ dia: n dias depois da fatura, modo }).
   */
  function locacao(d) {
    const L = { ...d, cliente: X.cli[d.cli], veic: X.carro[d.carro], unit_id: X.carro[d.carro].unit_id }; X.loc.push(L);
    A.historia(`locação ${d.n}`, async () => {
      const inicio = ts(d.retirada, d.hora || '09:00'); const fim = inicio + d.dias * DIA;
      L.inicio = inicio; L.fim = fim;
      // ---- véspera (ou o dia informado): cotação e pedido (atendente), aprovação e contrato (gerente)
      await A.em(d.pedidoEm || dMais(d.retirada, -1));
      const corpo = { model_id: X.mod[d.cat].id, start_at: inicio, end_at: fim, km_package: d.km_package || '300', protection: d.protection || 'prata', fees: d.fees || [], customer_id: L.cliente.id };
      L.corpo = corpo;
      if (d.pedido) await d.pedido(L, corpo);
      else {
        L.cotacao = await ana.post('/api/lion/quote', corpo);
        const r = await ana.post('/api/lion/reservations', { ...corpo, customer_name: L.cliente.name, customer_doc: L.cliente.doc, customer_phone: L.cliente.phone, pickup_mode: 'loja', pickup_unit_id: L.unit_id, return_mode: 'loja', return_unit_id: L.unit_id, ...(d.local || {}) });
        L.resv = r.id; L.code = r.code;
        if (d.aprovar) await d.aprovar(L);
        else await bruno.post(`/api/lion/reservations/${r.id}/decision`, { decision: 'aprovar', justification: 'Cadastro e CNH conferidos' });
        const pre = await bruno.get(`/api/contracts/precheck/${r.id}`);
        L.contrato = await bruno.post('/api/contracts', { reservation_id: r.id, override_reason: pre.pending?.length ? 'Documentos conferidos no balcão' : undefined });
      }
      L.det = await ana.get(`/api/lion/reservations/${L.resv}`);
      L.total = L.det.approved_total_cents;
      L.cotacaoGravada = L.det.quote || (L.det.quote_json ? JSON.parse(L.det.quote_json) : null) || L.cotacao;
      if (d.depois) await d.depois(L);
      if (d.fim === 'sem_retirada') return;
      // ---- retirada: saída do carro e vistoria de saída (frota)
      await A.em(d.retirada);
      if (d.antesDaSaida) { const segue = await d.antesDaSaida(L); if (segue === false) return; }
      const saida = await carla.post(`/api/frota/veiculos/${L.veic.id}/saida`, { kind: 'locacao', reservation_id: L.resv, km_out: L.veic.km, start_date: d.retirada, end_date: diaDe(fim) });
      L.uso = usoAberto(saida);
      L.usos = [{ uso: L.uso, veic: L.veic, kmSaida: L.veic.km, de: d.retirada }];
      await carla.post(`/api/frota/veiculos/${L.veic.id}/vistorias`, { kind: 'saida', use_id: L.uso, km: L.veic.km, fuel: 8, items: await checklist(), customer_name: L.cliente.name });
      if (d.naRua) await d.naRua(L);
      // ---- devolução: km e vistoria de retorno (frota), fechamento (balcão)
      const dev = d.devolve || { dia: diaDe(L.fimNovo || fim), hora: d.hora || '09:00' };
      if (dev.dia > X.fimDoMes && d.aberta) { L.aberta = true; return; } // continua na rua na virada do mês
      await A.em(dev.dia);
      const u = L.usos[L.usos.length - 1];
      const kmIn = u.kmSaida + (d.rodou ?? 200 * d.dias);
      await carla.post(`/api/frota/usos/${u.uso}/devolucao`, { km_in: kmIn, returned_at: dev.dia });
      const itens = { ...(await checklist()), ...(d.avarias || {}) };
      L.fuelIn = d.fuelIn ?? 8;
      L.vistoriaDev = (await carla.post(`/api/frota/veiculos/${u.veic.id}/vistorias`, { kind: 'devolucao', use_id: u.uso, km: kmIn, fuel: L.fuelIn, items: itens, customer_name: L.cliente.name })).id;
      u.kmVolta = kmIn; u.ate = dev.dia; u.veic.km = kmIn;
      L.kmRodado = L.usos.reduce((s, x) => s + (x.kmVolta - x.kmSaida), 0);
      L.devolvidoEm = dev;
      if (d.devolvida) await d.devolvida(L);
      const entrada = { returned_at: ts(dev.dia, dev.hora), lavagem: d.lavagem || '', extras: d.extras || [] };
      L.previa = await beto.post(`/api/rent/reservas/${L.resv}/fechamento/simular`, entrada);
      const valores = d.valores ? await d.valores(L.previa, L) : {};
      const corpoFech = { ...entrada, amounts: valores.amounts || {}, justification: valores.justification };
      L.fech = d.fechar ? await d.fechar(L, corpoFech) : await beto.post(`/api/rent/reservas/${L.resv}/fechamento`, corpoFech);
      if (d.fechada) await d.fechada(L);
      // ---- faturamento e recebimento (financeiro)
      if (d.faturar === false) return;
      await faturar(L, dev.dia, d.vencimento);
      if (d.faturada) await d.faturada(L);
      const pg = d.pagar ?? { dias: 2 };
      if (pg === false || pg.modo === 'nao') return;
      await A.em(dMais(dev.dia, pg.dias ?? 2));
      if (pg.fn) await pg.fn(L, A.hoje);
      else await receber(L, A.hoje, pg);
    });
    return L;
  }
  X.locacao = locacao;

  // =============================================================================================== as locações do mês
  // 1 — dias úteis, sem nada de especial (o caso-base)
  locacao({ n: 1, cli: 1, cat: 'popular', carro: 'p1', retirada: '2026-12-01', dias: 3, rodou: 600, caso: 'base (dias úteis)' });

  // 2 — pega o fim de semana (15%) e roda além da franquia (900 km): km excedente. A fatura fica SEM pagar (vira o inadimplente da 14)
  locacao({ n: 2, cli: 2, cat: 'popular', carro: 'p2', retirada: '2026-12-04', dias: 3, rodou: 1100, caso: 'fim de semana + km excedente; fatura não paga', vencimento: '2026-12-08', pagar: false });

  // 3 — pega o feriado de 08/12 (25%) e devolve 5 h atrasado (fora da tolerância de 60 min): diária extra
  locacao({ n: 3, cli: 3, cat: 'sedan', carro: 's1', retirada: '2026-12-07', dias: 3, rodou: 500, devolve: { dia: '2026-12-10', hora: '14:00' }, caso: 'feriado 25% + atraso de 5 h (diária extra)' });

  // 4 — atraso de 40 min (dentro da tolerância), faltaram 2/8 de combustível e lavagem
  locacao({ n: 4, cli: 4, cat: 'popular', carro: 'p4', retirada: '2026-12-02', dias: 4, rodou: 700, devolve: { dia: '2026-12-06', hora: '09:40' }, fuelIn: 6, lavagem: 'simples', caso: 'atraso na tolerância + combustível 2/8 + lavagem' });

  // 5 — devolução antecipada: contratou 6 diárias, usou 4. Regra decidida (P-30): cobra os dias usados pela tarifa do
  //     período cumprido, sem multa → o crédito é a diferença pelo preço congelado que o sistema mostra como referência
  locacao({ n: 5, cli: 5, cat: 'sedan', carro: 's3', retirada: '2026-12-03', dias: 6, rodou: 650, devolve: { dia: '2026-12-07', hora: '09:00' }, caso: 'devolução antecipada (crédito)',
    valores: (p) => ({ amounts: { credito_antecipada: p.lines.find((l) => l.key === 'credito_antecipada')?.reference_cents ?? 0 } }) });

  // 6 — prorrogação de 2 diárias pedida pela atendente e aprovada pelo gerente
  locacao({ n: 6, cli: 6, cat: 'popular', carro: 'p3', retirada: '2026-12-08', dias: 4, rodou: 1000, caso: 'prorrogação (+2 diárias)',
    naRua: async (L) => {
      await A.em('2026-12-11');
      L.fimNovo = L.fim + 2 * DIA;
      L.prorrSim = await ana.post(`/api/rent/reservas/${L.resv}/prorrogacoes/simular`, { new_end_at: L.fimNovo });
      const p = await ana.post(`/api/rent/reservas/${L.resv}/prorrogacoes`, { new_end_at: L.fimNovo, reason: 'Cliente pediu mais dois dias' });
      // o gerente comercial não lança cobrança no Financeiro (não tem financeiro.editar): aprova sem a cobrança — ela entra na fatura de encerramento
      const recusa = await bruno.tenta('POST', `/api/rent/prorrogacoes/${p.id}/decidir`, { decision: 'aprovar', justification: 'Há carro livre', generate_charge: true });
      L.prorrCobrancaPeloGerente = recusa.status;
      L.prorr = recusa.status < 400 ? recusa.body : await bruno.post(`/api/rent/prorrogacoes/${p.id}/decidir`, { decision: 'aprovar', justification: 'Há carro livre no período a mais' });
    } });

  // 7 — troca de categoria no meio da locação (Popular → Sedan médio): upgrade com acréscimo; o carro é trocado na Frota
  locacao({ n: 7, cli: 7, cat: 'popular', carro: 'p5', retirada: '2026-12-09', dias: 5, rodou: 500, caso: 'troca de categoria (upgrade) com troca do carro',
    naRua: async (L) => {
      await A.em('2026-12-11');
      const efetiva = ts('2026-12-11', '09:00');
      L.trocaSim = await ana.post(`/api/rent/reservas/${L.resv}/trocas/simular`, { model_id: X.mod.sedan.id, effective_at: efetiva });
      const t = await ana.post(`/api/rent/reservas/${L.resv}/trocas`, { model_id: X.mod.sedan.id, effective_at: efetiva, reason: 'Cliente pediu um carro maior' });
      L.troca = await bruno.post(`/api/rent/trocas/${t.id}/decidir`, { decision: 'aprovar', justification: 'Upgrade aprovado, há sedan livre' });
      // Frota: devolve o Popular e sai com o Sedan, na mesma locação
      const u = L.usos[0];
      u.kmVolta = u.kmSaida + 220; u.ate = '2026-12-11'; u.veic.km = u.kmVolta;
      await carla.post(`/api/frota/usos/${u.uso}/devolucao`, { km_in: u.kmVolta, returned_at: '2026-12-11' });
      await carla.post(`/api/frota/veiculos/${u.veic.id}/vistorias`, { kind: 'devolucao', use_id: u.uso, km: u.kmVolta, fuel: 8, items: await checklist(), customer_name: L.cliente.name });
      const novo = X.carro.s3;
      const saida = await carla.post(`/api/frota/veiculos/${novo.id}/saida`, { kind: 'locacao', reservation_id: L.resv, km_out: novo.km, start_date: '2026-12-11', end_date: diaDe(L.fim) });
      const uso2 = usoAberto(saida);
      await carla.post(`/api/frota/veiculos/${novo.id}/vistorias`, { kind: 'saida', use_id: uso2, km: novo.km, fuel: 8, items: await checklist(), customer_name: L.cliente.name });
      L.usos.push({ uso: uso2, veic: novo, kmSaida: novo.km, de: '2026-12-11' });
    },
    rodou: 280 });

  // 8 — pane: o Sedan s2 quebra no 2º dia; o cliente segue com um carro substituto (s1) da mesma categoria
  locacao({ n: 8, cli: 8, cat: 'sedan', carro: 's2', retirada: '2026-12-10', hora: '15:00', dias: 3, caso: 'troca de carro por pane (carro substituto)',
    naRua: async (L) => {
      await A.em('2026-12-11');
      const u = L.usos[0];
      u.kmVolta = u.kmSaida + 150; u.ate = '2026-12-11'; u.veic.km = u.kmVolta;
      await carla.post(`/api/frota/usos/${u.uso}/devolucao`, { km_in: u.kmVolta, returned_at: '2026-12-11' });
      await carla.post(`/api/frota/veiculos/${u.veic.id}/vistorias`, { kind: 'devolucao', use_id: u.uso, km: u.kmVolta, fuel: 8, items: await checklist(), customer_name: L.cliente.name });
      const novo = X.carro.s1;
      const saida = await carla.post(`/api/frota/veiculos/${novo.id}/saida`, { kind: 'substituto', reservation_id: L.resv, km_out: novo.km, start_date: '2026-12-11', end_date: diaDe(L.fim) });
      const uso2 = usoAberto(saida);
      await carla.post(`/api/frota/veiculos/${novo.id}/vistorias`, { kind: 'saida', use_id: uso2, km: novo.km, fuel: 8, items: await checklist(), customer_name: L.cliente.name });
      L.usos.push({ uso: uso2, veic: novo, kmSaida: novo.km, de: '2026-12-11' });
      X.pane = { carro: u.veic, dia: '2026-12-11' }; // a OS corretiva nasce daqui (parte 3)
    },
    rodou: 380 });

  // 9 — avaria na devolução: a vistoria de retorno acusa risco na lataria. Em locação COM pedido, a avaria é cobrada no
  //     fechamento (a pessoa informa o valor); o rascunho pela vistoria é recusado para não cobrar em dobro
  locacao({ n: 9, cli: 9, cat: 'popular', carro: 'p1', retirada: '2026-12-05', dias: 2, rodou: 300, caso: 'avaria na vistoria cobrada no fechamento',
    avarias: { lataria: { s: 'avaria', n: 'Risco na porta traseira direita' } },
    devolvida: async (L) => { L.rascunhoPelaVistoria = (await carla.tenta('POST', `/api/frota/vistorias/${L.vistoriaDev}/cobranca`, {})).body?.code; },
    valores: (p, L) => { L.avariaValor = 45000; return { amounts: Object.fromEntries(p.lines.filter((l) => /^avaria:/.test(l.key)).map((l) => [l.key, 45000])) }; } });

  // 10 — caução em dinheiro (R$ 1.000,00) recebida no balcão na saída e devolvida na devolução
  locacao({ n: 10, cli: 10, cat: 'popular', carro: 'p2', retirada: '2026-12-09', dias: 3, rodou: 450, caso: 'caução em dinheiro',
    naRua: async (L) => { L.caucao = await carla.post(`/api/frota/caucao/saida/${L.uso}/manual`, { forma: 'dinheiro', valor: '1.000,00', observacao: 'Recebida em dinheiro no balcão' }); },
    fechada: async (L) => {
      const naoPode = await carla.tenta('POST', `/api/frota/caucao/${L.caucao.id}/liberar`, { motivo: 'Carro devolvido sem pendência' });
      L.caucaoLiberarPelaFrota = naoPode.status;
      L.caucaoFim = await diego.post(`/api/frota/caucao/${L.caucao.id}/liberar`, { motivo: 'Carro devolvido sem pendência', detalhe: 'Carro devolvido sem pendência' });
    } });

  // 11 — Tarifa Acordo: a Empresa Ensaio 1 tem diária fixa combinada para camionete (o administrador grava; o gerente não tem a permissão)
  locacao({ n: 11, cli: 12, cat: 'pickup', carro: 'c4', retirada: '2026-12-14', dias: 5, rodou: 900, caso: 'Tarifa Acordo (PJ)',
    pedido: async (L, corpo) => {
      const acordo = { customer_id: L.cliente.id, identifier: 'ACORDO-ENSAIO-1', mode: 'diaria', daily: '414,00', model_id: X.mod.pickup.id, start_date: '2026-12-01', end_date: '2027-12-31' };
      L.acordoPeloGerente = (await bruno.tenta('POST', '/api/rent/rac/acordos', acordo)).status;
      L.acordo = await adm.post('/api/rent/rac/acordos', acordo); // 8% abaixo da tabela (R$ 450,00)
      L.cotacao = await ana.post('/api/lion/quote', corpo);
      const r = await ana.post('/api/lion/reservations', { ...corpo, customer_name: L.cliente.name, customer_doc: L.cliente.doc, customer_phone: L.cliente.phone, pickup_mode: 'loja', pickup_unit_id: L.unit_id, return_mode: 'loja', return_unit_id: L.unit_id });
      L.resv = r.id; L.code = r.code;
      await bruno.post(`/api/lion/reservations/${r.id}/decision`, { decision: 'aprovar', justification: 'Cliente com Tarifa Acordo' });
      const pre = await bruno.get(`/api/contracts/precheck/${r.id}`);
      L.contrato = await bruno.post('/api/contracts', { reservation_id: r.id, override_reason: pre.pending?.length ? 'Documentos conferidos no balcão' : undefined });
    } });

  // 12 — cancelamento: pedido aprovado e contrato emitido; o cliente desiste na véspera
  locacao({ n: 12, cli: 11, cat: 'popular', carro: 'p4', retirada: '2026-12-16', dias: 2, pedidoEm: '2026-12-14', fim: 'sem_retirada', caso: 'cancelamento antes da retirada',
    depois: async (L) => {
      await A.em('2026-12-15');
      L.cancelContrato = await bruno.tenta('POST', `/api/contracts/${L.contrato.id}/cancel`, { reason: 'Cliente desistiu da viagem', justification: 'Cliente desistiu da viagem' });
      L.cancel = await ana.post(`/api/lion/reservations/${L.resv}/cancel`, { justification: 'Cliente desistiu da viagem' });
    } });

  // 13 — no-show: pedido aprovado e contrato emitido; o cliente não aparece. Ninguém cancela: a aprovação vence (48 h)
  locacao({ n: 13, cli: 1, cat: 'sedan', carro: 's2', retirada: '2026-12-16', dias: 3, fim: 'sem_retirada', caso: 'no-show (aprovação vence sozinha)',
    depois: async (L) => {
      await A.em('2026-12-19');
      L.lista = (await ana.get('/api/lion/reservations')).list?.find?.((r) => r.id === L.resv) || null;
      L.depoisDoPrazo = await ana.get(`/api/lion/reservations/${L.resv}`);
    } });

  // 14 — cliente inadimplente (a fatura da locação 2 venceu em 08/12 e não foi paga): bloqueado; só o administrador desbloqueia
  locacao({ n: 14, cli: 2, cat: 'popular', carro: 'p3', retirada: '2026-12-16', dias: 2, rodou: 350, caso: 'inadimplente bloqueado e desbloqueado pelo administrador',
    aprovar: async (L) => {
      L.bloqueio = await diego.get(`/api/faturamento/inadimplencia/${L.cliente.doc}`);
      L.aprovarBloqueado = await bruno.tenta('POST', `/api/lion/reservations/${L.resv}/decision`, { decision: 'aprovar', justification: 'Cadastro conferido' });
      const corpoDesb = { doc: L.cliente.doc, reason: 'Cliente antigo; combinou pagar a fatura em aberto na retirada', valid_until: '2026-12-22' };
      L.desbloqueioPelaAtendente = (await ana.tenta('POST', '/api/faturamento/inadimplencia/desbloquear', corpoDesb)).status;
      L.desbloqueioPeloGerente = (await bruno.tenta('POST', '/api/faturamento/inadimplencia/desbloquear', corpoDesb)).status;
      L.desbloqueioPeloFinanceiro = (await diego.tenta('POST', '/api/faturamento/inadimplencia/desbloquear', corpoDesb)).status;
      L.desbloqueio = await adm.post('/api/faturamento/inadimplencia/desbloquear', corpoDesb);
      await bruno.post(`/api/lion/reservations/${L.resv}/decision`, { decision: 'aprovar', justification: 'Desbloqueado pelo administrador' });
    } });

  // 15 — fim de semana inteiro, pessoa jurídica, na filial
  locacao({ n: 15, cli: 13, cat: 'popular', carro: 'p4', retirada: '2026-12-12', dias: 2, rodou: 380, caso: 'fim de semana (PJ, filial)' });

  // 16 — sábado 19/12 (15%) + 20 e 21/12 dentro do período de Natal (50%; vale o maior acréscimo do dia)
  locacao({ n: 16, cli: 3, cat: 'popular', carro: 'p1', retirada: '2026-12-19', dias: 3, rodou: 600, caso: 'sábado 15% + Natal 50%' });

  // 17 — Natal inteiro (50% em todas as diárias); paga com juros (R$ 15,00 a mais)
  locacao({ n: 17, cli: 4, cat: 'sedan', carro: 's1', retirada: '2026-12-23', dias: 4, rodou: 800, caso: 'Natal 50%; baixa com juros', pagar: { dias: 3, fn: (L, dia) => receber(L, dia, { valor: L.fatura.total_cents + 1500 }).then(() => { L.juros = 1500; }) } });

  // 18 — Natal; devolve 1 dia depois (diária extra em período de Natal) e com km excedente; paga com desconto de R$ 10,00
  locacao({ n: 18, cli: 5, cat: 'popular', carro: 'p2', retirada: '2026-12-24', dias: 3, rodou: 1350, devolve: { dia: '2026-12-28', hora: '09:00' }, caso: 'Natal + 1 diária de atraso + km excedente; desconto acima da alçada recusado; baixa com desconto recusada',
    fechar: async (L, corpo) => {
      const url = `/api/rent/reservas/${L.resv}/fechamento`;
      const km = L.previa.lines.find((l) => l.key === 'km_excedente');
      // zerar o km excedente (R$ 180,00 de ~R$ 600,00 sugeridos) passa da alçada do balcão (10%) e do gerente comercial (15%)
      L.descontoAcima = await beto.tenta('POST', url, { ...corpo, amounts: { km_excedente: 0 }, justification: 'Cliente reclamou do km excedente' });
      L.descontoAcimaGerente = await bruno.tenta('POST', url, { ...corpo, amounts: { km_excedente: 0 }, justification: 'Cliente reclamou do km excedente' });
      return beto.post(url, { ...corpo, amounts: { km_excedente: km.suggested_cents - 3000 }, justification: 'Cortesia de R$ 30,00 no km excedente' });
    },
    pagar: { dias: 2, fn: async (L, dia) => { const [fe] = await cobrancaDaFatura(L.fatura.id); L.baixaComDesconto = await diego.tenta('POST', `/api/caixa/baixar/${fe.id}`, { account_id: X.conta, paid: dec(L.fatura.total_cents - 1000).replace('.', ','), paid_at: dia }); await receber(L, dia); } } });

  // 19 — camionete com quilometragem livre e proteção ouro, no Natal
  locacao({ n: 19, cli: 6, cat: 'pickup', carro: 'c4', retirada: '2026-12-21', dias: 4, km_package: 'livre', protection: 'ouro', rodou: 2100, caso: 'km livre + proteção ouro (Natal)' });

  // 20 — semana inteira na filial (desconto progressivo maior), com cadeirinha por dia
  locacao({ n: 20, cli: 7, cat: 'popular', carro: 'p5', retirada: '2026-12-18', dias: 7, rodou: 1500, fees: [{ code: 'cadeirinha', qty: 1 }], caso: '7 diárias + cadeirinha' });

  // 21 — sedan depois da oficina; o financeiro emite recibo parcial (metade) e depois dá a baixa do total
  locacao({ n: 21, cli: 8, cat: 'sedan', carro: 's2', retirada: '2026-12-20', dias: 5, rodou: 900, caso: 'recibo parcial + baixa',
    pagar: { dias: 1, fn: async (L, dia) => {
      const metade = Math.floor(L.fatura.total_cents / 2);
      L.reciboParcial = await diego.post(`/api/faturamento/faturas/${L.fatura.id}/recibos`, { amount: dec(metade).replace('.', ','), paid_at: dia, method: 'pix', description: 'Parte do valor' });
      const [fe] = await cobrancaDaFatura(L.fatura.id);
      L.baixaAbaixoDoSaldo = (await diego.tenta('POST', `/api/caixa/baixar/${fe.id}`, { account_id: X.conta, paid: '10,00', paid_at: dia })).status;
      await A.em(dMais(dia, 2));
      L.baixa = await diego.post(`/api/caixa/baixar/${fe.id}`, { account_id: X.conta, paid: dec(L.fatura.total_cents - metade).replace('.', ','), paid_at: A.hoje });
      L.recebido = L.fatura.total_cents; L.recebidoEm = A.hoje;
    } } });

  // 22 — contrato de balcão, sem reserva prévia (o gerente cria, aprova e emite de uma vez; o perfil Balcão não consegue)
  locacao({ n: 22, cli: 9, cat: 'popular', carro: 'p3', retirada: '2026-12-24', hora: '17:30', dias: 2, rodou: 260, pedidoEm: '2026-12-24', caso: 'contrato de balcão (sem reserva)',
    pedido: async (L, corpo) => {
      const b = { ...corpo, customer_id: L.cliente.id, justification: 'Cliente chegou na loja sem reserva', override_reason: 'Documentos conferidos no balcão' };
      L.balcaoPeloPerfilBalcao = (await beto.tenta('POST', '/api/rent/rac/balcao', b)).status;
      const k = await bruno.post('/api/rent/rac/balcao', b);
      L.resv = k.reservation_id; L.code = k.reservation_code; L.contrato = k.contract;
      await ana.put(`/api/rent/reservas/${L.resv}/unidade`, { unit_id: L.unit_id });
    } });

  // 23 — vira o mês com o cliente: sai em 28/12 e só volta em 03/01 (fica aberta no fechamento de dezembro)
  locacao({ n: 23, cli: 10, cat: 'popular', carro: 'p4', retirada: '2026-12-28', dias: 6, aberta: true, caso: 'aberta na virada do mês' });

  // 24 — 10 diárias, pessoa jurídica, com condutor adicional; fatura CANCELADA e emitida de novo (nada some nem duplica)
  locacao({ n: 24, cli: 14, cat: 'sedan', carro: 's3', retirada: '2026-12-15', dias: 10, rodou: 2400, fees: [{ code: 'condutor_adicional', qty: 1 }], caso: '10 diárias (PJ); fatura cancelada e refeita',
    faturada: async (L) => {
      L.faturaCancelada = L.fatura;
      L.cancelarPelaAtendente = (await ana.tenta('POST', `/api/faturamento/faturas/${L.fatura.id}/cancelar`, { reason: 'Teste de permissão' })).status;
      L.cancelarPeloFinanceiro = await diego.tenta('POST', `/api/faturamento/faturas/${L.fatura.id}/cancelar`, { reason: 'Vencimento combinado errado' });
      if (L.cancelarPeloFinanceiro.status >= 400) await adm.post(`/api/faturamento/faturas/${L.fatura.id}/cancelar`, { reason: 'Vencimento combinado errado' });
      await faturar(L, L.devolvidoEm.dia, '2026-12-30');
    } });

  // 25 — entrega no endereço (taxa de entrega fora da proposta, cobrada no fechamento); fatura SUBSTITUÍDA (vencimento novo)
  locacao({ n: 25, cli: 15, cat: 'popular', carro: 'p1', retirada: '2026-12-26', dias: 3, rodou: 420, caso: 'taxa de entrega; fatura substituída',
    local: { pickup_mode: 'endereco', pickup_address: 'Avenida do Ensaio, 500 — Centro', pickup_unit_id: undefined, delivery_fee: '80,00' },
    faturada: async (L) => {
      L.faturaOriginal = L.fatura;
      L.substituirPeloFinanceiro = await diego.tenta('POST', `/api/faturamento/faturas/${L.fatura.id}/substituir`, { motivo: 'Cliente pediu novo vencimento', due_date: '2027-01-08' });
      const nova = L.substituirPeloFinanceiro.status < 400 ? L.substituirPeloFinanceiro.body : await adm.post(`/api/faturamento/faturas/${L.fatura.id}/substituir`, { motivo: 'Cliente pediu novo vencimento', due_date: '2027-01-08' });
      L.substituicao = nova;
      const id = nova.nova?.id ?? nova.new_invoice?.id ?? nova.invoice?.id ?? nova.id;
      L.fatura = await diego.get(`/api/faturamento/faturas/${id}`);
    },
    pagar: false });

  // 26 — reserva feita com 18 dias de antecedência (em 02/12 para 20/12): sem pagamento online, a aprovação vence em 48 h
  locacao({ n: 26, cli: 11, cat: 'popular', carro: 'p3', retirada: '2026-12-20', dias: 3, rodou: 500, pedidoEm: '2026-12-02', caso: 'reserva antecipada (aprovação vence antes da retirada)',
    antesDaSaida: async (L) => {
      L.naRetirada = await ana.get(`/api/lion/reservations/${L.resv}`);
      const t = await carla.tenta('POST', `/api/frota/veiculos/${L.veic.id}/saida`, { kind: 'locacao', reservation_id: L.resv, km_out: L.veic.km, start_date: '2026-12-20' });
      L.saidaComPedidoVencido = t.status; L.saidaMsg = t.body?.error;
      if (t.status < 400) { // (não deveria passar) — segue a locação com esta saída
        throw new Error('a saída passou com o pedido vencido');
      }
      // a equipe refaz: nova versão da proposta (mesmos dados) e nova aprovação, na hora da retirada
      L.novaVersao = await ana.tenta('PUT', `/api/lion/reservations/${L.resv}`, { ...L.corpo, customer_name: L.cliente.name, customer_doc: L.cliente.doc, customer_phone: L.cliente.phone });
      if (L.novaVersao.status >= 400) {
        // pedido vencido não aceita alteração: abre-se um pedido NOVO
        const r = await ana.post('/api/lion/reservations', { ...L.corpo, customer_name: L.cliente.name, customer_doc: L.cliente.doc, customer_phone: L.cliente.phone, pickup_mode: 'loja', pickup_unit_id: L.unit_id, return_mode: 'loja', return_unit_id: L.unit_id });
        L.resvVencida = L.resv; L.resv = r.id; L.code = r.code;
      }
      await bruno.post(`/api/lion/reservations/${L.resv}/decision`, { decision: 'aprovar', justification: 'Reaprovado na retirada' });
      const pre = await bruno.get(`/api/contracts/precheck/${L.resv}`);
      L.contratoAntigo = L.contrato;
      const k = await bruno.tenta('POST', '/api/contracts', { reservation_id: L.resv, override_reason: pre.pending?.length ? 'Documentos conferidos no balcão' : undefined });
      if (k.status < 400) L.contrato = k.body; else L.contratoNovoErro = k.body;
      L.det = await ana.get(`/api/lion/reservations/${L.resv}`);
      L.totalAntes = L.total; L.total = L.det.approved_total_cents;
      L.cotacaoGravada = L.det.quote || L.cotacaoGravada;
    } });
}
