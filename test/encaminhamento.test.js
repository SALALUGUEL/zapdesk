// Encaminhamento por setor (etapa 1): protocolos, caixa de saída e cadastro de grupo e responsável por setor.
// O WhatsApp é trocado por um envio falso, e os recibos são simulados pelo barramento 'wa:ack', como no servidor.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-encam-'));

const GRUPO = '120363000000000001@g.us';      // Comercial
const GRUPO_LIC = '120363000000000002@g.us';  // Licitação
const GRUPO_FIN = '120363000000000003@g.us';  // Financeiro
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let db, bus, enc, runMigrations;
let conexao = true;
const envios = [];
// O "WhatsApp" de faz-de-conta. Cada teste pode trocar a resposta.
let responder = () => ({ key: { id: `M${envios.length}` } });
const enviarFalso = async (jid, texto) => { envios.push({ jid, texto }); return responder(jid, texto); };
const item = (id) => db.prepare('SELECT * FROM caixa_saida WHERE id = ?').get(id);
const enviadas = (texto) => envios.filter((e) => e.texto === texto).length;

before(async () => {
  ({ db } = await import('../src/db.js'));
  ({ bus } = await import('../src/chats.js'));
  enc = await import('../src/encaminhamento.js'); // registra a migração 018 (e importa as 015–017, que ela usa)
  ({ runMigrations } = await import('../src/core/migrate.js'));
  runMigrations();
  enc.configurarEnvio({ enviar: enviarFalso, conectado: () => conexao, prazo: 80 });
  enc.iniciarCaixa();
});

test('migração 018: cria as tabelas e, rodando de novo, não faz nada', () => {
  assert.deepEqual(runMigrations(), []);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM schema_migrations WHERE id = '018_encaminhamento'").get().n, 1);
  for (const tabela of ['encaminhamento_setores', 'protocolos', 'caixa_saida']) {
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(tabela), tabela);
  }
});

test('protocolos: numeração por prefixo, sem repetir; MNT fica reservado', () => {
  assert.equal(enc.gerarProtocolo({ prefixo: 'com', departmentId: 1 }), 'COM-000001');
  assert.equal(enc.gerarProtocolo({ prefixo: 'COM' }), 'COM-000002');
  assert.equal(enc.gerarProtocolo({ prefixo: 'LIC' }), 'LIC-000001');
  const muitos = new Set(Array.from({ length: 50 }, () => enc.gerarProtocolo({ prefixo: 'FIN' })));
  assert.equal(muitos.size, 50);
  assert.ok(muitos.has('FIN-000050'));
  assert.throws(() => enc.gerarProtocolo({ prefixo: 'MNT' }), /reservado/);
  assert.throws(() => enc.gerarProtocolo({ prefixo: 'X' }), /inválido/);
  assert.throws(() => enc.gerarProtocolo({ prefixo: 'ABCDE' }), /inválido/);
});

test('cadastro: cada setor começa com o prefixo sugerido; a manutenção fica fora', () => {
  const prefixos = Object.fromEntries(enc.painel().setores.map((s) => [s.name, s.prefixo]));
  assert.deepEqual(prefixos, {
    Comercial: 'COM',
    'Licitação': 'LIC',
    Financeiro: 'FIN',
    'Frota (Suporte/Manutenção Veículos)': 'FRO',
    'Recursos Humanos': 'RH',
    'Jurídico': 'JUR',
  });
});

test('cadastro: grupo só da lista, prefixo livre, responsável e contato validados', () => {
  db.prepare("INSERT INTO chats (id, name, status) VALUES (?, ?, 'fila')").run(GRUPO, 'Comercial Cuiabá');
  db.prepare("INSERT INTO chats (id, name, status) VALUES (?, ?, 'fila')").run(GRUPO_LIC, 'Licitações');
  const manutencao = db.prepare("SELECT id FROM departments WHERE intake = 'manutencao'").get().id;
  assert.throws(() => enc.salvarSetor(manutencao, { prefixo: 'ROT' }), /não encontrado/);
  assert.throws(() => enc.salvarSetor(1, { prefixo: 'C' }), /2 a 4 letras/);
  assert.throws(() => enc.salvarSetor(1, { prefixo: 'MNT' }), /reservado/);
  assert.throws(() => enc.salvarSetor(1, { grupo_jid: '120363999999999999@g.us' }), /grupo da lista/);
  assert.throws(() => enc.salvarSetor(1, { grupo_jid: '5567999990000@s.whatsapp.net' }), /grupo da lista/);
  assert.throws(() => enc.salvarSetor(1, { responsavel: 'x'.repeat(81) }), /80 letras/);
  assert.throws(() => enc.salvarSetor(1, { responsavel_contato: 'não sei' }), /Contato do responsável inválido/);
  assert.throws(() => enc.salvarSetor(1, { responsavel_contato: GRUPO }), /Contato do responsável inválido/);
  enc.salvarSetor(1, { prefixo: 'com', grupo_jid: GRUPO, responsavel: '  Ana  ', responsavel_contato: '67 99999-0000' });
  const c = db.prepare('SELECT prefixo, grupo_jid, responsavel, responsavel_contato FROM encaminhamento_setores WHERE department_id = 1').get();
  assert.deepEqual(c, { prefixo: 'COM', grupo_jid: GRUPO, responsavel: 'Ana', responsavel_contato: '5567999990000@s.whatsapp.net' });
  assert.throws(() => enc.salvarSetor(2, { prefixo: 'COM', grupo_jid: GRUPO_LIC }), /já é usado pelo setor Comercial/);
  enc.salvarSetor(2, { prefixo: 'LIC', grupo_jid: GRUPO_LIC });
  assert.equal(enc.painel().setores.find((s) => s.name === 'Licitação').grupo_nome, 'Licitações');
});

test('caixa: a mesma chave não entra duas vezes; mensagem vazia é recusada', () => {
  const a = enc.enfileirar({ chave: 'caixa-1', departmentId: 1, texto: 'Olá' });
  const b = enc.enfileirar({ chave: 'caixa-1', departmentId: 1, texto: 'Olá de novo' });
  assert.equal(a.criado, true);
  assert.equal(b.criado, false);
  assert.equal(b.item.id, a.item.id);
  assert.equal(b.item.texto, 'Olá');
  assert.throws(() => enc.enfileirar({ chave: 'vazia', texto: '   ' }), /vazia/);
});

test('caixa: sem grupo fica "sem grupo configurado" e sai sozinha quando o grupo é configurado', async () => {
  db.prepare("INSERT INTO chats (id, name, status) VALUES (?, ?, 'fila')").run(GRUPO_FIN, 'Financeiro');
  const x = enc.enfileirar({ chave: 'fin-1', departmentId: 3, texto: 'Pedido de financeiro' }).item;
  await enc.processarCaixa(); // o "Olá" do Comercial sai; o do Financeiro ainda não tem grupo
  assert.equal(enviadas('Olá'), 1);
  assert.equal(item(x.id).status, 'sem_destino');
  assert.equal(enviadas('Pedido de financeiro'), 0);
  enc.salvarSetor(3, { prefixo: 'FIN', grupo_jid: GRUPO_FIN });
  await enc.processarCaixa();
  assert.equal(item(x.id).status, 'enviado');
  assert.equal(item(x.id).destino, GRUPO_FIN);
  assert.equal(enviadas('Pedido de financeiro'), 1);
});

test('caixa: sem conexão espera; recibo do servidor não basta; "entregue" só com recibo de entrega', async () => {
  conexao = false;
  const d = enc.enfileirar({ chave: 'con-1', departmentId: 1, texto: 'Aguardando conexão' }).item;
  const antes = envios.length;
  await enc.processarCaixa();
  assert.equal(item(d.id).status, 'pendente');
  assert.equal(item(d.id).tentativas, 0); // sem conexão não conta tentativa
  assert.equal(envios.length, antes);     // nada foi tentado
  conexao = true;
  await enc.processarCaixa();
  const enviada = item(d.id);
  assert.equal(enviada.status, 'enviado');
  assert.ok(enviada.msg_id);
  assert.equal(enviada.tentativas, 1);
  bus.emit('wa:ack', { id: enviada.msg_id, status: 2 }); // o servidor recebeu
  assert.equal(item(d.id).status, 'enviado');
  assert.equal(item(d.id).recibo, 2);
  assert.equal(item(d.id).entregue_em, null);
  bus.emit('wa:ack', { id: enviada.msg_id, status: 3 }); // entregue
  assert.equal(item(d.id).status, 'entregue');
  assert.ok(item(d.id).entregue_em);
  bus.emit('wa:ack', { id: enviada.msg_id, status: 2 }); // recibo atrasado não volta atrás
  assert.equal(item(d.id).status, 'entregue');
});

test('caixa: sem identificador do WhatsApp vai para falhou, sem reenviar sozinha; erro de envio tenta até o limite', async () => {
  responder = () => ({});
  const f = enc.enfileirar({ chave: 'sem-id', departmentId: 1, texto: 'Sem identificador' }).item;
  await enc.processarCaixa();
  assert.equal(item(f.id).status, 'falhou');
  assert.match(item(f.id).ultimo_erro, /confira no grupo/);
  await enc.processarCaixa();
  assert.equal(enviadas('Sem identificador'), 1); // um envio só, nada de duplicar
  let tentativas = 0;
  responder = () => { tentativas++; throw new Error('falha de rede'); };
  const g = enc.enfileirar({ chave: 'erro-1', departmentId: 1, texto: 'Com erro' }).item;
  await enc.processarCaixa();
  assert.deepEqual([item(g.id).status, item(g.id).tentativas], ['pendente', 1]);
  await enc.processarCaixa();
  assert.deepEqual([item(g.id).status, item(g.id).tentativas], ['pendente', 2]);
  await enc.processarCaixa();
  assert.equal(item(g.id).status, 'falhou');
  assert.equal(item(g.id).tentativas, 3);
  assert.equal(item(g.id).ultimo_erro, 'falha de rede');
  assert.equal(tentativas, 3);
});

test('reenviar: só quem falhou; depois de reenviar, sai', async () => {
  responder = (jid, texto) => ({ key: { id: `RE${envios.length}` } });
  const g = db.prepare("SELECT id FROM caixa_saida WHERE chave = 'erro-1'").get().id;
  const reenviada = await enc.reenviar(g);
  assert.equal(reenviada.status, 'enviado');
  assert.equal(reenviada.tentativas, 1);
  await assert.rejects(enc.reenviar(g), /Só dá para reenviar/);
});

test('caixa: recusa do WhatsApp depois do envio volta para a fila e, no limite, vira falhou', async () => {
  responder = () => ({ key: { id: `RC${envios.length}` } });
  const h = enc.enfileirar({ chave: 'recusa-1', departmentId: 1, texto: 'Recusada' }).item;
  await enc.processarCaixa();
  assert.equal(item(h.id).status, 'enviado');
  for (let n = 2; n <= 3; n++) {
    bus.emit('wa:ack', { id: item(h.id).msg_id, status: -1, code: 479 }); // recusa: a caixa tenta de novo sozinha
    await enc.processarCaixa();
    assert.equal(item(h.id).status, 'enviado');
    assert.equal(item(h.id).tentativas, n);
  }
  bus.emit('wa:ack', { id: item(h.id).msg_id, status: -1, code: 479 }); // terceira recusa: chegou ao limite
  await enc.processarCaixa();
  assert.equal(item(h.id).status, 'falhou');
  assert.equal(item(h.id).ultimo_erro, 'o WhatsApp recusou a mensagem (código 479)');
  assert.equal(enviadas('Recusada'), 3);
});

test('caixa: recibo que chega antes de gravarmos o identificador não se perde', async () => {
  responder = (jid, texto) => {
    if (texto !== 'Recibo antecipado') return { key: { id: `OR${envios.length}` } };
    bus.emit('wa:ack', { id: 'ANT-1', status: 3 }); // o recibo chega enquanto o envio ainda não voltou
    return { key: { id: 'ANT-1' } };
  };
  const k = enc.enfileirar({ chave: 'ant-1', departmentId: 1, texto: 'Recibo antecipado' }).item;
  await enc.processarCaixa();
  assert.equal(item(k.id).status, 'entregue');
});

test('caixa: processamentos ao mesmo tempo não enviam duas vezes', async () => {
  const m = enc.enfileirar({ chave: 'par-1', departmentId: 1, texto: 'Simultânea' }).item;
  responder = async () => { await sleep(30); return { key: { id: `SIM${envios.length}` } }; };
  await Promise.all([enc.processarCaixa(), enc.processarCaixa(), enc.processarCaixa()]);
  assert.equal(enviadas('Simultânea'), 1);
  assert.equal(item(m.id).status, 'enviado');
});

test('caixa: WhatsApp que não responde no prazo vai para falhou, avisando que a mensagem pode ter chegado', async () => {
  responder = () => new Promise(() => {});
  const p = enc.enfileirar({ chave: 'prazo-1', departmentId: 1, texto: 'Sem resposta' }).item;
  await enc.processarCaixa();
  assert.equal(item(p.id).status, 'falhou');
  assert.match(item(p.id).ultimo_erro, /pode ter chegado/);
});

test('teste do setor: sem grupo não envia; com grupo envia sem gastar número de protocolo', async () => {
  await assert.rejects(enc.testarSetor(5), /Escolha o grupo/); // Recursos Humanos ainda não tem grupo
  responder = (jid, texto) => ({ key: { id: `TST${envios.length}` } });
  const r = await enc.testarSetor(1);
  assert.equal(r.status, 'enviado');
  assert.equal(r.destino, GRUPO);
  assert.equal(r.protocolo, null);
  assert.match(r.texto, /Teste do ZapDesk/);
  assert.equal(enc.gerarProtocolo({ prefixo: 'COM' }), 'COM-000003'); // o teste não usou número de protocolo
});

test('painel: grupos, conexão, resumo e caixa com o mais recente primeiro', () => {
  const p = enc.painel();
  assert.equal(p.conectado, true);
  assert.ok(p.grupos.some((g) => g.id === GRUPO));
  const comercial = p.setores.find((s) => s.name === 'Comercial');
  assert.equal(comercial.grupo_nome, 'Comercial Cuiabá');
  assert.equal(comercial.contato, '67999990000');
  assert.ok(p.resumo.entregue >= 1 && p.resumo.falhou >= 1);
  assert.ok(p.itens.every((i, n, todos) => n === 0 || todos[n - 1].id > i.id));
});
