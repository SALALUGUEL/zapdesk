// Frente 210 — apoio da AUDITORIA DEFENSIVA DE ACESSO (não é teste: não termina em .test.js).
// Usado por test/210-*.test.js e por scripts/auditoria-rotas.mjs (este último fora do `npm test` e da imagem).
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const UA = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36';

/** Pasta temporária do teste (respeita TMPDIR). O chamador apaga no fim com `limpar`. */
export const pastaTemp = (nome) => fs.mkdtempSync(path.join(os.tmpdir(), `zapdesk-210-${nome}-`));
export const limpar = (...pastas) => { for (const p of pastas) { try { if (p) fs.rmSync(p, { recursive: true, force: true }); } catch { /* ok */ } } };

/** Sem rede: qualquer saída que respeite proxy cai numa porta morta local (o servidor filho herda o ambiente). */
export function semRede(env = process.env) {
  for (const k of ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'https_proxy', 'http_proxy', 'all_proxy']) env[k] = 'http://127.0.0.1:9';
  env.NO_PROXY = '127.0.0.1,localhost'; env.no_proxy = '127.0.0.1,localhost';
  return env;
}

/** Troca os parâmetros do caminho: `:id`, `:algoId` → idv; os demais → 'x'. */
export const preencher = (p, idv = '1', outro = 'x') => p.replace(/:(\w+)\??/g, (m, n) => (/id$/i.test(n) ? idv : outro)).replace(/\*\w*/g, outro).replace(/[{}]/g, '');

/** Pedido HTTP cru (corpo já em texto quando `raw`). Nunca lança: erro de rede vira status 'ERRO …'. */
export async function pedir(base, method, url, { cookie, body, raw, headers = {}, timeout = 20000 } = {}) {
  const m = method === 'ALL' ? 'GET' : method;
  const semCorpo = ['GET', 'HEAD'].includes(m);
  try {
    const res = await fetch(base + url, {
      method: m, redirect: 'manual',
      headers: { 'content-type': 'application/json', 'user-agent': UA, ...(cookie ? { cookie } : {}), ...headers },
      body: semCorpo ? undefined : (raw != null ? raw : JSON.stringify(body ?? {})),
      signal: AbortSignal.timeout(timeout),
    });
    const text = await res.text();
    return { status: res.status, text, headers: res.headers };
  } catch (err) { return { status: `ERRO ${err.name}`, text: '', headers: new Headers() }; }
}

/** Insere uma linha "qualquer" na tabela (valores marcados), preenchendo as colunas obrigatórias. Devolve o id ou null.
 *  `refs`: valor posto em toda coluna `*_id` (os registros semeados de uma empresa apontam uns para os outros). */
export function semear(d, t, fixos, marca, refs = null) {
  const cols = d.prepare(`PRAGMA table_info("${t}")`).all();
  // colunas com lista fechada de valores (CHECK (col IN ('a','b'))): usa o primeiro valor aceito
  const sql = d.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").pluck().get(t) || '';
  const fechadas = {};
  for (const m of sql.matchAll(/CHECK\s*\(\s*"?(\w+)"?\s+IN\s*\(([^)]*)\)/gi)) { const p = /'([^']*)'|(-?\d+)/.exec(m[2]); if (p) fechadas[m[1]] = p[1] != null ? p[1] : Number(p[2]); }
  const v = {};
  for (const c of cols) {
    if (!c.pk && !(c.name in fixos) && c.name in fechadas && !(refs != null && /_id$/.test(c.name))) { v[c.name] = fechadas[c.name]; continue; }
    if (c.pk) { if (c.name in fixos) v[c.name] = fixos[c.name]; continue; } // chave automática, salvo quando informada (id fixo; chave = company_id)
    if (refs != null && /_id$/.test(c.name) && !(c.name in fixos)) { v[c.name] = refs; continue; } // vínculos apontam para registros da MESMA empresa
    if (c.name in fixos) { v[c.name] = fixos[c.name]; continue; }
    const ty = (c.type || '').toUpperCase();
    v[c.name] = /INT|REAL|NUM|DEC/.test(ty) ? 1 : /_json$|^data$|^payload$/.test(c.name) ? '{}' : `${marca}-${t}`;
  }
  const ins = (o) => d.prepare(`INSERT INTO "${t}" (${Object.keys(o).map((k) => `"${k}"`).join(',')}) VALUES (${Object.keys(o).map(() => '?').join(',')})`).run(...Object.values(o)).lastInsertRowid;
  try { return Number(ins(v)); } catch {
    const v2 = {};
    for (const c of cols) if ((!c.pk || c.name in v) && (c.notnull || c.name in fixos || /name|title|description|plate|notes/.test(c.name))) v2[c.name] = v[c.name];
    try { return Number(ins(v2)); } catch { return null; }
  }
}

const PULA = new Set(['users', 'companies', 'sessions', 'user_companies', 'company_settings', 'schema_migrations', 'settings', 'session_info', 'user_2fa', 'user_2fa_recovery', 'user_2fa_wa_codes', 'user_unit_scope', 'user_units']);
export const tabelasComEmpresa = (d) => d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all()
  .filter((tb) => !PULA.has(tb) && d.prepare(`PRAGMA table_info("${tb}")`).all().some((c) => c.name === 'company_id'));

/** Uma linha marcada em TODA tabela com company_id, na empresa indicada (com `id`, todas ganham esse mesmo id).
 *  Devolve { tabela: id }. */
export function semearEmpresa(d, companyId, marca, extra = {}, idFixo = null) {
  const ids = {};
  for (const tb of tabelasComEmpresa(d)) {
    const fixos = { company_id: companyId, ...(idFixo != null ? { id: idFixo } : {}), ...(tb === 'email_accounts' ? { active: 0 } : {}), ...(extra[tb] || {}) };
    const novo = semear(d, tb, fixos, marca, idFixo);
    if (novo) ids[tb] = novo;
  }
  return ids;
}

/** Assinatura (sha1 por tabela) de todas as linhas de uma empresa: prova de que nada mudou. */
export function assinaturaEmpresa(d, companyId, ignora = ['audit_log', 'login_events', 'integration_logs', 'sessions', 'session_info']) {
  const out = {};
  const ig = new Set(ignora);
  for (const tb of tabelasComEmpresa(d)) {
    if (ig.has(tb)) continue;
    const rows = d.prepare(`SELECT * FROM "${tb}" WHERE company_id = ? ORDER BY rowid`).all(companyId);
    out[tb] = crypto.createHash('sha1').update(JSON.stringify(rows)).digest('hex');
  }
  return out;
}

/** Sinais de erro interno que NUNCA podem ir para a tela (caminho de arquivo, SQL, pilha, erro de programação). */
export const VAZAMENTO_INTERNO = [
  /SQLITE_[A-Z]+/, /\bno such (table|column)\b/i, /\bsyntax error\b/i, /\bSqliteError\b/, /near "[^"]*": /,
  /Cannot read propert/i, /is not a function/, /is not defined/, /is not iterable/, /Cannot destructure/i, /Unexpected token/, /\bundefined \(reading/,
  /node_modules/, /\/src\/[\w/-]+\.js/, /\bat [\w.<>]+ \(.*:\d+:\d+\)/, /ENOENT|EACCES|EISDIR/, /\/home\/|\/app\/data|\/tmp\//,
  /NOT NULL constraint|UNIQUE constraint|FOREIGN KEY constraint|CHECK constraint|datatype mismatch/,
  /argument .* must be of type|ERR_INVALID_ARG|Invalid time value|Maximum call stack|toISOString|BigInt|Too (few|many) parameter/i,
];
export const vazouInterno = (text) => { const t = String(text || '').slice(0, 4000); const re = VAZAMENTO_INTERNO.find((r) => r.test(t)); return re ? (t.match(re) || [''])[0] : null; };

/** Percorre o roteador do Express 5 em tempo de execução: método, caminho completo e nomes dos middlewares. */
export function inventariar(app) {
  const join = (a, b) => (`${a}/${b}`).replace(/\/+/g, '/').replace(/(.)\/$/, '$1');
  const asPaths = (p) => (Array.isArray(p) ? p : [p]).filter((x) => typeof x === 'string');
  const out = [];
  const walk = (stack, prefix, herdados, depth = 0) => {
    if (!Array.isArray(stack) || depth > 8) return;
    const meus = [...herdados];
    for (const layer of stack) {
      if (layer.route) {
        const methods = Object.keys(layer.route.methods || {}).filter((m) => layer.route.methods[m] && m !== '_all').map((m) => m.toUpperCase());
        if (layer.route.methods?._all) methods.push('ALL');
        const mws = (layer.route.stack || []).map((l) => l.handle?.name || l.name || '').filter(Boolean);
        for (const p of asPaths(layer.route.path)) for (const m of methods) out.push({ method: m, path: join(prefix, p), mws: [...meus, ...mws.slice(0, -1)], fonte: String(layer.route.stack?.at(-1)?.handle || '').slice(0, 4000) });
      } else if (layer.handle && Array.isArray(layer.handle.stack)) {
        const paths = asPaths(layer.rawPath);
        for (const p of (paths.length ? paths : ['/'])) walk(layer.handle.stack, join(prefix, p), meus, depth + 1);
      } else if (layer.handle?.name && ['auth', 'admin'].includes(layer.handle.name) && !layer.rawPath) meus.push(layer.handle.name); // router.use(auth)
    }
  };
  walk(app?.router?.stack || app?._router?.stack, '', []);
  const seen = new Set();
  return out.filter((r) => { const k = `${r.method} ${r.path}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

/** Corpo "cruzado": TODA coluna `*_id` do banco apontando para `alvo` (registro de outra empresa/unidade), com os
 *  campos comuns preenchidos para passar pela validação o mais longe possível. */
export function corpoCruzado(d, alvo) {
  const cols = new Set(['id']);
  for (const tb of d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all())
    for (const c of d.prepare(`PRAGMA table_info("${tb}")`).all()) if (/_id$/.test(c.name) && c.name !== 'company_id') cols.add(c.name);
  const t = Math.floor(Date.now() / 1000); const hoje = new Date().toISOString().slice(0, 10);
  return {
    ...Object.fromEntries([...cols].map((c) => [c, alvo])), ids: [alvo], name: 'Cruzado 210', title: 'Cruzado 210', description: 'Cruzado 210', notes: 'x', reason: 'teste de isolamento',
    justification: 'teste de isolamento', text: 'x', amount_cents: 1234, value_cents: 1234, date: hoje, due_date: hoje, start_at: t + 86400, end_at: t + 3 * 86400, kind: 'outro', type: 'outro',
    status: 'aberto', email: 'a@b.com', phone: '65999990000', doc: '52998224725', plate: 'ABC1D23', items: [{ id: alvo, item_id: alvo, qty: 1, description: 'x', amount_cents: 100 }],
    decision: 'aprovar', on: true, month: hoje.slice(0, 7),
  };
}

/** Linhas FORA do conjunto protegido que ficaram apontando para `alvo` (vínculo cruzado). `fora`: SQL extra da empresa/unidade vítima. */
export function vinculosCruzados(d, alvo, empresaVitima) {
  const out = [];
  for (const tb of d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all()) {
    if (['audit_log', 'integration_logs', 'login_events'].includes(tb)) continue;
    const cols = d.prepare(`PRAGMA table_info("${tb}")`).all();
    const temEmp = cols.some((c) => c.name === 'company_id');
    for (const c of cols) {
      if (c.name === 'company_id' || (c.name === 'id' && temEmp)) continue;
      const n = d.prepare(`SELECT COUNT(*) FROM "${tb}" WHERE "${c.name}" = ? ${temEmp ? 'AND company_id != ?' : 'AND ? IS NOT NULL'}`).pluck().get(alvo, empresaVitima);
      if (n) out.push(`${tb}.${c.name} (${n})`);
    }
  }
  return out;
}

/** Corta a rede DESTE processo (testes que carregam os módulos direto, sem servidor): só conexão local passa. */
export function bloquearRede() {
  for (const k of Object.keys(process.env)) if (/_proxy$/i.test(k)) delete process.env[k];
  const orig = net.Socket.prototype.connect;
  if (orig.__sem_rede_210) return;
  const novo = function connect(...a) {
    const o = a[0] && typeof a[0] === 'object' && !Array.isArray(a[0]) ? a[0] : { host: a[1] };
    const h = String(o.host || 'localhost');
    if (o.path || /^(127\.|localhost$|::1$|::ffff:127\.)/.test(h)) return orig.apply(this, a);
    process.nextTick(() => this.destroy(Object.assign(new Error('rede bloqueada no teste 210'), { code: 'ECONNREFUSED' })));
    return this;
  };
  novo.__sem_rede_210 = true;
  net.Socket.prototype.connect = novo;
}
