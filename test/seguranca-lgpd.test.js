// SAL SECURITY (migração 093): pedidos LGPD do titular (prazo legal × interno, identidade, resposta, anonimização
// pelo CRM), isolamento entre empresas, permissões e o Lion fora de tudo. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-seglgpd-'));

let db, seg, perms, tenancy;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1 } };
const admin2 = { type: 'user', user: { id: 50, name: 'Admin 2', role: 'admin', company_id: 2 } };
const dpo = { type: 'user', user: { id: 2, name: 'Encarregada', role: 'agent', company_id: 1, permissions: '["lgpd.atender"]' } };
const agent = { type: 'user', user: { id: 3, name: 'Atendente', role: 'agent', company_id: 1, permissions: '[]' } };
const lion = { type: 'lion' };
let customerId;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  seg = await import('../src/seguranca.js');
  perms = await import('../src/core/permissions.js');
  tenancy = await import('../src/core/tenancy.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (2, 'Encarregada', 'enc', 'x', 'agent', 1, '[\"lgpd.atender\"]')").run();
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (3, 'Atendente', 'at', 'x', 'agent', 1)").run();
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (50, 'Admin 2', 'adm2', 'x', 'admin', 2)").run();
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (51, 'Caio Outra', 'caio2', 'x', 'agent', 2)").run();
  const t = Math.floor(Date.now() / 1000);
  customerId = Number(db.prepare("INSERT INTO customers (company_id, name, doc, phone, email, created_at, updated_at) VALUES (1, 'Maria Titular', '52998224725', '5565999990000', 'maria@exemplo.com', ?, ?)").run(t, t).lastInsertRowid);
});

test('o Lion nunca tem as permissões novas; atendente comum também não', () => {
  for (const p of ['seguranca.ver', 'lgpd.atender']) {
    assert.ok(perms.HUMAN_ONLY.has(p), p);
    assert.equal(perms.can(lion, p), false);
    assert.equal(perms.can(agent, p), false);
    assert.equal(perms.can(admin, p), true);
  }
  assert.throws(() => seg.lgpdList(1, lion, {}), { status: 403 });
  assert.throws(() => seg.auditList(1, lion, {}), { status: 403 });
  assert.throws(() => seg.accessMatrix(1, agent), { status: 403 });
  assert.throws(() => seg.lgpdCreate(1, agent, { tipo: 'acesso', titular_nome: 'X', canal: 'email' }), { status: 403 });
});

test('pedido de ACESSO: prazo legal de 15 dias (art. 19, II); CORREÇÃO: prazo interno configurável', () => {
  const a = seg.lgpdCreate(1, dpo, { tipo: 'acesso', titular_nome: 'Maria Titular', titular_doc: '529.982.247-25', canal: 'whatsapp', recebido_em: '2026-12-01', customer_id: customerId });
  assert.equal(a.code, 'LGPD-0001');
  assert.equal(a.prazo, '2026-12-16'); assert.equal(a.prazo_base, 'legal_art19');
  assert.equal(a.titular_doc_final, '4725', 'guarda só os 4 últimos dígitos');
  assert.equal(a.vencido, true, 'recebido em 01/12, hoje (19/12) já passou');
  seg.savePolicy(1, admin, { lgpd_prazo_interno_dias: 10 });
  const c = seg.lgpdCreate(1, dpo, { tipo: 'correcao', titular_nome: 'Maria Titular', canal: 'email', recebido_em: '2026-12-01' });
  assert.equal(c.prazo, '2026-12-11'); assert.equal(c.prazo_base, 'interno');
  assert.match(c.prazo_label, /interno/);
  assert.throws(() => seg.lgpdCreate(1, dpo, { tipo: 'xx', titular_nome: 'M', canal: 'email' }), { code: 'TIPO_INVALIDO' });
  assert.throws(() => seg.lgpdCreate(1, dpo, { tipo: 'acesso', titular_nome: 'M', canal: 'email', recebido_em: '2099-01-01' }), { code: 'DATA_INVALIDA' });
  assert.throws(() => seg.lgpdCreate(1, dpo, { tipo: 'acesso', titular_nome: 'M', canal: 'email', customer_id: 99999 }), { code: 'CLIENTE_INVALIDO' });
  assert.equal(seg.lgpdSummary(1, dpo).abertos, 2);
});

test('concluir exige identidade conferida e resposta; indeferir exige as razões (art. 18, § 4º); encerrado só aceita nota', () => {
  const id = seg.lgpdList(1, dpo, { tipo: 'acesso' })[0].id;
  assert.throws(() => seg.lgpdUpdate(1, dpo, id, { status: 'atendido', resposta: 'Enviado o relatório' }), { code: 'IDENTIDADE' });
  assert.throws(() => seg.lgpdUpdate(1, dpo, id, { identidade_conferida: true }), { code: 'NOTA_OBRIGATORIA' });
  seg.lgpdUpdate(1, dpo, id, { identidade_conferida: true, identidade_nota: 'Documento com foto pelo WhatsApp do cadastro', responsavel_id: 2 });
  assert.throws(() => seg.lgpdUpdate(1, dpo, id, { status: 'atendido' }), { code: 'RESPOSTA_OBRIGATORIA' });
  const done = seg.lgpdUpdate(1, dpo, id, { status: 'atendido', resposta: 'Relatório do titular enviado por e-mail em 10/12' });
  assert.equal(done.status, 'atendido'); assert.equal(done.vencido, false); assert.ok(done.concluido_em);
  assert.ok(done.eventos.length >= 3);
  assert.throws(() => seg.lgpdUpdate(1, dpo, id, { resposta: 'outra' }), { code: 'PEDIDO_ENCERRADO' });
  seg.lgpdUpdate(1, dpo, id, { nota: 'Titular confirmou o recebimento' });
  const c = seg.lgpdList(1, dpo, { tipo: 'correcao' })[0];
  assert.throws(() => seg.lgpdUpdate(1, dpo, c.id, { status: 'indeferido' }), { code: 'RESPOSTA_OBRIGATORIA' });
  assert.throws(() => seg.lgpdUpdate(1, dpo, c.id, { responsavel_id: 51 }), { status: 404 }, 'responsável de outra empresa');
});

test('anonimização pelo pedido: só administrador, com cliente ligado, identidade conferida e confirmação (ação do CRM)', async () => {
  const p = seg.lgpdCreate(1, dpo, { tipo: 'eliminacao', titular_nome: 'Maria Titular', canal: 'presencial', customer_id: customerId });
  await assert.rejects(seg.lgpdAnonymize(1, dpo, p.id, { confirm: true }), { status: 403 });
  await assert.rejects(seg.lgpdAnonymize(1, admin, p.id, { confirm: true }), { code: 'IDENTIDADE' });
  seg.lgpdUpdate(1, dpo, p.id, { identidade_conferida: true, identidade_nota: 'RG conferido no balcão' });
  await assert.rejects(seg.lgpdAnonymize(1, admin, p.id, {}), { code: 'CONFIRMAR' });
  const r = await seg.lgpdAnonymize(1, admin, p.id, { confirm: true });
  assert.ok(r.eventos.some((e) => e.kind === 'anonimizado'));
  const c = db.prepare('SELECT name, doc, phone, anonymized_at FROM customers WHERE id = ?').get(customerId);
  assert.ok(c.anonymized_at); assert.equal(c.doc, null); assert.match(c.name, /anonimizado/);
  const acesso = seg.lgpdCreate(1, dpo, { tipo: 'acesso', titular_nome: 'Outro', canal: 'email' });
  await assert.rejects(seg.lgpdAnonymize(1, admin, acesso.id, { confirm: true }), { code: 'TIPO' });
});

test('isolamento: outra empresa não vê pedidos, auditoria, sessões nem usuários da empresa 1', () => {
  assert.equal(seg.lgpdList(2, admin2, {}).length, 0);
  const id = seg.lgpdList(1, dpo, {})[0].id;
  assert.throws(() => seg.lgpdGet(2, admin2, id), { status: 404 });
  assert.throws(() => seg.lgpdUpdate(2, admin2, id, { nota: 'x' }), { status: 404 });
  tenancy.audit(2, { type: 'user', id: 50 }, 'teste.outra_empresa', 'x', 1, {});
  assert.ok(seg.auditList(1, admin, {}).list.every((a) => a.action !== 'teste.outra_empresa'));
  assert.equal(seg.auditList(2, admin2, { acao: 'outra_empresa' }).total, 1);
  assert.throws(() => seg.applyProfile(2, admin2, 3, 'gestor'), { status: 404 });
  assert.throws(() => seg.applyProfile(1, admin, 51, 'gestor'), { status: 404 });
  assert.throws(() => seg.unlockUser(2, admin2, 3), { status: 404 });
  assert.ok(seg.accessMatrix(2, admin2).users.every((u) => u.id === 50 || u.id === 51));
  const fake = { user: admin2.user, headers: {} };
  assert.throws(() => seg.revokeTeam(2, admin2, fake, { user_id: 3 }), { status: 404 });
});

test('política: valores fora da faixa recusados, só administrador muda, fica na auditoria; senha nova segue o mínimo', () => {
  assert.throws(() => seg.savePolicy(1, dpo, { senha_min: 10 }), { status: 403 });
  assert.throws(() => seg.savePolicy(1, admin, { senha_min: 3 }), { code: 'VALOR_INVALIDO' });
  assert.throws(() => seg.savePolicy(1, admin, { tentativas: 50 }), { code: 'VALOR_INVALIDO' });
  seg.savePolicy(1, admin, { senha_min: 12 });
  assert.throws(() => seg.validatePassword('curta-dez!', { companyId: 1 }), { code: 'SENHA_CURTA' });
  assert.ok(seg.validatePassword('uma frase boa 2026', { companyId: 1 }));
  assert.ok(seg.validatePassword('outra-senha-7', { companyId: 2 }), 'cada empresa tem a sua política (padrão 8)');
  assert.ok(seg.auditList(1, admin, { acao: 'seguranca.politica' }).total >= 1);
});

test('aparelho: rótulo legível e alerta pelo WhatsApp só quando ligado e com celular (falha não lança)', async () => {
  assert.equal(seg.deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'), 'Safari no iPhone');
  assert.equal(seg.deviceLabel(''), 'Aparelho desconhecido');
  const sent = [];
  seg.setWhatsappSender({ connected: () => true, send: async (phone, text) => { sent.push({ phone, text }); } });
  db.prepare("UPDATE users SET phone = '5565988887777' WHERE id = 3").run();
  const u = { id: 3, company_id: 1 };
  const req = (ua) => ({ headers: { 'user-agent': ua, 'x-forwarded-for': '200.1.2.3' }, socket: {} });
  assert.equal(seg.afterLogin(u, req('Firefox/120 Windows')).novo, false, 'primeiro login não alerta');
  const r1 = seg.afterLogin(u, req('Mozilla (Linux; Android 14) Chrome/120'));
  assert.equal(r1.novo, true); assert.equal(r1.promise, undefined, 'alerta desligado por padrão: nada enviado');
  seg.savePolicy(1, admin, { alerta_login: true });
  const r2 = seg.afterLogin(u, req('Mozilla (Macintosh; Mac OS X) Version/17 Safari/605'));
  assert.equal(await r2.promise, true);
  assert.equal(sent.length, 1); assert.equal(sent[0].phone, '5565988887777'); assert.match(sent[0].text, /Safari no Mac/); assert.match(sent[0].text, /200\.1\.2\.3/);
  assert.equal(seg.afterLogin(u, req('Mozilla (Macintosh; Mac OS X) Version/17 Safari/605')).novo, false, 'aparelho já conhecido');
  seg.setWhatsappSender({ connected: () => false });
  const r3 = seg.afterLogin(u, req('Mozilla (iPad) Safari/605'));
  assert.equal(await r3.promise, false);
  assert.equal(seg.auditList(1, admin, { acao: 'alerta_login_falhou' }).total, 1);
});
