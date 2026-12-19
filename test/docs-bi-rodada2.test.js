// SAL DOCS + BI rodada 2 (106): aviso automático de vencimento (desligado por padrão, uma tarefa por documento e
// vencimento, responsável, permissão do módulo, Lion bloqueado, isolamento), Licenciamento e certificados da
// Qualidade na busca única e nos vencimentos (cada um com a sua permissão), anexos opcionais no e-mail
// (retrocompatível), planilha XLSX no envio agendado do BI e a entrada "pncp" na Central de integrações.
// Sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-docsbi2-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, g, idx, av, mailer, xlsx, bi, integ, logs, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = []) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions: JSON.stringify(permissions) } });
const admin = U(1, 'admin');
const gestor = U(2, 'agent', 1, ['ged.ver', 'ged.gerenciar']);
const leitor = U(3, 'agent', 1, ['ged.ver']);
const resp = U(4, 'agent', 1, ['ged.ver']);
const licUser = U(5, 'agent', 1, ['licenciamento.ver']);
const qaUser = U(6, 'agent', 1, ['qualidade.ver']);
const outra = U(7, 'admin', 2);
const licOutra = U(8, 'agent', 2, ['licenciamento.ver', 'ged.ver']);
const relUser = U(9, 'agent', 1, ['relatorios.ver', 'relatorios.agendar', 'painel.ver']);
const lion = { type: 'lion' };
const ALL = [admin, gestor, leitor, resp, licUser, qaUser, outra, licOutra, relUser];
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
let day;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  g = await import('../src/ged/store.js');
  idx = await import('../src/ged/indice.js');
  av = await import('../src/ged/avisos.js');
  mailer = await import('../src/core/mailer.js');
  xlsx = await import('../src/core/xlsx.js');
  bi = await import('../src/bi.js');
  integ = await import('../src/integracoes.js');
  logs = await import('../src/core/integracoes-log.js');
  day = g.today();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of ALL) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET name = ?, role = ?, company_id = ?, permissions = ? WHERE id = ?').run(a.user.name, a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  const express = (await import('express')).default;
  const { gedRouter } = await import('../src/ged/routes.js');
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries(ALL.map((x) => [x.user.id, x.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/ged', gedRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/ged`;
});
after(() => { server?.close(); mailer?._setMailer(null); bi?._setChannels(); });
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
const tasksOf = (uid) => db.prepare('SELECT * FROM tasks WHERE assignee_id = ? ORDER BY id').all(uid);

// ------------------------------------------------------------------ AVISO AUTOMÁTICO DE VENCIMENTO
test('aviso de vencimento: desligado por padrão; só ged.gerenciar configura; Lion e leitor recusados', async () => {
  assert.equal(av.getConfig(1).ativo, false);
  assert.equal(av.runNotices(1).desligado, true);
  assert.throws(() => av.saveConfig(1, lion, { ativo: true }), { status: 403 });
  assert.throws(() => av.saveConfig(1, leitor, { ativo: true }), { status: 403 });
  assert.throws(() => av.configView(1, leitor), { status: 403 });
  assert.throws(() => av.runNow(1, gestor), { code: 'DESLIGADO' });
  assert.throws(() => av.saveConfig(1, gestor, { dias: 0 }), /1 a 180/);
  assert.throws(() => av.saveConfig(1, gestor, { responsavel_id: outra.user.id }), /pessoa ativa desta empresa/);
  assert.equal((await call(3, '/aviso-vencimento')).status, 403);
  assert.equal((await call(3, '/aviso-vencimento', { method: 'PUT', body: { ativo: true } })).status, 403);
  assert.equal((await call(2, '/aviso-vencimento')).status, 200);
});

test('aviso de vencimento: uma tarefa por documento e vencimento, para o responsável, com prazo na validade', () => {
  const soon = g.createDocument(1, gestor, { title: 'Alvará de funcionamento', category: 'alvara_licenca', expires_at: addDays(day, 10), responsible_id: resp.user.id });
  const far = g.createDocument(1, gestor, { title: 'Contrato de aluguel', category: 'contrato_fornecedor', expires_at: addDays(day, 200), responsible_id: resp.user.id });
  const venc = g.createDocument(1, gestor, { title: 'Laudo antigo', category: 'laudo', expires_at: addDays(day, -5), responsible_id: resp.user.id });
  const semResp = g.createDocument(1, gestor, { title: 'Apólice do prédio', category: 'apolice', expires_at: addDays(day, 5) });
  const cfg = av.saveConfig(1, gestor, { ativo: true, dias: 30 });
  assert.equal(cfg.ativo, true);
  assert.equal(cfg.ligado_por_nome, 'U2');
  const r = av.runNotices(1, { day });
  assert.equal(r.criadas, 1, 'só o que vence dentro da antecedência e ainda não venceu');
  assert.equal(r.sem_responsavel, 1, 'documento sem responsável e sem responsável padrão');
  const t = tasksOf(resp.user.id);
  assert.equal(t.length, 1);
  assert.match(t[0].title, /Alvará de funcionamento/);
  assert.equal(t[0].due_date, addDays(day, 10));
  assert.equal(t[0].created_by, gestor.user.id, 'em nome de quem ligou');
  assert.equal(db.prepare('SELECT renewal_task_id FROM ged_documents WHERE id = ?').pluck().get(soon.id), t[0].id, 'vira a tarefa de renovação do documento');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'ged.aviso_vencimento' AND entity_id = ?").get(String(soon.id)));
  // de novo: não duplica (uma vez por documento/vencimento)
  assert.equal(av.runNotices(1, { day }).criadas, 0);
  assert.equal(tasksOf(resp.user.id).length, 1);
  // botão manual respeita "uma por vez"
  assert.throws(() => g.createRenewalTask(1, gestor, soon.id), { code: 'JA_TEM_TAREFA' });
  // responsável padrão cobre o documento sem responsável
  av.saveConfig(1, gestor, { responsavel_id: leitor.user.id });
  const r2 = av.runNotices(1, { day });
  assert.equal(r2.criadas, 1);
  assert.equal(tasksOf(leitor.user.id)[0].due_date, addDays(day, 5));
  // documento longe e já vencido seguem sem tarefa
  assert.equal(db.prepare('SELECT COUNT(*) FROM ged_expiry_notices WHERE item_id IN (?, ?) AND source = ?').pluck().get(far.id, venc.id, 'ged'), 0);
  // renovou (validade nova) e entrou na antecedência de novo: novo aviso
  db.prepare("UPDATE tasks SET status = 'concluida' WHERE id = ?").run(t[0].id);
  db.prepare('UPDATE ged_documents SET expires_at = ? WHERE id = ?').run(addDays(day, 380), soon.id);
  assert.equal(av.runNotices(1, { day: addDays(day, 360) }).criadas >= 1, true);
  assert.equal(db.prepare("SELECT COUNT(*) FROM ged_expiry_notices WHERE source = 'ged' AND item_id = ?").pluck().get(soon.id), 2);
});

test('aviso de vencimento: módulos só com "incluir os módulos" e só se o responsável padrão tiver a permissão do módulo', () => {
  db.prepare("INSERT INTO gov_certificates (company_id, kind, name, valid_until, created_at, updated_at) VALUES (1, 'fgts', 'CRF FGTS', ?, 0, 0)").run(addDays(day, 7));
  assert.equal(av.runNotices(1, { day }).sem_permissao, 0, 'desligado: módulos fora');
  av.saveConfig(1, gestor, { incluir_modulos: true, responsavel_id: leitor.user.id });
  const r = av.runNotices(1, { day });
  assert.ok(r.sem_permissao >= 1, 'leitor não vê Licitações: não recebe a certidão');
  assert.equal(db.prepare("SELECT COUNT(*) FROM ged_expiry_notices WHERE source = 'licitacoes'").pluck().get(), 0);
  db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify(['ged.ver', 'licitacoes.ver']), leitor.user.id);
  const r2 = av.runNotices(1, { day });
  assert.equal(r2.criadas, 1);
  assert.match(tasksOf(leitor.user.id).pop().title, /CRF FGTS/);
  assert.equal(av.runNotices(1, { day }).criadas, 0, 'não repete');
  db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(leitor.user.permissions, leitor.user.id);
});

test('aviso de vencimento: isolamento entre empresas, autor desativado para tudo, rotas e runAll', async () => {
  const d2 = g.createDocument(2, outra, { title: 'Documento da outra', category: 'alvara_licenca', expires_at: addDays(day, 3), responsible_id: outra.user.id });
  assert.equal(av.getConfig(2).ativo, false, 'configuração é por empresa');
  assert.equal(db.prepare("SELECT COUNT(*) FROM ged_expiry_notices WHERE company_id = 2").pluck().get(), 0);
  av.saveConfig(2, outra, { ativo: true });
  assert.equal(av.runAll() >= 1, true);
  assert.equal(db.prepare("SELECT company_id FROM tasks WHERE assignee_id = ?").pluck().get(outra.user.id), 2);
  assert.equal(db.prepare("SELECT COUNT(*) FROM ged_expiry_notices WHERE company_id = 2 AND item_id = ?").pluck().get(d2.id), 1);
  // autor desativado: para até alguém salvar de novo
  db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(gestor.user.id);
  g.createDocument(1, admin, { title: 'Outro alvará', category: 'alvara_licenca', expires_at: addDays(day, 2), responsible_id: resp.user.id });
  assert.equal(av.runNotices(1, { day }).sem_autor, true);
  db.prepare('UPDATE users SET active = 1 WHERE id = ?').run(gestor.user.id);
  const rr = await call(2, '/aviso-vencimento/rodar', { method: 'POST' });
  assert.equal(rr.status, 200);
  assert.equal((await rr.json()).criadas, 1);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'ged.aviso_vencimento_config'").get());
});

// ------------------------------------------------------------------ BUSCA ÚNICA: LICENCIAMENTO E QUALIDADE
test('busca única e vencimentos: Licenciamento (só na matriz, com a permissão) e Qualidade (qualidade.ver)', () => {
  const lid = Number(db.prepare("INSERT INTO lic_licensees (company_id, razao_social, nome_fantasia, cnpj, status, contract_end, created_at, updated_at) VALUES (1, 'Licenciado Sinop Ltda', 'SAL Sinop', '11222333000181', 'ativo', ?, 0, 0)").run(addDays(day, 20)).lastInsertRowid);
  db.prepare("INSERT INTO lic_documents (company_id, licensee_id, title, file, file_name, created_at) VALUES (1, ?, 'Contrato de licença assinado', 'x.bin', 'contrato-sinop.pdf', 0)").run(lid);
  db.prepare("INSERT INTO qa_external (company_id, person_name, title, provider, done_at, expires_at, created_at, updated_at) VALUES (1, 'Maria Motorista', 'Direção defensiva', 'SEST SENAT', '2026-01-10', ?, 0, 0)").run(addDays(day, 15));
  db.prepare("INSERT INTO qa_certificates (company_id, code, hash, salt, user_id, kind, ref_id, version_key, person_name, title, completed_at, issued_at) VALUES (1, 'ABCD-EF12', 'h', 's', 6, 'material', 1, 'v1', 'João Atendente', 'Atendimento ao cliente', 0, 0)").run();
  // Licenciamento
  const s1 = idx.searchAll(1, licUser, { q: 'Sinop' });
  assert.ok(s1.groups.some((gr) => gr.key === 'licenciamento' && gr.items[0].title.includes('Contrato de licença')));
  assert.ok(s1.groups.some((gr) => gr.key === 'licenciamento_contratos'));
  assert.equal(idx.searchAll(1, qaUser, { q: 'Sinop' }).total, 0, 'sem a permissão do Licenciamento não vê');
  assert.equal(idx.searchAll(2, licOutra, { q: 'Sinop' }).total, 0, 'fora da matriz não vê o cadastro de licenciados');
  assert.ok(!idx.sourcesInfo(2, licOutra).list.some((s) => s.key.startsWith('licenciamento')));
  const v1 = idx.expiringAll(1, licUser, { dias: 30 });
  assert.ok(v1.list.some((x) => x.source === 'licenciamento_contratos' && x.owner === 'Licenciado Sinop Ltda'));
  // Qualidade
  const s2 = idx.searchAll(1, qaUser, { q: 'defensiva' });
  assert.equal(s2.groups.find((gr) => gr.key === 'qualidade_externos').items[0].owner, 'Maria Motorista');
  assert.ok(idx.searchAll(1, qaUser, { q: 'ABCD' }).groups.some((gr) => gr.key === 'qualidade_certificados'));
  assert.equal(idx.searchAll(1, licUser, { q: 'defensiva' }).total, 0, 'sem qualidade.ver não vê');
  assert.ok(idx.expiringAll(1, qaUser, { dias: 30 }).list.some((x) => x.source === 'qualidade_externos'));
  assert.throws(() => idx.searchAll(1, lion, { q: 'Sinop' }), { status: 403 });
  assert.equal(idx.searchAll(2, outra, { q: 'defensiva' }).total, 0, 'outra empresa não vê os certificados');
});

// ------------------------------------------------------------------ E-MAIL COM ANEXO (retrocompatível)
test('mailer: sem anexo manda igual a antes; anexos conferidos (quantidade, tamanho, nome)', async () => {
  const sent = [];
  mailer._setMailer((m) => { sent.push(m); return { sent: true }; });
  await mailer.sendMail({ to: 'a@sal.test', subject: 'Oi', text: 'texto' });
  assert.deepEqual(Object.keys(sent[0]).sort(), ['subject', 'text', 'to'], 'chamada antiga continua idêntica');
  await mailer.sendMail({ to: 'a@sal.test', subject: 'Oi', text: 't', attachments: [] });
  assert.equal(sent[1].attachments, undefined);
  await mailer.sendMail({ to: 'a@sal.test', subject: 'Oi', text: 't', attachments: [{ filename: 'rel\r\n"x/../a.xlsx', content: Buffer.from('PK'), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }] });
  assert.equal(sent[2].attachments.length, 1);
  assert.doesNotMatch(sent[2].attachments[0].filename, /[\r\n"/]/);
  await assert.rejects(mailer.sendMail({ to: 'a@sal.test', subject: 'x', text: 'x', attachments: Array.from({ length: 6 }, () => ({ filename: 'a', content: Buffer.from('1') })) }), { code: 'ANEXO_INVALIDO' });
  await assert.rejects(mailer.sendMail({ to: 'a@sal.test', subject: 'x', text: 'x', attachments: [{ filename: 'a', content: Buffer.alloc(mailer.MAX_ATTACHMENTS_BYTES + 1) }] }), { code: 'ANEXO_GRANDE' });
  await assert.rejects(mailer.sendMail({ to: 'a@sal.test', subject: 'x', text: 'x', attachments: [{ filename: 'a' }] }), { code: 'ANEXO_INVALIDO' });
  assert.equal(mailer.cleanAttachments([{ filename: 'a', content: Buffer.from('1'), contentType: 'x;evil' }])[0].contentType, 'application/octet-stream');
  mailer._setMailer(null);
});

// ------------------------------------------------------------------ BI: XLSX NO ENVIO AGENDADO
test('BI: envio agendado com "anexar Excel" leva a planilha das linhas que a pessoa pode ver; sem a opção, igual a antes', async () => {
  const saved = bi.createSaved(1, admin, { name: 'Funil do mês', report_key: 'kpi_funil', period: 'fixo', from: '2026-11-01', to: '2026-11-30', shared: 1 });
  const withX = bi.createSchedule(1, relUser, { saved_report_id: saved.id, frequency: 'diario', hour: 8, channels: { email: 1, xlsx: 1 }, recipients: [relUser.user.id] });
  assert.equal(withX.channels.xlsx, true);
  const noX = bi.createSchedule(1, relUser, { saved_report_id: saved.id, frequency: 'diario', hour: 8, channels: { email: 1 }, recipients: [relUser.user.id] });
  assert.equal(noX.channels.xlsx, undefined);
  const waOnly = bi.createSchedule(1, relUser, { saved_report_id: saved.id, frequency: 'diario', hour: 8, channels: { whatsapp: 1, xlsx: 1 }, recipients: [relUser.user.id] });
  assert.equal(waOnly.channels.xlsx, undefined, 'Excel só vai no e-mail');
  bi.updateSchedule(1, relUser, waOnly.id, { active: 0 });
  const mails = [];
  bi._setChannels({ mailReady: () => true, mail: async (m) => { mails.push(m); }, whatsapp: () => null, contact: () => ({ email: 'rel@sal.test', phone: null }) }, { delayMs: 0 });
  const r = await bi.runSchedules({ ms: Date.parse('2026-12-21T13:00:00Z') });
  assert.equal(r.enviados, 2);
  const a = mails.find((m) => m.attachments);
  const b = mails.find((m) => !m.attachments);
  assert.ok(a && b, 'um com anexo e um sem');
  assert.equal(Object.hasOwn(b, 'attachments'), false, 'sem a opção a chamada é a de sempre');
  assert.match(a.attachments[0].filename, /^funil_do_mes_2026-11-01_2026-11-30\.xlsx$/);
  assert.equal(a.attachments[0].content.subarray(0, 2).toString(), 'PK');
  assert.match(a.text, /Anexo: planilha/);
  const rows = xlsx.readXlsx(a.attachments[0].content);
  const flat = JSON.stringify(rows);
  assert.ok(flat.length > 2, 'planilha legível');
  bi._setChannels();
});

// ------------------------------------------------------------------ CENTRAL DE INTEGRAÇÕES: PNCP
test('Central de integrações: entrada "pncp" pelas consultas reais do módulo de Licitações', () => {
  const e = integ.CATALOG.find((x) => x.key === 'pncp');
  assert.ok(e, 'existe no catálogo');
  assert.equal(e.category, 'governo');
  assert.ok(integ.CATEGORIES.governo);
  assert.equal(e.detect(1).situation, 'inativa', 'sem consultas ainda: disponível, sem credencial');
  logs.logIntegration(1, 'pncp', true, 'Busca MT: 3 de 10 contratação(ões) em aberto');
  assert.equal(e.detect(1).situation, 'ativa');
  logs.logIntegration(1, 'pncp', false, 'Busca MT: O PNCP respondeu 503');
  const d = e.detect(1);
  assert.equal(d.situation, 'ativa');
  assert.ok(d.warning);
  assert.equal(e.detect(2).situation, 'inativa', 'log é por empresa');
  const list = integ.listIntegrations(1, admin);
  assert.ok(list.find((x) => x.key === 'pncp').last_log);
});
