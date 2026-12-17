// RH e departamento pessoal (Missão M13): permissões (só pessoas; Lion nunca vê nem aprova), campos sensíveis
// escondidos de quem só tem rh.ver, isolamento entre empresas, cálculo dos períodos de férias (12 meses,
// art. 130 da CLT, concessivo, saldo), aprovação humana, documentos cifrados com validade e arquivamento,
// importação do ponto sem duplicar, aviso de tarefa por WhatsApp (desligado por padrão; envio falso nos testes)
// e rotas HTTP. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-rh-'));
// ---------------------------------------------------------------- .xlsx mínimo (zip "deflate")
function crc32(buf) {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
function zip(files) {
  const parts = []; const central = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, 'utf8'); const data = zlib.deflateRawSync(raw); const nm = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8);
    h.writeUInt32LE(crc32(raw), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc32(raw), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nm, data); central.push(c, nm); off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const col = (i) => String.fromCharCode(65 + i);
function makeXlsx(rows) {
  const shared = []; const idx = new Map();
  const si = (v) => { if (!idx.has(v)) { idx.set(v, shared.length); shared.push(v); } return idx.get(v); };
  const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    if (v === null || v === '') return '';
    const ref = `${col(ci)}${ri + 1}`;
    return typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="s"><v>${si(v)}</v></c>`;
  }).join('')}</row>`).join('');
  return zip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    'xl/workbook.xml': '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Planilha" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${shared.map((s) => `<si><t>${xmlEsc(s)}</t></si>`).join('')}</sst>`,
    'xl/worksheets/sheet1.xml': `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`,
  });
}

let db, rh, tarefas, perms, dash, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["rh.ver"]');
const gestorRh = U(3, 'agent', 1, '["rh.ver","rh.gerenciar"]');
const aprovador = U(4, 'agent', 1, '["rh.ver","rh.aprovar_ferias"]');
const atendente = U(5);
const outra = U(6, 'admin', 2);
const motorista = U(7);
const lion = { type: 'lion' };
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF segredo-do-aso');
/** CPF válido a partir de 9 dígitos. */
const cpf = (nine) => {
  const d = String(nine).padStart(9, '0').split('').map(Number);
  for (const len of [9, 10]) { let s = 0; for (let i = 0; i < len; i++) s += d[i] * (len + 1 - i); const r = (s * 10) % 11; d.push(r === 10 ? 0 : r); }
  return d.join('');
};
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => { const dt = new Date(`${iso}T12:00:00Z`); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); };
let seq = 100000000;
/** Primeiro dia a partir de hoje + n em que as férias podem começar (CLT art. 134 §3º: não nos 2 dias antes de feriado/domingo). */
const okStart = (n, from = today()) => { let d = addDays(from, n); while (rh.startBlockReason(d, (x) => rh.laborHolidays(Number(x.slice(0, 4))).get(x) || null, 0)) d = addDays(d, 1); return d; };
const novo = (actor = gestorRh, b = {}) => { seq += 7; return rh.createEmployee(1, actor, { name: `Colaborador ${seq}`, cpf: cpf(seq), admission_date: '2024-03-10', bond: 'clt', ...b }); };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  rh = await import('../src/rh.js');
  tarefas = await import('../src/tarefas.js');
  perms = await import('../src/core/permissions.js');
  dash = await import('../src/lion/dashboard.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 2], [7, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: leitor.user, 3: gestorRh.user, 4: aprovador.user, 5: atendente.user, 6: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/rh', rh.rhRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { rh?.setWhatsappSender(null); server?.close(); });
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });

test('permissões novas existem, são só de pessoas e não vêm no padrão do atendente; Lion bloqueado', () => {
  for (const p of ['rh.ver', 'rh.gerenciar', 'rh.aprovar_ferias']) {
    assert.ok(perms.PERMISSIONS[p], p);
    assert.ok(perms.HUMAN_ONLY.has(p), `${p} é HUMAN_ONLY`);
    assert.equal(perms.can(lion, p), false);
    assert.equal(perms.can(atendente, p), false);
    assert.equal(perms.can(admin, p), true);
  }
  assert.throws(() => rh.listEmployees(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => rh.listEmployees(1, atendente), { code: 'SEM_PERMISSAO' });
  assert.throws(() => rh.createEmployee(1, leitor, { name: 'Fulano de Tal', admission_date: '2024-01-01' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => rh.createEmployee(1, aprovador, { name: 'Fulano de Tal', admission_date: '2024-01-01' }), { code: 'SEM_PERMISSAO' });
});

test('cadastro: validações, CPF/matrícula únicos, salário em centavos, dados bancários cifrados; rh.ver não vê dados sensíveis', () => {
  assert.throws(() => rh.createEmployee(1, gestorRh, { name: 'Fulano', cpf: '12345678900', admission_date: '2024-01-01' }), { code: 'CPF_INVALIDO' });
  assert.throws(() => rh.createEmployee(1, gestorRh, { name: 'Fulano de Tal' }), { code: 'SEM_ADMISSAO' });
  assert.throws(() => rh.createEmployee(1, gestorRh, { name: 'Fulano de Tal', admission_date: '2024-01-01', bond: 'xx' }), { code: 'VINCULO_INVALIDO' });
  const e = rh.createEmployee(1, gestorRh, { name: 'Maria Motorista', cpf: cpf(123456789), registration: 'M-001', role_title: 'Motorista', bond: 'clt', admission_date: '2024-02-01',
    phone: '(65) 99999-1234', email: 'Maria@Exemplo.com', salary: '2.345,67', bank_info: 'Banco 001 ag 1234 cc 5678-9', notes: 'obs reservada', department_id: 1 });
  assert.equal(e.salary_cents, 234567);
  assert.equal(e.phone, '5565999991234');
  assert.equal(e.email, 'maria@exemplo.com');
  assert.equal(e.bank_info, 'Banco 001 ag 1234 cc 5678-9');
  assert.equal(e.bond_label, 'CLT');
  const row = db.prepare('SELECT bank_enc FROM hr_employees WHERE id = ?').get(e.id);
  assert.ok(row.bank_enc && !row.bank_enc.includes('5678'), 'dados bancários cifrados no banco');
  assert.equal(Buffer.from(row.bank_enc, 'base64').includes(Buffer.from('5678-9')), false);
  assert.throws(() => rh.createEmployee(1, gestorRh, { name: 'Outra Pessoa', cpf: cpf(123456789), admission_date: '2024-01-01' }), { code: 'CPF_REPETIDO' });
  assert.throws(() => rh.createEmployee(1, gestorRh, { name: 'Outra Pessoa', registration: 'M-001', admission_date: '2024-01-01' }), { code: 'MATRICULA_REPETIDA' });
  // quem só tem rh.ver: lista e detalhe sem CPF, PIS, salário, banco, motivo de desligamento e observações
  const l = rh.listEmployees(1, leitor).find((x) => x.id === e.id);
  const d = rh.employeeDetail(1, leitor, e.id);
  for (const x of [l, d]) {
    for (const k of ['cpf', 'pis', 'birth_date', 'salary_cents', 'bank_enc', 'bank_info', 'termination_reason', 'notes']) assert.equal(k in x, false, `${k} escondido`);
    assert.equal(x.sensitive_visible, false);
    assert.equal(x.name, 'Maria Motorista');
    assert.equal(x.role_title, 'Motorista');
  }
  assert.equal(d.documents, null, 'documentos só para quem gerencia');
  assert.equal(d.history, null);
  // busca por CPF só funciona para quem vê o CPF
  assert.equal(rh.listEmployees(1, leitor, { q: cpf(123456789) }).length, 0);
  assert.equal(rh.listEmployees(1, gestorRh, { q: cpf(123456789) })[0].id, e.id);
  // aprovador de férias também não vê dados sensíveis
  assert.equal('salary_cents' in rh.employeeDetail(1, aprovador, e.id), false);
  // auditoria não guarda CPF nem salário
  const aud = db.prepare("SELECT detail FROM audit_log WHERE action = 'rh.colaborador_criado' AND entity_id = ?").get(String(e.id));
  assert.equal(String(aud.detail).includes(cpf(123456789)), false);
});

test('empresa, unidade, setor e usuário: só da própria empresa; usuário ligado a um colaborador só', () => {
  const t = Math.floor(Date.now() / 1000);
  const ent2 = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, created_at, updated_at) VALUES (2, 'Outra Ltda', '11222333000181', ?, ?)").run(t, t).lastInsertRowid);
  const un2 = Number(db.prepare("INSERT INTO units (company_id, name, created_at, updated_at) VALUES (2, 'Filial outra', ?, ?)").run(t, t).lastInsertRowid);
  assert.throws(() => novo(gestorRh, { entity_id: ent2 }), { code: 'REFERENCIA_INVALIDA' });
  assert.throws(() => novo(gestorRh, { unit_id: un2 }), { code: 'REFERENCIA_INVALIDA' });
  assert.throws(() => novo(gestorRh, { user_id: 6 }), { code: 'USUARIO_INVALIDO' }); // usuário da outra empresa
  assert.throws(() => novo(gestorRh, { department_id: 9999 }), { code: 'REFERENCIA_INVALIDA' });
  const un1 = Number(db.prepare("INSERT INTO units (company_id, name, created_at, updated_at) VALUES (1, 'Matriz', ?, ?)").run(t, t).lastInsertRowid);
  const a = novo(gestorRh, { user_id: 5, unit_id: un1 });
  assert.equal(a.user_id, 5);
  assert.equal(a.unit_name, 'Matriz');
  assert.throws(() => novo(gestorRh, { user_id: 5 }), { code: 'USUARIO_LIGADO' });
});

test('isolamento entre empresas: outra empresa não vê nem mexe', () => {
  const e = novo();
  assert.equal(rh.listEmployees(2, outra).some((x) => x.id === e.id), false);
  assert.throws(() => rh.employeeDetail(2, outra, e.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => rh.updateEmployee(2, outra, e.id, { name: 'Hackeado' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => rh.terminate(2, outra, e.id, { date: today(), reason: 'x' }), { code: 'NAO_ENCONTRADO' });
  const doc = rh.addDocument(1, gestorRh, e.id, { type: 'certificado', note: 'NR-35' });
  assert.throws(() => rh.readDocumentFile(2, outra, doc.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => rh.archiveDocument(2, outra, doc.id), { code: 'NAO_ENCONTRADO' });
  assert.equal(rh.documentsExpiring(2).length, 0);
  // o mesmo CPF pode existir em outra empresa (cadastros separados)
  const x = rh.createEmployee(2, outra, { name: 'Mesma Pessoa', cpf: e.cpf, admission_date: '2024-01-01' });
  assert.ok(x.id);
});

test('desligamento guarda data e motivo e mantém o cadastro (inativo); reativar exige motivo e fica no histórico', () => {
  const e = novo();
  assert.throws(() => rh.terminate(1, gestorRh, e.id, { date: today() }), { code: 'SEM_MOTIVO' });
  assert.throws(() => rh.terminate(1, gestorRh, e.id, { date: '2020-01-01', reason: 'x' }), { code: 'DATA_INVALIDA' });
  assert.throws(() => rh.terminate(1, leitor, e.id, { date: today(), reason: 'x' }), { code: 'SEM_PERMISSAO' });
  const d = rh.terminate(1, gestorRh, e.id, { date: today(), reason: 'Pedido de demissão' });
  assert.equal(d.status, 'inativo');
  assert.equal(d.termination_reason, 'Pedido de demissão');
  assert.ok(db.prepare('SELECT 1 FROM hr_employees WHERE id = ?').get(e.id), 'registro continua');
  assert.equal(rh.listEmployees(1, gestorRh).some((x) => x.id === e.id), false, 'some da lista de ativos');
  assert.ok(rh.listEmployees(1, gestorRh, { status: 'inativo' }).some((x) => x.id === e.id));
  assert.throws(() => rh.terminate(1, gestorRh, e.id, { date: today(), reason: 'de novo' }), { code: 'SITUACAO_INVALIDA' });
  assert.throws(() => rh.reactivate(1, gestorRh, e.id, {}), { code: 'SEM_MOTIVO' });
  const r = rh.reactivate(1, gestorRh, e.id, { reason: 'Readmissão' });
  assert.equal(r.status, 'ativo');
  assert.ok(r.history.some((h) => /Pedido de demissão/.test(h.body)), 'desligamento anterior no histórico');
});

test('períodos de férias: 12 meses da admissão, concessivo, saldo, faltas (art. 130) e 29/02', () => {
  const emp = { bond: 'clt', admission_date: '2023-03-10' };
  const p = rh.vacationPeriods(emp, [], '2025-01-15');
  assert.equal(p.length, 2);
  assert.deepEqual([p[0].start, p[0].end, p[0].deadline], ['2023-03-10', '2024-03-09', '2025-03-09']);
  assert.equal(p[0].complete, true);
  assert.equal(p[0].entitled, 30);
  assert.equal(p[0].status, 'vencendo', 'faltam menos de 60 dias para o fim do concessivo');
  assert.equal(p[1].status, 'em_aquisicao');
  assert.deepEqual([p[1].start, p[1].end], ['2024-03-10', '2025-03-09']);
  // depois do concessivo, sem gozar: vencida
  assert.equal(rh.vacationPeriods(emp, [], '2025-03-10')[0].status, 'vencida');
  // férias aprovadas abatem o saldo; solicitadas ficam como programadas
  const leaves = [
    { kind: 'ferias', status: 'aprovada', period_start: '2023-03-10', days: 20, start_date: '2024-06-01', end_date: '2024-06-20' },
    { kind: 'ferias', status: 'solicitada', period_start: '2023-03-10', days: 5, start_date: '2024-12-01', end_date: '2024-12-05' },
    { kind: 'ferias', status: 'cancelada', period_start: '2023-03-10', days: 10, start_date: '2024-08-01', end_date: '2024-08-10' },
  ];
  const q = rh.vacationPeriods(emp, leaves, '2024-10-01')[0];
  assert.equal(q.used, 20); assert.equal(q.scheduled, 5); assert.equal(q.balance, 5); assert.equal(q.remaining, 10); assert.equal(q.status, 'disponivel');
  const all = [...leaves, { kind: 'ferias', status: 'aprovada', period_start: '2023-03-10', days: 10, start_date: '2025-01-02', end_date: '2025-01-11' }];
  assert.equal(rh.vacationPeriods(emp, all, '2025-06-01')[0].status, 'gozada');
  // faltas não justificadas reduzem o direito (6 faltas → 24 dias; 33 → 0)
  assert.equal(rh.entitlementFor(5), 30); assert.equal(rh.entitlementFor(6), 24); assert.equal(rh.entitlementFor(14), 24);
  assert.equal(rh.entitlementFor(15), 18); assert.equal(rh.entitlementFor(24), 12); assert.equal(rh.entitlementFor(33), 0);
  const faltas = [{ kind: 'falta', status: 'registrado', start_date: '2023-05-02', end_date: '2023-05-07' }, { kind: 'falta_justificada', status: 'registrado', start_date: '2023-06-01', end_date: '2023-06-30' }];
  const f = rh.vacationPeriods(emp, faltas, '2024-04-01')[0];
  assert.equal(f.absences, 6); assert.equal(f.entitled, 24);
  // 29/02: o aniversário vira 28/02 nos anos não bissextos
  const bis = rh.vacationPeriods({ bond: 'clt', admission_date: '2024-02-29' }, [], '2026-03-01');
  assert.deepEqual([bis[0].start, bis[0].end, bis[1].start], ['2024-02-29', '2025-02-27', '2025-02-28']);
  // PJ e autônomo: sem controle de férias; estágio: recesso de 30 dias
  assert.equal(rh.vacationPeriods({ bond: 'pj', admission_date: '2020-01-01' }, [], '2025-01-01').length, 0);
  assert.equal(rh.vacationPeriods({ bond: 'estagio', admission_date: '2023-01-01' }, faltas, '2024-06-01')[0].entitled, 30);
  // desligado antes de completar: período interrompido
  assert.equal(rh.vacationPeriods({ bond: 'clt', admission_date: '2024-01-01', termination_date: '2024-08-01' }, [], '2025-01-01')[0].status, 'interrompido');
});

test('férias: programação (rh.gerenciar), mínimo de dias, saldo, conflito e aprovação SÓ por pessoa com rh.aprovar_ferias', () => {
  const adm = addDays(today(), -500);
  const e = novo(gestorRh, { admission_date: adm });
  const per = rh.employeeDetail(1, gestorRh, e.id).periods;
  assert.equal(per[0].complete, true);
  const start = okStart(35); // aviso de 30 dias (art. 135) e início permitido (art. 134 §3º)
  assert.throws(() => rh.requestVacation(1, aprovador, e.id, { start_date: start, days: 10 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => rh.requestVacation(1, gestorRh, e.id, { start_date: start, days: 4 }), { code: 'DIAS_INVALIDOS' });
  assert.throws(() => rh.requestVacation(1, gestorRh, e.id, { start_date: start, days: 31 }), { code: 'SEM_SALDO' });
  assert.throws(() => rh.requestVacation(1, gestorRh, e.id, { start_date: start, days: 10, period_start: per[1].start }), { code: 'PERIODO_INCOMPLETO' });
  const v = rh.requestVacation(1, gestorRh, e.id, { start_date: start, days: 20, employee_agreed: '1' });
  assert.equal(v.status, 'solicitada'); assert.equal(v.days, 20); assert.equal(v.period_start, per[0].start);
  assert.throws(() => rh.requestVacation(1, gestorRh, e.id, { start_date: addDays(start, 5), days: 5 }), { code: 'CONFLITO' });
  assert.throws(() => rh.requestVacation(1, gestorRh, e.id, { start_date: addDays(start, 30), days: 15 }), { code: 'SEM_SALDO' }); // sobram 10
  // aprovação: gestor do RH, leitor e Lion não aprovam
  assert.throws(() => rh.approveVacation(1, gestorRh, v.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => rh.approveVacation(1, leitor, v.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => rh.approveVacation(1, lion, v.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => rh.approveVacation(1, aprovador, v.id, { updated_at: v.updated_at - 10 }), { code: 'MUDOU' });
  const ok = rh.approveVacation(1, aprovador, v.id, { updated_at: v.updated_at });
  assert.equal(ok.status, 'aprovada'); assert.equal(ok.approved_by, 4); assert.ok(ok.approved_at);
  assert.throws(() => rh.approveVacation(1, aprovador, v.id), { code: 'SITUACAO_INVALIDA' });
  const p0 = rh.employeeDetail(1, gestorRh, e.id).periods[0];
  assert.equal(p0.used, 20); assert.equal(p0.balance, 10);
  // recusa exige motivo; cancelar férias aprovadas só quem aprova
  const w = rh.requestVacation(1, gestorRh, e.id, { start_date: okStart(40, start), days: 10, employee_agreed: '1' });
  assert.throws(() => rh.rejectVacation(1, aprovador, w.id, {}), { code: 'SEM_MOTIVO' });
  assert.equal(rh.rejectVacation(1, aprovador, w.id, { reason: 'Período de alta temporada' }).status, 'recusada');
  assert.throws(() => rh.cancelLeave(1, gestorRh, v.id, { reason: 'x' }), { code: 'SEM_PERMISSAO' });
  assert.equal(rh.cancelLeave(1, aprovador, v.id, { reason: 'Mudança de planos' }).status, 'cancelada');
  assert.equal(rh.employeeDetail(1, gestorRh, e.id).periods[0].balance, 30, 'cancelada/recusada devolvem o saldo');
  assert.ok(db.prepare('SELECT 1 FROM hr_leaves WHERE id = ?').get(v.id), 'nada é apagado');
  // PJ não tem férias no sistema
  const pj = novo(gestorRh, { bond: 'pj', admission_date: adm });
  assert.throws(() => rh.requestVacation(1, gestorRh, pj.id, { start_date: start, days: 10 }), { code: 'SEM_FERIAS' });
});

test('afastamentos, atestados e faltas: anexo cifrado, nota escondida de quem só vê, cancelamento sem apagar', () => {
  const e = novo();
  assert.throws(() => rh.addLeave(1, gestorRh, e.id, { kind: 'ferias', start_date: today() }), { code: 'TIPO' });
  assert.throws(() => rh.addLeave(1, leitor, e.id, { kind: 'atestado', start_date: today() }), { code: 'SEM_PERMISSAO' });
  const a = rh.addLeave(1, gestorRh, e.id, { kind: 'atestado', start_date: '2024-05-02', end_date: '2024-05-04', note: 'consulta' }, { buffer: PDF, originalname: 'atestado.pdf' });
  assert.equal(a.days, 3); assert.equal(a.status, 'registrado'); assert.equal(a.has_file, true);
  const raw = fs.readdirSync(path.join(process.env.DATA_DIR, 'rh')).map((n) => fs.readFileSync(path.join(process.env.DATA_DIR, 'rh', n)));
  assert.equal(raw.some((b) => b.includes(Buffer.from('segredo-do-aso'))), false, 'anexo cifrado no disco');
  assert.deepEqual(rh.readLeaveFile(1, gestorRh, a.id).buffer, PDF);
  assert.throws(() => rh.readLeaveFile(1, leitor, a.id), { code: 'SEM_PERMISSAO' });
  const seen = rh.listLeaves(1, leitor, { employee_id: e.id })[0];
  assert.equal(seen.note, null); assert.equal(seen.has_file, false);
  const f = rh.addLeave(1, gestorRh, e.id, { kind: 'falta', start_date: '2024-06-03' });
  assert.equal(f.days, 1);
  assert.equal(rh.cancelLeave(1, gestorRh, f.id, { reason: 'lançada errado' }).status, 'cancelada');
});

test('documentos: CNH/ASO exigem validade, cifrados, alerta de vencendo/vencido e ARQUIVAR (não apaga)', () => {
  const e = novo(gestorRh, { role_title: 'Motorista' });
  assert.throws(() => rh.addDocument(1, gestorRh, e.id, { type: 'cnh' }), { code: 'SEM_VALIDADE' });
  assert.throws(() => rh.addDocument(1, gestorRh, e.id, { type: 'aso' }), { code: 'SEM_VALIDADE' });
  assert.throws(() => rh.addDocument(1, leitor, e.id, { type: 'outro' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => rh.addDocument(1, gestorRh, e.id, { type: 'outro' }, { buffer: Buffer.from('<html>'), originalname: 'x.pdf' }), { code: 'ARQUIVO_INVALIDO' });
  const cnh = rh.addDocument(1, gestorRh, e.id, { type: 'cnh', number: '123', category: 'd', expires_at: addDays(today(), 10) }, { buffer: PDF, originalname: 'cnh.pdf' });
  assert.equal(cnh.status, 'vencendo'); assert.equal(cnh.category, 'D'); assert.equal(cnh.has_file, true); assert.equal('file' in cnh, false);
  const aso = rh.addDocument(1, gestorRh, e.id, { type: 'aso', expires_at: addDays(today(), -1) });
  assert.equal(aso.status, 'vencido');
  const ok = rh.addDocument(1, gestorRh, e.id, { type: 'contrato', expires_at: addDays(today(), 200) });
  assert.equal(ok.status, 'ok');
  const exp = rh.documentsExpiring(1).filter((d) => d.employee_id === e.id);
  assert.deepEqual(exp.map((d) => d.type).sort(), ['aso', 'cnh']);
  assert.throws(() => rh.expiringDocuments(1, leitor), { code: 'SEM_PERMISSAO' });
  assert.deepEqual(rh.readDocumentFile(1, gestorRh, cnh.id).buffer, PDF);
  assert.throws(() => rh.readDocumentFile(1, leitor, cnh.id), { code: 'SEM_PERMISSAO' });
  // renovar: atualiza a validade e troca o arquivo (o antigo fica no disco)
  const files = fs.readdirSync(path.join(process.env.DATA_DIR, 'rh')).length;
  const ren = rh.updateDocument(1, gestorRh, aso.id, { expires_at: addDays(today(), 365) }, { buffer: PDF, originalname: 'aso-novo.pdf' });
  assert.equal(ren.status, 'ok');
  assert.equal(fs.readdirSync(path.join(process.env.DATA_DIR, 'rh')).length, files + 1, 'arquivo antigo não é apagado');
  // arquivar: sai dos alertas, mas a linha e o arquivo continuam
  const arq = rh.archiveDocument(1, gestorRh, cnh.id, { reason: 'CNH renovada' });
  assert.ok(arq.archived_at);
  assert.ok(db.prepare('SELECT 1 FROM hr_documents WHERE id = ?').get(cnh.id));
  assert.equal(rh.documentsExpiring(1).some((d) => d.id === cnh.id), false);
  assert.equal(rh.employeeDetail(1, gestorRh, e.id).documents.some((d) => d.id === cnh.id), false);
  assert.deepEqual(rh.readDocumentFile(1, gestorRh, cnh.id).buffer, PDF, 'arquivo continua guardado');
  // colaborador desligado sai dos alertas
  const e2 = novo();
  rh.addDocument(1, gestorRh, e2.id, { type: 'aso', expires_at: addDays(today(), 3) });
  rh.terminate(1, gestorRh, e2.id, { date: today(), reason: 'Fim do contrato' });
  assert.equal(rh.documentsExpiring(1).some((d) => d.employee_id === e2.id), false);
});

test('ponto: importação CSV e XLSX, resumo do mês e reimportação SEM duplicar', async () => {
  const a = novo(gestorRh, { registration: 'P-10' });
  const b = novo();
  const csv = [
    'CPF;Matrícula;Nome;Data;Entrada 1;Saída 1;Entrada 2;Saída 2',
    `${a.cpf};;A;02/12/2026;08:00;12:00;13:00;17:30`,
    `;P-10;A;03/12/2026;08:10;12:00;13:00;17:00`,
    `${b.cpf};;B;2026-12-02;07:00;11:00;;`,
    `${b.cpf};;B;2026-12-03;07:00;;;`,
    `99999999999;;X;02/12/2026;08:00;12:00;;`,
    `${a.cpf};;A;data ruim;08:00;12:00;;`,
  ].join('\n');
  assert.throws(() => rh.importPonto(1, leitor, Buffer.from(csv), 'ponto.csv'), { code: 'SEM_PERMISSAO' });
  const r1 = rh.importPonto(1, gestorRh, Buffer.from(csv), 'ponto.csv');
  assert.equal(r1.created, 4); assert.equal(r1.updated, 0); assert.equal(r1.unchanged, 0);
  assert.equal(r1.errors.length, 2);
  assert.ok(r1.errors.some((x) => /não encontrado/.test(x)) && r1.errors.some((x) => /data inválida/.test(x)));
  assert.equal(r1.errors.some((x) => x.includes('99999999999')), false, 'CPF não aparece inteiro na mensagem');
  const marksA = rh.employeeMarks(1, gestorRh, a.id, { mes: '2026-12' }).list;
  assert.deepEqual(marksA[0].marks, ['08:00', '12:00', '13:00', '17:30']);
  assert.equal(marksA[0].worked_minutes, 510);
  assert.equal(marksA[1].worked_minutes, 470);
  // mesma importação de novo: nada duplica
  const r2 = rh.importPonto(1, gestorRh, Buffer.from(csv), 'ponto.csv');
  assert.equal(r2.created, 0); assert.equal(r2.updated, 0); assert.equal(r2.unchanged, 4);
  assert.ok(r2.already_imported_at, 'avisa que o arquivo já foi importado');
  assert.equal(db.prepare('SELECT COUNT(*) FROM hr_time_marks WHERE employee_id IN (?, ?)').pluck().get(a.id, b.id), 4);
  // arquivo complementar (a saída que faltou) completa o dia
  const r3 = rh.importPonto(1, gestorRh, Buffer.from(`CPF;Data;Marcações\n${b.cpf};03/12/2026;11:30\n`), 'compl.csv');
  assert.equal(r3.updated, 1);
  const s = rh.monthSummary(1, gestorRh, { mes: '2026-12' });
  const sa = s.list.find((x) => x.employee_id === a.id); const sb = s.list.find((x) => x.employee_id === b.id);
  assert.equal(sa.minutos, 980); assert.equal(sa.horas, '16h20'); assert.equal(sa.dias_com_marcacao, 2); assert.equal(sa.dias_incompletos, 0);
  assert.equal(sb.minutos, 240 + 270); assert.equal(sb.dias_incompletos, 0);
  // XLSX de verdade: data como número de série do Excel e horas como fração do dia
  const xl = rh.importPonto(1, gestorRh, makeXlsx([['Matrícula', 'Data', 'Entrada 1', 'Saída 1'], ['P-10', 46360, 0.375, 0.5]]), 'ponto.xlsx');
  assert.equal(xl.created, 1);
  assert.deepEqual(rh.employeeMarks(1, gestorRh, a.id, { mes: '2026-12' }).list.find((x) => x.date === '2026-12-04').marks, ['09:00', '12:00']);
  assert.equal(rh.importPonto(1, gestorRh, makeXlsx([['Matrícula', 'Data', 'Entrada 1', 'Saída 1'], ['P-10', 46360, 0.375, 0.5]]), 'ponto.xlsx').unchanged, 1);
  const parsed = rh.parsePontoRows([['Matricula', 'Data', 'Entrada', 'Saida'], ['P-10', '46360', '0.375', '0.5']]);
  assert.equal(parsed.entries[0].date, '2026-12-04'); assert.deepEqual(parsed.entries[0].marks, ['09:00', '12:00']);
  assert.throws(() => rh.parsePontoRows([['nada', 'aqui']]), { code: 'PONTO_INVALIDO' });
  assert.equal(rh.workedMinutes(['08:00', '12:00', '13:00']).incomplete, true);
  // outra empresa não acha os colaboradores desta
  const r4 = rh.importPonto(2, outra, Buffer.from(csv), 'ponto.csv');
  assert.equal(r4.created, 0);
  assert.throws(() => rh.employeeMarks(2, outra, a.id), { code: 'NAO_ENCONTRADO' });
});

test('aviso de tarefa por WhatsApp: DESLIGADO por padrão; ligado, usa o envio (falso), registra, respeita ritmo e quem não quer', async () => {
  const sent = [];
  const fake = { connected: () => true, check: async (p) => (p.endsWith('0000') ? null : `${p}@s.whatsapp.net`), send: async (jid, text) => { sent.push({ jid, text }); } };
  rh.setWhatsappSender(fake);
  rh.setNoticeOptions({ minIntervalMs: 0, maxPerHour: 2 });
  const e = rh.createEmployee(1, gestorRh, { name: 'João Entregador', admission_date: '2024-01-01', phone: '65988887777', user_id: 7, bond: 'pj' });
  assert.equal(rh.noticeSettings(1).enabled, false, 'padrão desligado');
  const t1 = tarefas.createTask(1, admin, { title: 'Levar o carro ABC1D23 para a vistoria', assignee_id: 7, due_date: '2026-12-20' });
  await rh.processTaskNotices();
  assert.equal(sent.length, 0, 'desligado: nada sai');
  assert.equal(db.prepare('SELECT COUNT(*) FROM hr_task_notices WHERE task_id = ?').pluck().get(t1.id), 0, 'desligado: nem entra na fila');
  // só o administrador liga
  assert.throws(() => rh.saveNoticeSettings(1, gestorRh, { enabled: true }), { code: 'SEM_PERMISSAO' });
  assert.equal(rh.saveNoticeSettings(1, admin, { enabled: true }).enabled, true);
  const t2 = tarefas.createTask(1, admin, { title: 'Buscar cliente no aeroporto', assignee_id: 7 });
  await rh.processTaskNotices();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].jid, '5565988887777@s.whatsapp.net');
  assert.match(sent[0].text, /Buscar cliente no aeroporto/);
  const n = db.prepare('SELECT * FROM hr_task_notices WHERE task_id = ?').get(t2.id);
  assert.equal(n.status, 'enviado'); assert.equal(n.employee_id, e.id); assert.ok(n.sent_at);
  // a mesma tarefa não manda de novo; quem cria a tarefa para si mesmo não recebe
  tarefas.updateTask(1, admin, t2.id, { assignee_id: 1 });
  tarefas.updateTask(1, admin, t2.id, { assignee_id: 7 });
  tarefas.createTask(1, { type: 'user', user: { id: 7, name: 'U7', role: 'agent', company_id: 1, permissions: '[]' } }, { title: 'Minha', assignee_id: 7 });
  await rh.processTaskNotices();
  assert.equal(sent.length, 1);
  // limite por hora (2): a terceira fica na fila
  tarefas.createTask(1, admin, { title: 'Tarefa 3', assignee_id: 7 });
  tarefas.createTask(1, admin, { title: 'Tarefa 4', assignee_id: 7 });
  const r = await rh.processTaskNotices();
  assert.equal(sent.length, 2); assert.equal(r.limite_hora, true);
  assert.equal(db.prepare("SELECT COUNT(*) FROM hr_task_notices WHERE status = 'pendente'").pluck().get(), 1);
  // desligar depois de entrar na fila: não manda, registra como pulado
  rh.saveNoticeSettings(1, admin, { enabled: false });
  rh.setNoticeOptions({ maxPerHour: 30 });
  await rh.processTaskNotices();
  assert.equal(sent.length, 2);
  assert.equal(db.prepare("SELECT error FROM hr_task_notices WHERE status = 'pulado' ORDER BY id DESC").pluck().get(), 'aviso desligado antes do envio');
  // colaborador que não quer receber / sem WhatsApp: registrado como pulado, sem enviar
  rh.saveNoticeSettings(1, admin, { enabled: true });
  rh.updateEmployee(1, gestorRh, e.id, { notify_tasks: '0' });
  const t5 = tarefas.createTask(1, admin, { title: 'Tarefa 5', assignee_id: 7 });
  await rh.processTaskNotices();
  assert.equal(sent.length, 2);
  assert.equal(db.prepare('SELECT status FROM hr_task_notices WHERE task_id = ?').pluck().get(t5.id), 'pulado');
  // usuário sem cadastro no RH: só a notificação de sempre
  const t6 = tarefas.createTask(1, admin, { title: 'Tarefa 6', assignee_id: 2 });
  assert.equal(db.prepare('SELECT COUNT(*) FROM hr_task_notices WHERE task_id = ?').pluck().get(t6.id), 0);
  // WhatsApp desconectado: fica na fila
  rh.updateEmployee(1, gestorRh, e.id, { notify_tasks: '1' });
  rh.setWhatsappSender({ ...fake, connected: () => false });
  const t7 = tarefas.createTask(1, admin, { title: 'Tarefa 7', assignee_id: 7 });
  assert.equal((await rh.processTaskNotices()).skipped, 'whatsapp');
  assert.equal(db.prepare('SELECT status FROM hr_task_notices WHERE task_id = ?').pluck().get(t7.id), 'pendente');
  // log para o administrador, com o telefone mascarado
  const log = rh.recentNotices(1, admin);
  assert.ok(log.length >= 5);
  assert.ok(log.every((x) => !x.phone || x.phone.startsWith('•••')));
  assert.throws(() => rh.recentNotices(1, leitor), { code: 'SEM_PERMISSAO' });
  rh.saveNoticeSettings(1, admin, { enabled: false });
  rh.setWhatsappSender(null);
});

test('painel do gestor: cartão do RH com ativos, documentos e férias', () => {
  const s = rh.companySummary(1);
  for (const k of ['colaboradores_ativos', 'documentos_vencendo', 'documentos_vencidos', 'cnh_aso_vencendo', 'ferias_vencendo', 'ferias_vencidas', 'ferias_aguardando_aprovacao']) assert.equal(typeof s[k], 'number', k);
  assert.ok(s.colaboradores_ativos > 0);
  const o = dash.dashboard(1, { period: '30d' }).operacao;
  assert.equal(o.rh.colaboradores_ativos, s.colaboradores_ativos);
  assert.equal(rh.hasData(2), true);
});

test('rotas HTTP: permissões, campos escondidos, anexos, ponto e isolamento', async () => {
  let r = await call(5, '/api/rh/colaboradores');
  assert.equal(r.status, 403);
  r = await call(3, '/api/rh/colaboradores', { method: 'POST', body: JSON.stringify({ name: 'Pedro Via Rota', cpf: cpf(222333444), admission_date: '2024-01-15', salary: '3000', phone: '65977776666' }) });
  assert.equal(r.status, 200);
  const e = await r.json();
  assert.equal(e.salary_cents, 300000);
  r = await call(2, `/api/rh/colaboradores/${e.id}`);
  const seen = await r.json();
  assert.equal(seen.salary_cents, undefined); assert.equal(seen.cpf, undefined); assert.equal(seen.name, 'Pedro Via Rota');
  assert.equal((await call(2, '/api/rh/colaboradores', { method: 'POST', body: JSON.stringify({ name: 'X Y Z', admission_date: '2024-01-01' }) })).status, 403);
  assert.equal((await call(6, `/api/rh/colaboradores/${e.id}`)).status, 404);
  const fd = new FormData();
  fd.append('file', new Blob([PDF], { type: 'application/pdf' }), 'aso.pdf');
  fd.append('type', 'aso'); fd.append('expires_at', addDays(today(), 5));
  r = await call(3, `/api/rh/colaboradores/${e.id}/documentos`, { method: 'POST', body: fd });
  assert.equal(r.status, 200);
  const doc = await r.json();
  r = await call(3, `/api/rh/documentos/${doc.id}/arquivo`);
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.equal((await call(2, `/api/rh/documentos/${doc.id}/arquivo`)).status, 403);
  assert.equal((await call(6, `/api/rh/documentos/${doc.id}/arquivo`)).status, 404);
  r = await call(3, '/api/rh/documentos/vencendo');
  assert.ok((await r.json()).list.some((d) => d.id === doc.id));
  r = await call(3, `/api/rh/documentos/${doc.id}/arquivar`, { method: 'POST', body: JSON.stringify({ reason: 'teste' }) });
  assert.ok((await r.json()).archived_at);
  const pf = new FormData();
  pf.append('file', new Blob([`CPF;Data;Entrada;Saída\n${cpf(222333444)};01/12/2026;08:00;12:00\n`], { type: 'text/csv' }), 'ponto.csv');
  r = await call(3, '/api/rh/ponto/importar', { method: 'POST', body: pf });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).created, 1);
  r = await call(3, '/api/rh/ponto/resumo?mes=2026-12');
  assert.ok((await r.json()).list.some((x) => x.employee_id === e.id && x.minutos === 240));
  assert.equal((await call(2, '/api/rh/ponto/resumo')).status, 403);
  r = await call(2, '/api/rh/ferias');
  assert.equal(r.status, 200);
  assert.ok(Array.isArray((await r.json()).alerts));
  r = await call(1, '/api/rh/avisos-tarefas');
  assert.equal((await r.json()).settings.enabled, false);
  assert.equal((await call(3, '/api/rh/avisos-tarefas', { method: 'PUT', body: JSON.stringify({ enabled: true }) })).status, 403);
  r = await call(2, '/api/rh/meta');
  const m = await r.json();
  assert.equal(m.can_manage, false); assert.deepEqual(m.users, []);
  r = await call(1, '/api/rh/resumo');
  assert.ok('colaboradores_ativos' in (await r.json()));
});
