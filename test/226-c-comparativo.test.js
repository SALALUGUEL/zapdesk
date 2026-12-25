// Frente 226 — reconferência do comparativo LOCAVIA × SAL (docs/COMPARATIVO-LOCAVIA-SAL.md).
// A soma dos quadros contra as linhas é conferida por test/191-comparativo-locavia.test.js. Aqui se confere o que a
// frente 226 deixou escrito: (1) toda linha "Parcial" diz de quem depende, com o número da pendência; (2) toda linha
// que a frente marcou como "Coberto" ou "Depende" cita arquivo que existe e teste que existe.
// docs/ não entra na imagem do servidor: lá este teste é pulado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const DOC = new URL('../docs/COMPARATIVO-LOCAVIA-SAL.md', import.meta.url);
const TEM = fs.existsSync(DOC);
const L = TEM ? fs.readFileSync(DOC, 'utf8').split('\n') : [];
const pular = TEM ? false : 'docs fora da imagem';
function cells(l) {
  const out = []; let cur = ''; let code = false;
  const s = l.trim().replace(/^\|/, '').replace(/\|$/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '`') code = !code;
    if (ch === '|' && !code) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}
function linhas() {
  const out = []; let man = null;
  for (const l of L) {
    const h = /^### (\d\d)\s*[—-]/.exec(l);
    if (h) { man = h[1]; continue; }
    if (/^## /.test(l)) { man = null; continue; }
    if (!man || !l.startsWith('|') || /^\|\s*-/.test(l) || /^\| Tela/.test(l)) continue;
    const c = cells(l);
    out.push({ man, tela: c[0], sit: c[2].replace(/\*\*/g, ''), evidencia: c[3], dep: c[4] });
  }
  return out;
}

test('226: toda linha "Parcial" do comparativo diz de quem depende, com o número da pendência', { skip: pular }, () => {
  const parciais = linhas().filter((x) => /^Parcial/.test(x.sit));
  assert.ok(parciais.length <= 13, `as parciais só diminuem: ${parciais.length}`);
  for (const x of parciais) {
    assert.match(x.dep, /P-\d+[a-z]?/, `manual ${x.man}, "${x.tela}": falta o número da pendência em "${x.dep}"`);
    assert.match(x.dep, /Dono|Contador|Terceiro/, `manual ${x.man}, "${x.tela}": de quem depende`);
  }
});

test('226: o que a frente 226 marcou cita arquivo e teste que existem', { skip: pular }, () => {
  const da226 = linhas().filter((x) => /[Ff]rente 226/.test(x.evidencia) && /^(Coberto|Depende)/.test(x.sit));
  assert.ok(da226.length >= 7, `linhas mexidas pela frente 226: ${da226.length}`);
  for (const x of da226) {
    const arquivos = [...x.evidencia.matchAll(/`((?:src|public|test)\/[\w./-]+?\.js)(?::[\d,-]+)?`/g)].map((m) => m[1]);
    assert.ok(arquivos.length, `manual ${x.man}, "${x.tela}": cita arquivo`);
    assert.ok(arquivos.some((a) => a.startsWith('test/')), `manual ${x.man}, "${x.tela}": cita teste`);
    for (const a of arquivos) assert.ok(fs.existsSync(new URL(`../${a}`, import.meta.url)), `manual ${x.man}, "${x.tela}": ${a} existe`);
  }
});
