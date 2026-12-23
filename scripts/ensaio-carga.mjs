#!/usr/bin/env node
// Frente 212 — ENSAIO DE USO SIMULTÂNEO E DE CARGA. Tudo local, dados fictícios, servidor de verdade, rede externa
// bloqueada. Fica FORA do `npm test` e da imagem (é pesado); os defeitos que ele achou têm teste rápido em
// test/212-*.test.js. Relatório: docs/ENSAIO-CARGA-212.md.
//
//   node scripts/ensaio-carga.mjs --corridas [--reps=30] [--so=baixa,caucao]   corridas (dois pedidos juntos)
//   node scripts/ensaio-carga.mjs --carga [--minutos=5] [--so-rotas=texto]      base grande, rotas, 30 pessoas, backup
//   --saida=arquivo.json   grava os números      --manter   não apaga a pasta temporária
//
// A pasta temporária nasce em TMPDIR (ou /tmp) e é apagada no fim; os servidores sobem em porta livre e são encerrados
// pelo PID. Partes: ensaio-carga-corridas.mjs (motor), -cenarios.mjs (cenários), -base.mjs (base grande), -rotas.mjs
// (cronômetro das rotas e navegação), -sem-rede.mjs (bloqueio da rede).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const arg = (nome, padrao = null) => { const a = process.argv.find((x) => x === `--${nome}` || x.startsWith(`--${nome}=`)); return a ? (a.includes('=') ? a.slice(a.indexOf('=') + 1) : true) : padrao; };
const semRede = fileURLToPath(new URL('./ensaio-carga-sem-rede.mjs', import.meta.url));
const imp = `--import ${semRede}`;
if (!(process.env.NODE_OPTIONS || '').includes(imp)) process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} ${imp}`.trim(); // todo servidor filho nasce sem rede externa

const log = (...a) => console.log(...a);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ensaio-carga-'));
const R = { quando: new Date().toISOString(), node: process.version };
const mb = (f) => { try { return Math.round(fs.statSync(f).size / 1048576); } catch { return 0; } };

async function parteCorridas() {
  const { rodarCorridas } = await import('./ensaio-carga-cenarios.mjs');
  const dir = path.join(tmp, 'corridas'); fs.mkdirSync(dir);
  const so = arg('so') ? String(arg('so')).split(',') : null;
  const { T, chamadasGateway } = await rodarCorridas(dir, { log, reps: Number(arg('reps', 30)), so });
  R.corridas = T; R.chamadas_gateway_falso = chamadasGateway;
  const falhas = T.filter((t) => t.falhas || t.erro);
  log(`\nCORRIDAS: ${T.length} cenários, ${T.reduce((s, t) => s + (t.reps || 0), 0)} repetições, ${falhas.length} cenário(s) com defeito`);
  for (const t of falhas) log(`  ✗ ${t.chave}: ${t.falhas}/${t.reps} — ${t.erro || (t.exemplos || [])[0] || ''}`);
}

/** Espera as rotinas automáticas da subida pararem de gravar (contagem das tabelas estável por 3 leituras seguidas). */
async function rotinasQuietas(E, tetoMs = 90000) {
  const tabelas = E.ler("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map((t) => t.name);
  const foto = () => Object.fromEntries(tabelas.map((t) => [t, E.ler(`SELECT COUNT(*) AS n FROM "${t}"`)[0].n]));
  let antes = foto(), iguais = 0; const t0 = Date.now();
  while (iguais < 3 && Date.now() - t0 < tetoMs) {
    await new Promise((r) => setTimeout(r, 1500));
    const agora = foto();
    iguais = tabelas.every((t) => agora[t] === antes[t]) ? iguais + 1 : 0;
    antes = agora;
  }
  return antes;
}

async function parteCarga() {
  const { baseMigrada, engordar } = await import('./ensaio-carga-base.mjs');
  const { medirRotas, navegar, memoria } = await import('./ensaio-carga-rotas.mjs');
  const dataDir = await baseMigrada(tmp, { log });
  const G = await engordar(dataDir, { log });
  const E = G.E; const banco = path.join(dataDir, 'zapdesk.db');
  R.base = { contagens: G.contagens, criados: G.criados, tempos: G.tempos, banco_mb: G.banco_mb };
  const AGORA = '2026-12-28T09:30:00-04:00';
  try {
    // ---- subida (a 1ª cria os índices da migração 212 sobre a base grande; a 2ª é a subida normal)
    let t0 = performance.now(); await E.irPara(AGORA); const subida1 = Math.round(performance.now() - t0);
    const quieto1 = await rotinasQuietas(E);
    // ---- rotinas automáticas rodando DUAS vezes (reinício do servidor no mesmo instante): nada pode duplicar
    t0 = performance.now(); await E.irPara(AGORA); const subida2 = Math.round(performance.now() - t0);
    const quieto2 = await rotinasQuietas(E);
    const cresceu = Object.keys(quieto2).filter((t) => quieto2[t] !== quieto1[t]).map((t) => ({ tabela: t, antes: quieto1[t], depois: quieto2[t] }));
    R.subida = { primeira_ms: subida1, normal_ms: subida2, memoria_mb: memoria(E.S.child.pid) };
    R.reinicio_sem_uso = { tabelas_que_mudaram: cresceu };
    log(`subida: ${subida1} ms (1ª, criando índices) / ${subida2} ms (normal); memória ${R.subida.memoria_mb} MB`);
    log(`servidor reiniciado sem ninguém usar: ${cresceu.length ? JSON.stringify(cresceu) : 'nenhuma tabela mudou'}`);
    // ---- cada rota de consulta
    const so = arg('so-rotas') ? String(arg('so-rotas')).split(',') : null;
    const M = await medirRotas(E, { log: () => {}, so });
    R.rotas = M.rotas;
    R.rotas_resumo = { total: M.rotas.length, acima_1s: M.rotas.filter((r) => r.ms > 1000).length, acima_300ms: M.rotas.filter((r) => r.ms > 300).length, erro_5xx: M.rotas.filter((r) => r.status >= 500 || r.status === 0).length,
      status: M.rotas.reduce((a, r) => { a[r.status] = (a[r.status] || 0) + 1; return a; }, {}), memoria_mb_depois: memoria(E.S.child.pid) };
    log(`rotas: ${JSON.stringify(R.rotas_resumo)}`);
    for (const r of [...M.rotas].sort((a, b) => b.ms - a.ms).slice(0, 15)) log(`  ${String(r.ms).padStart(6)} ms  ${r.status}  ${r.url}`);
    // ---- uma operação completa sobre a base grande (o dia a dia continua funcionando)
    const adm = E.de('admin');
    // ---- cópia de segurança
    t0 = performance.now(); const bk = await adm.tenta('POST', '/api/backup/run', {}); const backupMs = Math.round(performance.now() - t0);
    R.backup = { status: bk.status, ms: backupMs, resposta: JSON.stringify(bk.body).slice(0, 300) };
    log(`backup: ${bk.status} em ${backupMs} ms — ${R.backup.resposta}`);
    // ---- 30 pessoas navegando
    if (!so) {
      R.navegacao = await navegar(E, G.pessoas, { minutos: Number(arg('minutos', 5)), log });
      for (const t of R.navegacao.telas?.slice(0, 8) || []) log(`  ${t.tela}: n=${t.n} p50=${t.p50} p95=${t.p95} máx=${t.max}`);
    }
    R.banco = { mb: mb(banco), wal_mb: mb(`${banco}-wal`) };
    log(`banco: ${R.banco.mb} MB (+${R.banco.wal_mb} MB de WAL)`);
  } finally { await E.parar(); }
  // ---- rotinas automáticas rodando DUAS vezes (um processo por passada = reinício do servidor) e a régua em DOIS processos juntos
  const rot = (p) => new Promise((resolve) => {
    const c = spawn(process.execPath, [fileURLToPath(new URL('./ensaio-carga-rotinas.mjs', import.meta.url)), dataDir, String(p)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('exit', (code) => { const m = out.match(/^RESULTADO (.*)$/m); resolve(m ? JSON.parse(m[1]) : { erro: `saiu com ${code}: ${out.slice(-600)}` }); });
  });
  const p1 = await rot(1); const p2 = await rot(2); const [p3a, p3b] = await Promise.all([rot(3), rot(3)]);
  const juntos = [...(p3a.regua?.envios || []), ...(p3b.regua?.envios || [])];
  const curto = (x) => (x.regua ? { ...x, regua: { ...x.regua, envios: undefined } } : x);
  R.rotinas = { primeira: curto(p1), segunda_apos_reinicio: curto(p2), regua_dois_processos_juntos: { a: curto(p3a).regua || p3a, b: curto(p3b).regua || p3b, enviados: juntos.length, repetidos: juntos.length - new Set(juntos).size } };
  log(`rotinas, 1ª passada: régua ${p1.regua?.enviados} envio(s) de ${p1.regua?.previstas} previstos; ${p1.bloqueio_inadimplente?.retorno?.changed} cliente(s) em débito; ${p1.expiracao_reserva?.expirados} reserva(s) expirada(s); ${p1.recorrentes?.lancadas} conta(s) recorrente(s)`);
  log(`rotinas, 2ª passada (reinício): régua ${p2.regua?.enviados}; em débito ${p2.bloqueio_inadimplente?.retorno?.changed}; expiradas ${p2.expiracao_reserva?.expirados}; recorrentes ${p2.recorrentes?.lancadas} — tudo tem de ser 0`);
  log(`régua em dois processos juntos (dia seguinte): ${juntos.length} envio(s), ${R.rotinas.regua_dois_processos_juntos.repetidos} repetido(s)${p3a.erro || p3b.erro ? ` — ERRO: ${p3a.erro || p3b.erro}` : ''}`);
}

let codigo = 0;
try {
  if (!arg('corridas') && !arg('carga')) { log('Use --corridas e/ou --carga (veja o cabeçalho deste arquivo).'); codigo = 2; }
  if (arg('corridas')) await parteCorridas();
  if (arg('carga')) await parteCarga();
  if (arg('saida')) { fs.writeFileSync(String(arg('saida')), JSON.stringify(R, null, 1)); log(`números gravados em ${arg('saida')}`); }
} catch (err) { console.error('ENSAIO INTERROMPIDO:', err?.stack || err); codigo = 1; } finally {
  if (arg('manter')) log(`pasta mantida: ${tmp}`); else fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(codigo);
