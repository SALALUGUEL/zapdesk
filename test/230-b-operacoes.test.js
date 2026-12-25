// Frente 230 — NÃO-REGRESSÃO DA 229 por operação real. A frente 229 fez 75 funções conferirem por dentro que quem pede é
// pessoa (src/core/autor-229.js). Este teste exercita, de ponta a ponta, as operações LEGÍTIMAS em que o autor NÃO vem
// direto de uma rota de pessoa — ou em que a rota de pessoa atravessa mais de um módulo — e prova que continuam
// funcionando (nenhuma recebe "Só uma pessoa da equipe…"):
//   - portal (HTTP em 127.0.0.1, rotas de verdade): cliente abre solicitação e manda mensagem pela chave e logado; a equipe
//     responde, muda a situação, liga ao cadastro (cria o cliente) e gera chave nova; fornecedor reenvia o cadastro e a
//     equipe aprova; pedido de acesso confirmado pelo código e liberado pelo administrador; importação da listagem;
//   - rotinas do servidor: cobrança mensal automática (rotina do sistema cria o lançamento); ficha de cliente aberta pelo
//     robô e pelo atendimento da LGPD (rotina do sistema); baixa pelo gateway de pagamento num lançamento;
//   - Lion: cota, cria o pedido e liga ao CRM — e continua SEM aprovar o pedido, sem criar nem baixar lançamento;
//   - acordo de cobrança: proposto e aprovado por pessoas, parcelas baixadas pelo Financeiro, e o acordo fica quitado sozinho;
//   - importação do PNCP pela rota (o portal do governo é simulado: nenhuma chamada à internet);
//   - OS concluída (manutenção no carro + conta a pagar) por quem tem a permissão da Manutenção e NÃO tem "Frota: editar".
// Dados 100% fictícios. Rodar: node --test test/230-b-operacoes.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f230b-'));

let db; const M = {}; let server; let base;
const enviados = []; // WhatsApp de mentira (nada sai)
const dia = (n) => new Date(Date.now() - 4 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
const cpf = (n) => { const b = String(111222300 + n * 1013).padStart(9, '0').slice(0, 9).split('').map(Number); const dv = (a) => { const s = a.reduce((t, d, i) => t + d * (a.length + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; }; const d1 = dv(b); return [...b, d1, dv([...b, d1])].join(''); };
const cnpj = (n) => { const b = `${String(40100200 + n * 37).padStart(8, '0')}0001`.split('').map(Number); const dv = (a) => { const p = a.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const r = a.reduce((t, d, i) => t + d * p[i], 0) % 11; return r < 2 ? 0 : 11 - r; }; const d1 = dv(b); return [...b, d1, dv([...b, d1])].join(''); };
const CPF_CLI = cpf(2311); const CNPJ_FOR = cnpj(2312); const CPF_ACESSO = cpf(2313);
const RECUSA_229 = /Só uma pessoa da equipe|Só a equipe e as rotinas do sistema/;
const pessoa = (id) => ({ type: 'user', user: db.prepare('SELECT * FROM users WHERE id = ?').get(id) });
const ultimoCodigo = (fone) => /\*(\d{6})\*/.exec([...enviados].reverse().find((m) => !fone || m.phone === fone).text)[1];

/** Chamada HTTP: `como` = número da pessoa da equipe (cabeçalho só deste teste); `token` = sessão do portal. */
async function api(caminho, { como, token, corpo, form, metodo } = {}) {
  const headers = {};
  if (como) headers['x-pessoa'] = String(como);
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) { payload = new FormData(); for (const [k, v] of Object.entries(form)) { if (v && v.blob) payload.append(k, v.blob, v.nome); else payload.append(k, v); } } else if (corpo) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(corpo); }
  const r = await fetch(base + caminho, { method: metodo || (payload ? 'POST' : 'GET'), headers, body: payload });
  const texto = await r.text();
  let body = {}; try { body = JSON.parse(texto); } catch { body = { texto }; }
  assert.doesNotMatch(texto, RECUSA_229, `${caminho}: a operação legítima foi recusada pela conferência da 229: ${texto.slice(0, 200)}`);
  return { status: r.status, body };
}
const ok = (r, oQue) => { assert.equal(r.status, 200, `${oQue}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  for (const [k, rel] of Object.entries({ store: 'portal/store.js', rotasPortal: 'portal/routes.js', crm: 'crm/customers.js', lgpd: 'crm/lgpd.js', fin: 'financeiro.js', finRot: 'fin-rotinas.js', finRotas: 'financeiro-routes.js',
    cob: 'cobranca.js', cobRotas: 'cobranca-routes.js', caixa: 'caixa.js', lic: 'licitacoes/routes.js', frota: 'frota/store.js', ordens: 'frota/ordens.js', resv: 'lion/reservations.js', agente: 'lion/agent.js', cat: 'lion/catalog.js',
    ten: 'core/tenancy.js', chats: 'chats.js', xlsx: 'core/xlsx.js', fat: 'faturamento.js' })) M[k] = await import(`../src/${rel}`);
  (await import('../src/core/migrate.js')).runMigrations();
  const express = (await import('express')).default;
  // pessoas: 1 administrador; 2 atendente das solicitações (+ editar clientes); 3 financeiro (edita e negocia); 4 licitações;
  // 5 manutenção (OS) SEM "Frota: editar"; 6 sem nenhuma dessas
  const P = { 2: ['solicitacoes.ver', 'solicitacoes.atender', 'crm.ver', 'crm.editar'], 3: ['financeiro.ver', 'financeiro.editar', 'financeiro.negociar'], 4: ['licitacoes.ver', 'licitacoes.editar'],
    5: ['frota.ver', 'manutencao.ver', 'manutencao.editar', '-frota.editar', '-financeiro.editar'], 6: ['-solicitacoes.atender', '-financeiro.editar', '-licitacoes.editar', '-frota.editar', '-crm.editar'] };
  for (const id of [1, 2, 3, 4, 5, 6]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', 1)").run(id, `Pessoa ${id}`, `f230b${id}`);
  db.prepare("UPDATE users SET role = 'admin' WHERE id = 1").run();
  for (const [id, perms] of Object.entries(P)) db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify(perms), Number(id));
  M.store.setNotifier({ whatsapp: async (phone, text) => { enviados.push({ phone, text }); }, staff: () => {} });
  M.store.saveSettings({ login_enabled: true });

  const auth = (req, res, next) => { const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.get('x-pessoa')) || 0); if (!u) return res.status(401).json({ error: 'login' }); req.user = u; next(); };
  // o PNCP simulado: devolve a contratação pedida (nenhuma chamada à internet)
  const pncpFalso = async (url) => {
    const m = /\/v1\/orgaos\/(\d{14})\/compras\/(\d{4})\/(\d+)/.exec(String(url));
    const corpo = m ? { numeroControlePNCP: `${m[1]}-1-${String(m[3]).padStart(6, '0')}/${m[2]}`, orgaoEntidade: { razaoSocial: 'Órgão Fictício 230', cnpj: m[1] }, unidadeOrgao: { nomeUnidade: 'Unidade Fictícia', ufSigla: 'MT', municipioNome: 'Cuiabá' },
      modalidadeNome: 'Pregão - Eletrônico', numeroCompra: '230', anoCompra: Number(m[2]), processo: '230/2026', objetoCompra: 'Locação de veículos (fictício 230)', valorTotalEstimado: 120000, dataEncerramentoProposta: `${dia(20)}T10:00:00`, srp: false } : null;
    return { ok: !!corpo, status: corpo ? 200 : 404, json: async () => corpo, text: async () => JSON.stringify(corpo) };
  };
  const app = express();
  app.use(express.json());
  M.rotasPortal.mountPortal(app);
  app.use('/api/portal', M.rotasPortal.portalRouter({ auth }));
  app.use('/api/licitacoes', M.lic.licitacoesRouter({ auth, fetchImpl: pncpFalso }));
  app.use('/api/financeiro', M.finRotas.financeiroRouter({ auth }));
  app.use('/api/cobranca', M.cobRotas.cobrancaRouter({ auth }));
  app.use('/api/caixa', M.caixa.caixaRouter({ auth }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

test('230-b portal: o cliente abre a solicitação e escreve; a equipe responde, muda a situação, liga ao cadastro e gera chave nova', async () => {
  M.rotasPortal._resetLimits();
  const aberta = ok(await api('/portal/api/requests', { form: { type: 'avaria', name: 'Cliente Fictício 230', phone: '(65) 98879-2311', email: 'cliente230@exemplo.test', plate: 'EXE2A30', when: `${dia(-1)}T14:30`, location: 'Cuiabá',
    kind: 'Arranhão ou amassado', third_party: 'nao', details: 'Raspei na coluna (fictício)', consent: '1', doc: CPF_CLI } }), 'cliente abre a solicitação pelo site');
  assert.match(aberta.protocol, /^SOL-/);
  const r0 = db.prepare('SELECT * FROM portal_requests WHERE protocol = ?').get(aberta.protocol);
  // o cliente escreve pela chave de acompanhamento
  const resp = ok(await api('/portal/api/reply', { form: { protocol: aberta.protocol, key: aberta.key, text: 'Segue mais um detalhe (fictício)' } }), 'cliente responde pela chave');
  assert.equal(resp.events.at(-1).text, 'Segue mais um detalhe (fictício)');
  // quem não atende solicitações continua recusado (403 da rota, não da 229)
  assert.equal((await api(`/api/portal/requests/${r0.id}/messages`, { como: 6, corpo: { text: 'x' } })).status, 403);
  // a equipe responde e muda a situação na mesma chamada (staffMessage → updateRequest)
  ok(await api(`/api/portal/requests/${r0.id}/messages`, { como: 2, corpo: { text: 'Recebemos, estamos analisando (fictício)', status: 'em_andamento' } }), 'equipe responde e muda a situação');
  assert.equal(db.prepare('SELECT status FROM portal_requests WHERE id = ?').pluck().get(r0.id), 'em_andamento');
  ok(await api(`/api/portal/requests/${r0.id}`, { como: 2, metodo: 'PUT', corpo: { assigned_to: 2 } }), 'equipe assume a solicitação');
  // liga ao cadastro do cliente: cria o cliente no CRM (linkCustomer → createCustomer)
  ok(await api(`/api/portal/requests/${r0.id}/link-customer`, { como: 2, corpo: {} }), 'equipe liga a solicitação ao cadastro');
  const cli = db.prepare('SELECT * FROM customers WHERE doc = ?').get(CPF_CLI);
  assert.ok(cli, 'o cliente foi criado no CRM');
  assert.equal(db.prepare('SELECT customer_id FROM portal_requests WHERE id = ?').pluck().get(r0.id), cli.id);
  // alterar o cadastro marcando a autorização de marketing grava também a anotação da LGPD (updateCustomer → addNote)
  M.crm.updateCustomer(1, pessoa(2), cli.id, { consent_marketing: true });
  assert.ok(db.prepare("SELECT 1 FROM customer_notes WHERE customer_id = ? AND kind = 'lgpd'").get(cli.id), 'anotação da LGPD gravada');
  const nova = ok(await api(`/api/portal/requests/${r0.id}/new-key`, { como: 2, corpo: {} }), 'equipe gera chave nova');
  assert.ok(nova.key && nova.key !== aberta.key);
  // o cliente entra com o código do WhatsApp e escreve logado
  ok(await api('/portal/api/login/code', { corpo: { audience: 'cliente', doc: CPF_CLI, channel: 'whatsapp' } }), 'cliente pede o código');
  const sessao = ok(await api('/portal/api/login/verify', { corpo: { audience: 'cliente', doc: CPF_CLI, code: ultimoCodigo() } }), 'cliente entra com o código');
  const logado = ok(await api(`/portal/api/me/requests/${aberta.protocol}/reply`, { token: sessao.token, form: { text: 'Mensagem do cliente logado (fictício)' } }), 'cliente logado responde');
  assert.equal(logado.events.at(-1).text, 'Mensagem do cliente logado (fictício)');
  // a equipe abre uma solicitação em nome do cliente (staffCreateRequest)
  const emNome = ok(await api('/api/portal/requests', { como: 2, form: { type: 'documentos', name: 'Cliente Fictício 230', doc: CPF_CLI, phone: '65988792311', email: 'cliente230@exemplo.test', doc_kind: 'Recibo de pagamento', details: 'Pedido fictício' } }), 'equipe abre solicitação em nome do cliente');
  assert.match(emNome.protocol, /^SOL-/);
});

test('230-b portal: o fornecedor reenvia o cadastro (atualiza) e a equipe aprova', async () => {
  M.rotasPortal._resetLimits();
  const campos = (extra = {}) => ({ type: 'credenciamento', name: 'Oficina Fictícia 230 Ltda', doc: CNPJ_FOR, contact_name: 'Ana Fictícia', phone: '65988792312', email: 'oficina230@exemplo.test', categories: 'Oficina mecânica', cities: 'Cuiabá', details: 'Oficina mecânica (fictício)', consent: '1', website: '', nao_preencha: '', ...extra });
  ok(await api('/portal/api/requests', { form: campos() }), 'fornecedor envia o cadastro');
  const f1 = db.prepare('SELECT * FROM suppliers WHERE cnpj = ?').get(CNPJ_FOR);
  assert.ok(f1, 'o fornecedor foi cadastrado');
  ok(await api('/portal/api/requests', { form: campos({ contact_name: 'Bruno Fictício', phone: '65988792399' }) }), 'fornecedor reenvia o cadastro (atualização)');
  const f2 = db.prepare('SELECT * FROM suppliers WHERE cnpj = ?').get(CNPJ_FOR);
  assert.equal(f2.id, f1.id, 'o reenvio atualiza o mesmo cadastro');
  assert.match(String(f2.phone), /988792399$/, 'o contato novo foi gravado');
  // a equipe altera a observação (updateSupplier); aprovar exige "aprovar fornecedores" (o administrador tem)
  ok(await api(`/api/portal/suppliers/${f1.id}`, { como: 2, metodo: 'PUT', corpo: { notes: 'Conferido (fictício)' } }), 'equipe anota no fornecedor');
  ok(await api(`/api/portal/suppliers/${f1.id}`, { como: 1, metodo: 'PUT', corpo: { status: 'aprovado' } }), 'administrador aprova o fornecedor');
  assert.equal(db.prepare('SELECT status FROM suppliers WHERE id = ?').pluck().get(f1.id), 'aprovado');
});

test('230-b portal: pedido de acesso confirmado pelo código e liberado pelo administrador; importação da listagem pela rota', async () => {
  M.rotasPortal._resetLimits();
  // cadastro que veio só da planilha (contato não confirmado): pela rota de importação, como o administrador faz
  const planilha = M.xlsx.writeXlsx([['Cliente', 'CPF/CNPJ', 'Insc. Estadual/RG', 'Logradouro', 'Cep', 'Número', 'Bairro', 'Município', 'Estado', 'Telefone', 'E-mail'],
    ['Cliente Importado Fictício 230', CPF_ACESSO, '', 'Rua Fictícia', '78000000', '10', 'Centro', 'Cuiabá', 'MT', '65988792300', '']]);
  const arquivo = { blob: new Blob([planilha], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), nome: 'clientes.xlsx' };
  assert.equal((await api('/api/portal/import', { como: 2, form: { kind: 'clientes', file: arquivo } })).status, 403, 'só o administrador importa');
  const imp = ok(await api('/api/portal/import', { como: 1, form: { kind: 'clientes', file: arquivo } }), 'administrador importa a listagem');
  assert.equal(imp.novos, 1);
  assert.ok(db.prepare('SELECT 1 FROM customers WHERE doc = ?').get(CPF_ACESSO));
  assert.equal(db.prepare("SELECT actor_id FROM audit_log WHERE action = 'portal.importacao_clientes' ORDER BY id DESC").pluck().get(), '1', 'a auditoria guarda quem importou');
  // a pessoa pede acesso informando o WhatsApp novo; confirma o código; o administrador libera
  const NOVO = '5565988792313';
  const st = ok(await api('/portal/api/access/start', { form: { audience: 'cliente', doc: CPF_ACESSO, name: 'Cliente Importado Fictício 230', phone: '(65) 98879-2313' } }), 'pedido de acesso');
  ok(await api('/portal/api/access/verify', { form: { token: st.token, code: ultimoCodigo(NOVO) } }), 'confirma o código do pedido de acesso');
  const pedido = db.prepare("SELECT * FROM portal_access_requests WHERE doc = ? AND status = 'pendente'").get(CPF_ACESSO);
  assert.ok(pedido, 'o pedido ficou pendente para a equipe');
  assert.equal((await api(`/api/portal/access/${pedido.id}/approve`, { como: 2, corpo: {} })).status, 403, 'só o administrador libera');
  const lib = ok(await api(`/api/portal/access/${pedido.id}/approve`, { como: 1, corpo: {} }), 'administrador libera o pedido de acesso');
  assert.equal(lib.status, 'liberado');
  assert.equal(db.prepare('SELECT phone FROM customers WHERE doc = ?').pluck().get(CPF_ACESSO), NOVO, 'o contato novo passou a valer');
});

test('230-b rotinas: a cobrança mensal automática cria o lançamento; o robô e a LGPD abrem a ficha do cliente; o gateway baixa', async () => {
  // modelo recorrente com "gerar sozinho", criado pela pessoa; a rotina de hora em hora (rotina do sistema) gera a cobrança
  const rec = M.finRot.createRecurring(1, pessoa(3), { audience: 'cliente', doc: CPF_CLI, name: 'Cliente Fictício 230', description: 'Mensalidade fictícia 230', amount: '350,00', due_day: Number(dia(2).slice(8)), start_month: dia(2).slice(0, 7), auto: true, lead_days: 10 });
  assert.ok(rec, 'modelo recorrente criado');
  const antes = db.prepare("SELECT COUNT(*) FROM fin_entries WHERE description LIKE 'Mensalidade fictícia 230%'").pluck().get();
  const criados = M.finRot.runRecurring(dia(0));
  assert.ok(criados >= 1, 'a rotina criou a cobrança do mês');
  const lanc = db.prepare("SELECT * FROM fin_entries WHERE description LIKE 'Mensalidade fictícia 230%' ORDER BY id DESC").get();
  assert.ok(lanc && db.prepare("SELECT COUNT(*) FROM fin_entries WHERE description LIKE 'Mensalidade fictícia 230%'").pluck().get() > antes);
  assert.equal(lanc.created_by, null, 'lançamento da rotina: sem pessoa');
  assert.equal(M.finRot.runRecurring(dia(0)), 0, 'rodar de novo não duplica');
  // o gateway de pagamento (webhook já conferido) baixa a cobrança: a mesma chamada que as rotinas de pagamento usam
  const pago = M.fin.updateEntry(1, { type: 'gateway', id: 'asaas' }, lanc.id, { status: 'pago', paid_at: dia(0) });
  assert.equal(pago.status, 'pago');
  // o robô (agendamento de manutenção) e o atendimento da LGPD abrem a ficha de quem escreveu, como rotina do sistema
  db.prepare("INSERT OR IGNORE INTO chats (id, phone, name, status) VALUES ('5565988792320@s.whatsapp.net', '5565988792320', 'Visitante Fictício 230', 'fila')").run();
  const ficha = M.crm.customerForChat(1, { type: 'system' }, M.chats.getChat('5565988792320@s.whatsapp.net'));
  assert.ok(ficha.id, 'ficha criada pela rotina do sistema');
  assert.equal(ficha.source, 'whatsapp');
  db.prepare("INSERT OR IGNORE INTO chats (id, phone, name, status) VALUES ('5565988792321@s.whatsapp.net', '5565988792321', 'Outro Visitante Fictício 230', 'fila')").run();
  const cols = db.prepare('PRAGMA table_info(maintenance_requests)').all();
  const linha = { chat_id: '5565988792321@s.whatsapp.net', protocol: 'MAN-230-1', created_at: Math.floor(Date.now() / 1000) - 86400 };
  for (const c of cols) if (c.notnull && c.dflt_value == null && !c.pk && !(c.name in linha)) linha[c.name] = /INT|REAL|NUM/i.test(c.type) ? 0 : '';
  const manut = Number(db.prepare(`INSERT INTO maintenance_requests (${Object.keys(linha).join(', ')}) VALUES (${Object.keys(linha).map(() => '?').join(', ')})`).run(...Object.values(linha)).lastInsertRowid);
  assert.equal(M.lgpd.ligarSolicitacoesManutencao(1), 1, 'a solicitação antiga foi ligada a uma ficha');
  assert.ok(db.prepare('SELECT customer_id FROM maintenance_requests WHERE id = ?').pluck().get(manut));
});

test('230-b Lion: cota, cria o pedido e liga ao CRM — e continua sem aprovar pedido nem mexer em lançamento', async () => {
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  M.cat.saveModel(1, null, { category_id: popular, brand: 'Marca Exemplo', model: 'Modelo Exemplo 230', year: 2026, market_value_cents: 7000000, daily_cents: 15000 });
  M.cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  for (const [k, v] of [['lion_enabled', '1'], ['lion_department_id', 1], ['lion_default_km', '100']]) M.ten.setCompanySetting(1, k, v);
  const CHAT = '5565988792330@s.whatsapp.net';
  db.prepare("INSERT OR IGNORE INTO chats (id, phone, name, status) VALUES (?, '5565988792330', 'Cliente do Lion Fictício 230', 'fila')").run(CHAT);
  const falas = []; let proximo = null;
  const lion = M.agente.createLion({ send: async (id, texto) => { falas.push(texto); }, extract: async () => proximo, note: () => {}, aiOn: () => true,
    hold: (id, dept) => M.chats.updateChat(id, { bot_state: 'lion', department_id: dept, status: 'fila', assigned_to: null }), release: (id) => M.chats.updateChat(id, { bot_state: null }), menu: () => {} });
  const vazio = { retirada_data: '', retirada_hora: '', devolucao_data: '', devolucao_hora: '', opcao_veiculo: 0, km: '', protecao: '', quer_atendente: false, confirmou: false };
  const chat = () => M.chats.getChat(CHAT);
  assert.equal(await lion.start(chat(), 1), true);
  proximo = { ...vazio, retirada_data: dia(10), retirada_hora: '09:00', devolucao_data: dia(15), devolucao_hora: '09:00' };
  await lion.handle(chat(), { body: 'quero um carro (fictício)', type: 'text' });
  await lion.handle(chat(), { body: '1', type: 'text' });
  await lion.handle(chat(), { body: 'sim', type: 'text' });
  const r = db.prepare('SELECT * FROM reservation_requests WHERE chat_id = ? ORDER BY id DESC').get(CHAT);
  assert.ok(r, `o Lion criou o pedido (${falas.at(-1)})`);
  assert.equal(r.origin, 'lion'); assert.equal(r.status, 'solicitada');
  assert.ok(r.customer_id, 'o pedido do Lion ficou ligado ao cliente no CRM (a ligação não pode falhar calada)');
  assert.equal(db.prepare('SELECT source FROM customers WHERE id = ?').pluck().get(r.customer_id), 'whatsapp');
  // o que o Lion NÃO pode continua recusado: aprovar o pedido, criar e baixar lançamento financeiro, alterar o cliente
  const LION = { type: 'lion' };
  assert.throws(() => M.resv.decide(1, LION, r.id, 'aprovar', {}), (e) => e.status === 403, 'o Lion não aprova pedido');
  assert.throws(() => M.fin.createEntry(1, LION, { audience: 'cliente', doc: CPF_CLI, description: 'x', amount: '1,00' }), (e) => e.status === 403);
  const aberto = M.fin.createEntry(1, pessoa(3), { audience: 'cliente', doc: CPF_CLI, name: 'Cliente Fictício 230', description: 'Cobrança fictícia 230 (Lion)', amount: '10,00', due_date: dia(5) });
  assert.throws(() => M.fin.updateEntry(1, LION, aberto.id, { status: 'pago' }), (e) => e.status === 403);
  assert.throws(() => M.crm.updateCustomer(1, LION, r.customer_id, { name: 'x' }), (e) => e.status === 403);
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').pluck().get(aberto.id), 'aberto');
});

test('230-b acordo: proposto e aprovado por pessoas pela rota, parcelas baixadas pelo Financeiro, e o acordo fica quitado sozinho', async () => {
  const cobranca = ok(await api('/api/financeiro/lancamentos', { como: 3, corpo: { audience: 'cliente', doc: CPF_CLI, name: 'Cliente Fictício 230', description: 'Locação fictícia 230 em atraso', amount: '300,00', due_date: dia(-20) } }), 'financeiro cria a cobrança');
  const prop = ok(await api('/api/cobranca/acordos', { como: 3, corpo: { entry_ids: [cobranca.id], parcelas: 2, first_due: dia(5) } }), 'financeiro propõe o acordo');
  assert.equal((await api(`/api/cobranca/acordos/${prop.id}/aprovar`, { como: 6, corpo: {} })).status, 403, 'quem não negocia não aprova');
  const acordo = ok(await api(`/api/cobranca/acordos/${prop.id}/aprovar`, { como: 3, corpo: {} }), 'quem negocia aprova o acordo');
  assert.equal(acordo.status, 'ativo');
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').pluck().get(cobranca.id), 'cancelado', 'a cobrança original foi cancelada pelo acordo');
  assert.equal(acordo.installments.length, 2);
  for (const p of acordo.installments) ok(await api(`/api/financeiro/lancamentos/${p.fin_entry_id}`, { como: 3, metodo: 'PUT', corpo: { status: 'pago', paid_at: dia(0) } }), 'financeiro baixa a parcela');
  const depois = M.cob.getAgreement(1, prop.id);
  assert.equal(depois.status, 'quitado', 'todas as parcelas pagas: o acordo fica quitado sozinho');
  assert.equal(db.prepare("SELECT actor_type FROM audit_log WHERE action = 'financeiro.acordo_quitado' ORDER BY id DESC").pluck().get(), 'system');
});

test('230-b PNCP: a importação pela rota cria a licitação (portal do governo simulado)', async () => {
  const id = `${cnpj(2340)}-1-000230/2026`;
  assert.equal((await api('/api/licitacoes/pncp/importar', { como: 6, corpo: { pncp_id: id } })).status, 403);
  const bid = ok(await api('/api/licitacoes/pncp/importar', { como: 4, corpo: { pncp_id: id } }), 'importa a licitação do PNCP');
  assert.equal(db.prepare('SELECT pncp_id FROM gov_bids WHERE id = ?').pluck().get(bid.id), id);
  assert.match(bid.object, /fictício 230/);
});

test('230-b OS: quem conclui a OS com a permissão da Manutenção (sem "Frota: editar") registra a manutenção no carro', async () => {
  const carro = M.frota.createVehicle(1, pessoa(1), { plate: 'EXE2B30', brand: 'Marca Exemplo', model: 'Modelo Exemplo', km: 1000 }).id;
  const mec = pessoa(5);
  assert.equal((await import('../src/core/permissions.js')).can(mec, 'frota.editar'), false, 'a pessoa da Manutenção não tem "Frota: editar"');
  const os1 = M.ordens.createOrder(1, mec, { vehicle_id: carro, kind: 'corretiva', problem: 'Troca de pastilhas (fictício 230)' });
  // orçamento aprovado e carro na oficina (as etapas de orçamento e aprovação não são o assunto deste teste)
  db.prepare("UPDATE fleet_work_orders SET status = 'em_execucao', approved_total_cents = 10000, started_date = opened_date WHERE id = ?").run(os1.id);
  const antes = db.prepare('SELECT COUNT(*) FROM fleet_services WHERE vehicle_id = ?').pluck().get(carro);
  const fim = M.ordens.finish(1, mec, os1.id, { final_cost: '100,00', km: 1020 });
  assert.equal(fim.status, 'concluida');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_services WHERE vehicle_id = ?').pluck().get(carro), antes + 1, 'a conclusão da OS registrou a manutenção no carro (addService)');
});
