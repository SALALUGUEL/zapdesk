// SAL CORE multiempresa rodada 2 (migração 111), funções: empresa ativa aplicada pela sessão só com acesso liberado,
// o Lion não troca empresa nem libera acesso (permissão só de pessoas), portão das rotas do atendimento, e as conversas
// (sem company_id) não vazam para outra empresa pelo CRM, pelo chat interno nem pelos avisos da fila. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-ativa-unit-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, A, perms, crm, docs, team;
const lion = { type: 'lion' };
const user = (id, role, company_id, extra = {}) => ({ id, name: `U${id}`, username: `u${id}`, role, company_id, permissions: '[]', ...extra });
const sess = (userId) => { const h = crypto.randomBytes(32).toString('hex'); db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(h, userId, Date.now()); return h; };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  A = await import('../src/core/empresa-ativa.js');
  perms = await import('../src/core/permissions.js');
  crm = await import('../src/crm/customers.js');
  docs = await import('../src/crm/documents.js');
  team = await import('../src/team.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, active, created_at) VALUES (2, 'B', 'b', 1, 0), (3, 'C', 'c', 1, 0)").run();
  for (const [id, role, cid] of [[10, 'admin', 1], [11, 'agent', 1], [20, 'admin', 2], [21, 'agent', 2]]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, cid);
  }
  db.prepare("INSERT OR IGNORE INTO chats (id, phone, name, status) VALUES ('5565988887777@s.whatsapp.net', '5565988887777', 'Conversa da SAL', 'fila')").run();
  db.prepare("INSERT OR IGNORE INTO messages (id, chat_id, from_me, type, media_file, media_name, ts) VALUES ('MID-1', '5565988887777@s.whatsapp.net', 0, 'document', 'arquivo.pdf', 'cnh.pdf', 1)").run();
  fs.writeFileSync(path.join(process.env.DATA_DIR, 'media', 'arquivo.pdf'), '%PDF-1.4 segredo');
});

test('permissão nova só de pessoas; o Lion não libera acesso nem troca empresa', () => {
  assert.ok(perms.PERMISSIONS['empresas.acessos']);
  assert.ok(perms.HUMAN_ONLY.has('empresas.acessos'));
  assert.equal(perms.can(lion, 'empresas.acessos'), false);
  assert.throws(() => A.liberar(lion, { user_id: 11, company_id: 2 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => A.listarAcessos(lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => A.retirar(lion, 11, 2), { code: 'SEM_PERMISSAO' });
  assert.throws(() => A.trocar(lion, 'x', 2), { code: 'SEM_PERMISSAO' });
  assert.equal(A.podeLiberar(lion), false);
  // atendente da principal e administrador de outra empresa também não
  assert.throws(() => A.liberar({ type: 'user', user: user(11, 'agent', 1) }, { user_id: 11, company_id: 2 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => A.liberar({ type: 'user', user: user(20, 'admin', 2) }, { user_id: 20, company_id: 1 }), { code: 'SEM_PERMISSAO' });
  assert.equal(db.prepare('SELECT COUNT(*) FROM user_companies').pluck().get(), 0);
});

test('empresa ativa vem da sessão e só vale com acesso liberado e empresa ativa', () => {
  const h = sess(11);
  const u = user(11, 'agent', 1, { permissions: '["financeiro.ver"]' });
  assert.equal(A.aplicarEmpresaAtiva(u, h).company_id, 1);
  // sessão apontando para empresa sem acesso (ex.: banco adulterado): ignora e limpa
  db.prepare('UPDATE sessions SET active_company_id = 2 WHERE token = ?').run(h);
  assert.equal(A.aplicarEmpresaAtiva(u, h).company_id, 1);
  assert.equal(db.prepare('SELECT active_company_id FROM sessions WHERE token = ?').pluck().get(h), null);
  assert.throws(() => A.trocar({ type: 'user', user: u }, h, 2), { status: 404 });
  A.liberar({ type: 'user', user: user(10, 'admin', 1) }, { user_id: 11, company_id: 2, role: 'admin' });
  A.trocar({ type: 'user', user: A.aplicarEmpresaAtiva(u, h) }, h, 2);
  const na2 = A.aplicarEmpresaAtiva(u, h);
  assert.equal(na2.company_id, 2); assert.equal(na2.home_company_id, 1); assert.equal(na2.role, 'admin');
  assert.equal(na2.permissions, '[]', 'permissões avulsas ficam na empresa de origem');
  assert.equal(na2.atendimento, false);
  // empresa desativada: volta para a origem
  db.prepare('UPDATE companies SET active = 0 WHERE id = 2').run();
  assert.equal(A.aplicarEmpresaAtiva(u, h).company_id, 1);
  db.prepare('UPDATE companies SET active = 1 WHERE id = 2').run();
  // superadmin não leva o "super" para outra empresa
  const sa = user(10, 'admin', 1, { is_superadmin: 1 });
  A.liberar({ type: 'user', user: user(10, 'admin', 1) }, { user_id: 10, company_id: 3, role: 'agent' });
  const hs = sess(10);
  A.trocar({ type: 'user', user: sa }, hs, 3);
  const s3 = A.aplicarEmpresaAtiva(sa, hs);
  assert.equal(s3.company_id, 3); assert.equal(s3.is_superadmin, 0); assert.equal(s3.role, 'agent');
  assert.equal(A.podeLiberar({ type: 'user', user: s3 }), false);
});

test('usuário de empresa inativa não entra; a principal sempre entra', () => {
  assert.equal(A.contaLiberada(user(10, 'admin', 1)), true);
  db.prepare('UPDATE companies SET active = 0 WHERE id = 3').run();
  assert.equal(A.contaLiberada(user(99, 'agent', 3)), false);
  assert.equal(A.aplicarEmpresaAtiva(user(99, 'agent', 3), null), null);
  db.prepare('UPDATE companies SET active = 1 WHERE id = 3').run();
});

test('portão do atendimento: rotas das conversas só com a empresa principal ativa', () => {
  for (const u of ['/api/chats', '/api/chats?filter=fila', '/api/chats/x/messages', '/api/settings', '/api/backup/download', '/api/team/geral', '/api/reports.csv', '/api/media-key', '/api/me/presence'])
    assert.equal(A.rotaDoAtendimento(u), true, u);
  for (const u of ['/api/users', '/api/me', '/api/frota/veiculos', '/api/crm/customers', '/api/empresa-ativa', '/api/chatsx', '/api/teams'])
    assert.equal(A.rotaDoAtendimento(u), false, u);
  assert.equal(A.foraDoAtendimento(user(20, 'admin', 2), '/api/chats'), true);
  assert.equal(A.foraDoAtendimento(user(10, 'admin', 1), '/api/chats'), false);
  assert.equal(A.foraDoAtendimento(user(20, 'admin', 2), '/api/frota/veiculos'), false);
});

test('CRM da outra empresa não puxa conversa, mensagem nem arquivo da empresa principal', () => {
  const b = { type: 'user', user: user(20, 'admin', 2) };
  assert.equal(crm.importFromChats(2, b), 0);
  assert.equal(db.prepare('SELECT COUNT(*) FROM customers WHERE company_id = 2').pluck().get(), 0);
  const c = crm.createCustomer(2, b, { name: 'Cliente da B', phone: '5565988887777' });
  const det = crm.customerDetail(2, c.id ?? c);
  assert.deepEqual(det.chats, [], 'mesmo telefone: a ficha da B não mostra a conversa da principal');
  assert.throws(() => docs.saveFromMessage(2, b, c.id ?? c, 'MID-1', 'cnh'), { code: 'NAO_ENCONTRADO' });
  // na principal continua funcionando
  const a = { type: 'user', user: user(10, 'admin', 1) };
  const c1 = crm.customerForChat(1, a, db.prepare('SELECT * FROM chats WHERE id = ?').get('5565988887777@s.whatsapp.net'));
  assert.equal(crm.customerDetail(1, c1.id).chats.length, 1);
});

test('chat interno e avisos da fila ficam na empresa principal', () => {
  const geral = team.members('geral', 10);
  assert.ok(geral.includes(10) && geral.includes(11));
  assert.ok(!geral.includes(20) && !geral.includes(21), 'equipe do licenciado fora do canal geral da principal');
  assert.ok(!team.channels(10).some((ch) => ch.user_id === 20), 'nem na lista de conversas diretas');
});
