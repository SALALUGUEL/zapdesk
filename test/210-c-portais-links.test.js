// Frente 210 — AUDITORIA DEFENSIVA DE ACESSO, parte C: PORTAL DO CLIENTE, PORTAL DO FORNECEDOR e LINKS PÚBLICOS.
//   1) link de aceite do contrato: só o token inteiro abre; token alterado, encurtado, número do contrato ou id em
//      sequência = "link inválido"; link vencido = recusado; link novo invalida o anterior; 5 documentos errados
//      bloqueiam o aceite (limite de tentativas), mesmo com o documento certo depois;
//   2) link público da fatura: o mesmo (token alterado, vencido, revogado, de outra fatura);
//   3) portal (cliente e fornecedor): a sessão de uma conta varre TODAS as rotas /portal/api/me contra os registros de
//      outra conta — nada aparece e nada muda; sessão vencida, alterada ou de conta bloqueada é recusada;
//   4) acompanhamento por protocolo + chave: protocolo é sequencial, a chave não; chave errada = recusa igual à de
//      protocolo inexistente, e as tentativas têm limite (429);
//   5) webhook do gateway de pagamento: sem o token da empresa = 401; empresa/gateway inexistente = 404; o token de
//      uma empresa não vale para outra.
// Servidor de verdade, sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { subir, locacaoFechada, ok, DAY, nowS } from './e2e-servidor.js';
import { pastaTemp, limpar, pedir, semear, UA } from './210-apoio.js';

const TMP = pastaTemp('c');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const VID = 660066; const V = 'OUTRACONTA210';
let S, adm, rotas = [];
const X = {};
const troca = (t) => t.slice(0, -1) + (t.at(-1) === 'A' ? 'B' : 'A');

before(async () => {
  process.env.TMPDIR = TMP;
  const arq = path.join(TMP, 'rotas.json');
  process.env.ZAPDESK_ROTAS_ARQUIVO = arq;
  S = await subir('210c', { script: 'test/210-servidor-sem-rede.js' });
  delete process.env.ZAPDESK_ROTAS_ARQUIVO;
  rotas = JSON.parse(fs.readFileSync(arq, 'utf8'));
  S.user('adm210c', { role: 'admin' });
  adm = await S.login('adm210c');
  X.L = await locacaoFechada(S, { admin: adm, quem: adm, plate: 'PCL1C10', doc: '52998224725', nome: 'Cliente Portal 210' });
});
after(() => { S?.stop(); limpar(TMP); });

/** Contrato EMITIDO novo (reserva aprovada do mesmo cliente) com link de aceite. */
async function contratoComLink(dias) {
  const cat = ok(await S.get('/api/lion/catalog', adm));
  const model = cat.models.find((m) => m.model === 'Mobi' && m.daily_cents === 15000) || cat.models[0];
  const T0 = Math.floor((nowS() + dias * DAY) / 3600) * 3600;
  const r = ok(await S.post('/api/lion/reservations', { model_id: model.id, start_at: T0, end_at: T0 + 2 * DAY, km_package: '300', protection: 'prata', customer_name: 'Cliente Portal 210', customer_doc: '52998224725', customer_phone: '65988887777' }, adm));
  ok(await S.post(`/api/lion/reservations/${r.id}/decision`, { decision: 'aprovar', justification: 'Cliente conferido' }, adm));
  const k = ok(await S.post('/api/contracts', { reservation_id: r.id, override_reason: 'Documentos conferidos no balcão' }, adm));
  const link = ok(await S.post(`/api/contracts/${k.id}/link`, {}, adm));
  return { id: k.id, number: k.number, token: link.url.split('/contrato/')[1] };
}
const pagina = (u) => pedir(S.base, 'GET', u);
const aceitar = (token, doc) => S.post(`/api/public/contracts/${token}/accept`, { doc, agree: true });

test('1) link do contrato: só o token inteiro abre; alterado, encurtado, sequencial, vencido ou substituído é recusado; limite de tentativas', async () => {
  const k1 = await contratoComLink(20); const k2 = await contratoComLink(40);
  assert.ok(k1.token.length >= 40, 'token com pelo menos 240 bits');
  assert.notEqual(k1.token, k2.token);
  const okp = await pagina(`/contrato/${k1.token}`);
  assert.equal(okp.status, 200); assert.ok(okp.text.includes(k1.number), 'o link certo mostra o contrato');
  assert.match(okp.headers.get('content-security-policy') || '', /default-src 'none'|script-src/);
  for (const t of [troca(k1.token), k1.token.slice(0, -1), `${k1.token}A`, k1.token.toLowerCase(), String(k1.id), '1', '2', k1.number, encodeURIComponent(k1.number), 'A'.repeat(43), sha(k1.token)]) {
    const r = await pagina(`/contrato/${t}`);
    assert.equal(r.status, 404, `token "${t.slice(0, 12)}…" deveria ser link inválido (veio ${r.status})`);
    assert.ok(!r.text.includes(k1.number) && !r.text.includes('Cliente Portal'), 'link inválido não mostra dado do contrato');
    const a = await aceitar(t, '52998224725');
    assert.ok(a.status >= 400 && a.status < 500, `aceite com token inválido recusado (veio ${a.status})`);
  }
  // o token de um contrato não aceita outro: o aceite só conhece o token
  const d = S.dbx();
  try { assert.equal(d.prepare('SELECT status FROM contracts WHERE id = ?').pluck().get(k1.id), 'emitido'); } finally { d.close(); }
  // limite: 5 documentos errados bloqueiam; o certo depois também não passa
  for (let i = 0; i < 5; i++) assert.equal((await aceitar(k1.token, '11144477735')).status, 400);
  const depois = await aceitar(k1.token, '52998224725');
  assert.equal(depois.status, 400, 'link bloqueado depois de 5 tentativas erradas');
  const d2 = S.dbx();
  try { assert.equal(d2.prepare('SELECT status FROM contracts WHERE id = ?').pluck().get(k1.id), 'emitido', 'contrato não foi aceito depois do bloqueio'); } finally { d2.close(); }
  // link novo invalida o anterior
  const novo = ok(await S.post(`/api/contracts/${k2.id}/link`, {}, adm)).url.split('/contrato/')[1];
  assert.equal((await pagina(`/contrato/${k2.token}`)).status, 404, 'o link antigo deixa de valer quando sai um novo');
  assert.equal((await pagina(`/contrato/${novo}`)).status, 200);
  // vencido
  const d3 = S.dbx();
  try { d3.prepare('UPDATE contracts SET link_expires_at = ? WHERE id = ?').run(nowS() - 60, k2.id); } finally { d3.close(); }
  const venc = await pagina(`/contrato/${novo}`);
  assert.equal(venc.status, 410, 'link vencido');
  assert.ok((await aceitar(novo, '52998224725')).status >= 400, 'aceite com link vencido recusado');
  const d4 = S.dbx();
  try { assert.equal(d4.prepare('SELECT status FROM contracts WHERE id = ?').pluck().get(k2.id), 'emitido'); } finally { d4.close(); }
});

test('2) link público da fatura: token alterado, vencido ou revogado é recusado; não há acesso por número ou id', async () => {
  const f = ok(await S.post('/api/faturamento/faturas', { customer_doc: '529.982.247-25', customer_name: 'Cliente Portal 210', due_date: '2099-12-31', items: [{ description: 'Diária FATURA210', qty: 1, unit: '100,00' }] }, adm));
  const tk = crypto.randomBytes(32).toString('base64url');
  const d = S.dbx();
  let linkId;
  try { linkId = Number(d.prepare('INSERT INTO invoice_links (company_id, invoice_id, token_hash, expires_at, created_by, created_at) VALUES (1, ?, ?, ?, 1, ?)').run(f.id, sha(`fatura-link:${tk}`), nowS() + DAY, nowS()).lastInsertRowid); } finally { d.close(); }
  const certa = await pagina(`/api/faturamento/publica/${tk}`);
  assert.equal(certa.status, 200, `${JSON.stringify(f).slice(0, 300)} ${certa.text.slice(0, 300)}`); assert.ok(certa.text.includes('FATURA210'), 'o link certo mostra a fatura');
  for (const t of [troca(tk), tk.slice(0, -2), String(f.id), String(linkId), '1', String(f.number), sha(tk).slice(0, 43), sha(`fatura-link:${tk}`)]) {
    const r = await pagina(`/api/faturamento/publica/${t}`);
    assert.equal(r.status, 404, `token "${t.slice(0, 10)}…" (veio ${r.status})`);
    assert.ok(!r.text.includes('FATURA210') && !r.text.includes('Cliente Portal'));
  }
  ok(await S.post(`/api/faturamento/faturas/${f.id}/links/revogar`, {}, adm));
  assert.equal((await pagina(`/api/faturamento/publica/${tk}`)).status, 404, 'link revogado');
  const tk2 = crypto.randomBytes(32).toString('base64url');
  const d2 = S.dbx();
  try { d2.prepare('INSERT INTO invoice_links (company_id, invoice_id, token_hash, expires_at, created_by, created_at) VALUES (1, ?, ?, ?, 1, ?)').run(f.id, sha(`fatura-link:${tk2}`), nowS() - 60, nowS() - DAY); } finally { d2.close(); }
  const venc = await pagina(`/api/faturamento/publica/${tk2}`);
  assert.equal(venc.status, 404, 'link vencido'); assert.ok(!venc.text.includes('FATURA210'));
});

/** Conta do portal + sessão, direto no banco (como accounts.openSession). Devolve o token. */
function contaPortal(d, { id = null, audience, doc, customer = null, supplier = null, name, dias = 30, active = 1 }) {
  const t = nowS();
  const acc = Number(d.prepare(`INSERT INTO portal_accounts (${id ? 'id, ' : ''}company_id, audience, name, phone, doc, customer_id, supplier_id, active, created_at) VALUES (${id ? '?, ' : ''}1, ?, ?, '65999990210', ?, ?, ?, ?, ?)`)
    .run(...(id ? [id] : []), audience, name, doc, customer, supplier, active, t).lastInsertRowid);
  const token = crypto.randomBytes(32).toString('base64url');
  d.prepare("INSERT INTO portal_sessions (account_id, token_hash, method, created_at, last_seen_at, expires_at) VALUES (?, ?, 'codigo', ?, ?, ?)").run(acc, sha(`sessao:${token}`), t, t, t + dias * DAY);
  return { acc, token };
}
const portal = (method, url, token, body) => pedir(S.base, method, url, { body, headers: token ? { authorization: `Bearer ${token}` } : {} });

test('3) portal: a conta de um cliente/fornecedor não vê nem altera nada de outra conta; sessão vencida, alterada ou bloqueada é recusada', async () => {
  const d = S.dbx();
  const t = nowS();
  let cli; let forn; let vit; let vitF; let tabs = [];
  const docV = '39053344705'; const cnpjV = '11444777000161';
  try {
    // vítima: um "universo" marcado, todo com o mesmo número, ligado à conta/cliente/fornecedor da vítima
    const fixos = (tb) => ({ company_id: 1, id: VID, doc: docV, customer_doc: docV, cpf: docV, cnpj: cnpjV, driver_doc: docV, ...(tb === 'portal_requests' ? { protocol: 'SOL-660066', audience: 'cliente', status: 'aberta', type: 'duvida', data: '{}', access_key_hash: sha('chave-da-vitima-210') } : {}),
      ...(tb === 'customers' ? { anonymized_at: null } : {}), ...(tb === 'suppliers' ? { status: 'aprovado' } : {}), ...(tb === 'portal_accounts' ? { audience: 'cliente', active: 1 } : {}) });
    for (const tb of d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all()) {
      if (['users', 'companies', 'sessions', 'user_companies', 'company_settings', 'settings', 'user_2fa', 'user_2fa_recovery', 'user_2fa_wa_codes', 'email_accounts', 'portal_sessions', 'portal_login_codes'].includes(tb)) continue;
      const cols = d.prepare(`PRAGMA table_info("${tb}")`).all().map((c) => c.name);
      if (!cols.includes('company_id') || !cols.includes('id')) continue;
      if (semear(d, tb, fixos(tb), V, VID) === VID) tabs.push(tb);
    }
    assert.ok(tabs.includes('portal_accounts') && tabs.includes('portal_requests') && tabs.includes('customers') && tabs.length > 300, `universo da vítima: ${tabs.length} tabelas ${['portal_accounts', 'portal_requests', 'customers'].filter((x) => !tabs.includes(x))}`);
    d.prepare('INSERT INTO portal_events (request_id, kind, author, text, internal, at) VALUES (?, ?, ?, ?, 0, ?)').run(VID, 'mensagem', 'cliente', `${V} mensagem do cliente`, t);
    const tkV = crypto.randomBytes(32).toString('base64url');
    d.prepare("INSERT INTO portal_sessions (account_id, token_hash, method, created_at, last_seen_at, expires_at) VALUES (?, ?, 'codigo', ?, ?, ?)").run(VID, sha(`sessao:${tkV}`), t, t, t + DAY);
    vit = { token: tkV };
    // atacantes: cliente com todos os perfis (frota e proprietário) e fornecedor aprovado
    const cA = Number(d.prepare("INSERT INTO customers (company_id, name, doc, phone, created_at, updated_at) VALUES (1, 'Atacante Portal', '11144477735', '65999990211', ?, ?)").run(t, t).lastInsertRowid);
    for (const kind of ['frota', 'proprietario']) d.prepare('INSERT INTO portal_profiles (company_id, kind, customer_id, active, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?)').run(kind, cA, t, t);
    const sA = Number(d.prepare("INSERT INTO suppliers (company_id, name, cnpj, status, created_at, updated_at) VALUES (1, 'Fornecedor Atacante', '11222333000181', 'aprovado', ?, ?)").run(t, t).lastInsertRowid);
    cli = contaPortal(d, { audience: 'cliente', doc: '11144477735', customer: cA, name: 'Atacante Portal' });
    forn = contaPortal(d, { audience: 'fornecedor', doc: '11222333000181', supplier: sA, name: 'Fornecedor Atacante' });
    vitF = contaPortal(d, { audience: 'cliente', doc: '45723174000110', name: 'Sessão vencida', dias: -1 });
    X.bloq = contaPortal(d, { audience: 'cliente', doc: '26014632000108', name: 'Conta bloqueada', active: 0 });
  } finally { d.close(); }
  const assina = () => { const x = S.dbx(); try { return sha(JSON.stringify(tabs.map((tb) => x.prepare(`SELECT * FROM "${tb}" WHERE id = ?`).all(VID)))); } finally { x.close(); } };
  // controle: a própria vítima vê o que é dela (a varredura abaixo procura a marca certa)
  const euV = await portal('GET', '/portal/api/me/requests/SOL-660066', vit.token);
  assert.equal(euV.status, 200, euV.text.slice(0, 200));
  assert.ok(euV.text.includes(V), 'a vítima vê a própria solicitação (com a marca que a varredura procura)');
  const antes = assina();
  const me = rotas.filter((r) => r.path.startsWith('/portal/api/'));
  assert.ok(me.length > 55, `rotas do portal: ${me.length}`);
  const corpo = { id: VID, account_id: VID, customer_id: VID, supplier_id: VID, driver_id: VID, vehicle_id: VID, request_id: VID, protocol: 'SOL-660066', p: 'SOL-660066', doc: '11144477735', cpf: '11144477735', cnpj: '11222333000181', text: 'x', name: 'x', title: 'x', nota: 5, score: 5,
    items: [{ description: 'x', qty: 1 }], active: true, plate: `${V}`.slice(0, 7), end_at: nowS() + 9 * DAY, password: 'Senha-Forte-210', current: 'x' };
  // (o corpo leva o documento do PRÓPRIO atacante: com o da vítima, a resposta só devolveria o que ele mesmo digitou)
  const vazou = [];
  for (const [quem, tk] of [['cliente', cli.token], ['fornecedor', forn.token]]) {
    for (const r of me) {
      if (/\/(logout|password)/.test(r.path)) continue;
      for (const id of [String(VID), 'SOL-660066']) {
        const url = r.path.replace(/:protocol\??/g, 'SOL-660066').replace(/:(\w+)\??/g, id) + (r.method === 'GET' ? `?p=SOL-660066&id=${VID}&mes=2026-12&doc=${docV}` : '');
        const res = await portal(r.method, url, tk, corpo);
        if (res.status >= 500 && res.status !== 503) vazou.push(`${quem}: ${r.method} ${url} → ${res.status}`);
        if (res.text.includes(V) || res.text.includes(docV)) vazou.push(`${quem}: ${r.method} ${url} → ${res.status}: ${(res.text.match(new RegExp(`.{0,60}(${V}|${docV})`)) || [''])[0]}`);
      }
    }
  }
  assert.deepEqual(vazou, [], `Dado de outra conta apareceu no portal:\n${vazou.join('\n')}`);
  assert.equal(assina(), antes, 'a conta atacante alterou registros de outra conta');
  // sessão vencida, alterada, curta, de conta bloqueada, sem sessão
  for (const [tk, nome, esperado] of [[vitF.token, 'vencida', [401]], [troca(cli.token), 'alterada', [401]], [cli.token.slice(0, 20), 'curta', [401]], [X.bloq.token, 'conta bloqueada', [401, 403]], ['', 'sem sessão', [401]], [String(cli.acc), 'número da conta', [401]]]) {
    for (const u of ['/portal/api/me', '/portal/api/me/finance', '/portal/api/me/reservas', '/portal/api/me/docs']) {
      const r = await portal('GET', u, tk);
      assert.ok(esperado.includes(r.status), `sessão ${nome} em ${u}: esperado ${esperado.join('/')}, veio ${r.status}`);
    }
  }
  // a sessão do atacante continua valendo (não foi derrubada pelas tentativas)
  assert.equal((await portal('GET', '/portal/api/me', cli.token)).status, 200);
  // a senha de entrada da equipe não serve no portal e a sessão do portal não serve no painel
  assert.equal((await pedir(S.base, 'GET', '/api/me', { headers: { authorization: `Bearer ${cli.token}` } })).status, 401);
  assert.equal((await pedir(S.base, 'GET', '/portal/api/me', { cookie: adm })).status, 401);
});

test('4) acompanhamento por protocolo + chave: chave errada = protocolo inexistente; tentativas limitadas (429)', async () => {
  const ua = { 'user-agent': UA, 'content-type': 'application/json' };
  const post = async (b) => { const r = await fetch(`${S.base}/portal/api/track`, { method: 'POST', headers: ua, body: JSON.stringify(b) }); return { status: r.status, text: await r.text() }; };
  const existe = await post({ protocol: 'SOL-660066', key: 'chave-errada-210' });
  const naoExiste = await post({ protocol: 'SOL-999998', key: 'chave-errada-210' });
  assert.ok([401, 403, 404].includes(existe.status), `chave errada recusada (veio ${existe.status})`);
  assert.equal(existe.status, naoExiste.status, 'a resposta não revela se o protocolo existe');
  assert.ok(!existe.text.includes(V));
  for (const u of ['/portal/api/file/660066', '/portal/api/file/1', '/portal/api/file/660066?p=SOL-660066', '/portal/api/file/660066?p=SOL-660066&k=errada']) {
    const r = await pedir(S.base, 'GET', u);
    assert.ok([400, 401, 403, 404, 429].includes(r.status), `${u} → ${r.status}`); assert.ok(!r.text.includes(V));
  }
  let limitado = false;
  for (let i = 0; i < 20 && !limitado; i++) limitado = (await post({ protocol: 'SOL-660066', key: `tentativa-${i}` })).status === 429;
  assert.ok(limitado, 'depois de várias chaves erradas no mesmo protocolo vem o limite (429)');
});

test('5) webhook do gateway: sem token = 401; gateway/empresa inexistente = 404; token de uma empresa não vale em outra', async () => {
  S.empresa(2, 'Empresa 2 webhook');
  const tok = ok(await S.post('/api/pagamentos/config/token-webhook', {}, adm)).token;
  assert.ok(tok && tok.length >= 24, 'token do webhook com tamanho bom');
  const meta = ok(await S.get('/api/pagamentos/config', adm));
  const prov = meta.gateway?.name || meta.provider || meta.gateway || 'asaas';
  const hook = (p, emp, headers = {}) => pedir(S.base, 'POST', `/webhooks/pagamentos/${p}/${emp}`, { body: { id: 'evt_210', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_210' } }, headers });
  const cab = (v) => ({ 'asaas-access-token': v, authorization: `Bearer ${v}`, 'x-webhook-token': v, 'x-zapdesk-token': v });
  assert.equal((await hook('gateway-que-nao-existe', 1)).status, 404);
  assert.equal((await hook(prov, 999999)).status, 404);
  assert.equal((await hook(prov, 'abc')).status, 404);
  assert.equal((await hook(prov, 1)).status, 401, 'sem token');
  assert.equal((await hook(prov, 1, cab('token-errado'))).status, 401, 'token errado');
  assert.equal((await hook(prov, 2, cab(tok))).status, 401, 'o token da empresa 1 não vale na empresa 2');
  const certo = await hook(prov, 1, cab(tok));
  assert.ok([200, 400].includes(certo.status), `com o token certo o pedido passa da conferência (veio ${certo.status}: ${certo.text.slice(0, 120)})`);
});
