// Apoio de test/154-auditoria-multiempresa.test.js (não é teste: não termina em .test.js).
// Sobe o servidor real (src/server.js) NESTE processo, num DATA_DIR temporário e sem rede, anotando cada rota GET
// registrada (Router.prototype.route/use). Depois semeia uma linha-marcador em TODA tabela:
//   - tabelas com company_id: marcador M1 na empresa 1;
//   - tabelas sem company_id (antigas, da empresa principal): marcador G1.
// e chama cada rota GET (parâmetros trocados por 777777, o id das linhas semeadas) como administrador da empresa 1 (A),
// de uma empresa do grupo (B, id 2) e da empresa de um licenciado (C, id 3). Grava o resultado em JSON (argv[2]).
// Uso: node test/154-varredura-rotas.mjs <saida.json> <porta>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const [, , OUT, PORT] = process.argv;
const require = createRequire(path.resolve('package.json'));
const Router = require('router');
const rotas = []; const montagens = new Map();
const origRoute = Router.prototype.route;
Router.prototype.route = function route(p) {
  const r = origRoute.call(this, p); const dono = this; const og = r.get;
  r.get = function get(...a) { rotas.push({ dono, p }); return og.apply(this, a); };
  return r;
};
const origUse = Router.prototype.use;
Router.prototype.use = function use(...args) {
  let p = '/'; let fns = args;
  if (typeof args[0] === 'string' || Array.isArray(args[0])) { p = args[0]; fns = args.slice(1); }
  for (const f of fns.flat()) {
    if (typeof f === 'function' && Array.isArray(f.stack)) { if (!montagens.has(f)) montagens.set(f, []); for (const pp of [].concat(p)) montagens.get(f).push({ pai: this, p: pp }); }
  }
  return origUse.apply(this, args);
};
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-154-varredura-'));
Object.assign(process.env, { DATA_DIR: dataDir, PORT: String(PORT), DOCS_ENCRYPTION_KEY: '', ZAPDESK_2FA_EMERGENCIA_OFF: '1' });
for (const k of ['ANTHROPIC_API_KEY', 'DROPBOX_TOKEN', 'DROPBOX_REFRESH_TOKEN', 'SMTP_HOST', 'WA_TOKEN', 'ZAPDESK_MCP_READ_TOKEN', 'ZAPDESK_MCP_ACTION_TOKEN']) delete process.env[k];
const silencio = console.log; console.log = () => {}; console.error = () => {}; console.warn = () => {};
await import(path.resolve('src/server.js'));
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 150; i++) { try { if ((await fetch(`${base}/api/me`)).status === 401) break; } catch { /* subindo */ } await new Promise((r) => setTimeout(r, 200)); }

const prefixos = (router, vistos = new Set()) => {
  if (vistos.has(router)) return []; vistos.add(router);
  const ms = montagens.get(router); if (!ms) return [''];
  const out = [];
  for (const m of ms) for (const pre of prefixos(m.pai, new Set(vistos))) out.push(pre + (m.p === '/' ? '' : m.p));
  return out;
};
const todas = new Set();
for (const r of rotas) if (typeof r.p === 'string') for (const pre of prefixos(r.dono)) todas.add((pre + r.p).replace(/\/+/g, '/'));
const rotasApi = [...todas].filter((p) => p.startsWith('/api/')).sort();

const Database = require('better-sqlite3'); const bcrypt = require('bcryptjs');
const d = new Database(path.join(dataDir, 'zapdesk.db'));
const M1 = 'VAZAMENTO154EMPRESA'; const G1 = 'VAZAMENTO154GLOBAL';
const agora = Math.floor(Date.now() / 1000);
d.prepare("INSERT OR IGNORE INTO companies (id, name, slug, active, created_at) VALUES (2, 'Empresa do grupo', 'grupo-154', 1, ?)").run(agora);
d.prepare("INSERT OR IGNORE INTO companies (id, name, slug, active, created_at) VALUES (3, 'Empresa licenciada', 'licenciada-154', 1, ?)").run(agora);
d.prepare("INSERT INTO company_settings (company_id, key, value) VALUES (3, 'licenciamento.licenciado_id', '1')").run();
const senha = bcrypt.hashSync('senha-boa-154', 8);
for (const [u, c] of [['adm_a_154', 1], ['adm_b_154', 2], ['adm_c_154', 3]]) d.prepare("INSERT INTO users (name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'admin', ?, '[]')").run(u, u, senha, c);
const tabelas = d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").pluck().all();
const semeadas = { empresa: 0, global: 0 }; const falhas = [];
d.pragma('foreign_keys = OFF');
for (const t of tabelas) {
  if (['users', 'companies', 'sessions', 'migrations', 'schema_migrations', 'company_settings', 'user_companies'].includes(t)) continue;
  const cols = d.prepare(`PRAGMA table_info("${t}")`).all();
  const daEmpresa = cols.some((c) => c.name === 'company_id');
  const MARK = daEmpresa ? M1 : G1;
  const vals = {};
  for (const c of cols) {
    const ty = String(c.type || '').toUpperCase(); const n = c.name;
    if (n === 'company_id') vals[n] = 1;
    else if (c.pk) vals[n] = ty.includes('INT') ? 777777 : `${MARK}-${n}`;
    else if (/^(active|ativo|enabled|visible)$/.test(n)) vals[n] = 1;
    else if (/deleted_at|archived|arquivad|excluid|removed/.test(n)) vals[n] = null;
    else if (ty.includes('INT') || ty.includes('REAL') || ty.includes('NUM')) vals[n] = n.endsWith('_at') || /data|date|ts$/.test(n) ? agora : (n.endsWith('_id') ? 777777 : 1);
    else if (/(^|_)(date|data|dia|vencimento|inicio|fim|competencia)/.test(n) || n.endsWith('_on')) vals[n] = new Date().toISOString().slice(0, 10);
    else if (/status|state|situacao|tipo|kind|type/.test(n) && c.dflt_value) vals[n] = c.dflt_value.replace(/^'|'$/g, '');
    else vals[n] = MARK;
  }
  const tenta = (ks) => d.prepare(`INSERT INTO "${t}" (${ks.map((k) => `"${k}"`).join(',')}) VALUES (${ks.map(() => '?').join(',')})`).run(...ks.map((k) => vals[k]));
  const ks = Object.keys(vals);
  try { tenta(ks); semeadas[daEmpresa ? 'empresa' : 'global'] += 1; } catch {
    try { tenta(ks.filter((k) => !(cols.find((c) => c.name === k).dflt_value != null && vals[k] === MARK))); semeadas[daEmpresa ? 'empresa' : 'global'] += 1; } catch (e2) { falhas.push(`${t}: ${e2.message}`); }
  }
}
d.close();

async function entrar(u) {
  const post = (b) => fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(b) });
  let r = await post({ username: u, password: 'senha-boa-154' });
  if ((await r.clone().json()).need_2fa_setup) r = await post({ username: u, password: 'senha-boa-154', adiar: true });
  return (r.headers.getSetCookie() || []).map((c) => c.split(';')[0]).join('; ');
}
const ck = { A: await entrar('adm_a_154'), B: await entrar('adm_b_154'), C: await entrar('adm_c_154') };
const PULA = /logout|\/stream|\/sse|tempo-real|pncp/; // pncp: consulta o portal federal (rede)
const res = [];
for (const p of rotasApi) {
  if (PULA.test(p)) continue;
  const url = p.replace(/:[A-Za-z_]+\??/g, '777777').replace(/\*.*$/, '');
  const um = async (cookie) => {
    const ac = new AbortController(); const to = setTimeout(() => ac.abort(), 30000); // 211 (P-189b): era 8 s por rota — apertado num servidor lento; rota normal responde em milissegundos
    try { const r = await fetch(base + url, { headers: { cookie }, signal: ac.signal }); const b = Buffer.from(await r.arrayBuffer()); return { s: r.status, m1: b.includes(M1), g1: b.includes(G1) }; } catch (e) { return { s: `ERRO ${e.name}` }; } finally { clearTimeout(to); }
  };
  res.push({ p, url, A: await um(ck.A), B: await um(ck.B), C: await um(ck.C) });
}
fs.writeFileSync(OUT, JSON.stringify({ total_rotas: rotasApi.length, semeadas, falhas, res }));
console.log = silencio;
process.exit(0);
