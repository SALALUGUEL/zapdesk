// Testes do Lion cotando no WhatsApp (WhatsApp e IA simulados). Rodar: npm test
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-lion-'));

let db, cat, ten, agent, chats, resv, lion;
let sent = []; let notes = []; let released = []; let menus = []; let nextExtract = null;
const CHAT = '5565988880000@s.whatsapp.net';
const day = 86400;
const ymd = (offsetDays) => new Date(Date.now() - 4 * 3600000 + offsetDays * day * 1000).toISOString().slice(0, 10);
const msg = (body, type = 'text') => ({ body, type });
const chat = () => chats.getChat(CHAT);
const last = () => sent[sent.length - 1];

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cat = await import('../src/lion/catalog.js');
  ten = await import('../src/core/tenancy.js');
  agent = await import('../src/lion/agent.js');
  chats = await import('../src/chats.js');
  resv = await import('../src/lion/reservations.js');
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  cat.saveModel(1, null, { category_id: popular, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000 });
  cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  ten.setCompanySetting(1, 'lion_enabled', '1');
  ten.setCompanySetting(1, 'lion_department_id', 1);
  ten.setCompanySetting(1, 'lion_default_km', '100');
  db.prepare("INSERT OR IGNORE INTO chats (id, phone, name, status) VALUES (?, '5565988880000', 'Joana Cliente', 'fila')").run(CHAT);
  lion = agent.createLion({
    send: async (id, text) => { sent.push(text); },
    extract: async () => { if (nextExtract instanceof Error) throw nextExtract; return nextExtract; },
    note: (id, text) => notes.push(text),
    aiOn: () => true,
    hold: (id, dept) => chats.updateChat(id, { bot_state: 'lion', department_id: dept, status: 'fila', assigned_to: null }),
    release: (id) => { released.push(id); chats.updateChat(id, { bot_state: null }); },
    menu: (id) => { menus.push(id); chats.updateChat(id, { bot_state: 'awaiting' }); },
  });
});
beforeEach(() => { sent = []; notes = []; released = []; menus = []; nextExtract = null; chats.updateChat(CHAT, { bot_state: null, assigned_to: null, status: 'fila' }); agent.endSession(CHAT); });

const slots = (o = {}) => ({ retirada_data: '', retirada_hora: '', devolucao_data: '', devolucao_hora: '', opcao_veiculo: 0, km: '', protecao: '', quer_atendente: false, confirmou: false, ...o });

test('fluxo completo: datas → opções → escolha → resumo → SIM cria pedido aguardando aprovação', async () => {
  assert.equal(await lion.start(chat(), 1), true);
  assert.equal(chat().bot_state, 'lion');
  assert.match(last(), /Lion/);

  nextExtract = slots({ retirada_data: ymd(10), retirada_hora: '09:00', devolucao_data: ymd(15), devolucao_hora: '09:00' });
  assert.equal(await lion.handle(chat(), msg('quero um carro do dia tal ao dia tal')), true);
  assert.match(last(), /\*1\* - Popular — Fiat Mobi/);
  // preço da opção = preço da tabela (nada vem da IA)
  const T0 = Date.parse(`${ymd(10)}T09:00:00-04:00`) / 1000;
  const q = resv.quote(1, { type: 'lion' }, { model_id: 1, start_at: T0, end_at: T0 + 5 * day, km_package: '100' });
  const { brl } = await import('../src/lion/pricing.js');
  assert.ok(last().includes(brl(q.totalCents)), `preço da tabela ${brl(q.totalCents)} na mensagem`);

  assert.equal(await lion.handle(chat(), msg('1')), true);
  assert.match(last(), /Total:/);
  assert.match(last(), /Responda \*SIM\*/);

  assert.equal(await lion.handle(chat(), msg('sim')), true);
  assert.match(last(), /RES-\d{4}-\d{5}/);
  const r = db.prepare("SELECT * FROM reservation_requests WHERE chat_id = ? ORDER BY id DESC").get(CHAT);
  assert.equal(r.status, 'solicitada', 'fica aguardando um funcionário');
  assert.equal(r.origin, 'lion');
  assert.equal(r.approved_version, null);
  assert.equal(r.total_cents, q.totalCents);
  assert.ok(r.customer_id, 'cliente ligado no CRM');
  assert.deepEqual(released, [CHAT], 'volta para a fila da equipe');
  assert.equal(agent.hasSession(CHAT), false);
});

test('pedir ATENDENTE passa para a equipe na hora (sem IA)', async () => {
  await lion.start(chat(), 1);
  nextExtract = new Error('não deveria chamar a IA');
  assert.equal(await lion.handle(chat(), msg('ATENDENTE')), true);
  assert.match(last(), /atendentes/);
  assert.deepEqual(released, [CHAT]);
  assert.equal(agent.hasSession(CHAT), false);
});

test('data no passado e devolução antes da retirada são recusadas', async () => {
  await lion.start(chat(), 1);
  nextExtract = slots({ retirada_data: ymd(-3), devolucao_data: ymd(2) });
  await lion.handle(chat(), msg('dia tal'));
  assert.match(last(), /já passou/);
  nextExtract = slots({ retirada_data: ymd(5), devolucao_data: ymd(3) });
  await lion.handle(chat(), msg('dia tal'));
  assert.match(last(), /depois da retirada/);
});

test('faltando a devolução, o Lion pergunta', async () => {
  await lion.start(chat(), 1);
  nextExtract = slots({ retirada_data: ymd(4), retirada_hora: '08:00' });
  await lion.handle(chat(), msg('quero retirar dia tal'));
  assert.match(last(), /devolução/);
});

test('atendente assumiu: o Lion sai calado', async () => {
  await lion.start(chat(), 1);
  chats.updateChat(CHAT, { assigned_to: 1, status: 'atendimento' });
  sent = [];
  assert.equal(await lion.handle(chat(), msg('oi')), false);
  assert.equal(sent.length, 0);
  assert.equal(agent.hasSession(CHAT), false);
});

test('erro na IA: volta ao menu do robô em vez de inventar (sem passar para a equipe)', async () => {
  await lion.start(chat(), 1);
  nextExtract = new Error('falha de rede');
  assert.equal(await lion.handle(chat(), msg('quero alugar')), true);
  assert.match(last(), /não consegui entender/);
  assert.deepEqual(released, []);
  assert.deepEqual(menus, [CHAT]);
  assert.equal(agent.hasSession(CHAT), false);
});

test('conversa parada há mais de 3 horas: volta ao menu, sem fila', async () => {
  await lion.start(chat(), 1);
  db.prepare('UPDATE lion_sessions SET updated_at = ? WHERE chat_id = ?').run(Math.floor(Date.now() / 1000) - 4 * 3600, CHAT);
  assert.equal(await lion.handle(chat(), msg('oi')), true);
  assert.deepEqual(menus, [CHAT]);
  assert.deepEqual(released, []);
  assert.equal(agent.hasSession(CHAT), false);
});

test('Lion desligado no meio da cotação: volta ao menu, sem fila', async () => {
  await lion.start(chat(), 1);
  ten.setCompanySetting(1, 'lion_enabled', '0');
  try {
    assert.equal(await lion.handle(chat(), msg('oi')), true);
  } finally { ten.setCompanySetting(1, 'lion_enabled', '1'); }
  assert.deepEqual(menus, [CHAT]);
  assert.deepEqual(released, []);
});

test('período acima de 90 dias: volta ao menu, sem passar para a equipe', async () => {
  await lion.start(chat(), 1);
  nextExtract = slots({ retirada_data: ymd(4), retirada_hora: '09:00', devolucao_data: ymd(120), devolucao_hora: '09:00' });
  assert.equal(await lion.handle(chat(), msg('de hoje a quatro meses')), true);
  assert.match(last(), /90 dias/);
  assert.deepEqual(released, []);
  assert.deepEqual(menus, [CHAT]);
});

test('conversa longa demais: volta ao menu depois do limite de mensagens', async () => {
  await lion.start(chat(), 1);
  for (let i = 0; i < 15; i++) {
    nextExtract = slots();
    await lion.handle(chat(), msg('hmm'));
  }
  assert.deepEqual(menus, [CHAT]);
  assert.deepEqual(released, []);
});

test('áudio/foto: pede texto', async () => {
  await lion.start(chat(), 1);
  await lion.handle(chat(), msg(null, 'audio'));
  assert.match(last(), /texto/);
  assert.equal(agent.hasSession(CHAT), true);
});

test('desligado: não começa', async () => {
  ten.setCompanySetting(1, 'lion_enabled', '0');
  assert.equal(await lion.start(chat(), 1), false);
  ten.setCompanySetting(1, 'lion_enabled', '1');
});

test('Lion não pode aprovar o pedido que criou', async () => {
  const r = db.prepare("SELECT id FROM reservation_requests WHERE origin = 'lion' LIMIT 1").get();
  assert.throws(() => resv.decide(1, { type: 'lion' }, r.id, 'aprovar', 'aprovado pelo robô'));
});
