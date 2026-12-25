// ---------------------------------------------------------------------------
// RH e departamento pessoal (Missão M13).
//  COLABORADORES
//  - Nome, CPF, PIS, matrícula, cargo, setor (departments, os mesmos do atendimento e das tarefas), empresa
//    empregadora (legal_entities, M07), unidade (units), vínculo (CLT, PJ, estágio, temporário, autônomo),
//    admissão, desligamento (data e motivo; o cadastro fica guardado, situação "inativo"), WhatsApp, e-mail e
//    ligação opcional a um usuário do sistema (users).
//  - Dados sensíveis (CPF, PIS, nascimento, salário em centavos, dados bancários CIFRADOS, motivo do
//    desligamento e observações) só aparecem para quem tem rh.gerenciar. rh.ver vê a lista sem eles.
//  DOCUMENTOS (ASO, CNH, contrato, certificados...) cifrados em DATA_DIR/rh, com validade e alerta de vencendo
//    (CNH e ASO exigem a validade). Nada se apaga: o documento é arquivado.
//  FÉRIAS: períodos aquisitivos de 12 meses contados da admissão (CLT e estágio — recesso da Lei 11.788),
//    direito pelo art. 130 da CLT (faltas não justificadas reduzem os 30 dias), período concessivo de 12 meses,
//    saldo, programação (rh.gerenciar) e APROVAÇÃO SÓ HUMANA (rh.aprovar_ferias; o Lion nunca aprova).
//    079 — conforme a lei: faltas não justificadas informadas por período (art. 130), avisos do art. 133 (sem
//    automatizar), fracionamento em até 3 partes com concordância (art. 134 §1º), início vedado nos 2 dias antes de
//    feriado/DSR (art. 134 §3º), aviso de 30 dias com justificativa (art. 135), dobra (art. 137), abono de 1/3
//    (art. 143), prazo de pagamento e ESTIMATIVA com 1/3 (art. 145; CF art. 7º XVII). Estágio: recesso da Lei
//    11.788 art. 13 (proporcional, sem 1/3 e sem abono). PJ/autônomo/temporário: a tela explica, não calcula.
//    Férias coletivas (104): src/rh-gestao.js (CLT arts. 139 e 140). Pontos para a contabilidade: docs/RH-FERIAS.md.
//    Afastamentos, atestados, licenças e faltas com período e anexo cifrado (sem CID: dado de saúde).
//  PONTO: importação de arquivo CSV/XLSX simples (CPF ou matrícula, data, entradas/saídas) → marcações do dia e
//    resumo mensal de horas. Importar de novo não duplica (as marcações do dia são unidas). NÃO é REP nem AFD
//    certificado (Portaria 671/2021): serve de controle interno.
//  HORAS EXTRAS E BANCO DE HORAS (075): jornada contratual no cadastro (diária, semanal, dias da semana); espelho do
//    mês por colaborador (trabalhadas, faltas/atrasos, extras em dia útil e domingo/feriado, noturnas 22h–5h com hora
//    reduzida opcional) e banco de horas com vencimento. Regras por empresa, vazias/desligadas por padrão (conferir a
//    convenção coletiva). Nada vai para a folha automaticamente.
//  AVISO DE TAREFA POR WHATSAPP: quando uma tarefa (src/tarefas.js) é atribuída a um usuário ligado a um
//    colaborador ativo com WhatsApp, entra na fila um aviso — só se o ajuste da empresa estiver LIGADO (padrão
//    desligado). Envio pelo WhatsApp conectado (o mesmo dos avisos automáticos), com intervalo mínimo entre
//    mensagens e limite por hora; tudo registrado em hr_task_notices.
//  FOLHA DE PAGAMENTO: fora desta missão (fase posterior).
//  UNIDADE (072): funcionário "restrito às suas unidades" só vê e mexe nos colaboradores das suas unidades
//    (hr_employees.unit_id) e no que é deles (documentos, férias, afastamentos, ponto, avisos); colaborador sem
//    unidade não aparece para ele; não importa o ponto (o arquivo traz a empresa toda). Regra em src/core/escopo.js.
// Documentação: docs/RH.md
// ---------------------------------------------------------------------------
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from './db.js';
import { preparada as pq } from './core/preparada.js'; // 225: consulta preparada uma vez
import { comTeto, levarTeto, comLista } from './core/lista-teto.js'; // 219 (P-215a): listas com teto informam o total
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from './core/tenancy.js';
import { isoDate, isCpf, digits, isEmail, normPhone, ValidationError } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { encrypt, decrypt, sniffMime } from './crm/documents.js';
import { readXlsx } from './core/xlsx.js';
import { separadorCsv } from './core/csv-separador.js'; // 214 (P-209e): separador pelo arquivo, não só pela primeira linha
import './empresas.js';                       // legal_entities e units (042)
import { onAssign } from './tarefas.js';      // tarefas (039)
import { scopeOf, unitInScope, unitClause, recordUnitFor, selectableUnits, outOfScope } from './core/escopo.js'; // 072
import { registrarAcesso } from './core/acesso-dados.js'; // 138: registro de acesso aos dados sensíveis (LGPD art. 37)
import { setoresDaEmpresa, setorPertence } from './core/setores-empresa.js'; // 154; 210
import { contemSemAcento } from './core/sem-acento.js'; // 220 (P-219d): procura sem acento (função crm_norm)

migration('050_rh', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS hr_employees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    registration TEXT,                          -- matrícula (opcional; usada na importação do ponto)
    name TEXT NOT NULL,
    cpf TEXT,                                   -- só dígitos (sensível)
    pis TEXT,                                   -- PIS/NIS (sensível)
    birth_date TEXT,                            -- sensível
    role_title TEXT,                            -- cargo
    department_id INTEGER,                      -- setor (departments)
    entity_id INTEGER,                          -- empresa empregadora (legal_entities)
    unit_id INTEGER,                            -- unidade (units)
    bond TEXT NOT NULL DEFAULT 'clt',           -- clt | pj | estagio | temporario | autonomo
    admission_date TEXT NOT NULL,
    termination_date TEXT, termination_reason TEXT, terminated_by INTEGER, terminated_at INTEGER,
    status TEXT NOT NULL DEFAULT 'ativo',       -- ativo | inativo (desligado; o cadastro fica)
    phone TEXT,                                 -- WhatsApp (só dígitos, com 55)
    email TEXT,
    user_id INTEGER,                            -- usuário do sistema (opcional)
    notify_tasks INTEGER NOT NULL DEFAULT 1,    -- aceita aviso de tarefa por WhatsApp
    salary_cents INTEGER,                       -- sensível
    bank_enc TEXT,                              -- dados bancários cifrados (base64)
    notes TEXT,                                 -- sensível
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hr_emp_company ON hr_employees(company_id, status);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_emp_cpf ON hr_employees(company_id, cpf) WHERE cpf IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_emp_reg ON hr_employees(company_id, registration) WHERE registration IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_emp_user ON hr_employees(company_id, user_id) WHERE user_id IS NOT NULL;
  CREATE TABLE IF NOT EXISTS hr_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
    user_id INTEGER, body TEXT NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hr_events ON hr_events(employee_id);
  CREATE TABLE IF NOT EXISTS hr_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
    type TEXT NOT NULL, number TEXT, category TEXT,
    issued_at TEXT, expires_at TEXT, note TEXT,
    file TEXT, file_name TEXT, mime TEXT, size INTEGER,
    archived_at INTEGER, archived_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hr_docs ON hr_documents(company_id, expires_at);
  CREATE INDEX IF NOT EXISTS idx_hr_docs_emp ON hr_documents(employee_id);
  CREATE TABLE IF NOT EXISTS hr_leaves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
    kind TEXT NOT NULL,                         -- ferias | atestado | afastamento | licenca | falta | falta_justificada
    start_date TEXT NOT NULL, end_date TEXT NOT NULL, days INTEGER NOT NULL,
    period_start TEXT,                          -- férias: início do período aquisitivo
    status TEXT NOT NULL,                       -- férias: solicitada | aprovada | recusada | cancelada; demais: registrado | cancelada
    note TEXT,
    file TEXT, file_name TEXT, mime TEXT, size INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    approved_by INTEGER, approved_at INTEGER,
    rejected_by INTEGER, rejected_at INTEGER, reject_reason TEXT,
    canceled_by INTEGER, canceled_at INTEGER, cancel_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_hr_leaves ON hr_leaves(company_id, start_date);
  CREATE INDEX IF NOT EXISTS idx_hr_leaves_emp ON hr_leaves(employee_id, kind);
  CREATE TABLE IF NOT EXISTS hr_time_imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    file_name TEXT, file_hash TEXT NOT NULL,
    rows INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0, unchanged INTEGER NOT NULL DEFAULT 0,
    errors TEXT,
    user_id INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hr_time_imports ON hr_time_imports(company_id, created_at);
  CREATE TABLE IF NOT EXISTS hr_time_marks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
    date TEXT NOT NULL,
    marks TEXT NOT NULL,                        -- JSON ["08:00","12:00",...] em ordem
    worked_minutes INTEGER NOT NULL DEFAULT 0,
    incomplete INTEGER NOT NULL DEFAULT 0,      -- número ímpar de marcações
    import_id INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (employee_id, date)
  );
  CREATE INDEX IF NOT EXISTS idx_hr_marks ON hr_time_marks(company_id, date);
  CREATE TABLE IF NOT EXISTS hr_task_notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    task_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    employee_id INTEGER,
    phone TEXT, chat_id TEXT, body TEXT,
    status TEXT NOT NULL DEFAULT 'pendente',    -- pendente | enviando | enviado | falhou | pulado
    error TEXT,
    created_at INTEGER NOT NULL, sent_at INTEGER,
    UNIQUE (task_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_hr_notices ON hr_task_notices(company_id, status, id);`);
});

// 075: jornada contratual do colaborador (diária, semanal e dias da semana) e banco de horas (lançamentos;
// nada se apaga: lançamento errado é cancelado com motivo). As regras ficam em company_settings (rh_regras_jornada).
migration('075_rh_banco_horas', (d) => {
  if (!hasColumn('hr_employees', 'daily_minutes')) d.exec('ALTER TABLE hr_employees ADD COLUMN daily_minutes INTEGER');   // jornada diária (min)
  if (!hasColumn('hr_employees', 'weekly_minutes')) d.exec('ALTER TABLE hr_employees ADD COLUMN weekly_minutes INTEGER'); // jornada semanal (min)
  if (!hasColumn('hr_employees', 'work_days')) d.exec('ALTER TABLE hr_employees ADD COLUMN work_days TEXT');              // dias da semana: "12345" (0 = domingo)
  d.exec(`
  CREATE TABLE IF NOT EXISTS hr_hour_bank (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
    kind TEXT NOT NULL,                         -- credito (extras) | debito (faltas/atrasos) | folga (folga compensada) | ajuste
    source TEXT NOT NULL DEFAULT 'manual',      -- apuracao (do espelho do mês) | manual
    ref_month TEXT,                             -- AAAA-MM (apuração)
    date TEXT NOT NULL,                         -- data do lançamento (ordem do saldo)
    minutes INTEGER NOT NULL,                   -- com sinal: crédito > 0, débito < 0
    expires_on TEXT,                            -- crédito: último dia para compensar (prazo da empresa)
    reason TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL,
    canceled_at INTEGER, canceled_by INTEGER, cancel_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_hr_bank_emp ON hr_hour_bank(employee_id, date);
  CREATE INDEX IF NOT EXISTS idx_hr_bank_company ON hr_hour_bank(company_id, ref_month);`);
});

// 079: férias conforme a legislação (CLT arts. 130–145; estágio: Lei 11.788/2008 art. 13). Abono pecuniário e
// aviso por pedido de férias; faltas não justificadas informadas e data do requerimento do abono por período
// aquisitivo; término previsto do contrato (estágio: o TCE, para o recesso proporcional).
migration('079_rh_ferias_legais', (d) => {
  if (!hasColumn('hr_employees', 'contract_end_date')) d.exec('ALTER TABLE hr_employees ADD COLUMN contract_end_date TEXT');      // término previsto (estágio/temporário)
  for (const [col, type] of [['abono_days', 'INTEGER NOT NULL DEFAULT 0'], ['notice_date', 'TEXT'], ['notice_justification', 'TEXT'], ['employee_agreed', 'INTEGER NOT NULL DEFAULT 0'], ['legal_warnings', 'TEXT']]) {
    if (!hasColumn('hr_leaves', col)) d.exec(`ALTER TABLE hr_leaves ADD COLUMN ${col} ${type}`);
  }
  d.exec(`
  CREATE TABLE IF NOT EXISTS hr_vacation_periods (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
    period_start TEXT NOT NULL,                 -- início do período aquisitivo
    absences INTEGER,                           -- faltas NÃO justificadas informadas pelo RH (vazio = conta as faltas lançadas)
    abono_requested_on TEXT,                    -- data em que o empregado requereu o abono (CLT art. 143 §1º)
    note TEXT,
    updated_by INTEGER, updated_at INTEGER NOT NULL,
    UNIQUE (employee_id, period_start)
  );`);
});

// 104 (SAL PEOPLE rodada 2): fechamento mensal do RH com trava (hr_month_closings: depois de fechado, ponto,
// afastamentos e solicitações do mês só mudam com reabertura justificada — src/rh-fechamento.js), início do período
// aquisitivo depois de férias coletivas (CLT art. 140: quem tem menos de 12 meses começa período novo) e tipo do ASO.
migration('104_rh_fechamento', (d) => {
  if (!hasColumn('hr_employees', 'vacation_anchor_date')) d.exec('ALTER TABLE hr_employees ADD COLUMN vacation_anchor_date TEXT'); // CLT art. 140
  if (!hasColumn('hr_documents', 'aso_kind')) d.exec('ALTER TABLE hr_documents ADD COLUMN aso_kind TEXT'); // admissional | periodico | retorno | mudanca_funcao | demissional
  d.exec(`
  CREATE TABLE IF NOT EXISTS hr_month_closings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    ref_month TEXT NOT NULL,                    -- AAAA-MM
    entity_id INTEGER,                          -- empresa empregadora (vazio = todas)
    status TEXT NOT NULL DEFAULT 'fechado',     -- fechado | reaberto (a linha fica: fechar de novo cria outra)
    export_id INTEGER,                          -- exportação para a contabilidade ligada ao fechamento (hr_exports)
    note TEXT,
    closed_by INTEGER, closed_at INTEGER NOT NULL,
    reopened_by INTEGER, reopened_at INTEGER, reopen_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_hr_closings ON hr_month_closings(company_id, ref_month, status);`);
});

export const BONDS = { clt: 'CLT', pj: 'PJ', estagio: 'Estágio', temporario: 'Temporário', autonomo: 'Autônomo' };
export const DOC_TYPES = {
  aso: 'ASO (atestado de saúde ocupacional)', cnh: 'CNH', contrato: 'Contrato de trabalho / prestação de serviço', certificado: 'Certificado / curso / treinamento',
  ctps: 'CTPS', rg_cpf: 'RG / CPF', comprovante_endereco: 'Comprovante de endereço', outro: 'Outro',
};
export const EXPIRY_REQUIRED = ['aso', 'cnh'];
/** 104: tipo do ASO. A periodicidade vem do cargo (🏷️ Cargos, "ASO a cada N meses", conforme o PCMSO da empresa). */
export const ASO_KINDS = { admissional: 'Admissional', periodico: 'Periódico', retorno: 'Retorno ao trabalho', mudanca_funcao: 'Mudança de função', demissional: 'Demissional' };
export const LEAVE_KINDS = {
  ferias: 'Férias', atestado: 'Atestado médico', afastamento: 'Afastamento (INSS, acidente)', licenca: 'Licença (maternidade, paternidade, outras)',
  falta: 'Falta não justificada', falta_justificada: 'Falta justificada',
};
export const LEAVE_STATUS = { solicitada: 'Aguardando aprovação', aprovada: 'Aprovada', recusada: 'Recusada', registrado: 'Registrado', cancelada: 'Cancelada' };
export const PERIOD_STATUS = { em_aquisicao: 'Em aquisição', disponivel: 'Disponível', vencendo: 'Vencendo', vencida: 'Vencida (pagar em dobro)', gozada: 'Gozada', interrompido: 'Interrompido (desligamento)', sem_direito: 'Sem direito (mais de 32 faltas — art. 130)', nao_gozado: 'Recesso não gozado até o fim do estágio' };
const VACATION_BONDS = ['clt', 'estagio'];
/** Vínculos sem férias calculadas pelo sistema: o que a tela diz em vez de calcular (079). */
export const NO_VACATION_TEXT = {
  pj: 'Prestador PJ: não tem férias pela CLT (não é empregado). Descanso, se houver, é o que estiver no contrato de prestação de serviço.',
  autonomo: 'Autônomo: não tem férias pela CLT (não é empregado). Vale o que estiver no contrato.',
  temporario: 'Trabalho temporário (Lei 6.019/1974, art. 12, alínea c): férias proporcionais, pagas ao fim do contrato. O sistema não calcula — conferir com a contabilidade.',
};
/** Referências legais das férias (079), conferidas no texto compilado do planalto.gov.br. */
export const VACATION_REFS = {
  art130: 'CLT art. 130: 30 dias com até 5 faltas não justificadas no período aquisitivo; 24 dias com 6 a 14; 18 com 15 a 23; 12 com 24 a 32; mais de 32 faltas, sem direito',
  art133: 'CLT art. 133: perde o direito quem, no período aquisitivo, (I) sair e não for readmitido em 60 dias; (II) tiver licença remunerada por mais de 30 dias; (III) ficar mais de 30 dias sem trabalhar, com salário, por paralisação da empresa; (IV) receber do INSS auxílio por acidente ou doença por mais de 6 meses, ainda que descontínuos. O sistema só avisa: quem decide é o RH com a contabilidade',
  art134: 'CLT art. 134: férias concedidas nos 12 meses seguintes ao período aquisitivo (período concessivo)',
  art134p1: 'CLT art. 134 §1º: com a concordância do empregado, até 3 períodos — um com no mínimo 14 dias corridos e os demais com no mínimo 5 dias corridos cada',
  art134p3: 'CLT art. 134 §3º: é vedado o início das férias no período de dois dias que antecede feriado ou dia de repouso semanal remunerado',
  art135: 'CLT art. 135: aviso por escrito ao empregado com no mínimo 30 dias de antecedência',
  art137: 'CLT art. 137: férias concedidas depois do período concessivo são pagas em dobro (Súmula 81 do TST: os dias gozados depois do prazo)',
  art143: 'CLT art. 143: o empregado pode converter 1/3 dos dias de férias a que tem direito em abono pecuniário; §1º: requerido até 15 dias antes do fim do período aquisitivo',
  art145: 'CLT art. 145: pagamento das férias (e do abono) até 2 dias antes do início',
  cf7: 'CF art. 7º XVII: férias com remuneração de, pelo menos, 1/3 a mais que o salário normal',
  estagio: 'Lei 11.788/2008 art. 13: recesso de 30 dias a cada 1 ano de estágio, preferencialmente nas férias escolares; remunerado quando houver bolsa (§1º); proporcional se o estágio durar menos de 1 ano (§2º). Sem 1/3 e sem abono',
  coletivas: 'Férias coletivas (CLT arts. 139 e 140; art. 141 revogado pela Lei 13.874/2019): aba 🏝️ Férias coletivas — até 2 períodos no ano, nenhum com menos de 10 dias; quem tem menos de 12 meses goza férias proporcionais e começa período aquisitivo novo',
};
export const ESTIMATE_NOTE = 'ESTIMATIVA — valor bruto pelo salário cadastrado (salário ÷ 30 × dias), sem médias de horas extras, comissões e adicionais e sem descontos (INSS, IRRF). O cálculo oficial é da contabilidade.';
export const VACATION_NOTICE_DAYS = 30;     // CLT art. 135
export const VACATION_PAY_DAYS_BEFORE = 2;  // CLT art. 145
export const ABONO_REQUEST_DAYS = 15;       // CLT art. 143 §1º
const CLT_MIN_PIECE = 5;                    // CLT art. 134 §1º
const CLT_MAIN_PIECE = 14;                  // CLT art. 134 §1º
const CLT_MAX_PIECES = 3;                   // CLT art. 134 §1º
export const EXPIRING_DAYS = 30;
export const VACATION_WARN_DAYS = 60;
const DIR = path.join(DATA_DIR, 'rh');
const MAX_FILE = 10 * 1024 * 1024;
const MAX_IMPORT = 5 * 1024 * 1024;
const FILE_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const BANK_AAD = 'rh:banco';
export const NOTICE_SETTING = 'rh_aviso_tarefa_whatsapp';

const now = () => Math.floor(Date.now() / 1000);
/** Data de hoje em Cuiabá (UTC−4), AAAA-MM-DD. */
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 3000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
export const addDays = (iso, n) => { const dt = new Date(`${iso}T12:00:00Z`); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); };
/** Soma anos a uma data; 29/02 em ano não bissexto vira 28/02. */
export function addYears(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const ny = y + n;
  const last = new Date(Date.UTC(ny, m, 0)).getUTCDate();
  return `${String(ny).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000) + 1; // inclusivo
const dateOr = (v, label, fallback = null) => { if (v === '' || v == null) return fallback; const x = isoDate(v); if (!x) throw fail('DATA_INVALIDA', `${label}: data inválida`); return x; };

/** Valor em reais (1.234,56 / 1234.56) → centavos. */
export function parseCents(v, label = 'Valor') {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') { if (!Number.isFinite(v) || v < 0 || v >= 1e8) throw fail('VALOR_INVALIDO', `${label} inválido`); return Math.round(v * 100); }
  const s = String(v).replace(/[R$\s]/g, '');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s);
  if (!Number.isFinite(n) || n < 0 || n >= 1e8) throw fail('VALOR_INVALIDO', `${label} inválido`);
  return Math.round(n * 100);
}

/** Horas ("08:00", "8", "8,5", "7h20") → minutos (075). Vazio = null. */
export function hoursIn(v, label = 'Horas', max = 24 * 60) {
  if (v === '' || v == null) return null;
  const s = String(v).trim().toLowerCase().replace(/\s+/g, '');
  let m;
  const hm = /^(\d{1,2})[:h](\d{2})?$/.exec(s);
  if (hm) m = Number(hm[1]) * 60 + Number(hm[2] || 0);
  else if (/^\d{1,2}([.,]\d{1,2})?$/.test(s)) m = Math.round(Number(s.replace(',', '.')) * 60);
  else throw fail('HORAS_INVALIDAS', `${label}: use horas como 08:00, 8 ou 7h20`);
  if (hm && Number(hm[2] || 0) > 59) throw fail('HORAS_INVALIDAS', `${label}: minutos inválidos`);
  if (!(m > 0 && m <= max)) throw fail('HORAS_INVALIDAS', `${label}: entre 0h01 e ${Math.floor(max / 60)}h`);
  return m;
}
/** Dias da semana ("1,2,3,4,5", "12345" ou lista; 0 = domingo … 6 = sábado) → "12345". Vazio = null (segunda a sexta). */
export function workDaysIn(v) {
  if (v === '' || v == null) return null;
  const raw = Array.isArray(v) ? v.join('') : String(v);
  const ds = [...new Set(raw.replace(/[^0-9]/g, '').split(''))].sort();
  if (!ds.length || ds.some((x) => Number(x) > 6)) throw fail('DIAS_INVALIDOS', 'Dias de trabalho inválidos (0 = domingo … 6 = sábado)');
  return ds.join('');
}

// ---------- quem pode ----------
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários acessam o RH. O Lion não vê dados de colaboradores nem aprova férias.');
  return actor.user;
}
const need = (actor, perm, msg) => { const u = human(actor); requirePerm(actor, perm, msg); return u; };
function viewer(actor) {
  const u = human(actor);
  if (!['rh.ver', 'rh.gerenciar', 'rh.aprovar_ferias', 'rh.escalas'].some((p) => can(actor, p))) throw new PermissionError('Sem permissão: ver o RH'); // 104: quem monta escalas vê o RH sem dados sensíveis
  return u;
}
const manager = (a) => need(a, 'rh.gerenciar', 'Sem permissão: dados sensíveis, documentos, admissão e desligamento (precisa de "RH: gerenciar")');
const approver = (a) => need(a, 'rh.aprovar_ferias', 'Sem permissão: aprovar férias (precisa de "Aprova férias")');
const isAdmin = (a) => a?.type === 'user' && (a.user?.role === 'admin' || a.user?.is_superadmin);
const who = (u) => ({ type: 'user', id: u.id });
function log(empId, userId, body) { db.prepare('INSERT INTO hr_events (employee_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(empId, userId || null, body, now()); }

// ---------- 104: trava do mês fechado ----------
/** Meses fechados (AAAA-MM) que alcançam o colaborador (fechamento da empresa toda ou da empresa empregadora dele). */
export function closedMonthsFor(cid, empId, from, to) {
  const ent = db.prepare('SELECT entity_id FROM hr_employees WHERE id = ? AND company_id = ?').pluck().get(Number(empId), cid) ?? null;
  return db.prepare(`SELECT DISTINCT ref_month FROM hr_month_closings WHERE company_id = ? AND status = 'fechado' AND (entity_id IS NULL OR entity_id = ?)
    AND ref_month BETWEEN ? AND ? ORDER BY ref_month`).pluck().all(cid, ent, String(from).slice(0, 7), String(to || from).slice(0, 7));
}
/** Barra a mudança (409 MES_FECHADO) se o intervalo pega um mês do RH já fechado. */
export function assertMonthOpen(cid, empId, from, to, what = 'este lançamento') {
  if (!from) return;
  const m = closedMonthsFor(cid, empId, from, to);
  if (m.length) throw fail('MES_FECHADO', `O mês ${m.map((x) => x.split('-').reverse().join('/')).join(', ')} do RH está fechado (enviado à contabilidade). Para mudar ${what}, quem gerencia o RH reabre o mês com justificativa (📤 Contabilidade › Fechamento).`, 409);
}

// ========================================================================== COLABORADORES
function empRow(cid, id, scope = null) {
  const e = db.prepare('SELECT * FROM hr_employees WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!e || !unitInScope(scope, e.unit_id)) throw fail('NAO_ENCONTRADO', 'Colaborador não encontrado', 404);
  return e;
}
const sc = (actor, cid) => scopeOf(actor, cid);
/** Restrito às suas unidades não usa a função (importação do ponto da empresa inteira). */
const notRestricted = (actor, cid) => { if (sc(actor, cid)) throw outOfScope('Funcionário restrito às suas unidades não usa esta função (ela traz colaboradores de todas as unidades)'); };
const EMP_SELECT = `SELECT e.*, dp.name AS department_name, le.razao AS entity_razao, le.fantasia AS entity_fantasia, un.name AS unit_name, us.name AS user_name
  FROM hr_employees e LEFT JOIN departments dp ON dp.id = e.department_id
  LEFT JOIN legal_entities le ON le.id = e.entity_id AND le.company_id = e.company_id
  LEFT JOIN units un ON un.id = e.unit_id AND un.company_id = e.company_id
  LEFT JOIN users us ON us.id = e.user_id AND us.company_id = e.company_id`;
const SENSITIVE = ['cpf', 'pis', 'birth_date', 'salary_cents', 'bank_enc', 'termination_reason', 'notes'];
function readBank(e) {
  if (!e.bank_enc) return null;
  try { return decrypt(Buffer.from(e.bank_enc, 'base64'), `${BANK_AAD}:${e.company_id}`).toString('utf8'); } catch { return '(não foi possível abrir)'; }
}
/** Colaborador para a tela: sem os campos sensíveis, a não ser para quem tem rh.gerenciar. */
function shape(e, actor) {
  const full = can(actor, 'rh.gerenciar');
  const out = { ...e, bond_label: BONDS[e.bond] || e.bond, entity_name: e.entity_fantasia || e.entity_razao || null, sensitive_visible: full };
  delete out.bank_enc;
  if (full) out.bank_info = readBank(e);
  else for (const k of SENSITIVE) delete out[k];
  return out;
}

function refOrNull(cid, table, v, label) {
  if (v === '' || v == null) return null;
  const sql = table === 'departments' ? 'SELECT id FROM departments WHERE id = ?' : `SELECT id FROM ${table} WHERE id = ? AND company_id = ?`;
  const r = table === 'departments' ? (setorPertence(cid, v) ? db.prepare(sql).get(Number(v)) : null) : db.prepare(sql).get(Number(v), cid); // 210: setor de outra empresa = não encontrado
  if (!r) throw fail('REFERENCIA_INVALIDA', `${label} não encontrado(a)`);
  return r.id;
}

function cleanEmployee(cid, b, cur = {}) {
  const v = {};
  const isNew = !cur.id;
  if (isNew || b.name !== undefined) { const n = txt(b.name, 160); if (!n || n.length < 3) throw fail('SEM_NOME', 'Informe o nome completo do colaborador'); v.name = n; }
  if (b.registration !== undefined) v.registration = txt(b.registration, 30);
  if (b.cpf !== undefined) {
    const d = digits(b.cpf);
    if (d && !isCpf(d)) throw fail('CPF_INVALIDO', 'CPF inválido');
    v.cpf = d || null;
  }
  if (b.pis !== undefined) { const d = digits(b.pis); if (d && d.length !== 11) throw fail('PIS_INVALIDO', 'PIS/NIS deve ter 11 dígitos'); v.pis = d || null; }
  if (b.birth_date !== undefined) v.birth_date = dateOr(b.birth_date, 'Nascimento');
  if (b.role_title !== undefined) v.role_title = txt(b.role_title, 100);
  if (b.department_id !== undefined) v.department_id = refOrNull(cid, 'departments', b.department_id, 'Setor');
  if (b.entity_id !== undefined) v.entity_id = refOrNull(cid, 'legal_entities', b.entity_id, 'Empresa empregadora');
  if (b.unit_id !== undefined) v.unit_id = refOrNull(cid, 'units', b.unit_id, 'Unidade');
  if (isNew || b.bond !== undefined) { const k = b.bond || cur.bond || 'clt'; if (!BONDS[k]) throw fail('VINCULO_INVALIDO', 'Tipo de vínculo inválido'); v.bond = k; }
  if (isNew || b.admission_date !== undefined) { const x = dateOr(b.admission_date, 'Admissão'); if (!x) throw fail('SEM_ADMISSAO', 'Informe a data de admissão (ou de início do contrato)'); v.admission_date = x; }
  if (b.phone !== undefined) { const raw = digits(b.phone); const p = raw ? normPhone(raw) : null; if (raw && !p) throw fail('TELEFONE_INVALIDO', 'WhatsApp inválido (use DDD + número)'); v.phone = p; }
  if (b.email !== undefined) { const m = txt(b.email, 160); if (m && !isEmail(m)) throw fail('EMAIL_INVALIDO', 'E-mail inválido'); v.email = m ? m.toLowerCase() : null; }
  if (b.user_id !== undefined) {
    if (b.user_id === '' || b.user_id == null) v.user_id = null;
    else {
      const u = db.prepare('SELECT id FROM users WHERE id = ? AND company_id = ?').get(Number(b.user_id), cid);
      if (!u) throw fail('USUARIO_INVALIDO', 'Usuário do sistema não encontrado');
      const other = db.prepare('SELECT name FROM hr_employees WHERE company_id = ? AND user_id = ? AND id <> ?').get(cid, u.id, cur.id || 0);
      if (other) throw fail('USUARIO_LIGADO', `Este usuário já está ligado ao colaborador ${other.name}`, 409);
      v.user_id = u.id;
    }
  }
  if (b.notify_tasks !== undefined) v.notify_tasks = truthy(b.notify_tasks) ? 1 : 0;
  if (b.salary !== undefined) v.salary_cents = parseCents(b.salary, 'Salário');
  if (b.bank_info !== undefined) { const s = longTxt(b.bank_info, 500); v.bank_enc = s ? encrypt(Buffer.from(s, 'utf8'), `${BANK_AAD}:${cid}`).toString('base64') : null; }
  if (b.notes !== undefined) v.notes = longTxt(b.notes, 2000);
  // 075: jornada contratual (horas "08:00", "8", "8,5" ou "7h20"; dias da semana 0 = domingo … 6 = sábado)
  if (b.daily_hours !== undefined) v.daily_minutes = hoursIn(b.daily_hours, 'Jornada diária', 12 * 60);
  if (b.weekly_hours !== undefined) v.weekly_minutes = hoursIn(b.weekly_hours, 'Jornada semanal', 60 * 60);
  if (b.work_days !== undefined) v.work_days = workDaysIn(b.work_days);
  // 089: cargo da tabela de cargos e salários (src/rh-pessoal.js); sem cargo digitado, usa o nome do cargo da tabela
  if (b.position_id !== undefined) {
    if (b.position_id === '' || b.position_id == null) v.position_id = null;
    else {
      const p = db.prepare('SELECT id, title FROM hr_positions WHERE id = ? AND company_id = ? AND active = 1').get(Number(b.position_id), cid);
      if (!p) throw fail('REFERENCIA_INVALIDA', 'Cargo não encontrado na tabela de cargos');
      v.position_id = p.id;
      if (!txt(b.role_title, 100)) v.role_title = p.title;
    }
  }
  // 079: término previsto do contrato (estágio: o do TCE — recesso proporcional, Lei 11.788 art. 13 §2º)
  if (b.contract_end_date !== undefined) v.contract_end_date = dateOr(b.contract_end_date, 'Término previsto do contrato');
  if (v.cpf && db.prepare('SELECT 1 FROM hr_employees WHERE company_id = ? AND cpf = ? AND id <> ?').get(cid, v.cpf, cur.id || 0)) throw fail('CPF_REPETIDO', 'Já existe um colaborador com este CPF (se foi readmitido, reative o cadastro)', 409);
  if (v.registration && db.prepare('SELECT 1 FROM hr_employees WHERE company_id = ? AND registration = ? AND id <> ?').get(cid, v.registration, cur.id || 0)) throw fail('MATRICULA_REPETIDA', 'Já existe um colaborador com esta matrícula', 409);
  return v;
}

export function listEmployees(cid, actor, { q = '', status = 'ativo', department_id = '', unit_id = '', entity_id = '', bond = '' } = {}) {
  viewer(actor);
  const where = ['e.company_id = ?']; const args = [cid];
  const uc = unitClause(sc(actor, cid), 'e.unit_id');
  if (uc.sql) { where.push(uc.sql.replace(/^ AND /, '')); args.push(...uc.args); }
  if (status === 'ativo' || status === 'inativo') { where.push('e.status = ?'); args.push(status); }
  if (department_id) { where.push('e.department_id = ?'); args.push(Number(department_id)); }
  if (unit_id) { where.push('e.unit_id = ?'); args.push(Number(unit_id)); }
  if (entity_id) { where.push('e.entity_id = ?'); args.push(Number(entity_id)); }
  if (BONDS[bond]) { where.push('e.bond = ?'); args.push(bond); }
  const s = txt(q, 80);
  if (s) {
    const d = digits(s);
    // busca por CPF só para quem vê o CPF
    const sa = contemSemAcento(['e.name', 'e.role_title'], s); // 220 (P-219d): sem acento no nome e no cargo; matrícula e CPF como eram
    if (d.length >= 6 && can(actor, 'rh.gerenciar')) { where.push(`(e.name LIKE ? OR e.registration LIKE ? OR e.cpf LIKE ? OR ${sa.sql})`); args.push(`%${s}%`, `%${s}%`, `%${d}%`, ...sa.args); }
    else { where.push(`(e.name LIKE ? OR e.registration LIKE ? OR e.role_title LIKE ? OR ${sa.sql})`); args.push(`%${s}%`, `%${s}%`, `%${s}%`, ...sa.args); }
  }
  const day = today();
  const rows219 = comTeto(`${EMP_SELECT} WHERE ${where.join(' AND ')} ORDER BY e.status, e.name`, args, 2000); // 219 (P-215a)
  return levarTeto(rows219, rows219.map((e) => {
    const x = shape(e, actor);
    if (can(actor, 'rh.gerenciar')) {
      const docs = db.prepare('SELECT expires_at FROM hr_documents WHERE employee_id = ? AND archived_at IS NULL AND expires_at IS NOT NULL AND expires_at <= ?').all(e.id, addDays(day, EXPIRING_DAYS));
      x.docs_alert = docs.length; x.docs_expired = docs.filter((d2) => d2.expires_at < day).length;
    }
    return x;
  }));
}

export function createEmployee(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanEmployee(cid, b);
  if (sc(actor, cid)) v.unit_id = recordUnitFor(cid, actor, b.unit_id, { creating: true, label: 'o colaborador' }); // 072
  const t = now();
  const cols = { company_id: cid, ...v, status: 'ativo', created_by: u.id, created_at: t, updated_at: t };
  const keys = Object.keys(cols);
  const id = Number(db.prepare(`INSERT INTO hr_employees (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
  log(id, u.id, `Cadastro criado · admissão ${brDate(v.admission_date)} · ${BONDS[v.bond]}`);
  audit(cid, who(u), 'rh.colaborador_criado', 'hr_employee', id, { vinculo: v.bond }); // sem CPF/salário na auditoria
  return employeeDetail(cid, actor, id);
}

/** 112: módulos que reagem à alteração do cadastro ({ validate, after } com { cid, user, before, changed, values, body }). */
export const employeeUpdateHooks = [];
export function updateEmployee(cid, actor, id, b = {}) {
  const u = manager(actor);
  const cur = empRow(cid, id, sc(actor, cid));
  const v = cleanEmployee(cid, b, cur);
  if (sc(actor, cid) && b.unit_id !== undefined) v.unit_id = recordUnitFor(cid, actor, b.unit_id, { label: 'o colaborador' }); // 072
  const changed = Object.keys(v).filter((k) => cur[k] !== v[k] && !(cur[k] == null && v[k] == null));
  const hookArg = { cid, user: u, before: cur, changed, values: v, body: b };
  for (const h of employeeUpdateHooks) h.validate?.(hookArg); // 112: ex.: data da troca de cargo inválida recusa antes de gravar
  if (changed.length) {
    db.prepare(`UPDATE hr_employees SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k]), now(), cur.id);
    for (const h of employeeUpdateHooks) h.after?.(hookArg); // 112: ex.: registra a troca de cargo
    const label = { salary_cents: 'salário', bank_enc: 'dados bancários', cpf: 'CPF', pis: 'PIS', birth_date: 'nascimento', role_title: 'cargo', department_id: 'setor', entity_id: 'empresa', unit_id: 'unidade', bond: 'vínculo', admission_date: 'admissão', phone: 'WhatsApp', email: 'e-mail', user_id: 'usuário do sistema', notify_tasks: 'aviso de tarefas', notes: 'observações', name: 'nome', registration: 'matrícula', daily_minutes: 'jornada diária', weekly_minutes: 'jornada semanal', work_days: 'dias de trabalho', contract_end_date: 'término previsto do contrato', position_id: 'cargo (tabela)' };
    log(cur.id, u.id, `Alterado: ${changed.map((k) => label[k] || k).join(', ')}`);
    audit(cid, who(u), 'rh.colaborador_editado', 'hr_employee', cur.id, { campos: changed });
  }
  return employeeDetail(cid, actor, cur.id);
}

/** Desligamento: guarda data e motivo; o cadastro continua (situação inativo). */
export function terminate(cid, actor, id, b = {}) {
  const u = manager(actor);
  const e = empRow(cid, id, sc(actor, cid));
  if (e.status !== 'ativo') throw fail('SITUACAO_INVALIDA', 'Este colaborador já está desligado', 409);
  const date = dateOr(b.date ?? b.termination_date, 'Data do desligamento');
  if (!date) throw fail('SEM_DATA', 'Informe a data do desligamento');
  if (date < e.admission_date) throw fail('DATA_INVALIDA', 'O desligamento não pode ser antes da admissão');
  const reason = longTxt(b.reason, 1000);
  if (!reason) throw fail('SEM_MOTIVO', 'Informe o motivo do desligamento (ex.: pedido de demissão, dispensa sem justa causa, fim de contrato)');
  db.prepare("UPDATE hr_employees SET status = 'inativo', termination_date = ?, termination_reason = ?, terminated_by = ?, terminated_at = ?, updated_at = ? WHERE id = ?").run(date, reason, u.id, now(), now(), e.id);
  log(e.id, u.id, `Desligado em ${brDate(date)}`);
  audit(cid, who(u), 'rh.desligamento', 'hr_employee', e.id, { data: date });
  return employeeDetail(cid, actor, e.id);
}
/** Reativar (readmissão ou desligamento lançado por engano): o desligamento anterior fica no histórico. */
export function reactivate(cid, actor, id, b = {}) {
  const u = manager(actor);
  const e = empRow(cid, id, sc(actor, cid));
  if (e.status === 'ativo') throw fail('SITUACAO_INVALIDA', 'Este colaborador já está ativo', 409);
  const reason = txt(b.reason, 300);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo da reativação (ex.: readmissão, desligamento lançado por engano)');
  const adm = dateOr(b.admission_date, 'Nova admissão');
  db.prepare(`UPDATE hr_employees SET status = 'ativo', termination_date = NULL, termination_reason = NULL, terminated_by = NULL, terminated_at = NULL${adm ? ', admission_date = ?' : ''}, updated_at = ? WHERE id = ?`)
    .run(...(adm ? [adm] : []), now(), e.id);
  log(e.id, u.id, `Reativado: ${reason} (desligamento anterior: ${brDate(e.termination_date)} — ${e.termination_reason || 'sem motivo'})${adm ? ` · nova admissão ${brDate(adm)}` : ''}`);
  audit(cid, who(u), 'rh.reativado', 'hr_employee', e.id, { desligamento_anterior: e.termination_date, nova_admissao: adm });
  return employeeDetail(cid, actor, e.id);
}

export function employeeDetail(cid, actor, id) {
  viewer(actor);
  const e0 = empRow(cid, id, sc(actor, cid));
  const e = shape(db.prepare(`${EMP_SELECT} WHERE e.id = ?`).get(e0.id), actor);
  const full = can(actor, 'rh.gerenciar');
  const leaves = leavesOf(e0.id).map((l) => {
    const x = leaveShape(l, actor);
    // 079: prazo de pagamento (art. 145) e ESTIMATIVA (só para quem vê o salário)
    if (l.kind === 'ferias' && ['solicitada', 'aprovada'].includes(l.status)) {
      const est = vacationEstimate(e0, { start: l.start_date, days: l.days, abono: l.abono_days || 0 });
      x.pay_by = est.pay_by; if (full) x.estimate = est;
    }
    return x;
  });
  const periods = periodsOf(e0);
  return {
    ...e, periods, leaves,
    vacation: vacationInfo(cid, e0), // 079: regras de férias do vínculo

    documents: full ? db.prepare('SELECT * FROM hr_documents WHERE employee_id = ? AND archived_at IS NULL ORDER BY COALESCE(expires_at, \'9999-12-31\'), id').all(e0.id).map((x) => docShape(x)) : null,
    history: full ? db.prepare('SELECT h.body, h.at, u.name AS user_name FROM hr_events h LEFT JOIN users u ON u.id = h.user_id WHERE h.employee_id = ? ORDER BY h.at, h.id').all(e0.id) : null,
    can_manage: full, can_approve: can(actor, 'rh.aprovar_ferias'),
  };
}

// ========================================================================== DOCUMENTOS
function docShape(x, day = today()) {
  const limit = addDays(day, EXPIRING_DAYS);
  const status = !x.expires_at ? 'sem_validade' : x.expires_at < day ? 'vencido' : x.expires_at <= limit ? 'vencendo' : 'ok';
  const out = { ...x, has_file: !!x.file, type_label: DOC_TYPES[x.type] || x.type, status };
  delete out.file;
  return out;
}
function storeFile(file, prefix) {
  if (!file?.buffer?.length) return null;
  if (file.buffer.length > MAX_FILE) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 10 MB');
  const mime = sniffMime(file.buffer);
  if (!FILE_MIMES.includes(mime)) throw fail('ARQUIVO_INVALIDO', 'Envie PDF ou imagem (JPG, PNG ou WEBP)');
  fs.mkdirSync(DIR, { recursive: true });
  const name = `${prefix}-${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `rh:${name}`));
  return { file: name, file_name: txt(file.originalname, 120) || (mime === 'application/pdf' ? 'documento.pdf' : 'imagem'), mime, size: file.buffer.length };
}
function readStored(name) {
  const full = path.join(DIR, path.basename(name));
  if (!fs.existsSync(full)) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado', 404);
  return decrypt(fs.readFileSync(full), `rh:${name}`);
}
/** 104: periodicidade do ASO do cargo do colaborador (coluna criada pela migração 104_rh_gestao; sem ela, null). */
function asoMonthsOf(e) {
  if (!e?.position_id) return null;
  try { return db.prepare('SELECT aso_months FROM hr_positions WHERE id = ? AND company_id = ?').pluck().get(e.position_id, e.company_id) || null; } catch { return null; }
}
const empUnit = (empId) => db.prepare('SELECT unit_id FROM hr_employees WHERE id = ?').pluck().get(empId);
function docRow(cid, docId, scope = null) {
  const x = db.prepare('SELECT * FROM hr_documents WHERE id = ? AND company_id = ?').get(Number(docId), cid);
  if (!x || (scope && !unitInScope(scope, empUnit(x.employee_id)))) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  return x;
}
function cleanDoc(b, cur = {}, asoMonths = null) {
  const v = {};
  if (!cur.id || b.type !== undefined) { if (!DOC_TYPES[b.type]) throw fail('TIPO', 'Escolha o tipo de documento'); v.type = b.type; }
  if (b.number !== undefined) v.number = txt(b.number, 60);
  if (b.category !== undefined) v.category = txt(b.category, 10)?.toUpperCase() || null; // categoria da CNH (A, B, AB, D...)
  if (b.issued_at !== undefined) v.issued_at = dateOr(b.issued_at, 'Emissão');
  if (b.expires_at !== undefined) v.expires_at = dateOr(b.expires_at, 'Validade');
  if (b.note !== undefined) v.note = longTxt(b.note, 1000);
  // 104: tipo do ASO; sem validade digitada, ela sai da periodicidade do cargo (emissão + N meses − 1 dia)
  if (b.aso_kind !== undefined) { if (b.aso_kind && !ASO_KINDS[b.aso_kind]) throw fail('TIPO_ASO', 'Tipo de ASO inválido'); v.aso_kind = b.aso_kind || null; }
  if ((v.type || cur.type) !== 'aso' && (v.aso_kind || cur.aso_kind)) v.aso_kind = null;
  const m0 = { ...cur, ...v };
  if (m0.type === 'aso' && !m0.expires_at && m0.issued_at && m0.aso_kind !== 'demissional' && asoMonths) v.expires_at = addDays(addMonths(m0.issued_at, asoMonths), -1);
  const m = { ...cur, ...v };
  if (m.type === 'aso' && m.aso_kind === 'demissional') { /* demissional: não tem validade (é o último) */ } else if (EXPIRY_REQUIRED.includes(m.type) && !m.expires_at) throw fail('SEM_VALIDADE', `${DOC_TYPES[m.type]}: informe a validade (é ela que gera o alerta)${m.type === 'aso' ? ' — ou a data de emissão e a periodicidade do ASO no cargo do colaborador' : ''}`);
  if (m.issued_at && m.expires_at && m.expires_at < m.issued_at) throw fail('VALIDADE', 'A validade não pode ser antes da emissão');
  return v;
}
export function addDocument(cid, actor, empId, b = {}, file = null) {
  const u = manager(actor);
  const e = empRow(cid, empId, sc(actor, cid));
  const v = cleanDoc(b, {}, asoMonthsOf(e));
  const f = storeFile(file, 'doc');
  const t = now();
  const cols = { company_id: cid, employee_id: e.id, ...v, ...(f || {}), created_by: u.id, created_at: t, updated_at: t };
  const keys = Object.keys(cols);
  const id = Number(db.prepare(`INSERT INTO hr_documents (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
  log(e.id, u.id, `📎 Documento: ${DOC_TYPES[v.type]}${v.expires_at ? ` · validade ${brDate(v.expires_at)}` : ''}${f ? ' · com arquivo' : ''}`);
  audit(cid, who(u), 'rh.documento_incluido', 'hr_document', id, { tipo: v.type, validade: v.expires_at ?? null, arquivo: !!f });
  return docShape(docRow(cid, id));
}
export function updateDocument(cid, actor, docId, b = {}, file = null) {
  const u = manager(actor);
  const x = docRow(cid, docId, sc(actor, cid));
  if (x.archived_at) throw fail('ARQUIVADO', 'Documento arquivado', 409);
  const v = cleanDoc(b, x, asoMonthsOf(db.prepare('SELECT * FROM hr_employees WHERE id = ?').get(x.employee_id)));
  const f = storeFile(file, 'doc');
  if (f) Object.assign(v, f); // o arquivo anterior fica guardado no disco (nada é apagado)
  const changed = Object.keys(v).filter((k) => x[k] !== v[k]);
  if (changed.length) {
    db.prepare(`UPDATE hr_documents SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k]), now(), x.id);
    log(x.employee_id, u.id, `📎 Documento alterado: ${DOC_TYPES[v.type || x.type]}${f ? ' (arquivo novo)' : ''}`);
    audit(cid, who(u), 'rh.documento_alterado', 'hr_document', x.id, { campos: changed.filter((k) => !['file', 'file_name', 'mime', 'size'].includes(k)), arquivo_novo: !!f });
  }
  return docShape(docRow(cid, x.id));
}
/** Arquivar (não apaga: sai das listas e dos alertas; linha e arquivo continuam guardados). */
export function archiveDocument(cid, actor, docId, b = {}) {
  const u = manager(actor);
  const x = docRow(cid, docId, sc(actor, cid));
  if (x.archived_at) return docShape(x);
  db.prepare('UPDATE hr_documents SET archived_at = ?, archived_by = ?, updated_at = ? WHERE id = ?').run(now(), u.id, now(), x.id);
  log(x.employee_id, u.id, `🗄️ Documento arquivado: ${DOC_TYPES[x.type]}${txt(b.reason, 200) ? ` · ${txt(b.reason, 200)}` : ''}`);
  audit(cid, who(u), 'rh.documento_arquivado', 'hr_document', x.id, { tipo: x.type });
  return docShape(docRow(cid, x.id));
}
export function readDocumentFile(cid, actor, docId) {
  const u = manager(actor);
  const x = docRow(cid, docId, sc(actor, cid));
  if (!x.file) throw fail('NAO_ENCONTRADO', 'Este documento não tem arquivo', 404);
  const buffer = readStored(x.file);
  audit(cid, who(u), 'rh.documento_baixado', 'hr_document', x.id, null);
  return { buffer, name: x.file_name, mime: x.mime };
}
/** Documentos de colaboradores ATIVOS vencidos ou vencendo em até `days` dias (sem checar permissão: uso interno). */
export function documentsExpiring(cid, days = EXPIRING_DAYS, scope = null) {
  const day = today();
  const limit = addDays(day, Math.max(0, Math.min(365, Number(days) || 0)));
  const uc = unitClause(scope, 'e.unit_id');
  return db.prepare(`SELECT d.*, e.name AS employee_name, e.role_title, e.phone FROM hr_documents d JOIN hr_employees e ON e.id = d.employee_id
    WHERE d.company_id = ? AND e.company_id = d.company_id AND e.status = 'ativo' AND d.archived_at IS NULL AND d.expires_at IS NOT NULL AND d.expires_at <= ?${uc.sql}
    ORDER BY d.expires_at, d.id`).all(cid, limit, ...uc.args).map((x) => ({ ...docShape(x, day), status: x.expires_at < day ? 'vencido' : 'vencendo' }));
}
export function expiringDocuments(cid, actor, days) { manager(actor); return documentsExpiring(cid, days, sc(actor, cid)); }

// ========================================================================== FÉRIAS E AFASTAMENTOS
const leavesOf = (empId) => pq('SELECT * FROM hr_leaves WHERE employee_id = ? ORDER BY start_date, id').all(empId);
function leaveShape(l, actor) {
  const out = { ...l, kind_label: LEAVE_KINDS[l.kind] || l.kind, status_label: LEAVE_STATUS[l.status] || l.status, has_file: !!l.file };
  delete out.file;
  if (l.legal_warnings) { try { out.legal_warnings = JSON.parse(l.legal_warnings); } catch { out.legal_warnings = []; } } // 079
  // atestado/afastamento: o motivo e o anexo podem ter dado de saúde — só para quem gerencia o RH
  if (!can(actor, 'rh.gerenciar') && l.kind !== 'ferias') { out.note = null; out.file_name = null; out.has_file = false; }
  return out;
}

/** Direito de férias pelas faltas não justificadas no período aquisitivo (art. 130 da CLT). */
export function entitlementFor(absences) {
  if (absences <= 5) return 30;
  if (absences <= 14) return 24;
  if (absences <= 23) return 18;
  if (absences <= 32) return 12;
  return 0;
}
const overlapDays = (a1, a2, b1, b2) => { const s = a1 > b1 ? a1 : b1; const e = a2 < b2 ? a2 : b2; return s > e ? 0 : daysBetween(s, e); };

/**
 * Períodos aquisitivos (12 meses a partir da admissão). Função pura, exportada para os testes.
 * emp: { bond, admission_date, termination_date, contract_end_date }, leaves: linhas de hr_leaves,
 * info (079): linhas de hr_vacation_periods (faltas informadas e requerimento do abono por período).
 *  CLT: direito pelo art. 130 (faltas NÃO justificadas: as lançadas como "falta" ou, se o RH informar, o número
 *    informado); concessivo de 12 meses (art. 134); vencida = pagamento em dobro (art. 137); abono de até 1/3 dos
 *    dias de direito (art. 143), requerido até 15 dias antes do fim do aquisitivo (§1º); avisos do art. 133.
 *  Estágio (Lei 11.788/2008 art. 13): recesso de 30 dias por ano; proporcional quando o estágio dura menos de
 *    1 ano (§2º: término previsto do TCE ou desligamento antes de completar o ano); sem 1/3, sem abono, sem dobra.
 */
export function vacationPeriods(emp, leaves = [], day = today(), info = []) {
  if (!VACATION_BONDS.includes(emp.bond) || !emp.admission_date) return [];
  const clt = emp.bond === 'clt';
  const stop = emp.termination_date || null;
  const cap = clt ? null : [stop, emp.contract_end_date || null].filter(Boolean).sort()[0] || null; // estágio: fim do contrato
  const out = [];
  // 104: depois de férias coletivas de quem tinha menos de 12 meses, o período aquisitivo recomeça (CLT art. 140)
  const anchor = clt && emp.vacation_anchor_date && emp.vacation_anchor_date > emp.admission_date ? emp.vacation_anchor_date : emp.admission_date;
  for (let i = 0; i < 80; i++) {
    const start = addYears(anchor, i);
    if (start > day || (stop && start > stop) || (cap && start > cap)) break;
    const end = addDays(addYears(anchor, i + 1), -1);
    const inf = info.find((x) => x.period_start === start) || {};
    const partial = !clt && cap && cap < end;                    // estágio que termina antes de completar o ano
    let complete = end < day && (!stop || stop >= end);
    let entitled; let absences = 0; let absencesRegistered = 0;
    if (clt) {
      absencesRegistered = leaves.filter((l) => l.kind === 'falta' && l.status === 'registrado').reduce((s, l) => s + overlapDays(l.start_date, l.end_date, start, end), 0);
      absences = inf.absences != null ? Number(inf.absences) : absencesRegistered;
      entitled = entitlementFor(absences);
    } else if (partial) {
      entitled = internProportional(start, cap);
    } else entitled = 30;
    // estágio com término previsto: o recesso proporcional é gozado ANTES do fim do contrato
    const schedulable = clt ? complete : (complete || (partial && !stop));
    const deadline = clt ? addDays(addYears(anchor, i + 2), -1) : (cap || null);
    const mine = leaves.filter((l) => l.kind === 'ferias' && l.period_start === start);
    const take = (l) => l.days + (Number(l.abono_days) || 0);
    const used = mine.filter((l) => l.status === 'aprovada').reduce((s, l) => s + take(l), 0);
    const scheduled = mine.filter((l) => l.status === 'solicitada').reduce((s, l) => s + take(l), 0);
    const pieces = mine.filter((l) => ['aprovada', 'solicitada'].includes(l.status));
    const remaining = Math.max(0, entitled - used);
    let status;
    if (!schedulable) status = stop && stop < end ? 'interrompido' : 'em_aquisicao';
    else if (entitled === 0) status = 'sem_direito';
    else if (remaining <= 0) status = 'gozada';
    else if (deadline && deadline < day) status = clt ? 'vencida' : 'nao_gozado';
    else if (deadline && deadline <= addDays(day, VACATION_WARN_DAYS)) status = 'vencendo';
    else status = 'disponivel';
    const warnings = [];
    if (clt) {
      // art. 133: só aviso (quem decide é o RH com a contabilidade)
      const afast = leaves.filter((l) => l.kind === 'afastamento' && l.status === 'registrado').reduce((s, l) => s + overlapDays(l.start_date, l.end_date, start, end), 0);
      const lic = leaves.filter((l) => l.kind === 'licenca' && l.status === 'registrado').reduce((s, l) => s + overlapDays(l.start_date, l.end_date, start, end), 0);
      if (afast > 180) warnings.push(`${afast} dias de afastamento neste período: se foram auxílio do INSS por acidente ou doença por mais de 6 meses, o empregado pode ter perdido o direito a estas férias (CLT art. 133, IV). Confirme com a contabilidade — o sistema não aplica sozinho.`);
      if (lic > 30) warnings.push(`${lic} dias de licença neste período: licença remunerada por mais de 30 dias pode tirar o direito a estas férias (CLT art. 133, II; licença-maternidade não entra). Confirme com a contabilidade.`);
      if (status === 'vencida') warnings.push(`Período concessivo terminou em ${brDate(deadline)} com ${remaining} dia(s) sem gozar: pagamento em dobro (CLT art. 137).`);
      if (absences > 32) warnings.push(`${absences} faltas não justificadas: sem direito a férias deste período (CLT art. 130).`);
    } else if (status === 'nao_gozado') warnings.push('O estágio terminou com recesso não gozado. A Lei 11.788 não prevê pagamento em dobro; confirme com a contabilidade como acertar.');
    if (!clt && partial) warnings.push(`Recesso proporcional: o estágio termina em ${brDate(cap)}, antes de completar 1 ano (Lei 11.788 art. 13 §2º).`);
    out.push({
      start, end, deadline, complete, schedulable, legal: clt ? 'clt' : 'estagio', partial: !!partial,
      absences, absences_registered: absencesRegistered, absences_informed: inf.absences ?? null,
      entitled, used, scheduled, balance: Math.max(0, entitled - used - scheduled), remaining, status, status_label: PERIOD_STATUS[status],
      pieces: pieces.length, has_main_piece: pieces.some((l) => l.days >= CLT_MAIN_PIECE),
      abono_max: clt ? Math.floor(entitled / 3) : 0, abono_used: pieces.reduce((s, l) => s + (Number(l.abono_days) || 0), 0),
      abono_request_deadline: clt ? addDays(end, -ABONO_REQUEST_DAYS) : null, abono_requested_on: inf.abono_requested_on || null,
      info_note: inf.note || null, warnings,
    });
  }
  return out;
}
/** Recesso proporcional do estágio (Lei 11.788 art. 13 §2º): 30 dias × meses completos ÷ 12 (2,5 dias por mês, arredondado). */
export function internProportional(start, last) {
  let m = 0;
  while (m < 12 && addMonths(start, m + 1) <= addDays(last, 1)) m++;
  return Math.round((30 * m) / 12);
}

function leaveRow(cid, id, scope = null) {
  const l = db.prepare('SELECT * FROM hr_leaves WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!l || (scope && !unitInScope(scope, empUnit(l.employee_id)))) throw fail('NAO_ENCONTRADO', 'Registro não encontrado', 404);
  return l;
}
function range(b) {
  const start = dateOr(b.start_date, 'Início');
  if (!start) throw fail('SEM_DATA', 'Informe a data de início');
  let end = dateOr(b.end_date, 'Fim');
  if (!end && b.days !== undefined && b.days !== '') { const n = Math.round(Number(b.days)); if (!(n >= 1 && n <= 730)) throw fail('DIAS_INVALIDOS', 'Número de dias inválido'); end = addDays(start, n - 1); }
  if (!end) end = start;
  if (end < start) throw fail('DATA_INVALIDA', 'O fim não pode ser antes do início');
  const days = daysBetween(start, end);
  if (days > 730) throw fail('DIAS_INVALIDOS', 'Período longo demais');
  return { start, end, days };
}

const WEEKDAY_NAMES = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
/** Feriados para as férias (art. 134 §3º): os nacionais do ponto + os estaduais/municipais cadastrados nas regras de jornada. */
function holidayLookup(cid) {
  const local = new Map((hourRules(cid).holidays || []).map((h) => [h.date, h.name]));
  const years = new Map();
  return (iso) => {
    const y = Number(iso.slice(0, 4));
    if (!years.has(y)) years.set(y, laborHolidays(y));
    return years.get(y).get(iso) || local.get(iso) || null;
  };
}
/**
 * CLT art. 134 §3º: é vedado o início das férias nos 2 dias que antecedem feriado ou dia de repouso semanal
 * remunerado (DSR; domingo por padrão, ajustável nas regras de jornada). Devolve o motivo ou null.
 */
export function startBlockReason(start, holiday = () => null, dsrWeekday = 0) {
  for (const k of [1, 2]) {
    const d = addDays(start, k);
    if (weekday(d) === Number(dsrWeekday)) return `${brDate(d)} é dia de repouso semanal remunerado (${WEEKDAY_NAMES[weekday(d)]})`;
    const h = holiday(d);
    if (h) return `${brDate(d)} é feriado (${h})`;
  }
  return null;
}
/** Estimativa do pagamento (CLT art. 145 e CF art. 7º XVII). Só para quem vê o salário. NÃO é o cálculo oficial. */
export function vacationEstimate(emp, { start, days, abono = 0 }) {
  const clt = emp.bond === 'clt';
  const out = { pay_by: clt ? addDays(start, -VACATION_PAY_DAYS_BEFORE) : null, note: ESTIMATE_NOTE, estimate: true };
  if (!emp.salary_cents) return { ...out, sem_salario: true };
  const daily = emp.salary_cents / 30;
  const ferias = Math.round(daily * days);
  const terco = clt ? Math.round(ferias / 3) : 0;                 // estágio: sem 1/3
  const abonoV = clt ? Math.round(daily * abono) : 0;
  const abonoTerco = clt ? Math.round(abonoV / 3) : 0;            // 1/3 sobre o abono: praxe — conferir com a contabilidade
  return { ...out, base_cents: emp.salary_cents, ferias_cents: ferias, terco_cents: terco, abono_cents: abonoV, abono_terco_cents: abonoTerco, total_cents: ferias + terco + abonoV + abonoTerco };
}

/**
 * Confere um pedido de férias contra a lei. Função pura (exportada para os testes).
 * Devolve { errors: [{code, message, soft}], warnings: [texto], late_days, pay_by }.
 * soft = pode seguir com justificativa registrada (aviso de 30 dias, art. 135).
 */
export function checkVacation({ emp, period: p, prior = [], start, end, days, abono = 0, noticeDate, agreed = false, justification = null, holiday = () => null, dsrWeekday = 0, day = today() }) {
  const errors = []; const warnings = [];
  const err = (code, message, soft = false) => errors.push({ code, message, soft });
  const clt = emp.bond === 'clt';
  if (!clt) {
    // ESTÁGIO — Lei 11.788/2008 art. 13 (as regras de fracionamento, aviso e abono da CLT não se aplicam)
    if (abono > 0) err('SEM_ABONO', 'Estágio não tem abono pecuniário nem 1/3: o recesso é da Lei 11.788/2008 (art. 13), não da CLT.');
    if (days + abono > p.balance) err('SEM_SALDO', `Saldo do período ${brDate(p.start)}–${brDate(p.end)}: ${p.balance} dia(s)`);
    if (p.deadline && end > p.deadline) err('FORA_DO_CONTRATO', `O recesso precisa terminar até ${brDate(p.deadline)}, fim previsto do estágio (Lei 11.788 art. 13).`);
    warnings.push('Recesso do estágio: preferencialmente nas férias escolares; remunerado quando houver bolsa (Lei 11.788 art. 13 e §1º). Sem 1/3 e sem abono.');
    return { errors, warnings, late_days: 0, pay_by: null };
  }
  // ---- CLT
  if (days < CLT_MIN_PIECE) err('DIAS_INVALIDOS', `Cada período de férias tem no mínimo ${CLT_MIN_PIECE} dias corridos (CLT art. 134 §1º)`);
  if (!Number.isInteger(abono) || abono < 0) err('ABONO_INVALIDO', 'Abono: informe um número inteiro de dias');
  const abonoFree = p.abono_max - p.abono_used;
  if (abono > 0 && abono > abonoFree) err('ABONO_MAXIMO', `Abono pecuniário de no máximo 1/3 dos dias de direito (CLT art. 143): ${p.abono_max} dia(s) neste período${p.abono_used ? `, ${p.abono_used} já usado(s)` : ''}.`);
  if (days + abono > p.balance) err('SEM_SALDO', `Saldo do período ${brDate(p.start)}–${brDate(p.end)}: ${p.balance} dia(s)${abono ? ` (pedido: ${days} de férias + ${abono} de abono)` : ''}`);
  if (abono > 0) {
    const req = p.abono_requested_on;
    if (!req) warnings.push(`Abono: registre a data em que o empregado o requereu. Pela CLT (art. 143 §1º) o pedido é feito até ${brDate(p.abono_request_deadline)}; depois disso, a conversão depende da concordância da empresa.`);
    else if (req > p.abono_request_deadline) warnings.push(`Abono requerido em ${brDate(req)}, depois do prazo de ${brDate(p.abono_request_deadline)} (CLT art. 143 §1º): a conversão depende da concordância da empresa.`);
  }
  // fracionamento (art. 134 §1º): até 3 períodos, um ≥ 14 dias e os demais ≥ 5, com a concordância do empregado
  const rest = p.balance - days - abono;
  const count = prior.length + 1;
  const split = prior.length > 0 || rest > 0;
  if (split && errors.every((x) => x.code !== 'SEM_SALDO')) {
    const has14 = prior.some((l) => l.days >= CLT_MAIN_PIECE) || days >= CLT_MAIN_PIECE;
    if (count > CLT_MAX_PIECES) err('FRACIONAMENTO', `As férias de um período aquisitivo podem ser divididas em no máximo ${CLT_MAX_PIECES} partes (CLT art. 134 §1º); este período já tem ${prior.length}.`);
    else if (rest > 0 && count >= CLT_MAX_PIECES) err('FRACIONAMENTO', `Esta seria a ${count}ª parte e ainda sobrariam ${rest} dia(s): no máximo ${CLT_MAX_PIECES} partes (CLT art. 134 §1º). Use todo o saldo nesta parte (ou converta em abono, se couber).`);
    else if (rest > 0 && rest < CLT_MIN_PIECE) err('FRACIONAMENTO', `Sobrariam ${rest} dia(s): cada parte tem no mínimo ${CLT_MIN_PIECE} dias corridos (CLT art. 134 §1º).`);
    else if (!has14 && rest < CLT_MAIN_PIECE) err('FRACIONAMENTO', `Ao dividir as férias, uma das partes precisa ter no mínimo ${CLT_MAIN_PIECE} dias corridos (CLT art. 134 §1º).`);
    if (!agreed) err('CONCORDANCIA', 'Férias divididas: marque que o empregado concordou com o fracionamento (CLT art. 134 §1º).');
  }
  // início vedado (art. 134 §3º)
  const block = startBlockReason(start, holiday, dsrWeekday);
  if (block) err('INICIO_VEDADO', `As férias não podem começar nos 2 dias que antecedem feriado ou dia de repouso semanal remunerado (CLT art. 134 §3º): ${block}. Escolha outro dia de início.`);
  // aviso com 30 dias (art. 135) — bloqueio suave: segue com justificativa registrada
  const notice = noticeDate || day;
  if (notice > start) err('AVISO_DATA', 'A data do aviso ao empregado não pode ser depois do início das férias');
  else {
    const ahead = daysBetween(notice, start) - 1;
    if (ahead < VACATION_NOTICE_DAYS) {
      if (!justification) err('AVISO_30_DIAS', `O empregado deve ser avisado por escrito com no mínimo ${VACATION_NOTICE_DAYS} dias de antecedência (CLT art. 135): o aviso de ${brDate(notice)} dá só ${ahead} dia(s). Para seguir mesmo assim, registre a justificativa (ex.: pedido do próprio empregado).`, true);
      else warnings.push(`Aviso com ${ahead} dia(s) de antecedência, menos que os ${VACATION_NOTICE_DAYS} do art. 135 da CLT. Justificativa registrada: ${justification}`);
    }
  }
  // concessivo (arts. 134 e 137)
  const lateDays = p.deadline && end > p.deadline ? daysBetween(start > p.deadline ? start : addDays(p.deadline, 1), end) : 0;
  if (lateDays) warnings.push(`${lateDays} dia(s) depois do fim do período concessivo (${brDate(p.deadline)}): pagamento em dobro desses dias (CLT art. 137; Súmula 81 do TST).`);
  const payBy = addDays(start, -VACATION_PAY_DAYS_BEFORE);
  warnings.push(`Pagamento das férias${abono ? ' e do abono' : ''}, com 1/3 constitucional, até ${brDate(payBy)} (CLT art. 145; CF art. 7º XVII).`);
  for (const w of p.warnings || []) if (/art\. 133/.test(w)) warnings.push(w);
  return { errors, warnings, late_days: lateDays, pay_by: payBy };
}

/** O que a tela mostra sobre as férias do vínculo (079). PJ, autônomo e temporário: texto em vez de cálculo. */
export function vacationInfo(cid, e) {
  const dsr = hourRules(cid).dsr_weekday ?? 0;
  if (e.bond === 'clt') return { applies: true, legal: 'clt', dsr_weekday: dsr, dsr_label: WEEKDAY_NAMES[dsr], refs: ['art130', 'art133', 'art134', 'art134p1', 'art134p3', 'art135', 'art137', 'art143', 'art145', 'cf7', 'coletivas'].map((k) => VACATION_REFS[k]), estimate_note: ESTIMATE_NOTE };
  if (e.bond === 'estagio') return { applies: true, legal: 'estagio', refs: [VACATION_REFS.estagio], contract_end_date: e.contract_end_date || null, estimate_note: ESTIMATE_NOTE };
  return { applies: false, legal: null, text: NO_VACATION_TEXT[e.bond] || `Vínculo ${BONDS[e.bond] || e.bond}: sem férias no sistema.` };
}

const periodInfo = (empId) => pq('SELECT * FROM hr_vacation_periods WHERE employee_id = ?').all(empId);
const periodsOf = (e, leaves = leavesOf(e.id)) => vacationPeriods(e, leaves, today(), periodInfo(e.id));

/** Lê e confere um pedido de férias (sem gravar). Usado pela programação e pela conferência na tela. */
function prepareVacation(cid, actor, e, b) {
  if (!VACATION_BONDS.includes(e.bond)) throw fail('SEM_FERIAS', NO_VACATION_TEXT[e.bond] || `Vínculo ${BONDS[e.bond]}: sem férias no sistema (só CLT e estágio)`);
  const { start, end, days } = range(b);
  if (e.bond === 'clt' && days < CLT_MIN_PIECE) throw fail('DIAS_INVALIDOS', `Cada período de férias tem no mínimo ${CLT_MIN_PIECE} dias corridos (CLT art. 134 §1º)`);
  const abono = b.abono_days === undefined || b.abono_days === '' || b.abono_days == null ? 0 : Number(b.abono_days);
  if (!Number.isInteger(abono) || abono < 0 || abono > 30) throw fail('ABONO_INVALIDO', 'Abono: informe um número inteiro de dias');
  const abonoReq = dateOr(b.abono_requested_on, 'Data do requerimento do abono');
  const noticeDate = dateOr(b.notice_date, 'Data do aviso ao empregado');
  const leaves = leavesOf(e.id);
  const periods = periodsOf(e, leaves);
  const p0 = b.period_start ? periods.find((x) => x.start === b.period_start) : periods.find((x) => x.schedulable && x.balance > 0);
  if (!p0) throw fail('SEM_PERIODO', b.period_start ? 'Período aquisitivo não encontrado' : 'Não há período aquisitivo completo com saldo de férias');
  if (!p0.schedulable) throw fail('PERIODO_INCOMPLETO', `O período aquisitivo ${brDate(p0.start)}–${brDate(p0.end)} ainda não terminou`);
  const p = abonoReq ? { ...p0, abono_requested_on: abonoReq } : p0;
  if (days + abono > p.balance) throw fail('SEM_SALDO', `Saldo do período ${brDate(p.start)}–${brDate(p.end)}: ${p.balance} dia(s)${abono ? ` (pedido: ${days} de férias + ${abono} de abono)` : ''}`);
  const clash = db.prepare("SELECT start_date, end_date FROM hr_leaves WHERE employee_id = ? AND kind = 'ferias' AND status IN ('solicitada','aprovada') AND start_date <= ? AND end_date >= ?").get(e.id, end, start);
  if (clash) throw fail('CONFLITO', `Já há férias de ${brDate(clash.start_date)} a ${brDate(clash.end_date)} neste intervalo`, 409);
  const prior = leaves.filter((l) => l.kind === 'ferias' && l.period_start === p.start && ['solicitada', 'aprovada'].includes(l.status));
  const justification = txt(b.notice_justification, 500);
  const chk = checkVacation({ emp: e, period: p, prior, start, end, days, abono, noticeDate, agreed: truthy(b.employee_agreed), justification, holiday: holidayLookup(cid), dsrWeekday: hourRules(cid).dsr_weekday ?? 0 });
  const estimate = can(actor, 'rh.gerenciar') ? vacationEstimate(e, { start, days, abono }) : null;
  return { start, end, days, abono, abonoReq, noticeDate: noticeDate || today(), justification, p, chk, estimate };
}

/** Conferir um pedido de férias sem gravar (para a tela mostrar erros, alertas, prazos e a estimativa). */
export function checkVacationRequest(cid, actor, empId, b = {}) {
  manager(actor);
  const e = empRow(cid, empId, sc(actor, cid));
  const r = prepareVacation(cid, actor, e, b);
  return { ok: !r.chk.errors.length, errors: r.chk.errors, warnings: r.chk.warnings, late_days: r.chk.late_days, pay_by: r.chk.pay_by, end_date: r.end, days: r.days, abono_days: r.abono, period: r.p, estimate: r.estimate };
}

/** Programar férias (rh.gerenciar). Fica "aguardando aprovação" até uma pessoa com rh.aprovar_ferias aprovar. */
export function requestVacation(cid, actor, empId, b = {}) {
  const u = manager(actor);
  const e = empRow(cid, empId, sc(actor, cid));
  if (e.status !== 'ativo') throw fail('SITUACAO_INVALIDA', 'Colaborador desligado', 409);
  const r = prepareVacation(cid, actor, e, b);
  assertMonthOpen(cid, e.id, r.start, r.end, 'as férias'); // 104
  const first = r.chk.errors[0];
  if (first) throw Object.assign(fail(first.code, first.message), { soft: first.soft });
  const { start, end, days, abono, p } = r;
  const t = now();
  if (r.abonoReq) savePeriodRow(cid, e.id, p.start, { abono_requested_on: r.abonoReq }, u.id);
  const id = Number(db.prepare(`INSERT INTO hr_leaves (company_id, employee_id, kind, start_date, end_date, days, period_start, status, note, abono_days, notice_date, notice_justification, employee_agreed, legal_warnings, created_by, created_at, updated_at)
    VALUES (?, ?, 'ferias', ?, ?, ?, ?, 'solicitada', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, e.id, start, end, days, p.start, longTxt(b.note, 1000), abono, r.noticeDate, r.justification,
    truthy(b.employee_agreed) ? 1 : 0, JSON.stringify(r.chk.warnings), u.id, t, t).lastInsertRowid);
  const late = r.chk.late_days > 0;
  const kind = e.bond === 'estagio' ? 'Recesso de estágio programado' : 'Férias programadas';
  log(e.id, u.id, `🏖️ ${kind}: ${brDate(start)} a ${brDate(end)} (${days} dias${abono ? ` + ${abono} de abono pecuniário` : ''}) do período ${brDate(p.start)}–${brDate(p.end)} · aviso em ${brDate(r.noticeDate)}${r.justification ? ` (menos de 30 dias — justificativa: ${r.justification})` : ''} · aguardando aprovação${late ? ` · ATENÇÃO: ${r.chk.late_days} dia(s) fora do período concessivo (art. 137 da CLT: pagamento em dobro)` : ''}`);
  audit(cid, who(u), 'rh.ferias_programadas', 'hr_leave', id, { employee_id: e.id, dias: days, abono, periodo: p.start, aviso_curto: !!r.justification });
  return { ...leaveShape(leaveRow(cid, id), actor), late, late_days: r.chk.late_days, warnings: r.chk.warnings, pay_by: r.chk.pay_by, estimate: r.estimate };
}

function savePeriodRow(cid, empId, start, v, userId) {
  const cur = db.prepare('SELECT * FROM hr_vacation_periods WHERE employee_id = ? AND period_start = ?').get(empId, start);
  const row = { absences: cur?.absences ?? null, abono_requested_on: cur?.abono_requested_on ?? null, note: cur?.note ?? null, ...v };
  db.prepare(`INSERT INTO hr_vacation_periods (company_id, employee_id, period_start, absences, abono_requested_on, note, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(employee_id, period_start) DO UPDATE SET absences = excluded.absences, abono_requested_on = excluded.abono_requested_on, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(cid, empId, start, row.absences, row.abono_requested_on, row.note, userId, now());
}
/**
 * Dados do período aquisitivo informados pelo RH (rh.gerenciar): faltas NÃO justificadas do período (art. 130;
 * vazio = usar as faltas lançadas), data do requerimento do abono (art. 143 §1º) e observação.
 */
export function savePeriodInfo(cid, actor, empId, b = {}) {
  const u = manager(actor);
  const e = empRow(cid, empId, sc(actor, cid));
  if (e.bond !== 'clt') throw fail('SEM_FERIAS', e.bond === 'estagio' ? 'Estágio: o recesso não depende de faltas e não tem abono (Lei 11.788 art. 13)' : (NO_VACATION_TEXT[e.bond] || 'Sem férias no sistema'));
  const p = periodsOf(e).find((x) => x.start === b.period_start);
  if (!p) throw fail('SEM_PERIODO', 'Período aquisitivo não encontrado');
  const v = {};
  if (b.absences !== undefined) {
    if (b.absences === '' || b.absences == null) v.absences = null;
    else { const n = Number(b.absences); if (!Number.isInteger(n) || n < 0 || n > 366) throw fail('FALTAS_INVALIDAS', 'Faltas: número inteiro de 0 a 366'); v.absences = n; }
  }
  if (b.abono_requested_on !== undefined) v.abono_requested_on = dateOr(b.abono_requested_on, 'Data do requerimento do abono');
  if (b.note !== undefined) v.note = longTxt(b.note, 500);
  savePeriodRow(cid, e.id, p.start, v, u.id);
  const parts = [];
  if ('absences' in v) parts.push(v.absences == null ? 'faltas: usar as lançadas' : `faltas não justificadas informadas: ${v.absences}`);
  if ('abono_requested_on' in v) parts.push(v.abono_requested_on ? `abono requerido em ${brDate(v.abono_requested_on)}` : 'sem requerimento de abono');
  log(e.id, u.id, `🏖️ Período ${brDate(p.start)}–${brDate(p.end)}: ${parts.join(' · ') || 'observação atualizada'}`);
  audit(cid, who(u), 'rh.ferias_periodo', 'hr_employee', e.id, { periodo: p.start, campos: Object.keys(v) });
  return employeeDetail(cid, actor, e.id);
}

/** Aprovar férias: só pessoa com rh.aprovar_ferias (nunca o Lion). Guarda quem e quando. Confere o saldo de novo. */
export function approveVacation(cid, actor, leaveId, b = {}) {
  const u = approver(actor);
  const l = leaveRow(cid, leaveId, sc(actor, cid));
  if (l.kind !== 'ferias' || l.status !== 'solicitada') throw fail('SITUACAO_INVALIDA', 'Só férias aguardando aprovação podem ser aprovadas', 409);
  assertMonthOpen(cid, l.employee_id, l.start_date, l.end_date, 'as férias'); // 104
  if (b.updated_at !== undefined && b.updated_at !== null && b.updated_at !== '' && Number(b.updated_at) !== l.updated_at) throw fail('MUDOU', 'O pedido mudou depois que você abriu. Confira e aprove de novo.', 409);
  const e = empRow(cid, l.employee_id);
  // 120 (teste ponta a ponta): segregação — o colaborador ligado a este usuário não aprova as próprias férias (o administrador pode)
  if (e.user_id && Number(e.user_id) === Number(u.id) && !isAdmin(actor)) throw fail('PROPRIAS_FERIAS', 'Ninguém aprova as próprias férias: peça a outra pessoa com "Aprova férias"', 403);
  const p = periodsOf(e, leavesOf(e.id).filter((x) => x.id !== l.id)).find((x) => x.start === l.period_start);
  if (!p || l.days + (l.abono_days || 0) > p.balance) throw fail('SEM_SALDO', 'O período não tem mais saldo para estas férias', 409);
  const t = now();
  db.prepare("UPDATE hr_leaves SET status = 'aprovada', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?").run(u.id, t, t, l.id);
  log(e.id, u.id, `✅ Férias aprovadas por ${u.name || `usuário ${u.id}`}: ${brDate(l.start_date)} a ${brDate(l.end_date)} (${l.days} dias)${txt(b.note, 200) ? ` · ${txt(b.note, 200)}` : ''}`);
  audit(cid, who(u), 'rh.ferias_aprovadas', 'hr_leave', l.id, { employee_id: e.id, dias: l.days });
  return leaveShape(leaveRow(cid, l.id), actor);
}
export function rejectVacation(cid, actor, leaveId, b = {}) {
  const u = approver(actor);
  const l = leaveRow(cid, leaveId, sc(actor, cid));
  if (l.kind !== 'ferias' || l.status !== 'solicitada') throw fail('SITUACAO_INVALIDA', 'Só férias aguardando aprovação podem ser recusadas', 409);
  assertMonthOpen(cid, l.employee_id, l.start_date, l.end_date, 'as férias'); // 104
  const reason = txt(b.reason, 500);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo da recusa');
  const t = now();
  db.prepare("UPDATE hr_leaves SET status = 'recusada', rejected_by = ?, rejected_at = ?, reject_reason = ?, updated_at = ? WHERE id = ?").run(u.id, t, reason, t, l.id);
  log(l.employee_id, u.id, `❌ Férias recusadas (${brDate(l.start_date)} a ${brDate(l.end_date)}): ${reason}`);
  audit(cid, who(u), 'rh.ferias_recusadas', 'hr_leave', l.id, { reason });
  return leaveShape(leaveRow(cid, l.id), actor);
}
/** Cancelar (férias ou afastamento lançado errado). Nada é apagado: fica "cancelada" com motivo. */
export function cancelLeave(cid, actor, leaveId, b = {}) {
  const l = leaveRow(cid, leaveId, sc(actor, cid));
  // férias já aprovadas: só quem aprova cancela; o resto, quem gerencia o RH
  const u = l.kind === 'ferias' && l.status === 'aprovada' ? approver(actor) : manager(actor);
  if (['cancelada', 'recusada'].includes(l.status)) throw fail('SITUACAO_INVALIDA', 'Este registro já está encerrado', 409);
  assertMonthOpen(cid, l.employee_id, l.start_date, l.end_date, 'este afastamento'); // 104
  const reason = txt(b.reason, 500);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo do cancelamento');
  const t = now();
  db.prepare("UPDATE hr_leaves SET status = 'cancelada', canceled_by = ?, canceled_at = ?, cancel_reason = ?, updated_at = ? WHERE id = ?").run(u.id, t, reason, t, l.id);
  log(l.employee_id, u.id, `🚫 ${LEAVE_KINDS[l.kind]} cancelado(a) (${brDate(l.start_date)} a ${brDate(l.end_date)}): ${reason}`);
  audit(cid, who(u), 'rh.afastamento_cancelado', 'hr_leave', l.id, { kind: l.kind, reason });
  return leaveShape(leaveRow(cid, l.id), actor);
}

/** Afastamento, atestado, licença ou falta (rh.gerenciar), com anexo opcional cifrado. Não precisa de aprovação. */
export function addLeave(cid, actor, empId, b = {}, file = null) {
  const u = manager(actor);
  const e = empRow(cid, empId, sc(actor, cid));
  const kind = b.kind;
  if (!LEAVE_KINDS[kind] || kind === 'ferias') throw fail('TIPO', 'Escolha o tipo (atestado, afastamento, licença ou falta). Férias têm programação e aprovação próprias.');
  const { start, end, days } = range(b);
  if (start < e.admission_date) throw fail('DATA_INVALIDA', 'Data antes da admissão');
  assertMonthOpen(cid, e.id, start, end, 'os afastamentos'); // 104
  const f = storeFile(file, 'af');
  const t = now();
  const id = Number(db.prepare(`INSERT INTO hr_leaves (company_id, employee_id, kind, start_date, end_date, days, status, note, file, file_name, mime, size, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'registrado', ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, e.id, kind, start, end, days, longTxt(b.note, 1000), f?.file ?? null, f?.file_name ?? null, f?.mime ?? null, f?.size ?? null, u.id, t, t).lastInsertRowid);
  log(e.id, u.id, `${LEAVE_KINDS[kind]}: ${brDate(start)}${days > 1 ? ` a ${brDate(end)}` : ''} (${days} dia(s))${f ? ' · com anexo' : ''}`);
  audit(cid, who(u), 'rh.afastamento', 'hr_leave', id, { kind, dias: days, anexo: !!f });
  return leaveShape(leaveRow(cid, id), actor);
}
export function readLeaveFile(cid, actor, leaveId) {
  const u = manager(actor);
  const l = leaveRow(cid, leaveId, sc(actor, cid));
  if (!l.file) throw fail('NAO_ENCONTRADO', 'Sem anexo', 404);
  const buffer = readStored(l.file);
  audit(cid, who(u), 'rh.anexo_baixado', 'hr_leave', l.id, null);
  return { buffer, name: l.file_name, mime: l.mime };
}

export function listLeaves(cid, actor, { kind = '', status = '', from = '', to = '', employee_id = '' } = {}) {
  viewer(actor);
  const where = ['l.company_id = ?']; const args = [cid];
  const uc = unitClause(sc(actor, cid), 'e.unit_id');
  if (uc.sql) { where.push(uc.sql.replace(/^ AND /, '')); args.push(...uc.args); }
  if (LEAVE_KINDS[kind]) { where.push('l.kind = ?'); args.push(kind); }
  if (status === 'abertos') where.push("l.status IN ('solicitada','aprovada','registrado')");
  else if (LEAVE_STATUS[status]) { where.push('l.status = ?'); args.push(status); }
  const f = isoDate(from); const t = isoDate(to);
  if (f) { where.push('l.end_date >= ?'); args.push(f); }
  if (t) { where.push('l.start_date <= ?'); args.push(t); }
  if (employee_id) { where.push('l.employee_id = ?'); args.push(Number(employee_id)); }
  const rows = comTeto(`SELECT l.*, e.name AS employee_name, e.role_title, ua.name AS approved_by_name FROM hr_leaves l JOIN hr_employees e ON e.id = l.employee_id
    LEFT JOIN users ua ON ua.id = l.approved_by WHERE ${where.join(' AND ')}
    ORDER BY CASE l.status WHEN 'solicitada' THEN 0 ELSE 1 END, l.start_date DESC, l.id DESC`, args, 1000); // 219 (P-215a)
  return levarTeto(rows, rows.map((l) => leaveShape(l, actor)));
}

/** Períodos de férias vencendo ou vencidos dos colaboradores ativos (sem checar permissão: uso interno). */
export function vacationAlerts(cid, scope = null) {
  const out = [];
  const uc = unitClause(scope, 'unit_id');
  for (const e of db.prepare(`SELECT * FROM hr_employees WHERE company_id = ? AND status = 'ativo' AND bond IN (${VACATION_BONDS.map(() => '?').join(',')})${uc.sql} ORDER BY name`).all(cid, ...VACATION_BONDS, ...uc.args)) {
    for (const p of periodsOf(e)) if (['vencendo', 'vencida', 'nao_gozado'].includes(p.status)) out.push({ employee_id: e.id, employee_name: e.name, role_title: e.role_title, ...p });
  }
  return out.sort((a, b) => a.deadline.localeCompare(b.deadline));
}

// ========================================================================== PONTO
const norm = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function decodeText(buf) {
  let s = buf.toString('utf8');
  if (s.includes('�')) s = buf.toString('latin1');
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}
export function parseCsv(text) {
  const sep = separadorCsv(text); // 214 (P-209e)
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
/** Data da planilha: AAAA-MM-DD, DD/MM/AAAA, DD/MM/AA ou número de série do Excel. */
function sheetDate(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/^\d{4,5}(\.\d+)?$/.test(s)) { const n = Math.floor(Number(s)); if (n > 20000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10); }
  const short = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/.exec(s);
  if (short) return isoDate(`${short[1].padStart(2, '0')}/${short[2].padStart(2, '0')}/20${short[3]}`);
  const br = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(s);
  if (br) return isoDate(`${br[1].padStart(2, '0')}/${br[2].padStart(2, '0')}/${br[3]}`);
  return isoDate(s.slice(0, 10));
}
/** Horários de uma célula: "08:00", "8h00", "08:00 12:00 13:00 17:00" ou fração do dia do Excel (0,3333 = 08:00). */
function cellTimes(v) {
  const s = String(v ?? '').trim();
  if (!s) return [];
  if (/^0?[.,]\d+$/.test(s)) { const m = Math.round(Number(s.replace(',', '.')) * 1440); return m >= 0 && m < 1440 ? [`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`] : []; }
  const out = [];
  for (const m of s.matchAll(/(\d{1,2})\s*[:hH]\s*(\d{2})/g)) {
    const h = Number(m[1]); const mi = Number(m[2]);
    if (h < 24 && mi < 60) out.push(`${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`);
  }
  return out;
}
const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
/** Minutos trabalhados: pares entrada/saída em ordem; marcação sobrando = dia incompleto. */
export function workedMinutes(marks) {
  let total = 0;
  for (let i = 0; i + 1 < marks.length; i += 2) total += Math.max(0, toMin(marks[i + 1]) - toMin(marks[i]));
  return { minutes: total, incomplete: marks.length % 2 === 1 };
}
const PONTO_ID = { cpf: ['cpf'], registration: ['matricula', 'matr', 'mat', 'registro', 'cracha', 'codigo'], name: ['nome', 'colaborador', 'funcionario', 'empregado'], date: ['data', 'dia', 'date'] };
const TIME_HEADER = /(entrada|saida|marcac|marca|hora|batida|ponto|intervalo|^e ?\d$|^s ?\d$)/;

/** Lê as linhas (CSV ou XLSX já em matriz) do layout simples do ponto. Função pura, exportada para os testes. */
export function parsePontoRows(rows) {
  let start = -1; let map = null;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const h = (rows[i] || []).map(norm);
    const m = { times: [] };
    h.forEach((x, j) => {
      if (m.cpf === undefined && PONTO_ID.cpf.includes(x)) m.cpf = j;
      else if (m.registration === undefined && PONTO_ID.registration.includes(x)) m.registration = j;
      else if (m.name === undefined && PONTO_ID.name.includes(x)) m.name = j;
      else if (m.date === undefined && PONTO_ID.date.includes(x)) m.date = j;
      else if (x && TIME_HEADER.test(x)) m.times.push(j);
    });
    if (m.date !== undefined && (m.cpf !== undefined || m.registration !== undefined)) { start = i + 1; map = m; break; }
  }
  if (!map) throw fail('PONTO_INVALIDO', 'Não achei as colunas do ponto. A primeira linha precisa ter "CPF" (ou "Matrícula"), "Data" e as colunas de horário ("Entrada 1", "Saída 1"... ou "Marcações").');
  if (!map.times.length) map.times = (rows[start - 1] || []).map((_, j) => j).filter((j) => ![map.cpf, map.registration, map.name, map.date].includes(j));
  const entries = []; const errors = [];
  rows.slice(start).forEach((r, i) => {
    if (!r || r.every((c) => String(c ?? '').trim() === '')) return;
    const line = start + i + 1;
    const cpf = map.cpf !== undefined ? digits(r[map.cpf]).padStart(11, '0') : '';
    const registration = map.registration !== undefined ? txt(r[map.registration], 30) : null;
    const date = sheetDate(r[map.date]);
    if (!date) { if (errors.length < 50) errors.push(`linha ${line}: data inválida`); return; }
    if ((!cpf || cpf === '00000000000') && !registration) { if (errors.length < 50) errors.push(`linha ${line}: sem CPF nem matrícula`); return; }
    const marks = map.times.flatMap((j) => cellTimes(r[j]));
    if (!marks.length) { if (errors.length < 50) errors.push(`linha ${line}: sem horários`); return; }
    entries.push({ line, cpf: cpf && cpf !== '00000000000' ? cpf : null, registration, name: map.name !== undefined ? txt(r[map.name], 120) : null, date, marks });
  });
  return { entries, errors };
}

/**
 * Importa o arquivo do ponto (CSV/XLSX). As marcações de cada colaborador/dia são UNIDAS com as que já estavam
 * gravadas: importar o mesmo arquivo de novo não duplica nada (conta como "sem mudança").
 */
export function importPonto(cid, actor, buffer, fileName = '') {
  const u = manager(actor);
  notRestricted(actor, cid); // 072
  if (!buffer?.length) throw fail('SEM_ARQUIVO', 'Envie o arquivo do ponto (CSV ou XLSX)');
  if (buffer.length > MAX_IMPORT) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 5 MB');
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b;
  let rows;
  try { rows = isZip || String(fileName).toLowerCase().endsWith('.xlsx') ? readXlsx(buffer) : parseCsv(decodeText(buffer)); } catch (err) { throw fail('PONTO_INVALIDO', `Não consegui ler o arquivo: ${err.message}`); }
  const { entries, errors } = parsePontoRows(rows);
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const before = db.prepare('SELECT created_at FROM hr_time_imports WHERE company_id = ? AND file_hash = ? ORDER BY id DESC LIMIT 1').get(cid, hash);
  const byCpf = db.prepare('SELECT id, name, admission_date FROM hr_employees WHERE company_id = ? AND cpf = ?');
  const byReg = db.prepare('SELECT id, name, admission_date FROM hr_employees WHERE company_id = ? AND registration = ?');
  const groups = new Map();
  for (const en of entries) {
    const e = (en.cpf && byCpf.get(cid, en.cpf)) || (en.registration && byReg.get(cid, en.registration));
    if (!e) { if (errors.length < 50) errors.push(`linha ${en.line}: colaborador não encontrado (${en.cpf ? 'CPF' : 'matrícula'} ${en.cpf ? `***${en.cpf.slice(-4)}` : en.registration})`); continue; }
    if (closedMonthsFor(cid, e.id, en.date, en.date).length) { if (errors.length < 50) errors.push(`linha ${en.line}: ${en.date.split('-').reverse().join('/')} está em mês do RH fechado (${e.name}) — não importado; reabra o mês para corrigir`); continue; } // 104
    const k = `${e.id}|${en.date}`;
    if (!groups.has(k)) groups.set(k, { employee_id: e.id, date: en.date, marks: new Set() });
    for (const m of en.marks) groups.get(k).marks.add(m);
  }
  const res = { rows: entries.length, created: 0, updated: 0, unchanged: 0, errors, already_imported_at: before?.created_at || null };
  const t = now();
  db.transaction(() => {
    const importId = Number(db.prepare('INSERT INTO hr_time_imports (company_id, file_name, file_hash, user_id, created_at) VALUES (?, ?, ?, ?, ?)').run(cid, txt(fileName, 120), hash, u.id, t).lastInsertRowid);
    res.import_id = importId;
    const get = db.prepare('SELECT id, marks FROM hr_time_marks WHERE employee_id = ? AND date = ?');
    for (const g of groups.values()) {
      const cur = get.get(g.employee_id, g.date);
      const old = cur ? JSON.parse(cur.marks) : [];
      const all = [...new Set([...old, ...g.marks])].sort();
      const w = workedMinutes(all);
      if (cur) {
        if (all.length === old.length) { res.unchanged += 1; continue; }
        db.prepare('UPDATE hr_time_marks SET marks = ?, worked_minutes = ?, incomplete = ?, import_id = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(all), w.minutes, w.incomplete ? 1 : 0, importId, t, cur.id);
        res.updated += 1;
      } else {
        db.prepare('INSERT INTO hr_time_marks (company_id, employee_id, date, marks, worked_minutes, incomplete, import_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(cid, g.employee_id, g.date, JSON.stringify(all), w.minutes, w.incomplete ? 1 : 0, importId, t, t);
        res.created += 1;
      }
    }
    db.prepare('UPDATE hr_time_imports SET rows = ?, created = ?, updated = ?, unchanged = ?, errors = ? WHERE id = ?').run(res.rows, res.created, res.updated, res.unchanged, errors.length ? JSON.stringify(errors) : null, importId);
  })();
  audit(cid, who(u), 'rh.ponto_importado', 'hr_time_import', res.import_id, { linhas: res.rows, novos: res.created, alterados: res.updated, sem_mudanca: res.unchanged, erros: errors.length });
  return res;
}

const monthOk = (m) => (/^\d{4}-\d{2}$/.test(String(m || '')) ? m : today().slice(0, 7));
const monthEnd = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };

/** Resumo do mês por colaborador: dias com marcação, horas, dias incompletos, faltas, atestados e férias. */
export function monthSummary(cid, actor, { mes = '', employee_id = '' } = {}) {
  manager(actor);
  const m = monthOk(mes); const from = `${m}-01`; const to = monthEnd(m);
  const where = ['e.company_id = ?']; const args = [cid];
  const uc = unitClause(sc(actor, cid), 'e.unit_id');
  if (uc.sql) { where.push(uc.sql.replace(/^ AND /, '')); args.push(...uc.args); }
  if (employee_id) { where.push('e.id = ?'); args.push(Number(employee_id)); }
  const emps = db.prepare(`SELECT e.id, e.company_id, e.name, e.registration, e.role_title, e.status, e.admission_date, e.termination_date, e.daily_minutes, e.weekly_minutes, e.work_days FROM hr_employees e WHERE ${where.join(' AND ')}
    AND e.admission_date <= ? AND (e.termination_date IS NULL OR e.termination_date >= ?) ORDER BY e.name`).all(...args, to, from);
  const marks = db.prepare('SELECT COUNT(*) AS dias, COALESCE(SUM(worked_minutes), 0) AS minutos, COALESCE(SUM(incomplete), 0) AS incompletos FROM hr_time_marks WHERE employee_id = ? AND date BETWEEN ? AND ?');
  const lv = db.prepare("SELECT kind, start_date, end_date FROM hr_leaves WHERE employee_id = ? AND status IN ('aprovada','registrado') AND start_date <= ? AND end_date >= ?");
  const rules = hourRules(cid); // 075
  const last = db.prepare('SELECT MAX(date) FROM hr_time_marks WHERE company_id = ?').pluck().get(cid);
  const list = emps.map((e) => {
    const x = marks.get(e.id, from, to);
    const t = computeMonth(e, m, rules, { last }).totais;
    const by = {};
    for (const l of lv.all(e.id, to, from)) by[l.kind] = (by[l.kind] || 0) + overlapDays(l.start_date, l.end_date, from, to);
    return { employee_id: e.id, name: e.name, registration: e.registration, role_title: e.role_title, status: e.status, dias_com_marcacao: x.dias, minutos: x.minutos, horas: `${Math.floor(x.minutos / 60)}h${String(x.minutos % 60).padStart(2, '0')}`, dias_incompletos: x.incompletos,
      faltas: by.falta || 0, faltas_justificadas: by.falta_justificada || 0, atestado: by.atestado || 0, afastamento: by.afastamento || 0, licenca: by.licenca || 0, ferias: by.ferias || 0,
      // 075: apuração pela jornada (sem jornada cadastrada, só horas e noturnas)
      sem_jornada: !e.daily_minutes, previsto_min: t.previsto, extras_min: t.extras, extras_util_min: t.extras_util, extras_domingo_feriado_min: t.extras_domingo_feriado,
      atrasos_min: t.atrasos, faltas_ponto: t.faltas_dias, faltas_min: t.faltas_min, noturnas_min: t.noturnas, saldo_min: t.saldo, dias_acima_limite: t.dias_acima_limite, pendentes: t.pendentes };
  });
  return { mes: m, from, to, list, total_minutos: list.reduce((s, r) => s + r.minutos, 0), ultimo_dia_importado: last || null, rules };
}
export function employeeMarks(cid, actor, empId, { mes = '' } = {}) {
  manager(actor);
  const e = empRow(cid, empId, sc(actor, cid));
  const m = monthOk(mes);
  return { employee_id: e.id, name: e.name, mes: m, list: db.prepare('SELECT date, marks, worked_minutes, incomplete FROM hr_time_marks WHERE employee_id = ? AND date BETWEEN ? AND ? ORDER BY date').all(e.id, `${m}-01`, monthEnd(m)).map((r) => ({ ...r, marks: JSON.parse(r.marks) })) };
}
export function listImports(cid, actor) {
  manager(actor);
  notRestricted(actor, cid); // 072
  return db.prepare('SELECT i.id, i.file_name, i.rows, i.created, i.updated, i.unchanged, i.errors, i.created_at, u.name AS user_name FROM hr_time_imports i LEFT JOIN users u ON u.id = i.user_id WHERE i.company_id = ? ORDER BY i.id DESC LIMIT 50')
    .all(cid).map((i) => ({ ...i, errors: i.errors ? JSON.parse(i.errors) : [] }));
}

// ========================================================================== HORAS EXTRAS E BANCO DE HORAS (075)
// A partir das marcações importadas (hr_time_marks) e da jornada contratual do colaborador, o espelho do mês calcula
// por dia: horas trabalhadas, faltas/atrasos, horas extras (dia útil × domingo/feriado) e horas noturnas (22h–5h,
// hora reduzida opcional). As regras são da EMPRESA e começam vazias/desligadas: quem gerencia o RH preenche
// conforme a convenção/acordo coletivo. O sistema mostra as referências legais, mas não impõe nenhum número.
// Banco de horas (opcional): lançamentos por colaborador (crédito das extras, débito de faltas/atrasos e folgas
// compensadas, ajuste manual com motivo), saldo com vencimento pelo prazo da empresa (o crédito mais antigo é
// compensado primeiro) e alerta de saldo a vencer. NADA vai para folha/pagamento: é apuração para conferência.
// NÃO é ponto eletrônico certificado (REP/AFD, Portaria MTP 671/2021).
export const RULES_SETTING = 'rh_regras_jornada';
export const BANK_WARN_DAYS = 30;
export const NIGHT_START = 22 * 60;
export const NIGHT_END = 5 * 60;
const RULE_DEFAULTS = {
  overtime_pct_weekday: null, overtime_pct_sunday: null, night_pct: null, night_reduced: false,
  tolerance_mark_minutes: null, tolerance_day_minutes: null, max_overtime_daily_minutes: null,
  bank_enabled: false, bank_months: null, bank_sunday: false, holidays: [], updated_by: null, updated_at: null,
  dsr_weekday: 0, // 079: dia do repouso semanal remunerado (0 = domingo) — férias não começam nos 2 dias antes (CLT art. 134 §3º)
};
/** Referências legais mostradas na tela (só referência: o número vale o que a empresa preencher). */
export const RULE_REFS = {
  overtime_pct_weekday: 'CF art. 7º XVI: no mínimo 50% — conferir convenção coletiva',
  overtime_pct_sunday: 'CF art. 7º XVI: no mínimo 50% — conferir convenção coletiva',
  night_pct: 'CLT art. 73: adicional noturno urbano de no mínimo 20% — conferir convenção coletiva',
  night_reduced: 'CLT art. 73 §1º: hora noturna de 52min30s (22h às 5h)',
  tolerance: 'CLT art. 58 §1º: 5 min por marcação, no máximo 10 min por dia',
  bank: 'CLT art. 59 §§2º e 5º: compensação em até 1 ano (acordo/convenção coletiva) ou 6 meses (acordo individual escrito) — conferir o acordo',
  max_overtime: 'CLT art. 59: em regra, até 2 horas extras por dia — conferir convenção coletiva',
};
export const DAY_STATUS = {
  normal: 'Normal', extra: 'Hora extra', atraso: 'Atraso / saída antecipada', falta: 'Falta', abonado: 'Abonado', folga: 'Folga', feriado: 'Feriado',
  incompleto: 'Marcação incompleta', pendente: 'Sem importação', fora: 'Fora do contrato', sem_jornada: 'Sem jornada cadastrada', sem_marcacao: 'Sem marcação',
};
export const BANK_KINDS = { credito: 'Crédito (horas extras)', debito: 'Débito (faltas e atrasos)', folga: 'Folga compensada', ajuste: 'Ajuste manual' };

const numOr = (v, label, min, max) => {
  if (v === '' || v == null) return null;
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) throw fail('REGRA_INVALIDA', `${label}: entre ${min} e ${max}`);
  return Math.round(n * 100) / 100;
};
const intOr = (v, label, min, max) => { const n = numOr(v, label, min, max); return n == null ? null : Math.round(n); };

/** Regras de jornada da empresa (vazias/desligadas por padrão). */
export function hourRules(cid) {
  let saved = {};
  try { saved = JSON.parse(companySetting(cid, RULES_SETTING, '{}') || '{}') || {}; } catch { saved = {}; }
  const r = { ...RULE_DEFAULTS, ...saved };
  r.holidays = Array.isArray(r.holidays) ? r.holidays : [];
  return r;
}
/** Feriados locais: lista [{date, name}] ou texto com uma linha por feriado ("20/11/2026 Consciência Negra"). */
function holidaysIn(v) {
  const lines = Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : `${x?.date || ''} ${x?.name || ''}`)) : String(v ?? '').split(/\r?\n/);
  const out = [];
  for (const raw of lines) {
    const l = String(raw).trim();
    if (!l) continue;
    const m = /^(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})\s*[-–—;,]?\s*(.*)$/.exec(l);
    const date = m && isoDate(m[1].includes('/') ? m[1].split('/').map((p, i) => (i < 2 ? p.padStart(2, '0') : p)).join('/') : m[1]);
    if (!date) throw fail('FERIADO_INVALIDO', `Feriado local inválido: "${l.slice(0, 40)}" (use DD/MM/AAAA e o nome)`);
    if (!out.some((h) => h.date === date)) out.push({ date, name: txt(m[2], 80) || 'Feriado local' });
    if (out.length > 200) throw fail('FERIADO_INVALIDO', 'No máximo 200 feriados locais');
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
/** Salva as regras (quem gerencia o RH e não é restrito às suas unidades: a regra vale para a empresa toda). */
export function saveHourRules(cid, actor, b = {}) {
  const u = manager(actor);
  notRestricted(actor, cid);
  const cur = hourRules(cid);
  const r = { ...cur };
  if (b.overtime_pct_weekday !== undefined) r.overtime_pct_weekday = numOr(b.overtime_pct_weekday, 'Percentual de hora extra (dia útil)', 0, 300);
  if (b.overtime_pct_sunday !== undefined) r.overtime_pct_sunday = numOr(b.overtime_pct_sunday, 'Percentual de hora extra (domingo/feriado)', 0, 300);
  if (b.night_pct !== undefined) r.night_pct = numOr(b.night_pct, 'Adicional noturno', 0, 300);
  if (b.night_reduced !== undefined) r.night_reduced = truthy(b.night_reduced);
  if (b.tolerance_mark_minutes !== undefined) r.tolerance_mark_minutes = intOr(b.tolerance_mark_minutes, 'Tolerância por marcação (min)', 0, 30);
  if (b.tolerance_day_minutes !== undefined) r.tolerance_day_minutes = intOr(b.tolerance_day_minutes, 'Tolerância por dia (min)', 0, 60);
  if (b.max_overtime_hours !== undefined) r.max_overtime_daily_minutes = hoursIn(b.max_overtime_hours, 'Limite de horas extras por dia', 12 * 60);
  if (b.bank_enabled !== undefined) r.bank_enabled = truthy(b.bank_enabled);
  if (b.bank_months !== undefined) r.bank_months = intOr(b.bank_months, 'Prazo de compensação (meses)', 1, 24);
  if (b.bank_sunday !== undefined) r.bank_sunday = truthy(b.bank_sunday);
  if (b.holidays !== undefined) r.holidays = holidaysIn(b.holidays);
  if (b.dsr_weekday !== undefined && b.dsr_weekday !== '') r.dsr_weekday = intOr(b.dsr_weekday, 'Dia do repouso semanal (0 = domingo … 6 = sábado)', 0, 6); // 079
  r.updated_by = u.id; r.updated_at = now();
  setCompanySetting(cid, RULES_SETTING, JSON.stringify(r));
  const changed = Object.keys(RULE_DEFAULTS).filter((k) => !['updated_by', 'updated_at'].includes(k) && JSON.stringify(cur[k]) !== JSON.stringify(r[k]));
  audit(cid, who(u), 'rh.regras_jornada', 'company_setting', RULES_SETTING, { campos: changed });
  return { rules: hourRules(cid), refs: RULE_REFS };
}

// ---------- feriados ----------
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
/**
 * Feriados nacionais para o ponto: Lei 662/1949 (01/01, 21/04, 01/05, 07/09, 15/11, 25/12), Lei 6.802/1980 (12/10),
 * Lei 10.607/2002 (02/11), Lei 14.759/2023 (20/11, desde 2024) e a Sexta-feira Santa. Carnaval e Corpus Christi
 * NÃO entram (ponto facultativo/feriado local): a empresa cadastra os feriados estaduais e municipais nas regras.
 */
export function laborHolidays(year) {
  const out = new Map();
  const fixed = [['01-01', 'Confraternização Universal'], ['04-21', 'Tiradentes'], ['05-01', 'Dia do Trabalho'], ['09-07', 'Independência do Brasil'],
    ['10-12', 'Nossa Senhora Aparecida'], ['11-02', 'Finados'], ['11-15', 'Proclamação da República'], ['12-25', 'Natal']];
  if (year >= 2024) fixed.push(['11-20', 'Dia Nacional de Zumbi e da Consciência Negra']);
  for (const [md, name] of fixed) out.set(`${year}-${md}`, name);
  out.set(addDays(easter(year), -2), 'Sexta-feira Santa');
  return out;
}
const weekday = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
/** Soma meses a uma data (31/01 + 1 mês = 28 ou 29/02). */
export function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = y * 12 + (m - 1) + n; const ny = Math.floor(t / 12); const nm = (t % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
/** Último dia para compensar um crédito lançado em `iso` (prazo em meses; sem prazo = null). */
const expiryOf = (iso, months) => (months ? addDays(addMonths(iso, months), -1) : null);
export const fmtMin = (m) => { if (m == null) return '—'; const s = m < 0 ? '-' : ''; const a = Math.abs(Math.round(m)); return `${s}${Math.floor(a / 60)}h${String(a % 60).padStart(2, '0')}`; };

// ---------- cálculo do dia (funções puras, exportadas para os testes) ----------
/**
 * Jornada prevista para o dia (minutos): 0 fora dos dias de trabalho; null sem jornada cadastrada.
 * Sábado com jornada semanal menor que a soma dos dias (ex.: 44 h = 8 h de segunda a sexta + 4 h no sábado):
 * o sábado fica com o que sobra da semana.
 */
export function expectedMinutes(e, iso) {
  if (!e?.daily_minutes) return null;
  const days = e.work_days || '12345';
  const wd = weekday(iso);
  if (!days.includes(String(wd))) return 0;
  if (wd === 6 && e.weekly_minutes && days.length > 1) {
    const sat = e.weekly_minutes - (days.length - 1) * e.daily_minutes;
    if (sat >= 0 && sat < e.daily_minutes) return sat;
  }
  return e.daily_minutes;
}
/** Minutos trabalhados e noturnos (22h–24h e 0h–5h) dos pares entrada/saída do dia. */
export function dayClock(marks) {
  let worked = 0; let night = 0;
  const ov = (a, b, x, y) => Math.max(0, Math.min(b, y) - Math.max(a, x));
  for (let i = 0; i + 1 < marks.length; i += 2) {
    const a = toMin(marks[i]); const b = toMin(marks[i + 1]);
    if (b <= a) continue;
    worked += b - a;
    night += ov(a, b, 0, NIGHT_END) + ov(a, b, NIGHT_START, 24 * 60);
  }
  return { worked, night, incomplete: marks.length % 2 === 1 };
}
/** Tolerância do dia (CLT art. 58 §1º como referência): por marcação × nº de marcações, limitada à do dia. */
export function toleranceFor(rules, nMarks) {
  const d = rules.tolerance_day_minutes; const mk = rules.tolerance_mark_minutes;
  if (d == null && mk == null) return 0;
  if (mk == null) return d;
  if (d == null) return mk * nMarks;
  return Math.min(d, mk * nMarks);
}

/** Espelho do mês de um colaborador (sem checar permissão). ctx: { last } = último dia com marcação importada na empresa. */
export function computeMonth(e, m, rules, ctx = {}) {
  const from = `${m}-01`; const to = monthEnd(m); const day = ctx.today || today();
  // 225 (P-219e): preparadas uma vez — o resumo do mês chama o espelho para cada colaborador (6.000 preparos para 3.000 colaboradores)
  const marks = new Map(pq('SELECT date, marks FROM hr_time_marks WHERE employee_id = ? AND date BETWEEN ? AND ?').all(e.id, from, to).map((r) => [r.date, JSON.parse(r.marks)]));
  const leaves = pq("SELECT kind, start_date, end_date FROM hr_leaves WHERE employee_id = ? AND status IN ('aprovada','registrado') AND start_date <= ? AND end_date >= ?").all(e.id, to, from);
  const hol = new Map([...laborHolidays(Number(m.slice(0, 4)))]);
  for (const h of rules.holidays || []) if (h.date >= from && h.date <= to) hol.set(h.date, h.name);
  const last = ctx.last === undefined ? db.prepare('SELECT MAX(date) FROM hr_time_marks WHERE company_id = ?').pluck().get(e.company_id) : ctx.last;
  const T = { previsto: 0, trabalhado: 0, extras: 0, extras_util: 0, extras_domingo_feriado: 0, atrasos: 0, faltas_dias: 0, faltas_min: 0, noturnas: 0, noturnas_reduzidas: 0,
    incompletos: 0, pendentes: 0, abonados: 0, dias_acima_limite: 0, dias_trabalhados: 0 };
  const dias = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const wd = weekday(d); const holiday = hol.get(d) || null;
    const row = { date: d, weekday: wd, holiday, marks: marks.get(d) || [], previsto: 0, trabalhado: 0, noturnas: 0, noturnas_reduzidas: 0, extras: 0, extras_tipo: null, atraso: 0, falta: 0, tolerancia: 0, acima_limite: false, status: 'normal', nota: null };
    dias.push(row);
    if (d < e.admission_date || (e.termination_date && d > e.termination_date)) { row.status = 'fora'; continue; }
    const clock = dayClock(row.marks);
    row.trabalhado = clock.worked; row.noturnas = clock.night;
    if (rules.night_reduced && clock.night) { row.noturnas_reduzidas = Math.round((clock.night * 60) / 52.5); row.trabalhado += row.noturnas_reduzidas - clock.night; }
    const exp = holiday && e.daily_minutes ? 0 : expectedMinutes(e, d);
    row.previsto = exp || 0;
    if (row.marks.length && !clock.incomplete) { T.trabalhado += row.trabalhado; T.noturnas += row.noturnas; T.noturnas_reduzidas += row.noturnas_reduzidas; T.dias_trabalhados += 1; }
    const lv = leaves.find((l) => l.start_date <= d && l.end_date >= d);
    if (lv && lv.kind !== 'falta') { row.status = 'abonado'; row.nota = LEAVE_KINDS[lv.kind] || lv.kind; row.previsto = 0; T.abonados += 1; continue; }
    T.previsto += row.previsto;
    if (lv) { row.status = 'falta'; row.nota = LEAVE_KINDS.falta; row.falta = row.previsto; T.faltas_dias += 1; T.faltas_min += row.falta; continue; }
    if (clock.incomplete) { row.status = 'incompleto'; row.nota = 'número ímpar de marcações: conferir'; T.incompletos += 1; continue; }
    if (!row.marks.length) {
      if (d > day || !last || d > last) { row.status = 'pendente'; T.pendentes += 1; T.previsto -= row.previsto; continue; }
      if (exp == null) row.status = 'sem_marcacao';
      else if (exp > 0) { row.status = 'falta'; row.falta = exp; T.faltas_dias += 1; T.faltas_min += exp; }
      else row.status = holiday ? 'feriado' : 'folga';
      continue;
    }
    if (exp == null) { row.status = 'sem_jornada'; continue; }
    let diff = row.trabalhado - exp;
    const allow = toleranceFor(rules, row.marks.length);
    if (diff !== 0 && Math.abs(diff) <= allow) { row.tolerancia = diff; diff = 0; }
    if (diff > 0) {
      row.extras = diff; row.status = 'extra';
      row.extras_tipo = holiday || (wd === 0 && exp === 0) ? 'domingo_feriado' : 'util';
      T.extras += diff; T[row.extras_tipo === 'util' ? 'extras_util' : 'extras_domingo_feriado'] += diff;
      if (rules.max_overtime_daily_minutes && diff > rules.max_overtime_daily_minutes) { row.acima_limite = true; T.dias_acima_limite += 1; }
    } else if (diff < 0) { row.atraso = -diff; row.status = 'atraso'; T.atrasos += -diff; } else row.status = 'normal';
    if (holiday && row.status === 'normal') row.status = 'feriado';
  }
  T.saldo = T.extras - T.atrasos - T.faltas_min;
  // horas extras "equivalentes" com o percentual da empresa (só referência; nada vai para a folha)
  const pu = rules.overtime_pct_weekday; const pd = rules.overtime_pct_sunday;
  T.extras_equivalentes = (T.extras_util && pu == null) || (T.extras_domingo_feriado && pd == null) ? null
    : Math.round(T.extras_util * (1 + (pu || 0) / 100) + T.extras_domingo_feriado * (1 + (pd || 0) / 100));
  return { mes: m, from, to, ultimo_dia_importado: last || null, sem_jornada: !e.daily_minutes, dias, totais: T };
}

const empForCalc = (cid, empId, scope) => {
  const e0 = empRow(cid, empId, scope);
  return db.prepare(`${EMP_SELECT} WHERE e.id = ?`).get(e0.id);
};
/** Espelho de ponto do mês (rh.gerenciar; restrito: só colaboradores das suas unidades). */
export function timesheet(cid, actor, empId, { mes = '' } = {}) {
  manager(actor);
  const e = empForCalc(cid, empId, sc(actor, cid));
  const rules = hourRules(cid);
  const out = computeMonth(e, monthOk(mes), rules);
  return {
    employee: { id: e.id, name: e.name, registration: e.registration, role_title: e.role_title, department_name: e.department_name, unit_name: e.unit_name,
      entity_name: e.entity_fantasia || e.entity_razao || null, admission_date: e.admission_date, termination_date: e.termination_date,
      daily_minutes: e.daily_minutes, weekly_minutes: e.weekly_minutes, work_days: e.work_days || (e.daily_minutes ? '12345' : null) },
    ...out, rules, refs: RULE_REFS, day_status: DAY_STATUS,
    bank: rules.bank_enabled || hasBank(e.id) ? bankSummaryOf(e.id) : null,
    aviso: 'Apuração para conferência do RH: não é ponto eletrônico certificado (REP/AFD) e nada vai para a folha de pagamento.',
  };
}

// ---------- banco de horas ----------
const hasBank = (empId) => !!db.prepare('SELECT 1 FROM hr_hour_bank WHERE employee_id = ? AND canceled_at IS NULL LIMIT 1').get(empId);
/**
 * Saldo do banco (função pura): créditos viram "lotes" com vencimento; débitos compensam primeiro o lote que vence
 * antes; débito sem crédito fica como saldo devedor e é coberto pelo próximo crédito. Crédito não compensado até o
 * vencimento sai do saldo e aparece como VENCIDO (conferir o acordo: em regra, pagar como hora extra).
 */
export function bankState(entries, asOf = today(), warnDays = BANK_WARN_DAYS) {
  const lots = []; let debt = 0; let expired = 0; const expiredLots = [];
  const expire = (d) => { for (const l of lots) if (l.left > 0 && l.expires_on && l.expires_on < d) { expired += l.left; expiredLots.push({ entry_id: l.entry_id, date: l.date, expires_on: l.expires_on, minutes: l.left }); l.left = 0; } };
  const list = entries.filter((x) => !x.canceled_at).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  for (const x of list) {
    expire(x.date);
    if (x.minutes > 0) {
      let v = x.minutes; const pay = Math.min(debt, v); debt -= pay; v -= pay;
      if (v > 0) lots.push({ entry_id: x.id, date: x.date, expires_on: x.expires_on || null, minutes: x.minutes, left: v });
    } else if (x.minutes < 0) {
      let v = -x.minutes;
      lots.sort((a, b) => (a.expires_on || '9999-12-31').localeCompare(b.expires_on || '9999-12-31') || a.date.localeCompare(b.date));
      for (const l of lots) { if (!v) break; const take = Math.min(l.left, v); l.left -= take; v -= take; }
      debt += v;
    }
  }
  expire(asOf);
  const open = lots.filter((l) => l.left > 0).map((l) => ({ entry_id: l.entry_id, date: l.date, expires_on: l.expires_on, minutes: l.left }));
  const limit = addDays(asOf, warnDays);
  const soon = open.filter((l) => l.expires_on && l.expires_on <= limit);
  const credit = open.reduce((s, l) => s + l.minutes, 0);
  return {
    saldo: credit - debt, credito: credit, devedor: debt, vencido: expired, vencidos: expiredLots,
    a_vencer: soon, a_vencer_min: soon.reduce((s, l) => s + l.minutes, 0), proximo_vencimento: soon.length ? soon.map((l) => l.expires_on).sort()[0] : null, lotes: open,
  };
}
const bankRows = (empId) => db.prepare(`SELECT b.*, u.name AS user_name, cu.name AS canceled_by_name FROM hr_hour_bank b LEFT JOIN users u ON u.id = b.created_by
  LEFT JOIN users cu ON cu.id = b.canceled_by WHERE b.employee_id = ? ORDER BY b.date, b.id`).all(empId);
function bankSummaryOf(empId) { const st = bankState(bankRows(empId)); delete st.lotes; return st; }

/** Banco de horas de um colaborador: saldo, vencimentos e lançamentos (inclusive os cancelados, para o histórico). */
export function hourBank(cid, actor, empId) {
  manager(actor);
  const e = empRow(cid, empId, sc(actor, cid));
  const rows = bankRows(e.id);
  const rules = hourRules(cid);
  return {
    employee: { id: e.id, name: e.name, registration: e.registration, daily_minutes: e.daily_minutes },
    bank_enabled: !!rules.bank_enabled, bank_months: rules.bank_months, bank_sunday: !!rules.bank_sunday, warn_days: BANK_WARN_DAYS,
    ...bankState(rows), entries: rows.map((x) => ({ ...x, kind_label: BANK_KINDS[x.kind] || x.kind })), kinds: BANK_KINDS, refs: RULE_REFS,
  };
}
/** Visão da empresa: saldo de cada colaborador ativo (no escopo) e quem tem crédito a vencer. */
export function bankOverview(cid, actor) {
  manager(actor);
  const rules = hourRules(cid);
  return { bank_enabled: !!rules.bank_enabled, bank_months: rules.bank_months, warn_days: BANK_WARN_DAYS, list: bankList(cid, sc(actor, cid)) };
}
function bankList(cid, scope) {
  const uc = unitClause(scope, 'e.unit_id');
  const emps = db.prepare(`SELECT e.id, e.name, e.registration, e.unit_id FROM hr_employees e WHERE e.company_id = ? AND e.status = 'ativo'${uc.sql}
    AND EXISTS (SELECT 1 FROM hr_hour_bank b WHERE b.employee_id = e.id) ORDER BY e.name`).all(cid, ...uc.args);
  return emps.map((e) => { const st = bankSummaryOf(e.id); delete st.vencidos; return { employee_id: e.id, name: e.name, registration: e.registration, ...st }; });
}
const bankOn = (cid) => { const r = hourRules(cid); if (!r.bank_enabled) throw fail('BANCO_DESLIGADO', 'O banco de horas está desligado nas regras da empresa (⏱️ Ponto › Regras)', 409); return r; };

/**
 * Lança no banco a apuração do mês: crédito = horas extras (as de domingo/feriado só se a regra mandar para o banco)
 * e débito = atrasos + faltas. Refazer a apuração do mesmo mês cancela (não apaga) os lançamentos anteriores dela.
 */
export function launchBankMonth(cid, actor, empId, { mes = '' } = {}) {
  const u = manager(actor);
  const e = empForCalc(cid, empId, sc(actor, cid));
  const rules = bankOn(cid);
  if (!e.daily_minutes) throw fail('SEM_JORNADA', 'Cadastre a jornada do colaborador antes de lançar no banco');
  if (!/^\d{4}-\d{2}$/.test(String(mes))) throw fail('MES_INVALIDO', 'Informe o mês (AAAA-MM)');
  const day = today();
  if (mes > day.slice(0, 7)) throw fail('MES_INVALIDO', 'Não dá para lançar um mês que ainda não começou');
  assertMonthOpen(cid, e.id, `${mes}-01`, `${mes}-01`, 'a apuração do banco de horas'); // 104
  const t = computeMonth(e, mes, rules).totais;
  const credit = t.extras_util + (rules.bank_sunday ? t.extras_domingo_feriado : 0);
  const debit = t.atrasos + t.faltas_min;
  const date = monthEnd(mes) < day ? monthEnd(mes) : day;
  const ts = now();
  db.transaction(() => {
    db.prepare("UPDATE hr_hour_bank SET canceled_at = ?, canceled_by = ?, cancel_reason = 'Apuração do mês refeita' WHERE employee_id = ? AND source = 'apuracao' AND ref_month = ? AND canceled_at IS NULL").run(ts, u.id, e.id, mes);
    const ins = db.prepare("INSERT INTO hr_hour_bank (company_id, employee_id, kind, source, ref_month, date, minutes, expires_on, reason, created_by, created_at) VALUES (?, ?, ?, 'apuracao', ?, ?, ?, ?, ?, ?, ?)");
    if (credit > 0) ins.run(cid, e.id, 'credito', mes, date, credit, expiryOf(`${mes}-01`, rules.bank_months), `Horas extras de ${mes.split('-').reverse().join('/')}`, u.id, ts);
    if (debit > 0) ins.run(cid, e.id, 'debito', mes, date, -debit, null, `Faltas e atrasos de ${mes.split('-').reverse().join('/')}`, u.id, ts);
  })();
  log(e.id, u.id, `Banco de horas: apuração de ${mes.split('-').reverse().join('/')} lançada (+${fmtMin(credit)} / -${fmtMin(debit)})`);
  audit(cid, who(u), 'rh.banco_apuracao', 'hr_employee', e.id, { mes, credito_min: credit, debito_min: debit });
  return { ...hourBank(cid, actor, e.id), lancado: { mes, credito: credit, debito: debit, pendentes: t.pendentes, incompletos: t.incompletos } };
}
/** Lançamento manual: folga compensada (débito) ou ajuste (crédito ou débito, motivo obrigatório). */
export function addBankEntry(cid, actor, empId, b = {}) {
  const u = manager(actor);
  const e = empRow(cid, empId, sc(actor, cid));
  const rules = bankOn(cid);
  const kind = b.kind;
  if (!['folga', 'ajuste'].includes(kind)) throw fail('TIPO_INVALIDO', 'Escolha folga compensada ou ajuste');
  const date = dateOr(b.date, 'Data') || today();
  if (date > today()) throw fail('DATA_INVALIDA', 'Lance a folga/ajuste no dia em que aconteceu (não no futuro)');
  if (date < e.admission_date) throw fail('DATA_INVALIDA', 'Data antes da admissão');
  assertMonthOpen(cid, e.id, date, date, 'o banco de horas'); // 104
  const mins = hoursIn(b.hours, kind === 'folga' ? 'Horas da folga' : 'Horas do ajuste', 24 * 60);
  if (!mins) throw fail('HORAS_INVALIDAS', 'Informe as horas');
  const reason = txt(b.reason, 300);
  if (kind === 'ajuste' && !reason) throw fail('SEM_MOTIVO', 'Diga o motivo do ajuste');
  const sign = kind === 'folga' || b.direction === 'debito' ? -1 : 1;
  if (kind === 'ajuste' && !['credito', 'debito'].includes(b.direction)) throw fail('TIPO_INVALIDO', 'O ajuste é crédito ou débito?');
  const id = Number(db.prepare("INSERT INTO hr_hour_bank (company_id, employee_id, kind, source, date, minutes, expires_on, reason, created_by, created_at) VALUES (?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?)")
    .run(cid, e.id, kind, date, sign * mins, sign > 0 ? expiryOf(date, rules.bank_months) : null, reason || (kind === 'folga' ? 'Folga compensada' : null), u.id, now()).lastInsertRowid);
  log(e.id, u.id, `Banco de horas: ${BANK_KINDS[kind].toLowerCase()} ${sign > 0 ? '+' : '-'}${fmtMin(mins)} em ${brDate(date)}${reason ? ` — ${reason}` : ''}`);
  audit(cid, who(u), 'rh.banco_lancamento', 'hr_hour_bank', id, { tipo: kind, minutos: sign * mins });
  return hourBank(cid, actor, e.id);
}
/** Cancela um lançamento (não apaga): motivo obrigatório. */
export function cancelBankEntry(cid, actor, entryId, b = {}) {
  const u = manager(actor);
  const x = db.prepare('SELECT * FROM hr_hour_bank WHERE id = ? AND company_id = ?').get(Number(entryId), cid);
  const scope = sc(actor, cid);
  if (!x || (scope && !unitInScope(scope, empUnit(x.employee_id)))) throw fail('NAO_ENCONTRADO', 'Lançamento não encontrado', 404);
  if (x.canceled_at) throw fail('SITUACAO_INVALIDA', 'Este lançamento já foi cancelado', 409);
  assertMonthOpen(cid, x.employee_id, x.date, x.date, 'o banco de horas'); // 104
  const reason = txt(b.reason, 300);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo do cancelamento');
  db.prepare('UPDATE hr_hour_bank SET canceled_at = ?, canceled_by = ?, cancel_reason = ? WHERE id = ?').run(now(), u.id, reason, x.id);
  log(x.employee_id, u.id, `Banco de horas: lançamento de ${brDate(x.date)} (${fmtMin(x.minutes)}) cancelado — ${reason}`);
  audit(cid, who(u), 'rh.banco_cancelado', 'hr_hour_bank', x.id, null);
  return hourBank(cid, actor, x.employee_id);
}

// ========================================================================== AVISO DE TAREFA POR WHATSAPP
let sender = null;
/** server.js liga o envio: { connected() → bool, check(phone) → jid|null, send(jid, text) }. Os testes passam um falso. */
export function setWhatsappSender(s) { sender = s; }
let opts = { minIntervalMs: 20000, maxPerHour: 30, maxAgeS: 24 * 3600 };
/** Ajusta o ritmo (intervalo mínimo entre mensagens, limite por hora por empresa). */
export function setNoticeOptions(o = {}) { opts = { ...opts, ...o }; }
let lastSentAt = 0;
let inFlight = null;
let timer = null;

export function noticeSettings(cid) {
  return { enabled: companySetting(cid, NOTICE_SETTING, '0') === '1', min_interval_s: Math.round(opts.minIntervalMs / 1000), max_per_hour: opts.maxPerHour };
}
/** Ligar/desligar (só administrador): manda mensagem de WhatsApp em nome da empresa. */
export function saveNoticeSettings(cid, actor, b = {}) {
  const u = human(actor);
  if (!isAdmin(actor)) throw new PermissionError('Só o administrador liga ou desliga o aviso de tarefas por WhatsApp');
  const on = truthy(b.enabled);
  setCompanySetting(cid, NOTICE_SETTING, on ? '1' : '0');
  audit(cid, who(u), on ? 'rh.aviso_tarefa_ligado' : 'rh.aviso_tarefa_desligado', 'company_setting', NOTICE_SETTING, null);
  return noticeSettings(cid);
}
export function recentNotices(cid, actor, limit = 50) {
  human(actor);
  if (!isAdmin(actor) && !can(actor, 'rh.gerenciar')) throw new PermissionError('Sem permissão: registro dos avisos de tarefa');
  const uc = unitClause(sc(actor, cid), 'e.unit_id');
  return db.prepare(`SELECT n.id, n.task_id, n.status, n.error, n.created_at, n.sent_at, n.phone, e.name AS employee_name, t.title AS task_title
    FROM hr_task_notices n LEFT JOIN hr_employees e ON e.id = n.employee_id LEFT JOIN tasks t ON t.id = n.task_id
    WHERE n.company_id = ?${uc.sql} ORDER BY n.id DESC LIMIT ?`).all(cid, ...uc.args, Math.min(200, Number(limit) || 50))
    .map((n) => ({ ...n, phone: n.phone ? `•••${n.phone.slice(-4)}` : null }));
}

/** Chamado por src/tarefas.js quando uma tarefa é atribuída. Só põe na fila se o ajuste da empresa estiver ligado. */
export function taskAssigned(cid, task, assigneeId, by) {
  if (!noticeSettings(cid).enabled) return null;
  const e = db.prepare("SELECT * FROM hr_employees WHERE company_id = ? AND user_id = ? AND status = 'ativo'").get(cid, assigneeId);
  if (!e) return null; // usuário sem cadastro no RH: fica só a notificação do navegador/celular
  const phone = normPhone(e.phone);
  const prazo = task.due_date ? ` · prazo ${brDate(task.due_date)}` : '';
  const body = `📋 Olá, ${String(e.name).split(' ')[0]}! Nova tarefa para você no ZapDesk: *${String(task.title).slice(0, 150)}*${prazo} · por ${by?.name || 'a equipe'}.\nAbra o ZapDesk para ver os detalhes.`;
  const skip = !phone ? 'colaborador sem WhatsApp cadastrado' : !e.notify_tasks ? 'colaborador não quer receber avisos de tarefa' : null;
  const r = db.prepare('INSERT OR IGNORE INTO hr_task_notices (company_id, task_id, user_id, employee_id, phone, body, status, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, task.id, assigneeId, e.id, phone, body, skip ? 'pulado' : 'pendente', skip, now());
  if (r.changes && !skip) kick(0);
  return r.changes ? Number(r.lastInsertRowid) : null;
}
onAssign(taskAssigned);

function kick(delay) {
  if (!sender || timer) return;
  timer = setTimeout(() => { timer = null; processTaskNotices().catch((err) => console.error('RH — aviso de tarefa:', err.message)); }, Math.max(0, delay));
  timer.unref?.();
}

/** Envia os avisos da fila respeitando o intervalo mínimo e o limite por hora. Devolve o que fez. */
export function processTaskNotices() {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const res = { enviados: 0, falhas: 0, pulados: 0 };
    if (!sender) return { ...res, skipped: 'sem_envio' };
    const t0 = now();
    // fila velha ou aviso desligado depois de entrar na fila: não manda mais
    for (const n of db.prepare("SELECT id, company_id, created_at FROM hr_task_notices WHERE status = 'pendente'").all()) {
      const why = !noticeSettings(n.company_id).enabled ? 'aviso desligado antes do envio' : n.created_at < t0 - opts.maxAgeS ? 'expirado (mais de 24 h na fila)' : null;
      if (why) { db.prepare("UPDATE hr_task_notices SET status = 'pulado', error = ? WHERE id = ?").run(why, n.id); res.pulados += 1; }
    }
    if (!sender.connected()) return { ...res, skipped: 'whatsapp' };
    for (;;) {
      const n = db.prepare("SELECT * FROM hr_task_notices WHERE status = 'pendente' ORDER BY id LIMIT 1").get();
      if (!n) break;
      const wait = lastSentAt + opts.minIntervalMs - Date.now();
      if (wait > 0) { kick(wait); res.aguardando = true; break; }
      const hour = db.prepare("SELECT COUNT(*) FROM hr_task_notices WHERE company_id = ? AND status = 'enviado' AND sent_at >= ?").pluck().get(n.company_id, now() - 3600);
      if (hour >= opts.maxPerHour) { kick(10 * 60 * 1000); res.limite_hora = true; break; }
      db.prepare("UPDATE hr_task_notices SET status = 'enviando' WHERE id = ?").run(n.id);
      try {
        const jid = await sender.check(n.phone);
        if (!jid) { db.prepare("UPDATE hr_task_notices SET status = 'pulado', error = 'número sem WhatsApp' WHERE id = ?").run(n.id); res.pulados += 1; continue; }
        lastSentAt = Date.now();
        await sender.send(jid, n.body);
        db.prepare("UPDATE hr_task_notices SET status = 'enviado', chat_id = ?, sent_at = ? WHERE id = ?").run(jid, now(), n.id);
        res.enviados += 1;
      } catch (err) {
        db.prepare("UPDATE hr_task_notices SET status = 'falhou', error = ? WHERE id = ?").run(String(err.message || err).slice(0, 200), n.id);
        res.falhas += 1;
      }
    }
    return res;
  })().finally(() => { inFlight = null; });
  return inFlight;
}
/** Confere a fila a cada 5 minutos (chamado pelo servidor). */
export function startTaskNotices() {
  setInterval(() => processTaskNotices().catch((err) => console.error('RH — aviso de tarefa:', err.message)), 5 * 60 * 1000).unref();
}

// ========================================================================== RESUMO, META E ROTAS
/** Contadores (sem checar permissão: uso interno do Painel). */
export function companySummary(cid, scope = null) {
  const docs = documentsExpiring(cid, EXPIRING_DAYS, scope);
  const vac = vacationAlerts(cid, scope);
  const uc = unitClause(scope, 'unit_id');
  const ul = unitClause(scope, '(SELECT e.unit_id FROM hr_employees e WHERE e.id = hr_leaves.employee_id)');
  return {
    colaboradores_ativos: db.prepare(`SELECT COUNT(*) FROM hr_employees WHERE company_id = ? AND status = 'ativo'${uc.sql}`).pluck().get(cid, ...uc.args),
    documentos_vencendo: docs.length, documentos_vencidos: docs.filter((d) => d.status === 'vencido').length,
    cnh_aso_vencendo: docs.filter((d) => EXPIRY_REQUIRED.includes(d.type)).length,
    ferias_vencendo: vac.filter((p) => p.status === 'vencendo').length, ferias_vencidas: vac.filter((p) => p.status === 'vencida').length,
    ferias_aguardando_aprovacao: db.prepare(`SELECT COUNT(*) FROM hr_leaves WHERE company_id = ? AND kind = 'ferias' AND status = 'solicitada'${ul.sql}`).pluck().get(cid, ...ul.args),
    banco_horas_a_vencer: hourRules(cid).bank_enabled ? bankList(cid, scope).filter((x) => x.a_vencer_min > 0).length : 0, // 075
  };
}
export const hasData = (cid) => !!db.prepare('SELECT 1 FROM hr_employees WHERE company_id = ? LIMIT 1').get(cid);
export function summary(cid, actor) { viewer(actor); return companySummary(cid, sc(actor, cid)); }

export function meta(cid, actor) {
  viewer(actor);
  const full = can(actor, 'rh.gerenciar');
  return {
    bonds: BONDS, doc_types: DOC_TYPES, expiry_required: EXPIRY_REQUIRED, leave_kinds: LEAVE_KINDS, leave_status: LEAVE_STATUS, period_status: PERIOD_STATUS,
    expiring_days: EXPIRING_DAYS, today: today(),
    can_manage: full, can_approve: can(actor, 'rh.aprovar_ferias'), is_admin: isAdmin(actor),
    departments: setoresDaEmpresa(cid), // 154: vazio para empresa de licenciado
    entities: db.prepare('SELECT id, razao, fantasia FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(cid),
    units: sc(actor, cid) ? selectableUnits(cid, actor).map((x) => ({ id: x.id, name: x.name })) : db.prepare('SELECT id, name FROM units WHERE company_id = ? AND active = 1 ORDER BY name').all(cid),
    restricted: !!sc(actor, cid),
    users: full ? db.prepare('SELECT id, name, username FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(cid) : [],
    notices: isAdmin(actor) || full ? noticeSettings(cid) : null,
    hour_rules: full ? hourRules(cid) : null, rule_refs: RULE_REFS, day_status: DAY_STATUS, bank_kinds: BANK_KINDS, // 075
    vacation_refs: VACATION_REFS, no_vacation_text: NO_VACATION_TEXT, estimate_note: ESTIMATE_NOTE, notice_days: VACATION_NOTICE_DAYS, // 079
    aso_kinds: ASO_KINDS, // 104
  };
}

export function rhRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('RH:', err);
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
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  r.get('/colaboradores', auth, wrap((req) => comLista(listEmployees(cid(req), actor(req), qs(req))))); // 219: { list, total, limite, cortada }
  r.post('/colaboradores', auth, wrap((req) => createEmployee(cid(req), actor(req), b(req))));
  r.get('/colaboradores/:id', auth, wrap((req) => { const d = employeeDetail(cid(req), actor(req), req.params.id); if (can(actor(req), 'rh.gerenciar')) registrarAcesso(cid(req), req.user, 'hr_employee', d.id, 'dados sensíveis do colaborador'); return d; }));
  r.put('/colaboradores/:id', auth, wrap((req) => updateEmployee(cid(req), actor(req), req.params.id, b(req))));
  r.post('/colaboradores/:id/desligar', auth, wrap((req) => terminate(cid(req), actor(req), req.params.id, b(req))));
  r.post('/colaboradores/:id/reativar', auth, wrap((req) => reactivate(cid(req), actor(req), req.params.id, b(req))));
  r.post('/colaboradores/:id/documentos', auth, upload.single('file'), wrap((req) => addDocument(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.post('/colaboradores/:id/ferias', auth, wrap((req) => requestVacation(cid(req), actor(req), req.params.id, b(req))));
  r.post('/colaboradores/:id/ferias/conferir', auth, wrap((req) => checkVacationRequest(cid(req), actor(req), req.params.id, b(req)))); // 079
  r.put('/colaboradores/:id/ferias/periodo', auth, wrap((req) => savePeriodInfo(cid(req), actor(req), req.params.id, b(req)))); // 079
  r.post('/colaboradores/:id/afastamentos', auth, upload.single('file'), wrap((req) => addLeave(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.get('/documentos/vencendo', auth, wrap((req) => ({ list: expiringDocuments(cid(req), actor(req), req.query.dias ? Number(req.query.dias) : EXPIRING_DAYS) })));
  r.put('/documentos/:docId', auth, upload.single('file'), wrap((req) => updateDocument(cid(req), actor(req), req.params.docId, b(req), req.file)));
  r.post('/documentos/:docId/arquivar', auth, wrap((req) => archiveDocument(cid(req), actor(req), req.params.docId, b(req))));
  r.get('/documentos/:docId/arquivo', auth, send((req) => readDocumentFile(cid(req), actor(req), req.params.docId)));
  r.get('/ferias', auth, wrap((req) => comLista(listLeaves(cid(req), actor(req), qs(req)), { alerts: (viewer(actor(req)), vacationAlerts(cid(req), scopeOf(actor(req), cid(req)))) }))); // 219: + total, limite, cortada
  r.post('/afastamentos/:id/aprovar', auth, wrap((req) => approveVacation(cid(req), actor(req), req.params.id, b(req))));
  r.post('/afastamentos/:id/recusar', auth, wrap((req) => rejectVacation(cid(req), actor(req), req.params.id, b(req))));
  r.post('/afastamentos/:id/cancelar', auth, wrap((req) => cancelLeave(cid(req), actor(req), req.params.id, b(req))));
  r.get('/afastamentos/:id/arquivo', auth, send((req) => readLeaveFile(cid(req), actor(req), req.params.id)));
  const bigUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMPORT, files: 1 } });
  r.post('/ponto/importar', auth, bigUpload.single('file'), wrap((req) => importPonto(cid(req), actor(req), req.file?.buffer, req.file?.originalname)));
  r.get('/ponto/resumo', auth, wrap((req) => monthSummary(cid(req), actor(req), qs(req))));
  r.get('/ponto/importacoes', auth, wrap((req) => ({ list: listImports(cid(req), actor(req)) })));
  r.get('/ponto/colaboradores/:id', auth, wrap((req) => employeeMarks(cid(req), actor(req), req.params.id, qs(req))));
  // 075: horas extras e banco de horas
  r.get('/ponto/regras', auth, wrap((req) => { manager(actor(req)); return { rules: hourRules(cid(req)), refs: RULE_REFS }; }));
  r.put('/ponto/regras', auth, wrap((req) => saveHourRules(cid(req), actor(req), b(req))));
  r.get('/ponto/espelho/:id', auth, wrap((req) => timesheet(cid(req), actor(req), req.params.id, qs(req))));
  r.get('/banco-horas', auth, wrap((req) => bankOverview(cid(req), actor(req))));
  r.get('/banco-horas/:id', auth, wrap((req) => hourBank(cid(req), actor(req), req.params.id)));
  r.post('/banco-horas/:id/apurar', auth, wrap((req) => launchBankMonth(cid(req), actor(req), req.params.id, b(req))));
  r.post('/banco-horas/:id/lancamentos', auth, wrap((req) => addBankEntry(cid(req), actor(req), req.params.id, b(req))));
  r.post('/banco-horas/lancamentos/:entryId/cancelar', auth, wrap((req) => cancelBankEntry(cid(req), actor(req), req.params.entryId, b(req))));
  r.get('/avisos-tarefas', auth, wrap((req) => ({ settings: noticeSettings(cid(req)), recent: recentNotices(cid(req), actor(req)), whatsapp_ligado: !!sender && sender.connected() })));
  r.put('/avisos-tarefas', auth, wrap((req) => saveNoticeSettings(cid(req), actor(req), b(req))));
  return r;
}

// 089: utilitários usados pelo departamento pessoal (src/rh-pessoal.js: checklists de admissão/desligamento, itens
// entregues, solicitações do colaborador, cargos e salários e exportação para a contabilidade).
export const _rh = { human, viewer, manager, empRow, sc, fail, txt, longTxt, dateOr, truthy, log, storeFile, readStored, who, isAdmin, brDate, now, range, monthOk, monthEnd, bankSummaryOf, MAX_FILE,
  approver, leavesOf, periodsOf, holidayLookup, overlapDays, CLT_MAIN_PIECE }; // 104: usados por src/rh-gestao.js (férias coletivas)
