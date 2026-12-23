// Teste de ponta a ponta (homologação interna) — Fluxo 4: Pessoas e governança, com o servidor de verdade e só HTTP com
// cookie de sessão. Colaborador no RH → férias programadas → aparecem na fila única da Governança com o SLA da empresa →
// aprovação por pessoa com "Aprova férias" (ninguém aprova as próprias) → despesa da equipe com alçada (quem pediu não
// aprova, pagamento por outra pessoa, entra no Caixa) → indicadores de SLA. Lion, atendente e outra empresa recusados.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { subir, ok, negado, nowS, isoDay, DAY, modulosNoMesmoBanco, LION } from './e2e-servidor.js';

let S, adm, rh, chefe, diretora, fin, fin2, ana, outra;
const X = {};
const hoje = isoDay(nowS());
// início das férias: uma terça-feira daqui a uns 60 dias (art. 134 §3º da CLT: não começa nos 2 dias antes de feriado/DSR)
const inicioFerias = (() => { let t = nowS() + 60 * DAY; while (new Date((t - 4 * 3600) * 1000).getUTCDay() !== 2) t += DAY; return t; })();

before(async () => {
  S = await subir('e2e-pessoas');
  S.empresa(2, 'Outra Locadora');
  X.rhId = S.user('rh', { perms: ['rh.ver', 'rh.gerenciar'] });
  X.chefeId = S.user('chefe', { perms: ['rh.ver', 'rh.aprovar_ferias', 'financeiro.aprovar_despesas', 'financeiro.ver'] });
  X.diretoraId = S.user('diretora', { perms: ['rh.ver', 'rh.aprovar_ferias', 'financeiro.aprovar_despesas', 'financeiro.ver', 'governanca.ver'] });
  X.finId = S.user('fin', { perms: ['financeiro.ver', 'financeiro.editar', 'financeiro.aprovar_despesas'] });
  X.fin2Id = S.user('fin2', { perms: ['financeiro.ver', 'financeiro.editar'] });
  X.anaId = S.user('ana', { perms: [] });
  S.user('outra', { role: 'admin', company: 2 });
  adm = await S.login('admin', 'admin123');
  [rh, chefe, diretora, fin, fin2, ana, outra] = await Promise.all(['rh', 'chefe', 'diretora', 'fin', 'fin2', 'ana', 'outra'].map((u) => S.login(u)));
});
after(() => S?.stop());

test('RH: colaboradores CLT ligados aos usuários; dados sensíveis só para quem gerencia; outra empresa não vê', async () => {
  const adm2 = isoDay(nowS() - 800 * DAY);
  X.ana = ok(await S.post('/api/rh/colaboradores', { name: 'Ana Atendente', cpf: '529.982.247-25', bond: 'clt', admission_date: adm2, role_title: 'Atendente', salary: '2.500,00', user_id: X.anaId }, rh));
  X.chefe = ok(await S.post('/api/rh/colaboradores', { name: 'Carlos Chefe', cpf: '111.444.777-35', bond: 'clt', admission_date: adm2, role_title: 'Gerente', salary: '8.000,00', user_id: X.chefeId }, rh));
  assert.equal((await S.post('/api/rh/colaboradores', { name: 'Intruso', bond: 'clt', admission_date: adm2 }, chefe)).status, 403, 'quem só aprova férias não cadastra');
  const visto = ok(await S.get(`/api/rh/colaboradores/${X.ana.id}`, chefe));
  assert.ok(!JSON.stringify(visto).includes('52998224725') && !JSON.stringify(visto).includes('250000'), 'sem CPF e salário para quem não gerencia o RH');
  negado(await S.get(`/api/rh/colaboradores/${X.ana.id}`, outra), 'colaborador de outra empresa', [404]);
  assert.equal((await S.get('/api/rh/colaboradores', ana)).status, 403, 'atendente sem RH');
});

test('férias: programadas pelo RH, entram na fila única da Governança com o SLA; aprovação por pessoa; ninguém aprova as próprias', async () => {
  ok(await S.put('/api/governanca/sla', { sla: { ferias: 48 } }, adm));
  // frente 211: a terça escolhida pode cair nos 2 dias antes de um feriado (ex.: terça 20/04/2027, véspera de Tiradentes);
  // o servidor recusa com razão (INICIO_VEDADO) e o teste passa para a terça seguinte, em vez de quebrar em certas datas
  let body; let r;
  for (let semana = 0; semana < 8; semana += 1) {
    body = { start_date: isoDay(inicioFerias + semana * 7 * DAY), days: 20, employee_agreed: true, notice_date: hoje };
    r = await S.post(`/api/rh/colaboradores/${X.ana.id}/ferias`, body, rh);
    if (!(r.status === 400 && r.body?.code === 'INICIO_VEDADO')) break;
  }
  const fa = ok(r);
  const fc = ok(await S.post(`/api/rh/colaboradores/${X.chefe.id}/ferias`, body, rh));
  X.fa = fa; X.fc = fc;
  assert.equal(fa.status, 'solicitada');
  // fila única: o chefe vê as férias da Ana com o prazo de 48 h (no prazo); o RH, que só programa, não decide
  const filaChefe = ok(await S.get('/api/governanca/decisoes', chefe));
  const item = (filaChefe.list || filaChefe).find((x) => x.tipo === 'ferias' && x.ref_id === fa.id);
  assert.ok(item, JSON.stringify(filaChefe).slice(0, 400));
  assert.deepEqual([item.sla_horas, item.sla_status], [48, 'no_prazo']);
  assert.ok(!(filaChefe.list || filaChefe).some((x) => x.tipo === 'ferias' && x.ref_id === fc.id), 'as próprias férias não aparecem como decisão dele');
  const filaRh = ok(await S.get('/api/governanca/decisoes', rh));
  assert.ok(!(filaRh.list || filaRh).some((x) => x.tipo === 'ferias'), 'quem não aprova não vê');
  // ninguém aprova as próprias férias, nem o Lion; atendente 403; outra empresa 404
  negado(await S.post(`/api/rh/afastamentos/${fc.id}/aprovar`, {}, chefe), 'as próprias férias', [403]);
  negado(await S.post(`/api/rh/afastamentos/${fa.id}/aprovar`, {}, ana), 'atendente', [403]);
  negado(await S.post(`/api/rh/afastamentos/${fa.id}/aprovar`, {}, outra), 'outra empresa', [404]);
  const { db } = await modulosNoMesmoBanco(S.dataDir);
  const R = await import('../src/rh.js');
  assert.throws(() => R.approveVacation(1, LION, fa.id, {}), /permiss|Lion|pessoa|funcion/i);
  assert.equal(db.prepare('SELECT status FROM hr_leaves WHERE id = ?').pluck().get(fc.id), 'solicitada');
  assert.equal(ok(await S.post(`/api/rh/afastamentos/${fa.id}/aprovar`, { note: 'Escala coberta' }, chefe)).status, 'aprovada');
  assert.equal(ok(await S.post(`/api/rh/afastamentos/${fc.id}/aprovar`, {}, diretora)).status, 'aprovada', 'outra pessoa aprova as do chefe');
  const depois = ok(await S.get('/api/governanca/decisoes', chefe));
  assert.ok(!(depois.list || depois).some((x) => x.tipo === 'ferias'), 'decididas saem da fila');
  const sla = ok(await S.get('/api/governanca/sla', diretora));
  const ind = (sla.tipos || sla.list || sla.indicadores || []).find?.((x) => x.tipo === 'ferias') || sla.ferias || JSON.stringify(sla);
  assert.ok(JSON.stringify(ind).includes('48'), `indicador de férias com o prazo de 48 h: ${JSON.stringify(ind).slice(0, 300)}`);
});

test('despesa da equipe: alçada de 2 etapas, quem pediu não aprova, pagamento por outra pessoa entra no Caixa', async () => {
  // alçada: despesas até R$ 5 mil — 1ª etapa Financeiro, 2ª Diretoria
  const nFin = ok(await S.post('/api/alcadas/niveis', { name: 'Financeiro', user_ids: [X.finId, X.chefeId] }, adm));
  const nDir = ok(await S.post('/api/alcadas/niveis', { name: 'Diretoria', user_ids: [X.diretoraId] }, adm));
  ok(await S.post('/api/alcadas/regras', { tipo: 'despesa_equipe', min: '0,00', max: '5.000,00', level1_id: nFin.id, level2_id: nDir.id }, adm));
  // o próprio aprovador do Financeiro pede um reembolso
  const d = ok(await S.post('/api/financas/despesas', { kind: 'reembolso', purpose: 'Combustível na entrega de carro em Várzea Grande' }, fin));
  const fd = new FormData();
  fd.append('description', 'Abastecimento'); fd.append('amount', '120,00'); fd.append('date', hoje);
  fd.append('file', new Blob([Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF')], { type: 'application/pdf' }), 'cupom.pdf');
  ok(await S.call('POST', `/api/financas/despesas/${d.id}/itens`, fd, fin));
  ok(await S.post(`/api/financas/despesas/${d.id}/enviar`, {}, fin));
  negado(await S.post(`/api/financas/despesas/${d.id}/aprovar`, {}, fin), 'quem pediu', [403]);
  negado(await S.post(`/api/financas/despesas/${d.id}/aprovar`, {}, diretora), 'etapa 2 antes da 1', [403]);
  negado(await S.post(`/api/financas/despesas/${d.id}/aprovar`, {}, outra), 'outra empresa', [404]);
  const D = await import('../src/fin-despesas.js');
  assert.throws(() => D.approve(1, LION, d.id, {}), /Lion|pessoa|funcion|permiss/i);
  ok(await S.post(`/api/financas/despesas/${d.id}/aprovar`, { comentario: 'Conferido' }, chefe));
  const ap = ok(await S.post(`/api/financas/despesas/${d.id}/aprovar`, { comentario: 'Ok' }, diretora));
  assert.equal(ap.status, 'aprovado', JSON.stringify(ap).slice(0, 200));
  // pagamento: nunca quem pediu
  const conta = ok(await S.post('/api/caixa/contas', { name: 'Caixa da loja', type: 'caixa', opening_balance: '1.000,00', opening_date: hoje }, fin2));
  negado(await S.post(`/api/financas/despesas/${d.id}/pagar`, { account_id: conta.id, date: hoje }, fin), 'quem pediu não paga', [403]);
  ok(await S.post(`/api/financas/despesas/${d.id}/pagar`, { account_id: conta.id, date: hoje }, fin2));
  const c = ok(await S.get(`/api/caixa/contas/${conta.id}`, fin2));
  assert.equal(c.balance_cents ?? c.saldo_cents ?? c.account?.balance_cents, 100000 - 12000, 'saída de R$ 120 no Caixa');
});
