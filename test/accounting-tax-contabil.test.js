// Frente SAL ACCOUNTING (migração 097): acordos de dívida na geração contábil (sem divergência falsa e sem receita
// em dobro; só a diferença do acordo vira rascunho), depreciação do carro vendido até a data da venda (mês da venda
// proporcional), baixa do veículo (custo/depreciação/ganho ou perda) como rascunho idempotente, taxa anual → vida
// útil, lote mensal ao escritório (zip registrado, versões, enviado, motivo), permissões, Lion e isolamento.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afastarDaViradaDoDia } from './apoio-relogio.js';

// 189: este arquivo calcula o mês/dia de "hoje" no começo e confere contra o que os módulos calculam depois; se o dia (e o
// mês) virasse no meio, os dois lados ficavam em meses diferentes. Na última meia hora do dia o relógio é atrasado 30 min.
afastarDaViradaDoDia();

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-acc097-'));

let db, ct, lotes, emp, fin, cob, frota, server, base, salId;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["contabil.ver"]');
const contador = U(3, 'agent', 1, '["contabil.ver","contabil.lancar"]');
const fechador = U(4, 'agent', 1, '["contabil.ver","contabil.fechar"]');
const finEditor = U(5, 'agent', 1, '["financeiro.ver","financeiro.editar"]');
const negociador = U(7, 'agent', 1, '["financeiro.ver","financeiro.editar","financeiro.negociar"]');
const outra = U(6, 'admin', 2);
const lion = { type: 'lion' };
const CPF = '52998224725';
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const day = (n, from = today()) => new Date(Date.parse(`${from}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const addMonths = (p, n) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const CUR = today().slice(0, 7);
const acc = (code, cid = 1) => db.prepare('SELECT id FROM acc_accounts WHERE company_id = ? AND code = ?').pluck().get(cid, code);
const linesOf = (entryId) => db.prepare('SELECT a.code, l.debit_cents AS d, l.credit_cents AS c FROM acc_lines l JOIN acc_accounts a ON a.id = l.account_id WHERE l.entry_id = ? AND l.removed_at IS NULL ORDER BY l.position').all(entryId);
const entry = (id) => db.prepare('SELECT * FROM acc_entries WHERE id = ?').get(id);
/** Lê os nomes e conteúdos de um .zip sem compressão (o que o sistema gera). */
function unzip(buf) {
  const out = {}; let i = 0;
  while (buf.readUInt32LE(i) === 0x04034b50) {
    const size = buf.readUInt32LE(i + 18); const nlen = buf.readUInt16LE(i + 26); const xlen = buf.readUInt16LE(i + 28);
    const name = buf.slice(i + 30, i + 30 + nlen).toString('utf8');
    const data = buf.slice(i + 30 + nlen + xlen, i + 30 + nlen + xlen + size);
    assert.equal(zlib.crc32(data) >>> 0, buf.readUInt32LE(i + 14), `CRC de ${name}`);
    out[name] = data; i += 30 + nlen + xlen + size;
  }
  return out;
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  ct = await import('../src/contabilidade.js');
  lotes = await import('../src/contabil-lotes.js');
  emp = await import('../src/empresas.js');
  fin = await import('../src/financeiro.js');
  cob = await import('../src/cobranca.js');
  frota = await import('../src/frota/store.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 2], [7, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  salId = emp.defaultEntity(1).id;
  emp.createEntity(2, outra, { razao: 'Outra Locadora Ltda', cnpj: '11444777000161' });
  ct.seedSuggested(1, contador);
  ct.seedSuggested(2, outra);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: leitor.user, 3: contador.user, 4: fechador.user, 6: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/contabil/lotes', lotes.lotesRouter({ auth }));
  app.use('/api/contabil', ct.contabilRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/contabil`;
});
after(() => { server?.close(); });

test('migrações 097 só adicionam tabelas; de-para sugerido dos acordos', () => {
  for (const t of ['acc_vehicle_disposals', 'acc_export_batches']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t), t);
  for (const m of ['097_contabil_baixa_veiculos', '097_contabil_lotes']) assert.ok(db.prepare('SELECT 1 FROM schema_migrations WHERE id = ?').get(m), m);
  const map = ct.listMappings(1, leitor);
  const flat = JSON.stringify(map);
  assert.match(flat, /acordo_encargos/);
  assert.match(flat, /acordo_descontos/);
});

test('acordo de dívida: original cancelada não vira divergência; parcelas não contam receita; só a diferença vira rascunho', () => {
  const from = `${CUR}-01`;
  const e1 = fin.createEntry(1, finEditor, { audience: 'cliente', doc: CPF, description: 'Locação março', amount: '1000', due_date: day(-20) });
  // 1) a cobrança original gera D Clientes / C Receita
  let g = ct.generate(1, contador, { from, to: today() });
  const orig = g.ids.map(entry).find((x) => x.source_type === 'fin_lancamento' && x.source_id === e1.id);
  assert.ok(orig, 'cobrança original contabilizada');
  ct.postEntry(1, contador, orig.id);
  // 2) acordo com desconto de R$ 100 em 3 parcelas, aprovado por pessoa
  const p = cob.proposeAgreement(1, finEditor, { entry_ids: [e1.id], parcelas: 3, first_due: day(10), desconto: '100' });
  const a = cob.approveAgreement(1, negociador, p.id);
  assert.equal(fin.getEntry(1, e1.id).status, 'cancelado');
  g = ct.generate(1, contador, { from, to: today(), dry: '1' });
  assert.equal(g.divergences.filter((d) => d.id === orig.id).length, 0, 'renegociada não é "cancelada"');
  const parcelasPropostas = g.proposals.filter((x) => x.source_type === 'fin_lancamento' && a.installments.some((i) => i.fin_entry_id === x.source_id));
  assert.equal(parcelasPropostas.length, 0, 'parcelas do acordo não viram receita de novo');
  const prop = g.proposals.find((x) => x.source_type === 'acordo' && x.source_id === a.id);
  assert.ok(prop, 'a diferença do acordo é proposta');
  assert.equal(prop.amount, 10000);
  assert.deepEqual(prop.lines.map((l) => [l.account_code, l.debit_cents, l.credit_cents]), [['3.2.02', 10000, 0], ['1.1.2.01', 0, 10000]], 'desconto: D descontos / C clientes');
  g = ct.generate(1, contador, { from, to: today() });
  const dEntry = g.ids.map(entry).find((x) => x.source_type === 'acordo');
  assert.equal(dEntry.status, 'rascunho');
  assert.equal(dEntry.origin, 'financeiro');
  assert.equal(ct.generate(1, contador, { from, to: today(), dry: '1' }).proposals.filter((x) => x.source_type === 'acordo').length, 0, 'idempotente');
  // 3) quebra do acordo: o saldo (acordo_saldo) também não vira receita
  fin.updateEntry(1, finEditor, a.installments[0].fin_entry_id, { status: 'pago' });
  cob.breakAgreement(1, negociador, a.id, 'parou de pagar');
  g = ct.generate(1, contador, { from, to: today(), dry: '1' });
  assert.equal(g.proposals.filter((x) => x.source_type === 'fin_lancamento' && x.history.includes(a.number)).length, 0, 'saldo da quebra não é receita nova');
  assert.equal(g.divergences.filter((d) => d.id === orig.id || d.id === dEntry.id).length, 0, 'acordo quebrado continua valendo');
});

test('acordo cancelado: a diferença lançada vira divergência; encargos viram D Clientes / C encargos', () => {
  const from = `${CUR}-01`;
  const e2 = fin.createEntry(1, finEditor, { audience: 'cliente', doc: CPF, description: 'Avaria', amount: '500', due_date: day(-5) });
  // encargos: soma manual pelo desconto negativo não existe; simula acordo com total maior (encargos) direto no banco
  const p = cob.proposeAgreement(1, finEditor, { entry_ids: [e2.id], parcelas: 1, first_due: day(5) });
  db.prepare('UPDATE fin_agreements SET encargos_cents = 2500, total_cents = total_cents + 2500 WHERE id = ?').run(p.id);
  db.prepare('UPDATE fin_agreement_installments SET amount_cents = amount_cents + 2500 WHERE agreement_id = ?').run(p.id);
  const a = cob.approveAgreement(1, negociador, p.id);
  const g = ct.generate(1, contador, { from, to: today() });
  const e = g.ids.map(entry).find((x) => x.source_type === 'acordo' && x.source_id === a.id);
  assert.deepEqual(linesOf(e.id), [{ code: '1.1.2.01', d: 2500, c: 0 }, { code: '3.3.01', d: 0, c: 2500 }]);
  ct.postEntry(1, contador, e.id);
  cob.cancelAgreement(1, negociador, a.id, 'cliente pagou à vista');
  const dv = ct.generate(1, contador, { from, to: today(), dry: '1' }).divergences.find((d) => d.id === e.id);
  assert.ok(dv && /acordo foi cancelado/.test(dv.reason), 'pede para estornar');
  assert.equal(dv.action, 'Estorne o lançamento');
});

test('taxa anual de depreciação → vida útil em meses; taxa que não fecha em meses é recusada', () => {
  let s = ct.saveClosingSettings(1, contador, { veic_rate_pct: '20' });
  assert.equal(s.veic_life_months, 60);
  assert.equal(s.veic_rate_pct, '20');
  assert.throws(() => ct.saveClosingSettings(1, contador, { veic_rate_pct: '7' }), { code: 'TAXA_MESES' });
  s = ct.saveClosingSettings(1, contador, { veic_rate_pct: '25' });
  assert.equal(s.veic_life_months, 48);
  assert.throws(() => ct.saveClosingSettings(1, lion, { veic_rate_pct: '20' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ct.saveClosingSettings(1, contador, { veic_asset_account_id: acc('4.1.08') }), { code: 'CONTA_RESULTADO' });
  assert.throws(() => ct.saveClosingSettings(1, contador, { veic_baixa_modo: 'xyz' }), { code: 'MODO_INVALIDO' });
});

test('quota com venda: proporcional no mês da venda, zero depois; acumulada até a venda', () => {
  const base = { purchase_cents: 6000000, purchase_date: '2025-01-10', life: 60, residual_ppm: 0, start: 'mes_compra' };
  assert.equal(ct.vehicleQuota(base, '2025-06'), 100000);
  const sold = { ...base, sale_date: '2025-06-15' };
  assert.equal(ct.vehicleQuota(sold, '2025-05'), 100000);
  assert.equal(ct.vehicleQuota(sold, '2025-06'), 50000, '15 de 30 dias');
  assert.equal(ct.vehicleQuota(sold, '2025-07'), 0);
  assert.equal(ct.vehicleAccumulated(sold, '2025-06'), 5 * 100000 + 50000);
  assert.equal(ct.vehicleAccumulated(sold, '2026-12'), 550000, 'não passa da venda');
  assert.equal(ct.vehicleQuota({ ...base, sale_date: '2024-12-20' }, '2025-01'), 0, 'vendido antes de começar');
});

test('carro vendido: depreciação para na data da venda; baixa como rascunho (modo custo e ganho/perda); idempotente; divergência', () => {
  const P = addMonths(CUR, -1);
  const car = frota.createVehicle(1, admin, { plate: 'VND1A23', brand: 'Fiat', model: 'Mobi', purchase: '50.000,00', purchase_date: `${addMonths(CUR, -4)}-05` });
  const semData = frota.createVehicle(1, admin, { plate: 'VND2B34', brand: 'Fiat', model: 'Uno', purchase: '40.000,00', purchase_date: `${addMonths(CUR, -4)}-05` });
  db.prepare("UPDATE fleet_vehicles SET status = 'vendido' WHERE id = ?").run(semData.id);
  ct.saveClosingSettings(1, contador, { veic_expense_account_id: acc('4.1.06'), veic_accum_account_id: acc('1.2.2.91'), veic_life_months: '50', veic_residual_pct: '0', veic_start: 'mes_compra' });
  // venda no dia 10 do mês passado
  const saleDate = `${P}-10`;
  db.prepare("UPDATE fleet_vehicles SET status = 'vendido', sale_date = ?, sale_cents = 4800000 WHERE id = ?").run(saleDate, car.id);
  const dim = Number(new Date(Date.UTC(Number(P.slice(0, 4)), Number(P.slice(5, 7)), 0)).toISOString().slice(8, 10));
  let r = ct.generateVehicleDepreciation(1, contador, { period: P, dry: '1' });
  const it = r.groups.flatMap((g) => g.items).find((i) => i.plate === 'VND1A23');
  assert.equal(it.amount_cents, Math.round((100000 * 10) / dim), 'proporcional aos dias até a venda');
  assert.equal(it.pro_rata, true);
  assert.ok(r.pending.some((p) => p.plate === 'VND2B34' && /sem a data da venda/.test(p.reason)), 'vendido sem data continua pendente');
  r = ct.generateVehicleDepreciation(1, contador, { period: CUR, dry: '1' });
  assert.ok(!r.groups.flatMap((g) => g.items).some((i) => i.plate === 'VND1A23'), 'depois da venda não deprecia');
  // baixa: sem ajustes completos não gera
  let b = ct.generateVehicleDisposals(1, contador, { dry: '1' });
  assert.ok(b.missing.includes('conta do imobilizado (veículos)'));
  assert.ok(b.pending.some((p) => p.plate === 'VND1A23'));
  ct.saveClosingSettings(1, contador, { veic_asset_account_id: acc('1.2.2.01'), veic_baixa_modo: 'custo', veic_cost_sold_account_id: acc('4.1.08') });
  b = ct.generateVehicleDisposals(1, contador, { dry: '1' });
  const x = b.items.find((i) => i.plate === 'VND1A23');
  const accum = 3 * 100000 + Math.round((100000 * 10) / dim);
  assert.equal(x.accum_cents, accum);
  assert.equal(x.book_cents, 5000000 - accum);
  assert.equal(x.result_cents, 4800000 - (5000000 - accum));
  assert.ok(x.warnings.some((w) => /diferente da calculada/.test(w)), 'avisa que a depreciação não foi gerada mês a mês');
  assert.deepEqual(x.lines.map((l) => [l.account_id, l.debit_cents, l.credit_cents]), [[acc('1.2.2.91'), accum, 0], [acc('4.1.08'), 5000000 - accum, 0], [acc('1.2.2.01'), 0, 5000000]]);
  // modo ganho/perda
  ct.saveClosingSettings(1, contador, { veic_baixa_modo: 'ganho_perda', veic_sale_account_id: acc('1.1.2.04'), veic_gain_account_id: acc('3.3.02'), veic_loss_account_id: acc('5.1.09') });
  b = ct.generateVehicleDisposals(1, contador, {});
  assert.equal(b.created, 1);
  const e = entry(b.ids[0]);
  assert.equal(e.status, 'rascunho');
  assert.equal(e.origin, 'baixa_veiculo');
  assert.equal(e.date, saleDate);
  const gain = 4800000 - (5000000 - accum);
  assert.deepEqual(linesOf(e.id), [{ code: '1.2.2.91', d: accum, c: 0 }, { code: '1.1.2.04', d: 4800000, c: 0 }, { code: '1.2.2.01', d: 0, c: 5000000 }, { code: '3.3.02', d: 0, c: gain }]);
  ct.postEntry(1, contador, e.id);
  b = ct.generateVehicleDisposals(1, contador, { dry: '1' });
  assert.equal(b.items.filter((i) => i.plate === 'VND1A23').length, 0);
  assert.equal(b.already, 1, 'idempotente por carro');
  // venda corrigida na Frota depois → divergência; estorno libera gerar de novo
  db.prepare('UPDATE fleet_vehicles SET sale_cents = 4700000 WHERE id = ?').run(car.id);
  b = ct.generateVehicleDisposals(1, contador, { dry: '1' });
  assert.ok(b.divergences.some((d) => d.plate === 'VND1A23' && /mudou/.test(d.reason)));
  ct.reverseEntry(1, contador, e.id, { reason: 'valor da venda corrigido' });
  b = ct.generateVehicleDisposals(1, contador, {});
  assert.equal(b.created, 1);
  assert.ok(linesOf(b.ids[0]).some((l) => l.code === '1.1.2.04' && l.d === 4700000));
  // perda: venda abaixo do valor contábil → D perda
  const lines = ct.disposalLines({ veic_baixa_modo: 'ganho_perda', veic_accum_account_id: 1, veic_sale_account_id: 2, veic_gain_account_id: 3, veic_loss_account_id: 4, veic_asset_account_id: 5 }, { cost: 1000, accum: 300, book: 700, sale: 500, result: -200 });
  assert.deepEqual(lines.map((l) => [l.account_id, l.debit_cents, l.credit_cents]), [[1, 300, 0], [2, 500, 0], [4, 200, 0], [5, 0, 1000]]);
  // Lion e leitor não geram baixa; outra empresa não enxerga os carros
  assert.throws(() => ct.generateVehicleDisposals(1, lion, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ct.generateVehicleDisposals(1, leitor, {}), { code: 'SEM_PERMISSAO' });
  assert.equal(ct.generateVehicleDisposals(2, outra, { dry: '1' }).items.length, 0);
  const ov = ct.closingOverview(1, leitor, { entity_id: salId });
  assert.equal(ov.vehicles.vendidos_sem_data, 1);
  assert.ok(ov.disposal_modes.custo);
});

test('lote mensal ao escritório: conferência, zip registrado com hash, versão igual não duplica, enviado e nova versão com motivo', async () => {
  const P = CUR;
  ct.createEntry(1, contador, { entity_id: salId, date: today(), history: 'Aluguel do mês', lines: [{ account_id: acc('5.1.04'), debit: '2.000,00' }, { account_id: acc('1.1.1.02'), credit: '2.000,00' }], lancar: '1' });
  assert.throws(() => lotes.generateBatch(1, leitor, { entity_id: salId, period: P }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lotes.generateBatch(1, lion, { entity_id: salId, period: P }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lotes.checkBatch(1, lion, { entity_id: salId, period: P }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lotes.generateBatch(1, contador, { entity_id: salId, period: addMonths(CUR, 1) }), { code: 'PERIODO_FUTURO' });
  lotes.saveOffice(1, contador, { office: 'Agilize' });
  const chk = lotes.checkBatch(1, leitor, { entity_id: salId, period: P });
  assert.equal(chk.office, 'Agilize');
  assert.ok(chk.warnings.some((w) => /não está fechado/.test(w)));
  assert.equal(chk.provisional, true);
  const g1 = lotes.generateBatch(1, fechador, { entity_id: salId, period: P });
  assert.equal(g1.unchanged, false);
  assert.equal(g1.batch.version, 1);
  assert.equal(g1.batch.provisional, true);
  assert.equal(g1.batch.office, 'Agilize');
  assert.equal(g1.batch.debit_cents, g1.batch.credit_cents);
  assert.ok(g1.batch.lines >= 2);
  // mesmo conteúdo → mesma versão
  const g2 = lotes.generateBatch(1, contador, { entity_id: salId, period: P });
  assert.equal(g2.unchanged, true);
  assert.equal(g2.batch.id, g1.batch.id);
  // baixa pela rota: zip com os arquivos e o LEIA-ME
  let res = await fetch(`${base}/lotes/${g1.batch.id}/arquivo.zip`, { headers: { 'x-user': '2' } });
  assert.equal(res.status, 200);
  const files = unzip(Buffer.from(await res.arrayBuffer()));
  for (const n of ['lancamentos.csv', 'lancamentos.xlsx', 'plano_de_contas.csv', 'balancete.csv', 'dre.csv', 'LEIA-ME.txt']) assert.ok(files[n], n);
  const leia = files['LEIA-ME.txt'].toString('utf8');
  assert.match(leia, /PROVISÓRIO/);
  assert.match(leia, /Para: Agilize/);
  assert.match(leia, /confirmação com o contador/); assert.doesNotMatch(leia, /P-18/); // 195: sem o código interno
  const crypto = await import('node:crypto');
  assert.ok(leia.includes(crypto.createHash('sha256').update(files['lancamentos.csv']).digest('hex')), 'hash do CSV no LEIA-ME');
  assert.match(files['lancamentos.csv'].toString('utf8'), /Aluguel do mês/);
  // marcar enviado
  assert.throws(() => lotes.markSent(1, contador, g1.batch.id, {}), { code: 'SEM_CANAL' });
  assert.throws(() => lotes.markSent(1, leitor, g1.batch.id, { via: 'email' }), { code: 'SEM_PERMISSAO' });
  const s = lotes.markSent(1, contador, g1.batch.id, { via: 'portal', note: 'enviado pelo app' });
  assert.equal(s.status, 'enviado');
  assert.throws(() => lotes.markSent(1, contador, g1.batch.id, { via: 'portal' }), { code: 'JA_ENVIADO' });
  // lançamento novo depois do envio → nova versão exige motivo
  ct.createEntry(1, contador, { entity_id: salId, date: today(), history: 'Tarifa bancária', lines: [{ account_id: acc('5.3.02'), debit: '15,00' }, { account_id: acc('1.1.1.02'), credit: '15,00' }], lancar: '1' });
  assert.throws(() => lotes.generateBatch(1, contador, { entity_id: salId, period: P }), { code: 'MOTIVO_NOVA_VERSAO' });
  const g3 = lotes.generateBatch(1, contador, { entity_id: salId, period: P, motivo: 'tarifa lançada depois do envio' });
  assert.equal(g3.batch.version, 2);
  const list = lotes.listBatches(1, leitor, { entity_id: salId, period: P });
  assert.equal(list.find((x) => x.version === 1).status, 'substituido');
  assert.throws(() => lotes.markSent(1, contador, g1.batch.id, { via: 'email' }), { code: 'LOTE_SUBSTITUIDO' });
  assert.ok(!('zip' in list[0]), 'a lista não carrega o arquivo');
  // auditoria
  for (const a of ['contabil.lote_gerado', 'contabil.lote_enviado', 'contabil.lote_baixado']) assert.ok(db.prepare('SELECT 1 FROM audit_log WHERE action = ?').get(a), a);
  // isolamento: outra empresa não vê nem baixa
  assert.deepEqual(lotes.listBatches(2, outra, {}), []);
  assert.throws(() => lotes.batchFile(2, outra, g1.batch.id), { code: 'LOTE_NAO_ENCONTRADO' });
  res = await fetch(`${base}/lotes/${g1.batch.id}/arquivo.zip`, { headers: { 'x-user': '6' } });
  assert.equal(res.status, 404);
  res = await fetch(`${base}/lotes`, { method: 'POST', headers: { 'x-user': '2', 'content-type': 'application/json' }, body: JSON.stringify({ entity_id: salId, period: P }) });
  assert.equal(res.status, 403);
  res = await fetch(`${base}/lotes/conferir?entity_id=${salId}&period=${P}`, { headers: { 'x-user': '2' } });
  assert.equal(res.status, 200);
  res = await fetch(`${base}/fechamento/baixa-veiculos/gerar`, { method: 'POST', headers: { 'x-user': '2', 'content-type': 'application/json' }, body: JSON.stringify({ dry: '1' }) });
  assert.equal(res.status, 403);
});
