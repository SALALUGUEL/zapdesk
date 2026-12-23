// Frente 207 — ENSAIO GERAL: um mês de operação de uma locadora (RAC diário + Fleet/terceirização), de ponta a ponta,
// com dados 100% FICTÍCIOS, no servidor de verdade (banco de demonstração, ZAPDESK_DEMO=1) e com o relógio de teste
// andando dia a dia. No fim confere se os NÚMEROS FECHAM entre os módulos (docs/ENSAIO-GERAL-207.md).
//
// Como rodar (fora do `npm test` e da imagem — é ferramenta de quem desenvolve):
//     TMPDIR=/algum/lugar node scripts/ensaio-mes.mjs [--manter] [--ate=AAAA-MM-DD] [--relatorio=arquivo.md]
// --manter deixa a pasta do banco no lugar (para abrir depois); sem ele a pasta é apagada no fim.
// O servidor é sempre encerrado pelo PID que este roteiro subiu.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ambiente, caderno, agenda } from './ensaio-mes-apoio.mjs';
import { preparar } from './ensaio-mes-cenario.mjs';
import { locacoes } from './ensaio-mes-locacoes.mjs';
import { operacao } from './ensaio-mes-operacao.mjs';
import { fechamentoDoMes } from './ensaio-mes-conferencia.mjs';

const arg = (nome) => process.argv.find((a) => a === `--${nome}` || a.startsWith(`--${nome}=`));
const valor = (nome) => { const a = arg(nome); return a && a.includes('=') ? a.slice(a.indexOf('=') + 1) : null; };
const log = (...a) => console.log(...a);

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ensaio-mes-'));
const E = await ambiente(dataDir, { log });
const C = caderno(log);
const X = { mes: '2026-12', inicioDoMes: '2026-12-01', fimDoMes: '2026-12-31', ate: valor('ate') || '9999-12-31' }; // tudo o que o roteiro cria fica aqui (ids, valores esperados)
let codigo = 0;
try {
  await preparar(E, X, C, log);
  const A = agenda(E, { log, ate: X.ate });
  locacoes(E, X, C, log, A);
  operacao(E, X, C, log, A);
  log('\n== Dezembro, dia a dia');
  X.erros = await A.rodar();
  for (const e of X.erros) C.achado('roteiro', `a história "${e.nome}" parou: ${e.erro.message}`);
  await fechamentoDoMes(E, X, C, log);
} catch (e) {
  codigo = 1;
  log(`\n✘ O roteiro parou: ${e.stack || e.message}`);
  if (E.S.out) log(`--- fim do log do servidor ---\n${E.S.out.logs.slice(-1500)}`);
} finally {
  await E.parar();
  const rel = valor('relatorio');
  if (rel) C.salvar(rel);
  const naoFecham = C.linhas.filter((l) => !l.fecha);
  log(`\n=== ${C.linhas.length} conferências, ${naoFecham.length} que não fecham, ${C.achados.length} achados; ${E.S.chamadas} chamadas à API ===`);
  log(`Gravações por pessoa: ${Object.entries(E.S.porPessoa).map(([u, n]) => `${u} ${n}`).join(' · ')}`);
  if (arg('manter')) log(`Banco mantido em ${dataDir}`); else fs.rmSync(dataDir, { recursive: true, force: true });
  process.exit(codigo || (naoFecham.length ? 2 : 0));
}
