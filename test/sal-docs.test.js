// SAL DOCS (migração 090): gerador de PDF, repositório central com versões, etiqueta de confidencialidade,
// trilha de acesso (ver/baixar/negado), vencimentos e tarefa de renovação, arquivar sem apagar, modelos → PDF,
// retenção que só relata, busca única e vencimentos de todos os módulos respeitando a permissão de cada um,
// escopo de unidade, isolamento entre empresas, Lion bloqueado e rotas HTTP (403/404).
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-saldocs-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, g, idx, pdf, perms, emp, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = []) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions: JSON.stringify(permissions) } });
const admin = U(1, 'admin');
const gestor = U(2, 'agent', 1, ['ged.ver', 'ged.gerenciar']);
const leitor = U(3, 'agent', 1, ['ged.ver']);
const sigilo = U(4, 'agent', 1, ['ged.ver', 'ged.confidencial']);
const atendente = U(5);
const outra = U(6, 'admin', 2);
const rhUser = U(7, 'agent', 1, ['rh.gerenciar']);
const restrito = U(8, 'agent', 1, ['ged.ver', 'manutencao.ver', 'sinistros.ver', 'licitacoes.ver']);
const licUser = U(9, 'agent', 1, ['licitacoes.ver']);
const lion = { type: 'lion' };
let PDF;
const file = (buffer, originalname = 'doc.pdf') => ({ buffer, originalname });
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  g = await import('../src/ged/store.js');
  idx = await import('../src/ged/indice.js');
  pdf = await import('../src/ged/pdf.js');
  perms = await import('../src/core/permissions.js');
  emp = await import('../src/empresas.js');
  PDF = pdf.buildPdf([{ kind: 'p', text: 'Arquivo de teste' }]);
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const x of [admin, gestor, leitor, sigilo, atendente, outra, rhUser, restrito, licUser]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(x.user.id, x.user.name, `u${x.user.id}`, x.user.role, x.user.company_id);
    db.prepare('UPDATE users SET role = ?, company_id = ?, permissions = ? WHERE id = ?').run(x.user.role, x.user.company_id, x.user.permissions, x.user.id);
  }
  const express = (await import('express')).default;
  const { gedRouter } = await import('../src/ged/routes.js');
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries([admin, gestor, leitor, sigilo, atendente, outra].map((x) => [x.user.id, x.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/ged', gedRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/ged`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });

// ------------------------------------------------------------------ PDF
test('PDF: estrutura válida, acentos em WinAnsi, quebra de linha e de página', () => {
  assert.deepEqual(pdf.toWinAnsi('ção — “x”'), [0xe7, 0xe3, 0x6f, 0x20, 0x97, 0x20, 0x93, 0x78, 0x94]);
  const lines = pdf.wrap('palavra '.repeat(60), 11, 300);
  assert.ok(lines.length > 5 && lines.every((l) => pdf.textWidth(pdf.toWinAnsi(l), 11) <= 300));
  const b = pdf.buildPdf([{ kind: 'title', text: 'DECLARAÇÃO' }, ...Array.from({ length: 80 }, () => ({ kind: 'p', text: 'Linha de texto com acentuação: Cuiabá/MT.' }))], { title: 'T', footer: 'DOC-00001' });
  const s = b.toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4'));
  assert.ok(s.trimEnd().endsWith('%%EOF'));
  const pages = Number(/\/Count (\d+) /.exec(s)[1]);
  assert.ok(pages >= 2, 'quebra de página');
  assert.ok(s.includes('DECLARA\xc7\xc3O'), 'acentos gravados em WinAnsi');
  assert.ok(s.includes(`p\xe1gina 2 de ${pages}`), 'rodapé com página N de T');
  // xref aponta para os objetos certos
  const start = Number(/startxref\n(\d+)/.exec(s)[1]);
  assert.equal(s.slice(start, start + 4), 'xref');
  const first = /xref\n0 \d+\n0000000000 65535 f \n(\d{10})/.exec(s)[1];
  assert.equal(s.slice(Number(first), Number(first) + 7), '1 0 obj');
});

// ------------------------------------------------------------------ PERMISSÕES
test('permissões: só pessoas (HUMAN_ONLY), Lion bloqueado, atendente sem acesso', () => {
  for (const p of ['ged.ver', 'ged.gerenciar', 'ged.confidencial']) {
    assert.ok(perms.PERMISSIONS[p]);
    assert.ok(perms.HUMAN_ONLY.has(p));
    assert.equal(perms.can(lion, p), false);
  }
  assert.throws(() => g.meta(1, lion), { status: 403 });
  assert.throws(() => g.listDocuments(1, lion), { status: 403 });
  assert.throws(() => g.createDocument(1, lion, { title: 'Contrato X' }), { status: 403 });
  assert.throws(() => idx.searchAll(1, lion, { q: 'contrato' }), { status: 403 });
  assert.throws(() => idx.expiringAll(1, lion), { status: 403 });
  assert.throws(() => g.listDocuments(1, atendente), { status: 403 });
  assert.throws(() => g.createDocument(1, leitor, { title: 'Contrato X' }), { status: 403 });
  assert.throws(() => g.listAccess(1, gestor), { status: 403 });
});

// ------------------------------------------------------------------ REPOSITÓRIO
test('documento com versões: a anterior fica guardada, trilha registra ver e baixar', () => {
  const f = g.createFolder(1, gestor, { name: 'Contratos com fornecedores' });
  assert.throws(() => g.createFolder(1, gestor, { name: 'Contratos com fornecedores' }), { code: 'DUPLICADA' });
  const d = g.createDocument(1, gestor, { title: 'Contrato de limpeza', category: 'contrato_fornecedor', folder_id: f.id, counterparty: 'Limpa Tudo', issued_at: '2026-01-10', expires_at: '2027-01-09', responsible_id: 2 }, file(PDF, 'contrato.pdf'));
  assert.equal(d.code, 'DOC-00001');
  assert.equal(d.current_version, 1);
  assert.equal(d.versions.length, 1);
  assert.equal(d.confidentiality, 'interno');
  assert.throws(() => g.createDocument(1, gestor, { title: 'Ruim', issued_at: '2026-05-01', expires_at: '2026-04-01' }), { code: 'VALIDADE' });
  assert.throws(() => g.createDocument(1, gestor, { title: 'Imagem falsa' }, file(Buffer.from('não é pdf nem imagem de verdade'))), { code: 'ARQUIVO_INVALIDO' });
  const v2buf = pdf.buildPdf([{ kind: 'p', text: 'Aditivo renovado' }]);
  const d2 = g.addVersion(1, gestor, d.id, { note: 'Renovação 2027', expires_at: '2028-01-09' }, file(v2buf, 'renovado.pdf'));
  assert.equal(d2.current_version, 2);
  assert.equal(d2.expires_at, '2028-01-09');
  assert.equal(d2.versions.length, 2);
  const cur = g.readFile(1, leitor, d.id, { action: 'ver', ip: '10.0.0.1' });
  assert.ok(cur.buffer.equals(v2buf));
  assert.equal(cur.intact, true);
  const old = g.readFile(1, leitor, d.id, { version: 1 });
  assert.ok(old.buffer.equals(PDF), 'versão 1 continua disponível');
  // arquivo gravado cifrado no disco
  const v1 = db.prepare('SELECT file FROM ged_versions WHERE document_id = ? AND version = 1').get(d.id);
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'ged', v1.file));
  assert.ok(!raw.subarray(0, 5).equals(Buffer.from('%PDF-')), 'arquivo não fica em claro');
  const det = g.documentDetail(1, gestor, d.id);
  assert.ok(det.can_see_trail);
  assert.deepEqual(det.access.map((a) => a.action).sort(), ['baixar', 'ver']);
  assert.equal(det.access.find((a) => a.action === 'ver').ip, '10.0.0.1');
  assert.equal(g.documentDetail(1, leitor, d.id).access, undefined, 'leitor não vê a trilha');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'ged.documento_baixado' AND entity_id = ?").get(String(d.id)));
});

test('etiqueta de confidencialidade: confidencial e restrito; tentativa negada vai para a trilha', () => {
  const conf = g.createDocument(1, gestor, { title: 'Apólice do imóvel', category: 'apolice', confidentiality: 'confidencial' }, file(PDF));
  const rest = g.createDocument(1, gestor, { title: 'Ata reservada da diretoria', category: 'ata', confidentiality: 'restrito', allowed_users: [4] }, file(PDF));
  const seen = (actor) => g.listDocuments(1, actor).map((x) => x.id);
  assert.ok(!seen(leitor).includes(conf.id), 'leitor não vê confidencial');
  assert.ok(seen(sigilo).includes(conf.id), 'quem tem ged.confidencial vê');
  assert.ok(seen(gestor).includes(conf.id), 'quem cadastrou vê');
  assert.ok(seen(admin).includes(rest.id));
  assert.ok(seen(sigilo).includes(rest.id), 'pessoa escolhida vê o restrito');
  assert.ok(!seen(leitor).includes(rest.id));
  assert.throws(() => g.readFile(1, leitor, conf.id, { ip: '1.2.3.4' }), { status: 404 });
  assert.throws(() => g.documentDetail(1, leitor, rest.id), { status: 404 });
  const neg = db.prepare("SELECT COUNT(*) FROM ged_access WHERE action = 'negado' AND user_id = 3").pluck().get();
  assert.equal(neg, 2);
  // trocar a etiqueta fica na auditoria
  g.updateDocument(1, gestor, conf.id, { confidentiality: 'interno' });
  const a = db.prepare("SELECT detail FROM audit_log WHERE action = 'ged.documento_alterado' AND entity_id = ? ORDER BY id DESC").get(String(conf.id));
  assert.deepEqual(JSON.parse(a.detail).etiqueta, { de: 'confidencial', para: 'interno' });
  assert.ok(seen(leitor).includes(conf.id));
});

test('isolamento entre empresas: outra empresa não vê nem abre', () => {
  const d = g.listDocuments(1, admin)[0];
  assert.equal(g.listDocuments(2, outra).length, 0);
  assert.throws(() => g.documentDetail(2, outra, d.id), { status: 404 });
  assert.throws(() => g.readFile(2, outra, d.id), { status: 404 });
  assert.throws(() => g.addVersion(2, outra, d.id, {}, file(PDF)), { status: 404 });
  assert.equal(idx.searchAll(2, outra, { q: 'contrato' }).total, 0);
});

test('vencimentos e alertas: vencido, vencendo (antecedência por documento) e tarefa de renovação única', () => {
  const day = g.today();
  const venc = g.createDocument(1, gestor, { title: 'Alvará de funcionamento', category: 'alvara_licenca', expires_at: addDays(day, -2), responsible_id: 2 }, file(PDF));
  const breve = g.createDocument(1, gestor, { title: 'AVCB da loja', category: 'laudo', expires_at: addDays(day, 50), alert_days: 60 });
  const longe = g.createDocument(1, gestor, { title: 'Licença ambiental', category: 'alvara_licenca', expires_at: addDays(day, 50), alert_days: 15 });
  assert.equal(venc.expiry, 'vencido');
  assert.equal(breve.expiry, 'vencendo');
  assert.equal(longe.expiry, 'ok');
  assert.equal(breve.current_version, 0, 'documento sem arquivo é permitido (cadastro do vencimento)');
  const s = g.summary(1, gestor);
  assert.ok(s.vencidos >= 1 && s.vencendo >= 1 && s.sem_arquivo >= 2);
  const r = g.createRenewalTask(1, gestor, venc.id);
  assert.ok(r.renewal_task && r.renewal_task.due_date === day, 'prazo hoje quando já venceu');
  assert.throws(() => g.createRenewalTask(1, gestor, venc.id), { code: 'JA_TEM_TAREFA' });
  const t = db.prepare('SELECT assignee_id, priority FROM tasks WHERE id = ?').get(r.renewal_task.id);
  assert.equal(t.assignee_id, 2);
  assert.equal(t.priority, 'alta');
  // versão nova com validade nova libera uma nova tarefa
  const renewed = g.addVersion(1, gestor, venc.id, { expires_at: addDays(day, 365) }, file(PDF));
  assert.equal(renewed.expiry, 'ok');
  assert.equal(renewed.renewal_task_id, null);
});

test('arquivar exige motivo, não apaga e bloqueia alteração; reativar volta', () => {
  const d = g.createDocument(1, gestor, { title: 'Contrato antigo de internet', category: 'contrato_fornecedor' }, file(PDF));
  assert.throws(() => g.archiveDocument(1, gestor, d.id, {}), { code: 'MOTIVO' });
  const a = g.archiveDocument(1, gestor, d.id, { reason: 'Contrato encerrado' });
  assert.equal(a.status, 'arquivado');
  assert.throws(() => g.updateDocument(1, gestor, d.id, { title: 'Outro título' }), { code: 'ARQUIVADO' });
  assert.ok(!g.listDocuments(1, gestor).some((x) => x.id === d.id));
  assert.ok(g.listDocuments(1, gestor, { status: 'arquivado' }).some((x) => x.id === d.id));
  assert.equal(db.prepare('SELECT COUNT(*) FROM ged_versions WHERE document_id = ?').pluck().get(d.id), 1, 'arquivo continua guardado');
  assert.ok(g.readFile(1, gestor, d.id).buffer.length > 0);
  assert.equal(g.reactivateDocument(1, gestor, d.id).status, 'ativo');
  // pasta com documento ativo não pode ser arquivada
  const f = g.listFolders(1, gestor).find((x) => x.docs > 0);
  assert.throws(() => g.archiveFolder(1, gestor, f.id), { code: 'PASTA_COM_DOCUMENTOS' });
  const sug = g.createSuggestedFolders(1, gestor);
  const again = g.createSuggestedFolders(1, gestor);
  assert.ok(sug.created >= 1);
  assert.equal(again.created, 0, 'não duplica');
});

// ------------------------------------------------------------------ MODELOS
test('modelos: começam vazios, campos validados, PDF gerado vira documento com SHA-256', () => {
  assert.deepEqual(g.listTemplates(1, gestor), [], 'nenhum modelo pronto');
  assert.throws(() => g.saveTemplate(1, gestor, null, { name: 'Ruim', body: 'Texto com {{cliente.cpf}} e mais coisas aqui' }), { code: 'MODELO_INVALIDO' });
  const t = g.saveTemplate(1, gestor, null, { name: 'Declaração de vínculo', category: 'declaracao', body: '# DECLARAÇÃO\n\nA {{empresa.razao}}, CNPJ {{empresa.cnpj}}, declara que {{campo.nome}} presta serviços desde {{campo.inicio}}.\n\nCuiabá, {{data.extenso}}.' });
  assert.deepEqual(g.customFields(t.body), ['campo.nome', 'campo.inicio']);
  const prev = g.previewTemplate(1, leitor, t.id, { values: { nome: '<b>Fulano</b>' } });
  assert.ok(prev.html.includes('&lt;b&gt;Fulano&lt;/b&gt;'), 'valor escapado na prévia');
  assert.deepEqual(prev.missing, ['campo.inicio']);
  assert.throws(() => g.generateFromTemplate(1, gestor, t.id, { values: { nome: 'Fulano' } }), { code: 'CAMPOS_VAZIOS' });
  assert.throws(() => g.generateFromTemplate(1, leitor, t.id, { values: { nome: 'A', inicio: 'B' } }), { status: 403 });
  const doc = g.generateFromTemplate(1, gestor, t.id, { values: { nome: 'Fulano de Tal', inicio: '01/02/2025' }, confidentiality: 'interno' });
  assert.equal(doc.origin, 'modelo');
  assert.equal(doc.category, 'declaracao');
  assert.equal(doc.versions.length, 1);
  const f = g.readFile(1, gestor, doc.id);
  assert.equal(f.mime, 'application/pdf');
  const s = f.buffer.toString('latin1');
  assert.ok(s.startsWith('%PDF-'));
  assert.ok(s.includes('SAL ALUGUEL DE CARROS LTDA'), 'razão social do CNPJ padrão');
  assert.ok(s.includes('19.226.325/0001-15'));
  assert.ok(s.includes('Fulano de Tal'));
  assert.ok(s.includes(doc.code), 'número do documento no rodapé');
  assert.equal(doc.versions[0].sha256.length, 64);
  g.archiveTemplate(1, gestor, t.id);
  assert.throws(() => g.generateFromTemplate(1, gestor, t.id, { values: { nome: 'A', inicio: 'B' } }), { code: 'ARQUIVADO' });
});

// ------------------------------------------------------------------ RETENÇÃO
test('retenção: usa a política do Compliance e só relata (nada é apagado)', () => {
  const d = g.createDocument(1, gestor, { title: 'Contrato encerrado em 2018', category: 'contrato_fornecedor', issued_at: '2016-01-01', expires_at: '2018-01-01', retention_category: 'financeiro' }, file(PDF));
  g.createDocument(1, gestor, { title: 'Contrato recente', category: 'contrato_fornecedor', expires_at: addDays(g.today(), -30), retention_category: 'financeiro' }, file(PDF));
  assert.throws(() => g.createDocument(1, gestor, { title: 'Categoria ruim', retention_category: 'xpto' }), { code: 'RETENCAO' });
  let r = g.retentionReport(1, gestor);
  const fin = () => r.list.find((x) => x.category === 'financeiro');
  assert.equal(fin().sem_politica, true, 'sem prazo definido no Compliance, nada vence');
  assert.equal(fin().due.length, 0);
  db.prepare("INSERT INTO compliance_retention (company_id, category, months, action, updated_at) VALUES (1, 'financeiro', 60, 'revisar', 0)").run();
  r = g.retentionReport(1, gestor);
  assert.deepEqual(fin().due.map((x) => x.id), [d.id]);
  assert.equal(fin().due[0].retain_until, '2023-01-01');
  assert.equal(g.listDocuments(1, gestor).find((x) => x.id === d.id).status, 'ativo', 'continua ativo');
  assert.throws(() => g.retentionReport(1, leitor), { status: 403 });
});

// ------------------------------------------------------------------ BUSCA ÚNICA E VENCIMENTOS
test('busca única: cada módulo com a própria permissão; escopo de unidade tira as fontes de carros', () => {
  const day = g.today();
  const ent = emp.defaultEntity(1);
  emp.addDocument(1, admin, ent.id, { type: 'alvara', number: 'ALV-778', expires_at: addDays(day, 10) });
  const emp1 = db.prepare("INSERT INTO hr_employees (company_id, name, admission_date, created_at, updated_at) VALUES (1, 'Maria Colaboradora', '2024-01-01', 0, 0)").run().lastInsertRowid;
  db.prepare("INSERT INTO hr_documents (company_id, employee_id, type, expires_at, created_at, updated_at) VALUES (1, ?, 'aso', ?, 0, 0)").run(emp1, addDays(day, 5));
  db.prepare("INSERT INTO gov_certificates (company_id, kind, name, valid_until, created_at, updated_at) VALUES (1, 'fgts', 'CRF FGTS', ?, 0, 0)").run(addDays(day, 3));
  // admin vê tudo
  const a = idx.searchAll(1, admin, { q: 'alvar' });
  const keys = a.groups.map((x) => x.key);
  assert.ok(keys.includes('empresas'), 'alvará das Empresas do grupo (pelo rótulo do tipo)');
  assert.ok(keys.includes('ged'), 'alvará do repositório');
  assert.equal(a.groups.find((x) => x.key === 'empresas').items[0].number, 'ALV-778');
  // leitor do repositório não recebe Empresas (precisa de empresas.gerenciar)
  const l = idx.searchAll(1, leitor, { q: 'alvar' });
  assert.deepEqual(l.groups.map((x) => x.key), ['ged']);
  assert.ok(!l.searched.some((s) => s.startsWith('Empresas')));
  // RH só com rh.gerenciar, e sem o repositório
  const rh = idx.searchAll(1, rhUser, { q: 'Maria' });
  assert.deepEqual(rh.groups.map((x) => x.key), ['rh']);
  assert.equal(idx.searchAll(1, leitor, { q: 'Maria' }).total, 0);
  assert.throws(() => idx.searchAll(1, leitor, { q: 'a' }), { code: 'BUSCA_CURTA' });
  // restrito às unidades: sem OS e sinistros
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (8, 1, 1, 0)').run();
  const src = idx.sourcesInfo(1, restrito).list.map((x) => x.key);
  assert.ok(src.includes('licitacoes'));
  assert.ok(!src.includes('manutencao') && !src.includes('sinistros') && !src.includes('apolices'));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'ged.busca_unica'").get());
});

test('vencimentos unificados: repositório + módulos, só o que a pessoa pode ver', () => {
  const all = idx.expiringAll(1, admin, { dias: 30 });
  const srcs = new Set(all.list.map((x) => x.source));
  for (const k of ['ged', 'empresas', 'rh', 'licitacoes']) assert.ok(srcs.has(k), `tem ${k}`);
  assert.ok(all.list.every((x, i, arr) => i === 0 || arr[i - 1].expires_at <= x.expires_at), 'ordenado pela data');
  assert.ok(all.vencidos >= 0 && all.list.every((x) => ['vencido', 'vencendo'].includes(x.expiry)));
  const lic = idx.expiringAll(1, licUser, { dias: 30 });
  assert.deepEqual([...new Set(lic.list.map((x) => x.source))], ['licitacoes']);
  assert.equal(idx.expiringAll(1, atendente, { dias: 30 }).list.filter((x) => x.source !== 'clientes').length, 0);
});

// ------------------------------------------------------------------ ACESSO
test('quem acessa: só o administrador liga e desliga; gerenciar inclui ver', () => {
  assert.throws(() => g.setAccess(1, gestor, 5, { ver: true }), { status: 403 });
  let list = g.setAccess(1, admin, 5, { gerenciar: true });
  let p = list.find((x) => x.id === 5);
  assert.equal(p.ver, true); assert.equal(p.gerenciar, true); assert.equal(p.confidencial, false);
  const stored = JSON.parse(db.prepare('SELECT permissions FROM users WHERE id = 5').pluck().get());
  assert.ok(stored.includes('ged.gerenciar') && stored.includes('ged.ver'));
  list = g.setAccess(1, admin, 5, {});
  p = list.find((x) => x.id === 5);
  assert.equal(p.ver, false);
  assert.throws(() => g.setAccess(1, admin, 6, { ver: true }), { status: 404 }, 'pessoa de outra empresa');
  db.prepare("UPDATE users SET permissions = '[]' WHERE id = 5").run();
});

// ------------------------------------------------------------------ ROTAS
test('rotas: envio multipart, download com trilha, 403 para quem não tem permissão e 404 fora da empresa', async () => {
  assert.equal((await call(5, '/meta')).status, 403);
  assert.equal((await call(5, '/documentos')).status, 403);
  const fd = new FormData();
  fd.append('title', 'Contrato de aluguel da loja');
  fd.append('category', 'contrato_imovel');
  fd.append('confidentiality', 'confidencial');
  fd.append('file', new Blob([PDF], { type: 'application/pdf' }), 'aluguel.pdf');
  let res = await fetch(`${base}/documentos`, { method: 'POST', body: fd, headers: { 'x-user': '2' } });
  assert.equal(res.status, 200);
  const d = await res.json();
  assert.equal(d.current_version, 1);
  res = await call(3, `/documentos/${d.id}/arquivo`);
  assert.equal(res.status, 404, 'leitor sem ged.confidencial');
  res = await call(4, `/documentos/${d.id}/arquivo?view=1`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.match(res.headers.get('content-disposition'), /^inline/);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.equal(res.headers.get('x-integridade'), 'ok');
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(PDF));
  res = await call(6, `/documentos/${d.id}`);
  assert.equal(res.status, 404, 'outra empresa');
  res = await call(3, `/documentos`, { method: 'POST', body: { title: 'Sem permissão' } });
  assert.equal(res.status, 403);
  res = await call(1, '/busca?q=aluguel');
  assert.equal(res.status, 200);
  assert.ok((await res.json()).groups.some((x) => x.key === 'ged'));
  res = await call(1, '/vencimentos?dias=30');
  assert.equal(res.status, 200);
  const trail = await (await call(1, `/documentos/${d.id}`)).json();
  assert.ok(trail.access.some((a) => a.action === 'ver'));
  assert.ok(trail.access.some((a) => a.action === 'negado'));
});
