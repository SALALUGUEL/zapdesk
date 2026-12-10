// Robô de atendimento, ponta a ponta (sem WhatsApp): o visitante escreve no chat do site, o motor do robô
// responde e a resposta aparece para o visitante. Cobre o menu clássico de setores (cada escolha abre o robô,
// que só encaminha para a equipe com SIM), o LION FLOW publicado (menu, submenu, voltar, oferta de atendente,
// Lion desligado, pergunta que guarda a resposta), a troca de versão, desfazer a publicação, o menu desligado,
// o horário comercial, o robô calado depois que um atendente assume e o chat do site desligado.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-robo-'));

let db, setSetting, getSetting, wc, botMod, store;
const ACTOR = { type: 'user', user: { id: 7 } };
const COMPANY = 1; // o robô usa a empresa 1 (activeFlow)
const WC = { origins: 'https://www.aluguenasal.com.br', color: '#123abc' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let seq = 0;

before(async () => {
  ({ db, setSetting, getSetting } = await import('../src/db.js'));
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
    fila_vendas: { type: 'queue', title: 'Fila vendas', text: 'Você escolheu Vendas.', department_id: vendas },
    lion_vendas: { type: 'lion', title: 'Lion', department_id: vendas },
  },
});

/** Pergunta o nome, guarda no cadastro da conversa e depois o robô oferece um atendente geral. */
const perguntaNome = {
  start: 'nome',
  nodes: {
    nome: { type: 'question', title: 'Nome', text: 'Qual é o seu nome?', save_to: 'name', next: 'fila_geral' },
    fila_geral: { type: 'queue', title: 'Fila geral', text: 'Obrigado pela informação.', department_id: null },
  },
};

// ---------- testes ----------

test('sem fluxo publicado: o robô mostra o menu de setores; a escolha abre o robô, que só encaminha com SIM', async () => {
  const v = visitor('Ana Visitante');
  say(v, 'Oi, quero alugar um carro');
  const [menu] = await resposta(v);
  assert.match(menu, /\*1\* - Locação/);
  assert.match(menu, /\*2\* - Vendas/);
  say(v, '2');
  const [escolha, oferta] = await resposta(v);
  assert.match(escolha, /Você escolheu o setor/);
  assert.match(oferta, /Quer falar com um atendente/);
  let r = linha(v);
  assert.equal(r.department_id, null, 'antes do SIM a conversa não vai para o setor');
  assert.equal(r.bot_state, 'awaiting', 'o robô continua com a conversa');
  say(v, 'sim');
  const [confirma] = await resposta(v);
  assert.equal(confirma, 'Certo! Vou te atender pelo setor Vendas.');
  r = linha(v);
  assert.equal(r.status, 'fila');
  assert.equal(r.department_id, setorId('Vendas'));
  assert.equal(r.bot_state, null, 'depois do SIM o robô para de esperar');
});

test('sem fluxo publicado: resposta que não é número repete o menu; na 3ª vez, pergunta se quer um atendente', async () => {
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
  const [naoConsegui, oferta] = await resposta(v);
  assert.match(naoConsegui, /Não consegui entender/);
  assert.match(oferta, /Quer falar com um atendente/);
  assert.equal(linha(v).department_id, null, 'sem SIM, a conversa não vai para a equipe');
  say(v, 'sim');
  const [confirma] = await resposta(v);
  assert.equal(confirma, 'Certo! Vou te encaminhar para um de nossos atendentes. Aguarde um momento, por favor.');
  const r = linha(v);
  assert.equal(r.status, 'fila');
  assert.equal(r.department_id, null, 'sem setor: fila geral');
});

test('LION FLOW publicado: menu, resposta inválida, submenu, voltar com 0 e o setor só recebe com SIM', async () => {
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
  const [escolha, oferta] = await resposta(v);
  assert.equal(escolha, 'Você escolheu Vendas.');
  assert.match(oferta, /Quer falar com um atendente/);
  assert.equal(linha(v).department_id, null);
  say(v, 'sim');
  const [fila] = await resposta(v);
  assert.equal(fila, 'Certo! Vou te atender pelo setor Vendas.');
  const r = linha(v);
  assert.equal(r.status, 'fila');
  assert.equal(r.department_id, setorId('Vendas'));
  assert.equal(r.bot_state, null);
});

test('LION FLOW: opção de Lion com o Lion desligado oferece um atendente do setor escolhido', async () => {
  publicar(menuDeAreas(setorId('Vendas')), 'lion desligado');
  const v = visitor('Diego Visitante');
  say(v, 'oi');
  await resposta(v);
  say(v, '3');
  const [oferta] = await resposta(v);
  assert.match(oferta, /Quer falar com um atendente/);
  assert.equal(linha(v).department_id, null);
  say(v, 'sim');
  const [msg] = await resposta(v);
  assert.equal(msg, 'Certo! Vou te atender pelo setor Vendas.');
  const r = linha(v);
  assert.equal(r.status, 'fila');
  assert.equal(r.department_id, setorId('Vendas'));
});

test('LION FLOW: pergunta guarda a resposta no cadastro da conversa e depois oferece um atendente', async () => {
  publicar(perguntaNome, 'pergunta do nome');
  const v = visitor('Elisa Visitante');
  say(v, 'oi');
  const [pergunta] = await resposta(v);
  assert.equal(pergunta, 'Qual é o seu nome?');
  say(v, 'Maria Clara');
  const [fim, oferta] = await resposta(v);
  assert.equal(fim, 'Obrigado pela informação.');
  assert.match(oferta, /Quer falar com um atendente/);
  const r = linha(v);
  assert.equal(r.name, 'Maria Clara', 'a resposta foi guardada');
  assert.equal(r.department_id, null, 'ainda não foi para a equipe');
  say(v, 'sim');
  const [confirma] = await resposta(v);
  assert.equal(confirma, 'Certo! Vou te encaminhar para um de nossos atendentes. Aguarde um momento, por favor.');
  assert.equal(linha(v).department_id, null);
  assert.equal(linha(v).bot_state, null);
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
  say(meio, '1'); // a conversa estava no fluxo publicado: recomeça pelo menu clássico, sem escolher ainda
  const [reinicio] = await resposta(meio);
  assert.match(reinicio, /\*1\* - Locação/);
  say(meio, '1'); // agora a escolha é do menu clássico: posição 1 = Locação
  const [escolha, oferta] = await resposta(meio);
  assert.equal(escolha, 'Você escolheu o setor *Locação*.');
  assert.match(oferta, /Quer falar com um atendente/);
  say(meio, 'sim');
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

test('na oferta de atendente, NÃO volta ao menu e a conversa não vai para o setor', async () => {
  const v = visitor('Mário Visitante');
  say(v, 'oi');
  await resposta(v);
  say(v, '1');
  const [, oferta] = await resposta(v);
  assert.match(oferta, /Quer falar com um atendente/);
  say(v, 'não');
  const [tudo, menu] = await resposta(v);
  assert.match(tudo, /Tudo bem/);
  assert.match(menu, /\*1\* - Locação/, 'volta ao menu');
  const r = linha(v);
  assert.equal(r.department_id, null);
  assert.equal(r.bot_state, 'awaiting');
});

test('fora do horário: o robô segue atendendo, e quem pede um atendente é avisado de que será respondido no próximo dia útil', async () => {
  const antes = { h: getSetting('hours'), e: getSetting('hours_enabled'), a: getSetting('msg_after_hours') };
  setSetting('hours_enabled', '1');
  setSetting('hours', JSON.stringify({ days: [], start: '08:00', end: '18:00' })); // nenhum dia de atendimento: sempre fora do horário
  setSetting('msg_after_hours', ''); // sem o aviso diário, para o teste ver só o que importa
  setSetting('msg_handoff_closed', 'Fora do horário. Sua mensagem será respondida no próximo dia útil.');
  try {
    const v = visitor('Lara Visitante');
    say(v, 'oi');
    const [menu] = await resposta(v);
    assert.match(menu, /\*2\* - Vendas/, 'o robô atende também fora do horário');
    say(v, '2');
    const [escolha, oferta] = await resposta(v);
    assert.match(escolha, /Você escolheu o setor/);
    assert.match(oferta, /Quer falar com um atendente/);
    say(v, 'sim');
    const [aviso] = await resposta(v);
    assert.equal(aviso, 'Fora do horário. Sua mensagem será respondida no próximo dia útil.');
    const r = linha(v);
    assert.equal(r.department_id, setorId('Vendas'), 'a conversa fica na fila do setor para o próximo dia útil');
    assert.equal(r.bot_state, null);
  } finally {
    setSetting('hours', antes.h);
    setSetting('hours_enabled', antes.e);
    setSetting('msg_after_hours', antes.a);
  }
});

test('Agendar manutenção fica dentro de Frota: a primeira tela não mostra, e a segunda tela de Frota oferece o agendamento', async () => {
  // Frota no menu principal, com o agendamento de manutenção dentro dele (um nível só)
  db.prepare("INSERT INTO departments (id, name, position, active, parent_id, intake) VALUES (4, 'Frota', 4, 1, NULL, NULL), (5, 'Agendar manutenção', 5, 1, 4, 'manutencao')").run();
  try {
    // o modelo do editor tem a mesma segunda tela
    const modelo = store.templateCurrentMenu();
    assert.deepEqual(modelo.nodes.inicio.options.map((o) => o.label), ['Locação', 'Vendas', 'Suporte', 'Frota']);
    assert.deepEqual(modelo.nodes.setor_4.options.map((o) => o.label), ['Agendar manutenção', 'Outro assunto', 'Voltar ao menu principal']);
    assert.deepEqual(store.validateDraft(modelo).errors, []);

    // menu clássico, pelo chat do site
    const v = visitor('Pedro Visitante');
    say(v, 'oi');
    const [menu] = await resposta(v);
    assert.match(menu, /\*4\* - Frota/);
    assert.doesNotMatch(menu, /Agendar manutenção/, 'o agendamento não aparece na primeira tela');
    say(v, '4');
    const [segunda] = await resposta(v);
    assert.match(segunda, /O que você precisa/);
    assert.match(segunda, /\*1\* - Agendar manutenção/);
    assert.match(segunda, /\*2\* - Outro assunto/);
    assert.match(segunda, /\*0\* - Voltar ao menu principal/);
    say(v, '2');
    const [oferta] = await resposta(v);
    assert.match(oferta, /Quer falar com um atendente/);
    assert.equal(linha(v).department_id, null, 'antes do SIM a conversa não vai para o setor');
    say(v, 'não');
    const [tudo, volta] = await resposta(v);
    assert.match(tudo, /Tudo bem/);
    assert.match(volta, /\*4\* - Frota/, 'NÃO volta ao menu principal');

    // "Agendar manutenção" na segunda tela: o robô de manutenção começa na hora
    say(v, '4');
    await resposta(v);
    say(v, '1');
    const [pergunta] = await resposta(v);
    assert.match(pergunta, /Qual é o problema\?/);
    assert.equal(linha(v).department_id, setorId('Agendar manutenção'));

    // "0" na segunda tela volta ao menu principal
    const w = visitor('Rosa Visitante');
    say(w, 'oi');
    await resposta(w);
    say(w, '4');
    await resposta(w);
    say(w, '0');
    const [inicio] = await resposta(w);
    assert.match(inicio, /\*4\* - Frota/);
  } finally {
    db.prepare('DELETE FROM departments WHERE id IN (4, 5)').run();
  }
});
