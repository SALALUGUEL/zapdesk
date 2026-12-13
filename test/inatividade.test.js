// Inatividade do cliente no robô: aos 10 minutos sem resposta, aviso (uma vez); aos 20 minutos, encerra
// a conversa e avisa. Uma nova mensagem do cliente reabre a conversa no menu inicial.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-inativ-'));

let db, setSetting, wc, botMod;
const WC = { origins: 'https://www.aluguenasal.com.br', color: '#123abc' };
const agora = () => Math.floor(Date.now() / 1000);
let seq = 0;

before(async () => {
  ({ db, setSetting } = await import('../src/db.js'));
  wc = await import('../src/webchat.js');
  await import('../src/chats.js');
  botMod = await import('../src/bot.js');
  await import('../src/lion/index.js'); // aplica as migrações, como no servidor
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role) VALUES (7, 'Ana Souza', 'ana7', 'x', 'agent')").run();
  db.prepare('DELETE FROM departments').run();
  db.prepare("INSERT INTO departments (id, name, position) VALUES (1, 'Locação', 1), (2, 'Vendas', 2)").run();
  setSetting('hours_enabled', '0');
  setSetting('lunch_enabled', '0');
  setSetting('welcome_enabled', '0');
  setSetting('menu_enabled', '1');
  wc.saveWebchatSettings({ ...WC, enabled: true });
});

/** Abre uma conversa no chat do site, como um visitante faria. */
function visitante(nome) {
  wc._resetLimits();
  seq += 1;
  const full = `${nome} ${seq}`;
  const { token } = wc.startSession({ name: full, consent: true, ip: `10.8.0.${seq}`, page: 'https://www.aluguenasal.com.br/' });
  const r = db.prepare('SELECT chat_id FROM webchat_sessions WHERE name = ?').get(full);
  return { token, chatId: r.chat_id };
}

const chat = (id) => db.prepare('SELECT status, bot_state, assigned_to FROM chats WHERE id = ?').get(id);
const contaAvisos = (id) => db.prepare('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND from_me = 1 AND body = ?').get(id, botMod.AVISO_INATIVIDADE).n;
const contaEncerramentos = (id) => db.prepare('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND from_me = 1 AND body = ?').get(id, botMod.MSG_ENCERRADO_INATIVIDADE).n;

/** Faz de conta que o cliente falou há `segundos` (move a última mensagem dele no tempo). */
function cliente_falou_ha(id, segundos) {
  db.prepare('UPDATE messages SET ts = ? WHERE chat_id = ? AND from_me = 0').run(agora() - segundos, id);
}

const esperarMenu = async (id) => {
  const t0 = Date.now();
  while (!db.prepare('SELECT 1 FROM messages WHERE chat_id = ? AND from_me = 1').get(id)) {
    if (Date.now() - t0 > 4000) throw new Error('o robô não respondeu');
    await new Promise((r) => setTimeout(r, 20));
  }
};

test('aos 10 minutos sem resposta, avisa uma vez e não encerra', async () => {
  const v = visitante('Aviso');
  await wc.visitorSend(v.token, 'oi');
  await esperarMenu(v.chatId);
  assert.equal(chat(v.chatId).bot_state, 'awaiting');

  cliente_falou_ha(v.chatId, 11 * 60);
  await botMod.inactivityTick();
  await botMod.inactivityTick(); // nova rodada não repete o aviso
  assert.equal(contaAvisos(v.chatId), 1);
  assert.equal(chat(v.chatId).status !== 'fechada', true);
});

test('aos 20 minutos sem resposta, encerra e avisa que pode reiniciar pelo menu', async () => {
  const v = visitante('Encerra');
  await wc.visitorSend(v.token, 'oi');
  await esperarMenu(v.chatId);

  cliente_falou_ha(v.chatId, 21 * 60);
  await botMod.inactivityTick();
  const c = chat(v.chatId);
  assert.equal(c.status, 'fechada');
  assert.equal(c.bot_state, 'awaiting');
  assert.equal(contaEncerramentos(v.chatId), 1);
  const aberto = db.prepare('SELECT COUNT(*) AS n FROM tickets WHERE chat_id = ? AND closed_at IS NULL').get(v.chatId).n;
  assert.equal(aberto, 0);

  await botMod.inactivityTick(); // já fechada: não avisa de novo
  assert.equal(contaEncerramentos(v.chatId), 1);
});

test('depois de encerrada, nova mensagem do cliente reabre no menu inicial', async () => {
  const v = visitante('Volta');
  await wc.visitorSend(v.token, 'oi');
  await esperarMenu(v.chatId);
  cliente_falou_ha(v.chatId, 21 * 60);
  await botMod.inactivityTick();
  assert.equal(chat(v.chatId).status, 'fechada');

  const antes = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND from_me = 1').get(v.chatId).n;
  await wc.visitorSend(v.token, 'oi de novo');
  const t0 = Date.now();
  while (db.prepare('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND from_me = 1').get(v.chatId).n <= antes) {
    if (Date.now() - t0 > 4000) throw new Error('o robô não reabriu o menu');
    await new Promise((r) => setTimeout(r, 20));
  }
  const c = chat(v.chatId);
  assert.equal(c.status, 'fila');
  assert.equal(c.bot_state, 'awaiting');
});

test('conversa com atendente não é encerrada pelo robô', async () => {
  const v = visitante('Humano');
  await wc.visitorSend(v.token, 'oi');
  await esperarMenu(v.chatId);
  db.prepare("UPDATE chats SET status = 'atendimento', assigned_to = 7, bot_state = NULL WHERE id = ?").run(v.chatId);
  cliente_falou_ha(v.chatId, 40 * 60);
  await botMod.inactivityTick();
  assert.equal(chat(v.chatId).status, 'atendimento');
  assert.equal(contaEncerramentos(v.chatId), 0);
});
