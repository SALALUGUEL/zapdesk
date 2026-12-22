// ---------------------------------------------------------------------------
// Frente 176 — SISTEMA (Manual 20 do LOCAVIA, "Sistema e Cadastros"): o que ainda faltava do P-174e.
//
//  1. REGRAS DE SENHA configuráveis pelo administrador (além do tamanho mínimo, bloqueio e inatividade da 093):
//     composição (letra, maiúscula, minúscula, número, caractere especial), EXPIRAÇÃO em dias (com aviso alguns dias antes) e
//     HISTÓRICO (não repetir as últimas N senhas). PADRÃO (decisão delegada pelo dono em 22/12/2026,
//     docs/DECISOES-2026-12-21.md § 7): mínimo de 8 caracteres (o da 093), com LETRAS E NÚMEROS, SEM expiração periódica,
//     não repetir as 5 ÚLTIMAS. Vale só na PRÓXIMA troca/definição de senha: ninguém é forçado a trocar agora e as
//     senhas atuais continuam entrando. Tudo configurável pelo administrador.
//      - Composição e histórico valem só quando a senha é CRIADA ou TROCADA (gancho em seguranca.validatePassword):
//        ninguém é trancado por uma senha antiga.
//      - Histórico: nunca se guarda senha em claro; guarda-se o MESMO hash (bcrypt) que já estava em users.password_hash,
//        no momento em que ele é substituído (gatilho no banco, só com o histórico ligado na empresa; no máximo 12 por
//        pessoa). "Não repetir as últimas N" = a senha atual + as N−1 anteriores.
//      - Expiração: o prazo conta da última troca (users.password_changed_at, preenchido pelo gatilho) ou do dia em que o
//        administrador LIGOU a expiração, o que for mais recente — ligar a regra não expira ninguém na hora. Senha
//        expirada: a pessoa entra, mas o servidor só aceita trocar a própria senha (e ver a conta/sair) até trocar.
//  2. REGIONAIS: áreas de atendimento que agrupam cidades (cidade + UF) e unidades da empresa. Uma cidade e uma unidade
//     ficam em no máximo uma regional ativa. Só cadastro e consulta (não muda escopo, preço nem relatório).
//  3. ITENS POR PÁGINA: preferência de cada pessoa (10, 25, 50 ou 100; vazio = o padrão de cada lista, como antes),
//     usada nas listas que já paginam (Auditoria e E-mail).
//  4. LOGO POR EMPRESA/CNPJ nos documentos: empresas que NÃO são a marca SAL (licenciadas e, no grupo, CNPJ de outra
//     marca — Pantanal) podem ter logo próprio (PNG ou JPG), usado onde o documento da SAL leva o logo oficial. A marca
//     SAL oficial NÃO pode ser alterada nem substituída (docs/MARCA-SAL.md): para emissor SAL o envio é recusado.
//
// Permissões: regras de senha = administrador (como a política da 093); regionais e logo = "empresas.gerenciar";
// preferência = a própria pessoa. Só pessoas (o Lion nunca). Tudo auditado. Isolado por empresa.
// Documentação: docs/SEGURANCA.md › "Regras de senha (176)", docs/EMPRESAS.md › "Regionais" e "Logo por empresa".
// ---------------------------------------------------------------------------
import express from 'express';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { db } from './db.js';
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from './core/tenancy.js';
import { requirePerm, PermissionError } from './core/permissions.js';
import { ehMarcaSal, setLogoProprio } from './core/marca.js';
import { passwordRules } from './seguranca.js';
import './empresas.js'; // legal_entities e units (042) antes das regionais e do logo

const HIST_MAX = 12;
export const ITENS_OPCOES = [10, 25, 50, 100];
export const LOGO_MAX_BYTES = 300 * 1024;
export const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

migration('176_a_regras_senha', (d) => {
  if (!hasColumn('users', 'password_changed_at')) d.exec('ALTER TABLE users ADD COLUMN password_changed_at INTEGER');
  d.exec(`
  CREATE TABLE IF NOT EXISTS password_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    company_id INTEGER,
    password_hash TEXT NOT NULL,          -- o mesmo hash bcrypt que estava em users.password_hash (nunca a senha)
    replaced_at INTEGER NOT NULL          -- quando deixou de ser a senha atual
  );
  CREATE INDEX IF NOT EXISTS idx_password_history_user ON password_history(user_id, id);
  -- Toda troca de senha (qualquer rota) marca a data; o hash antigo só é guardado com o histórico ligado (padrão: 5).
  CREATE TRIGGER IF NOT EXISTS trg176_senha_trocada AFTER UPDATE OF password_hash ON users
  WHEN OLD.password_hash IS NOT NEW.password_hash
  BEGIN
    UPDATE users SET password_changed_at = CAST(strftime('%s', 'now') AS INTEGER) WHERE id = NEW.id;
    INSERT INTO password_history (user_id, company_id, password_hash, replaced_at)
      SELECT OLD.id, OLD.company_id, OLD.password_hash, CAST(strftime('%s', 'now') AS INTEGER)
      WHERE COALESCE((SELECT CAST(value AS INTEGER) FROM company_settings WHERE company_id = COALESCE(OLD.company_id, 1) AND key = 'seg176_senha_historico'), 5) > 0;
    DELETE FROM password_history WHERE user_id = OLD.id AND id NOT IN (SELECT id FROM password_history WHERE user_id = OLD.id ORDER BY id DESC LIMIT ${HIST_MAX});
  END;`);
});

migration('176_b_regionais', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS regionais (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    nome TEXT NOT NULL, descricao TEXT,
    ativo INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_regionais_company ON regionais(company_id, ativo);
  CREATE TABLE IF NOT EXISTS regional_cidades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    regional_id INTEGER NOT NULL REFERENCES regionais(id) ON DELETE CASCADE,
    cidade TEXT NOT NULL, uf TEXT NOT NULL,
    cidade_norm TEXT NOT NULL             -- minúsculas e sem acento, para não repetir a cidade
  );
  CREATE INDEX IF NOT EXISTS idx_regional_cidades ON regional_cidades(company_id, regional_id);
  CREATE TABLE IF NOT EXISTS regional_unidades (
    company_id INTEGER NOT NULL,
    regional_id INTEGER NOT NULL REFERENCES regionais(id) ON DELETE CASCADE,
    unit_id INTEGER NOT NULL,
    PRIMARY KEY (regional_id, unit_id)
  );
  CREATE INDEX IF NOT EXISTS idx_regional_unidades_unit ON regional_unidades(company_id, unit_id);`);
});

migration('176_c_logo_empresa', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS company_logos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER,                    -- legal_entities.id; NULL = a empresa inteira (licenciado)
    mime TEXT NOT NULL,                   -- image/png | image/jpeg
    data BLOB NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL,
    width INTEGER NOT NULL, height INTEGER NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    uploaded_by INTEGER, created_at INTEGER NOT NULL,
    removed_by INTEGER, removed_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_company_logos ON company_logos(company_id, active, entity_id);`);
});

migration('176_d_preferencias_usuario', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS user_prefs (
    user_id INTEGER NOT NULL,
    key TEXT NOT NULL,
    value TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, key)
  );`);
});

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const who = (u) => ({ type: 'user', id: u.id });
const isAdmin = (actor) => actor?.type === 'user' && (actor.user?.role === 'admin' || !!actor.user?.is_superadmin);

function pessoa(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários. O Lion e as rotinas não.');
  return actor.user;
}
function administrador(actor) {
  const u = pessoa(actor);
  if (!isAdmin(actor)) throw new PermissionError('Apenas administradores');
  return u;
}
function gestorEmpresas(actor) {
  const u = pessoa(actor);
  requirePerm(actor, 'empresas.gerenciar', 'Sem permissão: precisa de "Cadastrar empresas do grupo, CNPJs, sócios, documentos societários e unidades"');
  return u;
}

// =========================================================================== 1. REGRAS DE SENHA
const K = { letra: 'seg176_senha_letra', maiuscula: 'seg176_senha_maiuscula', minuscula: 'seg176_senha_minuscula', numero: 'seg176_senha_numero', especial: 'seg176_senha_especial',
  expira_dias: 'seg176_senha_expira_dias', aviso_dias: 'seg176_senha_aviso_dias', historico: 'seg176_senha_historico', expira_desde: 'seg176_senha_expira_desde' };
/** Padrão decidido em 22/12/2026 (docs/DECISOES-2026-12-21.md § 7): letras e números, sem expiração, não repetir as 5 últimas. */
export const REGRAS_PADRAO = Object.freeze({ letra: true, maiuscula: false, minuscula: false, numero: true, especial: false, expira_dias: 0, aviso_dias: 7, historico: 5 });
const intSet = (cid, key, def, min, max) => {
  const raw = companySetting(cid, key, null);
  const n = Number(raw);
  return raw != null && raw !== '' && Number.isInteger(n) && n >= min && n <= max ? n : def;
};
const boolSet = (cid, k) => companySetting(cid, K[k], REGRAS_PADRAO[k] ? '1' : '0') === '1';

/** Regras de senha da empresa (o que a 176 acrescenta). */
export function regrasSenha(cid) {
  return {
    letra: boolSet(cid, 'letra'), maiuscula: boolSet(cid, 'maiuscula'), minuscula: boolSet(cid, 'minuscula'), numero: boolSet(cid, 'numero'), especial: boolSet(cid, 'especial'),
    expira_dias: intSet(cid, K.expira_dias, REGRAS_PADRAO.expira_dias, 0, 730), aviso_dias: intSet(cid, K.aviso_dias, REGRAS_PADRAO.aviso_dias, 0, 30),
    historico: intSet(cid, K.historico, REGRAS_PADRAO.historico, 0, HIST_MAX),
  };
}
/** Texto das exigências de composição (para a tela de troca de senha). */
export function exigenciasTexto(r) {
  const p = [];
  if (r.letra && !r.maiuscula && !r.minuscula) p.push('uma letra');
  if (r.maiuscula) p.push('uma letra maiúscula');
  if (r.minuscula) p.push('uma letra minúscula');
  if (r.numero) p.push('um número');
  if (r.especial) p.push('um caractere especial (ex.: ! @ # $ %)');
  return p;
}

let expiraCache = { at: 0, algum: false };
const algumaEmpresaExpira = () => {
  if (Date.now() - expiraCache.at > 15000) {
    let algum = false;
    try { algum = !!db.prepare('SELECT 1 FROM company_settings WHERE key = ? AND CAST(value AS INTEGER) > 0 LIMIT 1').get(K.expira_dias); } catch { algum = false; }
    expiraCache = { at: Date.now(), algum };
  }
  return expiraCache.algum;
};

export function salvarRegrasSenha(cid, actor, b = {}) {
  const u = administrador(actor);
  const antes = regrasSenha(cid);
  const num = (v, min, max, label) => {
    const n = Number(v);
    if (v === '' || v === null || !Number.isInteger(n) || n < min || n > max) throw fail('VALOR_INVALIDO', `${label}: de ${min} a ${max}`);
    return n;
  };
  db.transaction(() => {
    for (const k of ['letra', 'maiuscula', 'minuscula', 'numero', 'especial']) if (b[k] !== undefined) setCompanySetting(cid, K[k], b[k] === true || b[k] === 1 || b[k] === '1' ? '1' : '0');
    if (b.expira_dias !== undefined) {
      const n = num(b.expira_dias, 0, 730, 'Expiração da senha em dias (0 = não expira)');
      setCompanySetting(cid, K.expira_dias, n);
      // ligar (ou religar) a expiração começa a contar AGORA: ninguém é expirado na hora
      if (n > 0 && antes.expira_dias === 0) setCompanySetting(cid, K.expira_desde, now());
    }
    if (b.aviso_dias !== undefined) setCompanySetting(cid, K.aviso_dias, num(b.aviso_dias, 0, 30, 'Avisar quantos dias antes de expirar'));
    if (b.historico !== undefined) setCompanySetting(cid, K.historico, num(b.historico, 0, HIST_MAX, 'Não repetir as últimas senhas (0 = desligado)'));
    audit(cid, who(u), 'seguranca.regras_senha', 'company', cid, { antes, depois: regrasSenha(cid) });
  })();
  expiraCache.at = 0;
  return regrasSenha(cid);
}

/** Gancho de seguranca.validatePassword (senha NOVA: criar/trocar). Lança erro 400 com a explicação. */
function regraDaSenhaNova(p, { username = '', companyId = 1 } = {}) {
  const r = regrasSenha(companyId);
  const falta = [];
  if (r.letra && !/\p{L}/u.test(p)) falta.push('uma letra');
  if (r.maiuscula && !/\p{Lu}/u.test(p)) falta.push('uma letra maiúscula');
  if (r.minuscula && !/\p{Ll}/u.test(p)) falta.push('uma letra minúscula');
  if (r.numero && !/\d/.test(p)) falta.push('um número');
  if (r.especial && !/[^\p{L}\p{N}\s]/u.test(p)) falta.push('um caractere especial (ex.: ! @ # $ %)');
  if (falta.length) throw Object.assign(fail('SENHA_COMPOSICAO', `A senha precisa ter ${falta.join(', ').replace(/, ([^,]*)$/, ' e $1')}`), { falta });
  if (r.historico > 0 && username) {
    const u = db.prepare('SELECT id, password_hash FROM users WHERE username = ?').get(String(username).trim().toLowerCase());
    if (u) {
      const hashes = [u.password_hash, ...db.prepare('SELECT password_hash FROM password_history WHERE user_id = ? ORDER BY id DESC LIMIT ?').pluck().all(u.id, Math.max(r.historico - 1, 0))];
      for (const h of hashes) {
        let igual = false;
        try { igual = !!h && bcrypt.compareSync(p, h); } catch { igual = false; }
        if (igual) throw fail('SENHA_REPETIDA', r.historico === 1 ? 'A nova senha não pode ser igual à atual' : `Essa senha já foi usada. Escolha uma diferente das últimas ${r.historico}`);
      }
    }
  }
  return true;
}
passwordRules.push(regraDaSenhaNova);

/** Situação da senha de uma pessoa (expiração). A empresa é a da CONTA (não a empresa ativa da sessão). */
export function situacaoSenha(userId) {
  const u = db.prepare('SELECT id, company_id, password_changed_at FROM users WHERE id = ?').get(Number(userId));
  const cid = Number(u?.company_id) || 1;
  const r = regrasSenha(cid);
  const base = { expira_dias: r.expira_dias, expira_em: null, dias_restantes: null, expirada: false, avisar: false, trocada_em: u?.password_changed_at ?? null };
  if (!u || !r.expira_dias) return base;
  const desde = Math.max(Number(u.password_changed_at) || 0, Number(companySetting(cid, K.expira_desde, 0)) || 0);
  if (!desde) return base; // sem marco (ajuste gravado por fora): não expira ninguém às cegas
  const expiraEm = desde + r.expira_dias * 86400;
  const restam = Math.ceil((expiraEm - now()) / 86400);
  return { ...base, expira_em: expiraEm, dias_restantes: Math.max(restam, 0), expirada: now() >= expiraEm, avisar: now() < expiraEm && r.aviso_dias > 0 && restam <= r.aviso_dias };
}

const LIVRE = /^\/api\/(me|logout|accounts|sistema-176\/minha-senha|seguranca\/minhas-sessoes|empresa-ativa)(\/|\?|$)/;
export const MSG_SENHA_EXPIRADA = 'A sua senha expirou. Troque a senha para continuar usando a plataforma.';
/**
 * Portão do servidor (uma linha em auth): com a senha EXPIRADA, só passam trocar a própria senha, ver a conta e sair.
 * Empresa sem expiração ligada (o padrão): devolve false sem tocar no usuário. Nunca lança erro.
 */
export function senhaExpiradaBloqueia(user, method, url) {
  try {
    if (!user?.id || !algumaEmpresaExpira()) return false;
    const caminho = String(url || '');
    if (LIVRE.test(caminho)) return false;
    if (String(method).toUpperCase() === 'PATCH' && new RegExp(`^/api/users/${Number(user.id)}(\\?|$)`).test(caminho)) return false;
    return situacaoSenha(user.id).expirada;
  } catch { return false; }
}

// =========================================================================== 2. REGIONAIS
function regionalRow(cid, id) {
  const r = db.prepare('SELECT * FROM regionais WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw fail('NAO_ENCONTRADO', 'Regional não encontrada', 404);
  return r;
}
function regionalView(cid, r) {
  return {
    id: r.id, nome: r.nome, descricao: r.descricao, ativo: !!r.ativo, created_at: r.created_at, updated_at: r.updated_at,
    cidades: db.prepare('SELECT id, cidade, uf FROM regional_cidades WHERE company_id = ? AND regional_id = ? ORDER BY uf, cidade').all(cid, r.id),
    unidades: db.prepare(`SELECT u.id, u.name, u.code, u.cidade, u.uf, u.active FROM regional_unidades ru JOIN units u ON u.id = ru.unit_id AND u.company_id = ru.company_id
      WHERE ru.company_id = ? AND ru.regional_id = ? ORDER BY u.name`).all(cid, r.id),
  };
}
export function listarRegionais(cid, actor) {
  gestorEmpresas(actor);
  const list = db.prepare('SELECT * FROM regionais WHERE company_id = ? ORDER BY ativo DESC, nome').all(cid).map((r) => regionalView(cid, r));
  const unidades = db.prepare('SELECT id, name, code, cidade, uf, active FROM units WHERE company_id = ? ORDER BY name').all(cid);
  const ligadas = new Set(db.prepare(`SELECT ru.unit_id FROM regional_unidades ru JOIN regionais r ON r.id = ru.regional_id WHERE ru.company_id = ? AND r.ativo = 1`).pluck().all(cid));
  return { list, unidades, unidades_sem_regional: unidades.filter((u) => u.active && !ligadas.has(u.id)), ufs: UFS };
}
function normalizarCidades(lista) {
  if (lista === undefined) return undefined;
  if (!Array.isArray(lista)) throw fail('CIDADES', 'Envie as cidades como lista de { cidade, uf }');
  if (lista.length > 300) throw fail('CIDADES', 'No máximo 300 cidades por regional');
  const out = []; const vistos = new Set();
  for (const c of lista) {
    const cidade = txt(c?.cidade, 80); const uf = txt(c?.uf, 2).toUpperCase();
    if (cidade.length < 2) throw fail('CIDADE', 'Informe o nome da cidade');
    if (!UFS.includes(uf)) throw fail('UF', `UF inválida para "${cidade}": use a sigla do estado (ex.: MT)`);
    const k = `${semAcento(cidade)}|${uf}`;
    if (vistos.has(k)) continue;
    vistos.add(k); out.push({ cidade, uf, norm: semAcento(cidade) });
  }
  return out;
}
function normalizarUnidades(cid, ids) {
  if (ids === undefined) return undefined;
  if (!Array.isArray(ids)) throw fail('UNIDADES', 'Envie as unidades como lista de ids');
  const out = [...new Set(ids.map(Number))];
  for (const id of out) {
    if (!Number.isInteger(id) || !db.prepare('SELECT 1 FROM units WHERE id = ? AND company_id = ?').get(id, cid)) throw fail('UNIDADE', 'Unidade não encontrada nesta empresa', 404);
  }
  return out;
}
/** Uma cidade/unidade fica em no máximo UMA regional ativa. */
function conferirConflitos(cid, regionalId, cidades, unidades) {
  for (const c of cidades || []) {
    const outro = db.prepare(`SELECT r.nome FROM regional_cidades rc JOIN regionais r ON r.id = rc.regional_id
      WHERE rc.company_id = ? AND rc.cidade_norm = ? AND rc.uf = ? AND r.ativo = 1 AND r.id != ?`).get(cid, c.norm, c.uf, regionalId || 0);
    if (outro) throw fail('CIDADE_EM_OUTRA_REGIONAL', `${c.cidade}/${c.uf} já está na regional "${outro.nome}"`, 409);
  }
  for (const id of unidades || []) {
    const outro = db.prepare(`SELECT r.nome FROM regional_unidades ru JOIN regionais r ON r.id = ru.regional_id
      WHERE ru.company_id = ? AND ru.unit_id = ? AND r.ativo = 1 AND r.id != ?`).get(cid, id, regionalId || 0);
    if (outro) throw fail('UNIDADE_EM_OUTRA_REGIONAL', `Esta unidade já está na regional "${outro.nome}"`, 409);
  }
}
function gravarVinculos(cid, rid, cidades, unidades) {
  if (cidades) {
    db.prepare('DELETE FROM regional_cidades WHERE company_id = ? AND regional_id = ?').run(cid, rid);
    const ins = db.prepare('INSERT INTO regional_cidades (company_id, regional_id, cidade, uf, cidade_norm) VALUES (?, ?, ?, ?, ?)');
    for (const c of cidades) ins.run(cid, rid, c.cidade, c.uf, c.norm);
  }
  if (unidades) {
    db.prepare('DELETE FROM regional_unidades WHERE company_id = ? AND regional_id = ?').run(cid, rid);
    const ins = db.prepare('INSERT INTO regional_unidades (company_id, regional_id, unit_id) VALUES (?, ?, ?)');
    for (const id of unidades) ins.run(cid, rid, id);
  }
}
function nomeLivre(cid, nome, exceto = 0) {
  const igual = db.prepare('SELECT id, nome FROM regionais WHERE company_id = ? AND id != ?').all(cid, exceto).find((r) => semAcento(r.nome) === semAcento(nome));
  if (igual) throw fail('NOME_REPETIDO', `Já existe uma regional chamada "${igual.nome}"`, 409);
}
export function criarRegional(cid, actor, b = {}) {
  const u = gestorEmpresas(actor);
  const nome = txt(b.nome, 80);
  if (nome.length < 2) throw fail('NOME', 'Informe o nome da regional');
  nomeLivre(cid, nome);
  const cidades = normalizarCidades(b.cidades) || [];
  const unidades = normalizarUnidades(cid, b.unidade_ids) || [];
  conferirConflitos(cid, 0, cidades, unidades);
  const id = db.transaction(() => {
    const t = now();
    const rid = Number(db.prepare('INSERT INTO regionais (company_id, nome, descricao, ativo, created_by, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)')
      .run(cid, nome, txt(b.descricao, 300) || null, u.id, t, t).lastInsertRowid);
    gravarVinculos(cid, rid, cidades, unidades);
    audit(cid, who(u), 'regional.criada', 'regional', rid, { nome, cidades: cidades.length, unidades: unidades.length });
    return rid;
  })();
  return regionalView(cid, regionalRow(cid, id));
}
export function alterarRegional(cid, actor, id, b = {}) {
  const u = gestorEmpresas(actor);
  const r = regionalRow(cid, id);
  const antes = regionalView(cid, r);
  const nome = b.nome !== undefined ? txt(b.nome, 80) : r.nome;
  if (nome.length < 2) throw fail('NOME', 'Informe o nome da regional');
  nomeLivre(cid, nome, r.id);
  const ativo = b.ativo !== undefined ? (b.ativo === true || b.ativo === 1 || b.ativo === '1' ? 1 : 0) : r.ativo;
  const cidades = normalizarCidades(b.cidades);
  const unidades = normalizarUnidades(cid, b.unidade_ids);
  if (ativo) {
    conferirConflitos(cid, r.id,
      cidades ?? antes.cidades.map((c) => ({ ...c, norm: semAcento(c.cidade) })),
      unidades ?? antes.unidades.map((x) => x.id));
  }
  db.transaction(() => {
    db.prepare('UPDATE regionais SET nome = ?, descricao = ?, ativo = ?, updated_at = ? WHERE id = ? AND company_id = ?')
      .run(nome, b.descricao !== undefined ? txt(b.descricao, 300) || null : r.descricao, ativo, now(), r.id, cid);
    gravarVinculos(cid, r.id, cidades, unidades);
    const depois = regionalView(cid, regionalRow(cid, r.id));
    audit(cid, who(u), 'regional.alterada', 'regional', r.id, {
      antes: { nome: antes.nome, ativo: antes.ativo, cidades: antes.cidades.map((c) => `${c.cidade}/${c.uf}`), unidades: antes.unidades.map((x) => x.id) },
      depois: { nome: depois.nome, ativo: depois.ativo, cidades: depois.cidades.map((c) => `${c.cidade}/${c.uf}`), unidades: depois.unidades.map((x) => x.id) },
    });
  })();
  return regionalView(cid, regionalRow(cid, r.id));
}
/** Regional ativa de uma unidade (ou null). Para os módulos que quiserem mostrar a regional. */
export function regionalDaUnidade(cid, unitId) {
  return db.prepare(`SELECT r.id, r.nome FROM regional_unidades ru JOIN regionais r ON r.id = ru.regional_id
    WHERE ru.company_id = ? AND ru.unit_id = ? AND r.ativo = 1`).get(cid, Number(unitId)) || null;
}
/** Regional ativa que atende uma cidade (ou null). */
export function regionalDaCidade(cid, cidade, uf) {
  return db.prepare(`SELECT r.id, r.nome FROM regional_cidades rc JOIN regionais r ON r.id = rc.regional_id
    WHERE rc.company_id = ? AND rc.cidade_norm = ? AND rc.uf = ? AND r.ativo = 1`).get(cid, semAcento(cidade), String(uf || '').toUpperCase()) || null;
}

// =========================================================================== 3. PREFERÊNCIAS (itens por página)
export function preferencias(userId) {
  const v = db.prepare("SELECT value FROM user_prefs WHERE user_id = ? AND key = 'itens_por_pagina'").pluck().get(Number(userId));
  const n = Number(v);
  return { itens_por_pagina: ITENS_OPCOES.includes(n) ? n : null, opcoes: ITENS_OPCOES };
}
export function salvarPreferencias(actor, b = {}) {
  const u = pessoa(actor);
  if (b.itens_por_pagina !== undefined) {
    const vazio = b.itens_por_pagina === null || b.itens_por_pagina === '';
    const n = Number(b.itens_por_pagina);
    if (!vazio && !ITENS_OPCOES.includes(n)) throw fail('VALOR_INVALIDO', `Itens por página: escolha ${ITENS_OPCOES.join(', ')} ou o padrão de cada lista`);
    if (vazio) db.prepare("DELETE FROM user_prefs WHERE user_id = ? AND key = 'itens_por_pagina'").run(u.id);
    else db.prepare("INSERT INTO user_prefs (user_id, key, value, updated_at) VALUES (?, 'itens_por_pagina', ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(u.id, String(n), now());
  }
  return preferencias(u.id);
}

// =========================================================================== 4. LOGO POR EMPRESA / CNPJ
/** Dimensões e formato pelo conteúdo (nunca pela extensão). PNG ou JPEG; devolve null para o resto (SVG, GIF, WEBP…). */
export function lerImagem(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && buf.subarray(12, 16).toString('latin1') === 'IHDR') {
    return { mime: 'image/png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bits: buf[24], cor: buf[25], entrelacado: buf[28] };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) return null;
      const m = buf[i + 1];
      if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if ((m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf)) {
        return { mime: 'image/jpeg', height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7), componentes: buf[i + 9], progressivo: m !== 0xc0 && m !== 0xc1 };
      }
      if (len < 2) return null;
      i += 2 + len;
    }
  }
  return null;
}
/** PNG (8 bits, sem entrelaçamento) → pixels para o PDF: { cores: 1|3, dados (RGB/cinza comprimido), alfa (comprimido) | null }. */
function pngParaPdf(buf, info) {
  if (info.bits !== 8 || info.entrelacado) throw fail('PNG_NAO_SUPORTADO', 'Este PNG não é aceito (16 bits ou entrelaçado). Salve como PNG comum de 8 bits ou como JPG.');
  const canais = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[info.cor];
  if (!canais) throw fail('PNG_NAO_SUPORTADO', 'Formato de PNG não aceito. Salve como PNG comum ou como JPG.');
  const idat = []; let paleta = null; let trns = null;
  for (let i = 8; i + 12 <= buf.length;) {
    const len = buf.readUInt32BE(i); const tipo = buf.subarray(i + 4, i + 8).toString('latin1');
    const corpo = buf.subarray(i + 8, i + 8 + len);
    if (tipo === 'IDAT') idat.push(corpo); else if (tipo === 'PLTE') paleta = corpo; else if (tipo === 'tRNS') trns = corpo; else if (tipo === 'IEND') break;
    i += 12 + len;
  }
  let bruto;
  try { bruto = zlib.inflateSync(Buffer.concat(idat)); } catch { throw fail('IMAGEM_INVALIDA', 'O arquivo PNG está corrompido'); }
  const { width: w, height: h } = info; const bpp = canais; const linha = w * bpp;
  if (bruto.length < (linha + 1) * h) throw fail('IMAGEM_INVALIDA', 'O arquivo PNG está corrompido');
  const px = Buffer.alloc(linha * h);
  for (let y = 0; y < h; y++) {
    const f = bruto[y * (linha + 1)]; const src = y * (linha + 1) + 1; const dst = y * linha;
    for (let x = 0; x < linha; x++) {
      const a = x >= bpp ? px[dst + x - bpp] : 0; const b = y ? px[dst - linha + x] : 0; const c = x >= bpp && y ? px[dst - linha + x - bpp] : 0;
      let v = bruto[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[dst + x] = v & 255;
    }
  }
  const n = w * h;
  let cores = info.cor === 0 || info.cor === 4 ? 1 : 3;
  const rgb = Buffer.alloc(n * cores); let alfa = null;
  if (info.cor === 3) {
    if (!paleta) throw fail('IMAGEM_INVALIDA', 'O arquivo PNG está corrompido');
    cores = 3; if (trns) alfa = Buffer.alloc(n, 255);
    for (let i = 0; i < n; i++) { const k = px[i]; rgb[i * 3] = paleta[k * 3] ?? 0; rgb[i * 3 + 1] = paleta[k * 3 + 1] ?? 0; rgb[i * 3 + 2] = paleta[k * 3 + 2] ?? 0; if (alfa) alfa[i] = trns[k] ?? 255; }
  } else if (canais === cores) px.copy(rgb);
  else {
    alfa = Buffer.alloc(n);
    for (let i = 0; i < n; i++) { for (let k = 0; k < cores; k++) rgb[i * cores + k] = px[i * bpp + k]; alfa[i] = px[i * bpp + cores]; }
  }
  return { tipo: 'flate', cores, dados: zlib.deflateSync(rgb), alfa: alfa ? zlib.deflateSync(alfa) : null };
}
/** Imagem pronta para os geradores de PDF sem biblioteca (src/ged/pdf.js, src/bi-pdf.js). */
export function imagemPdf(buf, info) {
  if (info.mime === 'image/jpeg') {
    if (![1, 3].includes(info.componentes)) throw fail('JPG_NAO_SUPORTADO', 'Este JPG não é aceito (CMYK). Salve como JPG RGB ou como PNG.');
    return { tipo: 'jpeg', cores: info.componentes, dados: buf, alfa: null };
  }
  return pngParaPdf(buf, info);
}

function entidadeRow(cid, id) {
  const e = db.prepare('SELECT id, razao, fantasia, cnpj, active FROM legal_entities WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!e) throw fail('NAO_ENCONTRADO', 'Empresa (CNPJ) não encontrada', 404);
  return e;
}
/** A marca SAL oficial não pode ser trocada: emissor SAL nunca tem logo próprio. */
function exigirNaoSal(cid, e) {
  const sal = e ? ehMarcaSal(cid, e.razao, e.fantasia) : ehMarcaSal(cid);
  if (sal) throw fail('MARCA_SAL', 'Este emissor usa a marca SAL oficial, que não pode ser alterada nem substituída (Manual de Aplicação da Marca). O logo próprio é só para empresas de outra marca.', 409);
}
const logoPub = (l) => (l ? { id: l.id, entity_id: l.entity_id, mime: l.mime, size: l.size, width: l.width, height: l.height, created_at: l.created_at } : null);
const logoAtivo = (cid, entityId) => db.prepare(`SELECT * FROM company_logos WHERE company_id = ? AND active = 1 AND entity_id ${entityId == null ? 'IS NULL' : '= ?'} ORDER BY id DESC LIMIT 1`)
  .get(...(entityId == null ? [cid] : [cid, Number(entityId)]));

export function listarLogos(cid, actor) {
  gestorEmpresas(actor);
  const ents = db.prepare('SELECT id, razao, fantasia, cnpj, active FROM legal_entities WHERE company_id = ? ORDER BY is_default DESC, razao').all(cid);
  return {
    empresa: { marca_sal: ehMarcaSal(cid), logo: logoPub(logoAtivo(cid, null)) },
    cnpjs: ents.map((e) => ({ id: e.id, razao: e.razao, fantasia: e.fantasia, cnpj: e.cnpj, active: !!e.active, marca_sal: ehMarcaSal(cid, e.razao, e.fantasia), logo: logoPub(logoAtivo(cid, e.id)) })),
    max_bytes: LOGO_MAX_BYTES, formatos: ['image/png', 'image/jpeg'],
  };
}
export function salvarLogo(cid, actor, { entityId = null, buffer } = {}) {
  const u = gestorEmpresas(actor);
  const e = entityId != null && entityId !== '' ? entidadeRow(cid, entityId) : null;
  exigirNaoSal(cid, e);
  if (!buffer?.length) throw fail('ARQUIVO_VAZIO', 'Envie o arquivo do logo');
  if (buffer.length > LOGO_MAX_BYTES) throw fail('ARQUIVO_GRANDE', `Logo maior que ${Math.round(LOGO_MAX_BYTES / 1024)} KB. Reduza a imagem.`);
  const info = lerImagem(buffer);
  if (!info) throw fail('FORMATO_INVALIDO', 'Envie o logo em PNG ou JPG (SVG e outros formatos não são aceitos)');
  if (info.width < 96 || info.height < 24 || info.width > 4000 || info.height > 4000) throw fail('TAMANHO_IMAGEM', 'O logo precisa ter de 96 a 4000 pixels de largura e de 24 a 4000 de altura');
  imagemPdf(buffer, info); // recusa agora o que os PDFs não conseguiriam desenhar depois
  const sha = crypto.createHash('sha256').update(buffer).digest('hex');
  const id = db.transaction(() => {
    const t = now();
    db.prepare(`UPDATE company_logos SET active = 0, removed_by = ?, removed_at = ? WHERE company_id = ? AND active = 1 AND entity_id ${e ? '= ?' : 'IS NULL'}`).run(...(e ? [u.id, t, cid, e.id] : [u.id, t, cid]));
    const nid = Number(db.prepare('INSERT INTO company_logos (company_id, entity_id, mime, data, size, sha256, width, height, active, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
      .run(cid, e?.id ?? null, info.mime, buffer, buffer.length, sha, info.width, info.height, u.id, t).lastInsertRowid);
    audit(cid, who(u), 'empresa.logo_enviado', 'company_logo', nid, { cnpj: e?.id ?? null, razao: e?.razao ?? null, mime: info.mime, largura: info.width, altura: info.height, sha256: sha });
    return nid;
  })();
  cacheLogo.clear();
  return logoPub(db.prepare('SELECT * FROM company_logos WHERE id = ?').get(id));
}
export function removerLogo(cid, actor, { entityId = null } = {}) {
  const u = gestorEmpresas(actor);
  const e = entityId != null && entityId !== '' ? entidadeRow(cid, entityId) : null;
  const l = logoAtivo(cid, e?.id ?? null);
  if (!l) throw fail('SEM_LOGO', 'Não há logo próprio cadastrado aqui', 404);
  db.transaction(() => {
    db.prepare('UPDATE company_logos SET active = 0, removed_by = ?, removed_at = ? WHERE id = ?').run(u.id, now(), l.id);
    audit(cid, who(u), 'empresa.logo_removido', 'company_logo', l.id, { cnpj: e?.id ?? null });
  })();
  cacheLogo.clear();
  return { ok: true };
}
export function arquivoLogo(cid, actor, { entityId = null } = {}) {
  gestorEmpresas(actor);
  const e = entityId != null && entityId !== '' ? entidadeRow(cid, entityId) : null;
  const l = logoAtivo(cid, e?.id ?? null);
  if (!l) throw fail('SEM_LOGO', 'Não há logo próprio cadastrado aqui', 404);
  return { mime: l.mime, buffer: l.data };
}

const cacheLogo = new Map();
/**
 * Logo próprio do emissor de um documento (ou null): por CNPJ quando algum nome do emissor (razão/fantasia) é de um
 * CNPJ da empresa com logo; senão o logo da empresa inteira (só licenciado — a empresa 1 é a SAL). Emissor SAL: nunca.
 * Devolve { mime, dataUri, largura, altura, pdf: { tipo, cores, dados, alfa, largura, altura } }.
 */
export function logoDoEmissor(companyId, nomes = []) {
  const cid = Number(companyId);
  if (!cid || ehMarcaSal(cid, ...nomes)) return null;
  const chave = `${cid}|${nomes.map(semAcento).join('|')}`;
  if (cacheLogo.has(chave)) return cacheLogo.get(chave);
  let l = null;
  const alvo = nomes.map(semAcento).filter(Boolean);
  if (alvo.length) {
    const e = db.prepare('SELECT id, razao, fantasia FROM legal_entities WHERE company_id = ?').all(cid).find((x) => alvo.includes(semAcento(x.razao)) || (x.fantasia && alvo.includes(semAcento(x.fantasia))));
    if (e) l = logoAtivo(cid, e.id);
  }
  if (!l && !ehMarcaSal(cid)) l = logoAtivo(cid, null);
  let out = null;
  if (l) {
    try {
      const info = lerImagem(l.data);
      out = { mime: l.mime, dataUri: `data:${l.mime};base64,${l.data.toString('base64')}`, largura: l.width, altura: l.height, pdf: { ...imagemPdf(l.data, info), largura: l.width, altura: l.height } };
    } catch { out = null; }
  }
  cacheLogo.set(chave, out);
  return out;
}
setLogoProprio(logoDoEmissor);
/** Só para os testes: esvazia o cache do logo. */
export const _limparCacheLogo = () => cacheLogo.clear();

// =========================================================================== rotas (/api/sistema-176)
export function sistema176Router({ auth }) {
  const r = express.Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: LOGO_MAX_BYTES + 1024, files: 1 } });
  const up = (req, res, next) => upload.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `Logo maior que ${Math.round(LOGO_MAX_BYTES / 1024)} KB. Reduza a imagem.` : 'Falha no envio do arquivo', code: err.code === 'LIMIT_FILE_SIZE' ? 'ARQUIVO_GRANDE' : 'UPLOAD' }) : next()));
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const status = (err) => err.status || (err.name === 'PermissionError' ? 403 : 400);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      if (status(err) >= 500) console.error('Sistema 176:', err);
      res.status(status(err)).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  // senha
  r.get('/minha-senha', auth, wrap((req) => {
    pessoa(actor(req));
    const home = Number(db.prepare('SELECT company_id FROM users WHERE id = ?').pluck().get(req.user.id)) || 1;
    const regras = regrasSenha(home);
    return { ...situacaoSenha(req.user.id), exigencias: exigenciasTexto(regras), historico: regras.historico };
  }));
  r.get('/senha', auth, wrap((req) => { administrador(actor(req)); return { regras: regrasSenha(cid(req)), padrao: REGRAS_PADRAO, historico_max: HIST_MAX }; }));
  r.put('/senha', auth, wrap((req) => ({ regras: salvarRegrasSenha(cid(req), actor(req), req.body || {}) })));
  // regionais
  r.get('/regionais', auth, wrap((req) => listarRegionais(cid(req), actor(req))));
  r.post('/regionais', auth, wrap((req) => criarRegional(cid(req), actor(req), req.body || {})));
  r.put('/regionais/:id', auth, wrap((req) => alterarRegional(cid(req), actor(req), req.params.id, req.body || {})));
  // preferências da pessoa
  r.get('/preferencias', auth, wrap((req) => { pessoa(actor(req)); return preferencias(req.user.id); }));
  r.put('/preferencias', auth, wrap((req) => salvarPreferencias(actor(req), req.body || {})));
  // logo por empresa / CNPJ
  r.get('/logos', auth, wrap((req) => listarLogos(cid(req), actor(req))));
  r.post('/logos', auth, up, wrap((req) => salvarLogo(cid(req), actor(req), { entityId: req.body?.entity_id || null, buffer: req.file?.buffer })));
  r.delete('/logos', auth, wrap((req) => removerLogo(cid(req), actor(req), { entityId: req.query.entity_id || null })));
  r.get('/logos/arquivo', auth, (req, res) => {
    try {
      const f = arquivoLogo(cid(req), actor(req), { entityId: req.query.entity_id || null });
      res.set({ 'Content-Type': f.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
      res.send(f.buffer);
    } catch (err) { res.status(status(err)).json({ error: err.message, code: err.code || null }); }
  });
  return r;
}
