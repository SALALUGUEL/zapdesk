// Frente 210 — INVENTÁRIO DE ROTAS (auditoria defensiva de acesso). Fora do `npm test` e da imagem.
//
// Sobe o servidor de verdade (src/server.js) NESTE processo, num banco temporário e sem rede, percorre o roteador do
// Express em tempo de execução (método, caminho, middlewares) e mede, rota a rota:
//   - sem login           → 401 esperado (o que não for 401 é rota pública: confira a justificativa no teste 210-a);
//   - atendente padrão    → 403 = exige permissão que o atendente não tem;
//   - administrador       → quais permissões de src/core/permissions.js o código conferiu durante o pedido
//                           (observado em tempo de execução: cada `can()` consulta um conjunto de permissões).
// Uso:  node scripts/auditoria-rotas.mjs [saida.json] [--md docs/AUDITORIA-ACESSO-210-rotas.md]
// Só banco temporário com dados fictícios (apagado no fim); nenhuma chamada externa (a rede fica bloqueada).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';
import { inventariar, preencher, pedir, semearEmpresa, semRede } from '../test/210-apoio.js';

const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--')) || '';
const MD = args.includes('--md') ? args[args.indexOf('--md') + 1] : '';
const require = createRequire(path.resolve('package.json'));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-210-inventario-'));
const PORT = await new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
Object.assign(process.env, { DATA_DIR: dataDir, PORT: String(PORT), DOCS_ENCRYPTION_KEY: '', ZAPDESK_2FA_EMERGENCIA_OFF: '1' });
for (const k of ['ANTHROPIC_API_KEY', 'DROPBOX_TOKEN', 'DROPBOX_REFRESH_TOKEN', 'SMTP_HOST', 'WA_TOKEN', 'ZAPDESK_MCP_READ_TOKEN', 'ZAPDESK_MCP_ACTION_TOKEN']) delete process.env[k];
semRede();
// rede bloqueada: só o próprio servidor local responde
const fetchReal = globalThis.fetch;
globalThis.fetch = (u, o) => { const h = new URL(typeof u === 'string' ? u : u.url).hostname; return ['127.0.0.1', 'localhost'].includes(h) ? fetchReal(u, o) : Promise.reject(new Error('rede bloqueada na auditoria')); };

let app = null;
const criar = http.createServer;
http.createServer = function createServer(...a) { if (typeof a[0] === 'function' && a[0].router) app = a[0]; return criar.apply(this, a); };
const log = console.log; console.log = () => {}; console.error = () => {}; console.warn = () => {};
process.on('unhandledRejection', () => {}); process.on('uncaughtException', () => {});
await import(path.resolve('src/server.js'));
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 300; i++) { try { if ((await fetchReal(`${base}/api/me`)).status === 401) break; } catch { /* subindo */ } await new Promise((r) => setTimeout(r, 200)); }
if (!app) throw new Error('não achei o app do Express');
const rotas = inventariar(app);

// permissões conferidas durante cada pedido (um pedido por vez)
const { PERMISSIONS } = await import(path.resolve('src/core/permissions.js'));
let vistas = null;
const has = Set.prototype.has;
Set.prototype.has = function hasVigiado(v) { if (vistas && typeof v === 'string' && PERMISSIONS[v]) vistas.add(v); return has.call(this, v); };

const Database = require('better-sqlite3'); const bcrypt = require('bcryptjs');
const d = new Database(path.join(dataDir, 'zapdesk.db'));
const senha = bcrypt.hashSync('senha-boa-210', 8);
semearEmpresa(d, 1, 'INV210');
for (const [u, role] of [['agente_210', 'agent'], ['adm_210', 'admin']]) d.prepare("INSERT INTO users (name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, ?, 1, '[]')").run(u, u, senha, role);
d.close();
const login = async (u) => {
  const r = await fetchReal(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 Chrome/120.0' }, body: JSON.stringify({ username: u, password: 'senha-boa-210' }) });
  return (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
};
let ckAgente = await login('agente_210'); let ckAdm = await login('adm_210');
const NAO_TOCAR = /^\/api\/(logout|login|accounts\/(add|switch|remove)|empresa-ativa$|users|me\/password|seguranca\/sessoes|backup|system\/(restart|update))/;

const linhas = [];
for (const r of rotas) {
  const url = preencher(r.path);
  const semLogin = (await pedir(base, r.method, url)).status;
  let agente = (await pedir(base, r.method, url, { cookie: ckAgente })).status;
  if (agente === 401 && semLogin === 401) { ckAgente = await login('agente_210'); agente = (await pedir(base, r.method, url, { cookie: ckAgente })).status; }
  linhas.push({ method: r.method, path: r.path, mws: r.mws, semLogin, agente, admin: null, perms: [], fonte: r.fonte });
}
// administrador por último (pode alterar os registros semeados): leituras primeiro
for (const l of [...linhas.filter((x) => x.method === 'GET'), ...linhas.filter((x) => x.method !== 'GET')]) {
  if (NAO_TOCAR.test(l.path) && l.method !== 'GET') continue;
  vistas = new Set();
  let res = await pedir(base, l.method, preencher(l.path), { cookie: ckAdm });
  if (res.status === 401 && l.semLogin === 401) { ckAdm = await login('adm_210'); vistas = new Set(); res = await pedir(base, l.method, preencher(l.path), { cookie: ckAdm }); }
  l.admin = res.status; l.perms = [...vistas].sort(); vistas = null;
}
// permissões citadas no texto da função da rota (complemento: rotas que pararam em 404/400 antes de conferir)
for (const l of linhas) {
  const cit = [...l.fonte.matchAll(/'([a-z_0-9]+(?:\.[a-z_0-9]+)+)'/g)].map((m) => m[1]).filter((p) => PERMISSIONS[p]);
  l.perms = [...new Set([...l.perms, ...cit])].sort(); delete l.fonte;
  l.classe = l.semLogin !== 401 ? 'publica' : (l.agente === 403 || l.mws.includes('admin')) ? 'permissao' : 'login';
}
console.log = log;
const resumo = { total: linhas.length, publica: 0, permissao: 0, login: 0 };
for (const l of linhas) resumo[l.classe]++;
if (OUT) fs.writeFileSync(OUT, JSON.stringify({ gerado_em: new Date().toISOString(), resumo, rotas: linhas }, null, 1));
if (MD) {
  const md = ['# Inventário de rotas — auditoria de acesso (frente 210)', '',
    'Gerado por `node scripts/auditoria-rotas.mjs --md <arquivo>` (servidor real, banco temporário, sem rede). Não edite à mão.', '',
    `Total: **${resumo.total}** rotas — públicas (sem login): ${resumo.publica}; exigem permissão que o atendente padrão não tem: ${resumo.permissao}; só login (atendente padrão alcança): ${resumo.login}.`, '',
    'Colunas: resposta sem login · resposta ao atendente padrão · resposta ao administrador · middlewares da rota · permissões conferidas (observadas em tempo de execução ou citadas na função da rota).', '',
    '| Método | Caminho | Classe | Sem login | Atendente | Admin | Middlewares | Permissões |', '|---|---|---|---|---|---|---|---|',
    ...linhas.map((l) => `| ${l.method} | \`${l.path}\` | ${l.classe} | ${l.semLogin} | ${l.agente} | ${l.admin ?? '—'} | ${l.mws.join(', ') || '—'} | ${l.perms.join(', ') || '—'} |`)];
  fs.writeFileSync(MD, `${md.join('\n')}\n`);
}
log(JSON.stringify(resumo));
try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ok */ }
process.exit(0);
