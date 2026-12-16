#!/usr/bin/env node
// Calcula o percentual de conclusão a partir de sal/CATALOGO-MODULOS.md (✅=1, 🟡=0,5, ⬜/⛔=0).
// Uso: node sal/infra/progresso.mjs [--md]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'CATALOGO-MODULOS.md');
const W = { '✅': 1, '🟡': 0.5, '⬜': 0, '⛔': 0 };
const mods = new Map();
for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
  const c = line.split('|').map((x) => x.trim());
  if (c.length < 5 || !(c[3] in W)) continue;
  const m = mods.get(c[1]) || { total: 0, pts: 0, ok: 0, part: 0, todo: 0, ext: 0 };
  m.total += 1; m.pts += W[c[3]];
  m[{ '✅': 'ok', '🟡': 'part', '⬜': 'todo', '⛔': 'ext' }[c[3]]] += 1;
  mods.set(c[1], m);
}
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
let T = 0; let P = 0;
const rows = [...mods].map(([name, m]) => { T += m.total; P += m.pts; return { name, ...m, pct: pct(m.pts, m.total) }; });
if (process.argv.includes('--md')) {
  console.log('| Módulo | ✅ | 🟡 | ⬜ | ⛔ | % |\n|---|---|---|---|---|---|');
  for (const r of rows) console.log(`| ${r.name} | ${r.ok} | ${r.part} | ${r.todo} | ${r.ext} | ${r.pct}% |`);
  console.log(`| **Geral (${T} funcionalidades)** | | | | | **${pct(P, T)}%** |`);
} else {
  for (const r of rows) console.log(`${r.name.padEnd(24)} ${String(r.pct).padStart(5)}%  (${r.ok}✅ ${r.part}🟡 ${r.todo}⬜ ${r.ext}⛔)`);
  console.log(`GERAL ${pct(P, T)}% de ${T} funcionalidades`);
}
