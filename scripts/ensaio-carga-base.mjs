// Frente 212 — ENSAIO DE CARGA, parte 1: A BASE GRANDE. Parte da base migrada do ensaio 209 (3.000 clientes, 150
// carros, títulos e histórico — scripts/ensaio-migracao.mjs --so-migrar --manter), faz UMA operação de cada tipo pela
// API de verdade (locação completa, OS, multa, abastecimento) e depois MULTIPLICA essas operações direto no banco, com
// as datas espalhadas por ~2 anos: dezenas de milhares de reservas, contratos, saídas, faturas, lançamentos,
// movimentações de caixa, OS, multas, abastecimentos, conversas com mensagens e registros de auditoria.
//
// Por que direto no banco: pela API, uma locação completa são ~15 chamadas; 20 mil locações levariam horas. As linhas
// multiplicadas são CÓPIAS de linhas que o sistema gravou (mesmas colunas, mesmo formato), com cliente, carro, datas e
// números trocados — servem para medir o tempo das telas, não para conferir contas (isso é o papel dos ensaios 207–209).
// Ferramenta de quem desenvolve: fora do `npm test` e da imagem. Dados 100% fictícios.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { ambiente, ts, diaDe, DIA, cnpj } from './ensaio-mes-apoio.mjs';
import { RAIZ } from './ambiente-local.mjs';

export const HOJE = '2026-12-28';
const Database = createRequire(path.join(RAIZ, 'package.json'))('better-sqlite3');

/** Gerador determinístico (mesma semente = mesma base). */
function sorteio(semente = 212) { let s = semente >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Roda o ensaio da migração (209) só até migrar e devolve a pasta do banco que ele deixou. */
export async function baseMigrada(tmp, { log = console.log, clientes = 3000, veiculos = 150 } = {}) {
  const t0 = performance.now();
  const saida = await new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ['scripts/ensaio-migracao.mjs', '--so-migrar', '--manter', `--clientes=${clientes}`, `--veiculos=${veiculos}`], { cwd: RAIZ, env: { ...process.env, TMPDIR: tmp }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(`ensaio-migracao saiu com ${code}:\n${out.slice(-1500)}`))));
  });
  const m = saida.match(/banco mantido em (\S+)/);
  if (!m) throw new Error(`não achei a pasta do banco migrado:\n${saida.slice(-800)}`);
  log(`   base migrada (ensaio 209) em ${Math.round((performance.now() - t0) / 1000)} s: ${m[1]}`);
  return m[1];
}

/**
 * Leva a base migrada ao tamanho do ensaio. Devolve { E, pessoas, contagens, moldes, tempos }.
 * `n`: locacoes, os, multas, abastecimentos, conversas, mensagensPorConversa, notas, acessos.
 */
export async function engordar(dataDir, { log = console.log, n = {} } = {}) {
  const N = { locacoes: 20000, os: 6000, multas: 4000, abastecimentos: 12000, conversas: 6000, mensagensPorConversa: 50, notas: 12000, acessos: 30000, ...n };
  const E = await ambiente(dataDir, { log });
  try { return await fazer(); } catch (e) { await E.parar(); throw e; }
  async function fazer() {
  const tempos = {};
  await E.irPara(`${HOJE}T09:00:00-04:00`);
  const adm = E.de('admin');

  // ------------------------------------------------------------------------------------------------ pessoas (30)
  const PERFIS = ['gerente_comercial', 'frota', 'financeiro', 'balcao', null, null];
  const pessoas = [];
  const existentes = new Set((await adm.get('/api/users')).map((u) => u.username));
  for (let i = 1; i <= 30; i++) {
    const username = `nav${String(i).padStart(2, '0')}`;
    if (!existentes.has(username)) await adm.post('/api/users', { name: `Pessoa Navegação ${String(i).padStart(2, '0')}`, username, password: 'Ensaio@Mes2026', role: 'agent', phone: `65988${String(770000 + i)}` });
    pessoas.push({ username, perfil: PERFIS[(i - 1) % PERFIS.length] });
  }
  const usuarios = await adm.get('/api/users');
  for (const p of pessoas) { p.id = usuarios.find((u) => u.username === p.username).id; if (p.perfil) await adm.post(`/api/seguranca/usuarios/${p.id}/aplicar-perfil`, { perfil: p.perfil }); }

  // ------------------------------------------------------------------------------------------------ moldes (pela API)
  const ent = ((await adm.get('/api/empresas')).list || []).find((e) => e.is_default)?.id || 1;
  const unidade = E.um('SELECT id FROM units ORDER BY id LIMIT 1').id;
  const conta = E.um('SELECT id FROM fin_accounts ORDER BY id LIMIT 1').id;
  const cat = await adm.get('/api/lion/catalog');
  const modelo = cat.models.find((m) => m.model === 'Onix');
  for (const m of cat.models) await adm.put(`/api/lion/models/${m.id}`, { units: 60 });
  const cli = E.um("SELECT id, name, doc, phone FROM customers WHERE type = 'pf' AND doc IS NOT NULL AND phone IS NOT NULL ORDER BY id LIMIT 1");
  const veic = E.um("SELECT id, plate, km FROM fleet_vehicles v WHERE status = 'disponivel' AND NOT EXISTS (SELECT 1 FROM fleet_uses u WHERE u.vehicle_id = v.id AND u.returned_at IS NULL) ORDER BY id LIMIT 1");
  await adm.put(`/api/crm/customers/${cli.id}`, { ...(await adm.get(`/api/crm/customers/${cli.id}`)), cnh_number: `0${String(cli.doc).slice(0, 10)}`, cnh_expires: '2031-05-20' }); // o cadastro migrado não traz CNH (P-209h)
  const itensOk = Object.fromEntries(((await adm.get('/api/frota/vistoria/meta')).checklist || []).map((i) => [i.k, { s: 'ok' }]));
  const antes = { audit: E.um('SELECT COALESCE(MAX(id), 0) AS m FROM audit_log').m };
  const M = {};
  /** Uma locação completa pela API (pedido → aprovação → contrato → saída → devolução → fechamento → fatura → baixa). */
  async function locacaoCompleta(c, v, { receber = true } = {}) {
    const inicio = ts(HOJE, '10:00'); const fim = inicio + 2 * DIA;
    const corpo = { model_id: modelo.id, start_at: inicio, end_at: fim, km_package: '300', protection: 'prata', fees: [], customer_id: c.id };
    const r = await adm.post('/api/lion/reservations', { ...corpo, customer_name: c.name, customer_doc: c.doc, customer_phone: c.phone, pickup_mode: 'loja', pickup_unit_id: unidade, return_mode: 'loja', return_unit_id: unidade });
    await adm.post(`/api/lion/reservations/${r.id}/decision`, { decision: 'aprovar', justification: 'Cadastro e CNH conferidos' });
    const k = await adm.post('/api/contracts', { reservation_id: r.id, override_reason: 'Documentos conferidos no balcão' });
    const s = await adm.post(`/api/frota/veiculos/${v.id}/saida`, { kind: 'locacao', reservation_id: r.id, km_out: v.km, start_date: HOJE, end_date: diaDe(fim) });
    const uso = (s.uses || []).find((u) => !u.returned_at && u.kind !== 'reserva')?.id;
    await adm.post(`/api/frota/veiculos/${v.id}/vistorias`, { kind: 'saida', use_id: uso, km: v.km, fuel: 8, items: itensOk, customer_name: c.name });
    await adm.post(`/api/frota/usos/${uso}/devolucao`, { km_in: v.km + 200, returned_at: HOJE });
    await adm.post(`/api/frota/veiculos/${v.id}/vistorias`, { kind: 'devolucao', use_id: uso, km: v.km + 200, fuel: 8, items: itensOk, customer_name: c.name });
    const entrada = { returned_at: ts(HOJE, '12:00'), lavagem: '', extras: [] };
    const p = await adm.post(`/api/rent/reservas/${r.id}/fechamento/simular`, entrada);
    const cred = p.lines.find((l) => l.key === 'credito_antecipada');
    await adm.post(`/api/rent/reservas/${r.id}/fechamento`, { ...entrada, amounts: cred ? { credito_antecipada: 0 } : {} });
    const lote = await adm.post('/api/faturamento/lote', { origem: 'rac', ids: [r.id], emitir: true, entity_id: ent, issue_date: HOJE, due_date: '2027-01-05' });
    const fatura = lote.emitted?.[0]?.invoice_id;
    if (!fatura) throw new Error(`a fatura do molde não saiu: ${JSON.stringify(lote).slice(0, 300)}`);
    const cobr = E.um("SELECT id, amount_cents FROM fin_entries WHERE source_ref = ?", `fatura:${fatura}`);
    let mov = null;
    if (receber) mov = (await adm.post(`/api/caixa/baixar/${cobr.id}`, { account_id: conta, paid: (cobr.amount_cents / 100).toFixed(2).replace('.', ','), paid_at: HOJE })).movement?.id;
    return { resv: r.id, contrato: k.id, uso, fatura, cobranca: cobr.id, mov };
  }
  const t0 = performance.now();
  M.loc = await locacaoCompleta(cli, veic);
  // OS completa (com conta a pagar), multa e abastecimento
  const os = await adm.post('/api/manutencao/os', { vehicle_id: veic.id, kind: 'preventiva', km: String(veic.km + 200), problem: 'Revisão periódica: óleo e filtros', supplier_name: 'Oficina Ensaio Ltda', supplier_doc: cnpj(21) });
  await adm.put(`/api/manutencao/os/${os.id}/itens`, { items: [{ kind: 'servico', description: 'Mão de obra da revisão', qty: '1', unit: '280,00' }, { kind: 'peca', description: 'Filtro de óleo', qty: '1', unit: '58,00' }] });
  const env = await adm.post(`/api/manutencao/os/${os.id}/enviar`, {});
  await adm.post(`/api/manutencao/os/${os.id}/aprovar`, { total_cents: env.total_cents });
  await adm.post(`/api/manutencao/os/${os.id}/iniciar`, { expected_return: HOJE });
  await adm.post(`/api/manutencao/os/${os.id}/concluir`, { km: String(veic.km + 200), final_total_cents: env.total_cents, total_cents: env.total_cents, invoice_number: `NF-OS-${os.id}`, due_date: '2027-01-10', conta_pagar: 1, generate_payable: 1 });
  M.os = os.id;
  M.multa = (await adm.post('/api/frota/multas', { plate: veic.plate, infraction_date: '2026-12-20', ait: 'AIT-CARGA-000000', amount: '195,23', organ: 'DETRAN-MT', code: '745-50', description: 'Velocidade até 20% acima da máxima', notified_at: HOJE, due_date: '2027-01-25' })).id;
  const ab = await adm.tenta('POST', '/api/combustivel/abastecimentos', { vehicle_id: veic.id, plate: veic.plate, date: HOJE, fueled_at: HOJE, liters: '40', total: '240,00', amount: '240,00', km: String(veic.km + 250), odometer: String(veic.km + 250), fuel: 'gasolina', fuel_type: 'gasolina', station: 'Posto Ensaio Ltda', supplier_name: 'Posto Ensaio Ltda', supplier_doc: cnpj(24), destination: 'empresa' });
  M.abastecimento = ab.body?.id ?? E.um('SELECT MAX(id) AS m FROM fleet_fuelings').m;
  tempos.moldes_ms = Math.round(performance.now() - t0);
  log(`   moldes pela API em ${tempos.moldes_ms} ms: locação ${JSON.stringify(M.loc)}, OS ${M.os}, multa ${M.multa}, abastecimento ${M.abastecimento}`);
  await E.parar();

  // ------------------------------------------------------------------------------------------------ multiplicação (SQL)
  const t1 = performance.now();
  const d = new Database(path.join(dataDir, 'zapdesk.db'));
  d.pragma('journal_mode = WAL'); d.pragma('foreign_keys = OFF'); d.pragma('synchronous = OFF');
  const rnd = sorteio();
  const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const um = (sql, ...a) => d.prepare(sql).get(...a);
  const todas = (sql, ...a) => d.prepare(sql).all(...a);
  /** Clonador de uma tabela: (linhaModelo, trocas) → id novo. Colunas de chave primária inteira ficam por conta do banco. */
  const clonadores = {};
  function clonar(tabela, modelo, trocas = {}) {
    const k = (clonadores[tabela] ||= (() => {
      const info = todas(`PRAGMA table_info("${tabela}")`);
      const pk = info.filter((c) => c.pk).length === 1 && /INT/i.test(info.find((c) => c.pk).type) ? info.find((c) => c.pk).name : null;
      const cols = info.map((c) => c.name).filter((c) => c !== pk);
      return { cols, st: d.prepare(`INSERT INTO "${tabela}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`) };
    })());
    return Number(k.st.run(...k.cols.map((c) => (c in trocas ? trocas[c] : modelo[c]))).lastInsertRowid);
  }
  const clientes = todas('SELECT id, name, doc, phone FROM customers WHERE doc IS NOT NULL ORDER BY id');
  const carros = todas('SELECT id, plate FROM fleet_vehicles ORDER BY id');
  const quem = todas("SELECT id FROM users WHERE username LIKE 'nav%' ORDER BY id").map((u) => u.id);
  const T = {
    resv: um('SELECT * FROM reservation_requests WHERE id = ?', M.loc.resv), ver: todas('SELECT * FROM reservation_versions WHERE request_id = ?', M.loc.resv), rev: todas('SELECT * FROM reservation_events WHERE request_id = ? ORDER BY id', M.loc.resv),
    ctr: um('SELECT * FROM contracts WHERE id = ?', M.loc.contrato), cev: todas('SELECT * FROM contract_events WHERE contract_id = ? ORDER BY id', M.loc.contrato),
    uso: um('SELECT * FROM fleet_uses WHERE id = ?', M.loc.uso), insp: todas('SELECT * FROM fleet_inspections WHERE use_id = ? ORDER BY id', M.loc.uso),
    fech: um('SELECT * FROM rent_closings WHERE reservation_id = ?', M.loc.resv),
    fat: um('SELECT * FROM invoices WHERE id = ?', M.loc.fatura), fit: todas('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id', M.loc.fatura), fev: todas('SELECT * FROM invoice_events WHERE invoice_id = ? ORDER BY id', M.loc.fatura),
    cob: um('SELECT * FROM fin_entries WHERE id = ?', M.loc.cobranca), mov: um('SELECT * FROM fin_movements WHERE id = ?', M.loc.mov),
    os: um('SELECT * FROM fleet_work_orders WHERE id = ?', M.os), osi: todas('SELECT * FROM fleet_work_order_items WHERE work_order_id = ? ORDER BY id', M.os), ose: todas('SELECT * FROM fleet_work_order_events WHERE work_order_id = ? ORDER BY id', M.os),
    multa: um('SELECT * FROM fleet_fines WHERE id = ?', M.multa), abast: um('SELECT * FROM fleet_fuelings WHERE id = ?', M.abastecimento),
    aud: todas('SELECT * FROM audit_log WHERE id > ? ORDER BY id', antes.audit),
  };
  T.osPagar = T.os.fin_entry_id ? um('SELECT * FROM fin_entries WHERE id = ?', T.os.fin_entry_id) : null;
  const lanc = todas("SELECT * FROM acc_entries WHERE source_type IS NOT NULL ORDER BY id DESC LIMIT 4");
  T.lanc = lanc.map((e) => ({ e, linhas: todas('SELECT * FROM acc_lines WHERE entry_id = ? ORDER BY id', e.id) }));
  // auditoria da locação-molde: registros cuja entidade é uma das que a locação criou (o id é trocado pelo do clone)
  const ENT = { reservation: M.loc.resv, reserva: M.loc.resv, contract: M.loc.contrato, contrato: M.loc.contrato, fleet_use: M.loc.uso, invoice: M.loc.fatura, fatura: M.loc.fatura, fin_entry: M.loc.cobranca, fin_movement: M.loc.mov };
  const audLoc = T.aud.filter((a) => a.entity in ENT && String(a.entity_id) === String(ENT[a.entity]) || a.entity === 'fleet_vehicle' || a.entity === 'vehicle' || a.entity === 'rent_closing' || a.entity === 'fleet_inspection');
  const audOs = T.aud.filter((a) => /work_order|os\b/.test(a.entity) && String(a.entity_id) === String(M.os));

  const inicioPeriodo = ts('2025-01-02', '08:00'); const fimPeriodo = ts('2026-12-27', '18:00');
  const anoDe = (t) => Number(diaDe(t).slice(0, 4));
  const seqAno = { resv: {}, ctr: {} };
  for (const r of todas("SELECT SUBSTR(code, 5, 4) AS a, MAX(CAST(SUBSTR(code, 10) AS INTEGER)) AS m FROM reservation_requests WHERE code LIKE 'RES-%' GROUP BY 1")) seqAno.resv[r.a] = r.m;
  for (const r of todas("SELECT SUBSTR(number, 4, 4) AS a, COUNT(*) AS m FROM contracts WHERE number LIKE 'CT-%' GROUP BY 1")) seqAno.ctr[r.a] = r.m;
  let numFatura = um('SELECT COALESCE(MAX(number), 0) AS m FROM invoices WHERE entity_id = ?', T.fat.entity_id).m;
  let numOs = um('SELECT COALESCE(MAX(number), 0) AS m FROM fleet_work_orders').m;
  let numLanc = um('SELECT COALESCE(MAX(number), 0) AS m FROM acc_entries').m;
  const cont = { locacoes: 0, faturas_em_aberto: 0, locacoes_na_rua: 0, os: 0, multas: 0, abastecimentos: 0, conversas: 0, mensagens: 0, auditoria: 0, lancamentos_contabeis: 0, notas: 0, acessos: 0 };
  const aud = (a, t, id) => { clonar('audit_log', a, { at: t, entity_id: id == null ? a.entity_id : String(id), actor_id: a.actor_type === 'user' ? quem[int(0, quem.length - 1)] : a.actor_id }); cont.auditoria++; };

  d.transaction(() => {
    // ---- locações: da mais antiga para a mais nova (os ids ficam em ordem de data, como na vida real)
    for (let i = 0; i < N.locacoes; i++) {
      const criado = inicioPeriodo + Math.floor(((i + rnd()) / N.locacoes) * (fimPeriodo - inicioPeriodo));
      const dias = int(1, 9); const inicio = criado + int(2, 72) * 3600; const fim = inicio + dias * DIA;
      const c = clientes[int(0, clientes.length - 1)]; const v = carros[int(0, carros.length - 1)];
      const ano = String(anoDe(criado)); const naRua = fim > ts(HOJE, '09:00'); const emAberto = !naRua && (rnd() < 0.04 || fim > ts(HOJE, '09:00') - 6 * DIA);
      const code = `RES-${ano}-${String((seqAno.resv[ano] = (seqAno.resv[ano] || 0) + 1)).padStart(5, '0')}`;
      const resv = clonar('reservation_requests', T.resv, { code, customer_name: c.name, customer_doc: c.doc, customer_phone: c.phone, start_at: inicio, end_at: fim, created_at: criado, updated_at: criado + 600, approved_at: criado + 300, approval_expires_at: criado + 300 + 48 * 3600, approved_by: quem[int(0, quem.length - 1)] });
      for (const x of T.ver) clonar('reservation_versions', x, { request_id: resv, created_at: criado });
      for (const x of T.rev) clonar('reservation_events', x, { request_id: resv, at: criado + 300 });
      const numero = `CT-${ano}-${String((seqAno.ctr[ano] = (seqAno.ctr[ano] || 0) + 1)).padStart(5, '0')}`;
      const ctr = clonar('contracts', T.ctr, { number: numero, base_number: numero, reservation_id: resv, customer_id: c.id, link_hash: null, created_at: criado + 400, updated_at: criado + 400 });
      for (const x of T.cev) clonar('contract_events', x, { contract_id: ctr, at: criado + 400 });
      const uso = clonar('fleet_uses', T.uso, { vehicle_id: v.id, customer_id: c.id, customer_name: c.name, doc: c.doc, phone: c.phone, start_date: diaDe(inicio), end_date: diaDe(fim), returned_at: naRua ? null : diaDe(fim), km_in: naRua ? null : T.uso.km_in, contract_ref: numero, reservation_id: resv, contract_id: ctr, created_at: inicio, updated_at: naRua ? inicio : fim });
      T.insp.forEach((x, j) => { if (j === 0 || !naRua) clonar('fleet_inspections', x, { vehicle_id: v.id, use_id: uso, customer_name: c.name, created_at: j === 0 ? inicio : fim }); });
      for (const a of audLoc) if (!naRua || a.at <= T.uso.created_at) aud(a, criado + 500, a.entity in ENT ? { reservation: resv, reserva: resv, contract: ctr, contrato: ctr, fleet_use: uso }[a.entity] ?? null : (a.entity === 'fleet_vehicle' || a.entity === 'vehicle' ? v.id : null));
      cont.locacoes++;
      if (naRua) { cont.locacoes_na_rua++; continue; }
      clonar('rent_closings', T.fech, { reservation_id: resv, contract_id: ctr, returned_at: fim, closed_at: fim + 1800, due_date: diaDe(fim), sha256: `${T.fech.sha256.slice(0, 48)}${String(resv).padStart(16, '0')}` });
      const total = T.fat.total_cents + int(-5000, 60000);
      const emissao = diaDe(fim + 1800); const venc = diaDe(fim + 8 * DIA); const pagoEm = diaDe(fim + int(1, 9) * DIA);
      const fat = clonar('invoices', T.fat, { number: ++numFatura, customer_id: c.id, customer_name: c.name, customer_doc: c.doc, contract_id: ctr, contract_number: numero, reservation_id: resv, plate: v.plate, issue_date: emissao, due_date: venc, status: emAberto ? 'emitida' : 'paga', subtotal_cents: total, total_cents: total, paid_at: emAberto ? null : pagoEm, fin_entry_id: null, created_at: fim + 1800, updated_at: fim + 1800 });
      for (const x of T.fit) clonar('invoice_items', x, { invoice_id: fat });
      for (const x of T.fev) clonar('invoice_events', x, { invoice_id: fat, created_at: fim + 1800 });
      const cob = clonar('fin_entries', T.cob, { doc: c.doc, name: c.name, customer_id: c.id, description: `Fatura nº ${numFatura} — LOCADORA EXEMPLO LTDA`, ref: `Fatura ${numFatura}`, amount_cents: total, due_date: venc, status: emAberto ? 'aberto' : 'pago', paid_at: emAberto ? null : pagoEm, paid_cents: emAberto ? null : total, source_ref: `fatura:${fat}`, plate: v.plate, created_at: fim + 1800, updated_at: fim + 1800 });
      d.prepare('UPDATE invoices SET fin_entry_id = ? WHERE id = ?').run(cob, fat);
      if (emAberto) { cont.faturas_em_aberto++; } else if (T.mov) clonar('fin_movements', T.mov, { date: pagoEm, amount_cents: total, fin_entry_id: cob, description: `Recebimento: Fatura nº ${numFatura} · ${c.name}`.slice(0, 200), created_at: fim + 2 * DIA });
      for (const L of T.lanc) { const e = clonar('acc_entries', L.e, { number: ++numLanc, date: emissao, source_id: L.e.source_id == null ? null : fat, source_key: L.e.source_key ? `${L.e.source_key}#c${fat}` : null, created_at: fim + 1800, updated_at: fim + 1800, posted_at: L.e.posted_at ? fim + 1800 : null }); for (const l of L.linhas) clonar('acc_lines', l, { entry_id: e }); cont.lancamentos_contabeis++; }
    }
    // ---- oficina, multas e abastecimentos
    for (let i = 0; i < N.os; i++) {
      const t = inicioPeriodo + Math.floor(((i + rnd()) / N.os) * (fimPeriodo - inicioPeriodo)); const v = carros[int(0, carros.length - 1)]; const dia = diaDe(t); const fim = diaDe(t + 2 * DIA);
      const aberta = t > fimPeriodo - 10 * DIA && rnd() < 0.5;
      let pagar = null;
      if (T.osPagar && !aberta) pagar = clonar('fin_entries', T.osPagar, { amount_cents: T.osPagar.amount_cents + int(0, 90000), due_date: diaDe(t + 20 * DIA), status: rnd() < 0.9 ? 'pago' : 'aberto', paid_at: diaDe(t + 20 * DIA), source_ref: `${T.osPagar.source_ref || 'os'}#c${i}`, plate: v.plate, created_at: t, updated_at: t });
      const os = clonar('fleet_work_orders', T.os, { number: ++numOs, vehicle_id: v.id, plate: v.plate, opened_date: dia, started_date: dia, finished_date: aberta ? null : fim, status: aberta ? 'em_execucao' : T.os.status, fin_entry_id: pagar, created_at: t, updated_at: t + 2 * DIA, submitted_at: t, approved_at: t });
      for (const x of T.osi) clonar('fleet_work_order_items', x, { work_order_id: os, created_at: t });
      for (const x of T.ose) clonar('fleet_work_order_events', x, { work_order_id: os, at: t });
      for (const a of audOs) aud(a, t, os);
      cont.os++;
    }
    for (let i = 0; i < N.multas; i++) {
      const t = inicioPeriodo + Math.floor(((i + rnd()) / N.multas) * (fimPeriodo - inicioPeriodo)); const v = carros[int(0, carros.length - 1)]; const c = clientes[int(0, clientes.length - 1)];
      clonar('fleet_fines', T.multa, { plate: v.plate, vehicle_id: v.id, ait: `AIT-CARGA-${String(i + 1).padStart(6, '0')}`, infraction_date: diaDe(t), notified_at: diaDe(t + 15 * DIA), payment_due: diaDe(t + 45 * DIA), customer_id: rnd() < 0.7 ? c.id : null, customer_name: c.name, doc: c.doc, created_at: t + 15 * DIA, updated_at: t + 15 * DIA });
      cont.multas++;
    }
    for (let i = 0; i < N.abastecimentos; i++) {
      const t = inicioPeriodo + Math.floor(((i + rnd()) / N.abastecimentos) * (fimPeriodo - inicioPeriodo)); const v = carros[int(0, carros.length - 1)];
      if (T.abast) { clonar('fleet_fuelings', T.abast, { vehicle_id: v.id, plate: v.plate, date: diaDe(t), km: 1000 + i, dedupe_key: null, created_at: t, updated_at: t }); cont.abastecimentos++; }
    }
    // ---- conversas do WhatsApp, com mensagens e atendimentos (gravadas direto: não há WhatsApp no ensaio)
    const insChat = d.prepare("INSERT OR IGNORE INTO chats (id, phone, name, status, assigned_to, last_message, last_at, unread, doc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const insMsg = d.prepare('INSERT INTO messages (id, chat_id, from_me, user_id, type, body, ts, author, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const insTk = d.prepare('INSERT INTO tickets (chat_id, opened_at, first_response_at, first_response_user, closed_at, closed_by, assigned_to) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const falas = ['Bom dia! Gostaria de alugar um carro para o fim de semana.', 'Claro! Para quais datas e qual categoria?', 'De sexta a domingo, um carro popular.', 'Temos o Onix disponível. A diária sai por R$ 165,00.', 'Pode ser. Quais documentos preciso levar?', 'CNH válida e um comprovante de endereço.', 'Combinado, obrigado!', 'Nós que agradecemos. Até sexta!'];
    for (let i = 0; i < N.conversas; i++) {
      const c = clientes[i % clientes.length]; const fone = `5565${String(900000000 + i * 7).slice(0, 9)}`; const jid = `${fone}@s.whatsapp.net`;
      const ultimo = fimPeriodo - Math.floor(rnd() * (fimPeriodo - inicioPeriodo) * (i < 600 ? 0.01 : 1));
      const status = i < 40 ? 'fila' : i < 400 ? 'atendimento' : 'fechada'; const dono = quem[i % quem.length];
      insChat.run(jid, fone, c.name, status, status === 'fila' ? null : dono, falas[(N.mensagensPorConversa - 1) % falas.length], ultimo, status === 'fila' ? 2 : 0, c.doc);
      const comeco = ultimo - N.mensagensPorConversa * 900;
      for (let m = 0; m < N.mensagensPorConversa; m++) { const deMim = m % 2; insMsg.run(`CARGA${i.toString(36)}X${m.toString(36)}`, jid, deMim, deMim ? dono : null, 'text', falas[m % falas.length], comeco + m * 900, deMim ? 'Pessoa Navegação' : null, deMim ? 'read' : null); cont.mensagens++; }
      insTk.run(jid, comeco, comeco + 600, dono, status === 'fechada' ? ultimo : null, status === 'fechada' ? dono : null, status === 'fila' ? null : dono);
      cont.conversas++;
    }
    // ---- anotações na ficha do cliente e histórico de entradas no sistema
    const insNota = d.prepare("INSERT INTO customer_notes (company_id, customer_id, user_id, kind, text, at) VALUES (1, ?, ?, 'nota', ?, ?)");
    for (let i = 0; i < N.notas; i++) { insNota.run(clientes[int(0, clientes.length - 1)].id, quem[int(0, quem.length - 1)], 'Cliente ligou para confirmar a reserva (anotação fictícia do ensaio de carga).', inicioPeriodo + Math.floor(rnd() * (fimPeriodo - inicioPeriodo))); cont.notas++; }
    const insLogin = d.prepare("INSERT INTO login_events (user_id, username, ip, user_agent, ok, at) VALUES (?, ?, '127.0.0.1', 'Mozilla/5.0 Chrome/120.0', 1, ?)");
    for (let i = 0; i < N.acessos; i++) { const k = int(0, quem.length - 1); insLogin.run(quem[k], `nav${String(k + 1).padStart(2, '0')}`, inicioPeriodo + Math.floor(rnd() * (fimPeriodo - inicioPeriodo))); cont.acessos++; }
    // numeração: os próximos números continuam de onde a base parou
    d.prepare('UPDATE entity_numbering SET next_invoice = ? WHERE entity_id = ?').run(numFatura + 1, T.fat.entity_id);
  })();
  d.pragma('wal_checkpoint(TRUNCATE)');
  // sem ANALYZE de propósito: a produção nunca roda ANALYZE, e o plano das consultas tem de ser bom sem estatísticas
  d.close();
  tempos.multiplicar_ms = Math.round(performance.now() - t1);
  const contagens = {};
  const leitura = new Database(path.join(dataDir, 'zapdesk.db'), { readonly: true });
  for (const t of ['customers', 'fleet_vehicles', 'reservation_requests', 'contracts', 'fleet_uses', 'fleet_inspections', 'rent_closings', 'invoices', 'fin_entries', 'fin_movements', 'acc_entries', 'acc_lines', 'fleet_work_orders', 'fleet_fines', 'fleet_fuelings', 'chats', 'messages', 'tickets', 'audit_log', 'customer_notes', 'login_events', 'migr_legacy_docs', 'users']) contagens[t] = leitura.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get().n;
  leitura.close();
  const mb = (f) => { try { return Math.round(fs.statSync(path.join(dataDir, f)).size / 1048576 * 10) / 10; } catch { return 0; } };
  log(`   multiplicação em ${Math.round(tempos.multiplicar_ms / 1000)} s: ${JSON.stringify(cont)}`);
  log(`   banco: ${mb('zapdesk.db')} MB`);
  return { E, pessoas, contagens, criados: cont, moldes: M, tempos, banco_mb: mb('zapdesk.db'), ent, unidade, conta, modelo, itensOk, locacaoCompleta };
  }
}
