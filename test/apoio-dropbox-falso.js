// Frente 213 — DROPBOX SIMULADO LOCAL. Não é um teste (não termina em .test.js) e NADA aqui sai para a internet.
// Imita a parte da API do Dropbox que o backup usa (src/backup.js e src/backup-arquivos.js): renovar o acesso, envio
// simples (files/upload, que no Dropbox de verdade recusa corpo acima de 150 MB) e envio em partes
// (upload_session/start → append_v2 → finish). Cada arquivo "enviado" vira um arquivo de verdade dentro de `pasta`,
// com o mesmo caminho que teria no Dropbox — o técnico do ensaio "baixa" dali.
//
// Uso (no mesmo processo do backup, trocando o fetch):
//     const D = dropboxFalso(pasta);
//     backup.setDropboxFetch(D.fetch); backup.arquivos.setDropbox({ fetch: D.fetch });
// `D.chamadas` guarda cada chamada; `D.falhar = (url, arg) => status|null` simula erro do Dropbox.
import fs from 'node:fs';
import path from 'node:path';

export const LIMITE_ENVIO_SIMPLES = 150 * 1024 * 1024; // limite real do endpoint files/upload do Dropbox

export function dropboxFalso(pasta, { limiteSimples = LIMITE_ENVIO_SIMPLES } = {}) {
  fs.mkdirSync(pasta, { recursive: true });
  const D = { pasta, chamadas: [], sessoes: new Map(), seq: 0, falhar: null };
  const resp = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo, text: async () => JSON.stringify(corpo) });
  const gravar = (caminho, buf) => {
    const full = path.join(pasta, caminho); // o caminho do Dropbox começa com "/"
    if (!path.resolve(full).startsWith(path.resolve(pasta) + path.sep)) throw new Error(`caminho fora da pasta do Dropbox falso: ${caminho}`);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, buf);
  };
  D.fetch = async (url, opt = {}) => {
    const u = String(url);
    const arg = opt.headers?.['Dropbox-API-Arg'] ? JSON.parse(opt.headers['Dropbox-API-Arg']) : null;
    const corpo = opt.body == null || opt.body instanceof URLSearchParams ? Buffer.alloc(0) : Buffer.from(opt.body);
    D.chamadas.push({ url: u, caminho: arg?.path || arg?.commit?.path || null, bytes: corpo.length });
    const erro = D.falhar?.(u, arg);
    if (erro) return resp(erro, { error_summary: 'erro simulado' });
    if (u === 'https://api.dropboxapi.com/oauth2/token') return resp(200, { access_token: 'acesso-falso-213', expires_in: 14400 });
    if (opt.headers?.Authorization !== 'Bearer acesso-falso-213') return resp(401, { error_summary: 'invalid_access_token' });
    if (u === 'https://content.dropboxapi.com/2/files/upload') {
      if (corpo.length > limiteSimples) return resp(413, { error_summary: 'payload_too_large/' });
      gravar(arg.path, corpo);
      return resp(200, { path_display: arg.path, size: corpo.length });
    }
    if (u === 'https://content.dropboxapi.com/2/files/upload_session/start') {
      const id = `sessao-${++D.seq}`;
      D.sessoes.set(id, [corpo]);
      return resp(200, { session_id: id });
    }
    if (u === 'https://content.dropboxapi.com/2/files/upload_session/append_v2' || u === 'https://content.dropboxapi.com/2/files/upload_session/finish') {
      const partes = D.sessoes.get(arg.cursor.session_id);
      if (!partes) return resp(409, { error_summary: 'lookup_failed/not_found/' });
      const tem = partes.reduce((s, p) => s + p.length, 0);
      if (tem !== arg.cursor.offset) return resp(409, { error_summary: 'lookup_failed/incorrect_offset/', correct_offset: tem });
      partes.push(corpo);
      if (u.endsWith('/append_v2')) return resp(200, {});
      D.sessoes.delete(arg.cursor.session_id);
      const tudo = Buffer.concat(partes);
      gravar(arg.commit.path, tudo);
      return resp(200, { path_display: arg.commit.path, size: tudo.length });
    }
    throw new Error(`Dropbox falso: chamada não prevista (${u}) — nada pode sair para a internet`);
  };
  return D;
}
