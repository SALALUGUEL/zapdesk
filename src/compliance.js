// ---------------------------------------------------------------------------
// Compliance e riscos (Missão M20).
//  MATRIZ DE RISCOS (compliance_risks): título, categoria, probabilidade 1–5 × impacto 1–5 = pontuação 1–25 e nível
//    (baixo 1–4, médio 5–9, alto 10–19, crítico 20–25), responsável, controles/ações de mitigação, tarefa opcional
//    (src/tarefas.js), situação e revisão periódica (próxima revisão com alerta de vencida). Mapa de calor 5×5.
//    Histórico de cada mudança (compliance_log). Nada é apagado: risco que não serve mais é "encerrado"/"descartado".
//    NÃO vem nenhum risco pronto: o botão "carregar sugestões" cria RASCUNHOS genéricos de locadora marcados como
//    sugestão, sem probabilidade/impacto, que só entram na matriz depois que uma pessoa avalia e aceita.
//  POLÍTICAS DE RETENÇÃO (compliance_retention): por categoria de dado, prazo (anos/meses), base legal (texto) e
//    ação ao vencer (revisar/anonimizar/arquivar). Começam VAZIAS (o prazo depende do contador/jurídico, P-17).
//    O sistema só RELATA o que passou do prazo (contagem + lista) para uma pessoa decidir. NUNCA apaga, anonimiza
//    nem arquiva sozinho: anonimizar um cliente continua sendo a ação de sempre do CRM, um por um, com confirmação.
//  INCIDENTES DE SEGURANÇA/LGPD (compliance_incidents): registro interno (data, descrição, dados afetados,
//    titulares, medidas, comunicação à ANPD e aos titulares sim/não/data). Só registra: nada é enviado.
//  SEGURANÇA DA EQUIPE: verificação em duas etapas (src/core/twofa.js) — opcional por pessoa, lista de quem tem,
//    regra "exigir" da empresa (desligada por padrão) e "zerar" pelo administrador.
//  PERMISSÕES compliance.ver e compliance.gerenciar só de pessoas (HUMAN_ONLY). A 2FA do próprio perfil não pede
//  permissão; zerar a de outra pessoa e mudar a regra é só do administrador.
// Documentação: docs/COMPLIANCE.md
// ---------------------------------------------------------------------------
import express from 'express';
import QRCode from 'qrcode';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { isoDate, ValidationError } from './core/validate.js';
import { PermissionError, can } from './core/permissions.js';
import { createTask } from './tarefas.js';
import { retentionCandidates, retentionSettings } from './crm/lgpd.js';
import * as twofa from './core/twofa.js';

migration('057_compliance', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS compliance_risks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    category TEXT NOT NULL,                     -- operacional | financeiro | legal | lgpd | frota | reputacional
    probability INTEGER,                        -- 1..5 (vazio só em sugestão ainda não avaliada)
    impact INTEGER,                             -- 1..5
    score INTEGER,                              -- probabilidade × impacto (1..25)
    owner_id INTEGER,                           -- responsável (users)
    controls TEXT,                              -- controles existentes e ações de mitigação
    status TEXT NOT NULL DEFAULT 'aberto',      -- sugestao | aberto | em_tratamento | mitigado | aceito | encerrado | descartado
    origin TEXT NOT NULL DEFAULT 'manual',      -- manual | sugestao
    review_months INTEGER,                      -- revisar a cada N meses
    next_review TEXT,                           -- AAAA-MM-DD
    last_reviewed_at INTEGER, last_reviewed_by INTEGER,
    task_id INTEGER,                            -- tarefa de mitigação (tasks), opcional
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_crisk_company ON compliance_risks(company_id, status);
  CREATE TABLE IF NOT EXISTS compliance_retention (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    category TEXT NOT NULL,                     -- clientes | conversas | documentos | financeiro | rh | juridico | logs | anexos
    months INTEGER,                             -- prazo em meses (vazio = não definido)
    legal_basis TEXT,                           -- base legal (texto livre, conferir com contador/jurídico)
    action TEXT NOT NULL DEFAULT 'revisar',     -- revisar | anonimizar | arquivar (o sistema só relata)
    notes TEXT,
    confirmed_by_name TEXT,                     -- quem confirmou o prazo (contador/jurídico), texto
    updated_by INTEGER, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, category)
  );
  CREATE TABLE IF NOT EXISTS compliance_incidents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    number INTEGER NOT NULL,                    -- INC-0001 por empresa
    title TEXT NOT NULL,
    occurred_at TEXT,                           -- AAAA-MM-DD
    detected_at TEXT NOT NULL,                  -- AAAA-MM-DD
    description TEXT,
    data_affected TEXT,                         -- quais dados
    subjects TEXT,                              -- quais titulares (descrição)
    subjects_count INTEGER,                     -- quantos titulares (estimado)
    severity TEXT NOT NULL DEFAULT 'media',     -- baixa | media | alta | critica
    measures TEXT,                              -- medidas tomadas
    anpd TEXT NOT NULL DEFAULT 'a_avaliar',     -- a_avaliar | sim | nao  (só registro: nada é enviado)
    anpd_date TEXT, anpd_protocol TEXT,
    subjects_notified TEXT NOT NULL DEFAULT 'a_avaliar', subjects_notified_date TEXT,
    status TEXT NOT NULL DEFAULT 'aberto',      -- aberto | em_apuracao | encerrado
    responsible_id INTEGER,
    closed_at INTEGER, closed_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE TABLE IF NOT EXISTS compliance_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity TEXT NOT NULL,                       -- risk | incident | retention
    entity_id INTEGER,
    user_id INTEGER,
    action TEXT NOT NULL,
    detail TEXT,                                -- JSON
    note TEXT,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_clog ON compliance_log(company_id, entity, entity_id);
  CREATE TABLE IF NOT EXISTS user_2fa (
    user_id INTEGER PRIMARY KEY,
    company_id INTEGER NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 0,         -- 0 = desligada (padrão para todos)
    secret_enc TEXT,                            -- segredo TOTP cifrado (AES-256-GCM, chave dos documentos)
    pending_enc TEXT, pending_at INTEGER,       -- segredo novo aguardando a confirmação com um código
    enabled_at INTEGER, disabled_at INTEGER,
    last_step INTEGER NOT NULL DEFAULT 0,       -- último passo de 30 s aceito (um código não vale duas vezes)
    fail_count INTEGER NOT NULL DEFAULT 0, fail_first_at INTEGER, locked_until INTEGER,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS user_2fa_recovery (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    salt TEXT NOT NULL,
    code_hash TEXT NOT NULL,                    -- SHA-256(sal:código); o código em si nunca é guardado
    created_at INTEGER NOT NULL,
    used_at INTEGER,                            -- usado (vale uma vez só)
    revoked_at INTEGER                          -- substituído por códigos novos ou 2FA desligada/zerada
  );
  CREATE INDEX IF NOT EXISTS idx_2fa_rec ON user_2fa_recovery(user_id);`);
});

// 082 — decisão do dono (dez/2026): 2FA OBRIGATÓRIA para administradores. Grava "admins" na regra das empresas que
// ainda NÃO escolheram (sem registro, ou registro vazio que nunca foi gravado pela tela — sem auditoria
// seguranca.2fa_regra). Quem escolheu explicitamente mantém. Colunas da carência (adiar a configuração no login).
migration('082_2fa_admins_obrigatoria', (d) => {
  const cols = d.prepare('PRAGMA table_info(user_2fa)').all().map((c) => c.name);
  if (!cols.includes('grace_used')) d.exec('ALTER TABLE user_2fa ADD COLUMN grace_used INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('grace_first_at')) d.exec('ALTER TABLE user_2fa ADD COLUMN grace_first_at INTEGER');
  const chose = d.prepare("SELECT 1 FROM audit_log WHERE company_id = ? AND action = 'seguranca.2fa_regra' LIMIT 1");
  const cur = d.prepare("SELECT value FROM company_settings WHERE company_id = ? AND key = 'seguranca_2fa_exigir'");
  const put = d.prepare("INSERT INTO company_settings (company_id, key, value) VALUES (?, 'seguranca_2fa_exigir', 'admins') ON CONFLICT(company_id, key) DO UPDATE SET value = excluded.value");
  for (const { id } of d.prepare('SELECT id FROM companies').all()) {
    const r = cur.get(id);
    if (r && String(r.value ?? '') !== '') continue;           // já escolheu "admins" ou "todos"
    if (r && chose.get(id)) continue;                           // escolheu "Não exigir" pela tela: respeita
    put.run(id);
    d.prepare("INSERT INTO audit_log (company_id, actor_type, actor_id, action, entity, entity_id, detail, at) VALUES (?, 'system', NULL, 'seguranca.2fa_regra', 'company', ?, ?, ?)")
      .run(id, String(id), JSON.stringify({ exigir: 'admins', origem: 'migração 082 (decisão do dono: 2FA obrigatória para administradores)' }), Math.floor(Date.now() / 1000));
  }
});

// 080 — decisão do dono (dez/2026): "a autenticação deveria ser por mensagem do WhatsApp". Método por pessoa
// ('whatsapp' recomendado, 'totp' = aplicativo autenticador, que continua para quem já usa). Códigos de 6 dígitos
// enviados pelo WhatsApp ficam só como HASH, valem 5 minutos e no máximo 5 tentativas. Só acrescenta.
migration('080_2fa_whatsapp', (d) => {
  const cols = d.prepare('PRAGMA table_info(user_2fa)').all().map((c) => c.name);
  if (!cols.includes('method')) d.exec("ALTER TABLE user_2fa ADD COLUMN method TEXT NOT NULL DEFAULT 'totp'"); // 'totp' | 'whatsapp'
  if (!cols.includes('wa_phone')) d.exec('ALTER TABLE user_2fa ADD COLUMN wa_phone TEXT');                       // celular confirmado (55DDDNÚMERO)
  if (!cols.includes('wa_pending_phone')) d.exec('ALTER TABLE user_2fa ADD COLUMN wa_pending_phone TEXT');       // celular aguardando o código de confirmação
  if (!cols.includes('wa_pending_at')) d.exec('ALTER TABLE user_2fa ADD COLUMN wa_pending_at INTEGER');
  d.exec(`CREATE TABLE IF NOT EXISTS user_2fa_wa_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    company_id INTEGER NOT NULL,
    purpose TEXT NOT NULL,                      -- 'login' (entrar/confirmar ação) | 'setup' (confirmar o celular ao ligar)
    phone TEXT NOT NULL,                        -- para onde foi mandado
    salt TEXT NOT NULL,
    code_hash TEXT NOT NULL,                    -- SHA-256(sal:código); o código em si nunca é guardado
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,                -- 5 minutos
    attempts INTEGER NOT NULL DEFAULT 0,        -- tentativas erradas com este código (máx. 5)
    sent_ok INTEGER,                            -- 1 enviado, 0 falhou (WhatsApp desconectado/erro), NULL enviando
    used_at INTEGER,                            -- usado (vale uma vez só)
    revoked_at INTEGER                          -- substituído por um novo, falhou o envio ou 2FA desligada
  );
  CREATE INDEX IF NOT EXISTS idx_2fa_wa ON user_2fa_wa_codes(user_id, purpose, created_at);`);
});

// ========================================================================== CONSTANTES
export const CATEGORIES = { operacional: 'Operacional', financeiro: 'Financeiro', legal: 'Legal / regulatório', lgpd: 'LGPD / segurança da informação', frota: 'Frota', reputacional: 'Reputacional' };
export const RISK_STATUS = { sugestao: 'Sugestão (rascunho, avaliar)', aberto: 'Identificado', em_tratamento: 'Em tratamento', mitigado: 'Mitigado / controlado', aceito: 'Aceito', encerrado: 'Encerrado', descartado: 'Descartado' };
const ACTIVE = ['aberto', 'em_tratamento', 'mitigado', 'aceito'];
export const LEVELS = { baixo: 'Baixo', medio: 'Médio', alto: 'Alto', critico: 'Crítico' };
export const RETENTION_CATEGORIES = {
  clientes: { label: 'Clientes (CRM)', basis: 'clientes sem nenhuma atividade desde a data de corte e sem nada em andamento (mesma regra da anonimização LGPD)' },
  conversas: { label: 'Conversas do WhatsApp', basis: 'conversas cuja última mensagem é anterior à data de corte' },
  documentos: { label: 'Documentos dos clientes', basis: 'documentos (CNH, comprovantes…) recebidos antes da data de corte e ainda guardados' },
  financeiro: { label: 'Financeiro / fiscal', basis: 'faturas (data de emissão), recibos, cobranças/pagamentos e movimentações de caixa registrados antes da data de corte' },
  rh: { label: 'RH (colaboradores desligados)', basis: 'colaboradores desligados antes da data de corte' },
  juridico: { label: 'Jurídico', basis: 'processos encerrados ou arquivados antes da data de corte' },
  logs: { label: 'Logs e auditoria', basis: 'registros de auditoria e de login anteriores à data de corte' },
  anexos: { label: 'Anexos (tarefas e solicitações do site)', basis: 'anexos enviados antes da data de corte e ainda guardados' },
  // 105: ligada ao SAL DOCS (src/ged/store.js): vale para os documentos que a equipe marcar com esta categoria
  documentos_empresa: { label: 'Documentos da empresa (SAL DOCS)', basis: 'documentos do SAL DOCS marcados com esta categoria cuja validade terminou (ou, sem validade, que foram arquivados) antes da data de corte' },
};
export const RETENTION_ACTIONS = { revisar: 'Revisar (uma pessoa decide caso a caso)', anonimizar: 'Anonimizar (pela ação de cada registro, com confirmação)', arquivar: 'Arquivar' };
/** Referências que mostramos SÓ como ponto de partida ("referência, confirmar"); nunca são gravadas sozinhas. */
export const RETENTION_REFERENCES = {
  financeiro: 'Referência, confirmar com o contador: CTN arts. 173 e 174 — 5 anos (decadência e prescrição do crédito tributário), contados conforme a regra de cada artigo.',
};
export const SEVERITY = { baixa: 'Baixa', media: 'Média', alta: 'Alta', critica: 'Crítica' };
export const YES_NO = { a_avaliar: 'A avaliar', sim: 'Sim', nao: 'Não' };
export const INCIDENT_STATUS = { aberto: 'Aberto', em_apuracao: 'Em apuração', encerrado: 'Encerrado' };
/** Sugestões GENÉRICAS de riscos comuns de locadora (sem nenhum dado da empresa). Entram como rascunho. */
export const SUGGESTIONS = [
  ['Veículo não devolvido no prazo ou apropriado indevidamente', 'frota', 'Cliente não devolve o carro ao fim da locação.'],
  ['Fraude documental na locação', 'operacional', 'Uso de documento falso ou de terceiro para alugar.'],
  ['Inadimplência de clientes', 'financeiro', 'Locações, avarias ou multas não pagas.'],
  ['Multas de trânsito sem indicação do condutor no prazo', 'frota', 'Perda do prazo de indicação e multa em nome da empresa.'],
  ['Sinistro sem cobertura do seguro', 'frota', 'Acidente, roubo ou avaria não coberto pela apólice ou com apólice vencida.'],
  ['Manutenção preventiva atrasada', 'frota', 'Revisões vencidas aumentam quebras e custos.'],
  ['Vazamento ou acesso indevido a dados pessoais de clientes', 'lgpd', 'Exposição de CPF, CNH, endereço ou documentos.'],
  ['Senha da equipe descoberta ou compartilhada', 'lgpd', 'Acesso indevido ao sistema com a conta de um colaborador.'],
  ['Indisponibilidade do WhatsApp ou do sistema de atendimento', 'operacional', 'Atendimento parado por queda ou bloqueio do número.'],
  ['Perda de prazo processual ou de obrigação acessória', 'legal', 'Prazos jurídicos e fiscais não cumpridos.'],
  ['Mudança na legislação tributária (reforma IBS/CBS)', 'legal', 'Impacto em preços e obrigações durante a transição.'],
  ['Avaliações negativas e reclamações públicas', 'reputacional', 'Reclamações em sites e redes que afastam clientes.'],
  ['Dependência de pessoa-chave', 'operacional', 'Conhecimento ou acesso concentrado em uma só pessoa.'],
  ['Falta de caixa para despesas fixas', 'financeiro', 'Saldo insuficiente para parcelas, seguros e folha.'],
];

const now = () => Math.floor(Date.now() / 1000);
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const notFound = (msg) => fail('NAO_ENCONTRADO', msg, 404);
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 4000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').get(id)?.name || null : null);
/** Soma meses a uma data AAAA-MM-DD (fim de mês ajustado). */
export function addMonths(iso, months) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}

/** Nível do risco: pontuação = probabilidade × impacto. Baixo 1–4, médio 5–9, alto 10–19, crítico 20–25. */
export function riskLevel(probability, impact) {
  const p = Number(probability); const i = Number(impact);
  if (!(Number.isInteger(p) && p >= 1 && p <= 5 && Number.isInteger(i) && i >= 1 && i <= 5)) return null;
  const score = p * i;
  const level = score >= 20 ? 'critico' : score >= 10 ? 'alto' : score >= 5 ? 'medio' : 'baixo';
  return { score, level, label: LEVELS[level] };
}

// ========================================================================== QUEM PODE
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente pessoas da equipe acessam o Compliance. O Lion não vê nem altera.');
  return actor.user;
}
function viewer(actor) {
  const u = human(actor);
  if (!can(actor, 'compliance.ver') && !can(actor, 'compliance.gerenciar')) throw new PermissionError('Sem permissão: ver o Compliance (precisa de "Compliance: ver")');
  return u;
}
function manager(actor) {
  const u = human(actor);
  if (!can(actor, 'compliance.gerenciar')) throw new PermissionError('Sem permissão: alterar o Compliance (precisa de "Compliance: gerenciar")');
  return u;
}
const who = (u) => ({ type: 'user', id: u.id });
function log(cid, entity, entityId, userId, action, detail = null, note = null) {
  db.prepare('INSERT INTO compliance_log (company_id, entity, entity_id, user_id, action, detail, note, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, entity, entityId, userId, action, detail ? JSON.stringify(detail) : null, note, now());
}
function history(cid, entity, id) {
  return db.prepare('SELECT l.*, u.name AS user_name FROM compliance_log l LEFT JOIN users u ON u.id = l.user_id WHERE l.company_id = ? AND l.entity = ? AND l.entity_id = ? ORDER BY l.id DESC')
    .all(cid, entity, id).map((h) => ({ ...h, detail: h.detail ? JSON.parse(h.detail) : null }));
}
function checkUser(cid, id) {
  if (id == null || id === '') return null;
  const r = db.prepare('SELECT id FROM users WHERE id = ? AND company_id = ? AND active = 1').get(Number(id), cid);
  if (!r) throw fail('RESPONSAVEL_INVALIDO', 'Responsável não encontrado nesta empresa');
  return r.id;
}

// ========================================================================== RISCOS
const riskCode = (id) => `R-${String(id).padStart(3, '0')}`;
function riskShape(r, t = today()) {
  const lv = riskLevel(r.probability, r.impact);
  const task = r.task_id && has('tasks') ? db.prepare('SELECT id, title, status, due_date FROM tasks WHERE id = ? AND company_id = ?').get(r.task_id, r.company_id) : null;
  return {
    ...r, code: riskCode(r.id), category_label: CATEGORIES[r.category] || r.category, status_label: RISK_STATUS[r.status] || r.status,
    level: lv?.level || null, level_label: lv?.label || 'Sem avaliação', owner_name: userName(r.owner_id),
    review_overdue: !!(r.next_review && r.next_review < t && ACTIVE.includes(r.status)), task,
    suggestion: r.status === 'sugestao',
  };
}
function riskRow(cid, id) {
  const r = db.prepare('SELECT * FROM compliance_risks WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw notFound('Risco não encontrado');
  return r;
}
function scale(v, name) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 5) throw fail('ESCALA_INVALIDA', `${name}: escolha de 1 a 5`);
  return n;
}
function cleanRisk(cid, b, partial = false) {
  const v = {};
  if (!partial || b.title !== undefined) { v.title = txt(b.title, 200); if (!v.title) throw fail('TITULO_OBRIGATORIO', 'Dê um título ao risco'); }
  if (b.description !== undefined) v.description = longTxt(b.description);
  if (!partial || b.category !== undefined) { if (!CATEGORIES[b.category]) throw fail('CATEGORIA_INVALIDA', 'Escolha a categoria do risco'); v.category = b.category; }
  if (!partial || b.probability !== undefined) v.probability = scale(b.probability, 'Probabilidade');
  if (!partial || b.impact !== undefined) v.impact = scale(b.impact, 'Impacto');
  if (b.owner_id !== undefined) v.owner_id = checkUser(cid, b.owner_id);
  if (b.controls !== undefined) v.controls = longTxt(b.controls);
  if (b.status !== undefined) {
    if (!RISK_STATUS[b.status] || b.status === 'sugestao') throw fail('SITUACAO_INVALIDA', 'Situação inválida');
    v.status = b.status;
  }
  if (b.review_months !== undefined) {
    if (b.review_months === '' || b.review_months == null) v.review_months = null;
    else { const m = Number(b.review_months); if (!Number.isInteger(m) || m < 1 || m > 36) throw fail('REVISAO_INVALIDA', 'Revisão: a cada 1 a 36 meses'); v.review_months = m; }
  }
  if (b.next_review !== undefined) {
    if (!b.next_review) v.next_review = null;
    else { v.next_review = isoDate(b.next_review); if (!v.next_review) throw fail('DATA_INVALIDA', 'Data da próxima revisão inválida'); }
  }
  return v;
}

export function createRisk(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanRisk(cid, b);
  const lv = riskLevel(v.probability, v.impact);
  if (v.review_months && !v.next_review) v.next_review = addMonths(today(), v.review_months);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO compliance_risks (company_id, title, description, category, probability, impact, score, owner_id, controls, status, origin, review_months, next_review, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?)`)
    .run(cid, v.title, v.description ?? null, v.category, v.probability, v.impact, lv.score, v.owner_id ?? null, v.controls ?? null, v.status || 'aberto', v.review_months ?? null, v.next_review ?? null, u.id, t, t).lastInsertRowid);
  log(cid, 'risk', id, u.id, 'criado', { probabilidade: v.probability, impacto: v.impact, nivel: lv.level });
  audit(cid, who(u), 'compliance.risco_criado', 'compliance_risk', id, { nivel: lv.level });
  if (truthy(b.criar_tarefa)) createRiskTask(cid, actor, id, b);
  return riskDetail(cid, actor, id);
}

export function updateRisk(cid, actor, id, b = {}) {
  const u = manager(actor);
  const r = riskRow(cid, id);
  if (['encerrado', 'descartado'].includes(r.status) && b.status === undefined) throw fail('RISCO_FECHADO', 'Risco encerrado/descartado: reabra mudando a situação', 409);
  const v = cleanRisk(cid, b, true);
  if (r.status === 'sugestao' && v.status === undefined) {
    // continuar como sugestão: pode faltar avaliação
  } else if (r.status === 'sugestao' && v.status) {
    // aceitar a sugestão: precisa de probabilidade e impacto
    if ((v.probability ?? r.probability) == null || (v.impact ?? r.impact) == null) throw fail('AVALIACAO_OBRIGATORIA', 'Para aceitar a sugestão, informe a probabilidade e o impacto (1 a 5)');
  }
  const next = { ...r, ...v };
  const lv = riskLevel(next.probability, next.impact);
  if (v.review_months && !v.next_review && !(v.next_review === undefined && r.next_review)) v.next_review = addMonths(today(), v.review_months);
  const changes = {};
  for (const k of Object.keys(v)) if (String(r[k] ?? '') !== String(v[k] ?? '')) changes[k] = { de: r[k] ?? null, para: v[k] ?? null };
  if (!Object.keys(changes).length) return riskDetail(cid, actor, r.id);
  const sets = Object.keys(v).map((k) => `${k} = ?`);
  db.prepare(`UPDATE compliance_risks SET ${sets.join(', ')}, score = ?, updated_at = ? WHERE id = ?`).run(...Object.values(v), lv?.score ?? null, now(), r.id);
  const oldLv = riskLevel(r.probability, r.impact);
  if ((oldLv?.level || null) !== (lv?.level || null)) changes.nivel = { de: oldLv?.level || null, para: lv?.level || null };
  log(cid, 'risk', r.id, u.id, r.status === 'sugestao' && v.status ? 'sugestao_aceita' : 'alterado', changes, txt(b.note, 500));
  audit(cid, who(u), 'compliance.risco_alterado', 'compliance_risk', r.id, { campos: Object.keys(changes) });
  return riskDetail(cid, actor, r.id);
}

/** Registrar a revisão periódica: quem/quando, nota, e a próxima revisão (a cada N meses ou data informada). */
export function reviewRisk(cid, actor, id, b = {}) {
  const u = manager(actor);
  const r = riskRow(cid, id);
  if (!ACTIVE.includes(r.status)) throw fail('RISCO_FECHADO', 'Só riscos ativos são revisados', 409);
  const upd = {};
  if (b.probability !== undefined && b.probability !== '') upd.probability = scale(b.probability, 'Probabilidade');
  if (b.impact !== undefined && b.impact !== '') upd.impact = scale(b.impact, 'Impacto');
  let next = b.next_review ? isoDate(b.next_review) : null;
  if (b.next_review && !next) throw fail('DATA_INVALIDA', 'Data da próxima revisão inválida');
  if (!next && r.review_months) next = addMonths(today(), r.review_months);
  const p = upd.probability ?? r.probability; const i = upd.impact ?? r.impact;
  const lv = riskLevel(p, i);
  db.prepare('UPDATE compliance_risks SET probability = ?, impact = ?, score = ?, next_review = ?, last_reviewed_at = ?, last_reviewed_by = ?, updated_at = ? WHERE id = ?')
    .run(p, i, lv.score, next, now(), u.id, now(), r.id);
  log(cid, 'risk', r.id, u.id, 'revisado', { probabilidade: p, impacto: i, nivel: lv.level, proxima_revisao: next }, txt(b.note, 1000));
  audit(cid, who(u), 'compliance.risco_revisado', 'compliance_risk', r.id, { nivel: lv.level });
  return riskDetail(cid, actor, r.id);
}

/** Tarefa de mitigação ligada ao risco (src/tarefas.js). */
export function createRiskTask(cid, actor, id, b = {}) {
  const u = manager(actor);
  const r = riskRow(cid, id);
  if (r.task_id && has('tasks')) {
    const t = db.prepare('SELECT status FROM tasks WHERE id = ?').get(r.task_id);
    if (t && !['concluida', 'cancelada'].includes(t.status)) throw fail('TAREFA_EXISTE', 'Este risco já tem uma tarefa em aberto', 409);
  }
  const due = b.task_due ? isoDate(b.task_due) : null;
  const task = createTask(cid, actor, {
    title: txt(b.task_title, 200) || `🛡️ Mitigar risco ${riskCode(r.id)}: ${r.title}`.slice(0, 200),
    description: `Ação de mitigação do risco ${riskCode(r.id)} (🛡️ Compliance › Riscos).${r.controls ? `\n\nControles/ações: ${r.controls}` : ''}`.slice(0, 4000),
    assignee_id: b.task_assignee_id || r.owner_id || u.id, due_date: due, priority: (riskLevel(r.probability, r.impact)?.score || 0) >= 20 ? 'urgente' : 'alta',
    link_type: 'outro', link_ref: `Risco ${riskCode(r.id)}`,
  });
  db.prepare('UPDATE compliance_risks SET task_id = ?, updated_at = ? WHERE id = ?').run(task.id, now(), r.id);
  log(cid, 'risk', r.id, u.id, 'tarefa_criada', { tarefa: task.id });
  return riskDetail(cid, actor, r.id);
}

/** Carrega as sugestões genéricas como RASCUNHOS (sem probabilidade/impacto). Não repete títulos que já existem. */
export function loadSuggestions(cid, actor) {
  const u = manager(actor);
  const existing = new Set(db.prepare('SELECT title FROM compliance_risks WHERE company_id = ?').all(cid).map((r) => r.title.toLowerCase()));
  const t = now(); let created = 0;
  const ins = db.prepare(`INSERT INTO compliance_risks (company_id, title, description, category, status, origin, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 'sugestao', 'sugestao', ?, ?, ?)`);
  db.transaction(() => {
    for (const [title, cat, desc] of SUGGESTIONS) {
      if (existing.has(title.toLowerCase())) continue;
      const id = Number(ins.run(cid, title, `${desc}\n\n(Sugestão genérica de locadora — avalie se vale para a empresa, ajuste e informe probabilidade e impacto antes de aceitar.)`, cat, u.id, t, t).lastInsertRowid);
      log(cid, 'risk', id, u.id, 'sugestao_carregada');
      created++;
    }
  })();
  audit(cid, who(u), 'compliance.sugestoes_carregadas', 'company', cid, { criadas: created });
  return { created, total_suggestions: SUGGESTIONS.length };
}

/** Descartar uma sugestão (fica guardada como "descartado"). */
export function discardRisk(cid, actor, id, b = {}) {
  const u = manager(actor);
  const r = riskRow(cid, id);
  if (r.status === 'descartado') return riskDetail(cid, actor, r.id);
  db.prepare("UPDATE compliance_risks SET status = 'descartado', updated_at = ? WHERE id = ?").run(now(), r.id);
  log(cid, 'risk', r.id, u.id, 'descartado', { de: r.status }, txt(b.reason, 500));
  audit(cid, who(u), 'compliance.risco_descartado', 'compliance_risk', r.id, null);
  return riskDetail(cid, actor, r.id);
}

export function riskDetail(cid, actor, id) {
  viewer(actor);
  const r = riskRow(cid, id);
  return { ...riskShape(r), history: history(cid, 'risk', r.id) };
}

export function listRisks(cid, actor, q = {}) {
  viewer(actor);
  const where = ['company_id = ?']; const args = [cid];
  if (q.status === 'ativos' || !q.status) where.push(`status IN (${ACTIVE.map(() => '?').join(',')})`), args.push(...ACTIVE);
  else if (q.status === 'sugestoes') where.push("status = 'sugestao'");
  else if (q.status !== 'todos' && RISK_STATUS[q.status]) where.push('status = ?'), args.push(q.status);
  if (q.category && CATEGORIES[q.category]) where.push('category = ?'), args.push(q.category);
  if (q.q) where.push('(title LIKE ? OR description LIKE ? OR controls LIKE ?)'), args.push(`%${q.q}%`, `%${q.q}%`, `%${q.q}%`);
  let list = db.prepare(`SELECT * FROM compliance_risks WHERE ${where.join(' AND ')} ORDER BY COALESCE(score, 0) DESC, id`).all(...args).map((r) => riskShape(r));
  if (q.level && LEVELS[q.level]) list = list.filter((r) => r.level === q.level);
  if (q.p && q.i) list = list.filter((r) => r.probability === Number(q.p) && r.impact === Number(q.i));
  return list;
}

/** Mapa de calor 5×5 (riscos ativos): cells[p-1][i-1] = quantidade. */
export function heatmap(cid, actor) {
  viewer(actor);
  const cells = Array.from({ length: 5 }, () => Array(5).fill(0));
  for (const r of db.prepare(`SELECT probability, impact FROM compliance_risks WHERE company_id = ? AND status IN (${ACTIVE.map(() => '?').join(',')}) AND probability IS NOT NULL AND impact IS NOT NULL`).all(cid, ...ACTIVE)) {
    cells[r.probability - 1][r.impact - 1]++;
  }
  return { cells, levels: cells.map((row, p) => row.map((_, i) => riskLevel(p + 1, i + 1).level)) };
}

// ========================================================================== RETENÇÃO
function policyRows(cid) {
  const rows = Object.fromEntries(db.prepare('SELECT * FROM compliance_retention WHERE company_id = ?').all(cid).map((r) => [r.category, r]));
  return Object.entries(RETENTION_CATEGORIES).map(([key, c]) => {
    const r = rows[key];
    return {
      category: key, label: c.label, basis: c.basis, reference: RETENTION_REFERENCES[key] || null,
      months: r?.months ?? null, years_part: r?.months != null ? Math.floor(r.months / 12) : null, months_part: r?.months != null ? r.months % 12 : null,
      legal_basis: r?.legal_basis || null, action: r?.action || 'revisar', action_label: RETENTION_ACTIONS[r?.action || 'revisar'],
      notes: r?.notes || null, confirmed_by_name: r?.confirmed_by_name || null,
      updated_at: r?.updated_at || null, updated_by_name: userName(r?.updated_by), defined: r?.months != null,
    };
  });
}
export function listPolicies(cid, actor) {
  viewer(actor);
  const lgpd = retentionSettings(cid);
  return { list: policyRows(cid), lgpd_auto_months: lgpd.months, lgpd_auto_on: lgpd.months > 0 };
}
export function savePolicy(cid, actor, category, b = {}) {
  const u = manager(actor);
  if (!RETENTION_CATEGORIES[category]) throw fail('CATEGORIA_INVALIDA', 'Categoria de dado inválida');
  const num = (v, max, name) => { if (v === '' || v == null) return 0; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > max) throw fail('PRAZO_INVALIDO', `${name}: de 0 a ${max}`); return n; };
  const total = num(b.anos, 100, 'Anos') * 12 + num(b.meses, 11, 'Meses');
  const months = total > 0 ? total : null;
  const action = b.action || 'revisar';
  if (!RETENTION_ACTIONS[action]) throw fail('ACAO_INVALIDA', 'Ação ao vencer inválida');
  const old = db.prepare('SELECT * FROM compliance_retention WHERE company_id = ? AND category = ?').get(cid, category);
  const v = { months, legal_basis: longTxt(b.legal_basis, 1000), action, notes: longTxt(b.notes, 2000), confirmed_by_name: txt(b.confirmed_by_name, 120) };
  db.prepare(`INSERT INTO compliance_retention (company_id, category, months, legal_basis, action, notes, confirmed_by_name, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(company_id, category) DO UPDATE SET months = excluded.months, legal_basis = excluded.legal_basis, action = excluded.action, notes = excluded.notes,
    confirmed_by_name = excluded.confirmed_by_name, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(cid, category, v.months, v.legal_basis, v.action, v.notes, v.confirmed_by_name, u.id, now());
  const id = db.prepare('SELECT id FROM compliance_retention WHERE company_id = ? AND category = ?').get(cid, category).id;
  log(cid, 'retention', id, u.id, 'politica_salva', { categoria: category, prazo_meses: { de: old?.months ?? null, para: v.months }, acao: { de: old?.action ?? null, para: v.action } });
  audit(cid, who(u), 'compliance.retencao_salva', 'compliance_retention', id, { categoria: category, prazo_meses: v.months, acao: v.action });
  return policyRows(cid).find((p) => p.category === category);
}

/** Data/instante de corte: hoje − N meses (calendário). */
export function cutoffFor(months, ms = Date.now()) {
  const date = addMonths(today(ms), -months);
  return { date, ts: Math.floor(new Date(`${date}T04:00:00Z`).getTime() / 1000) };
}
const LIST_LIMIT = 50;
/** Fontes de cada categoria. Cada uma só LÊ (COUNT/SELECT). */
function sources(cid, months, cut) {
  const s = (label, table, countSql, listSql, args, shape) => ({ label, table, countSql, listSql, args, shape });
  const ts = cut.ts; const date = cut.date;
  const one = cid === 1; // conversas, logins e anexos do site são da instalação (empresa 1)
  return {
    clientes: [{ label: 'Clientes sem atividade', custom: () => {
      const list = retentionCandidates(cid, months);
      return { count: list.length, items: list.slice(0, LIST_LIMIT).map((c) => ({ kind: 'cliente', id: c.id, ref: `Cliente #${c.id}`, label: c.name, date: c.last_activity })) };
    } }],
    conversas: one ? [s('Conversas', 'chats', "SELECT COUNT(*) FROM chats WHERE last_at IS NOT NULL AND last_at < ? AND id NOT LIKE '%@g.us'",
      "SELECT id, name, phone, last_at FROM chats WHERE last_at IS NOT NULL AND last_at < ? AND id NOT LIKE '%@g.us' ORDER BY last_at LIMIT ?", [ts],
      (r) => ({ kind: 'conversa', id: r.id, ref: r.phone ? `+${r.phone}` : r.id.split('@')[0], label: r.name || '', date: r.last_at }))] : [],
    documentos: [s('Documentos de clientes', 'customer_documents', 'SELECT COUNT(*) FROM customer_documents WHERE company_id = ? AND file IS NOT NULL AND created_at < ?',
      'SELECT d.id, d.type, d.created_at, c.name FROM customer_documents d LEFT JOIN customers c ON c.id = d.customer_id WHERE d.company_id = ? AND d.file IS NOT NULL AND d.created_at < ? ORDER BY d.created_at LIMIT ?', [cid, ts],
      (r) => ({ kind: 'documento', id: r.id, ref: `Documento #${r.id} (${r.type})`, label: r.name || '', date: r.created_at }))],
    financeiro: [
      s('Faturas', 'invoices', 'SELECT COUNT(*) FROM invoices WHERE company_id = ? AND issue_date < ?', 'SELECT id, number, customer_name, issue_date FROM invoices WHERE company_id = ? AND issue_date < ? ORDER BY issue_date LIMIT ?', [cid, date],
        (r) => ({ kind: 'fatura', id: r.id, ref: `Fatura nº ${r.number}`, label: r.customer_name, date: r.issue_date })),
      s('Recibos', 'receipts', 'SELECT COUNT(*) FROM receipts WHERE company_id = ? AND created_at < ?', 'SELECT id, number, payer_name, created_at FROM receipts WHERE company_id = ? AND created_at < ? ORDER BY created_at LIMIT ?', [cid, ts],
        (r) => ({ kind: 'recibo', id: r.id, ref: `Recibo nº ${r.number}`, label: r.payer_name, date: r.created_at })),
      s('Cobranças e pagamentos', 'fin_entries', 'SELECT COUNT(*) FROM fin_entries WHERE company_id = ? AND created_at < ?', 'SELECT id, description, name, created_at FROM fin_entries WHERE company_id = ? AND created_at < ? ORDER BY created_at LIMIT ?', [cid, ts],
        (r) => ({ kind: 'financeiro', id: r.id, ref: `Lançamento #${r.id}`, label: `${r.description}${r.name ? ` · ${r.name}` : ''}`, date: r.created_at })),
      s('Movimentações de caixa', 'fin_movements', 'SELECT COUNT(*) FROM fin_movements WHERE company_id = ? AND date < ?', 'SELECT id, description, date FROM fin_movements WHERE company_id = ? AND date < ? ORDER BY date LIMIT ?', [cid, date],
        (r) => ({ kind: 'caixa', id: r.id, ref: `Movimentação #${r.id}`, label: r.description, date: r.date })),
    ],
    rh: [s('Colaboradores desligados', 'hr_employees', "SELECT COUNT(*) FROM hr_employees WHERE company_id = ? AND status = 'inativo' AND termination_date IS NOT NULL AND termination_date < ?",
      "SELECT id, name, termination_date FROM hr_employees WHERE company_id = ? AND status = 'inativo' AND termination_date IS NOT NULL AND termination_date < ? ORDER BY termination_date LIMIT ?", [cid, date],
      (r) => ({ kind: 'colaborador', id: r.id, ref: `Colaborador #${r.id}`, label: r.name, date: r.termination_date }))],
    juridico: [s('Processos encerrados/arquivados', 'legal_cases', "SELECT COUNT(*) FROM legal_cases WHERE company_id = ? AND status IN ('encerrado','arquivado') AND COALESCE(closed_at, updated_at) < ?",
      "SELECT id, number, subject, COALESCE(closed_at, updated_at) AS at FROM legal_cases WHERE company_id = ? AND status IN ('encerrado','arquivado') AND COALESCE(closed_at, updated_at) < ? ORDER BY at LIMIT ?", [cid, ts],
      (r) => ({ kind: 'processo', id: r.id, ref: `JUR-${String(r.number).padStart(5, '0')}`, label: r.subject || '', date: r.at }))],
    logs: [
      s('Registros de auditoria', 'audit_log', 'SELECT COUNT(*) FROM audit_log WHERE company_id = ? AND at < ?', 'SELECT id, action, at FROM audit_log WHERE company_id = ? AND at < ? ORDER BY at LIMIT ?', [cid, ts],
        (r) => ({ kind: 'auditoria', id: r.id, ref: `Auditoria #${r.id}`, label: r.action, date: r.at })),
      ...(one ? [s('Registros de login', 'login_events', 'SELECT COUNT(*) FROM login_events WHERE at < ?', 'SELECT id, username, at FROM login_events WHERE at < ? ORDER BY at LIMIT ?', [ts],
        (r) => ({ kind: 'login', id: r.id, ref: `Login #${r.id}`, label: r.username || '', date: r.at }))] : []),
    ],
    // 105: mesma referência do relatório do SAL DOCS (retentionReport): fim da validade; sem validade, a data do arquivamento
    documentos_empresa: [s('Documentos do SAL DOCS', 'ged_documents',
      "SELECT COUNT(*) FROM ged_documents WHERE company_id = ? AND retention_category = 'documentos_empresa' AND COALESCE(expires_at, CASE WHEN archived_at IS NOT NULL THEN date(archived_at - 14400, 'unixepoch') END) < ?",
      "SELECT id, number, title, COALESCE(expires_at, CASE WHEN archived_at IS NOT NULL THEN date(archived_at - 14400, 'unixepoch') END) AS ref FROM ged_documents WHERE company_id = ? AND retention_category = 'documentos_empresa' AND COALESCE(expires_at, CASE WHEN archived_at IS NOT NULL THEN date(archived_at - 14400, 'unixepoch') END) < ? ORDER BY ref LIMIT ?", [cid, date],
      (r) => ({ kind: 'documento_empresa', id: r.id, ref: `DOC-${String(r.number).padStart(5, '0')}`, label: r.title, date: r.ref }))],
    anexos: [
      s('Anexos de tarefas', 'task_files', 'SELECT COUNT(*) FROM task_files f JOIN tasks t ON t.id = f.task_id WHERE t.company_id = ? AND f.at < ?',
        'SELECT f.id, f.name, f.at FROM task_files f JOIN tasks t ON t.id = f.task_id WHERE t.company_id = ? AND f.at < ? ORDER BY f.at LIMIT ?', [cid, ts],
        (r) => ({ kind: 'anexo_tarefa', id: r.id, ref: `Anexo de tarefa #${r.id}`, label: r.name, date: r.at })),
      ...(one ? [s('Anexos das solicitações do site', 'portal_attachments', 'SELECT COUNT(*) FROM portal_attachments WHERE file IS NOT NULL AND created_at < ?',
        'SELECT id, name, created_at FROM portal_attachments WHERE file IS NOT NULL AND created_at < ? ORDER BY created_at LIMIT ?', [ts],
        (r) => ({ kind: 'anexo_site', id: r.id, ref: `Anexo #${r.id}`, label: r.name, date: r.created_at }))] : []),
    ],
  };
}

/**
 * RELATÓRIO do que passou do prazo de guarda (só leitura: nada é apagado, anonimizado nem arquivado).
 * Só as categorias com prazo definido. Para cada uma: data de corte, quantidade por fonte e até 50 exemplos.
 */
export function retentionReport(cid, actor, { category } = {}, ms = Date.now()) {
  const u = viewer(actor);
  const out = [];
  for (const p of policyRows(cid)) {
    if (category && p.category !== category) continue;
    if (!p.months) { out.push({ ...p, cutoff: null, total: null, sources: [] }); continue; }
    const cut = cutoffFor(p.months, ms);
    const srcs = sources(cid, p.months, cut)[p.category].map((src) => {
      if (src.custom) return { label: src.label, ...src.custom() };
      if (!has(src.table)) return { label: src.label, count: 0, items: [] };
      const count = db.prepare(src.countSql).pluck().get(...src.args);
      const items = count ? db.prepare(src.listSql).all(...src.args, LIST_LIMIT).map(src.shape) : [];
      return { label: src.label, count, items };
    });
    out.push({ ...p, cutoff: cut.date, total: srcs.reduce((s, x) => s + x.count, 0), sources: srcs });
  }
  audit(cid, who(u), 'compliance.retencao_relatorio', 'company', cid, { categoria: category || 'todas' });
  return { generated_at: now(), list: out, note: 'Relatório apenas informativo: nada foi apagado, anonimizado ou arquivado. Uma pessoa decide caso a caso, pela ação de cada registro no módulo de origem.' };
}

// ========================================================================== INCIDENTES
const incCode = (n) => `INC-${String(n).padStart(4, '0')}`;
function incidentShape(r) {
  return {
    ...r, code: incCode(r.number), severity_label: SEVERITY[r.severity] || r.severity, status_label: INCIDENT_STATUS[r.status] || r.status,
    anpd_label: YES_NO[r.anpd] || r.anpd, subjects_notified_label: YES_NO[r.subjects_notified] || r.subjects_notified,
    responsible_name: userName(r.responsible_id), created_by_name: userName(r.created_by),
  };
}
function incidentRow(cid, id) {
  const r = db.prepare('SELECT * FROM compliance_incidents WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw notFound('Incidente não encontrado');
  return r;
}
function cleanIncident(cid, b, partial) {
  const v = {};
  const date = (k, label, req) => {
    if (partial && b[k] === undefined) return;
    if (!b[k]) { if (req) throw fail('DATA_OBRIGATORIA', `Informe ${label}`); v[k] = null; return; }
    const d = isoDate(b[k]); if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`);
    if (d > today()) throw fail('DATA_FUTURA', `${label} não pode ser no futuro`);
    v[k] = d;
  };
  if (!partial || b.title !== undefined) { v.title = txt(b.title, 200); if (!v.title) throw fail('TITULO_OBRIGATORIO', 'Dê um título ao incidente'); }
  date('occurred_at', 'a data em que ocorreu', false);
  date('detected_at', 'a data em que foi descoberto', !partial);
  for (const k of ['description', 'data_affected', 'subjects', 'measures']) if (b[k] !== undefined) v[k] = longTxt(b[k]);
  if (b.subjects_count !== undefined) {
    if (b.subjects_count === '' || b.subjects_count == null) v.subjects_count = null;
    else { const n = Number(b.subjects_count); if (!Number.isInteger(n) || n < 0) throw fail('QUANTIDADE_INVALIDA', 'Quantidade de titulares inválida'); v.subjects_count = n; }
  }
  if (b.severity !== undefined) { if (!SEVERITY[b.severity]) throw fail('GRAVIDADE_INVALIDA', 'Gravidade inválida'); v.severity = b.severity; }
  for (const k of ['anpd', 'subjects_notified']) if (b[k] !== undefined) { if (!YES_NO[b[k]]) throw fail('OPCAO_INVALIDA', 'Opção inválida'); v[k] = b[k]; }
  date('anpd_date', 'a data da comunicação à ANPD', false);
  date('subjects_notified_date', 'a data da comunicação aos titulares', false);
  if (b.anpd_protocol !== undefined) v.anpd_protocol = txt(b.anpd_protocol, 120);
  if (b.responsible_id !== undefined) v.responsible_id = checkUser(cid, b.responsible_id);
  if (b.status !== undefined) { if (!INCIDENT_STATUS[b.status]) throw fail('SITUACAO_INVALIDA', 'Situação inválida'); v.status = b.status; }
  return v;
}
export function createIncident(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanIncident(cid, b, false);
  if (v.anpd === 'sim' && !v.anpd_date) throw fail('DATA_OBRIGATORIA', 'Informe a data em que a ANPD foi comunicada');
  const t = now();
  const number = (db.prepare('SELECT MAX(number) AS n FROM compliance_incidents WHERE company_id = ?').get(cid).n || 0) + 1;
  const cols = ['company_id', 'number', 'created_by', 'created_at', 'updated_at', ...Object.keys(v)];
  const id = Number(db.prepare(`INSERT INTO compliance_incidents (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(cid, number, u.id, t, t, ...Object.values(v)).lastInsertRowid);
  log(cid, 'incident', id, u.id, 'registrado', { gravidade: v.severity || 'media' });
  audit(cid, who(u), 'compliance.incidente_registrado', 'compliance_incident', id, { gravidade: v.severity || 'media' });
  return incidentDetail(cid, actor, id);
}
export function updateIncident(cid, actor, id, b = {}) {
  const u = manager(actor);
  const r = incidentRow(cid, id);
  const v = cleanIncident(cid, b, true);
  if ((v.anpd ?? r.anpd) === 'sim' && !(v.anpd_date !== undefined ? v.anpd_date : r.anpd_date)) throw fail('DATA_OBRIGATORIA', 'Informe a data em que a ANPD foi comunicada');
  const changes = {};
  for (const k of Object.keys(v)) if (String(r[k] ?? '') !== String(v[k] ?? '')) changes[k] = ['description', 'measures', 'data_affected', 'subjects'].includes(k) ? 'alterado' : { de: r[k] ?? null, para: v[k] ?? null };
  if (!Object.keys(changes).length) return incidentDetail(cid, actor, r.id);
  const extra = [];
  if (v.status === 'encerrado' && r.status !== 'encerrado') extra.push(['closed_at', now()], ['closed_by', u.id]);
  if (v.status && v.status !== 'encerrado' && r.status === 'encerrado') extra.push(['closed_at', null], ['closed_by', null]);
  const all = [...Object.entries(v), ...extra];
  db.prepare(`UPDATE compliance_incidents SET ${all.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...all.map(([, x]) => x), now(), r.id);
  log(cid, 'incident', r.id, u.id, 'alterado', changes, txt(b.note, 500));
  audit(cid, who(u), 'compliance.incidente_alterado', 'compliance_incident', r.id, { campos: Object.keys(changes) });
  return incidentDetail(cid, actor, r.id);
}
export function incidentDetail(cid, actor, id) {
  viewer(actor);
  const r = incidentRow(cid, id);
  return { ...incidentShape(r), history: history(cid, 'incident', r.id) };
}
export function listIncidents(cid, actor, q = {}) {
  viewer(actor);
  const where = ['company_id = ?']; const args = [cid];
  if (q.status === 'abertos' || !q.status) where.push("status != 'encerrado'");
  else if (INCIDENT_STATUS[q.status]) where.push('status = ?'), args.push(q.status);
  return db.prepare(`SELECT * FROM compliance_incidents WHERE ${where.join(' AND ')} ORDER BY detected_at DESC, id DESC`).all(...args).map(incidentShape);
}

// ========================================================================== RESUMO / META / PAINEL
export function summary(cid, actor) {
  viewer(actor);
  return companySummary(cid);
}
export function companySummary(cid, t = today()) {
  const act = `status IN (${ACTIVE.map((s) => `'${s}'`).join(',')})`;
  const r = db.prepare(`SELECT SUM(score >= 20) AS criticos, SUM(score >= 10 AND score < 20) AS altos, COUNT(*) AS ativos, SUM(next_review IS NOT NULL AND next_review < ?) AS revisoes_vencidas
    FROM compliance_risks WHERE company_id = ? AND ${act}`).get(t, cid);
  const sug = db.prepare("SELECT COUNT(*) FROM compliance_risks WHERE company_id = ? AND status = 'sugestao'").pluck().get(cid);
  const inc = db.prepare("SELECT COUNT(*) FROM compliance_incidents WHERE company_id = ? AND status != 'encerrado'").pluck().get(cid);
  const team = twofa.teamCounts(cid);
  const policies = db.prepare('SELECT COUNT(*) FROM compliance_retention WHERE company_id = ? AND months IS NOT NULL').pluck().get(cid);
  return {
    riscos_ativos: r.ativos || 0, riscos_criticos: r.criticos || 0, riscos_altos: r.altos || 0, revisoes_vencidas: r.revisoes_vencidas || 0, sugestoes_pendentes: sug,
    incidentes_abertos: inc, equipe_total: team.total, equipe_2fa: team.com_2fa, pct_2fa: team.pct, admins_sem_2fa: team.admins_sem_2fa,
    politicas_definidas: policies, politicas_total: Object.keys(RETENTION_CATEGORIES).length,
  };
}
export const hasData = (cid) => has('compliance_risks');

export function meta(cid, actor) {
  const u = viewer(actor);
  return {
    can_view: true, can_manage: can(actor, 'compliance.gerenciar'), is_admin: u.role === 'admin', today: today(),
    categories: CATEGORIES, statuses: RISK_STATUS, levels: LEVELS, retention_categories: RETENTION_CATEGORIES, retention_actions: RETENTION_ACTIONS,
    retention_references: RETENTION_REFERENCES, severity: SEVERITY, yes_no: YES_NO, incident_status: INCIDENT_STATUS,
    users: db.prepare('SELECT id, name FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(cid),
    policies_2fa: twofa.POLICIES, policy_2fa: twofa.getPolicy(cid),
  };
}
/** Segurança da equipe: quem tem 2FA (sem segredos). Admin ou quem vê o Compliance. */
export function teamSecurity(cid, actor) {
  const u = human(actor);
  if (u.role !== 'admin' && !can(actor, 'compliance.ver') && !can(actor, 'compliance.gerenciar')) throw new PermissionError('Sem permissão: ver a segurança da equipe');
  return { list: twofa.teamStatus(cid), counts: twofa.teamCounts(cid), policy: twofa.getPolicy(cid), policies: twofa.POLICIES, is_admin: u.role === 'admin' };
}

// ========================================================================== ROTAS
export function complianceRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      // 401 aqui é "senha/código errado" (a sessão já passou pelo auth): vira 400 para a tela não voltar ao login.
      const status = err.status === 401 ? 400 : (err.status || 400);
      if ((status >= 500 && err.code !== '2FA_WHATSAPP_FALHOU') || !err.code) console.error('Compliance:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  // --- 2FA do próprio perfil (sem permissão especial; cada pessoa só mexe na sua) ---
  r.get('/2fa', auth, wrap((req) => twofa.status(actor(req))));
  r.post('/2fa/iniciar', auth, wrap(async (req) => {
    const s = twofa.startEnrollment(actor(req), b(req).password);
    let qr = null;
    try { qr = await QRCode.toDataURL(s.uri, { margin: 1, width: 220 }); } catch { qr = null; }
    return { ...s, qr };
  }));
  r.post('/2fa/confirmar', auth, wrap((req) => twofa.confirmEnrollment(actor(req), b(req).code)));
  r.post('/2fa/desligar', auth, wrap((req) => twofa.disable(actor(req), b(req))));
  r.post('/2fa/novos-codigos', auth, wrap((req) => twofa.regenerateCodes(actor(req), b(req))));
  // 080: código pelo WhatsApp (recomendado). Ligar (ou trocar do aplicativo), reenviar, confirmar e pedir um código
  // para confirmar "desligar"/"gerar novos códigos".
  r.post('/2fa/whatsapp/iniciar', auth, wrap((req) => twofa.startWhatsappEnrollment(actor(req), b(req), { ip: req.ip })));
  r.post('/2fa/whatsapp/reenviar', auth, wrap((req) => twofa.resendWhatsappEnrollment(actor(req), { ip: req.ip })));
  r.post('/2fa/whatsapp/confirmar', auth, wrap((req) => twofa.confirmWhatsappEnrollment(actor(req), b(req).code)));
  r.post('/2fa/whatsapp/enviar-codigo', auth, wrap((req) => twofa.sendActionCode(actor(req), { ip: req.ip })));
  // --- segurança da equipe ---
  r.get('/equipe', auth, wrap((req) => teamSecurity(cid(req), actor(req))));
  r.post('/equipe/:id/zerar-2fa', auth, wrap((req) => twofa.adminReset(cid(req), actor(req), req.params.id, b(req))));
  r.put('/equipe/regra-2fa', auth, wrap((req) => twofa.setPolicy(cid(req), actor(req), b(req).policy)));
  // --- módulo ---
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  r.get('/riscos', auth, wrap((req) => ({ list: listRisks(cid(req), actor(req), qs(req)) })));
  r.get('/riscos/mapa', auth, wrap((req) => heatmap(cid(req), actor(req))));
  r.post('/riscos', auth, wrap((req) => createRisk(cid(req), actor(req), b(req))));
  r.post('/riscos/sugestoes', auth, wrap((req) => loadSuggestions(cid(req), actor(req))));
  r.get('/riscos/:id', auth, wrap((req) => riskDetail(cid(req), actor(req), req.params.id)));
  r.put('/riscos/:id', auth, wrap((req) => updateRisk(cid(req), actor(req), req.params.id, b(req))));
  r.post('/riscos/:id/revisar', auth, wrap((req) => reviewRisk(cid(req), actor(req), req.params.id, b(req))));
  r.post('/riscos/:id/tarefa', auth, wrap((req) => createRiskTask(cid(req), actor(req), req.params.id, b(req))));
  r.post('/riscos/:id/descartar', auth, wrap((req) => discardRisk(cid(req), actor(req), req.params.id, b(req))));
  r.get('/retencao', auth, wrap((req) => listPolicies(cid(req), actor(req))));
  r.put('/retencao/:categoria', auth, wrap((req) => savePolicy(cid(req), actor(req), req.params.categoria, b(req))));
  r.get('/retencao/relatorio', auth, wrap((req) => retentionReport(cid(req), actor(req), qs(req))));
  r.get('/incidentes', auth, wrap((req) => ({ list: listIncidents(cid(req), actor(req), qs(req)) })));
  r.post('/incidentes', auth, wrap((req) => createIncident(cid(req), actor(req), b(req))));
  r.get('/incidentes/:id', auth, wrap((req) => incidentDetail(cid(req), actor(req), req.params.id)));
  r.put('/incidentes/:id', auth, wrap((req) => updateIncident(cid(req), actor(req), req.params.id, b(req))));
  return r;
}

