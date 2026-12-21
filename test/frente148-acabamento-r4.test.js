// Frente 148 (acabamento r4, migrações 148_modelo_foto e 148_os_entrada_prevista):
//  1) dsPrompt/dsEscolher direto (sem os helpers ask/dsAsk que mexiam no DOM do diálogo) e dsForm* no lugar de window.fc;
//  2) foto do MODELO de veículo (Comercial › Tabela de preços) por arquivo cifrado, com o endereço antigo ainda valendo;
//  3) remarcar no calendário da Frota a OS APROVADA ainda não iniciada (entrada prevista), mesmo padrão da 146;
//  4) páginas impressas de contrato e relatório LGPD sem estourar a largura no celular (impressão A4 igual). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f148-'));
let db, cal, mf, catalog, backup, ordens, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const precos = U(2, 'agent', 1, '["precos.gerenciar","reservas.ver"]');
const atendente = U(3); // padrão: vê reservas/catálogo, não edita preços nem OS
const oficina = U(4, 'agent', 1, '["manutencao.ver","manutencao.editar","frota.ver"]');
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["manutencao.ver","manutencao.editar","frota.ver"]');
const lion = { type: 'lion' };
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]), Buffer.from('FOTO-SECRETA-DO-MODELO'), Buffer.alloc(64, 7)]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const day = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
let unitA, unitB, c1, c2, cOutra, catId, modelo, modeloLegado, modeloOutra;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  const f = await import('../src/frota/store.js');
  cal = await import('../src/frota/calendario.js');
  mf = await import('../src/lion/modelo-foto.js');
  catalog = await import('../src/lion/catalog.js');
  backup = await import('../src/backup-arquivos.js');
  ordens = await import('../src/frota/ordens.js');
  const { lionRouter } = await import('../src/lion/routes.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2], [6, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `f148u${id}`, c);
  const unit = (name) => Number(db.prepare('INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, ?, 1, 0, 0)').run(name).lastInsertRowid);
  unitA = unit('Centro'); unitB = unit('Aeroporto');
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unitA);
  db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  c1 = f.createVehicle(1, admin, { plate: 'OSA1A48', brand: 'Fiat', model: 'Mobi', category: 'Econômico', unit_id: unitA, km: 1000 });
  c2 = f.createVehicle(1, admin, { plate: 'OSB2B48', brand: 'Fiat', model: 'Argo', category: 'Econômico', unit_id: unitB, km: 2000 });
  cOutra = f.createVehicle(2, outra, { plate: 'OUT1O48', brand: 'VW', model: 'Gol', category: 'Econômico' });
  catId = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name, active, position, daily_cents) VALUES (1, 'F148', 'Frota 148', 1, 0, 10000)").run().lastInsertRowid);
  modelo = catalog.saveModel(1, null, { category_id: catId, brand: 'Fiat', model: 'Cronos 148', year: 2025, daily_cents: 12000, units: 2 });
  modeloLegado = catalog.saveModel(1, null, { category_id: catId, brand: 'Jeep', model: 'Compass 148', year: 2025, daily_cents: 30000, units: 1, photo: 'https://exemplo.com.br/compass.jpg' });
  const catOutra = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name, active, position, daily_cents) VALUES (2, 'F148', 'Outra 148', 1, 0, 10000)").run().lastInsertRowid);
  modeloOutra = catalog.saveModel(2, null, { category_id: catOutra, brand: 'VW', model: 'Polo 148', units: 1 });
  db.prepare("INSERT INTO km_prices (company_id, category_id, model_id, package, price_cents) VALUES (1, ?, 0, '100', 1500)").run(catId);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: precos.user, 3: atendente.user, 4: oficina.user, 5: outra.user, 6: restrito.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/lion', lionRouter({ auth, sendText: async () => {}, recordOutgoing: () => {} }));
  app.use('/api/manutencao', ordens.manutencaoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });
const json = (o) => JSON.stringify(o);
const photoForm = (buf, name = 'modelo.jpg', type = 'image/jpeg') => { const fd = new FormData(); fd.append('file', new Blob([buf], { type }), name); return fd; };
const audits = (action) => db.prepare('SELECT * FROM audit_log WHERE action = ? ORDER BY id').all(action);
const osAprovada = (vid, planned, prev = null, cid = 1, opened = addDays(day(), -5)) => Number(db.prepare(`INSERT INTO fleet_work_orders (company_id, number, vehicle_id, plate, kind, status, problem, opened_date, planned_date, expected_return, approved_at, created_by, created_at, updated_at)
  VALUES (?, (SELECT COALESCE(MAX(number), 0) + 1 FROM fleet_work_orders WHERE company_id = ?), ?, (SELECT plate FROM fleet_vehicles WHERE id = ?), 'corretiva', 'aprovada', 'Troca de embreagem', ?, ?, ?, 1, 1, 0, 0)`).run(cid, cid, vid, vid, opened, planned, prev).lastInsertRowid);

// =========================================================================== 1. diálogos e formulários

const pub = (f) => fs.readFileSync(path.resolve('public', f), 'utf8');
test('148: nenhum módulo tem helper local ask/dsAsk que preenche o diálogo pelo DOM; sure sem mexer em estilo', () => {
  for (const f of fs.readdirSync('public').filter((x) => x.endsWith('.js') && x !== 'ds.js')) {
    const s = pub(f);
    assert.ok(!/const (ask|dsAsk) = \(texto/.test(s), `${f}: ainda tem helper ask/dsAsk`);
    assert.ok(!/\b(ask|dsAsk)\(/.test(s.replace(/\/\/.*$/gm, '')), `${f}: ainda chama ask()/dsAsk()`);
    assert.ok(!/querySelector\('\[data-v\]'\)|dialog\[open\] \[data-v\]/.test(s), `${f}: preenche o campo do diálogo mexendo no DOM`);
    assert.ok(!s.includes("style?.setProperty('white-space', 'pre-line')"), `${f}: ainda força white-space pelo DOM (o ds.css já cuida)`);
  }
  // perguntas com valor, tipo e placeholder passados ao dsPrompt
  assert.match(pub('rh.js'), /dsPrompt\(\{ titulo: TITULO_DLG, texto: 'Data do desligamento \(DD\/MM\/AAAA\):', rotulo: 'Data', valor: new Date\(\)/);
  assert.match(pub('assistencia.js'), /rotulo: 'Minutos', valor: String\(as\.meta\.sla_minutes\), tipo: 'number'/);
  assert.match(pub('migracao.js'), /placeholder: 'IMPORTAR'/);
  // "digite o número/nome" virou lista de escolha
  assert.match(pub('juridico.js'), /dsEscolher\(\{ titulo: TITULO_DLG, texto: 'Resultado do processo:'/);
  assert.match(pub('frota-gestao.js'), /dsEscolher\(\{ titulo: TITULO_DLG, texto: 'Tipo de baixa do veículo:'/);
  assert.match(pub('rh-gestao.js'), /dsEscolher\(\{ titulo: TITULO_DLG, texto: 'Novo avaliador:'/);
});

test('148: rh, jurídico, compras e app chamam as dsForm* direto; window.fc continua como apelido no ds.js', () => {
  for (const f of ['rh.js', 'juridico.js', 'compras.js', 'app.js']) {
    const s = pub(f);
    assert.ok(!/window\.fc\.(campo|secao|validar|erroServidor|ligar)\b/.test(s), `${f}: ainda usa window.fc`);
    assert.ok(/dsFormValidar\(/.test(s) && /dsFormErroServidor\(/.test(s) && /dsFormCampo\b/.test(s), `${f}: sem dsForm*`);
  }
  assert.ok(pub('ds.js').includes('window.fc = {'), 'apelido window.fc mantido');
});

// =========================================================================== 2. foto do modelo

test('148: migração, pasta cifrada no backup e permissão de quem envia', () => {
  const cols = db.prepare('PRAGMA table_info(vehicle_models)').all().map((c) => c.name);
  for (const c of ['photo_file', 'photo_mime', 'photo_size', 'photo_at', 'photo_by', 'photo']) assert.ok(cols.includes(c), c);
  const pasta = backup.FOLDERS.find((x) => x.dir === mf.MODEL_PHOTO_DIR);
  assert.ok(pasta && pasta.cifrado, 'fotos dos modelos no backup, cifradas');
});

test('148: enviar a foto do modelo (JPG) — cifrada no disco, servida pelo servidor, catálogo e cotação usam ela; auditoria', async () => {
  let r = await call(2, `/api/lion/models/${modelo}/foto`, { method: 'POST', body: photoForm(JPG) });
  assert.equal(r.status, 200, await r.clone().text());
  const out = await r.json();
  assert.equal(out.photo_mime, 'image/jpeg');
  assert.match(out.photo_url, new RegExp(`^/api/lion/models/${modelo}/foto\\?v=\\d+$`));
  const row = db.prepare('SELECT * FROM vehicle_models WHERE id = ?').get(modelo);
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, mf.MODEL_PHOTO_DIR, row.photo_file));
  assert.ok(!raw.includes(Buffer.from('FOTO-SECRETA-DO-MODELO')), 'arquivo cifrado no disco');
  r = await call(3, `/api/lion/models/${modelo}/foto`); // quem vê o catálogo vê a foto
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'; sandbox/);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(JPG));
  const cat = catalog.getCatalog(1);
  const m = cat.models.find((x) => x.id === modelo);
  assert.equal(m.photo_url, out.photo_url);
  assert.ok(!('photo_file' in m), 'o nome do arquivo cifrado não sai no catálogo');
  const q = catalog.quoteFromCatalog(1, { model_id: modelo, start_at: Math.floor(Date.now() / 1000) + 86400 * 3, end_at: Math.floor(Date.now() / 1000) + 86400 * 5, km_package: '100' });
  assert.equal(q.vehicle.photo, out.photo_url);
  const a = audits('precos.veiculo_foto').at(-1);
  assert.equal(a.entity_id, String(modelo)); assert.match(a.detail || '', /image\/jpeg/);
});

test('148: endereço antigo continua valendo até enviar arquivo; foto enviada tem prioridade; remover volta ao endereço', async () => {
  let m = catalog.getCatalog(1).models.find((x) => x.id === modeloLegado);
  assert.equal(m.photo_url, 'https://exemplo.com.br/compass.jpg');
  let r = await call(1, `/api/lion/models/${modeloLegado}/foto`);
  assert.equal(r.status, 404, 'sem arquivo: a rota não inventa foto');
  r = await call(1, `/api/lion/models/${modeloLegado}/foto`, { method: 'POST', body: photoForm(JPG) });
  assert.equal(r.status, 200);
  m = catalog.getCatalog(1).models.find((x) => x.id === modeloLegado);
  assert.match(m.photo_url, /^\/api\/lion\/models\//);
  assert.equal(m.photo, 'https://exemplo.com.br/compass.jpg', 'endereço antigo guardado');
  // editar o modelo sem mandar "photo" não apaga o endereço nem a foto
  catalog.saveModel(1, modeloLegado, { daily_cents: 31000 });
  assert.equal(db.prepare('SELECT photo FROM vehicle_models WHERE id = ?').pluck().get(modeloLegado), 'https://exemplo.com.br/compass.jpg');
  r = await call(1, `/api/lion/models/${modeloLegado}/foto`, { method: 'DELETE' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).photo_url, 'https://exemplo.com.br/compass.jpg');
  assert.equal(audits('precos.veiculo_foto_removida').length, 1);
  r = await call(1, `/api/lion/models/${modeloLegado}/foto`, { method: 'DELETE' });
  assert.equal(r.status, 400, 'remover de novo: sem foto');
});

test('148: endereço novo só https://; tipo pelo conteúdo e limite de 5 MB', async () => {
  assert.throws(() => catalog.saveModel(1, modelo, { photo: 'http://inseguro.com/x.jpg' }), /https:\/\//);
  assert.throws(() => catalog.saveModel(1, modelo, { photo: 'javascript:alert(1)' }), /https:\/\//);
  catalog.saveModel(1, modelo, { photo: '' }); // limpar é permitido
  let r = await call(2, `/api/lion/models/${modelo}/foto`, { method: 'POST', body: photoForm(PDF, 'foto.jpg', 'image/jpeg') });
  assert.equal(r.status, 400); assert.equal((await r.json()).code, 'FOTO_INVALIDA');
  r = await call(2, `/api/lion/models/${modelo}/foto`, { method: 'POST', body: photoForm(Buffer.concat([JPG, Buffer.alloc(5 * 1024 * 1024)])) });
  assert.equal(r.status, 400); assert.equal((await r.json()).code, 'FOTO_GRANDE');
  r = await call(2, `/api/lion/models/${modelo}/foto`, { method: 'POST' });
  assert.equal(r.status, 400); assert.equal((await r.json()).code, 'FOTO_OBRIGATORIA');
});

test('148: permissões, isolamento entre empresas e Lion na foto do modelo', async () => {
  let r = await call(3, `/api/lion/models/${modelo}/foto`, { method: 'POST', body: photoForm(JPG) });
  assert.equal(r.status, 403, 'sem precos.gerenciar não envia');
  r = await call(3, `/api/lion/models/${modelo}/foto`, { method: 'DELETE' });
  assert.equal(r.status, 403);
  r = await call(5, `/api/lion/models/${modelo}/foto`); // outra empresa
  assert.equal(r.status, 404);
  r = await call(5, `/api/lion/models/${modelo}/foto`, { method: 'POST', body: photoForm(JPG) });
  assert.equal(r.status, 404);
  r = await call(1, `/api/lion/models/${modeloOutra}/foto`, { method: 'POST', body: photoForm(JPG) });
  assert.equal(r.status, 404, 'modelo de outra empresa = 404');
  assert.throws(() => mf.saveModelPhoto(1, lion, modelo, { buffer: JPG }), (e) => e.status === 403);
  assert.throws(() => mf.removeModelPhoto(1, lion, modelo), (e) => e.status === 403);
  assert.throws(() => mf.readModelPhoto(1, lion, modelo), (e) => e.status === 403);
});

// =========================================================================== 3. remarcar OS aprovada

test('148: OS aprovada com entrada prevista aparece no calendário, móvel; can_os_move só com manutencao.editar', () => {
  const d = day();
  const w = osAprovada(c1.id, addDays(d, 2), addDays(d, 4));
  const x = cal.fleetCalendar(1, oficina, { from: d, days: 10 });
  const ev = x.vehicles.find((v) => v.id === c1.id).events.find((e) => e.detail?.work_order_id === w);
  assert.ok(ev && ev.movable && ev.kind === 'manutencao');
  assert.equal(ev.start, addDays(d, 2)); assert.equal(ev.end, addDays(d, 4));
  assert.equal(ev.detail.os_status, 'aprovada'); assert.equal(ev.detail.date, addDays(d, 2));
  assert.equal(x.can_os_move, true);
  assert.equal(cal.fleetCalendar(1, U(9, 'agent', 1, '["frota.ver"]'), { from: d, days: 10 }).can_os_move, false);
  db.prepare("UPDATE fleet_work_orders SET status = 'cancelada' WHERE id = ?").run(w);
});

test('148: remarcar OS aprovada — de/para, previsão anda junto, histórico e auditoria; MUDOU com data de origem velha', async () => {
  const d = day();
  const w = osAprovada(c1.id, addDays(d, 10), addDays(d, 12));
  let r = await call(4, `/api/manutencao/os/${w}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 15), from: addDays(d, 10) }) });
  assert.equal(r.status, 200, await r.clone().text());
  const out = await r.json();
  assert.equal(out.date, addDays(d, 15)); assert.equal(out.expected_return, addDays(d, 17), 'mesma duração');
  const row = db.prepare('SELECT planned_date, expected_return FROM fleet_work_orders WHERE id = ?').get(w);
  assert.deepEqual(row, { planned_date: addDays(d, 15), expected_return: addDays(d, 17) });
  const a = audits('manutencao.os_remarcada').at(-1);
  const meta = JSON.parse(a.detail || '{}');
  assert.equal(meta.de, addDays(d, 10)); assert.equal(meta.para, addDays(d, 15)); assert.deepEqual(meta.previsao, { de: addDays(d, 12), para: addDays(d, 17) });
  assert.ok(db.prepare('SELECT body FROM fleet_work_order_events WHERE work_order_id = ? ORDER BY id DESC').pluck().get(w).includes('remarcada'));
  // outra pessoa abriu o calendário antes: a data de origem não confere mais
  r = await call(4, `/api/manutencao/os/${w}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 20), from: addDays(d, 10) }) });
  assert.equal(r.status, 409); assert.equal((await r.json()).code, 'MUDOU');
  // passado e antes da abertura recusados
  r = await call(4, `/api/manutencao/os/${w}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, -1), from: addDays(d, 15) }) });
  assert.equal(r.status, 400); assert.equal((await r.json()).code, 'DATA_PASSADA');
  db.prepare("UPDATE fleet_work_orders SET status = 'cancelada' WHERE id = ?").run(w);
});

test('148: conflito no novo período (reserva do carro) — 409 CONFLITO; com forcar remarca e audita o conflito', async () => {
  const d = day();
  const w = osAprovada(c1.id, addDays(d, 3), null);
  db.prepare("INSERT INTO fleet_uses (company_id, vehicle_id, kind, customer_name, start_date, end_date, created_at, updated_at) VALUES (1, ?, 'reserva', 'Cliente Reserva 148', ?, ?, 0, 0)").run(c1.id, addDays(d, 6), addDays(d, 7));
  let r = await call(4, `/api/manutencao/os/${w}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 6), from: addDays(d, 3) }) });
  assert.equal(r.status, 409);
  const e = await r.json(); assert.equal(e.code, 'CONFLITO'); assert.match(e.error, /Cliente Reserva 148/);
  assert.equal(db.prepare('SELECT planned_date FROM fleet_work_orders WHERE id = ?').pluck().get(w), addDays(d, 3), 'não mudou sem confirmar');
  r = await call(4, `/api/manutencao/os/${w}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 6), from: addDays(d, 3), forcar: true }) });
  assert.equal(r.status, 200);
  const meta = JSON.parse(audits('manutencao.os_remarcada').at(-1).detail || '{}');
  assert.equal(meta.forcado, true); assert.ok(meta.conflitos.some((c) => /Cliente Reserva 148/.test(c)));
  db.prepare("UPDATE fleet_work_orders SET status = 'cancelada' WHERE id = ?").run(w);
});

test('148: só OS aprovada e não iniciada; permissão manutencao.editar; escopo de unidade; outra empresa; Lion não remarca', async () => {
  const d = day();
  const w = osAprovada(c2.id, addDays(d, 4)); // carro da unidade B
  let r = await call(3, `/api/manutencao/os/${w}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 5), from: addDays(d, 4) }) });
  assert.equal(r.status, 403, 'sem manutencao.editar');
  r = await call(6, `/api/manutencao/os/${w}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 5), from: addDays(d, 4) }) });
  assert.equal(r.status, 404, 'restrito à unidade A não vê OS da unidade B');
  r = await call(5, `/api/manutencao/os/${w}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 5), from: addDays(d, 4) }) });
  assert.equal(r.status, 404, 'outra empresa');
  assert.throws(() => cal.rescheduleOrder(1, lion, w, { date: addDays(d, 5) }), (e) => e.status === 403);
  const wOutra = osAprovada(cOutra.id, addDays(d, 4), null, 2);
  assert.throws(() => cal.rescheduleOrder(1, admin, wOutra, { date: addDays(d, 5) }), (e) => e.status === 404);
  db.prepare("UPDATE fleet_work_orders SET status = 'em_execucao', started_date = ? WHERE id = ?").run(d, w);
  r = await call(4, `/api/manutencao/os/${w}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 5), from: addDays(d, 4) }) });
  assert.equal(r.status, 409); assert.equal((await r.json()).code, 'SITUACAO_INVALIDA');
  db.prepare("UPDATE fleet_work_orders SET status = 'orcamento', started_date = NULL WHERE id = ?").run(w);
  r = await call(4, `/api/manutencao/os/${w}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 5), from: addDays(d, 4) }) });
  assert.equal(r.status, 409, 'aguardando aprovação também não');
});

test('148: entrada prevista editável na OS (antes de iniciar), auditada de/para; em execução recusa', () => {
  const d = day();
  const w = osAprovada(c1.id, null);
  ordens.updateOrder(1, oficina, w, { planned_date: addDays(d, 8) });
  assert.equal(db.prepare('SELECT planned_date FROM fleet_work_orders WHERE id = ?').pluck().get(w), addDays(d, 8));
  const meta = JSON.parse(audits('manutencao.os_editada').at(-1).detail || '{}');
  assert.deepEqual(meta.entrada_prevista, { de: null, para: addDays(d, 8) });
  assert.throws(() => ordens.updateOrder(1, oficina, w, { planned_date: addDays(d, -30) }), /antes da abertura/);
  db.prepare("UPDATE fleet_work_orders SET status = 'em_execucao' WHERE id = ?").run(w);
  assert.throws(() => ordens.updateOrder(1, oficina, w, { planned_date: addDays(d, 9) }), (e) => e.code === 'SITUACAO_INVALIDA');
  db.prepare("UPDATE fleet_work_orders SET status = 'cancelada' WHERE id = ?").run(w);
});

test('148: tela do calendário — OS aprovada arrastável pela rota da Manutenção; formulário da OS com entrada prevista', () => {
  const s = pub('frota-r2.js');
  assert.match(s, /c\.data\?\.can_os_move && ehOs\(e\)/);
  assert.match(s, /\/api\/manutencao\/os\/\$\{e\.detail\.work_order_id\}\/remarcar/);
  assert.match(s, /body: \{ date: para, from: de, forcar: true \}/);
  const m = pub('manutencao.js');
  assert.match(m, /name="planned_date"/);
  assert.match(m, /planned_date: f\.planned_date\.value/);
});

// =========================================================================== 4. páginas impressas no celular

test('148: contrato e relatório LGPD com regra só de tela para o celular; a impressão A4 continua igual', async () => {
  const k = await import('../src/contracts/store.js');
  assert.match(k.PAGE_CSS, /@media screen and \(max-width: 700px\) \{[^}]*\.ct-page \{ overflow-wrap: anywhere; \}/);
  assert.match(k.PAGE_CSS, /@media print \{ body \{ background: #fff; \} \.ct-bar, \.no-print \{ display: none !important; \} \.ct-page \{ box-shadow: none; margin: 0; padding: 0; max-width: none; \} \}/);
  const lg = fs.readFileSync(path.resolve('src/crm/lgpd.js'), 'utf8');
  assert.match(lg, /@media screen and \(max-width: 640px\) \{[^\n]*table:not\(\.kv\) \{ display: block; max-width: 100%; overflow-x: auto;/);
  assert.match(lg, /@media print \{ body \{ background: #fff; \} \.bar \{ display: none; \} \.page \{ box-shadow: none; margin: 0; max-width: none; padding: 0; \} \}/);
});

test('148: CSP do painel mantém https: só pela foto antiga do modelo, documentado', () => {
  const csp = fs.readFileSync(path.resolve('src/core/csp.js'), 'utf8');
  assert.match(csp, /img-src 'self' data: blob: https:/);
  assert.match(csp, /desde a 148 a foto/);
  // docs/ não entra na imagem Docker (o Dockerfile copia só src, public e test): confere o doc só onde ele existe (CI e dev)
  if (fs.existsSync(path.resolve('docs/SEGURANCA.md'))) {
    const doc = fs.readFileSync(path.resolve('docs/SEGURANCA.md'), 'utf8');
    assert.match(doc, /Avaliação da 148/);
  }
});
