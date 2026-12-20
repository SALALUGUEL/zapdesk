// 132 — Lion no atendimento (WhatsApp e chat do site): assunto de outro setor → coleta dos dados mínimos →
// fila do setor que já existe, com nota, protocolo, registro e auditoria. O Lion nunca resolve nem decide nada
// do setor (sem cobrança, baixa, estorno ou chamado criados). WhatsApp e IA simulados. Rodar: npm test
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-lion-enc-'));

let db, ten, agent, chats, setores, lion;
let sent = []; let notes = []; let routed = []; let released = []; let nextExtract = null; let nextClassify = null; let classifyCalls = 0;
const CHAT = '5565977770000@s.whatsapp.net';
const WEB = 'abc123@web';
const msg = (body) => ({ body, type: 'text' });
const last = () => sent[sent.length - 1];
const slots = (o = {}) => ({ retirada_data: '', retirada_hora: '', devolucao_data: '', devolucao_hora: '', opcao_veiculo: 0, km: '', protecao: '', quer_atendente: false, confirmou: false, ...o });
const cls = (o = {}) => ({ setor: 'nenhum', nome: '', documento: '', placa: '', local: '', assunto: '', ...o });
let FIN, FROTA, JUR;

function novoLion(extra = {}) {
  return agent.createLion({
    send: async (id, text) => { sent.push(text); },
    extract: async () => nextExtract,
    note: (id, text) => notes.push(text),
    aiOn: () => true,
    hold: (id, dept) => chats.updateChat(id, { bot_state: 'lion', department_id: dept, status: 'fila', assigned_to: null }),
    release: (id) => { released.push(id); chats.updateChat(id, { bot_state: null }); },
    menu: () => {},
    classify: async () => { classifyCalls += 1; if (nextClassify instanceof Error) throw nextClassify; return nextClassify; },
    route: (id, dept) => { routed.push([id, dept]); chats.updateChat(id, { bot_state: null, department_id: dept, status: 'fila' }); },
    ...extra,
  });
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  ten = await import('../src/core/tenancy.js');
  agent = await import('../src/lion/agent.js');
  chats = await import('../src/chats.js');
  setores = await import('../src/lion/setores.js');
  ten.setCompanySetting(1, 'lion_enabled', '1');
  ten.setCompanySetting(1, 'lion_department_id', 1);
  const dep = (re) => db.prepare('SELECT id, name FROM departments').all().find((d) => re.test(d.name)).id;
  FIN = dep(/financeiro/i); FROTA = dep(/frota/i); JUR = dep(/jur/i);
  db.prepare("INSERT INTO encaminhamento_setores (department_id, prefixo) VALUES (?, 'FIN') ON CONFLICT(department_id) DO UPDATE SET prefixo = 'FIN'").run(FIN);
  for (const [id, phone] of [[CHAT, '5565977770000'], [WEB, null]]) db.prepare("INSERT OR IGNORE INTO chats (id, phone, name, status) VALUES (?, ?, 'Joana Cliente', 'fila')").run(id, phone);
  lion = novoLion();
});
beforeEach(() => {
  sent = []; notes = []; routed = []; released = []; nextExtract = null; nextClassify = null; classifyCalls = 0;
  for (const id of [CHAT, WEB]) { chats.updateChat(id, { bot_state: null, assigned_to: null, status: 'fila', department_id: null }); agent.endSession(id); }
});
const negocio = () => ({
  fin: db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get(),
  reservas: db.prepare('SELECT COUNT(*) FROM reservation_requests').pluck().get(),
  assist: db.prepare("SELECT COUNT(*) FROM sqlite_master WHERE name = 'ass_calls'").pluck().get() ? db.prepare('SELECT COUNT(*) FROM ass_calls').pluck().get() : 0,
});

test('financeiro: pede só o que falta (CPF), encaminha para a fila do Financeiro com protocolo, nota, registro e auditoria', async () => {
  const antes = negocio();
  await lion.start(chats.getChat(CHAT), 1);
  nextExtract = slots({ quer_atendente: true });
  nextClassify = cls({ setor: 'financeiro', nome: 'Joana Cliente', assunto: '2ª via do boleto de dezembro' });
  assert.equal(await lion.handle(chats.getChat(CHAT), msg('preciso da segunda via do boleto')), true);
  assert.match(last(), /setor \*Financeiro\*/);
  assert.match(last(), /CPF ou CNPJ/);
  assert.doesNotMatch(last(), /nome completo/, 'o nome já foi informado: não pergunta de novo');
  assert.equal(agent.hasSession(CHAT), true, 'segue com o Lion durante a coleta');
  assert.deepEqual(routed, []);

  nextClassify = cls({ setor: 'financeiro', documento: '529.982.247-25' });
  assert.equal(await lion.handle(chats.getChat(CHAT), msg('529.982.247-25')), true);
  assert.deepEqual(routed, [[CHAT, FIN]], 'fila do setor Financeiro que já existe');
  assert.match(last(), /protocolo \*FIN-000001\*/);
  assert.match(last(), /não consigo confirmar valores, pagamentos, estornos/);
  assert.equal(agent.hasSession(CHAT), false);
  assert.equal(chats.getChat(CHAT).department_id, FIN);
  const nota = notes.at(-1);
  assert.match(nota, /encaminhou para o setor \*Financeiro\* — protocolo FIN-000001/);
  assert.match(nota, /Nome: Joana Cliente/); assert.match(nota, /CPF\/CNPJ: 52998224725/); assert.match(nota, /Assunto: 2ª via do boleto/);

  const r = db.prepare('SELECT * FROM lion_routings WHERE chat_id = ?').get(CHAT);
  assert.equal(r.sector, 'financeiro'); assert.equal(r.department_id, FIN); assert.equal(r.protocol, 'FIN-000001'); assert.equal(r.channel, 'whatsapp'); assert.equal(r.company_id, 1);
  const log = db.prepare("SELECT * FROM lion_assist_log WHERE kind = 'encaminhamento' AND chat_id = ?").get(CHAT);
  assert.equal(log.status, 'ok'); assert.equal(log.user_id, null); assert.ok(!log.detail.includes('52998224725'), 'documento mascarado no log');
  const au = db.prepare("SELECT * FROM audit_log WHERE action = 'lion.encaminhou' AND entity_id = ?").get(CHAT);
  assert.equal(au.actor_type, 'lion'); assert.equal(au.company_id, 1);
  assert.ok(!au.detail.includes('52998224725') && !au.detail.includes('Joana'), 'auditoria sem dados pessoais');
  assert.deepEqual(negocio(), antes, 'nenhuma cobrança, baixa, reserva ou chamado criado pelo Lion');
});

test('frota/assistência pelo chat do site: placa, local e ocorrência; vai para o setor de Frota (sem protocolo configurado)', async () => {
  await lion.start(chats.getChat(WEB), 1);
  nextExtract = slots({ quer_atendente: true });
  nextClassify = cls({ setor: 'frota', assunto: 'pneu furado' });
  await lion.handle(chats.getChat(WEB), msg('o pneu furou'));
  assert.match(last(), /placa/); assert.match(last(), /onde você e o carro estão/);
  nextClassify = cls({ setor: 'frota', placa: 'qaa-1a01', local: 'Av. do CPA, em frente ao shopping' });
  await lion.handle(chats.getChat(WEB), msg('QAA1A01, Av do CPA'));
  assert.deepEqual(routed, [[WEB, FROTA]]);
  const r = db.prepare('SELECT * FROM lion_routings WHERE chat_id = ?').get(WEB);
  assert.equal(r.channel, 'site'); assert.equal(r.protocol, null);
  assert.equal(JSON.parse(r.data_json).placa, 'QAA1A01');
});

test('cliente que não responde os dados: depois de 3 perguntas encaminha com o que tiver', async () => {
  await lion.start(chats.getChat(CHAT), 1);
  nextExtract = slots({ quer_atendente: true });
  nextClassify = cls({ setor: 'juridico' });
  await lion.handle(chats.getChat(CHAT), msg('recebi uma notificação'));
  await lion.handle(chats.getChat(CHAT), msg('?'));
  await lion.handle(chats.getChat(CHAT), msg('não sei'));
  assert.deepEqual(routed, []);
  await lion.handle(chats.getChat(CHAT), msg('...'));
  assert.deepEqual(routed, [[CHAT, JUR]]);
});

test('sem classificação (IA falhou ou setor "nenhum") volta ao comportamento antigo: fila do setor do Lion', async () => {
  await lion.start(chats.getChat(CHAT), 1);
  nextExtract = slots({ quer_atendente: true });
  nextClassify = new Error('falha de rede');
  await lion.handle(chats.getChat(CHAT), msg('quero falar com alguém'));
  assert.deepEqual(released, [CHAT]); assert.deepEqual(routed, []);
  await lion.start(chats.getChat(CHAT), 1); released = [];
  nextClassify = cls({ setor: 'nenhum' });
  await lion.handle(chats.getChat(CHAT), msg('quero falar com alguém'));
  assert.deepEqual(released, [CHAT]);
});

test('"ATENDENTE" continua passando na hora, sem IA; Lion sem classify/route funciona como antes', async () => {
  await lion.start(chats.getChat(CHAT), 1);
  await lion.handle(chats.getChat(CHAT), msg('ATENDENTE'));
  assert.equal(classifyCalls, 0); assert.deepEqual(released, [CHAT]);
  const antigo = novoLion({ classify: null, route: null });
  await antigo.start(chats.getChat(CHAT), 1); released = [];
  nextExtract = slots({ quer_atendente: true });
  await antigo.handle(chats.getChat(CHAT), msg('quero o financeiro'));
  assert.deepEqual(released, [CHAT]); assert.deepEqual(routed, []);
});

test('setor escolhido pela empresa (lion_setor_<setor>) e dados inválidos descartados', () => {
  ten.setCompanySetting(1, 'lion_setor_financeiro', JUR);
  assert.equal(setores.departamentoDoSetor(1, 'financeiro').id, JUR);
  ten.setCompanySetting(1, 'lion_setor_financeiro', 0);
  assert.equal(setores.departamentoDoSetor(1, 'financeiro').id, FIN);
  assert.equal(setores.departamentoDoSetor(1, 'xyz'), null);
  const d = setores.juntarDados({ nome: 'Ana' }, { nome: '', documento: '123', placa: 'abc-1d23' });
  assert.deepEqual(d, { nome: 'Ana', placa: 'ABC1D23' }, 'CPF com dígitos errados é ignorado; vazio não apaga');
  assert.throws(() => setores.encaminhar({ chatId: CHAT, setor: 'xyz' }, { route() {}, note() {} }), /Setor desconhecido/);
});
