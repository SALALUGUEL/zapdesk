// Licenciamento (Missão M22): permissões (só pessoas, só na matriz), cada licenciado com empresa própria e isolada
// (sem usuários, sem tocar na empresa 1), responsável cifrado (fora do banco em claro e do audit), planos sem valor
// inventado ("definir (P-22)"), conflito de território entre licenças ativas, uso × limites, módulos do plano,
// documentos cifrados, relatório de royalties sem gerar cobrança. O Lion só consulta contadores.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-licenciamento-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, L, perms, frota, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]', extra = {}) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions, ...extra } });
const admin = U(1, 'admin');
const atendente = U(2);
const gestor = U(3, 'agent', 1, '["licenciamento.gerenciar"]');
const leitor = U(4, 'agent', 1, '["licenciamento.ver"]');
const outra = U(5, 'admin', 2);
const superA = U(6, 'agent', 2, '[]', { is_superadmin: 1 });
const lion = { type: 'lion' };
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('CONTRATO-SECRETO '.repeat(30))]);
const RESP = { responsavel_nome: 'Fulano Responsavel Teste', responsavel_cpf: '', responsavel_email: 'fulano.resp@exemplo.com', responsavel_telefone: '65999990000' };

// geradores de documentos válidos (dígitos verificadores)
function cnpj(n) {
  const b = String(n).padStart(8, '0').slice(0, 8) + '0001';
  const dv = (s, w) => { const r = s.split('').reduce((a, c, i) => a + Number(c) * w[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(b, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = dv(b + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${b}${d1}${d2}`;
}
function cpf(n) {
  const b = String(n).padStart(9, '1').slice(0, 9);
  const dv = (s) => { const len = s.length; const r = (s.split('').reduce((a, c, i) => a + Number(c) * (len + 1 - i), 0) * 10) % 11; return r === 10 ? 0 : r; };
  const d1 = dv(b);
  return `${b}${d1}${dv(b + d1)}`;
}
RESP.responsavel_cpf = cpf(123456789);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  L = await import('../src/licenciamento.js');
  perms = await import('../src/core/permissions.js');
  frota = await import('../src/frota/store.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 1, 'agent'], [5, 2, 'admin'], [6, 2, 'agent']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, cid);
    db.prepare('UPDATE users SET name = ?, role = ?, company_id = ? WHERE id = ?').run(`U${id}`, role, cid, id);
  }
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: atendente.user, 3: gestor.user, 4: leitor.user, 5: outra.user, 6: superA.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/licenciamento', L.licenciamentoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

const call = async (method, url, user, body) => {
  const isForm = body instanceof FormData;
  const r = await fetch(base + url, { method, headers: { ...(isForm ? {} : { 'content-type': 'application/json' }), 'x-user': String(user) }, body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { /* binário */ }
  return { status: r.status, data, text, headers: r.headers };
};
let seq = 100;
const newLic = (actor, extra = {}) => { seq += 1; return L.createLicensee(1, actor, { razao_social: `Licenciado ${seq} Ltda`, cnpj: cnpj(seq * 7919), ...extra }); };
/** Linhas de todas as tabelas, exceto as do licenciamento e de controle (para provar que nada mais é criado). */
const otherRows = () => {
  const skip = /^(lic_|sqlite_|audit_log$|companies$|company_settings$|schema_migrations$)/;
  return Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all().filter((t) => !skip.test(t)).map((t) => [t, db.prepare(`SELECT COUNT(*) FROM "${t}"`).pluck().get()]));
};

test('permissões: só pessoas, só da matriz (empresa 1) ou superadmin; Lion só consulta contadores', async () => {
  assert.ok(perms.HUMAN_ONLY.has('licenciamento.ver') && perms.HUMAN_ONLY.has('licenciamento.gerenciar'));
  assert.equal(perms.can(lion, 'licenciamento.ver'), false);
  assert.throws(() => L.listLicensees(1, lion), (e) => e.status === 403);
  assert.throws(() => L.createPlan(1, lion, { name: 'X' }), (e) => e.status === 403);
  assert.throws(() => L.listLicensees(1, atendente), (e) => e.status === 403, 'atendente sem permissão');
  assert.ok(Array.isArray(L.listLicensees(1, leitor)));
  assert.throws(() => L.createPlan(1, leitor, { name: 'X' }), (e) => e.status === 403, 'leitor não altera');
  // administrador de OUTRA empresa tem todas as permissões dela, mas não o licenciamento da matriz
  assert.throws(() => L.listLicensees(1, outra), (e) => e.status === 403 && /matriz/.test(e.message));
  assert.ok(L.meta(1, superA), 'superadministrador pode');
  // Lion: contadores da matriz, nada de outra empresa
  const s = L.summary(1, lion);
  assert.equal(typeof s.ativos, 'number');
  assert.throws(() => L.summary(2, lion), (e) => e.status === 403);
  // rotas HTTP
  assert.equal((await call('GET', '/api/licenciamento/meta', 5)).status, 403);
  assert.equal((await call('GET', '/api/licenciamento/licenciados', 5)).status, 403);
  assert.equal((await call('GET', '/api/licenciamento/licenciados', 2)).status, 403);
  assert.equal((await call('POST', '/api/licenciamento/planos', 4, { name: 'X' })).status, 403);
  assert.equal((await call('GET', '/api/licenciamento/meta', 4)).status, 200);
  assert.equal((await call('POST', '/api/licenciamento/planos', 3, { name: 'Plano HTTP' })).status, 200);
});

test('planos: nenhum valor inventado — vazio aparece como "definir (P-22)"; módulos só da lista; relatório sem cobrança', () => {
  const p = L.createPlan(1, gestor, { name: 'Básico', modules: ['frota', 'crm', 'atendimento'] });
  assert.equal(p.adhesion_fee_cents, null);
  assert.equal(p.monthly_fee_cents, null);
  assert.equal(p.royalty_pct, null);
  assert.equal(p.max_users, null);
  assert.equal(p.adhesion_fee_text, 'a definir pela SAL');
  assert.equal(p.monthly_fee_text, 'a definir pela SAL');
  assert.equal(p.royalty_text, 'a definir pela SAL');
  assert.equal(p.values_defined, false);
  assert.deepEqual(p.modules, ['frota', 'crm', 'atendimento']);
  assert.throws(() => L.createPlan(1, gestor, { name: 'Ruim', modules: ['inventado'] }), (e) => e.code === 'MODULO_INVALIDO');
  assert.throws(() => L.createPlan(1, gestor, { name: 'Ruim', royalty_pct: '150' }), (e) => e.code === 'PERCENTUAL_INVALIDO');
  // a matriz não recebe nenhum valor sugerido pela meta
  const m = L.meta(1, gestor);
  assert.equal(JSON.stringify(m).match(/\d+,\d{2}|R\$/), null);
  // licenciado ativo com plano sem valores: relatório sem total e sem cobrança gerada
  const before = otherRows();
  const l = newLic(gestor, { plan_id: p.id, status: 'ativo' });
  const r = L.royaltiesReport(1, leitor);
  const row = r.list.find((x) => x.id === l.id);
  assert.equal(row.monthly_fee_cents, null);
  assert.equal(row.monthly_fee_text, 'a definir pela SAL');
  assert.equal(r.total_monthly_cents, null);
  assert.match(r.note, /nenhuma cobrança/);
  assert.deepEqual(otherRows(), before, 'nenhuma tabela fora do licenciamento ganhou linhas (cobrança, financeiro, usuários...)');
  // valores só quando a SAL preenche (aqui, um valor qualquer de teste)
  const p2 = L.updatePlan(1, gestor, p.id, { monthly_fee: '10,00' });
  assert.equal(p2.monthly_fee_cents, 1000);
  assert.equal(L.royaltiesReport(1, leitor).total_monthly_cents >= 1000, true);
  assert.equal(L.royaltiesReport(1, leitor).list.find((x) => x.id === l.id).royalty_text, 'a definir pela SAL');
  assert.deepEqual(otherRows(), before);
});

test('licenciado vira empresa própria (sem usuários), empresa 1 intacta; responsável cifrado e fora do audit', () => {
  const c1 = db.prepare('SELECT * FROM companies WHERE id = 1').get();
  const usersBefore = db.prepare('SELECT COUNT(*) FROM users').pluck().get();
  const l = newLic(gestor, { nome_fantasia: 'SAL Parceira Norte', email: 'contato@parceira.com', ...RESP });
  assert.ok(l.tenant_company_id && l.tenant_company_id !== 1);
  const tenant = db.prepare('SELECT * FROM companies WHERE id = ?').get(l.tenant_company_id);
  assert.equal(tenant.active, 0, 'em prospecção a empresa fica inativa');
  assert.deepEqual(db.prepare('SELECT * FROM companies WHERE id = 1').get(), c1, 'empresa 1 não muda');
  assert.equal(db.prepare('SELECT COUNT(*) FROM users').pluck().get(), usersBefore, 'nenhum usuário criado');
  assert.equal(l.status, 'prospeccao');
  // responsável: cifrado no banco, visível só para quem vê o licenciamento
  const raw = db.prepare('SELECT * FROM lic_licensees WHERE id = ?').get(l.id);
  const rawText = JSON.stringify(raw);
  for (const v of [RESP.responsavel_nome, RESP.responsavel_cpf, RESP.responsavel_email]) assert.equal(rawText.includes(v), false, `"${v}" não fica em claro`);
  assert.equal(l.responsavel.nome, RESP.responsavel_nome);
  assert.equal(l.responsavel.cpf, RESP.responsavel_cpf);
  // editar sem mudar o responsável não registra mudança
  const e = L.updateLicensee(1, gestor, l.id, { nome_fantasia: 'SAL Parceira Norte 2', ...RESP });
  assert.equal(e.events[0].body.includes('responsavel'), false);
  const audits = JSON.stringify(db.prepare("SELECT * FROM audit_log WHERE action LIKE 'licenciamento.%'").all());
  const events = JSON.stringify(db.prepare('SELECT * FROM lic_events').all());
  for (const v of [RESP.responsavel_nome, RESP.responsavel_cpf, RESP.responsavel_email, '65999990000']) {
    assert.equal(audits.includes(v), false, 'audit sem dados pessoais');
    assert.equal(events.includes(v), false, 'histórico sem dados pessoais');
  }
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'licenciamento.licenciado_criado' AND entity_id = ?").get(String(l.id)));
  // CNPJ: válido e único; CPF inválido recusado
  assert.throws(() => L.createLicensee(1, gestor, { razao_social: 'X', cnpj: '11111111111111' }), (err) => err.code === 'CNPJ_INVALIDO');
  assert.throws(() => L.createLicensee(1, gestor, { razao_social: 'X', cnpj: raw.cnpj }), (err) => err.code === 'CNPJ_DUPLICADO');
  assert.throws(() => newLic(gestor, { responsavel_cpf: '12345678900' }), (err) => err.code === 'CPF_INVALIDO');
});

test('situação: ativar exige plano; suspender/encerrar exige motivo; plano em uso não arquiva; empresa acompanha', () => {
  const l = newLic(gestor);
  assert.throws(() => L.setStatus(1, gestor, l.id, { status: 'ativo' }), (e) => e.code === 'PLANO_OBRIGATORIO');
  const p = L.createPlan(1, gestor, { name: 'Plano situação', modules: ['frota'] });
  L.updateLicensee(1, gestor, l.id, { plan_id: p.id });
  const a = L.setStatus(1, gestor, l.id, { status: 'ativo' });
  assert.equal(a.status, 'ativo');
  assert.equal(db.prepare('SELECT active FROM companies WHERE id = ?').pluck().get(l.tenant_company_id), 1);
  assert.throws(() => L.setStatus(1, gestor, l.id, { status: 'suspenso' }), (e) => e.code === 'MOTIVO_OBRIGATORIO');
  assert.throws(() => L.archivePlan(1, gestor, p.id), (e) => e.code === 'PLANO_EM_USO');
  const s = L.setStatus(1, gestor, l.id, { status: 'suspenso', reason: 'teste' });
  assert.equal(s.status, 'suspenso');
  assert.equal(db.prepare('SELECT active FROM companies WHERE id = ?').pluck().get(l.tenant_company_id), 0);
  assert.ok(s.events.some((ev) => /Ativo → Suspenso/.test(ev.body)));
  assert.throws(() => L.setStatus(1, leitor, l.id, { status: 'ativo' }), (e) => e.status === 403);
});

test('território: duas licenças ATIVAS na mesma cidade geram aviso de conflito (acento e caixa não importam)', () => {
  const p = L.createPlan(1, gestor, { name: 'Plano território', modules: ['frota'] });
  const a = newLic(gestor, { plan_id: p.id, status: 'ativo' });
  const b = newLic(gestor, { plan_id: p.id });
  const r1 = L.addTerritory(1, gestor, a.id, { cidade: 'Cuiabá', uf: 'MT' });
  assert.deepEqual(r1.warnings, []);
  assert.throws(() => L.addTerritory(1, gestor, a.id, { cidade: 'cuiaba', uf: 'mt' }), (e) => e.code === 'TERRITORIO_REPETIDO');
  assert.throws(() => L.addTerritory(1, gestor, a.id, { cidade: 'X', uf: 'ZZ' }), (e) => e.code === 'UF_INVALIDA');
  // b ainda em prospecção: avisa, mas não é conflito
  const r2 = L.addTerritory(1, gestor, b.id, { cidade: '  CUIABA ', uf: 'MT' });
  assert.equal(r2.warnings.length, 1);
  assert.equal(r2.conflict, false);
  assert.equal(L.listTerritories(1, leitor).list.find((c) => c.uf === 'MT' && /cuiab/i.test(c.cidade)).conflict, false);
  // ativando b: conflito
  const act = L.setStatus(1, gestor, b.id, { status: 'ativo' });
  assert.equal(act.conflicts.length, 1);
  assert.match(act.warnings[0], /Conflito de território/);
  const t = L.listTerritories(1, leitor);
  const city = t.list.find((c) => c.uf === 'MT' && /cuiab/i.test(c.cidade));
  assert.equal(city.conflict, true);
  assert.equal(city.ativos, 2);
  assert.ok(L.summary(1, leitor).conflitos_territorio >= 1);
  // outra UF com o mesmo nome não conflita
  L.addTerritory(1, gestor, a.id, { cidade: 'Santa Rita', uf: 'MG' });
  L.addTerritory(1, gestor, b.id, { cidade: 'Santa Rita', uf: 'PB' });
  assert.equal(L.listTerritories(1, leitor).list.filter((c) => c.cidade === 'Santa Rita').every((c) => !c.conflict), true);
  // remover (sem apagar) resolve o conflito
  const terr = db.prepare("SELECT id FROM lic_territories WHERE licensee_id = ? AND uf = 'MT'").pluck().get(b.id);
  L.removeTerritory(1, gestor, terr);
  assert.equal(L.licenseeDetail(1, leitor, b.id).conflicts.length, 0);
  assert.equal(db.prepare('SELECT status FROM lic_territories WHERE id = ?').pluck().get(terr), 'removido');
});

test('limites e indicadores: uso da empresa do licenciado × plano (somente leitura) e módulos do plano', () => {
  const p = L.createPlan(1, gestor, { name: 'Plano limite', modules: ['frota', 'crm'], max_users: '1', max_vehicles: '2', max_units: '' });
  const l = newLic(gestor, { plan_id: p.id, status: 'ativo' });
  const tid = l.tenant_company_id;
  db.prepare("INSERT INTO users (name, username, password_hash, role, company_id) VALUES ('T1', 'lic_t1', 'x', 'agent', ?), ('T2', 'lic_t2', 'x', 'agent', ?)").run(tid, tid);
  const ins = db.prepare("INSERT INTO fleet_vehicles (company_id, plate, status, created_at, updated_at) VALUES (?, ?, ?, 0, 0)");
  ins.run(tid, 'LIC1A11', 'disponivel'); ins.run(tid, 'LIC1A12', 'vendido');
  db.prepare("INSERT INTO units (company_id, name, created_at, updated_at) VALUES (?, 'Unidade L', 0, 0)").run(tid);
  const ind = L.indicators(1, leitor).list.find((x) => x.id === l.id);
  assert.deepEqual(ind.limits.users, { used: 2, max: 1, over: true, at_limit: true });
  assert.deepEqual(ind.limits.vehicles, { used: 1, max: 2, over: false, at_limit: false }, 'vendido não conta');
  assert.equal(ind.limits.units.max, null, 'limite vazio = não definido');
  assert.equal(ind.limits.units.over, false);
  assert.ok(L.indicators(1, leitor).over >= 1);
  // módulos do plano gravados na empresa do licenciado (relatório para o bloqueio futuro)
  assert.equal(L.moduleAllowed(tid, 'frota'), true);
  assert.equal(L.moduleAllowed(tid, 'financeiro'), false);
  assert.equal(L.moduleAllowed(1, 'financeiro'), true, 'a matriz tem tudo');
  assert.equal(L.moduleAllowed(2, 'financeiro'), true, 'empresa que não é licenciada tem tudo');
  L.updatePlan(1, gestor, p.id, { modules: ['frota', 'crm', 'financeiro'] });
  assert.equal(L.moduleAllowed(tid, 'financeiro'), true, 'mudança no plano propaga');
  L.setStatus(1, gestor, l.id, { status: 'suspenso', reason: 'inadimplência (teste)' });
  assert.equal(L.moduleAllowed(tid, 'frota'), false, 'suspenso: nenhum módulo');
});

test('isolamento: matriz e licenciados não veem dados uns dos outros nos módulos; licenciado não usa o licenciamento', async () => {
  const p = L.createPlan(1, gestor, { name: 'Plano isolamento', modules: ['frota'] });
  const a = newLic(gestor, { plan_id: p.id, status: 'ativo' });
  const b = newLic(gestor, { plan_id: p.id, status: 'ativo' });
  const ins = db.prepare("INSERT INTO fleet_vehicles (company_id, plate, status, created_at, updated_at) VALUES (?, ?, 'disponivel', 0, 0)");
  ins.run(1, 'MAT0A01'); ins.run(a.tenant_company_id, 'LCA0A01'); ins.run(b.tenant_company_id, 'LCB0A01');
  const plates = (cid) => frota.listVehicles(cid).map((v) => v.plate);
  assert.deepEqual(plates(a.tenant_company_id), ['LCA0A01']);
  assert.deepEqual(plates(b.tenant_company_id), ['LCB0A01']);
  assert.equal(plates(1).includes('LCA0A01') || plates(1).includes('LCB0A01'), false);
  // um administrador da empresa do licenciado (quando existir login) não abre o licenciamento
  const licAdmin = U(9001, 'admin', a.tenant_company_id);
  assert.throws(() => L.listLicensees(1, licAdmin), (e) => e.status === 403);
  assert.throws(() => L.licenseeDetail(1, licAdmin, b.id), (e) => e.status === 403);
  assert.throws(() => L.summary(a.tenant_company_id, lion), (e) => e.status === 403);
  // registros do licenciamento só existem na matriz
  assert.throws(() => L.licenseeDetail(a.tenant_company_id, superA, b.id), (e) => e.status === 404);
});

test('documentos: cifrados no disco, na pasta do backup, só quem vê o licenciamento abre; arquivar sem apagar', async () => {
  const back = await import('../src/backup-arquivos.js');
  assert.ok(back.FOLDERS.some((f) => f.dir === 'licenciamento' && f.cifrado));
  const l = newLic(gestor);
  assert.throws(() => L.addDocument(1, gestor, l.id, { title: 'Sem arquivo' }, null), (e) => e.code === 'ARQUIVO_OBRIGATORIO');
  assert.throws(() => L.addDocument(1, gestor, l.id, { title: 'Texto' }, { buffer: Buffer.from('texto qualquer'), originalname: 'a.txt' }), (e) => e.code === 'ARQUIVO_INVALIDO');
  const fd = new FormData();
  fd.append('title', 'Contrato assinado');
  fd.append('file', new Blob([PDF], { type: 'application/pdf' }), 'contrato.pdf');
  const up = await call('POST', `/api/licenciamento/licenciados/${l.id}/documentos`, 3, fd);
  assert.equal(up.status, 200, up.text);
  const row = db.prepare('SELECT * FROM lic_documents WHERE id = ?').get(up.data.id);
  const disk = fs.readFileSync(path.join(process.env.DATA_DIR, 'licenciamento', row.file));
  assert.equal(disk.includes(Buffer.from('CONTRATO-SECRETO')), false, 'cifrado no disco');
  const ok = await call('GET', `/api/licenciamento/documentos/${row.id}/arquivo`, 4);
  assert.equal(ok.status, 200);
  assert.ok(ok.text.includes('CONTRATO-SECRETO'));
  assert.equal((await call('GET', `/api/licenciamento/documentos/${row.id}/arquivo`, 5)).status, 403);
  assert.equal((await call('GET', `/api/licenciamento/documentos/${row.id}/arquivo`, 2)).status, 403);
  L.archiveDocument(1, gestor, row.id);
  assert.equal(db.prepare('SELECT status FROM lic_documents WHERE id = ?').pluck().get(row.id), 'arquivado');
  assert.ok(fs.existsSync(path.join(process.env.DATA_DIR, 'licenciamento', row.file)), 'arquivo mantido');
});
