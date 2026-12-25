// Frente 208 — ENSAIO GERAL, 2ª parte: ROTINAS que a 1ª parte não exercitou.
//   RO-1 fatura parcelada (centavos, baixa de parcela, cancelar com parcela paga)   RO-2 campos fiscais (a nota não é transmitida)
//   RO-3 carta de multa com modelo cadastrado     RO-4 conta a pagar da multa ao órgão (CNPJ fictício) e o custo no carro
//   RO-5 carro substituto no Fleet                RO-6 rascunho de cobrança de avaria pela vistoria (locação sem pedido)
//   RO-7 desconto comercial com alçada (≤10% · 10–15% gerentes · 15–20% Diretoria · acima só o administrador)
//   RO-8 baixa com valor menor (desconto) × valor maior (juros)                     RO-9 régua de cobrança (prévia)
//   PD-* documentos impressos conferidos pelo texto (PDF via pdftotext; páginas de impressão pelo texto do HTML)
import fs from 'node:fs';
import path from 'node:path';
import { reais, cnpj } from './ensaio-mes-apoio.mjs';
import { pessoas, passos, soma, textoDoPdf, textoDoHtml, temValor, impresso } from './ensaio-mes-p2-apoio.mjs';
import { garantirPessoas } from './ensaio-mes-p2-perfis.mjs';

const semMilhar = (texto, cents) => String(texto).replace(/\./g, '').includes((Number(cents) / 100).toFixed(2).replace('.', ','));
const curto = (r) => ({ status: r.status, code: r.body?.code || null, error: r.body?.error || null });

export function rotinas(E, X, C, log, A) {
  const P = pessoas(E); const S = passos(E, X);
  const R = (X.p2.rotinas = {});
  const fin = (fid) => E.ler('SELECT id, amount_cents, due_date, status, paid_cents, source_ref FROM fin_entries WHERE source_ref LIKE ? ORDER BY due_date, id', `fatura:${fid}%`);
  const rascunho = (quem, cli, valor, extra = {}) => quem.post('/api/faturamento/rascunhos', { customer_doc: cli.doc, customer_name: cli.name, entity_id: X.ent, issue_date: A.hoje, due_date: '2027-01-25', items: [{ description: 'Locação mensal de veículo (fictício)', unit: valor, category: 'locacao' }], ...extra });

  // ------------------------------------------------------------------------------------------------ RO-1, RO-2, RO-8
  A.historia('rotinas: fatura parcelada', async () => {
    await A.em('2027-01-12');
    const F = (R.parcelada = {});
    const d = await rascunho(P.diego, X.cli[3], '1.000,00', { due_date: '2027-01-20', parcelas: 3, intervalo_dias: 5 });
    F.fatura = await P.diego.post(`/api/faturamento/rascunhos/${d.id}/emitir`, {});
    F.parcelas = fin(F.fatura.id);
    // centavos difíceis: R$ 100,00 em 7 parcelas
    const d7 = await rascunho(P.diego, X.cli[4], '100,00', { due_date: '2027-01-20', parcelas: 7, intervalo_dias: 30 });
    F.sete = await P.diego.post(`/api/faturamento/rascunhos/${d7.id}/emitir`, {});
    F.seteParcelas = fin(F.sete.id);
    // baixa da 1ª parcela → a fatura mostra recebido e saldo; cancelar com parcela paga é recusado
    await P.diego.post(`/api/caixa/baixar/${F.parcelas[0].id}`, { account_id: X.conta, paid: '333,34', paid_at: '2027-01-12' });
    F.depoisDaPrimeira = await P.diego.get(`/api/faturamento/faturas/${F.fatura.id}`);
    F.cancelarComPaga = curto(await P.diego.tenta('POST', `/api/faturamento/faturas/${F.fatura.id}/cancelar`, { reason: 'Cancelamento pedido com a 1ª parcela já paga' }));
    F.cobrancaGateway = null;
    // RO-8: 2ª parcela — R$ 10,00 a menos (desconto) é recusado; R$ 10,00 a mais (juros) é aceito
    F.aMenos = curto(await P.diego.tenta('POST', `/api/caixa/baixar/${F.parcelas[1].id}`, { account_id: X.conta, paid: '323,33', paid_at: '2027-01-12' }));
    F.comDesconto = curto(await P.diego.tenta('POST', `/api/caixa/baixar/${F.parcelas[1].id}`, { account_id: X.conta, paid: '323,33', discount: '10,00', paid_at: '2027-01-12' }));
    await A.em('2027-01-28');
    F.aMais = await P.diego.tenta('POST', `/api/caixa/baixar/${F.parcelas[1].id}`, { account_id: X.conta, paid: '343,33', paid_at: '2027-01-28' });
    F.depoisDaSegunda = await P.diego.get(`/api/faturamento/faturas/${F.fatura.id}`);
    await P.diego.post(`/api/caixa/baixar/${F.parcelas[2].id}`, { account_id: X.conta, paid: '333,33', paid_at: '2027-01-28' });
    F.quitada = await P.diego.get(`/api/faturamento/faturas/${F.fatura.id}`);
    F.parcelasFim = fin(F.fatura.id);
    // a de 7 parcelas é cancelada inteira (nenhuma paga): as 7 cobranças saem
    F.cancelarSete = curto(await P.diego.tenta('POST', `/api/faturamento/faturas/${F.sete.id}/cancelar`, { reason: 'Fatura parcelada emitida por engano' }));
    F.seteFim = fin(F.sete.id);
    // RO-2: campos fiscais da fatura (a NFS-e não é transmitida daqui)
    F.fiscal = await P.diego.tenta('PUT', `/api/faturamento/faturas/${F.fatura.id}/fiscal`, { identify_nfse: 1, service_code: '3.01', cnae: '7711000', city_ibge: '5103403' });
    F.detFiscal = await P.diego.get(`/api/faturamento/faturas/${F.fatura.id}`);
  });

  // ------------------------------------------------------------------------------------------------ RO-3, RO-4
  A.historia('rotinas: multa — carta e conta a pagar ao órgão', async () => {
    await A.em('2027-01-12');
    const M = (R.multa = {});
    const corpo = 'Prezado(a) {{cliente}}, CPF/CNPJ {{documento}}.\nO veículo {{veiculo}}, placa {{placa}}, foi autuado em {{data_infracao}} ({{descricao}}), auto {{ait}}, órgão {{orgao}}. Valor da multa: {{valor}}.\n{{empresa}}, {{hoje}}.';
    M.modeloPelaAtendente = (await P.ana.tenta('POST', '/api/locavia-187/multas-modelos', { kind: 'carta', name: 'x', subject: 'x', body: corpo })).status;
    const mod = await P.carla.tenta('POST', '/api/locavia-187/multas-modelos', { kind: 'carta', name: 'Notificação de multa (ensaio)', subject: 'Multa de trânsito — {{placa}}', body: corpo });
    M.modelo = { status: mod.status, id: (mod.body?.list || []).slice(-1)[0]?.id };
    const m1 = X.multas[0]; const m2 = X.multas[1];
    M.ficha = m1.ficha;
    M.carta = (await P.carla.tenta('GET', `/api/locavia-187/multas/${m1.id}/carta/${M.modelo.id}`)).body;
    const pdf = await P.carla.cru(`/api/locavia-187/multas/${m1.id}/carta/${M.modelo.id}/carta.pdf`);
    M.cartaPdf = { status: pdf.status, texto: textoDoPdf(Buffer.from(pdf.bytes || [])) };
    // conta a pagar ao órgão: a de dezembro ficou em rascunho (faltava o CNPJ do órgão); a segunda nasce agora
    const avisoDaMulta = async () => ((await P.adm.get('/api/integridade')).itens || []).find((i) => i.key === 'multa_repassada_sem_conta_pagar')?.total ?? 0; // 231 (P-230a)
    M.avisoAntes = await avisoDaMulta();
    const pend = (await P.diego.get('/api/faturamento/contas-pagar-multas')).list || [];
    M.rascunhoDeDezembro = pend.find((p) => p.fine_id === m1.id) || null;
    if (M.rascunhoDeDezembro) {
      M.semCnpj = curto(await P.diego.tenta('POST', `/api/faturamento/contas-pagar-multas/${M.rascunhoDeDezembro.id}/confirmar`, {}));
      M.confirmada1 = (await P.diego.tenta('POST', `/api/faturamento/contas-pagar-multas/${M.rascunhoDeDezembro.id}/confirmar`, { organ_doc: cnpj(41) })).body;
    }
    M.multa2 = m2.ficha;
    const cp = await P.diego.tenta('POST', `/api/faturamento/multas/${m2.id}/conta-pagar`, { due_date: '2027-01-25', organ_doc: cnpj(42) });
    M.rascunho2 = cp.body;
    if (cp.body?.id) M.confirmada2 = (await P.diego.tenta('POST', `/api/faturamento/contas-pagar-multas/${cp.body.id}/confirmar`, {})).body;
    M.deNovo = curto(await P.diego.tenta('POST', `/api/faturamento/multas/${m2.id}/conta-pagar`, { due_date: '2027-01-25', organ_doc: cnpj(42) }));
    M.pelaFrota = (await P.carla.tenta('POST', `/api/faturamento/multas/${m2.id}/conta-pagar`, { due_date: '2027-01-25' })).status;
    M.lancamentos = E.ler("SELECT id, audience, doc, name, description, amount_cents, due_date, status, plate FROM fin_entries WHERE source = 'multa_orgao' ORDER BY id");
    M.avisoDepois = await avisoDaMulta();
    M.faturaDoRepasse = m2.fatura ? { number: m2.fatura.number, total_cents: m2.fatura.total_cents, due_date: m2.fatura.due_date } : null;
  });

  // ------------------------------------------------------------------------------------------------ RO-5, RO-6
  A.historia('rotinas: Fleet — carro substituto e avaria pela vistoria', async () => {
    const M = X.fleet[1]; if (!M) return;
    const F = (R.fleet = { nome: M.nome, cliente: M.cliente });
    await A.em('2027-01-12');
    const c = E.um("SELECT id, plate, start_km, vehicle_id, fleet_use_id FROM fm_contracts WHERE master_id = ? AND status = 'aberto' ORDER BY id LIMIT 1", M.id);
    F.antes = c; F.reserva = X.carro.c4; F.kmSai = c.start_km + 900;
    F.pelaAtendente = (await P.ana.tenta('POST', `/api/fleet-master/contratos/${c.id}/substituir`, { plate: X.carro.c4.plate, reason: 'Teste de permissão' })).status;
    F.semMotivo = curto(await P.adm.tenta('POST', `/api/fleet-master/contratos/${c.id}/substituir`, { plate: X.carro.c4.plate, reason: '' }));
    F.kmDoSubstituto = E.um('SELECT km FROM fleet_vehicles WHERE id = ?', X.carro.c4.id).km;
    F.troca = await P.adm.tenta('POST', `/api/fleet-master/contratos/${c.id}/substituir`, { plate: X.carro.c4.plate, reason: 'Carro titular na oficina — entra a reserva técnica', at: '2027-01-12T09:00', old_km: F.kmSai, new_km: F.kmDoSubstituto });
    F.depois = E.um('SELECT id, plate, start_km, vehicle_id, fleet_use_id, status FROM fm_contracts WHERE id = ?', c.id);
    F.usoAntigo = E.um('SELECT id, returned_at, km_out, km_in FROM fleet_uses WHERE id = ?', c.fleet_use_id);
    F.usoNovo = E.um('SELECT id, vehicle_id, start_date, returned_at, km_out FROM fleet_uses WHERE id = ?', F.depois.fleet_use_id);
    F.carros = E.ler('SELECT plate, status, km FROM fleet_vehicles WHERE id IN (?, ?)', c.vehicle_id, X.carro.c4.id);
    // vistoria de saída do substituto (tudo certo) e, dias depois, vistoria com avaria → rascunho de cobrança
    const ok = await S.checklist();
    F.vistoriaSaida = (await P.carla.post(`/api/frota/veiculos/${X.carro.c4.id}/vistorias`, { kind: 'saida', use_id: F.usoNovo.id, km: F.kmDoSubstituto, fuel: 8, items: ok, customer_name: 'Motorista do cliente' })).id;
    await A.em('2027-01-20');
    const chave = Object.keys(ok)[0];
    const v = await P.carla.post(`/api/frota/veiculos/${X.carro.c4.id}/vistorias`, { kind: 'devolucao', use_id: F.usoNovo.id, km: F.kmDoSubstituto + 700, fuel: 8, items: { ...ok, [chave]: { s: 'avaria', n: 'Risco fundo na porta dianteira direita' } }, customer_name: 'Motorista do cliente' });
    F.vistoria = v.id;
    F.rascunhoPeloFinanceiro = (await P.diego.tenta('POST', `/api/frota/vistorias/${v.id}/cobranca`, {})).status;
    F.gerar = await P.carla.tenta('POST', `/api/frota/vistorias/${v.id}/cobranca`, {});
    F.gerarDeNovo = curto(await P.carla.tenta('POST', `/api/frota/vistorias/${v.id}/cobranca`, {}));
    const lista = (await P.diego.get('/api/frota/vistoria-cobrancas')).list || [];
    F.rascunho = lista.find((d) => d.inspection_id === v.id) || lista.slice(-1)[0] || null;
    if (F.rascunho) {
      const linhas = E.ler('SELECT id, label FROM fleet_inspection_charge_lines WHERE draft_id = ? ORDER BY id', F.rascunho.id);
      F.linhas = linhas;
      F.confirmarPelaFrota = (await P.carla.tenta('POST', `/api/frota/vistoria-cobrancas/${F.rascunho.id}/confirmar`, { lines: linhas.map((l) => ({ id: l.id, amount: '350,00' })) })).status;
      F.semValor = curto(await P.diego.tenta('POST', `/api/frota/vistoria-cobrancas/${F.rascunho.id}/confirmar`, { lines: [] }));
      F.confirmado = await P.diego.tenta('POST', `/api/frota/vistoria-cobrancas/${F.rascunho.id}/confirmar`, { lines: linhas.map((l) => ({ id: l.id, amount: '350,00' })), customer_doc: M.cliente.doc, customer_name: M.cliente.name });
      F.avulsas = ((await P.diego.get('/api/faturamento/cobrancas-avulsas')).list || []).filter((x) => /avaria|vistoria/i.test(`${x.description} ${x.origin || ''} ${x.category || ''}`));
    }
    F.laudo = await P.carla.cru(`/api/frota/vistorias/${v.id}/laudo.pdf`);
    F.laudo = { status: F.laudo.status, texto: textoDoPdf(Buffer.from(F.laudo.bytes || [])) };
  });

  // ------------------------------------------------------------------------------------------------ RO-7
  A.historia('rotinas: desconto comercial com alçada', async () => {
    await A.em('2027-01-12');
    await garantirPessoas(E);
    const gina = E.de('gina.gerfin'); const dora = E.de('dora.diretoria');
    const D = (R.desconto = { limites: E.ler('SELECT profile_name, max_pct FROM rac_discount_limits ORDER BY max_pct, profile_name'), fat: {} });
    const tenta = async (quem, id, pct) => curto(await quem.tenta('POST', `/api/faturamento/rascunhos/${id}/desconto`, { percent: String(pct), category: 'locacao', reason: 'Desconto comercial negociado com o cliente' }));
    // Faturamento: rascunho de R$ 1.000,00 — cada pessoa tenta as faixas
    const d1 = await rascunho(P.diego, X.cli[6], '1.000,00');
    D.fat.financeiro12 = await tenta(P.diego, d1.id, 12);
    D.fat.financeiro10 = await tenta(P.diego, d1.id, 10);
    D.fat.financeiroMais1 = await tenta(P.diego, d1.id, 1); // 10% já dados + 1% = 11%: soma, passa do limite
    D.fat.total1 = (await P.diego.get(`/api/faturamento/rascunhos/${d1.id}`)).total_cents;
    const d2 = await rascunho(P.diego, X.cli[7], '1.000,00');
    D.fat.gerente17 = await tenta(gina, d2.id, 17);
    D.fat.gerente15 = await tenta(gina, d2.id, 15);
    D.fat.total2 = (await P.diego.get(`/api/faturamento/rascunhos/${d2.id}`)).total_cents;
    const d3 = await rascunho(P.diego, X.cli[8], '1.000,00');
    D.fat.diretoria18 = await tenta(dora, d3.id, 18); // a Diretoria tem a faixa de 20%, mas o perfil não emite fatura
    D.fat.admin25 = await tenta(P.adm, d3.id, 25);
    D.fat.total3 = (await P.diego.get(`/api/faturamento/rascunhos/${d3.id}`)).total_cents;
    D.fat.lion = null;
    for (const id of [d1.id, d2.id, d3.id]) await P.diego.tenta('POST', `/api/faturamento/rascunhos/${id}/descartar`, { reason: 'Rascunho do ensaio de alçada de desconto' });
    // Fleet: desconto no contrato master (só quem tem a permissão do Fleet — nenhum perfil pronto)
    const corpoM = { entity_id: X.ent, kind: 'fleet', customer_name: X.cli[14].name, customer_doc: X.cli[14].doc, customer_email: 'frota2@ensaio.example', renewal_type: 'mes_cheio', unit_id: X.un.cba };
    D.fleet = {
      gerente12: curto(await P.bruno.tenta('POST', '/api/fleet-master/masters', { ...corpoM, discount_pct_e2: 1200 })),
      admin12: curto(await P.adm.tenta('POST', '/api/fleet-master/masters', { ...corpoM, discount_pct_e2: 1200 })),
    };
    // Tarifa acordo (preço combinado abaixo da tabela)
    D.auditoria = E.ler("SELECT action, COUNT(*) AS n FROM audit_log WHERE action LIKE '%desconto%' OR action LIKE '%alcada%' GROUP BY action");
  });

  // ------------------------------------------------------------------------------------------------ RO-9
  A.historia('rotinas: régua de cobrança', async () => {
    await A.em('2027-01-25');
    const G = (R.regua = {});
    G.config = await P.diego.get('/api/cobranca/regua');
    G.previa = (await P.diego.get('/api/cobranca/regua/previa')).list || [];
    G.historico = (await P.diego.get('/api/cobranca/regua/historico')).list || [];
    G.abertos = E.ler("SELECT id, due_date, amount_cents, COALESCE(received_cents, 0) AS rec FROM fin_entries WHERE audience = 'cliente' AND status = 'aberto' AND visible = 1");
    G.pagos = E.ler("SELECT id FROM fin_entries WHERE audience = 'cliente' AND status != 'aberto'").map((x) => x.id);
  });
}

export async function conferirRotinas(E, X, C, log, { pdfs = null } = {}) {
  const R = X.p2.rotinas; const P = pessoas(E);
  log('\n== Conferência: rotinas (parcelamento, multa, Fleet, descontos, régua)');
  const guardar = (nome, bytes) => { if (pdfs && bytes?.length) { fs.mkdirSync(pdfs, { recursive: true }); fs.writeFileSync(path.join(pdfs, nome), Buffer.from(bytes)); } };

  // ------------------------------------------------------------------------------------------------------------ RO-1
  const F = R.parcelada;
  if (F?.parcelas) {
    const v = F.parcelas.map((p) => p.amount_cents); const v7 = F.seteParcelas.map((p) => p.amount_cents);
    C.confere('RO-1. Fatura parcelada: a soma das parcelas é o total, centavo a centavo',
      `fatura nº ${F.fatura.number} R$ 1.000,00 em 3×: ${v.map(reais).join(' + ')} = ${reais(soma(v))} (vencimentos ${F.parcelas.map((p) => p.due_date).join(', ')}); fatura nº ${F.sete.number} R$ 100,00 em 7×: ${v7.map((x) => (x / 100).toFixed(2).replace('.', ',')).join(' + ')} = ${reais(soma(v7))}`,
      soma(v) === 100000 && v.length === 3 && soma(v7) === 10000 && v7.length === 7 && Math.max(...v7) - Math.min(...v7) < 7 && Math.max(...v) - Math.min(...v) < 3,
      'a sobra da divisão vai toda para a 1ª parcela (R$ 100,00 ÷ 7 = 14,28 e sobram 4 centavos → 14,32)');
    C.confere('RO-1b. Baixa de uma parcela: a fatura mostra o recebido e o saldo; com parcela paga ela não é cancelada',
      `1ª parcela (${reais(v[0])}) baixada em 12/01: fatura "${F.depoisDaPrimeira.status}", recebido ${reais(F.depoisDaPrimeira.received_cents)}, saldo ${reais(F.depoisDaPrimeira.balance_cents)}; cancelar → ${F.cancelarComPaga.status} ${F.cancelarComPaga.code}; depois da 2ª: recebido ${reais(F.depoisDaSegunda.received_cents)}, saldo ${reais(F.depoisDaSegunda.balance_cents)}; depois da 3ª: fatura "${F.quitada.status}", recebido ${reais(F.quitada.received_cents)}, saldo ${reais(F.quitada.balance_cents)}`,
      F.depoisDaPrimeira.status === 'emitida' && F.depoisDaPrimeira.received_cents === v[0] && F.depoisDaPrimeira.balance_cents === 100000 - v[0] && F.cancelarComPaga.code === 'PARCELA_PAGA'
        && F.depoisDaSegunda.received_cents === v[0] + v[1] && F.quitada.status === 'paga' && F.quitada.received_cents === 100000 && F.quitada.balance_cents === 0,
      'defeito 208-03 corrigido: a fatura parcelada mostrava "recebido R$ 0,00 · saldo R$ 1.000,00" com parcela já paga (e o Pix/boleto do saldo sairia pelo total)');
    C.confere('RO-1c. Cancelar fatura parcelada sem parcela paga: as cobranças das parcelas saem todas',
      `fatura nº ${F.sete.number} (7 parcelas) cancelada → ${F.cancelarSete.status}; cobranças depois: ${F.seteFim.map((p) => p.status).join(', ')}`,
      F.cancelarSete.status === 200 && F.seteFim.length === 7 && F.seteFim.every((p) => p.status === 'cancelado'));
    const p2 = F.parcelasFim[1];
    C.confere('RO-8. Baixa com valor diferente: a menos é recusada, a mais entra como juros',
      `2ª parcela ${reais(v[1])}: receber R$ 323,33 (R$ 10,00 a menos) → ${F.aMenos.status} ${F.aMenos.code}; informando "desconto de R$ 10,00" → ${F.comDesconto.status} ${F.comDesconto.code}; receber R$ 343,33 em 28/01, três dias depois do vencimento (R$ 10,00 a mais) → ${F.aMais.status}, lançamento "${p2.status}" com ${reais(p2.paid_cents)} recebidos`,
      F.aMenos.status >= 400 && F.comDesconto.status >= 400 && F.aMais.status === 200 && p2.status === 'pago' && p2.paid_cents === v[1] + 1000,
      'regra a decidir (não é defeito): não existe "desconto na liquidação" (abatimento ao receber); a parte de fatura só entra por recibo parcial e o resto continua em aberto');
    C.confere('RO-2. Nota fiscal: os campos fiscais ficam guardados na fatura; nada é transmitido',
      `gravar código de serviço 3.01, CNAE 7711000, município 5103403 → ${F.fiscal.status}; situação da NFS-e: "${F.fiscal.body?.nfse_status}"`,
      F.fiscal.status === 200 && F.fiscal.body?.nfse_status === 'nao_emitida' && F.fiscal.body?.service_code === '3.01',
      'a emissão da NFS-e (numeração da prefeitura, cancelamento e substituição da nota) não existe no sistema: depende de certificado digital e da prefeitura (P-11). Cancelar/substituir a FATURA foi conferido na 1ª parte');
  }

  // ------------------------------------------------------------------------------------------------------- RO-3, RO-4
  const M = R.multa;
  if (M?.carta) {
    const t = `${M.carta.body}`; const f = M.ficha;
    C.confere('RO-3. Carta de multa com modelo cadastrado: os campos são preenchidos com os dados da multa',
      `modelo criado pela Frota → ${M.modelo.status} (atendente → ${M.modeloPelaAtendente}); texto: "${t.replace(/\n/g, ' ').slice(0, 230)}"; campos sem valor: ${(M.carta.missing || []).join(', ') || 'nenhum'}`,
      M.modelo.status === 200 && M.modeloPelaAtendente === 403 && t.includes(f.plate) && t.includes(f.ait) && t.includes(f.organ) && temValor(t, f.amount_cents) && t.includes(f.customer_name) && !/\{\{/.test(t));
    const tp = M.cartaPdf.texto;
    C.confere('PD-7. PDF da carta de multa = texto da tela', `PDF ${M.cartaPdf.status}, ${tp.length} letras: placa ${tp.includes(f.plate) ? 'sim' : 'não'}, auto ${tp.includes(f.ait) ? 'sim' : 'não'}, cliente ${tp.includes(f.customer_name) ? 'sim' : 'não'}, valor ${impresso(f.amount_cents)} ${temValor(tp, f.amount_cents) ? 'sim' : 'não'}`,
      M.cartaPdf.status === 200 && tp.includes(f.plate) && tp.includes(f.ait) && tp.includes(f.customer_name) && temValor(tp, f.amount_cents));
    const l = M.lancamentos || [];
    C.confere('RO-4. Conta a pagar da multa ao órgão (CNPJ fictício): rascunho → confirmação → conta a pagar no Financeiro',
      `rascunho de dezembro sem CNPJ: confirmar → ${M.semCnpj?.status} ${M.semCnpj?.code}; com CNPJ → "${M.confirmada1?.status}"; multa 2 (${M.multa2.organ}, ${reais(M.multa2.amount_cents)}): "${M.confirmada2?.status}"; gerar de novo → ${M.deNovo.status} ${M.deNovo.code}; pela Frota → ${M.pelaFrota}; contas a pagar: ${l.map((x) => `${x.name} ${reais(x.amount_cents)} venc. ${x.due_date} placa ${x.plate}`).join(' · ')}`,
      M.semCnpj?.code === 'CNPJ' && M.confirmada1?.status === 'confirmada' && M.confirmada2?.status === 'confirmada' && M.deNovo.code === 'JA_EXISTE' && M.pelaFrota === 403 && l.length === 2 && l.every((x) => x.audience === 'fornecedor' && x.doc?.length === 14 && x.plate) && soma(l, (x) => x.amount_cents) === M.ficha.amount_cents + M.multa2.amount_cents);
    // item 6 da missão: a multa repassada entra como receita do carro; e o custo?
    const rj = (await P.adm.get('/api/frota/rentabilidade?de=2026-12-01&ate=2027-01-31')).list.find((c) => c.plate === M.multa2.plate);
    const custo = l.find((x) => x.plate === M.multa2.plate)?.amount_cents || 0;
    X.p2.multaNoCarro = { placa: M.multa2.plate, receita: M.faturaDoRepasse?.total_cents, custo, fornecedores: rj?.supplier_cents, pendente: rj?.fines_pending_cents };
    C.confere('RO-4b. Multa repassada ao cliente: a receita do repasse e o custo (conta a pagar ao órgão) entram no mesmo carro',
      `${M.multa2.plate}: repasse faturado ${reais(M.faturaDoRepasse?.total_cents)} (multa ${reais(M.multa2.amount_cents)} + 20% de taxa administrativa); conta a pagar ao órgão ${reais(custo)} (venc. 25/01); rentabilidade de 01/12 a 31/01: "contas de fornecedor" do carro ${reais(rj?.supplier_cents)}`,
      !!rj && custo === M.multa2.amount_cents && rj.supplier_cents >= custo,
      'explica a observação da 1ª parte ("multa repassada entra como receita sem o custo"): o custo só aparece depois que o financeiro lança a conta a pagar ao órgão, e ela exige o CNPJ do órgão — em dezembro o rascunho ficou parado por falta dele. Não é defeito; fica a pendência de avisar a multa repassada que ainda não tem conta a pagar');
    // 231 (P-230a): o aviso da integridade criado na 211 acompanha a operação — aparece enquanto falta a conta a pagar e some quando ela é confirmada
    C.confere('RO-4c. Integridade: o aviso "multa cobrada do cliente sem a conta a pagar ao órgão" some quando as contas são confirmadas',
      `antes de confirmar (12/01): ${M.avisoAntes} multa(s) no aviso; depois de confirmar as duas contas a pagar: ${M.avisoDepois}`,
      M.avisoAntes === 2 && M.avisoDepois === 0);
  }

  // ------------------------------------------------------------------------------------------------------- RO-5, RO-6
  const L = R.fleet;
  if (L?.troca) {
    const antigo = L.carros.find((c) => c.plate === L.antes.plate); const novo = L.carros.find((c) => c.plate === L.reserva.plate);
    C.confere('RO-5. Carro substituto no Fleet: o contrato troca de placa sem perder o km já rodado',
      `contrato ${L.nome}: ${L.antes.plate} (saiu com ${L.antes.start_km} km, devolvido com ${L.kmSai} km = 900 km rodados) → ${L.depois.plate} (entrou com ${L.kmDoSubstituto} km); hodômetro de partida ajustado: ${L.kmDoSubstituto} − 900 = ${L.kmDoSubstituto - 900}; contrato ficou com ${L.depois.start_km}; uso do titular encerrado em ${L.usoAntigo.returned_at} com ${L.usoAntigo.km_in} km; titular "${antigo?.status}" com ${antigo?.km} km; substituto "${novo?.status}"; atendente → ${L.pelaAtendente}; sem motivo → ${L.semMotivo.code}`,
      L.troca.status === 200 && L.depois.plate === L.reserva.plate && L.depois.start_km === L.kmDoSubstituto - 900 && L.usoAntigo.returned_at === '2027-01-12' && L.usoAntigo.km_in === L.kmSai && antigo?.km === L.kmSai && novo?.status === 'locado' && L.pelaAtendente === 403 && L.semMotivo.code === 'MOTIVO');
    const fat = X.p2.virada?.fleet?.find((x) => x.nome === L.nome);
    if (fat?.faturas?.length) C.confere('RO-5b. A fatura do mês do contrato com substituição cobra uma mensalidade só e o km dos dois carros somados',
      `mensalidade ${reais(fat.mensal)}; km do mês: 900 (titular) + ${fat.rodou[0] - 900} (substituto) = ${fat.rodou[0]} km, franquia ${fat.franquia}; fatura nº ${fat.faturas[0].number} ${reais(fat.faturas[0].total_cents)}`,
      fat.faturas[0].total_cents === fat.mensal + Math.max(0, fat.rodou[0] - fat.franquia) * fat.kmExcedente);
    if (L.rascunho) {
      const a = L.avulsas || [];
      C.confere('RO-6. Avaria achada na vistoria de locação sem pedido (Fleet): rascunho → financeiro confirma o valor → cobrança no Faturamento',
        `vistoria nº ${L.vistoria} (${L.reserva.plate}): rascunho pela Frota → ${L.gerar.status} (financeiro → ${L.rascunhoPeloFinanceiro}; de novo → ${L.gerarDeNovo.code}); ${L.linhas.length} item (${L.linhas.map((x) => x.label).join(', ')}); confirmar pela Frota → ${L.confirmarPelaFrota}; sem valor → ${L.semValor.code}; financeiro confirma R$ 350,00 → ${L.confirmado.status}; cobranças avulsas a faturar: ${a.map((x) => `${x.customer_name} ${reais(x.amount_cents ?? x.total_cents)}`).join(' · ') || '—'}`,
        L.gerar.status === 200 && L.rascunhoPeloFinanceiro === 403 && L.gerarDeNovo.code === 'JA_EXISTE' && L.confirmarPelaFrota === 403 && L.semValor.code === 'VALOR_EM_BRANCO' && L.confirmado.status === 200 && a.length >= 1 && a.some((x) => (x.amount_cents ?? x.total_cents) === 35000));
    } else C.confere('RO-6. Avaria achada na vistoria de locação sem pedido (Fleet)', `rascunho não gerado: ${L.gerar?.status} ${L.gerar?.body?.code} ${L.gerar?.body?.error}`, false);
    const tl = L.laudo.texto;
    C.confere('PD-5. PDF do laudo de vistoria = vistoria gravada', `PDF ${L.laudo.status}, ${tl.length} letras: placa ${tl.includes(L.reserva.plate) ? 'sim' : 'não'}, km ${L.kmDoSubstituto + 700} ${tl.replace(/\./g, '').includes(String(L.kmDoSubstituto + 700)) ? 'sim' : 'não'}, avaria anotada ${/Risco fundo/.test(tl) ? 'sim' : 'não'}`,
      L.laudo.status === 200 && tl.includes(L.reserva.plate) && tl.replace(/\./g, '').includes(String(L.kmDoSubstituto + 700)) && /Risco fundo/.test(tl));
  }

  // ------------------------------------------------------------------------------------------------------------ RO-7
  const D = R.desconto;
  if (D?.fat) {
    const f = D.fat; const lim = Object.fromEntries(D.limites.map((x) => [x.profile_name, x.max_pct]));
    C.confere('RO-7. Desconto comercial na fatura respeita a alçada de quem concede (≤10% todos · até 15% gerentes · até 20% Diretoria · acima só o administrador)',
      `limites gravados: ${D.limites.map((x) => `${x.profile_name} ${x.max_pct}%`).join(', ')}; rascunho de R$ 1.000,00 — Financeiro: 12% → ${f.financeiro12.status} ${f.financeiro12.code || ''}, 10% → ${f.financeiro10.status}, mais 1% (somaria 11%) → ${f.financeiroMais1.status} ${f.financeiroMais1.code || ''}, total ${reais(f.total1)}; Gerente financeiro: 17% → ${f.gerente17.status} ${f.gerente17.code || ''}, 15% → ${f.gerente15.status}, total ${reais(f.total2)}; Diretoria 18% → ${f.diretoria18.status} (o perfil não emite fatura); Administrador 25% → ${f.admin25.status}, total ${reais(f.total3)}`,
      f.financeiro12.status >= 400 && f.financeiro10.status === 200 && f.financeiroMais1.status >= 400 && f.total1 === 90000 && f.gerente17.status >= 400 && f.gerente15.status === 200 && f.total2 === 85000 && f.diretoria18.status === 403 && f.admin25.status === 200 && f.total3 === 75000
        && lim['Gerente financeiro'] === 15 && lim['Gerente comercial'] === 15 && lim.Diretoria === 20);
    C.confere('RO-7b. Desconto no contrato de frota (Fleet): só entra por quem pode mexer no Fleet',
      `contrato master com 12% de desconto: Gerente comercial → ${D.fleet.gerente12.status} ${D.fleet.gerente12.code || ''}; Administrador → ${D.fleet.admin12.status}`,
      D.fleet.gerente12.status === 403 && D.fleet.admin12.status === 200,
      'a faixa de 15 a 20% da Diretoria não tem onde ser usada: o perfil Diretoria é só leitura (não emite fatura, não fecha locação, não mexe no Fleet) — vai para a proposta dos perfis. No fechamento da locação a alçada foi conferida na 1ª parte (balcão acima de 10% recusado)');
  }

  // ------------------------------------------------------------------------------------------------------------ RO-9
  const G = R.regua;
  if (G?.previa) {
    const ids = new Set(G.abertos.map((x) => x.id));
    const etapas = (G.config.steps || []).filter((s) => s.active);
    C.confere('RO-9. Régua de cobrança em 25/01: a prévia traz as cobranças em aberto que caem numa etapa, nenhuma paga',
      `${etapas.length} etapas ativas (${etapas.map((s) => s.when || s.offset_days).join(', ')}); prévia: ${G.previa.length} mensagens (${G.previa.map((p) => `${p.description?.split(' — ')[0]} D${p.offset_days >= 0 ? '+' : ''}${p.offset_days}`).join(' · ')}); mensagens já enviadas (histórico): ${G.historico.length}`,
      G.previa.every((p) => ids.has(p.entry_id) && !G.pagos.includes(p.entry_id)) && G.previa.length > 0,
      'o DISPARO não foi simulado no servidor: a régua roda sozinha a cada 10 minutos de relógio real, não tem botão "enviar agora" e exige o WhatsApp conectado (não há modo simulado) e SMTP com certificado válido; o envio com canais simulados é coberto por test/finance-cobranca.test.js');
  }

  // ------------------------------------------------------------------------------------------------- documentos (PD-*)
  log('\n== Conferência: documentos impressos (o número do papel = o número da tela)');
  const doc = async (quem, url) => { const r = await quem.cru(url); const bytes = Buffer.from(r.bytes || []); const pdf = bytes.subarray(0, 5).toString() === '%PDF-'; return { status: r.status, pdf, bytes, texto: pdf ? textoDoPdf(bytes) : textoDoHtml(bytes.toString('utf8')) }; };
  const loc = X.p2.virada?.primeira?.fatura ? X.p2.virada.primeira : X.p2.virada?.loc23?.fatura ? X.p2.virada.loc23 : null;
  if (loc) {
    const det = await P.ana.get(`/api/lion/reservations/${loc.resv}`);
    // PD-1 contrato
    const kid = loc.contrato?.id ?? loc.contrato?.contract?.id ?? E.um('SELECT id FROM contracts WHERE reservation_id = ? ORDER BY id DESC LIMIT 1', loc.resv)?.id;
    const numero = E.um('SELECT number FROM contracts WHERE id = ?', kid)?.number;
    const k = await doc(P.bruno, `/api/contracts/${kid}/print`);
    guardar('contrato.html', k.bytes);
    C.confere('PD-1. Contrato impresso = pedido aprovado', `contrato ${numero} (${k.pdf ? 'PDF' : 'página de impressão'}, ${k.texto.length} letras): cliente ${k.texto.includes(det.customer_name) ? 'sim' : 'não'}, total ${impresso(loc.total)} ${temValor(k.texto, loc.total) ? 'sim' : 'não'}, número ${k.texto.includes(numero) ? 'sim' : 'não'}`,
      k.status === 200 && k.texto.includes(det.customer_name) && temValor(k.texto, loc.total) && k.texto.includes(numero));
    const kp = await doc(P.bruno, `/api/reservas-175/reservas/${loc.resv}/pdf`);
    guardar('reserva.pdf', kp.bytes);
    C.confere('PD-1b. PDF da reserva = pedido aprovado', `PDF ${kp.status} (${kp.texto.length} letras): código ${kp.texto.includes(loc.code) ? 'sim' : 'não'}, cliente ${kp.texto.includes(det.customer_name) ? 'sim' : 'não'}, total ${impresso(loc.total)} ${temValor(kp.texto, loc.total) ? 'sim' : 'não'}`,
      kp.status === 200 && kp.pdf && kp.texto.includes(loc.code) && temValor(kp.texto, loc.total));
    // PD-2 fatura
    const fa = await doc(P.diego, `/api/faturamento/faturas/${loc.fatura.id}/imprimir`);
    guardar('fatura.html', fa.bytes);
    C.confere('PD-2. Fatura impressa = fatura da tela', `fatura nº ${loc.fatura.number} (${fa.pdf ? 'PDF' : 'página de impressão'}, ${fa.texto.length} letras): cliente ${fa.texto.includes(loc.fatura.customer_name) ? 'sim' : 'não'}, total ${impresso(loc.fatura.total_cents)} ${temValor(fa.texto, loc.fatura.total_cents) ? 'sim' : 'não'}, vencimento ${loc.fatura.due_date.split('-').reverse().join('/')} ${fa.texto.includes(loc.fatura.due_date.split('-').reverse().join('/')) ? 'sim' : 'não'}`,
      fa.status === 200 && fa.texto.includes(loc.fatura.customer_name) && temValor(fa.texto, loc.fatura.total_cents) && fa.texto.includes(loc.fatura.due_date.split('-').reverse().join('/')));
    // PD-4 fechamento
    const fe = await doc(P.beto, `/api/locavia-186/impressos/fechamento/${loc.fech.id}.pdf`);
    guardar('fechamento.pdf', fe.bytes);
    C.confere('PD-4. PDF do fechamento da locação = fechamento gravado', `fechamento nº ${loc.fech.id} (PDF ${fe.status}, ${fe.texto.length} letras): cliente ${fe.texto.includes(det.customer_name) ? 'sim' : 'não'}, pedido ${fe.texto.includes(loc.code) ? 'sim' : 'não'}, km rodado ${loc.fech.km_driven} ${fe.texto.replace(/\./g, '').includes(String(loc.fech.km_driven)) ? 'sim' : 'não'}, valor do fechamento ${impresso(loc.fech.net_cents)} ${temValor(fe.texto, loc.fech.net_cents) ? 'sim' : 'não'}`,
      fe.status === 200 && fe.pdf && (fe.texto.includes(det.customer_name) || fe.texto.includes(loc.code)) && fe.texto.replace(/\./g, '').includes(String(loc.fech.km_driven)) && temValor(fe.texto, loc.fech.net_cents));
  }
  // PD-3 recibo (o recibo parcial de dezembro, ou o primeiro que houver)
  const rec = E.um("SELECT r.id, r.number, r.amount_cents, i.customer_name FROM receipts r JOIN invoices i ON i.id = r.invoice_id WHERE r.status = 'emitido' ORDER BY r.id LIMIT 1");
  if (rec) {
    const r = await doc(P.diego, `/api/faturamento/recibos/${rec.id}/imprimir`);
    guardar('recibo.html', r.bytes);
    C.confere('PD-3. Recibo impresso = recibo emitido', `recibo nº ${rec.number} (página de impressão, ${r.texto.length} letras): cliente ${r.texto.includes(rec.customer_name) ? 'sim' : 'não'}, valor ${impresso(rec.amount_cents)} ${temValor(r.texto, rec.amount_cents) ? 'sim' : 'não'}`,
      r.status === 200 && r.texto.includes(rec.customer_name) && temValor(r.texto, rec.amount_cents));
  }
  // PD-6 medição do Fleet (gerada na história da virada)
  const med = X.p2.virada?.fleet?.[0]?.medicao;
  if (med?.texto != null) {
    const f0 = X.p2.virada.fleet[0]; const total = f0.faturas?.[0]?.total_cents;
    C.confere('PD-6. PDF da medição do Fleet = fatura do mês', `medição nº ${med.id} (PDF ${med.status}, ${med.texto.length} letras): placas ${f0.abertos.map((c) => `${c.plate} ${med.texto.includes(c.plate) ? 'sim' : 'não'}`).join(', ')}; total ${impresso(total)} ${temValor(med.texto, total) ? 'sim' : 'não'}; mensalidade ${impresso(f0.mensal)} ${temValor(med.texto, f0.mensal) ? 'sim' : 'não'}`,
      med.status === 200 && f0.abertos.every((c) => med.texto.includes(c.plate)) && temValor(med.texto, total) && temValor(med.texto, f0.mensal));
  }
  // PD-8 requisição de compra
  const req = X.compras?.[0]?.id ? { id: X.compras[0].id } : E.um('SELECT id FROM purchases ORDER BY id LIMIT 1') || null;
  if (req) {
    const d = await P.adm.tenta('GET', `/api/compras/pedidos/${req.id}`);
    const r = await doc(P.adm, `/api/locavia-187/requisicoes/${req.id}.pdf`);
    guardar('requisicao.pdf', r.bytes);
    const total = d.body?.total_cents ?? soma(d.body?.items || [], (i) => i.total_cents);
    C.confere('PD-8. PDF da requisição de compra = pedido de compra', `requisição ${d.body?.code} / pedido ${d.body?.po_code || '—'} (PDF ${r.status}, ${r.texto.length} letras): número ${r.texto.includes(d.body?.po_code || d.body?.code) ? 'sim' : 'não'}; itens ${(d.body?.items || []).map((i) => `${i.description.slice(0, 20)} ${temValor(r.texto, i.total_cents) ? 'sim' : 'não'}`).join(', ')}; total ${impresso(total)} ${temValor(r.texto, total) ? 'sim' : 'não'}`,
      r.status === 200 && r.pdf && r.texto.includes(d.body?.po_code || d.body?.code) && (d.body?.items || []).every((i) => temValor(r.texto, i.total_cents)));
  }
  // PD-9 BI: relatório salvo "Faturamento por período" do mês anterior (dezembro), exportado em PDF
  const q = 'from=2026-12-01&to=2026-12-31';
  const salvo = await P.adm.tenta('POST', '/api/bi/salvos', { name: 'Faturamento de dezembro (ensaio)', report_key: 'faturamento', period: 'mes_anterior' });
  if (salvo.body?.id) {
    const tela = await P.adm.get(`/api/bi/salvos/${salvo.body.id}`);
    const res = tela.result || tela;
    const iT = (res.columns || []).findIndex((c) => c.label === 'Total'); const iC = (res.columns || []).findIndex((c) => c.label === 'Cliente'); const iS = (res.columns || []).findIndex((c) => c.label === 'Situação');
    const linhas = res.rows || [];
    const cent = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? v : Math.round(v * 100)) : Math.round(Number(String(v).replace(/[^\d,]/g, '').replace(',', '.')) * 100));
    const bp = await doc(P.adm, `/api/bi/salvos/${salvo.body.id}/exportar.csv`);
    bp.texto = bp.bytes.toString('utf8');
    guardar('bi-faturamento.csv', bp.bytes);
    const achados = linhas.filter((l) => semMilhar(bp.texto, cent(l[iT]))).length;
    const somaTela = soma(linhas.filter((l) => !/cancel|substit/i.test(String(l[iS]))), (l) => cent(l[iT]));
    const fatDez = soma(E.ler("SELECT total_cents FROM invoices WHERE status NOT IN ('cancelada', 'substituida') AND issue_date BETWEEN '2026-12-01' AND '2026-12-31'"), (x) => x.total_cents);
    C.confere('PD-9. Relatório do BI exportado (Faturamento por período, "mês anterior") = tela = faturas de dezembro',
      `arquivo ${bp.status} (${bp.texto.length} letras), período ${res.from} a ${res.to}: ${linhas.length} faturas na tela, ${achados} com o valor no arquivo; soma das faturas ativas na tela ${reais(somaTela)}; faturado em dezembro ${reais(fatDez)}`,
      bp.status === 200 && linhas.length > 0 && achados === linhas.length && somaTela === fatDez && res.from === '2026-12-01',
      'o relatório do BI em PDF só existe como anexo do envio agendado por e-mail (não há botão para baixar o PDF); sem e-mail de saída no ensaio, foi conferido o arquivo exportado (CSV)');
  } else C.confere('PD-9. Relatório do BI em PDF', `não foi possível salvar o relatório: ${salvo.status} ${salvo.body?.error}`, false);
  const dre = await P.adm.get(`/api/contabil/dre?${q}`);
  const dh = await doc(P.adm, `/api/contabil/relatorios/dre.html?${q}`);
  guardar('dre.html', dh.bytes);
  C.confere('PD-10. DRE impressa = DRE da tela', `página de impressão ${dh.status} (${dh.texto.length} letras): receitas ${impresso(dre.receitas_cents)} ${semMilhar(dh.texto, dre.receitas_cents) ? 'sim' : 'não'}; custos ${impresso(dre.custos_cents)} ${semMilhar(dh.texto, dre.custos_cents) ? 'sim' : 'não'}; resultado ${impresso(dre.resultado_cents)} ${semMilhar(dh.texto, dre.resultado_cents) ? 'sim' : 'não'}`,
    dh.status === 200 && semMilhar(dh.texto, dre.receitas_cents) && semMilhar(dh.texto, dre.custos_cents) && semMilhar(dh.texto, dre.resultado_cents),
    temValor(dh.texto, dre.receitas_cents) ? '' : `observação de forma: a DRE impressa escreve o número sem ponto de milhar (${(dre.receitas_cents / 100).toFixed(2).replace('.', ',')} em vez de ${impresso(dre.receitas_cents)}); o valor é o mesmo`);
}
