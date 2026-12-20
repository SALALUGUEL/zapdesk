// Frente 141 (SAL FLEET r2, migração 141_frota_foto): foto própria do veículo (arquivo cifrado, limite de tamanho e
// tipo, backup), ações em lote na lista (frota.lote, motivo, auditoria por carro) e calendário de disponibilidade
// futura por carro e por categoria. Permissões, escopo de unidade, isolamento entre empresas e Lion. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f141-'));
let db, f, fl, cal, perms, backup, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const frotista = U(2, 'agent', 1, '["frota.editar"]');
const loteiro = U(3, 'agent', 1, '["frota.editar","frota.lote","reservas.ver"]');
const atendente = U(4); // padrão: só vê a frota
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["frota.editar","frota.lote"]');
const lion = { type: 'lion' };
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]), Buffer.from('FOTO-SECRETA-DO-CARRO'), Buffer.alloc(64, 7)]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const day = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
let unitA, unitB, c1, c2, c3, cOutra;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  f = await import('../src/frota/store.js');
  fl = await import('../src/frota/ficha-lote.js');
  cal = await import('../src/frota/calendario.js');
  perms = await import('../src/core/permissions.js');
  backup = await import('../src/backup-arquivos.js');
  const { frotaRouter } = await import('../src/frota/routes.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2], [6, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `f141u${id}`, c);
  const unit = (name) => Number(db.prepare('INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, ?, 1, 0, 0)').run(name).lastInsertRowid);
  unitA = unit('Centro'); unitB = unit('Aeroporto');
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unitA);
  db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  c1 = f.createVehicle(1, admin, { plate: 'FFA1A11', brand: 'Fiat', model: 'Mobi', category: 'Econômico', unit_id: unitA, km: 1000 });
  c2 = f.createVehicle(1, admin, { plate: 'FFB2B22', brand: 'Fiat', model: 'Mobi', category: 'Econômico', unit_id: unitB, km: 2000 });
  c3 = f.createVehicle(1, admin, { plate: 'FFC3C33', brand: 'Jeep', model: 'Renegade', category: 'SUV', unit_id: unitA, km: 3000 });
  cOutra = f.createVehicle(2, outra, { plate: 'OUT9Z99', brand: 'VW', model: 'Gol', category: 'Econômico' });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: frotista.user, 3: loteiro.user, 4: atendente.user, 5: outra.user, 6: restrito.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/frota', frotaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });
const photoForm = (buf, name = 'carro.jpg', type = 'image/jpeg') => { const fd = new FormData(); fd.append('file', new Blob([buf], { type }), name); return fd; };
const audits = (action) => db.prepare('SELECT * FROM audit_log WHERE action = ? ORDER BY id').all(action);

test('permissão frota.lote: existe, é só de pessoas e não vem no padrão', () => {
  assert.ok(perms.PERMISSIONS['frota.lote']);
  assert.ok(perms.HUMAN_ONLY.has('frota.lote'));
  assert.equal(perms.can(lion, 'frota.lote'), false);
  assert.equal(perms.can(atendente, 'frota.lote'), false);
  assert.equal(perms.can(frotista, 'frota.lote'), false);
  assert.equal(perms.can(admin, 'frota.lote'), true);
});

test('foto própria: envia, fica cifrada em frota-fotos (backup), a ficha sabe que tem; tipo e tamanho conferidos', async () => {
  let r = await call(2, `/api/frota/veiculos/${c1.id}/foto`, { method: 'POST', body: photoForm(JPG) });
  assert.equal(r.status, 200, await r.clone().text());
  const det = f.vehicleDetail(1, c1.id);
  assert.ok(det.photo_at && det.photo_mime === 'image/jpeg');
  const dir = path.join(process.env.DATA_DIR, fl.PHOTO_DIR_NAME);
  const files = fs.readdirSync(dir);
  assert.equal(files.length, 1);
  assert.ok(!fs.readFileSync(path.join(dir, files[0])).includes(Buffer.from('FOTO-SECRETA-DO-CARRO')), 'gravada cifrada');
  assert.ok(backup.FOLDERS.some((x) => x.dir === 'frota-fotos' && x.cifrado));
  // qualquer um que vê a frota baixa a foto
  r = await call(4, `/api/frota/veiculos/${c1.id}/foto`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(JPG));
  // tipo errado (PDF com nome .jpg) e tamanho
  r = await call(2, `/api/frota/veiculos/${c1.id}/foto`, { method: 'POST', body: photoForm(PDF, 'x.jpg') });
  assert.equal(r.status, 400); assert.equal((await r.json()).code, 'FOTO_INVALIDA');
  r = await call(2, `/api/frota/veiculos/${c1.id}/foto`, { method: 'POST', body: photoForm(Buffer.concat([JPG, Buffer.alloc(fl.MAX_VEHICLE_PHOTO)])) });
  assert.equal(r.status, 400); assert.equal((await r.json()).code, 'FOTO_GRANDE');
  // trocar mantém o arquivo antigo (auditoria) e registra
  r = await call(2, `/api/frota/veiculos/${c1.id}/foto`, { method: 'POST', body: photoForm(JPG) });
  assert.equal(r.status, 200);
  assert.equal(fs.readdirSync(dir).length, 2);
  assert.equal(audits('frota.foto_veiculo').length, 2);
});

test('foto: quem só vê não envia nem remove; Lion nunca; outra empresa e outra unidade = 404', async () => {
  let r = await call(4, `/api/frota/veiculos/${c1.id}/foto`, { method: 'POST', body: photoForm(JPG) });
  assert.equal(r.status, 403);
  r = await call(4, `/api/frota/veiculos/${c1.id}/foto`, { method: 'DELETE' });
  assert.equal(r.status, 403);
  assert.throws(() => fl.savePhoto(1, lion, c1.id, { buffer: JPG }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => fl.removePhoto(1, lion, c1.id), { code: 'SEM_PERMISSAO' });
  r = await call(5, `/api/frota/veiculos/${c1.id}/foto`);
  assert.equal(r.status, 404);
  r = await call(5, `/api/frota/veiculos/${c1.id}/foto`, { method: 'POST', body: photoForm(JPG) });
  assert.equal(r.status, 404);
  // restrito à unidade Centro: carro do Aeroporto não existe para ele
  r = await call(6, `/api/frota/veiculos/${c2.id}/foto`, { method: 'POST', body: photoForm(JPG) });
  assert.equal(r.status, 404);
  r = await call(6, `/api/frota/veiculos/${c3.id}/foto`, { method: 'POST', body: photoForm(JPG) });
  assert.equal(r.status, 200);
  // sem foto própria = 404 (a tela usa a da última vistoria)
  r = await call(1, `/api/frota/veiculos/${c2.id}/foto`);
  assert.equal(r.status, 404);
  // remover
  r = await call(2, `/api/frota/veiculos/${c3.id}/foto`, { method: 'DELETE' });
  assert.equal(r.status, 200);
  assert.equal(f.vehicleDetail(1, c3.id).photo_at, null);
  assert.equal(audits('frota.foto_veiculo_removida').length, 1);
});

test('lote: só com frota.lote, motivo obrigatório, auditoria por carro e carros com saída em aberto ficam de fora', async () => {
  let r = await call(2, '/api/frota/veiculos-lote', { method: 'POST', body: JSON.stringify({ ids: [c1.id, c2.id], status: 'manutencao', reason: 'Revisão geral' }) });
  assert.equal(r.status, 403);
  assert.throws(() => fl.bulkUpdate(1, lion, { ids: [c1.id], status: 'manutencao', reason: 'Revisão geral' }), { code: 'SEM_PERMISSAO' });
  r = await call(3, '/api/frota/veiculos-lote', { method: 'POST', body: JSON.stringify({ ids: [c1.id, c2.id], status: 'manutencao', reason: 'x' }) });
  assert.equal((await r.json()).code, 'MOTIVO_OBRIGATORIO');
  r = await call(3, '/api/frota/veiculos-lote', { method: 'POST', body: JSON.stringify({ ids: [c1.id, c2.id], status: 'vendido', reason: 'Vendi todos' }) });
  assert.equal((await r.json()).code, 'STATUS_INVALIDO');
  // c2 com saída em aberto
  db.prepare("INSERT INTO fleet_uses (company_id, vehicle_id, kind, customer_name, start_date, end_date, created_at, updated_at) VALUES (1, ?, 'locacao', 'Maria', ?, ?, 0, 0)").run(c2.id, day(), addDays(day(), 3));
  db.prepare("UPDATE fleet_vehicles SET status = 'locado' WHERE id = ?").run(c2.id);
  r = await call(3, '/api/frota/veiculos-lote', { method: 'POST', body: JSON.stringify({ ids: [c1.id, c2.id, c3.id], status: 'manutencao', reason: 'Lavagem e higienização' }) });
  const out = await r.json();
  assert.equal(r.status, 200, JSON.stringify(out));
  assert.deepEqual(out.alterados.map((x) => x.plate).sort(), ['FFA1A11', 'FFC3C33']);
  assert.equal(out.ignorados.length, 1);
  assert.match(out.ignorados[0].motivo, /saída em aberto/);
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(c1.id), 'manutencao');
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(c2.id), 'locado');
  const a = audits('frota.lote');
  assert.equal(a.length, 2);
  const d = JSON.parse(a[0].detail || '{}');
  assert.equal(d.motivo, 'Lavagem e higienização');
  assert.equal(d.antes.status, 'disponivel');
  assert.equal(d.depois.status, 'manutencao');
  assert.equal(audits('frota.lote_resumo').length, 1);
  // mudar a unidade de vários (e voltar a situação)
  r = await call(1, '/api/frota/veiculos-lote', { method: 'POST', body: JSON.stringify({ ids: [c1.id, c3.id], unit_id: unitB, status: 'disponivel', reason: 'Transferidos para o aeroporto' }) });
  assert.equal(r.status, 200);
  assert.equal(db.prepare('SELECT unit_id FROM fleet_vehicles WHERE id = ?').pluck().get(c3.id), unitB);
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(c3.id), 'disponivel');
});

test('lote: outra empresa e fora da unidade = 404 sem mexer em nada; restrito não escolhe unidade alheia', async () => {
  // voltam ao Centro para o restrito
  db.prepare(`UPDATE fleet_vehicles SET unit_id = ? WHERE id IN (${c1.id}, ${c3.id})`).run(unitA);
  let r = await call(3, '/api/frota/veiculos-lote', { method: 'POST', body: JSON.stringify({ ids: [c1.id, cOutra.id], status: 'manutencao', reason: 'Tentativa misturada' }) });
  assert.equal(r.status, 404);
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(c1.id), 'disponivel');
  r = await call(5, '/api/frota/veiculos-lote', { method: 'POST', body: JSON.stringify({ ids: [c1.id], status: 'manutencao', reason: 'Outra empresa' }) });
  assert.equal(r.status, 404);
  r = await call(6, '/api/frota/veiculos-lote', { method: 'POST', body: JSON.stringify({ ids: [c1.id, c2.id], status: 'manutencao', reason: 'Carro de outra unidade' }) });
  assert.equal(r.status, 404);
  r = await call(6, '/api/frota/veiculos-lote', { method: 'POST', body: JSON.stringify({ ids: [c1.id], unit_id: unitB, reason: 'Mandar para outra unidade' }) });
  assert.equal(r.status, 403);
  r = await call(6, '/api/frota/veiculos-lote', { method: 'POST', body: JSON.stringify({ ids: [c1.id, c3.id], status: 'manutencao', reason: 'Revisão na unidade' }) });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).alterados.length, 2);
});

test('calendário por carro: locação, reserva, manutenção agendada, atraso e conflito; clicável (detalhe)', async () => {
  const d = day();
  db.prepare("UPDATE fleet_vehicles SET status = 'disponivel' WHERE company_id = 1").run();
  db.prepare("INSERT INTO fleet_uses (company_id, vehicle_id, kind, customer_name, start_date, end_date, created_at, updated_at) VALUES (1, ?, 'reserva', 'João', ?, ?, 0, 0)").run(c1.id, addDays(d, 4), addDays(d, 6));
  db.prepare("INSERT INTO fleet_services (company_id, vehicle_id, kind, status, date, created_at, updated_at) VALUES (1, ?, 'revisao', 'agendada', ?, 0, 0)").run(c1.id, addDays(d, 5));
  db.prepare("INSERT INTO fleet_uses (company_id, vehicle_id, kind, customer_name, start_date, end_date, created_at, updated_at) VALUES (1, ?, 'locacao', 'Atrasado', ?, ?, 0, 0)").run(c3.id, addDays(d, -5), addDays(d, -1));
  const r = await call(4, `/api/frota/calendario?from=${d}&days=14`);
  assert.equal(r.status, 200);
  const x = await r.json();
  assert.equal(x.dates.length, 14);
  const v1 = x.vehicles.find((v) => v.id === c1.id);
  assert.ok(v1.events.some((e) => e.kind === 'reserva' && e.start === addDays(d, 4) && e.end === addDays(d, 6) && e.detail.customer_name === 'João'));
  assert.ok(v1.events.some((e) => e.kind === 'manutencao' && e.start === addDays(d, 5)));
  assert.deepEqual(v1.conflicts, [addDays(d, 5)]);
  const v2 = x.vehicles.find((v) => v.id === c2.id);
  assert.ok(v2.events.some((e) => e.kind === 'uso' && e.end === addDays(d, 3) && e.detail.customer_name === 'Maria'));
  const v3 = x.vehicles.find((v) => v.id === c3.id);
  const late = v3.events.find((e) => e.kind === 'uso');
  assert.ok(late.late && late.end === d && late.starts_before);
  assert.ok(!x.vehicles.some((v) => v.plate === 'OUT9Z99'), 'outra empresa não aparece');
  // filtro por categoria e por unidade
  const s = await (await call(4, `/api/frota/calendario?from=${d}&days=7&category=suv`)).json();
  assert.deepEqual(s.vehicles.map((v) => v.plate), ['FFC3C33']);
  const u = await (await call(4, `/api/frota/calendario?from=${d}&days=7&unit_id=${unitB}`)).json();
  assert.deepEqual(u.vehicles.map((v) => v.plate), ['FFB2B22']);
});

test('calendário por categoria: conta uso/reserva/manutenção por dia e os pedidos do Rent ainda sem carro', async () => {
  const d = day();
  // categoria da Tabela de preços com o mesmo nome da categoria dos carros
  const catId = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name, active, position) VALUES (1, 'ECO', 'Econômico', 1, 0)").run().lastInsertRowid);
  const ts = (iso) => Date.parse(`${iso}T10:00:00-04:00`) / 1000;
  db.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, category_id, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, start_at, end_at)
    VALUES (1, 'R-141', 'confirmada', 'atendente', 'Cliente do pedido', ?, '{}', '{}', 'h', 1000, 'user', 0, 0, ?, ?)`).run(catId, ts(addDays(d, 1)), ts(addDays(d, 2)));
  const x = await (await call(4, `/api/frota/calendario?from=${d}&days=5`)).json();
  const eco = x.categories.find((c) => c.name === 'Econômico');
  assert.equal(eco.table_category.id, catId);
  const d1 = eco.cells.find((c) => c.date === addDays(d, 1));
  assert.equal(d1.total, 2);
  assert.equal(d1.uso, 1); // Maria no FFB2B22
  assert.equal(d1.pedidos, 1);
  assert.equal(d1.livre, 0);
  const y = await (await call(3, `/api/frota/calendario?from=${d}&days=5`)).json();
  assert.equal(y.categories.find((c) => c.name === 'Econômico').cells.find((c) => c.date === addDays(d, 1)).pedidos_lista[0].code, 'R-141');
  // o pedido que já saiu com carro não conta duas vezes
  const rid = db.prepare("SELECT id FROM reservation_requests WHERE code = 'R-141'").pluck().get();
  db.prepare('UPDATE fleet_uses SET reservation_id = ? WHERE vehicle_id = ? AND customer_name = ?').run(rid, c2.id, 'Maria');
  const z = await (await call(4, `/api/frota/calendario?from=${d}&days=5`)).json();
  assert.equal(z.categories.find((c) => c.name === 'Econômico').cells.find((c) => c.date === addDays(d, 1)).pedidos, 0);
});

test('calendário: restrito vê só as suas unidades e não escolhe outra; Lion e outra empresa não veem', async () => {
  const d = day();
  const x = await (await call(6, `/api/frota/calendario?from=${d}&days=3`)).json();
  assert.deepEqual(x.vehicles.map((v) => v.plate).sort(), ['FFA1A11', 'FFC3C33']);
  assert.deepEqual(x.units.map((u) => u.id), [unitA]);
  const r = await call(6, `/api/frota/calendario?unit_id=${unitB}`);
  assert.equal(r.status, 404); // unidade alheia não existe para o restrito
  assert.throws(() => cal.fleetCalendar(1, lion, {}), { code: 'SEM_PERMISSAO' });
  const o = await (await call(5, '/api/frota/calendario')).json();
  assert.deepEqual(o.vehicles.map((v) => v.plate), ['OUT9Z99']);
  assert.equal((await call(5, `/api/frota/calendario?unit_id=${unitA}`)).status, 404);
});
