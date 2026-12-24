// ---------------------------------------------------------------------------
// Fiscal e tributário (Missão M16) — ESTIMATIVA / CONFERÊNCIA GERENCIAL.
//  Tudo aqui é uma ESTIMATIVA para o dono e o contador conferirem. O sistema NÃO emite NFS-e (bloqueado: P-11 —
//  certificado digital, webservice da prefeitura e confirmação do regime), NÃO gera DAS/DARF e NÃO transmite nada
//  ao governo. O valor devido é sempre o que o contador apurar.
//  TABELAS TRIBUTÁRIAS VERSIONADAS (por "vale a partir de"): Simples Nacional por anexo (faixas de RBT12, alíquota
//    nominal, parcela a deduzir e, opcional, a repartição), Lucro Presumido (presunção de IRPJ/CSLL por tipo de
//    receita e alíquotas), Lucro Real (só referência: estimado a partir do resultado da Contabilidade, M15, quando
//    houver lançamentos), ISS por município e tipo de receita e a simulação da Reforma (IBS/CBS). Corrigir uma
//    tabela cria uma versão nova (a anterior fica guardada). As tabelas de referência só entram por clique de uma
//    pessoa (nunca automático), marcadas "conferir com o contador", com a fonte legal citada em cada registro.
//  TIPOS DE RECEITA: locação de veículos, serviços, venda de ativo/seminovo, reembolsos e multas repassadas, outros;
//    cada um diz se compõe a receita bruta (sim / não / a definir), se tem ISS (a definir com o contador: locação de
//    bens móveis em geral não tem ISS — STF, Súmula Vinculante 31), o anexo do Simples e se deduz a parcela do ISS.
//    Os itens das faturas (M06) recebem o tipo (padrão: locação) por uma pessoa com permissão.
//  APURAÇÃO ESTIMADA mensal ou trimestral por CNPJ, conforme o regime do período (entity_tax_regimes, M07): receita
//    bruta das faturas por tipo, RBT12 (Simples), alíquota efetiva, tributo estimado e vencimento (calendário
//    configurável). Fotografia da apuração: rascunho → conferido (por pessoa com permissão). Nunca "pago".
//    GUIAS PAGAS registradas à mão (tributo, competência, valor, data, comprovante cifrado) → diferença.
//  OBRIGAÇÕES: calendário configurável por regime, com alerta no Painel. Sem transmissão.
//    Frente SAL TAX (097): RESPONSÁVEL por obrigação, antecedência do alerta, "cumprida" por competência e CNPJ
//    (com protocolo; desfazer só com motivo), atrasadas no calendário e AVISO (notificação no celular/navegador)
//    ao responsável antes do vencimento e quando atrasa — uma vez por competência. Retenções em notas de serviços
//    tomados: src/fiscal-retencoes.js (entram no mesmo calendário pelos ganchos calendarExtras/summaryExtras).
//  PERMISSÕES fiscal.ver e fiscal.gerenciar só de pessoas (HUMAN_ONLY): o Lion não vê nem confere.
// Documentação: docs/FISCAL.md
// ---------------------------------------------------------------------------
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { isoDate, fmtDoc, ValidationError } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { encrypt, decrypt, sniffMime } from './crm/documents.js';
import { parseCents } from './caixa.js';
import { REGIMES, regimeAt } from './empresas.js';   // legal_entities, entity_tax_regimes (042)
import './faturamento.js';                            // invoices, invoice_items (043)
import { dreData } from './contabilidade.js';         // acc_* (052)
import { calendarIfOn } from './core/horas-uteis.js'; // 108: sugestão de dia útil quando o vencimento cai em feriado (opção)

migration('053_fiscal', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS fiscal_revenue_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    key TEXT NOT NULL,                           -- locacao | servicos | venda_ativo | reembolso | outros | (novos)
    name TEXT NOT NULL,
    in_gross INTEGER,                            -- compõe a receita bruta: 1 sim | 0 não | NULL a definir
    iss_applies INTEGER,                         -- tem ISS (Presumido/Real): 1 | 0 | NULL a definir
    simples_anexo TEXT,                          -- anexo do Simples (I, III...) ou NULL
    simples_deduct_iss INTEGER,                  -- no Simples, tira a parcela do ISS da repartição: 1 | 0 | NULL
    note TEXT, source TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, key)
  );
  CREATE TABLE IF NOT EXISTS fiscal_tables (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                          -- simples | presumido | real | iss | ibs_cbs
    scope TEXT NOT NULL DEFAULT '',              -- anexo (simples), município "Cidade/UF" (iss), '' nos demais
    valid_from TEXT NOT NULL,                    -- vale a partir de (AAAA-MM-DD)
    data_json TEXT NOT NULL,
    source TEXT,                                 -- fonte legal citada
    note TEXT,
    status TEXT NOT NULL DEFAULT 'conferir',     -- conferir | conferido (por pessoa)
    reference INTEGER NOT NULL DEFAULT 0,        -- veio da carga de referência
    checked_by INTEGER, checked_at INTEGER,
    replaced_at INTEGER, replaced_by INTEGER, replaced_by_id INTEGER, -- correção: a versão nova substitui esta (fica guardada)
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fiscal_tables ON fiscal_tables(company_id, kind, scope, valid_from);
  CREATE TABLE IF NOT EXISTS fiscal_entity_settings (
    entity_id INTEGER PRIMARY KEY,
    company_id INTEGER NOT NULL,
    revenue_basis TEXT NOT NULL DEFAULT 'competencia', -- competencia (emissão/competência da fatura) | caixa (fatura paga)
    activity_start TEXT,                         -- início de atividade (RBT12 proporcional no Simples)
    note TEXT,
    updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fiscal_revenue_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER NOT NULL,
    period TEXT NOT NULL,                        -- AAAA-MM
    amount_cents INTEGER NOT NULL,               -- receita bruta informada (meses sem faturas no sistema)
    note TEXT,
    replaced_at INTEGER, replaced_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fiscal_rev_hist ON fiscal_revenue_history(company_id, entity_id, period);
  CREATE TABLE IF NOT EXISTS fiscal_assessments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER NOT NULL,
    period_type TEXT NOT NULL,                   -- mensal | trimestral
    period TEXT NOT NULL,                        -- AAAA-MM | AAAA-Tn
    regime TEXT,
    status TEXT NOT NULL DEFAULT 'rascunho',     -- rascunho | conferido | substituido (nunca "pago")
    gross_cents INTEGER NOT NULL DEFAULT 0,
    total_cents INTEGER NOT NULL DEFAULT 0,
    data_json TEXT NOT NULL,
    checked_by INTEGER, checked_at INTEGER, check_note TEXT,
    replaced_at INTEGER, replaced_by_id INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fiscal_assess ON fiscal_assessments(company_id, entity_id, period_type, period, status);
  CREATE TABLE IF NOT EXISTS fiscal_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER NOT NULL,
    tributo TEXT NOT NULL,
    competence TEXT NOT NULL,                    -- AAAA-MM | AAAA-Tn | AAAA
    amount_cents INTEGER NOT NULL,
    paid_at TEXT NOT NULL,
    doc_number TEXT, note TEXT,
    file TEXT, file_name TEXT, mime TEXT, size INTEGER,
    voided_at INTEGER, voided_by INTEGER, void_reason TEXT, -- registro anulado (fica guardado)
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fiscal_payments ON fiscal_payments(company_id, entity_id, competence);
  CREATE TABLE IF NOT EXISTS fiscal_obligations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    key TEXT,                                    -- chave da carga de referência (não duplica)
    regime TEXT NOT NULL,                        -- simples | presumido | real | mei | todos
    name TEXT NOT NULL,
    tributo TEXT,                                -- liga à guia paga / apuração (das, pis, cofins, irpj, csll, iss)
    periodicity TEXT NOT NULL,                   -- mensal | trimestral | anual
    due_day INTEGER,                             -- dia do vencimento (NULL = a definir)
    last_business_day INTEGER NOT NULL DEFAULT 0,-- vence no último dia útil do mês
    month_offset INTEGER NOT NULL DEFAULT 1,     -- meses depois do fim do período (mensal/trimestral)
    annual_month INTEGER,                        -- anual: mês do vencimento no ano seguinte
    business_rule TEXT NOT NULL DEFAULT 'nenhuma', -- antecipa | posterga | nenhuma (fim de semana; feriados não)
    note TEXT, source TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fiscal_obligations ON fiscal_obligations(company_id, regime, active);`);
  // tipo de receita de cada item de fatura (NULL = locação)
  if (!d.prepare('PRAGMA table_info(invoice_items)').all().some((c) => c.name === 'fiscal_revenue_type')) d.exec('ALTER TABLE invoice_items ADD COLUMN fiscal_revenue_type TEXT');
});

// Frente SAL TAX: responsável e alerta por obrigação, cumprimento por competência/CNPJ e registro dos avisos enviados.
// Só ADICIONA (colunas novas e tabelas novas).
migration('097_fiscal_obrigacoes', (d) => {
  const cols = d.prepare('PRAGMA table_info(fiscal_obligations)').all().map((c) => c.name);
  if (!cols.includes('responsible_user_id')) d.exec('ALTER TABLE fiscal_obligations ADD COLUMN responsible_user_id INTEGER');
  if (!cols.includes('alert_days')) d.exec('ALTER TABLE fiscal_obligations ADD COLUMN alert_days INTEGER');
  d.exec(`
  CREATE TABLE IF NOT EXISTS fiscal_obligation_done (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    obligation_id INTEGER NOT NULL REFERENCES fiscal_obligations(id),
    entity_id INTEGER NOT NULL,
    competence TEXT NOT NULL,                    -- AAAA-MM | AAAA-Tn | AAAA
    done_date TEXT NOT NULL,                     -- quando foi cumprida (entregue/paga)
    protocol TEXT, note TEXT,
    done_by INTEGER NOT NULL, created_at INTEGER NOT NULL,
    undone_at INTEGER, undone_by INTEGER, undo_reason TEXT  -- desfeito (fica guardado)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_fiscal_ob_done ON fiscal_obligation_done(company_id, obligation_id, entity_id, competence) WHERE undone_at IS NULL;
  CREATE TABLE IF NOT EXISTS fiscal_alerts_sent (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    ref TEXT NOT NULL,                           -- ob:<id> (obrigação) | ret:<regra> (retenção a recolher)
    entity_id INTEGER NOT NULL,
    competence TEXT NOT NULL,
    kind TEXT NOT NULL,                          -- antes | atrasada
    user_id INTEGER NOT NULL,
    sent_at INTEGER NOT NULL,
    UNIQUE (company_id, ref, entity_id, competence, kind, user_id)
  );`);
});

// ========================================================================== CONSTANTES
export const DISCLAIMER = 'ESTIMATIVA gerencial para conferência com o contador. Não é guia, não é declaração e não substitui a apuração do contador. O sistema não emite NFS-e, não gera DAS/DARF e não transmite nada ao governo.';
export const TRIBUTOS = {
  das: 'DAS — Simples Nacional', irpj: 'IRPJ', csll: 'CSLL', pis: 'PIS', cofins: 'COFINS', iss: 'ISS', ibs: 'IBS', cbs: 'CBS', outro: 'Outro',
  // retenções na fonte em notas de serviços tomados (097, src/fiscal-retencoes.js): a guia do que a SAL reteve do fornecedor
  irrf_ret: 'IRRF retido (serviços tomados)', csrf_ret: 'PIS/COFINS/CSLL retidos (serviços tomados)', pis_ret: 'PIS retido (serviços tomados)',
  cofins_ret: 'COFINS retido (serviços tomados)', csll_ret: 'CSLL retida (serviços tomados)', inss_ret: 'INSS retido (serviços tomados)',
  iss_ret: 'ISS retido (serviços tomados)', outro_ret: 'Outra retenção (serviços tomados)',
};
export const TABLE_KINDS = {
  simples: 'Simples Nacional (anexo)', presumido: 'Lucro Presumido', real: 'Lucro Real (referência)', iss: 'ISS por município', ibs_cbs: 'Reforma tributária — IBS/CBS (simulação)',
};
export const ASSESS_STATUS = { rascunho: 'Rascunho (estimativa)', conferido: 'Conferido por pessoa', substituido: 'Substituído' };
export const PERIOD_TYPES = { mensal: 'Mensal', trimestral: 'Trimestral' };
export const PERIODICITIES = { mensal: 'Mensal', trimestral: 'Trimestral', anual: 'Anual' };
export const BUSINESS_RULES = { nenhuma: 'Não ajusta', antecipa: 'Antecipa para o dia útil anterior', posterga: 'Adia para o próximo dia útil' };
export const BASES = { competencia: 'Competência (emissão ou competência da fatura)', caixa: 'Caixa (faturas pagas, pela data do pagamento)' };
export const OBLIG_REGIMES = { todos: 'Todos os regimes', ...REGIMES };
export const NFSE = { status: 'bloqueado', pendencia: 'P-11', label: 'NFS-e: bloqueada — falta o certificado digital e o acesso à prefeitura', msg: 'A emissão de NFS-e depende do certificado digital, do webservice da prefeitura e da confirmação do regime tributário. Hoje só se REGISTRA a nota emitida fora do sistema, na fatura (🧾 Faturamento).' };
const CONFERIR = 'Valor de referência — CONFERIR COM O CONTADOR antes de usar.';

// ---------- carga de REFERÊNCIA (só por clique de uma pessoa; marcada "conferir com o contador") ----------
const REF_FROM = '2018-01-01';
/** Tipos de receita sugeridos. Só a classificação: o que for duvidoso fica "a definir" (NULL). */
export const REF_REVENUE_TYPES = [
  { key: 'locacao', name: 'Locação de veículos', in_gross: 1, iss_applies: 0, simples_anexo: 'III', simples_deduct_iss: 1,
    note: 'Locação de bens móveis em geral não sofre ISS (STF, Súmula Vinculante 31). No Simples, LC 123/2006 manda tributar a locação de bens móveis pelo Anexo III sem a parcela do ISS. Conferir com o contador.',
    source: 'STF, Súmula Vinculante 31; LC 123/2006, art. 18 (locação de bens móveis)' },
  { key: 'servicos', name: 'Serviços (taxas, lavagem, entrega e outros serviços)', in_gross: 1, iss_applies: null, simples_anexo: null, simples_deduct_iss: 0,
    note: 'Depende de qual serviço é (item da lista da LC 116/2003) e do município. ISS e anexo do Simples a definir com o contador.', source: 'LC 116/2003; LC 123/2006' },
  { key: 'venda_ativo', name: 'Venda de ativo / seminovo', in_gross: null, iss_applies: 0, simples_anexo: null, simples_deduct_iss: 0,
    note: 'Venda de bem do ativo imobilizado: se compõe ou não a receita bruta, e como se tributa o ganho de capital, depende do regime e do caso. A definir com o contador.', source: '—' },
  { key: 'reembolso', name: 'Reembolsos e multas repassadas', in_gross: 0, iss_applies: 0, simples_anexo: null, simples_deduct_iss: 0,
    note: 'Reembolso de despesa do cliente (multa de trânsito, combustível, avaria repassada pelo custo) em geral não é receita. Conferir com o contador caso a caso.', source: '—' },
  { key: 'outros', name: 'Outras receitas', in_gross: null, iss_applies: null, simples_anexo: null, simples_deduct_iss: 0, note: 'A definir com o contador.', source: '—' },
];
// Simples Nacional — Anexos I e III da LC 123/2006, na redação da LC 155/2016 (vigência 01/01/2018).
// Faixas de RBT12 (até), alíquota nominal (%) e parcela a deduzir (R$). Repartição dos tributos NÃO preenchida
// (o percentual do ISS na repartição é usado para tirar o ISS da locação: preencher com o contador).
const SIMPLES_SRC = 'LC 123/2006, Anexos I e III, redação da LC 155/2016 (vigência a partir de 01/01/2018); alíquota efetiva = (RBT12 × alíquota nominal − parcela a deduzir) ÷ RBT12 (LC 123/2006, art. 18, §1º-A)';
const faixas = (rows) => rows.map(([ate, aliq, pd]) => ({ ate_cents: ate * 100, aliquota: aliq, deduzir_cents: pd * 100, reparticao: null }));
export const REF_TABLES = [
  { kind: 'simples', scope: 'III', valid_from: REF_FROM, source: SIMPLES_SRC, note: `Anexo III (serviços; locação de bens móveis). ${CONFERIR} Repartição (parcela do ISS) a preencher.`,
    data: { anexo: 'III', faixas: faixas([[180000, 6, 0], [360000, 11.2, 9360], [720000, 13.5, 17640], [1800000, 16, 35640], [3600000, 21, 125640], [4800000, 33, 648000]]) } },
  { kind: 'simples', scope: 'I', valid_from: REF_FROM, source: SIMPLES_SRC, note: `Anexo I (comércio). ${CONFERIR}`,
    data: { anexo: 'I', faixas: faixas([[180000, 4, 0], [360000, 7.3, 5940], [720000, 9.5, 13860], [1800000, 10.7, 22500], [3600000, 14.3, 87300], [4800000, 19, 378000]]) } },
  { kind: 'presumido', scope: '', valid_from: REF_FROM,
    source: 'Lei 9.249/1995, arts. 3º (IRPJ 15% e adicional de 10% sobre o que passar de R$ 20.000/mês), 15 (presunção IRPJ: 32% para prestação de serviços em geral) e 20 (presunção CSLL: 32% para serviços); Lei 9.430/1996, arts. 1º e 4º (apuração trimestral; adicional R$ 60.000/trimestre); Lei 7.689/1988, art. 3º (CSLL 9%); Lei 9.718/1998 e Lei 9.715/1998 (PIS 0,65% e COFINS 3% cumulativos)',
    note: `Presunção de 32% para locação (a Receita Federal costuma enquadrar locação de bens móveis como serviço — confirmar). Venda de ativo: ganho de capital à parte (sem presunção). Percentuais podem ter mudado por lei posterior (ex.: acréscimo para faturamento alto): ${CONFERIR}`,
    data: { irpj_aliquota: 15, irpj_adicional_aliquota: 10, irpj_adicional_limite_mensal_cents: 2000000, csll_aliquota: 9, pis_aliquota: 0.65, cofins_aliquota: 3,
      presuncao: { locacao: { irpj: 32, csll: 32 }, servicos: { irpj: 32, csll: 32 }, venda_ativo: { irpj: null, csll: null }, outros: { irpj: null, csll: null } } } },
  { kind: 'real', scope: '', valid_from: REF_FROM,
    source: 'Lei 9.249/1995, art. 3º (IRPJ 15% + adicional 10%); Lei 9.430/1996, art. 4º; Lei 7.689/1988, art. 3º (CSLL 9%). PIS/COFINS não cumulativos (Leis 10.637/2002 e 10.833/2003) NÃO são calculados: dependem dos créditos',
    note: `Só referência: estima IRPJ/CSLL sobre o RESULTADO da Contabilidade gerencial (M15), sem adições e exclusões do LALUR. Não é o lucro real. ${CONFERIR}`,
    data: { irpj_aliquota: 15, irpj_adicional_aliquota: 10, irpj_adicional_limite_mensal_cents: 2000000, csll_aliquota: 9 } },
  { kind: 'ibs_cbs', scope: '', valid_from: '2026-01-01',
    source: 'EC 132/2023 (ADCT, regras de transição) e LC 214/2025. Ano-teste de 2026: CBS 0,9% e IBS 0,1% (compensáveis com PIS/COFINS). Alíquotas de referência dos anos seguintes ainda dependem de resolução do Senado.',
    note: `Simulação apenas. Só o ano-teste (2026) tem valor de referência; os demais anos ficam em branco para o contador preencher. ${CONFERIR}`,
    data: { anos: [
      { ano: 2026, cbs: 0.9, ibs: 0.1, nota: 'Ano-teste (valores de referência da lei; compensáveis com PIS/COFINS) — conferir' },
      { ano: 2027, cbs: null, ibs: null, nota: 'CBS passa a valer de fato; PIS/COFINS deixam de existir — alíquota a preencher' },
      { ano: 2028, cbs: null, ibs: null, nota: 'A preencher' },
      { ano: 2029, cbs: null, ibs: null, nota: 'Início da transição do IBS (redução gradual de ICMS/ISS) — a preencher' },
      { ano: 2030, cbs: null, ibs: null, nota: 'A preencher' }, { ano: 2031, cbs: null, ibs: null, nota: 'A preencher' },
      { ano: 2032, cbs: null, ibs: null, nota: 'A preencher' }, { ano: 2033, cbs: null, ibs: null, nota: 'Modelo completo (ICMS e ISS extintos) — a preencher' },
    ] } },
];
/** Obrigações sugeridas. Vencimento só onde a regra é conhecida; o resto fica "a definir" com o contador. */
export const REF_OBLIGATIONS = [
  { key: 'simples_das', regime: 'simples', name: 'DAS (pagamento do Simples Nacional) e PGDAS-D', tributo: 'das', periodicity: 'mensal', due_day: 20, month_offset: 1, business_rule: 'posterga',
    source: 'LC 123/2006, art. 21, III; Resolução CGSN 140/2018', note: 'Dia 20 do mês seguinte. Conferir a regra de dia não útil com o contador.' },
  { key: 'simples_defis', regime: 'simples', name: 'DEFIS (declaração anual do Simples)', periodicity: 'anual', due_day: 31, annual_month: 3, business_rule: 'nenhuma',
    source: 'Resolução CGSN 140/2018', note: 'Até 31 de março do ano seguinte. Conferir.' },
  { key: 'presumido_pis', regime: 'presumido', name: 'PIS (DARF)', tributo: 'pis', periodicity: 'mensal', due_day: 25, month_offset: 1, business_rule: 'antecipa',
    source: 'MP 2.158-35/2001, art. 18 (redação da Lei 11.933/2009)', note: 'Dia 25 do mês seguinte; antecipa se não for dia útil. Conferir.' },
  { key: 'presumido_cofins', regime: 'presumido', name: 'COFINS (DARF)', tributo: 'cofins', periodicity: 'mensal', due_day: 25, month_offset: 1, business_rule: 'antecipa',
    source: 'MP 2.158-35/2001, art. 18 (redação da Lei 11.933/2009)', note: 'Dia 25 do mês seguinte; antecipa se não for dia útil. Conferir.' },
  { key: 'presumido_irpj', regime: 'presumido', name: 'IRPJ trimestral (DARF, quota única)', tributo: 'irpj', periodicity: 'trimestral', last_business_day: 1, month_offset: 1, business_rule: 'nenhuma',
    source: 'Lei 9.430/1996, arts. 5º e 6º', note: 'Último dia útil do mês seguinte ao trimestre (pode ser parcelado em quotas). Conferir.' },
  { key: 'presumido_csll', regime: 'presumido', name: 'CSLL trimestral (DARF, quota única)', tributo: 'csll', periodicity: 'trimestral', last_business_day: 1, month_offset: 1, business_rule: 'nenhuma',
    source: 'Lei 9.430/1996, arts. 5º, 6º e 28', note: 'Último dia útil do mês seguinte ao trimestre. Conferir.' },
  { key: 'presumido_iss', regime: 'presumido', name: 'ISS municipal (se houver receita com ISS)', tributo: 'iss', periodicity: 'mensal', due_day: null, month_offset: 1, business_rule: 'nenhuma',
    source: 'Legislação do município', note: 'Vencimento definido pelo município: a preencher.' },
  { key: 'real_irpj', regime: 'real', name: 'IRPJ/CSLL (estimativa mensal ou trimestral)', tributo: 'irpj', periodicity: 'mensal', due_day: null, month_offset: 1, business_rule: 'nenhuma',
    source: 'Lei 9.430/1996', note: 'Depende da opção (trimestral ou anual com estimativas): a definir com o contador.' },
  { key: 'todos_efd_contrib', regime: 'presumido', name: 'EFD-Contribuições', periodicity: 'mensal', due_day: null, month_offset: 2, business_rule: 'nenhuma', source: 'Instrução normativa da RFB', note: 'Prazo a definir com o contador.' },
  { key: 'todos_dctfweb', regime: 'todos', name: 'DCTFWeb / EFD-Reinf', periodicity: 'mensal', due_day: null, month_offset: 1, business_rule: 'nenhuma', source: 'Instruções normativas da RFB', note: 'Prazo e obrigatoriedade a definir com o contador.' },
  { key: 'todos_ecf', regime: 'presumido', name: 'ECF (escrituração contábil fiscal)', periodicity: 'anual', due_day: null, annual_month: null, business_rule: 'nenhuma', source: 'Instrução normativa da RFB', note: 'Prazo a definir com o contador (feito pelo contador).' },
];

// ========================================================================== UTILITÁRIOS
const DIR = path.join(DATA_DIR, 'fiscal');
const MAX_FILE = 10 * 1024 * 1024;
const FILE_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const now = () => Math.floor(Date.now() / 1000);
/** Data de hoje em Cuiabá (UTC−4), AAAA-MM-DD. */
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const norm = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const QUARTER_RE = /^\d{4}-T[1-4]$/;
const KEY_RE = /^[a-z][a-z0-9_]{1,29}$/;
export const addMonths = (p, n) => { const [y, m] = p.split('-').map(Number); const t = y * 12 + (m - 1) + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
export const quarterOf = (p) => `${p.slice(0, 4)}-T${Math.floor((Number(p.slice(5, 7)) - 1) / 3) + 1}`;
const quarterMonths = (q) => { const y = q.slice(0, 4); const n = Number(q.slice(6)); return [1, 2, 3].map((i) => `${y}-${String((n - 1) * 3 + i).padStart(2, '0')}`); };
const monthEnd = (p) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const tri = (v) => (v === '' || v == null || v === 'null' || v === 'a_definir' ? null : truthy(v) || v === 'sim' ? 1 : 0);
/** Percentual (aceita vírgula). '' → null. */
function pct(v, label, { max = 100 } = {}) {
  if (v === '' || v == null) return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim().replace('%', '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > max) throw fail('PERCENTUAL_INVALIDO', `${label}: percentual inválido`);
  return Math.round(n * 10000) / 10000;
}
/** Valor em dinheiro de um campo: `${k}_cents` (inteiro em centavos) ou `${k}` (reais, aceita "1.234,56"). */
function moneyField(o, k, label) {
  const c = o?.[`${k}_cents`];
  if (c !== undefined && c !== null && c !== '') {
    const n = Number(c);
    if (!Number.isInteger(n) || n < 0) throw fail('VALOR_INVALIDO', `${label}: valor inválido`);
    return n;
  }
  const v = o?.[k];
  return v === '' || v == null ? null : parseCents(v, { label });
}
const pctOf = (cents, p) => (cents * p) / 100;            // sem arredondar (arredonda no fim de cada tributo)
const r2 = (n) => Math.round(n);

// ========================================================================== QUEM PODE
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários acessam o Fiscal. O Lion não vê, não calcula e não confere operação fiscal.');
  return actor.user;
}
function viewer(actor) {
  const u = human(actor);
  if (!['fiscal.ver', 'fiscal.gerenciar'].some((p) => can(actor, p))) throw new PermissionError('Sem permissão: ver o Fiscal');
  return u;
}
function manager(actor) {
  const u = human(actor);
  requirePerm(actor, 'fiscal.gerenciar', 'Sem permissão: alterar tabelas, salvar e conferir apurações e registrar guias (precisa de "Fiscal: gerenciar")');
  return u;
}
const who = (u) => ({ type: 'user', id: u.id });

// ========================================================================== EMPRESAS (CNPJ)
function entityRow(cid, id) {
  if (id === '' || id == null) {
    const d = db.prepare('SELECT * FROM legal_entities WHERE company_id = ? AND is_default = 1').get(cid);
    if (!d) throw fail('SEM_EMPRESA', 'Cadastre a empresa do grupo (CNPJ) em Ajustes › 🏢 Empresas e unidades');
    return d;
  }
  const e = db.prepare('SELECT * FROM legal_entities WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!e) throw fail('EMPRESA_INVALIDA', 'Empresa do grupo não encontrada');
  return e;
}
const entityName = (e) => (e ? `${e.fantasia || e.razao} · ${fmtDoc(e.cnpj)}` : '');
function settingsOf(cid, entityId) {
  return db.prepare('SELECT * FROM fiscal_entity_settings WHERE entity_id = ? AND company_id = ?').get(entityId, cid) || { entity_id: entityId, revenue_basis: 'competencia', activity_start: null, note: null };
}

export function getEntitySettings(cid, actor, entityId) {
  viewer(actor);
  const e = entityRow(cid, entityId);
  return { ...settingsOf(cid, e.id), entity_name: entityName(e) };
}
export function saveEntitySettings(cid, actor, entityId, b = {}) {
  const u = manager(actor);
  const e = entityRow(cid, entityId);
  const basis = b.revenue_basis || 'competencia';
  if (!BASES[basis]) throw fail('BASE_INVALIDA', 'Base da receita: competência ou caixa');
  const start = b.activity_start ? isoDate(b.activity_start) : null;
  if (b.activity_start && !start) throw fail('DATA_INVALIDA', 'Início de atividade: data inválida');
  db.prepare(`INSERT INTO fiscal_entity_settings (entity_id, company_id, revenue_basis, activity_start, note, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(entity_id) DO UPDATE SET revenue_basis = excluded.revenue_basis, activity_start = excluded.activity_start, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(e.id, cid, basis, start, txt(b.note, 500), u.id, now());
  audit(cid, who(u), 'fiscal.config_empresa', 'legal_entity', e.id, { base: basis, inicio_atividade: start });
  return getEntitySettings(cid, actor, e.id);
}

// ========================================================================== TIPOS DE RECEITA
const shapeType = (t) => ({
  ...t, in_gross_label: t.in_gross === 1 ? 'Sim' : t.in_gross === 0 ? 'Não' : 'A definir',
  iss_label: t.iss_applies === 1 ? 'Sim' : t.iss_applies === 0 ? 'Não' : 'A definir',
});
export function listRevenueTypes(cid, actor) {
  viewer(actor);
  return db.prepare('SELECT * FROM fiscal_revenue_types WHERE company_id = ? ORDER BY active DESC, id').all(cid).map(shapeType);
}
const typesMap = (cid) => new Map(db.prepare('SELECT * FROM fiscal_revenue_types WHERE company_id = ?').all(cid).map((t) => [t.key, t]));

/** Cria ou altera um tipo de receita (pela chave). A alteração fica na auditoria com os valores de antes. */
export function saveRevenueType(cid, actor, b = {}) {
  const u = manager(actor);
  const key = String(b.key || '').trim();
  if (!KEY_RE.test(key)) throw fail('CHAVE_INVALIDA', 'Chave do tipo: letras minúsculas, números e _ (ex.: locacao)');
  const cur = db.prepare('SELECT * FROM fiscal_revenue_types WHERE company_id = ? AND key = ?').get(cid, key);
  const name = txt(b.name, 120) || cur?.name;
  if (!name) throw fail('SEM_NOME', 'Informe o nome do tipo de receita');
  const anexo = b.simples_anexo === undefined ? cur?.simples_anexo ?? null : (txt(b.simples_anexo, 5) || '').toUpperCase() || null;
  if (anexo && !/^(I|II|III|IV|V)$/.test(anexo)) throw fail('ANEXO_INVALIDO', 'Anexo do Simples: I, II, III, IV ou V');
  const v = {
    name, simples_anexo: anexo,
    in_gross: b.in_gross === undefined ? cur?.in_gross ?? null : tri(b.in_gross),
    iss_applies: b.iss_applies === undefined ? cur?.iss_applies ?? null : tri(b.iss_applies),
    simples_deduct_iss: b.simples_deduct_iss === undefined ? cur?.simples_deduct_iss ?? 0 : (tri(b.simples_deduct_iss) ?? 0),
    note: b.note === undefined ? cur?.note ?? null : txt(b.note, 1000),
    source: b.source === undefined ? cur?.source ?? null : txt(b.source, 500),
    active: b.active === undefined ? cur?.active ?? 1 : truthy(b.active) ? 1 : 0,
  };
  const t = now();
  if (cur) {
    db.prepare('UPDATE fiscal_revenue_types SET name = ?, in_gross = ?, iss_applies = ?, simples_anexo = ?, simples_deduct_iss = ?, note = ?, source = ?, active = ?, updated_by = ?, updated_at = ? WHERE id = ?')
      .run(v.name, v.in_gross, v.iss_applies, v.simples_anexo, v.simples_deduct_iss, v.note, v.source, v.active, u.id, t, cur.id);
    const antes = Object.fromEntries(Object.keys(v).filter((k) => cur[k] !== v[k]).map((k) => [k, cur[k]]));
    audit(cid, who(u), 'fiscal.tipo_receita_alterado', 'fiscal_revenue_type', cur.id, { chave: key, antes, depois: Object.fromEntries(Object.keys(antes).map((k) => [k, v[k]])) });
  } else {
    const id = db.prepare(`INSERT INTO fiscal_revenue_types (company_id, key, name, in_gross, iss_applies, simples_anexo, simples_deduct_iss, note, source, active, created_by, created_at, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, key, v.name, v.in_gross, v.iss_applies, v.simples_anexo, v.simples_deduct_iss, v.note, v.source, v.active, u.id, t, u.id, t).lastInsertRowid;
    audit(cid, who(u), 'fiscal.tipo_receita_criado', 'fiscal_revenue_type', id, { chave: key });
  }
  return shapeType(db.prepare('SELECT * FROM fiscal_revenue_types WHERE company_id = ? AND key = ?').get(cid, key));
}

// ========================================================================== TABELAS VERSIONADAS
const shapeTable = (r) => ({ ...r, data: JSON.parse(r.data_json), data_json: undefined, kind_label: TABLE_KINDS[r.kind] || r.kind, active: !r.replaced_at });
export function listTables(cid, actor, { kind = '', all = '' } = {}) {
  viewer(actor);
  const conds = ['t.company_id = @cid']; const q = { cid };
  if (kind) { conds.push('t.kind = @kind'); q.kind = kind; }
  if (!truthy(all)) conds.push('t.replaced_at IS NULL');
  const rows = db.prepare(`SELECT t.*, u.name AS created_by_name, c.name AS checked_by_name FROM fiscal_tables t
    LEFT JOIN users u ON u.id = t.created_by LEFT JOIN users c ON c.id = t.checked_by
    WHERE ${conds.join(' AND ')} ORDER BY t.kind, t.scope, t.valid_from DESC, t.id DESC`).all(q);
  return rows.map(shapeTable);
}
/** Versão vigente na data (a de início mais recente até a data, que não foi substituída por correção). */
export function tableAt(cid, kind, scope, iso) {
  const r = db.prepare(`SELECT * FROM fiscal_tables WHERE company_id = ? AND kind = ? AND scope = ? AND valid_from <= ? AND replaced_at IS NULL
    ORDER BY valid_from DESC, id DESC LIMIT 1`).get(cid, kind, scope, iso);
  return r ? shapeTable(r) : null;
}
function issTableAt(cid, entity, iso) {
  const want = norm(`${entity.cidade || ''} ${entity.uf || ''}`);
  if (!want) return null;
  const scopes = db.prepare("SELECT DISTINCT scope FROM fiscal_tables WHERE company_id = ? AND kind = 'iss' AND replaced_at IS NULL").pluck().all(cid);
  const s = scopes.find((x) => norm(x) === want);
  return s ? tableAt(cid, 'iss', s, iso) : null;
}

function cleanTableData(kind, d = {}) {
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch { throw fail('DADOS_INVALIDOS', 'Dados da tabela inválidos'); } }
  if (kind === 'simples') {
    const list = Array.isArray(d.faixas) ? d.faixas : [];
    if (!list.length) throw fail('SEM_FAIXAS', 'Informe as faixas do anexo');
    let prev = 0;
    const out = list.map((f, i) => {
      const ate = moneyField(f, 'ate', `Faixa ${i + 1}: receita até`);
      if (!ate || ate <= prev) throw fail('FAIXAS_FORA_DE_ORDEM', `Faixa ${i + 1}: o limite precisa ser maior que o da faixa anterior`);
      prev = ate;
      const rep = f.reparticao && typeof f.reparticao === 'object' ? Object.fromEntries(['irpj', 'csll', 'cofins', 'pis', 'cpp', 'iss', 'icms'].map((k) => [k, pct(f.reparticao[k], `Faixa ${i + 1}: repartição ${k}`)])) : null;
      return { ate_cents: ate, aliquota: pct(f.aliquota, `Faixa ${i + 1}: alíquota nominal`), deduzir_cents: moneyField(f, 'deduzir', `Faixa ${i + 1}: parcela a deduzir`), reparticao: rep && Object.values(rep).some((x) => x != null) ? rep : null };
    });
    return { anexo: txt(d.anexo, 5), faixas: out };
  }
  if (kind === 'presumido' || kind === 'real') {
    const o = {
      irpj_aliquota: pct(d.irpj_aliquota, 'IRPJ'), irpj_adicional_aliquota: pct(d.irpj_adicional_aliquota, 'Adicional do IRPJ'),
      irpj_adicional_limite_mensal_cents: moneyField(d, 'irpj_adicional_limite_mensal', 'Limite mensal do adicional do IRPJ'),
      csll_aliquota: pct(d.csll_aliquota, 'CSLL'),
    };
    if (kind === 'presumido') {
      o.pis_aliquota = pct(d.pis_aliquota, 'PIS'); o.cofins_aliquota = pct(d.cofins_aliquota, 'COFINS');
      o.presuncao = {};
      for (const [k, v] of Object.entries(d.presuncao || {})) {
        if (!KEY_RE.test(k)) continue;
        o.presuncao[k] = { irpj: pct(v?.irpj, `Presunção IRPJ (${k})`), csll: pct(v?.csll, `Presunção CSLL (${k})`) };
      }
    }
    return o;
  }
  if (kind === 'iss') {
    const al = {};
    for (const [k, v] of Object.entries(d.aliquotas || {})) if (KEY_RE.test(k)) al[k] = pct(v, `ISS (${k})`, { max: 10 });
    return { aliquotas: al };
  }
  if (kind === 'ibs_cbs') {
    const anos = (Array.isArray(d.anos) ? d.anos : []).map((a) => {
      const ano = Number(a.ano);
      if (!Number.isInteger(ano) || ano < 2026 || ano > 2100) throw fail('ANO_INVALIDO', 'Ano inválido na tabela IBS/CBS');
      return { ano, cbs: pct(a.cbs, `CBS ${ano}`, { max: 50 }), ibs: pct(a.ibs, `IBS ${ano}`, { max: 50 }), nota: txt(a.nota, 300) };
    }).sort((x, y) => x.ano - y.ano);
    return { anos };
  }
  throw fail('TIPO_INVALIDO', 'Tipo de tabela inválido');
}

function insertTable(cid, uid, { kind, scope, valid_from, data, source, note, reference = 0 }) {
  return Number(db.prepare(`INSERT INTO fiscal_tables (company_id, kind, scope, valid_from, data_json, source, note, status, reference, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'conferir', ?, ?, ?)`).run(cid, kind, scope, valid_from, JSON.stringify(data), source || null, note || null, reference, uid, now()).lastInsertRowid);
}

/**
 * Cria uma VERSÃO de tabela (vale a partir de valid_from). Se já houver versão ativa com a mesma data, ela é
 * substituída (correção) e fica guardada. Toda versão nova nasce "conferir"; uma pessoa marca "conferido".
 */
export function saveTable(cid, actor, b = {}) {
  const u = manager(actor);
  const kind = b.kind;
  if (!TABLE_KINDS[kind]) throw fail('TIPO_INVALIDO', 'Tipo de tabela inválido');
  let scope = txt(b.scope, 80) || '';
  if (kind === 'simples') { scope = scope.toUpperCase(); if (!/^(I|II|III|IV|V)$/.test(scope)) throw fail('ANEXO_INVALIDO', 'Informe o anexo do Simples (I a V)'); }
  if (kind === 'iss' && !scope) throw fail('SEM_MUNICIPIO', 'Informe o município (Cidade/UF)');
  if (!['simples', 'iss'].includes(kind)) scope = '';
  const vf = isoDate(b.valid_from);
  if (!vf) throw fail('VIGENCIA', 'Informe a partir de quando vale a tabela');
  const data = cleanTableData(kind, b.data);
  if (kind === 'simples') data.anexo = scope;
  const source = txt(b.source, 1000); const note = txt(b.note, 1000);
  const id = db.transaction(() => {
    const prev = db.prepare('SELECT * FROM fiscal_tables WHERE company_id = ? AND kind = ? AND scope = ? AND valid_from = ? AND replaced_at IS NULL').get(cid, kind, scope, vf);
    const nid = insertTable(cid, u.id, { kind, scope, valid_from: vf, data, source: source ?? prev?.source, note: note ?? prev?.note });
    if (prev) db.prepare('UPDATE fiscal_tables SET replaced_at = ?, replaced_by = ?, replaced_by_id = ? WHERE id = ?').run(now(), u.id, nid, prev.id);
    audit(cid, who(u), prev ? 'fiscal.tabela_corrigida' : 'fiscal.tabela_versao', 'fiscal_table', nid, { tipo: kind, escopo: scope, vale_de: vf, substitui: prev?.id || null });
    return nid;
  })();
  return shapeTable(db.prepare('SELECT * FROM fiscal_tables WHERE id = ?').get(id));
}

/** Uma pessoa marca a versão como conferida (com o contador). */
export function checkTable(cid, actor, id) {
  const u = manager(actor);
  const r = db.prepare('SELECT * FROM fiscal_tables WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw fail('NAO_ENCONTRADO', 'Tabela não encontrada', 404);
  if (r.replaced_at) throw fail('SUBSTITUIDA', 'Esta versão foi substituída: confira a versão atual');
  db.prepare("UPDATE fiscal_tables SET status = 'conferido', checked_by = ?, checked_at = ? WHERE id = ?").run(u.id, now(), r.id);
  audit(cid, who(u), 'fiscal.tabela_conferida', 'fiscal_table', r.id, { tipo: r.kind, escopo: r.scope, vale_de: r.valid_from });
  return shapeTable(db.prepare('SELECT * FROM fiscal_tables WHERE id = ?').get(r.id));
}

/** Carrega a REFERÊNCIA (tipos de receita, tabelas e obrigações) — só por clique; não mexe no que já existe. */
export function seedReference(cid, actor) {
  const u = manager(actor);
  const out = { tipos: 0, tabelas: 0, obrigacoes: 0, ja_existiam: 0 };
  const t = now();
  db.transaction(() => {
    for (const r of REF_REVENUE_TYPES) {
      if (db.prepare('SELECT 1 FROM fiscal_revenue_types WHERE company_id = ? AND key = ?').get(cid, r.key)) { out.ja_existiam++; continue; }
      db.prepare(`INSERT INTO fiscal_revenue_types (company_id, key, name, in_gross, iss_applies, simples_anexo, simples_deduct_iss, note, source, active, created_by, created_at, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`).run(cid, r.key, r.name, r.in_gross, r.iss_applies, r.simples_anexo, r.simples_deduct_iss, r.note, r.source, u.id, t, u.id, t);
      out.tipos++;
    }
    for (const r of REF_TABLES) {
      if (db.prepare('SELECT 1 FROM fiscal_tables WHERE company_id = ? AND kind = ? AND scope = ? AND replaced_at IS NULL').get(cid, r.kind, r.scope)) { out.ja_existiam++; continue; }
      insertTable(cid, u.id, { ...r, reference: 1 });
      out.tabelas++;
    }
    for (const o of REF_OBLIGATIONS) {
      if (db.prepare('SELECT 1 FROM fiscal_obligations WHERE company_id = ? AND key = ?').get(cid, o.key)) { out.ja_existiam++; continue; }
      db.prepare(`INSERT INTO fiscal_obligations (company_id, key, regime, name, tributo, periodicity, due_day, last_business_day, month_offset, annual_month, business_rule, note, source, active, created_by, created_at, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`).run(cid, o.key, o.regime, o.name, o.tributo || null, o.periodicity, o.due_day ?? null, o.last_business_day ? 1 : 0,
        o.month_offset ?? 1, o.annual_month ?? null, o.business_rule || 'nenhuma', o.note || null, o.source || null, u.id, t, u.id, t);
      out.obrigacoes++;
    }
    audit(cid, who(u), 'fiscal.referencia_carregada', 'fiscal_table', null, out);
  })();
  return out;
}

// ========================================================================== RECEITA (faturas, M06)
/** Itens das faturas do CNPJ no mês, com o desconto da fatura rateado pelos itens. */
function itemsOf(cid, entityId, period, basis) {
  const where = basis === 'caixa'
    ? "i.status = 'paga' AND substr(i.paid_at, 1, 7) = @p"
    : "i.status != 'cancelada' AND COALESCE(i.competence, substr(i.issue_date, 1, 7)) = @p";
  const rows = db.prepare(`SELECT i.id AS invoice_id, i.number, i.customer_name, i.issue_date, i.paid_at, i.competence, i.subtotal_cents, i.discount_cents, i.total_cents AS invoice_total,
      it.id AS item_id, it.position, it.description, it.total_cents, COALESCE(it.fiscal_revenue_type, 'locacao') AS revenue_type, it.fiscal_revenue_type
    FROM invoices i JOIN invoice_items it ON it.invoice_id = i.id
    WHERE i.company_id = @cid AND i.entity_id = @ent AND ${where} ORDER BY +i.number, it.position`).all({ cid, ent: entityId, p: period });
  // 216 (P-212e): "+i.number" ordena exatamente como "i.number" (o "+" não muda valor nem regra de ordenação); só impede o
  // banco de escolher o índice único (CNPJ, número) "porque já vem em ordem" e ler TODAS as faturas do CNPJ a cada mês.
  // Com os índices idx216_invoices_competencia / idx216_invoices_pago_mes ele lê só as faturas do mês pedido.
  const byInv = new Map();
  for (const r of rows) { if (!byInv.has(r.invoice_id)) byInv.set(r.invoice_id, []); byInv.get(r.invoice_id).push(r); }
  for (const list of byInv.values()) {
    const { subtotal_cents: sub, discount_cents: disc } = list[0];
    let given = 0;
    list.forEach((r, i) => {
      const share = i === list.length - 1 ? disc - given : (sub ? Math.round((disc * r.total_cents) / sub) : 0);
      given += share; r.net_cents = r.total_cents - share;
    });
  }
  return rows;
}
/** Receita do mês por tipo (faturas). */
function monthRevenue(cid, entityId, period, basis, types) {
  const items = itemsOf(cid, entityId, period, basis);
  const byType = {};
  for (const it of items) byType[it.revenue_type] = (byType[it.revenue_type] || 0) + it.net_cents;
  let gross = 0; let excluded = 0; let pending = 0;
  for (const [k, c] of Object.entries(byType)) {
    const t = types.get(k);
    if (t?.in_gross === 1) gross += c; else if (t?.in_gross === 0) excluded += c; else pending += c;
  }
  return { by_type: byType, gross_cents: gross, excluded_cents: excluded, pending_cents: pending, invoices: new Set(items.map((x) => x.invoice_id)).size, items: items.length };
}
const manualRevenue = (cid, entityId, period) => db.prepare('SELECT * FROM fiscal_revenue_history WHERE company_id = ? AND entity_id = ? AND period = ? AND replaced_at IS NULL ORDER BY id DESC LIMIT 1').get(cid, entityId, period) || null;

/** RBT12: receita bruta dos 12 meses ANTERIORES ao período (meses informados à mão substituem as faturas daquele mês). */
export function rbt12(cid, entityId, period, { basis = 'competencia', types = typesMap(cid), activityStart = null, currentGross = 0 } = {}) {
  const months = [];
  for (let i = 12; i >= 1; i--) {
    const p = addMonths(period, -i);
    const man = manualRevenue(cid, entityId, p);
    const gross = man ? man.amount_cents : monthRevenue(cid, entityId, p, basis, types).gross_cents;
    months.push({ period: p, gross_cents: gross, source: man ? 'informado' : 'faturas' });
  }
  let total = months.reduce((s, m) => s + m.gross_cents, 0);
  let rule = 'soma dos 12 meses anteriores';
  const startP = activityStart ? activityStart.slice(0, 7) : null;
  if (startP && startP > addMonths(period, -12)) {
    // início de atividade: média dos meses de atividade anteriores × 12; no primeiro mês, a receita do próprio mês × 12
    const active = months.filter((m) => m.period >= startP);
    if (!active.length || startP >= period) { total = currentGross * 12; rule = 'início de atividade: receita do próprio mês × 12'; }
    else { total = Math.round((active.reduce((s, m) => s + m.gross_cents, 0) / active.length) * 12); rule = `início de atividade: média de ${active.length} mês(es) × 12`; }
  }
  return { total_cents: total, months, rule };
}

// ========================================================================== CÁLCULO
function simplesRate(table, rbt) {
  const fx = table.data.faixas;
  const idx = fx.findIndex((f) => rbt <= f.ate_cents);
  if (idx < 0) return { error: `RBT12 ${brl(rbt)} acima da última faixa do Anexo ${table.scope} (limite do Simples): não calculado — falar com o contador` };
  const f = fx[idx];
  if (f.aliquota == null) return { error: `Anexo ${table.scope}, faixa ${idx + 1}: alíquota nominal não preenchida` };
  const nominal = f.aliquota / 100;
  const eff = rbt > 0 ? Math.max(0, (rbt * nominal - (f.deduzir_cents || 0)) / rbt) : nominal;
  return { faixa: idx + 1, nominal: f.aliquota, deduzir_cents: f.deduzir_cents || 0, efetiva: Math.round(eff * 1e8) / 1e6, efetiva_frac: eff, reparticao: f.reparticao };
}

/**
 * Apuração ESTIMADA (prévia, nada é salvo). periodType mensal (AAAA-MM) ou trimestral (AAAA-Tn).
 * Usa o regime do CNPJ no período (entity_tax_regimes) e as tabelas vigentes no início do período.
 */
export function computeAssessment(cid, entityId, periodType = 'mensal', period = '') {
  const e = entityRow(cid, entityId);
  if (!PERIOD_TYPES[periodType]) throw fail('TIPO_PERIODO', 'Período: mensal ou trimestral');
  if (periodType === 'mensal' && !MONTH_RE.test(period)) throw fail('PERIODO_INVALIDO', 'Mês inválido (ex.: 11/2026)');
  if (periodType === 'trimestral' && !QUARTER_RE.test(period)) throw fail('PERIODO_INVALIDO', 'Trimestre inválido (1º ao 4º trimestre do ano)');
  const months = periodType === 'mensal' ? [period] : quarterMonths(period);
  const start = `${months[0]}-01`; const end = monthEnd(months[months.length - 1]);
  const st = settingsOf(cid, e.id);
  const types = typesMap(cid);
  const warnings = []; const tables = new Map(); const tributos = [];
  const useTable = (t) => { if (t) tables.set(t.id, { id: t.id, kind: t.kind, kind_label: t.kind_label, scope: t.scope, valid_from: t.valid_from, status: t.status, source: t.source }); return t; };
  const regime = regimeAt(e.id, start);
  const regimeEnd = regimeAt(e.id, end);
  if (regime !== regimeEnd) warnings.push(`O regime muda dentro do período (${REGIMES[regime] || 'sem regime'} → ${REGIMES[regimeEnd] || 'sem regime'}): a estimativa usa o regime do início. Conferir com o contador.`);
  if (!types.size) warnings.push('Não há tipos de receita cadastrados: carregue a referência ou cadastre na aba 📚 Tabelas.');

  // receita por mês e por tipo
  const perMonth = months.map((p) => ({ period: p, ...monthRevenue(cid, e.id, p, st.revenue_basis, types) }));
  const byType = {};
  for (const m of perMonth) for (const [k, c] of Object.entries(m.by_type)) byType[k] = (byType[k] || 0) + c;
  const gross = perMonth.reduce((s, m) => s + m.gross_cents, 0);
  const pendingTypes = Object.keys(byType).filter((k) => types.get(k)?.in_gross == null && byType[k]);
  if (pendingTypes.length) warnings.push(`Receita de tipo "a definir" ficou FORA do cálculo: ${pendingTypes.map((k) => `${types.get(k)?.name || k} (${brl(byType[k])})`).join(', ')}. Defina com o contador se compõe a receita bruta.`);
  const unknown = Object.keys(byType).filter((k) => !types.has(k));
  if (unknown.length) warnings.push(`Itens com tipo de receita não cadastrado: ${unknown.join(', ')}.`);
  const receita = Object.entries(byType).map(([k, c]) => ({ key: k, name: types.get(k)?.name || k, cents: c, in_gross: types.get(k)?.in_gross ?? null }));
  const grossOf = (k) => (types.get(k)?.in_gross === 1 ? byType[k] || 0 : 0);
  const grossKeys = Object.keys(byType).filter((k) => types.get(k)?.in_gross === 1);
  const add = (key, base, aliquota, valor, extra = {}) => tributos.push({ key, label: TRIBUTOS[key] || key, base_cents: base == null ? null : r2(base), aliquota, valor_cents: valor == null ? null : r2(valor), competence: periodType === 'mensal' ? period : null, ...extra });
  let rbtInfo = null;

  if (!regime) warnings.push('CNPJ sem regime tributário cadastrado para o período (Ajustes › 🏢 Empresas e unidades): nada calculado.');
  else if (regime === 'mei') warnings.push('MEI: o DAS-MEI é um valor fixo mensal — não calculado aqui. Registre a guia paga.');
  else if (regime === 'simples') {
    if (periodType === 'trimestral') warnings.push('Simples Nacional é apurado por mês: a apuração trimestral soma os meses.');
    let total = 0; const detalhe = [];
    for (const m of perMonth) {
      const r = rbt12(cid, e.id, m.period, { basis: st.revenue_basis, types, activityStart: st.activity_start, currentGross: m.gross_cents });
      if (m.period === months[0]) rbtInfo = r;
      for (const k of Object.keys(m.by_type).filter((x) => types.get(x)?.in_gross === 1)) {
        const t = types.get(k); const base = m.by_type[k];
        if (!t.simples_anexo) { warnings.push(`${t.name}: anexo do Simples não definido (tipos de receita) — não calculado.`); detalhe.push({ period: m.period, key: k, base_cents: base, error: 'sem anexo' }); continue; }
        const table = useTable(tableAt(cid, 'simples', t.simples_anexo, `${m.period}-01`));
        if (!table) { warnings.push(`Sem tabela do Anexo ${t.simples_anexo} vigente em ${m.period}.`); detalhe.push({ period: m.period, key: k, base_cents: base, error: 'sem tabela' }); continue; }
        const rate = simplesRate(table, r.total_cents);
        if (rate.error) { warnings.push(rate.error); detalhe.push({ period: m.period, key: k, base_cents: base, error: rate.error }); continue; }
        let frac = rate.efetiva_frac; let issNote = null;
        if (t.simples_deduct_iss) {
          const issShare = rate.reparticao?.iss;
          if (issShare == null) { warnings.push(`${t.name}: a tabela do Anexo ${t.simples_anexo} não tem a parcela do ISS na repartição (faixa ${rate.faixa}) — estimado SEM tirar o ISS (pode ficar acima do devido).`); issNote = 'ISS não deduzido (repartição não preenchida)'; }
          else { frac *= (1 - issShare / 100); issNote = `sem a parcela do ISS (${issShare}% da repartição)`; }
        }
        const v = base * frac; total += v;
        detalhe.push({ period: m.period, key: k, name: t.name, anexo: t.simples_anexo, base_cents: base, rbt12_cents: r.total_cents, faixa: rate.faixa, nominal: rate.nominal, deduzir_cents: rate.deduzir_cents, efetiva: Math.round(frac * 1e8) / 1e6, valor_cents: r2(v), obs: issNote });
      }
    }
    if (rbtInfo && rbtInfo.total_cents > 360000000) warnings.push('RBT12 acima de R$ 3,6 milhões (sublimite): ISS/ICMS podem ter de ser recolhidos fora do DAS — conferir com o contador.');
    const valid = detalhe.filter((x) => !x.error);
    add('das', valid.reduce((s, x) => s + x.base_cents, 0), valid.length && gross ? Math.round((total / valid.reduce((s, x) => s + x.base_cents, 0)) * 1e8) / 1e6 : null, valid.length ? total : (grossKeys.length ? null : 0), { detalhe });
  } else if (regime === 'presumido' || regime === 'real') {
    // PIS/COFINS (cumulativo, só Presumido) e ISS (mensais)
    const table = useTable(tableAt(cid, regime, '', start));
    if (!table) warnings.push(`Sem tabela do ${REGIMES[regime]} vigente em ${start}: carregue a referência ou cadastre na aba 📚 Tabelas.`);
    if (regime === 'presumido' && table) {
      for (const [k, label] of [['pis', 'pis_aliquota'], ['cofins', 'cofins_aliquota']]) {
        const a = table.data[label];
        if (a == null) { warnings.push(`${TRIBUTOS[k]}: alíquota não preenchida na tabela.`); add(k, gross, null, null); } else add(k, gross, a, pctOf(gross, a), { obs: 'regime cumulativo, sobre a receita bruta' });
      }
    }
    if (regime === 'real') warnings.push('Lucro Real: PIS/COFINS não cumulativos não são estimados (dependem dos créditos). Conferir com o contador.');
    // ISS
    const issKeys = grossKeys.filter((k) => types.get(k)?.iss_applies === 1);
    const issUndef = grossKeys.filter((k) => types.get(k)?.iss_applies == null);
    if (issUndef.length) warnings.push(`ISS a definir para: ${issUndef.map((k) => types.get(k)?.name || k).join(', ')} (não calculado).`);
    if (issKeys.length) {
      const it = useTable(issTableAt(cid, e, start));
      if (!it) { warnings.push(`Sem alíquota de ISS cadastrada para o município do CNPJ (${e.cidade || '?'}/${e.uf || '?'}) — ISS não calculado.`); add('iss', issKeys.reduce((s, k) => s + grossOf(k), 0), null, null); }
      else {
        let v = 0; let base = 0; const miss = [];
        for (const k of issKeys) { const a = it.data.aliquotas?.[k]; if (a == null) { miss.push(types.get(k)?.name || k); continue; } base += grossOf(k); v += pctOf(grossOf(k), a); }
        if (miss.length) warnings.push(`ISS sem alíquota no município para: ${miss.join(', ')}.`);
        add('iss', base, base ? Math.round((v / base) * 1e8) / 1e6 : null, v, { obs: it.scope });
      }
    }
    // IRPJ/CSLL
    if (periodType === 'mensal') warnings.push(regime === 'presumido' ? 'IRPJ e CSLL do Lucro Presumido são apurados por TRIMESTRE: use a apuração trimestral.' : 'Lucro Real: IRPJ/CSLL estimados só na apuração trimestral (a partir do resultado da Contabilidade).');
    else if (table) {
      const lim = (table.data.irpj_adicional_limite_mensal_cents || 0) * months.length;
      if (regime === 'presumido') {
        const miss = grossKeys.filter((k) => table.data.presuncao?.[k]?.irpj == null || table.data.presuncao?.[k]?.csll == null).map((k) => types.get(k)?.name || k);
        if (miss.length) warnings.push(`Sem percentual de presunção para: ${miss.join(', ')} — essa receita ficou fora da base do IRPJ/CSLL.`);
        const bIrpj = grossKeys.reduce((s, k) => s + (table.data.presuncao?.[k]?.irpj != null && table.data.presuncao?.[k]?.csll != null ? pctOf(grossOf(k), table.data.presuncao[k].irpj) : 0), 0);
        const bCsll = grossKeys.reduce((s, k) => s + (table.data.presuncao?.[k]?.irpj != null && table.data.presuncao?.[k]?.csll != null ? pctOf(grossOf(k), table.data.presuncao[k].csll) : 0), 0);
        const irpj = table.data.irpj_aliquota == null ? null : pctOf(bIrpj, table.data.irpj_aliquota) + (table.data.irpj_adicional_aliquota ? pctOf(Math.max(0, bIrpj - lim), table.data.irpj_adicional_aliquota) : 0);
        add('irpj', bIrpj, table.data.irpj_aliquota, irpj, { competence: period, obs: `presunção sobre a receita; adicional de ${table.data.irpj_adicional_aliquota ?? '—'}% sobre o que passar de ${brl(lim)} no período` });
        add('csll', bCsll, table.data.csll_aliquota, table.data.csll_aliquota == null ? null : pctOf(bCsll, table.data.csll_aliquota), { competence: period, obs: 'presunção sobre a receita' });
      } else {
        const hasEntries = db.prepare("SELECT 1 FROM acc_entries WHERE company_id = ? AND entity_id = ? AND status = 'lancado' AND date BETWEEN ? AND ? LIMIT 1").get(cid, e.id, start, end);
        if (!hasEntries) { warnings.push('Lucro Real: não há lançamentos contábeis (M15) neste CNPJ e período — IRPJ/CSLL não estimados.'); add('irpj', null, null, null, { competence: period }); add('csll', null, null, null, { competence: period }); }
        else {
          const d = dreData(cid, { from: start, to: end, entity_id: e.id });
          const base = Math.max(0, d.resultado_cents); const obs = `resultado gerencial da Contabilidade (${brl(d.resultado_cents)}), sem LALUR`;
          const irpj = table.data.irpj_aliquota == null ? null : pctOf(base, table.data.irpj_aliquota) + (table.data.irpj_adicional_aliquota ? pctOf(Math.max(0, base - lim), table.data.irpj_adicional_aliquota) : 0);
          add('irpj', base, table.data.irpj_aliquota, irpj, { competence: period, obs });
          add('csll', base, table.data.csll_aliquota, table.data.csll_aliquota == null ? null : pctOf(base, table.data.csll_aliquota), { competence: period, obs });
        }
      }
    }
    if (periodType === 'trimestral') for (const t of tributos.filter((x) => ['pis', 'cofins', 'iss'].includes(x.key))) { t.informativo = true; t.obs = `${t.obs ? `${t.obs}; ` : ''}soma do trimestre — os vencimentos são mensais (veja a apuração de cada mês)`; }
  }
  // vencimentos (calendário configurável)
  for (const t of tributos) {
    const comp = t.competence || (periodType === 'mensal' ? period : null);
    if (!comp) continue;
    const ob = db.prepare('SELECT * FROM fiscal_obligations WHERE company_id = ? AND active = 1 AND tributo = ? AND regime IN (?, ?) ORDER BY regime = ? DESC LIMIT 1').get(cid, t.key, regime, 'todos', regime);
    t.vencimento = ob ? dueDate(ob, comp) : null;
  }
  const nfs = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS total FROM invoice_nfs WHERE company_id = ? AND entity_id = ? AND voided_at IS NULL AND issued_at BETWEEN ? AND ?`).get(cid, e.id, start, end);
  const total = tributos.filter((x) => !x.informativo || periodType === 'mensal').reduce((s, x) => s + (x.valor_cents || 0), 0);
  return {
    entity: { id: e.id, name: entityName(e), cidade: e.cidade, uf: e.uf }, period_type: periodType, period, months, from: start, to: end,
    regime, regime_label: REGIMES[regime] || 'Sem regime cadastrado', revenue_basis: st.revenue_basis, revenue_basis_label: BASES[st.revenue_basis],
    receita, receita_bruta_cents: gross, receita_excluida_cents: perMonth.reduce((s, m) => s + m.excluded_cents, 0), receita_a_definir_cents: perMonth.reduce((s, m) => s + m.pending_cents, 0),
    faturas: perMonth.reduce((s, m) => s + m.invoices, 0), por_mes: perMonth.map(({ by_type: _b, ...m }) => m),
    notas_registradas: { quantidade: nfs.n, total_cents: nfs.total, nfse: NFSE.label },
    rbt12: rbtInfo, tributos, total_estimado_cents: total, tabelas: [...tables.values()], warnings, disclaimer: DISCLAIMER, calculado_em: today(),
  };
}
export function previewAssessment(cid, actor, b = {}) {
  viewer(actor);
  return computeAssessment(cid, b.entity_id, b.period_type || 'mensal', b.period || '');
}

// ---------- fotografias (rascunho → conferido; nunca "pago") ----------
const shapeAssess = (a) => ({ ...a, data: JSON.parse(a.data_json), data_json: undefined, status_label: ASSESS_STATUS[a.status] || a.status });
export function listAssessments(cid, actor, { entity_id = '', status = '', all = '' } = {}) {
  viewer(actor);
  const conds = ['a.company_id = @cid']; const p = { cid };
  if (entity_id) { conds.push('a.entity_id = @ent'); p.ent = Number(entity_id); }
  if (status) { conds.push('a.status = @st'); p.st = status; } else if (!truthy(all)) conds.push("a.status != 'substituido'");
  return ((brutas) => levarTeto(brutas, brutas
    .map((a) => ({ ...a, entity_name: entityName(a), status_label: ASSESS_STATUS[a.status], regime_label: REGIMES[a.regime] || '—' }))))(comTeto(`SELECT a.id, a.entity_id, a.period_type, a.period, a.regime, a.status, a.gross_cents, a.total_cents, a.created_at, a.checked_at, a.check_note, a.replaced_by_id,
      le.razao, le.fantasia, le.cnpj, u.name AS created_by_name, c.name AS checked_by_name
    FROM fiscal_assessments a JOIN legal_entities le ON le.id = a.entity_id LEFT JOIN users u ON u.id = a.created_by LEFT JOIN users c ON c.id = a.checked_by
    WHERE ${conds.join(' AND ')} ORDER BY a.period DESC, a.id DESC`, [p], 300));
}
export function assessmentDetail(cid, actor, id) {
  viewer(actor);
  const a = db.prepare('SELECT * FROM fiscal_assessments WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!a) throw fail('NAO_ENCONTRADO', 'Apuração não encontrada', 404);
  return shapeAssess(a);
}
/** Salva a fotografia da apuração como RASCUNHO. As anteriores do mesmo CNPJ/período viram "substituído" (ficam guardadas). */
export function saveAssessment(cid, actor, b = {}) {
  const u = manager(actor);
  const r = computeAssessment(cid, b.entity_id, b.period_type || 'mensal', b.period || '');
  const id = db.transaction(() => {
    const nid = Number(db.prepare(`INSERT INTO fiscal_assessments (company_id, entity_id, period_type, period, regime, status, gross_cents, total_cents, data_json, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, 'rascunho', ?, ?, ?, ?, ?)`).run(cid, r.entity.id, r.period_type, r.period, r.regime, r.receita_bruta_cents, r.total_estimado_cents, JSON.stringify(r), u.id, now()).lastInsertRowid);
    db.prepare("UPDATE fiscal_assessments SET status = 'substituido', replaced_at = ?, replaced_by_id = ? WHERE company_id = ? AND entity_id = ? AND period_type = ? AND period = ? AND status != 'substituido' AND id != ?")
      .run(now(), nid, cid, r.entity.id, r.period_type, r.period, nid);
    audit(cid, who(u), 'fiscal.apuracao_salva', 'fiscal_assessment', nid, { entity_id: r.entity.id, periodo: r.period, tipo: r.period_type, regime: r.regime, total_cents: r.total_estimado_cents });
    return nid;
  })();
  return assessmentDetail(cid, actor, id);
}
/** Uma PESSOA com fiscal.gerenciar marca a apuração como conferida. O Lion nunca confere. Nunca vira "pago". */
export function checkAssessment(cid, actor, id, b = {}) {
  const u = manager(actor);
  const a = db.prepare('SELECT * FROM fiscal_assessments WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!a) throw fail('NAO_ENCONTRADO', 'Apuração não encontrada', 404);
  if (a.status !== 'rascunho') throw fail('SITUACAO', a.status === 'conferido' ? 'Esta apuração já foi conferida' : 'Esta apuração foi substituída por outra mais nova');
  db.prepare("UPDATE fiscal_assessments SET status = 'conferido', checked_by = ?, checked_at = ?, check_note = ? WHERE id = ?").run(u.id, now(), txt(b.note, 1000), a.id);
  audit(cid, who(u), 'fiscal.apuracao_conferida', 'fiscal_assessment', a.id, { entity_id: a.entity_id, periodo: a.period, total_cents: a.total_cents });
  return assessmentDetail(cid, actor, a.id);
}

// ========================================================================== ITENS DAS FATURAS (tipo de receita)
export function listItems(cid, actor, b = {}) {
  viewer(actor);
  const e = entityRow(cid, b.entity_id);
  if (!MONTH_RE.test(b.period || '')) throw fail('PERIODO_INVALIDO', 'Mês inválido (ex.: 11/2026)');
  const types = typesMap(cid);
  return itemsOf(cid, e.id, b.period, settingsOf(cid, e.id).revenue_basis).map((it) => ({ ...it, revenue_type_name: types.get(it.revenue_type)?.name || it.revenue_type }));
}
export function classifyItems(cid, actor, b = {}) {
  const u = manager(actor);
  const type = String(b.revenue_type || '');
  const t = db.prepare('SELECT * FROM fiscal_revenue_types WHERE company_id = ? AND key = ? AND active = 1').get(cid, type);
  if (!t) throw fail('TIPO_INVALIDO', 'Tipo de receita não cadastrado');
  const ids = (Array.isArray(b.item_ids) ? b.item_ids : [b.item_ids]).map(Number).filter(Boolean);
  if (!ids.length) throw fail('SEM_ITENS', 'Escolha os itens');
  let n = 0;
  db.transaction(() => {
    for (const id of ids) {
      const it = db.prepare('SELECT it.id, it.fiscal_revenue_type FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id WHERE it.id = ? AND i.company_id = ?').get(id, cid);
      if (!it) throw fail('ITEM_INVALIDO', 'Item de fatura não encontrado');
      db.prepare('UPDATE invoice_items SET fiscal_revenue_type = ? WHERE id = ?').run(type, it.id);
      audit(cid, who(u), 'fiscal.item_classificado', 'invoice_item', it.id, { de: it.fiscal_revenue_type || 'locacao', para: type });
      n++;
    }
  })();
  return { updated: n };
}

// ========================================================================== RECEITA DE MESES ANTERIORES (RBT12)
export function listRevenueHistory(cid, actor, { entity_id = '' } = {}) {
  viewer(actor);
  const e = entityRow(cid, entity_id);
  return db.prepare(`SELECT h.*, u.name AS created_by_name FROM fiscal_revenue_history h LEFT JOIN users u ON u.id = h.created_by
    WHERE h.company_id = ? AND h.entity_id = ? ORDER BY h.period DESC, h.id DESC`).all(cid, e.id).map((h) => ({ ...h, active: !h.replaced_at }));
}
/** Informa a receita bruta de um mês (ex.: antes do sistema). Um valor novo substitui o anterior (que fica guardado). */
export function saveRevenueHistory(cid, actor, b = {}) {
  const u = manager(actor);
  const e = entityRow(cid, b.entity_id);
  if (!MONTH_RE.test(b.period || '')) throw fail('PERIODO_INVALIDO', 'Mês inválido (ex.: 11/2026)');
  const amount = parseCents(b.amount, { label: 'Receita bruta' });
  if (amount == null) throw fail('SEM_VALOR', 'Informe a receita bruta do mês');
  const id = db.transaction(() => {
    const nid = Number(db.prepare('INSERT INTO fiscal_revenue_history (company_id, entity_id, period, amount_cents, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(cid, e.id, b.period, amount, txt(b.note, 300), u.id, now()).lastInsertRowid);
    db.prepare('UPDATE fiscal_revenue_history SET replaced_at = ?, replaced_by = ? WHERE company_id = ? AND entity_id = ? AND period = ? AND replaced_at IS NULL AND id != ?').run(now(), u.id, cid, e.id, b.period, nid);
    audit(cid, who(u), 'fiscal.receita_informada', 'legal_entity', e.id, { periodo: b.period, valor_cents: amount });
    return nid;
  })();
  return { id, list: listRevenueHistory(cid, actor, { entity_id: e.id }) };
}

// ========================================================================== GUIAS PAGAS
const validCompetence = (c) => MONTH_RE.test(c) || QUARTER_RE.test(c) || /^\d{4}$/.test(c);
function storeFile(file) {
  if (!file?.buffer?.length) return null;
  if (file.buffer.length > MAX_FILE) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 10 MB');
  const mime = sniffMime(file.buffer);
  if (!FILE_MIMES.includes(mime)) throw fail('ARQUIVO_INVALIDO', 'Envie PDF ou imagem (JPG, PNG ou WEBP)');
  fs.mkdirSync(DIR, { recursive: true });
  const name = `${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `fiscal:${name}`));
  return { file: name, file_name: txt(file.originalname, 120) || (mime === 'application/pdf' ? 'comprovante.pdf' : 'imagem'), mime, size: file.buffer.length };
}
export function listPayments(cid, actor, { entity_id = '', competence = '', all = '' } = {}) {
  viewer(actor);
  const conds = ['p.company_id = @cid']; const q = { cid };
  if (entity_id) { conds.push('p.entity_id = @ent'); q.ent = Number(entity_id); }
  if (competence) { conds.push('p.competence LIKE @comp'); q.comp = `${competence}%`; }
  if (!truthy(all)) conds.push('p.voided_at IS NULL');
  return ((brutas) => levarTeto(brutas, brutas
    .map((p) => ({ ...p, has_file: !!p.has_file, entity_name: entityName(p), tributo_label: TRIBUTOS[p.tributo] || p.tributo }))))(comTeto(`SELECT p.id, p.entity_id, p.tributo, p.competence, p.amount_cents, p.paid_at, p.doc_number, p.note, p.file_name, p.mime, (p.file IS NOT NULL) AS has_file,
      p.voided_at, p.void_reason, p.created_at, le.razao, le.fantasia, le.cnpj, u.name AS created_by_name
    FROM fiscal_payments p JOIN legal_entities le ON le.id = p.entity_id LEFT JOIN users u ON u.id = p.created_by
    WHERE ${conds.join(' AND ')} ORDER BY p.competence DESC, p.id DESC`, [q], 500));
}
export function registerPayment(cid, actor, b = {}, file = null) {
  const u = manager(actor);
  const e = entityRow(cid, b.entity_id);
  if (!TRIBUTOS[b.tributo]) throw fail('TRIBUTO_INVALIDO', 'Escolha o tributo');
  const comp = String(b.competence || '').trim().toUpperCase();
  if (!validCompetence(comp)) throw fail('COMPETENCIA', 'Competência: informe o mês (ex.: 11/2026), o trimestre (ex.: 1º trimestre de 2026) ou o ano (ex.: 2026)');
  const amount = parseCents(b.amount, { label: 'Valor pago' });
  if (!amount || amount <= 0) throw fail('SEM_VALOR', 'Informe o valor pago');
  const paid = isoDate(b.paid_at);
  if (!paid) throw fail('DATA_INVALIDA', 'Informe a data do pagamento');
  if (paid > today()) throw fail('DATA_FUTURA', 'A data do pagamento não pode ser no futuro');
  const f = storeFile(file);
  const id = Number(db.prepare(`INSERT INTO fiscal_payments (company_id, entity_id, tributo, competence, amount_cents, paid_at, doc_number, note, file, file_name, mime, size, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, e.id, b.tributo, comp, amount, paid, txt(b.doc_number, 80), txt(b.note, 500), f?.file ?? null, f?.file_name ?? null, f?.mime ?? null, f?.size ?? null, u.id, now()).lastInsertRowid);
  audit(cid, who(u), 'fiscal.guia_registrada', 'fiscal_payment', id, { entity_id: e.id, tributo: b.tributo, competencia: comp, valor_cents: amount, comprovante: !!f });
  return listPayments(cid, actor, { all: '1' }).find((p) => p.id === id);
}
/** Anula o REGISTRO da guia (lançada errada). Fica guardado, com motivo. */
export function voidPayment(cid, actor, id, b = {}) {
  const u = manager(actor);
  const p = db.prepare('SELECT * FROM fiscal_payments WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!p) throw fail('NAO_ENCONTRADO', 'Guia não encontrada', 404);
  if (p.voided_at) throw fail('JA_ANULADA', 'Este registro já foi anulado');
  const reason = txt(b.reason, 300);
  if (!reason) throw fail('SEM_MOTIVO', 'Explique o motivo');
  db.prepare('UPDATE fiscal_payments SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?').run(now(), u.id, reason, p.id);
  audit(cid, who(u), 'fiscal.guia_anulada', 'fiscal_payment', p.id, { motivo: reason });
  return { ok: true };
}
export function readPaymentFile(cid, actor, id) {
  const u = viewer(actor);
  const p = db.prepare('SELECT * FROM fiscal_payments WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!p?.file) throw fail('NAO_ENCONTRADO', 'Comprovante não encontrado', 404);
  const full = path.join(DIR, path.basename(p.file));
  if (!fs.existsSync(full)) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado', 404);
  audit(cid, who(u), 'fiscal.comprovante_baixado', 'fiscal_payment', p.id, null);
  return { buffer: decrypt(fs.readFileSync(full), `fiscal:${p.file}`), name: p.file_name, mime: p.mime };
}

/** Estimado (última apuração salva não substituída) × pago (guias registradas) por CNPJ, tributo e competência. */
export function differences(cid, actor, { entity_id = '' } = {}) {
  viewer(actor);
  const rows = new Map();
  const k = (ent, trib, comp) => `${ent}|${trib}|${comp}`;
  const get = (ent, trib, comp, name) => { const key = k(ent, trib, comp); if (!rows.has(key)) rows.set(key, { entity_id: ent, entity_name: name, tributo: trib, tributo_label: TRIBUTOS[trib] || trib, competence: comp, estimado_cents: null, apuracao_id: null, apuracao_status: null, pago_cents: 0, guias: 0 }); return rows.get(key); };
  const p = { cid, ...(entity_id ? { ent: Number(entity_id) } : {}) };
  for (const a of db.prepare(`SELECT a.*, le.razao, le.fantasia, le.cnpj FROM fiscal_assessments a JOIN legal_entities le ON le.id = a.entity_id
    WHERE a.company_id = @cid AND a.status != 'substituido' ${entity_id ? 'AND a.entity_id = @ent' : ''}`).all(p)) {
    const d = JSON.parse(a.data_json);
    for (const t of d.tributos || []) {
      if (t.informativo || !t.competence || t.valor_cents == null) continue;
      const r = get(a.entity_id, t.key, t.competence, entityName(a));
      r.estimado_cents = (r.estimado_cents || 0) + t.valor_cents; r.apuracao_id = a.id; r.apuracao_status = ASSESS_STATUS[a.status];
    }
  }
  for (const g of db.prepare(`SELECT p.*, le.razao, le.fantasia, le.cnpj FROM fiscal_payments p JOIN legal_entities le ON le.id = p.entity_id
    WHERE p.company_id = @cid AND p.voided_at IS NULL ${entity_id ? 'AND p.entity_id = @ent' : ''}`).all(p)) {
    const r = get(g.entity_id, g.tributo, g.competence, entityName(g)); r.pago_cents += g.amount_cents; r.guias++;
  }
  return [...rows.values()].map((r) => ({ ...r, diferenca_cents: r.estimado_cents == null ? null : r.pago_cents - r.estimado_cents }))
    .sort((a, b) => (a.competence < b.competence ? 1 : a.competence > b.competence ? -1 : a.tributo.localeCompare(b.tributo)));
}

// ========================================================================== OBRIGAÇÕES (calendário)
const isWeekend = (iso) => { const d = new Date(`${iso}T12:00:00Z`).getUTCDay(); return d === 0 || d === 6; };
const shiftDay = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** Vencimento de uma obrigação para a competência (AAAA-MM, AAAA-Tn ou AAAA). Só fins de semana são ajustados (feriados não). */
export function dueDate(ob, competence) {
  let baseMonth;
  if (ob.periodicity === 'anual') {
    const y = Number(String(competence).slice(0, 4));
    if (!ob.annual_month) return null;
    baseMonth = `${y + 1}-${String(ob.annual_month).padStart(2, '0')}`;
  } else {
    const last = QUARTER_RE.test(competence) ? quarterMonths(competence)[2] : MONTH_RE.test(competence) ? competence : null;
    if (!last) return null;
    baseMonth = addMonths(last, ob.month_offset ?? 1);
  }
  let d;
  if (ob.last_business_day) { d = monthEnd(baseMonth); while (isWeekend(d)) d = shiftDay(d, -1); return d; }
  if (!ob.due_day) return null;
  const end = monthEnd(baseMonth);
  d = `${baseMonth}-${String(Math.min(ob.due_day, Number(end.slice(8)))).padStart(2, '0')}`;
  if (ob.business_rule === 'antecipa') while (isWeekend(d)) d = shiftDay(d, -1);
  if (ob.business_rule === 'posterga') while (isWeekend(d)) d = shiftDay(d, 1);
  return d;
}
/** Antecedência padrão do aviso ao responsável quando a obrigação não diz (dias antes do vencimento). */
export const DEFAULT_ALERT_DAYS = 5;
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || null : null);
const shapeOb = (o) => ({ ...o, regime_label: OBLIG_REGIMES[o.regime] || o.regime, periodicity_label: PERIODICITIES[o.periodicity], tributo_label: o.tributo ? TRIBUTOS[o.tributo] : null, business_rule_label: BUSINESS_RULES[o.business_rule],
  responsible_name: userName(o.responsible_user_id), alert_days_eff: o.alert_days ?? DEFAULT_ALERT_DAYS });
/** Responsável: pessoa ativa da mesma empresa (o aviso só chega se ela puder ver o Fiscal). */
export function responsibleRef(cid, v) {
  if (v === '' || v == null) return null;
  const u = db.prepare('SELECT id FROM users WHERE id = ? AND active = 1 AND COALESCE(company_id, 1) = ?').get(Number(v), cid);
  if (!u) throw fail('RESPONSAVEL_INVALIDO', 'Responsável: escolha uma pessoa ativa da equipe');
  return u.id;
}
export function listObligations(cid, actor, { all = '' } = {}) {
  viewer(actor);
  return db.prepare(`SELECT * FROM fiscal_obligations WHERE company_id = ? ${truthy(all) ? '' : 'AND active = 1'} ORDER BY regime, periodicity, name`).all(cid).map(shapeOb);
}
export function saveObligation(cid, actor, b = {}) {
  const u = manager(actor);
  const cur = b.id ? db.prepare('SELECT * FROM fiscal_obligations WHERE id = ? AND company_id = ?').get(Number(b.id), cid) : null;
  if (b.id && !cur) throw fail('NAO_ENCONTRADO', 'Obrigação não encontrada', 404);
  const pick = (k, f) => (b[k] === undefined ? cur?.[k] : f(b[k]));
  const v = {
    regime: pick('regime', (x) => x), name: pick('name', (x) => txt(x, 160)), tributo: pick('tributo', (x) => (x ? x : null)), periodicity: pick('periodicity', (x) => x),
    due_day: pick('due_day', (x) => (x === '' || x == null ? null : Number(x))), last_business_day: pick('last_business_day', (x) => (truthy(x) ? 1 : 0)) ?? 0,
    month_offset: pick('month_offset', (x) => (x === '' || x == null ? 1 : Number(x))) ?? 1, annual_month: pick('annual_month', (x) => (x === '' || x == null ? null : Number(x))),
    business_rule: pick('business_rule', (x) => x || 'nenhuma') || 'nenhuma', note: pick('note', (x) => txt(x, 500)), source: pick('source', (x) => txt(x, 500)),
    active: pick('active', (x) => (truthy(x) ? 1 : 0)) ?? 1,
    responsible_user_id: pick('responsible_user_id', (x) => responsibleRef(cid, x)) ?? null,
    alert_days: pick('alert_days', (x) => (x === '' || x == null ? null : Number(x))) ?? null,
  };
  if (v.alert_days != null && (!Number.isInteger(v.alert_days) || v.alert_days < 0 || v.alert_days > 60)) throw fail('ALERTA_INVALIDO', 'Avisar quantos dias antes: 0 a 60');
  if (!OBLIG_REGIMES[v.regime]) throw fail('REGIME_INVALIDO', 'Regime inválido');
  if (!v.name) throw fail('SEM_NOME', 'Informe o nome da obrigação');
  if (v.tributo && !TRIBUTOS[v.tributo]) throw fail('TRIBUTO_INVALIDO', 'Tributo inválido');
  if (!PERIODICITIES[v.periodicity]) throw fail('PERIODICIDADE', 'Periodicidade: mensal, trimestral ou anual');
  if (v.due_day != null && (!Number.isInteger(v.due_day) || v.due_day < 1 || v.due_day > 31)) throw fail('DIA_INVALIDO', 'Dia do vencimento: 1 a 31');
  if (!Number.isInteger(v.month_offset) || v.month_offset < 0 || v.month_offset > 12) throw fail('MESES_INVALIDO', 'Meses depois do período: 0 a 12');
  if (v.annual_month != null && (!Number.isInteger(v.annual_month) || v.annual_month < 1 || v.annual_month > 12)) throw fail('MES_INVALIDO', 'Mês do vencimento anual: 1 a 12');
  if (!BUSINESS_RULES[v.business_rule]) throw fail('REGRA_INVALIDA', 'Regra de dia não útil inválida');
  const t = now();
  let id = cur?.id;
  if (cur) {
    db.prepare(`UPDATE fiscal_obligations SET regime = ?, name = ?, tributo = ?, periodicity = ?, due_day = ?, last_business_day = ?, month_offset = ?, annual_month = ?, business_rule = ?, note = ?, source = ?, active = ?, responsible_user_id = ?, alert_days = ?, updated_by = ?, updated_at = ? WHERE id = ?`)
      .run(v.regime, v.name, v.tributo, v.periodicity, v.due_day, v.last_business_day, v.month_offset, v.annual_month, v.business_rule, v.note, v.source, v.active, v.responsible_user_id, v.alert_days, u.id, t, cur.id);
    const antes = Object.fromEntries(Object.keys(v).filter((x) => cur[x] !== v[x]).map((x) => [x, cur[x]]));
    audit(cid, who(u), 'fiscal.obrigacao_alterada', 'fiscal_obligation', cur.id, { antes });
  } else {
    id = Number(db.prepare(`INSERT INTO fiscal_obligations (company_id, regime, name, tributo, periodicity, due_day, last_business_day, month_offset, annual_month, business_rule, note, source, active, responsible_user_id, alert_days, created_by, created_at, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, v.regime, v.name, v.tributo, v.periodicity, v.due_day, v.last_business_day, v.month_offset, v.annual_month, v.business_rule, v.note, v.source, v.active, v.responsible_user_id, v.alert_days, u.id, t, u.id, t).lastInsertRowid);
    audit(cid, who(u), 'fiscal.obrigacao_criada', 'fiscal_obligation', id, { nome: v.name });
  }
  return shapeOb(db.prepare('SELECT * FROM fiscal_obligations WHERE id = ?').get(id));
}
/** Ganchos de outros módulos fiscais (retenções): itens extras do calendário e contadores do Painel. */
export const calendarExtras = [];
export const summaryExtras = [];
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const doneOf = (cid, obId, entId, comp) => db.prepare(`SELECT d.*, u.name AS done_by_name FROM fiscal_obligation_done d LEFT JOIN users u ON u.id = d.done_by
  WHERE d.company_id = ? AND d.obligation_id = ? AND d.entity_id = ? AND d.competence = ? AND d.undone_at IS NULL`).get(cid, obId, entId, comp);
/**
 * Próximos vencimentos por CNPJ ativo, conforme o regime de hoje. Liga às guias pagas quando há tributo e ao
 * registro de "cumprida". overdue_days > 0 inclui também o que venceu nesses dias e não foi cumprido (atrasada).
 */
/**
 * 108 (opção "horas_uteis_fiscal_sugestao", desligada por padrão): quando o vencimento cai num FERIADO do calendário de
 * horas úteis (nacional fixo ou cadastrado pela empresa), acrescenta uma SUGESTÃO — dia útil anterior (regra "antecipa")
 * ou seguinte ("posterga"); nas demais regras só avisa. O vencimento calculado (`due`) NÃO muda: confira com o contador.
 */
function holidaySuggestion(cal, ob, due) {
  if (!cal || !due) return {};
  const h = cal.isHoliday(due);
  if (!h) return {};
  const off = (iso) => isWeekend(iso) || !!cal.isHoliday(iso);
  let d = due;
  if (ob.business_rule === 'antecipa' || ob.last_business_day) { for (let i = 0; i < 15 && off(d); i++) d = shiftDay(d, -1); }
  else if (ob.business_rule === 'posterga') { for (let i = 0; i < 15 && off(d); i++) d = shiftDay(d, 1); }
  else return { due_feriado: h, due_sugestao_nota: `Vence em feriado (${h}): confira com o contador se o prazo muda.` };
  return { due_feriado: h, due_sugerido: d, due_sugestao_nota: `Vence em feriado (${h}): sugestão ${d.split('-').reverse().join('/')} (${ob.last_business_day || ob.business_rule === 'antecipa' ? 'antecipa' : 'posterga'}). Confira com o contador.` };
}
export function calendarData(cid, { days = 60, from = today(), overdue_days = 0 } = {}) {
  const cal = calendarIfOn(cid, 'horas_uteis_fiscal_sugestao');
  const limit = shiftDay(from, days);
  const start = overdue_days > 0 ? shiftDay(from, -overdue_days) : from;
  const obs = db.prepare('SELECT * FROM fiscal_obligations WHERE company_id = ? AND active = 1').all(cid);
  const out = [];
  const curM = from.slice(0, 7);
  for (const e of obs.length ? db.prepare('SELECT * FROM legal_entities WHERE company_id = ? AND active = 1').all(cid) : []) {
    const regime = regimeAt(e.id, from);
    if (!regime) continue;
    for (const o of obs.filter((x) => x.regime === 'todos' || x.regime === regime)) {
      const back = overdue_days > 0 ? Math.ceil(overdue_days / 28) + 1 : 0;
      const comps = o.periodicity === 'mensal' ? [...Array(3 + back).keys()].map((i) => addMonths(curM, i - 2 - back))
        : o.periodicity === 'trimestral' ? [quarterOf(addMonths(curM, -3 - 3 * Math.ceil(back / 3))), quarterOf(addMonths(curM, -3)), quarterOf(curM)] : [String(Number(from.slice(0, 4)) - 1)];
      const responsible = { responsible_user_id: o.responsible_user_id || null, responsible_name: userName(o.responsible_user_id), alert_days: o.alert_days ?? DEFAULT_ALERT_DAYS };
      for (const comp of [...new Set(comps)]) {
        const due = dueDate(o, comp);
        if (!due) { if (comp === comps[0]) { out.push({ ref: `ob:${o.id}`, kind: 'obrigacao', entity_id: e.id, entity_name: entityName(e), obligation_id: o.id, name: o.name, tributo: o.tributo, competence: null, due: null, days: null, status: 'a_definir', status_label: 'Vencimento a definir com o contador', ...responsible }); } continue; }
        if (due < start || due > limit) continue;
        const paid = o.tributo ? db.prepare('SELECT COALESCE(SUM(amount_cents), 0) FROM fiscal_payments WHERE company_id = ? AND entity_id = ? AND tributo = ? AND competence = ? AND voided_at IS NULL').pluck().get(cid, e.id, o.tributo, comp) : 0;
        const done = doneOf(cid, o.id, e.id, comp);
        const dd = daysBetween(from, due);
        if (dd < 0 && !done && !paid) {
          out.push({ ref: `ob:${o.id}`, kind: 'obrigacao', entity_id: e.id, entity_name: entityName(e), obligation_id: o.id, name: o.name, tributo: o.tributo, competence: comp, due, days: dd, paid_cents: 0, status: 'atrasada', status_label: `Atrasada há ${-dd} dia(s)`, ...responsible, ...holidaySuggestion(cal, o, due) });
          continue;
        }
        if (dd < 0) continue; // já cumprida/paga e vencida: sai do calendário
        out.push({ ref: `ob:${o.id}`, kind: 'obrigacao', entity_id: e.id, entity_name: entityName(e), obligation_id: o.id, name: o.name, tributo: o.tributo, competence: comp, due, days: dd, paid_cents: paid,
          ...(done ? { done_id: done.id, done_date: done.done_date, done_by_name: done.done_by_name, protocol: done.protocol } : {}),
          status: done ? 'cumprida' : paid ? 'guia_registrada' : dd <= 7 ? 'vencendo' : 'futura',
          status_label: done ? `Cumprida em ${String(done.done_date).split('-').reverse().join('/')}${done.done_by_name ? ` por ${done.done_by_name}` : ''}` : paid ? 'Guia paga registrada' : dd <= 7 ? `Vence em ${dd} dia(s)` : `Em ${dd} dias`, ...responsible, ...holidaySuggestion(cal, o, due) });
      }
    }
  }
  for (const fn of calendarExtras) { try { out.push(...fn(cid, { from, limit, start })); } catch (err) { console.error('Fiscal (calendário extra):', err.message); } }
  return out.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
}
/** Registra que a obrigação foi cumprida (entregue/paga) na competência e CNPJ. Quem gerencia o Fiscal ou o responsável pela obrigação. */
export function markObligationDone(cid, actor, b = {}) {
  const u = human(actor);
  const o = db.prepare('SELECT * FROM fiscal_obligations WHERE id = ? AND company_id = ?').get(Number(b.obligation_id), cid);
  if (!o) throw fail('NAO_ENCONTRADO', 'Obrigação não encontrada', 404);
  const isResp = o.responsible_user_id === u.id && can(actor, 'fiscal.ver');
  if (!isResp) manager(actor);
  const e = entityRow(cid, b.entity_id);
  const comp = String(b.competence || '').trim().toUpperCase();
  if (!validCompetence(comp)) throw fail('COMPETENCIA', 'Competência: informe o mês (ex.: 11/2026), o trimestre (ex.: 1º trimestre de 2026) ou o ano (ex.: 2026)');
  const date = isoDate(b.done_date) || today();
  if (date > today()) throw fail('DATA_FUTURA', 'A data de cumprimento não pode ser no futuro');
  if (doneOf(cid, o.id, e.id, comp)) throw fail('JA_CUMPRIDA', 'Esta obrigação já está marcada como cumprida nesta competência');
  const id = Number(db.prepare(`INSERT INTO fiscal_obligation_done (company_id, obligation_id, entity_id, competence, done_date, protocol, note, done_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(cid, o.id, e.id, comp, date, txt(b.protocol, 120), txt(b.note, 500), u.id, now()).lastInsertRowid);
  audit(cid, who(u), 'fiscal.obrigacao_cumprida', 'fiscal_obligation', o.id, { entity_id: e.id, competencia: comp, data: date, protocolo: txt(b.protocol, 120), como_responsavel: isResp });
  return { ok: true, id };
}
/** Desfaz o "cumprida" (marcado errado). Fica guardado, com motivo. */
export function undoObligationDone(cid, actor, id, b = {}) {
  const u = manager(actor);
  const d = db.prepare('SELECT * FROM fiscal_obligation_done WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!d) throw fail('NAO_ENCONTRADO', 'Registro não encontrado', 404);
  if (d.undone_at) throw fail('JA_DESFEITO', 'Este registro já foi desfeito');
  const reason = txt(b.reason, 300);
  if (!reason || reason.length < 5) throw fail('SEM_MOTIVO', 'Explique o motivo');
  db.prepare('UPDATE fiscal_obligation_done SET undone_at = ?, undone_by = ?, undo_reason = ? WHERE id = ?').run(now(), u.id, reason, d.id);
  audit(cid, who(u), 'fiscal.obrigacao_cumprida_desfeita', 'fiscal_obligation', d.obligation_id, { entity_id: d.entity_id, competencia: d.competence, motivo: reason });
  return { ok: true };
}
/** Histórico do que foi cumprido (últimos 200). */
export function listDone(cid, actor, { entity_id = '' } = {}) {
  viewer(actor);
  return ((brutas) => levarTeto(brutas, brutas
    .map((d) => ({ ...d, entity_name: entityName(d) }))))(comTeto(`SELECT d.*, o.name, u.name AS done_by_name, x.name AS undone_by_name, le.razao, le.fantasia, le.cnpj FROM fiscal_obligation_done d
    JOIN fiscal_obligations o ON o.id = d.obligation_id LEFT JOIN users u ON u.id = d.done_by LEFT JOIN users x ON x.id = d.undone_by JOIN legal_entities le ON le.id = d.entity_id
    WHERE d.company_id = ? ${entity_id ? 'AND d.entity_id = ?' : ''} ORDER BY d.id DESC`, [cid, ...(entity_id ? [Number(entity_id)] : [])], 200));
}
/**
 * AVISOS AO RESPONSÁVEL (rodado de hora em hora pelo servidor): obrigação/retenção que vence dentro da antecedência
 * escolhida (padrão DEFAULT_ALERT_DAYS) ou que atrasou, sem cumprimento nem guia registrada. Cada aviso vai uma vez
 * por item, competência, tipo (antes/atrasada) e pessoa. Só para quem pode ver o Fiscal. Não muda nada no Fiscal.
 */
export async function runObligationAlerts({ from = today(), notify = null } = {}) {
  if (typeof notify !== 'function') return { sent: 0 };
  let sent = 0;
  const ins = db.prepare('INSERT OR IGNORE INTO fiscal_alerts_sent (company_id, ref, entity_id, competence, kind, user_id, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const hasRules = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fiscal_wh_rules'").get();
  const companies = db.prepare(`SELECT DISTINCT company_id FROM fiscal_obligations WHERE active = 1 AND responsible_user_id IS NOT NULL
    ${hasRules ? 'UNION SELECT DISTINCT company_id FROM fiscal_wh_rules WHERE active = 1 AND responsible_user_id IS NOT NULL' : ''}`).pluck().all();
  for (const cid of companies) {
    let items;
    try { items = calendarData(cid, { from, days: 60, overdue_days: 30 }); } catch (err) { console.error('Fiscal (avisos):', err.message); continue; }
    for (const it of items) {
      if (!it.responsible_user_id || !it.due || !['vencendo', 'futura', 'atrasada', 'a_recolher'].includes(it.status)) continue;
      const kind = it.days < 0 ? 'atrasada' : it.days <= (it.alert_days ?? DEFAULT_ALERT_DAYS) ? 'antes' : null;
      if (!kind) continue;
      const user = db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(it.responsible_user_id);
      if (!user || !can({ type: 'user', user }, 'fiscal.ver')) continue;
      if (!ins.run(cid, it.ref, it.entity_id, it.competence || '', kind, user.id, now()).changes) continue;
      const when = kind === 'atrasada' ? `venceu em ${it.due.split('-').reverse().join('/')} (há ${-it.days} dia(s))` : it.days === 0 ? 'vence HOJE' : `vence em ${it.days} dia(s) (${it.due.split('-').reverse().join('/')})`;
      try { await notify([user.id], { title: `${kind === 'atrasada' ? '⚠️' : '🧾'} ${it.name}`, body: `${it.entity_name} · competência ${it.competence} · ${when}. Marque como cumprida no 🧾 Fiscal › Obrigações.`.slice(0, 180) }); sent++; } catch (err) { console.error('Fiscal (aviso):', err.message); }
    }
  }
  return { sent };
}
export function calendar(cid, actor, b = {}) {
  viewer(actor);
  return { list: calendarData(cid, { days: Math.min(366, Math.max(1, Number(b.days) || 60)), overdue_days: b.atrasadas === '0' ? 0 : 45 }), hoje: today(), aviso: 'Calendário de apoio: confira os prazos com o contador. Feriados não são considerados. Nada é transmitido pelo sistema.' };
}

// ========================================================================== REFORMA TRIBUTÁRIA (simulação IBS/CBS)
/**
 * Simula IBS/CBS sobre a receita bruta dos últimos 12 meses (faturas) com as alíquotas do ano escolhido (tabela)
 * ou informadas na tela (não salvas). Compara com PIS/COFINS/ISS estimados hoje (quando calculáveis). Sem créditos.
 */
export function simulateReform(cid, actor, b = {}) {
  viewer(actor);
  const e = entityRow(cid, b.entity_id);
  const ano = Number(b.ano) || 2027;
  const table = tableAt(cid, 'ibs_cbs', '', `${ano}-12-31`);
  const row = table?.data.anos?.find((a) => a.ano === ano) || null;
  const cbs = b.cbs !== undefined && b.cbs !== '' ? pct(b.cbs, 'CBS', { max: 50 }) : row?.cbs ?? null;
  const ibs = b.ibs !== undefined && b.ibs !== '' ? pct(b.ibs, 'IBS', { max: 50 }) : row?.ibs ?? null;
  const last = addMonths(today().slice(0, 7), -1);
  const months = Array.from({ length: 12 }, (_, i) => addMonths(last, i - 11));
  const st = settingsOf(cid, e.id); const types = typesMap(cid);
  let gross = 0; let atual = 0; let atualOk = true; const atualNotes = new Set();
  const porMes = months.map((p) => {
    const r = monthRevenue(cid, e.id, p, st.revenue_basis, types);
    gross += r.gross_cents;
    let cur = null;
    try {
      const a = computeAssessment(cid, e.id, 'mensal', p);
      const rel = a.tributos.filter((t) => ['pis', 'cofins', 'iss', 'das'].includes(t.key));
      if (rel.some((t) => t.valor_cents == null) || !a.regime) { atualOk = false; atualNotes.add(a.regime ? 'há tributo não calculado em algum mês' : 'CNPJ sem regime em algum mês'); }
      if (a.regime === 'simples') atualNotes.add('Simples: o DAS inclui IRPJ/CSLL/CPP — a comparação com o DAS inteiro não é equivalente');
      cur = rel.reduce((s, t) => s + (t.valor_cents || 0), 0); atual += cur;
    } catch { atualOk = false; }
    return { period: p, gross_cents: r.gross_cents, atual_cents: cur };
  });
  const rate = cbs == null || ibs == null ? null : cbs + ibs;
  const simulado = rate == null ? null : r2(pctOf(gross, rate));
  return {
    entity: { id: e.id, name: entityName(e) }, ano, cbs, ibs, aliquota_total: rate, fonte: table ? { id: table.id, valid_from: table.valid_from, status: table.status, source: table.source, nota: row?.nota || null } : null,
    meses: porMes, receita_12m_cents: gross, simulado_cents: simulado, atual_estimado_cents: atual, atual_completo: atualOk, atual_notas: [...atualNotes],
    diferenca_cents: simulado == null ? null : simulado - atual,
    avisos: [
      'SIMULAÇÃO: não é previsão do imposto devido. Não considera créditos de IBS/CBS (compras, frota), regimes específicos, redutores nem o Simples Nacional.',
      ...(rate == null ? [`Alíquotas de ${ano} não preenchidas: informe CBS e IBS na tela ou na tabela (📚 Tabelas) com o contador.`] : []),
    ],
    disclaimer: DISCLAIMER,
  };
}

// ========================================================================== RESUMO, META E ROTAS
/** Contadores para o Painel (sem checar permissão: uso interno). */
export function companySummary(cid) {
  const cal = calendarData(cid, { days: 7, overdue_days: 45 });
  const extras = Object.assign({}, ...summaryExtras.map((fn) => { try { return fn(cid) || {}; } catch { return {}; } }));
  return {
    ...extras,
    a_conferir: db.prepare("SELECT COUNT(*) FROM fiscal_assessments WHERE company_id = ? AND status = 'rascunho'").pluck().get(cid),
    obrigacoes_vencendo: cal.filter((x) => x.status === 'vencendo').length,
    obrigacoes_atrasadas: cal.filter((x) => x.status === 'atrasada').length,
    proxima: cal.find((x) => x.status === 'vencendo') || null,
    tabelas_a_conferir: db.prepare("SELECT COUNT(*) FROM fiscal_tables WHERE company_id = ? AND status = 'conferir' AND replaced_at IS NULL").pluck().get(cid),
    nfse: NFSE.label, hoje: today(),
  };
}
export const hasData = (cid) => !!(db.prepare('SELECT 1 FROM fiscal_tables WHERE company_id = ? LIMIT 1').get(cid) || db.prepare('SELECT 1 FROM fiscal_obligations WHERE company_id = ? LIMIT 1').get(cid) || db.prepare('SELECT 1 FROM fiscal_assessments WHERE company_id = ? LIMIT 1').get(cid));
export function summary(cid, actor) { viewer(actor); return companySummary(cid); }

export function meta(cid, actor) {
  viewer(actor);
  return {
    tributos: TRIBUTOS, table_kinds: TABLE_KINDS, status: ASSESS_STATUS, period_types: PERIOD_TYPES, periodicities: PERIODICITIES, business_rules: BUSINESS_RULES,
    bases: BASES, regimes: REGIMES, oblig_regimes: OBLIG_REGIMES, nfse: NFSE, disclaimer: DISCLAIMER, today: today(),
    can_manage: can(actor, 'fiscal.gerenciar'), me: actor.user.id, default_alert_days: DEFAULT_ALERT_DAYS,
    users: db.prepare('SELECT id, name, role, permissions, is_superadmin FROM users WHERE active = 1 AND COALESCE(company_id, 1) = ? ORDER BY name').all(cid)
      .filter((x) => can({ type: 'user', user: x }, 'fiscal.ver')).map((x) => ({ id: x.id, name: x.name })),
    entities: db.prepare('SELECT id, razao, fantasia, cnpj, cidade, uf, is_default FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(cid)
      .map((e) => ({ id: e.id, cnpj: e.cnpj, is_default: e.is_default, label: entityName(e), cidade: e.cidade, uf: e.uf, regime: regimeAt(e.id, today()), regime_label: REGIMES[regimeAt(e.id, today())] || 'sem regime' })),
    revenue_types: db.prepare('SELECT key, name, active FROM fiscal_revenue_types WHERE company_id = ? ORDER BY id').all(cid),
    has_reference: hasData(cid),
  };
}

export function fiscalRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Fiscal:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 1 } });
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  r.post('/referencia', auth, wrap((req) => seedReference(cid(req), actor(req))));
  r.get('/tipos-receita', auth, wrap((req) => ({ list: listRevenueTypes(cid(req), actor(req)) })));
  r.put('/tipos-receita', auth, wrap((req) => saveRevenueType(cid(req), actor(req), b(req))));
  r.get('/tabelas', auth, wrap((req) => ({ list: listTables(cid(req), actor(req), qs(req)) })));
  r.post('/tabelas', auth, wrap((req) => saveTable(cid(req), actor(req), b(req))));
  r.post('/tabelas/:id/conferir', auth, wrap((req) => checkTable(cid(req), actor(req), req.params.id)));
  r.get('/empresas/:id/config', auth, wrap((req) => getEntitySettings(cid(req), actor(req), req.params.id)));
  r.put('/empresas/:id/config', auth, wrap((req) => saveEntitySettings(cid(req), actor(req), req.params.id, b(req))));
  r.get('/receita-historica', auth, wrap((req) => ({ list: listRevenueHistory(cid(req), actor(req), qs(req)) })));
  r.post('/receita-historica', auth, wrap((req) => saveRevenueHistory(cid(req), actor(req), b(req))));
  r.get('/apuracao', auth, wrap((req) => previewAssessment(cid(req), actor(req), qs(req))));
  r.get('/apuracoes', auth, wrap((req) => comLista(listAssessments(cid(req), actor(req), qs(req)))));
  r.post('/apuracoes', auth, wrap((req) => saveAssessment(cid(req), actor(req), b(req))));
  r.get('/apuracoes/:id', auth, wrap((req) => assessmentDetail(cid(req), actor(req), req.params.id)));
  r.post('/apuracoes/:id/conferir', auth, wrap((req) => checkAssessment(cid(req), actor(req), req.params.id, b(req))));
  r.get('/itens', auth, wrap((req) => ({ list: listItems(cid(req), actor(req), qs(req)) })));
  r.post('/itens/classificar', auth, wrap((req) => classifyItems(cid(req), actor(req), b(req))));
  r.get('/guias', auth, wrap((req) => comLista(listPayments(cid(req), actor(req), qs(req)))));
  r.post('/guias', auth, upload.single('file'), wrap((req) => registerPayment(cid(req), actor(req), b(req), req.file)));
  r.post('/guias/:id/anular', auth, wrap((req) => voidPayment(cid(req), actor(req), req.params.id, b(req))));
  r.get('/guias/:id/arquivo', auth, (req, res) => {
    try {
      const f = readPaymentFile(cid(req), actor(req), req.params.id);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.view === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff' });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 404).json({ error: err.message, code: err.code || null }); }
  });
  r.get('/diferencas', auth, wrap((req) => ({ list: differences(cid(req), actor(req), qs(req)) })));
  r.get('/obrigacoes', auth, wrap((req) => ({ list: listObligations(cid(req), actor(req), qs(req)) })));
  r.post('/obrigacoes', auth, wrap((req) => saveObligation(cid(req), actor(req), b(req))));
  r.get('/calendario', auth, wrap((req) => calendar(cid(req), actor(req), qs(req))));
  r.post('/obrigacoes/cumprir', auth, wrap((req) => markObligationDone(cid(req), actor(req), b(req)))); // 097
  r.get('/obrigacoes/cumpridas', auth, wrap((req) => comLista(listDone(cid(req), actor(req), qs(req))))); // 097
  r.post('/obrigacoes/cumpridas/:id/desfazer', auth, wrap((req) => undoObligationDone(cid(req), actor(req), req.params.id, b(req)))); // 097
  r.get('/reforma', auth, wrap((req) => simulateReform(cid(req), actor(req), qs(req))));
  return r;
}
