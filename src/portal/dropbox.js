// Dropbox do portal: criar pasta, listar, enviar (sem sobrescrever), ler dados de um arquivo e gerar link temporário.
// Não existe função de apagar: o cliente/fornecedor nunca apaga nada pela área logada.
//
// Duas formas de ligar:
//   1) "Pasta do app" (padrão): usa a mesma conexão do backup (Ajustes › Backup). O app do Dropbox só enxerga a pasta
//      Aplicativos/<app>; o portal cria ali as pastas dos clientes e fornecedores.
//   2) "Pastas da empresa": uma conexão separada (Solicitações › Ajustes), com um app do Dropbox de acesso "Full Dropbox",
//      para usar as pastas que a equipe já usa (ex.: 7-CLIENTES e 5-FORNECEDORES). Mesmo com esse acesso, este módulo
//      só aceita caminhos dentro das duas pastas configuradas (clientes e fornecedores): o resto do Dropbox fica fora.
//      Em conta de equipe (Dropbox Business), as chamadas usam a raiz da equipe, para enxergar as pastas compartilhadas.
// Permissões do app (dropbox.com/developers › app › Permissions): files.metadata.read, files.content.read e files.content.write.
import crypto from 'node:crypto';
import { getSetting, setSetting } from '../db.js';
import { dropboxAccessToken, dropboxConnected } from '../backup.js';

const API = 'https://api.dropboxapi.com/2';
const CONTENT = 'https://content.dropboxapi.com/2';
const DBX_AUTH = 'https://www.dropbox.com/oauth2/authorize';
const DBX_TOKEN = 'https://api.dropboxapi.com/oauth2/token';

export class DropboxError extends Error {
  constructor(message, { status = 502, code = 'DROPBOX', detail = '' } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

// O cabeçalho Dropbox-API-Arg só aceita ASCII: acentos viram \uXXXX
const asciiJson = (o) => JSON.stringify(o).replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// ---------------------------------------------------------------- conexão "pastas da empresa"

const K = { key: 'portal_dbx_app_key', verifier: 'portal_dbx_verifier', refresh: 'portal_dbx_refresh_token', ns: 'portal_dbx_root_ns', account: 'portal_dbx_account' };
export const DEFAULT_ROOTS = { clientes: '/3-DEPARTAMENTOS/3-COMERCIAL/7-CLIENTES', fornecedores: '/3-departamentos/2-frota/1-COMPRAS/5-FORNECEDORES' };

export const companyConnected = () => !!getSetting(K.refresh);
export const mode = () => (companyConnected() ? 'empresa' : 'app');

/** Pastas permitidas no modo "pastas da empresa". */
export function companyRoots() {
  return { clientes: getSetting('portal_docs_root_clientes') || DEFAULT_ROOTS.clientes, fornecedores: getSetting('portal_docs_root_fornecedores') || DEFAULT_ROOTS.fornecedores };
}

export function companyStatus() {
  let account = null;
  try { account = JSON.parse(getSetting(K.account) || 'null'); } catch { /* vazio */ }
  return { connected: companyConnected(), app_key: getSetting(K.key) || '', account, roots: companyRoots() };
}

/** Passo 1: link de autorização (PKCE: sem senha secreta do app). */
export function companyStart(appKey) {
  const key = String(appKey || '').trim();
  if (!/^[a-z0-9]{8,40}$/i.test(key)) throw new DropboxError('Chave do app (App key) inválida. Copie de dropbox.com/developers › seu app › Settings.', { status: 400, code: 'APP_KEY_INVALIDA' });
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  setSetting(K.key, key);
  setSetting(K.verifier, verifier);
  const q = new URLSearchParams({ client_id: key, response_type: 'code', token_access_type: 'offline', code_challenge: challenge, code_challenge_method: 'S256' });
  return `${DBX_AUTH}?${q}`;
}

/** Passo 2: troca o código colado pelo acesso permanente e descobre a raiz da equipe. */
export async function companyFinish(code) {
  const body = new URLSearchParams({ code: String(code || '').trim(), grant_type: 'authorization_code', client_id: getSetting(K.key) || '', code_verifier: getSetting(K.verifier) || '' });
  const r = await fetch(DBX_TOKEN, { method: 'POST', body });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.refresh_token) throw new DropboxError(`O Dropbox recusou o código (${data.error_description || data.error || r.status}). Gere um novo e tente de novo.`, { status: 400, code: 'CODIGO_RECUSADO' });
  setSetting(K.refresh, data.refresh_token);
  setSetting(K.verifier, '');
  companyCache = { token: null, until: 0, refresh: null };
  try {
    const acc = await rawRpc('/users/get_current_account', null, await companyToken(), null);
    const ns = acc?.root_info?.root_namespace_id || '';
    setSetting(K.ns, ns && ns !== acc?.root_info?.home_namespace_id ? String(ns) : '');
    setSetting(K.account, JSON.stringify({ name: acc?.name?.display_name || null, email: acc?.email || null, team: !!acc?.team, at: Math.floor(Date.now() / 1000) }));
  } catch (err) {
    setSetting(K.refresh, '');
    throw err;
  }
  return companyStatus();
}

export function companyDisconnect() {
  setSetting(K.refresh, '');
  setSetting(K.ns, '');
  setSetting(K.account, '');
  companyCache = { token: null, until: 0, refresh: null };
  return companyStatus();
}

let companyCache = { token: null, until: 0, refresh: null };
async function companyToken() {
  const refresh = getSetting(K.refresh);
  if (!refresh) throw new DropboxError('As pastas da empresa no Dropbox não estão conectadas.', { status: 503, code: 'DROPBOX_DESCONECTADO' });
  if (companyCache.token && companyCache.refresh === refresh && Date.now() < companyCache.until) return companyCache.token;
  const r = await fetch(DBX_TOKEN, { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: getSetting(K.key) || '' }) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.access_token) throw new DropboxError(`Falha ao renovar o acesso às pastas da empresa no Dropbox (${data.error_description || data.error || r.status}). Conecte de novo em Solicitações › Ajustes.`, { code: 'DROPBOX_DESCONECTADO' });
  companyCache = { token: data.access_token, until: Date.now() + Math.max(60, (Number(data.expires_in) || 14400) - 600) * 1000, refresh };
  return data.access_token;
}

// ---------------------------------------------------------------- chamadas

function explain(status, text) {
  const where = companyConnected() ? 'reconecte o Dropbox em Solicitações › Ajustes › Pastas da empresa' : 'reconecte o Dropbox em Ajustes › Backup';
  if (/missing_scope|required_scope/.test(text)) {
    return new DropboxError(`O app do Dropbox não tem permissão de ler/gravar arquivos. Em dropbox.com/developers › seu app › Permissions, marque files.metadata.read, files.content.read e files.content.write, salve e ${where}.`, { code: 'DROPBOX_PERMISSAO', detail: text });
  }
  if (status === 401) return new DropboxError(`A conexão com o Dropbox expirou: ${where}.`, { code: 'DROPBOX_DESCONECTADO', detail: text });
  if (/insufficient_space/.test(text)) return new DropboxError('O Dropbox da empresa está sem espaço.', { code: 'DROPBOX_SEM_ESPACO', detail: text });
  if (/not_found/.test(text)) return new DropboxError('Arquivo ou pasta não encontrado no Dropbox.', { status: 404, code: 'DROPBOX_NAO_ENCONTRADO', detail: text });
  return new DropboxError(`O Dropbox não respondeu como esperado (${status}). Tente de novo em instantes.`, { detail: text.slice(0, 300) });
}

const pathRootHeader = (ns) => (ns ? { 'Dropbox-API-Path-Root': JSON.stringify({ '.tag': 'root', root: ns }) } : {});

async function rawRpc(endpoint, body, token, ns) {
  const r = await fetch(`${API}${endpoint}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, ...(body === null ? {} : { 'Content-Type': 'application/json' }), ...pathRootHeader(ns) },
    ...(body === null ? {} : { body: JSON.stringify(body) }),
  });
  const text = await r.text();
  if (!r.ok) throw Object.assign(explain(r.status, text), { raw: text, httpStatus: r.status });
  return text ? JSON.parse(text) : {};
}

async function conn() {
  if (companyConnected()) return { token: await companyToken(), ns: getSetting(K.ns) || '' };
  return { token: await dropboxAccessToken(), ns: '' };
}

const low = (p) => String(p || '').normalize('NFC').toLowerCase().replace(/\/+$/, '');
/** No modo "pastas da empresa", só dentro da pasta de clientes ou da de fornecedores. */
export function allowedPath(p) {
  if (!companyConnected()) return true;
  const x = low(p);
  return Object.values(companyRoots()).some((root) => x === low(root) || x.startsWith(`${low(root)}/`));
}
function guard(p) {
  if (/^id:/.test(String(p))) return;
  if (!allowedPath(p)) throw new DropboxError('Caminho fora das pastas de clientes e fornecedores.', { status: 403, code: 'DROPBOX_FORA_DA_PASTA' });
}

async function rpc(endpoint, body) {
  const c = await conn();
  return rawRpc(endpoint, body, c.token, c.ns);
}

const real = {
  connected: () => companyConnected() || dropboxConnected(),
  mode,
  /** Cria a pasta (devolve os dados dela); se já existe, devolve null. */
  async createFolder(path) {
    guard(path);
    try { return (await rpc('/files/create_folder_v2', { path, autorename: false })).metadata || null; } catch (err) {
      if (err.httpStatus === 409 && /conflict/.test(err.raw || '')) return null;
      throw err;
    }
  },
  /** Lista tudo dentro da pasta (com subpastas). */
  async list(path) {
    guard(path);
    let res = await rpc('/files/list_folder', { path, recursive: true, include_deleted: false, limit: 2000 });
    const entries = [...res.entries];
    while (res.has_more && entries.length < 10000) {
      res = await rpc('/files/list_folder/continue', { cursor: res.cursor });
      entries.push(...res.entries);
    }
    return entries;
  },
  /** Só as pastas logo abaixo (para achar a pasta do cliente pelo CPF/CNPJ no começo do nome). */
  async listFolders(path) {
    guard(path);
    let res = await rpc('/files/list_folder', { path, recursive: false, include_deleted: false, limit: 2000 });
    const entries = [...res.entries];
    while (res.has_more && entries.length < 50000) {
      res = await rpc('/files/list_folder/continue', { cursor: res.cursor });
      entries.push(...res.entries);
    }
    return entries.filter((e) => e['.tag'] === 'folder');
  },
  /** Envia sem nunca sobrescrever: se o nome já existe, o Dropbox acrescenta " (1)". */
  async upload(path, buffer) {
    guard(path);
    const c = await conn();
    const r = await fetch(`${CONTENT}/files/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': asciiJson({ path, mode: 'add', autorename: true, mute: false, strict_conflict: false }), ...pathRootHeader(c.ns) },
      body: buffer,
    });
    const text = await r.text();
    if (!r.ok) throw explain(r.status, text);
    return JSON.parse(text);
  },
  async metadata(pathOrId) {
    guard(pathOrId);
    const m = await rpc('/files/get_metadata', { path: pathOrId });
    if (!allowedPath(m.path_display || m.path_lower)) throw new DropboxError('Arquivo ou pasta não encontrado no Dropbox.', { status: 404, code: 'DROPBOX_NAO_ENCONTRADO' });
    return m;
  },
  async tempLink(pathOrId) {
    const m = await this.metadata(pathOrId); // confere que está dentro das pastas permitidas
    return (await rpc('/files/get_temporary_link', { path: m.id || pathOrId })).link;
  },
};

let impl = real;
/** Testes trocam a implementação por uma em memória. */
export function _setDropbox(fake) { impl = fake || real; }
export const dbx = new Proxy({}, { get: (_t, k) => (typeof impl[k] === 'function' ? impl[k].bind(impl) : impl[k]) });
