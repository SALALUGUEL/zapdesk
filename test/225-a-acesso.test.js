// Frente 225 — ACESSO.
//  1) P-224b: quem é restrito às suas unidades não abre o Jurídico (decisão P-55 do dono, docs/DECISOES-2026-12-21.md).
//     A recusa é regra, não engano: a resposta passa a dizer o motivo com o NOME da permissão (como aparece em Perfis e
//     acessos) e informa se a pessoa tem a permissão, para a tela mostrar o botão e explicar em vez de escondê-lo.
//  2) P-210d: as funções só de leitura que devolviam dado restrito e dependiam da rota para conferir o autor agora
//     conferem por dentro — recusam o Lion, as rotinas e a pessoa sem a permissão; quem já podia recebe o mesmo.
// Sem servidor e sem rede. Rodar: node --test test/225-a-acesso.test.js
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f225a-'));

let db, d172, tenancy, perms, jg, bi, fc, rac, lic, UN;
const U = (id, permissions = [], role = 'agent') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id: 1, permissions: JSON.stringify(permissions) } });
const admin = U(1, [], 'admin');
const restritoCom = U(2, ['juridico.ver', 'financeiro.ver']);
const restritoSem = U(3, ['financeiro.ver']);
const semNada = U(4, ['-reservas.ver', '-frota.ver']); // sem nenhuma das permissões conferidas (as duas são padrão do atendente: tiradas com "-")
const MAQUINAS = [{ type: 'lion' }, { type: 'system' }, { type: 'gateway' }, { type: 'public' }, { type: 'portal' }, { type: 'automation' }, { type: 'flow' }, {}];

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  d172 = await import('../src/decisoes-172.js');
  tenancy = await import('../src/core/tenancy.js');
  perms = await import('../src/core/permissions.js');
  jg = await import('../src/juridico-gestao.js');
  bi = await import('../src/bi-gerencial.js');
  fc = await import('../src/faturamento-completo.js');
  rac = await import('../src/rent/rac-locavia.js');
  lic = await import('../src/licitacoes/store.js');
  (await import('../src/core/migrate.js')).runMigrations();
  const t = Math.floor(Date.now() / 1000);
  for (const id of [1, 2, 3, 4]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', 1)").run(id, `U${id}`, `f225u${id}`);
  db.prepare("UPDATE users SET role = 'admin' WHERE id = 1").run();
  UN = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Unidade 225', 1, ?, ?)").run(t, t).lastInsertRowid);
  for (const id of [2, 3]) {
    db.prepare('INSERT OR REPLACE INTO user_units (user_id, unit_id) VALUES (?, ?)').run(id, UN);
    db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, ?)').run(id, t);
  }
});

const guarda = (ator) => {
  const out = { status: 200, body: null, passou: false };
  const res = { status(s) { out.status = s; return this; }, json(b) { out.body = b; return this; } };
  d172.guardaJuridicoP55({ user: ator.user }, res, () => { out.passou = true; });
  return out;
};

test('P-224b: o restrito a unidades é recusado no Jurídico por regra (P-55), e a resposta diz o motivo com o nome da permissão', () => {
  tenancy.setCompanySetting(1, 'escopo_unidade_p55', '1');
  const nome = perms.nomeDaPermissao('juridico.ver');
  assert.ok(nome && nome !== 'juridico.ver', 'a permissão tem nome de tela');

  const com = guarda(restritoCom);
  assert.equal(com.status, 403);
  assert.equal(com.body.code, 'SO_GESTOR', 'o código da recusa não mudou (a tela e os testes antigos dependem dele)');
  assert.equal(com.body.motivo, 'restrito_a_unidades');
  assert.equal(com.body.tem_permissao, true);
  assert.ok(com.body.error.includes(`"${nome}"`), 'a mensagem cita a permissão pelo nome de tela');
  assert.ok(!/juridico\.ver/.test(com.body.error), 'sem o código interno da permissão');
  assert.match(com.body.error, /restrito às suas unidades/);
  assert.match(com.body.error, /Empresas e unidades/, 'diz onde o administrador libera');
  assert.equal(com.body.error, d172.msgJuridicoRestrito());

  const sem = guarda(restritoSem);
  assert.equal(sem.status, 403);
  assert.equal(sem.body.code, 'SO_GESTOR');
  assert.equal(sem.body.tem_permissao, false, 'quem não tem a permissão não é convidado a pedir a liberação');

  assert.equal(guarda(admin).passou, true, 'quem não é restrito passa');
  tenancy.setCompanySetting(1, 'escopo_unidade_p55', '0');
  assert.equal(guarda(restritoCom).passou, true, 'com a opção da empresa desligada, como antes');
  tenancy.setCompanySetting(1, 'escopo_unidade_p55', '1');
});

test('P-224b: a tela mostra o botão do Jurídico a quem tem a permissão e explica a recusa; as notificações citam a permissão do Financeiro pelo nome', () => {
  const tela = fs.readFileSync(path.join(RAIZ, 'public', 'juridico.js'), 'utf8');
  assert.match(tela, /SO_GESTOR/);
  assert.match(tela, /tem_permissao/, 'o botão aparece para quem tem a permissão e é restrito');
  assert.match(tela, /dsAlert\(\{[^}]*err\.message/, 'o motivo vem do servidor e aparece numa janela do padrão da plataforma');
  const meta = jg.gestaoMeta(1, admin);
  assert.equal(meta.perm_nomes.financeiro_ver, perms.nomeDaPermissao('financeiro.ver'));
  const gestao = fs.readFileSync(path.join(RAIZ, 'public', 'juridico-gestao.js'), 'utf8');
  assert.match(gestao, /perm_nomes\?\.financeiro_ver/);
  // quem gerencia o Jurídico mas não vê o financeiro: a recusa dos candidatos diz qual permissão falta, pelo nome
  const semFin = U(5, ['juridico.ver', 'juridico.gerenciar']);
  assert.throws(() => jg.noticeCandidates(1, semFin, {}), (e) => e.status === 403 && e.message.includes(perms.nomeDaPermissao('financeiro.ver')));
  const manual = JSON.parse(fs.readFileSync(path.join(RAIZ, 'public', 'manual', 'juridico.json'), 'utf8'));
  assert.match(JSON.stringify(manual), /quem é restrito às suas unidades não abre o Jurídico/);
});

// ---------------------------------------------------------------------------------------------- P-210d
const recusa = (fn, rotulo) => assert.throws(fn, (e) => e.status === 403 || e.name === 'PermissionError', rotulo);
const contagens = () => db.prepare("SELECT (SELECT COUNT(*) FROM audit_log) AS a").get().a;

test('P-210d: as sete leituras reforçadas recusam Lion, rotinas e pessoa sem a permissão — por dentro, sem gravar nada', () => {
  const periodo = { from: '2026-01-01', to: '2026-12-31', entity_id: '', unit_id: '' };
  const casos = [
    ['dreMensal', (a) => bi.dreMensal(1, periodo, a), ['contabil.ver']],
    ['tcoFrota', (a) => bi.tcoFrota(1, periodo, a), ['painel.ver', 'frota.ver']],
    ['agingPagar', (a) => bi.agingPagar(1, { to: '2026-12-31', unit_id: '' }, a), ['financeiro.ver']],
    ['draftDetail', (a) => fc.draftDetail(1, 999999, a), ['faturamento.ver']],
    ['listParties', (a) => rac.listParties(1, 999999, a), ['reservas.ver']],
    ['byCustomer', (a) => lic.byCustomer(1, 999999, a), ['licitacoes.ver']],
    ['searchOrgaos', (a) => lic.searchOrgaos(1, 'prefeitura', a), ['licitacoes.editar']],
  ];
  const antes = contagens();
  for (const [nome, chamar, permissoes] of casos) {
    for (const m of MAQUINAS) recusa(() => chamar(m), `${nome} recusa ${m.type || 'autor vazio'}`);
    recusa(() => chamar(semNada), `${nome} recusa a pessoa sem a permissão`);
    // com a permissão, a conferência de acesso passa: a função responde ou diz "não encontrado" (nunca 403)
    const com = U(6, permissoes);
    try { chamar(com); } catch (e) { assert.ok(e.status !== 403 && e.name !== 'PermissionError', `${nome}: quem tem a permissão não é recusado (${e.message})`); }
    try { chamar(admin); } catch (e) { assert.ok(e.status !== 403 && e.name !== 'PermissionError', `${nome}: administrador não é recusado (${e.message})`); }
  }
  assert.equal(contagens(), antes, 'nenhuma recusa gravou coisa alguma');
  // o TCO exige as duas partes da regra do relatório (uma de ver valores e a de ver a frota)
  recusa(() => bi.tcoFrota(1, periodo, U(7, ['financeiro.ver', '-frota.ver'])), 'TCO sem "ver a frota"');
  recusa(() => bi.tcoFrota(1, periodo, U(7, ['frota.ver'])), 'TCO sem permissão de valores');
});

test('P-210d: chamada interna (sem autor) continua como antes, e a lista fechada do teste 210-d perdeu exatamente estas sete', () => {
  // sem autor: não é recusa de permissão (a função é usada por dentro do próprio módulo)
  assert.throws(() => fc.draftDetail(1, 999999), (e) => e.status === 404);
  assert.throws(() => rac.listParties(1, 999999), (e) => e.status === 404 || e.code === 'NAO_ENCONTRADO');
  assert.deepEqual(lic.byCustomer(1, 999999), { bids: [], contracts: [] });
  assert.deepEqual(lic.searchOrgaos(1, 'x'), []);
  const lista = JSON.parse(fs.readFileSync(path.join(RAIZ, 'test', '210-lion-funcoes.json'), 'utf8'));
  for (const k of ['src/bi-gerencial.js agingPagar', 'src/bi-gerencial.js dreMensal', 'src/bi-gerencial.js tcoFrota', 'src/faturamento-completo.js draftDetail',
    'src/licitacoes/store.js byCustomer', 'src/licitacoes/store.js searchOrgaos', 'src/rent/rac-locavia.js listParties']) {
    assert.equal(lista[k], undefined, `${k} não depende mais da rota`);
  }
});
