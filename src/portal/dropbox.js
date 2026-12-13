// Dropbox do portal: chamadas à API usando a mesma conexão do backup (Ajustes › Backup).
// Só o que o portal precisa: criar pasta, listar, enviar (sem sobrescrever), ler dados de um arquivo e gerar link temporário.
// Não existe função de apagar: o cliente/fornecedor nunca apaga nada pela área logada.
// Permissões do app no Dropbox (dropbox.com/developers › app › Permissions):
//   files.metadata.read, files.content.read e files.content.write.
import { dropboxAccessToken, dropboxConnected } from '../backup.js';

const API = 'https://api.dropboxapi.com/2';
const CONTENT = 'https://content.dropboxapi.com/2';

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

function explain(status, text) {
  if (/missing_scope|required_scope/.test(text)) {
    return new DropboxError('O app do Dropbox não tem permissão de ler/gravar arquivos. Em dropbox.com/developers › seu app › Permissions, marque files.metadata.read, files.content.read e files.content.write, salve e reconecte o Dropbox em Ajustes › Backup.', { code: 'DROPBOX_PERMISSAO', detail: text });
  }
  if (status === 401) return new DropboxError('A conexão com o Dropbox expirou. Reconecte em Ajustes › Backup.', { code: 'DROPBOX_DESCONECTADO', detail: text });
  if (/insufficient_space/.test(text)) return new DropboxError('O Dropbox da empresa está sem espaço.', { code: 'DROPBOX_SEM_ESPACO', detail: text });
  if (/not_found/.test(text)) return new DropboxError('Arquivo ou pasta não encontrado no Dropbox.', { status: 404, code: 'DROPBOX_NAO_ENCONTRADO', detail: text });
  return new DropboxError(`O Dropbox não respondeu como esperado (${status}). Tente de novo em instantes.`, { detail: text.slice(0, 300) });
}

async function rpc(endpoint, body) {
  const token = await dropboxAccessToken();
  const r = await fetch(`${API}${endpoint}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw Object.assign(explain(r.status, text), { raw: text, httpStatus: r.status });
  return text ? JSON.parse(text) : {};
}

const real = {
  connected: () => dropboxConnected(),
  /** Cria a pasta; se já existe, tudo bem. */
  async createFolder(path) {
    try { await rpc('/files/create_folder_v2', { path, autorename: false }); } catch (err) {
      if (err.httpStatus === 409 && /conflict/.test(err.raw || '')) return;
      throw err;
    }
  },
  /** Lista tudo dentro da pasta (com subpastas). */
  async list(path) {
    let res = await rpc('/files/list_folder', { path, recursive: true, include_deleted: false, limit: 2000 });
    const entries = [...res.entries];
    while (res.has_more && entries.length < 10000) {
      res = await rpc('/files/list_folder/continue', { cursor: res.cursor });
      entries.push(...res.entries);
    }
    return entries;
  },
  /** Envia sem nunca sobrescrever: se o nome já existe, o Dropbox acrescenta " (1)". */
  async upload(path, buffer) {
    const token = await dropboxAccessToken();
    const r = await fetch(`${CONTENT}/files/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': asciiJson({ path, mode: 'add', autorename: true, mute: false, strict_conflict: false }) },
      body: buffer,
    });
    const text = await r.text();
    if (!r.ok) throw explain(r.status, text);
    return JSON.parse(text);
  },
  metadata: (pathOrId) => rpc('/files/get_metadata', { path: pathOrId }),
  async tempLink(pathOrId) { return (await rpc('/files/get_temporary_link', { path: pathOrId })).link; },
};

let impl = real;
/** Testes trocam a implementação por uma em memória. */
export function _setDropbox(fake) { impl = fake || real; }
export const dbx = new Proxy({}, { get: (_t, k) => (typeof impl[k] === 'function' ? impl[k].bind(impl) : impl[k]) });
