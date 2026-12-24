// ---------------------------------------------------------------------------
// SAL DOCS — repositório central de documentos da empresa (migração 090).
//  REPOSITÓRIO (ged_documents + ged_versions): documentos que NÃO têm casa em outro módulo (contratos com
//    fornecedores, contratos de imóvel, apólices não veiculares, licenças, laudos, políticas internas, atas,
//    declarações…). Número DOC-00001 por empresa, pasta, tipo, CNPJ do grupo, unidade, contraparte, emissão,
//    VALIDADE com antecedência de alerta, responsável, ETIQUETA DE CONFIDENCIALIDADE e categoria de RETENÇÃO
//    (a mesma do Compliance). Cada arquivo novo é uma VERSÃO nova (a anterior fica guardada); nada é apagado:
//    documento que não serve mais é ARQUIVADO com motivo. Arquivos cifrados (AES-256-GCM, chave dos documentos).
//  TRILHA DE ACESSO (ged_access): quem viu, baixou ou teve o acesso negado, com data/hora e IP.
//  MODELOS (ged_templates): texto com campos {{empresa.razao}}, {{data.extenso}}, {{campo.destinatario}}… que
//    geram um PDF (src/ged/pdf.js) guardado como documento novo do repositório, com SHA-256. Os modelos começam
//    VAZIOS: o texto jurídico de cada declaração/notificação/termo é escrito pela empresa (nada vem pronto).
//  RETENÇÃO: só RELATA os documentos que passaram do prazo da política do Compliance (src/compliance.js); nunca
//    apaga nem arquiva sozinho.
//  O que já tem casa (documentos societários em Empresas, certidões em Licitações, apólices de frota em Sinistros,
//  documentos de RH, Jurídico, clientes…) NÃO é copiado: a busca única e os vencimentos (src/ged/indice.js) apontam
//  para lá, com a permissão de cada módulo.
//  PERMISSÕES (todas só de pessoas, HUMAN_ONLY): ged.ver, ged.gerenciar e ged.confidencial. "Restrito" = só quem
//  cadastrou, o responsável, as pessoas escolhidas e o administrador.
// Documentação: docs/SAL-DOCS.md
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from '../db.js';
import { comTeto, levarTeto } from '../core/lista-teto.js'; // 221 (P-219a): a lista de documentos informa o total do filtro
import { migration } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { ValidationError, isoDate } from '../core/validate.js';
import { PermissionError, can } from '../core/permissions.js';
import { encrypt, decrypt, sniffMime } from '../crm/documents.js';
import { unitScope } from '../core/escopo.js';
import { RETENTION_CATEGORIES } from '../compliance.js';
import { createTask } from '../tarefas.js';
import { buildPdf } from './pdf.js';
import { marcaPdf } from '../core/marca.js'; // 163: logo oficial SAL nos documentos gerados

migration('090_ged', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS ged_folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    parent_id INTEGER,                          -- pasta-mãe (opcional)
    archived_at INTEGER, archived_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ged_folders ON ged_folders(company_id);
  CREATE TABLE IF NOT EXISTS ged_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    number INTEGER NOT NULL,                    -- DOC-00001 por empresa
    folder_id INTEGER,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'outro',     -- tipo (ver CATEGORIES)
    description TEXT,
    entity_id INTEGER,                          -- CNPJ do grupo (legal_entities), opcional
    unit_id INTEGER,                            -- unidade (units), opcional; restrito às unidades só vê as suas
    counterparty TEXT,                          -- fornecedor, órgão, seguradora, locador…
    doc_number TEXT,                            -- número do documento (alvará, apólice, contrato…)
    issued_at TEXT,                             -- AAAA-MM-DD
    expires_at TEXT,                            -- validade / fim da vigência AAAA-MM-DD
    alert_days INTEGER NOT NULL DEFAULT 30,     -- avisar com N dias de antecedência
    responsible_id INTEGER,
    confidentiality TEXT NOT NULL DEFAULT 'interno', -- publico | interno | confidencial | restrito
    allowed_users TEXT,                         -- JSON [ids] (restrito)
    retention_category TEXT,                    -- categoria da política de retenção do Compliance
    tags TEXT,
    current_version INTEGER NOT NULL DEFAULT 0,
    origin TEXT NOT NULL DEFAULT 'upload',      -- upload | modelo
    template_id INTEGER,
    status TEXT NOT NULL DEFAULT 'ativo',       -- ativo | arquivado
    archived_at INTEGER, archived_by INTEGER, archive_reason TEXT,
    renewal_task_id INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_ged_docs ON ged_documents(company_id, status, expires_at);
  CREATE TABLE IF NOT EXISTS ged_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    document_id INTEGER NOT NULL REFERENCES ged_documents(id),
    version INTEGER NOT NULL,
    file TEXT NOT NULL, file_name TEXT, mime TEXT NOT NULL, size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL,
    UNIQUE (document_id, version)
  );
  CREATE TABLE IF NOT EXISTS ged_access (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    document_id INTEGER NOT NULL,
    version_id INTEGER,
    user_id INTEGER,
    action TEXT NOT NULL,                       -- ver | baixar | negado
    ip TEXT,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ged_access ON ged_access(company_id, document_id, at);
  CREATE TABLE IF NOT EXISTS ged_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'declaracao', -- declaracao | notificacao | termo | outro
    body TEXT NOT NULL,
    archived_at INTEGER, archived_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );`);
});

// ========================================================================== CONSTANTES
export const CATEGORIES = {
  contrato_fornecedor: 'Contrato com fornecedor / prestador', contrato_imovel: 'Contrato de imóvel (locação, comodato)',
  contrato_cliente: 'Contrato com cliente (corporativo)', alvara_licenca: 'Alvará / licença / autorização', certidao: 'Certidão',
  apolice: 'Apólice de seguro (não veicular)', laudo: 'Laudo / vistoria / AVCB', procuracao: 'Procuração', ata: 'Ata / deliberação',
  politica: 'Política / norma interna', declaracao: 'Declaração', notificacao: 'Notificação', termo: 'Termo', registro_marca: 'Registro de marca / domínio',
  outro: 'Outro',
};
export const CONFIDENTIALITY = {
  publico: 'Público (pode sair da empresa)', interno: 'Interno (equipe com acesso aos documentos)',
  confidencial: 'Confidencial (só quem tem "Documentos: confidencial")', restrito: 'Restrito (só as pessoas escolhidas)',
};
export const TEMPLATE_CATEGORIES = { declaracao: 'Declaração', notificacao: 'Notificação', termo: 'Termo', outro: 'Outro' };
/** Campos automáticos dos modelos. Campos livres: {{campo.qualquer_nome}} (preenchidos na hora de gerar). */
export const TEMPLATE_FIELDS = {
  'empresa.razao': 'Razão social do CNPJ escolhido', 'empresa.fantasia': 'Nome fantasia', 'empresa.cnpj': 'CNPJ (formatado)',
  'empresa.endereco': 'Endereço', 'empresa.cidade': 'Cidade', 'empresa.uf': 'UF', 'empresa.telefone': 'Telefone', 'empresa.email': 'E-mail',
  'data.hoje': 'Data de hoje (dd/mm/aaaa)', 'data.extenso': 'Data de hoje por extenso (19 de dezembro de 2026)',
  'usuario.nome': 'Nome de quem gerou', 'documento.numero': 'Número do documento gerado (DOC-00001)',
};
/** Pastas sugeridas: só estrutura (nenhum documento ou dado); criadas apenas quando alguém pede. */
export const SUGGESTED_FOLDERS = ['Contratos com fornecedores', 'Imóveis', 'Licenças e alvarás', 'Certidões', 'Seguros', 'Laudos e vistorias', 'Políticas internas', 'Atas e deliberações', 'Declarações e termos', 'Notificações'];
export const MAX_FILE = 20 * 1024 * 1024;
const MIMES = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const DIR = () => path.join(DATA_DIR, 'ged');
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const now = () => Math.floor(Date.now() / 1000);
/** Data de hoje em Cuiabá (UTC−4), AAAA-MM-DD. */
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
export const addDays = (iso, n) => { const dt = new Date(`${iso}T12:00:00Z`); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); };
export function addMonths(iso, months) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}
export const code = (n) => `DOC-${String(n).padStart(5, '0')}`;
const fail = (c, msg, status = 400) => Object.assign(new ValidationError(c, msg), { status });
const notFound = (msg = 'Documento não encontrado') => fail('NAO_ENCONTRADO', msg, 404);
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 4000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').get(id)?.name || null : null);
const who = (u) => ({ type: 'user', id: u.id });
const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const fmtCnpj = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : String(v || ''); };
function dateField(v, label) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const d = isoDate(v);
  if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`);
  return d;
}

// ========================================================================== QUEM PODE
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente pessoas da equipe acessam os documentos da empresa. O Lion não vê nem altera.');
  return actor.user;
}
const isAdmin = (u) => u.role === 'admin' || !!u.is_superadmin;
export function viewer(actor) {
  const u = human(actor);
  if (!can(actor, 'ged.ver') && !can(actor, 'ged.gerenciar')) throw new PermissionError('Sem permissão: ver os documentos da empresa (precisa de "Documentos da empresa: ver")');
  return u;
}
export function manager(actor) {
  const u = human(actor);
  if (!can(actor, 'ged.gerenciar')) throw new PermissionError('Sem permissão: cadastrar e alterar documentos da empresa (precisa de "Documentos da empresa: gerenciar")');
  return u;
}
const allowedList = (x) => { try { return (JSON.parse(x.allowed_users || '[]') || []).map(Number); } catch { return []; } };
/** A pessoa pode ver este documento? (etiqueta de confidencialidade + unidade) */
export function canSeeDoc(actor, x) {
  if (actor?.type !== 'user' || !actor.user?.id) return false;
  const u = actor.user;
  if (isAdmin(u)) return true;
  if (!can(actor, 'ged.ver') && !can(actor, 'ged.gerenciar')) return false;
  if (x.unit_id) { const scope = unitScope(u, x.company_id); if (scope && !scope.includes(Number(x.unit_id))) return false; }
  if (x.confidentiality === 'confidencial') return can(actor, 'ged.confidencial') || x.created_by === u.id || x.responsible_id === u.id;
  if (x.confidentiality === 'restrito') return x.created_by === u.id || x.responsible_id === u.id || allowedList(x).includes(Number(u.id));
  return true;
}
/** Ver a trilha de acesso: administrador, quem gerencia ou o responsável. */
const canSeeTrail = (actor, x) => isAdmin(actor.user) || can(actor, 'ged.gerenciar') || x.responsible_id === actor.user.id;

// ========================================================================== PASTAS
export function listFolders(cid, actor, { all = false } = {}) {
  viewer(actor);
  return db.prepare(`SELECT f.*, (SELECT COUNT(*) FROM ged_documents d WHERE d.folder_id = f.id AND d.status = 'ativo') AS docs
    FROM ged_folders f WHERE f.company_id = ?${all ? '' : ' AND f.archived_at IS NULL'} ORDER BY f.archived_at IS NOT NULL, f.name`).all(cid);
}
function folderRow(cid, id) {
  const f = db.prepare('SELECT * FROM ged_folders WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!f) throw notFound('Pasta não encontrada');
  return f;
}
export function createFolder(cid, actor, b = {}) {
  const u = manager(actor);
  const name = txt(b.name, 80);
  if (!name || name.length < 2) throw fail('SEM_NOME', 'Dê um nome à pasta');
  const parent = b.parent_id ? folderRow(cid, b.parent_id).id : null;
  if (db.prepare('SELECT 1 FROM ged_folders WHERE company_id = ? AND name = ? AND COALESCE(parent_id, 0) = ? AND archived_at IS NULL').get(cid, name, parent || 0)) throw fail('DUPLICADA', 'Já existe uma pasta com esse nome aqui');
  const id = Number(db.prepare('INSERT INTO ged_folders (company_id, name, parent_id, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(cid, name, parent, u.id, now()).lastInsertRowid);
  audit(cid, who(u), 'ged.pasta_criada', 'ged_folder', id, { nome: name });
  return folderRow(cid, id);
}
export function renameFolder(cid, actor, id, b = {}) {
  const u = manager(actor);
  const f = folderRow(cid, id);
  const name = txt(b.name, 80);
  if (!name || name.length < 2) throw fail('SEM_NOME', 'Dê um nome à pasta');
  db.prepare('UPDATE ged_folders SET name = ? WHERE id = ?').run(name, f.id);
  audit(cid, who(u), 'ged.pasta_renomeada', 'ged_folder', f.id, { de: f.name, para: name });
  return folderRow(cid, f.id);
}
export function archiveFolder(cid, actor, id) {
  const u = manager(actor);
  const f = folderRow(cid, id);
  const n = db.prepare("SELECT COUNT(*) FROM ged_documents WHERE folder_id = ? AND status = 'ativo'").pluck().get(f.id);
  if (n) throw fail('PASTA_COM_DOCUMENTOS', `A pasta tem ${n} documento(s) ativo(s). Mova ou arquive os documentos antes.`, 409);
  if (!f.archived_at) {
    db.prepare('UPDATE ged_folders SET archived_at = ?, archived_by = ? WHERE id = ?').run(now(), u.id, f.id);
    audit(cid, who(u), 'ged.pasta_arquivada', 'ged_folder', f.id, { nome: f.name });
  }
  return { ok: true };
}
/** Cria as pastas sugeridas que ainda não existem (só a estrutura). Clicar de novo não duplica. */
export function createSuggestedFolders(cid, actor) {
  const u = manager(actor);
  let created = 0;
  for (const name of SUGGESTED_FOLDERS) {
    if (db.prepare('SELECT 1 FROM ged_folders WHERE company_id = ? AND name = ? AND parent_id IS NULL AND archived_at IS NULL').get(cid, name)) continue;
    db.prepare('INSERT INTO ged_folders (company_id, name, created_by, created_at) VALUES (?, ?, ?, ?)').run(cid, name, u.id, now());
    created += 1;
  }
  if (created) audit(cid, who(u), 'ged.pastas_sugeridas', 'company', cid, { criadas: created });
  return { created, list: listFolders(cid, actor) };
}

// ========================================================================== DOCUMENTOS
function storeFile(file) {
  const buf = file?.buffer;
  if (!buf?.length) return null;
  if (buf.length > MAX_FILE) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 20 MB');
  const mime = sniffMime(buf);
  if (!MIMES[mime]) throw fail('ARQUIVO_INVALIDO', 'Envie PDF ou imagem (JPG, PNG ou WEBP)');
  fs.mkdirSync(DIR(), { recursive: true });
  const name = `${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR(), name), encrypt(buf, `ged:${name}`));
  const original = txt(file.originalname, 120);
  return { file: name, file_name: original || `documento.${MIMES[mime]}`, mime, size: buf.length, sha256: sha(buf) };
}
function docRow(cid, id) {
  const x = db.prepare('SELECT * FROM ged_documents WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!x) throw notFound();
  return x;
}
/** Linha visível para a pessoa; se não pode ver, registra a tentativa e responde "não encontrado". */
function visibleRow(cid, actor, id, ip = null) {
  const x = docRow(cid, id);
  if (!canSeeDoc(actor, x)) {
    db.prepare("INSERT INTO ged_access (company_id, document_id, user_id, action, ip, at) VALUES (?, ?, ?, 'negado', ?, ?)").run(cid, x.id, actor.user.id, ip ? String(ip).slice(0, 60) : null, now());
    audit(cid, who(actor.user), 'ged.acesso_negado', 'ged_document', x.id, { etiqueta: x.confidentiality });
    throw notFound();
  }
  return x;
}
export function expiryStatus(x, day = today()) {
  if (!x.expires_at) return 'sem_validade';
  if (x.expires_at < day) return 'vencido';
  if (x.expires_at <= addDays(day, Number(x.alert_days ?? 30))) return 'vencendo';
  return 'ok';
}
function decorate(x, day = today()) {
  return {
    id: x.id, number: x.number, code: code(x.number), folder_id: x.folder_id, folder_name: x.folder_name ?? null, title: x.title,
    category: x.category, category_label: CATEGORIES[x.category] || x.category, description: x.description,
    entity_id: x.entity_id, entity_name: x.entity_name ?? null, unit_id: x.unit_id, unit_name: x.unit_name ?? null,
    counterparty: x.counterparty, doc_number: x.doc_number, issued_at: x.issued_at, expires_at: x.expires_at, alert_days: x.alert_days,
    expiry: expiryStatus(x, day), responsible_id: x.responsible_id, responsible_name: x.responsible_name ?? userName(x.responsible_id),
    confidentiality: x.confidentiality, confidentiality_label: CONFIDENTIALITY[x.confidentiality], allowed_users: allowedList(x),
    retention_category: x.retention_category, retention_label: RETENTION_CATEGORIES[x.retention_category]?.label || null,
    tags: x.tags, current_version: x.current_version, origin: x.origin, status: x.status, archived_at: x.archived_at, archive_reason: x.archive_reason,
    renewal_task_id: x.renewal_task_id, created_by: x.created_by, created_at: x.created_at, updated_at: x.updated_at,
  };
}
const SELECT = `SELECT d.*, f.name AS folder_name, e.razao AS entity_name, un.name AS unit_name, ru.name AS responsible_name
  FROM ged_documents d LEFT JOIN ged_folders f ON f.id = d.folder_id LEFT JOIN legal_entities e ON e.id = d.entity_id
  LEFT JOIN units un ON un.id = d.unit_id LEFT JOIN users ru ON ru.id = d.responsible_id`;
function clean(cid, b, partial) {
  const out = {};
  if (!partial || b.title !== undefined) {
    out.title = txt(b.title, 160);
    if (!out.title || out.title.length < 3) throw fail('SEM_TITULO', 'Dê um título ao documento');
  }
  if (!partial || b.category !== undefined) {
    out.category = b.category || 'outro';
    if (!CATEGORIES[out.category]) throw fail('TIPO', 'Tipo de documento inválido');
  }
  if (b.folder_id !== undefined) out.folder_id = b.folder_id ? folderRow(cid, b.folder_id).id : null;
  if (b.description !== undefined) out.description = longTxt(b.description, 2000);
  if (b.counterparty !== undefined) out.counterparty = txt(b.counterparty, 160);
  if (b.doc_number !== undefined) out.doc_number = txt(b.doc_number, 80);
  if (b.tags !== undefined) out.tags = txt(b.tags, 200);
  const iss = dateField(b.issued_at, 'Emissão'); if (iss !== undefined) out.issued_at = iss;
  const exp = dateField(b.expires_at, 'Validade'); if (exp !== undefined) out.expires_at = exp;
  if (b.alert_days !== undefined && b.alert_days !== '') {
    const n = Number(b.alert_days);
    if (!Number.isInteger(n) || n < 0 || n > 365) throw fail('ALERTA', 'Antecedência do aviso: de 0 a 365 dias');
    out.alert_days = n;
  }
  if (b.entity_id !== undefined) {
    out.entity_id = b.entity_id ? Number(b.entity_id) : null;
    if (out.entity_id && !db.prepare('SELECT 1 FROM legal_entities WHERE id = ? AND company_id = ?').get(out.entity_id, cid)) throw fail('CNPJ', 'CNPJ do grupo não encontrado');
  }
  if (b.unit_id !== undefined) {
    out.unit_id = b.unit_id ? Number(b.unit_id) : null;
    if (out.unit_id && !db.prepare('SELECT 1 FROM units WHERE id = ? AND company_id = ?').get(out.unit_id, cid)) throw fail('UNIDADE', 'Unidade não encontrada');
  }
  if (b.responsible_id !== undefined) {
    out.responsible_id = b.responsible_id ? Number(b.responsible_id) : null;
    if (out.responsible_id && !db.prepare('SELECT 1 FROM users WHERE id = ? AND company_id = ?').get(out.responsible_id, cid)) throw fail('RESPONSAVEL', 'Responsável não encontrado');
  }
  if (!partial || b.confidentiality !== undefined) {
    out.confidentiality = b.confidentiality || 'interno';
    if (!CONFIDENTIALITY[out.confidentiality]) throw fail('ETIQUETA', 'Etiqueta de confidencialidade inválida');
  }
  if (b.allowed_users !== undefined) {
    let list = b.allowed_users;
    if (typeof list === 'string') { try { list = JSON.parse(list); } catch { list = list.split(','); } }
    list = [...new Set((Array.isArray(list) ? list : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    const ok = list.filter((id) => db.prepare('SELECT 1 FROM users WHERE id = ? AND company_id = ?').get(id, cid));
    out.allowed_users = JSON.stringify(ok);
  }
  if (b.retention_category !== undefined) {
    out.retention_category = b.retention_category || null;
    if (out.retention_category && !RETENTION_CATEGORIES[out.retention_category]) throw fail('RETENCAO', 'Categoria de retenção inválida');
  }
  return out;
}
function insertVersion(cid, u, docId, f, note) {
  const next = (db.prepare('SELECT MAX(version) FROM ged_versions WHERE document_id = ?').pluck().get(docId) || 0) + 1;
  const vid = Number(db.prepare('INSERT INTO ged_versions (company_id, document_id, version, file, file_name, mime, size, sha256, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, docId, next, f.file, f.file_name, f.mime, f.size, f.sha256, txt(note, 300), u.id, now()).lastInsertRowid);
  db.prepare('UPDATE ged_documents SET current_version = ?, updated_at = ? WHERE id = ?').run(next, now(), docId);
  return { id: vid, version: next };
}

export function createDocument(cid, actor, b = {}, file = null, extra = {}) {
  const u = manager(actor);
  const v = clean(cid, b, false);
  if (v.issued_at && v.expires_at && v.expires_at < v.issued_at) throw fail('VALIDADE', 'A validade não pode ser antes da emissão');
  if (v.confidentiality === 'restrito' && !JSON.parse(v.allowed_users || '[]').length && !v.responsible_id) {
    // restrito sem ninguém escolhido: fica só com quem cadastrou (e o administrador)
  }
  const f = storeFile(file);
  const t = now();
  const id = db.transaction(() => {
    const number = (db.prepare('SELECT MAX(number) FROM ged_documents WHERE company_id = ?').pluck().get(cid) || 0) + 1;
    const cols = { company_id: cid, number, ...v, origin: extra.origin || 'upload', template_id: extra.template_id ?? null, created_by: u.id, created_at: t, updated_at: t };
    const keys = Object.keys(cols);
    const nid = Number(db.prepare(`INSERT INTO ged_documents (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
    if (f || extra.file) insertVersion(cid, u, nid, f || extra.file, extra.note || 'Versão inicial');
    return nid;
  })();
  audit(cid, who(u), 'ged.documento_criado', 'ged_document', id, { tipo: v.category, etiqueta: v.confidentiality, validade: v.expires_at ?? null, arquivo: !!(f || extra.file), origem: extra.origin || 'upload' });
  return documentDetail(cid, actor, id);
}

export function updateDocument(cid, actor, id, b = {}) {
  const u = manager(actor);
  const x = visibleRow(cid, actor, id);
  if (x.status !== 'ativo') throw fail('ARQUIVADO', 'Documento arquivado: não pode ser alterado', 409);
  const v = clean(cid, b, true);
  const m = { ...x, ...v };
  if (m.issued_at && m.expires_at && m.expires_at < m.issued_at) throw fail('VALIDADE', 'A validade não pode ser antes da emissão');
  const changed = Object.keys(v).filter((k) => x[k] !== v[k]);
  if (changed.length) {
    db.prepare(`UPDATE ged_documents SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k]), now(), x.id);
    const detail = { campos: changed };
    if (changed.includes('confidentiality')) detail.etiqueta = { de: x.confidentiality, para: v.confidentiality };
    if (changed.includes('expires_at')) detail.validade = { de: x.expires_at, para: v.expires_at };
    audit(cid, who(u), 'ged.documento_alterado', 'ged_document', x.id, detail);
  }
  return documentDetail(cid, actor, x.id);
}

/** Versão nova (arquivo novo). Pode atualizar emissão e validade (renovação). A versão anterior continua guardada. */
export function addVersion(cid, actor, id, b = {}, file = null) {
  const u = manager(actor);
  const x = visibleRow(cid, actor, id);
  if (x.status !== 'ativo') throw fail('ARQUIVADO', 'Documento arquivado: não recebe versão nova', 409);
  if (!file?.buffer?.length) throw fail('SEM_ARQUIVO', 'Escolha o arquivo da versão nova');
  const dates = {};
  const iss = dateField(b.issued_at, 'Emissão'); if (iss !== undefined && iss !== null) dates.issued_at = iss;
  const exp = dateField(b.expires_at, 'Validade'); if (exp !== undefined && exp !== null) dates.expires_at = exp;
  const m = { ...x, ...dates };
  if (m.issued_at && m.expires_at && m.expires_at < m.issued_at) throw fail('VALIDADE', 'A validade não pode ser antes da emissão');
  const f = storeFile(file);
  const ver = db.transaction(() => {
    const r = insertVersion(cid, u, x.id, f, b.note);
    const keys = Object.keys(dates);
    if (keys.length) db.prepare(`UPDATE ged_documents SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => dates[k]), now(), x.id);
    if (dates.expires_at && dates.expires_at !== x.expires_at) db.prepare('UPDATE ged_documents SET renewal_task_id = NULL WHERE id = ?').run(x.id);
    return r;
  })();
  audit(cid, who(u), 'ged.versao_nova', 'ged_document', x.id, { versao: ver.version, validade: dates.expires_at ? { de: x.expires_at, para: dates.expires_at } : undefined });
  return documentDetail(cid, actor, x.id);
}

export function archiveDocument(cid, actor, id, b = {}) {
  const u = manager(actor);
  const x = visibleRow(cid, actor, id);
  const reason = txt(b.reason, 300);
  if (!reason || reason.length < 3) throw fail('MOTIVO', 'Informe o motivo do arquivamento');
  if (x.status === 'ativo') {
    db.prepare("UPDATE ged_documents SET status = 'arquivado', archived_at = ?, archived_by = ?, archive_reason = ?, updated_at = ? WHERE id = ?").run(now(), u.id, reason, now(), x.id);
    audit(cid, who(u), 'ged.documento_arquivado', 'ged_document', x.id, { motivo: reason });
  }
  return documentDetail(cid, actor, x.id);
}
export function reactivateDocument(cid, actor, id) {
  const u = manager(actor);
  const x = visibleRow(cid, actor, id);
  if (x.status !== 'ativo') {
    db.prepare("UPDATE ged_documents SET status = 'ativo', archived_at = NULL, archived_by = NULL, updated_at = ? WHERE id = ?").run(now(), x.id);
    audit(cid, who(u), 'ged.documento_reativado', 'ged_document', x.id, { motivo_anterior: x.archive_reason });
  }
  return documentDetail(cid, actor, x.id);
}

export function listDocuments(cid, actor, q = {}) {
  viewer(actor);
  const where = ['d.company_id = ?']; const args = [cid];
  where.push(q.status === 'arquivado' ? "d.status = 'arquivado'" : q.status === 'todos' ? '1 = 1' : "d.status = 'ativo'");
  if (q.folder_id === 'sem') where.push('d.folder_id IS NULL');
  else if (q.folder_id) { where.push('d.folder_id = ?'); args.push(Number(q.folder_id)); }
  if (q.category) { where.push('d.category = ?'); args.push(String(q.category)); }
  if (q.entity_id) { where.push('d.entity_id = ?'); args.push(Number(q.entity_id)); }
  if (q.confidentiality) { where.push('d.confidentiality = ?'); args.push(String(q.confidentiality)); }
  const s = txt(q.q, 80);
  if (s) {
    const like = `%${s.replace(/[%_]/g, '')}%`;
    const num = /^(doc-?)?0*(\d+)$/i.exec(s);
    where.push(`(d.title LIKE ? OR d.counterparty LIKE ? OR d.doc_number LIKE ? OR d.tags LIKE ? OR d.description LIKE ?${num ? ' OR d.number = ?' : ''})`);
    args.push(like, like, like, like, like); if (num) args.push(Number(num[2]));
  }
  const day = today();
  // 221 (P-219a): o filtro de validade vai NA CONSULTA, com a mesma regra de expiryStatus (antes era aplicado depois do corte
  // de 1.000 por ordem de vencimento: "Sem validade" e "Em dia" ficavam no fim e sumiam). O filtro em JavaScript continua.
  const limiteAlerta = "date(?, '+' || COALESCE(d.alert_days, 30) || ' days')";
  const VENC = {
    sem_validade: ["(d.expires_at IS NULL OR d.expires_at = '')", []],
    vencido: ["(d.expires_at <> '' AND d.expires_at < ?)", [day]],
    vencendo: [`(d.expires_at >= ? AND d.expires_at <= ${limiteAlerta})`, [day, day]],
    alerta: [`(d.expires_at <> '' AND d.expires_at <= ${limiteAlerta})`, [day]],
    ok: [`(d.expires_at > ${limiteAlerta})`, [day]],
  }[q.vencimento];
  if (VENC) { where.push(VENC[0]); args.push(...VENC[1]); }
  // Total do filtro quando passa de 1.000. O sigilo (canSeeDoc) continua em JavaScript depois do banco: se tirar algum
  // documento de uma lista cortada, ela sai sem total ("existem mais").
  const brutas = comTeto(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY COALESCE(d.expires_at, '9999-12-31'), d.number DESC`, args, 1000);
  let rows = brutas.filter((x) => canSeeDoc(actor, x)).map((x) => decorate(x, day));
  if (q.vencimento) rows = rows.filter((x) => (q.vencimento === 'alerta' ? ['vencido', 'vencendo'].includes(x.expiry) : x.expiry === q.vencimento));
  return levarTeto(brutas, rows);
}

export function documentDetail(cid, actor, id, ip = null) {
  viewer(actor);
  visibleRow(cid, actor, id, ip);
  const x = db.prepare(`${SELECT} WHERE d.id = ?`).get(Number(id));
  const out = decorate(x);
  out.versions = db.prepare('SELECT v.id, v.version, v.file_name, v.mime, v.size, v.sha256, v.note, v.created_at, u.name AS user_name FROM ged_versions v LEFT JOIN users u ON u.id = v.created_by WHERE v.document_id = ? ORDER BY v.version DESC').all(x.id);
  out.created_by_name = userName(x.created_by);
  out.allowed_names = out.allowed_users.map((uid) => ({ id: uid, name: userName(uid) }));
  out.can_manage = can(actor, 'ged.gerenciar');
  out.can_see_trail = canSeeTrail(actor, x);
  if (out.can_see_trail) {
    out.access = db.prepare(`SELECT a.action, a.at, a.ip, v.version, u.name AS user_name FROM ged_access a LEFT JOIN users u ON u.id = a.user_id
      LEFT JOIN ged_versions v ON v.id = a.version_id WHERE a.document_id = ? AND a.company_id = ? ORDER BY a.id DESC LIMIT 200`).all(x.id, cid);
  }
  if (x.renewal_task_id) out.renewal_task = db.prepare('SELECT id, title, status, due_date FROM tasks WHERE id = ?').get(x.renewal_task_id) || null;
  return out;
}

/** Abre o arquivo (versão atual ou uma anterior) e registra na trilha: "ver" (no navegador) ou "baixar". */
export function readFile(cid, actor, id, { version, action = 'baixar', ip = null } = {}) {
  const u = viewer(actor);
  const x = visibleRow(cid, actor, id, ip);
  const v = version
    ? db.prepare('SELECT * FROM ged_versions WHERE document_id = ? AND version = ?').get(x.id, Number(version))
    : db.prepare('SELECT * FROM ged_versions WHERE document_id = ? ORDER BY version DESC LIMIT 1').get(x.id);
  if (!v) throw notFound('Este documento não tem arquivo');
  const full = path.join(DIR(), path.basename(v.file));
  if (!fs.existsSync(full)) throw notFound('Arquivo não encontrado no servidor');
  const buffer = decrypt(fs.readFileSync(full), `ged:${v.file}`);
  const act = action === 'ver' ? 'ver' : 'baixar';
  db.prepare('INSERT INTO ged_access (company_id, document_id, version_id, user_id, action, ip, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(cid, x.id, v.id, u.id, act, ip ? String(ip).slice(0, 60) : null, now());
  audit(cid, who(u), act === 'ver' ? 'ged.documento_visualizado' : 'ged.documento_baixado', 'ged_document', x.id, { versao: v.version, etiqueta: x.confidentiality });
  return { buffer, name: v.file_name, mime: v.mime, intact: sha(buffer) === v.sha256 };
}

/** Tarefa de renovação para o responsável (ou para quem pediu), com prazo = validade. Uma por vez. */
export function createRenewalTask(cid, actor, id, b = {}) {
  manager(actor);
  const x = visibleRow(cid, actor, id);
  if (x.status !== 'ativo') throw fail('ARQUIVADO', 'Documento arquivado', 409);
  if (x.renewal_task_id) {
    const t = db.prepare("SELECT id, status FROM tasks WHERE id = ? AND status NOT IN ('concluida','cancelada')").get(x.renewal_task_id);
    if (t) throw fail('JA_TEM_TAREFA', `Já existe a tarefa de renovação nº ${t.id} em aberto`, 409);
  }
  const assignee = b.assignee_id ? Number(b.assignee_id) : x.responsible_id || null;
  const due = x.expires_at && x.expires_at >= today() ? x.expires_at : today();
  const task = createTask(cid, actor, {
    title: `Renovar ${CATEGORIES[x.category] || 'documento'}: ${x.title} (${code(x.number)})`.slice(0, 160),
    description: `Documento ${code(x.number)}${x.expires_at ? ` vence em ${brDate(x.expires_at)}` : ''}. Ao renovar, anexe a versão nova em 🗂️ Documentos (a anterior fica guardada).`,
    assignee_id: assignee, due_date: due, priority: x.expires_at && x.expires_at < today() ? 'alta' : 'normal',
  });
  db.prepare('UPDATE ged_documents SET renewal_task_id = ?, updated_at = ? WHERE id = ?').run(task.id, now(), x.id);
  audit(cid, who(actor.user), 'ged.tarefa_renovacao', 'ged_document', x.id, { tarefa: task.id });
  return documentDetail(cid, actor, x.id);
}

// ========================================================================== RESUMO
/** Contadores (sem checar permissão: uso interno, ex. Painel). */
export function companySummary(cid) {
  const day = today();
  const rows = db.prepare("SELECT expires_at, alert_days, current_version FROM ged_documents WHERE company_id = ? AND status = 'ativo'").all(cid);
  return {
    ativos: rows.length,
    vencidos: rows.filter((x) => expiryStatus(x, day) === 'vencido').length,
    vencendo: rows.filter((x) => expiryStatus(x, day) === 'vencendo').length,
    sem_arquivo: rows.filter((x) => !x.current_version).length,
  };
}
/** Resumo do que a pessoa pode ver (contador do botão). */
export function summary(cid, actor) {
  viewer(actor);
  const list = listDocuments(cid, actor, {});
  return {
    ativos: list.length,
    vencidos: list.filter((x) => x.expiry === 'vencido').length,
    vencendo: list.filter((x) => x.expiry === 'vencendo').length,
    sem_arquivo: list.filter((x) => !x.current_version).length,
  };
}

// ========================================================================== RETENÇÃO (só relata)
/**
 * Documentos do repositório que passaram do prazo de retenção da política do Compliance (compliance_retention).
 * Data de referência: fim da vigência (validade) ou, sem validade, o arquivamento; documento ativo sem validade não
 * conta (ainda está em uso). Nada é apagado nem arquivado: uma pessoa decide caso a caso.
 */
export function retentionReport(cid, actor) {
  const u = human(actor);
  if (!can(actor, 'ged.gerenciar') && !can(actor, 'compliance.ver')) throw new PermissionError('Sem permissão: relatório de retenção dos documentos (precisa de "Documentos da empresa: gerenciar" ou "Compliance: ver")');
  const policies = Object.fromEntries(db.prepare('SELECT category, months, legal_basis, action FROM compliance_retention WHERE company_id = ?').all(cid).map((p) => [p.category, p]));
  const day = today();
  const docs = db.prepare(`${SELECT} WHERE d.company_id = ? AND d.retention_category IS NOT NULL`).all(cid).filter((x) => canSeeDoc(actor, x));
  const groups = {};
  for (const x of docs) {
    const p = policies[x.retention_category];
    const g = groups[x.retention_category] ||= { category: x.retention_category, label: RETENTION_CATEGORIES[x.retention_category]?.label || x.retention_category, months: p?.months ?? null, legal_basis: p?.legal_basis ?? null, action: p?.action ?? null, total: 0, due: [], sem_politica: !p?.months };
    g.total += 1;
    if (!p?.months) continue;
    const ref = x.expires_at || (x.archived_at ? today(x.archived_at * 1000) : null);
    if (!ref) continue;
    const until = addMonths(ref, p.months);
    if (until < day) g.due.push({ ...decorate(x, day), reference_date: ref, retain_until: until });
  }
  const sem = db.prepare("SELECT COUNT(*) FROM ged_documents WHERE company_id = ? AND retention_category IS NULL AND status = 'ativo'").pluck().get(cid);
  audit(cid, who(u), 'ged.retencao_relatorio', 'company', cid, null);
  return { list: Object.values(groups), sem_categoria: sem, note: 'Relatório apenas informativo: nada foi apagado nem arquivado. Os prazos vêm das políticas de retenção do 🛡️ Compliance.' };
}

// ========================================================================== MODELOS
const FIELD_RE = /\{\{\s*([^}]*?)\s*\}\}/g;
/** Campos livres ({{campo.x}}) usados no texto, na ordem em que aparecem. */
export function customFields(body) {
  return [...new Set([...String(body || '').matchAll(FIELD_RE)].map((m) => m[1]).filter((k) => /^campo\.[a-z0-9_]{1,40}$/.test(k)))];
}
export function checkTemplate(body) {
  const b = String(body ?? '');
  const errors = [];
  if (b.trim().length < 20) errors.push('O modelo está curto demais');
  if (b.length > 40000) errors.push('O modelo está grande demais (máx. 40 mil caracteres)');
  const unknown = [...new Set([...b.matchAll(FIELD_RE)].map((m) => m[1]).filter((k) => !TEMPLATE_FIELDS[k] && !/^campo\.[a-z0-9_]{1,40}$/.test(k)))];
  if (unknown.length) errors.push(`Campos desconhecidos: ${unknown.map((k) => `{{${k}}}`).join(', ')} (campos livres: {{campo.nome_em_minusculas}})`);
  return errors;
}
function tplRow(cid, id) {
  const t = db.prepare('SELECT * FROM ged_templates WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!t) throw notFound('Modelo não encontrado');
  return t;
}
export function listTemplates(cid, actor, { arquivados = '' } = {}) {
  viewer(actor);
  return db.prepare(`SELECT t.*, u.name AS user_name FROM ged_templates t LEFT JOIN users u ON u.id = t.created_by WHERE t.company_id = ?${arquivados ? '' : ' AND t.archived_at IS NULL'} ORDER BY t.archived_at IS NOT NULL, t.name`)
    .all(cid).map((t) => ({ ...t, category_label: TEMPLATE_CATEGORIES[t.category] || t.category, fields: customFields(t.body) }));
}
export function saveTemplate(cid, actor, id, b = {}) {
  const u = manager(actor);
  const name = txt(b.name, 120);
  if (!name || name.length < 3) throw fail('SEM_NOME', 'Dê um nome ao modelo');
  const category = b.category || 'declaracao';
  if (!TEMPLATE_CATEGORIES[category]) throw fail('TIPO', 'Tipo de modelo inválido');
  const errors = checkTemplate(b.body);
  if (errors.length) throw fail('MODELO_INVALIDO', errors.join('. '));
  const t = now();
  if (id) {
    const cur = tplRow(cid, id);
    if (cur.archived_at) throw fail('ARQUIVADO', 'Modelo arquivado', 409);
    db.prepare('UPDATE ged_templates SET name = ?, category = ?, body = ?, updated_at = ? WHERE id = ?').run(name, category, String(b.body), t, cur.id);
    audit(cid, who(u), 'ged.modelo_alterado', 'ged_template', cur.id, null);
    return tplRow(cid, cur.id);
  }
  const nid = Number(db.prepare('INSERT INTO ged_templates (company_id, name, category, body, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(cid, name, category, String(b.body), u.id, t, t).lastInsertRowid);
  audit(cid, who(u), 'ged.modelo_criado', 'ged_template', nid, null);
  return tplRow(cid, nid);
}
export function archiveTemplate(cid, actor, id) {
  const u = manager(actor);
  const cur = tplRow(cid, id);
  if (!cur.archived_at) {
    db.prepare('UPDATE ged_templates SET archived_at = ?, archived_by = ? WHERE id = ?').run(now(), u.id, cur.id);
    audit(cid, who(u), 'ged.modelo_arquivado', 'ged_template', cur.id, null);
  }
  return { ok: true };
}
export function dateExtenso(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} de ${MONTHS[m - 1]} de ${y}`;
}
function fieldValues(cid, u, entityId, values = {}, docNumber = null) {
  const e = entityId
    ? db.prepare('SELECT * FROM legal_entities WHERE id = ? AND company_id = ?').get(Number(entityId), cid)
    : db.prepare('SELECT * FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, id LIMIT 1').get(cid);
  if (entityId && !e) throw fail('CNPJ', 'CNPJ do grupo não encontrado');
  const day = today();
  const out = {
    'empresa.razao': e?.razao || '', 'empresa.fantasia': e?.fantasia || '', 'empresa.cnpj': e ? fmtCnpj(e.cnpj) : '',
    'empresa.endereco': e?.endereco || '', 'empresa.cidade': e?.cidade || '', 'empresa.uf': e?.uf || '', 'empresa.telefone': e?.telefone || '', 'empresa.email': e?.email || '',
    'data.hoje': brDate(day), 'data.extenso': dateExtenso(day), 'usuario.nome': u.name || '', 'documento.numero': docNumber ? code(docNumber) : '(número ao gerar)',
  };
  for (const [k, v] of Object.entries(values || {})) {
    const key = k.startsWith('campo.') ? k : `campo.${k}`;
    if (/^campo\.[a-z0-9_]{1,40}$/.test(key)) out[key] = String(v ?? '').slice(0, 2000);
  }
  return { values: out, entity: e || null };
}
const fill = (text, vals) => text.replace(FIELD_RE, (m, k) => (k in vals ? vals[k] : m));
/** Texto do modelo → blocos (título "# ", subtítulo "## ", parágrafos separados por linha em branco). */
export function toBlocks(body, vals) {
  return String(body).replace(/\r/g, '').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean).map((b) => {
    const clean = (s) => fill(s, vals).replace(/\*\*(.+?)\*\*/g, '$1');
    if (b.startsWith('# ')) return { kind: 'title', text: clean(b.slice(2)) };
    if (b.startsWith('## ')) return { kind: 'subtitle', text: clean(b.slice(3)) };
    return { kind: 'p', text: clean(b) };
  });
}
function missing(body, vals) {
  return customFields(body).filter((k) => !String(vals[k] ?? '').trim());
}
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Prévia em HTML (todo valor escapado) e lista dos campos livres ainda vazios. */
export function previewTemplate(cid, actor, id, b = {}) {
  const u = viewer(actor);
  const t = tplRow(cid, id);
  const { values } = fieldValues(cid, u, b.entity_id, b.values);
  const html = toBlocks(t.body, values).map((x) => (x.kind === 'title' ? `<h1>${escHtml(x.text)}</h1>` : x.kind === 'subtitle' ? `<h2>${escHtml(x.text)}</h2>` : `<p>${escHtml(x.text).replace(/\n/g, '<br>')}</p>`)).join('\n');
  return { html, fields: customFields(t.body), missing: missing(t.body, values) };
}
/**
 * Gera o PDF a partir do modelo e guarda como documento novo do repositório (versão 1, com SHA-256).
 * Exige todos os campos livres preenchidos. Nada é enviado: quem gerou imprime, assina e envia.
 */
export function generateFromTemplate(cid, actor, id, b = {}) {
  const u = manager(actor);
  const t = tplRow(cid, id);
  if (t.archived_at) throw fail('ARQUIVADO', 'Modelo arquivado', 409);
  const nextNumber = (db.prepare('SELECT MAX(number) FROM ged_documents WHERE company_id = ?').pluck().get(cid) || 0) + 1;
  const { values, entity } = fieldValues(cid, u, b.entity_id, b.values, nextNumber);
  const miss = missing(t.body, values);
  if (miss.length) throw fail('CAMPOS_VAZIOS', `Preencha: ${miss.map((k) => k.replace('campo.', '')).join(', ')}`);
  const blocks = toBlocks(t.body, values);
  // 163: logo oficial SAL no alto do documento (empresa do grupo de outra marca, ex.: Pantanal, fica sem)
  const marca = marcaPdf(cid, [entity?.razao, entity?.fantasia]); // 176: { marca } (SAL) ou { logo } (logo próprio)
  const pdf = buildPdf(blocks, { title: t.name, footer: `${code(nextNumber)} · gerado em ${brDate(today())} por ${u.name || ''} · modelo "${t.name}"`, ...marca });
  fs.mkdirSync(DIR(), { recursive: true });
  const name = `${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR(), name), encrypt(pdf, `ged:${name}`));
  const file = { file: name, file_name: `${t.name.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 60) || 'documento'}.pdf`, mime: 'application/pdf', size: pdf.length, sha256: sha(pdf) };
  const category = { declaracao: 'declaracao', notificacao: 'notificacao', termo: 'termo' }[t.category] || 'outro';
  const doc = createDocument(cid, actor, {
    title: txt(b.title, 160) || `${t.name} · ${brDate(today())}`, category, folder_id: b.folder_id || null,
    entity_id: entity?.id || null, counterparty: b.counterparty, confidentiality: b.confidentiality || 'interno',
    allowed_users: b.allowed_users, responsible_id: b.responsible_id, retention_category: b.retention_category,
    issued_at: today(), description: txt(b.description, 2000),
  }, null, { origin: 'modelo', template_id: t.id, file, note: `Gerado do modelo "${t.name}"` });
  audit(cid, who(u), 'ged.documento_gerado', 'ged_document', doc.id, { modelo: t.id, sha256: file.sha256 });
  return doc;
}

// ========================================================================== ACESSO (quem tem as permissões)
const GED_PERMS = ['ged.ver', 'ged.gerenciar', 'ged.confidencial'];
export function listAccess(cid, actor) {
  const u = human(actor);
  if (!isAdmin(u)) throw new PermissionError('Só o administrador define quem acessa os documentos da empresa');
  return db.prepare('SELECT id, name, role, permissions FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(cid).map((x) => {
    let p = []; try { p = JSON.parse(x.permissions || '[]'); } catch { p = []; }
    const all = x.role === 'admin';
    return { id: x.id, name: x.name, role: x.role, ver: all || p.includes('ged.ver'), gerenciar: all || p.includes('ged.gerenciar'), confidencial: all || p.includes('ged.confidencial'), sempre: all };
  });
}
export function setAccess(cid, actor, userId, b = {}) {
  const u = human(actor);
  if (!isAdmin(u)) throw new PermissionError('Só o administrador define quem acessa os documentos da empresa');
  const target = db.prepare('SELECT id, role, permissions FROM users WHERE id = ? AND company_id = ?').get(Number(userId), cid);
  if (!target) throw notFound('Pessoa não encontrada');
  if (target.role === 'admin') throw fail('ADMIN', 'O administrador já tem todos os acessos');
  let cur = []; try { cur = JSON.parse(target.permissions || '[]'); } catch { cur = []; }
  const want = new Set(cur.filter((p) => !GED_PERMS.includes(p)));
  const on = (k) => b[k] === true || b[k] === 1 || b[k] === '1' || b[k] === 'true';
  if (on('gerenciar')) { want.add('ged.ver'); want.add('ged.gerenciar'); }
  if (on('confidencial')) { want.add('ged.ver'); want.add('ged.confidencial'); }
  if (on('ver')) want.add('ged.ver');
  const next = [...want];
  db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify(next), target.id);
  audit(cid, who(u), 'ged.acesso_alterado', 'user', target.id, { ver: next.includes('ged.ver'), gerenciar: next.includes('ged.gerenciar'), confidencial: next.includes('ged.confidencial') });
  return listAccess(cid, actor);
}

// ========================================================================== META
export function meta(cid, actor) {
  const u = viewer(actor);
  return {
    categories: CATEGORIES, confidentiality: CONFIDENTIALITY, template_categories: TEMPLATE_CATEGORIES, template_fields: TEMPLATE_FIELDS,
    retention_categories: Object.fromEntries(Object.entries(RETENTION_CATEGORIES).map(([k, v]) => [k, v.label])),
    suggested_folders: SUGGESTED_FOLDERS, max_file_mb: MAX_FILE / 1024 / 1024,
    folders: listFolders(cid, actor),
    entities: db.prepare('SELECT id, razao, cnpj FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(cid),
    units: db.prepare('SELECT id, name FROM units WHERE company_id = ? AND active = 1 ORDER BY name').all(cid),
    users: db.prepare('SELECT id, name FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(cid),
    can_manage: can(actor, 'ged.gerenciar'), can_confidential: can(actor, 'ged.confidencial'), is_admin: isAdmin(u),
    can_retention: can(actor, 'ged.gerenciar') || can(actor, 'compliance.ver'),
  };
}
