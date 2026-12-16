// Contratos a vencer, renovação e aditivos (Missão M05).
// - "A vencer": só o último contrato ativo (aceito/assinado) de cada série, dentro da janela; cancelado e renovado ficam de fora.
// - "Renovar": novo pedido de reserva (mesmo cliente/modelo/km/proteção), começando no fim do anterior, com a mesma
//   duração, ligado ao contrato; ao emitir o contrato do pedido, sai base/2 automaticamente.
// - Aditivo ≠ renovação: numeração por contrato, texto congelado e escapado, aceite pelo link com limite de tentativas,
//   papel assinado, cancelamento que guarda o registro. Permissões (Lion bloqueado) e isolamento entre empresas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-ctvenc-'));

let db, cat, res, crm, ct, rn, ad, dash, server, base, origin;
const U = (id, role, company_id, permissions = '[]', name = `U${id}`) => ({ type: 'user', user: { id, name, role, company_id, permissions } });
const admin = U(1, 'admin', 1);
const agent = U(2, 'agent', 1);
const manager = U(3, 'agent', 1, '["reservas.aprovar","pagamentos.liberar","docs.validar","contratos.emitir"]', 'Gerente');
const outra = U(4, 'admin', 2);
const lion = { type: 'lion' };
const day = 86400;
const NOW = Math.floor(Date.now() / 1000);
const png = (tag) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`conteudo-${tag}-`.repeat(20))]);
let modelId; let cust; let cust2;

/** Pedido aprovado do cliente com período [início, fim] relativo a agora. */
function approvedReservation({ startIn = 1, days = 5, customer = cust, extra = {} } = {}) {
  const start = Math.floor((NOW + startIn * day) / 3600) * 3600;
  const r = res.createRequest(1, agent, { customer_name: customer.name, customer_doc: customer.doc, customer_phone: '65999990000', model_id: modelId, start_at: start, end_at: start + days * day, km_package: '300', protection: 'prata', ...extra });
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(customer.id, r.id);
  res.decide(1, manager, r.id, 'aprovar', 'ok, conferido');
  return r;
}
const issue = (r, extra = {}) => ct.issueContract(1, manager, r.id, { override_reason: 'teste de vencimento', ...extra });
const accept = (k) => db.prepare("UPDATE contracts SET status = 'aceito' WHERE id = ?").run(k.id);
const activeContract = (opts) => { const k = issue(approvedReservation(opts), { renews_contract_id: null }); accept(k); return k; };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  crm = await import('../src/crm/customers.js');
  ct = await import('../src/contracts/store.js');
  rn = await import('../src/contracts/renovacao.js');
  ad = await import('../src/contracts/aditivos.js');
  dash = await import('../src/lion/dashboard.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, name, c] of [[1, 'Admin', 1], [2, 'Atendente', 1], [3, 'Gerente', 1], [4, 'Outra', 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, name, `u${id}`, c);
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  modelId = cat.saveModel(1, null, { category_id: popular, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 50 });
  cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  cust = crm.createCustomer(1, agent, { name: 'Maria <b>Vence</b>', doc: '52998224725', phone: '65999990000', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2035-01-01' });
  cust2 = crm.createCustomer(1, agent, { name: 'Empresa Teste Ltda', type: 'pj', doc: '11222333000181', phone: '65988880000', street: 'Rua B', number: '2', city: 'Cuiabá', state: 'MT', legal_rep_name: 'Fulano Representante' });

  const express = (await import('express')).default;
  const { contractsRouter, mountPublicContracts } = await import('../src/contracts/routes.js');
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: agent.user, 3: manager.user, 4: outra.user };
  const auth = (req, r2, next) => { const u = users[req.get('x-user')]; if (!u) return r2.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/contracts', contractsRouter({ auth, sendText: async () => ({ key: { id: 'x' } }), recordOutgoing: () => {} }));
  mountPublicContracts(app, { note: () => {} });
  await new Promise((r) => { server = app.listen(0, r); });
  origin = `http://127.0.0.1:${server.address().port}`;
  base = `${origin}/api/contracts`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });

test('a vencer: só o último contrato ativo da série, dentro da janela; cancelado, emitido e renovado ficam de fora', async () => {
  const perto = activeContract({ startIn: 1, days: 5 }); // termina em ~6 dias
  const longe = activeContract({ startIn: 1, days: 40 }); // termina em ~41 dias
  const emitido = issue(approvedReservation({ startIn: 1, days: 3 }), { renews_contract_id: null }); // não aceito
  const cancelado = activeContract({ startIn: 1, days: 4 });
  ct.cancelContract(1, manager, cancelado.id, 'teste de cancelamento');
  const vencido = activeContract({ startIn: -10, days: 5 }); // terminou há ~5 dias
  const antigo = activeContract({ startIn: -60, days: 5 }); // terminou há ~55 dias: fora
  const renovado = activeContract({ startIn: 1, days: 2 });
  const r2 = approvedReservation({ startIn: 3, days: 2 });
  const k2 = issue(r2, { renews_contract_id: renovado.id }); // renovação emitida (ainda sem aceite) tira o anterior da lista

  const ids = (l) => l.map((x) => x.id);
  let list = rn.expiringContracts(1, { dias: 15 });
  assert.ok(ids(list).includes(perto.id));
  assert.ok(ids(list).includes(vencido.id), 'vencido há poucos dias sem renovação aparece');
  for (const k of [longe, emitido, cancelado, antigo, renovado, k2]) assert.ok(!ids(list).includes(k.id), `${k.number} não deveria aparecer`);
  const p = list.find((x) => x.id === perto.id);
  assert.equal(p.customer_name, 'Maria <b>Vence</b>');
  assert.equal(p.vehicle, 'Fiat Mobi 2025');
  assert.ok(p.days_left >= 5 && p.days_left <= 7);
  assert.equal(p.vencido, false);
  assert.equal(p.renovacao, null);
  assert.equal(list.find((x) => x.id === vencido.id).vencido, true);
  // janela de 60 dias pega o contrato longo
  assert.ok(ids(rn.expiringContracts(1, { dias: 60 })).includes(longe.id));
  assert.ok(!ids(rn.expiringContracts(1, { dias: 7 })).includes(longe.id));
  // API: ?dias=
  const r = await call(2, '/vencendo?dias=60');
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.dias, 60);
  assert.ok(ids(j.list).includes(longe.id));
  // outra empresa não vê nada
  assert.deepEqual(rn.expiringContracts(2, { dias: 60 }), []);
  assert.deepEqual((await (await call(4, '/vencendo?dias=60')).json()).list, []);
  // números do painel
  const s = rn.expiringSummary(1);
  assert.ok(s.a_vencer >= 1 && s.vencidos_sem_renovacao >= 1);
});

test('renovar: novo pedido com as mesmas condições, do fim do anterior pela mesma duração; o contrato sai base/2', async () => {
  ct.saveNumbering(1, admin, { mode: 'base', next_base: 3218 });
  const r1 = approvedReservation({ startIn: 2, days: 7, customer: cust2, extra: { fees: [] } });
  const k1 = issue(r1, { renews_contract_id: null });
  assert.equal(k1.number, '3218/1');
  assert.throws(() => rn.renewContract(1, manager, k1.id), { code: 'NAO_RENOVAVEL' }, 'só renova contrato aceito/assinado');
  accept(k1);
  assert.throws(() => rn.renewContract(1, lion, k1.id), { code: 'SEM_PERMISSAO' }, 'o Lion não prepara renovação');
  // pela API (atendente com reservas.criar pode preparar; a aprovação continua humana)
  const resp = await call(2, `/${k1.id}/renovar`, { method: 'POST', body: '{}' });
  assert.equal(resp.status, 200);
  const novo = await resp.json();
  const old = db.prepare('SELECT * FROM reservation_requests WHERE id = ?').get(r1.id);
  const nr = db.prepare('SELECT * FROM reservation_requests WHERE id = ?').get(novo.id);
  assert.equal(nr.status, 'solicitada', 'passa pela análise humana');
  assert.equal(nr.renews_contract_id, k1.id);
  assert.equal(nr.customer_id, cust2.id);
  assert.equal(nr.start_at, old.end_at);
  assert.equal(nr.end_at - nr.start_at, old.end_at - old.start_at);
  assert.equal(nr.model_id, old.model_id);
  const ni = JSON.parse(nr.input_json); const oi = JSON.parse(old.input_json);
  assert.equal(ni.km_package, oi.km_package);
  assert.equal(ni.protection, oi.protection);
  assert.ok(nr.total_cents > 0, 'preço recalculado no servidor');
  assert.match(nr.notes, /Renovação do contrato 3218\/1/);
  // não duplica
  assert.throws(() => rn.renewContract(1, manager, k1.id), { code: 'RENOVACAO_EXISTE' });
  // aparece na lista como "renovação em andamento"
  const it = rn.expiringContracts(1, { dias: 30 }).find((x) => x.id === k1.id);
  assert.equal(it.renovacao.reservation_id, novo.id);
  // emitir antes de aprovar: bloqueado
  assert.throws(() => issue({ id: novo.id }), /aprovada/);
  res.decide(1, manager, novo.id, 'aprovar', 'renovação conferida');
  // sem informar renews_contract_id: usa o contrato indicado no pedido (pela API)
  const er = await call(3, '/', { method: 'POST', body: JSON.stringify({ reservation_id: novo.id, override_reason: 'documentos no balcão' }) });
  const k2 = await er.json();
  assert.equal(er.status, 200, JSON.stringify(k2));
  assert.equal(k2.number, '3218/2');
  assert.equal(k2.renews_contract_id, k1.id);
  // a anterior sai da lista "a vencer" (a série tem contrato mais novo)
  assert.ok(!rn.expiringContracts(1, { dias: 60 }).some((x) => x.id === k1.id));
  // outra empresa não renova
  assert.throws(() => rn.renewContract(2, outra, k1.id), { code: 'NAO_ENCONTRADO' });
  // escolher explicitamente "não é renovação" continua possível
  accept(k2);
  const r3 = rn.renewContract(1, manager, k2.id);
  res.decide(1, manager, r3.id, 'aprovar', 'renovação ok');
  const k3 = issue({ id: r3.id }, { renews_contract_id: null });
  assert.match(k3.number, /^\d+\/1$/);
  assert.notEqual(k3.number, '3218/3');
});

test('aditivo: numeração por contrato, texto congelado e escapado, só de contrato vigente, permissões', async () => {
  const emitido = issue(approvedReservation({ startIn: 1, days: 3 }), { renews_contract_id: null });
  const body = { type: 'troca_veiculo', effective_date: '2027-02-01', description: 'Fica substituído o veículo por <script>alert(1)</script> Renault Kwid.\n\nMantidas as demais condições.', value_delta_cents: 15000 };
  assert.throws(() => ad.issueAmendment(1, manager, emitido.id, body), { code: 'CONTRATO_NAO_VIGENTE' });
  accept(emitido);
  const k = emitido;
  assert.throws(() => ad.issueAmendment(1, agent, k.id, body), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ad.issueAmendment(1, lion, k.id, body), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ad.issueAmendment(1, manager, k.id, { ...body, type: 'xyz' }), { code: 'TIPO_INVALIDO' });
  assert.throws(() => ad.issueAmendment(1, manager, k.id, { ...body, description: 'curto' }), { code: 'TEXTO_OBRIGATORIO' });
  assert.throws(() => ad.issueAmendment(1, manager, k.id, { ...body, effective_date: '2027-02-30' }), { code: 'DATA_INVALIDA' });
  assert.throws(() => ad.issueAmendment(1, manager, k.id, { ...body, type: 'alteracao_valor', value_delta_cents: '' }), { code: 'VALOR_OBRIGATORIO' });
  assert.throws(() => ad.issueAmendment(2, outra, k.id, body), { code: 'NAO_ENCONTRADO' }, 'outra empresa não vê o contrato');
  const a1 = ad.issueAmendment(1, manager, k.id, body);
  const a2 = ad.issueAmendment(1, manager, k.id, { ...body, type: 'inclusao_condutor', value_delta_cents: null, description: 'Fica incluído como condutor adicional o Sr. Teste, CNH 00000000000.' });
  assert.equal(a1.number, `${k.number} — Aditivo nº 1`);
  assert.equal(a2.number, `${k.number} — Aditivo nº 2`);
  assert.equal(a1.status, 'emitido');
  assert.equal(a1.intact, true);
  const row = db.prepare('SELECT html, sha256 FROM contract_amendments WHERE id = ?').get(a1.id);
  assert.ok(row.html.includes('&lt;script&gt;'), 'texto escapado');
  assert.ok(!row.html.includes('<script>'));
  assert.ok(row.html.includes('Maria &lt;b&gt;Vence&lt;/b&gt;'), 'nome do cliente escapado');
  assert.ok(row.html.includes('529.982.247-25'));
  assert.ok(row.html.includes('acréscimo de R$'));
  assert.ok(row.html.includes('01/02/2027'));
  assert.equal(row.sha256.length, 64);
  // outro contrato começa do nº 1
  const outro = activeContract({ startIn: 1, days: 3 });
  assert.equal(ad.issueAmendment(1, manager, outro.id, body).number, `${outro.number} — Aditivo nº 1`);
  // página de impressão (API) e lista
  const pr = await call(2, `/${k.id}/aditivos/${a1.id}/print`);
  assert.equal(pr.status, 200);
  const html = await pr.text();
  assert.ok(html.includes('TERMO ADITIVO Nº 1') && html.includes(row.sha256));
  const fora = await call(4, `/${k.id}/aditivos/${a1.id}/print`);
  assert.ok(fora.status >= 400 && !(await fora.text()).includes('TERMO ADITIVO'), 'outra empresa não abre');
  const lr = await (await call(2, `/${k.id}/aditivos`)).json();
  assert.deepEqual(lr.list.map((x) => x.seq), [1, 2]);
  assert.equal(lr.list[0].html, undefined, 'a lista não devolve o texto nem o hash do link');
  // pela API: atendente sem contratos.emitir não emite
  assert.equal((await call(2, `/${k.id}/aditivos`, { method: 'POST', body: JSON.stringify(body) })).status, 403);
  // contrato cancelado não aceita aditivo novo, mas os anteriores continuam guardados
  ct.cancelContract(1, manager, outro.id, 'cancelado para o teste');
  assert.throws(() => ad.issueAmendment(1, manager, outro.id, body), { code: 'CONTRATO_NAO_VIGENTE' });
  assert.equal(ad.listAmendments(1, outro.id).length, 1);
});

test('aditivo: aceite pelo link com CPF/CNPJ, limite de tentativas e prova; papel assinado; cancelamento guarda o registro', async () => {
  const k = activeContract({ startIn: 1, days: 3 });
  const a = ad.issueAmendment(1, manager, k.id, { type: 'alteracao_prazo', effective_date: '2027-03-01', description: 'Fica prorrogada a devolução para 05/03/2027, nas mesmas condições.' });
  assert.throws(() => ad.createAmendmentLink(1, agent, k.id, a.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ad.createAmendmentLink(1, lion, k.id, a.id), { code: 'SEM_PERMISSAO' });
  const lr = await call(3, `/${k.id}/aditivos/${a.id}/link`, { method: 'POST' });
  const { url } = await lr.json();
  assert.match(url, /\/aditivo\/[A-Za-z0-9_-]{40,}$/);
  const token = url.split('/aditivo/')[1];
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM contract_amendments WHERE link_hash = ?').get(token).n, 0, 'banco guarda só o hash');
  // página pública
  let pg = await fetch(`${origin}/aditivo/${token}`);
  assert.equal(pg.status, 200);
  let txt = await pg.text();
  assert.ok(txt.includes('Aceite do aditivo') && txt.includes('Seu CPF'));
  assert.equal((await fetch(`${origin}/aditivo/tokeninvalidotokeninvalidotokeninvalido`)).status, 404);
  const post = (doc, agree = true) => fetch(`${origin}/api/public/aditivos/${token}/accept`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'Teste/1.0' }, body: JSON.stringify({ doc, agree }) });
  let p = await post('52998224725', false);
  assert.equal(p.status, 400);
  p = await post('11144477735');
  assert.equal((await p.json()).code, 'DOC_NAO_CONFERE');
  // aceite certo
  p = await post('529.982.247-25');
  assert.equal(p.status, 200);
  const row = db.prepare('SELECT * FROM contract_amendments WHERE id = ?').get(a.id);
  assert.equal(row.status, 'aceito');
  assert.equal(row.accepted_doc, '***.982.***-25');
  assert.equal(row.accepted_ua, 'Teste/1.0');
  assert.equal(row.accepted_evidence.length, 64);
  pg = await fetch(`${origin}/aditivo/${token}`);
  txt = await pg.text();
  assert.ok(txt.includes('Aditivo aceito'));
  assert.equal((await post('52998224725')).status, 400, 'não aceita duas vezes');
  // evento no histórico do contrato
  const evs = db.prepare("SELECT action FROM contract_events WHERE contract_id = ? AND action LIKE 'aditivo_%'").all(k.id).map((e) => e.action);
  assert.deepEqual(evs, ['aditivo_emitido', 'aditivo_link_gerado', 'aditivo_aceite_documento_errado', 'aditivo_aceito']);

  // limite de tentativas
  const b = ad.issueAmendment(1, manager, k.id, { type: 'outro', effective_date: '2027-03-02', description: 'Outro ajuste do contrato para teste de tentativas.' });
  const { token: t2 } = ad.createAmendmentLink(1, manager, k.id, b.id);
  for (let i = 0; i < 5; i += 1) assert.throws(() => ad.acceptAmendmentByToken(t2, { doc: '11144477735', agree: true, ip: '1.2.3.4', ua: 'x' }), { code: 'DOC_NAO_CONFERE' });
  assert.equal(ad.publicAmendmentView(t2).state, 'bloqueado');
  assert.throws(() => ad.acceptAmendmentByToken(t2, { doc: '52998224725', agree: true, ip: '1.2.3.4', ua: 'x' }), { code: 'LINK_INDISPONIVEL' });
  assert.equal((await fetch(`${origin}/aditivo/${t2}`)).status, 423);

  // papel assinado (vai para os documentos do cliente)
  const fd = new FormData();
  fd.append('file', new Blob([png('aditivo')], { type: 'image/png' }), 'aditivo.png');
  const sr = await call(3, `/${k.id}/aditivos/${b.id}/signed`, { method: 'POST', body: fd });
  const sj = await sr.json();
  assert.equal(sr.status, 200, JSON.stringify(sj));
  assert.equal(sj.status, 'assinado');
  const doc = db.prepare('SELECT type, customer_id FROM customer_documents WHERE id = ?').get(sj.signed_document_id);
  assert.equal(doc.type, 'contrato_assinado');
  assert.equal(doc.customer_id, cust.id);

  // cancelamento: exige motivo, não apaga
  assert.throws(() => ad.cancelAmendment(1, manager, k.id, a.id, 'x'), { code: 'MOTIVO_OBRIGATORIO' });
  assert.throws(() => ad.cancelAmendment(1, lion, k.id, a.id, 'motivo qualquer'), { code: 'SEM_PERMISSAO' });
  const c = ad.cancelAmendment(1, manager, k.id, a.id, 'Aditivo substituído por outro');
  assert.equal(c.status, 'cancelado');
  const still = db.prepare('SELECT html, accepted_evidence, number FROM contract_amendments WHERE id = ?').get(a.id);
  assert.ok(still.html.length > 100 && still.accepted_evidence, 'texto e prova continuam guardados');
  // o número não é reaproveitado
  const d = ad.issueAmendment(1, manager, k.id, { type: 'outro', effective_date: '2027-03-03', description: 'Novo aditivo depois do cancelamento.' });
  assert.equal(d.seq, 3);
  // contrato cancelado: link do aditivo fica indisponível
  const { token: t3 } = ad.createAmendmentLink(1, manager, k.id, d.id);
  ct.cancelContract(1, manager, k.id, 'contrato encerrado no teste');
  assert.equal(ad.publicAmendmentView(t3).state, 'indisponivel');
  assert.throws(() => ad.createAmendmentLink(1, manager, k.id, d.id), { code: 'CONTRATO_NAO_VIGENTE' });
});

test('painel: contratos a vencer aparece só para empresa com contratos', () => {
  const s1 = dash.dashboard(1, { period: '30d' }).operacao;
  assert.ok(s1.contratos_vencendo && typeof s1.contratos_vencendo.a_vencer === 'number');
  assert.ok(s1.contratos_vencendo.a_vencer >= 1);
  const s2 = dash.dashboard(2, { period: '30d' }).operacao;
  assert.equal(s2.contratos_vencendo, null);
});

test('aviso automático "contrato terminando" (desligado por padrão): uma vez por contrato e fim, sem renovação em andamento', async () => {
  const av = await import('../src/avisos.js');
  assert.equal(av.avisosSettings().kinds.contrato_vencendo.enabled, false, 'vem desligado');
  assert.ok(!(await av.pending()).some((p) => p.kind === 'contrato_vencendo'));
  av.saveAvisosSettings({ kinds: { contrato_vencendo: { enabled: true, days: 15 } } });
  const list = (await av.pending()).filter((p) => p.kind === 'contrato_vencendo');
  assert.ok(list.length >= 1);
  const p = list[0];
  assert.match(p.ref, /^ctv:\d+:\d{4}-\d{2}-\d{2}$/);
  assert.match(p.body, /termina em \*\d{2}\/\d{2}\/\d{4}\*/);
  assert.match(p.body, /Quer renovar\?/);
  // com pedido de renovação em andamento, não avisa
  const id = Number(p.ref.split(':')[1]);
  rn.renewContract(1, manager, id);
  assert.ok(!(await av.pending()).some((x) => x.ref === p.ref));
  av.saveAvisosSettings({ kinds: { contrato_vencendo: { enabled: false } } });
});
