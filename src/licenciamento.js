// ---------------------------------------------------------------------------
// Marketplace, franquias e licenciamento (Missão M22).
//  MODELO: cada LICENCIADO (parceiro/franqueado que opera com a Plataforma SAL) ganha a sua PRÓPRIA empresa no
//    modelo de multiempresa já existente (tabela companies, src/core/tenancy.js). Assim, tudo o que os módulos
//    novos gravam para ele fica com o company_id dele e o isolamento já testado (test/isolamento.test.js) vale
//    sem código novo. A empresa do licenciado é criada SEM nenhum usuário: este módulo não cria login, não mexe
//    em autenticação e não toca na empresa 1 (a matriz, SAL). O cadastro comercial (lic_*) fica na matriz.
//    Por que ainda não dar login ao licenciado: o atendimento antigo (conversas e mensagens do WhatsApp, em
//    src/db.js) não tem company_id; antes de criar usuários na empresa de um licenciado é preciso isolar esse
//    núcleo (ver docs/LICENCIAMENTO.md, "O que falta").
//  CADASTRO (lic_licensees): razão social, nome fantasia, CNPJ (conferido), contato da empresa, responsável
//    (nome, CPF, e-mail e telefone CIFRADOS no banco; nunca em audit() nem em log), plano, situação
//    (prospecção, ativo, suspenso, encerrado) com histórico, início e fim do contrato, observações.
//    DOCUMENTOS (lic_documents): cifrados em DATA_DIR/licenciamento (pasta no backup dos arquivos); arquivar sem apagar.
//  PLANOS (lic_plans): nome, módulos incluídos (lista de MODULES), limites de usuários, carros e unidades,
//    taxa de adesão, mensalidade e royalty. Os VALORES e percentuais ficam VAZIOS até a SAL defini-los
//    (pendência P-22): nada é inventado e a tela mostra "definir (P-22)".
//  TERRITÓRIOS (lic_territories): cidade/UF por licenciado; duas licenças ATIVAS na mesma cidade geram AVISO de
//    conflito (não bloqueia: exclusividade depende do contrato, P-22). Remover = marcar removido, sem apagar.
//  ISOLAMENTO COMERCIAL: o plano e os módulos ficam gravados nas configurações da empresa do licenciado
//    (company_settings 'licenciamento.modulos'); moduleAllowed() responde se um módulo está no plano. O bloqueio nas
//    rotas, o bloqueio por limite e a exclusividade territorial são OPÇÕES desligadas (126, src/licenciamento-regras.js).
//    INDICADORES (somente leitura): usuários, carros e unidades em uso na empresa do licenciado × limites do plano.
//  ROYALTIES: nenhuma cobrança é gerada (operação financeira é humana). Há só o relatório "o que seria devido",
//    que fica vazio enquanto os valores não forem definidos.
//  PERMISSÕES: licenciamento.ver e licenciamento.gerenciar (só pessoas), e SÓ na matriz (empresa 1) ou para o
//    superadministrador. O administrador de outra empresa (inclusive de um licenciado) NÃO vê nada daqui.
//    audit() em toda mudança. O Lion só consulta contadores (summary).
// Documentação: docs/LICENCIAMENTO.md
// ---------------------------------------------------------------------------
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from './core/tenancy.js';
import { isoDate, isCnpj, isCpf, digits, isEmail, normPhone, fmtDoc, ValidationError } from './core/validate.js';
import { PermissionError, can } from './core/permissions.js';
import { encrypt, decrypt, sniffMime } from './crm/documents.js';

migration('062_licenciamento', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS lic_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,                -- matriz (dona do cadastro)
    name TEXT NOT NULL,
    description TEXT,
    modules TEXT NOT NULL DEFAULT '[]',         -- JSON: chaves de MODULES
    max_users INTEGER, max_vehicles INTEGER, max_units INTEGER,   -- NULL = limite não definido
    adhesion_fee_cents INTEGER,                 -- taxa de adesão (NULL = definir, P-22)
    monthly_fee_cents INTEGER,                  -- mensalidade (NULL = definir, P-22)
    royalty_pct REAL,                           -- royalty em % (NULL = definir, P-22)
    royalty_base TEXT,                          -- base do royalty, texto da SAL (NULL = definir, P-22)
    terms_note TEXT,                            -- observações comerciais da SAL
    status TEXT NOT NULL DEFAULT 'ativo',       -- ativo | arquivado
    archived_by INTEGER, archived_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lic_plans ON lic_plans(company_id, status);
  CREATE TABLE IF NOT EXISTS lic_licensees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,                -- matriz (dona do cadastro)
    tenant_company_id INTEGER UNIQUE,           -- empresa do licenciado (companies.id), criada sem usuários
    razao_social TEXT NOT NULL,
    nome_fantasia TEXT,
    cnpj TEXT NOT NULL,                         -- só dígitos
    email TEXT, telefone TEXT,                  -- contato da EMPRESA licenciada
    responsavel_enc TEXT,                       -- responsável (nome, CPF, e-mail, telefone) cifrado (base64)
    plan_id INTEGER REFERENCES lic_plans(id),
    status TEXT NOT NULL DEFAULT 'prospeccao',  -- prospeccao | ativo | suspenso | encerrado
    contract_start TEXT, contract_end TEXT,     -- AAAA-MM-DD
    notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, cnpj)
  );
  CREATE INDEX IF NOT EXISTS idx_lic_licensees ON lic_licensees(company_id, status);
  CREATE TABLE IF NOT EXISTS lic_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    licensee_id INTEGER NOT NULL REFERENCES lic_licensees(id),
    user_id INTEGER,
    body TEXT NOT NULL,                         -- sem dados pessoais do responsável
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lic_events ON lic_events(licensee_id, at);
  CREATE TABLE IF NOT EXISTS lic_territories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    licensee_id INTEGER NOT NULL REFERENCES lic_licensees(id),
    cidade TEXT NOT NULL, uf TEXT NOT NULL,
    cidade_norm TEXT NOT NULL,                  -- sem acento, minúsculas (para achar conflito)
    status TEXT NOT NULL DEFAULT 'ativo',       -- ativo | removido
    removed_by INTEGER, removed_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lic_terr ON lic_territories(company_id, cidade_norm, uf, status);
  CREATE TABLE IF NOT EXISTS lic_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    licensee_id INTEGER NOT NULL REFERENCES lic_licensees(id),
    title TEXT NOT NULL,
    file TEXT NOT NULL, file_name TEXT, mime TEXT, size INTEGER,
    status TEXT NOT NULL DEFAULT 'ativo',       -- ativo | arquivado
    archived_by INTEGER, archived_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lic_docs ON lic_documents(licensee_id, status);`);
});

// ========================================================================== CONSTANTES
/** Empresa matriz (SAL): dona do cadastro de licenciados. É a empresa 1 da instalação. */
export const MATRIZ = 1;
export const STATUS = { prospeccao: 'Prospecção', ativo: 'Ativo', suspenso: 'Suspenso', encerrado: 'Encerrado' };
/** Módulos da plataforma que um plano pode incluir (os mesmos botões/telas que existem hoje). */
export const MODULES = {
  atendimento: 'Atendimento (WhatsApp, chat do site, equipe)',
  comercial: 'Comercial (cotações, reservas e aprovações)',
  crm: 'Clientes (CRM) e documentos',
  contratos: 'Contratos, renovações e aditivos',
  solicitacoes: 'Solicitações do site e portais',
  frota: 'Frota (veículos, vistorias, multas)',
  manutencao: 'Manutenção (ordens de serviço)',
  sinistros: 'Sinistros e seguros',
  logistica: 'Combustível, pedágio e logística',
  licitacoes: 'Licitações',
  financeiro: 'Financeiro (cobranças e pagamentos)',
  caixa: 'Contas, caixa e fluxo',
  faturamento: 'Faturamento',
  compras: 'Compras e estoque',
  rh: 'RH e departamento pessoal',
  juridico: 'Jurídico',
  contabilidade: 'Contabilidade',
  fiscal: 'Fiscal e tributário',
  orcamento: 'Orçamento e BI',
  precificacao: 'Precificação inteligente',
  compliance: 'Compliance e riscos',
  integracoes: 'Central de integrações',
  qualidade: 'Qualidade e treinamento',
  tarefas: 'Tarefas e setores',
  empresas: 'Empresas do grupo e unidades',
};
export const P22 = 'a definir pela SAL'; // pendência P-22 do dono (modelo comercial); o código não vai para a tela (195)
// 126 (src/licenciamento-regras.js): opções configuráveis, DESLIGADAS por padrão (o modelo comercial é decisão do dono, P-22).
/** Ao passar do limite do plano: 'avisar' (padrão, como antes) ou 'bloquear' novos cadastros. Gravado em lic_plans.limit_mode. */
export const LIMIT_MODES = { avisar: 'Só avisar (padrão)', bloquear: 'Bloquear novos cadastros' };
/** Sobreposição de território com licenciado ATIVO: 'avisar' (padrão, como antes) ou 'bloquear'. Opção da matriz. */
export const TERR_MODES = { avisar: 'Só avisar (padrão)', bloquear: 'Bloquear (exclusividade territorial)' };
export const OPT_TERR_MODE = 'licenciamento.territorio_modo';
export const OPT_BLOCK_MODULES = 'licenciamento.bloquear_modulos';
/** Território que cobre a UF inteira (cidade_norm = '*'). */
export const WHOLE_UF = '*';
export const WHOLE_UF_LABEL = 'Todo o estado';
export const territoryMode = () => (companySetting(MATRIZ, OPT_TERR_MODE) === 'bloquear' ? 'bloquear' : 'avisar');
export const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
const DIR = path.join(DATA_DIR, 'licenciamento');
const MAX_DOC = 10 * 1024 * 1024;
const DOC_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const RESP_AAD = 'licenciamento:responsavel';

const now = () => Math.floor(Date.now() / 1000);
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const notFound = (msg) => fail('NAO_ENCONTRADO', msg, 404);
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 5000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const json = (v, fb = null) => { try { return JSON.parse(v ?? 'null') ?? fb; } catch { return fb; } };
const dateOr = (v, label) => { if (v === '' || v == null) return null; const x = isoDate(v); if (!x) throw fail('DATA_INVALIDA', `${label}: data inválida`); return x; };
export const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || null : null);

/** Inteiro >= 0 ou NULL (vazio = não definido). */
function intOrNull(v, label) {
  if (v === '' || v == null) return null;
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isInteger(n) || n < 0) throw fail('NUMERO_INVALIDO', `${label}: informe um número inteiro (ou deixe vazio)`);
  return n;
}
/** Valor em reais (texto "1.234,56" ou número) → centavos; vazio = NULL (definir, P-22). */
function centsOrNull(v, label) {
  if (v === '' || v == null) return null;
  let s = String(v).trim().replace(/^R\$\s*/, '');
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) throw fail('VALOR_INVALIDO', `${label}: valor inválido (ou deixe vazio)`);
  return Math.round(n * 100);
}
function pctOrNull(v, label) {
  if (v === '' || v == null) return null;
  const n = Number(String(v).replace('%', '').replace(',', '.').trim());
  if (!Number.isFinite(n) || n < 0 || n > 100) throw fail('PERCENTUAL_INVALIDO', `${label}: percentual entre 0 e 100 (ou deixe vazio)`);
  return n;
}

// ========================================================================== QUEM PODE
/** Matriz = empresa 1 (SAL) ou superadministrador. Ninguém de outra empresa usa este módulo. */
export const isMatriz = (user) => !!user && (companyOf(user) === MATRIZ || !!user.is_superadmin);
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da matriz fazem isto. O Lion apenas consulta os contadores do licenciamento.');
  if (!isMatriz(actor.user)) throw new PermissionError('O licenciamento é exclusivo da matriz (SAL)');
  return actor.user;
}
const isViewer = (actor) => actor?.type === 'user' && isMatriz(actor.user) && (can(actor, 'licenciamento.ver') || can(actor, 'licenciamento.gerenciar'));
const isManager = (actor) => actor?.type === 'user' && isMatriz(actor.user) && can(actor, 'licenciamento.gerenciar');
function viewer(actor) {
  const u = human(actor);
  if (!isViewer(actor)) throw new PermissionError('Sem permissão: ver o licenciamento (precisa de "Licenciamento: ver")');
  return u;
}
function manager(actor) {
  const u = human(actor);
  if (!isManager(actor)) throw new PermissionError('Sem permissão: alterar o licenciamento (precisa de "Licenciamento: gerenciar")');
  return u;
}
const who = (u) => ({ type: 'user', id: u.id });

// ========================================================================== ARQUIVOS E DADOS CIFRADOS
function storeFile(file) {
  if (!file?.buffer?.length) return null;
  const mime = sniffMime(file.buffer);
  if (!DOC_MIMES.includes(mime)) throw fail('ARQUIVO_INVALIDO', 'Envie PDF ou imagem (JPG, PNG ou WEBP)');
  if (file.buffer.length > MAX_DOC) throw fail('ARQUIVO_GRANDE', `O arquivo passa de ${MAX_DOC / 1024 / 1024} MB`);
  fs.mkdirSync(DIR, { recursive: true });
  const name = `lic-${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `licenciamento:${name}`), { mode: 0o600 });
  return { file: name, file_name: txt(file.originalname, 120) || (mime === 'application/pdf' ? 'documento.pdf' : 'imagem'), mime, size: file.buffer.length };
}
function readStored(name) {
  const full = path.join(DIR, path.basename(name));
  if (!fs.existsSync(full)) throw notFound('Arquivo não encontrado');
  return decrypt(fs.readFileSync(full), `licenciamento:${path.basename(name)}`);
}
const sealResp = (obj) => (obj && Object.values(obj).some(Boolean) ? encrypt(Buffer.from(JSON.stringify(obj)), RESP_AAD).toString('base64') : null);
function openResp(enc) {
  if (!enc) return { nome: null, cpf: null, email: null, telefone: null };
  try { return JSON.parse(decrypt(Buffer.from(enc, 'base64'), RESP_AAD).toString('utf8')); } catch { return { nome: null, cpf: null, email: null, telefone: null, erro: 'não foi possível abrir (chave diferente)' }; }
}
function cleanResp(b, cur) {
  const pick = (k) => (b[k] !== undefined ? b[k] : cur?.[k.replace('responsavel_', '')]);
  const nome = txt(pick('responsavel_nome'), 120);
  const cpfRaw = digits(pick('responsavel_cpf'));
  if (cpfRaw && !isCpf(cpfRaw)) throw fail('CPF_INVALIDO', 'CPF do responsável inválido');
  const emailRaw = txt(pick('responsavel_email'), 160);
  if (emailRaw && !isEmail(emailRaw)) throw fail('EMAIL_INVALIDO', 'E-mail do responsável inválido');
  const telRaw = txt(pick('responsavel_telefone'), 30);
  const tel = telRaw ? normPhone(telRaw) : null;
  if (telRaw && !tel) throw fail('TELEFONE_INVALIDO', 'Telefone do responsável inválido');
  return { nome, cpf: cpfRaw || null, email: emailRaw ? emailRaw.toLowerCase() : null, telefone: tel };
}

// ========================================================================== PLANOS
function planRow(cid, id) {
  const p = db.prepare('SELECT * FROM lic_plans WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!p) throw notFound('Plano não encontrado');
  return p;
}
const money = (c) => (c == null ? null : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
export function planShape(p) {
  if (!p) return null;
  const modules = json(p.modules, []).filter((m) => MODULES[m]);
  return {
    id: p.id, name: p.name, description: p.description, status: p.status, modules,
    modules_labels: modules.map((m) => MODULES[m]),
    max_users: p.max_users, max_vehicles: p.max_vehicles, max_units: p.max_units,
    limit_mode: p.limit_mode === 'bloquear' ? 'bloquear' : 'avisar', limit_mode_label: LIMIT_MODES[p.limit_mode === 'bloquear' ? 'bloquear' : 'avisar'],
    adhesion_fee_cents: p.adhesion_fee_cents, monthly_fee_cents: p.monthly_fee_cents, royalty_pct: p.royalty_pct, royalty_base: p.royalty_base, terms_note: p.terms_note,
    adhesion_fee_text: money(p.adhesion_fee_cents) || P22,
    monthly_fee_text: money(p.monthly_fee_cents) || P22,
    royalty_text: p.royalty_pct == null ? P22 : `${String(p.royalty_pct).replace('.', ',')}%${p.royalty_base ? ` sobre ${p.royalty_base}` : ' (base: a definir pela SAL)'}`,
    values_defined: p.adhesion_fee_cents != null || p.monthly_fee_cents != null || p.royalty_pct != null,
    licensees: db.prepare("SELECT COUNT(*) FROM lic_licensees WHERE plan_id = ? AND status IN ('ativo','suspenso')").pluck().get(p.id),
    created_at: p.created_at, updated_at: p.updated_at,
  };
}
function cleanPlan(b, cur = {}) {
  const val = (k) => (b[k] !== undefined ? b[k] : cur[k]);
  const name = txt(val('name'), 120);
  if (!name) throw fail('NOME_OBRIGATORIO', 'Dê um nome ao plano');
  let modules = b.modules !== undefined ? b.modules : json(cur.modules, []);
  if (typeof modules === 'string') modules = modules.trim().startsWith('[') ? json(modules, []) : modules.split(',');
  if (!Array.isArray(modules)) modules = [];
  modules = [...new Set(modules.map((m) => String(m).trim()).filter(Boolean))];
  const bad = modules.filter((m) => !MODULES[m]);
  if (bad.length) throw fail('MODULO_INVALIDO', `Módulo desconhecido: ${bad.join(', ')}`);
  const pick = (k, fn, label) => (b[k] !== undefined ? fn(b[k], label) : cur[k] ?? null);
  return {
    name, description: b.description !== undefined ? longTxt(b.description, 2000) : cur.description ?? null,
    modules: JSON.stringify(modules),
    max_users: pick('max_users', intOrNull, 'Limite de usuários'),
    max_vehicles: pick('max_vehicles', intOrNull, 'Limite de carros'),
    max_units: pick('max_units', intOrNull, 'Limite de unidades'),
    limit_mode: (() => { const m = b.limit_mode !== undefined ? String(b.limit_mode || 'avisar') : cur.limit_mode || 'avisar'; if (!LIMIT_MODES[m]) throw fail('MODO_INVALIDO', 'Ao passar do limite: escolha "só avisar" ou "bloquear"'); return m; })(),
    adhesion_fee_cents: b.adhesion_fee !== undefined ? centsOrNull(b.adhesion_fee, 'Taxa de adesão') : cur.adhesion_fee_cents ?? null,
    monthly_fee_cents: b.monthly_fee !== undefined ? centsOrNull(b.monthly_fee, 'Mensalidade') : cur.monthly_fee_cents ?? null,
    royalty_pct: b.royalty_pct !== undefined ? pctOrNull(b.royalty_pct, 'Royalty') : cur.royalty_pct ?? null,
    royalty_base: b.royalty_base !== undefined ? txt(b.royalty_base, 200) : cur.royalty_base ?? null,
    terms_note: b.terms_note !== undefined ? longTxt(b.terms_note, 4000) : cur.terms_note ?? null,
  };
}
export function listPlans(cid, actor, { status = 'ativo' } = {}) {
  viewer(actor);
  return db.prepare("SELECT * FROM lic_plans WHERE company_id = ? AND (? = '' OR status = ?) ORDER BY name").all(cid, status, status).map(planShape);
}
export function createPlan(cid, actor, b = {}) {
  const u = manager(actor);
  const p = cleanPlan(b);
  const t = now();
  const id = db.prepare(`INSERT INTO lic_plans (company_id, name, description, modules, max_users, max_vehicles, max_units, limit_mode, adhesion_fee_cents, monthly_fee_cents, royalty_pct, royalty_base, terms_note, created_by, created_at, updated_at)
    VALUES (@cid, @name, @description, @modules, @max_users, @max_vehicles, @max_units, @limit_mode, @adhesion_fee_cents, @monthly_fee_cents, @royalty_pct, @royalty_base, @terms_note, @u, @t, @t)`).run({ ...p, cid, u: u.id, t }).lastInsertRowid;
  audit(cid, who(u), 'licenciamento.plano_criado', 'lic_plan', id, { name: p.name, modules: json(p.modules, []).length });
  return planShape(planRow(cid, id));
}
export function updatePlan(cid, actor, id, b = {}) {
  const u = manager(actor);
  const cur = planRow(cid, id);
  if (cur.status !== 'ativo') throw fail('PLANO_ARQUIVADO', 'Plano arquivado não pode ser alterado');
  const p = cleanPlan(b, cur);
  db.prepare(`UPDATE lic_plans SET name=@name, description=@description, modules=@modules, max_users=@max_users, max_vehicles=@max_vehicles, max_units=@max_units, limit_mode=@limit_mode,
    adhesion_fee_cents=@adhesion_fee_cents, monthly_fee_cents=@monthly_fee_cents, royalty_pct=@royalty_pct, royalty_base=@royalty_base, terms_note=@terms_note, updated_at=@t WHERE id=@id`).run({ ...p, id: cur.id, t: now() });
  const changed = Object.keys(p).filter((k) => String(p[k] ?? '') !== String(cur[k] ?? ''));
  audit(cid, who(u), 'licenciamento.plano_alterado', 'lic_plan', cur.id, { campos: changed });
  // propaga módulos/limites às empresas dos licenciados do plano
  for (const l of db.prepare('SELECT * FROM lic_licensees WHERE plan_id = ? AND company_id = ?').all(cur.id, cid)) syncTenant(l);
  return planShape(planRow(cid, cur.id));
}
export function archivePlan(cid, actor, id) {
  const u = manager(actor);
  const cur = planRow(cid, id);
  const inUse = db.prepare("SELECT COUNT(*) FROM lic_licensees WHERE plan_id = ? AND status IN ('ativo','suspenso','prospeccao')").pluck().get(cur.id);
  if (inUse) throw fail('PLANO_EM_USO', `${inUse} licenciado(s) usam este plano: troque o plano deles antes de arquivar`);
  db.prepare("UPDATE lic_plans SET status = 'arquivado', archived_by = ?, archived_at = ?, updated_at = ? WHERE id = ?").run(u.id, now(), now(), cur.id);
  audit(cid, who(u), 'licenciamento.plano_arquivado', 'lic_plan', cur.id, null);
  return planShape(planRow(cid, cur.id));
}

// ========================================================================== EMPRESA DO LICENCIADO (tenancy)
/** Cria a empresa (companies) do licenciado, SEM usuários. Nunca toca na empresa 1. */
function createTenant(razao) {
  const t = now();
  const slug = `lic-${crypto.randomBytes(5).toString('hex')}`;
  return Number(db.prepare('INSERT INTO companies (name, slug, active, created_at) VALUES (?, ?, 0, ?)').run(razao, slug, t).lastInsertRowid);
}
/** Grava na empresa do licenciado o plano, os módulos e os limites (lidos por moduleAllowed/usage). */
function syncTenant(l) {
  const tid = Number(l.tenant_company_id);
  if (!tid || tid === MATRIZ) return;
  const plan = l.plan_id ? db.prepare('SELECT * FROM lic_plans WHERE id = ?').get(l.plan_id) : null;
  setCompanySetting(tid, 'licenciamento.licenciado_id', l.id);
  setCompanySetting(tid, 'licenciamento.situacao', l.status);
  setCompanySetting(tid, 'licenciamento.plano_id', plan ? plan.id : null);
  setCompanySetting(tid, 'licenciamento.modulos', JSON.stringify(plan ? json(plan.modules, []) : []));
  db.prepare('UPDATE companies SET name = ?, active = ? WHERE id = ? AND id <> ?').run(l.nome_fantasia || l.razao_social, l.status === 'ativo' ? 1 : 0, tid, MATRIZ);
}
/** A empresa é de um licenciado? (a matriz e as empresas comuns não são). */
export const isLicenseeCompany = (companyId) => Number(companyId) !== MATRIZ && companySetting(Number(companyId), 'licenciamento.licenciado_id') != null;
/**
 * O módulo está no plano da empresa? Empresas que não são de licenciado (a matriz e as demais) têm tudo.
 * Licenciado suspenso/encerrado ou sem plano não tem nenhum módulo.
 */
export function moduleAllowed(companyId, module) {
  if (!isLicenseeCompany(companyId)) return true;
  if (companySetting(Number(companyId), 'licenciamento.situacao') !== 'ativo') return false;
  return json(companySetting(Number(companyId), 'licenciamento.modulos'), []).includes(module);
}

// ========================================================================== LICENCIADOS
function licRow(cid, id) {
  const l = db.prepare('SELECT * FROM lic_licensees WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!l) throw notFound('Licenciado não encontrado');
  return l;
}
const logEvent = (id, userId, body) => db.prepare('INSERT INTO lic_events (licensee_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(id, userId || null, body, now());
const terrOf = (l) => db.prepare("SELECT id, cidade, uf, cidade_norm FROM lic_territories WHERE licensee_id = ? AND status = 'ativo' ORDER BY uf, cidade").all(l.id)
  .map((t) => ({ id: t.id, cidade: t.cidade_norm === WHOLE_UF ? WHOLE_UF_LABEL : t.cidade, uf: t.uf, todo_estado: t.cidade_norm === WHOLE_UF }));

/** Uso na empresa do licenciado (somente leitura): usuários ativos, carros em operação e unidades ativas. */
export function usage(tenantId) {
  const tid = Number(tenantId);
  if (!tid || tid === MATRIZ) return { users: 0, vehicles: 0, units: 0 };
  return {
    users: db.prepare('SELECT COUNT(*) FROM users WHERE company_id = ? AND active = 1').pluck().get(tid),
    vehicles: has('fleet_vehicles') ? db.prepare("SELECT COUNT(*) FROM fleet_vehicles WHERE company_id = ? AND status NOT IN ('vendido','inativo')").pluck().get(tid) : 0,
    units: has('units') ? db.prepare('SELECT COUNT(*) FROM units WHERE company_id = ? AND active = 1').pluck().get(tid) : 0,
  };
}
function limitsOf(l, plan) {
  const use = usage(l.tenant_company_id);
  const one = (used, max) => ({ used, max, over: max != null && used > max, at_limit: max != null && used >= max });
  const out = { users: one(use.users, plan?.max_users ?? null), vehicles: one(use.vehicles, plan?.max_vehicles ?? null), units: one(use.units, plan?.max_units ?? null) };
  out.any_over = out.users.over || out.vehicles.over || out.units.over;
  return out;
}
function licShape(cid, l, actor, { full = false } = {}) {
  const plan = l.plan_id ? db.prepare('SELECT * FROM lic_plans WHERE id = ?').get(l.plan_id) : null;
  const terr = terrOf(l);
  const conflicts = l.status === 'ativo' ? territoryConflictsFor(cid, l.id) : [];
  const out = {
    id: l.id, tenant_company_id: l.tenant_company_id, razao_social: l.razao_social, nome_fantasia: l.nome_fantasia,
    cnpj: fmtDoc(l.cnpj), email: l.email, telefone: l.telefone,
    plan_id: l.plan_id, plan_name: plan?.name || null, plan_status: plan?.status || null,
    status: l.status, status_label: STATUS[l.status] || l.status,
    contract_start: l.contract_start, contract_end: l.contract_end,
    contract_expired: !!(l.contract_end && l.contract_end < today() && l.status === 'ativo'),
    territories: terr, conflicts, limits: limitsOf(l, plan),
    created_at: l.created_at, updated_at: l.updated_at,
  };
  if (full) {
    out.notes = l.notes;
    out.responsavel = isViewer(actor) ? openResp(l.responsavel_enc) : null;
    out.plan = planShape(plan);
    out.documents = db.prepare('SELECT id, title, file_name, mime, size, status, created_by, created_at FROM lic_documents WHERE licensee_id = ? AND company_id = ? ORDER BY status, created_at DESC').all(l.id, cid)
      .map((d) => ({ ...d, created_by_name: userName(d.created_by) }));
    out.events = db.prepare('SELECT * FROM lic_events WHERE licensee_id = ? ORDER BY at DESC, id DESC LIMIT 100').all(l.id).map((e) => ({ ...e, user_name: userName(e.user_id) }));
  }
  return out;
}
function cleanLicensee(cid, b, cur = {}) {
  const val = (k) => (b[k] !== undefined ? b[k] : cur[k]);
  const razao = txt(val('razao_social'), 160);
  if (!razao) throw fail('RAZAO_OBRIGATORIA', 'Informe a razão social');
  const cnpj = digits(val('cnpj'));
  if (!isCnpj(cnpj)) throw fail('CNPJ_INVALIDO', 'CNPJ inválido');
  const dup = db.prepare('SELECT id FROM lic_licensees WHERE company_id = ? AND cnpj = ? AND id <> ?').get(cid, cnpj, cur.id || 0);
  if (dup) throw fail('CNPJ_DUPLICADO', 'Já existe um licenciado com este CNPJ');
  const email = txt(val('email'), 160);
  if (email && !isEmail(email)) throw fail('EMAIL_INVALIDO', 'E-mail da empresa inválido');
  const telRaw = txt(val('telefone'), 30);
  const telefone = telRaw ? normPhone(telRaw) : null;
  if (telRaw && !telefone) throw fail('TELEFONE_INVALIDO', 'Telefone da empresa inválido');
  let planId = val('plan_id');
  planId = planId === '' || planId == null ? null : Number(planId);
  if (planId != null) {
    const p = db.prepare('SELECT * FROM lic_plans WHERE id = ? AND company_id = ?').get(planId, cid);
    if (!p) throw fail('PLANO_INVALIDO', 'Plano não encontrado');
    if (p.status !== 'ativo' && planId !== cur.plan_id) throw fail('PLANO_ARQUIVADO', 'Este plano está arquivado');
  }
  const start = b.contract_start !== undefined ? dateOr(b.contract_start, 'Início do contrato') : cur.contract_start ?? null;
  const end = b.contract_end !== undefined ? dateOr(b.contract_end, 'Fim do contrato') : cur.contract_end ?? null;
  if (start && end && end < start) throw fail('DATAS_INVALIDAS', 'O fim do contrato é antes do início');
  return {
    razao_social: razao, nome_fantasia: txt(val('nome_fantasia'), 160), cnpj, email: email ? email.toLowerCase() : null, telefone,
    plan_id: planId, contract_start: start, contract_end: end,
    notes: b.notes !== undefined ? longTxt(b.notes, 4000) : cur.notes ?? null,
  };
}
export function listLicensees(cid, actor, { status = '', q = '' } = {}) {
  viewer(actor);
  const nq = norm(q), dq = digits(q);
  return db.prepare("SELECT * FROM lic_licensees WHERE company_id = ? AND (? = '' OR status = ?) ORDER BY CASE status WHEN 'ativo' THEN 0 WHEN 'prospeccao' THEN 1 WHEN 'suspenso' THEN 2 ELSE 3 END, razao_social").all(cid, status, status)
    .filter((l) => !nq || norm(`${l.razao_social} ${l.nome_fantasia || ''}`).includes(nq) || (dq.length >= 3 && l.cnpj.includes(dq)))
    .map((l) => licShape(cid, l, actor));
}
export function licenseeDetail(cid, actor, id) {
  viewer(actor);
  return licShape(cid, licRow(cid, id), actor, { full: true });
}
export function createLicensee(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanLicensee(cid, b);
  const resp = sealResp(cleanResp(b));
  const status = b.status && STATUS[b.status] ? b.status : 'prospeccao';
  if (status === 'ativo' && !v.plan_id) throw fail('PLANO_OBRIGATORIO', 'Para ativar, escolha o plano do licenciado');
  const t = now();
  const id = db.transaction(() => {
    const tenant = createTenant(v.nome_fantasia || v.razao_social);
    const newId = db.prepare(`INSERT INTO lic_licensees (company_id, tenant_company_id, razao_social, nome_fantasia, cnpj, email, telefone, responsavel_enc, plan_id, status, contract_start, contract_end, notes, created_by, created_at, updated_at)
      VALUES (@cid, @tenant, @razao_social, @nome_fantasia, @cnpj, @email, @telefone, @resp, @plan_id, @status, @contract_start, @contract_end, @notes, @u, @t, @t)`).run({ ...v, cid, tenant, resp, status, u: u.id, t }).lastInsertRowid;
    logEvent(newId, u.id, `Cadastro criado (${STATUS[status]})`);
    syncTenant(db.prepare('SELECT * FROM lic_licensees WHERE id = ?').get(newId));
    return newId;
  })();
  audit(cid, who(u), 'licenciamento.licenciado_criado', 'lic_licensee', id, { status, plan_id: v.plan_id });
  return licenseeDetail(cid, actor, id);
}
export function updateLicensee(cid, actor, id, b = {}) {
  const u = manager(actor);
  const cur = licRow(cid, id);
  const v = cleanLicensee(cid, b, cur);
  const touchesResp = Object.keys(b).some((k) => k.startsWith('responsavel_'));
  const oldResp = openResp(cur.responsavel_enc);
  const newResp = touchesResp ? cleanResp(b, oldResp) : null;
  const respChanged = !!newResp && ['nome', 'cpf', 'email', 'telefone'].some((k) => (newResp[k] || null) !== (oldResp[k] || null));
  const resp = respChanged ? sealResp(newResp) : cur.responsavel_enc;
  if (cur.status === 'ativo' && !v.plan_id) throw fail('PLANO_OBRIGATORIO', 'Licenciado ativo precisa de um plano');
  db.prepare(`UPDATE lic_licensees SET razao_social=@razao_social, nome_fantasia=@nome_fantasia, cnpj=@cnpj, email=@email, telefone=@telefone, responsavel_enc=@resp,
    plan_id=@plan_id, contract_start=@contract_start, contract_end=@contract_end, notes=@notes, updated_at=@t WHERE id=@id`).run({ ...v, resp, id: cur.id, t: now() });
  const changed = Object.keys(v).filter((k) => String(v[k] ?? '') !== String(cur[k] ?? ''));
  if (respChanged) changed.push('responsavel');
  if (changed.includes('plan_id')) logEvent(cur.id, u.id, `Plano alterado para: ${v.plan_id ? db.prepare('SELECT name FROM lic_plans WHERE id = ?').pluck().get(v.plan_id) : 'nenhum'}`);
  else if (changed.length) logEvent(cur.id, u.id, `Cadastro alterado (${changed.join(', ')})`);
  syncTenant(licRow(cid, cur.id));
  audit(cid, who(u), 'licenciamento.licenciado_alterado', 'lic_licensee', cur.id, { campos: changed });
  return licenseeDetail(cid, actor, cur.id);
}
/** Muda a situação (prospecção, ativo, suspenso, encerrado) com motivo. Ativar avisa conflito de território. */
export function setStatus(cid, actor, id, b = {}) {
  const u = manager(actor);
  const cur = licRow(cid, id);
  const status = String(b.status || '');
  if (!STATUS[status]) throw fail('SITUACAO_INVALIDA', 'Situação inválida');
  if (status === cur.status) throw fail('MESMA_SITUACAO', `O licenciado já está ${STATUS[status].toLowerCase()}`);
  const reason = txt(b.reason, 500);
  if (['suspenso', 'encerrado'].includes(status) && !reason) throw fail('MOTIVO_OBRIGATORIO', 'Informe o motivo');
  if (status === 'ativo' && !cur.plan_id) throw fail('PLANO_OBRIGATORIO', 'Para ativar, escolha o plano do licenciado');
  if (status === 'ativo') {
    const p = db.prepare('SELECT status FROM lic_plans WHERE id = ?').get(cur.plan_id);
    if (p?.status !== 'ativo') throw fail('PLANO_ARQUIVADO', 'O plano deste licenciado está arquivado: escolha outro');
    // 126: exclusividade territorial ligada: não ativa por cima do território de outro licenciado ativo
    if (territoryMode() === 'bloquear') {
      const c = territoryConflictsFor(cid, cur.id);
      if (c.length) throw fail('TERRITORIO_EXCLUSIVO', `Exclusividade territorial ligada: ${[...new Set(c.map((x) => `${x.cidade}/${x.uf} sobrepõe ${x.other_cidade}/${x.uf} de ${x.other_name}`))].join('; ')}. Remova a sobreposição do território antes de ativar (ou volte a opção para "só avisar").`, 409);
    }
  }
  db.prepare('UPDATE lic_licensees SET status = ?, updated_at = ? WHERE id = ?').run(status, now(), cur.id);
  logEvent(cur.id, u.id, `Situação: ${STATUS[cur.status]} → ${STATUS[status]}${reason ? ` · ${reason}` : ''}`);
  syncTenant(licRow(cid, cur.id));
  audit(cid, who(u), 'licenciamento.situacao', 'lic_licensee', cur.id, { de: cur.status, para: status });
  const out = licenseeDetail(cid, actor, cur.id);
  out.warnings = status === 'ativo' && out.conflicts.length ? out.conflicts.map((c) => `Conflito de território: ${c.cidade}/${c.uf} também é de ${c.other_name} (ativo)`) : [];
  return out;
}

// ========================================================================== TERRITÓRIOS
// Território = cidade/UF ou a UF inteira (126: cidade_norm = '*', "Todo o estado"). Duas entradas se SOBREPÕEM quando são
// da mesma UF e têm a mesma cidade, ou quando uma delas é a UF inteira.
const terrLabel = (t) => (t.cidade_norm === WHOLE_UF ? WHOLE_UF_LABEL : t.cidade);
const OVERLAP = (a, b) => `${b}.company_id = ${a}.company_id AND ${b}.uf = ${a}.uf AND ${b}.status = 'ativo' AND ${b}.licensee_id <> ${a}.licensee_id AND (${b}.cidade_norm = ${a}.cidade_norm OR ${b}.cidade_norm = '${WHOLE_UF}' OR ${a}.cidade_norm = '${WHOLE_UF}')`;
/** Conflitos de um licenciado: cidades dele que outro licenciado ATIVO também tem (inclui a UF inteira). */
export function territoryConflictsFor(cid, licenseeId) {
  return db.prepare(`SELECT t.cidade, t.uf, t.cidade_norm, o.cidade AS other_cidade, o.cidade_norm AS other_norm, o.licensee_id AS other_id, COALESCE(l2.nome_fantasia, l2.razao_social) AS other_name
    FROM lic_territories t
    JOIN lic_territories o ON ${OVERLAP('t', 'o')}
    JOIN lic_licensees l2 ON l2.id = o.licensee_id AND l2.status = 'ativo'
    WHERE t.company_id = ? AND t.licensee_id = ? AND t.status = 'ativo' ORDER BY t.uf, t.cidade`).all(cid, Number(licenseeId))
    .map((r) => ({ cidade: terrLabel(r), uf: r.uf, other_id: r.other_id, other_name: r.other_name, other_cidade: r.other_norm === WHOLE_UF ? WHOLE_UF_LABEL : r.other_cidade }));
}
/** Linhas do quadro de territórios (sem conferir permissão): cada cidade/UF com quem a tem e o conflito. */
function territoryRows(cid, uf = '') {
  const rows = db.prepare(`SELECT t.id, t.cidade, t.uf, t.cidade_norm, t.licensee_id, l.status, COALESCE(l.nome_fantasia, l.razao_social) AS licensee_name
    FROM lic_territories t JOIN lic_licensees l ON l.id = t.licensee_id
    WHERE t.company_id = ? AND t.status = 'ativo' AND (? = '' OR t.uf = ?) ORDER BY t.uf, CASE WHEN t.cidade_norm = '*' THEN 0 ELSE 1 END, t.cidade_norm, l.razao_social`).all(cid, uf, uf);
  const map = new Map();
  for (const r of rows) {
    const k = `${r.uf}|${r.cidade_norm}`;
    if (!map.has(k)) map.set(k, { cidade: terrLabel(r), uf: r.uf, todo_estado: r.cidade_norm === WHOLE_UF, norm: r.cidade_norm, licensees: [] });
    map.get(k).licensees.push({ territory_id: r.id, id: r.licensee_id, name: r.licensee_name, status: r.status, status_label: STATUS[r.status] });
  }
  const all = [...map.values()];
  return all.map((c) => {
    const ativos = new Set(c.licensees.filter((x) => x.status === 'ativo').map((x) => x.id));
    // quem tem a UF inteira sobrepõe todas as cidades da UF (e vice-versa)
    const cobre = new Set(ativos);
    for (const o of all) if (o !== c && o.uf === c.uf && (o.todo_estado || c.todo_estado)) o.licensees.filter((x) => x.status === 'ativo').forEach((x) => cobre.add(x.id));
    const { norm: _n, ...out } = c;
    return { ...out, ativos: ativos.size, conflict: cobre.size > 1 && ativos.size > 0 };
  });
}
/** Todos os territórios, com quem tem cada cidade e o aviso de conflito (2+ licenças ativas na mesma cidade ou na UF inteira). */
export function listTerritories(cid, actor, { uf = '' } = {}) {
  viewer(actor);
  const list = territoryRows(cid, uf);
  return { list, conflicts: list.filter((c) => c.conflict).length, mode: territoryMode() };
}
/** Licenciados (fora o próprio) cujo território sobrepõe cidade/UF. Só os ativos e em prospecção interessam ao aviso. */
export function overlapsAt(cid, licenseeId, uf, cidadeNorm) {
  return db.prepare(`SELECT COALESCE(l2.nome_fantasia, l2.razao_social) AS name, l2.status, t.cidade, t.cidade_norm FROM lic_territories t JOIN lic_licensees l2 ON l2.id = t.licensee_id
    WHERE t.company_id = ? AND t.uf = ? AND t.status = 'ativo' AND t.licensee_id <> ? AND (t.cidade_norm = ? OR t.cidade_norm = '${WHOLE_UF}' OR ? = '${WHOLE_UF}') AND l2.status = 'ativo'`).all(cid, uf, Number(licenseeId) || 0, cidadeNorm, cidadeNorm);
}
/**
 * Inclui cidade(s) no território. Aceita uma cidade, várias (separadas por ";" ou quebra de linha) ou a UF inteira
 * (todo_estado = true). Exclusividade (opção 126) desligada: só avisa a sobreposição; ligada: recusa (409) quando outro
 * licenciado ATIVO já tem a cidade (ou a UF inteira), e nada é gravado.
 */
export function addTerritory(cid, actor, licenseeId, b = {}) {
  const u = manager(actor);
  const l = licRow(cid, licenseeId);
  const uf = String(b.uf || '').trim().toUpperCase();
  if (!UFS.includes(uf)) throw fail('UF_INVALIDA', 'UF inválida');
  const whole = b.todo_estado === true || b.todo_estado === 1 || ['1', 'true', 'on', 'sim'].includes(String(b.todo_estado || '').toLowerCase());
  const raw = Array.isArray(b.cidades) ? b.cidades : String(b.cidades ?? b.cidade ?? '').split(/[;\n]+/);
  const cidades = whole ? [WHOLE_UF_LABEL] : [...new Map(raw.map((c) => txt(c, 120)).filter(Boolean).map((c) => [norm(c), c])).values()];
  if (!cidades.length) throw fail('CIDADE_OBRIGATORIA', 'Informe a cidade');
  if (cidades.length > 200) throw fail('CIDADES_DEMAIS', 'Inclua no máximo 200 cidades por vez');
  const items = cidades.map((cidade) => ({ cidade, cn: whole ? WHOLE_UF : norm(cidade) }));
  for (const it of items) {
    if (db.prepare("SELECT 1 FROM lic_territories WHERE licensee_id = ? AND cidade_norm = ? AND uf = ? AND status = 'ativo'").get(l.id, it.cn, uf)) {
      throw fail('TERRITORIO_REPETIDO', whole ? 'A UF inteira já está no território deste licenciado' : `${it.cidade}/${uf} já está no território deste licenciado`);
    }
    it.others = overlapsAt(cid, l.id, uf, it.cn);
  }
  const mode = territoryMode();
  const blocked = items.filter((it) => it.others.length);
  if (mode === 'bloquear' && blocked.length) {
    audit(cid, who(u), 'licenciamento.territorio_bloqueado', 'lic_licensee', l.id, { uf, cidades: blocked.map((it) => it.cidade).slice(0, 20) });
    throw fail('TERRITORIO_EXCLUSIVO', `Exclusividade territorial ligada: ${blocked.map((it) => `${it.cidade}/${uf} sobrepõe o território de ${[...new Set(it.others.map((o) => o.name))].join(', ')} (ativo)`).join('; ')}. Nada foi incluído.`, 409);
  }
  const ins = db.prepare('INSERT INTO lic_territories (company_id, licensee_id, cidade, uf, cidade_norm, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const out = db.transaction(() => items.map((it) => {
    const id = Number(ins.run(cid, l.id, it.cidade, uf, it.cn, u.id, now()).lastInsertRowid);
    logEvent(l.id, u.id, `Território: + ${it.cidade}/${uf}`);
    audit(cid, who(u), 'licenciamento.territorio_incluido', 'lic_territory', id, { licensee_id: l.id, cidade: it.cidade, uf });
    const warnings = it.others.map((o) => `Conflito de território: ${it.cidade}/${uf} já é de ${o.name} (ativo${o.cidade_norm === WHOLE_UF ? ', UF inteira' : ''})${l.status === 'ativo' ? '' : ' — vale quando este licenciado for ativado'}`);
    return { id, cidade: it.cidade, uf, todo_estado: whole, warnings, conflict: it.others.length > 0 && l.status === 'ativo' };
  }))();
  const first = out[0];
  return { ...first, itens: out, warnings: out.flatMap((x) => x.warnings), conflict: out.some((x) => x.conflict) };
}
export function removeTerritory(cid, actor, territoryId) {
  const u = manager(actor);
  const t = db.prepare("SELECT * FROM lic_territories WHERE id = ? AND company_id = ? AND status = 'ativo'").get(Number(territoryId), cid);
  if (!t) throw notFound('Território não encontrado');
  db.prepare("UPDATE lic_territories SET status = 'removido', removed_by = ?, removed_at = ? WHERE id = ?").run(u.id, now(), t.id);
  logEvent(t.licensee_id, u.id, `Território: − ${terrLabel(t)}/${t.uf}`);
  audit(cid, who(u), 'licenciamento.territorio_removido', 'lic_territory', t.id, { licensee_id: t.licensee_id, cidade: t.cidade, uf: t.uf });
  return { ok: true };
}

// ========================================================================== DOCUMENTOS
export function addDocument(cid, actor, licenseeId, b = {}, file = null) {
  const u = manager(actor);
  const l = licRow(cid, licenseeId);
  const title = txt(b.title, 160);
  if (!title) throw fail('TITULO_OBRIGATORIO', 'Dê um título ao documento');
  const f = storeFile(file);
  if (!f) throw fail('ARQUIVO_OBRIGATORIO', 'Anexe o arquivo (PDF ou imagem)');
  const id = db.prepare('INSERT INTO lic_documents (company_id, licensee_id, title, file, file_name, mime, size, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, l.id, title, f.file, f.file_name, f.mime, f.size, u.id, now()).lastInsertRowid;
  logEvent(l.id, u.id, `Documento anexado: ${title}`);
  audit(cid, who(u), 'licenciamento.documento_anexado', 'lic_document', id, { licensee_id: l.id, mime: f.mime, size: f.size });
  return { id, title };
}
export function archiveDocument(cid, actor, docId) {
  const u = manager(actor);
  const d = db.prepare("SELECT * FROM lic_documents WHERE id = ? AND company_id = ? AND status = 'ativo'").get(Number(docId), cid);
  if (!d) throw notFound('Documento não encontrado');
  db.prepare("UPDATE lic_documents SET status = 'arquivado', archived_by = ?, archived_at = ? WHERE id = ?").run(u.id, now(), d.id);
  logEvent(d.licensee_id, u.id, `Documento arquivado: ${d.title}`);
  audit(cid, who(u), 'licenciamento.documento_arquivado', 'lic_document', d.id, { licensee_id: d.licensee_id });
  return { ok: true };
}
export function readDocument(cid, actor, docId) {
  const u = viewer(actor);
  const d = db.prepare('SELECT * FROM lic_documents WHERE id = ? AND company_id = ?').get(Number(docId), cid);
  if (!d) throw notFound('Documento não encontrado');
  audit(cid, who(u), 'licenciamento.documento_aberto', 'lic_document', d.id, null);
  return { buffer: readStored(d.file), mime: d.mime, name: d.file_name };
}

// ========================================================================== INDICADORES E RELATÓRIOS
/** Uso × limites por licenciado (somente leitura). */
export function indicators(cid, actor) {
  viewer(actor);
  const list = db.prepare("SELECT * FROM lic_licensees WHERE company_id = ? AND status IN ('ativo','suspenso') ORDER BY razao_social").all(cid).map((l) => {
    const plan = l.plan_id ? db.prepare('SELECT * FROM lic_plans WHERE id = ?').get(l.plan_id) : null;
    return { id: l.id, name: l.nome_fantasia || l.razao_social, status: l.status, status_label: STATUS[l.status], plan_name: plan?.name || null, modules: plan ? json(plan.modules, []).length : 0, limits: limitsOf(l, plan) };
  });
  return { list, over: list.filter((x) => x.limits.any_over).length, ...companySummary(cid) };
}
/**
 * Relatório do que SERIA devido por licenciado ativo, só com os valores que a SAL já definiu no plano.
 * Não gera cobrança, conta a receber nem lançamento: operação financeira é humana.
 * O royalty em % não é calculado: a base (sobre o quê) depende do contrato (P-22).
 */
export function royaltiesReport(cid, actor) {
  viewer(actor);
  const list = db.prepare("SELECT * FROM lic_licensees WHERE company_id = ? AND status = 'ativo' ORDER BY razao_social").all(cid).map((l) => {
    const plan = l.plan_id ? db.prepare('SELECT * FROM lic_plans WHERE id = ?').get(l.plan_id) : null;
    return {
      id: l.id, name: l.nome_fantasia || l.razao_social, plan_name: plan?.name || null,
      monthly_fee_cents: plan?.monthly_fee_cents ?? null, monthly_fee_text: money(plan?.monthly_fee_cents) || P22,
      royalty_text: plan ? planShape(plan).royalty_text : P22,
      defined: plan?.monthly_fee_cents != null,
    };
  });
  const defined = list.filter((x) => x.defined);
  return {
    list,
    total_monthly_cents: defined.length ? defined.reduce((s, x) => s + x.monthly_fee_cents, 0) : null,
    pending_values: list.length - defined.length,
    note: 'Relatório apenas informativo: nenhuma cobrança é gerada. Valores, royalties e base de cálculo dependem da definição do modelo comercial pela SAL.',
  };
}
/** Contadores (sem dados pessoais). O Lion pode consultar, e só os da matriz. */
export function companySummary(cid) {
  const c = (sql, ...a) => db.prepare(sql).pluck().get(cid, ...a);
  const base = { licenciados: 0, ativos: 0, prospeccao: 0, suspensos: 0, encerrados: 0, planos: 0, conflitos_territorio: 0, acima_do_limite: 0, contratos_vencidos: 0 };
  if (!has('lic_licensees')) return base;
  const conflitos = territoryRows(cid).filter((r) => r.conflict).length; // 126: inclui a UF inteira
  const over = db.prepare("SELECT * FROM lic_licensees WHERE company_id = ? AND status IN ('ativo','suspenso')").all(cid)
    .filter((l) => limitsOf(l, l.plan_id ? db.prepare('SELECT * FROM lic_plans WHERE id = ?').get(l.plan_id) : null).any_over).length;
  return {
    licenciados: c('SELECT COUNT(*) FROM lic_licensees WHERE company_id = ?'),
    ativos: c("SELECT COUNT(*) FROM lic_licensees WHERE company_id = ? AND status = 'ativo'"),
    prospeccao: c("SELECT COUNT(*) FROM lic_licensees WHERE company_id = ? AND status = 'prospeccao'"),
    suspensos: c("SELECT COUNT(*) FROM lic_licensees WHERE company_id = ? AND status = 'suspenso'"),
    encerrados: c("SELECT COUNT(*) FROM lic_licensees WHERE company_id = ? AND status = 'encerrado'"),
    planos: c("SELECT COUNT(*) FROM lic_plans WHERE company_id = ? AND status = 'ativo'"),
    conflitos_territorio: conflitos,
    acima_do_limite: over,
    contratos_vencidos: c("SELECT COUNT(*) FROM lic_licensees WHERE company_id = ? AND status = 'ativo' AND contract_end IS NOT NULL AND contract_end < ?", today()),
  };
}
export function summary(cid, actor) {
  if (actor?.type === 'lion') {
    if (Number(cid) !== MATRIZ) throw new PermissionError('O licenciamento é exclusivo da matriz (SAL)');
    return companySummary(cid);
  }
  viewer(actor);
  return companySummary(cid);
}
export function meta(cid, actor) {
  viewer(actor);
  return {
    status: STATUS, modules: MODULES, ufs: UFS, p22: P22, today: today(),
    limit_modes: LIMIT_MODES, terr_modes: TERR_MODES, territory_mode: territoryMode(), whole_uf_label: WHOLE_UF_LABEL, // 126
    can_manage: isManager(actor),
    plans: db.prepare("SELECT id, name, status FROM lic_plans WHERE company_id = ? ORDER BY status, name").all(cid),
  };
}

// ========================================================================== ROTAS
export function licenciamentoRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  // Os dados do licenciamento são sempre da matriz; quem não é da matriz é barrado em human().
  const cid = () => MATRIZ;
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 400);
      if (status >= 500 || !err.code) console.error('Licenciamento:', err.message);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => ({ ...(req.body || {}) });
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  const small = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOC, files: 1 } });
  const up = (req, res, next) => small.single('file')(req, res, (err) => {
    if (err) return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Arquivo grande demais' : err.message, code: err.code || null });
    return next();
  });
  const send = (fn) => (req, res) => {
    try {
      const f = fn(req);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.view === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name || 'arquivo')}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff' });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 404).json({ error: err.message, code: err.code || null }); }
  };
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  r.get('/indicadores', auth, wrap((req) => indicators(cid(req), actor(req))));
  r.get('/royalties', auth, wrap((req) => royaltiesReport(cid(req), actor(req))));
  // planos
  r.get('/planos', auth, wrap((req) => ({ list: listPlans(cid(req), actor(req), qs(req)) })));
  r.post('/planos', auth, wrap((req) => createPlan(cid(req), actor(req), b(req))));
  r.put('/planos/:id', auth, wrap((req) => updatePlan(cid(req), actor(req), req.params.id, b(req))));
  r.post('/planos/:id/arquivar', auth, wrap((req) => archivePlan(cid(req), actor(req), req.params.id)));
  // licenciados
  r.get('/licenciados', auth, wrap((req) => ({ list: listLicensees(cid(req), actor(req), qs(req)) })));
  r.post('/licenciados', auth, wrap((req) => createLicensee(cid(req), actor(req), b(req))));
  r.get('/licenciados/:id', auth, wrap((req) => licenseeDetail(cid(req), actor(req), req.params.id)));
  r.put('/licenciados/:id', auth, wrap((req) => updateLicensee(cid(req), actor(req), req.params.id, b(req))));
  r.post('/licenciados/:id/situacao', auth, wrap((req) => setStatus(cid(req), actor(req), req.params.id, b(req))));
  r.post('/licenciados/:id/territorios', auth, wrap((req) => addTerritory(cid(req), actor(req), req.params.id, b(req))));
  r.post('/licenciados/:id/documentos', auth, up, wrap((req) => addDocument(cid(req), actor(req), req.params.id, b(req), req.file)));
  // territórios e documentos
  r.get('/territorios', auth, wrap((req) => listTerritories(cid(req), actor(req), qs(req))));
  r.post('/territorios/:id/remover', auth, wrap((req) => removeTerritory(cid(req), actor(req), req.params.id)));
  r.post('/documentos/:id/arquivar', auth, wrap((req) => archiveDocument(cid(req), actor(req), req.params.id)));
  r.get('/documentos/:id/arquivo', auth, send((req) => readDocument(cid(req), actor(req), req.params.id)));
  return r;
}
