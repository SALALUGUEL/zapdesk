// Frota: cadastro por placa, revisão (km/data), vencimentos, saída/devolução, agenda e importação da planilha.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-frota-'));

let db, f, perms;
const ACTOR = { type: 'user', user: { id: 1, role: 'admin' } };
// ---------------------------------------------------------------- .xlsx mínimo (zip "deflate")
function crc32(buf) {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
function zip(files) {
  const parts = []; const central = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, 'utf8'); const data = zlib.deflateRawSync(raw); const nm = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8);
    h.writeUInt32LE(crc32(raw), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc32(raw), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nm, data); central.push(c, nm); off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const col = (i) => String.fromCharCode(65 + i);
function makeXlsx(rows) {
  const shared = []; const idx = new Map();
  const si = (v) => { if (!idx.has(v)) { idx.set(v, shared.length); shared.push(v); } return idx.get(v); };
  const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    if (v === null || v === '') return '';
    const ref = `${col(ci)}${ri + 1}`;
    return typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="s"><v>${si(v)}</v></c>`;
  }).join('')}</row>`).join('');
  return zip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    'xl/workbook.xml': '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Planilha" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${shared.map((s) => `<si><t>${xmlEsc(s)}</t></si>`).join('')}</sst>`,
    'xl/worksheets/sheet1.xml': `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`,
  });
}

const day = (n) => { const d = new Date(`${f.today()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js'); // aplica as migrações, como no servidor
  f = await import('../src/frota/store.js');
  perms = await import('../src/core/permissions.js');
});

test('permissões: atendente vê a frota; editar é opcional', () => {
  const agent = { type: 'user', user: { role: 'agent', permissions: '[]' } };
  assert.equal(perms.can(agent, 'frota.ver'), true);
  assert.equal(perms.can(agent, 'frota.editar'), false);
  assert.equal(perms.can({ type: 'user', user: { role: 'agent', permissions: '["frota.editar"]' } }, 'frota.editar'), true);
  assert.equal(perms.can(ACTOR, 'frota.editar'), true);
});

test('cadastro: placa válida e única; km; revisão chegando e vencimentos', () => {
  assert.throws(() => f.createVehicle(1, ACTOR, { plate: 'AB-12' }), /Placa inválida/);
  const v = f.createVehicle(1, ACTOR, { plate: 'qbt-1a23', brand: 'Fiat', model: 'Strada', year: '2024', km: '45.200',
    last_rev_km: 36000, last_rev_date: day(-30), ipva_due: day(10), insurance_due: day(-2) });
  assert.equal(v.plate, 'QBT1A23');
  assert.equal(v.km, 45200);
  assert.equal(v.status, 'disponivel');
  assert.deepEqual(v.next_revision.km, 46000);
  const kinds = v.alerts.map((a) => `${a.kind}:${a.level}`).sort();
  assert.deepEqual(kinds, ['insurance_due:vencido', 'ipva_due:proximo', 'revisao:proximo']);
  assert.throws(() => f.createVehicle(1, ACTOR, { plate: 'QBT1A23' }), /já está cadastrada/);
  // outra empresa pode ter a mesma placa
  assert.equal(f.createVehicle(2, ACTOR, { plate: 'QBT1A23' }).plate, 'QBT1A23');
});

test('revisão feita atualiza a última revisão e o km; lançamento antigo não volta o hodômetro', () => {
  const id = f.listVehicles(1, { q: 'QBT' })[0].id;
  let v = f.addService(1, ACTOR, id, { kind: 'revisao', date: day(0), km: '46.100', cost: 'R$ 850,00', supplier_name: 'Oficina X' });
  assert.equal(v.last_rev_km, 46100);
  assert.equal(v.last_rev_date, day(0));
  assert.equal(v.km, 46100);
  assert.equal(v.next_revision.km, 56100);
  assert.ok(!v.alerts.some((a) => a.kind === 'revisao'));
  assert.equal(v.cost_total_cents, 85000);
  v = f.addService(1, ACTOR, id, { kind: 'corretiva', date: day(-60), km: 30000, description: 'Troca de embreagem', cost: '1200' });
  assert.equal(v.km, 46100, 'km não volta');
  assert.equal(v.last_rev_km, 46100, 'corretiva não conta como revisão');
  assert.equal(v.cost_total_cents, 85000 + 120000);
  // agendada não soma custo até ser feita
  v = f.addService(1, ACTOR, id, { kind: 'pneus', status: 'agendada', date: day(3), cost: '600' });
  assert.equal(v.cost_total_cents, 205000);
  const sid = v.services.find((s) => s.status === 'agendada').id;
  v = f.updateService(1, ACTOR, sid, { status: 'feita' });
  assert.equal(v.cost_total_cents, 265000);
});

test('saída e devolução: muda a situação, impede duas saídas, atraso vira pendência', () => {
  const id = f.listVehicles(1, { q: 'QBT' })[0].id;
  assert.throws(() => f.startUse(1, ACTOR, id, { kind: 'locacao' }), /com quem/);
  let v = f.startUse(1, ACTOR, id, { kind: 'locacao', customer_name: 'Cliente Teste', start_date: day(-5), end_date: day(-1), km_out: 46200 });
  assert.equal(v.status, 'locado');
  assert.equal(v.with.customer_name, 'Cliente Teste');
  assert.ok(v.alerts.some((a) => a.kind === 'devolucao' && a.level === 'vencido'));
  assert.throws(() => f.startUse(1, ACTOR, id, { kind: 'locacao', customer_name: 'Outro' }), /Registre a devolução/);
  assert.equal(f.fleetSummary(1).devolucoes_atrasadas, 1);
  const ag = f.agenda(1);
  assert.ok(ag.items.some((x) => x.kind === 'devolucao' && x.late));
  const useId = v.with.id;
  assert.throws(() => f.endUse(1, ACTOR, useId, { km_in: 40000 }), /menor que o da saída/);
  v = f.endUse(1, ACTOR, useId, { km_in: '47.000' });
  assert.equal(v.status, 'disponivel');
  assert.equal(v.km, 47000);
  assert.equal(v.with, null);
  assert.throws(() => f.endUse(1, ACTOR, useId, {}), /já foi devolvido/);
});

test('reserva futura deixa o carro reservado e vira saída quando ele sai', () => {
  const id = f.listVehicles(1, { q: 'QBT' })[0].id;
  let v = f.startUse(1, ACTOR, id, { kind: 'reserva', customer_name: 'Reserva Futura', start_date: day(4), end_date: day(8) });
  assert.equal(v.status, 'reservado');
  assert.ok(f.agenda(1).items.some((x) => x.kind === 'saida' && x.date === day(4)));
  v = f.startUse(1, ACTOR, id, { kind: 'locacao', customer_name: 'Reserva Futura', start_date: day(0), end_date: day(8) });
  assert.equal(v.status, 'locado');
  assert.equal(v.uses.filter((u) => !u.returned_at).length, 1, 'a reserva foi fechada');
  f.endUse(1, ACTOR, v.with.id, {});
});

test('importar planilha: acha as colunas pelo título, cria, completa e não baixa km', () => {
  const buf = makeXlsx([
    ['Relatório de veículos'],
    ['Placa', 'Marca', 'Modelo', 'Ano Fab/Mod', 'Cor', 'Renavam', 'KM Atual', 'Situação', 'Filial', 'Vencimento IPVA'],
    ['ABC-1234', 'VW', 'Gol 1.0', '2022/2023', 'Branco', '01234567890', 32150.5, 'Disponível', 'Cuiabá', 46100],
    ['RST2B34', 'Toyota', 'Hilux', '2024', 'Prata', '', '12.300', 'Locado', 'Sinop', '15/03/2027'],
    ['QBT1A23', 'Fiat', 'Strada Freedom', '2024', 'Vermelho', '', 1000, 'Em manutenção', '', ''],
    ['sem placa', 'X', 'Y'],
  ]);
  const prev = f.importVehicles(1, ACTOR, buf, { dryRun: true });
  assert.equal(prev.novos, 2);
  assert.equal(f.listVehicles(1, { q: 'ABC1234' }).length, 0, 'simulação não grava');
  const r = f.importVehicles(1, ACTOR, buf);
  assert.deepEqual([r.lidas, r.novos, r.atualizados, r.sem_placa], [4, 2, 1, 1]);
  const gol = f.listVehicles(1, { q: 'ABC1234' })[0];
  assert.equal(gol.year, 2023);
  assert.equal(gol.km, 32151);
  assert.equal(gol.unit, 'Cuiabá');
  assert.equal(gol.ipva_due, '2026-03-19'); // número de série do Excel
  const hilux = f.listVehicles(1, { q: 'hilux' })[0];
  assert.equal(hilux.status, 'locado');
  assert.equal(hilux.km, 12300);
  assert.equal(hilux.ipva_due, '2027-03-15');
  const strada = f.vehicleDetail(1, f.listVehicles(1, { q: 'QBT' })[0].id);
  assert.equal(strada.model, 'Strada', 'não troca o que já estava preenchido');
  assert.equal(strada.color, 'Vermelho', 'completa o que estava vazio');
  assert.equal(strada.km, 47000, 'km não baixa');
  assert.equal(strada.status, 'manutencao');
  assert.throws(() => f.importVehicles(1, ACTOR, makeXlsx([['Nome', 'Telefone'], ['a', 'b']])), /coluna "Placa"/);
});

test('detalhe mostra solicitações do site com a mesma placa', () => {
  const t = Math.floor(Date.now() / 1000);
  db.prepare(`INSERT INTO portal_requests (company_id, protocol, audience, type, status, plate, summary, access_key_hash, created_at, updated_at)
    VALUES (1, 'SOL-999001', 'cliente', 'manutencao', 'nova', 'rst-2b34', 'Barulho no freio', 'x', ?, ?)`).run(t, t);
  const v = f.vehicleDetail(1, f.listVehicles(1, { q: 'RST' })[0].id);
  assert.equal(v.requests.length, 1);
  assert.equal(v.requests[0].protocol, 'SOL-999001');
});
