// Frente 212 — ENSAIO DE USO SIMULTÂNEO: os defeitos achados em scripts/ensaio-carga.mjs, cada um com o teste que
// falhava antes da correção. Servidor de verdade, só HTTP com cookie, gateway de pagamento FALSO local.
//
// Sem "sleep": a corrida é montada com uma BARREIRA — um intermediário na frente do gateway falso segura a primeira
// chamada (a captura, a liberação, o cancelamento) até o teste mandar soltar. Com a primeira operação parada no meio
// (depois da conferência, antes da gravação), o segundo pedido é disparado e o teste espera a CONDIÇÃO: ou o servidor
// respondeu ao segundo pedido (corrigido: 409 "em andamento"), ou o segundo pedido também chegou ao gateway (defeito).
//  1) caução no cartão: liberar e capturar AO MESMO TEMPO → o gateway recebe UMA ordem só (antes: as duas);
//  2) cancelar cobrança Pix em dobro → UM cancelamento no gateway (antes: dois);
//  3) ficha de cliente, carro, reserva e OS: quem salva por último com a ficha velha recebe "alterada por outra
//     pessoa" e nada é gravado por cima (antes: apagava em silêncio); sem o cabeçalho (API antiga) grava como sempre;
//  4) a tela (public/app.js) guarda a versão lida e a devolve ao salvar.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { subir, ok, nowS, isoDay, DAY } from './e2e-servidor.js';
import { subirAsaasFalso } from './apoio-asaas-falso.js';
import { ate } from './apoio-espera.js';

let S, G, B, adm, chefe, ana;
const X = {};
const hoje = isoDay(nowS());
const banco = (f) => { const d = S.dbx(); try { return f(d); } finally { d.close(); } };

/** Intermediário com barreira: repassa tudo ao gateway falso; `segurar(method, re)` prende as chamadas que casam. */
async function subirBarreira(destino) {
  let regra = null; const presas = []; let passaram = 0;
  const server = http.createServer((req, res) => {
    const partes = [];
    req.on('data', (d) => partes.push(d));
    req.on('end', () => {
      const seguir = async () => {
        try {
          const r = await fetch(destino + req.url, { method: req.method, headers: { 'content-type': 'application/json', access_token: req.headers.access_token || '' }, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(partes) });
          res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(await r.text());
        } catch (err) { res.writeHead(502, { 'content-type': 'application/json' }); res.end(JSON.stringify({ errors: [{ description: String(err.message) }] })); }
      };
      if (regra && req.method === regra.method && regra.re.test(req.url)) presas.push(seguir); else { passaram++; seguir(); }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    segurar(method, re) { regra = { method, re }; },
    get presas() { return presas.length; },
    soltar() { regra = null; for (const f of presas.splice(0)) f(); },
    parar: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
  };
}

/**
 * Corrida com barreira: dispara `primeiro` (fica preso no gateway), depois `segundo`, e espera o segundo terminar OU
 * chegar ao gateway também. Devolve as duas respostas e quantas chamadas ficaram presas (1 = só a primeira).
 */
async function corrida(method, re, primeiro, segundo) {
  B.segurar(method, re);
  const p1 = primeiro();
  await ate(() => B.presas === 1, 'a primeira operação chegou ao gateway');
  let r2 = null;
  const p2 = segundo().then((r) => { r2 = r; return r; });
  await ate(() => r2 || B.presas >= 2, 'o segundo pedido foi respondido ou chegou ao gateway');
  const presas = B.presas;
  B.soltar();
  return { r1: await p1, r2: await p2, presas };
}

before(async () => {
  G = await subirAsaasFalso();
  B = await subirBarreira(G.base);
  process.env.ZAPDESK_TESTE_ASAAS_URL = B.base; // o servidor do teste fala com o gateway falso local, pela barreira
  S = await subir('212-simultaneo');
  delete process.env.ZAPDESK_TESTE_ASAAS_URL;
  S.user('chefe', { role: 'admin' });
  S.user('ana', { perms: ['frota.ver', 'manutencao.ver'] }); // só consulta carro e OS (atendente já nasce podendo editar cliente e reserva)
  adm = await S.login('admin', 'admin123');
  [chefe, ana] = [await S.login('chefe'), await S.login('ana')];
  ok(await S.put('/api/integracoes/gateway_pagamento/credenciais/api_key', { value: G.G.chave }, adm), 200, 'chave');
  X.token = ok(await S.post('/api/pagamentos/config/token-webhook', {}, adm), 200, 'token').token;
  // preços, empresa, carro e cliente
  const cat = ok(await S.get('/api/lion/catalog', adm));
  const popular = cat.categories.find((c) => c.code === 'popular');
  X.model = ok(await S.post('/api/lion/models', { category_id: popular.id, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 2 }, adm)).id;
  ok(await S.put('/api/lion/km-prices', { category_id: popular.id, model_id: 0, prices: { 1: 0, 100: 2000, 300: 4000, 1000: 7000 } }, adm));
  ok(await S.put('/api/contracts/company', { razao: 'Locadora Exemplo Ltda', cnpj: '11222333000181', city: 'Cuiabá', state: 'MT' }, adm));
  X.carroCorpo = { plate: 'QBE1A23', brand: 'Fiat', model: 'Mobi', km: 10000, category: 'Popular', year: 2025 };
  X.carro = ok(await S.post('/api/frota/veiculos', X.carroCorpo, adm));
  X.cliCorpo = { name: 'Maria Cliente PF', doc: '52998224725', phone: '65988887777', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2035-01-01' };
  X.cli = ok(await S.post('/api/crm/customers', X.cliCorpo, adm));
  const T0 = Math.floor((nowS() + 5 * DAY) / 3600) * 3600;
  X.resvCorpo = { model_id: X.model, start_at: T0, end_at: T0 + 3 * DAY, km_package: '300', protection: 'prata', customer_name: 'Maria Cliente PF', customer_doc: '52998224725', customer_phone: '65988887777' };
});
after(async () => { await S?.stop(); await B?.parar(); await G?.parar(); });

test('212: caução no cartão — liberar e capturar ao mesmo tempo: o gateway recebe UMA ordem só', async () => {
  const r = ok(await S.post('/api/lion/reservations', X.resvCorpo, adm));
  ok(await S.post(`/api/lion/reservations/${r.id}/decision`, { decision: 'aprovar', justification: 'Cliente conferido' }, adm));
  ok(await S.post('/api/contracts', { reservation_id: r.id, override_reason: 'Documentos conferidos no balcão' }, adm));
  const uso = ok(await S.post(`/api/frota/veiculos/${X.carro.id}/saida`, { kind: 'locacao', reservation_id: r.id, km_out: 10000, start_date: hoje }, adm));
  ok(await S.post(`/api/frota/caucao/saida/${uso.id}/cartao`, { valor: '1.000,00' }, adm), 200, 'caução no cartão');
  const dep = banco((d) => d.prepare('SELECT id, provider_ref FROM fleet_deposits WHERE use_id = ? ORDER BY id DESC').get(uso.id));
  assert.equal((await G.entregar(S.base, 1, X.token, G.autorizar(dep.provider_ref))).status, 200, 'cliente autorizou no cartão');
  assert.equal(banco((d) => d.prepare('SELECT status FROM fleet_deposits WHERE id = ?').pluck().get(dep.id)), 'autorizada');

  const remocao = new RegExp(`/payments/${dep.provider_ref}$`);
  const { r1, r2, presas } = await corrida('DELETE', remocao,
    () => S.post(`/api/frota/caucao/${dep.id}/liberar`, { motivo: 'Carro devolvido sem pendência' }, adm),
    () => S.post(`/api/frota/caucao/${dep.id}/capturar`, { valor: '100,00', motivo_tipo: 'km', motivo: 'Parte do km excedente da locação' }, chefe));
  assert.equal(presas, 1, 'só a liberação chegou ao gateway');
  assert.equal(r2.status, 409, JSON.stringify(r2.body));
  assert.equal(r2.body.code, 'EM_ANDAMENTO');
  assert.match(r2.body.error, /em andamento/i);
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.equal(G.chamadasDe('DELETE', remocao).length, 1, 'uma liberação no gateway');
  assert.equal(G.chamadasDe('POST', /captureAuthorizedPayment/).length, 0, 'nenhuma captura foi pedida: a caução estava sendo liberada');
  assert.equal(banco((d) => d.prepare('SELECT status FROM fleet_deposits WHERE id = ?').pluck().get(dep.id)), 'liberada');
  // a trava é solta no fim: o pedido seguinte é conferido normalmente (a caução já foi liberada → recusa de situação, não "em andamento")
  const depois = await S.post(`/api/frota/caucao/${dep.id}/capturar`, { valor: '100,00', motivo_tipo: 'km', motivo: 'Parte do km excedente da locação' }, chefe);
  assert.equal(depois.status, 409);
  assert.equal(depois.body.code, 'SITUACAO', JSON.stringify(depois.body));
});

test('212: cancelar a cobrança Pix em dobro — UM cancelamento no gateway', async () => {
  const ent = banco((d) => d.prepare('SELECT id FROM legal_entities WHERE company_id = 1 ORDER BY id LIMIT 1').pluck().get());
  const rasc = ok(await S.post('/api/faturamento/rascunhos', { customer_doc: '52998224725', customer_name: 'Maria Cliente PF', entity_id: ent, issue_date: hoje, due_date: hoje, items: [{ description: 'Locação de veículo (fictício)', unit: '300,00', category: 'locacao' }] }, adm), 200, 'rascunho');
  const fat = ok(await S.post(`/api/faturamento/rascunhos/${rasc.id}/emitir`, {}, adm), 200, 'emitir');
  const c = ok(await S.post(`/api/pagamentos/faturas/${fat.id}/cobrancas`, { tipo: 'pix' }, adm), 200, 'gerar Pix').list[0];
  const remocao = new RegExp(`/payments/${c.provider_ref}$`);
  const cancelar = (quem) => () => S.post(`/api/pagamentos/cobrancas/${c.id}/cancelar`, { motivo: 'Cliente vai pagar por transferência' }, quem);
  const { r1, r2, presas } = await corrida('DELETE', remocao, cancelar(adm), cancelar(chefe));
  assert.equal(presas, 1, 'só um cancelamento chegou ao gateway');
  assert.equal(r2.status, 409, JSON.stringify(r2.body));
  assert.equal(r2.body.code, 'EM_ANDAMENTO');
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.equal(G.chamadasDe('DELETE', remocao).length, 1);
  assert.equal(banco((d) => d.prepare('SELECT status FROM gateway_charges WHERE id = ?').pluck().get(c.id)), 'cancelada');
  assert.equal(banco((d) => d.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'pagamentos.cobranca_cancelada' AND entity_id = ?").pluck().get(String(c.id))), 1, 'um registro só na auditoria');
});

// ---------------------------------------------------------------------------------------------- fichas (versão)
const pedir = async (method, url, cookie, body, versao) => {
  const res = await fetch(S.base + url, { method, headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36', cookie, ...(versao ? { 'X-Versao-Lida': versao } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, versao: res.headers.get('x-versao'), body: await res.json().catch(() => ({})) };
};

/** Duas pessoas abrem a mesma ficha; A salva; B salva com a ficha velha → aviso, nada gravado; sem cabeçalho grava. */
async function fichaDisputada({ url, tabela, id, corpoA, corpoB, coluna, valorA, valorB, consulta = null }) {
  const a = await pedir('GET', url, adm), b = await pedir('GET', url, chefe);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.ok(a.versao && a.versao === b.versao, `quem abre a ficha recebe a versão (${a.versao} / ${b.versao})`);
  const sA = await pedir('PUT', url, adm, corpoA, a.versao);
  assert.equal(sA.status, 200, JSON.stringify(sA.body));
  assert.ok(sA.versao && sA.versao !== a.versao, 'quem grava recebe a versão nova');
  const ler = () => banco((d) => d.prepare(`SELECT ${coluna} FROM ${tabela} WHERE id = ?`).pluck().get(id));
  assert.equal(String(ler()), String(valorA));
  // A continua na ficha e salva de novo com a versão que recebeu: passa
  assert.equal((await pedir('PUT', url, adm, corpoA, sA.versao)).status, 200, 'a mesma pessoa salva duas vezes seguidas');
  // B, com a ficha aberta ANTES da gravação de A
  const sB = await pedir('PUT', url, chefe, corpoB, b.versao);
  assert.equal(sB.status, 409, `${url}: ${JSON.stringify(sB.body)}`);
  assert.equal(sB.body.code, 'ALTERADO_POR_OUTRA_PESSOA');
  assert.match(sB.body.error, /alterada por outra pessoa/);
  assert.match(sB.body.error, /Nada foi gravado/);
  assert.match(sB.body.error, /Administrador|admin/i, 'diz quem mexeu por último');
  assert.equal(String(ler()), String(valorA), 'o que A gravou continua lá');
  // quem só consulta e manda uma versão velha é recusado pela permissão, sem saber quem alterou
  if (consulta) {
    const semPerm = await pedir('PUT', url, consulta, corpoB, b.versao);
    assert.equal(semPerm.status, 403, JSON.stringify(semPerm.body));
    assert.doesNotMatch(JSON.stringify(semPerm.body), /alterada por outra pessoa/);
  }
  // sem o cabeçalho (API, MCP, tela antiga): grava como sempre
  const sC = await pedir('PUT', url, chefe, corpoB);
  assert.equal(sC.status, 200, JSON.stringify(sC.body));
  assert.equal(String(ler()), String(valorB));
}

test('212: ficha do CLIENTE alterada por outra pessoa — quem salva por último é avisado', async () => {
  await fichaDisputada({ url: `/api/crm/customers/${X.cli.id}`, tabela: 'customers', id: X.cli.id, coluna: 'cnh_expires',
    corpoA: { ...X.cliCorpo, cnh_expires: '2036-06-30' }, valorA: '2036-06-30', corpoB: { ...X.cliCorpo, email: 'maria@exemplo.invalid' }, valorB: '2035-01-01' });
  // sub-rota da ficha não leva versão; ficha inexistente segue 404
  assert.equal((await pedir('GET', `/api/crm/customers/${X.cli.id}/360`, adm)).versao, null);
  assert.equal((await pedir('PUT', '/api/crm/customers/999999', adm, X.cliCorpo, 'versao-qualquer')).status, 404);
});

test('212: ficha do CARRO alterada por outra pessoa', async () => {
  await fichaDisputada({ url: `/api/frota/veiculos/${X.carro.id}`, tabela: 'fleet_vehicles', id: X.carro.id, coluna: 'color',
    corpoA: { ...X.carroCorpo, color: 'Prata' }, valorA: 'Prata', corpoB: { ...X.carroCorpo, color: 'Branco' }, valorB: 'Branco', consulta: ana });
});

test('212: RESERVA alterada por outra pessoa', async () => {
  const r = ok(await S.post('/api/lion/reservations', { ...X.resvCorpo, start_at: X.resvCorpo.start_at + 30 * DAY, end_at: X.resvCorpo.end_at + 30 * DAY }, adm));
  const base = { ...X.resvCorpo, start_at: X.resvCorpo.start_at + 30 * DAY };
  await fichaDisputada({ url: `/api/lion/reservations/${r.id}`, tabela: 'reservation_requests', id: r.id, coluna: 'end_at',
    corpoA: { ...base, end_at: X.resvCorpo.end_at + 32 * DAY }, valorA: X.resvCorpo.end_at + 32 * DAY, corpoB: { ...base, end_at: X.resvCorpo.end_at + 31 * DAY }, valorB: X.resvCorpo.end_at + 31 * DAY });
  // decisão tomada por outra pessoa também muda a versão: quem estava com a proposta aberta é avisado
  const aberta = await pedir('GET', `/api/lion/reservations/${r.id}`, chefe);
  ok(await S.post(`/api/lion/reservations/${r.id}/decision`, { decision: 'aprovar', justification: 'Cliente conferido' }, adm));
  const tarde = await pedir('PUT', `/api/lion/reservations/${r.id}`, chefe, { ...base, end_at: X.resvCorpo.end_at + 33 * DAY }, aberta.versao);
  assert.equal(tarde.status, 409);
  assert.equal(tarde.body.code, 'ALTERADO_POR_OUTRA_PESSOA');
  assert.equal(banco((d) => d.prepare('SELECT status FROM reservation_requests WHERE id = ?').pluck().get(r.id)), 'aprovada', 'a aprovação não foi desfeita por uma proposta velha');
});

test('212: OS alterada por outra pessoa', async () => {
  const v = ok(await S.post('/api/frota/veiculos', { ...X.carroCorpo, plate: 'QBE2B34' }, adm));
  const os = ok(await S.post('/api/manutencao/os', { vehicle_id: v.id, kind: 'preventiva', km: '10000', problem: 'Revisão: troca do filtro', supplier_name: 'Oficina Exemplo Ltda', supplier_doc: '11444777000161' }, adm));
  await fichaDisputada({ url: `/api/manutencao/os/${os.id}`, tabela: 'fleet_work_orders', id: os.id, coluna: 'problem',
    corpoA: { problem: 'Revisão: troca do filtro e do óleo' }, valorA: 'Revisão: troca do filtro e do óleo', corpoB: { problem: 'Revisão: só o filtro' }, valorB: 'Revisão: só o filtro', consulta: ana });
});

test('212: a tela guarda a versão lida de cada ficha e a devolve ao salvar (public/app.js, função api)', async () => {
  const src = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const ini = src.indexOf('async function api(url, opts = {}) {'), fim = src.indexOf('\nconst esc =', ini);
  assert.ok(ini >= 0 && fim > ini, 'achei a função api');
  const pedidos = []; const respostas = [];
  const fetchFalso = async (url, o) => { pedidos.push({ url, method: o.method || 'GET', headers: o.headers }); const r = respostas.shift(); return { status: r.status, ok: r.status < 400, headers: { get: (h) => r.headers?.[h] ?? null }, json: async () => r.body || {} }; };
  const api = new Function('fetch', 'showLogin', 'dsAlert', 'FormData', `${src.slice(ini, fim)}\nreturn api;`)(fetchFalso, () => {}, () => {}, class {});
  const u = '/api/crm/customers/7';
  respostas.push({ status: 200, headers: { 'X-Versao': 'v1' } }); await api(u); // abriu a ficha
  respostas.push({ status: 200, headers: { 'X-Versao': 'v2' } }); await api(u, { method: 'PUT', body: { name: 'A' } });
  assert.equal(pedidos[1].headers['X-Versao-Lida'], 'v1', 'salvar manda a versão lida');
  assert.equal(pedidos[1].headers['Content-Type'], 'application/json');
  respostas.push({ status: 409, body: { code: 'ALTERADO_POR_OUTRA_PESSOA', error: 'Atenção: a ficha deste cliente foi alterada por outra pessoa' } });
  await assert.rejects(api(u, { method: 'PUT', body: { name: 'B' } }), /alterada por outra pessoa/);
  assert.equal(pedidos[2].headers['X-Versao-Lida'], 'v2', 'a versão acompanha a última gravação');
  respostas.push({ status: 200, headers: { 'X-Versao': 'v9' } }); await api(u, { method: 'PUT', body: { name: 'B' } });
  assert.equal(pedidos[3].headers['X-Versao-Lida'], undefined, 'depois do aviso, salvar de novo é de caso pensado: grava');
  respostas.push({ status: 200 }); await api('/api/manutencao/os/3', { method: 'PUT', body: { expected_return: null }, versao: false });
  assert.equal(pedidos[4].headers['X-Versao-Lida'], undefined);
  respostas.push({ status: 200 }); await api(`${u}?x=1`, { method: 'POST', body: {} });
  assert.equal(pedidos[5].headers['X-Versao-Lida'], undefined, 'só o PUT da ficha leva a versão');
});

test('212: a versão lida não se perde quando outra tela troca a função api por uma que a embrulha (filtro regional)', async () => {
  const src = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const ini = src.indexOf('async function api(url, opts = {}) {'), fim = src.indexOf('\nconst esc =', ini);
  const fetchFalso = async () => ({ status: 200, ok: true, headers: { get: (h) => (h === 'X-Versao' ? 'v1' : null) }, json: async () => ({}) });
  // como a frente 183 faz com window.api: a função original continua sendo chamada, mas o nome "api" passa a ser outra função
  const original = new Function('fetch', 'showLogin', 'dsAlert', 'FormData', `${src.slice(ini, fim)}\nconst original = api; api = function embrulho() {}; return original;`)(fetchFalso, () => {}, () => {}, class {});
  await original('/api/crm/customers/7'); // antes: "Cannot read properties of undefined (reading 'set')" e a ficha não abria
});

