#!/usr/bin/env node
// 211 (P-189d): roda os testes automáticos como se fosse OUTRO DIA — uma data por mês até 12/2030, as viradas de ano e o
// 29/02/2028 (lista em test/apoio-datas.js). Serve para descobrir, antes do calendário andar, o teste que só passa "hoje".
//
//   node scripts/testes-em-datas.mjs                       # a suíte inteira em todas as datas (demora: horas)
//   node scripts/testes-em-datas.mjs test/176-*.test.js    # só alguns arquivos em todas as datas
//   DATAS=2028-02-29T10:00:00-04:00 node scripts/testes-em-datas.mjs   # só nas datas informadas (separadas por vírgula)
//   SAIDA=/caminho/resultado.jsonl ...                     # grava uma linha por data (para retomar: pula as já gravadas)
//
// Não mexe em nada do sistema: só liga o relógio dos testes (test/apoio-relogio.js) nos processos de teste.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { datasSimuladas } from '../test/apoio-datas.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arquivos = process.argv.slice(2);
const alvo = arquivos.length ? arquivos : fs.readdirSync(path.join(RAIZ, 'test')).filter((f) => f.endsWith('.test.js')).map((f) => `test/${f}`);
const datas = process.env.DATAS ? process.env.DATAS.split(',').map((s) => s.trim()).filter(Boolean) : datasSimuladas();
const saida = process.env.SAIDA || '';
const feitas = new Set(saida && fs.existsSync(saida) ? fs.readFileSync(saida, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).data) : []);
const relogio = `--import ${JSON.stringify(pathToFileURL(path.join(RAIZ, 'test/apoio-relogio.js')).href)}`;
let ruins = 0;
for (const data of datas) {
  if (feitas.has(data)) continue;
  const env = { ...process.env, ZAPDESK_TESTE_RELOGIO_MS: String(Date.parse(data) - Date.now()), NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} ${relogio}`.trim() };
  delete env.DATAS; delete env.SAIDA;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['--test', ...alvo], { cwd: RAIZ, env, encoding: 'utf8', maxBuffer: 1 << 30 });
  const num = (rotulo) => Number((r.stdout.match(new RegExp(`^# ${rotulo} (\\d+)`, 'm')) || [])[1] ?? -1);
  const falhas = [...r.stdout.matchAll(/^not ok \d+ - (.*)$/gm)].map((m) => m[1]);
  const linha = { data, testes: num('tests'), passaram: num('pass'), falharam: num('fail'), falhas, segundos: Math.round((Date.now() - t0) / 1000) };
  if (linha.falharam !== 0 || r.status !== 0) ruins += 1;
  if (saida) fs.appendFileSync(saida, JSON.stringify(linha) + '\n');
  console.log(`${data}  ${linha.passaram}/${linha.testes} passaram${linha.falharam ? `  FALHARAM ${linha.falharam}: ${falhas.join(' | ')}` : ''}  (${linha.segundos} s)`);
}
console.log(ruins ? `\n${ruins} data(s) com falha.` : '\nTodas as datas passaram.');
process.exit(ruins ? 1 : 0);
