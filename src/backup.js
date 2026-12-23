import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { db, DATA_DIR, getSetting, setSetting } from './db.js';
import * as arquivos from './backup-arquivos.js';
import { logIntegration } from './core/integracoes-log.js';
import { docsKey, encryptFile } from './core/docs-crypto.js';
import { requirePerm, PermissionError } from './core/permissions.js';
import { audit } from './core/tenancy.js';

// Backup diário do banco (conversas, usuários, configurações):
// cópia local dos últimos 14 dias + envio opcional para o Dropbox.
// Os arquivos (fotos, documentos, boletos, mídias) vão em seguida, cifrados e incrementais: ./backup-arquivos.js.
// 159 (R1 da auditoria 157): a cópia do banco também sobe CIFRADA (AES-256-GCM), com a MESMA chave dos arquivos
// (chave 1 do arquivo de chaves de recuperação: DOCS_ENCRYPTION_KEY ou data/docs.key), como zapdesk-dia-DD.db.zde.
// A cifra só vale depois que um ADMINISTRADOR confirma em Ajustes › Backup que baixou e guardou as chaves de
// recuperação fora do Dropbox (P-14): sem isso, a perda do servidor deixaria a cópia irrecuperável. Desligada (padrão),
// ou sem chave configurada, sobe sem cifra como antes (perder o backup é pior) e deixa aviso no painel e no log.
// A cópia local no servidor (data/backups) não muda. Restaurar: src/tools/restaurar-banco.mjs.
// A sessão do WhatsApp não entra (o WhatsApp se reconecta pelo código).

const BACKUP_DIR = path.join(DATA_DIR, 'backups');
fs.mkdirSync(BACKUP_DIR, { recursive: true });
const KEEP_LOCAL = 14;

function today() {
  // Data no fuso da empresa (YYYY-MM-DD) e hora local
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: getSetting('timezone') || 'America/Cuiaba', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), day: p.day };
}

/** Cria uma cópia consistente do banco (pode rodar com o sistema em uso). */
export async function snapshot(file) {
  await db.backup(file);
  return file;
}

/**
 * Confere a cópia: abre o arquivo, roda a verificação de integridade do SQLite e conta
 * os registros principais. Lança erro se a cópia estiver ruim.
 */
export function verifyBackup(file) {
  const size = fs.statSync(file).size;
  if (size < 4096) throw new Error('a cópia ficou vazia');
  const b = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const check = b.prepare('PRAGMA quick_check').pluck().all();
    if (check.length !== 1 || check[0] !== 'ok') throw new Error(`a cópia está corrompida (${String(check[0]).slice(0, 120)})`);
    const count = (t) => { try { return b.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get(); } catch { return null; } };
    return { size, chats: count('chats'), messages: count('messages'), users: count('users'), customers: count('customers') };
  } finally { b.close(); }
}

function pruneLocal() {
  const files = fs.readdirSync(BACKUP_DIR).filter((f) => /^zapdesk-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  for (const f of files.slice(0, Math.max(0, files.length - KEEP_LOCAL))) fs.rmSync(path.join(BACKUP_DIR, f), { force: true });
}

// ---------- Dropbox (conexão por código, sem senha guardada) ----------
const DBX_AUTH = 'https://www.dropbox.com/oauth2/authorize';
const DBX_TOKEN = 'https://api.dropboxapi.com/oauth2/token';
const DBX_UPLOAD = 'https://content.dropboxapi.com/2/files/upload';

export const dropboxConnected = () => !!getSetting('dropbox_refresh_token');

/** Passo 1: gera o link de autorização (PKCE: o app do Dropbox não precisa de senha secreta). */
export function dropboxStart(appKey) {
  const key = String(appKey || '').trim();
  if (!/^[a-z0-9]{8,40}$/i.test(key)) throw new Error('Chave do app (App key) inválida. Copie de dropbox.com/developers › seu app › Settings.');
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  setSetting('dropbox_app_key', key);
  setSetting('dropbox_verifier', verifier);
  const q = new URLSearchParams({ client_id: key, response_type: 'code', token_access_type: 'offline', code_challenge: challenge, code_challenge_method: 'S256' });
  return `${DBX_AUTH}?${q}`;
}

/** Passo 2: troca o código colado pelo acesso permanente. */
export async function dropboxFinish(code) {
  const body = new URLSearchParams({
    code: String(code || '').trim(), grant_type: 'authorization_code',
    client_id: getSetting('dropbox_app_key') || '', code_verifier: getSetting('dropbox_verifier') || '',
  });
  const r = await fetch(DBX_TOKEN, { method: 'POST', body });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.refresh_token) throw new Error(`O Dropbox recusou o código (${data.error_description || data.error || r.status}). Gere um novo e tente de novo.`);
  setSetting('dropbox_refresh_token', data.refresh_token);
  setSetting('dropbox_verifier', '');
  return true;
}

export function dropboxDisconnect() {
  setSetting('dropbox_refresh_token', '');
  tokenCache = { token: null, until: 0, refresh: null };
}

// O acesso dura ~4 h: guardado em memória e renovado com folga (o portal faz várias chamadas seguidas)
let tokenCache = { token: null, until: 0, refresh: null };
export async function dropboxAccessToken() {
  const refresh = getSetting('dropbox_refresh_token');
  if (!refresh) throw new Error('O Dropbox não está conectado (Ajustes › Backup)');
  if (tokenCache.token && tokenCache.refresh === refresh && Date.now() < tokenCache.until) return tokenCache.token;
  const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: getSetting('dropbox_app_key') });
  const r = await dbxFetch(DBX_TOKEN, { method: 'POST', body });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.access_token) throw new Error(`Falha ao renovar acesso ao Dropbox (${data.error_description || data.error || r.status})`);
  tokenCache = { token: data.access_token, until: Date.now() + Math.max(60, (Number(data.expires_in) || 14400) - 600) * 1000, refresh };
  return data.access_token;
}

// Testes trocam o fetch (sem rede). Produção usa o fetch global.
let dbxFetch = (...a) => fetch(...a);
export function setDropboxFetch(f) { dbxFetch = f || ((...a) => fetch(...a)); tokenCache = { token: null, until: 0, refresh: null }; }

// ---------- cifra da cópia do banco (159) ----------
export const BANCO_AAD = 'backup:banco';
export const AVISO_DESLIGADA = 'Cópia do banco sem cifra: baixe as chaves de recuperação e ligue a cifra em Ajustes › Backup.';
export const AVISO_SEM_CIFRA = 'Cópia do banco enviada sem cifra: configure a chave (DOCS_ENCRYPTION_KEY ou data/docs.key) e baixe as chaves de recuperação em Ajustes › Backup.';

/** Há chave configurada? A mesma dos arquivos: variável DOCS_ENCRYPTION_KEY ou data/docs.key. Não gera chave nova aqui. */
export function chaveBackupConfigurada() {
  return !!process.env.DOCS_ENCRYPTION_KEY || fs.existsSync(path.join(DATA_DIR, 'docs.key'));
}

/** A cifra do banco foi ligada por um administrador (depois de guardar as chaves)? Padrão: desligada. */
export function cifraBancoLigada() { return getSetting('backup_cifra_banco') === '1'; }

/** Já houve download das chaves de recuperação (registro da auditoria)? */
export function chavesJaBaixadas() {
  try { return db.prepare("SELECT MAX(at) FROM audit_log WHERE action = 'backup.chaves_baixadas'").pluck().get() || null; } catch { return null; }
}

/**
 * Liga/desliga a cifra da cópia do banco. Só pessoa administradora (permissão backup.cifra, HUMAN_ONLY: o Lion nunca).
 * Ligar exige a confirmação expressa de que as chaves foram baixadas e guardadas fora do Dropbox.
 */
export function definirCifraBanco(actor, { ligar, confirmo } = {}, companyId = 1) {
  requirePerm(actor, 'backup.cifra', 'Só um administrador liga ou desliga a cifra da cópia do banco');
  if (actor?.type !== 'user' || actor.user?.role !== 'admin') throw new PermissionError('Só um administrador liga ou desliga a cifra da cópia do banco');
  const on = ligar === true;
  if (on) {
    if (confirmo !== true) throw Object.assign(new Error('Confirme que baixou e guardou as chaves de recuperação fora do Dropbox'), { status: 400 });
    if (!chavesJaBaixadas()) throw Object.assign(new Error('Baixe as chaves de recuperação primeiro (botão 🔑 logo acima) e guarde fora do Dropbox'), { status: 400 });
  }
  const antes = cifraBancoLigada();
  setSetting('backup_cifra_banco', on ? '1' : '0');
  setSetting('backup_cifra_banco_por', JSON.stringify({ user_id: actor.user.id, nome: actor.user.name || actor.user.username || null, at: new Date().toISOString() }));
  audit(companyId, actor, on ? 'backup.cifra_ligada' : 'backup.cifra_desligada', 'backup', null, { antes, depois: on, confirmou_chaves_guardadas: on ? true : undefined });
  return { ligada: on };
}

/**
 * Prepara o que sobe ao Dropbox: cifrado com a chave dos arquivos quando ela existe (nome .db.zde);
 * sem chave (ou chave inválida), o banco como está, com aviso. Nunca lança: o backup não pode parar por isso.
 * 216 (P-213e): devolve o ARQUIVO a enviar (`file`), não mais o conteúdo em memória. A cópia cifrada é gravada em fluxo
 * num arquivo provisório ao lado da cópia do dia (`<cópia>.zde.enviando`, mesmo formato ZDE1 de sempre) e quem chama o
 * apaga depois do envio (`apagar: true`). Antes o banco inteiro e a versão cifrada ficavam os dois na memória.
 */
export async function prepararEnvioBanco(file, day) {
  const sem = (aviso) => ({ file, name: `zapdesk-dia-${day}.db`, cifrado: false, apagar: false, aviso });
  if (!cifraBancoLigada()) return sem(AVISO_DESLIGADA);
  if (!chaveBackupConfigurada()) return sem(AVISO_SEM_CIFRA);
  try { docsKey(); } catch (err) { return sem(`${AVISO_SEM_CIFRA} (chave inválida: ${err.message})`); }
  const cifrada = `${file}.zde.enviando`;
  try {
    fs.rmSync(cifrada, { force: true }); // sobra de um backup interrompido
    await encryptFile(file, cifrada, BANCO_AAD);
    return { file: cifrada, name: `zapdesk-dia-${day}.db.zde`, cifrado: true, apagar: true };
  } catch (err) {
    fs.rmSync(cifrada, { force: true });
    return sem(`${AVISO_SEM_CIFRA} (não foi possível cifrar a cópia: ${err.message})`);
  }
}

// 213: o envio simples do Dropbox aceita no máximo 150 MB. Um banco maior que isso passava a FALHAR todo dia ("Falha ao
// enviar para o Dropbox (413…)"), justamente quando a base cresce. Acima de LIMITE_SIMPLES a cópia sobe EM PARTES
// (sessão de envio do Dropbox: upload_session/start → append_v2 → finish), em pedaços de 48 MB (múltiplo de 4 MB).
export const LIMITE_SIMPLES = 140 * 1024 * 1024;
const PARTE = 48 * 1024 * 1024;
const DBX_SESSAO = 'https://content.dropboxapi.com/2/files/upload_session';

// 216 (P-213e): o que sobe pode ser um conteúdo em memória (Buffer — testes e arquivos pequenos) ou um ARQUIVO no disco
// (caminho): do arquivo só se lê o pedaço que está sendo enviado (no máximo 48 MB por vez, ou o arquivo inteiro quando
// ele cabe no envio simples, até 140 MB). `fonte` = { length, ler(inicio, fim), fechar() }.
function fonteDe(corpo) {
  if (Buffer.isBuffer(corpo)) return { length: corpo.length, ler: (a, b) => corpo.subarray(a, b), fechar: () => {} };
  const fd = fs.openSync(corpo, 'r');
  const length = fs.fstatSync(fd).size;
  return {
    length,
    ler: (a, b) => {
      const fim = Math.min(b ?? length, length); const buf = Buffer.allocUnsafe(Math.max(0, fim - a));
      let lidos = 0;
      while (lidos < buf.length) { const n = fs.readSync(fd, buf, lidos, buf.length - lidos, a + lidos); if (!n) throw new Error('a cópia mudou de tamanho durante o envio'); lidos += n; }
      return buf;
    },
    fechar: () => fs.closeSync(fd),
  };
}
async function dropboxUploadEmPartes(body, name, token, parte = PARTE) {
  const chamar = async (rota, arg, pedaco) => {
    const r = await dbxFetch(`${DBX_SESSAO}/${rota}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': JSON.stringify(arg) }, body: pedaco });
    if (!r.ok) throw new Error(`Falha ao enviar para o Dropbox em partes (${rota} ${r.status}: ${(await r.text()).slice(0, 200)})`);
    return r;
  };
  const inicio = await chamar('start', { close: false }, body.ler(0, parte));
  const { session_id: sessao } = await inicio.json().catch(() => ({}));
  if (!sessao) throw new Error('Falha ao enviar para o Dropbox em partes (o Dropbox não abriu a sessão de envio)');
  let pos = Math.min(parte, body.length);
  while (body.length - pos > parte) {
    await chamar('append_v2', { cursor: { session_id: sessao, offset: pos }, close: false }, body.ler(pos, pos + parte));
    pos += parte;
  }
  await chamar('finish', { cursor: { session_id: sessao, offset: pos }, commit: { path: `/${name}`, mode: 'overwrite', mute: true } }, body.ler(pos));
}
/** Só para os testes: envia em partes com pedaços pequenos (conteúdo em memória ou caminho de um arquivo). */
export const _enviarEmPartes = async (body, name, parte) => { const f = fonteDe(body); try { return await dropboxUploadEmPartes(f, name, await dropboxAccessToken(), parte); } finally { f.fechar(); } };

/** Envia ao Dropbox um conteúdo (Buffer) ou um arquivo (caminho), em partes quando passa do limite do envio simples. */
async function dropboxUpload(corpo, name) {
  const token = await dropboxAccessToken();
  const body = fonteDe(corpo);
  try {
    if (body.length > LIMITE_SIMPLES) return await dropboxUploadEmPartes(body, name, token);
    const r = await dbxFetch(DBX_UPLOAD, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': JSON.stringify({ path: `/${name}`, mode: 'overwrite', mute: true }),
      },
      body: body.ler(0),
    });
    if (!r.ok) throw new Error(`Falha ao enviar para o Dropbox (${r.status}: ${(await r.text()).slice(0, 200)})`);
  } finally { body.fechar(); }
}

/** Grava um texto no Dropbox (sobrescreve o arquivo). Devolve false se o Dropbox não estiver conectado. */
export async function dropboxEnviarTexto(caminho, texto) {
  if (!dropboxConnected()) return false;
  const token = await dropboxAccessToken();
  // o cabeçalho só aceita ASCII: acentos e emojis viram \uXXXX
  const arg = JSON.stringify({ path: String(caminho).normalize('NFC'), mode: 'overwrite', mute: true })
    .replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const r = await fetch(DBX_UPLOAD, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': arg },
    body: Buffer.from(String(texto), 'utf8'),
  });
  if (!r.ok) throw new Error(`Falha ao enviar para o Dropbox (${r.status}: ${(await r.text()).slice(0, 200)})`);
  return true;
}

// ---------- rotina ----------
let running = false;
// 213: quem quer ser avisado quando um backup termina (o teste automático de restauração, src/backup-ensaio.js)
const aoTerminar = [];
export function aoTerminarBackup(fn) { aoTerminar.push(fn); }
export const backupEmAndamento = () => running;

export async function runBackup() {
  if (running) throw new Error('Um backup já está em andamento');
  running = true;
  const { date, day } = today();
  const file = path.join(BACKUP_DIR, `zapdesk-${date}.db`);
  const result = { date, local: false, dropbox: null };
  try {
    // 213: a cópia é feita num arquivo PROVISÓRIO e só recebe o nome do dia depois de conferida. Antes era gravada direto
    // por cima da cópia do dia: (1) se a cópia do dia estivesse danificada, todo backup novo do mesmo dia FALHAVA
    // ("database disk image is malformed" — o SQLite abre o destino antes de copiar); (2) um backup interrompido no meio
    // deixava a cópia do dia pela metade; (3) quem lesse a cópia durante o backup pegava um arquivo incompleto.
    const provisorio = `${file}.fazendo`;
    const limpar = (base) => { for (const suf of ['', '-wal', '-shm', '-journal']) fs.rmSync(base + suf, { force: true }); };
    limpar(provisorio);
    try {
      await snapshot(provisorio);
      result.verified = verifyBackup(provisorio); // abre a cópia e confere se está íntegra
      for (const suf of ['-wal', '-shm', '-journal']) fs.rmSync(file + suf, { force: true }); // sobras de quem abriu a cópia anterior para ler
      fs.renameSync(provisorio, file);
    } finally { limpar(provisorio); }
    result.local = true;
    pruneLocal();
    if (dropboxConnected()) {
      // Um arquivo por dia do mês: o Dropbox guarda sempre os últimos ~30 dias
      // 159: cifrado com a chave dos arquivos (zapdesk-dia-DD.db.zde); sem chave, como antes + aviso
      const envio = await prepararEnvioBanco(file, day);
      try { await dropboxUpload(envio.file, envio.name); } finally { if (envio.apagar) fs.rmSync(envio.file, { force: true }); } // 216: a cópia cifrada provisória não fica no disco
      result.dropbox = 'ok';
      result.dropbox_arquivo = envio.name;
      result.dropbox_cifrado = envio.cifrado;
      if (envio.aviso) { result.aviso = envio.aviso; console.warn('Backup:', envio.aviso); }
      // depois do banco, os arquivos novos (em segundo plano: pode levar alguns minutos)
      arquivos.syncFiles().catch((err) => console.error('Backup dos arquivos:', err.message));
    }
  } catch (err) {
    result.error = err.message;
    if (result.local && dropboxConnected()) result.dropbox = 'erro';
    console.error('Backup:', err.message);
  } finally {
    running = false;
  }
  setSetting('last_backup', JSON.stringify({ ...result, at: new Date().toISOString() }));
  // M23: resultado no log da Central de integrações (só quando o Dropbox entrou na jogada; nunca derruba o backup)
  if (result.dropbox === 'ok') logIntegration(1, 'dropbox_backup', true, `Backup do banco de ${date} enviado ao Dropbox${result.dropbox_cifrado ? ' (cifrado)' : ` — ATENÇÃO: ${result.aviso}`}`);
  else if (result.dropbox === 'erro' || (result.error && dropboxConnected())) logIntegration(1, 'dropbox_backup', false, `Backup do banco de ${date}: ${result.error || 'erro'}`);
  for (const fn of aoTerminar) { try { fn(result); } catch (err) { console.error('Backup (depois):', err.message); } } // 213
  return result;
}

export function status() {
  let last = null;
  try { last = JSON.parse(getSetting('last_backup') || 'null'); } catch { /* nenhum */ }
  const local = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.db')).sort().reverse();
  let files = null;
  try { files = arquivos.filesStatus(); } catch { /* tabela ainda não criada */ }
  // 159: aviso visível quando a cópia do banco subiu (ou subiria) sem cifra
  const ligada = cifraBancoLigada();
  let por = null; try { por = JSON.parse(getSetting('backup_cifra_banco_por') || 'null'); } catch { /* nenhum */ }
  const avisoAgora = !dropboxConnected() ? null : !ligada ? AVISO_DESLIGADA : !chaveBackupConfigurada() ? AVISO_SEM_CIFRA : null;
  const cifra_banco = { ligada, chave: chaveBackupConfigurada(), chaves_baixadas_em: chavesJaBaixadas(), alterada: por, aviso: avisoAgora };
  return { last, local, dropbox_connected: dropboxConnected(), dropbox_app_key: getSetting('dropbox_app_key') || '', files, cifra_banco };
}

// Todo dia, a partir das 3h (horário da empresa), faz o backup uma vez
setInterval(() => {
  const { date, hour } = today();
  let last = null;
  try { last = JSON.parse(getSetting('last_backup') || 'null'); } catch { /* nenhum */ }
  if (hour >= 3 && (last?.date !== date || last?.error) && !running) runBackup().catch(() => {});
}, 15 * 60 * 1000).unref();

arquivos.setDropbox({ token: () => dropboxAccessToken(), connected: dropboxConnected });
export { arquivos };
