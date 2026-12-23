// Frente 212 — ENSAIO DE USO SIMULTÂNEO, parte 1: CORRIDAS. Duas (ou mais) requisições no MESMO instante, de pessoas
// diferentes (e da mesma pessoa: duplo clique), contra o servidor de verdade. Cada cenário é repetido dezenas de vezes e
// conferido no banco (só leitura): nada pode sair em dobro, número nenhum pode repetir nem pular, estoque não fica
// negativo e o saldo do caixa fecha. Ferramenta de quem desenvolve: fora do `npm test` e da imagem; dados fictícios.
//
// Chamado por scripts/ensaio-carga.mjs (--corridas). Sozinho:
//     TMPDIR=/uma/pasta node scripts/ensaio-carga.mjs --corridas [--reps=30] [--so=baixa,contrato]
import { ambiente, caderno, ts, diaDe, DIA, dec, cnpj } from './ensaio-mes-apoio.mjs';
import { preparar } from './ensaio-mes-cenario.mjs';

const HOJE = '2026-12-01';

export async function corridas(dataDir, { log = console.log, reps = 30, so = null } = {}) {
  const E = await ambiente(dataDir, { log });
  const C = caderno(() => {});
  const X = {};
  const T = []; // { cenario, reps, ok, falhas, detalhe }
  try { return await montar(); } catch (e) { await E.parar(); throw e; }
  async function montar() {
  await preparar(E, X, C, () => {});
  await E.irPara(`${HOJE}T09:00:00-04:00`);
  const P = { ana: E.de('ana.atendente'), bruno: E.de('bruno.gerente'), carla: E.de('carla.frota'), beto: E.de('beto.balcao'), diego: E.de('diego.financeiro'), adm: E.de('admin') };
  const adm = P.adm;
  // segunda pessoa de cada área (para a corrida entre DUAS pessoas com a mesma permissão)
  const SEGUNDAS = [['bia.gerente', 'Bia Gerente', 'gerente_comercial'], ['caio.frota', 'Caio Frota', 'frota'], ['dani.financeiro', 'Dani Financeiro', 'financeiro'], ['bela.balcao', 'Bela Balcão', 'balcao'], ['alan.atendente', 'Alan Atendente', null]];
  for (const [username, name, perfil] of SEGUNDAS) {
    await adm.post('/api/users', { name, username, password: 'Ensaio@Mes2026', role: 'agent', phone: `6599988${String(1000 + SEGUNDAS.findIndex((s) => s[0] === username))}` });
  }
  const usuarios = await adm.get('/api/users');
  for (const [username, , perfil] of SEGUNDAS) if (perfil) await adm.post(`/api/seguranca/usuarios/${usuarios.find((u) => u.username === username).id}/aplicar-perfil`, { perfil });
  Object.assign(P, { bia: E.de('bia.gerente'), caio: E.de('caio.frota'), dani: E.de('dani.financeiro'), bela: E.de('bela.balcao'), alan: E.de('alan.atendente') });
  for (const p of Object.values(P)) await p.get('/api/me'); // entra antes (o login não faz parte da corrida)
  // frota grande o bastante para cada repetição ter o seu carro; a Tabela de preços não limita (a não ser onde o cenário pede)
  const cat = await adm.get('/api/lion/catalog');
  for (const m of cat.models) await adm.put(`/api/lion/models/${m.id}`, { units: 5000 });
  const carros = [];
  for (let i = 0; i < Math.max(60, reps * 8 + 20); i++) {
    const plate = `COR${String(i % 10)}${String.fromCharCode(65 + (Math.floor(i / 10) % 26))}${String(10 + Math.floor(i / 260)).padStart(2, '0')}`;
    const v = await P.carla.post('/api/frota/veiculos', { plate, brand: 'Chevrolet', model: 'Onix', year: 2025, color: 'Branco', km: 1000, category: 'Popular', unit_id: X.un.cba, purchase: '78.000,00', purchase_date: '2025-06-10' });
    carros.push({ id: v.id, plate, km: 1000 });
  }
  let prox = 0;
  // próximo carro LIVRE do rodízio (alguns cenários deixam o carro na rua de propósito; esses saem do rodízio)
  const carro = () => {
    const presos = new Set(E.ler("SELECT vehicle_id FROM fleet_uses WHERE returned_at IS NULL UNION SELECT vehicle_id FROM fleet_work_orders WHERE status IN ('em_execucao', 'aprovada', 'orcamento', 'aberta')").map((r) => r.vehicle_id));
    for (let i = 0; i < carros.length; i++) { const v = carros[prox++ % carros.length]; if (!presos.has(v.id)) return v; }
    throw new Error('ensaio: acabaram os carros livres do rodízio');
  };
  const cliente = (i) => X.cli[1 + (i % 11)];
  const itensOk = Object.fromEntries(((await P.carla.get('/api/frota/vistoria/meta')).checklist || []).map((i) => [i.k, { s: 'ok' }]));
  const um = (sql, ...a) => E.um(sql, ...a);
  const ler = (sql, ...a) => E.ler(sql, ...a);
  const n = (sql, ...a) => Number(Object.values(um(sql, ...a) || { n: 0 })[0] || 0);

  // ------------------------------------------------------------------------------------------------ etapas da locação
  let seq = 0;
  /** Pedido de reserva (atendente). Cada pedido tem o seu período futuro (2 dias) — `dia` desloca em dias a partir de hoje. */
  async function pedido({ cli = cliente(seq), dia = 0, dias = 2, modelo = X.mod.popular.id } = {}) {
    seq++;
    const inicio = ts(HOJE, '10:00') + dia * DIA; const fim = inicio + dias * DIA;
    const corpo = { model_id: modelo, start_at: inicio, end_at: fim, km_package: '300', protection: 'prata', fees: [], customer_id: cli.id };
    const r = await P.ana.post('/api/lion/reservations', { ...corpo, customer_name: cli.name, customer_doc: cli.doc, customer_phone: cli.phone, pickup_mode: 'loja', pickup_unit_id: X.un.cba, return_mode: 'loja', return_unit_id: X.un.cba });
    return { id: r.id, code: r.code, cli, inicio, fim, corpo };
  }
  const aprovar = (L, quem = P.bruno) => quem.post(`/api/lion/reservations/${L.id}/decision`, { decision: 'aprovar', justification: 'Cadastro e CNH conferidos' });
  const contrato = async (L, quem = P.bruno) => { L.contrato = await quem.post('/api/contracts', { reservation_id: L.id, override_reason: 'Documentos conferidos no balcão' }); return L.contrato; };
  async function saida(L, quem = P.carla) {
    L.veic = L.veic || carro();
    const f = await quem.post(`/api/frota/veiculos/${L.veic.id}/saida`, { kind: 'locacao', reservation_id: L.id, km_out: L.veic.km, start_date: HOJE, end_date: diaDe(L.fim) });
    L.uso = (f.uses || []).find((u) => !u.returned_at && u.kind !== 'reserva')?.id;
    await quem.post(`/api/frota/veiculos/${L.veic.id}/vistorias`, { kind: 'saida', use_id: L.uso, km: L.veic.km, fuel: 8, items: itensOk, customer_name: L.cli.name });
  }
  async function devolver(L, quem = P.carla) {
    const km = L.veic.km + 200;
    await quem.post(`/api/frota/usos/${L.uso}/devolucao`, { km_in: km, returned_at: HOJE });
    await quem.post(`/api/frota/veiculos/${L.veic.id}/vistorias`, { kind: 'devolucao', use_id: L.uso, km, fuel: 8, items: itensOk, customer_name: L.cli.name });
    L.veic.km = km;
  }
  /** Corpo do fechamento: devolve no mesmo dia (antecipada) — o crédito é o de referência que a prévia mostra. */
  async function corpoFech(L) {
    const entrada = { returned_at: ts(HOJE, '12:00'), lavagem: '', extras: [] };
    const p = await P.beto.post(`/api/rent/reservas/${L.id}/fechamento/simular`, entrada);
    const cred = p.lines.find((l) => l.key === 'credito_antecipada');
    return { ...entrada, amounts: cred ? { credito_antecipada: cred.reference_cents ?? 0 } : {} };
  }
  const fechar = async (L, quem = P.beto) => quem.post(`/api/rent/reservas/${L.id}/fechamento`, await corpoFech(L));
  const corpoLote = (L) => ({ origem: 'rac', ids: [L.id], emitir: true, entity_id: X.ent, issue_date: HOJE, due_date: '2026-12-10' });
  async function faturar(L, quem = P.diego) {
    const r = await quem.post('/api/faturamento/lote', corpoLote(L));
    if (!r.emitted?.length) throw new Error(`fatura não saiu: ${JSON.stringify(r).slice(0, 300)}`);
    L.fatura = r.emitted[0].invoice_id;
    L.cobranca = um("SELECT id, amount_cents FROM fin_entries WHERE source_ref LIKE ? AND status = 'aberto' ORDER BY id LIMIT 1", `fatura:${L.fatura}%`);
    return L.fatura;
  }
  /** Leva um pedido novo até a etapa pedida: 'pedido' | 'aprovado' | 'contrato' | 'rua' | 'devolvido' | 'fechado' | 'faturado'. */
  async function ate(etapa, opt = {}) {
    const L = await pedido(opt);
    if (etapa === 'pedido') return L;
    await aprovar(L); if (etapa === 'aprovado') return L;
    await contrato(L); if (etapa === 'contrato') return L;
    await saida(L); if (etapa === 'rua') return L;
    await devolver(L); if (etapa === 'devolvido') return L;
    await fechar(L); if (etapa === 'fechado') return L;
    await faturar(L); return L;
  }
  /** Fatura avulsa emitida (não depende de locação): rascunho → emitir. Devolve { fatura, cobranca }. */
  async function faturaAvulsa(valor = '300,00', extra = {}) {
    const c = cliente(seq++);
    const d = await P.diego.post('/api/faturamento/rascunhos', { customer_doc: c.doc, customer_name: c.name, entity_id: X.ent, issue_date: HOJE, due_date: '2026-12-20', items: [{ description: 'Locação de veículo (fictício)', unit: valor, category: 'locacao' }], ...extra });
    const f = await P.diego.post(`/api/faturamento/rascunhos/${d.id}/emitir`, {});
    const cobr = ler("SELECT id, amount_cents FROM fin_entries WHERE source_ref LIKE ? AND status = 'aberto' ORDER BY id", `fatura:${f.id}%`);
    return { fatura: f.id, numero: f.number, total: f.total_cents, cobranca: cobr[0], cobrancas: cobr, cli: c };
  }

  // ------------------------------------------------------------------------------------------------ o motor da corrida
  /**
   * Roda `reps` vezes: prepara (em série), dispara as ações JUNTAS e confere. `acoes(ctx, i)` devolve a lista de
   * funções (cada uma devolve a Promise de `tenta`); `confere(ctx, respostas, i)` devolve '' se fechou ou o texto do
   * que saiu errado. Nas repetições pares as ações são da MESMA pessoa (duplo clique); nas ímpares, de pessoas diferentes.
   */
  async function corrida(chave, cenario, { prepara = async () => ({}), acoes, confere, vezes = reps, esperado = '' }) {
    if (so && !so.some((s) => chave.includes(s))) return;
    const t0 = performance.now();
    const falhas = []; const st = {}; let erro = null; let feitas = 0;
    for (let i = 0; i < vezes; i++) {
      try {
        const ctx = await prepara(i);
        const rs = await Promise.all(acoes(ctx, i).map((f) => f().catch((e) => ({ status: 0, body: { error: e.message } }))));
        const chaveSt = rs.map((r) => r.status).sort().join('+'); st[chaveSt] = (st[chaveSt] || 0) + 1;
        if (rs.some((r) => r.status >= 500 || r.status === 0)) falhas.push(`rep ${i}: erro ${rs.map((r) => `${r.status} ${JSON.stringify(r.body).slice(0, 160)}`).join(' | ')}`);
        const f = await confere(ctx, rs, i);
        if (f) falhas.push(`rep ${i}: ${f} [${rs.map((r) => `${r.status}${r.body?.code ? ` ${r.body.code}` : ''}`).join(' | ')}]`);
        feitas++;
      } catch (e) { erro = `rep ${i}: preparo/conferência parou — ${e.message.slice(0, 400)}`; break; }
    }
    const linha = { chave, cenario, reps: feitas, respostas: st, falhas: falhas.length, exemplos: falhas.slice(0, 3), erro, esperado, ms: Math.round(performance.now() - t0) };
    T.push(linha);
    log(`${erro ? '  ✘' : falhas.length ? '  ✘' : '  ✔'} ${cenario}: ${feitas} repetições, respostas ${JSON.stringify(st)}${falhas.length ? ` — ${falhas.length} FALHA(S): ${falhas[0]}` : ''}${erro ? ` — PAROU: ${erro}` : ''} (${linha.ms} ms)`);
    return linha;
  }
  /** As duas pessoas da repetição: par = a mesma (duplo clique), ímpar = duas diferentes. */
  const dupla = (i, a, b) => (i % 2 === 0 ? [a, a] : [a, b]);
  const dois = (i, a, b, metodo, url, corpo) => dupla(i, a, b).map((q) => () => q.tenta(metodo, typeof url === 'function' ? url() : url, typeof corpo === 'function' ? corpo() : corpo));
  const umOk = (rs) => rs.filter((r) => r.status < 400).length;

  return { E, X, P, T, corrida, dupla, dois, umOk, ate, pedido, aprovar, contrato, saida, devolver, fechar, faturar, faturaAvulsa, corpoFech, corpoLote, carro, cliente, itensOk, um, ler, n, HOJE, ts, diaDe, DIA, dec, cnpj, reps, log };
  }
}
