// Frente 205 — AMBIENTE LOCAL das ferramentas de quem desenvolve (capturas do Manual e QA de telas).
// Sobe o servidor num banco vazio e temporário, entra como administrador e acha o Playwright/Chrome instalados FORA
// do projeto (não são dependência: nada disto roda no servidor nem entra em `npm test`).
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const RAIZ = fileURLToPath(new URL('..', import.meta.url));
export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36';
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

/** O pacote "playwright" instalado fora do projeto (PLAYWRIGHT_DIR aponta a pasta, se não estiver nos lugares de sempre). */
export function acharPlaywright() {
  const pastas = [process.env.PLAYWRIGHT_DIR, path.join(RAIZ, 'node_modules', 'playwright'), '/opt/node-tools/node_modules/playwright', '/usr/local/lib/node_modules/playwright', '/usr/lib/node_modules/playwright'].filter(Boolean);
  for (const p of pastas) { try { return createRequire(path.join(p, 'package.json'))(p); } catch { /* tenta a próxima */ } }
  throw new Error('Playwright não encontrado. Instale fora do projeto (npm i -g playwright) e aponte PLAYWRIGHT_DIR para a pasta do pacote.');
}
/** O executável do Chrome/Chromium (CHROME aponta outro). */
export const acharChrome = () => [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean).find((p) => fs.existsSync(p));


export const portaLivre = () => new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });

/**
 * Sobe `node src/server.js` com o banco em `dataDir`. A verificação em duas etapas fica desligada SÓ neste processo
 * (banco temporário). `demo: true` faz o banco novo nascer com a empresa fictícia (ZAPDESK_DEMO=1, docs/QA-TELAS.md).
 */
export async function subirServidor(dataDir, { porta = 0, demo = false } = {}) {
  const port = porta || await portaLivre();
  const base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, DATA_DIR: dataDir, PORT: String(port), DOCS_ENCRYPTION_KEY: '', ZAPDESK_2FA_EMERGENCIA_OFF: '1', ...(demo ? { ZAPDESK_DEMO: '1' } : {}) };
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
export async function clienteHttp(base, username = 'admin', password = 'admin123') {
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
  return { base, cookies, chamar, falhas, get: pedir('GET'), post: pedir('POST'), put: pedir('PUT'), del: pedir('DELETE') }; // 211: base, para as chamadas públicas (chat do site)
}

// 224 (P-222b): conexão ociosa derrubada entre uma chamada e outra. O Node reaproveita a conexão com o servidor local; o
// servidor fecha a que ficou parada (5 s) e, se o roteiro estava ocupado nesse meio-tempo (gerar a base de origem, tirar
// o retrato do banco), o pedido seguinte é escrito numa conexão já fechada: "fetch failed" com EPIPE (ou ECONNRESET,
// "other side closed"), ANTES de o servidor receber o pedido.
const CAIU = /EPIPE|ECONNRESET|UND_ERR_SOCKET|other side closed|socket hang up/i;
/** Código do erro de conexão ("EPIPE", "ECONNRESET"…) ou ''. */
export const codigoDaQueda = (e) => String(e?.cause?.code || e?.code || '');
/** O erro é de conexão derrubada (e não uma recusa do servidor)? */
export const conexaoCaiu = (e) => !!e && (CAIU.test(codigoDaQueda(e)) || CAIU.test(String(e.cause?.message || '')));
/**
 * Roda `fn`; se a conexão caiu, tenta UMA vez de novo. `pode(e)` decide se o pedido pode ser repetido (padrão: sim).
 * Outro erro — ou a segunda queda — sobe para quem chamou.
 */
export async function comUmaNovaTentativa(fn, { aviso = () => {}, pode = () => true } = {}) {
  try { return await fn(1); } catch (e) {
    if (!conexaoCaiu(e) || !pode(e)) throw e;
    aviso(e);
    return fn(2);
  }
}
/** Pedido que pode ser repetido depois de uma queda: leitura (GET) sempre; envio só quando nem chegou a ser escrito (EPIPE). */
export const podeRepetir = (metodo, e) => String(metodo).toUpperCase() === 'GET' || codigoDaQueda(e) === 'EPIPE';
