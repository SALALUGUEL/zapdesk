// SAL SECURITY rodada 2 (migração 105): LGPD — portabilidade estruturada (JSON/CSV: cadastro, reservas, contratos,
// faturas, conversas resumidas; sem anotações internas) e registro de comunicação a quem recebeu os dados depois de
// correção/eliminação (art. 18, § 6º); categoria de retenção "Documentos da empresa" no Compliance ligada ao SAL DOCS.
// Permissões, isolamento entre empresas e o Lion fora de tudo. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-seg2lgpd-'));

let db, seg, cp, ged;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1 } };
const admin2 = { type: 'user', user: { id: 50, name: 'Admin 2', role: 'admin', company_id: 2 } };
const dpo = { type: 'user', user: { id: 2, name: 'Encarregada', role: 'agent', company_id: 1, permissions: '["lgpd.atender"]' } };
const agent = { type: 'user', user: { id: 3, name: 'Atendente', role: 'agent', company_id: 1, permissions: '[]' } };
const lion = { type: 'lion' };
let customerId, portId, corrId, acessoSemId;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  seg = await import('../src/seguranca.js');
  cp = await import('../src/compliance.js');
  ged = await import('../src/ged/store.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (2, 'Encarregada', 'enc', 'x', 'agent', 1, '[\"lgpd.atender\"]')").run();
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (3, 'Atendente', 'at', 'x', 'agent', 1)").run();
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (50, 'Admin 2', 'adm2', 'x', 'admin', 2)").run();
  const t = Math.floor(Date.now() / 1000);
  customerId = Number(db.prepare("INSERT INTO customers (company_id, name, doc, phone, email, notes, created_at, updated_at) VALUES (1, 'Maria Titular', '52998224725', '5565999990000', 'maria@exemplo.com', 'nota interna sigilosa', ?, ?)").run(t, t).lastInsertRowid);
  db.prepare("INSERT INTO customer_notes (company_id, customer_id, kind, text, at) VALUES (1, ?, 'nota', 'avaliação interna: cliente difícil', ?)").run(customerId, t);
  const ent = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, created_at, updated_at) VALUES (1, 'Locadora Teste', '11222333000181', ?, ?)").run(t, t).lastInsertRowid);
  const inv = "INSERT INTO invoices (company_id, entity_id, number, customer_id, customer_name, customer_doc, issue_date, due_date, status, subtotal_cents, total_cents, internal_notes, data_json, html, sha256, created_at, updated_at) VALUES (1, ?, ?, ?, 'Maria Titular', ?, '2026-11-01', '2026-11-10', 'paga', 50000, 50000, 'segredo interno', '{}', '', 'x', ?, ?)";
  db.prepare(inv).run(ent, 1, customerId, '52998224725', t, t);
  db.prepare(inv).run(ent, 2, null, '529.982.247-25', t, t); // achada pelo CPF
  db.prepare(inv).run(ent, 3, null, '00000000000', t, t); // de outra pessoa: não entra
});

test('o Lion e quem não atende LGPD ficam fora; portabilidade só pelo administrador', async () => {
  const p = seg.lgpdCreate(1, dpo, { tipo: 'portabilidade', titular_nome: 'Maria Titular', canal: 'email', customer_id: customerId });
  portId = p.id;
  assert.equal(p.pode_portabilidade, true); assert.equal(p.pede_comunicacao, false);
  await assert.rejects(seg.lgpdPortability(1, lion, portId), { status: 403 });
  await assert.rejects(seg.lgpdPortability(1, agent, portId), { status: 403 });
  await assert.rejects(seg.lgpdPortability(1, dpo, portId), { status: 403 }, 'o relatório do titular do CRM é só do administrador');
  await assert.rejects(seg.lgpdPortability(1, admin, portId), { code: 'IDENTIDADE' });
  await assert.rejects(seg.lgpdPortability(2, admin2, portId), { status: 404 }, 'outra empresa não acha o pedido');
  assert.throws(() => seg.lgpdCommunicate(1, lion, portId, {}), { status: 403 });
  const sem = seg.lgpdCreate(1, dpo, { tipo: 'acesso', titular_nome: 'Sem cadastro', canal: 'email' });
  acessoSemId = sem.id;
  await assert.rejects(seg.lgpdPortability(1, admin, acessoSemId), { code: 'SEM_CLIENTE' });
  const corr = seg.lgpdCreate(1, dpo, { tipo: 'correcao', titular_nome: 'Maria Titular', canal: 'email', customer_id: customerId });
  corrId = corr.id;
  await assert.rejects(seg.lgpdPortability(1, admin, corrId), { code: 'TIPO' });
});

test('portabilidade: JSON estruturado com cadastro, faturas (por cliente e por CPF) e sem dados internos; CSV seção;item;campo;valor', async () => {
  seg.lgpdUpdate(1, dpo, portId, { identidade_conferida: true, identidade_nota: 'documento com foto pelo e-mail do cadastro' });
  const p = await seg.lgpdPortability(1, admin, portId);
  assert.equal(p.formato, 'zapdesk-portabilidade-lgpd/1');
  assert.match(p.base_legal, /art\. 18, V/);
  assert.equal(p.titular.nome, 'Maria Titular'); assert.equal(p.titular.email, 'maria@exemplo.com');
  assert.match(p.titular.cadastrado_em, /^\d{4}-\d{2}-\d{2}T/, 'datas em ISO 8601 (reutilizáveis)');
  assert.deepEqual(p.faturas.map((f) => f.numero).sort(), [1, 2]);
  assert.ok(Array.isArray(p.reservas) && Array.isArray(p.contratos) && Array.isArray(p.conversas_resumo));
  const json = JSON.stringify(p);
  assert.ok(!json.includes('segredo interno'), 'observação interna da fatura não sai');
  assert.ok(!json.includes('cliente difícil'), 'anotação interna não sai');
  assert.ok(!json.includes('nota interna sigilosa'), 'observação interna do cadastro não sai');
  assert.equal(p.anotacoes_internas, undefined); assert.equal(p.restricoes_internas, undefined);
  const rows = seg.portabilityRows(p);
  assert.deepEqual(rows[0], ['secao', 'item', 'campo', 'valor']);
  assert.ok(rows.some((r) => r[0] === 'titular' && r[2] === 'nome' && r[3] === 'Maria Titular'));
  assert.ok(rows.some((r) => r[0] === 'faturas' && r[2] === 'numero'));
  const g = seg.lgpdGet(1, dpo, portId);
  assert.ok(g.eventos.some((e) => e.kind === 'portabilidade'));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'lgpd.portabilidade_gerada' AND company_id = 1").get());
});

test('comunicação a quem recebeu os dados (art. 18, § 6º): pendente até registrar; exceção exige justificativa; nada é enviado', async () => {
  let c = seg.lgpdGet(1, dpo, corrId);
  assert.equal(c.pede_comunicacao, true); assert.equal(c.comunicacao_pendente, true);
  assert.throws(() => seg.lgpdCommunicate(1, agent, corrId, { destinatario: 'X', meio: 'email' }), { status: 403 });
  assert.throws(() => seg.lgpdCommunicate(1, dpo, corrId, { meio: 'email' }), { code: 'DESTINATARIO_OBRIGATORIO' });
  assert.throws(() => seg.lgpdCommunicate(1, dpo, corrId, { destinatario: 'Seguradora' }), { code: 'MEIO_OBRIGATORIO' });
  assert.throws(() => seg.lgpdCommunicate(1, dpo, corrId, { destinatario: 'Seguradora', meio: 'email', comunicado_em: '2099-01-01' }), { code: 'DATA_INVALIDA' });
  assert.throws(() => seg.lgpdCommunicate(1, dpo, corrId, { destinatario: 'Antigo parceiro', situacao: 'impossivel', justificativa: 'não sei' }), { code: 'JUSTIFICATIVA_OBRIGATORIA' });
  assert.throws(() => seg.lgpdCommunicate(1, dpo, portId, { destinatario: 'X', meio: 'email' }), { code: 'TIPO' }, 'portabilidade não pede comunicação');
  assert.throws(() => seg.lgpdCommunicate(2, admin2, corrId, { destinatario: 'X', meio: 'email' }), { status: 404 }, 'isolamento entre empresas');
  c = seg.lgpdCommunicate(1, dpo, corrId, { destinatario: 'Seguradora da frota', meio: 'email', comunicado_em: '2026-12-18', nota: 'protocolo 123' });
  assert.equal(c.comunicacao_pendente, false);
  assert.equal(c.comunicacoes[0].procedimento, 'correcao', 'o procedimento padrão segue o tipo do pedido');
  assert.equal(c.comunicacoes[0].situacao_label, 'Comunicado');
  c = seg.lgpdCommunicate(1, dpo, corrId, { destinatario: 'Parceiro encerrado em 2020', situacao: 'impossivel', justificativa: 'Empresa baixada na Receita, sem contato desde 2021' });
  assert.equal(c.comunicacoes.length, 2); assert.equal(c.comunicacoes[1].meio, null);
  assert.ok(c.eventos.some((e) => e.kind === 'comunicacao'));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'lgpd.comunicacao_registrada'").get().n, 2);
  const elim = seg.lgpdCreate(1, dpo, { tipo: 'oposicao', titular_nome: 'Maria Titular', canal: 'email' });
  const e2 = seg.lgpdCommunicate(1, dpo, elim.id, { destinatario: 'Gateway', meio: 'sistema' });
  assert.equal(e2.comunicacoes[0].procedimento, 'bloqueio');
  const meta = seg.lgpdMeta(1, dpo);
  assert.ok(meta.procedimentos.eliminacao && meta.com_situacao.esforco_desproporcional && meta.com_meios.email);
  const sug = await seg.lgpdRecipientSuggestions(1);
  assert.ok(sug.includes('WhatsApp (Meta Platforms)'));
});

test('retenção: categoria "Documentos da empresa (SAL DOCS)" no Compliance e no relatório do SAL DOCS', () => {
  assert.ok(cp.RETENTION_CATEGORIES.documentos_empresa);
  const t = Math.floor(Date.now() / 1000);
  const ins = db.prepare("INSERT INTO ged_documents (company_id, number, title, expires_at, retention_category, status, archived_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  ins.run(1, 1, 'Alvará antigo', '2019-05-31', 'documentos_empresa', 'ativo', null, t, t);
  ins.run(1, 2, 'Alvará vigente', '2027-05-31', 'documentos_empresa', 'ativo', null, t, t);
  ins.run(1, 3, 'Ata arquivada em 2018', null, 'documentos_empresa', 'arquivado', Math.floor(Date.parse('2018-03-01T12:00:00Z') / 1000), t, t);
  ins.run(1, 4, 'Seguro (outra categoria)', '2015-01-01', 'financeiro', 'ativo', null, t, t);
  ins.run(2, 1, 'Documento da outra empresa', '2015-01-01', 'documentos_empresa', 'ativo', null, t, t);
  const pol = cp.savePolicy(1, admin, 'documentos_empresa', { anos: 5, legal_basis: 'A definir com o jurídico' });
  assert.equal(pol.months, 60); assert.equal(pol.label, 'Documentos da empresa (SAL DOCS)');
  const r = cp.retentionReport(1, admin, { category: 'documentos_empresa' });
  const cat = r.list.find((p) => p.category === 'documentos_empresa');
  assert.equal(cat.total, 2, 'alvará vencido há mais de 5 anos e ata arquivada há mais de 5 anos; o vigente, o de outra categoria e o da outra empresa não');
  assert.deepEqual(cat.sources[0].items.map((i) => i.ref).sort(), ['DOC-00001', 'DOC-00003']);
  const g = ged.retentionReport(1, admin);
  const gg = g.list.find((x) => x.category === 'documentos_empresa');
  assert.equal(gg.label, 'Documentos da empresa (SAL DOCS)'); assert.equal(gg.total, 3); assert.equal(gg.due.length, 2);
});
