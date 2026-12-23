// Frente 215 — P-212d:
//  1) "Atualizar" da caução no cartão entra na MESMA trava "uma operação por vez" da captura e da liberação
//     (src/core/exclusivo.js): dois cliques em Atualizar → uma consulta ao gateway e o segundo recebe 409 "em andamento";
//     Atualizar em andamento + capturar → a captura é recusada (antes: as duas ordens seguiam, e o Atualizar gravava a
//     situação a partir de uma leitura velha);
//  2) GET /api/financeiro/lancamentos.csv (CSV completo da frente 212) fica registrado na auditoria, com a mesma ação e
//     os mesmos campos da rota irmã /lancamentos-exportar (frente 214).
// Servidor de verdade, só HTTP com cookie, gateway de pagamento FALSO local (127.0.0.1) atrás de uma barreira — o mesmo
// arranjo de test/212-simultaneo.test.js. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { subir, ok, nowS, isoDay, DAY } from './e2e-servidor.js';
import { subirAsaasFalso } from './apoio-asaas-falso.js';
import { ate } from './apoio-espera.js';

let S, G, B, adm, chefe, semFin;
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
  S = await subir('215-b');
  delete process.env.ZAPDESK_TESTE_ASAAS_URL;
  S.user('chefe', { role: 'admin' });
  S.user('semfin', { perms: ['crm.ver'] });
  adm = await S.login('admin', 'admin123');
  [chefe, semFin] = [await S.login('chefe'), await S.login('semfin')];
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

test('215: caução no cartão — "Atualizar" em dobro e "Atualizar" junto com "capturar": uma operação por vez', async () => {
  const r = ok(await S.post('/api/lion/reservations', X.resvCorpo, adm));
  ok(await S.post(`/api/lion/reservations/${r.id}/decision`, { decision: 'aprovar', justification: 'Cliente conferido' }, adm));
  ok(await S.post('/api/contracts', { reservation_id: r.id, override_reason: 'Documentos conferidos no balcão' }, adm));
  const uso = ok(await S.post(`/api/frota/veiculos/${X.carro.id}/saida`, { kind: 'locacao', reservation_id: r.id, km_out: 10000, start_date: hoje }, adm));
  ok(await S.post(`/api/frota/caucao/saida/${uso.id}/cartao`, { valor: '1.000,00' }, adm), 200, 'caução no cartão');
  const dep = banco((d) => d.prepare('SELECT id, provider_ref FROM fleet_deposits WHERE use_id = ? ORDER BY id DESC').get(uso.id));
  const situacao = () => banco((d) => d.prepare('SELECT status FROM fleet_deposits WHERE id = ?').pluck().get(dep.id));
  const consulta = new RegExp(`/payments/${dep.provider_ref}$`);
  const consultas = () => G.chamadasDe('GET', consulta).length;

  // 1) dois cliques em "Atualizar" (duas pessoas): UMA consulta ao gateway; o segundo pedido é recusado na hora
  const antes = consultas();
  const a = await corrida('GET', consulta,
    () => S.post(`/api/frota/caucao/${dep.id}/atualizar`, {}, adm),
    () => S.post(`/api/frota/caucao/${dep.id}/atualizar`, {}, chefe));
  assert.equal(a.presas, 1, 'só a primeira consulta chegou ao gateway');
  assert.equal(a.r2.status, 409, JSON.stringify(a.r2.body));
  assert.equal(a.r2.body.code, 'EM_ANDAMENTO');
  assert.match(a.r2.body.error, /em andamento/i);
  assert.equal(a.r1.status, 200, JSON.stringify(a.r1.body));
  assert.equal(consultas(), antes + 1, 'uma consulta no gateway');

  // 2) o cliente autoriza; "Atualizar" parado no gateway + "capturar" de outra pessoa: a captura NÃO vai ao gateway
  assert.equal((await G.entregar(S.base, 1, X.token, G.autorizar(dep.provider_ref))).status, 200, 'cliente autorizou no cartão');
  assert.equal(situacao(), 'autorizada');
  const b = await corrida('GET', consulta,
    () => S.post(`/api/frota/caucao/${dep.id}/atualizar`, {}, adm),
    () => S.post(`/api/frota/caucao/${dep.id}/capturar`, { valor: '100,00', motivo_tipo: 'km', motivo: 'Parte do km excedente da locação' }, chefe));
  assert.equal(b.r2.status, 409, JSON.stringify(b.r2.body));
  assert.equal(b.r2.body.code, 'EM_ANDAMENTO');
  assert.equal(b.r1.status, 200, JSON.stringify(b.r1.body));
  assert.equal(G.chamadasDe('POST', /captureAuthorizedPayment/).length, 0, 'nenhuma captura foi pedida enquanto a caução estava sendo atualizada');
  assert.equal(situacao(), 'autorizada');

  // 3) a trava é solta no fim (também quando dá erro): o pedido seguinte anda normalmente
  const depois = await S.post(`/api/frota/caucao/${dep.id}/atualizar`, {}, chefe);
  assert.equal(depois.status, 200, JSON.stringify(depois.body));
  assert.equal(depois.body.consulta.resultado, 'caucao_ja_registrada', 'a caução já estava autorizada: nada muda');
  const cap = await S.post(`/api/frota/caucao/${dep.id}/capturar`, { valor: '100,00', motivo_tipo: 'km', motivo: 'Parte do km excedente da locação' }, chefe);
  assert.equal(cap.status, 200, JSON.stringify(cap.body));
  assert.equal(G.chamadasDe('POST', /captureAuthorizedPayment/).length, 1, 'agora sim, uma captura');
});

test('215: o CSV completo do Financeiro (/lancamentos.csv) fica registrado na auditoria', async () => {
  const t = nowS();
  banco((d) => {
    const ins = d.prepare("INSERT INTO fin_entries (company_id, audience, name, doc, description, amount_cents, due_date, status, visible, source, created_at, updated_at) VALUES (1, 'fornecedor', ?, '11222333000181', 'Peça fictícia 215', 10000, '2031-01-10', 'aberto', 1, 'manual', ?, ?)");
    for (let i = 0; i < 3; i++) ins.run(`Fornecedor Fictício 215 ${i}`, t, t);
  });
  const registros = () => banco((d) => d.prepare("SELECT * FROM audit_log WHERE action = 'financeiro.lancamentos_exportados' ORDER BY id").all());
  const baixar = async (url, cookie) => { const r = await fetch(S.base + url, { headers: { cookie, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36' } }); return { status: r.status, texto: await r.text() }; };
  const antes = registros().length;
  const csv = await baixar('/api/financeiro/lancamentos.csv?status=aberto&audience=fornecedor&q=215', adm);
  assert.equal(csv.status, 200);
  assert.equal(csv.texto.trim().split('\r\n').length, 4, 'cabeçalho + 3 lançamentos');
  const regs = registros();
  assert.equal(regs.length, antes + 1, 'uma linha na auditoria por exportação');
  const reg = regs.at(-1);
  const admId = banco((d) => d.prepare("SELECT id FROM users WHERE username = 'admin'").pluck().get());
  assert.equal(reg.company_id, 1);
  assert.equal(String(reg.actor_id), String(admId), 'quem exportou');
  assert.deepEqual(JSON.parse(reg.detail), { formato: 'csv', linhas: 3, situacao: 'aberto', tipo: 'fornecedor', com_busca: true });
  // quem não pode ver o Financeiro não exporta — e nada é registrado
  assert.equal((await baixar('/api/financeiro/lancamentos.csv', semFin)).status, 403);
  assert.equal((await baixar('/api/financeiro/lancamentos.csv', '')).status, 401);
  assert.equal(registros().length, antes + 1);
  // a ação tem nome em português na tela da Auditoria
  const { ACOES_214 } = await import('../src/core/auditoria-rotulos-214.js');
  assert.equal(ACOES_214['financeiro.lancamentos_exportados'], 'Lista de lançamentos exportada');
});
