// Jurídico — gestão (migração 096): contratos com terceiros (alertas de fim, aviso prévio e reajuste; renovação,
// aditivo e reajuste com histórico), notificações extrajudiciais de cobrança a partir do Financeiro (rascunho →
// aprovação humana → envio; confere se as contas continuam em aberto), classificação de risco com histórico,
// provisão sugerida (CPC 25) e relatório para a diretoria, alertas diários por e-mail/WhatsApp (injetáveis),
// permissões (403), isolamento entre empresas e Lion bloqueado. Sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-jurgestao-'));

let db, jur, jg, mailer, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["juridico.ver"]');
const gestor = U(3, 'agent', 1, '["juridico.ver","juridico.gerenciar"]');
const gestorFin = U(4, 'agent', 1, '["juridico.ver","juridico.gerenciar","financeiro.ver"]');
const atendente = U(5);
const outra = U(6, 'admin', 2);
const lion = { type: 'lion' };
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF contrato-123');
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => { const dt = new Date(`${iso}T12:00:00Z`); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); };
const cpf = (nine) => {
  const d = String(nine).padStart(9, '0').split('').map(Number);
  for (const n of [10, 11]) { const s = d.reduce((a, x, i) => a + x * (n - i), 0); const r = (s * 10) % 11; d.push(r === 10 ? 0 : r); }
  return d.join('');
};
const cnpj = (twelve) => {
  const d = String(twelve).padStart(12, '0').split('').map(Number);
  for (const w of [[5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]]) { const s = w.reduce((a, x, i) => a + x * d[i], 0); const r = s % 11; d.push(r < 2 ? 0 : 11 - r); }
  return d.join('');
};
const DEVEDOR = cpf(123456780);
const OUTRO_DEV = cpf(987654320);
let finSeq = 0;
const conta = (cid, doc, cents, due, status = 'aberto', name = 'Cliente Devedor') => Number(db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, visible, source, created_at, updated_at)
  VALUES (?, 'cliente', ?, ?, ?, ?, ?, ?, 0, 'manual', 0, 0)`).run(cid, doc, name, `Locação ${++finSeq}`, cents, due, status).lastInsertRowid);
const MODELO = `# NOTIFICAÇÃO EXTRAJUDICIAL

**Notificante:** {{empresa.razao}}, CNPJ {{empresa.cnpj}}.

**Notificado(a):** {{notificado.nome}}, {{notificado.documento}}, {{notificado.endereco}}.

Débitos em aberto:
{{debito.lista}}

Total: {{debito.total}} (vencimento mais antigo {{debito.vencimento_mais_antigo}}). Prazo para pagar: {{debito.prazo_pagamento}}.

{{empresa.cidade}}, {{data.extenso}}.`;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  jur = await import('../src/juridico.js');
  jg = await import('../src/juridico-gestao.js');
  mailer = await import('../src/core/mailer.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `ug${id}`, cid);
  // o usuário 3 (gestor) tem as permissões gravadas no banco, para os alertas conferirem
  db.prepare("UPDATE users SET permissions = '[\"juridico.ver\",\"juridico.gerenciar\"]', phone = '65999990003' WHERE id = 3").run();
  db.prepare("UPDATE users SET role = 'admin' WHERE id IN (1, 6)").run();
  if (db.prepare('SELECT 1 FROM legal_entities WHERE company_id = 1 AND is_default = 1').get()) db.prepare("UPDATE legal_entities SET razao = 'SAL Locadora Teste Ltda', fantasia = 'SAL', cidade = 'Cuiabá', uf = 'MT' WHERE company_id = 1 AND is_default = 1").run();
  else db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, cidade, uf, is_default, active, created_at, updated_at) VALUES (1, 'SAL Locadora Teste Ltda', 'SAL', ?, 'Cuiabá', 'MT', 1, 1, 0, 0)").run(cnpj('112223330001'));
  db.prepare("INSERT INTO customers (company_id, type, name, doc, email, street, number, city, state, created_at, updated_at) VALUES (1, 'pf', 'Cliente Devedor', ?, 'devedor@example.com', 'Rua A', '10', 'Cuiabá', 'MT', 0, 0)").run(DEVEDOR);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: leitor.user, 3: gestor.user, 4: gestorFin.user, 5: atendente.user, 6: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/juridico', jur.juridicoRouter({ auth }));
  app.use('/api/juridico', jg.juridicoGestaoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); mailer._setMailer(null); });
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });

// ================================================================ contratos com terceiros
test('contratos com terceiros: cadastro, validações, alertas de fim, aviso prévio e reajuste', () => {
  const day = today();
  assert.throws(() => jg.createContract(1, gestor, { kind: 'xx', counterparty: 'A', object: 'Objeto' }), { code: 'TIPO_INVALIDO' });
  assert.throws(() => jg.createContract(1, gestor, { kind: 'servico', counterparty: 'Oficina', object: 'Manutenção', doc: '11111111111' }), { code: 'DOC_INVALIDO' });
  assert.throws(() => jg.createContract(1, gestor, { kind: 'servico', counterparty: 'Oficina', object: 'Manutenção', start_date: day, end_date: addDays(day, -1) }), { code: 'DATAS_INVALIDAS' });
  assert.throws(() => jg.createContract(1, gestor, { kind: 'servico', counterparty: 'Oficina', object: 'Manutenção', notice_days: 30 }), { code: 'AVISO_SEM_FIM' });
  // locação do pátio: termina em 80 dias, aviso prévio de 60 → último dia em 20 dias (alerta de aviso, sem alerta de fim)
  const k = jg.createContract(1, gestor, { kind: 'locacao_imovel', counterparty: 'Imobiliária Teste', doc: cnpj('445556660001'), object: 'Locação do pátio', start_date: addDays(day, -300), end_date: addDays(day, 80), auto_renew: '1', notice_days: 60, value: '4.500,00', value_period: 'mensal', responsible_id: 3, readjust_index: 'IGP-M', readjust_date: addDays(day, 10) });
  assert.match(k.code, /^CT-\d{5}$/);
  assert.equal(k.value_cents, 450000);
  assert.equal(k.notice_last_day, addDays(day, 20));
  const levels = k.alerts.map((a) => a.level).sort();
  assert.deepEqual(levels, ['aviso', 'reajuste']);
  assert.ok(k.entity_id, 'empresa padrão do grupo');
  // vencido e ainda vigente
  const v = jg.createContract(1, gestor, { kind: 'software', counterparty: 'Sistema X', object: 'Licença', end_date: addDays(day, -2) });
  assert.equal(v.alerts[0].level, 'vencido');
  const sem = jg.createContract(1, gestor, { kind: 'servico', counterparty: 'Limpeza', object: 'Limpeza da loja' });
  assert.equal(sem.alerts.length, 0, 'prazo indeterminado sem reajuste: sem alerta');
  assert.ok(jg.listContracts(1, leitor, { alerta: '1' }).some((x) => x.id === k.id));
  assert.ok(!jg.listContracts(1, leitor, { alerta: '1' }).some((x) => x.id === sem.id));
  assert.equal(jg.listContracts(1, leitor, { q: 'Imobili' }).length, 1);
  assert.equal(jg.listContracts(1, leitor, { q: k.code }).length, 1);
  assert.ok(jg.gestaoSummary(1).contratos_alerta >= 2);
});

test('contratos: renovação/aditivo/reajuste com antes e depois no histórico; encerrar exige motivo; tarefa opcional', () => {
  const day = today();
  const k = jg.createContract(1, gestor, { kind: 'servico', counterparty: 'Guincho Teste', object: 'Guincho 24h', start_date: addDays(day, -360), end_date: addDays(day, 5), value: 1000, value_period: 'mensal', responsible_id: 3, criar_tarefa: '1' });
  assert.ok(k.task_id, 'tarefa criada');
  assert.equal(db.prepare('SELECT due_date FROM tasks WHERE id = ?').get(k.task_id).due_date, addDays(day, 5));
  assert.throws(() => jg.amendContract(1, gestor, k.id, { kind: 'renovacao' }), { code: 'SEM_FIM' });
  assert.throws(() => jg.amendContract(1, gestor, k.id, { kind: 'reajuste' }), { code: 'SEM_VALOR' });
  let d = jg.amendContract(1, gestor, k.id, { kind: 'renovacao', new_end_date: addDays(day, 370), note: '1º termo aditivo' });
  assert.equal(d.end_date, addDays(day, 370));
  const ren = d.events.find((e) => e.kind === 'renovacao');
  assert.equal(ren.old_end, addDays(day, 5)); assert.equal(ren.new_end, addDays(day, 370));
  d = jg.amendContract(1, gestor, k.id, { kind: 'reajuste', new_value: '1.050,00', next_readjust_date: addDays(day, 365) });
  assert.equal(d.value_cents, 105000);
  const rj = d.events.find((e) => e.kind === 'reajuste');
  assert.equal(rj.old_value_cents, 100000); assert.equal(rj.new_value_cents, 105000);
  assert.throws(() => jg.setContractStatus(1, gestor, k.id, { status: 'encerrado' }), { code: 'SEM_MOTIVO' });
  d = jg.setContractStatus(1, gestor, k.id, { status: 'rescindido', reason: 'Troca de fornecedor' });
  assert.equal(d.status, 'rescindido'); assert.equal(d.alerts.length, 0);
  assert.throws(() => jg.amendContract(1, gestor, k.id, { kind: 'renovacao', new_end_date: addDays(day, 400) }), { code: 'CONTRATO_FECHADO' });
  assert.equal(jg.setContractStatus(1, gestor, k.id, { status: 'vigente', reason: 'Voltou' }).status, 'vigente');
  assert.ok(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action LIKE 'juridico.contrato_terceiro%'").pluck().get() >= 3);
});

test('contratos: anexo cifrado no disco, arquivar sem apagar; permissões e isolamento', async () => {
  const k = jg.createContract(1, gestor, { kind: 'fornecimento', counterparty: 'Peças Teste', object: 'Fornecimento de pneus' });
  const fd = new FormData(); fd.append('title', 'Contrato assinado'); fd.append('file', new Blob([PDF], { type: 'application/pdf' }), 'contrato.pdf');
  let r = await call(3, `/api/juridico/contratos-terceiros/${k.id}/documentos`, { method: 'POST', body: fd });
  assert.equal(r.status, 200); const { id: fid } = await r.json();
  const f = db.prepare('SELECT * FROM legal_contract_files WHERE id = ?').get(fid);
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'juridico', f.file));
  assert.ok(!raw.includes(Buffer.from('contrato-123')), 'arquivo cifrado no disco');
  r = await call(2, `/api/juridico/contratos-terceiros-documentos/${fid}/arquivo`); assert.equal(r.status, 200);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(PDF));
  jg.archiveContractFile(1, gestor, fid);
  assert.ok(db.prepare('SELECT archived_at FROM legal_contract_files WHERE id = ?').get(fid).archived_at, 'arquivado, não apagado');
  // permissões
  assert.throws(() => jg.createContract(1, leitor, { kind: 'servico', counterparty: 'X', object: 'Objeto' }), { status: 403 });
  assert.throws(() => jg.listContracts(1, atendente), { status: 403 });
  assert.throws(() => jg.listContracts(1, lion), { status: 403 });
  assert.equal((await call(5, '/api/juridico/contratos-terceiros')).status, 403);
  assert.equal((await call(2, '/api/juridico/contratos-terceiros', { method: 'POST', body: JSON.stringify({ kind: 'servico', counterparty: 'X', object: 'Objeto' }) })).status, 403);
  // isolamento
  assert.equal(jg.listContracts(2, outra).length, 0);
  assert.throws(() => jg.contractDetail(2, outra, k.id), { status: 404 });
  assert.equal((await call(6, `/api/juridico/contratos-terceiros/${k.id}`)).status, 404);
  assert.equal((await call(6, `/api/juridico/contratos-terceiros-documentos/${fid}/arquivo`)).status, 404);
});

// ================================================================ notificações de cobrança
test('notificações: candidatos vêm do Financeiro (vencidas há N dias); exige permissão do Financeiro', () => {
  const day = today();
  conta(1, DEVEDOR, 30000, addDays(day, -40));
  conta(1, DEVEDOR, 20000, addDays(day, -20));
  conta(1, DEVEDOR, 99900, addDays(day, 5));                // ainda não venceu: fica fora
  conta(1, DEVEDOR, 11100, addDays(day, -60), 'pago');      // paga: fica fora
  conta(1, OUTRO_DEV, 5000, addDays(day, -3), 'aberto', 'Outro Cliente');
  conta(2, DEVEDOR, 77700, addDays(day, -90));              // outra empresa: nunca aparece
  assert.throws(() => jg.noticeCandidates(1, gestor), { status: 403 }, 'sem financeiro.ver');
  const c15 = jg.noticeCandidates(1, gestorFin, { dias: 15 });
  const dev = c15.find((x) => x.doc === DEVEDOR);
  assert.equal(dev.qty, 2); assert.equal(dev.total_cents, 50000); assert.equal(dev.oldest_due, addDays(day, -40));
  assert.equal(dev.name, 'Cliente Devedor'); assert.equal(dev.email, 'devedor@example.com');
  assert.ok(!c15.some((x) => x.doc === OUTRO_DEV), 'vencida há 3 dias não entra com mínimo de 15');
  assert.ok(jg.noticeCandidates(1, gestorFin, { dias: 1 }).some((x) => x.doc === OUTRO_DEV));
  assert.equal(jg.noticeCandidates(1, gestorFin, { dias: 30 }).find((x) => x.doc === DEVEDOR).qty, 2, 'agrupa por cliente: basta uma conta vencida há 30 dias');
  assert.throws(() => jg.noticeCandidates(1, lion), { status: 403 });
});

test('notificações: rascunho do modelo → aprovação humana → envio por e-mail; nada sai sem aprovação', async () => {
  const day = today();
  const tpl = jur.saveTemplate(1, gestor, null, { name: 'Notificação de cobrança', category: 'notificacao', body: MODELO });
  assert.throws(() => jg.createNotice(1, gestorFin, { doc: DEVEDOR, template_id: tpl.id }), { code: 'SEM_PRAZO' });
  assert.throws(() => jg.createNotice(1, gestorFin, { doc: DEVEDOR, template_id: tpl.id, pay_by: day }), { code: 'PRAZO_INVALIDO' });
  assert.throws(() => jg.createNotice(1, gestorFin, { doc: cpf(111222330), template_id: tpl.id, pay_by: addDays(day, 10) }), { code: 'SEM_DEBITO' });
  assert.throws(() => jg.createNotice(1, gestor, { doc: DEVEDOR, template_id: tpl.id, pay_by: addDays(day, 10) }), { status: 403 }, 'sem financeiro.ver não gera');
  const n = jg.createNotice(1, gestorFin, { doc: DEVEDOR, template_id: tpl.id, pay_by: addDays(day, 10) });
  assert.match(n.code, /^NOT-\d{5}$/); assert.equal(n.status, 'rascunho');
  assert.equal(n.entries.length, 2); assert.equal(n.total_cents, 50000);
  assert.match(n.html, /Cliente Devedor/); assert.match(n.html, /R\$\s?500,00/); assert.match(n.html, /Rua A, 10/);
  assert.match(n.html, /Locação \d+ — vencimento .*<br>Locação/, 'lista com quebra de linha');
  assert.match(n.html, /SAL Locadora Teste Ltda/);
  assert.doesNotMatch(n.html, /Documentos que instruem|rol de documentos/i);
  // envio antes de aprovar: bloqueado
  await assert.rejects(jg.sendNotice(1, gestorFin, n.id, { channel: 'email' }), { code: 'NAO_APROVADA' });
  // página do rascunho marcada
  let r = await call(2, `/api/juridico/notificacoes/${n.id}/pagina`);
  assert.equal(r.status, 200); assert.match(await r.text(), /RASCUNHO/);
  // aprovação: confirmação expressa, só quem gerencia, Lion nunca
  assert.throws(() => jg.approveNotice(1, gestor, n.id, {}), { code: 'CONFIRMAR' });
  assert.throws(() => jg.approveNotice(1, leitor, n.id, { confirmo: '1' }), { status: 403 });
  assert.throws(() => jg.approveNotice(1, lion, n.id, { confirmo: '1' }), { status: 403 });
  r = await call(2, `/api/juridico/notificacoes/${n.id}/aprovar`, { method: 'POST', body: JSON.stringify({ confirmo: '1' }) });
  assert.equal(r.status, 403);
  const a = jg.approveNotice(1, gestor, n.id, { confirmo: '1' });
  assert.equal(a.status, 'aprovada'); assert.equal(a.approved_by, 3);
  // envio por e-mail (injetado): falha mantém aprovada com o erro
  mailer._setMailer(async () => { throw new Error('SMTP fora'); });
  await assert.rejects(jg.sendNotice(1, gestor, n.id, { channel: 'email' }), { code: 'ENVIO_FALHOU' });
  assert.equal(jg.noticeDetail(1, leitor, n.id).status, 'aprovada');
  const sent = [];
  mailer._setMailer(async (m) => { sent.push(m); return { sent: true }; });
  r = await call(3, `/api/juridico/notificacoes/${n.id}/enviar`, { method: 'POST', body: JSON.stringify({ channel: 'email' }) });
  assert.equal(r.status, 200);
  const s = await r.json();
  assert.equal(s.status, 'enviada'); assert.equal(s.sent_to, 'devedor@example.com');
  assert.equal(sent.length, 1); assert.equal(sent[0].to, 'devedor@example.com');
  assert.match(sent[0].text, /Cliente Devedor/); assert.doesNotMatch(sent[0].text, /<p>|<br>/);
  assert.match(sent[0].text, /SHA-256/);
  assert.throws(() => jg.cancelNotice(1, gestor, n.id, { reason: 'x' }), { code: 'JA_ENVIADA' });
  assert.ok(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'juridico.notificacao_enviada'").pluck().get() >= 1);
});

test('notificações: conta paga depois do rascunho bloqueia a aprovação; envio manual exige AR; cancelar com motivo', async () => {
  const day = today();
  const tpl = jur.listTemplates(1, gestor)[0];
  const doc = cpf(555666770);
  const e1 = conta(1, doc, 12000, addDays(day, -30), 'aberto', 'Devedor Dois');
  conta(1, doc, 8000, addDays(day, -25), 'aberto', 'Devedor Dois');
  const n = jg.createNotice(1, gestorFin, { doc, template_id: tpl.id, pay_by: addDays(day, 5) });
  assert.match(n.html, /Devedor Dois/, 'sem cadastro no CRM usa o nome do Financeiro');
  db.prepare("UPDATE fin_entries SET status = 'pago' WHERE id = ?").run(e1);
  assert.throws(() => jg.approveNotice(1, gestor, n.id, { confirmo: '1' }), { code: 'DEBITO_MUDOU' });
  assert.equal(jg.noticeDetail(1, leitor, n.id).all_still_open, false);
  assert.throws(() => jg.cancelNotice(1, gestor, n.id, {}), { code: 'SEM_MOTIVO' });
  assert.equal(jg.cancelNotice(1, gestor, n.id, { reason: 'Cliente pagou parte' }).status, 'cancelada');
  // nova notificação só com a conta em aberto; envio manual pelos Correios com AR
  const n2 = jg.createNotice(1, gestorFin, { doc, template_id: tpl.id, pay_by: addDays(day, 5) });
  assert.equal(n2.entries.length, 1);
  jg.approveNotice(1, gestorFin, n2.id, { confirmo: '1' });
  await assert.rejects(jg.sendNotice(1, gestor, n2.id, { channel: 'correios_ar' }), { code: 'SEM_RASTREIO' });
  const s = await jg.sendNotice(1, gestor, n2.id, { channel: 'correios_ar', tracking: 'BR123456789BR', date: day, to: 'Rua B, 20' });
  assert.equal(s.status, 'enviada'); assert.equal(s.tracking, 'BR123456789BR');
  // isolamento
  assert.equal(jg.listNotices(2, outra).length, 0);
  assert.throws(() => jg.noticeDetail(2, outra, n2.id), { status: 404 });
  assert.equal((await call(6, `/api/juridico/notificacoes/${n2.id}/pagina`)).status, 404);
  assert.equal((await call(5, '/api/juridico/notificacoes')).status, 403);
});

// ================================================================ risco, provisão e relatório
test('risco classificado por pessoa com histórico; provisão sugerida pelo CPC 25 (provável/possível/remoto/autora)', async () => {
  const before = jg.portfolio(1, leitor).totals;
  const c1 = jur.createCase(1, gestor, { kind: 'civel', side: 'reu', subject: 'Indenização por acidente', claim_value: '100.000,00', risk: 'provavel', risk_value: '40.000,00', risk_note: 'Laudo desfavorável' });
  const c2 = jur.createCase(1, gestor, { kind: 'trabalhista', side: 'reu', subject: 'Reclamação trabalhista', claim_value: '30.000,00', risk: 'possivel' });
  const c3 = jur.createCase(1, gestor, { kind: 'civel', side: 'reu', subject: 'Cobrança indevida', claim_value: '5.000,00', risk: 'remoto', risk_value: '0' });
  const c4 = jur.createCase(1, gestor, { kind: 'civel', side: 'autor', subject: 'Cobrança de avarias', claim_value: '8.000,00', risk: 'provavel' });
  const c5 = jur.createCase(1, gestor, { kind: 'civel', side: 'reu', subject: 'Sem classificação', claim_value: '1.000,00' });
  let d = jur.caseDetail(1, leitor, c1.id);
  assert.equal(d.risk_history.length, 1); assert.equal(d.risk_history[0].note, 'Laudo desfavorável'); assert.equal(d.risk_by_name, 'U3');
  jur.updateCase(1, gestor, c1.id, { risk: 'possivel', risk_note: 'Acordo em negociação' });
  d = jur.caseDetail(1, leitor, c1.id);
  assert.equal(d.risk_history.length, 2); assert.equal(d.risk_history[0].risk, 'possivel');
  jur.updateCase(1, gestor, c1.id, { subject: 'Indenização por acidente de trânsito' });
  assert.equal(jur.caseDetail(1, leitor, c1.id).risk_history.length, 2, 'alterar outro campo não gera histórico de risco');
  jur.updateCase(1, gestor, c1.id, { risk: 'provavel' });
  const p = jg.portfolio(1, leitor);
  const t = p.totals;
  assert.equal(t.provisao_sugerida_cents - before.provisao_sugerida_cents, 4000000, 'provável: estimativa da pessoa');
  assert.equal(t.passivo_contingente_cents - before.passivo_contingente_cents, 3000000, 'possível sem estimativa: valor da causa');
  assert.equal(t.remoto_qtd - before.remoto_qtd, 1);
  assert.equal(t.ativo_contingente_cents - before.ativo_contingente_cents, 800000, 'empresa autora: ativo contingente, não provisiona');
  assert.equal(t.sem_classificacao_qtd - before.sem_classificacao_qtd, 1);
  const row = (id) => p.cases.find((c) => c.id === id);
  assert.equal(row(c4.id).treatment, 'ativo_contingente');
  assert.equal(row(c5.id).treatment, 'classificar');
  assert.ok(row(c2.id).warnings.some((w) => /valor da causa/.test(w)));
  assert.equal(row(c3.id).basis_cents, 0);
  assert.match(p.source, /CPC 25/);
  // classificação antiga gera aviso de revisão
  db.prepare('UPDATE legal_cases SET risk_at = ? WHERE id = ?').run(Math.floor(Date.now() / 1000) - 200 * 86400, c2.id);
  assert.ok(jg.portfolio(1, leitor).cases.find((c) => c.id === c2.id).warnings.some((w) => /180 dias/.test(w)));
  // Lion e atendente não veem; outra empresa não vê
  assert.throws(() => jg.portfolio(1, lion), { status: 403 });
  assert.throws(() => jur.updateCase(1, lion, c1.id, { risk: 'remoto' }), { status: 403 });
  assert.throws(() => jur.updateCase(1, leitor, c1.id, { risk: 'remoto' }), { status: 403 });
  assert.equal(jg.portfolio(2, outra).cases.length, 0);
  assert.equal((await call(5, '/api/juridico/carteira')).status, 403);
  // relatório para a diretoria
  const r = await call(2, `/api/juridico/relatorio-diretoria?de=${addDays(today(), -30)}&ate=${today()}`);
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /Relatório jurídico para a diretoria/); assert.match(html, /Provisão sugerida/); assert.match(html, /CPC 25/);
  assert.match(html, /Contratos com terceiros/); assert.match(html, /Notificações extrajudiciais/);
  assert.doesNotMatch(html, /Cliente Devedor/, 'sem nomes de partes');
  assert.equal((await call(5, '/api/juridico/relatorio-diretoria')).status, 403);
  assert.equal((await call(6, '/api/juridico/relatorio-diretoria')).status, 200, 'outra empresa vê só o dela');
  assert.doesNotMatch(await (await call(6, '/api/juridico/relatorio-diretoria')).text(), /Indenização/);
});

// ================================================================ alertas diários
test('alertas diários: só para quem tem permissão; um por dia e por canal; e-mail e WhatsApp injetáveis', async () => {
  const day = today();
  const c = jur.createCase(1, gestor, { kind: 'civel', side: 'reu', subject: 'Caso com prazo', lawyer_kind: 'interno', lawyer_user_id: 3 });
  jur.addDeadline(1, gestor, c.id, { title: 'Contestação', due_date: addDays(day, 2), responsible_id: 3 });
  jur.addHearing(1, gestor, c.id, { kind: 'conciliacao', date: addDays(day, 3), time: '14:00' });
  assert.throws(() => jg.saveAlertSub(1, gestor, { user_id: 5, by_email: '1', email: 'a@example.com' }), { code: 'SEM_PERMISSAO_DESTINO' });
  assert.throws(() => jg.saveAlertSub(1, gestor, { user_id: 3, by_email: '1', email: 'invalido' }), { code: 'EMAIL_INVALIDO' });
  assert.throws(() => jg.saveAlertSub(1, leitor, { user_id: 3, by_email: '1', email: 'g@example.com' }), { status: 403 });
  assert.throws(() => jg.saveAlertSub(2, outra, { user_id: 3, by_email: '1', email: 'g@example.com' }), { code: 'USUARIO_INVALIDO' });
  jg.saveAlertSub(1, gestor, { user_id: 3, by_email: '1', email: 'gestor@example.com', by_whatsapp: '1', days: 7 });
  assert.ok(!jg.listAlertSubs(1, gestor).some((r) => r.user_id === 5), 'quem não tem permissão nem aparece');
  const items = jg.digestItems(1, 3, 7, day);
  assert.ok(items.deadlines >= 1 && items.hearings >= 1);
  assert.ok(items.lines.some((l) => /Contestação/.test(l)));
  assert.ok(!items.lines.some((l) => /Caso com prazo/.test(l)), 'sem objeto/partes no resumo');
  const mails = []; const was = [];
  const wa = { connected: () => true, check: async (p) => `${p}@s.whatsapp.net`, send: async (jid, text) => { was.push({ jid, text }); } };
  const deps = { sendMail: async (m) => { mails.push(m); }, wa };
  const noon = Date.parse(`${day}T16:00:00Z`);    // 12h em Cuiabá
  let r = await jg.runDigests({ t: noon, deps });
  assert.equal(mails.length, 1); assert.equal(was.length, 1);
  assert.equal(mails[0].to, 'gestor@example.com'); assert.match(was[0].jid, /65999990003/);
  r = await jg.runDigests({ t: noon, deps });
  assert.equal(mails.length, 1, 'no máximo um por dia e por canal'); assert.equal(r.sent.length, 0);
  assert.equal((await jg.runDigests({ t: Date.parse(`${day}T03:00:00Z`), deps })).skipped, 'fora do horário');
  // perdeu a permissão: não recebe mais
  db.prepare("UPDATE users SET permissions = '[]' WHERE id = 3").run();
  db.prepare('DELETE FROM legal_alert_log WHERE user_id = 3').run();   // limpeza só do teste
  await jg.runDigests({ t: noon, deps });
  assert.equal(mails.length, 1, 'sem permissão do Jurídico não recebe');
  db.prepare("UPDATE users SET permissions = '[\"juridico.ver\",\"juridico.gerenciar\"]' WHERE id = 3").run();
  // WhatsApp desconectado: registra falha, e-mail sai
  await jg.runDigests({ t: noon, deps: { sendMail: deps.sendMail, wa: { ...wa, connected: () => false } } });
  assert.equal(mails.length, 2);
  assert.equal(db.prepare("SELECT status FROM legal_alert_log WHERE user_id = 3 AND channel = 'whatsapp' AND day = ?").get(day).status, 'falhou');
  assert.ok(jg.alertLog(1, gestor).length >= 2);
  assert.equal((await call(2, '/api/juridico/alertas')).status, 403);
});

test('rotas novas: meta da gestão e Lion sem acesso a nada', async () => {
  const r = await call(2, '/api/juridico/gestao/meta');
  assert.equal(r.status, 200);
  const m = await r.json();
  assert.equal(m.can_manage, false); assert.ok(m.contract_kinds.locacao_imovel); assert.ok(m.send_channels.correios_ar);
  assert.equal((await call(5, '/api/juridico/gestao/meta')).status, 403);
  for (const fn of [() => jg.gestaoMeta(1, lion), () => jg.listNotices(1, lion), () => jg.createContract(1, lion, {}), () => jg.listAlertSubs(1, lion), () => jg.boardReport(1, lion)]) assert.throws(fn, { status: 403 });
  const perms = await import('../src/core/permissions.js');
  assert.equal(perms.can(lion, 'juridico.ver'), false);
  assert.equal(perms.can(lion, 'juridico.gerenciar'), false);
});
