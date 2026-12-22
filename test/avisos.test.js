// Avisos automáticos: quem recebe cada aviso, texto preenchido, uma vez por caso, horário, SAIR e números sem WhatsApp.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-avisos-'));

let db, av, f;
const ACTOR = { type: 'user', user: { id: 1, role: 'admin' } };
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const day = (n) => new Date(Date.parse(`${today()}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const sent = [];
const fake = { connected: () => true, check: async (p) => (p.endsWith('0000') ? null : `${p}@s.whatsapp.net`), optedOut: (jid) => jid.startsWith('5565977770001'), send: async (jid, text) => { sent.push({ jid, text }); } };
// meio-dia em Cuiabá = 16h UTC
const noon = () => Math.floor(Date.parse(`${today()}T16:00:00Z`) / 1000);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  av = await import('../src/avisos.js');
  f = await import('../src/frota/store.js');
  av.setSender(fake);
});

test('configuração: valida horário, dias e texto; texto igual ao padrão não é gravado', () => {
  assert.throws(() => av.saveAvisosSettings({ hour_start: 20, hour_end: 10 }), /depois do início/);
  assert.throws(() => av.saveAvisosSettings({ kinds: { cnh_vencendo: { days: 0 } } }), /dias entre 1 e 90/);
  const s = av.saveAvisosSettings({ enabled: true, hour_start: 8, hour_end: 19, kinds: { cnh_vencendo: { enabled: true, days: 15 }, aniversario: { enabled: true, message: av.KINDS.aniversario.msg } } });
  assert.equal(s.enabled, true);
  assert.equal(s.kinds.cnh_vencendo.days, 15);
  assert.equal(s.kinds.aniversario.enabled, true);
  assert.equal(s.kinds.devolucao_amanha.enabled, true, 'devolução vem ligado por padrão');
});

test('quem recebe: devolução amanhã, revisão do carro locado, CNH, aniversário e solicitação esperando', async () => {
  const v = f.createVehicle(1, ACTOR, { plate: 'AVS1A23', brand: 'VW', model: 'Polo', km: 49500, last_rev_km: 40000, last_rev_date: day(-100) });
  f.startUse(1, ACTOR, v.id, { customer_name: 'maria souza', phone: '65 99999-1234', start_date: day(-3), end_date: day(1), km_out: 49500 });
  const t = Math.floor(Date.now() / 1000);
  db.prepare(`INSERT INTO customers (company_id, type, name, phone, cnh_expires, birth_date, created_at, updated_at) VALUES
    (1, 'pf', 'JOSÉ LIMA', '5565988881111', ?, ?, ?, ?), (1, 'pf', 'Ana Paula', '5565977770001', NULL, ?, ?, ?), (1, 'pf', 'Sem Zap', '5565911110000', ?, NULL, ?, ?)`)
    // 189: o José NÃO faz aniversário hoje em nenhum dia do ano (nasceu num dia a 180 dias de hoje). Era '1980-01-01' fixo:
    // em todo 1º de janeiro ele também recebia o aviso de aniversário e o teste falhava o dia inteiro.
    .run(day(10), `1980-${day(180).slice(5)}`, t, t, `1990-${today().slice(5)}`, t, t, day(5), t, t);
  db.prepare(`INSERT INTO portal_requests (company_id, protocol, audience, type, status, name, phone, access_key_hash, created_at, updated_at, last_public_at)
    VALUES (1, 'SOL-AV0001', 'cliente', 'segunda_via', 'aguardando_cliente', 'Carlos', '65988882222', 'x', ?, ?, ?)`).run(t - 10 * 86400, t - 5 * 86400, t - 5 * 86400);
  const list = await av.pending();
  const kinds = list.map((p) => p.kind).sort();
  assert.deepEqual(kinds, ['aniversario', 'cnh_vencendo', 'cnh_vencendo', 'devolucao_amanha', 'revisao_cliente', 'solicitacao_aguardando']);
  const dev = list.find((p) => p.kind === 'devolucao_amanha');
  assert.equal(dev.phone, '5565999991234');
  assert.match(dev.body, /Olá, Maria!.*\*VW Polo\* \(placa AVS1A23\).*\*\d{2}\/\d{2}\/\d{4}\*/s);
  assert.match(list.find((p) => p.kind === 'revisao_cliente').body, /50\.000 km/);
  assert.match(list.find((p) => p.kind === 'cnh_vencendo' && p.name === 'JOSÉ LIMA').body, /Olá, José!/);
  assert.match(list.find((p) => p.kind === 'solicitacao_aguardando').body, /SOL-AV0001.*5 dias.*acompanhar\?p=SOL-AV0001/s);
});

test('envio: fora do horário não manda; no horário manda uma vez só, pula SAIR e número sem WhatsApp', async () => {
  const late = Math.floor(Date.parse(`${today()}T23:30:00Z`) / 1000); // 19h30 em Cuiabá
  assert.deepEqual(await av.runAvisos({ t: late, delayMs: [0, 0] }), { skipped: 'horario' });
  const r = await av.runAvisos({ t: noon(), delayMs: [0, 0] });
  assert.deepEqual(r, { enviados: 4, falhas: 0, pulados: 2 });
  assert.equal(sent.length, 4);
  const log = av.recentNotices();
  assert.equal(log.find((x) => x.name === 'Ana Paula').error, 'pediu para não receber mensagens');
  assert.equal(log.find((x) => x.name === 'Sem Zap').error, 'número sem WhatsApp');
  assert.deepEqual(await av.runAvisos({ t: noon(), delayMs: [0, 0] }), { enviados: 0, falhas: 0, pulados: 0 }, 'não repete');
  assert.equal((await av.pending()).length, 0);
});

test('nova data de devolução gera novo aviso; desligado não manda nada', async () => {
  const use = db.prepare("SELECT id FROM fleet_uses WHERE customer_name = 'maria souza'").get();
  db.prepare('UPDATE fleet_uses SET end_date = ? WHERE id = ?').run(day(1), use.id); // mesma data: nada
  assert.equal((await av.pending()).length, 0);
  av.saveAvisosSettings({ kinds: { devolucao_amanha: { days: 2 } } });
  db.prepare('UPDATE fleet_uses SET end_date = ? WHERE id = ?').run(day(2), use.id); // prorrogou
  assert.equal((await av.pending()).filter((p) => p.kind === 'devolucao_amanha').length, 1);
  av.saveAvisosSettings({ enabled: false });
  assert.deepEqual(await av.runAvisos({ t: noon(), delayMs: [0, 0] }), { skipped: 'desligado' });
});
