// Frente 227 — ACESSO (resto da P-210d). As três leituras de baixo risco que dependiam da rota para conferir o autor
// (mapa de disponibilidade por grupo, configuração do balcão, sugestão de cliente na Assistência) e as quatro funções
// que leem arquivo e gravam auditoria (planilha do Painel da diretoria, comprovante da despesa do cartão, anexo da
// migração, CNH do motorista) conferem PESSOA e PERMISSÃO por dentro, antes de procurar o registro:
//   - Lion, rotina, gateway, cliente do link, portal, automação, fluxo e autor vazio: recusados (403), sem gravar nada;
//   - pessoa sem a permissão: recusada (403, ou 404 onde a regra já era "responde como se não existisse"), sem gravar;
//   - quem já podia recebe o mesmo; chamada interna sem autor (as três leituras) continua como antes.
// A CNH do motorista passa também a respeitar a restrição por carteira (197), que a rota não cobria.
// Sem servidor e sem rede. Rodar: node --test test/227-a-acesso.test.js
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f227a-'));

let db, tenancy, rc, rac, ass, dir, desp, mig, portais, loc;
let CLI, CLI2, MOT, MOT2, CARTAO, DESPESA, ANEXO;
const U = (id, permissions = [], role = 'agent') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id: 1, permissions: JSON.stringify(permissions) } });
const admin = U(1, [], 'admin');
const semNada = U(4, ['-reservas.ver', '-crm.ver', '-frota.ver']); // tira até as permissões padrão do atendente
const MAQUINAS = [{ type: 'lion' }, { type: 'system' }, { type: 'gateway', id: 'asaas' }, { type: 'public' }, { type: 'portal', id: 1 }, { type: 'automation' }, { type: 'flow' }, {}];
const nomeDe = (m) => m.type || 'autor vazio';
const proibido = (e) => e?.status === 403 || e?.name === 'PermissionError';
const recusa = (fn, rotulo) => assert.throws(fn, proibido, rotulo);
const naoAchou = (fn, rotulo) => assert.throws(fn, (e) => e?.status === 404, rotulo);
const gravado = () => `${db.prepare('SELECT COUNT(*) FROM audit_log').pluck().get()}|${db.prepare('SELECT total_changes()').pluck().get()}`;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  tenancy = await import('../src/core/tenancy.js');
  rc = await import('../src/rent/config.js');
  rac = await import('../src/rent/rac-locavia.js');
  ass = await import('../src/frota/assistencia.js');
  dir = await import('../src/diretoria.js');
  desp = await import('../src/fin-despesas.js');
  mig = await import('../src/migracao-locavia.js');
  portais = await import('../src/portal/portais.js');
  loc = await import('../src/rent/locacoes.js');
  (await import('../src/core/migrate.js')).runMigrations();
  const t = Math.floor(Date.now() / 1000);
  for (const id of [1, 2, 3, 4, 5, 6, 7]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', 1)").run(id, `U${id}`, `f227u${id}`);
  db.prepare("UPDATE users SET role = 'admin' WHERE id = 1").run();
  const cliente = (nome, fone, dono) => Number(db.prepare("INSERT INTO customers (company_id, type, name, phone, owner_id, created_at, updated_at) VALUES (1, 'pf', ?, ?, ?, ?, ?)").run(nome, fone, dono, t, t).lastInsertRowid);
  CLI = cliente('Cliente Fictício 227', '5565988770001', 5);
  CLI2 = cliente('Cliente Fictício 227 B', '5565988770002', 6);
  const motorista = (c) => Number(db.prepare("INSERT INTO customer_drivers (company_id, customer_id, name, created_at) VALUES (1, ?, 'Motorista Fictício 227', ?)").run(c, t).lastInsertRowid);
  MOT = motorista(CLI); MOT2 = motorista(CLI2);
  CARTAO = Number(db.prepare("INSERT INTO fin_cards (company_id, name, holder_user_id, closing_day, due_day, created_at, updated_at) VALUES (1, 'Cartão fictício 227', 5, 10, 20, ?, ?)").run(t, t).lastInsertRowid);
  const fat = Number(db.prepare("INSERT INTO fin_card_invoices (company_id, card_id, ref_month, closing_date, due_date, created_at, updated_at) VALUES (1, ?, '2026-12', '2026-12-10', '2026-12-20', ?, ?)").run(CARTAO, t, t).lastInsertRowid);
  DESPESA = Number(db.prepare("INSERT INTO fin_card_expenses (company_id, card_id, invoice_id, date, description, amount_cents, created_at, updated_at) VALUES (1, ?, ?, '2026-12-05', 'Despesa fictícia 227', 12345, ?, ?)").run(CARTAO, fat, t, t).lastInsertRowid);
  ANEXO = Number(db.prepare("INSERT INTO migr_attachments (company_id, entity, source_key, target_table, target_id, file, file_name, mime, size, sha256, created_at) VALUES (1, 'clientes', 'C227', 'customers', ?, 'f227-inexistente.bin', 'cnh.pdf', 'application/pdf', 1, 'f227', ?)").run(CLI, t).lastInsertRowid);
});

test('as três leituras: Lion, rotinas e pessoa sem a permissão são recusados por dentro, sem gravar nada; quem tem a permissão recebe o mesmo de antes', () => {
  const r = { use: { customer_id: CLI } };
  const casos = [
    ['mapa de disponibilidade (mapFor)', (a) => rc.mapFor(1, a, { from: '2026-12-28', days: 7 }), ['reservas.ver']],
    ['configuração do balcão (config)', (a) => rac.config(1, a), ['reservas.ver']],
    ['sugestão de cliente na Assistência (customerHint)', (a) => ass.customerHint(1, a, r, ''), ['assistencia.ver']],
  ];
  const antes = gravado();
  for (const [nome, chamar, permissoes] of casos) {
    for (const m of MAQUINAS) recusa(() => chamar(m), `${nome} recusa ${nomeDe(m)}`);
    recusa(() => chamar({ type: 'lion', user: admin.user }), `${nome} recusa o Lion mesmo levando um administrador junto`);
    recusa(() => chamar({ type: 'user' }), `${nome} recusa "pessoa" sem pessoa`);
    recusa(() => chamar(semNada), `${nome} recusa a pessoa sem a permissão`);
    assert.doesNotThrow(() => chamar(U(7, permissoes)), `${nome}: quem tem a permissão não é recusado`);
    assert.doesNotThrow(() => chamar(admin), `${nome}: o administrador não é recusado`);
  }
  assert.equal(gravado(), antes, 'nenhuma recusa (nem leitura) gravou coisa alguma');

  // o mesmo de antes: o mapa é o da Tabela de preços (opção "Mapa pela Frota" desligada); a configuração tem os mesmos campos
  const com = U(7, ['reservas.ver']);
  assert.deepEqual(rc.mapFor(1, com, { from: '2026-12-28', days: 7 }), { ...loc.availabilityMap(1, { from: '2026-12-28', days: 7 }), capacity_source: 'tabela' });
  assert.deepEqual(Object.keys(rac.config(1, com)), ['taxa_admin_pct', 'desconto_base_pct', 'descontos', 'meu_desconto_max', 'roles', 'modes', 'perfis']);
  assert.deepEqual(ass.customerHint(1, U(7, ['assistencia.ver']), r, ''), { id: CLI, name: 'Cliente Fictício 227', por: 'carro' });
  assert.deepEqual(ass.customerHint(1, U(7, ['assistencia.atender']), {}, '65988770002'), { id: CLI2, name: 'Cliente Fictício 227 B', por: 'telefone' });
});

test('as três leituras: chamada interna (sem autor) continua como antes', () => {
  assert.deepEqual(rc.mapFor(1, null, { from: '2026-12-28', days: 7 }), rc.mapFor(1, admin, { from: '2026-12-28', days: 7 }));
  assert.deepEqual(ass.customerHint(1, null, { use: { customer_id: CLI } }, ''), { id: CLI, name: 'Cliente Fictício 227', por: 'carro' });
  const { meu_desconto_max: _a, ...semAutor } = rac.config(1, null);
  const { meu_desconto_max: _b, ...comAutor } = rac.config(1, admin);
  assert.deepEqual(semAutor, comAutor);
});

test('planilha do Painel da diretoria: pessoa e permissão vêm antes do formato', () => {
  const antes = gravado();
  for (const fmt of ['csv', 'xlsx', 'pdf', 770077]) {
    for (const m of MAQUINAS) recusa(() => dir.exportFile(1, m, fmt, {}), `exportFile(${fmt}) recusa ${nomeDe(m)}`);
    recusa(() => dir.exportFile(1, U(7, ['financeiro.ver']), fmt, {}), `exportFile(${fmt}) recusa a pessoa sem "ver o Painel da diretoria"`);
  }
  assert.equal(gravado(), antes, 'nenhuma recusa gravou coisa alguma');
  // quem já podia: formato errado continua sendo erro de formato; formato certo devolve o arquivo e registra a exportação
  assert.throws(() => dir.exportFile(1, admin, 'pdf', {}), (e) => e.code === 'FORMATO_INVALIDO' && !proibido(e));
  assert.equal(gravado(), antes);
  const f = dir.exportFile(1, admin, 'csv', {});
  assert.match(f.name, /^painel_diretoria_.*\.csv$/);
  assert.ok(String(f.body).includes('Pendências') || String(f.body).length > 50);
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'diretoria.exportado'").pluck().get(), 1, 'a exportação de quem pode continua registrada');
});

test('comprovante da despesa do cartão: só pessoa, conferido antes de procurar a despesa', () => {
  const antes = gravado();
  for (const id of [DESPESA, 999999]) for (const m of MAQUINAS) recusa(() => desp.expenseFile(1, m, id), `expenseFile(${id}) recusa ${nomeDe(m)} (antes: "não encontrada" para a despesa que não existe)`);
  // pessoa que não é a portadora e não vê o Financeiro: a despesa responde como inexistente (regra que já existia)
  naoAchou(() => desp.expenseFile(1, semNada, DESPESA), 'pessoa sem acesso ao cartão');
  naoAchou(() => desp.expenseFile(1, U(7, ['financeiro.ver']), 999999), 'despesa que não existe');
  assert.equal(gravado(), antes, 'nenhuma recusa gravou coisa alguma');
  // quem já podia (a portadora e quem vê o Financeiro) chega ao arquivo: a despesa do teste não tem comprovante
  for (const quem of [U(5), U(7, ['financeiro.ver']), admin]) assert.throws(() => desp.expenseFile(1, quem, DESPESA), (e) => e.code === 'SEM_ARQUIVO');
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'cartoes.comprovante_aberto'").pluck().get(), 3, 'a abertura de quem pode continua registrada');
});

test('anexo da migração: só pessoa, conferido antes de procurar o anexo', () => {
  const antes = gravado();
  for (const id of [ANEXO, 999999]) for (const m of MAQUINAS) recusa(() => mig.readAttachment(1, m, id), `readAttachment(${id}) recusa ${nomeDe(m)}`);
  naoAchou(() => mig.readAttachment(1, semNada, ANEXO), 'pessoa que não vê o cadastro do cliente nem a migração');
  naoAchou(() => mig.readAttachment(1, admin, 999999), 'anexo que não existe');
  // quem já podia passa pela conferência de acesso e chega ao arquivo (que neste teste não existe no disco)
  assert.throws(() => mig.readAttachment(1, admin, ANEXO), (e) => e.status === 404 && /Arquivo não encontrado/.test(e.message));
  assert.throws(() => mig.readAttachment(1, U(7, ['crm.ver']), ANEXO), (e) => e.status === 404 && /Arquivo não encontrado/.test(e.message));
  assert.equal(gravado(), antes, 'nada foi gravado (a auditoria só é gravada quando o arquivo é entregue)');
});

test('CNH do motorista: só pessoa com a permissão; o Lion (que tem "ver clientes") não abre; cliente de outra carteira = motorista inexistente', () => {
  const antes = gravado();
  for (const id of [MOT, 999999]) for (const m of MAQUINAS) recusa(() => portais.staffDriverDoc(1, m, id), `staffDriverDoc(${id}) recusa ${nomeDe(m)}`);
  recusa(() => portais.staffDriverDoc(1, { type: 'lion', user: admin.user }, MOT), 'Lion levando um administrador junto');
  recusa(() => portais.staffDriverDoc(1, semNada, MOT), 'pessoa sem "ver clientes"');
  assert.equal(gravado(), antes, 'nenhuma recusa gravou coisa alguma');

  // restrição por carteira (197): a pessoa 5 é dona do cliente do MOT; o cliente do MOT2 é da carteira da pessoa 6
  tenancy.setCompanySetting(1, 'crm_carteira_restricao', '1');
  db.prepare('INSERT OR REPLACE INTO crm_carteira_restritos (company_id, user_id, marked_by, marked_at) VALUES (1, 5, 1, 1)').run();
  const base = gravado();
  naoAchou(() => portais.staffDriverDoc(1, U(5, ['crm.ver']), MOT2), 'motorista de cliente de outra carteira');
  assert.throws(() => portais.staffDriverDoc(1, U(5, ['crm.ver']), MOT2), (e) => e.message === 'Motorista não encontrado', 'a mesma resposta de motorista inexistente');
  assert.equal(gravado(), base, 'a recusa por carteira não grava nada (nem "CNH vista")');
  // quem já podia: chega ao documento (o motorista do teste não enviou nenhum) e a consulta fica registrada, como antes
  for (const [quem, id] of [[U(5, ['crm.ver']), MOT], [U(7, ['crm.ver']), MOT2], [admin, MOT2]]) assert.throws(() => portais.staffDriverDoc(1, quem, id), (e) => e.status === 404 && /Nenhum documento enviado/.test(e.message));
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'portal.motorista_cnh_vista'").pluck().get(), 3);
  tenancy.setCompanySetting(1, 'crm_carteira_restricao', '0');
});

test('a lista fechada do teste 210-d perdeu exatamente estas sete (nenhuma leitura com dado restrito depende mais só da rota)', () => {
  const lista = JSON.parse(fs.readFileSync(path.join(RAIZ, 'test', '210-lion-funcoes.json'), 'utf8'));
  for (const k of ['src/rent/config.js mapFor', 'src/rent/rac-locavia.js config', 'src/frota/assistencia.js customerHint', 'src/diretoria.js exportFile',
    'src/fin-despesas.js expenseFile', 'src/migracao-locavia.js readAttachment', 'src/portal/portais.js staffDriverDoc']) {
    assert.equal(lista[k], undefined, `${k} não depende mais da rota`);
  }
  assert.ok(Object.keys(lista).length <= 172, 'as 179 que a frente 225 deixou menos as sete desta frente (a frente 228 tirou mais seis: test/228-a-acesso.test.js)');
});
