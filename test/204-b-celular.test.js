// Frente 204 — celular (390 px e 360 px): nada passa da largura da tela nas fichas de detalhe (P-203c) e o relatório
// da contabilidade abre com desenho de celular (P-179d). O transbordo em si é medido no navegador (roteiro em
// docs/FRENTE-204.md); aqui ficam as travas que não deixam a correção sair: a folha de estilo existe, é carregada
// depois do DS, tem a versão trocada a cada publicação e mantém as regras; o relatório leva o que o celular precisa.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-204-celular-'));
const ler = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
after(() => fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }));

test('204 folha de estilo do celular: existe, vem depois do DS e troca de versão a cada publicação', () => {
  const html = ler('public/index.html');
  const iDs = html.indexOf('href="/css/ds.css"'); const i204 = html.indexOf('href="/css/204.css"');
  assert.ok(iDs > 0 && i204 > iDs, 'o link da 204.css vem depois do ds.css');
  assert.equal(html.split('href="/css/204.css"').length - 1, 1, 'um link só');
  assert.match(ler('src/server.js'), /\.replace\('href="\/css\/204\.css"', `href="\/css\/204\.css\?v=\$\{BUILD\}"`\)/);
  const css = ler('public/css/204.css');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b(?![^{]*\{)/, 'sem cor solta: usa as variáveis do DS');
});

test('204 P-203c: bloco de coluna única não deixa o filho esticar a largura (a tabela rola dentro do próprio bloco)', () => {
  const css = ler('public/css/204.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const regra = /\.ds-section > \*[^{]*\{\s*min-width:\s*0;?\s*\}/.exec(css);
  assert.ok(regra, 'regra .ds-section > * { min-width: 0 }');
  assert.match(regra[0], /\.ds-page > \*/); assert.match(regra[0], /\.ds-dlg-body > \*/);
  // a seção do DS continua sendo uma grade (é por isso que a regra é necessária); se o DS mudar, rever a regra
  assert.match(ler('public/css/ds.css'), /\.ds-section \{[^}]*display: grid/);
  // a caixa que transbordava na ficha do carro é uma .ds-section com tabela dentro de .ds-table-wrap
  const c169 = ler('public/cadastros-169.js');
  assert.match(c169, /ds-section c169-box/); assert.match(c169, /ds-table-wrap/);
});

test('204 alvo de toque de 40 px no celular: ✕ das janelas pequenas, títulos de abrir/fechar e liga/desliga da Equipe', () => {
  const css = ler('public/css/204.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const movel = /@media \(max-width: 800px\) \{([\s\S]*)\}\s*$/.exec(css);
  assert.ok(movel, 'bloco só do celular');
  assert.match(movel[1], /\.ds-dlg \.dlg-head \.icon \{[^}]*min-height: 42px/);
  assert.match(movel[1], /\.fr-box > summary[^{]*\{[^}]*min-height: 40px/);
  assert.match(movel[1], /\.dept-toggle \{[^}]*min-height: 40px/);
});

test('204 P-179d: relatório da contabilidade abre com desenho de celular (largura do aparelho, tabela rola no próprio bloco)', async () => {
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  const ct = await import('../src/contabilidade.js');
  const admin = { type: 'user', user: { id: 1, name: 'Ana Administradora', role: 'admin', company_id: 1, permissions: '[]' } };
  for (const kind of ['balancete', 'dre']) {
    const f = ct.reportFile(1, admin, kind, 'html', { from: '2026-12-01', to: '2026-12-31' });
    assert.match(f.mime, /^text\/html/);
    assert.match(f.body, /<meta name="viewport" content="width=device-width,initial-scale=1">/, `${kind}: usa a largura do aparelho`);
    assert.match(f.body, /<div class="rolar"><table>/, `${kind}: a tabela fica dentro do bloco que rola`);
    assert.match(f.body, /<\/table><\/div>/);
    assert.match(f.body, /\.rolar\{overflow-x:auto/);
    assert.match(f.body, /@media \(max-width:640px\)/);
    assert.match(f.body, /@media print\{[^}]*\}[^@]*\.rolar\{overflow:visible\}/, `${kind}: na impressão a tabela sai inteira`);
    assert.doesNotMatch(f.body, /<script(?![^>]*src=)/, 'sem script embutido (política de segurança da página)');
  }
});
