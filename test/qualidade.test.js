// Qualidade e treinamento (Missão M21): permissões (qualidade.gerenciar só de pessoas), isolamento entre empresas,
// conclusão só pela própria pessoa ("li e entendi"), questionário com nota mínima e gabarito escondido, versão nova
// do material exige rever, trilhas com prazo pela admissão do RH, treinamento externo com certificado cifrado e aviso
// de vencimento, POP com aceite obrigatório de cada versão nova, não conformidade com tarefa e verificação de eficácia,
// indicadores e cartão do Painel. O Lion só consulta.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-qualidade-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, q, perms, dash, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2);
const gestor = U(3, 'agent', 1, '["qualidade.gerenciar"]');
const leitor = U(4, 'agent', 1, '["qualidade.ver"]');
const outra = U(5, 'admin', 2);
const novato = U(6);
const lion = { type: 'lion' };
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('conteudo de teste '.repeat(30))]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.from('video de teste '.repeat(30))]);
const day = (n) => { const d = new Date(Date.now() - 4 * 3600 * 1000); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
let depA, depB;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  q = await import('../src/qualidade.js');
  perms = await import('../src/core/permissions.js');
  dash = await import('../src/lion/dashboard.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 1, 'agent'], [5, 2, 'admin'], [6, 1, 'agent']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, cid);
    db.prepare('UPDATE users SET name = ?, role = ?, company_id = ? WHERE id = ?').run(`U${id}`, role, cid, id);
  }
  const deps = db.prepare('SELECT id FROM departments ORDER BY position, id').pluck().all();
  [depA, depB] = deps;
  db.prepare('INSERT OR IGNORE INTO user_departments (user_id, department_id) VALUES (2, ?)').run(depA);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: atendente.user, 3: gestor.user, 4: leitor.user, 5: outra.user, 6: novato.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/qualidade', q.qualidadeRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { /* binário */ }
  return { status: r.status, data, text, headers: r.headers };
};
const deny = (fn, re = /permiss|Lion|pessoas/i) => assert.throws(fn, (e) => e.status === 403 && re.test(e.message));

test('Qualidade: migração 061 cria as tabelas, permissões novas e qualidade.gerenciar só de pessoas', () => {
  for (const t of ['qa_materials', 'qa_material_versions', 'qa_tracks', 'qa_completions', 'qa_external', 'qa_pops', 'qa_pop_versions', 'qa_pop_acks', 'qa_nonconformities', 'qa_nc_events']) {
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t), t);
  }
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '061_qualidade_treinamento'").get());
  assert.ok(perms.PERMISSIONS['qualidade.ver'] && perms.PERMISSIONS['qualidade.gerenciar']);
  assert.ok(perms.HUMAN_ONLY.has('qualidade.gerenciar'));
  assert.equal(perms.can(admin, 'qualidade.gerenciar'), true);
  assert.equal(perms.can(atendente, 'qualidade.ver'), false);
  assert.equal(perms.can(gestor, 'qualidade.gerenciar'), true);
  assert.equal(perms.can(lion, 'qualidade.gerenciar'), false);
  assert.equal(perms.can(lion, 'qualidade.ver'), false);
});

test('Qualidade: nada vem pré-cadastrado (sem conteúdo de treinamento nem normas inventadas)', () => {
  for (const t of ['qa_materials', 'qa_tracks', 'qa_external', 'qa_pops', 'qa_nonconformities']) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get(), 0, t);
  assert.equal(q.hasData(1), false);
});

test('Qualidade: só quem gerencia cadastra material; atendente e Lion não; validações por tipo', () => {
  deny(() => q.createMaterial(1, atendente, { title: 'Material X', kind: 'texto', body: 'abc' }));
  deny(() => q.createMaterial(1, leitor, { title: 'Material X', kind: 'texto', body: 'abc' }));
  deny(() => q.createMaterial(1, lion, { title: 'Material X', kind: 'texto', body: 'abc' }));
  assert.throws(() => q.createMaterial(1, gestor, { title: 'Sem conteúdo', kind: 'texto' }), /conteúdo/);
  assert.throws(() => q.createMaterial(1, gestor, { title: 'Link ruim', kind: 'link', url: 'javascript:alert(1)' }), /Link inválido/);
  assert.throws(() => q.createMaterial(1, gestor, { title: 'Sem arquivo', kind: 'arquivo' }), /Anexe/);
  assert.throws(() => q.createMaterial(1, gestor, { title: 'Imagem não', kind: 'arquivo' }, { buffer: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]), originalname: 'a.png' }), /PDF ou vídeo/);
  assert.throws(() => q.createMaterial(1, gestor, { title: 'Quiz sem nota', kind: 'texto', body: 'x', quiz: [{ q: 'P?', options: ['a', 'b'], answer: 0 }] }), /nota mínima/);
  assert.throws(() => q.createMaterial(1, gestor, { title: 'Quiz ruim', kind: 'texto', body: 'x', min_score: 70, quiz: [{ q: 'P?', options: ['a'], answer: 0 }] }), /2 alternativas/);
  const link = q.createMaterial(1, gestor, { title: 'Material por link', kind: 'link', url: 'https://exemplo.invalid/material', department_id: depA });
  assert.equal(link.version, 1);
  assert.equal(link.department_id, depA);
  assert.equal(link.revised_at, q.today());
});

test('Qualidade: arquivo do material (vídeo/PDF) fica cifrado no disco e volta igual; cada empresa só vê o seu', async () => {
  const m = q.createMaterial(1, gestor, { title: 'Vídeo curto', kind: 'arquivo' }, { buffer: MP4, originalname: 'video.mp4' });
  assert.equal(m.mime, 'video/mp4');
  assert.equal(m.is_video, true);
  const stored = db.prepare('SELECT file FROM qa_materials WHERE id = ?').pluck().get(m.id);
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'qualidade', stored));
  assert.equal(raw.includes(Buffer.from('video de teste')), false);
  const f = q.readMaterialFile(1, atendente, m.id);
  assert.ok(f.buffer.equals(MP4));
  const r = await call('GET', `/api/qualidade/materiais/${m.id}/arquivo?view=1`, 2);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /media-src 'self'/);
  // outra empresa
  assert.throws(() => q.readMaterialFile(2, outra, m.id), /não encontrado/);
  assert.equal(q.listMaterials(2, outra).length, 0);
  assert.equal((await call('GET', `/api/qualidade/materiais/${m.id}`, 5)).status, 404);
  const { FOLDERS } = await import('../src/backup-arquivos.js');
  assert.ok(FOLDERS.some((d) => d.dir === 'qualidade' && d.cifrado));
});

let quizMat;
test('Qualidade: questionário — gabarito escondido de quem não gerencia, nota mínima, tentativa reprovada registrada', async () => {
  quizMat = q.createMaterial(1, gestor, {
    title: 'Material com questionário', kind: 'texto', body: 'Conteúdo cadastrado pela equipe.', min_score: 50,
    quiz: [{ q: 'Pergunta 1?', options: ['A', 'B', 'C'], answer: 1 }, { q: 'Pergunta 2?', options: ['Sim', 'Não'], answer: 0 }],
  });
  assert.equal(quizMat.quiz[0].answer, 1); // gestor vê o gabarito
  const visto = q.materialDetail(1, atendente, quizMat.id);
  assert.equal(visto.quiz[0].answer, undefined);
  const viaApi = await call('GET', `/api/qualidade/materiais/${quizMat.id}`, 2);
  assert.equal(viaApi.text.includes('"answer"'), false);
  assert.throws(() => q.completeMaterial(1, atendente, quizMat.id, { answers: [1, 0] }), /Li e entendi/);
  assert.throws(() => q.completeMaterial(1, atendente, quizMat.id, { ack: true, answers: [1] }), /todas as perguntas/);
  const ruim = q.completeMaterial(1, atendente, quizMat.id, { ack: true, answers: [0, 1] });
  assert.equal(ruim.passed, false);
  assert.equal(ruim.score, 0);
  assert.equal(q.materialDetail(1, atendente, quizMat.id).done_current, false);
  const bom = q.completeMaterial(1, atendente, quizMat.id, { ack: true, answers: [1, 1] });
  assert.equal(bom.passed, true); // 50% = mínima
  assert.equal(bom.score, 50);
  assert.equal(q.materialDetail(1, atendente, quizMat.id).done_current, true);
  const regs = q.listCompletions(1, leitor, { user_id: 2, material_id: quizMat.id });
  assert.equal(regs.length, 2);
  assert.ok(regs.every((r) => r.acknowledged));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'qualidade.questionario_reprovado'").get());
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'qualidade.material_concluido' AND actor_id = '2'").get());
});

test('Qualidade: ninguém conclui por outra pessoa — a rota usa sempre o usuário da sessão; o Lion é recusado', async () => {
  const m = q.createMaterial(1, gestor, { title: 'Leitura simples', kind: 'texto', body: 'Texto.' });
  const r = await call('POST', `/api/qualidade/materiais/${m.id}/concluir`, 3, { ack: true, user_id: 6 });
  assert.equal(r.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) FROM qa_completions WHERE material_id = ? AND user_id = 6').pluck().get(m.id), 0);
  assert.equal(db.prepare('SELECT COUNT(*) FROM qa_completions WHERE material_id = ? AND user_id = 3').pluck().get(m.id), 1);
  deny(() => q.completeMaterial(1, lion, m.id, { ack: true }));
  deny(() => q.acceptPop(1, lion, 1, { ack: true }));
  // o Lion pode CONSULTAR: lista de materiais (sem gabarito) e contadores
  const vistos = q.listMaterials(1, lion);
  assert.ok(vistos.length >= 3);
  assert.ok(vistos.every((x) => !x.quiz || x.quiz.every((y) => y.answer === undefined)));
  assert.equal(typeof q.summary(1, lion).nc_abertas, 'number');
  deny(() => q.listCompletions(1, lion));
  deny(() => q.indicators(1, lion));
});

test('Qualidade: versão nova do material (mudança de conteúdo) guarda a anterior e pede para rever; título não muda a versão', () => {
  const t1 = q.updateMaterial(1, gestor, quizMat.id, { title: 'Material com questionário (renomeado)' });
  assert.equal(t1.version, 1);
  const v2 = q.updateMaterial(1, gestor, quizMat.id, { body: 'Conteúdo revisado.', change_note: 'Revisão' });
  assert.equal(v2.version, 2);
  assert.equal(v2.versions.length, 2);
  assert.equal(q.materialDetail(1, atendente, quizMat.id).done_current, false);
  const regs = q.listCompletions(1, leitor, { user_id: 2, material_id: quizMat.id });
  assert.ok(regs.every((r) => r.outdated));
  deny(() => q.updateMaterial(1, atendente, quizMat.id, { body: 'x' }));
  // arquivar não apaga
  const arq = q.archiveMaterial(1, gestor, quizMat.id);
  assert.equal(arq.status, 'arquivado');
  assert.ok(db.prepare('SELECT 1 FROM qa_materials WHERE id = ?').get(quizMat.id));
  assert.equal(q.listMaterials(1, atendente).some((x) => x.id === quizMat.id), false);
  assert.throws(() => q.materialDetail(1, atendente, quizMat.id), /não encontrado/);
  q.reactivateMaterial(1, gestor, quizMat.id);
});

test('Qualidade: trilha por setor e cargo, prazo contado da admissão do RH (vínculo usuário ↔ colaborador) e progresso', () => {
  const m1 = q.createMaterial(1, gestor, { title: 'Trilha material 1', kind: 'texto', body: 'Um.' });
  const m2 = q.createMaterial(1, gestor, { title: 'Trilha material 2', kind: 'texto', body: 'Dois.' });
  assert.throws(() => q.createTrack(1, gestor, { name: 'Ruim', items: [999999] }), /Material não encontrado/);
  const outraMat = q.createMaterial(2, outra, { title: 'Material da outra', kind: 'texto', body: 'x' });
  assert.throws(() => q.createTrack(1, gestor, { name: 'Mistura', items: [outraMat.id] }), /nesta empresa/);
  const tr = q.createTrack(1, gestor, { name: 'Integração do setor A', department_id: depA, mandatory: true, deadline_days: 10, items: [m1.id, m2.id] });
  const trCargo = q.createTrack(1, gestor, { name: 'Trilha do cargo', role_title: 'Motorista', mandatory: true, deadline_days: 5, items: [m1.id] });
  q.createTrack(1, gestor, { name: 'Opcional geral', mandatory: false, items: [m2.id] });
  deny(() => q.createTrack(1, leitor, { name: 'Sem permissão' }));
  // atendente (setor A pelos setores do atendimento, sem vínculo no RH): vê a do setor e a opcional, não a do cargo
  const mine = q.myOverview(1, atendente);
  assert.equal(mine.profile.linked, false);
  const names = mine.tracks.map((t) => t.name);
  assert.ok(names.includes('Integração do setor A'));
  assert.ok(names.includes('Opcional geral'));
  assert.equal(names.includes('Trilha do cargo'), false);
  const a = mine.tracks.find((t) => t.id === tr.id);
  assert.equal(a.progress.start, q.today()); // sem vínculo: conta da criação da trilha
  assert.equal(a.progress.due, day(10));
  assert.equal(a.progress.status, 'nao_iniciada');
  // novato ligado a um colaborador do RH: setor A, cargo Motorista, admitido há 30 dias → prazo vencido
  db.prepare("INSERT INTO hr_employees (company_id, name, role_title, department_id, admission_date, user_id, created_at, updated_at) VALUES (1, 'Novato', 'motorista', ?, ?, 6, 0, 0)").run(depA, day(-30));
  db.prepare('UPDATE qa_tracks SET created_at = ? WHERE id IN (?, ?)').run(Math.floor(Date.now() / 1000) - 60 * 86400, tr.id, trCargo.id);
  const nov = q.myOverview(1, novato);
  assert.equal(nov.profile.linked, true);
  const tA = nov.tracks.find((t) => t.id === tr.id);
  const tC = nov.tracks.find((t) => t.id === trCargo.id);
  assert.ok(tC, 'trilha do cargo vale para o cargo do RH (sem diferenciar maiúsculas)');
  assert.equal(tA.progress.start, day(-30));
  assert.equal(tA.progress.due, day(-20));
  assert.equal(tA.progress.status, 'atrasada');
  assert.equal(nov.late, 2);
  q.completeMaterial(1, novato, m1.id, { ack: true, track_id: tr.id });
  const nov2 = q.myOverview(1, novato);
  assert.equal(nov2.tracks.find((t) => t.id === tr.id).progress.done, 1);
  assert.equal(nov2.tracks.find((t) => t.id === trCargo.id).progress.status, 'concluida');
  q.completeMaterial(1, novato, m2.id, { ack: true });
  assert.equal(q.myOverview(1, novato).tracks.find((t) => t.id === tr.id).progress.status, 'concluida');
  // lista das trilhas (quem vê tudo) com quem está atrasado
  const list = q.listTracks(1, leitor);
  const lt = list.find((t) => t.id === tr.id);
  assert.equal(lt.people_total, 2);
  assert.equal(lt.people_done, 1);
  deny(() => q.listTracks(1, atendente));
  assert.equal(q.listTracks(2, outra).length, 0);
});

test('Qualidade: treinamento externo com certificado cifrado, validade e aviso de vencimento; só o gestor registra', async () => {
  deny(() => q.createExternal(1, atendente, { user_id: 2, title: 'Curso X', done_at: day(-10) }));
  assert.throws(() => q.createExternal(1, gestor, { title: 'Curso sem pessoa', done_at: day(-10) }), /Escolha a pessoa/);
  assert.throws(() => q.createExternal(1, gestor, { user_id: 5, title: 'Pessoa de outra empresa', done_at: day(-10) }), /nesta empresa/);
  assert.throws(() => q.createExternal(1, gestor, { user_id: 2, title: 'Validade antes', done_at: day(-10), expires_at: day(-20) }), /validade/i);
  const vencendo = q.createExternal(1, gestor, { user_id: 2, title: 'Treinamento A', provider: 'Instituição', hours: '8', done_at: day(-300), expires_at: day(15) }, { buffer: PDF, originalname: 'cert.pdf' });
  assert.equal(vencendo.validity, 'vencendo');
  assert.equal(vencendo.has_file, true);
  assert.equal(vencendo.person_name, 'U2');
  const emp = db.prepare('SELECT id FROM hr_employees WHERE user_id = 6').pluck().get();
  const vencido = q.createExternal(1, gestor, { employee_id: emp, title: 'Treinamento B', done_at: day(-400), expires_at: day(-1) });
  assert.equal(vencido.validity, 'vencido');
  assert.equal(vencido.user_id, 6); // puxou o usuário ligado ao colaborador
  q.createExternal(1, gestor, { user_id: 4, title: 'Treinamento C', done_at: day(-10), expires_at: day(200) });
  const stored = db.prepare('SELECT file FROM qa_external WHERE id = ?').pluck().get(vencendo.id);
  assert.equal(fs.readFileSync(path.join(process.env.DATA_DIR, 'qualidade', stored)).includes(Buffer.from('conteudo de teste')), false);
  // certificado: a própria pessoa e quem vê tudo; outro atendente não
  assert.ok(q.readExternalFile(1, atendente, vencendo.id).buffer.equals(PDF));
  assert.ok(q.readExternalFile(1, leitor, vencendo.id).buffer.equals(PDF));
  deny(() => q.readExternalFile(1, novato, vencendo.id), /certificado/);
  assert.throws(() => q.readExternalFile(2, outra, vencendo.id), /não encontrado/);
  const exp = q.externalExpiring(1);
  assert.deepEqual(exp.map((x) => x.validity).sort(), ['vencendo', 'vencido']);
  assert.equal(q.externalExpiring(2).length, 0);
  assert.equal(q.myOverview(1, atendente).external.length, 1);
  assert.equal(q.myOverview(1, novato).external.length, 1);
  const arq = q.archiveExternal(1, gestor, vencido.id);
  assert.equal(arq.status, 'arquivado');
  assert.equal(q.externalExpiring(1).length, 1);
  q.updateExternal(1, gestor, vencendo.id, { expires_at: day(20) });
  assert.equal(q.listExternal(1, leitor, { validity: 'vencendo' }).length, 1);
});

test('Qualidade: POP versionado — aceite obrigatório de cada versão nova, pelas pessoas do setor', async () => {
  deny(() => q.createPop(1, atendente, { title: 'POP X', body: 'Passos' }));
  assert.throws(() => q.createPop(1, gestor, { title: 'POP vazio' }), /procedimento/);
  const pop = q.createPop(1, gestor, { title: 'Procedimento do setor A', department_id: depA, body: 'Passos definidos pela equipe.' });
  assert.equal(pop.current_version, 1);
  assert.equal(pop.code, q.popCode(pop.id));
  assert.equal(pop.audience_total, 2); // atendente (setor do atendimento) e novato (setor do RH)
  assert.equal(pop.accepted, 0);
  assert.equal(q.myOverview(1, atendente).pops_pending.length, 1);
  assert.equal(q.myOverview(1, leitor).pops_pending.length, 0); // fora do setor
  assert.throws(() => q.acceptPop(1, atendente, pop.id, {}), /Li e entendi/);
  const ac = q.acceptPop(1, atendente, pop.id, { ack: true, version: 1 });
  assert.ok(ac.my_ack);
  q.acceptPop(1, atendente, pop.id, { ack: true }); // repetir não duplica
  assert.equal(db.prepare('SELECT COUNT(*) FROM qa_pop_acks WHERE pop_id = ?').pluck().get(pop.id), 1);
  assert.equal(q.myOverview(1, atendente).pops_pending.length, 0);
  // versão nova: o aceite anterior não vale; aceitar a versão antiga é recusado
  const v2 = q.publishPopVersion(1, gestor, pop.id, { body: 'Passos revisados.', change_note: 'Revisão' }, { buffer: PDF, originalname: 'pop.pdf' });
  assert.equal(v2.current_version, 2);
  assert.equal(v2.accepted, 0);
  assert.equal(v2.versions.length, 2);
  assert.equal(v2.version.has_file, true);
  assert.equal(q.myOverview(1, atendente).pops_pending.length, 1);
  assert.throws(() => q.acceptPop(1, atendente, pop.id, { ack: true, version: 1 }), (e) => e.code === 'VERSAO_ANTIGA');
  const r = await call('POST', `/api/qualidade/pops/${pop.id}/aceitar`, 2, { ack: true, version: 2 });
  assert.equal(r.status, 200);
  assert.equal(q.popDetail(1, leitor, pop.id).accepted, 1);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'qualidade.pop_nova_versao'").get());
  assert.ok(q.readPopFile(1, atendente, pop.id).buffer.equals(PDF));
  // isolamento e arquivar
  assert.equal(q.listPops(2, outra).length, 0);
  assert.throws(() => q.popDetail(2, outra, pop.id), /não encontrado/);
  const pg = q.createPop(1, gestor, { title: 'POP geral', body: 'Para todos.' });
  assert.equal(pg.audience_total, 5); // todos os usuários ativos da empresa 1
  q.archivePop(1, gestor, pg.id);
  assert.equal(q.listPops(1, atendente).some((x) => x.id === pg.id), false);
  assert.ok(db.prepare('SELECT 1 FROM qa_pops WHERE id = ?').get(pg.id));
});

test('Qualidade: não conformidade com origem, gravidade, responsável, tarefa em Tarefas e verificação de eficácia', async () => {
  deny(() => q.createNc(1, atendente, { title: 'NC', description: 'x', origin: 'interna', severity: 'baixa' }));
  assert.throws(() => q.createNc(1, gestor, { title: 'NC ruim', description: 'x', origin: 'nenhuma', severity: 'baixa' }), /origem/);
  assert.throws(() => q.createNc(1, gestor, { title: 'NC ruim', description: 'x', origin: 'auditoria', severity: 'baixa', responsible_id: 5 }), /nesta empresa/);
  const nc = q.createNc(1, gestor, { title: 'Reclamação registrada', description: 'Descrição feita pela equipe.', department_id: depA, origin: 'reclamacao_cliente', severity: 'alta', responsible_id: 2, due_date: day(-2), abrir_tarefa: true });
  assert.equal(nc.code, q.ncCode(nc.id));
  assert.equal(nc.late, true);
  assert.ok(nc.task, 'tarefa criada em src/tarefas.js');
  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(nc.task.id);
  assert.equal(task.assignee_id, 2);
  assert.equal(task.priority, 'alta');
  assert.equal(task.link_ref, nc.code);
  assert.equal(task.company_id, 1);
  assert.throws(() => q.createNcTask(1, gestor, nc.id), /tarefa em aberto/);
  // eficácia: precisa de ação corretiva e evidência
  assert.throws(() => q.verifyNc(1, gestor, nc.id, { effectiveness: 'eficaz', note: 'ok' }), /ação corretiva/);
  assert.throws(() => q.verifyNc(1, gestor, nc.id, { effectiveness: 'eficaz' }), /evidência/);
  q.updateNc(1, gestor, nc.id, { corrective_action: 'Ação definida pela equipe.', status: 'aguardando_eficacia' });
  assert.throws(() => q.updateNc(1, gestor, nc.id, { status: 'encerrada' }), /Situação inválida/);
  const inef = q.verifyNc(1, gestor, nc.id, { effectiveness: 'ineficaz', note: 'Voltou a acontecer.', new_due_date: day(10) });
  assert.equal(inef.status, 'em_tratamento');
  assert.equal(inef.late, false);
  const ok = q.verifyNc(1, gestor, nc.id, { effectiveness: 'eficaz', note: 'Conferido em 30 dias, sem repetição.' });
  assert.equal(ok.status, 'encerrada');
  assert.equal(ok.effectiveness, 'eficaz');
  assert.ok(ok.history.length >= 4);
  assert.throws(() => q.updateNc(1, gestor, nc.id, { title: 'mudar' }), /encerrada/);
  // outra NC atrasada e uma cancelada (sem apagar)
  const n2 = q.createNc(1, gestor, { title: 'Achado de auditoria', description: 'Descrição.', origin: 'auditoria', severity: 'media', due_date: day(-1) });
  const n3 = q.createNc(1, gestor, { title: 'Interna', description: 'Descrição.', origin: 'interna', severity: 'baixa' });
  assert.throws(() => q.cancelNc(1, gestor, n3.id, {}), /motivo/);
  q.cancelNc(1, gestor, n3.id, { reason: 'Registrada em duplicidade' });
  assert.ok(db.prepare('SELECT 1 FROM qa_nonconformities WHERE id = ?').get(n3.id));
  assert.deepEqual(q.listNcs(1, leitor, { status: 'atrasadas' }).map((x) => x.id), [n2.id]);
  deny(() => q.listNcs(1, atendente));
  assert.equal(q.listNcs(2, outra, { status: 'todas' }).length, 0);
  assert.throws(() => q.ncDetail(2, outra, n2.id), /não encontrada/);
  const viaApi = await call('GET', `/api/qualidade/ncs/${n2.id}`, 5);
  assert.equal(viaApi.status, 404);
});

test('Qualidade: indicadores (% por setor, vencendo em 30 dias, NC abertas/atrasadas), selo e cartão do Painel', () => {
  const s = q.companySummary(1);
  assert.equal(s.treinamentos_vencendo_30, 1);
  assert.equal(s.nc_abertas, 1);
  assert.equal(s.nc_atrasadas, 1);
  assert.equal(typeof s.trilhas_pct_concluidas, 'number');
  const ind = q.indicators(1, leitor);
  const setorA = ind.por_setor.find((g) => g.department_id === depA);
  assert.ok(setorA);
  assert.equal(setorA.pessoas, 2);
  assert.ok(setorA.pct >= 0 && setorA.pct <= 100);
  deny(() => q.indicators(1, atendente));
  const selo = q.badge(1, atendente);
  assert.ok(selo.minhas_pendencias >= 1); // trilha obrigatória do setor A em aberto
  assert.equal(selo.nc_atrasadas, undefined); // atendente não vê os alertas da equipe
  assert.equal(q.badge(1, leitor).nc_atrasadas, 1);
  // Painel
  assert.equal(q.hasData(1), true);
  const ops = dash.dashboard(1).operacao;
  assert.ok(ops.qualidade);
  assert.equal(ops.qualidade.nc_atrasadas, 1);
  assert.equal(ops.qualidade.treinamentos_vencendo_30, 1);
  const s2 = q.companySummary(2);
  assert.ok(q.hasData(2)); // a empresa 2 cadastrou um material no teste de trilhas
  assert.equal(dash.dashboard(2).operacao.qualidade.nc_atrasadas, 0);
  assert.equal(s2.nc_abertas, 0);
  assert.equal(s2.treinamentos_vencendo_30, 0);
});

test('Qualidade: rotas — meta para todos, telas da equipe recusadas para quem não tem permissão, upload por formulário', async () => {
  const m = await call('GET', '/api/qualidade/meta', 2);
  assert.equal(m.status, 200);
  assert.equal(m.data.can_view, false);
  assert.equal(m.data.users.length, 0);
  assert.equal((await call('GET', '/api/qualidade/minhas', 2)).status, 200);
  assert.equal((await call('GET', '/api/qualidade/registros', 2)).status, 403);
  assert.equal((await call('GET', '/api/qualidade/indicadores', 2)).status, 403);
  assert.equal((await call('GET', '/api/qualidade/selo', 1)).status, 200);
  const fd = new FormData();
  fd.append('title', 'PDF enviado pela tela');
  fd.append('kind', 'arquivo');
  fd.append('min_score', '100');
  fd.append('quiz', JSON.stringify([{ q: 'Leu?', options: ['Sim', 'Não'], answer: 0 }]));
  fd.append('file', new Blob([PDF], { type: 'application/pdf' }), 'material.pdf');
  const r = await fetch(`${base}/api/qualidade/materiais`, { method: 'POST', headers: { 'x-user': '3' }, body: fd });
  const d = await r.json();
  assert.equal(r.status, 200, d.error);
  assert.equal(d.mime, 'application/pdf');
  assert.equal(d.questions, 1);
  const fd2 = new FormData(); fd2.append('title', 'Atendente tenta'); fd2.append('kind', 'texto'); fd2.append('body', 'x');
  const r2 = await fetch(`${base}/api/qualidade/materiais`, { method: 'POST', headers: { 'x-user': '2' }, body: fd2 });
  assert.equal(r2.status, 403);
});
