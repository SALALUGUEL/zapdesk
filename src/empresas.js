import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from './db.js';
import { encrypt, decrypt, sniffMime } from './crm/documents.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { ValidationError, NotFoundError, isCnpj, isCpf, digits, isEmail, isoDate } from './core/validate.js';
import { PermissionError, requirePerm } from './core/permissions.js';
import { unitScope, isRestricted, userUnitIds } from './core/escopo.js';

// Escopo por unidade (M07, migração 059): regra única em src/core/escopo.js, reexportada aqui.
export { unitScope } from './core/escopo.js';

// ---------------------------------------------------------------------------
// Empresas do grupo (CNPJs) e unidades (Missão M07).
// Dentro de uma empresa do sistema (company_id = o grupo SAL), cadastra as pessoas
// jurídicas que emitem fatura e contrato (razão, CNPJ, regime tributário por período,
// quadro societário, documentos societários e licenças) e as unidades/filiais,
// com os usuários de cada unidade. É a base do faturamento por CNPJ, do fiscal e da
// contabilidade. Só pessoas com a permissão empresas.gerenciar alteram (o Lion nunca).
// Documentação: docs/EMPRESAS.md
// ---------------------------------------------------------------------------

migration('042_empresas_unidades', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS legal_entities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    razao TEXT NOT NULL, fantasia TEXT,
    cnpj TEXT NOT NULL,
    ie TEXT, im TEXT, cnae TEXT,
    endereco TEXT, cidade TEXT, uf TEXT, cep TEXT, telefone TEXT, email TEXT,
    is_default INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_legal_entities_cnpj ON legal_entities(company_id, cnpj);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_legal_entities_default ON legal_entities(company_id) WHERE is_default = 1;
  CREATE TABLE IF NOT EXISTS entity_tax_regimes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_id INTEGER NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
    regime TEXT NOT NULL,
    valid_from TEXT NOT NULL,
    note TEXT,
    ibs_cbs_note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_entity_regimes ON entity_tax_regimes(entity_id, valid_from);
  CREATE TABLE IF NOT EXISTS entity_partners (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_id INTEGER NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
    name TEXT NOT NULL, doc TEXT NOT NULL, role TEXT NOT NULL,
    share_pct REAL NOT NULL DEFAULT 0,
    since TEXT, until TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_entity_partners ON entity_partners(entity_id);
  CREATE TABLE IF NOT EXISTS entity_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_id INTEGER NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
    type TEXT NOT NULL, number TEXT,
    issued_at TEXT, expires_at TEXT, note TEXT,
    file TEXT, file_name TEXT, mime TEXT, size INTEGER,
    archived_at INTEGER, archived_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_entity_documents ON entity_documents(entity_id, expires_at);
  CREATE TABLE IF NOT EXISTS units (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER,
    name TEXT NOT NULL, code TEXT,
    cidade TEXT, uf TEXT, endereco TEXT, telefone TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_units_company ON units(company_id, active);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_units_code ON units(company_id, code) WHERE code IS NOT NULL;
  CREATE TABLE IF NOT EXISTS user_units (
    user_id INTEGER NOT NULL,
    unit_id INTEGER NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, unit_id)
  );
  CREATE INDEX IF NOT EXISTS idx_user_units_unit ON user_units(unit_id);`);

  // Empresa 1: cria a empresa padrão a partir dos dados do contrato (migração 010), se ainda não houver nenhuma.
  if (!d.prepare('SELECT 1 FROM companies WHERE id = 1').get()) return;
  if (d.prepare('SELECT 1 FROM legal_entities WHERE company_id = 1').get()) return;
  const s = (k) => d.prepare('SELECT value FROM company_settings WHERE company_id = 1 AND key = ?').get(k)?.value || '';
  const razao = s('contract_razao').trim();
  const cnpj = digits(s('contract_cnpj'));
  if (!razao || !isCnpj(cnpj)) return;
  const t = Math.floor(Date.now() / 1000);
  d.prepare(`INSERT INTO legal_entities (company_id, razao, cnpj, endereco, telefone, email, is_default, active, created_at, updated_at)
    VALUES (1, ?, ?, ?, ?, ?, 1, 1, ?, ?)`).run(razao, cnpj, s('contract_endereco') || null, s('contract_telefone') || null, s('contract_email') || null, t, t);
});

export const REGIMES = { mei: 'MEI', simples: 'Simples Nacional', presumido: 'Lucro Presumido', real: 'Lucro Real' };
export const PARTNER_ROLES = { socio: 'Sócio', administrador: 'Administrador', socio_administrador: 'Sócio-administrador', procurador: 'Procurador' };
export const DOC_TYPES = {
  contrato_social: 'Contrato social', alteracao_contratual: 'Alteração contratual', procuracao: 'Procuração', alvara: 'Alvará',
  certificado_digital: 'Certificado digital', inscricao_estadual: 'Inscrição estadual', inscricao_municipal: 'Inscrição municipal', outro: 'Outro',
};
export const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
export const EXPIRING_DAYS = 30;
const DIR = path.join(DATA_DIR, 'empresas');
const MAX_FILE = 10 * 1024 * 1024;
const FILE_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

const now = () => Math.floor(Date.now() / 1000);
const txt = (v, max) => String(v ?? '').trim().slice(0, max);
const opt = (v, max) => txt(v, max) || null;
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on';
/** Data de hoje em Cuiabá (UTC−4), AAAA-MM-DD. */
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => { const dt = new Date(`${iso}T12:00:00Z`); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); };

// ---------- permissões ----------
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários acessam as empresas do grupo.');
  return actor.user;
}
function manager(actor) {
  const u = human(actor);
  requirePerm(actor, 'empresas.gerenciar', 'Sem permissão: cadastrar empresas do grupo, sócios, documentos e unidades');
  return u;
}
const who = (u) => ({ type: 'user', id: u.id });

function dateField(v, code, label) {
  if (v === undefined || v === null || v === '') return null;
  const d = isoDate(v);
  if (!d) throw new ValidationError(code, `${label} inválida (use AAAA-MM-DD)`);
  return d;
}

// ---------- empresas (pessoas jurídicas) ----------
function cleanEntity(b, partial) {
  const out = {};
  if (!partial || b.razao !== undefined) {
    out.razao = txt(b.razao, 200);
    if (out.razao.length < 3) throw new ValidationError('RAZAO', 'Informe a razão social');
  }
  if (!partial || b.cnpj !== undefined) {
    out.cnpj = digits(b.cnpj);
    if (!isCnpj(out.cnpj)) throw new ValidationError('CNPJ', 'CNPJ inválido');
  }
  for (const [k, max] of [['fantasia', 200], ['ie', 30], ['im', 30], ['cnae', 20], ['endereco', 300], ['cidade', 100], ['telefone', 40]]) {
    if (b[k] !== undefined) out[k] = opt(b[k], max);
  }
  if (b.uf !== undefined) {
    out.uf = opt(b.uf, 2)?.toUpperCase() || null;
    if (out.uf && !UFS.includes(out.uf)) throw new ValidationError('UF', 'UF inválida');
  }
  if (b.cep !== undefined) {
    out.cep = digits(b.cep) || null;
    if (out.cep && out.cep.length !== 8) throw new ValidationError('CEP', 'CEP inválido (8 números)');
  }
  if (b.email !== undefined) {
    out.email = opt(b.email, 200);
    if (out.email && !isEmail(out.email)) throw new ValidationError('EMAIL', 'E-mail inválido');
  }
  return out;
}

/** Empresa do grupo pelo id; erro se não existir ou for de outra empresa do sistema. */
export function entityById(cid, id) {
  const e = db.prepare('SELECT * FROM legal_entities WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!e) throw new NotFoundError('NAO_ENCONTRADO', 'Empresa do grupo não encontrada');
  return e;
}
/** Empresas do grupo (ativas, a padrão primeiro). all=true inclui as inativas. */
export function listEntities(cid, { all = false } = {}) {
  return db.prepare(`SELECT * FROM legal_entities WHERE company_id = ? ${all ? '' : 'AND active = 1'} ORDER BY is_default DESC, active DESC, razao`).all(cid)
    .map((e) => ({ ...e, regime: regimeAt(e.id, today()) }));
}
/** A empresa padrão (quem emite quando não se escolhe outra). */
export function defaultEntity(cid) {
  return db.prepare('SELECT * FROM legal_entities WHERE company_id = ? AND is_default = 1').get(cid) || null;
}

function setDefault(cid, id) {
  db.prepare('UPDATE legal_entities SET is_default = 0 WHERE company_id = ? AND is_default = 1 AND id <> ?').run(cid, id);
  db.prepare('UPDATE legal_entities SET is_default = 1, active = 1 WHERE id = ?').run(id);
}

export function createEntity(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanEntity(b, false);
  if (db.prepare('SELECT 1 FROM legal_entities WHERE company_id = ? AND cnpj = ?').get(cid, v.cnpj)) throw new ValidationError('CNPJ_REPETIDO', 'Este CNPJ já está cadastrado');
  const t = now();
  const cols = Object.keys(v);
  const id = db.transaction(() => {
    const nid = Number(db.prepare(`INSERT INTO legal_entities (company_id, ${cols.join(', ')}, is_default, active, created_at, updated_at) VALUES (?, ${cols.map(() => '?').join(', ')}, 0, 1, ?, ?)`)
      .run(cid, ...cols.map((k) => v[k]), t, t).lastInsertRowid);
    if (truthy(b.is_default) || !defaultEntity(cid)) setDefault(cid, nid);
    return nid;
  })();
  audit(cid, who(u), 'empresa.criada', 'legal_entity', id, { cnpj: v.cnpj });
  return entityDetail(cid, actor, id);
}

export function updateEntity(cid, actor, id, b = {}) {
  const u = manager(actor);
  const e = entityById(cid, id);
  const v = cleanEntity(b, true);
  if (v.cnpj && v.cnpj !== e.cnpj && db.prepare('SELECT 1 FROM legal_entities WHERE company_id = ? AND cnpj = ? AND id <> ?').get(cid, v.cnpj, e.id)) throw new ValidationError('CNPJ_REPETIDO', 'Este CNPJ já está cadastrado');
  if (b.active !== undefined) {
    v.active = truthy(b.active) ? 1 : 0;
    if (!v.active && e.is_default && !truthy(b.is_default)) throw new ValidationError('PADRAO', 'A empresa padrão não pode ser desativada: escolha outra como padrão antes');
  }
  if (b.is_default !== undefined && !truthy(b.is_default) && e.is_default) throw new ValidationError('PADRAO', 'Sempre há uma empresa padrão: marque outra como padrão em vez de desmarcar esta');
  const changed = Object.keys(v).filter((k) => e[k] !== v[k]);
  db.transaction(() => {
    if (changed.length) db.prepare(`UPDATE legal_entities SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k]), now(), e.id);
    if (truthy(b.is_default) && !e.is_default) setDefault(cid, e.id);
  })();
  if (changed.length || (truthy(b.is_default) && !e.is_default)) {
    audit(cid, who(u), 'empresa.alterada', 'legal_entity', e.id, { campos: changed, padrao: truthy(b.is_default) && !e.is_default ? true : undefined });
  }
  return entityDetail(cid, actor, e.id);
}

export function entityDetail(cid, actor, id) {
  manager(actor);
  const e = entityById(cid, id);
  const day = today();
  const regimes = db.prepare('SELECT r.*, u.name AS created_by_name FROM entity_tax_regimes r LEFT JOIN users u ON u.id = r.created_by WHERE r.entity_id = ? ORDER BY r.valid_from DESC').all(e.id)
    .map((r) => ({ ...r, label: REGIMES[r.regime] || r.regime }));
  const partners = db.prepare('SELECT * FROM entity_partners WHERE entity_id = ? ORDER BY active DESC, share_pct DESC, name').all(e.id)
    .map((p) => ({ ...p, role_label: PARTNER_ROLES[p.role] || p.role }));
  const documents = db.prepare('SELECT id, entity_id, type, number, issued_at, expires_at, note, file_name, mime, size, created_at, updated_at, (file IS NOT NULL) AS has_file FROM entity_documents WHERE entity_id = ? AND archived_at IS NULL ORDER BY COALESCE(expires_at, \'9999-12-31\'), id').all(e.id)
    .map((x) => decorateDoc(x, day));
  return {
    ...e, regime: regimeAt(e.id, day), regime_label: REGIMES[regimeAt(e.id, day)] || null,
    regimes, partners, share_sum: shareSum(e.id), documents,
    units: db.prepare('SELECT id, name, code, active FROM units WHERE entity_id = ? AND company_id = ? ORDER BY name').all(e.id, cid),
  };
}

// ---------- regime tributário por período ----------
/** Regime tributário válido na data (o de início mais recente até a data), ou null. */
export function regimeAt(entityId, iso) {
  const d = isoDate(iso) || today();
  return db.prepare('SELECT regime FROM entity_tax_regimes WHERE entity_id = ? AND valid_from <= ? ORDER BY valid_from DESC LIMIT 1').get(Number(entityId), d)?.regime || null;
}

export function addRegime(cid, actor, entityId, b = {}) {
  const u = manager(actor);
  const e = entityById(cid, entityId);
  if (!REGIMES[b.regime]) throw new ValidationError('REGIME', 'Regime tributário inválido');
  const from = dateField(b.valid_from, 'VIGENCIA', 'Data de início');
  if (!from) throw new ValidationError('VIGENCIA', 'Informe a partir de quando vale o regime');
  if (db.prepare('SELECT 1 FROM entity_tax_regimes WHERE entity_id = ? AND valid_from = ?').get(e.id, from)) throw new ValidationError('VIGENCIA_REPETIDA', 'Já existe um regime começando nesta data');
  db.prepare('INSERT INTO entity_tax_regimes (entity_id, regime, valid_from, note, ibs_cbs_note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(e.id, b.regime, from, opt(b.note, 1000), opt(b.ibs_cbs_note, 2000), u.id, now());
  audit(cid, who(u), 'empresa.regime', 'legal_entity', e.id, { regime: b.regime, valid_from: from });
  return entityDetail(cid, actor, e.id);
}

export function removeRegime(cid, actor, entityId, regimeId) {
  const u = manager(actor);
  const e = entityById(cid, entityId);
  const r = db.prepare('SELECT * FROM entity_tax_regimes WHERE id = ? AND entity_id = ?').get(Number(regimeId), e.id);
  if (!r) throw new NotFoundError('NAO_ENCONTRADO', 'Regime não encontrado');
  db.prepare('DELETE FROM entity_tax_regimes WHERE id = ?').run(r.id);
  audit(cid, who(u), 'empresa.regime_removido', 'legal_entity', e.id, { regime: r.regime, valid_from: r.valid_from });
  return entityDetail(cid, actor, e.id);
}

// ---------- quadro societário ----------
const shareSum = (entityId, exceptId = 0) => Math.round((db.prepare('SELECT COALESCE(SUM(share_pct), 0) AS s FROM entity_partners WHERE entity_id = ? AND active = 1 AND id <> ?').get(entityId, exceptId).s) * 100) / 100;

function cleanPartner(b, partial) {
  const out = {};
  if (!partial || b.name !== undefined) {
    out.name = txt(b.name, 200);
    if (out.name.length < 3) throw new ValidationError('NOME', 'Informe o nome do sócio/representante');
  }
  if (!partial || b.doc !== undefined) {
    out.doc = digits(b.doc);
    if (!(isCpf(out.doc) || isCnpj(out.doc))) throw new ValidationError('DOCUMENTO', 'CPF ou CNPJ inválido');
  }
  if (!partial || b.role !== undefined) {
    out.role = b.role || 'socio';
    if (!PARTNER_ROLES[out.role]) throw new ValidationError('QUALIFICACAO', 'Qualificação inválida');
  }
  if (!partial || b.share_pct !== undefined) {
    const n = b.share_pct === '' || b.share_pct == null ? 0 : Number(String(b.share_pct).replace(',', '.'));
    if (!Number.isFinite(n) || n < 0 || n > 100) throw new ValidationError('PARTICIPACAO', 'Participação deve ficar entre 0 e 100%');
    out.share_pct = Math.round(n * 100) / 100;
  }
  if (b.since !== undefined) out.since = dateField(b.since, 'DATA', 'Data de entrada');
  if (b.until !== undefined) out.until = dateField(b.until, 'DATA', 'Data de saída');
  if (b.active !== undefined) out.active = truthy(b.active) ? 1 : 0;
  return out;
}

export function addPartner(cid, actor, entityId, b = {}) {
  const u = manager(actor);
  const e = entityById(cid, entityId);
  const v = cleanPartner(b, false);
  if (v.since && v.until && v.until < v.since) throw new ValidationError('DATA', 'A saída não pode ser antes da entrada');
  const active = v.active ?? 1;
  if (active && shareSum(e.id) + v.share_pct > 100.0001) throw new ValidationError('PARTICIPACAO_SOMA', `A soma das participações passaria de 100% (já há ${shareSum(e.id)}%)`);
  const t = now();
  db.prepare('INSERT INTO entity_partners (entity_id, name, doc, role, share_pct, since, until, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(e.id, v.name, v.doc, v.role, v.share_pct, v.since ?? null, v.until ?? null, active, t, t);
  audit(cid, who(u), 'empresa.socio_incluido', 'legal_entity', e.id, { qualificacao: v.role, participacao: v.share_pct });
  return entityDetail(cid, actor, e.id);
}

export function updatePartner(cid, actor, entityId, partnerId, b = {}) {
  const u = manager(actor);
  const e = entityById(cid, entityId);
  const p = db.prepare('SELECT * FROM entity_partners WHERE id = ? AND entity_id = ?').get(Number(partnerId), e.id);
  if (!p) throw new NotFoundError('NAO_ENCONTRADO', 'Sócio não encontrado');
  const v = cleanPartner(b, true);
  const m = { ...p, ...v };
  if (m.since && m.until && m.until < m.since) throw new ValidationError('DATA', 'A saída não pode ser antes da entrada');
  if (m.active && shareSum(e.id, p.id) + m.share_pct > 100.0001) throw new ValidationError('PARTICIPACAO_SOMA', `A soma das participações passaria de 100% (os demais somam ${shareSum(e.id, p.id)}%)`);
  const changed = Object.keys(v).filter((k) => p[k] !== v[k]);
  if (changed.length) {
    db.prepare(`UPDATE entity_partners SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k]), now(), p.id);
    audit(cid, who(u), 'empresa.socio_alterado', 'legal_entity', e.id, { socio: p.id, campos: changed });
  }
  return entityDetail(cid, actor, e.id);
}

// ---------- documentos societários e licenças ----------
function decorateDoc(x, day = today()) {
  const limit = addDays(day, EXPIRING_DAYS);
  const status = !x.expires_at ? 'sem_validade' : x.expires_at < day ? 'vencido' : x.expires_at <= limit ? 'vencendo' : 'ok';
  return { ...x, has_file: !!x.has_file, type_label: DOC_TYPES[x.type] || x.type, status };
}

function cleanDoc(b, partial) {
  const out = {};
  if (!partial || b.type !== undefined) {
    out.type = b.type || '';
    if (!DOC_TYPES[out.type]) throw new ValidationError('TIPO', 'Tipo de documento inválido');
  }
  if (b.number !== undefined) out.number = opt(b.number, 100);
  if (b.note !== undefined) out.note = opt(b.note, 1000);
  if (b.issued_at !== undefined) out.issued_at = dateField(b.issued_at, 'DATA', 'Data de emissão');
  if (b.expires_at !== undefined) out.expires_at = dateField(b.expires_at, 'VALIDADE', 'Data de validade');
  return out;
}

function storeFile(file) {
  if (!file?.buffer?.length) return null;
  if (file.buffer.length > MAX_FILE) throw new ValidationError('ARQUIVO_GRANDE', 'O arquivo passa de 10 MB');
  const mime = sniffMime(file.buffer);
  if (!FILE_MIMES.includes(mime)) throw new ValidationError('ARQUIVO_INVALIDO', 'Envie PDF ou imagem (JPG, PNG ou WEBP)');
  fs.mkdirSync(DIR, { recursive: true });
  const name = `${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `empresas:${name}`));
  return { file: name, file_name: txt(file.originalname, 120) || (mime === 'application/pdf' ? 'documento.pdf' : 'imagem'), mime, size: file.buffer.length };
}

function docRow(cid, docId) {
  const x = db.prepare('SELECT d.* FROM entity_documents d JOIN legal_entities e ON e.id = d.entity_id WHERE d.id = ? AND e.company_id = ?').get(Number(docId), cid);
  if (!x) throw new NotFoundError('NAO_ENCONTRADO', 'Documento não encontrado');
  return x;
}

export function addDocument(cid, actor, entityId, b = {}, file = null) {
  const u = manager(actor);
  const e = entityById(cid, entityId);
  const v = cleanDoc(b, false);
  if (v.issued_at && v.expires_at && v.expires_at < v.issued_at) throw new ValidationError('VALIDADE', 'A validade não pode ser antes da emissão');
  const f = storeFile(file);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO entity_documents (entity_id, type, number, issued_at, expires_at, note, file, file_name, mime, size, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(e.id, v.type, v.number ?? null, v.issued_at ?? null, v.expires_at ?? null, v.note ?? null, f?.file ?? null, f?.file_name ?? null, f?.mime ?? null, f?.size ?? null, u.id, t, t).lastInsertRowid);
  audit(cid, who(u), 'empresa.documento_incluido', 'entity_document', id, { tipo: v.type, validade: v.expires_at ?? null, arquivo: !!f });
  return entityDetail(cid, actor, e.id);
}

export function updateDocument(cid, actor, docId, b = {}, file = null) {
  const u = manager(actor);
  const x = docRow(cid, docId);
  const v = cleanDoc(b, true);
  const m = { ...x, ...v };
  if (m.issued_at && m.expires_at && m.expires_at < m.issued_at) throw new ValidationError('VALIDADE', 'A validade não pode ser antes da emissão');
  const f = storeFile(file);
  if (f) Object.assign(v, f);
  const changed = Object.keys(v).filter((k) => x[k] !== v[k]);
  if (changed.length) {
    db.prepare(`UPDATE entity_documents SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k]), now(), x.id);
    // o arquivo anterior fica guardado no disco (nada é apagado); a auditoria registra a troca
    audit(cid, who(u), 'empresa.documento_alterado', 'entity_document', x.id, { campos: changed.filter((k) => !['file', 'file_name', 'mime', 'size'].includes(k)), arquivo_novo: !!f });
  }
  return entityDetail(cid, actor, x.entity_id);
}

export function removeDocument(cid, actor, docId) {
  const u = manager(actor);
  const x = docRow(cid, docId);
  // Não apaga: arquiva (some das listas e dos alertas; linha e arquivo continuam guardados)
  db.prepare('UPDATE entity_documents SET archived_at = ?, archived_by = ?, updated_at = ? WHERE id = ?').run(now(), u.id, now(), x.id);
  audit(cid, who(u), 'empresa.documento_arquivado', 'entity_document', x.id, { tipo: x.type });
  return entityDetail(cid, actor, x.entity_id);
}

export function readDocumentFile(cid, actor, docId) {
  const u = manager(actor);
  const x = docRow(cid, docId);
  if (!x.file) throw new NotFoundError('NAO_ENCONTRADO', 'Este documento não tem arquivo');
  const full = path.join(DIR, path.basename(x.file));
  if (!fs.existsSync(full)) throw new NotFoundError('NAO_ENCONTRADO', 'Arquivo não encontrado');
  audit(cid, who(u), 'empresa.documento_baixado', 'entity_document', x.id, null);
  return { buffer: decrypt(fs.readFileSync(full), `empresas:${x.file}`), name: x.file_name, mime: x.mime };
}

/** Documentos das empresas ativas vencidos ou vencendo em até `days` dias (mais urgentes primeiro). */
export function documentsExpiring(cid, days = EXPIRING_DAYS) {
  const day = today();
  const limit = addDays(day, Math.max(0, Number(days) || 0));
  return db.prepare(`SELECT d.id, d.entity_id, d.type, d.number, d.issued_at, d.expires_at, d.note, d.file_name, (d.file IS NOT NULL) AS has_file,
      e.razao, e.fantasia, e.cnpj
    FROM entity_documents d JOIN legal_entities e ON e.id = d.entity_id
    WHERE e.company_id = ? AND e.active = 1 AND d.archived_at IS NULL AND d.expires_at IS NOT NULL AND d.expires_at <= ?
    ORDER BY d.expires_at, d.id`).all(cid, limit)
    .map((x) => ({ ...decorateDoc(x, day), status: x.expires_at < day ? 'vencido' : 'vencendo' }));
}
/** Resumo para o Painel do gestor. */
export function companySummary(cid) {
  const list = documentsExpiring(cid);
  return {
    empresas: db.prepare('SELECT COUNT(*) AS n FROM legal_entities WHERE company_id = ? AND active = 1').get(cid).n,
    unidades: db.prepare('SELECT COUNT(*) AS n FROM units WHERE company_id = ? AND active = 1').get(cid).n,
    documentos_vencendo: list.length,
    documentos_vencidos: list.filter((x) => x.status === 'vencido').length,
  };
}

// ---------- unidades / filiais ----------
function cleanUnit(cid, b, partial) {
  const out = {};
  if (!partial || b.name !== undefined) {
    out.name = txt(b.name, 120);
    if (out.name.length < 2) throw new ValidationError('NOME', 'Informe o nome da unidade');
  }
  if (b.code !== undefined) out.code = opt(b.code, 20)?.toUpperCase() || null;
  for (const [k, max] of [['cidade', 100], ['endereco', 300], ['telefone', 40]]) if (b[k] !== undefined) out[k] = opt(b[k], max);
  if (b.uf !== undefined) {
    out.uf = opt(b.uf, 2)?.toUpperCase() || null;
    if (out.uf && !UFS.includes(out.uf)) throw new ValidationError('UF', 'UF inválida');
  }
  if (b.entity_id !== undefined) {
    out.entity_id = b.entity_id ? entityById(cid, b.entity_id).id : null;
  }
  if (b.active !== undefined) out.active = truthy(b.active) ? 1 : 0;
  return out;
}
function unitRow(cid, id) {
  const un = db.prepare('SELECT * FROM units WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!un) throw new NotFoundError('NAO_ENCONTRADO', 'Unidade não encontrada');
  return un;
}
const codeTaken = (cid, code, exceptId = 0) => code && db.prepare('SELECT 1 FROM units WHERE company_id = ? AND code = ? AND id <> ?').get(cid, code, exceptId);

/** Unidades da empresa, com a empresa do grupo e os usuários de cada uma. */
export function listUnits(cid, { all = true } = {}) {
  const rows = db.prepare(`SELECT un.*, e.razao AS entity_razao, e.fantasia AS entity_fantasia FROM units un LEFT JOIN legal_entities e ON e.id = un.entity_id
    WHERE un.company_id = ? ${all ? '' : 'AND un.active = 1'} ORDER BY un.active DESC, un.name`).all(cid);
  const links = db.prepare('SELECT uu.unit_id, uu.user_id FROM user_units uu JOIN units un ON un.id = uu.unit_id JOIN users u ON u.id = uu.user_id WHERE un.company_id = ? AND u.company_id = ?').all(cid, cid);
  const cars = vehiclesPerUnit(cid);
  return rows.map((r) => ({ ...r, user_ids: links.filter((l) => l.unit_id === r.id).map((l) => l.user_id), vehicles: cars.get(r.id) || 0 }));
}
/** Quantos carros da Frota há em cada unidade (fleet_vehicles.unit_id, migração 059). */
function vehiclesPerUnit(cid) {
  const ok = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fleet_vehicles'").get()
    && db.prepare('PRAGMA table_info(fleet_vehicles)').all().some((c) => c.name === 'unit_id');
  if (!ok) return new Map();
  return new Map(db.prepare("SELECT unit_id, COUNT(*) AS n FROM fleet_vehicles WHERE company_id = ? AND unit_id IS NOT NULL AND status <> 'vendido' GROUP BY unit_id").all(cid).map((r) => [r.unit_id, r.n]));
}

/** Unidades (ativas) às quais o usuário pertence. */
export function unitsOf(userId) {
  return db.prepare(`SELECT un.id, un.name, un.code, un.entity_id, un.company_id FROM user_units uu JOIN units un ON un.id = uu.unit_id JOIN users u ON u.id = uu.user_id
    WHERE uu.user_id = ? AND un.active = 1 AND un.company_id = u.company_id ORDER BY un.name`).all(Number(userId));
}

export function createUnit(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanUnit(cid, b, false);
  if (codeTaken(cid, v.code)) throw new ValidationError('CODIGO_REPETIDO', 'Já existe uma unidade com este código');
  const t = now();
  const cols = Object.keys(v).filter((k) => k !== 'active');
  const id = Number(db.prepare(`INSERT INTO units (company_id, ${cols.join(', ')}, active, created_at, updated_at) VALUES (?, ${cols.map(() => '?').join(', ')}, 1, ?, ?)`)
    .run(cid, ...cols.map((k) => v[k]), t, t).lastInsertRowid);
  audit(cid, who(u), 'unidade.criada', 'unit', id, { nome: v.name });
  if (Array.isArray(b.user_ids)) setUnitUsers(cid, actor, id, b.user_ids);
  return listUnits(cid).find((x) => x.id === id);
}

export function updateUnit(cid, actor, id, b = {}) {
  const u = manager(actor);
  const un = unitRow(cid, id);
  const v = cleanUnit(cid, b, true);
  if (v.code !== undefined && codeTaken(cid, v.code, un.id)) throw new ValidationError('CODIGO_REPETIDO', 'Já existe uma unidade com este código');
  const changed = Object.keys(v).filter((k) => un[k] !== v[k]);
  if (changed.length) {
    db.prepare(`UPDATE units SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k]), now(), un.id);
    audit(cid, who(u), 'unidade.alterada', 'unit', un.id, { campos: changed });
  }
  if (Array.isArray(b.user_ids)) setUnitUsers(cid, actor, un.id, b.user_ids);
  return listUnits(cid).find((x) => x.id === un.id);
}

/** Define quem é da unidade (substitui a lista). Só usuários da mesma empresa do sistema. */
export function setUnitUsers(cid, actor, unitId, userIds = []) {
  const u = manager(actor);
  const un = unitRow(cid, unitId);
  const ids = [...new Set((Array.isArray(userIds) ? userIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  for (const id of ids) {
    if (!db.prepare('SELECT 1 FROM users WHERE id = ? AND company_id = ?').get(id, cid)) throw new ValidationError('USUARIO', 'Usuário não encontrado');
  }
  db.transaction(() => {
    db.prepare('DELETE FROM user_units WHERE unit_id = ?').run(un.id);
    const ins = db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)');
    for (const id of ids) ins.run(id, un.id);
  })();
  audit(cid, who(u), 'unidade.usuarios', 'unit', un.id, { usuarios: ids });
  return listUnits(cid).find((x) => x.id === un.id);
}

// ---------- escopo por unidade: funcionário restrito às suas unidades (M07, migração 059) ----------
/**
 * Marca (ou desmarca) o funcionário como "restrito às suas unidades": passa a ver só os carros das unidades
 * a que pertence e os registros deles (OS, sinistros, combustível, pedágios, logística, multas, vistorias).
 * Administrador nunca é restrito.
 */
export function setUserRestricted(cid, actor, userId, restricted) {
  const u = manager(actor);
  const target = db.prepare('SELECT id, name, role, is_superadmin FROM users WHERE id = ? AND company_id = ?').get(Number(userId), cid);
  if (!target) throw new NotFoundError('USUARIO', 'Usuário não encontrado'); // 122: usuário da rota (outra empresa ou inexistente) = 404
  const on = truthy(restricted);
  if (on && (target.role === 'admin' || target.is_superadmin)) throw new ValidationError('ADMINISTRADOR', 'Administrador vê todas as unidades: não pode ser restrito');
  const before = isRestricted(target.id, cid);
  if (before !== on) {
    db.prepare(`INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET company_id = excluded.company_id, restricted = excluded.restricted, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(target.id, cid, on ? 1 : 0, u.id, now());
    audit(cid, who(u), on ? 'unidade.usuario_restrito' : 'unidade.usuario_liberado', 'user', target.id, { restrito: on, unidades: userUnitIds(target.id, cid) });
  }
  return { user_id: target.id, restricted: on, units: unitsOf(target.id).filter((x) => x.company_id === cid) };
}

/** Usuários da empresa com a marca de restrito (para a tela de unidades). */
export function usersWithScope(cid) {
  return db.prepare('SELECT id, name, username, role, active FROM users WHERE company_id = ? ORDER BY active DESC, name').all(cid)
    .map((x) => ({ ...x, restricted: isRestricted(x.id, cid) }));
}

/** Escopo do funcionário logado: unidades dele e se está restrito a elas (qualquer funcionário logado). */
export function scopeInfo(cid, actor) {
  const u = human(actor);
  const units = unitsOf(u.id).filter((x) => x.company_id === cid).map((x) => ({ id: x.id, name: x.name, code: x.code }));
  const scope = unitScope(u, cid);
  return {
    restricted: !!scope, all: !scope, units, unit_ids: units.map((x) => x.id),
    // unidades que ele pode escolher para um carro: as dele (restrito) ou todas as ativas
    selectable: scope ? units : listUnits(cid, { all: false }).map((x) => ({ id: x.id, name: x.name, code: x.code })),
    rule: 'Restrito vê só os carros das suas unidades e os registros deles; carro sem unidade não aparece para ele.',
  };
}

/** Dados para escolher CNPJ/unidade em outras telas (qualquer funcionário logado). */
export function meta(cid, actor) {
  const u = human(actor);
  let canManage = false;
  try { manager(actor); canManage = true; } catch { canManage = false; }
  return {
    regimes: REGIMES, partner_roles: PARTNER_ROLES, doc_types: DOC_TYPES, ufs: UFS, expiring_days: EXPIRING_DAYS,
    entities: listEntities(cid).map((e) => ({ id: e.id, razao: e.razao, fantasia: e.fantasia, cnpj: e.cnpj, is_default: e.is_default, regime: e.regime })),
    units: listUnits(cid, { all: false }).map((x) => ({ id: x.id, name: x.name, code: x.code, entity_id: x.entity_id })),
    my_units: unitsOf(u.id).map((x) => x.id),
    can_manage: canManage,
  };
}

export function empresasRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Empresas:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 1 } });
  const users = (c) => usersWithScope(c);

  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/escopo', auth, wrap((req) => scopeInfo(cid(req), actor(req))));
  r.put('/usuarios/:userId/restrito', auth, wrap((req) => setUserRestricted(cid(req), actor(req), req.params.userId, req.body?.restricted)));
  r.get('/', auth, wrap((req) => { manager(actor(req)); return { list: listEntities(cid(req), { all: true }) }; }));
  r.post('/', auth, wrap((req) => createEntity(cid(req), actor(req), req.body || {})));
  // rotas fixas antes de /:id
  r.get('/documentos/vencendo', auth, wrap((req) => { manager(actor(req)); return { list: documentsExpiring(cid(req), req.query.dias ? Number(req.query.dias) : EXPIRING_DAYS) }; }));
  r.put('/documentos/:docId', auth, upload.single('file'), wrap((req) => updateDocument(cid(req), actor(req), req.params.docId, req.body || {}, req.file)));
  r.delete('/documentos/:docId', auth, wrap((req) => removeDocument(cid(req), actor(req), req.params.docId)));
  r.get('/documentos/:docId/arquivo', auth, (req, res) => {
    try {
      const f = readDocumentFile(cid(req), actor(req), req.params.docId);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.view === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 404).json({ error: err.message, code: err.code || null }); }
  });
  r.get('/unidades', auth, wrap((req) => { manager(actor(req)); return { list: listUnits(cid(req)), users: users(cid(req)) }; }));
  r.post('/unidades', auth, wrap((req) => createUnit(cid(req), actor(req), req.body || {})));
  r.put('/unidades/:unitId', auth, wrap((req) => updateUnit(cid(req), actor(req), req.params.unitId, req.body || {})));
  r.put('/unidades/:unitId/usuarios', auth, wrap((req) => setUnitUsers(cid(req), actor(req), req.params.unitId, req.body?.user_ids)));
  r.get('/:id', auth, wrap((req) => entityDetail(cid(req), actor(req), req.params.id)));
  r.put('/:id', auth, wrap((req) => updateEntity(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/:id/regimes', auth, wrap((req) => addRegime(cid(req), actor(req), req.params.id, req.body || {})));
  r.delete('/:id/regimes/:regimeId', auth, wrap((req) => removeRegime(cid(req), actor(req), req.params.id, req.params.regimeId)));
  r.post('/:id/socios', auth, wrap((req) => addPartner(cid(req), actor(req), req.params.id, req.body || {})));
  r.put('/:id/socios/:partnerId', auth, wrap((req) => updatePartner(cid(req), actor(req), req.params.id, req.params.partnerId, req.body || {})));
  r.post('/:id/documentos', auth, upload.single('file'), wrap((req) => addDocument(cid(req), actor(req), req.params.id, req.body || {}, req.file)));
  return r;
}
