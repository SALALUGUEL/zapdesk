// Frente 202 — só apresentação e documentação (nenhuma regra de negócio, permissão ou dado gravado muda). Dados FICTÍCIOS.
//  1. P-201c: exportações (CSV/PDF/impressos) com telefone no formatador único; planilha da matriz de permissões com o
//     nome da permissão sem o número da frente e o código numa coluna própria.
//  2. P-201d: dicionário de ações da Auditoria ampliado (nome próprio para as ações do dia a dia) e nenhuma ação do
//     código sai com sublinhado, ponto de código ou minúscula inicial; tipo data+hora no guia vivo.
//  3. P-198d: a pesquisa do Manual (servidor e tela) busca nas legendas e nos textos alternativos das imagens.
//  4. P-190b: Solicitações › Fornecedores remete ao capítulo "Área do fornecedor no site: requisições" (P-190c já é
//     conferida em test/185-manual.test.js › "192: as permissões do módulo Cadastros LOCAVIA…").
// Lê só public/, src/ e test/ (o que existe na imagem do servidor). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-202-'));

let db, L, LV, SEG, SEGU, MAN;
const admin = { type: 'user', user: { id: 1, name: 'Admin Ficticio', role: 'admin', company_id: 1, permissions: '[]' } };
const ler = (f) => fs.readFileSync(f, 'utf8');
const TEL_CRU = /\b55?65\d{8,9}\b/;

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  L = await import('../src/core/auditoria-leitura.js');
  LV = await import('../src/locavia-186.js');
  SEG = await import('../src/crm/segmentos.js');
  SEGU = await import('../src/seguranca.js');
  MAN = await import('../src/manual.js');
  db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (1, 'Admin Ficticio', 'u202-1', 'x', 'admin', 1, '[]')").run();
  db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (2, 'Bia Ficticia', 'u202-2', 'x', 'agent', 1, '[\"seguranca.ver\"]')").run();
});
after(() => { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

// ============================================================================ 1
test('202/1 (P-201c): relatório de pessoas (clientes, condutores, fornecedores) sai com telefone com máscara em CSV e a consulta não muda', async () => {
  const t = Math.floor(Date.now() / 1000);
  const cli = Number(db.prepare("INSERT INTO customers (company_id, type, name, phone, created_at, updated_at) VALUES (1, 'pf', 'Cliente Ficticio Duzentos', '5565999990202', ?, ?)").run(t, t).lastInsertRowid);
  db.prepare("INSERT INTO customer_drivers (company_id, customer_id, name, phone, active, created_at, updated_at) VALUES (1, ?, 'Condutor Ficticio Duzentos', '65999990203', 1, ?, ?)").run(cli, t, t);
  db.prepare("INSERT INTO suppliers (company_id, cnpj, name, phone, status, created_at, updated_at) VALUES (1, '11222333000181', 'Fornecedor Ficticio Duzentos', '556533220204', 'aprovado', ?, ?)").run(t, t);
  const csv = (kind) => LV.peopleFile(1, admin, { kind }, 'csv').content;
  assert.match(csv('clientes'), /Cliente Ficticio Duzentos;PF;;\(65\) 99999-0202;/);
  assert.match(csv('condutores'), /Condutor Ficticio Duzentos;.*\(65\) 99999-0203;/);
  assert.match(csv('fornecedores'), /Fornecedor Ficticio Duzentos;PJ;11\.222\.333\/0001-81;;\(65\) 3322-0204;/);
  for (const k of ['clientes', 'condutores', 'fornecedores']) assert.doesNotMatch(csv(k), TEL_CRU, `${k}: nenhum telefone sem máscara no arquivo`);
  assert.equal(LV.peopleFile(1, admin, { kind: 'clientes' }, 'pdf').content.subarray(0, 4).toString(), '%PDF');
  // a consulta (que a tela usa e formata) continua devolvendo o número como está gravado: nada muda no dado
  assert.equal(LV.peopleReport(1, admin, { kind: 'clientes', q: 'Duzentos' }).list[0].phone, '5565999990202');
  assert.equal(db.prepare('SELECT phone FROM customers WHERE id = ?').pluck().get(cli), '5565999990202');
});

test('202/1 (P-201c): as demais exportações com telefone usam o formatador único (segmento, atendimentos, contrato master, pedido de compra, sinistro)', () => {
  const usa = (arq, trecho) => { const s = ler(arq); assert.match(s, /import \{[^}]*\bfmtTel\b[^}]*\} from '(\.\.?\/)+core\/formato-tela\.js'/, `${arq} importa o formatador único`); assert.ok(s.includes(trecho), `${arq}: ${trecho}`); };
  usa('src/crm/segmentos.js', 'fmtTel(x.whatsapp)');
  usa('src/server.js', 'fmtTel(t.phone)');
  usa('src/fleet-master/store.js', "['phone', 'Telefone', fmtTel]");
  usa('src/suprimentos.js', 'esc(fmtTel(sup.phone))');
  usa('src/frota/sinistros-170.js', 'esc(fmtTel(p.phone))');
  usa('src/locavia-186.js', 'phone: fmtTel(x.phone)');
  // o formatador do servidor é o mesmo arquivo da tela (nenhuma cópia)
  assert.match(ler('src/core/formato-tela.js'), /import '\.\.\/\.\.\/public\/formato-201\.js'/);
});

test('202/1 (P-201c): segmento de clientes em CSV traz o WhatsApp com máscara', () => {
  const t = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO customers (company_id, type, name, phone, city, created_at, updated_at) VALUES (1, 'pf', 'Segmento Ficticio', '5565999990205', 'Cidade Ficticia Duzentos', ?, ?)").run(t, t);
  const s = SEG.createSegment(1, admin, { name: 'Teste 202', filters: { city: 'Cidade Ficticia Duzentos' } });
  const { csv } = SEG.segmentCsv(1, admin, s.id);
  assert.match(csv, /Segmento Ficticio/);
  assert.doesNotMatch(csv, TEL_CRU, 'nenhum telefone sem máscara');
});

test('202/1 (P-201c): planilha da matriz — uma linha por permissão, nome sem o número da frente, código em coluna própria', async () => {
  const { PERMISSIONS } = await import('../src/core/permissions.js');
  const m = SEGU.accessMatrix(1, admin);
  const rows = SEGU.matrixRows(m);
  assert.deepEqual(rows[0].slice(0, 2), ['Permissão', 'Código interno']);
  assert.ok(rows[0].includes('Bia Ficticia') && rows[0].includes('Admin Ficticio'), 'uma coluna por pessoa');
  assert.deepEqual(rows.slice(1, 4).map((r) => r[0]), ['Usuário (login)', 'Situação', 'Perfil']);
  const linhas = rows.slice(4);
  assert.equal(linhas.length, Object.keys(PERMISSIONS).length, 'todas as permissões estão na planilha');
  const comNumero = Object.values(PERMISSIONS).filter((l) => / \((?:M|frente )?\d{2,3}[a-z]?\)(?=:)/.test(l));
  assert.ok(comNumero.length > 0, 'há rótulos com o número da frente no cadastro de permissões (senão este teste não prova nada)');
  for (const [nome, codigo] of linhas) {
    assert.ok(PERMISSIONS[codigo], `a 2ª coluna é o código da permissão: ${codigo}`);
    assert.doesNotMatch(nome, / \((?:M|frente )?\d{2,3}[a-z]?\):/, `nome sem o número da frente: ${nome}`);
    assert.ok(!nome.startsWith(`${codigo} — `), 'o código não vem mais colado no nome');
  }
  const col = rows[0].indexOf('Bia Ficticia');
  const linha = (c) => linhas.find((r) => r[1] === c);
  assert.equal(linha('seguranca.ver')[col], 'Sim', 'permissão avulsa da pessoa');
  assert.equal(linha('seguranca.ver')[rows[0].indexOf('Admin Ficticio')], 'Sim (administrador)');
  assert.equal(rows[2][col], 'Ativo');
});

// ============================================================================ 2
/** Ações que o código registra na auditoria: literais em linhas de registro + as montadas por partes conhecidas. */
function acoesDoCodigo() {
  const acoes = new Set();
  const mods = new Set(Object.keys(L.MODULOS));
  const varrer = (dir) => {
    for (const n of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, n.name);
      if (n.isDirectory()) { varrer(p); continue; }
      if (!n.name.endsWith('.js') || n.name.startsWith('auditoria-')) continue;
      const txt = ler(p);
      for (const m of txt.matchAll(/audit[A-Za-z]*\([^'\n]{0,90}'([a-z0-9_]+\.[a-z0-9_.]+)'/g)) acoes.add(m[1]);
      for (const linha of txt.split('\n')) {
        // src/core/integridade.js monta a lista [ação, entidade, nº, detalhe] e registra depois, num laço
        if (!/\baudit[A-Za-z]*\(/.test(linha) && !(n.name === 'integridade.js' && /out\.push\(\[|\? \[\] : \[\[/.test(linha))) continue;
        for (const m of linha.matchAll(/'([a-z0-9_]+)\.([a-z0-9_]+)'/g)) if (mods.has(m[1])) acoes.add(`${m[1]}.${m[2]}`);
      }
    }
  };
  varrer('src');
  return acoes;
}

test('202/2 (P-201d): nenhuma ação do código sai com sublinhado, ponto de código ou minúscula inicial', () => {
  const acoes = acoesDoCodigo();
  assert.ok(acoes.size >= 700, `ações encontradas no código: ${acoes.size}`);
  // as montadas em tempo de execução (ex.: `fleet.${kind}_incluido`) e uma nunca vista também saem legíveis
  for (const a of ['fleet.pagamentos_removido', 'p170.tipo_editado', 'sinistros.decisao_aprovado', 'pagamentos.webhook_pago', 'caucao.evento_devolvida', 'logistica.em_rota', 'modulo_novo.coisa_nunca_vista']) acoes.add(a);
  for (const a of acoes) {
    const r = L.acaoLegivel(a);
    assert.ok(r && r !== a, `ação ${a} tem texto`);
    assert.doesNotMatch(r, /_/, `ação ${a} sem sublinhado: "${r}"`);
    assert.doesNotMatch(r, /[a-zà-ú0-9]\.[a-zà-ú]/, `ação ${a} sem ponto de código: "${r}"`);
    assert.match(r, /^[A-ZÀ-Ú0-9]/, `ação ${a} começa com maiúscula: "${r}"`);
    assert.match(r, / · [A-ZÀ-Ú0-9"]/, `ação ${a} no formato "Módulo · Frase": "${r}"`);
  }
});

test('202/2 (P-201d): as ações do dia a dia têm nome próprio (dicionário), com o módulo certo e sem sobra', async () => {
  const { ACOES_202 } = await import('../src/core/auditoria-acoes-202.js');
  const novas = Object.keys(ACOES_202);
  assert.ok(novas.length >= 150, `nomes próprios novos: ${novas.length}`);
  const noCodigo = acoesDoCodigo();
  const semUso = novas.filter((a) => !noCodigo.has(a));
  assert.deepEqual(semUso, [], 'todo nome próprio corresponde a uma ação que o código registra (sem ação inventada)');
  for (const [a, texto] of Object.entries(ACOES_202)) {
    const mod = a.slice(0, a.indexOf('.'));
    assert.ok(L.MODULOS[mod], `módulo de ${a} tem nome de tela`);
    assert.doesNotMatch(texto, /_|^[a-zà-ú]|\.$/, `texto de ${a}: "${texto}"`);
    assert.equal(L.acaoLegivel(a), L.ACOES[a], `${a} usa o dicionário`);
    assert.ok(L.ACOES[a].startsWith(`${L.MODULOS[mod]} · `), `${a} começa pelo nome do módulo`);
  }
  // cobertura por área pedida: reservas, locações, frota, financeiro, faturamento, clientes, compras, segurança/acesso
  const com = (pref) => Object.keys(L.ACOES).filter((a) => pref.some((p) => a.startsWith(`${p}.`))).length;
  for (const [area, pref, minimo] of [['reservas', ['reserva', 'reservas'], 15], ['locações', ['locacao', 'rac', 'contrato', 'caucao'], 30], ['frota', ['frota', 'manutencao', 'multa'], 100],
    ['financeiro', ['financeiro', 'caixa', 'pagamentos'], 45], ['faturamento', ['faturamento'], 45], ['clientes', ['crm', 'docs', 'lgpd'], 45], ['compras', ['compras', 'alcadas'], 40],
    ['segurança e acesso', ['seguranca', 'usuario', 'unidade', 'empresa'], 45]]) assert.ok(com(pref) >= minimo, `${area}: ${com(pref)} ações com nome próprio (mínimo ${minimo})`);
  // exemplos de concordância que antes saíam derivados ("Ordem de serviço liberada faturamento", "Verificação em duas etapas código enviado")
  assert.equal(L.acaoLegivel('manutencao.os_liberada_faturamento'), 'Manutenção · Ordem de serviço liberada para o faturamento');
  assert.equal(L.acaoLegivel('seguranca.2fa_codigo_enviado'), 'Segurança · Código da verificação em duas etapas enviado');
  assert.equal(L.acaoLegivel('faturamento.medicoes_exportado'), 'Faturamento · Medições exportadas');
  assert.equal(L.acaoLegivel('crm.cliente_alterado'), 'Clientes (CRM) · Cadastro do cliente alterado');
  assert.equal(L.acaoLegivel('reserva.whatsapp_pdf_enviado'), 'Reservas · PDF da reserva enviado pelo WhatsApp');
  // o que já tinha nome na frente 201 não mudou
  assert.equal(L.acaoLegivel('financeiro.lancamento'), 'Financeiro · Lançamento criado');
  assert.equal(L.acaoLegivel('frota.vistoria_assinada'), 'Frota · Vistoria assinada');
});

test('202/2 (P-201d): o guia vivo mostra a pergunta com data e hora', () => {
  assert.match(ler('public/ds-guia.html'), /id="guiaDataHora"/);
  assert.match(ler('public/ds-guia.js'), /\$\('#guiaDataHora'\)\.onclick = async \(\) => \{ const d = await dsPrompt\(\{[^}]*tipo: 'datahora'/);
  assert.match(ler('public/ds.js'), /TIPOS_PROMPT\.datahora = 'datetime-local'/, 'o tipo usado no guia existe no padrão');
});

// ============================================================================ 3
test('202/3 (P-198d): a pesquisa do Manual acha palavra que só existe na legenda ou no texto alternativo de uma imagem', () => {
  const norm = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const indice = JSON.parse(ler('public/manual/indice.json'));
  let resto = ''; const figuras = [];
  for (const id of indice.modulos) {
    const m = JSON.parse(ler(`public/manual/${id}.json`));
    resto += ` ${norm(m.titulo)}`;
    for (const c of m.capitulos || []) {
      const sem = JSON.parse(JSON.stringify(c)); delete sem.imagens; (sem.tarefas || []).forEach((t) => delete t.imagens);
      resto += ` ${norm(JSON.stringify(sem))}`;
      for (const f of c.imagens || []) figuras.push({ mod: id, cap: c.id, ancora: '', f });
      (c.tarefas || []).forEach((t, i) => (t.imagens || []).forEach((f) => figuras.push({ mod: id, cap: c.id, ancora: `t${i}`, f })));
    }
  }
  assert.ok(figuras.length >= 60, `imagens no Manual: ${figuras.length}`);
  // palavras que aparecem SÓ em legenda/alt (em nenhum outro texto do Manual): uma da legenda e uma do alt, se houver
  const so = (campo) => { for (const x of figuras) for (const w of norm(x.f[campo] || '').split(/[^a-z0-9]+/)) if (w.length > 6 && !resto.includes(w)) return { ...x, w }; return null; };
  const achou = [so('legenda'), so('alt')].filter(Boolean);
  assert.ok(achou.length >= 1, 'há pelo menos uma palavra que só existe nas imagens (senão este teste não prova nada)');
  for (const x of achou) {
    const r = MAN.buscarManual(x.w, { limite: 0 });
    const hit = r.find((y) => y.modulo === x.mod && y.capitulo === x.cap);
    assert.ok(hit, `"${x.w}" (só na imagem de ${x.mod}/${x.cap}) deveria achar o capítulo`);
    assert.ok(norm(hit.trecho).includes(x.w), 'o trecho devolvido mostra a palavra');
    assert.equal(hit.ancora, x.ancora, 'imagem de tarefa leva à tarefa; imagem do capítulo, ao topo');
  }
  // a tela monta o mesmo índice (legenda e alt, com a mesma âncora)
  const tela = ler('public/manual.js');
  assert.match(tela, /if \(f\?\.legenda\) t\.push\(\[3, f\.legenda, ancora\]\); if \(f\?\.alt\) t\.push\(\[3, f\.alt, ancora\]\)/);
  assert.match(tela, /figuras\(c\.imagens, ''\);\s*\(c\.tarefas \|\| \[\]\)\.forEach\(\(x, i\) => figuras\(x\.imagens, `t\$\{i\}`\)\)/);
  // quem não tem imagem continua igual
  assert.deepEqual(MAN.trechosDoCapitulo({ titulo: 'Capítulo fictício', serve: 'Para testar.' }), [[0, 'Capítulo fictício', ''], [3, 'Para testar.', 'serve']]);
  assert.deepEqual(MAN.buscarManual('xyzqwk inexistente'), []);
});

// ============================================================================ 4
test('202/4 (P-190b): Solicitações › Fornecedores remete ao capítulo "Área do fornecedor no site: requisições", que existe', () => {
  const sol = JSON.parse(ler('public/manual/solicitacoes.json'));
  const cap = sol.capitulos.find((c) => c.id === 'fornecedores');
  assert.ok(cap, 'capítulo Fornecedores do módulo Solicitações');
  const texto = JSON.stringify(cap);
  assert.match(texto, /Área do fornecedor no site: requisições/, 'o capítulo cita o capítulo da área do fornecedor');
  const site = JSON.parse(ler('public/manual/site.json'));
  assert.ok(site.capitulos.some((c) => c.titulo === 'Área do fornecedor no site: requisições'), 'o capítulo citado existe com esse título');
});
