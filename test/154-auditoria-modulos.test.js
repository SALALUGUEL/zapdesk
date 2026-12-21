// Frente 154 (auditoria final): cobre linhas do catálogo que estavam ✅ sem teste automatizado próprio.
// - Tarefas: vínculo com cliente/placa/contrato e a lista filtrada pelo vínculo (atalhos "data-tk-new" de Frota,
//   Clientes e Contratos abrem essa lista).
// - Setores (tabela antiga, da empresa principal) não aparecem para a empresa de um licenciado (correção 154).
// - LGPD art. 37: registro de acesso a dados pessoais (uma vez a cada 30 min por pessoa/registro, na empresa certa).
// - Relatório do atendimento (src/reports.js): totais e filtro por atendente.
// - Chat interno: canal geral só com a equipe da empresa principal; conversa direta só para os dois participantes.
// - IA de sugestão/resumo: sem conversa, erro claro e nenhuma chamada externa; sem chave, IA desligada.
// - Lion: nenhuma permissão só-humana é concedida ao ator Lion (todas as do HUMAN_ONLY, inclusive as acrescentadas).
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-154-modulos-'));
delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
let db, M;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin'); const ana = U(2); const beto = U(3); const grupo = U(4, 'admin', 2); const licenciado = U(5, 'admin', 3);

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  M = {
    tar: await import('../src/tarefas.js'),
    rh: await import('../src/rh.js'),
    qa: await import('../src/qualidade.js'),
    lionG: await import('../src/lion/gestao.js'),
    setores: await import('../src/core/setores-empresa.js'),
    acesso: await import('../src/core/acesso-dados.js'),
    reports: await import('../src/reports.js'),
    team: await import('../src/team.js'),
    ai: await import('../src/ai.js'),
    perms: await import('../src/core/permissions.js'),
  };
  M.tar.setNotifier(() => {});
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Empresa do grupo', 'g154', 0), (3, 'Licenciada', 'l154', 0)").run();
  db.prepare("INSERT INTO company_settings (company_id, key, value) VALUES (3, 'licenciamento.licenciado_id', '7')").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 2], [5, 3]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u154_${id}`, c);
  db.prepare("UPDATE users SET role = 'admin' WHERE id IN (1, 4, 5)").run();
});

test('tarefa ligada a placa, contrato e cliente; lista filtrada pelo vínculo; vínculo inválido recusado', () => {
  const p = M.tar.createTask(1, admin, { title: 'Trocar pneu', link_type: 'placa', link_ref: 'qbe-1a23' });
  const c = M.tar.createTask(1, admin, { title: 'Conferir aditivo', link_type: 'contrato', link_ref: 'CT-000123' });
  M.tar.createTask(1, admin, { title: 'Ligar para o cliente', link_type: 'cliente', link_ref: '529.982.247-25' });
  assert.equal(p.link_ref, 'QBE1A23');
  const porPlaca = M.tar.listTasks(1, admin, { scope: 'todas', link_type: 'placa', link_ref: 'QBE-1A23' });
  assert.deepEqual(porPlaca.map((t) => t.id), [p.id], 'a placa é normalizada também na busca');
  assert.deepEqual(M.tar.listTasks(1, admin, { scope: 'todas', link_type: 'contrato', link_ref: 'CT-000123' }).map((t) => t.id), [c.id]);
  assert.equal(M.tar.listTasks(1, admin, { scope: 'todas', link_type: 'placa' }).length, 1, 'só o tipo: todas daquele tipo');
  assert.throws(() => M.tar.createTask(1, admin, { title: 'Tarefa X', link_type: 'nave', link_ref: '1' }), { code: 'VINCULO' });
  assert.throws(() => M.tar.createTask(1, admin, { title: 'Tarefa X', link_type: 'contrato' }), { code: 'VINCULO' });
  // outra empresa não acha a tarefa nem pelo vínculo
  assert.equal(M.tar.listTasks(2, grupo, { scope: 'todas', link_type: 'placa', link_ref: 'QBE1A23' }).length, 0);
});

test('setores da principal: empresa do grupo vê; empresa de licenciado recebe lista vazia em RH, Tarefas, Qualidade e Lion', () => {
  const todos = db.prepare('SELECT COUNT(*) FROM departments WHERE active = 1').pluck().get();
  assert.ok(todos > 0, 'a instalação nasce com setores');
  assert.equal(M.setores.empresaDeLicenciado(1), false);
  assert.equal(M.setores.empresaDeLicenciado(2), false);
  assert.equal(M.setores.empresaDeLicenciado(3), true);
  assert.equal(M.tar.meta(2).departments.length, todos);
  assert.equal(M.tar.meta(3).departments.length, 0);
  assert.equal(M.rh.meta(2, grupo).departments.length, todos);
  assert.equal(M.rh.meta(3, licenciado).departments.length, 0);
  assert.equal(M.qa.meta(3, licenciado).departments.length, 0);
  assert.equal(M.lionG.listarSetores(3).departamentos.length, 0);
  assert.equal(M.lionG.listarSetores(1).departamentos.length, todos);
});

test('LGPD art. 37: acesso a dados pessoais vai para a auditoria da empresa, uma vez por janela', () => {
  M.acesso._limparJanela();
  const conta = (cid) => db.prepare("SELECT COUNT(*) FROM audit_log WHERE company_id = ? AND action = 'lgpd.dados_acessados'").pluck().get(cid);
  assert.equal(M.acesso.registrarAcesso(1, admin.user, 'customer', 10, 'ficha'), true);
  assert.equal(M.acesso.registrarAcesso(1, admin.user, 'customer', 10, 'ficha'), false, 'mesma pessoa e mesmo registro: não repete na janela');
  assert.equal(M.acesso.registrarAcesso(1, ana.user, 'customer', 10, 'ficha'), true, 'outra pessoa conta');
  assert.equal(M.acesso.registrarAcesso(2, grupo.user, 'hr_employee', 3, 'salário'), true);
  assert.equal(M.acesso.registrarAcesso(1, null, 'customer', 10), false, 'sem pessoa não grava');
  assert.equal(conta(1), 2);
  assert.equal(conta(2), 1);
  const det = JSON.parse(db.prepare("SELECT detail FROM audit_log WHERE company_id = 2 AND action = 'lgpd.dados_acessados'").pluck().get());
  assert.deepEqual(det, { o_que: 'salário' }, 'grava só o que foi aberto, nunca o conteúdo');
});

test('relatório do atendimento: totais, primeira resposta, nota e filtro por atendente', () => {
  const t0 = Math.floor(Date.now() / 1000) - 3600;
  db.prepare("INSERT INTO chats (id, phone, name, status) VALUES ('5565999990001@s.whatsapp.net', '5565999990001', 'Cliente Fictício', 'fechada')").run();
  const ins = db.prepare("INSERT INTO tickets (chat_id, opened_at, first_response_at, first_response_user, closed_at, assigned_to, rating) VALUES ('5565999990001@s.whatsapp.net', ?, ?, ?, ?, ?, ?)");
  ins.run(t0, t0 + 60, 2, t0 + 600, 2, 5);
  ins.run(t0, t0 + 180, 3, t0 + 1200, 3, 3);
  const r = M.reports.report({ days: 1 });
  const tot = r.totals || r.total || r;
  assert.equal(Number(tot.finalizados), 2);
  assert.equal(Number(tot.abertos), 2);
  assert.equal(Math.round(tot.primeira_resposta), 120);
  assert.equal(Number(tot.nota), 4);
  const soAna = M.reports.report({ days: 1, user: 2 });
  const totAna = soAna.totals || soAna.total || soAna;
  assert.equal(Number(totAna.finalizados), 1);
  assert.equal(Math.round(totAna.primeira_resposta), 60);
});

test('chat interno: geral só com a equipe da principal; conversa direta só para os participantes', () => {
  const geral = M.team.members('geral', 1);
  assert.ok(geral.includes(1) && geral.includes(2) && geral.includes(3));
  assert.ok(!geral.includes(4) && !geral.includes(5), 'usuários de outras empresas fora do canal geral');
  const dm = M.team.dmChannel(2, 3);
  assert.deepEqual(M.team.members(dm, 2), [2, 3]);
  assert.equal(M.team.members(dm, 1), null, 'terceiro não entra na conversa direta');
  const m = M.team.send(dm, ana.user, 'Oi, Beto — mensagem fictícia');
  assert.equal(m.body, 'Oi, Beto — mensagem fictícia');
  assert.throws(() => M.team.send(dm, admin.user, 'intrometido'), /Canal não encontrado/);
  assert.throws(() => M.team.send(dm, ana.user, '   '), /Mensagem vazia/);
});

test('IA de sugestão/resumo: sem chave fica desligada; sem conversa recusa antes de chamar a IA', async () => {
  assert.equal(M.ai.aiEnabled(), false);
  await assert.rejects(() => M.ai.suggestReply('5565000000000@s.whatsapp.net'), /Conversa sem mensagens/);
  await assert.rejects(() => M.ai.summarize('5565000000000@s.whatsapp.net'), /Conversa sem mensagens/);
});

test('Lion: nenhuma permissão só-humana é concedida ao ator Lion', () => {
  const lion = { type: 'lion' };
  const negadas = [...M.perms.HUMAN_ONLY].filter((p) => M.perms.can(lion, p));
  assert.deepEqual(negadas, []);
  assert.ok(M.perms.HUMAN_ONLY.size > 60, 'a lista só-humana não encolheu');
  for (const p of ['reservas.aprovar', 'pagamentos.liberar', 'contratos.emitir', 'financeiro.editar', 'contabil.lancar', 'fiscal.gerenciar', 'juridico.gerenciar', 'rh.aprovar_ferias', 'migracao.importar']) {
    assert.equal(M.perms.can(lion, p), false, p);
  }
});
