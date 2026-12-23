// ---------------------------------------------------------------------------
// Chave e cifra dos documentos (AES-256-GCM). Extraído de src/crm/documents.js na migração 116, sem mudar nada do
// formato: o cofre da instalação (src/core/cofre-instalacao.js) precisa cifrar sem importar o CRM, cujo import muda a
// ordem de registro das migrações. src/crm/documents.js reexporta estas funções.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from '../db.js';

let cachedKey = null;
export function docsKey() {
  if (cachedKey) return cachedKey;
  const env = process.env.DOCS_ENCRYPTION_KEY;
  let key;
  if (env) {
    key = /^[0-9a-f]{64}$/i.test(env) ? Buffer.from(env, 'hex') : Buffer.from(env, 'base64');
    if (key.length !== 32) throw new Error('DOCS_ENCRYPTION_KEY precisa ter 32 bytes (64 caracteres hex ou base64)');
  } else {
    // Sem variável: gera uma chave e guarda em data/docs.key (só o dono lê). Ver docs/LION-DOCS.md sobre o risco.
    const file = path.join(DATA_DIR, 'docs.key');
    if (fs.existsSync(file)) key = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex');
    else { key = crypto.randomBytes(32); fs.writeFileSync(file, key.toString('hex'), { mode: 0o600 }); }
  }
  cachedKey = { key, id: crypto.createHash('sha256').update(key).digest('hex').slice(0, 12) };
  return cachedKey;
}

const MAGIC = Buffer.from('ZDE1');
// Também usadas pelos anexos do portal (src/portal/store.js), com a mesma chave.
export function encrypt(buf, aad) {
  const { key } = docsKey();
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const enc = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), enc]);
}
/**
 * 216 (P-213e): cifra um ARQUIVO em fluxo, sem carregá-lo na memória, no MESMO formato de encrypt():
 * "ZDE1" (4) | vetor inicial (12) | etiqueta de autenticação (16) | conteúdo cifrado. A etiqueta só é conhecida no fim da
 * cifra; como ela fica no começo do arquivo, o lugar dela é reservado com zeros e preenchido depois do último pedaço —
 * até lá o arquivo não abre com chave nenhuma (um arquivo interrompido nunca passa por bom). O que encrypt() gravou
 * abre com as mesmas ferramentas e vice-versa (test/216-b). `dst` não pode existir; se algo falhar, `dst` é apagado.
 * Limite da cifra (AES-GCM): 64 GiB por arquivo.
 */
export async function encryptFile(src, dst, aad, { pedaco = 1024 * 1024 } = {}) {
  const { key } = docsKey();
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const saida = await fs.promises.open(dst, 'wx', 0o600);
  let bytes = 0;
  try {
    await saida.write(Buffer.concat([MAGIC, iv, Buffer.alloc(16)]), 0, 32, 0);
    let pos = 32;
    const gravar = async (b) => { if (b.length) { await saida.write(b, 0, b.length, pos); pos += b.length; } };
    for await (const parte of fs.createReadStream(src, { highWaterMark: pedaco })) { bytes += parte.length; await gravar(c.update(parte)); }
    await gravar(c.final());
    await saida.write(c.getAuthTag(), 0, 16, 16);
    await saida.sync();
  } catch (err) {
    await saida.close().catch(() => {});
    fs.rmSync(dst, { force: true });
    throw err;
  }
  await saida.close();
  return { bytes, cifrado: bytes + 32 };
}
export function decrypt(blob, aad) {
  if (!blob.subarray(0, 4).equals(MAGIC)) throw new Error('Arquivo de documento inválido');
  const { key } = docsKey();
  const d = crypto.createDecipheriv('aes-256-gcm', key, blob.subarray(4, 16));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(blob.subarray(16, 32));
  return Buffer.concat([d.update(blob.subarray(32)), d.final()]);
}
