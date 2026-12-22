// Frente 176 — acabamentos:
//  • Busca global: abas dos módulos montados por JS (GET /api/busca/abas), por permissão de cada aba; Lion fora;
//    cada aba da lista existe mesmo na tela (arquivo public/*.js).
//  • Financeiro: "parece parcela da apólice" na lista (mesma detecção da 156), por permissão e escopo de unidade.
//  • Reserva: PDF pelo WhatsApp como documento (WhatsApp FAKE, sem rede): só pessoa, nunca o Lion, com confirmação;
//    sem WhatsApp conectado erro claro e nada enviado; histórico, auditoria, escopo de unidade e outra empresa.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-176-acab-'));

let db, B, R, server, base, unA, unB, rid, ridConversa, ridOutraUnid, ridOutra, ridSemFone;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2); // padrão: reservas.ver/criar, frota.ver
const leitor = U(3, 'agent', 1, '["-reservas.criar"]');
const financeiro = U(4, 'agent', 1, '["financeiro.ver","-frota.ver"]'); // vê o Financeiro, não a Frota
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["financeiro.ver","financeiro.editar","frota.editar","reservas.ver","reservas.criar"]');
const gestorFin = U(7, 'agent', 1, '["financeiro.ver","financeiro.editar","frota.editar","financeiro.aprovar_despesas","governanca.ver"]');
const lion = { type: 'lion' };
const now = () => Math.floor(Date.now() / 1000);
const QUOTE = {
  days: 3, km: { package: '100', label: '100 km por dia', perDayCents: 0, cents: 0, franchiseKm: 300 },
  rental: { dailyCents: 15000, cents: 45000 }, discount: { pct: 0, baseCents: 0, cents: 0 }, subtotalCents: 45000,
  protection: { code: 'basica', name: 'Básica', cents: 6000 }, fees: [], feesCents: 0, totalCents: 51000,
  vehicle: { brand: 'Fiat', model: 'Mobi', year: 2025, category: 'Econômico' }, period: { start_at: now() + 86400, end_at: now() + 4 * 86400 }, validity_hours: 24,
};
function resv(code, { unit = null, company = 1, phone = '65999990000', chat = null } = {}) {
  const t = now();
  return Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, customer_name, customer_doc, customer_phone, chat_id, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, start_at, end_at, unit_id)
    VALUES (?, ?, 'aprovada', ?, '52998224725', ?, ?, '{}', ?, 'h', 51000, 'user', ?, ?, ?, ?, ?)`).run(company, code, `Cliente ${code}`, phone, chat, JSON.stringify(QUOTE), t, t, QUOTE.period.start_at, QUOTE.period.end_at, unit).lastInsertRowid);
}
// WhatsApp de mentira
const wa = { on: true, enviados: [], semWhats: new Set(), falha: null };
const fakeWa = {
  connected: () => wa.on,
  check: async (phone) => (wa.semWhats.has(phone) ? null : `${phone}@s.whatsapp.net`),
  sendPdf: async (jid, buffer, name, caption, author) => { if (wa.falha) throw new Error(wa.falha); wa.enviados.push({ jid, buffer, name, caption, author }); return { id: `MSG${wa.enviados.length}` }; },
};

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  B = await import('../src/busca-global.js');
  R = await import('../src/reservas-176.js');
  R.setReservaWhatsapp(fakeWa);
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 1, 'agent'], [5, 2, 'admin'], [6, 1, 'agent'], [7, 1, 'agent']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `a176u${id}`, role, c);
  const t = now();
  const un = (nome, cod) => Number(db.prepare('INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?)').run(nome, cod, t, t).lastInsertRowid);
  unA = un('Cuiabá', 'A176'); unB = un('Várzea Grande', 'B176');
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unA);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  rid = resv('RES-2026-17601', { unit: unA });
  ridConversa = resv('RES-2026-17602', { unit: unA, chat: '5565988887777@s.whatsapp.net' });
  ridOutraUnid = resv('RES-2026-17603', { unit: unB });
  ridOutra = resv('RES-2026-17604', { company: 2 });
  ridSemFone = resv('RES-2026-17605', { unit: unA, phone: null });
  // Frota + apólice + lançamentos (para a sugestão no Financeiro)
  const car = (plate, unit) => Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, unit_id, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Mobi', 'disponivel', ?, 0, 0)").run(plate, unit).lastInsertRowid);
  const vA = car('QAA1A76', unA); const vB = car('QBB2B76', unB);
  const pol = Number(db.prepare(`INSERT INTO fleet_insurance_policies (company_id, scope, policy_number, insurer_name, insurer_doc, start_date, end_date, premium_cents, status, created_by, created_at, updated_at)
    VALUES (1, 'frota', 'AP-176-0001', 'Seguradora Ficticia', '33164021000100', '2026-01-01', '2026-12-31', 240000, 'ativa', 1, 0, 0)`).run().lastInsertRowid);
  for (const v of [vA, vB]) db.prepare('INSERT INTO fleet_insurance_policy_vehicles (policy_id, vehicle_id, added_by, added_at) VALUES (?, ?, 1, 0)').run(pol, v);
  const lanc = (plate, description) => Number(db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, source, plate, visible, created_at, updated_at)
    VALUES (1, 'fornecedor', '11222333000181', 'Fornecedor Ficticio', ?, 24000, '2026-03-10', 'aberto', 'manual', ?, 0, ?, ?)`).run(description, plate, t, t).lastInsertRowid);
  globalThis.L = { segA: lanc('QAA1A76', 'Parcela 3 do seguro da frota'), segB: lanc('QBB2B76', 'Seguro parcela 3'), oficina: lanc('QAA1A76', 'Troca de óleo'), pol, vA };

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: atendente.user, 3: leitor.user, 4: financeiro.user, 5: outra.user, 6: restrito.user, 7: gestorFin.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/busca', B.buscaRouter({ auth }));
  app.use('/api/frente-176', R.frente176Router({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { R.setReservaWhatsapp(null); server?.close(); });
const call = async (user, url, body) => {
  const res = await fetch(base + url, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined, headers: { ...(user ? { 'x-user': String(user) } : {}), ...(body ? { 'content-type': 'application/json' } : {}) } });
  let b = {}; try { b = await res.json(); } catch { b = {}; }
  return { status: res.status, body: b };
};

// ------------------------------------------------------------------ busca: abas dos módulos montados por JS
const abasDe = (r, btn) => r.body.modulos.find((m) => m.btn === btn).abas.map((a) => a.id);

test('busca: abas dos módulos montados por JS vêm por permissão de cada aba (mesma regra da tela)', async () => {
  assert.equal((await call(null, '/busca/abas')).status, 401);
  const adm = await call(1, '/busca/abas');
  assert.equal(adm.status, 200);
  assert.deepEqual(abasDe(adm, '#btnGov'), ['govDec', 'govAcoes', 'govReun', 'govObr', 'govSla', 'govEtica', 'govAvisos', 'govPerm']);
  assert.deepEqual(abasDe(adm, '#btnDesp'), ['dpMinhas', 'dpAprovar', 'dpTodas', 'dpCartoes']);
  assert.deepEqual(abasDe(adm, '#btnEmail'), ['emailBox', 'emailNew', 'emailAcc', 'emailTeam']);
  assert.deepEqual(abasDe(adm, '#btnMig'), ['migLotes', 'migNum', 'migConf', 'migHist', 'm171Conf', 'm171Orig', 'm171Anx']);
  assert.equal(abasDe(adm, '#btnFleet').length, 6); assert.equal(abasDe(adm, '#btnPat170').length, 6);
  const gov = adm.body.modulos.find((m) => m.btn === '#btnGov').abas[0];
  assert.deepEqual(gov, { id: 'govDec', rotulo: '⏳ Minhas decisões', seletor: '[data-govpane="govDec"]' });
  // atendente comum: sem SLA, Avisos, Permissões; sem "Para aprovar"/"Todas"; sem "Contas da equipe"
  const at = await call(2, '/busca/abas');
  assert.deepEqual(abasDe(at, '#btnGov'), ['govDec', 'govAcoes', 'govReun', 'govObr', 'govEtica']);
  assert.deepEqual(abasDe(at, '#btnDesp'), ['dpMinhas', 'dpCartoes']);
  assert.deepEqual(abasDe(at, '#btnEmail'), ['emailBox', 'emailNew', 'emailAcc']);
  // quem aprova despesas e vê a Governança
  const g = await call(7, '/busca/abas');
  assert.deepEqual(abasDe(g, '#btnDesp'), ['dpMinhas', 'dpAprovar', 'dpTodas', 'dpCartoes']);
  assert.ok(abasDe(g, '#btnGov').includes('govSla') && !abasDe(g, '#btnGov').includes('govPerm') && !abasDe(g, '#btnGov').includes('govAvisos'));
  // restrito às suas unidades não tem "Todas / pagar" (como na tela)
  assert.ok(!abasDe(await call(6, '/busca/abas'), '#btnDesp').includes('dpTodas'));
  // o Lion não usa a busca
  assert.throws(() => B.abasDosModulos(1, lion), { status: 403 });
});

test('busca: cada aba da lista existe no arquivo da tela, com o mesmo atributo; e o botão do módulo está no menu', () => {
  const index = fs.readFileSync(path.resolve('public/index.html'), 'utf8');
  const tela = fs.readFileSync(path.resolve('public/busca-global.js'), 'utf8');
  assert.ok(tela.includes('/api/busca/abas'), 'a tela pede as abas ao servidor');
  for (const m of B.ABAS_JS) {
    const src = fs.readFileSync(path.resolve('public', m.arquivo), 'utf8');
    assert.ok(index.includes(`id="${m.btn.slice(1)}"`), `${m.btn} no menu`);
    assert.ok(src.includes(m.attr), `${m.arquivo} usa ${m.attr}`);
    for (const [id, rotulo] of m.abas) {
      assert.ok(src.includes(`'${id}'`) || src.includes(`"${id}"`), `${m.arquivo}: aba ${id}`);
      assert.ok(src.includes(rotulo), `${m.arquivo}: rótulo "${rotulo}"`);
    }
  }
});

// ------------------------------------------------------------------ Financeiro: parece parcela da apólice
test('Financeiro: lançamento com placa e "seguro" vem como "parece parcela da apólice"; oficina não; por permissão', async () => {
  const { L } = globalThis;
  const r = await call(7, '/frente-176/financeiro/sugestoes-apolice');
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.body.sugestoes).map(Number).sort(), [L.segA, L.segB].sort());
  assert.equal(r.body.sugestoes[L.segA].policy_number, 'AP-176-0001');
  assert.match(r.body.sugestoes[L.segA].texto, /Parece parcela do prêmio da apólice AP-176-0001/);
  assert.equal(r.body.pode_ligar, true);
  // quem vê o Financeiro mas não a Frota: sabe que parece parcela, sem o número da apólice e sem ligar
  const f = await call(4, '/frente-176/financeiro/sugestoes-apolice');
  assert.equal(f.status, 200);
  assert.equal(f.body.sugestoes[L.segA].policy_number, null); assert.equal(f.body.sugestoes[L.segA].policy_id, null);
  assert.ok(!JSON.stringify(f.body).includes('AP-176-0001'));
  assert.equal(f.body.pode_ligar, false);
  // restrito à unidade A não vê o carro da unidade B
  const rs = await call(6, '/frente-176/financeiro/sugestoes-apolice');
  assert.deepEqual(Object.keys(rs.body.sugestoes).map(Number), [L.segA]);
  // sem "Financeiro: ver" → 403; outra empresa → vazio; Lion → 403
  assert.equal((await call(2, '/frente-176/financeiro/sugestoes-apolice')).status, 403);
  assert.equal((await call(5, '/frente-176/financeiro/sugestoes-apolice')).body.total, 0);
  assert.throws(() => R.sugestoesApoliceFinanceiro(1, lion), { status: 403 });
  // ligado (pela rota da 156) deixa de ser sugestão
  db.prepare('UPDATE fin_entries SET insurance_policy_id = ? WHERE id = ?').run(L.pol, L.segA);
  assert.deepEqual(Object.keys((await call(7, '/frente-176/financeiro/sugestoes-apolice')).body.sugestoes).map(Number), [L.segB]);
});

// ------------------------------------------------------------------ Reserva: PDF pelo WhatsApp
test('reserva pelo WhatsApp: sem WhatsApp conectado, erro claro em português e nada enviado', async () => {
  wa.on = false;
  const r = await call(2, `/frente-176/reservas/${rid}/whatsapp`, { confirmo: true });
  assert.equal(r.status, 409); assert.equal(r.body.code, 'WHATSAPP_DESCONECTADO');
  assert.match(r.body.error, /WhatsApp não está conectado.*Nada foi enviado/);
  assert.equal(wa.enviados.length, 0);
  assert.equal((await call(2, `/frente-176/reservas/${rid}/whatsapp`)).body.conectado, false);
  wa.on = true;
});

test('reserva pelo WhatsApp: só pessoa com reservas.criar e com confirmação; o Lion nunca; escopo e outra empresa', async () => {
  await assert.rejects(() => R.sendReservationWhatsapp(1, lion, rid, { confirmo: true }), (e) => e.status === 403 && /Lion/.test(e.message));
  await assert.rejects(() => R.sendReservationWhatsapp(1, { type: 'system' }, rid, { confirmo: true }), { status: 403 });
  assert.equal((await call(3, `/frente-176/reservas/${rid}/whatsapp`, { confirmo: true })).status, 403, 'quem só vê não envia');
  assert.equal((await call(2, `/frente-176/reservas/${rid}/whatsapp`, {})).body.code, 'CONFIRMAR');
  assert.equal((await call(6, `/frente-176/reservas/${ridOutraUnid}/whatsapp`, { confirmo: true })).status, 404, 'pedido de outra unidade');
  assert.equal((await call(2, `/frente-176/reservas/${ridOutra}/whatsapp`, { confirmo: true })).status, 404, 'pedido de outra empresa');
  const lic = await call(5, `/frente-176/reservas/${ridOutra}/whatsapp`, { confirmo: true });
  assert.equal(lic.status, 403); assert.equal(lic.body.code, 'WHATSAPP_DA_EMPRESA_PRINCIPAL');
  assert.equal((await call(2, `/frente-176/reservas/${rid}/whatsapp`, { confirmo: true, phone: '123' })).body.code, 'TELEFONE_INVALIDO');
  assert.equal((await call(2, `/frente-176/reservas/${ridSemFone}/whatsapp`, { confirmo: true })).body.code, 'SEM_DESTINO');
  assert.equal(wa.enviados.length, 0);
});

test('reserva pelo WhatsApp: pessoa envia o PDF como documento (telefone do pedido, outro número ou a conversa); histórico e auditoria', async () => {
  const r = await call(2, `/frente-176/reservas/${rid}/whatsapp`, { confirmo: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { ok: true, via: 'telefone', arquivo: 'reserva-RES-2026-17601.pdf' });
  const m = wa.enviados.at(-1);
  assert.equal(m.jid, '5565999990000@s.whatsapp.net');
  assert.ok(m.buffer.subarray(0, 5).toString() === '%PDF-', 'vai o PDF de verdade');
  assert.equal(m.name, 'reserva-RES-2026-17601.pdf'); assert.equal(m.caption, 'Reserva RES-2026-17601'); assert.equal(m.author, 'U2');
  // conversa ligada ao pedido
  const c = await call(2, `/frente-176/reservas/${ridConversa}/whatsapp`, { confirmo: true });
  assert.equal(c.body.via, 'conversa'); assert.equal(wa.enviados.at(-1).jid, '5565988887777@s.whatsapp.net');
  // outro número, digitado pela pessoa
  const o = await call(2, `/frente-176/reservas/${ridConversa}/whatsapp`, { confirmo: true, phone: '(65) 97777-6666' });
  assert.equal(o.body.via, 'telefone'); assert.equal(wa.enviados.at(-1).jid, '5565977776666@s.whatsapp.net');
  const env = db.prepare('SELECT * FROM reservation_whatsapp_sends WHERE request_id = ?').get(rid);
  assert.equal(env.ok, 1); assert.equal(env.message_id, 'MSG1'); assert.equal(env.user_id, 2); assert.equal(env.pdf_sha256.length, 64);
  assert.ok(db.prepare("SELECT 1 FROM reservation_events WHERE request_id = ? AND action = 'whatsapp_pdf_enviado' AND actor_id = '2'").get(rid));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE company_id = 1 AND action = 'reserva.whatsapp_pdf_enviado' AND entity_id = ?").get(String(rid)));
  const info = await call(3, `/frente-176/reservas/${rid}/whatsapp`);
  assert.equal(info.body.pode_enviar, false); assert.equal(info.body.envios.length, 1);
  assert.equal(info.body.envios[0].phone, '•••• 0000', 'número mascarado na lista');
});

test('reserva pelo WhatsApp: número sem WhatsApp e falha do envio ficam registrados e voltam erro claro', async () => {
  const antes = wa.enviados.length;
  wa.semWhats.add('5565911112222');
  const s = await call(2, `/frente-176/reservas/${rid}/whatsapp`, { confirmo: true, phone: '65 91111-2222' });
  assert.equal(s.status, 400); assert.equal(s.body.code, 'SEM_WHATSAPP');
  wa.falha = 'conexão caiu';
  const f = await call(2, `/frente-176/reservas/${rid}/whatsapp`, { confirmo: true });
  assert.equal(f.status, 502); assert.match(f.body.error, /não foi enviado pelo WhatsApp: conexão caiu/);
  wa.falha = null;
  assert.equal(wa.enviados.length, antes);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservation_whatsapp_sends WHERE request_id = ? AND ok = 0').get(rid).n, 2);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'reserva.whatsapp_pdf_falhou'").get());
});
