// 216 (P-213e) — CÓPIA CONGELADA da ferramenta de restauração como estava ANTES da frente 216 (commit f0f7208,
// src/tools/restaurar-banco.mjs), que carregava a cópia inteira na memória. NÃO é um teste e NÃO é usada pelo sistema:
// existe só para test/216-b-cifra-fluxo.test.js provar que uma cópia cifrada pelo código NOVO (em fluxo) continua
// abrindo com a ferramenta ANTIGA — ou seja, que o formato do arquivo .db.zde não mudou. Não edite.
// ---------------------------------------------------------------------------
// Restaura a cópia do BANCO baixada do Dropbox (pasta Aplicativos › <app do backup>) — 159, R1 da auditoria 157.
// Aceita os dois formatos:
//   - zapdesk-dia-DD.db.zde  → cópia nova, cifrada (AES-256-GCM) com a chave 1 do arquivo de chaves de recuperação
//                              (a MESMA dos arquivos: DOCS_ENCRYPTION_KEY);
//   - zapdesk-dia-DD.db      → cópia antiga, sem cifra (copiada como está; a chave não é necessária).
// Uso:
//   DOCS_ENCRYPTION_KEY=<chave 1> node src/tools/restaurar-banco.mjs <arquivo baixado> <arquivo de destino .db>
// Nunca sobrescreve o destino. Ao final confere a cópia (cabeçalho do SQLite + verificação completa do SQLite) e só
// então dá o nome final ao arquivo: se a cópia estiver danificada, NADA fica gravado (213).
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

/**
 * Grava o banco restaurado em destino (nunca sobrescreve) e confere a integridade.
 * 213: o banco é montado num arquivo provisório ao lado do destino e só recebe o nome final DEPOIS de passar na
 * verificação — cópia danificada não deixa mais um banco ruim no lugar (nem impede a tentativa seguinte). Recusa também
 * quando sobraram os arquivos auxiliares de um banco anterior (<destino>-wal / <destino>-shm): o SQLite os aplicaria
 * por cima do banco restaurado.
 */
export async function restaurarBanco(origem, destino, keyText) {
  if (fs.existsSync(destino)) throw new Error(`o destino já existe (${destino}): escolha outro nome ou mova o arquivo antes`);
  for (const suf of ['-wal', '-shm']) {
    if (fs.existsSync(destino + suf)) throw new Error(`sobrou um arquivo do banco anterior (${destino}${suf}): mova-o junto com o banco antigo antes de restaurar`);
  }
  const { banco, cifrado } = abrirCopiaBanco(fs.readFileSync(origem), keyText);
  fs.mkdirSync(path.dirname(path.resolve(destino)), { recursive: true });
  const provisorio = `${destino}.restaurando-${process.pid}`;
  const limpar = () => { for (const suf of ['', '-wal', '-shm', '-journal']) fs.rmSync(provisorio + suf, { force: true }); };
  let resumo;
  try {
    fs.writeFileSync(provisorio, banco, { flag: 'wx', mode: 0o600 });
    const { default: Database } = await import('better-sqlite3');
    let b;
    try { b = new Database(provisorio, { readonly: true, fileMustExist: true }); } catch (err) { throw new Error(`o banco restaurado não abre (${String(err.message).slice(0, 120)}): a cópia está danificada ou incompleta`); }
    try {
      let check;
      try { check = b.prepare('PRAGMA integrity_check').pluck().all(); } catch (err) { check = [err.message]; }
      if (check.length !== 1 || check[0] !== 'ok') throw new Error(`o banco restaurado não passou na verificação (${String(check[0]).slice(0, 120)}): a cópia está danificada ou incompleta`);
      const tabelas = b.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all();
      let linhas = 0;
      for (const t of tabelas) linhas += b.prepare(`SELECT COUNT(*) FROM "${t.replace(/"/g, '""')}"`).pluck().get();
      const conta = (t) => { try { return b.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get(); } catch { return null; } };
      resumo = { tabelas: tabelas.length, linhas, usuarios: conta('users'), clientes: conta('customers') };
      if (!tabelas.length) throw new Error('o banco restaurado está vazio (nenhuma tabela): a cópia não é do ZapDesk');
    } finally { b.close(); }
    if (fs.existsSync(destino)) throw new Error(`o destino já existe (${destino}): escolha outro nome ou mova o arquivo antes`);
    fs.renameSync(provisorio, destino);
  } catch (err) { limpar(); throw err; }
  limpar();
  return { destino, cifrado, bytes: banco.length, ...resumo };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [origem, destino] = process.argv.slice(2);
  if (!origem || !destino) {
    console.error('Uso: DOCS_ENCRYPTION_KEY=<chave 1> node src/tools/restaurar-banco.mjs <arquivo baixado (.db.zde ou .db)> <destino .db>');
    process.exit(1);
  }
  restaurarBanco(origem, destino, process.env.DOCS_ENCRYPTION_KEY)
    .then((r) => console.log(`Banco restaurado em ${r.destino} (${r.cifrado ? 'cópia cifrada, decifrada com a chave' : 'cópia antiga, sem cifra'}; ${r.bytes} bytes; verificação ok; ${r.tabelas} tabelas, ${r.linhas} linhas, ${r.usuarios ?? '?'} usuários, ${r.clientes ?? '?'} clientes).`))
    .catch((err) => { console.error(`Erro: ${err.message}`); process.exit(1); });
}
