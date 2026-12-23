// ---------------------------------------------------------------------------
// Saúde do sistema (Missão 016): o administrador vê no painel, sem terminal,
// se está tudo funcionando — banco, WhatsApp, backup, disco, atualização
// automática e erros recentes — e recebe notificação quando algo dá errado.
//
// Atualização: o docker-compose monta o código baixado no servidor em
// /app/.repo (somente leitura). Se os arquivos que estão rodando forem
// diferentes dos baixados por mais de 20 minutos, a última atualização não
// foi aplicada (normalmente porque algum teste falhou na montagem).
// ---------------------------------------------------------------------------
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { db, DATA_DIR, getSetting } from './db.js';

const now = () => Math.floor(Date.now() / 1000);
export const startedAt = now();
const APP_DIR = process.env.APP_DIR || path.resolve('.');
const REPO_DIR = process.env.REPO_DIR || path.join(APP_DIR, '.repo');
const UPDATE_GRACE = 20 * 60;

// ------------------------------------------------------- erros recentes
const errors = [];
const MAX_ERRORS = 60;
const origError = console.error.bind(console);
/** Guarda os últimos erros (só em memória) para mostrar ao administrador. */
console.error = (...args) => {
  try {
    const text = args.map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(' ');
    errors.push({ at: now(), text: text.replace(/\s+/g, ' ').slice(0, 300) });
    if (errors.length > MAX_ERRORS) errors.shift();
  } catch { /* nunca atrapalha o log */ }
  origError(...args);
};
process.on('unhandledRejection', (err) => console.error('Erro não tratado:', err?.message || err));
export const recentErrors = (since = 0) => errors.filter((e) => e.at >= since);

// ------------------------------------------------------- versão
/** Impressão digital dos arquivos de código (src/ e public/) de uma pasta. */
export function codeFingerprint(root) {
  const h = crypto.createHash('sha256');
  let files = 0;
  const walk = (dir, rel) => {
    let list;
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, `${rel}/${e.name}`);
      else if (e.isFile()) { h.update(`${rel}/${e.name}\0`); h.update(fs.readFileSync(full)); files++; }
    }
  };
  for (const d of ['src', 'public']) walk(path.join(root, d), d);
  return files ? h.digest('hex').slice(0, 16) : null;
}

/** Commit atual do repositório baixado (lê a pasta .git sem precisar do git instalado). */
export function repoCommit(repo = REPO_DIR) {
  try {
    const gitDir = path.join(repo, '.git');
    let head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    let hash = head;
    if (head.startsWith('ref: ')) {
      const ref = head.slice(5);
      const loose = path.join(gitDir, ref);
      if (fs.existsSync(loose)) hash = fs.readFileSync(loose, 'utf8').trim();
      else {
        const packed = fs.readFileSync(path.join(gitDir, 'packed-refs'), 'utf8').split('\n').find((l) => l.endsWith(` ${ref}`));
        hash = packed ? packed.split(' ')[0] : null;
      }
    }
    if (!/^[0-9a-f]{40}$/.test(hash || '')) return null;
    let message = null, date = null;
    try { // objeto "solto" (o git pull costuma deixar assim); se estiver compactado, fica só o código
      const raw = zlib.inflateSync(fs.readFileSync(path.join(gitDir, 'objects', hash.slice(0, 2), hash.slice(2)))).toString('utf8');
      const body = raw.slice(raw.indexOf('\0') + 1);
      const committer = /^committer .* (\d+) [+-]\d{4}$/m.exec(body);
      date = committer ? Number(committer[1]) : null;
      message = body.split('\n\n').slice(1).join('\n\n').split('\n')[0].slice(0, 120) || null;
    } catch { /* compactado */ }
    return { hash: hash.slice(0, 7), message, date };
  } catch { return null; }
}

const runningPrint = codeFingerprint(APP_DIR);
let diffSince = null;
export function versionInfo(nowS = now()) {
  const repoPrint = fs.existsSync(path.join(REPO_DIR, 'src')) ? codeFingerprint(REPO_DIR) : null;
  const commit = repoCommit();
  let update = 'desconhecido';
  if (repoPrint && runningPrint) {
    if (repoPrint === runningPrint) { update = 'em_dia'; diffSince = null; }
    else {
      diffSince = diffSince || nowS;
      update = nowS - diffSince > UPDATE_GRACE ? 'nao_aplicada' : 'atualizando';
    }
  }
  return { update, commit, started_at: startedAt, running: runningPrint, downloaded: repoPrint, diff_since: diffSince };
}
export const _resetVersion = () => { diffSince = null; };

// ------------------------------------------------------- disco
function dirSize(dir, limit = 200000) {
  let total = 0, n = 0;
  const walk = (d) => {
    let list; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (++n > limit) return;
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else { try { total += fs.statSync(full).size; } catch { /* sumiu */ } }
    }
  };
  walk(dir);
  return total;
}
let sizeCache = { at: 0, v: null };
export function diskInfo(nowS = now()) {
  let free = null, total = null;
  try { const s = fs.statfsSync(DATA_DIR); free = s.bavail * s.bsize; total = s.blocks * s.bsize; } catch { /* sem suporte */ }
  if (!sizeCache.v || nowS - sizeCache.at > 3600) {
    const file = (f) => { try { return fs.statSync(path.join(DATA_DIR, f)).size; } catch { return 0; } };
    sizeCache = { at: nowS, v: { db: file('zapdesk.db') + file('zapdesk.db-wal'), media: dirSize(path.join(DATA_DIR, 'media')), backups: dirSize(path.join(DATA_DIR, 'backups')), docs: dirSize(path.join(DATA_DIR, 'docs')) } };
  }
  return { free, total, ...sizeCache.v };
}

// ------------------------------------------------------- checagens
const GB = 1024 ** 3;
const MB = 1024 ** 2;
const fmtBytes = (b) => (b == null ? '?' : b >= GB ? `${(b / GB).toFixed(1).replace('.', ',')} GB` : `${Math.round(b / MB)} MB`);

let waDownSince = null;
// 213: checagens extras registradas por outros módulos (teste de restauração do backup, chave dos documentos)
const maisChecagens = [];
export function registrarChecagem(fn) { maisChecagens.push(fn); }
/** Lista de checagens: { key, label, status: ok|aviso|erro, detail }. */
export function healthChecks({ waState, nowS = now() } = {}) {
  const checks = [];
  // banco
  try { db.prepare('SELECT 1').get(); checks.push({ key: 'banco', label: 'Banco de dados', status: 'ok', detail: 'Respondendo' }); }
  catch (err) { checks.push({ key: 'banco', label: 'Banco de dados', status: 'erro', detail: err.message }); }

  // WhatsApp
  const st = waState?.status || 'desconhecido';
  if (st === 'conectado') waDownSince = null; else waDownSince = waDownSince || nowS;
  const downMin = waDownSince ? Math.floor((nowS - waDownSince) / 60) : 0;
  checks.push({ key: 'whatsapp', label: 'WhatsApp', status: st === 'conectado' ? 'ok' : downMin >= 10 ? 'erro' : 'aviso',
    detail: st === 'conectado' ? `Conectado${waState?.me ? ` (${String(waState.me).split(':')[0].split('@')[0]})` : ''}` : `${st === 'qr' ? 'Esperando leitura do QR Code' : 'Desconectado'}${downMin ? ` há ${downMin} min` : ''}` });

  // backup
  let last = null; try { last = JSON.parse(getSetting('last_backup') || 'null'); } catch { last = null; }
  const lastAt = last?.at ? Math.floor(Date.parse(last.at) / 1000) : null;
  const ageH = lastAt ? (nowS - lastAt) / 3600 : null;
  let bst = 'ok', bdet;
  if (!last) { bst = nowS - startedAt > 30 * 3600 ? 'erro' : 'aviso'; bdet = 'Nenhum backup feito ainda (roda todo dia a partir das 3h)'; }
  else if (last.error) { bst = 'erro'; bdet = `Último backup falhou: ${last.error}`; }
  else if (ageH > 36) { bst = 'erro'; bdet = `Último backup há ${Math.round(ageH)} horas`; }
  else {
    bdet = `Feito ${new Date(lastAt * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`;
    if (last.verified) bdet += ` · conferido (${fmtBytes(last.verified.size)}, ${last.verified.messages ?? '?'} mensagens)`;
    if (last.dropbox === 'ok') bdet += ' · cópia no Dropbox';
    else if (!getSetting('dropbox_refresh_token')) { bst = 'aviso'; bdet += ' · só no servidor (ligue o Dropbox em Ajustes › Backup para ter uma cópia fora)'; }
  }
  checks.push({ key: 'backup', label: 'Backup', status: bst, detail: bdet });
  for (const fn of maisChecagens) { try { checks.push(...fn(nowS)); } catch { /* checagem extra nunca derruba o painel */ } } // 213

  // disco
  const d = diskInfo(nowS);
  if (d.free != null && d.total) {
    const pct = (d.free / d.total) * 100;
    const ds = d.free < 500 * MB || pct < 3 ? 'erro' : d.free < 2 * GB || pct < 10 ? 'aviso' : 'ok';
    checks.push({ key: 'disco', label: 'Espaço em disco', status: ds, detail: `${fmtBytes(d.free)} livres de ${fmtBytes(d.total)} (${Math.round(pct)}%) · banco ${fmtBytes(d.db)} · arquivos ${fmtBytes(d.media)} · backups ${fmtBytes(d.backups)}` });
  }

  // atualização automática
  const v = versionInfo(nowS);
  const ver = v.commit ? `versão ${v.commit.hash}${v.commit.message ? ` — "${v.commit.message}"` : ''}` : 'versão desconhecida';
  checks.push({ key: 'atualizacao', label: 'Atualização automática',
    status: v.update === 'nao_aplicada' ? 'erro' : v.update === 'em_dia' || v.update === 'atualizando' ? 'ok' : 'aviso',
    detail: v.update === 'em_dia' ? `Em dia: ${ver}` : v.update === 'atualizando' ? `Instalando a ${ver}…`
      : v.update === 'nao_aplicada' ? `A ${ver} foi baixada mas NÃO entrou no ar (algum teste ou a montagem falhou). A versão anterior continua funcionando.`
        : 'Não foi possível conferir (o servidor ainda não tem a configuração nova; ela entra na próxima atualização)' });

  // erros recentes
  const errs = recentErrors(nowS - 3600);
  checks.push({ key: 'erros', label: 'Erros na última hora', status: errs.length >= 20 ? 'aviso' : 'ok', detail: errs.length ? `${errs.length} erro(s) registrados` : 'Nenhum' });

  // memória
  const rss = process.memoryUsage().rss;
  checks.push({ key: 'memoria', label: 'Memória do sistema', status: rss > 1.5 * GB ? 'aviso' : 'ok', detail: `${fmtBytes(rss)} em uso · no ar desde ${new Date(startedAt * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` });

  const worst = checks.some((c) => c.status === 'erro') ? 'erro' : checks.some((c) => c.status === 'aviso') ? 'aviso' : 'ok';
  return { status: worst, checks, version: v, disk: d };
}

// ------------------------------------------------------- alertas
const alerted = new Map(); // key -> { status, at }
/**
 * Avisa os administradores (notificação no celular) quando uma checagem vira "erro".
 * Repete no máximo a cada 12 horas para o mesmo problema; avisa quando volta ao normal.
 */
export function alertsFor(checks, nowS = now()) {
  const out = [];
  for (const c of checks) {
    const prev = alerted.get(c.key);
    if (c.status === 'erro') {
      if (!prev || prev.status !== 'erro' || nowS - prev.at > 12 * 3600) { out.push({ title: `⚠️ ZapDesk: ${c.label}`, body: c.detail, key: c.key }); alerted.set(c.key, { status: 'erro', at: nowS }); }
    } else if (prev?.status === 'erro') {
      out.push({ title: `✅ ZapDesk: ${c.label} normalizado`, body: c.detail, key: c.key });
      alerted.set(c.key, { status: c.status, at: nowS });
    }
  }
  return out;
}
export const _resetAlerts = () => alerted.clear();
