// Frente 151 — auditoria do site institucional (site-aluguenasal/html): páginas existem, carregam o portal e o chat do
// site só por arquivo externo (nada de script inline, compatível com CSP), e o portal aponta para a API do ZapDesk.
// A imagem Docker roda os testes só com src/, public/ e test/: sem a pasta do site, os testes são pulados.
// Rodar: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.resolve('site-aluguenasal/html');
const temSite = fs.existsSync(DIR);
const ler = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');
const PAGINAS = ['index.html', 'institucional.html', 'reservar.html', 'cliente.html', 'fornecedores.html', 'acompanhar.html', 'minha-conta.html'];

test('site: as 7 páginas existem e têm título, viewport e idioma pt-BR', { skip: !temSite && 'site fora da imagem' }, () => {
  for (const p of PAGINAS) {
    assert.ok(fs.existsSync(path.join(DIR, p)), `${p} existe`);
    const h = ler(p);
    assert.match(h, /<html[^>]*lang="pt-BR"/i, `${p}: lang`);
    assert.match(h, /<meta[^>]+name="viewport"/i, `${p}: viewport`);
    assert.match(h, /<title>[^<]{3,}<\/title>/i, `${p}: título`);
  }
});

test('site: nenhum script inline nem atributo on*; scripts locais existem', { skip: !temSite && 'site fora da imagem' }, () => {
  for (const p of PAGINAS) {
    const h = ler(p);
    for (const m of h.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (/type="application\/ld\+json"/i.test(m[1])) continue; // dados estruturados não executam
      assert.match(m[1], /\bsrc=/i, `${p}: script inline encontrado`);
      assert.equal(m[2].trim(), '', `${p}: script com src e conteúdo`);
      const src = /src="([^"?]+)/i.exec(m[1])[1];
      if (!/^https?:/i.test(src)) assert.ok(fs.existsSync(path.join(DIR, src)), `${p}: ${src} existe`);
    }
    assert.doesNotMatch(h, /\son(click|load|submit|change|error)=/i, `${p}: atributo on* inline`);
  }
});

test('site: páginas do portal carregam portal.js com o modo certo e o chat do site', { skip: !temSite && 'site fora da imagem' }, () => {
  const modos = { 'cliente.html': 'cliente', 'fornecedores.html': 'fornecedor', 'acompanhar.html': 'acompanhar', 'minha-conta.html': 'conta' };
  for (const [p, modo] of Object.entries(modos)) {
    const h = ler(p);
    assert.match(h, new RegExp(`data-portal="${modo}"`), `${p}: data-portal=${modo}`);
    assert.match(h, /assets\/js\/portal\.js/, `${p}: portal.js`);
  }
  for (const p of PAGINAS) assert.match(ler(p), /webchat\.js/, `${p}: chat do site`);
  const js = ler('assets/js/portal.js');
  assert.match(js, /\/portal\/api/, 'portal.js fala com /portal/api do ZapDesk');
  assert.match(js, /dataset\.portalApi/, 'endereço da API configurável pela página');
});

test('site: portal sem alert/confirm/prompt do navegador (avisos e caixas do próprio site)', { skip: !temSite && 'site fora da imagem' }, () => {
  const js = ler('assets/js/portal.js');
  assert.doesNotMatch(js, /(^|[^\w.])(alert|confirm|prompt)\(/m, 'diálogo nativo no portal.js');
  assert.match(js, /function avisar\(/);
  assert.match(js, /function caixaDialogo\(/);
  const css = ler('assets/css/site.css');
  assert.match(css, /\.site-aviso\s*\{/);
  assert.match(css, /\.site-dlg\s*\{/);
  assert.match(css, /\.fin-valor \.selo \{ white-space: normal;/, 'situação longa quebra linha no cartão');
  for (const p of PAGINAS) assert.doesNotMatch(ler(p), /site\.css\?v=2026121/, `${p}: versão do CSS atualizada`);
});
