// Frente 201 — tirar da tela o que ainda aparecia em "linguagem de sistema" (P-200b, c, d, e). Só apresentação: nada do que
// é gravado muda. Cada teste falha sem a correção. Dados FICTÍCIOS.
//  1. Auditoria (P-200b): a consulta e a exportação trazem a ação com nome de tela, o registro com nome comum e o detalhe
//     em "Campo: valor" (dd/mm/aaaa hh:mm de Cuiabá, R$, sim/não); o texto técnico continua disponível e o que está
//     gravado não muda; os filtros de sempre continuam valendo; nenhuma ação conhecida sai como código cru.
//  2. Telefone (P-200c): formatador único (public/formato-201.js) usado pelas telas e pela busca global.
//  3. Códigos internos (P-200d): "rent_fechamento" na Contabilidade, nomes de tabela na nota do Lion, "aguardando_qr" na
//     Transmissão, competência fiscal "AAAA-MM", nome da permissão no lugar do código.
//  4. Padrão de pergunta (P-200e): tipo data+hora no dsPrompt (compatível), usado em prorrogar e trocar de categoria;
//     a estrela do hub de relatórios reflete o favorito aberto.
// Lê só public/, src/ e test/ (o que existe na imagem do servidor). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-201-'));

let db, server, base, L, audit;
const U = (id, role, perms = '[]') => ({ id, name: `Pessoa Ficticia ${id}`, role, company_id: 1, permissions: perms });
const admin = U(1, 'admin');
const semAcesso = U(2, 'agent', '["crm.ver"]');
const ler = (f) => fs.readFileSync(f, 'utf8');
const SUBLINHADO = /\b[a-z0-9]+_[a-z0-9_]+\b/;
/** Carrega public/formato-201.js como o navegador carrega (janela própria) e devolve as funções. */
const formatadores = () => { const w = {}; vm.runInNewContext(ler('public/formato-201.js'), { window: w, String, Number, RegExp }); return w; };

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  ({ audit } = await import('../src/core/tenancy.js'));
  L = await import('../src/core/auditoria-leitura.js');
  for (const u of [admin, semAcesso]) db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, 1, ?)").run(u.id, u.name, `u201-${u.id}`, u.role, u.permissions);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { req.user = Number(req.headers['x-quem']) === 2 ? semAcesso : admin; next(); };
  app.use('/api/seguranca', (await import('../src/seguranca.js')).segurancaRouter({ auth }));
  app.use('/api/busca', (await import('../src/busca-global.js')).buscaRouter({ auth }));
  app.use('/api/contabil', (await import('../src/contabilidade.js')).contabilRouter({ auth }));
  await new Promise((ok) => { server = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });
const call = async (method, url, body, quem = 1) => {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'x-quem': String(quem) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* CSV */ }
  return { status: res.status, text, body: json };
};

// ============================================================================ 1
test('201/1 (P-200b): auditoria em leitura comum — ação com nome de tela, detalhe "Campo: valor", o gravado não muda', async () => {
  const detalhe = { amount_cents: 198000, due_date: '2026-12-19', cobranca: true, active: 0, status: 'aguardando_qr', pct: 20, criado_at: 1798214400, antes: { fds_pct: 15, dias_semana: [0, 6] }, username: 'ana.atendente' };
  audit(1, { type: 'user', id: 1 }, 'financeiro.lancamento', 'fin_entry', 77, detalhe);
  audit(1, { type: 'system' }, 'modulo_novo.coisa_nunca_vista', 'tabela_qualquer_nova', 5, { campo_sem_rotulo: 'valor_interno_x' });
  const gravado = db.prepare("SELECT action, entity, detail FROM audit_log WHERE action = 'financeiro.lancamento' ORDER BY id DESC").get();
  assert.equal(gravado.detail, JSON.stringify(detalhe), 'o que é gravado na auditoria continua igual');

  const r = await call('GET', '/api/seguranca/auditoria?acao=financeiro.lancamento');
  assert.equal(r.status, 200, r.text);
  const a = r.body.list[0];
  // campos técnicos intactos (filtros, integrações e os testes antigos dependem deles)
  assert.equal(a.action, 'financeiro.lancamento'); assert.equal(a.entity, 'fin_entry'); assert.equal(a.detail, JSON.stringify(detalhe));
  // leitura comum acrescentada
  assert.equal(a.action_label, 'Financeiro · Lançamento criado');
  assert.equal(a.entity_label, 'Lançamento financeiro');
  assert.match(a.quando, /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/, 'data e hora em dd/mm/aaaa hh:mm, sem segundos');
  const it = Object.fromEntries(a.detail_itens.map((i) => [i.rotulo, i.valor]));
  assert.equal(it.Valor.replace(/\u00a0/g, ' '), 'R$ 1.980,00');
  assert.equal(it.Vencimento, '19/12/2026');
  assert.equal(it['Gera cobrança'], 'Sim');
  assert.equal(it.Ativo, 'Não');
  assert.equal(it['Situação'], 'Aguardando leitura do QR Code');
  assert.equal(it.Percentual, '20%');
  assert.equal(it['Criado em'], '25/12/2026 12:00', 'momento gravado em segundos vira dd/mm/aaaa hh:mm no horário de Cuiabá');
  assert.equal(it.Antes, 'Acréscimo de fim de semana: 15%; Dias da semana: domingo, sábado');
  assert.equal(it['Usuário'], 'ana.atendente', 'nome de usuário não é reescrito');
  const lido = a.detail_itens.map((i) => `${i.rotulo}: ${i.valor}`).join(' | ').replace('ana.atendente', '');
  assert.doesNotMatch(lido, SUBLINHADO); assert.doesNotMatch(lido, /\d{4}-\d{2}-\d{2}|[{}"]/);

  // ação e registro sem nome cadastrado: texto legível derivado, nunca o código cru
  const d = (await call('GET', '/api/seguranca/auditoria?acao=coisa_nunca_vista')).body.list[0];
  assert.equal(d.action_label, 'Modulo novo · Coisa nunca vista');
  assert.equal(d.entity_label, 'Tabela qualquer nova');
  assert.deepEqual(d.detail_itens, [{ rotulo: 'Campo sem rotulo', valor: 'Valor interno x' }]);

  // filtros de sempre continuam valendo (código do módulo, entidade técnica, nº)
  assert.equal((await call('GET', '/api/seguranca/auditoria?entidade=fin_entry&entidade_id=77')).body.total, 1);
  assert.equal((await call('GET', '/api/seguranca/auditoria?acao=financeiro')).body.list.every((x) => x.action.startsWith('financeiro')), true);
  const f = (await call('GET', '/api/seguranca/auditoria/filtros')).body;
  assert.ok(f.acoes.includes('financeiro') && f.entidades.includes('fin_entry'), 'as listas técnicas dos filtros continuam iguais');
  assert.equal(f.acoes_label.financeiro, 'Financeiro'); assert.equal(f.entidades_label.fin_entry, 'Lançamento financeiro');
  // quem não tem a permissão continua sem ver
  assert.equal((await call('GET', '/api/seguranca/auditoria', null, 2)).status, 403);
});

test('201/1 (P-200b): exportação ganha as colunas legíveis e mantém as técnicas', async () => {
  const r = await call('GET', '/api/seguranca/auditoria/exportar?acao=financeiro.lancamento');
  assert.equal(r.status, 200);
  const [cab, linha] = r.text.replace(/^\ufeff/, '').split('\r\n');
  assert.equal(cab, '"Quando (Cuiabá)";"Quem";"Tipo de ator";"Ação";"Registro";"Nº do registro";"Detalhe";"Ação (código técnico)";"Registro (código técnico)";"Detalhe (técnico)"');
  const c = linha.slice(1, -1).split('";"');
  assert.match(c[0], /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
  assert.equal(c[3], 'Financeiro · Lançamento criado'); assert.equal(c[4], 'Lançamento financeiro'); assert.equal(c[5], '77');
  assert.match(c[6], /Valor: R\$\s1\.980,00; Vencimento: 19\/12\/2026; Gera cobrança: Sim/);
  assert.equal(c[7], 'financeiro.lancamento'); assert.equal(c[8], 'fin_entry');
  assert.match(c[9], /""amount_cents"":198000/, 'a coluna técnica traz o detalhe como foi gravado');
  // a exportação continua registrada na própria auditoria
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'seguranca.auditoria_exportada'").get());
});

test('201/1 (P-200b): nenhuma ação que o código registra sai como código cru; a tela mostra o rótulo e recolhe o técnico', () => {
  // todas as ações "modulo.algo" que aparecem em chamadas de auditoria no código
  const acoes = new Set();
  const varrer = (dir) => { for (const n of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, n.name); if (n.isDirectory()) varrer(p); else if (n.name.endsWith('.js')) for (const m of ler(p).matchAll(/audit[A-Za-z]*\([^'\n]{0,90}'([a-z0-9_]+\.[a-z0-9_.]+)'/g)) acoes.add(m[1]); } };
  varrer('src');
  assert.ok(acoes.size > 200, `ações encontradas no código: ${acoes.size}`);
  for (const a of acoes) {
    const r = L.acaoLegivel(a);
    assert.ok(r && r !== a && !/_/.test(r) && !/[a-z]\.[a-z]/.test(r), `ação ${a} → "${r}"`);
    assert.match(r, /^[A-ZÀ-Ú0-9]/, `ação ${a} começa com maiúscula: "${r}"`);
  }
  assert.equal(L.acaoLegivel('frota.vistoria_assinada'), 'Frota · Vistoria assinada');
  assert.equal(L.acaoLegivel('rh.ferias_aprovacao'), 'Pessoas (RH) · Férias aprovação');
  assert.deepEqual(L.detalheItens('texto solto do registro'), [{ rotulo: 'Detalhe', valor: 'texto solto do registro' }]);
  assert.deepEqual(L.detalheItens(null), []);
  // tela: rótulo no lugar do código, detalhe em lista e o técnico só dentro de "Ver detalhe técnico"
  const tela = ler('public/seguranca.js');
  assert.match(tela, /<b>\$\{esc\(a\.action_label \|\| 'Registro'\)\}<\/b>/);
  assert.match(tela, /<details class="aud-tec"><summary>Ver detalhe técnico<\/summary>/);
  assert.doesNotMatch(tela, /<td><code>\$\{esc\(a\.action\)\}<\/code><\/td>/, 'a ação não aparece mais como código na coluna');
  assert.doesNotMatch(tela, /esc\(String\(a\.detail \|\| ''\)\.slice\(0, 300\)\)/, 'o JSON não é mais o texto da coluna Detalhe');
  const fora = tela.slice(tela.indexOf('const detalhe = (a) =>'), tela.indexOf("$('#audList').querySelectorAll('[data-aud-pg]')")).replace(/<details class="aud-tec">[\s\S]*?<\/details>/, '');
  assert.doesNotMatch(fora, /esc\(a\.action\)|esc\(a\.entity\b|a\.detail\)/, 'fora do recolhido não há código, tabela nem JSON');
  // o filtro "Ação contém" aceita o nome do módulo e manda o código de sempre
  assert.match(tela, /q\.acao = audAcaoCodigo\(q\.acao, fc\)/);
});

// ============================================================================ 2
test('201/2 (P-200c): formatador único de telefone — máscara brasileira; estrangeiro ou fora do padrão fica como está', () => {
  const { fmtTel } = formatadores();
  assert.equal(fmtTel('5565999990105'), '(65) 99999-0105');
  assert.equal(fmtTel('65999990105'), '(65) 99999-0105');
  assert.equal(fmtTel('556533221100'), '(65) 3322-1100');
  assert.equal(fmtTel('+55 65 99999-0105'), '(65) 99999-0105');
  assert.equal(fmtTel('(65) 99999-0105'), '(65) 99999-0105', 'já formatado não muda');
  assert.equal(fmtTel(5565999990105), '(65) 99999-0105');
  for (const cru of ['+1 202 555 0100', '12025550100', '351912345678', '0800 123 4567', 'ramal 12', '99999-0105', '5565', '556599999010599']) assert.equal(fmtTel(cru), cru, `"${cru}" fica como está`);
  assert.equal(fmtTel(''), ''); assert.equal(fmtTel(null), ''); assert.equal(fmtTel(undefined), '');
});

test('201/2 (P-200c): busca global, Cadastros LOCAVIA › Pessoas e detalhe do pedido usam o formatador (o gravado não muda)', async () => {
  db.prepare("INSERT INTO customers (company_id, type, name, doc, phone, city, created_at, updated_at) VALUES (1, 'pf', 'Cliente Ficticio Telefone', '52998224725', '5565999990105', 'Cuiabá', 1, 1)").run();
  const r = await call('GET', '/api/busca?q=Ficticio%20Telefone');
  assert.equal(r.status, 200, r.text);
  const item = r.body.grupos.find((g) => g.id === 'clientes').itens[0];
  assert.match(item.sub, /\(65\) 99999-0105/); assert.doesNotMatch(item.sub, /5565999990105/);
  // continua achando pelos dígitos, e o cadastro guarda o número como antes
  assert.ok((await call('GET', '/api/busca?q=65999990105')).body.grupos.some((g) => g.id === 'clientes'));
  assert.equal(db.prepare("SELECT phone FROM customers WHERE name = 'Cliente Ficticio Telefone'").get().phone, '5565999990105');
  // telas
  assert.match(ler('public/locavia-186.js'), /c\[0\] === 'phone' \? fmtTel\(x\[c\[0\]\]\) : x\[c\[0\]\]/);
  const app = ler('public/app.js');
  assert.match(app, /esc\(fmtTel\(d\.customer_phone\) \|\| 'sem telefone'\)/, 'detalhe do pedido');
  assert.match(app, /<small class="muted">\$\{esc\(fmtTel\(x\.customer_phone\)\)\}<\/small>/, 'lista de pedidos');
  // varredura: nenhum telefone é escrito cru no texto de uma tela (campo de formulário e atributo continuam com o número)
  const cru = /(?<![="'(:])\$\{(?:esc|E)\((?:[a-z]\.)?(?:[a-z_]*phone|telefone)(?: \|\| '[^']*')?\)\}/g;
  for (const n of fs.readdirSync('public').filter((x) => x.endsWith('.js'))) {
    const sobras = [...ler(path.join('public', n)).matchAll(cru)].map((m) => m[0]);
    assert.deepEqual(sobras, [], `${n} ainda escreve telefone sem máscara: ${sobras.join(' ')}`);
  }
  // o arquivo é carregado pelo painel antes dos módulos, com o controle de versão do servidor
  const html = ler('public/index.html');
  assert.ok(html.indexOf('src="/formato-201.js"') > 0 && html.indexOf('src="/formato-201.js"') < html.indexOf('src="/flow-editor.js"'));
  assert.match(ler('src/server.js'), /\.replace\('src="\/formato-201\.js"', `src="\/formato-201\.js\?v=\$\{BUILD\}"`\)/);
});

// ============================================================================ 3
test('201/3 (P-200d): Contabilidade não mostra "rent_fechamento"; origem sem nome nunca sai como código', async () => {
  db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, description, amount_cents, due_date, status, source, created_at, updated_at) VALUES
    (1, 'cliente', '52998224725', 'Fechamento ficticio', 1000, '2026-12-20', 'aberto', 'rent_fechamento', 1, 1), (1, 'cliente', '52998224725', 'Origem nova ficticia', 1000, '2026-12-20', 'aberto', 'origem_inedita', 1, 1)`).run();
  const r = await call('GET', '/api/contabil/de-para');
  assert.equal(r.status, 200, r.text);
  const rotulos = r.body.fin.map((x) => x.label);
  assert.ok(rotulos.includes('A receber · origem Fechamento de locação'), rotulos.join(' | '));
  assert.ok(rotulos.includes('A receber · origem Origem inedita'));
  for (const l of rotulos) assert.doesNotMatch(l, SUBLINHADO, l);
  assert.ok(r.body.fin.some((x) => x.key === 'fin:cliente:rent_fechamento'), 'a chave da regra (o que é gravado) continua a mesma');
});

test('201/3 (P-200d): nota do Lion, Transmissão, competência fiscal e nome da permissão', () => {
  assert.doesNotMatch(ler('public/lion-gestao.js').replace(/^\s*\/\/.*$/gm, ''), /lion_assist_log|lion_routings/, 'a nota do Lion não cita nomes de tabela');
  // Transmissão: a situação do WhatsApp vem por extenso (código real de public/app.js)
  const app = ler('public/app.js');
  const sit = vm.runInNewContext(`${app.match(/const WA_SITUACAO = \{[^\n]*\};/)[0]} WA_SITUACAO`);
  assert.equal(sit.aguardando_qr, 'aguardando a leitura do QR Code');
  assert.match(app, /esc\(WA_SITUACAO\[e\.whatsapp\] \|\| String\(e\.whatsapp \|\| 'desconectado'\)\.replace\(\/_\/g, ' '\)\)/);
  assert.doesNotMatch(app, /'🔴 ' \+ esc\(e\.whatsapp\)/);
  // Fiscal: sugere e aceita mm/aaaa e "1º trimestre de aaaa"; o formato antigo continua válido
  const { fiscalCompIso, fiscalCompBr, permNome } = formatadores();
  assert.equal(fiscalCompIso('11/2026'), '2026-11'); assert.equal(fiscalCompIso('3/2026'), '2026-03');
  assert.equal(fiscalCompIso('1º trimestre de 2026'), '2026-T1'); assert.equal(fiscalCompIso('4o trimestre 2026'), '2026-T4'); assert.equal(fiscalCompIso('T2/2026'), '2026-T2');
  assert.equal(fiscalCompIso('2026-11'), '2026-11'); assert.equal(fiscalCompIso('2026-T1'), '2026-T1'); assert.equal(fiscalCompIso('2026'), '2026');
  for (const ruim of ['13/2026', '5º trimestre de 2026', 'novembro', '', '2026-13']) assert.equal(fiscalCompIso(ruim), null, ruim);
  assert.equal(fiscalCompBr('2026-11'), '11/2026'); assert.equal(fiscalCompBr('2026-T1'), '1º trimestre de 2026'); assert.equal(fiscalCompBr('2026'), '2026');
  const fis = ler('public/fiscal.js').replace(/^\s*\/\/.*$/gm, ''); // sem os comentários
  assert.doesNotMatch(fis, /AAAA-MM|AAAA-T1/);
  assert.match(fis, /placeholder="mm\/aaaa ou 1º trimestre de aaaa"/);
  assert.match(fis, /const c = window\.fiscalCompIso\(fd\.get\('competence'\)\);\s*if \(!c\) return dsToast\('Competência: informe o mês/);
  assert.doesNotMatch(fis, /esc\([a-z]\.(competence|period)( \|\| '—')?\)/, 'competência e período sempre passam pelo formatador');
  assert.doesNotMatch(ler('src/fiscal.js').replace(/^\s*(\/\/|--|\*).*$/gm, '').replace(/--[^\n]*/g, '').replace(/\/\*\*[\s\S]*?\*\//g, ''), /'[^'\n]*AAAA-(MM|T)[^'\n]*'/, 'as mensagens do servidor não pedem AAAA-MM');
  // permissões: nome por extenso (sem o número interno da frente); o código fica só na dica
  assert.equal(permNome('Segurança (093): ver a auditoria da empresa'), 'Segurança: ver a auditoria da empresa');
  assert.equal(permNome('Ver clientes, funil e lembretes (CRM)'), 'Ver clientes, funil e lembretes (CRM)');
  const seg = ler('public/seguranca.js');
  assert.doesNotMatch(seg, /<code>\$\{esc\((k|p\.key|x\.key)\)\}<\/code>/, 'Perfis e acessos não escreve o código da permissão');
  assert.doesNotMatch(ler('public/alcadas.js'), /\$\{esc\(k\)\} — /);
  assert.doesNotMatch(ler('public/governanca.js'), /<li><b>\$\{esc\(k\)\}<\/b>/);
});

// ============================================================================ 4
test('201/4 (P-200e): dsPrompt ganha o tipo data+hora sem mudar as chamadas existentes; Locações usa nas duas perguntas', async () => {
  const ds = ler('public/ds.js');
  // roda o ds.js de verdade com uma página mínima e confere o campo que cada tipo cria
  const criados = [];
  const no = () => ({ className: '', dataset: {}, style: {}, children: [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, removeAttribute() {}, appendChild() {}, addEventListener() {}, remove() {}, focus() {}, select() {}, showModal() {}, close() {}, open: true, value: '',
    set innerHTML(h) { this._h = h; criados.push(h); }, get innerHTML() { return this._h; },
    querySelector(s) { return s === '[data-v]' || s === '[data-err]' || s === 'form' || s === '[data-s]' || s.startsWith('.ds-dlg-foot') ? no() : null; }, querySelectorAll: () => [] });
  const w = {};
  const document = { createElement: no, body: { appendChild() {} }, querySelector: () => null, querySelectorAll: () => [], getElementsByClassName: () => [], addEventListener() {}, activeElement: null };
  vm.runInNewContext(ds, { window: w, document, MutationObserver: class { observe() {} disconnect() {} }, ResizeObserver: undefined, requestAnimationFrame: () => {}, Intl, Date, Number, String, RegExp, Promise, Object, Math, console, setTimeout, clearTimeout, WeakSet });
  const campo = (o) => { criados.length = 0; w.dsPrompt(o); return criados.join('\n'); };
  const dh = campo({ rotulo: 'Nova data e hora de devolução', tipo: 'datahora', valor: '2026-12-30T13:00' });
  assert.match(dh, /<input id="[^"]+" type="datetime-local" data-v value="2026-12-30T13:00"/);
  assert.match(dh, /<span class="ds-hint">dd\/mm\/aaaa hh:mm<\/span>/, 'o texto de apoio mostra o formato brasileiro');
  assert.match(campo({ tipo: 'datetime-local', dica: 'horário de Cuiabá' }), /type="datetime-local"[\s\S]*<span class="ds-hint">horário de Cuiabá<\/span>/);
  // nada muda para quem já chamava
  assert.match(campo({ tipo: 'date', valor: '2026-12-30' }), /type="date" data-v value="2026-12-30"/);
  assert.doesNotMatch(campo({ tipo: 'date' }), /ds-hint/);
  assert.match(campo({ tipo: 'text' }), /type="text"/); assert.match(campo({ tipo: 'qualquer' }), /type="text"/);
  assert.match(campo({}), /<textarea /); assert.doesNotMatch(campo({}), /ds-hint/);
  assert.match(campo({ tipo: 'tel' }), /type="tel"[^>]*inputmode="tel"/);
  // Locações: as duas perguntas usam o tipo novo e o leitor de sempre recebe o valor do campo
  const rent = ler('public/rent.js');
  assert.match(rent, /titulo: 'Prorrogar a locação', rotulo: 'Nova data e hora de devolução', dica: 'dd\/mm\/aaaa hh:mm, horário de Cuiabá', tipo: 'datahora', valor: toLocal\(d\.end_at \+ 86400\)/);
  assert.match(rent, /titulo: 'Trocar de categoria',[^\n]*rotulo: 'Data e hora da troca', dica: 'dd\/mm\/aaaa hh:mm, horário de Cuiabá', tipo: 'datahora', valor: ''/);
  const lerDataHora = vm.runInNewContext(`${rent.match(/const lerDataHora = \(txt\) => \{[\s\S]*?\n {2}\};/)[0]}; lerDataHora`, { String, RegExp });
  assert.equal(lerDataHora('2026-12-30T13:00'), '2026-12-30T13:00', 'o valor do campo nativo passa pelo leitor sem perder nada');
  assert.equal(lerDataHora('30/12/2026 13:00'), '2026-12-30T13:00', 'navegador sem o campo nativo: a pessoa digita e continua valendo');
});

test('201/4 (P-200e): a estrela do hub de relatórios reflete o favorito aberto', () => {
  const src = ler('public/orcamento.js');
  const fn = src.match(/const favDoRelatorio = \(favs, key, q\) =>[\s\S]*?\|\| null;/);
  assert.ok(fn, 'public/orcamento.js sabe dizer se o relatório aberto é um favorito');
  const favDoRelatorio = vm.runInNewContext(`${fn[0]} favDoRelatorio`, { String });
  const favs = [{ id: 7, name: 'Faturamento do ano', report_key: 'faturamento', from: '2026-01-01', to: '2026-12-31', entity_id: null, unit_id: 2, regional_id: null }];
  const q = { from: '2026-01-01', to: '2026-12-31', entity_id: '', unit_id: '2' };
  assert.equal(favDoRelatorio(favs, 'faturamento', q)?.id, 7);
  assert.equal(favDoRelatorio(favs, 'faturamento', { ...q, from: '2026-02-01' }), null, 'outro período não é o favorito');
  assert.equal(favDoRelatorio(favs, 'faturamento', { ...q, unit_id: '' }), null, 'outra unidade não é o favorito');
  assert.equal(favDoRelatorio(favs, 'faturamento', { ...q, regional: '3' }), null, 'com regional não é o favorito');
  assert.equal(favDoRelatorio(favs, 'caixa', q), null);
  assert.equal(favDoRelatorio([], 'faturamento', q), null); assert.equal(favDoRelatorio(undefined, 'faturamento', q), null);
  assert.match(src, /b\.textContent = f \? '★ Favorito' : '☆ Favoritar';/);
  assert.match(src, /b\.setAttribute\('aria-pressed', f \? 'true' : 'false'\);/);
  // a estrela é conferida quando o relatório abre e quando a lista de favoritos muda
  assert.ok((src.match(/marcarEstrela\(\);/g) || []).length >= 2);
});
