// Frente 208 — ENSAIO GERAL, 2ª parte: VIRADA DE MÊS E DE ANO (janeiro/2027 em cima de dezembro/2026).
//   V1 locação aberta que atravessa a virada (saiu 28/12, volta 03/01)      V2 tarifa por calendário na virada do ano
//   V3 fatura mensal do Fleet do 2º mês (medição nova, sem cobrar dezembro de novo)
//   V4 recorrentes do Financeiro e reajuste anual por índice                V5 numeração de documentos
//   V6 relatórios "mês anterior" e "ano"                                    V7 fechamento contábil de dezembro, janeiro em cima
//   V8 saldo inicial do Caixa = saldo final anterior
import { ts, DIA, reais, cnpj } from './ensaio-mes-apoio.mjs';
import fs from 'node:fs';
import { pessoas, passos, soma, br, textoDoPdf } from './ensaio-mes-p2-apoio.mjs';

const DEZ = { from: '2026-12-01', to: '2026-12-31' };
const JAN = { from: '2027-01-01', to: '2027-01-31' };
const porConta = (bal) => Object.fromEntries((bal.rows || []).filter((r) => r.analytic).map((r) => [r.code, r]));

export function virada(E, X, C, log, A, { pdfs: pastaPdfs = null } = {}) {
  const P = pessoas(E); const S = passos(E, X);
  const V = (X.p2.virada = {});
  const cota = async (dia, dias, cat = 'popular') => {
    const q = await P.ana.post('/api/lion/quote', { model_id: X.mod[cat].id, start_at: ts(dia, '09:00'), end_at: ts(dia, '09:00') + dias * DIA, km_package: '300', protection: 'prata', customer_id: X.cli[1].id });
    return { dia, dias, total: q.totalCents, base: q.composicao?.diaria_base_cents, pcts: (q.composicao?.calendario?.diarias || []).map((d) => d.pct), motivos: (q.composicao?.calendario?.diarias || []).map((d) => d.motivo), acrescimo: q.composicao?.calendario?.cents || 0, desconto: q.discount?.cents || 0, descontoPct: q.discount?.pct || 0, confere: q.composicao?.confere };
  };

  A.historia('virada: primeiro dia útil do ano', async () => {
    await A.em('2027-01-02');
    // ---- retrato de dezembro antes de janeiro mexer em qualquer coisa
    V.balDez = await P.adm.get(`/api/contabil/balancete?from=${DEZ.from}&to=${DEZ.to}`);
    V.dreDez = await P.adm.get(`/api/contabil/dre?from=${DEZ.from}&to=${DEZ.to}`);
    V.contasDez = (await P.diego.get('/api/caixa/contas')).list.map((a) => ({ id: a.id, name: a.name, balance_cents: a.balance_cents }));
    V.movDez = await P.diego.get(`/api/caixa/movimentacoes?account_id=${X.conta}&from=${DEZ.from}&to=${DEZ.to}`);
    V.biDez = await P.adm.get(`/api/bi/indicadores?from=${DEZ.from}&to=${DEZ.to}`);
    V.rentDez = (await P.adm.get(`/api/frota/rentabilidade?de=${DEZ.from}&ate=${DEZ.to}`)).totals;
    V.numeracaoAntes = (await P.diego.get('/api/faturamento/numeracao')).list.find((e) => e.entity_id === X.ent);
    // ---- V7: o administrador fecha dezembro na Contabilidade; lançamento com data em dezembro passa a ser recusado
    V.fecharPeloFinanceiro = (await P.diego.tenta('POST', '/api/contabil/periodos/fechar', { entity_id: X.ent, period: '2026-12' })).status;
    V.fecharFuturo = (await P.adm.tenta('POST', '/api/contabil/periodos/fechar', { entity_id: X.ent, period: '2027-02' })).body?.code;
    V.fechou = await P.adm.post('/api/contabil/periodos/fechar', { entity_id: X.ent, period: '2026-12' });
    V.fecharDeNovo = (await P.adm.tenta('POST', '/api/contabil/periodos/fechar', { entity_id: X.ent, period: '2026-12' })).body?.code;
    const contas = (await P.adm.get('/api/contabil/contas')).list || [];
    const cx = contas.find((c) => c.code === '1.1.1.02'); const rec = contas.find((c) => c.code === '3.3.01');
    const linhas = [{ account_id: cx?.id, debit: '10,00' }, { account_id: rec?.id, credit: '10,00' }];
    V.lancarEmDezembro = await P.adm.tenta('POST', '/api/contabil/lancamentos', { entity_id: X.ent, date: '2026-12-30', history: 'Ajuste de teste em mês fechado', lines: linhas, post: 1 });
    if (V.lancarEmDezembro.status < 400 && V.lancarEmDezembro.body?.id) V.lancarEmDezembro.lancar = await P.adm.tenta('POST', `/api/contabil/lancamentos/${V.lancarEmDezembro.body.id}/lancar`);
    // ---- V2: tarifa por calendário na virada (20/12–05/01 = 50%; depois volta ao normal; fim de semana 15%; e o ano que vem)
    V.cotas = {
      fimDoNatal: await cota('2027-01-04', 4),      // 04 e 05 a 50%; 06 e 07 sem acréscimo
      fimDeSemana: await cota('2027-01-08', 3),     // sexta, sábado 15%, domingo 15%
      carnaval: await cota('2027-02-05', 6),        // sexta 05/02; sábado 06 a quarta de cinzas 10/02 a 50%
      semanaSanta: await cota('2027-03-24', 5),     // quarta 24; quinta 25 a domingo 28/03 a 50%
      tiradentes: await cota('2027-04-20', 2),      // terça 20; quarta 21/04 feriado 25%
      natal2027: await cota('2027-12-18', 3),       // sábado 18 (15%), domingo 19 (15%), segunda 20/12 (50%)
      anoNovo2028: await cota('2027-12-31', 3),
      diaComum: await cota('2027-01-20', 2),        // quarta e quinta: sem acréscimo
      primeira: await cota('2027-01-03', 2),        // 03 e 04/01: as duas a 50%     // 31/12, 01/01 e 02/01/2028 a 50% (o feriado de 1º de janeiro não soma)
    };
    // ---- V4: recorrentes — aluguel do pátio (a pagar) e mensalidade de rastreador (a pagar), começaram em jan/2026
    V.rec = {};
    V.rec.patio = await P.diego.post('/api/financeiro/recorrentes', { audience: 'fornecedor', name: 'Imobiliária Ensaio Ltda', doc: cnpj(31), description: 'Aluguel do pátio', amount: '3.500,00', due_day: 10, start_month: '2026-01', auto: 0 });
    V.rec.gerar1 = await P.diego.post('/api/financeiro/recorrentes/gerar', { month: '2027-01' });
    V.rec.gerar2 = await P.diego.post('/api/financeiro/recorrentes/gerar', { month: '2027-01' });
    V.rec.gerarPelaAtendente = (await P.ana.tenta('POST', '/api/financeiro/recorrentes/gerar', { month: '2027-01' })).status;
    // reajuste anual pelo índice: só o administrador liga; o financeiro propõe (percentual informado, com a fonte); o administrador aprova
    V.rec.opcaoPeloFinanceiro = (await P.diego.tenta('PUT', '/api/financeiro/reajustes/opcao', { on: 1 })).status;
    await P.adm.put('/api/financeiro/reajustes/opcao', { on: 1 });
    V.rec.indice = await P.diego.tenta('PUT', `/api/financeiro/recorrentes/${V.rec.patio.id}/indice`, { index_kind: 'ipca', base_month: 1 });
    V.rec.pendentes = (await P.diego.get('/api/financeiro/reajustes')).pendentes;
    V.rec.proposta = await P.diego.tenta('POST', '/api/financeiro/reajustes', { recurring_id: V.rec.patio.id, ref_year: 2027, pct: '4,50', source: 'Percentual FICTÍCIO do ensaio (não é o IPCA real)', fonte: 'Percentual FICTÍCIO do ensaio (não é o IPCA real)' });
    const pid = V.rec.proposta.body?.id ?? V.rec.proposta.body?.proposta?.id ?? V.rec.proposta.body?.adjustment?.id;
    if (pid) {
      V.rec.aprovarPeloFinanceiro = (await P.diego.tenta('POST', `/api/financeiro/reajustes/${pid}/aprovar`, {})).status;
      V.rec.aprovado = await P.adm.tenta('POST', `/api/financeiro/reajustes/${pid}/aprovar`, {});
    }
    V.rec.depois = ((await P.diego.get('/api/financeiro/recorrentes')).list || []).find((r) => r.id === V.rec.patio.id);
    V.rec.gerarFev = await P.diego.post('/api/financeiro/recorrentes/gerar', { month: '2027-02' });
    V.rec.lancamentos = E.ler("SELECT description, amount_cents, due_date, status FROM fin_entries WHERE source = 'recorrente' ORDER BY due_date");
    // ---- V6: relatório salvo com período "mês anterior" e "ano anterior", rodado em janeiro
    V.relatorios = {};
    for (const periodo of ['mes_anterior', 'ano_anterior', 'mes_atual', 'ano_atual']) {
      const r = await P.adm.tenta('POST', '/api/bi/salvos/previa', { report_key: 'faturamento', period: periodo, name: `Ensaio ${periodo}` });
      const iTotal = (r.body?.columns || []).findIndex((c) => c.label === 'Total'); const iSit = (r.body?.columns || []).findIndex((c) => c.label === 'Situação');
      V.relatorios[periodo] = { status: r.status, from: r.body?.from, to: r.body?.to, linhas: (r.body?.rows || []).length, situacoes: [...new Set((r.body?.rows || []).map((l) => l[iSit]))], total: iTotal < 0 ? null : (r.body?.rows || []).map((l) => [l[iSit], l[iTotal]]) };
    }
    V.dirAno2026 = await P.adm.get('/api/diretoria/painel?periodo=ano&ano=2026');
    V.dirDez = await P.adm.get('/api/diretoria/painel?periodo=mes&mes=2026-12');
    V.dirJan = await P.adm.get('/api/diretoria/painel?periodo=mes&mes=2027-01');
  });

  // V9 — a primeira locação feita em 2027 (pedido em 02/01, retirada em 03/01, ainda no período de fim de ano):
  //      numeração nova (pedido e contrato recomeçam no ano) e as duas diárias com 50%
  A.historia('virada: primeira locação do ano', async () => {
    await A.em('2027-01-02');
    const L = (V.primeira = { cli: 5, cat: 'popular', carro: 'p5', retirada: '2027-01-03', hora: '09:00', dias: 2 });
    await S.pedido(L); await S.aprovar(L); await S.contrato(L);
    await A.em('2027-01-03');
    await S.saida(L);
    await A.em('2027-01-05');
    await S.devolucao(L, '2027-01-05', { rodou: 300 });
    await S.fechamento(L, '2027-01-05');
    await S.faturar(L, '2027-01-05', '2027-01-10');
  });

  // V1 — a locação 23 saiu em 28/12 (6 diárias, todas no período de Natal/Ano-novo) e volta em 03/01
  A.historia('virada: locação aberta na virada do ano', async () => {
    const d = X.loc.find((l) => l.n === 23);
    if (!d?.uso) return;
    const L = (V.loc23 = { resv: d.resv, code: d.code, total: d.total, uso: d.uso, cliente: X.cli[d.cli], veic: X.carro.p4, kmSaida: d.usos[0].kmSaida, dias: 6, hora: '09:00' });
    await A.em('2027-01-03');
    L.detAntes = await P.ana.get(`/api/lion/reservations/${L.resv}`);
    L.quote = L.detAntes.quote || (L.detAntes.quote_json ? JSON.parse(L.detAntes.quote_json) : null);
    await S.devolucao(L, '2027-01-03', { rodou: 1500 });
    await S.fechamento(L, '2027-01-03');
    await S.faturar(L, '2027-01-03', '2027-01-08');
    L.integridade = (await P.adm.get('/api/integridade')).itens.filter((i) => i.total > 0).map((i) => [i.key, i.total]);
    await A.em('2027-01-06');
    if (L.fatura) await S.receber(L.fatura.id, '2027-01-06');
  });

  // V3 — Fleet: o 2º mês. A renovação "mês cheio" abriu o ciclo 01/01–01/02 em contratinhos novos; a medição de 31/01
  //      parte do hodômetro em que dezembro fechou (não cobra dezembro de novo).
  A.historia('virada: Fleet, segundo mês', async () => {
    await A.em('2027-01-31');
    V.fleet = [];
    const rodou = [[2800, 3600], [2400]];
    for (const [i, M] of X.fleet.entries()) {
      const F = { nome: M.nome, mensal: M.mensal, franquia: M.franquia, kmExcedente: M.kmExcedente, dez: M.faturas?.[0]?.total_cents };
      V.fleet.push(F);
      F.contratos = E.ler("SELECT id, plate, start_at, end_at, status, start_km, franchise_km FROM fm_contracts WHERE master_id = ? ORDER BY id", M.id);
      const abertos = F.contratos.filter((c) => c.status === 'aberto');
      F.abertos = abertos;
      const km = Object.fromEntries(abertos.map((c, j) => [c.id, (c.start_km ?? M.kmFinal?.[M.contratinhos[j]] ?? 0) + rodou[i][j]]));
      F.rodou = rodou[i]; F.km = km;
      const ids = abertos.map((c) => c.id);
      // quem consegue: tenta o financeiro, depois o gerente comercial, depois o administrador (vai para a matriz de perfis)
      F.quem = {};
      const com = async (rotulo, caminho, corpo) => {
        for (const k of ['diego', 'bruno', 'adm']) { const r = await P[k].tenta('POST', caminho, corpo); if (r.status !== 403) { F.quem[rotulo] = k; if (r.status >= 400) throw new Error(`${rotulo}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; } }
        throw new Error(`${rotulo}: ninguém pôde`);
      };
      F.calculo = await com('calcular', '/api/fleet-master/calcular', { contracts: ids, km });
      // medição do mês (o documento que vai ao cliente antes da fatura) e o texto do PDF
      const med = await P.adm.tenta('POST', '/api/fleet-master/medicoes', { contracts: ids });
      const mid = med.body?.id ?? med.body?.measurement?.id ?? ((await P.adm.get(`/api/fleet-master/medicoes?master_id=${M.id}`)).list || []).slice(-1)[0]?.id;
      if (mid) { const pdf = await P.adm.cru(`/api/fleet-master/medicoes/${mid}/pdf`); F.medicao = { id: mid, status: pdf.status, texto: textoDoPdf(Buffer.from(pdf.bytes || [])), bytes: null }; if (pastaPdfs && pdf.bytes) { fs.mkdirSync(pastaPdfs, { recursive: true }); fs.writeFileSync(`${pastaPdfs}/medicao-fleet-${i + 1}.pdf`, Buffer.from(pdf.bytes)); } }
      else F.medicao = { erro: `${med.status} ${med.body?.code} ${med.body?.error}` };
      F.refazerDezembro = await P.adm.tenta('POST', '/api/fleet-master/faturar', { contracts: M.contratinhos }); // o ciclo de dezembro já foi faturado
      await com('fechar', '/api/fleet-master/fechar', { contracts: ids });
      const fat = await com('faturar', '/api/fleet-master/faturar', { contracts: ids });
      F.faturas = [];
      for (const dft of fat.drafts || []) {
        const e = await com('aprovar', `/api/fleet-master/faturas/${dft.id}/aprovar`, { issue_date: '2027-01-31', due_date: '2027-02-10' });
        const fid = e.invoice_id ?? e.invoice?.id ?? e.draft?.invoice_id;
        if (fid) F.faturas.push(await P.diego.get(`/api/faturamento/faturas/${fid}`));
      }
      F.kmDosCarros = E.ler(`SELECT plate, km FROM fleet_vehicles WHERE plate IN (${abertos.map(() => '?').join(',') || "''"})`, ...abertos.map((c) => c.plate));
      F.depois = E.ler("SELECT id, status, start_at, end_at, start_km, end_km FROM fm_contracts WHERE master_id = ? ORDER BY id", M.id);
    }
  });
}

export async function conferirVirada(E, X, C, log) {
  const V = X.p2.virada; const P = pessoas(E);
  log('\n== Conferência: virada de mês e de ano');
  if (!V?.balDez) { C.confere('VI. Virada', 'a história do primeiro dia do ano não rodou', false); return; }

  // ------------------------------------------------------------------------------------------------------------- V1
  const L = V.loc23;
  if (L?.fech) {
    const dias = L.quote?.composicao?.calendario?.diarias || L.detAntes?.composicao?.calendario?.diarias || [];
    C.confere('VI-1. Locação aberta na virada do ano: fecha e fatura em janeiro pelo preço contratado em dezembro',
      `saiu 28/12, voltou 03/01: contrato ${reais(L.total)} + fechamento ${reais(L.fech.net_cents)} = ${reais(L.total + L.fech.net_cents)}; fatura nº ${L.fatura?.number} (emitida 03/01) ${reais(L.fatura?.total_cents)}; km rodado ${L.fech.km_driven} (franquia ${L.fech.franchise_km}); diárias cobradas ${L.fech.days_charged} de ${L.fech.days_contracted}`,
      !!L.fatura && L.fatura.total_cents === L.total + L.fech.net_cents && L.fech.km_driven === 1500 && L.fech.days_charged === 6,
      dias.length ? `acréscimo das 6 diárias (28/12 a 02/01): ${dias.map((d) => `${d.pct}%`).join(', ')}` : '');
    const rd = (await P.adm.get(`/api/frota/rentabilidade?de=${DEZ.from}&ate=${DEZ.to}`)).list.find((c) => c.plate === L.veic.plate);
    const rj = (await P.adm.get(`/api/frota/rentabilidade?de=${JAN.from}&ate=${JAN.to}`)).list.find((c) => c.plate === L.veic.plate);
    V.p4 = { dez: rd, jan: rj };
    C.confere('VI-1b. Os dias da locação que atravessa a virada são repartidos entre os meses',
      `${L.veic.plate}: 28 a 31/12 = 4 dias em dezembro (dias locados de dezembro: ${rd?.rented_days}); 01 a 03/01 = 3 dias em janeiro vindos desta locação`,
      rd?.rented_days >= 4 && rj?.rented_days >= 3,
      `a receita inteira (${reais(L.fatura?.total_cents)}) entra em JANEIRO na rentabilidade (critério do vencimento, 08/01) e em JANEIRO na Contabilidade (emissão, 03/01), embora 4 das 6 diárias sejam de dezembro — é a regra já registrada na P-207 (receita pelo vencimento)`);
  }

  // ------------------------------------------------------------------------------------------------------------- V2
  const q = V.cotas;
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const okCal = eq(q.fimDoNatal.pcts, [50, 50, 0, 0]) && eq(q.fimDeSemana.pcts, [0, 15, 15]) && eq(q.carnaval.pcts, [0, 50, 50, 50, 50, 50]) && eq(q.semanaSanta.pcts, [0, 50, 50, 50, 50]) && eq(q.tiradentes.pcts, [0, 25]) && eq(q.natal2027.pcts, [15, 15, 50]) && eq(q.anoNovo2028.pcts, [50, 50, 50]);
  C.confere('VI-2. Tarifa por calendário na virada do ano (fim de semana 15% · feriado 25% · Natal/Ano-novo, Carnaval e Semana Santa 50%; vale o maior)',
    `04 a 07/01: [${q.fimDoNatal.pcts}] (o período de fim de ano acaba em 05/01) · 08 a 10/01: [${q.fimDeSemana.pcts}] · Carnaval 05 a 10/02/2027: [${q.carnaval.pcts}] · Semana Santa 24 a 28/03/2027: [${q.semanaSanta.pcts}] · Tiradentes 20 e 21/04: [${q.tiradentes.pcts}] · 18 a 20/12/2027: [${q.natal2027.pcts}] · 31/12/2027 a 02/01/2028: [${q.anoNovo2028.pcts}] (1º de janeiro é feriado dentro do período de 50%: não soma)`,
    okCal && Object.values(q).every((x) => x.confere !== false));
  const fn = q.fimDoNatal;
  C.confere('VI-2b. O acréscimo do período é a soma dos acréscimos de cada diária',
    `04 a 07/01, diária de tabela ${reais(fn.base)}: 2 diárias × 50% = ${reais(Math.round(fn.base * 0.5) * 2)}; acréscimo cotado ${reais(fn.acrescimo)}`,
    fn.acrescimo === Math.round(fn.base * 0.5) * 2);

  const pr = V.primeira;
  if (pr?.fatura) C.confere('VI-2c. A locação de 03 a 05/01 paga 50% nas duas diárias; a mesma locação em 20/01 sai pelo preço de tabela',
    `2 diárias em 03/01: cotação ${reais(q.primeira.total)} (acréscimo ${reais(q.primeira.acrescimo)} = 2 × 50% de ${reais(q.primeira.base)}); contrato ${reais(pr.total)}; fatura nº ${pr.fatura.number} ${reais(pr.fatura.total_cents)}; 2 diárias em 20/01: cotação ${reais(q.diaComum.total)} (acréscimo ${reais(q.diaComum.acrescimo)}); diferença ${reais(q.primeira.total - q.diaComum.total)} = acréscimo ${reais(q.primeira.acrescimo)} menos o desconto progressivo de ${q.primeira.descontoPct}% que também incide sobre ele (${reais(q.primeira.desconto - q.diaComum.desconto)})`,
    q.diaComum.acrescimo === 0 && pr.total === q.primeira.total && q.primeira.acrescimo === 2 * Math.round(q.primeira.base * 0.5) && q.primeira.total - q.diaComum.total === q.primeira.acrescimo - (q.primeira.desconto - q.diaComum.desconto) && pr.fatura.total_cents === pr.total + pr.fech.net_cents);

  // ------------------------------------------------------------------------------------------------------------- V3
  for (const F of V.fleet || []) {
    if (!F.faturas) { C.confere(`VI-3. Fleet ${F.nome}: fatura do 2º mês`, 'a história do Fleet parou antes da fatura', false); continue; }
    const exc = soma(F.rodou, (r) => Math.max(0, r - F.franquia)) * F.kmExcedente;
    const esperado = F.rodou.length * F.mensal + exc;
    const fat = soma(F.faturas, (f) => f.total_cents);
    C.confere(`VI-3. Fleet ${F.nome}: fatura do 2º mês = mensalidades + km excedente de JANEIRO`,
      `${F.rodou.length} × ${reais(F.mensal)} + km excedente (${F.rodou.map((r) => Math.max(0, r - F.franquia)).join(' + ')} km × ${reais(F.kmExcedente)}) = ${reais(esperado)}; fatura nº ${F.faturas.map((f) => f.number).join(', ')} ${reais(fat)} (dezembro foi ${reais(F.dez)})`,
      fat === esperado && F.faturas.length === 1,
      `ciclo novo ${F.abertos.map((c) => `${c.start_at.slice(0, 10)} a ${c.end_at.slice(0, 10)}, hodômetro inicial ${c.start_km}`).join(' · ')}; faturar de novo o ciclo de dezembro → ${F.refazerDezembro.status}${F.refazerDezembro.status < 400 ? ` (${(F.refazerDezembro.body?.drafts || []).length} rascunho)` : ` ${F.refazerDezembro.body?.code || ''}`}`);
  }
  if (V.fleet?.[0]?.depois) {
    const F = V.fleet[0];
    const fin = F.depois.filter((c) => F.km[c.id] != null);
    C.confere('VI-3b. Hodômetro do Fleet: o ciclo de janeiro começa onde dezembro terminou e o km do carro na Frota acompanha a medição',
      F.abertos.map((c) => `${c.plate}: dezembro fechou em ${E.um('SELECT end_km FROM fm_contracts WHERE plate = ? AND status = ? ORDER BY id LIMIT 1', c.plate, 'faturado')?.end_km} km, janeiro começou em ${c.start_km} km`).join(' · '),
      F.abertos.every((c) => c.start_km === E.um("SELECT end_km FROM fm_contracts WHERE plate = ? AND status = 'faturado' ORDER BY id LIMIT 1", c.plate)?.end_km) && fin.length === F.abertos.length && F.kmDosCarros.every((v) => v.km === F.km[F.abertos.find((c) => c.plate === v.plate)?.id]),
      `defeito 208-04 corrigido: a medição fechada não levava o hodômetro para o cadastro do carro na Frota (${F.kmDosCarros.map((v) => `${v.plate}: ${v.km} km na Frota, ${F.km[F.abertos.find((c) => c.plate === v.plate)?.id]} km na medição`).join('; ')})`);
  }

  // ------------------------------------------------------------------------------------------------------------- V4
  const rc = V.rec;
  const lancPatio = (rc.lancamentos || []).filter((l) => /Aluguel do pátio/.test(l.description));
  C.confere('VI-4. Recorrente do Financeiro: um lançamento por mês, sem duplicar',
    `"Aluguel do pátio" R$ 3.500,00, dia 10: gerar janeiro → ${rc.gerar1.created} lançamento; gerar janeiro de novo → ${rc.gerar2.created}; atendente gerar → ${rc.gerarPelaAtendente}; lançamentos: ${lancPatio.map((l) => `${l.due_date} ${reais(l.amount_cents)}`).join(' · ')}`,
    rc.gerar1.created === 1 && rc.gerar2.created === 0 && rc.gerarPelaAtendente === 403 && lancPatio.filter((l) => l.due_date === '2027-01-10').length === 1);
  const novo = rc.depois?.amount_cents;
  C.confere('VI-4b. Reajuste anual por índice: percentual informado por pessoa, aplicado só com aprovação, vale para os meses ainda não gerados',
    `ligar a opção: financeiro ${rc.opcaoPeloFinanceiro}, administrador 200; proposta de 4,50% (percentual fictício) → ${rc.proposta.status}; aprovar: financeiro ${rc.aprovarPeloFinanceiro}, administrador ${rc.aprovado?.status}; R$ 3.500,00 × 1,045 = ${reais(Math.round(350000 * 1.045))}; recorrente depois ${reais(novo)}; janeiro (já gerado) ${reais(lancPatio.find((l) => l.due_date === '2027-01-10')?.amount_cents)}; fevereiro ${reais(lancPatio.find((l) => l.due_date === '2027-02-10')?.amount_cents)}`,
    rc.opcaoPeloFinanceiro === 403 && rc.proposta.status === 200 && rc.aprovarPeloFinanceiro === 403 && rc.aprovado?.status === 200 && novo === Math.round(350000 * 1.045) && lancPatio.find((l) => l.due_date === '2027-01-10')?.amount_cents === 350000 && lancPatio.find((l) => l.due_date === '2027-02-10')?.amount_cents === novo,
    'o reajuste aprovado em janeiro (data-base janeiro) não muda a cobrança de janeiro que já tinha sido gerada: a resposta da aprovação lista as em aberto para a equipe conferir');

  // ------------------------------------------------------------------------------------------------------------- V5
  const num = (await P.diego.get('/api/faturamento/numeracao')).list.find((e) => e.entity_id === X.ent);
  const codigos = V.primeira?.code;
  const contratos = V.primeira?.contrato?.number ?? V.primeira?.contrato?.contract?.number;
  const ultDez = E.ler("SELECT MAX(code) AS c FROM reservation_requests WHERE code LIKE 'RES-2026-%'")[0]?.c;
  const fatJan = E.ler("SELECT MIN(number) AS a, MAX(number) AS b, COUNT(*) AS n, COUNT(DISTINCT number) AS d FROM invoices WHERE issue_date >= '2027-01-01'")[0];
  C.confere('VI-5. Numeração de documentos na virada do ano',
    `pedido de reserva: último de 2026 ${ultDez}, primeiro de 2027 ${codigos} (recomeça por ano); contrato: primeiro de 2027 ${contratos} (recomeça por ano); fatura: a última de dezembro foi a nº ${V.numeracaoAntes.last_invoice}, as de janeiro vão da nº ${fatJan.a} à nº ${fatJan.b} (${fatJan.n} faturas, ${fatJan.d} números diferentes — sequência única do CNPJ, não recomeça); próximo número ${num.next_invoice}`,
    /^RES-2027-00001$/.test(codigos || '') && /2027-0*1$/.test(String(contratos || '')) && fatJan.a === V.numeracaoAntes.last_invoice + 1 && fatJan.n === fatJan.d && fatJan.b - fatJan.a + 1 === fatJan.n && num.next_invoice === fatJan.b + 1);

  // ------------------------------------------------------------------------------------------------------------- V6
  const r = V.relatorios;
  const nDez = E.um("SELECT COUNT(*) AS n FROM invoices WHERE issue_date BETWEEN '2026-12-01' AND '2026-12-31'").n;
  C.confere('VI-6. Relatório salvo com período relativo, rodado em 02/01/2027',
    `"mês anterior" → ${r.mes_anterior?.from} a ${r.mes_anterior?.to} (${r.mes_anterior?.linhas} faturas); "ano anterior" → ${r.ano_anterior?.from} a ${r.ano_anterior?.to} (${r.ano_anterior?.linhas} faturas); "mês atual" → ${r.mes_atual?.from} a ${r.mes_atual?.to} (${r.mes_atual?.linhas}); "ano atual" → ${r.ano_atual?.from} a ${r.ano_atual?.to}; faturas com emissão em dezembro no banco: ${nDez}`,
    r.mes_anterior?.from === '2026-12-01' && r.mes_anterior?.to === '2026-12-31' && r.ano_anterior?.from === '2026-01-01' && r.ano_anterior?.to === '2026-12-31' && r.mes_atual?.from === '2027-01-01' && r.ano_atual?.from === '2027-01-01' && r.mes_anterior?.linhas === nDez && r.ano_anterior?.linhas === nDez && r.mes_atual?.linhas === 0);
  const fatDez = soma(E.ler("SELECT total_cents FROM invoices WHERE status NOT IN ('cancelada', 'substituida') AND issue_date BETWEEN '2026-12-01' AND '2026-12-31'"), (x) => x.total_cents);
  const biFat = (V.biDez.items || []).find((x) => x.key === 'faturamento')?.atual ?? (V.biDez.items || []).find((x) => /fatur/.test(x.key))?.atual;
  const dirFat = (p) => p?.blocos?.faturamento?.atual?.faturado_cents ?? null;
  C.confere('VI-6b. Dezembro visto de janeiro: BI (período de dezembro) e painel da Diretoria (mês 2026-12 e ano 2026) = faturas de dezembro',
    `faturas ativas emitidas em dezembro ${reais(fatDez)}; BI de dezembro ${reais(biFat)}; Diretoria mês 12/2026 ${reais(dirFat(V.dirDez))}; Diretoria ano 2026 ${reais(dirFat(V.dirAno2026))} (a empresa só tem dezembro); rótulo do ano: "${V.dirAno2026.periodo?.atual?.label}", comparação do painel de janeiro: "${V.dirJan.periodo?.anterior?.label}"`,
    biFat === fatDez && dirFat(V.dirDez) === fatDez && dirFat(V.dirAno2026) === fatDez && /2026/.test(V.dirJan.periodo?.anterior?.label || ''));

  // ------------------------------------------------------------------------------------------------------------- V7
  C.confere('VI-7. Fechamento contábil de dezembro: só o administrador fecha; mês fechado não recebe lançamento',
    `fechar dezembro: financeiro ${V.fecharPeloFinanceiro}, administrador "${(V.fechou.periods || []).find((p) => p.period === '2026-12')?.status}"; fechar de novo → ${V.fecharDeNovo}; fechar fevereiro (futuro) → ${V.fecharFuturo}; lançamento com data 30/12 depois do fechamento → ${V.lancarEmDezembro.status} ${V.lancarEmDezembro.body?.code || ''}${V.lancarEmDezembro.lancar ? ` (lançar → ${V.lancarEmDezembro.lancar.status} ${V.lancarEmDezembro.lancar.body?.code || ''})` : ''}`,
    V.fecharPeloFinanceiro === 403 && (V.fechou.periods || []).some((p) => p.period === '2026-12' && p.status === 'fechado') && V.fecharDeNovo === 'JA_FECHADO' && V.fecharFuturo === 'PERIODO_FUTURO' && (V.lancarEmDezembro.status >= 400 || V.lancarEmDezembro.lancar?.status >= 400));
  // janeiro: gera e lança; o balancete de janeiro abre com o saldo em que dezembro fechou
  const g = await P.adm.post('/api/contabil/gerar', { from: JAN.from, to: JAN.to });
  V.gerarJan = { created: g.created, pend: (g.pending || []).map((p) => `${p.source_label || p.source_type}: ${p.reason || p.motivo || ''}`).slice(0, 8), tipos: {} };
  for (const p of g.proposals || []) V.gerarJan.tipos[p.source_type] = (V.gerarJan.tipos[p.source_type] || 0) + 1;
  if (g.ids?.length) V.lancarJan = await P.adm.tenta('POST', '/api/contabil/lancamentos/lancar-lote', { ids: g.ids });
  const balJan = await P.adm.get(`/api/contabil/balancete?from=${JAN.from}&to=${JAN.to}`);
  const balDezDepois = await P.adm.get(`/api/contabil/balancete?from=${DEZ.from}&to=${DEZ.to}`);
  const a = porConta(V.balDez); const b = porConta(balJan);
  const difs = Object.keys({ ...a, ...b }).filter((k) => (a[k]?.saldo_atual_cents || 0) !== (b[k]?.saldo_anterior_cents || 0));
  C.confere('VI-7b. Saldo inicial de janeiro = saldo final de dezembro, conta a conta (Contabilidade)',
    `${Object.keys(a).length} contas com movimento: ${Object.keys(a).length - difs.length} com o saldo anterior de janeiro igual ao saldo final de dezembro. Ex.: 1.1.2.01 Clientes fechou dezembro com ${reais(a['1.1.2.01']?.saldo_atual_cents)} e abre janeiro com ${reais(b['1.1.2.01']?.saldo_anterior_cents)}; 1.1.1.02 Bancos ${reais(a['1.1.1.02']?.saldo_atual_cents)} → ${reais(b['1.1.1.02']?.saldo_anterior_cents)}`,
    difs.length === 0 && Object.keys(a).length > 3, difs.length ? `contas diferentes: ${difs.join(', ')}` : '');
  C.confere('VI-7c. Dezembro fechado não muda com o que aconteceu em janeiro; janeiro: débitos = créditos',
    `balancete de dezembro em 02/01: débitos ${reais(V.balDez.totals.debitos_cents)}; em 31/01: ${reais(balDezDepois.totals.debitos_cents)}; janeiro: débitos ${reais(balJan.totals.debitos_cents)} = créditos ${reais(balJan.totals.creditos_cents)} (${g.created} lançamentos gerados: ${Object.entries(V.gerarJan.tipos).map(([k, n]) => `${k} ${n}`).join(', ')})`,
    V.balDez.totals.debitos_cents === balDezDepois.totals.debitos_cents && balJan.totals.debitos_cents === balJan.totals.creditos_cents && g.created > 0,
    V.gerarJan.pend.length ? `pendências da geração: ${V.gerarJan.pend.join(' | ')}` : '');
  V.balJan = balJan;
  const dreJan = await P.adm.get(`/api/contabil/dre?from=${JAN.from}&to=${JAN.to}`);
  const dreDez2 = await P.adm.get(`/api/contabil/dre?from=${DEZ.from}&to=${DEZ.to}`);
  V.dreJan = dreJan;
  const fatJanTot = soma(E.ler("SELECT total_cents FROM invoices WHERE status NOT IN ('cancelada', 'substituida') AND issue_date BETWEEN '2027-01-01' AND '2027-01-31'"), (x) => x.total_cents);
  const onlineJan = soma(E.ler("SELECT amount_cents FROM fin_entries WHERE source = 'reserva_online' AND status != 'cancelado' AND due_date BETWEEN '2027-01-01' AND '2027-01-31'"), (x) => x.amount_cents);
  const jurosJan = soma(E.ler("SELECT paid_cents - amount_cents AS j FROM fin_entries WHERE audience = 'cliente' AND status = 'pago' AND paid_cents > amount_cents AND paid_at BETWEEN '2027-01-01' AND '2027-01-31'"), (x) => x.j);
  C.confere('VI-7d. Receita de janeiro na Contabilidade (DRE) = faturado em janeiro + reservas pagas online + juros recebidos',
    `faturas emitidas em janeiro ${reais(fatJanTot)} + reservas pagas online (lançamentos ativos) ${reais(onlineJan)} + juros recebidos ${reais(jurosJan)} = ${reais(fatJanTot + onlineJan + jurosJan)}; DRE de janeiro: receitas ${reais(dreJan.receitas_cents)}; DRE de dezembro continua ${reais(dreDez2.receitas_cents)} (era ${reais(V.dreDez.receitas_cents)})`,
    dreJan.receitas_cents === fatJanTot + onlineJan + jurosJan && dreDez2.receitas_cents === V.dreDez.receitas_cents,
    'a reserva paga online entra como RECEITA na data do pagamento (e a fatura de encerramento só com o que faltou); a conta "Adiantamentos de clientes" (2.1.5.02) do plano sugerido não é usada — classificação a confirmar com o contador (pendência já registrada na P-54)');

  // ------------------------------------------------------------------------------------------------------------- V8
  const contas = (await P.diego.get('/api/caixa/contas')).list;
  const movJan = await P.diego.get(`/api/caixa/movimentacoes?account_id=${X.conta}&from=${JAN.from}&to=${JAN.to}`);
  const banco = contas.find((c) => c.id === X.conta);
  const dezSaldo = V.contasDez.find((c) => c.id === X.conta).balance_cents;
  const abertura = E.um('SELECT opening_balance_cents FROM fin_accounts WHERE id = ?', X.conta).opening_balance_cents;
  C.confere('VI-8. Caixa: saldo inicial de janeiro = saldo final de dezembro',
    `conta bancária: abertura ${reais(abertura)} + entradas de dezembro ${reais(V.movDez.entradas_cents)} − saídas ${reais(Math.abs(V.movDez.saidas_cents))} = ${reais(abertura + V.movDez.entradas_cents - Math.abs(V.movDez.saidas_cents))} = saldo em 02/01 ${reais(dezSaldo)}; + entradas de janeiro ${reais(movJan.entradas_cents)} − saídas ${reais(Math.abs(movJan.saidas_cents))} = ${reais(dezSaldo + movJan.entradas_cents - Math.abs(movJan.saidas_cents))}; saldo em 31/01 ${reais(banco.balance_cents)}`,
    abertura + V.movDez.entradas_cents - Math.abs(V.movDez.saidas_cents) === dezSaldo && dezSaldo + movJan.entradas_cents - Math.abs(movJan.saidas_cents) === banco.balance_cents);
  void br;
}
