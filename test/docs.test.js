// Testes do LION DOCS: criptografia, formato, conferência humana, validade, isolamento e LGPD. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-docs-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, crm, docs, cust;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1 } };
const agent = { type: 'user', user: { id: 1, name: 'Atendente', role: 'agent', company_id: 1, permissions: '[]' } };
const checker = { type: 'user', user: { id: 1, name: 'Conferente', role: 'agent', company_id: 1, permissions: '["docs.validar"]' } };
const lion = { type: 'lion' };
// PNG mínimo válido (cabeçalho) + conteúdo
const png = (tag) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`conteudo-${tag}-`.repeat(20))]);
const future = new Date(Date.now() + 400 * 86400000).toISOString().slice(0, 10);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  crm = await import('../src/crm/customers.js');
  docs = await import('../src/crm/documents.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  cust = crm.createCustomer(1, agent, { name: 'Maria Doc', doc: '52998224725' });
});

test('arquivo fica criptografado no disco e volta igual', () => {
  const d = docs.saveDocument(1, agent, cust.id, { type: 'cnh', buffer: png('a'), originalName: 'cnh.png' });
  assert.equal(d.status, 'recebido');
  assert.equal(d.file, undefined, 'nome do arquivo não sai na API');
  const row = db.prepare('SELECT file FROM customer_documents WHERE id = ?').get(d.id);
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'docs', row.file));
  assert.equal(raw.includes(Buffer.from('conteudo-a')), false, 'conteúdo não pode estar legível no disco');
  const out = docs.readDocumentFile(1, agent, d.id);
  assert.deepEqual(out.buffer, png('a'));
  assert.equal(out.mime, 'image/png');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'docs.visualizado' AND entity_id = ?").get(String(d.id)) || db.prepare("SELECT 1 FROM audit_log WHERE action = 'docs.visualizado'").get(), 'visualização registrada');
});

test('recusa formato falso, arquivo repetido e tipo inválido', () => {
  assert.throws(() => docs.saveDocument(1, agent, cust.id, { type: 'cnh', buffer: Buffer.from('<html><script>alert(1)</script></html>'), originalName: 'x.png' }), { code: 'FORMATO_INVALIDO' });
  assert.throws(() => docs.saveDocument(1, agent, cust.id, { type: 'cnh', buffer: png('a') }), { code: 'DOC_REPETIDO' });
  assert.throws(() => docs.saveDocument(1, agent, cust.id, { type: 'xyz', buffer: png('b') }), { code: 'TIPO_INVALIDO' });
});

test('conferência só por pessoa autorizada; recusa exige motivo; CNH exige validade', () => {
  const d = docs.saveDocument(1, agent, cust.id, { type: 'cnh', buffer: png('c') });
  assert.throws(() => docs.reviewDocument(1, agent, d.id, { status: 'aprovado', expires_at: future }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => docs.reviewDocument(1, lion, d.id, { status: 'aprovado', expires_at: future }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => docs.reviewDocument(1, checker, d.id, { status: 'recusado' }), { code: 'MOTIVO_OBRIGATORIO' });
  assert.throws(() => docs.reviewDocument(1, checker, d.id, { status: 'aprovado' }), { code: 'VALIDADE_OBRIGATORIA' });
  assert.throws(() => docs.reviewDocument(1, checker, d.id, { status: 'aprovado', expires_at: '2020-01-01' }), { code: 'DOC_VENCIDO' });
  const ok = docs.reviewDocument(1, checker, d.id, { status: 'aprovado', expires_at: future });
  assert.equal(ok.status, 'aprovado');
  assert.equal(crm.getCustomer(1, cust.id).cnh_expires, future);
  // o documento anterior do mesmo tipo vira "substituído"
  const all = docs.listDocuments(1, cust.id).docs.filter((x) => x.type === 'cnh');
  assert.equal(all.filter((x) => x.status === 'aprovado').length, 1);
  assert.ok(all.some((x) => x.status === 'substituido'));
});

test('faltando: PF precisa de CNH e comprovante', () => {
  const { missing } = docs.listDocuments(1, cust.id);
  assert.deepEqual(missing, ['comprovante_endereco']);
  assert.match(docs.missingDocsMessage(cust, missing), /Comprovante de endereço/);
});

test('rotina: aprovado vencido vira "vencido"', () => {
  const d = docs.saveDocument(1, agent, cust.id, { type: 'comprovante_endereco', buffer: png('d') });
  docs.reviewDocument(1, checker, d.id, { status: 'aprovado', expires_at: future });
  db.prepare("UPDATE customer_documents SET expires_at = '2020-01-01' WHERE id = ?").run(d.id);
  const r = docs.docsMaintenance();
  assert.ok(r.expired >= 1);
  assert.equal(docs.getDocument(1, d.id).status, 'vencido');
  assert.ok(docs.listDocuments(1, cust.id).missing.includes('comprovante_endereco'));
});

test('leitura por IA: divergências com o cadastro', () => {
  const d = docs.saveDocument(1, agent, cust.id, { type: 'cpf_rg', buffer: png('e') });
  const out = docs.storeExtraction(1, agent, d.id, { nome: 'Maria de Souza', cpf_cnpj: '111.444.777-35', validade: '', legibilidade: 'boa' });
  assert.equal(out.status, 'em_validacao');
  assert.equal(out.divergences.length, 2);
});

test('isolamento: outra empresa não vê nem abre o documento', () => {
  const d = docs.listDocuments(1, cust.id).docs[0];
  assert.throws(() => docs.getDocument(2, d.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => docs.readDocumentFile(2, { type: 'user', user: { id: 9, role: 'admin', company_id: 2 } }, d.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => docs.listDocuments(2, cust.id), { code: 'NAO_ENCONTRADO' });
});

test('LGPD: anonimizar apaga os arquivos dos documentos', () => {
  const c = crm.createCustomer(1, agent, { name: 'Apagar Docs' });
  const d = docs.saveDocument(1, agent, c.id, { type: 'cnh', buffer: png('f') });
  const file = db.prepare('SELECT file FROM customer_documents WHERE id = ?').get(d.id).file;
  crm.anonymizeCustomer(1, admin, c.id, 'pedido do titular');
  assert.equal(fs.existsSync(path.join(process.env.DATA_DIR, 'docs', file)), false);
  assert.throws(() => docs.readDocumentFile(1, admin, d.id), { code: 'ARQUIVO_APAGADO' });
});
