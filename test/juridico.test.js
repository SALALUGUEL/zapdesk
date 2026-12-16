// Jurídico (Missão M14): número CNJ (formato e dígito verificador módulo 97), permissões (só pessoas; Lion nunca
// vê processos), isolamento entre empresas, partes ligadas ao CRM/RH, prazos com alerta (vencidos e 7 dias) e
// tarefa para o responsável, audiências, custos com lançamento EM ABERTO no Financeiro (nunca pago sozinho;
// acordo/condenação exigem confirmação humana), documentos cifrados, modelos com campos escapados, arquivar em
// vez de apagar, painel do gestor e rotas HTTP. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-juridico-'));

let db, jur, perms, dash, crm, rh, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["juridico.ver"]');
const gestor = U(3, 'agent', 1, '["juridico.ver","juridico.gerenciar"]');
const gestorFin = U(4, 'agent', 1, '["juridico.ver","juridico.gerenciar","financeiro.ver","financeiro.editar"]');
const atendente = U(5);
const outra = U(6, 'admin', 2);
const lion = { type: 'lion' };
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF peca-sigilosa-123');
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => { const dt = new Date(`${iso}T12:00:00Z`); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); };
/** CNPJ válido a partir de 12 dígitos. */
const cnpj = (twelve) => {
  const d = String(twelve).padStart(12, '0').split('').map(Number);
  for (const w of [[5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]]) { const s = w.reduce((a, x, i) => a + x * d[i], 0); const r = s % 11; d.push(r < 2 ? 0 : 11 - r); }
  return d.join('');
};
/** Número CNJ sintético válido (não é processo real). */
const cnjOk = (seq, year = '2025', j = '8', tr = '11', origin = '0041') => {
  const n7 = String(seq).padStart(7, '0');
  return `${n7}-${jur.cnjCheckDigits(n7, year, j, tr, origin)}.${year}.${j}.${tr}.${origin}`;
};
let seq = 1000;
const novo = (actor = gestor, b = {}) => jur.createCase(1, actor, { kind: 'civel', side: 'reu', subject: `Caso de teste ${++seq}`, ...b });

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  jur = await import('../src/juridico.js');
  perms = await import('../src/core/permissions.js');
  dash = await import('../src/lion/dashboard.js');
  crm = await import('../src/crm/customers.js');
  rh = await import('../src/rh.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: leitor.user, 3: gestor.user, 4: gestorFin.user, 5: atendente.user, 6: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/juridico', jur.juridicoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); });
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });

test('número CNJ: formato NNNNNNN-DD.AAAA.J.TR.OOOO e dígito verificador módulo 97', () => {
  const n = cnjOk(123);
  const r = jur.validateCnj(n);
  assert.equal(r.ok, true); assert.equal(r.formatted, n); assert.equal(r.digits.length, 20);
  // identidade da Resolução CNJ 65/2008: N A J TR O DD mod 97 = 1
  const d = r.digits; assert.equal(BigInt(d.slice(0, 7) + d.slice(9) + d.slice(7, 9)) % 97n, 1n);
  assert.equal(jur.validateCnj(n.replace(/\D/g, '')).formatted, n, 'aceita só os dígitos');
  const wrongDd = `${n.slice(0, 8)}${(Number(n[8]) + 1) % 10}${n.slice(9)}`;
  assert.equal(jur.validateCnj(wrongDd).ok, false);
  const swapped = `${n.slice(0, 5)}${n[6]}${n[5]}${n.slice(7)}`;
  if (swapped !== n) assert.equal(jur.validateCnj(swapped).ok, false, 'dígitos trocados não passam');
  assert.match(jur.validateCnj('123-45.2020.8.11.0041').error, /20 dígitos/);
  assert.equal(jur.validateCnj('abc').ok, false);
  assert.equal(jur.validateCnj(`0000001-${jur.cnjCheckDigits('0000001', '2025', '0', '11', '0041')}.2025.0.11.0041`).ok, false, 'segmento J = 0 inválido');
  assert.throws(() => novo(gestor, { cnj_number: wrongDd }), { code: 'CNJ_INVALIDO' });
  const c = novo(gestor, { cnj_number: n });
  assert.equal(c.cnj_formatted, n);
  assert.throws(() => novo(gestor, { cnj_number: n }), { code: 'CNJ_REPETIDO' });
  const adm = novo(gestor, { kind: 'transito', other_number: 'AIT X123456', subject: 'Recurso de multa' });
  assert.equal(adm.cnj_number, null); assert.equal(adm.display_number, 'AIT X123456');
});

test('permissões novas são só de pessoas, fora do padrão do atendente; Lion e atendente bloqueados', () => {
  for (const p of ['juridico.ver', 'juridico.gerenciar']) {
    assert.ok(perms.PERMISSIONS[p], p);
    assert.ok(perms.HUMAN_ONLY.has(p), `${p} é HUMAN_ONLY`);
    assert.equal(perms.can(lion, p), false);
    assert.equal(perms.can(atendente, p), false);
    assert.equal(perms.can(admin, p), true);
  }
  assert.throws(() => jur.listCases(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => jur.caseDetail(1, lion, 1), { code: 'SEM_PERMISSAO' });
  assert.throws(() => jur.agenda(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => jur.listTemplates(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => jur.listCases(1, atendente), { code: 'SEM_PERMISSAO' });
  assert.throws(() => jur.createCase(1, leitor, { kind: 'civel', subject: 'Teste leitor' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => jur.createCase(1, lion, { kind: 'civel', subject: 'Teste Lion' }), { code: 'SEM_PERMISSAO' });
  assert.ok(Array.isArray(jur.listCases(1, leitor)));
});

test('cadastro: validações, empresa padrão, advogado externo com OAB, partes do CRM/RH e texto livre', () => {
  assert.throws(() => jur.createCase(1, gestor, { kind: 'xx', subject: 'Teste' }), { code: 'TIPO_INVALIDO' });
  assert.throws(() => jur.createCase(1, gestor, { kind: 'civel', subject: '' }), { code: 'SEM_OBJETO' });
  assert.throws(() => novo(gestor, { lawyer_kind: 'externo' }), { code: 'SEM_ADVOGADO' });
  assert.throws(() => novo(gestor, { lawyer_kind: 'externo', lawyer_name: 'Dra. Teste', lawyer_oab: 'XYZ' }), { code: 'OAB_INVALIDA' });
  const c = novo(gestor, { lawyer_kind: 'externo', lawyer_name: 'Advogada Teste', lawyer_office: 'Escritório Teste', lawyer_oab: 'MT 12345', claim_value: '10.000,50', risk: 'possivel' });
  assert.match(c.code, /^JUR-\d{5}$/);
  assert.equal(c.claim_cents, 1000050); assert.equal(c.risk_label, 'Possível');
  const def = db.prepare('SELECT id FROM legal_entities WHERE company_id = 1 AND is_default = 1').get();
  if (def) assert.equal(c.entity_id, def.id, 'empresa padrão do grupo');
  const cu = crm.createCustomer(1, { type: 'user', user: { id: 1, role: 'admin', company_id: 1 } }, { name: 'Cliente Jurídico Teste', doc: '52998224725' });
  jur.addParty(1, gestor, c.id, { role: 'autor', customer_id: cu.id });
  const emp = rh.createEmployee(1, admin, { name: 'Colaborador Jurídico Teste', admission_date: '2024-01-10' });
  jur.addParty(1, gestor, c.id, { role: 'testemunha', employee_id: emp.id });
  jur.addParty(1, gestor, c.id, { role: 'terceiro', name: 'Terceiro Livre', doc: '' });
  assert.throws(() => jur.addParty(1, gestor, c.id, { role: 'autor', name: 'Parte X', doc: '123' }), { code: 'DOC_INVALIDO' });
  const d = jur.caseDetail(1, leitor, c.id);
  assert.equal(d.parties.length, 3);
  assert.equal(d.parties[0].name, 'Cliente Jurídico Teste'); assert.equal(d.parties[0].customer_id, cu.id);
  assert.equal(d.parties[1].employee_id, emp.id);
  assert.equal(d.can_manage, false, 'leitor não gerencia');
  assert.ok(jur.listCases(1, gestor, { q: 'Cliente Jurídico' }).some((x) => x.id === c.id), 'busca pelo nome da parte');
  assert.ok(jur.listCases(1, gestor, { q: c.code }).some((x) => x.id === c.id), 'busca pelo código JUR');
});

test('isolamento entre empresas: outra empresa não vê nem liga registros de outra', () => {
  const c = novo();
  assert.throws(() => jur.caseDetail(2, outra, c.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => jur.updateCase(2, outra, c.id, { subject: 'invasão' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => jur.addDeadline(2, outra, c.id, { title: 'Prazo invasor', due_date: today() }), { code: 'NAO_ENCONTRADO' });
  assert.equal(jur.listCases(2, outra).some((x) => x.id === c.id), false);
  const fine2 = Number(db.prepare("INSERT INTO fleet_fines (company_id, plate, infraction_date, created_at, updated_at) VALUES (2, 'ABC1D23', '2026-01-01', 0, 0)").run().lastInsertRowid);
  assert.throws(() => jur.updateCase(1, gestor, c.id, { fine_id: fine2 }), { code: 'REFERENCIA_INVALIDA' });
  const fine1 = Number(db.prepare("INSERT INTO fleet_fines (company_id, plate, ait, infraction_date, created_at, updated_at) VALUES (1, 'XYZ9A87', 'AIT777', '2026-01-02', 0, 0)").run().lastInsertRowid);
  const up = jur.updateCase(1, gestor, c.id, { fine_id: fine1 });
  assert.equal(up.fine_ait, 'AIT777');
  const cu2 = crm.createCustomer(2, { type: 'user', user: { id: 6, role: 'admin', company_id: 2 } }, { name: 'Cliente da Outra', doc: '11144477735' });
  assert.throws(() => jur.addParty(1, gestor, c.id, { role: 'autor', customer_id: cu2.id }), { code: 'CLIENTE_INVALIDO' });
  assert.equal(jur.agenda(2, outra).deadlines.length, 0);
});

test('prazos: alerta de vencidos e de vencendo em 7 dias, tarefa para o responsável, cumprir/reabrir/cancelar', async () => {
  const tarefas = await import('../src/tarefas.js');
  const c = novo();
  const venc = jur.addDeadline(1, gestor, c.id, { title: 'Contestação', due_date: addDays(today(), -1), responsible_id: 2 });
  const prox = jur.addDeadline(1, gestor, c.id, { title: 'Réplica', due_date: addDays(today(), 3), responsible_id: 2, criar_tarefa: '1' });
  const longe = jur.addDeadline(1, gestor, c.id, { title: 'Memoriais', due_date: addDays(today(), 30) });
  assert.equal(venc.alert, 'vencido'); assert.equal(prox.alert, 'vencendo'); assert.equal(longe.alert, null);
  assert.throws(() => jur.addDeadline(1, gestor, c.id, { title: 'Sem data' }), { code: 'SEM_DATA' });
  assert.throws(() => jur.addDeadline(1, gestor, c.id, { title: 'Resp. de fora', due_date: today(), responsible_id: 6 }), { code: 'RESPONSAVEL_INVALIDO' });
  // tarefa criada para o responsável, sem nomes das partes
  assert.ok(prox.task_id);
  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(prox.task_id);
  assert.equal(task.assignee_id, 2); assert.equal(task.due_date, prox.due_date); assert.equal(task.company_id, 1);
  assert.match(task.title, /Prazo jurídico: Réplica/);
  assert.match(task.description, /JUR-\d{5}/);
  const a = jur.alerts(1);
  assert.ok(a.deadlines.some((x) => x.id === venc.id && x.alert === 'vencido'));
  assert.ok(a.deadlines.some((x) => x.id === prox.id && x.alert === 'vencendo'));
  assert.equal(a.deadlines.some((x) => x.id === longe.id), false, '30 dias fica fora do alerta de 7 dias');
  const s = jur.companySummary(1);
  assert.ok(s.prazos_vencidos >= 1); assert.ok(s.prazos_7_dias >= 1);
  // cumprir conclui a tarefa; reabrir exige motivo
  const done = jur.completeDeadline(1, gestor, prox.id);
  assert.equal(done.status, 'cumprido'); assert.equal(done.alert, null);
  assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(prox.task_id).status, 'concluida');
  assert.throws(() => jur.completeDeadline(1, gestor, prox.id), { code: 'PRAZO_FECHADO' });
  assert.throws(() => jur.reopenDeadline(1, gestor, prox.id, {}), { code: 'SEM_MOTIVO' });
  assert.equal(jur.reopenDeadline(1, gestor, prox.id, { reason: 'marcado por engano' }).status, 'aberto');
  assert.throws(() => jur.cancelDeadline(1, gestor, longe.id, {}), { code: 'SEM_MOTIVO' });
  assert.equal(jur.cancelDeadline(1, gestor, longe.id, { reason: 'desnecessário' }).status, 'cancelado');
  assert.ok(db.prepare('SELECT 1 FROM legal_deadlines WHERE id = ?').get(longe.id), 'cancelado continua guardado');
  assert.ok(tarefas.listTasks(1, U(2), { scope: 'minhas' }).some((t) => t.id === prox.task_id), 'tarefa aparece em "minhas tarefas" do responsável');
});

test('audiências e andamentos: alerta da semana, resultado, redesignação e andamento riscado (não apagado)', () => {
  const c = novo();
  assert.throws(() => jur.addHearing(1, gestor, c.id, { kind: 'conciliacao', date: today(), link: 'http://inseguro' }), { code: 'LINK_INVALIDO' });
  const h = jur.addHearing(1, gestor, c.id, { kind: 'conciliacao', date: addDays(today(), 2), time: '14:30', link: 'https://exemplo.invalid/sala' });
  assert.ok(jur.alerts(1).hearings.some((x) => x.id === h.id && !x.past));
  assert.throws(() => jur.updateHearing(1, gestor, h.id, { status: 'redesignada' }), { code: 'SEM_DATA' });
  const r = jur.updateHearing(1, gestor, h.id, { status: 'redesignada', date: addDays(today(), 20) });
  assert.equal(r.status, 'agendada'); assert.equal(r.date, addDays(today(), 20));
  assert.throws(() => jur.updateHearing(1, gestor, h.id, { status: 'cancelada' }), { code: 'SEM_MOTIVO' });
  assert.equal(jur.updateHearing(1, gestor, h.id, { status: 'realizada', result_note: 'Sem acordo' }).status, 'realizada');
  const passada = jur.addHearing(1, gestor, c.id, { kind: 'instrucao', date: addDays(today(), -2) });
  assert.ok(jur.alerts(1).hearings.some((x) => x.id === passada.id && x.past), 'audiência passada sem resultado aparece');
  const ev = jur.addEvent(1, gestor, c.id, { body: 'Juntada de documento' });
  assert.throws(() => jur.addEvent(1, leitor, c.id, { body: 'tentativa' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => jur.cancelEvent(1, gestor, ev.id, {}), { code: 'SEM_MOTIVO' });
  jur.cancelEvent(1, gestor, ev.id, { reason: 'lançado no processo errado' });
  const row = db.prepare('SELECT * FROM legal_events WHERE id = ?').get(ev.id);
  assert.ok(row && row.canceled_at, 'andamento riscado continua guardado');
  assert.ok(jur.caseDetail(1, gestor, c.id).events.some((e) => e.kind === 'sistema' && /Audiência/.test(e.body)), 'histórico automático');
});

test('custos: lançamento opcional EM ABERTO no Financeiro (source juridico, exige financeiro.editar), nunca pago; acordo exige confirmação', () => {
  const c = novo();
  const x = jur.addCost(1, gestor, c.id, { kind: 'custas', direction: 'pagar', amount: '150,00' });
  assert.equal(x.amount_cents, 15000); assert.equal(x.fin_entry_id, null);
  assert.throws(() => jur.addCost(1, gestor, c.id, { kind: 'custas', direction: 'pagar', amount: '10', lancar_financeiro: '1', doc: cnpj(112223330001) }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => jur.addCost(1, gestorFin, c.id, { kind: 'custas', direction: 'pagar', amount: '10', lancar_financeiro: '1', doc: '123' }), { code: 'DOC_INVALIDO' });
  assert.throws(() => jur.addCost(1, gestor, c.id, { kind: 'acordo', direction: 'pagar', amount: '5000' }), { code: 'CONFIRMAR_DECISAO' });
  assert.throws(() => jur.addCost(1, gestor, c.id, { kind: 'condenacao', direction: 'pagar', amount: '5000' }), { code: 'CONFIRMAR_DECISAO' });
  const ac = jur.addCost(1, gestorFin, c.id, { kind: 'acordo', direction: 'pagar', amount: '5.000,00', confirmo: '1', lancar_financeiro: '1', doc: cnpj(112223330001), name: 'Parte Credora Teste', due_date: addDays(today(), 10) });
  assert.equal(ac.confirmed_by, 4);
  const fe = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(ac.fin_entry_id);
  assert.equal(fe.status, 'aberto', 'nunca pago sozinho');
  assert.equal(fe.source, 'juridico'); assert.equal(fe.source_ref, `jc:${ac.id}`);
  assert.equal(fe.audience, 'fornecedor'); assert.equal(fe.visible, 0, 'não aparece no site');
  assert.equal(fe.amount_cents, 500000); assert.equal(fe.plate, null, 'sem placa: fora da rentabilidade');
  assert.equal(fe.paid_at ?? null, null);
  const rec = jur.addCost(1, gestorFin, c.id, { kind: 'honorarios_sucumbencia', direction: 'receber', amount: '800', lancar_financeiro: '1', doc: '52998224725' });
  assert.equal(db.prepare('SELECT audience, status FROM fin_entries WHERE id = ?').get(rec.fin_entry_id).audience, 'cliente');
  const d = jur.caseDetail(1, gestor, c.id);
  assert.equal(d.totals.pagar_cents, 15000 + 500000); assert.equal(d.totals.receber_cents, 80000);
  assert.throws(() => jur.cancelCost(1, gestor, x.id, {}), { code: 'SEM_MOTIVO' });
  assert.equal(jur.cancelCost(1, gestor, x.id, { reason: 'lançado em dobro' }).status, 'cancelado');
  assert.ok(db.prepare('SELECT 1 FROM legal_costs WHERE id = ?').get(x.id), 'cancelado continua guardado');
  assert.equal(jur.caseDetail(1, gestor, c.id).totals.pagar_cents, 500000);
  // nada no módulo dá baixa no Financeiro
  const src = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '../src/juridico.js'), 'utf8');
  assert.equal(/status\s*=\s*'pago'|markPaid|payEntry/.test(src), false);
});

test('documentos: cifrados no disco, leitura com permissão e ARQUIVAR (não apaga); situação arquivada/encerrada guarda tudo', () => {
  const c = novo();
  assert.throws(() => jur.addFile(1, gestor, c.id, { kind: 'peticao' }, { buffer: Buffer.from('texto qualquer para não ser pdf'), originalname: 'x.txt' }), { code: 'ARQUIVO_INVALIDO' });
  const f = jur.addFile(1, gestor, c.id, { kind: 'peticao', title: 'Inicial' }, { buffer: PDF, originalname: 'inicial.pdf' });
  assert.equal(f.file, undefined, 'nome no disco não sai na API');
  const row = db.prepare('SELECT file FROM legal_files WHERE id = ?').get(f.id);
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'juridico', row.file));
  assert.equal(raw.includes(Buffer.from('peca-sigilosa-123')), false, 'conteúdo cifrado');
  assert.deepEqual(jur.readFile(1, leitor, f.id).buffer, PDF);
  assert.throws(() => jur.readFile(1, lion, f.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => jur.readFile(2, outra, f.id), { code: 'NAO_ENCONTRADO' });
  const arq = jur.archiveFile(1, gestor, f.id, { reason: 'substituída' });
  assert.ok(arq.archived_at);
  assert.ok(fs.existsSync(path.join(process.env.DATA_DIR, 'juridico', row.file)), 'arquivo continua no disco');
  jur.addDeadline(1, gestor, c.id, { title: 'Prazo pendente', due_date: addDays(today(), 5) });
  assert.throws(() => jur.setStatus(1, gestor, c.id, { status: 'arquivado' }), { code: 'SEM_MOTIVO' });
  const a = jur.setStatus(1, gestor, c.id, { status: 'arquivado', reason: 'baixa definitiva' });
  assert.equal(a.status, 'arquivado'); assert.equal(a.open_deadlines_warning, 1);
  assert.throws(() => jur.setStatus(1, gestor, c.id, { status: 'encerrado' }), { code: 'SEM_RESULTADO' });
  const e = jur.setStatus(1, gestor, c.id, { status: 'encerrado', outcome: 'acordo' });
  assert.equal(e.outcome_label, 'Acordo');
  assert.equal(jur.setStatus(1, gestor, c.id, { status: 'ativo', reason: 'recurso' }).outcome, null);
  assert.ok(db.prepare('SELECT 1 FROM legal_cases WHERE id = ?').get(c.id));
  const src = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '../src/juridico.js'), 'utf8');
  assert.equal(/DELETE\s+FROM|unlinkSync|rmSync|\.unlink\(/i.test(src), false, 'o módulo nunca apaga');
});

test('modelos: campos conhecidos, valores do processo ESCAPADOS, documento congelado com SHA-256, nada enviado', () => {
  assert.throws(() => jur.saveTemplate(1, gestor, null, { name: 'Ruim', body: 'Texto com {{campo.inexistente}} e mais texto' }), { code: 'MODELO_INVALIDO' });
  assert.throws(() => jur.saveTemplate(1, leitor, null, { name: 'Leitor', body: 'Um texto qualquer {{processo.numero}}' }), { code: 'SEM_PERMISSAO' });
  const t = jur.saveTemplate(1, gestor, null, { name: 'Notificação (exemplo)', body: '# NOTIFICAÇÃO {{processo.codigo}}\n\n**Notificado:** {{parte_contraria.nome}}\n\nProcesso {{processo.numero}} — {{empresa.razao}}\n\nCliente: {{cliente.nome}} · {{data.hoje}}' });
  const n = cnjOk(777);
  const c = novo(gestor, { side: 'autor', cnj_number: n, subject: 'Cobrança' });
  jur.addParty(1, gestor, c.id, { role: 'reu', name: '<script>alert(1)</script> & Cia' });
  const p = jur.previewDocument(1, leitor, c.id, { template_id: t.id });
  assert.equal(p.html.includes('<script>'), false, 'valor escapado');
  assert.ok(p.html.includes('&lt;script&gt;alert(1)&lt;/script&gt; &amp; Cia'));
  assert.ok(p.html.includes(n)); assert.ok(p.html.includes(`<h1>NOTIFICAÇÃO ${c.code}</h1>`));
  assert.ok(p.html.includes('<strong>Notificado:</strong>'));
  assert.equal(db.prepare('SELECT COUNT(*) FROM legal_generated WHERE case_id = ?').pluck().get(c.id), 0, 'prévia não grava');
  assert.throws(() => jur.generateDocument(1, leitor, c.id, { template_id: t.id }), { code: 'SEM_PERMISSAO' });
  const g = jur.generateDocument(1, gestor, c.id, { template_id: t.id });
  assert.match(g.sha256, /^[0-9a-f]{64}$/);
  const page = jur.generatedPage(1, leitor, g.id);
  assert.ok(page.includes(g.sha256)); assert.equal(page.includes('<script>alert'), false);
  assert.throws(() => jur.generatedPage(2, outra, g.id), { code: 'NAO_ENCONTRADO' });
  // modelo com HTML no texto: o próprio texto do modelo também é escapado
  const t2 = jur.saveTemplate(1, gestor, null, { name: 'Com HTML', body: '<img src=x onerror=alert(1)> {{processo.codigo}} texto' });
  assert.equal(jur.previewDocument(1, gestor, c.id, { template_id: t2.id }).html.includes('<img'), false);
  // arquivar modelo (não apaga) e não gera mais com ele
  jur.archiveTemplate(1, gestor, t2.id);
  assert.ok(db.prepare('SELECT archived_at FROM legal_templates WHERE id = ?').get(t2.id).archived_at);
  assert.throws(() => jur.generateDocument(1, gestor, c.id, { template_id: t2.id }), { code: 'ARQUIVADO' });
  assert.equal(jur.listTemplates(1, gestor).some((x) => x.id === t2.id), false);
  assert.throws(() => jur.saveTemplate(2, outra, t.id, { name: 'Invasão', body: 'texto do invasor com mais de vinte' }), { code: 'NAO_ENCONTRADO' });
  // o motor é o mesmo do contrato de locação
  const store = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '../src/contracts/store.js'), 'utf8');
  assert.match(store, /export function renderMarkup/);
  assert.equal(jur.listTemplates(1, gestor).filter((x) => /exemplo/i.test(x.name)).length, 1, 'nenhum modelo é criado sozinho');
});

test('painel do gestor: cartão do Jurídico com contadores', () => {
  const s = jur.companySummary(1);
  for (const k of ['processos_ativos', 'processos_suspensos', 'prazos_vencidos', 'prazos_7_dias', 'audiencias_7_dias', 'audiencias_sem_resultado']) assert.equal(typeof s[k], 'number', k);
  assert.ok(s.processos_ativos > 0);
  const o = dash.dashboard(1, { period: '30d' }).operacao;
  assert.equal(o.juridico.processos_ativos, s.processos_ativos);
  assert.equal(jur.hasData(2), false);
  assert.equal(dash.dashboard(2, { period: '30d' }).operacao.juridico, null);
});

test('rotas HTTP: permissões, isolamento, CNJ, prazo, documento cifrado e geração', async () => {
  assert.equal((await call(5, '/api/juridico/processos')).status, 403);
  assert.equal((await call(2, '/api/juridico/processos', { method: 'POST', body: JSON.stringify({ kind: 'civel', subject: 'Leitor tenta' }) })).status, 403);
  let r = await call(3, '/api/juridico/processos', { method: 'POST', body: JSON.stringify({ kind: 'trabalhista', side: 'reu', subject: 'Via rota', cnj_number: cnjOk(4242, '2024', '5', '23', '0001'), parties: [{ role: 'autor', name: 'Reclamante Teste' }] }) });
  assert.equal(r.status, 200);
  const c = await r.json();
  assert.equal(c.parties.length, 1);
  r = await call(3, `/api/juridico/cnj?numero=${encodeURIComponent('0000001-00.2024.8.11.0001')}`);
  assert.equal((await r.json()).ok, false);
  assert.equal((await call(6, `/api/juridico/processos/${c.id}`)).status, 404);
  r = await call(2, `/api/juridico/processos/${c.id}`);
  assert.equal(r.status, 200);
  r = await call(3, `/api/juridico/processos/${c.id}/prazos`, { method: 'POST', body: JSON.stringify({ title: 'Defesa', due_date: addDays(today(), 2), responsible_id: 3, criar_tarefa: '1' }) });
  assert.equal(r.status, 200); assert.ok((await r.json()).task_id);
  r = await call(2, '/api/juridico/agenda');
  assert.ok((await r.json()).deadlines.some((d) => d.case_id === c.id));
  const fd = new FormData();
  fd.append('file', new Blob([PDF], { type: 'application/pdf' }), 'peca.pdf');
  fd.append('kind', 'decisao');
  r = await call(3, `/api/juridico/processos/${c.id}/documentos`, { method: 'POST', body: fd });
  assert.equal(r.status, 200);
  const doc = await r.json();
  r = await call(2, `/api/juridico/documentos/${doc.id}/arquivo`);
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.equal((await call(6, `/api/juridico/documentos/${doc.id}/arquivo`)).status, 404);
  assert.equal((await call(5, `/api/juridico/documentos/${doc.id}/arquivo`)).status, 403);
  r = await call(3, '/api/juridico/modelos', { method: 'POST', body: JSON.stringify({ name: 'Modelo rota', body: 'Processo {{processo.numero}} de {{partes}}' }) });
  const t = await r.json();
  r = await call(3, `/api/juridico/processos/${c.id}/gerar`, { method: 'POST', body: JSON.stringify({ template_id: t.id }) });
  const g = await r.json();
  r = await call(2, `/api/juridico/gerados/${g.id}`);
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /html/);
  assert.ok((await r.text()).includes('Reclamante Teste'));
  assert.equal((await call(6, `/api/juridico/gerados/${g.id}`)).status, 404);
  r = await call(3, `/api/juridico/buscar?tipo=cliente&q=Cliente`);
  assert.equal(r.status, 200);
  assert.equal((await call(2, '/api/juridico/buscar?tipo=cliente&q=a')).status, 403);
  r = await call(1, '/api/juridico/resumo');
  assert.ok('prazos_vencidos' in (await r.json()));
  r = await call(4, `/api/juridico/processos/${c.id}/custos`, { method: 'POST', body: JSON.stringify({ kind: 'condenacao', direction: 'pagar', amount: '1000' }) });
  assert.equal(r.status, 400); assert.equal((await r.json()).code, 'CONFIRMAR_DECISAO');
});
