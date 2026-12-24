// ---------------------------------------------------------------------------
// Qualidade e treinamento (Missão M21).
//  MATERIAIS (qa_materials): texto, link ou arquivo (PDF ou vídeo curto MP4/WebM, cifrado em DATA_DIR/qualidade),
//    por setor (departments) e/ou cargo (o "cargo" do colaborador no RH), com VERSÃO e DATA DE REVISÃO. Mudar o
//    conteúdo (texto, link, arquivo ou questionário) gera versão nova (cópia guardada em qa_material_versions) e quem
//    já tinha concluído precisa rever. Questionário simples opcional (múltipla escolha) com nota mínima em %.
//  TRILHAS (qa_tracks): sequência de materiais por setor/cargo, obrigatória ou opcional, com prazo em dias.
//    O prazo conta da ADMISSÃO no RH quando o usuário do sistema está ligado a um colaborador ativo (hr_employees
//    .user_id) — ou da criação da trilha, se ela for posterior à admissão. Sem esse vínculo, o setor vem dos setores
//    do usuário (user_departments), não há cargo e o prazo conta da criação da trilha.
//  REGISTRO DE CAPACITAÇÃO (qa_completions): quem concluiu qual versão de qual material e quando, com a confirmação
//    "li e entendi" e, se houver questionário, a nota (tentativas reprovadas também ficam registradas). Cada pessoa
//    só conclui por SI MESMA (o usuário vem da sessão; ninguém conclui por outro, nem o Lion).
//    TREINAMENTOS EXTERNOS/PRESENCIAIS (qa_external): lançados pelo gestor, com carga horária, certificado anexado
//    (cifrado), validade e aviso de vencimento (30 dias). Nenhum curso ou norma vem pré-cadastrado.
//  QUALIDADE: POPs versionados (qa_pops + qa_pop_versions) com ACEITE obrigatório de cada versão nova
//    (qa_pop_acks) pelas pessoas do setor do POP (ou de todos, se o POP não tiver setor). NÃO CONFORMIDADES
//    (qa_nonconformities + qa_nc_events): descrição, setor, origem, gravidade, responsável, ação corretiva, prazo,
//    verificação de eficácia e tarefa opcional em src/tarefas.js. INDICADORES: % de trilhas obrigatórias concluídas
//    por setor, treinamentos vencendo em 30 dias, não conformidades abertas/atrasadas.
//  PERMISSÕES: qualidade.ver (ver tudo da equipe) e qualidade.gerenciar (cadastrar e alterar; só pessoas).
//    Todo usuário logado vê os materiais ativos, as próprias trilhas e registros, conclui os próprios treinamentos
//    e aceita os POPs. O Lion só CONSULTA (lista de materiais e contadores); nunca conclui, aceita nem altera.
//  Nada é apagado: material, trilha, registro externo e POP são ARQUIVADOS; não conformidade é cancelada.
//  AVISO ATIVO (066, qa_notices): treinamento vencendo/vencido, trilha atrasada, POP pendente e NC atrasada, mais resumo
//    diário para quem gerencia. Desligado por padrão; notificação interna/Web Push e, à parte, WhatsApp/e-mail. Uma vez
//    por caso e canal, só em horário comercial de Cuiabá, nunca "enviado" sem canal configurado.
//  CERTIFICADO (066, qa_certificates): material concluído ou trilha completa, página imprimível com código de
//    verificação (hash); só a própria pessoa ou quem gerencia emite.
// Documentação: docs/QUALIDADE.md
// ---------------------------------------------------------------------------
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from './db.js';
import { comTeto, levarTeto, comLista } from './core/lista-teto.js'; // 219 (P-215a): listas com teto informam o total
import { migration } from './core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from './core/tenancy.js';
import { isoDate, isEmail, normPhone, ValidationError } from './core/validate.js';
import { PermissionError, can } from './core/permissions.js';
import { encrypt, decrypt, sniffMime } from './crm/documents.js';
import { createTask } from './tarefas.js';
import { getSender as getWhatsappSender } from './avisos.js';
import { mailConfigured, sendMail } from './core/mailer.js';
import { setoresDaEmpresa, setorPertence } from './core/setores-empresa.js'; // 154; 210
import { contemSemAcento } from './core/sem-acento.js'; // 220 (P-219d): procura sem acento (função crm_norm)

migration('061_qualidade_treinamento', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS qa_materials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    kind TEXT NOT NULL,                         -- texto | link | arquivo
    body TEXT,                                  -- conteúdo (texto) ou descrição (link/arquivo)
    url TEXT,                                   -- link (http/https)
    file TEXT, file_name TEXT, mime TEXT, size INTEGER,   -- arquivo cifrado (PDF ou vídeo curto)
    department_id INTEGER,                      -- setor (departments); NULL = todos
    role_title TEXT,                            -- cargo (como no RH); NULL = todos
    version INTEGER NOT NULL DEFAULT 1,
    revised_at TEXT NOT NULL,                   -- data da revisão da versão atual (AAAA-MM-DD)
    quiz TEXT,                                  -- JSON [{q, options[], answer}] ou NULL
    min_score INTEGER,                          -- nota mínima (%) quando há questionário
    status TEXT NOT NULL DEFAULT 'ativo',       -- ativo | arquivado
    archived_by INTEGER, archived_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_qa_mat ON qa_materials(company_id, status);
  CREATE TABLE IF NOT EXISTS qa_material_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    material_id INTEGER NOT NULL REFERENCES qa_materials(id),
    version INTEGER NOT NULL,
    title TEXT, body TEXT, url TEXT, file TEXT, file_name TEXT, mime TEXT, size INTEGER, quiz TEXT, min_score INTEGER,
    revised_at TEXT NOT NULL, change_note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL,
    UNIQUE (material_id, version)
  );
  CREATE TABLE IF NOT EXISTS qa_tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    department_id INTEGER,                      -- NULL = todos os setores
    role_title TEXT,                            -- NULL = todos os cargos
    mandatory INTEGER NOT NULL DEFAULT 1,
    deadline_days INTEGER,                      -- prazo em dias (da admissão ou da criação da trilha)
    items TEXT NOT NULL DEFAULT '[]',           -- JSON: ids dos materiais, em ordem
    status TEXT NOT NULL DEFAULT 'ativo',       -- ativo | arquivado
    archived_by INTEGER, archived_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_qa_tracks ON qa_tracks(company_id, status);
  CREATE TABLE IF NOT EXISTS qa_completions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    material_id INTEGER NOT NULL REFERENCES qa_materials(id),
    material_version INTEGER NOT NULL,
    track_id INTEGER,
    acknowledged INTEGER NOT NULL DEFAULT 0,    -- "li e entendi"
    score INTEGER,                              -- nota (%) se houver questionário
    passed INTEGER NOT NULL DEFAULT 0,          -- 1 = concluído; 0 = tentativa reprovada
    answers TEXT,                               -- JSON das respostas marcadas
    completed_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_qa_comp_user ON qa_completions(company_id, user_id, material_id);
  CREATE INDEX IF NOT EXISTS idx_qa_comp_mat ON qa_completions(company_id, material_id);
  CREATE TABLE IF NOT EXISTS qa_external (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    user_id INTEGER,                            -- usuário do sistema (opcional)
    employee_id INTEGER,                        -- colaborador do RH (opcional)
    person_name TEXT NOT NULL,
    title TEXT NOT NULL,                        -- nome do treinamento (digitado pela equipe)
    provider TEXT,                              -- instituição/instrutor
    modality TEXT NOT NULL DEFAULT 'presencial',-- presencial | externo | online
    hours REAL,
    done_at TEXT NOT NULL,                      -- data de realização
    expires_at TEXT,                            -- validade do certificado
    note TEXT,
    file TEXT, file_name TEXT, mime TEXT, size INTEGER,   -- certificado cifrado
    status TEXT NOT NULL DEFAULT 'ativo',       -- ativo | arquivado
    archived_by INTEGER, archived_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_qa_ext ON qa_external(company_id, status, expires_at);
  CREATE TABLE IF NOT EXISTS qa_pops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    code TEXT,
    title TEXT NOT NULL,
    department_id INTEGER,                      -- NULL = todos aceitam
    current_version INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'ativo',       -- ativo | arquivado
    archived_by INTEGER, archived_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_qa_pops ON qa_pops(company_id, status);
  CREATE TABLE IF NOT EXISTS qa_pop_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    pop_id INTEGER NOT NULL REFERENCES qa_pops(id),
    version INTEGER NOT NULL,
    body TEXT,
    file TEXT, file_name TEXT, mime TEXT, size INTEGER,
    change_note TEXT,
    effective_at TEXT NOT NULL,                 -- vigência (AAAA-MM-DD)
    published_by INTEGER, published_at INTEGER NOT NULL,
    UNIQUE (pop_id, version)
  );
  CREATE TABLE IF NOT EXISTS qa_pop_acks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    pop_id INTEGER NOT NULL REFERENCES qa_pops(id),
    version INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    at INTEGER NOT NULL,
    UNIQUE (pop_id, version, user_id)
  );
  CREATE TABLE IF NOT EXISTS qa_nonconformities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    department_id INTEGER,
    origin TEXT NOT NULL,                       -- reclamacao_cliente | auditoria | interna
    severity TEXT NOT NULL,                     -- baixa | media | alta | critica
    responsible_id INTEGER,
    corrective_action TEXT,
    due_date TEXT,
    status TEXT NOT NULL DEFAULT 'aberta',      -- aberta | em_tratamento | aguardando_eficacia | encerrada | cancelada
    effectiveness TEXT,                         -- eficaz | ineficaz (verificação de eficácia)
    effectiveness_note TEXT,
    verified_by INTEGER, verified_at INTEGER,
    task_id INTEGER,
    closed_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_qa_nc ON qa_nonconformities(company_id, status, due_date);
  CREATE TABLE IF NOT EXISTS qa_nc_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nc_id INTEGER NOT NULL REFERENCES qa_nonconformities(id),
    user_id INTEGER, body TEXT NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_qa_nc_events ON qa_nc_events(nc_id);`);
});

// Aviso ativo (notificação interna/Web Push, WhatsApp e e-mail opcionais) e certificado dos treinamentos internos.
migration('066_qualidade_avisos', (d) => {
  const hasCol = (t, c) => d.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
  if (!hasCol('qa_materials', 'hours')) d.exec('ALTER TABLE qa_materials ADD COLUMN hours REAL');   // carga horária (opcional)
  if (!hasCol('qa_tracks', 'hours')) d.exec('ALTER TABLE qa_tracks ADD COLUMN hours REAL');         // carga horária (opcional)
  d.exec(`
  CREATE TABLE IF NOT EXISTS qa_notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,                   -- quem recebe
    kind TEXT NOT NULL,                         -- treinamento_vence_30 | _7 | _hoje | treinamento_vencido | trilha_atrasada | pop_pendente | nc_atrasada | resumo_diario
    ref TEXT NOT NULL,                          -- o caso (ex.: ext:12:2027-01-15): impede avisar de novo
    channel TEXT NOT NULL,                      -- app (notificação interna + Web Push) | whatsapp | email
    title TEXT, body TEXT,
    status TEXT NOT NULL DEFAULT 'enviando',    -- enviando | enviado | registrado | falhou | pulado
    pushed INTEGER NOT NULL DEFAULT 0,          -- app: 1 = foi para o Web Push de algum aparelho da pessoa
    error TEXT,
    created_at INTEGER NOT NULL, sent_at INTEGER,
    UNIQUE (company_id, user_id, kind, ref, channel)
  );
  CREATE INDEX IF NOT EXISTS idx_qa_notices_user ON qa_notices(company_id, user_id, channel, id);
  CREATE TABLE IF NOT EXISTS qa_certificates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    code TEXT NOT NULL UNIQUE,                  -- código de verificação (início do hash, em grupos)
    hash TEXT NOT NULL,                         -- sha256 dos dados do certificado + salt
    salt TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                         -- material | trilha
    ref_id INTEGER NOT NULL,                    -- qa_materials.id ou qa_tracks.id
    version_key TEXT NOT NULL,                  -- versão concluída (material) ou assinatura das versões (trilha)
    version_label TEXT,
    person_name TEXT NOT NULL, title TEXT NOT NULL, hours REAL,
    completed_at INTEGER NOT NULL,
    entity_razao TEXT, entity_cnpj TEXT,
    issued_by INTEGER, issued_at INTEGER NOT NULL,
    UNIQUE (company_id, user_id, kind, ref_id, version_key)
  );`);
});

// ========================================================================== CONSTANTES
export const KINDS = { texto: 'Texto', link: 'Link', arquivo: 'Arquivo (PDF ou vídeo curto)' };
export const MODALITIES = { presencial: 'Presencial', externo: 'Externo (outra instituição)', online: 'On-line (fora do sistema)' };
export const ORIGINS = { reclamacao_cliente: 'Reclamação de cliente', auditoria: 'Auditoria', interna: 'Interna' };
export const SEVERITIES = { baixa: 'Baixa', media: 'Média', alta: 'Alta', critica: 'Crítica' };
export const NC_STATUS = { aberta: 'Aberta', em_tratamento: 'Em tratamento', aguardando_eficacia: 'Aguardando verificação de eficácia', encerrada: 'Encerrada (eficaz)', cancelada: 'Cancelada' };
export const NC_OPEN = ['aberta', 'em_tratamento', 'aguardando_eficacia'];
export const TRACK_STATUS = { concluida: 'Concluída', atrasada: 'Atrasada', em_andamento: 'Em andamento', nao_iniciada: 'Não iniciada', sem_materiais: 'Sem materiais' };
export const EXPIRING_DAYS = 30;
const DIR = path.join(DATA_DIR, 'qualidade');
export const MAX_VIDEO = 40 * 1024 * 1024;     // vídeo curto
const MAX_DOC = 10 * 1024 * 1024;              // PDF, imagem do certificado
const MAX_QUESTIONS = 30;
const DOC_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const VIDEO_MIMES = ['video/mp4', 'video/webm'];

const now = () => Math.floor(Date.now() / 1000);
/** Data de hoje em Cuiabá (UTC−4), AAAA-MM-DD. */
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const tsDate = (ts) => today(ts * 1000);
export const addDays = (iso, n) => { const dt = new Date(`${iso}T12:00:00Z`); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); };
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const notFound = (msg) => fail('NAO_ENCONTRADO', msg, 404);
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 20000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const json = (v, fb = null) => { try { return JSON.parse(v ?? 'null') ?? fb; } catch { return fb; } };
const dateOr = (v, label, fallback = null) => { if (v === '' || v == null) return fallback; const x = isoDate(v); if (!x) throw fail('DATA_INVALIDA', `${label}: data inválida`); return x; };
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
export const ncCode = (id) => `NC-${String(id).padStart(4, '0')}`;
export const popCode = (id) => `POP-${String(id).padStart(3, '0')}`;
const deptName = (id) => (id ? db.prepare('SELECT name FROM departments WHERE id = ?').pluck().get(id) || null : null);
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || null : null);

// ========================================================================== QUEM PODE
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe fazem isto. O Lion apenas consulta materiais e indicadores; nunca conclui treinamentos nem aceita POPs por ninguém.');
  return actor.user;
}
const isViewer = (actor) => actor?.type === 'user' && (can(actor, 'qualidade.ver') || can(actor, 'qualidade.gerenciar'));
const isManager = (actor) => actor?.type === 'user' && can(actor, 'qualidade.gerenciar');
function viewer(actor) {
  const u = human(actor);
  if (!isViewer(actor)) throw new PermissionError('Sem permissão: ver os registros da equipe na Qualidade (precisa de "Qualidade: ver")');
  return u;
}
function manager(actor) {
  const u = human(actor);
  if (!isManager(actor)) throw new PermissionError('Sem permissão: cadastrar e alterar na Qualidade e treinamento (precisa de "Qualidade: gerenciar")');
  return u;
}
/** Leitura que o Lion também pode fazer (só consulta). */
function reader(actor) {
  if (actor?.type === 'lion') return null;
  return human(actor);
}
const who = (u) => ({ type: 'user', id: u.id });

// ========================================================================== ARQUIVOS (cifrados)
function sniff(buf) {
  const m = sniffMime(buf);
  if (m) return m;
  if (buf.length >= 12 && buf.subarray(4, 8).toString() === 'ftyp') return 'video/mp4';
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'video/webm';
  return null;
}
function storeFile(file, prefix, { video = false, images = true } = {}) {
  if (!file?.buffer?.length) return null;
  const mime = sniff(file.buffer);
  const ok = [...(images ? DOC_MIMES : ['application/pdf']), ...(video ? VIDEO_MIMES : [])];
  if (!ok.includes(mime)) throw fail('ARQUIVO_INVALIDO', video ? 'Envie PDF ou vídeo curto (MP4 ou WebM)' : images ? 'Envie PDF ou imagem (JPG, PNG ou WEBP)' : 'Envie um PDF');
  const max = VIDEO_MIMES.includes(mime) ? MAX_VIDEO : MAX_DOC;
  if (file.buffer.length > max) throw fail('ARQUIVO_GRANDE', `O arquivo passa de ${max / 1024 / 1024} MB`);
  fs.mkdirSync(DIR, { recursive: true });
  const name = `${prefix}-${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `qualidade:${name}`));
  return { file: name, file_name: txt(file.originalname, 120) || (mime === 'application/pdf' ? 'documento.pdf' : 'arquivo'), mime, size: file.buffer.length };
}
function readStored(name) {
  const full = path.join(DIR, path.basename(name));
  if (!fs.existsSync(full)) throw notFound('Arquivo não encontrado');
  return decrypt(fs.readFileSync(full), `qualidade:${path.basename(name)}`);
}

// ========================================================================== PERFIL DA PESSOA (setor, cargo, admissão)
/**
 * Setor, cargo e admissão de um usuário. Com vínculo no RH (colaborador ativo com user_id), vêm do RH.
 * Sem vínculo: setores do atendimento (user_departments), sem cargo e sem admissão.
 */
export function profileOf(cid, userId) {
  const u = db.prepare('SELECT id, name, active FROM users WHERE id = ? AND company_id = ?').get(Number(userId), cid);
  if (!u) return null;
  const emp = has('hr_employees') ? db.prepare("SELECT id, name, department_id, role_title, admission_date FROM hr_employees WHERE company_id = ? AND user_id = ? AND status = 'ativo'").get(cid, u.id) : null;
  const depts = emp?.department_id ? [emp.department_id] : db.prepare('SELECT department_id FROM user_departments WHERE user_id = ?').pluck().all(u.id);
  return { user_id: u.id, name: u.name, active: !!u.active, employee_id: emp?.id || null, linked: !!emp, department_ids: depts, role_title: emp?.role_title || null, admission_date: emp?.admission_date || null };
}
const applies = (item, p) => (!item.department_id || p.department_ids.includes(item.department_id)) && (!item.role_title || norm(item.role_title) === norm(p.role_title));

// ========================================================================== MATERIAIS
function parseQuiz(v) {
  if (v === '' || v == null) return null;
  const list = typeof v === 'string' ? json(v, null) : v;
  if (!Array.isArray(list)) throw fail('QUESTIONARIO', 'Questionário inválido');
  if (!list.length) return null;
  if (list.length > MAX_QUESTIONS) throw fail('QUESTIONARIO', `No máximo ${MAX_QUESTIONS} perguntas`);
  return list.map((x, i) => {
    const q = txt(x?.q, 500);
    const options = (Array.isArray(x?.options) ? x.options : []).map((o) => txt(o, 300)).filter(Boolean).slice(0, 8);
    const answer = Number(x?.answer);
    if (!q) throw fail('QUESTIONARIO', `Pergunta ${i + 1}: escreva a pergunta`);
    if (options.length < 2) throw fail('QUESTIONARIO', `Pergunta ${i + 1}: informe pelo menos 2 alternativas`);
    if (!Number.isInteger(answer) || answer < 0 || answer >= options.length) throw fail('QUESTIONARIO', `Pergunta ${i + 1}: marque a alternativa correta`);
    return { q, options, answer };
  });
}
/** Carga horária opcional (horas, aceita vírgula). Vazio = não informada. */
function cleanHours(v) {
  if (v === '' || v == null) return null;
  const h = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(h) || h <= 0 || h > 2000) throw fail('CARGA', 'Carga horária inválida (em horas, ex.: 2 ou 1,5)');
  return Math.round(h * 100) / 100;
}
function cleanDept(v, cid) {
  if (v === '' || v == null) return null;
  const id = Number(v);
  if (!setorPertence(cid, id)) throw fail('SETOR', 'Setor não encontrado'); // 210: setor de outra empresa = não encontrado
  return id;
}
function cleanUrl(v) {
  const s = txt(v, 1000);
  if (!s) return null;
  let u;
  try { u = new URL(s); } catch { throw fail('LINK', 'Link inválido (comece com https://)'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw fail('LINK', 'Link inválido (use http:// ou https://)');
  return u.toString();
}
function matRow(cid, id) {
  const m = db.prepare('SELECT * FROM qa_materials WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!m) throw notFound('Material não encontrado');
  return m;
}
/** Material para a tela. O gabarito do questionário só vai para quem gerencia. */
function matShape(m, actor) {
  const quiz = json(m.quiz, null);
  const full = isManager(actor);
  const out = {
    id: m.id, title: m.title, kind: m.kind, kind_label: KINDS[m.kind], body: m.body, url: m.url,
    has_file: !!m.file, file_name: m.file_name, mime: m.mime, size: m.size, is_video: VIDEO_MIMES.includes(m.mime),
    department_id: m.department_id, department_name: deptName(m.department_id), role_title: m.role_title,
    version: m.version, revised_at: m.revised_at, status: m.status, min_score: m.min_score, hours: m.hours ?? null,
    questions: quiz ? quiz.length : 0,
    quiz: quiz ? quiz.map((x) => (full ? x : { q: x.q, options: x.options })) : null,
    created_at: m.created_at, updated_at: m.updated_at,
  };
  return out;
}
const CONTENT = ['body', 'url', 'file', 'quiz', 'min_score'];
function snapshot(m, userId, note) {
  db.prepare(`INSERT OR IGNORE INTO qa_material_versions (company_id, material_id, version, title, body, url, file, file_name, mime, size, quiz, min_score, revised_at, change_note, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(m.company_id, m.id, m.version, m.title, m.body, m.url, m.file, m.file_name, m.mime, m.size, m.quiz, m.min_score, m.revised_at, note || null, userId, now());
}
function cleanMaterial(b, cur = {}, cid = null) {
  const v = {};
  if (!cur.id || b.title !== undefined) { v.title = txt(b.title, 200); if (!v.title || v.title.length < 3) throw fail('TITULO', 'Dê um título ao material (3 letras ou mais)'); }
  if (!cur.id) { if (!KINDS[b.kind]) throw fail('TIPO', 'Escolha o tipo: texto, link ou arquivo'); v.kind = b.kind; }
  if (b.body !== undefined) v.body = longTxt(b.body);
  if (b.url !== undefined) v.url = cleanUrl(b.url);
  if (b.department_id !== undefined) v.department_id = cleanDept(b.department_id, cid);
  if (b.role_title !== undefined) v.role_title = txt(b.role_title, 120);
  if (b.hours !== undefined) v.hours = cleanHours(b.hours); // carga horária não muda a versão
  if (b.quiz !== undefined) v.quiz = parseQuiz(b.quiz);
  if (b.min_score !== undefined) v.min_score = b.min_score === '' || b.min_score == null ? null : Number(b.min_score);
  if (v.quiz !== undefined) v.quiz = v.quiz ? JSON.stringify(v.quiz) : null;
  const m = { ...cur, ...v };
  if (m.quiz) {
    if (!Number.isInteger(m.min_score) || m.min_score < 1 || m.min_score > 100) throw fail('NOTA_MINIMA', 'Com questionário, informe a nota mínima para aprovação (1 a 100%)');
  } else v.min_score = null;
  return v;
}
export function listMaterials(cid, actor, { q = '', status = 'ativo', department_id = '' } = {}) {
  reader(actor);
  const where = ['company_id = ?']; const args = [cid];
  if (status === 'arquivado' && isManager(actor)) where.push("status = 'arquivado'");
  else if (!(status === 'todos' && isManager(actor))) where.push("status = 'ativo'");
  if (department_id) { where.push('department_id = ?'); args.push(Number(department_id)); }
  if (q) { const sa = contemSemAcento(['title', 'body', 'role_title'], q); where.push(`(title LIKE ? OR body LIKE ? OR role_title LIKE ? OR ${sa.sql})`); args.push(`%${q}%`, `%${q}%`, `%${q}%`, ...sa.args); } // 220 (P-219d): sem acento
  return db.prepare(`SELECT * FROM qa_materials WHERE ${where.join(' AND ')} ORDER BY title, id`).all(...args).map((m) => matShape(m, actor));
}
export function materialDetail(cid, actor, id) {
  const u = human(actor);
  const m = matRow(cid, id);
  if (m.status !== 'ativo' && !isManager(actor)) throw notFound('Material não encontrado');
  const out = matShape(m, actor);
  out.my_completion = db.prepare('SELECT material_version, score, passed, completed_at FROM qa_completions WHERE company_id = ? AND user_id = ? AND material_id = ? ORDER BY id DESC LIMIT 1').get(cid, u.id, m.id) || null;
  out.done_current = !!db.prepare('SELECT 1 FROM qa_completions WHERE company_id = ? AND user_id = ? AND material_id = ? AND material_version = ? AND passed = 1').get(cid, u.id, m.id, m.version);
  if (isManager(actor)) out.versions = db.prepare('SELECT v.version, v.revised_at, v.change_note, v.created_at, us.name AS user_name FROM qa_material_versions v LEFT JOIN users us ON us.id = v.created_by WHERE v.material_id = ? ORDER BY v.version DESC').all(m.id);
  return out;
}
export function createMaterial(cid, actor, b = {}, file = null) {
  const u = manager(actor);
  const v = cleanMaterial(b, {}, cid);
  const f = storeFile(file, 'mat', { video: true, images: false });
  if (v.kind === 'texto' && !v.body) throw fail('CONTEUDO', 'Escreva o conteúdo do material');
  if (v.kind === 'link' && !v.url) throw fail('LINK', 'Informe o link');
  if (v.kind === 'arquivo' && !f) throw fail('ARQUIVO', 'Anexe o PDF ou o vídeo');
  const t = now();
  const cols = { company_id: cid, ...v, ...(f || {}), version: 1, revised_at: dateOr(b.revised_at, 'Data de revisão', today()), created_by: u.id, created_at: t, updated_at: t };
  const keys = Object.keys(cols);
  const id = Number(db.prepare(`INSERT INTO qa_materials (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
  snapshot(matRow(cid, id), u.id, 'Primeira versão');
  audit(cid, who(u), 'qualidade.material_criado', 'qa_material', id, { tipo: v.kind, setor: v.department_id ?? null, cargo: v.role_title ?? null, questionario: !!v.quiz, arquivo: !!f });
  return materialDetail(cid, actor, id);
}
/** Alterar. Mudança de conteúdo (texto, link, arquivo, questionário, nota) gera versão nova e data de revisão. */
export function updateMaterial(cid, actor, id, b = {}, file = null) {
  const u = manager(actor);
  const m = matRow(cid, id);
  if (m.status !== 'ativo') throw fail('ARQUIVADO', 'Material arquivado', 409);
  const v = cleanMaterial(b, m, cid);
  const f = storeFile(file, 'mat', { video: true, images: false });
  if (f) Object.assign(v, f); // o arquivo anterior continua guardado (versões antigas)
  const changed = Object.keys(v).filter((k) => (m[k] ?? null) !== (v[k] ?? null));
  const merged = { ...m, ...v };
  if (merged.kind === 'texto' && !merged.body) throw fail('CONTEUDO', 'Escreva o conteúdo do material');
  if (merged.kind === 'link' && !merged.url) throw fail('LINK', 'Informe o link');
  const bump = changed.some((k) => CONTENT.includes(k)) || truthy(b.nova_versao);
  if (!changed.length && !bump) return materialDetail(cid, actor, m.id);
  const sets = changed.map((k) => `${k} = ?`); const args = changed.map((k) => v[k] ?? null);
  if (bump) { sets.push('version = ?', 'revised_at = ?'); args.push(m.version + 1, dateOr(b.revised_at, 'Data de revisão', today())); }
  sets.push('updated_at = ?'); args.push(now());
  db.prepare(`UPDATE qa_materials SET ${sets.join(', ')} WHERE id = ?`).run(...args, m.id);
  if (bump) snapshot(matRow(cid, m.id), u.id, txt(b.change_note, 500));
  audit(cid, who(u), bump ? 'qualidade.material_nova_versao' : 'qualidade.material_alterado', 'qa_material', m.id, { campos: changed.filter((k) => !['file_name', 'mime', 'size'].includes(k)), versao: bump ? m.version + 1 : m.version });
  return materialDetail(cid, actor, m.id);
}
export function archiveMaterial(cid, actor, id) {
  const u = manager(actor);
  const m = matRow(cid, id);
  if (m.status === 'arquivado') return materialDetail(cid, actor, m.id);
  db.prepare("UPDATE qa_materials SET status = 'arquivado', archived_by = ?, archived_at = ?, updated_at = ? WHERE id = ?").run(u.id, now(), now(), m.id);
  audit(cid, who(u), 'qualidade.material_arquivado', 'qa_material', m.id, null);
  return materialDetail(cid, actor, m.id);
}
export function reactivateMaterial(cid, actor, id) {
  const u = manager(actor);
  const m = matRow(cid, id);
  db.prepare("UPDATE qa_materials SET status = 'ativo', archived_by = NULL, archived_at = NULL, updated_at = ? WHERE id = ?").run(now(), m.id);
  audit(cid, who(u), 'qualidade.material_reativado', 'qa_material', m.id, null);
  return materialDetail(cid, actor, m.id);
}
export function readMaterialFile(cid, actor, id) {
  human(actor);
  const m = matRow(cid, id);
  if (m.status !== 'ativo' && !isManager(actor)) throw notFound('Material não encontrado');
  if (!m.file) throw notFound('Este material não tem arquivo');
  return { buffer: readStored(m.file), name: m.file_name, mime: m.mime };
}

// ========================================================================== CONCLUSÃO (cada um por si)
/**
 * Conclui um material para o PRÓPRIO usuário da sessão: exige "li e entendi" e, se houver questionário, a nota
 * mínima. Tentativa reprovada fica registrada (passed = 0). Não existe forma de concluir por outra pessoa.
 */
export function completeMaterial(cid, actor, id, b = {}) {
  const u = human(actor);
  const m = matRow(cid, id);
  if (m.status !== 'ativo') throw fail('ARQUIVADO', 'Material arquivado', 409);
  if (!truthy(b.ack)) throw fail('CONFIRMACAO', 'Marque "Li e entendi" para concluir');
  const quiz = json(m.quiz, null);
  let score = null; let answers = null;
  if (quiz) {
    const given = Array.isArray(b.answers) ? b.answers : [];
    if (given.length !== quiz.length || given.some((a) => a === '' || a == null)) throw fail('RESPOSTAS', 'Responda todas as perguntas do questionário');
    answers = given.map(Number);
    const right = quiz.filter((x, i) => answers[i] === x.answer).length;
    score = Math.round((right / quiz.length) * 100);
  }
  const passed = !quiz || score >= m.min_score;
  let trackId = null;
  if (b.track_id) { const t = db.prepare('SELECT id FROM qa_tracks WHERE id = ? AND company_id = ?').get(Number(b.track_id), cid); trackId = t?.id || null; }
  const at = now();
  const rid = Number(db.prepare('INSERT INTO qa_completions (company_id, user_id, material_id, material_version, track_id, acknowledged, score, passed, answers, completed_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)')
    .run(cid, u.id, m.id, m.version, trackId, score, passed ? 1 : 0, answers ? JSON.stringify(answers) : null, at).lastInsertRowid);
  audit(cid, who(u), passed ? 'qualidade.material_concluido' : 'qualidade.questionario_reprovado', 'qa_material', m.id, { versao: m.version, nota: score, registro: rid });
  return { ok: true, passed, score, min_score: m.min_score, version: m.version, completed_at: at, message: passed ? 'Concluído' : `Nota ${score}%: abaixo da mínima (${m.min_score}%). Revise o material e tente de novo.` };
}

// ========================================================================== TRILHAS
function trackRow(cid, id) {
  const t = db.prepare('SELECT * FROM qa_tracks WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!t) throw notFound('Trilha não encontrada');
  return t;
}
function cleanTrack(cid, b, cur = {}) {
  const v = {};
  if (!cur.id || b.name !== undefined) { v.name = txt(b.name, 200); if (!v.name || v.name.length < 3) throw fail('NOME', 'Dê um nome à trilha (3 letras ou mais)'); }
  if (b.description !== undefined) v.description = longTxt(b.description, 3000);
  if (b.department_id !== undefined) v.department_id = cleanDept(b.department_id, cid);
  if (b.role_title !== undefined) v.role_title = txt(b.role_title, 120);
  if (b.hours !== undefined) v.hours = cleanHours(b.hours);
  if (b.mandatory !== undefined || !cur.id) v.mandatory = b.mandatory === undefined ? 1 : truthy(b.mandatory) ? 1 : 0;
  if (b.deadline_days !== undefined) {
    v.deadline_days = b.deadline_days === '' || b.deadline_days == null ? null : Number(b.deadline_days);
    if (v.deadline_days != null && (!Number.isInteger(v.deadline_days) || v.deadline_days < 1 || v.deadline_days > 730)) throw fail('PRAZO', 'Prazo em dias inválido (1 a 730)');
  }
  if (b.items !== undefined) {
    const ids = (Array.isArray(b.items) ? b.items : json(b.items, [])).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    const uniq = [...new Set(ids)];
    for (const mid of uniq) if (!db.prepare('SELECT 1 FROM qa_materials WHERE id = ? AND company_id = ?').get(mid, cid)) throw fail('MATERIAL', 'Material não encontrado nesta empresa');
    v.items = JSON.stringify(uniq);
  }
  return v;
}
const trackMaterials = (cid, t) => {
  const ids = json(t.items, []);
  if (!ids.length) return [];
  const rows = db.prepare(`SELECT * FROM qa_materials WHERE company_id = ? AND id IN (${ids.map(() => '?').join(',')})`).all(cid, ...ids);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  return ids.map((i) => by[i]).filter(Boolean);
};
/** Mapa material → { version, at } com a maior versão concluída pelo usuário. */
function doneMapOf(cid, userId) {
  const map = new Map();
  for (const r of db.prepare('SELECT material_id, material_version, completed_at FROM qa_completions WHERE company_id = ? AND user_id = ? AND passed = 1 ORDER BY completed_at').all(cid, userId)) {
    const cur = map.get(r.material_id);
    if (!cur || r.material_version >= cur.version) map.set(r.material_id, { version: r.material_version, at: r.completed_at });
  }
  return map;
}
/** Progresso de uma trilha para uma pessoa (materiais arquivados não contam). */
export function trackProgress(cid, t, p, doneMap, day = today()) {
  const mats = trackMaterials(cid, t).filter((m) => m.status === 'ativo');
  const done = mats.filter((m) => (doneMap.get(m.id)?.version || 0) >= m.version);
  const created = tsDate(t.created_at);
  const start = p.admission_date && p.admission_date > created ? p.admission_date : created;
  const due = t.deadline_days ? addDays(start, t.deadline_days) : null;
  const complete = mats.length > 0 && done.length === mats.length;
  const status = !mats.length ? 'sem_materiais' : complete ? 'concluida' : due && due < day ? 'atrasada' : done.length ? 'em_andamento' : 'nao_iniciada';
  return {
    total: mats.length, done: done.length, pct: mats.length ? Math.round((done.length / mats.length) * 100) : 0,
    start, due, status, status_label: TRACK_STATUS[status],
    completed_at: complete ? Math.max(...done.map((m) => doneMap.get(m.id).at)) : null,
    materials: mats.map((m) => ({ id: m.id, title: m.title, kind: m.kind, version: m.version, questions: json(m.quiz, []).length, done: (doneMap.get(m.id)?.version || 0) >= m.version, outdated: !!doneMap.get(m.id) && doneMap.get(m.id).version < m.version })),
  };
}
const trackShape = (t) => ({
  id: t.id, name: t.name, description: t.description, department_id: t.department_id, department_name: deptName(t.department_id), role_title: t.role_title,
  mandatory: !!t.mandatory, deadline_days: t.deadline_days, hours: t.hours ?? null, items: json(t.items, []), status: t.status, created_at: t.created_at, updated_at: t.updated_at,
});
/** Trilhas que valem para a pessoa, com o progresso. */
function tracksFor(cid, p, day = today()) {
  const map = doneMapOf(cid, p.user_id);
  return db.prepare("SELECT * FROM qa_tracks WHERE company_id = ? AND status = 'ativo' ORDER BY mandatory DESC, name").all(cid)
    .filter((t) => applies(t, p)).map((t) => ({ ...trackShape(t), progress: trackProgress(cid, t, p, map, day) }));
}
/** Minhas trilhas, POPs para aceitar e meus registros externos (qualquer usuário logado). */
export function myOverview(cid, actor) {
  const u = human(actor);
  const p = profileOf(cid, u.id);
  if (!p) throw notFound('Usuário não encontrado');
  const day = today();
  const tracks = tracksFor(cid, p, day);
  const pops = popsPendingFor(cid, p);
  const external = db.prepare("SELECT * FROM qa_external WHERE company_id = ? AND status = 'ativo' AND (user_id = ? OR (employee_id IS NOT NULL AND employee_id = ?)) ORDER BY done_at DESC").all(cid, u.id, p.employee_id || -1).map((x) => extShape(x, day));
  const history = db.prepare(`SELECT c.material_id, c.material_version, c.score, c.passed, c.completed_at, m.title FROM qa_completions c JOIN qa_materials m ON m.id = c.material_id
    WHERE c.company_id = ? AND c.user_id = ? ORDER BY c.completed_at DESC, c.id DESC LIMIT 100`).all(cid, u.id).map((r) => ({ ...r, passed: !!r.passed }));
  return {
    profile: { linked: p.linked, department_names: p.department_ids.map(deptName).filter(Boolean), role_title: p.role_title, admission_date: p.admission_date },
    tracks, pops_pending: pops, external, history,
    pending: tracks.filter((t) => t.mandatory && !['concluida', 'sem_materiais'].includes(t.progress.status)).length,
    late: tracks.filter((t) => t.mandatory && t.progress.status === 'atrasada').length,
  };
}
export function listTracks(cid, actor, { status = 'ativo' } = {}) {
  viewer(actor);
  const st = status === 'arquivado' ? 'arquivado' : 'ativo';
  const people = activeProfiles(cid);
  const maps = new Map(people.map((p) => [p.user_id, doneMapOf(cid, p.user_id)]));
  return db.prepare('SELECT * FROM qa_tracks WHERE company_id = ? AND status = ? ORDER BY name').all(cid, st).map((t) => {
    const who2 = people.filter((p) => applies(t, p)).map((p) => ({ user_id: p.user_id, name: p.name, ...trackProgress(cid, t, p, maps.get(p.user_id)) }));
    return { ...trackShape(t), materials: trackMaterials(cid, t).map((m) => ({ id: m.id, title: m.title, status: m.status, version: m.version })),
      people: who2.map(({ materials, ...r }) => r), people_total: who2.length, people_done: who2.filter((x) => x.status === 'concluida').length, people_late: who2.filter((x) => x.status === 'atrasada').length };
  });
}
export function createTrack(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanTrack(cid, b);
  const t = now();
  const cols = { company_id: cid, items: '[]', ...v, created_by: u.id, created_at: t, updated_at: t };
  const keys = Object.keys(cols);
  const id = Number(db.prepare(`INSERT INTO qa_tracks (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
  audit(cid, who(u), 'qualidade.trilha_criada', 'qa_track', id, { obrigatoria: !!cols.mandatory, prazo_dias: cols.deadline_days ?? null, materiais: json(cols.items, []).length });
  return trackShape(trackRow(cid, id));
}
export function updateTrack(cid, actor, id, b = {}) {
  const u = manager(actor);
  const t = trackRow(cid, id);
  if (t.status !== 'ativo') throw fail('ARQUIVADA', 'Trilha arquivada', 409);
  const v = cleanTrack(cid, b, t);
  const changed = Object.keys(v).filter((k) => (t[k] ?? null) !== (v[k] ?? null));
  if (changed.length) {
    db.prepare(`UPDATE qa_tracks SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k] ?? null), now(), t.id);
    audit(cid, who(u), 'qualidade.trilha_alterada', 'qa_track', t.id, { campos: changed });
  }
  return trackShape(trackRow(cid, t.id));
}
export function archiveTrack(cid, actor, id) {
  const u = manager(actor);
  const t = trackRow(cid, id);
  if (t.status !== 'arquivado') {
    db.prepare("UPDATE qa_tracks SET status = 'arquivado', archived_by = ?, archived_at = ?, updated_at = ? WHERE id = ?").run(u.id, now(), now(), t.id);
    audit(cid, who(u), 'qualidade.trilha_arquivada', 'qa_track', t.id, null);
  }
  return trackShape(trackRow(cid, t.id));
}

// ========================================================================== REGISTROS (capacitação de todos)
export function listCompletions(cid, actor, { user_id = '', material_id = '', from = '', to = '' } = {}) {
  viewer(actor);
  const where = ['c.company_id = ?']; const args = [cid];
  if (user_id) { where.push('c.user_id = ?'); args.push(Number(user_id)); }
  if (material_id) { where.push('c.material_id = ?'); args.push(Number(material_id)); }
  const f = dateOr(from, 'De'); const tt = dateOr(to, 'Até');
  if (f) { where.push('c.completed_at >= ?'); args.push(Math.floor(Date.parse(`${f}T04:00:00Z`) / 1000)); }
  if (tt) { where.push('c.completed_at < ?'); args.push(Math.floor(Date.parse(`${addDays(tt, 1)}T04:00:00Z`) / 1000)); }
  const rows = comTeto(`SELECT c.id, c.user_id, c.material_id, c.material_version, c.track_id, c.acknowledged, c.score, c.passed, c.completed_at, us.name AS user_name, m.title AS material_title, m.version AS material_current_version
    FROM qa_completions c LEFT JOIN users us ON us.id = c.user_id JOIN qa_materials m ON m.id = c.material_id
    WHERE ${where.join(' AND ')} ORDER BY c.completed_at DESC, c.id DESC`, args, 1000); // 219 (P-215a)
  return levarTeto(rows, rows.map((r) => ({ ...r, passed: !!r.passed, acknowledged: !!r.acknowledged, outdated: r.material_version < r.material_current_version })));
}

// ---------- treinamentos externos/presenciais ----------
function extRow(cid, id) {
  const x = db.prepare('SELECT * FROM qa_external WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!x) throw notFound('Registro não encontrado');
  return x;
}
function extShape(x, day = today()) {
  const limit = addDays(day, EXPIRING_DAYS);
  const validity = !x.expires_at ? 'sem_validade' : x.expires_at < day ? 'vencido' : x.expires_at <= limit ? 'vencendo' : 'valido';
  const out = { ...x, has_file: !!x.file, modality_label: MODALITIES[x.modality] || x.modality, validity };
  delete out.file;
  return out;
}
function cleanExternal(cid, b, cur = {}) {
  const v = {};
  if (b.user_id !== undefined) {
    if (b.user_id === '' || b.user_id == null) v.user_id = null;
    else { const u = db.prepare('SELECT id, name FROM users WHERE id = ? AND company_id = ?').get(Number(b.user_id), cid); if (!u) throw fail('PESSOA', 'Usuário não encontrado nesta empresa'); v.user_id = u.id; }
  }
  if (b.employee_id !== undefined) {
    if (b.employee_id === '' || b.employee_id == null) v.employee_id = null;
    else {
      const e = has('hr_employees') ? db.prepare('SELECT id, name, user_id FROM hr_employees WHERE id = ? AND company_id = ?').get(Number(b.employee_id), cid) : null;
      if (!e) throw fail('PESSOA', 'Colaborador não encontrado nesta empresa');
      v.employee_id = e.id;
      if (v.user_id === undefined && !cur.user_id && e.user_id) v.user_id = e.user_id;
    }
  }
  if (!cur.id || b.title !== undefined) { v.title = txt(b.title, 200); if (!v.title || v.title.length < 3) throw fail('TITULO', 'Informe o nome do treinamento'); }
  if (b.provider !== undefined) v.provider = txt(b.provider, 200);
  if (b.modality !== undefined || !cur.id) { v.modality = b.modality || 'presencial'; if (!MODALITIES[v.modality]) throw fail('MODALIDADE', 'Modalidade inválida'); }
  if (b.hours !== undefined) {
    v.hours = b.hours === '' || b.hours == null ? null : Number(String(b.hours).replace(',', '.'));
    if (v.hours != null && (!Number.isFinite(v.hours) || v.hours < 0 || v.hours > 2000)) throw fail('CARGA', 'Carga horária inválida');
  }
  if (!cur.id || b.done_at !== undefined) { v.done_at = dateOr(b.done_at, 'Data de realização'); if (!v.done_at) throw fail('DATA', 'Informe a data de realização'); }
  if (b.expires_at !== undefined) v.expires_at = dateOr(b.expires_at, 'Validade');
  if (b.note !== undefined) v.note = longTxt(b.note, 1000);
  const m = { ...cur, ...v };
  if (!m.user_id && !m.employee_id) throw fail('PESSOA', 'Escolha a pessoa (usuário do sistema ou colaborador do RH)');
  if (m.expires_at && m.done_at && m.expires_at < m.done_at) throw fail('VALIDADE', 'A validade não pode ser antes da realização');
  const nameFrom = m.employee_id && has('hr_employees') ? db.prepare('SELECT name FROM hr_employees WHERE id = ?').pluck().get(m.employee_id) : userName(m.user_id);
  if (nameFrom && nameFrom !== cur.person_name) v.person_name = nameFrom;
  return v;
}
export function listExternal(cid, actor, { status = 'ativo', validity = '', q = '' } = {}) {
  viewer(actor);
  const day = today();
  const where = ['company_id = ?', status === 'arquivado' ? "status = 'arquivado'" : "status = 'ativo'"]; const args = [cid];
  if (q) { const sa = contemSemAcento(['person_name', 'title', 'provider'], q); where.push(`(person_name LIKE ? OR title LIKE ? OR provider LIKE ? OR ${sa.sql})`); args.push(`%${q}%`, `%${q}%`, `%${q}%`, ...sa.args); } // 220 (P-219d): sem acento
  const rows = comTeto(`SELECT * FROM qa_external WHERE ${where.join(' AND ')} ORDER BY done_at DESC, id DESC`, args, 1000); // 219 (P-215a)
  let list = rows.map((x) => extShape(x, day));
  if (validity) list = list.filter((x) => x.validity === validity);
  return levarTeto(rows, list);
}
export function createExternal(cid, actor, b = {}, file = null) {
  const u = manager(actor);
  const v = cleanExternal(cid, b);
  const f = storeFile(file, 'cert');
  const t = now();
  const cols = { company_id: cid, ...v, ...(f || {}), created_by: u.id, created_at: t, updated_at: t };
  const keys = Object.keys(cols);
  const id = Number(db.prepare(`INSERT INTO qa_external (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
  audit(cid, who(u), 'qualidade.externo_registrado', 'qa_external', id, { validade: v.expires_at ?? null, certificado: !!f });
  return extShape(extRow(cid, id));
}
export function updateExternal(cid, actor, id, b = {}, file = null) {
  const u = manager(actor);
  const x = extRow(cid, id);
  if (x.status !== 'ativo') throw fail('ARQUIVADO', 'Registro arquivado', 409);
  const v = cleanExternal(cid, b, x);
  const f = storeFile(file, 'cert');
  if (f) Object.assign(v, f);
  const changed = Object.keys(v).filter((k) => (x[k] ?? null) !== (v[k] ?? null));
  if (changed.length) {
    db.prepare(`UPDATE qa_external SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k] ?? null), now(), x.id);
    audit(cid, who(u), 'qualidade.externo_alterado', 'qa_external', x.id, { campos: changed.filter((k) => !['file_name', 'mime', 'size'].includes(k)) });
  }
  return extShape(extRow(cid, x.id));
}
export function archiveExternal(cid, actor, id) {
  const u = manager(actor);
  const x = extRow(cid, id);
  if (x.status !== 'arquivado') {
    db.prepare("UPDATE qa_external SET status = 'arquivado', archived_by = ?, archived_at = ?, updated_at = ? WHERE id = ?").run(u.id, now(), now(), x.id);
    audit(cid, who(u), 'qualidade.externo_arquivado', 'qa_external', x.id, null);
  }
  return extShape(extRow(cid, x.id));
}
/** Certificado: quem tem qualidade.ver ou a própria pessoa do registro. */
export function readExternalFile(cid, actor, id) {
  const u = human(actor);
  const x = extRow(cid, id);
  const mine = x.user_id === u.id || (x.employee_id && profileOf(cid, u.id)?.employee_id === x.employee_id);
  if (!isViewer(actor) && !mine) throw new PermissionError('Sem permissão para ver este certificado');
  if (!x.file) throw notFound('Este registro não tem certificado anexado');
  const buffer = readStored(x.file);
  audit(cid, who(u), 'qualidade.certificado_baixado', 'qa_external', x.id, null);
  return { buffer, name: x.file_name, mime: x.mime };
}
/** Treinamentos externos ativos vencidos ou vencendo em até `days` dias (uso interno). */
export function externalExpiring(cid, days = EXPIRING_DAYS) {
  const day = today();
  const limit = addDays(day, Math.max(0, Math.min(365, Number(days) || 0)));
  return db.prepare("SELECT * FROM qa_external WHERE company_id = ? AND status = 'ativo' AND expires_at IS NOT NULL AND expires_at <= ? ORDER BY expires_at, id").all(cid, limit).map((x) => extShape(x, day));
}

// ========================================================================== POPs
function popRow(cid, id) {
  const p = db.prepare('SELECT * FROM qa_pops WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!p) throw notFound('POP não encontrado');
  return p;
}
const popVersion = (p, v = p.current_version) => db.prepare('SELECT * FROM qa_pop_versions WHERE pop_id = ? AND version = ?').get(p.id, v);
/** Quem precisa aceitar: pessoas ativas do setor do POP (todas, se o POP não tiver setor). */
const popAudience = (cid, p, people = activeProfiles(cid)) => people.filter((x) => !p.department_id || x.department_ids.includes(p.department_id));
function popShape(cid, p, actor, people) {
  const v = popVersion(p);
  const out = {
    id: p.id, code: p.code || popCode(p.id), title: p.title, department_id: p.department_id, department_name: deptName(p.department_id),
    current_version: p.current_version, status: p.status, created_at: p.created_at, updated_at: p.updated_at,
    version: v ? { version: v.version, body: v.body, has_file: !!v.file, file_name: v.file_name, change_note: v.change_note, effective_at: v.effective_at, published_at: v.published_at, published_by_name: userName(v.published_by) } : null,
  };
  if (actor?.type === 'user') out.my_ack = db.prepare('SELECT at FROM qa_pop_acks WHERE pop_id = ? AND version = ? AND user_id = ?').pluck().get(p.id, p.current_version, actor.user.id) || null;
  if (people) {
    const aud = popAudience(cid, p, people);
    const acks = new Map(db.prepare('SELECT user_id, at FROM qa_pop_acks WHERE pop_id = ? AND version = ?').all(p.id, p.current_version).map((r) => [r.user_id, r.at]));
    out.audience = aud.map((x) => ({ user_id: x.user_id, name: x.name, accepted_at: acks.get(x.user_id) || null }));
    out.accepted = out.audience.filter((x) => x.accepted_at).length;
    out.audience_total = aud.length;
  }
  return out;
}
function popsPendingFor(cid, prof) {
  return db.prepare("SELECT * FROM qa_pops WHERE company_id = ? AND status = 'ativo' ORDER BY title").all(cid)
    .filter((p) => !p.department_id || prof.department_ids.includes(p.department_id))
    .filter((p) => !db.prepare('SELECT 1 FROM qa_pop_acks WHERE pop_id = ? AND version = ? AND user_id = ?').get(p.id, p.current_version, prof.user_id))
    .map((p) => popShape(cid, p, { type: 'user', user: { id: prof.user_id } }));
}
export function listPops(cid, actor, { status = 'ativo' } = {}) {
  human(actor);
  const full = isViewer(actor);
  const st = status === 'arquivado' && isManager(actor) ? 'arquivado' : 'ativo';
  const people = full ? activeProfiles(cid) : null;
  return db.prepare('SELECT * FROM qa_pops WHERE company_id = ? AND status = ? ORDER BY title').all(cid, st).map((p) => popShape(cid, p, actor, people));
}
export function popDetail(cid, actor, id) {
  human(actor);
  const p = popRow(cid, id);
  if (p.status !== 'ativo' && !isManager(actor)) throw notFound('POP não encontrado');
  const out = popShape(cid, p, actor, isViewer(actor) ? activeProfiles(cid) : null);
  out.versions = db.prepare('SELECT v.version, v.change_note, v.effective_at, v.published_at, us.name AS published_by_name, (SELECT COUNT(*) FROM qa_pop_acks a WHERE a.pop_id = v.pop_id AND a.version = v.version) AS acks FROM qa_pop_versions v LEFT JOIN users us ON us.id = v.published_by WHERE v.pop_id = ? ORDER BY v.version DESC').all(p.id);
  return out;
}
function cleanPopVersion(b, f) {
  const body = longTxt(b.body, 50000);
  if (!body && !f) throw fail('CONTEUDO', 'Escreva o procedimento ou anexe o PDF');
  return { body, change_note: txt(b.change_note, 500), effective_at: dateOr(b.effective_at, 'Vigência', today()) };
}
export function createPop(cid, actor, b = {}, file = null) {
  const u = manager(actor);
  const title = txt(b.title, 200);
  if (!title || title.length < 3) throw fail('TITULO', 'Dê um título ao POP (3 letras ou mais)');
  const code = txt(b.code, 40);
  if (code && db.prepare('SELECT 1 FROM qa_pops WHERE company_id = ? AND code = ?').get(cid, code)) throw fail('CODIGO', 'Já existe um POP com este código');
  const dep = cleanDept(b.department_id, cid);
  const f = storeFile(file, 'pop', { images: false });
  const ver = cleanPopVersion(b, f);
  const t = now();
  const id = db.transaction(() => {
    const pid = Number(db.prepare('INSERT INTO qa_pops (company_id, code, title, department_id, current_version, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)').run(cid, code, title, dep, u.id, t, t).lastInsertRowid);
    db.prepare('INSERT INTO qa_pop_versions (company_id, pop_id, version, body, file, file_name, mime, size, change_note, effective_at, published_by, published_at) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, pid, ver.body, f?.file ?? null, f?.file_name ?? null, f?.mime ?? null, f?.size ?? null, ver.change_note || 'Primeira versão', ver.effective_at, u.id, t);
    return pid;
  })();
  audit(cid, who(u), 'qualidade.pop_criado', 'qa_pop', id, { versao: 1, setor: dep, arquivo: !!f });
  return popDetail(cid, actor, id);
}
/** Publica versão nova: o aceite das versões anteriores não vale para ela (todos aceitam de novo). */
export function publishPopVersion(cid, actor, id, b = {}, file = null) {
  const u = manager(actor);
  const p = popRow(cid, id);
  if (p.status !== 'ativo') throw fail('ARQUIVADO', 'POP arquivado', 409);
  const f = storeFile(file, 'pop', { images: false });
  const ver = cleanPopVersion(b, f);
  const next = p.current_version + 1;
  const t = now();
  db.transaction(() => {
    db.prepare('INSERT INTO qa_pop_versions (company_id, pop_id, version, body, file, file_name, mime, size, change_note, effective_at, published_by, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, p.id, next, ver.body, f?.file ?? null, f?.file_name ?? null, f?.mime ?? null, f?.size ?? null, ver.change_note, ver.effective_at, u.id, t);
    db.prepare('UPDATE qa_pops SET current_version = ?, updated_at = ? WHERE id = ?').run(next, t, p.id);
  })();
  audit(cid, who(u), 'qualidade.pop_nova_versao', 'qa_pop', p.id, { versao: next, arquivo: !!f });
  return popDetail(cid, actor, p.id);
}
export function updatePop(cid, actor, id, b = {}) {
  const u = manager(actor);
  const p = popRow(cid, id);
  const v = {};
  if (b.title !== undefined) { v.title = txt(b.title, 200); if (!v.title || v.title.length < 3) throw fail('TITULO', 'Título inválido'); }
  if (b.code !== undefined) {
    v.code = txt(b.code, 40);
    if (v.code && db.prepare('SELECT 1 FROM qa_pops WHERE company_id = ? AND code = ? AND id <> ?').get(cid, v.code, p.id)) throw fail('CODIGO', 'Já existe um POP com este código');
  }
  if (b.department_id !== undefined) v.department_id = cleanDept(b.department_id, cid);
  const changed = Object.keys(v).filter((k) => (p[k] ?? null) !== (v[k] ?? null));
  if (changed.length) {
    db.prepare(`UPDATE qa_pops SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k] ?? null), now(), p.id);
    audit(cid, who(u), 'qualidade.pop_alterado', 'qa_pop', p.id, { campos: changed });
  }
  return popDetail(cid, actor, p.id);
}
export function archivePop(cid, actor, id) {
  const u = manager(actor);
  const p = popRow(cid, id);
  if (p.status !== 'arquivado') {
    db.prepare("UPDATE qa_pops SET status = 'arquivado', archived_by = ?, archived_at = ?, updated_at = ? WHERE id = ?").run(u.id, now(), now(), p.id);
    audit(cid, who(u), 'qualidade.pop_arquivado', 'qa_pop', p.id, null);
  }
  return popDetail(cid, actor, p.id);
}
/** Aceite da versão VIGENTE pelo próprio usuário (precisa confirmar que leu). */
export function acceptPop(cid, actor, id, b = {}) {
  const u = human(actor);
  const p = popRow(cid, id);
  if (p.status !== 'ativo') throw fail('ARQUIVADO', 'POP arquivado', 409);
  if (!truthy(b.ack)) throw fail('CONFIRMACAO', 'Marque "Li e entendi" para aceitar o POP');
  const version = Number(b.version) || p.current_version;
  if (version !== p.current_version) throw fail('VERSAO_ANTIGA', `Este POP já está na versão ${p.current_version}: abra de novo e leia a versão vigente`, 409);
  const r = db.prepare('INSERT OR IGNORE INTO qa_pop_acks (company_id, pop_id, version, user_id, at) VALUES (?, ?, ?, ?, ?)').run(cid, p.id, version, u.id, now());
  if (r.changes) audit(cid, who(u), 'qualidade.pop_aceito', 'qa_pop', p.id, { versao: version });
  return popDetail(cid, actor, p.id);
}
export function readPopFile(cid, actor, id, version) {
  human(actor);
  const p = popRow(cid, id);
  if (p.status !== 'ativo' && !isManager(actor)) throw notFound('POP não encontrado');
  const v = popVersion(p, Number(version) || p.current_version);
  if (!v?.file) throw notFound('Esta versão não tem PDF');
  return { buffer: readStored(v.file), name: v.file_name, mime: v.mime };
}

// ========================================================================== NÃO CONFORMIDADES
function ncRow(cid, id) {
  const n = db.prepare('SELECT * FROM qa_nonconformities WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!n) throw notFound('Não conformidade não encontrada');
  return n;
}
function ncLog(id, userId, body) { db.prepare('INSERT INTO qa_nc_events (nc_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(id, userId || null, body, now()); }
function ncShape(n, day = today()) {
  const task = n.task_id && has('tasks') ? db.prepare('SELECT id, title, status, due_date FROM tasks WHERE id = ? AND company_id = ?').get(n.task_id, n.company_id) : null;
  return {
    ...n, code: ncCode(n.id), origin_label: ORIGINS[n.origin], severity_label: SEVERITIES[n.severity], status_label: NC_STATUS[n.status],
    department_name: deptName(n.department_id), responsible_name: userName(n.responsible_id), verified_by_name: userName(n.verified_by),
    open: NC_OPEN.includes(n.status), late: NC_OPEN.includes(n.status) && !!n.due_date && n.due_date < day, task,
  };
}
function cleanNc(cid, b, cur = {}) {
  const v = {};
  if (!cur.id || b.title !== undefined) { v.title = txt(b.title, 200); if (!v.title || v.title.length < 3) throw fail('TITULO', 'Dê um título curto à não conformidade'); }
  if (!cur.id || b.description !== undefined) { v.description = longTxt(b.description, 5000); if (!v.description) throw fail('DESCRICAO', 'Descreva a não conformidade'); }
  if (b.department_id !== undefined) v.department_id = cleanDept(b.department_id, cid);
  if (!cur.id || b.origin !== undefined) { if (!ORIGINS[b.origin]) throw fail('ORIGEM', 'Escolha a origem: reclamação de cliente, auditoria ou interna'); v.origin = b.origin; }
  if (!cur.id || b.severity !== undefined) { if (!SEVERITIES[b.severity]) throw fail('GRAVIDADE', 'Escolha a gravidade'); v.severity = b.severity; }
  if (b.responsible_id !== undefined) {
    if (b.responsible_id === '' || b.responsible_id == null) v.responsible_id = null;
    else { const u = db.prepare('SELECT id FROM users WHERE id = ? AND company_id = ? AND active = 1').get(Number(b.responsible_id), cid); if (!u) throw fail('RESPONSAVEL', 'Responsável não encontrado nesta empresa'); v.responsible_id = u.id; }
  }
  if (b.corrective_action !== undefined) v.corrective_action = longTxt(b.corrective_action, 5000);
  if (b.due_date !== undefined) v.due_date = dateOr(b.due_date, 'Prazo');
  if (b.status !== undefined) {
    if (!['aberta', 'em_tratamento', 'aguardando_eficacia'].includes(b.status)) throw fail('SITUACAO', 'Situação inválida (encerrar é pela verificação de eficácia; cancelar tem botão próprio)');
    v.status = b.status;
  }
  return v;
}
export function listNcs(cid, actor, { status = 'abertas', origin = '', severity = '', department_id = '' } = {}) {
  viewer(actor);
  const where = ['company_id = ?']; const args = [cid];
  if (status === 'abertas') { where.push(`status IN (${NC_OPEN.map(() => '?').join(',')})`); args.push(...NC_OPEN); } else if (status === 'atrasadas') { where.push(`status IN (${NC_OPEN.map(() => '?').join(',')}) AND due_date IS NOT NULL AND due_date < ?`); args.push(...NC_OPEN, today()); }
  else if (NC_STATUS[status]) { where.push('status = ?'); args.push(status); }
  if (origin) { where.push('origin = ?'); args.push(origin); }
  if (severity) { where.push('severity = ?'); args.push(severity); }
  if (department_id) { where.push('department_id = ?'); args.push(Number(department_id)); }
  const day = today();
  const rows = comTeto(`SELECT * FROM qa_nonconformities WHERE ${where.join(' AND ')} ORDER BY (due_date IS NULL), due_date, id DESC`, args, 1000); // 219 (P-215a)
  return levarTeto(rows, rows.map((n) => ncShape(n, day)));
}
export function ncDetail(cid, actor, id) {
  viewer(actor);
  const n = ncRow(cid, id);
  return { ...ncShape(n), history: db.prepare('SELECT e.body, e.at, us.name AS user_name FROM qa_nc_events e LEFT JOIN users us ON us.id = e.user_id WHERE e.nc_id = ? ORDER BY e.at, e.id').all(n.id) };
}
/** Abre a tarefa da ação corretiva em src/tarefas.js para o responsável. */
function openTask(cid, actor, n, b = {}) {
  const task = createTask(cid, actor, {
    title: `🏅 Ação corretiva ${ncCode(n.id)}: ${n.title}`.slice(0, 200),
    description: `Não conformidade ${ncCode(n.id)} (🏅 Qualidade › Não conformidades).\n\n${n.description}${n.corrective_action ? `\n\nAção corretiva: ${n.corrective_action}` : ''}`.slice(0, 4000),
    assignee_id: b.task_assignee_id || n.responsible_id || actor.user.id,
    department_id: n.department_id || null,
    due_date: n.due_date || null,
    priority: n.severity === 'critica' ? 'urgente' : n.severity === 'alta' ? 'alta' : 'normal',
    link_type: 'outro', link_ref: ncCode(n.id),
  });
  db.prepare('UPDATE qa_nonconformities SET task_id = ?, updated_at = ? WHERE id = ?').run(task.id, now(), n.id);
  ncLog(n.id, actor.user.id, `📋 Tarefa da ação corretiva criada (nº ${task.id})`);
  return task;
}
export function createNc(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanNc(cid, b);
  const t = now();
  const cols = { company_id: cid, ...v, status: v.status || 'aberta', created_by: u.id, created_at: t, updated_at: t };
  const keys = Object.keys(cols);
  const id = Number(db.prepare(`INSERT INTO qa_nonconformities (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
  ncLog(id, u.id, `Registrada · origem: ${ORIGINS[v.origin]} · gravidade: ${SEVERITIES[v.severity]}${v.due_date ? ` · prazo ${brDate(v.due_date)}` : ''}`);
  audit(cid, who(u), 'qualidade.nc_registrada', 'qa_nonconformity', id, { origem: v.origin, gravidade: v.severity, setor: v.department_id ?? null });
  if (truthy(b.abrir_tarefa)) openTask(cid, actor, ncRow(cid, id), b);
  return ncDetail(cid, actor, id);
}
export function updateNc(cid, actor, id, b = {}) {
  const u = manager(actor);
  const n = ncRow(cid, id);
  if (!NC_OPEN.includes(n.status)) throw fail('ENCERRADA', 'Esta não conformidade já foi encerrada ou cancelada', 409);
  const v = cleanNc(cid, b, n);
  const changed = Object.keys(v).filter((k) => (n[k] ?? null) !== (v[k] ?? null));
  if (changed.length) {
    db.prepare(`UPDATE qa_nonconformities SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k] ?? null), now(), n.id);
    const label = { title: 'título', description: 'descrição', department_id: 'setor', origin: 'origem', severity: 'gravidade', responsible_id: 'responsável', corrective_action: 'ação corretiva', due_date: 'prazo', status: 'situação' };
    ncLog(n.id, u.id, `Alterado: ${changed.map((k) => label[k] || k).join(', ')}${v.status && v.status !== n.status ? ` → ${NC_STATUS[v.status]}` : ''}`);
    audit(cid, who(u), 'qualidade.nc_alterada', 'qa_nonconformity', n.id, { campos: changed });
  }
  if (txt(b.note, 1000)) ncLog(n.id, u.id, txt(b.note, 1000));
  return ncDetail(cid, actor, n.id);
}
export function createNcTask(cid, actor, id, b = {}) {
  manager(actor);
  const n = ncRow(cid, id);
  if (!NC_OPEN.includes(n.status)) throw fail('ENCERRADA', 'Esta não conformidade já foi encerrada ou cancelada', 409);
  if (n.task_id && has('tasks')) {
    const t = db.prepare('SELECT status FROM tasks WHERE id = ?').get(n.task_id);
    if (t && !['concluida', 'cancelada'].includes(t.status)) throw fail('TAREFA_EXISTE', 'Esta não conformidade já tem uma tarefa em aberto', 409);
  }
  openTask(cid, actor, n, b);
  audit(cid, who(actor.user), 'qualidade.nc_tarefa', 'qa_nonconformity', n.id, null);
  return ncDetail(cid, actor, n.id);
}
/** Verificação de eficácia: eficaz encerra; ineficaz volta para tratamento (com nova ação/prazo). */
export function verifyNc(cid, actor, id, b = {}) {
  const u = manager(actor);
  const n = ncRow(cid, id);
  if (!NC_OPEN.includes(n.status)) throw fail('ENCERRADA', 'Esta não conformidade já foi encerrada ou cancelada', 409);
  if (!['eficaz', 'ineficaz'].includes(b.effectiveness)) throw fail('EFICACIA', 'Informe se a ação foi eficaz ou ineficaz');
  const note = longTxt(b.note, 2000);
  if (!note) throw fail('EVIDENCIA', 'Descreva como a eficácia foi verificada (evidência)');
  if (b.effectiveness === 'eficaz' && !n.corrective_action) throw fail('ACAO', 'Registre a ação corretiva antes de encerrar');
  const t = now();
  if (b.effectiveness === 'eficaz') {
    db.prepare("UPDATE qa_nonconformities SET effectiveness = 'eficaz', effectiveness_note = ?, verified_by = ?, verified_at = ?, status = 'encerrada', closed_at = ?, updated_at = ? WHERE id = ?").run(note, u.id, t, t, t, n.id);
    ncLog(n.id, u.id, `✅ Eficácia verificada: EFICAZ · encerrada · ${note}`);
  } else {
    const due = dateOr(b.new_due_date, 'Novo prazo', n.due_date);
    db.prepare("UPDATE qa_nonconformities SET effectiveness = 'ineficaz', effectiveness_note = ?, verified_by = ?, verified_at = ?, status = 'em_tratamento', due_date = ?, updated_at = ? WHERE id = ?").run(note, u.id, t, due, t, n.id);
    ncLog(n.id, u.id, `⚠️ Eficácia verificada: INEFICAZ · volta para tratamento${due ? ` · prazo ${brDate(due)}` : ''} · ${note}`);
  }
  audit(cid, who(u), 'qualidade.nc_eficacia', 'qa_nonconformity', n.id, { eficacia: b.effectiveness });
  return ncDetail(cid, actor, n.id);
}
export function cancelNc(cid, actor, id, b = {}) {
  const u = manager(actor);
  const n = ncRow(cid, id);
  if (!NC_OPEN.includes(n.status)) throw fail('ENCERRADA', 'Esta não conformidade já foi encerrada ou cancelada', 409);
  const reason = txt(b.reason, 500);
  if (!reason) throw fail('MOTIVO', 'Informe o motivo do cancelamento');
  db.prepare("UPDATE qa_nonconformities SET status = 'cancelada', closed_at = ?, updated_at = ? WHERE id = ?").run(now(), now(), n.id);
  ncLog(n.id, u.id, `Cancelada: ${reason}`);
  audit(cid, who(u), 'qualidade.nc_cancelada', 'qa_nonconformity', n.id, null);
  return ncDetail(cid, actor, n.id);
}

// ========================================================================== INDICADORES
function activeProfiles(cid) {
  return db.prepare('SELECT id FROM users WHERE company_id = ? AND active = 1 ORDER BY name').pluck().all(cid).map((id) => profileOf(cid, id)).filter(Boolean);
}
/** % de trilhas OBRIGATÓRIAS concluídas por setor (pares pessoa × trilha que valem para ela). */
export function trackStatsByDepartment(cid, day = today()) {
  const tracks = db.prepare("SELECT * FROM qa_tracks WHERE company_id = ? AND status = 'ativo' AND mandatory = 1").all(cid);
  const groups = new Map();
  if (!tracks.length) return [];
  for (const p of activeProfiles(cid)) {
    const map = doneMapOf(cid, p.user_id);
    const prog = tracks.filter((t) => applies(t, p)).map((t) => trackProgress(cid, t, p, map, day)).filter((x) => x.status !== 'sem_materiais');
    if (!prog.length) continue;
    for (const dep of p.department_ids.length ? p.department_ids : [null]) {
      const g = groups.get(dep) || { department_id: dep, department_name: dep ? deptName(dep) : 'Sem setor', pares: 0, concluidas: 0, atrasadas: 0, pessoas: 0 };
      g.pessoas += 1; g.pares += prog.length;
      g.concluidas += prog.filter((x) => x.status === 'concluida').length;
      g.atrasadas += prog.filter((x) => x.status === 'atrasada').length;
      groups.set(dep, g);
    }
  }
  return [...groups.values()].map((g) => ({ ...g, pct: g.pares ? Math.round((g.concluidas / g.pares) * 100) : 0 })).sort((a, b) => a.pct - b.pct || String(a.department_name).localeCompare(String(b.department_name)));
}
/** Contadores (sem checar permissão: uso interno do Painel e do selo). */
export function companySummary(cid) {
  const day = today();
  const exp = externalExpiring(cid, EXPIRING_DAYS);
  const ncOpen = db.prepare(`SELECT COUNT(*) FROM qa_nonconformities WHERE company_id = ? AND status IN (${NC_OPEN.map(() => '?').join(',')})`).pluck().get(cid, ...NC_OPEN);
  const ncLate = db.prepare(`SELECT COUNT(*) FROM qa_nonconformities WHERE company_id = ? AND status IN (${NC_OPEN.map(() => '?').join(',')}) AND due_date IS NOT NULL AND due_date < ?`).pluck().get(cid, ...NC_OPEN, day);
  const stats = trackStatsByDepartment(cid, day);
  const pares = stats.reduce((a, g) => a + g.pares, 0);
  const concl = stats.reduce((a, g) => a + g.concluidas, 0);
  return {
    treinamentos_vencendo_30: exp.filter((x) => x.validity === 'vencendo').length,
    treinamentos_vencidos: exp.filter((x) => x.validity === 'vencido').length,
    nc_abertas: ncOpen, nc_atrasadas: ncLate,
    trilhas_pct_concluidas: pares ? Math.round((concl / pares) * 100) : null,
    trilhas_atrasadas: stats.reduce((a, g) => a + g.atrasadas, 0),
    materiais_ativos: db.prepare("SELECT COUNT(*) FROM qa_materials WHERE company_id = ? AND status = 'ativo'").pluck().get(cid),
    pops_ativos: db.prepare("SELECT COUNT(*) FROM qa_pops WHERE company_id = ? AND status = 'ativo'").pluck().get(cid),
  };
}
export const hasData = (cid) => ['qa_materials', 'qa_tracks', 'qa_external', 'qa_pops', 'qa_nonconformities'].some((t) => !!db.prepare(`SELECT 1 FROM ${t} WHERE company_id = ? LIMIT 1`).get(cid));
/** Indicadores. O Lion pode consultar os contadores (só leitura). */
export function summary(cid, actor) {
  if (actor?.type !== 'lion') viewer(actor);
  return companySummary(cid);
}
export function indicators(cid, actor) {
  viewer(actor);
  return { ...companySummary(cid), por_setor: trackStatsByDepartment(cid), vencendo: externalExpiring(cid, EXPIRING_DAYS), nc_atrasadas_lista: listNcs(cid, actor, { status: 'atrasadas' }) };
}
/** Selo do botão: o que a PRÓPRIA pessoa tem pendente (trilhas obrigatórias e POPs), mais alertas para quem vê tudo. */
export function badge(cid, actor) {
  const u = human(actor);
  const p = profileOf(cid, u.id);
  const tracks = p ? tracksFor(cid, p) : [];
  const mine = tracks.filter((t) => t.mandatory && !['concluida', 'sem_materiais'].includes(t.progress.status)).length + (p ? popsPendingFor(cid, p).length : 0);
  const out = { minhas_pendencias: mine, atrasadas: tracks.filter((t) => t.mandatory && t.progress.status === 'atrasada').length };
  if (isViewer(actor)) { const s = companySummary(cid); out.nc_atrasadas = s.nc_atrasadas; out.treinamentos_vencidos = s.treinamentos_vencidos; out.treinamentos_vencendo_30 = s.treinamentos_vencendo_30; }
  return out;
}
export function meta(cid, actor) {
  human(actor);
  const full = isViewer(actor);
  return {
    kinds: KINDS, modalities: MODALITIES, origins: ORIGINS, severities: SEVERITIES, nc_status: NC_STATUS, track_status: TRACK_STATUS,
    expiring_days: EXPIRING_DAYS, max_video_mb: MAX_VIDEO / 1024 / 1024, today: today(),
    can_view: full, can_manage: isManager(actor),
    departments: setoresDaEmpresa(cid), // 154: vazio para empresa de licenciado
    users: full ? db.prepare('SELECT id, name FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(cid) : [],
    employees: full && has('hr_employees') ? db.prepare("SELECT id, name, role_title, user_id FROM hr_employees WHERE company_id = ? AND status = 'ativo' ORDER BY name").all(cid) : [],
    role_titles: full && has('hr_employees') ? db.prepare("SELECT DISTINCT role_title FROM hr_employees WHERE company_id = ? AND status = 'ativo' AND role_title IS NOT NULL ORDER BY role_title").pluck().all(cid) : [],
  };
}

// ========================================================================== AVISO ATIVO
// Treinamento externo vencendo (30 e 7 dias e no dia) e vencido, trilha obrigatória atrasada, POP com versão nova
// pendente de aceite e não conformidade atrasada (para o responsável), mais um RESUMO DIÁRIO para quem tem
// "Qualidade: gerenciar". Tudo DESLIGADO por padrão: quem gerencia liga em 🏅 Qualidade › Indicadores › Avisos.
// Canais: notificação interna (fica em "Minhas trilhas" e vai para o Web Push dos aparelhos inscritos), e, se ligados
// à parte, WhatsApp (o mesmo envio dos avisos automáticos) e e-mail (SMTP de Ajustes). Cada caso é avisado UMA vez
// por canal (qa_notices, UNIQUE). Só roda em horário comercial de Cuiabá. Canal não configurado = nada é gravado
// como enviado (o caso fica para a próxima rodada). A mensagem leva só o nome do treinamento/trilha/POP (ou o código
// da NC) e a data.
export const NOTICE_KEY = 'qualidade_avisos';
export const NOTICE_KINDS = {
  treinamento_vence_30: 'Treinamento vencendo (até 30 dias)',
  treinamento_vence_7: 'Treinamento vencendo (até 7 dias)',
  treinamento_vence_hoje: 'Treinamento vence hoje',
  treinamento_vencido: 'Treinamento vencido',
  trilha_atrasada: 'Trilha obrigatória atrasada',
  pop_pendente: 'POP aguardando aceite',
  nc_atrasada: 'Não conformidade atrasada',
  resumo_diario: 'Resumo diário (gestores)',
};
export const BUSINESS_HOURS = { start: 8, end: 18, days: [1, 2, 3, 4, 5] }; // seg a sex, 8h às 18h (Cuiabá, UTC−4)
const EXPIRED_NOTICE_DAYS = 30; // "vencido" só é avisado até 30 dias depois do vencimento (os antigos ficam no resumo)
const NOTICE_DEFAULTS = { enabled: false, resumo: true, whatsapp: false, email: false };

/** Horário comercial de Cuiabá (UTC−4, sem horário de verão). */
export function isBusinessHours(t = Date.now()) {
  const d = new Date(t - 4 * 3600 * 1000);
  const h = d.getUTCHours();
  return BUSINESS_HOURS.days.includes(d.getUTCDay()) && h >= BUSINESS_HOURS.start && h < BUSINESS_HOURS.end;
}

// Canais. Padrão: Web Push do sistema (src/push.js, carregado só quando há aparelho inscrito), o WhatsApp dos avisos
// automáticos (src/avisos.js › getSender, ligado pelo servidor) e o SMTP de src/core/mailer.js. Os testes trocam por falsos.
const defaultChannels = {
  push: async (userIds, payload) => { const m = await import('./push.js'); return m.notifyUsers(userIds, payload); },
  pushReady: (userId) => has('push_subscriptions') && !!db.prepare('SELECT 1 FROM push_subscriptions WHERE user_id = ? LIMIT 1').get(userId),
  whatsapp: () => getWhatsappSender(),
  mailReady: () => mailConfigured(),
  mail: (msg) => sendMail(msg),
};
let channels = { ...defaultChannels };
let noticeOpts = { delayMs: 3000, maxWhatsappPerRun: 20 };
/** Testes: troca os canais (push, pushReady, whatsapp, mailReady, mail) e o ritmo. Sem argumento volta ao padrão. */
export function _setNoticeChannels(c = null, o = {}) { channels = c ? { ...defaultChannels, ...c } : { ...defaultChannels }; noticeOpts = { delayMs: 3000, maxWhatsappPerRun: 20, ...o }; }

export function noticeSettings(cid) {
  const s = { ...NOTICE_DEFAULTS, ...json(companySetting(cid, NOTICE_KEY, null), {}) };
  return { enabled: !!s.enabled, resumo: !!s.resumo, whatsapp: !!s.whatsapp, email: !!s.email };
}
function channelStatus() {
  const wa = channels.whatsapp();
  let waOn = false; try { waOn = !!wa && !!wa.connected(); } catch { waOn = false; }
  let mailOn = false; try { mailOn = !!channels.mailReady(); } catch { mailOn = false; }
  return { whatsapp_conectado: waOn, email_configurado: mailOn };
}
/** Ajustes do aviso ativo (quem gerencia). */
export function noticeAdmin(cid, actor) {
  manager(actor);
  const recent = db.prepare(`SELECT n.id, n.user_id, us.name AS user_name, n.kind, n.channel, n.title, n.status, n.pushed, n.error, n.created_at, n.sent_at
    FROM qa_notices n LEFT JOIN users us ON us.id = n.user_id WHERE n.company_id = ? ORDER BY n.id DESC LIMIT 100`).all(cid)
    .map((n) => ({ ...n, kind_label: NOTICE_KINDS[n.kind] || n.kind, pushed: !!n.pushed }));
  return { settings: noticeSettings(cid), ...channelStatus(), business_hours: BUSINESS_HOURS, em_horario: isBusinessHours(), kinds: NOTICE_KINDS, recent };
}
export function saveNoticeSettings(cid, actor, b = {}) {
  const u = manager(actor);
  const cur = noticeSettings(cid);
  const next = { ...cur };
  for (const k of ['enabled', 'resumo', 'whatsapp', 'email']) if (b[k] !== undefined) next[k] = truthy(b[k]);
  setCompanySetting(cid, NOTICE_KEY, JSON.stringify(next));
  const changed = Object.keys(next).filter((k) => next[k] !== cur[k]);
  if (changed.length) audit(cid, who(u), 'qualidade.avisos_ajustados', 'company_setting', NOTICE_KEY, Object.fromEntries(changed.map((k) => [k, next[k]])));
  return noticeAdmin(cid, actor);
}
/** Meus avisos (notificação interna): o que o sistema já avisou para a própria pessoa. */
export function myNotices(cid, actor, limit = 30) {
  const u = human(actor);
  return db.prepare("SELECT id, kind, title, body, created_at FROM qa_notices WHERE company_id = ? AND user_id = ? AND channel = 'app' ORDER BY id DESC LIMIT ?")
    .all(cid, u.id, Math.min(100, Number(limit) || 30)).map((n) => ({ ...n, kind_label: NOTICE_KINDS[n.kind] || n.kind }));
}

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const userOfEmployee = (cid, employeeId) => (employeeId && has('hr_employees') ? db.prepare("SELECT user_id FROM hr_employees WHERE id = ? AND company_id = ? AND status = 'ativo'").pluck().get(employeeId, cid) || null : null);
/** Usuários ativos da empresa que têm "Qualidade: gerenciar" (inclui administradores). */
function managersOf(cid) {
  return db.prepare('SELECT * FROM users WHERE company_id = ? AND active = 1').all(cid).filter((u) => can({ type: 'user', user: u }, 'qualidade.gerenciar')).map((u) => u.id);
}

/** Os avisos devidos hoje para cada pessoa (sem olhar o que já foi avisado). */
export function dueNotices(cid, day = today()) {
  const out = [];
  const active = new Set(db.prepare('SELECT id FROM users WHERE company_id = ? AND active = 1').pluck().all(cid));
  const add = (userId, kind, ref, title, body) => { if (userId && active.has(userId)) out.push({ user_id: userId, kind, ref, title, body }); };
  // treinamentos externos/presenciais com validade
  const exp = { vencendo: 0, vencidos: 0 };
  for (const x of db.prepare("SELECT * FROM qa_external WHERE company_id = ? AND status = 'ativo' AND expires_at IS NOT NULL").all(cid)) {
    const left = daysBetween(day, x.expires_at);
    if (left > EXPIRING_DAYS) continue;
    if (left < 0) exp.vencidos += 1; else exp.vencendo += 1;
    const uid = x.user_id || userOfEmployee(cid, x.employee_id);
    const ref = `ext:${x.id}:${x.expires_at}`;
    const d = brDate(x.expires_at);
    if (left < 0) { if (-left <= EXPIRED_NOTICE_DAYS) add(uid, 'treinamento_vencido', ref, 'Treinamento vencido', `O treinamento "${x.title}" venceu em ${d}. Providencie a renovação.`); }
    else if (left === 0) add(uid, 'treinamento_vence_hoje', ref, 'Treinamento vence hoje', `O treinamento "${x.title}" vence hoje (${d}).`);
    else if (left <= 7) add(uid, 'treinamento_vence_7', ref, 'Treinamento vencendo', `O treinamento "${x.title}" vence em ${d}.`);
    else add(uid, 'treinamento_vence_30', ref, 'Treinamento vencendo', `O treinamento "${x.title}" vence em ${d}.`);
  }
  // trilhas obrigatórias atrasadas e POPs pendentes (por pessoa)
  let late = 0; let popsPend = 0;
  for (const p of activeProfiles(cid)) {
    for (const t of tracksFor(cid, p, day)) {
      if (!t.mandatory || t.progress.status !== 'atrasada') continue;
      late += 1;
      add(p.user_id, 'trilha_atrasada', `trl:${t.id}:${t.progress.due}`, 'Trilha atrasada', `A trilha "${t.name}" está atrasada (prazo ${brDate(t.progress.due)}).`);
    }
    for (const x of popsPendingFor(cid, p)) {
      popsPend += 1;
      add(p.user_id, 'pop_pendente', `pop:${x.id}:v${x.current_version}`, 'POP aguardando aceite', `O POP "${x.code} ${x.title}" (versão ${x.current_version}, vigência ${brDate(x.version?.effective_at)}) aguarda sua leitura e aceite.`);
    }
  }
  // não conformidades atrasadas: só o código e o prazo (sem a descrição)
  const ncs = db.prepare(`SELECT id, responsible_id, due_date FROM qa_nonconformities WHERE company_id = ? AND status IN (${NC_OPEN.map(() => '?').join(',')}) AND due_date IS NOT NULL AND due_date < ?`).all(cid, ...NC_OPEN, day);
  for (const n of ncs) add(n.responsible_id, 'nc_atrasada', `nc:${n.id}:${n.due_date}`, 'Não conformidade atrasada', `A não conformidade ${ncCode(n.id)} sob sua responsabilidade passou do prazo (${brDate(n.due_date)}).`);
  return { list: out, totals: { treinamentos_vencendo: exp.vencendo, treinamentos_vencidos: exp.vencidos, trilhas_atrasadas: late, pops_pendentes: popsPend, nc_atrasadas: ncs.length } };
}

const firstName = (cid, userId) => String(userName(userId) || '').split(' ')[0];
function contactOf(cid, userId) {
  const e = has('hr_employees') ? db.prepare("SELECT phone, email, notify_tasks FROM hr_employees WHERE company_id = ? AND user_id = ? AND status = 'ativo'").get(cid, userId) : null;
  return { phone: e && e.notify_tasks ? normPhone(e.phone) : null, email: e?.email && isEmail(e.email) ? String(e.email).trim().toLowerCase() : null };
}
const claim = (cid, n, channel) => {
  const r = db.prepare('INSERT OR IGNORE INTO qa_notices (company_id, user_id, kind, ref, channel, title, body, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, n.user_id, n.kind, n.ref, channel, n.title, n.body, 'enviando', now());
  return r.changes ? Number(r.lastInsertRowid) : null;
};
const mark = (id, status, extra = {}) => db.prepare('UPDATE qa_notices SET status = ?, error = ?, pushed = ?, sent_at = ? WHERE id = ?')
  .run(status, extra.error ? String(extra.error).slice(0, 200) : null, extra.pushed ? 1 : 0, ['enviado', 'registrado'].includes(status) ? now() : null, id);
const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

let running = false;
/**
 * Uma rodada do aviso ativo para uma empresa (ou todas com o aviso ligado). Só em horário comercial (force: ignora o
 * horário — uso dos testes). Devolve o que fez por canal. Nunca grava "enviado" num canal que não está configurado.
 */
export async function runQualityNotices({ cid = null, t = Date.now(), force = false } = {}) {
  if (!force && !isBusinessHours(t)) return { skipped: 'horario' };
  if (running) return { skipped: 'ocupado' };
  running = true;
  const res = { app: 0, push: 0, whatsapp: 0, email: 0, falhas: 0, sem_canal: { whatsapp: 0, email: 0 } };
  try {
    const ids = cid ? [cid] : db.prepare('SELECT company_id FROM company_settings WHERE key = ?').pluck().all(NOTICE_KEY);
    for (const c of ids) {
      const s = noticeSettings(c);
      if (!s.enabled) { if (cid) return { skipped: 'desligado' }; continue; }
      const day = today(t);
      const { list, totals } = dueNotices(c, day);
      if (s.resumo) {
        const parts = [
          totals.treinamentos_vencendo && `${totals.treinamentos_vencendo} treinamento(s) vencendo em até ${EXPIRING_DAYS} dias`,
          totals.treinamentos_vencidos && `${totals.treinamentos_vencidos} vencido(s)`,
          totals.trilhas_atrasadas && `${totals.trilhas_atrasadas} trilha(s) obrigatória(s) atrasada(s)`,
          totals.pops_pendentes && `${totals.pops_pendentes} aceite(s) de POP pendente(s)`,
          totals.nc_atrasadas && `${totals.nc_atrasadas} não conformidade(s) atrasada(s)`,
        ].filter(Boolean);
        if (parts.length) for (const m of managersOf(c)) list.push({ user_id: m, kind: 'resumo_diario', ref: `resumo:${day}`, title: 'Resumo da Qualidade', body: `Hoje (${brDate(day)}): ${parts.join(' · ')}.` });
      }
      const wa = s.whatsapp ? channels.whatsapp() : null;
      let waOn = false; try { waOn = !!wa && !!wa.connected(); } catch { waOn = false; }
      let mailOn = false; if (s.email) { try { mailOn = !!channels.mailReady(); } catch { mailOn = false; } }
      let waSent = 0;
      for (const n of list) {
        // 1) notificação interna (sempre que o aviso está ligado) + Web Push se a pessoa tem aparelho inscrito
        const appId = claim(c, n, 'app');
        if (appId) {
          let pushed = false;
          try {
            if (channels.pushReady(n.user_id)) { await channels.push([n.user_id], { title: `🏅 ${n.title}`, body: n.body.slice(0, 180), qualidade: true }); pushed = true; }
          } catch (err) { console.error('Qualidade — Web Push:', err.message); }
          mark(appId, 'registrado', { pushed });
          res.app += 1; if (pushed) res.push += 1;
        }
        // 2) WhatsApp (opcional)
        if (s.whatsapp) {
          const phone = contactOf(c, n.user_id).phone;
          if (!waOn || !phone) res.sem_canal.whatsapp += 1;
          else if (waSent < noticeOpts.maxWhatsappPerRun) {
            const id = claim(c, n, 'whatsapp');
            if (id) {
              try {
                const jid = await wa.check(phone);
                if (!jid) mark(id, 'pulado', { error: 'número sem WhatsApp' });
                else if (wa.optedOut?.(jid)) mark(id, 'pulado', { error: 'pediu para não receber mensagens' });
                else {
                  if (waSent) await sleep(noticeOpts.delayMs);
                  await wa.send(jid, `🏅 Olá, ${firstName(c, n.user_id)}! ${n.body}\nAbra o sistema em 🏅 Qualidade para ver.`);
                  mark(id, 'enviado'); res.whatsapp += 1; waSent += 1;
                }
              } catch (err) { mark(id, 'falhou', { error: err.message || err }); res.falhas += 1; }
            }
          }
        }
        // 3) e-mail (opcional)
        if (s.email) {
          const email = contactOf(c, n.user_id).email;
          if (!mailOn || !email) res.sem_canal.email += 1;
          else {
            const id = claim(c, n, 'email');
            if (id) {
              try {
                await channels.mail({ companyId: c, to: email, subject: `Qualidade e treinamento: ${n.title}`, text: `Olá, ${firstName(c, n.user_id)}!\n\n${n.body}\n\nAbra o sistema em 🏅 Qualidade para ver os detalhes.` });
                mark(id, 'enviado'); res.email += 1;
              } catch (err) { mark(id, 'falhou', { error: err.message || err }); res.falhas += 1; }
            }
          }
        }
      }
    }
  } finally { running = false; }
  return res;
}
/** Rodada pedida por quem gerencia (só a própria empresa; respeita o horário comercial). */
export async function runNoticesNow(cid, actor) {
  manager(actor);
  return runQualityNotices({ cid });
}
let noticeTimer = null;
/** Confere a cada 15 minutos (o primeiro, 3 minutos depois de subir). Chamado ao montar as rotas do módulo. */
export function startQualityNotices() {
  if (noticeTimer) return;
  const tick = () => runQualityNotices().catch((err) => console.error('Qualidade — aviso ativo:', err.message));
  noticeTimer = setInterval(tick, 15 * 60 * 1000);
  noticeTimer.unref?.();
  setTimeout(tick, 3 * 60 * 1000).unref?.();
}

// ========================================================================== CERTIFICADO (treinamento interno)
// Gerado pelo sistema para material concluído (aprovado) ou trilha completa. Só a própria pessoa ou quem gerencia
// emite. Mesmo treinamento, pessoa e versão = mesmo certificado e mesmo código. O código é o início do sha256 dos
// dados do certificado + um salt; a verificação confere se o código existe e se os dados guardados batem com o hash.
const certPayload = (c) => JSON.stringify([c.company_id, c.user_id, c.kind, c.ref_id, c.version_key, c.version_label, c.person_name, c.title, c.hours ?? null, c.completed_at, c.entity_razao ?? null, c.entity_cnpj ?? null, c.salt]);
const certHash = (c) => crypto.createHash('sha256').update(certPayload(c)).digest('hex');
const fmtCode = (h) => h.slice(0, 16).toUpperCase().match(/.{4}/g).join('-');
const cleanCode = (v) => String(v || '').toUpperCase().replace(/[^0-9A-F]/g, '').slice(0, 16);
const fmtCnpj = (c) => { const d = String(c || '').replace(/\D/g, ''); return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d; };

/** Empresa do grupo da pessoa: a empregadora no RH; senão a empresa padrão cadastrada; senão nenhuma. */
function entityFor(cid, userId) {
  if (!has('legal_entities')) return null;
  const empEntity = has('hr_employees') ? db.prepare("SELECT entity_id FROM hr_employees WHERE company_id = ? AND user_id = ? AND status = 'ativo'").pluck().get(cid, userId) : null;
  const e = (empEntity && db.prepare('SELECT razao, cnpj FROM legal_entities WHERE id = ? AND company_id = ?').get(empEntity, cid))
    || db.prepare('SELECT razao, cnpj FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, id LIMIT 1').get(cid);
  return e || null;
}
function personName(cid, userId) {
  const emp = has('hr_employees') ? db.prepare("SELECT name FROM hr_employees WHERE company_id = ? AND user_id = ? AND status = 'ativo'").pluck().get(cid, userId) : null;
  return emp || userName(userId);
}
/** O que a pessoa concluiu (para o certificado). Lança erro se não concluiu. */
function completionFor(cid, kind, refId, userId) {
  if (kind === 'material') {
    const m = matRow(cid, refId);
    const c = db.prepare('SELECT material_version, completed_at FROM qa_completions WHERE company_id = ? AND user_id = ? AND material_id = ? AND passed = 1 ORDER BY material_version DESC, completed_at DESC LIMIT 1').get(cid, userId, m.id);
    if (!c) throw fail('NAO_CONCLUIDO', 'Certificado só para treinamento concluído: este material ainda não foi concluído (com aprovação) por esta pessoa', 409);
    const rev = db.prepare('SELECT revised_at FROM qa_material_versions WHERE material_id = ? AND version = ?').pluck().get(m.id, c.material_version);
    return { title: m.title, hours: m.hours ?? null, version_key: `v${c.material_version}`, version_label: `Versão ${c.material_version}${rev ? ` (revisão de ${brDate(rev)})` : ''}`, completed_at: c.completed_at };
  }
  if (kind === 'trilha') {
    const t = trackRow(cid, refId);
    const p = profileOf(cid, userId);
    if (!p) throw notFound('Pessoa não encontrada');
    const prog = trackProgress(cid, t, p, doneMapOf(cid, userId));
    if (prog.status !== 'concluida') throw fail('NAO_CONCLUIDO', 'Certificado só para trilha completa: ainda há materiais desta trilha a concluir', 409);
    const parts = prog.materials.map((m) => `${m.title} (v${m.version})`);
    return { title: t.name, hours: t.hours ?? null, version_key: prog.materials.map((m) => `${m.id}:${m.version}`).join(','), version_label: `Trilha com ${parts.length} material(is): ${parts.join('; ')}`.slice(0, 1500), completed_at: prog.completed_at };
  }
  throw fail('TIPO', 'Tipo de certificado inválido');
}
const certShape = (c) => ({
  code: c.code, kind: c.kind, kind_label: c.kind === 'trilha' ? 'Trilha' : 'Material', ref_id: c.ref_id, user_id: c.user_id,
  person_name: c.person_name, title: c.title, hours: c.hours, completed_at: c.completed_at, completed_date: tsDate(c.completed_at), version_label: c.version_label,
  entity_razao: c.entity_razao, entity_cnpj: c.entity_cnpj ? fmtCnpj(c.entity_cnpj) : null, issued_at: c.issued_at, issued_by_name: userName(c.issued_by),
});
/**
 * Emite (ou devolve o já emitido) o certificado de um treinamento interno concluído. kind = material | trilha.
 * Só a própria pessoa ou quem tem "Qualidade: gerenciar" (que pode emitir para user_id).
 */
export function issueCertificate(cid, actor, kind, refId, userId = null) {
  const u = human(actor);
  const target = userId ? Number(userId) : u.id;
  if (target !== u.id && !isManager(actor)) throw new PermissionError('Só a própria pessoa ou quem tem "Qualidade: gerenciar" emite este certificado');
  if (!db.prepare('SELECT 1 FROM users WHERE id = ? AND company_id = ?').get(target, cid)) throw notFound('Pessoa não encontrada nesta empresa');
  const done = completionFor(cid, kind, refId, target);
  const refN = Number(refId);
  const existing = db.prepare('SELECT * FROM qa_certificates WHERE company_id = ? AND user_id = ? AND kind = ? AND ref_id = ? AND version_key = ?').get(cid, target, kind, refN, done.version_key);
  if (existing) { audit(cid, who(u), 'qualidade.certificado_emitido', 'qa_certificate', existing.id, { tipo: kind, ref: refN, reemissao: true }); return certShape(existing); }
  const ent = entityFor(cid, target);
  const c = { company_id: cid, user_id: target, kind, ref_id: refN, version_key: done.version_key, version_label: done.version_label, person_name: personName(cid, target) || `Usuário ${target}`, title: done.title, hours: done.hours, completed_at: done.completed_at, entity_razao: ent?.razao || null, entity_cnpj: ent?.cnpj || null, salt: crypto.randomBytes(16).toString('hex') };
  c.hash = certHash(c);
  c.code = fmtCode(c.hash);
  c.issued_by = u.id; c.issued_at = now();
  const keys = Object.keys(c);
  const id = Number(db.prepare(`INSERT INTO qa_certificates (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(c)).lastInsertRowid);
  audit(cid, who(u), 'qualidade.certificado_emitido', 'qa_certificate', id, { tipo: kind, ref: refN });
  return certShape({ ...c, id });
}
/** Verificação do código: quem tem "Qualidade: ver"/"gerenciar" ou a própria pessoa do certificado. */
export function verifyCertificate(cid, actor, code) {
  const u = human(actor);
  const k = cleanCode(code);
  if (k.length !== 16) throw fail('CODIGO', 'Código de verificação inválido (16 letras/números, ex.: 1A2B-3C4D-5E6F-7A8B)');
  const c = db.prepare('SELECT * FROM qa_certificates WHERE company_id = ? AND code = ?').get(cid, fmtCode(k.toLowerCase()));
  if (!c) return { valid: false, message: 'Nenhum certificado com este código nesta empresa' };
  if (c.user_id !== u.id && !isViewer(actor)) throw new PermissionError('Sem permissão para verificar certificados de outras pessoas (precisa de "Qualidade: ver")');
  const intact = certHash(c) === c.hash && fmtCode(c.hash) === c.code;
  audit(cid, who(u), 'qualidade.certificado_verificado', 'qa_certificate', c.id, { integro: intact });
  return intact ? { valid: true, certificate: certShape(c) } : { valid: false, message: 'Os dados guardados deste certificado não batem com o código (registro alterado)' };
}
const escH = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
/** Página imprimível (o navegador salva em PDF). */
export function certificateHtml(c, nonce) {
  const hours = c.hours != null ? `${String(c.hours).replace('.', ',')} hora(s)` : '';
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Certificado · ${escH(c.title)}</title>
<style>
  @page { size: A4 landscape; margin: 14mm; }
  body { font-family: Georgia, 'Times New Roman', serif; color: #1f2937; margin: 0; background: #f3f4f6; }
  .page { max-width: 1000px; margin: 20px auto; background: #fff; border: 10px double #1e3a8a; padding: 40px 56px; text-align: center; }
  h1 { font-size: 40px; letter-spacing: 4px; margin: 0 0 4px; color: #1e3a8a; }
  .sub { color: #6b7280; margin-bottom: 30px; }
  .name { font-size: 30px; font-weight: bold; margin: 12px 0; border-bottom: 1px solid #9ca3af; display: inline-block; padding: 0 30px 6px; }
  .course { font-size: 24px; font-weight: bold; margin: 10px 0; }
  .meta { margin: 18px 0; line-height: 1.7; }
  .ent { margin-top: 26px; font-size: 15px; }
  .code { margin-top: 26px; font-family: 'Courier New', monospace; font-size: 14px; color: #374151; }
  .tools { text-align: center; margin: 12px; font-family: sans-serif; }
  .tools button { font-size: 15px; padding: 8px 18px; cursor: pointer; }
  @media print { body { background: #fff; } .page { margin: 0; } .tools { display: none; } }
</style></head><body>
<div class="tools"><button id="print">🖨️ Imprimir / salvar em PDF</button></div>
<div class="page">
  <h1>CERTIFICADO</h1><div class="sub">de conclusão de treinamento interno</div>
  <div>Certificamos que</div>
  <div class="name">${escH(c.person_name)}</div>
  <div>concluiu ${c.kind === 'trilha' ? 'a trilha de treinamento' : 'o treinamento'}</div>
  <div class="course">${escH(c.title)}</div>
  <div class="meta">${hours ? `Carga horária: <b>${escH(hours)}</b><br>` : ''}Concluído em <b>${escH(brDate(c.completed_date))}</b><br><small>${escH(c.version_label || '')}</small></div>
  ${c.entity_razao ? `<div class="ent"><b>${escH(c.entity_razao)}</b>${c.entity_cnpj ? `<br>CNPJ ${escH(c.entity_cnpj)}` : ''}</div>` : ''}
  <div class="code">Código de verificação: <b>${escH(c.code)}</b><br><small>Emitido pelo sistema em ${escH(brDate(tsDate(c.issued_at)))}. Verificação: 🏅 Qualidade › Registros › Verificar certificado.</small></div>
</div>
<script nonce="${nonce}">document.getElementById('print').addEventListener('click', () => window.print());</script>
</body></html>`;
}

// ========================================================================== ROTAS
export function qualidadeRouter({ auth }) {
  startQualityNotices(); // aviso ativo: confere a cada 15 min (só envia se a empresa ligou, em horário comercial)
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 400);
      if (status >= 500 || !err.code) console.error('Qualidade:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => {
    const body = { ...(req.body || {}) };
    for (const k of ['quiz', 'items']) if (typeof body[k] === 'string' && /^\s*[[{]/.test(body[k])) body[k] = json(body[k], body[k]);
    return body;
  };
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  const big = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_VIDEO, files: 1 } });
  const small = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOC, files: 1 } });
  const up = (m) => (req, res, next) => m.single('file')(req, res, (err) => {
    if (err) return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Arquivo grande demais' : err.message, code: err.code || null });
    return next();
  });
  const send = (fn) => (req, res) => {
    try {
      const f = fn(req);
      const video = String(f.mime || '').startsWith('video/');
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.view === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name || 'arquivo')}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': video ? "default-src 'none'; media-src 'self'; style-src 'unsafe-inline'; sandbox" : "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff' });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 404).json({ error: err.message, code: err.code || null }); }
  };
  // aviso ativo e certificado
  r.get('/avisos', auth, wrap((req) => noticeAdmin(cid(req), actor(req))));
  r.put('/avisos', auth, wrap((req) => saveNoticeSettings(cid(req), actor(req), b(req))));
  r.post('/avisos/rodar', auth, wrap((req) => runNoticesNow(cid(req), actor(req))));
  r.get('/avisos/meus', auth, wrap((req) => ({ list: myNotices(cid(req), actor(req)) })));
  r.get('/verificar-certificado/:code', auth, wrap((req) => verifyCertificate(cid(req), actor(req), req.params.code)));
  r.get('/certificados/:kind/:id', auth, (req, res) => {
    const nonce = crypto.randomBytes(12).toString('base64');
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'` });
    try {
      const c = issueCertificate(cid(req), actor(req), req.params.kind, req.params.id, req.query.user_id || null);
      res.type('html').send(certificateHtml(c, nonce));
    } catch (err) {
      res.status(err.status || 400).type('html').send(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Certificado</title></head><body style="font-family:sans-serif;padding:30px"><h2>Certificado não emitido</h2><p>${escH(err.message || 'Erro')}</p></body></html>`);
    }
  });
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/selo', auth, wrap((req) => badge(cid(req), actor(req))));
  r.get('/minhas', auth, wrap((req) => myOverview(cid(req), actor(req))));
  r.get('/indicadores', auth, wrap((req) => indicators(cid(req), actor(req))));
  // materiais
  r.get('/materiais', auth, wrap((req) => ({ list: listMaterials(cid(req), actor(req), qs(req)) })));
  r.post('/materiais', auth, up(big), wrap((req) => createMaterial(cid(req), actor(req), b(req), req.file)));
  r.get('/materiais/:id', auth, wrap((req) => materialDetail(cid(req), actor(req), req.params.id)));
  r.put('/materiais/:id', auth, up(big), wrap((req) => updateMaterial(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.post('/materiais/:id/arquivar', auth, wrap((req) => archiveMaterial(cid(req), actor(req), req.params.id)));
  r.post('/materiais/:id/reativar', auth, wrap((req) => reactivateMaterial(cid(req), actor(req), req.params.id)));
  r.post('/materiais/:id/concluir', auth, wrap((req) => completeMaterial(cid(req), actor(req), req.params.id, b(req))));
  r.get('/materiais/:id/arquivo', auth, send((req) => readMaterialFile(cid(req), actor(req), req.params.id)));
  // trilhas
  r.get('/trilhas', auth, wrap((req) => ({ list: listTracks(cid(req), actor(req), qs(req)) })));
  r.post('/trilhas', auth, wrap((req) => createTrack(cid(req), actor(req), b(req))));
  r.put('/trilhas/:id', auth, wrap((req) => updateTrack(cid(req), actor(req), req.params.id, b(req))));
  r.post('/trilhas/:id/arquivar', auth, wrap((req) => archiveTrack(cid(req), actor(req), req.params.id)));
  // registros
  r.get('/registros', auth, wrap((req) => comLista(listCompletions(cid(req), actor(req), qs(req))))); // 219: { list, total, limite, cortada }
  r.get('/externos', auth, wrap((req) => comLista(listExternal(cid(req), actor(req), qs(req))))); // 219
  r.post('/externos', auth, up(small), wrap((req) => createExternal(cid(req), actor(req), b(req), req.file)));
  r.put('/externos/:id', auth, up(small), wrap((req) => updateExternal(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.post('/externos/:id/arquivar', auth, wrap((req) => archiveExternal(cid(req), actor(req), req.params.id)));
  r.get('/externos/:id/certificado', auth, send((req) => readExternalFile(cid(req), actor(req), req.params.id)));
  // POPs
  r.get('/pops', auth, wrap((req) => ({ list: listPops(cid(req), actor(req), qs(req)) })));
  r.post('/pops', auth, up(small), wrap((req) => createPop(cid(req), actor(req), b(req), req.file)));
  r.get('/pops/:id', auth, wrap((req) => popDetail(cid(req), actor(req), req.params.id)));
  r.put('/pops/:id', auth, wrap((req) => updatePop(cid(req), actor(req), req.params.id, b(req))));
  r.post('/pops/:id/versoes', auth, up(small), wrap((req) => publishPopVersion(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.post('/pops/:id/aceitar', auth, wrap((req) => acceptPop(cid(req), actor(req), req.params.id, b(req))));
  r.post('/pops/:id/arquivar', auth, wrap((req) => archivePop(cid(req), actor(req), req.params.id)));
  r.get('/pops/:id/arquivo', auth, send((req) => readPopFile(cid(req), actor(req), req.params.id, req.query.versao)));
  // não conformidades
  r.get('/ncs', auth, wrap((req) => comLista(listNcs(cid(req), actor(req), qs(req))))); // 219
  r.post('/ncs', auth, wrap((req) => createNc(cid(req), actor(req), b(req))));
  r.get('/ncs/:id', auth, wrap((req) => ncDetail(cid(req), actor(req), req.params.id)));
  r.put('/ncs/:id', auth, wrap((req) => updateNc(cid(req), actor(req), req.params.id, b(req))));
  r.post('/ncs/:id/tarefa', auth, wrap((req) => createNcTask(cid(req), actor(req), req.params.id, b(req))));
  r.post('/ncs/:id/eficacia', auth, wrap((req) => verifyNc(cid(req), actor(req), req.params.id, b(req))));
  r.post('/ncs/:id/cancelar', auth, wrap((req) => cancelNc(cid(req), actor(req), req.params.id, b(req))));
  return r;
}
