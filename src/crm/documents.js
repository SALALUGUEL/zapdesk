import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit, companySetting } from '../core/tenancy.js';
import { requirePerm } from '../core/permissions.js';
import { ValidationError, isoDate, digits } from '../core/validate.js';
import { getCustomer, anonymizeHooks } from './customers.js';

// ---------------------------------------------------------------------------
// LION DOCS — documentos dos clientes (CNH, comprovante, contrato social...).
//
// - Arquivos guardados CRIPTOGRAFADOS (AES-256-GCM) em data/docs.
// - Quem confere é sempre uma pessoa (permissão docs.validar). A leitura por IA
//   é só uma ajuda: ela NÃO comprova que o documento é verdadeiro.
// - Toda visualização fica registrada no audit_log.
// ---------------------------------------------------------------------------

export const DOC_TYPES = {
  cnh: 'CNH',
  cpf_rg: 'RG / CPF',
  comprovante_endereco: 'Comprovante de endereço',
  contrato_social: 'Contrato social',
  cartao_cnpj: 'Cartão CNPJ',
  doc_representante: 'Documento do representante',
  contrato_assinado: 'Contrato assinado',
  outro: 'Outro',
};
export const DOC_STATUS = {
  recebido: 'Recebido', em_validacao: 'Em conferência', aprovado: 'Aprovado', recusado: 'Recusado', vencido: 'Vencido', substituido: 'Substituído',
};
/** Documentos exigidos para locar. */
export const REQUIRED = { pf: ['cnh', 'comprovante_endereco'], pj: ['contrato_social', 'cartao_cnpj', 'doc_representante', 'comprovante_endereco'] };
const ALLOWED_MIME = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
export const MAX_BYTES = 15 * 1024 * 1024;

migration('005_docs', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS customer_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'recebido',
    file TEXT,                    -- nome do arquivo criptografado em data/docs (NULL depois de apagado)
    mime TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, key_id TEXT NOT NULL,
    original_name TEXT,
    source TEXT NOT NULL DEFAULT 'upload',   -- upload | whatsapp
    source_message_id TEXT,
    expires_at TEXT,              -- validade do documento (AAAA-MM-DD)
    extracted_json TEXT,          -- dados lidos pela IA (ajuda, não prova autenticidade)
    divergences TEXT,             -- JSON: diferenças entre o documento e o cadastro
    review_note TEXT,
    reviewed_by INTEGER, reviewed_at INTEGER,
    uploaded_by INTEGER,
    created_at INTEGER NOT NULL,
    file_deleted_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_docs_customer ON customer_documents(customer_id, type);
  CREATE INDEX IF NOT EXISTS idx_docs_company ON customer_documents(company_id, status);`);
});

const now = () => Math.floor(Date.now() / 1000);
const DOCS_DIR = path.join(DATA_DIR, 'docs');

// ---------- chave de criptografia ----------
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
export function decrypt(blob, aad) {
  if (!blob.subarray(0, 4).equals(MAGIC)) throw new Error('Arquivo de documento inválido');
  const { key } = docsKey();
  const d = crypto.createDecipheriv('aes-256-gcm', key, blob.subarray(4, 16));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(blob.subarray(16, 32));
  return Buffer.concat([d.update(blob.subarray(32)), d.final()]);
}

/** Confere o tipo real pelo conteúdo (não confia na extensão nem no navegador). */
export function sniffMime(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (buf.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  return null;
}

const userId = (actor) => (actor?.type === 'user' ? actor.user.id : null);

// ---------- operações ----------
export function saveDocument(companyId, actor, customerId, { type, buffer, originalName, expires_at, source = 'upload', source_message_id = null }) {
  requirePerm(actor, 'crm.editar');
  const c = getCustomer(companyId, customerId);
  if (c.anonymized_at) throw new ValidationError('ANONIMIZADO', 'Cadastro anonimizado (LGPD)');
  if (!DOC_TYPES[type]) throw new ValidationError('TIPO_INVALIDO', 'Escolha o tipo do documento');
  if (!buffer?.length) throw new ValidationError('ARQUIVO_VAZIO', 'Arquivo vazio');
  if (buffer.length > MAX_BYTES) throw new ValidationError('ARQUIVO_GRANDE', 'Arquivo maior que 15 MB');
  const mime = sniffMime(buffer);
  if (!ALLOWED_MIME[mime]) throw new ValidationError('FORMATO_INVALIDO', 'Envie foto (JPG, PNG, WEBP) ou PDF');
  const exp = expires_at ? isoDate(expires_at) : null;
  if (expires_at && !exp) throw new ValidationError('DATA_INVALIDA', 'Validade inválida');
  const sha = crypto.createHash('sha256').update(buffer).digest('hex');
  const dup = db.prepare("SELECT id FROM customer_documents WHERE customer_id = ? AND sha256 = ? AND file IS NOT NULL AND status NOT IN ('recusado','substituido')").get(c.id, sha);
  if (dup) throw new ValidationError('DOC_REPETIDO', 'Este mesmo arquivo já está salvo para o cliente');
  fs.mkdirSync(DOCS_DIR, { recursive: true, mode: 0o700 });
  const file = `${crypto.randomBytes(16).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DOCS_DIR, file), encrypt(buffer, file), { mode: 0o600 });
  const id = Number(db.prepare(`INSERT INTO customer_documents (company_id, customer_id, type, status, file, mime, size, sha256, key_id, original_name, source, source_message_id, expires_at, uploaded_by, created_at)
    VALUES (?, ?, ?, 'recebido', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(companyId, c.id, type, file, mime, buffer.length, sha, docsKey().id, String(originalName || '').slice(0, 120) || null, source, source_message_id, exp, userId(actor), now()).lastInsertRowid);
  audit(companyId, actor, 'docs.recebido', 'document', id, { customer: c.id, type, source });
  return getDocument(companyId, id);
}

/** Salva um arquivo recebido na conversa do WhatsApp como documento do cliente. */
export function saveFromMessage(companyId, actor, customerId, messageId, type, expires_at) {
  if (Number(companyId) !== 1) throw new ValidationError('NAO_ENCONTRADO', 'Arquivo da mensagem não encontrado'); // 111: conversas só na empresa principal
  const m = db.prepare('SELECT id, chat_id, media_file, media_name, type FROM messages WHERE id = ?').get(String(messageId || ''));
  if (!m?.media_file) throw new ValidationError('NAO_ENCONTRADO', 'Arquivo da mensagem não encontrado');
  const full = path.join(DATA_DIR, 'media', path.basename(m.media_file));
  if (!fs.existsSync(full)) throw new ValidationError('NAO_ENCONTRADO', 'O arquivo não está mais no servidor');
  return saveDocument(companyId, actor, customerId, { type, buffer: fs.readFileSync(full), originalName: m.media_name || m.media_file, expires_at, source: 'whatsapp', source_message_id: m.id });
}

export function getDocument(companyId, id) {
  const d = db.prepare(`SELECT d.*, u.name AS reviewer_name, up.name AS uploader_name FROM customer_documents d
    LEFT JOIN users u ON u.id = d.reviewed_by LEFT JOIN users up ON up.id = d.uploaded_by WHERE d.id = ? AND d.company_id = ?`).get(Number(id), companyId);
  if (!d) throw new ValidationError('NAO_ENCONTRADO', 'Documento não encontrado');
  const { file, sha256, key_id, ...pub } = d;
  return { ...pub, has_file: !!file, extracted: d.extracted_json ? JSON.parse(d.extracted_json) : null, divergences: d.divergences ? JSON.parse(d.divergences) : [] };
}

export function listDocuments(companyId, customerId) {
  const c = getCustomer(companyId, customerId);
  const rows = db.prepare('SELECT id FROM customer_documents WHERE customer_id = ? AND company_id = ? ORDER BY created_at DESC').all(c.id, companyId);
  const docs = rows.map((r) => getDocument(companyId, r.id));
  return { docs, missing: missingDocs(c, docs) };
}

/** Tipos exigidos que ainda não têm documento aprovado e dentro da validade (nem em conferência). */
export function missingDocs(customer, docs) {
  const req = REQUIRED[customer.type] || REQUIRED.pf;
  return req.filter((t) => !docs.some((d) => d.type === t && ['aprovado', 'recebido', 'em_validacao'].includes(d.status)));
}

/** Abre o arquivo (decifrado). Registra quem viu. */
export function readDocumentFile(companyId, actor, id) {
  requirePerm(actor, 'docs.ver');
  const row = db.prepare('SELECT * FROM customer_documents WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!row) throw new ValidationError('NAO_ENCONTRADO', 'Documento não encontrado');
  if (!row.file) throw new ValidationError('ARQUIVO_APAGADO', 'O arquivo deste documento já foi apagado (prazo de guarda ou LGPD)');
  if (row.key_id !== docsKey().id) throw Object.assign(new ValidationError('CHAVE_DIFERENTE', 'O documento foi guardado com outra chave de criptografia'), { status: 500 });
  const buf = decrypt(fs.readFileSync(path.join(DOCS_DIR, row.file)), row.file);
  audit(companyId, actor, 'docs.visualizado', 'document', row.id, { customer: row.customer_id });
  return { buffer: buf, mime: row.mime, name: `${DOC_TYPES[row.type] || 'documento'}-${row.id}.${ALLOWED_MIME[row.mime]}` };
}

/** Conferência humana: aprovar, recusar ou marcar em conferência. */
export function reviewDocument(companyId, actor, id, { status, note, expires_at }) {
  if (actor?.type !== 'user') throw new ValidationError('SEM_PERMISSAO', 'Só uma pessoa pode conferir documentos');
  requirePerm(actor, 'docs.validar');
  if (!['aprovado', 'recusado', 'em_validacao'].includes(status)) throw new ValidationError('STATUS_INVALIDO', 'Situação inválida');
  const d = getDocument(companyId, id);
  if (['substituido'].includes(d.status)) throw new ValidationError('STATUS_INVALIDO', 'Documento já substituído');
  const txt = String(note || '').trim().slice(0, 500);
  if (status === 'recusado' && txt.length < 3) throw new ValidationError('MOTIVO_OBRIGATORIO', 'Informe o motivo da recusa (ex.: foto ilegível, documento vencido)');
  const exp = expires_at !== undefined ? (expires_at ? isoDate(expires_at) : null) : d.expires_at;
  if (expires_at && !exp) throw new ValidationError('DATA_INVALIDA', 'Validade inválida');
  const today = new Date().toISOString().slice(0, 10);
  if (status === 'aprovado' && exp && exp < today) throw new ValidationError('DOC_VENCIDO', 'Documento vencido não pode ser aprovado');
  if (status === 'aprovado' && d.type === 'cnh' && !exp) throw new ValidationError('VALIDADE_OBRIGATORIA', 'Informe a validade da CNH para aprovar');
  db.transaction(() => {
    db.prepare('UPDATE customer_documents SET status = ?, review_note = ?, expires_at = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?')
      .run(status, txt || null, exp, actor.user.id, now(), d.id);
    if (status === 'aprovado') {
      db.prepare("UPDATE customer_documents SET status = 'substituido' WHERE customer_id = ? AND type = ? AND id != ? AND status IN ('aprovado','vencido','recebido','em_validacao')")
        .run(d.customer_id, d.type, d.id);
      if (d.type === 'cnh' && exp) db.prepare('UPDATE customers SET cnh_expires = ?, updated_at = ? WHERE id = ?').run(exp, now(), d.customer_id);
    }
  })();
  audit(companyId, actor, `docs.${status}`, 'document', d.id, { customer: d.customer_id, note: txt || undefined });
  return getDocument(companyId, d.id);
}

/** Apaga o arquivo (administrador), mantendo o registro de que existiu. */
export function deleteDocumentFile(companyId, actor, id, reason) {
  if (actor?.type !== 'user' || actor.user.role !== 'admin') throw new ValidationError('SEM_PERMISSAO', 'Apenas administradores');
  if (String(reason || '').trim().length < 3) throw new ValidationError('MOTIVO_OBRIGATORIO', 'Informe o motivo');
  const row = db.prepare('SELECT * FROM customer_documents WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!row) throw new ValidationError('NAO_ENCONTRADO', 'Documento não encontrado');
  purgeFile(row);
  audit(companyId, actor, 'docs.arquivo_apagado', 'document', row.id, { reason: String(reason).slice(0, 200) });
  return { ok: true };
}

function purgeFile(row) {
  if (row.file) { try { fs.unlinkSync(path.join(DOCS_DIR, row.file)); } catch { /* já não existe */ } }
  db.prepare('UPDATE customer_documents SET file = NULL, extracted_json = NULL, file_deleted_at = ? WHERE id = ?').run(now(), row.id);
}

// LGPD: anonimizar o cliente apaga também os arquivos dos documentos
anonymizeHooks.push((companyId, customerId) => {
  for (const row of db.prepare('SELECT * FROM customer_documents WHERE customer_id = ? AND company_id = ?').all(customerId, companyId)) purgeFile(row);
  db.prepare("UPDATE customer_documents SET original_name = NULL, divergences = NULL, review_note = NULL WHERE customer_id = ?").run(customerId);
});

/** Guarda o resultado da leitura por IA e compara com o cadastro. */
export function storeExtraction(companyId, actor, id, data) {
  const d = getDocument(companyId, id);
  const c = getCustomer(companyId, d.customer_id);
  const div = [];
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (data.nome && c.name && norm(data.nome) !== norm(c.name) && !(c.legal_rep_name && norm(data.nome) === norm(c.legal_rep_name))) div.push(`Nome no documento: "${data.nome}" — no cadastro: "${c.name}"`);
  const docNum = digits(data.cpf_cnpj);
  const expected = d.type === 'doc_representante' ? c.legal_rep_doc : c.doc;
  if (docNum && expected && docNum !== expected) div.push(`CPF/CNPJ no documento: ${docNum} — no cadastro: ${expected}`);
  if (d.type === 'cnh' && digits(data.numero_documento) && c.cnh_number && digits(data.numero_documento) !== c.cnh_number) div.push(`Nº da CNH no documento: ${data.numero_documento} — no cadastro: ${c.cnh_number}`);
  const val = data.validade ? isoDate(data.validade) : null;
  if (val && val < new Date().toISOString().slice(0, 10)) div.push(`Documento vencido em ${val.split('-').reverse().join('/')}`);
  if (data.legibilidade === 'ruim') div.push('Leitura difícil: peça uma foto melhor');
  db.prepare("UPDATE customer_documents SET extracted_json = ?, divergences = ?, expires_at = COALESCE(expires_at, ?), status = CASE WHEN status = 'recebido' THEN 'em_validacao' ELSE status END WHERE id = ?")
    .run(JSON.stringify(data), JSON.stringify(div), val, d.id);
  audit(companyId, actor, 'docs.lido_por_ia', 'document', d.id);
  return getDocument(companyId, d.id);
}

/** Rotina: documentos aprovados que passaram da validade viram "vencido"; arquivos recusados/substituídos antigos são apagados. */
export function docsMaintenance() {
  const today = new Date().toISOString().slice(0, 10);
  const expired = db.prepare("SELECT id, company_id, customer_id FROM customer_documents WHERE status = 'aprovado' AND expires_at IS NOT NULL AND expires_at < ?").all(today);
  for (const r of expired) {
    db.prepare("UPDATE customer_documents SET status = 'vencido' WHERE id = ?").run(r.id);
    audit(r.company_id, { type: 'system' }, 'docs.vencido', 'document', r.id, { customer: r.customer_id });
  }
  let purged = 0;
  for (const co of db.prepare('SELECT DISTINCT company_id FROM customer_documents WHERE file IS NOT NULL').all()) {
    const days = Number(companySetting(co.company_id, 'docs_retention_days', 180)) || 180;
    const old = db.prepare("SELECT * FROM customer_documents WHERE company_id = ? AND file IS NOT NULL AND status IN ('recusado','substituido') AND COALESCE(reviewed_at, created_at) < ?")
      .all(co.company_id, now() - days * 86400);
    for (const row of old) { purgeFile(row); purged++; audit(co.company_id, { type: 'system' }, 'docs.arquivo_apagado', 'document', row.id, { reason: `prazo de guarda (${days} dias)` }); }
  }
  return { expired: expired.length, purged };
}

/** Texto para pedir ao cliente os documentos que faltam. */
export function missingDocsMessage(customer, missing) {
  const first = String(customer.name || '').split(' ')[0];
  const nice = first && !/anonimizado/i.test(first) ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : '';
  return [
    `Olá${nice ? `, ${nice}` : ''}! Para seguirmos com a sua locação, precisamos dos seguintes documentos:`,
    ...missing.map((t) => `• ${DOC_TYPES[t]}${t === 'cnh' ? ' (frente e verso, dentro da validade)' : t === 'comprovante_endereco' ? ' (dos últimos 3 meses)' : ''}`),
    '',
    'Pode enviar por aqui mesmo, em foto nítida ou PDF. 📄',
  ].join('\n');
}
