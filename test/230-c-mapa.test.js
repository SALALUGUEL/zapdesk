// Frente 230 — o MAPA de quem chama as 75 funções que a frente 229 fechou (docs/ACESSO-CHAMADAS-230.md), o autor de
// pessoa SEM a ficha, e a 2ª parte da P-229a (a importação da listagem confere "administrador" por dentro).
//   1) O mapa bate com o código: cada ponto que chama uma das 75 funções está no documento (por arquivo), e todo ponto
//      entrega a pessoa da sessão (rota) ou repassa, sem mexer, o autor que a função de fora recebeu (`actor`). Ponto
//      novo, ou ponto que monte o autor ali mesmo (Lion, rotina, portal…), faz o teste falhar até entrar no mapa.
//   2) Autor de pessoa montado sem a ficha ({ type: 'user', id } em vez de { type: 'user', user }) NÃO é pessoa para as
//      conferências das frentes 225 a 229 (elas olham a ficha). Lista fechada dos lugares que montam esse autor: todos
//      o entregam só à auditoria. Nenhum chega a uma função que confere a pessoa.
//   3) importRows e importXlsx: só administrador (ou superadministrador), como a rota; quem já podia consegue o mesmo.
// Sem servidor e sem rede. Rodar: node --test test/230-c-mapa.test.js
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOC = path.join(RAIZ, 'docs', 'ACESSO-CHAMADAS-230.md');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f230c-'));

let db; const M = {};
before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  M.imp = await import('../src/portal/importar.js');
  M.autor = await import('../src/core/autor-229.js');
  (await import('../src/core/migrate.js')).runMigrations();
});

// ------------------------------------------------------------------------------------------------ leitura do código
const arquivos = [];
(function andar(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) andar(p); else if (/\.m?js$/.test(e.name)) arquivos.push(path.relative(RAIZ, p).split(path.sep).join('/')); } })(path.join(RAIZ, 'src'));
const LINHAS = Object.fromEntries(arquivos.map((f) => [f, fs.readFileSync(path.join(RAIZ, f), 'utf8').split('\n')]));
const TEXTO = Object.fromEntries(arquivos.map((f) => [f, LINHAS[f].join('\n')]));
const importsDe = {};
/** O que um arquivo importa de outros arquivos do projeto (import comum, `* as`, e `await import`). */
function importados(f) {
  if (importsDe[f]) return importsDe[f];
  const txt = TEXTO[f]; const out = []; const rel = (s) => path.posix.normalize(path.posix.join(path.posix.dirname(f), s));
  for (const m of txt.matchAll(/import\s+([^;]*?)\s+from\s+'([^']+)'/gs)) {
    if (!m[2].startsWith('.')) continue;
    const ns = m[1].match(/\*\s+as\s+(\w+)/); if (ns) out.push({ file: rel(m[2]), ns: ns[1] });
    const nomes = m[1].match(/\{([^}]*)\}/s);
    if (nomes) for (const it of nomes[1].split(',')) { const mm = it.trim().match(/^(\w+)(?:\s+as\s+(\w+))?$/); if (mm) out.push({ file: rel(m[2]), name: mm[1], local: mm[2] || mm[1] }); }
  }
  for (const m of txt.matchAll(/(\w+)\s*=\s*await\s+import\('([^']+)'\)/g)) if (m[2].startsWith('.')) out.push({ file: rel(m[2]), ns: m[1] });
  for (const m of txt.matchAll(/\{([^{}]*)\}\s*=\s*await\s+import\('([^']+)'\)/g)) if (m[2].startsWith('.')) for (const it of m[1].split(',')) { const mm = it.trim().match(/^(\w+)(?:\s*:\s*(\w+))?$/); if (mm) out.push({ file: rel(m[2]), name: mm[1], local: mm[2] || mm[1] }); }
  return (importsDe[f] = out);
}
/** Pontos do código que chamam a função `nome` de `arquivo`: [{ f, ln, linha, autor }]. */
function quemChama(arquivo, nome) {
  const pontos = [];
  for (const f of arquivos) {
    const regs = [];
    if (f === arquivo) regs.push(new RegExp(`(?<![\\w.])${nome}\\b`));
    else for (const im of importados(f)) { if (im.file !== arquivo) continue; if (im.ns) regs.push(new RegExp(`(?<![\\w.])${im.ns}\\.${nome}\\b`)); else if (im.name === nome) regs.push(new RegExp(`(?<![\\w.])${im.local}\\b`)); }
    // o Contrato Master carrega a Frota depois (loadFrota) e a guarda numa variável do módulo
    if (f === 'src/fleet-master/store.js' && arquivo === 'src/frota/store.js') regs.push(new RegExp(`\\b(f|frotaMod)\\.${nome}\\b`));
    if (!regs.length) continue;
    LINHAS[f].forEach((l, i) => {
      if (/^\s*import\b/.test(l) && !/await import/.test(l)) return;
      if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
      if (new RegExp(`function\\s+${nome}\\(`).test(l)) return;
      const r = regs.find((x) => x.test(l)); if (!r) return;
      const depois = l.slice(l.search(r));
      const am = depois.match(/\(\s*([^,]+),\s*((?:\{[^}]*\}|[^,()]+(?:\([^)]*\))?))/);
      pontos.push({ f, ln: i + 1, linha: l.trim(), autor: /^\w+\(\s*\.\.\.A\(req\)/.test(depois) ? '...A(req)' : am ? am[2].trim() : '(passada adiante)' });
    });
  }
  return pontos;
}

test('230-c: o mapa (docs/ACESSO-CHAMADAS-230.md) traz os pontos que chamam cada uma das 75 funções, e todo ponto entrega a pessoa da sessão ou repassa o autor que recebeu', { skip: !fs.existsSync(DOC) }, () => {
  const doc = fs.readFileSync(DOC, 'utf8');
  const blocos = doc.split(/^### /m).slice(1).map((b) => { const m = b.match(/^(\d+)\. `(\w+)` \(`([^`]+)`\)/); return m ? { n: Number(m[1]), nome: m[2], arquivo: m[3], texto: b.split(/^## /m)[0] } : null; }).filter(Boolean);
  assert.equal(blocos.length, 75, 'o mapa tem as 75 funções da frente 229');
  assert.deepEqual(blocos.map((b) => b.n), Array.from({ length: 75 }, (_, i) => i + 1));
  // formas conhecidas de entregar o autor: a pessoa da sessão (direto da rota) ou o autor recebido, repassado sem mexer
  const PESSOA = [/^actor$/, /^actor\(req\)$/, /^\.\.\.A\(req\)$/, /^\{ type: 'user', user: req\.user \}$/, /^\{ type: 'user', id: req\.user\.id, user: req\.user \}$/];
  const problemas = []; let total = 0;
  for (const b of blocos) {
    const noCodigo = quemChama(b.arquivo, b.nome);
    total += noCodigo.length;
    const noDoc = new Set([...b.texto.matchAll(/^\| `([^`]+)`:(\d+) \|/gm)].map((m) => `${m[1]}:${m[2]}`));
    const conta = (lista) => { const c = {}; for (const f of lista) c[f] = (c[f] || 0) + 1; return JSON.stringify(Object.entries(c).sort()); };
    if (conta(noCodigo.map((p) => p.f)) !== conta([...noDoc].map((k) => k.replace(/:\d+$/, '')))) problemas.push(`${b.nome}: o código tem ${conta(noCodigo.map((p) => p.f))} e o mapa ${conta([...noDoc].map((k) => k.replace(/:\d+$/, '')))}`);
    for (const p of noCodigo) {
      const autor = b.nome === 'marcarSituacao' ? (/\{[^}]*\bactor\b[^}]*\}\s*\)/.test(p.linha) ? 'actor' : p.autor) : p.autor; // aqui o autor vai dentro das opções
      const passada = b.nome === 'staffCreateRequest' && p.autor === '(passada adiante)'; // a rota da multa entrega a função a askCustomer, que a chama com o mesmo autor
      if (!passada && !PESSOA.some((r) => r.test(autor))) problemas.push(`${b.nome} em ${p.f}:${p.ln}: autor "${autor}" não é a pessoa da sessão nem o autor repassado — ponha no mapa e prove que a operação continua funcionando`);
    }
  }
  assert.deepEqual(problemas, []);
  const m = doc.match(/\*\*(\d+) pontos\*\* do código chamam as 75 funções/);
  assert.ok(m, 'o documento diz quantos pontos chamam as 75 funções');
  assert.equal(total, Number(m[1]), 'o número de pontos do documento é o do código');
});

test('230-c: autor de pessoa sem a ficha — lista fechada de quem monta; todos vão só para a auditoria', () => {
  // 1) as conferências olham a ficha: { type: 'user', id } não passa como pessoa
  for (const [nome, chamar] of Object.entries({ soPessoa229: (a) => M.autor.soPessoa229(a, 'faz isto'), pessoaCom229: (a) => M.autor.pessoaCom229(a, 'crm.editar', 'faz isto'), adminSo229: (a) => M.autor.adminSo229(a, 'faz isto'), pessoaOuRotina229: (a) => M.autor.pessoaOuRotina229(a, ['system'], 'fazem isto') })) {
    assert.throws(() => chamar({ type: 'user', id: 1 }), (e) => e.status === 403, `${nome} não aceita autor de pessoa sem a ficha`);
  }
  // 2) quem monta { type: 'user', id … } fora de uma chamada de auditoria (na mesma linha)
  const AUDITORIA = /\b(audit|auditLog|auditar|registrarAcesso)\w*\(/;
  const montam = []; const ajudantes = new Set();
  for (const f of arquivos) LINHAS[f].forEach((l, i) => {
    if (!/type: 'user', id\b/.test(l) || /^\s*(\/\/|\*|\/\*)/.test(l)) return;
    const def = l.match(/^\s*(?:export )?const (\w+) = \((\w+)\) => \(\{ type: 'user', id: [^{}]+\}\);?\s*$/); // ajudante "who": só monta o autor da auditoria
    if (def) { ajudantes.add(def[1]); return; }
    if (AUDITORIA.test(l)) return;
    if (/type: 'user', id: req\.user\.id, user: req\.user/.test(l)) return; // com a ficha junto
    montam.push(`${f}: ${l.trim().slice(0, 110)}`);
  });
  const ESPERADOS = [
    // actorOf devolve { uid, who }: o `uid` grava "pago por" e o `who` vai para audit()
    "src/faturamento.js: const actorOf = (actor) =>",
    // drafter(): a pessoa já conferida vira { type, id, uid } — grava "criado por" e vai para audit()
    "src/faturamento-completo.js: return { type: 'user', id: u.id, uid: u.id };",
    // actorWho: só vai para audit() (conferido no item 3, abaixo)
    "src/faturamento-completo.js: const actorWho = (actor) =>",
    // anonymizeNow e setDriverAccess são funções internas do próprio arquivo: só auditam com este autor
    "src/crm/customers.js: return anonymizeNow(companyId, { type: 'user', id: actor.user.id }, id, reason);",
    "src/portal/portais.js: setDriverAccess(cid, d, !!grant, `usuario:${actor.user?.id}`, { type: 'user', id: actor.user?.id });",
  ];
  const fora = montam.filter((x) => !ESPERADOS.some((e) => x.startsWith(e.slice(0, 100))));
  assert.deepEqual(ESPERADOS.filter((e) => !montam.some((x) => x.startsWith(e.slice(0, 100)))), [], 'linha da lista que não existe mais no código: tire daqui');
  assert.deepEqual(fora, [], 'autor de pessoa sem a ficha montado num lugar novo: confira que ele só vai para a auditoria (ou entregue a ficha) e registre aqui');
  // 3) os ajudantes ("who" e parecidos) só são usados dentro de chamadas de auditoria
  const usos = [];
  const reAjud = new RegExp(`(?<![\\w.])(${[...ajudantes].join('|')}|actorWho)\\(`);
  for (const f of arquivos) LINHAS[f].forEach((l, i) => {
    if (!reAjud.test(l) || /^\s*(\/\/|\*|\/\*)/.test(l) || AUDITORIA.test(l)) return;
    if (/^\s*(?:export )?const \w+ = \(\w+\) => \(\{ type: 'user', id/.test(l)) return;
    usos.push(`${f}:${i + 1}`);
  });
  // os nomes dos ajudantes (who, by…) também servem a outras coisas; aqui só interessa o uso COMO autor de outra função
  const comoAutor = usos.filter((u) => { const [f, n] = u.split(':'); const l = LINHAS[f][Number(n) - 1]; return new RegExp(`\\(\\s*[\\w.()]+\\s*,\\s*(${[...ajudantes].join('|')}|actorWho)\\(`).test(l); });
  assert.deepEqual(comoAutor, [], 'ajudante que monta autor sem a ficha usado como autor de uma função que não é a auditoria');
});

test('230-c (P-229a): a importação da listagem confere "administrador" por dentro — quem já podia consegue o mesmo', () => {
  for (const id of [1, 2, 3]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', 1)").run(id, `U${id}`, `f230c${id}`);
  const ficha = (id, extra = {}) => ({ id, name: `U${id}`, role: 'agent', company_id: 1, permissions: '[]', ...extra });
  const daRota = (u) => ({ type: 'user', id: u.id, user: u }); // como a rota POST /api/portal/import entrega
  const linhas = (n) => [['Cliente', 'CPF/CNPJ'], [`Cliente Importado Fictício 230-${n}`, ['111.444.777-35', '529.982.247-25', '390.533.447-05', '123.456.789-09'][n]]];
  const gravado = () => `${db.prepare('SELECT COUNT(*) FROM customers').pluck().get()}|${db.prepare('SELECT COUNT(*) FROM audit_log').pluck().get()}`;
  const recusados = [
    ['pessoa que não é administradora', daRota(ficha(2))],
    ['pessoa com todas as permissões avulsas, sem ser administradora', daRota(ficha(2, { permissions: JSON.stringify(['solicitacoes.atender', 'crm.editar', 'financeiro.editar']) }))],
    ['autor de pessoa sem a ficha', { type: 'user', id: 1 }],
    ['Lion', { type: 'lion' }], ['rotina', { type: 'system' }], ['gateway', { type: 'gateway', id: 'asaas' }], ['portal', { type: 'portal', id: 1 }], ['autor vazio', {}],
  ];
  for (const [quem, autor] of recusados) {
    const antes = gravado();
    assert.throws(() => M.imp.importRows(1, autor, 'clientes', linhas(0)), (e) => e.status === 403, `importRows: ${quem} deveria ser recusado`);
    assert.throws(() => M.imp.importXlsx(1, autor, 'clientes', Buffer.from('não é planilha')), (e) => e.status === 403, `importXlsx: ${quem} deveria ser recusado antes de abrir a planilha`);
    assert.equal(gravado(), antes, `${quem}: recusado, mas algo foi gravado`);
  }
  // quem já podia: administrador e superadministrador (a regra da rota); e a chamada interna, sem autor
  assert.equal(M.imp.importRows(1, daRota(ficha(1, { role: 'admin' })), 'clientes', linhas(0)).novos, 1);
  assert.equal(M.imp.importRows(1, daRota(ficha(3, { is_superadmin: 1 })), 'clientes', linhas(1)).novos, 1);
  assert.equal(M.imp.importRows(1, { type: 'user', user: ficha(1, { role: 'admin' }) }, 'clientes', linhas(2)).novos, 1, 'o autor no formato das rotas ({ type, user }) também serve');
  assert.equal(M.imp.importRows(1, null, 'clientes', linhas(3)).novos, 1, 'sem autor (chamada interna): como antes');
  assert.equal(db.prepare("SELECT actor_id FROM audit_log WHERE action = 'portal.importacao_clientes' ORDER BY id LIMIT 1").pluck().get(), '1', 'a auditoria guarda quem importou');
  // fornecedores: "criado por" continua gravado com a pessoa
  M.imp.importRows(1, { type: 'user', user: ficha(1, { role: 'admin' }) }, 'fornecedores', [['Fornecedor', 'CPF/CNPJ'], ['Fornecedor Importado Fictício 230', '11.222.333/0001-81']]);
  const forn = db.prepare("SELECT * FROM suppliers WHERE cnpj = '11222333000181'").get();
  assert.ok(forn, 'fornecedor importado');
});
