// Apoio de test/231-a-*.test.js (não é teste: não termina em .test.js).
// Sobe o servidor de verdade (src/server.js) NESTE processo, com a rede externa bloqueada (test/210-servidor-sem-rede.js)
// e com os três serviços de fora trocados por simulados LOCAIS — nada sai do computador do teste:
//   - WhatsApp: canal oficial (Cloud API) apontado para um servidor simulado em 127.0.0.1 (WA_META_BASE_URL, o mesmo
//     recurso que test/wa-meta.test.js usa). O endereço vem em F231_SIMULADO; cada pedido fica registrado lá;
//   - IA (leitura de documento): o cliente da Anthropic apontado para o mesmo servidor simulado (ANTHROPIC_BASE_URL);
//   - Dropbox (pasta do portal): troca prevista em src/portal/dropbox.js (_setDropbox), como test/portal-empresa.test.js.
//     Cada chamada vira uma linha JSON em $DATA_DIR/dropbox-231.jsonl.
// Uso (pelo test/e2e-servidor.js): subir('prefixo', { script: 'test/231-servidor.mjs' }) com F231_SIMULADO no ambiente.
import fs from 'node:fs';
import path from 'node:path';

const dir = process.env.DATA_DIR;
const simulado = process.env.F231_SIMULADO;
if (!dir || !/^http:\/\/127\.0\.0\.1:\d+$/.test(simulado || '')) throw new Error('231-servidor: faltou DATA_DIR ou F231_SIMULADO (http://127.0.0.1:porta)');

Object.assign(process.env, {
  WA_META_BASE_URL: simulado, WA_META_ACCESS_TOKEN: 'token-ficticio-231', WA_META_PHONE_NUMBER_ID: '1555000231', WA_META_WABA_ID: 'WABA231',
  WA_META_APP_SECRET: 'segredo-ficticio-231', WA_META_VERIFY_TOKEN: 'verificacao-ficticia-231',
  ANTHROPIC_BASE_URL: simulado, ANTHROPIC_API_KEY: 'chave-ficticia-231',
  DOCS_ENCRYPTION_KEY: 'c'.repeat(64),
});

const { setSetting } = await import('../src/db.js');
setSetting('wa_provider', 'meta'); // lido na subida: o servidor liga o canal oficial (simulado) em vez da conexão por QR

const registro = path.join(dir, 'dropbox-231.jsonl');
const anotar = (op, p) => fs.appendFileSync(registro, `${JSON.stringify({ op, path: p })}\n`);
const fake = {
  items: new Map(), seq: 0,
  connected: () => true,
  mode: () => 'app',
  _put(p, tag, extra = {}) {
    const key = p.toLowerCase();
    if (!this.items.has(key)) this.items.set(key, { '.tag': tag, id: `id:F231${++this.seq}`, name: p.split('/').pop(), path_display: p, path_lower: key, ...extra });
    return this.items.get(key);
  },
  async createFolder(p) { anotar('createFolder', p); if (this.items.has(p.toLowerCase())) return null; return this._put(p, 'folder'); },
  async listFolders(p) { anotar('listFolders', p); const k = p.toLowerCase(); return [...this.items.values()].filter((e) => e['.tag'] === 'folder' && e.path_lower.startsWith(`${k}/`) && !e.path_lower.slice(k.length + 1).includes('/')); },
  async list(p) { anotar('list', p); const k = p.toLowerCase(); return [...this.items.values()].filter((e) => e.path_lower.startsWith(`${k}/`)); },
  async upload(p, buf) { anotar('upload', p); return this._put(p, 'file', { size: buf.length, server_modified: new Date().toISOString() }); },
  async metadata(id) {
    const e = [...this.items.values()].find((x) => x.id === id || x.path_lower === String(id).toLowerCase());
    if (!e) throw Object.assign(new Error('not found'), { code: 'DROPBOX_NAO_ENCONTRADO' });
    return e;
  },
  async tempLink(id) { return `http://127.0.0.1:9/${encodeURIComponent(id)}`; },
};

// o servidor primeiro (a ordem dos imports dele é a que registra e aplica as migrações); a troca do Dropbox vem depois
await import('./210-servidor-sem-rede.js');
(await import('../src/portal/dropbox.js'))._setDropbox(fake);
