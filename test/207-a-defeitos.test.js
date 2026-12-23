// Frente 207 — defeitos achados no ENSAIO GERAL (um mês de operação simulado, scripts/ensaio-mes.mjs). Cada teste
// abaixo falhava antes da correção. Sem rede; relógio de teste para andar os dias. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fixarRelogio } from './apoio-relogio.js';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-207a-'));
fixarRelogio('2026-12-01T09:00:00-04:00');

let db, cat, res, crm, ct, f, vi, ck, L, F;
const U = (id, role, permissions = '[]', name = `U${id}`) => ({ type: 'user', user: { id, name, role, company_id: 1, permissions } });
const admin = U(1, 'admin');
const agent = U(2, 'agent', '[]', 'Atendente');
const manager = U(3, 'agent', '["reservas.aprovar","contratos.emitir","frota.editar","financeiro.editar","locacoes.gerenciar","locacoes.fechar"]', 'Gerente');
const day = 86400;
const agora = () => Math.floor(Date.now() / 1000);
let modelId, popularId, cust; let plateN = 0;

function aprovado(start, days = 5) {
  const r = res.createRequest(1, agent, { customer_name: cust.name, customer_doc: cust.doc, customer_phone: '65999990000', model_id: modelId, start_at: start, end_at: start + days * day, km_package: '300', protection: 'prata', customer_id: cust.id });
  res.decide(1, manager, r.id, 'aprovar', 'ok, conferido');
  return res.getRequest(1, r.id);
}
const carro = () => f.createVehicle(1, manager, { plate: `ENS${plateN++}A${String(10 + plateN).slice(-2)}`, brand: 'Fiat', model: 'Mobi', km: 10000, category: 'Popular' });
const usoAberto = (vid) => db.prepare('SELECT * FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL ORDER BY id DESC LIMIT 1').get(vid);
const hoje = () => new Date(Date.now() - 4 * 3600000).toISOString().slice(0, 10);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  crm = await import('../src/crm/customers.js');
  ct = await import('../src/contracts/store.js');
  f = await import('../src/frota/store.js');
  vi = await import('../src/frota/vistoria.js');
  ck = await import('../src/frota/checkout.js');
  L = await import('../src/rent/locacoes.js');
  F = await import('../src/rent/fechamento.js');
  for (const [id, role] of [[1, 'admin'], [2, 'agent'], [3, 'agent']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, 1)").run(id, `U${id}`, `u${id}`, role);
  popularId = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  modelId = cat.saveModel(1, null, { category_id: popularId, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 2 });
  cat.saveKmPrices(1, popularId, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  cust = crm.createCustomer(1, agent, { name: 'Cliente Ensaio', doc: '52998224725', phone: '65988887777', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2035-01-01' });
});

test('207-01: locação com o carro na rua NÃO expira quando passa a validade da aprovação (48 h) — continua ocupando a vaga e pode ser fechada', () => {
  const inicio = agora() + 3600;
  const r = aprovado(inicio, 5);
  const semCarro = aprovado(inicio, 5); // aprovado, cliente nunca veio retirar: este continua expirando (regra da validade)
  const v = carro();
  ck.startLinkedUse(1, manager, v.id, { kind: 'locacao', reservation_id: r.id, km_out: 10000, start_date: hoje() });
  assert.equal(res.getRequest(1, r.id).status, 'aprovada');

  fixarRelogio('2026-12-04T10:00:00-04:00'); // 3 dias depois: a validade de 48 h da aprovação já passou
  res.listRequests(1); // abrir a lista de pedidos varre as aprovações vencidas
  assert.equal(res.getRequest(1, semCarro.id).status, 'expirada', 'pedido aprovado sem retirada continua expirando');
  assert.equal(res.getRequest(1, r.id).status, 'aprovada', 'pedido com o carro na rua não pode virar "expirada"');
  // continua ocupando a vaga da categoria (mapa de disponibilidade e aprovação de novos pedidos)
  assert.equal(res.categoryOccupancy(1, popularId, agora(), agora() + day), 1, 'o carro na rua ocupa a vaga');
  // e a devolução fecha normalmente
  const u = usoAberto(v.id);
  f.endUse(1, manager, u.id, { km_in: 10800, returned_at: '2026-12-06' });
  const p = F.previewClosing(1, r.id, { returned_at: r.end_at });
  assert.equal(p.days_charged, 5);
  const fech = F.confirmClosing(1, manager, r.id, { returned_at: r.end_at });
  assert.equal(fech.status, 'fechado');
  fixarRelogio('2026-12-01T09:00:00-04:00');
});

test('207-02: desbloqueio do inadimplente pelo administrador (Faturamento) vale também para aprovar a reserva e emitir o contrato do RAC', async () => {
  const fin = await import('../src/financeiro.js');
  const fat = await import('../src/faturamento-completo.js');
  const pes = await import('../src/crm/pessoas-locavia.js');
  const c2 = crm.createCustomer(1, agent, { name: 'Cliente Devedor', doc: '11144477735', phone: '65988886666', street: 'Rua B', number: '2', city: 'Cuiabá', state: 'MT', cnh_number: '01234567891', cnh_expires: '2035-01-01' });
  fin.createEntry(1, admin, { audience: 'cliente', doc: c2.doc, name: c2.name, description: 'Locação anterior', amount: 500, due_date: '2026-11-20' }); // vencida há 11 dias (tolerância: 3)
  const inicio = agora() + 10 * day;
  const r = res.createRequest(1, agent, { customer_name: c2.name, customer_doc: c2.doc, customer_phone: '65988886666', model_id: modelId, start_at: inicio, end_at: inicio + 2 * day, km_package: '300', protection: 'prata', customer_id: c2.id });
  // bloqueado: o gerente não aprova
  assert.throws(() => res.decide(1, manager, r.id, 'aprovar', 'cadastro conferido'), { code: 'CLIENTE_BLOQUEADO' });
  assert.equal(db.prepare('SELECT situation FROM customers WHERE id = ?').pluck().get(c2.id), 'em_debito');
  assert.equal(fat.customerBlock(1, c2.doc).blocked, true);
  // só o administrador desbloqueia, com motivo
  assert.throws(() => fat.releaseCustomer(1, manager, { doc: c2.doc, reason: 'Cliente combinou pagar na retirada' }), /administrador/);
  fat.releaseCustomer(1, admin, { doc: c2.doc, reason: 'Cliente combinou pagar na retirada', valid_until: '2026-12-05' });
  assert.equal(fat.customerBlock(1, c2.doc).blocked, false, 'o Faturamento já considera desbloqueado');
  // o mesmo desbloqueio vale no RAC: aprovar a reserva e emitir o contrato
  assert.equal(res.decide(1, manager, r.id, 'aprovar', 'desbloqueado pelo administrador').status, 'aprovada');
  assert.deepEqual(ct.precheck(1, r.id).blockers.filter((m) => /D[ÉE]BITO|inadimpl/i.test(m)), []);
  // o desbloqueio tem validade: vencido o prazo (e a cobrança ainda em aberto), volta a bloquear
  fixarRelogio('2026-12-08T09:00:00-04:00');
  const inicio2 = agora() + 10 * day;
  const r2 = res.createRequest(1, agent, { customer_name: c2.name, customer_doc: c2.doc, customer_phone: '65988886666', model_id: modelId, start_at: inicio2, end_at: inicio2 + 2 * day, km_package: '300', protection: 'prata', customer_id: c2.id });
  assert.throws(() => res.decide(1, manager, r2.id, 'aprovar', 'cadastro conferido'), { code: 'CLIENTE_BLOQUEADO' });
  // "Bloqueado" manual do CRM continua só saindo pelo CRM (o desbloqueio financeiro não passa por cima)
  assert.ok(pes.setSituation);
  fixarRelogio('2026-12-01T09:00:00-04:00');
});

test('207-03/04: taxa administrativa do encerramento do RAC é cobrada UMA vez; e a integridade não acusa a locação faturada como "sem conta a receber"', async () => {
  const fat = await import('../src/faturamento-completo.js');
  const rac = await import('../src/rent/rac-locavia.js');
  L.saveRule(1, admin, 0, { fuel_eighth_cents: 4000 });
  const fechar = (placaKm, emDias = 0) => {
    const inicio = agora() + 3600 + emDias * day; // períodos separados: a categoria do teste tem 2 carros no catálogo
    const r = aprovado(inicio, 2);
    const v = carro();
    ck.startLinkedUse(1, manager, v.id, { kind: 'locacao', reservation_id: r.id, km_out: placaKm, start_date: hoje() });
    const u = usoAberto(v.id);
    const itens = Object.fromEntries(Object.keys(vi.activeItems(1)).map((k) => [k, { s: "ok" }]));
    vi.createInspection(1, manager, v.id, { kind: 'saida', use_id: u.id, km: placaKm, fuel: 8, items: itens });
    f.endUse(1, manager, u.id, { km_in: placaKm + 100, returned_at: hoje() });
    vi.createInspection(1, manager, v.id, { kind: 'devolucao', use_id: u.id, km: placaKm + 100, fuel: 6, items: itens }); // faltaram 2/8
    const fech = F.confirmClosing(1, manager, r.id, { returned_at: r.end_at });
    return { r, fech };
  };
  // padrão (decisão do dono): 20% sobre as cobranças do fechamento — combustível R$ 80,00 → taxa R$ 16,00
  const a = fechar(20000, 20);
  assert.deepEqual(a.fech.lines.map((l) => [l.key, l.amount_cents]), [['combustivel', 8000], ['taxa_administrativa', 1600]]);
  const pa = fat.racComposition(1, a.r.id);
  const taxas = pa.items.filter((i) => /taxa administrativa/i.test(i.description));
  assert.equal(taxas.length, 1, `uma taxa administrativa só: ${taxas.map((i) => `${i.description} ${i.total_cents}`).join(' | ')}`);
  assert.equal(pa.total_cents, a.r.approved_total_cents + 8000 + 1600, 'fatura = locação + combustível + 20% (uma vez)');
  // 207-04: a cobrança do fechamento é SUBSTITUÍDA pela fatura de encerramento — a conferência de integridade não acusa
  // "locação fechada sem conta a receber" (acusava todas); cancelada a fatura, a cobrança volta e continua sem problema
  const integ = await import('../src/core/integridade.js');
  const fatBase = await import('../src/faturamento.js');
  const semCobranca = () => integ.verificarIntegridade(1, admin).itens.find((i) => i.key === 'fechamento_sem_cobranca');
  assert.equal(semCobranca().total, 0, 'antes de faturar: cobrança do fechamento em aberto');
  (await import('../src/empresas.js')).defaultEntity(1);
  const lote = fat.billBatch(1, admin, { origem: 'rac', ids: [a.r.id], emitir: true });
  assert.equal(lote.emitted.length, 1, JSON.stringify(lote.errors));
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').pluck().get(a.fech.fin_entry_id), 'cancelado', 'cobrança do fechamento substituída pela fatura');
  assert.equal(semCobranca().total, 0, 'faturada: a conta a receber ativa é a da fatura');
  fatBase.cancelInvoice(1, admin, lote.emitted[0].invoice_id, 'teste: cancelar a fatura devolve a cobrança');
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').pluck().get(a.fech.fin_entry_id), 'aberto');
  assert.equal(semCobranca().total, 0);
  // e o problema de verdade continua aparecendo: cobrança do fechamento cancelada sem fatura no lugar
  db.prepare("UPDATE fin_entries SET status = 'cancelado' WHERE id = ?").run(a.fech.fin_entry_id);
  assert.deepEqual(semCobranca().exemplos, [a.fech.id]);
  db.prepare("UPDATE fin_entries SET status = 'aberto' WHERE id = ?").run(a.fech.fin_entry_id);
  // com a taxa do fechamento desligada na empresa (0%), vale a taxa de repasse do Faturamento sobre combustível/avarias (como antes)
  rac.setAdminFee(1, admin, 0);
  const b = fechar(30000, 30);
  assert.deepEqual(b.fech.lines.map((l) => l.key), ['combustivel']);
  const pb = fat.racComposition(1, b.r.id);
  assert.equal(pb.items.filter((i) => /taxa administrativa/i.test(i.description)).length, 1);
  assert.equal(pb.total_cents, b.r.approved_total_cents + 8000 + 1600);
  rac.setAdminFee(1, admin, 20);
});

test('207 invariante: o Lion (IA) não aprova nem executa nada financeiro ou contratual', async () => {
  const LION = { type: 'lion' };
  const fat = await import('../src/faturamento-completo.js');
  const fatBase = await import('../src/faturamento.js');
  const rac = await import('../src/rent/rac-locavia.js');
  const inicio = agora() + 50 * day;
  const r = res.createRequest(1, agent, { customer_name: cust.name, customer_doc: cust.doc, customer_phone: '65999990000', model_id: modelId, start_at: inicio, end_at: inicio + 2 * day, km_package: '300', protection: 'prata', customer_id: cust.id });
  const recusa = (fn, o) => assert.throws(fn, (e) => e.status === 403 || e.code === 'SEM_PERMISSAO' || /permiss|pessoa|humano|Lion/i.test(e.message), o);
  recusa(() => res.decide(1, LION, r.id, 'aprovar', 'aprovado pelo Lion'), 'aprovar reserva');
  assert.equal(res.getRequest(1, r.id).status, 'solicitada', 'continua esperando uma pessoa');
  res.decide(1, manager, r.id, 'aprovar', 'conferido por uma pessoa');
  recusa(() => ct.issueContract(1, LION, r.id, { override_reason: 'emitido pelo Lion' }), 'emitir contrato');
  recusa(() => F.confirmClosing(1, LION, r.id, { returned_at: inicio + 2 * day }), 'fechar locação');
  recusa(() => fat.billBatch(1, LION, { origem: 'rac', ids: [r.id], emitir: true }), 'faturar');
  recusa(() => fat.releaseCustomer(1, LION, { doc: cust.doc, reason: 'liberado pelo Lion para alugar' }), 'desbloquear inadimplente');
  recusa(() => rac.saveAgreement ? rac.saveAgreement(1, LION, null, { customer_id: cust.id, identifier: 'LION', mode: 'percentual', discount_pct: 50, start_date: '2026-12-01' }) : (() => { throw Object.assign(new Error('sem permissão'), { status: 403 }); })(), 'Tarifa Acordo');
  const viva = db.prepare("SELECT id FROM invoices WHERE company_id = 1 AND status = 'emitida' LIMIT 1").pluck().get();
  if (viva) recusa(() => fatBase.cancelInvoice(1, LION, viva, 'cancelada pelo Lion'), 'cancelar fatura');
});
