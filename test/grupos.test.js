// Grupos do WhatsApp: a lista vem do próprio WhatsApp e aparece no painel e em Setores sem esperar mensagem.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-grupos-'));

let db, chats, enc, runMigrations;

before(async () => {
  ({ db } = await import('../src/db.js'));
  chats = await import('../src/chats.js');
  enc = await import('../src/encaminhamento.js'); // registra a migração 018 (e importa as 015–017, que ela usa)
  ({ runMigrations } = await import('../src/core/migrate.js'));
  runMigrations();
});

const linha = (id) => db.prepare('SELECT * FROM chats WHERE id = ?').get(id);

test('grupo que a conta já participa vira conversa fechada, sem esperar mensagem', () => {
  const COM = '120363000000000101@g.us';
  assert.equal(chats.registrarGrupos({ [COM]: { id: COM, subject: 'COM · Comercial' } }), 1);
  const c = linha(COM);
  assert.equal(c.name, '👥 COM · Comercial');
  assert.equal(c.status, 'fechada');
  assert.equal(c.phone, null);
  assert.equal(c.last_at, 0);
});

test('grupo que já tem conversa mantém status e mensagens; o nome só muda se a equipe não renomeou', () => {
  const LIC = '120363000000000102@g.us';
  const RENOMEADO = '120363000000000103@g.us';
  db.prepare("INSERT INTO chats (id, phone, name, status, last_at) VALUES (?, NULL, 'Licitação antiga', 'fila', 500)").run(LIC);
  db.prepare("INSERT INTO chats (id, phone, name, status, last_at, name_locked) VALUES (?, NULL, 'Nome da equipe', 'atendimento', 600, 1)").run(RENOMEADO);
  assert.equal(chats.registrarGrupos({ [LIC]: { subject: 'LIC · Licitações' }, [RENOMEADO]: { subject: 'FIN · Financeiro' } }), 0);
  assert.equal(linha(LIC).name, '👥 LIC · Licitações');
  assert.equal(linha(LIC).status, 'fila');
  assert.equal(linha(LIC).last_at, 500);
  assert.equal(linha(RENOMEADO).name, 'Nome da equipe');
  assert.equal(linha(RENOMEADO).status, 'atendimento');
});

test('ignora o que não é grupo e aceita lista vazia', () => {
  const CLIENTE = '5567999990000@s.whatsapp.net';
  assert.equal(chats.registrarGrupos({ [CLIENTE]: { subject: 'Não é grupo' } }), 0);
  assert.equal(linha(CLIENTE), undefined);
  assert.equal(chats.registrarGrupos(undefined), 0);
  assert.equal(chats.registrarGrupos({}), 0);
});

test('grupo sem assunto recebe um nome provisório', () => {
  const SEM_NOME = '120363000000000104@g.us';
  chats.registrarGrupos({ [SEM_NOME]: {} });
  assert.equal(linha(SEM_NOME).name, '👥 Grupo sem nome');
});

test('o grupo registrado aparece na lista de grupos dos setores', () => {
  const FIN = '120363000000000105@g.us';
  chats.registrarGrupos({ [FIN]: { subject: 'FIN · Financeiro' } });
  const { grupos } = enc.painel();
  assert.ok(grupos.some((g) => g.id === FIN && g.name === '👥 FIN · Financeiro'));
});
