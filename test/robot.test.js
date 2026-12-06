// Robô de atendimento, ponta a ponta (sem WhatsApp): o visitante escreve no chat do site, o motor do robô
// responde e a resposta aparece para o visitante. Cobre o menu clássico de setores, o LION FLOW publicado
// (menu, submenu, voltar, fila, Lion desligado, pergunta que guarda a resposta), a troca de versão, desfazer
// a publicação, o menu desligado, o robô calado depois que um atendente assume e o chat do site desligado.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-robo-'));

let db, setSetting, wc, botMod, store;
const ACTOR = { type: 'user', user: { id: 7 } };
const COMPANY = 1; // o robô usa a empresa 1 (activeFlow)
const WC = { origins: 'https://www.aluguenasal.com.br', color: '#123abc' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let seq = 0;

before(async () => {
  ({ db, setSetting } = await import('../src/db.js'));
  wc = await import('../src/webchat.js');
  await import('../src/chats.js');
  store = await import('../src/flow/store.js');
  botMod = await import('../src/bot.js'); // registra o robô nas conversas recebidas
  await import('../src/lion/index.js'); // aplica as migrações (inclui o LION FLOW), na mesma ordem do servidor
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role) VALUES (7, 'Ana Souza', 'ana7', 'x', 'agent')").run();
  // situação fixa: 3 setores; horário e almoço não interferem; mensagem de setor com texto simples
  db.prepare('DELETE FROM departments').run();
  db.prepare("INSERT INTO departments (id, name, position) VALUES (1, 'Locação', 1), (2, 'Vendas', 2), (3, 'Suporte', 3)").run();
  setSetting('hours_enabled', '0');
  setSetting('lunch_enabled', '0');
  setSetting('welcome_enabled', '0');
  setSetting('msg_dept_chosen', 'Certo! Vou te atender pelo setor {setor}.');
  wc.saveWebchatSettings({ ...WC, enabled: true });
});

// ---------- ajudantes ----------

/** Abre uma conversa no chat do site, como um visitante faria. */
function visitor(name) {
  wc._resetLimits(); // o limite de conversas novas por endereço não atrapalha os testes
  seq += 1;
  const full = `${name} ${seq}`;
  const { token } = wc.startSession({ name: full, consent: true, ip: `10.9.0.${seq}`, page: 'https://www.aluguenasal.com.br/' });
  const r = db.prepare('SELECT chat_id FROM webchat_sessions WHERE name = ?').get(full);
  return { token, chatId: r.chat_id, seen: 0 };
}

const say = (v, text) => wc.visitorSend(v.token, text);
/** Mensagens que o robô enviou (o visitante vê como "não minhas"). */
const botMsgs = (v) => wc.visitorMessages(v.token).messages.filter((m) => !m.mine);

/** Espera o robô responder e devolve só as mensagens novas desde a última vez. */
async function resposta(v) {
  const t0 = Date.now();
  while (botMsgs(v).length <= v.seen) {
    if (Date.now() - t0 > 4000) throw new Error('o robô não respondeu');
    await sleep(15);
  }
  await sleep(40); // deixa chegar o restante da resposta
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

const linha = (v) => db.prepare('SELECT status, department_id, bot_state, name FROM chats WHERE id = ?').get(v.chatId);
const setorId = (nome) => db.prepare('SELECT id FROM departments WHERE name = ?').get(nome).id;

/** Grava o rascunho e publica (é o que o administrador faz no editor). */
function publicar(fluxo, nota) {
  store.saveDraft(COMPANY, ACTOR, 'whatsapp', fluxo);
  return store.publish(COMPANY, ACTOR, 'whatsapp', nota);
}

/** Menu de 3 opções, com submenu de Licitações e um bloco de Lion ligado ao setor. */
const menuDeAreas = (vendas, texto = 'Olá! Escolha uma área:') => ({
  start: 'inicio',
  nodes: {
    inicio: {
      type: 'menu', title: 'Menu', text: texto, invalid_text: 'Não entendi. Responda só com o número.',
      options: [
        { key: '1', label: 'Licitações', goto: 'lic' },
        { key: '2', label: 'Vendas', goto: 'fila_vendas' },
        { key: '3', label: 'Lion', goto: 'lion_vendas' },
      ],
    },
    lic: {
      type: 'menu', title: 'Licitações', text: 'Sobre licitações, qual assunto?', invalid_text: 'Responda com o número.',
      options: [
        { key: '1', label: 'Editais', goto: 'fila_vendas' },
        { key: '0', label: 'Voltar ao menu principal', goto: 'inicio' },
      ],
    },
    fila_vendas: { type: 'queue', title: 'Fila vendas', text: 'Certo! Já vou te encaminhar para Vendas.', department_id: vendas },
    lion_vendas: { type: 'lion', title: 'Lion', department_id: vendas },
  },
});

/** Pergunta o nome, guarda no cadastro da conversa e encaminha para a fila geral. */
const perguntaNome = {
  start: 'nome',
  nodes: {
    nome: { type: 'question', title: 'Nome', text: 'Qual é o seu nome?', save_to: 'name', next: 'fila_geral' },
    fila_geral: { type: 'queue', title: 'Fila geral', text: 'Obrigado! Já te encaminho.', department_id: null },
  },
};

// ---------- testes ----------

test('sem fluxo publicado: o robô mostra o menu de setores e encaminha a escolha', async () => {
  const v = visitor('Ana Visitante');
  say(v, 'Oi, quero alugar um carro');
  const [menu] = await resposta(v);
  assert.match(menu, /\*1\* - Locação/);
  assert.match(menu, /\*2\* - Vendas/);
  say(v, '2');
  const [confirma] = await resposta(v);
  assert.equal(confirma, 'Certo! Vou te atender pelo setor Vendas.');
  const r = linha(v);
  assert.equal(r.status, 'fila');
  assert.equal(r.department_id, setorId('Vendas'));
  assert.equal(r.bot_state, null, 'depois da escolha o robô para de esperar');
});

test('sem fluxo publicado: resposta que não é número repete o menu e, na 3ª vez, vai para a fila geral', async () => {
  const v = visitor('Bruno Visitante');
  say(v, 'oi');
  await resposta(v);
  say(v, 'quero um carro');
  const [e1] = await resposta(v);
  assert.match(e1, /Não entendi/);
  assert.match(e1, /\*1\* - Locação/, 'repete o menu');
  say(v, 'hum');
  const [e2] = await resposta(v);
  assert.match(e2, /Não entendi/);
  say(v, 'tanto faz');
  const [e3] = await resposta(v);
  assert.match(e3, /Tudo bem! Vou te encaminhar/);
  const r = linha(v);
  assert.equal(r.status, 'fila');
  assert.equal(r.department_id, null, 'sem setor: fila geral');
});

test('LION FLOW publicado: menu, resposta inválida, submenu, voltar com 0 e fila do setor', async () => {
  publicar(menuDeAreas(setorId('Vendas')), 'menu com submenu');
  const v = visitor('Carla Visitante');
  say(v, 'oi');
  const [menu] = await resposta(v);
  assert.match(menu, /Olá! Escolha uma área:/);
  say(v, '9');
  const [inv] = await resposta(v);
  assert.match(inv, /Não entendi/);
  say(v, '1');
  const [sub] = await resposta(v);
  assert.match(sub, /Sobre licitações, qual assunto\?/);
  say(v, '0');
  const [volta] = await resposta(v);
  assert.match(volta, /Olá! Escolha uma área:/, '0 volta ao menu principal');
  say(v, '2');
  const [fila] = await resposta(v);
  assert.equal(fila, 'Certo! Já vou te encaminhar para Vendas.');
  const r = linha(v);
  assert.equal(r.status, 'fila');
  assert.equal(r.department_id, setorId('Vendas'));
  assert.equal(r.bot_state, null);
});

test('LION FLOW: opção de Lion com o Lion desligado encaminha para o setor escolhido', async () => {
  publicar(menuDeAreas(setorId('Vendas')), 'lion desligado');
  const v = visitor('Diego Visitante');
  say(v, 'oi');
  await resposta(v);
  say(v, '3');
  const [msg] = await resposta(v);
  assert.equal(msg, 'Certo! Vou te atender pelo setor Vendas.');
  const r = linha(v);
  assert.equal(r.status, 'fila');
  assert.equal(r.department_id, setorId('Vendas'));
});

test('LION FLOW: pergunta guarda a resposta no cadastro da conversa e depois encaminha', async () => {
  publicar(perguntaNome, 'pergunta do nome');
  const v = visitor('Elisa Visitante');
  say(v, 'oi');
  const [pergunta] = await resposta(v);
  assert.equal(pergunta, 'Qual é o seu nome?');
  say(v, 'Maria Clara');
  const [fim] = await resposta(v);
  assert.equal(fim, 'Obrigado! Já te encaminho.');
  const r = linha(v);
  assert.equal(r.name, 'Maria Clara', 'a resposta foi guardada');
  assert.equal(r.status, 'fila');
  assert.equal(r.department_id, null);
});

test('trocar a versão no ar reinicia a conversa em andamento na versão nova', async () => {
  publicar(menuDeAreas(setorId('Vendas'), 'Versão um: escolha uma área:'), 'versão um');
  const v = visitor('Fábio Visitante');
  say(v, 'oi');
  const [a] = await resposta(v);
  assert.match(a, /Versão um/);
  publicar(menuDeAreas(setorId('Vendas'), 'Versão dois: escolha uma área:'), 'versão dois');
  say(v, '1'); // a conversa estava na versão um: recomeça pela versão no ar
  const [b] = await resposta(v);
  assert.match(b, /Versão dois/, 'segue a versão publicada, não o submenu antigo');
});

test('desfazer a publicação volta ao menu clássico, também para quem estava no meio do fluxo', async () => {
  publicar(menuDeAreas(setorId('Vendas')), 'antes de desfazer');
  const meio = visitor('Gabi Visitante');
  say(meio, 'oi');
  await resposta(meio);
  store.unpublish(COMPANY, ACTOR, 'whatsapp');
  say(meio, '1'); // agora a escolha é do menu clássico: posição 1 = Locação
  const [cl] = await resposta(meio);
  assert.equal(cl, 'Certo! Vou te atender pelo setor Locação.');
  assert.equal(linha(meio).department_id, setorId('Locação'));
  const novo = visitor('Hugo Visitante');
  say(novo, 'oi');
  const [menu] = await resposta(novo);
  assert.match(menu, /\*1\* - Locação/, 'novas conversas usam o menu clássico');
});

test('com o menu de setores desligado, o robô não responde', async () => {
  setSetting('menu_enabled', '0');
  try {
    const v = visitor('Iara Visitante');
    say(v, 'oi');
    await silencio(v);
  } finally {
    setSetting('menu_enabled', '1');
  }
});

test('depois que um atendente assume a conversa, o robô fica calado', async () => {
  const v = visitor('Julia Visitante');
  say(v, 'oi');
  await resposta(v);
  botMod.humanTookOver(v.chatId);
  say(v, '1');
  await silencio(v);
});

test('com o chat do site desligado, nenhuma conversa nova é aberta', () => {
  wc.saveWebchatSettings({ ...WC, enabled: false });
  try {
    assert.throws(() => wc.startSession({ name: 'Kelly Visitante', consent: true, ip: '10.8.0.1' }), { code: 'DESLIGADO' });
  } finally {
    wc.saveWebchatSettings({ ...WC, enabled: true });
  }
});
