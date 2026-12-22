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
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { semear } from './manual-capturas-dados.mjs';
const { ROTEIRO } = await import(process.env.MANUAL_ROTEIRO || './manual-capturas-roteiro.mjs'); // MANUAL_ROTEIRO: roteiro de ensaio

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const DESTINO = process.env.MANUAL_IMG_DEST || path.join(RAIZ, 'public', 'manual', 'img'); // MANUAL_IMG_DEST: grava em outra pasta (ensaio)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36';
const QUALIDADE = 70;
const args = process.argv.slice(2);
const opcao = (n) => args.includes(`--${n}`);
const filtros = args.filter((a) => !a.startsWith('--'));
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

if (opcao('lista')) { for (const r of ROTEIRO) console.log(`${r.arquivo}.webp`); process.exit(0); }

function acharPlaywright() {
  const pastas = [process.env.PLAYWRIGHT_DIR, path.join(RAIZ, 'node_modules', 'playwright'), '/opt/node-tools/node_modules/playwright', '/usr/local/lib/node_modules/playwright', '/usr/lib/node_modules/playwright'].filter(Boolean);
  for (const p of pastas) { try { return createRequire(path.join(p, 'package.json'))(p); } catch { /* tenta a próxima */ } }
  throw new Error('Playwright não encontrado. Instale fora do projeto (npm i -g playwright) e aponte PLAYWRIGHT_DIR para a pasta do pacote.');
}
const acharChrome = () => [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean).find((p) => fs.existsSync(p));

async function paraWebp(png, destino) {
  try {
    const sharp = (await import('sharp')).default;
    await sharp(png).webp({ quality: QUALIDADE, effort: 6 }).toFile(destino);
    return;
  } catch (err) { if (!/Cannot find package|ERR_MODULE_NOT_FOUND/.test(String(err?.code || err?.message))) throw err; }
  const tmp = `${destino}.png`;
  fs.writeFileSync(tmp, png);
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp, '-c:v', 'libwebp', '-quality', String(QUALIDADE), destino]);
  fs.rmSync(tmp, { force: true });
  if (r.status !== 0) throw new Error(`Não foi possível converter para WebP (sem sharp e sem ffmpeg): ${r.stderr || r.error}`);
}

const portaLivre = () => new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });

async function subirServidor(dataDir) {
  const port = await portaLivre();
  const base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, DATA_DIR: dataDir, PORT: String(port), DOCS_ENCRYPTION_KEY: '', ZAPDESK_2FA_EMERGENCIA_OFF: '1' };
  for (const k of ['ANTHROPIC_API_KEY', 'DROPBOX_TOKEN', 'DROPBOX_REFRESH_TOKEN', 'SMTP_HOST', 'WA_TOKEN', 'ZAPDESK_MCP_READ_TOKEN', 'ZAPDESK_MCP_ACTION_TOKEN']) delete env[k];
  const child = spawn(process.execPath, ['src/server.js'], { cwd: RAIZ, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = { logs: '' };
  child.stdout.on('data', (d) => { out.logs += d; });
  child.stderr.on('data', (d) => { out.logs += d; });
  for (let i = 0; i < 1200 && child.exitCode == null; i++) {
    if (out.logs.includes(`rodando em http://localhost:${port}`)) { try { if ((await fetch(`${base}/api/me`)).status === 401) return { child, base, out }; } catch { /* subindo */ } }
    await pausa(100);
  }
  if (child.exitCode == null) child.kill('SIGTERM');
  throw new Error(`O servidor não subiu:\n${out.logs.slice(-2000)}`);
}

/** Cliente HTTP com o cookie de sessão (o mesmo caminho que a tela usa). */
async function clienteHttp(base, username, password) {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA }, body: JSON.stringify({ username, password, adiar: true }) });
  if (!r.ok) throw new Error(`login ${username}: ${r.status} ${await r.text()}`);
  const cookies = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]);
  const chamar = async (metodo, url, corpo) => {
    const form = corpo instanceof FormData;
    const res = await fetch(base + url, { method: metodo, headers: { ...(form ? {} : { 'content-type': 'application/json' }), 'user-agent': UA, cookie: cookies.join('; ') }, body: corpo == null ? undefined : (form ? corpo : JSON.stringify(corpo)) });
    const texto = await res.text();
    let json; try { json = JSON.parse(texto); } catch { json = { _texto: texto.slice(0, 300) }; }
    return { status: res.status, body: json };
  };
  const falhas = [];
  /** Chama e devolve o corpo; se o servidor recusar, anota (o roteiro segue) e devolve {}. */
  const pedir = (metodo) => async (url, corpo) => {
    const r2 = await chamar(metodo, url, corpo);
    if (r2.status >= 400) { falhas.push(`${metodo} ${url} → ${r2.status} ${JSON.stringify(r2.body).slice(0, 220)}`); return {}; }
    return r2.body;
  };
  return { cookies, chamar, falhas, get: pedir('GET'), post: pedir('POST'), put: pedir('PUT'), del: pedir('DELETE') };
}

const dataDir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'manual-capturas-'));
let servidor = null; let browser = null; let saida = 0;
try {
  servidor = await subirServidor(dataDir);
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
    const feitos = await capturar({ browser, base: servidor.base, cookies: api.cookies, dados, api, roteiro: ROTEIRO.filter((r) => !filtros.length || filtros.some((f) => r.arquivo.startsWith(f))), gravar: async (nome, png) => { fs.mkdirSync(DESTINO, { recursive: true }); await paraWebp(png, path.join(DESTINO, `${nome}.webp`)); }, UA });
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
