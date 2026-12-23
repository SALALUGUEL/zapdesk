// Frente 211 (P-206g) — o selo "🔒 Sem acesso" / "✅ Você tem acesso" do Manual confere com as permissões REAIS da
// atendente padrão (usuária comum, sem nenhuma permissão a mais). Antes isso era conferido por um roteiro avulso (frente
// 206: 278 capítulos, nenhuma divergência); agora fica no repositório.
//
// O selo é decidido na tela (função temAcesso de public/manual.js) com o que GET /api/me e GET /api/manual/indice
// devolvem. Este teste usa a PRÓPRIA função da tela (lida do arquivo) com as respostas do servidor de verdade e compara,
// capítulo por capítulo, com:
//   1. a conta que o servidor faz em cada rota (can() de src/core/permissions.js) para aquela usuária; e
//   2. o que o servidor responde de fato (200 ou 403) na rota principal de cada módulo e de alguns capítulos.
// Sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { subirServidor } from './apoio-servidor.js';
import { can, PERMISSIONS, userPermissions } from '../src/core/permissions.js';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-211d-'));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36';
let child, base;
const sessao = {};
const get = async (u, quem) => { const r = await fetch(base + u, { headers: { 'user-agent': UA, cookie: sessao[quem] } }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
async function entrar(username, password) {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA }, body: JSON.stringify({ username, password, adiar: true }) });
  assert.equal(r.status, 200, `${username}: ${await r.text()}`);
  return (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
}

/** A função temAcesso da TELA, tirada de public/manual.js (a mesma que desenha o selo). `eu` devolve a resposta de /api/me. */
function seloDaTela(me) {
  const js = fs.readFileSync(path.join(RAIZ, 'public', 'manual.js'), 'utf8');
  const m = js.match(/function temAcesso\(a\) \{[\s\S]*?\n  \}/);
  assert.ok(m, 'achou a função temAcesso em public/manual.js');
  return new Function('eu', `${m[0]}; return temAcesso;`)(() => me);
}
const capitulos = (indice) => indice.modulos.flatMap((m) => m.capitulos.map((c) => ({ mod: m, cap: c, nome: `${m.id}/${c.id}` })));

before(async () => {
  ({ child, base } = await subirServidor({ env: { ...process.env, DATA_DIR: dataDir, DOCS_ENCRYPTION_KEY: '', ZAPDESK_2FA_EMERGENCIA_OFF: '1' } }));
  const d = new Database(path.join(dataDir, 'zapdesk.db'));
  // atendente padrão: perfil comum ("agent"), sem setor especial e SEM permissão avulsa
  d.prepare("INSERT INTO users (name, username, password_hash, role, company_id, permissions) VALUES ('Ana Atendente', 'ana.atendente', ?, 'agent', 1, '[]')").run(bcrypt.hashSync('Atendente@211', 4));
  d.prepare("INSERT INTO users (name, username, password_hash, role, company_id) VALUES ('Adm Teste', 'adm.211', ?, 'admin', 1)").run(bcrypt.hashSync('Admin@211x', 4));
  d.close();
  sessao.ana = await entrar('ana.atendente', 'Atendente@211');
  sessao.adm = await entrar('adm.211', 'Admin@211x');
});
after(() => { if (child && child.exitCode == null) child.kill('SIGTERM'); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('P-206g: as permissões que a tela recebe (/api/me) são as que o servidor usa nas rotas', async () => {
  const me = (await get('/api/me', 'ana')).body;
  assert.equal(me.role, 'agent');
  const doServidor = [...userPermissions({ role: 'agent', permissions: '[]' })].sort();
  assert.deepEqual([...me.permissions].sort(), doServidor, 'GET /api/me devolve exatamente as permissões do perfil');
  assert.ok(!me.permissions.includes('financeiro.ver') && me.permissions.includes('reservas.ver'), 'atendente padrão: vê reservas, não vê o Financeiro');
});

test('P-206g: capítulo por capítulo, o selo da tela = a conta do servidor para a atendente padrão', async () => {
  const me = (await get('/api/me', 'ana')).body;
  const indice = (await get('/api/manual/indice', 'ana')).body;
  const temAcesso = seloDaTela(me);
  const ator = { type: 'user', user: { id: me.id, role: 'agent', company_id: 1, permissions: '[]' } };
  const lista = capitulos(indice);
  assert.ok(lista.length >= 270, `o Manual tem ${lista.length} capítulos`);
  const divergencias = []; const semPermissao = []; let sem = 0;
  for (const { mod, cap, nome } of lista) {
    for (const a of [mod.acesso, cap.acesso]) for (const p of a?.perms || []) if (!PERMISSIONS[p]) semPermissao.push(`${nome}: ${p}`);
    const a = cap.acesso;
    const selo = temAcesso(a);
    const real = !a || a.todos ? true : a.admin ? false : (a.perms || []).some((p) => can(ator, p));
    if (selo !== real) divergencias.push(`${nome}: selo ${selo ? 'com acesso' : 'sem acesso'}, servidor ${real ? 'permite' : 'nega'}`);
    if (!selo) sem += 1;
    // selo do módulo (cadeado no índice)
    const mSelo = temAcesso(mod.acesso); const ma = mod.acesso;
    const mReal = !ma || ma.todos ? true : ma.admin ? false : (ma.perms || []).some((p) => can(ator, p));
    if (mSelo !== mReal) divergencias.push(`${mod.id} (módulo): selo ${mSelo}, servidor ${mReal}`);
  }
  assert.deepEqual(semPermissao, [], 'permissão citada no Manual que não existe no servidor (o selo ficaria "sem acesso" para todos)');
  assert.deepEqual(divergencias, [], 'selo diferente da permissão real');
  assert.ok(sem > 100 && sem < lista.length, `a atendente padrão vê "Sem acesso" em ${sem} de ${lista.length} capítulos`);
});

// Rota principal (de leitura) de cada módulo e de alguns capítulos: o que o servidor responde de verdade.
const ROTAS = {
  solicitacoes: '/api/portal/requests', comercial: '/api/lion/reservations', clientes: '/api/crm/customers', marketing: '/api/marketing/meta',
  disparos: '/api/broadcasts', licitacoes: '/api/licitacoes/meta', fleet: '/api/fleet-master/meta', frota: '/api/frota/veiculos', compras: '/api/compras/meta',
  patrimonio: '/api/patrimonio/meta', 'cadastros-locavia': '/api/locavia-186/meta', financeiro: '/api/financeiro/lancamentos', faturamento: '/api/faturamento/faturas',
  despesas: '/api/financas/despesas', contabilidade: '/api/contabil/meta', fiscal: '/api/fiscal/meta', 'orcamento-bi': '/api/orcamento/meta', rh: '/api/rh/meta',
  qualidade: '/api/qualidade/meta', tarefas: '/api/tarefas', diretoria: '/api/diretoria/painel', alcadas: '/api/alcadas/regras', governanca: '/api/governanca/meta',
  juridico: '/api/juridico/meta', compliance: '/api/compliance/meta', integracoes: '/api/integracoes', licenciados: '/api/licenciamento/meta', documentos: '/api/ged/meta',
  migracao: '/api/migracao/meta', email: '/api/email/contas',
  'compliance/integridade': '/api/integridade', 'qualidade/indicadores': '/api/qualidade/indicadores', 'orcamento-bi/indicadores': '/api/bi/indicadores',
  'orcamento-bi/relatorios': '/api/orcamento/relatorios', 'orcamento-bi/relatorios-salvos': '/api/bi/salvos', 'frota/multas': '/api/frota/multas',
  'governanca/reunioes': '/api/governanca/reunioes',
};

test('P-206g: o selo bate com o que o servidor responde (200 ou 403) na rota de cada módulo — atendente padrão', async () => {
  const me = (await get('/api/me', 'ana')).body;
  const indice = (await get('/api/manual/indice', 'ana')).body;
  const temAcesso = seloDaTela(me);
  const divergencias = []; let negados = 0; let liberados = 0;
  for (const [chave, rota] of Object.entries(ROTAS)) {
    const [modId, capId] = chave.split('/');
    const mod = indice.modulos.find((m) => m.id === modId);
    assert.ok(mod, `módulo ${modId} existe no Manual`);
    const alvo = capId ? mod.capitulos.find((c) => c.id === capId) : mod;
    assert.ok(alvo, `capítulo ${chave} existe no Manual`);
    const selo = temAcesso(alvo.acesso);
    const r = await get(rota, 'ana');
    assert.ok([200, 403].includes(r.status), `${rota}: resposta ${r.status}`);
    if (selo !== (r.status === 200)) divergencias.push(`${chave}: selo ${selo ? 'com acesso' : 'sem acesso'}, ${rota} respondeu ${r.status}`);
    if (r.status === 403) negados += 1; else liberados += 1;
  }
  assert.deepEqual(divergencias, []);
  assert.ok(negados >= 20 && liberados >= 8, `conferidos: ${liberados} liberados e ${negados} negados`);
});

test('P-206g: o administrador não vê "Sem acesso" em nenhum capítulo e abre todas as rotas conferidas', async () => {
  const me = (await get('/api/me', 'adm')).body;
  const indice = (await get('/api/manual/indice', 'adm')).body;
  const temAcesso = seloDaTela(me);
  assert.deepEqual(capitulos(indice).filter(({ mod, cap }) => !temAcesso(cap.acesso) || !temAcesso(mod.acesso)).map((x) => x.nome), []);
  for (const rota of Object.values(ROTAS)) assert.equal((await get(rota, 'adm')).status, 200, rota);
});

test('P-206g: sem login a tela não tem como decidir — e o Manual não é servido', async () => {
  assert.equal(seloDaTela(null)({ perms: ['frota.ver'] }), false);
  const r = await fetch(`${base}/api/manual/indice`, { headers: { 'user-agent': UA } });
  assert.equal(r.status, 401);
});
