// Frente 210 — AUDITORIA DEFENSIVA DE ACESSO, parte D: O QUE O LION (IA) E AS ROTINAS AUTOMÁTICAS NÃO PODEM FAZER.
// O Lion e as automações não têm sessão: nunca passam pelas rotas (a parte A prova que toda rota exige entrada de
// pessoa). O que sobra para provar é o que acontece quando o CÓDIGO chama uma função como Lion ou como rotina:
//   1) a regra central (src/core/permissions.js): para TODA permissão do sistema, quem não é pessoa não tem nada —
//      o Lion só as três de LION_ALLOWED, e nenhuma delas é "só de pessoa" (HUMAN_ONLY);
//   2) varredura de TODAS as funções exportadas de src/ que recebem o autor: chamadas como Lion, toda função que
//      consulta uma permissão "só de pessoa" recusa (403) e não grava nada; chamadas como rotina/gateway/cliente do
//      link, recusam do mesmo jeito, menos as rotinas declaradas em ROTINAS (com o porquê). As funções que não
//      conferem o autor por dentro (a rota confere) ficam em test/210-lion-funcoes.json: função nova fora da lista
//      faz o teste cair até alguém olhar;
//   3) o código que age como Lion/rotina/gateway: a lista de chamadas com autor que não é pessoa é fechada — chamada
//      nova (ex.: o Lion passando a dar baixa) faz o teste cair;
//   4) as ações sensíveis das frentes 195–208, uma a uma, com Lion e com rotina: e-mail de documento, baixa e estorno,
//      desconto, desbloqueio de cliente, cancelamento de fatura, aprovação de reajuste, medição e fatura do Fleet,
//      captura de caução.
// Sem servidor e sem rede. Para regravar a lista do item 2 depois de conferir:
//   ZAPDESK_210_GRAVAR=1 node --test test/210-d-lion-automacoes.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pastaTemp, limpar, bloquearRede } from './210-apoio.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = pastaTemp('d');
process.env.TMPDIR = TMP;
process.env.DATA_DIR = fs.mkdtempSync(path.join(TMP, 'dados-'));
bloquearRede();
const ARQ = path.join(RAIZ, 'test', '210-lion-funcoes.json');

const LION = () => ({ type: 'lion' });
/** Autores que não são pessoa (e tentativas de se passar por uma). */
const MAQUINAS = {
  rotina: () => ({ type: 'system' }), 'rotina com nome': () => ({ type: 'system', id: 'automacao' }), gateway: () => ({ type: 'gateway', id: 'asaas' }),
  'cliente do link': () => ({ type: 'public' }), portal: () => ({ type: 'portal', id: 1 }), automacao: () => ({ type: 'automation' }), fluxo: () => ({ type: 'flow' }),
  'sem tipo': () => ({}), 'tipo usuário sem usuário': () => ({ type: 'user' }), 'tipo usuário com usuário nulo': () => ({ type: 'user', user: null }),
};
/**
 * Rotinas do sistema que PODEM rodar sem pessoa, por decisão registrada no próprio código — nenhuma decide dinheiro
 * nem libera nada: só preparam rascunho/lançamento para uma pessoa conferir.
 */
const ROTINAS = {
  // preenchido conforme a medição; cada linha: 'arquivo função': 'por quê'
};

let db, P, mods = {}, funcoes = [];
const mudancas = () => db.prepare('SELECT total_changes()').pluck().get();
const recusou = (e) => e?.name === 'PermissionError' || e?.status === 403 || e?.code === 'SEM_PERMISSAO';
async function chamar(fn, args) {
  const antes = mudancas();
  let r = 'passou'; let erro = null;
  try { const v = fn(...args); if (v && typeof v.then === 'function') await Promise.race([v, new Promise((ok) => setTimeout(ok, 2000).unref())]); } catch (e) { erro = e; r = recusou(e) ? 'recusou' : 'validou'; }
  return { r, erro, mudou: mudancas() - antes };
}
const argsDe = (f, ator) => f.ps.map((p, i) => (i === f.ia ? ator : i < f.ia ? 1 : i === f.ia + 1 ? 770077 : {}));

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  P = await import('../src/core/permissions.js');
  await import('../src/lion/index.js'); runMigrations();
  const arquivos = [];
  (function andar(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) andar(f); else if (e.name.endsWith('.js')) arquivos.push(f); } })(path.join(RAIZ, 'src'));
  for (const f of arquivos.sort()) {
    const rel = path.relative(RAIZ, f).split(path.sep).join('/');
    if (/^src\/(server|index)\.js$|^src\/whatsapp\//.test(rel)) continue; // o servidor em si e a conexão do WhatsApp não são funções de negócio
    try { mods[rel] = await import(f); runMigrations(); } catch { /* módulo que só carrega dentro do servidor */ }
  }
  for (const [rel, m] of Object.entries(mods)) for (const [nome, fn] of Object.entries(m)) {
    if (typeof fn !== 'function') continue;
    const mm = /^(?:async\s+)?(?:function\s*\*?\s*[\w$]*\s*)?\(([^)]*)\)/.exec(Function.prototype.toString.call(fn));
    if (!mm) continue;
    const ps = mm[1].split(',').map((x) => x.trim().split(/[\s=]/)[0]);
    const ia = ps.findIndex((p) => /^(actor|ator)$/.test(p));
    if (ia >= 0) funcoes.push({ rel, nome, fn, ps, ia, chave: `${rel} ${nome}` });
  }
});
after(() => { limpar(TMP); setTimeout(() => process.exit(process.exitCode || 0), 500).unref(); });

test('1) regra central: quem não é pessoa não tem permissão nenhuma; o Lion só tem as três dele, nenhuma "só de pessoa"', () => {
  const todas = Object.keys(P.PERMISSIONS);
  assert.ok(todas.length > 100, `permissões do sistema: ${todas.length}`);
  assert.deepEqual([...P.LION_ALLOWED].sort(), ['crm.ver', 'reservas.criar', 'reservas.ver'], 'o Lion só consulta e abre pedido de reserva; qualquer permissão nova para ele precisa de decisão do dono');
  for (const p of P.LION_ALLOWED) assert.ok(!P.HUMAN_ONLY.has(p), `${p} é só de pessoa e não pode estar liberada ao Lion`);
  const admin = { id: 1, role: 'admin', company_id: 1, permissions: '[]', is_superadmin: 1 };
  const lions = [LION(), { type: 'lion', user: admin }, { type: 'lion', role: 'admin', is_superadmin: true, permissions: JSON.stringify(todas) }];
  for (const p of [...todas, ...P.HUMAN_ONLY]) {
    for (const l of lions) assert.equal(P.can(l, p), P.LION_ALLOWED.includes(p), `Lion × ${p}`);
    for (const [nome, m] of Object.entries(MAQUINAS)) assert.equal(P.can(m(), p), false, `${nome} × ${p}`);
    assert.equal(P.can({ type: 'system', user: admin }, p), false, `rotina levando um administrador junto × ${p}`);
    assert.equal(P.can(null, p), false); assert.equal(P.can(undefined, p), false);
    if (P.HUMAN_ONLY.has(p)) assert.throws(() => P.requirePerm(LION(), p), (e) => recusou(e), `requirePerm(Lion, ${p})`);
  }
  // toda permissão "só de pessoa" existe de verdade (nome digitado errado deixaria a ação sem proteção)
  const fantasma = [...P.HUMAN_ONLY].filter((p) => !P.PERMISSIONS[p]);
  assert.deepEqual(fantasma, [], `permissão "só de pessoa" que não existe na lista de permissões: ${fantasma}`);
});

test('2) varredura de todas as funções que recebem o autor: o que é só de pessoa recusa Lion e rotina, sem gravar nada', async () => {
  assert.ok(funcoes.length > 1500, `funções com autor: ${funcoes.length}`);
  const vistos = []; const has = P.HUMAN_ONLY.has;
  P.HUMAN_ONLY.has = function (p) { vistos.push(p); return has.call(this, p); };
  const soPessoa = []; const semConferencia = {}; const problemas = []; const exercitadas = new Set();
  try {
    for (const f of funcoes) {
      if (f.rel === 'src/core/permissions.js') continue;
      vistos.length = 0;
      const out = await chamar(f.fn, argsDe(f, LION()));
      const perms = [...new Set(vistos)];
      const humanas = perms.filter((p) => has.call(P.HUMAN_ONLY, p));
      for (const p of humanas) exercitadas.add(p);
      if (out.r === 'recusou') { if (out.mudou) problemas.push(`${f.chave}: recusou o Lion mas gravou ${out.mudou} alteração(ões) antes`); soPessoa.push(f); continue; }
      // consultou uma permissão só de pessoa e seguiu: só vale quando a função usa a resposta para ESCONDER (devolve vazio,
      // monta a lista do que a tela mostra) — nunca gravando. Fica na lista como "condicional", conferida uma a uma.
      if (humanas.length && out.mudou) problemas.push(`${f.chave}: consultou ${humanas.join(', ')} (só de pessoa), não recusou o Lion e gravou ${out.mudou} alteração(ões)`);
      semConferencia[f.chave] = out.mudou ? 'grava' : humanas.length ? 'condicional' : out.r;
    }
  } finally { P.HUMAN_ONLY.has = has; }
  assert.deepEqual(problemas, [], problemas.join('\n'));
  assert.ok(soPessoa.length > 1400, `funções que recusam o Lion por dentro: ${soPessoa.length}`);
  // rotina, gateway, cliente do link, automação: as mesmas funções recusam (menos as rotinas declaradas)
  const furos = [];
  for (const f of soPessoa) {
    for (const [nome, m] of Object.entries(MAQUINAS)) {
      if (/^tipo usuário/.test(nome)) continue; // autor malformado ("pessoa" sem pessoa) só vale para a regra central (item 1): nenhum código cria um assim
      const out = await chamar(f.fn, argsDe(f, m()));
      if (out.mudou) furos.push(`${f.chave} como ${nome}: gravou ${out.mudou} alteração(ões)`);
      else if (out.r === 'passou' && !ROTINAS[f.chave]) furos.push(`${f.chave} como ${nome}: passou`);
    }
  }
  assert.deepEqual(furos, [], `Função que recusa o Lion mas aceita outro autor que não é pessoa:\n${furos.slice(0, 60).join('\n')}`);
  // funções sem conferência por dentro (a rota confere — parte A): lista fechada
  if (process.env.ZAPDESK_210_GRAVAR === '1') fs.writeFileSync(ARQ, `${JSON.stringify(Object.fromEntries(Object.entries(semConferencia).sort()), null, 1)}\n`);
  const lista = JSON.parse(fs.readFileSync(ARQ, 'utf8'));
  const novas = Object.keys(semConferencia).filter((k) => !(k in lista));
  assert.deepEqual(novas, [], `Função nova que recebe o autor e NÃO recusa o Lion por dentro. Se ela altera ou mostra dado, confira o autor dentro dela (requirePerm); se a conferência é da rota, regrave a lista (veja o topo deste arquivo):\n${novas.join('\n')}`);
  const mudaram = Object.entries(semConferencia).filter(([k, v]) => (v === 'grava' || v === 'condicional') && lista[k] !== v).map(([k, v]) => `${k}: ${lista[k]} → ${v}`);
  assert.deepEqual(mudaram, [], `Função que passou a GRAVAR (ou a seguir depois de consultar permissão só de pessoa) quando chamada como Lion:\n${mudaram.join('\n')}`);
  X.exercitadas = exercitadas; X.soPessoa = soPessoa.length; X.sem = Object.keys(semConferencia).length;
});
const X = {};

test('3) o código que age como Lion, rotina, gateway ou cliente do link só chama o que está nesta lista', () => {
  // autor que não é pessoa → funções que o código chama com ele. "audit"/"logEvent" só registram quem fez.
  const PERMITIDO = {
    lion: { 'resv.quote': 'cotação', 'resv.createRequest': 'abre o pedido de reserva (que uma pessoa aprova)', linkReservation: 'liga o pedido ao cadastro do cliente', audit: 'registro' },
    system: { audit: 'registro', logEvent: 'registro', customerForChat: 'acha/abre o cadastro do contato da conversa', anonymizeNow: 'conclui a anonimização que uma pessoa já aprovou (LGPD)',
      createFinePayable: 'prepara a conta a pagar da multa para a pessoa conferir', readCredential: 'lê a chave da integração para o teste de conexão (nunca vai para a tela)' },
    gateway: { audit: 'registro' }, public: { logEvent: 'registro' }, portal: { audit: 'registro' }, cliente_link: { audit: 'registro' },
  };
  const achados = [];
  const re = /([A-Za-z_$][\w$.]*)\(\s*[^()]*?\{\s*type:\s*'(lion|system|gateway|public|portal|cliente_link|automation|flow)'/g;
  (function andar(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { andar(f); continue; }
      if (!e.name.endsWith('.js')) continue;
      const rel = path.relative(RAIZ, f).split(path.sep).join('/');
      for (const linha of fs.readFileSync(f, 'utf8').split('\n')) {
        if (/^\s*(\/\/|\*|\/\*)/.test(linha)) continue;
        for (const m of linha.matchAll(re)) if (!PERMITIDO[m[2]]?.[m[1]]) achados.push(`${rel}: ${m[1]}(… { type: '${m[2]}' } …)`);
      }
    }
  })(path.join(RAIZ, 'src'));
  assert.deepEqual(achados, [], `Chamada nova com autor que não é pessoa. Confira se a função recusa quem não é pessoa e inclua aqui com o porquê:\n${achados.join('\n')}`);
});

test('4) ações sensíveis das frentes 195–208, uma a uma: Lion e rotina são recusados', async () => {
  const M = (rel) => { const m = mods[rel]; assert.ok(m, `módulo ${rel}`); return m; };
  const ACOES = [
    ['e-mail de documento ao cliente (203)', 'src/docs-email-203.js', 'sendDocEmail', (a) => [1, a, 'fatura', 770077, { to: 'x@exemplo.test' }]],
    ['e-mail de documento do Fleet', 'src/fleet-master/store.js', 'sendDocEmail', (a) => [1, a, 770077, {}]],
    ['baixa da fatura', 'src/faturamento.js', 'markPaid', (a) => [1, a, 770077, { method: 'pix' }]],
    ['estorno da baixa', 'src/faturamento.js', 'reverseBaixa', (a) => [1, a, 770077, { reason: 'teste' }]],
    ['cancelamento de fatura', 'src/faturamento.js', 'cancelInvoice', (a) => [1, a, 770077, 'teste']],
    ['emissão de fatura', 'src/faturamento.js', 'issueInvoice', (a) => [1, a, {}]],
    ['substituição de fatura', 'src/faturamento-174.js', 'replaceInvoice', (a) => [1, a, 770077, {}]],
    ['desconto no rascunho da fatura', 'src/faturamento-completo.js', 'addDraftDiscount', (a) => [1, a, 770077, { pct: 50 }]],
    ['limite de desconto do vendedor', 'src/rent/rac-locavia.js', 'saveDiscountLimit', (a) => [1, a, { user_id: 1, pct: 90 }]],
    ['desbloqueio de cliente (Fleet)', 'src/fleet-master/store.js', 'unblockCustomer', (a) => [1, a, 770077, {}]],
    ['aprovação de reajuste', 'src/fin-reajuste.js', 'approve', (a) => [1, a, 770077, {}]],
    ['proposta de reajuste', 'src/fin-reajuste.js', 'propose', (a) => [1, a, {}]],
    ['medição do Fleet: gerar', 'src/fleet-master/store.js', 'generateMeasurement', (a) => [1, a, 770077, {}]],
    ['medição do Fleet: decidir', 'src/fleet-master/store.js', 'decideMeasurement', (a) => [1, a, 770077, {}]],
    ['medição do Fleet: enviar', 'src/fleet-master/store.js', 'sendMeasurement', (a) => [1, a, 770077, {}]],
    ['fatura do Fleet: aprovar rascunho', 'src/fleet-master/store.js', 'approveDraft', (a) => [1, a, 770077, {}]],
    ['captura de caução', 'src/frota/caucao.js', 'capturar', (a) => [1, a, 770077, {}]],
    ['aprovação de despesa', 'src/fin-despesas.js', 'approve', (a) => [1, a, 770077, {}]],
  ];
  const furos = [];
  for (const [nome, rel, fnNome, args] of ACOES) {
    const fn = M(rel)[fnNome];
    assert.equal(typeof fn, 'function', `${rel} ${fnNome} existe`);
    for (const [quem, ator] of [['Lion', LION()], ['rotina', { type: 'system' }], ['automação', { type: 'automation' }], ['gateway', { type: 'gateway', id: 'x' }]]) {
      const out = await chamar(fn, args(ator));
      if (out.r !== 'recusou' || out.mudou) furos.push(`${nome} (${rel} ${fnNome}) como ${quem}: ${out.r}${out.mudou ? `, gravou ${out.mudou}` : ''}${out.erro && out.r !== 'recusou' ? ` — ${String(out.erro.message).slice(0, 80)}` : ''}`);
    }
  }
  // desconto pela alçada: Lion nunca; rotina/gateway não têm alçada (não passam)
  const D = M('src/desconto-alcada.js');
  for (const ator of [LION(), { type: 'system' }, { type: 'gateway', id: 'x' }, { type: 'automation' }]) {
    const out = await chamar(D.assertDesconto, [1, ator, { pct: 50, valorCents: 100000, origem: 'reserva', refId: 770077 }]);
    if (out.r === 'passou' || out.mudou) furos.push(`desconto de 50% como ${ator.type}: ${out.r}${out.mudou ? `, gravou ${out.mudou}` : ''}`);
  }
  assert.deepEqual(furos, [], furos.join('\n'));
});

test('5) cada permissão "só de pessoa" tem ao menos uma função que a exige (ou está explicada)', () => {
  if (!X.exercitadas) return; // o item 2 não rodou (filtro por nome)
  const src = []; (function andar(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) andar(f); else if (e.name.endsWith('.js')) src.push(fs.readFileSync(f, 'utf8')); } })(path.join(RAIZ, 'src'));
  const tudo = src.join('\n');
  const semUso = [...P.HUMAN_ONLY].filter((p) => !X.exercitadas.has(p) && tudo.split(`'${p}'`).length <= 2).sort();
  assert.deepEqual(semUso, [], `Permissão "só de pessoa" que nenhuma função usa: ${semUso}`);
  console.log(`210-d: ${X.soPessoa} funções recusam o Lion por dentro; ${X.sem} dependem da conferência da rota; ${X.exercitadas.size} de ${P.HUMAN_ONLY.size} permissões "só de pessoa" exercitadas na varredura`);
});
