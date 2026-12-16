#!/usr/bin/env node
// Restaura os arquivos do backup do Dropbox (pasta Aplicativos › <app do backup> › arquivos) para a pasta de dados do ZapDesk.
// Uso:
//   DOCS_ENCRYPTION_KEY=<chave do arquivo de chaves de recuperação> node src/tools/restaurar-arquivos.mjs <pasta "arquivos" baixada> <pasta data do ZapDesk>
// O que já era cifrado (docs, portal, vistorias, licitacoes, financeiro) é copiado como está: o ZapDesk abre com a mesma chave.
// As mídias das conversas (media/*.zde) são decifradas e gravadas sem o ".zde".
// Para o ZapDesk abrir os documentos, rode-o com a mesma DOCS_ENCRYPTION_KEY (ou grave-a em <data>/docs.key).
// Nunca sobrescreve um arquivo que já existe no destino.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const [src, dest] = process.argv.slice(2);
const hex = String(process.env.DOCS_ENCRYPTION_KEY || '').trim();
if (!src || !dest || !/^[0-9a-f]{64}$/i.test(hex)) {
  console.error('Uso: DOCS_ENCRYPTION_KEY=<64 caracteres> node src/tools/restaurar-arquivos.mjs <pasta arquivos> <pasta data>');
  process.exit(1);
}
const key = Buffer.from(hex, 'hex');
const MAGIC = Buffer.from('ZDE1');
function decrypt(blob, aad) {
  if (!blob.subarray(0, 4).equals(MAGIC)) throw new Error('não é um arquivo cifrado do ZapDesk');
  const d = crypto.createDecipheriv('aes-256-gcm', key, blob.subarray(4, 16));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(blob.subarray(16, 32));
  return Buffer.concat([d.update(blob.subarray(32)), d.final()]);
}
const stats = { copiados: 0, decifrados: 0, ja_existiam: 0, erros: 0 };
function walk(dir, rel = '') {
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = path.join(rel, e.name);
    if (e.isDirectory()) { walk(dir, r); continue; }
    const posix = r.split(path.sep).join('/');
    const enc = posix.endsWith('.zde');
    const outRel = enc ? posix.slice(0, -4) : posix;
    const out = path.join(dest, outRel);
    if (fs.existsSync(out)) { stats.ja_existiam += 1; continue; }
    try {
      const buf = fs.readFileSync(path.join(dir, r));
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, enc ? decrypt(buf, `backup:${outRel}`) : buf, { mode: 0o600 });
      stats[enc ? 'decifrados' : 'copiados'] += 1;
    } catch (err) { stats.erros += 1; console.error(`${posix}: ${err.message}`); }
  }
}
walk(path.resolve(src));
console.log(stats);
if (stats.erros) console.error('Alguns arquivos não abriram: confira se a chave é a do arquivo de chaves de recuperação.');
