// 138 (SAL Security, rodada 4): varredura AUTOMÁTICA de todas as rotas do servidor de verdade.
// A lista de rotas sai do próprio app Express (src/core/rotas.js; o servidor grava a lista quando recebe
// ZAPDESK_ROTAS_ARQUIVO). Para cada rota:
//   1) sem login → 401 (exceto as rotas públicas revisadas em PUBLICAS). Rota nova sem `auth` FAZ ESTE TESTE FALHAR;
//   2) atendente sem permissões extras → as áreas sensíveis (financeiro, RH, contabilidade, fiscal, jurídico, segurança…)
//      recusam (exceto as rotas "minhas/meu" revisadas em AGENTE_PODE);
//   3) administrador de OUTRA empresa → nenhuma resposta contém dado da empresa 1 e nenhum registro da empresa 1 muda;
//   4) funcionário restrito às suas unidades → nada da outra unidade aparece (escopo de src/core/escopo.js);
//   5) o Lion nunca tem permissão humana (HUMAN_ONLY) e só age pelos caminhos revisados.
// Também: cabeçalhos (CSP, nosniff, quadro), cookie da sessão, limite de tentativas de login, arquivo .html da conversa
// sempre baixado (nunca aberto na página), configurações da instalação só na empresa principal e registro de acesso a
// dados pessoais (LGPD). Sem rede: WhatsApp, IA, e-mail e gateway ficam sem credencial.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { subir } from './e2e-servidor.js';

const ROTAS = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-rotas138-')), 'rotas.json');
const EMP1 = 'SEG1EMP';   // marca dos registros da empresa 1
const FORA = 'FORAUNID';  // marca dos registros da unidade B (fora do escopo do restrito)
const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36' };

// Rotas que respondem sem login, revisadas uma a uma (cada uma tem a própria conferência: token, chave, assinatura).
const PUBLICAS = new Set([
  'POST /api/login', 'POST /api/logout',
  'POST /api/payments/webhook/:provider',                                   // assinatura do gateway
  'POST /api/public/contracts/:token/accept', 'POST /api/public/aditivos/:token/accept', // token do link do contrato
  'GET /api/faturamento/publica/:token',                                    // token do link da fatura
  'GET /portal/api/types', 'POST /portal/api/requests', 'POST /portal/api/track', 'POST /portal/api/reply', 'GET /portal/api/file/:id', // protocolo + chave
  'POST /portal/api/login/start', 'POST /portal/api/login/code', 'POST /portal/api/login/verify', 'POST /portal/api/login/password', 'POST /portal/api/logout',
  'POST /portal/api/access/start', 'POST /portal/api/access/verify', 'POST /portal/api/signup/start', 'POST /portal/api/signup/verify',
]);

// Áreas sensíveis: o atendente comum (só as permissões padrão) não pode receber 2xx aqui.
const SENSIVEIS = ['/api/financeiro', '/api/financas', '/api/caixa', '/api/cobranca', '/api/faturamento', '/api/pagamentos', '/api/contabil', '/api/fiscal',
  '/api/rh', '/api/juridico', '/api/seguranca', '/api/compliance', '/api/integracoes', '/api/licenciamento', '/api/migracao', '/api/webhooks-saida',
  '/api/diretoria', '/api/orcamento', '/api/precificacao', '/api/patrimonio', '/api/sinistros', '/api/manutencao', '/api/compras', '/api/backup',
  '/api/settings', '/api/supervisor', '/api/canal-oficial', '/api/mcp', '/api/empresa-ativa/acessos', '/api/alcadas/regras', '/api/ged', '/api/email/contas'];
// Exceções revisadas: rotas do próprio usuário ("minhas"), metadados sem dado de terceiros e resumos zerados por permissão.
const AGENTE_PODE = new Set([
  'GET /api/financas/despesas/meta', 'GET /api/financas/despesas/resumo', 'GET /api/financas/despesas', 'GET /api/financas/cartoes', // só as próprias despesas e cartões
  'GET /api/rh/eu', 'GET /api/rh/gestao/resumo', 'GET /api/rh/avaliacoes/minhas', 'GET /api/rh/escalas/minha',
  'GET /api/compliance/2fa', 'GET /api/seguranca/minhas-sessoes', 'GET /api/licenciamento/meu-plano', 'GET /api/compras/suprimentos/meta',
  'GET /api/ged/vencimentos', 'GET /api/ged/fontes', // cada fonte confere a permissão do próprio módulo (lista vazia para o atendente)
]);

let S, base, rotas = [];
let ckAgente, ckAdmin2, ckRestrito;
const ids = {};

const fill = (p, idv = '1') => p.replace(/:(\w+)\??/g, (m, n) => (/id$/i.test(n) ? idv : 'x')).replace(/\*\w*/g, 'x').replace(/[{}]/g, '');
async function hit(method, url, cookie, body = {}) {
  const m = method === 'ALL' ? 'GET' : method;
  try {
    const res = await fetch(base + url, { method: m, headers: { 'content-type': 'application/json', ...UA, ...(cookie ? { cookie } : {}) }, body: ['GET', 'HEAD'].includes(m) ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    return { status: res.status, text: await res.text(), headers: res.headers };
  } catch (err) { return { status: `ERRO ${err.name}`, text: '' }; }
}
const NAO_TOCAR = /^\/api\/(logout|login|accounts\/(add|switch|remove)|empresa-ativa$)/; // mexem na sessão do próprio teste

/** Insere uma linha "qualquer" na tabela (valores marcados), preenchendo as colunas obrigatórias. */
function semear(d, t, fixos, marca) {
  const cols = d.prepare(`PRAGMA table_info("${t}")`).all();
  const v = {};
  for (const c of cols) {
    if (c.pk) continue;
    if (c.name in fixos) { v[c.name] = fixos[c.name]; continue; }
    const ty = (c.type || '').toUpperCase();
    v[c.name] = /INT|REAL|NUM|DEC/.test(ty) ? 1 : /_json$|^data$|^payload$/.test(c.name) ? '{}' : `${marca}-${t}`;
  }
  const ins = (o) => d.prepare(`INSERT INTO "${t}" (${Object.keys(o).map((k) => `"${k}"`).join(',')}) VALUES (${Object.keys(o).map(() => '?').join(',')})`).run(...Object.values(o)).lastInsertRowid;
  try { return ins(v); } catch {
    const v2 = {};
    for (const c of cols) if (!c.pk && (c.notnull || c.name in fixos || /name|title|description|plate|notes/.test(c.name))) v2[c.name] = v[c.name];
    try { return ins(v2); } catch { return null; }
  }
}

before(async () => {
  process.env.ZAPDESK_ROTAS_ARQUIVO = ROTAS;
  // 214 (P-210g): sobe pelo servidor SEM REDE da frente 210 — a varredura chama todas as rotas, inclusive a busca no
  // portal de compras do governo (PNCP); com isto nenhuma conexão sai da máquina do teste, haja rede ou não.
  S = await subir('rotas138', { script: 'test/210-servidor-sem-rede.js' });
  base = S.base;
  rotas = JSON.parse(fs.readFileSync(ROTAS, 'utf8'));
  S.empresa(2, 'Outra empresa');
  S.user('agente138', { company: 1 });
  S.user('admin2', { company: 2, role: 'admin' });
  const todas = [...fs.readFileSync('src/core/permissions.js', 'utf8').matchAll(/^ {2}'([a-z_.]+)': '/gm)].map((m) => m[1]);
  ids.restrito = S.user('restrito138', { company: 1, perms: todas });
  const d = S.dbx();
  try {
    const t = Math.floor(Date.now() / 1000);
    ids.ua = d.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, 'Unidade A', 'UA', 1, ?, ?)").run(t, t).lastInsertRowid;
    ids.ub = d.prepare(`INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, 'Unidade B', 'UB', 1, ?, ?)`).run(t, t).lastInsertRowid;
    d.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)').run(ids.restrito, ids.ua);
    d.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, ?)').run(ids.restrito, t);
    ids.vb = d.prepare(`INSERT INTO fleet_vehicles (company_id, plate, brand, model, unit_id, created_at, updated_at) VALUES (1, 'FRA1B23', '${FORA}', '${FORA}', ?, ?, ?)`).run(ids.ub, t, t).lastInsertRowid;
    const tabelas = d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all();
    const pula = new Set(['units', 'user_units', 'user_unit_scope', 'fleet_vehicles', 'users', 'companies', 'sessions', 'user_companies', 'company_settings', 'schema_migrations']);
    // 1º: registros da unidade B (tabelas com unidade ou carro) — ficam com id 1 na maioria das tabelas
    for (const tb of tabelas) {
      if (pula.has(tb)) continue;
      const cols = d.prepare(`PRAGMA table_info("${tb}")`).all().map((c) => c.name);
      if (!cols.includes('company_id') || !(cols.includes('unit_id') || cols.includes('vehicle_id'))) continue;
      const fixos = { company_id: 1 };
      if (cols.includes('unit_id')) fixos.unit_id = ids.ub;
      if (cols.includes('vehicle_id')) fixos.vehicle_id = ids.vb;
      if (cols.includes('pickup_unit_id')) fixos.pickup_unit_id = ids.ub;
      const id = semear(d, tb, fixos, FORA);
      if (id) ids[tb] = Number(id);
    }
    // 2º: um registro marcado da empresa 1 em toda tabela com company_id que ainda está vazia
    for (const tb of tabelas) {
      if (pula.has(tb) || ids[tb]) continue;
      const cols = d.prepare(`PRAGMA table_info("${tb}")`).all().map((c) => c.name);
      if (!cols.includes('company_id')) continue;
      // conta de e-mail desligada: a sincronização automática (IMAP) não mexe nela durante a conferência do teste 3
      const id = semear(d, tb, tb === 'email_accounts' ? { company_id: 1, active: 0 } : { company_id: 1 }, EMP1);
      if (id) ids[tb] = Number(id);
    }
    // uma conversa do WhatsApp (empresa principal) com arquivo .html recebido de fora
    d.prepare(`INSERT INTO chats (id, phone, name, status, last_message, last_at) VALUES ('5565999990138@s.whatsapp.net', '5565999990138', '${EMP1} conversa', 'fila', 'oi', ?)`).run(t);
  } finally { d.close(); }
  fs.mkdirSync(path.join(S.dataDir, 'media'), { recursive: true });
  fs.writeFileSync(path.join(S.dataDir, 'media', 'MSG138.html'), '<script>fetch("/api/me")</script>');
  S.user('adm138', { company: 1, role: 'admin' }); // depois da semeadura (as linhas semeadas usam user_id = 1)
  ckAgente = await S.login('agente138');
  ckAdmin2 = await S.login('admin2');
  ckRestrito = await S.login('restrito138');
});
after(() => S?.stop());

test('a lista de rotas sai do app (enumeração automática) e cobre todos os módulos', () => {
  const api = rotas.filter((r) => r.path.startsWith('/api/'));
  assert.ok(api.length > 1000, `esperava mais de 1000 rotas /api, veio ${api.length}`);
  for (const p of ['/api/frota/veiculos', '/api/lion/reservations', '/api/financeiro/lancamentos', '/api/rh/colaboradores', '/api/seguranca/auditoria', '/api/crm/customers/:id'])
    assert.ok(api.some((r) => r.path === p), `rota ${p} deveria estar na lista`);
});

test('1) sem login: TODA rota /api (e da área logada do portal) responde 401 — exceto as públicas revisadas', async () => {
  const falhas = [];
  for (const r of rotas) {
    if (!(r.path.startsWith('/api/') || r.path.startsWith('/portal/api/'))) continue;
    if (PUBLICAS.has(`${r.method} ${r.path}`)) continue;
    const res = await hit(r.method, fill(r.path), null);
    if (res.status !== 401) falhas.push(`${r.method} ${r.path} → ${res.status}`);
  }
  assert.deepEqual(falhas, [], `Rota sem proteção (falta o auth). Proteja a rota ou, se ela é pública de propósito, revise e inclua em PUBLICAS:\n${falhas.join('\n')}`);
});

test('2) atendente só com as permissões padrão: áreas sensíveis recusam (403/404/400), sem erro 500', async () => {
  const falhas = []; const erros = [];
  for (const r of rotas) {
    if (!r.path.startsWith('/api/') || NAO_TOCAR.test(r.path) || PUBLICAS.has(`${r.method} ${r.path}`)) continue;
    const sens = SENSIVEIS.some((p) => r.path === p || r.path.startsWith(`${p}/`));
    if (!sens) continue;
    const res = await hit(r.method, fill(r.path, '999999'), ckAgente);
    if (res.status === 401) { ckAgente = await S.login('agente138'); continue; }
    if (typeof res.status === 'number' && res.status >= 500) erros.push(`${r.method} ${r.path} → ${res.status}`);
    if (typeof res.status === 'number' && res.status < 300 && !AGENTE_PODE.has(`${r.method} ${r.path}`)) falhas.push(`${r.method} ${r.path} → ${res.status} ${res.text.slice(0, 100)}`);
  }
  assert.deepEqual(falhas, [], `Área sensível respondeu 2xx ao atendente sem permissão:\n${falhas.join('\n')}`);
  assert.deepEqual(erros, [], `Erro 500 para o atendente:\n${erros.join('\n')}`);
});

/** Assinatura de todas as linhas da empresa 1 (para provar que a outra empresa não mudou nada). */
function assinaturaEmpresa1() {
  const d = S.dbx();
  try {
    const out = {};
    const ignora = new Set(['audit_log', 'login_events', 'integration_logs', 'sessions', 'session_info']);
    for (const tb of d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all()) {
      if (ignora.has(tb)) continue;
      const cols = d.prepare(`PRAGMA table_info("${tb}")`).all().map((c) => c.name);
      if (!cols.includes('company_id')) continue;
      const rows = d.prepare(`SELECT * FROM "${tb}" WHERE company_id = 1 ORDER BY rowid`).all();
      out[tb] = crypto.createHash('sha1').update(JSON.stringify(rows)).digest('hex');
    }
    return out;
  } finally { d.close(); }
}

test('3) administrador de OUTRA empresa: nenhuma rota devolve dado da empresa 1 e nada da empresa 1 muda', async () => {
  const antes = assinaturaEmpresa1();
  const vazou = [];
  for (const r of rotas) {
    if (!r.path.startsWith('/api/') || NAO_TOCAR.test(r.path)) continue;
    for (const idv of (r.path.includes(':') ? ['1', '2'] : ['-'])) {
      const res = await hit(r.method, fill(r.path, idv), ckAdmin2, { id: 1, company_id: 1, customer_id: 1, vehicle_id: 1, reservation_id: 1 });
      if (res.status === 401) { ckAdmin2 = await S.login('admin2'); continue; }
      if (res.text.includes(EMP1) || res.text.includes(FORA)) vazou.push(`${r.method} ${fill(r.path, idv)} → ${res.status}: ${(res.text.match(new RegExp(`(${EMP1}|${FORA})[-\\w]*`, 'g')) || []).slice(0, 3).join(', ')}`);
    }
  }
  assert.deepEqual(vazou, [], `Dado da empresa 1 apareceu para a empresa 2:\n${vazou.join('\n')}`);
  const depois = assinaturaEmpresa1();
  const mudou = Object.keys(antes).filter((k) => antes[k] !== depois[k]);
  assert.deepEqual(mudou, [], `A empresa 2 alterou registros da empresa 1 nas tabelas: ${mudou.join(', ')}`);
});

test('4) restrito às suas unidades: pedidos, contratos, saídas, OS e compras da outra unidade = 404 e fora das listas', async () => {
  const get = (u) => hit('GET', u, ckRestrito);
  const r = ids.reservation_requests; const k = ids.contracts;
  assert.ok(r && k, 'pedido e contrato da unidade B semeados');
  const lista = JSON.parse((await get('/api/lion/reservations')).text);
  assert.ok(!lista.list.some((x) => x.id === r), 'pedido da unidade B fora da lista do restrito');
  for (const u of [`/api/lion/reservations/${r}`, `/api/contracts/${k}`, `/api/contracts/${k}/series`, `/api/frota/checkout/reserva/${r}`, `/api/frota/checkout/contrato/${k}`,
    `/api/frota/caucao/reserva/${r}`, `/api/frota/caucao/contrato/${k}`, `/api/rent/reservas/${r}/unidade`, `/api/rent/reservas/${r}/trocas`, `/api/contracts/precheck/${r}`]) {
    const res = await get(u);
    assert.equal(res.status, 404, `${u} deveria ser 404 para o restrito (veio ${res.status}: ${res.text.slice(0, 120)})`);
    assert.ok(!res.text.includes(FORA), u);
  }
  if (ids.fleet_work_orders) assert.equal((await get(`/api/compras/os/${ids.fleet_work_orders}/avaliacao`)).status, 404, 'avaliação da OS do carro da unidade B');
  if (ids.purchases) assert.equal((await get(`/api/ligacoes/compras/pedidos/${ids.purchases}`)).status, 404, 'ligações da compra da unidade B');
  // mutação também recusada
  const put = await hit('PUT', `/api/rent/reservas/${r}/unidade`, ckRestrito, { unit_id: ids.ua });
  assert.equal(put.status, 404, 'não troca a unidade de pedido de outra unidade');
  // o administrador (escopo nulo) continua vendo tudo
  const adm = await S.login('adm138');
  assert.equal((await hit('GET', `/api/lion/reservations/${r}`, adm)).status !== 404, true, 'administrador vê o pedido da unidade B');
});

// Revisado na rodada 4 (docs/SEGURANCA.md, "Escopo por unidade — o que fica de fora"): telas que mostram só NOMES de
// unidades, contas, locais ou centros de custo (para escolher) e áreas centrais sem escopo por unidade por natureza
// (auditoria de segurança, contabilidade, orçamento, jurídico e marketing).
const RESTRITO_PODE = [/^\/api\/empresas\/(meta|unidades)$/, /^\/api\/(financas|financas\/despesas|contabil|orcamento|ged|patrimonio)\/meta$/,
  /^\/api\/financas\/regras$/, /^\/api\/compras\/itens\/\d+$/, /^\/api\/seguranca\/auditoria/, /^\/api\/contabil\//, /^\/api\/orcamento\//,
  /^\/api\/juridico\//, /^\/api\/marketing\/(usos|indicacoes|nps-automatico)$/];
test('4b) restrito: varredura de todas as rotas GET — nada da unidade B aparece (fora as telas de nomes e a contabilidade)', async () => {
  const vazou = [];
  for (const r of rotas) {
    if (r.method !== 'GET' || !r.path.startsWith('/api/') || NAO_TOCAR.test(r.path)) continue;
    for (const idv of (r.path.includes(':') ? ['1', String(ids.vb)] : ['-'])) {
      const url = fill(r.path, idv);
      if (RESTRITO_PODE.some((re) => re.test(url.split('?')[0]))) continue;
      const res = await hit('GET', url, ckRestrito);
      if (res.status === 401) { ckRestrito = await S.login('restrito138'); continue; }
      if (res.status < 300 && res.text.includes(FORA)) vazou.push(`${url} → ${(res.text.match(new RegExp(`${FORA}[-\\w]*`, 'g')) || []).slice(0, 3).join(', ')}`);
    }
  }
  assert.deepEqual(vazou, [], `Registro de outra unidade apareceu para o restrito:\n${vazou.join('\n')}`);
});

test('5) Lion: nenhuma permissão humana; só reservas.ver/criar e crm.ver; só age por caminhos revisados', async () => {
  const { can, HUMAN_ONLY, LION_ALLOWED, PERMISSIONS } = await import('../src/core/permissions.js');
  const LION = { type: 'lion' };
  for (const p of HUMAN_ONLY) assert.equal(can(LION, p), false, `Lion não pode ${p}`);
  for (const p of Object.keys(PERMISSIONS)) if (!LION_ALLOWED.includes(p)) assert.equal(can(LION, p), false, `Lion só tem as permissões de LION_ALLOWED (${p})`);
  assert.deepEqual(LION_ALLOWED.filter((p) => HUMAN_ONLY.has(p)), []);
  for (const p of ['reservas.aprovar', 'pagamentos.liberar', 'contratos.emitir', 'financeiro.editar', 'frota.vender', 'locacoes.fechar', 'faturamento.emitir', 'contabil.lancar', 'juridico.gerenciar', 'fiscal.gerenciar'])
    assert.ok(HUMAN_ONLY.has(p), `${p} deveria ser HUMAN_ONLY`);
  // Onde o código age "como Lion": só cotação, pedido de reserva (criar), vínculo com o CRM e auditoria.
  const usos = [];
  const varre = (dir) => { for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) varre(p); else if (f.name.endsWith('.js')) fs.readFileSync(p, 'utf8').split('\n').forEach((l, i) => { if (/\{\s*type:\s*'lion'\s*\}/.test(l)) usos.push({ p, i: i + 1, l }); });
  } };
  varre('src');
  const OK = /resv\.quote\(|resv\.createRequest\(|linkReservation\(|audit\(|actor\.type === 'lion'|const LION|type === 'lion'|can\(actor/;
  const fora = usos.filter((u) => !u.p.endsWith(path.join('core', 'permissions.js')) && !OK.test(u.l));
  assert.deepEqual(fora.map((u) => `${u.p}:${u.i}: ${u.l.trim()}`), [], 'Uso novo do ator Lion: revise se a operação não é humana (HUMAN_ONLY)');
});

test('6) cabeçalhos, cookie da sessão e limite de tentativas de login', async () => {
  const pg = await fetch(`${base}/`, { headers: UA });
  assert.match(pg.headers.get('content-security-policy') || '', /object-src 'none'/);
  assert.match(pg.headers.get('content-security-policy') || '', /frame-ancestors 'self'/);
  assert.equal(pg.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(pg.headers.get('x-frame-options'), 'SAMEORIGIN');
  const https = await fetch(`${base}/healthz`, { headers: { ...UA, 'x-forwarded-proto': 'https' } });
  assert.match(https.headers.get('strict-transport-security') || '', /max-age=\d+/);
  // cookie: HttpOnly, SameSite=Lax e Secure atrás de HTTPS
  const lg = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', ...UA, 'x-forwarded-proto': 'https' }, body: JSON.stringify({ username: 'agente138', password: 'agente138-senha-boa' }) });
  const ck = (lg.headers.getSetCookie?.() || []).find((c) => c.startsWith('zapdesk_session='));
  assert.ok(ck, 'cookie da sessão');
  assert.match(ck, /HttpOnly/); assert.match(ck, /SameSite=Lax/); assert.match(ck, /Secure/);
  // limite: 5 senhas erradas → 6ª tentativa bloqueada (429), mesmo com a senha certa
  S.user('alvo138');
  for (let i = 0; i < 5; i++) assert.equal((await hit('POST', '/api/login', null, { username: 'alvo138', password: 'errada' })).status, 401);
  assert.equal((await hit('POST', '/api/login', null, { username: 'alvo138', password: 'alvo138-senha-boa' })).status, 429);
  // CSRF: pedido que altera dados vindo de outro site é recusado
  const csrf = await fetch(`${base}/api/crm/customers`, { method: 'POST', headers: { 'content-type': 'application/json', ...UA, cookie: ckAgente, origin: 'https://site-malicioso.com' }, body: '{}' });
  assert.equal(csrf.status, 403);
});

test('6b) arquivo .html recebido na conversa é sempre baixado, isolado (sandbox) — não roda script na página', async () => {
  const mk = JSON.parse((await hit('GET', '/api/media-key', await S.login('adm138'))).text);
  const key = mk.key || mk.k || mk.media_key || Object.values(mk)[0];
  const res = await fetch(`${base}/media/MSG138.html?k=${encodeURIComponent(key)}&name=fatura.html`, { headers: UA });
  assert.equal(res.status, 200, 'link válido');
  assert.match(res.headers.get('content-disposition') || '', /^attachment/);
  assert.match(res.headers.get('content-security-policy') || '', /sandbox/);
});

test('7) site, e-mail e Dropbox do portal são da instalação: administrador de outra empresa recebe 403 e nada muda', async () => {
  for (const [m, u, b] of [['PUT', '/api/portal/settings', { enabled: false, mail: { host: 'smtp.invasor.com' } }], ['POST', '/api/portal/dbx/disconnect', {}],
    ['POST', '/api/portal/mail/test', { to: 'x@y.com' }], ['POST', '/api/portal/dbx/start', { app_key: 'abcdefgh1234' }], ['POST', '/api/portal/docs/test', {}]]) {
    const res = await hit(m, u, ckAdmin2, b);
    assert.equal(res.status, 403, `${m} ${u} (veio ${res.status})`);
  }
  const d = S.dbx();
  try { assert.notEqual(d.prepare("SELECT value FROM settings WHERE key = 'smtp_host'").pluck().get(), 'smtp.invasor.com'); } finally { d.close(); }
  const adm = await S.login('adm138');
  assert.equal((await hit('PUT', '/api/portal/settings', adm, { notify_whatsapp: true })).status, 200, 'o administrador da principal continua configurando');
});

test('8) LGPD: abrir a ficha do cliente fica registrado (uma vez a cada 30 min) e aparece no relatório do titular, com cobranças e faturas', async () => {
  const adm = await S.login('adm138');
  const c = JSON.parse((await hit('POST', '/api/crm/customers', adm, { name: 'Titular LGPD 138', phone: '65988880138', doc: '52998224725' })).text);
  assert.ok(c.id, JSON.stringify(c));
  const d = S.dbx();
  const t = Math.floor(Date.now() / 1000);
  try {
    d.prepare("INSERT INTO fin_entries (company_id, audience, doc, name, customer_id, description, amount_cents, due_date, status, created_at, updated_at) VALUES (1, 'cliente', '52998224725', 'Titular LGPD 138', ?, 'Diária extra 138', 12345, '2026-12-01', 'aberto', ?, ?)").run(c.id, t, t);
  } finally { d.close(); }
  const conta = () => { const x = S.dbx(); try { return x.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'lgpd.dados_acessados' AND entity = 'customer' AND entity_id = ?").pluck().get(String(c.id)); } finally { x.close(); } };
  assert.equal(conta(), 0);
  assert.equal((await hit('GET', `/api/crm/customers/${c.id}`, ckAgente)).status, 200);
  assert.equal((await hit('GET', `/api/crm/customers/${c.id}`, ckAgente)).status, 200);
  assert.equal(conta(), 1, 'duas aberturas seguidas = um registro');
  const rep = JSON.parse((await hit('GET', `/api/crm/customers/${c.id}/lgpd-report?format=json`, adm)).text);
  assert.ok(rep.registro_lgpd.some((l) => l.acao === 'lgpd.dados_acessados'), 'acesso no relatório do titular');
  assert.ok(rep.cobrancas.some((x) => x.descricao === 'Diária extra 138' && x.valor_cents === 12345), 'cobranças no relatório do titular');
  assert.ok(Array.isArray(rep.faturas) && Array.isArray(rep.multas));
  // outra empresa não abre a ficha nem o relatório
  assert.equal((await hit('GET', `/api/crm/customers/${c.id}`, ckAdmin2)).status, 404);
  assert.notEqual((await hit('GET', `/api/crm/customers/${c.id}/lgpd-report?format=json`, ckAdmin2)).status, 200);
});
