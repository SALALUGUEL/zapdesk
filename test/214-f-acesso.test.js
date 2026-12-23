// Frente 214 — acesso (pendências da auditoria defensiva da frente 210).
// P-210b: anonimizar cliente e apagar arquivo de documento respondem 403 ("sem permissão") a quem não é administrador.
// P-210d: as funções que GRAVAM e dependiam só da rota para conferir o autor (encargos por atraso, régua de cobrança,
//         importação de contatos das conversas) conferem por dentro: Lion, rotina e pessoa sem a permissão são recusados
//         sem gravar nada. A que continua aceitando rotina é a do robô (abre a ficha de quem escreveu), por desenho.
// P-210g: o teste antigo das rotas de segurança sobe pelo servidor sem rede.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { subir } from './e2e-servidor.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let S, ckAgente, ckAdmin, clienteId, docId;

before(async () => {
  S = await subir('214f', { script: 'test/210-servidor-sem-rede.js' });
  S.user('agente214'); S.user('admin214', { role: 'admin' });
  ckAgente = await S.login('agente214'); ckAdmin = await S.login('admin214');
  const c = await S.call('POST', '/api/crm/customers', { type: 'pf', name: 'Cliente Ficticio 214', phone: '65999990214' }, ckAdmin);
  assert.equal(c.status, 200, JSON.stringify(c.body));
  clienteId = c.body.id;
  const d = S.dbx();
  try {
    const cols = d.prepare('PRAGMA table_info(customer_documents)').all();
    const base = { company_id: 1, customer_id: clienteId, type: 'cnh', status: 'pendente', created_at: Math.floor(Date.now() / 1000), filename: 'cnh-ficticia.pdf', mime: 'application/pdf', size: 10, sha256: 'x'.repeat(64), storage: 'local', path: 'docs/nao-existe.bin' };
    const usar = cols.filter((k) => k.name !== 'id' && (k.name in base || (k.notnull && k.dflt_value == null)));
    docId = d.prepare(`INSERT INTO customer_documents (${usar.map((k) => k.name).join(', ')}) VALUES (${usar.map(() => '?').join(', ')})`).run(...usar.map((k) => base[k.name] ?? (/INT|REAL|NUM/i.test(k.type) ? 0 : ''))).lastInsertRowid;
  } finally { d.close(); }
});
after(async () => { await S?.stop(); });

test('214 (P-210b): anonimizar cliente — quem não é administrador recebe 403, e nada muda', async () => {
  const r = await S.call('POST', `/api/crm/customers/${clienteId}/anonymize`, { reason: 'pedido do titular' }, ckAgente);
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(r.body.code, 'SEM_PERMISSAO');
  const d = S.dbx();
  try { assert.equal(d.prepare('SELECT anonymized_at FROM customers WHERE id = ?').pluck().get(clienteId), null); } finally { d.close(); }
});

test('214 (P-210b): apagar arquivo de documento do cliente — quem não é administrador recebe 403, e o registro fica', async () => {
  const r = await S.call('POST', `/api/crm/documents/${docId}/delete-file`, { reason: 'engano' }, ckAgente);
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(r.body.code, 'SEM_PERMISSAO');
  const d = S.dbx();
  try { assert.ok(d.prepare('SELECT id FROM customer_documents WHERE id = ?').get(docId)); } finally { d.close(); }
});

test('214 (P-210b): o administrador continua podendo (a regra não mudou, só o código da recusa)', async () => {
  const semMotivo = await S.call('POST', `/api/crm/customers/${clienteId}/anonymize`, {}, ckAdmin);
  assert.notEqual(semMotivo.status, 403, JSON.stringify(semMotivo.body));
  const r = await S.call('POST', `/api/crm/customers/${clienteId}/anonymize`, { reason: 'pedido do titular (teste 214)' }, ckAdmin);
  assert.equal(r.status, 200, JSON.stringify(r.body));
});

test('214 (P-210d): encargos, régua e importação de contatos recusam Lion, rotina e pessoa sem a permissão — sem gravar', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-214f-unit-'));
  process.env.DATA_DIR = dir;
  const { db } = await import('../src/db.js');
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  const cob = await import('../src/cobranca.js');
  const crm = await import('../src/crm/customers.js');
  runMigrations();
  const mudancas = () => db.prepare('SELECT total_changes()').pluck().get();
  const pessoa = (id, role, perms = []) => ({ type: 'user', user: { id, role, company_id: 1, permissions: JSON.stringify(perms) } });
  const recusa = (e) => e?.status === 403 && e?.code === 'SEM_PERMISSAO';
  const naoPessoas = [{ type: 'lion' }, { type: 'system' }, { type: 'gateway', id: 'asaas' }, { type: 'public' }, {}, { type: 'user' }, { type: 'user', user: null }];
  const atendente = pessoa(9001, 'agent'); // sem "negociar acordos"
  const encargos = { multa_pct: '2', juros_mes_pct: '1', carencia_dias: 0, fonte: 'Contrato de teste, cláusula 9ª' };
  for (const ator of [...naoPessoas, atendente]) {
    const antes = mudancas();
    assert.throws(() => cob.saveLateRules(1, ator, encargos), recusa, `encargos como ${JSON.stringify(ator).slice(0, 40)}`);
    assert.throws(() => cob.saveDunningConfig(1, ator, { enabled: false }), recusa);
    assert.throws(() => cob.createSuggested(1, ator), recusa);
    assert.throws(() => crm.importFromChats(1, ator), recusa);
    assert.equal(mudancas(), antes, 'nada foi gravado');
  }
  // quem pode continua podendo
  const negociador = pessoa(9002, 'agent', ['financeiro.ver', 'financeiro.negociar']);
  assert.equal(cob.saveLateRules(1, negociador, encargos).multa_pct, 2);
  assert.ok(cob.createSuggested(1, negociador).steps.length > 0);
  assert.equal(cob.saveDunningConfig(1, negociador, { enabled: false }).enabled, false);
  assert.equal(typeof crm.importFromChats(1, pessoa(9003, 'admin')), 'number');
  // a ficha a partir da conversa: pessoa sem "editar clientes" é recusada; a rotina do robô continua abrindo a ficha
  const semEditar = pessoa(9004, 'agent', ['-crm.editar']);
  assert.throws(() => crm.customerForChat(1, semEditar, { id: '5565999990001@s.whatsapp.net', name: 'Contato Ficticio' }), recusa);
  assert.ok(crm.customerForChat(1, { type: 'system' }, { id: '5565999990001@s.whatsapp.net', name: 'Contato Ficticio' }).id);
  // a lista fechada da frente 210 deixou de ter estas quatro como "grava"
  const lista = JSON.parse(fs.readFileSync(path.join(RAIZ, 'test', '210-lion-funcoes.json'), 'utf8'));
  for (const k of ['src/cobranca.js saveLateRules', 'src/cobranca.js saveDunningConfig', 'src/cobranca.js createSuggested', 'src/crm/customers.js importFromChats']) assert.ok(!(k in lista), `${k} ainda na lista`);
  assert.deepEqual(Object.entries(lista).filter(([, v]) => v === 'grava').map(([k]) => k), [
    'src/backup-ensaio.js testarRestauracao', // 213: como rotina (depois do backup) grava só o resultado do teste nos ajustes; pelo botão exige administrador (test/213-b)
    'src/crm/customers.js customerForChat']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('214 (P-210g): o teste antigo das rotas de segurança sobe pelo servidor sem rede', () => {
  const s = fs.readFileSync(path.join(RAIZ, 'test', 'seguranca-rotas.test.js'), 'utf8');
  assert.match(s, /subir\('rotas138', \{ script: 'test\/210-servidor-sem-rede\.js' \}\)/);
});
