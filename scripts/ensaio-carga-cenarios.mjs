// Frente 212 — ENSAIO DE USO SIMULTÂNEO, parte 2: OS CENÁRIOS de corrida (o motor está em ensaio-carga-corridas.mjs).
// Cada cenário: prepara em série, dispara as ações JUNTAS (mesma pessoa = duplo clique; pessoas diferentes = duas
// atendentes) e confere no banco. Dados fictícios; o gateway de pagamento é o FALSO local (test/apoio-asaas-falso.js).
import fs from 'node:fs';
import { subirAsaasFalso } from '../test/apoio-asaas-falso.js';
import { corridas } from './ensaio-carga-corridas.mjs';

export async function rodarCorridas(dataDir, opt = {}) {
  const asaas = await subirAsaasFalso();
  process.env.ZAPDESK_TESTE_ASAAS_URL = asaas.base; // SÓ teste: o servidor fala com o gateway falso em 127.0.0.1
  let K;
  try {
    K = await corridas(dataDir, opt);
    await cenarios(K, asaas);
    return { T: K.T, chamadasGateway: asaas.G.chamadas.length };
  } finally {
    if (K) await K.E.parar();
    await asaas.parar(); delete process.env.ZAPDESK_TESTE_ASAAS_URL;
  }
}

async function cenarios(K, asaas) {
  const { E, X, P, corrida, dupla, dois, umOk, ate, pedido, aprovar, contrato, saida, devolver, faturaAvulsa, corpoFech, corpoLote, carro, cliente, itensOk, um, ler, n, HOJE, ts, diaDe, DIA, dec, cnpj, reps, log } = K;
  const adm = P.adm;
  const reais = (c) => dec(c).replace('.', ',');

  // ================================================================================================= reserva e saída
  await corrida('aprovar-mesmo-pedido', 'Duas pessoas aprovam o MESMO pedido de reserva', {
    prepara: () => pedido(),
    acoes: (L, i) => dois(i, P.bruno, P.bia, 'POST', `/api/lion/reservations/${L.id}/decision`, { decision: 'aprovar', justification: 'Cadastro e CNH conferidos' }),
    confere: (L) => {
      const r = um('SELECT status, approved_by FROM reservation_requests WHERE id = ?', L.id);
      const aprov = n("SELECT COUNT(*) FROM reservation_events WHERE request_id = ? AND action = 'decisao_aprovar'", L.id);
      return r.status === 'aprovada' && aprov === 1 ? '' : `situação ${r.status}, ${aprov} aprovação(ões) na auditoria`;
    },
  });

  // último carro da categoria: a Tabela de preços diz que só há 1 unidade do Sedan; dois pedidos para o MESMO período
  const daCategoria = (await adm.get('/api/lion/catalog')).models.filter((m) => m.category_id === X.mod.sedan.category_id);
  for (const m of daCategoria) await adm.put(`/api/lion/models/${m.id}`, { units: m.id === X.mod.sedan.id ? 1 : 0 });
  let diaSedan = 400;
  await corrida('ultimo-carro', 'Duas atendentes aprovam, juntas, dois pedidos para o ÚLTIMO carro da categoria no mesmo período', {
    prepara: async () => { diaSedan += 5; return [await pedido({ modelo: X.mod.sedan.id, dia: diaSedan }), await pedido({ modelo: X.mod.sedan.id, dia: diaSedan })]; },
    acoes: ([a, b]) => [() => P.bruno.tenta('POST', `/api/lion/reservations/${a.id}/decision`, { decision: 'aprovar', justification: 'Cadastro conferido' }), () => P.bia.tenta('POST', `/api/lion/reservations/${b.id}/decision`, { decision: 'aprovar', justification: 'Cadastro conferido' })],
    confere: ([a, b]) => { const ap = n("SELECT COUNT(*) FROM reservation_requests WHERE id IN (?, ?) AND status = 'aprovada'", a.id, b.id); return ap <= 1 ? '' : `${ap} pedidos aprovados para 1 carro`; },
  });
  for (const m of daCategoria) await adm.put(`/api/lion/models/${m.id}`, { units: 5000 });

  await corrida('saida-mesmo-carro', 'Duas saídas do MESMO carro (duas locações diferentes)', {
    prepara: async () => { const v = carro(); const a = await ate('contrato'); const b = await ate('contrato'); return { v, a, b }; },
    acoes: ({ v, a, b }) => [[P.carla, a], [P.caio, b]].map(([q, L]) => () => q.tenta('POST', `/api/frota/veiculos/${v.id}/saida`, { kind: 'locacao', reservation_id: L.id, km_out: v.km, start_date: HOJE, end_date: diaDe(L.fim) })),
    confere: async ({ v }) => {
      const abertos = ler("SELECT id FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL AND kind != 'reserva'", v.id);
      for (const u of abertos) await P.carla.post(`/api/frota/usos/${u.id}/devolucao`, { km_in: v.km, returned_at: HOJE }); // devolve o pátio para a próxima repetição
      return abertos.length === 1 ? '' : `${abertos.length} saídas abertas no mesmo carro`;
    },
  });

  await corrida('saida-duplo-clique', 'Duplo clique na saída do carro (mesma locação)', {
    prepara: async () => { const L = await ate('contrato'); L.veic = carro(); return L; },
    acoes: (L, i) => dois(i, P.carla, P.caio, 'POST', `/api/frota/veiculos/${L.veic.id}/saida`, { kind: 'locacao', reservation_id: L.id, km_out: L.veic.km, start_date: HOJE, end_date: diaDe(L.fim) }),
    confere: async (L) => {
      const usos = ler('SELECT id, returned_at FROM fleet_uses WHERE reservation_id = ?', L.id);
      for (const u of usos.filter((x) => !x.returned_at)) await P.carla.post(`/api/frota/usos/${u.id}/devolucao`, { km_in: L.veic.km, returned_at: HOJE });
      return usos.length === 1 ? '' : `${usos.length} saídas para a mesma locação`;
    },
  });

  // ================================================================================================= contrato e fechamento
  await corrida('contrato-duplo', 'Duplo envio de "emitir contrato"', {
    prepara: () => ate('aprovado'),
    acoes: (L, i) => dois(i, P.bruno, P.bia, 'POST', '/api/contracts', { reservation_id: L.id, override_reason: 'Documentos conferidos no balcão' }),
    confere: (L) => { const c = n("SELECT COUNT(*) FROM contracts WHERE reservation_id = ? AND status != 'cancelado'", L.id); return c === 1 ? '' : `${c} contratos vigentes para o mesmo pedido`; },
  });

  await corrida('devolucao-dupla', 'Duplo envio da devolução do carro', {
    prepara: () => ate('rua'),
    acoes: (L, i) => dois(i, P.carla, P.caio, 'POST', `/api/frota/usos/${L.uso}/devolucao`, { km_in: L.veic.km + 200, returned_at: HOJE }),
    confere: (L) => { const v = um('SELECT km, status FROM fleet_vehicles WHERE id = ?', L.veic.id); L.veic.km += 200; return v.km === L.veic.km ? '' : `km do carro ficou ${v.km}, esperado ${L.veic.km}`; },
  });

  await corrida('fechamento-duplo', 'Duplo envio de "fechar a locação"', {
    prepara: async () => { const L = await ate('devolvido'); L.corpo = await corpoFech(L); return L; },
    acoes: (L, i) => dois(i, P.beto, P.bela, 'POST', `/api/rent/reservas/${L.id}/fechamento`, L.corpo),
    confere: (L) => { const c = n("SELECT COUNT(*) FROM rent_closings WHERE reservation_id = ? AND status = 'fechado'", L.id); return c === 1 ? '' : `${c} fechamentos vigentes`; },
  });

  // ================================================================================================= faturamento
  await corrida('fatura-rac-dupla', 'Duplo envio de "gerar fatura" da locação (Faturamento em lote)', {
    prepara: () => ate('fechado'),
    acoes: (L, i) => dois(i, P.diego, P.dani, 'POST', '/api/faturamento/lote', corpoLote(L)),
    confere: (L) => {
      const f = n("SELECT COUNT(*) FROM invoices WHERE reservation_id = ? AND status != 'cancelada'", L.id);
      const e = n("SELECT COUNT(*) FROM fin_entries WHERE source = 'faturamento' AND status != 'cancelado' AND source_ref IN (SELECT 'fatura:' || id FROM invoices WHERE reservation_id = ?)", L.id);
      const r = n("SELECT COUNT(*) FROM invoice_drafts WHERE status NOT IN ('emitido', 'descartado') AND id IN (SELECT draft_id FROM invoice_draft_items WHERE origin_type = 'rac' AND origin_id = ?)", L.id);
      return f === 1 && e === 1 ? '' : `${f} faturas, ${e} cobranças, ${r} rascunho(s) pendente(s)`;
    },
  });

  const rascunho = async (valor = '500,00', extra = {}) => { const c = cliente(Math.floor(Math.random() * 11)); return P.diego.post('/api/faturamento/rascunhos', { customer_doc: c.doc, customer_name: c.name, entity_id: X.ent, issue_date: HOJE, due_date: '2026-12-20', items: [{ description: 'Locação mensal de veículo (fictício)', unit: valor, category: 'locacao' }], ...extra }); };
  await corrida('rascunho-emitir-duplo', 'Duplo envio de "emitir" o rascunho da fatura', {
    prepara: () => rascunho(),
    acoes: (d, i) => dois(i, P.diego, P.dani, 'POST', `/api/faturamento/rascunhos/${d.id}/emitir`, {}),
    confere: (d) => { const f = n("SELECT COUNT(*) FROM invoices WHERE internal_notes LIKE ?", `Rascunho #${d.id} %`); return f === 1 ? '' : `${f} faturas do mesmo rascunho`; },
  });

  await corrida('parcelar-duplo', 'Duplo envio de "emitir" fatura PARCELADA (3 parcelas)', {
    prepara: () => rascunho('1.000,00', { parcelas: 3, intervalo_dias: 30 }),
    acoes: (d, i) => dois(i, P.diego, P.dani, 'POST', `/api/faturamento/rascunhos/${d.id}/emitir`, {}),
    confere: (d) => {
      const f = ler('SELECT id, total_cents FROM invoices WHERE internal_notes LIKE ?', `Rascunho #${d.id} %`);
      if (f.length !== 1) return `${f.length} faturas`;
      const p = um("SELECT COUNT(*) AS q, SUM(amount_cents) AS s FROM fin_entries WHERE source_ref LIKE ? AND status != 'cancelado'", `fatura:${f[0].id}%`);
      return p.q === 3 && p.s === f[0].total_cents ? '' : `${p.q} parcelas somando ${p.s} (fatura ${f[0].total_cents})`;
    },
  });

  await corrida('desconto-duplo', 'Duplo envio do desconto de 10% no rascunho (limite do financeiro: 10%)', {
    prepara: () => rascunho('1.000,00'),
    acoes: (d, i) => dois(i, P.diego, P.dani, 'POST', `/api/faturamento/rascunhos/${d.id}/desconto`, { percent: '10', category: 'locacao', reason: 'Desconto comercial negociado com o cliente' }),
    confere: async (d) => { const t = (await P.diego.get(`/api/faturamento/rascunhos/${d.id}`)).total_cents; return t === 90000 ? '' : `total ficou ${t} (esperado 90000: um desconto só)`; },
  });

  await corrida('cancelar-fatura-duplo', 'Duplo envio de "cancelar fatura"', {
    prepara: () => faturaAvulsa(),
    acoes: (F, i) => dois(i, adm, adm, 'POST', `/api/faturamento/faturas/${F.fatura}/cancelar`, { reason: 'Emitida por engano' }),
    confere: (F) => { const a = n("SELECT COUNT(*) FROM fin_entries WHERE source_ref LIKE ? AND status = 'aberto'", `fatura:${F.fatura}%`); const s = um('SELECT status FROM invoices WHERE id = ?', F.fatura).status; return s === 'cancelada' && a === 0 ? '' : `fatura ${s}, ${a} cobrança(s) aberta(s)`; },
  });

  // ================================================================================================= recebimento
  const saldoConta = (id) => n('SELECT COALESCE(SUM(amount_cents), 0) FROM fin_movements WHERE account_id = ?', id);
  await corrida('baixa-dupla', 'Duplo envio da baixa (recebimento) da mesma cobrança', {
    prepara: async () => ({ ...(await faturaAvulsa()), antes: saldoConta(X.conta) }),
    acoes: (F, i) => dois(i, P.diego, P.dani, 'POST', `/api/caixa/baixar/${F.cobranca.id}`, { account_id: X.conta, paid: reais(F.total), paid_at: HOJE }),
    confere: (F) => {
      const m = n('SELECT COUNT(*) FROM fin_movements WHERE fin_entry_id = ?', F.cobranca.id);
      const dif = saldoConta(X.conta) - F.antes;
      return m === 1 && dif === F.total ? '' : `${m} movimentações; o caixa subiu ${dif} (esperado ${F.total})`;
    },
  });

  await corrida('pagar-fatura-duplo', 'Duplo envio de "marcar fatura como paga"', {
    prepara: () => faturaAvulsa(),
    acoes: (F, i) => dois(i, P.diego, P.dani, 'POST', `/api/faturamento/faturas/${F.fatura}/pagar`, { paid_at: HOJE, method: 'pix' }),
    confere: (F) => { const r = n("SELECT COUNT(*) FROM receipts WHERE invoice_id = ? AND status != 'cancelado'", F.fatura); const s = um('SELECT status FROM invoices WHERE id = ?', F.fatura).status; return s === 'paga' && r <= 1 ? '' : `fatura ${s}, ${r} recibos`; },
  });

  await corrida('estorno-duplo', 'Duplo envio do estorno de uma baixa', {
    prepara: async () => { const F = await faturaAvulsa(); const b = await P.diego.post(`/api/caixa/baixar/${F.cobranca.id}`, { account_id: X.conta, paid: reais(F.total), paid_at: HOJE }); return { ...F, mov: b.movement.id, antes: saldoConta(X.conta) }; },
    acoes: (F, i) => dois(i, P.diego, P.dani, 'POST', `/api/caixa/movimentacoes/${F.mov}/estornar`, { reason: 'Baixa feita na cobrança errada' }),
    confere: (F) => { const dif = saldoConta(X.conta) - F.antes; const e = um('SELECT status FROM fin_entries WHERE id = ?', F.cobranca.id).status; return dif === -F.total ? '' : `o caixa mudou ${dif} (esperado ${-F.total}); cobrança ${e}`; },
  });

  await corrida('recibo-duplo', 'Duplo envio de recibo pelo valor TOTAL da fatura', {
    prepara: () => faturaAvulsa(),
    acoes: (F, i) => dois(i, P.diego, P.dani, 'POST', `/api/faturamento/faturas/${F.fatura}/recibos`, { amount: reais(F.total), paid_at: HOJE, method: 'pix', description: 'Pagamento da fatura' }),
    confere: (F) => { const r = um("SELECT COUNT(*) AS q, COALESCE(SUM(amount_cents), 0) AS s FROM receipts WHERE invoice_id = ? AND status != 'cancelado'", F.fatura); return r.s <= F.total ? '' : `${r.q} recibos somando ${r.s} para uma fatura de ${F.total}`; },
  });

  await corrida('parcial-duplo', 'Duplo envio da baixa PARCIAL de uma cobrança avulsa (o saldo vira cobrança nova)', {
    prepara: async () => { const c = cliente(900 + Math.floor(Math.random() * 50)); const e = await P.diego.post('/api/financeiro/lancamentos', { audience: 'cliente', doc: c.doc, name: c.name, description: 'Cobrança avulsa (fictícia)', amount: '400,00', due_date: HOJE }); return { id: e.id, antes: n('SELECT COUNT(*) FROM fin_entries'), mov: n('SELECT COUNT(*) FROM fin_movements') }; },
    acoes: (F, i) => dois(i, P.diego, P.dani, 'POST', `/api/financeiro/lancamentos/${F.id}/parcial`, { paid: '100,00', paid_at: HOJE, account_id: X.conta }),
    confere: (F, rs) => { const novas = n('SELECT COUNT(*) FROM fin_entries') - F.antes; const mov = n('SELECT COUNT(*) FROM fin_movements') - F.mov; const oks = rs.filter((r) => r.status === 200).length; return oks === 1 && novas <= 1 && mov <= 1 ? '' : `${oks} baixas aceitas, ${novas} cobrança(s) nova(s), ${mov} entrada(s) no caixa`; },
  });

  // ================================================================================================= duas pessoas na mesma ficha
  {
    const comVersao = async (quem, metodo, url, corpo, versao) => {
      if (!E.S.pessoas[quem.nome]?.cookie) await quem.tenta('GET', '/api/me');
      const res = await fetch(E.S.base + url, { method: metodo, headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36', cookie: E.S.pessoas[quem.nome].cookie, ...(versao ? { 'X-Versao-Lida': versao } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
      return { status: res.status, versao: res.headers.get('x-versao'), body: await res.json().catch(() => ({})) };
    };
    // as duas abrem a ficha, cada uma muda um campo e as duas salvam JUNTAS: uma grava, a outra é avisada (nada some em silêncio)
    const disputa = (chave, nome, url, corpo, campoA, campoB, tabela, [qa, qb] = [P.bruno, P.bia]) => corrida(chave, nome, {
      prepara: async (i) => { const alvo = await url(i); const [a, b] = [await comVersao(qa, 'GET', alvo), await comVersao(qb, 'GET', alvo)]; return { alvo, a, b, base: await corpo(a.body), i }; },
      acoes: (F) => [() => comVersao(qa, 'PUT', F.alvo, { ...F.base, ...campoA(F.i) }, F.a.versao), () => comVersao(qb, 'PUT', F.alvo, { ...F.base, ...campoB(F.i) }, F.b.versao)],
      confere: (F, rs) => {
        const oks = rs.filter((r) => r.status === 200).length, avisos = rs.filter((r) => r.status === 409 && r.body.code === 'ALTERADO_POR_OUTRA_PESSOA').length;
        if (!F.a.versao) return 'a ficha não devolve a versão (sem aviso de alteração por outra pessoa)';
        const linha = um(`SELECT * FROM ${tabela} WHERE id = ?`, Number(F.alvo.split('/').pop()));
        const [ka, va] = Object.entries(campoA(F.i))[0], [kb, vb] = Object.entries(campoB(F.i))[0];
        const ficou = rs[0].status === 200 ? String(linha[ka]) === String(va) : String(linha[kb]) === String(vb);
        return oks === 1 && avisos === 1 && ficou ? '' : `${oks} gravação(ões), ${avisos} aviso(s)`;
      },
    });
    const cliCorpo = (c) => ({ type: c.type, name: c.name, doc: c.doc, phone: c.phone, email: c.email, cnh_number: c.cnh_number, cnh_expires: c.cnh_expires, street: c.street, number: c.number, city: c.city, state: c.state, cep: c.cep, district: c.district });
    await disputa('ficha-cliente', 'Duas pessoas salvam JUNTAS a ficha do mesmo cliente (cada uma mudou um campo)', (i) => `/api/crm/customers/${cliente(700 + i).id}`, cliCorpo, (i) => ({ cnh_expires: `2031-01-${String(1 + (i % 27)).padStart(2, '0')}` }), (i) => ({ district: `Bairro ${i}` }), 'customers');
    const carroCorpo = (v) => ({ plate: v.plate, brand: v.brand, model: v.model, year: v.year, km: v.km, category: v.category, color: v.color, unit_id: v.unit_id });
    await disputa('ficha-carro', 'Duas pessoas salvam JUNTAS a ficha do mesmo carro', async () => `/api/frota/veiculos/${carro().id}`, carroCorpo, (i) => ({ color: `Prata ${i}` }), (i) => ({ notes: `Observação ${i}` }), 'fleet_vehicles', [P.carla, P.caio]);
  }

  // ================================================================================================= gateway (falso, local)
  await adm.put('/api/integracoes/gateway_pagamento/credenciais/api_key', { value: asaas.G.chave });
  const token = (await adm.post('/api/pagamentos/config/token-webhook')).token;
  await adm.post('/api/pagamentos/config/testar');
  const contaGateway = (await P.diego.post('/api/caixa/contas', { name: 'Gateway de pagamento (simulado)', type: 'gateway', entity_id: X.ent, opening_balance: '0,00', opening_date: '2026-12-01' })).id;
  const entregar = (corpo) => asaas.entregar(E.S.base, 1, token, corpo);

  await corrida('link-duplo', 'Duplo envio de "gerar link/Pix de pagamento" da fatura', {
    prepara: () => faturaAvulsa(),
    acoes: (F, i) => dois(i, P.diego, P.dani, 'POST', `/api/pagamentos/faturas/${F.fatura}/cobrancas`, { tipo: 'pix' }),
    confere: (F) => { const g = n("SELECT COUNT(*) FROM gateway_charges WHERE invoice_id = ? AND status NOT IN ('cancelada', 'cancelado', 'removida')", F.fatura); return g === 1 ? '' : `${g} cobranças ativas no gateway para a mesma fatura`; },
  });

  await corrida('checkout-duplo', 'Duplo envio de "gerar link de pagamento" da reserva aprovada', {
    prepara: () => ate('aprovado'),
    acoes: (L, i) => dois(i, P.diego, P.dani, 'POST', `/api/lion/reservations/${L.id}/checkout`, {}),
    confere: (L) => { const p = n("SELECT COUNT(*) FROM payments WHERE request_id = ? AND status NOT IN ('cancelado', 'cancelada', 'expirado', 'falhou')", L.id); return p === 1 ? '' : `${p} pagamentos ativos para a mesma reserva`; },
  });

  const comCobranca = async () => { const F = await faturaAvulsa(); const c = (await P.diego.post(`/api/pagamentos/faturas/${F.fatura}/cobrancas`, { tipo: 'pix' })).list[0]; return { ...F, ref: c.provider_ref, antesBanco: saldoConta(X.conta), antesGw: saldoConta(contaGateway) }; };
  const pagaUmaVez = (F) => {
    const movs = n('SELECT COUNT(*) FROM fin_movements WHERE fin_entry_id = ?', F.cobranca.id);
    const subiu = (saldoConta(X.conta) - F.antesBanco) + (saldoConta(contaGateway) - F.antesGw);
    const e = um('SELECT status FROM fin_entries WHERE id = ?', F.cobranca.id).status;
    const inv = um('SELECT status FROM invoices WHERE id = ?', F.fatura).status;
    return e === 'pago' && inv === 'paga' && movs <= 1 && subiu <= F.total ? '' : `cobrança ${e}, fatura ${inv}, ${movs} movimentações, caixa subiu ${subiu} (fatura ${F.total})`;
  };
  await corrida('webhook-duplo', 'O MESMO aviso de pagamento do gateway chega duas vezes juntas', {
    prepara: comCobranca,
    acoes: (F) => { const ev = asaas.pagar(F.ref, { forma: 'PIX', data: HOJE }); return [() => entregar(ev), () => entregar(ev)]; },
    confere: pagaUmaVez,
  });
  await corrida('webhook-dois-eventos', 'Dois avisos DIFERENTES do mesmo pagamento (recebido + confirmado) chegam juntos', {
    prepara: comCobranca,
    acoes: (F) => { const ev = asaas.pagar(F.ref, { forma: 'PIX', data: HOJE }); const ev2 = asaas.evento('PAYMENT_CONFIRMED', F.ref); return [() => entregar(ev), () => entregar(ev2)]; },
    confere: pagaUmaVez,
  });
  await corrida('webhook-e-baixa', 'Aviso de pagamento do gateway chega JUNTO com a baixa manual da mesma cobrança', {
    prepara: comCobranca,
    acoes: (F) => { const ev = asaas.pagar(F.ref, { forma: 'PIX', data: HOJE }); return [() => entregar(ev), () => P.diego.tenta('POST', `/api/caixa/baixar/${F.cobranca.id}`, { account_id: X.conta, paid: reais(F.total), paid_at: HOJE })]; },
    confere: pagaUmaVez,
  });

  // ================================================================================================= caução
  await corrida('caucao-manual-dupla', 'Duplo envio da caução em dinheiro na saída', {
    prepara: () => ate('rua'),
    acoes: (L, i) => dois(i, P.carla, P.caio, 'POST', `/api/frota/caucao/saida/${L.uso}/manual`, { forma: 'dinheiro', valor: '1.000,00', observacao: 'Recebida em dinheiro no balcão' }),
    confere: async (L) => { const d = ler("SELECT id FROM fleet_deposits WHERE use_id = ? AND status NOT IN ('cancelada', 'cancelado')", L.uso); L.dep = d[0]?.id; await devolver(L); return d.length === 1 ? '' : `${d.length} cauções para a mesma saída`; },
  });
  await corrida('caucao-liberar-dupla', 'Duplo envio de "liberar a caução"', {
    prepara: async () => { const L = await ate('rua'); L.dep = (await P.carla.post(`/api/frota/caucao/saida/${L.uso}/manual`, { forma: 'dinheiro', valor: '1.000,00', observacao: 'Recebida em dinheiro no balcão' })).id; await devolver(L); return L; },
    acoes: (L, i) => dois(i, P.diego, P.dani, 'POST', `/api/frota/caucao/${L.dep}/liberar`, { motivo: 'Carro devolvido sem pendência', detalhe: 'Carro devolvido sem pendência' }),
    confere: (L) => { const ev = n("SELECT COUNT(*) FROM fleet_deposit_events WHERE deposit_id = ? AND kind LIKE '%liber%'", L.dep); return ev <= 1 ? '' : `${ev} liberações registradas`; },
  });
  await corrida('caucao-cartao-dupla', 'Duplo envio da caução no cartão (pré-autorização no gateway)', {
    prepara: () => ate('rua'),
    acoes: (L, i) => dois(i, P.carla, P.caio, 'POST', `/api/frota/caucao/saida/${L.uso}/cartao`, { valor: '1.000,00' }),
    confere: async (L) => { const d = ler("SELECT id, provider_ref FROM fleet_deposits WHERE use_id = ? AND status NOT IN ('cancelada', 'cancelado', 'falhou')", L.uso); L.deps = d; return d.length === 1 ? '' : `${d.length} cauções (pré-autorizações) para a mesma saída`; },
  });
  await corrida('caucao-capturar-dupla', 'Duplo envio de "capturar a caução" (cobrança no cartão do cliente)', {
    prepara: async () => {
      const L = await ate('rua');
      await P.carla.post(`/api/frota/caucao/saida/${L.uso}/cartao`, { valor: '1.000,00' });
      L.dep = um('SELECT id, provider_ref FROM fleet_deposits WHERE use_id = ? ORDER BY id DESC', L.uso);
      await entregar(asaas.autorizar(L.dep.provider_ref));
      await devolver(L);
      return L;
    },
    acoes: (L, i) => dois(i, P.diego, P.dani, 'POST', `/api/frota/caucao/${L.dep.id}/capturar`, { valor: '100,00', motivo_tipo: 'km', motivo: 'Parte do km excedente da locação' }),
    confere: (L) => { const cap = asaas.chamadasDe('POST', new RegExp(`/payments/${L.dep.provider_ref}/captureAuthorizedPayment`)).length; const d = um('SELECT * FROM fleet_deposits WHERE id = ?', L.dep.id); return cap === 1 ? '' : `${cap} capturas pedidas ao gateway (situação ${d.status})`; },
  });

  const caucaoAutorizada = async () => {
    const L = await ate('rua');
    await P.carla.post(`/api/frota/caucao/saida/${L.uso}/cartao`, { valor: '1.000,00' });
    L.dep = um('SELECT id, provider_ref FROM fleet_deposits WHERE use_id = ? ORDER BY id DESC', L.uso);
    await entregar(asaas.autorizar(L.dep.provider_ref));
    await devolver(L);
    return L;
  };
  const noGateway = (L, re) => asaas.chamadasDe('POST', new RegExp(`/payments/${L.dep.provider_ref}/${re}`)).length;
  await corrida('caucao-liberar-cartao-dupla', 'Duplo envio de "liberar a caução" do cartão (remove a pré-autorização no gateway)', {
    prepara: caucaoAutorizada,
    acoes: (L, i) => dois(i, P.diego, P.dani, 'POST', `/api/frota/caucao/${L.dep.id}/liberar`, { motivo: 'Carro devolvido sem pendência' }),
    confere: (L) => { const rem = asaas.chamadasDe('DELETE', new RegExp(`/payments/${L.dep.provider_ref}$`)).length; const f = n("SELECT COUNT(*) FROM fleet_deposit_events WHERE deposit_id = ? AND kind = 'liberacao_falhou'", L.dep.id); const st = um('SELECT status FROM fleet_deposits WHERE id = ?', L.dep.id).status; return rem === 1 && f === 0 && st === 'liberada' ? '' : `${rem} remoções pedidas ao gateway, ${f} "liberação falhou" no histórico (situação ${st})`; },
  });
  await corrida('caucao-capturar-e-liberar', 'Uma pessoa CAPTURA e outra LIBERA a mesma caução no mesmo instante', {
    prepara: caucaoAutorizada,
    acoes: (L) => [() => P.diego.tenta('POST', `/api/frota/caucao/${L.dep.id}/capturar`, { motivo_tipo: 'km', motivo: 'Km excedente da locação' }), () => P.dani.tenta('POST', `/api/frota/caucao/${L.dep.id}/liberar`, { motivo: 'Carro devolvido sem pendência' })],
    confere: (L, rs) => { const cap = noGateway(L, 'captureAuthorizedPayment'); const rem = asaas.chamadasDe('DELETE', new RegExp(`/payments/${L.dep.provider_ref}$`)).length; return cap + rem === 1 && umOk(rs) === 1 ? '' : `o gateway recebeu ${cap} captura(s) e ${rem} remoção(ões) da mesma caução; ${umOk(rs)} pedidos aceitos`; },
  });
  await corrida('cobranca-cancelar-dupla', 'Duplo envio de "cancelar a cobrança" (Pix/boleto) no gateway', {
    prepara: async () => { const F = await faturaAvulsa(); const c = (await P.diego.post(`/api/pagamentos/faturas/${F.fatura}/cobrancas`, { tipo: 'pix' })).list[0]; return { ...F, c }; },
    acoes: (F, i) => dois(i, P.diego, P.dani, 'POST', `/api/pagamentos/cobrancas/${F.c.id}/cancelar`, { motivo: 'Cliente vai pagar por transferência' }),
    confere: (F, rs) => { const rem = asaas.chamadasDe('DELETE', new RegExp(`/payments/${F.c.provider_ref}$`)).length; return rem === 1 && !rs.some((r) => r.status >= 500 || r.status === 422) ? '' : `${rem} cancelamentos pedidos ao gateway`; },
  });

  // ================================================================================================= multas
  let ait = 0;
  await corrida('multa-dupla', 'Duplo envio de "lançar multa" (mesmo auto de infração)', {
    prepara: () => ({ ait: `AIT-CORRIDA-${String(++ait).padStart(4, '0')}`, v: carro() }),
    acoes: (m, i) => dois(i, P.carla, P.caio, 'POST', '/api/frota/multas', { plate: m.v.plate, infraction_date: '2026-11-20', ait: m.ait, amount: '195,23', organ: 'DETRAN-MT', code: '745-50', description: 'Velocidade até 20% acima da máxima', notified_at: HOJE, due_date: '2027-01-15' }),
    confere: (m) => { const q = n('SELECT COUNT(*) FROM fleet_fines WHERE ait = ?', m.ait); return q === 1 ? '' : `${q} multas com o mesmo auto`; },
  });
  // multa de uma locação encerrada: repasse ao cliente (fatura) e conta a pagar ao órgão
  const multaDeCliente = async () => {
    const L = await ate('devolvido');
    const m = await P.carla.post('/api/frota/multas', { plate: L.veic.plate, infraction_date: HOJE, ait: `AIT-CORRIDA-${String(++ait).padStart(4, '0')}`, amount: '130,16', organ: 'SEMOB Cuiabá', code: '554-12', description: 'Estacionar em desacordo com a sinalização', notified_at: HOJE, due_date: '2027-01-15' });
    await P.carla.put(`/api/frota/multas/${m.id}`, { status: 'indicada', driver_name: L.cli.name, driver_doc: L.cli.doc, indicated_at: HOJE, charge: 'cobrar' });
    return { id: m.id, L };
  };
  await corrida('multa-repasse-duplo', 'Duplo envio do repasse da multa ao cliente (fatura da multa)', {
    prepara: multaDeCliente,
    acoes: (m, i) => dois(i, P.diego, P.dani, 'POST', '/api/faturamento/lote', { origem: 'multa', ids: [m.id], emitir: true, entity_id: X.ent, issue_date: HOJE, due_date: '2026-12-28' }),
    confere: (m) => { const it = n("SELECT COUNT(*) FROM invoice_draft_items WHERE origin_type = 'multa' AND origin_id = ? AND category = 'multa' AND kind = 'cobranca' AND draft_id IN (SELECT id FROM invoice_drafts WHERE status != 'descartado')", m.id); const f = um('SELECT charge FROM fleet_fines WHERE id = ?', m.id).charge; return it === 1 ? '' : `a multa entrou ${it} vezes em fatura/rascunho (situação da cobrança: ${f})`; },
  });
  await corrida('multa-conta-pagar-dupla', 'Duplo envio de "gerar conta a pagar" da multa (rascunho) e da confirmação', {
    prepara: multaDeCliente,
    acoes: (m, i) => dois(i, P.diego, P.dani, 'POST', `/api/faturamento/multas/${m.id}/conta-pagar`, { due_date: '2027-01-15', organ_doc: cnpj(41) }),
    confere: async (m, rs, i) => {
      const d = ler("SELECT id FROM fine_payable_drafts WHERE fine_id = ? AND status != 'descartado'", m.id);
      if (d.length !== 1) return `${d.length} rascunhos de conta a pagar para a mesma multa`;
      await Promise.all(dois(i, P.diego, P.dani, 'POST', `/api/faturamento/contas-pagar-multas/${d[0].id}/confirmar`, { organ_doc: cnpj(41) }).map((f) => f()));
      const e = n("SELECT COUNT(*) FROM fin_entries WHERE source = 'multa_orgao' AND status != 'cancelado' AND source_ref LIKE ?", `%${m.id}`);
      return e === 1 ? '' : `${e} contas a pagar ao órgão para a mesma multa`;
    },
  });

  // ================================================================================================= compras e estoque
  const local = (await P.carla.post('/api/compras/locais', { name: 'Almoxarifado da matriz', unit_id: X.un.cba })).id;
  const item = (await P.carla.post('/api/compras/itens', { code: 'FO-COR', description: 'Filtro de óleo', unit: 'un', category: 'peca', min_qty: 0 })).id;
  const fornecedor = { name: 'Autopeças Corrida Ltda', doc: cnpj(22) };
  const saldoItem = () => n('SELECT COALESCE(SUM(qty_milli), 0) FROM stock_balances WHERE item_id = ?', item) / 1000;
  /** Requisição com 1 item (qtd) levada até a etapa: 'aprovada' | 'emitida' | 'recebida'. */
  async function compra(qtd, etapa) {
    const req = await adm.post('/api/compras/pedidos', { title: 'Filtros para as revisões', location_id: local, items: [{ item_id: item, description: 'Filtro de óleo', qty: qtd, unit: '50,00' }] });
    const linhas = (await adm.get(`/api/compras/pedidos/${req.id}`)).items || [];
    const q = await adm.post(`/api/compras/pedidos/${req.id}/cotacoes`, { supplier_name: fornecedor.name, supplier_doc: fornecedor.doc, prices: { [linhas[0].id]: '50,00' }, delivery_days: 3, payment_terms: '28 dias' });
    const qid = (q.quotes || [])[0]?.id ?? q.id;
    await adm.post(`/api/compras/pedidos/${req.id}/cotacoes/${qid}/escolher`, { justification: 'Único fornecedor cotado' });
    const env = await adm.post(`/api/compras/pedidos/${req.id}/enviar`, {});
    await adm.post(`/api/compras/pedidos/${req.id}/aprovar`, { rev: env.rev, note: 'Dentro do orçamento' });
    if (etapa === 'aprovada') return { id: req.id, qtd };
    await adm.post(`/api/compras/pedidos/${req.id}/emitir`, {});
    if (etapa === 'emitida') return { id: req.id, qtd };
    await adm.post(`/api/compras/pedidos/${req.id}/receber`, { location_id: local, date: HOJE, invoice_number: `NF-COR-${req.id}`, conta_pagar: 1, due_date: '2026-12-20' });
    return { id: req.id, qtd };
  }
  await corrida('pedido-compra-duplo', 'Duplo envio de "emitir pedido de compra" (requisição → pedido)', {
    prepara: () => compra(5, 'aprovada'),
    acoes: (c, i) => dois(i, adm, adm, 'POST', `/api/compras/pedidos/${c.id}/emitir`, {}),
    confere: (c) => { const p = um('SELECT * FROM purchases WHERE id = ?', c.id); const ev = n("SELECT COUNT(*) FROM audit_log WHERE entity = 'purchase' AND entity_id = ? AND action LIKE '%emit%'", String(c.id)); return ev <= 1 ? '' : `${ev} emissões do mesmo pedido (situação ${p.status})`; },
  });
  await corrida('recebimento-duplo', 'Duplo envio do recebimento da mercadoria (entrada no estoque + conta a pagar)', {
    prepara: async () => ({ ...(await compra(5, 'emitida')), antes: saldoItem() }),
    acoes: (c, i) => dois(i, adm, P.diego, 'POST', `/api/compras/pedidos/${c.id}/receber`, { location_id: local, date: HOJE, invoice_number: `NF-COR-${c.id}`, conta_pagar: 1, due_date: '2026-12-20' }),
    confere: (c) => {
      const entrou = saldoItem() - c.antes;
      const pagar = um("SELECT COUNT(*) AS q, COALESCE(SUM(amount_cents), 0) AS s FROM fin_entries WHERE audience = 'fornecedor' AND status != 'cancelado' AND (source_ref LIKE ? OR source_ref LIKE ?)", `%compra:${c.id}`, `%compra:${c.id}:%`);
      const pagar2 = um("SELECT COUNT(*) AS q, COALESCE(SUM(amount_cents), 0) AS s FROM fin_entries WHERE audience = 'fornecedor' AND status != 'cancelado' AND ref LIKE ?", `%NF-COR-${c.id}%`);
      const s = Math.max(pagar.s, pagar2.s);
      return entrou === 5 && s <= 25000 ? '' : `entraram ${entrou} peças (pedido de 5); contas a pagar somam ${s} (pedido de 25000)`;
    },
  });
  // estoque não fica negativo: sobra 1 peça e duas OS pedem 1 cada, juntas
  const osAberta = async () => { const v = carro(); const os = await P.carla.post('/api/manutencao/os', { vehicle_id: v.id, kind: 'preventiva', km: String(v.km), problem: 'Revisão: troca do filtro', supplier_name: 'Oficina Corrida Ltda', supplier_doc: cnpj(21) }); await P.carla.put(`/api/manutencao/os/${os.id}/itens`, { items: [{ kind: 'servico', description: 'Mão de obra da revisão', qty: '1', unit: '280,00' }] }); const env = await P.carla.post(`/api/manutencao/os/${os.id}/enviar`, {}); return { id: os.id, v, total: env.total_cents }; };
  const osIniciada = async () => { const o = await osAberta(); await adm.post(`/api/manutencao/os/${o.id}/aprovar`, { total_cents: o.total }); await P.carla.post(`/api/manutencao/os/${o.id}/iniciar`, { expected_return: HOJE }); return o; };
  await corrida('estoque-negativo', 'Duas baixas de estoque, juntas, da ÚLTIMA peça (duas OS)', {
    vezes: Math.min(reps, 20),
    prepara: async () => {
      const sobra = saldoItem();
      if (sobra > 1) { const o = await osIniciada(); await P.carla.post(`/api/compras/os/${o.id}/pecas`, { item_id: item, location_id: local, qty: sobra - 1 }); }
      if (sobra < 1) await compra(1, 'recebida');
      return { a: await osIniciada(), b: await osIniciada() };
    },
    acoes: ({ a, b }) => [() => P.carla.tenta('POST', `/api/compras/os/${a.id}/pecas`, { item_id: item, location_id: local, qty: 1 }), () => P.caio.tenta('POST', `/api/compras/os/${b.id}/pecas`, { item_id: item, location_id: local, qty: 1 })],
    confere: (c, rs) => { const s = saldoItem(); const neg = n('SELECT COUNT(*) FROM stock_balances WHERE qty_milli < 0'); return s === 0 && neg === 0 && umOk(rs) === 1 ? '' : `saldo ${s}, ${neg} saldo(s) negativo(s), ${umOk(rs)} baixas aceitas`; },
  });

  // ================================================================================================= oficina (OS)
  await corrida('os-aprovar-dupla', 'Duplo envio de "aprovar orçamento da OS"', {
    prepara: osAberta,
    acoes: (o, i) => dois(i, adm, P.bruno, 'POST', `/api/manutencao/os/${o.id}/aprovar`, { total_cents: o.total }),
    confere: (o, rs) => { const w = um('SELECT status, approved_total_cents FROM fleet_work_orders WHERE id = ?', o.id); return umOk(rs) === 1 && w.approved_total_cents === o.total ? '' : `${umOk(rs)} aprovações aceitas (situação ${w.status})`; },
  });
  await corrida('os-concluir-dupla', 'Duplo envio de "concluir a OS" (gera a conta a pagar da oficina)', {
    prepara: osIniciada,
    acoes: (o, i) => dois(i, adm, adm, 'POST', `/api/manutencao/os/${o.id}/concluir`, { km: String(o.v.km), final_total_cents: o.total, total_cents: o.total, invoice_number: `NF-OS-${o.id}`, due_date: HOJE, conta_pagar: 1, generate_payable: 1 }),
    confere: (o) => { const e = um("SELECT COUNT(*) AS q, COALESCE(SUM(amount_cents), 0) AS s FROM fin_entries WHERE audience = 'fornecedor' AND status != 'cancelado' AND (source_ref LIKE ? OR source_ref LIKE ? OR ref LIKE ?)", `%os:${o.id}`, `%os:${o.id}:%`, `%NF-OS-${o.id}%`); return e.s <= o.total ? '' : `${e.q} contas a pagar somando ${e.s} para uma OS de ${o.total}`; },
  });

  // ================================================================================================= Fleet (terceirização)
  {
    const cli = X.cli[13];
    const montar = async (qtd) => {
      const m = await adm.post('/api/fleet-master/masters', { entity_id: X.ent, kind: 'fleet', charge_km_excess: 1, customer_name: cli.name, customer_doc: cli.doc, customer_email: 'frota@ensaio.example', renewal_type: 'mes_cheio', unit_id: X.un.cba });
      const comItem = await adm.post(`/api/fleet-master/filhos/itens/${m.id}`, { model_name: 'Chevrolet Onix', qty: qtd, period_cents: 300000, km_cents: 120, franchise_km: 3000, pickup_location: 'Matriz' });
      const it = (comItem.itens || [])[0];
      const vs = []; for (let i = 0; i < qtd; i++) { const v = carro(); vs.push(v); await adm.post(`/api/fleet-master/filhos/veiculos/${it.id}`, { plate: v.plate, driver_name: `Motorista ${v.plate}` }); }
      await adm.post(`/api/fleet-master/filhos/pagamentos/${m.id}`, { method: 'boleto', installments: 1, weekend_rule: 'postergar', principal: 1 });
      const cheio = await adm.get(`/api/fleet-master/masters/${m.id}`);
      return { m, vs, veiculos: ((cheio.itens || [])[0]?.vehicles || []).map((v) => v.id) };
    };
    const inicio = '2026-11-01T09:00';
    await corrida('fleet-gerar-contratos', 'Fleet: duplo envio de "gerar contratos" do contrato master', {
      vezes: Math.min(reps, 12),
      prepara: () => montar(1),
      acoes: (M, i) => dois(i, adm, adm, 'POST', `/api/fleet-master/masters/${M.m.id}/gerar-contratos`, { start_at: inicio, vehicles: M.veiculos, gerar_movimentacao: 1, movement_at: inicio }),
      confere: async (M) => {
        const ks = ler("SELECT id, vehicle_id FROM fm_contracts WHERE master_id = ? AND status = 'aberto'", M.m.id);
        const usos = n('SELECT COUNT(*) FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL', M.vs[0].id);
        M.ks = ks.map((k) => k.id);
        return ks.length === 1 && usos === 1 ? '' : `${ks.length} contratinhos e ${usos} saídas abertas para 1 carro`;
      },
    });
    // medição e fatura do mês: um master com 1 carro por repetição
    const pronto = async (ate2) => {
      const M = await montar(1);
      const g = await adm.post(`/api/fleet-master/masters/${M.m.id}/gerar-contratos`, { start_at: inicio, vehicles: M.veiculos, gerar_movimentacao: 1, movement_at: inicio });
      M.ks = (g.created || []).map((k) => k.id ?? k.contract_id ?? k);
      M.km = Object.fromEntries(M.ks.map((id) => [id, 1000 + 3400]));
      if (ate2 === 'contratos') return M;
      await adm.post('/api/fleet-master/calcular', { contracts: M.ks, km: M.km }); if (ate2 === 'calculado') return M;
      await adm.post('/api/fleet-master/fechar', { contracts: M.ks }); if (ate2 === 'fechado') return M;
      const f = await adm.post('/api/fleet-master/faturar', { contracts: M.ks }); M.rasc = (f.drafts || []).map((d) => d.id);
      return M;
    };
    const medicoes = (M) => n(`SELECT COUNT(*) FROM fm_measurements WHERE id IN (SELECT measurement_id FROM fm_measurement_contracts WHERE contract_id IN (${M.ks.join(',')}))`);
    await corrida('fleet-calcular', 'Fleet: duplo envio de "calcular a medição"', {
      vezes: Math.min(reps, 12), prepara: () => pronto('contratos'),
      acoes: (M, i) => dois(i, adm, P.diego, 'POST', '/api/fleet-master/calcular', () => ({ contracts: M.ks, km: M.km })),
      confere: (M) => { const b = n(`SELECT COUNT(*) FROM fm_measurement_contracts WHERE contract_id IN (${M.ks.join(',')})`); const h = n(`SELECT COUNT(*) FROM fm_history WHERE contract_id IN (${M.ks.join(',')})`); return b <= 1 ? '' : `${b} medições para o mesmo contratinho (${h} linhas de histórico)`; },
    });
    await corrida('fleet-fechar', 'Fleet: duplo envio de "fechar a medição"', {
      vezes: Math.min(reps, 12), prepara: () => pronto('calculado'),
      acoes: (M, i) => dois(i, adm, P.diego, 'POST', '/api/fleet-master/fechar', () => ({ contracts: M.ks })),
      confere: (M) => { const b = n(`SELECT COUNT(*) FROM fm_measurement_contracts WHERE contract_id IN (${M.ks.join(',')})`); return b <= 1 ? '' : `${b} medições fechadas para o mesmo contratinho`; },
    });
    await corrida('fleet-faturar', 'Fleet: duplo envio de "gerar a fatura da medição" (rascunho)', {
      vezes: Math.min(reps, 12), prepara: () => pronto('fechado'),
      acoes: (M, i) => dois(i, adm, P.diego, 'POST', '/api/fleet-master/faturar', () => ({ contracts: M.ks })),
      confere: (M) => { const d = n(`SELECT COUNT(DISTINCT billing_id) FROM fm_billing_contracts WHERE contract_id IN (${M.ks.join(',')}) AND billing_id IN (SELECT id FROM fm_billings WHERE status != 'descartado')`); return d === 1 ? '' : `${d} rascunhos de fatura para a mesma medição`; },
    });
    await corrida('fleet-aprovar', 'Fleet: duplo envio de "aprovar o rascunho" (emite a fatura do mês)', {
      vezes: Math.min(reps, 12), prepara: async () => { const M = await pronto('faturado'); M.antes = n('SELECT COUNT(*) FROM invoices WHERE customer_doc = ?', cli.doc); return M; },
      acoes: (M, i) => dois(i, adm, P.diego, 'POST', `/api/fleet-master/faturas/${M.rasc[0]}/aprovar`, { issue_date: HOJE, due_date: '2026-12-10' }),
      confere: (M) => { const f = n('SELECT COUNT(*) FROM invoices WHERE customer_doc = ?', cli.doc) - M.antes; return f === 1 ? '' : `${f} faturas emitidas para a mesma medição`; },
    });
  }

  // ================================================================================================= numeração (10 de uma vez)
  const semFuros = (rotulo, nums) => {
    const v = nums.map(Number).sort((a, b) => a - b); const rep = v.filter((x, i) => i && x === v[i - 1]); const furos = [];
    for (let i = 1; i < v.length; i++) if (v[i] - v[i - 1] > 1) furos.push(`${v[i - 1]}→${v[i]}`);
    return rep.length || furos.length ? `${rotulo}: ${rep.length} repetido(s) ${rep.slice(0, 5).join(',')}; ${furos.length} salto(s) ${furos.slice(0, 5).join(' ')}` : '';
  };
  await corrida('numeracao-contratos', 'Numeração: 10 contratos emitidos no mesmo instante por 2 pessoas', {
    vezes: Math.max(3, Math.round(reps / 10)),
    prepara: async () => { const ls = []; for (let i = 0; i < 10; i++) ls.push(await ate('aprovado')); return ls; },
    acoes: (ls) => ls.map((L, i) => () => (i % 2 ? P.bruno : P.bia).tenta('POST', '/api/contracts', { reservation_id: L.id, override_reason: 'Documentos conferidos no balcão' })),
    confere: () => semFuros('contratos', ler("SELECT number FROM contracts WHERE number LIKE 'CT-2026-%'").map((r) => r.number.split('-')[2])),
  });
  await corrida('numeracao-faturas', 'Numeração: 10 faturas emitidas no mesmo instante por 2 pessoas', {
    vezes: Math.max(3, Math.round(reps / 10)),
    prepara: async () => { const ds = []; for (let i = 0; i < 10; i++) ds.push(await rascunho('120,00')); return ds; },
    acoes: (ds) => ds.map((d, i) => () => (i % 2 ? P.diego : P.dani).tenta('POST', `/api/faturamento/rascunhos/${d.id}/emitir`, {})),
    confere: () => semFuros('faturas', ler('SELECT number FROM invoices WHERE entity_id = ?', X.ent).map((r) => r.number)),
  });
  await corrida('numeracao-recibos', 'Numeração: 10 recibos emitidos no mesmo instante por 2 pessoas', {
    vezes: Math.max(3, Math.round(reps / 10)),
    prepara: async () => { const fs2 = []; for (let i = 0; i < 10; i++) fs2.push(await faturaAvulsa('150,00')); return fs2; },
    acoes: (fs2) => fs2.map((F, i) => () => (i % 2 ? P.diego : P.dani).tenta('POST', `/api/faturamento/faturas/${F.fatura}/recibos`, { amount: '150,00', paid_at: HOJE, method: 'pix', description: 'Pagamento da fatura' })),
    confere: () => semFuros('recibos', ler('SELECT number FROM receipts').map((r) => String(r.number).replace(/\D/g, '').slice(-6))),
  });
  await corrida('numeracao-os', 'Numeração: 10 OS abertas no mesmo instante por 2 pessoas', {
    vezes: Math.max(3, Math.round(reps / 10)),
    prepara: () => Array.from({ length: 10 }, () => carro()),
    acoes: (vs) => vs.map((v, i) => () => (i % 2 ? P.carla : P.caio).tenta('POST', '/api/manutencao/os', { vehicle_id: v.id, kind: 'corretiva', km: String(v.km), problem: 'Barulho na suspensão', supplier_name: 'Oficina Corrida Ltda', supplier_doc: cnpj(21) })),
    confere: () => { const c = ler('SELECT * FROM fleet_work_orders ORDER BY id DESC LIMIT 1')[0]; const col = ['number', 'code', 'os_number'].find((k) => k in c); return col ? semFuros('OS', ler(`SELECT ${col} AS x FROM fleet_work_orders`).map((r) => String(r.x).replace(/^.*\D(\d+)$/, '$1'))) : ''; },
  });
  await corrida('numeracao-reservas', 'Numeração: 10 pedidos de reserva abertos no mesmo instante por 2 pessoas', {
    vezes: Math.max(3, Math.round(reps / 10)),
    prepara: () => Array.from({ length: 10 }, (_, i) => cliente(i)),
    acoes: (cs) => cs.map((c, i) => () => (i % 2 ? P.ana : P.alan).tenta('POST', '/api/lion/reservations', { model_id: X.mod.popular.id, start_at: ts(HOJE, '10:00') + 30 * DIA, end_at: ts(HOJE, '10:00') + 32 * DIA, km_package: '300', protection: 'prata', fees: [], customer_id: c.id, customer_name: c.name, customer_doc: c.doc, customer_phone: c.phone, pickup_mode: 'loja', pickup_unit_id: X.un.cba, return_mode: 'loja', return_unit_id: X.un.cba })),
    confere: () => semFuros('reservas', ler("SELECT code FROM reservation_requests WHERE code LIKE 'RES-2026-%'").map((r) => r.code.split('-')[2])),
  });

  // ================================================================================================= rotinas automáticas
  // conta fixa mensal (recorrente): "gerar agora" duas vezes juntas e de novo depois de REINICIAR o servidor no mesmo dia
  const rec = await P.diego.tenta('POST', '/api/financeiro/recorrentes', { audience: 'fornecedor', name: 'Imobiliária Corrida Ltda', doc: cnpj(30), description: 'Aluguel da loja (fictício)', amount: '3.500,00', due_day: 5, start_month: '2026-12', auto: 1, lead_days: 10 });
  K.T.rotinas = { recorrente: { status: rec.status, body: rec.body } };
  await corrida('recorrentes-duas-vezes', 'Rotina de contas recorrentes disparada duas vezes juntas', {
    vezes: Math.min(reps, 10),
    acoes: () => [() => P.diego.tenta('POST', '/api/financeiro/recorrentes/gerar', {}), () => P.dani.tenta('POST', '/api/financeiro/recorrentes/gerar', {})],
    confere: () => { const d = ler("SELECT source_ref, COUNT(*) AS q FROM fin_entries WHERE source LIKE '%recorr%' AND status != 'cancelado' GROUP BY source_ref HAVING q > 1"); return d.length ? `${d.length} competência(s) lançada(s) em dobro: ${d[0].source_ref} × ${d[0].q}` : ''; },
  });

  // ================================================================================================= o caixa fecha
  {
    const contas = (await P.diego.get('/api/caixa/contas')).list || [];
    const erros = [];
    for (const c of contas) {
      const mov = n('SELECT COALESCE(SUM(amount_cents), 0) FROM fin_movements WHERE account_id = ?', c.id);
      const abertura = um('SELECT * FROM fin_accounts WHERE id = ?', c.id);
      const esperado = Number(abertura.opening_balance_cents ?? 0) + mov;
      const tela = c.balance_cents ?? c.saldo_cents ?? c.balance;
      if (tela != null && Number(tela) !== esperado) erros.push(`${c.name}: a tela diz ${tela}, abertura + movimentações = ${esperado}`);
    }
    const dobrados = ler("SELECT fin_entry_id, COUNT(*) AS q, SUM(amount_cents) AS s FROM fin_movements WHERE fin_entry_id IS NOT NULL GROUP BY fin_entry_id HAVING SUM(amount_cents) != 0 AND COUNT(*) > 1");
    const pagosSemSaldo = ler("SELECT e.id FROM fin_entries e WHERE e.status = 'pago' AND EXISTS (SELECT 1 FROM fin_movements m WHERE m.fin_entry_id = e.id) AND (SELECT ABS(SUM(amount_cents)) FROM fin_movements m WHERE m.fin_entry_id = e.id) != COALESCE(e.paid_cents, e.amount_cents)");
    const neg = n('SELECT COUNT(*) FROM stock_balances WHERE qty_milli < 0');
    K.T.push({ chave: 'caixa-fecha', cenario: 'Depois de todas as corridas: saldo de cada conta = abertura + movimentações; cobrança paga tem UMA entrada no caixa pelo valor pago; nenhum saldo de estoque negativo', reps: 1, respostas: {}, falhas: erros.length + dobrados.length + pagosSemSaldo.length + neg, exemplos: [...erros, ...dobrados.map((d) => `cobrança ${d.fin_entry_id} com ${d.q} movimentações somando ${d.s}`), ...pagosSemSaldo.map((p) => `cobrança ${p.id} paga com movimentação de valor diferente`), ...(neg ? [`${neg} saldo(s) de estoque negativo(s)`] : [])].slice(0, 5), erro: null, detalhe: `${contas.length} contas` });
    log(`${erros.length + dobrados.length + pagosSemSaldo.length + neg ? '  ✘' : '  ✔'} caixa e estoque depois das corridas: ${contas.length} contas, ${erros.length} saldo(s) que não fecham, ${dobrados.length} cobrança(s) com entrada em dobro, ${pagosSemSaldo.length} paga(s) com valor diferente, ${neg} estoque(s) negativo(s)`);
  }
  if (process.env.ENSAIO_212_DEBUG) fs.writeFileSync(process.env.ENSAIO_212_DEBUG, JSON.stringify(K.T, null, 1));
}
