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

// 213: a chave pode vir em hex (64 caracteres) ou base64, como no servidor; o resultado diz a IDENTIFICAÇÃO da chave
// usada (os mesmos 12 caracteres que aparecem no arquivo de chaves de recuperação); e o comando termina com ERRO
// (código 1) quando algum arquivo não abre — antes terminava como se tivesse dado certo.
const [src, dest] = process.argv.slice(2);
const texto = String(process.env.DOCS_ENCRYPTION_KEY || '').trim();
const key = /^[0-9a-f]{64}$/i.test(texto) ? Buffer.from(texto, 'hex') : Buffer.from(texto, 'base64');
if (!src || !dest || key.length !== 32) {
  console.error('Uso: DOCS_ENCRYPTION_KEY=<chave 1 do arquivo de chaves: 64 caracteres> node src/tools/restaurar-arquivos.mjs <pasta arquivos> <pasta data>');
  process.exit(1);
}
if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) {
  console.error(`Erro: a pasta de origem não existe (${src}). Informe a pasta "arquivos" baixada do Dropbox.`);
  process.exit(1);
}
const MAGIC = Buffer.from('ZDE1');
function decrypt(blob, aad) {
  if (!blob.subarray(0, 4).equals(MAGIC)) throw new Error('não é um arquivo cifrado do ZapDesk');
  const d = crypto.createDecipheriv('aes-256-gcm', key, blob.subarray(4, 16));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(blob.subarray(16, 32));
  try { return Buffer.concat([d.update(blob.subarray(32)), d.final()]); } catch { throw new Error('não abriu com esta chave (chave errada ou arquivo danificado)'); }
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
      const conteudo = enc ? decrypt(buf, `backup:${outRel}`) : buf; // decifra ANTES de criar o arquivo: erro não deixa arquivo vazio
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, conteudo, { mode: 0o600, flag: 'wx' });
      stats[enc ? 'decifrados' : 'copiados'] += 1;
    } catch (err) { stats.erros += 1; if (stats.erros <= 20) console.error(`${posix}: ${err.message}`); }
  }
}
walk(path.resolve(src));
console.log(stats);
console.log(`Chave usada: identificação ${crypto.createHash('sha256').update(key).digest('hex').slice(0, 12)} (tem de ser a mesma "identificação" escrita no arquivo de chaves de recuperação).`);
if (stats.erros) {
  console.error(`Erro: ${stats.erros} arquivo(s) não abriram. Confira se a chave é a do arquivo de chaves de recuperação (chave 1) e rode de novo: o que já foi copiado não é repetido.`);
  process.exit(1);
}
