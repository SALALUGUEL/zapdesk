// Frente 222 — P-221c e P-220a:
//   - a procura de Conversas ignora acento no nome, na empresa, na última mensagem e na etiqueta (telefone continua igual);
//   - os tipos de decisão que outros módulos registram na fila das Alçadas (Marketing: desconto de cupom e benefício de
//     indicação) avisam quando têm mais pendências do que a fila olha;
//   - as listas de escolha do Jurídico (cliente e colaborador da parte) procuram o nome sem acento;
//   - as telas das 28 listas da P-221a mostram o aviso pelo ajudante de sempre.
// Servidor de verdade (127.0.0.1), HTTP com cookie; dados fictícios. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { subir, ok, nowS, isoDay } from './e2e-servidor.js';

let S, adm;
const t = nowS();
const hoje = isoDay(t);
const banco = (f) => { const d = S.dbx(); try { return f(d); } finally { d.close(); } };
function encher(d, tabela, n, fixos = () => ({})) {
  const cols = d.prepare(`PRAGMA table_info(${tabela})`).all();
  assert.ok(cols.length, `tabela ${tabela} não existe`);
  const nomes = new Set(cols.map((c) => c.name));
  const neutro = (c) => (/_at$/.test(c.name) ? t : /date|_due$/.test(c.name) ? hoje : /_json$/.test(c.name) ? '{}' : /INT|REAL|NUM/i.test(c.type) ? 1 : 'x');
  const ids = [];
  d.transaction(() => {
    for (let i = 1; i <= n; i++) {
      const v = { ...(nomes.has('company_id') ? { company_id: 1 } : {}), ...fixos(i) };
      for (const c of cols) if (c.notnull && c.dflt_value == null && !c.pk && !(c.name in v)) v[c.name] = neutro(c);
      const k = Object.keys(v);
      for (const nome of k) assert.ok(nomes.has(nome), `${tabela} não tem a coluna ${nome}`);
      ids.push(Number(d.prepare(`INSERT INTO ${tabela} (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`).run(...k.map((x) => v[x])).lastInsertRowid));
    }
  })();
  return ids;
}

before(async () => { S = await subir('222-b'); adm = await S.login('admin', 'admin123'); });
after(async () => { await S?.stop(); });

test('222 (P-221c): Conversas — a procura ignora acento e maiúsculas (ANTES: "joao" não achava "João")', async () => {
  banco((d) => {
    const chat = (n, extra) => encher(d, 'chats', 1, () => ({ id: `556599${String(1000000 + n)}@c.us`, phone: `556599${String(1000000 + n)}`, status: 'fila', last_message: 'olá', last_at: t - n, unread: 0, ...extra }));
    chat(1, { name: 'João Açaí Fictício' });
    chat(2, { name: 'Contato sem nada', company: 'Transportes São Lourenço Fictícia' });
    chat(3, { name: 'Outro contato', last_message: 'Preciso de uma cotação amanhã' });
    chat(4, { name: 'MARIA CONCEIÇÃO FICTÍCIA' });
    chat(5, { name: 'Sem relação' });
    const tag = encher(d, 'tags', 1, () => ({ name: 'Locação mensal fictícia' }))[0];
    d.prepare('INSERT INTO chat_tags (chat_id, tag_id) VALUES (?, ?)').run('5565991000005@c.us', tag);
  });
  const nomes = async (q) => ok(await S.get(`/api/chats?filter=fila&q=${encodeURIComponent(q)}`, adm)).chats.map((c) => c.name).sort();
  assert.deepEqual(await nomes('joao acai'), ['João Açaí Fictício'], 'ANTES: nenhuma — nome com acento');
  assert.deepEqual(await nomes('JOÃO'), ['João Açaí Fictício'], 'com acento e em maiúsculas também acha');
  assert.deepEqual(await nomes('sao lourenco'), ['Contato sem nada'], 'ANTES: nenhuma — empresa');
  assert.deepEqual(await nomes('cotacao'), ['Outro contato'], 'ANTES: nenhuma — última mensagem');
  assert.deepEqual(await nomes('conceicao'), ['MARIA CONCEIÇÃO FICTÍCIA'], 'ANTES: nenhuma — maiúscula acentuada');
  assert.deepEqual(await nomes('locacao mensal'), ['Sem relação'], 'ANTES: nenhuma — etiqueta');
  assert.deepEqual(await nomes('5565991000003'), ['Outro contato'], 'telefone continua funcionando');
  assert.deepEqual(await nomes('Outro contato'), ['Outro contato'], 'nome exato continua funcionando');
  assert.deepEqual(await nomes('nao existe isto'), [], 'o que não existe continua sem resultado');
  const r = ok(await S.get('/api/chats?filter=fila&q=joao', adm));
  assert.deepEqual([r.total, r.limite, r.cortada], [1, 300, false], 'a contagem usa o mesmo filtro');
});

test('222 (P-221c): fila das Alçadas — os tipos registrados pelo Marketing avisam o corte (ANTES: sem aviso)', async () => {
  const antes = ok(await S.get('/api/alcadas/fila', adm));
  assert.equal(antes.cortada, false, 'fila pequena: sem aviso');
  banco((d) => {
    const cupom = encher(d, 'mkt_coupons', 1, () => ({ code: 'FICT222' }))[0];
    encher(d, 'mkt_coupon_uses', 501, (i) => ({ coupon_id: cupom, status: 'sugerido', discount_cents: 1000, created_by: 1, created_at: t - i }));
  });
  const a = ok(await S.get('/api/alcadas/fila', adm));
  assert.deepEqual([a.total, a.limite, a.cortada], [null, 500, true], 'ANTES: cortada = false com 501 descontos esperando');
  assert.equal(a.origens.length, 1, 'diz qual origem tem mais itens');
  assert.match(a.origens[0], /cupom/i);
  banco((d) => encher(d, 'mkt_referrals', 501, (i) => ({ status: 'convertido', benefit_kind: 'valor', benefit_cents: 1000, created_by: 1, created_at: t - i })));
  const b = ok(await S.get('/api/alcadas/fila', adm));
  assert.equal(b.origens.length, 2, 'indicações também avisam');
});

test('222 (P-220a): Jurídico — as listas de escolha (cliente e colaborador da parte) procuram sem acento', async () => {
  banco((d) => {
    encher(d, 'customers', 1, () => ({ name: 'Antônio Gonçalves Fictício', type: 'pf', doc: '52998224725', anonymized_at: null }));
    encher(d, 'hr_employees', 1, () => ({ name: 'Érica Simões Fictícia', status: 'ativo' }));
  });
  const busca = async (tipo, q) => ok(await S.get(`/api/juridico/buscar?tipo=${tipo}&q=${encodeURIComponent(q)}`, adm)).list.map((x) => x.label);
  assert.deepEqual(await busca('cliente', 'antonio goncalves'), ['Antônio Gonçalves Fictício · 529.982.247-25'], 'ANTES: nenhum — nome com acento');
  assert.deepEqual(await busca('cliente', 'ANTÔNIO'), ['Antônio Gonçalves Fictício · 529.982.247-25']);
  assert.deepEqual(await busca('cliente', '529982'), ['Antônio Gonçalves Fictício · 529.982.247-25'], 'CPF continua funcionando');
  assert.deepEqual(await busca('colaborador', 'erica simoes'), ['Érica Simões Fictícia'], 'ANTES: nenhum');
  assert.deepEqual(await busca('colaborador', 'zzz'), []);
  assert.equal((await S.get('/api/juridico/buscar?tipo=cliente&q=a')).status, 401, 'sem sessão não procura');
});

test('222 (P-221a): as telas mostram o aviso pelo mesmo ajudante da 215', { skip: !fs.existsSync(new URL('../public/app.js', import.meta.url)) }, () => {
  const ler = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const esperado = {
    'contratos-extra.js': ["'contratos'"], 'frente174.js': ["'condutores'"], 'fin-rotinas.js': ["'propostas'", "'reajustes decididos'"], 'patrimonio-170.js': ["'contratos de alienação'"],
    'assistencia.js': ["'pedidos'"], 'locavia-186.js': ["'ocorrências'", "'infrações'", "'contratos'"],
    'locavia-187.js': ["'fechamentos'", "'ordens de serviço em andamento'", "'ordens de serviço'", "'reaberturas'", "'medições'"],
    'marketing.js': ["'origens'"], 'app.js': ["'disparos'", "'destinatários'"], 'compras.js': ["'fornecedores'"], 'juridico.js': ["'feriados e suspensões'"], 'juridico-gestao.js': ["'clientes'"],
    'rh-gestao.js': ["'ciclos'", "'colaboradores'", "'férias coletivas'", "'fechamentos'"],
  };
  for (const [arq, nomes] of Object.entries(esperado)) {
    const txt = ler(arq);
    for (const nome of nomes) assert.match(txt, new RegExp(`avisoTeto(Html)?(\\?\\.)?\\([^\\n]{1,200}, ${nome}, `), `${arq}: aviso de ${nome}`);
  }
  assert.match(ler('cadastros-169.js'), /condR\?\.cortada/, 'Tabelas e regras: a lista curta de condutores diz quando há mais');
  assert.match(ler('marketing.js'), /pending_corte\?\.cortada/, 'Origens: pedidos sem origem dizem quantos pedidos foram olhados');
});

test('222: a tabela da frente 221 foi fechada no documento do ensaio e os tempos estão no de desempenho', { skip: !fs.existsSync(new URL('../docs/ENSAIO-CARGA-212.md', import.meta.url)) }, () => {
  const ensaio = fs.readFileSync(new URL('../docs/ENSAIO-CARGA-212.md', import.meta.url), 'utf8');
  assert.match(ensaio, /### Frente 222 — fecha a P-221a/);
  const sec = ensaio.slice(ensaio.indexOf('### Frente 222 — fecha a P-221a'));
  assert.ok(!/\| ainda falta \|/.test(sec.slice(0, sec.indexOf('\n### ', 5) > 0 ? sec.indexOf('\n### ', 5) : undefined)), 'nenhuma linha "ainda falta" na tabela da frente 222');
  const des = fs.readFileSync(new URL('../docs/DESEMPENHO-216.md', import.meta.url), 'utf8');
  assert.match(des, /## Frente 222/);
});
