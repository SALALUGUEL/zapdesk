// Frente 207 — ENSAIO GERAL, parte 4: o fechamento do mês e a CONFERÊNCIA — os números fecham entre os módulos?
// Cada invariante sai com a conta por extenso (caderno). O que não fecha fica marcado e o roteiro termina com código 2.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { reais, DIA, ts, diaDe } from './ensaio-mes-apoio.mjs';

const soma = (l, f = (x) => x) => l.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const centavos = (txt) => { const s = String(txt ?? '').replace(/[R$\s"']/g, ''); if (!/^-?[\d.]*,\d{2}$|^-?\d+(\.\d+)?$/.test(s)) return null; return Math.round(Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s) * 100); };
const linhasCsv = (t) => String(t || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).map((l) => l.split(';').map((c) => c.replace(/^"|"$/g, '')));
/** Textos e números de uma planilha .xlsx (zip), sem biblioteca: lê o diretório central e infla cada XML. */
function textoXlsx(buf) {
  const out = []; let p = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (p < 0) return '';
  const n = buf.readUInt16LE(p + 10); let q = buf.readUInt32LE(p + 16);
  for (let i = 0; i < n; i++) {
    const metodo = buf.readUInt16LE(q + 10); const tam = buf.readUInt32LE(q + 20); const nl = buf.readUInt16LE(q + 28); const el = buf.readUInt16LE(q + 30); const cl = buf.readUInt16LE(q + 32); const loc = buf.readUInt32LE(q + 42);
    const nome = buf.slice(q + 46, q + 46 + nl).toString();
    const ini = loc + 30 + buf.readUInt16LE(loc + 26) + buf.readUInt16LE(loc + 28);
    const bruto = buf.slice(ini, ini + tam);
    if (/sheet|sharedStrings/.test(nome)) out.push((metodo === 8 ? zlib.inflateRawSync(bruto) : bruto).toString('utf8'));
    q += 46 + nl + el + cl;
  }
  return out.join('\n');
}

export async function fechamentoDoMes(E, X, C, log) {
  await E.irPara('2026-12-31T20:00:00-04:00');
  const adm = E.de('admin'); const diego = E.de('diego.financeiro'); const ana = E.de('ana.atendente'); const bruno = E.de('bruno.gerente');
  const P = '2026-12-01'; const U = '2026-12-31';
  const q = `from=${P}&to=${U}&de=${P}&ate=${U}`;
  const T = X.telas = {};
  const fechadas = X.loc.filter((L) => L.fech);
  log('\n== Fechamento de dezembro: conferência dos números');

  // ------------------------------------------------------------------ 1. contrato = soma das linhas da composição
  let ok1 = 0; const ruins1 = [];
  for (const L of X.loc.filter((l) => l.total != null)) {
    const c = L.cotacaoGravada; if (!c?.rental) { ruins1.push(`${L.n}: sem cotação gravada`); continue; }
    const dias = soma(c.rental.calendar?.dias || [], (d) => d.cents);
    const base = c.rental.baseCents ?? c.rental.cents; // sem acréscimo de calendário a cotação traz só o total das diárias
    const linhas = base + (c.rental.calendar?.cents || 0) + (c.km?.cents || 0) - (c.discount?.cents || 0) + (c.protection?.cents || 0) + (c.feesCents || 0);
    const fecha = linhas === c.totalCents && c.totalCents === L.total && dias === (c.rental.calendar?.cents || 0) && c.rental.cents === base + (c.rental.calendar?.cents || 0) && base === c.rental.dailyCents * c.days;
    if (fecha) ok1++; else ruins1.push(`${L.n}: linhas ${reais(linhas)} × cotação ${reais(c.totalCents)} × aprovado ${reais(L.total)} (acréscimo por dia ${reais(dias)} × ${reais(c.rental.calendar?.cents)})`);
  }
  const ex = X.loc.find((l) => l.n === 2)?.cotacaoGravada;
  C.confere('1. Total do contrato = soma das linhas da composição do preço', `${ok1} de ${X.loc.filter((l) => l.total != null).length} locações: diárias + acréscimo de calendário + pacote de km − desconto progressivo + proteção + taxas = total aprovado${ex ? `. Ex. locação 2: ${reais(ex.rental.baseCents)} + ${reais(ex.rental.calendar.cents)} (sáb. e dom. a 15%) + ${reais(ex.km.cents)} − ${reais(ex.discount.cents)} + ${reais(ex.protection.cents)} + ${reais(ex.feesCents)} = ${reais(ex.totalCents)}` : ''}`, !ruins1.length, ruins1.join('; '));
  // acréscimo de calendário: 15% fim de semana, 25% feriado, 50% Natal (o maior do dia)
  const pct = (n, i) => X.loc.find((l) => l.n === n)?.cotacaoGravada?.rental?.calendar?.dayPctBp?.[i];
  C.confere('1b. Acréscimo de calendário por dia (15% fim de semana · 25% feriado · 50% Natal; vale o maior)', `loc. 2 (sex-sáb-dom) ${JSON.stringify(X.loc.find((l) => l.n === 2)?.cotacaoGravada?.rental?.calendar?.dayPctBp)} · loc. 3 (07, 08 feriado, 09) ${JSON.stringify(X.loc.find((l) => l.n === 3)?.cotacaoGravada?.rental?.calendar?.dayPctBp)} · loc. 16 (sáb. 19, 20 e 21 Natal) ${JSON.stringify(X.loc.find((l) => l.n === 16)?.cotacaoGravada?.rental?.calendar?.dayPctBp)} (em centésimos de %)`,
    pct(2, 0) === 0 && pct(2, 1) === 1500 && pct(2, 2) === 1500 && pct(3, 1) === 2500 && pct(16, 0) === 1500 && pct(16, 1) === 5000 && pct(16, 2) === 5000);
  const L11 = X.loc.find((l) => l.n === 11);
  if (L11?.cotacaoGravada) C.confere('1c. Tarifa Acordo aplicada (diária combinada R$ 414,00 no lugar da tabela)', `diária da cotação ${reais(L11.cotacaoGravada.rental.dailyCents)}; total ${reais(L11.total)}`, L11.cotacaoGravada.rental.dailyCents === 41400);

  // ------------------------------------------------------------------ 2. fatura = fechamento da locação
  const ruins2 = []; let ok2 = 0;
  for (const L of fechadas.filter((l) => l.fatura)) {
    const prorr = L.prorr?.amount_cents ?? L.prorr?.extension?.amount_cents ?? 0;
    const troca = L.troca?.agreed_cents ?? L.troca?.change?.agreed_cents ?? 0;
    const esperado = L.total + prorr + troca + L.fech.net_cents;
    L.esperadoFatura = esperado;
    const itens = soma(L.fatura.items || [], (i) => i.total_cents) - (L.fatura.discount_cents || 0); // créditos do fechamento entram como desconto da fatura
    if (esperado === L.fatura.total_cents && (!(L.fatura.items || []).length || itens === L.fatura.total_cents)) ok2++;
    else ruins2.push(`loc. ${L.n}: contrato ${reais(L.total)} + prorrogação ${reais(prorr)} + troca ${reais(troca)} + fechamento ${reais(L.fech.net_cents)} = ${reais(esperado)} × fatura ${reais(L.fatura.total_cents)} (itens ${reais(itens)})`);
  }
  const L4 = X.loc.find((l) => l.n === 4);
  C.confere('2. Fatura de encerramento = contrato + prorrogação + troca + fechamento', `${ok2} de ${fechadas.filter((l) => l.fatura).length} faturas do RAC${L4?.fatura ? `. Ex. loc. 4: ${reais(L4.total)} + fechamento ${reais(L4.fech.net_cents)} (combustível R$ 80,00 + lavagem R$ 60,00 + taxa adm. 20% R$ 28,00) = ${reais(L4.fatura.total_cents)}` : ''}`, !ruins2.length, ruins2.join('; '));
  for (const M of X.fleet || []) {
    const esperado = M.mensal * M.carros.length + soma(M.kmDoMes, (k) => Math.max(0, k - M.franquia) * M.kmExcedente);
    C.igual(`2b. Fleet ${M.nome}: fatura mensal = mensalidades + km excedente`, `${M.carros.length} × ${reais(M.mensal)} + km excedente (${M.kmDoMes.map((k) => Math.max(0, k - M.franquia)).join(' + ')} km × ${reais(M.kmExcedente)}) =`, esperado, 'fatura', soma(M.faturas || [], (f) => f.total_cents));
  }

  // ------------------------------------------------------------------ 3. a receber + recebido = faturado
  const fat = E.um("SELECT COUNT(*) n, COALESCE(SUM(total_cents),0) t FROM invoices WHERE status NOT IN ('cancelada','substituida')");
  const fatTodas = E.ler('SELECT status, COUNT(*) n, COALESCE(SUM(total_cents),0) t FROM invoices GROUP BY status');
  const finFat = E.ler("SELECT status, COUNT(*) n, COALESCE(SUM(amount_cents),0) a, COALESCE(SUM(paid_cents),0) p, COALESCE(SUM(received_cents),0) r FROM fin_entries WHERE audience='cliente' AND source='faturamento' GROUP BY status");
  const st = (s) => finFat.find((x) => x.status === s) || { a: 0, p: 0, r: 0, n: 0 };
  X.num = { faturado: fat.t, aberto: st('aberto').a, pago: st('pago').a, pagoComJuros: st('pago').p, parcial: st('aberto').r };
  C.confere('3. A receber + recebido = faturado', `a receber ${reais(st('aberto').a)} (${st('aberto').n} cobranças) + recebido ${reais(st('pago').a)} (${st('pago').n}) = ${reais(st('aberto').a + st('pago').a)}; faturado ${reais(fat.t)} (${fat.n} faturas ativas; ${fatTodas.filter((x) => ['cancelada', 'substituida'].includes(x.status)).map((x) => `${x.n} ${x.status}`).join(', ') || 'nenhuma cancelada'})`, st('aberto').a + st('pago').a === fat.t,
    `no caixa entrou ${reais(st('pago').p)} = recebido + juros de R$ 15,00 da locação 17`);
  const porCli = E.ler(`SELECT i.customer_doc doc, SUM(i.total_cents) fat, (SELECT COALESCE(SUM(f.amount_cents),0) FROM fin_entries f WHERE f.audience='cliente' AND f.source='faturamento' AND f.status!='cancelado' AND f.doc = i.customer_doc) fin
    FROM invoices i WHERE i.status NOT IN ('cancelada','substituida') GROUP BY i.customer_doc`);
  C.confere('3b. O mesmo, cliente a cliente', `${porCli.filter((c) => c.fat === c.fin).length} de ${porCli.length} clientes com faturado = cobranças ativas no Financeiro`, porCli.every((c) => c.fat === c.fin), porCli.filter((c) => c.fat !== c.fin).map((c) => `${c.doc}: ${reais(c.fat)} × ${reais(c.fin)}`).join('; '));
  // centavos: parcelas somam o total
  const parc = E.ler('SELECT i.id, i.total_cents t, (SELECT COALESCE(SUM(amount_cents),0) FROM invoice_installments p WHERE p.invoice_id = i.id) p, (SELECT COUNT(*) FROM invoice_installments p WHERE p.invoice_id = i.id) n FROM invoices i');
  C.confere('3c. Centavos: parcelas da fatura somam o total', `${parc.filter((x) => x.n > 0).length} faturas com parcelas gravadas; todas com soma das parcelas = total`, parc.filter((x) => x.n > 0).every((x) => x.p === x.t), parc.filter((x) => x.n > 0 && x.p !== x.t).map((x) => `fatura ${x.id}: ${reais(x.p)} × ${reais(x.t)}`).join('; '));
  const itensFat = E.ler('SELECT i.id, i.total_cents t, i.subtotal_cents s, i.discount_cents d, (SELECT COALESCE(SUM(total_cents),0) FROM invoice_items x WHERE x.invoice_id = i.id) - i.discount_cents it FROM invoices i');
  C.confere('3d. Centavos: itens da fatura somam o total', `${itensFat.length} faturas: soma dos itens − desconto/créditos = total`, itensFat.every((x) => x.it === x.t), itensFat.filter((x) => x.it !== x.t).map((x) => `fatura ${x.id}: itens ${reais(x.it)} × total ${reais(x.t)}`).join('; '));

  // ------------------------------------------------------------------ contabilidade: gerar e lançar o mês
  T.gerar = (await adm.tenta('POST', '/api/contabil/gerar', { from: P, to: U })).body;
  const rasc = ((await adm.get('/api/contabil/lancamentos?status=rascunho&limit=5000')).list || []).map((x) => x.id);
  T.lancar = (await adm.tenta('POST', '/api/contabil/lancamentos/lancar-lote', { ids: rasc })).body;
  for (const [k, u] of Object.entries({ dre: `/api/contabil/dre?${q}`, balancete: `/api/contabil/balancete?${q}`, rent: `/api/frota/rentabilidade?${q}`, bi: `/api/bi/indicadores?${q}`, diretoria: `/api/diretoria/painel?${q}`, integridade: '/api/integridade', caixa: '/api/caixa/contas' })) T[k] = (await adm.tenta('GET', u)).body;
  const bi = Object.fromEntries((T.bi.items || []).map((x) => [x.key, x.atual]));
  const dir = T.diretoria.blocos || {};

  // ------------------------------------------------------------------ 4. receita: BI = rentabilidade = contabilidade
  const rentRec = T.rent.totals?.revenue_cents;
  C.igual('4. Receita da frota no BI = receita da rentabilidade por carro', 'BI (Receita da frota)', bi.receita_frota, 'rentabilidade (soma dos carros)', rentRec);
  C.igual('4b. Painel da Diretoria (frota) = rentabilidade', 'Diretoria', dir.frota?.atual?.receita_cents, 'rentabilidade', rentRec);
  C.igual('4c. Faturado no BI = faturado na Diretoria = faturas ativas emitidas no mês', 'BI', bi.faturado, 'faturas', fat.t, `Diretoria ${reais(dir.faturamento?.atual?.faturado_cents)}`);
  // ponte entre faturado (emissão) e receita por carro (cobranças com placa, pelo vencimento)
  const semPlaca = E.um(`SELECT COUNT(*) n, COALESCE(SUM(amount_cents),0) a FROM fin_entries WHERE audience='cliente' AND status!='cancelado' AND source='faturamento' AND plate IS NULL`);
  const foraMes = E.um(`SELECT COUNT(*) n, COALESCE(SUM(amount_cents),0) a FROM fin_entries WHERE audience='cliente' AND status!='cancelado' AND source='faturamento' AND plate IS NOT NULL AND due_date NOT BETWEEN ? AND ?`, P, U);
  const outras = E.um(`SELECT COUNT(*) n, COALESCE(SUM(amount_cents),0) a FROM fin_entries WHERE audience='cliente' AND status!='cancelado' AND source!='faturamento' AND plate IS NOT NULL AND COALESCE(due_date,'') BETWEEN ? AND ?`, P, U);
  X.num.ponte = { semPlaca, foraMes, outras };
  C.confere('4d. Ponte: faturado (emissão) → receita por carro (vencimento, com placa)', `faturado ${reais(fat.t)} − faturas sem placa ${reais(semPlaca.a)} (${semPlaca.n}: as mensais do Fleet) − com vencimento fora de dezembro ${reais(foraMes.a)} (${foraMes.n}) + outras cobranças com placa ${reais(outras.a)} (${outras.n}) = ${reais(fat.t - semPlaca.a - foraMes.a + outras.a)}; rentabilidade ${reais(rentRec)}`, fat.t - semPlaca.a - foraMes.a + outras.a === rentRec,
    'diferença explicada, mas é regra a decidir: a receita do Fleet (fatura mensal sem placa) não entra na rentabilidade por carro, e o critério é o VENCIMENTO, não a emissão nem o período de uso');
  const dreRec = T.dre.receitas_cents;
  X.num.dre = { receitas: dreRec, custos: T.dre.custos_cents, despesas: T.dre.despesas_cents, resultado: T.dre.resultado_cents, contas: (T.dre.groups || []).flatMap((g) => (g.contas || []).map((c) => `${g.key} ${c.code} ${c.name}: ${reais(c.total_cents ?? c.saldo_cents ?? c.value_cents)}`)) };
  const sinistro = E.um("SELECT COALESCE(SUM(amount_cents),0) a FROM fin_entries WHERE audience='cliente' AND source='sinistro' AND status!='cancelado'").a;
  const juros = st('pago').p - st('pago').a;
  C.confere('4e. Receita da Contabilidade (DRE, competência = emissão) = faturado + franquia do sinistro + juros recebidos', `faturado ${reais(fat.t)} + franquia de sinistro lançada direto no Financeiro ${reais(sinistro)} + juros da baixa da loc. 17 ${reais(juros)} = ${reais(fat.t + sinistro + juros)}; DRE receitas ${reais(dreRec)} (${(T.dre.groups || []).find((g) => g.key === 'receita')?.contas?.map((c) => `${c.code} ${c.name} ${reais(c.total_cents ?? c.saldo_cents ?? c.cents ?? c.valor_cents)}`).join(' · ')})`, dreRec === fat.t + sinistro + juros,
    'a DRE reconhece na EMISSÃO da fatura tudo o que foi faturado — inclusive o repasse de multa (com a taxa) e a mensalidade do Fleet; a rentabilidade por carro usa o VENCIMENTO e só o que tem placa (ver 4d)');
  C.confere('4f. Balancete: débitos = créditos', `débitos ${reais(T.balancete.totals?.debitos_cents)} = créditos ${reais(T.balancete.totals?.creditos_cents)}`, T.balancete.totals?.ok === true && T.balancete.totals?.debitos_cents === T.balancete.totals?.creditos_cents && T.balancete.totals?.debitos_cents > 0);
  const clientes = (T.balancete.rows || []).find((r) => r.code === '1.1.2.01');
  const aReceberTotal = E.um("SELECT COALESCE(SUM(amount_cents - COALESCE(received_cents,0)),0) a FROM fin_entries WHERE audience='cliente' AND status='aberto' AND source='faturamento'").a;
  if (clientes) C.igual('4g. Conta "Clientes" do balancete = a receber no Financeiro', 'balancete 1.1.2.01', clientes.saldo_atual_cents ?? clientes.saldo_cents, `a receber das faturas ${reais(aReceberTotal)} + franquia do sinistro ${reais(sinistro)} =`, aReceberTotal + sinistro);
  C.confere('4h. Adiantamento de reserva paga online', `adiantamentos no mês ${reais(T.rent.totals?.adiantamento_clientes_cents)} (${T.rent.totals?.adiantamento_clientes_n} reservas)`, true, 'não simulado: o pagamento online (gateway) fica desligado no ensaio — a regra "reserva paga online fica como adiantamento até a retirada" não foi exercitada');

  // ------------------------------------------------------------------ 5. km e combustível do fechamento = vistoria
  const ruins5 = []; let ok5 = 0;
  for (const L of fechadas) {
    const usos = E.ler("SELECT u.id, u.km_out, u.km_in, (SELECT km FROM fleet_inspections i WHERE i.use_id = u.id AND i.kind = 'devolucao' ORDER BY id DESC LIMIT 1) km_vist, (SELECT fuel FROM fleet_inspections i WHERE i.use_id = u.id AND i.kind = 'devolucao' ORDER BY id DESC LIMIT 1) fuel FROM fleet_uses u WHERE u.reservation_id = ? AND u.kind != 'reserva' ORDER BY u.id", L.resv);
    const km = soma(usos, (u) => u.km_in - u.km_out);
    const comb = (L.fech.lines || []).find((l) => l.key === 'combustivel')?.amount_cents || 0;
    const fuel = usos.at(-1)?.fuel;
    const fecha = km === L.fech.km_driven && km === L.kmRodado && usos.every((u) => u.km_vist === u.km_in) && comb === (8 - fuel) * 4000 && fuel === L.fuelIn;
    if (fecha) ok5++; else ruins5.push(`loc. ${L.n}: km dos usos ${km} × fechamento ${L.fech.km_driven} × roteiro ${L.kmRodado}; combustível ${fuel}/8 → ${reais(comb)}`);
  }
  C.confere('5. Km e combustível do fechamento = vistoria de devolução', `${ok5} de ${fechadas.length} fechamentos: km rodado = km da vistoria de volta − km de saída (somando os dois carros nas trocas); combustível cobrado = oitavos que faltaram × R$ 40,00. Ex. loc. 4: voltou com 6/8 → 2 × R$ 40,00 = R$ 80,00`, !ruins5.length, ruins5.join('; '));
  const L2 = X.loc.find((l) => l.n === 2); const kmx = L2?.fech?.lines?.find((l) => l.key === 'km_excedente');
  if (kmx) C.igual('5b. Km excedente = (rodado − franquia) × preço do km', `loc. 2: (${L2.fech.km_driven} − ${L2.fech.franchise_km}) km × ${reais(L2.cotacaoGravada.km.extraKmCents)} =`, (L2.fech.km_driven - L2.fech.franchise_km) * L2.cotacaoGravada.km.extraKmCents, 'cobrado', kmx.amount_cents);
  const L18 = X.loc.find((l) => l.n === 18);
  if (L18?.fech) C.confere('5c. Franquia de km proporcional aos dias cobrados (atraso de 1 diária)', `loc. 18: contratou ${L18.fech.days_contracted} diárias (franquia 900 km), cobrou ${L18.fech.days_charged} → franquia ${L18.fech.franchise_km} km; rodou ${L18.fech.km_driven} → excedente ${L18.fech.km_driven - L18.fech.franchise_km} km`, L18.fech.franchise_km === 300 * L18.fech.days_charged);

  // ------------------------------------------------------------------ 6. ocupação / dias locados do BI = contratos
  const diasDe = (de, ate) => { const s = new Set(); for (let t = ts(de < P ? P : de, '12:00'); diaDe(t) <= (ate > U ? U : ate); t += DIA) s.add(diaDe(t)); return s; };
  const porCarro = {};
  for (const L of X.loc) for (const u of L.usos || []) { const s = porCarro[u.veic.plate] ||= new Set(); for (const d of diasDe(u.de, u.ate || U)) s.add(d); }
  for (const M of X.fleet || []) for (const c of M.carros) porCarro[c.plate] = diasDe(P, U);
  const diasRoteiro = soma(Object.values(porCarro), (s) => s.size);
  const diasTela = soma(T.rent.list || [], (v) => v.rented_days);
  const diarias = soma(fechadas, (L) => L.fech.days_charged) + soma(X.loc.filter((l) => l.aberta), () => 4);
  C.confere('6. Dias locados do BI/rentabilidade = contratos (roteiro)', `roteiro: ${diasRoteiro} carro-dias (RAC ${diasRoteiro - 31 * soma(X.fleet || [], (m) => m.carros.length)} + Fleet ${31 * soma(X.fleet || [], (m) => m.carros.length)}); rentabilidade ${diasTela}; Diretoria ${dir.frota?.atual?.dias_locados}; ocupação BI ${(bi.ocupacao * 100).toFixed(2)}% = ${diasTela} ÷ (12 carros × 31 dias = 372)`,
    diasRoteiro === diasTela && diasTela === dir.frota?.atual?.dias_locados && Math.abs(bi.ocupacao - diasTela / 372) < 1e-9,
    `o dia da retirada e o da devolução contam como locados (dia de calendário com o carro na rua): o RAC cobrou ${diarias} diárias em dezembro e ocupou ${diasRoteiro - 31 * soma(X.fleet || [], (m) => m.carros.length)} carro-dias`);
  const ruins6 = (T.rent.list || []).filter((v) => (porCarro[v.plate]?.size || 0) !== v.rented_days).map((v) => `${v.plate}: roteiro ${porCarro[v.plate]?.size || 0} × tela ${v.rented_days}`);
  C.confere('6b. O mesmo, carro a carro', `${(T.rent.list || []).length - ruins6.length} de ${(T.rent.list || []).length} carros com os dias locados do roteiro`, !ruins6.length, ruins6.join('; '));
  const kmRoteiro = soma(X.loc, (L) => soma((L.usos || []).filter((u) => u.kmVolta != null), (u) => u.kmVolta - u.kmSaida));
  C.confere('6c. Km rodado na rentabilidade = km das devoluções', `roteiro (RAC devolvido) ${kmRoteiro} km; rentabilidade ${T.rent.totals?.km} km`, kmRoteiro === T.rent.totals?.km, 'os carros do Fleet (contrato aberto, medição pelo hodômetro informado) aparecem com 0 km na rentabilidade: a medição do Fleet não atualiza o km do carro');

  // ------------------------------------------------------------------ 7. um carro nunca em dois contratos
  const sobre = E.ler(`SELECT a.vehicle_id v, a.id a, b.id b FROM fleet_uses a JOIN fleet_uses b ON a.vehicle_id = b.vehicle_id AND a.id < b.id AND a.kind != 'reserva' AND b.kind != 'reserva'
    AND b.start_date < COALESCE(a.returned_at, '9999-12-31') AND a.start_date < COALESCE(b.returned_at, '9999-12-31')`);
  const nUsos = E.um("SELECT COUNT(*) n FROM fleet_uses WHERE kind != 'reserva'").n;
  C.confere('7. Um carro nunca em dois contratos no mesmo período', `${nUsos} saídas de carro no mês; ${sobre.length} sobreposições (a mesma placa com dois usos no mesmo dia, fora o dia da troca)`, sobre.length === 0, JSON.stringify(sobre).slice(0, 200));
  const c1 = X.carro.c1; const p23 = X.loc.find((l) => l.n === 23);
  T.duploFleet = await E.de('carla.frota').tenta('POST', `/api/frota/veiculos/${c1.id}/saida`, { kind: 'locacao', km_out: c1.km, start_date: U, customer_name: 'Teste de dupla saída' });
  T.duploRac = p23 ? await E.de('carla.frota').tenta('POST', `/api/frota/veiculos/${p23.veic.id}/saida`, { kind: 'locacao', km_out: p23.veic.km, start_date: U, customer_name: 'Teste de dupla saída' }) : { status: 0 };
  C.confere('7b. A Frota recusa segunda saída de um carro que está na rua', `carro do Fleet (${c1.plate}): ${T.duploFleet.status} ${T.duploFleet.body?.code || ''}; carro do RAC ainda com o cliente (${p23?.veic.plate}): ${T.duploRac.status} ${T.duploRac.body?.code || ''}`, T.duploFleet.status >= 400 && T.duploRac.status >= 400);

  // ------------------------------------------------------------------ 8. estoque = entradas − saídas
  const saldos = E.ler('SELECT i.code, i.description, (SELECT COALESCE(SUM(b.qty_milli),0) FROM stock_balances b WHERE b.item_id = i.id) saldo FROM stock_items i ORDER BY i.id');
  const esperados = Object.values(X.estoque?.itens || {});
  const ruins8 = esperados.filter((e) => (saldos.find((s) => s.description === e.description)?.saldo ?? -1) !== (e.entradas - e.saidas) * 1000);
  C.confere('8. Estoque de peças = entradas − saídas', esperados.map((e) => `${e.description}: ${e.entradas} − ${e.saidas} = ${e.entradas - e.saidas} (saldo ${(saldos.find((s) => s.description === e.description)?.saldo ?? 0) / 1000})`).join(' · '), esperados.length > 0 && !ruins8.length);
  const K = (X.compras || [])[0];
  if (K) C.igual('8b. Compra: pedido = recebimento = conta a pagar', `10 × R$ 52,00 + 40 × R$ 43,50 + 4 × R$ 175,00 =`, K.total, 'conta a pagar ao fornecedor', soma(K.contas || [], (c) => c.amount_cents), `pedido ${reais(K.pedido?.total_cents)}`);
  const custoPecas = T.rent.list?.find((v) => v.plate === X.carro.p5.plate)?.stock_parts_cents;
  C.igual('8c. Peças baixadas na OS = custo de peças do carro na rentabilidade', '1 filtro R$ 52,00 + 4 L óleo R$ 174,00 + 1 jogo de pastilhas R$ 175,00 =', 5200 + 4 * 4350 + 17500, `rentabilidade (${X.carro.p5.plate})`, custoPecas);
  for (const O of X.os || []) C.igual(`8d. OS ${O.nome}: orçamento aprovado = custo final = conta a pagar`, 'orçamento', O.orcado, 'conta a pagar', O.ficha?.fin_entry?.amount_cents ?? E.um('SELECT amount_cents a FROM fin_entries WHERE id = ?', O.ficha?.fin_entry_id || 0)?.a, O.reprovada ? '1ª versão do orçamento (R$ 2.050,00) devolvida; vale a 2ª (R$ 1.850,00)' : '');
  const abast = soma(X.abastecimentos || [], (a) => a.cents);
  C.igual('8e. Abastecimentos lançados = combustível na rentabilidade', 'R$ 291,00 + R$ 195,20 + R$ 335,50 =', abast, 'rentabilidade', T.rent.totals?.fuel_cents);

  // ------------------------------------------------------------------ 9. multa repassada no financeiro do cliente certo
  for (const m of (X.multas || []).filter((x) => x.esperado)) {
    const fe = m.fatura ? E.um("SELECT doc, name, amount_cents a, status FROM fin_entries WHERE source_ref LIKE ? AND status != 'cancelado'", `fatura:${m.fatura.id}%`) : null;
    C.confere(`9. Multa ${m.ficha.ait} (${m.origem}) repassada ao cliente certo`, `quem estava com o carro: ${m.ficha.customer_name}; fatura para ${m.fatura?.customer_name}; cobrança no Financeiro em nome de ${fe?.name}: ${reais(m.valor)} + taxa adm. 20% ${reais(Math.round(m.valor * 0.2))} = ${reais(fe?.a)}`,
      m.ficha.doc === m.esperado.doc && m.fatura?.customer_doc === m.esperado.doc && fe?.doc === m.esperado.doc && fe?.a === m.valor + Math.round(m.valor * 0.2));
  }
  const m3 = (X.multas || [])[2];
  if (m3) C.confere('9b. Multa com o carro no pátio não vai para cliente nenhum', `multa ${m3.ficha.ait} (infração em 30/11, carro parado): cliente = ${m3.ficha.customer_name || 'nenhum'}`, !m3.ficha.customer_name && !m3.ficha.doc);

  // ------------------------------------------------------------------ 10. por unidade = total da empresa
  const porUn = {};
  for (const [k, id] of Object.entries(X.un)) porUn[k] = Object.fromEntries((((await adm.tenta('GET', `/api/bi/indicadores?${q}&unit_id=${id}`)).body.items) || []).map((x) => [x.key, x.atual]));
  X.num.porUnidade = porUn;
  // pedido com entrega no endereço e sem "unidade responsável" não é de unidade nenhuma (loc. 25): fica fora dos dois filtros
  const semUn = { pedidos: E.um('SELECT COUNT(*) n FROM reservation_requests WHERE COALESCE(unit_id, pickup_unit_id) IS NULL').n, contratos: E.um("SELECT COUNT(*) n FROM contracts k JOIN reservation_requests r ON r.id = k.reservation_id WHERE COALESCE(k.unit_id, r.unit_id, r.pickup_unit_id) IS NULL").n };
  for (const [key, rot] of [['receita_frota', 'Receita da frota'], ['faturado', 'Faturado'], ['recebido', 'Recebido'], ['pedidos', 'Pedidos'], ['contratos', 'Contratos']]) {
    const s = soma(Object.values(porUn), (u) => u[key]); const money = !['pedidos', 'contratos'].includes(key); const f = money ? reais : (v) => String(v);
    const fora = semUn[key] || 0;
    C.confere(`10. ${rot}: matriz + filial = empresa (BI)`, `${Object.entries(porUn).map(([k, u]) => `${k} ${f(u[key])}`).join(' + ')}${fora ? ` + ${fora} sem unidade` : ''} = ${f(s + fora)}; empresa ${f(bi[key])}`, s + fora === bi[key],
      fora ? `${fora} ${rot.toLowerCase().slice(0, -1)} com entrega no endereço ficou SEM unidade (ninguém informou a "unidade responsável"): não aparece em nenhuma unidade — regra a decidir` : '');
  }

  // ------------------------------------------------------------------ 11. exportações = tela
  const ruins11 = []; const feitos = [];
  const csvBi = linhasCsv((await adm.cru(`/api/bi/indicadores.csv?${q}`)).texto);
  for (const x of (T.bi.items || []).filter((i) => i.type === 'money')) { const l = csvBi.find((r) => r[1] === x.label); const v = l ? centavos(l[2]) : null; if (v !== x.atual) ruins11.push(`BI.csv ${x.label}: ${l?.[2]} × tela ${reais(x.atual)}`); }
  feitos.push(`BI indicadores.csv (${(T.bi.items || []).filter((i) => i.type === 'money').length} valores em R$)`);
  const xl = await adm.cru(`/api/bi/indicadores.xlsx?${q}`); const xlTxt = xl.bytes ? textoXlsx(Buffer.from(xl.bytes)) : '';
  for (const k of ['faturado', 'receita_frota', 'recebido']) if (!xlTxt.includes(`>${(bi[k] / 100)}<`) && !xlTxt.includes(`>${(bi[k] / 100).toFixed(2)}<`)) ruins11.push(`BI.xlsx sem o valor de ${k} (${bi[k] / 100})`);
  feitos.push('BI indicadores.xlsx (faturado, receita, recebido)');
  const csvFat = linhasCsv((await adm.cru(`/api/faturamento/exportar.csv?${q}&issue_from=${P}&issue_to=${U}`)).texto);
  const iT = csvFat[0]?.indexOf('Total'); const iS = csvFat[0]?.indexOf('Situação');
  const somaCsv = soma(csvFat.slice(1).filter((r) => !/cancel|substitu/i.test(r[iS])), (r) => centavos(r[iT]));
  if (somaCsv !== fat.t) ruins11.push(`Faturamento.csv: total das faturas ativas ${reais(somaCsv)} × tela ${reais(fat.t)}`);
  feitos.push(`Faturamento exportar.csv (${csvFat.length - 1} linhas)`);
  const csvDre = linhasCsv((await adm.cru(`/api/contabil/relatorios/dre.csv?${q}`)).texto);
  if (!csvDre.some((r) => r.some((c) => centavos(c) === T.dre.resultado_cents))) ruins11.push(`DRE.csv sem o resultado ${reais(T.dre.resultado_cents)}`);
  if (!csvDre.some((r) => r.some((c) => centavos(c) === T.dre.receitas_cents))) ruins11.push(`DRE.csv sem as receitas ${reais(T.dre.receitas_cents)}`);
  const xd = await adm.cru(`/api/contabil/relatorios/dre.xlsx?${q}`); if (!(xd.bytes && textoXlsx(Buffer.from(xd.bytes)).includes(`>${T.dre.resultado_cents / 100}<`))) ruins11.push('DRE.xlsx sem o resultado');
  feitos.push('DRE .csv e .xlsx (receitas e resultado)');
  const csvDir = linhasCsv((await adm.cru(`/api/diretoria/exportar.csv?${q}`)).texto);
  if (!csvDir.some((r) => r.some((c) => centavos(c) === dir.faturamento?.atual?.faturado_cents))) ruins11.push(`Diretoria.csv sem o faturado ${reais(dir.faturamento?.atual?.faturado_cents)}`);
  feitos.push('Painel da Diretoria .csv (faturado)');
  const umaFatura = fechadas.find((l) => l.n === 4)?.fatura;
  if (umaFatura) { const pdf = await diego.cru(`/api/faturamento/faturas/${umaFatura.id}/pdf`); T.pdfFatura = { status: pdf.status, tipo: pdf.tipo, ok: !!pdf.bytes && Buffer.from(pdf.bytes).slice(0, 4).toString() === '%PDF' }; feitos.push(`PDF da fatura ${umaFatura.number}: ${T.pdfFatura.ok ? 'gerado' : `não conferido (${pdf.status})`}`); }
  C.confere('11. Exportações (CSV/Excel) mostram os mesmos números da tela', feitos.join(' · '), !ruins11.length, ruins11.join('; ') || 'o PDF só foi conferido quanto a ser gerado: o texto do PDF não é lido pelo roteiro');

  // ------------------------------------------------------------------ 12. cancelar/substituir fatura: nada some nem duplica
  const L24 = X.loc.find((l) => l.n === 24); const L25 = X.loc.find((l) => l.n === 25);
  for (const [L, verbo, antiga] of [[L24, 'cancelada e emitida de novo', L24?.faturaCancelada], [L25, 'substituída', L25?.faturaOriginal]]) {
    if (!L?.fatura || !antiga) { C.confere(`12. Fatura ${verbo} (loc. ${L?.n})`, 'não chegou a acontecer no roteiro', false); continue; }
    const fats = E.ler("SELECT i.id, i.number, i.status, i.total_cents t, (SELECT status FROM fin_entries f WHERE f.id = i.fin_entry_id) fin FROM invoices i WHERE i.reservation_id = ? ORDER BY i.id", L.resv);
    const ativas = fats.filter((f) => !['cancelada', 'substituida'].includes(f.status));
    const abertas = E.ler("SELECT id, status, amount_cents a FROM fin_entries WHERE audience = 'cliente' AND doc = ? AND status != 'cancelado'", L.cliente.doc);
    C.confere(`12. Fatura ${verbo} (loc. ${L.n}): nada some nem duplica`, `faturas da locação: ${fats.map((f) => `nº ${f.number} ${f.status} ${reais(f.t)} (cobrança ${f.fin})`).join(' → ')}; cobranças ativas do cliente: ${abertas.map((a) => reais(a.a)).join(', ')}`,
      ativas.length === 1 && ativas[0].t === L.esperadoFatura && fats.filter((f) => f !== ativas[0]).every((f) => f.fin === 'cancelado') && soma(abertas.filter((a) => a.a === L.esperadoFatura), () => 1) === 1);
  }
  const L21 = X.loc.find((l) => l.n === 21);
  if (L21?.fatura) { const fe = E.um('SELECT f.status, f.amount_cents a, f.paid_cents p, f.received_cents r FROM fin_entries f JOIN invoices i ON i.fin_entry_id = f.id WHERE i.id = ?', L21.fatura.id);
    C.confere('12b. Recibo parcial + baixa do saldo = total da fatura', `loc. 21: recibo parcial ${reais(Math.floor(L21.fatura.total_cents / 2))} + baixa ${reais(L21.fatura.total_cents - Math.floor(L21.fatura.total_cents / 2))} = ${reais(L21.fatura.total_cents)}; cobrança ${fe.status}, recebido ${reais(fe.p)}`, fe.status === 'pago' && fe.p === L21.fatura.total_cents && L21.baixaAbaixoDoSaldo >= 400); }
  // conciliação do caixa
  const contas = T.caixa.list || []; const banco = contas.find((c) => c.id === X.conta);
  const recebidoFin = st('pago').p; const pagoForn = E.um("SELECT COALESCE(SUM(paid_cents),0) p FROM fin_entries WHERE audience='fornecedor' AND status='pago'").p;
  const semConta = Math.floor((L21?.fatura?.total_cents || 0) / 2);
  C.confere('12c. Conciliação do caixa: saldo da conta = saldo inicial + recebimentos − pagamentos', `R$ 50.000,00 + recebido ${reais(recebidoFin)} − recibo parcial sem conta ${reais(semConta)} − pago a fornecedor ${reais(pagoForn)} = ${reais(5000000 + recebidoFin - semConta - pagoForn)}; saldo da conta ${reais(banco?.balance_cents)}`, banco?.balance_cents === 5000000 + recebidoFin - semConta - pagoForn,
    `o recibo parcial (${reais(semConta)}) é registrado no Faturamento sem escolher conta: o dinheiro consta como recebido, mas não entra em conta nenhuma do Caixa`);
  const L10 = X.loc.find((l) => l.n === 10);
  if (L10?.caucao) C.confere('12d. Caução em dinheiro', `R$ 1.000,00 registrada na saída (${L10.caucao.status || 'retida'}) e devolvida na devolução (${L10.caucaoFim?.status || L10.caucaoFim?.deposit?.status || L10.caucaoFim?.caucao?.status || 'ver auditoria caucao.devolvida'}); movimentos no Caixa: ${E.um("SELECT COUNT(*) n FROM fin_entries WHERE description LIKE '%cau%'").n}`, /devolv|liberad/i.test(JSON.stringify(L10.caucaoFim || {}).slice(0, 2000)),
    'a caução manual é só registro: os R$ 1.000,00 em dinheiro não entram nem saem do Caixa do sistema (o caixa físico da loja fica diferente do sistema enquanto a caução está retida)');

  // ------------------------------------------------------------------ 13. integridade e auditoria
  const probs = (T.integridade.itens || []).filter((i) => i.total > 0);
  // 231 (P-230a): o aviso "multa cobrada do cliente sem a conta a pagar ao órgão" (criado na frente 211) está CERTO neste
  // cenário e passa a ser esperado, com o número exato: em dezembro as multas 1 e 2 são faturadas ao cliente (repasse) e
  // nenhuma tem a conta a pagar ao órgão CONFIRMADA — a da multa 1 fica em rascunho porque a confirmação exige o CNPJ do
  // órgão (a tentativa sem CNPJ é recusada), a da multa 2 nem foi gerada. Em janeiro (2ª parte, RO-4) as duas são
  // confirmadas e o aviso tem de zerar (RO-4c).
  const multasSemConta = (X.multas || []).filter((m) => m.lote?.emitted?.[0]?.invoice_id && m.contaPagarConfirmada?.body?.status !== 'confirmada').length;
  const esperado13 = (i) => i.key === 'contrato_ativo_reserva_encerrada' || (i.key === 'multa_repassada_sem_conta_pagar' && i.total === multasSemConta);
  const avisoMulta = (T.integridade.itens || []).find((i) => i.key === 'multa_repassada_sem_conta_pagar');
  C.confere('13. Conferência de integridade do sistema no fim do mês', probs.length ? probs.map((i) => `${i.label}: ${i.total}`).join(' · ') : 'nenhum problema', probs.every(esperado13) && (avisoMulta?.total || 0) === multasSemConta,
    probs.length ? `contratos que ficaram ATIVOS de pedidos vencidos (no-show da loc. 13 e reserva antecipada da loc. 26): o sistema não cancela o contrato sozinho quando a aprovação vence — a tela pede o cancelamento manual; multas: ${multasSemConta} cobrada(s) do cliente em dezembro ainda sem a conta a pagar ao órgão confirmada (o rascunho espera o CNPJ do órgão) — o aviso é o esperado e zera em janeiro (RO-4c)` : '');
  const aud = E.ler("SELECT a.action, COALESCE(u.username, a.actor_type) quem, COUNT(*) n FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id AND a.actor_type = 'user' GROUP BY 1, 2");
  const quem = (acao) => aud.filter((x) => x.action === acao).map((x) => `${x.quem}×${x.n}`).join(', ');
  const so = (acao, ...nomes) => { const l = aud.filter((x) => x.action === acao); return l.length > 0 && l.every((x) => nomes.includes(x.quem)); };
  X.num.auditoria = Object.fromEntries([...new Set(aud.map((x) => x.action))].sort().map((a) => [a, quem(a)]));
  const esperadoAud = [['faturamento.inadimplente_desbloqueado', ['admin']], ['faturamento.fatura_cancelada', ['diego.financeiro', 'admin']], ['faturamento.fatura_substituida', ['admin']], ['contrato.emitido', ['bruno.gerente']], ['caucao.devolvida', ['diego.financeiro']], ['caucao.manual', ['carla.frota']], ['caixa.baixa_com_conta', ['diego.financeiro']], ['faturamento.recibo_emitido', ['diego.financeiro']], ['compras.aprovada', ['admin']], ['fleet.master_criado', ['admin']]];
  const acoesAud = [...new Set(aud.map((x) => x.action))];
  const achar = (re) => acoesAud.filter((a) => re.test(a));
  for (const [re, nomes] of [[/reserva.*(aprov|decid)|lion\.reserva_decid/, ['bruno.gerente']], [/fechamento/, ['beto.balcao']], [/acordo/, ['admin']], [/prorrog/, ['ana.atendente', 'bruno.gerente']]]) for (const a of achar(re)) esperadoAud.push([a, nomes]);
  const ruins13 = esperadoAud.filter(([a, n]) => !so(a, ...n));
  C.confere('13b. Auditoria registra a ação sensível com o usuário certo', esperadoAud.map(([a]) => `${a}: ${quem(a) || 'SEM REGISTRO'}`).join(' · '), !ruins13.length, ruins13.map(([a, n]) => `${a} esperado de ${n.join('/')}, veio ${quem(a) || 'nada'}`).join('; '));

  // ------------------------------------------------------------------ 14. permissões
  const L14 = X.loc.find((l) => l.n === 14); const L11b = X.loc.find((l) => l.n === 11); const L22 = X.loc.find((l) => l.n === 22);
  const neg = {};
  for (const [k, u] of Object.entries({ 'DRE (Contabilidade)': `/api/contabil/dre?${q}`, 'indicadores do BI': `/api/bi/indicadores?${q}`, 'painel da Diretoria': `/api/diretoria/painel?${q}`, 'lançamentos do Financeiro': '/api/financeiro/lancamentos?status=&audience=cliente', 'rentabilidade por carro': `/api/frota/rentabilidade?${q}`, 'faturas': '/api/faturamento/faturas', 'contas do Caixa': '/api/caixa/contas' })) neg[k] = (await ana.tenta('GET', u)).status;
  X.num.atendenteVe = neg;
  C.confere('14. Atendente padrão NÃO vê relatório financeiro', Object.entries(neg).map(([k, s]) => `${k}: ${s}`).join(' · '), Object.values(neg).every((s) => s === 403));
  C.confere('14b. Atendente padrão NÃO desbloqueia inadimplente, NÃO cancela fatura', `desbloquear: atendente ${L14?.desbloqueioPelaAtendente}, gerente ${L14?.desbloqueioPeloGerente}, financeiro ${L14?.desbloqueioPeloFinanceiro} (só o administrador conseguiu); cancelar fatura pela atendente: ${L24?.cancelarPelaAtendente}; aprovar reserva de cliente bloqueado: ${L14?.aprovarBloqueado?.status} ${L14?.aprovarBloqueado?.body?.code}`,
    L14?.desbloqueioPelaAtendente === 403 && L14?.desbloqueioPeloGerente === 403 && L14?.desbloqueioPeloFinanceiro === 403 && L24?.cancelarPelaAtendente === 403 && L14?.aprovarBloqueado?.body?.code === 'CLIENTE_BLOQUEADO');
  const resvAberta = X.loc.find((l) => l.n === 23)?.resv;
  const anaAprova = (await ana.tenta('POST', `/api/lion/reservations/${resvAberta}/decision`, { decision: 'aprovar', justification: 'teste de permissão' })).status;
  const anaFecha = (await ana.tenta('POST', `/api/rent/reservas/${resvAberta}/fechamento`, { returned_at: ts(U, '09:00') })).status;
  const anaAcordo = (await ana.tenta('POST', '/api/rent/rac/acordos', { customer_id: X.cli[1].id, identifier: 'X', mode: 'percentual', discount_pct: 50, start_date: P })).status;
  const anaSaida = (await ana.tenta('POST', `/api/frota/veiculos/${X.carro.p1.id}/saida`, { kind: 'locacao', km_out: X.carro.p1.km, start_date: U, customer_name: 'x' })).status;
  C.confere('14c. Desconto acima da alçada é recusado', `fechamento da loc. 18 zerando o km excedente (${L18?.descontoAcima?.body?.error?.match(/[\d,]+%/)?.[0] || '?'} de desconto): balcão ${L18?.descontoAcima?.status} ${L18?.descontoAcima?.body?.code || ''}; gerente comercial (15%) ${L18?.descontoAcimaGerente?.status} ${L18?.descontoAcimaGerente?.body?.code || ''}; cortesia de R$ 30,00 (dentro de 10%) aceita. Atendente: aprovar reserva ${anaAprova}, fechar locação ${anaFecha}, gravar Tarifa Acordo de 50% ${anaAcordo}, registrar saída de carro ${anaSaida}; Tarifa Acordo pelo gerente ${L11b?.acordoPeloGerente}`,
    L18?.descontoAcima?.body?.code === 'DESCONTO_ACIMA_DO_LIMITE' && L18?.descontoAcimaGerente?.status === 403 && [anaAprova, anaFecha, anaAcordo, anaSaida].every((s) => s === 403) && L11b?.acordoPeloGerente === 403);
  X.num.balcaoSemReserva = L22?.balcaoPeloPerfilBalcao;
  if (process.env.ENSAIO_DUMP) fs.writeFileSync(process.env.ENSAIO_DUMP, JSON.stringify(X, (k, v) => (k === 'bytes' || k === 'texto' ? undefined : v), 1));
}
