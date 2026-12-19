// Licenciamento — regras do plano (migração 126): limites com "só avisar" (padrão) ou "bloquear" e exceção com motivo
// pelo administrador da SAL; exclusividade territorial (UF + municípios ou UF inteira) com "avisar" (padrão) ou
// "bloquear" e relatório de sobreposições; módulos fora do plano atrás de uma opção global DESLIGADA. Prova que, com as
// opções no padrão, nada muda; que a empresa principal nunca é afetada; permissões (só pessoas da matriz) e Lion fora.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-lic-regras-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, L, R, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]', extra = {}) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions, ...extra } });
const admin = U(1, 'admin');
const atendente = U(2);
const gestor = U(3, 'agent', 1, '["licenciamento.gerenciar"]');
const leitor = U(4, 'agent', 1, '["licenciamento.ver"]');
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };

function cnpj(n) {
  const b = String(n).padStart(8, '0').slice(0, 8) + '0001';
  const dv = (s, w) => { const r = s.split('').reduce((a, c, i) => a + Number(c) * w[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(b, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${b}${d1}${dv(b + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])}`;
}
let seq = 300;
const newLic = (extra = {}) => { seq += 1; return L.createLicensee(1, gestor, { razao_social: `Licenciado R${seq} Ltda`, cnpj: cnpj(seq * 7919), ...extra }); };
/** Usuário da equipe do licenciado (empresa de origem = a dele), como auth() o entrega. */
const licUser = (tid, id = 9000 + tid) => ({ id, role: 'admin', company_id: tid, home_company_id: tid, permissions: '[]' });

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  L = await import('../src/licenciamento.js');
  R = await import('../src/licenciamento-regras.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 1, 'agent'], [5, 2, 'admin']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, cid);
  }
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: atendente.user, 3: gestor.user, 4: leitor.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/licenciamento', L.licenciamentoRouter({ auth }));
  app.use('/api/licenciamento', R.licRegrasRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { /* csv */ }
  return { status: r.status, data, text };
};

test('padrão: opções desligadas (só avisar, território avisa, módulos liberados) e nada inventado', () => {
  const o = R.getOptions(1, leitor);
  assert.equal(o.territorio_modo, 'avisar');
  assert.equal(o.bloquear_modulos, false);
  const p = L.createPlan(1, gestor, { name: 'Plano padrão 126', modules: ['frota'] });
  assert.equal(p.limit_mode, 'avisar', 'plano novo: só avisar');
  assert.equal(db.prepare("SELECT COUNT(*) FROM lic_plans WHERE limit_mode <> 'avisar'").pluck().get(), 0);
  assert.equal(db.prepare('SELECT COUNT(*) FROM lic_limit_exceptions').pluck().get(), 0);
});

test('permissões: só pessoas da matriz; exceção só o administrador da SAL; Lion e outra empresa 403', async () => {
  assert.throws(() => R.getOptions(1, atendente), (e) => e.status === 403);
  assert.throws(() => R.getOptions(1, outra), (e) => e.status === 403 && /matriz/.test(e.message));
  assert.throws(() => R.getOptions(1, lion), (e) => e.status === 403);
  assert.throws(() => R.setOptions(1, leitor, { territorio_modo: 'bloquear' }), (e) => e.status === 403);
  assert.throws(() => R.setOptions(1, lion, { bloquear_modulos: true }), (e) => e.status === 403);
  const l = newLic();
  assert.throws(() => R.createException(1, gestor, { licensee_id: l.id, resource: 'users', extra: 1, reason: 'teste de permissão' }), (e) => e.status === 403 && /administrador/.test(e.message));
  assert.throws(() => R.createException(1, lion, { licensee_id: l.id, resource: 'users', extra: 1, reason: 'teste de permissão' }), (e) => e.status === 403);
  // pelas rotas
  assert.equal((await call('GET', '/api/licenciamento/opcoes', 2)).status, 403);
  assert.equal((await call('GET', '/api/licenciamento/sobreposicoes', 5)).status, 403);
  assert.equal((await call('PUT', '/api/licenciamento/opcoes', 4, { territorio_modo: 'bloquear' })).status, 403);
  assert.equal((await call('POST', '/api/licenciamento/excecoes', 3, { licensee_id: l.id, resource: 'users', extra: 1, reason: 'sem ser admin' })).status, 403);
  assert.equal((await call('GET', '/api/licenciamento/opcoes', 4)).status, 200);
  assert.equal(R.getOptions(1, leitor).bloquear_modulos, false, 'nada mudou');
  // HUMAN_ONLY já cobre as permissões usadas aqui
  const perms = await import('../src/core/permissions.js');
  assert.ok(perms.HUMAN_ONLY.has('licenciamento.gerenciar') && perms.HUMAN_ONLY.has('licenciamento.ver'));
});

test('limites: só avisar (padrão) deixa seguir com aviso; bloquear recusa com mensagem clara; exceção com motivo libera', () => {
  const p = L.createPlan(1, gestor, { name: 'Plano limite 126', modules: ['frota'], max_users: '1', max_vehicles: '1', max_units: '' });
  const l = newLic({ plan_id: p.id, status: 'ativo' });
  const tid = l.tenant_company_id;
  const u = licUser(tid);
  db.prepare("INSERT INTO users (name, username, password_hash, role, company_id) VALUES ('Eq1', ?, 'x', 'admin', ?)").run(`eq1_${tid}`, tid);
  // abaixo do limite de carros: nada
  assert.equal(R.guardaLicenciado(u, 'POST', '/api/frota/veiculos'), null);
  // usuários: 1 de 1 → no limite; modo avisar: segue com aviso, auditado na matriz
  const before = db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'licenciamento.limite_aviso'").pluck().get();
  const av = R.guardaLicenciado(u, 'POST', '/api/users');
  assert.ok(av.aviso && !av.status, 'só avisa');
  assert.match(av.aviso, /1 de 1 usuários/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'licenciamento.limite_aviso' AND company_id = 1").pluck().get(), before + 1);
  // GET e outras rotas não contam
  assert.equal(R.guardaLicenciado(u, 'GET', '/api/users'), null);
  assert.equal(R.guardaLicenciado(u, 'PATCH', '/api/users/5'), null);
  // limite vazio (unidades) = sem limite
  assert.equal(R.guardaLicenciado(u, 'POST', '/api/empresas/unidades'), null);
  // bloquear
  R.setPlanLimitMode(1, gestor, p.id, { limit_mode: 'bloquear' });
  const bl = R.guardaLicenciado(u, 'POST', '/api/users');
  assert.equal(bl.status, 403); assert.equal(bl.code, 'LIMITE_DO_PLANO');
  assert.match(bl.error, /Limite do plano atingido: 1 de 1 usuários.*bloqueados.*SAL/);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'licenciamento.limite_bloqueado' AND company_id = 1").get());
  // carros: chega ao limite → bloqueia cadastro e importação
  db.prepare("INSERT INTO fleet_vehicles (company_id, plate, status, created_at, updated_at) VALUES (?, 'RGA1B23', 'disponivel', 0, 0)").run(tid);
  assert.equal(R.guardaLicenciado(u, 'POST', '/api/frota/veiculos').status, 403);
  assert.equal(R.guardaLicenciado(u, 'POST', '/api/frota/importar').status, 403);
  // exceção: motivo obrigatório, quantidade válida, validade não pode ter passado
  assert.throws(() => R.createException(1, admin, { licensee_id: l.id, resource: 'users', extra: 1, reason: '' }), (e) => e.code === 'MOTIVO_OBRIGATORIO');
  assert.throws(() => R.createException(1, admin, { licensee_id: l.id, resource: 'users', extra: 0, reason: 'motivo ok aqui' }), (e) => e.code === 'QUANTIDADE_INVALIDA');
  assert.throws(() => R.createException(1, admin, { licensee_id: l.id, resource: 'xx', extra: 1, reason: 'motivo ok aqui' }), (e) => e.code === 'RECURSO_INVALIDO');
  assert.throws(() => R.createException(1, admin, { licensee_id: l.id, resource: 'users', extra: 1, reason: 'motivo ok aqui', valid_until: '2000-01-01' }), (e) => e.code === 'DATA_INVALIDA');
  const ex = R.createException(1, admin, { licensee_id: l.id, resource: 'users', extra: 2, reason: 'Contratação de temporada (teste)' });
  assert.equal(ex.vigente, true);
  assert.equal(R.guardaLicenciado(u, 'POST', '/api/users'), null, 'com a exceção, cabe mais');
  assert.equal(R.guardaLicenciado(u, 'POST', '/api/frota/veiculos').status, 403, 'exceção é por recurso');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'licenciamento.excecao_limite' AND company_id = 1").get());
  assert.ok(L.licenseeDetail(1, leitor, l.id).events.some((e) => /Exceção ao limite: \+2 usuários/.test(e.body)));
  const st = R.limitsReport(1, leitor).find((x) => x.id === l.id).limits.find((s) => s.resource === 'users');
  assert.deepEqual([st.used, st.plan_max, st.extra, st.max], [1, 1, 2, 3]);
  // revogar exige motivo; revogada volta a bloquear
  assert.throws(() => R.revokeException(1, admin, ex.id, {}), (e) => e.code === 'MOTIVO_OBRIGATORIO');
  R.revokeException(1, admin, ex.id, { reason: 'fim da temporada' });
  assert.equal(R.guardaLicenciado(u, 'POST', '/api/users').status, 403);
  assert.throws(() => R.revokeException(1, admin, ex.id, { reason: 'de novo' }), (e) => e.status === 404);
  // exceção vencida não conta
  db.prepare("INSERT INTO lic_limit_exceptions (company_id, licensee_id, resource, extra, valid_until, reason, created_at) VALUES (1, ?, 'users', 5, '2000-01-01', 'antiga', 0)").run(l.id);
  assert.equal(R.guardaLicenciado(u, 'POST', '/api/users').status, 403);
  // voltar para só avisar
  R.setPlanLimitMode(1, gestor, p.id, { limit_mode: 'avisar' });
  assert.ok(R.guardaLicenciado(u, 'POST', '/api/users').aviso);
  assert.throws(() => R.setPlanLimitMode(1, gestor, p.id, { limit_mode: 'xx' }), (e) => e.code === 'MODO_INVALIDO');
  // o modo também vai pelo formulário do plano
  assert.equal(L.updatePlan(1, gestor, p.id, { limit_mode: 'bloquear' }).limit_mode, 'bloquear');
  assert.throws(() => L.updatePlan(1, gestor, p.id, { limit_mode: 'nada' }), (e) => e.code === 'MODO_INVALIDO');
});

test('empresa principal e empresas comuns nunca são afetadas, mesmo com tudo ligado', () => {
  const p = L.createPlan(1, gestor, { name: 'Plano tudo ligado', modules: [], max_users: '0', max_vehicles: '0', max_units: '0', limit_mode: 'bloquear' });
  newLic({ plan_id: p.id, status: 'ativo' });
  R.setOptions(1, gestor, { bloquear_modulos: true, territorio_modo: 'bloquear' });
  try {
    const sal = { id: 1, role: 'admin', company_id: 1, home_company_id: 1, permissions: '[]' };
    const comum = { id: 5, role: 'admin', company_id: 2, home_company_id: 2, permissions: '[]' };
    for (const [m, url] of [['POST', '/api/users'], ['POST', '/api/frota/veiculos'], ['POST', '/api/empresas/unidades'], ['GET', '/api/financeiro/x'], ['POST', '/api/rh/y'], ['GET', '/api/chats']]) {
      assert.equal(R.guardaLicenciado(sal, m, url), null, `SAL: ${m} ${url}`);
      assert.equal(R.guardaLicenciado(comum, m, url), null, `empresa comum: ${m} ${url}`);
    }
    assert.equal(R.guardaLicenciado(null, 'GET', '/api/frota'), null);
  } finally { R.setOptions(1, gestor, { bloquear_modulos: false, territorio_modo: 'avisar' }); }
});

test('módulos fora do plano: desligado nada muda; ligado barra só a equipe do licenciado e só módulos de fora', () => {
  const p = L.createPlan(1, gestor, { name: 'Plano módulos 126', modules: ['frota', 'crm'] });
  const l = newLic({ plan_id: p.id, status: 'ativo' });
  const tid = l.tenant_company_id;
  const u = licUser(tid);
  const rotas = [['GET', '/api/financeiro/contas'], ['POST', '/api/rh/funcionarios'], ['GET', '/api/contabil/plano'], ['GET', '/api/lion/reservations'], ['POST', '/api/empresas/unidades'], ['GET', '/api/frota/veiculos'], ['GET', '/api/crm/clientes']];
  // DESLIGADO (padrão): nenhuma rota é barrada
  assert.equal(R.modulesBlockOn(), false);
  for (const [m, url] of rotas) assert.equal(R.guardaLicenciado(u, m, url), null, `desligado: ${m} ${url}`);
  // LIGADO
  R.setOptions(1, gestor, { bloquear_modulos: true });
  try {
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'licenciamento.opcoes_alteradas' AND company_id = 1").get());
    const fin = R.guardaLicenciado(u, 'GET', '/api/financeiro/contas?x=1');
    assert.equal(fin.status, 403); assert.equal(fin.code, 'MODULO_FORA_DO_PLANO');
    assert.match(fin.error, /Financeiro.*não está no plano/);
    assert.equal(R.guardaLicenciado(u, 'POST', '/api/rh/funcionarios').status, 403);
    assert.equal(R.guardaLicenciado(u, 'GET', '/api/contabil/plano').status, 403);
    assert.equal(R.guardaLicenciado(u, 'GET', '/api/lion/reservations').status, 403, 'comercial fora do plano');
    assert.equal(R.guardaLicenciado(u, 'POST', '/api/empresas/unidades').status, 403, 'empresas: alteração barrada');
    assert.equal(R.guardaLicenciado(u, 'GET', '/api/empresas/unidades'), null, 'empresas: leitura das unidades segue (outras telas usam)');
    assert.equal(R.guardaLicenciado(u, 'GET', '/api/frota/veiculos'), null, 'no plano');
    assert.equal(R.guardaLicenciado(u, 'GET', '/api/crm/clientes'), null, 'no plano');
    assert.equal(R.guardaLicenciado(u, 'GET', '/api/me'), null, 'rotas gerais nunca');
    assert.equal(R.guardaLicenciado(u, 'GET', '/api/licenciamento/meu-plano'), null);
    assert.equal(R.guardaLicenciado(u, 'GET', '/api/frotas'), null, 'prefixo parecido não conta');
    // atendimento não entra no mapa (já é só da empresa principal, migração 111)
    assert.ok(!R.ROTAS_MODULO.some(([x]) => x.startsWith('/api/chats') || x.startsWith('/api/atendimento') || x.startsWith('/api/whatsapp')));
    // a equipe da matriz trabalhando na empresa do licenciado não é barrada
    const salNoLic = { id: 1, role: 'admin', company_id: tid, home_company_id: 1, permissions: '[]' };
    assert.equal(R.guardaLicenciado(salNoLic, 'GET', '/api/financeiro/contas'), null);
    // plano muda → passa
    L.updatePlan(1, gestor, p.id, { modules: ['frota', 'crm', 'financeiro'] });
    assert.equal(R.guardaLicenciado(u, 'GET', '/api/financeiro/contas'), null);
    // meu-plano: o que a empresa ativa pode
    const mp = R.myPlan(u);
    assert.equal(mp.licenciado, true); assert.equal(mp.bloqueio_modulos, true);
    assert.deepEqual(mp.modulos.sort(), ['crm', 'financeiro', 'frota']);
    assert.deepEqual(R.myPlan({ id: 1, company_id: 1 }), { licenciado: false });
  } finally { R.setOptions(1, gestor, { bloquear_modulos: false }); }
  assert.equal(R.guardaLicenciado(u, 'POST', '/api/rh/funcionarios'), null, 'desligado de novo: nada barrado');
});

test('território: UF + vários municípios ou a UF inteira; avisar (padrão) só avisa; bloquear recusa e impede ativar', () => {
  const p = L.createPlan(1, gestor, { name: 'Plano território 126', modules: ['frota'] });
  const a = newLic({ plan_id: p.id, status: 'ativo' });
  const b = newLic({ plan_id: p.id });
  const c = newLic({ plan_id: p.id, status: 'ativo' });
  // vários municípios de uma vez (repetidos e acentos ignorados)
  const r = L.addTerritory(1, gestor, a.id, { cidade: 'Várzea Grande; Sinop\nvarzea grande', uf: 'MT' });
  assert.equal(r.itens.length, 2);
  assert.deepEqual(r.warnings, []);
  // UF inteira em outro licenciado em prospecção: avisa (vale quando ativar), não é conflito
  const w = L.addTerritory(1, gestor, b.id, { todo_estado: '1', uf: 'MT' });
  assert.equal(w.cidade, 'Todo o estado'); assert.equal(w.todo_estado, true);
  assert.equal(w.warnings.length, 2); assert.equal(w.conflict, false);
  assert.throws(() => L.addTerritory(1, gestor, b.id, { todo_estado: true, uf: 'MT' }), (e) => e.code === 'TERRITORIO_REPETIDO');
  // relatório de sobreposições: potenciais (b em prospecção)
  let ov = R.overlapsReport(1, leitor, { uf: 'MT' });
  assert.equal(ov.conflitos, 0); assert.equal(ov.potenciais, 2);
  assert.ok(ov.list.every((x) => x.tipo === 'potencial' && x.uf === 'MT'));
  // ligando a exclusividade
  R.setOptions(1, gestor, { territorio_modo: 'bloquear' });
  try {
    assert.equal(L.listTerritories(1, leitor).mode, 'bloquear');
    // b não ativa por cima de a
    assert.throws(() => L.setStatus(1, gestor, b.id, { status: 'ativo' }), (e) => e.status === 409 && e.code === 'TERRITORIO_EXCLUSIVO' && /Sinop|Várzea/.test(e.message));
    assert.equal(L.licenseeDetail(1, leitor, b.id).status, 'prospeccao');
    // c (ativo) não inclui cidade de a, e nada é gravado (nem as cidades livres do mesmo pedido)
    const n0 = db.prepare('SELECT COUNT(*) FROM lic_territories WHERE licensee_id = ?').pluck().get(c.id);
    assert.throws(() => L.addTerritory(1, gestor, c.id, { cidade: 'Lucas do Rio Verde; SINOP', uf: 'MT' }), (e) => e.status === 409 && /Sinop/i.test(e.message) && /Nada foi incluído/.test(e.message));
    assert.equal(db.prepare('SELECT COUNT(*) FROM lic_territories WHERE licensee_id = ?').pluck().get(c.id), n0);
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'licenciamento.territorio_bloqueado'").get());
    // c não pega a UF inteira onde a tem cidades
    assert.throws(() => L.addTerritory(1, gestor, c.id, { todo_estado: 1, uf: 'MT' }), (e) => e.code === 'TERRITORIO_EXCLUSIVO');
    // cidade livre ou outra UF segue
    assert.equal(L.addTerritory(1, gestor, c.id, { cidade: 'Lucas do Rio Verde', uf: 'MT' }).conflict, false);
    assert.equal(L.addTerritory(1, gestor, c.id, { cidade: 'Sinop', uf: 'PR' }).conflict, false);
  } finally { R.setOptions(1, gestor, { territorio_modo: 'avisar' }); }
  // de volta ao padrão: ativa com aviso (comportamento antigo)
  const act = L.setStatus(1, gestor, b.id, { status: 'ativo' });
  assert.ok(act.conflicts.length >= 2);
  assert.match(act.warnings[0], /Conflito de território/);
  const mt = L.listTerritories(1, leitor, { uf: 'MT' }).list;
  assert.ok(mt.find((x) => x.todo_estado).conflict, 'UF inteira em conflito');
  assert.ok(mt.find((x) => /Sinop/.test(x.cidade)).conflict, 'cidade coberta pela UF inteira em conflito');
  assert.ok(L.summary(1, leitor).conflitos_territorio >= 3);
  ov = R.overlapsReport(1, leitor, { uf: 'MT' });
  assert.ok(ov.conflitos >= 3, 'b × a (2 cidades) e b × c (Lucas)');
  assert.ok(ov.list.some((x) => x.area === 'Lucas do Rio Verde' && x.tipo === 'conflito'));
});

test('relatório de sobreposições pelas rotas e em CSV (auditado); encerrado não conta', async () => {
  const r = await call('GET', '/api/licenciamento/sobreposicoes', 4);
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.data.list));
  const csv = await call('GET', '/api/licenciamento/sobreposicoes.csv', 4);
  assert.equal(csv.status, 200);
  assert.match(csv.text, /UF;Área sobreposta;Tipo/);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'licenciamento.sobreposicoes_csv'").get());
  assert.equal((await call('GET', '/api/licenciamento/sobreposicoes.csv', 2)).status, 403);
  // encerrar um licenciado tira as sobreposições dele
  const p = L.createPlan(1, gestor, { name: 'Plano encerra', modules: [] });
  const x = newLic({ plan_id: p.id, status: 'ativo' });
  const y = newLic({ plan_id: p.id, status: 'ativo' });
  L.addTerritory(1, gestor, x.id, { cidade: 'Rondonópolis', uf: 'MT' });
  L.addTerritory(1, gestor, y.id, { cidade: 'Rondonopolis', uf: 'MT' });
  const has = () => R.overlapsReport(1, leitor).list.some((o) => [o.a.id, o.b.id].includes(y.id));
  assert.equal(has(), true);
  L.setStatus(1, gestor, y.id, { status: 'encerrado', reason: 'teste' });
  assert.equal(has(), false);
  // opções pela rota
  const put = await call('PUT', '/api/licenciamento/opcoes', 1, { territorio_modo: 'nada' });
  assert.equal(put.status, 400);
  const ok = await call('PUT', '/api/licenciamento/opcoes', 1, { territorio_modo: 'avisar', bloquear_modulos: false });
  assert.equal(ok.status, 200); assert.equal(ok.data.bloquear_modulos, false);
});
