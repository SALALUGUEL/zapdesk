// Agendamento de manutenção pelo WhatsApp ou pelo chat do site.
// 1) Regras: validações e a conversa, com o banco de verdade e o encaminhamento falso.
// 2) O robô de verdade pelo chat do site: escolha do setor, cancelar, atendente que assume e o caminho do LION FLOW.
//    Sem WhatsApp conectado, o envio real para a equipe falha de propósito: a solicitação continua registrada.
// 3) LGPD: anonimizar o cliente apaga os dados pessoais da solicitação; conversa aberta segura o cliente no prazo de guarda.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ate, estavel } from './apoio-espera.js';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-manut-'));

let db, setSetting, updateChat, createManutencao, simNao, placaValida, kmValido, telefoneValido, destinoJid;
let wc, store, crm, lgpd;
const ACTOR = { type: 'user', user: { id: 7, role: 'admin' } }; // 229: o robô só é editado por administrador (a rota já exigia; agora a função confere)
const SISTEMA = { type: 'system' }; // a rotina de prazo de guarda age como sistema
const ADMIN = { type: 'user', user: { id: 7, role: 'admin' } }; // o relatório do titular é só para administrador
const COMPANY = 1; // o robô usa a empresa 1 (activeFlow)
const WC = { origins: 'https://www.aluguenasal.com.br', color: '#123abc' };
const DEPT = { id: 4, name: 'Agendar manutenção', position: 4 };
const DESTINO = '5567999990000@s.whatsapp.net'; // o número configurado (67 99999-0000) com o 55
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let seq = 0;
let seqVisitante = 0;

before(async () => {
  ({ db, setSetting } = await import('../src/db.js'));
  ({ updateChat } = await import('../src/chats.js'));
  ({ createManutencao, simNao, placaValida, kmValido, telefoneValido, destinoJid } = await import('../src/manutencao.js'));
  wc = await import('../src/webchat.js');
  store = await import('../src/flow/store.js');
  await import('../src/bot.js'); // o robô de verdade (registra o ouvinte das mensagens recebidas)
  await import('../src/lion/index.js'); // aplica as migrações, na mesma ordem do servidor
  crm = await import('../src/crm/customers.js');
  lgpd = await import('../src/crm/lgpd.js');
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role) VALUES (7, 'Ana Souza', 'ana7', 'x', 'agent')").run();
  // situação fixa: 4 setores, o último é o de manutenção e está ligado
  db.prepare('DELETE FROM departments').run();
  db.prepare("INSERT INTO departments (id, name, position, active, intake) VALUES (1, 'Locação', 1, 1, NULL), (2, 'Vendas', 2, 1, NULL), (3, 'Suporte', 3, 1, NULL), (4, 'Agendar manutenção', 4, 1, 'manutencao')").run();
  setSetting('hours_enabled', '0');
  setSetting('lunch_enabled', '0');
  setSetting('welcome_enabled', '0');
  setSetting('msg_dept_chosen', 'Certo! Vou te atender pelo setor {setor}.');
  setSetting('maint_destination', '67 99999-0000');
  wc.saveWebchatSettings({ ...WC, enabled: true });
});

// ---------- ajudantes (regras) ----------

/** Robô com as dependências falsas (o que o cliente recebe e o que a equipe recebe). O banco é o de verdade. */
function montar({ cliente = null } = {}) {
  const h = { sent: [], notes: [], queued: [], forwarded: [], menus: [], falha: null };
  h.bot = createManutencao({
    send: async (_id, text) => { h.sent.push(text); },
    note: (_id, text) => { h.notes.push(text); },
    update: (id, fields) => updateChat(id, fields),
    queue: (id, deptId) => { // como o robô faz: sai do agendamento e entra na fila do setor
      h.queued.push({ id, deptId });
      updateChat(id, { bot_state: null, department_id: deptId, status: 'fila', assigned_to: null });
    },
    menu: async (id) => { h.menus.push(id); },
    forward: async (jid, text) => {
      h.forwarded.push({ jid, text });
      if (h.falha) throw new Error(h.falha);
    },
    cliente: () => cliente, // ficha do CRM ligada à solicitação (nula por padrão)
  });
  return h;
}

/** Conversa que chegou pelo WhatsApp (o número está no endereço da conversa). */
function conversaWhatsApp(fone) {
  seq += 1;
  const numero = fone || `556799${String(seq).padStart(7, '0')}`;
  const id = `${numero}@s.whatsapp.net`;
  db.prepare("INSERT INTO chats (id, phone, name, status, last_at, unread) VALUES (?, ?, ?, 'fila', ?, 0)").run(id, numero, `Cliente ${seq}`, Math.floor(Date.now() / 1000));
  return { id };
}

/** Conversa do chat do site sem telefone: o robô precisa perguntar o número. */
function conversaWeb() {
  seq += 1;
  const id = `w${seq}teste@web`;
  db.prepare("INSERT INTO chats (id, phone, name, status, last_at, unread) VALUES (?, NULL, ?, 'fila', ?, 0)").run(id, `Visitante ${seq}`, Math.floor(Date.now() / 1000));
  return { id };
}

const texto = (body) => ({ type: 'text', body });
const count = (chatId) => db.prepare('SELECT COUNT(*) AS n FROM maintenance_requests WHERE chat_id = ?').get(chatId).n;
const pedido = (chatId) => db.prepare('SELECT * FROM maintenance_requests WHERE chat_id = ?').get(chatId);
const linhaManut = (chatId) => db.prepare('SELECT status, department_id, bot_state, manut_state FROM chats WHERE id = ?').get(chatId);

/** Manda as respostas uma a uma, como o cliente digitaria. */
async function responder(bot, chat, respostas) {
  for (const body of respostas) await bot.handle(chat, texto(body));
}

/** Respostas do começo até o passo do telefone (problema, roda, placa, km, local, nome). */
const ATE_TELEFONE = ['2', 'Luz de alerta acesa no painel', 'sim', 'abc-1d23', '45.320', 'Oficina Centro, Rua A, 10', 'Ana Souza'];

// ---------- regras ----------

test('validações: aceitam o jeito que o cliente escreve e recusam o resto', () => {
  assert.equal(simNao('sim'), true);
  assert.equal(simNao(' SIM! '), true);
  assert.equal(simNao('não'), false);
  assert.equal(simNao('NAO'), false);
  assert.equal(simNao('talvez'), null);

  assert.equal(placaValida('abc1d23'), 'ABC1D23');
  assert.equal(placaValida('ABC-1234'), 'ABC1234');
  assert.equal(placaValida(' abc 1234 '), 'ABC1234');
  assert.equal(placaValida('AB1234'), null);
  assert.equal(placaValida('ABCD123'), null);

  assert.equal(kmValido('45320'), 45320);
  assert.equal(kmValido('45.320'), 45320);
  assert.equal(kmValido('45,320'), 45320);
  assert.equal(kmValido('km 45'), null);
  assert.equal(kmValido('2000001'), null);
  assert.equal(kmValido(''), null);

  assert.equal(telefoneValido('67 99999-0000'), '67999990000');
  assert.equal(telefoneValido('+55 (67) 99999-0000'), '67999990000');
  assert.equal(telefoneValido('5567999990000'), '67999990000');
  assert.equal(telefoneValido('999'), null);

  assert.equal(destinoJid('67 99999-0000'), DESTINO);
  assert.equal(destinoJid('120363012345678901@g.us'), '120363012345678901@g.us');
  assert.equal(destinoJid('isso não é um número'), null);
  assert.equal(destinoJid(''), null);
});

test('conversa completa: do problema ao protocolo, encaminhado para o número configurado', async () => {
  const h = montar();
  const chat = conversaWhatsApp('5567999001234');
  await h.bot.start(chat, DEPT);
  assert.match(h.sent.at(-1), /Qual é o problema\?/);
  assert.equal(linhaManut(chat.id).bot_state, 'manutencao');

  await responder(h.bot, chat, ATE_TELEFONE);
  assert.match(h.sent.at(-1), /podemos usar o WhatsApp \(67\) 99900-1234\?/);
  await responder(h.bot, chat, ['sim']);
  assert.match(h.sent.at(-1), /Está tudo certo\?/);
  assert.match(h.sent.at(-1), /Telefone para contato: \(67\) 99900-1234/);
  await responder(h.bot, chat, ['sim']);

  const p = pedido(chat.id);
  assert.match(p.protocol, /^MNT-\d{6}$/);
  assert.equal(p.category, 'Luz de alerta no painel');
  assert.equal(p.problem, 'Luz de alerta acesa no painel');
  assert.equal(p.plate, 'ABC1D23');
  assert.equal(p.km, 45320);
  assert.equal(p.can_drive, 1);
  assert.equal(p.location, 'Oficina Centro, Rua A, 10');
  assert.equal(p.customer_name, 'Ana Souza');
  assert.equal(p.contact_phone, '67999001234');
  assert.equal(p.department_id, DEPT.id);
  assert.equal(p.forwarded_to, DESTINO);
  assert.equal(p.forward_error, null);

  assert.equal(h.forwarded.length, 1);
  assert.equal(h.forwarded[0].jid, DESTINO);
  const enviado = h.forwarded[0].text;
  assert.ok(enviado.includes(`protocolo *${p.protocol}*`), 'o protocolo vai no texto');
  for (const trecho of ['Ana Souza', '(67) 99900-1234', 'placa ABC1D23 · 45.320 km', 'Luz de alerta no painel', 'Pode rodar com segurança:* sim', 'Oficina Centro, Rua A, 10']) {
    assert.ok(enviado.includes(trecho), `o texto para a equipe traz "${trecho}"`);
  }
  assert.deepEqual(h.queued, [{ id: chat.id, deptId: DEPT.id }]);
  assert.equal(h.notes.at(-1), `Solicitação de manutenção ${p.protocol} registrada. Encaminhada para o número ou grupo configurado.`);
  assert.ok(h.sent.at(-1).includes(`Protocolo: *${p.protocol}*`), 'o cliente recebe o protocolo');

  const c = linhaManut(chat.id);
  assert.equal(c.bot_state, null);
  assert.equal(c.manut_state, null);
  assert.equal(c.status, 'fila');
  assert.equal(c.department_id, DEPT.id);
});

test('NÃO na confirmação recomeça a coleta e não registra nada', async () => {
  const h = montar();
  const chat = conversaWhatsApp();
  await h.bot.start(chat, DEPT);
  await responder(h.bot, chat, [...ATE_TELEFONE, 'sim']);
  assert.match(h.sent.at(-1), /Está tudo certo/);
  await responder(h.bot, chat, ['não']);
  assert.match(h.sent.at(-1), /Tudo bem, vamos recomeçar/);
  assert.match(h.sent.at(-1), /Qual é o problema\?/);
  assert.equal(JSON.parse(linhaManut(chat.id).manut_state).passo, 'categoria');
  assert.equal(count(chat.id), 0);
  assert.deepEqual(h.queued, []);
  assert.deepEqual(h.forwarded, []);
});

test('se o carro não roda, o robô avisa para não usar o veículo e registra isso', async () => {
  const h = montar();
  const chat = conversaWhatsApp();
  await h.bot.start(chat, DEPT);
  await responder(h.bot, chat, ['1', 'Barulho forte ao frear']);
  await responder(h.bot, chat, ['NÃO']);
  assert.match(h.sent.at(-1), /Por segurança, não use o veículo até a avaliação/);
  assert.match(h.sent.at(-1), /Qual é a placa/);
  await responder(h.bot, chat, ['ABC1234', '120000', 'Oficina do Centro', 'Carlos Lima', 'sim', 'sim']);
  assert.equal(pedido(chat.id).can_drive, 0);
  assert.match(h.forwarded[0].text, /Pode rodar com segurança:\* não/);
});

test('quatro respostas que não entendo voltam ao menu do robô, sem passar para a equipe, com o que já foi coletado', async () => {
  const h = montar();
  const chat = conversaWhatsApp();
  await h.bot.start(chat, DEPT);
  await responder(h.bot, chat, ['1', 'Barulho forte ao frear', 'sim']); // agora está na placa
  await responder(h.bot, chat, ['xx', 'ABC', '???', 'nada']);
  assert.deepEqual(h.queued, []);
  assert.deepEqual(h.menus, [chat.id]);
  assert.match(h.notes.at(-1), /interrompido \(parou em "placa"/);
  assert.match(h.notes.at(-1), /categoria: Barulho/);
  assert.match(h.sent.at(-1), /voltar ao menu/);
  assert.equal(count(chat.id), 0);
  assert.equal(linhaManut(chat.id).manut_state, null);
});

test('"cancelar" a qualquer momento devolve o cliente ao menu', async () => {
  const h = montar();
  const chat = conversaWhatsApp();
  await h.bot.start(chat, DEPT);
  await responder(h.bot, chat, ['1', 'Barulho forte ao frear']);
  await h.bot.handle(chat, texto(' Cancelar '));
  assert.deepEqual(h.menus, [chat.id]);
  const c = linhaManut(chat.id);
  assert.equal(c.bot_state, 'awaiting');
  assert.equal(c.department_id, null);
  assert.equal(c.manut_state, null);
  assert.match(h.notes.at(-1), /Cliente cancelou o agendamento de manutenção/);
  assert.equal(count(chat.id), 0);
});

test('se o envio para a equipe falha, o protocolo continua valendo e o motivo fica registrado', async (t) => {
  t.mock.method(console, 'error', () => {});
  const h = montar();
  h.falha = 'WhatsApp desconectado';
  const chat = conversaWhatsApp();
  await h.bot.start(chat, DEPT);
  await responder(h.bot, chat, [...ATE_TELEFONE, 'sim', 'sim']);
  const p = pedido(chat.id);
  assert.match(p.protocol, /^MNT-\d{6}$/);
  assert.equal(p.forwarded_to, null);
  assert.equal(p.forward_error, 'WhatsApp desconectado');
  assert.match(h.notes.at(-1), /Não foi encaminhada: WhatsApp desconectado\./);
  assert.ok(h.sent.at(-1).includes(p.protocol));
  assert.deepEqual(h.queued, [{ id: chat.id, deptId: DEPT.id }]);
});

test('sem número ou grupo configurado, a solicitação é registrada e a equipe vê que não saiu', async () => {
  setSetting('maint_destination', '');
  try {
    const h = montar();
    const chat = conversaWhatsApp();
    await h.bot.start(chat, DEPT);
    await responder(h.bot, chat, [...ATE_TELEFONE, 'sim', 'sim']);
    const p = pedido(chat.id);
    assert.match(p.protocol, /^MNT-\d{6}$/);
    assert.equal(p.forwarded_to, null);
    assert.match(p.forward_error, /nenhum número ou grupo configurado/);
    assert.deepEqual(h.forwarded, []);
    assert.match(h.notes.at(-1), /Não foi encaminhada: nenhum número ou grupo configurado/);
  } finally {
    setSetting('maint_destination', '67 99999-0000');
  }
});

test('foto ou áudio no meio do agendamento: o robô pede resposta em texto e não perde o passo', async () => {
  const h = montar();
  const chat = conversaWhatsApp();
  await h.bot.start(chat, DEPT);
  await responder(h.bot, chat, ['1']); // agora está na descrição
  await h.bot.handle(chat, { type: 'image', body: '' });
  assert.match(h.sent.at(-1), /responda em texto/);
  assert.match(h.sent.at(-1), /Descreva em uma frase/);
  assert.equal(JSON.parse(linhaManut(chat.id).manut_state).passo, 'descricao');
});

test('fora do agendamento o robô não interfere; depois que um atendente assume, ele também se cala', async () => {
  const h = montar();
  const chat = conversaWhatsApp();
  assert.equal(await h.bot.handle(chat, texto('1')), false);
  await h.bot.start(chat, DEPT);
  db.prepare('UPDATE chats SET assigned_to = 7 WHERE id = ?').run(chat.id);
  const antes = h.sent.length;
  assert.equal(await h.bot.handle(chat, texto('2')), false);
  assert.equal(h.sent.length, antes);
});

test('sem telefone de origem, o robô pede o número com DDD e recusa o que não é número', async () => {
  const h = montar();
  const chat = conversaWeb();
  await h.bot.start(chat, DEPT);
  await responder(h.bot, chat, ATE_TELEFONE);
  assert.match(h.sent.at(-1), /Qual número devemos usar para contato/);
  await responder(h.bot, chat, ['sim']);
  assert.match(h.sent.at(-1), /Não reconheci o número/);
  await responder(h.bot, chat, ['(67) 98888-7777']);
  assert.match(h.sent.at(-1), /Telefone para contato: \(67\) 98888-7777/);
});

test('depois do protocolo, as mensagens seguintes não abrem outro agendamento', async () => {
  const h = montar();
  const chat = conversaWhatsApp();
  await h.bot.start(chat, DEPT);
  await responder(h.bot, chat, [...ATE_TELEFONE, 'sim', 'sim']);
  assert.equal(await h.bot.handle(chat, texto('obrigado')), false);
  assert.equal(count(chat.id), 1);
});

test('dois "sim" seguidos (o segundo chega antes de o primeiro terminar) não abrem duas solicitações', async () => {
  const h = montar();
  const chat = conversaWhatsApp();
  await h.bot.start(chat, DEPT);
  await responder(h.bot, chat, [...ATE_TELEFONE, 'sim']);
  assert.match(h.sent.at(-1), /Está tudo certo/);
  await Promise.all([h.bot.handle(chat, texto('sim')), h.bot.handle(chat, texto('sim'))]);
  assert.equal(count(chat.id), 1);
  assert.equal(h.queued.length, 1);
});

// ---------- o robô de verdade, pelo chat do site ----------

/** Abre uma conversa no chat do site, como um visitante faria. */
function visitor(name) {
  wc._resetLimits(); // o limite de conversas novas por endereço não atrapalha os testes
  seqVisitante += 1;
  const full = `${name} ${seqVisitante}`;
  const { token } = wc.startSession({ name: full, consent: true, ip: `10.8.0.${seqVisitante}`, page: 'https://www.aluguenasal.com.br/' });
  const r = db.prepare('SELECT chat_id FROM webchat_sessions WHERE name = ?').get(full);
  return { token, chatId: r.chat_id, seen: 0 };
}
const say = (v, text) => wc.visitorSend(v.token, text);
/** Mensagens que o robô enviou (o visitante vê como "não minhas"). */
const botMsgs = (v) => wc.visitorMessages(v.token).messages.filter((m) => !m.mine);

/** Espera o robô responder e devolve só as mensagens novas desde a última vez. */
async function resposta(v) {
  // 211 (P-189b): espera a resposta chegar (teto de 30 s, era 4 s) e parar de crescer (era uma espera fixa de 40 ms)
  await ate(() => botMsgs(v).length > v.seen, 'o robô responder');
  await estavel(() => botMsgs(v).length);
  const todas = botMsgs(v);
  const novas = todas.slice(v.seen).map((m) => m.body);
  v.seen = todas.length;
  return novas;
}

/** Garante que o robô ficou calado. */
async function silencio(v) {
  await sleep(200);
  assert.equal(botMsgs(v).length, v.seen, 'o robô não deveria responder');
}

test('pelo chat do site: o cliente escolhe o setor de manutenção, responde tudo e recebe o protocolo', async (t) => {
  t.mock.method(console, 'error', () => {}); // sem WhatsApp conectado, o envio para a equipe falha de propósito
  const v = visitor('Carlos Motorista');
  say(v, 'Oi');
  const [menu] = await resposta(v);
  assert.match(menu, /\*4\* - Agendar manutenção/);
  say(v, '4');
  assert.match((await resposta(v))[0], /Qual é o problema\?/);
  say(v, '5');
  assert.match((await resposta(v))[0], /Descreva em uma frase/);
  say(v, 'Motor falha em subidas e perde força');
  assert.match((await resposta(v))[0], /consegue rodar/);
  say(v, 'não');
  const [seguranca] = await resposta(v);
  assert.match(seguranca, /Por segurança, não use o veículo/);
  assert.match(seguranca, /Qual é a placa/);
  say(v, 'ABC-1234');
  assert.match((await resposta(v))[0], /quilometragem/);
  say(v, '120.500');
  assert.match((await resposta(v))[0], /Onde a manutenção/);
  say(v, 'Oficina do Centro');
  assert.match((await resposta(v))[0], /nome completo/);
  say(v, 'Carlos Motorista');
  assert.match((await resposta(v))[0], /Qual número devemos usar/); // o chat do site não tem o número do cliente
  say(v, '67 98888-1234');
  assert.match((await resposta(v))[0], /Está tudo certo/);
  say(v, 'sim');
  const [confirmacao] = await resposta(v);
  const protocolo = /Protocolo: \*(MNT-\d{6})\*/.exec(confirmacao)?.[1];
  assert.ok(protocolo, 'a confirmação traz o protocolo');

  const p = pedido(v.chatId);
  assert.equal(p.protocol, protocolo);
  assert.equal(p.plate, 'ABC1234');
  assert.equal(p.km, 120500);
  assert.equal(p.can_drive, 0);
  assert.equal(p.contact_phone, '67988881234');
  assert.equal(p.forwarded_to, null);
  assert.equal(p.forward_error, 'WhatsApp não está conectado', 'sem WhatsApp conectado, o motivo fica registrado');
  assert.ok(p.customer_id, 'a solicitação fica ligada à ficha do cliente no CRM');
  assert.equal(db.prepare('SELECT source FROM customers WHERE id = ?').get(p.customer_id).source, 'site');

  const c = linhaManut(v.chatId);
  assert.equal(c.status, 'fila');
  assert.equal(c.department_id, DEPT.id);
  assert.equal(c.bot_state, null);
  assert.equal(c.manut_state, null);
});

test('pelo chat do site: "cancelar" no meio do agendamento devolve o menu', async () => {
  const v = visitor('Dona Helena');
  say(v, 'Oi');
  await resposta(v);
  say(v, '4');
  await resposta(v);
  say(v, 'cancelar');
  const [menu] = await resposta(v);
  assert.match(menu, /\*1\* - Locação/);
  const c = linhaManut(v.chatId);
  assert.equal(c.bot_state, 'awaiting');
  assert.equal(c.department_id, null);
  assert.equal(c.manut_state, null);
});

test('pelo chat do site: quando um atendente assume no meio do agendamento, o robô se cala', async () => {
  const v = visitor('Seu Anselmo');
  say(v, 'Oi');
  await resposta(v);
  say(v, '4');
  await resposta(v);
  db.prepare('UPDATE chats SET assigned_to = 7 WHERE id = ?').run(v.chatId);
  say(v, 'Pneu furado');
  await silencio(v);
});

test('LION FLOW: um caminho publicado que leva ao setor de manutenção também faz as perguntas', async () => {
  const fluxo = {
    start: 'inicio',
    nodes: {
      inicio: { type: 'menu', title: 'Menu', text: 'Escolha uma opção:', invalid_text: 'Responda só com o número.', options: [{ key: '1', label: 'Manutenção', goto: 'manut' }] },
      manut: { type: 'queue', title: 'Manutenção', text: 'Certo! Vou cuidar do seu agendamento.', department_id: DEPT.id },
    },
  };
  store.saveDraft(COMPANY, ACTOR, 'whatsapp', fluxo);
  store.publish(COMPANY, ACTOR, 'whatsapp', 'teste: manutenção pelo fluxo');
  try {
    const v = visitor('Gilmar Frota');
    say(v, 'Oi');
    await resposta(v);
    say(v, '1');
    const msgs = await resposta(v);
    assert.match(msgs.at(-1), /Qual é o problema\?/);
    assert.equal(linhaManut(v.chatId).department_id, DEPT.id);
  } finally {
    store.unpublish(COMPANY, ACTOR, 'whatsapp');
  }
});

// ---------- LGPD: anonimização e prazo de guarda ----------

test('LGPD: anonimizar o cliente apaga o que identifica a pessoa na solicitação e mantém o histórico do veículo', async () => {
  const chat = conversaWhatsApp('5567999007001');
  const cliente = crm.customerForChat(COMPANY, SISTEMA, { id: chat.id, phone: '5567999007001', name: 'Ana Souza' });
  const h = montar({ cliente: cliente.id });
  await h.bot.start(chat, DEPT);
  await responder(h.bot, chat, [...ATE_TELEFONE, 'sim', 'sim']);
  const p = pedido(chat.id);
  assert.equal(p.customer_id, cliente.id, 'a solicitação fica ligada à ficha do cliente');

  // outra pessoa, sem ficha no CRM: a anonimização não pode tocar no pedido dela
  const outro = conversaWhatsApp('5567999007003');
  const hOutro = montar();
  await hOutro.bot.start(outro, DEPT);
  await responder(hOutro.bot, outro, [...ATE_TELEFONE, 'sim', 'sim']);
  const protocoloOutro = pedido(outro.id).protocol;

  crm.anonymizeBySystem(COMPANY, cliente.id, 'pedido do titular (teste)');

  const depois = db.prepare('SELECT * FROM maintenance_requests WHERE protocol = ?').get(p.protocol);
  assert.equal(depois.customer_name, `Titular anonimizado #${cliente.id}`);
  assert.equal(depois.contact_phone, null);
  assert.equal(depois.location, null);
  assert.equal(depois.problem, null);
  assert.equal(depois.chat_id, 'anonimizado', 'o vínculo com a conversa (que tem o número) sai');
  assert.equal(depois.category, 'Luz de alerta no painel', 'o histórico do veículo fica');
  assert.equal(depois.plate, 'ABC1D23');
  assert.equal(depois.km, 45320);
  assert.equal(depois.forwarded_to, DESTINO);
  assert.notEqual(db.prepare('SELECT anonymized_at FROM customers WHERE id = ?').get(cliente.id).anonymized_at, null);

  const intacto = db.prepare('SELECT * FROM maintenance_requests WHERE protocol = ?').get(protocoloOutro);
  assert.equal(intacto.customer_name, 'Ana Souza');
  assert.equal(intacto.contact_phone, '67999007003');
  assert.equal(intacto.chat_id, outro.id);
});

test('LGPD: com a conversa da solicitação aberta, o cliente não entra no prazo de guarda; fechada, entra', async () => {
  const chat = conversaWhatsApp('5567999007002');
  const cliente = crm.customerForChat(COMPANY, SISTEMA, { id: chat.id, phone: '5567999007002', name: 'Bruno Lima' });
  const h = montar({ cliente: cliente.id });
  await h.bot.start(chat, DEPT);
  await responder(h.bot, chat, [...ATE_TELEFONE, 'sim', 'sim']);
  assert.equal(pedido(chat.id).customer_id, cliente.id);

  // daqui a 400 dias, o cliente estaria há mais de 6 meses sem atividade
  const daquiA400Dias = Math.floor(Date.now() / 1000) + 400 * 86400;
  const candidatos = () => lgpd.retentionCandidates(COMPANY, 6, daquiA400Dias).map((c) => c.id);
  assert.ok(!candidatos().includes(cliente.id), 'conversa aberta: não anonimiza');

  db.prepare("UPDATE chats SET status = 'fechada' WHERE id = ?").run(chat.id);
  assert.ok(candidatos().includes(cliente.id), 'conversa fechada: entra no prazo de guarda');
});

test('relatório do titular: traz as solicitações de manutenção e o encaminhamento', async () => {
  const chat = conversaWhatsApp('5567999007005');
  const cliente = crm.customerForChat(COMPANY, SISTEMA, { id: chat.id, phone: '5567999007005', name: 'Carla Dias' });
  const h = montar({ cliente: cliente.id });
  await h.bot.start(chat, DEPT);
  await responder(h.bot, chat, [...ATE_TELEFONE, 'sim', 'sim']);
  const p = pedido(chat.id);

  const rep = lgpd.subjectReport(COMPANY, ADMIN, cliente.id);
  assert.equal(rep.solicitacoes_manutencao.length, 1);
  const m = rep.solicitacoes_manutencao[0];
  assert.equal(m.protocolo, p.protocol);
  assert.equal(m.problema, 'Luz de alerta no painel');
  assert.equal(m.placa, 'ABC1D23');
  assert.equal(m.km, 45320);
  assert.equal(m.local, 'Oficina Centro, Rua A, 10');
  assert.ok(m.encaminhada_em, 'a equipe recebeu a solicitação');
  assert.ok(rep.operadores.some((o) => o.nome.startsWith('Equipe de manutenção')), 'quem recebe aparece em "com quem compartilhamos"');
  const html = lgpd.subjectReportHtml(rep);
  assert.ok(html.includes('Solicitações de manutenção'));
  assert.ok(html.includes(p.protocol));
});

test('LGPD: solicitação antiga, sem ficha, ganha o cliente da conversa e a data do pedido', async () => {
  const chat = conversaWhatsApp('5567999007004');
  const h = montar(); // como as solicitações feitas antes desta versão: sem ficha no CRM
  await h.bot.start(chat, DEPT);
  await responder(h.bot, chat, [...ATE_TELEFONE, 'sim', 'sim']);
  const antiga = pedido(chat.id);
  assert.equal(antiga.customer_id, null);
  const ha400Dias = Math.floor(Date.now() / 1000) - 400 * 86400;
  db.prepare('UPDATE maintenance_requests SET created_at = ? WHERE id = ?').run(ha400Dias, antiga.id);

  assert.ok(lgpd.ligarSolicitacoesManutencao() >= 1);
  const ligada = pedido(chat.id);
  assert.ok(ligada.customer_id, 'a solicitação ficou ligada a um cliente');
  const ficha = db.prepare('SELECT source, created_at, updated_at FROM customers WHERE id = ?').get(ligada.customer_id);
  assert.equal(ficha.source, 'whatsapp');
  assert.equal(ficha.created_at, ha400Dias, 'a ficha criada na ligação segue a data do pedido, não a de hoje');
  assert.equal(ficha.updated_at, ha400Dias);
  assert.equal(lgpd.ligarSolicitacoesManutencao(), 0, 'rodar de novo não mexe em nada');
});
