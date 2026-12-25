// ---------------------------------------------------------------------------
// Jurídico (Missão M14).
//  PROCESSOS E CASOS: número CNJ (formato NNNNNNN-DD.AAAA.J.TR.OOOO com dígito verificador módulo 97 conferido)
//    ou outro número (processo administrativo, auto de infração, notificação, número antigo); tipo (cível,
//    trabalhista, criminal, administrativo, juizado, extrajudicial/notificação, multa/recurso de trânsito); polo
//    da empresa (autor/réu/outro); partes ligadas ao cliente do CRM, ao colaborador do RH ou em texto livre;
//    empresa do grupo (legal_entities); tribunal, vara e comarca; advogado responsável (usuário interno ou
//    escritório externo com OAB); valor da causa; risco (provável/possível/remoto, só informativo para a
//    provisão); situação (ativo, suspenso, arquivado, encerrado com resultado); ligação com contrato, sinistro
//    e multa (sem copiar os dados: guarda só o id).
//  ANDAMENTOS (linha do tempo, lançamento manual; erro se risca, não se apaga), AUDIÊNCIAS (data, hora, local,
//    link, resultado) e PRAZOS (vencimento, responsável, cumprido/reaberto; pode criar uma Tarefa para o
//    responsável). Alerta de prazos vencidos e vencendo em 7 dias e de audiências nos próximos 7 dias.
//  CUSTOS E HONORÁRIOS: custas, honorários, acordos, condenações, depósitos, perícias. Lançamento opcional no
//    💰 Financeiro, SEMPRE em aberto (source='juridico', exige financeiro.editar, nunca é pago sozinho). Acordo e
//    condenação exigem a confirmação expressa de quem lança (decisão humana).
//  DOCUMENTOS E PEÇAS: anexos cifrados em DATA_DIR/juridico (PDF/imagem), arquivados em vez de apagados.
//  MODELOS: texto com campos {{processo.numero}}, {{cliente.nome}}, {{empresa.razao}}... usando o MESMO motor
//    do modelo de contrato (renderMarkup em src/contracts/store.js: todo valor é escapado). O documento gerado
//    fica congelado (HTML + SHA-256) para imprimir/salvar em PDF. Nada é enviado automaticamente.
//  PERMISSÕES: juridico.ver e juridico.gerenciar, só de pessoas (HUMAN_ONLY). O Lion não vê processos.
//  SEM INTEGRAÇÃO com PJe, e-SAJ, Projudi ou qualquer tribunal: andamentos e prazos são lançados à mão.
//  CÁLCULO DE PRAZOS (063): sugere o vencimento contando N dias úteis da intimação (CPC arts. 219 e 224: exclui o
//    dia do começo, inclui o do vencimento, só dias úteis), sem sábados, domingos, feriados nacionais (fixos e os
//    móveis pela Páscoa), recesso de 20/12 a 20/01 (CPC art. 220) e os feriados/suspensões LOCAIS cadastrados pela
//    empresa. Prazo em dobro opcional. A data sugerida continua editável e a tela pede "conferir no tribunal".
// Documentação: docs/JURIDICO.md
// ---------------------------------------------------------------------------
import express from 'express';
import { botaoImprimir } from './core/csp.js'; // 147: botão Imprimir sem handler inline (CSP rígida)
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 219 (P-215a): listas com teto informam o total
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { isoDate, digits, fmtDoc, ValidationError } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { encrypt, decrypt, sniffMime } from './crm/documents.js';
import { renderMarkup, fmtPhone } from './contracts/store.js';
import { createEntry, docOf } from './financeiro.js';
import { createTask, updateTask } from './tarefas.js';
import { carteiraDe, sqlCarteira, veCliente } from './crm/carteira-197.js'; // 197: restrição por carteira (leitura)
import './empresas.js';                       // legal_entities (042)
import './frota/sinistros.js';                // fleet_claims (048)
import './rh.js';                             // hr_employees (050)
import { contemSemAcento } from './core/sem-acento.js'; // 220 (P-219d): procura sem acento (função crm_norm)

migration('051_juridico', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS legal_cases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    number INTEGER NOT NULL,                    -- sequência por empresa (JUR-00001)
    cnj_number TEXT,                            -- 20 dígitos, conferido (módulo 97)
    other_number TEXT,                          -- nº administrativo, AIT, notificação, número antigo
    kind TEXT NOT NULL,                         -- civel | trabalhista | criminal | administrativo | juizado | extrajudicial | transito
    side TEXT NOT NULL DEFAULT 'reu',           -- polo da empresa: autor | reu | outro
    subject TEXT NOT NULL,                      -- objeto / resumo
    entity_id INTEGER,                          -- empresa do grupo (legal_entities)
    court TEXT, court_division TEXT, district TEXT,   -- tribunal/órgão, vara, comarca
    filed_date TEXT,                            -- distribuição / abertura
    lawyer_kind TEXT NOT NULL DEFAULT 'interno',-- interno | externo
    lawyer_user_id INTEGER, lawyer_name TEXT, lawyer_oab TEXT, lawyer_office TEXT,
    claim_cents INTEGER,                        -- valor da causa
    risk TEXT,                                  -- provavel | possivel | remoto (informativo)
    risk_cents INTEGER,                         -- estimativa de perda (informativo)
    status TEXT NOT NULL DEFAULT 'ativo',       -- ativo | suspenso | arquivado | encerrado
    outcome TEXT, outcome_note TEXT, closed_at INTEGER, closed_by INTEGER,
    status_reason TEXT,
    contract_id INTEGER, claim_id INTEGER, fine_id INTEGER,
    notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_lc_company ON legal_cases(company_id, status);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_lc_cnj ON legal_cases(company_id, cnj_number) WHERE cnj_number IS NOT NULL;
  CREATE TABLE IF NOT EXISTS legal_parties (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    case_id INTEGER NOT NULL REFERENCES legal_cases(id),
    role TEXT NOT NULL,                         -- autor | reu | terceiro | testemunha
    customer_id INTEGER, employee_id INTEGER,
    name TEXT NOT NULL, doc TEXT, note TEXT,
    removed_at INTEGER, removed_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lp_case ON legal_parties(case_id);
  CREATE TABLE IF NOT EXISTS legal_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    case_id INTEGER NOT NULL REFERENCES legal_cases(id),
    kind TEXT NOT NULL DEFAULT 'andamento',     -- andamento (manual) | sistema
    date TEXT NOT NULL,
    body TEXT NOT NULL,
    user_id INTEGER, created_at INTEGER NOT NULL,
    canceled_at INTEGER, canceled_by INTEGER, cancel_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_le_case ON legal_events(case_id, date);
  CREATE TABLE IF NOT EXISTS legal_hearings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    case_id INTEGER NOT NULL REFERENCES legal_cases(id),
    kind TEXT NOT NULL,                         -- conciliacao | instrucao | una | julgamento | outra
    date TEXT NOT NULL, time TEXT,
    place TEXT, link TEXT, note TEXT,
    status TEXT NOT NULL DEFAULT 'agendada',    -- agendada | realizada | redesignada | cancelada
    result_note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lh_company ON legal_hearings(company_id, status, date);
  CREATE TABLE IF NOT EXISTS legal_deadlines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    case_id INTEGER NOT NULL REFERENCES legal_cases(id),
    title TEXT NOT NULL,
    due_date TEXT NOT NULL,
    responsible_id INTEGER,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'aberto',      -- aberto | cumprido | cancelado
    done_at INTEGER, done_by INTEGER,
    task_id INTEGER,                            -- tarefa criada para o responsável (src/tarefas.js)
    cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ld_company ON legal_deadlines(company_id, status, due_date);
  CREATE TABLE IF NOT EXISTS legal_costs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    case_id INTEGER NOT NULL REFERENCES legal_cases(id),
    kind TEXT NOT NULL,                         -- custas | honorarios_contratuais | honorarios_sucumbencia | acordo | condenacao | deposito | pericia | outro
    direction TEXT NOT NULL,                    -- pagar | receber
    amount_cents INTEGER NOT NULL,
    date TEXT NOT NULL,
    description TEXT,
    fin_entry_id INTEGER,                       -- lançamento em aberto no Financeiro (opcional)
    confirmed_by INTEGER,                       -- acordo/condenação: quem confirmou a decisão
    status TEXT NOT NULL DEFAULT 'registrado',  -- registrado | cancelado
    cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lco_company ON legal_costs(company_id, case_id);
  CREATE TABLE IF NOT EXISTS legal_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    case_id INTEGER NOT NULL REFERENCES legal_cases(id),
    kind TEXT NOT NULL,                         -- peticao | decisao | procuracao | contrato | comprovante | outro
    title TEXT,
    file TEXT NOT NULL, file_name TEXT, mime TEXT, size INTEGER,
    archived_at INTEGER, archived_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lf_case ON legal_files(case_id);
  CREATE TABLE IF NOT EXISTS legal_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    category TEXT,
    body TEXT NOT NULL,
    archived_at INTEGER, archived_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lt_company ON legal_templates(company_id);
  CREATE TABLE IF NOT EXISTS legal_generated (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    case_id INTEGER NOT NULL REFERENCES legal_cases(id),
    template_id INTEGER, template_name TEXT,
    html TEXT NOT NULL, sha256 TEXT NOT NULL,
    archived_at INTEGER, archived_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lg_case ON legal_generated(case_id);`);
});
// Cálculo de prazos processuais (063): o prazo guarda a base da conta (intimação, dias úteis, em dobro e a data
// sugerida) e a empresa cadastra os feriados/suspensões LOCAIS do tribunal/comarca (os nacionais são calculados).
migration('063_juridico_prazos_feriados', (d) => {
  for (const [col, type] of [['intimation_date', 'TEXT'], ['business_days', 'INTEGER'], ['doubled', 'INTEGER NOT NULL DEFAULT 0'], ['suggested_due', 'TEXT']]) {
    if (!hasColumn('legal_deadlines', col)) d.exec(`ALTER TABLE legal_deadlines ADD COLUMN ${col} ${type}`);
  }
  d.exec(`
  CREATE TABLE IF NOT EXISTS legal_holidays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    date TEXT NOT NULL,                         -- primeiro dia (AAAA-MM-DD)
    end_date TEXT,                              -- último dia (suspensão de vários dias); vazio = só um dia
    kind TEXT NOT NULL DEFAULT 'feriado',       -- feriado | suspensao
    description TEXT NOT NULL,
    comarca TEXT,                               -- tribunal/comarca a que vale; vazio = todos os processos da empresa
    source TEXT,                                -- ato/portaria do tribunal (referência para conferência)
    created_by INTEGER, created_at INTEGER NOT NULL,
    archived_at INTEGER, archived_by INTEGER, archive_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_legal_holidays ON legal_holidays(company_id, date);`);
});
// Classificação de risco feita por PESSOA, com histórico (096): quem classificou, quando, com que estimativa e por quê.
// A provisão contábil sugerida (CPC 25) e o relatório da diretoria ficam em src/juridico-gestao.js.
migration('096_juridico_risco', (d) => {
  for (const [col, type] of [['risk_by', 'INTEGER'], ['risk_at', 'INTEGER'], ['risk_note', 'TEXT']]) {
    if (!hasColumn('legal_cases', col)) d.exec(`ALTER TABLE legal_cases ADD COLUMN ${col} ${type}`);
  }
  d.exec(`
  CREATE TABLE IF NOT EXISTS legal_risk_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    case_id INTEGER NOT NULL REFERENCES legal_cases(id),
    risk TEXT,                                  -- provavel | possivel | remoto | NULL (sem classificação)
    risk_cents INTEGER,                         -- estimativa de perda informada pela pessoa
    note TEXT,                                  -- fundamento da classificação
    user_id INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lrh_case ON legal_risk_history(company_id, case_id, id);`);
});


export const KINDS = {
  civel: 'Cível', trabalhista: 'Trabalhista', criminal: 'Criminal', administrativo: 'Administrativo', juizado: 'Juizado especial',
  extrajudicial: 'Extrajudicial / notificação', transito: 'Multa / recurso de trânsito',
};
export const SIDES = { autor: 'Autor (a empresa move)', reu: 'Réu (a empresa é parte passiva)', outro: 'Outro / interessado' };
export const STATUS = { ativo: 'Ativo', suspenso: 'Suspenso', arquivado: 'Arquivado', encerrado: 'Encerrado' };
export const OUTCOMES = {
  procedente: 'Procedente', parcial: 'Parcialmente procedente', improcedente: 'Improcedente', acordo: 'Acordo',
  extinto: 'Extinto sem julgamento do mérito', desistencia: 'Desistência', deferido: 'Recurso deferido', indeferido: 'Recurso indeferido', outro: 'Outro',
};
export const RISKS = { provavel: 'Provável', possivel: 'Possível', remoto: 'Remoto' };
export const ROLES = { autor: 'Autor / requerente', reu: 'Réu / requerido', terceiro: 'Terceiro', testemunha: 'Testemunha' };
export const HEARING_KINDS = { conciliacao: 'Conciliação / mediação', instrucao: 'Instrução', una: 'Una (conciliação + instrução)', julgamento: 'Julgamento', outra: 'Outra' };
export const HEARING_STATUS = { agendada: 'Agendada', realizada: 'Realizada', redesignada: 'Redesignada', cancelada: 'Cancelada' };
export const DEADLINE_STATUS = { aberto: 'Em aberto', cumprido: 'Cumprido', cancelado: 'Cancelado' };
export const COST_KINDS = {
  custas: 'Custas processuais', honorarios_contratuais: 'Honorários contratuais (advogado)', honorarios_sucumbencia: 'Honorários de sucumbência',
  acordo: 'Acordo', condenacao: 'Condenação', deposito: 'Depósito judicial / recursal', pericia: 'Perícia', outro: 'Outro',
};
export const DECISION_KINDS = ['acordo', 'condenacao'];   // exigem confirmação expressa de quem lança
export const DIRECTIONS = { pagar: 'A pagar (saída)', receber: 'A receber (entrada)' };
export const FILE_KINDS = { peticao: 'Petição / peça', decisao: 'Decisão / sentença', procuracao: 'Procuração', contrato: 'Contrato / acordo', comprovante: 'Comprovante / guia', notificacao: 'Notificação', outro: 'Outro' };
export const ALERT_DAYS = 7;
const DIR = path.join(DATA_DIR, 'juridico');
const MAX_FILE = 15 * 1024 * 1024;
const FILE_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

/** Campos que os modelos aceitam (com a explicação que aparece na tela). */
export const TEMPLATE_FIELDS = {
  'processo.codigo': 'Código interno (JUR-00001)', 'processo.numero': 'Número CNJ (ou o outro número, se não houver CNJ)',
  'processo.numero_cnj': 'Número CNJ', 'processo.outro_numero': 'Outro número (administrativo, AIT, notificação)',
  'processo.tipo': 'Tipo', 'processo.polo': 'Polo da empresa', 'processo.objeto': 'Objeto / resumo', 'processo.tribunal': 'Tribunal / órgão',
  'processo.vara': 'Vara', 'processo.comarca': 'Comarca', 'processo.valor_causa': 'Valor da causa', 'processo.distribuicao': 'Data de distribuição',
  'processo.situacao': 'Situação',
  'cliente.nome': 'Nome do cliente (primeira parte ligada ao CRM)', 'cliente.documento': 'CPF/CNPJ do cliente', 'cliente.tipo_documento': 'CPF ou CNPJ',
  'cliente.endereco': 'Endereço do cliente', 'cliente.email': 'E-mail do cliente', 'cliente.telefone': 'Telefone do cliente',
  'parte_contraria.nome': 'Nome da parte contrária', 'parte_contraria.documento': 'CPF/CNPJ da parte contrária', partes: 'Todas as partes, com o papel',
  'colaborador.nome': 'Nome do colaborador (parte ligada ao RH)', 'colaborador.cargo': 'Cargo do colaborador',
  'empresa.razao': 'Razão social da empresa do grupo', 'empresa.fantasia': 'Nome fantasia', 'empresa.cnpj': 'CNPJ', 'empresa.endereco': 'Endereço da empresa',
  'empresa.cidade': 'Cidade/UF da empresa',
  'advogado.nome': 'Advogado responsável', 'advogado.oab': 'OAB do advogado', 'advogado.escritorio': 'Escritório externo',
  'contrato.numero': 'Número do contrato ligado', 'multa.ait': 'AIT da multa ligada', 'multa.placa': 'Placa da multa', 'multa.orgao': 'Órgão autuador',
  'multa.data': 'Data da infração',
  // 107: mais dados da multa para os modelos de defesa/recurso (gerados direto da multa: src/ligacoes.js)
  'multa.hora': 'Hora da infração', 'multa.local': 'Local da infração', 'multa.descricao': 'Descrição da infração', 'multa.codigo': 'Código da infração (enquadramento)',
  'multa.valor': 'Valor da multa', 'multa.pontos': 'Pontos', 'multa.notificacao': 'Data da notificação de autuação', 'multa.condutor': 'Condutor indicado (nome)',
  'multa.veiculo': 'Veículo (marca, modelo e ano)', 'multa.renavam': 'Renavam do veículo', 'multa.chassi': 'Chassi do veículo',
  'sinistro.numero': 'Número do sinistro ligado', 'sinistro.placa': 'Placa do sinistro',
  'audiencia.proxima': 'Próxima audiência agendada', 'prazo.proximo': 'Próximo prazo em aberto',
  'data.hoje': 'Data de hoje (DD/MM/AAAA)', 'data.extenso': 'Data de hoje por extenso',
  // 096: só preenchidos na NOTIFICAÇÃO DE COBRANÇA (aba 📨 Notificações, a partir do Financeiro); no processo saem "—"
  'notificado.nome': 'Notificação de cobrança: nome do devedor', 'notificado.documento': 'Notificação de cobrança: CPF/CNPJ do devedor',
  'notificado.endereco': 'Notificação de cobrança: endereço do devedor (CRM)', 'debito.total': 'Notificação de cobrança: total em aberto',
  'debito.lista': 'Notificação de cobrança: lista das contas (descrição, vencimento, valor)', 'debito.vencimento_mais_antigo': 'Notificação de cobrança: vencimento mais antigo',
  'debito.prazo_pagamento': 'Notificação de cobrança: prazo dado para pagar',
};

const now = () => Math.floor(Date.now() / 1000);
/** Data de hoje em Cuiabá (UTC−4), AAAA-MM-DD. */
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
export const addDays = (iso, n) => { const dt = new Date(`${iso}T12:00:00Z`); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); };
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 5000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '');
const brl = (c) => (c == null ? '' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const dateOr = (v, label, fallback = null) => { if (v === '' || v == null) return fallback; const x = isoDate(v); if (!x) throw fail('DATA_INVALIDA', `${label}: data inválida`); return x; };
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const code = (n) => `JUR-${String(n).padStart(5, '0')}`;

/** Valor em reais (1.234,56 / 1234.56) → centavos. */
export function parseCents(v, label = 'Valor') {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') { if (!Number.isFinite(v) || v < 0 || v >= 1e11) throw fail('VALOR_INVALIDO', `${label} inválido`); return Math.round(v * 100); }
  const s = String(v).replace(/[R$\s]/g, '');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s);
  if (!Number.isFinite(n) || n < 0 || n >= 1e11) throw fail('VALOR_INVALIDO', `${label} inválido`);
  return Math.round(n * 100);
}

// ========================================================================== NÚMERO CNJ
/**
 * Número único CNJ (Resolução CNJ 65/2008): NNNNNNN-DD.AAAA.J.TR.OOOO (20 dígitos).
 * DD = 98 − (NNNNNNN AAAA J TR OOOO 00 mod 97). Aceita com ou sem pontuação.
 * Devolve { ok, digits, formatted, error }.
 */
export function cnjCheckDigits(n7, year, j, tr, origin) {
  const base = BigInt(`${n7}${year}${j}${tr}${origin}00`);
  return String(98n - (base % 97n)).padStart(2, '0');
}
export function formatCnj(d) { return `${d.slice(0, 7)}-${d.slice(7, 9)}.${d.slice(9, 13)}.${d.slice(13, 14)}.${d.slice(14, 16)}.${d.slice(16, 20)}`; }
export function validateCnj(v) {
  const raw = String(v ?? '').trim();
  if (!raw) return { ok: false, error: 'Informe o número' };
  if (/[^\d.\-\s]/.test(raw)) return { ok: false, error: 'O número CNJ só tem dígitos, pontos e hífen (NNNNNNN-DD.AAAA.J.TR.OOOO)' };
  const d = digits(raw);
  if (d.length !== 20) return { ok: false, error: `O número CNJ tem 20 dígitos (NNNNNNN-DD.AAAA.J.TR.OOOO); este tem ${d.length}` };
  const year = Number(d.slice(9, 13));
  if (year < 1900 || year > new Date().getUTCFullYear() + 1) return { ok: false, error: 'Ano do número CNJ inválido' };
  if (d[13] === '0') return { ok: false, error: 'Segmento da Justiça (J) inválido: vai de 1 a 9' };
  const dd = cnjCheckDigits(d.slice(0, 7), d.slice(9, 13), d.slice(13, 14), d.slice(14, 16), d.slice(16, 20));
  if (dd !== d.slice(7, 9)) return { ok: false, error: 'Número CNJ com dígito verificador errado (confira se não há dígito trocado)' };
  return { ok: true, digits: d, formatted: formatCnj(d) };
}

// ========================================================================== QUEM PODE
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários acessam o Jurídico. O Lion não vê processos.');
  return actor.user;
}
function viewer(actor) {
  const u = human(actor);
  if (!can(actor, 'juridico.ver') && !can(actor, 'juridico.gerenciar')) throw new PermissionError('Sem permissão: ver o Jurídico');
  return u;
}
function manager(actor) {
  const u = human(actor);
  requirePerm(actor, 'juridico.gerenciar', 'Sem permissão: cadastrar e alterar processos, prazos, custos e modelos (precisa de "Jurídico: gerenciar")');
  return u;
}
const who = (u) => ({ type: 'user', id: u.id });
function log(cid, caseId, userId, body) {
  db.prepare("INSERT INTO legal_events (company_id, case_id, kind, date, body, user_id, created_at) VALUES (?, ?, 'sistema', ?, ?, ?, ?)").run(cid, caseId, today(), String(body).slice(0, 1000), userId || null, now());
}

// ========================================================================== PROCESSOS
function caseRow(cid, id) {
  const c = db.prepare('SELECT * FROM legal_cases WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw fail('NAO_ENCONTRADO', 'Processo não encontrado', 404);
  return c;
}
const CASE_SELECT = `SELECT c.*, le.razao AS entity_razao, le.fantasia AS entity_fantasia, lu.name AS lawyer_user_name,
    k.number AS contract_number, f.ait AS fine_ait, f.plate AS fine_plate, cl.number AS claim_number, cl.plate AS claim_plate
  FROM legal_cases c
  LEFT JOIN legal_entities le ON le.id = c.entity_id AND le.company_id = c.company_id
  LEFT JOIN users lu ON lu.id = c.lawyer_user_id AND lu.company_id = c.company_id
  LEFT JOIN contracts k ON k.id = c.contract_id AND k.company_id = c.company_id
  LEFT JOIN fleet_fines f ON f.id = c.fine_id AND f.company_id = c.company_id
  LEFT JOIN fleet_claims cl ON cl.id = c.claim_id AND cl.company_id = c.company_id`;
function shape(c) {
  return {
    ...c, code: code(c.number), cnj_formatted: c.cnj_number ? formatCnj(c.cnj_number) : null,
    display_number: c.cnj_number ? formatCnj(c.cnj_number) : c.other_number || null,
    kind_label: KINDS[c.kind] || c.kind, side_label: SIDES[c.side] || c.side, status_label: STATUS[c.status] || c.status,
    outcome_label: c.outcome ? OUTCOMES[c.outcome] || c.outcome : null, risk_label: c.risk ? RISKS[c.risk] : null,
    entity_name: c.entity_fantasia || c.entity_razao || null,
    lawyer_label: c.lawyer_kind === 'externo' ? [c.lawyer_name, c.lawyer_office].filter(Boolean).join(' · ') || null : c.lawyer_user_name || null,
    claim_code: c.claim_number ? `SIN-${String(c.claim_number).padStart(5, '0')}` : null,
  };
}

function refOrNull(cid, table, v, label) {
  if (v === '' || v == null) return null;
  const r = db.prepare(`SELECT id FROM ${table} WHERE id = ? AND company_id = ?`).get(Number(v), cid);
  if (!r) throw fail('REFERENCIA_INVALIDA', `${label} não encontrado(a)`);
  return r.id;
}

function cleanCase(cid, b, cur = {}) {
  const v = {};
  const isNew = !cur.id;
  if (isNew || b.kind !== undefined) { if (!KINDS[b.kind]) throw fail('TIPO_INVALIDO', 'Escolha o tipo do processo'); v.kind = b.kind; }
  if (isNew || b.side !== undefined) { const s = b.side || 'reu'; if (!SIDES[s]) throw fail('POLO_INVALIDO', 'Polo inválido'); v.side = s; }
  if (isNew || b.subject !== undefined) { const s = txt(b.subject, 300); if (!s || s.length < 3) throw fail('SEM_OBJETO', 'Descreva o objeto do processo (ex.: "Cobrança de avarias", "Reclamação trabalhista")'); v.subject = s; }
  if (b.cnj_number !== undefined) {
    if (b.cnj_number === '' || b.cnj_number == null) v.cnj_number = null;
    else { const r = validateCnj(b.cnj_number); if (!r.ok) throw fail('CNJ_INVALIDO', r.error); v.cnj_number = r.digits; }
  }
  if (b.other_number !== undefined) v.other_number = txt(b.other_number, 80);
  if (b.entity_id !== undefined) v.entity_id = refOrNull(cid, 'legal_entities', b.entity_id, 'Empresa do grupo');
  if (b.court !== undefined) v.court = txt(b.court, 120);
  if (b.court_division !== undefined) v.court_division = txt(b.court_division, 120);
  if (b.district !== undefined) v.district = txt(b.district, 120);
  if (b.filed_date !== undefined) v.filed_date = dateOr(b.filed_date, 'Distribuição');
  if (isNew || b.lawyer_kind !== undefined) { const k = b.lawyer_kind || cur.lawyer_kind || 'interno'; if (!['interno', 'externo'].includes(k)) throw fail('ADVOGADO_INVALIDO', 'Advogado: interno ou externo'); v.lawyer_kind = k; }
  if (b.lawyer_user_id !== undefined) {
    if (b.lawyer_user_id === '' || b.lawyer_user_id == null) v.lawyer_user_id = null;
    else { const u = db.prepare('SELECT id FROM users WHERE id = ? AND company_id = ?').get(Number(b.lawyer_user_id), cid); if (!u) throw fail('USUARIO_INVALIDO', 'Usuário não encontrado'); v.lawyer_user_id = u.id; }
  }
  if (b.lawyer_name !== undefined) v.lawyer_name = txt(b.lawyer_name, 160);
  if (b.lawyer_oab !== undefined) {
    const o = txt(b.lawyer_oab, 30)?.toUpperCase() || null;
    if (o && !/^[A-Z]{2}\s*\d{1,7}[A-Z]?$|^\d{1,7}[A-Z]?\s*\/?\s*[A-Z]{2}$/.test(o.replace(/^OAB\s*\/?\s*/, '').replace(/[.\-]/g, ''))) throw fail('OAB_INVALIDA', 'OAB inválida (ex.: MT 12345 ou 12345/MT)');
    v.lawyer_oab = o;
  }
  if (b.lawyer_office !== undefined) v.lawyer_office = txt(b.lawyer_office, 160);
  if (b.claim_value !== undefined) v.claim_cents = parseCents(b.claim_value, 'Valor da causa');
  if (b.risk !== undefined) { const r = b.risk || null; if (r && !RISKS[r]) throw fail('RISCO_INVALIDO', 'Risco: provável, possível ou remoto'); v.risk = r; }
  if (b.risk_value !== undefined) v.risk_cents = parseCents(b.risk_value, 'Estimativa de perda');
  if (b.contract_id !== undefined) v.contract_id = refOrNull(cid, 'contracts', b.contract_id, 'Contrato');
  if (b.claim_id !== undefined) v.claim_id = refOrNull(cid, 'fleet_claims', b.claim_id, 'Sinistro');
  if (b.fine_id !== undefined) v.fine_id = refOrNull(cid, 'fleet_fines', b.fine_id, 'Multa');
  if (b.notes !== undefined) v.notes = longTxt(b.notes, 3000);
  const m = { ...cur, ...v };
  if (m.lawyer_kind === 'externo') {
    if (!m.lawyer_name && !m.lawyer_office) throw fail('SEM_ADVOGADO', 'Advogado externo: informe o nome do advogado ou do escritório');
    if (b.lawyer_kind !== undefined || isNew) v.lawyer_user_id = null;
  } else if (b.lawyer_kind !== undefined) { v.lawyer_name = null; v.lawyer_office = null; }
  if (v.cnj_number && db.prepare('SELECT 1 FROM legal_cases WHERE company_id = ? AND cnj_number = ? AND id <> ?').get(cid, v.cnj_number, cur.id || 0)) throw fail('CNJ_REPETIDO', 'Já existe um processo com este número CNJ', 409);
  return v;
}

export function listCases(cid, actor, { q = '', status = 'abertos', kind = '', entity_id = '' } = {}) {
  viewer(actor);
  const where = ['c.company_id = ?']; const args = [cid];
  if (status === 'abertos') where.push("c.status IN ('ativo','suspenso')");
  else if (STATUS[status]) { where.push('c.status = ?'); args.push(status); }
  if (KINDS[kind]) { where.push('c.kind = ?'); args.push(kind); }
  if (entity_id) { where.push('c.entity_id = ?'); args.push(Number(entity_id)); }
  const s = txt(q, 80);
  if (s) {
    const d = digits(s);
    const like = `%${s}%`;
    const parts = ['c.subject LIKE ?', 'c.other_number LIKE ?', 'c.court LIKE ?', 'c.district LIKE ?', 'EXISTS (SELECT 1 FROM legal_parties p WHERE p.case_id = c.id AND p.removed_at IS NULL AND (p.name LIKE ?' + (d.length >= 4 ? ' OR p.doc LIKE ?' : '') + '))'];
    args.push(like, like, like, like, like);
    if (d.length >= 4) args.push(`%${d}%`);
    if (d.length >= 4) { parts.push('c.cnj_number LIKE ?'); args.push(`%${d}%`); }
    const jm = s.match(/^jur-?0*(\d+)$/i);
    if (jm) { parts.push('c.number = ?'); args.push(Number(jm[1])); }
    const sa = contemSemAcento(['c.subject', 'c.court', 'c.district'], s); const sp = contemSemAcento(['p.name'], s); // 220 (P-219d): sem acento no objeto, vara, comarca e nome da parte
    parts.push(sa.sql, `EXISTS (SELECT 1 FROM legal_parties p WHERE p.case_id = c.id AND p.removed_at IS NULL AND ${sp.sql})`); args.push(...sa.args, ...sp.args);
    where.push(`(${parts.join(' OR ')})`);
  }
  const day = today(); const lim = addDays(day, ALERT_DAYS);
  const rows219 = comTeto(`${CASE_SELECT} WHERE ${where.join(' AND ')} ORDER BY CASE c.status WHEN 'ativo' THEN 0 WHEN 'suspenso' THEN 1 ELSE 2 END, c.number DESC`, args, 2000); // 219 (P-215a)
  // 225 (P-219e): as três consultas de cada processo são preparadas uma vez (antes: 6.000 preparos para 2.000 processos); prazos e
  // audiências entram pelos índices idx225_ld_case e idx225_lh_case (antes o banco lia todos os prazos e audiências a cada processo).
  const qPartes = db.prepare('SELECT role, name FROM legal_parties WHERE case_id = ? AND removed_at IS NULL ORDER BY id');
  const qPrazo = db.prepare("SELECT title, due_date FROM legal_deadlines WHERE case_id = ? AND status = 'aberto' ORDER BY due_date LIMIT 1");
  const qAud = db.prepare("SELECT date, time, kind FROM legal_hearings WHERE case_id = ? AND status = 'agendada' AND date >= ? ORDER BY date, time LIMIT 1");
  return levarTeto(rows219, rows219.map((c) => {
    const x = shape(c);
    x.parties = qPartes.all(c.id).map((p) => ({ ...p, role_label: ROLES[p.role] }));
    x.next_deadline = qPrazo.get(c.id) || null;
    if (x.next_deadline) x.next_deadline.alert = x.next_deadline.due_date < day ? 'vencido' : x.next_deadline.due_date <= lim ? 'vencendo' : null;
    x.next_hearing = qAud.get(c.id, day) || null;
    return x;
  }));
}

export function createCase(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanCase(cid, b);
  if (v.entity_id == null && b.entity_id === undefined) {
    const def = db.prepare('SELECT id FROM legal_entities WHERE company_id = ? AND is_default = 1').get(cid);
    if (def) v.entity_id = def.id;
  }
  const t = now();
  const id = db.transaction(() => {
    const n = (db.prepare('SELECT MAX(number) FROM legal_cases WHERE company_id = ?').pluck().get(cid) || 0) + 1;
    const cols = { company_id: cid, number: n, ...v, status: 'ativo', created_by: u.id, created_at: t, updated_at: t };
    const keys = Object.keys(cols);
    return Number(db.prepare(`INSERT INTO legal_cases (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
  })();
  if (v.risk || v.risk_cents != null) recordRisk(cid, id, u, v.risk ?? null, v.risk_cents ?? null, b.risk_note);
  log(cid, id, u.id, `Processo cadastrado · ${KINDS[v.kind]}`);
  audit(cid, who(u), 'juridico.processo_criado', 'legal_case', id, { tipo: v.kind });
  if (Array.isArray(b.parties)) for (const p of b.parties) addParty(cid, actor, id, p);
  return caseDetail(cid, actor, id);
}

/** Grava a classificação de risco feita pela pessoa (quem, quando, estimativa e fundamento) e o histórico. */
function recordRisk(cid, caseId, u, risk, riskCents, note) {
  const t = now(); const n = longTxt(note, 1000);
  db.prepare('UPDATE legal_cases SET risk_by = ?, risk_at = ?, risk_note = ? WHERE id = ?').run(u.id, t, n, caseId);
  db.prepare('INSERT INTO legal_risk_history (company_id, case_id, risk, risk_cents, note, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(cid, caseId, risk || null, riskCents ?? null, n, u.id, t);
  log(cid, caseId, u.id, `🎯 Risco classificado: ${risk ? RISKS[risk] : 'sem classificação'}${riskCents != null ? ` · estimativa ${brl(riskCents)}` : ''}${n ? ` · ${n.slice(0, 200)}` : ''}`);
  audit(cid, who(u), 'juridico.risco_classificado', 'legal_case', caseId, { risco: risk || null, estimativa_cents: riskCents ?? null });
}

export function updateCase(cid, actor, id, b = {}) {
  const u = manager(actor);
  const cur = caseRow(cid, id);
  const v = cleanCase(cid, b, cur);
  const changed = Object.keys(v).filter((k) => cur[k] !== v[k] && !(cur[k] == null && v[k] == null));
  if (changed.length) {
    db.prepare(`UPDATE legal_cases SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k]), now(), cur.id);
    if (changed.includes('risk') || changed.includes('risk_cents')) recordRisk(cid, cur.id, u, 'risk' in v ? v.risk : cur.risk, 'risk_cents' in v ? v.risk_cents : cur.risk_cents, b.risk_note);
    log(cid, cur.id, u.id, `Cadastro alterado (${changed.length} campo(s))`);
    audit(cid, who(u), 'juridico.processo_alterado', 'legal_case', cur.id, { campos: changed });
  }
  return caseDetail(cid, actor, cur.id);
}

/** Mudança de situação: suspender, arquivar, encerrar (com resultado) ou reativar. Nada é apagado. */
export function setStatus(cid, actor, id, b = {}) {
  const u = manager(actor);
  const c = caseRow(cid, id);
  const st = b.status;
  if (!STATUS[st]) throw fail('SITUACAO_INVALIDA', 'Situação inválida');
  if (st === c.status) return caseDetail(cid, actor, c.id);
  const reason = txt(b.reason, 500);
  const t = now();
  if (st === 'encerrado') {
    if (!OUTCOMES[b.outcome]) throw fail('SEM_RESULTADO', 'Para encerrar, escolha o resultado');
    db.prepare("UPDATE legal_cases SET status = 'encerrado', outcome = ?, outcome_note = ?, status_reason = ?, closed_at = ?, closed_by = ?, updated_at = ? WHERE id = ?")
      .run(b.outcome, longTxt(b.outcome_note, 2000), reason, t, u.id, t, c.id);
    log(cid, c.id, u.id, `⏹️ Encerrado: ${OUTCOMES[b.outcome]}${reason ? ` · ${reason}` : ''}`);
  } else {
    if (!reason) throw fail('SEM_MOTIVO', st === 'ativo' ? 'Diga o motivo da reativação' : 'Diga o motivo');
    db.prepare(`UPDATE legal_cases SET status = ?, status_reason = ?, updated_at = ?${st === 'ativo' ? ', outcome = NULL, outcome_note = NULL, closed_at = NULL, closed_by = NULL' : ''} WHERE id = ?`).run(st, reason, t, c.id);
    log(cid, c.id, u.id, `${st === 'ativo' ? '▶️ Reativado' : st === 'suspenso' ? '⏸️ Suspenso' : '🗄️ Arquivado'}: ${reason}`);
  }
  audit(cid, who(u), 'juridico.situacao', 'legal_case', c.id, { de: c.status, para: st, resultado: b.outcome || null });
  const open = db.prepare("SELECT COUNT(*) FROM legal_deadlines WHERE case_id = ? AND status = 'aberto'").pluck().get(c.id);
  return { ...caseDetail(cid, actor, c.id), open_deadlines_warning: ['arquivado', 'encerrado'].includes(st) && open ? open : 0 };
}

function customerAddr(c) {
  if (!c) return '';
  return [c.street && `${c.street}${c.number ? `, ${c.number}` : ''}`, c.complement, c.district, c.city && `${c.city}${c.state ? `/${c.state}` : ''}`, c.cep && `CEP ${c.cep}`].filter(Boolean).join(' — ');
}

export function caseDetail(cid, actor, id) {
  viewer(actor);
  const c = db.prepare(`${CASE_SELECT} WHERE c.id = ? AND c.company_id = ?`).get(Number(id), cid);
  if (!c) throw fail('NAO_ENCONTRADO', 'Processo não encontrado', 404);
  const day = today(); const lim = addDays(day, ALERT_DAYS);
  const parties = db.prepare(`SELECT p.*, cu.name AS customer_name, cu.doc AS customer_doc, e.name AS employee_name FROM legal_parties p
    LEFT JOIN customers cu ON cu.id = p.customer_id AND cu.company_id = p.company_id
    LEFT JOIN hr_employees e ON e.id = p.employee_id AND e.company_id = p.company_id
    WHERE p.case_id = ? AND p.removed_at IS NULL ORDER BY p.id`).all(c.id).map((p) => ({ ...p, role_label: ROLES[p.role] || p.role, doc_fmt: p.doc ? fmtDoc(p.doc) : null }));
  const events = db.prepare('SELECT e.*, u.name AS user_name FROM legal_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.case_id = ? ORDER BY e.date DESC, e.id DESC').all(c.id);
  const hearings = db.prepare('SELECT * FROM legal_hearings WHERE case_id = ? ORDER BY date DESC, time DESC').all(c.id).map(hearingShape);
  const deadlines = db.prepare('SELECT d.*, u.name AS responsible_name FROM legal_deadlines d LEFT JOIN users u ON u.id = d.responsible_id WHERE d.case_id = ? ORDER BY CASE d.status WHEN \'aberto\' THEN 0 ELSE 1 END, d.due_date').all(c.id).map((d) => deadlineShape(d, day, lim));
  const costs = db.prepare('SELECT * FROM legal_costs WHERE case_id = ? ORDER BY date DESC, id DESC').all(c.id).map(costShape);
  const files = db.prepare('SELECT f.*, u.name AS user_name FROM legal_files f LEFT JOIN users u ON u.id = f.created_by WHERE f.case_id = ? ORDER BY f.archived_at IS NOT NULL, f.id DESC').all(c.id).map(fileShape);
  const generated = db.prepare('SELECT g.id, g.template_name, g.sha256, g.archived_at, g.created_at, u.name AS user_name FROM legal_generated g LEFT JOIN users u ON u.id = g.created_by WHERE g.case_id = ? ORDER BY g.id DESC').all(c.id);
  const reg = costs.filter((x) => x.status === 'registrado');
  const risk_history = db.prepare('SELECT h.*, u.name AS user_name FROM legal_risk_history h LEFT JOIN users u ON u.id = h.user_id WHERE h.case_id = ? AND h.company_id = ? ORDER BY h.id DESC').all(c.id, cid).map((h) => ({ ...h, risk_label: h.risk ? RISKS[h.risk] : 'Sem classificação' }));
  const riskBy = c.risk_by ? db.prepare('SELECT name FROM users WHERE id = ?').get(c.risk_by)?.name || null : null;
  return {
    ...shape(c), parties, events, hearings, deadlines, costs, files, generated, risk_history, risk_by_name: riskBy,
    totals: { pagar_cents: reg.filter((x) => x.direction === 'pagar').reduce((s, x) => s + x.amount_cents, 0), receber_cents: reg.filter((x) => x.direction === 'receber').reduce((s, x) => s + x.amount_cents, 0) },
    can_manage: can(actor, 'juridico.gerenciar'), can_fin: can(actor, 'financeiro.editar'),
  };
}

// ---------- partes ----------
export function addParty(cid, actor, caseId, b = {}) {
  const u = manager(actor);
  const c = caseRow(cid, caseId);
  if (!ROLES[b.role]) throw fail('PAPEL_INVALIDO', 'Escolha o papel da parte (autor, réu, terceiro, testemunha)');
  let name = txt(b.name, 160); let doc = digits(b.doc) || null; let customerId = null; let employeeId = null;
  if (b.customer_id) {
    const cu = db.prepare('SELECT id, name, doc FROM customers WHERE id = ? AND company_id = ?').get(Number(b.customer_id), cid);
    if (!cu || !veCliente(cid, actor, cu.id)) throw fail('CLIENTE_INVALIDO', 'Cliente não encontrado'); // 197: cliente de outra carteira
    customerId = cu.id; name = name || cu.name; doc = doc || cu.doc || null;
  } else if (b.employee_id) {
    const e = db.prepare('SELECT id, name, cpf FROM hr_employees WHERE id = ? AND company_id = ?').get(Number(b.employee_id), cid);
    if (!e) throw fail('COLABORADOR_INVALIDO', 'Colaborador não encontrado');
    employeeId = e.id; name = name || e.name; doc = doc || e.cpf || null;
  }
  if (!name || name.length < 2) throw fail('SEM_NOME', 'Informe o nome da parte (ou escolha o cliente/colaborador)');
  if (doc && !docOf(doc)) throw fail('DOC_INVALIDO', 'CPF/CNPJ da parte inválido');
  const id = Number(db.prepare('INSERT INTO legal_parties (company_id, case_id, role, customer_id, employee_id, name, doc, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, c.id, b.role, customerId, employeeId, name, doc, txt(b.note, 300), u.id, now()).lastInsertRowid);
  log(cid, c.id, u.id, `👤 Parte incluída: ${name} (${ROLES[b.role]})`);
  audit(cid, who(u), 'juridico.parte_incluida', 'legal_case', c.id, { party_id: id, papel: b.role, cliente: customerId, colaborador: employeeId });
  return { id };
}
/** Retirar parte (fica guardada com removed_at). */
export function removeParty(cid, actor, partyId, b = {}) {
  const u = manager(actor);
  const p = db.prepare('SELECT * FROM legal_parties WHERE id = ? AND company_id = ?').get(Number(partyId), cid);
  if (!p) throw fail('NAO_ENCONTRADO', 'Parte não encontrada', 404);
  if (p.removed_at) return { ok: true };
  db.prepare('UPDATE legal_parties SET removed_at = ?, removed_by = ? WHERE id = ?').run(now(), u.id, p.id);
  log(cid, p.case_id, u.id, `👤 Parte retirada: ${p.name}${txt(b.reason, 200) ? ` · ${txt(b.reason, 200)}` : ''}`);
  audit(cid, who(u), 'juridico.parte_retirada', 'legal_case', p.case_id, { party_id: p.id });
  return { ok: true };
}

// ---------- andamentos ----------
export function addEvent(cid, actor, caseId, b = {}) {
  const u = manager(actor);
  const c = caseRow(cid, caseId);
  const body = longTxt(b.body, 5000);
  if (!body || body.length < 3) throw fail('SEM_TEXTO', 'Escreva o andamento');
  const date = dateOr(b.date, 'Data', today());
  const id = Number(db.prepare("INSERT INTO legal_events (company_id, case_id, kind, date, body, user_id, created_at) VALUES (?, ?, 'andamento', ?, ?, ?, ?)").run(cid, c.id, date, body, u.id, now()).lastInsertRowid);
  db.prepare('UPDATE legal_cases SET updated_at = ? WHERE id = ?').run(now(), c.id);
  audit(cid, who(u), 'juridico.andamento', 'legal_case', c.id, { event_id: id });
  return { id };
}
/** Riscar andamento lançado por engano (continua visível, riscado, com o motivo). */
export function cancelEvent(cid, actor, eventId, b = {}) {
  const u = manager(actor);
  const e = db.prepare("SELECT * FROM legal_events WHERE id = ? AND company_id = ? AND kind = 'andamento'").get(Number(eventId), cid);
  if (!e) throw fail('NAO_ENCONTRADO', 'Andamento não encontrado', 404);
  if (e.canceled_at) return { ok: true };
  const reason = txt(b.reason, 300);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo');
  db.prepare('UPDATE legal_events SET canceled_at = ?, canceled_by = ?, cancel_reason = ? WHERE id = ?').run(now(), u.id, reason, e.id);
  audit(cid, who(u), 'juridico.andamento_riscado', 'legal_case', e.case_id, { event_id: e.id });
  return { ok: true };
}

// ---------- audiências ----------
function hearingShape(h) { return { ...h, kind_label: HEARING_KINDS[h.kind] || h.kind, status_label: HEARING_STATUS[h.status] || h.status }; }
function cleanTime(v) { const s = txt(v, 5); if (!s) return null; if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw fail('HORA_INVALIDA', 'Hora inválida (HH:MM)'); return s; }
function cleanLink(v) { const s = txt(v, 500); if (s && !/^https:\/\//i.test(s)) throw fail('LINK_INVALIDO', 'O link da audiência deve começar com https://'); return s; }
export function addHearing(cid, actor, caseId, b = {}) {
  const u = manager(actor);
  const c = caseRow(cid, caseId);
  if (!HEARING_KINDS[b.kind]) throw fail('TIPO_INVALIDO', 'Escolha o tipo da audiência');
  const date = dateOr(b.date, 'Data'); if (!date) throw fail('SEM_DATA', 'Informe a data da audiência');
  const t = now();
  const id = Number(db.prepare('INSERT INTO legal_hearings (company_id, case_id, kind, date, time, place, link, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, c.id, b.kind, date, cleanTime(b.time), txt(b.place, 200), cleanLink(b.link), longTxt(b.note, 1000), u.id, t, t).lastInsertRowid);
  log(cid, c.id, u.id, `📅 Audiência marcada: ${HEARING_KINDS[b.kind]} em ${brDate(date)}${b.time ? ` às ${b.time}` : ''}`);
  audit(cid, who(u), 'juridico.audiencia', 'legal_case', c.id, { hearing_id: id, data: date });
  return hearingShape(db.prepare('SELECT * FROM legal_hearings WHERE id = ?').get(id));
}
/** Resultado/alteração: realizada, redesignada (nova data), cancelada. */
export function updateHearing(cid, actor, hearingId, b = {}) {
  const u = manager(actor);
  const h = db.prepare('SELECT * FROM legal_hearings WHERE id = ? AND company_id = ?').get(Number(hearingId), cid);
  if (!h) throw fail('NAO_ENCONTRADO', 'Audiência não encontrada', 404);
  const st = b.status || h.status;
  if (!HEARING_STATUS[st]) throw fail('SITUACAO_INVALIDA', 'Situação inválida');
  const v = { status: st };
  if (b.result_note !== undefined) v.result_note = longTxt(b.result_note, 2000);
  if (b.date !== undefined) v.date = dateOr(b.date, 'Data', h.date);
  if (b.time !== undefined) v.time = cleanTime(b.time);
  if (b.place !== undefined) v.place = txt(b.place, 200);
  if (b.link !== undefined) v.link = cleanLink(b.link);
  if (st === 'redesignada' && (!v.date || v.date === h.date)) throw fail('SEM_DATA', 'Redesignada: informe a nova data');
  if (st === 'cancelada' && h.status !== 'cancelada' && !v.result_note) throw fail('SEM_MOTIVO', 'Diga o motivo do cancelamento');
  // redesignada continua sendo a próxima audiência (com a nova data): volta a "agendada" com o histórico no andamento
  if (st === 'redesignada') v.status = 'agendada';
  const keys = Object.keys(v);
  db.prepare(`UPDATE legal_hearings SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(v), now(), h.id);
  log(cid, h.case_id, u.id, st === 'redesignada' ? `📅 Audiência redesignada: ${brDate(h.date)} → ${brDate(v.date)}${v.time ? ` às ${v.time}` : ''}` : `📅 Audiência de ${brDate(h.date)}: ${HEARING_STATUS[st]}${v.result_note ? ` · ${v.result_note.slice(0, 300)}` : ''}`);
  audit(cid, who(u), 'juridico.audiencia_alterada', 'legal_case', h.case_id, { hearing_id: h.id, situacao: st });
  return hearingShape(db.prepare('SELECT * FROM legal_hearings WHERE id = ?').get(h.id));
}

// ---------- cálculo de prazos processuais (CPC arts. 219, 220, 224 e 229) ----------
/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher, calendário gregoriano). → AAAA-MM-DD */
export function easterSunday(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
/**
 * Feriados NACIONAIS e os dias sem expediente forense em todo o país usados na contagem. Fixos: Lei 662/1949
 * (01/01, 21/04, 01/05, 07/09, 15/11, 25/12), Lei 6.802/1980 (12/10), Lei 10.607/2002 (02/11), Lei 14.759/2023
 * (20/11, a partir de 2024). Móveis, pela Páscoa: Carnaval (segunda e terça), Sexta-feira Santa e Corpus Christi.
 * Feriados estaduais e municipais NÃO entram aqui: a empresa cadastra os do seu tribunal/comarca.
 */
export function nationalHolidays(year) {
  const out = new Map();
  const fixed = [['01-01', 'Confraternização Universal'], ['04-21', 'Tiradentes'], ['05-01', 'Dia do Trabalho'], ['09-07', 'Independência do Brasil'],
    ['10-12', 'Nossa Senhora Aparecida'], ['11-02', 'Finados'], ['11-15', 'Proclamação da República'], ['12-25', 'Natal']];
  if (year >= 2024) fixed.push(['11-20', 'Dia Nacional de Zumbi e da Consciência Negra']);
  for (const [md, name] of fixed) out.set(`${year}-${md}`, name);
  const e = easterSunday(year);
  for (const [n, name] of [[-48, 'Carnaval (segunda-feira)'], [-47, 'Carnaval (terça-feira)'], [-2, 'Sexta-feira Santa'], [60, 'Corpus Christi']]) out.set(addDays(e, n), name);
  return out;
}
/** Recesso forense: 20/12 a 20/01, inclusive (CPC art. 220: suspende o curso dos prazos). */
export const inRecess = (iso) => { const md = iso.slice(5); return md >= '12-20' || md <= '01-20'; };
const WEEKDAY = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const weekday = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
export const MAX_PRAZO_DIAS = 365;

/**
 * Conta N dias ÚTEIS a partir da intimação (CPC art. 224: exclui o dia do começo e inclui o do vencimento;
 * art. 219: só dias úteis). Pula sábados, domingos, feriados nacionais, o recesso de 20/12 a 20/01 e os dias
 * do mapa `local` (AAAA-MM-DD → descrição). double: prazo em dobro (arts. 180, 183, 186 e 229).
 * Devolve { start, days, base_days, doubled, first_day, due_date, skipped: [{date, reason}] }.
 */
export function countDeadline({ start, days, double = false, local = new Map() }) {
  const s = isoDate(start);
  if (!s) throw fail('DATA_INVALIDA', 'Informe a data da intimação');
  const base = Number(String(days ?? '').trim());
  if (!Number.isInteger(base) || base < 1 || base > MAX_PRAZO_DIAS) throw fail('DIAS_INVALIDOS', `Informe os dias úteis do prazo (1 a ${MAX_PRAZO_DIAS})`);
  const n = double ? base * 2 : base;
  const years = new Map();
  const holiday = (iso) => { const y = Number(iso.slice(0, 4)); if (!years.has(y)) years.set(y, nationalHolidays(y)); return years.get(y).get(iso); };
  const reason = (iso) => {
    const w = weekday(iso);
    if (w === 0 || w === 6) return WEEKDAY[w];
    if (inRecess(iso)) return 'recesso forense de 20/12 a 20/01 (CPC art. 220)';
    const h = holiday(iso); if (h) return `feriado nacional: ${h}`;
    const l = local.get(iso); if (l) return `local: ${l}`;
    return null;
  };
  const skipped = [];
  let d = s, counted = 0, first = null;
  for (let guard = 0; counted < n; guard++) {
    if (guard > 5000) throw fail('PRAZO_LONGO', 'Prazo longo demais para calcular');
    d = addDays(d, 1);
    const r = reason(d);
    if (r) { skipped.push({ date: d, reason: r }); continue; }
    counted++;
    if (!first) first = d;
  }
  return { start: s, days: n, base_days: base, doubled: !!double, first_day: first, due_date: d, skipped };
}

// 108_horas_uteis (src/horas-uteis.js): feriado cadastrado "só para o expediente" (expediente = 2) não conta nos prazos.
let expCol = false;
const notExpOnly = () => { if (!expCol) expCol = db.prepare('PRAGMA table_info(legal_holidays)').all().some((c) => c.name === 'expediente'); return expCol ? ' AND expediente != 2' : ''; };
const norm = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** Feriados/suspensões locais ativos que valem para o processo (comarca vazia = todos; senão igual à comarca ou ao tribunal). */
function localDays(cid, caseRowOrNull, from, to) {
  const keys = caseRowOrNull ? [norm(caseRowOrNull.district), norm(caseRowOrNull.court)].filter(Boolean) : [];
  const out = new Map();
  for (const h of db.prepare(`SELECT * FROM legal_holidays WHERE company_id = ? AND archived_at IS NULL AND date <= ? AND COALESCE(end_date, date) >= ?${notExpOnly()}`).all(cid, to, from)) {
    const scope = norm(h.comarca);
    if (scope && !keys.includes(scope)) continue;
    const label = `${h.description}${h.comarca ? ` (${h.comarca})` : ''}`;
    for (let d = h.date, i = 0; d <= (h.end_date || h.date) && i < 400; d = addDays(d, 1), i++) if (!out.has(d)) out.set(d, label);
  }
  return out;
}
/** Sugestão de vencimento para a tela do prazo (o resultado é só sugestão: a data continua editável). */
export function suggestDeadline(cid, { intimacao, dias, dobro, case_id } = {}) {
  const c = case_id ? caseRow(cid, case_id) : null;
  const s = isoDate(intimacao);
  if (!s) throw fail('DATA_INVALIDA', 'Informe a data da intimação');
  const local = localDays(cid, c, s, addDays(s, 3 * MAX_PRAZO_DIAS));
  const r = countDeadline({ start: s, days: dias, double: truthy(dobro), local });
  return { ...r, local_considered: [...new Set(r.skipped.filter((x) => x.reason.startsWith('local:')).map((x) => x.reason.slice(7)))],
    warning: 'Sugestão do sistema: confira no tribunal (feriados locais, suspensões, indisponibilidade do sistema e regras próprias do rito).' };
}
export function calcDeadline(cid, actor, q = {}) { viewer(actor); return suggestDeadline(cid, q); }

// ---------- feriados e suspensões locais (cadastro da empresa) ----------
export const HOLIDAY_KINDS = { feriado: 'Feriado local', suspensao: 'Suspensão de prazos / expediente' };
const holidayShape = (h) => ({ ...h, kind_label: HOLIDAY_KINDS[h.kind] || h.kind });
export function listHolidays(cid, actor, { arquivados = '', ano = '' } = {}) {
  viewer(actor);
  const where = [`company_id = ?${notExpOnly()}`]; const args = [cid];
  if (!truthy(arquivados)) where.push('archived_at IS NULL');
  if (/^\d{4}$/.test(String(ano))) { where.push("(substr(date, 1, 4) = ? OR substr(COALESCE(end_date, date), 1, 4) = ?)"); args.push(String(ano), String(ano)); }
  const rows = comTeto(`SELECT * FROM legal_holidays WHERE ${where.join(' AND ')} ORDER BY date, id`, args, 1000); // 222 (P-221a)
  return levarTeto(rows, rows.map(holidayShape));
}
/** Cadastra um feriado ou suspensão local (o tribunal/comarca informa; o sistema não inventa feriados locais). */
export function createHoliday(cid, actor, b = {}) {
  const u = manager(actor);
  const date = dateOr(b.date, 'Data'); if (!date) throw fail('SEM_DATA', 'Informe a data');
  const end = dateOr(b.end_date, 'Último dia');
  if (end && end < date) throw fail('DATA_INVALIDA', 'O último dia é antes do primeiro');
  if (end && addDays(date, 366) < end) throw fail('DATA_INVALIDA', 'Período longo demais (até um ano)');
  const kind = HOLIDAY_KINDS[b.kind] ? b.kind : 'feriado';
  const description = txt(b.description, 160);
  if (!description || description.length < 3) throw fail('SEM_DESCRICAO', 'Descreva o feriado ou a suspensão (ex.: "Aniversário de Cuiabá")');
  const id = Number(db.prepare('INSERT INTO legal_holidays (company_id, date, end_date, kind, description, comarca, source, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, date, end && end !== date ? end : null, kind, description, txt(b.comarca, 120), txt(b.source, 200), u.id, now()).lastInsertRowid);
  audit(cid, who(u), 'juridico.feriado', 'legal_holiday', id, { data: date, ate: end || null, tipo: kind, comarca: txt(b.comarca, 120) });
  return holidayShape(db.prepare('SELECT * FROM legal_holidays WHERE id = ?').get(id));
}
/** Arquiva (não apaga): deixa de valer para os próximos cálculos. */
export function archiveHoliday(cid, actor, id, b = {}) {
  const u = manager(actor);
  const h = db.prepare('SELECT * FROM legal_holidays WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!h) throw fail('NAO_ENCONTRADO', 'Feriado não encontrado', 404);
  if (h.archived_at) return holidayShape(h);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo (ex.: cadastrado com a data errada)');
  db.prepare('UPDATE legal_holidays SET archived_at = ?, archived_by = ?, archive_reason = ? WHERE id = ?').run(now(), u.id, reason, h.id);
  audit(cid, who(u), 'juridico.feriado_arquivado', 'legal_holiday', h.id, { motivo: reason });
  return holidayShape(db.prepare('SELECT * FROM legal_holidays WHERE id = ?').get(h.id));
}

// ---------- prazos ----------
function deadlineShape(d, day = today(), lim = addDays(day, ALERT_DAYS)) {
  const alert = d.status !== 'aberto' ? null : d.due_date < day ? 'vencido' : d.due_date <= lim ? 'vencendo' : null;
  return { ...d, status_label: DEADLINE_STATUS[d.status] || d.status, alert };
}
const deadlineRow = (cid, id) => {
  const d = db.prepare('SELECT * FROM legal_deadlines WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!d) throw fail('NAO_ENCONTRADO', 'Prazo não encontrado', 404);
  return d;
};
/**
 * Prazo com vencimento e responsável. b.criar_tarefa: cria uma Tarefa (src/tarefas.js) para o responsável, com o
 * mesmo vencimento. A tarefa leva só o título do prazo e o código interno do processo (sem nomes das partes).
 */
export function addDeadline(cid, actor, caseId, b = {}) {
  const u = manager(actor);
  const c = caseRow(cid, caseId);
  const title = txt(b.title, 200);
  if (!title || title.length < 3) throw fail('SEM_TITULO', 'Descreva o prazo (ex.: "Contestação", "Recurso inominado")');
  // base da conta (opcional): intimação + dias úteis (+ em dobro) → data sugerida; o vencimento informado prevalece
  let calc = null;
  if (b.intimation_date || b.business_days) {
    calc = suggestDeadline(cid, { intimacao: b.intimation_date, dias: b.business_days, dobro: b.doubled, case_id: c.id });
  }
  const due = dateOr(b.due_date, 'Vencimento') || calc?.due_date; if (!due) throw fail('SEM_DATA', 'Informe o vencimento do prazo');
  let resp = null;
  if (b.responsible_id) {
    const r = db.prepare('SELECT id FROM users WHERE id = ? AND company_id = ? AND active = 1').get(Number(b.responsible_id), cid);
    if (!r) throw fail('RESPONSAVEL_INVALIDO', 'Responsável não encontrado');
    resp = r.id;
  }
  const t = now();
  const id = Number(db.prepare('INSERT INTO legal_deadlines (company_id, case_id, title, due_date, responsible_id, note, intimation_date, business_days, doubled, suggested_due, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, c.id, title, due, resp, longTxt(b.note, 1000), calc?.start ?? null, calc?.base_days ?? null, calc?.doubled ? 1 : 0, calc?.due_date ?? null, u.id, t, t).lastInsertRowid);
  let taskId = null;
  if (truthy(b.criar_tarefa)) {
    const task = createTask(cid, actor, {
      title: `⚖️ Prazo jurídico: ${title}`.slice(0, 200), due_date: due, assignee_id: resp || u.id, priority: 'alta',
      description: `Prazo do processo ${code(c.number)} (botão ⚖️ Jurídico). Ao cumprir, marque o prazo como cumprido no Jurídico.`,
      link_type: 'outro', link_ref: `Jurídico ${code(c.number)}`,
    });
    taskId = task.id;
    db.prepare('UPDATE legal_deadlines SET task_id = ? WHERE id = ?').run(taskId, id);
  }
  const calcTxt = calc ? ` · ${calc.base_days} dias úteis${calc.doubled ? ' em dobro' : ''} da intimação de ${brDate(calc.start)} (sugestão ${brDate(calc.due_date)}${calc.due_date !== due ? ', data alterada por quem lançou' : ''})` : '';
  log(cid, c.id, u.id, `⏳ Prazo: ${title} · vence ${brDate(due)}${calcTxt}${taskId ? ' · tarefa criada' : ''}`);
  audit(cid, who(u), 'juridico.prazo', 'legal_case', c.id, { deadline_id: id, vencimento: due, tarefa: taskId, sugestao: calc?.due_date ?? null });
  return deadlineShape(db.prepare('SELECT * FROM legal_deadlines WHERE id = ?').get(id));
}
function closeTask(cid, actor, taskId, status) {
  if (!taskId) return;
  try { updateTask(cid, actor, taskId, { status }); } catch { /* a tarefa pode ter sido mexida por outra pessoa; o prazo vale */ }
}
export function completeDeadline(cid, actor, id, b = {}) {
  const u = manager(actor);
  const d = deadlineRow(cid, id);
  if (d.status !== 'aberto') throw fail('PRAZO_FECHADO', 'Este prazo não está em aberto', 409);
  db.prepare("UPDATE legal_deadlines SET status = 'cumprido', done_at = ?, done_by = ?, note = COALESCE(?, note), updated_at = ? WHERE id = ?").run(now(), u.id, longTxt(b.note, 1000), now(), d.id);
  closeTask(cid, actor, d.task_id, 'concluida');
  log(cid, d.case_id, u.id, `✅ Prazo cumprido: ${d.title}`);
  audit(cid, who(u), 'juridico.prazo_cumprido', 'legal_case', d.case_id, { deadline_id: d.id });
  return deadlineShape(deadlineRow(cid, d.id));
}
export function reopenDeadline(cid, actor, id, b = {}) {
  const u = manager(actor);
  const d = deadlineRow(cid, id);
  if (d.status === 'aberto') return deadlineShape(d);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo de reabrir o prazo');
  db.prepare("UPDATE legal_deadlines SET status = 'aberto', done_at = NULL, done_by = NULL, canceled_at = NULL, canceled_by = NULL, cancel_reason = NULL, updated_at = ? WHERE id = ?").run(now(), d.id);
  closeTask(cid, actor, d.task_id, 'aberta');
  log(cid, d.case_id, u.id, `↩️ Prazo reaberto: ${d.title} · ${reason}`);
  audit(cid, who(u), 'juridico.prazo_reaberto', 'legal_case', d.case_id, { deadline_id: d.id });
  return deadlineShape(deadlineRow(cid, d.id));
}
export function cancelDeadline(cid, actor, id, b = {}) {
  const u = manager(actor);
  const d = deadlineRow(cid, id);
  if (d.status !== 'aberto') throw fail('PRAZO_FECHADO', 'Este prazo não está em aberto', 409);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo');
  db.prepare("UPDATE legal_deadlines SET status = 'cancelado', canceled_at = ?, canceled_by = ?, cancel_reason = ?, updated_at = ? WHERE id = ?").run(now(), u.id, reason, now(), d.id);
  closeTask(cid, actor, d.task_id, 'cancelada');
  log(cid, d.case_id, u.id, `🚫 Prazo cancelado: ${d.title} · ${reason}`);
  audit(cid, who(u), 'juridico.prazo_cancelado', 'legal_case', d.case_id, { deadline_id: d.id });
  return deadlineShape(deadlineRow(cid, d.id));
}

/** Prazos em aberto vencidos ou vencendo em até `days` dias, e audiências agendadas nesse período (uso interno). */
export function alerts(cid, days = ALERT_DAYS) {
  const day = today(); const lim = addDays(day, Math.max(0, Math.min(365, Number(days) || 0)));
  const deadlines = db.prepare(`SELECT d.*, c.number AS case_number, c.subject, c.cnj_number, c.other_number, u.name AS responsible_name FROM legal_deadlines d
    JOIN legal_cases c ON c.id = d.case_id AND c.company_id = d.company_id LEFT JOIN users u ON u.id = d.responsible_id
    WHERE d.company_id = ? AND d.status = 'aberto' AND d.due_date <= ? ORDER BY d.due_date, d.id`).all(cid, lim)
    .map((d) => ({ ...deadlineShape(d, day, lim), alert: d.due_date < day ? 'vencido' : 'vencendo', case_code: code(d.case_number), case_display: d.cnj_number ? formatCnj(d.cnj_number) : d.other_number }));
  const hearings = db.prepare(`SELECT h.*, c.number AS case_number, c.subject, c.cnj_number, c.other_number FROM legal_hearings h
    JOIN legal_cases c ON c.id = h.case_id AND c.company_id = h.company_id
    WHERE h.company_id = ? AND h.status = 'agendada' AND h.date <= ? ORDER BY h.date, h.time`).all(cid, lim)
    .map((h) => ({ ...hearingShape(h), past: h.date < day, case_code: code(h.case_number), case_display: h.cnj_number ? formatCnj(h.cnj_number) : h.other_number }));
  return { deadlines, hearings };
}
/** Agenda: todos os prazos em aberto e audiências agendadas (para a aba "Prazos e audiências"). */
export function agenda(cid, actor, { dias = '' } = {}) {
  viewer(actor);
  const d = Number(dias) || 3650;
  return { ...alerts(cid, d), alert_days: ALERT_DAYS, today: today() };
}

// ---------- custos e honorários ----------
function costShape(x) { return { ...x, kind_label: COST_KINDS[x.kind] || x.kind, direction_label: DIRECTIONS[x.direction] || x.direction }; }
/**
 * Lança custo/honorário/acordo/condenação. Acordo e condenação exigem b.confirmo (decisão humana expressa).
 * b.lancar_financeiro: cria UMA conta em aberto no Financeiro (fornecedor = a pagar; cliente = a receber),
 * escondida do site (visible 0), source='juridico'; exige financeiro.editar e CPF/CNPJ de quem paga/recebe.
 * Nunca dá baixa: quem paga/recebe dá a baixa no Financeiro.
 */
export function addCost(cid, actor, caseId, b = {}) {
  const u = manager(actor);
  const c = caseRow(cid, caseId);
  if (!COST_KINDS[b.kind]) throw fail('TIPO_INVALIDO', 'Escolha o tipo do custo');
  if (!DIRECTIONS[b.direction]) throw fail('DIRECAO_INVALIDA', 'Diga se é a pagar ou a receber');
  const amount = parseCents(b.amount, 'Valor');
  if (!amount) throw fail('VALOR_INVALIDO', 'Informe o valor');
  const date = dateOr(b.date, 'Data', today());
  const decision = DECISION_KINDS.includes(b.kind);
  if (decision && !truthy(b.confirmo)) throw fail('CONFIRMAR_DECISAO', `${COST_KINDS[b.kind]}: confirme que a decisão foi tomada por uma pessoa autorizada (o sistema só registra)`);
  const fin = truthy(b.lancar_financeiro);
  let doc = null;
  if (fin) {
    requirePerm(actor, 'financeiro.editar', 'Sem permissão para lançar no Financeiro (precisa de financeiro.editar). Registre o custo sem o lançamento e peça ao financeiro.');
    doc = docOf(b.doc);
    if (!doc) throw fail('DOC_INVALIDO', `Para lançar no Financeiro, informe o CPF/CNPJ de quem ${b.direction === 'pagar' ? 'recebe o pagamento' : 'vai pagar'}`);
  }
  const due = fin ? dateOr(b.due_date, 'Vencimento') : null;
  const description = txt(b.description, 200);
  const id = db.transaction(() => {
    const cost = Number(db.prepare('INSERT INTO legal_costs (company_id, case_id, kind, direction, amount_cents, date, description, confirmed_by, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, c.id, b.kind, b.direction, amount, date, description, decision ? u.id : null, u.id, now()).lastInsertRowid);
    if (fin) {
      const e = createEntry(cid, actor, {
        audience: b.direction === 'pagar' ? 'fornecedor' : 'cliente', doc, name: txt(b.name, 160) || '',
        description: `Jurídico ${code(c.number)}: ${COST_KINDS[b.kind]}${description ? ` · ${description}` : ''}`.slice(0, 200), ref: code(c.number),
        amount: (amount / 100).toFixed(2), due_date: due || '', visible: 0, source: 'juridico', source_ref: `jc:${cost}`,
        notes: `Gerada no ⚖️ Jurídico (${code(c.number)}). Fica em aberto: dar baixa só depois de ${b.direction === 'pagar' ? 'pagar' : 'receber'}.`,
      });
      db.prepare('UPDATE legal_costs SET fin_entry_id = ? WHERE id = ?').run(e.id, cost);
    }
    return cost;
  })();
  log(cid, c.id, u.id, `💲 ${COST_KINDS[b.kind]} (${b.direction === 'pagar' ? 'a pagar' : 'a receber'}): ${brl(amount)}${fin ? ' · lançado no Financeiro (em aberto)' : ''}`);
  audit(cid, who(u), 'juridico.custo', 'legal_case', c.id, { cost_id: id, tipo: b.kind, direcao: b.direction, valor_cents: amount, financeiro: fin });
  return costShape(db.prepare('SELECT * FROM legal_costs WHERE id = ?').get(id));
}
/** Cancelar lançamento de custo (fica guardado). O lançamento do Financeiro, se houver, é tratado no Financeiro. */
export function cancelCost(cid, actor, costId, b = {}) {
  const u = manager(actor);
  const x = db.prepare('SELECT * FROM legal_costs WHERE id = ? AND company_id = ?').get(Number(costId), cid);
  if (!x) throw fail('NAO_ENCONTRADO', 'Custo não encontrado', 404);
  if (x.status === 'cancelado') return costShape(x);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo');
  db.prepare("UPDATE legal_costs SET status = 'cancelado', cancel_reason = ?, canceled_by = ?, canceled_at = ? WHERE id = ?").run(reason, u.id, now(), x.id);
  log(cid, x.case_id, u.id, `🚫 Custo cancelado: ${COST_KINDS[x.kind]} ${brl(x.amount_cents)} · ${reason}${x.fin_entry_id ? ' · confira o lançamento no Financeiro' : ''}`);
  audit(cid, who(u), 'juridico.custo_cancelado', 'legal_case', x.case_id, { cost_id: x.id });
  return costShape(db.prepare('SELECT * FROM legal_costs WHERE id = ?').get(x.id));
}
/** Todos os custos (aba Custos), com totais. */
export function listCosts(cid, actor, { status = 'registrado' } = {}) {
  viewer(actor);
  const sql220 = `SELECT x.*, c.number AS case_number, c.subject, f.status AS fin_status FROM legal_costs x JOIN legal_cases c ON c.id = x.case_id AND c.company_id = x.company_id
    LEFT JOIN fin_entries f ON f.id = x.fin_entry_id AND f.company_id = x.company_id
    WHERE x.company_id = ? AND (? = '' OR x.status = ?) ORDER BY x.date DESC, x.id DESC`;
  const args220 = [cid, status === 'todos' ? '' : status, status];
  const brutas = comTeto(sql220, args220, 2000); // 219 (P-215a)
  const rows = brutas.map((x) => ({ ...costShape(x), case_code: code(x.case_number) }));
  const reg = rows.filter((x) => x.status === 'registrado');
  let totals = { pagar_cents: reg.filter((x) => x.direction === 'pagar').reduce((s, x) => s + x.amount_cents, 0), receber_cents: reg.filter((x) => x.direction === 'receber').reduce((s, x) => s + x.amount_cents, 0) };
  // 220 (P-219c): lista cortada — os totais do alto somavam só as 2.000 linhas da tela; agora vêm do banco, pela mesma consulta
  if (tetoDe(brutas).cortada) {
    const s = db.prepare(`SELECT COALESCE(SUM(CASE WHEN direction = 'pagar' THEN amount_cents ELSE 0 END), 0) AS pagar, COALESCE(SUM(CASE WHEN direction = 'receber' THEN amount_cents ELSE 0 END), 0) AS receber
      FROM (${sql220}) WHERE status = 'registrado'`).get(...args220);
    totals = { pagar_cents: s.pagar, receber_cents: s.receber };
  }
  return {
    list: rows, ...tetoDe(brutas),
    totals,
  };
}

// ---------- documentos (anexos cifrados) ----------
function fileShape(f) { const o = { ...f, kind_label: FILE_KINDS[f.kind] || f.kind }; delete o.file; return o; }
export function addFile(cid, actor, caseId, b = {}, file = null) {
  const u = manager(actor);
  const c = caseRow(cid, caseId);
  if (!FILE_KINDS[b.kind]) throw fail('TIPO_INVALIDO', 'Escolha o tipo do documento');
  if (!file?.buffer?.length) throw fail('SEM_ARQUIVO', 'Escolha o arquivo');
  if (file.buffer.length > MAX_FILE) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 15 MB');
  const mime = sniffMime(file.buffer);
  if (!FILE_MIMES.includes(mime)) throw fail('ARQUIVO_INVALIDO', 'Envie PDF ou imagem (JPG, PNG ou WEBP)');
  fs.mkdirSync(DIR, { recursive: true });
  const name = `jur-${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `juridico:${name}`));
  const id = Number(db.prepare('INSERT INTO legal_files (company_id, case_id, kind, title, file, file_name, mime, size, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, c.id, b.kind, txt(b.title, 160), name, txt(file.originalname, 120) || (mime === 'application/pdf' ? 'documento.pdf' : 'imagem'), mime, file.buffer.length, u.id, now()).lastInsertRowid);
  log(cid, c.id, u.id, `📎 Documento: ${FILE_KINDS[b.kind]}${txt(b.title, 160) ? ` · ${txt(b.title, 160)}` : ''}`);
  audit(cid, who(u), 'juridico.documento_incluido', 'legal_file', id, { tipo: b.kind });
  return fileShape(db.prepare('SELECT * FROM legal_files WHERE id = ?').get(id));
}
/** Arquivar (não apaga: linha e arquivo continuam guardados). */
export function archiveFile(cid, actor, fileId, b = {}) {
  const u = manager(actor);
  const f = db.prepare('SELECT * FROM legal_files WHERE id = ? AND company_id = ?').get(Number(fileId), cid);
  if (!f) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  if (!f.archived_at) {
    db.prepare('UPDATE legal_files SET archived_at = ?, archived_by = ? WHERE id = ?').run(now(), u.id, f.id);
    log(cid, f.case_id, u.id, `🗄️ Documento arquivado: ${FILE_KINDS[f.kind]}${txt(b.reason, 200) ? ` · ${txt(b.reason, 200)}` : ''}`);
    audit(cid, who(u), 'juridico.documento_arquivado', 'legal_file', f.id, null);
  }
  return fileShape(db.prepare('SELECT * FROM legal_files WHERE id = ?').get(f.id));
}
export function readFile(cid, actor, fileId) {
  const u = viewer(actor);
  const f = db.prepare('SELECT * FROM legal_files WHERE id = ? AND company_id = ?').get(Number(fileId), cid);
  if (!f) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  const full = path.join(DIR, path.basename(f.file));
  if (!fs.existsSync(full)) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado', 404);
  const buffer = decrypt(fs.readFileSync(full), `juridico:${f.file}`);
  audit(cid, who(u), 'juridico.documento_baixado', 'legal_file', f.id, null);
  return { buffer, name: f.file_name, mime: f.mime };
}

// ========================================================================== MODELOS
export function checkTemplate(body) {
  const errors = [];
  const b = String(body || '');
  if (b.trim().length < 20) errors.push('O modelo está curto demais');
  if (b.length > 60000) errors.push('O modelo está grande demais (máx. 60 mil caracteres)');
  const unknown = [...new Set([...b.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map((m) => m[1]).filter((k) => !TEMPLATE_FIELDS[k]))];
  if (unknown.length) errors.push(`Campos desconhecidos: ${unknown.map((k) => `{{${k}}}`).join(', ')}`);
  return errors;
}
function tplRow(cid, id) {
  const t = db.prepare('SELECT * FROM legal_templates WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!t) throw fail('NAO_ENCONTRADO', 'Modelo não encontrado', 404);
  return t;
}
export function listTemplates(cid, actor, { arquivados = '' } = {}) {
  viewer(actor);
  return db.prepare(`SELECT t.*, u.name AS user_name FROM legal_templates t LEFT JOIN users u ON u.id = t.created_by WHERE t.company_id = ?${truthy(arquivados) ? '' : ' AND t.archived_at IS NULL'} ORDER BY t.archived_at IS NOT NULL, t.name`).all(cid);
}
export function saveTemplate(cid, actor, id, b = {}) {
  const u = manager(actor);
  const name = txt(b.name, 120);
  if (!name || name.length < 3) throw fail('SEM_NOME', 'Dê um nome ao modelo');
  const errors = checkTemplate(b.body);
  if (errors.length) throw fail('MODELO_INVALIDO', errors.join('. '));
  const t = now();
  if (id) {
    const cur = tplRow(cid, id);
    if (cur.archived_at) throw fail('ARQUIVADO', 'Modelo arquivado', 409);
    db.prepare('UPDATE legal_templates SET name = ?, category = ?, body = ?, updated_at = ? WHERE id = ?').run(name, txt(b.category, 60), String(b.body), t, cur.id);
    audit(cid, who(u), 'juridico.modelo_alterado', 'legal_template', cur.id, null);
    return tplRow(cid, cur.id);
  }
  const nid = Number(db.prepare('INSERT INTO legal_templates (company_id, name, category, body, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(cid, name, txt(b.category, 60), String(b.body), u.id, t, t).lastInsertRowid);
  audit(cid, who(u), 'juridico.modelo_criado', 'legal_template', nid, null);
  return tplRow(cid, nid);
}
export function archiveTemplate(cid, actor, id) {
  const u = manager(actor);
  const cur = tplRow(cid, id);
  if (!cur.archived_at) {
    db.prepare('UPDATE legal_templates SET archived_at = ?, archived_by = ? WHERE id = ?').run(now(), u.id, cur.id);
    audit(cid, who(u), 'juridico.modelo_arquivado', 'legal_template', cur.id, null);
  }
  return tplRow(cid, cur.id);
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** Valores dos campos a partir dos dados atuais do processo (lidos na hora de gerar). */
export function fieldValues(cid, caseId) {
  const c = db.prepare(`${CASE_SELECT} WHERE c.id = ? AND c.company_id = ?`).get(Number(caseId), cid);
  if (!c) throw fail('NAO_ENCONTRADO', 'Processo não encontrado', 404);
  const parties = db.prepare('SELECT * FROM legal_parties WHERE case_id = ? AND removed_at IS NULL ORDER BY id').all(c.id);
  const custParty = parties.find((p) => p.customer_id);
  const cu = custParty ? db.prepare('SELECT * FROM customers WHERE id = ? AND company_id = ?').get(custParty.customer_id, cid) : null;
  const opposite = c.side === 'autor' ? 'reu' : c.side === 'reu' ? 'autor' : null;
  const contra = parties.find((p) => p.role === opposite) || null;
  const empParty = parties.find((p) => p.employee_id);
  const emp = empParty ? db.prepare('SELECT name, role_title FROM hr_employees WHERE id = ? AND company_id = ?').get(empParty.employee_id, cid) : null;
  const ent = (c.entity_id && db.prepare('SELECT * FROM legal_entities WHERE id = ? AND company_id = ?').get(c.entity_id, cid))
    || db.prepare('SELECT * FROM legal_entities WHERE company_id = ? AND is_default = 1').get(cid) || {};
  const fine = c.fine_id ? db.prepare('SELECT * FROM fleet_fines WHERE id = ? AND company_id = ?').get(c.fine_id, cid) : null;
  const fineCar = fine ? db.prepare('SELECT brand, model, year, renavam, chassis FROM fleet_vehicles WHERE company_id = ? AND (id = ? OR plate = ?) ORDER BY id = ? DESC LIMIT 1').get(cid, fine.vehicle_id || 0, fine.plate, fine.vehicle_id || 0) : null;
  const day = today();
  const h = db.prepare("SELECT * FROM legal_hearings WHERE case_id = ? AND status = 'agendada' AND date >= ? ORDER BY date, time LIMIT 1").get(c.id, day);
  const d = db.prepare("SELECT * FROM legal_deadlines WHERE case_id = ? AND status = 'aberto' ORDER BY due_date LIMIT 1").get(c.id);
  const [y, m, dd] = day.split('-').map(Number);
  const s = shape(c);
  return {
    'processo.codigo': s.code, 'processo.numero': s.display_number || '', 'processo.numero_cnj': s.cnj_formatted || '', 'processo.outro_numero': c.other_number || '',
    'processo.tipo': s.kind_label, 'processo.polo': SIDES[c.side]?.split(' (')[0] || '', 'processo.objeto': c.subject, 'processo.tribunal': c.court || '',
    'processo.vara': c.court_division || '', 'processo.comarca': c.district || '', 'processo.valor_causa': c.claim_cents != null ? brl(c.claim_cents) : '',
    'processo.distribuicao': brDate(c.filed_date), 'processo.situacao': s.status_label,
    'cliente.nome': cu?.name || custParty?.name || '', 'cliente.documento': cu?.doc ? fmtDoc(cu.doc) : custParty?.doc ? fmtDoc(custParty.doc) : '',
    'cliente.tipo_documento': digits(cu?.doc || custParty?.doc || '').length === 14 ? 'CNPJ' : 'CPF',
    'cliente.endereco': customerAddr(cu), 'cliente.email': cu?.email || '', 'cliente.telefone': cu?.phone ? fmtPhone(cu.phone) : '',
    'parte_contraria.nome': contra?.name || '', 'parte_contraria.documento': contra?.doc ? fmtDoc(contra.doc) : '',
    partes: parties.map((p) => `${p.name} (${ROLES[p.role]?.split(' /')[0] || p.role})`).join('; '),
    'colaborador.nome': emp?.name || empParty?.name || '', 'colaborador.cargo': emp?.role_title || '',
    'empresa.razao': ent.razao || '', 'empresa.fantasia': ent.fantasia || '', 'empresa.cnpj': ent.cnpj ? fmtDoc(ent.cnpj) : '', 'empresa.endereco': [ent.endereco, ent.cep && `CEP ${ent.cep}`].filter(Boolean).join(' — '),
    'empresa.cidade': [ent.cidade, ent.uf].filter(Boolean).join('/'),
    'advogado.nome': c.lawyer_kind === 'externo' ? c.lawyer_name || '' : c.lawyer_user_name || '', 'advogado.oab': c.lawyer_oab || '', 'advogado.escritorio': c.lawyer_office || '',
    'contrato.numero': c.contract_number || '', 'multa.ait': fine?.ait || '', 'multa.placa': fine?.plate || '', 'multa.orgao': fine?.organ || '', 'multa.data': brDate(fine?.infraction_date),
    'multa.hora': fine?.infraction_time || '', 'multa.local': fine?.place || '', 'multa.descricao': fine?.description || '', 'multa.codigo': fine?.code || '',
    'multa.valor': fine?.amount_cents != null ? brl(fine.amount_cents) : '', 'multa.pontos': fine?.points != null ? String(fine.points) : '', 'multa.notificacao': brDate(fine?.notified_at),
    'multa.condutor': fine?.driver_name || '', 'multa.veiculo': fineCar ? [fineCar.brand, fineCar.model, fineCar.year].filter(Boolean).join(' ') : '',
    'multa.renavam': fineCar?.renavam || '', 'multa.chassi': fineCar?.chassis || '',
    'sinistro.numero': s.claim_code || '', 'sinistro.placa': c.claim_plate || '',
    'audiencia.proxima': h ? `${HEARING_KINDS[h.kind]} em ${brDate(h.date)}${h.time ? ` às ${h.time}` : ''}${h.place ? ` — ${h.place}` : ''}` : '',
    'prazo.proximo': d ? `${d.title} — vence em ${brDate(d.due_date)}` : '',
    'data.hoje': brDate(day), 'data.extenso': `${dd} de ${MONTHS[m - 1]} de ${y}`,
  };
}
/** Pré-visualização sem gravar. */
export function previewDocument(cid, actor, caseId, b = {}) {
  viewer(actor);
  const body = b.template_id ? tplRow(cid, b.template_id).body : String(b.body || '');
  const errors = checkTemplate(body);
  if (errors.length) throw fail('MODELO_INVALIDO', errors.join('. '));
  return { html: renderMarkup(body, fieldValues(cid, caseId)) };
}
/** Gera o documento a partir do modelo e dos dados do processo; fica congelado (HTML + SHA-256). Não envia nada. */
export function generateDocument(cid, actor, caseId, b = {}) {
  const u = manager(actor);
  const c = caseRow(cid, caseId);
  const t = tplRow(cid, b.template_id);
  if (t.archived_at) throw fail('ARQUIVADO', 'Modelo arquivado', 409);
  const html = renderMarkup(t.body, fieldValues(cid, c.id));
  const id = Number(db.prepare('INSERT INTO legal_generated (company_id, case_id, template_id, template_name, html, sha256, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, c.id, t.id, t.name, html, sha(html), u.id, now()).lastInsertRowid);
  log(cid, c.id, u.id, `📝 Documento gerado do modelo "${t.name}"`);
  audit(cid, who(u), 'juridico.documento_gerado', 'legal_case', c.id, { generated_id: id, template_id: t.id });
  return { id, sha256: sha(html), html };
}
export function archiveGenerated(cid, actor, id) {
  const u = manager(actor);
  const g = db.prepare('SELECT * FROM legal_generated WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!g) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  if (!g.archived_at) {
    db.prepare('UPDATE legal_generated SET archived_at = ?, archived_by = ? WHERE id = ?').run(now(), u.id, g.id);
    audit(cid, who(u), 'juridico.gerado_arquivado', 'legal_case', g.case_id, { generated_id: g.id });
  }
  return { ok: true };
}
const PAGE_CSS = `body{font-family:Georgia,'Times New Roman',serif;color:#111;background:#f3f3f3;margin:0}
.jd-bar{position:sticky;top:0;background:#1f2937;color:#fff;padding:10px 16px;display:flex;gap:14px;align-items:center;font-family:system-ui,sans-serif;flex-wrap:wrap}
.jd-bar button{font-size:15px;padding:6px 14px;cursor:pointer}.jd-warn{color:#fecaca;font-weight:bold}
.jd-page{max-width:800px;margin:20px auto;background:#fff;padding:48px 56px;box-shadow:0 1px 4px rgba(0,0,0,.15);line-height:1.55;font-size:15px}
.jd-page h1{font-size:20px;text-align:center}.jd-page h2{font-size:16px;margin-top:22px}
.jd-foot{margin-top:40px;font:11px system-ui,sans-serif;color:#666;word-break:break-all}
@media print{body{background:#fff}.jd-bar{display:none}.jd-page{box-shadow:none;margin:0;padding:0;max-width:none}}`;
/** Página para imprimir / salvar em PDF. */
export function generatedPage(cid, actor, id) {
  const u = viewer(actor);
  const g = db.prepare('SELECT g.*, c.number AS case_number FROM legal_generated g JOIN legal_cases c ON c.id = g.case_id WHERE g.id = ? AND g.company_id = ?').get(Number(id), cid);
  if (!g) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  audit(cid, who(u), 'juridico.gerado_visualizado', 'legal_case', g.case_id, { generated_id: g.id });
  const intact = sha(g.html) === g.sha256;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(g.template_name || 'Documento')} · ${code(g.case_number)}</title><style>${PAGE_CSS}</style></head><body>
<div class="jd-bar">${botaoImprimir()}<span>${esc(g.template_name || '')} · ${code(g.case_number)}</span>${g.archived_at ? '<span class="jd-warn">ARQUIVADO</span>' : ''}<span>Revise antes de usar. Nada é enviado pelo sistema.</span></div>
<main class="jd-page">${g.html}
<p class="jd-foot">${code(g.case_number)} · gerado em ${new Date(g.created_at * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' })} · SHA-256: ${esc(g.sha256)}${intact ? '' : ' · ATENÇÃO: o texto não confere com o código'}</p>
</main></body></html>`;
}

// ========================================================================== RESUMO, META, BUSCAS E ROTAS
/** Contadores (sem checar permissão: uso interno do Painel). */
export function companySummary(cid) {
  const a = alerts(cid);
  const day = today();
  return {
    processos_ativos: db.prepare("SELECT COUNT(*) FROM legal_cases WHERE company_id = ? AND status = 'ativo'").pluck().get(cid),
    processos_suspensos: db.prepare("SELECT COUNT(*) FROM legal_cases WHERE company_id = ? AND status = 'suspenso'").pluck().get(cid),
    prazos_vencidos: a.deadlines.filter((d) => d.alert === 'vencido').length,
    prazos_7_dias: a.deadlines.filter((d) => d.alert === 'vencendo').length,
    audiencias_7_dias: a.hearings.filter((h) => !h.past).length,
    audiencias_sem_resultado: a.hearings.filter((h) => h.past).length,
    risco_provavel_cents: db.prepare("SELECT COALESCE(SUM(COALESCE(risk_cents, claim_cents, 0)), 0) FROM legal_cases WHERE company_id = ? AND status IN ('ativo','suspenso') AND risk = 'provavel'").pluck().get(cid),
    hoje: day,
  };
}
export const hasData = (cid) => !!db.prepare('SELECT 1 FROM legal_cases WHERE company_id = ? LIMIT 1').get(cid);
export function summary(cid, actor) { viewer(actor); return companySummary(cid); }

export function meta(cid, actor) {
  viewer(actor);
  const full = can(actor, 'juridico.gerenciar');
  return {
    kinds: KINDS, sides: SIDES, status: STATUS, outcomes: OUTCOMES, risks: RISKS, roles: ROLES, hearing_kinds: HEARING_KINDS, hearing_status: HEARING_STATUS,
    deadline_status: DEADLINE_STATUS, cost_kinds: COST_KINDS, decision_kinds: DECISION_KINDS, directions: DIRECTIONS, file_kinds: FILE_KINDS, template_fields: TEMPLATE_FIELDS,
    alert_days: ALERT_DAYS, today: today(), can_manage: full, can_fin: can(actor, 'financeiro.editar'), holiday_kinds: HOLIDAY_KINDS, max_prazo_dias: MAX_PRAZO_DIAS,
    entities: db.prepare('SELECT id, razao, fantasia FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(cid),
    users: db.prepare('SELECT id, name, username FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(cid),
  };
}

/** Busca para ligar: clientes do CRM, colaboradores, contratos, multas e sinistros (só da empresa; só quem gerencia). */
export function lookup(cid, actor, { tipo = '', q = '' } = {}) {
  manager(actor);
  const s = txt(q, 60) || '';
  const like = `%${s}%`; const d = digits(s);
  const sa = contemSemAcento(['name'], s); // 222 (P-220a): o nome é procurado sem acento e sem diferença de maiúsculas ("joao" acha "João")
  if (tipo === 'cliente') return db.prepare(`SELECT id, name AS label, doc FROM customers WHERE company_id = ? AND anonymized_at IS NULL AND (name LIKE ? OR ${sa.sql}${d.length >= 3 ? ' OR doc LIKE ?' : ''})${sqlCarteira(carteiraDe(cid, actor))} ORDER BY name LIMIT 20`).all(cid, like, ...sa.args, ...(d.length >= 3 ? [`%${d}%`] : [])).map((r) => ({ ...r, label: `${r.label}${r.doc ? ` · ${fmtDoc(r.doc)}` : ''}` }));
  if (tipo === 'colaborador') return db.prepare(`SELECT id, name AS label FROM hr_employees WHERE company_id = ? AND (name LIKE ? OR ${sa.sql}) ORDER BY status, name LIMIT 20`).all(cid, like, ...sa.args);
  if (tipo === 'contrato') return db.prepare('SELECT id, number AS label FROM contracts WHERE company_id = ? AND number LIKE ? ORDER BY id DESC LIMIT 20').all(cid, like);
  if (tipo === 'multa') return db.prepare("SELECT id, COALESCE(ait, '(sem AIT)') || ' · ' || plate || ' · ' || infraction_date AS label FROM fleet_fines WHERE company_id = ? AND (ait LIKE ? OR plate LIKE ?) ORDER BY infraction_date DESC LIMIT 20").all(cid, like, `%${s.toUpperCase().replace(/[^A-Z0-9]/g, '')}%`);
  if (tipo === 'sinistro') return db.prepare("SELECT id, 'SIN-' || substr('00000' || number, -5) || ' · ' || plate || ' · ' || occurred_date AS label FROM fleet_claims WHERE company_id = ? AND (plate LIKE ? OR CAST(number AS TEXT) LIKE ?) ORDER BY id DESC LIMIT 20").all(cid, `%${s.toUpperCase().replace(/[^A-Z0-9]/g, '')}%`, `%${d || s}%`);
  throw fail('TIPO_INVALIDO', 'Tipo de busca inválido');
}

export function juridicoRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Jurídico:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 1 } });
  const send = (fn) => (req, res) => {
    try {
      const f = fn(req);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.view === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name || 'arquivo')}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff' });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 404).json({ error: err.message, code: err.code || null }); }
  };
  const html = (fn) => (req, res) => {
    try { res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }); res.type('html').send(fn(req)); } catch (err) { res.status(err.status || 404).type('text').send(err.message); }
  };
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  r.get('/cnj', auth, wrap((req) => { viewer(actor(req)); return validateCnj(req.query.numero); }));
  r.get('/buscar', auth, wrap((req) => ({ list: lookup(cid(req), actor(req), qs(req)) })));
  r.get('/processos', auth, wrap((req) => comLista(listCases(cid(req), actor(req), qs(req))))); // 219: { list, total, limite, cortada }
  r.post('/processos', auth, wrap((req) => createCase(cid(req), actor(req), b(req))));
  r.get('/processos/:id', auth, wrap((req) => caseDetail(cid(req), actor(req), req.params.id)));
  r.put('/processos/:id', auth, wrap((req) => updateCase(cid(req), actor(req), req.params.id, b(req))));
  r.post('/processos/:id/situacao', auth, wrap((req) => setStatus(cid(req), actor(req), req.params.id, b(req))));
  r.post('/processos/:id/partes', auth, wrap((req) => addParty(cid(req), actor(req), req.params.id, b(req))));
  r.post('/processos/:id/andamentos', auth, wrap((req) => addEvent(cid(req), actor(req), req.params.id, b(req))));
  r.post('/processos/:id/audiencias', auth, wrap((req) => addHearing(cid(req), actor(req), req.params.id, b(req))));
  r.post('/processos/:id/prazos', auth, wrap((req) => addDeadline(cid(req), actor(req), req.params.id, b(req))));
  r.post('/processos/:id/custos', auth, wrap((req) => addCost(cid(req), actor(req), req.params.id, b(req))));
  r.post('/processos/:id/documentos', auth, upload.single('file'), wrap((req) => addFile(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.post('/processos/:id/previa', auth, wrap((req) => previewDocument(cid(req), actor(req), req.params.id, b(req))));
  r.post('/processos/:id/gerar', auth, wrap((req) => generateDocument(cid(req), actor(req), req.params.id, b(req))));
  r.post('/partes/:id/retirar', auth, wrap((req) => removeParty(cid(req), actor(req), req.params.id, b(req))));
  r.post('/andamentos/:id/riscar', auth, wrap((req) => cancelEvent(cid(req), actor(req), req.params.id, b(req))));
  r.put('/audiencias/:id', auth, wrap((req) => updateHearing(cid(req), actor(req), req.params.id, b(req))));
  r.post('/prazos/:id/cumprir', auth, wrap((req) => completeDeadline(cid(req), actor(req), req.params.id, b(req))));
  r.post('/prazos/:id/reabrir', auth, wrap((req) => reopenDeadline(cid(req), actor(req), req.params.id, b(req))));
  r.post('/prazos/:id/cancelar', auth, wrap((req) => cancelDeadline(cid(req), actor(req), req.params.id, b(req))));
  r.get('/agenda', auth, wrap((req) => agenda(cid(req), actor(req), qs(req))));
  r.get('/prazos/calcular', auth, wrap((req) => calcDeadline(cid(req), actor(req), qs(req))));
  r.get('/feriados', auth, wrap((req) => comLista(listHolidays(cid(req), actor(req), qs(req))))); // 222 (P-221a): leva total/limite/cortada
  r.post('/feriados', auth, wrap((req) => createHoliday(cid(req), actor(req), b(req))));
  r.post('/feriados/:id/arquivar', auth, wrap((req) => archiveHoliday(cid(req), actor(req), req.params.id, b(req))));
  r.get('/custos', auth, wrap((req) => listCosts(cid(req), actor(req), qs(req))));
  r.post('/custos/:id/cancelar', auth, wrap((req) => cancelCost(cid(req), actor(req), req.params.id, b(req))));
  r.get('/documentos/:id/arquivo', auth, send((req) => readFile(cid(req), actor(req), req.params.id)));
  r.post('/documentos/:id/arquivar', auth, wrap((req) => archiveFile(cid(req), actor(req), req.params.id, b(req))));
  r.get('/modelos', auth, wrap((req) => ({ list: listTemplates(cid(req), actor(req), qs(req)) })));
  r.post('/modelos', auth, wrap((req) => saveTemplate(cid(req), actor(req), null, b(req))));
  r.put('/modelos/:id', auth, wrap((req) => saveTemplate(cid(req), actor(req), req.params.id, b(req))));
  r.post('/modelos/:id/arquivar', auth, wrap((req) => archiveTemplate(cid(req), actor(req), req.params.id)));
  r.get('/gerados/:id', auth, html((req) => generatedPage(cid(req), actor(req), req.params.id)));
  r.post('/gerados/:id/arquivar', auth, wrap((req) => archiveGenerated(cid(req), actor(req), req.params.id)));
  return r;
}
