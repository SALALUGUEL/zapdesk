// Frente 172 — decisões delegadas de 21/12/2026 aplicadas como PADRÃO (docs/DECISOES-2026-12-21.md).
// Confere: o padrão só é gravado onde a empresa ainda não configurou (nunca sobrescreve), banco novo não recebe padrão
// sozinho, empresa de licenciado fica de fora, e o comportamento de cada decisão (P-24…P-71). Também: permissões (403),
// isolamento entre empresas e o Lion de fora das operações humanas. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f172-'));

let db, d172, tenancy, perms, seg, hu, cob, canal, setores, c, mailer, cat, mktC, mktB, reaj, p55, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const comprador = U(2, 'agent', 1, '["compras.solicitar","compras.gerenciar","estoque.ver"]');
const gestor = U(3, 'agent', 1, '["compras.aprovar","estoque.ver"]');
const atendente = U(4);
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["contabil.ver","juridico.ver"]');
const lion = { type: 'lion' };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  d172 = await import('../src/decisoes-172.js');
  tenancy = await import('../src/core/tenancy.js');
  perms = await import('../src/core/permissions.js');
  seg = await import('../src/seguranca.js');
  hu = await import('../src/core/horas-uteis.js');
  cob = await import('../src/cobranca.js');
  canal = await import('../src/core/canal-empresa.js');
  setores = await import('../src/core/setores-empresa.js');
  c = await import('../src/compras.js');
  mailer = await import('../src/core/mailer.js');
  cat = await import('../src/lion/catalog.js');
  await import('../src/licitacoes/reserva.js');
  mktC = await import('../src/marketing-crescimento.js');
  mktB = await import('../src/marketing-beneficios.js');
  reaj = await import('../src/fin-reajuste.js');
  p55 = await import('../src/core/escopo-p55.js');
  const { runMigrations } = await import('../src/core/migrate.js');
  runMigrations();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2], [6, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `f172u${id}`, cid);
  db.prepare("UPDATE users SET role = 'admin' WHERE id IN (1, 5)").run();

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: comprador.user, 3: gestor.user, 4: atendente.user, 5: outra.user, 6: restrito.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/juridico', auth, d172.guardaJuridicoP55, (req, res) => res.json({ ok: true }));
  app.use('/api/decisoes-172', d172.decisoesRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { server?.close(); mailer?._setMailer(null); });
const call = async (user, url, opts = {}) => {
  const r = await fetch(base + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
  return { status: r.status, body: await r.json() };
};
const S = (cid, k) => tenancy.companySetting(cid, k, null);

test('banco novo: a migração não grava padrão sozinha; o administrador aplica pela rota (403 para quem não é)', async () => {
  assert.equal(S(1, 'cobranca_acordo_fatura'), null, 'banco novo fica como estava');
  assert.equal((await call(4, '/decisoes-172')).status, 403);
  assert.equal((await call(4, '/decisoes-172/aplicar', { method: 'POST', body: {} })).status, 403);
  tenancy.setCompanySetting(1, 'fin_reajuste_indice_padrao', 'igpm'); // valor já escolhido por uma pessoa
  const r = await call(1, '/decisoes-172/aplicar', { method: 'POST', body: {} });
  assert.equal(r.status, 200);
  const por = Object.fromEntries(r.body.resultado.map((x) => [x.chave, x.resultado]));
  assert.equal(por.compras_justificativa_cotacao, 'gravado');
  assert.equal(por.fin_reajuste_indice_padrao, 'ja_configurado');
  assert.equal(S(1, 'fin_reajuste_indice_padrao'), 'igpm', 'nunca sobrescreve');
  assert.equal(S(1, 'cobranca_acordo_fatura'), 'em_acordo');
  assert.equal(S(1, 'licitacoes_reserva_valor'), 'contratado');
  assert.equal(S(1, 'compras_remetente_nome'), 'Compras — SAL');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'decisoes172.aplicadas'").get());
  // segunda vez: nada novo
  const r2 = d172.aplicarPadroes(1);
  assert.equal(r2.filter((x) => x.resultado === 'gravado').length, 0);
  // tarefas "ligar após a migração" registradas uma vez só
  const tarefas = db.prepare("SELECT link_ref FROM tasks WHERE company_id = 1 AND link_type = 'decisao_172'").pluck().all();
  for (const ref of ['P-41-tarifa', 'P-46-temporada', 'P-71-frota']) assert.ok(tarefas.includes(ref), ref);
  assert.equal(new Set(tarefas).size, tarefas.length);
  // empresa 2 (outra) não foi tocada pela empresa 1
  assert.equal(S(2, 'cobranca_acordo_fatura'), null, 'isolamento entre empresas');
});

test('empresa de licenciado: não recebe padrão (decide os próprios)', () => {
  tenancy.setCompanySetting(2, 'licenciamento.licenciado_id', '9');
  const r = d172.aplicarPadroes(2);
  assert.equal(r[0].resultado, 'nao_se_aplica');
  assert.equal(S(2, 'compras_justificativa_cotacao'), null);
});

test('P-25: multa 2% e juros 1% a.m. gravados AGUARDANDO o jurídico (nada calculado); confirmar vale dali em diante', () => {
  const r = cob.lateRules(1);
  assert.equal(r.multa_pct, 2); assert.equal(r.juros_mes_pct, 1);
  assert.equal(r.pendente_juridico, true);
  const e = { status: 'aberto', due_date: '2026-01-01', audience: 'cliente', amount_cents: 10000, paid_cents: 0, created_at: 100 };
  assert.equal(cob.encargosOf(1, e, '2026-02-01').encargos_cents, 0, 'pendente do jurídico: zero');
  const fin = { type: 'user', user: { id: 1, name: 'A', role: 'admin', company_id: 1, permissions: '[]' } };
  const s = cob.saveLateRules(1, fin, { multa_pct: '2', juros_mes_pct: '1', fonte: 'Contrato padrão, cláusula conferida' });
  assert.equal(s.pendente_juridico, false);
  assert.ok(s.vigente_desde > 0);
  assert.equal(cob.encargosOf(1, e, '2026-02-01').encargos_cents, 0, 'cobrança criada antes da confirmação: não cobra');
  const novo = { ...e, created_at: s.vigente_desde + 1 };
  assert.ok(cob.encargosOf(1, novo, '2026-02-01').encargos_cents > 0);
  // régua: lembretes −3, 0, +3, +10 (sugerida) e +30
  const offs = db.prepare('SELECT offset_days FROM fin_dunning_steps WHERE company_id = 1').pluck().all().sort((a, b) => a - b);
  for (const o of [-3, 0, 3, 10, 30]) assert.ok(offs.includes(o), `lembrete ${o}`);
});

test('P-49: avisos de outra empresa não saem pelo WhatsApp da SAL', () => {
  assert.equal(canal.whatsappDaEmpresa(1), true);
  assert.equal(canal.whatsappDaEmpresa(2), false);
  assert.throws(() => canal.exigirWhatsappDaEmpresa(2), { code: 'CANAL_DE_OUTRA_EMPRESA', status: 409 });
});

test('P-67: setores próprios por empresa (o bot da SAL não usa setor de outra empresa); 403 sem permissão', async () => {
  assert.equal((await call(4, '/decisoes-172/setores', { method: 'POST', body: { name: 'Frota X' } })).status, 403);
  const r = await call(5, '/decisoes-172/setores', { method: 'POST', body: { name: 'Atendimento Outra' } });
  assert.equal(r.status, 200);
  assert.ok(setores.setorDaEmpresa(2, r.body.id));
  assert.ok(!setores.setorDaEmpresa(1, r.body.id), 'a SAL não vê o setor da outra empresa');
  assert.ok(!(await call(1, '/decisoes-172/setores')).body.setores.some((x) => x.id === r.body.id));
  assert.throws(() => d172.criarSetor(1, lion, 'X'), { code: 'SEM_PERMISSAO' });
});

test('P-61: pedido de reserva de contrato público cota pelo valor contratado', () => {
  const t = Math.floor(Date.now() / 1000);
  const id = Number(db.prepare("INSERT INTO gov_contracts (company_id, organ, number, daily_cents, created_at, updated_at) VALUES (1, 'Prefeitura', '12/2026', 9900, ?, ?)").run(t, t).lastInsertRowid);
  const hit = cat.quoteRateHooks.map((fn) => fn(1, { input: { gov_contract_id: id } })).find(Boolean);
  assert.equal(hit.dailyCents, 9900);
  assert.equal(hit.maxDiscountPct, 0);
  assert.equal(cat.quoteRateHooks.map((fn) => fn(2, { input: { gov_contract_id: id } })).find(Boolean), undefined, 'contrato de outra empresa não vale');
});

test('P-48: reajuste sem índice escolhido recebe o padrão da empresa; "nenhum" fica de fora', () => {
  tenancy.setCompanySetting(1, 'fin_reajuste_indice_padrao', 'ipca');
  assert.equal(reaj.indicePadrao(1), 'ipca');
  const r = reaj.comPadrao({ index_kind: null, start_month: '2026-03', company_id: 1 });
  assert.equal(r.index_kind, 'ipca');
  assert.equal(r.base_month, 3);
  assert.equal(r.index_padrao, true);
  assert.equal(reaj.comPadrao({ index_kind: 'nenhum', start_month: '2026-03', company_id: 1 }).index_kind, null);
});

test('P-26/P-59/P-60: modelos de perfil por papel; "-crm.editar" tira a permissão padrão', () => {
  const keys = seg.builtinProfiles().map((p) => p.key);
  for (const k of ['gerente_financeiro', 'gerente_comercial', 'balcao', 'diretoria', 'crm_somente_ver']) assert.ok(keys.includes(k), k);
  assert.ok(seg.builtinProfiles().find((p) => p.key === 'diretoria').permissions.includes('diretoria.ver'));
  const so = perms.userPermissions({ role: 'agent', permissions: '["-crm.editar"]' });
  assert.ok(!so.has('crm.editar'));
  assert.ok(so.has('crm.ver'));
  assert.ok(perms.userPermissions({ role: 'agent', permissions: '[]' }).has('crm.editar'));
});

test('P-44 e P-38: expediente seg–sex 8–18, sáb 8–12; feriados nacionais e de Cuiabá; SLA fora do expediente', () => {
  const ex = JSON.parse(S(1, 'horas_uteis_expediente'));
  assert.ok(ex);
  assert.equal(hu.easterDate(2026), '2026-04-05');
  assert.equal(hu.easterDate(2027), '2027-03-28');
  const cba = [...hu.cuiabaHolidays(2027).keys()];
  for (const dt of ['2027-03-26', '2027-04-08', '2027-05-27', '2027-12-08']) assert.ok(cba.includes(dt), dt);
  assert.equal(S(1, 'atd.sla_fora_expediente_min'), '120');
  const regra = db.prepare('SELECT sla_first_min FROM atd_queue_rules WHERE company_id = 1 LIMIT 1').get();
  if (regra) assert.equal(regra.sla_first_min, 15);
  assert.ok(db.prepare('SELECT COUNT(*) FROM atd_close_reasons WHERE company_id = 1').pluck().get() >= 6);
});

test('P-24: tolerância de atraso de 1 hora', () => {
  assert.equal(db.prepare('SELECT late_tolerance_min FROM rent_rules WHERE company_id = 1 AND category_id = 0').pluck().get(), 60);
});

test('P-37/P-45: NPS liga sozinho só com WhatsApp oficial ativo e se ninguém configurou; teto de uma diária', async () => {
  assert.equal(await mktC.npsLigarComOficial(1, { oficialAtivo: () => false }), false);
  assert.equal(await mktC.npsLigarComOficial(1, { oficialAtivo: () => true }), true);
  assert.equal(S(1, 'mkt_nps_ligar_com_oficial'), 'feito');
  assert.equal(await mktC.npsLigarComOficial(1, { oficialAtivo: () => true }), false, 'uma vez só');
  assert.equal(S(1, 'mkt_beneficio_pct_teto'), 'diaria_categoria');
  assert.equal(mktB.tetoDiaria(1, 999999), null, 'sem locação: sem teto (o benefício é recusado)');
});

test('P-55: com a opção ligada, o funcionário restrito às unidades não vê o Jurídico; gestor vê', async () => {
  tenancy.setCompanySetting(1, 'escopo_unidade_p55', '1');
  const t = Math.floor(Date.now() / 1000);
  const un = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Unidade A', 1, ?, ?)").run(t, t).lastInsertRowid);
  db.prepare('INSERT OR REPLACE INTO user_units (user_id, unit_id) VALUES (6, ?)').run(un);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, ?)').run(t);
  assert.equal((await call(6, '/juridico/x')).status, 403);
  assert.equal((await call(1, '/juridico/x')).status, 200);
  assert.deepEqual(p55.escopoP55(restrito, 1), [un]);
  assert.equal(p55.vePelaUnidadeP55(restrito, 1, null), false);
  tenancy.setCompanySetting(1, 'escopo_unidade_p55', '0');
  assert.equal((await call(6, '/juridico/x')).status, 200, 'desligada: como antes');
});

test('P-35 e P-68: sem justificativa não vai para aprovação; pedido emitido sai por e-mail "Compras — SAL" (só pessoa)', async () => {
  const t = Math.floor(Date.now() / 1000);
  const SUP = Number(db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, email, created_at, updated_at) VALUES (1, '11222333000181', 'Auto Peças', 'aprovado', 'vendas@autopecas.test', ?, ?)").run(t, t).lastInsertRowid);
  const LOC = c.createLocation(1, admin, { name: 'Almox' });
  const IT = c.createItem(1, admin, { code: 'OLEO', description: 'Óleo', unit: 'L', category: 'oleo', min: 0, location_id: LOC.id });
  let p = c.createPurchase(1, comprador, { title: 'Óleo', location_id: LOC.id, items: [{ item_id: IT.id, qty: 10 }] });
  const [l1] = p.items;
  p = c.addQuote(1, comprador, p.id, { supplier_id: SUP, prices: { [l1.id]: '32' } });
  p = c.addQuote(1, comprador, p.id, { supplier_name: 'Loja B', prices: { [l1.id]: '30' } });
  const cara = p.quotes.find((q) => q.supplier_id === SUP);
  assert.throws(() => c.chooseQuote(1, comprador, p.id, cara.id), { code: 'JUSTIFICATIVA_OBRIGATORIA' });
  p = c.chooseQuote(1, comprador, p.id, cara.id, { reason: 'Entrega em dois dias com garantia' });
  p = c.submit(1, comprador, p.id);
  p = c.approve(1, gestor, p.id, { rev: p.rev, total_cents: p.total_cents });
  p = c.issueOrder(1, comprador, p.id, {});

  const url = `/decisoes-172/compras/${p.id}/enviar-fornecedor`;
  assert.equal((await call(4, url, { method: 'POST', body: {} })).status, 403, 'sem compras.gerenciar');
  assert.equal((await call(2, url, { method: 'POST', body: {} })).body.code, 'SEM_EMAIL_SETOR');
  await assert.rejects(d172.enviarPedidoFornecedor(1, lion, p.id), { code: 'SEM_PERMISSAO' });
  assert.equal((await call(4, '/decisoes-172/compras-email', { method: 'POST', body: { email: 'compras@sal.test' } })).status, 403);
  assert.equal((await call(1, '/decisoes-172/compras-email', { method: 'POST', body: { email: 'compras@sal.test' } })).status, 200);
  const sent = [];
  mailer._setMailer((m) => { sent.push(m); return { sent: true }; });
  const r = await call(2, url, { method: 'POST', body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.enviado_para, 'vendas@autopecas.test');
  assert.equal(sent[0].fromName, 'Compras — SAL');
  assert.equal(sent[0].replyTo, 'compras@sal.test');
  assert.equal((await call(5, url, { method: 'POST', body: {} })).status, 404, 'outra empresa não acha o pedido');
});

test('banco em uso: a migração 172 grava os padrões (simulado com SAL_PADROES_172=1), sem tocar o que já existe', async () => {
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f172b-'));
  const code = `const { db } = await import('./src/db.js'); await import('./src/lion/index.js'); const { runMigrations } = await import('./src/core/migrate.js'); runMigrations();
    const g = (k) => db.prepare("SELECT value FROM company_settings WHERE company_id = 1 AND key = ?").pluck().get(k) ?? null;
    console.log(JSON.stringify({ acordo: g('cobranca_acordo_fatura'), just: g('compras_justificativa_cotacao') }));`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, DATA_DIR: dir, SAL_PADROES_172: '1' }, encoding: 'utf8' });
  const r = JSON.parse(out.trim().split('\n').pop());
  assert.equal(r.acordo, 'em_acordo');
  assert.equal(r.just, '1');
});
