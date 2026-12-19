// Licenciamento — limite do plano fora das rotas de criação (127), com o servidor de verdade:
// reativar usuário inativo (PATCH /api/users/:id), migração de dados (/api/migracao, lote de veículos) e linhas de uma
// mesma planilha da frota (POST /api/frota/importar). "Só avisar" segue com aviso; "bloquear" recusa só o que excede e
// informa; exceções contam. Prova que na empresa principal (e sem limite no plano) nada muda, e que
// GET /api/licenciamento/meu-plano só manda esconder os módulos para a equipe do licenciado com a opção global ligada.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { writeXlsx } from '../src/core/xlsx.js';

let child, base, logs = '';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-lic-lote-'));
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const cookieOf = (res) => (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
const UA = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36';
async function call(method, url, body, cookie) {
  const isForm = body instanceof FormData;
  const res = await fetch(base + url, { method, headers: { ...(isForm ? {} : { 'content-type': 'application/json' }), 'user-agent': UA, ...(cookie ? { cookie } : {}) }, body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
  let json = {}; try { json = await res.json(); } catch { json = {}; }
  const av = res.headers.get('x-licenciamento-aviso');
  return { status: res.status, body: json, cookie: cookieOf(res), aviso: av ? decodeURIComponent(av) : null };
}
const dbx = () => new Database(path.join(dataDir, 'zapdesk.db'));
const q1 = (sql, ...a) => { const d = dbx(); try { return d.prepare(sql).get(...a); } finally { d.close(); } };
const login = async (username, password) => { const r = await call('POST', '/api/login', { username, password }); assert.equal(r.status, 200, `${username}: ${JSON.stringify(r.body)} ${logs.slice(-500)}`); return r.cookie; };
function cnpj(n) {
  const b = String(n).padStart(8, '0').slice(0, 8) + '0001';
  const dv = (s, w) => { const r = s.split('').reduce((a, c, i) => a + Number(c) * w[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(b, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${b}${d1}${dv(b + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])}`;
}
/** Planilha da frota (Placa, Modelo, Situação). */
const planilha = (rows, dry = false) => {
  const fd = new FormData();
  fd.append('file', new Blob([writeXlsx([['Placa', 'Modelo', 'Situação'], ...rows])]), 'frota.xlsx');
  fd.append('dry_run', dry ? '1' : '0');
  return fd;
};
const audits = (action) => q1('SELECT COUNT(*) AS n FROM audit_log WHERE action = ? AND company_id = 1', action).n;
const vehicles = (cid) => q1("SELECT COUNT(*) AS n FROM fleet_vehicles WHERE company_id = ? AND status NOT IN ('vendido','inativo')", cid).n;
/** Lote de veículos na migração: carrega, liga placa/modelo, simula e importa. */
async function migrar(cookie, placas) {
  const fd = new FormData();
  fd.append('entity', 'veiculos');
  fd.append('file', new Blob([writeXlsx([['Placa', 'Modelo'], ...placas.map((p) => [p, 'Carro migrado'])])]), 'veiculos.xlsx');
  const b = await call('POST', '/api/migracao/lotes', fd, cookie);
  assert.equal(b.status, 200, JSON.stringify(b.body));
  const m = await call('PUT', `/api/migracao/lotes/${b.body.id}/mapeamento`, { mapping: ['placa', 'modelo'] }, cookie);
  assert.equal(m.status, 200, JSON.stringify(m.body));
  const s = await call('POST', `/api/migracao/lotes/${b.body.id}/simular`, null, cookie);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  const i = s.body.summary.importaria ? await call('POST', `/api/migracao/lotes/${b.body.id}/importar`, { confirmacao: 'IMPORTAR' }, cookie) : null;
  return { sim: s.body.summary, imp: i };
}

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['src/server.js'], { cwd: path.resolve('.'), env: { ...process.env, DATA_DIR: dataDir, PORT: String(port), DOCS_ENCRYPTION_KEY: '', ZAPDESK_2FA_EMERGENCIA_OFF: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => { logs += d; });
  child.stderr.on('data', (d) => { logs += d; });
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`${base}/api/me`); if (r.status === 401) break; } catch { /* subindo */ }
    await new Promise((r) => setTimeout(r, 200));
  }
});
after(() => { if (child && child.exitCode == null) child.kill('SIGTERM'); });

let adm, lic, planId, licId, tid;
const SENHA = 'Senha-Forte-2026!x';

test('preparação: plano só com Frota (2 usuários, 2 carros, avisar) e licenciado ativo com administrador próprio', async () => {
  adm = await login('admin', 'admin123');
  const p = await call('POST', '/api/licenciamento/planos', { name: 'Plano lote 127', modules: ['frota'], max_users: '2', max_vehicles: '2', max_units: '' }, adm);
  assert.equal(p.status, 200, JSON.stringify(p.body));
  planId = p.body.id;
  const l = await call('POST', '/api/licenciamento/licenciados', { razao_social: 'Licenciado Lote Ltda', cnpj: cnpj(12701), plan_id: planId, status: 'ativo' }, adm);
  assert.equal(l.status, 200, JSON.stringify(l.body));
  licId = l.body.id; tid = l.body.tenant_company_id;
  const d = dbx();
  d.prepare("INSERT INTO users (name, username, password_hash, role, company_id) VALUES ('Lia Lote', 'lialote', ?, 'admin', ?)").run(bcrypt.hashSync('lia-senha-boa-127', 10), tid);
  d.close();
  lic = await login('lialote', 'lia-senha-boa-127');
});

test('empresa principal: planilha, migração e reativação seguem exatamente como antes (sem aviso, sem audit)', async () => {
  const av0 = audits('licenciamento.limite_aviso'); const bl0 = audits('licenciamento.limite_bloqueado');
  const r = await call('POST', '/api/frota/importar', planilha([['MTA1A11', 'Gol', ''], ['MTA1A12', 'Onix', ''], ['MTA1A13', 'HB20', '']]), adm);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.novos, 3);
  assert.equal(r.body.limite_plano, undefined); assert.equal(r.aviso, null);
  assert.equal('limite_acima' in r.body, false);
  const mg = await migrar(adm, ['MTB2B21', 'MTB2B22', 'MTB2B23']);
  assert.equal(mg.sim.importaria, 3); assert.equal(mg.sim.limite_plano, undefined);
  assert.equal(mg.imp.status, 200); assert.equal(mg.imp.aviso, null);
  const u = await call('POST', '/api/users', { name: 'Matriz Um', username: 'matrizum', password: SENHA, role: 'agent' }, adm);
  assert.equal(u.status, 200, JSON.stringify(u.body));
  const id = q1("SELECT id FROM users WHERE username = 'matrizum'").id;
  assert.equal((await call('PATCH', `/api/users/${id}`, { active: false }, adm)).status, 200);
  const re = await call('PATCH', `/api/users/${id}`, { active: true }, adm);
  assert.equal(re.status, 200); assert.equal(re.aviso, null);
  assert.equal(audits('licenciamento.limite_aviso'), av0); assert.equal(audits('licenciamento.limite_bloqueado'), bl0);
  const mp = await call('GET', '/api/licenciamento/meu-plano', null, adm);
  assert.equal(mp.body.licenciado, false); assert.equal(mp.body.esconder_modulos, undefined);
});

test('meu-plano: desligado não esconde nada; ligado esconde só para a equipe do licenciado', async () => {
  let mp = await call('GET', '/api/licenciamento/meu-plano', null, lic);
  assert.equal(mp.status, 200);
  assert.equal(mp.body.licenciado, true); assert.equal(mp.body.esconder_modulos, false);
  assert.deepEqual(mp.body.modulos, ['frota']);
  const on = await call('PUT', '/api/licenciamento/opcoes', { bloquear_modulos: true }, adm);
  assert.equal(on.status, 200, JSON.stringify(on.body));
  mp = await call('GET', '/api/licenciamento/meu-plano', null, lic);
  assert.equal(mp.body.esconder_modulos, true);
  assert.equal((await call('GET', '/api/licenciamento/meu-plano', null, adm)).body.licenciado, false, 'matriz nunca');
  assert.equal((await call('PUT', '/api/licenciamento/opcoes', { bloquear_modulos: false }, adm)).status, 200);
  assert.equal((await call('GET', '/api/licenciamento/meu-plano', null, lic)).body.esconder_modulos, false);
});

test('planilha da frota, "só avisar": passa do limite no meio do lote → cadastra tudo, avisa e audita (simulação não audita)', async () => {
  const rows = [['LCA1A01', 'Gol', ''], ['LCA1A02', 'Onix', ''], ['LCA1A03', 'HB20', ''], ['LCA1A04', 'Kwid', 'vendido']]; // vendido não conta
  const av0 = audits('licenciamento.limite_aviso');
  const dry = await call('POST', '/api/frota/importar', planilha(rows, true), lic);
  assert.equal(dry.status, 200, JSON.stringify(dry.body));
  assert.equal(dry.body.novos, 4); assert.equal(dry.body.limite_acima, 1);
  assert.match(dry.body.limite_plano, /2 carros.*1 cadastro\(s\) passam do limite.*só avisar/);
  assert.equal(dry.aviso, null); assert.equal(audits('licenciamento.limite_aviso'), av0);
  const r = await call('POST', '/api/frota/importar', planilha(rows), lic);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.novos, 4); assert.equal(r.body.limite_acima, 1); assert.equal(r.body.limite_recusados, 0);
  assert.match(r.aviso, /passam do limite/);
  assert.equal(vehicles(tid), 3);
  assert.equal(audits('licenciamento.limite_aviso'), av0 + 1);
  assert.ok(q1("SELECT 1 FROM audit_log WHERE action = 'licenciamento.limite_aviso' AND company_id = 1 AND detail LIKE '%frota/importar%' AND detail LIKE '%\"lote\":true%'"));
});

test('planilha da frota, "bloquear" com exceção: cadastra só o que cabe, recusa o resto e informa; atualizações seguem', async () => {
  assert.equal((await call('PUT', `/api/licenciamento/planos/${planId}/limite-modo`, { limit_mode: 'bloquear' }, adm)).status, 200);
  const ex = await call('POST', '/api/licenciamento/excecoes', { licensee_id: licId, resource: 'vehicles', extra: 3, reason: 'Temporada de alta (teste 127)' }, adm);
  assert.equal(ex.status, 200, JSON.stringify(ex.body)); // limite efetivo 5, uso 3 → cabem 2
  const bl0 = audits('licenciamento.limite_bloqueado');
  const r = await call('POST', '/api/frota/importar', planilha([['LCA1A01', 'Gol', ''], ['LCB2B01', 'Argo', ''], ['LCB2B02', 'Mobi', ''], ['LCB2B03', 'Polo', ''], ['LCA1A04', 'Kwid', 'disponível']]), lic);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.novos, 2, 'só os 2 que cabem');
  assert.equal(r.body.limite_recusados, 2, 'o 3º novo e o vendido que voltaria a operar');
  assert.ok(r.body.ignorados.includes('LCB2B03 (limite do plano)'));
  assert.match(r.body.limite_plano, /5 carros \(inclui 3 liberado\(s\) por exceção\).*2 carros acima do limite ficaram de fora/);
  assert.match(r.aviso, /ficaram de fora/);
  assert.equal(vehicles(tid), 5);
  assert.equal(q1("SELECT status FROM fleet_vehicles WHERE company_id = ? AND plate = 'LCA1A04'", tid).status, 'vendido', 'continua como estava');
  assert.equal(q1("SELECT COUNT(*) AS n FROM fleet_vehicles WHERE company_id = ? AND plate = 'LCB2B03'", tid).n, 0);
  assert.equal(audits('licenciamento.limite_bloqueado'), bl0 + 1);
});

test('migração de veículos, "bloquear": a simulação já mostra a linha recusada pelo limite; importa só o que cabe', async () => {
  const ex = await call('POST', '/api/licenciamento/excecoes', { licensee_id: licId, resource: 'vehicles', extra: 1, reason: 'Mais um carro (teste 127)' }, adm);
  assert.equal(ex.status, 200, JSON.stringify(ex.body)); // limite 6, uso 5 → cabe 1
  const bl0 = audits('licenciamento.limite_bloqueado');
  const { sim, imp } = await migrar(lic, ['LCC3C01', 'LCC3C02']);
  assert.equal(sim.importaria, 1); assert.equal(sim.recusada, 1);
  assert.match(sim.limite_plano, /ficaram de fora/);
  assert.equal(imp.status, 200, JSON.stringify(imp.body));
  assert.equal(imp.body.summary.importaria, 1); assert.equal(imp.body.summary.recusada, 1);
  assert.match(imp.aviso, /ficaram de fora/);
  assert.equal(vehicles(tid), 6);
  assert.equal(audits('licenciamento.limite_bloqueado'), bl0 + 1, 'um audit só (a simulação não audita)');
  const linhas = await call('GET', `/api/migracao/lotes/${imp.body.id}/linhas?resultado=recusada`, null, lic);
  assert.match(JSON.stringify(linhas.body), /limite do plano: 6 carros/);
});

test('migração de veículos, "só avisar": importa tudo, com aviso na linha e no resumo', async () => {
  assert.equal((await call('PUT', `/api/licenciamento/planos/${planId}/limite-modo`, { limit_mode: 'avisar' }, adm)).status, 200);
  const { sim, imp } = await migrar(lic, ['LCD4D01']);
  assert.equal(sim.importaria, 1); assert.equal(sim.recusada, 0); assert.equal(sim.avisos, 1);
  assert.match(sim.limite_plano, /passam do limite/);
  assert.equal(imp.status, 200); assert.match(imp.aviso, /passam do limite/);
  assert.equal(vehicles(tid), 7);
});

test('reativar usuário inativo: "bloquear" recusa no limite; "só avisar" reativa com aviso; exceção libera', async () => {
  const mk = async (n) => { const r = await call('POST', '/api/users', { name: `Equipe L${n}`, username: `equipel${n}`, password: SENHA, role: 'agent' }, lic); assert.equal(r.status, 200, JSON.stringify(r.body)); return q1('SELECT id FROM users WHERE username = ?', `equipel${n}`).id; };
  const a = await mk(1); // 2 de 2
  assert.equal((await call('PATCH', `/api/users/${a}`, { active: false }, lic)).status, 200); // 1 de 2
  await mk(2); // 2 de 2
  assert.equal((await call('PUT', `/api/licenciamento/planos/${planId}/limite-modo`, { limit_mode: 'bloquear' }, adm)).status, 200);
  const bl = await call('PATCH', `/api/users/${a}`, { active: true, name: 'Nome novo' }, lic);
  assert.equal(bl.status, 403); assert.equal(bl.body.code, 'LIMITE_DO_PLANO');
  assert.match(bl.body.error, /2 de 2 usuários.*Não dá para reativar/);
  const row = q1('SELECT active, name FROM users WHERE id = ?', a);
  assert.equal(row.active, 0); assert.equal(row.name, 'Equipe L1', 'nada do pedido foi gravado');
  // desativar e mexer em quem já está ativo não contam
  assert.equal((await call('PATCH', `/api/users/${a}`, { active: false }, lic)).status, 200);
  // exceção de usuários libera a reativação
  const ex = await call('POST', '/api/licenciamento/excecoes', { licensee_id: licId, resource: 'users', extra: 1, reason: 'Reforço temporário (teste 127)' }, adm);
  assert.equal(ex.status, 200, JSON.stringify(ex.body));
  const ok = await call('PATCH', `/api/users/${a}`, { active: true }, lic);
  assert.equal(ok.status, 200); assert.equal(ok.aviso, null);
  assert.equal(q1('SELECT active FROM users WHERE id = ?', a).active, 1);
  // de volta no limite (3 de 3), modo "só avisar": reativa com aviso
  assert.equal((await call('POST', `/api/licenciamento/excecoes/${ex.body.id}/revogar`, { reason: 'Fim do reforço' }, adm)).status, 200); // 3 de 2
  assert.equal((await call('PATCH', `/api/users/${a}`, { active: false }, lic)).status, 200); // 2 de 2
  assert.equal((await call('PUT', `/api/licenciamento/planos/${planId}/limite-modo`, { limit_mode: 'avisar' }, adm)).status, 200);
  const av = await call('PATCH', `/api/users/${a}`, { active: true }, lic);
  assert.equal(av.status, 200); assert.match(av.aviso, /2 de 2 usuários.*reativação foi aceita/);
  assert.equal(q1('SELECT active FROM users WHERE id = ?', a).active, 1);
});

test('plano sem limite de usuários: reativar não avisa', async () => {
  const d = dbx(); d.prepare('UPDATE lic_plans SET max_users = NULL WHERE id = ?').run(planId); d.close();
  const id = q1("SELECT id FROM users WHERE username = 'equipel2'").id;
  assert.equal((await call('PATCH', `/api/users/${id}`, { active: false }, lic)).status, 200);
  const r = await call('PATCH', `/api/users/${id}`, { active: true }, lic);
  assert.equal(r.status, 200); assert.equal(r.aviso, null);
});
