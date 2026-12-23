// Frente 198 — CAPTURA DAS IMAGENS DO MANUAL (public/manual/img/). Ferramenta de quem desenvolve; não roda no servidor.
//
// O que faz: sobe o servidor num banco VAZIO e temporário, cadastra um conjunto de dados 100% FICTÍCIOS
// (scripts/manual-capturas-dados.mjs), abre cada tela no navegador (Playwright, 1366×768, tema claro, escala 1),
// recorta a área útil do módulo e grava a imagem leve (WebP qualidade 70) em public/manual/img/.
//
// Uso (na raiz do repositório):
//   node scripts/manual-capturas.mjs                 refaz todas as imagens
//   node scripts/manual-capturas.mjs frota comercial só as imagens cujo nome começa com "frota" ou "comercial"
//   node scripts/manual-capturas.mjs --lista         só mostra os nomes das imagens que o roteiro produz
//   node scripts/manual-capturas.mjs --dados         só cadastra os dados fictícios e mostra o que o servidor recusou
//   node scripts/manual-capturas.mjs --servidor      sobe o servidor com os dados fictícios e deixa no ar (para olhar)
// Precisa de: Playwright e um Chrome/Chromium (não são dependência do projeto: o script procura a instalação global;
//   aponte PLAYWRIGHT_DIR para a pasta do pacote "playwright" e CHROME para o executável, se precisar) e do "sharp"
//   (já vem em node_modules) ou, na falta dele, do ffmpeg, para converter o PNG em WebP.
// Depois de capturar: node --test test/185-manual.test.js (confere peso, texto alternativo, legenda e imagem órfã).
// Como dar nome, legenda e onde citar a imagem: docs/MANUAL.md.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { semear } from './manual-capturas-dados.mjs';
import { acharPlaywright, acharChrome, subirServidor, clienteHttp } from './ambiente-local.mjs'; // 205: o mesmo ambiente serve ao QA de telas
const { ROTEIRO } = await import(process.env.MANUAL_ROTEIRO || './manual-capturas-roteiro.mjs'); // MANUAL_ROTEIRO: roteiro de ensaio

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const DESTINO = process.env.MANUAL_IMG_DEST || path.join(RAIZ, 'public', 'manual', 'img'); // MANUAL_IMG_DEST: grava em outra pasta (ensaio)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36';
const QUALIDADE = 70;
const args = process.argv.slice(2);
const opcao = (n) => args.includes(`--${n}`);
const filtros = args.filter((a) => !a.startsWith('--'));

if (opcao('lista')) { for (const r of ROTEIRO) console.log(`${r.arquivo}.webp`); process.exit(0); }

const PESO_MAX = 118 * 1024; // 206: o teste recusa imagem acima de 120 KB; a que passar perde altura (corta o rodapé) até caber
const INFO = {};             // 206: o que cada foto mostra (MANUAL_IMG_INFO=arquivo.json grava para apoiar o texto alternativo)
async function paraWebp(png, destino) {
  try {
    const sharp = (await import('sharp')).default;
    let img = sharp(png); const meta = await img.metadata(); let altura = meta.height;
    for (;;) {
      const buf = await img.webp({ quality: QUALIDADE, effort: 6 }).toBuffer();
      if (buf.length <= PESO_MAX || altura <= 260) { fs.writeFileSync(destino, buf); break; }
      altura = Math.max(260, Math.floor(altura * 0.85));
      img = sharp(png).extract({ left: 0, top: 0, width: meta.width, height: altura });
    }
    return;
  } catch (err) { if (!/Cannot find package|ERR_MODULE_NOT_FOUND/.test(String(err?.code || err?.message))) throw err; }
  const tmp = `${destino}.png`;
  fs.writeFileSync(tmp, png);
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp, '-c:v', 'libwebp', '-quality', String(QUALIDADE), destino]);
  fs.rmSync(tmp, { force: true });
  if (r.status !== 0) throw new Error(`Não foi possível converter para WebP (sem sharp e sem ffmpeg): ${r.stderr || r.error}`);
}

const dataDir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'manual-capturas-'));
let servidor = null; let browser = null; let saida = 0;
try {
  servidor = await subirServidor(dataDir, { demo: true });
  console.log(`Servidor de captura no ar (PID ${servidor.child.pid}) em ${servidor.base} — banco temporário em ${dataDir}`);
  const api = await clienteHttp(servidor.base, 'admin', 'admin123');
  const dados = await semear(api, { dataDir });
  if (api.falhas.length) console.log(`\nDados fictícios: ${api.falhas.length} chamada(s) recusada(s) pelo servidor:\n  ${api.falhas.join('\n  ')}\n`);
  if (opcao('servidor')) {
    fs.writeFileSync(path.join(dataDir, 'sessao.json'), JSON.stringify({ base: servidor.base, cookies: api.cookies, dados }, null, 1));
    console.log(`Servidor no ar com os dados fictícios. Usuário admin, senha admin123. Sessão em ${path.join(dataDir, 'sessao.json')}. Ctrl+C encerra.`);
    await new Promise((r) => { process.on('SIGINT', r); process.on('SIGTERM', r); });
  } else if (!opcao('dados')) {
    const { chromium } = acharPlaywright();
    browser = await chromium.launch({ executablePath: acharChrome(), headless: true, args: ['--lang=pt-BR'], env: { ...process.env, LANG: 'pt_BR.UTF-8', LANGUAGE: 'pt_BR', LC_ALL: 'pt_BR.UTF-8' } }); // datas e horas dos campos no formato brasileiro
    const { capturar } = await import('./manual-capturas-tela.mjs');
    const feitos = await capturar({ browser, base: servidor.base, cookies: api.cookies, dados, api, roteiro: ROTEIRO.filter((r) => !filtros.length || filtros.some((f) => r.arquivo.startsWith(f))), gravar: async (nome, png, info) => { fs.mkdirSync(DESTINO, { recursive: true }); await paraWebp(png, path.join(DESTINO, `${nome}.webp`)); if (info) INFO[nome] = info; }, UA });
    if (process.env.MANUAL_IMG_INFO) fs.writeFileSync(process.env.MANUAL_IMG_INFO, JSON.stringify(INFO, null, 1));
    let total = 0; let maior = ['', 0];
    for (const n of fs.readdirSync(DESTINO)) { const t = fs.statSync(path.join(DESTINO, n)).size; total += t; if (t > maior[1]) maior = [n, t]; }
    console.log(`\n${feitos.ok.length} imagem(ns) gravada(s) em public/manual/img/. Pasta: ${(total / 1024 / 1024).toFixed(2)} MB; maior arquivo: ${maior[0]} (${Math.round(maior[1] / 1024)} KB).`);
    if (feitos.falhas.length) { saida = 1; console.log(`\nNão saíram (${feitos.falhas.length}):\n  ${feitos.falhas.join('\n  ')}`); }
  }
} catch (err) {
  saida = 1;
  console.error(err);
  if (servidor) console.error(servidor.out.logs.slice(-1500));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (servidor?.child.exitCode == null) { servidor.child.kill('SIGTERM'); await new Promise((r) => { servidor.child.once('exit', r); setTimeout(r, 5000); }); }
  fs.rmSync(dataDir, { recursive: true, force: true });
}
process.exit(saida);
