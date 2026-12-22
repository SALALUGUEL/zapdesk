// Frente 185 — Manual da plataforma (public/manual/*.json, src/manual.js, public/manual.js).
// Este teste é o que mantém o Manual em dia. Ele FALHA quando:
//  (a) um módulo do painel ou uma aba registrada não tem capítulo no Manual;
//  (b) um capítulo aponta para módulo, aba, janela, permissão ou outro capítulo que não existe mais;
//  (c) um capítulo não tem passo a passo ou não declara quem tem acesso.
// Também confere: o Manual é só para quem está logado, qualquer perfil lê tudo, a pesquisa ignora acentos e
// maiúsculas, e a busca da tela inicial devolve resultados do tipo "Manual".
// Só lê src/ e public/ (é o que vai para a imagem de produção). Como acrescentar capítulo: docs/MANUAL.md.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-185-manual-'));

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUB = path.join(RAIZ, 'public');
const DIR = path.join(PUB, 'manual');
const ler = (...p) => fs.readFileSync(path.join(RAIZ, ...p), 'utf8');
const json = (arq) => JSON.parse(fs.readFileSync(path.join(DIR, arq), 'utf8'));

const indice = json('indice.json');
const modulos = indice.modulos.map((id) => json(`${id}.json`));
const capitulos = modulos.flatMap((m) => (m.capitulos || []).map((c) => ({ m, c, onde: `${m.id}/${c.id}` })));
const html = ler('public', 'index.html');
const scripts = fs.readdirSync(PUB).filter((f) => f.endsWith('.js')).map((f) => [f, fs.readFileSync(path.join(PUB, f), 'utf8')]);

// ---------------------------------------------------------------------------------------------------------------
// Registro do que existe na tela (a mesma fonte que o painel usa)
// ---------------------------------------------------------------------------------------------------------------
// Botões que não são módulo com tela própria para explicar: sair, "mais" e o sino (o sino está em Primeiros passos).
const BOTOES_FORA = new Set(['btnLogout', 'btnMore', 'btnBell']);
// Abas que não são de módulo: as três do painel do Lion (assistente) são explicadas no capítulo lion/assistente.
const ABAS_FORA = new Set(['chat', 'avisos', 'hist']);

/** Botões de módulo: os do menu de módulos (public/menu-modulos.js) e os da barra lateral (public/index.html). */
function botoesRegistrados() {
  const s = new Set();
  for (const m of ler('public', 'menu-modulos.js').matchAll(/itens:\s*\[([^\]]*)\]/g)) for (const b of m[1].matchAll(/'#(btn\w+)'/g)) s.add(b[1]);
  for (const m of html.matchAll(/class="rail-btn[^"]*"\s+id="(btn\w+)"/g)) s.add(m[1]);
  for (const b of BOTOES_FORA) s.delete(b);
  return s;
}

/** Abas: as fixas do index.html, as montadas por JS (registro da 176, ABAS_JS) e as demais injetadas pelos scripts. */
async function abasRegistradas() {
  const s = new Map(); // id -> de onde veio
  const add = (id, origem) => { if (!ABAS_FORA.has(id) && !s.has(id)) s.set(id, origem); };
  for (const m of html.matchAll(/<button[^>]*\sdata-(?:\w*pane|dp)="(\w+)"/g)) add(m[1], 'public/index.html');
  const { ABAS_JS } = await import('../src/busca-global.js');
  for (const g of ABAS_JS) for (const a of g.abas) add(a[0], `registro de abas (${g.arquivo})`);
  for (const [arq, txt] of scripts) {
    if (arq === 'manual.js' || arq === 'busca-global.js') continue;
    for (const m of txt.matchAll(/<button[^>]*\sdata-(?:\w*pane|dp|p170tab)="(\w+)"/g)) add(m[1], `public/${arq}`);
    const panes = txt.match(/const PANES = \{([\s\S]*?)\};/);
    if (panes) for (const k of panes[1].matchAll(/(\w+):\s*['[{]/g)) add(k[1], `public/${arq} (PANES)`);
  }
  for (const arq of ['rh-pessoal.js', 'rh-gestao.js']) for (const m of ler('public', arq).matchAll(/\['(rh[A-Z]\w*)',\s*'/g)) add(m[1], `public/${arq}`);
  for (const m of ler('public', 'patrimonio-170.js').matchAll(/\['(rasc|alien|venda|nf|comp|cad)',\s*'/g)) add(m[1], 'public/patrimonio-170.js');
  for (const [id] of abasLocavia()) add(id, 'public/locavia-186.js (TABS)'); // 188
  for (const [id, , arq] of abasLocaviaExtras()) add(id, `public/${arq} (lv186.addTab)`); // 190
  return s;
}

/** 188 — Abas do módulo Cadastros LOCAVIA (public/locavia-186.js, lista TABS): [id, rótulo]. */
function abasLocavia() {
  const m = ler('public', 'locavia-186.js').match(/const TABS = \[([\s\S]*?)\];/);
  assert.ok(m, 'não achei a lista TABS em public/locavia-186.js (as abas do Cadastros LOCAVIA mudaram de lugar? ajuste este teste)');
  return [...m[1].matchAll(/\['(\w+)',\s*'([^']+)'\]/g)].map((x) => [x[1], x[2]]);
}
/**
 * 190 — Abas que OUTROS scripts acrescentam ao Cadastros LOCAVIA por window.lv186.addTab (hoje, public/locavia-187.js):
 * [id, rótulo, arquivo]. Vale para qualquer arquivo de public/ que chame lv186.addTab, nas duas formas de escrever:
 *   lv186.addTab('chave', 'Rótulo', função)                       — chamada direta, com os textos na própria chamada;
 *   T.chave = ['Rótulo', função]  +  lv186.addTab(k, rot, …)      — registro em lote (um objeto T percorrido no fim).
 * Se um arquivo chamar addTab de um jeito que este leitor não entende, o teste falha em vez de passar sem ver a aba.
 */
function abasLocaviaExtras() {
  const out = [];
  for (const [arq, txt] of scripts) {
    const chamadas = [...txt.matchAll(/lv186\s*\??\.\s*addTab\s*\(\s*([^,)]*)/g)];
    if (!chamadas.length) continue;
    const achadas = [];
    for (const m of txt.matchAll(/lv186\s*\??\.\s*addTab\s*\(\s*'(\w+)'\s*,\s*'([^']+)'/g)) achadas.push([m[1], m[2], arq]);
    const emLote = chamadas.some((m) => !/^['"`]/.test(m[1].trim()));
    if (emLote) {
      const lote = [...txt.matchAll(/^\s*T\.(\w+)\s*=\s*\[\s*'([^']+)'\s*,/gm)].map((m) => [m[1], m[2], arq]);
      assert.ok(lote.length, `public/${arq} chama lv186.addTab com a chave numa variável, mas não achei o registro "T.<chave> = ['Rótulo', …]"; ajuste abasLocaviaExtras() deste teste para ler as abas desse arquivo`);
      achadas.push(...lote);
    }
    assert.ok(achadas.length, `public/${arq} chama lv186.addTab, mas não consegui ler nenhuma aba; ajuste abasLocaviaExtras() deste teste`);
    out.push(...achadas);
  }
  return out;
}
/** 188 — Sub-abas dos Contratos (public/index.html, botões data-ct dentro de #ctTabs): [id, rótulo]. */
function subAbasContratos() {
  return [...html.matchAll(/<button[^>]*\sdata-ct="(\w+)"[^>]*>([^<]+)</g)].map((x) => [x[1], x[2].trim()]);
}
/** 188 — Abas que um script acrescenta DENTRO de outra aba, sem id próprio (botão só com o atributo): [arquivo, aba-mãe, rótulo]. */
function abasDentro() {
  const out = [];
  const t183 = ler('public', 'frente183.js').match(/<button type="button" data-t183>([^<]+)<\/button>/);
  assert.ok(t183, 'não achei o botão data-t183 (aba "Tarifa por calendário") em public/frente183.js; ajuste este teste');
  out.push(['public/frente183.js', 'comPricing', t183[1].trim()]);
  return out;
}

/** Subtelas da aba Locações (public/rent.js, lista SUBS). */
function subtelasLocacoes() {
  const m = ler('public', 'rent.js').match(/const SUBS = \[([\s\S]*?)\]\s*(?:;|\n)/);
  assert.ok(m, 'não achei a lista SUBS em public/rent.js (as subtelas das Locações mudaram de lugar? ajuste este teste)');
  return new Set([...m[1].matchAll(/\['(\w+)',/g)].map((x) => x[1]));
}

const idExiste = (id) => html.includes(`id="${id}"`) || scripts.some(([, t]) => t.includes(`id="${id}"`) || t.includes(`.id = '${id}'`) || t.includes(`id: '${id}'`) || t.includes(`Dialog('${id}'`));

let server, base, B, PERMISSIONS, M;
const U = (id, role = 'agent', permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id: 1, permissions } });

before(async () => {
  const { db } = await import('../src/db.js');
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  ({ PERMISSIONS } = await import('../src/core/permissions.js'));
  B = await import('../src/busca-global.js');
  M = await import('../src/manual.js');
  for (const id of [1, 2]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', 1)").run(id, `U${id}`, `u185_${id}`);
  const express = (await import('express')).default;
  const app = express();
  // mesma regra do painel: sem sessão, 401
  const auth = (req, res, next) => (req.headers['x-teste-usuario'] ? ((req.user = { id: 2, role: 'agent', company_id: 1, permissions: '[]' }), next()) : res.status(401).json({ error: 'Não autenticado' }));
  app.use('/api/manual', M.manualRouter({ auth }));
  await new Promise((r) => { server = http.createServer(app).listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); });

// ---------------------------------------------------------------------------------------------------------------
// Estrutura dos arquivos
// ---------------------------------------------------------------------------------------------------------------
test('índice e arquivos de conteúdo batem (nenhum arquivo solto, nenhum faltando)', () => {
  const arquivos = fs.readdirSync(DIR).filter((f) => f.endsWith('.json') && f !== 'indice.json').map((f) => f.replace(/\.json$/, '')).sort();
  assert.deepEqual([...indice.modulos].sort(), arquivos, 'public/manual/indice.json deve listar exatamente os arquivos de módulo de public/manual/');
  assert.equal(new Set(indice.modulos).size, indice.modulos.length, 'módulo repetido no índice');
  const grupos = new Set(indice.grupos.map((g) => g.id));
  for (const m of modulos) {
    assert.ok(m.id && m.titulo && m.icone && m.resumo, `módulo ${m.id}: faltam id, titulo, icone ou resumo`);
    assert.ok(grupos.has(m.grupo), `módulo ${m.id}: grupo "${m.grupo}" não existe no índice`);
    assert.ok(Array.isArray(m.capitulos) && m.capitulos.length, `módulo ${m.id}: sem capítulos`);
    const ids = m.capitulos.map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length, `módulo ${m.id}: capítulo com id repetido`);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// (a) tudo o que existe na tela tem capítulo
// ---------------------------------------------------------------------------------------------------------------
test('(a) todo módulo do painel tem capítulo no Manual', () => {
  const cobertos = new Set();
  for (const m of modulos) { if (m.btn) cobertos.add(m.btn.replace('#', '')); for (const c of m.capitulos) if (c.botao) cobertos.add(c.botao.replace('#', '')); }
  const faltam = [...botoesRegistrados()].filter((b) => !cobertos.has(b));
  assert.deepEqual(faltam, [], `módulo(s) do painel sem capítulo no Manual: ${faltam.join(', ')}. Crie o arquivo em public/manual/ (ver docs/MANUAL.md).`);
});

test('(a) toda aba registrada tem capítulo no Manual', async () => {
  const abas = await abasRegistradas();
  assert.ok(abas.size > 150, `o registro de abas veio pequeno demais (${abas.size}); o teste deixou de enxergar as abas?`);
  const cobertas = new Set(capitulos.map(({ c }) => c.aba).filter(Boolean));
  const faltam = [...abas].filter(([id]) => !cobertas.has(id)).map(([id, origem]) => `${id} (${origem})`);
  assert.deepEqual(faltam, [], `aba(s) sem capítulo no Manual:\n  ${faltam.join('\n  ')}\nAcrescente o capítulo com "aba": "<id>" no arquivo do módulo em public/manual/ (ver docs/MANUAL.md).`);
});

test('(a) toda subtela das Locações tem capítulo', () => {
  const subs = subtelasLocacoes();
  const cobertas = new Set(capitulos.filter(({ c }) => c.aba === 'comRent').map(({ c }) => c.sub));
  const faltam = [...subs].filter((s) => !cobertas.has(s));
  assert.deepEqual(faltam, [], `subtela(s) das Locações sem capítulo: ${faltam.join(', ')}`);
});

// 188 — telas que o registro geral não enxergava: abas do Cadastros LOCAVIA, sub-abas dos Contratos e abas "dentro" de outra aba
test('(a) toda aba do módulo Cadastros LOCAVIA tem capítulo, com o rótulo igual ao da tela', () => {
  const mod = modulos.find((m) => m.btn === '#btnLv186');
  assert.ok(mod, 'falta o módulo do Manual para o botão #btnLv186 (Cadastros LOCAVIA)');
  assert.equal(mod.dlg, 'lv186Dlg', 'o módulo precisa do "dlg" para ganhar o botão ❓ Manual');
  const faltam = abasLocavia().filter(([id, rot]) => !mod.capitulos.some((c) => c.aba === id && c.rotulo === rot)).map(([id, rot]) => `${id} (${rot})`);
  assert.deepEqual(faltam, [], `aba(s) do Cadastros LOCAVIA sem capítulo (ou com rótulo diferente do da tela): ${faltam.join(', ')}`);
});

// 190 — abas que outra frente acrescenta ao mesmo módulo por window.lv186.addTab (a frente 187 acrescentou 8)
test('(a) toda aba acrescentada ao Cadastros LOCAVIA por lv186.addTab tem capítulo, com o rótulo igual ao da tela', () => {
  const mod = modulos.find((m) => m.btn === '#btnLv186');
  const extras = abasLocaviaExtras();
  assert.ok(ler('public', 'locavia-186.js').includes('addTab('), 'public/locavia-186.js deixou de oferecer addTab? ajuste este teste');
  assert.ok(extras.length >= 8, `achei só ${extras.length} aba(s) acrescentada(s) por lv186.addTab; o teste deixou de enxergar as da frente 187?`);
  const proprias = new Set(abasLocavia().map(([id]) => id));
  const ids = extras.map(([id]) => id);
  assert.equal(new Set(ids).size, ids.length, `chave de aba repetida entre os arquivos que usam lv186.addTab: ${ids.join(', ')}`);
  assert.deepEqual(ids.filter((id) => proprias.has(id)), [], 'aba acrescentada com a mesma chave de uma aba própria do módulo');
  const faltam = extras.filter(([id, rot]) => !mod.capitulos.some((c) => c.aba === id && c.rotulo === rot)).map(([id, rot, arq]) => `${id} (${rot}) — public/${arq}`);
  assert.deepEqual(faltam, [], `aba(s) acrescentada(s) ao Cadastros LOCAVIA sem capítulo no Manual (ou com rótulo diferente do da tela):\n  ${faltam.join('\n  ')}\nAcrescente o capítulo em public/manual/cadastros-locavia.json com "aba": "<chave>" e "rotulo": "<rótulo da tela>" (ver docs/MANUAL.md).`);
});

test('190: o leitor de lv186.addTab entende a chamada direta e o registro em lote, e não passa calado pelo que não entende', () => {
  // confere o próprio leitor com textos de exemplo (sem tocar em public/)
  const guardado = scripts.splice(0, scripts.length);
  try {
    scripts.push(['direto.js', "window.lv186.addTab('zz1', '🧪 Direta', (el) => el);"]);
    scripts.push(['lote.js', "const T = {};\n  T.zz2 = ['🧪 Em lote', async (el) => el];\n  for (const [k, [rot, fn]] of Object.entries(T)) window.lv186.addTab(k, rot, fn);"]);
    assert.deepEqual(abasLocaviaExtras(), [['zz1', '🧪 Direta', 'direto.js'], ['zz2', '🧪 Em lote', 'lote.js']]);
    scripts.push(['estranho.js', 'lista.forEach((x) => window.lv186.addTab(x.k, x.rot, x.fn));']);
    assert.throws(() => abasLocaviaExtras(), /estranho\.js/);
  } finally { scripts.splice(0, scripts.length, ...guardado); }
});

test('(a) toda sub-aba dos Contratos tem capítulo', () => {
  const subs = subAbasContratos();
  assert.ok(subs.length >= 4, `achei só ${subs.length} sub-aba(s) dos Contratos em public/index.html; o teste deixou de enxergar?`);
  const caps = capitulos.filter(({ c }) => c.aba === 'comContracts');
  const faltam = subs.filter(([id, rot]) => !caps.some(({ c }) => c.sub === id && c.dentro === rot)).map(([id, rot]) => `${id} (${rot})`);
  assert.deepEqual(faltam, [], `sub-aba(s) dos Contratos sem capítulo (use "aba": "comContracts", "sub": "<id>" e "dentro": "<rótulo da tela>"): ${faltam.join(', ')}`);
});

test('(a) toda aba acrescentada dentro de outra aba tem capítulo ("dentro" igual ao rótulo da tela)', () => {
  const faltam = abasDentro().filter(([, aba, rot]) => !capitulos.some(({ c }) => c.aba === aba && c.dentro === rot)).map(([arq, aba, rot]) => `${rot} (${arq}, dentro de ${aba})`);
  assert.deepEqual(faltam, [], `aba(s) sem capítulo no Manual: ${faltam.join(', ')}`);
});

// ---------------------------------------------------------------------------------------------------------------
// (b) nenhum capítulo aponta para o que não existe
// ---------------------------------------------------------------------------------------------------------------
test('(b) capítulos só apontam para módulos, abas, janelas, permissões e capítulos que existem', async () => {
  const abas = await abasRegistradas();
  const subs = subtelasLocacoes();
  const subsCt = new Set(subAbasContratos().map(([id]) => id)); // 188
  const erros = [];
  const perms = (a, onde) => { for (const p of a?.perms || []) if (!PERMISSIONS[p]) erros.push(`${onde}: permissão "${p}" não existe em src/core/permissions.js`); };
  for (const m of modulos) {
    if (m.btn && !idExiste(m.btn.replace('#', ''))) erros.push(`${m.id}: botão ${m.btn} não existe na tela`);
    if (m.dlg && !idExiste(m.dlg)) erros.push(`${m.id}: janela ${m.dlg} não existe na tela`);
    perms(m.acesso, m.id);
  }
  for (const { m, c, onde } of capitulos) {
    if (c.aba && !abas.has(c.aba)) erros.push(`${onde}: aba "${c.aba}" não existe mais na tela`);
    if (c.aba && !m.btn && !c.botao) erros.push(`${onde}: capítulo com aba, mas nem o módulo (btn) nem o capítulo (botao) dizem qual botão a abre`);
    if (c.sub && !((c.aba === 'comRent' && subs.has(c.sub)) || (c.aba === 'comContracts' && subsCt.has(c.sub)))) erros.push(`${onde}: subtela "${c.sub}" não existe nas Locações nem nos Contratos`);
    if (c.botao && !idExiste(c.botao.replace('#', ''))) erros.push(`${onde}: botão ${c.botao} não existe na tela`);
    perms(c.acesso, onde);
    for (const [mod, cap] of c.links || []) if (!modulos.some((x) => x.id === mod && x.capitulos.some((y) => y.id === cap))) erros.push(`${onde}: link para ${mod}/${cap}, que não existe`);
  }
  assert.deepEqual(erros, [], `capítulo(s) apontando para o que não existe:\n  ${erros.join('\n  ')}`);
});

// ---------------------------------------------------------------------------------------------------------------
// (c) todo capítulo tem passo a passo e declara o acesso
// ---------------------------------------------------------------------------------------------------------------
test('(c) todo capítulo tem "para que serve", passo a passo e declaração de acesso', () => {
  const erros = [];
  const acessoOk = (a) => !!a && (a.todos === true || a.admin === true || (Array.isArray(a.perms) && a.perms.length > 0));
  for (const m of modulos) if (!acessoOk(m.acesso)) erros.push(`${m.id}: módulo sem declaração de acesso`);
  for (const { c, onde } of capitulos) {
    if (!c.titulo || !c.serve) erros.push(`${onde}: falta título ou "serve"`);
    if (!acessoOk(c.acesso)) erros.push(`${onde}: falta a declaração de acesso (todos, admin ou perms)`);
    if (!Array.isArray(c.tarefas) || !c.tarefas.length) { erros.push(`${onde}: sem passo a passo`); continue; }
    if (!c.tarefas.some((t) => (t.passos || []).length >= 2)) erros.push(`${onde}: nenhuma tarefa com pelo menos 2 passos`);
    for (const t of c.tarefas) if (!t.titulo || !(t.passos || []).length || t.passos.some((p) => typeof p !== 'string' || !p.trim())) erros.push(`${onde}: tarefa sem título ou com passo vazio`);
    if (!Array.isArray(c.chaves) || !c.chaves.length) erros.push(`${onde}: sem palavras-chave para a pesquisa`);
    for (const d of c.duvidas || []) if (!Array.isArray(d) || d.length !== 2) erros.push(`${onde}: dúvida fora do formato [pergunta, resposta]`);
  }
  assert.deepEqual(erros, [], `capítulo(s) incompleto(s):\n  ${erros.join('\n  ')}`);
});

test('texto para leigo: sem nome de arquivo, rota ou termo de programador, e sem dado real de cliente', () => {
  const erros = [];
  const jargao = /\/api\/|\bsrc\/|\bpublic\/|\.js\b|\.json\b|\bendpoint\b|\bbackend\b|\bfrontend\b|\bSQL\b/i;
  const dado = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b|\(\d{2}\)\s?9?\d{4}-?\d{4}|[\w.+-]+@[\w-]+\.[\w.]+/;
  for (const { c, onde } of capitulos) {
    const txt = M.trechosDoCapitulo(c).map((x) => x[1]).join('\n');
    if (jargao.test(txt)) erros.push(`${onde}: termo técnico (${txt.match(jargao)[0]})`);
    if (dado.test(txt)) erros.push(`${onde}: parece dado real (${txt.match(dado)[0]})`);
  }
  assert.deepEqual(erros, [], erros.join('\n'));
});

// ---------------------------------------------------------------------------------------------------------------
// Servidor: só logado; qualquer perfil lê tudo; pesquisa
// ---------------------------------------------------------------------------------------------------------------
test('GET /api/manual/indice e /modulo/:id: 401 sem login; atendente sem permissões lê tudo', async () => {
  assert.equal((await fetch(`${base}/api/manual/indice`)).status, 401);
  assert.equal((await fetch(`${base}/api/manual/modulo/financeiro`)).status, 401);
  const h = { 'x-teste-usuario': '1' };
  const r = await fetch(`${base}/api/manual/indice`, { headers: h });
  assert.equal(r.status, 200);
  const ind = await r.json();
  assert.equal(ind.modulos.length, modulos.length);
  assert.ok(ind.modulos.every((m) => m.acesso && m.capitulos.every((c) => c.acesso)), 'o índice leva o acesso de cada módulo e capítulo (o selo é decidido na tela, com as permissões do /api/me)');
  assert.ok(ind.permissoes['financeiro.ver'], 'o índice leva o nome por extenso das permissões citadas');
  assert.ok(!JSON.stringify(ind).includes('"passos"'), 'o índice é leve: os passos só vêm quando o módulo é aberto');
  // um atendente SEM a permissão do Financeiro lê o capítulo inteiro (o Manual ensina; quem libera a tela é o sistema)
  const fin = await (await fetch(`${base}/api/manual/modulo/financeiro`, { headers: h })).json();
  assert.ok(fin.capitulos.find((c) => c.id === 'lancamentos').tarefas.length > 0);
  assert.equal((await fetch(`${base}/api/manual/modulo/nao-existe`, { headers: h })).status, 404);
});

test('o conteúdo estático do Manual fica atrás do login e o Manual entra no painel sem script inline', () => {
  const srv = ler('src', 'server.js');
  const iManual = srv.indexOf("app.use('/manual', auth)");
  assert.ok(iManual > 0 && iManual < srv.indexOf('express.static('), "src/server.js precisa de app.use('/manual', auth) antes do express.static");
  assert.ok(srv.includes("app.use('/api/manual'"), 'rota /api/manual montada');
  assert.ok(html.includes('id="btnManual"') && html.includes('src="/manual.js"') && html.includes('href="/css/manual.css"'), 'botão, script e estilo do Manual no index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>\s*[^<\s]/.test(html.slice(html.indexOf('id="btnManual"') - 200, html.indexOf('id="btnManual"') + 400)), 'sem script inline (CSP)');
  assert.ok(ler('public', 'menu-modulos.js').includes("'#btnManual'"), 'o Manual aparece no menu de módulos (computador e celular)');
  // o selo usa as permissões que o servidor manda no /api/me, não uma cópia
  const front = ler('public', 'manual.js');
  assert.ok(/state\.me/.test(front) && /permissions/.test(front), 'o selo de acesso lê state.me.permissions');
  assert.ok(!/PERMISSIONS\s*=\s*\{/.test(front), 'sem cópia da tabela de permissões no navegador');
});

test('pesquisa do Manual: ignora acento e maiúscula, acha por passo e por palavra-chave, devolve trecho', () => {
  const a = M.buscarManual('PRORROGACAO');
  assert.ok(a.some((x) => x.modulo === 'comercial' && x.capitulo === 'loc-prorrogacoes'), 'acha "Prorrogações" sem acento e em maiúsculas');
  const b = M.buscarManual('régua de cobrança');
  assert.equal(b[0].modulo, 'financeiro'); assert.equal(b[0].capitulo, 'regua');
  assert.ok(b[0].trecho && b[0].titulo.includes('Financeiro'));
  assert.ok(M.buscarManual('guincho').some((x) => x.capitulo === 'assistencia'), 'acha pela palavra-chave');
  assert.ok(M.buscarManual('Conferir e fechar').some((x) => x.capitulo === 'loc-fechamento'), 'acha pelo nome do botão citado no passo');
  assert.deepEqual(M.buscarManual('xyzqwk inexistente'), []);
  assert.deepEqual(M.buscarManual('   '), []);
  assert.equal(M.semAcento('Devolução ÀS 10h'), 'devolucao as 10h');
});

test('188: a pesquisa acha os capítulos da vistoria (assinatura), do Cadastros LOCAVIA (feriado, voucher) e das regras de 22/12', () => {
  const acha = (q, mod, cap) => assert.ok(M.buscarManual(q).some((x) => x.modulo === mod && x.capitulo === cap), `"${q}" deveria achar ${mod}/${cap}`);
  acha('vistoria', 'frota', 'vistoria');
  acha('ASSINATURA', 'frota', 'vistoria');
  acha('feriado', 'cadastros-locavia', 'reservas');
  acha('voucher', 'cadastros-locavia', 'reservas');
  acha('km em lote', 'cadastros-locavia', 'frota');
  acha('recurso de multa', 'cadastros-locavia', 'multas');
  acha('desfazer quitacao', 'patrimonio-frota', 'alienacao');
  acha('adiantamento de clientes', 'frota', 'rentabilidade');
  acha('credito avulso', 'comercial', 'loc-fechamento');
  acha('fatura cancelada', 'fleet', 'faturar');
});

test('190: a pesquisa acha os capítulos das abas da frente 187 e os capítulos que mudaram por causa dela', () => {
  const acha = (q, mod, cap) => assert.ok(M.buscarManual(q).some((x) => x.modulo === mod && x.capitulo === cap), `"${q}" deveria achar ${mod}/${cap}`);
  acha('mapa de cotação', 'cadastros-locavia', 'requisicoes');
  acha('MAPA DE COTACAO', 'compras', 'requisicoes');
  acha('tarifa de balcão', 'cadastros-locavia', 'tarifas-balcao');
  acha('tarifa de balcao', 'comercial', 'cotar');
  acha('reabrir', 'cadastros-locavia', 'ordens-de-servico');
  acha('reabrir', 'frota', 'ordens-de-servico');
  acha('anexo', 'cadastros-locavia', 'multa-anexos-cartas');
  acha('replicar taxa', 'cadastros-locavia', 'taxas-equipamentos');
  acha('canal de venda', 'cadastros-locavia', 'vendedores');
  acha('canais de venda', 'cadastros-locavia', 'tabelas');
  acha('forma de pagamento', 'cadastros-locavia', 'contratos-encerramento');
  acha('comparativo', 'cadastros-locavia', 'comparativo-medicoes');
  acha('enviar para análise', 'site', 'area-do-fornecedor');
});

// 190 — a declaração de acesso de cada aba da frente 187 é a permissão que o servidor exige para abrir a aba
// (as mesmas chaves que public/locavia-187.js confere antes de desenhar e que as funções de src/locavia-187*.js exigem).
test('190: o acesso declarado nos capítulos das abas da 187 bate com a permissão que a aba exige', () => {
  const mod = modulos.find((m) => m.btn === '#btnLv186');
  const txt = ler('public', 'locavia-187.js');
  for (const [id] of abasLocaviaExtras().filter(([, , arq]) => arq === 'locavia-187.js')) {
    const ini = txt.indexOf(`T.${id} = [`);
    const guarda = txt.slice(ini, ini + 600).match(/if \(([^{;]*?)\) return sem\(/);
    assert.ok(guarda, `não achei a conferência de acesso da aba ${id} em public/locavia-187.js; ajuste este teste`);
    const exigidas = [...guarda[1].matchAll(/can\('([\w.]+)'\)/g)].map((x) => x[1]).sort();
    const cap = mod.capitulos.find((c) => c.aba === id);
    assert.deepEqual([...(cap.acesso.perms || [])].sort(), exigidas, `capítulo ${cap.id}: o acesso declarado deve ser o que a aba ${id} exige (${exigidas.join(', ')})`);
  }
});

// 192 (P-190c) — a lista de permissões do módulo Cadastros LOCAVIA no Manual não é mais conferida à mão: ela tem de
// ser a mesma que o sistema usa para MOSTRAR o módulo — as permissões que public/locavia-186.js confere para exibir o
// botão (frente 186) mais as que o meta() da frente 187 devolve (o botão também aparece quando alguma delas é verdadeira).
test('192: as permissões do módulo Cadastros LOCAVIA no Manual são as que o sistema usa para mostrar o módulo (186 + 187)', async () => {
  const mod = modulos.find((m) => m.btn === '#btnLv186');
  const g = ler('public', 'locavia-186.js').match(/btn\.classList\.toggle\('hidden', !\[([^\]]+)\]\.some\(\(p\) => m\.can\[p\]\)/);
  assert.ok(g, 'não achei em public/locavia-186.js a lista de permissões que mostra o botão do módulo; ajuste este teste');
  const da186 = [...g[1].matchAll(/'([\w.]+)'/g)].map((x) => x[1]);
  const L186 = await import('../src/locavia-186.js');
  const L187 = await import('../src/locavia-187.js');
  const admin = U(1, 'admin');
  const servidor186 = Object.keys(L186.meta(1, admin).can);
  for (const p of da186) assert.ok(servidor186.includes(p), `a permissão "${p}" que mostra o botão não vem no meta() da frente 186`);
  const sistema = [...new Set([...da186, ...Object.keys(L187.meta(1, admin).can)])].sort();
  const manual = [...mod.acesso.perms].sort();
  assert.deepEqual(manual, sistema, `public/manual/cadastros-locavia.json › acesso.perms está diferente da lista do sistema.\n  falta no Manual: ${sistema.filter((p) => !manual.includes(p)).join(', ') || '—'}\n  sobra no Manual: ${manual.filter((p) => !sistema.includes(p)).join(', ') || '—'}`);
});

test('188: o índice leva o "dentro" do capítulo (é por ele que o botão ❓ acha a aba sem id)', () => {
  const tarifa = M.indiceManual().modulos.find((m) => m.id === 'comercial').capitulos.find((c) => c.id === 'tarifa-calendario');
  assert.equal(tarifa.dentro, '📅 Tarifa por calendário');
});

test('busca da tela inicial devolve o grupo "Manual" para qualquer pessoa logada (inclusive sem a permissão da tela)', () => {
  const atendente = U(2);
  const r = B.buscaGlobal(1, atendente, 'conciliação');
  const g = r.grupos.find((x) => x.id === 'manual');
  assert.ok(g && g.itens.length, 'grupo Manual presente');
  assert.equal(g.titulo, 'Manual');
  const it = g.itens.find((i) => i.abrir.modulo === 'financeiro');
  assert.ok(it, 'o atendente acha o capítulo do Financeiro mesmo sem acesso ao módulo');
  assert.deepEqual(Object.keys(it.abrir).sort(), ['ancora', 'capitulo', 'modulo', 'tipo']);
  assert.equal(it.abrir.tipo, 'manual');
  assert.ok(ler('public', 'busca-global.js').includes("a.tipo === 'manual'"), 'a busca da tela inicial sabe abrir o resultado do Manual');
});
