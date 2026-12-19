// Empresas do grupo (CNPJs) e unidades (Missão M07): CNPJ, empresa padrão, carga inicial, regime por período,
// sócios, documentos com validade e arquivo cifrado, unidades e usuários, permissões e isolamento entre empresas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-empresas-'));
let db, m, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const gestor = U(2, 'agent', 1, '["empresas.gerenciar"]');
const atendente = U(3);
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  m = await import('../src/empresas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, c);
  // Servidor de teste com o roteador real; o "login" vem do cabeçalho x-user (só no teste).
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: gestor.user, 3: atendente.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/empresas', m.empresasRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/empresas`;
});
after(() => server?.close());

test('carga inicial: a empresa padrão da SAL vem dos dados do contrato (migração 010)', () => {
  const d = m.defaultEntity(1);
  assert.ok(d, 'existe empresa padrão na empresa 1');
  assert.equal(d.razao, 'SAL ALUGUEL DE CARROS LTDA');
  assert.equal(d.cnpj, '19226325000115');
  assert.equal(d.is_default, 1);
  assert.equal(m.listEntities(1).length, 1);
  assert.equal(m.defaultEntity(2), null, 'outra empresa não recebe a carga');
});

test('CNPJ válido e único por empresa; sempre exatamente uma padrão', () => {
  assert.throws(() => m.createEntity(1, admin, { razao: 'Filial Teste', cnpj: '11222333000182' }), { code: 'CNPJ' });
  assert.throws(() => m.createEntity(1, admin, { razao: 'X', cnpj: '11222333000181' }), { code: 'RAZAO' });
  assert.throws(() => m.createEntity(1, admin, { razao: 'Repetida', cnpj: '19.226.325/0001-15' }), { code: 'CNPJ_REPETIDO' });
  const b = m.createEntity(1, admin, { razao: 'SAL Locações Teste Ltda', fantasia: 'SAL Teste', cnpj: '11.222.333/0001-81', uf: 'mt', cep: '78000-000' });
  assert.equal(b.cnpj, '11222333000181');
  assert.equal(b.uf, 'MT');
  assert.equal(b.is_default, 0, 'a SAL continua padrão');
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM legal_entities WHERE company_id = 1 AND is_default = 1').get().n;
  assert.equal(count(), 1);
  m.updateEntity(1, admin, b.id, { is_default: true });
  assert.equal(count(), 1);
  assert.equal(m.defaultEntity(1).id, b.id);
  assert.throws(() => m.updateEntity(1, admin, b.id, { is_default: false }), { code: 'PADRAO' });
  assert.throws(() => m.updateEntity(1, admin, b.id, { active: false }), { code: 'PADRAO' });
  const sal = m.listEntities(1).find((e) => e.cnpj === '19226325000115');
  m.updateEntity(1, admin, sal.id, { is_default: true });
  assert.equal(m.defaultEntity(1).id, sal.id);
  assert.equal(count(), 1);
  m.updateEntity(1, admin, b.id, { active: false });
  assert.equal(m.listEntities(1).length, 1, 'inativa sai da lista');
  assert.equal(m.listEntities(1, { all: true }).length, 2);
  m.updateEntity(1, admin, b.id, { active: true });
  // mesmo CNPJ em outra empresa do sistema é permitido (cada uma tem o seu cadastro)
  const o = m.createEntity(2, outra, { razao: 'Outra Empresa Ltda', cnpj: '11222333000181' });
  assert.equal(o.is_default, 1, 'a primeira empresa cadastrada vira a padrão');
});

test('regime tributário por período (regimeAt)', () => {
  const e = m.listEntities(1).find((x) => x.cnpj === '11222333000181');
  assert.equal(m.regimeAt(e.id, '2025-06-01'), null);
  assert.throws(() => m.addRegime(1, admin, e.id, { regime: 'xx', valid_from: '2020-01-01' }), { code: 'REGIME' });
  assert.throws(() => m.addRegime(1, admin, e.id, { regime: 'simples' }), { code: 'VIGENCIA' });
  m.addRegime(1, admin, e.id, { regime: 'simples', valid_from: '2020-01-01' });
  const d = m.addRegime(1, gestor, e.id, { regime: 'presumido', valid_from: '2026-01-01', ibs_cbs_note: 'Acompanhar transição IBS/CBS' });
  assert.throws(() => m.addRegime(1, admin, e.id, { regime: 'real', valid_from: '2026-01-01' }), { code: 'VIGENCIA_REPETIDA' });
  assert.equal(m.regimeAt(e.id, '2019-12-31'), null);
  assert.equal(m.regimeAt(e.id, '2020-01-01'), 'simples');
  assert.equal(m.regimeAt(e.id, '2025-12-31'), 'simples');
  assert.equal(m.regimeAt(e.id, '2026-01-01'), 'presumido');
  assert.equal(m.regimeAt(e.id, '2030-05-10'), 'presumido');
  assert.deepEqual(d.regimes.map((r) => r.regime), ['presumido', 'simples']);
  assert.equal(d.regimes[0].ibs_cbs_note, 'Acompanhar transição IBS/CBS');
  const r = m.removeRegime(1, admin, e.id, d.regimes[0].id);
  assert.equal(r.regimes.length, 1);
  assert.equal(m.regimeAt(e.id, '2030-05-10'), 'simples');
});

test('quadro societário: CPF/CNPJ válido, qualificação, soma das participações até 100%', () => {
  const e = m.listEntities(1).find((x) => x.cnpj === '11222333000181');
  assert.throws(() => m.addPartner(1, admin, e.id, { name: 'Fulano de Tal', doc: '52998224724', share_pct: 10 }), { code: 'DOCUMENTO' });
  assert.throws(() => m.addPartner(1, admin, e.id, { name: 'Fulano de Tal', doc: '52998224725', role: 'xx' }), { code: 'QUALIFICACAO' });
  assert.throws(() => m.addPartner(1, admin, e.id, { name: 'Fulano de Tal', doc: '52998224725', share_pct: 120 }), { code: 'PARTICIPACAO' });
  let d = m.addPartner(1, admin, e.id, { name: 'Sócia Exemplo', doc: '529.982.247-25', role: 'socio_administrador', share_pct: '60', since: '2015-03-01' });
  d = m.addPartner(1, admin, e.id, { name: 'Holding Exemplo Ltda', doc: '11222333000181', role: 'socio', share_pct: 40 });
  assert.equal(d.share_sum, 100);
  assert.throws(() => m.addPartner(1, admin, e.id, { name: 'Outro Sócio', doc: '52998224725', share_pct: 0.5 }), { code: 'PARTICIPACAO_SOMA' });
  const proc = m.addPartner(1, admin, e.id, { name: 'Procurador Exemplo', doc: '52998224725', role: 'procurador' });
  assert.equal(proc.partners.length, 3, 'procurador sem participação entra');
  const holding = d.partners.find((p) => p.doc === '11222333000181');
  assert.throws(() => m.updatePartner(1, admin, e.id, holding.id, { share_pct: 41 }), { code: 'PARTICIPACAO_SOMA' });
  d = m.updatePartner(1, admin, e.id, holding.id, { active: false, until: '2026-06-30' });
  assert.equal(d.share_sum, 60, 'desativado não conta');
  assert.throws(() => m.updatePartner(1, admin, e.id, holding.id, { since: '2027-01-01' }), { code: 'DATA' });
  d = m.addPartner(1, admin, e.id, { name: 'Nova Sócia', doc: '52998224725', share_pct: 40 });
  assert.equal(d.share_sum, 100);
  assert.throws(() => m.updatePartner(1, admin, e.id, holding.id, { active: true }), { code: 'PARTICIPACAO_SOMA' }, 'reativar estouraria 100%');
});

test('documentos: validade, lista de vencendo/vencidos, arquivo cifrado no disco', () => {
  const e = m.listEntities(1).find((x) => x.cnpj === '11222333000181');
  const day = m.today();
  assert.throws(() => m.addDocument(1, admin, e.id, { type: 'xx' }), { code: 'TIPO' });
  assert.throws(() => m.addDocument(1, admin, e.id, { type: 'alvara', issued_at: '2026-01-10', expires_at: '2026-01-01' }), { code: 'VALIDADE' });
  assert.throws(() => m.addDocument(1, admin, e.id, { type: 'alvara' }, { buffer: Buffer.from('MZ executavel'), originalname: 'x.exe' }), { code: 'ARQUIVO_INVALIDO' });
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('contrato-social-secreto '.repeat(30))]);
  let d = m.addDocument(1, admin, e.id, { type: 'contrato_social', number: '123', issued_at: '2015-03-01' }, { buffer: pdf, originalname: 'contrato.pdf' });
  m.addDocument(1, admin, e.id, { type: 'alvara', number: 'A-1', expires_at: addDays(day, -1) });
  m.addDocument(1, admin, e.id, { type: 'certificado_digital', expires_at: addDays(day, 10) });
  d = m.addDocument(1, admin, e.id, { type: 'procuracao', expires_at: addDays(day, 90) });
  const st = Object.fromEntries(d.documents.map((x) => [x.type, x.status]));
  assert.deepEqual(st, { contrato_social: 'sem_validade', alvara: 'vencido', certificado_digital: 'vencendo', procuracao: 'ok' });
  const exp = m.documentsExpiring(1);
  assert.deepEqual(exp.map((x) => [x.type, x.status]), [['alvara', 'vencido'], ['certificado_digital', 'vencendo']]);
  assert.equal(m.documentsExpiring(1, 120).length, 3);
  assert.deepEqual(m.documentsExpiring(2), []);
  const s = m.companySummary(1);
  assert.equal(s.documentos_vencendo, 2);
  assert.equal(s.documentos_vencidos, 1);
  const doc = d.documents.find((x) => x.type === 'contrato_social');
  assert.equal(doc.has_file, true);
  assert.equal(doc.file_name, 'contrato.pdf');
  const stored = db.prepare('SELECT file FROM entity_documents WHERE id = ?').get(doc.id).file;
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'empresas', stored));
  assert.ok(!raw.includes(Buffer.from('contrato-social-secreto')), 'cifrado no disco');
  assert.deepEqual(m.readDocumentFile(1, admin, doc.id).buffer, pdf);
  assert.throws(() => m.readDocumentFile(2, outra, doc.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.readDocumentFile(1, atendente, doc.id), { code: 'SEM_PERMISSAO' });
  // empresa inativa não aparece nos vencimentos
  m.updateEntity(1, admin, e.id, { active: false });
  assert.deepEqual(m.documentsExpiring(1), []);
  m.updateEntity(1, admin, e.id, { active: true });
  // alterar e excluir
  const alv = d.documents.find((x) => x.type === 'alvara');
  d = m.updateDocument(1, admin, alv.id, { expires_at: addDays(day, 365) });
  assert.equal(d.documents.find((x) => x.id === alv.id).status, 'ok');
  d = m.removeDocument(1, admin, alv.id);
  assert.ok(!d.documents.some((x) => x.id === alv.id));
  assert.ok(db.prepare('SELECT archived_at FROM entity_documents WHERE id = ?').get(alv.id).archived_at, 'arquivado, não apagado');
});

test('unidades e usuários por unidade', () => {
  const e = m.listEntities(1).find((x) => x.cnpj === '11222333000181');
  assert.throws(() => m.createUnit(1, admin, { name: 'X' }), { code: 'NOME' });
  assert.throws(() => m.createUnit(1, admin, { name: 'Várzea Grande', entity_id: 99999 }), { code: 'NAO_ENCONTRADO' });
  const o = m.listEntities(2)[0];
  assert.throws(() => m.createUnit(1, admin, { name: 'Várzea Grande', entity_id: o.id }), { code: 'NAO_ENCONTRADO' }, 'empresa de outro sistema');
  const vg = m.createUnit(1, admin, { name: 'Várzea Grande', code: 'vg', uf: 'MT', entity_id: e.id, user_ids: [2, 3] });
  assert.equal(vg.code, 'VG');
  assert.deepEqual(vg.user_ids.sort(), [2, 3]);
  assert.throws(() => m.createUnit(1, admin, { name: 'Outra VG', code: 'VG' }), { code: 'CODIGO_REPETIDO' });
  const cba = m.createUnit(1, gestor, { name: 'Cuiabá', code: 'CBA' });
  m.setUnitUsers(1, admin, cba.id, [3]);
  assert.deepEqual(m.unitsOf(3).map((x) => x.code), ['CBA', 'VG']);
  assert.deepEqual(m.unitsOf(2).map((x) => x.code), ['VG']);
  assert.throws(() => m.setUnitUsers(1, admin, cba.id, [5]), { code: 'USUARIO' }, 'usuário de outra empresa');
  m.updateUnit(1, admin, cba.id, { active: false });
  assert.deepEqual(m.unitsOf(3).map((x) => x.code), ['VG'], 'unidade inativa não conta');
  const list = m.listUnits(1);
  assert.equal(list.length, 2);
  assert.equal(list.find((x) => x.id === vg.id).entity_razao, 'SAL Locações Teste Ltda');
  assert.deepEqual(m.listUnits(2), []);
  const det = m.entityDetail(1, admin, e.id);
  assert.deepEqual(det.units.map((x) => x.name), ['Várzea Grande']);
});

test('permissões: atendente sem empresas.gerenciar e Lion são barrados; meta é para todo funcionário', () => {
  const e = m.defaultEntity(1);
  assert.throws(() => m.createEntity(1, atendente, { razao: 'Nova Ltda', cnpj: '11444777000161' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => m.updateEntity(1, atendente, e.id, { fantasia: 'x' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => m.entityDetail(1, atendente, e.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => m.addPartner(1, atendente, e.id, { name: 'Fulano', doc: '52998224725' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => m.addDocument(1, atendente, e.id, { type: 'outro' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => m.addRegime(1, atendente, e.id, { regime: 'real', valid_from: '2027-01-01' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => m.createUnit(1, atendente, { name: 'Nova' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => m.setUnitUsers(1, atendente, m.listUnits(1)[0].id, [3]), { code: 'SEM_PERMISSAO' });
  for (const fn of [() => m.createEntity(1, lion, { razao: 'Nova Ltda', cnpj: '11444777000161' }), () => m.entityDetail(1, lion, e.id), () => m.meta(1, lion), () => m.createUnit(1, lion, { name: 'Nova' })]) {
    assert.throws(fn, { code: 'SEM_PERMISSAO' });
  }
  const meta = m.meta(1, atendente);
  assert.equal(meta.can_manage, false);
  assert.ok(meta.entities.some((x) => x.is_default));
  assert.deepEqual(meta.my_units.length, 1);
  assert.equal(m.meta(1, gestor).can_manage, true);
  assert.ok(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'empresa.%' OR action LIKE 'unidade.%'").get().n > 5, 'auditoria registrada');
});

test('isolamento: a empresa 2 não lê nem altera empresas, unidades e documentos da empresa 1', () => {
  const e = m.listEntities(1).find((x) => x.cnpj === '11222333000181');
  const un = m.listUnits(1)[0];
  const docId = db.prepare('SELECT id FROM entity_documents WHERE entity_id = ? LIMIT 1').get(e.id).id;
  assert.throws(() => m.entityById(2, e.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.entityDetail(2, outra, e.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.updateEntity(2, outra, e.id, { razao: 'Invadida' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.addPartner(2, outra, e.id, { name: 'Invasor', doc: '52998224725' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.addRegime(2, outra, e.id, { regime: 'real', valid_from: '2027-01-01' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.updateDocument(2, outra, docId, { note: 'x' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.removeDocument(2, outra, docId), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.updateUnit(2, outra, un.id, { name: 'Invadida' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.setUnitUsers(2, outra, un.id, [5]), { code: 'NAO_ENCONTRADO' });
  assert.ok(!m.listEntities(2).some((x) => x.id === e.id));
  assert.equal(m.entityById(1, e.id).razao, 'SAL Locações Teste Ltda');
});

test('API HTTP: permissões, download do arquivo original e isolamento', async () => {
  const call = (u, url, opts = {}) => fetch(`${base}${url}`, { ...opts, headers: { 'x-user': String(u), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });
  let r = await call(3, '/meta');
  assert.equal(r.status, 200);
  assert.equal((await r.json()).can_manage, false);
  r = await call(3, '/');
  assert.equal(r.status, 403);
  assert.equal((await r.json()).code, 'SEM_PERMISSAO');
  r = await call(3, '/', { method: 'POST', body: JSON.stringify({ razao: 'Nova Ltda', cnpj: '11444777000161' }) });
  assert.equal(r.status, 403);
  r = await call(2, '/', { method: 'POST', body: JSON.stringify({ razao: 'Nova Ltda', cnpj: '11444777000161' }) });
  assert.equal(r.status, 200);
  const nova = await r.json();
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('alvara-http '.repeat(20))]);
  const fd = new FormData();
  fd.append('type', 'alvara'); fd.append('expires_at', addDays(m.today(), 5));
  fd.append('file', new Blob([pdf], { type: 'application/pdf' }), 'alvara.pdf');
  r = await call(2, `/${nova.id}/documentos`, { method: 'POST', body: fd });
  assert.equal(r.status, 200);
  const doc = (await r.json()).documents[0];
  assert.equal(doc.status, 'vencendo');
  r = await call(1, `/documentos/${doc.id}/arquivo`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), pdf);
  r = await call(3, `/documentos/${doc.id}/arquivo`);
  assert.equal(r.status, 403);
  r = await call(5, `/documentos/${doc.id}/arquivo`);
  assert.equal(r.status, 404); // 122: documento de outra empresa = não encontrado (antes respondia 400)
  r = await call(5, `/${nova.id}`);
  assert.equal((await r.json()).code, 'NAO_ENCONTRADO');
  r = await call(1, '/documentos/vencendo');
  assert.ok((await r.json()).list.some((x) => x.id === doc.id));
  r = await call(1, '/unidades');
  const u = await r.json();
  assert.ok(u.list.length >= 2 && u.users.every((x) => x.id !== 5), 'só usuários da própria empresa');
});

test('Painel do gestor: resumo de empresas só aparece para quem tem empresas cadastradas', async () => {
  const { dashboard } = await import('../src/lion/dashboard.js');
  const o = dashboard(1, {}).operacao;
  assert.ok(o.empresas, 'empresa 1 tem CNPJs');
  assert.ok(o.empresas.documentos_vencendo >= 1);
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (3, 'Sem CNPJ', 'sem-cnpj', 0)").run();
  assert.equal(dashboard(3, {}).operacao.empresas, null);
});
