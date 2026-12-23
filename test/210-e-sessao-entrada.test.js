// Frente 210 — AUDITORIA DEFENSIVA DE ACESSO, parte E: SESSÃO E ENTRADA.
//   1) sessão: trocar a senha derruba as sessões antigas; pessoa desativada perde o acesso na hora; sair invalida o
//      cookie; cookie alterado (ou o valor guardado no banco) não entra; atendente não se promove;
//   2) verificação em duas etapas: quem precisa dela não ganha sessão só com a senha por NENHUMA rota de entrada
//      (login, guardar outra conta no aparelho, trocar de conta);
//   3) cabeçalhos de segurança em páginas, API, arquivos estáticos e portal; nada de "X-Powered-By";
//   4) envio de arquivo: TODA rota que recebe arquivo (lida do fonte) recebe HTML, SVG com script e um HTML com nome
//      de .png/.pdf; nenhum arquivo com script volta do servidor como página (só como download ou em documento
//      isolado); arquivo acima do limite é recusado sem erro 500;
//   5) telas: nenhum campo com nome de texto colocado cru no HTML (lista conferida — campo novo faz o teste cair);
//   6) SQL: nenhum valor do pedido colocado direto no texto do SQL.
// (Mensagens de erro sem caminho de arquivo, SQL ou chave: parte A, item 3, em todas as rotas.)
// Servidor de verdade, sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { subir, ok } from './e2e-servidor.js';
import { pastaTemp, limpar, pedir, semearEmpresa, UA } from './210-apoio.js';
import { suspeitos, NOME_DE_TEXTO, rotasDeEnvio, sqlComPedido } from './210-varredura-tela.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = pastaTemp('e');
const SENHA = (u) => `${u}-senha-boa`;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
let S, F, adm, rotas = [];
const fontes = (dir, ext = '.js') => { const o = {}; (function andar(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) andar(f); else if (e.name.endsWith(ext)) o[path.relative(RAIZ, f).split(path.sep).join('/')] = fs.readFileSync(f, 'utf8'); } })(path.join(RAIZ, dir)); return o; };

before(async () => {
  process.env.TMPDIR = TMP;
  const arq = path.join(TMP, 'rotas.json');
  process.env.ZAPDESK_ROTAS_ARQUIVO = arq;
  S = await subir('210e', { script: 'test/210-servidor-sem-rede.js' });
  delete process.env.ZAPDESK_ROTAS_ARQUIVO;
  rotas = JSON.parse(fs.readFileSync(arq, 'utf8'));
  F = await subir('210e2fa', { script: 'test/210-servidor-sem-rede.js', emergencia2fa: false });
  S.user('adm210e', { role: 'admin' });
  S.user('ana210e'); S.user('bia210e'); S.user('caio210e');
  adm = await S.login('adm210e');
});
after(() => { S?.stop(); F?.stop(); limpar(TMP); });

const eu = async (cookie, base = S.base) => (await pedir(base, 'GET', '/api/me', { cookie })).status;
const idDe = (u) => { const d = S.dbx(); try { return d.prepare('SELECT id FROM users WHERE username = ?').pluck().get(u); } finally { d.close(); } };

test('1) sessão: troca de senha derruba as sessões antigas; desativado perde o acesso na hora; sair e cookie alterado não entram', async () => {
  // a) a própria pessoa troca a senha: os OUTROS aparelhos caem; a senha antiga não entra mais
  const a1 = await S.login('ana210e'); const a2 = await S.login('ana210e');
  assert.notEqual(a1, a2); assert.equal(await eu(a1), 200); assert.equal(await eu(a2), 200);
  const ana = idDe('ana210e');
  const semAtual = await S.call('PATCH', `/api/users/${ana}`, { password: 'Frase-Nova-210-ana' }, a1);
  assert.equal(semAtual.status, 400, 'trocar a própria senha exige a senha atual');
  const errada = await S.call('PATCH', `/api/users/${ana}`, { password: 'Frase-Nova-210-ana', current_password: 'chute' }, a1);
  assert.ok([400, 401, 403].includes(errada.status), `senha atual errada recusada (veio ${errada.status})`);
  ok(await S.call('PATCH', `/api/users/${ana}`, { password: 'Frase-Nova-210-ana', current_password: SENHA('ana210e') }, a1));
  assert.equal(await eu(a2), 401, 'a sessão do outro aparelho caiu com a troca de senha');
  assert.equal(await eu(a1), 200, 'o aparelho que trocou continua');
  assert.equal((await S.post('/api/login', { username: 'ana210e', password: SENHA('ana210e') })).status, 401, 'a senha antiga não entra');
  const a3 = (await S.post('/api/login', { username: 'ana210e', password: 'Frase-Nova-210-ana' })).cookie;
  assert.ok(a3, 'a senha nova entra');
  // b) o administrador troca a senha de alguém: TODAS as sessões dela caem
  ok(await S.call('PATCH', `/api/users/${ana}`, { password: 'Outra-Frase-210-ana' }, adm));
  assert.equal(await eu(a1), 401); assert.equal(await eu(a3), 401);
  // c) outra pessoa (não administradora) não troca a senha de ninguém
  const b1 = await S.login('bia210e');
  assert.equal((await S.call('PATCH', `/api/users/${ana}`, { password: 'Invasao-210-frase' }, b1)).status, 403);
  assert.equal((await S.post('/api/login', { username: 'ana210e', password: 'Invasao-210-frase' })).status, 401);
  // d) atendente não se promove nem muda as próprias permissões
  const bia = idDe('bia210e');
  await S.call('PATCH', `/api/users/${bia}`, { role: 'admin', is_superadmin: 1, permissions: '["financeiro.gerenciar"]', active: 1, company_id: 2 }, b1);
  await S.call('PUT', `/api/users/${bia}/permissions`, { permissions: ['financeiro.gerenciar'] }, b1);
  const d = S.dbx();
  try {
    const u = d.prepare('SELECT role, is_superadmin, permissions, company_id FROM users WHERE id = ?').get(bia);
    assert.equal(u.role, 'agent'); assert.ok(!u.is_superadmin); assert.ok(!String(u.permissions || '').includes('financeiro')); assert.equal(u.company_id ?? 1, 1);
  } finally { d.close(); }
  // e) desativar: cai na hora, não entra mais; reativar não ressuscita a sessão antiga
  const b2 = await S.login('bia210e');
  ok(await S.call('PATCH', `/api/users/${bia}`, { active: false }, adm));
  assert.equal(await eu(b1), 401, 'pessoa desativada perde o acesso na hora'); assert.equal(await eu(b2), 401);
  for (const u of ['/api/chats', '/api/crm/customers', '/api/tarefas', '/api/lion/reservations']) assert.equal((await pedir(S.base, 'GET', u, { cookie: b1 })).status, 401, u);
  assert.equal((await S.post('/api/login', { username: 'bia210e', password: SENHA('bia210e') })).status, 401, 'desativada não entra');
  ok(await S.call('PATCH', `/api/users/${bia}`, { active: true }, adm));
  assert.equal(await eu(b1), 401, 'reativar não devolve a sessão antiga');
  // f) sair invalida o cookie; cookie alterado, vazio, e o valor guardado no banco não entram
  const c1 = await S.login('caio210e');
  const token = decodeURIComponent(/zapdesk_session=([^;]+)/.exec(c1)[1]);
  const d2 = S.dbx();
  let guardado;
  try { guardado = d2.prepare('SELECT token FROM sessions WHERE user_id = ? ORDER BY rowid DESC').pluck().get(idDe('caio210e')); } finally { d2.close(); }
  assert.notEqual(guardado, token, 'o banco guarda só o resumo do cookie, não o cookie');
  assert.equal(guardado, sha(token));
  for (const falso of [guardado, token.slice(0, -1), `${token}x`, token.toUpperCase(), '', 'null', 'undefined', '1', String(idDe('caio210e'))]) {
    assert.equal(await eu(`zapdesk_session=${encodeURIComponent(falso)}`), 401, `cookie "${falso.slice(0, 10)}…" não entra`);
  }
  await S.post('/api/logout', {}, c1);
  assert.equal(await eu(c1), 401, 'depois de sair o cookie não vale mais');
  // g) o cookie da sessão não pode ser lido por script da página e não vai em pedido vindo de outro site
  const r = await fetch(`${S.base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA }, body: JSON.stringify({ username: 'caio210e', password: SENHA('caio210e') }) });
  const set = r.headers.getSetCookie().find((c) => c.startsWith('zapdesk_session=')) || '';
  assert.match(set, /HttpOnly/i); assert.match(set, /SameSite=(Lax|Strict)/i);
  // h) a resposta de quem errou a senha é a mesma para usuário que existe e que não existe
  const e1 = await S.post('/api/login', { username: 'caio210e', password: 'errada-210' });
  const e2 = await S.post('/api/login', { username: 'ninguem210e', password: 'errada-210' });
  assert.equal(e1.status, 401); assert.equal(e2.status, 401); assert.equal(e1.body.error, e2.body.error, 'não revela se o usuário existe');
});

test('2) verificação em duas etapas: só a senha não abre sessão por nenhuma rota de entrada', async () => {
  // servidor F: a regra padrão vale (administrador precisa da verificação em duas etapas)
  F.user('chefe210e', { role: 'admin' }); F.user('ze210e');
  const cred = { username: 'chefe210e', password: SENHA('chefe210e') };
  const r0 = await F.post('/api/login', cred);
  assert.equal(r0.status, 403, JSON.stringify(r0.body)); assert.equal(r0.cookie, '', 'senha certa sem o segundo fator: sem sessão');
  // a carência é regra do sistema (src/core/twofa.js): quem ainda NÃO configurou pode adiar 3 vezes em 7 dias, e só.
  for (let i = 1; i <= 3; i++) { const r = await F.post('/api/login', { ...cred, adiar: true }); assert.equal(r.status, 200, `adiamento ${i} de 3`); assert.equal(r.body.twofa_adiada, true); }
  const quarta = await F.post('/api/login', { ...cred, adiar: true });
  assert.notEqual(quarta.status, 200, 'o 4º adiamento é recusado'); assert.equal(quarta.cookie, '', 'acabou a carência: sem sessão');
  const d0 = F.dbx();
  try { d0.prepare("DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = 'chefe210e')").run(); } finally { d0.close(); }
  // tentativas de pular: campos inventados no corpo
  for (const extra of [{ adiar: true }, { adiar: 'sim' }, { adiar: 2 }, { skip_2fa: true }, { code: '000000' }, { totp: '000000' }, { recovery: 'AAAA-BBBB' }, { setup_wa_code: '000000' }, { trusted: true, remember: true }, { need_2fa_setup: false }, { setup: 'none' }, { twofa_adiada: true }]) {
    const r = await F.post('/api/login', { ...cred, ...extra });
    assert.ok(!String(r.cookie || '').includes('zapdesk_session='), `login com ${JSON.stringify(extra)} não pode abrir sessão (veio ${r.status})`);
  }
  // toda rota pública que aceita POST, com as credenciais no corpo: nenhuma devolve o cookie da sessão
  const arq = path.join(TMP, 'rotas.json');
  const todas = JSON.parse(fs.readFileSync(arq, 'utf8'));
  let testadas = 0;
  for (const rt of todas.filter((x) => ['POST', 'PUT', 'PATCH'].includes(x.method) && !/^\/(webhooks|mcp)\//.test(x.path) && !/logout/.test(x.path))) {
    const res = await fetch(F.base + rt.path.replace(/:(\w+)\??/g, '1'), { method: rt.method, headers: { 'content-type': 'application/json', 'user-agent': UA }, body: JSON.stringify({ ...cred, user_id: 1, adiar: true }), redirect: 'manual' }).catch(() => null);
    if (!res) continue;
    await res.arrayBuffer(); testadas++;
    if (res.status === 429) continue;
    assert.ok(!res.headers.getSetCookie().some((c) => /^zapdesk_session=[^;]{8,}/.test(c)), `${rt.method} ${rt.path} abriu sessão só com a senha`);
  }
  assert.ok(testadas > 1000, `rotas de escrita testadas: ${testadas}`);
  // com a sessão de OUTRA pessoa (atendente, sem 2FA obrigatória): guardar a conta do administrador no aparelho ou trocar para ela
  const ze = await F.login('ze210e');
  const add = await F.post('/api/accounts/add', cred, ze);
  assert.notEqual(add.status, 200, 'guardar a conta do administrador sem o segundo fator é recusado');
  const sw = await F.post('/api/accounts/switch', { user_id: 2 }, ze);
  assert.notEqual(sw.status, 200);
  const me = await F.get('/api/me', add.cookie || ze);
  assert.equal(me.body.username ?? me.body.user?.username, 'ze210e', 'a sessão continua sendo a do atendente');
  const d = F.dbx();
  try { assert.equal(d.prepare("SELECT COUNT(*) FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = 'chefe210e')").pluck().get(), 0, 'nenhuma sessão do administrador foi criada'); } finally { d.close(); }
});

test('3) cabeçalhos de segurança em página, API, arquivo estático e portal', async () => {
  for (const u of ['/', '/api/me', '/app.js', '/style.css', '/portal/', '/portal/api/config', '/rota-que-nao-existe-210', '/manual/indice.json', '/media/x.html']) {
    const r = await pedir(S.base, 'GET', u, { headers: { 'x-forwarded-proto': 'https' } });
    const h = r.headers;
    assert.equal(h.get('x-content-type-options'), 'nosniff', `${u}: X-Content-Type-Options`);
    assert.match(h.get('x-frame-options') || h.get('content-security-policy') || '', /SAMEORIGIN|DENY|frame-ancestors/i, `${u}: proteção contra moldura`);
    assert.ok(h.get('referrer-policy'), `${u}: Referrer-Policy`);
    assert.ok(h.get('content-security-policy'), `${u}: Content-Security-Policy`);
    assert.match(h.get('strict-transport-security') || '', /max-age=\d{7,}/, `${u}: HSTS quando o acesso é por HTTPS`);
    assert.equal(h.get('x-powered-by'), null, `${u}: sem X-Powered-By`);
    assert.ok(!/express/i.test(h.get('server') || ''), `${u}: sem nome do servidor`);
  }
  // a página do painel não deixa script inline rodar
  const csp = (await pedir(S.base, 'GET', '/')).headers.get('content-security-policy');
  const scriptSrc = (/script-src ([^;]+)/.exec(csp) || [])[1] || '';
  assert.ok(scriptSrc && !/unsafe-inline|unsafe-eval|\*/.test(scriptSrc), `script-src do painel sem inline: ${scriptSrc}`);
  // resposta da API com dado pessoal não fica guardada em cache compartilhado
  const me = await pedir(S.base, 'GET', '/api/me', { cookie: adm });
  assert.ok(!/public/i.test(me.headers.get('cache-control') || ''), 'API sem cache público');
});

const HTML = '<!doctype html><html><body><script>document.title="XSS210"</script><h1>XSS210 HTML</h1></body></html>';
const SVG = '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert("XSS210")</script><text y="9">XSS210 SVG</text></svg>';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 10 10]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const HOSTIS = [
  ['evil210.html', 'text/html', Buffer.from(HTML)], ['evil210.svg', 'image/svg+xml', Buffer.from(SVG)],
  ['evil210.png', 'image/png', Buffer.from(HTML)], ['evil210.pdf', 'application/pdf', Buffer.from(HTML)],
  ['evil210.png.html', 'image/png', Buffer.from(HTML)], ['evil210.xhtml', 'application/xhtml+xml', Buffer.from(HTML)],
  ['evil210.js', 'text/javascript', Buffer.from('window.XSS210 = 1; // XSS210')], ['evil210.css', 'text/css', Buffer.from('body{display:none} /* XSS210 */')],
];
const MIDIA = /^\/api\/(broadcasts\/media|team\/:channel|chats\/:id\/messages)$/; // mídia de conversa: até 60 MB (vídeo)
const TEXTOS = { kind: 'outro', type: 'outro', doc_type: 'outro', category: 'outro', name: 'Arquivo 210', title: 'Arquivo 210', description: 'Arquivo 210', label: 'Arquivo 210', notes: 'x', text: 'x', date: '2026-12-01', amount: '10,00', value: '10,00', reason: 'teste 210' };
async function enviar(url, method, campo, nome, tipo, bytes, cookie) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(TEXTOS)) fd.append(k, v);
  fd.append(campo, new Blob([bytes], { type: tipo }), nome);
  try {
    const r = await fetch(S.base + url, { method, headers: { 'user-agent': UA, cookie }, body: fd, signal: AbortSignal.timeout(30000) });
    return { status: r.status, text: await r.text() };
  } catch (e) { return { status: `ERRO ${e.name}`, text: '' }; }
}

test('4) envio de arquivo: nenhum arquivo com script volta como página; acima do limite é recusado sem erro 500', async () => {
  const VID = 770077;
  const d = S.dbx();
  try { semearEmpresa(d, 1, 'ENVIO210', {}, VID); } finally { d.close(); }
  const declaradas = rotasDeEnvio(fontes('src'));
  assert.ok(declaradas.length >= 60, `rotas que recebem arquivo, lidas do fonte: ${declaradas.length}`);
  const alvo = [];
  for (const u of declaradas) for (const r of rotas) if (r.method === u.method && (r.path === u.sub || r.path.endsWith(u.sub)) && !alvo.some((a) => a.path === r.path && a.method === r.method)) alvo.push({ ...r, campo: u.campo });
  assert.ok(alvo.length >= 60, `rotas de envio no servidor: ${alvo.length}`);
  const cont = { recusou: 0, aceitou: 0, legitimoAceito: 0 }; const aceitos = []; const quinhentos = []; const midias = new Set();
  for (const r of alvo) {
    const url = r.path.replace(/:protocol\??/g, 'SOL-770077').replace(/:kind\??/g, 'cliente').replace(/:channel\??/g, 'geral').replace(/:(\w+)\??/g, String(VID));
    const leg = await enviar(url, r.method, r.campo, 'foto210.png', 'image/png', PNG, adm);
    const leg2 = leg.status >= 200 && leg.status < 300 ? leg : await enviar(url, r.method, r.campo, 'doc210.pdf', 'application/pdf', PDF, adm);
    if (leg2.status >= 200 && leg2.status < 300) cont.legitimoAceito++;
    for (const [nome, tipo, bytes] of HOSTIS) {
      const x = await enviar(url, r.method, r.campo, nome, tipo, bytes, adm);
      if (x.status === 500 || typeof x.status !== 'number') quinhentos.push(`${r.method} ${url} com ${nome} → ${x.status} ${x.text.slice(0, 100)}`);
      if (x.status >= 200 && x.status < 300) { cont.aceitou++; aceitos.push(`${r.method} ${r.path} aceitou ${nome}`); for (const m of x.text.matchAll(/"(?:media_file|media|file|filename|stored_name)":"([\w.-]{5,120})"/g)) midias.add(m[1]); } else cont.recusou++;
    }
  }
  assert.deepEqual(quinhentos, [], `Envio de arquivo com erro 500:\n${quinhentos.join('\n')}`);
  // onde quer que o arquivo com script tenha ficado, ele não pode voltar como PÁGINA
  const d2 = S.dbx();
  const ids = new Set([VID]);
  try {
    for (const t of d2.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all()) {
      const cols = d2.prepare(`PRAGMA table_info("${t}")`).all();
      const pk = cols.find((c) => c.pk === 1 && /INT/i.test(c.type || ''))?.name; if (!pk) continue;
      const txt = cols.filter((c) => /TEXT|CHAR|^$/i.test(c.type || '')).map((c) => `"${c.name}" LIKE '%evil210%'`);
      if (!txt.length) continue;
      for (const id of d2.prepare(`SELECT "${pk}" FROM "${t}" WHERE ${txt.join(' OR ')} LIMIT 40`).pluck().all()) ids.add(Number(id));
    }
  } finally { d2.close(); }
  const guardados = [];
  (function andar(dir) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) andar(f); else if (/evil210/i.test(e.name)) guardados.push(path.relative(S.dataDir, f)); } })(S.dataDir);
  const comoPagina = [];
  const perigoso = (res) => {
    if (!res.text.includes('XSS210')) return false;
    const tipo = res.headers.get('content-type') || '';
    if (!/html|svg|xml/i.test(tipo)) return false; // texto puro, JSON, imagem, octet-stream (com nosniff) não viram página
    if (/attachment/i.test(res.headers.get('content-disposition') || '')) return false;
    const csp = res.headers.get('content-security-policy') || '';
    return !/sandbox|default-src 'none'/.test(csp);
  };
  const gets = rotas.filter((r) => r.method === 'GET' && r.path.includes(':'));
  for (const r of gets) {
    const n = (r.path.match(/:(\w+)/g) || []).length;
    for (const id of ids) {
      const urls = new Set([r.path.replace(/:(\w+)\??/g, String(id))]);
      if (n > 1) { let k = 0; urls.add(r.path.replace(/:(\w+)\??/g, () => (++k === n ? String(id) : String(VID)))); }
      for (const u of urls) for (const qs of ['', '?view=1&inline=1']) {
        const res = await pedir(S.base, 'GET', u + qs, { cookie: adm });
        if (perigoso(res)) comoPagina.push(`GET ${u}${qs} (${res.headers.get('content-type')})`);
      }
    }
  }
  for (const g of guardados) for (const u of [`/media/${path.basename(g)}`, `/media/${path.basename(g)}?name=x.html`, `/${g}`, `/data/${g}`, `/uploads/${path.basename(g)}`]) {
    const res = await pedir(S.base, 'GET', u, { cookie: adm });
    if (perigoso(res)) comoPagina.push(`GET ${u} (${res.headers.get('content-type')})`);
  }
  // mídia de conversa (aceita qualquer tipo, como o WhatsApp): o arquivo com script só sai como download isolado
  let midiasLidas = 0;
  for (const m of midias) for (const qs of ['', '?name=pagina.html', '?name=foto.png', '?name=x.svg&dl=0', '?dl=0']) {
    const res = await pedir(S.base, 'GET', `/media/${m}${qs}`, { cookie: adm });
    if (res.status === 200 && res.text.includes('XSS210')) midiasLidas++;
    if (perigoso(res)) comoPagina.push(`GET /media/${m}${qs} (${res.headers.get('content-type')})`);
    // nem como script/estilo que outra página do painel pudesse carregar (<script src>, <link>)
    if (res.text.includes('XSS210') && /javascript|ecmascript|css/i.test(res.headers.get('content-type') || '')) comoPagina.push(`GET /media/${m}${qs} carregável como script/estilo (${res.headers.get('content-type')})`);
  }
  assert.ok(midias.size >= 8 && midiasLidas >= 8, `mídias de conversa com script conferidas: ${midias.size} arquivos, ${midiasLidas} leituras`);
  assert.deepEqual(comoPagina, [], `Arquivo com script servido como página:\n${comoPagina.join('\n')}`);
  // acima do limite (30 MB): recusado, nunca 500 nem aceito
  const grande = Buffer.alloc(30 * 1024 * 1024, 0x20); PNG.copy(grande);
  const ruins = [];
  for (const r of alvo) {
    const url = r.path.replace(/:protocol\??/g, 'SOL-770077').replace(/:kind\??/g, 'cliente').replace(/:channel\??/g, 'geral').replace(/:(\w+)\??/g, String(VID));
    const x = await enviar(url, r.method, r.campo, 'grande210.png', 'image/png', grande, adm);
    if (typeof x.status !== 'number') continue; // o servidor cortou a conexão no meio do envio: recusado
    if (x.status === 500 || (x.status >= 200 && x.status < 300 && !MIDIA.test(r.path))) ruins.push(`${r.method} ${url} com 30 MB → ${x.status} ${x.text.slice(0, 100)}`);
  }
  // mídia de conversa (vídeo): o limite é 60 MB — 61 MB é recusado
  const enorme = Buffer.alloc(61 * 1024 * 1024, 0x20); PNG.copy(enorme);
  for (const r of alvo.filter((a) => MIDIA.test(a.path))) {
    const url = r.path.replace(/:channel\??/g, 'geral').replace(/:(\w+)\??/g, String(VID));
    const x = await enviar(url, r.method, r.campo, 'enorme210.png', 'image/png', enorme, adm);
    if (typeof x.status === 'number' && (x.status === 500 || (x.status >= 200 && x.status < 300))) ruins.push(`${r.method} ${url} com 61 MB → ${x.status} ${x.text.slice(0, 100)}`);
  }
  assert.deepEqual(ruins, [], `Arquivo de 30 MB aceito ou com erro 500:\n${ruins.join('\n')}`);
  console.log(`210-e: ${alvo.length} rotas de envio; arquivo legítimo aceito em ${cont.legitimoAceito}; arquivos com script: ${cont.recusou} recusas, ${cont.aceitou} aceites (nenhum volta como página); ${ids.size - 1} registro(s) e ${guardados.length} arquivo(s) com script guardados`);
  if (process.env.ZAPDESK_210_DETALHE === '1') console.log(aceitos.join('\n'));
});

test('5) telas: nenhum campo com nome de texto colocado cru no HTML', () => {
  // conferidos um a um na frente 210: todos são NÚMEROS ou códigos fixos que o servidor calcula (contagens, número da
  // fatura/medição, tipo). Campo novo aqui: use esc(...) na tela — ou, se for mesmo número, inclua na lista.
  const CONFERIDOS = new Set(['app.js o.rh.documentos_vencendo', 'app.js o.empresas.documentos_vencidos', 'app.js o.frota.documentos', 'app.js d.chat_messages', 'app.js v.created_by_type', 'carteira-196.js u.clientes',
    'compliance.js i?.subjects_notified_date', 'contabilidade.js e.reversed_by_entry', 'crm360.js c.messages', 'crm360.js e.ref.email', 'faturamento-completo.js d.measurement_number', 'faturamento-completo.js p.number',
    'faturamento.js x.number', 'faturamento.js r.number', 'faturamento.js r.invoice_number', 'fiscal.js it.number', 'fleet-master.js m.number', 'fleet-master.js c.master_number', 'fleet-master.js x.number', 'fleet-master.js x.master_number',
    'fleet-master.js x.doc_number', 'fleet-master.js x.master.number', 'flow-editor.js m.who', 'frente174.js s.substitui.original_number', 'frente174.js s.substituida_por.new_number', 'frente174.js r.clientes', 'frente174.js t.clientes',
    'frota-gestao.js dup.docs', 'ged.js x.docs', 'ged.js gx.meta.max_file_mb', 'licenciamento.js p?.max_users', 'locavia-187.js v.clientes', 'locavia-187.js m.suppliers', 'locavia-187.js x.number', 'marketing.js o.subject_type',
    'marketing.js x.subject_type', 'migracao-locavia.js r.abertos_clientes', 'migracao-locavia.js c.abertos_titulos', 'migracao-locavia.js c.abertos_clientes', 'migracao-locavia.js c.abertos_listados', 'migracao-locavia.js x.titulos', 'migracao-locavia.js c.a_pagar_aberto.titulos', 'migracao-locavia.js s.arquivos', 'migracao.js r.arquivo_linhas',
    'migracao.js r.arquivo_validas', 'migracao.js t.clientes', 'precificacao.js a.occupancy.future_detail.capacity', 'rent.js a.over_by', 'rent.js r.capacity_table', 'rent.js r.capacity', 'rh.js p.entitled', 'rh.js r.dias_com_marcacao', 'tarefas.js t.comments']);
  const novos = []; let lidos = 0; let total = 0;
  for (const [rel, src] of Object.entries(fontes('public'))) {
    if (rel.split('/').length > 2) continue; // só as telas (public/*.js)
    lidos++;
    for (const s of suspeitos(src)) { total++; const k = `${path.basename(rel)} ${s.expr}`; if (NOME_DE_TEXTO.test(s.expr) && !CONFERIDOS.has(k)) novos.push(`${rel}:${s.linha} \${${s.expr}} depois de "${s.antes}"`); }
  }
  assert.ok(lidos > 80, `arquivos de tela lidos: ${lidos}`);
  assert.deepEqual(novos, [], `Campo de texto colocado no HTML sem esc():\n${novos.join('\n')}`);
  // as telas das frentes 195–208 (arquivos novos): nenhum campo cru além de contagem
  for (const f of ['carteira-196.js', 'formato-201.js', 'frente-203.js']) {
    const src = fs.readFileSync(path.join(RAIZ, 'public', f), 'utf8');
    const crus = suspeitos(src).filter((s) => !/\.clientes$/.test(s.expr)).map((s) => `${f}:${s.linha} ${s.expr}`);
    assert.deepEqual(crus, [], `Campo cru em tela nova:\n${crus.join('\n')}`);
  }
  // nada de eval / new Function / document.write nas telas
  const proibidos = [];
  for (const [rel, src] of Object.entries(fontes('public'))) for (const [i, l] of src.split('\n').entries()) if (/(^|[^\w.])(eval|new Function)\s*\(|document\.write(ln)?\s*\(/.test(l.replace(/\/\/.*$/, ''))) proibidos.push(`${rel}:${i + 1}`);
  assert.deepEqual(proibidos, [], `eval/new Function/document.write em tela:\n${proibidos.join('\n')}`);
});

test('6) SQL: nenhum valor do pedido colocado direto no texto do SQL', () => {
  const achados = []; let arquivos = 0;
  for (const [rel, src] of Object.entries(fontes('src'))) { arquivos++; for (const s of sqlComPedido(src)) achados.push(`${rel}:${s.linha} \${${s.expr}}`); }
  assert.ok(arquivos > 200, `arquivos lidos: ${arquivos}`);
  assert.deepEqual(achados, [], `Valor do pedido dentro do texto do SQL (use "?" e passe o valor à parte):\n${achados.join('\n')}`);
  // SQL montado com "+": texto de SQL somado a variável do pedido
  const soma = [];
  for (const [rel, src] of Object.entries(fontes('src'))) for (const [i, l] of src.split('\n').entries()) {
    if (/(prepare|exec)\(\s*(['"])(?:(?!\2).)*\b(SELECT|INSERT|UPDATE|DELETE|WHERE)\b(?:(?!\2).)*\2\s*\+\s*(req\.|b\.|body|query|params|String\()/.test(l)) soma.push(`${rel}:${i + 1}`);
  }
  assert.deepEqual(soma, [], `SQL somado a valor do pedido:\n${soma.join('\n')}`);
});
