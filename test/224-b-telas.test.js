// Frente 224 — defeitos de tela (P-223a, P-223b) e do roteiro de ensaio (P-222b).
//   P-223b  Cadastros LOCAVIA: as abas dividiam a mesma área de desenho. Reabrir o módulo (volta para a última aba) e
//           trocar logo de aba — o "Abrir esta tela" do Manual faz isso — deixava a resposta mais lenta escrever por cima:
//           aba Frota marcada com o conteúdo de "Contratos e encerramento"; depois de Reservas com 5.000 linhas, a aba
//           "não trocava". O teste roda o próprio `go` de public/locavia-186.js com elementos de mentira (sem navegador).
//   P-223a  CNPJ/CPF com pontuação em Notas de entrada e no Aging; "registro de auditoria" em Licenciados › Regras;
//           texto do alto de Frota › Pendências; botão Marcar origem junto do último filtro; no site, unidade no plural
//           e "Nova resposta da equipe" só quando a equipe respondeu (abrir em nome do cliente não é resposta).
//   P-222b  roteiro de ensaio: uma nova tentativa quando a conexão ociosa cai (leitura sempre; envio só com EPIPE).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

process.env.DATA_DIR = process.env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-224b-')); // nunca a pasta data/ da raiz
const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tem = (p) => fs.existsSync(path.join(RAIZ, p));
const ler = (p) => fs.readFileSync(path.join(RAIZ, p), 'utf8');
const pula = (p) => (tem(p) ? false : `${p} fora desta cópia`);

// ------------------------------------------------------------------------------------------------ P-223b
/** Monta novaArea/abaAVista/go do próprio public/locavia-186.js em volta de uma janela de mentira. */
function telaLocavia() {
  const fonte = ler('public/locavia-186.js');
  const ini = fonte.indexOf('  function novaArea() {'); const fim = fonte.indexOf('  async function open(tab) {');
  assert.ok(ini > 0 && fim > ini, 'public/locavia-186.js: novaArea … go não encontrados');
  const T = { atual: null, areas: [], carregando: [], erros: [], observadas: [], pendentes: {} };
  const novoEl = () => { const el = { innerHTML: '', isConnected: false, cloneNode: () => novoEl(), replaceWith(n) { el.isConnected = false; n.isConnected = true; T.atual = n; } }; T.areas.push(el); return el; };
  T.atual = novoEl(); T.atual.isConnected = true;
  const nav = { scrollLeft: 300, getBoundingClientRect: () => ({ left: 100, right: 500, width: 400 }) };
  const esquerda = { resv: 100, fro: -150, k187: 900, mul: 250 }; // posição de cada aba na fila, com a rolagem de agora
  const abas = Object.keys(esquerda).map((k) => ({ dataset: { lv186tab: k }, attrs: {}, parentElement: nav, setAttribute(a, v) { this.attrs[a] = v; }, getClientRects: () => [1], getBoundingClientRect: () => ({ left: esquerda[k], right: esquerda[k] + 100, width: 100 }) }));
  const dlg = { querySelectorAll: () => abas };
  /** Uma aba de mentira: guarda a área em que começou e só escreve quando o teste soltar a resposta. */
  const aba = (nome, propria) => (el) => { const area = propria ? T.atual : el; return new Promise((solta, falha) => { T.pendentes[nome] = { chega: () => { area.innerHTML = `conteúdo de ${nome}`; solta(); }, falha: () => falha(new Error(`erro de ${nome}`)), area }; }); };
  // eslint-disable-next-line no-new-func
  const go = new Function('body', 'observar', 'dlg', 'tabSel', 'S', 'dsLoading', 'dsError', 'tabResv', 'tabPes', 'tabMul', 'tabFro', 'tabCom', 'tabImp', 'tabTab', 'EXT', `${fonte.slice(ini, fim)}\nreturn go;`)(
    () => T.atual, (el) => T.observadas.push(el), dlg, { value: '' }, {}, (el) => { el.innerHTML = 'Carregando…'; T.carregando.push(el); }, (el, x) => { el.innerHTML = `ERRO: ${x.message}`; T.erros.push(el); },
    aba('resv', true), aba('pes', true), aba('mul', true), aba('fro', true), aba('com', true), aba('imp', true), aba('tab', true), { k187: aba('k187', false) });
  return { T, go, abas, nav };
}
const vez = () => new Promise((r) => setImmediate(r));

test('224 (P-223b) Cadastros LOCAVIA: a resposta atrasada da aba anterior não escreve por cima da aba escolhida', { skip: pula('public/locavia-186.js') }, async () => {
  const { T, go, abas, nav } = telaLocavia();
  go('k187'); await vez();        // o módulo reabre na última aba (acrescentada por outra tela: recebe a área)
  go('fro'); await vez();         // o Manual ("Abrir esta tela") troca logo para Frota
  assert.equal(abas.find((b) => b.dataset.lv186tab === 'fro').attrs['aria-selected'], 'true');
  assert.notEqual(T.pendentes.k187.area, T.pendentes.fro.area, 'cada troca de aba desenha numa área própria (ANTES: a mesma)');
  T.pendentes.fro.chega(); await vez();
  assert.equal(T.atual.innerHTML, 'conteúdo de fro');
  T.pendentes.k187.chega(); await vez(); // a resposta lenta da aba anterior chega depois
  assert.equal(T.atual.innerHTML, 'conteúdo de fro', 'ANTES: a tela ficava com o conteúdo de "Contratos e encerramento" e a aba Frota marcada');
  assert.equal(T.pendentes.k187.area.isConnected, false, 'a área da aba anterior já saiu da tela');
  assert.equal(T.observadas.at(-1), T.atual, 'a área nova continua recebendo os rótulos das tabelas (celular)');
  // aba própria lenta (Reservas com 5.000 linhas) e troca para outra aba própria
  go('resv'); await vez(); go('mul'); await vez();
  T.pendentes.mul.chega(); await vez(); T.pendentes.resv.chega(); await vez();
  assert.equal(T.atual.innerHTML, 'conteúdo de mul', 'ANTES: "não trocava de aba" (ficava o conteúdo de Reservas)');
  // erro da aba antiga não aparece na aba nova; erro da aba atual aparece
  go('resv'); await vez(); go('fro'); await vez();
  T.pendentes.resv.falha(); await vez(); await vez();
  assert.equal(T.atual.innerHTML, 'Carregando…'); assert.equal(T.erros.length, 0);
  T.pendentes.fro.falha(); await vez(); await vez();
  assert.equal(T.atual.innerHTML, 'ERRO: erro de fro');
  // a aba escolhida fica à vista na fila de abas (a fila guardava a rolagem da aba anterior)
  nav.scrollLeft = 300; go('fro');
  assert.equal(nav.scrollLeft, 300 + (-150 + 50) - (100 + 200), 'aba fora da vista: a fila rola até ela');
  nav.scrollLeft = 300; go('mul');
  assert.equal(nav.scrollLeft, 300, 'aba já à vista: a fila não se mexe');
});

test('224 (P-223b) capturas do Manual: a aba marcada só com aria-selected também é levada à vista', { skip: pula('scripts/manual-capturas-tela.mjs') }, () => {
  assert.match(ler('scripts/manual-capturas-tela.mjs'), /querySelectorAll\('button\.active, \[role="tab"\]\[aria-selected="true"\]'\)\.forEach\(\(b\) => b\.scrollIntoView/);
});

// ------------------------------------------------------------------------------------------------ P-223a
test('224 (P-223a) CNPJ e CPF com pontuação em Notas de entrada e no Aging', { skip: pula('public/patrimonio-170.js') }, () => {
  const fmtDocJs = new Function(`${ler('public/app.js').match(/const fmtDocJs = [^\n]+/)[0]}\nreturn fmtDocJs;`)(); // o formatador das outras telas
  for (const arq of ['public/patrimonio-170.js', 'public/cobranca.js']) {
    const fonte = ler(arq);
    const def = fonte.match(/const docBr = [^\n]+/);
    assert.ok(def, `${arq}: docBr`);
    const docBr = new Function('fmtDocJs', `${def[0]}\nreturn docBr;`)(fmtDocJs);
    assert.equal(docBr('11222333000181'), '11.222.333/0001-81');
    assert.equal(docBr('52998224725'), '529.982.247-25');
    assert.equal(docBr('11.222.333/0001-81'), '11.222.333/0001-81');
    assert.equal(docBr('ISENTO'), 'ISENTO', 'o que não é CPF/CNPJ sai como veio');
    assert.equal(docBr(null), '');
  }
  assert.equal((ler('public/patrimonio-170.js').match(/esc\(docBr\(n\.supplier_doc\)\)/g) || []).length, 2, 'lista e cabeçalho da nota');
  assert.doesNotMatch(ler('public/patrimonio-170.js'), /esc\(n\.supplier_doc\)/);
  assert.match(ler('public/cobranca.js'), /esc\(docBr\(g\.doc\)\)/);
  assert.doesNotMatch(ler('public/cobranca.js'), /\$\{esc\(g\.doc\)\}/);
});

test('224 (P-223a) textos fixos: Licenciados › Regras, Frota › Pendências e o botão Marcar origem', { skip: pula('public/licenciamento.js') }, () => {
  const lic = ler('public/licenciamento.js');
  assert.match(lic, /a SAL é avisada no registro de auditoria; bloquear =/);
  assert.doesNotMatch(lic, /avisada no audit;/);
  const html = ler('public/index.html');
  const pend = html.slice(html.indexOf('id="frPend"'), html.indexOf('id="frPendList"'));
  for (const palavra of ['recall pendente ou agendado', 'defeito que voltou dentro da garantia', 'Revisão chegando', 'devoluções atrasadas']) assert.ok(pend.includes(palavra), `Frota › Pendências cita "${palavra}"`);
  const mk = ler('public/marketing.js');
  assert.match(mk, /<span style="display:inline-flex;gap:6px;max-width:100%"><select id="mkOMe"[^>]*>[^\n]*\n\s*\$\{m\.can_mark \? '<button type="button" class="btn primary" style="white-space:nowrap" data-mk="buscar">🧭 Marcar origem<\/button>' : ''\}<\/span>/,
    'o botão fica no mesmo grupo do último filtro (não cai sozinho na linha de baixo)');
});

test('224 (P-223a) site: unidade de medida no plural na área do fornecedor', { skip: pula('site-aluguenasal/html/assets/js/portal.js') }, () => {
  const fonte = ler('site-aluguenasal/html/assets/js/portal.js');
  const ini = fonte.indexOf('const PLURAL_UNIDADE ='); const fim = fonte.indexOf('function abaPedidos(');
  assert.ok(ini > 0 && fim > ini);
  const unidadeNoPlural = new Function(`${fonte.slice(ini, fim)}\nreturn unidadeNoPlural;`)();
  assert.equal(unidadeNoPlural('jogo', '6'), 'jogos'); // ANTES: "6 jogo"
  assert.equal(unidadeNoPlural('jogo', 1), 'jogo');
  assert.equal(unidadeNoPlural('Par', '2'), 'pares');
  assert.equal(unidadeNoPlural('litro', '1,5'), 'litro');
  assert.equal(unidadeNoPlural('litro', '2,5'), 'litros');
  for (const abreviada of ['un', 'cx', 'kg', 'L', 'm', 'pct']) assert.equal(unidadeNoPlural(abreviada, 10), abreviada, 'abreviação não muda');
  assert.equal(unidadeNoPlural('tambor', 3), 'tambor', 'palavra fora da lista fica como foi digitada');
  assert.equal(unidadeNoPlural('', 3), ''); assert.equal(unidadeNoPlural(null, 3), '');
  assert.match(fonte, /esc\(unidadeNoPlural\(i\.unit, i\.qty\)\)/);
  // o site é publicado à parte: a versão do arquivo sobe nas páginas que o carregam
  for (const pagina of ['minha-conta.html', 'cliente.html', 'acompanhar.html', 'fornecedores.html']) assert.match(ler(`site-aluguenasal/html/${pagina}`), /assets\/js\/portal\.js\?v=20261225a/, pagina);
});

test('224 (P-223a) conta do site: solicitação aberta pela equipe em nome do cliente não aparece como "Nova resposta da equipe"', async () => {
  const { db } = await import('../src/db.js');
  await import('../src/lion/index.js');
  const store = await import('../src/portal/store.js');
  const contas = await import('../src/portal/accounts.js');
  const t = Math.floor(Date.now() / 1000);
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (1, 'Admin', 'f224b', 'x', 'admin', 1)").run();
  const equipe = { type: 'user', user: db.prepare('SELECT * FROM users WHERE id = 1').get() };
  const tipo = 'avaria';
  const criar = () => store.staffCreateRequest(1, equipe, { type: tipo, name: 'Cliente Exemplo Um', phone: '(65) 99999-0001', email: 'cliente.um@exemplo.test', doc: '52998224725', plate: 'exe-1a23', when: '2026-12-10T14:30', location: 'Av. Exemplo, 100', kind: 'Arranhão ou amassado', third_party: 'nao', details: 'Aberta no balcão (exemplo).', notify: '0' });
  let aberta;
  try { aberta = await criar(); } catch (e) { assert.fail(`não foi possível abrir a solicitação de exemplo do tipo ${tipo}: ${e.message}`); }
  const conta = { id: 987654, audience: 'cliente', doc: '52998224725', phone: '5565999990001', supplier_id: null };
  const minha = () => contas.myRequests(conta).find((r) => r.protocol === aberta.protocol);
  assert.ok(minha(), 'a solicitação aparece na conta do cliente');
  assert.equal(minha().open, true);
  assert.equal(minha().team_replied, false, 'ANTES: true — a abertura pela equipe contava como resposta');
  // a equipe responde de verdade: aí sim
  db.prepare("INSERT INTO portal_events (request_id, kind, author, user_id, internal, text, at) VALUES (?, 'mensagem', 'equipe', 1, 0, 'Recebemos, retornamos hoje.', ?)").run(aberta.id, t + 10);
  assert.equal(minha().team_replied, true);
  // o cliente responde por último: deixa de ser novidade
  db.prepare("INSERT INTO portal_events (request_id, kind, author, internal, text, at) VALUES (?, 'mensagem', 'cliente', 0, 'Obrigado.', ?)").run(aberta.id, t + 20);
  assert.equal(minha().team_replied, false);
  // nota interna da equipe não conta
  db.prepare("INSERT INTO portal_events (request_id, kind, author, user_id, internal, text, at) VALUES (?, 'nota', 'equipe', 1, 1, 'nota interna', ?)").run(aberta.id, t + 30);
  assert.equal(minha().team_replied, false);
});

// ------------------------------------------------------------------------------------------------ P-222b
test('224 (P-222b) roteiro de ensaio: uma nova tentativa (só uma) quando a conexão ociosa cai', { skip: pula('scripts/ambiente-local.mjs') }, async () => {
  const { comUmaNovaTentativa, conexaoCaiu, podeRepetir, codigoDaQueda } = await import(pathToFileURL(path.join(RAIZ, 'scripts/ambiente-local.mjs')).href);
  const queda = (code, message = 'x') => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(message), { code }) });
  assert.equal(conexaoCaiu(queda('EPIPE')), true); assert.equal(conexaoCaiu(queda('ECONNRESET')), true); assert.equal(conexaoCaiu(queda('UND_ERR_SOCKET', 'other side closed')), true);
  assert.equal(conexaoCaiu(queda('ECONNREFUSED')), false, 'servidor fora do ar não é conexão ociosa');
  assert.equal(conexaoCaiu(new Error('recusado pelo servidor')), false); assert.equal(codigoDaQueda(queda('EPIPE')), 'EPIPE');
  // leitura repete com qualquer queda; envio só quando o pedido nem saiu (EPIPE) — servidor derrubado no meio de um POST não repete
  assert.equal(podeRepetir('GET', queda('UND_ERR_SOCKET')), true); assert.equal(podeRepetir('POST', queda('EPIPE')), true); assert.equal(podeRepetir('POST', queda('UND_ERR_SOCKET')), false);
  let n = 0; const avisos = [];
  assert.equal(await comUmaNovaTentativa(async () => { n += 1; if (n === 1) throw queda('EPIPE'); return 'ok'; }, { aviso: (e) => avisos.push(codigoDaQueda(e)) }), 'ok');
  assert.equal(n, 2); assert.deepEqual(avisos, ['EPIPE']);
  n = 0; await assert.rejects(comUmaNovaTentativa(async () => { n += 1; throw queda('EPIPE'); }), /fetch failed/); assert.equal(n, 2, 'duas quedas seguidas: não tenta a terceira');
  n = 0; await assert.rejects(comUmaNovaTentativa(async () => { n += 1; throw new Error('recusa'); }), /recusa/); assert.equal(n, 1, 'outro erro sobe na hora');
  n = 0; await assert.rejects(comUmaNovaTentativa(async () => { n += 1; throw queda('UND_ERR_SOCKET'); }, { pode: (e) => podeRepetir('POST', e) }), /fetch failed/); assert.equal(n, 1, 'envio interrompido não é repetido');
  if (tem('scripts/ensaio-mes-apoio.mjs')) assert.match(ler('scripts/ensaio-mes-apoio.mjs'), /comUmaNovaTentativa\(\(\) => fetch\(S\.base \+ url,[^\n]+\n\s*\{ pode: \(e\) => podeRepetir\(metodo, e\)/);
});

test('224 (P-222b): Marketing guarda a resposta "a tabela existe" (não pergunta ao banco a cada origem)', () => {
  const fonte = fs.readFileSync(new URL('../src/marketing.js', import.meta.url), 'utf8');
  const m = fonte.match(/const tabelasQueExistem = new Set\(\);\nconst hasTable = \(n\) => \{[\s\S]*?\n\};/);
  assert.ok(m, 'hasTable com memória');
  let consultas = 0;
  const db = { prepare: () => ({ get: (n) => { consultas += 1; return n === 'existe' ? { 1: 1 } : undefined; } }) };
  const hasTable = new Function('db', `${m[0]}\nreturn hasTable;`)(db);
  for (let i = 0; i < 1000; i++) assert.equal(hasTable('existe'), true);
  assert.equal(consultas, 1, 'uma consulta só para a tabela que existe');
  assert.equal(hasTable('falta'), false); assert.equal(hasTable('falta'), false);
  assert.equal(consultas, 3, 'tabela que ainda não existe é conferida de novo (pode nascer numa migração)');
});
