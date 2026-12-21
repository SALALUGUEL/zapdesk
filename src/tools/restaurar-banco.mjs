#!/usr/bin/env node
// Restaura a cópia do BANCO baixada do Dropbox (pasta Aplicativos › <app do backup>) — 159, R1 da auditoria 157.
// Aceita os dois formatos:
//   - zapdesk-dia-DD.db.zde  → cópia nova, cifrada (AES-256-GCM) com a chave 1 do arquivo de chaves de recuperação
//                              (a MESMA dos arquivos: DOCS_ENCRYPTION_KEY);
//   - zapdesk-dia-DD.db      → cópia antiga, sem cifra (copiada como está; a chave não é necessária).
// Uso:
//   DOCS_ENCRYPTION_KEY=<chave 1> node src/tools/restaurar-banco.mjs <arquivo baixado> <arquivo de destino .db>
// Nunca sobrescreve o destino. Ao final confere a cópia (cabeçalho do SQLite + PRAGMA quick_check).
// Não importa nada do sistema (roda com o ZapDesk parado). Documentação: docs/BACKUP-RECUPERACAO.md, seção 3.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const BANCO_AAD = 'backup:banco'; // igual a src/backup.js
const MAGIC = Buffer.from('ZDE1');
const SQLITE = Buffer.from('SQLite format 3\0');

function chave(keyText) {
  const v = String(keyText || '').trim();
  if (!v) throw new Error('esta cópia é cifrada: informe DOCS_ENCRYPTION_KEY (chave 1 do arquivo de chaves de recuperação)');
  const k = /^[0-9a-f]{64}$/i.test(v) ? Buffer.from(v, 'hex') : Buffer.from(v, 'base64');
  if (k.length !== 32) throw new Error('DOCS_ENCRYPTION_KEY precisa ter 64 caracteres (hex) ou 32 bytes em base64');
  return k;
}

/** Devolve o conteúdo do banco (SQLite) a partir da cópia baixada, cifrada ou não. */
export function abrirCopiaBanco(buf, keyText) {
  if (buf.subarray(0, SQLITE.length).equals(SQLITE)) return { banco: buf, cifrado: false };
  if (!buf.subarray(0, 4).equals(MAGIC)) throw new Error('o arquivo não é uma cópia do banco do ZapDesk (nem SQLite, nem cifrado)');
  const d = crypto.createDecipheriv('aes-256-gcm', chave(keyText), buf.subarray(4, 16));
  d.setAAD(Buffer.from(BANCO_AAD));
  d.setAuthTag(buf.subarray(16, 32));
  let banco;
  try { banco = Buffer.concat([d.update(buf.subarray(32)), d.final()]); } catch {
    throw new Error('não foi possível decifrar: a chave não é a deste backup ou o arquivo está danificado');
  }
  if (!banco.subarray(0, SQLITE.length).equals(SQLITE)) throw new Error('o conteúdo decifrado não é um banco SQLite');
  return { banco, cifrado: true };
}

/** Grava o banco restaurado em destino (nunca sobrescreve) e confere a integridade. */
export async function restaurarBanco(origem, destino, keyText) {
  if (fs.existsSync(destino)) throw new Error(`o destino já existe (${destino}): escolha outro nome ou mova o arquivo antes`);
  const { banco, cifrado } = abrirCopiaBanco(fs.readFileSync(origem), keyText);
  fs.mkdirSync(path.dirname(path.resolve(destino)), { recursive: true });
  fs.writeFileSync(destino, banco, { flag: 'wx', mode: 0o600 });
  const { default: Database } = await import('better-sqlite3');
  const b = new Database(destino, { readonly: true, fileMustExist: true });
  try {
    const check = b.prepare('PRAGMA quick_check').pluck().all();
    if (check.length !== 1 || check[0] !== 'ok') throw new Error(`o banco restaurado não passou na verificação (${String(check[0]).slice(0, 120)})`);
  } finally { b.close(); }
  return { destino, cifrado, bytes: banco.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [origem, destino] = process.argv.slice(2);
  if (!origem || !destino) {
    console.error('Uso: DOCS_ENCRYPTION_KEY=<chave 1> node src/tools/restaurar-banco.mjs <arquivo baixado (.db.zde ou .db)> <destino .db>');
    process.exit(1);
  }
  restaurarBanco(origem, destino, process.env.DOCS_ENCRYPTION_KEY)
    .then((r) => console.log(`Banco restaurado em ${r.destino} (${r.cifrado ? 'cópia cifrada, decifrada com a chave' : 'cópia antiga, sem cifra'}; ${r.bytes} bytes; verificação ok).`))
    .catch((err) => { console.error(`Erro: ${err.message}`); process.exit(1); });
}
