// Relatório de saúde do WhatsApp (src/saude-whatsapp.js). Rodar: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import pino from 'pino';
import {
  rotuloFalha, criarRegistro, hooksDeLog, contarMensagens, montarRelatorio, caminhoRelatorio,
} from '../src/saude-whatsapp.js';

const AGORA = 1_800_000_000; // segundos

test('relatório de saúde: traduz o erro técnico em rótulo curto', () => {
  assert.equal(rotuloFalha('Bad MAC'), 'chave de sessão não confere (Bad MAC)');
  assert.equal(rotuloFalha('Key used already or never filled'), 'chave já usada ou ausente');
  assert.equal(rotuloFalha('Invalid PreKey ID'), 'pré-chave inválida');
  assert.equal(rotuloFalha('No matching sessions found for message'), 'sem sessão com o contato');
  assert.equal(rotuloFalha('Message absent from node'), 'mensagem ausente no servidor do WhatsApp');
  assert.equal(rotuloFalha('algo novo'), 'outro');
});

test('relatório de saúde: cada mensagem conta uma vez e o que tem mais de 24 h some', () => {
  const r = criarRegistro();
  r.falhaDescriptografia('A1', 'Bad MAC', AGORA - 25 * 3600);
  r.falhaDescriptografia('B2', 'Bad MAC', AGORA - 100);
  r.falhaDescriptografia('B2', 'Bad MAC', AGORA - 50);
  assert.equal(r.foto(AGORA).falhas.length, 1);
});

test('relatório de saúde: guarda quedas e o horário em que a conexão abriu', () => {
  const r = criarRegistro();
  r.abriu(AGORA - 7200);
  r.queda({ code: 428, reason: 'a conexão caiu', at: AGORA - 600 });
  r.abriu(AGORA - 300);
  const f = r.foto(AGORA);
  assert.equal(f.quedas.length, 1);
  assert.equal(f.quedas[0].codigo, 428);
  assert.equal(f.abertaEm, AGORA - 300);
});

test('relatório de saúde: o log do WhatsApp alimenta o registro, inclusive em logger filho', () => {
  const r = criarRegistro();
  const log = pino({ level: 'warn', hooks: hooksDeLog(r) }, { write() {} });
  log.child({ class: 'baileys' }).error({ key: { id: 'C3' }, err: new Error('Bad MAC') }, 'failed to decrypt message');
  log.warn({ key: { id: 'D4' } }, 'outra coisa');
  const falhas = r.foto(Math.floor(Date.now() / 1000)).falhas;
  assert.equal(falhas.length, 1);
  assert.equal(falhas[0].motivo, 'chave de sessão não confere (Bad MAC)');
});

test('relatório de saúde: conta só o WhatsApp das últimas 24 h (sem o chat do site)', () => {
  const banco = new Database(':memory:');
  banco.exec('CREATE TABLE messages (id TEXT PRIMARY KEY, chat_id TEXT, from_me INTEGER, ts INTEGER)');
  const ins = banco.prepare('INSERT INTO messages (id, chat_id, from_me, ts) VALUES (?, ?, ?, ?)');
  ins.run('m1', '5565999999999@s.whatsapp.net', 0, AGORA - 100);
  ins.run('m2', '5565999999999@s.whatsapp.net', 1, AGORA - 90);
  ins.run('m3', 'w123@web', 0, AGORA - 80);
  ins.run('m4', '5565999999999@s.whatsapp.net', 0, AGORA - 2 * 86400);
  assert.deepEqual(contarMensagens(banco, AGORA), { recebidas: 1, enviadas: 1, ultimaRecebida: AGORA - 100 });
  banco.close();
});

test('relatório de saúde: resume o estado e cria alertas quando algo está errado', () => {
  const r = criarRegistro();
  r.abriu(AGORA - 3600);
  for (let i = 0; i < 4; i++) r.falhaDescriptografia(`X${i}`, 'Bad MAC', AGORA - 60);
  r.queda({ code: 428, reason: 'a conexão caiu', at: AGORA - 1800 });
  const rel = montarRelatorio({
    agora: AGORA,
    estado: { status: 'reconectando' },
    foto: r.foto(AGORA),
    mensagens: { recebidas: 3, enviadas: 2, ultimaRecebida: AGORA - 120 },
  });
  assert.equal(rel.whatsapp.status, 'reconectando');
  assert.equal(rel.whatsapp.quedas_24h, 1);
  assert.equal(rel.whatsapp.ultima_queda.codigo, 428);
  assert.equal(rel.descriptografia.falhas_24h, 4);
  assert.equal(rel.descriptografia.falhas_1h, 4);
  assert.deepEqual(rel.descriptografia.motivos_24h, { 'chave de sessão não confere (Bad MAC)': 4 });
  assert.equal(rel.mensagens.recebidas_24h, 3);
  assert.equal(rel.mensagens.ultima_recebida, new Date((AGORA - 120) * 1000).toISOString());
  assert.equal(rel.alertas.length, 2);
  assert.match(rel.alertas[1], /religar o número/);
});

test('relatório de saúde: não traz telefone nem texto de mensagem', () => {
  const rel = montarRelatorio({
    agora: AGORA,
    estado: { status: 'conectado', me: '5565999999999' },
    foto: criarRegistro().foto(AGORA),
  });
  const texto = JSON.stringify(rel);
  assert.ok(!texto.includes('5565999999999'));
  assert.ok(!texto.includes('@'));
  assert.deepEqual(rel.alertas, []);
});

test('relatório de saúde: o arquivo fica na raiz do app ou na pasta configurada', () => {
  assert.equal(caminhoRelatorio(''), '/saude-whatsapp.json');
  assert.equal(caminhoRelatorio(undefined), '/saude-whatsapp.json');
  assert.equal(caminhoRelatorio('diagnostico/'), '/diagnostico/saude-whatsapp.json');
  assert.equal(caminhoRelatorio('/diagnostico'), '/diagnostico/saude-whatsapp.json');
});
