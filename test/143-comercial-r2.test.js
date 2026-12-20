// Frente 143 — SAL RENT/CRM/TENDER r2. Confere:
//  • telas do Comercial (Cotar, pedido, contrato, Contratos, Tabela de preços), Solicitações, Licitações e Disparos
//    em public/app.js sem alert/confirm/prompt do navegador; cxPrompt/cxEscolher só repassam para dsPrompt/dsEscolher;
//  • funil do CRM: arrastar e soltar grava a etapa pela rota que já existe (auditada), com permissão e isolamento;
//  • órgão da licitação/contrato público ligado a um cliente PJ do CRM (migração 143, busca, validação, isolamento);
//  • consentimento de marketing do formulário do CRM passando pelo histórico com evidência (mesma função do Marketing);
//  • o Lion não edita CRM nem licitações.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { subir, ok, negado } from './e2e-servidor.js';
import { LION_ALLOWED, HUMAN_ONLY } from '../src/core/permissions.js';

const ler = (f) => fs.readFileSync(f, 'utf8');
const NATIVO = /(^|[^\w.$])(alert|confirm|prompt)\(/;
const trecho = (src, de, ate) => { const a = src.indexOf(de); const b = src.indexOf(ate, a + 1); assert.ok(a > 0 && b > a, `trecho ${de}`); return src.slice(a, b); };

test('app.js: Comercial, Solicitações, Licitações e Disparos sem diálogo nativo do navegador', () => {
  const app = ler('public/app.js');
  const trechos = {
    Disparos: trecho(app, 'function renderBcList() {', '// ---------------- comercial: cotação'),
    'Comercial (abrir)': trecho(app, 'async function openCom(opts = {}) {', 'async function refreshComBadge() {'),
    'Comercial (cotar, pedido, contrato, Contratos, Tabela de preços)': trecho(app, '// ----- cotar -----', '// ===================== CRM: clientes, funil e lembretes'),
    Solicitações: trecho(app, 'async function openPortal(opts = {}) {', 'function portalLive('),
    Licitações: trecho(app, 'async function openLicitacoes() {', '// =============================================================== 💰 Financeiro'),
  };
  for (const [nome, src] of Object.entries(trechos)) {
    src.split('\n').forEach((l) => { if (!/^\s*\/\//.test(l)) assert.ok(!NATIVO.test(l), `${nome} ainda usa diálogo nativo: ${l.trim().slice(0, 140)}`); });
  }
  assert.match(app, /window\.cxFunil\?\.\(\$\('#crmKanban'\), stages\)/, 'funil liga o arrastar e soltar');
  assert.match(app, /window\.cxKpisClientes\?\.\(list, crm\.meta\.stages\)/, 'faixa de indicadores na lista de clientes');
  assert.match(app, /window\.cxKpisLicitacoes\?\.\(list\)/, 'faixa de indicadores na lista de licitações');
  assert.match(app, /cxLcBadge\(x\)/, 'selo de situação na lista de licitações');
  assert.equal((app.match(/window\.cxOrgaoPicker\?\.\(/g) || []).length, 2, 'busca do órgão no formulário da licitação e do contrato');
  for (const f of ['app', 'comercial-ux']) assert.equal(spawnSync(process.execPath, ['--check', `public/${f}.js`]).status, 0, `node --check public/${f}.js`);
});

test('comercial-ux.js: cxPrompt/cxEscolher só repassam para os diálogos do padrão (ds.js)', () => {
  const ux = ler('public/comercial-ux.js');
  assert.match(ux, /window\.cxPrompt = \(o = \{\}\) => window\.dsPrompt\(/);
  assert.match(ux, /window\.cxEscolher = \(o = \{\}\) => window\.dsEscolher\(/);
  assert.doesNotMatch(ux, /createElement\('select'\)/, 'sem a lista de escolha montada à mão');
  // a gravação do arrastar e soltar é o "change" do select que já existe (mesma rota e mesmo motivo de perda)
  assert.match(ux, /sel\.dispatchEvent\(new Event\('change'\)\)/);
  assert.match(ux, /\/api\/licitacoes\/orgaos\?q=/);
  ux.split('\n').forEach((l) => { if (!/^\s*\/\//.test(l)) assert.ok(!NATIVO.test(l), `comercial-ux.js usa diálogo nativo: ${l.trim().slice(0, 120)}`); });
});

test('o Lion não edita CRM nem licitações (nem busca órgãos)', () => {
  for (const p of ['crm.editar', 'licitacoes.ver', 'licitacoes.editar']) assert.ok(!LION_ALLOWED.includes(p), p);
  assert.ok(HUMAN_ONLY.has('licitacoes.editar'));
});

let S, adm, vend, lcLeitor, lcEdit, outra;
before(async () => {
  S = await subir('f143');
  S.empresa(2, 'Outra Locadora 143');
  S.user('vend143', { perms: ['crm.ver', 'crm.editar'] });
  S.user('lcver143', { perms: ['licitacoes.ver'] });
  S.user('lced143', { perms: ['licitacoes.ver', 'licitacoes.editar'] });
  S.user('outra143', { role: 'admin', company: 2 });
  adm = await S.login('admin', 'admin123');
  vend = await S.login('vend143');
  lcLeitor = await S.login('lcver143');
  lcEdit = await S.login('lced143');
  outra = await S.login('outra143');
});
after(() => S?.stop());

const auditou = (action, entityId) => { const d = S.dbx(); try { return d.prepare('SELECT * FROM audit_log WHERE action = ? AND entity_id = ? ORDER BY id DESC').all(action, String(entityId)); } finally { d.close(); } };

test('funil: mover a oportunidade grava a etapa pela rota existente, auditada; perda pede motivo; permissão e empresa', async () => {
  const c = ok(await S.post('/api/crm/customers', { name: 'Funil 143', phone: '65988881431' }, vend));
  const o = ok(await S.post('/api/crm/opportunities', { customer_id: c.id, title: 'Mensal 143', value_cents: 300000 }, vend));
  ok(await S.put(`/api/crm/opportunities/${o.id}`, { stage: 'proposta' }, vend));
  const pipe = ok(await S.get('/api/crm/pipeline', vend));
  assert.equal(pipe.list.find((x) => x.id === o.id).stage, 'proposta');
  const a = auditou('crm.oportunidade_etapa', o.id);
  assert.equal(a.length, 1); assert.match(a[0].detail, /"para":"proposta"/);
  // soltar em "Perdido" sem motivo: recusado (a tela pede o motivo antes)
  const semMotivo = await S.put(`/api/crm/opportunities/${o.id}`, { stage: 'perdido' }, vend);
  assert.equal(semMotivo.status, 400); assert.equal(semMotivo.body.code, 'MOTIVO_OBRIGATORIO');
  ok(await S.put(`/api/crm/opportunities/${o.id}`, { stage: 'perdido', lost_reason: 'preço' }, vend));
  // todo atendente tem "CRM: editar" por padrão (AGENT_DEFAULT): sem sessão, nada
  assert.equal((await S.put(`/api/crm/opportunities/${o.id}`, { stage: 'ganho' })).status, 401, 'sem login não move');
  negado(await S.put(`/api/crm/opportunities/${o.id}`, { stage: 'ganho' }, outra), 'outra empresa não move');
  assert.equal(ok(await S.get('/api/crm/pipeline', vend)).list.find((x) => x.id === o.id).stage, 'perdido');
});

test('órgão = cliente PJ do CRM: migração aditiva, busca, validação, herança no contrato, desligar e isolamento', async () => {
  const d = S.dbx();
  try {
    for (const t of ['gov_bids', 'gov_contracts']) assert.ok(d.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === 'customer_id'), `${t}.customer_id`);
    assert.ok(d.prepare("SELECT 1 FROM schema_migrations WHERE id = '143_licitacao_orgao_cliente'").get());
  } finally { d.close(); }
  const pj = ok(await S.post('/api/crm/customers', { type: 'pj', name: 'Prefeitura Municipal de Teste 143', doc: '11222333000181', phone: '65988881432' }, adm));
  const pf = ok(await S.post('/api/crm/customers', { type: 'pf', name: 'Pessoa Física 143', doc: '52998224725' }, adm));
  const pjOutra = ok(await S.post('/api/crm/customers', { type: 'pj', name: 'Prefeitura da Outra 143' }, outra));

  // busca: só PJ ativos da empresa; só quem edita licitações
  const achou = ok(await S.get('/api/licitacoes/orgaos?q=Teste%20143', lcEdit)).list;
  assert.deepEqual(achou.map((x) => x.id), [pj.id]);
  assert.equal(ok(await S.get('/api/licitacoes/orgaos?q=11222333', lcEdit)).list[0]?.id, pj.id, 'busca pelo CNPJ');
  assert.equal(ok(await S.get('/api/licitacoes/orgaos?q=F%C3%ADsica%20143', lcEdit)).list.length, 0, 'PF não aparece');
  assert.equal(ok(await S.get('/api/licitacoes/orgaos?q=Outra%20143', lcEdit)).list.length, 0, 'outra empresa não aparece');
  negado(await S.get('/api/licitacoes/orgaos?q=Teste', lcLeitor), 'só ver licitações não busca no CRM');
  negado(await S.get('/api/licitacoes/orgaos?q=Teste', vend), 'sem licitações');

  // licitação ligada, com o texto vazio: o nome do cadastro vira o órgão
  const bid = ok(await S.post('/api/licitacoes/licitacoes', { customer_id: pj.id, modality: 'Pregão eletrônico', number: '143/2026', our: '1000,00' }, lcEdit));
  assert.equal(bid.customer_id, pj.id); assert.equal(bid.organ, pj.name); assert.equal(bid.customer.name, pj.name);
  assert.match(auditou('licitacao.criada', bid.id)[0].detail, new RegExp(`"cliente":${pj.id}`));
  // texto livre continua valendo sem cliente
  const livre = ok(await S.post('/api/licitacoes/licitacoes', { organ: 'Órgão sem cadastro 143' }, lcEdit));
  assert.equal(livre.customer_id, null); assert.equal(livre.customer, null);
  // validação
  const r1 = await S.post('/api/licitacoes/licitacoes', { customer_id: pf.id }, lcEdit);
  assert.equal(r1.status, 400); assert.equal(r1.body.code, 'CLIENTE_NAO_PJ');
  const r2 = await S.post('/api/licitacoes/licitacoes', { organ: 'x', customer_id: pjOutra.id }, lcEdit);
  assert.equal(r2.status, 404, 'cliente de outra empresa não liga');
  const r3 = await S.post('/api/licitacoes/licitacoes', { organ: 'x', customer_id: 'abc' }, lcEdit);
  assert.equal(r3.status, 400);
  negado(await S.post('/api/licitacoes/licitacoes', { organ: 'x', customer_id: pj.id }, lcLeitor), 'só leitura não cria');

  // contrato a partir da licitação herda o cliente; desligar volta ao texto livre (auditado)
  const con = ok(await S.post('/api/licitacoes/contratos', { bid_id: bid.id, number: '08/2026', start_date: '2026-03-01', end_date: '2027-02-28' }, lcEdit));
  assert.equal(con.customer_id, pj.id); assert.equal(con.customer.id, pj.id);
  const sem = ok(await S.put(`/api/licitacoes/contratos/${con.id}`, { customer_id: '' }, lcEdit));
  assert.equal(sem.customer_id, null); assert.equal(sem.organ, pj.name, 'o texto do órgão fica');
  assert.equal(auditou('contrato_publico.orgao_cliente', con.id).length, 1);
  ok(await S.put(`/api/licitacoes/contratos/${con.id}`, { customer_id: pj.id }, lcEdit));
  const liv2 = ok(await S.put(`/api/licitacoes/licitacoes/${livre.id}`, { customer_id: pj.id }, lcEdit));
  assert.equal(liv2.organ, 'Órgão sem cadastro 143', 'ligar não apaga o texto já escrito');
  assert.equal(auditou('licitacao.orgao_cliente', livre.id).length, 1);

  // bloco da ficha do cliente; outra empresa não vê
  const por = ok(await S.get(`/api/licitacoes/por-cliente/${pj.id}`, lcLeitor));
  assert.deepEqual(por.bids.map((x) => x.id).sort(), [bid.id, livre.id].sort());
  assert.deepEqual(por.contracts.map((x) => x.id), [con.id]);
  const porOutra = ok(await S.get(`/api/licitacoes/por-cliente/${pj.id}`, outra));
  assert.equal(porOutra.bids.length + porOutra.contracts.length, 0);
  negado(await S.get(`/api/licitacoes/por-cliente/${pj.id}`, vend), 'sem permissão de licitações');
  negado(await S.get(`/api/licitacoes/licitacoes/${bid.id}`, outra), 'licitação de outra empresa');
});

test('consentimento do formulário do CRM: passa pelo histórico com evidência (mesma função do Marketing)', async () => {
  const c = ok(await S.post('/api/crm/customers', { name: 'Consentimento 143', phone: '65988881433' }, vend));
  assert.equal(c.consent_marketing, 0);
  // conceder sem evidência: recusado e nada muda
  const r = await S.put(`/api/crm/customers/${c.id}`, { name: c.name, consent_marketing: true }, vend);
  assert.equal(r.status, 400); assert.equal(r.body.code, 'EVIDENCIA_OBRIGATORIA');
  assert.equal(ok(await S.get(`/api/crm/customers/${c.id}`, vend)).consent_marketing, 0);
  // com evidência: grava e registra no histórico do Marketing (equipe, com o texto)
  const ev = 'pediu pelo WhatsApp em 20/12 para receber promoções';
  const s1 = ok(await S.put(`/api/crm/customers/${c.id}`, { name: c.name, consent_marketing: true, consent_evidence: ev }, vend));
  assert.equal(s1.consent_marketing, 1);
  const h = ok(await S.get(`/api/marketing/consentimentos/${c.id}`, adm)).list;
  assert.equal(h.length, 1); assert.equal(h[0].action, 'concedido'); assert.equal(h[0].source, 'equipe'); assert.equal(h[0].evidence, ev);
  assert.equal(auditou('marketing.consentimento_concedido', c.id).length, 1);
  // salvar o formulário de novo sem mudar a caixa não cria registro repetido
  ok(await S.put(`/api/crm/customers/${c.id}`, { name: 'Consentimento 143 (editado)', consent_marketing: true }, vend));
  assert.equal(ok(await S.get(`/api/marketing/consentimentos/${c.id}`, adm)).list.length, 1);
  // retirar: registra a revogação (evidência opcional)
  const s2 = ok(await S.put(`/api/crm/customers/${c.id}`, { name: c.name, consent_marketing: false }, vend));
  assert.equal(s2.consent_marketing, 0);
  const h2 = ok(await S.get(`/api/marketing/consentimentos/${c.id}`, adm)).list;
  assert.equal(h2[0].action, 'revogado');
  // cadastro novo já com a autorização: precisa da evidência e entra no histórico
  const semEv = await S.post('/api/crm/customers', { name: 'Novo 143 sem evidência', consent_marketing: true }, vend);
  assert.equal(semEv.status, 400);
  const d = S.dbx();
  try { assert.equal(d.prepare("SELECT COUNT(*) FROM customers WHERE name = 'Novo 143 sem evidência'").pluck().get(), 0, 'nada criado sem evidência'); } finally { d.close(); }
  const novo = ok(await S.post('/api/crm/customers', { name: 'Novo 143', consent_marketing: 'on', consent_evidence: 'autorizou no balcão, ficha assinada' }, vend));
  assert.equal(novo.consent_marketing, 1);
  assert.equal(ok(await S.get(`/api/marketing/consentimentos/${novo.id}`, adm)).list[0].action, 'concedido');
  // sem login: não muda; outra empresa: não acha
  assert.equal((await S.put(`/api/crm/customers/${c.id}`, { consent_marketing: true, consent_evidence: ev })).status, 401);
  negado(await S.put(`/api/crm/customers/${c.id}`, { consent_marketing: true, consent_evidence: ev }, outra));
});
