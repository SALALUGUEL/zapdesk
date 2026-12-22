// Frente 191 (P-187e) — o quadro-resumo de docs/COMPARATIVO-LOCAVIA-SAL.md tem de bater com as linhas das tabelas de
// detalhe (partes A, B e C): por situação e por manual. Quem mudar a situação de uma linha atualiza o quadro do topo.
// Só as tabelas dentro de "### NN — manual" contam; os quadros "Totais … (desatualizado)" do levantamento antigo não.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// docs/ NÃO entra na imagem do servidor (o Dockerfile copia só src/, public/ e test/): lá este teste é pulado —
// sem isso o build falharia e a versão nova não entraria no ar.
const DOC_191 = new URL('../docs/COMPARATIVO-LOCAVIA-SAL.md', import.meta.url);
const TEM_DOC_191 = fs.existsSync(DOC_191);
const L = TEM_DOC_191 ? fs.readFileSync(DOC_191, 'utf8').split('\n') : [];
/** Células de uma linha de tabela; "|" dentro de `código` não separa coluna. */
function cells(l) {
  const out = []; let cur = ''; let code = false;
  const s = l.trim().replace(/^\|/, '').replace(/\|$/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '`') code = !code;
    if (ch === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
    if (ch === '|' && !code) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}
const SIT = [['C', /^Coberto/], ['P', /^Parcial/], ['F', /^Falta/], ['NC', /^Não confirmado/], ['Dep', /^Depende/]];

function contar() {
  const by = {}; let man = null;
  for (const l of L) {
    const h = /^### (\d\d)\s*[—-]/.exec(l);
    if (h) { man = h[1]; by[man] = { C: 0, P: 0, F: 0, NC: 0, Dep: 0 }; continue; }
    if (/^## /.test(l)) { man = null; continue; }
    if (!man || !l.startsWith('|') || /^\|\s*-/.test(l) || /^\| Tela/.test(l)) continue;
    const c = cells(l);
    assert.equal(c.length, 6, `linha de detalhe com 6 colunas (manual ${man}): ${c[0]}`);
    const sit = c[2].replace(/\*\*/g, '');
    const k = SIT.find(([, re]) => re.test(sit))?.[0];
    assert.ok(k, `situação reconhecida (manual ${man}, "${c[0]}"): "${sit}"`);
    by[man][k] += 1;
  }
  return by;
}

test('191: quadro-resumo do comparativo LOCAVIA × SAL bate com as linhas reais (por situação e por manual)', { skip: TEM_DOC_191 ? false : 'docs fora da imagem' }, () => {
  const by = contar();
  assert.equal(Object.keys(by).length, 25, 'os 25 manuais têm tabela de detalhe');
  const soma = { C: 0, P: 0, F: 0, NC: 0, Dep: 0 };
  for (const b of Object.values(by)) for (const k of Object.keys(soma)) soma[k] += b[k];
  const total = Object.values(soma).reduce((a, x) => a + x, 0);

  // quadro por situação (coluna "Agora")
  const ini = L.findIndex((l) => /^\| Situação \| Antes/.test(l));
  assert.ok(ini > 0, 'achei o quadro por situação');
  const agora = (rot) => { const l = L.slice(ini, ini + 10).find((x) => x.replace(/\*\*/g, '').startsWith(`| ${rot} |`)); assert.ok(l, `linha "${rot}" no quadro`); return cells(l)[2].replace(/\*\*/g, ''); };
  assert.equal(parseInt(agora('Coberto'), 10), soma.C, 'Coberto');
  assert.equal(agora('Coberto'), `${soma.C} (${Math.round((soma.C * 100) / total)}%)`, 'percentual de Coberto');
  assert.equal(Number(agora('Parcial')), soma.P, 'Parcial');
  assert.equal(Number(agora('Falta')), soma.F, 'Falta');
  assert.equal(Number(agora('Não confirmado')), soma.NC, 'Não confirmado');
  assert.equal(Number(agora('Depende de terceiro/dono')), soma.Dep, 'Depende de terceiro/dono');
  assert.equal(Number(agora('Total de telas e etapas')), total, 'Total');

  // quadro por manual: "Telas" e "Agora C/P/F/NC/Dep"; as listas de nomes têm o mesmo nº de itens das contagens
  const im = L.findIndex((l) => /^\| Manual \| Telas/.test(l));
  const linhas = L.slice(im + 2, im + 2 + 25).map(cells);
  // um nome de tela pode ter ";" dentro (ex.: "Aprovada — justificativa; gera OS e OC automaticamente"): não separa item
  const itens = (txt) => (txt === '—' || !txt ? 0 : txt.replace(/justificativa; gera/g, 'justificativa, gera').split(';').filter((x) => x.trim()).length);
  for (const c of linhas) {
    const m = c[0].slice(0, 2); const b = by[m];
    assert.ok(b, `manual ${c[0]} tem detalhe`);
    assert.equal(Number(c[1]), b.C + b.P + b.F + b.NC + b.Dep, `nº de telas do manual ${c[0]}`);
    assert.equal(c[3], [b.C, b.P, b.F, b.NC, b.Dep].join('/'), `C/P/F/NC/Dep do manual ${c[0]}`);
    assert.equal(itens(c[4]), b.P + b.F, `lista da coluna 4 do manual ${c[0]}: ${c[4]}`);
    assert.equal(itens(c[5]), b.Dep, `lista da coluna 5 do manual ${c[0]}: ${c[5]}`);
    assert.equal(itens(c[6]), b.NC, `lista da coluna 6 do manual ${c[0]}: ${c[6]}`);
  }
});
