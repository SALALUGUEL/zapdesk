// Multas: acha quem estava com o carro, prazo de indicação, avisar o cliente (solicitação do site), condutor e repasse.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-multas-'));

let db, f, m, portal, av;
const ACTOR = { type: 'user', user: { id: 1, role: 'admin', name: 'Admin' } };
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const day = (n) => new Date(Date.parse(`${today()}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const whats = [];

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  f = await import('../src/frota/store.js');
  m = await import('../src/frota/multas.js');
  portal = await import('../src/portal/store.js');
  av = await import('../src/avisos.js');
  portal.setNotifier({ whatsapp: async (phone, text) => { whats.push({ phone, text }); } });
});

test('lançar multa: acha quem estava com o carro e calcula o prazo de 30 dias', () => {
  const v = f.createVehicle(1, ACTOR, { plate: 'MUL1A23', brand: 'Fiat', model: 'Argo' });
  f.startUse(1, ACTOR, v.id, { customer_name: 'Pedro Alves', doc: '529.982.247-25', phone: '65 99999-0001', start_date: day(-40), end_date: day(-30) });
  f.endUse(1, ACTOR, f.vehicleDetail(1, v.id).with.id, { returned_at: day(-30) });
  f.startUse(1, ACTOR, v.id, { customer_name: 'Outra Pessoa', phone: '65 99999-0002', start_date: day(-10), end_date: day(5) });
  assert.throws(() => m.createFine(1, ACTOR, { plate: 'MUL1A23', infraction_date: day(1) }), /futuro/);
  const fine = m.createFine(1, ACTOR, { plate: 'mul-1a23', infraction_date: day(-35), infraction_time: '9:15', ait: 'AB123456', organ: 'DETRAN-MT',
    description: 'Excesso de velocidade até 20%', points: 4, amount: '130,16', notified_at: day(-3) });
  assert.equal(fine.customer_name, 'Pedro Alves');
  assert.equal(fine.doc, '52998224725');
  assert.equal(fine.indication_due, day(27));
  assert.equal(fine.infraction_time, '09:15');
  assert.equal(fine.amount_cents, 13016);
  assert.equal(fine.status, 'recebida');
  assert.equal(fine.vehicle.plate, 'MUL1A23');
  assert.throws(() => m.createFine(1, ACTOR, { plate: 'MUL1A23', infraction_date: day(-35), ait: 'ab123456' }), /mesmo número|já existe/i);
  // durante a locação em aberto
  assert.equal(m.whoHadIt(1, 'MUL1A23', day(-2)).customer_name, 'Outra Pessoa');
  assert.equal(m.whoHadIt(1, 'MUL1A23', day(-20)), null, 'carro estava na locadora');
  assert.equal(f.vehicleDetail(1, v.id).fines.length, 1);
});

test('avisar o cliente abre a solicitação de multa com protocolo e manda no WhatsApp', async () => {
  const fine = m.listFines(1, { q: 'AB123456' })[0];
  const r = await m.askCustomer(1, ACTOR, fine.id, portal.staffCreateRequest);
  assert.match(r.protocol, /^SOL-\d{6}$/);
  assert.equal(r.notified, true);
  assert.equal(r.fine.status, 'aguardando_condutor');
  assert.equal(r.fine.request.protocol, r.protocol);
  assert.match(whats.at(-1).text, new RegExp(r.protocol));
  const req = db.prepare('SELECT * FROM portal_requests WHERE id = ?').get(r.fine.portal_request_id);
  assert.equal(req.type, 'multa');
  assert.equal(req.plate, 'MUL1A23');
  const ev = db.prepare("SELECT text FROM portal_events WHERE request_id = ? AND kind = 'criada'").get(req.id);
  assert.match(ev.text, /Excesso de velocidade.*4 pontos/s);
  assert.match(ev.text, /R\$\s?130,16/);
  await assert.rejects(m.askCustomer(1, ACTOR, fine.id, portal.staffCreateRequest), /já foi avisado/);
});

test('condutor informado → indicada; repasse; prazo vencendo vira alerta', () => {
  const id = m.listFines(1, { q: 'AB123456' })[0].id;
  assert.throws(() => m.updateFine(1, ACTOR, id, { driver_cpf: '111.111.111-11' }), /CPF do condutor inválido/);
  let x = m.updateFine(1, ACTOR, id, { driver_name: 'Pedro Alves', driver_cpf: '529.982.247-25', driver_cnh: '01234567890' });
  assert.equal(x.status, 'condutor_informado');
  x = m.updateFine(1, ACTOR, id, { status: 'indicada', charge: 'cobrar' });
  assert.equal(x.indicated_at, today());
  assert.equal(m.finesSummary(1).a_cobrar_cents, 13016);
  // outra multa sem cliente, com prazo em 3 dias
  const y = m.createFine(1, ACTOR, { plate: 'MUL1A23', infraction_date: day(-20), indication_due: day(3) });
  assert.equal(y.customer_name, null);
  assert.equal(y.alert.level, 'proximo');
  assert.equal(m.finesSummary(1).prazo_vencendo, 1);
  assert.equal(f.fleetSummary(1).multas_prazo, 1);
  assert.equal(m.listFines(1, { alert: 'sim' }).length, 1);
  assert.equal(m.listFines(1, { status: 'abertas' }).length, 1);
});

test('aviso automático lembra o cliente do prazo da multa', async () => {
  const z = m.createFine(1, ACTOR, { plate: 'MUL1A23', infraction_date: day(-34), indication_due: day(4) });
  await m.askCustomer(1, ACTOR, z.id, portal.staffCreateRequest, { customer_name: 'Pedro Alves', phone: '65999990001', doc: '52998224725' });
  const list = (await av.pending()).filter((p) => p.kind === 'multa_prazo');
  assert.equal(list.length, 1);
  assert.match(list[0].body, /placa MUL1A23 termina em \*\d{2}\/\d{2}\/\d{4}\*.*SOL-\d{6}/s);
});
