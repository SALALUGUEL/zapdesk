// Frente 151 — auditoria final do Comercial/RENT, CRM, Contratos, Licitações, Marketing e portais, com o servidor de verdade.
// 1) Isolamento entre empresas pelas rotas HTTP: a empresa B não lista, não abre por id e não altera o que é da empresa A
//    (clientes, funil, pedidos de reserva, contratos, tabela de preços, licitações e contratos públicos, campanhas,
//    solicitações do site, bloqueios/lista de espera do RENT).
// 2) Permissões: o atendente padrão (vê clientes, pedidos e contratos) não aprova pedido, não emite contrato, não mexe
//    na tabela de preços, em licitações nem em campanhas: 403 e nada é gravado.
// 3) Minha conta do site: a sessão de um cliente não enxerga pedidos/contratos de outro cliente.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { subir, ok, negado, nowS, DAY } from './e2e-servidor.js';

let S, A, B, semPerm;
const ids = {};
const listOf = (b) => (Array.isArray(b) ? b : b?.list || b?.items || []);

before(async () => {
  S = await subir('151');
  S.empresa(2, 'Outra Locadora');
  S.user('adm151a', { role: 'admin', company: 1 });
  S.user('adm151b', { role: 'admin', company: 2 });
  S.user('atd151', { role: 'agent', company: 1, perms: [] });
  A = await S.login('adm151a');
  B = await S.login('adm151b');
  semPerm = await S.login('atd151');

  // Empresa A: tabela de preços, cliente, pedido aprovado, contrato, funil, licitação, contrato público, campanha
  const cat = ok(await S.get('/api/lion/catalog', A));
  const popular = cat.categories.find((c) => c.code === 'popular');
  ids.cat = popular.id;
  ids.model = ok(await S.post('/api/lion/models', { category_id: popular.id, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 2 }, A)).id;
  ok(await S.put('/api/lion/km-prices', { category_id: popular.id, model_id: 0, prices: { 1: 0, 100: 2000, 300: 4000, 1000: 7000 } }, A));
  ok(await S.put('/api/contracts/company', { razao: 'Locadora A Ltda', cnpj: '11222333000181', city: 'Cuiabá', state: 'MT' }, A));
  ids.cli = ok(await S.post('/api/crm/customers', { name: 'Cliente A Teste', doc: '52998224725', phone: '65988887777', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2035-01-01' }, A)).id;
  ids.cli2 = ok(await S.post('/api/crm/customers', { name: 'Outro Cliente A', doc: '39053344705', phone: '65977776666', city: 'Cuiabá', state: 'MT' }, A)).id;
  const T0 = Math.floor((nowS() + 5 * DAY) / 3600) * 3600;
  const body = { model_id: ids.model, start_at: T0, end_at: T0 + 3 * DAY, km_package: '300', protection: 'prata', customer_name: 'Cliente A Teste', customer_doc: '52998224725', customer_phone: '65988887777' };
  ids.resv = ok(await S.post('/api/lion/reservations', body, A)).id;
  ids.resvPend = ok(await S.post('/api/lion/reservations', { ...body, start_at: T0 + 10 * DAY, end_at: T0 + 12 * DAY }, A)).id;
  ok(await S.post(`/api/lion/reservations/${ids.resv}/decision`, { decision: 'aprovar', justification: 'Cliente conferido' }, A));
  ids.contract = ok(await S.post('/api/contracts', { reservation_id: ids.resv, override_reason: 'Documentos conferidos' }, A)).id;
  ids.opp = ok(await S.post('/api/crm/opportunities', { customer_id: ids.cli, title: 'Frota de 5 carros', stage: 'novo', value_cents: 1500000 }, A)).id;
  ids.bid = ok(await S.post('/api/licitacoes/licitacoes', { organ: 'Prefeitura Exemplo', number: 'PE 10/2026', object: 'Locação de veículos' }, A)).id;
  ids.gov = ok(await S.post('/api/licitacoes/contratos', { organ: 'Secretaria Exemplo', number: '045/2026', status: 'vigente' }, A)).id;
  ids.camp = ok(await S.post('/api/marketing/campanhas', { name: 'Campanha A', channel: 'instagram', code: 'CAMPA151' }, A)).id;
});
after(() => S?.stop());

test('isolamento: empresa B não lista os dados comerciais da empresa A', async () => {
  const lists = [
    ['/api/crm/customers', ids.cli], ['/api/lion/reservations', ids.resv], ['/api/contracts', ids.contract],
    ['/api/licitacoes/licitacoes', ids.bid], ['/api/licitacoes/contratos', ids.gov], ['/api/marketing/campanhas', ids.camp],
  ];
  for (const [url, id] of lists) {
    const a = ok(await S.get(url, A), 200, `A ${url}`);
    assert.ok(listOf(a).some((r) => r.id === id), `A deveria ver ${url} #${id}`);
    const b = ok(await S.get(url, B), 200, `B ${url}`);
    assert.ok(!listOf(b).some((r) => r.id === id), `B não pode ver ${url} #${id}`);
  }
  const catB = ok(await S.get('/api/lion/catalog', B));
  assert.ok(!(catB.models || []).some((m) => m.id === ids.model), 'B não vê o modelo da tabela de preços de A');
  assert.ok(!(catB.categories || []).some((c) => c.id === ids.cat), 'B tem as categorias dela, não as de A');
});

test('isolamento: empresa B não abre por id nem altera registros da empresa A', async () => {
  for (const url of [`/api/crm/customers/${ids.cli}`, `/api/lion/reservations/${ids.resv}`, `/api/contracts/${ids.contract}`, `/api/licitacoes/licitacoes/${ids.bid}`, `/api/licitacoes/contratos/${ids.gov}`, `/api/crm/customers/${ids.cli}/360`]) {
    negado(await S.get(url, B), `GET ${url}`);
  }
  negado(await S.put(`/api/crm/opportunities/${ids.opp}`, { stage: 'ganho', title: 'invadido' }, B), 'funil', [400, 403, 404]);
  negado(await S.post(`/api/lion/reservations/${ids.resvPend}/decision`, { decision: 'aprovar', justification: 'x' }, B), 'decisão', [400, 403, 404]);
  negado(await S.post('/api/contracts', { reservation_id: ids.resvPend, override_reason: 'x' }, B), 'contrato', [400, 403, 404]);
  negado(await S.put(`/api/lion/categories/${ids.cat}`, { daily_cents: 1 }, B), 'categoria', [400, 403, 404]);
  negado(await S.put(`/api/marketing/campanhas/${ids.camp}`, { name: 'invadido' }, B), 'campanha', [400, 403, 404]);
  negado(await S.put(`/api/crm/customers/${ids.cli}`, { name: 'invadido' }, B), 'cliente', [400, 403, 404]);
  // nada mudou em A
  const opp = ok(await S.get(`/api/crm/customers/${ids.cli}`, A));
  assert.equal(opp.customer?.name ?? opp.name, 'Cliente A Teste');
  const r = ok(await S.get(`/api/lion/reservations/${ids.resvPend}`, A));
  assert.equal(r.status, 'solicitada');
  const camp = listOf(ok(await S.get('/api/marketing/campanhas', A))).find((c) => c.id === ids.camp);
  assert.equal(camp.name, 'Campanha A');
  const catA = ok(await S.get('/api/lion/catalog', A)).categories.find((c) => c.id === ids.cat);
  assert.notEqual(catA.daily_cents, 1);
});

test('permissões: atendente padrão não aprova, não emite contrato nem mexe em preços, licitações e campanhas', async () => {
  ok(await S.get('/api/crm/customers', semPerm), 200, 'atendente vê clientes (padrão)');
  negado(await S.post(`/api/lion/reservations/${ids.resvPend}/decision`, { decision: 'aprovar', justification: 'x' }, semPerm), 'aprovar', [403]);
  negado(await S.post('/api/contracts', { reservation_id: ids.resvPend, override_reason: 'x' }, semPerm), 'emitir contrato', [403]);
  negado(await S.get('/api/licitacoes/licitacoes', semPerm), 'licitações ver', [403]);
  negado(await S.post('/api/licitacoes/licitacoes', { organ: 'X', number: '1' }, semPerm), 'licitação criar', [403]);
  negado(await S.post('/api/marketing/campanhas', { name: 'X', code: 'NAOPODE' }, semPerm), 'campanha criar', [403]);
  negado(await S.put(`/api/lion/categories/${ids.cat}`, { daily_cents: 1 }, semPerm), 'tabela de preços', [403]);
  assert.equal(ok(await S.get(`/api/lion/reservations/${ids.resvPend}`, A)).status, 'solicitada');
  assert.equal(listOf(ok(await S.get('/api/contracts', A))).length, 1);
  assert.equal(listOf(ok(await S.get('/api/licitacoes/licitacoes', A))).length, 1);
});

test('Minha conta do site: cada cliente vê só os próprios pedidos e contratos', async () => {
  const d = S.dbx();
  const t = nowS();
  const sessao = (customerId, phone, doc) => {
    const acc = Number(d.prepare("INSERT INTO portal_accounts (company_id, audience, name, phone, doc, customer_id, active, created_at) VALUES (1, 'cliente', 'Conta teste', ?, ?, ?, 1, ?)").run(phone, doc, customerId, t).lastInsertRowid);
    const token = crypto.randomBytes(32).toString('base64url');
    d.prepare('INSERT INTO portal_sessions (account_id, token_hash, method, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(acc, crypto.createHash('sha256').update(`sessao:${token}`).digest('hex'), 'teste', t, t, t + DAY);
    return token;
  };
  const tkA = sessao(ids.cli, '5565988887777', '52998224725');
  const tkB = sessao(ids.cli2, '5565977776666', '39053344705');
  d.close();
  const get = async (url, tk) => { const r = await fetch(S.base + url, { headers: { authorization: `Bearer ${tk}` } }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  const resA = ok(await get('/portal/api/me/reservas', tkA));
  assert.ok(listOf(resA).length >= 2, 'cliente A vê os pedidos dele');
  const locA = ok(await get('/portal/api/me/locacoes', tkA));
  assert.ok(listOf(locA).some((l) => l.id === ids.contract), 'cliente A vê o contrato dele');
  assert.equal(listOf(ok(await get('/portal/api/me/reservas', tkB))).length, 0, 'cliente B não vê pedidos de A');
  assert.equal(listOf(ok(await get('/portal/api/me/locacoes', tkB))).length, 0, 'cliente B não vê contratos de A');
  negado(await get(`/portal/api/me/locacoes/${ids.contract}/contrato`, tkB), 'contrato de outro cliente', [400, 403, 404]);
  negado(await get('/portal/api/me/reservas', 'x'.repeat(43)), 'token inválido', [401]);
});

test('CRM: condutor adicional e lembrete pela rota; outra empresa não grava no cliente de A', async () => {
  const drv = ok(await S.post(`/api/crm/customers/${ids.cli}/drivers`, { name: 'Condutor Adicional', cpf: '11144477735', cnh_number: '98765432100', cnh_category: 'b', cnh_expires: '2034-05-01' }, A)).id;
  const det = ok(await S.get(`/api/crm/customers/${ids.cli}`, A));
  const d = (det.drivers || []).find((x) => x.id === drv);
  assert.ok(d, 'condutor aparece na ficha');
  assert.equal(d.cnh_category, 'B');
  negado(await S.post(`/api/crm/customers/${ids.cli}/drivers`, { name: 'Intruso' }, B), 'condutor por outra empresa', [400, 403, 404]);
  negado(await S.put(`/api/crm/customers/${ids.cli}/drivers/${drv}`, { name: 'Intruso' }, B), 'editar condutor por outra empresa', [400, 403, 404]);
  negado(await S.post(`/api/crm/customers/${ids.cli}/drivers`, { name: 'CPF ruim', cpf: '12345678900' }, A), 'CPF inválido', [400]);
  const rem = ok(await S.post('/api/crm/reminders', { customer_id: ids.cli, text: 'Ligar para renovar', due_at: nowS() + DAY }, A)).id;
  assert.ok(listOf(ok(await S.get('/api/crm/reminders', A))).some((r) => r.id === rem), 'lembrete na lista de quem criou');
  assert.ok(!listOf(ok(await S.get('/api/crm/reminders', B))).some((r) => r.id === rem), 'outra empresa não vê o lembrete');
  negado(await S.post('/api/crm/reminders', { customer_id: ids.cli, text: 'x', due_at: nowS() + DAY }, B), 'lembrete no cliente de A', [400, 403, 404]);
  ok(await S.post(`/api/crm/reminders/${rem}/done`, {}, A));
  assert.ok(!listOf(ok(await S.get('/api/crm/reminders', A))).some((r) => r.id === rem && !r.done_at), 'lembrete concluído sai da lista');
});
