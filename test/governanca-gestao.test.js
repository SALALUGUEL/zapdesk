// SAL GOVERNANCE (migração 099): fila única "aguardando minha decisão" (só lista; respeita permissão, segregação,
// alçadas e empresa), SLA das aprovações, reuniões e atas (aprovação trava + hash, retificação, ciência),
// deliberações/plano de ação 5W2H com tarefa, obrigações societárias com recorrência, permissões, isolamento,
// o Lion nunca acessa, rotas HTTP (403/404) e o bloco no Painel da diretoria.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fixarRelogio } from './apoio-relogio.js';

// 189: RELÓGIO FIXO (test/apoio-relogio.js). A obrigação societária do teste vence em 31/01/2027 (data absoluta, para provar
// "31/01 + 1 mês = último dia de fevereiro"): a 10 dias do vencimento vira "alerta" e depois "vencida" — o teste passava
// a falhar em 21/01/2027 sem defeito no código.
fixarRelogio('2026-12-22T10:00:00-04:00');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-governanca-'));

let db, G, A, m, f, perms, dir, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions, is_superadmin: 0 } });
const admin = U(1, 'admin');
const mecanico = U(2, 'agent', 1, '["manutencao.ver","manutencao.editar"]');
const gestorOS = U(3, 'agent', 1, '["manutencao.ver","manutencao.editar","manutencao.aprovar"]');
const controller = U(4, 'agent', 1, '["manutencao.ver","manutencao.aprovar"]');
const diretor = U(5, 'agent', 1, '["manutencao.ver","manutencao.aprovar","governanca.ver"]');
const secretaria = U(6, 'agent', 1, '["governanca.ver","governanca.gerenciar"]');
const atendente = U(7, 'agent', 1);
const compras = U(8, 'agent', 1, '["fornecedores.aprovar","governanca.ver"]');
const adminOutra = U(9, 'admin', 2);
const gestorOutra = U(10, 'agent', 2, '["manutencao.ver","manutencao.editar","manutencao.aprovar","governanca.gerenciar"]');
const lion = { type: 'lion' };
const ALL = [admin, mecanico, gestorOS, controller, diretor, secretaria, atendente, compras, adminOutra, gestorOutra];
const CNPJ = '11222333000181';

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  G = await import('../src/governanca.js');
  A = await import('../src/alcadas.js');
  m = await import('../src/frota/ordens.js');
  f = await import('../src/frota/store.js');
  perms = await import('../src/core/permissions.js');
  dir = await import('../src/diretoria.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of ALL) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `g${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET name = ?, role = ?, company_id = ?, permissions = ?, active = 1 WHERE id = ?').run(a.user.name, a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  db.prepare("UPDATE users SET active = 0 WHERE id NOT IN (1,2,3,4,5,6,7,8,9,10)").run(); // usuário inicial "admin" do banco novo não conta
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries(ALL.map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/governanca', G.governancaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};
let seq = 0;
const carro = (cid = 1) => { seq += 1; return f.createVehicle(cid, cid === 1 ? admin : adminOutra, { plate: `GOV${seq % 10}${String.fromCharCode(65 + Math.floor(seq / 10))}${String(seq % 100).padStart(2, '0')}`, brand: 'Fiat', model: 'Argo', km: 10000 }); };
const oficina = (cid = 1) => {
  const ex = db.prepare('SELECT id FROM suppliers WHERE company_id = ? AND cnpj = ?').pluck().get(cid, CNPJ);
  const t = Math.floor(Date.now() / 1000);
  return ex || Number(db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, created_at, updated_at) VALUES (?, ?, 'Oficina', 'aprovado', ?, ?)").run(cid, CNPJ, t, t).lastInsertRowid);
};
const osAguardando = (reais, cid = 1, quem = mecanico) => {
  const w = m.createOrder(cid, quem, { vehicle_id: carro(cid).id, kind: 'corretiva', problem: 'Freio', supplier_id: oficina(cid) });
  m.setItems(cid, quem, w.id, [{ kind: 'servico', description: 'Mão de obra', qty: 1, unit: String(reais) }]);
  return m.submitQuote(cid, quem, w.id);
};
const deny = (fn) => assert.throws(fn, (e) => e.status === 403);
const hours = (h) => Math.floor(Date.now() / 1000) - h * 3600;
const inQueue = (actor, tipo, id) => G.minhasDecisoes(actor.user.company_id, actor).some((x) => x.tipo === tipo && x.ref_id === id);

test('migração 099, permissões novas só de pessoas; o Lion não acessa nada da governança', () => {
  for (const t of ['gov_settings', 'gov_meetings', 'gov_meeting_acks', 'gov_actions', 'gov_obligations', 'gov_events', 'gov_ethics_cases', 'gov_ethics_messages']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t), t);
  for (const p of ['governanca.ver', 'governanca.gerenciar', 'governanca.etica']) {
    assert.ok(perms.PERMISSIONS[p], p);
    assert.ok(perms.HUMAN_ONLY.has(p), p);
    assert.equal(perms.can(lion, p), false);
    assert.equal(perms.can(admin, p), true);
  }
  deny(() => G.minhasDecisoes(1, lion));
  deny(() => G.resumo(1, lion));
  deny(() => G.createMeeting(1, lion, { title: 'X', date: '2026-12-01' }));
  deny(() => G.createAction(1, lion, { what: 'X', due_date: '2026-12-30', who_id: 1 }));
  deny(() => G.listObligations(1, lion));
  deny(() => G.slaIndicadores(1, lion));
  deny(() => G.salvarSla(1, lion, { sla: { os: 24 } }));
});

test('fila única: lista OS para quem aprova; quem pediu (não admin) não vê o próprio; sem permissão não vê; outra empresa não aparece', () => {
  const w1 = osAguardando(300, 1, mecanico);
  const w2 = osAguardando(400, 1, gestorOS); // gestor pediu a própria
  const w3 = osAguardando(500, 2, gestorOutra);
  assert.ok(inQueue(gestorOS, 'os', w1.id));
  assert.ok(!inQueue(gestorOS, 'os', w2.id), 'segregação: quem pediu não decide o próprio');
  assert.ok(inQueue(controller, 'os', w2.id));
  assert.ok(!inQueue(mecanico, 'os', w1.id), 'sem manutencao.aprovar');
  assert.ok(!inQueue(atendente, 'os', w1.id));
  assert.ok(!inQueue(controller, 'os', w3.id), 'outra empresa');
  assert.ok(inQueue(gestorOutra, 'os', w3.id) === false, 'quem pediu na outra empresa também não');
  assert.ok(inQueue(adminOutra, 'os', w3.id));
  const item = G.minhasDecisoes(1, admin).find((x) => x.ref_id === w1.id && x.tipo === 'os');
  assert.equal(item.btn, '#btnFrota');
  assert.equal(item.sla_status, 'sem_sla');
  assert.equal(item.valor_cents, 30000);
  // a fila só lista: nada mudou na OS
  assert.equal(db.prepare('SELECT status FROM fleet_work_orders WHERE id = ?').pluck().get(w1.id), 'orcamento');
});

test('fila única com ALÇADA: com regra, só quem é da etapa da vez vê o item', () => {
  const nivel = A.createLevel(1, admin, { name: 'Diretoria', user_ids: [5] });
  A.createRule(1, admin, { tipo: 'os', min: '10000', max: '', level1_id: nivel.id });
  const w = osAguardando(20000, 1, mecanico);
  assert.ok(inQueue(diretor, 'os', w.id), 'diretor é do nível');
  assert.ok(!inQueue(controller, 'os', w.id), 'controller tem a permissão mas não é do nível');
  assert.ok(!inQueue(gestorOS, 'os', w.id));
});

test('fornecedor e reserva entram na fila de quem decide; SLA: estourado, indicadores e configuração só por quem gerencia', () => {
  const s1 = Number(db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, created_at, updated_at) VALUES (1, '22333444000105', 'Auto Peças A', 'em_analise', ?, ?)").run(hours(30), hours(30)).lastInsertRowid);
  db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, reviewed_at, created_at, updated_at) VALUES (1, '33444555000190', 'Auto Peças B', 'aprovado', ?, ?, ?)").run(hours(0), hours(10), hours(0));
  db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, reviewed_at, created_at, updated_at) VALUES (1, '44555666000101', 'Auto Peças C', 'reprovado', ?, ?, ?)").run(hours(1), hours(50), hours(1));
  db.prepare(`INSERT INTO reservation_requests (company_id, code, status, customer_name, input_json, quote_json, quote_hash, total_cents, created_by_type, created_by_id, created_at, updated_at)
    VALUES (1, 'R-GOV1', 'solicitada', 'Cliente Teste', '{}', '{}', 'h', 50000, 'user', '7', ?, ?)`).run(hours(2), hours(2));
  assert.ok(inQueue(compras, 'fornecedor', s1));
  assert.ok(!inQueue(atendente, 'fornecedor', s1));
  assert.ok(G.minhasDecisoes(1, admin).some((x) => x.tipo === 'reserva' && x.label.includes('R-GOV1')));
  assert.ok(!G.minhasDecisoes(1, compras).some((x) => x.tipo === 'reserva'), 'sem reservas.aprovar');
  // SLA: só quem gerencia define; valor inválido recusado
  deny(() => G.salvarSla(1, compras, { sla: { fornecedor: 24 } }));
  assert.throws(() => G.salvarSla(1, secretaria, { sla: { fornecedor: 0.5 } }), { code: 'SLA_INVALIDO' });
  assert.deepEqual(G.salvarSla(1, secretaria, { sla: { fornecedor: 24, orcamento: 10, inventado: 5 } }).sla, { fornecedor: 24 }, 'orçamento não tem SLA; tipo desconhecido ignorado');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'governanca.sla_ajustado'").get());
  const it = G.minhasDecisoes(1, compras).find((x) => x.ref_id === s1 && x.tipo === 'fornecedor');
  assert.equal(it.sla_horas, 24);
  assert.equal(it.sla_status, 'estourado');
  assert.equal(G.minhasDecisoes(1, compras)[0].sla_status, 'estourado', 'estourados primeiro');
  assert.equal(G.slaStatus(hours(19), 24), 'vencendo');
  assert.equal(G.slaStatus(hours(2), 24), 'no_prazo');
  // indicadores
  const ind = G.slaIndicadores(1, compras);
  const fo = ind.tipos.find((x) => x.tipo === 'fornecedor');
  assert.equal(fo.decididos, 2);
  assert.equal(fo.no_prazo, 1, 'B em 10 h (no prazo), C em 49 h (fora)');
  assert.equal(fo.pct_no_prazo, 50);
  assert.equal(fo.mediana_horas, 29.5);
  assert.equal(fo.pendentes, 1);
  assert.equal(fo.pendentes_fora_do_prazo, 1);
  assert.equal(ind.tipos.find((x) => x.tipo === 'os').permitido, false, 'sem permissão do módulo, sem números');
  assert.equal(ind.tipos.find((x) => x.tipo === 'orcamento').aplica, false);
  deny(() => G.slaIndicadores(1, atendente));
  assert.throws(() => G.slaIndicadores(1, compras, { from: '2025-01-01', to: '2026-12-01' }), { code: 'PERIODO_INVALIDO' });
});

let reuniao;
test('reuniões e atas: cadastro por quem gerencia; participante vê a dele; aprovar ata trava e grava hash; retificação; ciência', () => {
  deny(() => G.createMeeting(1, diretor, { title: 'X', date: '2026-12-10' }));
  assert.throws(() => G.createMeeting(1, secretaria, { title: 'Sem data' }), { code: 'DATA' });
  assert.throws(() => G.createMeeting(1, secretaria, { title: 'X', date: '2026-12-10', participant_ids: [9] }), { code: 'USUARIO_INVALIDO' }, 'participante de outra empresa');
  reuniao = G.createMeeting(1, secretaria, { title: 'Reunião mensal de diretoria', kind: 'diretoria', date: '2026-12-10', time: '09:00', participant_ids: [1, 3], pauta: '1. Frota\n2. Caixa' });
  assert.equal(reuniao.code, 'RE-0001');
  assert.equal(reuniao.status, 'agendada');
  // visibilidade
  assert.ok(G.listMeetings(1, diretor).some((x) => x.id === reuniao.id), 'governanca.ver vê todas');
  assert.ok(G.listMeetings(1, gestorOS).some((x) => x.id === reuniao.id), 'participante vê a dele');
  assert.equal(G.listMeetings(1, controller).length, 0, 'quem não participa e não tem permissão não vê');
  assert.throws(() => G.meetingDetail(1, controller, reuniao.id), (e) => e.status === 404);
  assert.throws(() => G.meetingDetail(2, adminOutra, reuniao.id), (e) => e.status === 404, 'outra empresa');
  // aprovar exige realizada e ata escrita
  assert.throws(() => G.approveAta(1, secretaria, reuniao.id), { code: 'SITUACAO_INVALIDA' });
  G.updateMeeting(1, secretaria, reuniao.id, { status: 'realizada' });
  assert.throws(() => G.approveAta(1, secretaria, reuniao.id), { code: 'SEM_ATA' });
  const r2 = G.updateMeeting(1, secretaria, reuniao.id, { ata: 'Aberta a reunião às 9h. Deliberado: revisar a frota de Cuiabá até 20/12.' });
  assert.throws(() => G.updateMeeting(1, secretaria, reuniao.id, { ata: 'outra', updated_at: r2.updated_at - 5 }), { code: 'MUDOU' });
  deny(() => G.approveAta(1, diretor, reuniao.id));
  const ap = G.approveAta(1, secretaria, reuniao.id);
  assert.equal(ap.status, 'ata_aprovada');
  assert.match(ap.ata_hash, /^[0-9a-f]{64}$/);
  assert.equal(ap.hash_confere, true);
  assert.throws(() => G.updateMeeting(1, secretaria, reuniao.id, { ata: 'mudando depois' }), { code: 'ATA_TRAVADA' });
  assert.throws(() => G.cancelMeeting(1, secretaria, reuniao.id, { motivo: 'x' }), { code: 'SITUACAO_INVALIDA' });
  // retificação fica junto, sem mudar o texto
  const ret = G.retifyAta(1, secretaria, reuniao.id, { texto: 'Onde se lê 20/12, leia-se 22/12.' });
  assert.equal(ret.retificacoes.length, 1);
  assert.equal(ret.ata, ap.ata);
  assert.equal(ret.hash_confere, true);
  // ciência: só participante, cada um por si
  assert.equal(G.resumo(1, gestorOS).atas_para_ciencia, 1);
  const ack = G.ackMeeting(1, gestorOS, reuniao.id);
  assert.ok(ack.ciencias.find((c) => c.user_id === 3).valida);
  assert.equal(ack.ciencias.find((c) => c.user_id === 1).valida, false);
  assert.equal(G.resumo(1, gestorOS).atas_para_ciencia, 0);
  assert.throws(() => G.ackMeeting(1, diretor, reuniao.id), (e) => e.status === 403, 'vê, mas não é participante');
  assert.throws(() => G.ackMeeting(1, controller, reuniao.id), (e) => e.status === 404);
  // texto adulterado direto no banco: o hash não confere mais
  db.prepare('UPDATE gov_meetings SET ata = ata || ? WHERE id = ?').run(' (alterado)', reuniao.id);
  assert.equal(G.meetingDetail(1, admin, reuniao.id).hash_confere, false);
  db.prepare('UPDATE gov_meetings SET ata = replace(ata, ?, ?) WHERE id = ?').run(' (alterado)', '', reuniao.id);
  for (const a of ['governanca.reuniao_criada', 'governanca.ata_aprovada', 'governanca.ata_retificada', 'governanca.ata_ciencia']) assert.ok(db.prepare('SELECT 1 FROM audit_log WHERE action = ?').get(a), a);
});

test('deliberação 5W2H: cria tarefa para o responsável; responsável acompanha e conclui; outros não', () => {
  assert.throws(() => G.createAction(1, secretaria, { what: 'Revisar frota', due_date: '2026-12-22' }), { code: 'QUEM' });
  assert.throws(() => G.createAction(1, secretaria, { what: 'Revisar frota', who_id: 3 }), { code: 'QUANDO' });
  const a = G.createAction(1, secretaria, { meeting_id: reuniao.id, what: 'Revisar a frota de Cuiabá', why: 'Custos de manutenção acima do orçado', where_txt: 'Unidade Cuiabá', due_date: '2026-12-22', who_id: 3, how: 'Vistoria carro a carro', cost: '1.500,00' });
  assert.equal(a.code, 'AC-0001');
  assert.equal(a.origin, 'reuniao');
  assert.equal(a.cost_cents, 150000);
  assert.ok(a.tarefa, 'tarefa criada');
  const t = db.prepare('SELECT * FROM tasks WHERE id = ?').get(a.tarefa.id);
  assert.equal(t.assignee_id, 3);
  assert.equal(t.due_date, '2026-12-22');
  assert.match(t.description, /Por quê: Custos/);
  assert.match(t.description, /Quanto: R\$\s?1\.500,00/);
  assert.equal(G.meetingDetail(1, admin, reuniao.id).acoes.length, 1);
  assert.throws(() => G.actionTask(1, secretaria, a.id), { code: 'TAREFA_EXISTE' });
  // visibilidade: responsável vê as dele; quem não é nem tem permissão, não
  assert.ok(G.listActions(1, gestorOS).some((x) => x.id === a.id));
  assert.equal(G.listActions(1, controller).length, 0);
  assert.throws(() => G.actionDetail(1, controller, a.id), (e) => e.status === 404);
  assert.throws(() => G.followAction(1, controller, a.id, { nota: 'x' }), (e) => e.status === 404);
  assert.throws(() => G.followAction(1, diretor, a.id, { nota: 'x' }), (e) => e.status === 403, 'vê, mas não é responsável nem gerencia');
  assert.throws(() => G.actionDetail(2, adminOutra, a.id), (e) => e.status === 404);
  deny(() => G.cancelAction(1, gestorOS, a.id, { motivo: 'não quero' }));
  // acompanhamento e conclusão pelo responsável
  const f1 = G.followAction(1, gestorOS, a.id, { nota: '10 carros vistoriados', status: 'andamento' });
  assert.equal(f1.status, 'andamento');
  assert.throws(() => G.concludeAction(1, gestorOS, a.id, {}), { code: 'SEM_RESULTADO' });
  const c1 = G.concludeAction(1, gestorOS, a.id, { resultado: 'Frota revisada; 3 carros para OS' });
  assert.equal(c1.status, 'concluida');
  assert.throws(() => G.followAction(1, gestorOS, a.id, { nota: 'x' }), { code: 'SITUACAO_INVALIDA' });
  // ação avulsa atrasada, ligada a risco inexistente é recusada
  assert.throws(() => G.createAction(1, secretaria, { risk_id: 999, what: 'X', due_date: '2026-01-01', who_id: 4 }), { code: 'RISCO_INVALIDO' });
  const late = G.createAction(1, secretaria, { what: 'Atualizar política de uso de veículos', due_date: '2026-01-10', who_id: 4, criar_tarefa: false });
  assert.equal(late.tarefa, null);
  assert.equal(late.atrasada, true);
  assert.ok(G.listActions(1, admin, { status: 'atrasadas' }).some((x) => x.id === late.id));
  assert.equal(G.resumo(1, controller).minhas_acoes_atrasadas, 1);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'governanca.acao_concluida'").get());
});

test('obrigações societárias: só quem gerencia cadastra; responsável cumpre com evidência; repetição cria a próxima (mês curto)', () => {
  deny(() => G.createObligation(1, diretor, { title: 'X', due_date: '2027-01-31' }));
  const ent = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Locadora Ltda', '11444777000161', 0, 1, 0, 0)").run().lastInsertRowid);
  const o = G.createObligation(1, secretaria, { title: 'Reunião anual de sócios (aprovação de contas)', category: 'assembleia', entity_id: ent, due_date: '2027-01-31', recurrence: 'mensal', alert_days: 10, owner_id: 4, base_info: 'Contrato social, cláusula 12 (informada pelo jurídico)' });
  assert.equal(o.situacao, 'em_dia');
  assert.equal(o.entity_name, 'SAL Locadora Ltda');
  assert.throws(() => G.createObligation(1, secretaria, { title: 'X', due_date: '2027-01-31', entity_id: 999 }), (e) => e.status === 404);
  assert.throws(() => G.createObligation(1, secretaria, { title: 'X', due_date: '2027-01-31', recurrence: 'diaria' }), { code: 'RECORRENCIA' });
  // visibilidade
  assert.ok(G.listObligations(1, controller).list.some((x) => x.id === o.id), 'responsável vê a dele');
  assert.equal(G.listObligations(1, gestorOS).list.length, 0);
  assert.throws(() => G.obligationDetail(1, gestorOS, o.id), (e) => e.status === 404);
  assert.equal(G.listObligations(2, adminOutra).list.length, 0, 'outra empresa');
  assert.throws(() => G.fulfillObligation(1, gestorOS, o.id, { nota: 'x' }), (e) => e.status === 404);
  assert.throws(() => G.fulfillObligation(1, controller, o.id, {}), { code: 'SEM_EVIDENCIA' });
  const done = G.fulfillObligation(1, controller, o.id, { nota: 'Ata registrada na Junta, protocolo 123' });
  assert.equal(done.status, 'cumprida');
  assert.equal(done.proxima.due_date, '2027-02-28', '31/01 + 1 mês = último dia de fevereiro');
  assert.equal(done.proxima.owner_id, 4);
  assert.equal(G.addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(G.addMonths('2026-11-30', 3), '2027-02-28');
  // situação: vencida e alerta
  const v = G.createObligation(1, secretaria, { title: 'Renovar procuração do gerente', category: 'procuracao', due_date: '2026-01-05' });
  assert.equal(v.situacao, 'vencida');
  assert.equal(G.oblSituacao({ status: 'pendente', due_date: '2030-01-10', alert_days: 30 }, '2029-12-20'), 'alerta');
  // tarefa
  const wt = G.obligationTask(1, secretaria, v.id);
  assert.ok(wt.tarefa);
  assert.throws(() => G.obligationTask(1, secretaria, v.id), { code: 'TAREFA_EXISTE' });
  // documentos societários com validade entram como "do cadastro" (só leitura)
  db.prepare("INSERT INTO entity_documents (entity_id, type, number, expires_at, created_at, updated_at) VALUES (?, 'procuracao', 'P-77', '2027-03-01', 0, 0)").run(ent);
  const cal = G.listObligations(1, diretor);
  assert.ok(cal.cadastro.some((x) => x.fonte === 'empresas' && x.title.includes('P-77')));
  assert.equal(G.listObligations(1, controller).cadastro.length, 0, 'sem governanca.ver não vê o cadastro das empresas');
  assert.ok(G.companySummary(1).obrigacoes_vencidas >= 1);
});

test('HTTP: rotas com 403/404, isolamento, permissões só para o administrador e o bloco no Painel da diretoria', async () => {
  let r = await call('GET', '/api/governanca/decisoes', 3);
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.data.list));
  r = await call('GET', '/api/governanca/resumo', 7);
  assert.equal(r.status, 200);
  assert.equal(r.data.obrigacoes_vencidas, undefined, 'sem governanca.ver não recebe os contadores da empresa');
  assert.equal((await call('GET', '/api/governanca/sla', 7)).status, 403);
  assert.equal((await call('PUT', '/api/governanca/sla', 5, { sla: { os: 8 } })).status, 403);
  assert.equal((await call('POST', '/api/governanca/reunioes', 5, { title: 'X', date: '2026-12-20' })).status, 403);
  assert.equal((await call('GET', `/api/governanca/reunioes/${reuniao.id}`, 9)).status, 404, 'outra empresa');
  assert.equal((await call('GET', `/api/governanca/reunioes/${reuniao.id}`, 4)).status, 404, 'não participante sem permissão');
  assert.equal((await call('GET', `/api/governanca/reunioes/${reuniao.id}`, 3)).status, 200, 'participante');
  r = await call('POST', `/api/governanca/reunioes/${reuniao.id}/deliberacoes`, 6, { what: 'Contratar auditoria', due_date: '2027-02-01', who_id: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.data.reuniao.id, reuniao.id);
  assert.equal((await call('POST', `/api/governanca/acoes/${r.data.id}/concluir`, 9, { resultado: 'x' })).status, 404);
  assert.equal((await call('GET', '/api/governanca/permissoes', 6)).status, 403);
  r = await call('GET', '/api/governanca/permissoes', 1);
  assert.equal(r.status, 200);
  assert.ok(r.data.list.some((u) => u.id === 6 && u.permissions.includes('governanca.gerenciar')));
  assert.ok(!r.data.list.some((u) => u.id === 9), 'só usuários da empresa');
  r = await call('GET', '/api/governanca/meta', 7);
  assert.equal(r.status, 200);
  assert.equal(r.data.pode_ver, false);
  assert.deepEqual(r.data.riscos, []);
  // Painel da diretoria: itens da governança para quem vê
  const p = dir.painel(1, admin, {});
  assert.ok(p.pendencias.itens.some((x) => x.key === 'gov_obrigacoes_vencidas' && x.n >= 1));
  assert.ok(p.pendencias.itens.some((x) => x.key === 'gov_acoes_atrasadas' && x.n >= 1));
});
