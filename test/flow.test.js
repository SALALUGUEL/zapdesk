// Testes do LION FLOW: motor, validação, modelos, publicação e versões. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-flow-'));

let db, eng, store;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1 } };

const FLOW = {
  start: 'm',
  nodes: {
    m: { type: 'menu', text: 'Escolha:', options: [{ key: '1', label: 'Vendas', goto: 'h' }, { key: '2', label: 'Cadastro', goto: 'q' }, { key: '3', label: 'Cotação', goto: 'l' }] },
    h: { type: 'condition', check: 'horario', yes: 'v', no: 'fora' },
    v: { type: 'queue', text: 'Indo para vendas', department_id: 1 },
    fora: { type: 'message', text: 'Estamos fechados.', next: 'm' },
    q: { type: 'question', text: 'Qual seu CPF?', save_to: 'doc', next: 'ok' },
    ok: { type: 'message', text: 'Obrigado!', next: null },
    l: { type: 'lion', department_id: 1 },
  },
};

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  eng = await import('../src/flow/engine.js');
  store = await import('../src/flow/store.js');
});

test('motor: menu → condição de horário → oferta de atendente (a fila só com SIM)', () => {
  let o = eng.startFlow(FLOW, { isOpen: true });
  assert.match(o.replies[0], /\*1\* - Vendas/);
  assert.deepEqual(o.state, { node: 'm', attempts: 0 });
  o = eng.stepFlow(FLOW, o.state, '1', { isOpen: true });
  // o setor não recebe a conversa antes: o robô pergunta se o cliente quer um atendente
  assert.equal(o.action, null);
  assert.deepEqual(o.state, { node: '__oferta', dept: 1, attempts: 0 });
  assert.equal(o.replies[0], 'Indo para vendas');
  assert.match(o.replies[1], /Quer falar com um atendente/);
  assert.deepEqual(o.choices, ['Vendas']);
  // SIM: aí sim a conversa vai para a fila do setor
  const sim = eng.stepFlow(FLOW, o.state, 'sim', { isOpen: true });
  assert.equal(sim.state, null);
  assert.deepEqual(sim.action, { type: 'queue', department_id: 1, has_text: false });
  // fora do horário: mensagem e volta ao menu
  o = eng.stepFlow(FLOW, { node: 'm' }, 'vendas', { isOpen: false });
  assert.equal(o.replies[0], 'Estamos fechados.');
  assert.match(o.replies[1], /Escolha:/);
  assert.equal(o.state.node, 'm');
});

test('motor: resposta inválida 3 vezes pergunta se o cliente quer um atendente (fila geral só com SIM)', () => {
  let o = eng.stepFlow(FLOW, { node: 'm', attempts: 0 }, 'oi', {});
  assert.match(o.replies[0], /Não entendi/);
  o = eng.stepFlow(FLOW, o.state, 'hã?', {});
  o = eng.stepFlow(FLOW, o.state, 'xyz', {});
  assert.equal(o.action, null);
  assert.deepEqual(o.state, { node: '__oferta', dept: null, attempts: 0 });
  assert.match(o.replies.at(-1), /Quer falar com um atendente/);
  const sim = eng.stepFlow(FLOW, o.state, 'sim', {});
  assert.deepEqual(sim.action, { type: 'queue', department_id: null, has_text: false });
});

test('motor: pergunta valida CPF e guarda a resposta', () => {
  let o = eng.stepFlow(FLOW, { node: 'm' }, '2', {});
  assert.equal(o.replies[0], 'Qual seu CPF?');
  o = eng.stepFlow(FLOW, o.state, '123', {});
  assert.match(o.replies[0], /não parece válido/);
  o = eng.stepFlow(FLOW, o.state, '529.982.247-25', {});
  assert.deepEqual(o.save, { field: 'doc', value: '529.982.247-25' });
  assert.equal(o.replies[0], 'Obrigado!');
  assert.equal(o.state.node, '__oferta'); // mensagem final sem próximo → o robô pergunta se o cliente quer um atendente
  assert.equal(o.action, null);
});

test('motor: bloco Lion', () => {
  const o = eng.stepFlow(FLOW, { node: 'm' }, '3', {});
  assert.deepEqual(o.action, { type: 'lion', department_id: 1 });
});

test('validação: erros que impedem publicar', () => {
  assert.deepEqual(eng.validateFlow(FLOW, [1]).errors, []);
  const bad = JSON.parse(JSON.stringify(FLOW));
  bad.nodes.m.options.push({ key: '1', label: 'Repetido', goto: 'nada' });
  bad.nodes.loop1 = { type: 'message', text: 'a', next: 'loop2' };
  bad.nodes.loop2 = { type: 'condition', check: 'horario', yes: 'v', no: 'loop1' };
  const r = eng.validateFlow(bad, [1]);
  assert.ok(r.errors.some((e) => /repetido/.test(e)));
  assert.ok(r.errors.some((e) => /não existe/.test(e)));
  assert.ok(r.errors.some((e) => /laço/.test(e)));
  assert.ok(r.warnings.some((w) => /nenhum caminho/.test(w)));
});

test('modelo "menu atual" reproduz o menu clássico', () => {
  const f = store.templateCurrentMenu();
  const deps = db.prepare('SELECT * FROM departments WHERE active = 1 ORDER BY position').all();
  assert.equal(f.nodes.inicio.options.length, deps.length);
  const o = eng.stepFlow(f, { node: 'inicio' }, String(deps[0].position), {});
  assert.equal(o.state.node, '__oferta', 'a escolha do setor abre o robô, que pergunta antes de encaminhar');
  assert.equal(o.state.dept, deps[0].id);
  assert.deepEqual(eng.validateFlow(f, deps.map((d) => d.id)).errors, []);
});

test('modelo LION: 7 departamentos, sem agendamento, cotação vai para o Lion', () => {
  const { flow, missing } = store.templateLionMenu();
  assert.equal(flow.nodes.inicio.options.length, 7);
  assert.ok(!JSON.stringify(flow).toLowerCase().includes('agendamento'));
  assert.ok(missing.includes('Suporte Técnico'));
  const com = eng.stepFlow(flow, { node: 'inicio' }, '2', {});
  assert.match(com.replies[0], /Comercial e Vendas/);
  const cot = eng.stepFlow(flow, com.state, '3', {});
  assert.equal(cot.action.type, 'lion');
  const back = eng.stepFlow(flow, com.state, '0', {});
  assert.equal(back.state.node, 'inicio');
  assert.deepEqual(eng.validateFlow(flow, db.prepare('SELECT id FROM departments').all().map((d) => d.id)).errors, []);
});

test('nada publicado = menu clássico; publicar, versões, restaurar e despublicar', () => {
  assert.equal(store.activeFlow(), null);
  const f = store.getFlow(1);
  assert.equal(f.published, null);
  assert.equal(f.draft_changed, true);
  // rascunho com erro não publica
  store.saveDraft(1, admin, 'whatsapp', { start: 'm', nodes: { m: { type: 'menu', text: '', options: [] } } });
  assert.throws(() => store.publish(1, admin, 'whatsapp'), { code: 'FLUXO_COM_ERROS' });
  store.saveDraft(1, admin, 'whatsapp', FLOW);
  const p1 = store.publish(1, admin, 'whatsapp', 'primeira');
  assert.equal(p1.published.version, 1);
  assert.equal(p1.draft_changed, false);
  assert.equal(store.activeFlow().flow.start, 'm');
  // segunda versão
  const f2 = JSON.parse(JSON.stringify(FLOW)); f2.nodes.m.text = 'Escolha de novo:';
  store.saveDraft(1, admin, 'whatsapp', f2);
  assert.equal(store.getFlow(1).draft_changed, true);
  store.publish(1, admin, 'whatsapp', 'segunda');
  assert.equal(store.activeFlow().flow.nodes.m.text, 'Escolha de novo:');
  const vs = store.listVersions(1, 'whatsapp');
  assert.equal(vs.length, 2);
  assert.ok(vs[0].active);
  store.restoreVersion(1, admin, 'whatsapp', vs[1].id);
  assert.equal(store.getFlow(1).draft.nodes.m.text, 'Escolha:');
  store.recordVisits(store.activeFlow().versionId, ['m', 'v']);
  store.recordVisits(store.activeFlow().versionId, ['m']);
  assert.equal(store.stats(1, 'whatsapp').m, 2);
  store.unpublish(1, admin, 'whatsapp');
  assert.equal(store.activeFlow(), null);
});

test('limpeza: campos estranhos e ids inválidos são descartados', () => {
  const f = store.saveDraft(1, admin, 'whatsapp', { start: 'a', nodes: { a: { type: 'message', text: 'oi', next: null, evil: '<script>' }, 'b c': { type: 'message' }, x: { type: 'hack' } } });
  assert.deepEqual(Object.keys(f.draft.nodes), ['a']);
  assert.equal(f.draft.nodes.a.evil, undefined);
});

test('editor: problemas ligados a cada bloco e conferência sem salvar', () => {
  const bad = JSON.parse(JSON.stringify(FLOW));
  bad.nodes.m.options.push({ key: '#', label: 'Estranho', goto: 'v' }, { key: '4', label: 'Vazio', goto: null });
  bad.nodes.h.no = 'v'; bad.nodes.h.yes = 'v';
  bad.nodes.ok.text = '';
  const r = eng.validateFlow(bad, [1]);
  const of = (node, level) => r.issues.filter((i) => i.node === node && i.level === level).map((i) => i.msg).join(' | ');
  assert.match(of('m', 'erro'), /só pode ter letras e números/);
  assert.match(of('m', 'erro'), /não leva a lugar nenhum/);
  assert.match(of('h', 'aviso'), /mesmo bloco/);
  assert.match(of('ok', 'aviso'), /sem texto/);
  assert.equal(r.errors.length, r.issues.filter((i) => i.level === 'erro').length);
  // a conferência do editor usa a mesma limpeza e as mesmas regras, sem gravar nada
  const before = store.getFlow(1).updated_at;
  const v = store.validateDraft(bad);
  assert.deepEqual(v.errors, eng.validateFlow(bad, db.prepare('SELECT id FROM departments').all().map((d) => d.id)).errors);
  assert.equal(store.getFlow(1).updated_at, before);
  // posições dos blocos (x/y) e ids são preservados ao salvar
  const f = store.saveDraft(1, admin, 'whatsapp', { start: 'm', nodes: { m: { ...FLOW.nodes.m, x: 123, y: 456 }, h: FLOW.nodes.h, v: FLOW.nodes.v, fora: FLOW.nodes.fora, q: FLOW.nodes.q, ok: FLOW.nodes.ok, l: FLOW.nodes.l } });
  assert.deepEqual([f.draft.nodes.m.x, f.draft.nodes.m.y], [123, 456]);
  assert.deepEqual(Object.keys(f.draft.nodes).sort(), Object.keys(FLOW.nodes).sort());
});

test('motor: proteções (laço automático, bloco sem destino, resposta inesperada)', () => {
  const loop = { start: 'a', nodes: { a: { type: 'message', text: 'x', next: 'b' }, b: { type: 'condition', check: 'horario', yes: 'a', no: 'a' } } };
  const out = eng.startFlow(loop, { isOpen: true });
  assert.equal(out.state.node, '__oferta'); // não fica preso: o robô pergunta se o cliente quer um atendente
  assert.equal(out.action, null);
  const dead = eng.startFlow({ start: 'a', nodes: { a: { type: 'message', text: 'oi', next: 'sumiu' } } });
  assert.equal(dead.state.node, '__oferta'); // bloco que não existe: mesma pergunta
  assert.equal(dead.action, null);
  // áudio/figurinha no menu conta como resposta inválida e repete as opções
  const m = eng.stepFlow(FLOW, { node: 'm' }, '', {});
  assert.equal(m.state.attempts, 1);
  assert.match(m.replies[0], /Vendas/);
  // estado de um bloco que não existe mais: recomeça do início
  const lost = eng.stepFlow(FLOW, { node: 'apagado' }, '1', {});
  assert.equal(lost.state.node, 'm');
});

test('motor: o setor de agendamento (direto) começa o robô próprio, sem a oferta', () => {
  const o = eng.stepFlow(FLOW, { node: 'm' }, '1', { isOpen: true, direto: (d) => d === 1 });
  assert.deepEqual(o.action, { type: 'queue', department_id: 1, has_text: true });
  assert.equal(o.state, null);
});

test('motor: a oferta só manda para a equipe com SIM; NÃO volta ao menu; dúvida repete a pergunta', () => {
  const oferta = { node: '__oferta', dept: 1, attempts: 0 };
  const nao = eng.stepFlow(FLOW, oferta, 'não', {});
  assert.equal(nao.action, null);
  assert.equal(nao.state.node, 'm');
  assert.match(nao.replies[0], /Tudo bem/);
  const duvida = eng.stepFlow(FLOW, oferta, 'hm', {});
  assert.equal(duvida.action, null);
  assert.deepEqual(duvida.state, { node: '__oferta', dept: 1, attempts: 1 });
  assert.match(duvida.replies[0], /Não entendi/);
  const tresDuvidas = eng.stepFlow(FLOW, { node: '__oferta', dept: 1, attempts: 2 }, 'hm', {});
  assert.equal(tresDuvidas.action, null, 'três respostas que não entendi não mandam para a equipe');
  assert.equal(tresDuvidas.state.node, 'm');
});

test('motor: ofertarOut pergunta antes de encaminhar (usado quando o Lion está desligado)', () => {
  const o = eng.ofertarOut(1);
  assert.equal(o.action, null);
  assert.deepEqual(o.state, { node: '__oferta', dept: 1, attempts: 0 });
  assert.match(o.replies[0], /Quer falar com um atendente/);
});
