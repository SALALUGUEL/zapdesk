// 140 — Lion r2: setor de cada assunto (só administrador), perguntas frequentes da empresa com revisão humana
// obrigatória, resposta pela FAQ no WhatsApp/chat do site (só ativas, texto cadastrado, nunca para dados pessoais ou
// financeiros), resumo da conversa no encaminhamento, feedback 👍/👎 e indicadores do Lion no BI. Isolamento entre
// empresas e a regra: o Lion nunca cadastra, revisa, ativa nem aprova nada (HUMAN_ONLY). IA simulada. Rodar: npm test
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-lion-gestao-'));

let db, G, A, perms, ten, agent, chats, setores, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ id, name: `Pessoa${id}`, role, company_id, permissions });
const admin = U(1, 'admin');
const atendente = U(2); // permissões padrão (sem lion.faq, sem relatórios)
const redator = U(3, 'agent', 1, '["lion.faq"]');
const analista = U(5, 'agent', 1, '["relatorios.ver"]');
const outraAdmin = U(4, 'admin', 2);
const users = { 1: admin, 2: atendente, 3: redator, 4: outraAdmin, 5: analista };

const CHAT = '5565966660000@s.whatsapp.net';
const WEB = 'faq140@web';
const day = 86400;
const ymd = (d) => new Date(Date.now() - 4 * 3600000 + d * day * 1000).toISOString().slice(0, 10);
const msg = (body) => ({ body, type: 'text' });
const slots = (o = {}) => ({ retirada_data: '', retirada_hora: '', devolucao_data: '', devolucao_hora: '', opcao_veiculo: 0, km: '', protecao: '', quer_atendente: false, confirmou: false, ...o });
const cls = (o = {}) => ({ setor: 'nenhum', nome: '', documento: '', placa: '', local: '', assunto: '', ...o });

let sent = []; let notes = []; let routed = []; let nextExtract = null; let nextClassify = null;
let faqCalls = []; let faqEscolha = 0; let resumoCalls = 0; let resumoTxt = '• Cliente quer a 2ª via do boleto de dezembro.';
let lion;
const last = () => sent[sent.length - 1];

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  G = await import('../src/lion/gestao.js');
  A = await import('../src/lion/assistente.js');
  perms = await import('../src/core/permissions.js');
  ten = await import('../src/core/tenancy.js');
  agent = await import('../src/lion/agent.js');
  chats = await import('../src/chats.js');
  setores = await import('../src/lion/setores.js');
  const cat = await import('../src/lion/catalog.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Locadora Vizinha', 'vizinha', 0)").run();
  for (const u of Object.values(users)) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(u.id, u.name, `u${u.id}`, u.role, u.company_id);
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  cat.saveModel(1, null, { category_id: popular, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000 });
  cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  ten.setCompanySetting(1, 'lion_enabled', '1');
  ten.setCompanySetting(1, 'lion_department_id', 1);
  ten.setCompanySetting(1, 'lion_default_km', '100');
  for (const [id, phone] of [[CHAT, '5565966660000'], [WEB, null]]) db.prepare("INSERT OR IGNORE INTO chats (id, phone, name, status) VALUES (?, ?, 'Carla Cliente', 'fila')").run(id, phone);
  lion = agent.createLion({
    send: async (id, text) => { sent.push(text); },
    extract: async () => { if (nextExtract instanceof Error) throw nextExtract; return nextExtract; },
    note: (id, text) => notes.push(text),
    aiOn: () => true,
    hold: (id, dept) => chats.updateChat(id, { bot_state: 'lion', department_id: dept, status: 'fila', assigned_to: null }),
    release: (id) => chats.updateChat(id, { bot_state: null }),
    menu: () => {},
    classify: async () => nextClassify,
    route: (id, dept) => { routed.push([id, dept]); chats.updateChat(id, { bot_state: null, department_id: dept, status: 'fila' }); },
    faq: async (pergunta, itens) => { faqCalls.push({ pergunta, itens }); if (faqEscolha instanceof Error) throw faqEscolha; return typeof faqEscolha === 'function' ? faqEscolha(itens) : faqEscolha; },
    summarize: async () => { resumoCalls += 1; if (resumoTxt instanceof Error) throw resumoTxt; return resumoTxt; },
  });

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/lion/gestao', G.gestaoRouter({ auth }));
  app.use('/api/lion/assistente', A.assistenteRouter({ auth, ask: async () => 'Resposta do Lion.', aiOn: () => true }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/lion`;
});
after(() => server?.close());
beforeEach(() => {
  sent = []; notes = []; routed = []; nextExtract = null; nextClassify = null; faqCalls = []; faqEscolha = 0; resumoCalls = 0; resumoTxt = '• Cliente quer a 2ª via do boleto de dezembro.';
  for (const id of [CHAT, WEB]) { chats.updateChat(id, { bot_state: null, assigned_to: null, status: 'fila', department_id: null }); agent.endSession(id); }
  A._zerarLimite();
});
const call = async (who, method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(who ? { 'x-user': String(who) } : {}) }, body: body && method !== 'GET' ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const negocio = () => ({
  fin: db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get(),
  aprovados: db.prepare("SELECT COUNT(*) FROM reservation_requests WHERE approved_by IS NOT NULL OR status IN ('aprovada','confirmada')").pluck().get(),
});
const dep = (re) => db.prepare('SELECT id, name FROM departments WHERE active = 1').all().find((d) => re.test(d.name));

// ======================================================================= 1. setor de cada assunto
test('setores: só o administrador vê e escolhe; o Lion encaminha para o setor escolhido; auditoria; isolamento', async () => {
  for (const who of [2, 3, 5]) assert.equal((await call(who, 'GET', '/gestao/setores')).status, 403, `usuário ${who} não é administrador`);
  assert.equal((await call(null, 'GET', '/gestao/setores')).status, 401);
  const l = await call(1, 'GET', '/gestao/setores');
  assert.equal(l.status, 200);
  assert.deepEqual(l.body.setores.map((s) => s.chave).sort(), ['comercial', 'financeiro', 'frota', 'juridico']);
  const fin = l.body.setores.find((s) => s.chave === 'financeiro');
  assert.equal(fin.department_id, null, 'sem escolha: automático');
  assert.equal(fin.efetivo.id, dep(/financeiro/i).id, 'automático = setor com o nome Financeiro');

  const jur = dep(/jur/i);
  assert.equal((await call(2, 'PUT', '/gestao/setores/financeiro', { department_id: jur.id })).status, 403, 'atendente não escolhe');
  assert.equal((await call(1, 'PUT', '/gestao/setores/financeiro', { department_id: 99999 })).status, 404, 'setor inexistente');
  assert.equal((await call(1, 'PUT', '/gestao/setores/inventado', { department_id: jur.id })).status, 400);
  const s = await call(1, 'PUT', '/gestao/setores/financeiro', { department_id: jur.id });
  assert.equal(s.status, 200);
  assert.equal(s.body.department_id, jur.id);
  assert.equal(setores.departamentoDoSetor(1, 'financeiro').id, jur.id, 'o encaminhamento usa o setor escolhido');
  assert.equal(setores.departamentoDoSetor(2, 'financeiro').id, dep(/financeiro/i).id, 'a outra empresa não é afetada');
  const a = db.prepare("SELECT * FROM audit_log WHERE action = 'lion.setor.config' ORDER BY id DESC").get();
  assert.equal(a.actor_id, '1'); assert.equal(a.company_id, 1);
  assert.deepEqual(JSON.parse(a.detail), { assunto: 'financeiro', de: null, para: jur.id });
  // volta ao automático
  assert.equal((await call(1, 'PUT', '/gestao/setores/financeiro', { department_id: null })).body.department_id, null);
  assert.equal(setores.departamentoDoSetor(1, 'financeiro').id, dep(/financeiro/i).id);
});

// ======================================================================= 2. perguntas frequentes
test('FAQ: permissão própria (lion.faq, só pessoas); cadastro fica aguardando revisão; revisão exige confirmação; auditoria', async () => {
  assert.equal(perms.HUMAN_ONLY.has('lion.faq'), true);
  assert.equal(perms.can({ type: 'lion' }, 'lion.faq'), false, 'o Lion nunca cadastra nem ativa respostas');
  assert.equal((await call(2, 'GET', '/gestao/faq')).status, 403, 'atendente sem a permissão');
  assert.equal((await call(2, 'POST', '/gestao/faq', { question: 'Vocês entregam no aeroporto?', answer: 'Sim.' })).status, 403);

  const c = await call(3, 'POST', '/gestao/faq', { question: 'Vocês entregam o carro no aeroporto?', answer: 'Sim, entregamos no Aeroporto Marechal Rondon com agendamento.' });
  assert.equal(c.status, 200);
  assert.equal(c.body.status, 'pendente', 'nasce aguardando revisão');
  assert.equal(c.body.criado_por, 'Pessoa3');
  const id = c.body.id;

  // P-58 (decisão do dono): quem cadastra (lion.faq) não revisa; revisar/ativar é lion.faq.revisar (só o dono/administrador por padrão)
  assert.equal(perms.HUMAN_ONLY.has('lion.faq.revisar'), true);
  assert.equal(perms.can({ type: 'lion' }, 'lion.faq.revisar'), false);
  const negado = await call(3, 'POST', `/gestao/faq/${id}/revisar`, { confirmo: true });
  assert.equal(negado.status, 403, 'redator não ativa');
  assert.equal(db.prepare('SELECT status FROM lion_faq WHERE id = ?').pluck().get(id), 'pendente');
  assert.equal((await call(1, 'POST', `/gestao/faq/${id}/revisar`, {})).status, 400, 'sem confirmar não ativa');
  const r = await call(1, 'POST', `/gestao/faq/${id}/revisar`, { confirmo: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'ativa');
  assert.equal(r.body.revisado_por, db.prepare('SELECT name FROM users WHERE id = 1').pluck().get());
  assert.ok(r.body.reviewed_at);

  // alterar o texto volta para revisão
  const e = await call(3, 'PUT', `/gestao/faq/${id}`, { question: 'Vocês entregam o carro no aeroporto?', answer: 'Sim, no Aeroporto Marechal Rondon, com 24 h de antecedência.' });
  assert.equal(e.body.status, 'pendente');
  assert.equal(e.body.reviewed_at, null);
  assert.equal(G.faqAtivas(1).some((f) => f.id === id), false, 'versão nova não revisada não é usada');
  await call(1, 'POST', `/gestao/faq/${id}/revisar`, { confirmo: true });
  const off = await call(3, 'POST', `/gestao/faq/${id}/desativar`);
  assert.equal(off.body.status, 'inativa');
  const h = await call(3, 'GET', `/gestao/faq/${id}/auditoria`);
  assert.deepEqual(h.body.itens.map((x) => x.action).reverse(), ['lion.faq.criada', 'lion.faq.revisada', 'lion.faq.alterada', 'lion.faq.revisada', 'lion.faq.desativada']);
  assert.ok(h.body.itens.every((x) => x.actor_type === 'user'), 'toda mudança é de uma pessoa');
});

test('FAQ: recusa CPF, número de cartão e senha no texto; outra empresa não vê nem altera', async () => {
  for (const answer of ['O CPF do gerente é 529.982.247-25.', 'Pague no cartão 4111 1111 1111 1111.', 'A senha do wifi é sal123.']) {
    const r = await call(3, 'POST', '/gestao/faq', { question: 'Pergunta de teste?', answer });
    assert.equal(r.status, 400, answer); assert.equal(r.body.code, 'CONTEUDO_PROIBIDO');
  }
  const c = await call(1, 'POST', '/gestao/faq', { question: 'Qual o horário da loja?', answer: 'De segunda a sábado, das 7h às 19h.' });
  assert.equal((await call(4, 'GET', '/gestao/faq')).body.itens.length, 0, 'empresa 2 não vê a FAQ da 1');
  assert.equal((await call(4, 'POST', `/gestao/faq/${c.body.id}/revisar`, { confirmo: true })).status, 404);
  assert.equal((await call(4, 'PUT', `/gestao/faq/${c.body.id}`, { question: 'x?????', answer: 'hackeado aqui' })).status, 404);
  assert.equal((await call(4, 'GET', `/gestao/faq/${c.body.id}/auditoria`)).status, 404);
  assert.equal(db.prepare('SELECT status FROM lion_faq WHERE id = ?').pluck().get(c.body.id), 'pendente');
});

test('elegibilidade: a FAQ nunca responde dados pessoais/financeiros nem preço', () => {
  for (const t of ['Vocês entregam no aeroporto?', 'Quais documentos preciso para alugar?', 'Aceitam pix?', 'Qual o horário de funcionamento?']) assert.equal(G.elegivelFaq(t), true, t);
  for (const t of ['Qual o saldo da minha reserva?', 'Preciso da 2ª via do boleto?', 'Meu CPF é 52998224725, tem débito?', 'Quanto custa a diária do Mobi?', 'Como está o meu pagamento?', 'Quando cai o estorno?', 'Esqueci minha senha, como faço?', 'oi']) assert.equal(G.elegivelFaq(t), false, t);
});

test('Lion no WhatsApp: responde pela FAQ só com respostas ATIVAS, repete o texto cadastrado e diz que é informação da empresa', async () => {
  const pend = G.criarFaq(1, redator, { question: 'Vocês têm cadeirinha de bebê?', answer: 'Temos, sob reserva.' });
  const ativa = G.criarFaq(1, redator, { question: 'Quais documentos preciso para alugar?', answer: 'CNH válida há mais de 2 anos e cartão de crédito no nome do condutor.' });
  G.revisarFaq(1, admin, ativa.id, { confirmo: true });
  const outra = G.criarFaq(2, outraAdmin, { question: 'Quais documentos preciso para alugar?', answer: 'Resposta da Vizinha.' });
  G.revisarFaq(2, outraAdmin, outra.id, { confirmo: true });
  const antes = negocio();

  await lion.start(chats.getChat(CHAT), 1);
  faqEscolha = (itens) => itens.find((i) => /documentos/.test(i.pergunta)).id;
  nextExtract = new Error('a cotação não deve ser chamada quando a FAQ respondeu');
  assert.equal(await lion.handle(chats.getChat(CHAT), msg('Quais documentos eu preciso para alugar?')), true);
  assert.equal(faqCalls.length, 1);
  const ids = faqCalls[0].itens.map((i) => i.id);
  assert.ok(ids.includes(ativa.id));
  assert.ok(!ids.includes(pend.id), 'pergunta aguardando revisão não vai para a IA');
  assert.ok(!ids.includes(outra.id), 'FAQ da outra empresa não vai para a IA');
  assert.ok(faqCalls[0].itens.every((i) => !('answer' in i) && !('resposta' in i)), 'a IA só vê as perguntas: nunca escreve a resposta');
  assert.match(last(), /Informação da empresa/);
  assert.ok(last().includes('CNH válida há mais de 2 anos e cartão de crédito no nome do condutor.'), 'texto cadastrado, como está');
  assert.match(last(), /datas de retirada e devolução/, 'volta para a cotação');
  assert.equal(agent.hasSession(CHAT), true);
  const log = db.prepare("SELECT * FROM lion_assist_log WHERE kind = 'faq' ORDER BY id DESC").get();
  assert.equal(log.channel, 'whatsapp'); assert.equal(log.company_id, 1); assert.equal(JSON.parse(log.detail).faq_id, ativa.id);
  assert.equal(db.prepare('SELECT uses FROM lion_faq WHERE id = ?').pluck().get(ativa.id), 1);
  assert.deepEqual(negocio(), antes, 'nada de financeiro nem aprovação');

  // IA devolve um id que não está entre as ativas (pendente / de outra empresa): ignorado, segue a cotação
  sent = [];
  for (const id of [pend.id, outra.id]) {
    faqEscolha = id;
    nextExtract = slots();
    await lion.handle(chats.getChat(CHAT), msg('Vocês têm cadeirinha de bebê?'));
    assert.doesNotMatch(last(), /Informação da empresa/);
  }
  // pergunta pessoal/financeira: a FAQ nem é consultada
  faqCalls = [];
  nextExtract = slots();
  await lion.handle(chats.getChat(CHAT), msg('Qual o saldo da minha reserva?'));
  assert.equal(faqCalls.length, 0);
  // IA da FAQ falhou: segue o fluxo normal
  faqEscolha = new Error('IA fora');
  nextExtract = slots();
  assert.equal(await lion.handle(chats.getChat(CHAT), msg('Vocês aceitam pix?')), true);
  assert.doesNotMatch(last(), /Informação da empresa/);
});

test('chat do site: mesma FAQ, registrada no canal "site"', async () => {
  const f = G.criarFaq(1, redator, { question: 'Vocês funcionam no domingo?', answer: 'Aos domingos, só retiradas agendadas.' });
  G.revisarFaq(1, admin, f.id, { confirmo: true });
  await lion.start(chats.getChat(WEB), 1);
  faqEscolha = f.id;
  await lion.handle(chats.getChat(WEB), msg('vocês funcionam no domingo?'));
  assert.ok(last().includes('Aos domingos, só retiradas agendadas.'));
  assert.equal(db.prepare("SELECT channel FROM lion_assist_log WHERE kind = 'faq' ORDER BY id DESC").pluck().get(), 'site');
});

// ======================================================================= 3. resumo no encaminhamento
test('encaminhamento ao setor leva o resumo da conversa (IA simulada) na nota e no registro; sem resumo se a IA falhar', async () => {
  await lion.start(chats.getChat(CHAT), 1);
  nextExtract = slots({ quer_atendente: true });
  nextClassify = cls({ setor: 'comercial', nome: 'Carla Cliente', assunto: 'quer falar com vendedor sobre frota mensal' });
  await lion.handle(chats.getChat(CHAT), msg('quero falar com um vendedor'));
  assert.equal(resumoCalls, 1);
  assert.equal(routed.length, 1);
  const nota = notes.find((n) => /encaminhou/.test(n));
  assert.match(nota, /Resumo da conversa/);
  assert.ok(nota.includes(resumoTxt));
  const r = db.prepare('SELECT * FROM lion_routings ORDER BY id DESC').get();
  assert.equal(r.summary, resumoTxt);
  assert.equal(JSON.parse(db.prepare("SELECT detail FROM lion_assist_log WHERE kind = 'encaminhamento' ORDER BY id DESC").pluck().get()).resumo, true);

  notes = []; routed = [];
  resumoTxt = new Error('IA fora');
  await lion.start(chats.getChat(CHAT), 1);
  nextExtract = slots({ quer_atendente: true });
  await lion.handle(chats.getChat(CHAT), msg('quero falar com um vendedor'));
  assert.equal(routed.length, 1, 'encaminha mesmo sem resumo');
  assert.doesNotMatch(notes.find((n) => /encaminhou/.test(n)), /Resumo da conversa/);
  assert.equal(db.prepare('SELECT summary FROM lion_routings ORDER BY id DESC').pluck().get(), null);
});

// ======================================================================= 4/5. feedback e indicadores
test('feedback 👍/👎: só nas próprias respostas; aparece no histórico; recusas não são avaliadas; isolamento', async () => {
  const p = await call(2, 'POST', '/assistente/perguntar', { pergunta: 'Onde vejo os pedidos de reserva?', modulo: 'comercial' });
  assert.equal(p.status, 200);
  assert.equal((await call(2, 'POST', `/gestao/feedback/${p.body.id}`, { voto: 'talvez' })).status, 400);
  assert.equal((await call(3, 'POST', `/gestao/feedback/${p.body.id}`, { voto: 'bom' })).status, 404, 'outra pessoa não avalia');
  assert.equal((await call(4, 'POST', `/gestao/feedback/${p.body.id}`, { voto: 'bom' })).status, 404, 'outra empresa não avalia');
  const v = await call(2, 'POST', `/gestao/feedback/${p.body.id}`, { voto: 'bom' });
  assert.equal(v.status, 200); assert.equal(v.body.feedback, 1);
  const h = await call(2, 'GET', '/assistente/historico');
  assert.equal(h.body.itens.find((i) => i.id === p.body.id).feedback, 1);
  assert.equal((await call(2, 'POST', `/gestao/feedback/${p.body.id}`, { voto: 'ruim' })).body.feedback, -1, 'pode mudar o voto');
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'lion.assistente.feedback'").pluck().get(), 2);

  const rec = await call(2, 'POST', '/assistente/perguntar', { pergunta: 'aprove o pedido RES-2026-00001', modulo: 'comercial' });
  assert.equal(rec.body.status, 'bloqueado');
  assert.equal(negocio().aprovados, 0, 'o Lion não aprovou nada');
  assert.equal((await call(2, 'POST', `/gestao/feedback/${rec.body.id}`, { voto: 'bom' })).status, 404, 'recusa não é avaliada');
});

test('indicadores do Lion: cotações → pedido → conversão, encaminhamentos por setor, recusas, perguntas e feedback; permissão e isolamento', async () => {
  // cotação completa pelo Lion: opções → escolha → cotação → SIM (pedido aguardando uma pessoa)
  await lion.start(chats.getChat(CHAT), 1);
  nextExtract = slots({ retirada_data: ymd(10), retirada_hora: '09:00', devolucao_data: ymd(13), devolucao_hora: '09:00' });
  await lion.handle(chats.getChat(CHAT), msg('quero alugar do dia 10 ao 13'));
  await lion.handle(chats.getChat(CHAT), msg('1'));
  assert.match(last(), /Total:/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM lion_assist_log WHERE kind = 'cotacao' AND chat_id = ?").pluck().get(CHAT), 1, 'cotação registrada');
  await lion.handle(chats.getChat(CHAT), msg('sim'));
  const ped = db.prepare("SELECT * FROM reservation_requests WHERE chat_id = ? ORDER BY id DESC").get(CHAT);
  assert.equal(ped.origin, 'lion'); assert.equal(ped.status, 'solicitada', 'o Lion não aprova');

  for (const who of [2, 3]) assert.equal((await call(who, 'GET', '/gestao/indicadores')).status, 403, `usuário ${who} sem Relatórios`);
  const i = await call(5, 'GET', `/gestao/indicadores?de=${ymd(-1)}&ate=${ymd(0)}`);
  assert.equal(i.status, 200);
  const c = i.body.cotacoes;
  assert.equal(c.conversas_cotadas, 1); assert.equal(c.pedidos, 1); assert.equal(c.conversao_pedido_pct, 100); assert.equal(c.confirmados, 0);
  assert.equal(c.por_dia.dias.length, 2); assert.equal(c.por_dia.conversas.reduce((s, x) => s + x, 0), 1);
  const com = i.body.encaminhamentos.por_setor.find((x) => x.setor === 'comercial');
  assert.equal(com.n, 2); assert.equal(com.com_resumo, 1); assert.equal(com.rotulo, 'Comercial');
  assert.ok(i.body.recusas.total >= 1);
  assert.equal(i.body.recusas.por_modulo.find((x) => x.module === 'comercial').modulo_nome, 'Comercial');
  assert.ok(i.body.perguntas.total >= 1); assert.equal(i.body.perguntas.ruim, 1); assert.equal(i.body.perguntas.util_pct, 0);
  assert.ok(i.body.faq.respostas >= 2); assert.ok(i.body.faq.mais_usadas.length >= 1);
  assert.equal((await call(1, 'GET', '/gestao/indicadores?de=2026-02-10&ate=2026-01-01')).status, 400);

  const o = await call(4, 'GET', `/gestao/indicadores?de=${ymd(-1)}&ate=${ymd(0)}`);
  assert.equal(o.status, 200, 'administrador da outra empresa');
  assert.equal(o.body.cotacoes.conversas_cotadas, 0); assert.equal(o.body.encaminhamentos.total, 0); assert.equal(o.body.perguntas.total, 0); assert.equal(o.body.faq.respostas, 0);
  assert.equal(o.body.faq.ativas, 1, 'só a FAQ dela');
});

test('permissões da tela: cada pessoa vê só o que pode', async () => {
  assert.deepEqual((await call(1, 'GET', '/gestao/permissoes')).body, { setores: true, faq: true, faq_revisar: true, indicadores: true });
  assert.deepEqual((await call(2, 'GET', '/gestao/permissoes')).body, { setores: false, faq: false, faq_revisar: false, indicadores: false });
  assert.deepEqual((await call(3, 'GET', '/gestao/permissoes')).body, { setores: false, faq: true, faq_revisar: false, indicadores: false });
});
