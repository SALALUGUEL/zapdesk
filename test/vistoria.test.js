// Vistoria com fotos: checklist, fotos criptografadas, ligação com a saída, comparação saída × devolução e envio ao cliente.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-vistoria-'));

let f, vi;
const ACTOR = { type: 'user', user: { id: 1, role: 'admin' } };
// JPEG mínimo (só o cabeçalho conta para o tipo)
const jpg = (n = 1) => ({ originalname: `f${n}.jpg`, buffer: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]), Buffer.alloc(200, n)]) });
let vid, useId;

before(async () => {
  await import('../src/db.js');
  await import('../src/lion/index.js');
  f = await import('../src/frota/store.js');
  vi = await import('../src/frota/vistoria.js');
  const v = f.createVehicle(1, ACTOR, { plate: 'VIS1A23', brand: 'Renault', model: 'Kwid', km: 10000 });
  vid = v.id;
  useId = f.startUse(1, ACTOR, vid, { customer_name: 'Bruna Costa', phone: '65999995555' }).with.id;
});

test('vistoria vazia é recusada; arquivo que não é foto é recusado', () => {
  assert.throws(() => vi.createInspection(1, ACTOR, vid, { kind: 'saida' }), /checklist ou tire/);
  assert.throws(() => vi.createInspection(1, ACTOR, vid, { kind: 'saida' }, [{ originalname: 'x.txt', buffer: Buffer.from('olá mundo, isto não é foto') }]), /envie foto/);
});

test('saída: checklist, fotos guardadas criptografadas e ligadas à locação em aberto', () => {
  const x = vi.createInspection(1, ACTOR, vid, {
    kind: 'saida', km: '10.050', fuel: '8', customer_name: 'Bruna Costa',
    items: JSON.stringify({ lataria: { s: 'avaria', n: 'risco porta traseira esq.' }, pneus: 'ok', estepe: 'ok', inexistente: 'ok' }),
    positions: JSON.stringify(['frente', 'lateral_esq', 'xyz']),
  }, [jpg(1), jpg(2), jpg(3)]);
  assert.equal(x.use_id, useId);
  assert.equal(x.km, 10050);
  assert.equal(x.fuel_label, 'Cheio');
  assert.deepEqual(x.items.map((i) => i.k), ['lataria', 'pneus', 'estepe']);
  assert.deepEqual(x.photos.map((p) => p.position), ['frente', 'lateral_esq', 'outro']);
  assert.equal(f.vehicleDetail(1, vid).km, 10050, 'km do carro sobe');
  const p = vi.photo(1, x.photos[0].id);
  assert.equal(p.mime, 'image/jpeg');
  assert.deepEqual(p.buffer, jpg(1).buffer);
  const onDisk = fs.readdirSync(path.join(process.env.DATA_DIR, 'vistorias'));
  assert.equal(onDisk.length, 3);
  assert.ok(!fs.readFileSync(path.join(process.env.DATA_DIR, 'vistorias', onDisk[0])).includes(jpg(1).buffer.subarray(0, 8)), 'arquivo não fica legível no disco');
  assert.throws(() => vi.photo(2, x.photos[0].id), /não encontrada/, 'outra empresa não vê');
});

test('devolução compara com a saída: avaria nova, combustível e km rodados', () => {
  const x = vi.createInspection(1, ACTOR, vid, {
    kind: 'devolucao', km: 10850, fuel: 4,
    items: JSON.stringify({ lataria: { s: 'avaria', n: 'risco porta traseira esq.' }, pneus: { s: 'avaria', n: 'pneu dianteiro dir. cortado' }, estepe: 'falta', tapetes: 'ok' }),
  }, [jpg(4)]);
  const c = x.comparison;
  assert.equal(c.previous.kind, 'saida');
  assert.equal(c.km_driven, 800);
  assert.equal(c.fuel_diff, -4);
  assert.deepEqual(c.changes.map((k) => `${k.k}:${k.before}>${k.after}`), ['pneus:OK>Avaria', 'estepe:OK>Falta']);
  assert.equal(c.new_damages, 2);
  const txt = vi.summaryText(x);
  assert.match(txt, /Vistoria de devolução.*VIS1A23.*Km: 10\.850.*Combustível: 1\/2/s);
  assert.match(txt, /Pneus e rodas: Avaria \(pneu dianteiro dir\. cortado\).*Km rodados na locação: 800.*saiu com Cheio, voltou com 1\/2/s);
  assert.equal(vi.listInspections(1, vid).length, 2);
});

test('enviar ao cliente: resumo e fotos no WhatsApp; adicionar fotos depois', async () => {
  const id = vi.listInspections(1, vid)[0].id;
  const out = [];
  const sender = { check: async (p) => `${p}@s.whatsapp.net`, sendText: async (j, t) => out.push(['t', j, t]), sendImage: async (j, b, m, c) => out.push(['i', j, m, c]) };
  const r = await vi.sendToCustomer(1, ACTOR, id, sender);
  assert.equal(r.photos, 1);
  assert.equal(out[0][1], '5565999995555@s.whatsapp.net');
  assert.equal(out[1][0], 'i');
  assert.ok(r.inspection.sent_at);
  const y = vi.addPhotos(1, ACTOR, id, [jpg(5)], { positions: JSON.stringify(['avaria']), photo_notes: JSON.stringify(['pneu cortado']) });
  assert.equal(y.photos.length, 2);
  assert.equal(y.photos[1].note, 'pneu cortado');
});
